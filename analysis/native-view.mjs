// "Heap vs. nativo": gathers every memory number the case has (heap dump, histogram, thread dump, GC log, NMT,
// javacore) and derives cross-source readings. Readings state facts and their source; they never conclude a cause.
import { fmtBytes } from './rules.mjs';
import { tr } from '../i18n/server.mjs';

const DEFAULT_XSS = 1024 * 1024;

export function buildNativeView(m, { name = (x) => x, forAgent = false } = {}) {
  const snap = m.samples[m.samples.length - 1] || null;
  const j9s = m.samples.filter((s) => s.javacore);
  const j9 = j9s[j9s.length - 1] || null;
  const heap = m.heaps[m.heaps.length - 1] || null;
  const hist = m.histograms[m.histograms.length - 1] || null;
  const nmt = m.nmt || null;
  const nf = (nmt && nmt.facts) || {};
  const gs = m.gc ? m.gc.summary : null;

  const byState = {};
  if (snap) for (const t of snap.threads) byState[t.state || '?'] = (byState[t.state || '?'] || 0) + 1;

  const v = {
    sources: {
      threadDump: snap ? name(snap.label) : null,
      heapDump: heap ? name(heap.label) : null,
      histogram: hist ? name(hist.label) : null,
      gcLog: m.gc ? name(m.gc.label) : null,
      nmt: (m.nmts || (nmt ? [nmt] : [])).map((x) => name(x.label)),
      javacore: j9 ? name(j9.label) : null,
    },
    heap: heap && heap.summary ? { label: name(heap.label), usedBytes: heap.summary.usedBytes, objects: heap.summary.objects, classes: heap.summary.classes, retainedAvailable: !!heap.summary.retainedAvailable } : null,
    histogram: hist ? { label: name(hist.label), bytes: hist.total.bytes, instances: hist.total.instances, classes: hist.rows.length } : null,
    threads: snap ? { label: name(snap.label), count: snap.threads.length, byState } : null,
    gc: m.gc ? { label: name(m.gc.label), summary: gs, ...(forAgent ? {} : { series: gcSeries(m.gc.pauses) }) } : null,
    nmt: nmt ? { label: name(nmt.label), total: nmt.total, isDiff: !!nmt.isDiff, facts: nf, rows: nmt.rows.map((r) => ({ category: r.category, reservedBytes: r.reservedBytes, committedBytes: r.committedBytes })) } : null,
    nmtCompare: m.nmtCompare ? { ...m.nmtCompare, from: { ...m.nmtCompare.from, label: name(m.nmtCompare.from.label) }, to: { ...m.nmtCompare.to, label: name(m.nmtCompare.to.label) } } : null,
    javacore: j9 ? {
      label: name(j9.label), memory: j9.javacore.memory,
      nativeMemory: forAgent ? j9.javacore.nativeMemory.filter((x) => x.depth <= 1) : j9.javacore.nativeMemory,
      ...(forAgent ? {} : { cgroup: j9.javacore.cgroup }),
    } : null,
  };

  // Heap: in use vs. committed vs. limit, each from the best source available.
  const used = heap && heap.summary ? { bytes: heap.summary.usedBytes, src: tr`heap dump "${v.heap.label}" (só objetos vivos)` }
    : j9 && j9.javacore.memory.inUseBytes != null ? { bytes: j9.javacore.memory.inUseBytes, src: `javacore "${v.javacore.label}"` }
      : gs && gs.lastAfterBytes != null ? { bytes: gs.lastAfterBytes, src: tr`GC log "${v.gc.label}" (após a última pausa)` }
        : hist ? { bytes: hist.total.bytes, src: `histograma "${v.histogram.label}" (bytes rasos)` } : null;
  const committed = nf.heapCommittedBytes != null ? { bytes: nf.heapCommittedBytes, src: `NMT "${v.nmt.label}"` }
    : gs && gs.lastHeapBytes != null ? { bytes: gs.lastHeapBytes, src: tr`GC log "${v.gc.label}" (última pausa)` }
      : j9 && j9.javacore.memory.totalBytes != null ? { bytes: j9.javacore.memory.totalBytes, src: `javacore "${v.javacore.label}"` } : null;
  const limit = nf.heapReservedBytes != null ? { bytes: nf.heapReservedBytes, src: tr`NMT "${v.nmt.label}" (reservado do Java Heap = -Xmx)` } : null;
  v.figures = { heapUsed: used, heapCommitted: committed, heapLimit: limit };

  const readings = [];
  const add = (text, source) => readings.push({ text, source });
  if (used && committed) {
    const free = committed.bytes - used.bytes;
    add(tr`Heap: ${fmtBytes(used.bytes)} em uso de ${fmtBytes(committed.bytes)} comprometidos${free >= 0 ? tr` (${fmtBytes(free)} livres ou lixo ainda não coletado)` : ''}.`, `${used.src}; ${committed.src}`);
  } else if (used) add(tr`Heap em uso: ${fmtBytes(used.bytes)}.`, used.src);
  if (limit) add(tr`Limite do heap: ${fmtBytes(limit.bytes)}${committed ? `; comprometido ${Math.round((committed.bytes / limit.bytes) * 100)}% dele` : ''}.`, limit.src);
  if (nmt && nmt.total && nf.nonHeapCommittedBytes != null) {
    const pct = Math.round((nf.nonHeapCommittedBytes / nmt.total.committedBytes) * 100);
    const top = nmt.rows.filter((r) => r.category !== 'Java Heap').slice(0, 3).map((r) => `${r.category} ${fmtBytes(r.committedBytes)}`).join(', ');
    add(tr`Fora do heap Java, a JVM tem ${fmtBytes(nf.nonHeapCommittedBytes)} comprometidos (${pct}% dos ${fmtBytes(nmt.total.committedBytes)} rastreados). Maiores: ${top}.`, `NMT "${v.nmt.label}"`);
  }
  if (nf.threads != null) {
    add(tr`Threads: ${nf.threads} no NMT${snap ? tr`, ${snap.threads.length} no thread dump` : ''}${nf.threadStackCommittedBytes != null ? tr`; pilhas com ${fmtBytes(nf.threadStackCommittedBytes)} comprometidos de ${fmtBytes(nf.threadStackReservedBytes)} reservados` : ''}.`, `NMT "${v.nmt.label}"${snap ? `; thread dump "${v.threads.label}"` : ''}`);
  } else if (snap) {
    add(tr`Threads: ${snap.threads.length} no thread dump. Com -Xss padrão de 1 MiB (Linux x64), a reserva de pilha pode chegar a ${fmtBytes(snap.threads.length * DEFAULT_XSS)}; o comprometido costuma ser bem menor e só o NMT o mede.`, `thread dump "${v.threads.label}" (estimativa)`);
  }
  if (nf.classes != null) add(`Classes carregadas: ${nf.classes} (NMT)${heap ? tr`; ${heap.summary.classes} classes com instâncias no heap dump` : ''}.`, `NMT "${v.nmt.label}"`);
  if (gs && gs.count) {
    add(tr`GC: ${gs.count} pausas (${gs.fullCount} Full), ${gs.totalPauseMs} ms no total${gs.gcOverheadPct != null ? tr`, ${gs.gcOverheadPct}% do período do log` : ''}; maior pausa ${gs.maxPauseMs} ms.`, `GC log "${v.gc.label}"`);
    if (gs.risingFloorAfterFull) add(tr`Piso após Full GC subindo em ${gs.fullCount} coletas: ${(gs.floorsAfterFull || []).map(fmtBytes).join(' → ')}.`, `GC log "${v.gc.label}"`);
  }
  if (v.nmtCompare) {
    const c = v.nmtCompare;
    add(tr`Entre "${c.from.label}" e "${c.to.label}": total rastreado ${c.totalDeltaBytes >= 0 ? '+' : '−'}${fmtBytes(Math.abs(c.totalDeltaBytes))}, fora do heap ${c.nonHeapDeltaBytes >= 0 ? '+' : '−'}${fmtBytes(Math.abs(c.nonHeapDeltaBytes))}.`, tr('comparação NMT'));
  }
  v.readings = readings;

  const missing = [];
  if (!nmt) missing.push(tr('Sem NMT, a memória fora do heap (threads, classes, código JIT, GC, buffers) não é medida.'));
  if (!m.gc) missing.push(tr('Sem GC log, não há histórico de ocupação do heap nem pausas.'));
  if (nmt && !v.nmtCompare) missing.push(tr('Com uma única coleta NMT não dá para ver crescimento nativo.'));
  if (!heap && !hist && !j9 && !(gs && gs.count)) missing.push(tr('Nenhuma fonte informa o heap em uso.'));
  v.missing = missing;
  return v;
}

