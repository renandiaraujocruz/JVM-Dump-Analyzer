// OpenJ9 / IBM javacore (javacore.*.txt). Keeps the original states (R, CW, B, P…), CPU per thread,
// heap allocated since last GC, monitors, declared deadlock, signal info, current thread, memory,
// NATIVEMEMINFO tree, GC history and cgroup info. ENVINFO is read only for the JVM version and cgroups;
// command line, environment variables and paths are never extracted.
import { parseFrame, finishThread, assignHomonyms, normAddr } from './model.mjs';
import { tr } from '../i18n/server.mjs';

const STATE_MAP = {
  R: 'RUNNABLE', CW: 'WAITING', B: 'BLOCKED', MW: 'BLOCKED', P: 'WAITING', S: 'SUSPENDED', Z: 'TERMINATED', D: 'TERMINATED',
};
const STATE_DETAIL = {
  R: tr('executável'), CW: tr('espera condicional (wait/sleep)'), B: tr('bloqueada em monitor'), MW: tr('esperando monitor'),
  P: tr('estacionada (park)'), S: tr('suspensa'), Z: tr('zumbi'), D: tr('morta'),
};

export function looksLikeJavacore(text) {
  return /^0SECTION\s+TITLE subcomponent dump routine/m.test(text) || /^1TISIGINFO/m.test(text);
}

function tag(line) { const m = /^(\w+)\s+(.*)$/.exec(line); return m ? [m[1], m[2]] : [line.trim(), '']; }
const hex = (s) => normAddr(s);
const num = (s) => Number(String(s).replace(/,/g, ''));

