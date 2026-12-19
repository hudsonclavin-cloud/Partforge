// The Load map page (load-map.html), as a browser shows it and as a person uses it. The solver is
// tested on its own in tests/load-map.test.mjs; this checks what only the page can get wrong:
//   - the scope notice (no buckling, not a sign-off) is on the first screen;
//   - Map → Remove → Open works end to end at the coarse setting, with no errors on the page;
//   - the result reports stiffness per kg above the thinned-plate 1.00× for the default bridge;
//   - the shape opens in the app as a hobby-grade file, in a new tab;
//   - on touch screens every control is a 44 px target; nothing scrolls sideways;
//   - the app links to the page from Help everywhere and from the header on wide screens.
// Starts the repo's own server.mjs on a free port; needs no vendored engine.
//   node load-map.mjs        (after the setup in README.md: npm install playwright)
// tests/run.mjs runs it when Playwright and a Chromium are available. Exit 0 pass, 1 fail, 3 no browser.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = fileURLToPath(new URL('../..', import.meta.url));
const srv = spawn(process.execPath, ['server.mjs'], { cwd: root, env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
const port = await new Promise((resolve, reject) => {
  srv.stdout.once('data', d => resolve(+String(d).match(/127\.0\.0\.1:(\d+)/)[1]));
  srv.once('exit', code => reject(new Error(`server.mjs exited ${code}`)));
});
const BASE = `http://127.0.0.1:${port}/`;
const CHROME = process.env.PW_CHROME || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
let browser;
try { browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] }); }
catch(e){ srv.kill(); console.log(`NO BROWSER: ${String(e.message).split('\n')[0]}\n  set PW_CHROME, or run \`npx playwright install chromium\` in tests/harness`); process.exit(3); }
const problems = [];
const fail = (where, what) => problems.push(`${where}: ${what}`);

const VIEWS = [
  { name: 'phone 320', width: 320, height: 640, touch: true },
  { name: 'tablet 768', width: 768, height: 1024, touch: true },
  { name: 'desktop 1280', width: 1280, height: 900, touch: false },
];

