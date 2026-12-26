// crowd/verify.mjs — check a Featherweight shape the slow way, and keep the lightest ones in crowd/library.json.
//   node crowd/verify.mjs CODE_OR_FILE...            result codes (FW1.<puzzle>.<hex>), files holding them, or the
//                                                    server's attempts.jsonl (its lightest valid shape per puzzle)
//        --accept        put a shape into the library when it is lighter than the one on record
//        --scad DIR      also write each shape as an OpenSCAD plate
//   node crowd/verify.mjs --seed-library             fill the library from the computer's best shapes in puzzles.json
//   node crowd/verify.mjs --time                     how long one server check takes, per puzzle
//   --pack FILE  --library FILE                      other files than crowd/puzzles.json and crowd/library.json
//
// The rule of the game is two elements per cell (fem-r2), and that decides the score. It reads thin struts about a
// tenth too stiff, so every shape is solved again with four per cell (fem-r4) before anyone relies on it. The
// library says nothing about who found a shape, only whether a computer or a player did.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEATHER_RULES, checkPuzzle, encodeCells, evaluate, readResultCode, resultCode } from './engine.mjs';
import { TOPO_MATERIALS, topoToScad } from './topo.gen.mjs';
import { lighter, puzzleKey, readLog } from './boost.mjs';

export const REFINED_SHARE = 0.95;     // share of the puzzle's safety factor that must be left on the finer mesh
const NOT_CHECKED = 'buckling, fasteners, layer adhesion and creep were not checked';
const here = path.dirname(fileURLToPath(import.meta.url));

/* Both meshes. padSf is the lowest safety factor among the cells that touch a pad: the rule leaves those out,
   because a pad is an idealised grip, and leaving them out in silence would hide where a real part may give. */
export function verifyShape(p, cells){
  const rule = evaluate(p, cells);
  if(!rule.ok) return { ok: false, rule, fine: null, reasons: rule.reasons };
  const fine = evaluate(p, cells, { refine: 4 }), ok = fine.sf >= REFINED_SHARE * p.limits.sf;
  let peak = 0; for(let i = 0; i < cells.length; i++) if(cells[i] && fine.nearPad[i]) peak = Math.max(peak, fine.vm[i]);
  return { ok, rule, fine, padSf: TOPO_MATERIALS[p.material].sy / peak, reasons: ok ? [] : ['too weak on the finer mesh'] };
}

/* The part as an OpenSCAD plate. Our cells run along the rows, the solver's elements run down the columns. */
export function shapeToScad(p, cells){
  const x = new Float64Array(p.nx * p.ny);
  for(let ey = 0; ey < p.ny; ey++) for(let ex = 0; ex < p.nx; ex++) x[ex * p.ny + ey] = cells[ey * p.nx + ex];
  const notes = `// NOTE: a shape from the Featherweight puzzle "${p.id}", ${p.nx} x ${p.ny} cells of ${p.cell_mm} mm; the outline is stepped at the cell size, so smooth it before making it
// NOTE: held as the puzzle holds it and loaded with ${p.load_N} N, in the plane of the plate, in ${TOPO_MATERIALS[p.material].name}
// NOTE: ${NOT_CHECKED}, and no screw holes are drawn
`;
  // topoToScad's own notes and comment describe the Load map's optimizer, which this shape did not come from.
  return topoToScad({ mesh: { nelx: p.nx, nely: p.ny, h: p.cell_mm } }, x, p.t_mm, `${p.title} (Featherweight)`)
    .replace(/(?:\/\/ NOTE: .*\n)+/, () => notes).replace('element size of the optimization mesh', 'cell size of the puzzle grid');
}

export const emptyLibrary = () => ({ v: 1, game: 'feather', rules: FEATHER_RULES, about: `The lightest shape known for each puzzle. sf and defl_mm are from the finer mesh (fem-r4). For all of them ${NOT_CHECKED}.`, puzzles: {} });
export const onRecord = (p, lib) => { const e = lib.puzzles[p.id]; return e && e.key === puzzleKey(p) ? e.grams : p.par ? p.par.best : Infinity; };
export function addToLibrary(lib, p, cells, v, source, date = new Date().toISOString().slice(0, 10)){
  lib.puzzles[p.id] = { key: puzzleKey(p), cells: encodeCells(cells), grams: +v.fine.grams.toFixed(3), sf: +v.fine.sf.toFixed(3), defl_mm: +v.fine.defl_mm.toPrecision(4), source, date };
}

export function codesIn(arg, puzzles){
  if(/^FW1\./.test(arg)) return [arg];
  if(!fs.existsSync(arg)) throw new Error(`${arg}: not a result code and not a file`);
  const fd = fs.openSync(arg, 'r'), head = Buffer.alloc(64); fs.readSync(fd, head, 0, 64, 0); fs.closeSync(fd);
  if(!head.toString('utf8').trimStart().startsWith('{')) return fs.readFileSync(arg, 'utf8').match(/\bFW1\.[a-z0-9-]+\.[0-9a-f]+/g) || [];
  const best = new Map();      // a server log, read line by line: it can be larger than Node can hold as one text
  readLog(arg, e => { if(e.t === 'answer' && e.verdict.valid && puzzles.some(p => p.id === e.puzzle && puzzleKey(p) === e.key))
    if(!best.has(e.puzzle) || e.verdict.score < best.get(e.puzzle).verdict.score) best.set(e.puzzle, e); });
  return [...best.values()].map(e => `FW1.${e.puzzle}.${e.solution}`);
}

