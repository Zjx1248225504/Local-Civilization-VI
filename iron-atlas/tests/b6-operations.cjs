// B6 automated audit: armies & grouping, front assignment with auto-spread, offensive lines &
// readiness (doctrine cap, recon/engineer rate, disruption), plan start/pause/cancel/blocked,
// hourly movement with terrain/speed, adjacent attack validation (war gate; combat left to B7),
// state validation & determinism.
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
  'src/core/rng.js', 'src/sim/worldgen.js', 'src/sim/politics.js', 'src/sim/resources.js', 'src/sim/research.js',
  'src/sim/construction.js', 'src/sim/production.js', 'src/sim/recruitment.js', 'src/sim/operations.js', 'src/sim/combat.js', 'src/sim/supply.js',
  'src/sim/events.js', 'src/sim/ai.js', 'src/sim/victory.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js'
];
const context = { window: {} };
vm.createContext(context);
for (const rel of files) vm.runInContext(read(rel), context, { filename: rel });
const IA = context.window.IronAtlas;
const rules = IA.data.rules;
const wg = IA.sim.worldgen;
const politics = IA.sim.politics;
const recruitment = IA.sim.recruitment;
const operations = IA.sim.operations;
const stateApi = IA.sim.state;
const tickApi = IA.sim.tick;
const commands = IA.sim.commands;
const samplePanels = IA.data.fixture.panels;
const O = rules.operations;

