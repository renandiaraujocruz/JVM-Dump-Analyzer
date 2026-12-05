// Declarative platform profiles. A profile is a suggestion shown with its reasons and can be overridden per
// case; it is never presented as an auto-detected fact.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tr } from '../i18n/server.mjs';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'profiles');
let cache = null;

export function loadProfiles() {
  if (cache) return cache;
  const out = {};
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.json'))) {
    const p = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    p.pools = (p.pools || []).map((x) => ({ ...x, re: new RegExp(x.pattern) }));
    p.signals = (p.signals || []).map((s) => ({ ...s, threadRe: s.thread ? new RegExp(s.thread) : null, frameRe: s.frame ? new RegExp(s.frame) : null }));
    out[p.id] = p;
  }
  cache = out;
  return out;
}

export const PROFILE_IDS = ['generic', 'spring-boot', 'jboss-eap', 'websphere'];

/** Scores each platform profile from thread names and frames; returns ranked suggestions with reasons. */
export function suggestProfiles(snapshots) {
  const profiles = loadProfiles();
  const res = [];
  for (const id of PROFILE_IDS) {
    if (id === 'generic') continue;
    const p = profiles[id];
    let score = 0;
    const reasons = [];
    for (const s of p.signals) {
      let hits = 0;
      for (const snap of snapshots) {
        for (const t of snap.threads) {
          if (s.threadRe && s.threadRe.test(t.name)) hits++;
          else if (s.frameRe && t.frames.some((f) => s.frameRe.test(f.cls))) hits++;
        }
      }
      if (hits) { score += s.weight; reasons.push(tr`${tr(s.reason)} (${hits} ocorrência${hits > 1 ? 's' : ''})`); }
    }
    if (score) res.push({ id, label: p.label, score, reasons, validatedOn: p.validatedOn });  // texto do perfil traduzido na exibição (catálogo)
  }
  res.sort((a, b) => b.score - a.score);
  if (res.length > 1 && res[0].score === res[1].score) res.forEach((r) => { r.tie = true; });
  return res;
}

/** Role of a thread under the chosen profile (falls back to generic). */
export function classify(thread, profileId) {
  const profiles = loadProfiles();
  const chain = profileId && profiles[profileId] && profileId !== 'generic' ? [profiles[profileId], profiles.generic] : [profiles.generic];
  for (const p of chain) {
    for (const pool of p.pools) {
      if (pool.re.test(thread.name)) return { role: pool.role, reason: tr(pool.reason), profile: p.id };
    }
  }
  if (thread.internal) return { role: 'jvm-internal', reason: tr('sem frames Java (thread interna da JVM)'), profile: 'generic' };
  return { role: 'application', reason: tr('nome não reconhecido pelo perfil'), profile: 'generic' };
}
