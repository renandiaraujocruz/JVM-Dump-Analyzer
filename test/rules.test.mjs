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

// Real JBoss EAP 7 / JDK 8 shapes (pod with 204 threads): NIO selectors hold their own monitors, a JDK 8 TimerThread
// in Object.wait() prints "- locked" without "- waiting on", and jboss-threads workers park on the executor itself.
const selector = (name, tid) => ({ name, tid, frames: ['sun.nio.ch.EPollArrayWrapper.epollWait(Native Method)', 'sun.nio.ch.EPollArrayWrapper.poll(EPollArrayWrapper.java:269)', 'sun.nio.ch.EPollSelectorImpl.doSelect(EPollSelectorImpl.java:93)', 'sun.nio.ch.SelectorImpl.lockAndDoSelect(SelectorImpl.java:86)', 'sun.nio.ch.SelectorImpl.select(SelectorImpl.java:97)', 'org.xnio.nio.WorkerThread.run(WorkerThread.java:563)'], locked: [[`0x00000006d18018f${tid % 10}`, 'sun.nio.ch.Util$3', 3], [`0x00000006d18019${tid % 10}0`, 'sun.nio.ch.EPollSelectorImpl', 3]] });
const acceptor = { name: 'TcpServer.Acceptor[7600]-2', tid: 183, frames: ['java.net.PlainSocketImpl.socketAccept(Native Method)', 'java.net.AbstractPlainSocketImpl.accept(AbstractPlainSocketImpl.java:409)', 'java.net.ServerSocket.implAccept(ServerSocket.java:560)', 'java.net.ServerSocket.accept(ServerSocket.java:528)'], locked: [['0x00000006d1aa0001', 'java.net.SocksSocketImpl', 1]] };
const jdk8Timer = (n) => ({ name: `Timer-${n}`, tid: 300 + n, state: 'WAITING', detail: 'on object monitor', frames: ['java.lang.Object.wait(Native Method)', 'java.lang.Object.wait(Object.java:502)', 'java.util.TimerThread.mainLoop(Timer.java:526)', 'java.util.TimerThread.run(Timer.java:505)'], locked: [[`0x00000006d943159${n}`, 'java.util.TaskQueue', 2]] });
const jbossWorker = (n) => ({ name: `default task-${n}`, tid: 700 + n, state: 'TIMED_WAITING', detail: 'parking', frames: ['sun.misc.Unsafe.park(Native Method)', 'java.util.concurrent.locks.LockSupport.parkNanos(LockSupport.java:215)', 'org.jboss.threads.EnhancedQueueExecutor$ThreadBody.run(EnhancedQueueExecutor.java:1421)', 'java.lang.Thread.run(Thread.java:750)'], park: ['0x00000006d6079228', 'org.jboss.threads.EnhancedQueueExecutor'] });
const reaper = { name: 'Transaction Reaper', tid: 90, state: 'TIMED_WAITING', detail: 'on object monitor', frames: ['java.lang.Object.wait(Native Method)', 'com.arjuna.ats.internal.arjuna.coordinator.ReaperThread.run(ReaperThread.java:90)'] };
const pod = [selector('default I/O-1', 152), selector('XNIO-1 Accept', 167), acceptor, jdk8Timer(1), jdk8Timer(2), jbossWorker(1), jbossWorker(2), jbossWorker(3), reaper];
const podModel = () => model([0, 11, 22].map((s) => jstack(pod, { time: `2026-12-07 15:17:${String(16 + s).padStart(2, '0')}` })));

test('idle: selectors, acceptors, JDK 8 timers and jboss-threads workers holding uncontended locks are idle', () => {
  const snap = podModel().samples[0];
  const idle = (n) => snap.threads.find((t) => t.name === n).idle;
  for (const n of ['default I/O-1', 'XNIO-1 Accept', 'TcpServer.Acceptor[7600]-2', 'Timer-1', 'default task-1']) assert.equal(idle(n), true, n);
  assert.equal(idle('Transaction Reaper'), false, 'Object.wait sem marcador continua não ocioso');
});

