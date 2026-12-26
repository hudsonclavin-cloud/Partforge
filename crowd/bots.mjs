// crowd/bots.mjs — what a computer does with the same tool the player has. The scores to beat come from here.
//   node crowd/bots.mjs [--evals 6000] [--jobs 4] [--only id,id]     writes `par` into crowd/puzzles.json
// The budget is a number of finite element solves, not seconds, so a run gives the same answer on any machine.
//
//   node crowd/bots.mjs --random [--evals 6000] [--jobs 4]              writes crowd/random-ideas.json instead
//
//   node crowd/bots.mjs --bot-only                                      only the scores of the bot, under a minute
//
// bot:    the Trim button pressed on the full plate. This is the score that earns a boost when beaten.
// best:   the lightest shape found by a real search with that budget per job, over all jobs. This is the record.
// runs:   each job searches alone from its own random start, and its result is kept, so the spread between
//         them says whether the puzzle is settled. When all jobs land on the same weight a person has
//         nothing to add and the puzzle should be retired.
// random: no thinking at all: random bold ideas, each finished by Trim, with the same budget per job. Whatever this
//         reaches, a crowd reaches by pressing buttons. Only the distance from here to `best` can be skill.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cellsFromMask, checkShape, evaluate, autoTrim, trimPass, trim, runAll, encodeCells, FEATHER_RULES } from './engine.mjs';

export function rngOf(seed){ let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* Paint (v = 1) or cut (v = 0) a straight brush stroke, never touching fixed or forbidden cells. */
export function stroke(p, cells, x0, y0, x1, y1, width, v){
  const L = Math.hypot(x1 - x0, y1 - y0) || 1;
  for(let y = 0; y < p.ny; y++) for(let x = 0; x < p.nx; x++){
    if(p.mask[y][x] !== '.') continue;
    const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / (L * L)));
    if(Math.hypot(x - x0 - t * (x1 - x0), y - y0 - t * (y1 - y0)) <= width / 2) cells[y * p.nx + x] = v;
  }
}
export const oneTrim = p => runAll(autoTrim(p, cellsFromMask(p)));

/* A random bold idea: the full plate with a few random strokes and holes taken out, repaired until it passes. */
export function randomIdea(p, rng){
  for(let k = 6; k >= 0; k--){
    const c = cellsFromMask(p);
    for(let i = 0; i < k; i++) stroke(p, c, rng() * p.nx, rng() * p.ny, rng() * p.nx, rng() * p.ny, 1.5 + 4 * rng(), 0);
    for(const j of checkShape(p, c).loose) if(p.mask[Math.floor(j / p.nx)][j % p.nx] === '.') c[j] = 0;
    if(checkShape(p, c).ok && evaluate(p, c, { refine: 1 }).ok && evaluate(p, c).ok) return c;
  }
  return cellsFromMask(p);
}

/* Search: add a strut or two, thicken or cut something, trim with noise, keep it if it is lighter (or, early on,
   slightly heavier). Stops after maxEvals finite element solves, or on the clock when
   `seconds` is given (then the answer depends on the machine). */
export function search(p, { seed = 1, seconds = Infinity, maxEvals = 6000, start = null, now = () => performance.now() } = {}){
  const rng = rngOf(seed), t0 = now(), end = t0 + seconds * 1000;
  let evals = 0; const track = r => { evals += r.solves; return r; };
  let cur = track(runAll(trimPass(p, start || (seed % 4 === 1 ? cellsFromMask(p) : randomIdea(p, rng)), { rng })));
  let best = cur; const log = [{ evals, grams: best.ev.grams }];
  while(now() < end && evals < maxEvals){
    const done = Math.min(1, Math.max(Number.isFinite(maxEvals) ? evals / maxEvals : 0, Number.isFinite(seconds) ? (now() - t0) / (seconds * 1000) : 0));
    const c = Uint8Array.from(cur.cells), kept = []; for(let i = 0; i < c.length; i++) if(c[i]) kept.push(i);
    const at = () => { const i = kept[Math.floor(rng() * kept.length)]; return [i % p.nx, Math.floor(i / p.nx)]; };
    const n = 1 + Math.floor(rng() * 3);
    for(let k = 0; k < n; k++){ const [a, b] = at(), [d, e] = at(); stroke(p, c, a, b, d, e, 1 + 2 * rng(), 1); }
    if(rng() < 0.6){ const [a, b] = at(); stroke(p, c, a, b, a + (rng() - .5) * 8, b + (rng() - .5) * 8, 1 + 2 * rng(), 0); }
    const sh = checkShape(p, c);
    for(const j of sh.loose) if(p.mask[Math.floor(j / p.nx)][j % p.nx] === '.') c[j] = 0;
    // Strokes meet at corners all the time: fill one side of each such touch.
    for(const nd of checkShape(p, c).corners){ const X = nd % (p.nx + 1), Y = Math.floor(nd / (p.nx + 1)); for(const i of [Y*p.nx + X, Y*p.nx + X-1, (Y-1)*p.nx + X, (Y-1)*p.nx + X-1]) if(!c[i] && p.mask[Math.floor(i / p.nx)][i % p.nx] === '.'){ c[i] = 1; break; } }
    if(!checkShape(p, c).ok) continue;
    evals++; if(!evaluate(p, c).ok) continue;
    const r = track(runAll(trimPass(p, c, { rng, fineSolves: 40 })));      // one pass each: it comes back to a good shape anyway
    const T = 0.02 * cur.ev.grams * (1 - done) ** 2;
    if(r.ev.grams <= cur.ev.grams || rng() < Math.exp(-(r.ev.grams - cur.ev.grams) / Math.max(T, 1e-9))) cur = r;
    if(r.ev.grams < best.ev.grams - 1e-9){ best = r; log.push({ evals, grams: best.ev.grams }); }
  }
  const done = track(runAll(trim(p, best.cells, { refine: 2, batch: 1, maxSolves: 400 })));
  if(done.ev.ok && done.ev.grams <= best.ev.grams) best = done;
  return { cells: best.cells, grams: best.ev.grams, evals, log };
}

