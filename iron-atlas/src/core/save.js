/* Iron Atlas · B10 存档、校验与迁移（浏览器存储仅在本模块访问）
 * 自动档：3 个轮换槽位（iron-atlas:save:1..3 + meta），手动导出/导入 JSON 不占自动档。
 * 存档保存完整局面：世界配置、生成世界（activeWorld，含种子/地理/势力/初始兵牌）与运行状态 S；
 * 读档不重新生成世界；加载前校验世界与状态，非法/超版本/损坏导入不改变当前对局。
 * 兼容 v0→v1 迁移：补齐 B8 补给快照、B9 事件/AI/结果/国家标记字段。偏好保存在 iron-atlas:prefs。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.core = IA.core || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.save) return;
  const SAVE = IA.data.rules.save;
  const SCHEMA = SAVE.schemaVersion;
  const SLOTS = SAVE.slots;
  const PREFIX = SAVE.slotKeyPrefix;

  function cloneJson(v) { return JSON.parse(JSON.stringify(v)); }
  function fail(code, reason, extra) { return { ok: false, code: code, reason: reason || code, ...(extra || {}) }; }
  function storageOf(st) {
    if (st && typeof st.getItem === 'function') return st;
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') return localStorage;
    } catch (_) {}
    return null;
  }
  function slotKey(slot) { return PREFIX + slot; }
  function dayOfClock(clock) { return Math.floor((Number(clock) || 0) / 24) + 1; }
  function summarize(payload) {
    if (!payload || typeof payload !== 'object' || !payload.sim || !payload.activeWorld) return null;
    const S = payload.sim;
    const me = Array.isArray(S.countries) ? S.countries[0] : null;
    return {
      schema: payload.schema, rulesVersion: payload.rulesVersion,
      clock: S.clock, day: dayOfClock(S.clock),
      status: S.status || 'playing',
      outcome: S.result ? S.result.outcome : null,
      route: S.result ? S.result.route : null,
      countryName: me ? me.name : '—',
      worldId: payload.activeWorld.meta ? payload.activeWorld.meta.id : (S.worldId || ''),
      seed: payload.worldConfig && payload.worldConfig.seed ? payload.worldConfig.seed : (payload.activeWorld.meta && payload.activeWorld.meta.config ? payload.activeWorld.meta.config.seed : ''),
      provinces: payload.activeWorld.meta ? payload.activeWorld.meta.provinceCount : null,
      factions: Array.isArray(payload.activeWorld.factions) ? payload.activeWorld.factions.length : (Array.isArray(S.countries) ? S.countries.length : null)
    };
  }

  function buildPayload(S, activeWorld) {
    if (!S || typeof S !== 'object' || !activeWorld || typeof activeWorld !== 'object') throw new Error('save: state and activeWorld required');
    const active = cloneJson(activeWorld);
    const sim = cloneJson(S);
    sim.speed = 0; // 读档默认暂停，避免载入即与自动时钟竞争
    const config = sim.worldConfig || (active.meta && active.meta.config) || {};
    return {
      schema: SCHEMA,
      rulesVersion: (IA.data.rules && IA.data.rules.version) || sim.rulesVersion || '',
      savedAt: { clock: sim.clock, day: dayOfClock(sim.clock), status: sim.status },
      worldConfig: { ...config },
      meta: { worldId: active.meta ? active.meta.id : sim.worldId, seed: config.seed || '', provinceCount: active.meta ? active.meta.provinceCount : null, factions: Array.isArray(active.factions) ? active.factions.length : null },
      activeWorld: active,
      sim: sim
    };
  }
  function serialize(S, activeWorld) {
    const text = JSON.stringify(buildPayload(S, activeWorld));
    if (text.length > (SAVE.maxPayloadBytes || 8388608)) { const e = new Error('存档体积超过上限'); e.code = 'save.too_large'; throw e; }
    return text;
  }
  function migrate(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('save.invalid', '存档格式无效（应为 JSON 对象）');
    let p;
    try { p = cloneJson(raw); } catch (_) { return fail('save.invalid', '存档无法解析'); }
    let schema = p.schema == null ? 0 : p.schema;
    if (!Number.isInteger(schema) || schema < 0) return fail('save.invalid', '存档版本号无效');
    if (schema > SCHEMA) return fail('save.unsupported_version', `存档版本 ${schema} 高于当前支持的版本 ${SCHEMA}`);
    const migrations = [];
    if (schema < 1) {
      if (!p.sim || typeof p.sim !== 'object' || !p.activeWorld) return fail('save.invalid', '旧版存档缺少局面或世界数据');
      const S = p.sim;
      if (!S.supply || typeof S.supply !== 'object') S.supply = { clock: null, provinces: {}, countries: {} };
      if (!S.events || typeof S.events !== 'object') S.events = { pending: [], history: [], triggered: [] };
      if (!S.ai || typeof S.ai !== 'object') S.ai = { lastDay: 0, actions: [] };
      if (S.result === undefined) S.result = null;
      if (!Array.isArray(S.countries)) return fail('save.invalid', '旧版存档国家列表无效');
      for (const c of S.countries) {
        if (!c || typeof c !== 'object') continue;
        if (c.capitulated === undefined) c.capitulated = false;
        if (c.atWar === undefined) c.atWar = false;
        if (!Array.isArray(c.eventFlags)) c.eventFlags = [];
      }
      p.schema = 1;
      migrations.push('v0->v1');
    }
    if (schema < 2) {
      const S = p.sim;
      if (!S || typeof S !== 'object') return fail('save.invalid', '旧版存档缺少局面数据');
      if (!S.guide || typeof S.guide !== 'object') S.guide = { enabled: false, step: 0, done: [] };
      if (!Number.isInteger(S.guide.step) || S.guide.step < 0) S.guide.step = 0;
      if (!Array.isArray(S.guide.done)) S.guide.done = [];
      if (typeof S.guide.enabled !== 'boolean') S.guide.enabled = false;
      S.schemaVersion = 2;
      for (const c of Array.isArray(S.countries) ? S.countries : []) {
        if (!c || typeof c !== 'object') continue;
        for (const a of Array.isArray(c.armies) ? c.armies : []) {
          if (!a || typeof a !== 'object') continue;
          delete a.front; delete a.plan;
        }
        for (const d of Array.isArray(c.divisions) ? c.divisions : []) {
          if (!d || !d.order) continue;
          if (d.order.source !== 'manual') d.order = null;
        }
      }
      if (p.activeWorld && typeof p.activeWorld === 'object') {
        if (!p.activeWorld.hydro || typeof p.activeWorld.hydro !== 'object') p.activeWorld.hydro = { rivers: [], lakes: [] };
        if (!Array.isArray(p.activeWorld.hydro.rivers)) p.activeWorld.hydro.rivers = [];
        if (!Array.isArray(p.activeWorld.hydro.lakes)) p.activeWorld.hydro.lakes = [];
        if (!S.hydro || typeof S.hydro !== 'object') S.hydro = { rivers: [], lakes: [] };
        if (!Array.isArray(S.hydro.rivers)) S.hydro.rivers = [];
        if (!Array.isArray(S.hydro.lakes)) S.hydro.lakes = [];
      }
      p.schema = 2;
      migrations.push('v1->v2');
    }
    if (!p.worldConfig && p.activeWorld && p.activeWorld.meta && p.activeWorld.meta.config) p.worldConfig = { ...p.activeWorld.meta.config };
    p.schema = SCHEMA;
    return { ok: true, payload: p, migrations: migrations };
  }
  function validatePayload(p) {
    const errors = [];
    if (!p || typeof p !== 'object') return { ok: false, errors: ['payload'] };
    if (p.schema !== SCHEMA) errors.push('schema');
    if (!p.activeWorld || typeof p.activeWorld !== 'object' || !p.activeWorld.meta || p.activeWorld.meta.source !== 'generated' || !Array.isArray(p.activeWorld.provinces)) errors.push('activeWorld');
    else if (IA.sim && IA.sim.worldgen && typeof IA.sim.worldgen.validateWorld === 'function') {
      try {
        const v = IA.sim.worldgen.validateWorld(p.activeWorld, p.worldConfig || p.activeWorld.meta.config || {});
        if (v && v.ok === false) errors.push('activeWorld.invalid:' + (v.errors && v.errors[0] || ''));
      } catch (e) { errors.push('activeWorld.error:' + (e && e.message || 'invalid')); }
    }
    if (!p.sim || typeof p.sim !== 'object') errors.push('sim');
    else if (IA.sim && IA.sim.state && typeof IA.sim.state.validate === 'function') {
      const st = IA.sim.state.validate(p.sim);
      if (!st.ok) errors.push(...st.errors.map(e => 'sim.' + e));
    }
    if (p.worldConfig && p.activeWorld && p.activeWorld.meta && p.activeWorld.meta.config) {
      const a = p.worldConfig.seed, b = p.activeWorld.meta.config.seed;
      if (a != null && b != null && a !== b) errors.push('worldConfig.seed');
    }
    if (p.sim && Array.isArray(p.sim.countries) && p.activeWorld && p.activeWorld.meta) {
      if (p.sim.worldId && p.activeWorld.meta.id && p.sim.worldId !== p.activeWorld.meta.id) errors.push('worldId');
    }
    return { ok: errors.length === 0, errors };
  }
  function parse(text) {
    if (typeof text !== 'string' || !text.trim()) return fail('save.empty', '存档内容为空');
    if (text.length > (SAVE.maxPayloadBytes || 8388608)) return fail('save.too_large', '存档体积超过上限');
    let raw;
    try { raw = JSON.parse(text); } catch (e) { return fail('save.json', 'JSON 解析失败：' + (e && e.message || '格式错误')); }
    const mig = migrate(raw);
    if (!mig.ok) return mig;
    const val = validatePayload(mig.payload);
    if (!val.ok) return fail('save.invalid', '存档校验失败：' + val.errors.slice(0, 4).join('、'), { errors: val.errors });
    return { ok: true, payload: mig.payload, activeWorld: mig.payload.activeWorld, sim: mig.payload.sim, migrations: mig.migrations };
  }

  /* ── 存储槽位（3 槽轮换） ─────────────────────────────────── */
  function readMeta(st) {
    const s = storageOf(st);
    if (!s) return { nextSlot: 1, lastSlot: null, sequence: 0 };
    try {
      const raw = s.getItem(SAVE.metaKey);
      const m = raw ? JSON.parse(raw) : null;
      const nextSlot = m && Number.isInteger(m.nextSlot) && m.nextSlot >= 1 && m.nextSlot <= SLOTS ? m.nextSlot : 1;
      const lastSlot = m && Number.isInteger(m.lastSlot) && m.lastSlot >= 1 && m.lastSlot <= SLOTS ? m.lastSlot : null;
      const sequence = m && Number.isInteger(m.sequence) && m.sequence >= 0 ? m.sequence : 0;
      return { nextSlot, lastSlot, sequence };
    } catch (_) { return { nextSlot: 1, lastSlot: null, sequence: 0 }; }
  }
  function writeMeta(st, meta) {
    const s = storageOf(st);
    if (!s) return false;
    try { s.setItem(SAVE.metaKey, JSON.stringify(meta)); return true; } catch (_) { return false; }
  }
  function writeSlotTo(storage, slot, S, activeWorld) {
    const s = storageOf(storage);
    if (!s) return fail('save.storage', '浏览器存储不可用，无法写入自动档');
    if (!Number.isInteger(slot) || slot < 1 || slot > SLOTS) return fail('save.slot', '存档槽位无效（1–' + SLOTS + '）');
    let text;
    try { text = serialize(S, activeWorld); }
    catch (e) { return fail(e && e.code || 'save.serialize', e && e.message || '存档序列化失败'); }
    try { s.setItem(slotKey(slot), text); }
    catch (e) { return fail('save.storage', '写入浏览器存储失败：' + (e && e.message || '可能空间不足')); }
    const meta = readMeta(s);
    meta.lastSlot = slot; meta.sequence = (meta.sequence || 0) + 1; meta.nextSlot = slot >= SLOTS ? 1 : slot + 1;
    writeMeta(s, meta);
    return { ok: true, slot: slot, bytes: text.length, summary: summarize(JSON.parse(text)), sequence: meta.sequence };
  }
  function autosave(storage, S, activeWorld) {
    const meta = readMeta(storage);
    return writeSlotTo(storage, meta.nextSlot || 1, S, activeWorld);
  }
  function readSlot(storage, slot) {
    const s = storageOf(storage);
    if (!s) return fail('save.storage', '浏览器存储不可用');
    if (!Number.isInteger(slot) || slot < 1 || slot > SLOTS) return fail('save.slot', '存档槽位无效');
    let raw;
    try { raw = s.getItem(slotKey(slot)); } catch (e) { return fail('save.storage', '读取浏览器存储失败：' + (e && e.message || '')); }
    if (raw == null) return fail('save.empty_slot', `槽位 ${slot} 为空`);
    const res = parse(raw);
    if (!res.ok) return { ...res, slot: slot };
    return { ok: true, slot: slot, payload: res.payload, activeWorld: res.activeWorld, sim: res.sim, migrations: res.migrations, summary: summarize(res.payload) };
  }
  function deleteSlot(storage, slot) {
    const s = storageOf(storage);
    if (!s) return fail('save.storage', '浏览器存储不可用');
    if (!Number.isInteger(slot) || slot < 1 || slot > SLOTS) return fail('save.slot', '存档槽位无效');
    try { s.removeItem(slotKey(slot)); } catch (e) { return fail('save.storage', '删除槽位失败：' + (e && e.message || '')); }
    const meta = readMeta(s);
    if (meta.lastSlot === slot) meta.lastSlot = null;
    writeMeta(s, meta);
    return { ok: true, slot: slot };
  }
  function list(storage) {
    const out = [];
    const s = storageOf(storage);
    for (let slot = 1; slot <= SLOTS; slot++) {
      if (!s) { out.push({ slot: slot, exists: false, valid: false, summary: null, error: '存储不可用' }); continue; }
      let raw = null;
      try { raw = s.getItem(slotKey(slot)); } catch (_) { raw = null; }
      if (raw == null) { out.push({ slot: slot, exists: false, valid: false, summary: null, error: '' }); continue; }
      const res = parse(raw);
      if (!res.ok) out.push({ slot: slot, exists: true, valid: false, summary: null, error: res.reason || res.code });
      else out.push({ slot: slot, exists: true, valid: true, summary: summarize(res.payload), error: '' });
    }
    return out;
  }
  function latest(storage, meta) {
    const m = meta || readMeta(storage);
    const s = storageOf(storage);
    if (!s) return null;
    if (m.lastSlot) {
      const r = readSlot(s, m.lastSlot);
      if (r.ok) return { slot: r.slot, summary: r.summary };
    }
    for (let slot = SLOTS; slot >= 1; slot--) {
      const r = readSlot(s, slot);
      if (r.ok) return { slot: r.slot, summary: r.summary };
    }
    return null;
  }
  function loadLatest(storage) {
    const found = latest(storage);
    if (!found) return fail('save.empty_slot', '没有可读取的自动档');
    return readSlot(storage, found.slot);
  }
  function clearAll(storage) {
    const s = storageOf(storage);
    if (!s) return fail('save.storage', '浏览器存储不可用');
    try {
      for (let slot = 1; slot <= SLOTS; slot++) s.removeItem(slotKey(slot));
      s.removeItem(SAVE.metaKey);
      return { ok: true };
    } catch (e) { return fail('save.storage', '清空存档失败：' + (e && e.message || '')); }
  }
  function exportText(S, activeWorld) { return serialize(S, activeWorld); }
  function importText(text) { return parse(text); }

  /* ── 偏好（仅本模块访问存储） ─────────────────────────────── */
  const PREF_KEYS = ['reduced', 'compact', 'contrast', 'eventPause'];
  function loadPrefs(storage) {
    const s = storageOf(storage);
    if (!s) return null;
    try {
      const raw = s.getItem(SAVE.prefsKey);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return null;
      const out = {};
      for (const k of PREF_KEYS) if (typeof obj[k] === 'boolean') out[k] = obj[k];
      return out;
    } catch (_) { return null; }
  }
  function savePrefs(storage, prefs) {
    const s = storageOf(storage);
    if (!s) return fail('save.storage', '浏览器存储不可用');
    const out = {};
    for (const k of PREF_KEYS) out[k] = !!(prefs && prefs[k]);
    try { s.setItem(SAVE.prefsKey, JSON.stringify(out)); return { ok: true, prefs: out }; }
    catch (e) { return fail('save.storage', '保存偏好失败：' + (e && e.message || '')); }
  }

  IA.core.save = Object.freeze({
    SCHEMA, SLOTS, PREF_KEYS,
    buildPayload, serialize, migrate, validatePayload, parse, summarize,
    writeSlot: writeSlotTo, autosave, readSlot, deleteSlot, list, latest, loadLatest, clearAll,
    exportText, importText, loadPrefs, savePrefs
  });
})(typeof window !== 'undefined' ? window : globalThis);
