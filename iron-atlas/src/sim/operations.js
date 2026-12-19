/* Iron Atlas · B6 地图作业与作战计划（纯函数，无 DOM/存储/系统时钟）
 * 集团军编组/命名、前线（己方控制省区与目标邻国控制省区的边界）与自动铺开、
 * 进攻线目标选择与准备度累积（上限受 planningBonus 学说影响，速率受侦察/工兵支援连影响）、
 * 计划执行（执行态以同一移动/攻击规则把师派向目标；未宣战时记录受阻原因）、暂停/取消、
 * 师级移动（按地形与师速度逐小时推进）与相邻攻击命令（要求已宣战；战斗结算留给 B7）。
 * 准备度/移动在每小时 tickHour 推进；任何非法命令由 commands 拒绝且不修改 S。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.operations || !IA.sim.politics || !IA.sim.recruitment || !IA.core || !IA.core.util) return;
  const rules = IA.data.rules;
  const O = rules.operations;
  const politics = IA.sim.politics;
  const recruitment = IA.sim.recruitment;
  const supply = IA.sim.supply || null;
  const clamp = IA.core.util.clamp;

  function roundTo(v, digits) {
    const p = Math.pow(10, digits == null ? 3 : digits);
    const r = Math.round((v + Number.EPSILON) * p) / p;
    return Object.is(r, -0) ? 0 : r;
  }
  function compareId(a, b) {
    const na = parseInt(String(a).replace(/^\D+/, ''), 10);
    const nb = parseInt(String(b).replace(/^\D+/, ''), 10);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  }
  function countryOf(S, countryId) { return politics.findCountry(S, countryId); }
  function armyOf(country, armyId) { return country && Array.isArray(country.armies) ? country.armies.find(a => a.id === armyId) || null : null; }
  function divisionOf(country, divisionId) { return country && Array.isArray(country.divisions) ? country.divisions.find(d => d.id === divisionId) || null : null; }
  function provinceMap(S) {
    const m = new Map();
    if (S && Array.isArray(S.provinces)) for (const p of S.provinces) m.set(p.id, p);
    return m;
  }
  function fail(code, reason, extra) { return { ...(extra || {}), available: false, code, reason }; }
  function divisionsOfArmy(country, armyId) {
    if (!country || !Array.isArray(country.divisions)) return [];
    return country.divisions.filter(d => d.armyId === armyId);
  }

  /* ── 边界与路径 ─────────────────────────────────────────────── */
  function frontProvinces(S, countryId, enemyCountryId) {
    if (!S || !Array.isArray(S.provinces) || !enemyCountryId || enemyCountryId === countryId) return [];
    const byId = provinceMap(S);
    const enemyControlled = new Set();
    for (const p of S.provinces) if (p.controller === enemyCountryId) enemyControlled.add(p.id);
    if (!enemyControlled.size) return [];
    const out = [];
    for (const p of S.provinces) {
      if (p.controller !== countryId) continue;
      if ((p.adjacent || []).some(nb => enemyControlled.has(nb))) out.push(p.id);
    }
    return out.sort(compareId);
  }
  function neighboringCountries(S, countryId) {
    const country = countryOf(S, countryId);
    if (!country) return [];
    const out = [];
    for (const other of S.countries) {
      if (other.id === countryId) continue;
      const ids = frontProvinces(S, countryId, other.id);
      if (ids.length) out.push({ countryId: other.id, name: other.name, short: other.short, provinceIds: ids });
    }
    return out;
  }
  function findPath(S, countryId, fromId, toId) {
    if (!S || !Array.isArray(S.provinces)) return null;
    const byId = provinceMap(S);
    if (!byId.has(fromId) || !byId.has(toId)) return null;
    if (byId.get(fromId).controller !== countryId || byId.get(toId).controller !== countryId) return null;
    if (fromId === toId) return [];
    const prev = new Map([[fromId, null]]);
    const queue = [fromId];
    let qi = 0;
    while (qi < queue.length) {
      const cur = queue[qi++];
      const cp = byId.get(cur);
      if (!cp) continue;
      const nbs = (cp.adjacent || []).slice().sort(compareId);
      for (const nb of nbs) {
        if (prev.has(nb)) continue;
        const np = byId.get(nb);
        if (!np || np.controller !== countryId) continue;
        prev.set(nb, cur);
        if (nb === toId) {
          const path = [];
          let x = toId;
          while (x !== fromId) { path.push(x); x = prev.get(x); }
          path.reverse();
          return path;
        }
        queue.push(nb);
      }
    }
    return null;
  }
  function divisionTemplate(country, division) {
    const tpl = recruitment.findTemplate(country, division.templateId, division.templateVersion);
    return tpl ? recruitment.templateStats(country, tpl) : null;
  }
  function divisionSpeed(country, division) {
    const st = divisionTemplate(country, division);
    return st && st.speed > 0 ? st.speed : 0;
  }
  function moveHoursForPath(S, country, division, pathIds) {
    const byId = provinceMap(S);
    const speed = divisionSpeed(country, division);
    if (!(speed > 0)) return Infinity;
    let hours = 0;
    for (const pid of pathIds) {
      const p = byId.get(pid);
      if (!p) return Infinity;
      const cost = O.terrainMoveCost[p.terrain] || 1;
      hours += cost * O.moveBaseHours / speed;
    }
    return roundTo(hours, 3);
  }
  function edgeHours(S, country, division, provinceId) {
    const byId = provinceMap(S);
    const p = byId.get(provinceId);
    const speed = divisionSpeed(country, division);
    if (!p || !(speed > 0)) return Infinity;
    const cost = O.terrainMoveCost[p.terrain] || 1;
    return cost * O.moveBaseHours / speed;
  }

  /* ── 命令校验（只读） ───────────────────────────────────────── */
  function moveStatus(S, countryId, divisionId, targetProvinceId) {
    const country = countryOf(S, countryId);
    if (!country) return fail('country', '国家不存在');
    const byId = provinceMap(S);
    const division = divisionOf(country, divisionId);
    if (!division) return fail('division.unknown', '师不存在', { divisionId: divisionId == null ? null : divisionId });
    const target = byId.get(targetProvinceId);
    if (!target || target.controller !== country.id) return fail('division.move.target_invalid', '移动目标必须为己方控制的省区', { targetProvinceId });
    if (target.id === division.provinceId) return fail('division.move.same_province', '师已位于目标省区', { targetProvinceId });
    const path = findPath(S, country.id, division.provinceId, target.id);
    if (!path || !path.length) return fail('division.move.no_path', `「${target.name}」与当前位置之间没有可通行的己方控制省区路径`, { targetProvinceId });
    const etaHours = moveHoursForPath(S, country, division, path);
    const speed = divisionSpeed(country, division);
    return {
      available: true, code: 'ok',
      reason: `可移动：${path.length} 省区路径，预计 ${etaHours.toFixed(1)} 小时（速度 ${speed}）`,
      division, target, path, etaHours, speed
    };
  }
  function attackStatus(S, countryId, divisionId, targetProvinceId) {
    const country = countryOf(S, countryId);
    if (!country) return fail('country', '国家不存在');
    const byId = provinceMap(S);
    const division = divisionOf(country, divisionId);
    if (!division) return fail('division.unknown', '师不存在', { divisionId: divisionId == null ? null : divisionId });
    const target = byId.get(targetProvinceId);
    if (!target || target.controller === country.id) return fail('division.attack.target_invalid', '攻击目标必须为敌对控制的省区', { targetProvinceId });
    const cur = byId.get(division.provinceId);
    if (!cur || !(cur.adjacent || []).includes(target.id)) return fail('division.attack.not_adjacent', '只能对相邻的敌对省区发起攻击', { targetProvinceId });
    if (!(division.org > 0) || !(division.manpower > 0)) return fail('division.attack.not_ready', '师已无战斗力（组织度或人力为 0），无法发起进攻', { targetProvinceId });
    if (!country.atWar) return fail('division.attack.not_at_war', '未宣战：不能发起进攻（请先在「集团军与计划」向邻国宣战；战斗按 B7 规则结算）', { targetProvinceId, targetControllerId: target.controller });
    return {
      available: true, code: 'ok',
      reason: `可对「${target.name}」发起进攻（${O.attackNote}）`,
      division, target, targetControllerId: target.controller, note: O.attackNote
    };
  }
  function frontStatus(S, countryId, armyId, enemyCountryId) {
    const country = countryOf(S, countryId);
    if (!country) return fail('country', '国家不存在');
    const army = armyOf(country, armyId);
    if (!army) return fail('army.unknown', '集团军不存在', { armyId: armyId == null ? null : armyId });
    if (enemyCountryId == null || enemyCountryId === '') {
      return { available: true, code: 'ok', clear: true, army, enemy: null, border: [], reason: army.front ? '可清除前线与计划' : '当前没有前线' };
    }
    const enemy = countryOf(S, enemyCountryId);
    if (!enemy || enemy.id === country.id) return fail('army.front.enemy.invalid', '前线目标国家无效', { enemyCountryId });
    const border = frontProvinces(S, country.id, enemy.id);
    if (!border.length) return fail('army.front.no_border', `己方控制省区与「${enemy.name}」没有陆地边界`, { enemyCountryId });
    const same = !!(army.front && army.front.enemyCountryId === enemy.id
      && army.front.provinceIds.length === border.length && army.front.provinceIds.every((id, i) => id === border[i]));
    return {
      available: true, code: 'ok', clear: false, unchanged: same,
      army, enemy, border, enemyCountryId: enemy.id,
      reason: same ? `「${enemy.name}」已是本集团军前线（${border.length} 个边界省区）` : `可沿「${enemy.name}」边界设防：${border.length} 个前线省区`
    };
  }
  function offensiveStatus(S, countryId, armyId, targetProvinceIds) {
    const country = countryOf(S, countryId);
    if (!country) return fail('country', '国家不存在');
    const army = armyOf(country, armyId);
    if (!army) return fail('army.unknown', '集团军不存在', { armyId: armyId == null ? null : armyId });
    if (!army.front) return fail('army.front.missing', '请先为集团军分配前线，再设定进攻线', { armyId });
    const raw = Array.isArray(targetProvinceIds) ? targetProvinceIds : [];
    if (!raw.length) return fail('plan.targets.invalid', '进攻线至少需要 1 个目标省区');
    if (raw.length > O.maxTargetsPerLine) return fail('plan.targets.invalid', `进攻线目标不能超过 ${O.maxTargetsPerLine} 个`);
    if (raw.some(id => typeof id !== 'string')) return fail('plan.targets.invalid', '目标省区 ID 无效');
    const targets = [...new Set(raw)].sort(compareId);
    if (targets.length !== raw.length) return fail('plan.targets.invalid', '进攻线目标不能重复');
    const byId = provinceMap(S);
    const frontSet = new Set(army.front.provinceIds);
    const enemyId = army.front.enemyCountryId;
    for (const id of targets) {
      const p = byId.get(id);
      if (!p) return fail('plan.targets.invalid', '目标省区不存在', { targetProvinceId: id });
      if (p.controller !== enemyId) return fail('plan.targets.invalid', `目标「${p.name}」不在前线目标国控制下`, { targetProvinceId: id });
      const adjacent = (p.adjacent || []).some(nb => frontSet.has(nb));
      if (!adjacent) return fail('plan.targets.invalid', `目标「${p.name}」不与当前前线省区相邻`, { targetProvinceId: id });
    }
    return { available: true, code: 'ok', army, targets, frontProvinceIds: army.front.provinceIds.slice(), reason: `进攻线目标 ${targets.length} 个` };
  }

  /* ── 计划信息/战力/干扰 ─────────────────────────────────────── */
  function supportBonuses(country, army) {
    let recon = false, engineer = false;
    for (const d of divisionsOfArmy(country, army.id)) {
      const tpl = recruitment.findTemplate(country, d.templateId, d.templateVersion);
      if (!tpl) continue;
      if (tpl.supports.includes('recon')) recon = true;
      if (tpl.supports.includes('engineer')) engineer = true;
    }
    return { recon, engineer };
  }
  function planCaps(country, army) {
    const mods = politics.combinedModifiers(country);
    const planningBonus = mods.planningBonus || 0;
    const maxReadiness = clamp(O.baseReadinessCap + Math.round(planningBonus * 100), O.minReadinessCap, 100);
    const bonuses = supportBonuses(country, army);
    const rateMult = 1 + (bonuses.recon ? O.reconGainBonus : 0) + (bonuses.engineer ? O.engineerGainBonus : 0);
    const gainPerDay = O.baseReadinessGainPerDay * rateMult;
    return {
      planningBonus, maxReadiness, threshold: O.executeThreshold,
      recon: bonuses.recon, engineer: bonuses.engineer,
      gainPerDay: roundTo(gainPerDay, 3), gainPerHour: gainPerDay / 24,
      rateMult: roundTo(rateMult, 3), supplyFactor: 1
    };
  }
  function divisionPower(country, division) {
    const st = recruitment.templateStats(country, recruitment.findTemplate(country, division.templateId, division.templateVersion));
    if (!st) return 0;
    const ds = recruitment.divisionStatus(country, division);
    const fill = ds ? ds.fill : 0;
    const w = O.powerWeights;
    return (st.softAttack * w.softAttack + st.hardAttack * w.hardAttack + st.defense * w.defense + st.breakthrough * w.breakthrough) * fill;
  }
  function planInfo(S, country, army) {
    if (!country || !army) return null;
    const plan = army.plan || null;
    const caps = planCaps(country, army);
    const supPlan = IA.sim.supply && typeof IA.sim.supply.supplyFactorForPlan === 'function'
      ? IA.sim.supply.supplyFactorForPlan(S, country, army) : { ratio: 1, combatFactor: 1 };
    const divs = divisionsOfArmy(country, army.id);
    const power = roundTo(divs.reduce((s, d) => s + divisionPower(country, d), 0), 1);
    const status = plan ? plan.status : 'none';
    const readiness = plan ? plan.readiness : 0;
    let canStart = false, startReason = '尚未设定进攻线';
    if (plan) {
      if (status === 'executing') startReason = '计划执行中';
      else if (readiness < caps.threshold) startReason = `准备度不足（${readiness} / ${caps.threshold}）`;
      else { canStart = true; startReason = status === 'paused' ? '可恢复执行' : '准备完成，可开始执行'; }
    }
    return {
      army, front: army.front || null, plan,
      status, readiness, readinessAcc: plan ? plan.readinessAcc : 0,
      maxReadiness: caps.maxReadiness, threshold: caps.threshold,
      planningBonus: caps.planningBonus, supplyFactor: roundTo(supPlan.combatFactor, 4),
      supplyRatio: supPlan.ratio,
      recon: caps.recon, engineer: caps.engineer,
      gainPerDay: caps.gainPerDay, gainPerHour: roundTo(caps.gainPerHour, 5), rateMult: caps.rateMult,
      frontProvinceIds: army.front ? army.front.provinceIds.slice() : [],
      enemyCountryId: army.front ? army.front.enemyCountryId : null,
      targets: plan ? plan.targetProvinceIds.slice() : [],
      blockedReason: plan ? plan.blockedReason : null,
      divisions: divs.map(d => d.id), divisionCount: divs.length, power,
      canStart, startReason,
      canPause: status === 'executing',
      canCancel: !!plan
    };
  }
  function disruptPlan(country, army, penalty, reason) {
    if (!army || !army.plan) return null;
    const plan = army.plan;
    const before = plan.readiness, statusBefore = plan.status;
    if (plan.readiness <= 0 && !plan.readinessAcc && statusBefore !== 'executing') return null;
    plan.readiness = Math.max(0, plan.readiness - penalty);
    plan.readinessAcc = 0;
    if (plan.status === 'executing') plan.status = 'paused';
    plan.blockedReason = null;
    return {
      type: 'plan.disrupted', armyId: army.id, reason: reason || 'manual_order',
      readinessBefore: before, readinessAfter: plan.readiness, penalty,
      statusBefore, statusAfter: plan.status
    };
  }
  function clearPlanOrders(country, army) {
    let cleared = 0;
    for (const d of divisionsOfArmy(country, army.id)) {
      if (d.order && d.order.source === 'plan') { d.order = null; cleared++; }
    }
    return cleared;
  }
  function clearArmyOrders(country, army) {
    let cleared = 0;
    for (const d of divisionsOfArmy(country, army.id)) {
      if (d.order) { d.order = null; cleared++; }
    }
    return cleared;
  }
  function setMoveOrder(division, path, targetProvinceId, source, clock) {
    division.order = {
      type: 'move', path: path.slice(), targetProvinceId, progress: 0,
      source: source || 'manual', startedClock: clock == null ? null : clock
    };
  }

  /* ── 每小时推进：师的移动 → 集团军计划（准备度/执行） ───────── */
  function tickHour(S) {
    const events = [];
    if (!S || !Array.isArray(S.countries)) return events;
    const byId = provinceMap(S);
    const day = politics.dayNumber(S.clock);
    // 1) 师的移动命令（按国家/师顺序；攻击命令保持待战，战斗结算在 B7）
    for (const country of S.countries) {
      if (!Array.isArray(country.divisions)) continue;
      for (const d of country.divisions) {
        const order = d.order;
        if (!order || order.type !== 'move') continue;
        if (!Array.isArray(order.path) || !order.path.length) { d.order = null; continue; }
        // 任一剩余路径省区不再由己方控制：立即取消订单并发出原因（避免等待到达该段才取消）
        const lostSeg = order.path.some(id => { const p = byId.get(id); return !p || p.controller !== country.id; });
        if (lostSeg) {
          d.order = null;
          events.push({ type: 'division.order_canceled', clock: S.clock, day, countryId: country.id, divisionId: d.id, reason: '路径省区不再由己方控制' });
          continue;
        }
        let guard = 0;
        order.progress = roundTo((order.progress || 0) + 1, 6);
        while (order.path.length && guard < 64) {
          guard++;
          const nextId = order.path[0];
          const nextP = byId.get(nextId);
          if (!nextP || nextP.controller !== country.id) {
            d.order = null;
            events.push({ type: 'division.order_canceled', clock: S.clock, day, countryId: country.id, divisionId: d.id, reason: '路径省区不再由己方控制' });
            break;
          }
          const need = edgeHours(S, country, d, nextId);
          if (!Number.isFinite(need)) { d.order = null; break; }
          if (order.progress + 1e-9 < need) break;
          order.progress = roundTo(Math.max(0, order.progress - need), 6);
          order.path.shift();
          d.provinceId = nextId;
          if (!order.path.length) {
            d.order = null;
            events.push({ type: 'division.arrived', clock: S.clock, day, countryId: country.id, divisionId: d.id, provinceId: nextId, provinceName: nextP.name });
            break;
          }
        }
      }
    }
    // 2) 集团军计划：准备度累积与执行推进
    for (const country of S.countries) {
      if (!Array.isArray(country.armies)) continue;
      for (const army of country.armies) {
        const plan = army.plan;
        if (!plan) continue;
        const caps = planCaps(country, army);
        if (plan.readiness > caps.maxReadiness) plan.readiness = caps.maxReadiness;
        if (plan.readiness >= caps.maxReadiness) plan.readinessAcc = 0;
        if (plan.status === 'preparing') {
          let acc = (Number(plan.readinessAcc) || 0) + caps.gainPerHour;
          while (acc >= 1 - 1e-7 && plan.readiness < caps.maxReadiness) {
            plan.readiness += 1;
            acc -= 1;
          }
          if (plan.readiness >= caps.maxReadiness) { plan.readiness = caps.maxReadiness; acc = 0; }
          if (acc < 0) acc = 0;
          plan.readinessAcc = roundTo(acc, 9);
          continue;
        }
        if (plan.status !== 'executing') continue;
        // 执行态：以同一移动/攻击命令把师派向前线与目标（战斗结算在 B7）
        const divs = divisionsOfArmy(country, army.id);
        const frontIds = army.front ? army.front.provinceIds : [];
        const frontSet = new Set(frontIds);
        const targets = plan.targetProvinceIds || [];
        const targetSet = new Set(targets);
        let anyAdjacentTarget = false;
        for (const d of divs) {
          if (d.order) continue;
          if (!(d.org > 0) || !(d.manpower > 0)) continue;
          if (!frontIds.length) continue;
          const cur = byId.get(d.provinceId);
          if (!cur) continue;
          if (!frontSet.has(d.provinceId)) {
            // 先回到靠近目标的前线省区
            let pick = null, pickLen = Infinity;
            const candidates = frontIds.filter(pid => {
              const fp = byId.get(pid);
              return fp && (fp.adjacent || []).some(nb => targetSet.has(nb));
            });
            const pool = candidates.length ? candidates : frontIds;
            for (const pid of pool) {
              if (pid === d.provinceId) continue;
              const path = findPath(S, country.id, d.provinceId, pid);
              if (path && path.length < pickLen) { pick = { pid, path }; pickLen = path.length; }
            }
            if (pick) {
              setMoveOrder(d, pick.path, pick.pid, 'plan', S.clock);
              events.push({ type: 'division.move_ordered', clock: S.clock, day, countryId: country.id, divisionId: d.id, fromProvinceId: d.provinceId, targetProvinceId: pick.pid, path: pick.path.slice(), source: 'plan' });
            }
            continue;
          }
          // 位于前线省区：寻找相邻的进攻线目标
          const adjTargets = (cur.adjacent || []).filter(nb => targetSet.has(nb)).sort(compareId);
          if (adjTargets.length) {
            anyAdjacentTarget = true;
            if (country.atWar) {
              d.order = { type: 'attack', targetProvinceId: adjTargets[0], source: 'plan' };
              events.push({ type: 'division.attack_ordered', clock: S.clock, day, countryId: country.id, divisionId: d.id, targetProvinceId: adjTargets[0], source: 'plan', note: O.attackNote });
            }
            continue;
          }
          // 当前前线省区不邻接目标：沿前线向邻接目标的前线省区移动
          const better = frontIds.filter(pid => {
            const fp = byId.get(pid);
            return fp && (fp.adjacent || []).some(nb => targetSet.has(nb));
          });
          let pick = null, pickLen = Infinity;
          for (const pid of better) {
            if (pid === d.provinceId) continue;
            const path = findPath(S, country.id, d.provinceId, pid);
            if (path && path.length < pickLen) { pick = { pid, path }; pickLen = path.length; }
          }
          if (pick) {
            setMoveOrder(d, pick.path, pick.pid, 'plan', S.clock);
            events.push({ type: 'division.move_ordered', clock: S.clock, day, countryId: country.id, divisionId: d.id, fromProvinceId: d.provinceId, targetProvinceId: pick.pid, path: pick.path.slice(), source: 'plan' });
          }
        }
        const supplyMod = IA.sim.supply || null;
        const ratio = supplyMod && typeof supplyMod.armyRatio === 'function' ? supplyMod.armyRatio(S, country, army) : 1;
        const supplyBlock = supplyMod && rules.supply && ratio < rules.supply.planBlockRatio;
        const blockReason = !country.atWar
          ? '未宣战：不能越过边界进攻（请先在「集团军与计划」向邻国宣战；战斗按 B7 规则结算）'
          : supplyBlock
            ? `补给不足：集团军平均补给比例 ${Math.round(ratio * 100)}% 低于 ${Math.round(rules.supply.planBlockRatio * 100)}%，无法执行进攻计划`
            : null;
        if (blockReason && plan.blockedReason !== blockReason) {
          plan.blockedReason = blockReason;
          events.push({ type: 'plan.blocked', clock: S.clock, day, countryId: country.id, armyId: army.id, blockedReason: blockReason, adjacentTarget: anyAdjacentTarget });
        } else if (!blockReason && plan.blockedReason) {
          plan.blockedReason = null;
          events.push({ type: 'plan.unblocked', clock: S.clock, day, countryId: country.id, armyId: army.id });
        }
      }
    }
    return events;
  }

  IA.sim.operations = Object.freeze({
    frontProvinces, neighboringCountries, findPath, divisionSpeed, moveHoursForPath, edgeHours,
    moveStatus, attackStatus, frontStatus, offensiveStatus,
    planCaps, planInfo, divisionPower, disruptPlan,
    clearPlanOrders, clearArmyOrders, setMoveOrder, tickHour
  });
})(typeof window !== 'undefined' ? window : globalThis);
