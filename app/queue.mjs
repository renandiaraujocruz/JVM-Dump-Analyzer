// Cross-process job queue persisted under <data>/queue. One engine slot per machine; jobs carry a lease with a
// heartbeat so a crashed process frees the slot; idempotent by (input revision + tool profile + parameters).
// "cancel_requested" (asked) is distinct from "cancelled" (the runner actually stopped).
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { readDoc, writeDoc, withLock } from './store.mjs';
import { tr } from '../i18n/server.mjs';

const STALE_MS = 45000;
const BEAT_MS = 10000;
export const JOB_STATES = ['queued', 'running', 'cancel_requested', 'done', 'failed', 'cancelled'];

export function createQueue({ dataDir, execute, canRun = async () => true, onChange = () => {}, log = () => {}, tickMs = 2000 }) {
  const dir = path.join(dataDir, 'queue');
  const jobsDir = path.join(dir, 'jobs');
  const lockDir = path.join(dir, 'lock');
  const owner = `${os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString('hex')}`;
  let timer = null;
  let current = null;

  const file = (id) => path.join(jobsDir, `${id}.json`);
  const read = (id) => readDoc(file(id), 'job');
  const write = (job) => writeDoc(file(job.id), 'job', stripMeta(job));

  async function list() {
    let names = [];
    try { names = (await fsp.readdir(jobsDir)).filter((n) => n.endsWith('.json')); } catch { return []; }
    const out = [];
    for (const n of names) { try { const j = await readDoc(path.join(jobsDir, n), 'job'); if (j) out.push(j); } catch (e) { log(tr`job ilegível ${n}: ${e.message}`); } }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async function enqueue({ caseId, artifactId, revision, kind, params = {}, force = false }) {
    const idemKey = crypto.createHash('sha256').update(JSON.stringify([caseId, artifactId, revision, kind, params])).digest('hex').slice(0, 24);
    return withLock(lockDir, async () => {
      const jobs = await list();
      const same = jobs.find((j) => j.idemKey === idemKey && ['queued', 'running', 'cancel_requested'].includes(j.state));
      if (same) return { job: same, reused: true };
      const done = jobs.find((j) => j.idemKey === idemKey && j.state === 'done');
      if (done && !force) return { job: done, reused: true };
      const job = { id: `job-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`, caseId, artifactId, revision, kind, params, idemKey, state: 'queued', createdAt: new Date().toISOString(), progress: { phase: tr('na fila') } };
      await fsp.mkdir(jobsDir, { recursive: true });
      await write(job);
      onChange(job);
      return { job, reused: false };
    });
  }

  async function update(id, fn) {
    return withLock(lockDir, async () => {
      const j = await read(id);
      if (!j) return null;
      const n = fn(j) || j;
      await write(n);
      onChange(n);
      return n;
    });
  }

  async function cancel(id) {
    return update(id, (j) => {
      if (j.state === 'queued') { j.state = 'cancelled'; j.finishedAt = new Date().toISOString(); }
      else if (j.state === 'running') j.state = 'cancel_requested';
      return j;
    });
  }

  async function cancelFor({ caseId, artifactId }) {
    const jobs = await list();
    const hits = jobs.filter((j) => j.caseId === caseId && (!artifactId || j.artifactId === artifactId) && ['queued', 'running'].includes(j.state));
    for (const j of hits) await cancel(j.id);
    return hits.map((j) => j.id);
  }

  async function removeFor({ caseId, artifactId }) {
    await withLock(lockDir, async () => {
      for (const j of await list()) {
        if (j.caseId === caseId && (!artifactId || j.artifactId === artifactId) && ['done', 'failed', 'cancelled'].includes(j.state)) await fsp.rm(file(j.id), { force: true });
      }
    });
  }

  async function tick() {
    if (current) return;
    let claimed = null;
    // decided before taking the lock (canRun may ask Docker, which can be slow)
    const runnable = new Set();
    for (const j of await list()) if (j.state === 'queued' && await canRun(j).catch(() => false)) runnable.add(j.id);
    if (!runnable.size && !(await list()).some((j) => j.state === 'running' || j.state === 'cancel_requested')) return;
    try {
      claimed = await withLock(lockDir, async () => {
        const jobs = await list();
        const now = Date.now();
        let busy = false;
        for (const j of jobs) {
          if (j.state === 'running' || j.state === 'cancel_requested') {
            if (now - Date.parse(j.heartbeat || j.startedAt) > STALE_MS) {
              j.state = j.state === 'cancel_requested' ? 'cancelled' : 'failed';
              j.error = j.error || { code: 'interrupted', message: tr('o processo que executava a análise parou de responder') };
              j.finishedAt = new Date().toISOString();
              j.needsCleanup = true;
              await write(j); onChange(j);
            } else busy = true;
          }
        }
        if (busy) return null;
        const next = jobs.find((j) => j.state === 'queued' && runnable.has(j.id));
        if (!next) return null;
        Object.assign(next, { state: 'running', owner, startedAt: new Date().toISOString(), heartbeat: new Date().toISOString(), progress: { phase: 'iniciando' } });
        await write(next); onChange(next);
        return next;
      }, { waitMs: 3000 });
    } catch { return; }
    for (const j of (await list()).filter((x) => x.needsCleanup)) {
      try { await execute.cleanup?.(j); } catch { /* best effort */ }
      await update(j.id, (x) => { delete x.needsCleanup; return x; });
    }
    if (claimed) runJob(claimed);
  }

  function runJob(job) {
    const ac = new AbortController();
    current = { job, ac };
    let lastPhase = null;
    const beat = setInterval(async () => {
      try {
        const j = await update(job.id, (x) => { if (x.owner === owner) { x.heartbeat = new Date().toISOString(); if (lastPhase) x.progress = lastPhase; } return x; });
        if (j && j.state === 'cancel_requested') ac.abort();
      } catch (e) { log(`heartbeat: ${e.message}`); }
    }, BEAT_MS);
    const progress = (p) => { lastPhase = p; onChange({ ...job, progress: p, state: 'running' }); };
    (async () => {
      let final;
      try {
        const res = await execute(job, { signal: ac.signal, progress });
        final = { state: 'done', result: res || null };
      } catch (e) {
        final = ac.signal.aborted || e.code === 'cancelled'
          ? { state: 'cancelled' }
          : { state: 'failed', error: { code: e.code || 'engine_failed', message: String(e.message || e).slice(0, 800) } };
      } finally { clearInterval(beat); }
      try { await update(job.id, (x) => Object.assign(x, final, { finishedAt: new Date().toISOString(), heartbeat: new Date().toISOString() })); } catch (e) { log(tr`fim do job: ${e.message}`); }
      current = null;
      setImmediate(() => tick());
    })();
  }

  function start() { if (!timer) { timer = setInterval(() => tick().catch((e) => log(`fila: ${e.message}`)), tickMs); timer.unref?.(); setImmediate(() => tick().catch(() => {})); } }
  function stop() { if (timer) clearInterval(timer); timer = null; if (current) current.ac.abort(); }
  function running() { return current ? current.job : null; }

  return { enqueue, list, cancel, cancelFor, removeFor, start, stop, tick, running, owner };
}

function stripMeta(j) { const { format, version, ...rest } = j; return rest; }
