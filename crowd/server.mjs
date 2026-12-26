#!/usr/bin/env node
/**
 * The Featherweight puzzle server: hands out puzzles, recomputes every answer itself and signs boosts, exactly as
 * crowd/BOOST-CONTRACT.md says. Node 18+, no dependencies.
 *
 *   BOOST_SECRET=<32 or more characters> BOOST_PARTNER_KEY=<key> node crowd/server.mjs --origin https://game.example
 *   node crowd/server.mjs --dev          known secrets, for trying it on one machine
 *
 *   --port 8090  --host 127.0.0.1        put a reverse proxy with TLS in front; it speaks plain HTTP
 *   --origin URL                         the one web origin whose pages may call it (repeat for more)
 *   --trust-proxy                        count requests by the last X-Forwarded-For entry, the one our own proxy wrote
 *   --data DIR  --pack FILE              where the attempts log lives (crowd/data), which puzzles to serve
 *
 * Run ONE of these per data folder: what has been paid and redeemed is kept in this process and its log. The finite
 * element check runs in a worker thread, so health and redemption answer while a shape is being solved.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { FEATHER_RULES, decodeCells, evaluate } from './engine.mjs';
import { Refusal, openLedger, sameSecret } from './boost.mjs';

const RATE_PER_MIN = 60, MAX_BODY = 16 * 1024, MAX_WAITING = 200, SOLVE_MS = 10000;
const DEV = { secret: 'dev-only-secret-that-everyone-can-read', key: 'dev-partner-key' };
const here = path.dirname(fileURLToPath(import.meta.url)), PAGE = path.join(here, '..', 'featherweight.html');

/* One worker, one shape at a time. A solve that outlives SOLVE_MS takes the worker down with it and a new one
   carries on with the queue; the player is asked to try again and keeps the attempt. */
export function makeChecker(puzzles, { solve_ms = SOLVE_MS, max = MAX_WAITING } = {}){
  const queue = []; let worker = null, job = null, timer = null;
  const settle = f => { clearTimeout(timer); const j = job; job = null; if(j) f(j); next(); };
  const drop = why => { const w = worker; worker = null; if(w) w.terminate(); settle(j => j.no(new Refusal(503, why))); };
  function hire(){
    const w = new Worker(new URL(import.meta.url), { workerData: { featherCheck: puzzles } });
    w.on('message', ev => { if(w === worker) settle(j => ev.error ? j.no(new Error(ev.error)) : j.ok(ev)); });
    w.on('error', err => { if(w === worker){ console.error(err); drop('the checker stopped, please try again'); } });
    w.unref();
    return w;
  }
  function next(){
    if(job || !queue.length) return;
    job = queue.shift(); worker = worker || hire();
    timer = setTimeout(() => drop('the check took too long, please try again'), solve_ms);
    worker.postMessage({ id: job.id, cells: job.cells });
  }
  return {
    check: (id, cells) => new Promise((ok, no) => {
      if(queue.length >= max) return no(new Refusal(503, 'too many answers are waiting, please try again'));
      queue.push({ id, cells, ok, no }); next();
    }),
    close(){ clearTimeout(timer); if(worker) worker.terminate(); },
  };
}

/* At most RATE_PER_MIN requests in any 60 seconds per address. Addresses stay in memory and are never logged. */
function makeLimiter(){
  const hits = new Map();
  return (who, t) => {
    if(hits.size > 10000) for(const [k, v] of hits) if(t - v[v.length - 1] > 60000) hits.delete(k);
    const recent = (hits.get(who) || []).filter(x => t - x < 60000);
    if(recent.length < RATE_PER_MIN) recent.push(t); else return true;
    hits.set(who, recent);
    return false;
  };
}

// Read by events: leaving a `for await` early closes the connection before the refusal can be sent.
const readBody = req => new Promise((ok, no) => {
  let size = 0; const parts = [];
  req.on('data', c => { size += c.length; if(size <= MAX_BODY) parts.push(c); else no(new Refusal(413, 'the body may be 16 KB at most')); });
  req.on('end', () => ok(Buffer.concat(parts))); req.on('error', () => no(new Refusal(400, 'the request broke off')));
});
async function readJson(req){
  const raw = await readBody(req);
  let b; try { b = JSON.parse(raw.toString('utf8')); } catch { throw new Refusal(400, 'the body is not JSON'); }
  if(!b || typeof b !== 'object' || Array.isArray(b)) throw new Refusal(400, 'the body must be a JSON object');
  return b;
}
/* No @, dot or space: an email address or a name typed in by mistake is refused instead of stored. */
const playerId = v => { if(typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) throw new Refusal(400, 'player must be a random id of 1 to 64 letters, digits, _ or -'); return v; };

