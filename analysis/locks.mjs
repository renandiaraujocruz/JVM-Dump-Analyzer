// Lock graph per snapshot. Distinguishes: deadlock declared by the JVM ≠ cycle inferred by us ≠ not enough
// information (waiters exist but nobody is listed as holding the lock).
import { link } from './links.mjs';
import { tr } from '../i18n/server.mjs';

export function buildLocks(snap) {
  const monitors = new Map();
  const getMon = (addr, cls, kind) => {
    if (!monitors.has(addr)) monitors.set(addr, { addr, cls: cls || null, kind, holders: [], waiters: [], parked: [], released: [] });
    const m = monitors.get(addr);
    if (!m.cls && cls) m.cls = cls;
    if (kind === 'synchronizer') m.kind = 'synchronizer';
    return m;
  };
  const edges = [];
  for (const t of snap.threads) {
    for (const l of t.locked) {
      getMon(l.addr, l.cls, 'monitor').holders.push(t.id);
      edges.push(link('possui_monitor', t.id, l.addr, 'demonstrado', { frameIndex: l.frameIndex }));
    }
    for (const o of t.ownable) {
      getMon(o.addr, o.cls, 'synchronizer').holders.push(t.id);
      edges.push(link('possui_sincronizador', t.id, o.addr, o.inferredFrom ? 'corroborado' : 'demonstrado'));
    }
    if (t.waitingToLock) {
      getMon(t.waitingToLock.addr, t.waitingToLock.cls, 'monitor').waiters.push(t.id);
      edges.push(link('tenta_adquirir', t.id, t.waitingToLock.addr, 'demonstrado'));
    }
    if (t.parkedOn) {
      getMon(t.parkedOn.addr, t.parkedOn.cls, 'synchronizer').parked.push(t.id);
      edges.push(link('estacionada_em', t.id, t.parkedOn.addr, 'demonstrado'));
    }
    if (t.waitingOn) {
      getMon(t.waitingOn.addr, t.waitingOn.cls, 'monitor').released.push(t.id);
      edges.push(link('liberou_em_wait', t.id, t.waitingOn.addr, 'demonstrado'));
    }
  }
  const byId = new Map(snap.threads.map((t) => [t.id, t]));
  // wait-for graph: waiter → holder
  const waitFor = new Map();
  for (const m of monitors.values()) {
    for (const w of [...m.waiters, ...(m.kind === 'synchronizer' ? m.parked : [])]) {
      for (const h of m.holders) {
        if (h === w) continue;
        if (!waitFor.has(w)) waitFor.set(w, []);
        waitFor.get(w).push({ to: h, addr: m.addr });
      }
    }
  }
  const cycles = findCycles(waitFor);
  const declaredSets = (snap.deadlocks || []).map((d) => new Set(d.edges.map((e) => e.thread)));
  const nameOf = (id) => (byId.get(id) || {}).name;
  const cyclesOut = cycles.map((c) => {
    const names = new Set(c.map(nameOf));
    const declared = declaredSets.some((s) => s.size === names.size && [...s].every((n) => names.has(n)));
    return { threads: c, declared, status: declared ? tr('declarado pela JVM') : 'ciclo inferido' };
  });
  for (const d of snap.deadlocks || []) {
    const ids = d.edges.map((e) => snap.threads.find((t) => t.name === e.thread)?.id).filter(Boolean);
    if (!cyclesOut.some((c) => c.declared && ids.every((i) => c.threads.includes(i)))) {
      cyclesOut.push({ threads: ids, declared: true, status: tr('declarado pela JVM'), text: d.text });
    }
  }
  const list = [...monitors.values()].map((m) => {
    const contended = m.waiters.length + (m.kind === 'synchronizer' ? m.parked.length : 0);
    let status = 'livre';
    if (contended && m.holders.length) status = 'disputado';
    else if (contended && !m.holders.length) status = 'informação insuficiente';
    else if (m.holders.length) status = 'detido';
    else if (m.released.length) status = 'em wait()';
    else if (m.parked.length) status = 'estacionadas sem detentora conhecida';
    return { ...m, contended, status };
  }).sort((a, b) => b.contended - a.contended || b.holders.length - a.holders.length);
  return { monitors: list, edges, cycles: cyclesOut };
}

function findCycles(graph) {
  const out = [];
  const seen = new Set();
  const stack = [];
  const onStack = new Set();
  const visit = (n) => {
    if (onStack.has(n)) {
      const c = stack.slice(stack.indexOf(n));
      const key = [...c].sort().join('|');
      if (!seen.has(key)) { seen.add(key); out.push(c); }
      return;
    }
    if (stack.length > 64) return;
    stack.push(n); onStack.add(n);
    for (const e of graph.get(n) || []) visit(e.to);
    stack.pop(); onStack.delete(n);
  };
  const done = new Set();
  for (const n of graph.keys()) { if (!done.has(n)) { visit(n); done.add(n); } }
  return out;
}
