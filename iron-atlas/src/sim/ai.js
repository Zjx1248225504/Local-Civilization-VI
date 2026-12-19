/* Iron Atlas · B9 陆战与内政 AI（纯函数，无 DOM/存储/系统时钟）
 * AI 与玩家共用 commands.dispatch 校验与规则模块，按国家/日决策：
 * 法案（recommendedLaw）、科研（可用科技按成本排序）、建造（民用/军用工厂与基础设施）、
 * 军工产线（全部军用工厂按权重分配到 5 条产线）、征兵（按省区与难度目标补充师）、
 * 宣战（warStartDay 后按国家索引错开向较弱邻国宣战）、前线/进攻线/计划与相邻进攻命令。
 * 难度只通过 rules.ai.difficulty 的显式系数调整决策阈值/数量/反应时间，不直接改写状态。
 * 每次 AI 命令尝试（含失败原因）写入 S.ai.actions（上限 maxActions）便于审计；孤立/缺装/无合法命令时记录原因。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.data || !IA.data.rules || !IA.data.rules.ai || !IA.sim.politics || !IA.sim.research || !IA.sim.construction || !IA.sim.production || !IA.sim.recruitment || !IA.sim.operations) return;
  const rules = IA.data.rules;
  const R = rules.ai;
  const politics = IA.sim.politics;
  const research = IA.sim.research;
  const construction = IA.sim.construction;
  const production = IA.sim.production;
  const recruitment = IA.sim.recruitment;
  const operations = IA.sim.operations;

  function ensure(S) {
    if (!S.ai || typeof S.ai !== 'object') S.ai = { lastDay: 0, actions: [] };
    if (!Number.isInteger(S.ai.lastDay) || S.ai.lastDay < 0) S.ai.lastDay = 0;
    if (!Array.isArray(S.ai.actions)) S.ai.actions = [];
    return S.ai;
  }
  function difficultyOf(S) {
    const id = S && S.worldConfig && S.worldConfig.difficulty;
    return (R.difficulty && R.difficulty[id]) || (R.difficulty && R.difficulty.balanced) || { aggression: 1, buildFactor: 1, recruitFactor: 1, researchFactor: 1, warDelayDays: 0 };
  }
  function record(S, country, day, action, command, res, changed) {
    const ai = ensure(S);
    const reason = res && res.ok ? '' : ((res && res.params && res.params.reason) || (res && res.code) || '受阻');
    ai.actions.push({
      day: day, clock: S.clock, countryId: country.id, action: action,
      command: command.type, ok: !!(res && res.ok),
      code: res && res.ok ? (changed ? 'ok' : 'noop') : (res && res.code) || 'failed',
      reason: reason
    });
    if (ai.actions.length > R.maxActions) ai.actions.splice(0, ai.actions.length - R.maxActions);
  }
  function tryCmd(S, country, day, action, command) {
    const commands = IA.sim.commands;
    if (!commands || typeof commands.dispatch !== 'function') return { ok: false, events: [] };
    const res = commands.dispatch(S, command);
    const changed = !!(res && res.ok && res.events && res.events.length);
    record(S, country, day, action, command, res, changed);
    return res;
  }
  function ownedRegions(S, countryId) {
    return (S.regions || []).filter(r => r.owner === countryId).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  }
  function controlledCount(S, countryId) {
    let n = 0;
    for (const p of S.provinces) if (p.controller === countryId) n++;
    return n;
  }

  function actLaws(S, country, day) {
    for (const category of rules.lawCategories) {
      const reco = politics.recommendedLaw(S, country.id, category);
      if (!reco || !reco.available) continue;
      const st = politics.lawStatus(S, country.id, category, reco.lawId);
      if (!st.available) continue;
      tryCmd(S, country, day, 'law.' + category, { type: 'law.enact', countryId: country.id, category: category, lawId: reco.lawId });
    }
  }
  function actResearch(S, country, day, diff) {
    const r = country.research;
    if (!r || !Array.isArray(r.active)) return;
    const effSlots = Math.max(1, Math.min(r.slots, Math.floor(r.slots * diff.researchFactor + 1e-9) || 1));
    let guard = 0;
    while (r.active.length < effSlots && guard < 6) {
      guard++;
      const avail = research.availableTechs(S, country.id)
        .filter(x => x.status && x.status.available)
        .sort((a, b) => (a.tech.cost - b.tech.cost) || String(a.tech.id).localeCompare(String(b.tech.id), 'en'));
      if (!avail.length) break;
      const pick = avail[0].tech;
      const res = tryCmd(S, country, day, 'research.start', { type: 'research.start', countryId: country.id, techId: pick.id });
      if (!res.ok) break;
    }
  }
  function actProduction(S, country, day) {
    const total = production.totalMilitaryFactories(S, country.id);
    if (!total || !country.production || !Array.isArray(country.production.lines)) return;
    const weights = R.lineWeights || { infantry: 0.45, support: 0.15, artillery: 0.2, armor: 0.12, truck: 0.08 };
    const order = production.lineOrder;
    let used = 0;
    const targets = {};
    for (const lineId of order) {
      const w = weights[lineId] || 0;
      const n = Math.floor(total * w);
      targets[lineId] = n;
      used += n;
    }
    targets.infantry = (targets.infantry || 0) + (total - used);
    for (const lineId of order) {
      const line = country.production.lines.find(l => l.id === lineId);
      if (!line || line.factories === targets[lineId]) continue;
      tryCmd(S, country, day, 'production.assign', { type: 'production.assign', countryId: country.id, lineId: lineId, factories: targets[lineId] });
    }
  }
  function actConstruction(S, country, day, diff) {
    const c = country.construction;
    if (!c || !Array.isArray(c.queue)) return;
    const maxQ = Math.max(1, Math.round(R.maxBuildQueue * Math.min(1.5, diff.buildFactor)));
    if (c.queue.length >= maxQ) return;
    const regions = ownedRegions(S, country.id);
    const order = ['civilianFactory', 'militaryFactory', 'infrastructure'];
    for (const building of order) {
      for (const region of regions) {
        const st = construction.statusProjectAdd(S, country.id, building, region.id);
        if (!st.available) continue;
        tryCmd(S, country, day, 'construction.add', { type: 'construction.add', countryId: country.id, building: building, target: region.id });
        return;
      }
    }
    // rail / supply hub / fort near controlled border or capital as fallback
    const provinces = S.provinces.filter(p => p.controller === country.id).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    const capProv = provinces.find(p => p.id === country.capital);
    const candidates = [];
    if (capProv) { candidates.push({ building: 'railway', target: capProv.id }); candidates.push({ building: 'fort', target: capProv.id }); }
    for (const p of provinces) if (p.id !== country.capital) candidates.push({ building: 'supplyHub', target: p.id });
    for (const cand of candidates) {
      const st = construction.statusProjectAdd(S, country.id, cand.building, cand.target);
      if (!st.available) continue;
      tryCmd(S, country, day, 'construction.add', { type: 'construction.add', countryId: country.id, building: cand.building, target: cand.target });
      return;
    }
    // no legal construction project today: record blocked reason instead of silently idling
    ensure(S).actions.push({ day: day, clock: S.clock, countryId: country.id, action: 'construction.add', command: 'construction.add', ok: false, code: 'ai.blocked', reason: '没有可合法加入队列的建造项目（地区槽位/等级已满或队列已满）' });
    const ai = ensure(S);
    if (ai.actions.length > R.maxActions) ai.actions.splice(0, ai.actions.length - R.maxActions);
  }
  function actRecruitment(S, country, day, diff) {
    const rc = rules.recruitment;
    const tpl = recruitment.latestTemplate(country, rc.defaultDivisionTemplate) || (country.templates && country.templates[0]);
    if (!tpl) return;
    const stats = recruitment.templateStats(country, tpl);
    if (!stats) return;
    const target = Math.max(2, Math.round((R.divisionTargetBase + controlledCount(S, country.id) * R.divisionsPerProvince) * diff.recruitFactor));
    const queued = (country.training && Array.isArray(country.training.queue)) ? country.training.queue.reduce((s, q) => s + (q.count || 0), 0) : 0;
    const maxQ = Math.max(1, Math.round(R.trainingQueueTarget * Math.min(1.5, diff.recruitFactor)));
    if ((country.divisions || []).length + queued >= target) return;
    if (!country.training || country.training.queue.length >= maxQ) return;
    const capital = S.provinces.find(p => p.id === country.capital && p.controller === country.id);
    const targetProv = capital ? capital.id : (S.provinces.find(p => p.controller === country.id) || {}).id;
    if (!targetProv) return;
    const res = tryCmd(S, country, day, 'training.enqueue', { type: 'training.enqueue', countryId: country.id, templateId: tpl.id, count: 1, targetProvinceId: targetProv });
    if (!res.ok && res.code && res.params && res.params.reason) {
      // record concise blocked reason (already recorded in ai.actions by tryCmd)
    }
  }
  function actDiplomacy(S, country, idx, day, diff) {
    if (country.atWar || (country.divisions || []).length < R.warMinDivisions) return;
    const warDay = R.warStartDay + (diff.warDelayDays || 0) + ((idx * 7) % Math.max(1, R.warSpreadDays));
    if (day < warDay) return;
    const neighbors = operations.neighboringCountries(S, country.id)
      .map(nb => ({ nb: nb, c: politics.findCountry(S, nb.countryId) }))
      .filter(x => x.c && !x.c.capitulated && x.c.id !== country.id);
    if (!neighbors.length) return;
    neighbors.sort((a, b) => ((a.c.divisions || []).length - (b.c.divisions || []).length)
      || (controlledCount(S, a.c.id) - controlledCount(S, b.c.id))
      || String(a.c.id).localeCompare(String(b.c.id), 'en'));
    const target = neighbors[0].c;
    tryCmd(S, country, day, 'diplomacy.declareWar', { type: 'diplomacy.declareWar', countryId: country.id, targetCountryId: target.id });
  }
  function actMilitary(S, country, day) {
    const enemies = S.countries.filter(e => e.id !== country.id && !e.capitulated && e.atWar);
    if (!enemies.length) return;
    const enemyIds = new Set(enemies.map(e => e.id));
    const byId = new Map(S.provinces.map(p => [p.id, p]));
    // 1) army fronts / offensive lines / plan start
    const neighbors = operations.neighboringCountries(S, country.id).filter(nb => enemyIds.has(nb.countryId));
    const targetEnemy = neighbors.length ? neighbors.sort((a, b) => String(a.countryId).localeCompare(String(b.countryId), 'en'))[0].countryId : (enemies[0] ? enemies[0].id : null);
    if (targetEnemy) {
      for (const army of country.armies || []) {
        if (!army.front || army.front.enemyCountryId !== targetEnemy) {
          tryCmd(S, country, day, 'army.setFront', { type: 'army.setFront', countryId: country.id, armyId: army.id, enemyCountryId: targetEnemy });
        }
        const frontIds = army.front && army.front.enemyCountryId === targetEnemy ? army.front.provinceIds : [];
        const frontSet = new Set(frontIds);
        const targets = S.provinces
          .filter(p => p.controller === targetEnemy && (p.adjacent || []).some(nb => frontSet.has(nb)))
          .sort((a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true }))
          .slice(0, rules.operations.maxTargetsPerLine)
          .map(p => p.id);
        if (targets.length && (!army.plan || !Array.isArray(army.plan.targetProvinceIds) || !army.plan.targetProvinceIds.length || army.plan.targetProvinceIds.some(id => !targets.includes(id)))) {
          tryCmd(S, country, day, 'army.setOffensiveLine', { type: 'army.setOffensiveLine', countryId: country.id, armyId: army.id, targetProvinceIds: targets });
        }
        if (army.plan && army.plan.status !== 'executing' && army.plan.readiness >= rules.operations.executeThreshold) {
          tryCmd(S, country, day, 'army.startPlan', { type: 'army.startPlan', countryId: country.id, armyId: army.id });
        }
      }
    }
    // 2) direct attacks for adjacent idle divisions
    for (const d of country.divisions || []) {
      if (!(d.org > 0) || !(d.manpower > 0) || d.order) continue;
      if (d.org < (rules.ai.minAttackOrg || 25)) continue;
      const cur = byId.get(d.provinceId);
      if (!cur) continue;
      const adjEnemy = (cur.adjacent || [])
        .map(id => byId.get(id))
        .filter(p => p && enemyIds.has(p.controller))
        .sort((a, b) => {
          const da = (S.countries.find(c => c.id === a.controller) || {}).divisions || [];
          const db = (S.countries.find(c => c.id === b.controller) || {}).divisions || [];
          const ca = da.filter(x => x.provinceId === a.id).length;
          const cb = db.filter(x => x.provinceId === b.id).length;
          return (ca - cb) || (b.capital ? 1 : 0) - (a.capital ? 1 : 0) || String(a.id).localeCompare(String(b.id), 'en', { numeric: true });
        });
      if (!adjEnemy.length) continue;
      tryCmd(S, country, day, 'division.attack', { type: 'division.attack', countryId: country.id, divisionId: d.id, targetProvinceId: adjEnemy[0].id });
    }
  }

  function decideCountry(S, country, idx, day, opts) {
    if (!country || country.capitulated) return;
    const diff = difficultyOf(S);
    actLaws(S, country, day);
    actResearch(S, country, day, diff);
    actProduction(S, country, day);
    actConstruction(S, country, day, diff);
    actRecruitment(S, country, day, diff);
    actDiplomacy(S, country, idx, day, diff);
    actMilitary(S, country, day);
  }
  function tickDaily(S, opts) {
    opts = opts || {};
    if (!S || S.status !== 'playing' || !Array.isArray(S.countries)) return [];
    ensure(S);
    const day = politics.dayNumber(S.clock);
    if (day < (R.firstDecisionDay || 1)) return [];
    if (S.ai.lastDay >= day && !opts.force) return [];
    S.ai.lastDay = day;
    const includePlayer = !!opts.includePlayer || !!S.ai.includePlayer;
    const events = [];
    if (includePlayer && IA.sim.events && typeof IA.sim.events.autoChoose === 'function') {
      for (const e of IA.sim.events.autoChoose(S, S.playerId)) events.push(e);
    }
    S.countries.forEach((country, idx) => {
      if (!country || country.capitulated) return;
      if (!includePlayer && country.role === 'player') return;
      decideCountry(S, country, idx, day, opts);
    });
    return events;
  }

  IA.sim.ai = Object.freeze({
    tickDaily, decideCountry, difficultyOf, ensure
  });
})(typeof window !== 'undefined' ? window : globalThis);
