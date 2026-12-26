// tests/featherweight.test.mjs — the Featherweight game (crowd/): the rules in engine.mjs against closed forms and
// against shapes built to cheat, the boost rules with a clock the test moves, the running server, the verifier, and
// the pilot's decision on made-up logs.
//   node --test tests/featherweight.test.mjs      (also picked up by node tests/run.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TOPO_MATERIALS } from '../crowd/topo.gen.mjs';
import { FEATHER_RULES, autoTrim, cellsFromMask, checkPuzzle, checkShape, decodeCells, encodeCells, evaluate, gramsOf, readResultCode, resultCode, runAll, trim, trimPass } from '../crowd/engine.mjs';
import { oneTrim, randomIdea, rngOf, search } from '../crowd/bots.mjs';
import { outputs } from '../crowd/build.mjs';
import { makePack } from '../crowd/make-puzzles.mjs';
import { cellsApart, PAY, openLedger, puzzleKey, readLog, readToken, signToken } from '../crowd/boost.mjs';
import { makeChecker } from '../crowd/server.mjs';
import { addToLibrary, codesIn, emptyLibrary, shapeToScad, verifyShape } from '../crowd/verify.mjs';
import { RULE, analyse, decide, describe, exactInterval, nullSearch } from '../crowd/pilot.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACK = JSON.parse(fs.readFileSync(path.join(root, 'crowd', 'puzzles.json'), 'utf8'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'feather-')), tmp = () => fs.mkdtempSync(path.join(TMP, 't-'));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
const near = (a, b, tol, what) => assert.ok(Math.abs(a / b - 1) <= tol, `${what}: ${a} against ${b}, off by ${(100 * (a / b - 1)).toFixed(2)}%`);
const pad = (x0, y0, x1, y1, more) => ({ x0, y0, x1, y1, ...more });
const isOff = (p, i) => p.mask[Math.floor(i / p.nx)][i % p.nx] === 'x', isHeld = (p, i) => p.mask[Math.floor(i / p.nx)][i % p.nx] === '#';

/* A plate clamped along its left edge and pushed down on its right edge: `rows` cells deep, the rest forbidden. */
const beam = (id, nx, ny, rows, N) => checkPuzzle({ game: 'feather', v: 1, kind: 'open', id, title: id, nx, ny, cell_mm: 10, t_mm: 10, material: '6061-T6', gravity: false, load_N: N,
  mask: Array.from({ length: ny }, (_, y) => y >= rows ? 'x'.repeat(nx) : '#' + '.'.repeat(nx - 2) + '#'),
  supports: [pad(0, 0, 0, rows, { dx: 1, dy: 1 })], loads: [[pad(nx, 0, nx, rows, { Fx: 0, Fy: -N })]], limits: { sf: 1, defl_mm: 1e6 } });
/* Small, quick to trim, and with one load on each side. */
const TWO = checkPuzzle({ game: 'feather', v: 1, kind: 'open', id: 'two-sides', title: 'Two sides', about: '', nx: 12, ny: 6, cell_mm: 10, t_mm: 10, material: 'PA12-SLS', gravity: false, load_N: 100,
  mask: ['.##......##.', '............', '............', '............', '............', '##........##'],
  supports: [pad(0, 6, 2, 6, { dx: 1, dy: 1 }), pad(10, 6, 12, 6, { dx: 0, dy: 1 })],
  loads: [[pad(1, 0, 3, 0, { Fx: 0, Fy: -100 })], [pad(9, 0, 11, 0, { Fx: 0, Fy: -100 })]], limits: { sf: 2, defl_mm: 0.12 } });

// ------------------------------------------------ the engine
test('an end-loaded cantilever made of cells bends and is stressed as beam theory says', () => {
  const N = 1000, p = beam('beam', 40, 4, 4, N), E = 68900, nu = 0.33, L = 400, H = 40, t = 10, I = t * H ** 3 / 12, G = E / (2 * (1 + nu));
  const ev = evaluate(p, cellsFromMask(p), { refine: 4 });
  // Timoshenko at the tip; the corner also swings along the beam by the end slope times half the depth.
  const down = N * L ** 3 / (3 * E * I) + N * L / ((5 / 6) * G * t * H), along = N * L ** 2 / (2 * E * I) * H / 2;
  near(ev.defl_mm, Math.hypot(down, along), 0.01, 'tip deflection');
  // Top row of cells, column 20: centre 205 mm from the wall and 15 mm above the middle.
  near(ev.vm[20], N * (L - 205) * 15 / I, 0.02, 'bending stress at mid-span');
  near(ev.vm[3 * 40 + 20], ev.vm[20], 1e-6, 'same stress above and below');
});

test('in a strut one cell wide the safety factor is on half the stress at its surface', () => {
  // The rule averages over the cell, and in pure bending the average is half the maximum. Said in the README and by
  // verify.mjs; if this ever stops being true, those sentences are wrong.
  const N = 20, p = beam('strip', 40, 4, 1, N), ev = evaluate(p, cellsFromMask(p), { refine: 6 }), I = 10 * 10 ** 3 / 12;
  near(ev.vm[20], N * (400 - 205) * 5 / I / 2, 0.03, 'average stress against half the surface stress');
});

test('two elements per cell read a one-cell strut about a tenth too stiff, and the finer mesh less', () => {
  const p = beam('strip', 40, 4, 1, 20), at = r => evaluate(p, cellsFromMask(p), { refine: r }).defl_mm, exact = 20 * 400 ** 3 / (3 * 68900 * 10 * 10 ** 3 / 12);
  const [two, four] = [at(2) / exact, at(4) / exact];
  assert.ok(two > 0.85 && two < 0.95, `fem-r2 gives ${two} of the true movement`);
  assert.ok(four > 0.96 && four < 1, `fem-r4 gives ${four}`);
});

test('forbidden cells, missing fixed cells, loose pieces and corner-only joints are refused by name', () => {
  const p = PACK.puzzles.find(q => q.id === 'cable-window'), full = cellsFromMask(p), refused = (c, why) => { const e = evaluate(p, c); assert.equal(e.ok, false); assert.match(e.reasons.join('; '), why); assert.equal(e.sf, null, 'not solved'); };
  const edit = f => { const c = full.slice(); f(c); return c; }, at = (x, y) => y * p.nx + x;
  assert.ok(evaluate(p, full).ok);
  refused(edit(c => { c[at(12, 6)] = 1; }), /1 cell where the part cannot go/);
  refused(edit(c => { c[at(0, 0)] = 0; c[at(0, 1)] = 0; }), /2 fixed cells missing/);
  refused(edit(c => { for(let y = 0; y < p.ny; y++) c[at(5, y)] = 0; }), /not one piece/);
  refused(edit(c => { c[at(3, 3)] = 0; c[at(4, 4)] = 0; }), /^1 corner-only joint$/);
  refused(new Uint8Array(full.length), /nothing left/);
  refused(full.slice(1), /wrong number of cells/);
  refused(edit(c => { c[40] = 2; }), /cells must be 0 or 1/);
  refused(null, /wrong number of cells/);
});

