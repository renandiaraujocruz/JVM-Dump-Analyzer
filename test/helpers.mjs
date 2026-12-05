// Shared test helpers: temp data dir, offline engine stub, synthetic HotSpot dumps.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../app/create-app.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FIX = path.join(ROOT, 'test', 'fixtures');

export const offlineEngine = {
  dockerInfo: async () => ({ available: false, reason: 'docker desligado no teste' }),
  contextReady: () => false,
  runEngine: async () => { throw new Error('não deve rodar'); },
  removeContainer: async () => {},
};

export function tmpDir(prefix = 'jda-test-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

/** A fresh app over a temp data dir; `roots` are added as allowed roots. */
export async function makeApp({ roots = [], sendToAgent } = {}) {
  const dataDir = tmpDir('jda-data-');
  const app = createApp({ dataDir, engine: offlineEngine, startQueue: false, sendToAgent });
  if (roots.length) await app.updateSettings({ allowedRoots: roots });
  return { app, dataDir, done: () => { app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

let tidSeq = 1;
/**
 * Synthetic jstack text. thread = { name, state='RUNNABLE', detail, frames:[...], waitLock:[addr,cls],
 * locked:[[addr,cls,afterFrameIdx]], park:[addr,cls], cpu, ownable:[[addr,cls]] }
 */
export function jstack(threads, { time = '2026-12-04 10:00:00', deadlock = null } = {}) {
  const L = [time, 'Full thread dump OpenJDK 64-Bit Server VM (17.0.9+9 mixed mode):', ''];
  for (const t of threads) {
    const n = tidSeq++;
    L.push(`"${t.name}" #${t.tid || n} prio=5 os_prio=0 cpu=${t.cpu ?? 10}ms elapsed=100.00s tid=0x${(0x1000 + n).toString(16)} nid=${n} runnable  [0x0]`);
    L.push(`   java.lang.Thread.State: ${t.state || 'RUNNABLE'}${t.detail ? ` (${t.detail})` : ''}`);
    (t.frames || []).forEach((f, i) => {
      L.push(`\tat ${f}`);
      if (i === 0 && t.waitLock) L.push(`\t- waiting to lock <${t.waitLock[0]}> (a ${t.waitLock[1]})`);
      if (i === 0 && t.park) L.push(`\t- parking to wait for  <${t.park[0]}> (a ${t.park[1]})`);
      for (const l of t.locked || []) if ((l[2] ?? 0) === i) L.push(`\t- locked <${l[0]}> (a ${l[1]})`);
    });
    L.push('');
    L.push('   Locked ownable synchronizers:');
    if (t.ownable && t.ownable.length) for (const o of t.ownable) L.push(`\t- <${o[0]}> (a ${o[1]})`);
    else L.push('\t- None');
    L.push('');
  }
  if (deadlock) L.push(deadlock, '');
  return L.join('\n');
}

export function writeFix(dir, name, text) { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; }
