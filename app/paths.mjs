import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tr, trJoin } from '../i18n/server.mjs';
import { runtime, toLocal, toHost } from './runtime.mjs';
import { detectBuffer } from '../analysis/detect.mjs';

export const CANVAS_ID = 'jvm-dump-analyzer';

export function copilotHome(env = process.env) {
  const h = env.COPILOT_HOME;
  return h && h.length ? h : path.join(os.homedir(), '.copilot');
}

export function defaultDataDir(env = process.env) {
  return env.JDA_DATA_DIR && env.JDA_DATA_DIR.length
    ? env.JDA_DATA_DIR
    : path.join(copilotHome(env), 'extension-data', CANVAS_ID);
}

const ID_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
export function isId(v) { return typeof v === 'string' && ID_RE.test(v); }
export function assertId(v, what = 'id') {
  if (!isId(v)) throw Object.assign(new Error(tr`${what} inválido`), { code: 'invalid_input' });
  return v;
}

export function newId(prefix) {
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${t}-${r}`;
}

export function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function norm(p) { return process.platform === 'win32' ? p.toLowerCase() : p; }

/**
 * Paths pasted by people often come wrapped in quotes (Windows Explorer "Copy as path") or with stray spaces.
 * Those are removed; anything else is kept as typed.
 */
export function cleanUserPath(p) {
  if (typeof p !== 'string') return p;
  let s = p.trim();
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) s = s.slice(1, -1).trim();
  return s;
}

/** What the user typed → the path the server opens: quotes removed, paths of the user's computer translated. */
export function userPathToLocal(p) {
  return toLocal(cleanUserPath(p));
}

const WIN_PATH = /^[A-Za-z]:[\\/]/;
const sharesText = () => trJoin(runtime().mappings.map((m) => m.host), ', ');

// A path from another operating system is "relative" here. The useful explanation is where the server runs and,
// in a container, which folders of the user's computer it can see.
function absoluteReason(p, what) {
  const rt = runtime();
  if (process.platform !== 'win32' && WIN_PATH.test(p)) {
    if (rt.container && rt.mappings.length) {
      return tr`o canvas roda num contêiner e só enxerga estas pastas do seu computador: ${sharesText()}. "${p}" não está dentro delas; use Enviar arquivos ou peça ao agente para reiniciar o canvas compartilhando essa pasta`;
    }
    if (rt.container) {
      return tr`o canvas roda num contêiner que não enxerga as pastas do seu computador; use Enviar arquivos ou peça ao agente para reiniciar o canvas compartilhando a pasta "${p}"`;
    }
    return tr`o servidor do canvas roda em ${process.platform === 'darwin' ? 'macOS' : 'Linux'}, onde caminhos do Windows como "${p}" não existem; informe ${what} com um caminho deste sistema (começando com /)`;
  }
  if (process.platform === 'win32' && /^\/(?!\/)/.test(p)) {
    return tr`o servidor do canvas roda no Windows, onde caminhos como "${p}" não existem; informe ${what} com um caminho como C:\\dumps`;
  }
  return tr`informe ${what} com o caminho completo (absoluto), por exemplo ${process.platform === 'win32' ? 'C:\\dumps' : '/var/dumps'}`;
}

// "not found" with a hint: what the nearest existing folder contains (the most common mistake is a missing
// subfolder, e.g. examples/jstack-1.txt instead of examples/01-deadlock (Spring Boot)/jstack-1.txt).
function notFoundReason(local, what) {
  let dir = path.dirname(local);
  for (let i = 0; i < 8 && dir && !fs.existsSync(dir); i++) { const up = path.dirname(dir); if (up === dir) break; dir = up; }
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => !n.startsWith('.')).slice(0, 6); } catch { /* ignore */ }
  const shown = toHost(local);
  if (!names.length) return tr`${what} não foi encontrado: ${shown}`;
  return tr`${what} não foi encontrado: ${shown}. A pasta ${toHost(dir)} contém: ${trJoin(names, ', ')}${names.length === 6 ? '…' : ''}`;
}

/**
 * Validates a path supplied by the user or the agent against the allowed roots configured by the human.
 * Absolute; no device namespaces, UNC or alternate data streams; the real path (links and junctions
 * resolved) must be a regular file inside the real path of one of the allowed roots.
 */
export function checkArtifactPath(p, allowedRoots) {
  const fail = (reason) => { const e = new Error(reason); e.code = 'path_rejected'; throw e; };
  p = userPathToLocal(p);
  if (typeof p !== 'string' || !p.length || p.length > 4096) fail(tr('caminho ausente ou longo demais'));
  if (p.includes('\0')) fail(tr('caminho com caractere nulo'));
  if (!path.isAbsolute(p)) fail(absoluteReason(p, tr('o arquivo')));
  if (/^[\\/]{2}[.?][\\/]/.test(p)) fail(tr('namespaces de dispositivo não são aceitos'));
  if (process.platform === 'win32' && p.slice(2).includes(':')) fail(tr('fluxos alternativos (ADS) não são aceitos'));
  if (process.platform === 'win32' && /^[\\/]{2}/.test(p)) fail(tr('caminhos UNC não são aceitos'));
  if (!Array.isArray(allowedRoots) || !allowedRoots.length) {
    fail(tr('nenhuma pasta permitida configurada: adicione uma em Configurações, no canvas'));
  }
  let real;
  try { real = fs.realpathSync.native(p); } catch { fail(notFoundReason(p, tr('o arquivo'))); }
  const st = fs.statSync(real);
  if (!st.isFile()) fail(tr`não é um arquivo regular: ${toHost(real)}`);
  const ok = allowedRoots.some((r) => {
    try { return inside(norm(real), norm(fs.realpathSync.native(toLocal(r)))); } catch { return false; }
  });
  if (!ok) fail(tr`o arquivo está fora das pastas permitidas: ${toHost(real)}`);
  return { real, size: st.size, mtimeMs: st.mtimeMs };
}

export function checkRoot(p) {
  const fail = (reason) => { const e = new Error(reason); e.code = 'path_rejected'; throw e; };
  p = userPathToLocal(p);
  if (typeof p !== 'string' || !p.length) fail(tr('informe o caminho da pasta'));
  if (!path.isAbsolute(p)) fail(absoluteReason(p, tr('a pasta')));
  let real;
  try { real = fs.realpathSync.native(p); } catch { fail(notFoundReason(p, tr('a pasta'))); }
  if (!fs.statSync(real).isDirectory()) fail(tr`não é uma pasta: ${toHost(real)}`);
  if (path.parse(real).root === real) fail(tr('a raiz do disco inteira não pode ser permitida'));
  return real;
}

/**
 * Lists one folder inside an allowed root, for the file browser in Artifacts (UI only; the agent never browses).
 * Without `dir`, returns the allowed roots. Paths are returned as the server sees them (`path`) and as the user
 * knows them on their computer (`display`).
 */
export function listFolder(dir, allowedRoots, { max = 1000 } = {}) {
  const fail = (reason) => { const e = new Error(reason); e.code = 'path_rejected'; throw e; };
  const roots = (allowedRoots || []).map((r) => {
    let real = null;
    try { real = fs.realpathSync.native(toLocal(r)); } catch { /* missing */ }
    return { path: toLocal(r), display: toHost(toLocal(r)), real, exists: !!real && fs.existsSync(real) };
  });
  if (!dir) return { roots: roots.map(({ path: p, display, exists }) => ({ path: p, display, exists })) };
  let real;
  try { real = fs.realpathSync.native(userPathToLocal(dir)); } catch { fail(notFoundReason(userPathToLocal(dir), tr('a pasta'))); }
  const root = roots.filter((r) => r.real && inside(norm(real), norm(r.real))).sort((a, b) => b.real.length - a.real.length)[0];
  if (!root) fail(tr`a pasta está fora das pastas permitidas: ${toHost(real)}`);
  if (!fs.statSync(real).isDirectory()) fail(tr`não é uma pasta: ${toHost(real)}`);
  const entries = [];
  let truncated = false;
  for (const d of fs.readdirSync(real, { withFileTypes: true })) {
    if (d.name.startsWith('.')) continue;
    if (entries.length >= max) { truncated = true; break; }
    const full = path.join(real, d.name);
    let st;
    try { st = fs.statSync(full); } catch { continue; }
    if (!st.isDirectory() && !st.isFile()) continue;
    // Links that lead outside the allowed root are not offered.
    try { if (!inside(norm(fs.realpathSync.native(full)), norm(root.real))) continue; } catch { continue; }
    entries.push({ name: d.name, path: full, dir: st.isDirectory(), size: st.isFile() ? st.size : null, mtimeMs: st.mtimeMs });
  }
  // Same content detection used when attaching (first 64 KiB), so the browser can say what each file is and
  // offer only what the canvas can read. Skipped in very large folders to keep listing fast.
  const fileEntries = entries.filter((e) => !e.dir);
  if (fileEntries.length <= 300) {
    const buf = Buffer.alloc(65536);
    for (const e of fileEntries) {
      let fd;
      try {
        fd = fs.openSync(e.path, 'r');
        const n = fs.readSync(fd, buf, 0, buf.length, 0);
        const det = detectBuffer(buf.subarray(0, n));
        if (typeof det === 'string') e.type = det; else e.unsupported = det.unsupported;
      } catch { /* unreadable: leave without type */ } finally { if (fd !== undefined) fs.closeSync(fd); }
    }
  }
  entries.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true })));
  const crumbs = [];
  for (let d = real; ; d = path.dirname(d)) {
    crumbs.unshift({ name: d === root.real ? toHost(root.path) : path.basename(d), path: d });
    if (d === root.real || path.dirname(d) === d) break;
  }
  return { dir: real, display: toHost(real), root: { path: root.path, display: root.display }, crumbs, entries, truncated };
}
export function safeJoin(base, ...parts) {
  const out = path.resolve(base, ...parts);
  if (!inside(out, path.resolve(base))) throw Object.assign(new Error(tr('caminho fora da base')), { code: 'invalid_input' });
  return out;
}
