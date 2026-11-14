// The provider check against a mock OpenAI-compatible server: it must send what the app sends
// (max_completion_tokens for the GPT-5 family, no Authorization header without a key), parse the
// reply the way the app does, and put the design through the real gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';

process.env.PARTFORGE_CACHE = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-llm-'));
process.env.PF_RETRY_WAITS_MS = '20,20';   // the real waits are 5 s / 15 s / 40 s
const llm = await import('../llm.mjs');
const { shutdown } = await import('../partforge.mjs');

const PLATE = '```openscad\n// PART: spacer plate\n$fn = 64;\ndifference(){\n  cube([40, 40, 5]);\n  translate([20, 20, -1]) cylinder(d = 6.6, h = 7);\n}\n```';
const fence = (code) => '```openscad\n' + code + '\n```';
const FLOATING = fence('// PART: spacer plate\n$fn = 64;\ntranslate([0, 0, 3]) cube([40, 40, 5]);');
const twoPart = (main, spec = true) => fence('// PART: plate with boss\n' + (spec ? '// SPEC-BEGIN\n// {"parts":[{"name":"plate","size_mm":[40,40,5]},{"name":"boss","size_mm":[12,12,9]}],"joints":[{"a":"boss","b":"plate","overlap_mm":1}]}\n// SPEC-END\n' : '')
  + '$fn = 48;\nmodule plate(){ difference(){ cube([40,40,5]); translate([20,20,-1]) cylinder(d=6.6,h=7); } }\nmodule boss(){ translate([20,20,4]) difference(){ cylinder(d=12,h=9); translate([0,0,-1]) cylinder(d=6.6,h=11); } }\n'
  + 'module main(){ ' + main + ' }\nmain();');
// replies by turn: a model that fixes its part from the retry prompt, one that never does, one
// that forgets the code block, and one that "fixes" a failure by deleting its declaration
const SCRIPTS = {
  fixer: [FLOATING, PLATE],
  stubborn: [FLOATING],
  shy: ['I would make a square plate with a hole.', PLATE],
  dropper: [twoPart('plate();'), twoPart('plate();', false), twoPart('plate(); boss();')],
};
let busyCalls = 0;
const seen = [];
let overloadedCalls = 0;
const server = http.createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c;
  const j = body ? JSON.parse(body) : {};
  seen.push({ url: req.url, auth: req.headers.authorization ?? null, apiKey: req.headers['x-api-key'] ?? null, body: j });
  const send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  // Anthropic's Messages API: thinking block first (empty, as the 5 family returns it by default), then text
  if(req.url === '/v1/messages'){
    if(j.model === 'overloaded' && (overloadedCalls++) < 1) return send(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
    const turn = (j.messages || []).filter(m => m.role === 'assistant').length;
    const scripted = SCRIPTS[String(j.model).replace(/^claude-sonnet-5-/, '')];   // claude-sonnet-5-fixer plays "fixer"
    const text = scripted ? scripted[Math.min(turn, scripted.length - 1)] : PLATE;
    return send(200, { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], stop_reason: 'end_turn',
      usage: { input_tokens: 100, output_tokens: 200, cache_read_input_tokens: 50, cache_creation_input_tokens: 0 } });
  }
  if(req.headers.authorization === 'Bearer bad') return send(401, { error: { message: 'Incorrect API key provided' } });
  if(req.url === '/v1/models') return send(200, { data: [{ id: 'good' }, { id: 'gpt-5.9' }, { id: 'chatty' }] });
  // Google's overload answer, in Google's error shape, on the first two calls for this model
  if(j.model === 'busy' && (busyCalls++) < 2) return send(503, [{ error: { code: 503, message: 'This model is currently experiencing high demand.' } }]);
  if(j.model === 'broke') return send(429, [{ error: { code: 429, message: 'You exceeded your current quota' } }]);
  // the GPT-5 family refuses the classic field, exactly as OpenAI does
  if(/^gpt-5/.test(j.model) && 'max_tokens' in j) return send(400, { error: { message: "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead." } });
  const ping = /single word OK/.test(JSON.stringify(j.messages));
  const turn = (j.messages || []).filter(m => m.role === 'assistant').length;   // replies already given
  const scripted = SCRIPTS[j.model];
  const content = ping ? 'OK' : scripted ? scripted[Math.min(turn, scripted.length - 1)] : j.model === 'chatty' ? 'Sure! Here is how I would think about a spacer plate…' : PLATE;
  send(200, { choices: [{ finish_reason: 'stop', message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 20 } });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/v1`;
test.after(async () => { server.close(); await shutdown(); });

test('a model that designs a passing part: works, through the real gate', async () => {
  const r = await llm.providerCheck(llm.resolve({ base, key: 'k', model: 'good' }), { grade: 'hobby' });
  assert.equal(r.verdict, 'works', JSON.stringify(r.steps));
  assert.equal(r.steps.models.count, 3);
  assert.equal(r.steps.models.model_listed, true);
  assert.equal(r.steps.design.verdict, 'pass');
  assert.deepEqual(r.steps.design.size_mm, [40, 40, 5]);
  const design = seen.filter(s => s.url === '/v1/chat/completions' && s.body.model === 'good').pop();
  assert.match(design.body.messages[0].content, /PartForge/, 'the app\'s own system prompt');
  assert.match(design.body.messages[1].content, /Request: A flat spacer plate/, 'the app\'s first turn');
  assert.match(design.body.messages[1].content, /never ask/, 'questions turned off');
});

test('the GPT-5 family gets max_completion_tokens, as the app sends it', async () => {
  const r = await llm.providerCheck(llm.resolve({ base, key: 'k', model: 'gpt-5.9' }), { design: false });
  assert.equal(r.verdict, 'reachable', JSON.stringify(r.steps));
  const sent = seen.filter(s => s.body.model === 'gpt-5.9').pop().body;
  assert.ok('max_completion_tokens' in sent && !('max_tokens' in sent));
});

test('a reply with no code block is a design failure that says why', async () => {
  const r = await llm.providerCheck(llm.resolve({ base, key: 'k', model: 'chatty' }), { grade: 'hobby' });
  assert.equal(r.verdict, 'reachable_but_design_failed');
  assert.match(r.steps.design.error, /no ```openscad block/);
});

