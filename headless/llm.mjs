// Calling a model the way the app does, from Node — where no browser CORS rule applies.
//
// Everything that decides what the model is sent comes from index.html, extracted unedited into
// core.gen.mjs: the endpoint table (ENDPOINTS), the request body (PROVIDERS.openai.body — the
// max_tokens / max_completion_tokens and system / developer choices per model family), the
// system prompt for the grade, the first user turn (contextLine + reference data + "Request:"),
// and the reply parser (parseCode). So a model that passes here was sent exactly what the app
// would send it, and a model that fails here fails in the app too.
import { core } from './partforge.mjs';

// Where a key for each endpoint is looked for. A key is never printed.
export const KEY_ENV = {
  anthropic: ['ANTHROPIC_API_KEY'],
  openai: ['OPENAI_API_KEY'], gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], groq: ['GROQ_API_KEY'],
  mistral: ['MISTRAL_API_KEY'], openrouter: ['OPENROUTER_API_KEY'], cohere: ['COHERE_API_KEY', 'CO_API_KEY'],
  zai: ['ZAI_API_KEY', 'ZHIPU_API_KEY'], nvidia: ['NVIDIA_API_KEY'], huggingface: ['HF_TOKEN', 'HUGGINGFACE_API_KEY'],
  ollama: ['OLLAMA_API_KEY'], llm7: ['LLM7_TOKEN'], kilo: [], ovh: [], local: [], custom: [],
};
const envKey = (kind) => (KEY_ENV[kind] || []).map(n => process.env[n]).find(Boolean) || '';

/** {endpoint:'groq'} or {base:'https://…'} (+ key, model) → a resolved connection, or a refusal reason. */
export function resolve({ endpoint, base, key, model } = {}){
  // The app's default provider, through its own Anthropic request body (PROVIDERS.anthropic): the
  // cached system block, the web-search tool, output_config.effort. Not in ENDPOINTS, which lists
  // the OpenAI-compatible connections.
  if(endpoint === 'anthropic'){
    const a = core.PROVIDERS.anthropic, k = key ?? envKey('anthropic');
    if(!k) return { error: 'no key for anthropic: set ANTHROPIC_API_KEY', kind: 'anthropic', skipped: true };
    return { kind: 'anthropic', label: 'Anthropic', base: (base || a.base).replace(/\/+$/, ''), key: k, model: model || process.env.PF_MODEL_ANTHROPIC || a.defaultModel, cors: 'yes' };
  }
  const kind = endpoint || (base ? core.endpointKind(base) : 'openai');
  const e = core.ENDPOINTS[kind];
  if(!e) return { error: `unknown endpoint "${endpoint}"; known: ${Object.keys(core.ENDPOINTS).join(', ')}` };
  const url = (base || e.base || '').replace(/\/+$/, '');
  if(!url) return { error: 'the custom endpoint needs --base' };
  const k = key ?? envKey(kind);
  if(!k && e.key === 'required') return { error: `no key for ${kind}: set ${(KEY_ENV[kind] || ['--key'])[0]}`, kind, skipped: true };
  return { kind, label: e.label.split(' — ')[0], base: url, key: k, model: model || process.env['PF_MODEL_' + kind.toUpperCase()] || e.example || '', cors: e.cors };
}

async function asJson(res){ const t = await res.text(); try { return JSON.parse(t); } catch(e){ return { _text: t.slice(0, 300) }; } }
function httpError(conn, status, data){
  // the app's own reader: Google sends [{error:{message}}], OpenAI {error:{message}}
  const detail = core.errorDetail(data) || (data && data._text) || '';
  return `HTTP ${status}: ${core.apiHttpError(status, String(detail), conn.base)}`;
}

/** GET /models — what this key can use. */
export async function listModels(conn, { timeoutMs = 30000 } = {}){
  const t0 = performance.now();
  const res = await fetch(conn.base + '/models', { headers: conn.key ? { authorization: 'Bearer ' + conn.key } : {}, signal: AbortSignal.timeout(timeoutMs) });
  const data = await asJson(res);
  if(!res.ok) throw new Error(httpError(conn, res.status, data));
  // Google lists "models/gemini-…" and is called with the bare id: compare and report bare, as the app does
  const ids = Array.isArray(data?.data) ? [...new Set(data.data.map(m => core.modelIdBare(m.id)).filter(Boolean))] : [];
  return { ids, ms: Math.round(performance.now() - t0) };
}

