import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tr } from '../i18n/server.mjs';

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
 * Validates a path supplied by the user or the agent against the allowed roots configured by the human.
 * Absolute; no device namespaces, UNC or alternate data streams; the real path (links and junctions
 * resolved) must be a regular file inside the real path of one of the allowed roots.
 */
export function checkArtifactPath(p, allowedRoots) {
  const fail = (reason) => { const e = new Error(reason); e.code = 'path_rejected'; throw e; };
  if (typeof p !== 'string' || !p.length || p.length > 4096) fail(tr('caminho ausente ou longo demais'));
  if (p.includes('\0')) fail(tr('caminho com caractere nulo'));
  if (!path.isAbsolute(p)) fail(tr('o caminho precisa ser absoluto'));
  if (/^[\\/]{2}[.?][\\/]/.test(p)) fail(tr('namespaces de dispositivo não são aceitos'));
  if (process.platform === 'win32' && p.slice(2).includes(':')) fail(tr('fluxos alternativos (ADS) não são aceitos'));
  if (process.platform === 'win32' && /^[\\/]{2}/.test(p)) fail(tr('caminhos UNC não são aceitos'));
  if (!Array.isArray(allowedRoots) || !allowedRoots.length) {
    fail(tr('nenhuma pasta permitida configurada: adicione uma em Configurações, no canvas'));
  }
  let real;
  try { real = fs.realpathSync.native(p); } catch { fail(tr('arquivo não encontrado')); }
  const st = fs.statSync(real);
  if (!st.isFile()) fail(tr('não é um arquivo regular'));
  const ok = allowedRoots.some((r) => {
    try { return inside(norm(real), norm(fs.realpathSync.native(r))); } catch { return false; }
  });
  if (!ok) fail(tr('o arquivo está fora das pastas permitidas'));
  return { real, size: st.size, mtimeMs: st.mtimeMs };
}

export function checkRoot(p) {
  const fail = (reason) => { const e = new Error(reason); e.code = 'path_rejected'; throw e; };
  if (typeof p !== 'string' || !path.isAbsolute(p)) fail(tr('a pasta precisa ser um caminho absoluto'));
  let real;
  try { real = fs.realpathSync.native(p); } catch { fail(tr('pasta não encontrada')); }
  if (!fs.statSync(real).isDirectory()) fail(tr('não é uma pasta'));
  if (path.parse(real).root === real) fail(tr('a raiz do disco inteira não pode ser permitida'));
  return real;
}

export function safeJoin(base, ...parts) {
  const out = path.resolve(base, ...parts);
  if (!inside(out, path.resolve(base))) throw Object.assign(new Error(tr('caminho fora da base')), { code: 'invalid_input' });
  return out;
}