test('a wrong key: unusable, with the app\'s 401 explanation', async () => {
  const r = await llm.providerCheck(llm.resolve({ base, key: 'bad', model: 'good' }), { design: false });
  assert.equal(r.verdict, 'unusable');
  assert.match(r.steps.chat.error, /HTTP 401/);
});

test('no key: no Authorization header at all', async () => {
  const n = seen.length;
  await llm.providerCheck(llm.resolve({ base, key: '', model: 'good' }), { design: false });
  assert.ok(seen.slice(n).every(s => s.auth === null), JSON.stringify(seen.slice(n).map(s => s.auth)));
});

test('an endpoint that needs a key and has none is not run, with the variable to set', () => {
  const saved = process.env.GROQ_API_KEY; delete process.env.GROQ_API_KEY;
  const c = llm.resolve({ endpoint: 'groq' });
  assert.match(c.error, /GROQ_API_KEY/);
  if(saved) process.env.GROQ_API_KEY = saved;
});

test('design: a failure goes back with the app\'s retry prompt, and the fix passes', { timeout: 120000 }, async () => {
  const r = await llm.design(llm.resolve({ base, key: 'k', model: 'fixer' }), 'a 40 mm spacer plate', { grade: 'hobby' });
  assert.equal(r.value.verdict, 'pass', JSON.stringify(r.value.attempts));
  assert.deepEqual(r.value.attempts.map(a => a.verdict), ['fail', 'pass']);
  assert.equal(r.value.chosen, 2);
  const retry = seen.filter(x => x.body.model === 'fixer' && x.body.messages).pop().body.messages.at(-1).content;
  assert.match(retry, /automatic geometry checks on the resulting mesh REJECTED/, 'the app\'s own retry text');
  assert.match(retry, /rest on Z=0/i, 'with the measured failure in it');
});

test('design: a model that never fixes it stops at the app\'s budget and reports the best attempt', { timeout: 180000 }, async () => {
  const r = await llm.design(llm.resolve({ base, key: 'k', model: 'stubborn' }), 'a 40 mm spacer plate', { grade: 'hobby' });
  assert.equal(r.value.verdict, 'fail');
  assert.equal(r.value.attempts.length, 3, '1 + the app\'s 2 retries');
  assert.ok(r.value.code && r.value.fails.length > 0);
});

test('design: a reply with no code block is asked for the file once more', { timeout: 120000 }, async () => {
  const r = await llm.design(llm.resolve({ base, key: 'k', model: 'shy' }), 'a 40 mm spacer plate', { grade: 'hobby' });
  assert.deepEqual(r.value.attempts.map(a => a.verdict), ['no_code', 'pass']);
});

