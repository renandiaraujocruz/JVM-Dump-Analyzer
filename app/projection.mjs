// What the agent may receive (DA-4): metadata by allowlist — class, package, counts, bytes, states, method
// frames, sanitized thread names. Never String literals, properties, paths, ENVINFO, cgroup, triggers, MAT text.
import { sanitizeName, maskText } from './mask.mjs';
import { Msg } from '../i18n/server.mjs';

const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const s = (v, max = 300) => (typeof v === 'string' || v instanceof Msg ? sanitizeName(v, max) : null);

export function pThreadRow(r) {
  return {
    id: r.id, snapshotId: r.snapshotId, name: s(r.name), state: s(r.state, 40), stateRaw: s(r.stateRaw, 10),
    pool: s(r.pool), role: s(r.role, 40), roleReason: s(r.roleReason, 200), daemon: !!r.daemon, virtual: !!r.virtual, idle: !!r.idle, internal: !!r.internal,
    cpuMs: n(r.cpuMs), allocBytesSinceGc: n(r.allocBytesSinceGc), depth: n(r.depth), top: s(r.top, 400), holds: n(r.holds),
    waitsOn: r.waitsOn ? { cls: s(r.waitsOn.cls), addr: s(r.waitsOn.addr, 40), kind: r.waitsOn.kind, holderId: r.waitsOn.holderId || null } : null,
    homonyms: n(r.homonyms),
  };
}

export function pThreadDetail(t, extra = {}) {
  return {
    ...pThreadRow(extra.row || {}),
    frames: t.frames.map((f, i) => ({
      i, text: s(f.text, 400), cls: s(f.cls), method: s(f.method, 120), line: n(f.line), native: !!f.native,
      locked: t.locked.filter((l) => l.frameIndex === i).map((l) => ({ cls: s(l.cls), addr: s(l.addr, 40) })),
    })),
    ownable: t.ownable.map((o) => ({ cls: s(o.cls), addr: s(o.addr, 40), inferred: !!o.inferredFrom })),
    waitingToLock: t.waitingToLock ? { cls: s(t.waitingToLock.cls), addr: s(t.waitingToLock.addr, 40) } : null,
    parkedOn: t.parkedOn ? { cls: s(t.parkedOn.cls), addr: s(t.parkedOn.addr, 40) } : null,
    waitingOn: t.waitingOn ? { cls: s(t.waitingOn.cls), addr: s(t.waitingOn.addr, 40) } : null,
    links: (extra.links || []).map(pLink),
    acrossSamples: extra.across || [],
  };
}

export function pLink(l) {
  return { type: l.type || null, label: s(l.label, 60), from: s(l.from), to: s(l.to), state: l.state, frame: s(l.frame, 400), reason: s(l.reason, 300) };
}

export function pFinding(f) {
  return {
    id: f.id, author: s(f.author, 60), status: f.status, claim: maskText(f.claim), links: (f.links || []).map(pLink),
    evidence: (f.evidence || []).map((e) => ({ kind: e.kind, ref: s(e.ref), snapshotId: e.snapshotId || null, note: s(e.note) })),
    searchedNotFound: (f.searchedNotFound || []).map((x) => maskText(x)), falsifier: maskText(f.falsifier || ''),
    limits: (f.limits || []).map((x) => maskText(x)), nextStep: maskText(f.nextStep || ''), focus: f.focus || null,
  };
}

export function pMonitor(m, nameOf) {
  return {
    addr: s(m.addr, 40), cls: s(m.cls), kind: m.kind, status: m.status, contended: m.contended,
    holders: m.holders.map(nameOf), waiters: m.waiters.map(nameOf), parked: m.parked.map(nameOf), inWait: m.released.map(nameOf),
  };
}

export function pClassRow(r) {
  return { cls: s(r.cls), instances: n(r.instances), bytes: n(r.bytes ?? r.shallow), retained: n(r.retained), deltaBytes: n(r.deltaBytes), deltaInstances: n(r.deltaInstances), monotonic: r.monotonic ?? null };
}

export function pDominator(d) {
  return { label: s(d.label), cls: s(d.cls), address: s(d.address, 40), isClass: !!d.isClass, shallow: n(d.shallow), retained: n(d.retained), pct: n(d.pct), thread: s(d.threadName), links: (d.links || []).map(pLink) };
}

export function pOverview(o) {
  const t = (x) => (typeof x === 'string' || x instanceof Msg ? maskText(x) : { text: maskText(x.text), findingId: x.findingId });
  return { know: o.know.map(t), dontKnow: o.dontKnow.map(t), cannot: o.cannot.map(t), next: o.next.map(t), counts: o.counts };
}

export function pArtifact(a) {
  return { id: a.id, label: s(a.label, 120), type: a.type, status: a.status, error: a.error ? { code: a.error.code, message: maskText(a.error.message || '') } : null, size: n(a.size), source: a.source, addedBy: a.addedBy, deep: a.deep ? { state: a.deep.state, jobId: a.deep.jobId || null } : null };
}

export function pCaseList(list) {
  return list.map((c) => (c.error ? { id: c.id, error: c.error.code } : { id: c.id, title: maskText(c.title), updatedAt: c.updatedAt }));
}

export function pDiscard(d) {
  const t = d.target || {};
  return {
    id: d.id, target: { kind: t.kind, caseId: t.caseId, artifactId: t.artifactId || null, label: s(t.label, 160) },
    fileCount: n(d.fileCount), totalBytes: n(d.totalBytes), sample: (d.sample || []).map((x) => s(x, 200)),
    jobsToCancel: d.jobsToCancel || [], originalsKept: n(d.originalsKept), next: d.next,
  };
}
