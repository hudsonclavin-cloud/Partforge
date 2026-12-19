// Behind a reverse proxy (TRUST_PROXY=1), RATE_PER_MIN must key off the address the PROXY itself
// appended to X-Forwarded-For — the LAST hop — never the first hop, which any client can send.
// A standard reverse proxy (Caddy's reverse_proxy included, with no trusted_proxies/header_up
// override — exactly what ../deploy/Caddyfile.template ships) APPENDS the real client address to
// whatever X-Forwarded-For a client already sent, rather than replacing it. Reading the first
// entry therefore let an attacker buy a fresh rate-limit bucket on every request just by sending a
// new fake value ahead of their own real address.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.PARTFORGE_TOKEN = 'test-token';
process.env.RATE_PER_MIN = '3';
process.env.TRUST_PROXY = '1';
const { httpServer } = await import('../mcp-http.mjs');
const { shutdown } = await import('../partforge.mjs');
await new Promise(r => httpServer.listen(0, '127.0.0.1', r));
const port = httpServer.address().port;
test.after(async () => { httpServer.close(); await shutdown(); });

const raw = (xff) => new Promise(res => {
  const r = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST',
    headers: { 'content-type': 'application/json', host: `127.0.0.1:${port}`, authorization: 'Bearer test-token', 'x-forwarded-for': xff } },
    x => { x.resume(); res(x.statusCode); });
  r.end('{"jsonrpc":"2.0","id":1,"method":"ping"}');
});

test('a forged first hop in X-Forwarded-For cannot buy a fresh rate-limit bucket', async () => {
  // Same real client every time (the LAST hop, as a proxy would append it: "9.9.9.9"), spoofing a
  // new fake first hop on every request. All six must still share ONE bucket keyed off the last
  // hop, not get a fresh budget each time by changing the forgeable part of the header.
  let last;
  for(let i = 0; i < 6; i++) last = await raw(`attacker-${i}, 9.9.9.9`);
  assert.equal(last, 429, 'the budget of 3 is exhausted by one real client even though every request forged a different first hop');
});

test('two different real (last-hop) clients get independent budgets', async () => {
  for(let i = 0; i < 3; i++) await raw('x, 1.1.1.1');
  const stillOk = await raw('y, 2.2.2.2'); // a genuinely different last hop — must not share 1.1.1.1's exhausted bucket
  assert.notEqual(stillOk, 429, 'a different real client is not punished for another client\'s traffic');
});