export function createPuzzleServer({ pack, library, dir, secret, partnerKey, origins = [], dev = false, trustProxy = false, now = Date.now }){
  const ledger = openLedger({ dir, pack, library, secret, now }), checker = makeChecker(ledger.puzzles), tooMany = makeLimiter();
  const addressOf = req => {
    const hops = trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean) : [];
    return hops.length ? hops[hops.length - 1] : req.socket.remoteAddress || '';
  };

  const routes = {
    'GET /v1/health': () => ({ ok: true, game: 'feather', rules: FEATHER_RULES, puzzles: ledger.puzzles.length, check: 'fem-r2', dev }),
    'GET /v1/puzzle': (req, url) => ledger.handOut(playerId(url.searchParams.get('player'))),
    async 'POST /v1/submit'(req){
      const b = await readJson(req), player = playerId(b.player);
      if(typeof b.attempt !== 'string' || typeof b.solution !== 'string') throw new Refusal(400, 'attempt and solution must be text');
      const said = ledger.again(b.attempt, player, b.solution); if(said) return said;
      const ms = Number.isFinite(b.ms) && b.ms >= 0 ? Math.round(b.ms) : null, taken = ledger.take(b.attempt, player);
      let cells = null, ev;
      try {      // whatever breaks from here on is not the player's fault, so the attempt goes back
        try { cells = decodeCells(taken.puzzle, b.solution); } catch(err){ ev = { ok: false, reasons: [err.message], grams: null }; }
        if(cells) ev = await checker.check(taken.puzzle.id, cells);
        return ledger.settle(taken, cells ? b.solution : null, ms, ev);
      } catch(err){ ledger.giveBack(taken); throw err; }
    },
    async 'POST /v1/boost/redeem'(req){
      if(!sameSecret(req.headers.authorization || '', `Bearer ${partnerKey}`)) throw new Refusal(401, 'wrong or missing partner key');
      return ledger.redeem((await readJson(req)).token);
    },
  };

  const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(JSON.stringify(body)); };
  const server = http.createServer({ connectionsCheckingInterval: 2000 }, async (req, res) => {      // Node looks for stalled senders only every 30 s by default
    try {
      let url; try { url = new URL(req.url, 'http://localhost'); } catch { throw new Refusal(400, 'bad address'); }
      const origin = req.headers.origin;
      // The partner's server has no Origin and needs no permission, so redemption is never opened to a web page.
      if(origin && origins.includes(origin) && url.pathname !== '/v1/boost/redeem'){ res.setHeader('access-control-allow-origin', origin); res.setHeader('vary', 'Origin'); }
      // The partner redeems everyone's boosts from one address, so its key, not its address, is what lets it in.
      const partner = url.pathname === '/v1/boost/redeem' && sameSecret(req.headers.authorization || '', `Bearer ${partnerKey}`);
      if(!partner && tooMany(addressOf(req), now())) return send(res, 429, { error: `at most ${RATE_PER_MIN} requests a minute` }, { 'retry-after': '60' });
      if(req.method === 'OPTIONS') return res.writeHead(204, { 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '600' }).end();
      if(req.method === 'GET' && (url.pathname === '/' || url.pathname === '/featherweight.html')){
        let page; try { page = fs.readFileSync(PAGE); } catch { throw new Refusal(404, 'featherweight.html is not here'); }
        return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff' }).end(page);
      }
      const route = routes[`${req.method} ${url.pathname}`];
      if(!route) throw new Refusal(404, 'not found');
      send(res, 200, await route(req, url));
    } catch(err){
      if(!(err instanceof Refusal)) console.error(err);
      if(res.headersSent) return res.destroy();
      send(res, err.status || 500, { error: err instanceof Refusal ? err.message : 'something went wrong here' }, err.status === 413 ? { connection: 'close' } : err.status === 503 ? { 'retry-after': '5' } : {});
    }
  });
  server.requestTimeout = 15000; server.headersTimeout = 10000; server.timeout = 60000;      // whoever stops sending, or never reads the reply, is let go
  server.on('close', () => { checker.close(); ledger.close(); });
  return server;
}

function main(argv, env){
  const all = k => argv.flatMap((a, i) => a === '--' + k ? [argv[i + 1]] : []), arg = (k, d) => all(k).pop() ?? d;
  const stop = m => { console.error(m); process.exit(2); };
  const dev = argv.includes('--dev'), secret = env.BOOST_SECRET || (dev ? DEV.secret : ''), partnerKey = env.BOOST_PARTNER_KEY || (dev ? DEV.key : '');
  if(secret.length < 32) stop('BOOST_SECRET must be set to 32 characters or more. To try the server on this machine: --dev');
  if(!partnerKey) stop('BOOST_PARTNER_KEY must be set. To try the server on this machine: --dev');
  const origins = all('origin').map(o => { try { const u = new URL(o); if(/^https?:$/.test(u.protocol) && u.origin === o) return o; } catch {} return stop(`--origin ${o}: give scheme and host only, like https://game.example`); });
  const json = f => JSON.parse(fs.readFileSync(f, 'utf8')), lib = path.join(here, 'library.json'), host = arg('host', '127.0.0.1');
  let server;
  try { server = createPuzzleServer({ pack: json(arg('pack', path.join(here, 'puzzles.json'))), library: fs.existsSync(lib) ? json(lib) : null, dir: path.resolve(arg('data', path.join(here, 'data'))), secret, partnerKey, origins, dev, trustProxy: argv.includes('--trust-proxy') }); }
  catch(err){ stop(err.message); }
  server.on('error', err => stop(err.message));
  server.listen(+arg('port', 8090), host, () => {
    console.log(`Featherweight puzzle server: http://${host}:${server.address().port}`);
    if(dev) console.log(`DEVELOPMENT MODE: ${env.BOOST_SECRET ? 'signing with BOOST_SECRET' : 'the signing secret is public, so anyone can make these boosts'}. Partner key: ${env.BOOST_PARTNER_KEY ? 'from BOOST_PARTNER_KEY' : DEV.key}. Never point a real game at this.`);
  });
  for(const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { server.close(() => process.exit(0)); server.closeIdleConnections(); setTimeout(() => process.exit(0), 3000).unref(); });
}

if(!isMainThread && workerData && workerData.featherCheck){
  parentPort.on('message', ({ id, cells }) => {
    try { const { ok, reasons, grams } = evaluate(workerData.featherCheck.find(p => p.id === id), cells); parentPort.postMessage({ ok, reasons, grams }); }
    catch(err){ parentPort.postMessage({ error: err.message }); }
  });
} else if(process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2), process.env);
