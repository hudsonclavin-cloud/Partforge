// tests/load-map.test.mjs — the Load map's solver (load-map.html, TOPO-BEGIN…TOPO-END), extracted
// unedited and checked against closed-form answers and against the claims the page makes:
//   node --test tests/load-map.test.mjs      (also picked up by node tests/run.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const page = fs.readFileSync(path.join(here, '..', 'load-map.html'), 'utf8');
const app = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
function block(src, name){
  const a = src.indexOf(`/* ${name}-BEGIN */`), b = src.indexOf(`/* ${name}-END */`);
  assert.ok(a >= 0 && b > a, `${name}-BEGIN/END markers`);
  return src.slice(a, b);
}
const build = path.join(here, '.build');
fs.mkdirSync(build, { recursive: true });
fs.writeFileSync(path.join(build, 'load-map-topo.js'), block(page, 'TOPO') +
  '\nexport { TOPO_MATERIALS, topoKE, topoMesh, topoSolve, topoProblem, topoAnalyze, topoStress, topoGravity, topoOptimize, topoThreshold, topoBestCut, topoMeasure, topoToScad };\n');
fs.writeFileSync(path.join(build, 'load-map-eng.js'), block(app, 'ENG') + '\nexport { FLIGHT_MATERIALS };\n');
const T = await import(pathToFileURL(path.join(build, 'load-map-topo.js')).href);
const { FLIGHT_MATERIALS } = await import(pathToFileURL(path.join(build, 'load-map-eng.js')).href);

const AL = { E_MPa: 68900, nu: 0.33, t_mm: 10 };
const ones = prob => new Float64Array(prob.mesh.nel).fill(1);
const drain = gen => { let r; do { r = gen.next(); } while(!r.done); return r.value; };

test('materials are the app’s own numbers (name, E, density, yield)', () => {
  for(const [id, m] of Object.entries(T.TOPO_MATERIALS)){
    const f = FLIGHT_MATERIALS[id];
    assert.ok(f, `${id} is in index.html FLIGHT_MATERIALS`);
    assert.equal(m.name, f.name, id);
    assert.equal(m.E_GPa, f.E, `${id} E`);
    assert.equal(m.den, f.den, `${id} density`);
    assert.equal(m.sy, f.sy, `${id} yield`);
    assert.ok(m.nu > 0.2 && m.nu < 0.5, `${id} Poisson ratio is physical`);
  }
});

test('a bar in tension stretches exactly F·L/(E·A)', () => {
  const prob = T.topoProblem({ preset: 'bar', span_mm: 200, depth_mm: 20, load_N: 5000, resolution: 4 });
  const { u } = T.topoAnalyze(prob, ones(prob), AL);
  const { mesh } = prob, exact = 5000 * 200 / (AL.E_MPa * 20 * AL.t_mm);
  for(let iy = 0; iy <= mesh.nely; iy++){
    const ux = u[2 * mesh.node(mesh.nelx, iy)];
    assert.ok(Math.abs(ux / exact - 1) < 1e-9, `node ${iy}: ${ux} vs ${exact}`);
  }
});

test('a cantilever converges to Timoshenko beam theory as the mesh refines', () => {
  // L/H = 10, tip load spread over the middle of the free end. Euler–Bernoulli plus shear (κ = 5/6).
  const L = 1000, H = 100, P = 1000, { E_MPa: E, nu, t_mm: t } = AL;
  const I = t * H ** 3 / 12, G = E / (2 * (1 + nu));
  const exact = P * L ** 3 / (3 * E * I) + P * L / ((5 / 6) * G * t * H);
  const ratios = [4, 8, 16].map(res => {
    const prob = T.topoProblem({ preset: 'cantilever', span_mm: L, depth_mm: H, load_N: P, resolution: res });
    const { u } = T.topoAnalyze(prob, ones(prob), AL);
    const tip = -u[2 * prob.mesh.node(prob.mesh.nelx, Math.round(prob.mesh.nely / 2)) + 1];
    return tip / exact;
  });
  assert.ok(ratios[0] < ratios[1] && ratios[1] < ratios[2], `monotone convergence ${ratios}`);
  assert.ok(Math.abs(ratios[2] - 1) < 0.01, `within 1% at 16 through the depth: ${ratios[2]}`);
});

test('removing material from a design never makes it stiffer under a fixed load', () => {
  const prob = T.topoProblem({ preset: 'mbb', span_mm: 600, depth_mm: 200, load_N: 1e4, resolution: 10 });
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const x = new Float64Array(prob.mesh.nel).map(() => 0.3 + 0.7 * rnd());
  let c = T.topoAnalyze(prob, x, AL).c;
  for(let k = 0; k < 5; k++){
    for(let e = 0; e < x.length; e++) if(rnd() < 0.2) x[e] *= 0.7;
    const c2 = T.topoAnalyze(prob, x, AL).c;
    assert.ok(c2 >= c * (1 - 1e-9), `compliance ${c2} < ${c} after removing material`);
    c = c2;
  }
});

test('a symmetric bridge under a symmetric load deflects symmetrically', () => {
  for(const preset of ['bridge_top', 'bridge_bottom']){
    const prob = T.topoProblem({ preset, span_mm: 1200, depth_mm: 400, load_N: 2e4, resolution: 12 });
    const { u } = T.topoAnalyze(prob, ones(prob), AL), { mesh } = prob;
    let worst = 0, scale = 0;
    for(let ix = 0; ix <= mesh.nelx; ix++) for(let iy = 0; iy <= mesh.nely; iy++){
      const a = u[2 * mesh.node(ix, iy) + 1], b = u[2 * mesh.node(mesh.nelx - ix, iy) + 1];
      worst = Math.max(worst, Math.abs(a - b)); scale = Math.max(scale, Math.abs(a));
    }
    assert.ok(worst < 1e-6 * scale, `${preset}: asymmetry ${worst} of ${scale}`);
  }
});

