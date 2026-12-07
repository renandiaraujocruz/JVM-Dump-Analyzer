// Eclipse MAT HTML reports (Leak Suspects, System Overview, Top Components, or any report zip MAT writes next to
// the dump). Used by the "mat-report" artifact type (a zip the user already has) and by the "completo" MAT mode,
// which asks MAT for the standard reports. The canvas shows the text of each section, masked; it does not query
// the objects behind it.
import { readZip } from './zip.mjs';
import { maskText } from '../app/mask.mjs';
import { tr } from '../i18n/server.mjs';

/** Bumped when the parsed form changes: stored reports are parsed again from their zips. */
export const MAT_REPORT_VERSION = 4;
export const REPORT_LIMITS = { pages: 120, sectionChars: 20000, totalChars: 600 * 1024, sections: 1500 };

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
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    // Pie charts: each slice's label ("Slice (a)  Problem Suspect 1: ... Retained Size: 169.7 MB") becomes a line.
    .replace(/<area\b[^>]*\balt="Slice \([a-z]+\)\s*([^"]*)"[^>]*>/gi, (m, alt) => `\n${alt}\n`)
    .replace(/<img\b[^>]*\balt="([^"]*)"[^>]*>/gi, (m, alt) => (/^(Pie chart|Status:)/.test(alt) ? ` ${alt} ` : ''))
    .replace(/<br[^>]*>|<(ul|ol)\b[^>]*>/gi, '\n')
    .replace(/<\/(tr|p|div|li|h[1-6]|table|thead|tbody)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCharCode(Number(e.slice(1))) : (ENT[e.toLowerCase()] ?? '')))
    // MAT's header and footer links.
    .replace(/Skip to main content|(?:Table Of Contents\s*)?Created by Eclipse Memory Analyzer/g, '')
    .split('\n').map((l) => l.replace(/[ \t]+/g, ' ').replace(/^[ |]+|[ |]+$/g, '').trim()).filter(Boolean)
    .join('\n');
}

/**
 * One MAT result table → { t: 'table', head, rows: [{ cells, total }], num: [bool per column] }. Cells keep their line
 * breaks (a JVM version spans lines); right-aligned cells mark numeric columns; "totals" rows are flagged.
 */
function parseHtmlTable(html) {
  const head = [];
  const rows = [];
  const num = [];
  for (const m of html.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...m[2].matchAll(/<t([dh])\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)];
    if (!cells.length) continue;
    const texts = cells.map((c) => htmlToText(c[3]));
    if (!rows.length && !head.length && cells.every((c) => c[1].toLowerCase() === 'h')) { head.push(...texts); continue; }
    cells.forEach((c, i) => { if (/align="?right/i.test(c[2])) num[i] = true; });
    rows.push({ cells: texts, total: /class="[^"]*totals/i.test(m[1]) });
  }
  return { t: 'table', head, rows, num: Array.from({ length: Math.max(head.length, ...rows.map((r) => r.cells.length)) }, (_, i) => !!num[i]) };
}

/** Splits one page into sections at each heading (h1–h5); each section holds text and table blocks. */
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
      cur = { level: Number(h[1]), title, status: st ? st[1].toLowerCase() : null, page, blocks: [] };
      out.push(cur);
      continue;
    }
    for (const piece of p.split(/(<table\b[\s\S]*?<\/table>)/i)) {
      const block = /^<table\b/i.test(piece) ? parseHtmlTable(piece) : { t: 'text', text: htmlToText(piece) };
      if (block.t === 'text' ? !block.text : !block.rows.length) continue;
      if (!cur) { cur = { level: 1, title: '', page, blocks: [] }; out.push(cur); }
      cur.blocks.push(block);
    }
  }
  return out.filter((s) => s.title || s.blocks.length);
}

const ROWS_PER_TABLE = 300;
const CELL_CHARS = 1000;
/** Masks and caps the blocks; returns { blocks, text, truncated } where text is the flat form (agent, search). */
function finishBlocks(blocks, budget) {
  const out = [];
  const lines = [];
  let used = 0;
  let truncated = false;
  for (const b of blocks) {
    if (used >= budget) { truncated = true; break; }
    if (b.t === 'text') {
      let text = maskReportText(b.text);
      if (used + text.length > budget) { text = text.slice(0, budget - used); truncated = true; }
      used += text.length;
      out.push({ t: 'text', text });
      lines.push(text);
      continue;
    }
    const rows = [];
    for (const r of b.rows) {
      if (rows.length >= ROWS_PER_TABLE || used >= budget) { truncated = true; break; }
      // A value whose key names a secret is hidden (system properties, command line arguments).
      const cells = r.cells.map((c, i) => (i > 0 && SECRET_KEY.test(r.cells[0]) ? '«oculto»' : maskText(c).slice(0, CELL_CHARS)));
      used += cells.reduce((n, c) => n + c.length + 3, 0);
      rows.push({ cells, ...(r.total ? { total: true } : {}) });
    }
    const head = b.head.map((c) => maskText(c).slice(0, 200));
    out.push({ t: 'table', head, rows, num: b.num, ...(rows.length < b.rows.length ? { more: b.rows.length - rows.length } : {}) });
    if (head.length) lines.push(head.join(' | '));
    for (const r of rows) lines.push(r.cells.map((c) => c.replace(/\n/g, ' ')).join(' | '));
  }
  return { blocks: out, text: lines.join('\n'), truncated };
}

