// The model-speed controls, end to end on the real app with the Anthropic API intercepted:
//   - the thinking-effort setting sends nothing at its default (the model's own effort, today's
//     behaviour) and output_config.effort when chosen;
//   - only for Claude: the setting is disabled for the OpenAI-compatible provider, whose request
//     carries no effort;
//   - the current models are offered, and Haiku 5.5 gets the dynamic-filtering search tool;
//   - every model call is timed (window.__pfModelTimings) and the Settings line says how long the
//     session waited for the model.
//   node server.mjs 8765 &   then   node model-speed.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ executablePath: process.env.PW_CHROME || '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
let fail = 0;
const check = (n, ok, d) => { if(!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${ok ? '' : ' — ' + d}`); };

const page = await browser.newPage();
const errs = []; page.on('pageerror', e => errs.push(e.message));
const bodies = [];
const reply = (text) => JSON.stringify({ content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], stop_reason: 'end_turn',
  usage: { input_tokens: 1200, output_tokens: 3400, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } });
await page.route('https://api.anthropic.com/**', async r => { bodies.push({ url: r.request().url(), body: JSON.parse(r.request().postData() || '{}') });
  await new Promise(res => setTimeout(res, 120));   // a measurable wait
  return r.fulfill({ status: 200, contentType: 'application/json', body: reply('QUESTIONS\n- what size?') }); });
await page.route('https://api.openai.com/**', r => { bodies.push({ url: r.request().url(), body: JSON.parse(r.request().postData() || '{}') });
  return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'QUESTIONS\n- what size?' } }], usage: { prompt_tokens: 10, completion_tokens: 20 } }) }); });
await page.goto('http://127.0.0.1:8765/', { waitUntil: 'load' });
await page.waitForFunction(() => window.__pf && window.__pf.viewerReady, null, { timeout: 60000 });

// 1. the default sends no effort field: the model's own default, as before this setting existed
const out1 = await page.evaluate(async () => {
  const pf = window.__pf;
  pf.settings.provider = 'anthropic'; pf.settings.key = 'sk-ant-test'; pf.settings.base = 'https://api.anthropic.com'; pf.settings.model = 'claude-sonnet-5';
  pf.settings.effort = ''; pf.settings.search = true;
  await pf.callClaude('a 98 mm motor retainer');
  return { timings: window.__pfModelTimings || [] };   // absent if no call was ever timed
});
check('at the default, no effort field is sent', !('output_config' in bodies[0].body), JSON.stringify(bodies[0].body.output_config));
check('the call is timed, with its model, effort and output tokens', out1.timings.length === 1 && out1.timings[0].ms >= 100 && out1.timings[0].effort === 'default'
  && out1.timings[0].tokensOut === 3400 && out1.timings[0].model === 'claude-sonnet-5', JSON.stringify(out1.timings));

// 2. a chosen effort is sent, on Sonnet and on Haiku 5.5 (which also gets the filtering search tool)
await page.evaluate(async () => {
  const pf = window.__pf;
  pf.chat.length = 0;
  pf.settings.effort = 'medium';
  await pf.callClaude('a 98 mm motor retainer');
  pf.chat.length = 0;
  pf.settings.model = 'claude-haiku-5-5'; pf.settings.effort = 'low';
  await pf.callClaude('a 98 mm motor retainer');
});
check('effort "medium" is sent as output_config.effort', JSON.stringify(bodies[1].body.output_config) === '{"effort":"medium"}', JSON.stringify(bodies[1].body.output_config));
check('Haiku 5.5 takes effort too', JSON.stringify(bodies[2].body.output_config) === '{"effort":"low"}', JSON.stringify(bodies[2].body.output_config));
check('Haiku 5.5 gets the dynamic-filtering search tool', bodies[2].body.tools && bodies[2].body.tools[0].type === 'web_search_20260209', JSON.stringify(bodies[2].body.tools));

// 3. the Settings dialog: the control, its save, the model list, the time line, and Claude only
const ui = await page.evaluate(async () => {
  const pf = window.__pf, $ = id => document.getElementById(id);
  pf.settings.model = 'claude-sonnet-5'; pf.settings.effort = '';
  $('btnSettings').click();
  const r = { models: [...document.querySelectorAll('#modelList option')].map(o => o.value), stats: $('tokenStats').textContent, effortValue: $('setEffort').value, disabledForClaude: $('setEffort').disabled };
  $('setEffort').value = 'medium';
  $('setSave').click();
  r.saved = pf.settings.effort;
  $('btnSettings').click();
  $('setProvider').value = 'openai'; $('setProvider').dispatchEvent(new Event('change'));
  r.disabledForOpenAI = $('setEffort').disabled;
  $('setProvider').value = 'anthropic'; $('setProvider').dispatchEvent(new Event('change'));
  r.enabledAgain = !$('setEffort').disabled;
  document.querySelector('#dlgSettings').close();
  return r;
});
check('the current models are offered', ['claude-sonnet-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'].every(m => ui.models.includes(m)), ui.models.join(', '));
check('the dialog opens at the default, enabled for Claude', ui.effortValue === '' && !ui.disabledForClaude, JSON.stringify(ui));
check('Save keeps the chosen effort', ui.saved === 'medium', ui.saved);
check('the control is disabled for the OpenAI-compatible provider, and back for Claude', ui.disabledForOpenAI && ui.enabledAgain, JSON.stringify(ui));
check('the Settings line says how long the session waited for the model', /3 model calls, \d+\.\d s waiting for the model/.test(ui.stats), ui.stats);

// 4. the OpenAI-compatible provider never carries a Claude effort field
await page.evaluate(async () => {
  const pf = window.__pf;
  pf.chat.length = 0;
  pf.settings.provider = 'openai'; pf.settings.base = 'https://api.openai.com/v1'; pf.settings.key = 'sk-proj-test'; pf.settings.model = 'gpt-4o';
  pf.settings.effort = 'low';
  await pf.callClaude('a 98 mm motor retainer');
});
const oa = bodies.at(-1);
check('an OpenAI-compatible request carries no effort', /openai\.com/.test(oa.url) && !('output_config' in oa.body) && !('reasoning_effort' in oa.body), JSON.stringify(oa.body).slice(0, 200));
check('no page errors', errs.length === 0, errs.join('; '));

await browser.close();
console.log(fail ? `${fail} FAILED` : 'all passed');
process.exit(fail ? 1 : 0);