export const RETRY_WAITS_MS = (process.env.PF_RETRY_WAITS_MS || '5000,15000,40000').split(',').map(Number).filter(n => n >= 0);
/** One chat completion with the app's own request body. */
export async function chat(conn, system, messages, { maxTokens = 1500, timeoutMs = 180000, effort, search = false } = {}){
  const prov = conn.kind === 'anthropic' ? core.PROVIDERS.anthropic : core.PROVIDERS.openai, t0 = performance.now();
  // effort is a Claude field (output_config.effort); the OpenAI-compatible body ignores it
  const body = prov.body(system, messages, maxTokens, search, { model: conn.model, effort });
  // Free tiers shed load: Gemini answers 503 "high demand" and 429 when a minute's quota is spent,
  // and Anthropic answers 529 when overloaded. All are temporary, so they are retried with backoff
  // (honouring Retry-After) before failing.
  let res, data;
  for(let attempt = 0; ; attempt++){
    res = await fetch(prov.url(conn.base), { method: 'POST', headers: prov.headers(conn.key), body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    data = await asJson(res);
    if(!(res.status === 503 || res.status === 429 || res.status === 529) || attempt >= RETRY_WAITS_MS.length) break;
    const after = +res.headers.get('retry-after');
    await new Promise(r => setTimeout(r, after > 0 && after < 120 ? after * 1000 : RETRY_WAITS_MS[attempt]));
  }
  if(!res.ok) throw new Error(httpError(conn, res.status, data));
  const text = prov.parse(data);
  const [tin, tout] = prov.usage(data);
  return { text, ms: Math.round(performance.now() - t0), tokens_in: tin, tokens_out: tout };
}

/** The first user turn the app builds for a design request (printer/material or flight context,
    the reference data in flight grade, then the request), with questions turned off. */
export function firstTurn(prompt, grade){
  core.settings.grade = grade;
  core.settings.clarify = 'build';
  const hints = grade === 'flight' ? (h => h ? '\n\n' + h : '')(core.dbHints(prompt)) : '';
  return core.contextLine() + hints + '\n\nRequest: ' + prompt;
}
export function systemFor(grade){ core.settings.grade = grade; return core.activeSystemPrompt(); }
export const parseCode = (text) => core.parseCode(text || '');

// ---------------------------------------------------------------------------------------------
// provider check: is this endpoint usable for PartForge, end to end?
//   1. models  — the key works and lists what it can call (and whether the chosen model is there)
//   2. chat    — a one-line completion with the app's request shape (catches 400s on max_tokens,
//                the system/developer role, an unknown model id, quota)
//   3. design  — the app's own system prompt and first turn for a small, fully specified part;
//                the reply is parsed like the app parses it and checked by the app's gate
// Each step reports ok / error / ms; a later step still runs when an earlier optional one fails.
// ---------------------------------------------------------------------------------------------
import { check } from './partforge.mjs';

export const CHECK_PROMPT = {
  hobby: 'A flat spacer plate 40 x 40 x 5 mm with one 6.6 mm through hole at its centre. Nothing else.',
  flight: 'A 6061-T6 spacer plate 40 x 40 x 5 mm, machined, with one 6.6 mm through hole at its centre for an M6 bolt. Nothing else.',
};

export async function providerCheck(conn, { grade = 'hobby', prompt, design = true } = {}){
  const steps = {}, t0 = performance.now();
  const step = async (name, fn) => {
    try { steps[name] = { ok: true, ...(await fn()) }; }
    catch(err){ steps[name] = { ok: false, error: String(err && (err.name === 'TimeoutError' ? 'timed out' : err.message) || err).slice(0, 400) }; }
    return steps[name];
  };
  const models = await step('models', async () => {
    const { ids, ms } = await listModels(conn);
    if(!conn.model && ids.length) conn.model = ids[0];
    return { ms, count: ids.length, model_listed: conn.model ? (ids.length ? ids.includes(conn.model) : null) : null, sample: ids.slice(0, 8) };
  });
  if(!conn.model) return { endpoint: conn.kind, base: conn.base, model: null, steps, verdict: 'no_model', advice: 'pass --model (the endpoint did not list any)', ms: Math.round(performance.now() - t0) };
  const ping = await step('chat', async () => {
    const r = await chat(conn, 'You are a terse assistant.', [{ role: 'user', content: 'Reply with the single word OK.' }], { maxTokens: 400, timeoutMs: 60000 });
    return { ms: r.ms, reply: r.text.trim().slice(0, 60), tokens_out: r.tokens_out };
  });
  if(design && ping.ok) await step('design', async () => {
    const r = await chat(conn, systemFor(grade), [{ role: 'user', content: firstTurn(prompt || CHECK_PROMPT[grade], grade) }], { maxTokens: grade === 'flight' ? 16000 : 9000 });
    const code = parseCode(r.text);
    if(!code) return { ok: false, ms: r.ms, tokens_out: r.tokens_out, error: 'the reply had no ```openscad block — the app would show "no code in the reply"', reply_head: r.text.slice(0, 200) };
    const env = await check(code, { grade, timeoutMs: 120000 });
    const v = env.value || {};
    return { ok: env.ok && v.verdict === 'pass', ms: r.ms, tokens_out: r.tokens_out, verdict: env.refusal ? env.refusal.code : v.verdict,
      size_mm: v.geometry ? v.geometry.size_mm : null, fails: (v.fails || []).map(f => f.split(':')[0]).slice(0, 6), code_chars: code.length };
  });
  const s = steps, verdict = !s.chat || !s.chat.ok ? 'unusable' : !design ? 'reachable' : s.design && s.design.ok ? 'works' : 'reachable_but_design_failed';
  return { endpoint: conn.kind, base: conn.base, model: conn.model, cors_in_browser: conn.cors === 'yes' ? 'verified' : 'unverified', steps, verdict, ms: Math.round(performance.now() - t0) };
}

// ---------------------------------------------------------------------------------------------
// design: the app's Generate loop, headless — any model designs, PartForge checks, the model gets
// the app's own retry prompt for every failure, up to the app's retry budget.
//   * the retry message is retryPromptFor(g, a) — the text the app sends, measured numbers and all
//   * the budget is gateRetryBudget: 2 retries, plus one per declared SPEC part, capped at 6
//   * the contract floor: the first candidate's declaration count is a floor; a later candidate
//     that declares LESS (drops a SPEC entry to silence a check) is never chosen as the result
//   * a reply with no code block gets one plain request for the full file, as a retry
// The best candidate is the first that passes, else the one with fewest failures above the floor.
// ---------------------------------------------------------------------------------------------
const declaredScore = (v) => v && v.declared ? Object.values(v.declared).reduce((a, b) => a + b, 0) : 0;

export async function design(conn, prompt, { grade = 'hobby', maxRetries, onAttempt, effort, search = true } = {}){
  const t0 = performance.now(), system = systemFor(grade), attempts = [];
  const messages = [{ role: 'user', content: firstTurn(prompt, grade) }];
  let best = null, floor = null, budget = maxRetries ?? 2, tokensOut = 0, modelMs = 0, checkMs = 0;
  // As the app does on Claude: the web-search tool on the first attempt (unless turned off), never
  // on a retry, which already has the measurements. Off, the tool block is not sent at all.
  if(conn.kind === 'anthropic'){ core.settings.provider = 'anthropic'; core.settings.search = !!search; }
  for(let n = 1; n <= 1 + budget; n++){
    let r;
    // a flight-grade file from a thinking model can take minutes to write
    try { r = await chat(conn, system, messages, { maxTokens: grade === 'flight' ? 16000 : 9000, timeoutMs: grade === 'flight' ? 420000 : 240000,
      effort, search: conn.kind === 'anthropic' && !!search && n === 1 }); }
    catch(err){ attempts.push({ n, verdict: 'api_error', error: String(err.message || err).slice(0, 300) }); onAttempt && onAttempt(attempts.at(-1)); break; }
    tokensOut += r.tokens_out || 0; modelMs += r.ms || 0;
    messages.push({ role: 'assistant', content: r.text });
    // PF_TRANSCRIPT=file.jsonl keeps every reply, for seeing what a model actually sent
    if(process.env.PF_TRANSCRIPT) (await import('node:fs')).appendFileSync(process.env.PF_TRANSCRIPT, JSON.stringify({ model: conn.model, n, ms: r.ms, tokens_out: r.tokens_out, text: r.text }) + '\n');
    const code = parseCode(r.text);
    if(!code){
      attempts.push({ n, verdict: 'no_code', ms: r.ms });
      messages.push({ role: 'user', content: 'Your reply had no ```openscad code block. Return the FULL OpenSCAD file in one ```openscad block, nothing else.' });
      onAttempt && onAttempt(attempts.at(-1));
      continue;
    }
    const tc = performance.now();
    const env = await check(code, { grade, timeoutMs: 180000 });
    const check_ms = Math.round(performance.now() - tc); checkMs += check_ms;
    const v = env.value || {};
    const score = declaredScore(v);
    if(floor === null && v.verdict !== 'render_error') floor = score;
    const below = floor !== null && score < floor;
    const a = { n, verdict: env.refusal ? env.refusal.code : v.verdict, fails: (v.fails || []).length, first_fail: (v.fails || [])[0] ? v.fails[0].split(':')[0] : null,
      declared: score, below_floor: below, ms: r.ms, tokens_out: r.tokens_out, check_ms };
    attempts.push(a); onAttempt && onAttempt(a);
    // the app's budget once the first candidate's declaration is known
    if(n === 1 && maxRetries == null && v.spec) budget = core.gateRetryBudget({ spec: { parts: v.spec.parts || [] } });
    const candidate = { code, env, a };
    if(a.verdict === 'pass' && !below){ best = candidate; break; }
    // only a measured verdict can be chosen: a timeout or render error has "0 failures" because it was never checked
    if(!below && a.verdict === 'fail' && (!best || a.fails < best.a.fails)) best = candidate;
    const retry = v.verdict === 'render_error'
      ? `The code did not render. The OpenSCAD engine said:\n${v.error}\n\nFix it and return the FULL corrected file.`
      : v.retry_prompt || 'Fix the failures and return the FULL corrected file.';
    messages.push({ role: 'user', content: below ? retry + `\n\nThis version declares less than your first one (${score} checks against ${floor}). Restore every declaration; removing one does not fix the part.` : retry });
  }
  const passed = !!(best && best.a.verdict === 'pass');
  const ms = Math.round(performance.now() - t0);
  return {
    ok: true, tool: 'design', value: {
      verdict: passed ? 'pass' : best ? 'fail' : 'no_part', endpoint: conn.kind, model: conn.model, grade,
      attempts, chosen: best ? best.a.n : null, fails: best ? best.env.value.fails : [], code: best ? best.code : null,
      tokens_out: tokensOut, effort: effort || 'default', search: conn.kind === 'anthropic' ? !!search : false,
      // where the wait went: the model's replies, PartForge's checks, and the whole loop (envelope ms)
      model_ms: modelMs, check_ms: checkMs,
    },
    confidence: 'measured', provenance: [{ source: 'PartForge app checks, extracted from index.html' }, { source: `${conn.kind} ${conn.model}` }],
    assumptions: ['the model was sent the app\'s system prompt, first turn and retry prompts; questions were turned off'],
    validity_envelope: 'a pass means the part matches what its own file declares, not that the declaration suits the job',
    summary: passed ? `PASS on attempt ${best.a.n} of ${attempts.length} — ${conn.kind} ${conn.model}`
      : best ? `FAIL after ${attempts.length} attempt(s) — best was attempt ${best.a.n} with ${best.a.fails} failure(s): ${best.a.first_fail}` : `No usable part after ${attempts.length} attempt(s)`,
    view_url: best ? best.env.view_url : undefined, ms,
  };
}

// ---------------------------------------------------------------------------------------------
// speedBench: which setting designs faster, and at what pass rate. Every bench prompt of the grade
// (the app's own ?bench=1 cases, extracted unedited) goes through design() once per configuration,
// interleaved prompt by prompt so each configuration meets the same prompts at about the same time
// of day, `repeats` times over. A setting that answers sooner but fails more often shows up as more
// attempts and a longer time per design, which is the number that matters.
// configs: [{ conn, effort, label }]. onRun(row) sees each design as it finishes.
// ---------------------------------------------------------------------------------------------
const pct = (xs, p) => { if(!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };
export async function speedBench(configs, { grade = 'flight', cases, repeats = 1, search = true, onRun } = {}){
  const all = grade === 'flight' ? core.BENCH_FLIGHT : core.BENCH;
  const set = cases && cases.length ? all.filter(c => cases.includes(c.id)) : all;
  const rows = [];
  for(let rep = 1; rep <= repeats; rep++) for(const c of set) for(const cfg of configs){
    const r = await design(cfg.conn, c.p, { grade, effort: cfg.effort, search });
    const v = r.value;
    const row = { rep, case: c.id, config: cfg.label, verdict: v.verdict, attempts: v.attempts.length, first_try: v.chosen === 1 && v.verdict === 'pass',
      ms: r.ms, model_ms: v.model_ms, check_ms: v.check_ms, tokens_out: v.tokens_out,
      api_error: v.attempts.some(a => a.verdict === 'api_error') ? v.attempts.find(a => a.verdict === 'api_error').error : undefined };
    rows.push(row); onRun && onRun(row);
  }
  const summary = configs.map(cfg => {
    const mine = rows.filter(r => r.config === cfg.label), ok = mine.filter(r => !r.api_error);
    const secs = ok.map(r => r.ms / 1000);
    return { config: cfg.label, designs: mine.length, api_errors: mine.length - ok.length,
      pass: ok.filter(r => r.verdict === 'pass').length, first_try: ok.filter(r => r.first_try).length,
      p50_s: pct(secs, 0.5), p90_s: pct(secs, 0.9),
      model_s_mean: ok.length ? ok.reduce((a, r) => a + r.model_ms, 0) / ok.length / 1000 : null,
      tokens_out_mean: ok.length ? Math.round(ok.reduce((a, r) => a + r.tokens_out, 0) / ok.length) : null,
      attempts_mean: ok.length ? ok.reduce((a, r) => a + r.attempts, 0) / ok.length : null };
  });
  return { grade, cases: set.map(c => c.id), repeats, configs: configs.map(c => c.label), rows, summary };
}
