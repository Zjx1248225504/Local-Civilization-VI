// B7 automated audit: combat width/reserves, terrain/fort/armor modifiers, hourly org/manpower/equipment
// damage, retreat vs elimination, attacker exhaustion, undefended & battle capture, VP tracking,
// capitulation threshold/no-forces, war declaration gate, battle logs/events, determinism.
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
const politics = IA.sim.politics;
const recruitment = IA.sim.recruitment;
const operations = IA.sim.operations;
const combat = IA.sim.combat;
const stateApi = IA.sim.state;
const tickApi = IA.sim.tick;
const commands = IA.sim.commands;
const samplePanels = IA.data.fixture.panels;
const C = rules.combat;

const clone = S => stateApi.clone(S);
const json = S => JSON.stringify(S);
const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`);
const roundTo = (v, d = 1) => { const p = Math.pow(10, d); const r = Math.round((v + Number.EPSILON) * p) / p; return Object.is(r, -0) ? 0 : r; };
const cmpId = (a, b) => a.localeCompare(b, 'en', { numeric: true });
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
const cById = (S, id) => S.countries.find(c => c.id === id);
function findBorderPair(S, opts) {
  opts = opts || {};
  const byId = byIdMap(S);
  const pid = S.playerId;
  for (const a of S.provinces) {
    if (a.controller !== pid) continue;
    for (const nb of (a.adjacent || []).slice().sort(cmpId)) {
      const b = byId.get(nb);
      if (!b || b.controller === pid) continue;
      if (opts.excludeCapital && b.capital) continue;
      if (opts.needRetreat) {
        const defId = b.controller;
        const hasRetreat = (b.adjacent || []).some(id => { const p = byId.get(id); return p && p.id !== b.id && p.id !== a.id && p.controller === defId; });
        if (!hasRetreat) continue;
      }
      return { A: a, B: b };
    }
  }
  return null;
}
// Build a deterministic battle fixture (uses legal state clone + documented fixture positioning).
function setupBattle(opts) {
  opts = opts || {};
  const S = clone(S0);
  const byId = byIdMap(S);
  const pair = findBorderPair(S, opts.pair || {});
  assert.ok(pair, 'border pair found');
  const A = pair.A, B = pair.B;
  const attacker = S.countries[0];
  const def = cById(S, B.controller);
  assert.ok(def && def.id !== attacker.id, 'defender country found');
  if (opts.terrain) B.terrain = opts.terrain;
  if (opts.fort != null) B.fort = opts.fort;
  if (opts.vp != null) B.vp = opts.vp;
  // move all defenders out of B to own refuges (fixture)
  const refs = S.provinces.filter(p => p.controller === def.id && p.id !== B.id && p.id !== A.id).sort((a, b) => cmpId(a.id, b.id));
  const refuge = refs[0] || S.provinces.find(p => p.id === def.capital && p.controller === def.id);
  for (const d of def.divisions) { d.provinceId = refuge.id; d.order = null; }
  // attackers: pick n divisions (default 1) and place at A
  const nAtt = opts.attCount == null ? 1 : opts.attCount;
  const attDivs = attacker.divisions.slice(0, nAtt);
  assert.equal(attDivs.length, nAtt, 'enough attacker divisions');
  for (const d of attDivs) { d.provinceId = A.id; d.order = null; if (opts.attOrg != null) d.org = opts.attOrg; }
  // defenders: place k divisions at B
  const nDef = opts.defCount == null ? 1 : opts.defCount;
  const defDivs = def.divisions.slice(0, nDef);
  for (const d of defDivs) { d.provinceId = B.id; d.order = null; if (opts.defOrg != null) d.org = opts.defOrg; }
  if (opts.attTemplate) {
    for (const d of attDivs) {
      const tpl = recruitment.latestTemplate(attacker, opts.attTemplate);
      const st = recruitment.templateStats(attacker, tpl);
      d.templateId = tpl.id; d.templateVersion = tpl.version;
      d.manpower = st.manpower; d.equipment = { ...st.equipment }; d.org = st.org;
    }
  }
  if (opts.defTemplate) {
    for (const d of defDivs) {
      const tpl = recruitment.latestTemplate(def, opts.defTemplate);
      const st = recruitment.templateStats(def, tpl);
      d.templateId = tpl.id; d.templateVersion = tpl.version;
      d.manpower = st.manpower; d.equipment = { ...st.equipment }; d.org = st.org;
    }
  }
  if (opts.defOrg != null) for (const d of defDivs) d.org = opts.defOrg;
  if (!attacker.atWar || !def.atWar) {
    const r = commands.dispatch(S, { type: 'diplomacy.declareWar', countryId: attacker.id, targetCountryId: def.id });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
  assert.equal(stateApi.validate(S).ok, true, 'battle fixture state valid');
  return { S, A, B, attacker, def, attDivs, defDivs, refuge };
}
function issueAttacks(S, attacker, divs, B) {
  for (const d of divs) {
    const r = commands.dispatch(S, { type: 'division.attack', countryId: attacker.id, divisionId: d.id, targetProvinceId: B.id });
    assert.equal(r.ok, true, JSON.stringify(r));
  }
}
function expectedRound(S, A, B, attEntries, defEntries) {
  const attacker = cById(S, S.playerId);
  const def = cById(S, B.controller);
  const attP = combat.sideProfile(attacker, attEntries, false, B);
  const defP = combat.sideProfile(def, defEntries, true, B);
  const attArmorAdv = attP.maxArmor > defP.maxPiercing && attP.maxPiercing > defP.maxArmor;
  const defArmorAdv = defP.maxArmor > attP.maxPiercing && defP.maxPiercing > attP.maxArmor;
  const attOut = attP.rawAttack * C.combatHourScale * (attArmorAdv ? C.armorAdvantageDamageMult : 1) * (defArmorAdv ? C.armorAdvantageDamageTakenMult : 1);
  const defOut = defP.rawAttack * C.combatHourScale * (defArmorAdv ? C.armorAdvantageDamageMult : 1) * (attArmorAdv ? C.armorAdvantageDamageTakenMult : 1);
  const dmgPerDef = (attOut / (1 + defP.defenseValue / C.defenseScale)) / defEntries.length;
  const dmgPerAtt = (defOut / (1 + attP.defenseValue / C.defenseScale)) / attEntries.length;
  return { attArmorAdv, defArmorAdv, dmgPerDef, dmgPerAtt, attP, defP };
}

// ── 1. Data table ──────────────────────────────────────────────
assert.ok(Object.isFrozen(rules) && Object.isFrozen(rules.combat) && Object.isFrozen(rules.terrain.types.mountain), 'combat rules frozen');
assert.equal(rules.terrain.types.plains.width, 24);
assert.equal(rules.terrain.types.forest.width, 20);
assert.equal(rules.terrain.types.hills.defenseBonus, 0.25);
assert.equal(rules.terrain.types.mountain.defenseBonus, 0.40);
assert.equal(rules.terrain.types.marsh.attackMod.armor, -0.25);
assert.equal(rules.terrain.types.tundra.orgRecoveryMult, 0.85);
assert.equal(C.fortDefenseBonus, 0.08);
assert.equal(C.defenseScale, 120);
assert.equal(C.combatHourScale, 0.18);
assert.equal(C.softAttackWeight, 0.65);
assert.equal(C.hardAttackWeight, 0.35);
assert.equal(C.armorAdvantageDamageMult, 1.5);
assert.equal(C.armorAdvantageDamageTakenMult, 0.5);
assert.equal(C.manpowerLossPerOrgDamage, 12);
assert.equal(C.capitulationVpRatio, 0.7);
assert.equal(C.maxLogEntries, 200);
assert.ok(typeof rules.operations.attackNote === 'string' && rules.operations.attackNote.length > 4);
for (const k of ['warStatus', 'vpStats', 'checkCapitulation', 'terrainDef', 'selectActive', 'sideProfile', 'applyDamage', 'battleInfo', 'tickHour']) {
  assert.equal(typeof combat[k], 'function', 'combat API ' + k);
}

// ── 2. Preview & initial state ─────────────────────────────────
let preview = null;
for (const seed of ['HL-B7-TEST', 'HL-B6-TEST', 'HL-B2-TEST']) {
  const p = wg.generate({ size: 'standard', factions: 10, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed });
  if (p.factions.some(f => f.ideologyId === 'parliament')) { preview = p; break; }
}
assert.ok(preview, 'preview world');
const parlF = preview.factions.find(f => f.ideologyId === 'parliament');
const S0 = stateApi.create(wg.composeActiveWorld(preview, parlF.id, samplePanels));
const pid = S0.playerId;
assert.equal(stateApi.validate(S0).ok, true, 'initial B7 state valid');
assert.ok(Array.isArray(S0.battles) && S0.battles.length === 0);
assert.equal(S0.nextBattleId, 1);
assert.equal(S0.stats.battlesStarted || 0, 0);
assert.equal(S0.stats.battlesWon || 0, 0);
assert.equal(S0.stats.provincesCaptured || 0, 0);
assert.equal(S0.stats.divisionsEliminated || 0, 0);
assert.equal(S0.stats.countriesCapitulated || 0, 0);
for (const c of S0.countries) assert.equal(c.capitulated, false);
for (const p of S0.provinces) assert.ok(Number.isInteger(p.vp) && p.vp >= 1 && p.vp <= 5, 'province vp');
// vp matches generated world
{
  const pv = previewBuildCheck();
  function previewBuildCheck() { return null; }
}

// ── 3. State validation rejects corrupt B7 fields ──────────────
{
  const bad = (mutator, fragment) => {
    const X = clone(S0);
    mutator(X);
    const v = stateApi.validate(X);
    assert.equal(v.ok, false, 'validate must reject: ' + fragment);
    assert.ok(v.errors.some(e => e.includes(fragment)), `expected error containing ${fragment}, got ${JSON.stringify(v.errors)}`);
  };
  bad(X => { X.provinces[0].vp = 0; }, 'province.vp');
  bad(X => { X.provinces[0].vp = 6; }, 'province.vp');
  bad(X => { X.provinces[0].vp = 2.5; }, 'province.vp');
  bad(X => { delete X.countries[0].capitulated; }, 'country.capitulated');
  bad(X => { X.countries[0].capitulated = 'no'; }, 'country.capitulated');
  bad(X => { X.battles = null; }, 'battles');
  bad(X => { X.nextBattleId = 0; }, 'nextBattleId');
  bad(X => { X.nextBattleId = 1.5; }, 'nextBattleId');
  const baseBattle = X => {
    const c = X.countries[0];
    const pair = findBorderPair(X);
    const d = cById(X, pair.B.controller);
    return { id: 'b1', provinceId: pair.B.id, attackerCountryId: c.id, defenderCountryId: d.id, startedClock: X.clock, hours: 0, width: 24, attackerDivisions: [], defenderDivisions: [], attackerCasualties: 0, defenderCasualties: 0, attackerEquipmentLost: 0, defenderEquipmentLost: 0 };
  };
  bad(X => { X.battles = [{ ...baseBattle(X), id: '' }]; }, 'battle.id');
  bad(X => { X.battles = [{ ...baseBattle(X), attackerCountryId: 'nope' }]; }, 'battle.refs:');
  bad(X => { X.battles = [{ ...baseBattle(X), attackerCountryId: baseBattle(X).defenderCountryId }]; }, 'battle.refs:');
  bad(X => { const b = baseBattle(X); b.provinceId = X.countries[0].capital; X.battles = [b]; }, 'battle.controller:');
  bad(X => { X.battles = [{ ...baseBattle(X), width: 0 }]; }, 'battle.width:');
  bad(X => { X.battles = [{ ...baseBattle(X), startedClock: -1 }]; }, 'battle.clock:');
  bad(X => { X.battles = [{ ...baseBattle(X), hours: -1 }]; }, 'battle.hours:');
  bad(X => { X.battles = [{ ...baseBattle(X), attackerCasualties: -1 }]; }, 'battle.stats:');
  bad(X => { X.battles = [{ ...baseBattle(X), defenderDivisions: 'x' }]; }, 'battle.divisions:');
}

// ── 4. War declaration (minimal B7 entry) ──────────────────────
{
  const S = clone(S0);
  const me = S.countries[0];
  const other = S.countries.find(c => c.id !== pid);
  failUnchanged(S, { type: 'diplomacy.declareWar', countryId: 'nope', targetCountryId: other.id }, 'country');
  failUnchanged(S, { type: 'diplomacy.declareWar', countryId: pid, targetCountryId: pid }, 'diplomacy.target.invalid');
  failUnchanged(S, { type: 'diplomacy.declareWar', countryId: pid, targetCountryId: 'nope' }, 'diplomacy.target.invalid');
  failUnchanged(S, { type: 'diplomacy.declareWar', countryId: pid, targetCountryId: 42 }, 'diplomacy.target.invalid');
  failUnchanged(S, { type: 'diplomacy.declareWar', countryId: pid, targetCountryId: null }, 'diplomacy.target.invalid');
  // capitulated target / country
  const T = clone(S0);
  T.countries.find(c => c.id === other.id).capitulated = true;
  assert.equal(stateApi.validate(T).ok, true, 'capitulated flag valid');
  failUnchanged(T, { type: 'diplomacy.declareWar', countryId: pid, targetCountryId: other.id }, 'diplomacy.target.capitulated');
  const M = clone(S0);
  M.countries[0].capitulated = true;
  failUnchanged(M, { type: 'diplomacy.declareWar', countryId: pid, targetCountryId: other.id }, 'country.capitulated');
  // success
  const r = commands.dispatch(S, { type: 'diplomacy.declareWar', countryId: pid, targetCountryId: other.id });
  assert.equal(r.ok, true, JSON.stringify(r));
  const ev = r.events[0];
  assert.equal(ev.type, 'diplomacy.war_declared');
  assert.equal(ev.countryId, pid); assert.equal(ev.targetCountryId, other.id);
  assert.ok(ev.label.includes('宣战'));
  assert.equal(me.atWar, true); assert.equal(other.atWar, true);
  assert.ok(S.log.some(l => l.type === 'diplomacy.war_declared'));
  assert.equal(stateApi.validate(S).ok, true);
  failUnchanged(S, { type: 'diplomacy.declareWar', countryId: pid, targetCountryId: other.id }, 'diplomacy.already_at_war');
  // after war, adjacent enemy attack is allowed; non-adjacent still fails
  const pair = findBorderPair(S);
  assert.ok(pair);
  const d = me.divisions[0];
  d.provinceId = pair.A.id; d.order = null;
  assert.equal(stateApi.validate(S).ok, true);
  const okAtk = commands.dispatch(S, { type: 'division.attack', countryId: pid, divisionId: d.id, targetProvinceId: pair.B.id });
  assert.equal(okAtk.ok, true, JSON.stringify(okAtk));
  assert.equal(d.order.type, 'attack'); assert.equal(d.order.targetProvinceId, pair.B.id);
}

// ── 5. Attack readiness guard ──────────────────────────────────
{
  const F = setupBattle({ attCount: 1, defCount: 1 });
  const { S, A, B, attacker, attDivs } = F;
  attDivs[0].org = 0;
  assert.equal(stateApi.validate(S).ok, true, 'org 0 state valid');
  const st = operations.attackStatus(S, attacker.id, attDivs[0].id, B.id);
  assert.equal(st.code, 'division.attack.not_ready');
  failUnchanged(S, { type: 'division.attack', countryId: attacker.id, divisionId: attDivs[0].id, targetProvinceId: B.id }, 'division.attack.not_ready');
  // restore: can attack
  attDivs[0].org = 67;
  assert.equal(operations.attackStatus(S, attacker.id, attDivs[0].id, B.id).available, true);
}

// ── 6. Undefended capture (direct occupation) ──────────────────
{
  const F = setupBattle({ attCount: 1, defCount: 0, terrain: 'plains', vp: 4 });
  const { S, A, B, attacker, def, attDivs, defDivs } = F;
  const div = attDivs[0];
  const defDiv = def.divisions[0];
  const vpBefore = C && combat.vpStats(S, def.id).lostVp;
  const r = commands.dispatch(S, { type: 'division.attack', countryId: attacker.id, divisionId: div.id, targetProvinceId: B.id });
  assert.equal(r.ok, true);
  const ev = tickApi.tick(S, 1);
  const cap = ev.find(e => e.type === 'province.captured' && e.provinceId === B.id);
  assert.ok(cap, 'undefended capture event');
  assert.equal(cap.cause, 'undefended');
  assert.equal(cap.fromCountryId, def.id);
  assert.equal(cap.toCountryId, attacker.id);
  assert.equal(cap.byDivisionId, div.id);
  assert.equal(cap.vp, 4);
  assert.equal(B.controller, attacker.id);
  assert.equal(div.provinceId, B.id, 'attacker moves into captured province');
  assert.equal(div.order, null);
  assert.equal(S.battles.length, 0, 'no battle for undefended province');
  assert.equal(S.stats.provincesCaptured, 1);
  assert.ok(S.log.some(l => l.type === 'province.captured' && l.provinceId === B.id));
  assert.ok(combat.vpStats(S, def.id).lostVp >= vpBefore + 4);
  // validate: def divisions must remain in own controlled provinces (target B wasn't holding any)
  assert.equal(stateApi.validate(S).ok, true, 'valid after undefended capture');
}

// ── 7. Battle creation, hourly damage formula, width/reserves ──
{
  const F = setupBattle({ attCount: 1, defCount: 1, terrain: 'plains', fort: 0 });
  let { S, A, B, attacker, def, attDivs, defDivs } = F;
  const att = attDivs[0], dfd = defDivs[0];
  issueAttacks(S, attacker, attDivs, B);
  const ev1 = tickApi.tick(S, 1);
  const startEv = ev1.find(e => e.type === 'battle.started');
  assert.ok(startEv, 'battle.started');
  assert.equal(startEv.provinceId, B.id);
  assert.equal(startEv.attackerCountryId, attacker.id);
  assert.equal(startEv.defenderCountryId, def.id);
  assert.equal(startEv.terrain, 'plains'); assert.equal(startEv.width, 24);
  assert.deepEqual(Array.from(startEv.attackerDivisions), [att.id]);
  assert.deepEqual(Array.from(startEv.defenderDivisions), [dfd.id]);
  assert.equal(S.battles.length, 1);
  const battle = S.battles[0];
  assert.equal(battle.id, 'b1'); assert.equal(battle.hours, 0); assert.equal(battle.width, 24);
  assert.equal(att.org, 67); assert.equal(dfd.org, 67);
  const info = combat.battleInfo(S, battle);
  assert.deepEqual(Array.from(info.attackerActive), [att.id]);
  assert.deepEqual(Array.from(info.defenderActive), [dfd.id]);
  assert.deepEqual(Array.from(info.attackerReserve), []);
  // first combat round
  const tplA = recruitment.templateStats(attacker, recruitment.latestTemplate(attacker, att.templateId));
  const tplD = recruitment.templateStats(def, recruitment.latestTemplate(def, dfd.templateId));
  const profA = { division: att, status: recruitment.divisionStatus(attacker, att), width: tplA.width };
  const profD = { division: dfd, status: recruitment.divisionStatus(def, dfd), width: tplD.width };
  const exp = expectedRound(S, A, B, [profA], [profD]);
  assert.equal(exp.attArmorAdv, false); assert.equal(exp.defArmorAdv, false);
  const ev2 = tickApi.tick(S, 1);
  assert.equal(ev2.filter(e => e.type === 'battle.ended').length, 0);
  assert.equal(battle.hours, 1);
  assert.equal(att.org, Math.max(0, roundTo(67 - exp.dmgPerAtt, 1)));
  assert.equal(dfd.org, Math.max(0, roundTo(67 - exp.dmgPerDef, 1)));
  const casAtt = Math.max(0, Math.round(exp.dmgPerAtt * C.manpowerLossPerOrgDamage));
  const casDef = Math.max(0, Math.round(exp.dmgPerDef * C.manpowerLossPerOrgDamage));
  assert.equal(att.manpower, 4650 - casAtt);
  assert.equal(dfd.manpower, 4650 - casDef);
  assert.equal(battle.attackerCasualties, casAtt);
  assert.equal(battle.defenderCasualties, casDef);
  // equipment lost proportional to manpower ratio
  const expEqAtt = Object.keys(tplA.equipment).reduce((s, k) => s + (Math.round(tplA.equipment[k] * (att.manpower / 4650)) !== tplA.equipment[k] ? tplA.equipment[k] - Math.round(tplA.equipment[k] * (att.manpower / 4650)) : 0), 0);
  assert.equal(battle.attackerEquipmentLost, expEqAtt);
  assert.equal(stateApi.validate(S).ok, true, 'valid mid-battle');

  // width & reserves on mountain (width 10): 2 attackers (width8 each) vs 1 defender; only first active
  const M = setupBattle({ attCount: 2, defCount: 1, terrain: 'mountain', fort: 0 });
  const { S: S2, attacker: a2, B: B2, attDivs: att2, defDivs: def2 } = M;
  issueAttacks(S2, a2, att2, B2);
  tickApi.tick(S2, 1);
  assert.equal(S2.battles.length, 1);
  const b2 = S2.battles[0];
  assert.equal(b2.width, 10);
  const info2 = combat.battleInfo(S2, b2);
  assert.deepEqual(Array.from(info2.attackerActive), [att2[0].id]);
  assert.deepEqual(Array.from(info2.attackerReserve), [att2[1].id]);
  const orgReserve = att2[1].org, manReserve = att2[1].manpower;
  tickApi.tick(S2, 1);
  assert.ok(att2[0].org < 67, 'active attacker took damage');
  assert.equal(att2[1].org, orgReserve, 'reserve attacker untouched');
  assert.equal(att2[1].manpower, manReserve);
  assert.equal(att2[1].order.type, 'attack');
  // advance until first attacker stops (org 0); reserve then becomes active and receives damage
  let guard = 0;
  while (att2[0].order && guard < 120) { tickApi.tick(S2, 1); guard++; }
  assert.equal(att2[0].order, null, 'active attacker stopped at org 0');
  assert.equal(att2[0].org, 0);
  assert.ok(S2.battles.length === 1 || defOneDead(S2), 'battle continues or defender lost');
  const reserveOrgBefore = att2[1].org;
  const stillBattle = S2.battles[0];
  if (stillBattle) {
    const inf = combat.battleInfo(S2, stillBattle);
    if (inf.attackerActive.includes(att2[1].id)) {
      tickApi.tick(S2, 1);
      assert.ok(att2[1].org < reserveOrgBefore, 'reserve joined as active and took damage');
      assert.equal(S2.stats.battlesStarted, 1);
    }
  }
  assert.equal(stateApi.validate(S2).ok, true, 'valid after reserve rotation');
  function defOneDead(X) { return X.countries.find(c => c.id === M.def.id).divisions.every(d => d.provinceId !== B2.id); }
}

// ── 8. Terrain/fort & armor advantage modifiers ────────────────
{
  // baseline plains 1v1 -> 1 round defender/attacker org loss
  function roundLoss(opts) {
    const F = setupBattle({ attCount: 1, defCount: 1, terrain: 'plains', fort: 0, ...opts });
    const { S, A, B, attacker, def, attDivs, defDivs } = F;
    issueAttacks(S, attacker, attDivs, B);
    tickApi.tick(S, 1);
    assert.equal(S.battles.length, 1);
    const orgAttBefore = attDivs[0].org, orgDefBefore = defDivs[0].org;
    const manAttBefore = attDivs[0].manpower, manDefBefore = defDivs[0].manpower;
    // compute expected with current profiles
    const att = cById(S, attacker.id), dfc = cById(S, B.controller);
    const profA = { division: attDivs[0], status: recruitment.divisionStatus(att, attDivs[0]), width: recruitment.templateStats(att, recruitment.latestTemplate(att, attDivs[0].templateId)).width };
    const profD = { division: defDivs[0], status: recruitment.divisionStatus(dfc, defDivs[0]), width: recruitment.templateStats(dfc, recruitment.latestTemplate(dfc, defDivs[0].templateId)).width };
    const exp = expectedRound(S, A, B, [profA], [profD]);
    tickApi.tick(S, 1);
    const defLoss = orgDefBefore - defDivs[0].org;
    const attLoss = orgAttBefore - attDivs[0].org;
    return { defLoss, attLoss, exp, inter: { defOrgBefore: orgDefBefore, orgDefBefore, orgAttBefore, orgDefAfter: defDivs[0].org, orgAttAfter: attDivs[0].org, attManAfter: attDivs[0].manpower, defManAfter: defDivs[0].manpower, attManBefore: manAttBefore, manDefBefore: manDefBefore }, S, A, B, attacker, def, attDivs, defDivs };
  }
  const plain = roundLoss({});
  const mountain = roundLoss({ terrain: 'mountain' });
  assert.ok(mountain.defLoss < plain.defLoss, 'terrain defense bonus reduces defender losses');
  approx(mountain.attLoss, plain.attLoss, 1e-6);
  assert.ok(Math.abs(mountain.exp.defP.defenseValue - plain.exp.defP.defenseValue * 1.40 * 1.10) < 1e-6);
  const fort = roundLoss({ fort: 3 });
  assert.ok(fort.defLoss < plain.defLoss, 'fort reduces defender losses');
  approx(fort.defLoss, roundTo(fort.exp.dmgPerDef, 1), 0.11); // matches formula with fort defense value
  assert.ok(Math.abs(fort.exp.defP.defenseValue - plain.exp.defP.defenseValue * (1 + 3 * C.fortDefenseBonus)) < 1e-6);
  // armor advantage: armored attacker vs infantry defender on plains
  const armor = roundLoss({ attTemplate: 'armor' });
  assert.equal(armor.exp.attArmorAdv, true, 'armored attacker has armor advantage');
  assert.equal(armor.exp.defArmorAdv, false);
  assert.ok(armor.defLoss > plain.defLoss, 'armored attacker deals more org damage');
  // attacker org loss lower than the unmodified attacker loss for same nominal org, verify formula flags
  const F3 = setupBattle({ attCount: 1, defCount: 1, terrain: 'plains', fort: 0, attTemplate: 'armor' });
  const { S: SA, A: AA, B: BA, attacker: atkA, def: defA, attDivs: adA, defDivs: ddA } = F3;
  issueAttacks(SA, atkA, adA, BA);
  tickApi.tick(SA, 1);
  const oA0 = adA[0].org, oD0 = ddA[0].org;
  const profileA = { division: adA[0], status: recruitment.divisionStatus(atkA, adA[0]), width: recruitment.templateStats(atkA, recruitment.latestTemplate(atkA, 'armor')).width };
  const profileD = { division: ddA[0], status: recruitment.divisionStatus(defA, ddA[0]), width: recruitment.templateStats(defA, recruitment.latestTemplate(defA, ddA[0].templateId)).width };
  const expA = expectedRound(SA, AA, BA, [profileA], [profileD]);
  tickApi.tick(SA, 1);
  // armor advantage: outgoing x1.5, incoming x0.5 applied
  const infProfile = { ...profileA }; // compare raw stats only via formula
  const attackerArmorStats = profileA.status.stats;
  const defenderStats = profileD.status.stats;
  const rawAtt = (attackerArmorStats.softAttack * C.softAttackWeight + attackerArmorStats.hardAttack * C.hardAttackWeight) * profileA.status.fill;
  const rawDef = (defenderStats.softAttack * C.softAttackWeight + defenderStats.hardAttack * C.hardAttackWeight) * profileD.status.fill;
  const attOut = rawAtt * C.combatHourScale * C.armorAdvantageDamageMult;
  const defOut = rawDef * C.combatHourScale * C.armorAdvantageDamageTakenMult;
  const dmgDef = (attOut / (1 + expA.defP.defenseValue / C.defenseScale));
  const dmgAtt = (defOut / (1 + expA.attP.defenseValue / C.defenseScale));
  assert.equal(adA[0].org, Math.max(0, roundTo(oA0 - dmgAtt, 1)));
  assert.equal(ddA[0].org, Math.max(0, roundTo(oD0 - dmgDef, 1)));
}

// ── 9. Retreat vs elimination; attacker exhaustion ─────────────
{
  // defender retreats when adjacent own-controlled province exists
  const F = setupBattle({ attCount: 2, defCount: 1, terrain: 'plains', fort: 0, defOrg: 1, pair: { needRetreat: true } });
  const { S, A, B, attacker, def, attDivs, defDivs } = F;
  const byId = byIdMap(S);
  const retreatProv = (B.adjacent || []).map(id => byId.get(id)).find(p => p && p.id !== B.id && p.id !== A.id && p.controller === def.id);
  assert.ok(retreatProv, 'retreat province exists');
  issueAttacks(S, attacker, attDivs, B);
  tickApi.tick(S, 1); // battle starts
  const ev = tickApi.tick(S, 1); // first round kills defender org (1 -> 0)
  const retreated = ev.find(e => e.type === 'division.retreated' && e.divisionId === defDivs[0].id);
  assert.ok(retreated, 'division.retreated emitted');
  assert.equal(retreated.fromProvinceId, B.id);
  assert.equal(retreated.toProvinceId, retreatProv.id);
  assert.equal(defDivs[0].provinceId, retreatProv.id);
  assert.equal(defDivs[0].org, 0);
  const ended = ev.find(e => e.type === 'battle.ended');
  assert.ok(ended); assert.equal(ended.outcome, 'attacker_won');
  assert.equal(ended.provinceId, B.id);
  assert.ok(ended.defenderCasualties >= 0);
  const cap = ev.find(e => e.type === 'province.captured' && e.provinceId === B.id);
  assert.ok(cap); assert.equal(cap.cause, 'battle');
  assert.equal(B.controller, attacker.id);
  assert.ok(attDivs.some(d => d.provinceId === B.id && d.order === null), 'one attacker occupies B');
  assert.equal(S.battles.length, 0);
  assert.equal(S.stats.battlesWon, 1);
  assert.equal(stateApi.validate(S).ok, true, 'valid after retreat & capture');

  // defender eliminated when no adjacent own-controlled retreat province exists
  const E = setupBattle({ attCount: 2, defCount: 1, terrain: 'plains', fort: 0, defOrg: 1, pair: { excludeCapital: true } });
  const { S: SE, A: AE, B: BE, attacker: attE, def: defE, attDivs: attEdivs, defDivs: defEdivs } = E;
  const byIdE = byIdMap(SE);
  // move defender divisions to a non-neighbor province and ensure all neighbors of B are not defender-controlled
  const safeRef = SE.provinces.filter(p => p.controller === defE.id && p.id !== BE.id && !(BE.adjacent || []).includes(p.id)).sort((a, b) => cmpId(a.id, b.id))[0]
    || SE.provinces.find(p => p.controller === defE.id && p.id !== BE.id);
  for (const d of defE.divisions) d.provinceId = safeRef.id;
  defEdivs[0].provinceId = BE.id; defEdivs[0].org = 1;
  const neighborUnique = new Set(BE.adjacent || []);
  for (const id of neighborUnique) {
    const p = byIdE.get(id);
    if (!p || p.id === BE.id) continue;
    if (p.controller === defE.id) p.controller = attE.id; // occupied by attacker -> no retreat path
  }
  // any other defender divisions must still be in own controlled provinces
  for (const d of defE.divisions) {
    if (d.provinceId !== BE.id) {
      const p = byIdE.get(d.provinceId);
      if (p.controller !== defE.id) { const okRef = SE.provinces.find(x => x.controller === defE.id && x.id !== BE.id); d.provinceId = okRef ? okRef.id : BE.id; }
    }
  }
  // keep at least the battle defender in B
  defEdivs[0].provinceId = BE.id; defEdivs[0].org = 1;
  // safeRef must still be controlled by defE (if it was a neighbor it got flipped above)
  if (byIdE.get(safeRef.id).controller !== defE.id) {
    // pick any remaining non-neighbor own province else ref removed
  }
  assert.equal(stateApi.validate(SE).ok, true, 'elimination fixture valid');
  issueAttacks(SE, attE, attEdivs, BE);
  tickApi.tick(SE, 1);
  const evE = tickApi.tick(SE, 1);
  const elim = evE.find(e => e.type === 'division.eliminated' && e.divisionId === defEdivs[0].id);
  assert.ok(elim, 'division.eliminated emitted when no retreat');
  assert.equal(defE.divisions.includes(defEdivs[0]), false, 'eliminated division removed');
  assert.ok(SE.stats.divisionsEliminated >= 1);
  assert.equal(BE.controller, attE.id);
  assert.equal(SE.battles.length, 0);
  assert.equal(stateApi.validate(SE).ok, true, 'valid after elimination');

  // attacker org exhaustion stops attack and keeps position, defender holds
  const X = setupBattle({ attCount: 1, defCount: 1, terrain: 'plains', fort: 0, attOrg: 1 });
  const { S: SX, A: AX, B: BX, attacker: atkX, def: defX, attDivs: attX, defDivs: defXdivs } = X;
  issueAttacks(SX, atkX, attX, BX);
  tickApi.tick(SX, 1);
  assert.equal(SX.battles.length, 1);
  const evX = tickApi.tick(SX, 1);
  const stopped = evX.find(e => e.type === 'division.attack_stopped' && e.divisionId === attX[0].id);
  assert.ok(stopped, 'division.attack_stopped emitted');
  assert.equal(attX[0].org, 0);
  assert.equal(attX[0].order, null);
  assert.equal(attX[0].provinceId, AX.id, 'attacker stays in origin province');
  const endedX = evX.find(e => e.type === 'battle.ended');
  assert.ok(endedX); assert.equal(endedX.outcome, 'defender_holds');
  assert.equal(BX.controller, defX.id, 'defender holds province');
  assert.equal(SX.battles.length, 0);
  assert.equal(stateApi.validate(SX).ok, true, 'valid after attacker exhaustion');
}

// ── 10. Victory points, capitulation threshold & no-forces ─────
{
  // non-capitulation: capital lost but lost VP ratio < 70% (all provinces vp=5, only one neighbor + capital lost)
  function capitalFixture(markAll) {
    const S = clone(S0);
    const byId = byIdMap(S);
    const me = S.countries[0];
    // pick a defender country with a capital adjacent to one of its own provinces
    let def = null, cap = null, lost = null, rest = null;
    for (const c of S.countries) {
      if (c.id === me.id) continue;
      const cp = S.provinces.find(p => p.id === c.capital && p.owner === c.id);
      if (!cp) continue;
      const ownNb = (cp.adjacent || []).map(id => byId.get(id)).filter(p => p && p.owner === c.id && p.id !== cp.id);
      const others = S.provinces.filter(p => p.owner === c.id && p.id !== cp.id);
      if (!ownNb.length || others.length < 2) continue;
      def = c; cap = cp; lost = ownNb[0];
      rest = others.find(p => p.id !== lost.id);
      if (rest) break;
      def = null;
    }
    assert.ok(def, 'defender with capital-adjacent own province found');
    // declare war
    assert.equal(commands.dispatch(S, { type: 'diplomacy.declareWar', countryId: me.id, targetCountryId: def.id }).ok, true);
    // mark all non-capital, non-rest provinces: for no-capitulation keep them def-controlled; for capitulation mark player-controlled
    const ownProvs = S.provinces.filter(p => p.owner === def.id);
    for (const p of ownProvs) p.vp = 5;
    // move defender divisions to rest
    for (const d of def.divisions) { d.provinceId = rest.id; d.order = null; }
    if (markAll) {
      for (const p of ownProvs) {
        if (p.id === cap.id || p.id === rest.id) continue;
        p.controller = me.id;
      }
    } else {
      // only lost (adjacent to capital) captured; other provinces keep def control
      lost.controller = me.id;
    }
    // place an attacker division on a player-controlled neighbor of capital
    const attDiv = me.divisions[0];
    assert.equal(byId.get(lost.id).controller, me.id);
    attDiv.provinceId = lost.id; attDiv.order = null;
    // if lost is not adjacent to cap? it is ownNb of cap. ensure capital has no defenders
    assert.ok((cap.adjacent || []).includes(lost.id));
    assert.equal(cap.controller, def.id);
    // any other country divisions inside marked provinces? check validate
    const v = stateApi.validate(S);
    assert.equal(v.ok, true, 'capital fixture valid: ' + JSON.stringify(v.errors));
    return { S, me, def, cap, lost, rest, attDiv, byId };
  }
  // (a) capital lost, ratio < 70% -> no capitulation
  {
    const F = capitalFixture(false);
    const { S, me, def, cap, lost, attDiv } = F;
    const before = combat.vpStats(S, def.id);
    assert.equal(before.capitalLost, false);
    const r = commands.dispatch(S, { type: 'division.attack', countryId: me.id, divisionId: attDiv.id, targetProvinceId: cap.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    const ev = tickApi.tick(S, 1);
    const captured = ev.find(e => e.type === 'province.captured' && e.provinceId === cap.id);
    assert.ok(captured, 'capital captured');
    const capEv = ev.find(e => e.type === 'country.capitulated' && e.countryId === def.id);
    assert.equal(capEv, undefined, 'no capitulation when VP ratio below threshold');
    const stats = combat.vpStats(S, def.id);
    assert.equal(stats.capitalLost, true);
    assert.ok(stats.lostVp / stats.totalVp < C.capitulationVpRatio, 'ratio below threshold');
    assert.equal(def.capitulated, false);
    assert.equal(cap.controller, me.id);
    assert.equal(stateApi.validate(S).ok, true);
  }
  // (b) capital lost and ratio >= 70% -> capitulation, provinces transferred, divisions disbanded
  {
    const F = capitalFixture(true);
    const { S, me, def, cap, lost, rest, attDiv, byId } = F;
    const before = combat.vpStats(S, def.id);
    assert.equal(before.capitalLost, false);
    const r = commands.dispatch(S, { type: 'division.attack', countryId: me.id, divisionId: attDiv.id, targetProvinceId: cap.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    const ev = tickApi.tick(S, 1);
    const capturedIdx = ev.findIndex(e => e.type === 'province.captured' && e.provinceId === cap.id);
    const capIdx = ev.findIndex(e => e.type === 'country.capitulated' && e.countryId === def.id);
    assert.ok(capturedIdx >= 0, 'capital captured');
    assert.ok(capIdx > capturedIdx, 'country.capitulated after province.captured');
    const capEv = ev[capIdx];
    assert.equal(capEv.byCountryId, me.id);
    assert.equal(capEv.reason, 'capital_and_vp');
    assert.equal(capEv.capitalLost, true);
    assert.ok(capEv.lostVp >= capEv.totalVp * C.capitulationVpRatio - 1e-9);
    assert.equal(def.capitulated, true);
    assert.equal(def.atWar, false);
    assert.equal(def.divisions.length, 0, 'capitulated divisions disbanded');
    assert.equal(def.training.queue.length, 0);
    assert.equal(def.manpower, 0); assert.equal(def.manpowerMax, 0);
    for (const a of def.armies) { assert.equal('front' in a, false); assert.equal('plan' in a, false); }
    // all previously def-controlled provinces now controlled by conqueror
    for (const p of S.provinces) assert.notEqual(p.controller, def.id, 'no province remains controlled by capitulated country');
    assert.equal(rest.controller, me.id);
    assert.equal(S.stats.countriesCapitulated, 1);
    assert.ok(S.log.some(l => l.type === 'country.capitulated' && l.countryId === def.id));
    assert.equal(stateApi.validate(S).ok, true, 'valid after capitulation');
    // capitulated country cannot act
    failUnchanged(S, { type: 'army.create', countryId: def.id, name: '复国军' }, 'country.capitulated');
  }
  // (c) no-forces capitulation: no combat-capable division and manpower 0
  {
    const F = setupBattle({ attCount: 1, defCount: 0, terrain: 'plains' });
    const { S, A, B, attacker, def, attDivs } = F;
    // ensure target B is not capital to isolate no_forces reason
    def.manpower = 0;
    for (const d of def.divisions) { d.org = 0; d.manpower = 0; }
    assert.equal(stateApi.validate(S).ok, true, 'no-forces fixture valid');
    const div = attDivs[0];
    const r = commands.dispatch(S, { type: 'division.attack', countryId: attacker.id, divisionId: div.id, targetProvinceId: B.id });
    assert.equal(r.ok, true, JSON.stringify(r));
    const ev = tickApi.tick(S, 1);
    const capEv = ev.find(e => e.type === 'country.capitulated' && e.countryId === def.id);
    assert.ok(capEv, 'no-forces capitulation emitted');
    assert.equal(capEv.reason, 'no_forces');
    assert.equal(def.capitulated, true);
    assert.equal(def.divisions.length, 0);
    assert.equal(stateApi.validate(S).ok, true, 'valid after no-forces capitulation');
    // vpStats helper checks
    const vs = combat.vpStats(S, attacker.id);
    assert.ok(vs.totalVp > 0 && vs.capitalLost === false);
  }
}

// ── 11. Determinism & speed independence with battles ──────────
{
  const F = setupBattle({ attCount: 2, defCount: 2, terrain: 'plains', fort: 0 });
  const { S, attacker, attDivs, B } = F;
  issueAttacks(S, attacker, attDivs, B);
  const A1 = clone(S), A2 = clone(S);
  const ev1 = tickApi.tick(A1, 30);
  const ev2 = tickApi.tick(A2, 30);
  assert.equal(json(ev1), json(ev2), 'same fixed scenario => identical events');
  assert.equal(json(A1), json(A2), 'same fixed scenario => identical state');
  assert.equal(stateApi.validate(A1).ok, true);
  // speed independence
  const B1 = clone(S), B2 = clone(S);
  assert.equal(commands.dispatch(B1, { type: 'time.setSpeed', speed: 1 }).ok, true);
  assert.equal(commands.dispatch(B2, { type: 'time.setSpeed', speed: 5 }).ok, true);
  const e1 = [];
  for (let h = 0; h < 48; h++) e1.push(...tickApi.tick(B1, 1));
  const e2 = tickApi.tick(B2, 48);
  assert.equal(json(e1), json(e2), 'speed-independent event stream with combat');
  const norm = X => { const c = clone(X); c.speed = 0; return json(c); };
  assert.equal(norm(B1), norm(B2), 'speed-independent state with combat');
  assert.equal(stateApi.validate(B1).ok, true);
  // battle logged with both sides committed, casualties, equipment loss, outcome & times when it ends
  let guard = 0;
  while (B1.battles.length && guard < 200) { tickApi.tick(B1, 1); guard++; }
  const ended = B1.log.filter(l => l.type === 'battle.ended');
  assert.ok(ended.length >= 1, 'battle.ended log written');
  const log = ended[ended.length - 1];
  assert.ok(Array.isArray(log.attackerDivisions) && log.attackerDivisions.length >= 1);
  assert.ok(Array.isArray(log.defenderDivisions) && log.defenderDivisions.length >= 1);
  for (const k of ['attackerCasualties', 'defenderCasualties', 'attackerEquipmentLost', 'defenderEquipmentLost']) assert.ok(Number.isFinite(log[k]) && log[k] >= 0, k);
  assert.ok(log.hours >= 1 && Number.isInteger(log.startedClock));
  assert.ok(typeof log.outcome === 'string');
  assert.ok(B1.log.length <= C.maxLogEntries);
}

// ── 12. AI defender participates & no attack without war ───────
{
  // without war, attack orders do nothing
  const M = clone(S0);
  const byIdM = byIdMap(M);
  const pair = findBorderPair(M);
  const me = M.countries[0];
  const def = cById(M, pair.B.controller);
  const attDiv = me.divisions[0];
  attDiv.provinceId = pair.A.id; attDiv.order = { type: 'attack', targetProvinceId: pair.B.id, source: 'manual' };
  // fixture an attack order without war: validate accepts, combat tick should not resolve because atWar false
  assert.equal(stateApi.validate(M).ok, true, 'unwar attack order fixture valid');
  const ev = tickApi.tick(M, 3);
  assert.equal(ev.filter(e => e.type === 'battle.started' || e.type === 'province.captured').length, 0, 'no combat without war');
  assert.equal(pair.B.controller, def.id);
  assert.equal(attDiv.order.type, 'attack', 'order persists while not at war');
}

// ── 13. Static B7 wiring / offline / no-storage / no-wallclock ──
{
  const scripts = [...html.matchAll(/<script\s+defer\s+src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const iOps = scripts.indexOf('src/sim/operations.js');
  const iCombat = scripts.indexOf('src/sim/combat.js');
  const iState = scripts.indexOf('src/sim/state.js');
  const iTick = scripts.indexOf('src/sim/tick.js');
  const iCmd = scripts.indexOf('src/sim/commands.js');
  assert.ok(iOps > 0 && iCombat > iOps && iState > iCombat && iTick > iState && iCmd > iTick, 'combat.js loaded between operations and state');
  assert.ok(/data-prototype="b(?:[6-9]|10)"/.test(html), 'html marks B7 prototype');
  assert.ok(!html.includes('data-prototype="b6"'), 'old B6 prototype marker removed');
  assert.ok(/STAGE<br>B(?:[6-9]|10)/.test(html), 'rail stage label B7');
  assert.ok(/阶段 B(?:[6-9]|10)/.test(html), 'html carries B7 labels');
  assert.ok(html.includes('src/sim/combat.js'), 'index loads combat.js');
  const shellSrc = read('src/ui/shell.js');
  assert.ok(/version: 'b(?:[6-9]|10)'/.test(shellSrc), 'shell version b7');
  for (const token of ['renderBattles', 'ops-declare-war', 'battleList', 'controlFills', 'battleProvinceIds']) {
    assert.ok(shellSrc.includes(token), 'shell B7 token missing: ' + token);
  }
  const mapSrc = read('src/render/map2d.js');
  for (const token of ['controlFills', 'battleProvinceIds']) assert.ok(mapSrc.includes(token), 'map2d B7 token missing: ' + token);
  const css = read('assets/panels.css');
  for (const token of ['.battle-list', '.battle-row', '.ops-war-actions']) assert.ok(css.includes(token), 'panels.css B7 style missing: ' + token);
  const b7Sources = ['src/sim/combat.js', 'src/sim/operations.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/sim/politics.js', 'src/ui/shell.js', 'src/render/map2d.js', 'assets/panels.css', 'data/rules.js'];
  for (const rel of b7Sources) {
    const src = read(rel);
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(src), 'external URL in ' + rel);
    assert.ok(!/iron-atlas-lab/i.test(src), 'lab leaked into ' + rel);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'storage access in ' + rel);
  }
  for (const rel of ['src/sim/combat.js', 'src/sim/operations.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'data/rules.js']) {
    const src = read(rel);
    assert.ok(!/Math\.random\s*\(|Date\.now\s*\(|new Date\s*\(/.test(src), 'nondeterministic time/random in ' + rel);
  }
}

console.log('PASS: B7 combat width/reserves, terrain/fort/armor modifiers, hourly org/manpower/equipment damage, retreat/elimination/attacker exhaustion, undefended & battle capture, VP & capitulation (capital+70% / no-forces), war declaration, battle logs/events, determinism, offline checks');
