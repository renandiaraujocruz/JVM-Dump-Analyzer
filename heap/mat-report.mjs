// Eclipse MAT HTML reports (Leak Suspects, System Overview, Top Components, or any report zip MAT writes next to
// the dump). Used by the "mat-report" artifact type (a zip the user already has) and by the "completo" MAT mode,
// which asks MAT for the standard reports. The canvas shows the text of each section, masked; it does not query
// the objects behind it.
import { readZip } from './zip.mjs';
import { maskText } from '../app/mask.mjs';
import { tr } from '../i18n/server.mjs';

export const REPORT_LIMITS = { pages: 120, sectionChars: 6000, totalChars: 600 * 1024, sections: 1500 };

// Sections that quote the JVM command line, system properties, environment or String contents: shown masked and
// collapsed in the page, never handed to the agent.
const SENSITIVE = /system propert|environment|command line|argumentos|string|char\[\]|byte\[\]|propriedades/i;

// Tables render as "key | value": a value whose key names a secret is hidden (maskText only knows "key=value").
const SECRET_KEY = /(pass(?:word)?|passwd|senha|secret|token|api[_-]?key|credential|pwd)/i;
function maskReportText(text) {
  return maskText(text.split('\n').map((l) => {
    const i = l.indexOf(' | ');
    return i > 0 && SECRET_KEY.test(l.slice(0, i)) ? `${l.slice(0, i)} | «oculto»` : l;
  }).join('\n'));
}

/**
 * For the agent: MAT labels text objects with their value ("java.lang.String @ 0x6c0 some text"); keep the class and
 * the address, drop the value. Cells end at " | " (tables) or at the end of the line.
 */
export function redactValueLabels(text) {
  return text.replace(/\b(java\.lang\.String(?:Builder|Buffer)?|char\[\]|byte\[\]) @ (0x[0-9a-f]+)[^|\n]*/gi, (m, cls, addr) => `${cls} @ ${addr} `);
}

const KNOWN = [
  [/leak suspects|suspeitos/i, 'suspects', tr('Suspeitos de vazamento (Leak Suspects)')],
  [/system overview|vis[aã]o geral/i, 'overview', tr('Visão geral do sistema (System Overview)')],
  [/top components|componentes/i, 'top_components', tr('Maiores componentes (Top Components)')],
];

/** Names of the entries whose local headers appear in the first bytes of a zip (enough to recognize a MAT report). */
export function zipNamesFromHead(buf) {
  const names = [];
  let i = 0;
  while ((i = buf.indexOf('PK\x03\x04', i, 'latin1')) >= 0 && i + 30 <= buf.length) {
    const nlen = buf.readUInt16LE(i + 26);
    const xlen = buf.readUInt16LE(i + 28);
    if (i + 30 + nlen > buf.length) break;
    names.push(buf.subarray(i + 30, i + 30 + nlen).toString('utf8'));
    i += 30 + nlen + xlen;
  }
  return names;
}

export function looksLikeMatReportNames(names) {
  const hasIndex = names.some((n) => n === 'index.html' || n === 'toc.html');
  const hasMat = names.some((n) => n.startsWith('pages/') || n === 'styles.css' || n === 'code.js' || n.startsWith('img/'));
  return hasIndex && hasMat;
}

const ENT = { nbsp: ' ', lt: '<', gt: '>', quot: '"', amp: '&', raquo: '»', laquo: '«', apos: "'", hellip: '…' };
export function htmlToText(html) {
  return html
    .replace(/<(script|style|map)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<img\b[^>]*\balt="([^"]*)"[^>]*>/gi, (m, alt) => (/^(Pie chart|Status:)/.test(alt) ? ` ${alt} ` : ''))
    .replace(/<br[^>]*>/gi, '\n')
    .replace(/<\/(tr|p|div|li|h[1-6]|table|thead|tbody)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCharCode(Number(e.slice(1))) : (ENT[e.toLowerCase()] ?? '')))
    .replace(/Skip to main content/g, '')
    .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').replace(/^[ |]+|[ |]+$/g, '').trim()).filter(Boolean)
    .join('\n');
}

