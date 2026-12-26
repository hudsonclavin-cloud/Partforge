// The Featherweight page (featherweight.html), as a person plays it. The rules and the server are tested on their
// own in tests/featherweight.test.mjs; this checks what only the page can get wrong:
//   - nothing scrolls sideways, also when the clipboard is missing and the code is printed instead;
//   - on touch screens every control is a 44 px target;
//   - Trim alone does not beat the bot, however often it is pressed, stopped and pressed again;
//   - choosing a puzzle by keyboard keeps the focus, and the board says where its cursor is;
//   - with a puzzle server: the server's own copy of the puzzle is played, a good shape is sent and answered, a busy
//     server does not lose it, and the page never says a boost was paid that it cannot hand over.
// Starts crowd/server.mjs --dev on a free port with a throwaway data folder.
//   node featherweight.mjs        (after the setup in README.md: npm install playwright)
// tests/run.mjs runs it when Playwright and a Chromium are available. Exit 0 pass, 1 fail, 3 no browser.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = fileURLToPath(new URL('../..', import.meta.url)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feather-'));
const pack = JSON.parse(fs.readFileSync(path.join(root, 'crowd', 'puzzles.json'), 'utf8')), first = structuredClone(pack.puzzles[0]);
first.limits.defl_mm = 6; first.par.bot = 7.905;      // the same name as in the page, another question
fs.writeFileSync(path.join(dir, 'pack.json'), JSON.stringify({ ...pack, puzzles: [first] }));
const srv = spawn(process.execPath, ['crowd/server.mjs', '--dev', '--port', '0', '--data', path.join(dir, 'data'), '--pack', path.join(dir, 'pack.json')], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
const done = code => { srv.kill(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(code); };
const BASE = await new Promise((resolve, reject) => {
  srv.stdout.on('data', d => { const m = /http:\/\/[\d.]+:\d+/.exec(d); if(m) resolve(m[0]); });
  srv.once('exit', code => reject(new Error(`crowd/server.mjs exited ${code}`)));
});
const CHROME = process.env.PW_CHROME || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
let browser;
try { browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] }); }
catch(e){ console.log(`NO BROWSER: ${String(e.message).split('\n')[0]}\n  set PW_CHROME, or run \`npx playwright install chromium\` in tests/harness`); done(3); }
const problems = [], fail = (where, what) => problems.push(`${where}: ${what}`);

async function open(v, address = '/'){
  const ctx = await browser.newContext({ viewport: { width: v.width, height: v.height }, isMobile: v.touch, hasTouch: v.touch }), page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if(m.type() === 'error' && !/503/.test(m.text())) errors.push(m.text()); });
  await page.goto(BASE + address, { waitUntil: 'load' });
  return { ctx, page, press: s => page[v.touch ? 'tap' : 'click'](s), text: s => page.textContent(s), end: async () => { if(errors.length) fail(v.name, `errors on the page: ${errors.join(' | ')}`); await ctx.close(); } };
}
const trimmed = page => page.waitForFunction(() => document.querySelector('[data-a=trim]').textContent === 'Trim', null, { timeout: 60000 });

async function checkView(v){
  const { page, press, text, end } = await open(v);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if(!/buckling/.test(await text('#scope'))) fail(v.name, 'the scope notice does not say what is not checked');
  if(v.touch){
    const small = await page.evaluate(() => [...document.querySelectorAll('button, header a')].filter(e => e.checkVisibility()).map(e => [e.innerText.trim().slice(0, 20), e.getBoundingClientRect().height]).filter(r => r[1] < 43.5));
    if(small.length) fail(v.name, `under 44 px: ${JSON.stringify(small)}`);
  }
  // On the first puzzle: Trim to the end, then once more.
  await press('[data-a=trim]'); await trimmed(page);
  if(!/Same as the bot/.test(await text('[data-a=say]'))) fail(v.name, `after Trim the page says "${await text('[data-a=say]')}"`);
  await press('[data-a=trim]'); await trimmed(page);
  if(/beats the bot/.test(await text('[data-a=say]'))) fail(v.name, 'pressing Trim again beats the bot');
  // Stopped in the middle, the part goes back to what it was: otherwise the next Trim would beat the bot.
  await press('#list button:nth-child(6)');
  for(const ms of [150, 400, 900]){
    const before = await text('[data-a=g]'); await press('[data-a=trim]'); await page.waitForTimeout(ms);
    if(await text('[data-a=trim]') !== 'Stop'){ fail(v.name, 'Trim ended before it could be stopped: use a larger puzzle here'); break; }
    await press('[data-a=trim]'); if(await text('[data-a=g]') !== before) fail(v.name, `after Stop the part weighs ${await text('[data-a=g]')}, not ${before}`);
  }
  // Its result code must not widen the page.
  await press('#copy'); if(!/^FW1\./.test(await text('#note'))) fail(v.name, 'without a clipboard the result code is not shown');
  if(await overflow() > 0) fail(v.name, `the page scrolls sideways by ${await overflow()} px`);
  await end();
}

