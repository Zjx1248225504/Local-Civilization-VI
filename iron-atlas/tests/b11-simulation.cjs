// B11 automated simulation audit: full headless campaigns from generated world to settlement
// under at least two different world configurations, fixed-seed replay determinism, mid-game
// save -> parse/load -> continue equivalence, AI/event/victory activity and state validation.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const files = [
  'src/core/namespace.js', 'data/presets.js', 'data/names.js', 'data/rules.js', 'data/world-fixture.js',
  'src/core/rng.js', 'src/sim/worldgen.js', 'src/sim/terrain.js', 'src/sim/politics.js', 'src/sim/resources.js', 'src/sim/research.js',
  'src/sim/construction.js', 'src/sim/production.js', 'src/sim/recruitment.js', 'src/sim/operations.js',
  'src/sim/combat.js', 'src/sim/supply.js', 'src/sim/events.js', 'src/sim/ai.js', 'src/sim/victory.js',
  'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/core/save.js'
];
const context = { window: {} };
vm.createContext(context);
for (const rel of files) vm.runInContext(read(rel), context, { filename: rel });
const IA = context.window.IronAtlas;
const wg = IA.sim.worldgen;
const stateApi = IA.sim.state;
const tickApi = IA.sim.tick;
const eventsApi = IA.sim.events;
const saveApi = IA.core.save;
const samplePanels = IA.data.fixture.panels;

function pickFaction(preview) {
  const pref = preview.factions.find(f => f.ideologyId === 'parliament') || preview.factions[0];
  return pref.id;
}
function createCampaign(config) {
  const preview = wg.generate(config);
  const active = wg.composeActiveWorld(preview, pickFaction(preview), samplePanels);
  const S = stateApi.create(active);
  S.ai.includePlayer = true; // headless simulation: AI policy drives the player country through the same command layer
  return { preview, active, S };
}
function stepDay(S) {
  const evs = [];
  for (const e of tickApi.tick(S, 24)) evs.push(e);
  if (S.status === 'playing' && S.events.pending.some(p => p.countryId === S.playerId)) {
    for (const e of eventsApi.autoChoose(S, S.playerId)) evs.push(e);
  }
  return evs;
}
function runToEnd(S, maxDays) {
  const events = [];
  let days = 0;
  while (S.status === 'playing' && days < maxDays) {
    events.push(...stepDay(S));
    days++;
    assert.equal(stateApi.validate(S).ok, true, 'state valid at day ' + days + ': ' + JSON.stringify(stateApi.validate(S).errors.slice(0, 3)));
  }
  return { days: days, events: events };
}

// ── 1. Full campaign: small world (72 provinces / 5 factions / continent) ──
const smallConfig = { seed: 'HL-B11-SMALL', size: 'small', factions: 5, landform: 'continent', resource: 'standard', difficulty: 'balanced' };
let smallResult = null;
{
  const { S, active } = createCampaign(smallConfig);
  const before = JSON.stringify(S);
  const t0 = Date.now();
  const run = runToEnd(S, 400);
  const ms = Date.now() - t0;
  assert.equal(S.status, 'finished', 'small campaign finishes');
  assert.ok(S.result, 'small campaign result present');
  assert.ok(['victory', 'defeat', 'draw'].includes(S.result.outcome));
  assert.ok(['capitulated', 'conquest', 'vp_hegemony', 'deadline_score'].includes(S.result.route), 'route ' + S.result.route);
  assert.equal(S.result.day, requireDay(S));
  assert.ok(S.result.scores.length === S.countries.length);
  assert.ok(S.result.worldConfig.seed === smallConfig.seed);
  assert.ok(S.result.stats && typeof S.result.stats.provincesCaptured === 'number');
  assert.ok(S.events.triggered.length >= 6, 'events triggered during campaign');
  assert.ok(S.events.history.length >= 6, 'events resolved during campaign');
  assert.ok(S.ai.actions.length > 0, 'AI actions logged in campaign');
  assert.ok(S.log.length > 0, 'campaign log present');
  assert.ok(JSON.stringify(S) !== before, 'campaign progressed');
  smallResult = { result: S.result, days: run.days, ms: ms, stats: S.result.stats, route: S.result.route, outcome: S.result.outcome, events: S.events.history.length, aiActions: S.ai.actions.length };
  console.log('CAMPAIGN small:', JSON.stringify({ outcome: S.result.outcome, route: S.result.route, day: S.result.day, days: run.days, ms: ms, battles: S.result.stats.battlesStarted, captured: S.result.stats.provincesCaptured, capitulated: S.result.stats.countriesCapitulated, events: S.events.history.length }));
  // finished state cannot progress further
  const clockAtEnd = S.clock;
  assert.equal(tickApi.tick(S, 24).length, 0, 'finished campaign rejects further ticks');
  assert.equal(S.clock, clockAtEnd);
  // export/parse finished state valid
  const parsed = saveApi.parse(saveApi.exportText(S, active));
  assert.equal(parsed.ok, true, 'finished campaign save parses: ' + (parsed.reason || ''));
  assert.equal(parsed.sim.status, 'finished');
  assert.equal(parsed.sim.result.outcome, S.result.outcome);
  assert.equal(stateApi.validate(parsed.sim).ok, true);
}
function requireDay(S) { return Math.floor(S.clock / 24) + 1; }

