// Golden Python↔JS: the JS cross-sample comparison in "name" mode must match spec-council's
// thread_dump_summary.py (output frozen in fixtures/hotspot/python-golden.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FIX } from './helpers.mjs';
import { parseHotspot } from '../analysis/threaddump-hotspot.mjs';
import { parseJavacore } from '../analysis/javacore.mjs';
import { parseHistogram, compareHistograms } from '../analysis/histogram.mjs';
import { parseJsonThreadDump } from '../analysis/threaddump-json.mjs';
import { detectBuffer } from '../analysis/detect.mjs';
import { crossCompare } from '../analysis/case-model.mjs';

const read = (...p) => fs.readFileSync(path.join(FIX, ...p), 'utf8');
const hs = (n) => parseHotspot(read('hotspot', `jstack-${n}.txt`), { artifactId: `a${n}`, label: `jstack-${n}` });

function samples() {
  return [1, 2, 3].map((n) => {
    const s = hs(n)[0];
    s._order = n;
    s.threads.forEach((t, i) => { t.id = `${s.id}:t${i}`; });
    return s;
  });
}

test('golden: thread counts and repeated stacks match thread_dump_summary.py', () => {
  const py = JSON.parse(read('hotspot', 'python-golden.json')).across;
  const ss = samples();
  assert.deepEqual(ss.map((s) => s.threads.length), py.thread_counts);
  const js = crossCompare(ss, { by: 'name' });
  const pyStuck = py.stuck_non_idle.map((x) => `${x.thread}|${x.state}`).sort();
  const jsStuck = js.repeated.map((x) => `${x.name}|${x.state}`).sort();
  assert.equal(js.repeated.length, py.stuck_total);
  assert.deepEqual(jsStuck, pyStuck);
});

test('golden: CPU deltas match thread_dump_summary.py', () => {
  const py = JSON.parse(read('hotspot', 'python-golden.json')).across;
  const js = crossCompare(samples(), { by: 'name' });
  const pyCpu = Object.fromEntries(py.top_cpu_delta.map((x) => [x.thread, x.cpu_delta_ms]));
  const jsCpu = Object.fromEntries(js.cpu.map((x) => [x.name, x.deltaMs]));
  assert.deepEqual(Object.keys(jsCpu).sort(), Object.keys(pyCpu).sort());
  for (const k of Object.keys(pyCpu)) assert.ok(Math.abs(jsCpu[k] - pyCpu[k]) < 0.11, `${k}: ${jsCpu[k]} vs ${pyCpu[k]}`);
});

test('kill -3 log with several dumps yields one snapshot per dump, with time', () => {
  const s = parseHotspot(read('hotspot', 'kill3-log.txt'), { artifactId: 'k', label: 'log' });
  assert.ok(s.length >= 2, `esperava ≥2 dumps, veio ${s.length}`);
  for (const x of s) assert.ok(x.threads.length > 10);
});

test('jcmd Thread.print and JSON thread dump are detected and parsed', () => {
  assert.equal(detectBuffer(Buffer.from(read('hotspot', 'jcmd-thread-print.txt'))), 'threaddump-hotspot');
  assert.equal(detectBuffer(Buffer.from(read('hotspot', 'threads.json'))), 'threaddump-json');
  const j = parseJsonThreadDump(read('hotspot', 'threads.json'), { artifactId: 'j' });
  assert.ok(j.length >= 1 && j[0].threads.length > 0);
});

test('javacore: threads, original states and missing fields stay "não informado"', () => {
  assert.equal(detectBuffer(Buffer.from(read('openj9', 'javacore-1.txt'))), 'javacore');
  const [s] = parseJavacore(read('openj9', 'javacore-1.txt'), { artifactId: 'j1', label: 'javacore' });
  assert.equal(s.vm, 'openj9');
  assert.ok(s.threads.length > 10);
  assert.ok(s.threads.some((t) => ['R', 'CW', 'B', 'P', 'CW', 'S', 'Z'].includes(t.stateRaw)), 'estados originais preservados');
  assert.ok(s.threads.some((t) => t.cpuMs != null), 'CPU por thread do 3XMCPUTIME');
});

