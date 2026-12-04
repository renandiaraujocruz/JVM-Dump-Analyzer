import crypto from 'node:crypto';

// Browser authentication without credentials in the URL (V3):
// - open() returns http://127.0.0.1:<port>/?instance=<id> — no secret.
// - GET / (only with a Host header equal to the bound address, which defeats DNS rebinding) sets an
//   HttpOnly SameSite=Strict cookie carrying the per-process token. Other origins cannot read it and,
//   being cross-site, never send it.
// - Every /api request requires the cookie; mutations also require Origin to be this server.
// - Destructive and reveal operations additionally need a single-use nonce obtained by the page.

export function createAuth() {
  const token = crypto.randomBytes(32).toString('base64url');
  const nonces = new Map();
  let origin = null;
  let hostHeader = null;

  function setAddress(host, port) {
    hostHeader = `${host}:${port}`;
    origin = `http://${hostHeader}`;
  }

  function hostOk(req) { return hostHeader && req.headers.host === hostHeader; }

  function cookieHeader() {
    return `jda_t=${token}; HttpOnly; SameSite=Strict; Path=/`;
  }

  function hasCookie(req) {
    const c = req.headers.cookie || '';
    for (const part of c.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === 'jda_t') {
        const a = Buffer.from(v.join('='));
        const b = Buffer.from(token);
        return a.length === b.length && crypto.timingSafeEqual(a, b);
      }
    }
    return false;
  }

  function originOk(req) {
    const o = req.headers.origin;
    if (o) return o === origin;
    const ref = req.headers.referer;
    return typeof ref === 'string' && ref.startsWith(origin + '/');
  }

  function issueNonce(purpose, data, ttlMs = 10 * 60 * 1000) {
    const n = crypto.randomBytes(18).toString('base64url');
    nonces.set(n, { purpose, data, exp: Date.now() + ttlMs });
    return n;
  }

  function consumeNonce(n, purpose) {
    const e = typeof n === 'string' ? nonces.get(n) : null;
    if (!e) return null;
    nonces.delete(n);
    if (e.purpose !== purpose || e.exp < Date.now()) return null;
    return e.data;
  }

  return { setAddress, hostOk, cookieHeader, hasCookie, originOk, issueNonce, consumeNonce, get origin() { return origin; } };
}
