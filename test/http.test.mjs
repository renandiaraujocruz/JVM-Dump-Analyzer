// HTTP smoke: 127.0.0.1 only, Host check, cookie bootstrap, Origin on mutations, no secret in the URL.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { makeApp } from './helpers.mjs';
import { startServer } from '../app/http.mjs';

function req(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: d }));
    });
    r.on('error', reject);
    if (body) r.end(JSON.stringify(body)); else r.end();
  });
}

test('http: host, cookie and origin checks', async () => {
  let sent = 0;
  const { app, done } = await makeApp({ sendToAgent: async () => { sent++; return 'message-http'; } });
  const srv = await startServer(app);
  try {
    const url = new URL(srv.urlFor('jda-1'));
    assert.equal(url.hostname, '127.0.0.1');
    assert.deepEqual([...url.searchParams.keys()], ['instance']);
    const { port } = srv;
    assert.equal((await req(port, { headers: { host: 'evil.example:80' } })).status, 421);
    assert.equal((await req(port, { path: '/api/state' })).status, 401);
    const page = await req(port);
    assert.equal(page.status, 200);
    const cookie = String(page.headers['set-cookie']).split(';')[0];
    assert.match(String(page.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
    assert.match(page.headers['content-security-policy'], /default-src 'none'/);
    assert.equal((await req(port, { path: '/api/state', headers: { cookie } })).status, 200);
    const mut = { method: 'POST', path: '/api/cases', body: { title: 'via http' } };
    assert.equal((await req(port, { ...mut, headers: { cookie, 'content-type': 'application/json' } })).status, 403);
    assert.equal((await req(port, { ...mut, headers: { cookie, origin: 'http://evil.example', 'content-type': 'application/json' } })).status, 403);
    const ok = await req(port, { ...mut, headers: { cookie, origin: srv.origin, 'content-type': 'application/json' } });
    assert.ok(ok.status < 300, `${ok.status} ${ok.body}`);
    const ask = { method: 'POST', path: '/api/assistance/ask', body: { instanceId: 'jda-1', caseId: JSON.parse(ok.body).id, view: 'locks', question: 'O que estas relações indicam?' } };
    assert.equal((await req(port, { ...ask, headers: { cookie, origin: 'http://evil.example' } })).status, 403);
    assert.equal(sent, 0);
    assert.equal((await req(port, { path: '/api/assistance?instance=jda-1' })).status, 401);
    const asked = await req(port, { ...ask, headers: { cookie, origin: srv.origin } });
    assert.equal(asked.status, 200);
    assert.equal(sent, 1);
    const state = await req(port, { path: `/api/assistance?instance=jda-1&caseId=${ask.body.caseId}`, headers: { cookie } });
    assert.equal(JSON.parse(state.body).question.status, 'sent');
  } finally { await srv.close(); done(); }
});
