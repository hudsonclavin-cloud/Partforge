# Featherweight: the part behind the page

Featherweight is a puzzle. You get a flat part, a load and a grid. You take material away, and the shape must still
hold the load. The lightest shape wins. The answers are real: each one is a shape that holds a load with less
material, checked with finite elements.

The idea being tested: a player inside some other game solves one of these and gets a timed boost there. The boost
is paid only when this server, computing everything again itself, finds that the shape beats a simple computer
player. **No person has played it yet, so nobody knows whether people find anything a computer does not.** The pilot
below is how that gets decided.

Labels: [certain] checked by a test or a run here, [likely] supported but not proven, [speculative] a guess.
The numbers below are for the pack and library of 2026-12-26. `node crowd/verify.mjs --seed-library` prints most of them again.

## Files

| File | What it does |
| --- | --- |
| `engine.mjs` | The rules: what counts as a shape, whether it holds, what it weighs, and Trim |
| `topo.gen.mjs` | The solver, copied unedited out of `load-map.html` by `build.mjs` |
| `puzzles.json`, `make-puzzles.mjs` | The puzzles, and the program that makes them |
| `bots.mjs` | The scores to beat: `bot` is Trim pressed once, `best` is a long computer search |
| `random-ideas.json` | What random ideas finished by Trim reach with the same number of solves (`bots.mjs --random`) |
| `build.mjs` | Writes `topo.gen.mjs` and puts everything into `featherweight.html` |
| `BOOST-CONTRACT.md` | What a partner game and this server say to each other |
| `boost.mjs` | When a boost is paid, the signed token, the attempts log |
| `server.mjs` | The puzzle server |
| `verify.mjs`, `library.json` | A slower, finer check, and the lightest shape known for each puzzle |
| `pilot.mjs` | Reads the log and says go, kill, extend, or not enough data |
| `data/` | What a running server writes. Not in git |

Tests: `node --test tests/featherweight.test.mjs` for the rules, the server and the pilot, and
`tests/harness/featherweight.mjs` for the page in a browser. Both are part of `node tests/run.mjs`.

## Try a full round on one machine

From the root of the repo. `--dev` uses secrets that anyone can read, so it is for this only.

```bash
node crowd/server.mjs --dev --data /tmp/feather-try &
sleep 2; B=http://127.0.0.1:8090; J='const j = JSON.parse(require("fs").readFileSync(0, "utf8"));'

A=$(curl -s "$B/v1/puzzle?player=me-1" | node -p "$J j.attempt")       # a new player gets the tutorial
S=$(node -p 'JSON.parse(require("fs").readFileSync("crowd/puzzles.json")).puzzles[0].par.best_cells')   # paid only because this is the tutorial
sleep 3                                                                 # quicker than 3 seconds is not paid
R=$(curl -s $B/v1/submit -d "{\"attempt\":\"$A\",\"player\":\"me-1\",\"solution\":\"$S\",\"ms\":3000}"); echo "$R"
T=$(echo "$R" | node -p "$J j.boost.token")

curl -s $B/v1/boost/redeem -H 'Authorization: Bearer dev-partner-key' -d "{\"token\":\"$T\"}"; echo   # valid
curl -s $B/v1/boost/redeem -H 'Authorization: Bearer dev-partner-key' -d "{\"token\":\"$T\"}"; echo   # already redeemed
kill %1; node crowd/pilot.mjs /tmp/feather-try/attempts.jsonl           # not enough data
```

A real server needs `BOOST_SECRET` (32 characters or more), `BOOST_PARTNER_KEY`, a TLS proxy in front with
`--trust-proxy`, and `--origin` for the site the page runs on. Run one server per data folder. Back up the log: it
is the only record of what was paid and redeemed.

Checking shapes by hand:

```bash
node crowd/verify.mjs FW1.first-shelf.ffff8006001c007001c003000e00b800e000 --scad out/   # one result code, and a part file
node crowd/verify.mjs crowd/data/attempts.jsonl --accept                                  # the players' lightest, into the library
node crowd/verify.mjs --seed-library                                                      # after every run of bots.mjs
```

## How a shape is judged

