// Rules: each with a positive and a negative case; homonyms; links vocabulary; "retido" absent without MAT.
import test from 'node:test';
import assert from 'node:assert/strict';
import { jstack } from './helpers.mjs';
import { parseHotspot } from '../analysis/threaddump-hotspot.mjs';
import { buildModel } from '../analysis/case-model.mjs';

function model(texts, { profile = null, poolCapacity = {} } = {}) {
  const results = texts.map((t, i) => ({
    artifact: { id: `a${i}`, label: `d${i}`, type: 'threaddump-hotspot' }, status: 'ready',
    snapshots: parseHotspot(t, { artifactId: `a${i}`, label: `d${i}` }),
  }));
  return buildModel({ caseDoc: { id: 'caso-x', profile, poolCapacity, findings: [], ruleReviews: [] }, results });
}
const rules = (m, r) => m.findings.filter((f) => f.rule === r);

const DEADLOCK = `Found one Java-level deadlock:
=============================
"t-a":
  waiting to lock monitor 0x00007f (object 0x00000000aaaa0001, a java.lang.Object),
  which is held by "t-b"

"t-b":
  waiting to lock monitor 0x00007e (object 0x00000000aaaa0002, a java.lang.Object),
  which is held by "t-a"

Found 1 deadlock.`;

const deadlockThreads = [
  { name: 't-a', state: 'BLOCKED', detail: 'on object monitor', frames: ['app.A.run(A.java:10)', 'java.lang.Thread.run(Thread.java:840)'], waitLock: ['0x00000000aaaa0001', 'java.lang.Object'], locked: [['0x00000000aaaa0002', 'java.lang.Object', 0]] },
  { name: 't-b', state: 'BLOCKED', detail: 'on object monitor', frames: ['app.B.run(B.java:10)', 'java.lang.Thread.run(Thread.java:840)'], waitLock: ['0x00000000aaaa0002', 'java.lang.Object'], locked: [['0x00000000aaaa0001', 'java.lang.Object', 0]] },
];

test('deadlock declared by the JVM → observação with lock links; no deadlock → nothing', () => {
  const m = model([jstack(deadlockThreads, { deadlock: DEADLOCK })]);
  const d = rules(m, 'deadlock');
  assert.equal(d.length, 1);
  assert.equal(d[0].status, 'observação');
  assert.ok(d[0].links.some((l) => l.type === 'tenta_adquirir'));
  const neg = model([jstack([{ name: 'w', state: 'BLOCKED', frames: ['app.C.x(C.java:1)'], waitLock: ['0x00000000bbbb0001', 'java.lang.Object'] }, { name: 'h', frames: ['app.C.y(C.java:2)'], locked: [['0x00000000bbbb0001', 'java.lang.Object', 0]] }])]);
  assert.equal(rules(neg, 'deadlock').length, 0);
  assert.equal(rules(neg, 'ciclo').length, 0);
});

test('inferred cycle without JVM declaration is a hipótese, never observação', () => {
  const m = model([jstack(deadlockThreads)]);
  const c = rules(m, 'ciclo');
  assert.equal(c.length, 1);
  assert.equal(c[0].status, 'hipótese');
});

test('event loop blocked (positive) vs event loop idle in epoll (negative)', () => {
  const pos = model([jstack([{ name: 'reactor-http-nio-2', state: 'TIMED_WAITING', detail: 'sleeping', frames: ['java.lang.Thread.sleep(Native Method)', 'app.Ctrl.handle(Ctrl.java:20)', 'reactor.netty.http.server.HttpServerOperations.onInboundNext(HttpServerOperations.java:1)'] }])], { profile: 'spring-boot' });
  assert.equal(rules(pos, 'event-loop-bloqueado').length, 1);
  const neg = model([jstack([{ name: 'reactor-http-nio-2', frames: ['io.netty.channel.epoll.Native.epollWait(Native Method)', 'io.netty.channel.epoll.EpollEventLoop.epollWait(EpollEventLoop.java:1)', 'io.netty.channel.epoll.EpollEventLoop.run(EpollEventLoop.java:2)'] }])], { profile: 'spring-boot' });
  assert.equal(rules(neg, 'event-loop-bloqueado').length, 0);
});

