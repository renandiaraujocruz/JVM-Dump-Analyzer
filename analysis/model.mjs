// Normalized model shared by every adapter. Each result declares capabilities, units, truncation,
// provenance and the reason for anything absent.
import { tr } from '../i18n/server.mjs';

export const MODEL_VERSION = 1;

export const IDLE_MARKERS = [
  'ThreadPoolExecutor.getTask', 'LinkedBlockingQueue.take', 'LinkedBlockingQueue.poll',
  'SynchronousQueue', 'ArrayBlockingQueue.take', 'DelayedWorkQueue.take', 'LinkedTransferQueue',
  'ForkJoinPool.awaitWork', 'EPoll.wait', 'EPollArrayWrapper.epollWait',
  'WindowsSelectorImpl', 'KQueue.poll', 'SelectorImpl.select', 'ServerSocketChannelImpl.accept',
  'Socket.accept', 'socketAccept', 'ReferenceQueue.remove', 'Reference.waitForReferencePendingList',
  'TaskQueue.take', 'CleanerImpl.run',
];
// Idle only right below the wait (top 3 frames): the same frames sit at the bottom of a thread running a task.
export const IDLE_TOP_MARKERS = [
  'TimerThread.mainLoop', // java.util.Timer waiting for its next task
  'EnhancedQueueExecutor$ThreadBody.run', // JBoss/WildFly (jboss-threads) pool worker waiting for a task
];

export function poolOf(name) {
  let prev = null;
  let n = name;
  while (prev !== n) { prev = n; n = n.replace(/[-_#.\s]*\d+$/, ''); }
  return n || tr('(sem nome)');
}

/** "java.lang.Thread.sleep(java.base@21/Thread.java:509)" → parts; tolerant to OpenJ9 "a/b/C.m(F.java:1(Compiled Code))". */
export function parseFrame(raw) {
  const text = raw.trim();
  const m = /^(.+?)\((.*)\)$/.exec(text);
  let qual = m ? m[1] : text;
  let loc = m ? m[2] : '';
  qual = qual.replace(/\/(?!0x)/g, '.');
  const at = loc.lastIndexOf('/');
  if (at >= 0 && /@|^[\w.]+\//.test(loc)) loc = loc.slice(at + 1);
  if (/^Bytecode PC/.test(loc)) loc = 'Unknown Source';
  const dot = qual.lastIndexOf('.');
  const cls = dot > 0 ? qual.slice(0, dot) : qual;
  const method = dot > 0 ? qual.slice(dot + 1) : '';
  const lm = /^([^:()]+?)(?::(\d+))?(?:\(.*\))?$/.exec(loc) || [];
  const native = /Native Method/.test(loc);
  const pkgEnd = cls.lastIndexOf('.');
  return {
    raw: text,
    text: `${cls}.${method}(${native ? 'Native Method' : (lm[1] || loc)}${lm[2] ? ':' + lm[2] : ''})`,
    cls, method, pkg: pkgEnd > 0 ? cls.slice(0, pkgEnd) : '',
    file: native ? null : (lm[1] || null), line: lm[2] ? Number(lm[2]) : null, native,
  };
}

export function isInternal(t) { return !t.frames.length; }

/**
 * contended: addresses some thread of the same sample waits for (see markIdleByContention). Without it, any held
 * monitor keeps the thread out of "idle" (a single thread seen alone).
 */
export function isIdle(t, contended) {
  // Object.wait() releases the monitor, though jstack still prints "- locked" for the synchronized frame.
  const released = t.waitingOn ? normAddr(t.waitingOn.addr) : null;
  const held = (t.locked || []).filter((l) => normAddr(l.addr) !== released);
  if (t.waitingToLock) return false;
  if (contended ? held.some((l) => contended.has(normAddr(l.addr))) : held.length) return false;
  const head = t.frames.slice(0, 8).map((f) => f.raw).join(' ');
  const top = t.frames.slice(0, 3).map((f) => f.raw).join(' ');
  return IDLE_MARKERS.some((m) => head.includes(m)) || IDLE_TOP_MARKERS.some((m) => top.includes(m));
}

/**
 * Second pass over a whole sample: a held monitor only keeps a thread out of "idle" when another thread waits for it.
 * NIO selectors always hold their own monitors (lockAndDoSelect) and, on JDK 8, a TimerThread in Object.wait() prints
 * "- locked" without "- waiting on"; counting every held lock made idle selectors, acceptors and timers look stuck.
 */
export function markIdleByContention(threads) {
  const contended = new Set();
  for (const t of threads) for (const w of [t.waitingToLock, t.parkedOn]) if (w && normAddr(w.addr)) contended.add(normAddr(w.addr));
  for (const t of threads) if (!t.internal) t.idle = isIdle(t, contended);
  return threads;
}

export function normAddr(s) {
  if (!s || typeof s !== 'string') return null;
  const h = s.replace(/^0x/i, '').replace(/^0+(?=.)/, '').toLowerCase();
  return /^[0-9a-f]+$/.test(h) ? '0x' + h : null;
}

/** Normalizes JVM class names: "[B" → "byte[]", "java/lang/String" → "java.lang.String". */
export function normClass(n) {
  if (typeof n !== 'string') return n;
  let s = n.trim().replace(/\//g, '.');
  let dims = 0;
  while (s.startsWith('[')) { dims++; s = s.slice(1); }
  if (dims) {
    const prim = { B: 'byte', C: 'char', D: 'double', F: 'float', I: 'int', J: 'long', S: 'short', Z: 'boolean' };
    if (s.startsWith('L') && s.endsWith(';')) s = s.slice(1, -1);
    else if (prim[s]) s = prim[s];
    s += '[]'.repeat(dims);
  }
  return s;
}

export function finishThread(t) {
  t.internal = isInternal(t);
  t.idle = !t.internal && isIdle(t);
  t.pool = poolOf(t.name);
  t.stackSig = t.frames.slice(0, 5).map((f) => f.text).join(' | ');
  return t;
}

export function threadKey(t) {
  if (t.javaTid) return `tid:${t.javaTid}`;
  return `name:${t.name}#${t.homonymIndex || 0}`;
}

export function assignHomonyms(threads) {
  const seen = new Map();
  for (const t of threads) {
    const n = seen.get(t.name) || 0;
    t.homonymIndex = n;
    seen.set(t.name, n + 1);
  }
  for (const t of threads) t.homonyms = seen.get(t.name);
  // Every adapter calls this once per sample, after finishThread: the place for sample-wide passes.
  markIdleByContention(threads);
  return threads;
}
