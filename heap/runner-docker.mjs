// Docker runner: one throwaway container per job, original mounted read-only, no network, outputs only in the
// case's private work dir. Arguments are passed as an array (no shell on the host).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { tr } from '../i18n/server.mjs';
import { runtime, engineHostPath } from '../app/runtime.mjs';

const CONTEXT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'docker');
const CONTEXT_FILES = ['Dockerfile', 'run-mat.sh', 'run-phd.sh', 'run-oql.sh', 'jda.xml', 'phd.cmds'];

export function run(cmd, args, { timeoutMs = 60000, onLine, signal } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const t = timeoutMs ? setTimeout(() => { try { p.kill(); } catch { /* ignore */ } }, timeoutMs) : null;
    const onAbort = () => { try { p.kill(); } catch { /* ignore */ } };
    signal?.addEventListener('abort', onAbort, { once: true });
    const feed = (chunk) => {
      out += chunk;
      if (onLine) for (const l of chunk.split(/\r?\n/)) if (l.trim()) onLine(l);
      if (out.length > 1e6) out = out.slice(-5e5);
    };
    p.stdout.setEncoding('utf8').on('data', feed);
    p.stderr.setEncoding('utf8').on('data', (c) => { err += c; if (err.length > 1e6) err = err.slice(-5e5); });
    const fin = (code) => { if (done) return; done = true; if (t) clearTimeout(t); signal?.removeEventListener('abort', onAbort); resolve({ code, out, err }); };
    p.on('error', (e) => fin(e.code === 'ENOENT' ? 127 : 1));
    p.on('close', fin);
  });
}

export function contextReady() { return CONTEXT_FILES.every((f) => fs.existsSync(path.join(CONTEXT, f))); }

export function imageTag() {
  const h = crypto.createHash('sha256');
  for (const f of CONTEXT_FILES) h.update(fs.readFileSync(path.join(CONTEXT, f)));
  return `jda-mat:1.17-${h.digest('hex').slice(0, 10)}`;
}

export async function dockerInfo() {
  const r = await run('docker', ['info', '--format', '{{.MemTotal}} {{.NCPU}} {{.OSType}}'], { timeoutMs: 20000 });
  if (r.code !== 0) {
    if (runtime().container) return { available: false, reason: tr('O canvas está rodando num contêiner sem acesso ao Docker do seu computador, e a análise aprofundada inicia o Eclipse MAT em outro contêiner. Reinicie o canvas com ./jda-docker.ps1 (ou ./jda-docker.sh), que dá esse acesso, ou use o modo nativo (./jda.ps1 ou o Copilot).') };
    return { available: false, reason: r.code === 127 ? tr('docker não encontrado no PATH') : tr('Docker não respondeu (o Docker Desktop está aberto?)') };
  }
  if (runtime().container && !process.env.JDA_DATA_HOST) return { available: false, reason: tr('O canvas está num contêiner com acesso ao Docker, mas sem JDA_DATA_HOST (o caminho da pasta de dados no seu computador), então o MAT não teria onde gravar os resultados. Reinicie o canvas com ./jda-docker.ps1 (ou ./jda-docker.sh).') };
  const [mem, cpus, os] = r.out.trim().split(/\s+/);
  return { available: true, memTotal: Number(mem) || null, cpus: Number(cpus) || null, osType: os };
}

const SCRIPT_FILES = CONTEXT_FILES.filter((f) => f !== 'Dockerfile');
/** SHA-256 of the MAT archive the Dockerfile pins: images built from the same one carry the same MAT. */
export function matSha() {
  const m = /ARG MAT_SHA256=([0-9a-f]{64})/.exec(fs.readFileSync(path.join(CONTEXT, 'Dockerfile'), 'utf8'));
  return m ? m[1].slice(0, 16) : 'desconhecido';
}

/** An engine image already built here with the same MAT (label jda.mat, or an older jda-mat:<version>- tag). */
async function reusableImage() {
  const r = await run('docker', ['images', '--filter', 'label=jda=1', '--format', '{{.Repository}}:{{.Tag}} {{.ID}}'], { timeoutMs: 20000 });
  if (r.code !== 0) return null;
  const want = matSha();
  const version = /^jda-mat:([\d.]+)-/.exec(imageTag())[1];
  for (const line of r.out.split(/\r?\n/).filter(Boolean)) {
    const [ref] = line.split(' ');
    if (!ref.startsWith(`jda-mat:${version}-`)) continue;
    const l = await run('docker', ['image', 'inspect', '--format', '{{index .Config.Labels "jda.mat"}}', ref], { timeoutMs: 20000 });
    const label = l.out.trim();
    if (label === want || ((!label || label === '<no value>') && want !== 'desconhecido')) return ref;
  }
  return null;
}

