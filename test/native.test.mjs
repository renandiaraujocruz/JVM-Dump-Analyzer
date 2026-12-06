// "Heap vs. nativo": real G1 GC log and NMT summaries (Temurin 21), NMT comparison, native rules and the view builder.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FIX } from './helpers.mjs';
import { parseGcLog, parseNmt, compareNmt } from '../analysis/gclog-nmt.mjs';
import { buildModel } from '../analysis/case-model.mjs';
import { buildNativeView } from '../analysis/native-view.mjs';

const read = (n) => fs.readFileSync(path.join(FIX, 'hotspot', n), 'utf8');
const MiB = 1024 ** 2;
const KiB = 1024;

function model(extra) {
  const results = extra.map((r, i) => ({ artifact: { id: `a${i}`, label: `f${i}`, type: r.type, ...(r.mtimeMs != null ? { mtimeMs: r.mtimeMs } : {}) }, status: 'ready', ...r.data }));
  return buildModel({ caseDoc: { id: 'caso-n', profile: null, poolCapacity: {}, findings: [], ruleReviews: [] }, results });
}

test('G1 log with consecutive parenthesised causes: every pause is read, rising floor after Full GC', () => {
  const g = parseGcLog(read('gc-g1.log'));
  assert.equal(g.pauses.length, 6);
  assert.equal(g.pauses[0].kind, 'Pause Young (Normal) (G1 Evacuation Pause)');
  assert.equal(g.summary.fullCount, 4);
  assert.equal(g.summary.risingFloorAfterFull, true);
  assert.deepEqual(g.summary.floorsAfterFull, [29, 35, 40, 47].map((x) => x * MiB));
  assert.equal(g.summary.lastHeapBytes, 104 * MiB);
});

test('NMT summary: facts for heap, threads and classes; Java Heap is not native', () => {
  const n = parseNmt(read('nmt-summary-2.txt'));
  assert.equal(n.isDiff, false);
  assert.equal(n.facts.heapReservedBytes, 256 * MiB);
  assert.equal(n.facts.threads, 45);
  assert.equal(n.facts.classes, 776);
  assert.ok(n.facts.threadStackCommittedBytes > 0);
  assert.equal(n.facts.nonHeapCommittedBytes, n.total.committedBytes - n.facts.heapCommittedBytes);
});

test('NMT summary.diff: current values kept, deltas ignored', () => {
  const n = parseNmt(`Native Memory Tracking:

Total: reserved=2000KB +100KB, committed=1000KB +50KB

-                    Thread (reserved=600KB +60KB, committed=300KB +30KB)
                            (threads #12 +2)
`);
  assert.equal(n.isDiff, true);
  assert.equal(n.total.committedBytes, 1000 * KiB);
  assert.equal(n.rows[0].committedBytes, 300 * KiB);
  assert.equal(n.facts.threads, 12);
});

const nmtText = (thread, heap) => `Native Memory Tracking:

Total: reserved=9000000KB, committed=${thread + heap + 1000}KB

-                 Java Heap (reserved=262144KB, committed=${heap}KB)
-                    Thread (reserved=90000KB, committed=${thread}KB)
                            (threads #10)
-                      Code (reserved=50000KB, committed=1000KB)
`;

