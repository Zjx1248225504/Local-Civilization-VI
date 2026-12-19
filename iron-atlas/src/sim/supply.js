/* Iron Atlas · B8 补给与包围（纯函数，无 DOM/存储/系统时钟）
 * 补给源：己方控制的首都（sourceCapacity）与补给枢纽（hubCapacity，非首都）。
 * 沿己方控制省区的陆地邻接传导；进入省区（含目标省）的边成本 =
 * 地形补给成本 ×（目标省有铁路 ? railFactor : 1）× max(minEdgeFactor, 1 − 地区基础设施 × infraSupplyBonus)。
 * 每跳容量按 distanceDecay^累计边成本衰减；超过 maxDistance 不可达（孤立）。
 * 省区需求 = 驻留己方师的模板补给 ×（1 + 补给消耗修正）。
 * 状态：supplied（容量≥需求）/ shortage（容量<需求，按容量/需求比例受限）/ isolated（无补给源可达）。
 * 短缺/孤立按比例降低组织度恢复、补员/装备补充与战斗输出，并按日造成人力与装备损耗。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.supply || !IA.data.rules.combat || !IA.sim.politics || !IA.sim.recruitment || !IA.core || !IA.core.util) return;
  const rules = IA.data.rules;
  const S = rules.supply;
  const politics = IA.sim.politics;
  const recruitment = IA.sim.recruitment;
  const clamp = IA.core.util.clamp;

  function roundTo(v, digits) {
    const p = Math.pow(10, digits == null ? 4 : digits);
    const r = Math.round((v + Number.EPSILON) * p) / p;
    return Object.is(r, -0) ? 0 : r;
  }
  function compareId(a, b) {
    const na = parseInt(String(a).replace(/^\D+/, ''), 10);
    const nb = parseInt(String(b).replace(/^\D+/, ''), 10);
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  }
  function pushLog(Sstate, entry) {
    if (!Array.isArray(Sstate.log)) return;
    Sstate.log.push(entry);
    const max = rules.combat.maxLogEntries || 200;
    if (Sstate.log.length > max) Sstate.log.splice(0, Sstate.log.length - max);
  }

  function snapshotOf(Sstate) {
    if (!Sstate.supply || typeof Sstate.supply !== 'object' || !Sstate.supply.provinces) {
      Sstate.supply = { clock: null, provinces: {}, countries: {} };
    }
    return Sstate.supply;
  }

  function demandForDivision(country, division, province, Sstate) {
    if (!country || !division) return 0;
    const tpl = recruitment.findTemplate(country, division.templateId, division.templateVersion);
    if (!tpl) return 0;
    const stats = recruitment.templateStats(country, tpl);
    if (!stats) return 0;
    const mods = politics.combinedModifiers(country);
    const base = Math.max(0, Number(stats.supply) || 0);
    const T = IA.sim.terrain;
    let mult = 1;
    if (T) {
      if (province) mult *= T.supplyCost(province.terrain);
      if (Sstate && province) mult *= T.lakeSupplyMult(Sstate, province.id);
    }
    return Math.max(0, base * (1 + (mods.supplyConsumptionMult || 0)) * mult);
  }

  function terrainCostOf(p, fromId, Sstate) {
    const T = IA.sim.terrain;
    if (T) {
      const river = T.hasRiver(Sstate, fromId, p.id) ? T.RIVER.supplyCostMult : 1;
      return T.supplyCost(p.terrain) * river;
    }
    return (S.terrainCost && S.terrainCost[p.terrain]) || 1;
  }

  function computeForCountry(Sstate, country, byId, infraByRegion) {
    const provinces = {};
    const controlled = Sstate.provinces.filter(p => p.controller === country.id).sort((a, b) => compareId(a.id, b.id));
    const ctrlSet = new Set(controlled.map(p => p.id));
    // 驻留师需求
    const demandByProv = new Map();
    for (const d of country.divisions || []) {
      if (!ctrlSet.has(d.provinceId)) continue;
      demandByProv.set(d.provinceId, (demandByProv.get(d.provinceId) || 0) + demandForDivision(country, d, byId.get(d.provinceId), Sstate));
    }
    // 多源最大强度 Dijkstra：strength = 源容量 × decay^累计边成本
    const best = new Map();
    const heap = [];
    function pushHeap(node) {
      heap.push(node);
      let i = heap.length - 1;
      while (i > 0) {
        const pi = (i - 1) >> 1;
        if (heap[pi].strength >= heap[i].strength) break;
        const tmp = heap[pi]; heap[pi] = heap[i]; heap[i] = tmp; i = pi;
      }
    }
    function popHeap() {
      if (!heap.length) return null;
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1, r = l + 1;
          let m = i;
          if (l < heap.length && heap[l].strength > heap[m].strength) m = l;
          if (r < heap.length && heap[r].strength > heap[m].strength) m = r;
          if (m === i) break;
          const tmp = heap[m]; heap[m] = heap[i]; heap[i] = tmp; i = m;
        }
      }
      return top;
    }
    const sources = [];
    for (const p of controlled) {
      const isCapital = p.id === country.capital;
      if (!isCapital && !p.hub) continue;
      const cap = isCapital ? S.sourceCapacity : S.hubCapacity;
      if (!(cap > 0)) continue;
      sources.push(p.id);
      const node = { id: p.id, strength: cap, dist: 0, parent: null, sourceId: p.id };
      best.set(p.id, node);
      pushHeap(node);
    }
    while (heap.length) {
      const cur = popHeap();
      const known = best.get(cur.id);
      if (known && cur.strength < known.strength - 1e-12) continue;
      const cp = byId.get(cur.id);
      if (!cp) continue;
      for (const nb of cp.adjacent || []) {
        if (!ctrlSet.has(nb)) continue;
        const np = byId.get(nb);
        if (!np) continue;
        const infra = infraByRegion.get(np.regionId) || 0;
        const edge = terrainCostOf(np, cp.id, Sstate) * (np.rail ? S.railFactor : 1) * Math.max(S.minEdgeFactor, 1 - infra * S.infraSupplyBonus);
        const nextDist = cur.dist + edge;
        if (nextDist > S.maxDistance + 1e-9) continue;
        const strength = cur.strength * Math.pow(S.distanceDecay, edge);
        const prev = best.get(nb);
        if (!prev || strength > prev.strength + 1e-12) {
          const node = { id: nb, strength: strength, dist: nextDist, parent: cur.id, sourceId: cur.sourceId };
          best.set(nb, node);
          pushHeap(node);
        }
      }
    }
    let suppliedCount = 0, shortageCount = 0, isolatedCount = 0;
    let totalDemand = 0, totalCapacity = 0, isolatedDivisions = 0, shortageDivisions = 0, suppliedDivisions = 0;
    for (const p of controlled) {
      const b = best.get(p.id);
      const connected = !!b && b.dist <= S.maxDistance + 1e-9;
      const capacity = connected ? roundTo(b.strength, 3) : 0;
      const demand = roundTo(demandByProv.get(p.id) || 0, 3);
      const ratio = !connected ? 0 : demand <= 0 ? 1 : roundTo(clamp(capacity / demand, 0, 1), 4);
      const status = !connected ? 'isolated' : (demand > 0 && capacity + 1e-9 < demand ? 'shortage' : 'supplied');
      const entry = {
        provinceId: p.id, countryId: country.id, status: status, connected: connected,
        capacity: capacity, demand: demand, ratio: ratio,
        distance: connected ? roundTo(b.dist, 3) : null,
        parent: connected ? b.parent || null : null,
        sourceId: connected ? b.sourceId || null : null
      };
      provinces[p.id] = entry;
      totalDemand += demand;
      totalCapacity += capacity;
      if (status === 'supplied') suppliedCount++;
      else if (status === 'shortage') shortageCount++;
      else isolatedCount++;
      const divCount = (country.divisions || []).filter(d => d.provinceId === p.id).length;
      if (status === 'supplied') suppliedDivisions += divCount;
      else if (status === 'shortage') shortageDivisions += divCount;
      else isolatedDivisions += divCount;
    }
    return {
      provinces: provinces, sources: sources,
      summary: {
        countryId: country.id, sources: sources.slice(),
        suppliedCount: suppliedCount, shortageCount: shortageCount, isolatedCount: isolatedCount,
        suppliedDivisions: suppliedDivisions, shortageDivisions: shortageDivisions, isolatedDivisions: isolatedDivisions,
        totalDemand: roundTo(totalDemand, 3), totalCapacity: roundTo(totalCapacity, 3),
        shortageProvinceIds: controlled.filter(p => provinces[p.id] && provinces[p.id].status === 'shortage').map(p => p.id),
        isolatedProvinceIds: controlled.filter(p => provinces[p.id] && provinces[p.id].status === 'isolated').map(p => p.id)
      }
    };
  }

  function stateSignature(Sstate) {
    let s = '';
    for (const p of Sstate.provinces) s += p.controller + '|' + (p.rail ? 1 : 0) + (p.hub ? 1 : 0) + ';';
    for (const r of Sstate.regions || []) s += r.owner + ':' + (Number(r.infrastructure) || 0) + ';';
    for (const c of Sstate.countries) {
      s += c.id + (c.capitulated ? 1 : 0) + '[';
      for (const d of c.divisions || []) s += d.provinceId + ',';
      s += ']';
    }
    return s;
  }
  function refresh(Sstate, opts) {
    opts = opts || {};
    if (!Sstate || !Array.isArray(Sstate.countries) || !Array.isArray(Sstate.provinces)) return [];
    const prev = snapshotOf(Sstate);
    const prevProvinces = prev.provinces || {};
    const silent = !!opts.silent || prev.clock == null;
    const byId = new Map(Sstate.provinces.map(p => [p.id, p]));
    const infraByRegion = new Map();
    for (const r of Sstate.regions || []) infraByRegion.set(r.id, Number(r.infrastructure) || 0);
    const next = { clock: Sstate.clock, provinces: {}, countries: {}, sig: opts.sig || stateSignature(Sstate) };
    for (const c of Sstate.countries) {
      const res = computeForCountry(Sstate, c, byId, infraByRegion);
      Object.assign(next.provinces, res.provinces);
      next.countries[c.id] = res.summary;
    }
    const events = [];
    if (!silent) {
      const day = politics.dayNumber(Sstate.clock);
      for (const pid of Object.keys(next.provinces).sort(compareId)) {
        const cur = next.provinces[pid];
        const old = prevProvinces[pid];
        const oldStatus = old ? old.status : null;
        if (oldStatus === cur.status) continue;
        let type = null;
        if (cur.status === 'isolated') type = 'supply.cutoff';
        else if (cur.status === 'shortage') type = 'supply.shortage';
        else if (cur.status === 'supplied') type = 'supply.restored';
        if (!type) continue;
        const prov = byId.get(pid);
        const ev = {
          type: type, clock: Sstate.clock, day, countryId: cur.countryId,
          provinceId: pid, provinceName: prov ? prov.name : pid,
          from: oldStatus, to: cur.status, status: cur.status,
          ratio: cur.ratio, capacity: cur.capacity, demand: cur.demand, distance: cur.distance
        };
        events.push(ev);
        pushLog(Sstate, { clock: Sstate.clock, day, type, countryId: cur.countryId, provinceId: pid, status: cur.status });
      }
    }
    Sstate.supply = next;
    return events;
  }
  function tickHour(Sstate) {
    if (!Sstate || !Array.isArray(Sstate.countries) || !Array.isArray(Sstate.provinces)) return [];
    const snap = snapshotOf(Sstate);
    const sig = stateSignature(Sstate);
    if (snap.clock != null && snap.sig === sig) {
      snap.clock = Sstate.clock;
      return [];
    }
    return refresh(Sstate, { silent: false, sig: sig });
  }

  function entryFor(Sstate, provinceId) {
    if (!Sstate || !Sstate.supply || !Sstate.supply.provinces) return null;
    return Sstate.supply.provinces[provinceId] || null;
  }
  function ratioOf(Sstate, provinceId) {
    const e = entryFor(Sstate, provinceId);
    return e ? clamp(Number(e.ratio) || 0, 0, 1) : 1;
  }
  function combatFactorFromRatio(ratio) {
    const r = clamp(Number(ratio), 0, 1);
    const floor = Number.isFinite(S.combatFloor) ? S.combatFloor : 0.35;
    return floor + (1 - floor) * r;
  }
  function combatFactorForProvince(Sstate, provinceId) {
    if (!Sstate || !Sstate.supply || Sstate.supply.clock == null) return 1;
    const e = entryFor(Sstate, provinceId);
    if (!e) return 1;
    return combatFactorFromRatio(e.ratio);
  }
  function combatFactorForDivision(Sstate, country, division) {
    if (!division) return 1;
    const p = Sstate.provinces.find(x => x.id === division.provinceId);
    if (p && country && p.controller !== country.id) return combatFactorFromRatio(0);
    return combatFactorForProvince(Sstate, division.provinceId);
  }
  function averageCombatFactor(Sstate, country, divisions) {
    if (!Array.isArray(divisions) || !divisions.length) return 1;
    if (!Sstate || !Sstate.supply || Sstate.supply.clock == null) return 1;
    let sum = 0;
    for (const d of divisions) sum += combatFactorForDivision(Sstate, country, d);
    return sum / divisions.length;
  }
  function forDivision(Sstate, country, division) {
    if (!division) return { status: 'supplied', ratio: 1, capacity: 1, demand: 0, connected: true, provinceId: null };
    const e = entryFor(Sstate, division.provinceId);
    if (!e) {
      const ctrl = Sstate && Sstate.supply && Sstate.supply.clock != null;
      if (!ctrl) return { status: 'supplied', ratio: 1, capacity: 1, demand: 0, connected: true, provinceId: division.provinceId };
      const p = Sstate && Array.isArray(Sstate.provinces) ? Sstate.provinces.find(x => x.id === division.provinceId) : null;
      return { status: 'isolated', ratio: 0, capacity: 0, demand: demandForDivision(country, division, p, Sstate), connected: false, provinceId: division.provinceId };
    }
    return { status: e.status, ratio: e.ratio, capacity: e.capacity, demand: e.demand, connected: e.connected, provinceId: division.provinceId, distance: e.distance };
  }
  function armyRatio(Sstate, country, army) {
    if (!country || !army || !Array.isArray(country.divisions)) return 1;
    const divs = country.divisions.filter(d => d.armyId === army.id);
    if (!divs.length) return 1;
    if (!Sstate || !Sstate.supply || Sstate.supply.clock == null) return 1;
    let sum = 0;
    for (const d of divs) sum += forDivision(Sstate, country, d).ratio;
    return roundTo(sum / divs.length, 4);
  }
  function countrySupply(Sstate, countryId) {
    if (!Sstate || !Sstate.supply || !Sstate.supply.countries) return null;
    return Sstate.supply.countries[countryId] || null;
  }
  function provinceSupply(Sstate, provinceId) {
    return entryFor(Sstate, provinceId);
  }
  function statusLabel(status) {
    return status === 'supplied' ? '正常' : status === 'shortage' ? '短缺' : status === 'isolated' ? '断供' : '—';
  }

  IA.sim.supply = Object.freeze({
    refresh, tickHour, entryFor, ratioOf, combatFactorFromRatio, combatFactorForProvince,
    combatFactorForDivision, averageCombatFactor, forDivision, armyRatio, countrySupply,
    provinceSupply, demandForDivision, statusLabel
  });
})(typeof window !== 'undefined' ? window : globalThis);
