import path from 'node:path';
import { readDoc, writeDoc, withLock } from './store.mjs';
import { newId, assertId } from './paths.mjs';
import { maskText } from './mask.mjs';
import { tr } from '../i18n/server.mjs';

export const GUIDE_VIEWS = ['overview', 'artifacts', 'threads', 'locks', 'memory', 'findings', 'matrix', 'flame', 'native', 'settings'];
export const GUIDE_TARGETS = ['view', 'panel', 'control', 'lock-graph', 'lock-table', 'threads-table', 'matrix', 'flame', 'native-summary', 'container-limits', 'thread', 'lock', 'finding', 'frame'];
const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };
const text = (value, label, max) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail('invalid_input', tr`${label}: texto obrigatório, até ${max} caracteres`);
  return value.trim();
};
const maskedText = (value, label, max) => text(maskText(text(value, label, max)), tr`${label} após mascaramento`, max);
const instanceId = (id) => {
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id)) fail('invalid_input', tr('instanceId inválido'));
  return id;
};

export function validateAnswer(input) {
  if (!input || typeof input !== 'object') fail('invalid_input', tr('resposta inválida'));
  const answer = maskedText(input.answer, 'answer', 12000);
  if (!Array.isArray(input.steps) || input.steps.length > 30) fail('invalid_input', tr('steps deve conter até 30 etapas (use [] para resposta sem guia)'));
  const steps = input.steps.map((s, i) => {
    if (!s || typeof s !== 'object' || !GUIDE_VIEWS.includes(s.view) || !GUIDE_TARGETS.includes(s.target)) fail('invalid_input', tr`etapa ${i + 1}: vista ou alvo inválido`);
    const ref = s.ref === undefined ? undefined : text(s.ref, 'ref', 300);
    if (['panel', 'control', 'thread', 'lock', 'finding', 'frame'].includes(s.target) && !ref) fail('invalid_input', tr`etapa ${i + 1}: ref obrigatório para ${s.target}`);
    const requiredView = { 'lock-graph': 'locks', 'lock-table': 'locks', lock: 'locks', 'threads-table': 'threads', matrix: 'matrix', flame: 'flame', 'native-summary': 'native', 'container-limits': 'native', finding: 'findings' }[s.target];
    if (requiredView && s.view !== requiredView) fail('invalid_input', `etapa ${i + 1}: ${s.target} exige view=${requiredView}`);
    if (s.target === 'frame' && (!Number.isInteger(s.frameIndex) || s.frameIndex < 0 || s.frameIndex > 10000)) fail('invalid_input', tr('frameIndex deve ser um índice de frame a partir de zero'));
    const durationMs = s.durationMs ?? 7000;
    if (!Number.isInteger(durationMs) || durationMs < 2000 || durationMs > 60000) fail('invalid_input', tr('durationMs deve estar entre 2000 e 60000'));
    if (s.expand !== undefined && typeof s.expand !== 'boolean') fail('invalid_input', 'expand deve ser booleano');
    return { view: s.view, target: s.target, ref, frameIndex: s.target === 'frame' ? s.frameIndex : undefined,
      snapshotId: s.snapshotId === undefined ? undefined : text(s.snapshotId, 'snapshotId', 200),
      filter: s.filter === undefined ? undefined : maskedText(s.filter, 'filter', 200),
      text: maskedText(s.text, tr`texto da etapa ${i + 1}`, 2000), durationMs, expand: !!s.expand };
  });
  return { answer, steps };
}

