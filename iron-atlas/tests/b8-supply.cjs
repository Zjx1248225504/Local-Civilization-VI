// B8 automated audit: supply sources (capital/hub), rail/terrain/infrastructure edge costs,
// distance decay & capacity, shortage/isolation statuses & transitions, daily attrition and
// reduced reinforce/org recovery, combat supply factor, validation, determinism/speed independence,
// and static wiring/offline checks.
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
  'src/sim/construction.js', 'src/sim/production.js', 'src/sim/recruitment.js', 'src/sim/operations.js',
  'src/sim/combat.js', 'src/sim/supply.js', 'src/sim/events.js', 'src/sim/ai.js', 'src/sim/victory.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js'
];
const context = { window: {} };
vm.createContext(context);
for (const rel of files) vm.runInContext(read(rel), context, { filename: rel });
const IA = context.window.IronAtlas;
const rules = IA.data.rules;
const wg = IA.sim.worldgen;
const supply = IA.sim.supply;
const combat = IA.sim.combat;
const recruitment = IA.sim.recruitment;
const operations = IA.sim.operations;
const stateApi = IA.sim.state;
const tickApi = IA.sim.tick;
const commands = IA.sim.commands;
const samplePanels = IA.data.fixture.panels;
const SP = rules.supply;
const C = rules.combat;

