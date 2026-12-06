import test from 'node:test';
import assert from 'node:assert/strict';
import { proxyApiRequest } from '../src/lib/api-proxy.ts';
const env = { OPEN_ROOTS_API_URL: 'https://roots-api.example.test', OPEN_ROOTS_API_TOKEN: 's'.repeat(64) };

test('external upstream requires server-only secret and HTTPS', async () => {
  for (const config of [{ VERCEL: '1' }, { OPEN_ROOTS_API_URL: env.OPEN_ROOTS_API_URL }, { ...env, OPEN_ROOTS_API_URL: 'http://evil.example.test' }]) {
    const response = await proxyApiRequest(new Request('https://private.example/api/stats'), ['stats'], config);
    assert.equal(response.status, 503);
    assert.ok(!JSON.stringify(config).includes(await response.text()));
  }
});

test('cross-origin or missing-origin writes never reach backend', async () => {
  for (const origin of [null, 'https://evil.example']) {
    let called = false;
    const headers = origin ? { origin } : {};
    const response = await proxyApiRequest(new Request('https://private.example/api/edit', { method: 'POST', headers }), ['edit'], env, async () => { called = true; return new Response(); });
    assert.equal(response.status, 403);
    assert.equal(called, false);
  }
});

test('same-origin mutations forward workspace header and body but not cookies or browser authorization', async () => {
  const req = new Request('https://private.example/api/research/notes?x=1', { method: 'POST', headers: { origin: 'https://private.example', cookie: 'private-session', authorization: 'Bearer attacker', 'x-research-workspace': 'research-v1', 'content-type': 'application/json' }, body: '{"note":"test"}' });
  const response = await proxyApiRequest(req, ['research','notes'], env, async (url, init) => {
    assert.equal(String(url), 'https://roots-api.example.test/api/research/notes?x=1');
    assert.equal(init.headers.get('authorization'), 'Bearer '+env.OPEN_ROOTS_API_TOKEN);
    assert.equal(init.headers.get('x-research-workspace'), 'research-v1');
    assert.equal(init.headers.get('cookie'), null);
    assert.equal(init.headers.get('origin'), null);
    assert.equal(init.redirect, 'manual');
    assert.equal(init.cache, 'no-store');
    assert.equal(await new Response(init.body).text(), '{"note":"test"}');
    return new Response('ok', { headers: { 'set-cookie': 'upstream-cookie', 'content-type': 'text/plain' } });
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('path traversal and upstream redirects cannot leak credentials', async () => {
  for (const path of [['..','healthz'], ['%2e%2e'], ['x/y'], ['x\\y']]) {
    const response = await proxyApiRequest(new Request('https://private.example/api/test'), path, env);
    assert.equal(response.status, 400);
  }
  const response = await proxyApiRequest(new Request('https://private.example/api/test'), ['test'], env, async () => new Response('', { status: 302, headers: { location: 'https://evil.example' } }));
  assert.equal(response.status, 502);
  assert.equal(response.headers.get('location'), null);
});
