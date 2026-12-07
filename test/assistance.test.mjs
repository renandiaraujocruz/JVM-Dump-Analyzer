import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeApp, offlineEngine } from './helpers.mjs';
import { createApp } from '../app/create-app.mjs';
import { validateAnswer } from '../app/assistance.mjs';

const steps = [
  { view: 'locks', target: 'lock-graph', text: 'Observe as relações de espera.', expand: true, durationMs: 2000 },
  { view: 'native', target: 'native-summary', text: 'Compare as fontes de memória.' },
];

test('question bridge masks text, preserves a fast correlated answer and reloads durable state', async () => {
  let app; let prompt;
  const setup = await makeApp({ sendToAgent: async (text) => {
    prompt = text;
    const questionId = /questionId: ([\w-]+)/.exec(text)[1];
    await app.presentAnswer('panel-one', { caseId: c.id, questionId, answer: 'Veja os dois pontos.', steps });
    return 'message-1';
  } });
  app = setup.app;
  const c = await app.createCase({ title: 'Assistência' });
  try {
    await app.setInstance('panel-one', { caseId: c.id });
    const result = await app.askAgent({ instanceId: 'panel-one', caseId: c.id, question: 'cliente 123.456.789-09 token=private-value', view: 'locks' });
    assert.ok(!prompt.includes('123.456.789-09'));
    assert.ok(!prompt.includes('private-value'));
    assert.match(prompt, /«cpf»/);
    assert.match(prompt, /present_answer/);
    const state = await app.getAssistance('panel-one', c.id);
    assert.equal(state.question.id, result.questionId);
    assert.equal(state.question.status, 'answered', 'ACK do envio não sobrescreve resposta que chegou antes');
    assert.equal(state.presentation.steps[1].durationMs, 7000);
    assert.equal((await app.getInstance('panel-one')).caseId, c.id);
    assert.equal(await app.getAssistance('other-panel', c.id), null);
    const reloaded = createApp({ dataDir: setup.dataDir, engine: offlineEngine, startQueue: false });
    try { assert.deepEqual(await reloaded.getAssistance('panel-one', c.id), state); } finally { reloaded.close(); }
    await assert.rejects(app.presentAnswer('other-panel', { caseId: c.id, questionId: result.questionId, answer: 'Outra resposta', steps }), { code: 'conflict' });
  } finally { setup.done(); }
});

test('failed or disconnected bridge is explicit and stale question answers are rejected', async () => {
  const setup = await makeApp({ sendToAgent: async () => { throw new Error('sessão indisponível'); } });
  const { app } = setup;
  try {
    const c = await app.createCase({ title: 'Falha de envio' });
    const input = { instanceId: 'panel-fail', caseId: c.id, question: 'Qual é a evidência?', view: 'threads' };
    await assert.rejects(app.askAgent(input), { code: 'agent_send' });
    const old = await app.getAssistance('panel-fail', c.id);
    assert.equal(old.question.status, 'failed');
    assert.match(old.question.error, /indisponível/);
    await assert.rejects(app.askAgent(input), { code: 'agent_send' });
    await assert.rejects(app.presentAnswer('panel-fail', { caseId: c.id, questionId: old.question.id, answer: 'Resposta obsoleta', steps }), { code: 'conflict' });
    await assert.rejects(app.askAgent({ ...input, instanceId: '..\\outside' }), { code: 'invalid_input' });
    const disconnected = createApp({ dataDir: setup.dataDir, engine: offlineEngine, startQueue: false });
    try { await assert.rejects(disconnected.askAgent(input), { code: 'agent_unavailable' }); } finally { disconnected.close(); }
    const file = path.join(setup.dataDir, 'cases', c.id, 'assistance', 'panel-fail.json');
    const corrupt = '{"format":"jvm-dump-analyzer/assistance","version":1,"caseId":17}';
    fs.writeFileSync(file, corrupt);
    await assert.rejects(app.getAssistance('panel-fail', c.id), { code: 'storage_corrupt' });
    assert.equal(fs.readFileSync(file, 'utf8'), corrupt);
  } finally { setup.done(); }
});

