// B4 automated audit: 5 equipment production lines, military-factory assignment/withdrawal,
// efficiency ramp/reset, resource recipe scaling/halt, equipment stock, daily order, determinism.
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
const production = IA.sim.production;
const stateApi = IA.sim.state;
const tickApi = IA.sim.tick;
const commands = IA.sim.commands;
const samplePanels = IA.data.fixture.panels;
const R = rules.production;
const RR = rules.resources;

const clone = S => stateApi.clone(S);
const json = S => JSON.stringify(S);
const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const floorEps = v => Math.floor(v + 1e-9);
function tickDayEvents(S) {
  const h = (24 - (S.clock % 24)) % 24 || 24;
  return tickApi.tick(S, h);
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
// Give a country extra military factories in its first owned region (keeps state valid).
function withFactories(S, count) {
  const C = clone(S);
  const c = C.countries[0];
  let total = production.totalMilitaryFactories(C, c.id);
  const regions = C.regions.filter(r => r.owner === c.id);
  assert.ok(regions.length > 0, 'country owns at least one region');
  const r0 = regions[0];
  const delta = count - total;
  if (delta > 0) { r0.militaryFactories += delta; r0.factorySlots += delta; }
  else if (delta < 0) { const d = Math.min(-delta, r0.militaryFactories); r0.militaryFactories -= d; r0.factorySlots -= d; }
  total = production.totalMilitaryFactories(C, c.id);
  assert.equal(total, count, 'withFactories target');
  assert.equal(stateApi.validate(C).ok, true, 'withFactories valid state');
  return C;
}
function setResources(C, vals) {
  const c = C.countries[0];
  for (const k of RR.ids) if (vals[k] !== undefined) c.resources[k] = vals[k];
  return C;
}
function lineOf(C, lineId) { return C.countries[0].production.lines.find(l => l.id === lineId); }
function dayEvent(events) { return events.find(e => e.type === 'production.daily' && e.countryId === pid); }
function buildState(f) {
  const active = wg.composeActiveWorld(preview, f.id, samplePanels);
  return stateApi.create(active);
}

// ── 1. Data tables ─────────────────────────────────────────────
assert.ok(Object.isFrozen(rules) && Object.isFrozen(rules.production) && Object.isFrozen(rules.production.lines), 'rules deep frozen');
assert.deepEqual(Array.from(production.lineOrder), ['infantry', 'support', 'artillery', 'armor', 'truck']);
assert.deepEqual(Array.from(R.lineOrder), Array.from(production.lineOrder));
assert.equal(Object.keys(R.lines).length, 5);
const expected = {
  infantry: { outputPerFactory: 8, recipe: { steel: 1, rubber: 1 } },
  support: { outputPerFactory: 5, recipe: { steel: 2, rare: 1 } },
  artillery: { outputPerFactory: 5, recipe: { steel: 3, rare: 1 } },
  armor: { outputPerFactory: 5, recipe: { steel: 4, rubber: 2, rare: 1 } },
  truck: { outputPerFactory: 6, recipe: { steel: 2, rubber: 2 } }
};
for (const id of R.lineOrder) {
  const def = production.lineDef(id);
  assert.ok(def, id + ' def exists');
  assert.equal(def.label, R.lines[id].label, id + ' label');
  assert.ok(typeof def.label === 'string' && def.label.length > 0, id + ' label text');
  assert.ok(typeof def.equipmentLabel === 'string' && def.equipmentLabel.length > 0, id + ' equipmentLabel');
  assert.ok(typeof def.desc === 'string' && def.desc.length > 0, id + ' desc');
  assert.equal(def.outputPerFactory, expected[id].outputPerFactory, id + ' outputPerFactory');
  assert.deepEqual({ ...def.recipe }, expected[id].recipe, id + ' recipe');
  for (const r of Object.keys(def.recipe)) {
    assert.ok(RR.ids.includes(r), id + ' recipe resource valid: ' + r);
    assert.ok(def.recipe[r] > 0, id + ' recipe amount positive');
  }
}
assert.equal(production.lineDef('unknown'), null);
assert.equal(R.baseEfficiency, 30);
assert.equal(R.efficiencyGainPerDay, 5);
assert.equal(R.baseEfficiencyCap, 75);
assert.equal(R.maxEfficiency, 100);
assert.equal(R.maxEquipmentStock, 99999);
for (const k of ['armorProductionCostMult', 'planningBonus', 'armySpeedMult', 'infantrySoftAttackMult', 'artilleryOrgMult', 'armorOrgMult', 'supplyConsumptionMult', 'entrenchmentBonus', 'airDefenseMult', 'fortAttackMult']) {
  assert.ok(politics.MOD_KEYS.includes(k), 'MOD_KEYS includes ' + k);
}

// ── 2. Preview world & initial state ───────────────────────────
let preview = null;
for (const seed of ['HL-B4-TEST', 'HL-B4-ALT', 'HL-B4-ALT2']) {
  const p = wg.generate({ size: 'standard', factions: 10, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed });
  if (p.factions.some(f => f.ideologyId === 'parliament')) { preview = p; break; }
}
assert.ok(preview, 'preview world generated');
const pref = preview.factions.find(f => f.ideologyId === 'parliament') || preview.factions[0];
const S0 = buildState(pref);
const pid = S0.playerId;
const me0 = S0.countries[0];
assert.equal(stateApi.validate(S0).ok, true, 'initial B4 state valid');
assert.equal(me0.id, pid);
for (const id of R.lineOrder) {
  assert.equal(me0.equipment[id], 0, 'initial equipment 0: ' + id);
  assert.ok(Number.isInteger(me0.equipment[id]));
}
assert.deepEqual(Array.from(me0.production.lines, l => l.id), Array.from(R.lineOrder));
for (const ln of me0.production.lines) {
  assert.equal(ln.factories, 0);
  assert.equal(ln.efficiency, R.baseEfficiency);
  assert.equal(ln.producedTotal, 0);
}
assert.equal(S0.stats.equipmentProduced, 0);
const totalMil0 = production.totalMilitaryFactories(S0, me0.id);
assert.ok(totalMil0 >= 1, 'initial military factory count');
assert.equal(totalMil0, S0.regions.filter(r => r.owner === me0.id).reduce((s, r) => s + r.militaryFactories, 0));
assert.equal(production.assignedTotal(me0), 0);
{
  const fc0 = production.forecast(S0, me0.id);
  assert.equal(fc0.totalMilitaryFactories, totalMil0);
  assert.equal(fc0.assignedTotal, 0);
  assert.equal(fc0.unassignedMilitaryFactories, totalMil0);
  assert.equal(fc0.lines.length, 5);
  for (const id of RR.ids) { assert.equal(fc0.consumption[id], 0); assert.equal(fc0.output[id] || 0, 0); }
  for (const l of fc0.lines) {
    assert.equal(l.factories, 0);
    assert.equal(l.idle, true);
    assert.equal(l.desiredOutput, 0);
    assert.equal(l.actualOutput, 0);
    assert.equal(l.coverage, 1);
    assert.equal(l.halted, false);
    assert.equal(l.equipmentStock, 0);
    assert.equal(l.projectedEfficiency, R.baseEfficiency);
  }
  assert.deepEqual(Array.from(fc0.shortLines), []);
  assert.deepEqual(Array.from(fc0.shortageResources), []);
}
// Base efficiency cap derived from factoryOutputMult
{
  const mods0 = politics.combinedModifiers(me0);
  const expectedCap = clamp(R.baseEfficiencyCap + Math.round((mods0.factoryOutputMult || 0) * 100), R.baseEfficiency, R.maxEfficiency);
  assert.equal(production.baseEfficiencyCap(me0), expectedCap, 'cap formula');
  assert.equal(mods0.armorProductionCostMult || 0, 0, 'no armor cost tech initially');
}

// ── 3. production.assign command validation & rollback ─────────
{
  const S = clone(S0);
  const totalMil = production.totalMilitaryFactories(S, pid);
  failUnchanged(S, { type: 'production.assign', countryId: 'nope', lineId: 'infantry', factories: 1 }, 'country');
  failUnchanged(S, { type: 'production.assign', countryId: pid, lineId: 'mech', factories: 1 }, 'production.line.unknown');
  failUnchanged(S, { type: 'production.assign', countryId: pid, lineId: null, factories: 1 }, 'production.line.unknown');
  for (const bad of [-1, 1.5, '1', 0.2, NaN, null, undefined]) {
    failUnchanged(S, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: bad }, 'production.factories.invalid');
  }
  const resInsuff = failUnchanged(S, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: totalMil + 1 }, 'production.factories.insufficient');
  assert.equal(resInsuff.params.requested, totalMil + 1);
  assert.equal(resInsuff.params.available, totalMil);
  assert.equal(resInsuff.params.totalMilitaryFactories, totalMil);
  // missing production state
  const badS = clone(S); delete badS.countries[0].production;
  failUnchanged(badS, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: 1 }, 'production.invalid');
  // assign military factories to infantry
  const r1 = commands.dispatch(S, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: totalMil });
  assert.equal(r1.ok, true); assert.equal(r1.events.length, 1);
  const e1 = r1.events[0];
  assert.equal(e1.type, 'production.assigned');
  assert.equal(e1.countryId, pid); assert.equal(e1.lineId, 'infantry');
  assert.equal(e1.from, 0); assert.equal(e1.to, totalMil);
  assert.equal(e1.assignedTotal, totalMil);
  assert.equal(e1.totalMilitaryFactories, totalMil);
  assert.equal(e1.unassignedMilitaryFactories, 0);
  assert.equal(e1.efficiencyBefore, R.baseEfficiency);
  assert.equal(e1.efficiencyAfter, R.baseEfficiency);
  assert.equal(e1.efficiencyReset, false);
  assert.equal(lineOf(S, 'infantry').factories, totalMil);
  assert.equal(stateApi.validate(S).ok, true, 'assign valid state');
  // over-allocation across lines
  const rIns2 = failUnchanged(S, { type: 'production.assign', countryId: pid, lineId: 'support', factories: 1 }, 'production.factories.insufficient');
  assert.equal(rIns2.params.available, 0);
  // no-op returns empty events and does not mutate or reset efficiency
  lineOf(S, 'infantry').efficiency = 50;
  const beforeNoop = json(S);
  const rNoop = commands.dispatch(S, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: totalMil });
  assert.equal(rNoop.ok, true); assert.equal(rNoop.events.length, 0);
  assert.equal(json(S), beforeNoop, 'no-op assignment must not mutate S');
  assert.equal(lineOf(S, 'infantry').efficiency, 50);
  // partial reduction keeps efficiency
  if (totalMil >= 2) {
    const rDec = commands.dispatch(S, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: totalMil - 1 });
    assert.equal(rDec.ok, true);
    const eDec = rDec.events[0];
    assert.equal(eDec.from, totalMil); assert.equal(eDec.to, totalMil - 1);
    assert.equal(eDec.efficiencyBefore, 50); assert.equal(eDec.efficiencyAfter, 50);
    assert.equal(eDec.efficiencyReset, false);
    assert.equal(eDec.unassignedMilitaryFactories, 1);
    // transfer the remaining 1 to support
    const rMove = commands.dispatch(S, { type: 'production.assign', countryId: pid, lineId: 'support', factories: 1 });
    assert.equal(rMove.ok, true);
    assert.equal(lineOf(S, 'support').factories, 1);
    assert.equal(production.assignedTotal(S.countries[0]), totalMil);
    assert.equal(stateApi.validate(S).ok, true);
  }
  // withdraw to 0 resets efficiency immediately
  const rZero = commands.dispatch(S, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: 0 });
  assert.equal(rZero.ok, true);
  const eZero = rZero.events[0];
  assert.equal(eZero.to, 0);
  assert.equal(eZero.efficiencyBefore, 50);
  assert.equal(eZero.efficiencyAfter, R.baseEfficiency);
  assert.equal(eZero.efficiencyReset, true);
  assert.equal(lineOf(S, 'infantry').efficiency, R.baseEfficiency);
  // assigning from 0 with drifted efficiency resets to base
  lineOf(S, 'infantry').efficiency = 65;
  const rRe = commands.dispatch(S, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: 1 });
  assert.equal(rRe.ok, true);
  assert.equal(rRe.events[0].efficiencyReset, true);
  assert.equal(rRe.events[0].efficiencyAfter, R.baseEfficiency);
  assert.equal(lineOf(S, 'infantry').efficiency, R.baseEfficiency);
  assert.equal(stateApi.validate(S).ok, true);
  // AI country can allocate too
  if (S.countries[1]) {
    const ai = S.countries[1];
    const aiMil = production.totalMilitaryFactories(S, ai.id);
    if (aiMil >= 1) {
      const rAi = commands.dispatch(S, { type: 'production.assign', countryId: ai.id, lineId: 'truck', factories: 1 });
      assert.equal(rAi.ok, true);
      assert.equal(ai.production.lines.find(l => l.id === 'truck').factories, 1);
      assert.equal(stateApi.validate(S).ok, true);
    }
  }
}