test('every load case counts: the verdict is the worst of both, and a shape for one side fails', () => {
  const only = k => ({ ...TWO, id: `two-${k}`, loads: [TWO.loads[k]] }), full = cellsFromMask(TWO);
  const both = evaluate(TWO, full), a = evaluate(only(0), full), b = evaluate(only(1), full);
  both.vm.forEach((v, i) => near(v, Math.max(a.vm[i], b.vm[i]), 1e-12, `cell ${i}`));
  assert.equal(both.defl_mm, Math.max(a.defl_mm, b.defl_mm));
  for(const k of [0, 1]){
    const half = runAll(autoTrim(only(k), full));
    assert.ok(half.ev.ok && evaluate(only(k), half.cells).ok, `holds load ${k}`);
    assert.equal(evaluate(TWO, half.cells).ok, false, `a shape trimmed for load ${k} alone must not pass`);
  }
});

test('evaluate changes neither the shape nor the puzzle it is given', () => {
  const c = cellsFromMask(TWO), before = c.slice(), text = JSON.stringify(TWO);
  evaluate(TWO, c); evaluate(TWO, c, { refine: 1 }); runAll(trim(TWO, c)); runAll(autoTrim(TWO, c));
  assert.deepEqual(c, before); assert.equal(JSON.stringify(TWO), text);
});

test('trim and autoTrim only take away, keep the fixed cells, and end on a shape that passes the real rule', () => {
  const rng = rngOf(3);
  for(const p of [TWO, PACK.puzzles.find(q => q.id === 'first-shelf')]) for(const start of [cellsFromMask(p), randomIdea(p, rng), randomIdea(p, rng)])
    for(const [name, g] of [['trim', trim(p, start, { refine: 2, maxSolves: 60 })], ['autoTrim', autoTrim(p, start)], ['autoTrim with noise', autoTrim(p, start, { rng })]]){
      const r = runAll(g), ev = evaluate(p, r.cells);
      assert.ok(ev.ok, `${p.id} ${name}: ${ev.reasons}`);
      assert.equal(ev.grams, r.ev.grams, 'the weight it reports is the weight of the shape it returns');
      assert.ok(r.cells.every((v, i) => v <= start[i]), `${p.id} ${name} added a cell`);
      assert.ok(r.cells.every((v, i) => v || !isHeld(p, i)), `${p.id} ${name} cut a fixed cell`);
      assert.ok(name === 'trim' || ev.grams < evaluate(p, cellsFromMask(p)).grams, 'something came off');
    }
  // From a shape that fails there is nothing to trim: it comes back as it was, still failing.
  const weak = { ...TWO, id: 'weak', limits: { sf: 1e6, defl_mm: 1 } }, r = runAll(autoTrim(weak, cellsFromMask(weak)));
  assert.equal(r.ev.ok, false); assert.deepEqual(r.cells, cellsFromMask(weak));
});

test('pressing Trim again on the score to beat takes nothing more away, on every puzzle', () => {
  for(const p of PACK.puzzles.filter(p => p.par)){
    const bot = decodeCells(p, p.par.bot_cells), r = runAll(trimPass(p, bot));
    assert.equal(r.ev.cells, evaluate(p, bot).cells, `${p.id}: a second press would beat the bot`);
  }
});

test('Trim shows something after every solve, so a page can stop it at once', () => {
  const p = PACK.puzzles.find(q => q.id === 'first-shelf'), g = autoTrim(p, cellsFromMask(p)); let most = 0, before = 0;
  for(let r = g.next(); !r.done; r = g.next()){ most = Math.max(most, r.value.solves - before); before = r.value.solves; }
  assert.ok(most <= 4, `${most} solves without a sign of life`);
});

test('the computer search gives the same shape for the same seed, and never a worse one than it started from', () => {
  const p = PACK.puzzles.find(q => q.id === 'first-shelf'), run = seed => search(p, { seed, maxEvals: 400 }), a = run(2), b = run(2);
  assert.equal(encodeCells(a.cells), encodeCells(b.cells)); assert.equal(a.evals, b.evals);
  assert.ok(evaluate(p, a.cells).ok); assert.ok(a.log.every((x, i) => !i || x.grams < a.log[i - 1].grams));
  assert.notEqual(encodeCells(run(3).cells), encodeCells(a.cells), 'another seed looks elsewhere');
});

test('cells and result codes survive the round trip, and damaged ones are refused', () => {
  const rng = rngOf(9);
  for(const p of [...PACK.puzzles, { nx: 5, ny: 5 }]){ const c = new Uint8Array(p.nx * p.ny).map(() => rng() < 0.5 ? 1 : 0); assert.deepEqual(decodeCells(p, encodeCells(c)), c); }
  const p = PACK.puzzles[1], c = cellsFromMask(p), code = resultCode(p, c), back = readResultCode(`  ${code}\n`, PACK.puzzles);
  assert.equal(back.puzzle.id, p.id); assert.deepEqual(back.cells, c);
  for(const bad of [code.slice(0, -1), code + '0', code.replace('FW1', 'FW2'), code.replace(p.id, 'no-such-puzzle'), code.toUpperCase(), '', null, 'FW1..00'])
    assert.throws(() => readResultCode(bad, PACK.puzzles), Error, String(bad).slice(0, 30));
  for(const bad of [undefined, 7, '', 'zz', encodeCells(c).toUpperCase()]) assert.throws(() => decodeCells(p, bad), /hex digits/);
  // 5 x 5 cells leave three spare bits in the last digit. Two codes for one shape would count as two answers.
  assert.throws(() => decodeCells({ nx: 5, ny: 5 }, '000000f'), /outside the grid/);
});

test('checkPuzzle refuses puzzles that are malformed or can be cheated', () => {
  const p = PACK.puzzles[0], no = (change, why) => assert.throws(() => checkPuzzle({ ...p, ...change }), why);
  assert.equal(checkPuzzle(p), p);
  assert.throws(() => checkPuzzle(null), /not a feather puzzle/);
  no({ game: 'lattice' }, /not a feather/); no({ id: 'Bad id' }, /id must be/); no({ nx: 3 }, /grid/); no({ ny: 9.5 }, /grid/); no({ nx: 400 }, /grid/);
  no({ mask: p.mask.slice(1) }, /mask/); no({ mask: p.mask.map(r => r.replace('#', '?')) }, /mask/); no({ mask: null }, /mask/);
  no({ material: 'cheese' }, /material/); no({ material: 'constructor' }, /material/);
  no({ limits: undefined }, /positive/); no({ limits: { sf: 0.5, defl_mm: 1 } }, /positive/); no({ limits: { sf: 2, defl_mm: NaN } }, /positive/); no({ cell_mm: Infinity }, /positive/); no({ t_mm: -1 }, /positive/);
  no({ supports: [] }, /supports/); no({ supports: undefined }, /supports/); no({ loads: [] }, /loads/); no({ loads: [[]] }, /must push/); no({ loads: [p.loads[0], []] }, /must push/); no({ loads: [[pad(14, 0, 16, 0, { Fx: 0, Fy: 0 })]] }, /must push/);
  no({ loads: [[pad(14, 0, 99, 0, { Fx: 0, Fy: -1 })]] }, /straight/); no({ loads: [[pad(14, 0, 16, 1, { Fx: 0, Fy: -1 })]] }, /straight/); no({ supports: [pad(0, 0.5, 0, 2, { dx: 1, dy: 1 })] }, /straight/);
  // The load on cells a player may cut: without them it pushes on nothing, and a strip along the wall passed at 1 g.
  no({ mask: p.mask.map((r, y) => y ? r : '#' + '.'.repeat(15)) }, /fixed cells/);
  no({ supports: [pad(0, 0, 0, 9, { dx: 1, dy: 1 })] }, /fixed cells/);
});

