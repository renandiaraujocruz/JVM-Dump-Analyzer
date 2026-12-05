import fsp from 'node:fs/promises';
import path from 'node:path';
import { persistJSON } from '../i18n/server.mjs';

/** Local per-case log of attach / reveal / export / discard. Append-only NDJSON; no payload values. */
export async function audit(caseDir, event, detail = {}) {
  const line = persistJSON({ at: new Date().toISOString(), event, ...detail }) + '\n';
  try {
    await fsp.mkdir(caseDir, { recursive: true });
    await fsp.appendFile(path.join(caseDir, 'audit.ndjson'), line);
  } catch { /* the audit log must never break the action itself */ }
}

export async function readAudit(caseDir, limit = 200) {
  try {
    const raw = await fsp.readFile(path.join(caseDir, 'audit.ndjson'), 'utf8');
    return raw.trim().split('\n').filter(Boolean).slice(-limit).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}
