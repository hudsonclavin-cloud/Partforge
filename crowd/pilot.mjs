// crowd/pilot.mjs — do players add anything a computer would not have found? The answer decides whether the game goes on.
//   node crowd/pilot.mjs attempts.jsonl [--second-look]
//   --null FILE         where finished null runs are kept, so a stopped run carries on (crowd/data/pilot-null.json)
//   --null-solves N     a shorter null, for a quick look; what it prints is then not the decision
//   --pack FILE         other puzzles than crowd/puzzles.json
//
// THE RULE, fixed before any data. Change nothing here once a pilot has started.
//   A puzzle counts when it is open (not the tutorial) and at least 30 players answered it. At least 20 must count.
//   On a counted puzzle people win when their lightest shape is more than 1% lighter than the lightest shape a
//   computer found. The share of puzzles won gets a 95% interval by resampling the puzzles (percentile bootstrap).
//     GO      won on at least 25% of the puzzles, and the interval lies above 10%
//     KILL    the interval lies below 10%
//     EXTEND  anything else, once. At the second look (--second-look) anything but GO is KILL.
//
// THE NULL. The computer is the lighter of two. One is the search behind puzzles.json (`best`). The other is what a
// crowd of coin flips would do with the player's own tool: random bold ideas, each finished by the same Trim. It gets
// at least as many solves as that search had, and at least one idea for every answer the players sent, so many players
// do not win by being many. A player who pressed Trim several times per answer used more solves than this gives the
// null; the server cannot see that, and it favours the players.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEATHER_RULES, autoTrim, checkPuzzle, evaluate, readResultCode, runAll } from './engine.mjs';
import { randomIdea, rngOf } from './bots.mjs';
import { PAY, puzzleKey, readLog } from './boost.mjs';

export const RULE = { puzzles: 20, players: 30, margin: 0.01, share: 0.25, line: 0.10, resamples: 10000, seed: 1 };

export function nullSearch(p, { solves, ideas, seed = RULE.seed }){
  const rng = rngOf(seed); let used = 0, n = 0, grams = Infinity;
  while(used < solves || n < ideas){ const r = runAll(autoTrim(p, randomIdea(p, rng))); used += r.solves; n++; if(r.ev.ok) grams = Math.min(grams, r.ev.grams); }
  return { grams, solves: used, ideas: n };
}

export function bootstrap(wins, { resamples = RULE.resamples, seed = RULE.seed } = {}){
  const rng = rngOf(seed), n = wins.length, shares = new Float64Array(resamples);
  for(let r = 0; r < resamples; r++){ let s = 0; for(let i = 0; i < n; i++) s += wins[Math.floor(rng() * n)]; shares[r] = s / n; }
  shares.sort();
  return [shares[Math.floor(0.025 * resamples)], shares[Math.ceil(0.975 * resamples) - 1]];
}
/* Shown beside the rule, not part of it: the bootstrap of a puzzle set with no wins is 0 to 0, which says more than
   the data does. This is the exact (Clopper-Pearson) 95% interval for k wins in n. */
export function exactInterval(k, n){
  const below = (q, kk) => { let t = (1 - q) ** n, s = 0; for(let i = 0; i <= kk; i++){ s += t; t *= (n - i) / (i + 1) * q / (1 - q); } return s; };
  const solve = f => { let a = 0, b = 1; for(let i = 0; i < 60; i++){ const m = (a + b) / 2; if(f(m)) a = m; else b = m; } return (a + b) / 2; };
  return [k ? solve(q => 1 - below(q, k - 1) < 0.025) : 0, k < n ? solve(q => below(q, k) > 0.025) : 1];
}
export function decide(wins, secondLook = false){
  if(wins.length < RULE.puzzles) return { decision: 'NOT ENOUGH DATA' };
  const share = wins.reduce((a, b) => a + b, 0) / wins.length, [lo, hi] = bootstrap(wins);
  const decision = share >= RULE.share && lo > RULE.line ? 'GO' : hi < RULE.line || secondLook ? 'KILL' : 'EXTEND';
  return { decision, share, lo, hi };
}

export function analyse(lines, puzzles, { nullFor, secondLook = false } = {}){
  const by = new Map(puzzles.map(p => [puzzleKey(p), { p, players: new Set(), answers: [] }]));
  const mine = lines.filter(e => e.rules === FEATHER_RULES && by.has(e.key)), answers = mine.filter(e => e.t === 'answer');
  const seen = new Set(); let copies = 0;
  for(const e of answers){
    const z = by.get(e.key), shape = `${e.key}|${e.solution}`;
    z.players.add(e.player); z.answers.push(e);
    if(e.known || (e.solution && seen.has(shape))) copies++;
    seen.add(shape);
  }
  const count = f => answers.filter(f).length;
  const out = { synthetic: lines.some(e => e.synthetic), handed: mine.filter(e => e.t === 'open').length, answers: answers.length, skipped: lines.filter(e => e.t !== 'redeem').length - mine.length,
    players: new Set(answers.map(e => e.player)).size, valid: count(e => e.verdict.valid), beat: count(e => e.verdict.beat_bot), fast: count(e => e.took_ms < PAY.person_ms), copies,
    paid: count(e => e.paid), records: count(e => e.paid && e.kind === 'record'), redeemed: lines.filter(e => e.t === 'redeem').length, open: [...by.values()].filter(z => z.p.kind === 'open').length, rows: [] };
  const counted = [...by.values()].filter(z => z.p.kind === 'open' && z.p.par && z.players.size >= RULE.players);
  out.counted = counted.length;
  if(counted.length < RULE.puzzles) return { ...out, ...decide([]) };
  for(const { p, players, answers: as } of counted){
    // Faster than a person, or the computer's own shape sent back: neither says what people can do.
    const best = as.filter(e => e.verdict.valid && !e.known && e.took_ms >= PAY.person_ms).sort((a, b) => a.verdict.score - b.verdict.score)[0];
    if(best){ const ev = evaluate(p, readResultCode(`FW1.${p.id}.${best.solution}`, puzzles).cells); if(!ev.ok || Math.abs(ev.grams - best.verdict.score) > 1e-3) throw new Error(`attempt ${best.attempt}: the engine does not agree with the log`); }
    const chance = nullFor(p, as.length), computer = Math.min(p.par.best, chance.grams), people = best ? best.verdict.score : Infinity;
    out.rows.push({ id: p.id, players: players.size, answers: as.length, people, search: p.par.best, chance: chance.grams, win: +(people < computer * (1 - RULE.margin)) });
  }
  return { ...out, ...decide(out.rows.map(r => r.win), secondLook) };
}

