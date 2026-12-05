// RFC-4180-ish CSV parser for MAT report pages (quoted fields, embedded commas/quotes, CRLF, trailing comma).
import { tr } from '../i18n/server.mjs';

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { f += '"'; i++; } else q = false;
      } else f += c;
      continue;
    }
    if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\r') { /* skip */ }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f.length || row.length) { row.push(f); rows.push(row); }
  return rows;
}

/** Table with header → array of objects; MAT's trailing comma produces an empty last column that is dropped. */
export function parseTable(text, required = []) {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  if (!rows.length) throw Object.assign(new Error('CSV vazio'), { code: 'mat_output' });
  const head = rows[0].map((h) => h.trim());
  while (head.length && head[head.length - 1] === '') head.pop();
  for (const r of required) if (!head.includes(r)) throw Object.assign(new Error(tr`coluna ausente no relatório do MAT: ${r}`), { code: 'mat_output' });
  return rows.slice(1).filter((r) => r.length > 1 || (r[0] || '').trim()).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}

export const num = (s) => {
  if (s == null || s === '') return null;
  const n = Number(String(s).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
