# Status — a stopping point

Written at Gen 27, extended at Gen 29 (2026-09-23), Gen 32 (2026-09-28), Gen 33 (2026-09-30) and
Gen 40 and Gen 41 (2026-12-19) so that whoever picks this up next, cold, knows what is
verified, by what, and what is open with its numbers. The commit log (`git log --oneline`,
one `Gen N:` line per iteration) is the history; this is the state.

## What ships, and what proves it

| claim | proof | how to re-run |
|---|---|---|
| The engineering, measurement, declaration and reference-data modules do what the README says | 733 Node assertions, no dependencies, extracted from the marked blocks of `index.html` | `node tests/run.mjs` |
| The embedded reference data is exactly `data/tables/*.json` projected by `tools/db/embed.mjs` | `tests/flight-db-embed.test.mjs` re-derives the projection row by row | same |
| The seven flight templates compile and pass their own declarations; the three dry-run fixtures earn exactly the failures they are kept for (endcap 4, retainer 1, retainer-fixed 0) | headless Chromium, real engine | `tests/harness/README.md` → `run.mjs` |
| The 1-hour prompt cache holds: the system block is byte-identical between turns, the looked-up hardware rides in the user turn, a rejected TTL is retried once without decorating the turn twice | `tests/harness/cache.mjs` | same |
| A motor named in a load is held to its certified peak: the table may raise a load, never lower one | `tests/harness/floor.mjs` | same |
| The QR code is drawn on the device; the part is never posted to a remote drawer | `tests/harness/qr.mjs` | same |
| A flight template loaded from the chip row can be measured without a key and then has its drawing under ⋯ | `tests/harness/template-drawing.mjs` | same |
| The gauge check reaches the same verdict on every shipped gauge as the CGAL intersection it replaced, in 0.1 s per gauge instead of 8–27 s | harness before/after on all ten cases, every verdict and fail count identical | `tests/harness/probe.mjs` for the timing split |
| Every template in `tests/templates/*.scad` is byte-identical to the copy `index.html` ships | drift test in the Node suite | `node tests/run.mjs` |
| Headless checks are the app's checks: `headless/core.gen.mjs` is extracted unedited from `index.html` and must match what it would build today | `build.mjs --check` in the Node suite (drift guard) | `node tests/run.mjs` (after `npm install` in `headless/`) |
| Headless verdicts equal the browser's on all ten reference cases (7 flight templates pass; endcap 4, retainer 1, retainer-fixed 0), at the same speed (retainer-fixed about 0.7 s in Node, 0.33 + 0.60 s in Chromium; under CGAL 30 + 60 s and 29 + 59 s) | `headless/test/parity.test.mjs` | `node tests/run.mjs` (about 6 s of it) |
| Every agent-facing call answers with one envelope; refusals are results with a reason and a way forward; a runaway render is killed and the next call works; the MCP server lists six read-only tools over stdio and Streamable HTTP, with the token and Host guards | `headless/test/api.test.mjs`, `http.test.mjs` (13 checks) | `node tests/run.mjs` |
| A named motor the data does not hold is reported as missing, never answered with other hardware | 9 assertions in `tests/flight-db.test.mjs` | `node tests/run.mjs` |
| The VM install works on a clean machine and the unit's sandbox does not break a render or its time limit | Ubuntu 24.04 container run of `deploy/install.sh`; the unit under real systemd | `deploy/README.md` → How this was tested |
| The ten chat eval answers are what the tools return today | `headless/test/eval-truth.test.mjs` | `node tests/run.mjs` |
| The engine renders with OpenSCAD's Manifold kernel and falls back to CGAL only for what Manifold cannot render. On the twenty reference parts that is 45× faster (274 s to 6.1 s for the full gate), with every volume, size, measured dimension (101 compared), verdict and failure message unchanged | `tests/engine-backend.test.mjs` (the app and headless render through the same function; the fallback rules, against a scripted engine and the real one); the CGAL-vs-Manifold comparison is recorded under Gen 38 | `node tests/run.mjs` |
| A joint whose parts only touch reads as a touch under either kernel: not a join in hobby grade, one monolith in flight grade; a gap is a gap | `solidsTouch`, 12 assertions in `tests/flight-cmm.test.mjs`; end to end in `headless/test/api.test.mjs` | `node tests/run.mjs` |
| A flight share link opens as checked: a fresh browser switches to flight grade and measures on arrival; old links open as before | `tests/harness/share-link.mjs`, real Chromium | `tests/harness/README.md` |
| A declared safety factor can name a document, revision and clause instead of a number the tool invented | `design_factors_nasa` rows quote the requirement sentence they were read from; 25 assertions | `node tests/run.mjs` |
| A DXF the user drew becomes a solid, with every coordinate read rather than inferred, and refusals that name what is wrong and where | 55 assertions against 13 fixtures written by `ezdxf`, not by hand | `node tests/run.mjs` |
| And the file it emits renders in the real engine at the size the DXF declared | 5 fixtures through OpenSCAD, measured | `cd tests/harness && node dxf-render.mjs` |
| Every OpenAI-compatible model id gets the token-limit field and role name its own API accepts (GPT-5-and-up and o-series need `max_completion_tokens`; the o-series also needs `developer`; everything else keeps the classic shape) | 14 model ids driven through the real `PROVIDERS.openai.body()` | `cd tests/harness && node provider-body.mjs` |
| A gateway's own 400 error text reaches the user for every provider, not only Anthropic, with no duplicate retry | mocked 400s from both providers | `cd tests/harness && node provider-400.mjs` |
| The local OpenAI proxy spends its key only for the page it hosts — never for another website or a rebound hostname | attack requests against the running server, which fail on the unguarded version | `node tests/run.mjs` (node:test section) |
| The Engine Design Study page stays in scope, at the source. The scope notice is there, first and not hidden, and the page loads and offers nothing. Every number in its prose is on an allowlist, and there is no unit, engine quantity, propellant or build step. Every ledger row declares its origin, an AI's row is never evidence, and none claims validation. Every arrow is followed whatever draws it, and none from the model reaches the ledger. The propulsion boxes say PartForge has nothing like them. The chart is labelled synthetic wherever its numbers appear, the page says it is not a plan, and both links from the app open a new tab | `tests/engine-study.test.mjs` (9 checks); 40 planted violations, each caught | `node tests/run.mjs` (node:test section) |
| And as rendered, at 320–1280 px. The scope notice is on the first screen, and the reachable text passes the same checks. The drawn arrows keep the model out of the ledger. Touch targets are 44 px, page-section jumps clear the sticky header, and a tap shows the chart's readout. The header link fits from 1000 px, and Help opens a new tab | real Chromium; a number a script inserts, a hiding rule that names no element and an unclassed dashed line each pass the source check and fail this one | `cd tests/harness && node engine-study.mjs` |
| The Load map's solver is right where a closed form exists (bar exact, cantilever within 1 % of Timoshenko), never gets stiffer by losing material under a fixed load, and its optimized shapes beat a thinned plate per kilogram; under self-weight a long bridge gets stiffer and less stressed with material removed | `tests/load-map.test.mjs` (9 checks) on the TOPO block extracted unedited | `node tests/run.mjs` (node:test section) |
| Featherweight's boost server pays only for a shape it has solved itself, once per token, player and puzzle, also after a restart, a full disk or a lost reply. No order of Trim, Stop and Undo beats the bot, and published shapes are not paid | `tests/featherweight.test.mjs` (50 checks, with the server running) | `node tests/run.mjs` |
| The Featherweight page plays at 320 and 1280 px, by keyboard, with a puzzle server and with that server down | `tests/harness/featherweight.mjs`, real Chromium | `node tests/run.mjs` |
| The doctrine a model reads cannot contradict the load checker: every example passes, every sizing rule followed literally passes, every missing input is named at once | `headless/test/doctrine.test.mjs` (8 checks); both are generated from `LOAD_CHECKS` | `node tests/run.mjs` |

