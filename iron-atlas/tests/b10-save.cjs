// B10 automated audit: save payload build/serialize/parse, v0->v1 migration, invalid/oversize/
// corrupt rejection, 3-slot rotating autosave & manual export/import, storage failure visibility,
// preferences persistence, no world regeneration, state validation, static wiring/offline checks.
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
  'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/core/save.js'
];
const context = { window: {} };
vm.createContext(context);
for (const rel of files) vm.runInContext(read(rel), context, { filename: rel });
const IA = context.window.IronAtlas;
const rules = IA.data.rules;
const wg = IA.sim.worldgen;
const stateApi = IA.sim.state;
const tickApi = IA.sim.tick;
const commands = IA.sim.commands;
const saveApi = IA.core.save;
const SAVE = rules.save;

const clone = S => stateApi.clone(S);
const plain = v => JSON.parse(JSON.stringify(v));
function fakeStorage(opts) {
  opts = opts || {};
  const map = new Map();
  return {
    map: map,
    getItem(k) { if (opts.failRead) throw new Error('read denied'); return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { if (opts.failWrite) throw new Error('quota exceeded'); map.set(k, String(v)); },
    removeItem(k) { if (opts.failRemove) throw new Error('remove denied'); map.delete(k); }
  };
}

// ── 1. Data table & API ────────────────────────────────────────
assert.ok(Object.isFrozen(SAVE));
assert.equal(SAVE.schemaVersion, 2);
assert.equal(SAVE.slots, 3);
assert.equal(SAVE.autoSaveIntervalDays, 3);
assert.equal(SAVE.keyPrefix, 'iron-atlas:');
assert.equal(SAVE.slotKeyPrefix, 'iron-atlas:save:');
assert.equal(SAVE.prefsKey, 'iron-atlas:prefs');
assert.equal(SAVE.metaKey, 'iron-atlas:save:meta');
for (const k of ['buildPayload', 'serialize', 'migrate', 'validatePayload', 'parse', 'summarize', 'writeSlot', 'autosave', 'readSlot', 'deleteSlot', 'list', 'latest', 'loadLatest', 'clearAll', 'exportText', 'importText', 'loadPrefs', 'savePrefs']) {
  assert.equal(typeof saveApi[k], 'function', 'save API ' + k);
}

// ── 2. Preview / initial state ─────────────────────────────────
let preview = null;
for (const seed of ['HL-B10-TEST', 'HL-B9-TEST', 'HL-B8-TEST', 'HL-B7-TEST']) {
  const p = wg.generate({ size: 'standard', factions: 10, landform: 'continent', resource: 'standard', difficulty: 'balanced', seed });
  if (p.factions.some(f => f.ideologyId === 'parliament')) { preview = p; break; }
}
assert.ok(preview, 'preview world');
const parl = preview.factions.find(f => f.ideologyId === 'parliament');
const active = wg.composeActiveWorld(preview, parl.id, IA.data.fixture.panels);
const S0 = stateApi.create(active);
const pid = S0.playerId;
assert.equal(stateApi.validate(S0).ok, true);

// ── 3. Payload round trip (no world regeneration, paused on load) ──
{
  const text = saveApi.exportText(S0, active);
  assert.equal(typeof text, 'string');
  const parsed = saveApi.parse(text);
  assert.equal(parsed.ok, true, JSON.stringify(parsed));
  assert.equal(parsed.payload.schema, 2);
  assert.equal(parsed.payload.worldConfig.seed, active.meta.config.seed);
  assert.equal(parsed.payload.meta.seed, active.meta.config.seed);
  assert.equal(parsed.payload.activeWorld.meta.id, active.meta.id);
  assert.equal(parsed.payload.activeWorld.provinces.length, active.provinces.length);
  assert.equal(parsed.payload.activeWorld.factions.length, active.factions.length);
  assert.equal(JSON.stringify(parsed.activeWorld), JSON.stringify(active), 'activeWorld identical without regeneration');
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.sim)), JSON.parse(JSON.stringify(S0)), 'sim identical roundtrip');
  assert.equal(parsed.migrations.length, 0);
  assert.equal(stateApi.validate(parsed.sim).ok, true, 'parsed sim valid');
  assert.equal(parsed.payload.sim.speed, 0, 'loaded sim paused');
  // summary
  const sum = saveApi.summarize(parsed.payload);
  assert.equal(sum.day, 1); assert.equal(sum.countryName, S0.countries[0].name); assert.equal(sum.seed, active.meta.config.seed);
  // parsing does not mutate input S / active
  const before = JSON.stringify(S0);
  saveApi.parse(text);
  assert.equal(JSON.stringify(S0), before);
  // mid-game snapshot with events, flags, AI, supply, result stays exact
  const G = clone(S0);
  tickApi.tick(G, 270 - G.clock);
  const pending = IA.sim.events.pendingFor(G, pid);
  if (pending.length) commands.dispatch(G, { type: 'event.choose', countryId: pid, eventId: pending[0].eventId, optionId: pending[0].options[0].id });
  tickApi.tick(G, 24);
  G.speed = 3;
  const t2 = saveApi.serialize(G, active);
  const p2 = saveApi.parse(t2);
  assert.equal(p2.ok, true, JSON.stringify(p2));
  assert.equal(p2.sim.clock, G.clock);
  assert.equal(p2.sim.speed, 0, 'speed reset to paused on load');
  assert.equal(p2.sim.events.history.length, G.events.history.length);
  assert.equal(p2.sim.events.pending.length, G.events.pending.length);
  assert.equal(p2.sim.ai.actions.length, G.ai.actions.length);
  assert.ok(p2.sim.supply.clock !== null);
  assert.ok(p2.sim.countries[0].eventFlags.length >= 1);
  assert.equal(stateApi.validate(p2.sim).ok, true, 'mid-game loaded sim valid');
  // continuing from loaded state matches continuing from original (deterministic)
  const C1 = clone(G), C2 = clone(p2.sim);
  const ev1 = tickApi.tick(C1, 24), ev2 = tickApi.tick(C2, 24);
  assert.equal(JSON.stringify(ev1), JSON.stringify(ev2), 'continue after load deterministic');
  const norm = X => { const c = clone(X); c.speed = 0; return JSON.stringify(c); };
  assert.equal(norm(C1), norm(C2), 'continue after load state identical');
}

