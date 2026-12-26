// crowd/engine.mjs — the rules of Featherweight, the "make it lighter" game.
//
// One file, used unchanged by the page (crowd/build.mjs inlines it), the server that decides whether a
// submission earns a boost, the bots that set the scores to beat, and the tests. Nobody trusts a score the
// page sends: the server runs evaluate() again on the cells.
//
// A puzzle is a flat plate cut from a grid of nx × ny square cells. The player keeps or removes cells. A
// shape counts when, for every load case,
//   - it is one piece, joined edge to edge (cells that touch only at a corner are not a joint: in the
//     finite element model such a contact is a hinge of zero width, and in plastic it is nothing);
//   - the average stress in every cell away from the pads is at most yield / limits.sf;
//   - no kept point moves more than limits.defl_mm.
// The score is the weight in grams, and lower is better.
//
// [certain]  linear elastic plane stress on bilinear squares, the same solver as load-map.html (its TOPO
//            block, which tests/load-map.test.mjs checks against closed forms).
// [likely]   averaging the stress over a cell. The highest single-element stress at an inside corner has no
//            limit as the mesh is refined, so it cannot be a score. The cell average settles: on a trimmed
//            cantilever it went 3.53, 3.67, 3.71, 3.73, 3.75 MPa for 1, 2, 3, 4, 6 elements per cell.
// NOT CHECKED: buckling, holes and fasteners, layer adhesion, creep, impact, anything out of the plane.
import { TOPO_MATERIALS, topoMesh, topoAnalyze, topoStress, topoGravity } from './topo.gen.mjs';

export const FEATHER_RULES = 'feather-1';   // change when evaluate() can give a different answer for the same cells

