// GC log (JDK 9+ unified logging, -Xlog:gc, and the JDK 8 -Xloggc format) and Native Memory Tracking summary
// (jcmd VM.native_memory summary). Both feed the "Heap vs. Nativo" view. Only numbers and phase names are kept.
import { tr } from '../i18n/server.mjs';

// JDK 8 (-Xloggc with -XX:+PrintGCDetails / -XX:+PrintGCDateStamps / -XX:+PrintGCTimeStamps): an event starts at the
// beginning of a line, after the optional date and uptime stamps ("2026-12-06T10:00:01.234+0000: 1.234: [GC (…").
// Locales with a decimal comma print "1,234:" and "0,0123 secs".
const J8_DATE = '\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d[.,]\\d+[+-]\\d{4}';
const J8_UP = '\\d+[.,]\\d+';
const J8_START = new RegExp(`^(?:(${J8_DATE}): )?(?:(${J8_UP}): )?\\[(Full GC|GC)\\b`);

export function looksLikeGcLog(text) {
  return /^\[[^\]]*\]\[(?:info|debug)\]\[gc[\],]/m.test(text) || /\bGC\(\d+\) Pause /.test(text) || looksLikeJdk8GcLog(text);
}

function looksLikeJdk8GcLog(text) {
  return new RegExp(`^(?:${J8_DATE}: )?(?:${J8_UP}: )?\\[(?:Full GC|GC)\\b[^\\n]*\\d[.,]?\\d* secs\\]`, 'm').test(text);
}

const UNIT = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3 };
const num = (s) => Number(String(s).replace(',', '.'));
const bytes = (n, u) => Math.round(num(n) * UNIT[u || 'K']);

/**
 * JDK 8 GC log, Parallel, CMS and G1. Lines that start with whitespace belong to the event above (G1 details,
 * "[Times: …]", CMS "(concurrent mode failure)"). Concurrent phases ("[CMS-concurrent-…", "[GC concurrent-…") are
 * not pauses and are skipped. CMS initial mark / remark and G1 remark are pauses without "before->after": they count
 * in the pause time but not in the heap series.
 */
function parseJdk8Pauses(text) {
  const records = [];
  let cur = null;
  for (const line of text.split(/\r\n|\n|\r/)) {
    if (/^\s/.test(line)) { if (cur) cur.body += ` ${line.trim()}`; continue; }
    cur = null;
    const m = J8_START.exec(line);
    if (!m) continue;
    cur = { date: m[1] || null, up: m[2] || null, body: line.slice(m[0].length - m[3].length - 1) };
    records.push(cur);
  }
  const pauses = [];
  let t0 = null;
  const N = '(\\d+(?:[.,]\\d+)?)([BKMG])?';
  for (const r of records) {
    // Kind: "Full GC (Ergonomics)", "GC (Allocation Failure)", "GC pause (G1 Evacuation Pause) (young)", "GC remark", "GC cleanup".
    const k = /^\[((?:Full GC|GC(?: pause| remark| cleanup)?)(?:\s*\((?:[^()]|\([^()]*\))*\))*)/.exec(r.body);
    if (!k || /^\[GC (?:concurrent|ref-proc)/.test(r.body)) continue;
    const body = r.body.replace(/\[Times:[^\]]*\]/g, '').replace(/\[(?:Metaspace|PSPermGen|CMS Perm|Perm|PS Perm|Class Space)\s*:[^\]]*\]/g, '');
    const secs = [...body.matchAll(/(\d+(?:[.,]\d+)?) secs\]/g)];
    if (!secs.length) continue;
    let before = null; let after = null; let heap = null;
    // G1 with details: "[Eden: … Heap: 24.0M(256.0M)->5120.0K(256.0M)]".
    const g1 = new RegExp(`Heap: ${N}\\(${N}\\)->${N}\\(${N}\\)`).exec(body);
    if (g1) {
      before = bytes(g1[1], g1[2]); after = bytes(g1[5], g1[6]); heap = bytes(g1[7], g1[8]);
    } else {
      // Parallel / CMS / G1 without details: the last "a->b(c)" outside the generation brackets is the whole heap.
      const tri = [...body.matchAll(new RegExp(`${N}->${N}\\(${N}\\)`, 'g'))].pop();
      if (tri) {
        before = bytes(tri[1], tri[2]); after = bytes(tri[3], tri[4]); heap = bytes(tri[5], tri[6]);
      } else {
        // CMS initial mark / remark: only "occupancy(size)" of the whole heap.
        const occ = [...body.matchAll(new RegExp(`\\] ${N}\\(${N}\\)`, 'g'))].pop();
        if (occ) heap = bytes(occ[3], occ[4]);
      }
    }
    let uptimeS = r.up != null ? num(r.up) : null;
    let time = null;
    if (r.date) {
      time = r.date;
      if (uptimeS == null) {
        // Only date stamps: seconds since the first event, so the period and the chart still work.
        const ms = Date.parse(r.date.replace(',', '.').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
        if (!Number.isNaN(ms)) { if (t0 == null) t0 = ms; uptimeS = (ms - t0) / 1000; }
      }
    }
    pauses.push({
      gc: pauses.length, uptimeS, time, kind: k[1].trim(),
      beforeBytes: before, afterBytes: after, heapBytes: heap,
      pauseMs: Math.round(num(secs[secs.length - 1][1]) * 1e6) / 1e3,
    });
  }
  const mx = /-XX:MaxHeapSize=(\d+)/.exec(text);
  return { pauses, heapMaxBytes: mx ? Number(mx[1]) : null, datesOnly: pauses.length > 0 && records.every((r) => !r.up) && records.some((r) => r.date) };
}

