// crowd/boost.mjs — when a boost is paid, the signed token, and the attempts log. The rules are BOOST-CONTRACT.md's.
//
// No HTTP and no finite elements here: server.mjs asks the engine about a shape, this file decides what that is
// worth and remembers it. Memory is one append-only file, attempts.jsonl, one JSON object per line:
//   {"t":"open",   attempt, player, puzzle, key, rules, at}              a puzzle was handed out
//   {"t":"answer", attempt, player, puzzle, key, rules, at, solution, ms, took_ms, verdict, known, paid, why, ...}
//   {"t":"redeem", jti, player, minutes, at}                            a partner switched a boost on
// Everything kept in memory is rebuilt from that file on start, through the same remember() that live calls use, so
// a restart cannot forget a payment or a redeemed token. Tokens themselves are never written, only their jti.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { FEATHER_RULES, checkPuzzle, decodeCells, encodeCells, gramsOf } from './engine.mjs';

export const PAY = { minutes: 30, record_minutes: 60, token_s: 24 * 3600, per_day: 4, same_answer: 20, person_ms: 3000 };
const ATTEMPT_MS = 24 * 3600e3;      // the contract gives an attempt no end; without one the list of open puzzles only grows

const sha = s => crypto.createHash('sha256').update(s).digest();
/* Hashed first, so a wrong length takes as long as a wrong letter. */
export const sameSecret = (a, b) => crypto.timingSafeEqual(sha(String(a)), sha(String(b)));
const seal = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('base64url');
export const signToken = (secret, payload) => { const body = Buffer.from(JSON.stringify(payload)).toString('base64url'); return `${body}.${seal(secret, body)}`; };
export function readToken(secret, token){
  const parts = String(token).split('.');
  if(parts.length !== 2 || !parts[0] || !parts[1]) return { reason: 'not a boost token' };
  if(!sameSecret(parts[1], seal(secret, parts[0]))) return { reason: 'wrong signature' };
  return { payload: JSON.parse(Buffer.from(parts[0], 'base64url')) };
}

/* Names what a puzzle asks: grid, material, loads and limits, not its title or its scores. When that changes under
   the same id the key changes too, and weights found for the old one stop counting. */
export const puzzleKey = p => sha(JSON.stringify([p.id, p.nx, p.ny, p.cell_mm, p.t_mm, p.material, p.mask, p.supports, p.loads, p.limits, !!p.gravity])).toString('hex').slice(0, 12);
/* Weights come in whole cells, so half a cell is more than any rounding and less than any real difference. */
export const lighter = (p, a, b) => a < b - gramsOf(p, [1]) / 2;

/* A shape already published here, or one within COPY_CELLS cells of it that is no lighter, also mirrored. An honest
   player can land on the computer's shape for a tiny part, so this is asked only of open puzzles, where the chance is
   slim. */
const COPY_CELLS = 3;
const bits = [...Array(16)].map((_, i) => (i & 1) + (i >> 1 & 1) + (i >> 2 & 1) + (i >> 3));
export function cellsApart(a, b){ let n = 0; for(let i = 0; i < a.length; i++) n += bits[parseInt(a[i], 16) ^ parseInt(b[i], 16)]; return n; }
function mirrored(p, hex){
  const c = decodeCells(p, hex), flip = (fx, fy) => encodeCells(Uint8Array.from(c, (_, i) => { const x = i % p.nx, y = Math.floor(i / p.nx); return c[(fy ? p.ny - 1 - y : y) * p.nx + (fx ? p.nx - 1 - x : x)]; }));
  return [hex, flip(1, 0), flip(0, 1), flip(1, 1)];
}
const copied = (p, published, solution, grams) => p.kind === 'open' && published.some(q => cellsApart(q.cells, solution) <= COPY_CELLS && !lighter(p, grams, q.grams));

export class Refusal extends Error { constructor(status, message){ super(message); this.status = status; } }

