// Stage A automated audit: scripts/order, frozen presets, 16-province fixture, camera/picking, assets.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const html = read('index.html');

// 1. Script order parsed from index.html is the single source of truth.
const scripts = [...html.matchAll(/<script\s+defer\s+src="([^"]+)"><\/script>/g)].map(m => m[1]);
assert.deepEqual(scripts, [
  'src/core/namespace.js', 'data/presets.js', 'data/names.js', 'data/rules.js', 'data/world-fixture.js',
  'src/core/rng.js', 'src/sim/worldgen.js', 'src/sim/terrain.js', 'src/sim/politics.js', 'src/sim/resources.js', 'src/sim/research.js',
  'src/sim/construction.js', 'src/sim/production.js', 'src/sim/recruitment.js', 'src/sim/operations.js', 'src/sim/combat.js', 'src/sim/supply.js', 'src/sim/events.js', 'src/sim/ai.js', 'src/sim/victory.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/sim/advisor.js', 'src/core/save.js',
  'src/render/camera.js', 'src/render/picking.js', 'src/render/basemap.js', 'src/render/ocean.js', 'src/render/units25d.js', 'src/render/map2d.js', 'src/ui/shell.js'
], 'script order in index.html');
for (const rel of scripts) assert.ok(fs.existsSync(path.join(root, rel)), 'missing script ' + rel);

// 2. Stylesheets in index.html all exist.
for (const m of html.matchAll(/<link\s+rel="stylesheet"\s+href="([^"]+)"/g)) {
  assert.ok(fs.existsSync(path.join(root, m[1])), 'missing stylesheet ' + m[1]);
}

// 3. Load classic scripts in a DOM-free VM (same order as browser).
const context = { window: {} };
vm.createContext(context);
for (const rel of scripts) vm.runInContext(read(rel), context, { filename: rel });
const IA = context.window.IronAtlas;
assert.ok(IA && IA.data && IA.render && IA.ui, 'IronAtlas namespace missing');
assert.equal(IA.ui.shell.version, 'b10');

// 4. World setup presets: large reuses former huge; huge is a multi-continent super-large world.
const presets = IA.data.presets;
assert.deepEqual(Array.from(presets.sizes, s => s.id), ['small', 'standard', 'large', 'huge']);
const expected = { small: [72, 4, 6], standard: [144, 6, 10], large: [360, 10, 16], huge: [600, 16, 24] };
for (const s of presets.sizes) {
  const [p, mn, mx] = expected[s.id];
  assert.equal(s.provinces, p, s.id + ' provinces');
  assert.equal(s.minFactions, mn, s.id + ' min factions');
  assert.equal(s.maxFactions, mx, s.id + ' max factions');
}
assert.ok(/原巨型规模/.test(presets.sizes.find(s => s.id === 'large').note));
assert.equal(presets.sizes.find(s => s.id === 'huge').multiContinent, true);
assert.ok(/多大陆重洋/.test(presets.sizes.find(s => s.id === 'huge').note));
assert.deepEqual(Array.from(presets.landforms, l => l.id), ['continent', 'coast', 'islands']);
assert.deepEqual(Array.from(presets.resources, r => r.id), ['lean', 'standard', 'rich']);
assert.deepEqual(Array.from(presets.difficulties, d => d.id), ['cadet', 'balanced', 'hardened']);
assert.equal(presets.seed.maxLength, 24);