test('compareNmt + rules: native growth ≥ 8 MiB is a finding; heap growth is not', () => {
  const a = parseNmt(nmtText(4000, 100000), { artifactId: 'n1', label: 'nmt-1' });
  const b = parseNmt(nmtText(20000, 200000), { artifactId: 'n2', label: 'nmt-2' });
  const c = compareNmt([a, b]);
  assert.equal(c.rows.find((r) => r.category === 'Java Heap').heap, true);
  assert.deepEqual(c.growing.map((r) => r.category), ['Thread']);
  assert.equal(c.nonHeapDeltaBytes, 16000 * KiB);

  const m = model([{ type: 'nmt', data: { nmt: a } }, { type: 'nmt', data: { nmt: b } }]);
  const grow = m.findings.filter((f) => f.rule === 'nmt-cresce');
  assert.equal(grow.length, 1);
  assert.match(String(grow[0].claim), /Thread/);
  const top = m.findings.find((f) => f.rule === 'nmt');
  assert.match(String(top.claim), /Thread/);
  assert.doesNotMatch(String(top.claim), /Java Heap/);

  const onlyHeap = model([{ type: 'nmt', data: { nmt: a } }, { type: 'nmt', data: { nmt: parseNmt(nmtText(4000, 250000)) } }]);
  assert.equal(onlyHeap.findings.filter((f) => f.rule === 'nmt-cresce').length, 0);

  // Attached out of order: the file modification time decides which collection came first.
  const swapped = model([{ type: 'nmt', mtimeMs: 2000, data: { nmt: b } }, { type: 'nmt', mtimeMs: 1000, data: { nmt: a } }]);
  assert.equal(swapped.nmtCompare.from.label, 'nmt-1');
  assert.equal(swapped.nmt.label, 'nmt-2');
  assert.equal(swapped.findings.filter((f) => f.rule === 'nmt-cresce').length, 1);
});

test('native view: figures from NMT and GC log, readings with sources, nothing missing about native memory', () => {
  const m = model([
    { type: 'gclog', data: { gc: parseGcLog(read('gc-g1.log'), { artifactId: 'a0' }) } },
    { type: 'nmt', data: { nmt: parseNmt(read('nmt-summary-1.txt'), { artifactId: 'a1', label: 'nmt-1' }) } },
    { type: 'nmt', data: { nmt: parseNmt(read('nmt-summary-2.txt'), { artifactId: 'a2', label: 'nmt-2' }) } },
  ]);
  const v = buildNativeView(m, { name: (s) => s });
  assert.equal(v.figures.heapLimit.bytes, 256 * MiB);
  assert.ok(v.figures.heapUsed.bytes > 0);
  assert.ok(v.nmtCompare);
  assert.ok(v.readings.length > 0 && v.readings.every((r) => r.text && r.source));
  assert.equal(JSON.stringify(v).includes('NaN'), false);
  const agent = buildNativeView(m, { name: (s) => s, forAgent: true });
  assert.equal(agent.gc.pauses, undefined);
});

test('GC log: causes with nested parentheses ("Pause Full (System.gc())") are read', () => {
  const log = [
    '[2026-12-06T00:22:48.668+0000][0.825s][info][gc] GC(1) Pause Full (System.gc()) 6M->6M(27M) 5.430ms',
    '[2026-12-06T00:22:49.000+0000][1.100s][info][gc] GC(2) Pause Young (Normal) (G1 Evacuation Pause) 14M->9M(27M) 1.200ms',
    '[2026-12-06T00:22:50.085+0000][2.242s][info][gc] GC(3) Pause Full (System.gc()) 12M->8M(27M) 4.898ms',
    '[2026-12-06T00:22:51.499+0000][3.656s][info][gc] GC(5) Pause Full (System.gc()) 14M->11M(27M) 5.510ms',
  ].join('\n');
  const g = parseGcLog(log);
  assert.equal(g.summary.count, 4);
  assert.equal(g.summary.fullCount, 3);
  assert.equal(g.summary.risingFloorAfterFull, true);
});

test('GC log with "time,uptime" decorations: uptime is read from its own bracket and the overhead is computed', () => {
  const log = [
    '[2026-12-06T00:20:10.231+0000][0.100s][info][gc] GC(1) Pause Young (Normal) (G1 Evacuation Pause) 20M->10M(64M) 5.000ms',
    '[2026-12-06T00:20:11.231+0000][1.100s][info][gc] GC(2) Pause Young (Normal) (G1 Evacuation Pause) 30M->12M(64M) 5.000ms',
  ].join('\n');
  const g = parseGcLog(log);
  assert.equal(g.pauses[0].uptimeS, 0.1);
  assert.equal(g.pauses[0].time, '2026-12-06T00:20:10.231+0000');
  assert.equal(g.summary.spanS, 1);
  assert.equal(g.summary.gcOverheadPct, 1);
});