function report(p, v, record){
  const row = (k, s) => console.log('  ' + k.padEnd(15) + s), L = p.limits, f = v.fine, r = v.rule;
  console.log(`${p.id} (${p.title})`);
  row('weight', `${r.grams.toFixed(3)} g; bot ${p.par ? p.par.bot + ' g' : 'not run yet'}, lightest on record ${Number.isFinite(record) ? record.toFixed(3) + ' g' : 'none'}`);
  if(r.sf === null) return row('rule', `fails: ${r.reasons.join(', ')}`);
  row('rule, fem-r2', `${r.ok ? 'passes' : 'FAILS (' + r.reasons.join(', ') + ')'}: safety factor ${r.sf.toFixed(2)} (needs ${L.sf}), moves ${r.defl_mm.toPrecision(3)} mm (may move ${L.defl_mm})`);
  if(!f) return;
  const over = 100 * (f.defl_mm / L.defl_mm - 1);
  row('finer, fem-r4', `${v.ok ? 'holds' : 'TOO WEAK'}: safety factor ${f.sf.toFixed(2)} (needs ${+(REFINED_SHARE * L.sf).toFixed(3)})`);
  row('', `moves ${f.defl_mm.toPrecision(3)} mm, ${100 * (f.defl_mm / r.defl_mm - 1) >= 0 ? (100 * (f.defl_mm / r.defl_mm - 1)).toFixed(0) + '% more' : 'less'} than the rule's mesh says${over > 0 ? `, and ${over.toFixed(0)}% past the puzzle's limit` : ''}`);
  row('at the pads', `lowest safety factor ${v.padSf.toFixed(2)} in the cells that touch a pad, which the rule leaves out`);
  row('NOTE', `${NOT_CHECKED}. The safety factor is on the average stress of a cell; a strut one cell wide in bending has about twice that at its surface.`);
}

/* CPU time of the check the server makes, on the computer's best shape of each puzzle. */
function timing(puzzles){
  const all = [];
  for(const p of puzzles.filter(q => q.par)){
    const { cells } = readResultCode(`FW1.${p.id}.${p.par.best_cells}`, puzzles), ms = [];
    for(let i = 0; i < 25; i++){ const t = process.cpuUsage(); evaluate(p, cells); const u = process.cpuUsage(t); if(i > 4) ms.push((u.user + u.system) / 1000); }
    ms.sort((a, b) => a - b); all.push(ms[10]);
    console.log(p.id.padEnd(15), `${p.nx}x${p.ny}`.padEnd(6), `${p.loads.length} load case${p.loads.length > 1 ? 's' : ''}`.padEnd(13), `${ms[10].toFixed(1)} ms of CPU (middle of 20)`);
  }
  const mean = all.reduce((a, b) => a + b, 0) / all.length;
  console.log(`mean over puzzles ${mean.toFixed(1)} ms, so a million answers take ${(mean * 1e6 / 3.6e6).toFixed(1)} CPU-hours. Multiply by what an hour of one core costs you. The web server's own work is not in this.`);
}

function main(argv){
  const take = k => { const i = argv.indexOf('--' + k); return i < 0 ? null : argv.splice(i, 2)[1]; }, has = k => { const i = argv.indexOf('--' + k); return i >= 0 && !!argv.splice(i, 1); };
  const packFile = take('pack') || path.join(here, 'puzzles.json'), libFile = take('library') || path.join(here, 'library.json'), scadDir = take('scad');
  const accept = has('accept'), seed = has('seed-library'), time = has('time');
  const { puzzles } = JSON.parse(fs.readFileSync(packFile, 'utf8')); puzzles.forEach(checkPuzzle);
  if(time) return timing(puzzles);
  if(!argv.length && !seed){ console.error('usage: node crowd/verify.mjs CODE_OR_FILE... [--accept] [--scad DIR] | --seed-library | --time'); process.exit(2); }
  const lib = fs.existsSync(libFile) ? JSON.parse(fs.readFileSync(libFile, 'utf8')) : emptyLibrary();
  let bad = 0, added = 0;
  const jobs = seed ? puzzles.map(p => ({ p, code: p.par && resultCode(p, readResultCode(`FW1.${p.id}.${p.par.best_cells}`, puzzles).cells) })) : argv.flatMap(a => { const c = codesIn(a, puzzles); if(!c.length){ console.error(`${a}: no result code in it`); bad++; } return c.map(code => ({ code })); });
  for(const { p: q, code } of jobs){
    if(!code){ console.log(`${q.id}: no computer shape yet (node crowd/bots.mjs), skipped`); continue; }
    let puzzle, cells;
    try { ({ puzzle, cells } = readResultCode(code, puzzles)); } catch(err){ console.error(`${code.slice(0, 60)}: ${err.message}`); bad++; continue; }
    const v = verifyShape(puzzle, cells), record = onRecord(puzzle, lib), mine = lib.puzzles[puzzle.id];
    report(puzzle, v, record);
    if(!v.ok) bad++;
    else if(scadDir){ fs.mkdirSync(scadDir, { recursive: true }); const f = path.join(scadDir, `${puzzle.id}.scad`); fs.writeFileSync(f, shapeToScad(puzzle, cells)); console.log(`  written        ${f}`); }
    // A computer shape goes in as soon as there is no entry for this very puzzle; a player's has to beat the record.
    if(v.ok && (seed || accept)){
      if(lighter(puzzle, v.rule.grams, record) || (seed && !(mine && mine.key === puzzleKey(puzzle)))){ addToLibrary(lib, puzzle, cells, v, seed ? 'computer search' : 'player'); added++; console.log('  library        added'); }
      else console.log('  library        not lighter than the shape on record, left as it is');
    }
  }
  if(added){ const tmp = libFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(lib, null, 1) + '\n'); fs.renameSync(tmp, libFile); }
  process.exit(bad ? 1 : 0);
}
if(process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
