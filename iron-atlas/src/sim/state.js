/* Iron Atlas · B2/B3 运行状态 S 的创建、校验与克隆（可 JSON 序列化，唯一局面事实源）
 * B2：政治/法案/RNG/时钟；B3：省区/地区与设施、科研槽与完成态、建造队列、战略资源库存。
 * 不读取 DOM/系统时间/存储。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.research || !IA.data.rules.resources || !IA.data.rules.construction || !IA.data.rules.production || !IA.data.rules.recruitment || !IA.data.rules.operations || !IA.data.rules.combat || !IA.sim.recruitment || !IA.core || !IA.core.rng || !IA.core.util) return;
  const rules = IA.data.rules;
  const RR = rules.resources;
  const CR = rules.construction;
  const RSR = rules.research;
  const RPR = rules.production;
  const RC = rules.recruitment;
  const OP = rules.operations;
  const CB = rules.combat;
  const recruitment = IA.sim.recruitment;
  const rng = IA.core.rng;
  const clamp = IA.core.util.clamp;
  const RESOURCES = RR.ids;

  function compareId(a, b) {
    const na = parseInt(String(a).replace(/^\D+/, ''), 10);
    const nb = parseInt(String(b).replace(/^\D+/, ''), 10);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  }

  function buildMapState(activeWorld, countries) {
    const activeById = new Map(activeWorld.provinces.map(p => [p.id, p]));
    const provinces = activeWorld.provinces.map(p => {
      const ownerC = countries[p.owner];
      const ctrlC = countries[p.controller] || ownerC;
      if (!ownerC) throw new Error('state.create: invalid province owner ' + p.owner);
      const adj = Array.isArray(activeWorld.adjacency && activeWorld.adjacency[p.id])
        ? activeWorld.adjacency[p.id].filter(id => activeById.has(id)).slice().sort(compareId) : [];
      return {
        id: p.id, name: p.name, owner: ownerC.id, controller: ctrlC.id,
        resource: RESOURCES.includes(p.resource) ? p.resource : 'none',
        terrain: p.terrain, capital: !!p.capital, regionId: null,
        rail: false,
        fort: clamp(Math.round(Number(p.fort) || 0), 0, CR.maxFort),
        hub: !!(p.capital || p.hub),
        vp: clamp(Math.round(Number(p.vp) || 1), 1, 5),
        adjacent: adj
      };
    });
    const provById = new Map(provinces.map(p => [p.id, p]));
    const regions = [];
    for (const c of countries) {
      const owned = provinces.filter(p => p.owner === c.id).sort((a, b) => compareId(a.id, b.id));
      if (!owned.length) continue;
      const unassigned = new Set(owned.map(p => p.id));
      const starts = [];
      if (c.capital && unassigned.has(c.capital)) starts.push(c.capital);
      for (const p of owned) if (!starts.includes(p.id)) starts.push(p.id);
      for (const startId of starts) {
        if (!unassigned.has(startId) || !provById.has(startId)) continue;
        const chunk = [startId];
        unassigned.delete(startId);
        for (let i = 0; i < chunk.length && chunk.length < CR.regionSize; i++) {
          const cur = provById.get(chunk[i]);
          for (const nbId of cur.adjacent) {
            if (!unassigned.has(nbId)) continue;
            const nb = provById.get(nbId);
            if (!nb || nb.owner !== c.id) continue;
            if (chunk.length >= CR.regionSize) break;
            unassigned.delete(nbId);
            chunk.push(nbId);
          }
        }
        const id = 'r' + (regions.length + 1);
        const containsCapital = !!c.capital && chunk.includes(c.capital);
        const region = {
          id, owner: c.id, provinceIds: chunk.slice().sort(compareId),
          factorySlots: CR.factorySlotsPerRegion,
          civilianFactories: containsCapital ? 2 : 1,
          militaryFactories: containsCapital ? 1 : 0,
          infrastructure: 0
        };
        for (const pid of chunk) provById.get(pid).regionId = id;
        regions.push(region);
      }
    }
    if (provinces.some(p => !p.regionId)) throw new Error('state.create: province without region');
    return { provinces, regions };
  }

  function create(activeWorld) {
    if (!activeWorld || !activeWorld.meta || activeWorld.meta.source !== 'generated' || !Array.isArray(activeWorld.factions) || activeWorld.factions.length < 2) {
      throw new Error('state.create: generated active world required');
    }
    const config = activeWorld.meta.config || {};
    const countries = activeWorld.factions.map((f, index) => {
      const ideo = rules.ideologies[f.ideologyId];
      if (!ideo) throw new Error('state.create: unknown ideology ' + f.ideologyId);
      const initial = ideo.initial || {};
      const baseSupport = f.support || {};
      const resources = {};
      for (const key of RESOURCES) resources[key] = clamp(Math.round(Number(f.resources && f.resources[key]) || 0), 0, RR.maxStock);
      const laws = {};
      const lawLockedUntil = {};
      for (const category of rules.lawCategories) {
        laws[category] = rules.politics.defaultLaws[category];
        lawLockedUntil[category] = 0;
      }
      const equipment = {};
      const productionLines = [];
      for (const lineId of RPR.lineOrder) {
        equipment[lineId] = 0;
        productionLines.push({ id: lineId, factories: 0, efficiency: RPR.baseEfficiency, producedTotal: 0 });
      }
      return {
        id: String(f.id), name: String(f.name), short: String(f.short || f.name),
        role: index === 0 ? 'player' : 'ai',
        ideologyId: f.ideologyId, ideology: f.ideology,
        ruler: f.ruler, rulerTitle: f.rulerTitle || f.ruler,
        parties: Array.isArray(f.parties) ? f.parties.slice() : [],
        color: f.color, capital: f.capital, provinceCount: f.provinceCount,
        pp: Math.max(0, Math.round((Number(f.pp) || 0) + (initial.pp || 0))),
        stability: clamp(Math.round((Number(baseSupport.stability) || 0) + (initial.stability || 0)), 0, 100),
        warSupport: clamp(Math.round((Number(baseSupport.warSupport) || 0) + (initial.warSupport || 0)), 0, 100),
        ppAcc: 0, stabilityAcc: 0, warSupportAcc: 0,
        laws, lawLockedUntil,
        atWar: false,
        capitulated: false,
        eventFlags: [],
        resources,
        research: { slots: RSR.initialSlots, active: [], completed: [] },
        construction: { queue: [], credit: 0, nextId: 1 },
        equipment,
        production: { lines: productionLines },
        templates: RC.defaultTemplates.map(t => ({ id: t.id, version: 1, name: t.name, battalions: t.battalions.slice(), supports: t.supports.slice(), createdDay: 1 })),
        training: { queue: [], nextId: 1 },
        divisions: [],
        nextDivisionId: 1,
        nextTemplateSeq: 1,
        armies: [],
        nextArmyId: 3,
        manpower: 0,
        manpowerMax: 0
      };
    });
    const mapState = buildMapState(activeWorld, countries);
    const S = {
      schemaVersion: 1,
      rulesVersion: rules.version,
      status: 'playing',
      worldId: activeWorld.meta.id,
      worldConfig: { ...config },
      playerId: countries[0].id,
      clock: rules.calendar.startHour,
      speed: 0,
      rng: rng.create(`sim:${activeWorld.meta.id}:${config.seed}:${countries[0].id}`),
      countries,
      provinces: mapState.provinces,
      regions: mapState.regions,
      log: [],
      battles: [],
      nextBattleId: 1,
      supply: { clock: null, provinces: {}, countries: {} },
      events: { pending: [], history: [], triggered: [] },
      ai: { lastDay: 0, actions: [] },
      result: null,
      stats: { daysElapsed: 0, lawsEnacted: 0, techsStarted: 0, techsCompleted: 0, buildingsCompleted: 0, projectsCanceled: 0, equipmentProduced: 0, divisionsTrained: 0, divisionsUpgraded: 0, trainingCanceled: 0, battlesStarted: 0, battlesWon: 0, provincesCaptured: 0, divisionsEliminated: 0, countriesCapitulated: 0 }
    };
    // B5/B6：初始人力池、各势力集团军与开局师（来自生成世界初始兵牌；满编、不消耗库存）
    const counters = Array.isArray(activeWorld.counters) ? activeWorld.counters : [];
    for (let i = 0; i < countries.length; i++) {
      const c = countries[i];
      const ownProvinces = S.provinces.filter(p => p.controller === c.id).sort((a, b) => compareId(a.id, b.id));
      const capId = ownProvinces.some(p => p.id === c.capital) ? c.capital : (ownProvinces[0] ? ownProvinces[0].id : c.capital);
      const secondary = ownProvinces.find(p => p.id !== capId) || null;
      if (i === 0 && Array.isArray(activeWorld.armies) && activeWorld.armies.length) {
        for (const a of activeWorld.armies) {
          if (!a || typeof a.id !== 'string') continue;
          const hq = S.provinces.find(p => p.id === a.hq);
          c.armies.push({
            id: a.id, name: String(a.name || a.id), hqProvinceId: hq && hq.controller === c.id ? hq.id : capId,
            front: null, plan: null
          });
        }
      }
      if (!c.armies.length) {
        c.armies.push({ id: 'army-1', name: '第1集团军', hqProvinceId: capId, front: null, plan: null });
        c.armies.push({ id: 'army-2', name: '第2集团军', hqProvinceId: secondary ? secondary.id : capId, front: null, plan: null });
      }
      let maxArmy = 0;
      for (const a of c.armies) {
        const m = /^army-(\d+)$/.exec(a.id);
        if (m) maxArmy = Math.max(maxArmy, Number(m[1]));
      }
      c.nextArmyId = Math.max(3, maxArmy + 1);
      recruitment.syncManpowerMax(S, c);
      const tpl = recruitment.latestTemplate(c, RC.defaultDivisionTemplate) || c.templates[0];
      const stats = recruitment.templateStats(c, tpl);
      if (!tpl || !stats) continue;
      for (const counter of counters) {
        if (!counter || counter.faction !== i) continue;
        const prov = S.provinces.find(p => p.id === counter.province);
        const provinceId = prov && prov.controller === c.id ? prov.id : c.capital;
        let armyId = null;
        if (i === 0 && Array.isArray(activeWorld.armies) && activeWorld.armies.some(a => a.id === counter.army)) armyId = counter.army;
        else {
          const m = /-a(\d+)$/.exec(String(counter.army || ''));
          const candidate = m ? 'army-' + m[1] : null;
          armyId = candidate && c.armies.some(a => a.id === candidate) ? candidate : (c.armies[0] ? c.armies[0].id : null);
        }
        const count = Math.max(1, Number.isFinite(counter.count) ? Math.round(counter.count) : 1);
        for (let k = 0; k < count; k++) {
          const idNum = c.nextDivisionId++;
          c.divisions.push({
            id: 'd' + idNum, name: `${tpl.name} ${idNum}`,
            templateId: tpl.id, templateVersion: tpl.version,
            provinceId, armyId,
            manpower: stats.manpower, equipment: { ...stats.equipment },
            org: Math.min(RC.maxOrg, stats.org),
            order: null
          });
        }
      }
    }
    const check = validate(S);
    if (!check.ok) {
      const err = new Error('state.create: invalid state (' + check.errors.join(',') + ')');
      err.code = 'state_invalid'; err.details = check.errors;
      throw err;
    }
    if (IA.sim.supply && typeof IA.sim.supply.refresh === 'function') IA.sim.supply.refresh(S, { silent: true });
    return S;
  }

  function findLaw(category, lawId) {
    const list = rules.laws[category];
    return list ? list.find(l => l.id === lawId) || null : null;
  }
  function findTech(techId) {
    return RSR.techs.find(t => t.id === techId) || null;
  }

  function validate(S) {
    const errors = [];
    if (!S || typeof S !== 'object') return { ok: false, errors: ['shape'] };
    if (S.schemaVersion !== 1) errors.push('schemaVersion');
    if (typeof S.rulesVersion !== 'string') errors.push('rulesVersion');
    if (S.status !== 'playing' && S.status !== 'finished') errors.push('status');
    if (!Number.isInteger(S.clock) || S.clock < 0) errors.push('clock');
    if (!Number.isInteger(S.speed) || S.speed < 0 || S.speed > 5) errors.push('speed');
    if (!S.worldConfig || typeof S.worldConfig !== 'object') errors.push('worldConfig');
    if (typeof S.playerId !== 'string') errors.push('playerId');
    if (!Array.isArray(S.countries) || S.countries.length < 2) errors.push('countries');
    if (!Array.isArray(S.log)) errors.push('log');
    if (!S.stats || typeof S.stats !== 'object') errors.push('stats');
    try { rng.snapshot(S.rng); } catch (_) { errors.push('rng'); }

    const countryIds = new Set();
    if (Array.isArray(S.countries)) {
      S.countries.forEach((c, i) => {
        if (c && typeof c.id === 'string' && !countryIds.has(c.id)) countryIds.add(c.id);
      });
    }

    // ── provinces ──
    const provById = new Map();
    if (!Array.isArray(S.provinces) || !S.provinces.length) errors.push('provinces');
    else {
      S.provinces.forEach((p, i) => {
        if (!p || typeof p.id !== 'string' || provById.has(p.id)) { errors.push('province.id:' + i); return; }
        provById.set(p.id, p);
        if (typeof p.name !== 'string') errors.push('province.name:' + p.id);
        if (!countryIds.has(p.owner)) errors.push('province.owner:' + p.id);
        if (!countryIds.has(p.controller)) errors.push('province.controller:' + p.id);
        if (![...RESOURCES, 'none'].includes(p.resource)) errors.push('province.resource:' + p.id);
        if (typeof p.regionId !== 'string') errors.push('province.region:' + p.id);
        if (typeof p.capital !== 'boolean' || typeof p.rail !== 'boolean' || typeof p.hub !== 'boolean') errors.push('province.flags:' + p.id);
        if (!Number.isInteger(p.vp) || p.vp < 1 || p.vp > 5) errors.push('province.vp:' + p.id);
        if (!Number.isInteger(p.fort) || p.fort < 0 || p.fort > CR.maxFort) errors.push('province.fort:' + p.id);
        if (!Array.isArray(p.adjacent)) errors.push('province.adjacent:' + p.id);
      });
      for (const p of provById.values()) {
        if (!Array.isArray(p.adjacent)) continue;
        for (const nb of p.adjacent) {
          if (nb === p.id || !provById.has(nb)) { errors.push('province.adjacency:' + p.id); continue; }
          const back = provById.get(nb).adjacent;
          if (!Array.isArray(back) || !back.includes(p.id)) errors.push('province.adjacency.symmetric:' + p.id);
        }
      }
    }

    // ── regions ──
    const regionById = new Map();
    if (!Array.isArray(S.regions) || !S.regions.length) errors.push('regions');
    else {
      S.regions.forEach((r, i) => {
        if (!r || typeof r.id !== 'string' || regionById.has(r.id)) { errors.push('region.id:' + i); return; }
        regionById.set(r.id, r);
        if (!countryIds.has(r.owner)) errors.push('region.owner:' + r.id);
        if (!Array.isArray(r.provinceIds) || !r.provinceIds.length) { errors.push('region.provinces:' + r.id); return; }
        for (const pid of r.provinceIds) {
          const p = provById.get(pid);
          if (!p) { errors.push('region.provinceRef:' + r.id); continue; }
          if (p.regionId !== r.id) errors.push('region.provinceRegion:' + r.id);
          if (p.owner !== r.owner) errors.push('region.provinceOwner:' + r.id);
        }
        if (!Number.isInteger(r.factorySlots) || r.factorySlots < 1) errors.push('region.slots:' + r.id);
        if (!Number.isInteger(r.civilianFactories) || r.civilianFactories < 0) errors.push('region.civ:' + r.id);
        if (!Number.isInteger(r.militaryFactories) || r.militaryFactories < 0) errors.push('region.mil:' + r.id);
        if (Number.isInteger(r.civilianFactories) && Number.isInteger(r.militaryFactories) && Number.isInteger(r.factorySlots)
          && r.civilianFactories + r.militaryFactories > r.factorySlots) errors.push('region.slotsOverflow:' + r.id);
        if (!Number.isInteger(r.infrastructure) || r.infrastructure < 0 || r.infrastructure > CR.maxInfrastructure) errors.push('region.infra:' + r.id);
      });
      for (const p of provById.values()) if (!regionById.has(p.regionId)) errors.push('province.regionRef:' + p.id);
    }

    const milByCountry = new Map();
    if (Array.isArray(S.regions)) {
      for (const r of S.regions) {
        if (r && countryIds.has(r.owner) && Number.isInteger(r.militaryFactories) && r.militaryFactories >= 0) {
          milByCountry.set(r.owner, (milByCountry.get(r.owner) || 0) + r.militaryFactories);
        }
      }
    }

    // ── countries ──
    if (Array.isArray(S.countries)) {
      const ids = new Set();
      S.countries.forEach((c, i) => {
        if (!c || typeof c.id !== 'string' || ids.has(c.id)) errors.push('country.id:' + i); else ids.add(c.id);
        if (!c || !rules.ideologies[c.ideologyId]) errors.push('country.ideology:' + i);
        if (!c || !Number.isInteger(c.pp) || c.pp < 0) errors.push('country.pp:' + i);
        if (!c || !Number.isFinite(c.stability) || c.stability < 0 || c.stability > 100) errors.push('country.stability:' + i);
        if (!c || !Number.isFinite(c.warSupport) || c.warSupport < 0 || c.warSupport > 100) errors.push('country.warSupport:' + i);
        if (!c || !Number.isFinite(c.ppAcc) || !Number.isFinite(c.stabilityAcc) || !Number.isFinite(c.warSupportAcc)) errors.push('country.acc:' + i);
        if (!c || typeof c.atWar !== 'boolean') errors.push('country.atWar:' + i);
        if (!c || !c.laws || !c.lawLockedUntil) {
          errors.push('country.laws:' + i);
        } else {
          for (const category of rules.lawCategories) {
            if (!findLaw(category, c.laws[category])) errors.push('country.law.' + category + ':' + i);
            if (!Number.isInteger(c.lawLockedUntil[category]) || c.lawLockedUntil[category] < 0) errors.push('country.lock.' + category + ':' + i);
          }
        }
        if (!c || !c.resources || !RESOURCES.every(k => Number.isFinite(c.resources[k]) && c.resources[k] >= 0 && c.resources[k] <= RR.maxStock + 1e-6)) {
          errors.push('country.resources:' + i);
        }
        // research
        if (!c || !c.research || !Number.isInteger(c.research.slots) || c.research.slots < 1 || c.research.slots > RSR.maxSlots) {
          errors.push('country.research.slots:' + i);
        } else if (!Array.isArray(c.research.active) || !Array.isArray(c.research.completed)) {
          errors.push('country.research:' + i);
        } else {
          const done = new Set();
          for (const tid of c.research.completed) {
            if (!findTech(tid) || done.has(tid)) errors.push('country.research.completed:' + i);
            done.add(tid);
          }
          if (c.research.active.length > c.research.slots) errors.push('country.research.activeOverflow:' + i);
          const act = new Set();
          for (const item of c.research.active) {
            if (!item || !findTech(item.techId) || done.has(item.techId) || act.has(item.techId)) { errors.push('country.research.active:' + i); continue; }
            act.add(item.techId);
            if (!Number.isFinite(item.progress) || item.progress < 0) errors.push('country.research.progress:' + i);
          }
          for (const tid of c.research.completed) {
            const t = findTech(tid);
            if (t && t.prereq.some(pr => !done.has(pr))) errors.push('country.research.prereq:' + i);
          }
        }
        // construction
        if (!c || !c.construction || !Array.isArray(c.construction.queue) || !Number.isFinite(c.construction.credit) || c.construction.credit < 0 || !Number.isInteger(c.construction.nextId) || c.construction.nextId < 1) {
          errors.push('country.construction:' + i);
        } else {
          if (c.construction.queue.length > CR.maxQueueLength) errors.push('country.construction.queueLength:' + i);
          const projIds = new Set();
          for (const pr of c.construction.queue) {
            if (!pr || typeof pr.id !== 'string' || projIds.has(pr.id)) errors.push('country.construction.projectId:' + i); else projIds.add(pr.id);
            if (!pr || !CR.buildings[pr.type]) errors.push('country.construction.projectType:' + i);
            if (!pr || typeof pr.target !== 'string') errors.push('country.construction.projectTarget:' + i);
            if (!pr || !Number.isFinite(pr.cost) || pr.cost <= 0) errors.push('country.construction.projectCost:' + i);
            if (!pr || !Number.isFinite(pr.applied) || pr.applied < -1e-9 || pr.applied > (pr.cost || 0) + 1e-6) errors.push('country.construction.projectApplied:' + i);
            if (!pr || typeof pr.paused !== 'boolean') errors.push('country.construction.projectPaused:' + i);
          }
        }
        // B4 equipment & production lines
        if (!c || !c.equipment || !RPR.lineOrder.every(id => Number.isInteger(c.equipment[id]) && c.equipment[id] >= 0 && c.equipment[id] <= RPR.maxEquipmentStock)) {
          errors.push('country.equipment:' + i);
        }
        if (!c || !c.production || !Array.isArray(c.production.lines)) {
          errors.push('country.production:' + i);
        } else {
          const lines = c.production.lines;
          const seenLines = new Set();
          let assigned = 0;
          for (const ln of lines) {
            if (!ln || !RPR.lines[ln.id] || seenLines.has(ln.id)) { errors.push('country.production.line:' + i); continue; }
            seenLines.add(ln.id);
            if (!Number.isInteger(ln.factories) || ln.factories < 0) errors.push('country.production.factories:' + i);
            else assigned += ln.factories;
            if (!Number.isInteger(ln.efficiency) || ln.efficiency < 0 || ln.efficiency > RPR.maxEfficiency) errors.push('country.production.efficiency:' + i);
            if (!Number.isInteger(ln.producedTotal) || ln.producedTotal < 0) errors.push('country.production.produced:' + i);
          }
          if (lines.length !== RPR.lineOrder.length || !RPR.lineOrder.every(id => seenLines.has(id))) errors.push('country.production.lines:' + i);
          if (assigned > (milByCountry.get(c.id) || 0)) errors.push('country.production.overflow:' + i);
        }
        // B5 manpower / templates / training / divisions
        if (!c || !Number.isInteger(c.manpower) || c.manpower < 0 || !Number.isInteger(c.manpowerMax) || c.manpowerMax < 0 || c.manpower > c.manpowerMax) {
          errors.push('country.manpower:' + i);
        }
        // B6 armies / fronts / plans
        if (!c || !Number.isInteger(c.nextArmyId) || c.nextArmyId < 1) errors.push('country.nextArmyId:' + i);
        if (!c || typeof c.capitulated !== 'boolean') errors.push('country.capitulated:' + i);
        if (!c || !Array.isArray(c.eventFlags) || !c.eventFlags.every(f => typeof f === 'string')) errors.push('country.eventFlags:' + i);
        const armyIds = new Set();
        if (!c || !Array.isArray(c.armies) || !c.armies.length) {
          errors.push('country.armies:' + i);
        } else {
          for (const a of c.armies) {
            if (!a || typeof a.id !== 'string' || !a.id || armyIds.has(a.id)) { errors.push('country.army.id:' + i); continue; }
            armyIds.add(a.id);
            if (typeof a.name !== 'string' || !a.name.trim() || a.name.length > OP.maxArmyNameLength) errors.push('country.army.name:' + i);
            const hq = provById.get(a.hqProvinceId);
            if (!hq) errors.push('country.army.hq:' + i);
            if (a.front != null) {
              const fr = a.front;
              if (typeof fr !== 'object' || typeof fr.enemyCountryId !== 'string' || !countryIds.has(fr.enemyCountryId) || fr.enemyCountryId === c.id) {
                errors.push('country.army.front:' + i);
              } else if (!Array.isArray(fr.provinceIds) || !fr.provinceIds.length || new Set(fr.provinceIds).size !== fr.provinceIds.length
                || !fr.provinceIds.every(id => { const p = provById.get(id); return p && p.controller === c.id; })) {
                errors.push('country.army.front:' + i);
              }
            }
            if (a.plan != null) {
              const pl = a.plan;
              if (!a.front || typeof pl !== 'object' || !['preparing', 'executing', 'paused'].includes(pl.status)) {
                errors.push('country.plan:' + i);
              } else if (!Array.isArray(pl.targetProvinceIds) || !pl.targetProvinceIds.length || new Set(pl.targetProvinceIds).size !== pl.targetProvinceIds.length
                || !pl.targetProvinceIds.every(id => { const p = provById.get(id); return p && p.controller === a.front.enemyCountryId; })) {
                errors.push('country.plan.targets:' + i);
              } else if (!Number.isInteger(pl.readiness) || pl.readiness < 0 || pl.readiness > 100) {
                errors.push('country.plan.readiness:' + i);
              } else if (!Number.isFinite(pl.readinessAcc) || pl.readinessAcc < 0 || pl.readinessAcc >= 1.000001) {
                errors.push('country.plan.acc:' + i);
              } else if (pl.blockedReason != null && typeof pl.blockedReason !== 'string') {
                errors.push('country.plan.blocked:' + i);
              }
            }
          }
        }
        if (!c || !Number.isInteger(c.nextDivisionId) || c.nextDivisionId < 1 || !Number.isInteger(c.nextTemplateSeq) || c.nextTemplateSeq < 1) {
          errors.push('country.b5ids:' + i);
        }
        if (!c || !Array.isArray(c.templates) || !c.templates.length) {
          errors.push('country.templates:' + i);
        } else {
          const seenTpl = new Set();
          for (const t of c.templates) {
            if (!t || typeof t.id !== 'string' || !t.id || typeof t.name !== 'string' || !t.name.trim() || !Number.isInteger(t.version) || t.version < 1) {
              errors.push('country.template:' + i); continue;
            }
            const key = t.id + '@' + t.version;
            if (seenTpl.has(key)) errors.push('country.template.duplicate:' + i); else seenTpl.add(key);
            if (!Array.isArray(t.battalions) || t.battalions.length < 1 || t.battalions.length > RC.maxBattalions || !t.battalions.every(id => typeof id === 'string' && RC.battalions[id])) {
              errors.push('country.template.battalions:' + i);
            }
            if (!Array.isArray(t.supports) || t.supports.length > RC.maxSupports || !t.supports.every(id => typeof id === 'string' && RC.supports[id])) {
              errors.push('country.template.supports:' + i);
            }
          }
        }
        if (!c || !c.training || !Array.isArray(c.training.queue) || !Number.isInteger(c.training.nextId) || c.training.nextId < 1) {
          errors.push('country.training:' + i);
        } else {
          if (c.training.queue.length > RC.maxQueueLength) errors.push('country.training.length:' + i);
          const trIds = new Set();
          for (const item of c.training.queue) {
            if (!item || typeof item.id !== 'string' || trIds.has(item.id)) { errors.push('country.training.item:' + i); continue; }
            trIds.add(item.id);
            const tpl = Array.isArray(c.templates) ? recruitment.findTemplate(c, item.templateId, item.templateVersion) : null;
            if (!tpl) { errors.push('country.training.template:' + i); continue; }
            if (!Number.isInteger(item.count) || item.count < 1 || item.count > RC.maxTrainingPerOrder) errors.push('country.training.count:' + i);
            if (!Number.isInteger(item.trainingDays) || item.trainingDays < 1) errors.push('country.training.days:' + i);
            if (!Number.isInteger(item.progress) || item.progress < 0 || (Number.isInteger(item.trainingDays) && item.progress > item.trainingDays)) errors.push('country.training.progress:' + i);
            if (!Number.isInteger(item.manpowerReserved) || item.manpowerReserved < 0) errors.push('country.training.manpower:' + i);
            const prov = provById.get(item.targetProvinceId);
            if (!prov || prov.controller !== c.id) errors.push('country.training.target:' + i);
            if (!item.equipmentFilled || typeof item.equipmentFilled !== 'object') { errors.push('country.training.equipment:' + i); continue; }
            const stats = recruitment.templateStats(c, tpl);
            if (stats) {
              for (const k of recruitment.EQUIP_KEYS) {
                const v = item.equipmentFilled[k];
                const maxNeed = (stats.equipment[k] || 0) * (Number.isInteger(item.count) ? item.count : 0);
                if (!Number.isInteger(v) || v < 0 || v > maxNeed) { errors.push('country.training.equipment:' + i); break; }
              }
            }
          }
        }
        if (!c || !Array.isArray(c.divisions)) {
          errors.push('country.divisions:' + i);
        } else {
          const divIds = new Set();
          for (const d of c.divisions) {
            if (!d || typeof d.id !== 'string' || !d.id || divIds.has(d.id)) { errors.push('country.division.id:' + i); continue; }
            divIds.add(d.id);
            if (typeof d.name !== 'string' || !d.name) errors.push('country.division.name:' + i);
            const tpl = Array.isArray(c.templates) ? recruitment.findTemplate(c, d.templateId, d.templateVersion) : null;
            if (!tpl) { errors.push('country.division.template:' + i); continue; }
            const prov = provById.get(d.provinceId);
            if (!prov || prov.controller !== c.id) errors.push('country.division.province:' + i);
            if (d.armyId != null && typeof d.armyId !== 'string') errors.push('country.division.army:' + i);
            if (d.armyId != null && typeof d.armyId === 'string' && !armyIds.has(d.armyId)) errors.push('country.division.armyRef:' + i);
            if (!('order' in d)) errors.push('country.division.order:' + i);
            else if (d.order != null) {
              const o = d.order;
              if (typeof o !== 'object' || !['move', 'attack'].includes(o.type) || typeof o.targetProvinceId !== 'string' || !['manual', 'plan', 'front'].includes(o.source)) {
                errors.push('country.division.order:' + i);
              } else if (o.type === 'move') {
                const tp = provById.get(o.targetProvinceId);
                if (!tp || tp.controller !== c.id || !Array.isArray(o.path) || !o.path.length || o.path[o.path.length - 1] !== o.targetProvinceId
                  || !Number.isFinite(o.progress) || o.progress < 0
                  || !o.path.every(id => { const p = provById.get(id); return p && p.controller === c.id; })) {
                  errors.push('country.division.order:' + i);
                }
              } else {
                const tp = provById.get(o.targetProvinceId);
                if (!tp || tp.controller === c.id) errors.push('country.division.order:' + i);
              }
            }
            if (!Number.isFinite(d.org) || d.org < 0 || d.org > 100) errors.push('country.division.org:' + i);
            const stats = recruitment.templateStats(c, tpl);
            if (!stats) continue;
            if (!Number.isInteger(d.manpower) || d.manpower < 0 || d.manpower > stats.manpower) errors.push('country.division.manpower:' + i);
            if (!d.equipment || typeof d.equipment !== 'object') { errors.push('country.division.equipment:' + i); continue; }
            for (const k of recruitment.EQUIP_KEYS) {
              const v = d.equipment[k];
              const maxNeed = stats.equipment[k] || 0;
              if (!Number.isInteger(v) || v < 0 || v > maxNeed) { errors.push('country.division.equipment:' + i); break; }
            }
          }
        }
      });
      if (S.countries[0] && S.countries[0].id !== S.playerId) errors.push('playerIndex');
      if (S.countries[0] && S.countries[0].role !== 'player') errors.push('playerRole');
      for (let i = 1; i < S.countries.length; i++) if (S.countries[i] && S.countries[i].role !== 'ai') errors.push('aiRole:' + i);
      // B7 battles
      if (!Number.isInteger(S.nextBattleId) || S.nextBattleId < 1) errors.push('nextBattleId');
      if (!Array.isArray(S.battles)) errors.push('battles');
      else {
        const ids = new Set();
        for (const b of S.battles) {
          if (!b || typeof b.id !== 'string' || !b.id || ids.has(b.id)) { errors.push('battle.id'); continue; }
          ids.add(b.id);
          const prov = provById.get(b.provinceId);
          const att = countryIds.has(b.attackerCountryId) ? b.attackerCountryId : null;
          const def = countryIds.has(b.defenderCountryId) ? b.defenderCountryId : null;
          if (!prov || !att || !def || att === def) { errors.push('battle.refs:' + b.id); continue; }
          if (prov.controller !== def) errors.push('battle.controller:' + b.id);
          if (!Number.isInteger(b.width) || b.width < 1) errors.push('battle.width:' + b.id);
          if (!Number.isInteger(b.startedClock) || b.startedClock < 0) errors.push('battle.clock:' + b.id);
          if (!Number.isInteger(b.hours) || b.hours < 0) errors.push('battle.hours:' + b.id);
          for (const k of ['attackerCasualties', 'defenderCasualties', 'attackerEquipmentLost', 'defenderEquipmentLost']) {
            if (!Number.isFinite(b[k]) || b[k] < 0) errors.push('battle.stats:' + b.id);
          }
          for (const k of ['attackerDivisions', 'defenderDivisions']) {
            if (!Array.isArray(b[k]) || !b[k].every(id => typeof id === 'string')) errors.push('battle.divisions:' + b.id);
          }
        }
      }
      // B8 supply snapshot
      if (!S.supply || typeof S.supply !== 'object') errors.push('supply');
      else {
        if (!(S.supply.clock === null || Number.isInteger(S.supply.clock))) errors.push('supply.clock');
        if (!S.supply.provinces || typeof S.supply.provinces !== 'object') errors.push('supply.provinces');
        else {
          for (const pid of Object.keys(S.supply.provinces)) {
            const e = S.supply.provinces[pid];
            if (!e || typeof e !== 'object' || !provById.has(pid)) { errors.push('supply.province:' + pid); continue; }
            if (!['supplied', 'shortage', 'isolated'].includes(e.status)) errors.push('supply.status:' + pid);
            if (!Number.isFinite(e.ratio) || e.ratio < 0 || e.ratio > 1) errors.push('supply.ratio:' + pid);
            if (!Number.isFinite(e.capacity) || e.capacity < 0 || !Number.isFinite(e.demand) || e.demand < 0) errors.push('supply.stats:' + pid);
            if (e.connected !== true && e.connected !== false) errors.push('supply.connected:' + pid);
          }
        }
        if (!S.supply.countries || typeof S.supply.countries !== 'object') errors.push('supply.countries');
      }
      // B9 events / ai / result
      if (!S.events || typeof S.events !== 'object') errors.push('events');
      else {
        if (!Array.isArray(S.events.pending)) errors.push('events.pending');
        else for (const p of S.events.pending) {
          if (!p || typeof p.eventId !== 'string' || !countryIds.has(p.countryId)) errors.push('events.pending.item');
        }
        if (!Array.isArray(S.events.history)) errors.push('events.history');
        if (!Array.isArray(S.events.triggered) || !S.events.triggered.every(t => typeof t === 'string')) errors.push('events.triggered');
      }
      if (!S.ai || typeof S.ai !== 'object' || !Number.isInteger(S.ai.lastDay) || S.ai.lastDay < 0 || !Array.isArray(S.ai.actions)) errors.push('ai');
      if (S.result != null) {
        const r = S.result;
        if (typeof r !== 'object' || !['victory', 'defeat', 'draw'].includes(r.outcome) || typeof r.route !== 'string' || !Number.isInteger(r.day) || !Array.isArray(r.scores)) errors.push('result');
        if (S.status !== 'finished') errors.push('result.status');
      } else if (S.status === 'finished') errors.push('result.missing');
    }
    return { ok: errors.length === 0, errors };
  }
  function player(S) { return S && Array.isArray(S.countries) ? S.countries[0] || null : null; }
  function countryById(S, id) {
    if (!S || !Array.isArray(S.countries)) return null;
    return S.countries.find(c => c.id === id) || null;
  }
  function clone(S) { return JSON.parse(JSON.stringify(S)); }

  IA.sim.state = Object.freeze({ create, validate, clone, player, countryById });
})(typeof window !== 'undefined' ? window : globalThis);
