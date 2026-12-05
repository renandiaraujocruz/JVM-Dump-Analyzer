// i18n do servidor. O modelo de um caso é calculado uma vez e fica em cache, mas cada requisição pode vir num
// idioma diferente. Por isso os textos do servidor são mensagens "preguiçosas" (Msg): guardam a chave e os
// valores e só viram texto quando são serializadas, no idioma da requisição em curso (AsyncLocalStorage).
//
//   import { tr, withLocale } from '../i18n/server.mjs';
//   claim: tr`${n} thread(s) esperam o monitor ${cls}.`
//
// Msg estende String: operações de texto (includes, match, slice…) enxergam o português, então lógica e testes
// que inspecionam o texto continuam funcionando. Já toString/valueOf/toJSON devolvem o idioma da requisição,
// e é isso que vai para JSON.stringify, para `${msg}` e para mensagens de erro.
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import { SOURCE_LOCALE, LOCALES, keyOf, format, normalizeLocale, pickLocale } from './core.mjs';

export { SOURCE_LOCALE, LOCALES, normalizeLocale, pickLocale };

const catalogs = { [SOURCE_LOCALE]: {} };
for (const loc of LOCALES) {
  if (loc === SOURCE_LOCALE) continue;
  try { catalogs[loc] = JSON.parse(readFileSync(new URL(`./${loc}.json`, import.meta.url), 'utf8')); } catch { catalogs[loc] = {}; }
}

const store = new AsyncLocalStorage();
let defaultLocale = SOURCE_LOCALE;

export function setDefaultLocale(loc) { defaultLocale = normalizeLocale(loc) || SOURCE_LOCALE; }
export function currentLocale() { return store.getStore() || defaultLocale; }
export function withLocale(loc, fn) { return store.run(normalizeLocale(loc) || defaultLocale, fn); }

function lookup(loc, key) {
  const c = catalogs[loc];
  return c && Object.prototype.hasOwnProperty.call(c, key) ? c[key] : key;
}
function renderIn(loc, key, params) {
  return format(lookup(loc, key), params.map((p) => (p instanceof Msg ? p.in(loc) : p)));
}

export class Msg extends String {
  constructor(key, params = []) {
    super(renderIn(SOURCE_LOCALE, key, params));
    Object.defineProperty(this, 'key', { value: key });
    Object.defineProperty(this, 'params', { value: params });
  }
  in(loc) { return renderIn(normalizeLocale(loc) || SOURCE_LOCALE, this.key, this.params); }
  toString() { return this.in(currentLocale()); }
  valueOf() { return this.toString(); }
  toJSON() { return this.toString(); }
  // Aplica `fn` aos valores de texto (ex.: mascaramento), mantendo a mensagem traduzível.
  mapText(fn) { return new Msg(this.key, this.params.map((p) => (p instanceof Msg ? p.mapText(fn) : typeof p === 'string' ? fn(p) : p))); }
}

// tr`Texto com ${valor}` ou tr('Texto com {0}', [valor]) → Msg.
export function tr(first, ...rest) {
  if (Array.isArray(first) && Object.prototype.hasOwnProperty.call(first, 'raw')) return new Msg(keyOf(first), rest);
  return new Msg(String(first), Array.isArray(rest[0]) ? rest[0] : rest);
}

// Junta partes (Msg ou texto) com um separador, mantendo cada parte traduzível.
export function trJoin(parts, sep) {
  const list = parts.filter((p) => p != null && p !== '');
  if (!list.length) return '';
  return new Msg(list.map((_, i) => `{${i}}`).join(sep), list);
}

// Texto no idioma atual, para quem precisa de string primitiva (ex.: Markdown exportado).
export function str(v) { return v instanceof Msg ? v.toString() : v; }

// Texto de origem (português), para comparar mensagens entre si independentemente do idioma da requisição.
export function src(v) { return v instanceof Msg ? v.in(SOURCE_LOCALE) : v; }

// Textos fixos lidos de disco (resultados de análise gravados antes, ou por outra versão) voltam a ser
// traduzíveis quando coincidem exatamente com uma chave conhecida do catálogo.
export function revive(v) {
  if (typeof v !== 'string') return v;
  for (const loc of LOCALES) if (loc !== SOURCE_LOCALE && Object.prototype.hasOwnProperty.call(catalogs[loc], v)) return new Msg(v, []);
  return v;
}

// Aplica `revive` aos textos de um resultado lido de disco. Só considera frases (com espaço), para não
// confundir nomes curtos de dados com chaves do catálogo; não desce em listas de frames/linhas grandes.
const REVIVE_KEYS = new Set(['text', 'label', 'reason', 'message', 'title', 'stateDetail', 'phase', 'advisory', 'note']); // nunca 'status': é valor comparado
export function reviveDeep(v, depth = 0) {
  if (depth > 6 || v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) {
    // listas de texto longas (frames, linhas do dump) ficam como estão; listas de objetos (dominadores, elos) são percorridas
    if (v.length > 200 && typeof v[0] !== 'object') return v;
    for (let i = 0; i < v.length; i++) v[i] = typeof v[i] === 'string' && v[i].includes(' ') ? revive(v[i]) : reviveDeep(v[i], depth + 1);
    return v;
  }
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === 'string') { if (REVIVE_KEYS.has(k) && x.includes(' ')) v[k] = revive(x); }
    else if (k === 'limits' || k === 'warnings' || typeof x === 'object') v[k] = reviveDeep(x, depth + 1);
  }
  return v;
}

// JSON para gravar em disco: sempre no idioma de origem, para que arquivos de dados não dependam do idioma
// de quem disparou a gravação.
export function persistJSON(value, ...rest) { return store.run(SOURCE_LOCALE, () => JSON.stringify(value, ...rest)); }

// "A", "A e B", "A, B e C" — a conjunção é traduzida na hora de exibir ("A, B and C").
export function trAnd(items) {
  const list = items.filter((x) => x != null && x !== '');
  if (list.length < 2) return list[0] ?? '';
  return new Msg('{0} e {1}', [trJoin(list.slice(0, -1), ', '), list[list.length - 1]]);
}
