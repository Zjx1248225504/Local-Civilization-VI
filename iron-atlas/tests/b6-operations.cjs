// Direct-command operations audit: army grouping, direct movement/hold/attack,
// terrain move costs, removal of the plan command surface, validation & determinism.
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
  'src/sim/construction.js', 'src/sim/production.js', 'src/sim/recruitment.js', 'src/sim/operations.js', 'src/sim/combat.js', 'src/sim/supply.js',
  'src/sim/events.js', 'src/sim/ai.js', 'src/sim/victory.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/sim/advisor.js'
];
const context = { window: {} };
vm.createContext(context);
for (const rel of files) vm.runInContext(read(rel), context, { filename: rel });
const IA = context.window.IronAtlas;
const rules = IA.data.rules;
const O = rules.operations;
const wg = IA.sim.worldgen;
const stateApi = IA.sim.state;
const operations = IA.sim.operations;
const commands = IA.sim.commands;
const tickApi = IA.sim.tick;
const T = IA.sim.terrain;
const samplePanels = IA.data.fixture.panels;
const clone = S => stateApi.clone(S);
const json = S => JSON.stringify(S);
function failUnchanged(S, cmd, expected) {
  const before = json(S);
  const res = commands.dispatch(S, cmd);
  assert.equal(res.ok, false);
  const codes = Array.isArray(expected) ? expected : [expected];
  assert.ok(codes.includes(res.code), `expected ${codes.join('/')} got ${res.code}`);
  assert.equal(json(S), before);
  return res;
}

// 1) Data table & removed plan surface
assert.ok(Object.isFrozen(rules) && Object.isFrozen(rules.operations));
assert.equal(O.maxArmies, 8);
assert.equal(O.maxArmyNameLength, 24);
assert.equal(O.moveBaseHours, 24);
for (const k of ['baseReadinessGainPerDay', 'baseReadinessCap', 'executeThreshold', 'orderDisruptPenalty', 'retargetPenalty', 'maxTargetsPerLine']) {
  assert.equal(O[k], undefined, 'plan rule removed: ' + k);
}
assert.ok(typeof O.attackNote === 'string' && !/B7/.test(O.attackNote));
for (const k of ['borderProvinces', 'neighboringCountries', 'findPath', 'moveHoursForPath', 'moveStatus', 'attackStatus', 'holdStatus', 'divisionPower', 'setMoveOrder', 'orderSegmentInfo', 'tickHour']) {
  assert.equal(typeof operations[k], 'function', 'operations API ' + k);
}
for (const k of ['frontStatus', 'offensiveStatus', 'planCaps', 'planInfo', 'disruptPlan', 'clearPlanOrders']) {
  assert.equal(operations[k], undefined, 'plan API removed: ' + k);
}
assert.equal(T.ORDER.length, 9);
for (const k of T.ORDER) {
  assert.ok(T.def(k).width > 0 && T.def(k).moveCost >= 1);
  assert.ok(T.effectLines(k).length >= 2);
}
assert.ok(T.moveCost({ terrain: 'dense_forest' }, 'armor') > T.moveCost({ terrain: 'dense_forest' }, 'infantry'));
assert.ok(T.attackMod('mountain', 'armor') < 0);
assert.ok(T.attackMod('grassland', 'motorized') > 0);

// 2) Initial state & army grouping
let preview = null;
for (const seed of ['HL-B6-TEST', 'HL-B6-ALT', 'HL-B2-TEST']) {
  const p = wg.generate({ size: 'standard', factions: 10, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed });
  if (p.factions.some(f => f.ideologyId === 'parliament')) { preview = p; break; }
}
assert.ok(preview);
const S0 = stateApi.create(wg.composeActiveWorld(preview, preview.factions.find(f => f.ideologyId === 'parliament').id, samplePanels));
const pid = S0.playerId;
const me = S0.countries[0];
assert.equal(stateApi.validate(S0).ok, true);
assert.equal(me.armies.length, 2);
assert.deepEqual(Array.from(me.armies, a => a.id), ['army-1', 'army-2']);
for (const a of me.armies) {
  assert.equal('front' in a, false); assert.equal('plan' in a, false);
  const hq = S0.provinces.find(p => p.id === a.hqProvinceId);
  assert.ok(hq && hq.controller === pid);
}
assert.ok(Array.isArray(S0.hydro.rivers));

// legacy plan commands are rejected and do not mutate state
for (const type of ['army.setFront', 'army.setOffensiveLine', 'army.startPlan', 'army.pausePlan', 'army.cancelPlan']) {
  const res = commands.dispatch(clone(S0), { type, countryId: pid, armyId: 'army-1', enemyCountryId: S0.countries[1].id, targetProvinceIds: [] });
  assert.equal(res.ok, false, 'removed command rejected: ' + type);
}

// create / rename / assign / unassign
let S = clone(S0);
let res = commands.dispatch(S, { type: 'army.create', countryId: pid, name: '机动军' });
assert.equal(res.ok, true, JSON.stringify(res));
const newArmyId = res.events[0].armyId;
assert.equal(commands.dispatch(S, { type: 'army.rename', countryId: pid, armyId: newArmyId, name: '突击军' }).ok, true);
const someDiv = me.divisions.find(d => d.armyId !== newArmyId) || me.divisions[0];
assert.equal(commands.dispatch(S, { type: 'army.assignDivision', countryId: pid, armyId: newArmyId, divisionId: someDiv.id }).ok, true);
assert.equal(S.countries[0].divisions.find(d => d.id === someDiv.id).armyId, newArmyId);
assert.equal(commands.dispatch(S, { type: 'army.unassignDivision', countryId: pid, divisionId: someDiv.id }).ok, true);
assert.equal(S.countries[0].divisions.find(d => d.id === someDiv.id).armyId, null);
assert.equal(stateApi.validate(S).ok, true);