// ── 4. Migration v0 -> v1 & invalid/oversize/altered rejection ──
{
  // v0 legacy payload missing B8/B9 fields
  const raw = saveApi.buildPayload(S0, active);
  raw.schema = 0;
  delete raw.sim.supply; delete raw.sim.events; delete raw.sim.ai; delete raw.sim.result;
  for (const c of raw.sim.countries) { delete c.eventFlags; delete c.capitulated; delete c.atWar; }
  const mig = saveApi.migrate(raw);
  assert.equal(mig.ok, true, JSON.stringify(mig));
  assert.deepEqual(plain(mig.migrations), ['v0->v1', 'v1->v2']);
  assert.equal(mig.payload.schema, 2);
  assert.deepEqual(plain(mig.payload.sim.supply), { clock: null, provinces: {}, countries: {} });
  assert.deepEqual(plain(mig.payload.sim.events), { pending: [], history: [], triggered: [] });
  assert.deepEqual(plain(mig.payload.sim.ai), { lastDay: 0, actions: [] });
  assert.equal(mig.payload.sim.result, null);
  for (const c of mig.payload.sim.countries) { assert.ok(Array.isArray(c.eventFlags)); assert.equal(c.capitulated, false); assert.equal(c.atWar, false); }
  // after migrate through parse: supply snapshot remains valid but clock null; validation accepts
  const parsedMig = saveApi.parse(JSON.stringify(raw));
  assert.equal(parsedMig.ok, true, JSON.stringify(parsedMig));
  assert.deepEqual(plain(parsedMig.migrations), ['v0->v1', 'v1->v2']);
  assert.equal(stateApi.validate(parsedMig.sim).ok, true, 'migrated sim valid');
  // unsupported schema
  const newRaw = saveApi.buildPayload(S0, active); newRaw.schema = 99;
  const rUp = saveApi.parse(JSON.stringify(newRaw));
  assert.equal(rUp.ok, false); assert.ok(['save.unsupported_version', 'save.invalid'].includes(rUp.code), rUp.code);
  // corrupt JSON / empty / huge
  assert.equal(saveApi.parse('{bad json').code, 'save.json');
  assert.equal(saveApi.parse('').code, 'save.empty');
  assert.equal(saveApi.parse('   ').code, 'save.empty');
  assert.equal(saveApi.parse('x'.repeat(SAVE.maxPayloadBytes + 10)).code, 'save.too_large');
  assert.equal(saveApi.parse(JSON.stringify(null)).code, 'save.invalid');
  // altered state rejected (negative clock / missing provinces / invalid province controller)
  const bad1 = saveApi.buildPayload(S0, active); bad1.sim.clock = -5;
  const pBad1 = saveApi.parse(JSON.stringify(bad1));
  assert.equal(pBad1.ok, false); assert.equal(pBad1.code, 'save.invalid'); assert.ok(pBad1.errors.some(e => e.includes('sim.clock')));
  const bad2 = saveApi.buildPayload(S0, active); bad2.activeWorld.provinces = [];
  assert.equal(saveApi.validatePayload(bad2).ok, false, 'empty activeWorld provinces rejected');
  const bad3 = saveApi.buildPayload(S0, active); bad3.worldConfig.seed = bad3.worldConfig.seed + '-mismatch'; bad3.meta.seed = bad3.worldConfig.seed;
  const pBad3 = saveApi.parse(JSON.stringify(bad3));
  assert.equal(pBad3.ok, false); assert.ok(pBad3.errors.includes('worldConfig.seed'), JSON.stringify(pBad3.errors));
  const bad4 = saveApi.buildPayload(S0, active); bad4.schema = 1; delete bad4.activeWorld; delete bad4.sim;
  assert.equal(saveApi.validatePayload(bad4).ok, false);
  // failed import returns errors and does not throw; caller keeps current game untouched
}