test('every puzzle in the pack is what make-puzzles.mjs makes, and the full plate passes on both meshes', () => {
  assert.equal(JSON.stringify(makePack(PACK)), JSON.stringify(PACK), 'puzzles.json was edited by hand, or make-puzzles.mjs changed without being run');
  assert.equal(new Set(PACK.puzzles.map(p => p.id)).size, PACK.puzzles.length);
  for(const p of PACK.puzzles){
    checkPuzzle(p);
    const full = cellsFromMask(p), v = verifyShape(p, full);
    assert.ok(v.ok, `${p.id}: ${v.reasons}`); near(v.rule.grams, p.full_grams, 1e-3, `${p.id} full weight`);
    assert.ok(full.every((v, i) => !(v && isOff(p, i))));
  }
});

for(const p of PACK.puzzles) test(`the scores to beat of ${p.id} are what their own shapes weigh`, { skip: p.par ? false : 'no scores yet: node crowd/bots.mjs has not reached this puzzle' }, () => {
  assert.equal(p.par.rules, FEATHER_RULES, 'scores from other rules: run node crowd/bots.mjs again');
  for(const k of ['bot', 'best']){ const ev = evaluate(p, decodeCells(p, p.par[k + '_cells'])); assert.ok(ev.ok, `${k}: ${ev.reasons}`); near(ev.grams, p.par[k], 1e-3, k); }
  assert.ok(p.par.best <= p.par.bot); assert.equal(p.par.best, Math.min(...p.par.runs));
});

test('topo.gen.mjs is the TOPO block of load-map.html, unedited', () => {
  assert.equal(fs.readFileSync(path.join(root, 'crowd', 'topo.gen.mjs'), 'utf8'), outputs()['crowd/topo.gen.mjs'], 'run node crowd/build.mjs');
  assert.match(spawnSync(process.execPath, [path.join(root, 'crowd', 'build.mjs'), '--check'], { encoding: 'utf8' }).stdout, /crowd\/topo\.gen\.mjs: up to date/);
});
test('featherweight.html carries today’s engine, board and puzzles', { skip: fs.existsSync(path.join(root, 'featherweight.html')) ? false : 'featherweight.html is not built yet' }, () => {
  assert.ok(fs.readFileSync(path.join(root, 'featherweight.html'), 'utf8') === outputs()['featherweight.html'], 'out of date: run node crowd/build.mjs');
});

// ------------------------------------------------ who gets paid
const SECRET = 'a test secret that is long enough 123', NOON = Date.parse('2026-05-04T12:00:00Z');
const shelf = PACK.puzzles.find(p => p.id === 'first-shelf');
let made = null;      // a few small puzzles with scores set here, so these tests do not depend on the long bot run
function testPack(n = 6){
  if(!made){ const bot = oneTrim(shelf), best = search(shelf, { seed: 1, maxEvals: 1500 }); made = { rules: FEATHER_RULES, bot: +bot.ev.grams.toFixed(3), bot_cells: encodeCells(bot.cells), best: +best.grams.toFixed(3), best_cells: encodeCells(best.cells), runs: [+best.grams.toFixed(3)], evals_per_run: 1500, evals: [best.evals] }; }
  return { v: 1, game: 'feather', puzzles: Array.from({ length: n }, (_, i) => ({ ...shelf, id: `shelf-${i}`, kind: 'open', par: { ...made } })) };
}
/* A shape that beats the bot without counting as a copy of the computer's: its best with cells put back beside it,
   three more than a near copy may have, plus `extra`. */
const winner = (p, extra = 1) => padded(p, 3 + extra);
function padded(p, n){
  const c = decodeCells(p, p.par.best_cells); let left = n;
  for(let i = 0; i < c.length && left; i++) if(!c[i]){ c[i] = 1; if(checkShape(p, c).ok && evaluate(p, c).ok) left--; else c[i] = 0; }
  assert.ok(gramsOf(p, c) < p.par.bot - 0.01, 'still beats the bot'); return encodeCells(c);
}
function clockLedger(pack = testPack(), dir = tmp()){
  const clock = { t: NOON }, open = () => openLedger({ dir, pack, secret: SECRET, now: () => clock.t, warn: m => clock.warned = m });
  const s = { clock, dir, ledger: open(), reopen(){ s.ledger.close(); s.ledger = open(); return s; } };
  s.play = (player, shape, { wait = 60e3 } = {}) => {
    const h = s.ledger.handOut(player); clock.t += wait;
    const taken = s.ledger.take(h.attempt, player), sol = typeof shape === 'function' ? shape(taken.puzzle) : shape, ev = evaluate(taken.puzzle, decodeCells(taken.puzzle, sol));
    return { ...s.ledger.settle(taken, sol, wait, ev), id: taken.puzzle.id, why: JSON.parse(fs.readFileSync(s.ledger.file, 'utf8').trim().split('\n').pop()).why };
  };
  return s;
}

test('a token carries the contract’s payload, and any change to it or its signature is caught', () => {
  const s = clockLedger(), r = s.play('ann', winner), [body, mac] = r.boost.token.split('.'), pay = JSON.parse(Buffer.from(body, 'base64url'));
  assert.deepEqual(Object.keys(pay), ['v', 'jti', 'game', 'puzzle', 'player', 'minutes', 'kind', 'iat', 'exp']);
  assert.deepEqual([pay.v, pay.game, pay.puzzle, pay.player, pay.minutes, pay.kind, pay.exp - pay.iat], [1, 'feather', r.id, 'ann', 30, 'beat_bot', 86400]);
  assert.match(pay.jti, /^[0-9a-f]{32}$/); assert.equal(r.boost.expires_at, pay.exp);
  assert.equal(mac, crypto.createHmac('sha256', SECRET).update(body).digest('base64url')); assert.ok(!r.boost.token.includes('='));
  const richer = Buffer.from(JSON.stringify({ ...pay, minutes: 600 })).toString('base64url');
  for(const [t, why] of [[`${richer}.${mac}`, 'wrong signature'], [`${body}.${mac.slice(0, -1)}`, 'wrong signature'], [`${body}.`, 'not a boost token'], [`${body}.${mac}.x`, 'not a boost token'], ['', 'not a boost token'], [undefined, 'not a boost token'],
    [signToken('another secret that is long enough too', pay), 'wrong signature'], [signToken(SECRET, { ...pay, game: 'lattice' }), 'a token for another game'], [signToken(SECRET, { ...pay, v: 2 }), 'a token for another game']])
    assert.deepEqual(s.ledger.redeem(t), { valid: false, minutes: 0, player: null, reason: why }, String(t).slice(-20));
  assert.deepEqual(readToken(SECRET, r.boost.token).payload, pay);
  s.ledger.close();
});

test('a boost is redeemed once, also after a restart, and not after 24 hours', () => {
  const s = clockLedger(), a = s.play('ann', winner).boost, b = s.play('bob', winner).boost;
  assert.deepEqual(s.ledger.redeem(a.token), { valid: true, minutes: 30, player: 'ann', reason: null });
  assert.equal(s.ledger.redeem(a.token).reason, 'already redeemed');
  s.reopen(); assert.equal(s.ledger.redeem(a.token).reason, 'already redeemed');
  s.clock.t = b.expires_at * 1000; assert.equal(s.ledger.redeem(b.token).reason, 'expired');
  assert.ok(!fs.readFileSync(s.ledger.file, 'utf8').includes(a.token.split('.')[0]), 'tokens are not kept in the log');
  s.ledger.close();
});