1. **The rule (`fem-r2`).** One piece, joined edge to edge. Flat linear elastic solve with two elements per cell. The
   average stress in every cell away from the pads stays under yield divided by the safety factor, and nothing kept
   moves further than the limit, for every load. This alone decides the score and the boost.
2. **The finer look (`fem-r4`), by `verify.mjs`.** Four elements per cell. The safety factor must stay at least 95% of
   the puzzle's. How far the part moves is printed, not judged.

Read these before using a shape for anything:

- [certain] The rule's mesh reads thin struts too stiff. **Every shape in the library moves further than its puzzle
  allows once it is solved on the finer mesh**, by 3 to 13%. `library.json` holds the finer numbers.
- [certain] The safety factor is on the average stress over a cell. A strut one cell wide in bending has twice that at
  its surface, so a safety factor of 2 can mean the surface is at yield.
- [certain] Cells that touch a pad are left out of the stress check. In the library the lowest safety factor among
  those cells is 1.88 (two-way beam, where the puzzle asks for 2); the other seven have 2.35 or more. `verify.mjs` prints it for every shape.
- [certain] The feet of the footbridge and the two-way beam are bolted down: they can pull as well as push. **If the
  ends only rested on the ground, the shapes found so far would fail**: they move 2 to 4 times further than allowed,
  because their feet want to lift.
- **Not checked at all:** buckling, screws and holes, layer adhesion, creep, impact, anything out of the plane.
  Light shapes have slender struts, and slender struts in compression are where buckling comes first.

## What is known and what is not

- [certain] The solver agrees with beam theory on a clamped plate: tip movement within 1%, bending stress at mid-span
  within 2%.
- [certain] The server scores the cells and nothing else. A score sent by the page is ignored.
- [certain] Trim on the full plate is far from the best. The long search ended 8 to 26% lighter than the bot.
- [likely] Most puzzles are not settled: four long searches from different starts ended 3 to 30% apart (lightest to
  heaviest). That is the room a person could use. It is also the room a better program could use.
- [certain] Random ideas finished by Trim, with as many solves as the long search, get close without any skill. They
  equalled its best on the first shelf and the two-way beam, ended 1.5% heavier on the shelf bracket and 4 to 15%
  heavier on the other five (`random-ideas.json`). Only that last distance can be skill.
- [unknown] Whether people beat the computer, on how many puzzles, and by how much.
- [unknown] Whether a boost makes people think harder or only click faster.
- [unknown] Whether any of these shapes survives being printed and loaded. None has been.

## Who might cheat, and what stops them

| Threat | What stops it | What is left |
| --- | --- | --- |
| The page lies about its score | The server computes the shape again | Nothing known |
| A forged or edited token | HMAC-SHA256, compared in constant time | Whoever has `BOOST_SECRET` can sign anything |
| A token used twice | Each redemption is on disk before it is answered, and read back on start. A full disk refuses instead. A lock keeps a second server on the same machine off the same log | A lost log forgets what was redeemed, for up to 24 hours of tokens. **The lock does not work between containers or machines**: stop the old server before starting the new one |
| Someone else's token | The answer to a redemption names the player | The partner must compare it with the account asking |
| Sending back the computer's shape | It is never handed out with a puzzle and is not in the page. On open puzzles a published shape, or one within 3 cells of it that is no lighter, is not paid, mirrored or not | `puzzles.json` and `library.json` are public in this repo. Four extra cells make it a new answer, so before a partner goes live serve puzzles whose shapes are not public (`--pack`) |
| The same answer passed around | Paid 20 times, then not | One cell more or less makes it another answer |
| A program instead of a person | Three seconds, one boost per puzzle, four a day | **On the open puzzles 60 of 489 random ideas beat the bot after Trim** (none of 79 on the wall hook, 12 of 40 on the shelf bracket), so a short script earns boosts. The bot bar stops clicking through, not programs |
| Many player ids | Nothing here | The partner has to tie an id to an account that costs something to make |
| Floods | 60 requests a minute per address, 16 KB bodies, 200 waiting answers, 10 seconds per solve, about 15 per request | A whole school may share one address, and one person with IPv6 has many. Redemptions with the right partner key are not counted. Every puzzle handed out and every answer adds a line to the log, up to about 35 MB a day per address, and nothing trims it |
| A shape that fools the model | Fixed cells under every pad, no corner joints and, for the library only, the finer mesh of `verify.mjs` | The things listed as not checked above |

