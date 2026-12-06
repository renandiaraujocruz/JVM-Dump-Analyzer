// Integration through createApp (no SDK) + V8 privacy canaries in every agent-facing result and export.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FIX, tmpDir, makeApp, writeFix } from './helpers.mjs';
import * as P from '../app/projection.mjs';
import { maskText } from '../app/mask.mjs';

const CANARIES = ['123.456.789-09', 'CANARY-SECRET-7f3a', 'CANARY-PROP-SECRET'];
const leaks = (obj) => { const s = JSON.stringify(obj); return CANARIES.filter((c) => s.includes(c)); };

function plant(root) {
  const hs = fs.readFileSync(path.join(FIX, 'hotspot', 'jstack-1.txt'), 'utf8').replace('"Finalizer"', '"cliente 123.456.789-09"');
  const jc = fs.readFileSync(path.join(FIX, 'openj9', 'javacore-1.txt'), 'utf8')
    .replace('Dump Event "user" (00004000) received', 'Dump Event "user" (00004000) received token=CANARY-SECRET-7f3a')
    .replace('2CIUSERARG               -Xmx256m', '2CIUSERARG               -Xmx256m\n2CIUSERARG               -Ddb.password=CANARY-PROP-SECRET');
  for (const c of CANARIES) assert.ok(hs.includes(c) || jc.includes(c), `canário não plantado: ${c}`);
  return {
    hs: writeFix(root, 'jstack-plantado.txt', hs),
    hs2: fs.copyFileSync(path.join(FIX, 'hotspot', 'jstack-2.txt'), path.join(root, 'jstack-2.txt')) ?? path.join(root, 'jstack-2.txt'),
    jc: writeFix(root, 'javacore-plantado.txt', jc),
    histo: fs.copyFileSync(path.join(FIX, 'hotspot', 'histo-1.txt'), path.join(root, 'histo-1.txt')) ?? path.join(root, 'histo-1.txt'),
  };
}

test('case flow: attach, triage, overview, query, thread, finding, export — no canary leaks', async () => {
  const root = tmpDir('jda-root-');
  const files = plant(root);
  const { app, done } = await makeApp({ roots: [root] });
  try {
    const c = await app.createCase({ title: 'Caso do cliente 123.456.789-09', profile: 'generic' }, 'agente');
    const ids = [];
    for (const p of Object.values(files)) ids.push((await app.addArtifactByPath(c.id, { path: p }, 'agente')).id);
    const dup = await app.addArtifactByPath(c.id, { path: files.hs }, 'agente');
    assert.ok(dup.duplicate, 'mesmo arquivo não duplica');

    const runs = await app.analyze(c.id, { level: 'triagem' });
    assert.ok(runs.every((r) => r.status === 'ready'), JSON.stringify(runs));

    const ov = await app.getOverview(c.id);
    const snapshotId = `${ids[0]}-s0`;
    const threads = await app.query(c.id, { kind: 'threads', snapshotId, pageSize: 500 });
    assert.ok(threads.rows.length > 10);
    const sorted = await app.query(c.id, { kind: 'threads', snapshotId, sort: 'cpuMs', order: 'desc', pageSize: 5 });
    const cpus = sorted.rows.map((r) => r.cpuMs ?? -1);
    assert.deepEqual(cpus, [...cpus].sort((a, b) => b - a), 'ordenado por CPU');
    const planted = threads.rows.find((r) => /«cpf»/.test(r.name));
    assert.ok(planted, 'nome com CPF aparece mascarado');
    const th = await app.getThread(c.id, planted.id);
    const others = await Promise.all(['classes', 'locks', 'findings', 'links'].map((kind) => app.query(c.id, { kind })));
    const filtered = await app.query(c.id, { kind: 'threads', snapshotId, filter: { q: 'cliente' } });
    assert.equal(filtered.rows.length, 1);
    const probe = await app.query(c.id, { kind: 'threads', snapshotId, filter: { q: '123.456.789' } });
    assert.equal(probe.rows.length, 0, 'busca não serve de oráculo para o valor mascarado');

    const f = await app.addFinding(c.id, {
      claim: 'A thread mascarada aguarda na fila de referências em todas as amostras.', status: 'observação', links: [],
      evidence: [{ kind: 'thread', ref: planted.id }], searchedNotFound: [], falsifier: 'Outra amostra com stack diferente.',
      limits: ['Só duas amostras.'], nextStep: 'Coletar uma terceira amostra.',
    }, 'agente');
    const status = await app.status(c.id);
    const exp = await app.exportEvidence(c.id, 'agente');
    const exported = [fs.readFileSync(exp.markdownPath, 'utf8'), fs.readFileSync(exp.jsonPath, 'utf8')];
    const list = P.pCaseList(await app.listCases());
    const statusProjected = status.artifacts.map(P.pArtifact);

    for (const [name, v] of Object.entries({ ov, threads, sorted, th, others, f, statusProjected, exp: exp.markdown, exported, list })) {
      assert.deepEqual(leaks(v), [], `vazamento em ${name}`);
    }
    assert.ok(!JSON.stringify(statusProjected).includes(root), 'caminho do original não vai ao agente');
  } finally { done(); }
});