test('nothing is paid for a shape that fails, does not beat the bot, or came faster than a person', () => {
  const s = clockLedger(), p = testPack().puzzles[0];
  for(const [shape, opt, valid, why] of [[encodeCells(new Uint8Array(p.nx * p.ny)), {}, false, 'not valid'], [encodeCells(cellsFromMask(p)), {}, true, 'does not beat the bot'], [p.par.bot_cells, {}, true, 'does not beat the bot'], [winner, { wait: PAY.person_ms - 1 }, true, 'faster than a person']]){
    const r = s.play('ann', shape, opt); assert.equal(r.boost, null); assert.equal(r.verdict.valid, valid); assert.equal(r.why, why);
  }
  assert.ok(s.play('ann', winner, { wait: PAY.person_ms }).boost, 'three seconds are enough');
  s.ledger.close();
});

test('one boost per player and puzzle, four a day by the UTC date, and restarts forget neither', () => {
  const one = clockLedger(testPack(1)); let r;
  assert.ok(one.play('ann', winner).boost);
  r = one.play('ann', p => winner(p, 2)); assert.equal(r.why, 'already paid for this puzzle'); assert.equal(r.verdict.beat_bot, true);
  assert.equal(one.reopen().play('ann', winner).why, 'already paid for this puzzle'); one.ledger.close();
  const s = clockLedger(testPack(6)), paid = new Set();
  for(let k = 0; k < PAY.per_day; k++){ r = s.play('ann', winner); assert.ok(r.boost, `boost ${k + 1}`); paid.add(r.id); }
  assert.equal(paid.size, PAY.per_day, 'a paid puzzle is not handed out again while others are left');
  assert.equal(s.play('ann', winner).why, 'enough boosts for today');
  assert.equal(s.reopen().play('ann', winner).why, 'enough boosts for today');
  assert.ok(s.play('bob', winner).boost, 'the limit is per player');
  s.clock.t = Date.parse('2026-05-05T00:00:01Z') - 60e3; assert.ok(s.play('ann', winner).boost, 'a new UTC day');
  s.ledger.close();
});

test('the same answer is paid 20 times and no more; another shape still is', () => {
  const s = clockLedger(testPack(1));
  for(let i = 0; i < PAY.same_answer; i++) assert.ok(s.play(`p${i}`, winner).boost, `payment ${i + 1}`);
  assert.equal(s.play('late', winner).why, 'this answer has been paid too often');
  s.reopen(); assert.equal(s.play('later', winner).why, 'this answer has been paid too often');
  assert.ok(s.play('other', p => winner(p, 2)).boost);
  s.ledger.close();
});

test('a copy of a published shape is not paid, nor a near copy that is no lighter, and the player is told', () => {
  const s = clockLedger(testPack(1)), copy = 'a copy of a shape already published';
  for(const shape of [p => p.par.best_cells, p => padded(p, 1), p => padded(p, 3)]){ const r = s.play('ann', shape); assert.equal(r.verdict.beat_bot, true); assert.equal(r.boost, null); assert.equal(r.not_paid, copy); }
  const ok = s.play('ann', p => padded(p, 4)); assert.ok(ok.boost); assert.equal(ok.not_paid, null); s.ledger.close();
  // In a tutorial an honest player lands on the computer's shape, so it is paid there.
  const pack = testPack(1); pack.puzzles[0].kind = 'tutorial'; const t = clockLedger(pack); assert.ok(t.play('ann', p => p.par.best_cells).boost); t.ledger.close();
  // A player's shape in the library is published too; a lighter shape beside a published one is a find, not a copy.
  const p = testPack(1).puzzles[0], mine = padded(p, 6), lib = { puzzles: { [p.id]: { key: puzzleKey(p), cells: mine, grams: gramsOf(p, decodeCells(p, mine)) } } };
  const heavy = { v: 1, puzzles: [{ ...p, par: { ...p.par, best_cells: mine, best: gramsOf(p, decodeCells(p, mine)) } }] };
  const play = (pk, library, shape) => { const g = openLedger({ dir: tmp(), pack: pk, secret: SECRET, library, now: () => 1e12 + (play.t = (play.t || 0) + 60e3) }), taken = g.take(g.handOut('x').attempt, 'x'), r = g.settle(taken, shape, 1, evaluate(p, decodeCells(p, shape))); g.close(); return r; };
  assert.equal(play(testPack(1), lib, mine).not_paid, copy); assert.equal(play(heavy, null, padded(p, 5)).boost.kind, 'record');
  assert.equal(cellsApart('0f', '3c'), 4);
});

test('a record beats every computer and person before it and pays 60 minutes, once', () => {
  const pack = testPack(1), p = pack.puzzles[0]; p.par.best = p.par.bot;      // as if the long search had found nothing
  const s = clockLedger(pack), first = s.play('ann', q => winner(q, 2)), same = s.play('bob', q => winner(q, 2));
  assert.deepEqual([first.verdict.record, first.boost.kind, first.boost.minutes, first.verdict.best], [true, 'record', 60, p.par.bot]);
  assert.deepEqual([same.verdict.record, same.boost.kind, same.boost.minutes, same.verdict.best], [false, 'beat_bot', 30, first.verdict.score]);
  s.reopen(); assert.equal(s.play('cat', q => winner(q, 1)).verdict.record, true, 'lighter again');
  s.ledger.close();
  // A shape in the library is a record too. One found for the same id with other loads is not.
  const lib = key => ({ puzzles: { [p.id]: { key, grams: 1, cells: p.par.best_cells } } }), best = l => { const g = openLedger({ dir: tmp(), pack, secret: SECRET, library: l }), b = g.handOut('x').puzzle.par.best; g.close(); return b; };
  assert.equal(best(lib(puzzleKey(p))), 1); assert.equal(best(lib(puzzleKey({ ...p, t_mm: 1 }))), p.par.bot);
  assert.equal(puzzleKey({ ...p, title: 'another title', par: null }), puzzleKey(p), 'a new title is not a new puzzle');
});

test('an attempt is used once, by its own player, within a day, and survives a restart', () => {
  const s = clockLedger(), a = s.ledger.handOut('ann').attempt, gone = /unknown, already used/;
  assert.throws(() => s.ledger.take(a, 'bob'), gone); assert.throws(() => s.ledger.take('nope', 'ann'), gone);
  s.reopen(); const t = s.ledger.take(a, 'ann');
  assert.throws(() => s.ledger.take(a, 'ann'), /still being checked/); assert.throws(() => s.ledger.take(a, 'bob'), gone);
  s.ledger.giveBack(t); s.ledger.take(a, 'ann');
  const b = s.ledger.handOut('ann').attempt; s.clock.t += 24 * 3600e3; assert.throws(() => s.ledger.take(b, 'ann'), gone);
  // Given back late, it still ends 24 hours after it was handed out.
  const d = s.ledger.handOut('ann').attempt; s.clock.t += 23 * 3600e3; s.ledger.giveBack(s.ledger.take(d, 'ann')); s.ledger.handOut('ann'); s.clock.t += 2 * 3600e3; assert.throws(() => s.ledger.take(d, 'ann'), gone);
  const c = s.ledger.handOut('ann'); s.ledger.close();      // back up with that puzzle's plate made thinner
  s.ledger = openLedger({ dir: s.dir, pack: { puzzles: testPack().puzzles.map(p => ({ ...p, t_mm: 4 })) }, secret: SECRET, now: () => s.clock.t });
  assert.throws(() => s.ledger.take(c.attempt, 'ann'), /has changed/); s.ledger.close();
});

