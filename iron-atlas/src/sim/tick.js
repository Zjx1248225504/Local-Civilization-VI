/* Iron Atlas · 小时时钟与固定调度（确定性，B2–B7 扩展）
 * 每个模拟小时推进 1：
 *   - 每小时调用 operations.tickHour(S)：师移动推进、集团军进攻线准备度累积、计划执行（移动/攻击命令）
 *   - 随后调用 combat.tickHour(S)：既有战斗结算（宽度/预备队/伤害/撤退/歼灭/占领）与新攻击命令的开战/直占
 *   - 逢 24 的整数倍（日界 00:00）按固定顺序执行日结：
 *   1) 科研推进与完成（新完成科技的修正立即计入本日后续结算）
 *   2) 建造队列推进与完成（使用科研/法案/意识形态修正与地区基础设施效率）
 *   3) 战略资源产出进入库存（上限截断、不为负）
 *   4) 军工生产（资源覆盖缩放产出、消耗资源、装备入库与效率变化）
 *   5) 征兵训练、部署与现役师补员/组织度恢复（装备订单优先领取库存）
 *   6) 政治日结（PP/稳定度/战争支持度）
 * 各步内部按 S.countries 顺序；speed 仅决定 UI 每秒调用多少小时，不参与结算。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (!IA.sim.politics || !IA.sim.resources || !IA.sim.research || !IA.sim.construction || !IA.sim.production || !IA.sim.recruitment || !IA.sim.operations || !IA.sim.combat || !IA.data || !IA.data.rules) return;
  const politics = IA.sim.politics;
  const resources = IA.sim.resources;
  const research = IA.sim.research;
  const construction = IA.sim.construction;
  const production = IA.sim.production;
  const recruitment = IA.sim.recruitment;
  const operations = IA.sim.operations;
  const combat = IA.sim.combat;
  const supply = IA.sim.supply || null;
  const rules = IA.data.rules;

  function tick(S, hours) {
    if (!S || !Number.isInteger(S.clock) || S.clock < 0) throw new Error('tick: invalid state');
    const h = hours == null ? 1 : hours;
    if (!Number.isInteger(h) || h < 0) throw new Error('tick: hours must be a non-negative integer');
    const events = [];
    if (S.status !== 'playing') return events;
    for (let i = 0; i < h; i++) {
      if (S.status !== 'playing') break;
      S.clock += 1;
      for (const e of operations.tickHour(S)) events.push(e);
      for (const e of combat.tickHour(S)) events.push(e);
      const supplyMod = IA.sim.supply || null;
      if (supplyMod && typeof supplyMod.tickHour === 'function') for (const e of supplyMod.tickHour(S)) events.push(e);
      const victoryMod = IA.sim.victory || null;
      if (victoryMod && typeof victoryMod.tickHour === 'function') for (const e of victoryMod.tickHour(S)) events.push(e);
      if (S.status !== 'playing') break;
      if (S.clock % rules.calendar.hoursPerDay === 0) {
        for (const e of research.settleDaily(S)) events.push(e);
        for (const e of construction.settleDaily(S)) events.push(e);
        resources.settleDaily(S);
        for (const e of production.settleDaily(S)) events.push(e);
        for (const e of recruitment.settleDaily(S)) events.push(e);
        for (const e of politics.settleDaily(S)) events.push(e);
        const eventsMod = IA.sim.events || null;
        if (eventsMod && typeof eventsMod.settleDaily === 'function') for (const e of eventsMod.settleDaily(S)) events.push(e);
        const aiMod = IA.sim.ai || null;
        if (aiMod && typeof aiMod.tickDaily === 'function') for (const e of aiMod.tickDaily(S)) events.push(e);
        if (victoryMod && typeof victoryMod.tickHour === 'function') for (const e of victoryMod.tickHour(S)) events.push(e);
        if (S.status !== 'playing') break;
      }
    }
    return events;
  }
  function tickHour(S) { return tick(S, 1); }
  function hoursPerSecond(speed) {
    const n = Number(speed);
    return Number.isInteger(n) && n >= 0 && n < rules.speedHoursPerSecond.length ? rules.speedHoursPerSecond[n] : 0;
  }

  IA.sim.tick = Object.freeze({ tick, tickHour, hoursPerSecond });
})(typeof window !== 'undefined' ? window : globalThis);
