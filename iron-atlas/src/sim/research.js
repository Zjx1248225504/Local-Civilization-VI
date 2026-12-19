/* Iron Atlas · B3 科研规则（纯函数，无 DOM/存储/系统时钟）
 * 34 项科技（步兵 7 / 火炮 6 / 装甲 7 / 工业 8 / 陆军学说 6）；
 * 初始 2 个研究槽（工业科技可扩至最多 4）；每槽按日推进，完成后立即生效并只发一次完成事件。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.research || !IA.sim.politics) return;
  const R = IA.data.rules.research;
  const politics = IA.sim.politics;
  const LOG_LIMIT = 200;
  const TECH_BY_ID = new Map(R.techs.map(t => [t.id, t]));

  function roundTo(v, digits) {
    const p = Math.pow(10, digits == null ? 3 : digits);
    const r = Math.round((v + Number.EPSILON) * p) / p;
    return Object.is(r, -0) ? 0 : r;
  }
  function techById(id) { return TECH_BY_ID.get(id) || null; }
  function techsByCategory(category) { return R.techs.filter(t => t.category === category); }
  function categoryLabel(category) { return R.categoryLabels[category] || category; }
  function findCountry(S, countryId) {
    if (!S || !Array.isArray(S.countries)) return null;
    return S.countries.find(c => c.id === countryId) || null;
  }
  function researchRate(country) {
    if (!country) return 0;
    const mods = politics.combinedModifiers(country);
    const mult = mods.researchSpeedMult || 0;
    return roundTo(Math.max(0, R.basePointsPerDay * (1 + mult)), 3);
  }
  function checkPrereq(country, tech) {
    const done = country && country.research && Array.isArray(country.research.completed) ? country.research.completed : [];
    const missing = tech.prereq.filter(id => !done.includes(id));
    if (!missing.length) return null;
    return {
      missing,
      reason: '需先完成：' + missing.map(id => { const t = techById(id); return t ? t.name : id; }).join('、')
    };
  }
  function status(S, countryId, techId) {
    const country = findCountry(S, countryId);
    const tech = techById(techId);
    if (!country) return { available: false, code: 'country', reason: '国家不存在', tech: tech || null };
    if (!tech) return { available: false, code: 'research.unknown', reason: '科技不存在', tech: null };
    const r = country.research;
    if (!r || !Array.isArray(r.active) || !Array.isArray(r.completed)) {
      return { available: false, code: 'research.invalid', reason: '缺少科研状态', tech };
    }
    if (r.completed.includes(tech.id)) {
      return { available: false, code: 'completed', reason: '已完成研究', tech };
    }
    const active = r.active.find(a => a.techId === tech.id);
    if (active) {
      const pct = Math.min(100, Math.floor(active.progress / tech.cost * 100 + 1e-9));
      return { available: false, code: 'active', reason: `正在研究（进度 ${pct}%）`, tech, progress: active.progress };
    }
    const pre = checkPrereq(country, tech);
    if (pre) return { available: false, code: 'prereq', reason: pre.reason, missing: pre.missing, tech };
    if (r.active.length >= r.slots) {
      return { available: false, code: 'slots_full', reason: `研究槽已满（${r.active.length} / ${r.slots}）`, tech };
    }
    const rate = researchRate(country);
    const days = rate > 0 ? Math.ceil(tech.cost / rate) : Infinity;
    return {
      available: true, code: 'ok', tech, cost: tech.cost, rate, days,
      reason: `可开始研究（${tech.cost} 点，约 ${days} 日）`
    };
  }
  function availableTechs(S, countryId) {
    const country = findCountry(S, countryId);
    if (!country) return [];
    const out = [];
    for (const tech of R.techs) {
      if (country.research.completed.includes(tech.id)) continue;
      if (country.research.active.some(a => a.techId === tech.id)) continue;
      if (checkPrereq(country, tech)) continue;
      const st = status(S, countryId, tech.id);
      out.push({ tech, status: st });
    }
    return out;
  }
  function settleDaily(S) {
    const events = [];
    if (!S || !Array.isArray(S.countries)) return events;
    const day = politics.dayNumber(S.clock);
    for (const country of S.countries) {
      const r = country.research;
      if (!r || !Array.isArray(r.active) || !r.active.length) continue;
      const rate = researchRate(country);
      // 按研究槽顺序推进；同一天多个完成的顺序与槽位顺序一致。
      const completedNow = [];
      const nextActive = [];
      for (const item of r.active) {
        const tech = techById(item.techId);
        if (!tech) continue;
        item.progress = roundTo(item.progress + rate, 3);
        if (item.progress + 1e-9 >= tech.cost) completedNow.push(tech);
        else nextActive.push(item);
      }
      r.active = nextActive;
      for (const tech of completedNow) {
        if (r.completed.includes(tech.id)) continue; // 防御：同一科技不会重复完成
        r.completed.push(tech.id);
        const slotsBefore = r.slots;
        if (tech.effects && typeof tech.effects.researchSlots === 'number') {
          r.slots = Math.min(R.maxSlots, r.slots + tech.effects.researchSlots);
        }
        if (S.stats) S.stats.techsCompleted = (S.stats.techsCompleted || 0) + 1;
        const ev = {
          type: 'research.completed', clock: S.clock, day, countryId: country.id,
          techId: tech.id, name: tech.name, category: tech.category, cost: tech.cost,
          slotsBefore, slotsAfter: r.slots, effects: { ...tech.effects }, unlocks: tech.unlocks.slice()
        };
        events.push(ev);
        if (Array.isArray(S.log)) {
          S.log.push({ clock: S.clock, day, type: 'research.completed', countryId: country.id, techId: tech.id });
          if (S.log.length > LOG_LIMIT) S.log.splice(0, S.log.length - LOG_LIMIT);
        }
      }
    }
    return events;
  }

  IA.sim.research = Object.freeze({
    techById, techsByCategory, categoryLabel, researchRate, status, availableTechs, checkPrereq, settleDaily
  });
})(typeof window !== 'undefined' ? window : globalThis);