// 5. Stage A fixture: 16 valid provinces, 3 factions, symmetric adjacency, legal references.
const fx = IA.data.fixture;
assert.equal(fx.meta.id, 'stage-a-fixture');
assert.equal(fx.provinces.length, 16);
assert.equal(fx.factions.length, 3);
assert.deepEqual(Array.from(fx.factions, f => f.role), ['player', 'enemy', 'neutral']);
const ids = new Set(fx.provinces.map(p => p.id));
assert.equal(ids.size, 16);
const byId = new Map(fx.provinces.map(p => [p.id, p]));
const terrains = new Set(['plains', 'forest', 'hills', 'mountain']);
const kinds = new Set(['inf', 'armor', 'arty']);
for (const p of fx.provinces) {
  assert.ok(p.poly.length >= 3, p.id + ' polygon');
  for (const [x, y] of p.poly) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= fx.meta.world.w && y >= 0 && y <= fx.meta.world.h, p.id + ' bounds');
  }
  assert.ok(terrains.has(p.terrain), p.id + ' terrain');
  assert.ok(Number.isInteger(p.owner) && p.owner >= 0 && p.owner < 3);
  assert.equal(p.controller, p.owner);
  assert.ok(p.vp >= 1 && p.vp <= 5);
  assert.equal(typeof p.hub, 'boolean');
  assert.equal(typeof p.shortage, 'boolean');
}
assert.deepEqual(fx.provinces.reduce((acc, p) => { acc[p.owner] = (acc[p.owner] || 0) + 1; return acc; }, {}), { 0: 6, 1: 7, 2: 3 });
// adjacency symmetric, no self loops
for (const [a, list] of Object.entries(fx.adjacency)) {
  assert.ok(ids.has(a), 'adjacency source ' + a);
  for (const b of list) {
    assert.ok(ids.has(b) && a !== b, `adjacency ${a}->${b}`);
    assert.ok(fx.adjacency[b].includes(a), `adjacency symmetry ${a}<->${b}`);
  }
}
// capitals belong to their faction
for (let i = 0; i < fx.factions.length; i++) {
  const f = fx.factions[i], cap = byId.get(f.capital);
  assert.ok(cap && cap.owner === i && cap.capital, f.id + ' capital');
  assert.ok(/^#[0-9a-f]{6}$/i.test(f.color) && /^#[0-9a-f]{6}$/i.test(f.glow), f.id + ' palette');
}
// fronts: non-empty, owner sides differ, coordinates finite
assert.ok(fx.front.length >= 8);
for (const e of fx.front) {
  assert.notEqual(e.a, e.b);
  assert.ok([...e.p, ...e.q].every(Number.isFinite));
}
// counters: legal faction/army/province and owner match
for (const c of fx.counters) {
  assert.ok(ids.has(c.province) && kinds.has(c.kind), c.id);
  assert.ok([0, 1, 2].includes(c.faction));
  assert.equal(byId.get(c.province).owner, c.faction, c.id + ' province owner');
  assert.ok(c.count >= 1 && c.org > 0 && c.org <= 1);
  if (c.faction === 0) assert.ok(fx.armies.some(a => a.id === c.army), c.id + ' player army');
}
// player armies and plans
assert.equal(fx.armies.length, 2);
for (const a of fx.armies) {
  assert.equal(a.faction, 0);
  assert.ok(ids.has(a.hq) && byId.get(a.hq).owner === 0);
  assert.ok(a.readiness > 0 && a.readiness < 100);
}
// supply network
for (const h of fx.supply.hubs) assert.ok(ids.has(h) && byId.get(h).hub);
for (const s of fx.supply.shortage) assert.ok(ids.has(s) && byId.get(s).shortage);
for (const [a, b] of fx.supply.routes) {
  assert.ok(ids.has(a) && ids.has(b) && a !== b);
  assert.equal(byId.get(a).owner, byId.get(b).owner, 'supply route crosses control: ' + a + '-' + b);
}
// map decorations within bounds
const { arrow, battle, labelPoints } = fx.mapDecor;
for (const pt of [arrow.start, arrow.ctrl, arrow.end]) assert.ok(pt[0] >= 0 && pt[0] <= 1600 && pt[1] >= 0 && pt[1] <= 900);
assert.ok(battle.x > 0 && battle.x < 1600 && battle.y > 0 && battle.y < 900);
assert.equal(labelPoints.length, 3);
assert.ok(fx.panels.research.length >= 2 && fx.panels.queue.length >= 2 && fx.panels.lines.length >= 4);
assert.ok(fx.panels.alerts.length >= 2 && fx.panels.training.length >= 1);

// 6. Camera math and province picking (pure functions, no DOM).
const Camera = IA.render.Camera;
const cam = new Camera(fx.meta.world);
cam.setSafe({ x: 80, y: 70, w: 978, h: 622 }, true);
assert.ok(Math.abs(cam.toScreen(800, 450).x - (80 + 978 / 2)) < 1e-6, 'world centre maps to safe centre');
assert.ok(Math.abs(cam.toScreen(800, 450).y - (70 + 622 / 2)) < 1e-6);
const before = cam.toWorld(400, 300);
cam.zoomAt(400, 300, 1.5);
const after = cam.toWorld(400, 300);
assert.ok(Math.abs(before.x - after.x) < 1e-6 && Math.abs(before.y - after.y) < 1e-6, 'zoom keeps cursor world point');
const px = cam.toWorld(400, 300);
assert.ok(Math.abs(cam.toScreen(px.x, px.y).x - 400) < 1e-6);
cam.panBy(30, -20);
cam.reset();
assert.ok(Math.abs(cam.x - 800) < 1e-6 && Math.abs(cam.y - 450) < 1e-6 && cam.scale === cam.fitScale);
for (const p of fx.provinces) {
  const hit = IA.render.pickProvince(fx, p.cx, p.cy);
  assert.ok(hit === p.id || byId.get(hit).poly && byId.get(hit).owner === p.owner, 'pick returns a province near centroid');
}
assert.equal(IA.render.pickProvince(fx, 10, 10), null, 'outside land returns null');
assert.equal(typeof IA.render.basemap.paintBase, 'function');
assert.equal(typeof IA.render.createMap, 'function');

// 7. Self-contained assets: no external URLs in loaded resources, no storage access in scripts, no lab references.
for (const rel of [...scripts, ...[...html.matchAll(/<link\s+rel="stylesheet"\s+href="([^"]+)"/g)].map(m => m[1])]) {
  const src = read(rel);
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(src), 'external URL in ' + rel);
  assert.ok(!/iron-atlas-lab/i.test(src), 'lab reference leaked into production: ' + rel);
  if (rel !== 'src/core/save.js') assert.ok(!/localStorage|sessionStorage|indexedDB/.test(src), 'storage access in Stage A script ' + rel);
}
assert.ok(!/iron-atlas-lab/i.test(html), 'lab reference in production index.html');
console.log('PASS: script/CSS/assets, updated world presets (large 360/10-16; huge 600/16-24 multi-continent), 16-province fixture, camera/picking, B10 offline/storage-boundary/no-lab-leak checks');
