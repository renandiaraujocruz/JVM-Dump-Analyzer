// Heap result built from a real MAT 1.17 report (spike HPROF) — values cross-checked with MAT itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FIX, offlineEngine, tmpDir } from './helpers.mjs';
import { buildHprofResult } from '../heap/analyzer.mjs';
import { runNativePhd } from '../heap/runner-jdmpview.mjs';
import { createApp } from '../app/create-app.mjs';

test('MAT golden: top dominator, thread retained size and typed links', async () => {
  const r = await buildHprofResult(path.join(FIX, 'heap-golden'));
  assert.equal(r.capabilities.retained, 'supported');
  const top = r.dominators[0];
  assert.match(top.cls, /Workload/);
  assert.equal(top.retained, 71690984);
  assert.ok(Math.abs(top.pct - 83.19) < 0.05, `pct ${top.pct}`);
  const t = r.threads.find((x) => x.name === 'reactor-http-nio-2');
  assert.ok(t, 'thread do .threads associada ao nome do MAT');
  assert.equal(t.retained, 10489256);
  assert.ok(r.links.some((l) => l.type === 'referencesFromFrame' && l.state === 'demonstrado'));
  for (const d of r.dominators.slice(0, 20)) {
    if (!d.threadName) assert.ok(d.links && d.links.length, `${d.label}: elo ou motivo de não atribuível`);
  }
  assert.ok(r.warnings.some((w) => w.code === 'no_locals'), 'sem locals.csv o limite é declarado');
});

test('configured local jdmpview processes PHD without Docker; HPROF still requires Docker', async () => {
  const root = tmpDir('jda-native-root-');
  const dataDir = tmpDir('jda-native-data-');
  const phd = path.join(root, 'sample.phd');
  const hprof = path.join(root, 'sample.hprof');
  fs.writeFileSync(phd, Buffer.concat([Buffer.from([0, 18]), Buffer.from('portable heap dump'), Buffer.alloc(20)]));
  fs.writeFileSync(hprof, 'JAVA PROFILE 1.0.2\0');
  const calls = [];
  const nativePhd = async (args) => {
    calls.push(args);
    fs.writeFileSync(path.join(args.outDir, 'phd-info.txt'), 'instances  total size on heap class name\n  2  128  example.Class\n');
    return { warnings: [] };
  };
  const app = createApp({ dataDir, engine: offlineEngine, nativePhd, startQueue: false });
  try {
    await app.updateSettings({ allowedRoots: [root] });
    await assert.rejects(app.updateSettings({ jdmpviewPath: 'relative' }), (e) => e.code === 'invalid_input');
    const c = await app.createCase({ title: 'PHD' }, 'agente');
    const a = await app.addArtifactByPath(c.id, { path: phd }, 'agente');
    const h = await app.addArtifactByPath(c.id, { path: hprof }, 'agente');
    assert.equal((await app.analyze(c.id, { artifactIds: [a.id], level: 'aprofundar' }))[0].status, 'blocked');
    await app.updateSettings({ jdmpviewPath: process.execPath });
    const result = await app.analyze(c.id, { artifactIds: [a.id, h.id], level: 'aprofundar' });
    assert.equal(result[0].status, 'queued');
    assert.equal(result[1].status, 'blocked');
    await app.queue.tick();
    let status;
    for (let i = 0; i < 100; i++) {
      status = await app.status(c.id);
      if (status.artifacts.find((x) => x.id === a.id).deep.state !== 'running') break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(status.artifacts.find((x) => x.id === a.id).deep.state, 'done');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].executable, process.execPath);
    const model = await app.loadModel(c.id);
    assert.equal(model.m.heaps[0].histogram[0].cls, 'example.Class');
    await app.updateSettings({ jdmpviewPath: null });
    assert.equal((await app.analyze(c.id, { artifactIds: [a.id], level: 'aprofundar' }))[0].status, 'blocked');
  } finally {
    app.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('local jdmpview reports launch failure and cancellation', async () => {
  const outDir = tmpDir('jda-native-run-');
  try {
    const args = { inputPath: path.join(outDir, 'input.phd'), outDir };
    await assert.rejects(runNativePhd({ ...args, executable: path.join(outDir, 'missing-executable') }), (e) => e.code === 'engine_unavailable');
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(runNativePhd({ ...args, executable: process.execPath, signal: controller.signal }), (e) => e.code === 'cancelled');
  } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
});