// ── 5. 3-slot rotating autosave, list/latest/read/delete, storage failures ──
{
  const st = fakeStorage();
  const snaps = [];
  for (let i = 0; i < 4; i++) {
    const X = clone(S0);
    X.clock = S0.clock + i * 24;
    snaps.push(X);
  }
  const w1 = saveApi.autosave(st, snaps[0], active);
  assert.equal(w1.ok, true); assert.equal(w1.slot, 1); assert.ok(w1.bytes > 0);
  assert.equal(w1.summary.day, 1);
  const w2 = saveApi.autosave(st, snaps[1], active);
  assert.equal(w2.slot, 2);
  const w3 = saveApi.autosave(st, snaps[2], active);
  assert.equal(w3.slot, 3);
  const w4 = saveApi.autosave(st, snaps[3], active);
  assert.equal(w4.slot, 1, '4th autosave rotates to slot 1');
  assert.notEqual(JSON.parse(st.getItem('iron-atlas:save:1')).sim.clock, JSON.parse(st.getItem('iron-atlas:save:2')).sim.clock);
  assert.deepEqual(JSON.parse(st.getItem('iron-atlas:save:1')).sim, JSON.parse(JSON.stringify({ ...snaps[3], speed: 0 })));
  const list = saveApi.list(st);
  assert.equal(list.length, 3);
  assert.ok(list.every(s => s.exists && s.valid && s.summary));
  assert.deepEqual(plain(list.map(s => s.summary.day)), [4, 2, 3]); // slot1 overwritten by 4th snapshot (day4), slot2 day2, slot3 day3
  assert.equal(list[0].summary.day, 4);
  const latest = saveApi.latest(st);
  assert.equal(latest.slot, 1, 'latest follows meta lastSlot');
  const rd = saveApi.loadLatest(st);
  assert.equal(rd.ok, true); assert.equal(rd.slot, 1); assert.equal(rd.sim.clock, snaps[3].clock);
  assert.equal(stateApi.validate(rd.sim).ok, true);
  const rs = saveApi.readSlot(st, 2);
  assert.equal(rs.ok, true); assert.equal(rs.summary.day, 2);
  // manual export/import does not touch autosave keys
  const keysBefore = [...st.map.keys()].sort();
  const text = saveApi.exportText(snaps[1], active);
  const imp = saveApi.importText(text);
  assert.equal(imp.ok, true);
  assert.deepEqual([...st.map.keys()].sort(), keysBefore, 'manual export/import does not occupy autosave slots');
  // delete slot 2 => list shows empty; latest still slot1
  const del = saveApi.deleteSlot(st, 2);
  assert.equal(del.ok, true);
  const list2 = saveApi.list(st);
  assert.equal(list2[1].exists, false); assert.equal(list2[1].valid, false);
  assert.equal(saveApi.readSlot(st, 2).code, 'save.empty_slot');
  // invalid slot / corrupt slot
  assert.equal(saveApi.readSlot(st, 0).code, 'save.slot');
  assert.equal(saveApi.readSlot(st, 4).code, 'save.slot');
  st.setItem('iron-atlas:save:2', 'not-json');
  const list3 = saveApi.list(st);
  assert.equal(list3[1].exists, true); assert.equal(list3[1].valid, false); assert.ok(list3[1].error.length > 0);
  assert.equal(saveApi.readSlot(st, 2).ok, false);
  // clearAll
  assert.equal(saveApi.clearAll(st).ok, true);
  assert.ok(saveApi.list(st).every(s => !s.exists));
  assert.equal(saveApi.latest(st), null);
  assert.equal(saveApi.loadLatest(st).ok, false);
  // storage failures return visible error results
  const badSt = fakeStorage({ failWrite: true });
  const wf = saveApi.autosave(badSt, S0, active);
  assert.equal(wf.ok, false); assert.equal(wf.code, 'save.storage'); assert.ok(wf.reason.length > 0);
  const badRead = fakeStorage({ failRead: true });
  assert.equal(saveApi.readSlot(badRead, 1).ok, false);
  // no storage at all (null in Node) -> graceful failure
  assert.equal(saveApi.writeSlot(null, 1, S0, active).ok, false);
  assert.equal(saveApi.loadLatest(null).ok, false);
}

