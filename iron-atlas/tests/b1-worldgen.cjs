// B1 automated audit: deterministic configurable world generation, 4 sizes x 3 landforms x min/max factions,
// huge multi-continent constraints, selection -> active opening world, invalid configs, offline/no-storage checks.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('index.html');

// 1. Load pure data/generator modules in a DOM-free VM (same order as index.html, before render/ui).
const files = [
  'src/core/namespace.js', 'data/presets.js', 'data/names.js', 'data/world-fixture.js', 'src/sim/worldgen.js', 'src/sim/terrain.js',
  'src/render/camera.js', 'src/render/picking.js'
];
const context = { window: {} };
vm.createContext(context);
for (const rel of files) vm.runInContext(read(rel), context, { filename: rel });
const IA = context.window.IronAtlas;
const wg = IA.sim.worldgen;
const presets = IA.data.presets;
const names = IA.data.names;
const samplePanels = IA.data.fixture.panels;
assert.ok(wg && typeof wg.generate === 'function' && typeof wg.composeActiveWorld === 'function', 'worldgen exports');
assert.ok(names && names.factions.length >= 36 && names.colors.length === 24, 'original name/color pools');

function reachable(start, allowedIds, adjacency) {
  const allowed = allowedIds instanceof Set ? allowedIds : new Set(allowedIds);
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length) {
    const cur = stack.pop();
    for (const nb of adjacency[cur] || []) {
      if (allowed.has(nb) && !seen.has(nb)) { seen.add(nb); stack.push(nb); }
    }
  }
  return seen;
}
function components(provinces, adjacency) {
  const left = new Set(provinces.map(p => p.id));
  const out = [];
  while (left.size) {
    const start = left.values().next().value;
    const comp = reachable(start, left, adjacency);
    out.push([...comp]);
    for (const id of comp) left.delete(id);
  }
  return out;
}

// 2. Configuration validation: legal and illegal shapes.
const validCfg = { size: 'standard', factions: 8, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed: 'HL-0714' };
const okCfg = wg.validateConfig(validCfg);
assert.equal(okCfg.ok, true, 'valid config accepted'); assert.equal(okCfg.errors.length, 0);
assert.equal(okCfg.config.seed, 'HL-0714');
assert.equal(wg.validateConfig({ ...validCfg, seed: '  HL-0714  ' }).config.seed, 'HL-0714', 'seed trimmed');
const invalidConfigs = [
  [null, 'config'],
  [{ ...validCfg, seed: '   ' }, 'seed.length'],
  [{ ...validCfg, seed: 'x'.repeat(presets.seed.maxLength + 1) }, 'seed.length'],
  [{ ...validCfg, seed: 'bad\nseed' }, 'seed.chars'],
  [{ ...validCfg, factions: 5 }, 'factions.range'],
  [{ ...validCfg, size: 'huge', factions: 10 }, 'factions.range'],
  [{ ...validCfg, factions: 8.5 }, 'factions'],
  [{ ...validCfg, factions: '8' }, 'factions'],
  [{ ...validCfg, size: 'nope' }, 'size'],
  [{ ...validCfg, landform: 'nope' }, 'landform'],
  [{ ...validCfg, resource: 'nope' }, 'resource'],
  [{ ...validCfg, difficulty: 'nope' }, 'difficulty']
];
for (const [raw, expected] of invalidConfigs) {
  const v = wg.validateConfig(raw);
  assert.equal(v.ok, false, 'reject ' + expected);
  assert.ok(v.errors.includes(expected), `expected error ${expected}, got ${v.errors.join(',')}`);
  assert.equal(v.config, null);
}
assert.throws(() => wg.generate({ ...validCfg, seed: '' }), err => err && err.code === 'invalid_config', 'generate rejects invalid config');

// 3. randomSeed: format + uniqueness (best effort, 24 chars alphabet without I/O/0/1).
const seeds = Array.from({ length: 24 }, () => wg.randomSeed());
for (const s of seeds) assert.match(s, /^HL-[A-HJ-NP-Z2-9]{6}$/, 'randomSeed format');
assert.equal(new Set(seeds).size, seeds.length, 'randomSeed not repeating in sample');