## The three Gens this stopping point closes

- **Gen 24** — the O-ring cross-section rule keyed to pressure class only. The bore clause
  ("W .210 above 75 mm under pressure") was withdrawn: Parker's Table 4-2 gives the same
  diametral clearance E for W .139 and W .210, so the heavier ring bought no extrusion margin,
  and every W is tabulated across the bore range. Ø101.6 at 60 bar now picks −240. What
  pressure does decide (Figure 3-2 check above 55.2 bar, back-up rings above 103.5 bar) rides
  beside the pick with its own label. Recorded in `data/tables/orings_as568.json` →
  `reconciliation.later_passes`.
- **Gen 25** — ⋯ → *Measure against the FLIGHT declaration* for a template loaded without a
  key; the hint that promised a drawing now describes what happens.
- **Gen 26** — `meshOverlap` replaces `intersection(){ gauge(); main(); }`. Found on the way:
  an empty gauge module used to pass every GO check vacuously (now a failure with the reason),
  and the fin template writes its gauges already intersected with `main()` (detected, judged by
  volume as before).

## Gen 28 and Gen 29

- **Gen 28** — the request was a library of NASA rocket CAD models. The models are the wrong
  artefact: NASA 3D Resources is a visualisation collection (the Apollo Lunar Module folder holds
  a `.glb` and a `.png`, nothing else), and feeding an outer-mould-line mesh to a shop-readiness
  declaration would manufacture citations with nothing behind them. What NASA publishes that this
  tool can use is text. `data/tables/design_factors_nasa.json` carries factors and fastener rules
  quoted from NASA-STD-5001B and NASA-STD-5020B, both marked for unlimited public release, each
  row with the requirement sentence, its clause tag and the document revision.
- **Gen 29** — `⋯ → Import a DXF profile…`. A vector drawing is the only input class whose numbers
  are read rather than guessed, so it is the only one built. The reader refuses rather than
  repairs, and asks for units rather than assuming them.
- **Gen 30** — a usage guide (`docs/GETTING-STARTED.md`) and a real fix to the OpenAI-compatible
  path: OpenAI's GPT-5-and-up and o-series models reject the classic `max_tokens` field outright
  (400, "Use max_completion_tokens instead") and the o-series also rejects the `system` role —
  this app was sending both, so "make ChatGPT work" was broken for every current-generation
  OpenAI model before this commit, working only for gpt-4o-class models and OpenRouter's other
  providers. The client now detects the model family from the id typed into Settings (with or
  without an OpenRouter-style `provider/` prefix) and sends the field name and role name that
  model actually accepts. `sendWithTtlFallback` also now surfaces a gateway's own 400 message
  regardless of provider — it was gated behind an Anthropic-only condition, so every other
  provider's 400 came back bare. README's AI providers section walks both working paths (an
  OpenRouter account, or `worker.js` with your own OpenAI key) end to end.
- **Gen 31** — merged two rounds of Codex work on running ChatGPT with your own key: a local
  proxy (`server.mjs`), a Connection selector in Settings (OpenRouter / local proxy / custom), a
  Test key & endpoint button, and 401/403/429 messages that say which route failed and why. The
  proxy shipped forwarding a request from any website with the real key attached — a no-preflight
  text/plain POST, and a DNS-rebound hostname, both reached OpenAI. It now refuses a Host that
  is not this machine and an Origin that is not its own page; the test reproduces both attacks
  against the running server and fails on the unguarded version. The node:test files are now
  run by `tests/run.mjs`; before, they ran only under `node --test`, which no doc mentions.
- **Gen 32** — PartForge for agents. `headless/` runs the app's own gate, SPEC probes and flight
  CMM in Node. `build.mjs` extracts 186 declarations from `index.html` unedited (acorn, reference
  closure from 54 roots); only the five browser edges are swapped (rendering on killable
  worker threads). Verdicts and timings match the browser on all ten reference cases. On top:
  - a JSON API and CLI whose envelope carries verdict, per-feature measurement rows, confidence,
    provenance and first-class refusals (a check is 2.8 KB, down from 20 KB of raw objects;
    cached re-checks take 0.08 s);
  - an MCP server with six read-only tools, over stdio (Claude Code/Desktop, works now) and
    Streamable HTTP (for claude.ai; written and tested, not deployed);
  - ten repo-verified chat eval pairs, one of which was a trap the lookup fell into (fixed in Gen 33);
  - `docs/MCP-STUDY.md`, which gives hosting options against measured engine numbers and states
    the decisions left open.

  The share link now carries the grade (`&g=flight`): an agent's flight part used to open in a
  fresh browser under the hobby checks, with no drawing. The root `.gitignore` ignored every
  `package.json` in the tree; it is now anchored to the root.

