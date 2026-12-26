// crowd/ui.mjs — the Featherweight board. mountFeather(el, puzzle, hooks) draws one puzzle into el and returns
// { destroy, cells, setCells, code }. No network and no storage: the page around it decides what to do with a
// result (hooks.onChange, hooks.onTrimmed). Every score shown comes from evaluate() in engine.mjs.
import { TOPO_MATERIALS } from './topo.gen.mjs';
import { cellsFromMask, evaluate, autoTrim, gramsOf, resultCode, checkShape } from './engine.mjs';

export const FEATHER_CSS = `
.fw{--fw-ink:var(--g-ink,#1c2624);--fw-dim:var(--g-dim,#5b6a66);--fw-line:var(--g-line,#c9d2cc);--fw-panel:var(--g-panel,#fff);--fw-accent:var(--g-accent,#0b6e5f);--fw-on:var(--g-on-accent,#fff);--fw-good:var(--g-good,#0b6e5f);--fw-bad:var(--g-bad,#b3341f);--fw-empty:var(--g-empty,#e9eeea);
 color:var(--fw-ink);font:inherit;display:grid;gap:10px}
.fw canvas{display:block;width:100%;touch-action:none;border-radius:10px;background:var(--fw-panel);border:1px solid var(--fw-line);cursor:crosshair}
.fw canvas:focus-visible,.fw button:focus-visible{outline:3px solid var(--fw-accent);outline-offset:2px}
.fw-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.fw button{font:inherit;min-height:44px;min-width:44px;padding:0 14px;border-radius:8px;border:1px solid var(--fw-line);background:var(--fw-panel);color:var(--fw-ink);cursor:pointer}
.fw button[aria-pressed=true]{background:var(--fw-ink);color:var(--fw-panel);border-color:var(--fw-ink)}
.fw button.fw-main{background:var(--fw-accent);border-color:var(--fw-accent);color:var(--fw-on);font-weight:600;padding:0 20px}
.fw button:disabled{opacity:.45;cursor:default}
.fw-seg{display:inline-flex}.fw-seg button{border-radius:0;margin-left:-1px}.fw-seg button:first-child{border-radius:8px 0 0 8px;margin:0}.fw-seg button:last-child{border-radius:0 8px 8px 0}
.fw-score{display:flex;align-items:baseline;gap:6px 16px;flex-wrap:wrap}
.fw-big{font-size:1.9rem;line-height:1.1;font-weight:650;font-variant-numeric:tabular-nums}
.fw-say{min-height:1.4em}.fw-say[data-k=good]{color:var(--fw-good);font-weight:600}.fw-say[data-k=bad]{color:var(--fw-bad);font-weight:600}
.fw-bar{position:relative;height:34px;margin:0 2px}
.fw-bar i{position:absolute;left:0;right:0;top:8px;height:6px;border-radius:3px;background:var(--fw-empty)}
.fw-bar b{position:absolute;left:0;top:8px;height:6px;border-radius:3px;background:var(--fw-accent);transition:width .25s}
.fw-bar s{position:absolute;top:3px;width:2px;height:16px;background:var(--fw-ink);text-decoration:none}
.fw-bar span{position:absolute;top:19px;font-size:.78rem;color:var(--fw-dim);white-space:nowrap;transform:translateX(-50%)}
.fw-bar span.end{transform:translateX(-100%)}.fw-bar span.start{transform:none}
.fw-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.fw-key{font-size:.85rem;color:var(--fw-dim)}
.fw-ramp{display:inline-block;width:88px;height:10px;border-radius:3px;vertical-align:-1px;margin:0 6px}
`;

// Share of the allowed stress → colour. Lightness falls all the way, so it reads without colour vision too.
const FEATHER_RAMP = [[0, [176, 196, 196]], [0.35, [120, 164, 158]], [0.65, [214, 160, 62]], [0.9, [205, 96, 42]], [1, [178, 44, 30]]];
export function featherColor(v){
  const t = Math.max(0, Math.min(1, v));
  for(let k = 1; k < FEATHER_RAMP.length; k++) if(t <= FEATHER_RAMP[k][0]){
    const [a, A] = FEATHER_RAMP[k - 1], [b, B] = FEATHER_RAMP[k], f = (t - a) / (b - a);
    return `rgb(${A.map((x, i) => Math.round(x + f * (B[i] - x))).join(',')})`;
  }
  return `rgb(${FEATHER_RAMP.at(-1)[1].join(',')})`;
}
const featherGrams = g => g >= 1000 ? `${(g / 1000).toFixed(g >= 1e5 ? 1 : 2)} kg` : `${g.toFixed(g < 100 ? 2 : 1)} g`;

