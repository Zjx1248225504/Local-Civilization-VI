/* Iron Atlas · B3 战略资源规则（纯函数，无 DOM/存储/系统时钟）
 * 4 种资源：钢铁/燃料/橡胶/稀有金属；日产出来自本国控制省区的资源标记与资源丰度系数；
 * 库存有上限且不为负；低于警戒线标记短缺预警（B4 军工会消费库存并按覆盖比例缩放产出）。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules) return;
  const R = IA.data.rules.resources;

  function countryOf(S, countryId) {
    if (!S || !Array.isArray(S.countries)) return null;
    return S.countries.find(c => c.id === countryId) || null;
  }
  function richnessKey(S) {
    const key = S && S.worldConfig ? S.worldConfig.resource : 'standard';
    return R.richnessMultiplier[key] !== undefined ? key : 'standard';
  }
  function richnessOf(S) { return R.richnessMultiplier[richnessKey(S)]; }
  function ownedProvinces(S, countryId) {
    if (!S || !Array.isArray(S.provinces)) return [];
    return S.provinces.filter(p => p.owner === countryId && p.controller === countryId);
  }
  function incomeFor(S, countryId) {
    const income = {};
    for (const id of R.ids) income[id] = 0;
    if (!countryOf(S, countryId)) return income;
    const counts = {};
    for (const p of ownedProvinces(S, countryId)) {
      if (R.ids.includes(p.resource)) counts[p.resource] = (counts[p.resource] || 0) + 1;
    }
    const mult = richnessOf(S);
    for (const id of R.ids) {
      // baseYield * mult：当前表 base=2 与 mult 0.5/1/2 相乘为整数；向下取整保持确定性。
      income[id] = Math.floor((counts[id] || 0) * R.baseYieldPerProvince * mult + 1e-9);
    }
    return income;
  }
  function settleDaily(S) {
    if (!S || !Array.isArray(S.countries)) return;
    for (const c of S.countries) {
      if (!c.resources) continue;
      const income = incomeFor(S, c.id);
      for (const id of R.ids) {
        const cur = Math.max(0, Number(c.resources[id]) || 0);
        c.resources[id] = Math.min(R.maxStock, cur + income[id]);
      }
    }
  }
  function status(S, countryId) {
    const c = countryOf(S, countryId);
    if (!c) return null;
    const key = richnessKey(S);
    const income = incomeFor(S, countryId);
    const stock = {}, thresholds = {}, lowStock = {}, projected = {};
    const shortage = [], depleted = [];
    for (const id of R.ids) {
      const cur = Math.max(0, Number(c.resources && c.resources[id]) || 0);
      stock[id] = cur;
      thresholds[id] = R.lowStockThreshold[id] || 0;
      projected[id] = Math.min(R.maxStock, cur + income[id]);
      lowStock[id] = cur < thresholds[id];
      if (lowStock[id]) shortage.push(id);
      if (cur <= 0) depleted.push(id);
    }
    return {
      countryId, richnessKey: key, richnessLabel: R.richnessLabels[key], multiplier: richnessOf(S),
      income, stock, projected, cap: R.maxStock, thresholds, lowStock, shortage, depleted
    };
  }

  IA.sim.resources = Object.freeze({ richnessKey, richnessOf, incomeFor, settleDaily, status });
})(typeof window !== 'undefined' ? window : globalThis);