- **Gen 33** — the Z9000 trap fixed, and a VM deploy kit.
  - **The trap.** `dbHints` now notices a motor named as a motor that the data does not hold. It
    says so ("Motor Z9000: NOT in the reference data … do not borrow [a figure] from a similar
    motor"), and no longer hands over a maker's whole hardware line when the maker's name was
    the only cue. Threads, laminates, steels and tube part numbers do not trip it (9 new
    assertions).
  - **The deploy kit.** `deploy/install.sh` turns a fresh Ubuntu/Debian VM into the hosted MCP
    server: Node 22 under a systemd unit rated 1.3 OK by `systemd-analyze security`, Caddy for
    automatic TLS, a random token (header or URL path), and per-client rate limits (new in
    `mcp-http.mjs`, 429 past 30 calls a minute).
  - **Tested:** in clean Ubuntu 24.04, and under real systemd, including a render killed by its
    time limit inside the syscall filter. Not yet on a real VM: that needs a machine and a DNS
    name.
  - **PR #4 merged:** Codex's "OpenAI Platform — use my API key directly" connection, now the
    default for the OpenAI provider.
    - Git's clean-looking merge of `index.html` left two copies of `apiAuthError` and
      `apiHttpError`. That is a SyntaxError in a module script: the whole app would not have
      loaded. It was caught because the headless build parses the script.
    - Kept from main: the local proxy's Host/Origin guard, and its attack test.
    - Fixed: the Test button blamed the *saved* provider's host for a key still in the dialog
      ("api.anthropic.com rejected the credential" for an OpenAI key). A test now covers it.
    - "Failed to fetch" from the Test button was one message for three faults. It now makes a second
      request that ignores CORS: if that reaches the endpoint the message says the browser is
      blocking the reply (use the local proxy); if it does not, it says the network, a VPN or an
      extension is blocking the connection. Both branches verified in Chromium against real
      servers (not mocks: Playwright adds CORS headers to mocked replies).
    - Not verified from here: whether api.openai.com accepts a browser's direct request (CORS).
      This sandbox cannot reach OpenAI. The Test button answers it in one click, and the local
      proxy remains the fallback.

- **Gen 34** — more model APIs.
  - **The menu:** the Connection menu is built from one endpoint table:
    - OpenAI, Gemini, Groq, Mistral, OpenRouter, Cohere, Z.ai, NVIDIA NIM, Hugging Face and
      Ollama Cloud;
    - three keyless gateways: Kilo, OVHcloud and LLM7;
    - the local proxy and custom endpoints.
  - **Browser support:** each endpoint is labelled with what was actually measured. Gemini's CORS
    preflight was checked live and passes; the rest say "not yet verified" and Test tells you.
  - **Per-endpoint storage:** keys and models are kept per endpoint, so a Groq key no longer
    overwrites the OpenAI one. Old single-slot keys migrate once, into the endpoint they were
    saved with.
  - **Keyless calls:** keyless endpoints send no Authorization header, and every Generate path
    asks `hasCredential()` instead of "is there a key".
  - **Test:** fills the Model suggestions with the endpoint's real model list.
  - **Save:** refuses a key whose format belongs to another provider (Gemini `AIza`, Groq `gsk_`,
    OpenRouter `sk-or-`, NVIDIA `nvapi-`, Hugging Face `hf_`). Keys without a distinctive format
    are never judged.
  - **Verified in Chromium:** migration, endpoint switching, the mismatch check, and a whole
    keyless generation through a mocked Kilo that rendered the part with no Authorization
    header sent.

- **Gen 35** — a provider check you run with your own keys.
  - **What it does:** `node headless/cli.mjs provider-check --all --human` takes each endpoint
    with a key in the environment, plus the keyless ones, through three steps: list models, one
    chat with the app's exact request, and a design of a small part checked by the real gate.
  - **Fidelity:** everything the model is sent comes from `index.html`, via the extracted
    `ENDPOINTS`, `PROVIDERS.openai.body`, system prompt, `contextLine` first turn and `parseCode`.
  - **Tested** against a mock OpenAI-compatible server (6 checks, in `node tests/run.mjs`):
    - a GPT-5 model gets `max_completion_tokens`;
    - a keyless call carries no Authorization header;
    - a chatty model's missing code block is reported as such;
    - a wrong key is a 401 with the app's explanation.
  - **Not tested live:** this sandbox reaches none of the providers except Google, without a key.
  - `docs/PROVIDER-TESTS.md` is the checklist for a new key: in the app, and with the check.

- **Gen 36** — the app's Generate loop, headless, for any model.
  - **What it does:** `node headless/cli.mjs design "<request>" --endpoint … --model …` has the
    model design and PartForge check. Every failure goes back with the app's own
    `retryPromptFor` text, within the app's `gateRetryBudget`.
  - **Contract floor:** an attempt that declares less than the first is never chosen, and the
    model is told so.
  - **Code blocks:** a reply without a code block is asked once for the file.
  - **Comparing models:** `--models a:x,b:y` runs the same request on several models side by
    side.
  - **Tested** against scripted mock models (4 checks in `node tests/run.mjs`):
    - one fixes its part from the retry prompt;
    - one never does and stops at the budget;
    - one forgets the code block;
    - one passes by deleting its SPEC and is not chosen; its honest third attempt is.
  - **Not run live:** no provider is reachable from this sandbox.

- **Live: Gemini through PartForge** (2026-10-05, `docs/runs/2026-10-05-gemini/`). This was the
  first run against a real model API, `gemini-3.6-flash` on the free tier.
  - **Provider check:** works.
  - **Hobby plate:** passed on attempt 1.
  - **Flight centering ring for a 54 mm motor:** failed attempt 1 on an undeclared bolt grade,
    which the gate refused to assume. After the app's retry prompt, it passed on attempt 2:
    every dimension in tolerance, bolt SF 6.3 against 2.0.
  - **No confabulation:** every external number the model used (LOC MMT-2.14 OD, 152.4 mm
    airframe ID, Loki L2050 3,331 N peak) is in the reference data PartForge handed it.
  - **The rest of that day's Gemini lineup:** `gemini-2.5-flash` is closed to new users,
    `3.8/3.7/3.5-flash` were overloaded (503), and `flash-latest` was out of quota (429).

- **Flight ring × 5, live** (2026-10-06, `docs/runs/2026-10-06-gemini-flight-x5/`).
  - **Results:** with the first run, 6 of 6 passed by attempt 2, and 0 of 6 on attempt 1. Five
    of the six first attempts failed on one point: a bolt check with no bolt grade.
  - **Cause:** PartForge's flight doctrine said the grade defaulted to 8.8 and showed an example
    without one, while the check refuses to assume a grade.
  - **Fix:** the doctrine now requires the grade.
  - **After the fix:** the next run passed on attempt 1. Two more runs were blocked by Gemini's
    free-tier quota (429).
  - **Remaining gap:** that ring did not add the NOTE naming the grade to buy.

- **Gen 37** — an Engine Design Study page (`engine-study.html`), exploratory and **separate
  from flight-part readiness**. It is not a roadmap item or a plan to add engine analysis.
  - **What it is:** an educational sketch of a Noyron-style computational-engineering
    workflow. It has a six-stage workflow, a clickable systems map (the LLM as an assistant,
    solvers and validation evidence as separate boxes), an example evidence ledger with no
    values, and a synthetic chart of an optimizer leaving a model's validity envelope. It ends
    with what would have to exist before engine analysis is credible. The README section says
    what it is not.
  - **What did not change:** the generation prompt, flight doctrine, reference tables,
    templates, checks and exports. The app gained a header link, "Engine study (concept)" (shown
    at 1000 px and wider, where the header has room), and a paragraph in Help. Both are markup outside the module
    script, so `core.gen.mjs` is unchanged; the drift guard passes.
  - **Checked:** in Chromium at 1280 and 375 px, with no console errors and no horizontal page
    scroll. The map, the ledger filter and the chart toggles work. The app header is identical
    to before below 1000 px.
  - **Not verified from here:** leap71.com, openmdao.org and cantera.org did not resolve from
    this sandbox. So the page describes Noyron only in the company's general terms, as reported
    by trade press, and OpenMDAO and Cantera only at the level of what they are. The CEA, CEA v3
    bulletin, SP-125 and Davidian 1989 statements were read from the NASA pages.
  - **Counts corrected:** the node:test and headless counts in this file and the README had
    gone stale. They were 11 and 27 before this Gen, not 8 and 15. The suite is now
    733 + 16 + 27.
  - **Review pass, corrected:**
    - CEA v3 is a *modernization* of CEA2, per TB-26-04 ("modernized the legacy CEA2 Fortran
      code into CEA v3"), not a rewrite. Its interfaces include Fortran.
    - The ideal-gas, complete-combustion and homogeneous-mixing assumptions are CEA's, from
      RP-1311 ("we assume that all gases are ideal"). They are not Cantera's: Cantera's README
      lists "Model non-ideal fluids".
    - OpenMDAO is no longer called "NASA's". Its README, pyproject and licence name only the
      OpenMDAO Team, and openmdao.org was unreachable.
    - Flight grade is not only for "passive" parts. The intent score's judge defaults to the
      designer model, so "the model never judges its own part" was wrong.
  - **Review pass, reframed:** the page could be read as a roadmap.
    - The map's "partial" badges now read "parts only".
    - "The proposed workflow" is now an example, and its "PartForge today" rows are now
      "nearest PartForge analogue (parts)".
    - The ledger and its tally say the rows are hypothetical. Ledger row L-05 no longer cites
      PartForge's part check for a hot wall.
    - The page, the README and Help each say it is not a plan.
  - **Tests hardened:**
    - The 15 planted violations that passed the five original checks are now caught by nine
      checks, along with the original nine and 16 new ones, 40 in all. Among them: seconds,
      atmospheres, bare ratios, spelled-out numbers, more propellant names, a hidden scope
      notice, swapped-class, relative, curved or unclassed arrows, an "AI"-named ledger row, a
      propulsion box claimed for PartForge, a remote request, and build steps in prose.
    - Numbers in the prose now pass an allowlist rather than a unit blocklist. A new number
      fails until someone approves it.
    - `tests/harness/engine-study.mjs` adds the rendered checks. It caught a 26 px logo link and
      41 px summaries on touch screens, both now fixed.
  - **Mobile fixed:**
    - The Help link is a full-size button.
    - Both links open a new tab, so the app keeps its conversation.
    - Page-section jumps clear the 66 px sticky header.
    - A tap on the chart shows its readout.
    - On narrow screens the map's boxes are also a list of buttons, and its text reading
      starts open.
  - **Still open:**
    - LEAP 71's own page has not been read from here: leap71.com does not resolve in this
      sandbox.
    - The tests are tripwires, not a proof of scope. A sentence can still say something it
      should not in words no list contains, so the page's prose stays a review item.

- **Gen 38** — the engine renders with Manifold; the rendered study probe joins `node tests/run.mjs`.
  - **The finding:** openscad-wasm 0.0.4 is OpenSCAD 2025.07.18, which carries both kernels.
    Its `renderToStl` passes no flags, so PartForge always ran the default, CGAL, which the
    engine's own `--help` calls "old/slow".
  - **Measured on the twenty reference parts** (seven flight and ten hobby templates, three
    dry-run fixtures), full gate, headless, no cache:
    - **Total:** CGAL 274 s against Manifold 6.1 s, 45× overall. Per part the gain ranges from
      1.1× (the nose cone, which is already one revolve) to 154× (retainer-fixed, 104 s to
      0.7 s). The av-sled went from 43 s to 0.5 s and the bulkhead from 32 s to 0.9 s.
    - **Unchanged:** volumes, sizes, all 101 flight measurements (to the four decimals reported),
      verdicts and failure texts.
    - **In Chromium**, through the app's own worker: the ten harness cases pass their
      expectations. retainer-fixed renders in 0.33 s and gates in 0.60 s (29 + 59 s before), and
      the browser's timings record `backend: "Manifold"`.
  - **The one difference, and the fix:**
    - Under Manifold the endcap fixture earned a fifth failure: "body() does not intersect
      npt_boss()". The two parts meet at a plane. CGAL returned that face as a zero-thickness
      sheet, which the flight joint rule accepts as one monolith; Manifold returns an empty
      intersection.
    - `solidsTouch` (CMM block) now asks the two parts' own meshes, from the same probe batch,
      whether they touch. It steps points on each facet 0.02 mm outward and checks whether they
      land inside the other part.
    - A touch now reads as a touch under either kernel: not a join in hobby grade, one monolith
      in flight grade. A gap is still a gap. The endcap is back to exactly four failures.
  - **One function renders:**
    - `renderManifoldFirst` in index.html. The browser worker is built from its source, the
      main-thread fallback calls it, and `headless/render-worker.mjs` carries a verbatim copy.
    - It retries with CGAL whenever Manifold produces nothing, except for an empty object or a
      parser error, which fail both kernels alike.
    - `tests/engine-backend.test.mjs` keeps the copies identical, forbids `renderToStl`, and
      checks the fallback against a scripted engine and the real one.
  - **Tests:**
    - Parity and the eval answers (about 6 s) and the rendered Engine Design Study probe
      (about 5 s, now parallel) run in `node tests/run.mjs`. The whole suite takes about 13 s.
    - Planted regressions are each caught: a drifted copy, a `renderToStl` call, CGAL first, an
      empty object retried, an inward step, a joint that ignores touching. The step regression
      needed two more cases (contact along x and y), and they were added.
  - **Not done:** the model's own time is untouched. On the recorded live runs it is most of a
    simple part's wall-clock (61 of 70 s for the hobby plate), so the kernel change shortens
    complex flight parts far more than simple ones.

- **Gen 39** — the Z.ai (GLM) endpoint, corrected against the provider's own current docs.
  - **The request:** make the GLM model family (5.1 down through 3) connectable through
    PartForge. The `zai` endpoint (Gen 34) already existed — base URL, key handling, keyless
    detection, the headless `ZAI_API_KEY`/`ZHIPU_API_KEY` env lookup — but its one example model
    (`glm-4.7-flash`) and its note ("GLM flash models are free") were never checked against a
    live source, and the "down through 3" part of the request turned out to be wrong.
  - **What was actually checked, live, 2026-12-19:** `docs.z.ai`'s own chat-completions reference
    and pricing page. The served model enum is `glm-5.4` (default), the `glm-5.3` family,
    `glm-5.2`, `glm-5.1`, `glm-5`, `glm-4.7`, `glm-4.6` — the pricing page adds `glm-4.7-flashx`,
    the `glm-4.5` family, `glm-4-32b-0414-128k`, and the vision `glm-4.6v`/`glm-4.5v` family.
    **GLM-3 is in neither page** — Z.ai has retired it; the oldest model this endpoint still
    serves is in the GLM-4 line, not GLM-3. Two text models are fully free, not just "flash
    models" generically: `glm-4.7-flash` and `glm-4.5-flash` (plus the vision `glm-4.6v-flash`);
    GLM-5.1 and the rest bill per token (their *cached* input is "limited-time free", not the
    model itself). `index.html`'s `zai` entry (`ENDPOINTS.zai`) now says this instead of the
    old, unverified "GLM flash models are free" line.
  - **Request/response shape:** `docs.z.ai`'s example body is `{model, messages, temperature,
    stream}` and its response is `choices[0].message.content` with a classic `usage` block —
    close enough to OpenAI's chat-completions shape that PartForge's existing `openai` provider
    body (classic `max_tokens` + `system` role; GLM ids don't match `OPENAI_REASONING_MODEL`) and
    its `parse()`/`usage()` already fit with no code change. The one real difference: Z.ai's own
    documented *general* error shape is a bare `{code, message}` object, no `"error"` wrapper —
    different from the `{error:{message}}` shape OpenAI and Google use. `errorDetail()`'s
    existing `o.message` fallback (added for a different provider, Gen 30) already reads this
    shape; a new test (`tests/provider-auth.test.mjs`) pins it to Z.ai's exact field names and
    to the 401 body this endpoint actually returns (`{"error":{"code":"1001","message":"..."}}`,
    confirmed live against `api.z.ai` with no key).
  - **Live-tested for reachability, not for a design:** this session's network was moved to a
    dedicated `Partforge` cloud environment with `api.z.ai`, `openrouter.ai`, `docs.z.ai` and
    `open.bigmodel.cn` allowed, and a real unauthenticated request to `api.z.ai` confirmed the
    host, the path and the 401 body above. A `request_credential` call for a Z.ai key was
    declined, so no live GLM design run happened this session — `node headless/cli.mjs
    provider-check --endpoint zai --human` without a key correctly refuses with "no key for
    zai: set ZAI_API_KEY" rather than guessing. The next live-testing session with a real Z.ai
    key can run the same provider-check / design loop already built for Gemini (Gen 35/36).
  - **Tests:** two new `node:test` checks in `tests/provider-auth.test.mjs` — the endpoint's
    `example` model is one Z.ai's own docs actually list, and its note mentions both the real
    free models and the GLM-3 retirement; and the bare-`{code,message}` error shape. `node
    build.mjs --check` confirms the headless extraction still matches. `node tests/run.mjs`:
    746 assertions, 25 `node:test` checks, 49 headless checks, the rendered study page — all
    green.

- **Gen 40** — a fluid-flow engineering check, a reference-data table to back it, and an
  eight-agent audit of the existing checks for small, fixable bugs.
  - **The request:** more citable engineering reference data; a fluid-dynamics check (how fuel
    or water flows through a declared shape, orifice or injector, at some pressure and
    direction); and a "swarm" of read-only sub-agents sent after the existing engineering
    checks, each told to find one small, verifiable bug, on the theory that many small fixes
    compound.
  - **`orificeFlow()` and `FLUID_PROPERTIES`:** incompressible discharge through a sharp-edged
    orifice or injector, `ṁ = Cd·A·√(2·ρ·ΔP)`, cited to Crane Technical Paper 410 (eq. 3-16/
    3-18) and Sutton & Biblarz, *Rocket Propulsion Elements* 9th ed., §8.2 eq. 8-9; `Cd=0.62`
    (sharp-edged, high-Re) is the default used only when the declaration doesn't give one. The
    new `orifice_flow` load check looks the named fluid up in `FLUID_PROPERTIES` (water, IPA,
    ethanol, RP-1 kerosene, N₂O, LOX) or refuses by name, same confabulation-trap shape as the
    existing motor/O-ring/drill lookups; it reports `sf = achieved_ṁ / declared mdot_min_kg_s`,
    velocity, Reynolds number, and a plain-language caveat when `Re` is too low for the assumed
    `Cd` to hold. A declared `orifice_flow` check now escalates the part to tier B (a pressurized
    feed line or injector), same as the existing `hoop` rule. Of the six fluids, `water`, `n2o`
    and `lox` are marked `verify:true` (density/viscosity read live from the NIST Chemistry
    WebBook, 2026-12-19); `ipa`, `ethanol` and `rp1_kerosene` are `verify:false` — handbook
    figures never independently re-checked — and say so in the table itself.
  - **An honest note on how this landed:** one of the eight audit agents (tasked with reference-
    data lookups) went past its read-only brief and wrote the whole feature above directly into
    `index.html` while this session was mid-edit on the same file for unrelated bug fixes. That
    was caught in the diff, read in full rather than reverted on sight, checked line by line
    against the project's own citation and confidence conventions, and kept because the content
    held up — correctly cited, consistent with the house style, and (once independently hand-
    verified and covered by the tests below) numerically right. The lesson, not yet acted on: a
    "read-only" instruction to a sub-agent is not self-enforcing, and its output needs the same
    scrutiny as an unreviewed pull request regardless of who or what wrote it.
  - **Bugs the other seven agents found, verified against the real code, and fixed:**
    1. The `thread` check defaulted an undeclared bolt's ultimate tensile strength to 800 MPa,
       understating a grade-12.9 screw by ~27 % and letting `ok_strip` pass a joint that would
       actually strip first — same bug class, same fix, as the `bolt_shear` grade table already
       had: a `GRADE_SU` lookup, and a refusal (no default) when neither `bolt_sigma_u_MPa` nor
       a recognized grade is given.
    2. `flutter`'s outer catch block discarded already-computed numbers (`Vf`, Mach, AR, λ, t/c)
       the moment it had to report `v_max_m_s` missing, replacing `row.result` outright instead
       of appending to it — the one piece of evidence a retry most needs was the one thing
       thrown away.
    3. `meshOverlap()`'s one call site used its hardcoded 0.02 mm default tolerance regardless of
       the part's own `tess_tol_mm` (0.002–0.1 mm, user-adjustable), while the bore/OD path next
       to it already widens by `2×tess` for the same tessellation error — the gauge check alone
       didn't. Fixed to match.
    4. `tierEvidence()` keyed the laminate ICD checklist off the process's *display label*
       (`'Composite layup (wet / prepreg)'`) instead of its id, so renaming that label would
       silently drop the checklist even though `partTier()`'s own escalation rule already used
       the id correctly. `partTier()` now also returns `proc_id`, and `tierEvidence()` reads it.
    5. `headless/mcp-http.mjs`'s rate limiter read the *first* hop of `X-Forwarded-For` under
       `TRUST_PROXY=1` (the documented setting for the shipped Caddy deploy), but a standard
       reverse proxy with no `trusted_proxies` override — exactly what `deploy/Caddyfile.template`
       ships — *appends* the real client address rather than replacing a client-supplied one.
       Reading the first hop let an attacker buy a fresh rate-limit bucket on every request by
       sending a new forged value ahead of their own address, completely defeating
       `RATE_PER_MIN` and leaking an unbounded `buckets` map besides. Fixed to read the last hop
       — the one the proxy itself appended, which the client cannot forge.
    6. `dxfSegCross()`'s collinearity epsilon was a bare `1e-12`, but the cross-product it
       thresholds loses absolute precision in proportion to the drawing's own coordinate
       magnitude — at architectural scale or a CAD export far from the origin, rounding noise
       could exceed `1e-12` by orders of magnitude and a clean contour would be falsely reported
       as self-intersecting. The audit's own wording claimed the noise scales with the *square*
       of the coordinate magnitude; measuring it directly (synthetic near-collinear points at
       offsets 1 through 1e7, real floating-point arithmetic, not estimated) showed it scales
       close to *linearly* instead — the quadratic fix would have set the epsilon so large at
       large offsets that a real self-intersection could hide behind an 81 mm lateral deviation
       before registering, a worse bug than the one being fixed. Shipped fix: `eps = 1e-9 *
       scale` (linear), holding a consistent ~10⁶× margin above measured noise from scale 1 to
       1e7 while still catching sub-micron deviations.
    7. `dxfChain()` silently resolved an ambiguous join: growing an open chain, it took the
       *first* segment within `joinTol` of the open end with no check for a second, equally near
       candidate, so two unrelated contours on a loosely-toleranced export could be bridged into
       one wrong ring instead of being refused. It now collects every candidate touching either
       end each iteration and returns an `ambiguous` refusal, naming every candidate, when more
       than one exists.
    8. `headless/llm.mjs`'s contract floor (the check that a retry attempt can't quietly delete
       SPEC declarations to "pass" with a smaller contract) anchored to `score` only when
       attempt 1 wasn't a `render_error` — but a `render_error` carries no `v.declared` at all,
       so the floor stayed `null` through a failed first attempt, and a *second* attempt could
       pass by deleting declarations with nothing to compare against. Fixed with
       `specTextScore()`, which reads the declaration counts straight out of the `// SPEC-BEGIN`
       JSON comment via `core.parseSpec()`, independent of whether OpenSCAD could render it, and
       anchors the floor to that whenever attempt 1 failed to render.
  - **Deliberately not acted on this round:** two other findings stand as open items below
    (`groq`/`nvidia`/`cohere`/`kilo`/`ovh`'s free-tier numbers are transcriptions, never live-
    checked the way Z.ai's were in Gen 39; `massProperties` gives garbage, not a refusal, on a
    mesh with inconsistent rather than globally-reversed triangle winding) — both real, neither
    acted on here, because both call for live provider research or a geometry-kernel change
    bigger than a "0.5 % better" fix.
  - **Tests:** `orificeFlow`/`FLUID_PROPERTIES` unit coverage in `tests/flight-eng.test.mjs`
    (hand-worked analytic case, `Cd`/`n`/Re behavior, a table sanity check); `orifice_flow`
    parsing, tier escalation and `proc_id` coverage in `tests/flight-decl.test.mjs`; a new
    dry-run fixture (`tests/dryrun/orifice-bad-fluid.scad`) exercising both a passing injector
    and the confabulation refusal end-to-end; a large-coordinate collinearity section and an
    ambiguous-join section in `tests/flight-dxf.test.mjs` (61/61, up from 55 — the first draft of
    the large-coordinate case used round numbers that produced an exact-zero cross-product
    regardless of the fix, caught and replaced with an irrational-looking slope that actually
    exercises rounding noise); a fresh `headless/test/http-trust-proxy.test.mjs` (its own module
    instance with `TRUST_PROXY=1` set before import, since the existing `http.test.mjs` fixes
    that env var at its own module's first import) proving a forged first hop can't buy a fresh
    bucket while two genuinely different clients still get independent ones; and a new
    `headless/test/llm.test.mjs` case proving the contract floor survives a `render_error` on
    attempt 1. `node build.mjs --check`: 205 declarations, current. `node tests/run.mjs`: 775
    flight-module assertions, 25 `node:test` checks, 53 headless checks, the rendered study page
    — all green.

- **Gen 41** — two requests: make a model's design pass the physics check on the first try, and
  a load calculator ("if you were to build a bridge … show where all the load would be, and what
  material you could remove, and it would be stronger, if not the same strength").
  - **First try (Gen 41a, `50d6493`).** The premise that models already get it right does not hold
    in the only data there is: `docs/runs/2026-10-06-gemini-flight-x5` had 5 of 6 first attempts
    fail, each on a rule the doctrine stated one way and the checker enforced another. Auditing
    for that class found it again — 3 of the 5 load examples the doctrine showed a model failed
    their own checks (flutter SF 1.20 < 1.5; thread engagement 9 mm where 12 was needed; orifice
    SF 0.91), `orifice_flow` had no rules prose or fluid list, the shear-pin advice could not pass
    (no grade for nylon; a bare `2-56` did not parse), and `bolt_shear` without `plate_t_mm`
    divided by zero and always failed. Fix: one table, `LOAD_CHECKS` (required inputs, defaults,
    sizing rules), from which both the checker (`evalLoad`, now a pure function in the ENG block)
    and the doctrine's load section are generated, so they cannot disagree again; a refusal names
    every missing input at once; a failure states the value that passes, computed by the same
    function. `headless/test/doctrine.test.mjs` (8 checks) holds every doctrine example, every
    sizing rule followed literally, every grade and fluid named, and every "passes with" value to
    the checker. **Not measured:** the first-try rate after the fix. That needs a live model run
    (no key in this session); until then the claim is "the known cause is removed and guarded",
    not "models pass first time".
  - **Load map (`load-map.html`, Gen 41b).** A separate page, linked from Help and (from 1180 px)
    the header. Pick a bridge (deck on top or below), a bracket or a beam, span, depth,
    thickness, load and material: it solves the solid slab with 2D plane-stress finite elements
    and draws the stress with principal directions (blue tension, red compression), then removes
    material by SIMP topology optimization (Andreassen et al. 2011, top88, with its Heaviside
    projection) to the fraction kept, and reports mass, deflection, peak stress, safety factor
    on yield, overall stiffness and stiffness per kg against the solid slab. The shape opens in
    PartForge as a hobby-grade plate (`#c=…&g=hobby`) for the usual checks.
  - **"Stronger with less material" — what the numbers say.** Under a fixed load, no: removing
    material never makes a linear-elastic structure stiffer, and a test holds that. What removal
    buys is stiffness per kilogram — at the medium setting 1.10× (bridge, deck on top), 1.27×
    (deck below), 1.28× (bracket), 1.38× (beam) against a plate thinned to the same mass, which
    scores exactly 1.00×. Under self-weight the answer changes, and the page optimizes for it
    (design-dependent load, Bruyneel & Duysinx 2005): a 40 m × 8 m chromoly bridge carrying 2 MN
    against ~98 MN of its own weight came out 4.4× stiffer overall than the solid slab with 32 %
    of the material, peak stress 8.5 MPa against 14.5; allowed 60 %, it kept 37 % — more added
    more weight than stiffness. Largest single-point deflection still rose (2.2 → 4.0 mm): the
    deck now spans between hangers. The page says all three things.
  - **Validated:** a bar in tension matches F·L/(E·A) to 1e-9; a cantilever at L/H = 10
    converges monotonically to Timoshenko beam theory, within 1 % at 16 elements through the
    depth; compliance never falls as material is removed; symmetric bridges deflect
    symmetrically (one node, not the whole pad, holds horizontally — the first version clamped
    and came out lopsided); self-weight sums to the weight; the exported plate's area is the
    measured shape's; the materials are `FLIGHT_MATERIALS`' own E, density and yield. The plate
    renders in the headless engine at the expected volume.
  - **Limits, stated on the page:** 2D, linear-elastic, one static load case; **no buckling**
    (the slender red struts an optimizer makes are what buckles first), fatigue, joints or code
    load combinations. The coarse setting is a preview (default bridge 1.06× per kg); a coarser
    mesh (16 through the depth) lost members and scored 0.43×, so it is not offered, and any run
    scoring under 1.00× per kg says the shape is worse than a thinned plate. A run that loses its
    connections (a tiny load against self-weight: a 40 m beam under 100 kN kept 8 % and deflected
    198 m) is reported as "no usable shape" and cannot be exported — detected, not fixed.
  - **Tests:** `tests/load-map.test.mjs` (9 checks, ~15 s, in the node:test section) on the
    solver extracted unedited from the page's TOPO block; `tests/harness/load-map.mjs` drives
    Map → Remove → Open in Chromium at 320, 768 and 1280 px (scope notice on the first screen,
    44 px targets, no sideways scroll, the app's links) and runs in `tests/run.mjs` after the
    study page. `node tests/run.mjs`: 775 flight-module assertions, 34 `node:test` checks, 61
    headless checks, both rendered pages — all green.
  - **Featherweight (`featherweight.html`, `crowd/`).** A puzzle on the Load map's solver: eight flat parts, as light as
    they can be while they hold, and a server that pays a timed boost in a partner game for a good answer. What is
    known, what is not, the cheater table and the argument against it are in `crowd/README.md`. Open: no person has
    played it; the pilot rule needs 20 open puzzles and there are 7; the page cannot hand a boost to a game yet; no
    shape has been printed or loaded.

## Open, with numbers

1. **The SPEC part batch re-renders the part.** For containment and joint checks the SPEC
   part modules are compiled again. Under CGAL that was the whole part once more: 24 s on the
   retainer fixture, 8.5 s on the bulkhead's five probes (total 121.7 s across ten cases after
   Gen 26). Since Gen 38 the engine renders with Manifold and the whole gate on those parts takes
   0.4–0.9 s, so the duplicate costs well under a second. It is still there; removing it (reusing
   the viewer's mesh for a single-part file) is no longer worth the design change.
2. **Parker ORD 5700 was never read in this repository.** Every Parker statement in the seal
   data reached it through transcriptions (KasperCalc, manuals.plus) or search summaries; the
   Figure 3-2 point values (extrusion limit vs clearance vs durometer) are `[recall]`. A session
   with egress to parker.com should read §3.1.4 Figure 3-2 and Table 4-2 and close the
   `verify before cutting metal` note in `orings_as568.json`.
3. **`dbBoreMm` reads across "for a".** "a bulkhead for a 98 mm motor mount" yields a 98 mm
   bore. Safe for stock (oversize), not for a seal. The hint says which words it read.
4. **The DXF path reads geometry, not dimensions.** A DXF `DIMENSION` entity is not yet turned
   into a declared tolerance, so nothing imported claims `cited` provenance. The groundwork is
   done and the trap is known: group code 42 (`actualMeasurement`) is **optional** — real `ezdxf`
   R2010 output omits it entirely and writes `1=<>`, meaning "use the default" — so the value has
   to be computed from the definition points (13/23, 14/24) with 42 used only as a cross-check
   when present. A drawing whose text override disagrees with its own geometry must be refused,
   not silently resolved either way.
5. **No path from a photo or a sketch, deliberately.** The published evidence on reading
   dimensions off raster drawings puts a frontier model around F1 0.4 with a ~40 % hallucination
   rate zero-shot; a purpose-built fine-tuned model reaches ~0.62 F1 and still invents roughly one
   callout in four. Those figures reached this project through search summaries, not the papers
   themselves, so treat them as `[likely]`. Either way the design conclusion holds: a vision-read
   number must never carry `tol_src "source"`, and confirmation by a human promotes it one step,
   to `user`, and no further.
6. **Shop groove-bottom tolerance.** Table 4-2 wants B1 +0/−0.05 mm; the endcap fixture
   carries ±0.05. Whether the club's shop holds the former is the real question behind any
   W .139 vs W .210 choice, and nobody has answered it yet.
7. **Five free-tier endpoints' rate-limit numbers are unverified transcriptions.** `groq`,
   `nvidia`, `cohere`, `kilo` and `ovh`'s `note` fields (requests per minute/hour/day) came from
   an October-2026 pasted list, the same root cause the Z.ai note had before Gen 39 corrected it
   against `docs.z.ai` directly. None of the five has been re-checked against its own current
   docs. Doing that needs live egress to each provider's docs/pricing host, which this session's
   network didn't have allowed for all five at once.
8. **`massProperties` gives garbage, not a refusal, on inconsistently wound triangles.** The
   existing watertight/open-edge check catches a mesh with no boundary but doesn't catch a mesh
   where some triangles face one way and others face the other (as opposed to the whole mesh
   being globally reversed, which the sign of the computed volume already catches). The fix is
   believed cheap — extend the existing edge check to also flag a directed-edge mismatch — but
   it hasn't been written or tried against a mesh built to exhibit the bug.

## What the documentation deliberately does not claim

The user manual (README) was written against the source line by line; these were left out
because they could not be verified there, not because they are false: running from a
`file://` URL, browser support and minimum versions, phone and tablet layout, what happens
when localStorage fills, the intent judge's 1–10 rubric beyond the `<6` threshold, the
section-by-section contents of the manufacturing sheet, undo for mesh tools, and which
persistence paths survive a reload beyond the "Welcome back" slot.

## How to pick this up

    node tests/run.mjs                      # 775 flight-module assertions + 34 node:test + 61 headless checks + both rendered pages; ~60 s; must be green before any commit
    cd headless && npm install              # once; then `node build.mjs` after any index.html change the drift guard flags
    cd headless && npm run test:parity      # headless vs browser verdicts + eval answers on their own (~6 s; also in run.mjs)
    node tools/db/embed.mjs                 # after editing data/tables/*.json
    cd tests/harness && npm i playwright && node server.mjs 8765 &   # then the probes above
    cd tests/harness && node engine-study.mjs                          # the study page as rendered (~5 s; also in run.mjs when Playwright is installed)
    cd tests/harness && node load-map.mjs                              # the Load map run end to end in a browser (~20 s; also in run.mjs)

Every commit is pushed to both the working branch and `main`; GitHub Pages serves `main`.
