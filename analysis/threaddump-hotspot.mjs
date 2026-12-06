// HotSpot thread dumps: jstack [-l], jcmd Thread.print [-l], kill -3 output (several dumps per log).
// Parsing rules mirror spec-council's thread_dump_summary.py (golden-tested) plus: ownable synchronizers
// (-l), structured declared deadlocks, homonymous threads kept apart, CRLF, virtual-thread coverage warning.
import { parseFrame, finishThread, assignHomonyms, normAddr } from './model.mjs';
import { tr } from '../i18n/server.mjs';

const HEADER_RE = /^"(.*)"\s(.*)$/;
const STATE_RE = /^\s+java\.lang\.Thread\.State:\s+(\w+)(?:\s+\((.*)\))?/;
const FRAME_RE = /^\s+at\s+(.+?)\s*$/;
const WAIT_LOCK_RE = /^\s+- waiting to lock <(0x[0-9a-f]+)>(?: \(a ([^)]+)\))?/;
const LOCKED_RE = /^\s+- locked <(0x[0-9a-f]+)>(?: \(a ([^)]+)\))?/;
const PARK_RE = /^\s+- parking to wait for\s+<(0x[0-9a-f]+)>(?: \(a ([^)]+)\))?/;
const WAITING_ON_RE = /^\s+- waiting on <(0x[0-9a-f]+)>(?: \(a ([^)]+)\))?/;
// JDK 21+: thread waiting for another thread to finish a class's <clinit>
const CLASS_INIT_RE = /^\s+- waiting on the Class initialization monitor for (\S+)/;
const OWNABLE_HDR_RE = /^\s+Locked ownable synchronizers:/;
const OWNABLE_RE = /^\s+- <(0x[0-9a-f]+)>(?: \(a ([^)]+)\))?/;
const CPU_RE = /\bcpu=([\d.]+)ms/;
const ELAPSED_RE = /\belapsed=([\d.]+)s/;
const NID_RE = /\bnid=(0x[0-9a-f]+|\d+)/;
const TID_RE = /^#(\d+)\b/;
const DUMP_START_RE = /^Full thread dump/gm;
const DEADLOCK_RE = /^Found (?:one|\d+) Java-level deadlocks?:?[\s\S]*?(?=^Found \d+ deadlocks?\.|(?![\s\S]))/gm;
const LINE_SPLIT = /\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/;

export function looksLikeHotspot(text) {
  return /^Full thread dump/m.test(text) || /^"[^"\n]*"\s.*\b(?:tid|nid)=/m.test(text);
}

export function splitDumps(text) {
  const starts = [];
  let m;
  DUMP_START_RE.lastIndex = 0;
  while ((m = DUMP_START_RE.exec(text))) starts.push(m.index);
  if (starts.length <= 1) return [{ index: 0, text, before: starts.length ? text.slice(0, starts[0]) : '' }];
  starts.push(text.length);
  const out = [];
  for (let i = 0; i < starts.length - 1; i++) {
    out.push({ index: i, text: text.slice(starts[i], starts[i + 1]), before: text.slice(i ? starts[i - 1] : 0, starts[i]) });
  }
  return out;
}

function dumpTime(before) {
  const lines = before.split(LINE_SPLIT).map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1] || '';
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(last);
  return m ? `${m[1]}T${m[2]}` : null;
}

export function parseDeadlocks(text) {
  const blocks = text.match(DEADLOCK_RE) || [];
  return blocks.map((raw) => {
    const block = raw.trim().slice(0, 3000);
    const edges = [];
    const re = /^"(.*)":\s*\r?\n\s+waiting (?:to lock monitor \S+ \(object (0x[0-9a-f]+), a ([^)]+)\)|for ownable synchronizer (0x[0-9a-f]+), \(a ([^)]+)\)),?\s*\r?\n\s+which is held by "(.*)"/gm;
    let m;
    while ((m = re.exec(raw))) {
      edges.push({
        thread: m[1], kind: m[2] ? 'monitor' : 'synchronizer',
        addr: normAddr(m[2] || m[4]), cls: m[3] || m[5], heldBy: m[6],
      });
    }
    return { text: block, edges, declared: true };
  });
}