test('assistance is isolated by case and removed by the existing confirmed case discard', async () => {
  const { app, dataDir, done } = await makeApp();
  try {
    const a = await app.createCase({ title: 'Caso A' });
    const b = await app.createCase({ title: 'Caso B' });
    await app.presentAnswer('same-panel', { caseId: a.id, answer: 'Resposta do caso A.', steps: [] });
    await app.presentAnswer('same-panel', { caseId: b.id, answer: 'Resposta do caso B.', steps: [] });
    assert.equal((await app.getAssistance('same-panel', a.id)).presentation.answer, 'Resposta do caso A.');
    assert.equal((await app.getAssistance('same-panel', b.id)).presentation.answer, 'Resposta do caso B.');
    const preview = await app.requestDiscard(a.id, {});
    await app.executeDiscard(a.id, preview.id);
    assert.equal(fs.existsSync(path.join(dataDir, 'cases', a.id, 'assistance', 'same-panel.json')), false);
    assert.equal((await app.getAssistance('same-panel', b.id)).presentation.answer, 'Resposta do caso B.');
  } finally { done(); }
});

test('guided steps reject arbitrary selectors, wrong views, invalid frame indices and unsafe timing', () => {
  assert.throws(() => validateAnswer({ answer: 'a@b.co '.repeat(1700), steps: [] }), { code: 'invalid_input' });
  const invalid = [
    { ...steps[0], target: 'body > script' },
    { ...steps[0], view: 'threads' },
    { ...steps[0], durationMs: 1 },
    { ...steps[0], target: 'frame', frameIndex: -1, ref: 'thread-1' },
    { ...steps[0], target: 'frame', frameIndex: 0 },
    { ...steps[0], expand: 'yes' },
  ];
  for (const step of invalid) assert.throws(() => validateAnswer({ answer: 'Resposta', steps: [step] }), { code: 'invalid_input' });
  assert.deepEqual(validateAnswer({ answer: 'Somente texto.', steps: [] }), { answer: 'Somente texto.', steps: [] });
  assert.equal(validateAnswer({ answer: 'Resposta', steps: [{ view: 'threads', target: 'frame', ref: 'thread-1', frameIndex: 0, text: 'Frame em execução.' }] }).steps[0].frameIndex, 0);
});

test('a late send acknowledgement does not recreate a case discarded while the question was in flight', async () => {
  let release; let started;
  const ready = new Promise((resolve) => { started = resolve; });
  const setup = await makeApp({ sendToAgent: () => { started(); return new Promise((resolve) => { release = resolve; }); } });
  const { app, dataDir } = setup;
  try {
    const c = await app.createCase({ title: 'Descartar enquanto envia' });
    const pending = app.askAgent({ instanceId: 'panel-late', caseId: c.id, question: 'O que foi observado?', view: 'threads' });
    await ready;
    const preview = await app.requestDiscard(c.id, {});
    await app.executeDiscard(c.id, preview.id);
    release('message-late');
    await assert.rejects(pending, { code: 'not_found' });
    assert.equal(fs.existsSync(path.join(dataDir, 'cases', c.id)), false);
  } finally { setup.done(); }
});

test('instance focus: stamped, cleared with null, dropped when the case changes', async () => {
  const { app, done } = await makeApp();
  try {
    const a = await app.createCase({ title: 'Foco A' });
    const b = await app.createCase({ title: 'Foco B' });
    await app.setInstance('p', { caseId: a.id, focus: { view: 'memory', filter: 'java.util.HashMap' } });
    const f = (await app.getInstance('p')).focus;
    assert.equal(f.view, 'memory');
    assert.equal(typeof f.at, 'number', 'each focus carries when it was sent, so a reload does not replay it as new');
    await app.setInstance('p', { caseId: a.id });
    assert.deepEqual((await app.getInstance('p')).focus, f, 'same case: focus kept');
    await app.setInstance('p', { focus: null });
    assert.equal((await app.getInstance('p')).focus, null, '"Limpar foco" clears it on the server');
    await app.setInstance('p', { focus: { view: 'locks' } });
    await app.setInstance('p', { caseId: b.id });
    assert.equal((await app.getInstance('p')).focus, null, 'another case drops the focus');
  } finally { done(); }
});
