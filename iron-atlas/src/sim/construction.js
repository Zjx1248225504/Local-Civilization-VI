/* Iron Atlas · B3 建造规则（纯函数，无 DOM/存储/系统时钟）
 * 民用工厂提供每日建造点；队列按顺序消耗（跳过暂停项），逐项完成；
 * 6 类项目：民用工厂/军用工厂/基础设施（地区），铁路/要塞/补给枢纽（省区）。
 * 取消返还已投入建造点的 refundRatio；加入校验预留队列中已占用的槽位/等级。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.construction || !IA.sim.politics) return;
  const R = IA.data.rules.construction;
  const politics = IA.sim.politics;
  const LOG_LIMIT = 200;

  function roundTo(v, digits) {
    const p = Math.pow(10, digits == null ? 3 : digits);
    const r = Math.round((v + Number.EPSILON) * p) / p;
    return Object.is(r, -0) ? 0 : r;
  }
  function countryOf(S, countryId) {
    if (!S || !Array.isArray(S.countries)) return null;
    return S.countries.find(c => c.id === countryId) || null;
  }
  function findRegion(S, regionId) {
    if (!S || !Array.isArray(S.regions)) return null;
    return S.regions.find(r => r.id === regionId) || null;
  }
  function findProvince(S, provinceId) {
    if (!S || !Array.isArray(S.provinces)) return null;
    return S.provinces.find(p => p.id === provinceId) || null;
  }
  function regionsOf(S, countryId) {
    if (!S || !Array.isArray(S.regions)) return [];
    return S.regions.filter(r => r.owner === countryId);
  }
  function buildingDef(type) { return R.buildings[type] || null; }
  function regionLabel(S, region) {
    if (!region) return '未知地区';
    const provinces = region.provinceIds.map(id => findProvince(S, id)).filter(Boolean);
    const cap = provinces.find(p => p.capital);
    if (cap) return cap.name + '首都区';
    return (provinces[0] ? provinces[0].name : '无名') + '地区';
  }
  function projectLabel(S, project) {
    if (!project) return '—';
    const def = buildingDef(project.type);
    const label = def ? def.label : project.type;
    if (def && def.scope === 'region') return label + ' · ' + regionLabel(S, findRegion(S, project.target));
    const p = findProvince(S, project.target);
    return label + ' · ' + (p ? p.name : project.target);
  }
  function plannedCount(country, type, target) {
    let n = 0;
    for (const p of country.construction.queue) if (p.type === type && p.target === target) n++;
    return n;
  }
  function plannedFactoryCount(country, regionId) {
    let n = 0;
    for (const p of country.construction.queue) {
      if ((p.type === 'civilianFactory' || p.type === 'militaryFactory') && p.target === regionId) n++;
    }
    return n;
  }
  function hasNetworkNeighbour(S, province, countryId) {
    for (const nbId of province.adjacent || []) {
      const nb = findProvince(S, nbId);
      if (nb && nb.owner === countryId && (nb.capital || nb.hub || nb.rail)) return true;
    }
    return false;
  }

  function statusProjectAdd(S, countryId, type, target) {
    const country = countryOf(S, countryId);
    const def = buildingDef(type);
    if (!country) return { available: false, code: 'country', reason: '国家不存在', cost: 0 };
    if (!def) return { available: false, code: 'building.unknown', reason: '未知建造项目', cost: 0 };
    const base = { type, target, label: def.label, scope: def.scope, cost: 0, targetLabel: '' };
    if (!country.construction || !Array.isArray(country.construction.queue)) {
      return { ...base, available: false, code: 'construction.invalid', reason: '缺少建造状态' };
    }
    if (country.construction.queue.length >= R.maxQueueLength) {
      return { ...base, available: false, code: 'queue_full', reason: `建造队列已满（${R.maxQueueLength} 项）` };
    }
    if (def.scope === 'region') {
      const region = findRegion(S, target);
      if (!region || region.owner !== countryId) {
        return { ...base, available: false, code: 'target.invalid', reason: '需要选择己方地区' };
      }
      base.targetLabel = regionLabel(S, region);
      if (type === 'civilianFactory' || type === 'militaryFactory') {
        const used = region.civilianFactories + region.militaryFactories + plannedFactoryCount(country, region.id);
        if (used >= region.factorySlots) {
          return { ...base, available: false, code: 'region.slots_full', reason: `地区工厂槽已满（${used} / ${region.factorySlots}）` };
        }
        return { ...base, available: true, code: 'ok', cost: def.cost, reason: `可加入队列（${def.cost} 建造点；工厂槽 ${used + 1}/${region.factorySlots}）` };
      }
      if (type === 'infrastructure') {
        const queued = plannedCount(country, 'infrastructure', region.id);
        const nextIndex = region.infrastructure + queued;
        if (nextIndex >= R.maxInfrastructure) {
          return { ...base, available: false, code: 'region.max_level', reason: `基础设施已达上限（${R.maxInfrastructure} 级）` };
        }
        const cost = def.costs[nextIndex];
        return { ...base, available: true, code: 'ok', cost, reason: `可加入队列（${cost} 建造点；升至 ${nextIndex + 1} 级）` };
      }
      return { ...base, available: false, code: 'building.unknown', reason: '未知地区项目' };
    }
    // province-level
    const province = findProvince(S, target);
    if (!province || province.owner !== countryId) {
      return { ...base, available: false, code: 'target.invalid', reason: '需要选择己方省区' };
    }
    base.targetLabel = province.name;
    if (type === 'railway') {
      if (province.rail) return { ...base, available: false, code: 'province.rail_built', reason: '该省区已建有铁路' };
      if (plannedCount(country, 'railway', target) > 0) return { ...base, available: false, code: 'province.rail_queued', reason: '该省区铁路已在队列中' };
      if (!hasNetworkNeighbour(S, province, countryId)) {
        return { ...base, available: false, code: 'province.disconnected', reason: '需与首都、补给枢纽或已建铁路相邻' };
      }
      return { ...base, available: true, code: 'ok', cost: def.cost, reason: `可加入队列（${def.cost} 建造点）` };
    }
    if (type === 'fort') {
      const queued = plannedCount(country, 'fort', target);
      const level = province.fort + queued;
      if (level >= R.maxFort) return { ...base, available: false, code: 'province.max_level', reason: `要塞已达上限（${R.maxFort} 级）` };
      const cost = def.costs[level];
      return { ...base, available: true, code: 'ok', cost, reason: `可加入队列（${cost} 建造点；升至 ${level + 1} 级）` };
    }
    if (type === 'supplyHub') {
      if (province.hub) return { ...base, available: false, code: 'province.hub_built', reason: '该省区已有补给枢纽或首都补给源' };
      if (plannedCount(country, 'supplyHub', target) > 0) return { ...base, available: false, code: 'province.hub_queued', reason: '该省区补给枢纽已在队列中' };
      return { ...base, available: true, code: 'ok', cost: def.cost, reason: `可加入队列（${def.cost} 建造点）` };
    }
    return { ...base, available: false, code: 'building.unknown', reason: '未知省区项目' };
  }

  function dailyPool(S, countryId) {
    const country = countryOf(S, countryId);
    if (!country) return null;
    let civ = 0, mil = 0;
    for (const region of regionsOf(S, countryId)) {
      civ += region.civilianFactories;
      mil += region.militaryFactories;
    }
    const mods = politics.combinedModifiers(country);
    const speedMult = mods.constructionSpeedMult || 0;
    const pool = Math.max(0, roundTo(civ * R.pointsPerCivilianFactory * (1 + speedMult), 2));
    return {
      civilianFactories: civ, militaryFactories: mil,
      basePoints: civ * R.pointsPerCivilianFactory,
      constructionSpeedMult: speedMult, pool
    };
  }

  function efficiency(S, project) {
    const def = buildingDef(project.type);
    let region = null;
    if (def && def.scope === 'region') region = findRegion(S, project.target);
    else {
      const p = findProvince(S, project.target);
      region = p ? findRegion(S, p.regionId) : null;
    }
    const level = region ? region.infrastructure : 0;
    return roundTo(1 + level * R.infraSpeedBonus, 4);
  }

  function applyCompletion(S, country, project, events) {
    const def = buildingDef(project.type);
    if (!def) return;
    let targetLabel = '';
    if (def.scope === 'region') {
      const region = findRegion(S, project.target);
      if (!region) return;
      targetLabel = regionLabel(S, region);
      if (project.type === 'civilianFactory') region.civilianFactories += 1;
      else if (project.type === 'militaryFactory') region.militaryFactories += 1;
      else if (project.type === 'infrastructure') region.infrastructure = Math.min(R.maxInfrastructure, region.infrastructure + 1);
      else return;
    } else {
      const province = findProvince(S, project.target);
      if (!province) return;
      targetLabel = province.name;
      if (project.type === 'railway') province.rail = true;
      else if (project.type === 'fort') province.fort = Math.min(R.maxFort, province.fort + 1);
      else if (project.type === 'supplyHub') province.hub = true;
      else return;
    }
    if (S.stats) S.stats.buildingsCompleted = (S.stats.buildingsCompleted || 0) + 1;
    const day = politics.dayNumber(S.clock);
    const ev = {
      type: 'construction.completed', clock: S.clock, day, countryId: country.id,
      projectId: project.id, buildingType: project.type, label: projectLabel(S, project),
      target: project.target, targetLabel, cost: project.cost
    };
    events.push(ev);
    if (Array.isArray(S.log)) {
      S.log.push({ clock: S.clock, day, type: 'construction.completed', countryId: country.id, projectId: project.id, buildingType: project.type, target: project.target });
      if (S.log.length > LOG_LIMIT) S.log.splice(0, S.log.length - LOG_LIMIT);
    }
  }

  function settleDaily(S) {
    const events = [];
    if (!S || !Array.isArray(S.countries)) return events;
    for (const country of S.countries) {
      const c = country.construction;
      if (!c || !Array.isArray(c.queue)) continue;
      const poolInfo = dailyPool(S, country.id);
      if (!poolInfo) continue;
      const creditStart = Math.max(0, Number(c.credit) || 0);
      let budget = poolInfo.pool + creditStart;
      let spent = 0;
      if (c.queue.length && budget > 1e-9) {
        let i = 0;
        while (i < c.queue.length && budget > 1e-9) {
          const project = c.queue[i];
          if (project.paused) { i++; continue; }
          const eff = efficiency(S, project);
          const need = Math.max(0, project.cost - project.applied);
          const requiredBudget = need / eff;
          if (requiredBudget <= budget + 1e-9) {
            budget = Math.max(0, budget - requiredBudget);
            spent += requiredBudget;
            project.applied = project.cost;
            c.queue.splice(i, 1);
            applyCompletion(S, country, project, events);
          } else {
            project.applied = roundTo(Math.min(project.cost, project.applied + budget * eff), 4);
            spent += budget;
            budget = 0;
            i++;
          }
        }
      }
      c.credit = roundTo(Math.max(0, creditStart - spent), 2);
    }
    return events;
  }

  IA.sim.construction = Object.freeze({
    buildingDef, buildingOrder: R.buildingOrder, regionLabel, projectLabel,
    findRegion, findProvince, regionsOf, plannedCount, plannedFactoryCount,
    statusProjectAdd, dailyPool, efficiency, settleDaily
  });
})(typeof window !== 'undefined' ? window : globalThis);
