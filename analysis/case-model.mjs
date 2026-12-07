// Builds the in-memory analysis model of a case from the per-artifact parse results.
// Pure (no I/O): easy to test and reused by the HTTP API, the agent projection and the export.
import { buildLocks } from './locks.mjs';
import { threadKey } from './model.mjs';
import { compareHistograms } from './histogram.mjs';
import { compareNmt } from './gclog-nmt.mjs';
import { runRules, fmtBytes } from './rules.mjs';
import { suggestProfiles, classify } from './profiles.mjs';
import { ADAPTERS } from './detect.mjs';
import { tr, src } from '../i18n/server.mjs';

const CAP_TEXT = {
  ownableSynchronizers: tr('detentoras de locks java.util.concurrent (ReentrantLock etc.)'),
  cpu: tr('tempo de CPU por thread'),
  allocation: tr('bytes alocados por thread'),
  heap: tr('conteúdo do heap (o que ocupa memória e quem retém)'),
  virtualThreads: 'virtual threads',
  monitors: tr('monitores e esperas'),
  retained: tr('memória retida (o que seria liberado se o objeto sumisse)'),
  nativeMemory: tr('memória nativa por categoria'),
};

function sampleOrder(a, b) {
  if (a.time && b.time && a.time !== b.time) return a.time < b.time ? -1 : 1;
  return (a._order - b._order) || (a.index - b.index);
}