/* Cells are a Uint8Array in row order (y first from the top): cells[y*nx + x]. */
export const cellsFromMask = p => { const c = new Uint8Array(p.nx * p.ny); for(let i = 0; i < c.length; i++) c[i] = p.mask[Math.floor(i / p.nx)][i % p.nx] === 'x' ? 0 : 1; return c; };
export function checkPuzzle(p){
  const bad = m => { throw new Error(`puzzle ${p && p.id}: ${m}`); };
  if(!p || p.game !== 'feather') bad('not a feather puzzle');
  if(!(Number.isInteger(p.nx) && Number.isInteger(p.ny) && p.nx >= 4 && p.ny >= 4 && p.nx * p.ny <= 1200)) bad('grid out of range');
  if(!Array.isArray(p.mask) || p.mask.length !== p.ny || p.mask.some(r => r.length !== p.nx || /[^.#x]/.test(r))) bad('mask must be ny rows of nx characters from . # x');
  if(!/^[a-z0-9-]{1,40}$/.test(p.id)) bad('id must be small letters, digits and dashes, as in a result code');
  if(!Object.hasOwn(TOPO_MATERIALS, p.material)) bad(`unknown material ${p.material}`);
  if(!p.limits || ![p.cell_mm, p.t_mm, p.limits.sf, p.limits.defl_mm].every(v => Number.isFinite(v) && v > 0) || p.limits.sf < 1) bad('sizes and limits must be positive');
  if(!Array.isArray(p.supports) || !Array.isArray(p.loads) || !p.supports.length || !p.loads.length) bad('needs supports and loads');
  if(p.loads.some(ls => !Array.isArray(ls) || !ls.some(l => l.Fx || l.Fy))) bad('every load case must push');
  for(const q of [...p.supports, ...p.loads.flat()]) checkPad(p, q, bad);
  return p;
}
/* A pad over cells the player may remove holds or pushes nothing once they are gone: the load disappears into
   the empty cells and a stub passes. So every pad runs along the edge of cells marked #. */
function checkPad(p, q, bad){
  const across = q.x0 !== q.x1, down = q.y0 !== q.y1, x = Math.min(q.x0, q.x1), y = Math.min(q.y0, q.y1);
  if(![q.x0, q.y0, q.x1, q.y1].every(Number.isInteger) || x < 0 || y < 0 || Math.max(q.x0, q.x1) > p.nx || Math.max(q.y0, q.y1) > p.ny || (across && down)) bad('a pad must run straight between cell corners on the grid');
  const at = (X, Y) => Y >= 0 && Y < p.ny && p.mask[Y][X] === '#';
  for(let i = 0; i < Math.max(1, Math.abs(q.x1 - q.x0) + Math.abs(q.y1 - q.y0)); i++){
    const X = x + (across ? i : 0), Y = y + (down ? i : 0);
    if(!(at(X, Y) || (!down && at(X, Y - 1)) || (!across && at(X - 1, Y)) || (!across && !down && at(X - 1, Y - 1)))) bad('every pad must sit on fixed cells (#)');
  }
}

/* Hex, four cells per digit in row order: short enough to paste, and a wrong length is caught. */
export function encodeCells(cells){
  let s = '';
  for(let i = 0; i < cells.length; i += 4) s += ((cells[i] << 3) | ((cells[i+1] || 0) << 2) | ((cells[i+2] || 0) << 1) | (cells[i+3] || 0)).toString(16);
  return s;
}
export function decodeCells(p, hex){
  const n = p.nx * p.ny;
  if(typeof hex !== 'string' || hex.length !== Math.ceil(n / 4) || /[^0-9a-f]/.test(hex)) throw new Error(`expected ${Math.ceil(n / 4)} hex digits`);
  const c = new Uint8Array(n);
  for(let i = 0; i < n; i++) c[i] = (parseInt(hex[i >> 2], 16) >> (3 - (i & 3))) & 1;
  if(encodeCells(c) !== hex) throw new Error('the last digit has cells outside the grid');   // one shape, one code
  return c;
}

/* The finite element problem at `refine` elements per cell side. Pads are given in cell-corner coordinates
   (x 0..nx, y 0..ny, y down), so refining the mesh never changes what is being held or pushed. */
const featherProblems = new Map();
export function problemOf(p, refine = 1){
  const key = `${p.id}|${refine}`, hit = featherProblems.get(key);
  if(hit && hit.puzzle === p) return hit;
  const mesh = topoMesh(p.nx * refine, p.ny * refine, p.cell_mm / refine);
  const line = q => {      // nodes on the axis-parallel segment (x0,y0)–(x1,y1)
    const out = [], x0 = q.x0 * refine, x1 = q.x1 * refine, y0 = q.y0 * refine, y1 = q.y1 * refine;
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for(let i = 0; i <= n; i++) out.push(mesh.node(x0 + (n ? (x1 - x0) * i / n : 0), y0 + (n ? (y1 - y0) * i / n : 0)));
    return out;
  };
  const fixed = new Uint8Array(mesh.ndof), pads = new Set();
  for(const s of p.supports) for(const nd of line(s)){ if(s.dx) fixed[2*nd] = 1; if(s.dy) fixed[2*nd + 1] = 1; pads.add(nd); }
  const cases = p.loads.map(ls => {
    const F = new Float64Array(mesh.ndof);
    for(const l of ls){
      const nodes = line(l), w = nodes.map((_, i) => nodes.length > 1 && (i === 0 || i === nodes.length - 1) ? 0.5 : 1), sw = w.reduce((a, b) => a + b, 0);
      nodes.forEach((nd, i) => { F[2*nd] += (l.Fx || 0) * w[i] / sw; F[2*nd + 1] += (l.Fy || 0) * w[i] / sw; pads.add(nd); });
    }
    return F;
  });
  // Cells that touch a pad: a pad is an idealised grip, and the stress beside it is about the idealisation.
  const nearPad = new Uint8Array(p.nx * p.ny);
  for(const nd of pads){
    const ix = Math.floor(nd / (mesh.nely + 1)), iy = nd % (mesh.nely + 1);
    for(const dx of [-1, 0]) for(const dy of [-1, 0]){
      const ex = ix + dx, ey = iy + dy;
      if(ex >= 0 && ey >= 0 && ex < mesh.nelx && ey < mesh.nely) nearPad[Math.floor(ey / refine) * p.nx + Math.floor(ex / refine)] = 1;
    }
  }
  const out = { puzzle: p, refine, mesh, fixed, cases, nearPad };
  featherProblems.set(key, out);
  return out;
}

/* Geometry only: which cells break the mask, whether it is one piece, and corner-only touches. */
export function checkShape(p, cells){
  const { nx, ny } = p, out = { ok: true, reasons: [], loose: [], corners: [] };
  if(!cells || cells.length !== nx * ny) return { ...out, ok: false, reasons: ['wrong number of cells'] };
  let need = 0, forbidden = 0, kept = 0, seed = -1;
  for(let i = 0; i < cells.length; i++){
    if(cells[i] !== 0 && cells[i] !== 1) return { ...out, ok: false, reasons: ['cells must be 0 or 1'] };
    const m = p.mask[Math.floor(i / nx)][i % nx];
    if(m === '#' && !cells[i]) need++;
    if(m === 'x' && cells[i]) forbidden++;
    if(cells[i]){ kept++; if(seed < 0 || (m === '#' && p.mask[Math.floor(seed / nx)][seed % nx] !== '#')) seed = i; }
  }
  if(need) out.reasons.push(`${need} fixed cell${need > 1 ? 's' : ''} missing`);
  if(forbidden) out.reasons.push(`${forbidden} cell${forbidden > 1 ? 's' : ''} where the part cannot go`);
  if(!kept) out.reasons.push('nothing left');
  else {
    const seen = new Uint8Array(cells.length), stack = [seed]; seen[seed] = 1;
    while(stack.length){
      const i = stack.pop(), x = i % nx, y = Math.floor(i / nx);
      for(const [X, Y] of [[x-1,y],[x+1,y],[x,y-1],[x,y+1]]) if(X >= 0 && Y >= 0 && X < nx && Y < ny){ const j = Y*nx + X; if(cells[j] && !seen[j]){ seen[j] = 1; stack.push(j); } }
    }
    for(let i = 0; i < cells.length; i++) if(cells[i] && !seen[i]) out.loose.push(i);
    if(out.loose.length) out.reasons.push('not one piece');
  }
  for(let y = 0; y + 1 < ny; y++) for(let x = 0; x + 1 < nx; x++){
    const a = cells[y*nx + x], b = cells[y*nx + x + 1], c = cells[(y+1)*nx + x], d = cells[(y+1)*nx + x + 1];
    if((a && d && !b && !c) || (b && c && !a && !d)) out.corners.push((y + 1) * (nx + 1) + x + 1);
  }
  if(out.corners.length) out.reasons.push(`${out.corners.length} corner-only joint${out.corners.length > 1 ? 's' : ''}`);
  out.ok = !out.reasons.length;
  return out;
}

export const gramsOf = (p, cells) => { let n = 0; for(let i = 0; i < cells.length; i++) n += cells[i]; return n * p.cell_mm * p.cell_mm * p.t_mm * TOPO_MATERIALS[p.material].den * 1e-3; };

/* The whole verdict. `use` is per cell, 0..: the larger of the cell's stress over the allowed stress and, for
   the part as a whole, defl over the allowed movement. ok ⇔ shape ok and both limits met. */
export function evaluate(p, cells, { refine = 2 } = {}){
  const shape = checkShape(p, cells), mat = TOPO_MATERIALS[p.material], n = p.nx * p.ny;
  const out = { rules: FEATHER_RULES, refine, ok: false, reasons: shape.reasons.slice(), grams: +gramsOf(p, cells || []).toFixed(4), cells: cells ? cells.reduce((a, b) => a + b, 0) : 0, sf: null, defl_mm: null, worst: -1, vm: null, energy: null, disp: [], shape };
  if(!shape.ok) return out;
  const pr = problemOf(p, refine), { mesh } = pr, x = new Float64Array(mesh.nel);
  const cellOf = e => Math.floor((e % mesh.nely) / refine) * p.nx + Math.floor(Math.floor(e / mesh.nely) / refine);
  for(let e = 0; e < mesh.nel; e++) x[e] = cells[cellOf(e)];
  const E = mat.E_GPa * 1000, vm = new Float64Array(n), energy = new Float64Array(n), rr = refine * refine;
  let defl = 0;
  const g = p.gravity ? topoGravity({ mesh }, x, mat.den, p.t_mm) : null;
  for(const F of pr.cases){
    let a;
    try { a = topoAnalyze({ mesh, fixed: pr.fixed, F }, x, { E_MPa: E, nu: mat.nu, t_mm: p.t_mm, gravity: g }); }
    catch { out.reasons.push('the supports do not hold it'); return out; }
    const st = topoStress({ mesh }, x, a.u, { E_MPa: E, nu: mat.nu }), v = new Float64Array(n);
    const d = new Float32Array(2 * (p.nx + 1) * (p.ny + 1));     // movement of the cell corners, for drawing
    for(let iy = 0; iy <= p.ny; iy++) for(let ix = 0; ix <= p.nx; ix++){ const nd = mesh.node(ix * refine, iy * refine), k = 2 * (iy * (p.nx + 1) + ix); d[k] = a.u[2*nd]; d[k + 1] = a.u[2*nd + 1]; }
    out.disp.push(d);
    for(let e = 0; e < mesh.nel; e++) if(x[e]){
      const c = cellOf(e); v[c] += st.vm[e] / rr; energy[c] += a.ce[e] * E * p.t_mm;
      for(let k = 0; k < 8; k += 2){ const d = mesh.edof[e*8 + k]; defl = Math.max(defl, Math.hypot(a.u[d], a.u[d + 1])); }
    }
    for(let c = 0; c < n; c++) vm[c] = Math.max(vm[c], v[c]);
  }
  let peak = 0;
  for(let c = 0; c < n; c++) if(cells[c] && !pr.nearPad[c] && vm[c] > peak){ peak = vm[c]; out.worst = c; }
  out.vm = vm; out.energy = energy; out.nearPad = pr.nearPad; out.peak_MPa = peak;
  out.sf = peak > 0 ? mat.sy / peak : Infinity; out.defl_mm = defl;
  if(!(out.sf >= p.limits.sf)) out.reasons.push('too weak');
  if(!(defl <= p.limits.defl_mm)) out.reasons.push('bends too far');
  out.ok = !out.reasons.length;
  return out;
}

/* Trim: from a shape that passes, take away the cells doing the least, a few at a time, as long as it still
   passes. A generator so the page can draw it melting; it also yields after a step that failed, with the shape
   unchanged, so that no wait between two yields is longer than one solve. It never adds material, so it only finds the lightest
   version of the idea it is given: which idea is the player's part. */
export function* trim(p, cells, { refine = 1, margin = [1, 1], maxSolves = 400, rng = null, batch: batch0 = 0 } = {}){
  const q = margin[0] === 1 && margin[1] === 1 ? p : tighter(p, margin);
  let cur = Uint8Array.from(cells), ev = evaluate(q, cur, { refine }), solves = 1;
  if(!ev.ok) return { cells: cur, ev, solves };
  const { nx } = p, stuck = new Uint8Array(cur.length);
  const free = i => cur[i] && !stuck[i] && p.mask[Math.floor(i / nx)][i % nx] === '.';
  let batch = batch0 || Math.max(1, Math.round(ev.cells / 14));
  while(solves < maxSolves){
    const order = []; for(let i = 0; i < cur.length; i++) if(free(i)) order.push(i);
    if(!order.length) break;
    const key = new Float64Array(cur.length);
    for(const i of order) key[i] = ev.energy[i] * (rng ? 0.7 + 0.6 * rng() : 1);
    order.sort((a, b) => key[a] - key[b]);
    const next = Uint8Array.from(cur), out = [];
    for(const i of order){ if(out.length >= batch) break; next[i] = 0; out.push(i); }
    // Dropping loose bits is always allowed: they carry nothing.
    let sh = checkShape(p, next);
    if(sh.loose.length){ for(const i of sh.loose) if(p.mask[Math.floor(i / nx)][i % nx] === '.') next[i] = 0; sh = checkShape(p, next); }
    if(sh.corners.length && !sh.loose.length && batch > 1){ // mend corner touches by putting back one of the cells just taken
      for(let guard = 0; guard < 40 && sh.corners.length; guard++){
        const nd = sh.corners[0], X = nd % (nx + 1), Y = Math.floor(nd / (nx + 1));
        const four = [(Y-1)*nx + X-1, (Y-1)*nx + X, Y*nx + X-1, Y*nx + X].filter(i => !next[i] && cur[i]);
        if(!four.length) break;
        next[four[0]] = 1; sh = checkShape(p, next);
      }
    }
    let e2 = null;
    if(sh.ok && next.some((v, i) => v !== cur[i])){ e2 = evaluate(q, next, { refine }); solves++; }
    if(e2 && e2.ok){ cur = next; ev = e2; yield { cells: cur, ev, solves }; }
    else { if(batch > 1) batch = Math.max(1, batch >> 1); else stuck[out[0]] = 1; if(e2) yield { cells: cur, ev, solves, failed: true }; }
  }
  return { cells: cur, ev, solves };
}
const featherTight = new WeakMap();      // same object each time, so problemOf keeps its mesh
function tighter(p, [ms, md]){
  if(!featherTight.has(p)) featherTight.set(p, new Map());
  const m = featherTight.get(p), k = `${ms}|${md}`;
  if(!m.has(k)) m.set(k, { ...p, id: `${p.id}*${k}`, limits: { sf: p.limits.sf * ms, defl_mm: p.limits.defl_mm / md } });
  return m.get(k);
}

/* One pass of Trim. One element per cell is 8 to 15 times quicker but calls thin struts about 15% too stiff, so it
   does the rough work with that much in hand; then the shape goes back to the last step that passes the real rule
   (two elements per cell) and is finished one cell at a time. */
export function* trimPass(p, cells, { rng = null, fineSolves = 90, roughSolves = 400 } = {}){
  let solves = 1, start = evaluate(p, cells);
  if(!start.ok) return { cells: Uint8Array.from(cells), ev: start, solves };
  const seen = [Uint8Array.from(cells)], g = trim(p, cells, { refine: 1, margin: [1.03, 1.08], rng, maxSolves: roughSolves });
  for(;;){ const r = g.next(); if(r.done){ solves += r.value.solves; break; } if(!r.value.failed) seen.push(r.value.cells); yield { ...r.value, solves: solves + r.value.solves, stage: 'rough' }; }
  let lo = 0, hi = seen.length - 1, best = start;
  const last = evaluate(p, seen[hi]); solves++;
  if(last.ok){ lo = hi; best = last; }
  while(hi - lo > 1){ const mid = (lo + hi) >> 1, e = evaluate(p, seen[mid]); solves++; if(e.ok){ lo = mid; best = e; } else hi = mid; yield { cells: seen[lo], ev: best, solves, stage: 'fine' }; }
  yield { cells: seen[lo], ev: best, solves, stage: 'fine' };
  const f = trim(p, seen[lo], { refine: 2, rng, maxSolves: fineSolves, batch: 4 });
  for(;;){ const r = f.next(); if(r.done) return { cells: r.value.cells, ev: r.value.ev, solves: solves + r.value.solves }; yield { ...r.value, solves: solves + r.value.solves, stage: 'fine' }; }
}
/* The Trim button, and the bot that sets the score to beat: passes until one takes nothing more away. A single pass
   is not the end of it (a second one was lighter on 4 of the 8 puzzles), and then pressing the button twice would
   have earned a boost. */
export function* autoTrim(p, cells, opts = {}){
  let cur = cells, ev = null, solves = 0;
  for(;;){
    const g = trimPass(p, cur, opts); let r;
    while(!(r = g.next()).done) yield { ...r.value, ...(r.value.stage === 'rough' && ev ? { cells: cur, ev, stage: 'fine' } : {}), solves: solves + r.value.solves };
    solves += r.value.solves;
    const more = r.value.ev.ok && ev && r.value.ev.cells < ev.cells;
    if(ev && !more) return { cells: cur, ev, solves };
    cur = r.value.cells; ev = r.value.ev;
    if(!ev.ok) return { cells: cur, ev, solves };
    yield { cells: cur, ev, solves, stage: 'fine' };
  }
}
export const runAll = g => { for(;;){ const r = g.next(); if(r.done) return r.value; } };

/* What a player copies out and the verifier reads: game, rules version, puzzle, cells. No personal data. */
export const resultCode = (p, cells) => `FW1.${p.id}.${encodeCells(cells)}`;
export function readResultCode(code, puzzles){
  const m = /^FW1\.([a-z0-9-]{1,40})\.([0-9a-f]{1,400})$/.exec(String(code).trim());
  if(!m) throw new Error('not a Featherweight result code');
  const p = puzzles.find(q => q.id === m[1]);
  if(!p) throw new Error(`unknown puzzle ${m[1]}`);
  return { puzzle: p, cells: decodeCells(p, m[2]) };
}
