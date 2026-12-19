/* Iron Atlas · 地图直接指挥（纯函数，无 DOM/存储/系统时钟）
 * 集团军仅作为编组单位；师级直接移动、攻击、驻守。
 * 移动按地形/单位分组与速度逐小时推进；任何非法命令由 commands 拒绝且不修改 S。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.operations || !IA.sim.politics || !IA.sim.recruitment || !IA.core || !IA.core.util) return;
  const rules = IA.data.rules;
  const O = rules.operations;
  const politics = IA.sim.politics;
  const recruitment = IA.sim.recruitment;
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
  function borderProvinces(S, countryId, enemyCountryId) {
    if (!S || !Array.isArray(S.provinces) || !enemyCountryId || enemyCountryId === countryId) return [];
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
  // 保留旧名称供外部只读查询使用
  const frontProvinces = borderProvinces;
  function neighboringCountries(S, countryId) {
    const country = countryOf(S, countryId);
    if (!country) return [];
    const out = [];
    for (const other of S.countries) {
      if (other.id === countryId) continue;
      const ids = borderProvinces(S, countryId, other.id);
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
  function terrainMoveCost(province, country, division) {
    const terrain = IA.sim.terrain;
    if (terrain && typeof terrain.moveCost === 'function') return terrain.moveCost(province, territoryGroup(country, division));
    return O.terrainMoveCost[province.terrain] || 1;
  }
  function territoryGroup(country, division) {
    return IA.sim.recruitment && typeof IA.sim.recruitment.primaryGroup === 'function'
      ? IA.sim.recruitment.primaryGroup(country, division) : 'infantry';
  }
  function edgeHours(S, country, division, provinceId) {
    const byId = provinceMap(S);
    const p = byId.get(provinceId);
    const speed = divisionSpeed(country, division);
    if (!p || !(speed > 0)) return Infinity;
    return terrainMoveCost(p, country, division) * O.moveBaseHours / speed;
  }
  function moveHoursForPath(S, country, division, pathIds) {
    const byId = provinceMap(S);
    const speed = divisionSpeed(country, division);
    if (!(speed > 0)) return Infinity;
    let hours = 0;
    let prev = division.provinceId;
    for (const pid of pathIds) {
      const p = byId.get(pid);
      if (!p) return Infinity;
      let cost = terrainMoveCost(p, country, division);
      const terrain = IA.sim.terrain;
      if (terrain && typeof terrain.riverCrossingFactor === 'function') cost *= terrain.riverCrossingFactor(S, prev, pid);
      hours += cost * O.moveBaseHours / speed;
      prev = pid;
    }
    return roundTo(hours, 3);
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
    if (!country.atWar) return fail('division.attack.not_at_war', '未宣战：请先在「外交」向邻国宣战，再对相邻省区发起进攻', { targetProvinceId, targetControllerId: target.controller });
    const terrain = IA.sim.terrain;
    const river = !!(terrain && typeof terrain.hasRiver === 'function' && terrain.hasRiver(S, cur.id, target.id));
    return {
      available: true, code: 'ok',
      reason: `可对「${target.name}」发起进攻${river ? '（渡河攻击：进攻 −15%）' : ''}；相邻陆战每小时自动结算`,
      division, target, targetControllerId: target.controller, river, note: O.attackNote
    };
  }
  function holdStatus(S, countryId, divisionId) {
    const country = countryOf(S, countryId);
    if (!country) return fail('country', '国家不存在');
    const division = divisionOf(country, divisionId);
    if (!division) return fail('division.unknown', '师不存在', { divisionId: divisionId == null ? null : divisionId });
    return { available: true, code: 'ok', division, hadOrder: !!division.order, reason: '可停止当前命令并在当前省区驻守' };
  }
  function divisionPower(country, division) {
    const st = recruitment.templateStats(country, recruitment.findTemplate(country, division.templateId, division.templateVersion));
    if (!st) return 0;
    const ds = recruitment.divisionStatus(country, division);
    const fill = ds ? ds.fill : 0;
    const w = O.powerWeights;
    return (st.softAttack * w.softAttack + st.hardAttack * w.hardAttack + st.defense * w.defense + st.breakthrough * w.breakthrough) * fill;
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

  /* 渲染只读：当前移动段与进度；无移动命令返回 null */
  function orderSegmentInfo(S, countryId, divisionId) {
    const country = countryOf(S, countryId);
    const d = divisionOf(country, divisionId);
    if (!d || !d.order || d.order.type !== 'move' || !Array.isArray(d.order.path) || !d.order.path.length) return null;
    const byId = provinceMap(S);
    const fromId = d.provinceId, toId = d.order.path[0];
    const from = byId.get(fromId), to = byId.get(toId);
    if (!from || !to) return null;
    let need = edgeHours(S, country, d, toId);
    let prev = fromId;
    const terrain = IA.sim.terrain;
    if (terrain && typeof terrain.riverCrossingFactor === 'function') need *= terrain.riverCrossingFactor(S, fromId, toId);
    if (!Number.isFinite(need) || need <= 0) need = 1;
    const frac = clamp((Number(d.order.progress) || 0) / need, 0, 1);
    return {
      divisionId: d.id, fromProvinceId: fromId, toProvinceId: toId, progress: frac,
      x: from.cx + (to.cx - from.cx) * frac, y: from.cy + (to.cy - from.cy) * frac, need
    };
  }

  /* ── 每小时推进：仅直接移动命令 ─────────────────────────────── */
  function tickHour(S) {
    const events = [];
    if (!S || !Array.isArray(S.countries)) return events;
    const byId = provinceMap(S);
    const day = politics.dayNumber(S.clock);
    for (const country of S.countries) {
      if (!Array.isArray(country.divisions)) continue;
      for (const d of country.divisions) {
        const order = d.order;
        if (!order || order.type !== 'move') continue;
        if (!Array.isArray(order.path) || !order.path.length) { d.order = null; continue; }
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
          let need = edgeHours(S, country, d, nextId);
          const terrain = IA.sim.terrain;
          if (terrain && typeof terrain.riverCrossingFactor === 'function') need *= terrain.riverCrossingFactor(S, d.provinceId, nextId);
          if (!Number.isFinite(need)) { d.order = null; break; }
          if (order.progress + 1e-9 < need) break;
          order.progress = roundTo(Math.max(0, order.progress - need), 6);
          const fromProvinceId = d.provinceId;
          order.path.shift();
          d.provinceId = nextId;
          if (!order.path.length) {
            d.order = null;
            events.push({ type: 'division.arrived', clock: S.clock, day, countryId: country.id, divisionId: d.id, provinceId: nextId, provinceName: nextP.name });
            break;
          }
          events.push({ type: 'division.move_segment', clock: S.clock, day, countryId: country.id, divisionId: d.id, fromProvinceId, provinceId: nextId });
        }
      }
    }
    return events;
  }

  IA.sim.operations = Object.freeze({
    borderProvinces, frontProvinces, neighboringCountries, findPath, divisionSpeed, moveHoursForPath, edgeHours,
    moveStatus, attackStatus, holdStatus, divisionPower,
    clearArmyOrders, setMoveOrder, orderSegmentInfo, tickHour
  });
})(typeof window !== 'undefined' ? window : globalThis);
