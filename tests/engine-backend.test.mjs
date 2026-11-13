// Which geometry kernel renders, and what happens when it cannot. openscad-wasm's renderToStl passes
// no flags, so PartForge always ran OpenSCAD's default kernel, CGAL; renderManifoldFirst (index.html)
// asks for Manifold and falls back to CGAL. The browser worker is built from that function's own
// source and headless/render-worker.mjs carries a copy, so the two must stay identical, nothing may
// call renderToStl behind its back, and the fallback must retry only what Manifold could not do.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = f => readFileSync(new URL(f, import.meta.url), 'utf8');
const app = read('../index.html'), worker = read('../headless/render-worker.mjs');
// a function's text, braces balanced
function fnText(src, name){
  const a = src.indexOf(`async function ${name}(`);
  assert.ok(a >= 0, `${name} is defined`);
  let d = 0;
  for(let i = src.indexOf('{', a); i < src.length; i++){
    if(src[i] === '{') d++;
    else if(src[i] === '}' && --d === 0) return src.slice(a, i + 1);
  }
  assert.fail(`${name} has unbalanced braces`);
}
const fn = fnText(app, 'renderManifoldFirst');
const load = () => vm.runInNewContext(`(${fn})`, { performance });

test('the app and the headless worker render through the same function', () => {
  assert.equal(fnText(worker, 'renderManifoldFirst'), fn, 'headless/render-worker.mjs carries index.html\'s renderManifoldFirst verbatim');
  assert.match(app, /const workerSrc = `\n\$\{renderManifoldFirst\}\n/, 'the browser worker is built from the function\'s own source');
  assert.match(fnText(app, 'mainThreadRender'), /renderManifoldFirst\(m, code, logs\)/, 'the main-thread fallback uses it too');
  assert.match(worker, /await renderManifoldFirst\(m, code, logs\)/);
  // nothing renders around it: renderToStl passes no flags, so it would quietly bring back CGAL
  const code = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  for(const [name, src] of [['index.html', app], ['headless/render-worker.mjs', worker], ['headless/prelude.mjs', read('../headless/prelude.mjs')]])
    assert.doesNotMatch(code(src), /renderToStl\s*\(/, `${name} calls renderToStl`);
});

// A scripted engine: each instance records its arguments and answers as the script says.
function fakeEngine(answers){
  const calls = [];
  return { calls, createOpenSCAD: async ({ print }) => ({ getInstance: () => {
    let args;
    return { FS: { writeFile(){}, readFile(){ const a = answers[args[1]]; if(!a || !a.stl) throw new Error('ENOENT'); return a.stl; } },
      callMain(x){ args = x; calls.push(x); for(const l of (answers[x[1]] || {}).log || []) print(l);
        if(answers[x[1]]?.crash) throw new Error(answers[x[1]].crash);
        return answers[x[1]]?.stl ? 0 : 1; } };
  } }) };
}

test('Manifold first; CGAL only for what Manifold could not render', async () => {
  const run = async (answers) => { const m = fakeEngine(answers), logs = [], t = {}; const stl = await load()(m, 'cube(1);', logs, t); return { stl, t, logs, backends: m.calls.map(c => c[1]) }; };
  let r = await run({ '--backend=Manifold': { stl: 'solid facet' } });
  assert.deepEqual(r.backends, ['--backend=Manifold'], 'a good render is one Manifold run');
  assert.equal(r.stl, 'solid facet'); assert.equal(r.t.backend, 'Manifold');
  assert.deepEqual(r.t.instMs >= 0 && r.t.renderMs >= 0, true);

  r = await run({ '--backend=Manifold': { log: ['ERROR: CGAL-only feature (invented for this test)'] }, '--backend=CGAL': { stl: 'solid facet cgal' } });
  assert.deepEqual(r.backends, ['--backend=Manifold', '--backend=CGAL'], 'a Manifold failure is retried with CGAL');
  assert.equal(r.stl, 'solid facet cgal'); assert.equal(r.t.backend, 'CGAL');
  assert.ok(r.logs.some(l => /rendering again with CGAL/.test(l)), 'and the log says so');

  r = await run({ '--backend=Manifold': { crash: 'RuntimeError: unreachable' }, '--backend=CGAL': { stl: 'solid facet cgal' } });
  assert.deepEqual(r.backends, ['--backend=Manifold', '--backend=CGAL'], 'a Manifold crash is retried with CGAL too');
  assert.equal(r.stl, 'solid facet cgal');
  assert.ok(r.logs.some(l => /^ERROR: the engine stopped under Manifold: RuntimeError: unreachable/.test(l)), 'and the crash is in the log as an error line');

  r = await run({ '--backend=Manifold': { log: ['Current top level object is empty.'] } });
  assert.deepEqual(r.backends, ['--backend=Manifold'], 'an empty object is empty under both kernels: no retry');
  assert.equal(r.stl, '');
  r = await run({ '--backend=Manifold': { log: ['ERROR: Parser error: syntax error in file /input.scad, line 2'] } });
  assert.deepEqual(r.backends, ['--backend=Manifold'], 'a parser error fails both kernels: no retry');
  r = await run({ '--backend=Manifold': {}, '--backend=CGAL': {} });
  assert.deepEqual([r.stl, r.backends.length], ['', 2], 'when both fail, the result is empty and the log carries both runs');
});

const engine = new URL('../headless/node_modules/openscad-wasm/openscad.js', import.meta.url);
test('with the real engine: Manifold renders, an empty object is not retried', { skip: !existsSync(engine) && 'headless/ is not npm-installed' }, async () => {
  const m = await import(engine);
  let logs = [], t = {};
  const stl = await load()(m, 'difference(){ cube(10); cylinder(d=4, h=30, $fn=32); }', logs, t);
  assert.match(stl, /facet/);
  assert.equal(t.backend, 'Manifold');
  logs = []; t = {};
  assert.equal(await load()(m, 'intersection(){ cube(1); translate([5,0,0]) cube(1); }', logs, t), '');
  assert.equal(t.backend, 'Manifold', 'an empty intersection is not sent to CGAL');
  assert.ok(logs.some(l => /top level object is empty/i.test(l)));
});