test('discard: agent only previews; execution needs the preview id and removes product files only', async () => {
  const root = tmpDir('jda-root-');
  const p = fs.copyFileSync(path.join(FIX, 'hotspot', 'jstack-1.txt'), path.join(root, 'j.txt')) ?? path.join(root, 'j.txt');
  const { app, done } = await makeApp({ roots: [root] });
  try {
    const c = await app.createCase({ title: 'descarte do cliente 123.456.789-09' }, 'agente');
    await app.addArtifactByPath(c.id, { path: p }, 'agente');
    await app.analyze(c.id, {});
    const prev = await app.requestDiscard(c.id, {}, 'agente');
    assert.ok(prev.id && prev.fileCount >= 1);
    assert.deepEqual(leaks(P.pDiscard(prev)), [], 'prévia projetada para o agente mascarada');
    assert.ok(fs.existsSync(p));
    await assert.rejects(app.executeDiscard(c.id, 'nao-existe'));
    await app.executeDiscard(c.id, prev.id);
    assert.ok(fs.existsSync(p), 'o original nunca é apagado pelo descarte');
    await assert.rejects(app.status(c.id), (e) => e.code === 'not_found');
  } finally { done(); }
});

test('agent cannot reach files outside allowed roots', async () => {
  const root = tmpDir('jda-root-');
  const outside = writeFix(tmpDir(), 'x.txt', 'x');
  const { app, done } = await makeApp({ roots: [root] });
  try {
    const c = await app.createCase({ title: 'raízes' }, 'agente');
    await assert.rejects(app.addArtifactByPath(c.id, { path: outside }, 'agente'), (e) => e.code === 'path_rejected');
  } finally { done(); }
});

test('lock column filters combine before pagination and graph includes wait-only threads', async () => {
  const root = tmpDir('jda-lock-filters-');
  const dump = `Full thread dump OpenJDK 64-Bit Server VM (21):
"holder" #1 prio=5 tid=0x101 nid=0x201 runnable
   java.lang.Thread.State: RUNNABLE
    at app.Work.run(Work.java:1)
    - locked <0xabc> (a app.Gate)

"blocked" #2 prio=5 tid=0x102 nid=0x202 waiting for monitor entry
   java.lang.Thread.State: BLOCKED (on object monitor)
    at app.Work.run(Work.java:2)
    - waiting to lock <0xabc> (a app.Gate)

"only-wait" #3 prio=5 tid=0x103 nid=0x203 in Object.wait()
   java.lang.Thread.State: WAITING (on object monitor)
    at java.lang.Object.wait(Native Method)
    - waiting on <0xdef> (a app.Signal)
`;
  const { app, done } = await makeApp({ roots: [root] });
  try {
    const c = await app.createCase({ title: 'Filtros de locks' }, 'usuário');
    await app.addArtifactByPath(c.id, { path: writeFix(root, 'locks.txt', dump) }, 'usuário');
    await app.analyze(c.id, {});
    const res = await app.query(c.id, { kind: 'locks', filter: { cls: 'gate', addr: 'ABC', kind: 'monitor', status: 'disputado', holders: 'HOLDER', waiters: 'blocked' }, pageSize: 1 });
    assert.equal(res.total, 1);
    assert.equal(res.rows[0].addr, '0xabc');
    const empty = await app.query(c.id, { kind: 'locks', filter: { holders: 'absent' } });
    assert.equal(empty.total, 0);
    const waiting = await app.query(c.id, { kind: 'locks', filter: { inWait: 'only-wait' } });
    assert.equal(waiting.total, 1);
    const graph = await app.uiLockGraph(c.id);
    const thread = graph.threads.find((t) => t.name === 'only-wait');
    assert.ok(thread);
    assert.ok(graph.edges.some((e) => e.from === thread.id && e.type === 'liberou_em_wait'));
    assert.ok(graph.monitors.some((m) => m.addr === '0xdef'));
  } finally { done(); }
});

test('UI matrix returns threads beyond the old 400-row cut for client filtering', async () => {
  const root = tmpDir('jda-matrix-all-');
  const dump = 'Full thread dump OpenJDK 64-Bit Server VM (21):\n' + Array.from({ length: 405 }, (_, i) =>
    `"worker-${i}" #${i + 1} prio=5 tid=0x${(i + 256).toString(16)} nid=0x${(i + 1024).toString(16)} runnable\n   java.lang.Thread.State: RUNNABLE\n    at app.Work.run(Work.java:1)\n`).join('\n');
  const { app, done } = await makeApp({ roots: [root] });
  try {
    const c = await app.createCase({ title: 'Matriz completa' }, 'usuário');
    await app.addArtifactByPath(c.id, { path: writeFix(root, 'matrix.txt', dump) }, 'usuário');
    await app.analyze(c.id, {});
    const mx = await app.uiMatrix(c.id);
    assert.equal(mx.total, 405);
    assert.equal(mx.rows.length, 405);
    assert.equal(mx.truncated, false);
  } finally { done(); }
});

test('allowed folders: a previously allowed folder that disappeared does not block adding or removing others', async () => {
  const a = tmpDir(); const b = tmpDir();
  const { app, done } = await makeApp({ roots: [a] });
  try {
    fs.rmSync(a, { recursive: true, force: true }); // e.g. deleted, renamed, or absent where the server runs
    const st = await app.updateSettings({ allowedRoots: [a, b] });
    assert.deepEqual(st.allowedRoots.length, 2);
    const after = await app.updateSettings({ allowedRoots: [fs.realpathSync.native(b)] });
    assert.equal(after.allowedRoots.length, 1);
    await assert.rejects(app.updateSettings({ allowedRoots: [path.join(b, 'nao-existe')] }), (e) => e.code === 'path_rejected');
  } finally { done(); }
});

test('agent availability: only a server with an agent session offers "Ask the agent" (standalone does not)', async () => {
  const { createApp } = await import('../app/create-app.mjs');
  const standalone = createApp({ dataDir: tmpDir(), startQueue: false });
  const copilot = createApp({ dataDir: tmpDir(), startQueue: false, sendToAgent: async () => 'm1' });
  assert.equal(standalone.agentAvailable, false);
  assert.equal(copilot.agentAvailable, true);
  standalone.close(); copilot.close();
});
