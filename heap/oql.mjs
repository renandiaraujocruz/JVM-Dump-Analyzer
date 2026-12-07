// OQL (Eclipse MAT Object Query Language) over a heap dump already deepened: the query runs as a queued job over the
// indexes kept in work/ (no re-parse). The page sees every cell masked; the agent sees only numbers, addresses and
// class names the heap itself lists (anything else, such as String contents or names, becomes «texto omitido»).
import { parseCsv } from './mat-csv.mjs';
import { maskText } from '../app/mask.mjs';
import { tr } from '../i18n/server.mjs';

export const OQL_LIMITS = { chars: 4000, rows: 5000, cellChars: 2000 };

// Examples shown in the page and in the help (the same set, so the help never cites a query the page lacks).
export const OQL_EXAMPLES = [
  {
    id: 'timers',
    title: tr('Timers vivos e quem os referencia'),
    query: 'SELECT classof(r).@name AS referenciador, toHex(r.@objectAddress) AS endereco FROM OBJECTS ( SELECT OBJECTS inbounds(t) FROM java.util.Timer t ) r',
    why: tr('Muitas threads "Timer-N" no thread dump: mostra que classe guarda cada java.util.Timer (por exemplo, um driver JDBC que cria um timer por conexão).'),
  },
  {
    id: 'timer-threads',
    title: tr('Threads de Timer e seus class loaders'),
    query: 'SELECT toHex(t.@objectAddress) AS endereco, t.@retainedHeapSize AS retido, t.contextClassLoader.@displayName AS classloader FROM java.util.TimerThread t',
    why: tr('Agrupa as TimerThread por class loader: um loader de aplicação já desimplantado aqui indica vazamento de class loader.'),
  },
  {
    id: 'big-collections',
    title: tr('HashMaps com mais de 10 mil entradas'),
    query: 'SELECT toHex(m.@objectAddress) AS endereco, m.size AS entradas, m.@retainedHeapSize AS retido FROM java.util.HashMap m WHERE m.size > 10000',
    why: tr('Caches sem limite aparecem como mapas enormes; o endereço leva ao objeto nos dominadores.'),
  },
  {
    id: 'big-arrays',
    title: tr('Arrays de bytes acima de 1 MiB'),
    query: 'SELECT toHex(a.@objectAddress) AS endereco, a.@length AS tamanho, a.@retainedHeapSize AS retido FROM byte[] a WHERE a.@length > 1048576',
    why: tr('Buffers grandes (uploads, respostas, relatórios em memória).'),
  },
  {
    id: 'classloaders',
    title: tr('Class loaders que retêm mais de 10 MiB'),
    query: 'SELECT toHex(l.@objectAddress) AS endereco, classof(l).@name AS tipo, l.@retainedHeapSize AS retido FROM INSTANCEOF java.lang.ClassLoader l WHERE l.@retainedHeapSize > 10485760',
    why: tr('Muitos loaders da mesma aplicação retendo memória sugerem redeploys sem liberar o anterior.'),
  },
];

/** Returns the cleaned query or throws { code: 'invalid_input' }. Only SELECT; one statement; bounded size. */
export function validateOql(q) {
  if (typeof q !== 'string') throw Object.assign(new Error(tr('consulta OQL obrigatória')), { code: 'invalid_input' });
  // eslint-disable-next-line no-control-regex
  const s = q.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) throw Object.assign(new Error(tr('consulta OQL obrigatória')), { code: 'invalid_input' });
  if (s.length > OQL_LIMITS.chars) throw Object.assign(new Error(tr`consulta acima de ${OQL_LIMITS.chars} caracteres`), { code: 'invalid_input' });
  if (!/^select\b/i.test(s)) throw Object.assign(new Error(tr('a consulta OQL deve começar com SELECT')), { code: 'invalid_input' });
  if (/;\s*\S/.test(s)) throw Object.assign(new Error(tr('uma consulta por vez (sem ";")')), { code: 'invalid_input' });
  return s.replace(/;\s*$/, '').trim();
}

/** Notes about constructs MAT's batch mode does not turn into a table. */
export function oqlHints(q) {
  const hints = [];
  if (/\b(count|sum|avg|min|max)\s*\(/i.test(q)) hints.push(tr('Funções de agregação (COUNT, SUM…) não geram tabela no modo em lote do MAT: liste as linhas e veja o total abaixo da tabela.'));
  if (/^select\s+\*/i.test(q)) hints.push(tr('SELECT * devolve só a lista de objetos; projete colunas (por exemplo toHex(x.@objectAddress), x.@retainedHeapSize) para obter uma tabela.'));
  if (/'[^']*'/.test(q)) hints.push(tr('Literais entre aspas simples não casam no OQL do MAT; use aspas duplas.'));
  return hints;
}

/** CSV written by MAT → { columns, rows, total, truncated }, every cell masked and capped. */
export function parseOqlCsv(text) {
  const all = parseCsv(text).filter((r) => r.some((c) => c !== ''));
  if (!all.length) return { columns: [], rows: [], total: 0, truncated: false };
  // MAT ends every CSV line with a comma: drop trailing columns without a header and without values.
  let width = all[0].length;
  while (width > 1 && all[0][width - 1] === '' && all.every((r) => (r[width - 1] ?? '') === '')) width--;
  const columns = all[0].slice(0, width).map((c) => maskText(String(c)).slice(0, 200));
  const body = all.slice(1);
  const rows = body.slice(0, OQL_LIMITS.rows).map((r) => r.slice(0, width).map((c) => maskText(String(c)).slice(0, OQL_LIMITS.cellChars)));
  return { columns, rows, total: body.length, truncated: body.length > OQL_LIMITS.rows };
}

const NUM = /^-?\d[\d,.]*\s*(?:[KMG]?i?B)?$/;
const ADDR = /^0x[0-9a-f]+$/i;
const QUALIFIED = /^(?:[a-zA-Z_$][\w$]*\.)+[a-zA-Z_$][\w$]*(?:\[\])*$/;
const pkgOf = (c) => c.replace(/(\[\])+$/, '').slice(0, Math.max(0, c.replace(/(\[\])+$/, '').lastIndexOf('.')));

/** Class names the heap lists, plus their packages (a class outside the histogram's top rows still has a known package). */
export function knownClassSet(names) {
  const set = new Set(['java.lang.Class']);
  const pkgs = new Set();
  for (const n of names) if (n) { set.add(n); const p = pkgOf(n); if (p) pkgs.add(p); }
  set.packages = pkgs;
  return set;
}

function isKnownClass(s, known) {
  if (known.has(s)) return true;
  return !!(known.packages && QUALIFIED.test(s) && known.packages.has(pkgOf(s)));
}

/** Agent projection: numbers, addresses and class names of the heap (or of a package it has) pass; other cells are omitted. */
export function oqlCellForAgent(v, knownClasses) {
  const s = String(v ?? '').trim();
  if (!s || NUM.test(s) || ADDR.test(s)) return s;
  if (isKnownClass(s, knownClasses)) return s;
  const m = /^(.+?) @ (0x[0-9a-f]+)$/i.exec(s);
  if (m && isKnownClass(m[1], knownClasses)) return s;
  return '«texto omitido»';
}