test('design: the contract floor — deleting a declaration to pass is never the chosen result', { timeout: 240000 }, async () => {
  const r = await llm.design(llm.resolve({ base, key: 'k', model: 'dropper' }), 'a plate with a boss', { grade: 'hobby' });
  const [a1, a2, a3] = r.value.attempts;
  assert.equal(a1.verdict, 'fail');
  assert.equal(a2.verdict, 'pass'); assert.equal(a2.below_floor, true, 'attempt 2 passes only because it declares less');
  assert.equal(a3.verdict, 'pass'); assert.equal(a3.below_floor, false);
  assert.equal(r.value.chosen, 3, 'the honest pass is chosen, not the one that dropped its SPEC');
  const told = seen.filter(x => x.body.model === 'dropper' && x.body.messages).pop().body.messages.at(-1).content;
  assert.match(told, /declares less than your first one/);
});

test('an overloaded model (503) is retried, and the call then succeeds', async () => {
  const r = await llm.providerCheck(llm.resolve({ base, key: 'k', model: 'busy' }), { design: false });
  assert.equal(r.verdict, 'reachable', JSON.stringify(r.steps));
  assert.equal(busyCalls, 3, 'two 503s, then the answer');
});

test('a quota that stays spent (429) fails with the provider\'s own words, read from Google\'s error shape', async () => {
  const r = await llm.providerCheck(llm.resolve({ base, key: 'k', model: 'broke' }), { design: false });
  assert.equal(r.verdict, 'unusable');
  assert.match(r.steps.chat.error, /HTTP 429[\s\S]*You exceeded your current quota/);
});

// Claude, the app's default provider, through the app's own Anthropic request body: the same key
// header, cached system block, web-search tool and effort field the browser sends.
const anthropicBase = `http://127.0.0.1:${server.address().port}`;
const messagesCalls = () => seen.filter(x => x.url === '/v1/messages');

