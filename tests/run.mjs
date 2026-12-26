// tests/run.mjs — run the flight-grade unit tests against the code that actually ships.
// index.html is one file with no build step, so the two testable modules are marked with
// /* ENG-BEGIN */…/* ENG-END */ and /* CMM-BEGIN */…/* CMM-END */ comments. This extracts
// them verbatim into tests/.build/ as ES modules and runs their test files.
//   node tests/run.mjs            (Node 18+; no dependencies)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
function block(name, exportsLine){
  const a = html.indexOf(`/* ${name}-BEGIN */`), b = html.indexOf(`/* ${name}-END */`);
  if(a < 0 || b < 0 || b < a) throw new Error(`${name}-BEGIN/END markers not found in index.html`);
  return html.slice(a, b) + '\n' + exportsLine + '\n';
}
const build = path.join(here, '.build');
fs.mkdirSync(build, { recursive: true });
fs.writeFileSync(path.join(build, 'flight-eng.js'), block('ENG',
  'export { massProperties, jacobiEigen3, isa, hoopStress, flutterVelocity, threadCheck, boltShear, orificeFlow, parseThreadSize, tensileStressArea_mm2, fnFor, chordalDeviation, openscadFragments, FLIGHT_MATERIALS, FLIGHT_PROCESSES, FLUID_PROPERTIES, ISA_LAYERS, ISA_BASE_P, METRIC_COARSE_PITCH, UN_MAJOR_IN, ENGAGEMENT_RULE };'));
fs.writeFileSync(path.join(build, 'flight-cmm.js'), block('CMM',
  'export { buildMeshIndex, rayHits, pointInside, meshOverlap, solidsTouch, measureBore, measureHoles, measureExtent, measureOD, revolveProfile, measureRevolve };'));
// The doctrine is a template literal inside flightSystemPrompt(), not a marked block: the tests
// read it as text so they can check the prompt does not restate a number the tables carry.
{
  const a = html.indexOf('function flightSystemPrompt(){'), open_ = html.indexOf('return `', a) + 8;
  const close = html.indexOf('`;', open_);
  if(a < 0 || close < 0) throw new Error('flightSystemPrompt() not found in index.html');
  fs.writeFileSync(path.join(build, 'flight-doctrine.js'), 'export const FLIGHT_SYSTEM_DOCTRINE = ' + JSON.stringify(html.slice(open_, close)) + ';\n');
}
fs.writeFileSync(path.join(build, 'flight-dxf.js'), block('DXF',
  'export { dxfParse, dxfProfile, dxfToScad, dxfArcPoints, dxfArea, dxfDecimate, dxfChain, dxfSegCross, dxfSelfIntersects, dxfExtents, DXF_UNITS };'));
fs.writeFileSync(path.join(build, 'flight-db.js'), block('DB',
  'export { FLIGHT_DB_DATA, dbAirframeRows, dbMotorRows, dbMotorPerfRows, dbAirframes, dbMotors, dbMotorPerf, dbFit, dbMaterialThermal, dbFitThermal, dbDesignFactors, dbPickORing, dbPickDrill, dbPickStock, dbBoreMm, dbHints, dbSummary, dbRows, dbCredits };'));
fs.writeFileSync(path.join(build, 'flight-decl.js'), block('DECL',
  'export { parseFlight, provenanceSummary, partTier, tierEvidence, flightCounts, flightLint, flightContradictions, TOL_SRC, FLIGHT_HAZARD, FLIGHT_AXIS, FLIGHT_CAP };'));
