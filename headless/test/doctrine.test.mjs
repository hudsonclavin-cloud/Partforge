// The doctrine is held to the checker. Every logged first-attempt failure of a live model came
// from the two disagreeing (docs/runs/2026-10-06: 5 of 6 first attempts failed on a bolt grade
// the doctrine called optional and the checker required), and at Gen 41 three of the five load
// examples in the doctrine itself failed their own checks. These tests make that a red suite.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as core from '../core.gen.mjs';

const doctrine = core.flightSystemPrompt();
const MAT = core.FLIGHT_MATERIALS;
const evalRow = (l, mat = '6061-T6') => { const row = {}; core.evalLoad(l, MAT[mat], row, { motorLookup: core.dbMotorPerf }); return row; };
const example = (() => {
  const a = doctrine.indexOf('// FLIGHT-BEGIN'), b = doctrine.indexOf('// FLIGHT-END', a);
  const json = doctrine.slice(a, b).split('\n').slice(1).map(s => s.trim().replace(/^\/\/\s?/, '')).join('\n');
  return JSON.parse(json);
})();

test('every load example in the doctrine passes its own check, as written', () => {
  assert.equal(example.loads.length, Object.keys(core.LOAD_CHECKS).length, 'one example per check');
  for(const l of example.loads){
    const row = evalRow(l, example.material);
    assert.ok(row.ok, `doctrine example "${l.name}" (${l.check}) fails: ${row.result} ${row.passes_with || ''}`);
  }
});

test('the doctrine names every check, its required inputs, its default SF, and the parser keeps it', () => {
  for(const [id, c] of Object.entries(core.LOAD_CHECKS)){
    assert.ok(doctrine.includes(`"${id}":`), `doctrine does not describe ${id}`);
    const line = doctrine.split('\n').find(s => s.startsWith(`"${id}":`));
    for(const k of [...c.required, ...(c.zeroOk || [])]) assert.ok(line.includes(k), `${id}: required input ${k} not in the doctrine`);
    assert.ok(line.includes(`Default sf_min ${c.sf_min}`), `${id}: default SF not stated`);
    const f = core.parseFlight(`// FLIGHT-BEGIN\n// {"material":"6061-T6","loads":[{"check":"${id}","name":"x"}]}\n// FLIGHT-END\n`);
    assert.equal(f.loads.length, 1, `parseFlight drops ${id}`);
  }
  for(const g of core.BOLT_GRADES) assert.ok(doctrine.includes(g), `grade ${g} not listed`);
  for(const id of Object.keys(core.FLUID_PROPERTIES)) assert.ok(doctrine.includes(id + ' ('), `fluid ${id} not listed`);
});

test('a check with nothing given names every missing input in ONE refusal', () => {
  for(const [id, c] of Object.entries(core.LOAD_CHECKS)){
    assert.throws(() => evalRow({ check: id, name: 'x' }), err => {
      for(const k of c.required) assert.ok(err.message.includes(k), `${id}: refusal omits ${k}: ${err.message}`);
      for(const g of c.oneOf) assert.ok(err.message.includes(g.join(' or ')), `${id}: refusal omits ${g.join(' or ')}`);
      return true;
    });
  }
});

test('every grade the doctrine lists is accepted by both bolt checks, and every fluid by the orifice check', () => {
  for(const grade of core.BOLT_GRADES){
    assert.ok(evalRow({ check: 'bolt_shear', name: 'x', size: 'M6', grade, n: 4, force_N: 1000 }).sf > 0, grade);
    assert.ok(evalRow({ check: 'thread', name: 'x', size: 'M6', grade, engagement_mm: 20 }).sf > 0, grade);
  }
  for(const fluid of Object.keys(core.FLUID_PROPERTIES)) assert.ok(evalRow({ check: 'orifice_flow', name: 'x', fluid, dP_MPa: 1, d_mm: 2, mdot_min_kg_s: 0.01 }).sf > 0, fluid);
});

test('the doctrine’s shear-pin instruction can be followed: #2-56 nylon, rating-derived σy, laminate tube', () => {
  // 150 N per pin → σy = 150 / (0.577 · 2.385 mm²) ≈ 109 MPa; 3 pins hold 200 N of drag separation.
  const row = evalRow({ check: 'bolt_shear', name: 'pins', size: '2-56', n: 3, force_N: 200, bolt_sigma_y_MPa: 109 }, 'Fiberglass-laminate');
  assert.ok(row.ok, row.result);
  assert.ok(!/bearing/.test(row.result), 'no bearing check without a plate');
  assert.throws(() => evalRow({ check: 'bolt_shear', name: 'pins', size: '2-56', n: 3, force_N: 200, bolt_sigma_y_MPa: 109, plate_t_mm: 3 }, 'Fiberglass-laminate'), /laminate/);
});