export function randomRun(p, { seed = 1, maxEvals = 6000 } = {}){
  const rng = rngOf(1000 + seed), bot = oneTrim(p).ev.grams, grams = []; let evals = 0, best = null;
  while(evals < maxEvals){ const r = runAll(autoTrim(p, randomIdea(p, rng))); evals += r.solves; grams.push(r.ev.grams); if(!best || r.ev.grams < best.ev.grams) best = r; }
  return { grams: best.ev.grams, cells: best.cells, evals, ideas: grams.length, beat_bot: grams.filter(g => g < bot - 1e-6).length };
}

if(!isMainThread && workerData && workerData.featherRandom){
  const r = randomRun(workerData.p, workerData.opts);
  parentPort.postMessage({ ...r, cells: encodeCells(r.cells) });
} else if(!isMainThread && workerData && workerData.featherBot){
  const { p, opts } = workerData, r = search(p, opts);
  parentPort.postMessage({ grams: r.grams, cells: encodeCells(r.cells), evals: r.evals });
} else if(process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)){
  const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1]; };
  const maxEvals = +arg('evals', 6000), jobs = +arg('jobs', 4), only = arg('only', '');
  const f = fileURLToPath(new URL('./puzzles.json', import.meta.url)), pack = JSON.parse(fs.readFileSync(f, 'utf8'));
  const all = (p, mode) => Promise.all(Array.from({ length: jobs }, (_, k) => new Promise((ok, no) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { [mode]: true, p, opts: { seed: k + 1, maxEvals } } });
    w.on('message', ok); w.on('error', no);
  })));
  const random = process.argv.includes('--random'), rf = fileURLToPath(new URL('./random-ideas.json', import.meta.url));
  const table = random && fs.existsSync(rf) ? JSON.parse(fs.readFileSync(rf, 'utf8')) : { v: 1, what: 'random bold ideas, each finished by Trim: node crowd/bots.mjs --random', puzzles: {} };
  for(const p of pack.puzzles){
    if(only && !only.split(',').includes(p.id)) continue;
    if(process.argv.includes('--bot-only')){
      const bot = oneTrim(p), was = p.par.bot;
      p.par.bot = +bot.ev.grams.toFixed(3); p.par.bot_cells = encodeCells(bot.cells);
      fs.writeFileSync(f, JSON.stringify(pack, null, 1) + '\n'); console.log(p.id.padEnd(15), `bot ${was} g -> ${p.par.bot} g (${bot.solves} solves), best ${p.par.best} g`);
      continue;
    }
    if(random){
      // No shapes in this file: they beat the bot, and the file is public.
      const runs = (await all(p, 'featherRandom')).sort((a, b) => a.grams - b.grams), sum = k => runs.reduce((a, r) => a + r[k], 0);
      const e = table.puzzles[p.id] = { rules: FEATHER_RULES, best: +runs[0].grams.toFixed(3), runs: runs.map(r => +r.grams.toFixed(3)), evals_per_run: maxEvals, evals: runs.map(r => r.evals), ideas: sum('ideas'), beat_bot: sum('beat_bot'), bot: p.par.bot, search_best: p.par.best };
      fs.writeFileSync(rf, JSON.stringify(table, null, 1) + '\n');
      console.log(p.id.padEnd(15), `random best ${e.best} g, search best ${p.par.best} g (${((e.best / p.par.best - 1) * 100).toFixed(1)}% heavier)`, `${e.beat_bot} of ${e.ideas} ideas beat the bot`);
      continue;
    }
    const bot = oneTrim(p), runs = await all(p, 'featherBot');
    runs.sort((a, b) => a.grams - b.grams);
    p.par = { rules: FEATHER_RULES, bot: +bot.ev.grams.toFixed(3), bot_cells: encodeCells(bot.cells), best: +runs[0].grams.toFixed(3), best_cells: runs[0].cells, runs: runs.map(r => +r.grams.toFixed(3)), evals_per_run: maxEvals, evals: runs.map(r => r.evals) };
    const pc = g => (g / p.full_grams * 100).toFixed(1) + '%';
    console.log(p.id.padEnd(15), `full ${p.full_grams} g`, `bot ${p.par.bot} (${pc(p.par.bot)})`, `runs ${runs.map(r => pc(r.grams)).join(' ')}`, `evals ${runs.map(r => r.evals).join(' ')}`);
    fs.writeFileSync(f, JSON.stringify(pack, null, 1) + '\n');
  }
}