function parseObjRef(s) {
  // "java/lang/Object@0x00000000F0054E88" → { cls, addr }
  const m = /([\w/$.[\];]+)@(0x[0-9A-Fa-f]+)/.exec(s);
  return m ? { cls: m[1].replace(/\//g, '.'), addr: hex(m[2]) } : null;
}

function parseOwner(s) {
  const m = /Owned by: (?:"(.*)" \(J9VMThread:(0x[0-9A-Fa-f]+)|<(unowned|unknown)>)/.exec(s);
  if (!m) return null;
  return m[1] != null ? { name: m[1], vmThread: hex(m[2]) } : { none: m[3] };
}

export function parseJavacore(text, { artifactId = 'a', label = 'javacore' } = {}) {
  const lines = text.split(/\r\n|\n|\r/);
  const threads = [];
  const nativeThreads = { anonymous: 0 };
  let cur = null;
  let section = null;
  let currentThreadNext = false;
  const out = {
    trigger: null, time: null, jvm: null, currentThread: null,
    memory: {}, gcHistory: [], nativeMemory: [], cgroup: [], monitors: [], deadlocks: [], classInitWaits: [],
    pooled: null, live: null,
  };
  let dl = null;
  let mon = null;
  let monMode = null;
  for (const line of lines) {
    const [t, rest] = tag(line);
    if (t === '0SECTION') { section = rest.split(/\s+/)[0]; cur = null; continue; }
    if (t === '1TISIGINFO') { out.trigger = rest.trim(); continue; }
    if (t === '1TIDATETIMEUTC' || (t === '1TIDATETIME' && !out.time)) {
      const m = /Date:\s+(\d{4})\/(\d{2})\/(\d{2}) at (\d{2}):(\d{2}):(\d{2})(?::(\d{3}))?/.exec(rest);
      if (m) out.time = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] ? '.' + m[7] : ''}${t === '1TIDATETIMEUTC' ? 'Z' : ''}`;
      continue;
    }
    if (t === '1CIJAVAVERSION') { out.jvm = rest.trim(); continue; }
    if (t === '2CIUSERARG') {
      const a = rest.trim().split(/\s+/)[0] || '';
      const mx = /^-Xmx(\d+)([kKmMgGtT]?)$/.exec(a) || /^-XX:MaxHeapSize=(\d+)([kKmMgGtT]?)$/.exec(a);
      if (mx) out.memory.maxHeapBytes = Number(mx[1]) * ({ '': 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3, t: 1024 ** 4 }[mx[2].toLowerCase()]);
      const rp = /^-XX:MaxRAMPercentage=([\d.]+)$/.exec(a);
      if (rp) out.memory.maxRamPercentage = Number(rp[1]);
      continue;
    }
    if (/^\dCICGRPINFO$/.test(t)) {
      const m = /^(.*?)\s*:\s*(.*)$/.exec(rest.trim());
      if (m && /memory|cpu|limit|usage|enabled|version|subsystem/i.test(m[1]) && !/[\\/]/.test(m[2])) out.cgroup.push({ key: m[1], value: m[2] });
      if (m) {
        const n = /^(\d+)(?:\s*bytes)?$/.exec(m[2].trim());
        const big = n && Number(n[1]) >= 2 ** 62; // "no limit" is reported as a huge number
        const k = m[1].trim().toLowerCase();
        if (k === 'memory limit' && n && !big) out.memory.containerLimitBytes = Number(n[1]);
        if (k === 'memory usage' && n) out.memory.containerUsageBytes = Number(n[1]);
        if (k === 'reached memory limit count' && n) out.memory.containerLimitReached = Number(n[1]);
        if (k === 'approached memory limit count' && n) out.memory.containerLimitApproached = Number(n[1]);
      }
      continue;
    }
    if (t === '1STHEAPTOTAL') { out.memory.totalBytes = num(/(\d[\d,]*)/.exec(rest)[1]); continue; }
    if (t === '1STHEAPINUSE') { out.memory.inUseBytes = num(/(\d[\d,]*)/.exec(rest)[1]); continue; }
    if (t === '1STHEAPFREE') { out.memory.freeBytes = num(/(\d[\d,]*)/.exec(rest)[1]); continue; }
    if (t === '3STHSTTYPE') {
      const m = /^(\S+)\s+GMT\s+(\S+)\s+-\s+(.*)$/.exec(rest.trim());
      if (m && out.gcHistory.length < 200) out.gcHistory.push({ time: m[1], tracepoint: m[2], text: m[3].replace(/\s+/g, ' ') });
      continue;
    }
    if (/^\dMEMUSER$/.test(t)) {
      const depth = Number(t[0]) - 1;
      const m = /([A-Za-z][\w /&().-]*?):\s+([\d,]+) bytes \/ ([\d,]+) allocations?/.exec(rest);
      if (m) out.nativeMemory.push({ depth, name: m[1].trim(), bytes: num(m[2]), allocations: num(m[3]) });
      continue;
    }
    if (t === '2XMPOOLTOTAL') { const m = /(\d+)\s*$/.exec(rest); if (m) out.pooled = Number(m[1]); continue; }
    if (t === '2XMPOOLLIVE') { const m = /(\d+)\s*$/.exec(rest); if (m) out.live = Number(m[1]); continue; }
    // LOCKS section: monitors and declared deadlock
    if (t === '2LKMONINUSE') { mon = null; continue; }
    if (t === '3LKMONOBJECT') {
      const ref = parseObjRef(rest);
      const owner = /locked by "(.*)" \(J9VMThread:(0x[0-9A-Fa-f]+)\)/.exec(rest);
      mon = ref ? { ...ref, owner: owner ? owner[1] : null, ownerVm: owner ? hex(owner[2]) : null, entering: [], notifying: [] } : null;
      if (mon) out.monitors.push(mon);
      continue;
    }
    if (t === '3LKWAITERQ') { monMode = 'entering'; continue; }
    if (t === '3LKNOTIFYQ') { monMode = 'notifying'; continue; }
    if ((t === '3LKWAITER' || t === '3LKWAITNOTIFY') && mon) {
      const m = /"(.*)" \(J9VMThread:(0x[0-9A-Fa-f]+)\)/.exec(rest);
      if (m) mon[t === '3LKWAITER' ? 'entering' : (monMode === 'entering' ? 'entering' : 'notifying')].push({ name: m[1], vm: hex(m[2]) });
      continue;
    }
    if (t === '1LKDEADLOCK') { dl = { declared: true, edges: [], chain: [] }; out.deadlocks.push(dl); continue; }
    if (t === '2LKDEADLOCKTHR' && dl) {
      const m = /Thread "(.*)" \((0x[0-9A-Fa-f]+)\)/.exec(rest);
      if (m) dl.chain.push({ name: m[1], vm: hex(m[2]) });
      continue;
    }
    if (t === '4LKDEADLOCKOBJ' && dl) { const r = parseObjRef(rest); if (r) dl.chain.push({ obj: r }); continue; }
    if (t === '1LKREGMONDUMP') { dl = null; mon = null; continue; }
    // THREADS section
    if (t === '1XMCURTHDINFO') { currentThreadNext = true; continue; }
    if (t === '3XMTHREADINFO') {
      if (/^Anonymous native thread/.test(rest.trim())) { nativeThreads.anonymous++; cur = null; continue; }
      const m = /^"(.*)" J9VMThread:(0x[0-9A-Fa-f]+), omrthread_t:\S+, java\/lang\/Thread:(0x[0-9A-Fa-f]+|<null>), state:(\w+), (?:rawStateValue:\S+, )?prio=(\d+)/.exec(rest.trim());
      if (!m) { cur = null; continue; }
      if (currentThreadNext) { out.currentThread = m[1]; currentThreadNext = false; cur = null; continue; }
      cur = {
        name: m[1], vmThread: hex(m[2]), threadObj: hex(m[3]), stateRaw: m[4],
        state: STATE_MAP[m[4]] || m[4], stateDetail: STATE_DETAIL[m[4]] || null,
        javaTid: null, nid: null, daemon: false, virtual: false, cpuMs: null, elapsedS: null,
        frames: [], waitingToLock: null, locked: [], parkedOn: null, waitingOn: null, ownable: [],
        allocBytesSinceGc: null, blockOwner: null,
      };
      threads.push(cur);
      continue;
    }
    if (!cur) continue;
    if (t === '3XMJAVALTHREAD') {
      const m = /getId:(0x[0-9A-Fa-f]+), isDaemon:(true|false)/.exec(rest);
      if (m) { cur.javaTid = String(parseInt(m[1], 16)); cur.daemon = m[2] === 'true'; }
      continue;
    }
    if (t === '3XMTHREADINFO1') { const m = /native thread ID:(0x[0-9A-Fa-f]+)/.exec(rest); if (m) cur.nid = hex(m[1]); continue; }
    if (t === '3XMCPUTIME') { const m = /CPU usage total: ([\d.]+) secs/.exec(rest); if (m) cur.cpuMs = Math.round(parseFloat(m[1]) * 1e6) / 1e3; continue; }
    if (t === '3XMHEAPALLOC') { const m = /=(\d+)/.exec(rest); if (m) cur.allocBytesSinceGc = Number(m[1]); continue; }
    if (t === '3XMTHREADBLOCK') {
      const ref = parseObjRef(rest);
      const owner = parseOwner(rest);
      const fi = cur.frames.length;
      if (/^Blocked on:/.test(rest.trim())) cur.waitingToLock = ref && { ...ref, frameIndex: fi };
      else if (/^Parked on:/.test(rest.trim())) cur.parkedOn = ref && { ...ref, frameIndex: fi };
      else if (/^Waiting on:/.test(rest.trim())) cur.waitingOn = ref && { ...ref, frameIndex: fi };
      if (owner && owner.name) cur.blockOwner = owner.name;
      if (ref && /ClassInitializationLock|J9VMInternals|initializationLock/i.test(ref.cls)) out.classInitWaits.push({ thread: cur.name, cls: ref.cls });
      continue;
    }
    if (t === '4XESTACKTRACE') {
      const m = /^\s*at\s+(.+?)\s*$/.exec(rest);
      if (m) cur.frames.push(parseFrame(m[1]));
      continue;
    }
    if (t === '5XESTACKTRACE') {
      const m = /entered lock: ([\w/$.[\];]+)@(0x[0-9A-Fa-f]+)/.exec(rest);
      if (m) cur.locked.push({ addr: hex(m[2]), cls: m[1].replace(/\//g, '.'), frameIndex: cur.frames.length - 1 });
      continue;
    }
  }
  // Parked-on owner (j.u.c) → the owner holds a synchronizer (javacore has no per-thread ownable list).
  const byName = new Map();
  for (const t of threads) { if (!byName.has(t.name)) byName.set(t.name, []); byName.get(t.name).push(t); }
  for (const t of threads) {
    if (t.parkedOn && t.blockOwner) {
      const owners = byName.get(t.blockOwner) || [];
      if (owners.length === 1 && !owners[0].ownable.some((o) => o.addr === t.parkedOn.addr)) {
        owners[0].ownable.push({ addr: t.parkedOn.addr, cls: t.parkedOn.cls, inferredFrom: 'Parked on … Owned by' });
      }
    }
    finishThread(t);
  }
  assignHomonyms(threads);
  // Declared deadlock edges from the chain Thread → obj → Thread → obj …
  for (const d of out.deadlocks) {
    const c = d.chain;
    for (let i = 0; i + 2 < c.length; i += 2) {
      if (c[i].name && c[i + 1] && c[i + 1].obj && c[i + 2] && c[i + 2].name) {
        d.edges.push({ thread: c[i].name, kind: 'monitor', addr: c[i + 1].obj.addr, cls: c[i + 1].obj.cls, heldBy: c[i + 2].name });
      }
    }
    d.text = d.edges.map((e) => tr`"${e.thread}" espera ${e.cls}@${e.addr}, possuído por "${e.heldBy}"`).join('\n');
    delete d.chain;
  }
  const hasCpu = threads.some((t) => t.cpuMs != null);
  return [{
    id: `${artifactId}-s0`, artifactId, index: 0, label,
    kind: 'threaddump', vm: 'openj9', jvm: out.jvm, time: out.time, trigger: out.trigger,
    currentThread: out.currentThread,
    threads, deadlocks: out.deadlocks,
    javacore: {
      memory: out.memory, gcHistory: out.gcHistory, nativeMemory: out.nativeMemory, cgroup: out.cgroup,
      monitors: out.monitors.map((m) => ({ addr: m.addr, cls: m.cls, owner: m.owner, entering: m.entering.map((w) => w.name), notifying: m.notifying.map((w) => w.name) })),
      classInitWaits: out.classInitWaits, anonymousNativeThreads: nativeThreads.anonymous, pooled: out.pooled, live: out.live,
    },
    capabilities: {
      threads: 'supported', stacks: 'supported', monitors: 'supported',
      ownableSynchronizers: 'partial', cpu: hasCpu ? 'supported' : 'unavailable',
      allocation: threads.some((t) => t.allocBytesSinceGc != null) ? 'supported' : 'unavailable',
      heap: out.memory.totalBytes ? 'partial' : 'unavailable', virtualThreads: 'unavailable',
      nativeMemory: out.nativeMemory.length ? 'supported' : 'unavailable',
    },
    warnings: [
      { code: 'openj9_states', text: tr('Estados do OpenJ9 são mostrados como no original (R, CW, B, P…). CW junta wait() e sleep(); P é park (j.u.c).') },
      { code: 'ownable_partial', text: tr('O javacore não lista sincronizadores possuídos por thread; a detentora só é conhecida quando aparece em "Parked on … Owned by".') },
    ],
  }];
}
