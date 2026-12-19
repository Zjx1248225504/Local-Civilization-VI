// B2 automated audit: serializable RNG, calendar/hour clock, daily PP/stability/war support,
// 4 ideologies, 2 law categories (prerequisites/cost/cooldown/effects/recommendation), command rollback safety.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('index.html');

// 1. Load pure modules in DOM-free VM (same order as index.html, no render/ui shell).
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
const rng = IA.core.rng;
const politics = IA.sim.politics;
const stateApi = IA.sim.state;
const tickApi = IA.sim.tick;
const commands = IA.sim.commands;
const wg = IA.sim.worldgen;
const samplePanels = IA.data.fixture.panels;
for (const [name, fn] of Object.entries({ state: stateApi.create, politics: politics.rates, tick: tickApi.tick, dispatch: commands.dispatch, rng: rng.create })) {
  assert.equal(typeof fn, 'function', 'missing B2 API: ' + name);
}
assert.ok(Object.isFrozen(rules) && Object.isFrozen(rules.laws) && Object.isFrozen(rules.laws.conscription[1].modifiers), 'rules deep frozen');
assert.deepEqual(Array.from(rules.lawCategories), ['conscription', 'economy']);
assert.deepEqual(Object.keys(rules.ideologies).sort(), ['crown', 'junta', 'parliament', 'reform']);
assert.equal(rules.laws.conscription.length, 4);
assert.equal(rules.laws.economy.length, 4);