test('Claude: no key is not run, and says which variable to set', () => {
  const saved = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  const r = llm.resolve({ endpoint: 'anthropic' });
  if(saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
  assert.match(r.error, /ANTHROPIC_API_KEY/);
});

test('Claude: effort when asked, web search on the first attempt only, and the time split model / checks', { timeout: 120000 }, async () => {
  const before = messagesCalls().length;
  const r = await llm.design(llm.resolve({ endpoint: 'anthropic', base: anthropicBase, key: 'k', model: 'claude-sonnet-5-fixer' }), 'a 40 mm square spacer plate, 5 mm thick, one 6.6 mm hole', { grade: 'hobby', effort: 'medium', search: true });
  assert.equal(r.value.verdict, 'pass'); assert.equal(r.value.chosen, 2);
  const calls = messagesCalls().slice(before);
  assert.equal(calls.length, 2);
  for(const c of calls){
    assert.equal(c.apiKey, 'k', 'the key goes in x-api-key, as the app sends it');
    assert.ok(c.body.system[0].cache_control, 'the system block is cached');
    assert.deepEqual(c.body.output_config, { effort: 'medium' });
  }
  assert.ok(calls[0].body.tools && !calls[0].body.tool_choice, 'the first attempt may search');
  assert.deepEqual(calls[1].body.tool_choice, { type: 'none' }, 'a retry keeps the tool block (cache) but may not search');
  assert.equal(r.value.effort, 'medium');
  assert.equal(r.value.tokens_out, 400);
  // reported apart, and together no more than the whole loop (a cached check can take 0 ms)
  assert.ok(Number.isFinite(r.value.model_ms) && Number.isFinite(r.value.check_ms), 'model and check time are reported apart');
  assert.ok(r.value.model_ms + r.value.check_ms <= r.ms + 1);
  assert.ok(r.value.attempts.every(a => Number.isFinite(a.check_ms)));
});

test('Claude: the model default sends no effort, and search off sends no tool at all', { timeout: 120000 }, async () => {
  const before = messagesCalls().length;
  const r = await llm.design(llm.resolve({ endpoint: 'anthropic', base: anthropicBase, key: 'k', model: 'good' }), 'a 40 mm square spacer plate', { grade: 'hobby', search: false });
  assert.equal(r.value.verdict, 'pass');
  const [c] = messagesCalls().slice(before);
  assert.equal('output_config' in c.body, false, 'no effort field: the model\'s own default');
  assert.equal('tools' in c.body, false);
  assert.equal(r.value.effort, 'default');
});

test('Claude: a model id the app does not know as taking effort is sent none, rather than a 400', async () => {
  const before = messagesCalls().length;
  await llm.chat(llm.resolve({ endpoint: 'anthropic', base: anthropicBase, key: 'k', model: 'claude-3-haiku' }), 'system', [{ role: 'user', content: 'hi' }], { effort: 'low' });
  assert.equal('output_config' in messagesCalls()[before].body, false);
});

test('Claude: an overloaded answer (529) is retried, and the call then succeeds', async () => {
  const r = await llm.chat(llm.resolve({ endpoint: 'anthropic', base: anthropicBase, key: 'k', model: 'overloaded' }), 'system', [{ role: 'user', content: 'hi' }]);
  assert.match(r.text, /openscad/);
  assert.equal(r.tokens_out, 200);
});

// speed-bench: the app's bench prompts through each setting, interleaved, with pass rate and time
test('speed-bench: each setting meets the same prompts, interleaved, and is scored on pass rate and attempts', { timeout: 240000 }, async () => {
  const before = messagesCalls().length;
  const cases = (await import('../partforge.mjs')).core.BENCH.slice(0, 2).map(c => c.id);
  const configs = [
    { conn: llm.resolve({ endpoint: 'anthropic', base: anthropicBase, key: 'k', model: 'claude-sonnet-5-fixer' }), label: 'fixer' },
    { conn: llm.resolve({ endpoint: 'anthropic', base: anthropicBase, key: 'k', model: 'claude-haiku-5-5' }), effort: 'low', label: 'haiku@low' },
  ];
  const r = await llm.speedBench(configs, { grade: 'hobby', cases, repeats: 1, search: false });
  assert.deepEqual(r.rows.map(x => [x.case, x.config]), [[cases[0], 'fixer'], [cases[0], 'haiku@low'], [cases[1], 'fixer'], [cases[1], 'haiku@low']], 'interleaved prompt by prompt');
  const [fixer, haiku] = r.summary;
  assert.deepEqual([fixer.pass, fixer.first_try, fixer.attempts_mean], [2, 0, 2], 'a setting that needs a retry every time shows it');
  assert.deepEqual([haiku.pass, haiku.first_try, haiku.attempts_mean], [2, 2, 1]);
  assert.ok(fixer.p50_s >= 0 && fixer.p90_s >= fixer.p50_s);
  const haikuCalls = messagesCalls().slice(before).filter(c => c.body.model === 'claude-haiku-5-5');
  assert.ok(haikuCalls.length === 2 && haikuCalls.every(c => c.body.output_config && c.body.output_config.effort === 'low'), 'each setting keeps its own effort');
});

test('speed-bench from the CLI: the JSON envelope, and a refusal names the missing key', { timeout: 120000 }, async () => {
  // spawned asynchronously: the mock server lives in this process, and a blocking spawn would
  // leave it unable to answer, so every call would time out
  const { spawn } = await import('node:child_process');
  const run = (args, env) => new Promise(resolve => { const p = spawn(process.execPath, args, { env }); let out = '', err = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d); p.on('close', status => resolve({ status, stdout: out, stderr: err })); });
  const cli = new URL('../cli.mjs', import.meta.url).pathname;
  const env = { ...process.env };
  const ok = await run([cli, 'speed-bench', '--grade', 'hobby', '--cases', (await import('../partforge.mjs')).core.BENCH[0].id,
    '--models', 'anthropic:claude-haiku-5-5,anthropic:claude-haiku-5-5@low', '--base', anthropicBase, '--key', 'k', '--search', 'off'], env);
  assert.equal(ok.status, 0, ok.stderr);
  const out = JSON.parse(ok.stdout);
  assert.equal(out.tool, 'speed-bench');
  assert.deepEqual(out.value.configs, ['anthropic:claude-haiku-5-5', 'anthropic:claude-haiku-5-5@low']);
  assert.deepEqual(out.value.summary.map(s => [s.designs, s.api_errors, s.pass]), [[1, 0, 1], [1, 0, 1]], 'both settings reached the model and passed');
  const noKey = { ...env }; delete noKey.ANTHROPIC_API_KEY;
  const refused = await run([cli, 'speed-bench', '--models', 'anthropic:claude-sonnet-5'], noKey);
  assert.equal(refused.status, 2);
  assert.match(JSON.parse(refused.stdout).refusal.reason, /ANTHROPIC_API_KEY/);
});
