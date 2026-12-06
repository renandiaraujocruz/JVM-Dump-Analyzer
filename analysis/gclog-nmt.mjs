// GC log (JDK 9+ unified logging, -Xlog:gc) and Native Memory Tracking summary (jcmd VM.native_memory summary).
// Both feed the "Heap vs. Nativo" view. Only numbers and phase names are kept.
import { tr } from '../i18n/server.mjs';

export function looksLikeGcLog(text) {
  return /^\[[^\]]*\]\[(?:info|debug)\]\[gc[\],]/m.test(text) || /\bGC\(\d+\) Pause /.test(text);
}

const UNIT = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 };

export function parseGcLog(text, { artifactId = 'a', label = 'GC log' } = {}) {
  const pauses = [];
  // G1 writes several parenthesised causes in a row: "Pause Young (Normal) (G1 Evacuation Pause) 13M->13M(252M) 5.2ms".
  // A cause may itself contain parentheses: "Pause Full (System.gc()) 6M->6M(27M) 5.4ms".
  const re = /^((?:\[[^\]]*\])+)\s*GC\((\d+)\) (Pause [^\d(]+?(?:\s*\((?:[^()]|\([^()]*\))*\))*)\s+(\d+)([BKMG])->(\d+)([BKMG])\((\d+)([BKMG])\)\s+([\d.]+)ms/;
  for (const line of text.split(/\r\n|\n|\r/)) {
    const m = re.exec(line);
    if (!m) continue;
    // Decorations come in any order ("[time][uptime][level][tags]", "[uptime][level]…"): pick each by its shape.
    const deco = [...m[1].matchAll(/\[([^\]]*)\]/g)].map((x) => x[1]);
    const upDeco = deco.find((d) => /^[\d.]+s$/.test(d));
    const timeDeco = deco.find((d) => /^\d{4}-/.test(d));
    pauses.push({
      gc: Number(m[2]), uptimeS: upDeco ? Number(upDeco.slice(0, -1)) : null, time: timeDeco || null,
      kind: m[3].trim(),
      beforeBytes: Number(m[4]) * UNIT[m[5]], afterBytes: Number(m[6]) * UNIT[m[7]], heapBytes: Number(m[8]) * UNIT[m[9]],
      pauseMs: Number(m[10]),
    });
  }
  // Optional lines (JDK 17+ "-Xlog:gc*" / "-Xlog:os+container"): "Heap Max Capacity: 64M", "Memory Limit is: 268435456"
  const cap = /Heap Max Capacity:\s*(\d+)([BKMG])/.exec(text);
  const lim = /Memory Limit is:\s*(\d+)/.exec(text);
  const full = pauses.filter((p) => /Full/.test(p.kind));
  // The floor of the last quarter of the log: lowest occupancy right after a GC, against the heap size then.
  const recent = pauses.slice(-Math.max(1, Math.ceil(pauses.length / 4)));
  const recentFloor = recent.length ? Math.min(...recent.map((p) => p.afterBytes)) : null;
  const recentHeap = recent.length ? Math.max(...recent.map((p) => p.heapBytes)) : null;
  const total = pauses.reduce((s, p) => s + p.pauseMs, 0);
  const span = pauses.length > 1 && pauses[0].uptimeS != null ? Math.round((pauses[pauses.length - 1].uptimeS - pauses[0].uptimeS) * 1000) / 1000 : null;
  const last = pauses[pauses.length - 1] || null;
  const afterFull = full.map((p) => p.afterBytes);
  let risingFloor = afterFull.length >= 3;
  for (let i = 1; i < afterFull.length; i++) if (afterFull[i] <= afterFull[i - 1]) risingFloor = false;
  return {
    id: `${artifactId}-g0`, artifactId, label, kind: 'gclog', pauses,
    summary: {
      count: pauses.length, fullCount: full.length, totalPauseMs: Math.round(total * 10) / 10,
      maxPauseMs: pauses.reduce((m, p) => Math.max(m, p.pauseMs), 0),
      spanS: span, gcOverheadPct: span ? Math.round((total / 1000 / span) * 1000) / 10 : null,
      risingFloorAfterFull: risingFloor,
      lastAfterBytes: last ? last.afterBytes : null,
      lastHeapBytes: last ? last.heapBytes : null,
      floorsAfterFull: afterFull,
      recentCount: recent.length, recentFloorBytes: recentFloor, recentHeapBytes: recentHeap,
      heapMaxBytes: cap ? Number(cap[1]) * UNIT[cap[2]] : null,
      containerLimitBytes: lim ? Number(lim[1]) : null,
    },
    capabilities: { pauses: pauses.length ? 'supported' : 'unavailable' },
    limits: [tr('Somente linhas "GC(n) Pause …" do log unificado. Logs JDK 8 (-XX:+PrintGCDetails) e ZGC/Shenandoah («Garbage Collection …») não são lidos.')],
  };
}

export function looksLikeNmt(text) { return /^Native Memory Tracking:/m.test(text); }