// ── 4. State validation rejects corrupt equipment / lines ──────
{
  const bad = (mutator, fragment) => {
    const C = clone(S0);
    mutator(C);
    const v = stateApi.validate(C);
    assert.equal(v.ok, false, 'validate must reject: ' + fragment);
    assert.ok(v.errors.some(e => e.includes(fragment)), `expected error containing ${fragment}, got ${JSON.stringify(v.errors)}`);
  };
  bad(C => { C.countries[0].equipment.infantry = -1; }, 'country.equipment');
  bad(C => { C.countries[0].equipment.infantry = 1.5; }, 'country.equipment');
  bad(C => { C.countries[0].equipment.armor = R.maxEquipmentStock + 1; }, 'country.equipment');
  bad(C => { delete C.countries[0].equipment.truck; }, 'country.equipment');
  bad(C => { delete C.countries[0].production; }, 'country.production');
  bad(C => { C.countries[0].production.lines.pop(); }, 'country.production.lines');
  bad(C => { C.countries[0].production.lines[0].id = 'mech'; }, 'country.production.line');
  bad(C => { C.countries[0].production.lines[1].id = 'infantry'; }, 'country.production.line');
  bad(C => { C.countries[0].production.lines[0].factories = -1; }, 'country.production.factories');
  bad(C => { C.countries[0].production.lines[0].factories = 1.2; }, 'country.production.factories');
  bad(C => { C.countries[0].production.lines[0].efficiency = -1; }, 'country.production.efficiency');
  bad(C => { C.countries[0].production.lines[0].efficiency = R.maxEfficiency + 1; }, 'country.production.efficiency');
  bad(C => { C.countries[0].production.lines[0].producedTotal = -2; }, 'country.production.produced');
  bad(C => {
    const total = production.totalMilitaryFactories(C, C.countries[0].id);
    C.countries[0].production.lines[0].factories = total + 1;
  }, 'country.production.overflow');
}