Kept about a player: the id the partner made up, what they sent, and when. An id with an `@`, a dot or a space is
refused, so an email address cannot end up in the log by mistake. Network addresses are used for the limit and never
written down. The library names nobody.

## The pilot

The rule was fixed before any data and is at the top of `pilot.mjs`. A puzzle counts when 30 or more players answered
it, and at least 20 open puzzles must count. People win a puzzle when their lightest shape is more than 1% lighter
than anything a computer found.

- **Go:** people win at least 25% of the puzzles, and the 95% bootstrap interval over puzzles lies above 10%.
- **Kill:** the interval lies below 10%.
- **Anything else:** extend once. At the second look, anything but go is kill.

"A computer" is the lighter of two: the long search, and random ideas finished by the player's own Trim, with at least
as many solves as the long search and at least one idea per answer the players sent. Without the second one, a crowd
could win just by being many.

What this means in numbers, from `decide()`: with 20 puzzles, go needs 7 wins, 1 to 6 wins extend, and only 0 kills.
With 40 puzzles, go needs 10, and 0 or 1 kills.

Known weak spots:

- **The pack has 7 open puzzles. The rule needs 20.** At least 13 more must be made before a pilot can decide anything.
- With no wins at all the bootstrap interval is 0 to 0, which is too sure. For 0 of 20 the exact interval reaches 16.8%.
  The program prints the exact interval beside the rule and does not use it.
- The server cannot see how often a player pressed Trim, so the random ideas may get fewer solves than the players did.
- A player who runs their own optimiser counts as a person.

`tests/featherweight.test.mjs` runs every outcome on made-up logs. Their lines say `"synthetic": true`, and so does
the report.

## Phases

0. **The computer fills the library.** Useful without a single player: a shape, a weight and the finer check for each
   part. Done for this pack.
1. **The web page, volunteers, no rewards.** Costs almost nothing. Shows whether people finish, and whether anyone
   beats the search.
2. **One partner game, with boosts.** Only with puzzles whose best shapes are not public (see the copying row above). This is where the pilot rule is read.
3. **More games.** Only after a go.

## Cost

One answer takes the server **30 ms of CPU** on average over the pack (`node crowd/verify.mjs --time`; 2 to 56 ms
depending on the puzzle), so a million answers take **8.4 CPU-hours**. A run of 400 full rounds over HTTP used 32 ms
of server CPU each, log and web server included, while `/v1/health` answered in under 20 ms. One process checks about
30 answers a second. These were measured on a busy 4-core cloud machine, so treat them as rough.

In money: hours times the price of a core. At 0.05 dollars per core-hour, which is an assumption and not a quote, a
million answers cost about 0.42 dollars. Checking is not what would make this expensive.

## The strongest argument against

A computer with more time may match people here. The grids are small, a solve takes milliseconds, and 8.4 CPU-hours
buy a million more checks, about 5 times the 194,217 solves the long search spent on the whole pack. That search is a
simple one, and random ideas already equal it on two of the eight puzzles. One better optimiser could close
the gap on every puzzle [speculative], and then the crowd has nothing left to add. If that happens the library is better
off and the game should stop. The pilot compares people with the computer as it is on the day, so before acting on a go,
run `bots.mjs` again with several times the budget and see whether the wins survive.

What would still speak for players: puzzles where a check costs minutes instead of milliseconds, or where the goal is
hard to write down. This one is neither. [speculative]

## What the contract leaves open, and what this server does

- An attempt nobody answers is dropped after 24 hours.
- **The page cannot hand a boost to a game.** It makes up its own player id, says what an answer would have earned, and
  drops the token. A partner has to build the page into their game with their own ids. That is phase 2 work.
- Two games may share one `BOOST_SECRET`: this server refuses a token whose `game` is not `feather`.
- `player` is 1 to 64 letters, digits, `-` or `_`.
- `best` is the record before this answer.
- Errors are `{"error": "..."}` with status 400, 401, 404, 409, 413, 429, 500 or 503. After a 500 or 503 the attempt can be sent again.
- An answer that is not a shape at all comes back with `valid: false` and uses up the attempt.
- `not_paid` uses the same words as the log.