// 4. Full matrix: 4 sizes x 3 landforms x (min/max factions) = 24 worlds.
const base = { resource: 'standard', difficulty: 'balanced', seed: 'HL-0714' };
let cases = 0, worstMs = 0, totalMs = 0;
for (const size of presets.sizes) {
  for (const land of presets.landforms) {
    for (const F of [size.minFactions, size.maxFactions]) {
      const cfg = { ...base, size: size.id, landform: land.id, factions: F };
      const t0 = Date.now();
      const p = wg.generate(cfg);
      const dt = Date.now() - t0;
      totalMs += dt; worstMs = Math.max(worstMs, dt); cases++;
      const tag = `${size.id}/${land.id}/${F}`;

      // basic metadata and target province count (all four presets currently hit exact target)
      assert.equal(p.meta.source, 'generated', tag);
      assert.equal(p.meta.provinceCount, size.provinces, tag + ' province count');
      assert.equal(p.provinces.length, size.provinces, tag);
      assert.equal(p.factions.length, F, tag);
      assert.equal(JSON.stringify(p.meta.config), JSON.stringify({ size: size.id, factions: F, landform: land.id, resource: base.resource, difficulty: base.difficulty, seed: base.seed }), tag + ' config recorded');
      assert.equal(Object.keys(p.adjacency).length, size.provinces, tag + ' adjacency keys');

      const v = wg.validateWorld(p);
      assert.equal(v.ok, true, `${tag} validateWorld: ${v.errors.join(',')}`);
      const check = wg.validateConfig(cfg);
      assert.equal(check.ok, true, tag + ' generated from valid config');

      // unique province ids/names, unique faction ids/names/colors
      assert.equal(new Set(p.provinces.map(x => x.id)).size, size.provinces, tag + ' unique province ids');
      assert.equal(new Set(p.provinces.map(x => x.name)).size, size.provinces, tag + ' unique province names');
      assert.equal(new Set(p.factions.map(f => f.id)).size, F, tag + ' unique faction ids');
      assert.equal(new Set(p.factions.map(f => f.name)).size, F, tag + ' unique faction names');
      assert.equal(new Set(p.factions.map(f => f.color)).size, F, tag + ' unique faction colors');

      const byId = new Map(p.provinces.map(x => [x.id, x]));
      for (let fi = 0; fi < F; fi++) {
        const f = p.factions[fi];
        assert.equal(f.role, 'candidate', tag + ' preview role');
        assert.ok(/^#[0-9a-f]{6}$/i.test(f.color) && /^#[0-9a-f]{6}$/i.test(f.glow), tag + ' palette');
        const owned = p.provinces.filter(x => x.owner === fi);
        assert.ok(owned.length >= 2, tag + ' faction >= 2 provinces');
        assert.equal(f.provinceCount, owned.length, tag + ' faction provinceCount');
        const cap = byId.get(f.capital);
        assert.ok(cap && cap.owner === fi && cap.capital === true, tag + ' faction capital');
        // each faction's provinces connected through its own territory
        const reachOwn = reachable(owned[0].id, new Set(owned.map(x => x.id)), p.adjacency);
        assert.equal(reachOwn.size, owned.length, tag + ' faction territory connected: ' + fi);
        assert.ok(reachOwn.has(cap.id), tag + ' capital inside connected territory');
        assert.ok(f.support && f.support.stability >= 1 && f.support.warSupport >= 1, tag + ' support fields');
        assert.ok(f.resources && ['steel', 'fuel', 'rubber', 'rare'].every(k => Number.isFinite(f.resources[k])), tag + ' resource fields');
        assert.ok(Number.isFinite(f.pp), tag + ' pp field');
        const armies = p.armiesAll.filter(a => a.factionId === f.id);
        assert.equal(armies.length, 2, tag + ' two initial army groups per faction');
        for (const army of armies) {
          assert.ok(byId.has(army.hq) && byId.get(army.hq).owner === fi, tag + ' army hq owned');
        }
        assert.ok(p.countersAll.some(c => c.faction === fi && c.province === f.capital), tag + ' capital counter');
      }
      // adjacency symmetric, no self loops, references valid
      for (const [a, list] of Object.entries(p.adjacency)) {
        assert.ok(byId.has(a), tag + ' adjacency source');
        for (const b of list) {
          assert.ok(byId.has(b) && a !== b, tag + ' adjacency target');
          assert.ok(p.adjacency[b].includes(a), tag + ' adjacency symmetry');
        }
      }
      // resources per preset: lean/standard/rich should affect total starting stock or resource variety
      assert.ok(p.coast.length > 0, tag + ' coastline edges');

      if (size.id === 'huge') {
        const k = p.meta.continentCount;
        assert.ok(k >= 3 && k <= 5, tag + ' huge continent count 3-5: ' + k);
        const sizes = p.meta.continentSizes;
        assert.equal(sizes.length, k, tag + ' continentSizes length');
        assert.equal(sizes.reduce((a, b) => a + b, 0), size.provinces, tag + ' continent sizes sum');
        assert.ok(sizes.every(n => n >= 2), tag + ' continent size positive');
        assert.ok(Math.max(...sizes) > Math.min(...sizes), tag + ' continents differ in size');
        const comps = components(p.provinces, p.adjacency);
        assert.equal(comps.length, k, tag + ' land components equal declared continents');
        const factionCont = new Map();
        comps.forEach((comp, ci) => {
          const ownersHere = new Set(comp.map(id => byId.get(id).owner));
          assert.ok(ownersHere.size >= 2, tag + ' each continent at least 2 factions');
          for (const fi of ownersHere) {
            assert.ok(!factionCont.has(fi), tag + ' faction does not span continents: ' + fi);
            factionCont.set(fi, ci);
            const ownedHere = comp.filter(id => byId.get(id).owner === fi);
            assert.equal(reachable(ownedHere[0], new Set(ownedHere), p.adjacency).size, ownedHere.length, tag + ' faction connected within continent');
          }
        });
        assert.equal(factionCont.size, F, tag + ' every faction assigned to a continent');
        // expected number of continents by landform for huge worlds
        const expectedK = { continent: 3, coast: 4, islands: 5 }[land.id];
        assert.equal(k, expectedK, tag + ' huge landform continent plan');
      } else {
        const comps = components(p.provinces, p.adjacency);
        assert.equal(comps.length, 1, tag + ' single connected landmass');
        assert.equal(comps[0].length, size.provinces, tag + ' all provinces reachable');
      }

      // selection -> active opening world (choose last faction so player index remap is non-trivial when F > 1)
      const chosen = p.factions[F - 1];
      const active = wg.composeActiveWorld(p, chosen.id, samplePanels);
      const av = wg.validateWorld(active);
      assert.equal(av.ok, true, `${tag} validateWorld(active): ${av.errors.join(',')}`);
      assert.equal(active.meta.source, 'generated', tag + ' active meta');
      assert.equal(active.meta.config.seed, base.seed, tag + ' active keeps seed');
      assert.equal(active.meta.config.size, size.id, tag + ' active keeps size');
      assert.equal(active.factions.length, F, tag + ' active faction count');
      assert.equal(active.factions[0].id, chosen.id, tag + ' chosen faction is player index 0');
      assert.equal(active.factions[0].role, 'player', tag + ' player role');
      assert.equal(active.factions[0].color, names.colors[0], tag + ' player color is paper cream');
      for (let i = 1; i < F; i++) assert.equal(active.factions[i].role, 'ai', tag + ' other factions AI');
      assert.equal(new Set(active.factions.map(f => f.color)).size, F, tag + ' active colors unique');
      assert.equal(new Set(active.factions.map(f => f.name)).size, F, tag + ' active names unique');
      const activeById = new Map(active.provinces.map(x => [x.id, x]));
      const playerProvinces = active.provinces.filter(x => x.owner === 0);
      const expectedPlayer = p.provinces.filter(x => x.owner === F - 1);
      assert.equal(playerProvinces.length, expectedPlayer.length, tag + ' player owns same province count as chosen preview faction');
      assert.equal(active.factions[0].provinceCount, playerProvinces.length, tag + ' player province count');
      // player army ids normalized to army-1 / army-2 and belong to player
      assert.equal(active.armies.length, 2, tag + ' player starts with 2 armies');
      active.armies.forEach((a, i) => {
        assert.equal(a.id, 'army-' + (i + 1), tag + ' normalized army id');
        assert.equal(a.faction, 0, tag + ' player army faction');
        assert.ok(activeById.has(a.hq) && activeById.get(a.hq).owner === 0, tag + ' player army hq owned');
      });
      // all counters reference legal owners/counts; player counters point at normalized armies
      for (const c of active.counters) {
        const cp = activeById.get(c.province);
        assert.ok(cp && cp.owner === c.faction, tag + ' counter owner');
        if (c.faction === 0) assert.ok(active.armies.some(a => a.id === c.army), tag + ' player counter army ref');
        assert.ok(Number.isInteger(c.count) && c.count >= 1 && c.org > 0 && c.org <= 1, tag + ' counter value');
      }
      for (let fi = 0; fi < F; fi++) assert.ok(active.counters.some(c => c.faction === fi), tag + ' faction has a counter');
      // initial supply tree: routes owner-homogeneous and belong to player; hubs capital + owned hubs
      assert.ok(active.supply.hubs.length >= 1, tag + ' supply hub exists');
      for (const h of active.supply.hubs) assert.equal(activeById.get(h).owner, 0, tag + ' hub owned by player');
      assert.ok(active.supply.routes.length >= 1, tag + ' initial supply routes exist');
      for (const [a, b] of active.supply.routes) {
        const pa = activeById.get(a), pb = activeById.get(b);
        assert.ok(pa && pb && pa.owner === 0 && pb.owner === 0, tag + ' supply route stays in player territory');
      }
      assert.equal(active.supply.shortage.length, 0, tag + ' B1 no simulated shortage yet');
      // label points cover all factions and stay inside the world
      assert.equal(active.mapDecor.labelPoints.length, F, tag + ' faction labels');
      for (const lp of active.mapDecor.labelPoints) {
        assert.ok(lp.x >= 0 && lp.x <= active.meta.world.w && lp.y >= 0 && lp.y <= active.meta.world.h, tag + ' label within bounds');
      }
      // sample panels carried over as placeholders with generated alerts
      assert.equal(active.panels.alerts.length, 2, tag + ' generated alerts');
      for (const alert of active.panels.alerts) assert.ok(activeById.has(alert.province), tag + ' alert province exists');
      assert.equal(active.panels.research.length, samplePanels.research.length, tag + ' research sample placeholder');
      // picking on frozen active provinces must work (no _box write-back to frozen object)
      assert.equal(Object.isFrozen(active.provinces[0]), true, tag + ' active provinces are frozen');
      const pickId = IA.render.pickProvince(active, active.provinces[0].cx, active.provinces[0].cy);
      assert.ok(pickId && activeById.has(pickId), tag + ' pickProvince works on frozen active world');
      assert.equal(IA.render.pickProvince(active, -50, -50), null, tag + ' pickProvince outside world returns null');
      // preview world remains candidate-only and reusable
      assert.ok(p.factions.every(f => f.role === 'candidate'), tag + ' preview factions untouched');
      assert.equal(p.armies.length, 0, tag + ' preview carries no player armies');
    }
  }
}

// 5. Determinism: same config + seed reproduces the exact same world; different seed / landform changes it.
const cfgA = { size: 'standard', factions: 8, landform: 'coast', resource: 'lean', difficulty: 'hardened', seed: 'HL-TEST-01' };
const w1 = wg.generate(cfgA), w2 = wg.generate(cfgA);
assert.equal(JSON.stringify(w1), JSON.stringify(w2), 'same config + seed => identical preview world');
const wSeed = wg.generate({ ...cfgA, seed: 'HL-TEST-02' });
assert.notEqual(JSON.stringify(w1), JSON.stringify(wSeed), 'different seed => different world');
const wLand = wg.generate({ ...cfgA, landform: 'islands' });
assert.notEqual(JSON.stringify(w1.provinces), JSON.stringify(wLand.provinces), 'different landform => different provinces');
const a1 = wg.composeActiveWorld(w1, w1.factions[2].id, samplePanels);
const a2 = wg.composeActiveWorld(w2, w2.factions[2].id, samplePanels);
assert.equal(JSON.stringify(a1), JSON.stringify(a2), 'same selection => identical active world');
// resource abundance and difficulty are recorded and affect generated world data
const wLean = wg.generate({ ...cfgA, resource: 'lean', seed: 'HL-RES' });
const wRich = wg.generate({ ...cfgA, resource: 'rich', seed: 'HL-RES' });
assert.notEqual(JSON.stringify(wLean.provinces.map(x => x.resource)), JSON.stringify(wRich.provinces.map(x => x.resource)), 'resource preset changes province resources');
const wHard = wg.generate({ ...cfgA, difficulty: 'hardened', seed: 'HL-DIFF' });
const wCadet = wg.generate({ ...cfgA, difficulty: 'cadet', seed: 'HL-DIFF' });
assert.equal(wHard.meta.config.difficulty, 'hardened', 'difficulty recorded (hardened)');
assert.equal(wCadet.meta.config.difficulty, 'cadet', 'difficulty recorded (cadet)');
// B1 only records difficulty for later AI/rules stages; same seed maps to the same physical world.
assert.equal(JSON.stringify(wHard.provinces), JSON.stringify(wCadet.provinces), 'difficulty does not alter B1 physical terrain');
// composing a different player yields a different active player side
const aOther = wg.composeActiveWorld(w1, w1.factions[0].id, samplePanels);
assert.notEqual(aOther.factions[0].id, a1.factions[0].id, 'different faction selection gives different player');
assert.equal(aOther.factions[0].role, 'player');
assert.throws(() => wg.composeActiveWorld(w1, 'missing-faction', samplePanels), err => err && err.code === 'faction', 'unknown faction rejected');

// 6. Performance guard: each generated world (up to 600 provinces / 5 continents) must stay well under the 4s budget.
assert.ok(worstMs < 4000, `worst generation ${worstMs}ms should stay under 4000ms`);

// 7. B1 static wiring and self-contained/offline invariants.
for (const id of ['worldPreview', 'wpSummary', 'wpStats', 'wpFactionCount', 'wpFactionList', 'wpHint', 'wpBack', 'wpRegen', 'wpStart', 'startContinue']) {
  assert.ok(html.includes(`id="${id}"`), 'index.html missing #' + id);
}
assert.match(html, /id="startContinue"[^>]*\bhidden\b/, 'continue-campaign entry stays hidden until B10');
assert.match(html, /id="worldPreview"[^>]*\bhidden\b/, 'world preview starts hidden');
assert.ok(html.includes('assets/preview.css'), 'preview stylesheet linked');
const assetFiles = ['assets/preview.css', 'data/names.js', 'src/sim/worldgen.js', 'src/ui/shell.js', ...files];
for (const rel of assetFiles) {
  const src = read(rel);
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(src), 'external URL in ' + rel);
  assert.ok(!/iron-atlas-lab/i.test(src), 'lab reference leaked into production: ' + rel);
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'storage access in B1 asset ' + rel);
}
assert.ok(!/iron-atlas-lab/i.test(html), 'lab reference in index.html');

console.log(`PASS: B1 worldgen matrix ${cases} worlds (4 sizes x 3 landforms x min/max factions), total ${totalMs}ms / worst ${worstMs}ms; determinism, huge 3-5 continents, composeActiveWorld selection, invalid configs, offline/no-storage checks`);