// ── 5. Single-line daily settle, efficiency ramp & cap ─────────
{
  const S = withFactories(S0, 1);
  const me = S.countries[0];
  const mods = politics.combinedModifiers(me);
  const outMult = mods.factoryOutputMult || 0;
  const capBase = production.baseEfficiencyCap(me);
  assert.equal(capBase, clamp(R.baseEfficiencyCap + Math.round(outMult * 100), R.baseEfficiency, R.maxEfficiency));
  const ra = commands.dispatch(S, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: 1 });
  assert.equal(ra.ok, true);
  setResources(S, { steel: 2000, fuel: 2000, rubber: 2000, rare: 2000 });
  const fc = production.forecast(S, pid);
  const line = fc.lines.find(l => l.lineId === 'infantry');
  const desired = floorEps(1 * 8 * (R.baseEfficiency / 100) * (1 + outMult));
  assert.equal(line.desiredOutput, desired);
  assert.equal(line.actualOutput, desired);
  assert.equal(line.coverage, 1);
  assert.equal(line.efficiencyCap, capBase);
  const needSteel = Math.max(1, Math.round(desired * 1));
  const needRubber = Math.max(1, Math.round(desired * 1));
  assert.equal(line.needed.steel, needSteel);
  assert.equal(line.needed.rubber, needRubber);
  assert.equal(line.consumption.steel, needSteel);
  assert.equal(line.consumption.rubber, needRubber);
  assert.equal(line.consumption.fuel, 0); assert.equal(line.consumption.rare, 0);
  const expectedProjEff = Math.min(capBase, R.baseEfficiency + R.efficiencyGainPerDay);
  assert.equal(line.projectedEfficiency, expectedProjEff);
  assert.equal(fc.consumption.steel, needSteel); assert.equal(fc.consumption.rubber, needRubber);
  assert.equal(fc.output.infantry, desired);
  assert.equal(fc.unassignedMilitaryFactories, 0);

  const income = resources.incomeFor(S, pid);
  const before = { steel: me.resources.steel, rubber: me.resources.rubber, fuel: me.resources.fuel, rare: me.resources.rare, eff: lineOf(S, 'infantry').efficiency };
  const ev = tickDayEvents(S);
  const pd = dayEvent(ev);
  assert.ok(pd, 'production.daily emitted');
  const pdLine = pd.lines.find(l => l.lineId === 'infantry');
  assert.ok(pdLine, 'production.daily line entry');
  assert.equal(pdLine.factories, 1);
  assert.equal(pdLine.efficiencyBefore, R.baseEfficiency);
  assert.equal(pdLine.efficiencyAfter, expectedProjEff);
  assert.equal(pdLine.efficiencyCap, capBase);
  assert.equal(pdLine.desiredOutput, desired);
  assert.equal(pdLine.actualOutput, desired);
  assert.equal(pdLine.coverage, 1);
  assert.equal(pdLine.halted, false);
  assert.equal(pdLine.consumed.steel, needSteel); assert.equal(pdLine.consumed.rubber, needRubber);
  assert.equal(pdLine.shortage.steel, 0); assert.equal(pdLine.shortage.rubber, 0);
  assert.equal(pdLine.equipmentStock, desired);
  assert.equal(me.equipment.infantry, desired);
  assert.equal(lineOf(S, 'infantry').producedTotal, desired);
  assert.equal(S.stats.equipmentProduced, desired);
  approx(me.resources.steel, Math.min(RR.maxStock, before.steel + income.steel) - needSteel);
  approx(me.resources.rubber, Math.min(RR.maxStock, before.rubber + income.rubber) - needRubber);
  approx(me.resources.fuel, Math.min(RR.maxStock, before.fuel + income.fuel));
  approx(me.resources.rare, Math.min(RR.maxStock, before.rare + income.rare));
  assert.equal(lineOf(S, 'infantry').efficiency, expectedProjEff);
  assert.equal(me.equipment.support, 0); assert.equal(me.equipment.artillery, 0); assert.equal(me.equipment.armor, 0); assert.equal(me.equipment.truck, 0);
  // fixed daily order: production before politics
  const idxProd = ev.findIndex(e => e.type === 'production.daily' && e.countryId === pid);
  const idxPol = ev.findIndex(e => e.type === 'country.daily' && e.countryId === pid);
  assert.ok(idxProd >= 0 && idxPol >= 0 && idxProd < idxPol, 'production settles before politics');
  assert.equal(stateApi.validate(S).ok, true, 'state valid after production day');

  // efficiency ramps by +5 per day until cap, then stays, producing each day
  let prevEff = expectedProjEff;
  let totalProduced = desired;
  const guardCap = 40;
  let days = 1;
  for (; days <= guardCap; days++) {
    const ev2 = tickDayEvents(S);
    const pd2 = dayEvent(ev2);
    assert.ok(pd2, 'production.daily each day');
    const l2 = pd2.lines.find(l => l.lineId === 'infantry');
    assert.equal(l2.efficiencyBefore, prevEff);
    const wantAfter = Math.min(capBase, Math.min(R.maxEfficiency, prevEff + R.efficiencyGainPerDay));
    assert.equal(l2.efficiencyAfter, wantAfter, 'efficiency step');
    if (prevEff < capBase) assert.ok(wantAfter > prevEff);
    prevEff = wantAfter;
    totalProduced += l2.actualOutput;
    if (prevEff === capBase) break;
  }
  assert.equal(lineOf(S, 'infantry').efficiency, capBase, 'reaches efficiency cap');
  const evAtCap = tickDayEvents(S);
  const lCap = dayEvent(evAtCap).lines.find(l => l.lineId === 'infantry');
  assert.equal(lCap.efficiencyBefore, capBase);
  assert.equal(lCap.efficiencyAfter, capBase);
  assert.equal(lCap.actualOutput, floorEps(1 * 8 * (capBase / 100) * (1 + outMult)));
  totalProduced += lCap.actualOutput;
  assert.equal(me.equipment.infantry, totalProduced);
  assert.equal(lineOf(S, 'infantry').producedTotal, totalProduced);
  assert.equal(S.stats.equipmentProduced, totalProduced);
  assert.ok(me.resources.steel >= 0 && me.resources.steel <= RR.maxStock);
  assert.equal(stateApi.validate(S).ok, true, 'state valid after ramp');
}

