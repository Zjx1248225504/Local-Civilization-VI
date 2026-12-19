// Experience-layer audit: 9 terrains & hydro rules, read-only advisor, guided steps,
// 2.5D model drawing paths, and v1 -> v2 save migration removing plans.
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
  'src/sim/construction.js', 'src/sim/production.js', 'src/sim/recruitment.js', 'src/sim/operations.js', 'src/sim/combat.js', 'src/sim/supply.js',
  'src/sim/events.js', 'src/sim/ai.js', 'src/sim/victory.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/sim/advisor.js',
  'src/core/save.js', 'src/render/units25d.js'
];
const context = { window: {} };
vm.createContext(context);
for (const rel of files) vm.runInContext(read(rel), context, { filename: rel });
const IA = context.window.IronAtlas;
const rules = IA.data.rules;
const wg = IA.sim.worldgen;
const stateApi = IA.sim.state;
const commands = IA.sim.commands;
const T = IA.sim.terrain;
const advisor = IA.sim.advisor;
const saveApi = IA.core.save;
const samplePanels = IA.data.fixture.panels;
const clone = S => stateApi.clone(S);
const json = S => JSON.stringify(S);

// 1) Generated standard world: nine terrain definitions, hydro is valid and non-empty
const preview = wg.generate({ size: 'standard', factions: 8, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed: 'HL-B12-TEST' });
assert.equal(T.ORDER.length, 9);
const count = {};
for (const p of preview.provinces) count[p.terrain] = (count[p.terrain] || 0) + 1;
for (const k of T.ORDER) assert.ok(count[k] >= 1, 'standard world contains terrain ' + k + ' (actual ' + JSON.stringify(count) + ')');
assert.ok(preview.hydro.rivers.length >= 3, 'rivers generated');
assert.ok(preview.hydro.lakes.length >= 2, 'lakes generated');
for (const r of preview.hydro.rivers) {
  assert.ok(preview.adjacency[r.a].includes(r.b), 'river on adjacent province border');
  assert.ok(Array.isArray(r.pts) && r.pts.length === 2);
}
for (const l of preview.hydro.lakes) {
  assert.ok(preview.provinces.some(p => p.id === l.provinceId), 'lake in province');
  assert.ok(l.poly.length >= 3);
}
// determinism including hydro
const preview2 = wg.generate({ size: 'standard', factions: 8, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed: 'HL-B12-TEST' });
assert.equal(JSON.stringify(preview.hydro), JSON.stringify(preview2.hydro));
assert.equal(JSON.stringify(preview.provinces.map(p => p.terrain)), JSON.stringify(preview2.provinces.map(p => p.terrain)));

const active = wg.composeActiveWorld(preview, preview.factions[0].id, samplePanels);
const S0 = stateApi.create(active);
assert.equal(stateApi.validate(S0).ok, true);
assert.ok(S0.hydro.rivers.length >= 3 && S0.hydro.lakes.length >= 2);
const lake = S0.hydro.lakes[0];
assert.equal(T.hasLake(S0, lake.provinceId), true);
assert.ok(T.lakeOrgBonus(S0, lake.provinceId) > 0);
assert.ok(T.lakeSupplyMult(S0, lake.provinceId) < 1);
const river = S0.hydro.rivers[0];
assert.equal(T.hasRiver(S0, river.a, river.b), true);
assert.equal(T.riverCrossingFactor(S0, river.a, river.b), T.RIVER.moveCostMult);
assert.equal(T.riverAttackMult(S0, river.a, river.b), T.RIVER.attackMult);

// 2) Advisor is read-only and every suggestion is executable through commands
{
  const S = clone(S0);
  const before = json(S);
  const recs = advisor.recommend(S, S.playerId, 3);
  assert.equal(json(S), before, 'advisor must not mutate state');
  assert.ok(recs.length > 0, 'advisor returns suggestions on a fresh game');
  for (const rec of recs) {
    assert.ok(rec.title && !/undefined/.test(rec.title) && rec.reason && rec.command && rec.command.type);
    const res = commands.dispatch(S, rec.command);
    assert.equal(res.ok, true, 'advisor command rejected: ' + rec.command.type + ' ' + JSON.stringify(res.code || ''));
  }
  assert.equal(stateApi.validate(S).ok, true);
  const steps = advisor.guideSteps(S, S.countries[0]);
  assert.equal(steps.length, 5);
  assert.ok(steps[0].done, 'first guide step completes from real state');
  assert.ok(advisor.sync(S) >= 1);
  assert.equal(advisor.markDone(S, 'order'), true);
  assert.equal(advisor.markDone(S, 'order'), false);
  assert.ok(advisor.guideSteps(S, S.countries[0]).find(s => s.id === 'command').done);
}