// 3) Direct movement, ETA and hold
S = clone(S0);
const home = S.countries[0].divisions[0];
const origin = home.provinceId;
let target = null, targetPath = null;
for (const p of S.provinces) {
  if (p.controller !== pid || p.id === origin) continue;
  const cand = operations.findPath(S, pid, origin, p.id);
  if (cand && cand.length) { target = p; targetPath = cand; break; }
}
assert.ok(target && targetPath, 'own reachable target exists');
const eta = operations.moveHoursForPath(S, S.countries[0], home, targetPath);
res = commands.dispatch(S, { type: 'division.move', countryId: pid, divisionId: home.id, targetProvinceId: target.id });
assert.equal(res.ok, true, JSON.stringify(res));
let moved = S.countries[0].divisions.find(d => d.id === home.id);
assert.equal(moved.order.type, 'move');
assert.equal(moved.order.source, 'manual');
assert.ok(Math.abs(moved.order.progress) < 1e-9);
const seg = operations.orderSegmentInfo(S, pid, moved.id);
assert.ok(seg && seg.fromProvinceId === origin);
failUnchanged(S, { type: 'division.move', countryId: pid, divisionId: moved.id, targetProvinceId: moved.provinceId }, ['division.move.same_province', 'division.move.target_invalid']);
res = commands.dispatch(S, { type: 'division.hold', countryId: pid, divisionId: moved.id });
assert.equal(res.ok, true);
assert.equal(res.events[0].type, 'division.held');
assert.equal(S.countries[0].divisions.find(d => d.id === home.id).order, null);
commands.dispatch(S, { type: 'division.move', countryId: pid, divisionId: home.id, targetProvinceId: target.id });
tickApi.tick(S, Math.min(300, Math.ceil(eta) + 2));
assert.equal(S.countries[0].divisions.find(d => d.id === home.id).provinceId, target.id);
assert.equal(S.countries[0].divisions.find(d => d.id === home.id).order, null);
assert.equal(stateApi.validate(S).ok, true);
const river = S.hydro.rivers[0];
if (river) {
  assert.equal(T.riverCrossingFactor(S, river.a, river.b), T.RIVER.moveCostMult);
  assert.ok(T.riverCrossingFactor(S, river.a, river.b) > 1);
}

const A = clone(S0), B = clone(S0);
commands.dispatch(A, { type: 'division.move', countryId: pid, divisionId: home.id, targetProvinceId: target.id });
commands.dispatch(B, { type: 'division.move', countryId: pid, divisionId: home.id, targetProvinceId: target.id });
tickApi.tick(A, 24); tickApi.tick(B, 24);
assert.equal(json(A), json(B), 'same commands produce identical state');

// 4) Attack gate, diplomacy and direct attack order
S = clone(S0);
const neighbors = operations.neighboringCountries(S, pid);
assert.ok(neighbors.length, 'has neighbor');
const nb = neighbors[0];
const enemyId = nb.countryId;
const borderOwn = nb.provinceIds[0];
const enemyTarget = S.provinces.find(p => p.controller === enemyId && p.adjacent.includes(borderOwn));
assert.ok(enemyTarget);
const atkDiv = S.countries[0].divisions[0];
atkDiv.provinceId = borderOwn;
atkDiv.order = null;
assert.equal(stateApi.validate(S).ok, true);
failUnchanged(S, { type: 'division.attack', countryId: pid, divisionId: atkDiv.id, targetProvinceId: enemyTarget.id }, 'division.attack.not_at_war');
res = commands.dispatch(S, { type: 'diplomacy.declareWar', countryId: pid, targetCountryId: enemyId });
assert.equal(res.ok, true, JSON.stringify(res));
assert.equal(S.countries[0].atWar, true);
res = commands.dispatch(S, { type: 'division.attack', countryId: pid, divisionId: atkDiv.id, targetProvinceId: enemyTarget.id });
assert.equal(res.ok, true, JSON.stringify(res));
assert.equal(res.events[0].type, 'division.attack_ordered');
assert.equal(S.countries[0].divisions[0].order.type, 'attack');
assert.equal(S.countries[0].divisions[0].order.source, 'manual');
assert.equal(stateApi.validate(S).ok, true);

// static: no plan UI or commands remain
for (const rel of ['src/ui/shell.js', 'index.html', 'src/render/map2d.js']) {
  const txt = read(rel);
  for (const bad of ['army.setFront', 'army.setOffensiveLine', 'army.startPlan', 'army.pausePlan', 'army.cancelPlan', 'planPrimary', 'planCancel']) {
    assert.equal(txt.includes(bad), false, rel + ' contains removed plan reference ' + bad);
  }
}
assert.equal(/<script[^>]+src=["']https?:/i.test(html), false);
assert.equal(/\bfetch\s*\(|XMLHttpRequest/.test(read('src/sim/advisor.js') + read('src/sim/operations.js')), false);

console.log('PASS: B6 direct command operations (army grouping, move/hold/attack, 9 terrain costs, plan commands removed, validation & determinism)');