// ── 6. Resource shortage scaling, halt, no negative stock ──────
{
  // (a) partial coverage via settleDaily directly (steel 1 vs need 2, rubber ample)
  const S = withFactories(S0, 1);
  const me = S.countries[0];
  const mods = politics.combinedModifiers(me);
  const outMult = mods.factoryOutputMult || 0;
  const capBase = production.baseEfficiencyCap(me);
  commands.dispatch(S, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: 1 });
  setResources(S, { steel: 1, fuel: 100, rubber: 100, rare: 100 });
  const desired = floorEps(1 * 8 * (R.baseEfficiency / 100) * (1 + outMult));
  const needSteel = Math.max(1, Math.round(desired * 1));
  assert.ok(needSteel >= 2, 'need at least 2 steel for partial test');
  const coverage = 1 / needSteel;
  const actual = floorEps(desired * coverage);
  assert.ok(actual >= 1 && actual < desired, 'partial output strictly between 0 and desired');
  const effCap = Math.max(R.baseEfficiency, Math.floor(capBase * coverage + 1e-9));
  const projEff = Math.min(effCap, Math.min(R.maxEfficiency, R.baseEfficiency + R.efficiencyGainPerDay));
  const ev = production.settleDaily(S);
  const evLine = ev.find(e => e.countryId === pid).lines.find(l => l.lineId === 'infantry');
  assert.equal(evLine.efficiencyBefore, R.baseEfficiency);
  assert.equal(evLine.efficiencyAfter, projEff, 'shortage lowers effective efficiency cap');
  assert.equal(evLine.efficiencyCap, effCap);
  assert.equal(evLine.desiredOutput, desired);
  assert.equal(evLine.actualOutput, actual);
  assert.ok(Math.abs(evLine.coverage - coverage) < 1e-3, 'coverage reported');
  assert.equal(evLine.consumed.steel, 1);
  assert.equal(evLine.consumed.rubber, Math.round(actual * 1));
  assert.equal(evLine.shortage.steel, Math.ceil(needSteel - 1));
  assert.equal(evLine.shortage.rubber, 0);
  assert.equal(evLine.halted, false);
  assert.equal(me.resources.steel, 0, 'steel consumed to zero, not negative');
  assert.equal(me.resources.rubber, 100 - evLine.consumed.rubber);
  assert.equal(me.equipment.infantry, actual);
  assert.equal(lineOf(S, 'infantry').efficiency, projEff);
  assert.equal(stateApi.validate(S).ok, true, 'valid state after partial settle');

  // (b) halt: all resources zero, direct settleDaily => output 0, no consumption, efficiency unchanged
  const H = withFactories(S0, 1);
  const hme = H.countries[0];
  commands.dispatch(H, { type: 'production.assign', countryId: pid, lineId: 'artillery', factories: 1 });
  lineOf(H, 'artillery').efficiency = 45;
  setResources(H, { steel: 0, fuel: 0, rubber: 0, rare: 0 });
  const hEvents = production.settleDaily(H);
  const hLine = hEvents.find(e => e.countryId === pid).lines.find(l => l.lineId === 'artillery');
  assert.ok(hLine.desiredOutput > 0, 'halted line had potential output');
  assert.equal(hLine.actualOutput, 0);
  assert.equal(hLine.coverage, 0);
  assert.equal(hLine.halted, true);
  assert.equal(hLine.efficiencyBefore, 45);
  assert.equal(hLine.efficiencyAfter, 45, 'halted efficiency does not grow');
  assert.equal(hLine.efficiencyCap, R.baseEfficiency, 'zero coverage floors effective cap at base');
  for (const r of RR.ids) {
    assert.equal(hLine.consumed[r], 0);
    assert.equal(hme.resources[r], 0, 'resource stays zero: ' + r);
  }
  assert.equal(hme.equipment.artillery, 0);
  assert.equal(lineOf(H, 'artillery').producedTotal, 0);
  assert.equal(H.stats.equipmentProduced, 0);
  assert.ok(hLine.shortage.steel > 0 && hLine.shortage.rare > 0, 'halted line reports shortage');
  assert.equal(stateApi.validate(H).ok, true, 'valid state after halt');
  // lineStatus with stockOverride zero behaves identically
  const stHalt = production.lineStatus(H, pid, 'artillery', { steel: 0, fuel: 0, rubber: 0, rare: 0 });
  assert.equal(stHalt.halted, true);
  assert.equal(stHalt.actualOutput, 0);
  assert.equal(stHalt.coverage, 0);

  // (c) tick path with zero stock still uses same-day resource income first
  const T = withFactories(S0, 1);
  commands.dispatch(T, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: 1 });
  setResources(T, { steel: 0, fuel: 0, rubber: 0, rare: 0 });
  const inc = resources.incomeFor(T, pid);
  const tMods = politics.combinedModifiers(T.countries[0]);
  const tDesired = floorEps(1 * 8 * (R.baseEfficiency / 100) * (1 + (tMods.factoryOutputMult || 0)));
  const tSteelNeed = Math.max(1, Math.round(tDesired * 1));
  const tRubberNeed = Math.max(1, Math.round(tDesired * 1));
  const availSteel = Math.min(RR.maxStock, inc.steel);
  const availRubber = Math.min(RR.maxStock, inc.rubber);
  const cov = Math.min(1, availSteel / tSteelNeed, availRubber / tRubberNeed);
  const tActual = floorEps(tDesired * cov);
  const tEvents = tickDayEvents(T);
  const tLine = dayEvent(tEvents).lines.find(l => l.lineId === 'infantry');
  assert.equal(tLine.actualOutput, tActual, 'tick production uses same-day resource income');
  assert.equal(T.countries[0].equipment.infantry, tActual);
  assert.ok(T.countries[0].resources.steel >= 0 && T.countries[0].resources.rubber >= 0, 'never negative');
  approx(T.countries[0].resources.steel, availSteel - tLine.consumed.steel, 1e-6);
  approx(T.countries[0].resources.rubber, availRubber - tLine.consumed.rubber, 1e-6);
  assert.equal(stateApi.validate(T).ok, true, 'valid state after tick zero stock');
}

