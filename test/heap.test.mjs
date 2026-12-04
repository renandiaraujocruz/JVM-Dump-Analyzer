// Heap result built from a real MAT 1.17 report (spike HPROF) — values cross-checked with MAT itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { FIX } from './helpers.mjs';
import { buildHprofResult } from '../heap/analyzer.mjs';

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