export function parseGcLog(text, { artifactId = 'a', label = 'GC log' } = {}) {
  let pauses = [];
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
  let format = 'unified';
  let jdk8 = null;
  if (!pauses.length && looksLikeJdk8GcLog(text)) {
    jdk8 = parseJdk8Pauses(text);
    pauses = jdk8.pauses;
    format = 'jdk8';
  }
  // Optional lines (JDK 17+ "-Xlog:gc*" / "-Xlog:os+container"): "Heap Max Capacity: 64M", "Memory Limit is: 268435456"
  const cap = /Heap Max Capacity:\s*(\d+)([BKMG])/.exec(text);
  const lim = /Memory Limit is:\s*(\d+)/.exec(text);
  // Pauses with heap occupancy (JDK 8 CMS initial mark / remark and G1 remark have none).
  const sized = pauses.filter((p) => p.afterBytes != null);
  const full = sized.filter((p) => /Full/.test(p.kind));
  // The floor of the last quarter of the log: lowest occupancy right after a GC, against the heap size then.
  const recent = sized.slice(-Math.max(1, Math.ceil(sized.length / 4)));
  const recentFloor = recent.length ? Math.min(...recent.map((p) => p.afterBytes)) : null;
  const recentHeap = recent.length ? Math.max(...recent.map((p) => p.heapBytes)) : null;
  const total = pauses.reduce((s, p) => s + p.pauseMs, 0);
  const span = pauses.length > 1 && pauses[0].uptimeS != null && pauses[pauses.length - 1].uptimeS != null ? Math.round((pauses[pauses.length - 1].uptimeS - pauses[0].uptimeS) * 1000) / 1000 : null;
  const last = sized[sized.length - 1] || null;
  const afterFull = full.map((p) => p.afterBytes);
  let risingFloor = afterFull.length >= 3;
  for (let i = 1; i < afterFull.length; i++) if (afterFull[i] <= afterFull[i - 1]) risingFloor = false;
  return {
    id: `${artifactId}-g0`, artifactId, label, kind: 'gclog', format, pauses,
    summary: {
      count: pauses.length, fullCount: full.length, totalPauseMs: Math.round(total * 10) / 10,
      maxPauseMs: pauses.reduce((m, p) => Math.max(m, p.pauseMs), 0),
      spanS: span, gcOverheadPct: span ? Math.round((total / 1000 / span) * 1000) / 10 : null,
      risingFloorAfterFull: risingFloor,
      lastAfterBytes: last ? last.afterBytes : null,
      lastHeapBytes: last ? last.heapBytes : null,
      floorsAfterFull: afterFull,
      recentCount: recent.length, recentFloorBytes: recentFloor, recentHeapBytes: recentHeap,
      heapMaxBytes: cap ? Number(cap[1]) * UNIT[cap[2]] : jdk8 ? jdk8.heapMaxBytes : null,
      containerLimitBytes: lim ? Number(lim[1]) : null,
    },
    capabilities: { pauses: pauses.length ? 'supported' : 'unavailable' },
    limits: format === 'jdk8'
      ? [
        tr('GC log do JDK 8 (-Xloggc com -XX:+PrintGCDetails): lidas as pausas de Parallel, CMS e G1; fases concorrentes não são pausas e ficam de fora. Remark e initial mark entram no tempo de pausa, mas não no gráfico do heap.'),
        ...(jdk8.datesOnly ? [tr('O log só tem data (-XX:+PrintGCDateStamps): o tempo é contado a partir da primeira pausa, não do início da JVM.')] : []),
      ]
      : [tr('Somente linhas "GC(n) Pause …" do log unificado. Logs ZGC/Shenandoah («Garbage Collection …») não são lidos.')],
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