test('single busy scheduling-1 (positive) vs idle scheduling-1 or a pool of schedulers (negative)', () => {
  const busy = { name: 'scheduling-1', frames: ['app.Job.run(Job.java:5)', 'org.springframework.scheduling.support.ScheduledMethodRunnable.run(ScheduledMethodRunnable.java:1)'] };
  assert.equal(rules(model([jstack([busy])], { profile: 'spring-boot' }), 'scheduling-unico').length, 1);
  const idle = { name: 'scheduling-1', state: 'WAITING', detail: 'parking', frames: ['jdk.internal.misc.Unsafe.park(Native Method)', 'java.util.concurrent.locks.LockSupport.park(LockSupport.java:1)', 'java.util.concurrent.ScheduledThreadPoolExecutor$DelayedWorkQueue.take(ScheduledThreadPoolExecutor.java:1)'], park: ['0x00000000cccc0001', 'java.util.concurrent.locks.AbstractQueuedSynchronizer$ConditionObject'] };
  assert.equal(rules(model([jstack([idle])], { profile: 'spring-boot' }), 'scheduling-unico').length, 0);
  assert.equal(rules(model([jstack([busy, { ...busy, name: 'scheduling-2' }])], { profile: 'spring-boot' }), 'scheduling-unico').length, 0);
});

test('busy Finalizer (positive) vs Finalizer waiting on its queue (negative)', () => {
  const pos = model([jstack([{ name: 'Finalizer', state: 'BLOCKED', frames: ['app.Res.finalize(Res.java:9)', 'java.lang.ref.Finalizer.invokeFinalizeMethod(Native Method)', 'java.lang.ref.Finalizer$FinalizerThread.run(Finalizer.java:173)'], waitLock: ['0x00000000dddd0001', 'java.lang.Object'] }])]);
  assert.equal(rules(pos, 'finalizer').length, 1);
  const neg = model([jstack([{ name: 'Finalizer', state: 'WAITING', frames: ['java.lang.Object.wait(Native Method)', 'java.lang.ref.ReferenceQueue.remove(ReferenceQueue.java:155)', 'java.lang.ref.Finalizer$FinalizerThread.run(Finalizer.java:173)'] }])]);
  assert.equal(rules(neg, 'finalizer').length, 0);
});

test('pool saturation only appears with an informed capacity', () => {
  const ts = [1, 2, 3].map((i) => ({ name: `default task-${i}`, frames: ['java.net.SocketInputStream.socketRead0(Native Method)', 'app.Dao.q(Dao.java:3)'] }));
  assert.equal(rules(model([jstack(ts)], { profile: 'jboss-eap' }), 'pool-saturado').length, 0);
  assert.equal(rules(model([jstack(ts)], { profile: 'jboss-eap', poolCapacity: { 'default task': 3 } }), 'pool-saturado').length, 1);
});

test('homonymous threads are kept apart (no merge) and repeated-stack check uses identity', () => {
  const twin = (f) => [{ name: 'worker', tid: 41, frames: [f] }, { name: 'worker', tid: 42, frames: ['app.Other.y(O.java:1)'] }];
  const m = model([jstack(twin('app.W.x(W.java:1)'), { time: '2026-12-04 10:00:00' }), jstack(twin('app.W.x(W.java:1)'), { time: '2026-12-04 10:00:10' })]);
  const s = m.samples[0];
  assert.equal(s.threads.filter((t) => t.name === 'worker').length, 2);
  assert.ok(m.cross.repeated.filter((r) => r.name === 'worker').length === 2, 'cada homônima comparada consigo mesma');
});

test('without a heap dump nothing claims "retido" (dominates links absent)', () => {
  const m = model([jstack(deadlockThreads, { deadlock: DEADLOCK })]);
  assert.ok(!m.findings.some((f) => f.links.some((l) => l.type === 'dominates')));
  assert.ok(m.overview.cannot.some((c) => /retid|heap/i.test(typeof c === 'string' || c instanceof String ? String(c) : c.text)));
});

// Regressions found by the examples/ cases (real JDK 21 / OpenJ9 dumps).
test('automatic profile uses the top suggestion: event loop rule works without choosing a profile', () => {
  const threads = [
    { name: 'reactor-http-nio-3', state: 'TIMED_WAITING', detail: 'sleeping', frames: ['java.lang.Thread.sleep(Native Method)', 'com.exemple.web.ProductHandler.getProduct(ProductHandler.java:8)'] },
    { name: 'http-nio-8080-exec-1', state: 'WAITING', detail: 'parking', frames: ['jdk.internal.misc.Unsafe.park(Native Method)', 'java.util.concurrent.LinkedBlockingQueue.take(LinkedBlockingQueue.java:435)'] },
  ];
  const m = model([jstack(threads)]);
  assert.equal(rules(m, 'event-loop-bloqueado').length, 1);
  assert.equal(rules(model([jstack(threads)], { profile: 'generic' }), 'event-loop-bloqueado').length, 0);
});