test('sizing rules the doctrine states pass the checker when followed', () => {
  // hoop: thin-wall start + 10 %
  for(const mat of ['6061-T6', '7075-T6', '304', '4130-N', 'Ti-6Al-4V']) for(const P of [0.5, 2, 6.9, 15]) for(const ri of [10, 27, 50, 75]){
    const t = 1.1 * 2.0 * P * ri / MAT[mat].sy;
    const row = evalRow({ check: 'hoop', name: 'x', P_MPa: P, ri_mm: ri, t_mm: t }, mat);
    assert.ok(row.ok, `hoop ${mat} P ${P} ri ${ri}: t ${t.toFixed(2)} gives SF ${row.sf.toFixed(3)}`);
  }
  // bolt_shear: n from the shear rule, and from the bearing rule when a plate is given
  const At = { M3: 5.03, M4: 8.78, M5: 14.2, M6: 20.1, '#4-40': 3.9, '#2-56': 2.4 };
  for(const [size, a] of Object.entries(At)) for(const F of [500, 3331, 20000]) for(const grade of ['8.8', '2', 'A2-70']){
    const sy = { '8.8': 640, '2': 393, 'A2-70': 450 }[grade];
    const n = Math.ceil(2.0 * F / (0.577 * sy * a));
    assert.ok(evalRow({ check: 'bolt_shear', name: 'x', size, grade, n, force_N: F }).ok, `${n}× ${size} ${grade} at ${F} N`);
  }
  // thread: the stated multiples of d
  const rule = [['8.8', '6061-T6', 2.0], ['12.9', '6061-T6', 3.0], ['8.8', '4130-N', 1.0], ['12.9', '4130-N', 1.4], ['8.8', '304', 1.2], ['12.9', '304', 1.8]];
  for(const [grade, im, k] of rule) for(const [size, d] of [['M3', 3], ['M4', 4], ['M6', 6], ['M10', 10]]){
    const row = evalRow({ check: 'thread', name: 'x', size, grade, engagement_mm: k * d, internal_material: im });
    assert.ok(row.ok, `${size} ${grade} into ${im} at ${k}·d: ${row.result}`);
  }
  // orifice: the closed form with Cd 0.62
  for(const fluid of Object.keys(core.FLUID_PROPERTIES)) for(const dP of [0.5, 1.5, 3]) for(const m of [0.05, 0.45, 2]){
    const rho = core.FLUID_PROPERTIES[fluid].rho_kg_m3, n = 12;
    const d = Math.sqrt(m / (0.62 * 7.85e-7 * Math.sqrt(2 * rho * dP * 1e6)) / n);
    assert.ok(evalRow({ check: 'orifice_flow', name: 'x', fluid, dP_MPa: dP, d_mm: d, n, mdot_min_kg_s: m }).ok, `${fluid} ${dP} MPa ${m} kg/s`);
  }
  // flutter: scale thickness by (sf_min/s)^(2/3)
  const fin = { check: 'flutter', name: 'x', root_mm: 300, tip_mm: 100, span_mm: 140, thick_mm: 3, v_max_m_s: 700, alt_m: 3000 };
  for(const mat of ['6061-T6', 'G10-FR4', 'CF-laminate']){
    const s = evalRow(fin, mat).sf;
    assert.ok(evalRow({ ...fin, thick_mm: 3 * (1.5 / s) ** (2 / 3) * 1.001 }, mat).ok, mat);
  }
});

test('a failing check says the value that passes, and that value passes', () => {
  const cases = [
    [{ check: 'hoop', name: 'x', P_MPa: 6.9, ri_mm: 27, t_mm: 0.8 }, /t_mm ≥ ([\d.]+)/, 't_mm'],
    [{ check: 'flutter', name: 'x', root_mm: 300, tip_mm: 100, span_mm: 140, thick_mm: 3, v_max_m_s: 700, alt_m: 3000 }, /thick_mm ≥ ([\d.]+)/, 'thick_mm'],
    [{ check: 'thread', name: 'x', size: 'M6', grade: '12.9', engagement_mm: 6, internal_material: '6061-T6' }, /engagement_mm ≥ ([\d.]+)/, 'engagement_mm'],
    [{ check: 'bolt_shear', name: 'x', size: 'M4', grade: '8.8', n: 2, force_N: 9000, plate_t_mm: 3 }, /n ≥ (\d+)/, 'n'],
    [{ check: 'orifice_flow', name: 'x', fluid: 'n2o', dP_MPa: 1.5, d_mm: 1.2, n: 12, mdot_min_kg_s: 0.45 }, /d_mm ≥ ([\d.]+)/, 'd_mm'],
  ];
  for(const [l, re, key] of cases){
    const bad = evalRow(l);
    assert.ok(!bad.ok && bad.passes_with, `${l.check} should fail and say what passes`);
    const v = +re.exec(bad.passes_with)[1];
    assert.ok(evalRow({ ...l, [key]: v }).ok, `${l.check}: ${bad.passes_with} does not pass`);
  }
});

test('a bolt check with no plate is not an infinite bearing stress', () => {
  const row = evalRow({ check: 'bolt_shear', name: 'x', size: 'M6', grade: '8.8', n: 8, force_N: 2000 });
  assert.ok(row.ok && isFinite(row.sf), row.result);
});
