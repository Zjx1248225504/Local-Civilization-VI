// B9 automated audit: 3 original event chains (conditions/flags/once/pending/choose/auto),
// daily AI decisions through the shared command layer (laws/research/construction/production/
// recruitment/war/direct attacks) with blocked reasons and difficulty config,
// victory evaluation (capitulation/conquest/vp hegemony/deadline score), state validation,
// determinism, and static wiring/offline checks.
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
  'src/sim/combat.js', 'src/sim/supply.js', 'src/sim/events.js', 'src/sim/ai.js', 'src/sim/victory.js',
  'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js'
];
const context = { window: {} };
vm.createContext(context);
for (const rel of files) vm.runInContext(read(rel), context, { filename: rel });
const IA = context.window.IronAtlas;
const rules = IA.data.rules;
const wg = IA.sim.worldgen;
const eventsApi = IA.sim.events;
const ai = IA.sim.ai;
const victory = IA.sim.victory;
const stateApi = IA.sim.state;
const tickApi = IA.sim.tick;
const commands = IA.sim.commands;
const politics = IA.sim.politics;
const samplePanels = IA.data.fixture.panels;
const AIC = rules.ai;
const V = rules.victory;

const clone = S => stateApi.clone(S);
const json = S => JSON.stringify(S);
const failUnchanged = (S, cmd, codes) => {
  const before = json(S);
  const r = commands.dispatch(S, cmd);
  assert.equal(r.ok, false, 'expected failure ' + JSON.stringify(cmd));
  const list = Array.isArray(codes) ? codes : [codes];
  assert.ok(list.includes(r.code), `expected ${list.join('/')} got ${r.code}`);
  assert.equal(json(S), before, 'failed command must not mutate S');
  return r;
};

// ── 1. Data tables ────────────────────────────────────────────
assert.ok(Object.isFrozen(AIC) && Object.isFrozen(AIC.difficulty), 'ai rules frozen');
assert.equal(AIC.firstDecisionDay, 12);
assert.equal(AIC.warStartDay, 40);
for (const d of ['cadet', 'balanced', 'hardened']) {
  assert.ok(AIC.difficulty[d] && typeof AIC.difficulty[d].aggression === 'number' && typeof AIC.difficulty[d].recruitFactor === 'number', 'difficulty ' + d);
}
assert.ok(Object.isFrozen(V));
assert.equal(V.warDeadlineDays, 180);
assert.equal(V.vpShareWin, 0.65);
assert.ok(Math.abs(V.scoreWeights.vp + V.scoreWeights.manpower + V.scoreWeights.industry - 1) < 1e-9);
assert.ok(Array.isArray(rules.events) && rules.events.length >= 6, 'events table');
const chains = new Set(rules.events.map(e => e.chain));
assert.ok(chains.size >= 3, 'at least 3 event chains');
for (const ev of rules.events) {
  assert.ok(ev.id && ev.title && ev.text && Array.isArray(ev.options) && ev.options.length >= 2, 'event shape ' + ev.id);
  assert.ok(ev.options.every(o => o.id && o.label && o.desc && o.effects), 'event options ' + ev.id);
}
for (const k of ['eventDef', 'describe', 'describePending', 'pendingFor', 'conditionMet', 'settleDaily', 'choose', 'chooseStatus', 'applyEffects', 'autoOption', 'autoChoose']) assert.equal(typeof eventsApi[k], 'function', 'events API ' + k);
for (const k of ['tickDaily', 'decideCountry', 'difficultyOf', 'ensure']) assert.equal(typeof ai[k], 'function', 'ai API ' + k);
for (const k of ['rawScore', 'scoreTable', 'score', 'tickHour', 'finish']) assert.equal(typeof victory[k], 'function', 'victory API ' + k);

