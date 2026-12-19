// B5 automated audit: division templates (4 battalions + 3 supports, immutable versions),
// derived stats with tech/law modifiers, manpower pool, training queue & equipment issue priority,
// deployment (land-connected), reinforcement/org recovery, template upgrade & cancel refunds, determinism.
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
const recruitment = IA.sim.recruitment;
const production = IA.sim.production;
const stateApi = IA.sim.state;
const tickApi = IA.sim.tick;
const commands = IA.sim.commands;
const samplePanels = IA.data.fixture.panels;
const RC = rules.recruitment;

const clone = S => stateApi.clone(S);
const json = S => JSON.stringify(S);
const approx = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`);
const round1 = v => Math.round((v + Number.EPSILON) * 10) / 10;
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
function withFactories(S, count) {
  const C = clone(S);
  const c = C.countries[0];
  const regions = C.regions.filter(r => r.owner === c.id);
  const r0 = regions[0];
  const delta = count - production.totalMilitaryFactories(C, c.id);
  if (delta > 0) { r0.militaryFactories += delta; r0.factorySlots += delta; }
  assert.equal(stateApi.validate(C).ok, true, 'withFactories valid');
  return C;
}
function setEquip(C, vals, countryId) {
  const c = countryId ? C.countries.find(x => x.id === countryId) : C.countries[0];
  for (const k of recruitment.EQUIP_KEYS) if (vals[k] !== undefined) c.equipment[k] = vals[k];
  return C;
}
function equipMap(vals) {
  const out = {};
  for (const k of recruitment.EQUIP_KEYS) out[k] = vals[k] || 0;
  return out;
}
function dayEventsOf(events, type, countryId) {
  return events.filter(e => e.type === type && (!countryId || e.countryId === countryId));
}
function buildState(f) {
  return stateApi.create(wg.composeActiveWorld(preview, f.id, samplePanels));
}

// ── 1. Data tables ─────────────────────────────────────────────
assert.ok(Object.isFrozen(rules) && Object.isFrozen(rules.recruitment), 'rules deep frozen');
assert.ok(Object.isFrozen(RC.battalions.infantry) && Object.isFrozen(RC.battalions.infantry.equipment), 'unit defs frozen');
assert.equal(RC.populationPerProvince, 250000);
assert.equal(RC.maxBattalions, 5);
assert.equal(RC.maxSupports, 3);
assert.equal(RC.maxQueueLength, 12);
assert.equal(RC.maxTrainingPerOrder, 10);
assert.equal(RC.trainingCancelRefundRatio, 0.5);
assert.equal(RC.orgRecoveryPerDay, 6);
assert.equal(RC.upgradeOrgPenalty, 0.4);
assert.equal(RC.maxOrg, 100);
assert.equal(RC.defaultDivisionTemplate, 'infantry');
assert.deepEqual(Array.from(RC.battalionOrder), ['infantry', 'artillery', 'armor', 'motorized']);
assert.deepEqual(Array.from(RC.supportOrder), ['engineer', 'recon', 'fieldHospital']);
assert.equal(Object.keys(RC.battalions).length, 4);
assert.equal(Object.keys(RC.supports).length, 3);
assert.equal(RC.defaultTemplates.length, 4);
assert.deepEqual(Array.from(RC.defaultTemplates, t => t.id), ['infantry', 'armor', 'artillery', 'motorized']);
assert.equal(RC.defaultTemplates[0].battalions.length, 4);
assert.equal(RC.defaultTemplates[0].supports.length, 2);
assert.equal(RC.defaultTemplates[1].battalions.length, 4);
assert.equal(RC.defaultTemplates[1].supports.length, 3);
for (const id of RC.battalionOrder) {
  const u = recruitment.battalionDef(id);
  assert.ok(u && u.label && u.short && u.glyph && u.group, id + ' fields');
  for (const k of ['org', 'hp', 'softAttack', 'hardAttack', 'defense', 'breakthrough', 'armor', 'piercing', 'speed', 'width', 'supply', 'trainDays', 'manpower']) {
    assert.ok(Number.isFinite(u[k]) && u[k] >= 0, `${id}.${k}`);
  }
  assert.ok(u.manpower > 0 && u.width > 0 && u.trainDays > 0);
  for (const k of Object.keys(u.equipment)) {
    assert.ok(recruitment.EQUIP_KEYS.includes(k), `${id} equipment key ${k}`);
    assert.ok(u.equipment[k] > 0);
  }
}
for (const id of RC.supportOrder) {
  const s = recruitment.supportDef(id);
  assert.ok(s && s.label && s.short, id + ' fields');
  assert.ok(s.manpower > 0 && s.trainDays > 0);
  for (const k of Object.keys(s.equipment)) assert.ok(recruitment.EQUIP_KEYS.includes(k), `${id} equipment key ${k}`);
}
for (const t of RC.defaultTemplates) {
  for (const id of t.battalions) assert.ok(RC.battalions[id], t.id + ' battalion ' + id);
  for (const id of t.supports) assert.ok(RC.supports[id], t.id + ' support ' + id);
}
assert.equal(recruitment.battalionDef('mech'), null);
assert.equal(recruitment.supportDef('medic'), null);

// ── 2. Preview world & initial state ───────────────────────────
let preview = null;
for (const seed of ['HL-B5-TEST', 'HL-B5-ALT', 'HL-B2-TEST', 'HL-B4-TEST']) {
  const p = wg.generate({ size: 'standard', factions: 10, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed });
  if (p.factions.some(f => f.ideologyId === 'parliament') && p.factions.some(f => f.ideologyId === 'junta')) { preview = p; break; }
}
assert.ok(preview, 'preview with parliament & junta found');
const parlF = preview.factions.find(f => f.ideologyId === 'parliament');
const juntaF = preview.factions.find(f => f.ideologyId === 'junta');
const S0 = buildState(parlF);
const pid = S0.playerId;
const me0 = S0.countries[0];
assert.equal(stateApi.validate(S0).ok, true, 'initial B5 state valid');
assert.equal(me0.ideologyId, 'parliament');
assert.deepEqual(Array.from(me0.templates, t => [t.id, t.version, t.name]), [['infantry', 1, '步兵师'], ['armor', 1, '装甲师'], ['artillery', 1, '炮兵师'], ['motorized', 1, '摩托化师']]);
assert.equal(me0.training.queue.length, 0);
assert.equal(me0.training.nextId, 1);
assert.equal(me0.nextTemplateSeq, 1);
assert.equal(me0.nextDivisionId, 4, 'three initial divisions');
for (const k of recruitment.EQUIP_KEYS) assert.equal(me0.equipment[k], 0, 'initial equipment stock 0');
// default template stats (parliament: no army modifiers)
{
  const inf = recruitment.templateStats(me0, recruitment.latestTemplate(me0, 'infantry'));
  assert.equal(inf.manpower, 4650);
  assert.equal(inf.trainingDays, 8);
  assert.equal(inf.width, 8);
  assert.equal(inf.hp, 105);
  assert.equal(inf.org, 67);
  assert.equal(inf.softAttack, 48);
  assert.equal(inf.hardAttack, 8);
  assert.equal(inf.defense, 76);
  assert.equal(inf.breakthrough, 16);
  assert.equal(inf.armor, 0);
  assert.equal(inf.piercing, 2);
  assert.equal(inf.speed, 4);
  assert.equal(inf.supply, 5);
  assert.deepEqual({ ...inf.equipment }, { infantry: 60, support: 12, artillery: 0, armor: 0, truck: 0 });
  const arm = recruitment.templateStats(me0, recruitment.latestTemplate(me0, 'armor'));
  assert.equal(arm.manpower, 3800);
  assert.equal(arm.trainingDays, 11);
  assert.equal(arm.width, 10);
  assert.equal(arm.hp, 85);
  assert.equal(arm.org, 55.3);
  assert.equal(arm.softAttack, 53);
  assert.equal(arm.hardAttack, 20);
  assert.equal(arm.defense, 56);
  assert.equal(arm.breakthrough, 41);
  assert.equal(arm.armor, 18);
  assert.equal(arm.piercing, 12);
  assert.equal(arm.speed, 4.4);
  assert.equal(arm.supply, 6.8);
  assert.deepEqual({ ...arm.equipment }, { infantry: 25, support: 17, artillery: 0, armor: 16, truck: 5 });
  // previewTemplate matches templateStats
  const pv = recruitment.previewTemplate(me0, ['infantry', 'infantry', 'infantry', 'infantry'], ['engineer', 'fieldHospital']);
  assert.equal(pv.org, inf.org); assert.equal(pv.manpower, inf.manpower); assert.equal(pv.trainingDays, inf.trainingDays);
  assert.equal(recruitment.previewTemplate(me0, [], []), null);
  assert.equal(recruitment.previewTemplate(me0, ['mech'], []), null);
  assert.equal(recruitment.previewTemplate(me0, ['infantry', 'infantry', 'infantry', 'infantry', 'infantry', 'infantry'], []), null);
  assert.equal(recruitment.previewTemplate(me0, ['infantry'], ['engineer', 'recon', 'fieldHospital', 'engineer']), null);
}
// manpower pool formula
{
  const controlled = S0.provinces.filter(p => p.controller === me0.id).length;
  const mods = politics.combinedModifiers(me0);
  const expectedMax = Math.floor(controlled * RC.populationPerProvince * mods.manpowerRatio * (1 + mods.manpowerRatioMult) + 1e-9);
  assert.equal(recruitment.manpowerMax(S0, me0), expectedMax);
  assert.equal(me0.manpowerMax, expectedMax);
  assert.equal(me0.manpower, expectedMax, 'initial pool full');
  assert.ok(expectedMax > 4650 * 3, 'pool can afford several divisions');
}
// initial divisions full strength, from counters (2 at capital in army-1, 1 secondary in army-2 for player)
{
  assert.equal(me0.divisions.length, 3);
  assert.deepEqual(Array.from(me0.divisions, d => d.id), ['d1', 'd2', 'd3']);
  const st0 = recruitment.divisionStatus(me0, me0.divisions[0]);
  assert.equal(st0.isFull, true);
  assert.equal(st0.strength, 100);
  assert.equal(st0.fill, 1);
  assert.equal(st0.manpowerRatio, 1);
  assert.equal(st0.equipmentRatio, 1);
  assert.equal(st0.canUpgrade, false);
  assert.equal(st0.maxOrg, 67);
  const armies = new Set(me0.divisions.map(d => d.armyId));
  assert.ok(armies.has('army-1') && armies.has('army-2'), 'player initial divisions keep army ids');
  for (const d of me0.divisions) {
    const tpl = recruitment.findTemplate(me0, d.templateId, d.templateVersion);
    const stats = recruitment.templateStats(me0, tpl);
    assert.equal(d.templateId, 'infantry'); assert.equal(d.templateVersion, 1);
    assert.equal(d.manpower, stats.manpower);
    assert.deepEqual({ ...d.equipment }, { ...stats.equipment });
    assert.equal(d.org, stats.org);
    const prov = S0.provinces.find(p => p.id === d.provinceId);
    assert.ok(prov && prov.controller === me0.id, 'division starts in own controlled province');
    assert.ok(d.name.startsWith('步兵师 '));
  }
  assert.equal(me0.divisions.filter(d => d.armyId === 'army-1').length, 2);
  assert.equal(me0.divisions.filter(d => d.armyId === 'army-2').length, 1);
  for (const e of recruitment.EQUIP_KEYS) assert.equal(me0.equipment[e], 0, 'initial divisions do not consume stock');
  assert.equal(S0.stats.divisionsTrained, 0);
  assert.equal(S0.stats.divisionsUpgraded, 0);
  assert.equal(S0.stats.trainingCanceled, 0);
}
// deterministic creation & AI countries have full divisions/templates too
{
  const S0b = buildState(parlF);
  assert.equal(json(S0), json(S0b), 'state creation deterministic');
  for (const c of S0.countries) {
    assert.equal(c.divisions.length, 3, c.id + ' initial divisions');
    assert.equal(c.templates.length, 4);
    assert.ok(c.manpowerMax > 0 && c.manpower === c.manpowerMax);
  }
}
// junta modifiers: armyOrgMult +5%, manpowerRatioMult +10%
let SJ = null;
{
  SJ = buildState(juntaF);
  assert.equal(SJ.countries[0].ideologyId, 'junta');
  assert.equal(stateApi.validate(SJ).ok, true);
  const jme = SJ.countries[0];
  const mods = politics.combinedModifiers(jme);
  approx(mods.armyOrgMult, 0.05, 1e-9);
  approx(mods.manpowerRatioMult, 0.10, 1e-9);
  const controlled = SJ.provinces.filter(p => p.controller === jme.id).length;
  const expectedMax = Math.floor(controlled * RC.populationPerProvince * mods.manpowerRatio * 1.10 + 1e-9);
  assert.equal(jme.manpowerMax, expectedMax, 'junta manpower multiplier');
  assert.equal(jme.manpower, expectedMax);
  const inf = recruitment.templateStats(jme, recruitment.latestTemplate(jme, 'infantry'));
  assert.equal(inf.org, round1(67 * 1.05), 'junta org +5%');
  assert.equal(jme.divisions[0].org, inf.org);
}

// ── 3. Derived stats react to tech/law modifiers ───────────────
{
  const S = clone(S0); const c = S.countries[0];
  c.research.completed = ['inf_eq_1', 'inf_eq_2']; // infantrySoftAttackMult +8%
  assert.equal(stateApi.validate(S).ok, true, 'inf tech state valid');
  const inf = recruitment.templateStats(c, recruitment.latestTemplate(c, 'infantry'));
  assert.equal(inf.softAttack, round1(48 * 1.08));
  assert.equal(inf.hardAttack, 8);

  const A = clone(S0); const ac = A.countries[0];
  ac.research.completed = ['arm_light_1', 'arm_light_2', 'arm_medium']; // armorBreakthroughMult +8%
  assert.equal(stateApi.validate(A).ok, true, 'armor tech state valid');
  const arm = recruitment.templateStats(ac, recruitment.latestTemplate(ac, 'armor'));
  assert.equal(arm.breakthrough, round1((16 + 16) * 1.08 + 5 + 4));

  const D = clone(S0); const dc = D.countries[0];
  dc.research.completed = ['doc_planning', 'doc_mobile']; // armySpeedMult +10%
  assert.equal(stateApi.validate(D).ok, true, 'doctrine tech state valid');
  const infD = recruitment.templateStats(dc, recruitment.latestTemplate(dc, 'infantry'));
  const armD = recruitment.templateStats(dc, recruitment.latestTemplate(dc, 'armor'));
  assert.equal(infD.speed, round1(4 * 1.10));
  assert.equal(armD.speed, round1(4 * 1.10 + 0.4));

  const L = clone(S0); const lc = L.countries[0];
  lc.laws.conscription = 'universal'; // armyOrgMult +5%
  assert.equal(stateApi.validate(L).ok, true, 'universal law state valid (manpower pool <= max)');
  const infL = recruitment.templateStats(lc, recruitment.latestTemplate(lc, 'infantry'));
  assert.equal(infL.org, round1(67 * 1.05));
}

// ── 4. State validation rejects corrupt B5 fields ──────────────
{
  const bad = (mutator, fragment) => {
    const C = clone(S0);
    mutator(C);
    const v = stateApi.validate(C);
    assert.equal(v.ok, false, 'validate must reject: ' + fragment);
    assert.ok(v.errors.some(e => e.includes(fragment)), `expected error containing ${fragment}, got ${JSON.stringify(v.errors)}`);
  };
  bad(C => { C.countries[0].manpower = -1; }, 'country.manpower');
  bad(C => { C.countries[0].manpower = 1.5; }, 'country.manpower');
  bad(C => { C.countries[0].manpower = C.countries[0].manpowerMax + 1; }, 'country.manpower');
  bad(C => { C.countries[0].manpowerMax = -5; }, 'country.manpower');
  bad(C => { C.countries[0].nextDivisionId = 0; }, 'country.b5ids');
  bad(C => { C.countries[0].nextTemplateSeq = 0; }, 'country.b5ids');
  bad(C => { C.countries[0].templates = []; }, 'country.templates');
  bad(C => { C.countries[0].templates.push({ ...C.countries[0].templates[0] }); }, 'country.template.duplicate');
  bad(C => { C.countries[0].templates[0].name = '   '; }, 'country.template:');
  bad(C => { C.countries[0].templates[0].version = 0; }, 'country.template:');
  bad(C => { C.countries[0].templates[0].battalions = []; }, 'country.template.battalions');
  bad(C => { C.countries[0].templates[0].battalions = ['infantry', 'infantry', 'infantry', 'infantry', 'infantry', 'infantry']; }, 'country.template.battalions');
  bad(C => { C.countries[0].templates[0].battalions = ['mech']; }, 'country.template.battalions');
  bad(C => { C.countries[0].templates[0].supports = ['engineer', 'recon', 'fieldHospital', 'engineer']; }, 'country.template.supports');
  bad(C => { C.countries[0].templates[0].supports = ['cook']; }, 'country.template.supports');

  const enqueueInto = C => {
    const r = commands.dispatch(C, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: C.countries[0].capital });
    assert.equal(r.ok, true);
  };
  bad(C => { C.countries[0].training = null; }, 'country.training:');
  bad(C => { enqueueInto(C); const item = C.countries[0].training.queue[0]; C.countries[0].training.queue = new Array(RC.maxQueueLength + 1).fill(null).map((_, i) => ({ ...item, id: 'x' + i })); }, 'country.training');
  bad(C => { enqueueInto(C); const item = C.countries[0].training.queue[0]; C.countries[0].training.queue = [item, { ...item }]; }, 'country.training.item');
  bad(C => { enqueueInto(C); C.countries[0].training.queue[0].templateVersion = 99; }, 'country.training.template');
  bad(C => { enqueueInto(C); C.countries[0].training.queue[0].count = 0; }, 'country.training.count');
  bad(C => { enqueueInto(C); C.countries[0].training.queue[0].count = RC.maxTrainingPerOrder + 1; }, 'country.training.count');
  bad(C => { enqueueInto(C); C.countries[0].training.queue[0].progress = C.countries[0].training.queue[0].trainingDays + 1; }, 'country.training.progress');
  bad(C => { enqueueInto(C); C.countries[0].training.queue[0].progress = -1; }, 'country.training.progress');
  bad(C => { enqueueInto(C); C.countries[0].training.queue[0].trainingDays = 0; }, 'country.training.days');
  bad(C => { enqueueInto(C); C.countries[0].training.queue[0].manpowerReserved = -1; }, 'country.training.manpower');
  bad(C => { enqueueInto(C); C.countries[0].training.queue[0].targetProvinceId = C.countries.find(c => c.id !== C.playerId).capital; }, 'country.training.target');
  bad(C => { enqueueInto(C); C.countries[0].training.queue[0].equipmentFilled.infantry = -1; }, 'country.training.equipment');
  bad(C => { enqueueInto(C); C.countries[0].training.queue[0].equipmentFilled.infantry = 61; }, 'country.training.equipment');
  bad(C => { enqueueInto(C); delete C.countries[0].training.queue[0].equipmentFilled.support; }, 'country.training.equipment');

  bad(C => { C.countries[0].divisions = 'x'; }, 'country.divisions');
  bad(C => { C.countries[0].divisions[1].id = C.countries[0].divisions[0].id; }, 'country.division.id');
  bad(C => { C.countries[0].divisions[0].name = ''; }, 'country.division.name');
  bad(C => { C.countries[0].divisions[0].templateVersion = 9; }, 'country.division.template');
  bad(C => { C.countries[0].divisions[0].provinceId = C.countries.find(c => c.id !== C.playerId).capital; }, 'country.division.province');
  bad(C => { C.countries[0].divisions[0].org = -0.1; }, 'country.division.org');
  bad(C => { C.countries[0].divisions[0].org = 100.1; }, 'country.division.org');
  bad(C => { C.countries[0].divisions[0].manpower = -1; }, 'country.division.manpower');
  bad(C => { C.countries[0].divisions[0].manpower = 4651; }, 'country.division.manpower');
  bad(C => { C.countries[0].divisions[0].equipment.infantry = 61; }, 'country.division.equipment');
  bad(C => { C.countries[0].divisions[0].equipment.infantry = -1; }, 'country.division.equipment');
  bad(C => { C.countries[0].divisions[0].armyId = 123; }, 'country.division.army');
}

// ── 5. People's pool & law change sync ─────────────────────────
{
  const S = clone(S0);
  const c = S.countries[0];
  const pool0 = c.manpower, max0 = c.manpowerMax;
  const r = commands.dispatch(S, { type: 'law.enact', countryId: pid, category: 'conscription', lawId: 'limited' });
  assert.equal(r.ok, true, 'enact limited');
  const mods = politics.combinedModifiers(c);
  approx(mods.manpowerRatio, 0.025, 1e-9);
  const controlled = S.provinces.filter(p => p.controller === c.id).length;
  const expectedMax = Math.floor(controlled * RC.populationPerProvince * 0.025 * (1 + mods.manpowerRatioMult) + 1e-9);
  assert.equal(c.manpowerMax, expectedMax);
  assert.equal(c.manpower, pool0 + (expectedMax - max0), 'law increase adds max delta to pool');
  assert.equal(stateApi.validate(S).ok, true, 'valid after law sync');
  // drain pool then change law back after cooldown; pool clamps to lower max
  const r2 = commands.dispatch(S, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: c.capital });
  assert.equal(r2.ok, true);
  tickApi.tick(S, 24 * 20); // reach day 21 cooldown expiry
  assert.equal(politics.dayNumber(S.clock), 21);
  const poolBefore = c.manpower;
  const r3 = commands.dispatch(S, { type: 'law.enact', countryId: pid, category: 'conscription', lawId: 'volunteer' });
  assert.equal(r3.ok, true);
  const modsBack = politics.combinedModifiers(c);
  const maxBack = Math.floor(controlled * RC.populationPerProvince * 0.015 * (1 + modsBack.manpowerRatioMult) + 1e-9);
  assert.equal(c.manpowerMax, maxBack);
  assert.equal(c.manpower, Math.min(poolBefore, maxBack), 'lower max clamps pool');
  assert.equal(stateApi.validate(S).ok, true);
}

// ── 6. Template save command & errors ──────────────────────────
{
  const S = clone(S0);
  const c = S.countries[0];
  const newBattalions = ['infantry', 'infantry', 'infantry', 'infantry', 'artillery'];
  const newSupports = ['engineer', 'fieldHospital'];
  // preview before save equals saved stats
  const pv = recruitment.previewTemplate(c, newBattalions, newSupports);
  assert.equal(pv.manpower, 5250);
  assert.equal(pv.trainingDays, 10);
  assert.equal(pv.width, 10);
  assert.equal(pv.hp, 120);
  assert.equal(pv.org, 63);
  assert.equal(pv.softAttack, 66);
  assert.equal(pv.hardAttack, 12);
  assert.equal(pv.defense, 84);
  assert.equal(pv.breakthrough, 19);
  assert.equal(pv.piercing, 4);
  assert.equal(pv.speed, 3);
  assert.equal(pv.supply, 6.2);
  assert.deepEqual({ ...pv.equipment }, { infantry: 60, support: 12, artillery: 6, armor: 0, truck: 0 });

  // validation failures leave S untouched
  const base = { type: 'template.save', countryId: pid, templateId: 'infantry', name: '步兵师', battalions: newBattalions, supports: newSupports };
  failUnchanged(S, { ...base, countryId: 'nope' }, 'country');
  failUnchanged(S, { ...base, templateId: 'ghost' }, 'template.unknown');
  failUnchanged(S, { ...base, templateId: 42 }, 'template.unknown');
  failUnchanged(S, { ...base, name: '' }, 'template.invalid_name');
  failUnchanged(S, { ...base, name: '   ' }, 'template.invalid_name');
  failUnchanged(S, { ...base, name: '甲'.repeat(25) }, 'template.invalid_name');
  failUnchanged(S, { ...base, battalions: [] }, 'template.battalions.invalid');
  failUnchanged(S, { ...base, battalions: new Array(6).fill('infantry') }, 'template.battalions.invalid');
  failUnchanged(S, { ...base, battalions: ['infantry', 'mech'] }, 'template.battalions.invalid');
  failUnchanged(S, { ...base, battalions: null }, 'template.battalions.invalid');
  failUnchanged(S, { ...base, supports: ['engineer', 'recon', 'fieldHospital', 'engineer'] }, 'template.supports.invalid');
  failUnchanged(S, { ...base, supports: ['cook'] }, 'template.supports.invalid');
  failUnchanged(S, { ...base, supports: 'engineer' }, 'template.supports.invalid');
  // unchanged version rejected
  failUnchanged(S, { type: 'template.save', countryId: pid, templateId: 'infantry', name: '步兵师', battalions: ['infantry', 'infantry', 'infantry', 'infantry'], supports: ['engineer', 'fieldHospital'] }, 'template.unchanged');
  // new template without name
  failUnchanged(S, { type: 'template.save', countryId: pid, name: '', battalions: ['infantry'], supports: [] }, 'template.invalid_name');

  // save new version of infantry
  const beforeDiv = JSON.stringify(c.divisions);
  const beforeTemplates = c.templates.length;
  const r = commands.dispatch(S, { type: 'template.save', ...base });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.events.length, 1);
  const ev = r.events[0];
  assert.equal(ev.type, 'template.saved');
  assert.equal(ev.templateId, 'infantry'); assert.equal(ev.version, 2); assert.equal(ev.previousVersion, 1);
  assert.equal(ev.name, '步兵师'); assert.equal(ev.manpower, 5250); assert.equal(ev.trainingDays, 10);
  assert.equal(ev.stats.org, pv.org); assert.equal(ev.stats.softAttack, pv.softAttack);
  assert.deepEqual({ ...ev.equipment }, { ...pv.equipment });
  assert.deepEqual(Array.from(ev.battalions), newBattalions);
  assert.equal(c.templates.length, beforeTemplates + 1);
  assert.equal(recruitment.latestTemplate(c, 'infantry').version, 2);
  assert.equal(recruitment.findTemplate(c, 'infantry', 1).battalions.length, 4, 'old version immutable');
  assert.equal(recruitment.findTemplate(c, 'infantry', 1).supports.length, 2);
  assert.equal(JSON.stringify(c.divisions), beforeDiv, 'existing divisions keep old template version');
  const ds0 = recruitment.divisionStatus(c, c.divisions[0]);
  assert.equal(ds0.template.version, 1);
  assert.equal(ds0.stats.manpower, 4650);
  assert.equal(ds0.canUpgrade, true);
  assert.equal(ds0.latest.version, 2);
  assert.equal(stateApi.validate(S).ok, true, 'valid after template v2');

  // identical to latest => unchanged
  failUnchanged(S, { type: 'template.save', ...base }, 'template.unchanged');
  // name-only edit => v3
  const rName = commands.dispatch(S, { type: 'template.save', ...base, name: '近卫步兵师' });
  assert.equal(rName.ok, true);
  assert.equal(rName.events[0].version, 3);
  assert.equal(rName.events[0].previousVersion, 2);
  assert.equal(recruitment.latestTemplate(c, 'infantry').name, '近卫步兵师');
  assert.equal(recruitment.latestTemplate(c, 'infantry').battalions.length, 5);

  // new custom templates
  const rC1 = commands.dispatch(S, { type: 'template.save', countryId: pid, name: '试验师', battalions: ['infantry', 'artillery'], supports: ['recon'] });
  assert.equal(rC1.ok, true);
  const eC1 = rC1.events[0];
  assert.equal(eC1.templateId, 'custom-1'); assert.equal(eC1.version, 1); assert.equal(eC1.previousVersion, 0);
  assert.equal(eC1.stats.manpower, 1000 + 600 + 250);
  assert.equal(eC1.stats.equipment.infantry, 15); assert.equal(eC1.stats.equipment.artillery, 6); assert.equal(eC1.stats.equipment.support, 5);
  assert.equal(eC1.stats.trainingDays, 4 + 2); // max(3,4,2) + (3-1)
  assert.equal(c.nextTemplateSeq, 2);
  const rC2 = commands.dispatch(S, { type: 'template.save', countryId: pid, name: '试验二师', battalions: ['infantry'], supports: [] });
  assert.equal(rC2.ok, true);
  assert.equal(rC2.events[0].templateId, 'custom-2');
  assert.equal(rC2.events[0].stats.manpower, 1000);
  assert.equal(rC2.events[0].stats.trainingDays, 3);
  assert.equal(c.nextTemplateSeq, 3);
  assert.equal(stateApi.validate(S).ok, true, 'valid after custom templates');
  // saving an edit of custom-1 with same content unchanged
  failUnchanged(S, { type: 'template.save', countryId: pid, templateId: 'custom-1', name: '试验师', battalions: ['infantry', 'artillery'], supports: ['recon'] }, 'template.unchanged');
}

// ── 7. trainingStatus & training.enqueue command ───────────────
{
  const S = clone(S0);
  const c = S.countries[0];
  const target0 = c.capital;
  const st0 = recruitment.trainingStatus(S, pid, 'infantry', 1, target0);
  assert.equal(st0.available, true, st0.reason);
  assert.equal(st0.manpowerRequired, 4650);
  assert.equal(st0.trainingDays, 8);
  assert.equal(st0.template.version, 1);

  // errors leave S untouched
  failUnchanged(S, { type: 'training.enqueue', countryId: 'nope', templateId: 'infantry', count: 1, targetProvinceId: target0 }, 'country');
  failUnchanged(S, { type: 'training.enqueue', countryId: pid, templateId: 'ghost', count: 1, targetProvinceId: target0 }, 'template.unknown');
  for (const badCount of [0, -1, 1.5, '1', 11, null]) {
    failUnchanged(S, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: badCount, targetProvinceId: target0 }, 'training.count.invalid');
  }
  failUnchanged(S, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: 'p-nope' }, 'training.target.invalid');
  const enemy = S.provinces.find(p => p.controller !== pid);
  failUnchanged(S, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: enemy.id }, 'training.target.invalid');
  // disconnected own controlled province (controller changed on a remote AI province; owner/region untouched)
  const D = clone(S0);
  const playerControlled = new Set(D.provinces.filter(p => p.controller === D.playerId).map(p => p.id));
  const remote = D.provinces.find(p => p.owner !== D.playerId && (p.adjacent || []).every(nb => !playerControlled.has(nb)));
  if (remote) {
    remote.controller = D.playerId;
    assert.equal(stateApi.validate(D).ok, true, 'remote controlled province still valid for validate');
    const stDisc = recruitment.trainingStatus(D, D.playerId, 'infantry', 1, remote.id);
    assert.equal(stDisc.available, false);
    assert.equal(stDisc.code, 'training.target.disconnected');
    failUnchanged(D, { type: 'training.enqueue', countryId: D.playerId, templateId: 'infantry', count: 1, targetProvinceId: remote.id }, 'training.target.disconnected');
  }
  // insufficient manpower
  const low = clone(S0);
  low.countries[0].manpower = 100;
  assert.equal(stateApi.validate(low).ok, true);
  const stLow = recruitment.trainingStatus(low, pid, 'infantry', 1, low.countries[0].capital);
  assert.equal(stLow.code, 'training.manpower.insufficient');
  assert.equal(stLow.required, 4650); assert.equal(stLow.availableManpower, 100);
  const rLow = failUnchanged(low, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: low.countries[0].capital }, 'training.manpower.insufficient');
  assert.equal(rLow.params.required, 4650); assert.equal(rLow.params.available, 100);

  // successful enqueue
  const poolBefore = c.manpower;
  const r = commands.dispatch(S, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: target0 });
  assert.equal(r.ok, true, JSON.stringify(r));
  const ev = r.events[0];
  assert.equal(ev.type, 'training.enqueued');
  assert.equal(ev.trainingId, 'tr-1'); assert.equal(ev.templateId, 'infantry'); assert.equal(ev.templateVersion, 1);
  assert.equal(ev.templateName, '步兵师'); assert.equal(ev.count, 1); assert.equal(ev.targetProvinceId, target0);
  assert.equal(ev.trainingDays, 8); assert.equal(ev.manpowerReserved, 4650);
  assert.equal(ev.manpowerAfter, poolBefore - 4650); assert.equal(ev.queueLength, 1);
  assert.equal(c.manpower, poolBefore - 4650);
  assert.equal(c.training.nextId, 2);
  assert.equal(c.training.queue.length, 1);
  const item = c.training.queue[0];
  assert.equal(item.id, 'tr-1'); assert.equal(item.progress, 0); assert.equal(item.trainingDays, 8);
  assert.equal(item.manpowerReserved, 4650);
  assert.deepEqual({ ...item.equipmentFilled }, { infantry: 0, support: 0, artillery: 0, armor: 0, truck: 0 });
  assert.equal(stateApi.validate(S).ok, true, 'valid after enqueue');
  // second order reserves again
  const r2 = commands.dispatch(S, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 2, targetProvinceId: target0 });
  assert.equal(r2.ok, true);
  assert.equal(r2.events[0].trainingId, 'tr-2');
  assert.equal(r2.events[0].manpowerReserved, 9300);
  assert.equal(c.manpower, poolBefore - 4650 - 9300);
  assert.equal(c.training.queue.length, 2);
  assert.equal(stateApi.validate(S).ok, true);

  // queue full (small custom template)
  const Q = clone(S0);
  const qc = Q.countries[0];
  assert.equal(commands.dispatch(Q, { type: 'template.save', countryId: pid, name: '小队', battalions: ['infantry'], supports: [] }).ok, true);
  for (let i = 0; i < RC.maxQueueLength; i++) {
    const rr = commands.dispatch(Q, { type: 'training.enqueue', countryId: pid, templateId: 'custom-1', count: 1, targetProvinceId: qc.capital });
    assert.equal(rr.ok, true, 'enqueue #' + (i + 1));
    assert.equal(rr.events[0].trainingId, 'tr-' + (i + 1));
  }
  assert.equal(qc.training.queue.length, RC.maxQueueLength);
  const rFull = failUnchanged(Q, { type: 'training.enqueue', countryId: pid, templateId: 'custom-1', count: 1, targetProvinceId: qc.capital }, 'training.queue_full');
  assert.equal(rFull.params.reason.length > 0, true);
  assert.equal(stateApi.validate(Q).ok, true, 'valid with full queue');
}

// ── 8. Training progress, equipment queue priority & deployment ─
{
  const S = clone(S0);
  const c = S.countries[0];
  const reach = recruitment.reachableProvinces(S, pid);
  assert.ok(reach.length >= 2, 'at least two reachable provinces');
  assert.equal(reach[0], c.capital);
  const target2 = reach[1];
  setEquip(S, { infantry: 80, support: 30 });
  const poolStart = c.manpower;
  assert.equal(commands.dispatch(S, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: c.capital }).ok, true);
  assert.equal(commands.dispatch(S, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: target2 }).ok, true);
  assert.equal(c.manpower, poolStart - 9300);
  // day 1: order A (tr-1) fills first (inf 60, support 12), order B (tr-2) takes remaining (inf 20, support 12)
  const ev1 = tickDayEvents(S);
  assert.equal(dayEventsOf(ev1, 'training.completed', pid).length, 0);
  assert.equal(c.training.queue[0].progress, 1);
  assert.equal(c.training.queue[1].progress, 1);
  assert.deepEqual({ ...c.training.queue[0].equipmentFilled }, { infantry: 60, support: 12, artillery: 0, armor: 0, truck: 0 });
  assert.deepEqual({ ...c.training.queue[1].equipmentFilled }, { infantry: 20, support: 12, artillery: 0, armor: 0, truck: 0 });
  assert.equal(c.equipment.infantry, 0);
  assert.equal(c.equipment.support, 6);
  assert.equal(stateApi.validate(S).ok, true, 'valid day1');
  // remaining 7 days -> both deploy at day 8
  assert.equal(c.divisions.length, 3);
  const ev7 = advanceDays(S, 7);
  const done = dayEventsOf(ev7, 'training.completed', pid);
  assert.equal(done.length, 2, 'two training completions');
  assert.deepEqual(Array.from(done, e => e.trainingId), ['tr-1', 'tr-2']);
  assert.equal(done[0].targetProvinceId, c.capital);
  assert.equal(done[1].targetProvinceId, target2);
  assert.equal(done[0].count, 1);
  assert.equal(c.training.queue.length, 0);
  assert.equal(c.divisions.length, 5);
  assert.equal(S.stats.divisionsTrained, 2);
  assert.equal(c.equipment.infantry, 0);
  assert.equal(c.equipment.support, 6, 'unused support stock remains');
  // d4: full strength; d5: equipment ratio 20/60=1/3 -> strength 66.7, org 44.7
  const dA = c.divisions[3], dB = c.divisions[4];
  assert.equal(dA.id, 'd4'); assert.equal(dB.id, 'd5');
  assert.equal(dA.provinceId, c.capital); assert.equal(dB.provinceId, target2);
  assert.equal(dA.armyId, null); assert.equal(dB.armyId, null);
  assert.equal(dA.templateVersion, 1);
  assert.equal(dA.manpower, 4650); assert.equal(dB.manpower, 4650);
  assert.deepEqual({ ...dA.equipment }, { infantry: 60, support: 12, artillery: 0, armor: 0, truck: 0 });
  assert.deepEqual({ ...dB.equipment }, { infantry: 20, support: 12, artillery: 0, armor: 0, truck: 0 });
  assert.equal(dA.org, 67);
  const fillB = 0.5 * 1 + 0.5 * (20 / 60);
  assert.equal(dB.org, round1(67 * fillB));
  const stA = recruitment.divisionStatus(c, dA), stB = recruitment.divisionStatus(c, dB);
  assert.equal(stA.isFull, true); assert.equal(stA.strength, 100);
  assert.equal(stB.isFull, false); assert.equal(stB.strength, round1(fillB * 100));
  assert.equal(stB.manpowerRatio, 1); approx(stB.equipmentRatio, 1 / 3, 1e-9);
  assert.equal(stB.missingEquipment.infantry, 40);
  assert.equal(stB.missingManpower, 0);
  assert.equal(stateApi.validate(S).ok, true, 'valid after deployment');

  // reinforcement: inject 40 infantry into stock; d5 fills equipment and recovers org (+6/day)
  c.equipment.infantry = 40;
  const evR = tickDayEvents(S);
  const reinf = dayEventsOf(evR, 'division.reinforced', pid);
  assert.equal(reinf.length, 1, 'only understrength d5 reinforces');
  const r5 = reinf[0];
  assert.equal(r5.divisionId, 'd5');
  assert.equal(r5.manpowerAdded, 0);
  assert.equal(r5.equipmentAdded.infantry, 40);
  assert.equal(r5.orgBefore, round1(67 * fillB));
  assert.equal(r5.orgAfter, round1(r5.orgBefore + RC.orgRecoveryPerDay));
  assert.equal(r5.strengthBefore, round1(fillB * 100));
  assert.equal(r5.strengthAfter, 100);
  assert.equal(c.equipment.infantry, 0);
  assert.equal(dB.org, r5.orgAfter);
  assert.deepEqual({ ...dB.equipment }, { infantry: 60, support: 12, artillery: 0, armor: 0, truck: 0 });
  assert.equal(stateApi.validate(S).ok, true, 'valid after reinforcement');
  // org recovery continues daily until maxOrg, then no events
  let guard = 0;
  while (dB.org < 67 && guard < 10) {
    const evr = tickDayEvents(S);
    const rr = dayEventsOf(evr, 'division.reinforced', pid);
    assert.equal(rr.length, 1);
    assert.equal(rr[0].orgAfter, Math.min(67, round1(rr[0].orgBefore + RC.orgRecoveryPerDay)));
    guard++;
  }
  assert.equal(dB.org, 67, 'org recovers to max');
  assert.ok(guard <= 4, 'org recovery reaches max quickly');
  const evIdle = tickDayEvents(S);
  assert.equal(dayEventsOf(evIdle, 'division.reinforced', pid).length, 0, 'full/rested divisions emit no reinforcement events');
  assert.equal(stateApi.validate(S).ok, true);

  // multi-division count distribution: count 3 with 10 infantry stock -> shares 4/3/3
  const M = clone(S0);
  const mc = M.countries[0];
  setEquip(M, { infantry: 10, support: 0 });
  assert.equal(commands.dispatch(M, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 3, targetProvinceId: mc.capital }).ok, true);
  advanceDays(M, 8);
  assert.equal(mc.divisions.length, 6);
  const newDivs = mc.divisions.slice(3);
  assert.deepEqual(Array.from(newDivs, d => d.equipment.infantry), [4, 3, 3]);
  assert.deepEqual(Array.from(newDivs, d => d.equipment.support), [0, 0, 0]);
  for (const d of newDivs) {
    const st = recruitment.divisionStatus(mc, d);
    assert.equal(d.manpower, 4650);
    // support equipment missing (0/12) makes overall equipmentRatio 0 -> fill 0.5, strength 50%
    assert.equal(st.equipmentRatio, 0);
    assert.equal(st.strength, 50);
    assert.equal(d.org, 33.5);
  }
  assert.equal(M.stats.divisionsTrained, 3);
  assert.equal(stateApi.validate(M).ok, true, 'valid after batch deployment');
}

// ── 9. training.cancel refunds ─────────────────────────────────
{
  const S = clone(S0);
  const c = S.countries[0];
  const pool0 = c.manpower, max0 = c.manpowerMax;
  setEquip(S, { infantry: 10, support: 4 });
  assert.equal(commands.dispatch(S, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: c.capital }).ok, true);
  tickDayEvents(S);
  const item = c.training.queue[0];
  assert.equal(item.progress, 1);
  assert.equal(item.equipmentFilled.infantry, 10);
  assert.equal(item.equipmentFilled.support, 4);
  assert.equal(c.equipment.infantry, 0); assert.equal(c.equipment.support, 0);
  const beforePool = c.manpower;
  const r = commands.dispatch(S, { type: 'training.cancel', countryId: pid, trainingId: 'tr-1' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const ev = r.events[0];
  assert.equal(ev.type, 'training.canceled');
  assert.equal(ev.trainingId, 'tr-1'); assert.equal(ev.count, 1);
  assert.equal(ev.refundManpower, 2325);
  assert.equal(ev.returnedEquipment.infantry, 10);
  assert.equal(ev.returnedEquipment.support, 4);
  assert.equal(ev.returnedTotal, 14);
  assert.equal(ev.queueLength, 0);
  assert.equal(c.manpower, beforePool + 2325);
  assert.equal(c.manpower, pool0 - 4650 + 2325, 'net manpower cost = 50%');
  assert.equal(c.equipment.infantry, 10); assert.equal(c.equipment.support, 4);
  assert.equal(c.training.queue.length, 0);
  assert.equal(S.stats.trainingCanceled, 1);
  assert.equal(stateApi.validate(S).ok, true, 'valid after cancel');
  failUnchanged(S, { type: 'training.cancel', countryId: pid, trainingId: 'tr-1' }, 'training.unknown');
  failUnchanged(S, { type: 'training.cancel', countryId: 'nope', trainingId: 'tr-1' }, 'country');
  // refund respects manpower pool cap (drain then cancel refund clamped)
  const Q = clone(S0);
  const qc = Q.countries[0];
  assert.equal(commands.dispatch(Q, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: qc.capital }).ok, true);
  qc.manpower = qc.manpowerMax - 10; // fixture: near cap
  const r2 = commands.dispatch(Q, { type: 'training.cancel', countryId: pid, trainingId: 'tr-1' });
  assert.equal(r2.ok, true);
  assert.equal(r2.events[0].refundManpower, 10, 'refund clamped to pool room');
  assert.equal(qc.manpower, qc.manpowerMax);
  assert.equal(stateApi.validate(Q).ok, true);
}

// ── 10. Upgrade to new template version ────────────────────────
{
  const S = clone(S0);
  const c = S.countries[0];
  // save v2 adding artillery battalion
  const v2B = ['infantry', 'infantry', 'infantry', 'infantry', 'artillery'];
  const v2S = ['engineer', 'fieldHospital'];
  assert.equal(commands.dispatch(S, { type: 'template.save', countryId: pid, templateId: 'infantry', name: '步兵师', battalions: v2B, supports: v2S }).ok, true);
  const d1 = c.divisions[0];
  const up0 = recruitment.upgradeStatus(S, pid, 'd1');
  assert.equal(up0.available, false);
  assert.equal(up0.code, 'division.upgrade.insufficient_equipment');
  assert.equal(up0.toVersion, 2);
  assert.equal(up0.up.extraEquipment.artillery, 6);
  assert.equal(up0.up.extraEquipment.infantry, 0);
  assert.equal(up0.up.requiredEquipment, 6);
  assert.equal(up0.up.extraManpower, 600);
  assert.equal(up0.up.missingManpower, 0);
  failUnchanged(S, { type: 'division.upgrade', countryId: pid, divisionId: 'd1' }, 'division.upgrade.insufficient_equipment');
  // give artillery stock, upgrade
  c.equipment.artillery = 8;
  const poolBefore = c.manpower;
  const r = commands.dispatch(S, { type: 'division.upgrade', countryId: pid, divisionId: 'd1' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const ev = r.events[0];
  assert.equal(ev.type, 'division.upgraded');
  assert.equal(ev.divisionId, 'd1'); assert.equal(ev.templateId, 'infantry');
  assert.equal(ev.fromVersion, 1); assert.equal(ev.toVersion, 2);
  assert.equal(ev.equipmentSpent.artillery, 6);
  assert.equal(ev.equipmentSpent.infantry, 0);
  assert.equal(ev.manpowerSpent, 600);
  assert.equal(ev.manpowerReturned, 0);
  assert.equal(ev.orgBefore, 67);
  assert.equal(ev.orgAfter, round1(67 * (1 - RC.upgradeOrgPenalty)));
  assert.equal(ev.orgAfter, 40.2);
  assert.equal(ev.strength, 100);
  assert.equal(c.equipment.artillery, 2);
  assert.equal(c.manpower, poolBefore - 600);
  assert.equal(d1.templateVersion, 2);
  assert.equal(d1.manpower, 5250);
  assert.deepEqual({ ...d1.equipment }, { infantry: 60, support: 12, artillery: 6, armor: 0, truck: 0 });
  assert.equal(d1.org, 40.2);
  assert.equal(S.stats.divisionsUpgraded, 1);
  assert.equal(stateApi.validate(S).ok, true, 'valid after upgrade');
  const ds1 = recruitment.divisionStatus(c, d1);
  assert.equal(ds1.canUpgrade, false);
  assert.equal(ds1.maxOrg, 63, 'v2 max org from template');
  assert.equal(ds1.isFull, true);
  assert.equal(ds1.strength, 100);
  // already latest -> failure no change
  failUnchanged(S, { type: 'division.upgrade', countryId: pid, divisionId: 'd1' }, 'division.upgrade.latest');
  failUnchanged(S, { type: 'division.upgrade', countryId: pid, divisionId: 'd99' }, 'division.unknown');
  failUnchanged(S, { type: 'division.upgrade', countryId: 'nope', divisionId: 'd1' }, 'country');
  // other divisions still v1 and can upgrade
  assert.equal(c.divisions[1].templateVersion, 1);
  assert.equal(recruitment.divisionStatus(c, c.divisions[1]).canUpgrade, true);

  // insufficient manpower
  const M = clone(S0);
  const mc = M.countries[0];
  assert.equal(commands.dispatch(M, { type: 'template.save', countryId: pid, templateId: 'infantry', name: '步兵师', battalions: v2B, supports: v2S }).ok, true);
  mc.equipment.artillery = 6;
  mc.manpower = 100;
  assert.equal(stateApi.validate(M).ok, true);
  const stM = recruitment.upgradeStatus(M, pid, 'd1');
  assert.equal(stM.available, false);
  assert.equal(stM.code, 'division.upgrade.insufficient_manpower');
  assert.equal(stM.up.extraManpower, 600); assert.equal(stM.up.availManpower, 100); assert.equal(stM.up.missingManpower, 500);
  const rM = failUnchanged(M, { type: 'division.upgrade', countryId: pid, divisionId: 'd1' }, 'division.upgrade.insufficient_manpower');
  assert.equal(rM.params.requiredManpower, 600); assert.equal(rM.params.availableManpower, 100);

  // smaller template: returns excess equipment and manpower (clamped to pool room)
  const R = clone(S0);
  const rc = R.countries[0];
  assert.equal(commands.dispatch(R, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: rc.capital }).ok, true);
  assert.equal(commands.dispatch(R, { type: 'training.cancel', countryId: pid, trainingId: 'tr-1' }).ok, true);
  const poolNow = rc.manpower; // max - 2325
  assert.equal(rc.manpowerMax - poolNow, 2325);
  assert.equal(commands.dispatch(R, { type: 'template.save', countryId: pid, templateId: 'infantry', name: '精简步兵师', battalions: ['infantry', 'infantry'], supports: ['engineer'] }).ok, true);
  const rR = commands.dispatch(R, { type: 'division.upgrade', countryId: pid, divisionId: 'd1' });
  assert.equal(rR.ok, true, JSON.stringify(rR));
  const evR = rR.events[0];
  assert.equal(evR.toVersion, 2);
  assert.equal(evR.equipmentSpent.infantry, 0);
  assert.equal(evR.equipmentSpent.artillery, 0);
  assert.equal(evR.equipmentReturned.infantry, 30);
  assert.equal(evR.equipmentReturned.support, 6);
  assert.equal(evR.manpowerSpent, 0);
  assert.equal(evR.manpowerReturned, 2325, 'excess 2350 clamped to pool room 2325');
  assert.equal(rc.manpower, rc.manpowerMax);
  assert.equal(rc.equipment.infantry, 30); assert.equal(rc.equipment.support, 6);
  const d1r = rc.divisions[0];
  assert.equal(d1r.templateVersion, 2);
  assert.equal(d1r.manpower, 2300);
  assert.deepEqual({ ...d1r.equipment }, { infantry: 30, support: 6, artillery: 0, armor: 0, truck: 0 });
  assert.equal(d1r.org, 40.2);
  assert.equal(stateApi.validate(R).ok, true, 'valid after smaller-template upgrade');
}

// ── 11. Daily order, production->training same-day & speed independence ──
{
  // production before recruitment within the same day: produced infantry equipment is issued to training immediately
  const S = withFactories(S0, 1);
  const c = S.countries[0];
  assert.equal(commands.dispatch(S, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: 1 }).ok, true);
  for (const k of rules.resources.ids) c.resources[k] = 2000;
  assert.equal(commands.dispatch(S, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: c.capital }).ok, true);
  const ev = tickDayEvents(S);
  const pd = dayEventsOf(ev, 'production.daily', pid)[0];
  assert.ok(pd, 'production.daily present');
  const made = pd.lines.find(l => l.lineId === 'infantry').actualOutput;
  assert.ok(made > 0);
  const item = c.training.queue[0];
  assert.equal(item.progress, 1);
  assert.equal(item.equipmentFilled.infantry, made, 'same-day production issued to training order');
  assert.equal(c.equipment.infantry, 0, 'issued stock not left over');
  assert.equal(stateApi.validate(S).ok, true, 'valid after production+training day');

  // event order on day 8: production.daily -> training.completed -> country.daily
  const E = withFactories(S0, 1);
  const ec = E.countries[0];
  assert.equal(commands.dispatch(E, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: 1 }).ok, true);
  for (const k of rules.resources.ids) ec.resources[k] = 2000;
  assert.equal(commands.dispatch(E, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 1, targetProvinceId: ec.capital }).ok, true);
  let lastDay = null;
  for (let d = 0; d < 8; d++) lastDay = tickDayEvents(E);
  const iProd = lastDay.findIndex(e => e.type === 'production.daily' && e.countryId === pid);
  const iTrain = lastDay.findIndex(e => e.type === 'training.completed' && e.countryId === pid);
  const iPol = lastDay.findIndex(e => e.type === 'country.daily' && e.countryId === pid);
  assert.ok(iProd >= 0 && iTrain >= 0 && iPol >= 0, 'production/training/politics events present');
  assert.ok(iProd < iTrain, 'production settles before training');
  assert.ok(iTrain < iPol, 'training completes before politics');
  assert.equal(ec.divisions.length, 4);
  assert.equal(stateApi.validate(E).ok, true);

  // speed independence with training queue + production + understrength deployment + reinforcement
  const base = withFactories(S0, 2);
  const bc = base.countries[0];
  setEquip(base, { infantry: 0, support: 0 });
  assert.equal(commands.dispatch(base, { type: 'production.assign', countryId: pid, lineId: 'infantry', factories: 1 }).ok, true);
  assert.equal(commands.dispatch(base, { type: 'production.assign', countryId: pid, lineId: 'support', factories: 1 }).ok, true);
  for (const k of rules.resources.ids) bc.resources[k] = 1200;
  assert.equal(commands.dispatch(base, { type: 'training.enqueue', countryId: pid, templateId: 'infantry', count: 2, targetProvinceId: bc.capital }).ok, true);
  assert.equal(commands.dispatch(base, { type: 'template.save', countryId: pid, templateId: 'infantry', name: '步兵师', battalions: ['infantry', 'infantry', 'infantry', 'infantry', 'artillery'], supports: ['engineer', 'fieldHospital'] }).ok, true);
  const A = clone(base), B = clone(base);
  assert.equal(commands.dispatch(A, { type: 'time.setSpeed', speed: 1 }).ok, true);
  assert.equal(commands.dispatch(B, { type: 'time.setSpeed', speed: 5 }).ok, true);
  const evA = [];
  for (let h = 0; h < 240; h++) evA.push(...tickApi.tick(A, 1));
  const evB = tickApi.tick(B, 240);
  assert.equal(json(evA), json(evB), 'speed-independent event stream with B5 recruitment');
  const norm = X => { const c2 = clone(X); c2.speed = 0; return json(c2); };
  assert.equal(norm(A), norm(B), 'speed-independent B5 state');
  assert.ok(A.countries[0].divisions.length > 3, 'deployed divisions during 240h');
  assert.ok(A.stats.divisionsTrained >= 2);
  assert.ok(dayEventsOf(evA, 'division.reinforced', pid).length > 0, 'reinforcement events emitted');
  assert.equal(stateApi.validate(A).ok, true, 'valid after speed-independent run');
  // speed independence for AI countries too (same state/events)
  for (const cc of A.countries.slice(1)) assert.equal(cc.divisions.length, 3, 'AI has no orders without commands');
}
// AI country parity: AI can save template, enqueue, deploy, and receives daily settlement
{
  const S = clone(S0);
  const ai = S.countries[1];
  const aiStats = recruitment.templateStats(ai, recruitment.latestTemplate(ai, 'infantry'));
  const cost = aiStats.manpower;
  assert.ok(ai.manpower >= cost);
  // give AI equipment via fixture (precondition) and enqueue to its capital
  ai.equipment.infantry = aiStats.equipment.infantry;
  ai.equipment.support = aiStats.equipment.support;
  const beforeDivs = ai.divisions.length;
  const r = commands.dispatch(S, { type: 'training.enqueue', countryId: ai.id, templateId: 'infantry', count: 1, targetProvinceId: ai.capital });
  assert.equal(r.ok, true, JSON.stringify(r));
  const ev = advanceDays(S, 8);
  const aiDone = ev.filter(e => e.type === 'training.completed' && e.countryId === ai.id);
  assert.equal(aiDone.length, 1, 'AI training completed in daily settlement');
  assert.equal(ai.divisions.length, beforeDivs + 1);
  assert.equal(stateApi.validate(S).ok, true, 'valid after AI recruitment');
}

// ── 12. Static B5 wiring / offline / no-storage / no-wallclock ──
{
  const scripts = [...html.matchAll(/<script\s+defer\s+src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const iProd = scripts.indexOf('src/sim/production.js');
  const iRec = scripts.indexOf('src/sim/recruitment.js');
  const iOps = scripts.indexOf('src/sim/operations.js');
  const iState = scripts.indexOf('src/sim/state.js');
  const iTick = scripts.indexOf('src/sim/tick.js');
  const iCmd = scripts.indexOf('src/sim/commands.js');
  assert.ok(iProd > 0 && iRec > iProd && iOps > iRec && iState > iOps && iTick > iState && iCmd > iTick, 'recruitment.js loaded between production and state');
  assert.ok(/data-prototype="b(?:[5-9]|10)"/.test(html), 'html marks B5–B7 prototype');
  assert.ok(!html.includes('data-prototype="b4"'), 'old B4 prototype marker removed');
  assert.ok(/STAGE<br>B(?:[5-9]|10)/.test(html), 'rail stage label B5–B7');
  assert.ok(/阶段 B(?:[5-9]|10)/.test(html), 'html carries B5–B7 labels');
  assert.ok(html.includes('src/sim/recruitment.js'), 'index loads recruitment.js');
  const shellSrc = read('src/ui/shell.js');
  assert.ok(/version: 'b(?:[5-9]|10)'/.test(shellSrc), 'shell version b5–b7');
  for (const token of ['renderRecruitmentPanel', 'template-edit', 'template-unit', 'template-save', 'training-enqueue', 'training-cancel', 'division-upgrade', 'data-template-section', 'data-training-section', 'data-divisions-section', 'data-division-row', 'syncMapCounters']) {
    assert.ok(shellSrc.includes(token), 'shell B5 wiring token missing: ' + token);
  }
  const css = read('assets/panels.css');
  for (const token of ['.tpl-card', '.tpl-editor', '.tpl-unit-row', '.tpl-stats', '.train-form', '.train-row', '.div-row', '.div-meta']) {
    assert.ok(css.includes(token), 'panels.css B5 style missing: ' + token);
  }
  const b5Sources = ['src/sim/recruitment.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/sim/politics.js', 'src/ui/shell.js', 'assets/panels.css', 'data/rules.js'];
  for (const rel of b5Sources) {
    const src = read(rel);
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(src), 'external URL in ' + rel);
    assert.ok(!/iron-atlas-lab/i.test(src), 'lab leaked into ' + rel);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'storage access in ' + rel);
  }
  for (const rel of ['src/sim/recruitment.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'data/rules.js']) {
    const src = read(rel);
    assert.ok(!/Math\.random\s*\(|Date\.now\s*\(|new Date\s*\(/.test(src), 'nondeterministic time/random in ' + rel);
  }
}

console.log('PASS: B5 4 battalions + 3 supports & immutable template versions, derived stats with tech/law modifiers, manpower pool, training queue priority & equipment fill, connected deployment & understrength, reinforcement/org recovery, cancel refunds, upgrade with delta costs & org penalty, daily order, speed-independent tick, AI parity, offline checks');