// ── 6. Preferences persistence ─────────────────────────────────
{
  const st = fakeStorage();
  assert.equal(saveApi.loadPrefs(st), null);
  const ok = saveApi.savePrefs(st, { reduced: true, compact: false, contrast: true, eventPause: false, ignored: 'x' });
  assert.equal(ok.ok, true);
  const loaded = saveApi.loadPrefs(st);
  assert.deepEqual(plain(loaded), { reduced: true, compact: false, contrast: true, eventPause: false });
  assert.deepEqual(JSON.parse(st.getItem('iron-atlas:prefs')), { reduced: true, compact: false, contrast: true, eventPause: false });
  const badSt = fakeStorage({ failWrite: true });
  assert.equal(saveApi.savePrefs(badSt, { reduced: true }).ok, false);
  assert.equal(saveApi.loadPrefs(null), null);
}

// ── 7. Static wiring / offline / storage-only-in-save ──────────
{
  const scripts = [...html.matchAll(/<script\s+defer\s+src="([^"]+)"><\/script>/g)].map(m => m[1]);
  const iCmd = scripts.indexOf('src/sim/commands.js');
  const iSave = scripts.indexOf('src/core/save.js');
  const iCam = scripts.indexOf('src/render/camera.js');
  assert.ok(iCmd > 0 && iSave > iCmd && iCam > iSave, 'save.js loaded after commands before camera');
  assert.ok(html.includes('src/core/save.js'), 'index loads save.js');
  const shellSrc = read('src/ui/shell.js');
  for (const token of ['renderSavePanel', 'applyLoadedSave', 'continueLatestCampaign', 'autoSaveNow', 'refreshContinueButton', 'saveApi.parse', 'saveApi.exportText', 'data-action="save-load"', 'save-import-text', 'importSaveFile', 'continue-campaign']) {
    assert.ok(shellSrc.includes(token), 'shell B10 token missing: ' + token);
  }
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(shellSrc), 'shell itself must not access storage directly');
  const saveSrc = read('src/core/save.js');
  assert.ok(/localStorage/.test(saveSrc), 'save module owns browser storage access');
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(saveSrc), 'no external URL in save.js');
  assert.ok(!/iron-atlas-lab/i.test(saveSrc), 'no lab reference in save.js');
  assert.ok(!/Math\.random\s*\(|Date\.now\s*\(|new Date\s*\(/.test(saveSrc), 'save.js avoids wallclock/random');
  assert.ok(!/(getItem|setItem|removeItem)\s*\(\s*['"`]hex-civilizations/.test(shellSrc + saveSrc), 'does not touch legacy keys');
  const css = read('assets/panels.css');
  for (const token of ['.save-row', '.save-textarea', '.save-import-label']) assert.ok(css.includes(token), 'panels.css B10 style missing: ' + token);
  for (const rel of ['src/core/save.js', 'src/sim/state.js', 'src/sim/tick.js', 'src/sim/commands.js', 'src/ui/shell.js', 'assets/panels.css', 'data/rules.js']) {
    const src = read(rel);
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(src), 'external URL in ' + rel);
    assert.ok(!/iron-atlas-lab/i.test(src), 'lab leaked into ' + rel);
  }
}

console.log('PASS: B10 save payload roundtrip without regeneration, v0->v1 migration, invalid/oversize/corrupt/mismatch rejection, 3-slot rotating autosave/list/latest/read/delete, manual JSON export/import not occupying slots, storage failure reporting, prefs persistence, validation, static/offline/storage-boundary checks');
