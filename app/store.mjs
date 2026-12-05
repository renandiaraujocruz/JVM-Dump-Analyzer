import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { tr, persistJSON } from '../i18n/server.mjs';

export const FORMAT_PREFIX = 'jvm-dump-analyzer/';

export class StoreError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function writeAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
  await fsp.writeFile(tmp, data);
  for (let i = 0; ; i++) {
    try { await fsp.rename(tmp, file); return; } catch (e) {
      if (i >= 8 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) {
        await fsp.rm(tmp, { force: true });
        throw e;
      }
      await sleep(15 * (i + 1));
    }
  }
}

export async function writeDoc(file, kind, body) {
  const doc = { format: FORMAT_PREFIX + kind, version: 1, ...body };
  await writeAtomic(file, persistJSON(doc)); // sempre em pt-BR: o arquivo não depende do idioma da requisição
  return doc;
}

/** Reads a versioned document. Missing → fallback (or null). Unknown format/version or corrupt → error, never overwritten. */
export async function readDoc(file, kind, fallback = null) {
  let raw;
  try { raw = await fsp.readFile(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw new StoreError('storage_error', tr`não foi possível ler ${path.basename(file)}: ${e.code}`);
  }
  let doc;
  try { doc = JSON.parse(raw); } catch {
    throw new StoreError('storage_corrupt', tr`${path.basename(file)} está corrompido; não foi alterado`);
  }
  if (!doc || doc.format !== FORMAT_PREFIX + kind) {
    throw new StoreError('storage_corrupt', tr`${path.basename(file)} não tem o formato esperado (${kind})`);
  }
  if (doc.version !== 1) {
    throw new StoreError('storage_version', tr`${path.basename(file)} tem versão ${doc.version}, não suportada`);
  }
  return doc;
}

/**
 * Cross-process mutual exclusion with a lock directory (mkdir is atomic on every OS).
 * A lock older than staleMs without heartbeat is considered abandoned and broken.
 */
export async function withLock(lockDir, fn, { staleMs = 30000, waitMs = 20000 } = {}) {
  const start = Date.now();
  await fsp.mkdir(path.dirname(lockDir), { recursive: true });
  for (;;) {
    try {
      await fsp.mkdir(lockDir);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        const st = await fsp.stat(lockDir);
        if (Date.now() - st.mtimeMs > staleMs) { await fsp.rm(lockDir, { recursive: true, force: true }); continue; }
      } catch { continue; }
      if (Date.now() - start > waitMs) throw new StoreError('busy', tr('recurso ocupado por outro processo; tente novamente'));
      await sleep(25 + Math.random() * 50);
    }
  }
  try { return await fn(); } finally { await fsp.rm(lockDir, { recursive: true, force: true }); }
}

export async function dirSize(dir) {
  let total = 0;
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(p);
    else if (e.isFile()) { try { total += (await fsp.stat(p)).size; } catch { /* vanished */ } }
  }
  return total;
}

export async function listFiles(dir, base = dir) {
  const out = [];
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...await listFiles(p, base));
    else { let size = 0; try { size = (await fsp.stat(p)).size; } catch { /* vanished */ } out.push({ rel: path.relative(base, p), size }); }
  }
  return out;
}

/** Partial identity hash: size + first/last 64 KiB. Used to revalidate originals before any destructive action. */
export async function partialHash(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const st = await fh.stat();
    const h = crypto.createHash('sha256');
    const n = Math.min(65536, st.size);
    const a = Buffer.alloc(n);
    await fh.read(a, 0, n, 0);
    h.update(a);
    if (st.size > n) {
      const b = Buffer.alloc(n);
      await fh.read(b, 0, n, Math.max(0, st.size - n));
      h.update(b);
    }
    h.update(String(st.size));
    return h.digest('hex').slice(0, 32);
  } finally { await fh.close(); }
}

export function existsSync(p) { try { fs.accessSync(p); return true; } catch { return false; } }
