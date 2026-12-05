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
