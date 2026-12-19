/* Iron Atlas · B5 师模板、征兵训练、部署与补员（纯函数，无 DOM/存储/系统时钟）
 * 模板由 4 类战斗营 + 3 类支援连组成，定义不可变版本；派生的属性/需求统一由本模块计算。
 * 人力池 = 控制省区数 × populationPerProvince × 人力比例修正 ×（1 + 人力倍率修正）。
 * 训练队列按日推进并按队列顺序优先领取装备；完成后在目标省区（须陆地连通可达）部署，
 * 装备不足时以缺编状态部署；现役师每日自动补员（人力/装备）并恢复组织度；升级到新模板版本消耗差额。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.recruitment || !IA.data.rules.production || !IA.sim.politics || !IA.core || !IA.core.util) return;
  const rules = IA.data.rules;
  const R = rules.recruitment;
  const SP = rules.supply || null;
  const politics = IA.sim.politics;
  const supply = IA.sim.supply || null;
  const clamp = IA.core.util.clamp;
  const EQUIP_KEYS = rules.production.lineOrder.slice();
  const MAX_TEMPLATE_NAME = 24;

  function roundTo(v, digits) {
    const p = Math.pow(10, digits == null ? 1 : digits);
    const r = Math.round((v + Number.EPSILON) * p) / p;
    return Object.is(r, -0) ? 0 : r;
  }
  function failStatus(code, reason, extra) {
    return { ...(extra || {}), available: false, code, reason };
  }

  /* ── 模板与派生属性 ─────────────────────────────────────────── */
  function battalionDef(id) { return R.battalions[id] || null; }
  function supportDef(id) { return R.supports[id] || null; }

  function deriveStats(country, battalions, supports) {
    if (!Array.isArray(battalions) || !Array.isArray(supports)) return null;
    if (battalions.length < 1 || battalions.length > R.maxBattalions) return null;
    if (supports.length > R.maxSupports) return null;
    for (const id of battalions) if (typeof id !== 'string' || !R.battalions[id]) return null;
    for (const id of supports) if (typeof id !== 'string' || !R.supports[id]) return null;
    const mods = politics.combinedModifiers(country);
    const equipment = {};
    for (const k of EQUIP_KEYS) equipment[k] = 0;
    let manpower = 0, width = 0, hp = 0, orgSum = 0, soft = 0, hard = 0, def = 0, bt = 0, armor = 0, pierce = 0;
    let speed = Infinity, supply = 0, maxTrain = 0;
    for (const id of battalions) {
      const u = R.battalions[id];
      manpower += u.manpower; width += u.width; hp += u.hp;
      const grp = u.group;
      let orgMult = 1;
      if (grp === 'artillery') orgMult += mods.artilleryOrgMult || 0;
      else if (grp === 'armor') orgMult += mods.armorOrgMult || 0;
      orgSum += u.org * orgMult;
      const softMod = grp === 'infantry' ? (mods.infantrySoftAttackMult || 0) : grp === 'artillery' ? (mods.artillerySoftAttackMult || 0) : (mods.armorSoftAttackMult || 0);
      const hardMod = grp === 'infantry' ? (mods.infantryHardAttackMult || 0) : grp === 'artillery' ? (mods.artilleryHardAttackMult || 0) : (mods.armorHardAttackMult || 0);
      const defMod = grp === 'infantry' ? (mods.infantryDefenseMult || 0) : 0;
      const btMod = grp === 'armor' ? (mods.armorBreakthroughMult || 0) : 0;
      soft += u.softAttack * (1 + softMod);
      hard += u.hardAttack * (1 + hardMod);
      def += u.defense * (1 + defMod);
      bt += u.breakthrough * (1 + btMod);
      armor = Math.max(armor, u.armor);
      pierce = Math.max(pierce, u.piercing);
      speed = Math.min(speed, u.speed);
      supply += u.supply;
      maxTrain = Math.max(maxTrain, u.trainDays);
      for (const k of EQUIP_KEYS) equipment[k] += u.equipment[k] || 0;
    }
    let supportOrg = 0, supportSoft = 0, supportDef = 0, supportSpeed = 0, supportHp = 0;
    for (const id of supports) {
      const s = R.supports[id];
      manpower += s.manpower;
      supportOrg += s.orgBonus || 0;
      supportSoft += s.softAttackBonus || 0;
      supportDef += s.defenseBonus || 0;
      supportSpeed += s.speedBonus || 0;
      supportHp += s.hpBonus || 0;
      maxTrain = Math.max(maxTrain, s.trainDays);
      for (const k of EQUIP_KEYS) equipment[k] += s.equipment[k] || 0;
    }
    const totalUnits = battalions.length + supports.length;
    const baseAvg = orgSum / battalions.length;
    const org = clamp(roundTo((baseAvg + supportOrg) * (1 + (mods.armyOrgMult || 0)), 1), 1, R.maxOrg);
    const speedBase = (speed === Infinity ? 0 : speed) * (1 + (mods.armySpeedMult || 0)) + supportSpeed;
    return {
      battalions: battalions.slice(), supports: supports.slice(),
      manpower, trainingDays: maxTrain + (totalUnits - 1),
      width, hp: hp + supportHp,
      org, softAttack: roundTo(soft + supportSoft, 1), hardAttack: roundTo(hard, 1),
      defense: roundTo(def + supportDef, 1), breakthrough: roundTo(bt, 1),
      armor: roundTo(armor, 1), piercing: roundTo(pierce, 1), speed: roundTo(speedBase, 1),
      supply: roundTo((supply + 0.5 * supports.length) * (1 + (mods.supplyConsumptionMult || 0)), 2),
      equipment
    };
  }

  function previewTemplate(country, battalions, supports) {
    return deriveStats(country, battalions, supports);
  }
  function findTemplate(country, templateId, version) {
    if (!country || !Array.isArray(country.templates)) return null;
    const list = country.templates.filter(t => t && t.id === templateId);
    if (!list.length) return null;
    if (version == null) return list.reduce((best, t) => (!best || t.version > best.version ? t : best), null);
    return list.find(t => t.version === version) || null;
  }
  function latestTemplate(country, templateId) { return findTemplate(country, templateId, null); }
  function templateStats(country, template) {
    if (!template) return null;
    const stats = deriveStats(country, template.battalions, template.supports);
    if (!stats) return null;
    return { ...stats, id: template.id, version: template.version, name: template.name, createdDay: template.createdDay };
  }
  function primaryGroup(country, division) {
    if (!division) return 'infantry';
    const tpl = findTemplate(country, division.templateId, division.templateVersion);
    if (!tpl || !Array.isArray(tpl.battalions)) return 'infantry';
    const counts = { infantry: 0, artillery: 0, armor: 0, motorized: 0 };
    for (const id of tpl.battalions) {
      const u = R.battalions[id];
      if (u && counts[u.group] != null) counts[u.group]++;
    }
    const priority = ['armor', 'motorized', 'artillery', 'infantry'];
    let best = 'infantry', bestN = -1;
    for (const g of priority) if (counts[g] > bestN) { best = g; bestN = counts[g]; }
    return best;
  }
  function primaryGlyph(country, division) {
    const g = primaryGroup(country, division);
    return g === 'armor' ? 'armor' : g === 'artillery' ? 'arty' : g === 'motorized' ? 'motorized' : 'inf';
  }
  function copyEquipment(src) {
    const out = {};
    for (const k of EQUIP_KEYS) out[k] = Math.max(0, Math.round(Number(src && src[k]) || 0));
    return out;
  }

  /* ── 人力池 ─────────────────────────────────────────────────── */
  function manpowerMax(S, country) {
    if (!country) return 0;
    const owned = S && Array.isArray(S.provinces) ? S.provinces.filter(p => p.controller === country.id).length : 0;
    const mods = politics.combinedModifiers(country);
    const ratio = mods.manpowerRatio || 0;
    const mult = 1 + (mods.manpowerRatioMult || 0);
    return Math.max(0, Math.floor(owned * R.populationPerProvince * ratio * mult + 1e-9));
  }
  function syncManpowerMax(S, country) {
    const next = manpowerMax(S, country);
    const prev = Number.isInteger(country.manpowerMax) ? country.manpowerMax : 0;
    let pool = Number.isFinite(country.manpower) ? Math.max(0, Math.round(country.manpower)) : 0;
    if (next > prev) pool += (next - prev);
    else if (next < prev) pool = Math.min(pool, next);
    country.manpowerMax = next;
    country.manpower = clamp(pool, 0, next);
    return { before: prev, after: next, delta: next - prev };
  }

  /* ── 目标省区连通性（仅陆地，己方控制省区） ─────────────────── */
  function controlledMap(S, countryId) {
    const map = new Map();
    for (const p of S.provinces) if (p.controller === countryId) map.set(p.id, p);
    return map;
  }
  function reachableProvinces(S, countryId) {
    const country = politics.findCountry(S, countryId);
    if (!country) return [];
    const map = controlledMap(S, countryId);
    const seen = new Set();
    if (!map.has(country.capital)) return [];
    const stack = [country.capital];
    seen.add(country.capital);
    while (stack.length) {
      const cur = map.get(stack.pop());
      if (!cur) continue;
      for (const nb of cur.adjacent || []) {
        if (!map.has(nb) || seen.has(nb)) continue;
        seen.add(nb); stack.push(nb);
      }
    }
    const ordered = [...seen].sort();
    const cap = country.capital;
    return ordered.sort((a, b) => (a === cap ? -1 : b === cap ? 1 : a.localeCompare(b, 'en', { numeric: true })));
  }
  function isReachable(S, countryId, provinceId) {
    const country = politics.findCountry(S, countryId);
    if (!country) return false;
    const map = controlledMap(S, countryId);
    if (!map.has(country.capital) || !map.has(provinceId)) return false;
    if (provinceId === country.capital) return true;
    const seen = new Set([country.capital]);
    const stack = [country.capital];
    while (stack.length) {
      const cur = map.get(stack.pop());
      if (!cur) continue;
      for (const nb of cur.adjacent || []) {
        if (!map.has(nb) || seen.has(nb)) continue;
        if (nb === provinceId) return true;
        seen.add(nb); stack.push(nb);
      }
    }
    return false;
  }
  function resolveDeployProvince(S, country, preferredId) {
    const map = controlledMap(S, country.id);
    if (preferredId && map.has(preferredId) && isReachable(S, country.id, preferredId)) return preferredId;
    if (country.capital && map.has(country.capital)) return country.capital;
    for (const p of S.provinces) {
      if (map.has(p.id) && isReachable(S, country.id, p.id)) return p.id;
    }
    return null;
  }

  /* ── 保存模板版本校验 ───────────────────────────────────────── */
  function saveStatus(S, countryId, spec) {
    const country = politics.findCountry(S, countryId);
    if (!country || !Array.isArray(country.templates)) return failStatus('country', '国家不存在', { templateId: null, version: 0 });
    spec = spec || {};
    const hasId = spec.templateId != null && spec.templateId !== '';
    let latest = null, templateId;
    if (hasId) {
      if (typeof spec.templateId !== 'string' || !spec.templateId.trim()) return failStatus('template.unknown', '模板不存在', { templateId: null, version: 0 });
      latest = latestTemplate(country, spec.templateId);
      if (!latest) return failStatus('template.unknown', '模板不存在', { templateId: spec.templateId, version: 0 });
      templateId = spec.templateId;
    } else {
      templateId = 'custom-' + (country.nextTemplateSeq || 1);
    }
    const version = latest ? latest.version + 1 : 1;
    let name = spec.name;
    if (name == null && latest) name = latest.name;
    if (typeof name !== 'string' || !name.trim()) {
      return failStatus('template.invalid_name', '模板名称不能为空', { templateId, version });
    }
    name = name.trim();
    if (name.length > MAX_TEMPLATE_NAME) {
      return failStatus('template.invalid_name', `模板名称不能超过 ${MAX_TEMPLATE_NAME} 个字符`, { templateId, version });
    }
    const battalions = spec.battalions;
    if (!Array.isArray(battalions) || battalions.length < 1 || battalions.length > R.maxBattalions) {
      return failStatus('template.battalions.invalid', `战斗营数量必须为 1–${R.maxBattalions} 个`, { templateId, version });
    }
    for (const id of battalions) {
      if (typeof id !== 'string' || !R.battalions[id]) {
        return failStatus('template.battalions.invalid', '包含未知战斗营类型', { templateId, version });
      }
    }
    const supports = spec.supports == null ? [] : spec.supports;
    if (!Array.isArray(supports) || supports.length > R.maxSupports) {
      return failStatus('template.supports.invalid', `支援连数量必须为 0–${R.maxSupports} 个`, { templateId, version });
    }
    for (const id of supports) {
      if (typeof id !== 'string' || !R.supports[id]) {
        return failStatus('template.supports.invalid', '包含未知支援连类型', { templateId, version });
      }
    }
    if (latest
      && latest.name === name
      && latest.battalions.length === battalions.length && latest.battalions.every((x, i) => x === battalions[i])
      && latest.supports.length === supports.length && latest.supports.every((x, i) => x === supports[i])) {
      return failStatus('template.unchanged', `与「${latest.name}」v${latest.version} 完全相同，无需保存新版本`, { templateId, version: latest.version, latest });
    }
    const stats = deriveStats(country, battalions, supports);
    return {
      available: true, code: 'ok', reason: `可保存为「${name}」v${version}（人力 ${stats.manpower}，训练 ${stats.trainingDays} 日）`,
      templateId, version, latestVersion: latest ? latest.version : 0, name,
      battalions: battalions.slice(), supports: supports.slice(), stats, latest
    };
  }

  /* ── 征兵/训练校验 ──────────────────────────────────────────── */
  function trainingStatus(S, countryId, templateId, count, targetProvinceId) {
    const country = politics.findCountry(S, countryId);
    if (!country || !Array.isArray(country.divisions) || !country.training) {
      return failStatus('country', '国家不存在', { template: null, stats: null });
    }
    const template = typeof templateId === 'string' ? latestTemplate(country, templateId) : null;
    const stats = template ? templateStats(country, template) : null;
    if (!template || !stats) return failStatus('template.unknown', '模板不存在', { template: null, stats: null });
    const base = { template, stats, count, targetProvinceId, targetProvince: null, trainingDays: stats.trainingDays, manpowerRequired: 0 };
    if (!Number.isInteger(count) || count < 1 || count > R.maxTrainingPerOrder) {
      return { ...base, ...failStatus('training.count.invalid', `征召数量必须为 1–${R.maxTrainingPerOrder} 的整数`) };
    }
    const manpowerRequired = stats.manpower * count;
    base.manpowerRequired = manpowerRequired;
    const prov = S.provinces.find(p => p.id === targetProvinceId);
    if (!prov || prov.controller !== country.id) {
      return { ...base, ...failStatus('training.target.invalid', '部署目标必须为己方控制的省区') };
    }
    base.targetProvince = prov;
    if (!isReachable(S, country.id, prov.id)) {
      return { ...base, ...failStatus('training.target.disconnected', `目标省区「${prov.name}」与首都陆地不连通`) };
    }
    if (country.training.queue.length >= R.maxQueueLength) {
      return { ...base, ...failStatus('training.queue_full', `训练队列已满（${R.maxQueueLength} 项）`) };
    }
    if (country.manpower < manpowerRequired) {
      return { ...base, ...failStatus('training.manpower.insufficient', `人力不足（需 ${manpowerRequired}，可用 ${country.manpower}）`, { required: manpowerRequired, availableManpower: country.manpower }) };
    }
    return {
      ...base, available: true, code: 'ok',
      reason: `可征召 ${count} 个「${template.name}」：消耗 ${manpowerRequired} 人力，训练 ${stats.trainingDays} 日，部署至「${prov.name}」`
    };
  }

  /* ── 师状态与升级差额 ───────────────────────────────────────── */
  function computeFill(stats, manpower, equipment) {
    const manpowerRatio = stats.manpower > 0 ? clamp((Number(manpower) || 0) / stats.manpower, 0, 1) : 1;
    let equipmentRatio = 1;
    for (const k of EQUIP_KEYS) {
      const need = stats.equipment[k] || 0;
      if (need <= 0) continue;
      equipmentRatio = Math.min(equipmentRatio, clamp((Number(equipment && equipment[k]) || 0) / need, 0, 1));
    }
    const fill = 0.5 * manpowerRatio + 0.5 * equipmentRatio;
    return { manpowerRatio, equipmentRatio, fill, strength: Math.round(fill * 1000) / 10 };
  }
  function upgradeDelta(country, division, oldStats, newTemplate) {
    const newStats = templateStats(country, newTemplate);
    if (!newStats) return null;
    const extraEquipment = {}, excessEquipment = {}, missingEquipment = {};
    let requiredEquipment = 0, totalMissing = 0;
    for (const k of EQUIP_KEYS) {
      const cur = Math.min(division.equipment[k] || 0, oldStats.equipment[k] || 0);
      const next = newStats.equipment[k] || 0;
      const extra = Math.max(0, next - cur);
      const excess = Math.max(0, cur - next);
      const avail = Math.max(0, country.equipment[k] || 0);
      const miss = Math.max(0, extra - avail);
      extraEquipment[k] = extra; excessEquipment[k] = excess; missingEquipment[k] = miss;
      requiredEquipment += extra; totalMissing += miss;
    }
    const extraManpower = Math.max(0, newStats.manpower - division.manpower);
    const excessManpower = Math.max(0, division.manpower - newStats.manpower);
    const availManpower = Math.max(0, country.manpower || 0);
    const missingManpower = Math.max(0, extraManpower - availManpower);
    const maxOrg = Math.min(R.maxOrg, newStats.org);
    return {
      newTemplate, newStats, maxOrg,
      extraEquipment, excessEquipment, missingEquipment, requiredEquipment, totalMissing,
      extraManpower, excessManpower, availManpower, missingManpower
    };
  }
  function divisionStatus(country, division) {
    if (!country || !division) return null;
    const template = findTemplate(country, division.templateId, division.templateVersion);
    if (!template) return null;
    const stats = templateStats(country, template);
    if (!stats) return null;
    const latest = latestTemplate(country, division.templateId);
    const fill = computeFill(stats, division.manpower, division.equipment);
    const missingEquipment = {};
    for (const k of EQUIP_KEYS) missingEquipment[k] = Math.max(0, (stats.equipment[k] || 0) - (division.equipment[k] || 0));
    const missingManpower = Math.max(0, stats.manpower - division.manpower);
    const maxOrg = Math.min(R.maxOrg, stats.org);
    let upgrade = null;
    if (latest && latest.version > division.templateVersion) {
      const delta = upgradeDelta(country, division, stats, latest);
      if (delta) {
        const noEquip = delta.totalMissing > 0;
        const noMan = delta.missingManpower > 0;
        const orgPenalty = roundTo(Math.min(division.org || 0, 100) * (1 - R.upgradeOrgPenalty), 1);
        upgrade = {
          ...delta, available: !noEquip && !noMan,
          code: noEquip ? 'division.upgrade.insufficient_equipment' : noMan ? 'division.upgrade.insufficient_manpower' : 'ok',
          reason: noEquip ? '装备库存不足，无法换装到最新模板' : noMan ? `人力不足（需 ${delta.extraManpower}，可用 ${delta.availManpower}）` : `可升级至 v${latest.version}，组织度将降至 ${orgPenalty}`,
          orgPenalty
        };
      }
    }
    return {
      division, template, stats, latest,
      maxOrg, org: division.org, manpower: division.manpower, equipment: copyEquipment(division.equipment),
      manpowerRatio: fill.manpowerRatio, equipmentRatio: fill.equipmentRatio, fill: fill.fill, strength: fill.strength,
      missingManpower, missingEquipment,
      isFull: fill.fill >= 1 - 1e-9 && missingManpower === 0,
      canUpgrade: !!(latest && latest.version > division.templateVersion),
      upgrade
    };
  }
  function upgradeStatus(S, countryId, divisionId) {
    const country = politics.findCountry(S, countryId);
    if (!country || !Array.isArray(country.divisions)) return failStatus('country', '国家不存在');
    const division = country.divisions.find(d => d.id === divisionId);
    if (!division) return failStatus('division.unknown', '师不存在', { divisionId });
    const status = divisionStatus(country, division);
    if (!status) return failStatus('division.invalid', '师的模板版本无效', { divisionId });
    if (!status.canUpgrade) {
      return failStatus('division.upgrade.latest', `已使用最新模板 v${division.templateVersion}`, { division, status });
    }
    const up = status.upgrade;
    return {
      available: up.available, code: up.code, reason: up.reason,
      division, status, fromVersion: division.templateVersion, toVersion: status.latest.version,
      up
    };
  }

  /* ── 日结：训练队列 → 部署 → 补员与组织度恢复 ──────────────── */
  function settleDaily(S) {
    const events = [];
    if (!S || !Array.isArray(S.countries)) return events;
    const supply = IA.sim.supply || null;
    const day = politics.dayNumber(S.clock);
    for (const country of S.countries) {
      if (!Array.isArray(country.templates) || !country.training || !Array.isArray(country.divisions)) continue;
      syncManpowerMax(S, country);
      const activeBefore = country.divisions.slice();
      const remaining = [];
      for (const item of country.training.queue) {
        const template = findTemplate(country, item.templateId, item.templateVersion);
        if (!template) { remaining.push(item); continue; }
        const stats = templateStats(country, template);
        if (!stats) { remaining.push(item); continue; }
        // 1) 按队列顺序用库存装备填充本订单
        for (const k of EQUIP_KEYS) {
          const totalNeed = (stats.equipment[k] || 0) * item.count;
          let filled = Math.max(0, Math.min(totalNeed, Number(item.equipmentFilled && item.equipmentFilled[k]) || 0));
          const missing = totalNeed - filled;
          if (missing > 0) {
            const stock = Math.max(0, Number(country.equipment[k]) || 0);
            const take = Math.min(missing, stock);
            if (take > 0) { country.equipment[k] = stock - take; filled += take; }
          }
          item.equipmentFilled[k] = filled;
        }
        // 2) 训练进度推进
        item.progress = Math.min(item.trainingDays, (Number(item.progress) || 0) + 1);
        if (item.progress < item.trainingDays) { remaining.push(item); continue; }
        // 3) 完成：在目标省区部署（若失联则回退至首都/可达省区）
        const target = resolveDeployProvince(S, country, item.targetProvinceId);
        if (!target) { remaining.push(item); continue; }
        const divisions = [];
        for (let j = 0; j < item.count; j++) {
          const equipment = {};
          for (const k of EQUIP_KEYS) {
            const total = Math.max(0, Number(item.equipmentFilled[k]) || 0);
            const base = Math.floor(total / item.count);
            equipment[k] = base + (j < total % item.count ? 1 : 0);
          }
          const fill = computeFill(stats, stats.manpower, equipment);
          const idNum = country.nextDivisionId || (country.divisions.length + 1);
          const id = 'd' + idNum;
          country.nextDivisionId = idNum + 1;
          const div = {
            id, name: `${template.name} ${idNum}`,
            templateId: item.templateId, templateVersion: item.templateVersion,
            provinceId: target, armyId: null,
            manpower: stats.manpower, equipment,
            org: clamp(roundTo(stats.org * fill.fill, 1), 0, Math.min(R.maxOrg, stats.org)),
            order: null
          };
          country.divisions.push(div);
          divisions.push({ id: div.id, name: div.name, provinceId: target, org: div.org, manpower: div.manpower, equipment: copyEquipment(equipment), strength: fill.strength });
        }
        item.targetProvinceId = target;
        if (S.stats) S.stats.divisionsTrained = (S.stats.divisionsTrained || 0) + item.count;
        events.push({
          type: 'training.completed', clock: S.clock, day, countryId: country.id,
          trainingId: item.id, templateId: item.templateId, templateVersion: item.templateVersion,
          templateName: template.name, name: template.name, count: item.count,
          targetProvinceId: target, targetProvinceName: (S.provinces.find(p => p.id === target) || {}).name || target,
          divisions
        });
      }
      country.training.queue = remaining;
      // 4) 现役师补员（人力池 + 装备库存）与组织度恢复；新部署师从次日起补员
      //    B8：按所在省区补给比例缩放补员/装备补充与组织度恢复，短缺/断供按日造成人力与装备损耗
      for (const d of activeBefore) {
        const template = findTemplate(country, d.templateId, d.templateVersion);
        if (!template) continue;
        const stats = templateStats(country, template);
        if (!stats) continue;
        const beforeFill = computeFill(stats, d.manpower, d.equipment);
        const orgBefore = d.org;
        const sup = supply ? supply.forDivision(S, country, d) : { status: 'supplied', ratio: 1 };
        const supRatio = clamp(Number(sup.ratio == null ? 1 : sup.ratio), 0, 1);
        const orgFloor = SP ? Math.max(0, Number(SP.orgRecoveryFloor) || 0) : 0;
        const reinforceFloor = SP ? Math.max(0, Number(SP.reinforceFloor) || 0) : 0;
        const orgMult = orgFloor + (1 - orgFloor) * supRatio;
        const reinfMult = reinforceFloor + (1 - reinforceFloor) * supRatio;
        let manpowerAdded = 0;
        const equipmentAdded = {};
        for (const k of EQUIP_KEYS) equipmentAdded[k] = 0;
        let changed = false;
        const missingMan = Math.max(0, stats.manpower - d.manpower);
        if (missingMan > 0 && country.manpower > 0 && reinfMult > 0) {
          const allowMan = reinfMult >= 1 - 1e-9 ? missingMan : Math.floor(missingMan * reinfMult);
          const take = Math.min(allowMan, country.manpower);
          if (take > 0) { country.manpower -= take; d.manpower += take; manpowerAdded = take; changed = true; }
        }
        for (const k of EQUIP_KEYS) {
          const need = stats.equipment[k] || 0;
          const cur = Math.min(Number(d.equipment[k]) || 0, need);
          d.equipment[k] = cur;
          const missing = need - cur;
          if (missing > 0 && reinfMult > 0) {
            const allow = reinfMult >= 1 - 1e-9 ? missing : Math.floor(missing * reinfMult);
            const take = Math.min(allow, Math.max(0, Number(country.equipment[k]) || 0));
            if (take > 0) { country.equipment[k] -= take; d.equipment[k] += take; equipmentAdded[k] = take; changed = true; }
          }
        }
        const maxOrg = Math.min(R.maxOrg, stats.org);
        if (d.org < maxOrg && orgMult > 0) {
          const T = IA.sim.terrain;
          const prov = S.provinces.find(p => p.id === d.provinceId);
          const terrainMult = T && prov ? T.orgRecoveryMult(prov.terrain) : 1;
          const lakeBonus = T ? T.lakeOrgBonus(S, d.provinceId) : 0;
          const nextOrg = Math.min(maxOrg, roundTo(d.org + (R.orgRecoveryPerDay * terrainMult + lakeBonus) * orgMult, 1));
          if (nextOrg !== d.org) { d.org = nextOrg; changed = true; }
        }
        if (changed) {
          const afterFill = computeFill(stats, d.manpower, d.equipment);
          events.push({
            type: 'division.reinforced', clock: S.clock, day, countryId: country.id,
            divisionId: d.id, divisionName: d.name, provinceId: d.provinceId,
            manpowerAdded, equipmentAdded,
            orgBefore, orgAfter: d.org,
            strengthBefore: beforeFill.strength, strengthAfter: afterFill.strength,
            supplyStatus: sup.status, supplyRatio: supRatio
          });
        }
        if (SP && supRatio < 1 - 1e-9 && d.manpower > 0) {
          const rate = Math.max(0, Number(SP.attritionPerDay) || 0) * (1 - supRatio);
          let manLoss = Math.floor(d.manpower * rate);
          if (supRatio <= 1e-9 && manLoss < 1) manLoss = 1;
          if (manLoss > 0) {
            const oldMan = d.manpower;
            d.manpower = Math.max(0, oldMan - manLoss);
            manLoss = oldMan - d.manpower;
            const manRatio = oldMan > 0 ? d.manpower / oldMan : 1;
            let eqLost = 0;
            for (const k of EQUIP_KEYS) {
              const oldEq = Math.max(0, Number(d.equipment[k]) || 0);
              const newEq = Math.max(0, Math.round(oldEq * manRatio));
              if (newEq !== oldEq) { d.equipment[k] = newEq; eqLost += oldEq - newEq; }
            }
            events.push({
              type: 'division.attrition', clock: S.clock, day, countryId: country.id,
              divisionId: d.id, divisionName: d.name, provinceId: d.provinceId,
              supplyStatus: sup.status, supplyRatio: supRatio,
              manpowerLoss: manLoss, equipmentLost: eqLost, orgBefore: d.org, orgAfter: d.org
            });
          }
        }
      }
    }
    return events;
  }

  IA.sim.recruitment = Object.freeze({
    EQUIP_KEYS, battalionDef, supportDef, deriveStats, previewTemplate,
    findTemplate, latestTemplate, templateStats, primaryGroup, primaryGlyph,
    saveStatus, trainingStatus, upgradeStatus, divisionStatus,
    reachableProvinces, isReachable, resolveDeployProvince,
    manpowerMax, syncManpowerMax, settleDaily
  });
})(typeof window !== 'undefined' ? window : globalThis);
