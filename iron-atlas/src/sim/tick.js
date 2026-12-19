/* Iron Atlas · 小时时钟与固定调度（确定性，B2–B5 扩展）
 * 每个模拟小时推进 1；逢 24 的整数倍（日界 00:00）按固定顺序执行日结：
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
  if (!IA.sim.politics || !IA.sim.resources || !IA.sim.research || !IA.sim.construction || !IA.sim.production || !IA.sim.recruitment || !IA.data || !IA.data.rules) return;
  const politics = IA.sim.politics;
  const resources = IA.sim.resources;
  const research = IA.sim.research;
  const construction = IA.sim.construction;
  const production = IA.sim.production;
  const recruitment = IA.sim.recruitment;
  const rules = IA.data.rules;

  function tick(S, hours) {
    if (!S || !Number.isInteger(S.clock) || S.clock < 0) throw new Error('tick: invalid state');
    const h = hours == null ? 1 : hours;
    if (!Number.isInteger(h) || h < 0) throw new Error('tick: hours must be a non-negative integer');
    const events = [];
    if (S.status !== 'playing') return events;
    for (let i = 0; i < h; i++) {
      S.clock += 1;
      if (S.clock % rules.calendar.hoursPerDay === 0) {
        for (const e of research.settleDaily(S)) events.push(e);
        for (const e of construction.settleDaily(S)) events.push(e);
        resources.settleDaily(S);
        for (const e of production.settleDaily(S)) events.push(e);
        for (const e of recruitment.settleDaily(S)) events.push(e);
        for (const e of politics.settleDaily(S)) events.push(e);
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