/** Splits one page into sections at each heading (h1–h5). */
function pageSections(html, page) {
  const body = (/<div id="content">([\s\S]*)<\/body>/i.exec(html) || [null, html])[1];
  const parts = body.split(/(<h[1-5]\b[^>]*>[\s\S]*?<\/h[1-5]>)/i);
  const out = [];
  let cur = null;
  for (const p of parts) {
    const h = /^<h([1-5])\b/i.exec(p);
    if (h) {
      const st = /alt="Status: (\w+)\./i.exec(p);
      const title = htmlToText(p.replace(/<img\b[^>]*>/gi, '')).replace(/\n/g, ' ').trim();
      cur = { level: Number(h[1]), title, status: st ? st[1].toLowerCase() : null, page, text: '' };
      out.push(cur);
      continue;
    }
    const text = htmlToText(p);
    if (!text) continue;
    if (!cur) { cur = { level: 1, title: '', page, text: '' }; out.push(cur); }
    cur.text += (cur.text ? '\n' : '') + text;
  }
  return out.filter((s) => s.title || s.text);
}

function pageOrder(files) {
  const toc = files.get('toc.html');
  const order = ['index.html'];
  if (toc) for (const m of toc.toString('utf8').matchAll(/href="(pages\/[^"#]+\.html)/g)) if (!order.includes(m[1])) order.push(m[1]);
  for (const n of files.keys()) if (/^pages\/.+\.html$/.test(n) && !order.includes(n)) order.push(n);
  return order.filter((n) => files.has(n));
}

/**
 * zip buffer → { kind, title, kindLabel, sections:[{title, level, status, page, text, sensitive, truncated}], suspects, truncated }.
 * Text is masked (maskText) and capped (REPORT_LIMITS). Throws { code: 'parse_error' } when the zip is not a MAT report.
 */
export function parseMatReportZip(buf, { fileName = '' } = {}) {
  let files;
  try { files = readZip(buf, { maxEntryBytes: 16 * 1024 * 1024 }); } catch (e) { throw Object.assign(new Error(tr`zip ilegível: ${e.message}`), { code: 'parse_error' }); }
  if (!files.has('index.html') || !looksLikeMatReportNames([...files.keys()])) {
    throw Object.assign(new Error(tr('o zip não parece um relatório do Eclipse MAT (falta index.html e pages/)')), { code: 'parse_error' });
  }
  const index = files.get('index.html').toString('utf8');
  const title = htmlToText((/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(index) || /<title>([\s\S]*?)<\/title>/i.exec(index) || [null, ''])[1]);
  const known = KNOWN.find(([re]) => re.test(title) || re.test(fileName.replace(/_/g, ' ')));
  const sections = [];
  let total = 0;
  let truncated = false;
  const pages = pageOrder(files);
  if (pages.length > REPORT_LIMITS.pages) truncated = true;
  for (const page of pages.slice(0, REPORT_LIMITS.pages)) {
    for (const s of pageSections(files.get(page).toString('utf8'), page)) {
      if (sections.length >= REPORT_LIMITS.sections || total >= REPORT_LIMITS.totalChars) { truncated = true; break; }
      const sensitive = SENSITIVE.test(s.title);
      let text = maskReportText(s.text);
      const cut = text.length > REPORT_LIMITS.sectionChars;
      if (cut) text = text.slice(0, REPORT_LIMITS.sectionChars);
      total += text.length;
      sections.push({ title: maskText(s.title).slice(0, 300), level: s.level, status: s.status || null, page, text, sensitive, truncated: cut });
    }
  }
  // Leak Suspects: each "Problem Suspect N" heading with its description, for the summary and the overview.
  const suspects = sections.filter((s) => /^(Problem Suspect|Hint) \d+/i.test(s.title))
    .map((s) => ({ title: s.title, status: s.status, text: s.text.split('\n').slice(0, 6).join('\n').slice(0, 1200) }));
  return {
    kind: known ? known[1] : 'other', kindLabel: known ? known[2] : tr('Relatório do MAT'),
    title: maskText(title).slice(0, 200) || fileName, fileName, pages: pages.length, sections, suspects, truncated,
  };
}