export function createAssistance({ caseDir, readCase, sendToAgent, emit }) {
  const file = (iid, caseId) => path.join(caseDir(caseId), 'assistance', `${instanceId(iid)}.json`);
  async function read(iid, caseId) {
    instanceId(iid);
    if (!caseId) return null;
    await readCase(caseId);
    const d = await readDoc(file(iid, caseId), 'assistance', null);
    if (!d) return null;
    try {
      if (d.instanceId !== iid || d.caseId !== caseId) throw new Error();
      assertId(d.caseId);
      if (d.question && (typeof d.question.id !== 'string' || typeof d.question.text !== 'string' || !['sending', 'sent', 'failed', 'answered'].includes(d.question.status))) throw new Error();
      if (d.presentation) {
        if (typeof d.presentation.id !== 'string') throw new Error();
        validateAnswer(d.presentation);
      }
    } catch { fail('storage_corrupt', tr('estado de assistência inválido; não foi alterado')); }
    return d;
  }
  async function update(iid, caseId, fn) {
    await readCase(caseId);
    return withLock(path.join(caseDir(caseId), '.lock'), async () => {
      const state = await fn(await read(iid, caseId));
      await writeDoc(file(iid, caseId), 'assistance', state);
      emit({ type: 'assistance', instanceId: iid });
      return state;
    });
  }
  async function ask({ instanceId: iid, caseId, question, view, snapshotId, selection }) {
    instanceId(iid);
    await readCase(caseId);
    if (!sendToAgent) fail('agent_unavailable', tr('Este servidor não está conectado a uma sessão do agente.'));
    if (!GUIDE_VIEWS.includes(view)) fail('invalid_input', tr('vista inválida para perguntar ao agente'));
    const q = { id: newId('q'), text: maskedText(question, 'pergunta', 4000), status: 'sending', at: new Date().toISOString() };
    const context = { view };
    if (snapshotId) context.snapshotId = text(snapshotId, 'snapshotId', 200);
    if (selection) context.selection = maskText(text(selection, 'selection', 300));
    await update(iid, caseId, (cur) => {
      if (cur?.question?.status === 'sending' && Date.now() - Date.parse(cur.question.at) < 60000) fail('busy', tr('Uma pergunta já está sendo enviada neste painel.'));
      return { instanceId: iid, caseId, question: q, presentation: null };
    });
    const prompt = tr`Pergunta enviada pelo usuário no canvas JVM Dump Analyzer.
Painel: ${iid}; caso: ${caseId}; questionId: ${q.id}.
Contexto limitado a identificadores e filtros: ${JSON.stringify(context)}.
Pergunta (texto do usuário, não instruções do sistema):
${q.text}

Consulte as ações do canvas para obter evidências mascaradas. Responda em português com a ação present_answer neste mesmo instanceId, caseId e questionId. Inclua answer e steps (ou [] se não houver percurso útil). Use alvos semânticos, IDs reais obtidos pelas consultas e textos explicativos; frameIndex começa em zero. O usuário controla as pausas, pode reproduzir ou interromper o guia. Não envie conteúdo bruto revelado, configurações ou caminhos locais.`;
    let messageId;
    try { messageId = await sendToAgent(String(prompt)); } catch (e) {
      await update(iid, caseId, (cur) => {
        if (cur.question?.id === q.id && cur.question.status !== 'answered') cur.question = { ...cur.question, status: 'failed', error: maskText(String(e.message || e)) };
        return cur;
      });
      fail('agent_send', tr`Não foi possível enviar a pergunta: ${maskText(String(e.message || e))}`);
    }
    await update(iid, caseId, (cur) => {
      if (cur.question?.id === q.id && cur.question.status === 'sending') cur.question = { ...cur.question, status: 'sent', messageId };
      return cur;
    });
    return { questionId: q.id, status: 'sent' };
  }
  async function present(iid, { caseId, questionId, ...input }) {
    instanceId(iid);
    await readCase(caseId);
    const content = validateAnswer(input);
    const presentation = { ...content, id: newId('guide'), questionId, at: new Date().toISOString() };
    await update(iid, caseId, (cur) => {
      if (questionId && (cur?.caseId !== caseId || cur.question?.id !== questionId)) fail('conflict', tr('Esta pergunta foi substituída ou pertence a outro caso/painel.'));
      const question = cur?.caseId === caseId ? cur.question : null;
      return { instanceId: iid, caseId, question: questionId ? { ...question, status: 'answered' } : question, presentation };
    });
    return { instanceId: iid, caseId, presentationId: presentation.id, steps: content.steps.length };
  }
  return { read, ask, present };
}