/* Every line of a log, given to `each` as it is read, or collected in `lines` when there is none. */
export function readLog(file, each = null){
  if(!fs.existsSync(file)) return { lines: [], bad: [] };
  // In pieces: Node cannot hold a file over 512 MB as one string, which is roughly 650,000 rounds.
  const lines = [], bad = [], fd = fs.openSync(file, 'r'), piece = Buffer.alloc(1 << 20); let rest = [], n = 0;
  const line = buf => { n++; const s = buf.toString('utf8'); if(!s.trim()) return; let e; try { e = JSON.parse(s); } catch { bad.push(n); return; } if(each) each(e); else lines.push(e); };
  try {
    for(let got; (got = fs.readSync(fd, piece, 0, piece.length, null)) > 0;){
      let from = 0;
      for(let at; (at = piece.subarray(0, got).indexOf(10, from)) >= 0; from = at + 1){ line(Buffer.concat([...rest, piece.subarray(from, at)])); rest = []; }
      if(from < got) rest.push(Buffer.from(piece.subarray(from, got)));
    }
  } finally { fs.closeSync(fd); }
  if(rest.length) line(Buffer.concat(rest));
  return { lines, bad };
}

// A number alone is not enough: after a crash or a reboot it can belong to something else, or to a dead process
// nobody has collected, whose command line is empty.
function serving(pid){
  if(!(pid > 0) || pid === process.pid) return false;
  try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('server.mjs'); } catch {}
  try { process.kill(pid, 0); return true; } catch(err){ return err.code === 'EPERM'; }
}
/* Two servers on one log would each redeem the same boost once. */
function lockFolder(dir){
  const f = path.join(dir, 'server.lock');
  try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); }
  catch(err){
    if(err.code !== 'EEXIST') throw err;
    const pid = +fs.readFileSync(f, 'utf8');
    if(serving(pid)) throw new Error(`process ${pid} is already serving from ${dir}. If it is not, delete ${f}`);
    fs.writeFileSync(f, String(process.pid));
  }
  return () => fs.rmSync(f, { force: true });
}

