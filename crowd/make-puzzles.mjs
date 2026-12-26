// crowd/make-puzzles.mjs — the puzzle pack: real part shapes as grids, with loads and limits.
//   node crowd/make-puzzles.mjs            write crowd/puzzles.json (scores to beat are kept if already there)
// The scores to beat come from crowd/bots.mjs, never from a hand.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkPuzzle, cellsFromMask, evaluate } from './engine.mjs';

const rows = (nx, ny, f) => Array.from({ length: ny }, (_, y) => Array.from({ length: nx }, (_, x) => f(x, y)).join(''));
const inBox = (x, y, a, b, c, d) => x >= a && x < c && y >= b && y < d;
const hold = (x0, y0, x1, y1, dx = 1, dy = 1) => ({ x0, y0, x1, y1, dx, dy });
const push = (x0, y0, x1, y1, Fx, Fy) => ({ x0, y0, x1, y1, Fx, Fy });
// y runs down on the grid; Fy is up, as in load-map.html, so a hanging load is negative.

/* `need` is what the full plate has to spare: its safety factor over the limit and its deflection limit (times `bend`) over
   its own deflection: with a small `bend` stiffness decides, with a large one strength does. The load is then set so that a good shape keeps roughly a third of the plate. */
const PARTS = [
  { id: 'first-shelf', kind: 'tutorial', title: 'First shelf', about: 'A small arm bolted to a wall with a weight on its end.', nx: 16, ny: 9, cell_mm: 5, t_mm: 5, material: 'PA12-SLS',
    mask: rows(16, 9, (x, y) => (x === 0 && (y < 2 || y > 6)) || (x > 13 && y === 0) ? '#' : '.'),
    supports: [hold(0, 0, 0, 2), hold(0, 7, 0, 9)], loads: [[push(14, 0, 16, 0, 0, -1)]], bend: 1.4, spare: 3.2 },
  { id: 'shelf-bracket', title: 'Shelf bracket', about: 'Two screws in the wall, a loaded shelf along the top.', nx: 26, ny: 22, cell_mm: 5, t_mm: 6, material: 'PA12-SLS',
    mask: rows(26, 22, (x, y) => (x === 0 && (inBox(x, y, 0, 1, 1, 4) || inBox(x, y, 0, 17, 1, 20))) || y === 0 ? '#' : '.'),
    supports: [hold(0, 1, 0, 4), hold(0, 17, 0, 20)], loads: [[push(2, 0, 26, 0, 0, -1)]], spare: 5 },
  { id: 'wall-hook', title: 'Wall hook', about: 'The bag strap sits in the notch, so nothing can go there.', nx: 22, ny: 26, cell_mm: 3, t_mm: 8, material: 'PA12-SLS',
    mask: rows(22, 26, (x, y) => inBox(x, y, 7, 0, 17, 15) ? 'x' : inBox(x, y, 19, 0, 22, 9) ? 'x' : (x === 0 && (inBox(x, y, 0, 2, 1, 5) || inBox(x, y, 0, 18, 1, 21))) || inBox(x, y, 10, 15, 14, 16) || inBox(x, y, 17, 9, 19, 10) ? '#' : '.'),
    supports: [hold(0, 2, 0, 5), hold(0, 18, 0, 21)], loads: [[push(10, 15, 14, 15, 0, -1)]], bend: 2.2, spare: 4 },
  { id: 'l-bracket', title: 'Corner bracket', about: 'Held along the top, loaded at the end of the foot. The inside corner is where these crack.', nx: 24, ny: 24, cell_mm: 5, t_mm: 6, material: '6061-T6',
    mask: rows(24, 24, (x, y) => x >= 10 && y < 14 ? 'x' : y === 0 && x < 10 ? '#' : x > 21 && y === 14 ? '#' : '.'),
    supports: [hold(0, 0, 10, 0)], loads: [[push(22, 14, 24, 14, 0, -1)]], bend: 2, spare: 4 },
  { id: 'footbridge', title: 'Footbridge', about: 'People walk on the deck, boats pass under the middle. Both ends are bolted down, so they cannot lift.', nx: 36, ny: 14, cell_mm: 50, t_mm: 40, material: '6061-T6',
    mask: rows(36, 14, (x, y) => y === 0 ? '#' : inBox(x, y, 8, 9, 28, 14) ? 'x' : y === 13 && (x < 2 || x > 33) ? '#' : '.'),
    supports: [hold(0, 14, 2, 14, 0, 1), hold(34, 14, 36, 14, 0, 1), hold(0, 14, 0, 14, 1, 1)], loads: [[push(0, 0, 36, 0, 0, -1)]], spare: 5 },
  { id: 'two-way-beam', title: 'Two-way beam', about: 'The load can sit on the left or on the right, and both must hold. The feet are bolted down, so they cannot lift.', nx: 32, ny: 12, cell_mm: 10, t_mm: 10, material: '6061-T6',
    mask: rows(32, 12, (x, y) => (y === 11 && (x < 2 || x > 29)) || (y === 0 && (inBox(x, y, 8, 0, 11, 1) || inBox(x, y, 21, 0, 24, 1))) ? '#' : '.'),
    supports: [hold(0, 12, 2, 12, 0, 1), hold(30, 12, 32, 12, 0, 1), hold(0, 12, 0, 12, 1, 1)], loads: [[push(8, 0, 11, 0, 0, -1)], [push(21, 0, 24, 0, 0, -1)]], bend: 1.2, spare: 5 },
  { id: 'camera-arm', title: 'Camera arm', about: 'The camera pulls down when still and sideways when the stand is knocked.', nx: 30, ny: 16, cell_mm: 4, t_mm: 6, material: 'PA12-SLS',
    mask: rows(30, 16, (x, y) => (x === 0 && y > 3 && y < 12) || (x > 26 && y > 5 && y < 10) ? '#' : '.'),
    supports: [hold(0, 4, 0, 12)], loads: [[push(30, 6, 30, 10, 0, -1)], [push(30, 6, 30, 10, 1, 0.45)]], bend: 2, spare: 5 },
  { id: 'cable-window', title: 'Cable window', about: 'A cable tray runs through the arm. Work around the hole.', nx: 30, ny: 16, cell_mm: 5, t_mm: 6, material: '6061-T6',
    mask: rows(30, 16, (x, y) => inBox(x, y, 10, 4, 18, 11) ? 'x' : (x === 0 && (y < 3 || y > 12)) || (x > 27 && y > 6 && y < 10) ? '#' : '.'),
    supports: [hold(0, 0, 0, 3), hold(0, 13, 0, 16)], loads: [[push(30, 7, 30, 10, 0, -1)]], bend: 1.6, spare: 4.5 },
];

