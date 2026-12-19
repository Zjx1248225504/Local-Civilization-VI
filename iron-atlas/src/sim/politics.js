/* Iron Atlas · B2 政治规则（纯函数，无 DOM、无存储、不读系统时钟）
 * 意识形态/法案修正合并、每日 PP/稳定度/战争支持度结算、法案可用性与推荐、历法换算。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.core || !IA.core.util) return;
  const rules = IA.data.rules;
  const clamp = IA.core.util.clamp;

  const MOD_KEYS = [
    'ppDailyMult', 'ppDailyFlat', 'stabilityDaily', 'warSupportDaily',
    'manpowerRatio', 'manpowerRatioMult', 'armyOrgMult',
    'factoryOutputMult', 'constructionSpeedMult', 'researchSpeedMult', 'consumerGoods',
    'armorProductionCostMult', 'planningBonus', 'armySpeedMult',
    'infantrySoftAttackMult', 'infantryHardAttackMult', 'infantryDefenseMult',
    'artillerySoftAttackMult', 'artilleryHardAttackMult', 'artilleryOrgMult',
    'armorSoftAttackMult', 'armorHardAttackMult', 'armorBreakthroughMult', 'armorOrgMult',
    'supplyConsumptionMult', 'entrenchmentBonus', 'airDefenseMult', 'fortAttackMult'
  ];

  function roundTo(v, digits) {
    const p = Math.pow(10, digits == null ? 3 : digits);
    const r = Math.round((v + Number.EPSILON) * p) / p;
    return Object.is(r, -0) ? 0 : r;
  }
  function ideologyOf(id) { return rules.ideologies[id] || null; }
  function lawDef(category, lawId) {
    const list = rules.laws[category];
    if (!list) return null;
    return list.find(l => l.id === lawId) || null;
  }
  function findCountry(S, countryId) {
    if (!S || !Array.isArray(S.countries)) return null;
    return S.countries.find(c => c.id === countryId) || null;
  }
  function lawCategoryLabel(category) { return rules.lawCategoryLabels[category] || category; }

  function emptyModifiers() {
    const out = {};
    for (const k of MOD_KEYS) out[k] = 0;
    return out;
  }
  function addModifiers(out, mods) {
    if (!mods) return out;
    for (const k of MOD_KEYS) {
      if (typeof mods[k] === 'number') out[k] = roundTo(out[k] + mods[k], 6);
    }
    return out;
  }
  function combinedModifiers(country) {
    const out = emptyModifiers();
    if (!country) return out;
    const ideo = ideologyOf(country.ideologyId);
    if (ideo) addModifiers(out, ideo.modifiers);
    if (country.research && Array.isArray(country.research.completed) && rules.research && Array.isArray(rules.research.techs)) {
      for (const techId of country.research.completed) {
        const tech = rules.research.techs.find(t => t.id === techId);
        if (tech) addModifiers(out, tech.effects);
      }
    }
    for (const category of rules.lawCategories) {
      const law = lawDef(category, country.laws && country.laws[category]);
      if (law) addModifiers(out, law.modifiers);
    }
    return out;
  }

  function rates(country) {
    const mods = combinedModifiers(country);
    const P = rules.politics;
    const stability = clamp(Number(country && country.stability) || 0, 0, 100);
    const ppBase = P.basePpDaily * (P.stabilityFactorBase + P.stabilityFactorScale * stability / 100);
    const ppDaily = (ppBase + mods.ppDailyFlat) * (1 + mods.ppDailyMult);
    return {
      ppDaily: roundTo(ppDaily, 3),
      stabilityDaily: roundTo(mods.stabilityDaily, 3),
      warSupportDaily: roundTo(mods.warSupportDaily, 3),
      modifiers: mods
    };
  }

  function checkPrereq(country, law) {
    const p = law.prereq || {};
    if (p.atWar && !country.atWar) return '需处于战争状态（B9 接入宣战）';
    if (typeof p.stabilityMin === 'number' && country.stability < p.stabilityMin) {
      return `需稳定度 ≥ ${p.stabilityMin}（当前 ${country.stability}）`;
    }
    if (typeof p.warSupportMin === 'number' && country.warSupport < p.warSupportMin) {
      return `需战争支持度 ≥ ${p.warSupportMin}（当前 ${country.warSupport}）`;
    }
    return null;
  }

  function lawStatus(S, countryId, category, lawId) {
    const country = findCountry(S, countryId);
    const law = lawDef(category, lawId);
    if (!country || !law) {
      return { available: false, code: 'invalid', reason: '法案或国家不存在', cost: 0, cooldownRemaining: 0, law: law || null, currentId: country && country.laws ? country.laws[category] || null : null };
    }
    const currentId = country.laws[category];
    const base = {
      law, category, currentId, cost: law.cost, cooldownDays: law.cooldownDays,
      cooldownRemaining: 0, effects: law.effects, prereq: law.prereq
    };
    if (currentId === lawId) {
      return { ...base, available: false, code: 'already_active', reason: `当前已实施「${law.label}」` };
    }
    const prereqReason = checkPrereq(country, law);
    if (prereqReason) {
      return { ...base, available: false, code: 'prereq', reason: prereqReason };
    }
    const day = dayNumber(S.clock);
    const remaining = Math.max(0, (country.lawLockedUntil[category] || 0) - day);
    if (remaining > 0) {
      return { ...base, available: false, code: 'cooldown', cooldownRemaining: remaining, reason: `冷却中（还需 ${remaining} 日）` };
    }
    if (country.pp < law.cost) {
      return { ...base, available: false, code: 'insufficient_pp', reason: `政治点数不足（需 ${law.cost}，现有 ${country.pp}）` };
    }
    return { ...base, available: true, code: 'ok', reason: `可颁布（消耗 ${law.cost} PP，冷却 ${law.cooldownDays} 日）` };
  }

  function recommendedLaw(S, countryId, category) {
    const country = findCountry(S, countryId);
    const laws = rules.laws[category];
    if (!country || !laws) return null;
    const currentId = country.laws[category];
    const evaluated = laws
      .filter(l => l.id !== currentId)
      .map(l => ({ law: l, status: lawStatus(S, countryId, category, l.id) }));
    const minStab = rules.politics.recommendedMinStability;
    const usable = evaluated.filter(x => x.status.available);
    if (usable.length) {
      usable.sort((a, b) => {
        const sa = country.stability + a.law.effects.stability >= minStab ? 1 : 0;
        const sb = country.stability + b.law.effects.stability >= minStab ? 1 : 0;
        if (sa !== sb) return sb - sa;
        return b.law.order - a.law.order;
      });
      const pick = usable[0];
      const afterStab = country.stability + pick.law.effects.stability;
      const safe = afterStab >= minStab;
      return {
        category, lawId: pick.law.id, label: pick.law.label, available: safe,
        reason: safe ? `可颁布（消耗 ${pick.law.cost} PP）` : `可颁布，但稳定度将降至 ${afterStab}（低于 ${minStab}）`
      };
    }
    const current = lawDef(category, currentId);
    const currentOrder = current ? current.order : -1;
    const others = laws.filter(l => l.id !== currentId);
    if (!others.length) return null;
    const next = others.filter(l => l.order > currentOrder).sort((a, b) => a.order - b.order)[0]
      || others.slice().sort((a, b) => a.order - b.order)[0];
    const st = lawStatus(S, countryId, category, next.id);
    return { category, lawId: next.id, label: next.label, available: false, reason: st.reason };
  }

  function previewLawChange(S, countryId, category, lawId) {
    const country = findCountry(S, countryId);
    const law = lawDef(category, lawId);
    if (!country || !law) return null;
    const status = lawStatus(S, countryId, category, lawId);
    const beforeRates = rates(country);
    const after = { ...country, laws: { ...country.laws, [category]: lawId } };
    const effects = law.effects || {};
    after.pp = Math.max(0, country.pp - law.cost);
    after.stability = clamp(country.stability + (effects.stability || 0), 0, 100);
    after.warSupport = clamp(country.warSupport + (effects.warSupport || 0), 0, 100);
    const afterRates = rates(after);
    return {
      category, lawId, law, status, from: country.laws[category],
      cost: law.cost, effects: law.effects,
      before: { pp: country.pp, stability: country.stability, warSupport: country.warSupport, rates: beforeRates },
      after: { pp: after.pp, stability: after.stability, warSupport: after.warSupport, rates: afterRates }
    };
  }

  function applyPP(pp, acc, rate) {
    const total = roundTo((acc || 0) + rate, 6);
    const gain = Math.floor(total + 1e-9);
    const nextPP = Math.max(0, pp + gain);
    return { pp: nextPP, acc: roundTo(total - gain, 6), gain };
  }
  function applyDrift(value, acc, rate, min, max) {
    if (!rate) return { value, acc: 0, delta: 0 };
    const total = roundTo((acc || 0) + rate, 6);
    const step = total >= 0 ? Math.floor(total + 1e-9) : Math.ceil(total - 1e-9);
    const raw = value + step;
    const next = clamp(raw, min, max);
    const delta = next - value;
    let nextAcc = roundTo(total - step, 6);
    if (next !== raw || (next >= max && total > 0) || (next <= min && total < 0)) nextAcc = 0;
    return { value: next, acc: nextAcc, delta };
  }

  function settleDaily(S) {
    const events = [];
    if (!S || !Array.isArray(S.countries)) return events;
    for (const country of S.countries) {
      const r = rates(country);
      const ppRes = applyPP(country.pp, country.ppAcc, r.ppDaily);
      const stRes = applyDrift(country.stability, country.stabilityAcc, r.stabilityDaily, 0, 100);
      const wsRes = applyDrift(country.warSupport, country.warSupportAcc, r.warSupportDaily, 0, 100);
      country.pp = ppRes.pp; country.ppAcc = ppRes.acc;
      country.stability = stRes.value; country.stabilityAcc = stRes.acc;
      country.warSupport = wsRes.value; country.warSupportAcc = wsRes.acc;
      events.push({
        type: 'country.daily', clock: S.clock, day: dayNumber(S.clock), countryId: country.id,
        ppGain: ppRes.gain, pp: country.pp,
        stabilityDelta: stRes.delta, stability: country.stability,
        warSupportDelta: wsRes.delta, warSupport: country.warSupport
      });
    }
    if (S.stats) S.stats.daysElapsed = (S.stats.daysElapsed || 0) + 1;
    return events;
  }

  function dayNumber(clock) { return Math.floor(clock / rules.calendar.hoursPerDay) + 1; }
  function dateParts(clock) {
    const cal = rules.calendar;
    const dayIndex = Math.max(0, Math.floor(clock / cal.hoursPerDay));
    const perYear = cal.months.length * cal.daysPerMonth;
    const year = cal.startYear + Math.floor(dayIndex / perYear);
    const dayOfYear = dayIndex % perYear;
    const monthIndex = Math.floor(dayOfYear / cal.daysPerMonth);
    const day = (dayOfYear % cal.daysPerMonth) + 1;
    return { year, monthIndex, monthName: cal.months[monthIndex], day, dayIndex, dayNumber: dayIndex + 1 };
  }
  function dateLabel(clock) {
    const d = dateParts(clock);
    return `${d.year} 年 · ${d.monthName} ${d.day} 日`;
  }
  function timeLabel(clock) {
    const h = ((Math.floor(clock) % rules.calendar.hoursPerDay) + rules.calendar.hoursPerDay) % rules.calendar.hoursPerDay;
    return String(h).padStart(2, '0') + ':00';
  }

  IA.sim.politics = Object.freeze({
    MOD_KEYS, ideologyOf, lawDef, findCountry, lawCategoryLabel,
    combinedModifiers, getModifiers: combinedModifiers, rates,
    lawStatus, recommendedLaw, previewLawChange, settleDaily,
    dayNumber, dateParts, dateLabel, timeLabel, roundTo
  });
})(typeof window !== 'undefined' ? window : globalThis);