/** Cross-sample comparison. by='key' (product: never merges homonyms) or 'name' (mirrors the Python reference). */
export function crossCompare(samples, { by = 'key', frames = 3 } = {}) {
  const usable = samples.filter((s) => s.capabilities.monitors !== 'unavailable' || s.capabilities.cpu !== 'unavailable');
  if (usable.length < 2) return null;
  const kf = by === 'name' ? (t) => t.name : threadKey;
  const maps = usable.map((s) => {
    const m = new Map();
    for (const t of s.threads) if (!(by === 'name' && m.has(t.name))) m.set(kf(t), t);
    if (by === 'name') { const mm = new Map(); for (const t of s.threads) mm.set(t.name, t); return mm; }
    return m;
  });
  const sig = (t) => t.state + '|' + t.frames.slice(0, frames).map((f) => f.raw).join('|');
  const repeated = [];
  for (const [k, t0] of maps[0]) {
    const seq = maps.map((m) => m.get(k));
    if (seq.some((t) => !t) || t0.internal || t0.idle || t0.role === 'jvm-internal') continue;
    if (seq.every((t) => sig(t) === sig(t0))) {
      const t1 = usable[0].time;
      const t2 = usable[usable.length - 1].time;
      repeated.push({
        key: k, name: t0.name, state: t0.state, frames: t0.frames.slice(0, frames).map((f) => f.raw),
        samples: seq.length, refs: usable.map((s) => s.id), threadIds: seq.map((t) => t.id),
        spanText: t1 && t2 ? `${t1} → ${t2}` : tr`${seq.length} amostras (sem horário)`,
      });
    }
  }
  repeated.sort((a, b) => (a.state < b.state ? -1 : a.state > b.state ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const cpu = [];
  const first = maps[0];
  const last = maps[maps.length - 1];
  for (const [k, t] of last) {
    const f = first.get(k);
    if (f && t.cpuMs != null && f.cpuMs != null) {
      const d = t.cpuMs - f.cpuMs;
      if (d > 0) cpu.push({ key: k, name: t.name, deltaMs: Math.round(d * 10) / 10, state: t.state, frames: t.frames.slice(0, frames).map((x) => x.raw), lastThreadId: t.id, lastSnapshot: usable[usable.length - 1].id, intervalMs: intervalMs(usable[0], usable[usable.length - 1]) });
    }
  }
  cpu.sort((a, b) => b.deltaMs - a.deltaMs);
  return { samples: usable.map((s) => ({ id: s.id, label: s.label, time: s.time })), threadCounts: usable.map((s) => s.threads.length), repeated, cpu };
}

function intervalMs(a, b) {
  const pa = Date.parse(String(a.time || '').replace(' ', 'T'));
  const pb = Date.parse(String(b.time || '').replace(' ', 'T'));
  return Number.isFinite(pa) && Number.isFinite(pb) ? pb - pa : null;
}

/** Thread × sample matrix (cells by threadKey, homonyms kept apart). */
/** opts.frames: also list, per row, every distinct frame seen (for searching by package). */
export function buildMatrix(samples, limit = 400, opts = {}) {
  const rows = new Map();
  samples.forEach((s, i) => {
    for (const t of s.threads) {
      const k = threadKey(t);
      if (!rows.has(k)) rows.set(k, { key: k, name: t.name, pool: t.pool, internal: t.internal || t.role === 'jvm-internal', cells: new Array(samples.length).fill(null), ...(opts.frames ? { frames: new Set() } : {}) });
      if (opts.frames) for (const f of t.frames) rows.get(k).frames.add(f.text);
      rows.get(k).cells[i] = { threadId: t.id, state: t.state, stateRaw: t.stateRaw, idle: t.idle, top: t.frames[0] ? t.frames[0].text : null, sig: t.stackSig, cpuMs: t.cpuMs };
    }
  });
  const list = [...rows.values()].map((r) => {
    const present = r.cells.filter(Boolean);
    const sigs = new Set(present.map((c) => c.sig));
    r.changes = Math.max(0, sigs.size - 1);
    r.sameStack = present.length > 1 && sigs.size === 1;
    // the same criterion as the "stack-repetida" rule: not internal, not idle in any sample
    r.repeated = r.sameStack && !r.internal && present.every((c) => !c.idle);
    if (r.frames) r.frames = [...r.frames];
    r.busy = present.filter((c) => !c.idle).length;
    return r;
  }).sort((a, b) => Number(a.internal) - Number(b.internal) || b.busy - a.busy || (a.name < b.name ? -1 : 1));
  return { columns: samples.map((s) => ({ id: s.id, label: s.label, time: s.time })), rows: list.slice(0, limit), total: list.length, truncated: list.length > limit };
}

/** Flame graph data. mode 'top-down' starts at the thread entry point; 'bottom-up' at the executing frame. */
export function buildFlame(threads, { mode = 'top-down', maxDepth = 80, includeIdle = false } = {}) {
  const root = { name: tr('todas as threads'), value: 0, children: new Map() };
  for (const t of threads) {
    if (t.internal || (!includeIdle && t.idle)) continue;
    const fr = mode === 'top-down' ? [...t.frames].reverse() : t.frames;
    root.value++;
    let n = root;
    for (const f of fr.slice(0, maxDepth)) {
      const k = f.text;
      if (!n.children.has(k)) n.children.set(k, { name: k, value: 0, children: new Map() });
      n = n.children.get(k);
      n.value++;
    }
  }
  const conv = (n) => ({ name: n.name, value: n.value, children: [...n.children.values()].sort((a, b) => b.value - a.value).map(conv) });
  return conv(root);
}

export function buildModel({ caseDoc, results }) {
  const samples = [];
  const histograms = [];
  const gcs = [];
  const nmts = [];
  const heaps = [];
  const matReports = [];
  const coverage = [];
  results.forEach((r, order) => {
    const a = r.artifact;
    const adapter = ADAPTERS[a.type] || { label: a.type, status: 'unavailable' };
    const cov = { artifactId: a.id, label: a.label, type: a.type, typeLabel: adapter.label, adapterStatus: adapter.status, adapterReason: adapter.reason || null, status: r.status, error: r.error || null, capabilities: {}, warnings: [], counts: {} };
    if (r.snapshots) {
      for (const s of r.snapshots) {
        s._order = order;
        s.threads.forEach((t, i) => { t.id = `${s.id}:t${i}`; t.snapshotId = s.id; });
        samples.push(s);
        Object.assign(cov.capabilities, s.capabilities);
        cov.warnings.push(...(s.warnings || []));
      }
      cov.counts.snapshots = r.snapshots.length;
      cov.counts.threads = r.snapshots.reduce((n, s) => n + s.threads.length, 0);
    }
    if (r.histogram) { r.histogram._order = order; histograms.push(r.histogram); Object.assign(cov.capabilities, r.histogram.capabilities); cov.counts.classes = r.histogram.rows.length; }
    if (r.gc) { gcs.push(r.gc); Object.assign(cov.capabilities, r.gc.capabilities); cov.counts.pauses = r.gc.pauses.length; }
    if (r.nmt) { nmts.push({ ...r.nmt, _order: order, _mtime: a.mtimeMs ?? null }); Object.assign(cov.capabilities, r.nmt.capabilities); }
    if (r.matReport) { matReports.push({ ...r.matReport, artifactId: a.id, label: a.label, source: 'import' }); cov.counts.sections = r.matReport.sections.length; }
    if (r.heap) {
      heaps.push({ ...r.heap, artifactId: a.id, label: a.label });
      for (const rep of r.heap.matReports || []) matReports.push({ ...rep, artifactId: a.id, label: a.label, source: 'deep' });
      Object.assign(cov.capabilities, r.heap.capabilities || {});
      cov.warnings.push(...(r.heap.warnings || []));
      cov.counts.classes = (r.heap.histogram || []).length;
    }
    coverage.push(cov);
  });
  samples.sort(sampleOrder);
  histograms.sort((a, b) => (a.time && b.time && a.time !== b.time ? (a.time < b.time ? -1 : 1) : a._order - b._order));

  const profileId = caseDoc.profile || null;
  const suggestions = suggestProfiles(samples);
  // "automático" usa a sugestão de maior pontuação, como a tela e a ajuda descrevem
  const effectiveProfile = profileId || (suggestions[0] && suggestions[0].id) || 'generic';
  const locks = new Map();
  for (const s of samples) {
    for (const t of s.threads) {
      const c = classify(t, effectiveProfile);
      t.role = c.role; t.roleReason = c.reason;
    }
    locks.set(s.id, buildLocks(s));
  }
  const triageSamples = samples.filter((s) => s.capabilities.monitors !== 'unavailable');
  const cross = crossCompare(triageSamples);
  // Histograms are compared within the same source (HotSpot vs OpenJ9 vs heap ranking do not mix).
  const histCompare = [];
  const bySource = new Map();
  for (const h of histograms) { if (!bySource.has(h.source)) bySource.set(h.source, []); bySource.get(h.source).push(h); }
  for (const [src, hs] of bySource) {
    const c = compareHistograms(hs);
    if (c) histCompare.push({ key: src, ...c });
  }
  const gc = gcs[gcs.length - 1] || null;
  // NMT output has no timestamp: the file modification time is the best proxy for when it was collected.
  if (nmts.every((n) => Number.isFinite(n._mtime))) nmts.sort((p, q) => p._mtime - q._mtime || p._order - q._order);
  const nmt = nmts[nmts.length - 1] || null;
  const nmtCompare = compareNmt(nmts);
  const ruleFindings = runRules({
    samples: triageSamples, locks, cross, histCompare, profileId: effectiveProfile,
    poolCapacity: caseDoc.poolCapacity || {}, heap: heaps, gc, nmt, nmtCompare,
    javacores: samples.filter((s) => s.javacore),
  });
  const userFindings = (caseDoc.findings || []).map((f) => ({ ...f }));
  // Rule findings dismissed by a human keep their id so the dismissal survives recomputation.
  const dismissed = new Map((caseDoc.ruleReviews || []).map((r) => [r.id, r]));
  for (const f of ruleFindings) {
    const rv = dismissed.get(f.id);
    if (rv) { f.status = rv.status; f.review = rv; }
  }
  const findings = [...ruleFindings, ...userFindings];
  const model = {
    caseId: caseDoc.id, profile: { chosen: profileId, effective: effectiveProfile, suggestions },
    samples, histograms, histCompare, gc, nmt, nmts, nmtCompare, heaps, matReports, locks, cross, coverage, findings,
  };
  model.overview = buildOverview(model);
  return model;
}

export function buildOverview(m) {
  const know = [];
  const dontKnow = [];
  const cannot = [];
  const next = [];
  const totalThreads = m.samples.reduce((n, s) => n + s.threads.length, 0);
  if (m.samples.length) {
    know.push(tr`${m.samples.length} amostra(s) de threads, ${totalThreads} threads no total (${m.samples.map((s) => s.threads.length).join(' / ')} por amostra).`);
  }
  for (const h of m.histograms) know.push(tr`Histograma "${h.label}": ${h.rows.length} classes, ${fmtBytes(h.total.bytes)} rasos.`);
  for (const rp of m.matReports || []) know.push(tr`Relatório do MAT "${rp.label}" (${rp.kindLabel}): ${rp.sections.length} seções${rp.suspects.length ? tr`, ${rp.suspects.length} suspeito(s) de vazamento` : ''}${rp.waste ? tr`, ${rp.waste.findings.length} alerta(s) de desperdício` : ''}${rp.truncated ? tr(' (truncado)') : ''}.`);
  for (const h of m.heaps) if (h.summary) know.push(tr`Heap "${h.label}": ${fmtBytes(h.summary.usedBytes)} em ${h.summary.objects ?? '?'} objetos${h.summary.retainedAvailable ? '' : tr(' (sem retido)')}.`);
  const active = m.findings.filter((f) => f.status !== 'descartado');
  for (const f of active.filter((x) => x.status === 'observação' || x.status === 'confirmado').slice(0, 8)) know.push({ text: f.claim, findingId: f.id });
  const pushOnce = (list, max, text, findingId) => {
    const prev = list.find((x) => src(x.text) === src(text) || src(x.base) === src(text));
    if (prev) { prev.n = (prev.n || 1) + 1; prev.base = text; prev.text = tr`${text} (${prev.n} ocorrências)`; return; }
    if (list.length < max) list.push({ text, findingId });
  };
  for (const f of active.filter((x) => x.status === 'hipótese')) pushOnce(dontKnow, 6, tr`Hipótese a verificar: ${f.claim}`, f.id);
  for (const f of active) for (const s of f.searchedNotFound || []) pushOnce(dontKnow, 12, tr`Procurado e não encontrado: ${s}`, f.id);
  for (const x of dontKnow) { delete x.base; delete x.n; }
  const seen = new Set();
  for (const c of m.coverage) {
    if (c.adapterStatus !== 'supported' && c.adapterReason && !seen.has(c.adapterReason)) { seen.add(c.adapterReason); cannot.push(`${c.typeLabel}: ${c.adapterReason}`); }
    for (const [cap, v] of Object.entries(c.capabilities)) {
      if (v === 'unavailable' && CAP_TEXT[cap] && !seen.has(cap)) { seen.add(cap); cannot.push(tr`Nenhum artefato informa ${CAP_TEXT[cap]}.`); }
    }
    for (const w of c.warnings) if (!seen.has(w.code)) { seen.add(w.code); cannot.push(w.text); }
  }
  // Capabilities supported by some artifact are not "impossible": drop those lines.
  const anySupported = new Set(m.coverage.flatMap((c) => Object.entries(c.capabilities).filter(([, v]) => v !== 'unavailable').map(([k]) => k)));
  const cannotF = cannot.filter((t) => !Object.entries(CAP_TEXT).some(([k, v]) => anySupported.has(k) && src(t) === src(tr`Nenhum artefato informa ${v}.`)));
  if (m.samples.length === 1) next.push(tr('Colete mais 2 amostras com 5–10 s de intervalo para separar espera momentânea de travamento (stack repetida, ΔCPU).'));
  if (m.samples.length && !m.heaps.length && !m.histograms.length) next.push(tr('Se a suspeita é memória, anexe um histograma (jmap -histo / jcmd GC.class_histogram) ou um heap dump.'));
  for (const f of active.slice(0, 4)) next.push({ text: f.nextStep, findingId: f.id });
  if (!m.samples.length && !m.heaps.length && !m.histograms.length) next.push(tr('Anexe um thread dump, javacore, histograma ou heap dump para começar.'));
  return { know, dontKnow, cannot: cannotF, next: next.slice(0, 8), counts: { samples: m.samples.length, threads: totalThreads, findings: active.length, hypotheses: active.filter((f) => f.status === 'hipótese').length } };
}

/** Compact thread row for lists. */
export function threadRow(t, locks) {
  const waits = t.waitingToLock || t.parkedOn;
  let holder = null;
  if (waits && locks) {
    const mon = locks.monitors.find((m) => m.addr === waits.addr);
    if (mon && mon.holders.length) holder = mon.holders[0];
  }
  return {
    id: t.id, key: threadKey(t), snapshotId: t.snapshotId, name: t.name, state: t.state, stateRaw: t.stateRaw || null,
    stateDetail: t.stateDetail || null, pool: t.pool, role: t.role, roleReason: t.roleReason, daemon: !!t.daemon,
    virtual: !!t.virtual, idle: t.idle, internal: t.internal, cpuMs: t.cpuMs, allocBytesSinceGc: t.allocBytesSinceGc ?? null,
    depth: t.frames.length, top: t.frames[0] ? t.frames[0].text : null, holds: t.locked.length + t.ownable.length,
    waitsOn: waits ? { addr: waits.addr, cls: waits.cls, kind: t.waitingToLock ? 'monitor' : 'synchronizer', holderId: holder } : null,
    inWait: t.waitingOn ? { addr: t.waitingOn.addr, cls: t.waitingOn.cls } : null,
    homonyms: t.homonyms || 1, homonymIndex: t.homonymIndex || 0, javaTid: t.javaTid || null,
  };
}