test('the puzzle handed out never carries the computer’s shapes, and a player is led through the pack', () => {
  const s = clockLedger(testPack(4)), ids = [];
  for(let i = 0; i < 4; i++){ const { puzzle } = s.ledger.handOut('ann'); ids.push(puzzle.id); assert.deepEqual(Object.keys(puzzle.par), ['rules', 'bot', 'best']); assert.ok(!JSON.stringify(puzzle).includes('cells"')); }
  assert.equal(new Set(ids).size, 4); assert.notEqual(s.ledger.handOut('bob').puzzle.id, undefined); s.ledger.close();
  const real = clockLedger({ ...PACK, puzzles: PACK.puzzles.filter(p => p.par) }); if(shelf.par) assert.equal(real.ledger.handOut('new').puzzle.kind, 'tutorial'); real.ledger.close();
});

test('the same answer for the same attempt gets the same reply, also after a restart, and nobody else does', () => {
  const s = clockLedger(testPack(1)), h = s.ledger.handOut('ann'); s.clock.t += 60e3;
  const taken = s.ledger.take(h.attempt, 'ann'), sol = winner(taken.puzzle), first = s.ledger.settle(taken, sol, 1, evaluate(taken.puzzle, decodeCells(taken.puzzle, sol)));
  assert.ok(first.boost); s.clock.t += 3600e3; assert.deepEqual(s.ledger.again(h.attempt, 'ann', sol), first);
  s.reopen(); assert.deepEqual(s.ledger.again(h.attempt, 'ann', sol), first);
  assert.equal(s.ledger.again(h.attempt, 'bob', sol), null); assert.equal(s.ledger.again(h.attempt, 'ann', winner(taken.puzzle, 2)), null);
  assert.ok(s.ledger.redeem(first.boost.token).valid); assert.equal(s.ledger.redeem(s.ledger.again(h.attempt, 'ann', sol).boost.token).reason, 'already redeemed');
  s.clock.t += 24 * 3600e3; assert.equal(s.ledger.again(h.attempt, 'ann', sol), null, 'a day later it is forgotten'); s.ledger.close();
});

test('when the disk takes only part of a line, nothing is paid or redeemed and the log stays whole', () => {
  let full = false; const io = { write: (fd, b) => full ? fs.writeSync(fd, b, 0, 20) : fs.writeSync(fd, b) }, dir = tmp(), clock = { t: NOON }, open = () => openLedger({ dir, pack: testPack(1), secret: SECRET, now: () => clock.t, io, warn: m => assert.fail(m) });
  let g = open(); const a = g.handOut('ann'); clock.t += 60e3; const taken = g.take(a.attempt, 'ann'), sol = winner(taken.puzzle), ev = evaluate(taken.puzzle, decodeCells(taken.puzzle, sol));
  full = true; assert.throws(() => g.settle(taken, sol, 1, ev), /only part of a line/); g.giveBack(taken);
  full = false; const { token } = g.settle(g.take(a.attempt, 'ann'), sol, 1, ev).boost;
  full = true; assert.throws(() => g.redeem(token), /only part of a line/); full = false;
  g.close(); g = open(); assert.equal(g.redeem(token).valid, true); assert.equal(g.redeem(token).reason, 'already redeemed'); g.close();
});

test('the log is read in pieces, with lines and letters that cross them', () => {
  const file = path.join(tmp(), 'big.jsonl'), want = Array.from({ length: 5000 }, (_, i) => ({ i, text: 'é'.repeat(100 + i % 7) }));
  fs.writeFileSync(file, want.map(JSON.stringify).join('\n') + '\n\nnot json\n{"i":"last"}');
  const { lines, bad } = readLog(file); assert.ok(fs.statSync(file).size > 1 << 20);
  assert.deepEqual(lines.slice(0, 5000), want); assert.deepEqual(lines[5000], { i: 'last' }); assert.deepEqual(bad, [5002]);
});

test('no file here hands out a shape that pays: not the library, not mirrored, not the random ideas', () => {
  const lib = JSON.parse(fs.readFileSync(path.join(root, 'crowd', 'library.json'), 'utf8')), open = PACK.puzzles.filter(p => p.par && p.kind === 'open');
  let tick = 0; const g = openLedger({ dir: tmp(), pack: PACK, secret: SECRET, library: lib, now: () => 1e12 + (tick += 60e3) });
  const flips = (p, hex) => { const c = decodeCells(p, hex); return [[0, 0], [1, 0], [0, 1], [1, 1]].map(([fx, fy]) => encodeCells(Uint8Array.from(c, (_, i) => { const x = i % p.nx, y = Math.floor(i / p.nx); return c[(fy ? p.ny - 1 - y : y) * p.nx + (fx ? p.nx - 1 - x : x)]; }))); };
  for(const p of open) for(const hex of new Set([p.par.best_cells, ...(lib.puzzles[p.id] ? [lib.puzzles[p.id].cells] : [])].flatMap(h => flips(p, h)))){
    const player = `x${tick}`; let h; do h = g.handOut(player); while(h.puzzle.id !== p.id);
    const r = g.settle(g.take(h.attempt, player), hex, 1, evaluate(p, decodeCells(p, hex))); assert.equal(r.boost, null, `${p.id} paid for a published shape`);
  }
  g.close(); const text = fs.readFileSync(path.join(root, 'crowd', 'random-ideas.json'), 'utf8'), random = JSON.parse(text).puzzles;
  assert.ok(!/[0-9a-f]{36}/.test(text));
  for(const p of PACK.puzzles.filter(p => p.par)) assert.deepEqual([random[p.id].bot, random[p.id].search_best, random[p.id].rules], [p.par.bot, p.par.best, FEATHER_RULES], `${p.id}: run bots.mjs --random again`);
});

test('a log cut off by a crash is read up to the cut, and what follows starts on its own line', () => {
  const s = clockLedger(testPack(1)); s.play('ann', winner); s.ledger.close();
  fs.appendFileSync(s.ledger.file, '{"t":"answer","attempt":"cut o');
  s.ledger = openLedger({ dir: s.dir, pack: testPack(1), secret: SECRET, now: () => s.clock.t, warn: m => s.clock.warned = m });
  assert.match(s.clock.warned, /skipped 1 unreadable/);
  assert.equal(s.play('ann', winner).why, 'already paid for this puzzle'); s.ledger.close();
});

