// B3 automated audit: 34-tech tree, research slots/progress/completion effects, 6 construction types,
// civilian-factory build queue order/pause/move/cancel refunds, 4 resources & richness, rollback safety.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('index.html');

const files = [
  'src/core/namespace.js', 'data/presets.js', 'data/names.js', 'data/rules.js', 'data/world-fixture.js',
  'src/core/rng.js', 'src/sim/worldgen.js', 'src/sim/terrain.js', 'src/sim/politics.js', 'src/sim/resources.js', 'src/sim/research.js',
  'src/sim/construction.js', 'src/sim/production.js', 'src/sim/recruitment.js', 'src/sim/operations.js', 'src/sim/combat.js', 'src/sim/supply.js', 'src/sim/events.js', 'src/sim/ai.js', 'src/sim/victory.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js'
];
const context = { window: {} };
vm.createContext(context);
for (const rel of files) vm.runInContext(read(rel), context, { filename: rel });
const IA = context.window.IronAtlas;
const rules = IA.data.rules;
const wg = IA.sim.worldgen;
const politics = IA.sim.politics;
const resources = IA.sim.resources;
const research = IA.sim.research;
const construction = IA.sim.construction;
const stateApi = IA.sim.state;
const tickApi = IA.sim.tick;
const commands = IA.sim.commands;
const samplePanels = IA.data.fixture.panels;