/**
 * Page titles from toc.html. A sub-page opens with a generic heading ("Comment", "Details"): it takes the name of the
 * entry above it ("Duplicate Strings"), and the top-level entry (the component in Top Components) is prefixed.
 */
function pageTitles(files) {
  const toc = files.get('toc.html');
  const out = {};
  if (!toc) return out;
  const stack = [];
  let depth = 0;
  let topPage = '';
  for (const m of toc.toString('utf8').matchAll(/<ul\b[^>]*>|<\/ul>|<a href="([^"#]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)) {
    if (/^<ul/i.test(m[0])) { depth++; continue; }
    if (/^<\/ul/i.test(m[0])) { depth = Math.max(0, depth - 1); stack.length = Math.min(stack.length, depth); continue; }
    if (depth < 1) continue;
    const text = htmlToText(m[2]).replace(/\n/g, ' ');
    stack.length = depth - 1;
    stack[depth - 1] = text;
    const page = m[1];
    if (depth === 1) topPage = page;
    if (!page.startsWith('pages/') || out[page]) continue;
    const own = /^(Comment|Details|Overview|Coment[aá]rio|Detalhes)$/i.test(text) && depth > 1 ? stack[depth - 2] : text;
    out[page] = (depth > 1 && topPage.startsWith('pages/') && stack[0] && stack[0] !== own ? `${stack[0]} › ${own}` : own).slice(0, 300);
  }
  return out;
}

function pageOrder(files) {
  const toc = files.get('toc.html');
  const order = ['index.html'];
  if (toc) for (const m of toc.toString('utf8').matchAll(/href="(pages\/[^"#]+\.html)/g)) if (!order.includes(m[1])) order.push(m[1]);
  for (const n of files.keys()) if (/^pages\/.+\.html$/.test(n) && !order.includes(n)) order.push(n);
  return order.filter((n) => files.has(n));
}

/**
 * zip buffer → { kind, title, kindLabel, sections:[{title, level, status, page, text, blocks, sensitive, truncated}], suspects,
 * truncated }. blocks: [{ t: "text", text } | { t: "table", head, rows:[{cells, total}], num, more }]; text is the flat form.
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
  const titles = pageTitles(files);
  if (pages.length > REPORT_LIMITS.pages) truncated = true;
  for (const page of pages.slice(0, REPORT_LIMITS.pages)) {
    for (const s of pageSections(files.get(page).toString('utf8'), page)) {
      if (sections.length >= REPORT_LIMITS.sections || total >= REPORT_LIMITS.totalChars) { truncated = true; break; }
      // On a "Duplicate Strings" page the headings are the String values themselves.
      const sensitive = SENSITIVE.test(s.title) || SENSITIVE.test(titles[page] || '');
      const { blocks, text, truncated: cut } = finishBlocks(s.blocks, REPORT_LIMITS.sectionChars);
      total += text.length;
      sections.push({ title: maskText(s.title).slice(0, 300), level: s.level, status: s.status || null, page, text, blocks, sensitive, truncated: cut });
    }
  }
  // Leak Suspects: each "Problem Suspect N" heading with its description, for the summary and the overview.
  const suspects = sections.filter((s) => /^(Problem Suspect|Hint) \d+/i.test(s.title))
    .map((s) => ({ title: s.title, status: s.status, text: s.text.split('\n').slice(0, 6).join('\n').slice(0, 1200) }));
  return {
    v: MAT_REPORT_VERSION, kind: known ? known[1] : 'other', kindLabel: known ? known[2] : tr('Relatório do MAT'),
    title: maskText(title).slice(0, 200) || fileName, fileName, pages: pages.length, sections, suspects, truncated,
    pageTitles: Object.fromEntries(Object.entries(titles).map(([p, t]) => [p, maskText(t)])),
    ...(known && known[1] === 'top_components' ? { waste: wasteSummary(files, pages, titles) } : {}),
  };
}

const WASTE_ROWS = 15;
const bytesOf = (t) => { const n = Number(String(t || '').replace(/^[>=<\s]+/, '').replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const firstLine = (t) => (t || '').split('\n')[0];
const PCT = /\s*\((\d+(?:\.\d+)?)%\)\s*$/;

/** Whether MAT's comment for one analysis reports something (it says "No ..." when it found nothing worth a look). */
// Below this, a MAT alert is noise next to a heap of hundreds of MB ("2 maps retain 9,048 bytes").
const WASTE_MIN_BYTES = 1024 * 1024;
const UNIT = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 };
function wasteVerdict(analysis, text) {
  if (!text || /^(No |Component does not)/i.test(text)) return false;
  // Weak/soft references: only when they keep memory alive; finalizers: only when they are many.
  if (/Weak|Soft/i.test(analysis)) {
    const m = /totalling ([\d.,]+) ?([KMG]?B) are retained/i.exec(text);
    return !!m && Number(m[1].replace(/,/g, '')) * (UNIT[m[2].toUpperCase()] || 1) >= WASTE_MIN_BYTES;
  }
  if (/Finalizer/i.test(analysis)) { const m = /A total of ([\d,]+) objects/i.exec(text); return !!m && Number(m[1].replace(/,/g, '')) >= 10000; }
  const SIZE = /(?:retain (?:>= )?|Total size is )([\d,]+) bytes/gi;
  const kept = [...text.matchAll(SIZE)].reduce((n, m) => n + Number(m[1].replace(/,/g, '')), 0);
  return !new RegExp(SIZE.source, 'i').test(text) || kept >= WASTE_MIN_BYTES;
}

/**
 * Top Components → what only MAT says: per component (class loader) its size, the memory-waste analyses where MAT
 * found something, and the idle space it measured in collections and arrays (fill ratios). Reads every page, so a
 * report cut by REPORT_LIMITS still gets a complete summary. Texts are masked; String values never enter.
 */
function wasteSummary(files, pages, titles) {
  const components = [];
  const findings = [];
  const idle = [];
  for (const page of pages) {
    const t = titles[page];
    if (!t || page === 'index.html') continue;
    const at = t.lastIndexOf(' › ');
    const secs = pageSections(files.get(page).toString('utf8'), page);
    if (at < 0) {
      const head = secs.find((x) => x.title === t) || secs[0];
      const info = head && head.blocks.find((b) => b.t === 'text');
      const m = info && /Size: ([\d.,]+ ?[KMG]?B)\s+Classes: ([\d.,]+[km]?)\s+Objects: ([\d.,]+[km]?)/i.exec(info.text.replace(/\n/g, ' '));
      const pct = PCT.exec(t);
      components.push({ name: maskText(t.replace(PCT, '')).slice(0, 200), pct: pct ? Number(pct[1]) : null, size: m ? m[1] : null, classes: m ? m[2] : null, objects: m ? m[3] : null, page });
      continue;
    }
    const component = maskText(t.slice(0, at).replace(PCT, '')).slice(0, 200);
    const analysis = t.slice(at + 3);
    const comment = secs.find((x) => /^(Comment|Coment[aá]rio)$/i.test(x.title));
    const text = comment ? comment.blocks.filter((b) => b.t === 'text').map((b) => b.text).join('\n') : '';
    const sensitive = SENSITIVE.test(analysis);
    if (wasteVerdict(analysis, text)) {
      // A Duplicate Strings comment quotes the values after "Top elements include": only the counts before it.
      const said = sensitive ? firstLine(text).split(/Top elements/i)[0].trim() : text;
      findings.push({ component, analysis, text: maskText(said).slice(0, 600), sensitive, page });
    }
    if (/Fill Ratio/i.test(analysis)) {
      for (const x of secs) {
        for (const b of x.blocks) {
          if (b.t !== 'table') continue;
          const iw = b.head.findIndex((c) => /Wasted Heap/i.test(c));
          const io = b.head.findIndex((c) => /Objects/i.test(c));
          const tot = b.rows.find((r) => r.total);
          if (iw < 0 || !tot) continue;
          const wasted = bytesOf(tot.cells[iw]);
          if (wasted) idle.push({ component, analysis, cls: maskText(x.title).slice(0, 200), objects: io >= 0 ? bytesOf(tot.cells[io]) : null, wastedBytes: wasted, page });
        }
      }
    }
  }
  idle.sort((a, b) => b.wastedBytes - a.wastedBytes);
  return { components, findings, idle: idle.slice(0, WASTE_ROWS), idleTotal: idle.length };
}