// ------------------------------------------------ the running server
const KEY = 'partner key', serverEnv = { ...process.env, BOOST_SECRET: SECRET, BOOST_PARTNER_KEY: KEY };
async function serve(t, args = [], env = serverEnv){
  const dir = tmp(), pack = path.join(dir, 'pack.json'), data = path.join(dir, 'data'); fs.writeFileSync(pack, JSON.stringify(testPack()));
  const child = spawn(process.execPath, [path.join(root, 'crowd', 'server.mjs'), '--port', '0', '--pack', pack, '--data', data, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill('SIGKILL'));
  let said = ''; child.stderr.on('data', d => said += d);
  const url = await new Promise((ok, no) => { child.stdout.on('data', d => { said += d; const m = /http:\/\/[\d.]+:\d+/.exec(said); if(m) ok(m[0]); }); child.on('exit', c => no(new Error(`server exited ${c}: ${said}`))); });
  const call = async (method, p, body, headers = {}) => { const r = await fetch(url + p, { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), text = await r.text(); let j = null; try { j = JSON.parse(text); } catch {} return { status: r.status, body: j, text, headers: r.headers }; };
  return { url, call, child, data, said: () => said, log: () => fs.readFileSync(path.join(data, 'attempts.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) };
}
const bearer = { authorization: `Bearer ${KEY}` };

test('the server plays a full round: puzzle, winning answer, boost, one redemption', async t => {
  const s = await serve(t), open = await s.call('GET', '/v1/puzzle?player=ann'), { attempt, puzzle } = open.body, p = testPack().puzzles.find(q => q.id === puzzle.id), win = winner(p);
  assert.deepEqual((await s.call('GET', '/v1/health')).body, { ok: true, game: 'feather', rules: FEATHER_RULES, puzzles: 6, check: 'fem-r2', dev: false });
  assert.equal((await s.call('POST', '/v1/submit', { attempt, player: 'bob', solution: win, ms: 5 })).status, 409, 'someone else’s attempt');
  assert.equal((await s.call('POST', '/v1/submit', { attempt, player: 'ann', solution: 7 })).status, 400, 'not text: refused, and the attempt is still there');
  await new Promise(r => setTimeout(r, PAY.person_ms));
  const won = await s.call('POST', '/v1/submit', { attempt, player: 'ann', solution: win, ms: 3100, score: 0.001, surprise: true });
  assert.deepEqual(Object.keys(won.body), ['verdict', 'boost', 'not_paid']);
  assert.deepEqual(won.body.verdict, { valid: true, reasons: [], score: +gramsOf(p, decodeCells(p, win)).toFixed(3), unit: 'g', lower_is_better: true, bot: p.par.bot, best: p.par.best, beat_bot: true, record: false, basis: 'fem-r2' });
  const { token } = won.body.boost, redeem = (h, tk = token) => s.call('POST', '/v1/boost/redeem', { token: tk }, h);
  assert.deepEqual((await s.call('POST', '/v1/submit', { attempt, player: 'ann', solution: win, ms: 1 })).body, won.body, 'a lost reply can be asked for again');
  assert.equal((await s.call('POST', '/v1/submit', { attempt, player: 'ann', solution: winner(p, 2), ms: 1 })).status, 409, 'used');
  assert.equal((await redeem({})).status, 401); assert.equal((await redeem({ authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await redeem(bearer, token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA'))).body.reason, 'wrong signature');
  assert.deepEqual((await redeem(bearer)).body, { valid: true, minutes: 30, player: 'ann', reason: null });
  assert.deepEqual((await redeem(bearer)).body, { valid: false, minutes: 0, player: null, reason: 'already redeemed' });
  const lose = async solution => { const o = (await s.call('GET', '/v1/puzzle?player=bob')).body; return (await s.call('POST', '/v1/submit', { attempt: o.attempt, player: 'bob', solution, ms: 1 })).body; };
  const plate = await lose(encodeCells(cellsFromMask(p))), empty = await lose('0'.repeat(36)), junk = await lose('not a shape');
  assert.deepEqual([plate.verdict.valid, plate.verdict.beat_bot, plate.boost], [true, false, null]);
  assert.deepEqual([empty.verdict.valid, empty.verdict.reasons, empty.boost], [false, ['6 fixed cells missing', 'nothing left'], null]);
  assert.deepEqual([junk.verdict.valid, junk.verdict.score, junk.verdict.reasons, junk.boost], [false, null, ['expected 36 hex digits'], null]);
  const answers = s.log().filter(e => e.t === 'answer');
  assert.equal(answers.length, 4, 'losing answers are kept too'); assert.deepEqual(answers.map(e => e.paid), [true, false, false, false]);
  for(const k of ['attempt', 'puzzle', 'rules', 'player', 'at', 'solution', 'verdict', 'paid', 'why']) assert.ok(k in answers[0], k);
  assert.ok(!JSON.stringify(s.log()).includes('127.0.0.1'), 'no address in the log');
});

test('health answers while shapes are being checked, and every waiting answer gets its verdict', async t => {
  const s = await serve(t), opens = await Promise.all(Array.from({ length: 20 }, (_, i) => s.call('GET', `/v1/puzzle?player=p${i}`)));
  const plate = encodeCells(cellsFromMask(shelf)), t0 = performance.now();
  let done = 0; const answers = opens.map((o, i) => s.call('POST', '/v1/submit', { attempt: o.body.attempt, player: `p${i}`, solution: plate, ms: 1 }).then(r => { done++; return r; }));
  await new Promise(r => setTimeout(r, 5));
  const h = await s.call('GET', '/v1/health'), waited = performance.now() - t0, before = done;
  assert.equal(h.status, 200);
  assert.ok((await Promise.all(answers)).every(r => r.status === 200 && r.body.verdict.valid));
  assert.ok(before < 20, `health came back after ${waited.toFixed(0)} ms, when ${before} of 20 answers were done`);
});

test('the check leaves the main thread free, and one that takes too long is dropped without losing the next', async t => {
  const big = checkPuzzle({ ...beam('big', 24, 48, 48, 10), limits: { sf: 1, defl_mm: 1e6 } }), full = cellsFromMask(big), c = makeChecker([big]), hasty = makeChecker([big], { solve_ms: 1, max: 1 });
  t.after(() => { c.close(); hasty.close(); });
  let ticks = 0; const beat = setInterval(() => ticks++, 1), t0 = performance.now(), ev = await c.check('big', full), took = performance.now() - t0; clearInterval(beat);
  assert.deepEqual(ev, { ok: true, reasons: [], grams: evaluate(big, full).grams });
  assert.ok(ticks > took / 20, `${ticks} ticks in ${took.toFixed(0)} ms: the main thread was blocked`);
  const three = await Promise.allSettled([hasty.check('big', full), hasty.check('big', full), hasty.check('big', full)]);
  assert.deepEqual(three.map(r => r.status), ['rejected', 'rejected', 'rejected']); assert.ok(three.every(r => r.reason.status === 503));
  assert.match(three[0].reason.message, /took too long/); assert.match(three[1].reason.message, /took too long/); assert.match(three[2].reason.message, /too many/);
});

test('a partner redeeming many boosts from one address is not slowed down, and someone guessing the key is', async t => {
  const s = await serve(t), many = async headers => { const got = []; for(let i = 0; i < 65; i++) got.push((await s.call('POST', '/v1/boost/redeem', { token: 'x.y' }, headers)).status); return got; };
  assert.ok((await many(bearer)).every(c => c === 200)); const guess = await many({ authorization: 'Bearer guess' });
  assert.deepEqual([guess[0], guess[59], guess[60], guess[64]], [401, 401, 429, 429]);
  assert.equal((await s.call('POST', '/v1/boost/redeem', { token: 'x.y' }, bearer)).status, 200, 'the partner still gets in');
});

test('bad requests are refused without stopping the server, and only the page is served', async t => {
  const s = await serve(t, ['--origin', 'https://game.example']), at = o => ({ origin: o });
  assert.equal((await s.call('POST', '/v1/submit', 'x'.repeat(16 * 1024 + 1))).status, 413);
  for(const b of ['', '{', '[]', 'null', '{}']) assert.equal((await s.call('POST', '/v1/submit', b)).status, 400, b);
  for(const q of ['', '?player=', '?player=ann%40mail.example', '?player=Ann%20Lee', `?player=${'x'.repeat(65)}`]) assert.equal((await s.call('GET', '/v1/puzzle' + q)).status, 400, q);
  for(const f of ['/crowd/puzzles.json', '/server.mjs', '/../server.mjs', '/%2e%2e/server.mjs', '/index.html', '/v1/submit']) assert.equal((await s.call('GET', f)).status, 404, f);
  if(fs.existsSync(path.join(root, 'featherweight.html'))) assert.match((await s.call('GET', '/')).text, /<html/i);
  // A path URL() cannot read once took the process down.
  const { hostname, port } = new URL(s.url), net = await import('node:net');
  const raw = await new Promise(ok => { const c = net.connect(+port, hostname, () => c.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')); let d = ''; c.on('data', x => d += x); c.on('close', () => ok(d)); });
  assert.match(raw, /^HTTP\/1\.1 400/);
  const allow = r => r.headers.get('access-control-allow-origin');
  assert.equal(allow(await s.call('GET', '/v1/health', undefined, at('https://game.example'))), 'https://game.example');
  assert.equal(allow(await s.call('GET', '/v1/health', undefined, at('https://evil.example'))), null);
  assert.equal(allow(await s.call('POST', '/v1/boost/redeem', {}, { ...at('https://game.example'), ...bearer })), null, 'redemption is for servers');
});

test('an address gets 60 requests a minute; behind our own proxy the count goes by the address it wrote', async t => {
  const s = await serve(t, ['--trust-proxy']), from = ip => s.call('GET', '/v1/health', undefined, { 'x-forwarded-for': `9.9.9.9, ${ip}` });
  for(let i = 0; i < 60; i++) assert.equal((await from('10.0.0.1')).status, 200, `request ${i + 1}`);
  const no = await from('10.0.0.1'); assert.equal(no.status, 429); assert.equal(no.headers.get('retry-after'), '60');
  assert.equal((await from('10.0.0.2')).status, 200);
});

test('the server will not start without secrets, with a short one, or twice on one log; --dev says so everywhere', async t => {
  const bare = { ...process.env, BOOST_SECRET: '', BOOST_PARTNER_KEY: '' }, run = (env, ...a) => spawnSync(process.execPath, [path.join(root, 'crowd', 'server.mjs'), '--port', '0', ...a], { env: { ...bare, ...env }, encoding: 'utf8', timeout: 10000 });
  for(const env of [{}, { BOOST_SECRET: 'short', BOOST_PARTNER_KEY: KEY }, { BOOST_SECRET: SECRET }]){ const r = run(env, '--data', tmp()); assert.equal(r.status, 2); assert.match(r.stderr, /must be set/); }
  const o = run({ BOOST_SECRET: SECRET, BOOST_PARTNER_KEY: KEY }, '--data', tmp(), '--origin', '*'); assert.equal(o.status, 2); assert.match(o.stderr, /--origin/);
  const s = await serve(t, ['--dev'], bare), pack = path.join(path.dirname(s.data), 'pack.json');
  assert.match(s.said() + await new Promise(r => setTimeout(() => r(s.said()), 100)), /DEVELOPMENT MODE/); assert.equal((await s.call('GET', '/v1/health')).body.dev, true);
  const twice = run({ BOOST_SECRET: SECRET, BOOST_PARTNER_KEY: KEY }, '--data', s.data, '--pack', pack); assert.equal(twice.status, 2); assert.match(twice.stderr, /already serving/);
  s.child.kill('SIGKILL'); await new Promise(r => s.child.on('exit', r));
  const again = spawn(process.execPath, [path.join(root, 'crowd', 'server.mjs'), '--dev', '--port', '0', '--data', s.data, '--pack', pack], { env: bare, stdio: ['ignore', 'pipe', 'inherit'] }); t.after(() => again.kill('SIGKILL'));
  assert.match(await new Promise(r => again.stdout.once('data', d => r(String(d)))), /http:/, 'a killed server does not lock the folder for good');
});

// ------------------------------------------------ the verifier and the library
test('the OpenSCAD plate has the shape’s cells in the right places, and says what was not checked', () => {
  for(const p of PACK.puzzles.filter(q => q.par)){
    const cells = decodeCells(p, p.par.best_cells), code = shapeToScad(p, cells), h = p.cell_mm, got = new Uint8Array(cells.length);
    const kept = [...cells.keys()].filter(i => cells[i]), x0 = Math.min(...kept.map(i => i % p.nx)), y1 = Math.max(...kept.map(i => Math.floor(i / p.nx)));
    for(const m of code.matchAll(/translate\(\[([\d.]+), ([\d.]+)\]\) square\(\[([\d.]+), cell\]\)/g))
      for(let k = 0; k < Math.round(m[3] / h); k++) got[(y1 - Math.round(m[2] / h)) * p.nx + x0 + Math.round(m[1] / h) + k]++;      // up in the part is up on the board
    assert.deepEqual(got, cells, p.id);
    const notes = code.split('\n').filter(l => l.startsWith('// NOTE:')).join('\n');
    for(const w of ['buckling', 'fasteners', 'layer adhesion', 'creep', 'not checked']) assert.ok(notes.includes(w), w);
    assert.doesNotMatch(code, /SIMP|optimiz/i, 'it did not come from the Load map');
    for(const k of ['// PART: ', '// KIND: mechanical', '// SPEC-BEGIN', '// --- end parameters ---', 'module main()']) assert.ok(code.includes(k), k);
  }
});

test('verify.mjs checks codes, files and logs, and lets only a lighter shape into the library', () => {
  const dir = tmp(), lib = path.join(dir, 'lib.json'), pack = path.join(dir, 'pack.json'), P = testPack(2), [p, q] = P.puzzles; fs.writeFileSync(pack, JSON.stringify(P));
  const run = (...a) => spawnSync(process.execPath, [path.join(root, 'crowd', 'verify.mjs'), ...a, '--pack', pack, '--library', lib], { encoding: 'utf8' }), read = () => JSON.parse(fs.readFileSync(lib, 'utf8')).puzzles;
  const code = (z, hex) => `FW1.${z.id}.${hex}`;
  let r = run('--seed-library'); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /not checked/);
  const seeded = read(); assert.deepEqual(Object.keys(seeded), [p.id, q.id]);
  assert.deepEqual(Object.keys(seeded[p.id]).sort(), ['cells', 'date', 'defl_mm', 'grams', 'key', 'sf', 'source']); assert.equal(seeded[p.id].source, 'computer search');
  const fine = evaluate(p, decodeCells(p, p.par.best_cells), { refine: 4 }); near(seeded[p.id].sf, fine.sf, 1e-3, 'refined safety factor'); near(seeded[p.id].defl_mm, fine.defl_mm, 1e-3, 'refined deflection');
  r = run(code(p, winner(p)), '--accept'); assert.equal(r.status, 0); assert.match(r.stdout, /not lighter/); assert.deepEqual(read(), seeded);
  // Make the record on file heavy, as if the computer had done worse: now the same player shape gets in.
  const L = JSON.parse(fs.readFileSync(lib, 'utf8')); L.puzzles[p.id].grams = p.par.bot; fs.writeFileSync(lib, JSON.stringify(L));
  const notes = path.join(dir, 'notes.txt'); fs.writeFileSync(notes, `from the forum: ${code(p, winner(p))} and thanks\n`);
  r = run(notes, '--accept', '--scad', path.join(dir, 'scad')); assert.equal(r.status, 0, r.stderr); assert.equal(read()[p.id].source, 'player'); assert.equal(read()[p.id].cells, winner(p)); assert.ok(fs.existsSync(path.join(dir, 'scad', `${p.id}.scad`)));
  for(const bad of [code(p, '0'.repeat(36)), code(p, '00'), 'FW1.unknown.00', path.join(dir, 'missing.txt')]) assert.notEqual(run(bad).status, 0, bad);
  const log = path.join(dir, 'log.jsonl'), line = (z, solution, score, valid = true) => JSON.stringify({ t: 'answer', puzzle: z.id, key: puzzleKey(z), solution, verdict: { valid, score } });
  fs.writeFileSync(log, [line(p, 'aa', 5), line(p, 'bb', 4), line(p, 'cc', 1, false), line({ ...p, t_mm: 1 }, 'dd', 2)].join('\n'));
  assert.deepEqual(codesIn(log, P.puzzles), [`FW1.${p.id}.bb`]);
});

test('the committed library holds what its shapes really measure, and names nobody', { skip: fs.existsSync(path.join(root, 'crowd', 'library.json')) ? false : 'no library yet' }, () => {
  const lib = JSON.parse(fs.readFileSync(path.join(root, 'crowd', 'library.json'), 'utf8'));
  assert.deepEqual(Object.keys(lib), Object.keys(emptyLibrary()));
  for(const [id, e] of Object.entries(lib.puzzles)){
    const p = PACK.puzzles.find(q => q.id === id); assert.ok(p, `${id} is in the pack`);
    assert.equal(e.key, puzzleKey(p), `${id} has changed since: node crowd/verify.mjs --seed-library`);
    const cells = decodeCells(p, e.cells), v = verifyShape(p, cells), again = emptyLibrary(); assert.ok(v.ok, id);
    addToLibrary(again, p, cells, v, e.source, e.date); assert.deepEqual(e, again.puzzles[id]);
    assert.ok(['computer search', 'player'].includes(e.source)); assert.match(e.date, /^\d{4}-\d\d-\d\d$/);
    if(p.par) assert.ok(e.grams <= p.par.best + 1e-3, `${id}: puzzles.json has a lighter shape: node crowd/verify.mjs --seed-library`);
  }
});

// ------------------------------------------------ the pilot: every log here is made up and says so
/* `wins` of `n` puzzles where the players' best is lighter than the computer's by more than the margin. */
function fakePilot({ n = RULE.puzzles, players = RULE.players, wins = 0 }){
  const pack = testPack(n), p0 = pack.puzzles[0], good = winner(p0), theirs = p0.par.best, g = +gramsOf(p0, decodeCells(p0, good)).toFixed(3), lines = [];
  pack.puzzles.forEach((p, k) => {
    p.par.best = k < wins ? +(g * 1.02).toFixed(3) : theirs;
    for(let i = 0; i < players; i++){
      const e = { synthetic: true, attempt: `${k}-${i}`, player: `made-up-${i}`, puzzle: p.id, key: puzzleKey(p), rules: FEATHER_RULES, at: '2026-05-04T12:00:00.000Z' }, beat = i % 3 === 0;
      lines.push({ ...e, t: 'open' });
      if(i % 10 === 9 && players > 30) continue;      // some give up
      lines.push({ ...e, t: 'answer', solution: beat ? good : encodeCells(cellsFromMask(p)), took_ms: 60000, verdict: { valid: true, score: beat ? g : +gramsOf(p, cellsFromMask(p)).toFixed(3), beat_bot: beat }, known: null, paid: beat && i < 6, kind: 'beat_bot' });
    }
  });
  return { lines, puzzles: pack.puzzles };
}
const chance = grams => ({ nullFor: () => ({ grams, solves: 0, ideas: 0 }) }), NEVER = chance(Infinity);

test('pilot: GO, EXTEND, KILL and not enough data, each from a made-up log', () => {
  const of = (o, opt) => { const { lines, puzzles } = fakePilot(o); return analyse(lines, puzzles, { ...NEVER, ...opt }); };
  const go = of({ wins: 12 }); assert.equal(go.decision, 'GO'); assert.equal(go.share, 0.6); assert.ok(go.lo > RULE.line);
  assert.equal(of({ wins: 0 }).decision, 'KILL');
  assert.equal(of({ wins: 3 }).decision, 'EXTEND'); assert.equal(of({ wins: 3 }, { secondLook: true }).decision, 'KILL', 'extended once, then killed'); assert.equal(of({ wins: 12 }, { secondLook: true }).decision, 'GO');
  assert.equal(of({ wins: 5 }).decision, 'EXTEND', 'a quarter of 20 is not enough when the interval reaches 10%');
  for(const few of [{ wins: 12, n: 19 }, { wins: 12, players: 29 }]) assert.equal(of(few).decision, 'NOT ENOUGH DATA');
  const text = describe(go); assert.match(text, /^SYNTHETIC LOG/); assert.match(text, /DECISION: GO$/); assert.match(text, /answered +100%/); assert.match(text, /beat the bot +33% \(200 of 600\)/); assert.match(text, /boosts paid +40/);
  assert.match(describe(of({ players: 40 })), /answered +90% \(720 of 800\)/);
  assert.equal(describe(of({ n: 3 })).split('\n').pop(), 'DECISION: not enough data');
});

test('pilot: chance, copies of the computer and answers too fast for a person do not count as people', () => {
  const { lines, puzzles } = fakePilot({ wins: 12 }), run = (ls, opt = NEVER) => analyse(ls, puzzles, opt);
  assert.equal(run(lines, chance(1)).decision, 'KILL', 'random ideas did as well with the same Trim');
  for(const change of [{ took_ms: PAY.person_ms - 1 }, { known: 'best' }]) assert.equal(run(lines.map(e => e.t === 'answer' ? { ...e, ...change } : e)).share, 0);
  assert.equal(run(lines.map(e => ({ ...e, rules: 'feather-0' }))).decision, 'NOT ENOUGH DATA'); assert.equal(run(lines).skipped, 0);
  const lie = lines.map(e => e.t === 'answer' && e.verdict.beat_bot ? { ...e, verdict: { ...e.verdict, score: 0.5 } } : e);
  assert.throws(() => run(lie), /does not agree/, 'the best shapes are weighed again');
  assert.equal(run(lines.map(e => ({ ...e, player: 'the same one' }))).decision, 'NOT ENOUGH DATA', '30 players, not 30 answers');
});

test('pilot: the null run repeats, spends its solves, and gives an idea for every answer', () => {
  const p = testPack(1).puzzles[0], a = nullSearch(p, { solves: 150, ideas: 1 }), b = nullSearch(p, { solves: 150, ideas: 1 }), c = nullSearch(p, { solves: 1, ideas: 4 });
  assert.deepEqual(a, b); assert.ok(a.solves >= 150); assert.equal(c.ideas, 4); assert.ok(a.grams <= p.full_grams);
  const [lo, hi] = exactInterval(5, 20); near(lo, 0.0866, 0.002, 'Clopper-Pearson, 5 of 20'); near(hi, 0.4910, 0.002, 'Clopper-Pearson, 5 of 20'); near(exactInterval(0, 20)[1], 1 - 0.025 ** (1 / 20), 1e-9, '0 of 20');
  assert.deepEqual(decide(Array(20).fill(0)).hi, 0, 'the bootstrap of no wins is 0 to 0: the README says why that is too sure');
});
