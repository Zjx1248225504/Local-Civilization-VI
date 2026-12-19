/* Iron Atlas · B4 军工生产规则（纯函数，无 DOM/存储/系统时钟）
 * 5 条固定产线（步兵装备/支援装备/火炮/轻型装甲/运输车）由军用工厂分配；
 * 每日按 效率×工厂数×单厂产出×(1+工厂产出修正) 计算潜在产出，按资源配方计算需求与库存覆盖，
 * 覆盖不足时按比例缩减实际产出且不消耗超过库存的资源；资源耗尽时产线停摆（产出 0）。
 * 持续生产使效率每日 +efficiencyGainPerDay（受有效上限限制；有效上限=上限×资源覆盖），
 * 撤回全部工厂后效率重置为基础效率；装备产出进入国家共享装备库存。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.production || !IA.sim.politics || !IA.sim.construction || !IA.sim.resources) return;
  const rules = IA.data.rules;
  const R = rules.production;
  const RR = rules.resources;
  const politics = IA.sim.politics;
  const construction = IA.sim.construction;
  const resources = IA.sim.resources;
  const clamp = IA.core.util.clamp;

  function roundTo(v, digits) {
    const p = Math.pow(10, digits == null ? 6 : digits);
    const r = Math.round((v + Number.EPSILON) * p) / p;
    return Object.is(r, -0) ? 0 : r;
  }
  function countryOf(S, countryId) {
    if (!S || !Array.isArray(S.countries)) return null;
    return S.countries.find(c => c.id === countryId) || null;
  }
  function lineDef(lineId) { return R.lines[lineId] || null; }
  function totalMilitaryFactories(S, countryId) {
    let n = 0;
    for (const r of construction.regionsOf(S, countryId)) n += r.militaryFactories;
    return n;
  }
  function assignedTotal(country) {
    return (country.production && Array.isArray(country.production.lines) ? country.production.lines : [])
      .reduce((sum, l) => sum + l.factories, 0);
  }
  function baseEfficiencyCap(country) {
    const mods = politics.combinedModifiers(country);
    const outMult = mods.factoryOutputMult || 0;
    return clamp(R.baseEfficiencyCap + Math.round(outMult * 100), R.baseEfficiency, R.maxEfficiency);
  }

  function computeLine(country, line, def, totalMil, mods, stock, totalAssigned) {
    const factories = line.factories;
    const outputMult = mods.factoryOutputMult || 0;
    const capBase = baseEfficiencyCap(country);
    const desiredOutput = factories > 0
      ? Math.max(0, Math.floor(factories * def.outputPerFactory * (line.efficiency / 100) * (1 + outputMult) + 1e-9))
      : 0;
    const needFactor = line.id === 'armor' ? Math.max(0.5, 1 + (mods.armorProductionCostMult || 0)) : 1;
    const needed = {}, shortage = {}, consumption = {};
    for (const r of RR.ids) {
      const rec = def.recipe[r] || 0;
      needed[r] = desiredOutput > 0 && rec > 0 ? Math.max(1, Math.round(desiredOutput * rec * needFactor + 1e-9)) : 0;
      shortage[r] = 0;
      consumption[r] = 0;
    }
    let coverage = 1;
    if (desiredOutput > 0) {
      for (const r of RR.ids) {
        const need = needed[r];
        if (need <= 0) continue;
        const avail = Math.max(0, Number(stock[r]) || 0);
        const cov = avail <= 0 ? 0 : Math.min(1, avail / need);
        if (cov < coverage) coverage = cov;
        shortage[r] = Math.max(0, Math.ceil(need - avail - 1e-9));
      }
    }
    const actualOutput = desiredOutput > 0 ? Math.max(0, Math.min(desiredOutput, Math.floor(desiredOutput * coverage + 1e-9))) : 0;
    for (const r of RR.ids) {
      const rec = def.recipe[r] || 0;
      if (actualOutput > 0 && rec > 0) {
        const avail = Math.max(0, Number(stock[r]) || 0);
        consumption[r] = Math.min(avail, Math.max(1, Math.round(actualOutput * rec * needFactor + 1e-9)));
      }
    }
    const hasShortage = Object.values(shortage).some(v => v > 0);
    const effectiveCap = desiredOutput > 0 && coverage < 1 - 1e-9
      ? Math.max(R.baseEfficiency, Math.floor(capBase * coverage + 1e-9))
      : capBase;
    const halted = factories > 0 && desiredOutput > 0 && actualOutput === 0 && coverage <= 1e-12;
    const projectedEfficiency = factories <= 0
      ? R.baseEfficiency
      : (actualOutput > 0 ? Math.min(effectiveCap, Math.min(R.maxEfficiency, line.efficiency + R.efficiencyGainPerDay)) : line.efficiency);
    return {
      lineId: line.id, label: def.label, equipmentLabel: def.equipmentLabel, desc: def.desc,
      factories, totalMilitaryFactories: totalMil, assignedTotal: totalAssigned,
      unassignedMilitaryFactories: Math.max(0, totalMil - totalAssigned),
      efficiency: line.efficiency, efficiencyCap: effectiveCap, baseEfficiencyCap: capBase,
      gainPerDay: R.efficiencyGainPerDay, outputPerFactory: def.outputPerFactory, outputMult,
      recipe: def.recipe, needFactor, desiredOutput, actualOutput, coverage, needed, consumption,
      shortage, hasShortage, halted, idle: factories <= 0,
      projectedEfficiency, equipmentStock: (country.equipment && country.equipment[line.id]) || 0,
      totalProduced: line.producedTotal || 0
    };
  }

  function lineStatus(S, countryId, lineId, stockOverride) {
    const country = countryOf(S, countryId);
    if (!country || !country.production) return null;
    const line = country.production.lines.find(l => l.id === lineId);
    const def = lineDef(lineId);
    if (!line || !def) return null;
    const totalMil = totalMilitaryFactories(S, countryId);
    const totalAssigned = assignedTotal(country);
    const mods = politics.combinedModifiers(country);
    return computeLine(country, line, def, totalMil, mods, stockOverride || country.resources, totalAssigned);
  }

  function forecast(S, countryId) {
    const country = countryOf(S, countryId);
    if (!country || !country.production) return null;
    const totalMil = totalMilitaryFactories(S, countryId);
    const totalAssigned = assignedTotal(country);
    const unassigned = Math.max(0, totalMil - totalAssigned);
    const mods = politics.combinedModifiers(country);
    const income = resources.incomeFor(S, countryId);
    const tempStock = {};
    for (const r of RR.ids) tempStock[r] = Math.min(RR.maxStock, Math.max(0, Number(country.resources[r]) || 0) + income[r]);
    const consumption = {}, output = {};
    for (const r of RR.ids) consumption[r] = 0;
    const lines = [];
    const shortLines = [];
    const shortageResources = new Set();
    for (const line of country.production.lines) {
      const def = lineDef(line.id);
      if (!def) continue;
      const status = computeLine(country, line, def, totalMil, mods, tempStock, totalAssigned);
      for (const r of RR.ids) {
        tempStock[r] = Math.max(0, tempStock[r] - status.consumption[r]);
        consumption[r] += status.consumption[r];
      }
      output[line.id] = status.actualOutput;
      if (line.factories > 0 && (status.coverage < 1 - 1e-9 || status.halted || status.hasShortage)) {
        shortLines.push(line.id);
        for (const r of RR.ids) if (status.shortage[r] > 0) shortageResources.add(r);
      }
      lines.push(status);
    }
    const net = {};
    for (const r of RR.ids) net[r] = income[r] - consumption[r];
    return {
      lines, consumption, income, net, output, totalMilitaryFactories: totalMil,
      assignedTotal: totalAssigned, unassignedMilitaryFactories: unassigned,
      shortLines, shortageResources: [...shortageResources]
    };
  }

  function settleDaily(S) {
    const events = [];
    if (!S || !Array.isArray(S.countries)) return events;
    const day = politics.dayNumber(S.clock);
    for (const country of S.countries) {
      if (!country.production || !Array.isArray(country.production.lines)) continue;
      const totalMil = totalMilitaryFactories(S, country.id);
      const totalAssigned = assignedTotal(country);
      const mods = politics.combinedModifiers(country);
      const linesOut = [];
      let anyActive = false;
      for (const line of country.production.lines) {
        const def = lineDef(line.id);
        if (!def) continue;
        if (line.factories <= 0) {
          line.efficiency = R.baseEfficiency; // 空闲/撤回：效率回到基础值，等待重新爬升
          continue;
        }
        anyActive = true;
        const status = computeLine(country, line, def, totalMil, mods, country.resources, totalAssigned);
        for (const r of RR.ids) {
          const use = Math.min(Math.max(0, Number(country.resources[r]) || 0), status.consumption[r]);
          country.resources[r] = Math.max(0, (Number(country.resources[r]) || 0) - use);
        }
        const before = line.efficiency;
        const produced = status.actualOutput;
        if (produced > 0) {
          country.equipment[line.id] = Math.min(R.maxEquipmentStock, (Number(country.equipment[line.id]) || 0) + produced);
          line.producedTotal = (line.producedTotal || 0) + produced;
        }
        line.efficiency = status.projectedEfficiency;
        if (S.stats) S.stats.equipmentProduced = (S.stats.equipmentProduced || 0) + produced;
        linesOut.push({
          lineId: line.id, label: def.label, factories: line.factories,
          efficiencyBefore: before, efficiencyAfter: line.efficiency, efficiencyCap: status.efficiencyCap,
          desiredOutput: status.desiredOutput, actualOutput: produced, coverage: roundTo(status.coverage, 4),
          consumed: { ...status.consumption }, shortage: { ...status.shortage }, halted: status.halted,
          equipmentStock: country.equipment[line.id] || 0
        });
      }
      if (anyActive) events.push({ type: 'production.daily', clock: S.clock, day, countryId: country.id, lines: linesOut });
    }
    return events;
  }

  IA.sim.production = Object.freeze({
    lineDef, lineOrder: R.lineOrder, totalMilitaryFactories, assignedTotal,
    baseEfficiencyCap, lineStatus, forecast, settleDaily
  });
})(typeof window !== 'undefined' ? window : globalThis);
