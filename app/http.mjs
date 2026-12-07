// HTTP server for the canvas page (one per process, shared by every instance). 127.0.0.1, ephemeral port.
import http from 'node:http';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.mjs';
import { withLocale, normalizeLocale, tr } from '../i18n/server.mjs';

const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const I18N_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'i18n');
const JSON_CT = 'application/json; charset=utf-8';
const JS_CT = 'text/javascript; charset=utf-8';
const STATIC = { '/app.css': 'text/css; charset=utf-8', '/app.js': JS_CT, '/assistant.js': JS_CT, '/help.pt-BR.json': JSON_CT, '/help.en.json': JSON_CT };
const I18N_STATIC = { '/i18n/core.mjs': JS_CT, '/i18n/en.json': JSON_CT };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors *";
const STATUS = { invalid_input: 400, invalid_finding: 400, path_rejected: 400, unsupported: 415, too_large: 413, not_found: 404, forbidden: 403, busy: 409, source_missing: 409, source_changed: 409, storage_corrupt: 500, storage_version: 500 };

// host: where the server listens. publicHost: the address the browser uses (Host/Origin checks). They differ only in
// a container: it listens on 0.0.0.0 inside, and Docker publishes the port on the host's 127.0.0.1 only.
export async function startServer(app, { log = () => {}, host = '127.0.0.1', publicHost = null, port = 0 } = {}) {
  const auth = createAuth();
  const clients = new Set();

  const send = (res, code, body, headers = {}) => {
    const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(code, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...(typeof body === 'object' && !Buffer.isBuffer(body) ? { 'Content-Type': 'application/json; charset=utf-8' } : {}), ...headers });
    res.end(data);
  };
  const fail = (res, e) => {
    const code = STATUS[e.code] || (e.code ? 400 : 500);
    if (code >= 500) log(`http: ${e.stack || e.message}`);
    send(res, code, { error: { code: e.code || 'internal', message: String(e.message || e) } });
  };
  const readJson = async (req, max = 1024 * 1024) => {
    let n = 0;
    const chunks = [];
    for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error('corpo grande demais'), { code: 'too_large' }); chunks.push(c); }
    if (!n) return {};
    try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(); return v; } catch { throw Object.assign(new Error(tr('JSON inválido')), { code: 'invalid_input' }); }
  };

  app.events.on('change', (e) => { const line = `data: ${JSON.stringify(e)}\n\n`; for (const c of clients) c.write(line); });
  const ping = setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000);
  ping.unref();

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    if (!auth.hostOk(req)) return send(res, 421, tr('host inválido'), { 'Content-Type': 'text/plain; charset=utf-8' });

    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      const html = await fsp.readFile(path.join(UI_DIR, 'index.html'));
      return send(res, 200, html, { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': auth.cookieHeader(), 'Content-Security-Policy': CSP });
    }
    if (req.method === 'GET' && STATIC[p]) return send(res, 200, await fsp.readFile(path.join(UI_DIR, p.slice(1))), { 'Content-Type': STATIC[p] });
    if (req.method === 'GET' && I18N_STATIC[p]) return send(res, 200, await fsp.readFile(path.join(I18N_DIR, p.slice('/i18n/'.length))), { 'Content-Type': I18N_STATIC[p] });
    if (!p.startsWith('/api/')) return send(res, 404, { error: { code: 'not_found', message: tr('rota inexistente') } });
    if (!auth.hasCookie(req)) return send(res, 401, { error: { code: 'unauthorized', message: tr('sessão do canvas ausente; recarregue a página') } });
    const mutating = req.method !== 'GET';
    if (mutating && !auth.originOk(req)) return send(res, 403, { error: { code: 'forbidden', message: tr('origem não permitida') } });

    const seg = p.split('/').filter(Boolean).slice(1); // after "api"
    const q = Object.fromEntries(url.searchParams);
    // Standalone API clients that act as an agent (the jvm-dump-analyzer skill) say so: they get the agent projection
    // where one exists (OQL results) and their actions are recorded as the agent's.
    const asAgent = req.headers['x-jda-agent'] === '1';
    const by = asAgent ? 'agente' : 'usuário';
    if (seg[0] === 'assistance') {
      if (req.method === 'GET' && seg.length === 1) return send(res, 200, await app.getAssistance(q.instance, q.caseId));
      if (req.method === 'POST' && seg[1] === 'ask' && seg.length === 2) return send(res, 200, await app.askAgent(await readJson(req)));
    }

    if (seg[0] === 'events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return undefined;
    }
    if (seg[0] === 'state' && req.method === 'GET') {
      const inst = q.instance ? await app.getInstance(q.instance) : null;
      return send(res, 200, { instance: inst, settings: await app.getSettingsView(), cases: await app.listCases(), health: await app.health(), profiles: app.profiles(), agent: app.agentAvailable });
    }
    if (seg[0] === 'instance' && req.method === 'POST') {
      const b = await readJson(req);
      if (typeof b.instanceId !== 'string' || !b.instanceId) throw Object.assign(new Error(tr('instanceId obrigatório')), { code: 'invalid_input' });
      return send(res, 200, await app.setInstance(b.instanceId, { caseId: b.caseId ?? undefined, focus: b.focus === undefined ? undefined : b.focus }));
    }
    if (seg[0] === 'settings') {
      if (req.method === 'GET') return send(res, 200, await app.getSettingsView());
      if (req.method === 'PUT') return send(res, 200, await app.updateSettingsView(await readJson(req)));
    }
    // File browser for Artifacts: lists one folder inside an allowed folder (no dir = the allowed folders).
    if (seg[0] === 'browse' && req.method === 'GET') return send(res, 200, await app.browse(q.dir, q.caseId));
    if (seg[0] === 'jobs' && seg[2] === 'cancel' && req.method === 'POST') return send(res, 200, await app.cancelJob(seg[1]));
    if (seg[0] === 'cases' && seg.length === 1) {
      if (req.method === 'GET') return send(res, 200, await app.listCases());
      if (req.method === 'POST') return send(res, 200, await app.createCase(await readJson(req), by));
    }
    if (seg[0] === 'cases' && seg[1]) {
      const id = seg[1];
      const r = seg.slice(2).join('/');
      const G = req.method === 'GET';
      if (G && r === 'status') return send(res, 200, await app.status(id));
      if (G && r === 'overview') return send(res, 200, await app.getOverview(id));
      if (G && r === 'thread') return send(res, 200, await app.getThread(id, q.id));
      if (G && r === 'matrix') return send(res, 200, await app.uiMatrix(id));
      if (G && r === 'flame') return send(res, 200, await app.uiFlame(id, { snapshotId: q.snapshotId, mode: q.mode, includeIdle: q.includeIdle === '1' }));
      if (G && r === 'lockgraph') return send(res, 200, await app.uiLockGraph(id, q.snapshotId));
      if (G && r === 'native') return send(res, 200, await app.uiNative(id));
      if (G && r === 'heap') return send(res, 200, await app.uiHeap(id));
      if (G && r === 'matreports') return send(res, 200, await app.uiMatReports(id));
      if (G && r === 'oql') return send(res, 200, await app.getOql(id, { jobId: q.job || undefined, page: q.page, pageSize: q.pageSize, forAgent: asAgent }));
      if (G && r === 'audit') return send(res, 200, await app.readAudit(id));
      if (G && r === 'nonce') {
        if (!['discard', 'reveal'].includes(q.purpose)) throw Object.assign(new Error(tr('purpose inválido')), { code: 'invalid_input' });
        return send(res, 200, { nonce: auth.issueNonce(q.purpose, { caseId: id, ref: q.ref || null }) });
      }
      if (!G) {
        if (r === 'query') return send(res, 200, await app.query(id, await readJson(req)));
        if (r === 'configure') return send(res, 200, await app.configureCase(id, await readJson(req), by));
        if (r === 'artifacts') return send(res, 200, await app.addArtifactByPath(id, await readJson(req), by));
        if (r === 'upload' && req.method === 'PUT') {
          const len = req.headers['content-length'] ? Number(req.headers['content-length']) : null;
          return send(res, 200, await app.addArtifactUpload(id, { name: q.name, stream: req, length: len }, by));
        }
        if (r === 'analyze') return send(res, 200, await app.analyze(id, await readJson(req)));
        if (r === 'oql') return send(res, 200, await app.runOql(id, await readJson(req), by));
        if (r === 'findings') return send(res, 200, await app.addFinding(id, await readJson(req), by));
        if (seg[2] === 'findings' && seg[4] === 'review') return send(res, 200, await app.reviewFinding(id, seg[3], await readJson(req), by));
        if (r === 'discard/preview') return send(res, 200, await app.requestDiscard(id, await readJson(req), by));
        if (r === 'discard/cancel') { const b = await readJson(req); await app.cancelDiscard(id, b.previewId); return send(res, 200, { ok: true }); }
        if (r === 'discard/confirm') {
          const b = await readJson(req);
          const d = auth.consumeNonce(b.nonce, 'discard');
          if (!d || d.caseId !== id || d.ref !== b.previewId) return send(res, 403, { error: { code: 'forbidden', message: tr('confirmação expirada ou inválida; abra a prévia de novo') } });
          return send(res, 200, await app.executeDiscard(id, b.previewId, by));
        }
        if (r === 'reveal') {
          const b = await readJson(req);
          const d = auth.consumeNonce(b.nonce, 'reveal');
          if (!d || d.caseId !== id || d.ref !== b.threadId) return send(res, 403, { error: { code: 'forbidden', message: tr('confirmação expirada ou inválida') } });
          return send(res, 200, await app.reveal(id, { threadId: b.threadId }));
        }
        if (r === 'export') return send(res, 200, await app.exportEvidence(id, by));
      }
    }
    return send(res, 404, { error: { code: 'not_found', message: tr('rota inexistente') } });
  }

  // Cada requisição responde no idioma que o canvas pediu (X-JDA-Locale); sem ele, no padrão do servidor.
  const server = http.createServer((req, res) => {
    withLocale(normalizeLocale(req.headers['x-jda-locale']), () => handle(req, res).catch((e) => { if (!res.headersSent) fail(res, e); else res.end(); }));
  });
  server.requestTimeout = 0;
  server.headersTimeout = 30000;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  const addr = server.address();
  auth.setAddress(publicHost || host, addr.port);
  return {
    port: addr.port, origin: auth.origin,
    urlFor: (instanceId) => `${auth.origin}/?instance=${encodeURIComponent(instanceId)}`,
    close: () => new Promise((r) => { clearInterval(ping); for (const c of clients) c.end(); server.close(() => r()); }),
  };
}
