/* Iron Atlas · 地形与省内水系统一规则接口（纯函数，无 DOM/存储/系统时钟）
 * 所有地形数值来自 data/rules.js 的 terrain 表；移动、战斗、补给、恢复与界面均从这里读取。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.terrain) return;
  const T = IA.data.rules.terrain;
  const TYPES = T.types;
  const DEFAULT = 'plains';
  const GROUPS = ['infantry', 'artillery', 'armor', 'motorized'];
  const GROUP_LABEL = { infantry: '步兵', artillery: '炮兵', armor: '装甲', motorized: '摩托化' };

  function def(key) { return TYPES[key] || TYPES[DEFAULT]; }
  function keyOf(key) { return TYPES[key] ? key : DEFAULT; }
  function label(key) { return def(key).label; }
  function describe(key) { return def(key).desc; }
  function width(key) { return def(key).width; }
  function defenseBonus(key) { return def(key).defenseBonus; }
  function supplyCost(key) { const d = def(key); return d.supplyCost == null ? 1 : d.supplyCost; }
  function orgRecoveryMult(key) { const d = def(key); return d.orgRecoveryMult == null ? 1 : d.orgRecoveryMult; }
  function unitGroup(country, division) {
    const rec = IA.sim.recruitment;
    if (rec && typeof rec.primaryGroup === 'function') return rec.primaryGroup(country, division);
    return 'infantry';
  }
  function moveCost(province, group) {
    const d = def(province && province.terrain);
    const extra = group && d.moveByGroup && d.moveByGroup[group] ? d.moveByGroup[group] : 1;
    return d.moveCost * extra;
  }
  function attackMod(key, group) {
    const d = def(key);
    return (group && d.attackMod && d.attackMod[group]) || 0;
  }
  function defenseMod(key, group) {
    const d = def(key);
    return (group && d.defenseMod && d.defenseMod[group]) || 0;
  }
  function moveMod(key, group) {
    const d = def(key);
    return (group && d.moveByGroup && d.moveByGroup[group]) || 1;
  }

  function hydroOf(S) {
    const h = S && S.hydro && typeof S.hydro === 'object' ? S.hydro : null;
    return {
      rivers: h && Array.isArray(h.rivers) ? h.rivers : [],
      lakes: h && Array.isArray(h.lakes) ? h.lakes : []
    };
  }
  function riverBetween(S, a, b) {
    if (a == null || b == null) return null;
    const h = hydroOf(S);
    for (const r of h.rivers) {
      if (!r || !Array.isArray(r.pts) || r.pts.length < 2) continue;
      if ((r.a === a && r.b === b) || (r.a === b && r.b === a)) return r;
    }
    return null;
  }
  function hasRiver(S, a, b) { return !!riverBetween(S, a, b); }
  function riverCrossingFactor(S, a, b) { return hasRiver(S, a, b) ? T.river.moveCostMult : 1; }
  function riverAttackMult(S, fromProvinceId, targetProvinceId) {
    return hasRiver(S, fromProvinceId, targetProvinceId) ? T.river.attackMult : 1;
  }
  function hasLake(S, provinceId) {
    return hydroOf(S).lakes.some(l => l && l.provinceId === provinceId && Array.isArray(l.poly) && l.poly.length >= 3);
  }
  function lakeOrgBonus(S, provinceId) { return hasLake(S, provinceId) ? T.lake.orgRecoveryPerDay : 0; }
  function lakeSupplyMult(S, provinceId) { return hasLake(S, provinceId) ? T.lake.supplyDemandMult : 1; }

  function effectLines(key) {
    const k = keyOf(key);
    const d = TYPES[k];
    const lines = [];
    lines.push(`行军耗时 ×${d.moveCost}`);
    lines.push(`战斗宽度 ${d.width}` + (d.defenseBonus ? ` · 守方防御 +${Math.round(d.defenseBonus * 100)}%` : ''));
    for (const g of GROUPS) {
      if (d.attackMod && d.attackMod[g]) lines.push(`${GROUP_LABEL[g]}进攻 ${d.attackMod[g] > 0 ? '+' : '−'}${Math.abs(Math.round(d.attackMod[g] * 100))}%`);
      if (d.moveByGroup && d.moveByGroup[g] && d.moveByGroup[g] !== 1) lines.push(`${GROUP_LABEL[g]}行军耗时 ×${d.moveByGroup[g]}`);
      if (d.defenseMod && d.defenseMod[g]) lines.push(`${GROUP_LABEL[g]}防御 +${Math.round(d.defenseMod[g] * 100)}%`);
    }
    if (d.supplyCost && d.supplyCost !== 1) lines.push(`补给消耗 ${d.supplyCost > 1 ? '+' : '−'}${Math.abs(Math.round((d.supplyCost - 1) * 100))}%`);
    if (d.orgRecoveryMult !== 1) lines.push(`每日组织恢复 ${d.orgRecoveryMult > 1 ? '+' : '−'}${Math.abs(Math.round((1 - d.orgRecoveryMult) * 100))}%`);
    return lines;
  }
  function catalog() {
    return T.order.map(k => ({ key: k, label: TYPES[k].label, desc: TYPES[k].desc, effects: effectLines(k) }));
  }

  IA.sim.terrain = Object.freeze({
    ORDER: T.order, TYPES, GROUPS, GROUP_LABEL, RIVER: T.river, LAKE: T.lake,
    def, keyOf, label, describe, width, defenseBonus, supplyCost, orgRecoveryMult,
    unitGroup, moveCost, attackMod, defenseMod, moveMod,
    hydroOf, riverBetween, hasRiver, riverCrossingFactor, riverAttackMult,
    hasLake, lakeOrgBonus, lakeSupplyMult, effectLines, catalog
  });
})(typeof window !== 'undefined' ? window : globalThis);
