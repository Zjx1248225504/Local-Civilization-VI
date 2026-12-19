/* Iron Atlas · B7 陆战、占领与投降（纯函数，无 DOM/存储/系统时钟）
 * 每小时：既有战斗按“地形宽度与师宽度”选出双方参战师（超出为预备队）→
 * 软/硬攻与防御/突破、地形/要塞、装甲/穿深优势计算双方对组织度与人力/装备的伤害 →
 * 失败方撤退到相邻己方控制省区（无退路则歼灭）、进攻方组织度耗尽则停止进攻并留在原地 →
 * 防守方清空后攻方进入并占领省区；无防守省区直接占领；更新胜利点并检查投降（首都失守且失去胜利点≥阈值，或无可战师且人力耗尽）。
 * 攻击命令来自 operations 的移动/计划同一接口；`diplomacy.declareWar` 提供 B7 最小宣战入口（完整外交/事件/和会仍属 B9/C2）。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.combat || !IA.sim.politics || !IA.sim.recruitment || !IA.sim.operations || !IA.core || !IA.core.util) return;
  const rules = IA.data.rules;
  const C = rules.combat;
  const politics = IA.sim.politics;
  const recruitment = IA.sim.recruitment;
  const operations = IA.sim.operations;
  const supply = IA.sim.supply || null;
  const clamp = IA.core.util.clamp;

  function roundTo(v, digits) {
    const p = Math.pow(10, digits == null ? 1 : digits);
    const r = Math.round((v + Number.EPSILON) * p) / p;
    return Object.is(r, -0) ? 0 : r;
  }
  function compareId(a, b) {
    const na = parseInt(String(a).replace(/^\D+/, ''), 10);
    const nb = parseInt(String(b).replace(/^\D+/, ''), 10);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  }
  function countryById(S, id) { return politics.findCountry(S, id); }
  function terrainDef(terrain) { return C.terrain[terrain] || C.terrain.plains; }
  function pushLog(S, entry) {
    if (!Array.isArray(S.log)) return;
    S.log.push(entry);
    if (S.log.length > (C.maxLogEntries || 200)) S.log.splice(0, S.log.length - (C.maxLogEntries || 200));
  }
  function fail(code, reason, extra) { return { ...(extra || {}), available: false, code, reason }; }

  /* ── 最小宣战入口（B7；完整外交/事件/和会在 B9/C2） ─────────── */
  function warStatus(S, countryId, targetCountryId) {
    const country = countryById(S, countryId);
    if (!country) return fail('country', '国家不存在', { countryId: countryId == null ? null : countryId });
    if (typeof targetCountryId !== 'string' || !targetCountryId || targetCountryId === countryId) {
      return fail('diplomacy.target.invalid', '宣战目标国家无效', { targetCountryId: targetCountryId == null ? null : targetCountryId });
    }
    const target = countryById(S, targetCountryId);
    if (!target) return fail('diplomacy.target.invalid', '宣战目标国家不存在', { targetCountryId });
    if (country.capitulated) return fail('country.capitulated', '本国已投降，无法宣战', { targetCountryId });
    if (target.capitulated) return fail('diplomacy.target.capitulated', `「${target.name}」已投降，无法宣战`, { targetCountryId });
    if (country.atWar && target.atWar) return fail('diplomacy.already_at_war', `已与「${target.name}」处于战争状态`, { targetCountryId });
    return {
      available: true, code: 'ok', country, target,
      reason: `可向「${target.name}」宣战（B7 最小宣战入口；完整外交/事件/和会在 B9/C2 接入）`
    };
  }

  /* ── 胜利点与投降 ───────────────────────────────────────────── */
  function vpStats(S, countryId) {
    const country = countryById(S, countryId);
    let totalVp = 0, lostVp = 0;
    if (S && Array.isArray(S.provinces)) {
      for (const p of S.provinces) {
        if (p.owner !== countryId) continue;
        totalVp += (Number(p.vp) || 0);
        if (p.controller !== countryId) lostVp += (Number(p.vp) || 0);
      }
    }
    const capital = country ? S.provinces.find(p => p.id === country.capital) : null;
    const capitalLost = !!country && (!capital || capital.controller !== countryId);
    return {
      totalVp, lostVp, capitalLost,
      ratio: totalVp > 0 ? roundTo(lostVp / totalVp, 4) : 0,
      threshold: C.capitulationVpRatio
    };
  }
  function checkCapitulation(S, countryId, byCountryId) {
    const country = countryById(S, countryId);
    if (!country || country.capitulated) return null;
    const vp = vpStats(S, countryId);
    const noForce = country.divisions.filter(d => d.org > 0 && d.manpower > 0).length === 0 && country.manpower <= 0;
    const byVp = vp.capitalLost && vp.totalVp > 0 && (vp.lostVp / vp.totalVp) >= C.capitulationVpRatio - 1e-9;
    if (!byVp && !noForce) return null;
    const conqueror = byCountryId && byCountryId !== countryId ? countryById(S, byCountryId) : null;
    country.capitulated = true;
    country.atWar = false;
    country.divisions = [];
    if (country.training && Array.isArray(country.training.queue)) country.training.queue = [];
    for (const army of country.armies || []) { army.front = null; army.plan = null; }
    country.manpower = 0;
    country.manpowerMax = 0;
    if (conqueror) {
      for (const p of S.provinces) if (p.controller === countryId) p.controller = conqueror.id;
    }
    reassignTrainingTargets(S);
    refreshFronts(S);
    cleanupInvalidOrders(S);
    if (Array.isArray(S.battles)) {
      S.battles = S.battles.filter(b => b.attackerCountryId !== countryId && b.defenderCountryId !== countryId);
    }
    if (S.stats) S.stats.countriesCapitulated = (S.stats.countriesCapitulated || 0) + 1;
    const day = politics.dayNumber(S.clock);
    const ev = {
      type: 'country.capitulated', clock: S.clock, day,
      countryId: country.id, countryName: country.name,
      byCountryId: conqueror ? conqueror.id : null,
      byCountryName: conqueror ? conqueror.name : null,
      reason: byVp ? 'capital_and_vp' : 'no_forces',
      capitalLost: vp.capitalLost, lostVp: vp.lostVp, totalVp: vp.totalVp, vpRatio: vp.ratio
    };
    pushLog(S, { clock: S.clock, day, type: 'country.capitulated', countryId: country.id, byCountryId: ev.byCountryId, reason: ev.reason, lostVp: vp.lostVp, totalVp: vp.totalVp });
    return ev;
  }

  function refreshFronts(S) {
    if (!S || !Array.isArray(S.countries)) return;
    const byId = new Map(S.provinces.map(p => [p.id, p]));
    for (const country of S.countries) {
      if (!Array.isArray(country.armies)) continue;
      for (const army of country.armies) {
        if (!army.front) continue;
        const enemyId = army.front.enemyCountryId;
        const border = operations.frontProvinces(S, country.id, enemyId);
        if (!border.length) {
          army.front = null;
          if (army.plan) {
            operations.clearPlanOrders(country, army);
            army.plan = null;
          }
          continue;
        }
        army.front.provinceIds = border;
        if (army.plan) {
          const borderSet = new Set(border);
          const valid = army.plan.targetProvinceIds.filter(id => {
            const p = byId.get(id);
            return p && p.controller === enemyId && (p.adjacent || []).some(nb => borderSet.has(nb));
          });
          if (!valid.length) {
            operations.clearPlanOrders(country, army);
            army.plan = null;
          } else if (valid.length !== army.plan.targetProvinceIds.length) {
            army.plan.targetProvinceIds = valid;
          }
        }
      }
    }
  }

  /* ── 编制/宽度/伤害 ─────────────────────────────────────────── */
  function selectActive(country, divs, widthCap) {
    const active = [], reserve = [], unready = [];
    let used = 0;
    for (const d of divs) {
      const st = recruitment.divisionStatus(country, d);
      if (!st) continue;
      if (!(d.org > 0) || !(d.manpower > 0)) { unready.push(d); continue; }
      const w = st.stats.width || 1;
      if (active.length && used + w > widthCap) { reserve.push(d); continue; }
      active.push({ division: d, status: st, width: w });
      used += w;
    }
    return { active, reserve, unready, used, widthCap };
  }
  function sideProfile(country, entries, isDefender, province) {
    const terrain = terrainDef(province.terrain);
    const mods = politics.combinedModifiers(country);
    const fortBonus = (province.fort || 0) * C.fortDefenseBonus * (1 + (mods.entrenchmentBonus || 0));
    const defenseMult = isDefender ? (1 + terrain.defenseBonus + fortBonus) : 1;
    let rawAttack = 0, defenseValue = 0, maxArmor = 0, maxPiercing = 0, width = 0;
    for (const e of entries) {
      const st = e.status.stats;
      rawAttack += (st.softAttack * C.softAttackWeight + st.hardAttack * C.hardAttackWeight) * e.status.fill;
      defenseValue += (isDefender ? st.defense : st.breakthrough) * defenseMult;
      maxArmor = Math.max(maxArmor, st.armor);
      maxPiercing = Math.max(maxPiercing, st.piercing);
      width += e.width;
    }
    return { rawAttack, defenseValue, maxArmor, maxPiercing, width, terrain, fortBonus, defenseMult };
  }
  function applyDamage(division, dmg) {
    if (!(dmg > 0)) return { casualties: 0, equipmentLost: 0 };
    division.org = Math.max(0, roundTo((Number(division.org) || 0) - dmg, 1));
    const oldMan = Math.max(0, Number(division.manpower) || 0);
    const cas = Math.min(oldMan, Math.max(0, Math.round(dmg * C.manpowerLossPerOrgDamage)));
    let lost = 0;
    if (cas > 0 && oldMan > 0) {
      division.manpower = oldMan - cas;
      const ratio = division.manpower / oldMan;
      for (const k of recruitment.EQUIP_KEYS) {
        const oldEq = Math.max(0, Number(division.equipment && division.equipment[k]) || 0);
        const newEq = Math.max(0, Math.round(oldEq * ratio));
        if (division.equipment) division.equipment[k] = newEq;
        lost += (oldEq - newEq);
      }
    }
    return { casualties: cas, equipmentLost: lost };
  }
  function battleInfo(S, battle) {
    if (!battle) return null;
    const attacker = countryById(S, battle.attackerCountryId);
    const defender = countryById(S, battle.defenderCountryId);
    const province = S.provinces.find(p => p.id === battle.provinceId);
    if (!attacker || !defender || !province) return null;
    const widthCap = terrainDef(province.terrain).width;
    const attDivs = attacker.divisions.filter(d => d.order && d.order.type === 'attack' && d.order.targetProvinceId === province.id);
    const defDivs = defender.divisions.filter(d => d.provinceId === province.id);
    const attSel = selectActive(attacker, attDivs, widthCap);
    const defSel = selectActive(defender, defDivs, widthCap);
    return {
      battle, attacker, defender, province, widthCap,
      attackerActive: attSel.active.map(e => e.division.id), attackerReserve: attSel.reserve.map(d => d.id),
      defenderActive: defSel.active.map(e => e.division.id), defenderReserve: defSel.reserve.map(d => d.id),
      attackerCommitted: (battle.attackerDivisions || []).slice(), defenderCommitted: (battle.defenderDivisions || []).slice()
    };
  }

  function unionInto(list, ids) {
    if (!Array.isArray(list)) return;
    for (const id of ids) if (!list.includes(id)) list.push(id);
  }
  function endBattle(S, battle, events, day, outcome, province, extra) {
    S.battles = S.battles.filter(b => b.id !== battle.id);
    if (S.stats && outcome === 'attacker_won') S.stats.battlesWon = (S.stats.battlesWon || 0) + 1;
    const ev = {
      type: 'battle.ended', clock: S.clock, day, battleId: battle.id,
      provinceId: battle.provinceId, provinceName: province ? province.name : battle.provinceId,
      attackerCountryId: battle.attackerCountryId, defenderCountryId: battle.defenderCountryId,
      outcome, hours: battle.hours || 0, startedClock: battle.startedClock,
      attackerDivisions: (battle.attackerDivisions || []).slice(), defenderDivisions: (battle.defenderDivisions || []).slice(),
      attackerCasualties: battle.attackerCasualties || 0, defenderCasualties: battle.defenderCasualties || 0,
      attackerEquipmentLost: battle.attackerEquipmentLost || 0, defenderEquipmentLost: battle.defenderEquipmentLost || 0
    };
    if (extra) Object.assign(ev, extra);
    events.push(ev);
    pushLog(S, {
      clock: S.clock, day, type: 'battle.ended', battleId: battle.id, provinceId: battle.provinceId, provinceName: ev.provinceName,
      attackerCountryId: battle.attackerCountryId, defenderCountryId: battle.defenderCountryId,
      outcome, hours: ev.hours, startedClock: battle.startedClock,
      attackerDivisions: ev.attackerDivisions.slice(), defenderDivisions: ev.defenderDivisions.slice(),
      attackerCasualties: ev.attackerCasualties, defenderCasualties: ev.defenderCasualties,
      attackerEquipmentLost: ev.attackerEquipmentLost, defenderEquipmentLost: ev.defenderEquipmentLost
    });
    return ev;
  }
  function eliminateDivision(S, country, division, province, battle, events, day) {
    const idx = country.divisions.indexOf(division);
    if (idx >= 0) country.divisions.splice(idx, 1);
    if (S.stats) S.stats.divisionsEliminated = (S.stats.divisionsEliminated || 0) + 1;
    const ev = {
      type: 'division.eliminated', clock: S.clock, day, countryId: country.id, divisionId: division.id, divisionName: division.name,
      provinceId: province ? province.id : division.provinceId, battleId: battle ? battle.id : null
    };
    events.push(ev);
    pushLog(S, { clock: S.clock, day, type: 'division.eliminated', countryId: country.id, divisionId: division.id, provinceId: ev.provinceId });
    return ev;
  }
  function processDefeatedDefenders(S, defender, province, battle, events, day) {
    const byId = new Map(S.provinces.map(p => [p.id, p]));
    const list = defender.divisions.filter(d => d.provinceId === province.id && (d.org <= 0 || d.manpower <= 0));
    for (const d of list) {
      if (!(d.manpower > 0)) { eliminateDivision(S, defender, d, province, battle, events, day); continue; }
      const retreat = (province.adjacent || []).slice().sort(compareId).map(id => byId.get(id)).find(p => p && p.id !== province.id && p.controller === defender.id);
      if (retreat) {
        const from = province.id;
        d.provinceId = retreat.id;
        d.order = null;
        d.org = 0;
        events.push({ type: 'division.retreated', clock: S.clock, day, countryId: defender.id, divisionId: d.id, divisionName: d.name, fromProvinceId: from, toProvinceId: retreat.id, battleId: battle.id, source: 'defender' });
      } else {
        eliminateDivision(S, defender, d, province, battle, events, day);
      }
    }
  }
  function processDefeatedAttackers(S, attacker, province, battle, events, day) {
    const list = attacker.divisions.filter(d => d.order && d.order.type === 'attack' && d.order.targetProvinceId === province.id && (d.org <= 0 || d.manpower <= 0));
    for (const d of list) {
      if (!(d.manpower > 0)) { eliminateDivision(S, attacker, d, province, battle, events, day); continue; }
      d.order = null;
      d.org = 0;
      events.push({ type: 'division.attack_stopped', clock: S.clock, day, countryId: attacker.id, divisionId: d.id, divisionName: d.name, provinceId: d.provinceId, targetProvinceId: province.id, battleId: battle.id });
    }
  }
  function cleanupInvalidOrders(S) {
    for (const c of S.countries) {
      for (const d of c.divisions || []) {
        const o = d.order;
        if (!o) continue;
        if (o.type === 'attack') {
          const tp = S.provinces.find(p => p.id === o.targetProvinceId);
          if (!tp || tp.controller === c.id) d.order = null;
        } else if (o.type === 'move') {
          const bad = !Array.isArray(o.path) || !o.path.length || o.path.some(id => { const p = S.provinces.find(x => x.id === id); return !p || p.controller !== c.id; });
          if (bad) d.order = null;
        } else {
          d.order = null;
        }
      }
    }
  }
  function reassignTrainingTargets(S) {
    for (const c of S.countries) {
      const q = c.training && Array.isArray(c.training.queue) ? c.training.queue : null;
      if (!q || !q.length) continue;
      for (const item of q) {
        const tp = S.provinces.find(p => p.id === item.targetProvinceId);
        if (tp && tp.controller === c.id) continue;
        const own = S.provinces.filter(p => p.controller === c.id).sort((a, b) => compareId(a.id, b.id));
        if (!own.length) continue;
        const pref = own.find(p => p.id === c.capital) || own[0];
        item.targetProvinceId = pref.id;
      }
    }
  }
  function captureProvince(S, province, conqueror, division, cause, events) {
    if (!province || !conqueror || province.controller === conqueror.id) return null;
    const fromId = province.controller;
    const from = countryById(S, fromId);
    province.controller = conqueror.id;
    if (division) {
      division.provinceId = province.id;
      if (division.order) division.order = null;
    }
    for (const d of conqueror.divisions) {
      if (d.order && d.order.type === 'attack' && d.order.targetProvinceId === province.id) d.order = null;
    }
    // 控制权变更后，任何国家经过该省区的移动路径若不再全程受己方控制则立即取消并记录原因
    const dayNow = politics.dayNumber(S.clock);
    for (const c of S.countries) {
      for (const d of c.divisions || []) {
        const o = d.order;
        if (!o || o.type !== 'move' || !Array.isArray(o.path) || !o.path.length) continue;
        const lost = o.path.some(id => { const q = S.provinces.find(x => x.id === id); return !q || q.controller !== c.id; });
        if (lost) {
          d.order = null;
          if (events) events.push({ type: 'division.order_canceled', clock: S.clock, day: dayNow, countryId: c.id, divisionId: d.id, reason: '路径省区不再由己方控制' });
        }
      }
    }
    if (S.stats) S.stats.provincesCaptured = (S.stats.provincesCaptured || 0) + 1;
    const day = politics.dayNumber(S.clock);
    const ev = {
      type: 'province.captured', clock: S.clock, day, provinceId: province.id, provinceName: province.name,
      fromCountryId: fromId, fromCountryName: from ? from.name : fromId,
      toCountryId: conqueror.id, toCountryName: conqueror.name,
      byDivisionId: division ? division.id : null, cause, vp: province.vp || 0
    };
    events.push(ev);
    pushLog(S, { clock: S.clock, day, type: 'province.captured', provinceId: province.id, from: fromId, to: conqueror.id, cause, vp: province.vp || 0 });
    refreshFronts(S);
    reassignTrainingTargets(S);
    const capEv = checkCapitulation(S, fromId, conqueror.id);
    if (capEv) events.push(capEv);
    return ev;
  }

  function resolveBattleHour(S, battle, events, day) {
    const province = S.provinces.find(p => p.id === battle.provinceId);
    const attacker = countryById(S, battle.attackerCountryId);
    const defender = countryById(S, battle.defenderCountryId);
    if (!province || !attacker || !defender) { S.battles = S.battles.filter(b => b.id !== battle.id); return; }
    if (province.controller !== defender.id) { S.battles = S.battles.filter(b => b.id !== battle.id); return; }
    if (!Array.isArray(battle.attackerDivisions)) battle.attackerDivisions = [];
    if (!Array.isArray(battle.defenderDivisions)) battle.defenderDivisions = [];
    const attDivs = attacker.divisions.filter(d => d.order && d.order.type === 'attack' && d.order.targetProvinceId === province.id);
    const defDivs = defender.divisions.filter(d => d.provinceId === province.id);
    unionInto(battle.attackerDivisions, attDivs.map(d => d.id));
    unionInto(battle.defenderDivisions, defDivs.map(d => d.id));
    const widthCap = terrainDef(province.terrain).width;
    const attSel = selectActive(attacker, attDivs, widthCap);
    const defSel = selectActive(defender, defDivs, widthCap);
    if (!attSel.active.length) {
      // no combat-capable attacker: clear any unready attack orders, defender holds
      for (const d of attSel.unready) {
        if (d.order && d.order.type === 'attack' && d.order.targetProvinceId === province.id) {
          d.order = null;
          events.push({ type: 'division.attack_stopped', clock: S.clock, day, countryId: attacker.id, divisionId: d.id, divisionName: d.name, provinceId: d.provinceId, targetProvinceId: province.id, battleId: battle.id });
        }
      }
      endBattle(S, battle, events, day, 'defender_holds', province, { reason: 'attacker_no_force' });
      return;
    }
    if (!defSel.active.length) {
      // defenders have no combat-capable division: rout them, then attacker occupies
      processDefeatedDefenders(S, defender, province, battle, events, day);
      const occ = attSel.active[0].division;
      const extra = { defenderCollapsed: true };
      const ended = endBattle(S, battle, events, day, 'attacker_won', province, extra);
      if (occ && defender.divisions.some(d => d.provinceId === province.id)) {
        // any remaining unready defender (edge: org 0 with manpower) is handled next? force retreat/eliminate
        for (const d of defender.divisions.filter(x => x.provinceId === province.id)) eliminateDivision(S, defender, d, province, battle, events, day);
      }
      captureProvince(S, province, attacker, occ, 'battle', events);
      return;
    }
    // combat round
    const attProfile = sideProfile(attacker, attSel.active, false, province);
    const defProfile = sideProfile(defender, defSel.active, true, province);
    const attArmorAdv = attProfile.maxArmor > defProfile.maxPiercing && attProfile.maxPiercing > defProfile.maxArmor;
    const defArmorAdv = defProfile.maxArmor > attProfile.maxPiercing && defProfile.maxPiercing > attProfile.maxArmor;
    const supplyMod = IA.sim.supply || null;
    const attSupply = supplyMod ? supplyMod.averageCombatFactor(S, attacker, attSel.active.map(e => e.division)) : 1;
    const defSupply = supplyMod ? supplyMod.averageCombatFactor(S, defender, defSel.active.map(e => e.division)) : 1;
    const attOut = attProfile.rawAttack * C.combatHourScale * attSupply * (attArmorAdv ? C.armorAdvantageDamageMult : 1) * (defArmorAdv ? C.armorAdvantageDamageTakenMult : 1);
    const defOut = defProfile.rawAttack * C.combatHourScale * defSupply * (defArmorAdv ? C.armorAdvantageDamageMult : 1) * (attArmorAdv ? C.armorAdvantageDamageTakenMult : 1);
    const attPoolToDef = attOut / (1 + defProfile.defenseValue / C.defenseScale);
    const defPoolToAtt = defOut / (1 + attProfile.defenseValue / C.defenseScale);
    const dmgPerDef = attPoolToDef / defSel.active.length;
    const dmgPerAtt = defPoolToAtt / attSel.active.length;
    let casDef = 0, eqDef = 0, casAtt = 0, eqAtt = 0;
    for (const e of defSel.active) {
      const r = applyDamage(e.division, dmgPerDef);
      casDef += r.casualties; eqDef += r.equipmentLost;
    }
    for (const e of attSel.active) {
      const r = applyDamage(e.division, dmgPerAtt);
      casAtt += r.casualties; eqAtt += r.equipmentLost;
    }
    battle.hours = (battle.hours || 0) + 1;
    battle.attackerCasualties = (battle.attackerCasualties || 0) + casAtt;
    battle.defenderCasualties = (battle.defenderCasualties || 0) + casDef;
    battle.attackerEquipmentLost = (battle.attackerEquipmentLost || 0) + eqAtt;
    battle.defenderEquipmentLost = (battle.defenderEquipmentLost || 0) + eqDef;
    // defeated divisions: defenders retreat or die; attackers stop when org exhausted
    processDefeatedDefenders(S, defender, province, battle, events, day);
    processDefeatedAttackers(S, attacker, province, battle, events, day);
    if (!S.battles.includes(battle)) return;
    const attRemain = attacker.divisions.filter(d => d.order && d.order.type === 'attack' && d.order.targetProvinceId === province.id && d.org > 0 && d.manpower > 0);
    const defRemain = defender.divisions.filter(d => d.provinceId === province.id);
    if (!defRemain.length) {
      if (attRemain.length) {
        const occ = attRemain[0];
        endBattle(S, battle, events, day, 'attacker_won', province, null);
        captureProvince(S, province, attacker, occ, 'battle', events);
      } else {
        endBattle(S, battle, events, day, 'stalemate', province, { reason: 'both_sides_exhausted' });
      }
      return;
    }
    if (!attRemain.length) {
      endBattle(S, battle, events, day, 'defender_holds', province, { reason: 'attacker_exhausted' });
      return;
    }
  }

  function processAttacks(S, events, day) {
    const byId = new Map(S.provinces.map(p => [p.id, p]));
    for (const country of S.countries) {
      if (country.capitulated || !Array.isArray(country.divisions)) continue;
      const snapshot = country.divisions.slice();
      for (const d of snapshot) {
        if (!country.divisions.includes(d)) continue;
        if (!d.order || d.order.type !== 'attack') continue;
        const target = byId.get(d.order.targetProvinceId);
        if (!target) { d.order = null; continue; }
        if (!(d.org > 0) || !(d.manpower > 0)) { d.order = null; continue; }
        if (!country.atWar) continue;
        if (target.controller === country.id) { d.order = null; continue; }
        const existing = S.battles.find(b => b.provinceId === target.id);
        if (existing) {
          if (existing.attackerCountryId === country.id) unionInto(existing.attackerDivisions, [d.id]);
          continue;
        }
        const cur = byId.get(d.provinceId);
        if (!cur || !(cur.adjacent || []).includes(target.id)) { d.order = null; continue; }
        const defCountry = countryById(S, target.controller);
        if (!defCountry) { d.order = null; continue; }
        const defenders = defCountry.divisions.filter(x => x.provinceId === target.id);
        if (!defenders.length) {
          captureProvince(S, target, country, d, 'undefended', events);
          continue;
        }
        const battle = {
          id: 'b' + S.nextBattleId++, provinceId: target.id,
          attackerCountryId: country.id, defenderCountryId: defCountry.id,
          startedClock: S.clock, hours: 0, width: terrainDef(target.terrain).width,
          attackerDivisions: [], defenderDivisions: [],
          attackerCasualties: 0, defenderCasualties: 0, attackerEquipmentLost: 0, defenderEquipmentLost: 0
        };
        battle.attackerDivisions = country.divisions.filter(x => x.order && x.order.type === 'attack' && x.order.targetProvinceId === target.id && x.org > 0 && x.manpower > 0).map(x => x.id);
        battle.defenderDivisions = defenders.map(x => x.id);
        S.battles.push(battle);
        if (S.stats) S.stats.battlesStarted = (S.stats.battlesStarted || 0) + 1;
        events.push({
          type: 'battle.started', clock: S.clock, day, battleId: battle.id,
          provinceId: target.id, provinceName: target.name,
          attackerCountryId: country.id, defenderCountryId: defCountry.id,
          terrain: target.terrain, width: battle.width,
          attackerDivisions: battle.attackerDivisions.slice(), defenderDivisions: battle.defenderDivisions.slice(),
          startedClock: S.clock
        });
        pushLog(S, { clock: S.clock, day, type: 'battle.started', battleId: battle.id, provinceId: target.id, attackerCountryId: country.id, defenderCountryId: defCountry.id });
      }
    }
  }

  function tickHour(S) {
    const events = [];
    if (!S || !Array.isArray(S.countries)) return events;
    if (!Array.isArray(S.battles)) S.battles = [];
    if (!Number.isInteger(S.nextBattleId) || S.nextBattleId < 1) S.nextBattleId = 1;
    const day = politics.dayNumber(S.clock);
    for (const battle of S.battles.slice()) {
      if (!S.battles.includes(battle)) continue;
      resolveBattleHour(S, battle, events, day);
    }
    processAttacks(S, events, day);
    return events;
  }

  IA.sim.combat = Object.freeze({
    warStatus, vpStats, checkCapitulation, refreshFronts, terrainDef,
    selectActive, sideProfile, applyDamage, battleInfo, tickHour
  });
})(typeof window !== 'undefined' ? window : globalThis);