test('idle: a thread holding a monitor another thread waits for is not idle, even in a selector', () => {
  const holder = selector('io-1', 11);
  const waiter = { name: 'w', tid: 12, state: 'BLOCKED', detail: 'on object monitor', frames: ['app.X.y(X.java:1)'], waitLock: [holder.locked[0][0], 'sun.nio.ch.Util$3'] };
  const snap = model([jstack([holder, waiter])]).samples[0];
  assert.equal(snap.threads.find((t) => t.name === 'io-1').idle, false);
});

test('rules on an idle JBoss pod: no "repeated stack" per selector and no "waiting without holder" for pool workers', () => {
  const m = podModel();
  assert.deepEqual(rules(m, 'stack-repetida').map((f) => String(f.claim)), []);
  assert.equal(rules(m, 'sem-detentora').length, 0);
  const waits = rules(m, 'stack-repetida-espera');
  assert.equal(waits.length, 1, 'esperas repetidas sem lock disputado viram um achado só');
  assert.ok(String(waits[0].claim).includes('Transaction Reaper'));
});

test('"repeated stack" per thread stays for RUNNABLE work and for waits on a lock another thread holds', () => {
  const hot = { name: 'worker-9', tid: 9, frames: ['com.exemple.Calc.loop(Calc.java:10)'] };
  const holder = { name: 'h', tid: 20, frames: ['com.exemple.Slow.io(Slow.java:5)'], locked: [['0x00000000dddd0001', 'java.lang.Object', 0]] };
  const blocked = { name: 'b', tid: 21, state: 'BLOCKED', detail: 'on object monitor', frames: ['com.exemple.Slow.enter(Slow.java:1)'], waitLock: ['0x00000000dddd0001', 'java.lang.Object'] };
  const m = model([0, 1, 2].map((s) => jstack([hot, holder, blocked], { time: `2026-12-04 10:00:0${s * 3}` })));
  const claims = rules(m, 'stack-repetida').map((f) => String(f.claim));
  for (const n of ['worker-9', '"b"']) assert.ok(claims.some((c) => c.includes(n)), n);
  assert.equal(rules(m, 'stack-repetida-espera').length, 0);
});

test('"waiting without holder": with -l the next step does not ask for -l again', () => {
  const waiter = (n) => ({ name: `job-${n}`, tid: 40 + n, state: 'WAITING', detail: 'parking', frames: ['sun.misc.Unsafe.park(Native Method)', 'java.util.concurrent.locks.LockSupport.park(LockSupport.java:175)', 'com.exemple.Gate.pass(Gate.java:3)'], park: ['0x00000000eeee0001', 'java.util.concurrent.locks.ReentrantLock$NonfairSync'] });
  const f = rules(model([jstack([waiter(1), waiter(2)])]), 'sem-detentora');
  assert.equal(f.length, 1);
  assert.ok(!String(f[0].nextStep).includes('jstack -l'), String(f[0].nextStep));
});

test('"many timers": 20 or more java.util.Timer threads point to the OQL example; a few do not', () => {
  const timer = (n) => ({ name: `Timer-${n}`, tid: 100 + n, state: 'WAITING', detail: 'on object monitor', frames: ['java.lang.Object.wait(Native Method)', 'java.util.TimerThread.mainLoop(Timer.java:552)', 'java.util.TimerThread.run(Timer.java:505)'] });
  const many = rules(model([jstack(Array.from({ length: 25 }, (_, i) => timer(i)))]), 'muitos-timers');
  assert.equal(many.length, 1);
  assert.match(String(many[0].claim), /^25 threads/);
  assert.match(String(many[0].nextStep), /OQL/);
  assert.equal(rules(model([jstack(Array.from({ length: 5 }, (_, i) => timer(i)))]), 'muitos-timers').length, 0);
});