test('javacore: parses thread headers with and without rawStateValue', () => {
  const text = [
    '0SECTION       THREADS subcomponent dump routine',
    '3XMTHREADINFO      "legacy" J9VMThread:0x100, omrthread_t:0x200, java/lang/Thread:0x300, state:R, prio=5',
    '4XESTACKTRACE          at java/net/SocketInputStream.socketRead0(Native Method)',
    '3XMTHREADINFO      "modern" J9VMThread:0x101, omrthread_t:0x201, java/lang/Thread:0x301, state:P, rawStateValue:0x80, prio=5',
    '4XESTACKTRACE          at sun/misc/Unsafe.park(Native Method)',
  ].join('\n');
  const [snapshot] = parseJavacore(text);
  assert.deepEqual(snapshot.threads.map((t) => [t.name, t.stateRaw, t.state, t.frames.length]), [
    ['legacy', 'R', 'RUNNABLE', 1],
    ['modern', 'P', 'WAITING', 1],
  ]);
});

test('histograms: HotSpot pair compares within the same source', () => {
  const h1 = parseHistogram(read('hotspot', 'histo-1.txt'), { artifactId: 'h1', label: 'h1' });
  const h2 = parseHistogram(read('hotspot', 'histo-2.txt'), { artifactId: 'h2', label: 'h2' });
  assert.ok(h1.rows.length > 50);
  const c = compareHistograms([h1, h2]);
  assert.ok(c && c.rows.length);
  const j9 = parseHistogram(read('openj9', 'histo-1.txt'), { artifactId: 'h3', label: 'h3' });
  assert.notEqual(j9.source, h1.source, 'OpenJ9 e HotSpot não se misturam na comparação');
});

// ---------- GC log in the JDK 8 format (-Xloggc with -XX:+PrintGCDetails), Parallel / CMS / G1 ----------
import { parseGcLog } from '../analysis/gclog-nmt.mjs';
import { memoryRules } from '../analysis/rules.mjs';
import { gcSeries } from '../analysis/native-view.mjs';

const KB = 1024;
const MB = 1024 ** 2;
const gc8 = (c) => read('hotspot', `gc-jdk8-${c}.log`);

test('GC log JDK 8: the three collectors are detected as gclog', () => {
  for (const c of ['parallel', 'cms', 'g1']) assert.equal(detectBuffer(Buffer.from(gc8(c))), 'gclog', c);
});

test('GC log JDK 8 Parallel: pauses, whole-heap sizes, -XX:MaxHeapSize and the memory rules', () => {
  const g = parseGcLog(gc8('parallel'), { artifactId: 'p', label: 'gc.log' });
  assert.equal(g.format, 'jdk8');
  assert.equal(g.pauses.length, 24);
  const [p0] = g.pauses;
  assert.equal(p0.kind, 'GC (Allocation Failure)');
  assert.equal(p0.time, '2026-12-06T10:00:01.300+0000');
  assert.equal(p0.uptimeS, 1.3);
  assert.deepEqual([p0.beforeBytes, p0.afterBytes, p0.heapBytes], [186000 * KB, 158000 * KB, 216064 * KB]);
  assert.equal(p0.pauseMs, 50);
  assert.equal(g.pauses[3].kind, 'Full GC (Ergonomics)');
  assert.equal(g.summary.fullCount, 6);
  assert.equal(g.summary.risingFloorAfterFull, true);
  assert.equal(g.summary.heapMaxBytes, 256 * MB);
  assert.equal(g.summary.spanS, 11.5);
  assert.ok(g.summary.gcOverheadPct > 20);
  const ids = memoryRules({ gc: g }).map((f) => f.rule);
  assert.ok(ids.includes('heap-perto-limite'), ids.join());
  assert.ok(ids.includes('gc-sobrecarga'), ids.join());
});