const pc = (a, b) => b ? `${(100 * a / b).toFixed(0)}% (${a} of ${b})` : 'none';
export function describe(r){
  const s = [];
  if(r.synthetic) s.push('SYNTHETIC LOG: made up to test this program. It says nothing about people.', '');
  s.push(`players            ${r.players}`, `answered           ${pc(r.answers, r.handed)} of the puzzles handed out`, `valid              ${pc(r.valid, r.answers)}`, `beat the bot       ${pc(r.beat, r.answers)}`,
    `copies             ${pc(r.copies, r.answers)} (the same shape sent before, or one of the computer's own)`, `faster than 3 s    ${pc(r.fast, r.answers)}`, `boosts paid        ${r.paid}, of them ${r.records} for a record; ${r.redeemed} switched on`);
  if(r.skipped) s.push(`left out           ${r.skipped} lines about other puzzles or other rules`);
  s.push(`puzzles counted    ${r.counted} of ${r.open} open ones have ${RULE.players} players or more; ${RULE.puzzles} are needed`, '');
  if(r.rows.length){
    s.push('puzzle            players  answers   people g   search g   chance g   won');
    for(const w of r.rows) s.push(`${w.id.padEnd(18)}${String(w.players).padStart(6)} ${String(w.answers).padStart(8)} ${(Number.isFinite(w.people) ? w.people.toFixed(3) : '-').padStart(10)} ${w.search.toFixed(3).padStart(10)} ${w.chance.toFixed(3).padStart(10)}   ${w.win ? 'yes' : 'no'}`);
    const k = r.rows.reduce((a, w) => a + w.win, 0), n = r.rows.length, [a, b] = exactInterval(k, n), p1 = v => (100 * v).toFixed(1) + '%';
    s.push('', `people more than 1% lighter on ${k} of ${n} puzzles: ${p1(r.share)}, bootstrap 95% interval ${p1(r.lo)} to ${p1(r.hi)}`, `for comparison, not part of the rule: exact 95% interval ${p1(a)} to ${p1(b)}`);
  }
  s.push(r.decision === 'NOT ENOUGH DATA' ? 'DECISION: not enough data' : `DECISION: ${r.decision}`);
  return s.join('\n');
}

function main(argv){
  const arg = (k, d) => { const i = argv.indexOf('--' + k); return i < 0 ? d : argv[i + 1]; }, here = path.dirname(fileURLToPath(import.meta.url)), file = argv[0];
  if(!file || file.startsWith('--')){ console.error('usage: node crowd/pilot.mjs attempts.jsonl [--second-look]'); process.exit(2); }
  if(!fs.existsSync(file)){ console.error(`${file}: no such file`); process.exit(2); }
  const { puzzles } = JSON.parse(fs.readFileSync(arg('pack', path.join(here, 'puzzles.json')), 'utf8')); puzzles.forEach(checkPuzzle);
  const { lines, bad } = readLog(file), short = arg('null-solves', null), keep = arg('null', path.join(here, 'data', 'pilot-null.json'));
  if(bad.length) console.error(`skipped ${bad.length} unreadable line(s): ${bad.slice(0, 5).join(', ')}`);
  const done = fs.existsSync(keep) ? JSON.parse(fs.readFileSync(keep, 'utf8')) : {};
  const nullFor = (p, answers) => {
    if(!short && !p.par.evals) throw new Error(`${p.id}: puzzles.json does not say how many solves its scores took: run node crowd/bots.mjs`);
    const solves = short ? +short : p.par.evals.reduce((a, b) => a + b, 0), ideas = short ? 1 : answers, k = `${puzzleKey(p)}|${solves}|${ideas}`;
    if(!done[k]){ console.error(`null run for ${p.id}: ${solves} solves`); done[k] = nullSearch(p, { solves, ideas }); fs.mkdirSync(path.dirname(keep), { recursive: true }); fs.writeFileSync(keep, JSON.stringify(done, null, 1) + '\n'); }
    return done[k];
  };
  const r = analyse(lines, puzzles, { nullFor, secondLook: argv.includes('--second-look') });
  console.log(describe(r));
  if(short && r.rows.length) console.log(`QUICK LOOK: the null had about ${short} solves a puzzle instead of the full number, so this is not the decision.`);
}
if(process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