const nice = v => { const e = 10 ** Math.floor(Math.log10(v)); return Math.round(v / e * 2) / 2 * e; };   // two figures at most: 45, 300, 1500
export function makePack(old = null){
  return { v: 1, game: 'feather', puzzles: PARTS.map(q => {
    const { spare, bend = 0.8, ...rest } = q;
    const p = { game: 'feather', v: 1, kind: 'open', gravity: false, ...rest, limits: { sf: 2, defl_mm: 1e9 } };
    const full = cellsFromMask(p), one = evaluate({ ...p, id: p.id + '-unit' }, full);
    const N = nice(one.sf / p.limits.sf / spare);
    p.loads = p.loads.map(c => c.map(l => ({ ...l, Fx: +(l.Fx * N).toFixed(1), Fy: +(l.Fy * N).toFixed(1) })));
    p.load_N = N;
    p.limits.defl_mm = +(one.defl_mm * N * spare * bend).toPrecision(2);
    p.full_grams = +evaluate(p, full).grams.toFixed(2);
    checkPuzzle(p);
    const was = old && old.puzzles.find(o => o.id === p.id);
    if(was && was.par && JSON.stringify({ ...was, par: 0 }) === JSON.stringify({ ...p, par: 0 })) p.par = was.par;
    return p;
  }) };
}
if(process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)){
  const f = fileURLToPath(new URL('./puzzles.json', import.meta.url));
  const old = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null, pack = makePack(old);
  fs.writeFileSync(f, JSON.stringify(pack, null, 1) + '\n');
  for(const p of pack.puzzles){ const e = evaluate(p, cellsFromMask(p)); console.log(p.id.padEnd(15), `${p.nx}x${p.ny}`, `${p.load_N} N`, `full ${e.grams.toFixed(1)} g sf ${e.sf.toFixed(1)} defl ${e.defl_mm.toFixed(2)}/${p.limits.defl_mm} mm`, e.ok ? 'ok' : e.reasons.join(', '), p.par ? '' : 'no scores yet'); }
}