const clone = S => stateApi.clone(S);
const json = S => JSON.stringify(S);
const approx = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} !≈ ${b}`);
const failUnchanged = (S, cmd, expectedCodes) => {
  const before = json(S);
  const res = commands.dispatch(S, cmd);
  assert.equal(res.ok, false, 'expected failure for ' + JSON.stringify(cmd));
  const codes = Array.isArray(expectedCodes) ? expectedCodes : [expectedCodes];
  assert.ok(codes.includes(res.code), `expected ${codes.join('/')} got ${res.code}`);
  assert.equal(json(S), before, 'failed command must not mutate S');
  return res;
};

// 2. Serialable deterministic RNG stream.
{
  const r1 = rng.create('seed-A'), r2 = rng.create('seed-A'), r3 = rng.create('seed-B');
  const seq1 = [], seq2 = [], seq3 = [];
  for (let i = 0; i < 16; i++) { seq1.push(rng.next(r1)); seq2.push(rng.next(r2)); seq3.push(rng.next(r3)); }
  assert.deepEqual(Array.from(seq1), Array.from(seq2), 'same RNG seed => same sequence');
  assert.notEqual(JSON.stringify(seq1), JSON.stringify(seq3), 'different seed => different sequence');
  for (const v of seq1) assert.ok(v >= 0 && v < 1 && Number.isFinite(v), 'uint32 float range');
  const s = rng.create('snap'); for (let i = 0; i < 5; i++) rng.next(s);
  const snap = rng.snapshot(s);
  const after = []; for (let i = 0; i < 10; i++) after.push(rng.next(s));
  const restored = rng.restore(snap);
  const again = []; for (let i = 0; i < 10; i++) again.push(rng.next(restored));
  assert.equal(JSON.stringify(after), JSON.stringify(again), 'RNG snapshot/restore continues identically');
  assert.throws(() => rng.restore({ a: -1, b: 0, c: 0, d: 0 }), 'invalid RNG state rejected');
}

// 3. Build preview worlds covering all four ideologies, then active B2 states.
let preview = null;
const usedSeed = 'HL-B2-TEST';
for (const seed of [usedSeed, 'HL-B2-ALT', 'HL-B2-ALT2']) {
  const p = wg.generate({ size: 'standard', factions: 10, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed });
  if (new Set(p.factions.map(f => f.ideologyId)).size === 4) { preview = p; break; }
}
assert.ok(preview, 'preview with all 4 ideologies found');
const byIdeo = new Map();
for (const f of preview.factions) if (!byIdeo.has(f.ideologyId)) byIdeo.set(f.ideologyId, f);
assert.equal(byIdeo.size, 4);

const statesByIdeo = {};
for (const [ideoId, f] of byIdeo.entries()) {
  const active = wg.composeActiveWorld(preview, f.id, samplePanels);
  const S = stateApi.create(active);
  statesByIdeo[ideoId] = S;
  const v = stateApi.validate(S);
  assert.equal(v.ok, true, `${ideoId} state valid: ${v.errors.join(',')}`);
  assert.equal(S.schemaVersion, 2); assert.equal(S.status, 'playing');
  assert.equal(S.clock, 6); assert.equal(S.speed, 0);
  assert.equal(S.playerId, f.id);
  assert.equal(S.worldConfig.seed, preview.meta.config.seed);
  assert.equal(S.worldConfig.size, 'standard');
  assert.equal(S.countries.length, preview.factions.length);
  assert.equal(S.countries.filter(c => c.role === 'player').length, 1);
  assert.equal(S.countries.filter(c => c.role === 'ai').length, preview.factions.length - 1);
  assert.deepEqual(Array.from(S.countries[0].parties), Array.from(f.parties));
  const ideo = rules.ideologies[ideoId];
  assert.equal(S.countries[0].ideologyId, ideoId);
  const me = S.countries[0];
  assert.equal(me.pp, Math.round(f.pp + ideo.initial.pp), ideoId + ' initial PP');
  assert.equal(me.stability, Math.max(0, Math.min(100, Math.round(f.support.stability + ideo.initial.stability))), ideoId + ' initial stability');
  assert.equal(me.warSupport, Math.max(0, Math.min(100, Math.round(f.support.warSupport + ideo.initial.warSupport))), ideoId + ' initial war support');
  assert.equal(me.laws.conscription, 'volunteer');
  assert.equal(me.laws.economy, 'civilian');
  assert.equal(me.lawLockedUntil.conscription, 0); assert.equal(me.lawLockedUntil.economy, 0);
  assert.equal(me.atWar, false);
  assert.equal(me.ppAcc, 0); assert.equal(me.stabilityAcc, 0); assert.equal(me.warSupportAcc, 0);
  assert.ok(S.log.length === 0);
  assert.equal(S.stats.daysElapsed, 0); assert.equal(S.stats.lawsEnacted, 0);
  assert.ok(rng.snapshot(S.rng), 'state carries serializable sim RNG');
  // same active world => identical B2 state; different RNG stream from another world seed
  const S2 = stateApi.create(wg.composeActiveWorld(preview, f.id, samplePanels));
  assert.equal(json(S), json(S2), 'state creation deterministic');
  const copy = clone(S);
  assert.equal(json(copy), json(S), 'clone equal');
  assert.notEqual(copy, S);
  // every country got initial laws & fields
  for (const c of S.countries) {
    assert.ok(rules.ideologies[c.ideologyId], 'valid country ideology');
    assert.equal(c.laws.conscription, 'volunteer'); assert.equal(c.laws.economy, 'civilian');
    assert.ok(c.pp >= 0 && c.stability >= 0 && c.stability <= 100 && c.warSupport >= 0 && c.warSupport <= 100);
    assert.ok(['steel', 'fuel', 'rubber', 'rare'].every(k => Number.isFinite(c.resources[k])));
  }
}
assert.equal(new Set(Object.values(statesByIdeo).map(S => S.countries[0].ideologyId)).size, 4);
// all four ideologies produce distinct baseline political modifiers
const modSummaries = Object.keys(rules.ideologies).map(id => JSON.stringify(politics.getModifiers({ ideologyId: id, laws: rules.politics.defaultLaws })));
assert.equal(new Set(modSummaries).size, 4, 'four ideologies have distinct modifiers');

// 4. Calendar & hour labels (fictional calendar, 12 × 30-day months, start 437 year 06:00).
{
  assert.equal(politics.dayNumber(6), 1);
  assert.equal(politics.dateLabel(6), '437 年 · 初春月 1 日');
  assert.equal(politics.timeLabel(6), '06:00');
  assert.equal(politics.timeLabel(24), '00:00');
  assert.equal(politics.timeLabel(23), '23:00');
  assert.equal(politics.dayNumber(29), 2);
  assert.equal(politics.dateLabel(30), '437 年 · 初春月 2 日');
  assert.equal(politics.dayNumber(29), 2);
  assert.equal(politics.timeLabel(30), '06:00');
  // 30 days after day-1 06:00 => 仲春月 1 日 06:00
  const c30 = 6 + 30 * 24;
  assert.equal(politics.dateLabel(c30), '437 年 · 仲春月 1 日');
  assert.equal(politics.timeLabel(c30), '06:00');
  // 360 days => next year 初春月 1 日
  assert.equal(politics.dateLabel(6 + 360 * 24), '438 年 · 初春月 1 日');
}

// 5. Tick: hourly clock, daily settlement at 24h boundaries, expected PP/stability/war support math.
{
  const S0 = clone(statesByIdeo.parliament);
  const c0 = S0.countries[0];
  const r0 = politics.rates(c0);
  assert.ok(r0.ppDaily > 0, 'PP daily positive');
  // exact formula check
  const expBase = rules.politics.basePpDaily * (rules.politics.stabilityFactorBase + rules.politics.stabilityFactorScale * c0.stability / 100);
  approx(r0.ppDaily, (expBase + r0.modifiers.ppDailyFlat) * (1 + r0.modifiers.ppDailyMult), 1e-3);
  const S = clone(S0);
  const ev1 = tickApi.tick(S, 17);
  assert.equal(ev1.length, 0, 'no daily settlement before 24:00 boundary');
  assert.equal(S.clock, 23);
  const ev2 = tickApi.tick(S, 1);
  assert.equal(S.clock, 24); assert.equal(politics.dayNumber(S.clock), 2);
  assert.equal(S.countries[0].status, undefined);
  assert.equal(ev2.length, S.countries.length, 'one daily event per country at day boundary');
  assert.equal(S.stats.daysElapsed, 1);
  const pe = ev2.find(e => e.countryId === S.playerId);
  assert.ok(pe && pe.type === 'country.daily');
  const expectedGain = Math.floor(r0.ppDaily + 1e-9);
  assert.equal(S.countries[0].pp, c0.pp + expectedGain);
  approx(S.countries[0].ppAcc, r0.ppDaily - expectedGain, 1e-6);
  assert.equal(pe.pp, S.countries[0].pp); assert.equal(pe.ppGain, expectedGain);
  // stability drift accumulator (parliament +0.02/day => no integer change yet, acc 0.02)
  assert.equal(S.countries[0].stability, c0.stability);
  approx(S.countries[0].stabilityAcc, 0.02, 1e-6);
  assert.equal(S.countries[0].warSupport, c0.warSupport);
  assert.equal(S.countries[0].warSupportAcc, 0);
  // no tick at speed 0 by itself (speed only stored); manual tick still advances identically
  const S5 = clone(S0); const ev = [];
  for (let i = 0; i < 18; i++) ev.push(...tickApi.tick(S5, 1));
  assert.equal(S5.clock, 24); assert.equal(ev.length, ev2.length);
  assert.equal(S5.countries[0].pp, S.countries[0].pp);
  assert.throws(() => tickApi.tick(clone(S0), -1)); assert.throws(() => tickApi.tick(clone(S0), 1.5));
  const ended = clone(S0); ended.status = 'playing';
  // validate catches bad states
  const bad = clone(S0); bad.clock = -1; bad.speed = 9; bad.countries[0].laws.conscription = 'nope';
  assert.equal(stateApi.validate(bad).ok, false);
}

// 6. Speed independence: speed 1 vs speed 5 to same total hours produce identical state/events (ignoring speed field).
{
  const S0 = clone(statesByIdeo.reform);
  const A = clone(S0), B = clone(S0);
  assert.equal(commands.dispatch(A, { type: 'time.setSpeed', speed: 1 }).ok, true);
  assert.equal(commands.dispatch(B, { type: 'time.setSpeed', speed: 5 }).ok, true);
  assert.equal(A.speed, 1); assert.equal(B.speed, 5);
  const eventsA = [];
  for (let i = 0; i < 48; i++) eventsA.push(...tickApi.tick(A, 1));
  const eventsB = tickApi.tick(B, 48);
  assert.equal(JSON.stringify(eventsA), JSON.stringify(eventsB), 'same hourly event stream regardless of speed');
  const norm = S => { const c = clone(S); c.speed = 0; return json(c); };
  assert.equal(norm(A), norm(B), 'same hours => same state regardless of speed');
  assert.equal(A.clock, 54); assert.equal(A.stats.daysElapsed, 2);
  // speed rates table
  assert.deepEqual(Array.from(rules.speedHoursPerSecond), [0, 1, 2, 4, 8, 16]);
  for (let s = 0; s <= 5; s++) assert.equal(tickApi.hoursPerSecond(s), rules.speedHoursPerSecond[s]);
  assert.equal(tickApi.hoursPerSecond(9), 0);
  // time.setSpeed validation & rollback
  const C = clone(S0);
  failUnchanged(C, { type: 'time.setSpeed', speed: 6 }, 'time.speed');
  failUnchanged(C, { type: 'time.setSpeed', speed: -1 }, 'time.speed');
  failUnchanged(C, { type: 'time.setSpeed', speed: 1.5 }, 'time.speed');
  const okSpeed = commands.dispatch(C, { type: 'time.setSpeed', speed: 3 });
  assert.equal(okSpeed.ok, true); assert.equal(C.speed, 3);
  assert.equal(okSpeed.events[0].type, 'time.speedChanged');
  const same = commands.dispatch(C, { type: 'time.setSpeed', speed: 3 });
  assert.equal(same.ok, true); assert.equal(same.events.length, 0);
}

// 7. Law definitions, eligibility, preview, enactment, modifiers & effects.
{
  // choose parliament state as base: stability ~60, PP high enough for limited/partial
  const base = clone(statesByIdeo.parliament);
  const pid = base.playerId;
  assert.ok(base.countries[0].pp >= 40 && base.countries[0].stability >= 45, 'base can enact tier-1 laws');
  // default status / recommendation
  const stLim = politics.lawStatus(base, pid, 'conscription', 'limited');
  assert.equal(stLim.available, true); assert.equal(stLim.code, 'ok'); assert.equal(stLim.cost, 35);
  assert.ok(stLim.reason.includes('35 PP'));
  const recoCon = politics.recommendedLaw(base, pid, 'conscription');
  assert.ok(recoCon && recoCon.lawId && recoCon.reason);
  assert.equal(recoCon.available, true);
  const recoEco = politics.recommendedLaw(base, pid, 'economy');
  assert.ok(recoEco && recoEco.lawId && recoEco.reason);
  assert.equal(recoEco.available, true);
  // current law cannot be enacted again
  failUnchanged(base, { type: 'law.enact', countryId: pid, category: 'conscription', lawId: 'volunteer' }, 'already_active');
  // preview is pure and computes before/after
  const preJson = json(base);
  const pv = politics.previewLawChange(base, pid, 'conscription', 'limited');
  assert.equal(json(base), preJson, 'preview must not mutate state');
  assert.equal(pv.law.id, 'limited');
  assert.equal(pv.after.pp, pv.before.pp - 35);
  assert.equal(pv.after.stability, pv.before.stability - 2);
  assert.equal(pv.after.warSupport, pv.before.warSupport + 2);
  approx(pv.before.rates.modifiers.stabilityDaily, 0.02, 1e-9);
  approx(pv.after.rates.modifiers.stabilityDaily, 0.01, 1e-9);
  approx(pv.after.rates.modifiers.warSupportDaily, 0.02, 1e-9);
  approx(pv.after.rates.modifiers.ppDailyFlat, -0.05, 1e-9);

  // enact limited successfully
  const S = clone(base);
  const beforeC = { ...S.countries[0], laws: { ...S.countries[0].laws }, lawLockedUntil: { ...S.countries[0].lawLockedUntil }, resources: { ...S.countries[0].resources } };
  const res = commands.dispatch(S, { type: 'law.enact', countryId: pid, category: 'conscription', lawId: 'limited' });
  assert.equal(res.ok, true); assert.equal(res.events.length, 1);
  const ev = res.events[0];
  assert.equal(ev.type, 'law.enacted'); assert.equal(ev.category, 'conscription'); assert.equal(ev.from, 'volunteer'); assert.equal(ev.to, 'limited');
  assert.equal(ev.label, '有限征兵'); assert.equal(ev.cost, 35);
  assert.equal(ev.day, 1); assert.equal(ev.lockedUntil, 21);
  const c = S.countries[0];
  assert.equal(c.pp, beforeC.pp - 35); assert.equal(c.stability, beforeC.stability - 2); assert.equal(c.warSupport, beforeC.warSupport + 2);
  assert.equal(c.laws.conscription, 'limited'); assert.equal(c.laws.economy, 'civilian');
  assert.equal(c.lawLockedUntil.conscription, 21); assert.equal(c.lawLockedUntil.economy, 0);
  assert.equal(S.stats.lawsEnacted, 1); assert.equal(S.log.length, 1); assert.equal(S.log[0].to, 'limited');
  const mods = politics.getModifiers(c);
  approx(mods.ppDailyMult, 0.15, 1e-9); approx(mods.ppDailyFlat, -0.05, 1e-9);
  approx(mods.stabilityDaily, 0.01, 1e-9); approx(mods.warSupportDaily, 0.02, 1e-9);
  approx(mods.manpowerRatio, 0.025, 1e-9); approx(mods.consumerGoods, 0.38, 1e-9);
  approx(mods.factoryOutputMult, -0.12, 1e-9); approx(mods.constructionSpeedMult, -0.10, 1e-9);
  // status now: limited current, volunteer cooling down (remaining 20), universal prereq, total atWar
  assert.equal(politics.lawStatus(S, pid, 'conscription', 'limited').code, 'already_active');
  const stVol = politics.lawStatus(S, pid, 'conscription', 'volunteer');
  assert.equal(stVol.code, 'cooldown'); assert.equal(stVol.cooldownRemaining, 20);
  assert.ok(stVol.reason.includes('冷却中') && stVol.reason.includes('20'));
  const stUni = politics.lawStatus(S, pid, 'conscription', 'universal');
  assert.equal(stUni.code, 'prereq'); assert.ok(stUni.reason.includes('战争支持度') && stUni.reason.includes('60'));
  const stTot = politics.lawStatus(S, pid, 'conscription', 'total');
  assert.equal(stTot.code, 'prereq'); assert.ok(stTot.reason.includes('战争状态') && stTot.reason.includes('B9'));
  // recommendation now has no available conscription law (cooldown/prereq): fallback explains reason
  const recoAfter = politics.recommendedLaw(S, pid, 'conscription');
  assert.ok(recoAfter && recoAfter.available === false && recoAfter.reason.length > 0);
  // economy category is independent & can be enacted (both locks independent)
  const ecoRes = commands.dispatch(S, { type: 'law.enact', countryId: pid, category: 'economy', lawId: 'partial' });
  assert.equal(ecoRes.ok, true);
  assert.equal(S.countries[0].laws.economy, 'partial');
  assert.equal(S.countries[0].lawLockedUntil.economy, 21);
  assert.equal(S.countries[0].lawLockedUntil.conscription, 21);
  approx(politics.getModifiers(S.countries[0]).ppDailyFlat, -0.05 + 0.10, 1e-9);
  // now conscription cooldown still running, economy cooldown running
  failUnchanged(S, { type: 'law.enact', countryId: pid, category: 'economy', lawId: 'civilian' }, 'cooldown');
  failUnchanged(S, { type: 'law.enact', countryId: pid, category: 'economy', lawId: 'war' }, 'prereq');
}

// 8. Rejections leave S untouched and give structured reasons.
{
  const base = clone(statesByIdeo.parliament);
  const pid = base.playerId;
  // insufficient PP (precondition adjusted copy only)
  const low = clone(base); low.countries[0].pp = 10;
  const r1 = failUnchanged(low, { type: 'law.enact', countryId: pid, category: 'conscription', lawId: 'limited' }, 'insufficient_pp');
  assert.equal(r1.params.required, 35); assert.equal(r1.params.current, 10); assert.ok(r1.params.reason.includes('政治点数不足'));
  // stability prerequisite (precondition adjusted copy only)
  const lowStab = clone(base); lowStab.countries[0].stability = 30;
  const r2 = failUnchanged(lowStab, { type: 'law.enact', countryId: pid, category: 'conscription', lawId: 'limited' }, 'prereq');
  assert.ok(r2.params.reason.includes('稳定度 ≥ 40'));
  // war support prerequisite (precondition adjusted copy only)
  const lowWar = clone(base); lowWar.countries[0].warSupport = 50; lowWar.countries[0].pp = 200;
  const r3 = failUnchanged(lowWar, { type: 'law.enact', countryId: pid, category: 'conscription', lawId: 'universal' }, 'prereq');
  assert.ok(r3.params.reason.includes('战争支持度 ≥ 60'));
  // atWar prerequisite always blocked in B2
  const hi = clone(base); hi.countries[0].stability = 90; hi.countries[0].warSupport = 95; hi.countries[0].pp = 500;
  for (const [category, lawId] of [['conscription', 'total'], ['economy', 'totalWar']]) {
    const r = failUnchanged(hi, { type: 'law.enact', countryId: pid, category, lawId }, 'prereq');
    assert.ok(r.params.reason.includes('战争状态') && r.params.reason.includes('B9'));
  }
  // unknown country/category/law/command/bad command
  failUnchanged(base, { type: 'law.enact', countryId: 'nobody', category: 'conscription', lawId: 'limited' }, 'country');
  failUnchanged(base, { type: 'law.enact', countryId: pid, category: 'trade', lawId: 'limited' }, 'law.category');
  failUnchanged(base, { type: 'law.enact', countryId: pid, category: 'conscription', lawId: 'nope' }, 'law.unknown');
  failUnchanged(base, { type: 'no.such' }, 'unknown_command');
  const before = json(base);
  assert.equal(commands.dispatch(base, null).ok, false);
  assert.equal(commands.dispatch(base, { type: 42 }).ok, false);
  assert.equal(json(base), before);
  assert.equal(commands.dispatch(null, { type: 'time.setSpeed', speed: 1 }).ok, false);
}

// 9. Cooldown expiry (day 21) and switching back removes old law effects immediately.
{
  const S = clone(statesByIdeo.parliament);
  const pid = S.playerId;
  assert.equal(commands.dispatch(S, { type: 'law.enact', countryId: pid, category: 'conscription', lawId: 'limited' }).ok, true);
  // tick to day 20 12:00 (still locked, remaining 1? dayNumber(clock)=20 => 21-20 = 1)
  tickApi.tick(S, 24 * 19 + 6); // clock 6 -> 6+462=468 -> day 20 12:00
  assert.equal(politics.dayNumber(S.clock), 20);
  let st = politics.lawStatus(S, pid, 'conscription', 'volunteer');
  assert.equal(st.code, 'cooldown'); assert.equal(st.cooldownRemaining, 1);
  // cross into day 21 00:00: clock 480
  tickApi.tick(S, 12);
  assert.equal(S.clock, 480); assert.equal(politics.dayNumber(S.clock), 21);
  st = politics.lawStatus(S, pid, 'conscription', 'volunteer');
  assert.equal(st.available, true, st.reason);
  const ppBefore = S.countries[0].pp;
  const res = commands.dispatch(S, { type: 'law.enact', countryId: pid, category: 'conscription', lawId: 'volunteer' });
  assert.equal(res.ok, true);
  assert.equal(res.events[0].from, 'limited'); assert.equal(res.events[0].to, 'volunteer');
  assert.equal(S.countries[0].pp, ppBefore - 20);
  assert.equal(S.countries[0].laws.conscription, 'volunteer');
  const mods = politics.getModifiers(S.countries[0]);
  approx(mods.warSupportDaily, 0, 1e-9);
  approx(mods.stabilityDaily, 0.02, 1e-9);
  approx(mods.ppDailyFlat, 0, 1e-9);
  approx(mods.manpowerRatio, 0.015, 1e-9);
  assert.equal(S.countries[0].lawLockedUntil.conscription, 21 + 15);
}

// 10. Law effects change long-run daily settlement outcomes (50 days).
{
  const base = clone(statesByIdeo.parliament);
  const A = clone(base), B = clone(base);
  assert.equal(commands.dispatch(A, { type: 'law.enact', countryId: A.playerId, category: 'conscription', lawId: 'limited' }).ok, true);
  const a0 = A.countries[0].warSupport, b0 = B.countries[0].warSupport;
  const sa0 = A.countries[0].stability, sb0 = B.countries[0].stability;
  const hours = 18 + 49 * 24; // exactly 50 daily settlements from clock 6
  tickApi.tick(A, hours); tickApi.tick(B, hours);
  assert.equal(A.stats.daysElapsed, 50); assert.equal(B.stats.daysElapsed, 50);
  // limited: war support +0.02/day => +1 after 50 days; stability net +0.01/day => +0 (0.5); volunteer B: stability +0.02 => +1
  assert.equal(A.countries[0].warSupport, a0 + 1);
  assert.equal(B.countries[0].warSupport, b0);
  assert.equal(A.countries[0].stability, sa0);
  assert.equal(B.countries[0].stability, sb0 + 1);
  assert.equal(A.countries[0].warSupport, base.countries[0].warSupport + 2 + 1, 'law immediate +2 then daily +1');
  // daily PP rate differs (limited flat -0.05); both stay finite & valid
  assert.equal(stateApi.validate(A).ok, true); assert.equal(stateApi.validate(B).ok, true);
  // clamp at 100 over a long run for strong positive stability drift
  const C = clone(statesByIdeo.parliament); C.countries[0].stability = 99; C.countries[0].stabilityAcc = 0;
  tickApi.tick(C, 18 + 100 * 24);
  assert.equal(C.countries[0].stability, 100, 'stability clamps at 100');
  assert.ok(C.countries[0].warSupport >= 0 && C.countries[0].warSupport <= 100);
}

// 11. Static B2 wiring / offline/no-storage/no-clock-randomness checks.
{
  for (const token of ['data/rules.js', 'src/core/rng.js', 'src/sim/politics.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js']) {
    assert.ok(html.includes(token), 'index.html script missing ' + token);
  }
  assert.ok(/data-prototype="b(?:[2-9]|10)"/.test(html), 'html marks B2–B6 prototype');
  assert.ok(/STAGE<br>B(?:[2-9]|10)/.test(html), 'rail stage label B2–B6');
  assert.ok(/阶段 B(?:[2-9]|10)/.test(html), 'html carries B2–B6 labels');
  const b2Sources = ['data/rules.js', 'src/core/rng.js', 'src/sim/politics.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/ui/shell.js', 'assets/panels.css'];
  for (const rel of b2Sources) {
    const src = read(rel);
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(src), 'external URL in ' + rel);
    assert.ok(!/iron-atlas-lab/i.test(src), 'lab leaked into ' + rel);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'storage access in ' + rel);
  }
  for (const rel of ['src/sim/politics.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'data/rules.js']) {
    const src = read(rel);
    assert.ok(!/Math\.random\s*\(|Date\.now\s*\(|new Date\s*\(/.test(src), 'time/random nondeterminism in ' + rel);
  }
}

console.log('PASS: B2 clock/calendar/deterministic RNG, daily PP/stability/war support, 4 ideologies, 2 law categories with cost/cooldown/prereq/effects/recommendation, speed-independent tick, rollback-safe commands, offline/no-storage checks');