// ── 2. Full campaign: standard world (144 provinces / 8 factions / continent, large-ish) ──
{
  const stdConfig = { seed: 'HL-B11-STD', size: 'standard', factions: 8, landform: 'continent', resource: 'rich', difficulty: 'balanced' };
  const { S } = createCampaign(stdConfig);
  const t0 = Date.now();
  const run = runToEnd(S, 400);
  const ms = Date.now() - t0;
  assert.equal(S.status, 'finished', 'standard campaign finishes');
  assert.ok(S.result && S.result.scores.length === S.countries.length);
  assert.ok(S.result.worldConfig.size === 'standard');
  assert.ok(S.ai.actions.length > 0);
  assert.ok(S.events.triggered.length >= 6);
  assert.equal(stateApi.validate(S).ok, true);
  console.log('CAMPAIGN standard:', JSON.stringify({ outcome: S.result.outcome, route: S.result.route, day: S.result.day, days: run.days, ms: ms, battles: S.result.stats.battlesStarted, captured: S.result.stats.provincesCaptured, capitulated: S.result.stats.countriesCapitulated, events: S.events.history.length }));
  assert.ok(run.days >= 1 && run.days <= 400);
}

// ── 3. Fixed-seed replay determinism (two identical runs) ─────
{
  const cfg = { seed: 'HL-B11-REPLAY', size: 'small', factions: 5, landform: 'continent', resource: 'standard', difficulty: 'balanced' };
  const A = createCampaign(cfg), B = createCampaign(cfg);
  assert.equal(JSON.stringify(A.S), JSON.stringify(B.S), 'same seed creates identical initial state');
  const evA = [], evB = [];
  for (let d = 0; d < 45 && A.S.status === 'playing' && B.S.status === 'playing'; d++) {
    evA.push(...stepDay(A.S));
    evB.push(...stepDay(B.S));
  }
  assert.equal(JSON.stringify(evA), JSON.stringify(evB), 'fixed-seed replay produces identical events');
  assert.equal(JSON.stringify(A.S), JSON.stringify(B.S), 'fixed-seed replay produces identical state');
  assert.equal(stateApi.validate(A.S).ok, true);
}

// ── 4. Mid-game save -> load -> continue equivalence ───────────
{
  const cfg = { seed: 'HL-B11-SAVE', size: 'small', factions: 5, landform: 'islands', resource: 'standard', difficulty: 'balanced' };
  const { S, active } = createCampaign(cfg);
  for (let d = 0; d < 22 && S.status === 'playing'; d++) stepDay(S);
  assert.equal(S.status, 'playing', 'checkpoint campaign still playing');
  const text = saveApi.exportText(S, active);
  const parsed = saveApi.parse(text);
  assert.equal(parsed.ok, true, 'mid-game save parses');
  assert.equal(stateApi.validate(parsed.sim).ok, true);
  // continue original vs loaded copy for several days (AI includePlayer flag preserved)
  const original = stateApi.clone(S);
  const loaded = parsed.sim;
  loaded.ai.includePlayer = true;
  const evO = [], evL = [];
  for (let d = 0; d < 8 && original.status === 'playing' && loaded.status === 'playing'; d++) {
    evO.push(...stepDay(original));
    evL.push(...stepDay(loaded));
  }
  assert.equal(JSON.stringify(evO), JSON.stringify(evL), 'loaded campaign continues identically');
  assert.equal(JSON.stringify(original), JSON.stringify(loaded), 'loaded campaign state identical after continuing');
  // no regeneration: loaded active world identical to saved active world
  assert.equal(JSON.stringify(parsed.activeWorld), JSON.stringify(active));
  assert.equal(stateApi.validate(loaded).ok, true);
}

console.log('PASS: B11 headless full campaigns (small 72/5 and standard 144/8 to settlement), fixed-seed replay determinism, mid-game save->load->continue equivalence, state validation; small run ' + smallResult.ms + 'ms/' + smallResult.days + 'd route=' + smallResult.route + '/' + smallResult.outcome);