// Accepts "summary" and "summary.diff" (values followed by "+123KB"/"-4KB" deltas; only current values are kept).
export function parseNmt(text, { artifactId = 'a', label = 'NMT' } = {}) {
  const rows = [];
  let total = null;
  const unitOf = (u) => ({ KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, B: 1 }[u] || 1024);
  const U = '(KB|MB|GB|B)?';
  const D = '(?:\\s*[+-]\\d+(?:KB|MB|GB|B)?)?';
  const pair = new RegExp(`reserved=(\\d+)${U}${D}, committed=(\\d+)${U}${D}`);
  const isDiff = /reserved=\d+(?:KB|MB|GB|B)?\s*[+-]\d+/.test(text);
  const tl = /^Total: (.*)$/m.exec(text);
  const tm = tl && pair.exec(tl[1]);
  if (tm) total = { reservedBytes: Number(tm[1]) * unitOf(tm[2]), committedBytes: Number(tm[3]) * unitOf(tm[4]) };
  const head = new RegExp(`^-\\s+(.+?)\\s+\\(${pair.source}\\)`);
  const countOf = (line, word) => { const m = new RegExp(`\\(${word} #(\\d+)`).exec(line); return m ? Number(m[1]) : null; };
  let cur = null;
  for (const line of text.split(/\r\n|\n|\r/)) {
    const m = head.exec(line);
    if (m) {
      cur = { category: m[1].trim(), reservedBytes: Number(m[2]) * unitOf(m[3]), committedBytes: Number(m[4]) * unitOf(m[5]) };
      rows.push(cur);
      continue;
    }
    if (!cur || !/^\s+\(/.test(line)) { if (!/^\s/.test(line)) cur = null; continue; }
    const th = countOf(line, 'threads'); if (th != null) cur.threads = th;
    const cl = countOf(line, 'classes'); if (cl != null) cur.classes = cl;
    const st = new RegExp(`\\(stack: ${pair.source}`).exec(line);
    if (st) { cur.stackReservedBytes = Number(st[1]) * unitOf(st[2]); cur.stackCommittedBytes = Number(st[3]) * unitOf(st[4]); }
  }
  rows.sort((a, b) => b.committedBytes - a.committedBytes);
  const heapRow = rows.find((r) => r.category === 'Java Heap') || null;
  const threadRow = rows.find((r) => r.category === 'Thread') || null;
  const classRow = rows.find((r) => r.category === 'Class') || null;
  const committed = total ? total.committedBytes : rows.reduce((s, r) => s + r.committedBytes, 0);
  return {
    id: `${artifactId}-n0`, artifactId, label, kind: 'nmt', rows, total, isDiff,
    facts: {
      heapReservedBytes: heapRow ? heapRow.reservedBytes : null,
      heapCommittedBytes: heapRow ? heapRow.committedBytes : null,
      nonHeapCommittedBytes: heapRow ? committed - heapRow.committedBytes : null,
      threads: threadRow && threadRow.threads != null ? threadRow.threads : null,
      threadStackCommittedBytes: threadRow && threadRow.stackCommittedBytes != null ? threadRow.stackCommittedBytes : null,
      threadStackReservedBytes: threadRow && threadRow.stackReservedBytes != null ? threadRow.stackReservedBytes : null,
      classes: classRow && classRow.classes != null ? classRow.classes : null,
    },
    capabilities: { native: rows.length ? 'supported' : 'unavailable' },
    limits: [tr('NMT só cobre memória alocada pela JVM; bibliotecas nativas (JNI, glibc arenas) ficam de fora.')],
  };
}

const NMT_GROWTH_MIN_BYTES = 8 * 1024 * 1024;

// First vs. last NMT collection, per category. Java Heap is kept but flagged, since it is not native memory.
export function compareNmt(list) {
  if (!list || list.length < 2) return null;
  const a = list[0];
  const b = list[list.length - 1];
  const before = new Map(a.rows.map((r) => [r.category, r]));
  const cats = new Set([...a.rows.map((r) => r.category), ...b.rows.map((r) => r.category)]);
  const rows = [...cats].map((category) => {
    const x = before.get(category);
    const y = b.rows.find((r) => r.category === category);
    const beforeBytes = x ? x.committedBytes : 0;
    const afterBytes = y ? y.committedBytes : 0;
    const deltaBytes = afterBytes - beforeBytes;
    return { category, beforeBytes, afterBytes, deltaBytes, deltaPct: beforeBytes ? Math.round((deltaBytes / beforeBytes) * 1000) / 10 : null, heap: category === 'Java Heap' };
  }).sort((p, q) => q.deltaBytes - p.deltaBytes);
  const tot = (n) => (n.total ? n.total.committedBytes : n.rows.reduce((s, r) => s + r.committedBytes, 0));
  return {
    from: { artifactId: a.artifactId, label: a.label }, to: { artifactId: b.artifactId, label: b.label },
    totalDeltaBytes: tot(b) - tot(a),
    nonHeapDeltaBytes: rows.filter((r) => !r.heap).reduce((s, r) => s + r.deltaBytes, 0),
    rows,
    growing: rows.filter((r) => !r.heap && r.deltaBytes >= NMT_GROWTH_MIN_BYTES),
  };
}