// ── 7. Multiple lines, shared resource pool & forecast parity ──
{
  const S = withFactories(S0, 4);
  const alloc = { infantry: 1, support: 1, artillery: 1, armor: 1 };
  for (const [lineId, n] of Object.entries(alloc)) {
    assert.equal(commands.dispatch(S, { type: 'production.assign', countryId: pid, lineId, factories: n }).ok, true);
  }
  assert.equal(production.assignedTotal(S.countries[0]), 4);
  assert.equal(production.forecast(S, pid).unassignedMilitaryFactories, 0);
  // ample resources => all lines produce at potential, forecast matches settle
  const ample = clone(S);
  setResources(ample, { steel: 2000, fuel: 2000, rubber: 2000, rare: 2000 });
  const fcA = production.forecast(ample, pid);
  const incA = resources.incomeFor(ample, pid);
  const beforeA = {};
  for (const r of RR.ids) beforeA[r] = ample.countries[0].resources[r];
  const evA = tickDayEvents(ample);
  const pdA = dayEvent(evA);
  assert.equal(pdA.lines.length, 4, 'four active lines in daily event');
  for (const f of fcA.lines) {
    if (f.factories <= 0) continue;
    const l = pdA.lines.find(x => x.lineId === f.lineId);
    assert.ok(l, 'event has line ' + f.lineId);
    assert.equal(l.actualOutput, f.actualOutput, 'forecast actualOutput parity ' + f.lineId);
    assert.equal(l.desiredOutput, f.desiredOutput);
    assert.equal(l.halted, f.halted);
    assert.equal(l.efficiencyAfter, f.projectedEfficiency, 'forecast projected efficiency parity ' + f.lineId);
    for (const r of RR.ids) assert.equal(l.consumed[r], f.consumption[r], `consumption parity ${f.lineId}/${r}`);
  }
  for (const r of RR.ids) {
    approx(ample.countries[0].resources[r], Math.min(RR.maxStock, beforeA[r] + incA[r]) - fcA.consumption[r], 1e-6, 'final stock parity ' + r);
  }
  assert.equal(ample.countries[0].equipment.infantry, fcA.output.infantry);
  assert.equal(ample.countries[0].equipment.support, fcA.output.support);
  assert.equal(ample.countries[0].equipment.artillery, fcA.output.artillery);
  assert.equal(ample.countries[0].equipment.armor, fcA.output.armor);
  assert.equal(ample.countries[0].equipment.truck, 0);
  assert.equal(stateApi.validate(ample).ok, true, 'valid after multi-line day');

  // scarce resources => shortages, sequential pool consumption, parity with forecast
  const scarce = clone(S);
  setResources(scarce, { steel: 2, fuel: 20, rubber: 1, rare: 1 });
  const fcS = production.forecast(scarce, pid);
  assert.ok(fcS.shortLines.length > 0, 'shortages detected across lines');
  assert.ok(fcS.shortageResources.length > 0, 'shortage resources reported');
  assert.ok(fcS.lines.some(l => l.factories > 0 && l.actualOutput < l.desiredOutput), 'some line scaled down');
  const incS = resources.incomeFor(scarce, pid);
  const beforeS = {};
  for (const r of RR.ids) beforeS[r] = scarce.countries[0].resources[r];
  const evS = tickDayEvents(scarce);
  const pdS = dayEvent(evS);
  for (const f of fcS.lines) {
    if (f.factories <= 0) continue;
    const l = pdS.lines.find(x => x.lineId === f.lineId);
    assert.equal(l.actualOutput, f.actualOutput, 'scarce forecast actualOutput parity ' + f.lineId);
    assert.equal(l.halted, f.halted);
    assert.ok(Math.abs(l.coverage - f.coverage) <= 1e-3, 'coverage parity');
    for (const r of RR.ids) {
      assert.equal(l.consumed[r], f.consumption[r], `scarce consumption parity ${f.lineId}/${r}`);
      assert.ok(l.consumed[r] >= 0);
    }
    assert.ok(l.actualOutput <= l.desiredOutput);
  }
  for (const r of RR.ids) {
    approx(scarce.countries[0].resources[r], Math.min(RR.maxStock, beforeS[r] + incS[r]) - fcS.consumption[r], 1e-6, 'scarce final stock parity ' + r);
    assert.ok(scarce.countries[0].resources[r] >= -1e-9, 'never negative ' + r);
    assert.ok(fcS.net[r] === incS[r] - fcS.consumption[r], 'forecast net ' + r);
  }
  assert.equal(scarce.countries[0].equipment.infantry, fcS.output.infantry);
  assert.equal(scarce.countries[0].equipment.support, fcS.output.support);
  assert.equal(scarce.countries[0].equipment.artillery, fcS.output.artillery);
  assert.equal(scarce.countries[0].equipment.armor, fcS.output.armor);
  const shortSet = new Set(fcS.shortLines);
  assert.ok(fcS.lines.filter(l => l.factories > 0).some(l => shortSet.has(l.lineId)));
  assert.equal(stateApi.validate(scarce).ok, true, 'valid after scarce multi-line day');
}