export function parseDump(text) {
  const threads = [];
  let cur = null;
  let last = null;
  let inOwnable = false;
  let jvm = null;
  for (const line of text.split(LINE_SPLIT)) {
    const h = HEADER_RE.exec(line);
    if (h && (line.includes('tid=') || line.includes('nid=') || line.includes(' prio='))) {
      const rest = h[2];
      const c = CPU_RE.exec(line);
      const n = NID_RE.exec(line);
      const e = ELAPSED_RE.exec(line);
      const tid = TID_RE.exec(rest);
      cur = {
        name: h[1], state: 'UNKNOWN', stateDetail: null, stateRaw: null,
        javaTid: tid ? tid[1] : null, nid: n ? n[1] : null,
        daemon: /\bdaemon\b/.test(rest), virtual: /\bvirtual\b/.test(rest),
        cpuMs: c ? parseFloat(c[1]) : null, elapsedS: e ? parseFloat(e[1]) : null,
        frames: [], waitingToLock: null, locked: [], parkedOn: null, waitingOn: null, ownable: [],
        allocBytesSinceGc: null, _released: new Set(),
      };
      threads.push(cur);
      last = cur;
      inOwnable = false;
      continue;
    }
    if (last && OWNABLE_HDR_RE.test(line)) { inOwnable = true; continue; }
    if (inOwnable && last) {
      const o = OWNABLE_RE.exec(line);
      if (o) { last.ownable.push({ addr: normAddr(o[1]), cls: o[2] || null }); continue; }
      if (/^\s+- None/.test(line)) continue;
      if (!line.trim()) { inOwnable = false; continue; }
      inOwnable = false;
    }
    if (!cur) {
      if (!jvm) { const j = /^Full thread dump (.+?):?\s*$/.exec(line); if (j) jvm = j[1]; }
      continue;
    }
    if (!line.trim()) { cur = null; continue; }
    let m = STATE_RE.exec(line);
    if (m) { cur.state = m[1]; cur.stateDetail = m[2] || null; continue; }
    m = FRAME_RE.exec(line);
    if (m) { cur.frames.push(parseFrame(m[1])); continue; }
    m = WAIT_LOCK_RE.exec(line);
    if (m) { cur.waitingToLock = { addr: normAddr(m[1]), cls: m[2] || null, frameIndex: cur.frames.length - 1 }; continue; }
    m = LOCKED_RE.exec(line);
    if (m) { cur.locked.push({ addr: normAddr(m[1]), cls: m[2] || null, frameIndex: cur.frames.length - 1 }); continue; }
    m = PARK_RE.exec(line);
    if (m) { cur.parkedOn = { addr: normAddr(m[1]), cls: m[2] || null, frameIndex: cur.frames.length - 1 }; continue; }
    m = CLASS_INIT_RE.exec(line);
    if (m) { cur.waitingClassInit = m[1]; continue; }
    m = WAITING_ON_RE.exec(line);
    if (m) { cur._released.add(m[1]); cur.waitingOn = { addr: normAddr(m[1]), cls: m[2] || null, frameIndex: cur.frames.length - 1 }; }
  }
  for (const t of threads) {
    // Object.wait() releases the monitor, but jstack still prints "- locked" for the enclosing synchronized frame.
    t.locked = t.locked.filter((l) => !t._released.has(l.addr));
    delete t._released;
    finishThread(t);
  }
  assignHomonyms(threads);
  return { threads, deadlocks: parseDeadlocks(text), jvm };
}

/** Returns one snapshot per dump contained in the text. */
export function parseHotspot(text, { artifactId = 'a', label = 'dump' } = {}) {
  const parts = splitDumps(text);
  return parts.map((p, i) => {
    const { threads, deadlocks, jvm } = parseDump(p.text);
    const jdk = jvm && /\((\d+)[.+]/.exec(jvm);
    const warnings = [];
    const hasCarrier = threads.some((t) => t.frames.some((f) => /VirtualThread|jdk\.internal\.vm\.Continuation/.test(f.cls)));
    if (hasCarrier || (jdk && Number(jdk[1]) >= 21)) {
      warnings.push({ code: 'virtual_threads_coverage', text: tr('jstack/jcmd Thread.print não listam virtual threads; elas só aparecem em Thread.dump_to_file (JSON). Threads ausentes aqui podem existir.') });
    }
    const hasOwnableSection = /Locked ownable synchronizers:/.test(p.text);
    if (!hasOwnableSection) {
      warnings.push({ code: 'no_ownable', text: tr('Dump sem "-l": sincronizadores java.util.concurrent possuídos não foram listados; as detentoras de ReentrantLock e afins ficam desconhecidas.') });
    }
    return {
      id: `${artifactId}-s${i}`, artifactId, index: i,
      label: parts.length > 1 ? `${label} #${i + 1}` : label,
      kind: 'threaddump', vm: 'hotspot', jvm: jvm || null,
      time: dumpTime(p.before) || (i === 0 ? dumpTime(text.split(/^Full thread dump/m)[0] || '') : null),
      threads, deadlocks,
      capabilities: {
        threads: 'supported', stacks: 'supported', monitors: 'supported',
        ownableSynchronizers: hasOwnableSection ? 'supported' : 'unavailable',
        cpu: threads.some((t) => t.cpuMs != null) ? 'supported' : 'unavailable',
        allocation: 'unavailable', heap: 'unavailable', virtualThreads: 'unavailable',
      },
      warnings,
    };
  });
}