let failed = 0;
for(const t of ['flight-eng.test.mjs', 'flight-cmm.test.mjs', 'flight-decl.test.mjs', 'flight-dxf.test.mjs', 'flight-db.test.mjs', 'flight-db-embed.test.mjs']){
  console.log(`\n===== ${t} =====`);
  const r = spawnSync(process.execPath, [path.join(here, t)], { stdio: 'inherit' });
  if(r.status !== 0) failed++;
}
// Files written against node:test (the local proxy, the provider error text, the Cloudflare
// Worker) are picked up by name pattern rather than listed, so a new one cannot be left out the
// way the first two were: they shipped passing under `node --test` and were never run by this
// file, which is the one every doc tells you to run.
{
  const nodeTests = fs.readdirSync(here).filter(f => f.endsWith('.test.mjs') && !f.startsWith('flight-')).sort();
  console.log(`\n===== node --test: ${nodeTests.join(', ')} =====`);
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...nodeTests.map(f => path.join(here, f))], { stdio: 'inherit' });
  if(r.status !== 0) failed++;
}
// The headless package (the CLI and the MCP server run the app's checks through it) carries its
// own dependencies — the engine and a parser — so it runs only once they are installed. Its suite
// includes the drift guard (core.gen.mjs must be exactly what index.html builds today), and, since
// the engine renders with Manifold, the parity check (headless verdicts equal the browser's on all
// ten reference parts) and the eval answers: about 6 s together, where CGAL took about 4 minutes.
{
  const hl = path.join(here, '..', 'headless');
  if(fs.existsSync(path.join(hl, 'node_modules', 'openscad-wasm'))){
    console.log('\n===== headless: drift guard, envelope, refusals, joints, MCP over HTTP, provider check, parity with the browser, eval answers =====');
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...['api', 'http', 'http-trust-proxy', 'llm', 'doctrine', 'parity', 'eval-truth'].map(t => path.join(hl, 'test', t + '.test.mjs'))], { stdio: 'inherit', cwd: hl });
    if(r.status !== 0) failed++;
  } else console.log('\n===== headless: SKIPPED — run `npm install` in headless/ to test it (and to check core.gen.mjs has not drifted from index.html) =====');
}
// The Engine Design Study page as a browser renders it (tests/harness/engine-study.mjs, about 5 s):
// what the source checks above cannot see — a number a script inserts, a hiding rule that names no
// element, a dashed line with no class, a tap target, an anchor under the sticky header. It needs
// Playwright, found in tests/harness/node_modules, on NODE_PATH, or installed globally, and a
// Chromium; without either it is skipped with the way to enable it, as the headless package is.
{
  const harness = path.join(here, 'harness');
  const inPaths = dirs => dirs.find(d => d && fs.existsSync(path.join(d, 'playwright', 'package.json')));
  const local = [path.join(harness, 'node_modules'), ...String(process.env.NODE_PATH || '').split(path.delimiter)];
  let found = inPaths(local);
  if(!found){
    const g = spawnSync('npm', ['root', '-g'], { encoding: 'utf8', shell: process.platform === 'win32' });
    if(g.status === 0) found = inPaths([g.stdout.trim()]);
  }
  // The Load map page too (tests/harness/load-map.mjs, about 20 s): Map → Remove → Open, run in
  // a browser at phone, tablet and desktop widths, and the app's links to it. And the Featherweight page
  // (tests/harness/featherweight.mjs, about 10 s).
  if(found) for(const [script, what] of [['engine-study.mjs', 'the Engine Design Study page'], ['load-map.mjs', 'the Load map page, run end to end'], ['featherweight.mjs', 'the Featherweight page, played with and without a puzzle server']]){
    console.log(`\n===== rendered: ${what} in Chromium at 320–1280 px =====`);
    const r = spawnSync(process.execPath, [path.join(harness, script)], { stdio: 'inherit', cwd: harness,
      env: { ...process.env, NODE_PATH: [found, process.env.NODE_PATH].filter(Boolean).join(path.delimiter) } });
    if(r.status === 3) console.log('===== rendered: SKIPPED — no Chromium could be launched (see above) =====');
    else if(r.status !== 0) failed++;
  } else console.log('\n===== rendered: SKIPPED — `npm install playwright` in tests/harness/ (or globally) to check the Engine Design Study page as a browser shows it =====');
}
console.log(failed ? `\n${failed} suite(s) FAILED` : '\nall suites passed');
process.exit(failed ? 1 : 0);