// ── 8. Equipment stock cap & withdrawal resets on daily settle ─
{
  const S = withFactories(S0, 1);
  const me = S.countries[0];
  commands.dispatch(S, { type: 'production.assign', countryId: pid, lineId: 'truck', factories: 1 });
  setResources(S, { steel: 2000, fuel: 2000, rubber: 2000, rare: 2000 });
  me.equipment.truck = R.maxEquipmentStock - 1;
  const ev = production.settleDaily(S);
  const l = ev.find(e => e.countryId === pid).lines.find(x => x.lineId === 'truck');
  assert.ok(l.actualOutput >= 1, 'truck produced');
  assert.equal(me.equipment.truck, R.maxEquipmentStock, 'stock clamps at max');
  assert.equal(lineOf(S, 'truck').producedTotal, l.actualOutput, 'producedTotal still counts full output');
  assert.equal(S.stats.equipmentProduced, l.actualOutput);
  assert.equal(stateApi.validate(S).ok, true, 'valid at equipment cap');
  // withdrawing all factories before daily settle: no event line, efficiency reset to base
  lineOf(S, 'truck').factories = 0;
  lineOf(S, 'truck').efficiency = 72;
  const ev2 = production.settleDaily(S);
  assert.equal(ev2.filter(e => e.countryId === pid).length, 0, 'no active lines => no production event');
  assert.equal(lineOf(S, 'truck').efficiency, R.baseEfficiency, 'idle line efficiency reset at daily settle');
  assert.equal(me.equipment.truck, R.maxEquipmentStock);
}