async function checkView(v){
  const ctx = await browser.newContext({ viewport: { width: v.width, height: v.height }, isMobile: v.touch, hasTouch: v.touch });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if(m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + 'load-map.html', { waitUntil: 'load' });
  const at = v.name;
  const press = sel => page[v.touch ? 'tap' : 'click'](sel);

  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if(await overflow() > 0) fail(at, `the page scrolls sideways by ${await overflow()} px`);
  const scope = await page.evaluate(() => {
    const el = document.getElementById('scope'), r = el.getBoundingClientRect();
    return { shown: el.checkVisibility({ opacityProperty: true, visibilityProperty: true }), top: r.top, text: el.innerText };
  });
  if(!scope.shown || scope.top > v.height) fail(at, `the scope notice is not on the first screen (top ${Math.round(scope.top)} px)`);
  if(!/buckling/.test(scope.text) || !/not a structural sign-off/.test(scope.text)) fail(at, 'the scope notice does not say what it does not check');

  if(v.touch){
    const small = await page.evaluate(() => [...document.querySelectorAll('button, select, input, header a')]
      .filter(el => el.checkVisibility()).map(el => ({ id: el.id || el.innerText.trim().slice(0, 20), h: el.getBoundingClientRect().height }))
      .filter(r => r.h < 43.5));
    for(const s of small) fail(at, `"${s.id}" is ${Math.round(s.h)} px tall`);
  }

  // Map, then remove, at the coarse setting.
  await page.selectOption('#res', '20');
  await press('#mapBtn');
  await page.waitForFunction(() => /solved/.test(document.getElementById('status').textContent), null, { timeout: 30000 });
  if(!(await page.isDisabled('#openBtn'))) fail(at, 'the open button is enabled before anything was removed');
  await press('#optBtn');
  try {
    await page.waitForFunction(() => /converged|iteration limit|stopped/.test(document.getElementById('status').textContent), null, { timeout: 120000 });
  } catch { fail(at, `removal did not finish: "${await page.textContent('#status')}"`); }
  const res = await page.evaluate(() => {
    const rows = Object.fromEntries([...document.querySelectorAll('#results tr')].map(tr => [tr.querySelector('th')?.innerText, [...tr.querySelectorAll('td')].map(td => td.innerText)]));
    return { perKg: parseFloat((rows['Stiffness per kg'] || [])[1]), kept: parseFloat((rows['Material kept'] || [])[1]), explain: document.getElementById('explain').innerText };
  });
  if(!(res.perKg > 1)) fail(at, `stiffness per kg is ${res.perKg}×, not above a thinned plate`);
  if(!(res.kept > 20 && res.kept < 45)) fail(at, `kept ${res.kept}% of the material with 35% asked`);
  if(!/buckl/i.test(res.explain)) fail(at, 'the result does not warn about buckling');
  if(await page.isDisabled('#openBtn')) fail(at, 'the open button stays disabled after a good result');
  if(await overflow() > 0) fail(at, `after a run the page scrolls sideways by ${await overflow()} px`);

  // The shape opens in the app, in a new tab, as a hobby-grade part.
  const [tab] = await Promise.all([ctx.waitForEvent('page'), press('#openBtn')]);
  await tab.waitForLoadState('domcontentloaded');
  if(!/index\.html#c=.+&g=hobby$/.test(tab.url())) fail(at, `the open button went to ${tab.url().slice(0, 80)}`);
  await tab.waitForFunction(() => /\/\/ PART: .+\n\/\/ KIND: mechanical/.test(document.getElementById('code')?.value || ''), null, { timeout: 15000 })
    .catch(() => fail(at, 'the opened app does not hold the plate’s code'));
  await tab.close();
  if(errors.length) fail(at, `errors on the page: ${errors.join(' | ')}`);

  // The app links to it: Help everywhere, the header on wide screens, without wrapping the subtitle.
  const app = await ctx.newPage();
  const appErrors = [];
  app.on('pageerror', e => appErrors.push(e.message));
  await app.goto(BASE, { waitUntil: 'domcontentloaded' });
  const headerShown = await app.isVisible('header a.loadmap');
  if(headerShown !== (v.width >= 1180)) fail(at, `the header link is ${headerShown ? 'shown' : 'hidden'} at ${v.width} px`);
  if(await app.evaluate(() => document.querySelector('header .sub').getBoundingClientRect().height > 20 && window.innerWidth >= 1000)) fail(at, 'the header links wrap the subtitle');
  if((await app.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) > 0) fail(at, 'the app scrolls sideways');
  await app[v.touch ? 'tap' : 'click']('#btnHelp');
  const link = app.locator('#dlgHelp a[href="load-map.html"]');
  await link.scrollIntoViewIfNeeded();
  const lb = await link.boundingBox();
  if(v.touch && lb.height < 43.5) fail(at, `the Help link is ${Math.round(lb.height)} px tall`);
  const [t2] = await Promise.all([ctx.waitForEvent('page'), link[v.touch ? 'tap' : 'click']()]);
  await t2.waitForLoadState('domcontentloaded');
  if(!/load-map\.html$/.test(t2.url())) fail(at, `Help opened ${t2.url()}`);
  if(appErrors.length) fail(at, `errors in the app: ${appErrors.join(' | ')}`);
  console.log(`${at}: checked (per kg ${res.perKg}×, kept ${res.kept}%)`);
  await ctx.close();
}
await Promise.all(VIEWS.map(v => checkView(v).catch(e => fail(v.name, `the probe itself failed: ${e.message.split('\n')[0]}`))));

await browser.close(); srv.kill();
console.log(problems.length ? 'FAIL\n  ' + problems.join('\n  ') : 'PASS');
process.exit(problems.length ? 1 : 0);