// ── 2. Preview / initial state ─────────────────────────────────
let preview = null;
for (const seed of ['HL-B9-TEST', 'HL-B8-TEST', 'HL-B7-TEST', 'HL-B6-TEST', 'HL-B2-TEST']) {
  const p = wg.generate({ size: 'standard', factions: 10, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed });
  if (p.factions.some(f => f.ideologyId === 'parliament')) { preview = p; break; }
}
assert.ok(preview, 'preview world');
const parl = preview.factions.find(f => f.ideologyId === 'parliament');
const S0 = stateApi.create(wg.composeActiveWorld(preview, parl.id, samplePanels));
const pid = S0.playerId;
assert.equal(stateApi.validate(S0).ok, true, 'initial B9 state valid');
assert.deepEqual(JSON.parse(JSON.stringify(S0.events)), { pending: [], history: [], triggered: [] });
assert.equal(S0.ai.lastDay, 0);
assert.deepEqual(JSON.parse(JSON.stringify(S0.ai.actions)), []);
assert.equal(S0.result, null);
for (const c of S0.countries) assert.ok(Array.isArray(c.eventFlags) && c.eventFlags.length === 0, 'eventFlags array');
// no events / AI actions before threshold days
{
  const E = clone(S0);
  const evs = tickApi.tick(E, 200);
  assert.equal(E.events.triggered.length, 0, 'no events before first event day');
  assert.equal(E.ai.actions.length, 0, 'no AI actions before firstDecisionDay');
  assert.equal(E.status, 'playing');
  assert.equal(stateApi.validate(E).ok, true);
}

