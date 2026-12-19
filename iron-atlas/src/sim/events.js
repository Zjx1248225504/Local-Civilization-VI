/* Iron Atlas · B9 原创事件链（纯函数，无 DOM/存储/系统时钟）
 * 数据表 rules.events 定义 3 条原创事件链（每条 2 个事件，第二个需前一事件标记）。
 * 每日固定检查：条件满足且未触发过的（国家 × 事件）触发一次；玩家事件进入 S.events.pending 等待选择，
 * AI 国家按意识形态确定性自动选择并立即结算；选项可施加即时效果（PP/稳定/战支/人力/资源/装备）与后续标记。
 * 同一事件不重复触发；选择结果与效果写入历史与日志。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !Array.isArray(IA.data.rules.events) || !IA.sim.politics || !IA.core || !IA.core.util) return;
  const rules = IA.data.rules;
  const EVENTS = rules.events;
  const politics = IA.sim.politics;
  const clamp = IA.core.util.clamp;
  const byId = new Map(EVENTS.map(e => [e.id, e]));

  function eventDef(id) { return byId.get(id) || null; }
  function ensure(S) {
    if (!S.events || typeof S.events !== 'object') S.events = { pending: [], history: [], triggered: [] };
    if (!Array.isArray(S.events.pending)) S.events.pending = [];
    if (!Array.isArray(S.events.history)) S.events.history = [];
    if (!Array.isArray(S.events.triggered)) S.events.triggered = [];
    for (const c of S.countries || []) if (!Array.isArray(c.eventFlags)) c.eventFlags = [];
    return S.events;
  }
  function pushLog(S, entry) {
    if (!Array.isArray(S.log)) return;
    S.log.push(entry);
    const max = (rules.combat && rules.combat.maxLogEntries) || 200;
    if (S.log.length > max) S.log.splice(0, S.log.length - max);
  }
  function controlledCount(S, countryId) {
    let n = 0;
    for (const p of S.provinces) if (p.controller === countryId) n++;
    return n;
  }
  function conditionMet(S, country, ev, day) {
    const c = ev.conditions || {};
    if (typeof c.minDay === 'number' && day < c.minDay) return false;
    if (typeof c.maxDay === 'number' && day > c.maxDay) return false;
    if (c.atWar === true && !country.atWar) return false;
    if (c.atWar === false && country.atWar) return false;
    if (typeof c.minProvinces === 'number' && controlledCount(S, country.id) < c.minProvinces) return false;
    if (typeof c.maxProvinces === 'number' && controlledCount(S, country.id) > c.maxProvinces) return false;
    if (typeof c.ideologyId === 'string' && country.ideologyId !== c.ideologyId) return false;
    if (Array.isArray(c.flagAny) && !c.flagAny.some(f => (country.eventFlags || []).includes(f))) return false;
    if (Array.isArray(c.flagsAll) && !c.flagsAll.every(f => (country.eventFlags || []).includes(f))) return false;
    if (typeof c.completedTech === 'string' && !(country.research && Array.isArray(country.research.completed) && country.research.completed.includes(c.completedTech))) return false;
    return true;
  }
  function describe(ev, country) {
    const text = String(ev.text || '').replace(/\{country\}/g, country ? country.name : '本国');
    return {
      eventId: ev.id, chain: ev.chain, order: ev.order, title: ev.title, kicker: ev.kicker || 'EVENT',
      text: text,
      options: (ev.options || []).map(o => ({ id: o.id, label: o.label, desc: o.desc || '' }))
    };
  }
  function describePending(S, item) {
    if (!item) return null;
    const ev = eventDef(item.eventId);
    const country = S.countries.find(c => c.id === item.countryId);
    if (!ev || !country) return null;
    return { ...describe(ev, country), countryId: country.id, countryName: country.name, day: item.day, clock: item.clock };
  }
  function pendingFor(S, countryId) {
    ensure(S);
    return S.events.pending.filter(p => p.countryId === countryId).map(p => describePending(S, p)).filter(Boolean);
  }
  function autoOption(country, ev) {
    const aggressive = country && ['junta', 'crown'].includes(country.ideologyId);
    const opts = ev.options || [];
    if (!opts.length) return null;
    return aggressive ? opts[0] : opts[opts.length - 1];
  }
  function applyEffects(S, country, ev, opt, auto) {
    ensure(S);
    const day = politics.dayNumber(S.clock);
    const eff = opt.effects || {};
    const applied = {};
    if (typeof eff.pp === 'number') {
      const before = country.pp;
      country.pp = Math.max(0, Math.round(country.pp + eff.pp));
      applied.pp = country.pp - before;
    }
    if (typeof eff.stability === 'number') {
      const before = country.stability;
      country.stability = clamp(country.stability + eff.stability, 0, 100);
      if (country.stability === 0 || country.stability === 100) country.stabilityAcc = 0;
      applied.stability = country.stability - before;
    }
    if (typeof eff.warSupport === 'number') {
      const before = country.warSupport;
      country.warSupport = clamp(country.warSupport + eff.warSupport, 0, 100);
      if (country.warSupport === 0 || country.warSupport === 100) country.warSupportAcc = 0;
      applied.warSupport = country.warSupport - before;
    }
    if (typeof eff.manpower === 'number' && eff.manpower !== 0) {
      const before = country.manpower;
      country.manpower = clamp(country.manpower + Math.round(eff.manpower), 0, country.manpowerMax);
      applied.manpower = country.manpower - before;
    }
    if (eff.resources && typeof eff.resources === 'object') {
      const cap = (rules.resources && rules.resources.maxStock) || 2000;
      applied.resources = {};
      for (const k of Object.keys(eff.resources)) {
        if (!rules.resources || !rules.resources.ids.includes(k) || !country.resources) continue;
        const before = country.resources[k] || 0;
        country.resources[k] = clamp(Math.round(before + eff.resources[k]), 0, cap);
        applied.resources[k] = country.resources[k] - before;
      }
    }
    if (eff.equipment && typeof eff.equipment === 'object') {
      const cap = (rules.production && rules.production.maxEquipmentStock) || 99999;
      applied.equipment = {};
      for (const k of Object.keys(eff.equipment)) {
        if (!country.equipment || typeof country.equipment[k] !== 'number') continue;
        const before = country.equipment[k];
        country.equipment[k] = clamp(Math.round(before + eff.equipment[k]), 0, cap);
        applied.equipment[k] = country.equipment[k] - before;
      }
    }
    const flags = [];
    for (const f of opt.flags || []) {
      if (!country.eventFlags.includes(f)) { country.eventFlags.push(f); flags.push(f); }
    }
    const record = {
      eventId: ev.id, chain: ev.chain, countryId: country.id, optionId: opt.id, label: opt.label,
      flagsApplied: flags, auto: !!auto, day, clock: S.clock
    };
    S.events.history.push(record);
    if (S.events.history.length > 600) S.events.history.splice(0, S.events.history.length - 600);
    const out = {
      type: 'event.resolved', clock: S.clock, day,
      countryId: country.id, countryName: country.name,
      eventId: ev.id, chain: ev.chain, title: ev.title,
      optionId: opt.id, label: opt.label, desc: opt.desc || '',
      effects: applied, flags: flags.slice(), auto: !!auto
    };
    pushLog(S, { clock: S.clock, day, type: 'event.resolved', countryId: country.id, eventId: ev.id, optionId: opt.id, auto: !!auto });
    return out;
  }
  function settleDaily(S) {
    if (!S || !Array.isArray(S.countries)) return [];
    const events = [];
    ensure(S);
    const day = politics.dayNumber(S.clock);
    const ordered = EVENTS.slice().sort((a, b) => String(a.chain).localeCompare(String(b.chain), 'en') || (a.order || 0) - (b.order || 0) || String(a.id).localeCompare(String(b.id), 'en'));
    for (const country of S.countries) {
      if (country.capitulated) continue;
      for (const ev of ordered) {
        const key = country.id + ':' + ev.id;
        if (S.events.triggered.includes(key)) continue;
        if (!conditionMet(S, country, ev, day)) continue;
        S.events.triggered.push(key);
        pushLog(S, { clock: S.clock, day, type: 'event.triggered', countryId: country.id, eventId: ev.id });
        const info = describe(ev, country);
        if (country.role === 'player') {
          S.events.pending.push({ eventId: ev.id, countryId: country.id, day, clock: S.clock });
          events.push({
            type: 'event.triggered', clock: S.clock, day, countryId: country.id, countryName: country.name,
            eventId: ev.id, chain: ev.chain, title: info.title, kicker: info.kicker, text: info.text,
            options: info.options, auto: false
          });
        } else {
          const opt = autoOption(country, ev);
          if (!opt) continue;
          events.push({
            type: 'event.triggered', clock: S.clock, day, countryId: country.id, countryName: country.name,
            eventId: ev.id, chain: ev.chain, title: info.title, kicker: info.kicker, text: info.text,
            options: info.options, auto: true
          });
          events.push(applyEffects(S, country, ev, opt, true));
        }
      }
    }
    return events;
  }
  function chooseStatus(S, countryId, eventId, optionId) {
    ensure(S);
    const country = S.countries.find(c => c.id === countryId);
    if (!country) return { available: false, code: 'country', reason: '国家不存在' };
    const ev = eventDef(eventId);
    if (!ev) return { available: false, code: 'event.unknown', reason: '事件不存在' };
    const idx = S.events.pending.findIndex(p => p.countryId === countryId && p.eventId === eventId);
    if (idx < 0) return { available: false, code: 'event.not_pending', reason: `事件「${ev.title}」当前没有待决事项` };
    const opt = (ev.options || []).find(o => o.id === optionId);
    if (!opt) return { available: false, code: 'event.option.invalid', reason: '事件选项无效' };
    return { available: true, code: 'ok', country, ev, opt, index: idx, reason: `选择「${opt.label}」` };
  }
  function choose(S, countryId, eventId, optionId) {
    const st = chooseStatus(S, countryId, eventId, optionId);
    if (!st.available) return { ok: false, code: st.code, params: { eventId: eventId == null ? null : eventId, optionId: optionId == null ? null : optionId, reason: st.reason } };
    S.events.pending.splice(st.index, 1);
    const resolved = applyEffects(S, st.country, st.ev, st.opt, false);
    resolved.eventKey = eventId;
    return { ok: true, events: [resolved] };
  }
  function autoChoose(S, countryId) {
    ensure(S);
    const events = [];
    let guard = 0;
    while (guard < 64) {
      guard++;
      const item = S.events.pending.find(p => p.countryId === countryId);
      if (!item) break;
      const ev = eventDef(item.eventId);
      const country = S.countries.find(c => c.id === countryId);
      if (!ev || !country) { S.events.pending = S.events.pending.filter(p => p !== item); continue; }
      const opt = autoOption(country, ev);
      if (!opt) { S.events.pending = S.events.pending.filter(p => p !== item); continue; }
      S.events.pending = S.events.pending.filter(p => p !== item);
      events.push(applyEffects(S, country, ev, opt, true));
    }
    return events;
  }

  IA.sim.events = Object.freeze({
    eventDef, describe, describePending, pendingFor, conditionMet, settleDaily, choose, chooseStatus,
    applyEffects, autoOption, autoChoose
  });
})(typeof window !== 'undefined' ? window : globalThis);