test('HotSpot JDK 21 "waiting on the Class initialization monitor" → class-init finding', () => {
  const t = jstack([
    { name: 'w-1', frames: ['com.exemple.config.FeatureFlags.loadFromConfigServer(FeatureFlags.java:20)', 'com.exemple.config.FeatureFlags.<clinit>(FeatureFlags.java:11)'], state: 'TIMED_WAITING', detail: 'sleeping' },
    { name: 'w-2', frames: ['com.exemple.demo.Main.lambda$main$9(Main.java:78)', 'java.lang.Thread.run(Thread.java:1583)'] },
  ]).replace('\tat com.exemple.demo.Main.lambda$main$9(Main.java:78)', '\tat com.exemple.demo.Main.lambda$main$9(Main.java:78)\n\t- waiting on the Class initialization monitor for com.exemple.config.FeatureFlags');
  const f = rules(model([t]), 'class-init');
  assert.equal(f.length, 1);
  assert.match(String(f[0].claim), /w-1/);
});

test('idle workers parked on a Condition are not "waiting without a holder", even without -l', () => {
  const idle = (n) => ({ name: `pool-1-thread-${n}`, state: 'WAITING', detail: 'parking', frames: ['jdk.internal.misc.Unsafe.park(Native Method)', 'java.util.concurrent.locks.AbstractQueuedSynchronizer$ConditionObject.await(AbstractQueuedSynchronizer.java:1)', 'java.util.concurrent.LinkedBlockingQueue.take(LinkedBlockingQueue.java:435)'], park: ['0x00000000cccc0001', 'java.util.concurrent.locks.AbstractQueuedSynchronizer$ConditionObject'] });
  const noL = jstack([idle(1), idle(2), idle(3)]).replace(/\n   Locked ownable synchronizers:\n\t- None\n/g, '\n');
  assert.equal(rules(model([noL]), 'sem-detentora').length, 0);
});

test('JVM internal threads with Java frames are not reported as "repeated stack"', () => {
  const attach = { name: 'Attach API wait loop', tid: 501, frames: ['openj9.internal.tools.attach.target.IPC.waitSemaphore(Native Method)', 'openj9.internal.tools.attach.target.WaitLoop.run(WaitLoop.java:1)'] };
  const busy = { name: 'worker-1', tid: 502, frames: ['com.exemple.integration.PaymentGatewayClient.awaitSettlement(PaymentGatewayClient.java:11)'] };
  const m = model([jstack([attach, busy]), jstack([attach, busy], { time: '2026-12-04 10:00:05' })]);
  const names = rules(m, 'stack-repetida').map((f) => String(f.claim));
  assert.ok(names.some((c) => c.includes('worker-1')));
  assert.ok(!names.some((c) => c.includes('Attach API')));
});

test('matrix: "same stack" separates active threads from idle ones; frames are searchable', async () => {
  const { buildMatrix } = await import('../analysis/case-model.mjs');
  const fr = (...xs) => xs.map((text) => ({ text, raw: text }));
  const busy = { name: 'http-nio-8080-exec-1', state: 'TIMED_WAITING', idle: false, frames: fr('java.lang.Thread.sleep', 'com.exemple.payment.PaymentGatewayClient.awaitSettlement'), stackSig: 'A' };
  const idle = { name: 'http-nio-8080-exec-2', state: 'WAITING', idle: true, frames: fr('jdk.internal.misc.Unsafe.park'), stackSig: 'B' };
  const samples = [1, 2].map((i) => ({ id: `s${i}`, label: `d${i}`, threads: [{ ...busy, id: `b${i}` }, { ...idle, id: `i${i}` }] }));
  const mx = buildMatrix(samples, Infinity, { frames: true });
  const row = (n) => mx.rows.find((r) => r.name === n);
  assert.equal(row('http-nio-8080-exec-1').sameStack, true);
  assert.equal(row('http-nio-8080-exec-1').repeated, true);
  assert.equal(row('http-nio-8080-exec-2').sameStack, true);
  assert.equal(row('http-nio-8080-exec-2').repeated, false);
  assert.ok(row('http-nio-8080-exec-1').frames.includes('com.exemple.payment.PaymentGatewayClient.awaitSettlement'));
  assert.equal(buildMatrix(samples).rows[0].frames, undefined);
});