const clone = S => stateApi.clone(S);
const json = S => JSON.stringify(S);
const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`);
const roundTo = (v, d = 1) => { const p = Math.pow(10, d); const r = Math.round((v + Number.EPSILON) * p) / p; return Object.is(r, -0) ? 0 : r; };
const byIdMap = S => new Map(S.provinces.map(p => [p.id, p]));
const cById = (S, id) => S.countries.find(c => c.id === id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function failUnchanged(S, cmd, codes) {
  const before = json(S);
  const r = commands.dispatch(S, cmd);
  assert.equal(r.ok, false, 'expected failure ' + JSON.stringify(cmd));
  const list = Array.isArray(codes) ? codes : [codes];
  assert.ok(list.includes(r.code), `expected ${list.join('/')} got ${r.code}`);
  assert.equal(json(S), before, 'failed command must not mutate S');
}

// ── 1. Data table ──────────────────────────────────────────────
assert.ok(Object.isFrozen(SP), 'supply rules frozen');
assert.equal(SP.sourceCapacity, 48);
assert.equal(SP.hubCapacity, 28);
assert.equal(SP.distanceDecay, 0.92);
assert.equal(SP.maxDistance, 18);
assert.equal(SP.railFactor, 0.5);
assert.equal(rules.terrain.types.marsh.supplyCost, 1.15);
assert.equal(rules.terrain.types.desert.supplyCost, 1.25);
assert.equal(SP.infraSupplyBonus, 0.04);
assert.equal(SP.minEdgeFactor, 0.5);
assert.equal(SP.combatFloor, 0.35);
assert.equal(SP.attritionPerDay, 0.02);
assert.equal(SP.planBlockRatio, undefined);
for (const k of ['refresh', 'tickHour', 'entryFor', 'ratioOf', 'combatFactorFromRatio', 'combatFactorForProvince', 'combatFactorForDivision', 'averageCombatFactor', 'forDivision', 'armyRatio', 'countrySupply', 'provinceSupply', 'demandForDivision', 'statusLabel']) {
  assert.equal(typeof supply[k], 'function', 'supply API ' + k);
}
assert.equal(supply.combatFactorFromRatio(1), 1);
approx(supply.combatFactorFromRatio(0), SP.combatFloor, 1e-9);
approx(supply.combatFactorFromRatio(0.5), SP.combatFloor + (1 - SP.combatFloor) * 0.5, 1e-9);

// ── 2. Preview / initial state / snapshot validation ───────────
let preview = null;
for (const seed of ['HL-B8-TEST', 'HL-B7-TEST', 'HL-B6-TEST', 'HL-B2-TEST']) {
  const p = wg.generate({ size: 'standard', factions: 10, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed });
  if (p.factions.some(f => f.ideologyId === 'parliament')) { preview = p; break; }
}
assert.ok(preview, 'preview world');
const parl = preview.factions.find(f => f.ideologyId === 'parliament');
const S0 = stateApi.create(wg.composeActiveWorld(preview, parl.id, samplePanels));
const pid = S0.playerId;
const me0 = S0.countries[0];
const enemy0 = S0.countries.find(c => c.id !== pid);
assert.equal(stateApi.validate(S0).ok, true, 'initial B8 state valid');
assert.ok(S0.supply && S0.supply.clock === S0.clock, 'initial supply snapshot computed');
assert.ok(S0.supply.provinces && Object.keys(S0.supply.provinces).length === S0.provinces.length, 'every province has supply entry');
const initSum = supply.countrySupply(S0, pid);
assert.ok(initSum && initSum.sources.includes(me0.capital), 'capital is a supply source');
const capEntry = supply.entryFor(S0, me0.capital);
assert.ok(capEntry && capEntry.connected === true && capEntry.status === 'supplied', 'capital supplied');
assert.equal(capEntry.distance, 0);
approx(capEntry.capacity, SP.sourceCapacity, 1e-3);
for (const p of S0.provinces) {
  const e = S0.supply.provinces[p.id];
  assert.ok(e && ['supplied', 'shortage', 'isolated'].includes(e.status), 'entry status ' + p.id);
  assert.ok(e.capacity >= 0 && e.demand >= 0 && e.ratio >= 0 && e.ratio <= 1, 'entry bounds ' + p.id);
}
// initial player divisions at capital/secondary are supplied (counter provinces near capital)
for (const c of S0.countries) {
  for (const d of c.divisions) {
    const e = S0.supply.provinces[d.provinceId];
    assert.ok(e, 'division province entry');
    assert.ok(Number.isFinite(e.ratio), 'ratio finite');
  }
}

// helper: isolated fixture around a controlled non-capital province P
function findControlledProvince(S, countryId, opts) {
  opts = opts || {};
  const capital = cById(S, countryId).capital;
  const byId = byIdMap(S);
  const cands = S.provinces.filter(p => p.controller === countryId && p.id !== capital && !p.capital && !opts.excludeHubReady);
  // prefer a non-hub province not adjacent to capital and with few own neighbours
  const sorted = cands.slice().sort((a, b) => {
    const ac = (a.adjacent || []).filter(id => { const q = byId.get(id); return q && q.controller === countryId; }).length;
    const bc = (b.adjacent || []).filter(id => { const q = byId.get(id); return q && q.controller === countryId; }).length;
    return ac - bc || a.id.localeCompare(b.id, 'en', { numeric: true });
  });
  for (const p of sorted) if (!(p.adjacent || []).includes(capital)) return p;
  return sorted[0] || cands[0] || null;
}
function isolateProvince(S, P, countryId) {
  const other = S.countries.find(c => c.id !== countryId);
  for (const nb of P.adjacent || []) {
    if (nb === P.id) continue;
    const q = S.provinces.find(x => x.id === nb);
    if (q && q.controller === countryId) q.controller = other.id;
  }
  P.hub = false; P.rail = false;
  return S;
}

// ── 3. Network: distance decay, rail & infrastructure effects ──
{
  const S = clone(S0);
  const me = S.countries[0];
  const cap = me.capital;
  // pick a reachable controlled province not capital
  const cand = findControlledProvince(S, me.id);
  assert.ok(cand, 'non-capital controlled province');
  const P = S.provinces.find(p => p.id === cand.id);
  // ensure connected path: restore all player-owned provinces as controlled by player for this pure network test
  for (const p of S.provinces) if (p.owner === me.id) p.controller = me.id;
  P.hub = false;
  supply.refresh(S, { silent: true });
  const e0 = supply.entryFor(S, P.id);
  assert.equal(e0.connected, true, 'P connected to capital');
  assert.ok(e0.distance > 0 && e0.capacity > 0, 'distance/capacity computed');
  // rail reduces weighted distance and increases capacity
  P.rail = false; supply.refresh(S, { silent: true });
  const noRail = { ...supply.entryFor(S, P.id) };
  P.rail = true; supply.refresh(S, { silent: true });
  const withRail = { ...supply.entryFor(S, P.id) };
  assert.ok(withRail.distance < noRail.distance, 'rail reduces distance');
  assert.ok(withRail.capacity > noRail.capacity, 'rail increases capacity');
  // infrastructure reduces edge cost
  const reg = S.regions.find(r => r.id === P.regionId);
  assert.ok(reg, 'region exists');
  reg.infrastructure = 0; P.rail = false; supply.refresh(S, { silent: true });
  const infra0 = { ...supply.entryFor(S, P.id) };
  reg.infrastructure = 5; supply.refresh(S, { silent: true });
  const infra5 = { ...supply.entryFor(S, P.id) };
  assert.ok(infra5.distance < infra0.distance, 'infrastructure reduces distance');
  assert.ok(infra5.capacity > infra0.capacity, 'infrastructure increases capacity');
  // hub becomes source (capacity 28 at distance 0; capital route may still provide stronger supply)
  const beforeHubEntry = { ...supply.entryFor(S, P.id) };
  const beforeHub = beforeHubEntry.capacity;
  P.hub = true; supply.refresh(S, { silent: true });
  const withHub = supply.entryFor(S, P.id);
  assert.ok(supply.countrySupply(S, me.id).sources.includes(P.id), 'hub listed as source');
  assert.ok(withHub.capacity >= SP.hubCapacity - 1e-3, 'hub provides at least hubCapacity at source');
  assert.ok(withHub.capacity >= beforeHub - 1e-9, 'hub does not reduce province capacity');
  assert.ok(withHub.distance <= beforeHubEntry.distance + 1e-9, 'hub does not increase supply distance');
  assert.equal(withHub.status, 'supplied');
  // distance decay: farther controlled province has no more capacity than a nearer one (same rail/infra/hub off)
  P.hub = false;
  const entries = S.provinces.filter(p => p.controller === me.id && p.id !== me.capital).map(p => supply.entryFor(S, p.id)).filter(e => e && e.connected);
  if (entries.length >= 2) {
    entries.sort((a, b) => a.distance - b.distance);
    assert.ok(entries[0].capacity >= entries[entries.length - 1].capacity - 1e-9, 'capacity decays with distance');
  }
}

// ── 4. Cutoff / restore transitions, encirclement & no negative values ──
{
  const S = clone(S0);
  const me = S.countries[0];
  // normalize ownership control so all player-owned provinces connect to capital
  for (const p of S.provinces) if (p.owner === me.id) p.controller = me.id;
  const P = findControlledProvince(S, me.id);
  assert.ok(P, 'cutoff fixture province');
  // make P reachable via exactly one own neighbour (bridge) and put one player division at P
  const byId = byIdMap(S);
  const ownNbs = (P.adjacent || []).filter(id => { const q = byId.get(id); return q && q.controller === me.id && id !== me.capital; });
  assert.ok(ownNbs.length >= 1, 'has own neighbour');
  // isolate all own neighbours except one bridge? easier: set all neighbours except bridge to other country, keep bridge controlled
  const bridgeId = ownNbs.find(id => {
    // neighbour itself must be connected to capital without passing through P; pick one
    return true;
  });
  const bridge = byId.get(bridgeId);
  const other = S.countries.find(c => c.id !== me.id);
  for (const nb of P.adjacent || []) {
    if (nb === bridgeId) continue;
    const q = byId.get(nb);
    if (q && q.controller === me.id) q.controller = other.id;
  }
  P.hub = false; P.rail = false;
  // move all player divisions to capital, then place one at P (with full state)
  const divs = me.divisions;
  for (const d of divs) { d.provinceId = me.capital; d.order = null; }
  const probe = divs[0];
  probe.provinceId = P.id;
  // ensure bridge connects capital to P: put all player-owned provinces back to player except P's non-bridge neighbours? bridge's path to capital may rely on P-neighbours changed? recompute connectivity through all player-owned except those cut; if bridge disconnected from capital, use direct: make bridge.controller=player (already) and if not adjacent capital ensure its own neighbours...
  // For deterministic connectivity, force bridge and P.controller player; if bridge not connected to capital via own provinces, temporarily connect one of bridge's neighbours? Simpler: check after refresh; if not connected fall back to making bridge adjacent to capital by turning all provinces into player control except P's non-bridge neighbours? Instead use a robust graph cut: run refresh; if P not connected, mark another own neighbour as player from original owners until connected.
  supply.refresh(S, { silent: true });
  let e = supply.entryFor(S, P.id);
  if (!e.connected) {
    // restore all player-owned provinces to player control then isolate P by cutting only non-bridge neighbours but ensure bridge chain; recompute
    for (const p of S.provinces) if (p.owner === me.id) p.controller = me.id;
    // cut P's neighbours except bridge again
    for (const nb of P.adjacent || []) {
      if (nb === bridgeId) continue;
      const q = byId.get(nb);
      if (q && q.controller === me.id) q.controller = other.id;
    }
    supply.refresh(S, { silent: true });
    e = supply.entryFor(S, P.id);
  }
  assert.equal(e.connected, true, 'fixture P connected via bridge');
  const baseStatus = e.status;
  // verify division is in P and demand > 0
  assert.ok(e.demand > 0, 'demand from division at P');
  // cut the bridge -> P isolated; refresh emits supply.cutoff
  bridge.controller = other.id;
  const cutEvents = supply.refresh(S, { silent: false });
  const cutEv = cutEvents.find(ev => ev.type === 'supply.cutoff' && ev.provinceId === P.id);
  assert.ok(cutEv, 'supply.cutoff event emitted on bridge cut');
  assert.equal(cutEv.countryId, me.id);
  const iso = supply.entryFor(S, P.id);
  assert.equal(iso.status, 'isolated');
  assert.equal(iso.connected, false); assert.equal(iso.ratio, 0); assert.equal(iso.capacity, 0);
  assert.ok(iso.demand > 0);
  const sumCut = supply.countrySupply(S, me.id);
  assert.ok(sumCut.isolatedProvinceIds.includes(P.id));
  assert.ok(sumCut.isolatedDivisions >= 1);
  assert.equal(supply.combatFactorForDivision(S, me, probe), SP.combatFloor);
  // bridge restored -> connected again with supply.restored or shortage event
  bridge.controller = me.id; bridge.rail = true; P.rail = true;
  const restoreEvents = supply.refresh(S, { silent: false });
  const restEv = restoreEvents.find(ev => ev.type === 'supply.restored' || ev.type === 'supply.shortage') && restoreEvents.find(ev => ev.provinceId === P.id);
  assert.ok(restEv, 'restore/shortage transition emitted when bridge restored');
  assert.notEqual(supply.entryFor(S, P.id).status, 'isolated');
  assert.ok(supply.entryFor(S, P.id).ratio > 0);
  // no negative values anywhere
  for (const ev of restoreEvents) assert.ok(!Number.isFinite(ev.ratio) || ev.ratio >= 0, 'ratio non-negative');
  assert.equal(S.log.every(l => typeof l.type === 'string'), true);
}

// ── 5. Shortage & daily penalties (attrition, reduced reinforce/org recovery) ──
{
  const S = clone(S0);
  const me = S.countries[0];
  for (const p of S.provinces) if (p.owner === me.id) p.controller = me.id;
  const P = findControlledProvince(S, me.id);
  assert.ok(P, 'shortage province');
  P.hub = false; P.rail = false;
  // move all player divisions to P and duplicate to make demand exceed capacity
  const baseDiv = me.divisions[0];
  const many = [];
  for (let i = 0; i < 14; i++) {
    const d = JSON.parse(JSON.stringify(baseDiv));
    d.id = 'dx' + i; d.name = '补给测试师 ' + i; d.provinceId = P.id; d.order = null;
    d.manpower = 3650; // missing 1000 for reinforcement scaling check
    d.org = 20;
    many.push(d);
  }
  me.divisions = many;
  supply.refresh(S, { silent: true });
  const e = supply.entryFor(S, P.id);
  assert.equal(e.connected, true, 'shortage fixture connected');
  assert.equal(e.status, 'shortage', 'demand > capacity => shortage');
  assert.ok(e.ratio > 0 && e.ratio < 1, 'shortage ratio between 0 and 1');
  approx(e.ratio, clamp(e.capacity / e.demand, 0, 1), 1e-4);
  approx(e.demand, many.length * supply.demandForDivision(me, many[0], P, S), 1e-3);
  const r = e.ratio;
  const manBefore = many[0].manpower;
  const orgBefore = many[0].org;
  const evs = tickApi.tick(S, 24);
  const dayEvs = evs.filter(ev => ev.type === 'division.attrition' || ev.type === 'division.reinforced');
  const att = dayEvs.filter(ev => ev.type === 'division.attrition' && ev.countryId === me.id);
  assert.ok(att.length >= 1, 'attrition emitted for shortage units');
  for (const a of att) {
    assert.ok(a.manpowerLoss >= 0 && a.equipmentLost >= 0);
    assert.ok(a.supplyRatio > 0 && a.supplyRatio < 1);
  }
  const reinf = dayEvs.filter(ev => ev.type === 'division.reinforced' && ev.countryId === me.id);
  assert.ok(reinf.length >= 1, 'reinforced emitted');
  for (const rf of reinf) {
    assert.ok(rf.manpowerAdded >= 0);
    if (rf.manpowerAdded > 0) {
      assert.ok(rf.manpowerAdded <= Math.floor(1000 * r) + 2, `reinforce scaled by supply (${rf.manpowerAdded} vs ${Math.floor(1000 * r)})`);
    }
    assert.ok(rf.orgBefore <= 20 + 1e-9 && rf.orgAfter - rf.orgBefore <= roundTo(6 * r, 1) + 0.11);
  }
  // org recovery is reduced by ratio (orgAfter - orgBefore <= 6*r; full supply would be 6)
  const rf0 = reinf[0];
  if (rf0) assert.ok(rf0.orgAfter - rf0.orgBefore <= 6, 'org recovery not above full rate');
  assert.equal(stateApi.validate(S).ok, true, 'valid after supply daily settle');
  // no negative resources/stocks
  for (const c of S.countries) {
    for (const k of recruitment.EQUIP_KEYS) assert.ok(c.equipment[k] >= 0, 'equipment non-negative');
    assert.ok(c.manpower >= 0 && c.manpower <= c.manpowerMax, 'manpower bounds');
  }
  // isolated unit: no org recovery, no reinforce, daily attrition
  const I = clone(S0);
  const ime = I.countries[0];
  for (const p of I.provinces) if (p.owner === ime.id) p.controller = ime.id;
  const IP = findControlledProvince(I, ime.id);
  assert.ok(IP);
  isolateProvince(I, IP, ime.id);
  for (const d of ime.divisions) { d.provinceId = ime.capital; d.order = null; d.org = 40; }
  const isoDiv = ime.divisions[0];
  isoDiv.provinceId = IP.id; isoDiv.org = 30; isoDiv.manpower = 3000;
  const supDiv = ime.divisions[1];
  supDiv.provinceId = ime.capital; supDiv.org = 10; supDiv.manpower = supDiv.manpower;
  supply.refresh(I, { silent: true });
  assert.equal(supply.entryFor(I, IP.id).status, 'isolated');
  const isoManBefore = isoDiv.manpower, isoOrgBefore = isoDiv.org;
  const supOrgBefore = supDiv.org;
  const isoEquipBefore = Object.values(isoDiv.equipment).reduce((a, b) => a + b, 0);
  const ievs = tickApi.tick(I, 24);
  const isoAtt = ievs.find(ev => ev.type === 'division.attrition' && ev.divisionId === isoDiv.id);
  assert.ok(isoAtt, 'isolated division attrition event');
  assert.ok(isoAtt.manpowerLoss > 0 && isoAtt.equipmentLost >= 0);
  assert.equal(isoAtt.supplyStatus, 'isolated'); assert.equal(isoAtt.supplyRatio, 0);
  assert.ok(isoDiv.manpower < isoManBefore, 'isolated manpower decreases');
  assert.ok(Object.values(isoDiv.equipment).reduce((a, b) => a + b, 0) <= isoEquipBefore);
  assert.ok(isoDiv.org <= isoOrgBefore, 'isolated division does not recover org');
  assert.ok(supDiv.org > supOrgBefore, 'supplied division recovers org');
  assert.equal(ievs.filter(ev => ev.type === 'division.attrition' && ev.divisionId === supDiv.id).length, 0, 'supplied division no attrition');
  assert.ok(ime.divisions.every(d => d.manpower >= 0 && d.org >= 0), 'no negative division stats');
  assert.equal(stateApi.validate(I).ok, true, 'valid isolated fixture after tick');
}

// ── 6. Combat supply factor applied in battle rounds ───────────
{
  const S = clone(S0);
  const me = S.countries[0];
  const byId = byIdMap(S);
  // border pair A(player, non-capital) -> B(enemy)
  let A = null, B = null;
  for (const a of S.provinces) {
    if (a.controller !== me.id || a.capital || a.id === me.capital) continue;
    for (const nb of (a.adjacent || []).slice().sort()) {
      const b = byId.get(nb);
      if (b && b.controller !== me.id) { A = a; B = b; break; }
    }
    if (A) break;
  }
  assert.ok(A && B, 'border pair for supply combat test');
  const def = cById(S, B.controller);
  // declare war
  const w = commands.dispatch(S, { type: 'diplomacy.declareWar', countryId: me.id, targetCountryId: def.id });
  assert.equal(w.ok, true);
  // isolate A (all neighbours except B -> enemy controller), keep A player controlled
  for (const nb of A.adjacent || []) {
    if (nb === B.id) continue;
    const q = byId.get(nb);
    if (q && q.controller === me.id) q.controller = def.id;
  }
  A.hub = false; A.rail = false;
  // place all enemy divisions except one at capital / another province, one defender at B
  const defRefuge = def.divisions.map(d => d.provinceId).find(id => id !== B.id) || def.capital;
  for (const d of def.divisions) { d.provinceId = (defRefuge === B.id ? def.capital : defRefuge); d.order = null; }
  const defDiv = def.divisions[0];
  defDiv.provinceId = B.id; defDiv.org = 70; defDiv.manpower = 4650;
  for (const d of me.divisions) { d.provinceId = me.capital; d.order = null; }
  const attDiv = me.divisions[0];
  attDiv.provinceId = A.id; attDiv.org = 67; attDiv.manpower = 4650;
  // Make sure B has terrain not overriding width issues (1v1 fine)
  supply.refresh(S, { silent: true });
  assert.equal(supply.entryFor(S, A.id).status, 'isolated', 'attacker origin isolated');
  const attFactor = supply.combatFactorForDivision(S, me, attDiv);
  approx(attFactor, SP.combatFloor, 1e-9);
  const defFactor = supply.combatFactorForDivision(S, def, defDiv);
  assert.ok(defFactor >= SP.combatFloor && defFactor <= 1);
  // attack order + ticks (one to start battle, one round)
  const atk = commands.dispatch(S, { type: 'division.attack', countryId: me.id, divisionId: attDiv.id, targetProvinceId: B.id });
  assert.equal(atk.ok, true, JSON.stringify(atk));
  tickApi.tick(S, 1);
  const battle = S.battles.find(b => b.provinceId === B.id);
  assert.ok(battle, 'battle started');
  // Before round: compute expected damage with current profiles and supply factors
  const attStatus = recruitment.divisionStatus(me, attDiv);
  const defStatus = recruitment.divisionStatus(def, defDiv);
  const profA = { division: attDiv, status: attStatus, width: attStatus.stats.width };
  const profD = { division: defDiv, status: defStatus, width: defStatus.stats.width };
  const attP = combat.sideProfile(me, [profA], false, B);
  const defP = combat.sideProfile(def, [profD], true, B);
  const attArmorAdv = attP.maxArmor > defP.maxPiercing && attP.maxPiercing > defP.maxArmor;
  const defArmorAdv = defP.maxArmor > attP.maxPiercing && defP.maxPiercing > attP.maxArmor;
  const attOut = attP.rawAttack * C.combatHourScale * attFactor * (attArmorAdv ? C.armorAdvantageDamageMult : 1) * (defArmorAdv ? C.armorAdvantageDamageTakenMult : 1);
  const defOut = defP.rawAttack * C.combatHourScale * defFactor * (defArmorAdv ? C.armorAdvantageDamageMult : 1) * (attArmorAdv ? C.armorAdvantageDamageTakenMult : 1);
  const dmgDef = (attOut / (1 + defP.defenseValue / C.defenseScale)) / 1;
  const dmgAtt = (defOut / (1 + attP.defenseValue / C.defenseScale)) / 1;
  const attOrgBefore = attDiv.org, defOrgBefore = defDiv.org;
  tickApi.tick(S, 1);
  const expAtt = Math.max(0, roundTo(attOrgBefore - dmgAtt, 1));
  const expDef = Math.max(0, roundTo(defOrgBefore - dmgDef, 1));
  approx(attDiv.org, expAtt, 0.101);
  approx(defDiv.org, expDef, 0.101);
  // damage with isolated factor is strictly lower than if attacker were fully supplied (0.35 vs 1) on outgoing side
  assert.ok(dmgDef < (attP.rawAttack * C.combatHourScale / (1 + defP.defenseValue / C.defenseScale)) + 1e-9, 'attacker supply penalty reduces outgoing damage');
}

// ── 7. Determinism, speed independence & state validation ──────
{
  const A = clone(S0), B = clone(S0);
  const e1 = tickApi.tick(A, 48), e2 = tickApi.tick(B, 48);
  assert.equal(json(e1), json(e2), 'identical events over 48h with supply');
  assert.equal(json(A), json(B), 'identical state over 48h with supply');
  assert.equal(stateApi.validate(A).ok, true, 'valid after 48h supply ticks');
  const C1 = clone(S0), C2 = clone(S0);
  assert.equal(commands.dispatch(C1, { type: 'time.setSpeed', speed: 1 }).ok, true);
  assert.equal(commands.dispatch(C2, { type: 'time.setSpeed', speed: 5 }).ok, true);
  const ev1 = [];
  for (let i = 0; i < 48; i++) ev1.push(...tickApi.tick(C1, 1));
  const ev2 = tickApi.tick(C2, 48);
  assert.equal(json(ev1), json(ev2), 'speed-independent supply event stream');
  const norm = X => { const c = clone(X); c.speed = 0; return json(c); };
  assert.equal(norm(C1), norm(C2), 'speed-independent supply state');
  // corrupt supply snapshot rejected
  const bad = (mut, frag) => {
    const X = clone(S0); mut(X);
    const v = stateApi.validate(X);
    assert.equal(v.ok, false, 'validate rejects ' + frag);
    assert.ok(v.errors.some(e => e.includes(frag)), `expected ${frag}, got ${JSON.stringify(v.errors)}`);
  };
  bad(X => { X.supply = null; }, 'supply');
  bad(X => { X.supply.clock = 1.5; }, 'supply.clock');
  bad(X => { X.supply.provinces = null; }, 'supply.provinces');
  bad(X => { const k = Object.keys(X.supply.provinces)[0]; X.supply.provinces[k].status = 'weird'; }, 'supply.status:');
  bad(X => { const k = Object.keys(X.supply.provinces)[0]; X.supply.provinces[k].ratio = 1.2; }, 'supply.ratio:');
  bad(X => { X.supply.countries = null; }, 'supply.countries');
}

// ── 8. Static wiring / offline / no-storage / no-wallclock ─────
{
  const scripts = [...html.matchAll(/<script\s+defer\s+src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const iCombat = scripts.indexOf('src/sim/combat.js');
  const iSupply = scripts.indexOf('src/sim/supply.js');
  const iState = scripts.indexOf('src/sim/state.js');
  const iTick = scripts.indexOf('src/sim/tick.js');
  assert.ok(iCombat > 0 && iSupply > iCombat && iState > iSupply && iTick > iState, 'supply.js loaded between combat and state');
  assert.ok(html.includes('src/sim/supply.js'), 'index loads supply.js');
  const shellSrc = read('src/ui/shell.js');
  for (const token of ['renderSupplyPanel', 'supply-tag', 'supplyShortageIds', 'supplyIsolatedIds', 'supplySourceIds', 'supplyLinks', 'division.attrition', 'supply.cutoff', 'supply.shortage', 'supply.restored', 'renderDivisions']) {
    assert.ok(shellSrc.includes(token), 'shell B8 token missing: ' + token);
  }
  const mapSrc = read('src/render/map2d.js');
  for (const token of ['drawSupplyOverlay', 'supplyShortageIds', 'supplyIsolatedIds', 'supplySourceIds', 'supplyLinks']) assert.ok(mapSrc.includes(token), 'map2d B8 token missing: ' + token);
  const css = read('assets/panels.css');
  for (const token of ['.supply-tag', '.supply-row', '.supply-tag.is-isolated', '.supply-tag.is-shortage']) assert.ok(css.includes(token), 'panels.css B8 style missing: ' + token);
  const b8Sources = ['src/sim/supply.js', 'src/sim/recruitment.js', 'src/sim/combat.js', 'src/sim/operations.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/ui/shell.js', 'src/render/map2d.js', 'assets/panels.css', 'data/rules.js'];
  for (const rel of b8Sources) {
    const src = read(rel);
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(src), 'external URL in ' + rel);
    assert.ok(!/iron-atlas-lab/i.test(src), 'lab leaked into ' + rel);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'storage access in ' + rel);
  }
  for (const rel of ['src/sim/supply.js', 'src/sim/recruitment.js', 'src/sim/combat.js', 'src/sim/operations.js', 'src/sim/state.js', 'src/sim/tick.js', 'data/rules.js']) {
    const src = read(rel);
    assert.ok(!/Math\.random\s*\(|Date\.now\s*\(|new Date\s*\(/.test(src), 'nondeterministic time/random in ' + rel);
  }
}

console.log('PASS: B8 supply sources/capacity/rail/terrain/infrastructure distance decay, shortage/isolation & restoral transitions, daily attrition and scaled reinforce/org recovery, combat supply factor, validation, determinism/speed independence, offline checks');