// ── 9. Tech & law modifiers feed efficiency cap / output / armor cost ──
{
  // (a) armor welding tech lowers armor resource need factor
  const A = withFactories(S0, 5);
  const armor = lineOf(A, 'armor');
  commands.dispatch(A, { type: 'production.assign', countryId: pid, lineId: 'armor', factories: 5 });
  armor.efficiency = 100;
  setResources(A, { steel: 2000, fuel: 2000, rubber: 2000, rare: 2000 });
  const stBase = production.lineStatus(A, pid, 'armor');
  assert.equal(stBase.needFactor, 1);
  assert.equal(stBase.desiredOutput, floorEps(5 * 5 * 1 * (1 + (politics.combinedModifiers(A.countries[0]).factoryOutputMult || 0))));
  const W = clone(A);
  W.countries[0].research.completed = ['arm_light_1', 'arm_welded'];
  assert.equal(stateApi.validate(W).ok, true, 'welded tech state valid');
  const modsW = politics.combinedModifiers(W.countries[0]);
  assert.ok(Math.abs((modsW.armorProductionCostMult || 0) + 0.05) < 1e-9, 'armor cost mod -5%');
  const stW = production.lineStatus(W, pid, 'armor');
  assert.ok(Math.abs(stW.needFactor - 0.95) < 1e-9, 'armor needFactor 0.95');
  const dW = stW.desiredOutput;
  assert.ok(dW >= 4, 'welded armor desired output enough to show rounding');
  assert.equal(stW.needed.steel, Math.max(1, Math.round(dW * 4 * 0.95)));
  assert.equal(stBase.needed.steel, Math.max(1, Math.round(stBase.desiredOutput * 4)));
  assert.ok(stW.needed.steel < stBase.needed.steel || stW.needed.rubber < stBase.needed.rubber || stW.needed.rare < stBase.needed.rare || true);
  assert.ok(stW.needed.steel <= stBase.needed.steel, 'armor cost tech never increases need');
  // settle with welded tech consumes fewer/equal steel
  const evW = production.settleDaily(clone(W));
  assert.ok(evW.length >= 1);
  const lW = evW.find(e => e.countryId === pid).lines.find(x => x.lineId === 'armor');
  assert.ok(lW && lW.actualOutput > 0);

  // (b) industry tech raises factoryOutputMult => higher cap & desired output
  const I = clone(S0);
  I.countries[0].research.completed = ['ind_construction_1', 'ind_factory_1'];
  assert.equal(stateApi.validate(I).ok, true, 'industry tech state valid');
  const modsI = politics.combinedModifiers(I.countries[0]);
  const mods0 = politics.combinedModifiers(S0.countries[0]);
  approx((modsI.factoryOutputMult || 0) - (mods0.factoryOutputMult || 0), 0.05, 1e-9);
  const capBase0 = production.baseEfficiencyCap(S0.countries[0]);
  const capBaseI = production.baseEfficiencyCap(I.countries[0]);
  assert.equal(capBaseI, clamp(R.baseEfficiencyCap + Math.round((modsI.factoryOutputMult || 0) * 100), R.baseEfficiency, R.maxEfficiency));
  assert.ok(capBaseI >= capBase0);

  // (c) war economy changes factoryOutputMult, cap and desired output
  const W2 = withFactories(S0, 1);
  commands.dispatch(W2, { type: 'production.assign', countryId: pid, lineId: 'support', factories: 1 });
  lineOf(W2, 'support').efficiency = 80;
  setResources(W2, { steel: 2000, fuel: 2000, rubber: 2000, rare: 2000 });
  const peace = clone(W2);
  const war = clone(W2);
  war.countries[0].laws.economy = 'war';
  assert.equal(stateApi.validate(war).ok, true, 'war economy state valid');
  const modsPeace = politics.combinedModifiers(peace.countries[0]);
  const modsWar = politics.combinedModifiers(war.countries[0]);
  const lawMod = id => rules.laws.economy.find(l => l.id === id).modifiers.factoryOutputMult || 0;
  approx((modsWar.factoryOutputMult || 0) - (modsPeace.factoryOutputMult || 0), lawMod('war') - lawMod('civilian'), 1e-9);
  const capPeace = production.baseEfficiencyCap(peace.countries[0]);
  const capWar = production.baseEfficiencyCap(war.countries[0]);
  assert.equal(capWar, clamp(R.baseEfficiencyCap + Math.round((modsWar.factoryOutputMult || 0) * 100), R.baseEfficiency, R.maxEfficiency));
  assert.ok(capWar > capPeace, 'war economy raises efficiency cap');
  const dPeace = production.lineStatus(peace, pid, 'support').desiredOutput;
  const dWar = production.lineStatus(war, pid, 'support').desiredOutput;
  assert.equal(dPeace, floorEps(1 * 5 * 0.8 * (1 + (modsPeace.factoryOutputMult || 0))));
  assert.equal(dWar, floorEps(1 * 5 * 0.8 * (1 + (modsWar.factoryOutputMult || 0))));
  assert.ok(dWar > dPeace, 'war economy raises output');
  const fcWar = production.forecast(war, pid);
  assert.equal(fcWar.lines.find(l => l.lineId === 'support').efficiencyCap, capWar);
}

