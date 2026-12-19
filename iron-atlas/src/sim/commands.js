/* Iron Atlas · 命令分发（规则层唯一入口；B2 政治/速度 + B3 科研/建造 + B4 军工 + B5 师模板/征兵 + B6 地图作业/作战计划）
 * dispatch(S, cmd) → { ok:true, events } 或 { ok:false, code, params }；失败不修改 S、不消费 RNG。
 * B2：law.enact、time.setSpeed
 * B3：research.start / research.cancel、construction.add / cancel / pause / resume / move
 * B4：production.assign
 * B5：template.save、training.enqueue / training.cancel、division.upgrade
 * B6：army.create / rename / assignDivision / unassignDivision / setFront / setOffensiveLine /
 *     startPlan / pausePlan / cancelPlan、division.move / division.attack */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.sim.politics || !IA.sim.research || !IA.sim.construction || !IA.sim.production || !IA.sim.recruitment || !IA.sim.operations || !IA.sim.combat || !IA.data || !IA.data.rules) return;
  const politics = IA.sim.politics;
  const research = IA.sim.research;
  const construction = IA.sim.construction;
  const productionApi = IA.sim.production;
  const recruitment = IA.sim.recruitment;
  const operations = IA.sim.operations;
  const combat = IA.sim.combat || null;
  const eventsApi = IA.sim.events || null;
  const rules = IA.data.rules;
  const R = rules.construction;
  const RPR = rules.production;
  const RC = rules.recruitment;
  const RO = rules.operations;
  const clamp = IA.core.util.clamp;
  const LOG_LIMIT = 200;

  function fail(code, params) { return { ok: false, code, params: params || {} }; }
  function roundTo(v, digits) {
    const p = Math.pow(10, digits == null ? 2 : digits);
    const r = Math.round((v + Number.EPSILON) * p) / p;
    return Object.is(r, -0) ? 0 : r;
  }
  function pushLog(S, entry) {
    if (!Array.isArray(S.log)) return;
    S.log.push(entry);
    if (S.log.length > LOG_LIMIT) S.log.splice(0, S.log.length - LOG_LIMIT);
  }

  function enactLaw(S, cmd) {
    const category = cmd.category, lawId = cmd.lawId, countryId = cmd.countryId;
    const country = politics.findCountry(S, countryId);
    if (!country) return fail('country', { countryId: countryId == null ? null : countryId });
    if (!rules.laws[category]) return fail('law.category', { category: category == null ? null : category });
    const law = politics.lawDef(category, lawId);
    if (!law) return fail('law.unknown', { category, lawId: lawId == null ? null : lawId });
    const status = politics.lawStatus(S, countryId, category, lawId);
    if (!status.available) {
      const params = { category, lawId, reason: status.reason };
      if (status.code === 'insufficient_pp') { params.required = status.cost; params.current = country.pp; }
      if (status.code === 'cooldown') { params.remaining = status.cooldownRemaining; params.lockedUntil = country.lawLockedUntil[category]; }
      return fail(status.code, params);
    }
    // 校验全部通过后才写入状态
    const day = politics.dayNumber(S.clock);
    const before = country.laws[category];
    const ppBefore = country.pp, stabilityBefore = country.stability, warSupportBefore = country.warSupport;
    const effects = law.effects || {};
    country.pp = Math.max(0, country.pp - law.cost);
    country.laws[category] = lawId;
    country.lawLockedUntil[category] = day + law.cooldownDays;
    country.stability = clamp(country.stability + (effects.stability || 0), 0, 100);
    country.warSupport = clamp(country.warSupport + (effects.warSupport || 0), 0, 100);
    if (country.stability === 0 || country.stability === 100) country.stabilityAcc = 0;
    if (country.warSupport === 0 || country.warSupport === 100) country.warSupportAcc = 0;
    recruitment.syncManpowerMax(S, country);
    const event = {
      type: 'law.enacted', clock: S.clock, day, countryId, category,
      from: before, to: lawId, label: law.label, cost: law.cost,
      ppBefore, ppAfter: country.pp,
      stabilityBefore, stabilityAfter: country.stability,
      warSupportBefore, warSupportAfter: country.warSupport,
      lockedUntil: country.lawLockedUntil[category],
      effects: { ...effects }
    };
    pushLog(S, { clock: S.clock, day, type: 'law.enacted', countryId, category, from: before, to: lawId, cost: law.cost });
    if (S.stats) S.stats.lawsEnacted = (S.stats.lawsEnacted || 0) + 1;
    return { ok: true, events: [event] };
  }

  function setSpeed(S, cmd) {
    const speed = cmd.speed;
    if (!Number.isInteger(speed) || speed < 0 || speed > 5) return fail('time.speed', { speed: speed == null ? null : speed });
    if (S.speed === speed) return { ok: true, events: [] };
    S.speed = speed;
    return { ok: true, events: [{ type: 'time.speedChanged', clock: S.clock, speed, hoursPerSecond: rules.speedHoursPerSecond[speed] }] };
  }

  function researchStart(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    const tech = research.techById(cmd.techId);
    if (!tech) return fail('research.unknown', { techId: cmd.techId == null ? null : cmd.techId, reason: '科技不存在' });
    const status = research.status(S, cmd.countryId, cmd.techId);
    if (!status.available) {
      const params = { techId: tech.id, reason: status.reason };
      if (status.missing) params.missing = status.missing.slice();
      if (status.code === 'slots_full') { params.slots = country.research.slots; params.active = country.research.active.length; }
      return fail(status.code, params);
    }
    country.research.active.push({ techId: tech.id, progress: 0 });
    if (S.stats) S.stats.techsStarted = (S.stats.techsStarted || 0) + 1;
    const day = politics.dayNumber(S.clock);
    return {
      ok: true,
      events: [{
        type: 'research.started', clock: S.clock, day, countryId: country.id,
        techId: tech.id, name: tech.name, category: tech.category, cost: tech.cost,
        slotsUsed: country.research.active.length, slots: country.research.slots,
        rate: research.researchRate(country)
      }]
    };
  }

  function researchCancel(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    const active = country.research.active;
    const idx = active.findIndex(a => a.techId === cmd.techId);
    if (idx < 0) {
      const tech = research.techById(cmd.techId);
      return fail('research.not_active', { techId: cmd.techId == null ? null : cmd.techId, reason: tech ? '该科技未在研究槽中' : '科技未在研究槽中' });
    }
    const [removed] = active.splice(idx, 1);
    const tech = research.techById(removed.techId);
    return {
      ok: true,
      events: [{
        type: 'research.canceled', clock: S.clock, day: politics.dayNumber(S.clock), countryId: country.id,
        techId: removed.techId, name: tech ? tech.name : removed.techId, progressLost: removed.progress,
        slotsUsed: active.length, slots: country.research.slots
      }]
    };
  }

  function constructionAdd(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    const building = cmd.building;
    const status = construction.statusProjectAdd(S, cmd.countryId, building, cmd.target);
    if (!status.available) {
      return fail(status.code, {
        building: building == null ? null : building, target: cmd.target == null ? null : cmd.target,
        reason: status.reason, cost: status.cost || 0
      });
    }
    const c = country.construction;
    const project = { id: 'proj-' + c.nextId, type: building, target: cmd.target, cost: status.cost, applied: 0, paused: false };
    c.nextId += 1;
    c.queue.push(project);
    const day = politics.dayNumber(S.clock);
    return {
      ok: true,
      events: [{
        type: 'construction.queued', clock: S.clock, day, countryId: country.id,
        project: { ...project }, projectId: project.id,
        label: construction.projectLabel(S, project), targetLabel: status.targetLabel,
        position: c.queue.length, cost: project.cost
      }]
    };
  }

  function findProject(country, projectId) {
    const idx = country.construction.queue.findIndex(p => p.id === projectId);
    return idx < 0 ? null : { idx, project: country.construction.queue[idx] };
  }

  function constructionCancel(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    const found = findProject(country, cmd.projectId);
    if (!found) return fail('construction.unknown_project', { projectId: cmd.projectId == null ? null : cmd.projectId, reason: '项目不在建造队列中' });
    const { idx, project } = found;
    const label = construction.projectLabel(S, project);
    country.construction.queue.splice(idx, 1);
    const refund = roundTo(Math.max(0, project.applied) * R.refundRatio, 2);
    country.construction.credit = roundTo((country.construction.credit || 0) + refund, 2);
    if (S.stats) S.stats.projectsCanceled = (S.stats.projectsCanceled || 0) + 1;
    const day = politics.dayNumber(S.clock);
    return {
      ok: true,
      events: [{
        type: 'construction.canceled', clock: S.clock, day, countryId: country.id,
        projectId: project.id, buildingType: project.type, target: project.target, label,
        appliedBeforeCancel: project.applied, refund, credit: country.construction.credit,
        queueLength: country.construction.queue.length
      }]
    };
  }

  function constructionPause(S, cmd, pause) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    const found = findProject(country, cmd.projectId);
    if (!found) return fail('construction.unknown_project', { projectId: cmd.projectId == null ? null : cmd.projectId, reason: '项目不在建造队列中' });
    const { project } = found;
    const label = construction.projectLabel(S, project);
    if (pause && project.paused) return fail('construction.already_paused', { projectId: project.id, reason: '项目已处于暂停状态' });
    if (!pause && !project.paused) return fail('construction.not_paused', { projectId: project.id, reason: '项目未处于暂停状态' });
    project.paused = pause;
    const day = politics.dayNumber(S.clock);
    return {
      ok: true,
      events: [{
        type: pause ? 'construction.paused' : 'construction.resumed', clock: S.clock, day, countryId: country.id,
        projectId: project.id, buildingType: project.type, target: project.target, label, paused: project.paused
      }]
    };
  }

  function constructionMove(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    if (cmd.direction !== -1 && cmd.direction !== 1) return fail('construction.move_direction', { direction: cmd.direction == null ? null : cmd.direction, reason: '移动方向必须为 -1 或 1' });
    const found = findProject(country, cmd.projectId);
    if (!found) return fail('construction.unknown_project', { projectId: cmd.projectId == null ? null : cmd.projectId, reason: '项目不在建造队列中' });
    const { idx } = found;
    const to = idx + cmd.direction;
    const queue = country.construction.queue;
    if (to < 0 || to >= queue.length) return fail('construction.move_bounds', { projectId: cmd.projectId, from: idx, to, reason: '已到达队列边界' });
    const [item] = queue.splice(idx, 1);
    queue.splice(to, 0, item);
    const day = politics.dayNumber(S.clock);
    return {
      ok: true,
      events: [{
        type: 'construction.moved', clock: S.clock, day, countryId: country.id,
        projectId: item.id, from: idx, to, label: construction.projectLabel(S, item),
        queueOrder: queue.map(p => p.id)
      }]
    };
  }

  function productionAssign(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    const lineId = cmd.lineId;
    const def = productionApi.lineDef(lineId);
    if (!def) return fail('production.line.unknown', { lineId: lineId == null ? null : lineId, reason: '装备产线不存在' });
    if (!country.production || !Array.isArray(country.production.lines)) return fail('production.invalid', { reason: '缺少军工生产状态' });
    const line = country.production.lines.find(l => l.id === lineId);
    if (!line) return fail('production.line.unknown', { lineId, reason: '装备产线不存在' });
    const factories = cmd.factories;
    if (!Number.isInteger(factories) || factories < 0) {
      return fail('production.factories.invalid', { lineId, factories: factories == null ? null : factories, reason: '工厂数必须为非负整数' });
    }
    const totalMil = productionApi.totalMilitaryFactories(S, country.id);
    const assignedOther = country.production.lines.reduce((sum, l) => sum + (l.id === lineId ? 0 : l.factories), 0);
    const available = Math.max(0, totalMil - assignedOther);
    if (factories > available) {
      return fail('production.factories.insufficient', {
        lineId, requested: factories, available, totalMilitaryFactories: totalMil,
        reason: `军用工厂不足（可用 ${available}，请求 ${factories}）`
      });
    }
    const before = line.factories;
    if (before === factories) return { ok: true, events: [] };
    line.factories = factories;
    const efficiencyBefore = line.efficiency;
    let efficiencyReset = false;
    if (factories === 0) {
      if (line.efficiency !== RPR.baseEfficiency) efficiencyReset = true;
      line.efficiency = RPR.baseEfficiency;
    } else if (before === 0 && line.efficiency !== RPR.baseEfficiency) {
      efficiencyReset = true;
      line.efficiency = RPR.baseEfficiency;
    }
    const assignedTotal = assignedOther + factories;
    return {
      ok: true,
      events: [{
        type: 'production.assigned', clock: S.clock, day: politics.dayNumber(S.clock),
        countryId: country.id, lineId, label: def.label, from: before, to: factories,
        assignedTotal, totalMilitaryFactories: totalMil, unassignedMilitaryFactories: Math.max(0, totalMil - assignedTotal),
        efficiencyBefore, efficiencyAfter: line.efficiency, efficiencyReset
      }]
    };
  }

  function templateSave(S, cmd) {
    const status = recruitment.saveStatus(S, cmd.countryId, cmd);
    if (!status.available) {
      return fail(status.code, { reason: status.reason, templateId: status.templateId == null ? null : status.templateId, version: status.version || 0 });
    }
    const country = politics.findCountry(S, cmd.countryId);
    const day = politics.dayNumber(S.clock);
    const entry = {
      id: status.templateId, version: status.version, name: status.name,
      battalions: status.battalions.slice(), supports: status.supports.slice(), createdDay: day
    };
    if (!status.latestVersion) country.nextTemplateSeq = (country.nextTemplateSeq || 1) + 1;
    country.templates.push(entry);
    const stats = recruitment.templateStats(country, entry);
    pushLog(S, { clock: S.clock, day, type: 'template.saved', countryId: country.id, templateId: entry.id, version: entry.version, name: entry.name });
    return {
      ok: true,
      events: [{
        type: 'template.saved', clock: S.clock, day, countryId: country.id,
        templateId: entry.id, version: entry.version, name: entry.name,
        battalions: entry.battalions.slice(), supports: entry.supports.slice(),
        previousVersion: status.latestVersion,
        stats, manpower: stats.manpower, equipment: { ...stats.equipment }, trainingDays: stats.trainingDays
      }]
    };
  }

  function trainingEnqueue(S, cmd) {
    const status = recruitment.trainingStatus(S, cmd.countryId, cmd.templateId, cmd.count, cmd.targetProvinceId);
    if (!status.available) {
      const params = {
        reason: status.reason, templateId: cmd.templateId == null ? null : cmd.templateId,
        count: cmd.count == null ? null : cmd.count, targetProvinceId: cmd.targetProvinceId == null ? null : cmd.targetProvinceId
      };
      if (status.code === 'training.manpower.insufficient') { params.required = status.required; params.available = status.availableManpower; }
      return fail(status.code, params);
    }
    const country = politics.findCountry(S, cmd.countryId);
    const day = politics.dayNumber(S.clock);
    const tpl = status.template, stats = status.stats;
    const idNum = country.training.nextId || 1;
    country.training.nextId = idNum + 1;
    const id = 'tr-' + idNum;
    country.manpower -= status.manpowerRequired;
    const equipmentFilled = {};
    for (const k of recruitment.EQUIP_KEYS) equipmentFilled[k] = 0;
    const item = {
      id, templateId: tpl.id, templateVersion: tpl.version, count: status.count,
      targetProvinceId: status.targetProvinceId, progress: 0, trainingDays: stats.trainingDays,
      manpowerReserved: status.manpowerRequired, equipmentFilled, createdDay: day
    };
    country.training.queue.push(item);
    pushLog(S, { clock: S.clock, day, type: 'training.enqueued', countryId: country.id, trainingId: id, templateId: tpl.id, count: status.count, targetProvinceId: status.targetProvinceId });
    return {
      ok: true,
      events: [{
        type: 'training.enqueued', clock: S.clock, day, countryId: country.id,
        trainingId: id, templateId: tpl.id, templateVersion: tpl.version, templateName: tpl.name, name: tpl.name,
        count: status.count, targetProvinceId: status.targetProvinceId,
        targetProvinceName: status.targetProvince ? status.targetProvince.name : status.targetProvinceId,
        trainingDays: stats.trainingDays, manpowerReserved: status.manpowerRequired, manpowerAfter: country.manpower,
        queueLength: country.training.queue.length
      }]
    };
  }

  function trainingCancel(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    if (!country.training || !Array.isArray(country.training.queue)) return fail('country', { countryId: country.id, reason: '缺少训练队列' });
    const idx = country.training.queue.findIndex(i => i.id === cmd.trainingId);
    if (idx < 0) return fail('training.unknown', { trainingId: cmd.trainingId == null ? null : cmd.trainingId, reason: '训练项目不存在' });
    const item = country.training.queue[idx];
    const day = politics.dayNumber(S.clock);
    const roomManpower = Math.max(0, country.manpowerMax - country.manpower);
    const refundManpower = Math.min(Math.floor(item.manpowerReserved * RC.trainingCancelRefundRatio + 1e-9), roomManpower);
    country.manpower += refundManpower;
    const returnedEquipment = {};
    let returnedTotal = 0;
    for (const k of recruitment.EQUIP_KEYS) {
      const filled = Math.max(0, Number(item.equipmentFilled && item.equipmentFilled[k]) || 0);
      const room = Math.max(0, RPR.maxEquipmentStock - (Number(country.equipment[k]) || 0));
      const ret = Math.min(filled, room);
      country.equipment[k] = (Number(country.equipment[k]) || 0) + ret;
      returnedEquipment[k] = ret; returnedTotal += ret;
    }
    country.training.queue.splice(idx, 1);
    if (S.stats) S.stats.trainingCanceled = (S.stats.trainingCanceled || 0) + 1;
    pushLog(S, { clock: S.clock, day, type: 'training.canceled', countryId: country.id, trainingId: item.id, refundManpower });
    return {
      ok: true,
      events: [{
        type: 'training.canceled', clock: S.clock, day, countryId: country.id,
        trainingId: item.id, templateId: item.templateId, templateVersion: item.templateVersion, count: item.count,
        refundManpower, returnedEquipment, returnedTotal, queueLength: country.training.queue.length
      }]
    };
  }

  function divisionUpgrade(S, cmd) {
    const status = recruitment.upgradeStatus(S, cmd.countryId, cmd.divisionId);
    if (!status.available) {
      const params = { divisionId: cmd.divisionId == null ? null : cmd.divisionId, reason: status.reason };
      if (status.up) {
        params.requiredEquipment = { ...status.up.extraEquipment };
        params.missingEquipment = { ...status.up.missingEquipment };
        params.requiredManpower = status.up.extraManpower;
        params.availableManpower = status.up.availManpower;
      }
      return fail(status.code, params);
    }
    const country = politics.findCountry(S, cmd.countryId);
    const d = status.division, up = status.up, newTpl = up.newTemplate, newStats = up.newStats;
    const day = politics.dayNumber(S.clock);
    const equipmentSpent = {}, equipmentReturned = {};
    for (const k of recruitment.EQUIP_KEYS) {
      const extra = up.extraEquipment[k], excess = up.excessEquipment[k];
      if (extra > 0) { country.equipment[k] = Math.max(0, (country.equipment[k] || 0) - extra); equipmentSpent[k] = extra; } else equipmentSpent[k] = 0;
      if (excess > 0) {
        const room = Math.max(0, RPR.maxEquipmentStock - (country.equipment[k] || 0));
        const ret = Math.min(excess, room);
        country.equipment[k] = (country.equipment[k] || 0) + ret;
        equipmentReturned[k] = ret;
      } else equipmentReturned[k] = 0;
      d.equipment[k] = newStats.equipment[k] || 0;
    }
    let manpowerSpent = 0, manpowerReturned = 0;
    if (up.extraManpower > 0) { country.manpower -= up.extraManpower; manpowerSpent = up.extraManpower; }
    if (up.excessManpower > 0) {
      const room = Math.max(0, country.manpowerMax - country.manpower);
      const ret = Math.min(up.excessManpower, room);
      country.manpower += ret; manpowerReturned = ret;
    }
    d.manpower = newStats.manpower;
    const orgBefore = d.org;
    d.templateVersion = newTpl.version;
    d.org = clamp(roundTo(orgBefore * (1 - RC.upgradeOrgPenalty), 1), 0, 100);
    if (S.stats) S.stats.divisionsUpgraded = (S.stats.divisionsUpgraded || 0) + 1;
    pushLog(S, { clock: S.clock, day, type: 'division.upgraded', countryId: country.id, divisionId: d.id, fromVersion: status.fromVersion, toVersion: d.templateVersion });
    const after = recruitment.divisionStatus(country, d);
    return {
      ok: true,
      events: [{
        type: 'division.upgraded', clock: S.clock, day, countryId: country.id,
        divisionId: d.id, divisionName: d.name, templateId: d.templateId,
        fromVersion: status.fromVersion, toVersion: d.templateVersion,
        equipmentSpent, equipmentReturned, manpowerSpent, manpowerReturned,
        orgBefore, orgAfter: d.org, strength: after ? after.strength : null
      }]
    };
  }

  function armyCreate(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    if (!Array.isArray(country.armies)) return fail('country', { countryId: country.id, reason: '缺少集团军列表' });
    if (country.armies.length >= RO.maxArmies) return fail('army.limit', { max: RO.maxArmies, reason: `集团军数量已达上限（${RO.maxArmies}）` });
    let name;
    if (cmd.name == null) name = `第${country.armies.length + 1}集团军`;
    else {
      if (typeof cmd.name !== 'string') return fail('army.name.invalid', { reason: `集团军名称必须为 1–${RO.maxArmyNameLength} 个字符` });
      name = cmd.name.trim();
      if (!name || name.length > RO.maxArmyNameLength) return fail('army.name.invalid', { reason: `集团军名称必须为 1–${RO.maxArmyNameLength} 个字符` });
    }
    const hq = S.provinces.find(p => p.id === country.capital && p.controller === country.id) || S.provinces.find(p => p.controller === country.id);
    if (!hq) return fail('army.hq.invalid', { reason: '没有可用的己方控制省区作为司令部' });
    let idNum = Math.max(1, Number.isInteger(country.nextArmyId) ? country.nextArmyId : 3);
    let id = 'army-' + idNum;
    while (country.armies.some(a => a.id === id)) { idNum++; id = 'army-' + idNum; }
    country.nextArmyId = idNum + 1;
    country.armies.push({ id, name, hqProvinceId: hq.id, front: null, plan: null });
    const day = politics.dayNumber(S.clock);
    pushLog(S, { clock: S.clock, day, type: 'army.created', countryId: country.id, armyId: id, name });
    return {
      ok: true,
      events: [{ type: 'army.created', clock: S.clock, day, countryId: country.id, armyId: id, name, hqProvinceId: hq.id, armyCount: country.armies.length }]
    };
  }

  function armyRename(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    const army = Array.isArray(country.armies) ? country.armies.find(a => a.id === cmd.armyId) : null;
    if (!army) return fail('army.unknown', { armyId: cmd.armyId == null ? null : cmd.armyId, reason: '集团军不存在' });
    if (typeof cmd.name !== 'string') return fail('army.name.invalid', { reason: `集团军名称必须为 1–${RO.maxArmyNameLength} 个字符` });
    const name = cmd.name.trim();
    if (!name || name.length > RO.maxArmyNameLength) return fail('army.name.invalid', { reason: `集团军名称必须为 1–${RO.maxArmyNameLength} 个字符` });
    if (name === army.name) return { ok: true, events: [] };
    const from = army.name;
    army.name = name;
    const day = politics.dayNumber(S.clock);
    pushLog(S, { clock: S.clock, day, type: 'army.renamed', countryId: country.id, armyId: army.id, from, to: name });
    return { ok: true, events: [{ type: 'army.renamed', clock: S.clock, day, countryId: country.id, armyId: army.id, from, to: name }] };
  }

  function armyAssign(S, cmd, unassign) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    if (!Array.isArray(country.armies)) return fail('country', { countryId: country.id, reason: '缺少集团军列表' });
    const d = Array.isArray(country.divisions) ? country.divisions.find(x => x.id === cmd.divisionId) : null;
    if (!d) return fail('division.unknown', { divisionId: cmd.divisionId == null ? null : cmd.divisionId, reason: '师不存在' });
    let targetArmy = null;
    if (!unassign) {
      targetArmy = country.armies.find(a => a.id === cmd.armyId);
      if (!targetArmy) return fail('army.unknown', { armyId: cmd.armyId == null ? null : cmd.armyId, reason: '集团军不存在' });
    }
    const fromArmyId = d.armyId == null ? null : d.armyId;
    const toArmyId = targetArmy ? targetArmy.id : null;
    if (fromArmyId === toArmyId) return { ok: true, events: [] };
    const events = [];
    const oldArmy = fromArmyId ? country.armies.find(a => a.id === fromArmyId) : null;
    if (oldArmy) {
      const disruption = operations.disruptPlan(country, oldArmy, RO.orderDisruptPenalty, 'division_reassigned');
      if (disruption) { disruption.clock = S.clock; disruption.day = politics.dayNumber(S.clock); events.push(disruption); }
    }
    if (d.order && d.order.source === 'plan') d.order = null;
    d.armyId = toArmyId;
    const day = politics.dayNumber(S.clock);
    events.unshift({
      type: 'army.divisionAssigned', clock: S.clock, day, countryId: country.id,
      divisionId: d.id, fromArmyId, toArmyId, armyId: toArmyId
    });
    pushLog(S, { clock: S.clock, day, type: 'army.divisionAssigned', countryId: country.id, divisionId: d.id, from: fromArmyId, to: toArmyId });
    return { ok: true, events };
  }

  function armySetFront(S, cmd) {
    const status = operations.frontStatus(S, cmd.countryId, cmd.armyId, cmd.enemyCountryId);
    if (!status.available) return fail(status.code, { armyId: cmd.armyId == null ? null : cmd.armyId, enemyCountryId: cmd.enemyCountryId == null ? null : cmd.enemyCountryId, reason: status.reason });
    const country = politics.findCountry(S, cmd.countryId);
    const army = status.army;
    const day = politics.dayNumber(S.clock);
    if (status.clear) {
      if (!army.front) return { ok: true, events: [] };
      const hadPlan = !!army.plan;
      const ordersCleared = operations.clearArmyOrders(country, army);
      army.front = null;
      army.plan = null;
      pushLog(S, { clock: S.clock, day, type: 'army.frontCleared', countryId: country.id, armyId: army.id });
      return { ok: true, events: [{ type: 'army.frontCleared', clock: S.clock, day, countryId: country.id, armyId: army.id, planCleared: hadPlan, ordersCleared }] };
    }
    if (status.unchanged) return { ok: true, events: [] };
    const hadPlan = !!army.plan;
    const ordersCleared = operations.clearArmyOrders(country, army);
    army.front = { enemyCountryId: status.enemy.id, provinceIds: status.border.slice() };
    army.plan = null;
    // 师自动铺开到前线省区（按最少占用；可经己方控制省区移动，不瞬移）
    const border = status.border;
    const counts = border.map(() => 0);
    const spread = [];
    for (const d of country.divisions) {
      if (d.armyId !== army.id) continue;
      let leastIdx = 0;
      for (let i = 1; i < border.length; i++) if (counts[i] < counts[leastIdx]) leastIdx = i;
      counts[leastIdx]++;
      const target = border[leastIdx];
      if (d.provinceId === target) {
        spread.push({ divisionId: d.id, fromProvinceId: d.provinceId, targetProvinceId: target, path: [], alreadyThere: true });
        continue;
      }
      const path = operations.findPath(S, country.id, d.provinceId, target);
      if (path && path.length) {
        const etaHours = operations.moveHoursForPath(S, country, d, path);
        operations.setMoveOrder(d, path, target, 'front', S.clock);
        spread.push({ divisionId: d.id, fromProvinceId: d.provinceId, targetProvinceId: target, path: path.slice(), etaHours });
      } else {
        spread.push({ divisionId: d.id, fromProvinceId: d.provinceId, targetProvinceId: target, path: null, blocked: true });
      }
    }
    pushLog(S, { clock: S.clock, day, type: 'army.frontSet', countryId: country.id, armyId: army.id, enemyCountryId: status.enemy.id, provinces: border.length });
    return {
      ok: true,
      events: [{
        type: 'army.frontSet', clock: S.clock, day, countryId: country.id, armyId: army.id,
        enemyCountryId: status.enemy.id, enemyName: status.enemy.name, provinceIds: border.slice(),
        planCleared: hadPlan, ordersCleared, spread
      }]
    };
  }

  function armySetOffensiveLine(S, cmd) {
    const status = operations.offensiveStatus(S, cmd.countryId, cmd.armyId, cmd.targetProvinceIds);
    if (!status.available) {
      return fail(status.code, { armyId: cmd.armyId == null ? null : cmd.armyId, targetProvinceIds: Array.isArray(cmd.targetProvinceIds) ? cmd.targetProvinceIds.slice() : null, reason: status.reason });
    }
    const country = politics.findCountry(S, cmd.countryId);
    const army = status.army;
    const targets = status.targets;
    const existing = army.plan;
    if (existing && existing.targetProvinceIds.length === targets.length && existing.targetProvinceIds.every((id, i) => id === targets[i])) {
      return { ok: true, events: [] };
    }
    const caps = operations.planCaps(country, army);
    const created = !existing;
    const readinessBefore = existing ? existing.readiness : 0;
    let clearedOrders = 0;
    if (existing) {
      const readinessAfter = Math.max(0, readinessBefore - RO.retargetPenalty);
      clearedOrders = operations.clearPlanOrders(country, army);
      army.plan = { status: 'preparing', targetProvinceIds: targets.slice(), readiness: readinessAfter, readinessAcc: 0, blockedReason: null };
    } else {
      army.plan = { status: 'preparing', targetProvinceIds: targets.slice(), readiness: 0, readinessAcc: 0, blockedReason: null };
    }
    const plan = army.plan;
    const day = politics.dayNumber(S.clock);
    pushLog(S, { clock: S.clock, day, type: 'plan.updated', countryId: country.id, armyId: army.id, created, targets: targets.length });
    return {
      ok: true,
      events: [{
        type: 'plan.updated', clock: S.clock, day, countryId: country.id, armyId: army.id, created,
        previousTargets: existing ? existing.targetProvinceIds.slice() : [],
        targetProvinceIds: targets.slice(), readinessBefore, readinessAfter: plan.readiness,
        penalty: created ? 0 : RO.retargetPenalty, maxReadiness: caps.maxReadiness, threshold: caps.threshold,
        gainPerDay: caps.gainPerDay, clearedOrders
      }]
    };
  }

  function armyStartPlan(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    const army = Array.isArray(country.armies) ? country.armies.find(a => a.id === cmd.armyId) : null;
    if (!army) return fail('army.unknown', { armyId: cmd.armyId == null ? null : cmd.armyId, reason: '集团军不存在' });
    const plan = army.plan;
    if (!plan) return fail('plan.none', { armyId: army.id, reason: '尚无进攻计划：请先设定前线与进攻线' });
    if (plan.status === 'executing') return fail('plan.already_executing', { armyId: army.id, reason: '计划已在执行中' });
    const caps = operations.planCaps(country, army);
    if (plan.readiness < caps.threshold) {
      return fail('plan.not_ready', {
        armyId: army.id, required: caps.threshold, current: plan.readiness,
        reason: `准备度不足（${plan.readiness} / ${caps.threshold}）`
      });
    }
    const resumed = plan.status === 'paused';
    plan.status = 'executing';
    plan.blockedReason = null;
    const day = politics.dayNumber(S.clock);
    pushLog(S, { clock: S.clock, day, type: 'plan.started', countryId: country.id, armyId: army.id, resumed });
    return {
      ok: true,
      events: [{
        type: 'plan.started', clock: S.clock, day, countryId: country.id, armyId: army.id,
        readiness: plan.readiness, threshold: caps.threshold, maxReadiness: caps.maxReadiness, resumed
      }]
    };
  }

  function armyPausePlan(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    const army = Array.isArray(country.armies) ? country.armies.find(a => a.id === cmd.armyId) : null;
    if (!army) return fail('army.unknown', { armyId: cmd.armyId == null ? null : cmd.armyId, reason: '集团军不存在' });
    if (!army.plan) return fail('plan.none', { armyId: army.id, reason: '尚无进攻计划' });
    if (army.plan.status !== 'executing') return fail('plan.not_executing', { armyId: army.id, reason: '计划当前未在执行' });
    const clearedOrders = operations.clearPlanOrders(country, army);
    army.plan.status = 'paused';
    army.plan.blockedReason = null;
    const day = politics.dayNumber(S.clock);
    pushLog(S, { clock: S.clock, day, type: 'plan.paused', countryId: country.id, armyId: army.id });
    return {
      ok: true,
      events: [{ type: 'plan.paused', clock: S.clock, day, countryId: country.id, armyId: army.id, readiness: army.plan.readiness, clearedOrders }]
    };
  }

  function armyCancelPlan(S, cmd) {
    const country = politics.findCountry(S, cmd.countryId);
    if (!country) return fail('country', { countryId: cmd.countryId == null ? null : cmd.countryId });
    const army = Array.isArray(country.armies) ? country.armies.find(a => a.id === cmd.armyId) : null;
    if (!army) return fail('army.unknown', { armyId: cmd.armyId == null ? null : cmd.armyId, reason: '集团军不存在' });
    if (!army.plan) return fail('plan.none', { armyId: army.id, reason: '尚无进攻计划' });
    const clearedOrders = operations.clearPlanOrders(country, army);
    army.plan = null;
    const day = politics.dayNumber(S.clock);
    pushLog(S, { clock: S.clock, day, type: 'plan.canceled', countryId: country.id, armyId: army.id });
    return {
      ok: true,
      events: [{ type: 'plan.canceled', clock: S.clock, day, countryId: country.id, armyId: army.id, clearedOrders }]
    };
  }

  function divisionMove(S, cmd) {
    const status = operations.moveStatus(S, cmd.countryId, cmd.divisionId, cmd.targetProvinceId);
    if (!status.available) {
      return fail(status.code, { divisionId: cmd.divisionId == null ? null : cmd.divisionId, targetProvinceId: cmd.targetProvinceId == null ? null : cmd.targetProvinceId, reason: status.reason });
    }
    const country = politics.findCountry(S, cmd.countryId);
    const d = status.division;
    const existing = d.order;
    if (existing && existing.type === 'move' && existing.source === 'manual' && existing.targetProvinceId === status.target.id
      && existing.path.length === status.path.length && existing.path.every((id, i) => id === status.path[i])) {
      return { ok: true, events: [] };
    }
    const fromProvinceId = d.provinceId;
    operations.setMoveOrder(d, status.path, status.target.id, 'manual', S.clock);
    const events = [];
    const day = politics.dayNumber(S.clock);
    let planDisrupted = null;
    if (d.armyId) {
      const army = country.armies.find(a => a.id === d.armyId);
      if (army) {
        planDisrupted = operations.disruptPlan(country, army, RO.orderDisruptPenalty, 'manual_move');
        if (planDisrupted) { planDisrupted.clock = S.clock; planDisrupted.day = day; planDisrupted.countryId = country.id; }
      }
    }
    events.push({
      type: 'division.move_ordered', clock: S.clock, day, countryId: country.id, divisionId: d.id,
      fromProvinceId, targetProvinceId: status.target.id, path: status.path.slice(),
      etaHours: status.etaHours, speed: status.speed, source: 'manual',
      planDisrupted: planDisrupted ? { armyId: planDisrupted.armyId, readinessBefore: planDisrupted.readinessBefore, readinessAfter: planDisrupted.readinessAfter, statusAfter: planDisrupted.statusAfter } : null
    });
    if (planDisrupted) events.push(planDisrupted);
    pushLog(S, { clock: S.clock, day, type: 'division.move_ordered', countryId: country.id, divisionId: d.id, to: status.target.id });
    return { ok: true, events };
  }

  function divisionAttack(S, cmd) {
    const status = operations.attackStatus(S, cmd.countryId, cmd.divisionId, cmd.targetProvinceId);
    if (!status.available) {
      return fail(status.code, {
        divisionId: cmd.divisionId == null ? null : cmd.divisionId,
        targetProvinceId: cmd.targetProvinceId == null ? null : cmd.targetProvinceId,
        targetControllerId: status.targetControllerId || null, reason: status.reason
      });
    }
    const country = politics.findCountry(S, cmd.countryId);
    const d = status.division;
    const existing = d.order;
    if (existing && existing.type === 'attack' && existing.source === 'manual' && existing.targetProvinceId === status.target.id) {
      return { ok: true, events: [] };
    }
    d.order = { type: 'attack', targetProvinceId: status.target.id, source: 'manual' };
    const events = [];
    const day = politics.dayNumber(S.clock);
    let planDisrupted = null;
    if (d.armyId) {
      const army = country.armies.find(a => a.id === d.armyId);
      if (army) {
        planDisrupted = operations.disruptPlan(country, army, RO.orderDisruptPenalty, 'manual_attack');
        if (planDisrupted) { planDisrupted.clock = S.clock; planDisrupted.day = day; planDisrupted.countryId = country.id; }
      }
    }
    events.push({
      type: 'division.attack_ordered', clock: S.clock, day, countryId: country.id, divisionId: d.id,
      fromProvinceId: d.provinceId, targetProvinceId: status.target.id, targetControllerId: status.targetControllerId,
      source: 'manual', note: status.note,
      planDisrupted: planDisrupted ? { armyId: planDisrupted.armyId, readinessBefore: planDisrupted.readinessBefore, readinessAfter: planDisrupted.readinessAfter, statusAfter: planDisrupted.statusAfter } : null
    });
    if (planDisrupted) events.push(planDisrupted);
    pushLog(S, { clock: S.clock, day, type: 'division.attack_ordered', countryId: country.id, divisionId: d.id, target: status.target.id });
    return { ok: true, events };
  }

  function diplomacyDeclareWar(S, cmd) {
    const status = combat.warStatus(S, cmd.countryId, cmd.targetCountryId);
    if (!status.available) {
      return fail(status.code, { countryId: cmd.countryId == null ? null : cmd.countryId, targetCountryId: cmd.targetCountryId == null ? null : cmd.targetCountryId, reason: status.reason });
    }
    const country = status.country, target = status.target;
    const day = politics.dayNumber(S.clock);
    country.atWar = true;
    target.atWar = true;
    pushLog(S, { clock: S.clock, day, type: 'diplomacy.war_declared', countryId: country.id, targetCountryId: target.id });
    return {
      ok: true,
      events: [{
        type: 'diplomacy.war_declared', clock: S.clock, day,
        countryId: country.id, countryName: country.name,
        targetCountryId: target.id, targetCountryName: target.name,
        label: `${country.name} 向 ${target.name} 宣战`
      }]
    };
  }

  function eventChoose(S, cmd) {
    if (!eventsApi || typeof eventsApi.choose !== 'function') return fail('event.unavailable', { reason: '事件模块未加载' });
    const res = eventsApi.choose(S, cmd.countryId, cmd.eventId, cmd.optionId);
    if (!res.ok) return fail(res.code, res.params);
    return res;
  }

  function dispatch(S, cmd) {
    if (!S || typeof S !== 'object' || !S.countries) return fail('state', {});
    if (!cmd || typeof cmd !== 'object' || typeof cmd.type !== 'string') return fail('bad_command', {});
    if (S.status === 'finished' && cmd.type !== 'time.setSpeed') {
      return fail('game.finished', { type: cmd.type, reason: '对局已结束，无法继续下达命令' });
    }
    if (cmd.type !== 'time.setSpeed' && cmd.countryId != null) {
      const actor = politics.findCountry(S, cmd.countryId);
      if (actor && actor.capitulated) return fail('country.capitulated', { countryId: cmd.countryId, type: cmd.type, reason: '国家已投降，无法执行该命令' });
    }
    switch (cmd.type) {
      case 'law.enact': return enactLaw(S, cmd);
      case 'time.setSpeed': return setSpeed(S, cmd);
      case 'research.start': return researchStart(S, cmd);
      case 'research.cancel': return researchCancel(S, cmd);
      case 'construction.add': return constructionAdd(S, cmd);
      case 'construction.cancel': return constructionCancel(S, cmd);
      case 'construction.pause': return constructionPause(S, cmd, true);
      case 'construction.resume': return constructionPause(S, cmd, false);
      case 'construction.move': return constructionMove(S, cmd);
      case 'production.assign': return productionAssign(S, cmd);
      case 'template.save': return templateSave(S, cmd);
      case 'training.enqueue': return trainingEnqueue(S, cmd);
      case 'training.cancel': return trainingCancel(S, cmd);
      case 'division.upgrade': return divisionUpgrade(S, cmd);
      case 'army.create': return armyCreate(S, cmd);
      case 'army.rename': return armyRename(S, cmd);
      case 'army.assignDivision': return armyAssign(S, cmd, false);
      case 'army.unassignDivision': return armyAssign(S, cmd, true);
      case 'army.setFront': return armySetFront(S, cmd);
      case 'army.setOffensiveLine': return armySetOffensiveLine(S, cmd);
      case 'army.startPlan': return armyStartPlan(S, cmd);
      case 'army.pausePlan': return armyPausePlan(S, cmd);
      case 'army.cancelPlan': return armyCancelPlan(S, cmd);
      case 'division.move': return divisionMove(S, cmd);
      case 'division.attack': return divisionAttack(S, cmd);
      case 'diplomacy.declareWar': return diplomacyDeclareWar(S, cmd);
      case 'event.choose': return eventChoose(S, cmd);
      default: return fail('unknown_command', { type: cmd.type });
    }
  }

  IA.sim.commands = Object.freeze({ dispatch });
})(typeof window !== 'undefined' ? window : globalThis);