/**
 * GC pauses for the chart, covering the whole log. Logs with thousands of pauses are grouped into at most
 * `maxBuckets` equal time intervals; each interval keeps the highest occupancy before a GC, the lowest after one
 * (the floor), the heap size and how many pauses / Full GCs it had, so peaks and the floor are never averaged away.
 */
export function gcSeries(pauses, maxBuckets = 300) {
  const ps = pauses.filter((p) => p.beforeBytes != null && p.afterBytes != null);
  if (!ps.length) return { count: 0, buckets: [], grouped: false };
  const timed = ps.every((p) => p.uptimeS != null);
  const xs = ps.map((p, i) => (timed ? p.uptimeS : i));
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const grouped = ps.length > maxBuckets;
  const n = grouped ? maxBuckets : ps.length;
  const width = grouped ? (x1 - x0) / n || 1 : 0;
  const buckets = [];
  const at = new Map();
  ps.forEach((p, i) => {
    const k = grouped ? Math.min(n - 1, Math.floor((xs[i] - x0) / width)) : i;
    let b = at.get(k);
    if (!b) {
      b = { t0: grouped ? x0 + k * width : xs[i], t1: grouped ? x0 + (k + 1) * width : xs[i], count: 0, full: 0, beforeMax: 0, afterMin: Infinity, afterMax: 0, heapBytes: 0, pauseMsMax: 0, pauseMsSum: 0 };
      at.set(k, b); buckets.push(b);
    }
    b.count++;
    if (/Full/i.test(p.kind || '')) b.full++;
    b.beforeMax = Math.max(b.beforeMax, p.beforeBytes);
    b.afterMin = Math.min(b.afterMin, p.afterBytes);
    b.afterMax = Math.max(b.afterMax, p.afterBytes);
    b.heapBytes = Math.max(b.heapBytes, p.heapBytes || 0);
    b.pauseMsMax = Math.max(b.pauseMsMax, p.pauseMs || 0);
    b.pauseMsSum += p.pauseMs || 0;
  });
  for (const b of buckets) b.pauseMsSum = Math.round(b.pauseMsSum * 1000) / 1000;
  return { count: ps.length, timed, from: x0, to: x1, grouped, bucketS: grouped && timed ? width : null, buckets };
}