async function checkKeyboard(){
  const v = { name: 'keyboard', width: 1000, height: 800, touch: false }, { page, text, end } = await open(v);
  await page.focus('#list button:nth-child(2)'); await page.keyboard.press('Enter');
  const at = await page.evaluate(() => document.activeElement.textContent); if(!/^Shelf bracket/.test(at)) fail(v.name, `after choosing a puzzle the focus is on "${at.slice(0, 30)}"`);
  await page.focus('[data-a=cv]'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  if(!/^Column \d+, row \d+: kept\. Cut\.$/.test(await text('[data-a=where]'))) fail(v.name, `the cursor is announced as "${await text('[data-a=where]')}"`);
  await page.keyboard.press('Space'); if(!/: empty\. Cut\.$/.test(await text('[data-a=where]'))) fail(v.name, 'cutting a cell is not announced');
  await page.keyboard.press('x'); if(!/Add\.$/.test(await text('[data-a=where]'))) fail(v.name, 'switching to Add is not announced');
  await end();
}

async function checkServer(){
  const v = { name: 'with a server', width: 1000, height: 800, touch: false }, { page, press, text, end } = await open(v, `/?server=${encodeURIComponent(BASE)}`);
  await page.waitForFunction(() => /from the server/.test(document.querySelector('#note').textContent));
  if(await page.isVisible('#list')) fail(v.name, 'the list is shown although the server chooses the puzzle');
  if(!await page.isVisible('#next')) fail(v.name, 'there is no button for the next puzzle');
  if(!/research/.test(await text('#served'))) fail(v.name, 'the page does not say what happens to the answers');
  if(await page.evaluate(() => window.__feather.puzzle.limits.defl_mm) !== 6) fail(v.name, 'the page plays its own copy of the puzzle, not the one the server sent');
  await press('[data-a=trim]'); await trimmed(page); await page.waitForTimeout(3000);
  await page.route('**/v1/submit', r => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"too many answers are waiting"}' }), { times: 1 });
  await press('#send'); await page.waitForFunction(() => /too many answers are waiting/.test(document.querySelector('#note').textContent));
  if(await page.isDisabled('#send')) fail(v.name, 'after a busy server the shape cannot be sent again');
  await press('#send'); if(!await page.isDisabled('#next')) fail(v.name, 'the next puzzle can be asked for while an answer is being checked');
  await page.waitForFunction(() => /^Checked|found|Refused/.test(document.querySelector('#note').textContent));
  const note = await text('#note'); if(!/earns a 30 minute boost in a partner game\. This page is not connected to one/.test(note)) fail(v.name, `the answer reads "${note}"`);
  await end();
}

async function checkServerDown(){
  const v = { name: 'server down', width: 1000, height: 800, touch: false }, { page, text, ctx } = await open(v, '/?server=http%3A%2F%2F127.0.0.1%3A9');
  await page.waitForFunction(() => /did not answer/.test(document.querySelector('#note').textContent));
  if(!await page.isVisible('#list')) fail(v.name, 'without the server the other puzzles cannot be reached');
  await ctx.close();
}

await Promise.all([checkServerDown(), checkView({ name: 'phone 320', width: 320, height: 640, touch: true }), checkView({ name: 'desktop 1280', width: 1280, height: 900, touch: false }), checkKeyboard(), checkServer()].map(p => p.catch(e => fail('run', e.message.split('\n')[0]))));
await browser.close();
console.log(problems.length ? `FAIL\n  ${problems.join('\n  ')}` : 'PASS: Featherweight at 320 and 1280 px, by keyboard, and with a puzzle server');
done(problems.length ? 1 : 0);