export async function ensureImage({ onLine, signal } = {}) {
  if (!contextReady()) throw Object.assign(new Error(tr('Motor de heap não instalado: faltam os arquivos de heap/docker (Dockerfile e scripts).')), { code: 'engine_missing' });
  const tag = imageTag();
  const i = await run('docker', ['image', 'inspect', '--format', '{{.Id}}', tag], { timeoutMs: 20000 });
  if (i.code === 0) return tag;
  onLine?.('JDA-PHASE build-image');
  // Only the scripts changed (same MAT download)? Layer them over an engine image already here: no network needed,
  // which matters behind proxies that intercept TLS (the full build downloads MAT).
  const prev = await reusableImage();
  if (prev) {
    const df = path.join(os.tmpdir(), `jda-engine-${process.pid}.Dockerfile`);
    fs.writeFileSync(df, `FROM ${prev}\nCOPY ${SCRIPT_FILES.join(' ')} /opt/jda/\nRUN chmod -R a+rX /opt/jda\n`);
    try {
      const inc = await run('docker', ['build', '--label', 'jda=1', '--label', `jda.mat=${matSha()}`, '-f', df, '-t', tag, CONTEXT], { timeoutMs: 10 * 60000, onLine, signal });
      if (inc.code === 0) return tag;
      onLine?.(`JDA-WARN reaproveitar ${prev} falhou; construindo do zero`);
    } finally { fs.rmSync(df, { force: true }); }
  }
  const b = await run('docker', ['build', '--label', 'jda=1', '--label', `jda.mat=${matSha()}`, '-t', tag, CONTEXT], { timeoutMs: 30 * 60000, onLine, signal });
  if (b.code !== 0) throw Object.assign(new Error(tr('falha ao construir a imagem do motor: ') + (b.err || b.out).slice(-600)), { code: 'engine_build' });
  return tag;
}

export function containerName(jobId) { return `jda-${jobId}`.replace(/[^a-zA-Z0-9_.-]/g, '-'); }

export async function removeContainer(name) { await run('docker', ['rm', '-f', name], { timeoutMs: 30000 }); }

/** --mount value for a server path, translated to the host when the canvas itself runs in a container. */
function bind(p, target, readonly) {
  const src = engineHostPath(p);
  if (!src) throw Object.assign(new Error(tr`a pasta de ${p} não foi compartilhada do seu computador com o contêiner do canvas, então o MAT não consegue montá-la`), { code: 'engine_unavailable' });
  const q = (s) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return ['type=bind', q(`source=${src}`), `target=${target}`, ...(readonly ? ['readonly'] : [])].join(',');
}

/**
 * kind: 'hprof' | 'phd' | 'oql'. inputPath: real path of the original (read-only mount). extraArgs go after the xmx:
 * the MAT mode ('rapido' | 'completo') for hprof, the job id for oql.
 */
export async function runEngine({ jobId, kind, inputPath, outDir, xmx, memLimitBytes, onLine, signal, extraArgs = [] }) {
  if (!/^\d+[mg]$/.test(xmx)) throw Object.assign(new Error(tr('xmx inválido')), { code: 'invalid_input' });
  const tag = await ensureImage({ onLine, signal });
  const name = containerName(jobId);
  const args = ['run', '--rm', '--name', name, '--label', 'jda=1', '--label', `jda.job=${jobId}`, '--network', 'none',
    '--memory', String(memLimitBytes), '--mount', bind(inputPath, '/in/input', true), '--mount', bind(outDir, '/out', false)];
  if (runtime().container) { if (process.env.JDA_ENGINE_USER) args.push('--user', process.env.JDA_ENGINE_USER); }
  else if (process.platform !== 'win32' && typeof process.getuid === 'function') args.push('--user', `${process.getuid()}:${process.getgid()}`);
  const script = { phd: 'run-phd.sh', oql: 'run-oql.sh' }[kind] || 'run-mat.sh';
  args.push(tag, 'sh', `/opt/jda/${script}`, '/in/input');
  if (kind !== 'phd') args.push(xmx);
  for (const x of extraArgs) { if (!/^[\w.-]{1,64}$/.test(x)) throw Object.assign(new Error('argumento inválido'), { code: 'invalid_input' }); args.push(x); }
  const onAbort = () => { removeContainer(name); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const r = await run('docker', args, { timeoutMs: 6 * 3600000, onLine, signal });
    const tail = (r.out + r.err).split(/\r?\n/).filter(Boolean).slice(-12).join('\n');
    if (signal?.aborted) throw Object.assign(new Error('cancelado'), { code: 'cancelled' });
    if (r.code !== 0 || !/JDA-DONE/.test(r.out)) {
      const oom = r.code === 137 || /OutOfMemoryError/.test(tail);
      throw Object.assign(new Error(oom ? tr('Memória insuficiente para o MAT (aumente o Xmx/limite do Docker nas Configurações).') : tr`o motor terminou com código ${r.code}: ${tail.slice(-500)}`), { code: oom ? 'engine_oom' : 'engine_failed' });
    }
    return { warnings: r.out.split(/\r?\n/).filter((l) => l.startsWith('JDA-WARN')).map((l) => l.slice(9)) };
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