export function mountFeather(el, puzzle, hooks = {}){
  const p = puzzle, { nx, ny } = p, mat = TOPO_MATERIALS[p.material], allow = mat.sy / p.limits.sf;
  const N = (nx + 1) * (ny + 1), par = p.par || null, still = globalThis.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(!document.getElementById('fw-css')){ const st = document.createElement('style'); st.id = 'fw-css'; st.textContent = FEATHER_CSS; document.head.append(st); }
  el.innerHTML = `<div class="fw">
    <div class="fw-score"><span class="fw-big" data-a="g"></span><span class="fw-say" role="status" aria-live="polite" data-a="say"></span></div>
    <canvas tabindex="0" role="application" data-a="cv"></canvas><span class="fw-sr" aria-live="polite" data-a="where"></span>
    <div class="fw-bar" data-a="bar" aria-hidden="true"></div>
    <div class="fw-row">
      <button class="fw-main" data-a="trim">Trim</button>
      <span class="fw-seg" role="group" aria-label="Tool"><button data-tool="1">Add</button><button data-tool="0">Cut</button></span>
      <span class="fw-seg" role="group" aria-label="Brush size"><button data-size="1" aria-label="Thin brush">Thin</button><button data-size="2.6" aria-label="Thick brush">Thick</button></span>
      <button data-a="undo">Undo</button><button data-a="full">Start over</button>
    </div>
    <div class="fw-key">Stress<span class="fw-ramp" data-a="ramp"></span>dark red is at the limit. Cells beside a support or a load are not judged. Bending is not drawn to scale.</div>
  </div>`;
  const $ = k => el.querySelector(`[data-a=${k}]`), cv = $('cv'), cx = cv.getContext('2d'), probe = document.createElement('span'); probe.hidden = true; el.firstElementChild.append(probe);   // a canvas cannot read var() or light-dark(), so ask the page for the final colour
  $('ramp').style.background = `linear-gradient(90deg,${[0, .35, .65, .9, 1].map(v => featherColor(v) + ' ' + v * 100 + '%').join(',')})`;

  let cells = cellsFromMask(p), ev = evaluate(p, cells), undo = [], tool = 0, size = 2.6, trimming = null, quiet = 0, best = null, dead = false;
  let drawing = null, hover = null, sag = 0, vel = 0, caseNo = 0, caseT = 0, last = 0, raf = 0, W = 0, H = 0, c = 10, ox = 0, oy = 0, colors = {}, cursor = null, hint = !par ? '' : 'Press Trim. That is the score the bot gets.';
  const free = i => p.mask[Math.floor(i / nx)][i % nx] === '.';
  // For people who cannot see the board: where the keyboard cursor is, what is there, and which tool is on.
  const where = () => { const i = cursor && cursor[1] * nx + cursor[0]; $('where').textContent = cursor ? `Column ${cursor[0] + 1}, row ${cursor[1] + 1}: ${p.mask[cursor[1]][cursor[0]] === 'x' ? 'nothing may go here' : p.mask[cursor[1]][cursor[0]] === '#' ? 'fixed' : cells[i] ? 'kept' : 'empty'}. ${tool ? 'Add' : 'Cut'}.` : `${tool ? 'Add' : 'Cut'}.`; };

  // ---- layout
  const pad = { l: 2.2, r: 2.2, t: 3, b: 2.2 };
  function size_(){
    const w = el.firstElementChild.clientWidth || 320, maxH = Math.max(230, Math.min(520, innerHeight * 0.48));
    c = Math.min(w / (nx + pad.l + pad.r), maxH / (ny + pad.t + pad.b)); W = w; H = Math.round(c * (ny + pad.t + pad.b));
    const dpr = Math.min(2, devicePixelRatio || 1); cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.height = H + 'px';
    cx.setTransform(dpr, 0, 0, dpr, 0, 0); ox = (W - c * nx) / 2; oy = c * pad.t;
    for(const k of ['ink', 'dim', 'line', 'panel', 'accent', 'bad', 'empty', 'good']){ probe.style.color = `var(--fw-${k})`; colors[k] = getComputedStyle(probe).color; }
    kick();
  }
  // ---- drawing
  function pt(ix, iy){
    let x = ox + ix * c, y = oy + iy * c;
    if(ev.disp.length && sag){ const d = ev.disp[caseNo % ev.disp.length], k = 2 * (iy * (nx + 1) + ix), s = sag * 1.3 * c / p.limits.defl_mm; x += d[k] * s; y -= d[k + 1] * s; }
    return [x, y];
  }
  function draw(){
    cx.clearRect(0, 0, W, H);
    // where material may go: faint cells; where it may not: hatching
    cx.fillStyle = colors.empty;
    for(let y = 0; y < ny; y++) for(let x = 0; x < nx; x++) if(p.mask[y][x] !== 'x') cx.fillRect(ox + x * c + .5, oy + y * c + .5, c - 1, c - 1);
    cx.save(); cx.beginPath(); for(let y = 0; y < ny; y++) for(let x = 0; x < nx; x++) if(p.mask[y][x] === 'x') cx.rect(ox + x * c, oy + y * c, c, c); cx.clip();
    cx.strokeStyle = colors.line; cx.lineWidth = 1; cx.beginPath(); for(let k = -H; k < W; k += 9){ cx.moveTo(k, H); cx.lineTo(k + H, 0); } cx.stroke(); cx.restore();
    wall(); 
    // the part
    const hasV = !!ev.vm;
    for(let y = 0; y < ny; y++) for(let x = 0; x < nx; x++){
      const i = y * nx + x; if(!cells[i]) continue;
      const a = pt(x, y), b = pt(x + 1, y), d = pt(x + 1, y + 1), e = pt(x, y + 1);
      cx.fillStyle = hasV ? featherColor((ev.nearPad[i] ? Math.min(ev.vm[i], allow * .6) : ev.vm[i]) / allow) : '#9fb0ad';
      cx.beginPath(); cx.moveTo(...a); cx.lineTo(...b); cx.lineTo(...d); cx.lineTo(...e); cx.closePath(); cx.fill(); cx.strokeStyle = cx.fillStyle; cx.lineWidth = .7; cx.stroke();
      if(p.mask[y][x] === '#'){ cx.fillStyle = colors.ink; const m = [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2]; cx.beginPath(); cx.arc(m[0], m[1], Math.max(1.4, c * .16), 0, 7); cx.fill(); }
    }
    cx.strokeStyle = colors.ink; cx.lineWidth = Math.max(1.2, c * .1); cx.lineCap = 'round'; cx.beginPath();
    const on = (x, y) => x >= 0 && y >= 0 && x < nx && y < ny && cells[y * nx + x];
    const seg = (x0, y0, x1, y1) => { cx.moveTo(...pt(x0, y0)); cx.lineTo(...pt(x1, y1)); };
    for(let y = 0; y < ny; y++) for(let x = 0; x < nx; x++) if(on(x, y)){
      if(!on(x, y - 1)) seg(x, y, x + 1, y); if(!on(x, y + 1)) seg(x, y + 1, x + 1, y + 1); if(!on(x - 1, y)) seg(x, y, x, y + 1); if(!on(x + 1, y)) seg(x + 1, y, x + 1, y + 1);
    }
    cx.stroke();
    // what is wrong, where
    cx.strokeStyle = colors.bad; cx.lineWidth = 2.5;
    const ring = (x, y, r) => { cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.stroke(); };
    for(const nd of ev.shape.corners){ const [x, y] = pt(nd % (nx + 1), Math.floor(nd / (nx + 1))); ring(x, y, c * .7); }
    if(ev.shape.loose.length){ cx.save(); cx.globalAlpha = .55; cx.fillStyle = colors.bad; for(const i of ev.shape.loose) cx.fillRect(ox + (i % nx) * c, oy + Math.floor(i / nx) * c, c, c); cx.restore(); }
    if(ev.sf !== null && ev.sf < p.limits.sf && ev.worst >= 0){ const [x, y] = pt(ev.worst % nx, Math.floor(ev.worst / nx)); ring(x + c / 2, y + c / 2, c * 1.3); }
    loads();
    const h = cursor || (hover && !drawing ? hover : null);
    if(h && !trimming){ cx.strokeStyle = tool ? colors.good : colors.bad; cx.lineWidth = 1.5; cx.beginPath(); cx.arc(ox + (h[0] + .5) * c, oy + (h[1] + .5) * c, Math.max(.6, size / 2) * c, 0, 7); cx.stroke(); }
  }
  function wall(){
    cx.strokeStyle = colors.dim; cx.lineWidth = 1.5;
    for(const s of p.supports){
      if(s.x0 === s.x1 && s.y0 === s.y1) continue;
      const x0 = ox + s.x0 * c, y0 = oy + s.y0 * c, x1 = ox + s.x1 * c, y1 = oy + s.y1 * c;
      const vert = s.x0 === s.x1, out = vert ? (s.x0 === 0 ? -1 : 1) : (s.y0 === 0 ? -1 : 1);
      cx.save(); cx.beginPath();
      if(vert) cx.rect(x0 + (out < 0 ? -c * 1.1 : 0), y0, c * 1.1, y1 - y0); else cx.rect(x0, y0 + (out < 0 ? -c * 1.1 : 0), x1 - x0, c * 1.1);
      cx.fillStyle = colors.line; cx.fill(); cx.clip(); cx.beginPath();
      for(let k = -20; k < 60; k++){ const X = x0 - c * 2 + k * c * .5; cx.moveTo(X, y0 - c * 1.2 + (vert ? Math.floor(k / 60) : 0)); cx.lineTo(X - c * 40, y0 + c * 38.8); } cx.stroke(); cx.restore();
      cx.beginPath(); cx.moveTo(x0, y0); cx.lineTo(x1, y1); cx.strokeStyle = colors.ink; cx.lineWidth = 2.5; cx.stroke(); cx.strokeStyle = colors.dim; cx.lineWidth = 1.5;
    }
  }
  function loads(){
    const ls = p.loads[caseNo % p.loads.length];
    cx.fillStyle = cx.strokeStyle = colors.ink; cx.lineWidth = Math.max(2, c * .2);
    for(const l of ls){
      const F = Math.hypot(l.Fx, l.Fy), ux = l.Fx / F, uy = -l.Fy / F, len = Math.max(20, c * 1.9), wide = Math.hypot(l.x1 - l.x0, l.y1 - l.y0), n = wide > 6 ? 5 : 1;
      for(let k = 0; k < n; k++){
        const f = n === 1 ? .5 : (k + .5) / n, gx = l.x0 + (l.x1 - l.x0) * f, gy = l.y0 + (l.y1 - l.y0) * f, a = pt(Math.floor(gx), Math.floor(gy)), b = pt(Math.min(nx, Math.ceil(gx)), Math.min(ny, Math.ceil(gy))), X = (a[0] + b[0]) / 2, Y = (a[1] + b[1]) / 2;
        const inside = Math.abs(ux) > .5, sx = inside ? X : X - ux * len, sy = inside ? Y : Y - uy * len, ex = inside ? X + ux * len : X, ey = inside ? Y + uy * len : Y, t = Math.max(6, c * .55);
        cx.beginPath(); cx.moveTo(sx, sy); cx.lineTo(ex - ux * t * .8, ey - uy * t * .8); cx.stroke();
        cx.beginPath(); cx.moveTo(ex, ey); cx.lineTo(ex - ux * t - uy * t * .6, ey - uy * t + ux * t * .6); cx.lineTo(ex - ux * t + uy * t * .6, ey - uy * t - ux * t * .6); cx.fill();
      }
    }
  }
  // ---- words
  function tell(){
    $('g').textContent = featherGrams(ev.grams);
    const say = $('say'), S = (k, t) => { say.dataset.k = k; say.textContent = t; };
    const r = ev.reasons.join(' ');
    if(trimming) S('', 'Taking away what is not working');
    else if(ev.ok && par && ev.grams < par.best - 1e-3) S('good', 'Lighter than anything a computer has found here');
    else if(ev.ok && par && ev.grams < par.bot - 1e-3) S('good', 'It holds, and it beats the bot');
    else if(ev.ok) S('', hint || 'It holds');
    else if(/fixed cell|nothing left|supports/.test(r)) S('bad', 'It is not held any more');
    else if(/one piece/.test(r)) S('bad', 'The red pieces are loose');
    else if(/corner-only/.test(r)) S('bad', 'Cells that touch only at a corner do not join');
    else if(/too weak/.test(r)) S('bad', `Too much stress at the ring: ${(p.limits.sf / ev.sf * 100).toFixed(0)}% of what is allowed`);
    else S('bad', `Bends too far: ${(ev.defl_mm / p.limits.defl_mm * 100).toFixed(0)}% of what is allowed`);
    const bar = $('bar');
    if(par){
      const lo = par.best * .8, hi = p.full_grams, at = g => 100 * Math.max(0, Math.min(1, Math.log(hi / g) / Math.log(hi / lo))), B = at(par.bot), R = at(par.best);
      bar.innerHTML = `<i></i><b style="width:${ev.ok ? at(ev.grams) : 0}%"></b><s style="left:${B}%"></s><s style="left:${R}%"></s><span class="end" style="left:${B}%">bot ${featherGrams(par.bot)}</span><span class="${R > 80 ? '' : 'start'}" style="left:${R}%">record ${featherGrams(par.best)}</span>`;
      const [a, b] = bar.querySelectorAll('span'), ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(), w = bar.getBoundingClientRect();
      if(rb.right > w.right){ b.className = 'end'; b.style.left = '100%'; }
      if(ra.right + 8 > b.getBoundingClientRect().left) a.style.left = `calc(${B}% - ${Math.ceil(ra.right + 8 - b.getBoundingClientRect().left)}px)`;
    }
    cv.setAttribute('aria-label', `${p.title}. ${nx} by ${ny} grid, ${ev.cells} cells kept, ${featherGrams(ev.grams)}. ${say.textContent}. Arrow keys move, space paints, X switches between add and cut, T trims.`);
    for(const b of el.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', +b.dataset.tool === tool);
    for(const b of el.querySelectorAll('[data-size]')) b.setAttribute('aria-pressed', +b.dataset.size === size);
    $('trim').textContent = trimming ? 'Stop' : 'Trim'; $('trim').disabled = !trimming && !ev.ok;
    $('undo').disabled = !undo.length || !!trimming; $('full').disabled = !!trimming;
  }
  function changed(why){
    ev = evaluate(p, cells); if(why !== 'step') vel += .02;
    if(ev.ok && (!best || ev.grams < best.grams)) best = { grams: ev.grams, cells: Uint8Array.from(cells) };
    tell(); kick(); if(hooks.onChange) hooks.onChange({ why, ev, cells, best, code: ev.ok ? resultCode(p, cells) : null });
  }
  const keep = () => { undo.push(Uint8Array.from(cells)); if(undo.length > 60) undo.shift(); };
  // ---- painting
  const cellAt = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left - ox) / c - .5, (e.clientY - r.top - oy) / c - .5]; };
  function dab(x0, y0, x1, y1){
    const L2 = (x1 - x0) ** 2 + (y1 - y0) ** 2 || 1, R = Math.max(.55, size / 2);
    for(let y = Math.max(0, Math.floor(Math.min(y0, y1) - R)); y <= Math.min(ny - 1, Math.ceil(Math.max(y0, y1) + R)); y++) for(let x = Math.max(0, Math.floor(Math.min(x0, x1) - R)); x <= Math.min(nx - 1, Math.ceil(Math.max(x0, x1) + R)); x++){
      const i = y * nx + x; if(!free(i)) continue;
      const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / L2));
      if(Math.hypot(x - x0 - t * (x1 - x0), y - y0 - t * (y1 - y0)) <= R) cells[i] = tool;
    }
  }
  // A drawn line leaves corner-only joints wherever it steps sideways. Add fills them; Cut leaves them to the player.
  function mend(){ for(let g = 0; g < 200; g++){ const s = checkShape(p, cells); if(!s.corners.length) return; const nd = s.corners[0], X = nd % (nx + 1), Y = Math.floor(nd / (nx + 1)), k = [Y * nx + X, Y * nx + X - 1, (Y - 1) * nx + X, (Y - 1) * nx + X - 1].find(i => !cells[i] && free(i)); if(k === undefined) return; cells[k] = 1; } }
  const down = e => { if(trimming || (e.pointerType === 'mouse' && e.button)) return; e.preventDefault(); cv.focus({ preventScroll: true }); cursor = null; try { cv.setPointerCapture(e.pointerId); } catch {} keep(); hint = ''; const q = cellAt(e); drawing = q; dab(...q, ...q); ev = { ...ev, vm: null, disp: [], shape: { corners: [], loose: [] }, sf: null, grams: gramsOf(p, cells) }; $('g').textContent = featherGrams(ev.grams); kick(); };
  const move = e => { const q = cellAt(e); hover = q[0] > -1 && q[1] > -1 && q[0] < nx && q[1] < ny ? q.map(Math.round) : null; if(drawing){ dab(...drawing, ...q); drawing = q; $('g').textContent = featherGrams(gramsOf(p, cells)); } kick(); };
  const up = () => { if(!drawing) return; drawing = null; if(tool) mend(); changed('paint'); };
  cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('pointerleave', () => { hover = null; kick(); });
  cv.addEventListener('blur', () => { cursor = null; kick(); });
  cv.addEventListener('keydown', e => {
    const k = e.key, d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
    if(d){ e.preventDefault(); cursor = cursor ? [Math.max(0, Math.min(nx - 1, cursor[0] + d[0])), Math.max(0, Math.min(ny - 1, cursor[1] + d[1]))] : [nx >> 1, ny >> 1]; where(); kick(); }
    else if(k === ' ' || k === 'Enter'){ e.preventDefault(); if(cursor && !trimming){ keep(); hint = ''; dab(...cursor, ...cursor); if(tool) mend(); changed('paint'); where(); } }
    else if(k === 'x' || k === 'X'){ tool = tool ? 0 : 1; tell(); where(); kick(); } else if(k === 't' || k === 'T') trimPress(); else if((k === 'z' || k === 'Z') && !trimming) undoPress();
  });
  // ---- buttons
  function undoPress(){ if(!undo.length || trimming) return; cells = undo.pop(); changed('undo'); }
  function trimPress(){
    // Stop puts the part back as it was. Kept half done, the next Trim would take another path and often end lighter
    // than the bot, and then Trim, Stop, Trim would earn a boost without one idea in it.
    if(trimming){ trimming = null; cells = undo.pop(); hint = 'Stopped. The part is back as it was.'; changed('trim'); return; }
    if(!ev.ok) return; keep(); hint = ''; quiet = 0; trimming = autoTrim(p, cells); tell(); kick();
  }
  $('trim').onclick = trimPress; $('undo').onclick = undoPress; $('full').onclick = () => { keep(); cells = cellsFromMask(p); hint = 'Cut a bold hole first, then press Trim.'; changed('full'); };
  for(const b of el.querySelectorAll('[data-tool]')) b.onclick = () => { tool = +b.dataset.tool; tell(); };
  for(const b of el.querySelectorAll('[data-size]')) b.onclick = () => { size = +b.dataset.size; tell(); };
  // ---- one loop: trim in slices, let the part spring to where it bends
  function frame(t){
    raf = 0; if(dead) return; const dt = Math.min(.04, (t - last) / 1000 || .016); last = t; let busy = false;
    if(trimming){
      const t0 = performance.now(); let r;
      do { r = trimming.next(); } while(!r.done && performance.now() - t0 < 14);
      if(r.value.cells.some((v, i) => v !== cells[i])){ quiet = 0; $('say').textContent = 'Taking away what is not working'; } else if((quiet += dt) > 1) $('say').textContent = 'Checking that nothing more can go';
      cells = Uint8Array.from(r.value.cells);
      if(r.done){ trimming = null; hint = par && Math.abs(r.value.ev.grams - par.bot) < .002 * par.bot ? 'Same as the bot. Give Trim a better idea: add or cut a strut, then trim again.' : ''; changed('trim'); }
      else { ev = r.value.ev; if(!ev.disp.length) ev.disp = []; $('g').textContent = featherGrams(gramsOf(p, cells)); }
      busy = true;
    }
    const goal = drawing || !ev.disp.length ? 0 : 1;
    if(still) sag = goal; else { vel += ((goal - sag) * 190 - vel * 13) * dt; sag += vel * dt; if(Math.abs(goal - sag) > .002 || Math.abs(vel) > .01) busy = true; else { sag = goal; vel = 0; } }
    if(p.loads.length > 1 && !drawing && !trimming){ caseT += dt; if(caseT > 2.2){ caseT = 0; caseNo++; vel = 0; if(!still) sag = .25; } busy = true; }
    draw(); if(busy) kick();
  }
  function kick(){ if(!raf && !dead) raf = requestAnimationFrame(frame); }
  const ro = new ResizeObserver(() => { size_(); tell(); }); ro.observe(el);
  const theme = new MutationObserver(size_); theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] });
  const mq = matchMedia('(prefers-color-scheme: dark)'); mq.addEventListener('change', size_);
  size_(); tell();
  return {
    destroy(){ dead = true; cancelAnimationFrame(raf); ro.disconnect(); theme.disconnect(); mq.removeEventListener('change', size_); el.innerHTML = ''; },
    get cells(){ return Uint8Array.from(cells); }, get best(){ return best; }, get code(){ return best ? resultCode(p, best.cells) : null; }, get ev(){ return ev; },
    setCells(c2, why = 'set'){ if(trimming) trimPress(); keep(); cells = Uint8Array.from(c2); hint = ''; changed(why); }, trim: trimPress,
  };
}