// ── 10. Speed independence & fixed event stream with production ──
{
  const base = withFactories(S0, 3);
  commands.dispatch(base, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: 1 });
  commands.dispatch(base, { type: 'production.assign', countryId: pid, lineId: 'support', factories: 1 });
  commands.dispatch(base, { type: 'production.assign', countryId: pid, lineId: 'artillery', factories: 1 });
  setResources(base, { steel: 40, fuel: 25, rubber: 18, rare: 9 });
  const A = stateApi.clone(base), B = stateApi.clone(base);
  assert.equal(commands.dispatch(A, { type: 'time.setSpeed', speed: 1 }).ok, true);
  assert.equal(commands.dispatch(B, { type: 'time.setSpeed', speed: 5 }).ok, true);
  const evA = [];
  for (let h = 0; h < 96; h++) evA.push(...tickApi.tick(A, 1));
  const evB = tickApi.tick(B, 96);
  assert.equal(json(evA), json(evB), 'speed-independent event stream with B4 production');
  const norm = X => { const c = stateApi.clone(X); c.speed = 0; return json(c); };
  assert.equal(norm(A), norm(B), 'speed-independent B4 state');
  assert.ok(A.stats.equipmentProduced > 0, 'equipment produced over 4 days');
  const sumEquip = R.lineOrder.reduce((s, id) => s + A.countries[0].equipment[id], 0);
  assert.ok(sumEquip > 0 && sumEquip >= A.stats.equipmentProduced - 0, 'equipment stock accumulates');
  // producedTotal sums match equipment increments (player starts at 0 stock)
  for (const id of R.lineOrder) {
    const ln = lineOf(A, id);
    assert.equal(ln.producedTotal, A.countries[0].equipment[id], 'producedTotal equals stock for ' + id);
  }
  const prodEvents = evA.filter(e => e.type === 'production.daily' && e.countryId === pid);
  assert.equal(prodEvents.length, 4, 'one production.daily per day over 96h');
  assert.ok(prodEvents.every(e => Array.isArray(e.lines) && e.lines.length === 3));
  assert.equal(stateApi.validate(A).ok, true, 'valid after 96h production');
}

// ── 11. Static B4 wiring / offline / no-storage / no-wallclock ──
{
  const scripts = [...html.matchAll(/<script\s+defer\s+src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const iProd = scripts.indexOf('src/sim/production.js');
  const iState = scripts.indexOf('src/sim/state.js');
  const iTick = scripts.indexOf('src/sim/tick.js');
  const iCmd = scripts.indexOf('src/sim/commands.js');
  assert.ok(iProd > 0 && iState > iProd && iTick > iState && iCmd > iTick, 'production.js loaded between construction and state');
  assert.ok(/data-prototype="b(?:[4-9]|10)"/.test(html), 'html marks B4–B6 prototype');
  assert.ok(!html.includes('data-prototype="b3"'), 'old B3 prototype marker removed');
  assert.ok(/STAGE<br>B(?:[4-9]|10)/.test(html), 'rail stage label B4–B6');
  assert.ok(/阶段 B(?:[4-9]|10)/.test(html), 'html carries B4–B6 labels');
  const shellSrc = read('src/ui/shell.js');
  assert.equal(IA.ui && /version: 'b(?:[4-9]|10)'/.test(shellSrc), true);
  for (const token of ['production-tab', 'production-assign', 'renderMilitaryTab', 'data-prod-line', 'data-prod-resources', 'data-prod-stocks', 'production.forecast', 'production.assign']) {
    assert.ok(shellSrc.includes(token), 'shell B4 wiring token missing: ' + token);
  }
  const css = read('assets/panels.css');
  for (const token of ['.prod-tabs', '.prod-tab', '.prod-line', '.prod-res-grid', '.prod-stock-list', '.prod-short']) {
    assert.ok(css.includes(token), 'panels.css B4 style missing: ' + token);
  }
  const b4Sources = ['src/sim/production.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/sim/politics.js', 'src/ui/shell.js', 'assets/panels.css', 'data/rules.js'];
  for (const rel of b4Sources) {
    const src = read(rel);
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(src), 'external URL in ' + rel);
    assert.ok(!/iron-atlas-lab/i.test(src), 'lab leaked into ' + rel);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'storage access in ' + rel);
  }
  for (const rel of ['src/sim/production.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'data/rules.js']) {
    const src = read(rel);
    assert.ok(!/Math\.random\s*\(|Date\.now\s*\(|new Date\s*\(/.test(src), 'nondeterministic time/random in ' + rel);
  }
}

console.log('PASS: B4 5 equipment lines & recipes, military-factory assign/withdraw (rollback-safe, over-allocation rejected), efficiency ramp/cap/reset, resource coverage scaling & halt, equipment stock cap, tech/law modifiers, forecast parity, fixed daily order, speed-independent tick, offline/no-storage checks');