test('self-weight adds up to the structure’s weight', () => {
  const prob = T.topoProblem({ preset: 'bridge_top', span_mm: 1200, depth_mm: 400, load_N: 1, resolution: 12 });
  const x = new Float64Array(prob.mesh.nel).map((_, e) => (e % 3) / 2);
  const G = T.topoGravity(prob, x, 7.85, 10);
  const total = G.reduce((a, b) => a + b, 0);
  const mass_kg = x.reduce((a, b) => a + b, 0) * prob.mesh.h ** 2 * 10 * 7.85e-6;
  assert.ok(Math.abs(-total / (mass_kg * 9.80665) - 1) < 1e-12, `${-total} N vs ${mass_kg * 9.80665} N`);
});

// The page's headline number: per kilogram, the lightened shape beats the same plate thinned to
// the same mass (which scores exactly 1.00×, since a uniform plate's stiffness is linear in t).
test('the optimized shapes beat a plainly thinned plate, per kilogram, and keep to the budget', () => {
  const mat = T.TOPO_MATERIALS['6061-T6'];
  const cases = [
    { preset: 'bridge_top', span_mm: 1200, depth_mm: 400, load_N: 2e4, t_mm: 10 },
    { preset: 'bridge_bottom', span_mm: 1200, depth_mm: 400, load_N: 2e4, t_mm: 10 },
    { preset: 'cantilever', span_mm: 300, depth_mm: 150, load_N: 3000, t_mm: 6 },
    { preset: 'mbb', span_mm: 600, depth_mm: 200, load_N: 1e4, t_mm: 10 },
  ];
  for(const c of cases){
    const prob = T.topoProblem({ ...c, resolution: 20 });
    const opts = { volfrac: 0.35, E_MPa: mat.E_GPa * 1000, nu: mat.nu, t_mm: c.t_mm };
    const xPhys = drain(T.topoOptimize(prob, opts));
    const cut = T.topoBestCut(prob, xPhys, opts);
    const S = T.topoMeasure(prob, ones(prob), mat, c.t_mm, false), O = T.topoMeasure(prob, cut.x, mat, c.t_mm, false);
    const perKg = (S.compliance / O.compliance) * (S.mass_kg / O.mass_kg);
    assert.ok(perKg > 1, `${c.preset}: ${perKg.toFixed(3)}× per kg`);
    assert.ok(O.area_frac <= 0.35 + 0.05 + 1e-9, `${c.preset}: kept ${O.area_frac}`);
    assert.ok(S.compliance < O.compliance, `${c.preset}: no gravity, so lighter must be less stiff`);
  }
});

test('under self-weight a long bridge gets stiffer and less stressed with material removed', () => {
  // 40 m × 8 m chromoly bridge, 4 m thick (a wall, in plan), 2 MN on the deck. Its own weight is
  // about 98 MN — the load is mostly the structure, which is when removal can help.
  const mat = T.TOPO_MATERIALS['4130-N'], t_mm = 4000;
  const prob = T.topoProblem({ preset: 'bridge_top', span_mm: 40000, depth_mm: 8000, load_N: 2e6, resolution: 20 });
  const opts = { E_MPa: mat.E_GPa * 1000, nu: mat.nu, t_mm, den_g_cm3: mat.den };
  const xPhys = drain(T.topoOptimize(prob, { ...opts, volfrac: 0.3 }));
  const cut = T.topoBestCut(prob, xPhys, { volfrac: 0.3, ...opts });
  const S = T.topoMeasure(prob, ones(prob), mat, t_mm, true), O = T.topoMeasure(prob, cut.x, mat, t_mm, true);
  assert.ok(O.compliance < S.compliance / 2, `stiffer overall: ${O.compliance} vs solid ${S.compliance}`);
  assert.ok(O.peak_MPa < S.peak_MPa, `peak stress lower: ${O.peak_MPa} vs ${S.peak_MPa}`);
  // allowed 60%, it keeps much less: more material would add more weight than stiffness
  const loose = drain(T.topoOptimize(prob, { ...opts, volfrac: 0.6 }));
  const used = loose.reduce((a, b) => a + b, 0) / loose.length;
  assert.ok(used < 0.5, `volume budget goes slack under self-weight: used ${used}`);
});

test('the exported OpenSCAD plate is the measured shape, in the hobby file contract', () => {
  const prob = T.topoProblem({ preset: 'mbb', span_mm: 600, depth_mm: 200, load_N: 1e4, resolution: 10 });
  const x = new Float64Array(prob.mesh.nel).map((_, e) => (e % 4 === 0 || e % 7 === 0) ? 1 : 0);
  const code = T.topoToScad(prob, x, 8, 'test "plate"');
  for(const k of ['// PART: ', '// KIND: mechanical', '// SPEC-BEGIN', '// SPEC-END', '// --- end parameters ---', 'module main()']) assert.ok(code.includes(k), k);
  const h = prob.mesh.h;
  let area = 0;
  for(const m of code.matchAll(/square\(\[([\d.]+), cell\]\)/g)) area += +m[1] * h;
  const solid = x.reduce((a, b) => a + b, 0) * h * h;
  assert.ok(Math.abs(area / solid - 1) < 1e-6, `${area} mm² of squares vs ${solid} mm² solid`);
  const spec = JSON.parse(code.split('// SPEC-BEGIN\n// ')[1].split('\n')[0]);
  assert.equal(spec.size_mm[2], 8);
  assert.ok(spec.size_mm[0] <= 600 + 1e-6 && spec.size_mm[1] <= 200 + 1e-6);
  assert.ok(!spec.name.includes('"'));
});
