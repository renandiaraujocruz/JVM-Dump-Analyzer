// Where the canvas server runs and which folders of the user's computer it can see.
//
// The canvas can run natively (Windows, macOS, Linux) or inside a container. In a container, only the folders
// shared when it was started exist, under other paths (e.g. C:\Users\ana\dumps is /dumps inside the container).
// Whoever starts the container (a script or the agent) declares those shares in JDA_PATH_MAP, so the user can
// always type and see the paths of their own computer:
//
//   JDA_PATH_MAP="C:\Users\ana\dumps=/dumps;C:\Users\ana\project=/w"
//
// Each entry is "<path on the user's computer>=<path where the server sees it>", separated by ";" or newlines.
import fs from 'node:fs';
import path from 'node:path';

const WIN = /^[A-Za-z]:[\\/]/;

function inContainer(env) {
  if (env.JDA_RUNTIME === 'container') return true;
  if (env.JDA_RUNTIME === 'native') return false;
  if (process.platform === 'win32') return false;
  try { if (fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv')) return true; } catch { /* ignore */ }
  try { return /docker|containerd|kubepods|libpod/.test(fs.readFileSync('/proc/1/cgroup', 'utf8')); } catch { return false; }
}

export function parsePathMap(text) {
  const out = [];
  for (const raw of String(text || '').split(/[;\n]/)) {
    const s = raw.trim();
    const i = s.lastIndexOf('=');
    if (i <= 0 || i === s.length - 1) continue;
    const host = s.slice(0, i).trim().replace(/[\\/]+$/, '');
    const local = s.slice(i + 1).trim().replace(/\/+$/, '') || '/';
    if (host && local.startsWith('/')) out.push({ host, local, hostWindows: WIN.test(host) });
  }
  return out;
}

let cached = null;
export function runtime(env = process.env) {
  if (cached && env === process.env) return cached;
  const mappings = parsePathMap(env.JDA_PATH_MAP);
  const r = {
    os: process.platform,
    container: inContainer(env),
    // Operating system of the user's computer, when it differs from the server's (inferred from the shares).
    hostOs: mappings.length ? (mappings.some((m) => m.hostWindows) ? 'win32' : null) : null,
    mappings,
  };
  if (env === process.env) cached = r;
  return r;
}
export function resetRuntimeCache() { cached = null; }

const cmpHost = (m, s) => (m.hostWindows ? s.replace(/\//g, '\\').toLowerCase() : s);

/** A path typed by the user (from their computer) → the path where the server can open it. */
export function toLocal(p, rt = runtime()) {
  if (typeof p !== 'string') return p;
  for (const m of rt.mappings) {
    const a = cmpHost(m, p);
    const b = cmpHost(m, m.host);
    const sep = m.hostWindows ? '\\' : '/';
    if (a === b || a.startsWith(b + sep)) {
      const rest = p.slice(m.host.length).replace(/^[\\/]+/, '').split(/[\\/]+/).filter(Boolean);
      return rest.length ? path.posix.join(m.local, ...rest) : m.local;
    }
  }
  return p;
}

/** A path on the server → how the user knows it on their computer (unchanged when it is not shared). */
export function toHost(p, rt = runtime()) {
  if (typeof p !== 'string') return p;
  let best = null;
  for (const m of rt.mappings) {
    if (p === m.local || p.startsWith(m.local === '/' ? '/' : m.local + '/')) {
      if (!best || m.local.length > best.local.length) best = m;
    }
  }
  if (!best) return p;
  const rest = p.slice(best.local.length).split('/').filter(Boolean);
  const sep = best.hostWindows ? '\\' : '/';
  return rest.length ? best.host + sep + rest.join(sep) : best.host;
}

/**
 * A server path → the path the Docker engine must use to mount it (deep analysis starts sibling containers).
 * Natively that is the path itself. In a container talking to the host's Docker through its socket, it is the
 * path on the host: the shares of JDA_PATH_MAP plus the data folder (JDA_DATA_HOST = host path of JDA_DATA_DIR).
 * Returns null when the folder was not shared from the host.
 */
export function engineHostPath(p, env = process.env, rt = runtime(env)) {
  if (!rt.container) return p;
  const extra = env.JDA_DATA_HOST && env.JDA_DATA_DIR ? parsePathMap(`${env.JDA_DATA_HOST}=${env.JDA_DATA_DIR}`) : [];
  const all = { ...rt, mappings: [...rt.mappings, ...extra] };
  const h = toHost(p, all);
  return h === p && !all.mappings.some((m) => p === m.local || p.startsWith(m.local + '/')) ? null : h;
}

/** True when a stored path belongs to another kind of system (a Windows path on Linux or the reverse). */
export function isForeignPath(p, rt = runtime()) {
  if (typeof p !== 'string') return false;
  const local = toLocal(p, rt);
  return rt.os === 'win32' ? local.startsWith('/') : WIN.test(local) || /^\\\\/.test(local);
}

/** What the UI shows in "Where the canvas runs". */
export function describeRuntime(rt = runtime()) {
  return { os: rt.os, container: rt.container, hostOs: rt.hostOs, shares: rt.mappings.map((m) => ({ host: m.host, local: m.local })) };
}