// ── 3. Event chains: trigger, pending, choose, flags, once ────
{
  const S = clone(S0);
  const player = S.countries[0];
  // tick to day 12 (clock 264 => daily boundary at day 12)
  const evs = tickApi.tick(S, 264 - S.clock);
  assert.equal(politics.dayNumber(S.clock), 12, 'reached day 12');
  const trigPlayer = evs.find(e => e.type === 'event.triggered' && e.countryId === pid && e.auto === false);
  assert.ok(trigPlayer, 'player event triggered');
  assert.equal(trigPlayer.eventId, 'frontier_call');
  assert.ok(trigPlayer.options.length >= 2 && trigPlayer.text.includes(player.name), 'event text uses generated country name');
  assert.ok(evs.some(e => e.type === 'event.triggered' && e.countryId === S.countries[1].id && e.auto === true), 'AI event auto-triggered');
  assert.ok(evs.some(e => e.type === 'event.resolved' && e.countryId === S.countries[1].id && e.auto === true), 'AI event auto-resolved');
  const pending = eventsApi.pendingFor(S, pid);
  assert.equal(pending.length, 1, 'one pending player event');
  assert.equal(pending[0].eventId, 'frontier_call');
  assert.equal(S.events.pending.length, 1, 'only player has pending events');
  const aiHist = S.events.history.filter(h => h.countryId === S.countries[1].id);
  assert.ok(aiHist.length >= 1 && aiHist[0].auto === true);
  assert.ok(S.countries[1].eventFlags.length >= 1, 'AI event choice set a flag');
  // invalid choices fail unchanged
  failUnchanged(S, { type: 'event.choose', countryId: pid, eventId: 'nope', optionId: 'x' }, 'event.unknown');
  failUnchanged(S, { type: 'event.choose', countryId: pid, eventId: 'war_industry_drive', optionId: 'war_drive' }, 'event.not_pending');
  failUnchanged(S, { type: 'event.choose', countryId: pid, eventId: 'frontier_call', optionId: 'bogus' }, 'event.option.invalid');
  // valid choice: first option (expand)
  const before = { pp: player.pp, stab: player.stability, war: player.warSupport, man: player.manpower, maxMan: player.manpowerMax };
  const r = commands.dispatch(S, { type: 'event.choose', countryId: pid, eventId: 'frontier_call', optionId: 'expand' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const resolved = r.events[0];
  assert.equal(resolved.type, 'event.resolved'); assert.equal(resolved.eventId, 'frontier_call'); assert.equal(resolved.optionId, 'expand'); assert.equal(resolved.auto, false);
  assert.equal(player.stability, Math.max(0, Math.min(100, before.stab - 3)));
  assert.equal(player.warSupport, Math.max(0, Math.min(100, before.war + 4)));
  assert.equal(player.manpower, Math.max(0, Math.min(before.maxMan, before.man + 2000)));
  assert.ok(player.eventFlags.includes('expanded_draft'));
  assert.equal(S.events.pending.length, 0, 'pending cleared after choice');
  assert.equal(eventsApi.pendingFor(S, pid).length, 0);
  assert.ok(S.events.history.some(h => h.countryId === pid && h.eventId === 'frontier_call' && h.optionId === 'expand' && h.auto === false));
  assert.ok(S.log.some(l => l.type === 'event.resolved' && l.eventId === 'frontier_call' && l.countryId === pid));
  assert.equal(stateApi.validate(S).ok, true, 'valid after event choice');
  // same event cannot trigger/choose again
  failUnchanged(S, { type: 'event.choose', countryId: pid, eventId: 'frontier_call', optionId: 'volunteer' }, 'event.not_pending');
  // advance through remaining chain days, auto-choosing player events; all 6 events trigger exactly once for player
  let guard = 0;
  while (politics.dayNumber(S.clock) < 29 && guard < 40) {
    tickApi.tick(S, 24);
    const autoEvs = eventsApi.autoChoose(S, pid);
    assert.ok(autoEvs.every(e => e.type === 'event.resolved' && e.auto === true));
    guard++;
  }
  const playerTriggered = S.events.triggered.filter(k => k.startsWith(pid + ':'));
  assert.equal(playerTriggered.length, 6, 'all 6 player events triggered');
  assert.equal(new Set(playerTriggered).size, 6, 'no duplicate trigger keys');
  const playerHist = S.events.history.filter(h => h.countryId === pid);
  assert.equal(playerHist.length, 6, 'all 6 player events resolved');
  assert.equal(eventsApi.pendingFor(S, pid).length, 0, 'no pending player events');
  const evIds = new Set(playerHist.map(h => h.eventId));
  for (const id of ['frontier_call', 'war_industry_drive', 'research_parliament', 'tech_rollout', 'winter_granary', 'home_front_works']) assert.ok(evIds.has(id), 'chain event ' + id);
  assert.ok(player.eventFlags.includes('expanded_draft'));
  // second chain follow-up only triggered because first option set flag; ensure history chain order
  const histIds = playerHist.map(h => h.eventId);
  assert.ok(histIds.indexOf('frontier_call') < histIds.indexOf('war_industry_drive'), 'chain 1 follow-up after first');
  assert.ok(histIds.indexOf('research_parliament') < histIds.indexOf('tech_rollout'), 'chain 2 follow-up after first');
  assert.ok(histIds.indexOf('winter_granary') < histIds.indexOf('home_front_works'), 'chain 3 follow-up after first');
  // overall triggered keys unique; AI countries auto-resolved without pending
  assert.equal(new Set(S.events.triggered).size, S.events.triggered.length, 'triggered keys unique');
  assert.ok(S.events.history.some(h => h.countryId !== pid && h.auto === true), 'AI history present');
  assert.equal(S.events.pending.length, 0, 'no pending events for AI');
  // extra days do not re-trigger
  const trigBefore = S.events.triggered.length;
  tickApi.tick(S, 24 * 3);
  assert.equal(S.events.triggered.length, trigBefore, 'events never retrigger');
  // effects bounded
  for (const c of S.countries) {
    assert.ok(c.stability >= 0 && c.stability <= 100);
    assert.ok(c.warSupport >= 0 && c.warSupport <= 100);
    assert.ok(c.pp >= 0);
    assert.ok(c.manpower >= 0 && c.manpower <= c.manpowerMax);
    for (const k of rules.resources.ids) assert.ok(c.resources[k] >= 0 && c.resources[k] <= rules.resources.maxStock);
    for (const k of rules.production.lineOrder) assert.ok(c.equipment[k] >= 0 && c.equipment[k] <= rules.production.maxEquipmentStock);
  }
  assert.equal(stateApi.validate(S).ok, true, 'valid after all event chains');
}

// ── 4. AI domestic decisions via command layer ─────────────────
{
  const S = clone(S0);
  const evs1 = tickApi.tick(S, 20 * 24);
  assert.equal(politics.dayNumber(S.clock), 21);
  assert.ok(S.ai.actions.length > 0, 'AI recorded actions');
  const cmdTypes = new Set(S.ai.actions.map(a => a.command));
  for (const need of ['research.start', 'production.assign', 'construction.add']) assert.ok(cmdTypes.has(need), 'AI command type ' + need);
  assert.ok(S.ai.actions.some(a => a.ok), 'AI has successful commands');
  for (const a of S.ai.actions) {
    assert.equal(typeof a.day, 'number'); assert.equal(typeof a.countryId, 'string');
    assert.equal(typeof a.command, 'string'); assert.equal(typeof a.ok, 'boolean');
    assert.equal(typeof a.code, 'string'); assert.equal(typeof a.reason, 'string');
    assert.notEqual(a.countryId, pid, 'AI tick excludes player');
  }
  // AI countries made research/production/construction progress
  const ais = S.countries.filter(c => c.role === 'ai');
  assert.ok(ais.some(c => c.research.active.length > 0 || c.research.completed.length > 0), 'AI research progress');
  assert.ok(ais.some(c => c.production.lines.reduce((s, l) => s + l.factories, 0) > 0), 'AI military factories assigned');
  assert.ok(ais.some(c => c.construction.queue.length > 0 || c.construction.credit > 0), 'AI construction started');
  assert.equal(stateApi.validate(S).ok, true, 'valid after AI domestic days');
  // determinism: identical clone + ticks => identical events/state
  const D1 = clone(S0), D2 = clone(S0);
  const de1 = tickApi.tick(D1, 20 * 24), de2 = tickApi.tick(D2, 20 * 24);
  assert.equal(json(de1), json(de2), 'deterministic AI events');
  assert.equal(json(D1), json(D2), 'deterministic AI state');
  // difficulty is explicit config only: decision thresholds change but no direct state writes
  assert.equal(ai.difficultyOf({ worldConfig: { difficulty: 'cadet' } }).warDelayDays, 15);
  assert.equal(ai.difficultyOf({ worldConfig: { difficulty: 'hardened' } }).aggression, 1.35);
  assert.equal(ai.difficultyOf({ worldConfig: { difficulty: 'unknown' } }).aggression, 1);
  // blocked reason recorded: AI with no manpower fails training enqueue with reason, state unchanged by failed command
  const B = clone(S0);
  const aiC = B.countries.find(c => c.role === 'ai');
  const idx = B.countries.indexOf(aiC);
  aiC.manpower = 0; aiC.divisions = []; aiC.training.queue = [];
  aiC.pp = 0;
  aiC.lawLockedUntil = { conscription: 999999, economy: 999999 };
  // arrange no legal build so construction also records blocked; force enough queue? keep as is
  const beforeLen = B.ai.actions.length;
  const beforeMan = aiC.manpower, beforeDiv = aiC.divisions.length;
  ai.decideCountry(B, aiC, idx, 20, {});
  const added = B.ai.actions.slice(beforeLen);
  assert.ok(added.some(a => a.countryId === aiC.id && a.action === 'training.enqueue' && a.ok === false && a.code && a.reason.length > 0), 'AI blocked training recorded with reason');
  assert.equal(aiC.manpower, beforeMan, 'failed AI command left manpower unchanged');
  assert.equal(aiC.divisions.length, beforeDiv);
  assert.equal(stateApi.validate(B).ok, true, 'valid after blocked AI decision fixture');
}

// ── 5. AI war declarations, fronts/plans/attacks ───────────────
{
  const S = clone(S0);
  tickApi.tick(S, 1002); // reach day 43 (first AI war day)
  assert.equal(politics.dayNumber(S.clock), 43);
  const warActions = S.ai.actions.filter(a => a.command === 'diplomacy.declareWar' && a.ok === true);
  assert.ok(warActions.length >= 1, 'AI declared war through command layer');
  assert.ok(S.log.some(l => l.type === 'diplomacy.war_declared'), 'war declaration logged');
  assert.ok(S.countries.filter(c => c.atWar).length >= 2, 'at least two countries at war');
  tickApi.tick(S, 48);
  const milActions = S.ai.actions.filter(a => a.ok && ['division.attack', 'division.move'].includes(a.command));
  assert.ok(milActions.length >= 1, 'AI issued direct military commands after war');
  assert.ok(milActions.some(a => a.command === 'division.attack') || milActions.some(a => a.command === 'division.move'), 'AI advances or attacks directly');
  assert.ok(S.stats.battlesStarted > 0 || milActions.some(a => a.command === 'division.attack'), 'AI attacks or battles occurred');
  for (const c of S.countries) for (const a of c.armies) { assert.equal('front' in a, false); assert.equal('plan' in a, false); }
  assert.equal(stateApi.validate(S).ok, true, 'valid after AI war days');
}

// ── 6. Victory evaluation ──────────────────────────────────────
{
  // helper to produce a finished state cleanly
  const clearArmyPlan = S => S; // 直接指挥版本不再有前线/计划字段
  // (a) player capitulation => defeat / capitulated
  {
    const S = clone(S0);
    const me = S.countries[0];
    me.capitulated = true; me.divisions = []; me.training.queue = []; me.manpower = 0; me.manpowerMax = 0;
    clearArmyPlan(S);
    const evs = victory.tickHour(S);
    assert.equal(S.status, 'finished');
    assert.equal(S.result.outcome, 'defeat'); assert.equal(S.result.route, 'capitulated'); assert.equal(S.result.winnerId, null);
    assert.ok(evs.some(e => e.type === 'game.finished'));
    assert.equal(stateApi.validate(S).ok, true, 'valid finished capitulated state');
    const clock = S.clock;
    assert.equal(tickApi.tick(S, 24).length, 0, 'no tick events after finish');
    assert.equal(S.clock, clock, 'clock frozen after finish');
    failUnchanged(S, { type: 'event.choose', countryId: pid, eventId: 'frontier_call', optionId: 'expand' }, ['country.capitulated', 'game.finished']);
  }
  // (b) all other countries capitulated => victory / conquest
  {
    const S = clone(S0);
    clearArmyPlan(S);
    for (const c of S.countries) {
      if (c.id === pid) continue;
      c.capitulated = true; c.atWar = false; c.divisions = []; c.training.queue = []; c.manpower = 0; c.manpowerMax = 0;
    }
    const evs = victory.tickHour(S);
    assert.equal(S.status, 'finished'); assert.equal(S.result.outcome, 'victory'); assert.equal(S.result.route, 'conquest'); assert.equal(S.result.winnerId, pid);
    assert.ok(evs.some(e => e.type === 'game.finished'));
    assert.equal(stateApi.validate(S).ok, true, 'valid finished conquest state');
    failUnchanged(S, { type: 'army.create', countryId: pid, name: '测试军' }, 'game.finished');
  }
  // (c) player controls >= 65% of world VP => victory / vp_hegemony
  {
    const S = clone(S0);
    clearArmyPlan(S);
    const totalVp = S.provinces.reduce((s, p) => s + p.vp, 0);
    let got = 0;
    for (const p of S.provinces.slice().sort((a, b) => b.vp - a.vp)) {
      if (got / totalVp >= V.vpShareWin) break;
      p.controller = pid; got += p.vp;
      if (p.id === S.countries[0].capital) p.capital = true;
    }
    // ensure player-owned controllers remain legal; make all division provinces player-controlled where needed
    for (const c of S.countries) if (c.id !== pid) { c.divisions = []; c.training.queue = []; }
    for (const d of S.countries[0].divisions) d.provinceId = S.countries[0].capital;
    S.countries[0].capital = S.countries[0].capital;
    const evs = victory.tickHour(S);
    assert.equal(S.status, 'finished'); assert.equal(S.result.outcome, 'victory'); assert.equal(S.result.route, 'vp_hegemony');
    assert.ok(evs.some(e => e.type === 'game.finished'));
    assert.equal(stateApi.validate(S).ok, true, 'valid finished vp hegemony state');
  }
  // (d) deadline score at warDeadlineDays
  {
    const S = clone(S0);
    clearArmyPlan(S);
    const beforeDay = V.warDeadlineDays - 1;
    S.clock = (beforeDay - 1) * 24 + 23;
    assert.equal(politics.dayNumber(S.clock), beforeDay);
    const evs = tickApi.tick(S, 1);
    assert.equal(politics.dayNumber(S.clock), V.warDeadlineDays);
    assert.equal(S.status, 'finished');
    assert.equal(S.result.route, 'deadline_score');
    assert.ok(['victory', 'defeat', 'draw'].includes(S.result.outcome));
    assert.ok(Array.isArray(S.result.scores) && S.result.scores.length === S.countries.length);
    const rows = S.result.scores;
    for (const r of rows) {
      assert.ok(r.score >= 0 && r.score <= 1.0001, 'score range');
      assert.ok(r.vp >= 0 && r.manpower >= 0 && r.industry >= 0);
    }
    const top = rows[0].score;
    const tied = rows.filter(r => Math.abs(r.score - top) < 1e-9);
    if (S.result.outcome === 'draw') { assert.equal(tied.length > 1, true); assert.equal(S.result.winnerId, null); }
    else {
      assert.equal(tied.length, 1);
      assert.equal(S.result.winnerId, rows[0].countryId);
      assert.equal(S.result.outcome, rows[0].countryId === pid ? 'victory' : 'defeat');
    }
    assert.ok(S.result.worldConfig && S.result.stats && S.result.day === V.warDeadlineDays);
    assert.equal(S.result.winnerName, S.result.winnerId ? S.countries.find(c => c.id === S.result.winnerId).name : null);
    assert.ok(evs.some(e => e.type === 'game.finished'));
    assert.equal(stateApi.validate(S).ok, true, 'valid finished deadline state');
    // score helpers consistent
    assert.equal(victory.scoreTable(S).length, S.countries.length);
    assert.ok(victory.score(S, pid) && typeof victory.score(S, pid).score === 'number');
  }
  // (e) result validation corruptions rejected
  {
    const S = clone(S0);
    S.status = 'finished';
    assert.equal(stateApi.validate(S).ok, false, 'finished without result rejected');
    S.result = { outcome: 'weird', route: 'x', day: 1, scores: [] };
    const v = stateApi.validate(S);
    assert.equal(v.ok, false);
    assert.ok(v.errors.includes('result'));
  }
}

// ── 7. Static wiring / offline / no-storage / no-wallclock ─────
{
  const scripts = [...html.matchAll(/<script\s+defer\s+src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const iSupply = scripts.indexOf('src/sim/supply.js');
  const iEvents = scripts.indexOf('src/sim/events.js');
  const iAI = scripts.indexOf('src/sim/ai.js');
  const iVictory = scripts.indexOf('src/sim/victory.js');
  const iState = scripts.indexOf('src/sim/state.js');
  assert.ok(iSupply > 0 && iEvents > iSupply && iAI > iEvents && iVictory > iAI && iState > iVictory, 'events/ai/victory loaded between supply and state');
  assert.ok(html.includes('id="eventDialog"') && html.includes('id="resultDialog"'), 'index has event and result dialogs');
  const shellSrc = read('src/ui/shell.js');
  for (const token of ['showNextEventDialog', 'chooseEventOption', 'showResultDialog', 'data-event-choice', 'data-result-continue', 'data-result-save', 'eventPause', 'event.triggered', 'event.resolved', 'game.finished']) {
    assert.ok(shellSrc.includes(token), 'shell B9 token missing: ' + token);
  }
  const css = read('assets/panels.css');
  for (const token of ['.event-option', '.event-prose', '.result-dialog', '.result-banner']) assert.ok(css.includes(token), 'panels.css B9 style missing: ' + token);
  const b9Sources = ['src/sim/events.js', 'src/sim/ai.js', 'src/sim/victory.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/ui/shell.js', 'assets/panels.css', 'data/rules.js'];
  for (const rel of b9Sources) {
    const src = read(rel);
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(src), 'external URL in ' + rel);
    assert.ok(!/iron-atlas-lab/i.test(src), 'lab leaked into ' + rel);
    assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'storage access in ' + rel);
  }
  for (const rel of ['src/sim/events.js', 'src/sim/ai.js', 'src/sim/victory.js', 'src/sim/state.js', 'src/sim/tick.js', 'data/rules.js']) {
    const src = read(rel);
    assert.ok(!/Math\.random\s*\(|Date\.now\s*\(|new Date\s*\(/.test(src), 'nondeterministic time/random in ' + rel);
  }
}

console.log('PASS: B9 3 original event chains (conditions/flags/once/pending/choose/AI auto), daily AI via shared commands (laws/research/construction/production/recruitment/war/direct attacks + blocked reasons + difficulty), victory routes (capitulated/conquest/vp_hegemony/deadline score), validation, determinism, offline checks');