const clone = S => stateApi.clone(S);
const json = S => JSON.stringify(S);
const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`);
function failUnchanged(S, cmd, expectedCodes) {
  const before = json(S);
  const res = commands.dispatch(S, cmd);
  assert.equal(res.ok, false, 'expected failure for ' + JSON.stringify(cmd));
  const codes = Array.isArray(expectedCodes) ? expectedCodes : [expectedCodes];
  assert.ok(codes.includes(res.code), `expected ${codes.join('/')} got ${res.code} ${JSON.stringify(res.params)}`);
  assert.equal(json(S), before, 'failed command must not mutate S');
  return res;
}
const byIdMap = S => new Map(S.provinces.map(p => [p.id, p]));
function previewBuild(f) { return stateApi.create(wg.composeActiveWorld(preview, f.id, samplePanels)); }
function findFrontInfo(S, c, army, opts) {
  const limit = opts || {};
  for (const nb of operations.neighboringCountries(S, c.id)) {
    if (limit.minBorder && nb.provinceIds.length < limit.minBorder) continue;
    const targetIds = S.provinces
      .filter(p => p.controller === nb.countryId && p.adjacent.some(a => nb.provinceIds.includes(a)))
      .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
      .map(p => p.id);
    if (!targetIds.length) continue;
    if (limit.needSpreadTarget) {
      const borderSet = new Set(nb.provinceIds);
      const target = targetIds.find(tid => {
        const tp = S.provinces.find(p => p.id === tid);
        const adjB = tp.adjacent.filter(x => borderSet.has(x));
        return adjB.length >= 1 && adjB.length < nb.provinceIds.length;
      });
      if (!target) continue;
      return { nb, targetIds, spreadTarget: target };
    }
    return { nb, targetIds };
  }
  return null;
}
function prepFrontLine(S, c, armyId, enemyId, targetIds) {
  assert.equal(commands.dispatch(S, { type: 'army.setFront', countryId: c.id, armyId, enemyCountryId: enemyId }).ok, true);
  const res = commands.dispatch(S, { type: 'army.setOffensiveLine', countryId: c.id, armyId, targetProvinceIds: targetIds });
  assert.equal(res.ok, true, JSON.stringify(res));
  return res;
}

// ── 1. Data table ──────────────────────────────────────────────
assert.ok(Object.isFrozen(rules) && Object.isFrozen(rules.operations), 'operations rules frozen');
assert.equal(O.maxArmies, 8);
assert.equal(O.maxArmyNameLength, 24);
assert.equal(O.moveBaseHours, 24);
assert.deepEqual({ ...O.terrainMoveCost }, { plains: 1, forest: 1.25, hills: 1.5, mountain: 2 });
assert.equal(O.baseReadinessGainPerDay, 20);
assert.equal(O.baseReadinessCap, 70);
assert.equal(O.minReadinessCap, 60);
assert.equal(O.executeThreshold, 60);
assert.equal(O.reconGainBonus, 0.15);
assert.equal(O.engineerGainBonus, 0.15);
assert.equal(O.orderDisruptPenalty, 25);
assert.equal(O.retargetPenalty, 25);
assert.ok(typeof O.attackNote === 'string' && /B7/.test(O.attackNote));
for (const k of ['frontProvinces', 'neighboringCountries', 'findPath', 'divisionSpeed', 'moveHoursForPath', 'moveStatus', 'attackStatus', 'frontStatus', 'offensiveStatus', 'planCaps', 'planInfo', 'divisionPower', 'disruptPlan', 'tickHour']) {
  assert.equal(typeof operations[k], 'function', 'operations API ' + k);
}

// ── 2. Preview & initial state ─────────────────────────────────
let preview = null;
for (const seed of ['HL-B6-TEST', 'HL-B6-ALT', 'HL-B2-TEST']) {
  const p = wg.generate({ size: 'standard', factions: 10, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed });
  if (p.factions.some(f => f.ideologyId === 'parliament')) { preview = p; break; }
}
assert.ok(preview, 'preview world found');
const parlF = preview.factions.find(f => f.ideologyId === 'parliament');
const S0 = previewBuild(parlF);
const pid = S0.playerId;
const me0 = S0.countries[0];
assert.equal(stateApi.validate(S0).ok, true, 'initial B6 state valid');
assert.equal(me0.armies.length, 2);
assert.deepEqual(Array.from(me0.armies, a => a.id), ['army-1', 'army-2']);
assert.equal(me0.armies[0].name, '第1集团军 · 首都卫戍');
assert.equal(me0.armies[1].name, '第2集团军 · 边境守备');
assert.equal(me0.nextArmyId, 3);
for (const a of me0.armies) {
  assert.equal(a.front, null); assert.equal(a.plan, null);
  const hq = S0.provinces.find(p => p.id === a.hqProvinceId);
  assert.ok(hq && hq.controller === pid, 'army hq own controlled');
}
for (const c of S0.countries) {
  assert.ok(Array.isArray(c.armies) && c.armies.length === 2, c.id + ' has 2 armies');
  assert.ok(c.nextArmyId >= 3);
  for (const d of c.divisions) {
    assert.equal(d.order, null, 'initial division idle');
    if (d.armyId != null) assert.ok(c.armies.some(a => a.id === d.armyId), 'division armyId references own army');
  }
}
assert.equal(me0.divisions.filter(d => d.armyId === 'army-1').length, 2);
assert.equal(me0.divisions.filter(d => d.armyId === 'army-2').length, 1);
{
  const info = operations.planInfo(S0, me0, me0.armies[0]);
  assert.equal(info.status, 'none');
  assert.equal(info.readiness, 0);
  assert.equal(info.maxReadiness, 70);
  assert.equal(info.threshold, 60);
  assert.equal(info.engineer, true, 'default infantry has engineer support');
  assert.equal(info.recon, false);
  assert.equal(info.gainPerDay, 23); // 20 * (1 + 0.15 engineer)
  assert.equal(info.divisionCount, 2);
  assert.ok(info.power > 0);
  assert.equal(info.canStart, false);
  assert.equal(info.front, null);
}
{
  const S0b = previewBuild(parlF);
  assert.equal(json(S0), json(S0b), 'state creation deterministic');
}

// ── 3. State validation rejects corrupt B6 fields ──────────────
{
  const bad = (mutator, fragment) => {
    const C = clone(S0);
    mutator(C);
    const v = stateApi.validate(C);
    assert.equal(v.ok, false, 'validate must reject: ' + fragment);
    assert.ok(v.errors.some(e => e.includes(fragment)), `expected error containing ${fragment}, got ${JSON.stringify(v.errors)}`);
  };
  bad(C => { C.countries[0].nextArmyId = 0; }, 'country.nextArmyId');
  bad(C => { C.countries[0].armies = []; }, 'country.armies');
  bad(C => { C.countries[0].armies[1].id = C.countries[0].armies[0].id; }, 'country.army.id');
  bad(C => { C.countries[0].armies[0].name = '   '; }, 'country.army.name');
  bad(C => { C.countries[0].armies[0].name = '甲'.repeat(25); }, 'country.army.name');
  bad(C => { C.countries[0].armies[0].hqProvinceId = 'p-nope'; }, 'country.army.hq');
  bad(C => { C.countries[0].armies[0].front = { enemyCountryId: C.countries[0].id, provinceIds: ['p1'] }; }, 'country.army.front');
  bad(C => { C.countries[0].armies[0].front = { enemyCountryId: C.countries[1].id, provinceIds: [] }; }, 'country.army.front');
  bad(C => { C.countries[0].armies[0].front = { enemyCountryId: C.countries[1].id, provinceIds: ['p-nope'] }; }, 'country.army.front');
  const enemyProv = C => C.provinces.find(p => p.controller !== C.playerId);
  bad(C => { C.countries[0].armies[0].front = { enemyCountryId: C.countries[1].id, provinceIds: [enemyProv(C).id] }; }, 'country.army.front');
  bad(C => { C.countries[0].armies[0].plan = { status: 'preparing', targetProvinceIds: ['p1'], readiness: 0, readinessAcc: 0, blockedReason: null }; }, 'country.plan:');
  const withFront = C => {
    const nb = operations.neighboringCountries(C, C.playerId)[0];
    C.countries[0].armies[0].front = { enemyCountryId: nb.countryId, provinceIds: nb.provinceIds.slice() };
    return nb;
  };
  bad(C => { withFront(C); C.countries[0].armies[0].plan = { status: 'bad', targetProvinceIds: ['p1'], readiness: 0, readinessAcc: 0, blockedReason: null }; }, 'country.plan:');
  bad(C => { withFront(C); C.countries[0].armies[0].plan = { status: 'preparing', targetProvinceIds: [], readiness: 0, readinessAcc: 0, blockedReason: null }; }, 'country.plan.targets');
  bad(C => { withFront(C); C.countries[0].armies[0].plan = { status: 'preparing', targetProvinceIds: ['p6'], readiness: 0, readinessAcc: 0, blockedReason: null }; }, 'country.plan.targets');
  bad(C => { const nb = withFront(C); const en = C.provinces.find(p => p.controller === nb.countryId); C.countries[0].armies[0].plan = { status: 'preparing', targetProvinceIds: [en.id, en.id], readiness: 0, readinessAcc: 0, blockedReason: null }; }, 'country.plan.targets');
  bad(C => { const nb = withFront(C); const en = C.provinces.find(p => p.controller === nb.countryId); C.countries[0].armies[0].plan = { status: 'preparing', targetProvinceIds: [en.id], readiness: 101, readinessAcc: 0, blockedReason: null }; }, 'country.plan.readiness');
  bad(C => { const nb = withFront(C); const en = C.provinces.find(p => p.controller === nb.countryId); C.countries[0].armies[0].plan = { status: 'preparing', targetProvinceIds: [en.id], readiness: 0, readinessAcc: 1.2, blockedReason: null }; }, 'country.plan.acc');
  bad(C => { const nb = withFront(C); const en = C.provinces.find(p => p.controller === nb.countryId); C.countries[0].armies[0].plan = { status: 'preparing', targetProvinceIds: [en.id], readiness: 0, readinessAcc: 0, blockedReason: 99 }; }, 'country.plan.blocked');
  bad(C => { C.countries[0].divisions[0].armyId = 'army-99'; }, 'country.division.armyRef');
  bad(C => { delete C.countries[0].divisions[0].order; }, 'country.division.order');
  bad(C => { C.countries[0].divisions[0].order = { type: 'bad', targetProvinceId: 'p3', source: 'manual' }; }, 'country.division.order');
  bad(C => { C.countries[0].divisions[0].order = { type: 'move', targetProvinceId: 'p3', path: [], progress: 0, source: 'manual' }; }, 'country.division.order');
  bad(C => { C.countries[0].divisions[0].order = { type: 'move', targetProvinceId: 'p3', path: ['p3'], progress: -1, source: 'manual' }; }, 'country.division.order');
  bad(C => { C.countries[0].divisions[0].order = { type: 'move', targetProvinceId: 'p3', path: ['p1'], progress: 0, source: 'manual' }; }, 'country.division.order');
  bad(C => { const en = C.provinces.find(p => p.controller !== C.playerId); C.countries[0].divisions[0].order = { type: 'move', targetProvinceId: en.id, path: [en.id], progress: 0, source: 'manual' }; }, 'country.division.order');
  bad(C => { C.countries[0].divisions[0].order = { type: 'attack', targetProvinceId: C.countries[0].divisions[0].provinceId, source: 'manual' }; }, 'country.division.order');
  bad(C => { C.countries[0].divisions[0].order = { type: 'attack', targetProvinceId: 'p3', source: 'bad' }; }, 'country.division.order');
}

// ── 4. Movement: pathfinding, order, hourly terrain/speed progress ──
{
  const S = clone(S0);
  const c = S.countries[0];
  const d = c.divisions[0];
  const byId = byIdMap(S);
  // find an own-controlled target at path distance >= 2
  let target = null, path = null;
  for (const p of S.provinces) {
    if (p.controller !== c.id) continue;
    const pp = operations.findPath(S, c.id, d.provinceId, p.id);
    if (pp && pp.length >= 2) { target = p; path = pp; break; }
  }
  assert.ok(target, 'own province at graph distance >= 2');
  const sp = recruitment.templateStats(c, recruitment.findTemplate(c, d.templateId, d.templateVersion));
  const speed = sp.speed;
  assert.equal(operations.divisionSpeed(c, d), speed);
  let expHours = 0;
  for (const id of path) expHours += (O.terrainMoveCost[byId.get(id).terrain] || 1) * O.moveBaseHours / speed;
  expHours = Math.round((expHours + 1e-9) * 1000) / 1000;
  const st = operations.moveStatus(S, pid, d.id, target.id);
  assert.equal(st.available, true, st.reason);
  assert.deepEqual(Array.from(st.path), Array.from(path));
  approx(st.etaHours, expHours, 1e-6);

  // invalid movements leave S untouched
  failUnchanged(S, { type: 'division.move', countryId: 'nope', divisionId: d.id, targetProvinceId: target.id }, 'country');
  failUnchanged(S, { type: 'division.move', countryId: pid, divisionId: 'd99', targetProvinceId: target.id }, 'division.unknown');
  failUnchanged(S, { type: 'division.move', countryId: pid, divisionId: d.id, targetProvinceId: d.provinceId }, 'division.move.same_province');
  const enemyP = S.provinces.find(p => p.controller !== c.id);
  failUnchanged(S, { type: 'division.move', countryId: pid, divisionId: d.id, targetProvinceId: enemyP.id }, 'division.move.target_invalid');
  failUnchanged(S, { type: 'division.move', countryId: pid, divisionId: d.id, targetProvinceId: 'p-nope' }, 'division.move.target_invalid');
  // disconnected own-controlled province -> no_path
  const D = clone(S0);
  const playerControlled = new Set(D.provinces.filter(p => p.controller === D.playerId).map(p => p.id));
  const remote = D.provinces.find(p => p.owner !== D.playerId && (p.adjacent || []).every(nb => !playerControlled.has(nb)));
  if (remote) {
    remote.controller = D.playerId;
    const dd = D.countries[0].divisions[0];
    const stNo = operations.moveStatus(D, D.playerId, dd.id, remote.id);
    assert.equal(stNo.code, 'division.move.no_path');
    failUnchanged(D, { type: 'division.move', countryId: D.playerId, divisionId: dd.id, targetProvinceId: remote.id }, 'division.move.no_path');
  }
  // issue move command
  const r = commands.dispatch(S, { type: 'division.move', countryId: pid, divisionId: d.id, targetProvinceId: target.id });
  assert.equal(r.ok, true, JSON.stringify(r));
  const ev = r.events[0];
  assert.equal(ev.type, 'division.move_ordered');
  assert.equal(ev.divisionId, d.id);
  assert.equal(ev.targetProvinceId, target.id);
  assert.deepEqual(Array.from(ev.path), Array.from(path));
  approx(ev.etaHours, expHours, 1e-6);
  assert.equal(ev.speed, speed);
  assert.equal(ev.source, 'manual');
  assert.equal(ev.planDisrupted, null);
  assert.equal(d.order.type, 'move');
  assert.equal(d.order.targetProvinceId, target.id);
  assert.deepEqual(Array.from(d.order.path), Array.from(path));
  assert.equal(d.order.source, 'manual');
  assert.equal(d.order.progress, 0);
  assert.equal(d.provinceId, S0.countries[0].divisions[0].provinceId, 'movement does not teleport');
  assert.equal(stateApi.validate(S).ok, true, 'valid moving state');
  // duplicate command is a no-op (no reset of progress, no disruption)
  tickApi.tick(S, 1);
  const progBefore = d.order.progress;
  const beforeDup = json(S);
  const rDup = commands.dispatch(S, { type: 'division.move', countryId: pid, divisionId: d.id, targetProvinceId: target.id });
  assert.equal(rDup.ok, true); assert.equal(rDup.events.length, 0);
  assert.equal(json(S), beforeDup, 'duplicate move order leaves S untouched');
  assert.equal(d.order.progress, progBefore);
  // hourly progress: first edge requires terrainCost*24/speed hours
  const pathIds = Array.from(path);
  const firstId = pathIds[0];
  const firstNeed = (O.terrainMoveCost[byId.get(firstId).terrain] || 1) * O.moveBaseHours / speed;
  let hours = 1; // already ticked 1 hour
  let arrivals = 0;
  let guard = 0;
  let edgeIdx = 0;
  while (d.order && guard < 200) {
    const beforeProv = d.provinceId;
    const evs = tickApi.tick(S, 1);
    hours++; guard++;
    const arr = evs.filter(e => e.type === 'division.arrived' && e.countryId === pid && e.divisionId === d.id);
    arrivals += arr.length;
    if (d.provinceId !== beforeProv) {
      edgeIdx++;
      assert.equal(d.provinceId, pathIds[edgeIdx - 1], 'province advances along path order');
    }
    if (hours === Math.ceil(firstNeed - 1e-9) && firstNeed > 1) {
      assert.equal(d.provinceId, firstId, 'first edge completes at expected hour');
    }
  }
  assert.equal(edgeIdx, pathIds.length, 'traversed every path edge');
  assert.ok(guard < 200, 'movement finished');
  assert.equal(arrivals >= 1, true, 'arrival event emitted');
  assert.equal(d.provinceId, target.id, 'division arrived at target');
  assert.equal(d.order, null);
  approx(hours, Math.ceil(expHours - 1e-9), 1e-9);
  assert.equal(stateApi.validate(S).ok, true, 'valid after arrival');
  // no more movement events after arrival
  const evsAfter = tickApi.tick(S, 5);
  assert.equal(evsAfter.filter(e => e.type === 'division.arrived').length, 0);
}

// ── 5. Army create/rename/assign/unassign & disruption ─────────
{
  const S = clone(S0);
  const c = S.countries[0];
  const baseArmies = c.armies.length;
  failUnchanged(S, { type: 'army.create', countryId: 'nope', name: 'X' }, 'country');
  for (const badName of ['', '   ', '甲'.repeat(25), 42]) {
    failUnchanged(S, { type: 'army.create', countryId: pid, name: badName }, 'army.name.invalid');
  }
  failUnchanged(S, { type: 'army.rename', countryId: pid, armyId: 'army-1', name: '' }, 'army.name.invalid');
  failUnchanged(S, { type: 'army.rename', countryId: pid, armyId: 'army-99', name: 'X' }, 'army.unknown');
  const rNew = commands.dispatch(S, { type: 'army.create', countryId: pid, name: '突击集群' });
  assert.equal(rNew.ok, true, JSON.stringify(rNew));
  const evNew = rNew.events[0];
  assert.equal(evNew.type, 'army.created');
  assert.equal(evNew.armyId, 'army-3'); assert.equal(evNew.name, '突击集群');
  assert.equal(evNew.hqProvinceId, c.capital);
  assert.equal(c.armies.length, baseArmies + 1);
  assert.equal(c.nextArmyId, 4);
  assert.deepEqual({ ...c.armies[2] }, { id: 'army-3', name: '突击集群', hqProvinceId: c.capital, front: null, plan: null });
  assert.equal(stateApi.validate(S).ok, true);
  const rDef = commands.dispatch(S, { type: 'army.create', countryId: pid });
  assert.equal(rDef.ok, true);
  assert.equal(rDef.events[0].armyId, 'army-4');
  assert.equal(rDef.events[0].name, '第4集团军');
  assert.equal(stateApi.validate(S).ok, true);
  const rRen = commands.dispatch(S, { type: 'army.rename', countryId: pid, armyId: 'army-3', name: '北线集群' });
  assert.equal(rRen.ok, true);
  assert.equal(rRen.events[0].from, '突击集群'); assert.equal(rRen.events[0].to, '北线集群');
  assert.equal(c.armies.find(a => a.id === 'army-3').name, '北线集群');
  const beforeRenSame = json(S);
  const rSame = commands.dispatch(S, { type: 'army.rename', countryId: pid, armyId: 'army-3', name: '北线集群' });
  assert.equal(rSame.ok, true); assert.equal(rSame.events.length, 0);
  assert.equal(json(S), beforeRenSame);
  // max armies 8
  while (c.armies.length < O.maxArmies) assert.equal(commands.dispatch(S, { type: 'army.create', countryId: pid }).ok, true);
  assert.equal(c.armies.length, O.maxArmies);
  failUnchanged(S, { type: 'army.create', countryId: pid, name: '第九集团军' }, 'army.limit');
  assert.equal(stateApi.validate(S).ok, true);

  // assign / unassign / plan disruption
  const A = clone(S0);
  const ac = A.countries[0];
  const d3 = ac.divisions[2]; // army-2
  assert.equal(d3.armyId, 'army-2');
  assert.equal(commands.dispatch(A, { type: 'army.create', countryId: pid, name: '预备队' }).ok, true);
  assert.equal(stateApi.validate(A).ok, true);
  // failure cases
  failUnchanged(A, { type: 'army.assignDivision', countryId: pid, armyId: 'army-99', divisionId: d3.id }, 'army.unknown');
  failUnchanged(A, { type: 'army.assignDivision', countryId: pid, armyId: 'army-3', divisionId: 'd99' }, 'division.unknown');
  failUnchanged(A, { type: 'army.unassignDivision', countryId: pid, divisionId: 'd99' }, 'division.unknown');
  // no-op same army
  const rNoop = commands.dispatch(A, { type: 'army.assignDivision', countryId: pid, armyId: 'army-2', divisionId: d3.id });
  assert.equal(rNoop.ok, true); assert.equal(rNoop.events.length, 0);
  // integrate plan then assigning away disrupts old army plan
  const nbInfo = operations.neighboringCountries(A, pid)[0];
  assert.ok(nbInfo);
  assert.equal(commands.dispatch(A, { type: 'army.setFront', countryId: pid, armyId: 'army-2', enemyCountryId: nbInfo.countryId }).ok, true);
  const targets2 = A.provinces.filter(p => p.controller === nbInfo.countryId && p.adjacent.some(x => nbInfo.provinceIds.includes(x))).map(p => p.id).sort();
  assert.ok(targets2.length > 0);
  assert.equal(commands.dispatch(A, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-2', targetProvinceIds: targets2.slice(0, 2) }).ok, true);
  // advance until readiness >= 60 then start plan, then reassign one division
  tickApi.tick(A, 72);
  const army2 = ac.armies.find(a => a.id === 'army-2');
  assert.ok(army2.plan.readiness >= 60, 'plan prepared for disruption test');
  const startRes = commands.dispatch(A, { type: 'army.startPlan', countryId: pid, armyId: 'army-2' });
  assert.equal(startRes.ok, true, JSON.stringify(startRes));
  const readBefore = army2.plan.readiness;
  const rAsg = commands.dispatch(A, { type: 'army.assignDivision', countryId: pid, armyId: 'army-3', divisionId: d3.id });
  assert.equal(rAsg.ok, true, JSON.stringify(rAsg));
  assert.equal(d3.armyId, 'army-3');
  assert.equal(rAsg.events[0].type, 'army.divisionAssigned');
  assert.equal(rAsg.events[0].fromArmyId, 'army-2'); assert.equal(rAsg.events[0].toArmyId, 'army-3');
  const dis = rAsg.events.find(e => e.type === 'plan.disrupted');
  assert.ok(dis, 'reassignment disrupts plan');
  assert.equal(dis.readinessBefore, readBefore);
  assert.equal(dis.readinessAfter, Math.max(0, readBefore - O.orderDisruptPenalty));
  assert.equal(dis.statusBefore, 'executing'); assert.equal(dis.statusAfter, 'paused');
  assert.equal(army2.plan.status, 'paused');
  assert.equal(army2.plan.readiness, dis.readinessAfter);
  assert.equal(stateApi.validate(A).ok, true);
  // unassign to reserve pool
  const rUn = commands.dispatch(A, { type: 'army.unassignDivision', countryId: pid, divisionId: d3.id });
  assert.equal(rUn.ok, true);
  assert.equal(rUn.events[0].type, 'army.divisionAssigned');
  assert.equal(rUn.events[0].fromArmyId, 'army-3'); assert.equal(rUn.events[0].toArmyId, null);
  assert.equal(d3.armyId, null);
  const rUn2 = commands.dispatch(A, { type: 'army.unassignDivision', countryId: pid, divisionId: d3.id });
  assert.equal(rUn2.ok, true); assert.equal(rUn2.events.length, 0);
  assert.equal(stateApi.validate(A).ok, true);
}

// ── 6. Front assignment, auto-spread & clearing ────────────────
let FRONT = null;
{
  const S = clone(S0);
  const c = S.countries[0];
  const army = c.armies[0];
  const info = findFrontInfo(S, c, army);
  assert.ok(info, 'player has a bordering country');
  FRONT = info;
  const nb = info.nb;
  assert.deepEqual(Array.from(operations.frontProvinces(S, c.id, nb.countryId)), Array.from(nb.provinceIds));
  // failures
  failUnchanged(S, { type: 'army.setFront', countryId: pid, armyId: 'army-99', enemyCountryId: nb.countryId }, 'army.unknown');
  failUnchanged(S, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: c.id }, 'army.front.enemy.invalid');
  failUnchanged(S, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: 'nope' }, 'army.front.enemy.invalid');
  const nbIds = new Set(operations.neighboringCountries(S, c.id).map(x => x.countryId));
  const noBorder = S.countries.find(x => x.id !== c.id && !nbIds.has(x.id));
  if (noBorder) failUnchanged(S, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: noBorder.id }, 'army.front.no_border');
  // set front
  const r = commands.dispatch(S, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: nb.countryId });
  assert.equal(r.ok, true, JSON.stringify(r));
  const ev = r.events[0];
  assert.equal(ev.type, 'army.frontSet');
  assert.equal(ev.enemyCountryId, nb.countryId);
  assert.deepEqual(Array.from(ev.provinceIds), Array.from(nb.provinceIds));
  assert.equal(ev.planCleared, false);
  assert.deepEqual({ enemyCountryId: army.front.enemyCountryId, provinceIds: Array.from(army.front.provinceIds) }, { enemyCountryId: nb.countryId, provinceIds: Array.from(nb.provinceIds) });
  // auto spread: each army division assigned a front province with least occupancy
  const divs = c.divisions.filter(d => d.armyId === 'army-1');
  assert.equal(ev.spread.length, divs.length);
  const targets = Array.from(ev.spread, x => x.targetProvinceId);
  const border = nb.provinceIds;
  // first divisions fill border in order (least occupancy)
  for (let i = 0; i < divs.length; i++) assert.ok(border.includes(targets[i]));
  const counts = {};
  for (const t of targets) counts[t] = (counts[t] || 0) + 1;
  for (const b of border) {
    if (counts[b] === undefined) continue;
    assert.ok(counts[b] <= Math.ceil(divs.length / border.length) + 1);
  }
  for (const sp of ev.spread) {
    const d = c.divisions.find(x => x.id === sp.divisionId);
    if (sp.alreadyThere) { assert.equal(d.provinceId, sp.targetProvinceId); assert.equal(d.order, null); }
    else { assert.ok(sp.path && sp.path.length >= 1); assert.equal(d.order.type, 'move'); assert.equal(d.order.source, 'front'); assert.equal(d.order.targetProvinceId, sp.targetProvinceId); assert.deepEqual(Array.from(d.order.path), Array.from(sp.path)); }
  }
  assert.equal(stateApi.validate(S).ok, true);
  // same front again -> no-op
  const beforeSame = json(S);
  const rSame = commands.dispatch(S, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: nb.countryId });
  assert.equal(rSame.ok, true); assert.equal(rSame.events.length, 0);
  assert.equal(json(S), beforeSame);
  // advance until army divisions arrive on front provinces
  tickApi.tick(S, 60);
  for (const d of c.divisions.filter(x => x.armyId === 'army-1')) {
    assert.ok(army.front.provinceIds.includes(d.provinceId), 'division spread onto front province');
    assert.equal(d.order, null, 'front move orders completed');
  }
  assert.equal(stateApi.validate(S).ok, true);
  // clearing front clears plan + orders
  const enemyTargets = S.provinces.filter(p => p.controller === nb.countryId && p.adjacent.some(x => army.front.provinceIds.includes(x))).map(p => p.id).sort();
  assert.ok(enemyTargets.length > 0);
  assert.equal(commands.dispatch(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: enemyTargets.slice(0, 1) }).ok, true);
  const rClear = commands.dispatch(S, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: null });
  assert.equal(rClear.ok, true);
  assert.equal(rClear.events[0].type, 'army.frontCleared');
  assert.equal(rClear.events[0].planCleared, true);
  assert.equal(army.front, null); assert.equal(army.plan, null);
  const rClear2 = commands.dispatch(S, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: null });
  assert.equal(rClear2.ok, true); assert.equal(rClear2.events.length, 0);
  assert.equal(stateApi.validate(S).ok, true);
}

// ── 7. Offensive line validation & readiness/caps/disruption ───
{
  const S = clone(S0);
  const c = S.countries[0];
  const army = c.armies[0];
  const info = FRONT;
  const nb = info.nb;
  const targets = info.targetIds;
  // no front -> failure
  failUnchanged(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: targets.slice(0, 2) }, 'army.front.missing');
  assert.equal(commands.dispatch(S, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: nb.countryId }).ok, true);
  // invalid targets
  failUnchanged(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: [] }, 'plan.targets.invalid');
  failUnchanged(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: [targets[0], targets[0]] }, 'plan.targets.invalid');
  failUnchanged(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: ['p-nope'] }, 'plan.targets.invalid');
  failUnchanged(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: [c.capital] }, 'plan.targets.invalid');
  // enemy province not adjacent to front
  const farEnemy = S.provinces.find(p => p.controller === nb.countryId && !p.adjacent.some(x => nb.provinceIds.includes(x)));
  if (farEnemy) failUnchanged(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: [farEnemy.id] }, 'plan.targets.invalid');
  failUnchanged(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-99', targetProvinceIds: [targets[0]] }, 'army.unknown');
  // create line (2 targets, sorted)
  const chosen = targets.slice(0, 2).reverse();
  const r = commands.dispatch(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: chosen });
  assert.equal(r.ok, true, JSON.stringify(r));
  const ev = r.events[0];
  assert.equal(ev.type, 'plan.updated'); assert.equal(ev.created, true);
  assert.deepEqual(Array.from(ev.targetProvinceIds), Array.from(targets).slice(0, 2));
  assert.equal(ev.readinessBefore, 0); assert.equal(ev.readinessAfter, 0);
  assert.equal(ev.maxReadiness, 70); assert.equal(ev.threshold, 60);
  assert.equal(ev.gainPerDay, 23);
  assert.equal(army.plan.status, 'preparing'); assert.equal(army.plan.readiness, 0);
  assert.equal(stateApi.validate(S).ok, true);
  // same targets no-op
  const beforeSame = json(S);
  const rSame = commands.dispatch(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: targets.slice(0, 2) });
  assert.equal(rSame.ok, true); assert.equal(rSame.events.length, 0);
  assert.equal(json(S), beforeSame);

  // readiness accumulates hourly: 1h partial, 24h = floor(gain), cap at 70
  const caps = operations.planCaps(c, army);
  approx(caps.gainPerDay, 23, 1e-9);
  approx(caps.gainPerHour, 23 / 24, 1e-9);
  tickApi.tick(S, 1);
  assert.equal(army.plan.readiness, 0, 'not enough for 1 point after 1h at 23/day');
  assert.ok(army.plan.readinessAcc > 0.9);
  tickApi.tick(S, 23);
  assert.equal(army.plan.readiness, 23, 'after 24h gain 23');
  approx(army.plan.readinessAcc, 0, 1e-6);
  tickApi.tick(S, 48);
  assert.equal(army.plan.readiness, 69, 'after 72h gain 69');
  tickApi.tick(S, 24);
  assert.equal(army.plan.readiness, 70, 'capped at base cap 70');
  assert.equal(army.plan.readinessAcc, 0);
  tickApi.tick(S, 24);
  assert.equal(army.plan.readiness, 70, 'stays capped');
  assert.equal(stateApi.validate(S).ok, true, 'valid after readiness accumulation');

  // retarget reduces readiness by 25 and returns to preparing
  const altTarget = targets[2] || targets[0];
  assert.notEqual(altTarget, targets[0]);
  const rRet = commands.dispatch(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: [altTarget] });
  assert.equal(rRet.ok, true);
  const evRet = rRet.events[0];
  assert.equal(evRet.created, false);
  assert.equal(evRet.readinessBefore, 70); assert.equal(evRet.readinessAfter, 45);
  assert.equal(evRet.penalty, O.retargetPenalty);
  assert.deepEqual(Array.from(evRet.previousTargets), Array.from(targets).slice(0, 2));
  assert.deepEqual(Array.from(army.plan.targetProvinceIds), [altTarget]);
  assert.equal(army.plan.status, 'preparing');
  assert.equal(army.plan.readiness, 45);
  assert.equal(army.plan.readinessAcc, 0);
  assert.equal(stateApi.validate(S).ok, true);

  // manual move of an army division disrupts readiness by 25
  const div = c.divisions.find(d => d.armyId === 'army-1');
  const ownTarget = S.provinces.find(p => p.controller === c.id && p.id !== div.provinceId && operations.findPath(S, c.id, div.provinceId, p.id));
  assert.ok(ownTarget);
  const rMove = commands.dispatch(S, { type: 'division.move', countryId: pid, divisionId: div.id, targetProvinceId: ownTarget.id });
  assert.equal(rMove.ok, true, JSON.stringify(rMove));
  const evM = rMove.events.find(e => e.type === 'division.move_ordered');
  const dis = rMove.events.find(e => e.type === 'plan.disrupted');
  assert.ok(dis, 'manual move disrupts plan');
  assert.equal(evM.planDisrupted.armyId, 'army-1');
  assert.equal(evM.planDisrupted.readinessBefore, 45);
  assert.equal(evM.planDisrupted.readinessAfter, 20);
  assert.equal(army.plan.readiness, 20);
  assert.equal(army.plan.status, 'preparing');
  assert.equal(stateApi.validate(S).ok, true);
  // advance & start plan; manual order while executing pauses plan and reduces readiness
  tickApi.tick(S, 96); // +92 -> cap 70
  assert.equal(army.plan.readiness, 70);
  const rStart = commands.dispatch(S, { type: 'army.startPlan', countryId: pid, armyId: 'army-1' });
  assert.equal(rStart.ok, true, JSON.stringify(rStart));
  assert.equal(army.plan.status, 'executing');
  tickApi.tick(S, 1); // may issue plan orders / blocked reason
  assert.ok(army.plan.blockedReason && /未宣战/.test(army.plan.blockedReason), 'unblocked war gate reason');
  const div2 = c.divisions.find(d => d.id !== div.id && d.armyId === 'army-1');
  assert.ok(div2);
  const target2 = S.provinces.find(p => p.controller === c.id && p.id !== div2.provinceId && operations.findPath(S, c.id, div2.provinceId, p.id));
  const readBefore2 = army.plan.readiness;
  const rMove2 = commands.dispatch(S, { type: 'division.move', countryId: pid, divisionId: div2.id, targetProvinceId: target2.id });
  assert.equal(rMove2.ok, true, JSON.stringify(rMove2));
  const dis2 = rMove2.events.find(e => e.type === 'plan.disrupted');
  assert.ok(dis2);
  assert.equal(dis2.statusBefore, 'executing'); assert.equal(dis2.statusAfter, 'paused');
  assert.equal(dis2.readinessBefore, readBefore2);
  assert.equal(dis2.readinessAfter, Math.max(0, readBefore2 - O.orderDisruptPenalty));
  assert.equal(army.plan.status, 'paused');
  assert.equal(army.plan.readiness, dis2.readinessAfter);
  assert.equal(stateApi.validate(S).ok, true);
  // planningBonus raises readiness cap (doc_planning .05 + doc_mobile .05 + doc_grand .10 = .20 => cap 90)
  const T = clone(S0);
  const tc = T.countries[0];
  tc.research.completed = ['doc_planning', 'doc_mobile', 'doc_firepower', 'doc_logistics', 'doc_defense', 'doc_grand'];
  assert.equal(stateApi.validate(T).ok, true, 'doctrine tech state valid');
  const tarmy = tc.armies[0];
  const nbId = operations.neighboringCountries(T, pid)[0].countryId;
  assert.equal(commands.dispatch(T, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: nbId }).ok, true);
  const tTargets = T.provinces.filter(p => p.controller === nbId && p.adjacent.some(x => tarmy.front.provinceIds.includes(x))).map(p => p.id).sort();
  assert.equal(commands.dispatch(T, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: tTargets.slice(0, 1) }).ok, true);
  const tCaps = operations.planCaps(tc, tarmy);
  approx(tCaps.planningBonus, 0.20, 1e-9);
  assert.equal(tCaps.maxReadiness, 90, 'cap 70 + 20 doctrine');
  tickApi.tick(T, 24 * 6);
  assert.equal(tarmy.plan.readiness, 90, 'reaches doctrine cap 90');
  assert.equal(operations.planInfo(T, tc, tarmy).maxReadiness, 90);
  // recon + engineer support rate (armor template has recon+engineer+hospital)
  const R = clone(S0);
  const rc = R.countries[0];
  rc.equipment.armor = 16; rc.equipment.truck = 5; rc.equipment.infantry = 25; rc.equipment.support = 17;
  assert.equal(stateApi.validate(R).ok, true, 'fixture equipment for armor recruitment valid');
  assert.equal(commands.dispatch(R, { type: 'training.enqueue', countryId: pid, templateId: 'armor', count: 1, targetProvinceId: rc.capital }).ok, true);
  tickApi.tick(R, 18 + 10 * 24); // 11 daily settlements from clock 6? 18 + 10*24 = 258 => clock 264 = 11 days
  const armorDiv = rc.divisions.find(d => d.templateId === 'armor');
  assert.ok(armorDiv, 'armor division trained');
  assert.equal(commands.dispatch(R, { type: 'army.create', countryId: pid, name: '装甲集群' }).ok, true);
  const rArmy = rc.armies.find(a => a.name === '装甲集群');
  assert.equal(commands.dispatch(R, { type: 'army.assignDivision', countryId: pid, armyId: rArmy.id, divisionId: armorDiv.id }).ok, true);
  const rNb = operations.neighboringCountries(R, pid)[0].countryId;
  assert.equal(commands.dispatch(R, { type: 'army.setFront', countryId: pid, armyId: rArmy.id, enemyCountryId: rNb }).ok, true);
  const rTargets = R.provinces.filter(p => p.controller === rNb && p.adjacent.some(x => rArmy.front.provinceIds.includes(x))).map(p => p.id).sort();
  assert.equal(commands.dispatch(R, { type: 'army.setOffensiveLine', countryId: pid, armyId: rArmy.id, targetProvinceIds: rTargets.slice(0, 1) }).ok, true);
  const rCaps = operations.planCaps(rc, rArmy);
  assert.equal(rCaps.recon, true); assert.equal(rCaps.engineer, true);
  approx(rCaps.rateMult, 1.30, 1e-9);
  approx(rCaps.gainPerDay, 26, 1e-9);
  tickApi.tick(R, 24);
  assert.equal(rArmy.plan.readiness, 26, 'recon+engineer rate 26/day');
  { const vr = stateApi.validate(R); assert.equal(vr.ok, true, JSON.stringify(vr.errors)); }
}

// ── 8. Plan start/pause/cancel, blocked & execution with war ───
{
  const S = clone(S0);
  const c = S.countries[0];
  const army = c.armies[0];
  // no plan failures
  failUnchanged(S, { type: 'army.startPlan', countryId: pid, armyId: 'army-1' }, 'plan.none');
  failUnchanged(S, { type: 'army.pausePlan', countryId: pid, armyId: 'army-1' }, 'plan.none');
  failUnchanged(S, { type: 'army.cancelPlan', countryId: pid, armyId: 'army-1' }, 'plan.none');
  failUnchanged(S, { type: 'army.startPlan', countryId: pid, armyId: 'army-99' }, 'army.unknown');
  failUnchanged(S, { type: 'army.startPlan', countryId: 'nope', armyId: 'army-1' }, 'country');
  // set front/line, not ready
  const nb = operations.neighboringCountries(S, pid)[0];
  assert.equal(commands.dispatch(S, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: nb.countryId }).ok, true);
  const targets = S.provinces.filter(p => p.controller === nb.countryId && p.adjacent.some(x => army.front.provinceIds.includes(x))).map(p => p.id).sort();
  assert.equal(commands.dispatch(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: targets.slice(0, 2) }).ok, true);
  const rNotReady = failUnchanged(S, { type: 'army.startPlan', countryId: pid, armyId: 'army-1' }, 'plan.not_ready');
  assert.equal(rNotReady.params.required, 60); assert.equal(rNotReady.params.current, 0);
  failUnchanged(S, { type: 'army.pausePlan', countryId: pid, armyId: 'army-1' }, 'plan.not_executing');
  // advance to readiness >= 60 (3 days = 69)
  tickApi.tick(S, 72);
  assert.equal(army.plan.readiness, 69);
  const rStart = commands.dispatch(S, { type: 'army.startPlan', countryId: pid, armyId: 'army-1' });
  assert.equal(rStart.ok, true, JSON.stringify(rStart));
  assert.equal(rStart.events[0].type, 'plan.started');
  assert.equal(rStart.events[0].resumed, false);
  assert.equal(rStart.events[0].readiness, 69);
  assert.equal(army.plan.status, 'executing');
  failUnchanged(S, { type: 'army.startPlan', countryId: pid, armyId: 'army-1' }, 'plan.already_executing');
  // executing without war -> blocked reason event once; no attack orders
  const ev1 = tickApi.tick(S, 1);
  const blockedEv = ev1.find(e => e.type === 'plan.blocked' && e.armyId === 'army-1');
  assert.ok(blockedEv, 'plan.blocked emitted');
  assert.ok(/未宣战/.test(blockedEv.blockedReason));
  assert.ok(/B7/.test(blockedEv.blockedReason));
  assert.equal(army.plan.blockedReason, blockedEv.blockedReason);
  assert.equal(c.divisions.filter(d => d.order && d.order.type === 'attack').length, 0, 'no attack orders before war');
  const ev2 = tickApi.tick(S, 1);
  assert.equal(ev2.filter(e => e.type === 'plan.blocked').length, 0, 'blocked event only on transition');
  // readiness frozen while executing
  tickApi.tick(S, 24);
  assert.equal(army.plan.readiness, 69, 'executing does not accumulate readiness');
  // pause clears plan-sourced orders and freezes readiness
  const rPause = commands.dispatch(S, { type: 'army.pausePlan', countryId: pid, armyId: 'army-1' });
  assert.equal(rPause.ok, true);
  assert.equal(rPause.events[0].type, 'plan.paused');
  assert.equal(army.plan.status, 'paused'); assert.equal(army.plan.blockedReason, null);
  assert.equal(c.divisions.filter(d => d.armyId === 'army-1' && d.order && d.order.source === 'plan').length, 0, 'plan orders cleared on pause');
  failUnchanged(S, { type: 'army.pausePlan', countryId: pid, armyId: 'army-1' }, 'plan.not_executing');
  const pauseRead = army.plan.readiness;
  tickApi.tick(S, 48);
  assert.equal(army.plan.readiness, pauseRead, 'paused readiness frozen');
  // resume (readiness >= threshold)
  const rResume = commands.dispatch(S, { type: 'army.startPlan', countryId: pid, armyId: 'army-1' });
  assert.equal(rResume.ok, true);
  assert.equal(rResume.events[0].resumed, true);
  assert.equal(army.plan.status, 'executing');
  // cancel clears plan and plan orders
  tickApi.tick(S, 1);
  const rCancel = commands.dispatch(S, { type: 'army.cancelPlan', countryId: pid, armyId: 'army-1' });
  assert.equal(rCancel.ok, true);
  assert.equal(rCancel.events[0].type, 'plan.canceled');
  assert.equal(army.plan, null);
  assert.equal(c.divisions.filter(d => d.armyId === 'army-1' && d.order && d.order.source === 'plan').length, 0);
  // front remains after cancel
  assert.ok(army.front);
  assert.equal(stateApi.validate(S).ok, true);

  // execution with atWar=true fixture: plan attack orders issued via same command path
  const W = clone(S0);
  const wc = W.countries[0];
  wc.atWar = true;
  assert.equal(stateApi.validate(W).ok, true, 'atWar fixture state valid');
  const warmy = wc.armies[0];
  const wnb = operations.neighboringCountries(W, pid)[0];
  assert.equal(commands.dispatch(W, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: wnb.countryId }).ok, true);
  tickApi.tick(W, 48); // spread onto front provinces
  const wTargets = W.provinces.filter(p => p.controller === wnb.countryId && p.adjacent.some(x => warmy.front.provinceIds.includes(x))).map(p => p.id).sort();
  assert.equal(commands.dispatch(W, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: wTargets }).ok, true);
  // targets include all adjacent provinces; every division on a front province adjacent to some target? ensure at least one:
  tickApi.tick(W, 72);
  assert.ok(warmy.plan.readiness >= 60);
  assert.equal(commands.dispatch(W, { type: 'army.startPlan', countryId: pid, armyId: 'army-1' }).ok, true);
  const evWar = tickApi.tick(W, 1);
  const atk = evWar.find(e => e.type === 'division.attack_ordered' && e.source === 'plan');
  assert.ok(atk, 'plan issues attack order when at war');
  assert.ok(wTargets.includes(atk.targetProvinceId));
  assert.ok(/B7/.test(atk.note || ''));
  assert.equal(warmy.plan.blockedReason, null);
  const attacker = wc.divisions.find(d => d.id === atk.divisionId);
  // B7 resolves the attack during the same tick: either a battle starts (attack order persists) or an undefended province is captured at once
  const battleEv = evWar.find(e => e.type === 'battle.started' && e.provinceId === atk.targetProvinceId);
  const capEv = evWar.find(e => e.type === 'province.captured' && e.provinceId === atk.targetProvinceId);
  assert.ok(battleEv || capEv, 'attack order leads to battle or capture under B7');
  if (battleEv) { assert.equal(attacker.order.type, 'attack'); assert.equal(attacker.order.source, 'plan'); }
  if (capEv) { assert.equal(attacker.provinceId, atk.targetProvinceId); assert.equal(attacker.order, null); }
  const evWar2 = tickApi.tick(W, 5);
  assert.equal(stateApi.validate(W).ok, true);
  // manual attack command requires war
  failUnchanged(S0, { type: 'division.attack', countryId: pid, divisionId: S0.countries[0].divisions[0].id, targetProvinceId: S0.provinces.find(p => p.controller !== pid).id }, ['division.attack.target_invalid', 'division.attack.not_adjacent', 'division.attack.not_at_war']);
  {
    // pick adjacent enemy province for a player division and assert not_at_war
    const M = clone(S0);
    const mc = M.countries[0];
    const d = mc.divisions[0];
    const ownP = M.provinces.find(p => p.id === d.provinceId);
    const adjEnemy = (ownP.adjacent || []).map(id => M.provinces.find(p => p.id === id)).find(p => p && p.controller !== pid);
    if (adjEnemy) {
      const stA = operations.attackStatus(M, pid, d.id, adjEnemy.id);
      assert.equal(stA.code, 'division.attack.not_at_war');
      const rA = failUnchanged(M, { type: 'division.attack', countryId: pid, divisionId: d.id, targetProvinceId: adjEnemy.id }, 'division.attack.not_at_war');
      assert.ok(/未宣战/.test(rA.params.reason));
    }
    // non-adjacent enemy target
    const nonAdjEnemy = M.provinces.find(p => p.controller !== pid && !(ownP.adjacent || []).includes(p.id));
    if (nonAdjEnemy) {
      const stB = operations.attackStatus(M, pid, d.id, nonAdjEnemy.id);
      assert.equal(stB.code, 'division.attack.not_adjacent');
      failUnchanged(M, { type: 'division.attack', countryId: pid, divisionId: d.id, targetProvinceId: nonAdjEnemy.id }, 'division.attack.not_adjacent');
    }
    failUnchanged(M, { type: 'division.attack', countryId: pid, divisionId: d.id, targetProvinceId: d.provinceId }, 'division.attack.target_invalid');
  }
  // manual attack with atWar succeeds and disrupts army plan
  {
    const A = clone(S0);
    const ac = A.countries[0];
    ac.atWar = true;
    const nbA = operations.neighboringCountries(A, pid)[0];
    assert.equal(commands.dispatch(A, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: nbA.countryId }).ok, true);
    tickApi.tick(A, 48);
    const armyA = ac.armies[0];
    const tA = A.provinces.filter(p => p.controller === nbA.countryId && p.adjacent.some(x => armyA.front.provinceIds.includes(x))).map(p => p.id).sort();
    assert.equal(commands.dispatch(A, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: tA }).ok, true);
    tickApi.tick(A, 72);
    assert.equal(commands.dispatch(A, { type: 'army.startPlan', countryId: pid, armyId: 'army-1' }).ok, true);
    tickApi.tick(A, 1);
    // choose a division with no order and an adjacent enemy not yet ordered
    let attackerDiv = null, adjEnemy = null;
    for (const d of ac.divisions.filter(x => x.armyId === 'army-1' && !x.order)) {
      const p = A.provinces.find(x => x.id === d.provinceId);
      const en = (p.adjacent || []).map(id => A.provinces.find(x => x.id === id)).find(x => x && x.controller === nbA.countryId);
      if (en) { attackerDiv = d; adjEnemy = en; break; }
    }
    if (attackerDiv) {
      const rAtk = commands.dispatch(A, { type: 'division.attack', countryId: pid, divisionId: attackerDiv.id, targetProvinceId: adjEnemy.id });
      assert.equal(rAtk.ok, true, JSON.stringify(rAtk));
      const evAtk = rAtk.events.find(e => e.type === 'division.attack_ordered');
      assert.ok(evAtk); assert.equal(evAtk.source, 'manual');
      assert.equal(attackerDiv.order.type, 'attack');
      assert.equal(attackerDiv.order.targetProvinceId, adjEnemy.id);
      assert.ok(/B7/.test(evAtk.note));
      assert.equal(stateApi.validate(A).ok, true);
    }
  }
}

// ── 9. Plan execution along front (spread target) & AI parity ──
{
  // find a neighbor/target where a front province is not adjacent to target so division must move along front
  const S = clone(S0);
  const c = S.countries[0];
  const army = c.armies[0];
  const info = findFrontInfo(S, c, army, { minBorder: 2, needSpreadTarget: true });
  if (info) {
    assert.equal(commands.dispatch(S, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: info.nb.countryId }).ok, true);
    tickApi.tick(S, 80); // spread divisions arrive on front
    const frontSet = new Set(army.front.provinceIds);
    const targetP = S.provinces.find(p => p.id === info.spreadTarget);
    const adjacentFront = targetP.adjacent.filter(id => frontSet.has(id));
    assert.ok(adjacentFront.length >= 1 && adjacentFront.length < frontSet.size);
    // find a division on a front province not adjacent to target
    const mover = c.divisions.find(d => {
      if (d.armyId !== 'army-1' || !frontSet.has(d.provinceId)) return false;
      const dp = S.provinces.find(p => p.id === d.provinceId);
      return dp && !dp.adjacent.includes(targetP.id);
    });
    assert.equal(commands.dispatch(S, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: [targetP.id] }).ok, true);
    tickApi.tick(S, 72);
    assert.ok(army.plan.readiness >= 60);
    c.atWar = true;
    assert.equal(commands.dispatch(S, { type: 'army.startPlan', countryId: pid, armyId: 'army-1' }).ok, true);
    const ev = tickApi.tick(S, 1);
    if (mover) {
      // division not adjacent to target gets a plan move order to an adjacent front province
      assert.equal(mover.order && mover.order.type, 'move', 'plan moves division along front to a target-adjacent front province');
      assert.equal(mover.order.source, 'plan');
      let guard = 0;
      while (mover.order && mover.order.type === 'move' && guard < 120) { tickApi.tick(S, 1); guard++; }
      assert.ok(adjacentFront.includes(mover.provinceId), 'division reached target-adjacent front province');
      // next tick (plan executing) issues attack order
      const ev2 = tickApi.tick(S, 1);
      const atk = ev2.find(e => e.type === 'division.attack_ordered' && e.divisionId === mover.id && e.source === 'plan');
      const anyAtk = atk || (mover.order && mover.order.type === 'attack' ? { type: 'division.attack_ordered' } : null);
      // Note: mover may only issue attack if no order; since it arrived no order, tick should assign
      assert.ok(anyAtk, 'plan issues attack once at target-adjacent front');
      if (mover.order) { assert.equal(mover.order.type, 'attack'); assert.equal(mover.order.source, 'plan'); }
    }
    assert.equal(stateApi.validate(S).ok, true);
  }
  // AI country front/line works and its divisions get front spread orders
  const A = clone(S0);
  const ai = A.countries[1];
  const aiNb = operations.neighboringCountries(A, ai.id)[0];
  if (aiNb) {
    const rFront = commands.dispatch(A, { type: 'army.setFront', countryId: ai.id, armyId: ai.armies[0].id, enemyCountryId: aiNb.countryId });
    assert.equal(rFront.ok, true, JSON.stringify(rFront));
    const aiTargets = A.provinces.filter(p => p.controller === aiNb.countryId && p.adjacent.some(x => ai.armies[0].front.provinceIds.includes(x))).map(p => p.id).sort();
    if (aiTargets.length) {
      const rLine = commands.dispatch(A, { type: 'army.setOffensiveLine', countryId: ai.id, armyId: ai.armies[0].id, targetProvinceIds: aiTargets.slice(0, 1) });
      assert.equal(rLine.ok, true, JSON.stringify(rLine));
      const ev = tickApi.tick(A, 24);
      assert.equal(stateApi.validate(A).ok, true);
      assert.ok(ai.armies[0].plan);
    }
  }
}

// ── 10. Speed independence ─────────────────────────────────────
{
  const base = clone(S0);
  const c = base.countries[0];
  const nb = operations.neighboringCountries(base, pid)[0];
  assert.equal(commands.dispatch(base, { type: 'army.setFront', countryId: pid, armyId: 'army-1', enemyCountryId: nb.countryId }).ok, true);
  const targets = base.provinces.filter(p => p.controller === nb.countryId && p.adjacent.some(x => base.countries[0].armies[0].front.provinceIds.includes(x))).map(p => p.id).sort();
  assert.equal(commands.dispatch(base, { type: 'army.setOffensiveLine', countryId: pid, armyId: 'army-1', targetProvinceIds: targets.slice(0, 2) }).ok, true);
  // also a manual move order & a waiting plan
  const div = c.divisions.find(d => d.armyId === 'army-1');
  const target = base.provinces.find(p => p.controller === c.id && p.id !== div.provinceId && operations.findPath(base, c.id, div.provinceId, p.id));
  assert.equal(commands.dispatch(base, { type: 'division.move', countryId: pid, divisionId: div.id, targetProvinceId: target.id }).ok, true);
  const A = clone(base), B = clone(base);
  assert.equal(commands.dispatch(A, { type: 'time.setSpeed', speed: 1 }).ok, true);
  assert.equal(commands.dispatch(B, { type: 'time.setSpeed', speed: 5 }).ok, true);
  const evA = [];
  for (let h = 0; h < 96; h++) evA.push(...tickApi.tick(A, 1));
  const evB = tickApi.tick(B, 96);
  assert.equal(json(evA), json(evB), 'speed-independent event stream with B6 operations');
  const norm = X => { const c2 = clone(X); c2.speed = 0; return json(c2); };
  assert.equal(norm(A), norm(B), 'speed-independent B6 state');
  assert.ok(A.countries[0].armies[0].plan.readiness > 0);
  assert.equal(stateApi.validate(A).ok, true);
  // with war executing attack orders
  const W = clone(base);
  W.countries[0].atWar = true;
  tickApi.tick(W, 72);
  assert.equal(commands.dispatch(W, { type: 'army.startPlan', countryId: pid, armyId: 'army-1' }).ok, true);
  const C1 = clone(W), C2 = clone(W);
  commands.dispatch(C1, { type: 'time.setSpeed', speed: 1 });
  commands.dispatch(C2, { type: 'time.setSpeed', speed: 5 });
  const c1 = [];
  for (let h = 0; h < 48; h++) c1.push(...tickApi.tick(C1, 1));
  const c2 = tickApi.tick(C2, 48);
  assert.equal(json(c1), json(c2), 'speed-independent executing plan events');
  assert.equal(norm(C1), norm(C2), 'speed-independent executing plan state');
  assert.equal(stateApi.validate(C1).ok, true);
}

// ── 11. Static B6 wiring / offline / no-storage / no-wallclock ──
{
  const scripts = [...html.matchAll(/<script\s+defer\s+src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const iRec = scripts.indexOf('src/sim/recruitment.js');
  const iOps = scripts.indexOf('src/sim/operations.js');
  const iState = scripts.indexOf('src/sim/state.js');
  const iTick = scripts.indexOf('src/sim/tick.js');
  const iCmd = scripts.indexOf('src/sim/commands.js');
  assert.ok(iRec > 0 && iOps > iRec && iState > iOps && iTick > iState && iCmd > iTick, 'operations.js loaded between recruitment and state');
  assert.ok(/data-prototype="b(?:[6-9]|10)"/.test(html), 'html marks B6/B7 prototype');
  assert.ok(!html.includes('data-prototype="b6"'), 'old B6 prototype marker removed');
  assert.ok(/STAGE<br>B(?:[6-9]|10)/.test(html), 'rail stage label B6/B7');
  assert.ok(/阶段 B(?:[6-9]|10)/.test(html), 'html carries B6/B7 labels');
  assert.ok(html.includes('src/sim/operations.js'), 'index loads operations.js');
  assert.ok(html.includes('id="divisionList"'), 'index has division list');
  assert.ok(html.includes('id="opsOpen"'), 'index has operations panel entry');
  assert.ok(html.includes('data-action="open-ops"'), 'index opens operations panel');
  const shellSrc = read('src/ui/shell.js');
  assert.ok(/version: 'b(?:[6-9]|10)'/.test(shellSrc), 'shell version b6/b7');
  for (const token of ['renderOperationsPanel', 'ops-select-army', 'ops-rename-army', 'ops-create-army', 'ops-assign-division', 'ops-unassign-division', 'ops-set-front', 'ops-clear-front', 'ops-toggle-target', 'ops-set-line', 'ops-start-plan', 'ops-pause-plan', 'ops-cancel-plan', 'division.move', 'division.attack', 'updateMapOverlay', 'renderDivisions']) {
    assert.ok(shellSrc.includes(token), 'shell B6 wiring token missing: ' + token);
  }
  const mapSrc = read('src/render/map2d.js');
  for (const token of ['setOverlay', 'drawOpsOverlay', 'frontProvinceIds', 'targetProvinceIds', 'pathProvinceIds', 'attackTargetId']) {
    assert.ok(mapSrc.includes(token), 'map2d B6 overlay token missing: ' + token);
  }
  const css = read('assets/panels.css');
  for (const token of ['.ops-army-row', '.ops-target', '.ops-plan-box', '.division-list', '.division-card', '.out-empty']) {
    assert.ok(css.includes(token), 'panels.css B6 style missing: ' + token);
  }
  const b6Sources = ['src/sim/operations.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/sim/politics.js', 'src/ui/shell.js', 'src/render/map2d.js', 'assets/panels.css', 'data/rules.js'];
  for (const rel of b6Sources) {
    const src = read(rel);
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(src), 'external URL in ' + rel);
    assert.ok(!/iron-atlas-lab/i.test(src), 'lab leaked into ' + rel);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'storage access in ' + rel);
  }
  for (const rel of ['src/sim/operations.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'data/rules.js']) {
    const src = read(rel);
    assert.ok(!/Math\.random\s*\(|Date\.now\s*\(|new Date\s*\(/.test(src), 'nondeterministic time/random in ' + rel);
  }
}

console.log('PASS: B6 armies/grouping, front assignment & auto-spread, offensive line & readiness (doctrine cap, recon/engineer rate, disruption), plan start/pause/cancel/blocked, hourly movement with terrain/speed, attack war gate, validation, AI parity, speed-independent tick, offline checks');
