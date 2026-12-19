/* Iron Atlas · 新手顾问（只读推荐，不直接修改状态）
 * 所有建议都转换为现有 commands.dispatch 命令，由玩家点击后执行。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.sim = IA.sim || {};
  if (IA.sim.advisor) return;

  function findCountry(S, id) {
    return S && Array.isArray(S.countries) ? S.countries.find(c => c.id === id) || null : null;
  }
  function recommend(S, countryId, limit) {
    const out = [];
    const c = findCountry(S, countryId);
    if (!S || !c || c.capitulated) return out;
    const max = Math.max(1, limit || 3);
    const R = IA.data.rules;

    // 1) 科研槽空置
    const research = IA.sim.research;
    if (research && c.research && Array.isArray(c.research.active) && c.research.active.length < c.research.slots) {
      const avail = research.availableTechs(S, c.id).slice().sort((a, b) => ((a.tech.cost || 0) - (b.tech.cost || 0)) || String(a.tech.id).localeCompare(String(b.tech.id)));
      const pick = avail.find(x => x.status && x.status.available);
      if (pick) {
        out.push({
          id: 'research', panel: 'research', title: '开始研究「' + pick.tech.name + '」',
          reason: '研究槽还有空位。科技每天自动推进，完成后会解锁更强的装备、建筑或编制。',
          effect: '占用 1 个研究槽，花费 ' + (pick.tech.cost || '—') + ' 研究点。',
          command: { type: 'research.start', countryId: c.id, techId: pick.tech.id },
          button: '开始研究'
        });
      }
    }

    // 2) 建造队列空置：先补民用工厂
    const construction = IA.sim.construction;
    if (construction && c.construction && Array.isArray(c.construction.queue) && c.construction.queue.length === 0) {
      const cap = S.provinces.find(p => p.id === c.capital) || S.provinces.find(p => p.controller === c.id);
      const regionId = cap ? cap.regionId : null;
      const st = regionId ? construction.statusProjectAdd(S, c.id, 'civilianFactory', regionId) : null;
      if (st && st.available) {
        const region = construction.findRegion ? construction.findRegion(S, c.id, regionId) : null;
        out.push({
          id: 'construction', panel: 'production', title: '在首都地区建造民用工厂',
          reason: '建造队列是空的。民用工厂每天提供建造点，是扩大军工和基建的基础。',
          effect: '消耗 ' + st.cost + ' 建造点；完成后该地区民用工厂 +1。',
          command: { type: 'construction.add', countryId: c.id, building: 'civilianFactory', target: regionId },
          button: '加入建造'
        });
      }
    }

    // 3) 有军用工厂未分配 → 均衡配厂（优先补齐步兵装备，其次支援/火炮）
    const production = IA.sim.production;
    if (production && c.production && Array.isArray(c.production.lines)) {
      const total = production.totalMilitaryFactories ? production.totalMilitaryFactories(S, c.id) : c.production.lines.reduce((s, l) => s + (l.factories || 0), 0);
      const assigned = production.assignedTotal ? production.assignedTotal(c) : c.production.lines.reduce((s, l) => s + (l.factories || 0), 0);
      const free = total - assigned;
      if (free > 0) {
        const order = ['infantry', 'support', 'artillery', 'armor'];
        let targetLine = null;
        for (const id of order) {
          const l = c.production.lines.find(x => x.id === id);
          if (l) { targetLine = l; break; }
        }
        if (targetLine) {
          const lineLabel = (R.production && R.production.lines[targetLine.id] && R.production.lines[targetLine.id].label) || targetLine.label || targetLine.id;
          out.push({
            id: 'production', panel: 'production', title: '把空闲军用工厂投入「' + lineLabel + '」',
            reason: '有 ' + free + ' 座军用工厂闲置。分配后每天会自动产出装备，征召和补员都依赖装备库存。',
            effect: '「' + lineLabel + '」工厂数 ' + targetLine.factories + ' → ' + (targetLine.factories + free) + '。',
            command: { type: 'production.assign', countryId: c.id, lineId: targetLine.id, factories: targetLine.factories + free },
            button: '分配工厂'
          });
        }
      }
    }

    // 4) 训练队列为空且兵力偏低 → 快速征召一个默认师
    const recruitment = IA.sim.recruitment;
    if (recruitment && c.training && Array.isArray(c.training.queue) && c.training.queue.length === 0) {
      const cap = S.provinces.find(p => p.id === c.capital && p.controller === c.id) || S.provinces.find(p => p.controller === c.id);
      const tpl = recruitment.latestTemplate(c, R.recruitment.defaultDivisionTemplate) || (c.templates || [])[0];
      if (cap && tpl) {
        const st = recruitment.trainingStatus(S, c.id, tpl.id, 1, cap.id);
        if (st && st.available) {
          out.push({
            id: 'training', panel: 'recruitment', title: '训练 1 个「' + tpl.name + '」',
            reason: '训练队列为空。部队部署后会出现在首都；选中后点击地图即可移动或进攻。',
            effect: '预留人力与装备，完成后部署至 ' + cap.name + '。',
            command: { type: 'training.enqueue', countryId: c.id, templateId: tpl.id, count: 1, targetProvinceId: cap.id },
            button: '开始征召'
          });
        }
      }
    }

    // 5) 法案建议（低稳定或战时）
    const politics = IA.sim.politics;
    if (politics && typeof politics.recommendedLaw === 'function' && out.length < max) {
      for (const cat of ['economy', 'conscription']) {
        if (out.length >= max) break;
        const r = politics.recommendedLaw(S, c.id, cat);
        if (r && r.law && r.status && r.status.available) {
          out.push({
            id: 'law:' + cat, panel: 'politics', title: '颁布「' + r.law.label + '」',
            reason: r.reason || '当前局势适合调整这项法案。',
            effect: r.status.cost != null ? '花费 ' + r.status.cost + ' 政治点数。' : '会改变国家长期修正。',
            command: { type: 'law.enact', countryId: c.id, category: cat, lawId: r.law.id },
            button: '颁布法案'
          });
        }
      }
    }

    return out.slice(0, max);
  }

  // 引导步骤：以真实状态与已确认成功的命令标记判定
  function guideSteps(S, country) {
    const c = country || findCountry(S, S && S.playerId);
    if (!c) return [];
    const done = S && S.guide && Array.isArray(S.guide.done) ? S.guide.done : [];
    const hasResearch = !!(c.research && Array.isArray(c.research.active) && c.research.active.length > 0);
    const hasBuild = !!(c.construction && Array.isArray(c.construction.queue) && c.construction.queue.length > 0);
    const hasFactory = !!(c.production && Array.isArray(c.production.lines) && c.production.lines.some(l => (l.factories || 0) > 0));
    const hasTraining = !!(c.training && Array.isArray(c.training.queue) && c.training.queue.length > 0) || hasFlag(done, 'training') || (c.stats && c.stats.divisionsTrained > 0);
    const steps = [
      { id: 'govern', title: '先定两件国策', text: '在右侧顾问卡采纳一项科研和一项建造。科研解锁新装备，民用工厂扩大建造能力。', done: hasResearch && hasBuild },
      { id: 'army', title: '让工厂和军营转起来', text: '分配空闲军用工厂，并训练一支部队。装备和人力会自动按日结算。', done: hasFactory && hasTraining },
      { id: 'command', title: '亲自指挥一支部队', text: '点击地图上的己方立体兵牌，然后左键点击相邻己方省区移动。选中后地图会用青色虚线标出可移动省区。', done: hasFlag(done, 'order') },
      { id: 'day', title: '推进一天，看看变化', text: '点击顶栏“结束今日”。时间会推进到次日并暂停，避免错过战斗和事件。', done: hasFlag(done, 'day') },
      { id: 'war', title: '宣战并占领一个省区', text: '在“集团军”面板向接壤国家宣战；选中部队后点击相邻红色敌省即可进攻。占领省区后引导完成。', done: !!(c.atWar && c.stats && c.stats.provincesCaptured > 0) || hasFlag(done, 'capture') }
    ];
    return steps;
  }
  function hasFlag(done, id) { return done.includes(id); }
  function markDone(S, id) {
    if (!S || !S.guide) return false;
    if (!Array.isArray(S.guide.done)) S.guide.done = [];
    if (S.guide.done.includes(id)) return false;
    S.guide.done.push(id);
    return true;
  }
  function sync(S) {
    if (!S || !S.guide) return 0;
    const steps = guideSteps(S, findCountry(S, S.playerId));
    let step = steps.findIndex(s => !s.done);
    if (step < 0) step = steps.length;
    S.guide.step = step;
    return step;
  }

  IA.sim.advisor = Object.freeze({ recommend, guideSteps, markDone, sync });
})(typeof window !== 'undefined' ? window : globalThis);