test('GC log JDK 8 CMS: ParNew, initial mark / remark without heap, concurrent phases skipped, concurrent mode failure', () => {
  const g = parseGcLog(gc8('cms'));
  assert.deepEqual(g.pauses.map((p) => p.kind), ['GC (Allocation Failure)', 'GC (Allocation Failure)', 'GC (CMS Initial Mark)', 'GC (CMS Final Remark)', 'GC (Allocation Failure)', 'Full GC (Allocation Failure)', 'Full GC (System.gc())']);
  assert.deepEqual([g.pauses[0].beforeBytes, g.pauses[0].afterBytes, g.pauses[0].heapBytes], [69952 * KB, 12000 * KB, 253440 * KB]);
  assert.equal(g.pauses[0].pauseMs, 12.5, 'the outer pause, not the ParNew one');
  assert.equal(g.pauses[2].afterBytes, null);
  assert.equal(g.pauses[2].heapBytes, 253440 * KB);
  assert.equal(g.pauses[3].pauseMs, 8);
  const cmf = g.pauses[5];
  assert.deepEqual([cmf.beforeBytes, cmf.afterBytes, cmf.pauseMs], [240000 * KB, 160000 * KB, 501.235]);
  assert.equal(g.pauses[0].time, null);
  assert.equal(g.summary.fullCount, 2);
  assert.deepEqual(g.summary.floorsAfterFull, [160000 * KB, 162000 * KB]);
  assert.equal(g.summary.lastAfterBytes, 162000 * KB);
  assert.equal(gcSeries(g.pauses).count, 5, 'pauses without heap stay out of the chart');
});

test('GC log JDK 8 G1: multi-line details, remark / cleanup, Full GC; dates only become seconds since the first pause', () => {
  const g = parseGcLog(gc8('g1'));
  assert.deepEqual(g.pauses.map((p) => p.kind), ['GC pause (G1 Evacuation Pause) (young)', 'GC pause (G1 Evacuation Pause) (young)', 'GC pause (G1 Humongous Allocation) (young) (initial-mark)', 'GC remark', 'GC cleanup', 'GC pause (G1 Evacuation Pause) (mixed)', 'Full GC (Allocation Failure)']);
  assert.deepEqual([g.pauses[0].beforeBytes, g.pauses[0].afterBytes, g.pauses[0].heapBytes], [24 * MB, 5120 * KB, 256 * MB]);
  assert.equal(g.pauses[0].pauseMs, 12.346);
  assert.equal(g.pauses[3].pauseMs, 3);
  assert.equal(g.pauses[3].afterBytes, null);
  assert.deepEqual(g.pauses.map((p) => p.uptimeS), [0, 1, 2, 2.11, 2.12, 3, 8]);
  assert.equal(g.summary.spanS, 8);
  assert.deepEqual(g.summary.floorsAfterFull, [200 * MB]);
  assert.equal(g.summary.lastHeapBytes, 256 * MB);
  assert.equal(g.limits.length, 2, 'notes that time counts from the first pause');
  assert.equal(gcSeries(g.pauses).timed, true);
});

test('GC log JDK 8 with decimal comma (pt_BR locale) and without stamps', () => {
  const g = parseGcLog([
    '1,500: [GC (Allocation Failure) [PSYoungGen: 1024K->512K(2048K)] 4096K->3584K(8192K), 0,0100000 secs] [Times: user=0,01 sys=0,00, real=0,01 secs]',
    '2,500: [GC pause (G1 Evacuation Pause) (young) 24,0M->5120,0K(256,0M), 0,0200000 secs]',
  ].join('\n'));
  assert.deepEqual(g.pauses.map((p) => [p.uptimeS, p.afterBytes, p.pauseMs]), [[1.5, 3584 * KB, 10], [2.5, 5120 * KB, 20]]);
  const n = parseGcLog('[GC (Allocation Failure) [PSYoungGen: 1024K->512K(2048K)] 4096K->3584K(8192K), 0.0100000 secs]');
  assert.equal(n.pauses.length, 1);
  assert.equal(n.pauses[0].uptimeS, null);
  assert.equal(n.summary.spanS, null);
});

test('GC log JDK 8: an application log that mentions GC is not taken for a GC log', () => {
  const serverLog = [
    '2026-12-06 10:00:01,234 INFO  [stdout] (default task-1) [GC (Allocation Failure) 4096K->3584K(8192K), 0.0100000 secs]',
    '2026-12-06 10:00:02,000 WARN  [org.jboss.as] (MSC service thread) [GC] memória baixa, limpeza levou 0.5 secs',
    '[GC] cache limpo',
  ].join('\n');
  assert.ok(detectBuffer(Buffer.from(serverLog)).unsupported);
  assert.equal(parseGcLog(serverLog).pauses.length, 0);
  // A unified log keeps being read as such.
  assert.equal(parseGcLog(read('hotspot', 'gc-g1.log')).format, 'unified');
});