// 3) 2.5D unit drawing paths: four archetypes x five actions, no external dependencies
{
  const target = {};
  const ctx = new Proxy(target, {
    get(t, k) { if (k in t) return t[k]; return () => {}; },
    set(t, k, v) { t[k] = v; return true; }
  });
  const renderer = IA.render.units25d;
  assert.ok(renderer && typeof renderer.drawToken === 'function');
  for (const type of ['inf', 'arty', 'armor', 'motorized']) {
    for (const action of ['idle', 'defend', 'march', 'attack', 'combat']) {
      renderer.drawToken(ctx, { x: 10, y: 20, type, action, org: 0.8, color: '#5bdbea', phase: 0.3, k: 1, quietLabel: true }, 1.25, action === 'attack');
    }
  }
  assert.ok(Object.keys(renderer.ACTION_LABEL).length >= 5);
  assert.equal(/https?:\/\//i.test(read('src/render/units25d.js')), false);
}

// 4) Save migration v1 -> v2 strips plans, keeps manual orders, adds guide/hydro defaults
{
  const S = clone(S0);
  const me = S.countries[0];
  const cap = S.provinces.find(p => p.id === me.capital);
  // valid manual move on one division
  let manualDiv = null, target = null, path = null;
  for (const d of me.divisions) {
    for (const p of S.provinces) {
      if (p.controller !== S.playerId || p.id === d.provinceId) continue;
      const cand = IA.sim.operations.findPath(S, S.playerId, d.provinceId, p.id);
      if (cand && cand.length) { manualDiv = d; target = p; path = cand; break; }
    }
    if (manualDiv) break;
  }
  assert.ok(manualDiv && target);
  assert.equal(commands.dispatch(S, { type: 'division.move', countryId: S.playerId, divisionId: manualDiv.id, targetProvinceId: target.id }).ok, true);
  // legacy plan state on another army/division
  me.armies[0].front = { enemyCountryId: 'x', provinceIds: [] };
  me.armies[0].plan = { status: 'executing', targetProvinceIds: [], readiness: 50 };
  const planDiv = me.divisions.find(d => d.id !== manualDiv.id);
  planDiv.order = { type: 'move', path: [target.id], targetProvinceId: target.id, progress: 2, source: 'plan' };
  // simulate a payload written by v1 (schema 1, no guide)
  S.schemaVersion = 1;
  delete S.guide;
  const raw = saveApi.buildPayload(S, active);
  raw.schema = 1;
  delete raw.sim.guide;
  const parsed = saveApi.parse(JSON.stringify(raw));
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  assert.ok(parsed.migrations.includes('v1->v2'));
  assert.equal(parsed.payload.schema, 2);
  const ps = parsed.payload.sim;
  assert.equal(ps.schemaVersion, 2);
  assert.ok(ps.guide && Array.isArray(ps.guide.done));
  assert.ok(Array.isArray(ps.hydro.rivers));
  for (const c of ps.countries) {
    for (const a of c.armies) { assert.equal('front' in a, false); assert.equal('plan' in a, false); }
  }
  const migratedManual = ps.countries[0].divisions.find(d => d.id === manualDiv.id);
  assert.ok(migratedManual.order && migratedManual.order.source === 'manual', 'manual order preserved');
  const migratedPlan = ps.countries[0].divisions.find(d => d.id === planDiv.id);
  assert.equal(migratedPlan.order, null, 'legacy plan order removed');
  assert.equal(stateApi.validate(ps).ok, true, 'migrated v1 state valid');
  assert.equal(parsed.payload.activeWorld.meta.id, active.meta.id, 'world not regenerated');
}

console.log('PASS: B12 experience layer (9 terrains + hydro rules, advisor read-only & executable, guide steps, 2.5D model draw paths, v1->v2 plan migration)');