export function openLedger({ dir, pack, secret, library = null, now = Date.now, warn = console.error, io = { write: fs.writeSync } }){
  const puzzles = pack.puzzles.map(checkPuzzle).filter(p => p.par && p.par.rules === FEATHER_RULES);
  if(!puzzles.length) throw new Error('no puzzle has a score to beat yet: run node crowd/bots.mjs');
  if(new Set(puzzles.map(p => p.id)).size !== puzzles.length) throw new Error('two puzzles share an id');
  const byId = new Map(puzzles.map(p => [p.id, { p, key: puzzleKey(p), opened: 0, best: p.par.best, published: [] }]));
  const publish = (z, cells, grams) => mirrored(z.p, cells).forEach(c => z.published.push({ cells: c, grams }));
  for(const z of byId.values()) publish(z, z.p.par.best_cells, z.p.par.best);
  for(const [id, e] of Object.entries(library ? library.puzzles : {})){ const z = byId.get(id); if(z && e.key === z.key){ z.best = Math.min(z.best, e.grams); publish(z, e.cells, e.grams); } }

  const open = new Map(), answered = new Map(), checking = new Map(), opened = new Map(), paidFor = new Set(), paidOn = new Map(), paidShape = new Map(), redeemed = new Set();
  const add = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  const shapeOf = e => `${e.key}|${e.solution}`;
  function remember(e){
    const z = byId.get(e.puzzle), current = z && z.key === e.key && e.rules === FEATHER_RULES;
    if(e.t === 'open'){ open.set(e.attempt, e); add(opened, `${e.player}|${e.puzzle}`); if(z) z.opened++; }
    if(e.t === 'answer'){
      open.delete(e.attempt); checking.delete(e.attempt); answered.set(e.attempt, e);
      if(e.paid){ paidFor.add(`${e.player}|${e.puzzle}`); add(paidOn, `${e.player}|${e.at.slice(0, 10)}`); add(paidShape, shapeOf(e)); }
      if(current && e.verdict.valid) z.best = Math.min(z.best, e.verdict.score);
    }
    if(e.t === 'redeem') redeemed.add(e.jti);
  }

  fs.mkdirSync(dir, { recursive: true });
  const unlock = lockFolder(dir), file = path.join(dir, 'attempts.jsonl'); let read = 0;
  const forgetOld = t => { for(const m of [open, answered]) for(const [k, e] of m){ if(t - Date.parse(e.at) < ATTEMPT_MS) break; m.delete(k); } };
  const old = readLog(file, e => { remember(e); if(!(++read % 10000)) forgetOld(now()); });      // line by line: a year of play does not fit in memory
  if(old.bad.length) warn(`${file}: skipped ${old.bad.length} unreadable line(s): ${old.bad.slice(0, 5).join(', ')}. A line cut off by a crash is harmless; anything else is worth a look.`);
  const fd = fs.openSync(file, 'a+', 0o600), size = fs.fstatSync(fd).size, tail = Buffer.alloc(1);
  if(size && fs.readSync(fd, tail, 0, 1, size - 1) && tail[0] !== 10) fs.writeSync(fd, '\n');
  // On disk before it is answered: a boost or a redemption the log does not know about could be had twice.
  // A full disk can take half a line without an error: that half is cut off again and the caller told, or the next
  // line would be glued to it and both lost.
  const keep = (e, sync = true) => {
    const line = Buffer.from(JSON.stringify(e) + '\n'), was = fs.fstatSync(fd).size;
    try { if(io.write(fd, line) !== line.length) throw new Error(`${file}: the disk took only part of a line. Is it full?`); if(sync) fs.fsyncSync(fd); }
    catch(err){ try { fs.ftruncateSync(fd, was); } catch {} throw err; }
    remember(e);
  };
  const stamp = t => new Date(t).toISOString();
  forgetOld(now());

  /* The tutorial first, then whichever puzzle this player has seen least and has not been paid for, and among
     those the one handed out least, so that players spread evenly over the pack. */
  function handOut(player){
    const t = now(); forgetOld(t);
    const rank = z => [+paidFor.has(`${player}|${z.p.id}`), opened.get(`${player}|${z.p.id}`) || 0, +(z.p.kind !== 'tutorial'), z.opened];
    const [z] = [...byId.values()].sort((a, b) => { const A = rank(a), B = rank(b), i = A.findIndex((v, k) => v !== B[k]); return i < 0 ? 0 : A[i] - B[i]; });
    const e = { t: 'open', attempt: crypto.randomUUID(), player, puzzle: z.p.id, key: z.key, rules: FEATHER_RULES, at: stamp(t) };
    keep(e, false);
    // The computer's own shapes beat the bot, so they are never handed out with the puzzle.
    return { attempt: e.attempt, puzzle: { ...z.p, par: { rules: z.p.par.rules, bot: z.p.par.bot, best: +z.best.toFixed(3) } } };
  }

  /* What the player is told about a logged answer. Built from the log line alone, so the same answer sent again gets
     the same reply, token included, even after a restart. */
  function reply(e){
    if(!e.paid) return { verdict: e.verdict, boost: null, not_paid: e.why };
    const iat = Math.floor(Date.parse(e.at) / 1000), exp = iat + PAY.token_s;
    const token = signToken(secret, { v: 1, jti: e.jti, game: 'feather', puzzle: e.puzzle, player: e.player, minutes: e.minutes, kind: e.kind, iat, exp });
    return { verdict: e.verdict, boost: { token, minutes: e.minutes, expires_at: exp, kind: e.kind }, not_paid: null };
  }
  /* The reply to an answer that was already checked, for a player who never got it; otherwise null. */
  function again(attempt, player, solution){
    forgetOld(now());
    const e = answered.get(attempt);
    return e && e.player === player && e.solution === solution ? reply(e) : null;
  }

  /* Takes the attempt off the table at once, so that a second submit of it fails even while the first is being
     checked. giveBack() is for when the server, not the player, could not finish. */
  function take(attempt, player){
    const t = now(); forgetOld(t);
    if(checking.get(attempt) === player) throw new Refusal(503, 'this answer is still being checked, please try again');
    const e = open.get(attempt);
    if(!e || e.player !== player || t - Date.parse(e.at) >= ATTEMPT_MS) throw new Refusal(409, 'this attempt is unknown, already used, too old or was given to someone else');
    const z = byId.get(e.puzzle);
    if(!z || z.key !== e.key || e.rules !== FEATHER_RULES){ open.delete(attempt); throw new Refusal(409, 'this puzzle has changed since it was handed out: ask for a new one'); }
    open.delete(attempt); checking.set(attempt, player);
    return { entry: e, puzzle: z.p, took_ms: t - Date.parse(e.at) };
  }
  const giveBack = ({ entry }) => { checking.delete(entry.attempt); open.set(entry.attempt, entry); };

  function whyNot({ entry, took_ms }, solution, v, day){
    if(!v.valid) return 'not valid';
    if(!v.beat_bot) return 'does not beat the bot';
    if(copied(byId.get(entry.puzzle).p, byId.get(entry.puzzle).published, solution, v.score)) return 'a copy of a shape already published';
    if(took_ms < PAY.person_ms) return 'faster than a person';
    if(paidFor.has(`${entry.player}|${entry.puzzle}`)) return 'already paid for this puzzle';
    if((paidOn.get(`${entry.player}|${day}`) || 0) >= PAY.per_day) return 'enough boosts for today';
    if((paidShape.get(shapeOf({ ...entry, solution })) || 0) >= PAY.same_answer) return 'this answer has been paid too often';
    return null;
  }

  /* `ev` is what the engine said: { ok, reasons, grams }. `solution` is null when what came was not even a shape. */
  function settle(taken, solution, ms, ev){
    const { entry, puzzle: p, took_ms } = taken, z = byId.get(p.id), t = now(), at = stamp(t);
    const verdict = { valid: ev.ok, reasons: ev.reasons, score: ev.grams === null ? null : +ev.grams.toFixed(3), unit: 'g', lower_is_better: true,
      bot: p.par.bot, best: +z.best.toFixed(3), beat_bot: ev.ok && lighter(p, ev.grams, p.par.bot), record: ev.ok && lighter(p, ev.grams, z.best), basis: 'fem-r2' };
    const why = whyNot(taken, solution, verdict, at.slice(0, 10)), kind = verdict.record ? 'record' : 'beat_bot';
    const minutes = verdict.record ? PAY.record_minutes : PAY.minutes, jti = crypto.randomBytes(16).toString('hex');
    const known = solution === p.par.best_cells ? 'best' : solution === p.par.bot_cells ? 'bot' : null;
    const line = { ...entry, t: 'answer', at, solution, ms, took_ms, verdict, known, paid: !why, why, ...(why ? {} : { kind, minutes, jti }) };
    keep(line);
    return reply(line);
  }

  function redeem(token){
    const no = reason => ({ valid: false, minutes: 0, player: null, reason });
    const { payload: b, reason } = readToken(secret, token);
    if(reason) return no(reason);
    // One secret may serve both games: a token of the other one is for the other server to redeem.
    if(b.v !== 1 || b.game !== 'feather') return no('a token for another game');
    if(!(b.exp * 1000 > now())) return no('expired');
    if(redeemed.has(b.jti)) return no('already redeemed');
    keep({ t: 'redeem', jti: b.jti, player: b.player, minutes: b.minutes, at: stamp(now()) });
    return { valid: true, minutes: b.minutes, player: b.player, reason: null };
  }

  return { puzzles, file, handOut, again, take, giveBack, settle, redeem, close(){ fs.closeSync(fd); unlock(); } };
}