const clone = S => stateApi.clone(S);
const json = S => JSON.stringify(S);
const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`);
const round2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
function tickDayEvents(S) {
  const h = (24 - (S.clock % 24)) % 24 || 24;
  return tickApi.tick(S, h);
}
function advanceDays(S, n) {
  const ev = [];
  for (let i = 0; i < n; i++) ev.push(...tickDayEvents(S));
  return ev;
}
function failUnchanged(S, cmd, expectedCodes) {
  const before = json(S);
  const res = commands.dispatch(S, cmd);
  assert.equal(res.ok, false, 'expected failure for ' + JSON.stringify(cmd));
  const codes = Array.isArray(expectedCodes) ? expectedCodes : [expectedCodes];
  assert.ok(codes.includes(res.code), `expected ${codes.join('/')} got ${res.code} ${JSON.stringify(res.params)}`);
  assert.equal(json(S), before, 'failed command must not mutate S');
  return res;
}
function reachable(start, allowed, adjacencyOf) {
  const seen = new Set([start]); const stack = [start];
  while (stack.length) {
    const cur = stack.pop();
    for (const nb of adjacencyOf(cur) || []) if (allowed.has(nb) && !seen.has(nb)) { seen.add(nb); stack.push(nb); }
  }
  return seen;
}

// ── 1. Data tables ─────────────────────────────────────────────
assert.ok(Object.isFrozen(rules) && Object.isFrozen(rules.research) && Object.isFrozen(rules.research.techs[0]), 'rules deep frozen');
assert.equal(rules.research.techs.length, 34, '34 techs');
const expectedCounts = { infantry: 7, artillery: 6, armor: 7, industry: 8, doctrine: 6 };
for (const cat of rules.research.categories) {
  assert.equal(research.techsByCategory(cat).length, expectedCounts[cat], cat + ' tech count');
  assert.ok(research.categoryLabel(cat).length > 0);
}
assert.equal(new Set(rules.research.techs.map(t => t.id)).size, 34, 'unique tech ids');
assert.equal(rules.research.initialSlots, 2); assert.equal(rules.research.maxSlots, 4);
assert.equal(rules.research.basePointsPerDay, 10);
const techById = new Map(rules.research.techs.map(t => [t.id, t]));
for (const t of rules.research.techs) {
  assert.ok(expectedCounts[t.category] !== undefined, t.id + ' category');
  assert.ok(t.cost > 0 && t.name && t.desc, t.id + ' fields');
  for (const pr of t.prereq) assert.ok(techById.has(pr), t.id + ' prereq exists');
  assert.ok(Array.isArray(t.unlocks) && t.unlocks.length >= 1, t.id + ' unlocks');
  assert.ok(t.effects && typeof t.effects === 'object', t.id + ' effects');
}
// prerequisite graph is acyclic (topological sort)
{
  const indeg = new Map(rules.research.techs.map(t => [t.id, 0]));
  const next = new Map(rules.research.techs.map(t => [t.id, []]));
  for (const t of rules.research.techs) for (const pr of t.prereq) { indeg.set(t.id, indeg.get(t.id) + 1); next.get(pr).push(t.id); }
  const q = [...indeg].filter(([, d]) => d === 0).map(([id]) => id);
  let n = 0;
  while (q.length) { const id = q.pop(); n++; for (const nx of next.get(id)) { indeg.set(nx, indeg.get(nx) - 1); if (indeg.get(nx) === 0) q.push(nx); } }
  assert.equal(n, 34, 'tech prereq graph acyclic');
}
assert.deepEqual(Array.from(rules.construction.buildingOrder), ['civilianFactory', 'militaryFactory', 'infrastructure', 'railway', 'fort', 'supplyHub']);
assert.equal(Object.keys(rules.construction.buildings).length, 6);
assert.equal(rules.construction.buildings.civilianFactory.scope, 'region');
assert.equal(rules.construction.buildings.militaryFactory.scope, 'region');
assert.equal(rules.construction.buildings.infrastructure.scope, 'region');
assert.equal(rules.construction.buildings.railway.scope, 'province');
assert.equal(rules.construction.buildings.fort.scope, 'province');
assert.equal(rules.construction.buildings.supplyHub.scope, 'province');
assert.equal(rules.construction.buildings.fort.costs.length, rules.construction.maxFort);
assert.equal(rules.construction.buildings.infrastructure.costs.length, rules.construction.maxInfrastructure);
assert.deepEqual(Array.from(rules.resources.ids), ['steel', 'fuel', 'rubber', 'rare']);
assert.equal(rules.resources.richnessMultiplier.lean, 0.5);
assert.equal(rules.resources.richnessMultiplier.standard, 1);
assert.equal(rules.resources.richnessMultiplier.rich, 2);
assert.ok(rules.resources.maxStock === 2000);

// ── 2. Preview/state fixtures ──────────────────────────────────
let preview = null;
for (const seed of ['HL-B3-TEST', 'HL-B3-ALT', 'HL-B3-ALT2']) {
  const p = wg.generate({ size: 'standard', factions: 10, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed });
  if (new Set(p.factions.map(f => f.ideologyId)).size === 4) { preview = p; break; }
}
if (!preview) preview = wg.generate({ size: 'standard', factions: 10, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed: 'HL-B3-TEST' });
assert.equal(new Set(preview.factions.map(f => f.ideologyId)).size, 4, 'preview covers 4 ideologies');

function makeStateFor(ideo, world) {
  const p = world || preview;
  const f = p.factions.find(x => x.ideologyId === ideo) || p.factions[0];
  const active = wg.composeActiveWorld(p, f.id, samplePanels);
  return { S: stateApi.create(active), active, faction: f };
}
const P0 = makeStateFor('parliament');
const S0 = P0.S;
const pid = S0.playerId;
assert.equal(S0.countries[0].ideologyId, 'parliament');

// ── 3. State/map/region invariants ─────────────────────────────
{
  const v = stateApi.validate(S0); assert.equal(v.ok, true, v.errors.join(','));
  assert.equal(S0.provinces.length, 144);
  assert.equal(S0.provinces.length, P0.active.provinces.length);
  assert.ok(S0.regions.length > 0);
  // every province has valid region of its owner; adjacency symmetric
  const provById = new Map(S0.provinces.map(p => [p.id, p]));
  const activeById = new Map(P0.active.provinces.map(p => [p.id, p]));
  for (const p of S0.provinces) {
    assert.ok(p.regionId && S0.regions.some(r => r.id === p.regionId && r.owner === p.owner), 'province region owner ' + p.id);
    assert.equal(p.rail, false, 'B3 starts with no built railways');
    const ap = activeById.get(p.id);
    assert.equal(p.fort, Math.max(0, Math.min(rules.construction.maxFort, Math.round(Number(ap.fort) || 0))), 'fort initial copied from generated world');
    assert.equal(p.hub, !!(ap.capital || ap.hub), 'hub initial matches generated capital/hub');
    for (const nb of p.adjacent) assert.ok(provById.has(nb) && provById.get(nb).adjacent.includes(p.id), 'adjacency symmetric');
  }
  // every region contains contiguous provinces of one owner and initial factories
  for (const r of S0.regions) {
    assert.ok(r.provinceIds.length >= 1 && r.provinceIds.length <= rules.construction.regionSize);
    const set = new Set(r.provinceIds);
    assert.equal(reachable(r.provinceIds[0], set, id => provById.get(id).adjacent).size, set.size, 'region contiguous ' + r.id);
    const hasCapital = r.provinceIds.some(id => provById.get(id).capital);
    assert.equal(r.civilianFactories, hasCapital ? 2 : 1, 'initial civ factories ' + r.id);
    assert.equal(r.militaryFactories, hasCapital ? 1 : 0, 'initial mil factories ' + r.id);
    assert.ok(r.civilianFactories + r.militaryFactories <= r.factorySlots);
    assert.equal(r.infrastructure, 0);
  }
  const countryIds = new Set(S0.countries.map(c => c.id));
  for (const c of S0.countries) {
    assert.ok(Number.isInteger(c.research.slots) && c.research.slots === 2);
    assert.equal(c.research.active.length, 0); assert.equal(c.research.completed.length, 0);
    assert.equal(c.construction.queue.length, 0); assert.equal(c.construction.credit, 0); assert.equal(c.construction.nextId, 1);
    assert.ok(S0.regions.some(r => r.owner === c.id), 'country has at least one region');
    for (const k of rules.resources.ids) assert.ok(c.resources[k] >= 0 && c.resources[k] <= rules.resources.maxStock);
  }
  assert.equal(S0.stats.techsStarted, 0); assert.equal(S0.stats.techsCompleted, 0);
  assert.equal(S0.stats.buildingsCompleted, 0); assert.equal(S0.stats.projectsCanceled, 0);
  // deterministic
  const S0b = stateApi.create(wg.composeActiveWorld(preview, P0.faction.id, samplePanels));
  assert.equal(json(S0), json(S0b), 'B3 state creation deterministic');
  // validation rejects broken B3 fields
  const badSlots = clone(S0); badSlots.countries[0].research.slots = 9; assert.equal(stateApi.validate(badSlots).ok, false);
  const badQueue = clone(S0); badQueue.countries[0].construction.queue.push({ id: 'x', type: 'castle', target: 'r1', cost: 10, applied: 0, paused: false });
  assert.equal(stateApi.validate(badQueue).ok, false);
  const badRegion = clone(S0); badRegion.regions[0].civilianFactories = 99; assert.equal(stateApi.validate(badRegion).ok, false);
  const badProv = clone(S0); badProv.provinces[0].resource = 'gold'; assert.equal(stateApi.validate(badProv).ok, false);
  const badStock = clone(S0); badStock.countries[0].resources.steel = rules.resources.maxStock + 10; assert.equal(stateApi.validate(badStock).ok, false);
}

// ── 4. Strategic resources & richness ──────────────────────────
{
  const S = clone(S0);
  const income = resources.incomeFor(S, pid);
  const counts = {};
  for (const id of rules.resources.ids) counts[id] = S.provinces.filter(p => p.owner === pid && p.controller === pid && p.resource === id).length;
  const mult = rules.resources.richnessMultiplier.standard;
  const st = resources.status(S, pid);
  assert.equal(st.richnessKey, 'standard'); assert.equal(st.richnessLabel, '标准'); assert.equal(st.multiplier, 1);
  for (const id of rules.resources.ids) {
    assert.equal(income[id], Math.floor(counts[id] * rules.resources.baseYieldPerProvince * mult + 1e-9), id + ' income standard');
    assert.equal(st.income[id], income[id]); assert.equal(st.stock[id], S.countries[0].resources[id]);
  }
  // richness coefficients (clone with modified worldConfig resource as unit precondition)
  for (const [key, factor] of Object.entries(rules.resources.richnessMultiplier)) {
    const c = clone(S); c.worldConfig.resource = key;
    const inc = resources.incomeFor(c, pid);
    const s2 = resources.status(c, pid);
    assert.equal(s2.multiplier, factor);
    for (const id of rules.resources.ids) assert.equal(inc[id], Math.floor(counts[id] * rules.resources.baseYieldPerProvince * factor + 1e-9), key + ' ' + id);
  }
  // daily settlement adds income to stock for all countries, does not go negative
  const before = clone(S);
  const incBefore = resources.incomeFor(S, pid);
  advanceDays(S, 1);
  for (const c of S.countries) {
    const cBefore = before.countries.find(x => x.id === c.id);
    const cIncome = resources.incomeFor(before, c.id);
    for (const id of rules.resources.ids) {
      const expected = Math.min(rules.resources.maxStock, cBefore.resources[id] + cIncome[id]);
      assert.equal(c.resources[id], expected, 'resource stock after day ' + c.id + '/' + id);
      assert.ok(c.resources[id] >= 0 && c.resources[id] <= rules.resources.maxStock);
    }
  }
  assert.equal(S.countries[0].resources.steel, Math.min(rules.resources.maxStock, before.countries[0].resources.steel + incBefore.steel));
  // stock cap (precondition: set stock near cap) and zero stock does not go negative
  const capS = clone(S0);
  const someId = rules.resources.ids.find(id => (resources.incomeFor(capS, pid)[id] || 0) > 0);
  assert.ok(someId, 'player has at least one resource income');
  capS.countries[0].resources[someId] = rules.resources.maxStock - 1;
  const capInc = resources.incomeFor(capS, pid)[someId];
  tickDayEvents(capS);
  assert.equal(capS.countries[0].resources[someId], rules.resources.maxStock, 'resource clamps at maxStock');
  assert.ok(capInc > 0);
  // shortage / depletion flags (precondition: rubber stock 0)
  const lowS = clone(S0);
  lowS.countries[0].resources.rubber = 0;
  const lowSt = resources.status(lowS, pid);
  assert.equal(lowSt.stock.rubber, 0);
  assert.ok(lowSt.shortage.includes('rubber'), 'rubber below threshold is flagged shortage');
  assert.ok(lowSt.depleted.includes('rubber'));
  assert.equal(lowSt.lowStock.rubber, true);
  resources.settleDaily(lowS);
  assert.ok(lowS.countries[0].resources.rubber >= 0, 'resource never negative');
  assert.equal(resources.status(lowS, 'missing'), null);
}

// ── 5. Research rules ──────────────────────────────────────────
{
  const S = clone(S0);
  const rate0 = research.researchRate(S.countries[0]);
  assert.equal(rate0, 10, 'parliament base research rate 10/day');
  // available at start: exactly tier-0 techs (6)
  const avail0 = research.availableTechs(S, pid);
  assert.equal(avail0.length, 6, 'six tier-0 techs available at start');
  for (const x of avail0) { assert.equal(x.tech.prereq.length, 0); assert.equal(x.status.available, true); }
  const stPrereq = research.status(S, pid, 'inf_support_1');
  assert.equal(stPrereq.available, false); assert.equal(stPrereq.code, 'prereq');
  assert.ok(stPrereq.reason.includes('步兵装备改良 I'));
  assert.deepEqual(Array.from(stPrereq.missing), ['inf_eq_1']);
  assert.equal(research.status(S, pid, 'inf_eq_1').available, true);
  assert.equal(research.status(S, pid, 'nope').code, 'research.unknown');
  assert.equal(research.status(S, 'nobody', 'inf_eq_1').code, 'country');

  // start two, reject third, duplicate, unknown and roll back
  let r = commands.dispatch(S, { type: 'research.start', countryId: pid, techId: 'ind_lab_1' });
  assert.equal(r.ok, true); assert.equal(r.events[0].type, 'research.started'); assert.equal(r.events[0].rate, 10);
  assert.equal(r.events[0].slotsUsed, 1); assert.equal(r.events[0].slots, 2);
  r = commands.dispatch(S, { type: 'research.start', countryId: pid, techId: 'ind_construction_1' });
  assert.equal(r.ok, true); assert.equal(S.countries[0].research.active.length, 2); assert.equal(S.stats.techsStarted, 2);
  assert.equal(research.status(S, pid, 'ind_lab_1').code, 'active');
  failUnchanged(S, { type: 'research.start', countryId: pid, techId: 'ind_lab_1' }, 'active');
  const full = failUnchanged(S, { type: 'research.start', countryId: pid, techId: 'inf_eq_1' }, 'slots_full');
  assert.equal(full.params.slots, 2); assert.equal(full.params.active, 2);
  failUnchanged(S, { type: 'research.start', countryId: pid, techId: 'nope' }, 'research.unknown');
  failUnchanged(S, { type: 'research.start', countryId: 'nobody', techId: 'inf_eq_1' }, 'country');
  failUnchanged(S, { type: 'research.start', countryId: pid, techId: 'inf_support_1' }, 'prereq');
  // progress after 1 day, then cancel loses progress
  const evDay1 = tickDayEvents(S);
  assert.equal(evDay1.filter(e => e.type === 'research.completed').length, 0);
  const lab = S.countries[0].research.active.find(a => a.techId === 'ind_lab_1');
  approx(lab.progress, 10, 1e-9);
  assert.equal(research.status(S, pid, 'ind_lab_1').progress, 10);
  r = commands.dispatch(S, { type: 'research.cancel', countryId: pid, techId: 'ind_lab_1' });
  assert.equal(r.ok, true); assert.equal(r.events[0].type, 'research.canceled'); assert.equal(r.events[0].progressLost, 10);
  assert.equal(S.countries[0].research.active.length, 1);
  failUnchanged(S, { type: 'research.cancel', countryId: pid, techId: 'ind_lab_1' }, 'research.not_active');
  assert.equal(stateApi.validate(S).ok, true);
}

// 5b. Natural research path: slots 2 -> 3 -> 4, speed bonus, duplicate guard
{
  const S = clone(S0);
  const csmBefore = politics.getModifiers(S.countries[0]).constructionSpeedMult;
  let r = commands.dispatch(S, { type: 'research.start', countryId: pid, techId: 'ind_lab_1' }); assert.equal(r.ok, true);
  r = commands.dispatch(S, { type: 'research.start', countryId: pid, techId: 'ind_construction_1' }); assert.equal(r.ok, true);
  let ev = tickDayEvents(S); // day 1
  assert.equal(ev.filter(e => e.type === 'research.completed').length, 0);
  ev = tickDayEvents(S); // day 2: lab completes (20 >= 18)
  let done = ev.filter(e => e.type === 'research.completed' && e.countryId === pid);
  assert.equal(done.length, 1); assert.equal(done[0].techId, 'ind_lab_1'); assert.equal(done[0].slotsBefore, 2); assert.equal(done[0].slotsAfter, 3);
  assert.equal(S.countries[0].research.slots, 3);
  assert.deepEqual(Array.from(S.countries[0].research.completed), ['ind_lab_1']);
  assert.equal(research.status(S, pid, 'ind_lab_1').code, 'completed');
  assert.ok(S.log.some(l => l.type === 'research.completed' && l.techId === 'ind_lab_1'));
  assert.equal(S.stats.techsCompleted, 1);
  assert.equal(research.status(S, pid, 'ind_construction_1').code, 'active');
  assert.equal(research.availableTechs(S, pid).some(x => x.tech.id === 'ind_lab_1'), false);
  ev = tickDayEvents(S); // day 3: construction completes (30 >= 26)
  done = ev.filter(e => e.type === 'research.completed' && e.countryId === pid);
  assert.equal(done.length, 1); assert.equal(done[0].techId, 'ind_construction_1');
  assert.deepEqual(Array.from(S.countries[0].research.completed), ['ind_lab_1', 'ind_construction_1']);
  assert.equal(S.stats.techsCompleted, 2);
  approx(politics.getModifiers(S.countries[0]).constructionSpeedMult, csmBefore + 0.05, 1e-9);
  // pool uses completed tech construction modifier
  const pool = construction.dailyPool(S, pid);
  approx(pool.pool, round2(pool.civilianFactories * rules.construction.pointsPerCivilianFactory * (1 + pool.constructionSpeedMult)), 1e-9);
  assert.ok(pool.constructionSpeedMult >= csmBefore + 0.05 - 1e-9);
  // no duplicate completion later
  ev = tickDayEvents(S);
  assert.equal(ev.filter(e => e.type === 'research.completed' && e.countryId === pid).length, 0);
  assert.equal(S.stats.techsCompleted, 2);
  // industrial lab II -> slot 4 + research speed +5%
  const rateBefore = research.researchRate(S.countries[0]);
  r = commands.dispatch(S, { type: 'research.start', countryId: pid, techId: 'ind_lab_2' });
  assert.equal(r.ok, true, JSON.stringify(r));
  ev = advanceDays(S, 6); // 52 / 10 = 6 days
  done = ev.filter(e => e.type === 'research.completed' && e.countryId === pid && e.techId === 'ind_lab_2');
  assert.equal(done.length, 1, 'ind_lab_2 completes once');
  assert.equal(done[0].slotsBefore, 3); assert.equal(done[0].slotsAfter, 4);
  assert.equal(S.countries[0].research.slots, 4);
  approx(research.researchRate(S.countries[0]), rateBefore * 1.05, 0.01);
  assert.ok(research.researchRate(S.countries[0]) > rateBefore);
  // fill 4 slots, 5th (prereq met) rejected slots_full
  for (const tid of ['inf_eq_1', 'art_1', 'arm_light_1', 'doc_planning']) {
    assert.equal(commands.dispatch(S, { type: 'research.start', countryId: pid, techId: tid }).ok, true, tid);
  }
  assert.equal(S.countries[0].research.active.length, 4);
  failUnchanged(S, { type: 'research.start', countryId: pid, techId: 'ind_resources' }, 'slots_full');
  assert.equal(stateApi.validate(S).ok, true);
}

// 5c. Concurrent completion order = research slot order; each event once
{
  const S = clone(S0);
  assert.equal(commands.dispatch(S, { type: 'research.start', countryId: pid, techId: 'arm_light_1' }).ok, true);
  assert.equal(commands.dispatch(S, { type: 'research.start', countryId: pid, techId: 'ind_construction_1' }).ok, true);
  const ev = advanceDays(S, 3); // both cost 26 -> complete on day 3
  const done = ev.filter(e => e.type === 'research.completed' && e.countryId === pid);
  assert.equal(done.length, 2);
  assert.deepEqual(done.map(e => e.techId), ['arm_light_1', 'ind_construction_1'], 'completion follows active slot order');
  assert.deepEqual(Array.from(S.countries[0].research.completed), ['arm_light_1', 'ind_construction_1']);
  advanceDays(S, 2);
  assert.equal(S.countries[0].research.completed.length, 2);
}

// 5d. Reform ideology research speed modifier
{
  const R = makeStateFor('reform');
  if (R.S.countries[0].ideologyId === 'reform') {
    approx(research.researchRate(R.S.countries[0]), 10.5, 1e-9);
    assert.equal(commands.dispatch(R.S, { type: 'research.start', countryId: R.S.playerId, techId: 'inf_eq_1' }).ok, true);
    tickDayEvents(R.S);
    approx(R.S.countries[0].research.active[0].progress, 10.5, 1e-9);
  } else {
    assert.fail('reform ideology not found');
  }
}

// ── 6. Construction: placement rules, slots, queue, effects ────
const regionFree = r => r.factorySlots - r.civilianFactories - r.militaryFactories;
{
  const S = clone(S0);
  const me = S.countries[0];
  const pool = construction.dailyPool(S, pid);
  approx(pool.pool, round2(pool.civilianFactories * rules.construction.pointsPerCivilianFactory * (1 + pool.constructionSpeedMult)), 1e-9);
  assert.equal(pool.civilianFactories, S.regions.filter(r => r.owner === pid).reduce((s, r) => s + r.civilianFactories, 0));
  assert.equal(pool.militaryFactories, S.regions.filter(r => r.owner === pid).reduce((s, r) => s + r.militaryFactories, 0));
  // invalid targets / unknown building
  const aiRegion = S.regions.find(r => r.owner !== pid);
  const aiProv = S.provinces.find(p => p.owner !== pid);
  failUnchanged(S, { type: 'construction.add', countryId: 'nobody', building: 'fort', target: aiProv.id }, 'country');
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'castle', target: aiRegion.id }, 'building.unknown');
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'civilianFactory', target: aiRegion.id }, 'target.invalid');
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'fort', target: aiProv.id }, 'target.invalid');
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'civilianFactory', target: 'r999' }, 'target.invalid');
  // region factory slots: reserve free slots, then reject full
  const reg = S.regions.filter(r => r.owner === pid).sort((a, b) => regionFree(b) - regionFree(a))[0];
  const free = regionFree(reg);
  assert.ok(free >= 1);
  for (let i = 0; i < free; i++) {
    const type = i % 2 === 0 ? 'civilianFactory' : 'militaryFactory';
    const st = construction.statusProjectAdd(S, pid, type, reg.id);
    assert.equal(st.available, true, st.reason);
    assert.equal(st.cost, rules.construction.buildings[type].cost);
    const res = commands.dispatch(S, { type: 'construction.add', countryId: pid, building: type, target: reg.id });
    assert.equal(res.ok, true); assert.equal(res.events[0].type, 'construction.queued');
    assert.equal(res.events[0].project.id, 'proj-' + (i + 1));
    assert.equal(res.events[0].position, i + 1);
  }
  assert.equal(S.countries[0].construction.queue.length, free);
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'civilianFactory', target: reg.id }, 'region.slots_full');
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'militaryFactory', target: reg.id }, 'region.slots_full');
  assert.equal(stateApi.validate(S).ok, true);
}
// 6b. Infrastructure costs progress & max level (queue reservation)
{
  const S = clone(S0);
  const reg = S.regions.find(r => r.owner === pid);
  const def = rules.construction.buildings.infrastructure;
  for (let i = 0; i < rules.construction.maxInfrastructure; i++) {
    const st = construction.statusProjectAdd(S, pid, 'infrastructure', reg.id);
    assert.equal(st.available, true, st.reason); assert.equal(st.cost, def.costs[i]);
    assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'infrastructure', target: reg.id }).ok, true);
  }
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'infrastructure', target: reg.id }, 'region.max_level');
  assert.equal(S.countries[0].construction.queue.length, 5);
  assert.equal(stateApi.validate(S).ok, true);
}
// 6c. Railway connectivity, completion, network growth
{
  const S = clone(S0);
  const prov = S.provinces.filter(p => p.owner === pid);
  const cap = prov.find(p => p.capital);
  const network = id => { const p = S.provinces.find(x => x.id === id); return p && p.owner === pid && (p.capital || p.hub || p.rail); };
  const adj = prov.find(p => !p.rail && !p.hub && p.adjacent.some(network));
  const dis = prov.find(p => !p.rail && !p.hub && !p.adjacent.some(network));
  assert.ok(adj, 'a province adjacent to capital exists');
  assert.ok(dis, 'a connected province not adjacent to network exists');
  // disconnected province rejected
  const stDis = construction.statusProjectAdd(S, pid, 'railway', dis.id);
  assert.equal(stDis.available, false); assert.equal(stDis.code, 'province.disconnected');
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'railway', target: dis.id }, 'province.disconnected');
  // valid add + duplicate rejection
  const st = construction.statusProjectAdd(S, pid, 'railway', adj.id);
  assert.equal(st.available, true); assert.equal(st.cost, rules.construction.buildings.railway.cost);
  const res = commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'railway', target: adj.id });
  assert.equal(res.ok, true); assert.equal(res.events[0].label, '铁路 · ' + adj.name);
  assert.equal(construction.statusProjectAdd(S, pid, 'railway', adj.id).code, 'province.rail_queued');
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'railway', target: adj.id }, 'province.rail_queued');
  // complete within a day (pool 18 > cost 16 for parliament state) or at most 2 days
  let ev = advanceDays(S, 1);
  let done = ev.filter(e => e.type === 'construction.completed' && e.countryId === pid && e.buildingType === 'railway');
  if (!done.length) { ev = advanceDays(S, 1); done = ev.filter(e => e.type === 'construction.completed' && e.countryId === pid && e.buildingType === 'railway'); }
  assert.equal(done.length, 1);
  assert.equal(S.provinces.find(p => p.id === adj.id).rail, true);
  assert.equal(done[0].target, adj.id);
  assert.equal(S.stats.buildingsCompleted, 1);
  assert.ok(S.log.some(l => l.type === 'construction.completed' && l.buildingType === 'railway'));
  assert.equal(construction.statusProjectAdd(S, pid, 'railway', adj.id).code, 'province.rail_built');
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'railway', target: adj.id }, 'province.rail_built');
  // a province adjacent only to the new railway may now be connected
  const nextAdj = prov.find(p => !p.capital && !p.hub && !p.rail && p.id !== adj.id && p.adjacent.includes(adj.id) && construction.statusProjectAdd(S, pid, 'railway', p.id).available);
  if (nextAdj) assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'railway', target: nextAdj.id }).ok, true);
  assert.equal(stateApi.validate(S).ok, true);
}
// 6d. Fort reservation/cost/max and completion
{
  const S = clone(S0);
  const target = S.provinces.find(p => p.owner === pid && p.fort === 0);
  assert.ok(target, 'owned province with fort level 0 exists');
  const def = rules.construction.buildings.fort;
  for (let lvl = 0; lvl < rules.construction.maxFort; lvl++) {
    const st = construction.statusProjectAdd(S, pid, 'fort', target.id);
    assert.equal(st.available, true, st.reason); assert.equal(st.cost, def.costs[lvl]);
    assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'fort', target: target.id }).ok, true);
  }
  assert.equal(construction.statusProjectAdd(S, pid, 'fort', target.id).code, 'province.max_level');
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'fort', target: target.id }, 'province.max_level');
  // build all (cost 90; parliament pool 18/day + infra 0 -> 5 days enough)
  advanceDays(S, 12);
  assert.equal(S.provinces.find(p => p.id === target.id).fort, rules.construction.maxFort);
  assert.equal(S.countries[0].construction.queue.length, 0);
  assert.equal(construction.statusProjectAdd(S, pid, 'fort', target.id).code, 'province.max_level');
  assert.equal(stateApi.validate(S).ok, true);
}
// 6e. Supply hub: capital blocked, duplicate blocked, completes & becomes hub/source
{
  const S = clone(S0);
  const prov = S.provinces.filter(p => p.owner === pid);
  const cap = prov.find(p => p.capital);
  const stCap = construction.statusProjectAdd(S, pid, 'supplyHub', cap.id);
  assert.equal(stCap.available, false); assert.equal(stCap.code, 'province.hub_built');
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'supplyHub', target: cap.id }, 'province.hub_built');
  const target = prov.find(p => !p.hub) || prov.find(p => !p.capital);
  const st = construction.statusProjectAdd(S, pid, 'supplyHub', target.id);
  assert.equal(st.available, true); assert.equal(st.cost, rules.construction.buildings.supplyHub.cost);
  assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'supplyHub', target: target.id }).ok, true);
  assert.equal(construction.statusProjectAdd(S, pid, 'supplyHub', target.id).code, 'province.hub_queued');
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'supplyHub', target: target.id }, 'province.hub_queued');
  advanceDays(S, 2);
  assert.equal(S.provinces.find(p => p.id === target.id).hub, true);
  assert.equal(construction.statusProjectAdd(S, pid, 'supplyHub', target.id).code, 'province.hub_built');
  assert.equal(stateApi.validate(S).ok, true);
}
// 6f. Factory completion increases slots used & civilian output; infrastructure speeds local projects
{
  const S = clone(S0);
  const reg = S.regions.filter(r => r.owner === pid).sort((a, b) => regionFree(b) - regionFree(a))[0];
  const civBefore = reg.civilianFactories, poolBefore = construction.dailyPool(S, pid).pool;
  assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'civilianFactory', target: reg.id }).ok, true);
  advanceDays(S, 3);
  assert.equal(reg.civilianFactories, civBefore + 1);
  const poolAfter = construction.dailyPool(S, pid).pool;
  assert.ok(poolAfter > poolBefore, 'new civilian factory raises daily construction points');
  approx(poolAfter - poolBefore, round2(rules.construction.pointsPerCivilianFactory * (1 + construction.dailyPool(S, pid).constructionSpeedMult)), 0.05);
  // infrastructure raises efficiency of projects in that region
  const infReg = S.regions.filter(r => r.owner === pid).sort((a, b) => regionFree(b) - regionFree(a))[0];
  const p0 = clone(S);
  const proj = { type: 'civilianFactory', target: infReg.id };
  approx(construction.efficiency(p0, proj), 1, 1e-9);
  assert.equal(commands.dispatch(p0, { type: 'construction.add', countryId: pid, building: 'infrastructure', target: infReg.id }).ok, true);
  advanceDays(p0, 4);
  const infReg0 = p0.regions.find(r => r.id === infReg.id);
  assert.equal(infReg0.infrastructure >= 1, true, 'infrastructure built: ' + JSON.stringify(p0.countries[0].construction));
  approx(construction.efficiency(p0, proj), 1 + infReg0.infrastructure * rules.construction.infraSpeedBonus, 1e-9);
  assert.equal(stateApi.validate(p0).ok, true);
}
// 6g. Queue order, skip paused, move/reorder, cancel refund credit
{
  const S = clone(S0);
  const prov = S.provinces.filter(p => p.owner === pid);
  const cap = prov.find(p => p.capital);
  const targetRail = prov.find(p => !p.hub && !p.rail && p.adjacent.includes(cap.id));
  const fortTargets = prov.filter(p => p.fort === 0).slice(0, 3);
  assert.equal(fortTargets.length, 3, 'three level-0 fort targets');
  // add P1 railway cost 16, P2 fort cost 20, P3 civilianFactory cost 40 on region with free slot
  const reg = S.regions.filter(r => r.owner === pid).sort((a, b) => regionFree(b) - regionFree(a))[0];
  assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'railway', target: targetRail.id }).ok, true);
  assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'fort', target: fortTargets[0].id }).ok, true);
  assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'civilianFactory', target: reg.id }).ok, true);
  assert.deepEqual(Array.from(S.countries[0].construction.queue.map(p => p.id)), ['proj-1', 'proj-2', 'proj-3']);
  const pool = construction.dailyPool(S, pid).pool;
  const ev1 = tickDayEvents(S);
  const done1 = ev1.filter(e => e.type === 'construction.completed' && e.countryId === pid);
  assert.equal(done1.length, 1); assert.equal(done1[0].buildingType, 'railway'); assert.equal(done1[0].projectId, 'proj-1');
  const q1 = S.countries[0].construction.queue;
  assert.deepEqual(Array.from(q1.map(p => p.id)), ['proj-2', 'proj-3']);
  if (pool > 16) approx(q1[0].applied, Math.min(20, pool - 16), 1e-3);
  else assert.equal(q1[0].applied, 0);
  assert.equal(q1[1].applied, 0);
  // pause proj-2: next day proj-2 unchanged, proj-3 receives the day's pool
  const applied2Before = q1[0].applied;
  let r = commands.dispatch(S, { type: 'construction.pause', countryId: pid, projectId: 'proj-2' });
  assert.equal(r.ok, true); assert.equal(r.events[0].type, 'construction.paused');
  failUnchanged(S, { type: 'construction.pause', countryId: pid, projectId: 'proj-2' }, 'construction.already_paused');
  failUnchanged(S, { type: 'construction.pause', countryId: pid, projectId: 'proj-404' }, 'construction.unknown_project');
  tickDayEvents(S);
  assert.equal(S.countries[0].construction.queue[0].applied, applied2Before, 'paused project does not consume points');
  assert.ok(S.countries[0].construction.queue[1].applied > 0 || S.countries[0].construction.queue.some(p => p.id === 'proj-3' && p.applied >= 40), 'next project receives points while prior paused');
  // resume fails if not paused on proj-3
  failUnchanged(S, { type: 'construction.resume', countryId: pid, projectId: 'proj-3' }, 'construction.not_paused');
  r = commands.dispatch(S, { type: 'construction.resume', countryId: pid, projectId: 'proj-2' });
  assert.equal(r.ok, true); assert.equal(r.events[0].type, 'construction.resumed');
  // move proj-2 later / earlier
  failUnchanged(S, { type: 'construction.move', countryId: pid, projectId: 'proj-1', direction: -1 }, ['construction.unknown_project', 'construction.move_bounds']);
  // add a third/fourth project to test reorder (queue may still have proj-2, proj-3 or only proj-2 if proj-3 completed)
  if (S.countries[0].construction.queue.length < 2) {
    assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'fort', target: fortTargets[1].id }).ok, true);
  }
  const idsBefore = S.countries[0].construction.queue.map(p => p.id);
  if (idsBefore.length >= 2) {
    const lead = idsBefore[0];
    const evMove = commands.dispatch(S, { type: 'construction.move', countryId: pid, projectId: lead, direction: 1 });
    assert.equal(evMove.ok, true);
    const idsAfter = S.countries[0].construction.queue.map(p => p.id);
    assert.equal(idsAfter[1], lead);
    failUnchanged(S, { type: 'construction.move', countryId: pid, projectId: lead, direction: 2 }, 'construction.move_direction');
  }
  failUnchanged(S, { type: 'construction.move', countryId: pid, projectId: 'proj-404', direction: 1 }, 'construction.unknown_project');
  assert.equal(stateApi.validate(S).ok, true);
}
// 6h. Cancel refund: partial applied -> 50% credit -> spend on next day's project
{
  const S = clone(S0);
  const reg = S.regions.filter(r => r.owner === pid).sort((a, b) => regionFree(b) - regionFree(a))[0];
  assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'civilianFactory', target: reg.id }).ok, true);
  const pool = construction.dailyPool(S, pid).pool;
  tickDayEvents(S);
  const q = S.countries[0].construction.queue;
  assert.equal(q.length, 1);
  const applied = q[0].applied;
  assert.ok(applied > 0 && applied < q[0].cost, 'civilian factory partially built after one day: ' + applied);
  const expectedRefund = round2(applied * rules.construction.refundRatio);
  const r = commands.dispatch(S, { type: 'construction.cancel', countryId: pid, projectId: q[0].id });
  assert.equal(r.ok, true); assert.equal(r.events[0].type, 'construction.canceled');
  approx(r.events[0].refund, expectedRefund, 0.011);
  assert.equal(r.events[0].queueLength, 0);
  approx(S.countries[0].construction.credit, expectedRefund, 0.011);
  assert.equal(S.countries[0].construction.queue.length, 0);
  assert.equal(S.stats.projectsCanceled, 1);
  failUnchanged(S, { type: 'construction.cancel', countryId: pid, projectId: 'proj-1' }, 'construction.unknown_project');
  // next day: credit + daily pool applied to a fresh project; credit consumed first
  const creditBefore = S.countries[0].construction.credit;
  assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'civilianFactory', target: reg.id }).ok, true);
  tickDayEvents(S);
  const q2 = S.countries[0].construction.queue;
  assert.equal(q2.length, 1);
  approx(q2[0].applied, Math.min(q2[0].cost, pool + creditBefore), 0.02);
  approx(S.countries[0].construction.credit, Math.max(0, creditBefore - Math.min(q2[0].cost, pool + creditBefore)), 0.02);
  assert.equal(stateApi.validate(S).ok, true);
}
// 6i. Queue full rejection
{
  const S = clone(S0);
  const prov = S.provinces.filter(p => p.owner === pid);
  for (let i = 0; i < rules.construction.maxQueueLength; i++) {
    const target = prov[i % prov.length];
    const st = construction.statusProjectAdd(S, pid, 'fort', target.id);
    assert.ok(target.fort < rules.construction.maxFort, 'target has free fort level');
    assert.equal(st.available, true, 'queue fill ' + i + ': ' + st.reason);
    assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'fort', target: target.id }).ok, true);
  }
  assert.equal(S.countries[0].construction.queue.length, rules.construction.maxQueueLength);
  failUnchanged(S, { type: 'construction.add', countryId: pid, building: 'fort', target: prov[0].id }, 'queue_full');
  assert.equal(stateApi.validate(S).ok, true);
}

// ── 7. Fixed daily order, speed independence, B2/B3 integration ─
{
  const S = clone(S0);
  let r = commands.dispatch(S, { type: 'research.start', countryId: pid, techId: 'ind_construction_1' }); assert.equal(r.ok, true);
  const prov = S.provinces.filter(p => p.owner === pid);
  const target = prov.find(p => p.fort === 0); // level-0 fort target gives costs 20/30/40
  assert.ok(target);
  for (let lvl = 0; lvl < 3; lvl++) assert.equal(commands.dispatch(S, { type: 'construction.add', countryId: pid, building: 'fort', target: target.id }).ok, true);
  let bothDay = null;
  for (let d = 1; d <= 6; d++) {
    const ev = tickDayEvents(S);
    const resIdx = ev.map((e, i) => e.type === 'research.completed' && e.countryId === pid ? i : -1).filter(i => i >= 0);
    const conIdx = ev.map((e, i) => e.type === 'construction.completed' && e.countryId === pid ? i : -1).filter(i => i >= 0);
    const polIdx = ev.map((e, i) => e.type === 'country.daily' && e.countryId === pid ? i : -1).filter(i => i >= 0);
    if (resIdx.length && conIdx.length) {
      bothDay = d;
      assert.ok(Math.max(...resIdx) < Math.min(...conIdx), 'research events precede construction events on day ' + d);
      assert.ok(Math.max(...conIdx) < Math.min(...polIdx), 'construction events precede politics events on day ' + d);
      break;
    }
  }
  assert.ok(bothDay, 'a day exists where research and construction both complete');
  assert.equal(stateApi.validate(S).ok, true);
  // speed independence with active research/construction/resources
  const A = clone(S0), B = clone(S0);
  for (const X of [A, B]) {
    assert.equal(commands.dispatch(X, { type: 'research.start', countryId: pid, techId: 'ind_lab_1' }).ok, true);
    assert.equal(commands.dispatch(X, { type: 'research.start', countryId: pid, techId: 'ind_construction_1' }).ok, true);
    const railTarget = X.provinces.find(p => p.owner === pid && !p.hub && !p.rail && p.adjacent.some(id => { const n = X.provinces.find(q => q.id === id); return n && n.capital; }));
    assert.equal(commands.dispatch(X, { type: 'construction.add', countryId: pid, building: 'railway', target: railTarget.id }).ok, true);
    const reg = X.regions.find(r => r.owner === pid);
    assert.equal(commands.dispatch(X, { type: 'construction.add', countryId: pid, building: 'infrastructure', target: reg.id }).ok, true);
  }
  assert.equal(commands.dispatch(A, { type: 'time.setSpeed', speed: 1 }).ok, true);
  assert.equal(commands.dispatch(B, { type: 'time.setSpeed', speed: 5 }).ok, true);
  const evA = [];
  for (let h = 0; h < 96; h++) evA.push(...tickApi.tick(A, 1));
  const evB = tickApi.tick(B, 96);
  assert.equal(JSON.stringify(evA), JSON.stringify(evB), 'speed-independent event stream with B3 systems');
  const norm = X => { const c = clone(X); c.speed = 0; return json(c); };
  assert.equal(norm(A), norm(B), 'speed-independent B3 state');
  assert.ok(A.countries[0].research.completed.length >= 1);
  assert.ok(A.stats.buildingsCompleted >= 1);
  assert.ok(A.countries[0].resources.steel > S0.countries[0].resources.steel);
  assert.equal(stateApi.validate(A).ok, true);
}

// ── 8. Static B3 wiring / offline / no-storage / no-wallclock ──
{
  for (const token of ['src/sim/resources.js', 'src/sim/research.js', 'src/sim/construction.js', 'id="confirmDialog"']) {
    assert.ok(html.includes(token), 'index.html missing ' + token);
  }
  assert.ok(/data-prototype="b(?:[3-9]|10)"/.test(html), 'html marks B3–B6 prototype');
  assert.ok(/STAGE<br>B(?:[3-9]|10)/.test(html), 'rail stage label B3–B6');
  assert.ok(/阶段 B(?:[3-9]|10)/.test(html), 'html carries B3–B6 labels');
  const b3Sources = ['src/sim/resources.js', 'src/sim/research.js', 'src/sim/construction.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/sim/politics.js', 'src/ui/shell.js', 'assets/panels.css', 'data/rules.js'];
  for (const rel of b3Sources) {
    const src = read(rel);
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(src), 'external URL in ' + rel);
    assert.ok(!/iron-atlas-lab/i.test(src), 'lab leaked into ' + rel);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'storage access in ' + rel);
  }
  for (const rel of ['src/sim/resources.js', 'src/sim/research.js', 'src/sim/construction.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'data/rules.js']) {
    const src = read(rel);
    assert.ok(!/Math\.random\s*\(|Date\.now\s*\(|new Date\s*\(/.test(src), 'nondeterministic time/random in ' + rel);
  }
}

console.log('PASS: B3 34-tech research (slots 2→4, prereqs, daily progress, completion order/effects), 6 construction types & queue (slots/levels/connectivity, pause/move, cancel refund credit), 4 resources & richness/shortage/cap, fixed daily order, speed-independent tick, rollback-safe commands, offline/no-storage checks');
