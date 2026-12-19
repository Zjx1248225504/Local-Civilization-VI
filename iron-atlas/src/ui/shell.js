/* Iron Atlas · 阶段 B10 界面壳层（继承阶段 A 与 B1–B9）
 * B1：世界设定 → 确定性生成 → 全屏预览与势力选择 → 开局。
 * B2：生成世界开局后接入真实小时时钟、速度档、每日 PP/稳定度/战争支持度与两类法案。
 * B3：34 项科技与 2–4 研究槽、民用工厂建造队列与 6 类建筑/设施、4 种战略资源产出与短缺预警。
 * B4：生产面板建造/军工双页签、5 条装备产线工厂分配/撤回、效率、资源配方覆盖/停摆与装备库存。
 * B5：征兵面板（师模板编辑/版本、人力池、训练队列、连通目标部署、现役师补员与升级）与地图兵牌同步。
 * B6：真实集团军/师列表、集团军编组/改名/编入调出、前线设定与自动铺开、进攻线与准备度、计划执行/暂停/取消、
 *     右键己方省区移动与敌对省区进攻校验、地图前线/目标/路径叠加层。
 * B7：最小宣战入口、省区战斗列表与地图战斗标记、占领省区刷色与兵牌同步、战斗/占领/投降事件提示与日志。
 * B8：补给面板、补给层链路/源/短缺/断供覆色、部队补给标签与事件提示。
 * B9：事件弹窗与选择、结算界面、事件自动暂停偏好、AI/事件/AI 命令审计与对局结束流程。
 * B10：3 槽轮换自动档、立即保存/读取/删除、JSON 导出/导入、主菜单返回当前战役、偏好持久化、教程帮助。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas;
  if (!IA || !IA.ui) return;
  if (typeof document === 'undefined' || !IA.data || !IA.data.fixture || !IA.data.presets || !IA.data.rules || !IA.core || !IA.core.rng || !IA.sim || !IA.sim.worldgen || !IA.sim.politics || !IA.sim.resources || !IA.sim.research || !IA.sim.construction || !IA.sim.production || !IA.sim.recruitment || !IA.sim.operations || !IA.sim.combat || !IA.sim.supply || !IA.sim.events || !IA.sim.ai || !IA.sim.victory || !IA.render || !IA.render.createMap) {
    IA.ui.shell = Object.freeze({ version: 'b10' });
    return;
  }

  const SAMPLE_WORLD = IA.data.fixture;
  const presets = IA.data.presets;
  const rules = IA.data.rules;
  const worldgen = IA.sim.worldgen;
  const politics = IA.sim.politics;
  const resources = IA.sim.resources;
  const research = IA.sim.research;
  const construction = IA.sim.construction;
  const production = IA.sim.production;
  const recruitment = IA.sim.recruitment;
  const operations = IA.sim.operations;
  const combat = IA.sim.combat;
  const supply = IA.sim.supply;
  const eventsApi = IA.sim.events;
  const aiApi = IA.sim.ai;
  const victoryApi = IA.sim.victory;
  const simState = IA.sim.state;
  const simTick = IA.sim.tick;
  const commands = IA.sim.commands;
  const saveApi = IA.core.save || null;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const TERRAIN = { plains: '平原', forest: '森林', hills: '丘陵', mountain: '山地' };
  const RESOURCE = { steel: '钢铁', fuel: '燃料', rubber: '橡胶', rare: '稀有金属', none: '—' };
  const KIND = { inf: '步兵', armor: '装甲', arty: '炮兵' };
  const SAMPLE_MODE_NOTE = {
    terrain: '地形着色 · 粗线为势力边界',
    control: '米白：阿斯特兰 / 朱红：瑟兰 / 炭灰：奥兰',
    supply: '青色线：补给链路 · 菱形：枢纽 · 斜线：缺供'
  };
  const SAMPLE_TICKS = ['+2.4', '+18', '+9', '−4', '+3'];
  const modeOrder = ['terrain', 'control', 'supply'];
  const mediaReduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false;

  let fixture = SAMPLE_WORLD;
  const cloneProvinceMap = list => new Map(list.map(p => [p.id, { ...p }]));
  let byProvince = cloneProvinceMap(fixture.provinces);

  const state = {
    mode: 'menu', // 'menu' | 'sample' | 'preview' | 'playing'
    menuOpen: true,
    dialog: null,
    panel: null,
    mapMode: 'control',
    selectedProvince: null,
    selectedArmy: 'army-1',
    selectedDivision: null,
    selectedCounter: null,
    hoverProvince: null,
    speed: 0,
    lastSpeed: 1,
    plans: Object.fromEntries(SAMPLE_WORLD.armies.map(a => [a.id, { status: a.status || 'preparing', readiness: a.readiness }])),
    prefs: { reduced: mediaReduced, compact: false, contrast: false, eventPause: true },
    setup: {
      size: 'standard',
      factions: 8,
      land: 'continent',
      resource: 'standard',
      difficulty: 'balanced',
      seed: worldgen ? worldgen.randomSeed() : presets.seed.default
    },
    previewWorld: null,
    previewSelectedId: null,
    activeWorld: null,
    sim: null,              // IA.sim.state 运行状态 S（仅生成世界开局）
    lawPreview: null,       // 政治面板内待确认的法案预览 { category, lawId }
    buildProvinceTarget: null, // 建造面板中选中的己方省区目标
    productionTab: 'construction', // 生产面板页签：'construction' | 'military'
    templateEdit: null,     // B5 模板编辑草稿 { templateId|null, name, battalions:{}, supports:{} }
    trainingTemplateId: null,
    trainingCount: 1,
    trainingTargetId: null,
    opsEditArmy: null,
    opsRenameName: '',
    opsNewArmyName: '新编集团军',
    opsTargets: [],
    confirmOpen: false,
    eventOpen: null,
    resultOpen: false,
    previewRestore: null,
    worldOrigin: 'menu',
    worldTriggerEl: null
  };
  let map = null;
  let toastTimer = 0;
  let panelTrigger = null;
  let sheetTrigger = null;
  let confirmAction = null;
  let confirmTrigger = null;
  let tickerRaf = 0;
  let tickerLast = 0;
  let tickerAcc = 0;
  let lastBattleSig = '';
  let lastAutoSaveDay = 0;
  let saveErrorShown = false;

  function isGen() { return !!(fixture && fixture.meta && fixture.meta.source === 'generated'); }
  function isPlayingSim() { return !!(state.sim && state.mode === 'playing'); }
  function playerCountry() { return state.sim && state.sim.countries ? state.sim.countries[0] : null; }
  function initPlans() {
    state.plans = Object.fromEntries((fixture.armies || []).map(a => [a.id, { status: a.status || 'preparing', readiness: typeof a.readiness === 'number' ? a.readiness : 0 }]));
  }
  function adoptFixture(next, opts) {
    opts = opts || {};
    fixture = next;
    byProvince = cloneProvinceMap(fixture.provinces);
    if (!opts.keepPlans) initPlans();
    state.selectedProvince = null;
    state.selectedCounter = null;
    state.hoverProvince = null;
    const firstArmy = (fixture.armies || [])[0];
    state.selectedArmy = firstArmy ? firstArmy.id : null;
  }

  /* ── 基础反馈 ─────────────────────────────────────────────── */
  function toast(text, ms) {
    const el = $('toast');
    el.textContent = text; el.hidden = false;
    requestAnimationFrame(() => el.classList.add('is-visible'));
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => el.classList.remove('is-visible'), ms || 2800);
  }
  function announce(text) { const el = $('liveStatus'); if (el) el.textContent = text; }

  /* ── 预设与摘要 ───────────────────────────────────────────── */
  const byId = (list, id) => list.find(x => x.id === id) || list[0];
  function sizeDef(id) { return byId(presets.sizes, id); }
  function setupSummary() {
    const s = sizeDef(state.setup.size);
    const l = byId(presets.landforms, state.setup.land);
    const r = byId(presets.resources, state.setup.resource);
    const d = byId(presets.difficulties, state.setup.difficulty);
    return `${s.label} · 约 ${s.provinces} 省区 · ${state.setup.factions} 势力${s.multiContinent ? ' · 多大陆重洋' : ''} · ${l.label} · 资源${r.label} · ${d.label}`;
  }
  function setupRaw() {
    return {
      size: state.setup.size,
      factions: state.setup.factions,
      landform: state.setup.land,
      resource: state.setup.resource,
      difficulty: state.setup.difficulty,
      seed: String(state.setup.seed || '').trim() || (worldgen ? worldgen.randomSeed() : presets.seed.default)
    };
  }
  function modeNote(mode) {
    if (!isGen()) return SAMPLE_MODE_NOTE[mode];
    const f0 = fixture.factions[0] || { short: '我方' };
    if (mode === 'terrain') return '地形着色 · 粗线为省区边界 · B10 生成世界';
    if (mode === 'control') return `米白：${f0.short}（我方） · 其余色块：${Math.max(0, fixture.factions.length - 1)} 个 AI 势力 · 斜纹：被占领省区 · 红色标记：交战中`;
    return '青线：己方补给链路 · 菱形：补给源/枢纽 · 橙斜线：短缺 · 红斜线：断供孤立（B8）';
  }

  /* ── B2 小时时钟：实时调度只决定调用频率，tick 本身与速度无关 ── */
  function updateSpeedButtons() {
    document.querySelectorAll('#speedControls button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === state.speed)));
  }
  function stopTicker() {
    if (tickerRaf) cancelAnimationFrame(tickerRaf);
    tickerRaf = 0; tickerAcc = 0;
  }
  function startTicker() {
    stopTicker();
    if (!state.sim || state.mode !== 'playing' || state.sim.speed <= 0) return;
    tickerLast = performance.now();
    tickerRaf = requestAnimationFrame(tickerFrame);
  }
  function tickerFrame(now) {
    tickerRaf = 0;
    if (!state.sim || state.mode !== 'playing') return;
    const speed = state.sim.speed;
    if (speed <= 0) return;
    const dt = Math.min(0.25, Math.max(0, (now - tickerLast) / 1000));
    tickerLast = now;
    tickerAcc += dt * simTick.hoursPerSecond(speed);
    const hours = Math.floor(tickerAcc);
    if (hours > 0) {
      tickerAcc -= hours;
      let events = [];
      try { events = simTick.tick(state.sim, hours); }
      catch (err) { if (root.console) root.console.error(err); return; }
      onSimEvents(events);
    }
    if (state.sim && state.mode === 'playing' && state.sim.speed > 0) tickerRaf = requestAnimationFrame(tickerFrame);
  }
  function onSimEvents(events) {
    if (!state.sim) return;
    syncHud();
    const S = state.sim;
    const pid = S.playerId;
    const list = Array.isArray(events) ? events : [];
    const battleSig = Array.isArray(S.battles) && S.battles.length
      ? S.battles.map(b => `${b.id}:${b.hours || 0}:${b.attackerCasualties || 0}:${b.defenderCasualties || 0}`).join('|') : '';
    const battleChanged = battleSig !== lastBattleSig;
    lastBattleSig = battleSig;
    const daySettled = list.some(e => e.type === 'country.daily' && e.countryId === pid);
    const researchDone = list.filter(e => e.type === 'research.completed' && e.countryId === pid);
    const buildDone = list.filter(e => e.type === 'construction.completed' && e.countryId === pid);
    const prodDaily = list.filter(e => e.type === 'production.daily' && e.countryId === pid);
    const trainingDone = list.filter(e => e.type === 'training.completed' && e.countryId === pid);
    const reinforced = list.filter(e => e.type === 'division.reinforced' && e.countryId === pid);
    const opsEvents = list.filter(e => typeof e.type === 'string' && (e.type.startsWith('division.') || e.type.startsWith('army.') || e.type.startsWith('plan.')));
    const combatEvents = list.filter(e => typeof e.type === 'string' && (e.type.startsWith('battle.') || e.type.startsWith('province.') || e.type === 'country.capitulated' || e.type === 'diplomacy.war_declared'));
    const supplyEvents = list.filter(e => typeof e.type === 'string' && (e.type.startsWith('supply.') || e.type === 'division.attrition'));
    const eventEvents = list.filter(e => typeof e.type === 'string' && (e.type.startsWith('event.') || e.type === 'game.finished'));
    if ((daySettled || researchDone.length || buildDone.length || prodDaily.length || trainingDone.length) && !state.dialog && !state.confirmOpen) {
      if (['politics', 'research', 'production', 'recruitment'].includes(state.panel)) refreshOpenDrawerBody(true);
    }
    if (supplyEvents.length && state.panel === 'logistics' && !state.dialog && !state.confirmOpen) refreshOpenDrawerBody(true);
    if (eventEvents.length && !state.dialog && !state.confirmOpen && ['politics', 'ops', 'diplomacy', 'logistics', 'save'].includes(state.panel)) refreshOpenDrawerBody(true);
    if (isGen()) {
      if (opsEvents.length || combatEvents.length || supplyEvents.length || battleChanged || daySettled || trainingDone.length) {
        renderArmies();
        renderDivisions();
        renderBattles();
      }
      if (state.selectedProvince) updateProvinceCard();
    }
    if (isGen() && state.sim && state.mode === 'playing') {
      updateCommandBar();
      if ((opsEvents.length || combatEvents.length || supplyEvents.length || battleChanged) && state.panel === 'ops' && !state.dialog && !state.confirmOpen) refreshOpenDrawerBody(true);
    }
    const countryName = id => { const c = S.countries.find(x => x.id === id); return c ? c.name : id; };
    const provinceName = id => { const p = S.provinces.find(x => x.id === id); return p ? p.name : id; };
    const involved = e => e.countryId === pid || e.attackerCountryId === pid || e.defenderCountryId === pid || e.toCountryId === pid || e.fromCountryId === pid || e.byCountryId === pid;
    const combatMsgs = [];
    for (const e of combatEvents) {
      if (e.type === 'battle.started' && involved(e)) {
        combatMsgs.push(`战斗爆发：${e.provinceName}（${countryName(e.attackerCountryId)} vs ${countryName(e.defenderCountryId)}，${TERRAIN[e.terrain] || e.terrain} · 宽度 ${e.width}，${(e.attackerDivisions || []).length} vs ${(e.defenderDivisions || []).length} 师）`);
      } else if (e.type === 'battle.ended' && involved(e)) {
        const outcomeText = e.outcome === 'attacker_won' ? '进攻方获胜' : e.outcome === 'defender_holds' ? '防守方守住' : '僵持';
        combatMsgs.push(`战斗结束：${e.provinceName} — ${outcomeText}（${e.hours} 小时；${countryName(e.attackerCountryId)} 伤亡 ${e.attackerCasualties} · ${countryName(e.defenderCountryId)} 伤亡 ${e.defenderCasualties}）`);
      } else if (e.type === 'province.captured' && involved(e)) {
        combatMsgs.push(`占领：${e.provinceName}（${e.fromCountryName || countryName(e.fromCountryId)} → ${e.toCountryName || countryName(e.toCountryId)}${e.cause === 'undefended' ? '，无防守' : ''}，胜利点 ${e.vp}）`);
      } else if (e.type === 'country.capitulated') {
        const reasonText = e.reason === 'no_forces' ? '已无可战之师且人力耗尽' : '首都失守且失去胜利点达到 70%';
        combatMsgs.push(`投降：${e.countryName} 向 ${e.byCountryName || '征服者'} 投降（${reasonText}）`);
      } else if (e.type === 'diplomacy.war_declared' && involved(e)) {
        if (e.countryId === pid) combatMsgs.push(`已向「${e.targetCountryName || countryName(e.targetCountryId)}」宣战`);
        else if (e.targetCountryId === pid) combatMsgs.push(`「${e.countryName || countryName(e.countryId)}」向我国宣战`);
      } else if (e.type === 'division.eliminated' && involved(e)) {
        combatMsgs.push(`部队被歼灭：${countryName(e.countryId)}「${e.divisionName || e.divisionId}」`);
      } else if (e.type === 'division.retreated' && e.countryId === pid) {
        combatMsgs.push(`撤退：「${e.divisionName || e.divisionId}」自${provinceName(e.fromProvinceId)}撤至${provinceName(e.toProvinceId)}`);
      } else if (e.type === 'division.attack_stopped' && e.countryId === pid) {
        combatMsgs.push(`进攻停止：「${e.divisionName || e.divisionId}」组织度耗尽，停止进攻${provinceName(e.targetProvinceId)}`);
      }
    }
    const parts = [];
    if (researchDone.length) parts.push('研究完成：' + researchDone.map(e => e.name).join('、'));
    if (buildDone.length) parts.push('建造完成：' + buildDone.map(e => e.label).join('、'));
    const active = prodDaily.length ? (prodDaily[prodDaily.length - 1].lines || []) : [];
    if (active.length) {
      const made = active.filter(l => l.actualOutput > 0).map(l => `${l.label} +${l.actualOutput}`);
      const halted = active.filter(l => l.halted || (l.actualOutput < l.desiredOutput)).map(l => `${l.label}${l.halted ? '停摆' : '缺料'}`);
      const segs = [];
      if (made.length) segs.push(made.join('、'));
      if (halted.length) segs.push('受限：' + halted.join('、'));
      parts.push('军工日结：' + segs.join(' · '));
    }
    if (trainingDone.length) parts.push('训练完成：' + trainingDone.map(e => `${e.templateName} ×${e.count} 已部署至${e.targetProvinceName}`).join('、'));
    const supplyMsgs = [];
    let attritCount = 0, attritLoss = 0;
    for (const e of supplyEvents) {
      if (e.countryId !== pid) continue;
      if (e.type === 'supply.cutoff') supplyMsgs.push(`补给中断：${e.provinceName}`);
      else if (e.type === 'supply.shortage') supplyMsgs.push(`补给短缺：${e.provinceName}（${Math.round((e.ratio || 0) * 100)}%）`);
      else if (e.type === 'supply.restored') supplyMsgs.push(`补给恢复：${e.provinceName}`);
      else if (e.type === 'division.attrition') { attritCount++; attritLoss += Number(e.manpowerLoss) || 0; }
    }
    if (attritLoss > 0) supplyMsgs.push(`补给损耗：${attritCount} 个师损失 ${attritLoss} 人力`);
    if (supplyMsgs.length) parts.push(supplyMsgs.slice(0, 4).join(' · ') + (supplyMsgs.length > 4 ? ` 等 ${supplyMsgs.length} 项` : ''));
    const eventMsgs = [];
    for (const e of eventEvents) {
      if (e.type === 'event.resolved' && e.countryId === pid && !e.auto) eventMsgs.push(`事件「${e.title}」：选择「${e.label}」`);
    }
    if (eventMsgs.length) parts.push(eventMsgs.join(' · '));
    if (combatMsgs.length) parts.push(combatMsgs.join(' · '));
    if (parts.length) {
      const msg = parts.join(' · ');
      toast(msg, 5200);
      announce(msg + '。');
    } else if (reinforced.length && state.panel === 'recruitment') {
      // 补员/组织度恢复仅在征兵面板打开时以状态栏提示，避免每日刷屏
      announce(`现役师补员：${reinforced.length} 个师更新了人力、装备或组织度。`);
    }
    if (S.status === 'finished') {
      if (S.speed > 0) { stopTicker(); state.speed = 0; updateSpeedButtons(); }
      if (saveApi && state.activeWorld && isGen()) {
        const saved = autoSaveNow('finished');
        if (saved && saved.ok) lastAutoSaveDay = politics.dayNumber(S.clock);
      }
      if ($('eventDialog') && $('eventDialog').open) closeEventDialog();
      if (S.result && !state.resultOpen) showResultDialog(S.result);
      return;
    }
    if (isGen() && state.mode === 'playing' && state.activeWorld && saveApi && state.sim && state.sim.countries[0] && daySettled) {
      const day = politics.dayNumber(S.clock);
      const interval = Math.max(1, (rules.save && rules.save.autoSaveIntervalDays) || 3);
      if (day >= lastAutoSaveDay + interval) {
        const saved = autoSaveNow('auto');
        if (saved && saved.ok) lastAutoSaveDay = day;
      }
    }
    if (eventEvents.some(e => e.type === 'event.triggered' && e.countryId === pid && !e.auto)) showNextEventDialog();
  }
  /* ── B9 事件弹窗与结算界面 ─────────────────────────────────── */
  function closeEventDialog() {
    const d = $('eventDialog');
    if (d && d.open) d.close();
    state.eventOpen = null;
  }
  function showNextEventDialog() {
    const d = $('eventDialog');
    const S = state.sim;
    if (!d || !S || !isPlayingSim() || !eventsApi || S.status !== 'playing') { closeEventDialog(); return; }
    const pending = eventsApi.pendingFor(S, S.playerId);
    if (!pending.length) { closeEventDialog(); return; }
    const ev = pending[0];
    if (state.prefs.eventPause !== false && S.speed > 0 && commands) {
      const r = commands.dispatch(S, { type: 'time.setSpeed', speed: 0 });
      if (r.ok) { state.speed = 0; stopTicker(); updateSpeedButtons(); }
    }
    state.eventOpen = ev.eventId;
    const kicker = $('eventKicker'), title = $('eventTitle'), body = $('eventBody');
    if (kicker) kicker.textContent = ev.kicker || 'EVENT';
    if (title) title.textContent = ev.title;
    if (body) {
      body.innerHTML = `<p class="event-meta">${esc(ev.countryName)} · 第 ${ev.day} 日 · 事件链：${esc(ev.chain || '—')}</p>
        <p class="event-prose">${esc(ev.text)}</p>
        <div class="event-options" role="group" aria-label="事件选项">
          ${ev.options.map(o => `<button type="button" class="opt-card event-option" data-event-choice="${esc(o.id)}" data-event-id="${esc(ev.eventId)}"><b>${esc(o.label)}</b><span>${esc(o.desc)}</span></button>`).join('')}
        </div>
`;
      const evFoot = $('eventFoot');
      if (evFoot) evFoot.innerHTML = `<span class="p-lock">选择一项后将立即生效并记入历史；同一事件不会重复触发。${state.prefs.eventPause === false ? '当前设置：事件弹出不自动暂停。' : '当前设置：事件弹出自动暂停。'}</span>`;
    }
    if (!d.open) d.showModal();
    const first = body && body.querySelector('[data-event-choice]');
    if (first) first.focus({ preventScroll: true });
    announce(`事件「${ev.title}」待决：${ev.text}`);
  }
  function chooseEventOption(eventId, optionId) {
    const S = state.sim;
    if (!S || !isPlayingSim() || !commands) return;
    const res = commands.dispatch(S, { type: 'event.choose', countryId: S.playerId, eventId: eventId, optionId: optionId });
    if (!res.ok) {
      const reason = (res.params && res.params.reason) || res.code;
      toast(`无法选择：${reason}`, 3200); announce(`无法选择：${reason}。`);
      return;
    }
    const ev = res.events[0];
    syncHud(); renderArmies(); renderDivisions(); renderBattles(); updateCommandBar(); updateMapOverlay();
    if (state.selectedProvince) updateProvinceCard();
    if (state.panel && !state.dialog) refreshOpenDrawerBody(true);
    const msg = `事件「${ev.title}」：选择「${ev.label}」，效果已生效${ev.flags && ev.flags.length ? `（标记：${ev.flags.join('、')}）` : ''}。`;
    toast(msg, 4200); announce(msg);
    showNextEventDialog();
  }
  function closeResultDialog() {
    const d = $('resultDialog');
    if (d && d.open) d.close();
    state.resultOpen = false;
  }
  function showResultDialog(result) {
    const d = $('resultDialog');
    if (!d || !result) return;
    stopTicker();
    state.speed = 0; updateSpeedButtons();
    const outcomeLabel = result.outcome === 'victory' ? '胜利' : result.outcome === 'defeat' ? '败北' : '平局';
    const routeLabel = { conquest: '征服（其余势力全部投降）', capitulated: '本国投降', vp_hegemony: '胜利点霸权', deadline_score: '战争期限到期计分' }[result.route] || result.route;
    const cfg = result.worldConfig || {};
    const lbl = (list, id) => { const x = (list || []).find(v => v.id === id); return x ? x.label : (id || '—'); };
    const cfgText = `${lbl(presets.sizes, cfg.size)} · ${cfg.factions || '—'} 势力 · ${lbl(presets.landforms, cfg.landform)} · 资源${lbl(presets.resources, cfg.resource)} · 难度${lbl(presets.difficulties, cfg.difficulty)} · 种子 ${cfg.seed || '—'}`;
    const dateText = politics ? `${politics.dateLabel(result.clock)} ${politics.timeLabel(result.clock)}` : `第 ${result.day} 日`;
    const rows = (result.scores || []).map(r => `<div class="p-row"><div><b>${esc(r.countryName)} ${r.countryId === result.playerId ? '<span class="p-tag is-cyan">本国</span>' : ''}${r.capitulated ? ' <span class="p-tag">已投降</span>' : ''}</b><small>胜利点 ${r.vp}（${Math.round((r.vpShare || 0) * 100)}%） · 人力 ${r.manpower}（${Math.round((r.manpowerShare || 0) * 100)}%） · 工业 ${r.industry}（${Math.round((r.industryShare || 0) * 100)}%）</small></div><span class="p-val">${((r.score || 0) * 100).toFixed(1)}</span></div>`).join('');
    const st = result.stats || {};
    const kicker = $('resultKicker'), title = $('resultTitle'), body = $('resultBody'), foot = $('resultFoot');
    if (kicker) kicker.textContent = 'AFTER ACTION REPORT · B9';
    if (title) title.textContent = `${outcomeLabel} · ${routeLabel}`;
    if (body) {
      body.innerHTML = `<p class="p-callout result-banner" data-result-outcome="${esc(result.outcome)}" data-result-route="${esc(result.route)}"><b>${esc(outcomeLabel)}</b> ${esc(result.reason || '')}</p>
        <div class="p-grid-2">
          <div class="p-stat"><span>胜者</span><b>${esc(result.winnerName || (result.outcome === 'draw' ? '平局' : '—'))}</b><small>我方：${esc(result.playerName || result.playerId)}</small></div>
          <div class="p-stat"><span>日期</span><b>第 ${result.day} 日</b><small>${esc(dateText)}</small></div>
        </div>
        <div class="p-note result-config">世界设置：${esc(cfgText)}</div>
        <div class="p-section"><h3 class="p-section-title">计分板 <small>胜利点 ${Math.round((result.scoreWeights && result.scoreWeights.vp || 0) * 100)}% · 人力 ${Math.round((result.scoreWeights && result.scoreWeights.manpower || 0) * 100)}% · 工业 ${Math.round((result.scoreWeights && result.scoreWeights.industry || 0) * 100)}%（得分 ×100）</small></h3>${rows || '<p class="p-lead" style="margin:0">无计分记录。</p>'}</div>
        <div class="p-section"><h3 class="p-section-title">关键统计 <small>本局累计</small></h3>
          <p class="p-lead" style="margin:0">战斗 ${st.battlesStarted || 0} 场（胜 ${st.battlesWon || 0}） · 占领 ${st.provincesCaptured || 0} 省 · 歼灭 ${st.divisionsEliminated || 0} 师 · 投降 ${st.countriesCapitulated || 0} 国 · 完成科技 ${st.techsCompleted || 0} 项 · 建造 ${st.buildingsCompleted || 0} 项 · 训练 ${st.divisionsTrained || 0} 师</p>
        </div>`;
    }
    if (foot) {
      foot.innerHTML = `<button class="p-btn p-btn-ghost" type="button" data-result-menu>返回主菜单</button><button class="p-btn" type="button" data-result-save>打开存档</button><button class="p-btn p-btn-red" type="button" data-result-continue>继续查看地图</button>`;
    }
    if (!d.open) d.showModal();
    state.resultOpen = true;
    const cont = foot && foot.querySelector('[data-result-continue]');
    if (cont) cont.focus({ preventScroll: true });
    announce(`对局结束：${outcomeLabel}（${routeLabel}）。`);
  }

  function detachSim() {
    stopTicker();
    if ($('confirmDialog').open) closeConfirm();
    if ($('eventDialog') && $('eventDialog').open) closeEventDialog();
    if ($('resultDialog') && $('resultDialog').open) closeResultDialog();
    state.sim = null;
    state.eventOpen = null;
    state.resultOpen = false;
    lastBattleSig = '';
    lastAutoSaveDay = 0;
    saveErrorShown = false;
    state.lawPreview = null;
    state.buildProvinceTarget = null;
    state.productionTab = 'construction';
    state.templateEdit = null;
    state.trainingTemplateId = null;
    state.trainingCount = 1;
    state.trainingTargetId = null;
    state.opsEditArmy = null;
    state.opsRenameName = '';
    state.opsNewArmyName = '新编集团军';
    state.opsTargets = [];
    state.selectedDivision = null;
    state.speed = 0;
    state.lastSpeed = 1;
    updateSpeedButtons();
  }

  /* ── 菜单 / 界面切换 ──────────────────────────────────────── */
  function visibleStartItems() {
    return [...$('startMenu').querySelectorAll('.start-item')].filter(b => !b.hidden);
  }
  function primaryGlyph(country, division) {
    const tpl = recruitment.findTemplate(country, division.templateId, division.templateVersion);
    if (!tpl) return 'inf';
    let armor = 0, arty = 0, inf = 0;
    for (const id of tpl.battalions) {
      const u = recruitment.battalionDef(id);
      if (!u) continue;
      if (u.glyph === 'armor') armor++;
      else if (u.glyph === 'arty') arty++;
      else inf++;
    }
    if (armor > 0 && armor >= inf && armor >= arty) return 'armor';
    if (arty > inf) return 'arty';
    return 'inf';
  }
  function syncMapCounters() {
    if (!isGen() || !state.sim || !Array.isArray(state.sim.provinces) || !recruitment) return;
    const S = state.sim;
    const armies = fixture.armies || [];
    const defaultArmy = armies[0] ? armies[0].id : null;
    const countryIndex = new Map(S.countries.map((c, i) => [c.id, i]));
    for (const p of S.provinces) {
      const fp = byProvince.get(p.id);
      if (!fp) continue;
      const ci = countryIndex.get(p.controller), oi = countryIndex.get(p.owner);
      if (ci != null) fp.controller = ci;
      if (oi != null) fp.owner = oi;
      fp.vp = p.vp; fp.fort = p.fort;
    }
    const counters = [];
    for (const p of S.provinces) {
      S.countries.forEach((c, ci) => {
        if (!Array.isArray(c.divisions)) return;
        const divs = c.divisions.filter(d => d.provinceId === p.id);
        if (!divs.length) return;
        const groups = new Map();
        for (const d of divs) {
          const kind = primaryGlyph(c, d);
          if (!groups.has(kind)) groups.set(kind, []);
          groups.get(kind).push(d);
        }
        for (const [kind, list] of groups) {
          let orgSum = 0, orgCount = 0, armyId = null;
          for (const d of list) {
            const st = recruitment.divisionStatus(c, d);
            const maxOrg = st && st.maxOrg ? st.maxOrg : 100;
            orgSum += Math.max(0, Math.min(1, (Number(d.org) || 0) / maxOrg));
            orgCount++;
            if (!armyId && d.armyId) armyId = d.armyId;
          }
          const avgOrg = orgCount ? Math.max(0.05, Math.min(1, orgSum / orgCount)) : 0.5;
          counters.push({
            id: `sc-${p.id}-${c.id}-${kind}`, army: ci === 0 ? (armyId || defaultArmy || 'army-1') : '',
            faction: ci, kind, count: list.length, province: p.id, org: Math.round(avgOrg * 100) / 100
          });
        }
      });
    }
    fixture.counters = counters;
    if (map && state.prefs.reduced) { try { map.draw(); } catch (_) {} }
  }
  function updateOutlinerMeta() {
    const smalls = document.querySelectorAll('#outliner .out-title small');
    const armies = fixture.armies || [];
    const gen = isGen() && state.sim && state.sim.countries[0];
    if (smalls[0]) {
      if (gen) {
        const me = state.sim.countries[0];
        const unassigned = me.divisions.filter(d => !d.armyId).length;
        smalls[0].textContent = `${me.armies.length} 支 · ${me.divisions.length} 个师${unassigned ? `（待编 ${unassigned}）` : ''}`;
      } else {
        smalls[0].textContent = `${armies.length} 支 · ${armies.reduce((sum, a) => sum + (a.divisions || 0), 0)} 个师`;
      }
    }
    if (smalls[1]) {
      if (gen) smalls[1].textContent = `${state.sim.countries[0].divisions.length} 个师`;
      else smalls[1].textContent = '样例';
    }
    const alerts = fixture.panels && fixture.panels.alerts ? fixture.panels.alerts : [];
    if (smalls[2]) smalls[2].textContent = `${alerts.length} 条`;
    const battleCount = $('battleCount');
    if (battleCount) {
      const battles = isGen() && state.sim && Array.isArray(state.sim.battles) ? state.sim.battles : [];
      battleCount.textContent = `${battles.length} 场`;
    }
    const note = document.querySelector('#outliner .out-note');
    if (note) {
      if (isGen()) {
        const k = fixture.meta.continentCount > 1 ? ` · ${fixture.meta.continentCount} 大陆` : '';
        const tail = isPlayingSim() ? '时钟/政治/科研/建造/军工/征兵/作战计划/陆战/补给/事件/AI/胜负运行中' : 'B10 生成世界（待开局）';
        note.textContent = `B10 生成世界 · ${fixture.meta.provinceCount} 省区 · ${fixture.factions.length} 势力${k} · ${tail}`;
      } else note.textContent = '样例夹具 · 16 省区 · 操作见「?」';
    }
  }
  function updateMapOverlay() {
    if (!map || typeof map.setOverlay !== 'function') return;
    if (!isGen() || !state.sim || state.mode !== 'playing' || !operations) { map.setOverlay(null); return; }
    const S = state.sim;
    const me = playerCountry();
    const countryIndex = new Map(S.countries.map((c, i) => [c.id, i]));
    const controlFills = [];
    for (const p of S.provinces) {
      if (p.controller === p.owner) continue;
      const idx = countryIndex.get(p.controller);
      const f = idx != null ? fixture.factions[idx] : null;
      controlFills.push({ id: p.id, color: (f && f.color) || '#a93125', controllerIndex: idx == null ? -1 : idx, player: p.controller === S.playerId });
    }
    const overlay = {
      controlFills,
      battleProvinceIds: Array.isArray(S.battles) ? S.battles.map(b => b.provinceId) : [],
      supplyShortageIds: [], supplyIsolatedIds: [], supplySourceIds: [], supplyLinks: [],
      frontProvinceIds: [], targetProvinceIds: [],
      pathProvinceIds: [], divisionProvinceId: null, attackTargetId: null
    };
    if (supply && S.supply && S.supply.provinces) {
      const seen = new Set();
      for (const p of S.provinces) {
        const e = S.supply.provinces[p.id];
        if (!e || e.countryId !== S.playerId) continue;
        if (e.status === 'shortage') overlay.supplyShortageIds.push(p.id);
        else if (e.status === 'isolated') overlay.supplyIsolatedIds.push(p.id);
        if (e.connected && e.parent) {
          const key = e.parent + '>' + p.id;
          if (!seen.has(key)) { seen.add(key); overlay.supplyLinks.push({ from: e.parent, to: p.id }); }
        }
      }
      const psum = supply.countrySupply(S, S.playerId);
      if (psum) overlay.supplySourceIds = (psum.sources || []).slice();
    }
    if (!me || !Array.isArray(me.armies)) { map.setOverlay(overlay); return; }
    const army = me.armies.find(a => a.id === state.selectedArmy) || null;
    if (army) {
      overlay.frontProvinceIds = army.front ? army.front.provinceIds.slice() : [];
      overlay.targetProvinceIds = army.plan ? army.plan.targetProvinceIds.slice() : [];
    }
    const div = state.selectedDivision ? me.divisions.find(d => d.id === state.selectedDivision) : null;
    if (div) {
      overlay.divisionProvinceId = div.provinceId;
      if (div.order && div.order.type === 'move') overlay.pathProvinceIds = [div.provinceId, ...div.order.path];
      else if (div.order && div.order.type === 'attack') overlay.attackTargetId = div.order.targetProvinceId;
    }
    map.setOverlay(overlay);
  }
  function syncHud() {
    const gen = isGen();
    const sc = gen && state.sim ? state.sim.countries[0] : null;
    const me = sc || fixture.factions[0]; if (!me) return;
    if (gen && sc) syncMapCounters();
    if (gen && sc && operations) updateMapOverlay();
    const res = me.resources || {};
    $('hudNation').textContent = me.name;
    $('hudPP').textContent = String(me.pp);
    $('hudStability').textContent = `${sc ? me.stability : me.support.stability}%`;
    $('hudWar').textContent = `${sc ? me.warSupport : me.support.warSupport}%`;
    $('hudSteel').textContent = String(res.steel);
    $('hudFuel').textContent = String(res.fuel);
    $('hudRubber').textContent = String(res.rubber);
    $('hudRare').textContent = String(res.rare);
    const smalls = document.querySelectorAll('#topbar .tb-res .res small');
    const resStatus = sc && resources ? resources.status(state.sim, sc.id) : null;
    const prodFc = sc && production ? production.forecast(state.sim, sc.id) : null;
    if (sc && politics && resStatus) {
      const r = politics.rates(sc);
      const prodCons = prodFc ? prodFc.consumption : {};
      smalls.forEach((el, i) => {
        if (i === 0) el.textContent = `+${r.ppDaily.toFixed(1)}`;
        else {
          const key = rules.resources.ids[i - 1];
          const net = resStatus.income[key] - (prodCons[key] || 0);
          el.textContent = `${net >= 0 ? '+' : '−'}${Math.abs(net)}`;
        }
      });
      const ppRew = $('hudPP').closest('.res');
      if (ppRew) ppRew.title = `政治点数 PP · 每日 +${r.ppDaily.toFixed(2)}（按稳定度 ${sc.stability}、${sc.ideology} 与现行法案/科技计算）`;
      const stRew = $('hudStability').closest('.res');
      if (stRew) stRew.title = `稳定度 ${sc.stability}% · 每日 ${r.stabilityDaily >= 0 ? '+' : ''}${r.stabilityDaily.toFixed(2)}（B2 政治与法案）`;
      const warRew = $('hudWar').closest('.res');
      if (warRew) warRew.title = `战争支持度 ${sc.warSupport}% · 每日 ${r.warSupportDaily >= 0 ? '+' : ''}${r.warSupportDaily.toFixed(2)}（B2 政治与法案）`;
      const hudIds = { steel: 'hudSteel', fuel: 'hudFuel', rubber: 'hudRubber', rare: 'hudRare' };
      for (const id of rules.resources.ids) {
        const b = $(hudIds[id]); if (!b) continue;
        const rew = b.closest('.res'); if (!rew) continue;
        const low = resStatus.lowStock[id];
        const use = (prodCons[id] || 0);
        const net = resStatus.income[id] - use;
        const prodShort = prodFc && prodFc.shortageResources.includes(id);
        rew.classList.toggle('is-short', low || !!prodShort);
        rew.title = `${rules.resources.labels[id]} 库存 ${resStatus.stock[id]} / 上限 ${resStatus.cap} · 每日产出 +${resStatus.income[id]}${use > 0 ? ` − 军工消耗 ${use} = 净 ${net >= 0 ? '+' : '−'}${Math.abs(net)}` : '（当前无军工消耗）'}（${resStatus.richnessLabel}产物 ×${resStatus.multiplier}；警戒线 ${resStatus.thresholds[id]}${low ? ' · 库存短缺预警' : ''}${prodShort ? ' · 军工资源缺口' : ''}）`;
      }
    } else {
      const rubberRes = $('hudRubberRes');
      if (rubberRes) {
        if (gen) { rubberRes.classList.toggle('is-short', res.rubber < 90); rubberRes.title = '橡胶库存初始值（B5 军工/征兵消耗、B6 作战计划、B7 战斗装备损失已接入；B8 补给不额外消耗资源库存）'; }
        else { rubberRes.classList.add('is-short'); rubberRes.title = '橡胶库存：低于 12 日需求'; }
      }
      smalls.forEach((el, i) => { el.textContent = gen ? '初始' : (SAMPLE_TICKS[i] || ''); });
    }
    const eyebrow = document.querySelector('.tb-clock .eyebrow');
    const clock = $('clockText');
    if (sc && politics) {
      if (eyebrow) eyebrow.textContent = politics.dateLabel(state.sim.clock);
      if (clock) clock.textContent = politics.timeLabel(state.sim.clock);
    } else if (gen) {
      if (eyebrow) eyebrow.textContent = '第 1 日 · B10 待开局';
      if (clock) clock.textContent = '06:00';
    } else {
      if (eyebrow) eyebrow.textContent = '第 47 日 · 原型时局';
      if (clock) clock.textContent = '06:00';
    }
    updateOutlinerMeta();
  }
  function hidePreviewLayer() {
    const pv = $('worldPreview'); if (pv) pv.hidden = true;
    document.body.classList.remove('is-previewing');
  }
  function enterMap(opts) {
    opts = opts || {};
    if ($('sheetDialog').open) closeDialog();
    state.dialog = null; sheetTrigger = null;
    hidePreviewLayer();
    detachSim();
    state.previewWorld = null; state.previewSelectedId = null; state.previewRestore = null; state.worldOrigin = null;
    state.menuOpen = false;
    state.mode = opts.mode === 'playing' ? 'playing' : 'sample';
    $('startMenu').hidden = true;
    document.body.classList.remove('is-menu-open');
    const app = $('app');
    app.inert = false; app.removeAttribute('inert');
    $('map').tabIndex = 0;
    adoptFixture(SAMPLE_WORLD);
    state.mapMode = 'control';
    clearHover();
    map.setWorld(fixture);
    map.setMode('control');
    setMapMode('control', { silent: true });
    syncHud(); renderArmies(); renderAlerts(); updateCommandBar(); updateProvinceCard();
    map.setState({ hover: null, selected: null, selectedArmy: state.selectedArmy, selectedCounter: null });
    if (!opts.silent) {
      $('map').focus({ preventScroll: true });
      announce('已进入阶段 A 样例战区原型。样例夹具，非正式对局。');
    }
  }
  function openMenu(opts) {
    opts = opts || {};
    if ($('sheetDialog').open) closeDialog();
    state.dialog = null; sheetTrigger = null;
    if (state.panel) closePanel({ silent: true });
    hidePreviewLayer();
    detachSim();
    state.previewWorld = null; state.previewSelectedId = null; state.previewRestore = null; state.worldOrigin = null;
    state.activeWorld = null;
    state.mode = 'menu'; state.menuOpen = true;
    adoptFixture(SAMPLE_WORLD);
    state.mapMode = 'control';
    clearHover();
    if (map) { map.setWorld(fixture); map.setMode('control'); }
    setMapMode('control', { silent: true });
    syncHud(); renderArmies(); renderAlerts(); updateCommandBar(); clearProvince();
    $('startMenu').hidden = false;
    document.body.classList.add('is-menu-open');
    const app = $('app');
    app.inert = true; app.setAttribute('inert', '');
    $('map').tabIndex = -1;
    if (map) map.setState({ selected: null, selectedArmy: null, selectedCounter: null, hover: null });
    if (!opts.silent) {
      const first = visibleStartItems()[0];
      if (first) first.focus({ preventScroll: true });
    }
    announce('已打开主菜单。');
    refreshContinueButton();
  }

  /* ── 时间速度：生成世界走真实 B10 时钟；样例战区仅 UI 演示 ─── */
  function setSpeed(n, opts) {
    if (![0, 1, 2, 3, 4, 5].includes(n)) return;
    if (isPlayingSim() && state.sim.status === 'finished') {
      if (!opts || !opts.silent) toast('对局已结束，时钟已停止；可继续查看地图、打开存档或返回主菜单。', 2800);
      return;
    }
    if (isPlayingSim() && commands) {
      const res = commands.dispatch(state.sim, { type: 'time.setSpeed', speed: n });
      if (!res.ok) return;
      state.speed = n;
      if (n > 0) { state.lastSpeed = n; startTicker(); } else { stopTicker(); }
      updateSpeedButtons();
      const rate = simTick.hoursPerSecond(n);
      const label = n === 0 ? '暂停' : `${n} 档（${rate} 小时/秒）`;
      announce(`模拟时间速度：${label}。`);
      if (!opts || !opts.silent) toast(`时间速度：${label}${n === 0 ? ' · 已暂停' : ''}`, 2200);
      return;
    }
    state.speed = n;
    if (n > 0) state.lastSpeed = n;
    updateSpeedButtons();
    const label = n === 0 ? '暂停' : `${n} 档`;
    announce(`样例战区时间速度：${label}。样例夹具不推进时钟；生成世界由 B10 时钟推进。`);
    if (!opts || !opts.silent) toast(`时间速度：${label} · 样例战区不推进时钟`, 2200);
  }
  function togglePause() {
    const cur = isPlayingSim() ? state.sim.speed : state.speed;
    if (cur > 0) { state.lastSpeed = cur; setSpeed(0); }
    else setSpeed(state.lastSpeed || 1);
  }

  /* ── 地图模式 ─────────────────────────────────────────────── */
  function setMapMode(mode, opts) {
    if (!modeOrder.includes(mode)) return;
    state.mapMode = mode;
    if (map) map.setMode(mode);
    document.querySelectorAll('.mode-btn').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mapMode === mode)));
    const legend = $('modeLegend'); if (legend) legend.textContent = modeNote(mode);
    announce(`地图模式：${{ terrain: '地形', control: '控制', supply: '补给' }[mode]}。${modeNote(mode)}`);
  }
  function cycleMapMode() { setMapMode(modeOrder[(modeOrder.indexOf(state.mapMode) + 1) % modeOrder.length]); }

  /* ── 省区选择与悬停 ───────────────────────────────────────── */
  function counterAt(pid) { return (fixture.counters || []).find(c => c.province === pid) || null; }
  function clearHover() {
    state.hoverProvince = null;
    if (map) map.setState({ hover: null });
    const tip = $('tooltip'); if (tip) tip.hidden = true;
  }
  function updateTooltip(pid, x, y) {
    const tip = $('tooltip');
    if (!pid) { tip.hidden = true; return; }
    const p = byProvince.get(pid), f = fixture.factions[p.controller], c = counterAt(pid);
    const tail = state.mode === 'preview' ? 'B10 预览 · 点击右侧势力卡片选择执掌势力' : isGen() ? '点击选中省区 · 右键己方省区移动 / 敌对省区进攻（需先宣战）' : '点击选中 · 右键查看原型反馈';
    const occupied = p.owner !== p.controller ? ' · 被占领' : '';
    const supEntry = isGen() && state.sim && supply ? supply.entryFor(state.sim, pid) : null;
    const supText = supEntry ? ` · 补给${supply.statusLabel(supEntry.status)}${supEntry.status === 'supplied' ? '' : ` ${Math.round(supEntry.ratio * 100)}%`}` : '';
    tip.innerHTML = `<b>${esc(p.name)}</b><span>${esc(TERRAIN[p.terrain])} · ${esc(f ? f.short : '无主')}控制${occupied} · 胜利点 ${p.vp}${supText}</span>` +
      (c ? `<small>${esc(f ? f.short : '')} ${KIND[c.kind]} × ${c.count}</small>` : '') +
      `<small>${tail}</small>`;
    tip.hidden = false;
    const left = Math.min(window.innerWidth - 246, x + 14), top = Math.min(window.innerHeight - 90, y + 14);
    tip.style.left = Math.max(8, left) + 'px'; tip.style.top = Math.max(8, top) + 'px';
  }
  function updateProvinceCard() {
    const card = $('provinceCard');
    if (!state.selectedProvince) { card.hidden = true; return; }
    const p = byProvince.get(state.selectedProvince);
    const f = fixture.factions[p.controller];
    const ownerF = fixture.factions[p.owner];
    const occupied = p.owner !== p.controller;
    const c = counterAt(p.id);
    const activeBattle = isGen() && state.sim && Array.isArray(state.sim.battles)
      ? state.sim.battles.find(b => b.provinceId === p.id) : null;
    $('pcName').textContent = p.name;
    $('pcSub').textContent = `${f.name} 控制${occupied && ownerF ? `（占领自${ownerF.name}）` : ''} · ${p.capital ? '首都' : '省区'} · ${p.resource !== 'none' ? RESOURCE[p.resource] + '产地' : '无资源标记'}`;
    $('pcTerrain').textContent = TERRAIN[p.terrain];
    $('pcOwner').textContent = `${f.short}${occupied ? ' · 占领' : ''}`;
    $('pcVp').textContent = `${p.vp} / 5`;
    const supEntry = isGen() && state.sim && supply ? supply.entryFor(state.sim, p.id) : null;
    if (supEntry) {
      const ratioPct = Math.round(supEntry.ratio * 100);
      $('pcSupply').textContent = `${supply.statusLabel(supEntry.status)}${supEntry.status === 'supplied' ? '' : ` ${ratioPct}%`}（容量 ${supEntry.capacity.toFixed(1)} / 需求 ${supEntry.demand.toFixed(1)}${supEntry.distance != null ? ` · 距离 ${supEntry.distance}` : ''}）`;
    } else {
      $('pcSupply').textContent = fixture.supply.shortage.includes(p.id) ? '短缺 · 断供' : p.hub ? '枢纽 · 正常' : '正常';
    }
    const cText = c ? `${fixture.factions[c.faction].short} ${KIND[c.kind]} × ${c.count}（组织度 ${Math.round(c.org * 100)}%）` : '无驻军标记';
    const battleText = activeBattle ? ` · 交战中（已战 ${activeBattle.hours} 小时，攻方伤亡 ${activeBattle.attackerCasualties}、守方伤亡 ${activeBattle.defenderCasualties}）` : '';
    $('pcNote').textContent = isGen()
      ? `${cText}${battleText}。B10 生成世界：兵牌同步现役师部署；右键己方省区移动，右键敌对省区进攻（需先向该国宣战；战斗每小时按宽度/地形/要塞/装甲与补给结算，无防守省区直接占领）；「集团军与计划」可宣战并管理前线/进攻线；后勤面板与补给层显示补给链路、短缺与断供。`
      : `${cText}。阶段 A 样例夹具，战斗与命令结算尚未接入。`;
    card.hidden = false;
  }
  function clearProvince() {
    state.selectedProvince = null; state.selectedCounter = null;
    if (map) map.setState({ selected: null, selectedCounter: null });
    updateProvinceCard();
  }
  function provinceNameOf(pid) {
    if (isGen() && state.sim) {
      const p = state.sim.provinces.find(x => x.id === pid);
      return p ? p.name : pid;
    }
    const p = byProvince.get(pid);
    return p ? p.name : pid;
  }
  function selectProvince(pid, opts) {
    opts = opts || {};
    if (!pid) {
      clearProvince();
      announce('已取消选中省区。');
      return;
    }
    const p = byProvince.get(pid); if (!p) return;
    state.selectedProvince = pid;
    const c = counterAt(pid);
    state.selectedCounter = c ? c.id : null;
    const simPlay = isGen() && state.sim && state.mode === 'playing';
    if (simPlay) {
      const me = playerCountry();
      if (me) {
        const divs = me.divisions.filter(d => d.provinceId === pid);
        if (divs.length) {
          const keep = state.selectedDivision && divs.some(d => d.id === state.selectedDivision);
          const pick = keep ? divs.find(d => d.id === state.selectedDivision) : divs[0];
          state.selectedDivision = pick.id;
          if (pick.armyId) state.selectedArmy = pick.armyId;
        }
        renderArmies(); renderDivisions(); updateCommandBar();
      }
    } else if (c && c.faction === 0) {
      state.selectedArmy = c.army; renderArmies(); updateCommandBar();
    }
    if (map) map.setState({ selected: pid, selectedCounter: state.selectedCounter, selectedArmy: state.selectedArmy });
    updateProvinceCard();
    updateMapOverlay();
    if (!opts.silent) announce(`已选中${p.name}，${fixture.factions[p.controller].name}控制。`);
  }
  function opsStatusLabel(s) {
    return s === 'executing' ? '执行中' : s === 'paused' ? '已暂停' : s === 'preparing' ? '准备中' : '未设计划';
  }
  function selectDivision(id, opts) {
    if (!(isGen() && state.sim && state.mode === 'playing')) return;
    const me = playerCountry(); if (!me) return;
    const d = me.divisions.find(x => x.id === id); if (!d) return;
    state.selectedDivision = id;
    if (d.armyId) state.selectedArmy = d.armyId;
    state.selectedProvince = d.provinceId;
    const c = counterAt(d.provinceId);
    state.selectedCounter = c ? c.id : null;
    renderArmies(); renderDivisions();
    if (map) map.setState({ selected: d.provinceId, selectedArmy: state.selectedArmy, selectedCounter: state.selectedCounter });
    updateProvinceCard(); updateCommandBar(); updateMapOverlay();
    if (!opts || !opts.silent) {
      const st = recruitment.divisionStatus(me, d);
      const army = me.armies.find(a => a.id === d.armyId);
      announce(`已选择${d.name}：驻地 ${provinceNameOf(d.provinceId)}，满编 ${st ? st.strength : 0}%，组织度 ${d.org}/${st ? st.maxOrg : 0}${army ? '，' + army.name : '，待编'}。`);
    }
  }
  function selectArmy(id, opts) {
    opts = opts || {};
    if (isGen() && state.sim && state.mode === 'playing') {
      const me = playerCountry(); if (!me) return;
      const a = me.armies.find(x => x.id === id); if (!a) return;
      state.selectedArmy = id;
      let div = state.selectedDivision ? me.divisions.find(d => d.id === state.selectedDivision && d.armyId === id) : null;
      if (!div) div = me.divisions.find(d => d.armyId === id) || null;
      state.selectedDivision = div ? div.id : null;
      state.selectedProvince = div ? div.provinceId : a.hqProvinceId;
      const c = counterAt(state.selectedProvince);
      state.selectedCounter = c ? c.id : null;
      renderArmies(); renderDivisions();
      if (map) map.setState({ selected: state.selectedProvince, selectedArmy: id, selectedCounter: state.selectedCounter });
      updateProvinceCard(); updateCommandBar(); updateMapOverlay();
      if (!opts.silent) {
        const info = operations.planInfo(state.sim, me, a);
        announce(`已选择${a.name}，${info.divisionCount} 个师，战力 ${info.power}，计划${opsStatusLabel(info.status)}。`);
      }
      return;
    }
    const a = fixture.armies.find(x => x.id === id); if (!a) return;
    state.selectedArmy = id;
    state.selectedProvince = a.hq;
    const c = counterAt(a.hq);
    state.selectedCounter = c ? c.id : null;
    if (!state.plans[id]) state.plans[id] = { status: a.status || 'preparing', readiness: a.readiness || 0 };
    renderArmies();
    if (map) map.setState({ selected: a.hq, selectedArmy: id, selectedCounter: state.selectedCounter });
    updateProvinceCard(); updateCommandBar();
    if (!opts.silent) announce(`已选择${a.name}，${armyDivisionCount(a)} 个师，准备度 ${state.plans[id].readiness}%。`);
  }

  /* ── 右侧战区栏与作战计划栏 ───────────────────────────────── */
  function planLabel(s) { return s === 'executing' ? '执行中' : s === 'paused' ? '已暂停' : '准备中'; }
  function armyDivisionCount(a) {
    if (isGen() && state.sim && state.sim.countries[0]) return state.sim.countries[0].divisions.filter(d => d.armyId === a.id).length;
    return a.divisions || 0;
  }
  function renderArmies() {
    const rootEl = $('armyList');
    if (isGen() && state.sim && state.sim.countries[0] && operations) {
      const me = state.sim.countries[0];
      rootEl.innerHTML = (me.armies || []).map((a, i) => {
        const info = operations.planInfo(state.sim, me, a);
        const active = state.selectedArmy === a.id;
        return `<button type="button" class="army-card${active ? ' is-selected' : ''}" data-army="${a.id}" aria-pressed="${active}" title="选择 ${esc(a.name)}">
          <span class="army-code">A${i + 1}</span>
          <span class="army-txt"><b>${esc(a.name)}</b><small>${info.divisionCount} 个师 · 战力 ${info.power} · ${esc(opsStatusLabel(info.status))}${info.plan ? ` ${info.readiness}/${info.maxReadiness}` : ''}</small></span>
          <span class="army-state">${esc(opsStatusLabel(info.status))}</span>
        </button>`;
      }).join('');
      renderDivisions();
      updateOutlinerMeta();
      return;
    }
    rootEl.innerHTML = (fixture.armies || []).map((a, i) => {
      const p = state.plans[a.id] || (state.plans[a.id] = { status: a.status || 'preparing', readiness: a.readiness || 0 });
      const count = armyDivisionCount(a);
      const desc = a.desc;
      return `<button type="button" class="army-card${a.id === state.selectedArmy ? ' is-selected' : ''}" data-army="${a.id}" aria-pressed="${a.id === state.selectedArmy}" title="选择 ${esc(a.name)}">
        <span class="army-code">A${i + 1}</span>
        <span class="army-txt"><b>${esc(a.name)}</b><small>${esc(desc)} · 准备度 ${p.readiness}%</small></span>
        <span class="army-state">${planLabel(p.status)}</span>
      </button>`;
    }).join('');
    renderDivisions();
    updateOutlinerMeta();
  }
  function supplyTagHtml(S, country, division) {
    if (!supply || !S || !country || !division) return '';
    const sup = supply.forDivision(S, country, division);
    if (!sup) return '';
    const label = supply.statusLabel(sup.status);
    const extra = sup.status === 'supplied' ? '' : ` ${Math.round(sup.ratio * 100)}%`;
    return `<span class="supply-tag is-${sup.status}" title="补给${label}${extra}（容量 ${sup.capacity} / 需求 ${sup.demand}）">补给${label}${extra}</span>`;
  }
  function renderDivisions() {
    const rootEl = $('divisionList'); if (!rootEl) return;
    if (!(isGen() && state.sim && state.sim.countries[0] && operations)) {
      rootEl.innerHTML = '<p class="out-empty">样例战区：阶段 A 原型无真实现役师列表。</p>';
      return;
    }
    const me = state.sim.countries[0];
    rootEl.innerHTML = (me.divisions || []).map(d => {
      const st = recruitment.divisionStatus(me, d);
      const provName = provinceNameOf(d.provinceId);
      const army = me.armies.find(a => a.id === d.armyId);
      const active = state.selectedDivision === d.id;
      let orderText = '';
      if (d.order) orderText = d.order.type === 'move' ? `移动→${provinceNameOf(d.order.targetProvinceId)}` : `进攻→${provinceNameOf(d.order.targetProvinceId)}${d.order.source === 'plan' ? '（计划）' : ''}`;
      const supTag = supplyTagHtml(state.sim, me, d);
      return `<button type="button" class="army-card division-card${active ? ' is-selected' : ''}" data-division="${d.id}" aria-pressed="${active}" title="选择 ${esc(d.name)}">
        <span class="army-code">${d.id.replace(/^d/, 'D')}</span>
        <span class="army-txt"><b>${esc(d.name)}${army ? '' : ' <span class="out-tag">待编</span>'}</b><small>${esc(provName)} · 满编 ${st ? st.strength : 0}% · 组织 ${d.org}/${st ? st.maxOrg : 0}${orderText ? ' · ' + esc(orderText) : ''}${supTag ? ' · ' + supTag : ''}</small></span>
        <span class="army-state">${d.order ? '行动' : '待命'}</span>
      </button>`;
    }).join('') || '<p class="out-empty">暂无现役师。</p>';
  }
  function renderBattles() {
    const rootEl = $('battleList'); if (!rootEl) return;
    if (!(isGen() && state.sim && state.sim.countries[0] && combat)) {
      rootEl.innerHTML = '<p class="out-empty">样例战区：阶段 A 原型无战斗结算。</p>';
      updateOutlinerMeta();
      return;
    }
    const S = state.sim;
    const battles = Array.isArray(S.battles) ? S.battles : [];
    if (!battles.length) {
      rootEl.innerHTML = '<p class="out-empty">当前无进行中的战斗。宣战后右键邻接敌省即可进攻。</p>';
      updateOutlinerMeta();
      return;
    }
    rootEl.innerHTML = battles.map(b => {
      const prov = S.provinces.find(p => p.id === b.provinceId);
      const atk = S.countries.find(c => c.id === b.attackerCountryId);
      const def = S.countries.find(c => c.id === b.defenderCountryId);
      const info = combat.battleInfo(S, b);
      const actA = info ? info.attackerActive.length : 0;
      const actD = info ? info.defenderActive.length : 0;
      const mine = b.attackerCountryId === S.playerId || b.defenderCountryId === S.playerId;
      const terrain = TERRAIN[prov ? prov.terrain : 'plains'] || '';
      return `<button type="button" class="battle-row${mine ? ' is-mine' : ''}" data-battle-province="${esc(b.provinceId)}" title="定位战斗省区 ${esc(prov ? prov.name : b.provinceId)}">
        <span class="battle-mark" aria-hidden="true">!</span>
        <span class="battle-txt"><b>${esc(prov ? prov.name : b.provinceId)} <span class="out-tag">${esc(terrain)} · 宽 ${b.width}</span></b><small>${esc(atk ? atk.short : b.attackerCountryId)} ${actA}/${(b.attackerDivisions || []).length} 师 vs ${esc(def ? def.short : b.defenderCountryId)} ${actD}/${(b.defenderDivisions || []).length} 师 · 已战 ${b.hours} 小时 · 伤亡 ${b.attackerCasualties}/${b.defenderCasualties}</small></span>
      </button>`;
    }).join('');
    updateOutlinerMeta();
  }
  function renderAlerts() {
    const alerts = fixture.panels && fixture.panels.alerts ? fixture.panels.alerts : [];
    $('alertList').innerHTML = alerts.map((a, i) =>
      `<button type="button" class="alert-item" data-alert="${i}" data-level="${a.level}" title="定位到相关省区"><span class="alert-mark" aria-hidden="true">!</span><span>${esc(a.text)}</span></button>`
    ).join('');
    renderBattles();
    updateOutlinerMeta();
  }
  function updateCommandBar() {
    const bar = $('commandBar');
    if (isGen() && state.sim && state.mode === 'playing' && operations) {
      const me = playerCountry();
      const opsOpen = $('opsOpen');
      if (!me || !Array.isArray(me.armies) || !me.armies.length) { bar.hidden = true; return; }
      let army = me.armies.find(a => a.id === state.selectedArmy);
      if (!army) { army = me.armies[0]; state.selectedArmy = army.id; }
      const info = operations.planInfo(state.sim, me, army);
      const idx = me.armies.indexOf(army) + 1;
      bar.hidden = false;
      if (opsOpen) opsOpen.hidden = false;
      $('cmdBadge').textContent = 'A' + idx;
      $('cmdArmy').textContent = army.name;
      const selDiv = state.selectedDivision ? me.divisions.find(d => d.id === state.selectedDivision) : null;
      const enemy = info.enemyCountryId ? state.sim.countries.find(c => c.id === info.enemyCountryId) : null;
      const frontText = info.front ? `前线对${enemy ? enemy.name : info.enemyCountryId}（${info.frontProvinceIds.length} 省）` : '未设前线';
      const targetText = info.targets.length ? `进攻线 ${info.targets.length} 目标` : '未设进攻线';
      const divText = selDiv ? ` · 选中 ${selDiv.name}@${provinceNameOf(selDiv.provinceId)}${selDiv.order ? (selDiv.order.type === 'move' ? ' 移动中' : ' 待进攻') : ''}` : '';
      $('cmdDesc').textContent = `${info.divisionCount} 个师 · 战力 ${info.power} · ${frontText} · ${targetText}${divText}`;
      const statusText = info.status === 'none' ? '未设计划'
        : info.status === 'preparing' ? `准备中 ${info.readiness}/${info.threshold}（上限 ${info.maxReadiness}）`
        : info.status === 'executing' ? `执行中 ${info.readiness}/${info.threshold}${info.blockedReason ? ' · 受阻' : ''}`
        : `已暂停 ${info.readiness}/${info.threshold}`;
      $('cmdStatus').textContent = `计划：${statusText}${info.blockedReason ? ` · ${info.blockedReason}` : ''}`;
      const pct = info.plan ? Math.min(100, Math.round(info.readiness / Math.max(1, info.maxReadiness) * 100)) : 0;
      $('cmdMeter').style.width = pct + '%';
      $('cmdPercent').textContent = info.plan ? `${info.readiness}/${info.maxReadiness}` : '—';
      bar.classList.toggle('is-executing', info.status === 'executing');
      bar.classList.toggle('is-paused', info.status === 'paused');
      $('planPrimary').textContent = info.status === 'executing' ? '暂停计划' : info.status === 'paused' ? '恢复执行' : '开始执行';
      const cancelBtn = $('planCancel'); if (cancelBtn) cancelBtn.disabled = !info.plan;
      updateMapOverlay();
      return;
    }
    const opsOpen = $('opsOpen'); if (opsOpen) opsOpen.hidden = true;
    const a = fixture.armies.find(x => x.id === state.selectedArmy);
    if (!a) { bar.hidden = true; return; }
    bar.hidden = false;
    const p = state.plans[a.id];
    const idx = fixture.armies.indexOf(a) + 1;
    $('cmdBadge').textContent = 'A' + idx;
    $('cmdArmy').textContent = a.name;
    const cmdCount = armyDivisionCount(a);
    $('cmdDesc').textContent = `${a.desc} · ${a.front} → ${a.target}`;
    $('cmdStatus').textContent = `计划：${planLabel(p.status)}`;
    $('cmdMeter').style.width = p.readiness + '%';
    $('cmdPercent').textContent = p.readiness + '%';
    bar.classList.toggle('is-executing', p.status === 'executing');
    bar.classList.toggle('is-paused', p.status === 'paused');
    $('planPrimary').textContent = p.status === 'executing' ? '暂停计划' : p.status === 'paused' ? '恢复执行' : '开始执行';
    const cancelBtn2 = $('planCancel'); if (cancelBtn2) cancelBtn2.disabled = false;
  }
  function planAction(kind) {
    const id = state.selectedArmy; if (!id) return;
    if (isGen() && state.sim && state.mode === 'playing' && operations) {
      const me = playerCountry(); if (!me) return;
      const army = me.armies.find(a => a.id === id); if (!army) return;
      let res, msg;
      if (kind === 'primary') {
        const info = operations.planInfo(state.sim, me, army);
        if (info.status === 'none') { toast('尚无进攻计划：请先在「集团军与计划」中设定前线与进攻线。', 3400); return; }
        if (info.status === 'executing') {
          res = commands.dispatch(state.sim, { type: 'army.pausePlan', countryId: me.id, armyId: id });
          if (!res.ok) { const reason = (res.params && res.params.reason) || res.code; toast(`无法暂停计划：${reason}`, 3000); announce(`无法暂停计划：${reason}。`); return; }
          msg = `已暂停「${army.name}」的进攻计划：准备度保持 ${info.readiness}%，计划下达的移动/攻击命令已撤回。`;
        } else {
          res = commands.dispatch(state.sim, { type: 'army.startPlan', countryId: me.id, armyId: id });
          if (!res.ok) { const reason = (res.params && res.params.reason) || res.code; toast(`无法执行计划：${reason}`, 3400); announce(`无法执行计划：${reason}。`); return; }
          const ev = res.events[0];
          msg = ev.resumed ? `已恢复执行「${army.name}」计划：准备度 ${ev.readiness}/${ev.threshold}。`
            : `「${army.name}」计划进入执行态：准备度 ${ev.readiness}/${ev.threshold}${me.atWar ? '' : '（未宣战：先在「集团军与计划」向邻国宣战，越境进攻暂被拒绝，受阻原因显示在底栏）'}。`;
        }
      } else {
        const info = operations.planInfo(state.sim, me, army);
        if (info.status === 'none') { toast('当前没有可取消的进攻计划。', 2600); return; }
        res = commands.dispatch(state.sim, { type: 'army.cancelPlan', countryId: me.id, armyId: id });
        if (!res.ok) { const reason = (res.params && res.params.reason) || res.code; toast(`无法取消计划：${reason}`, 3000); announce(`无法取消计划：${reason}。`); return; }
        msg = `已取消「${army.name}」的进攻线计划，计划下达的命令已撤回。`;
      }
      syncHud(); renderArmies(); renderDivisions(); updateCommandBar();
      if (state.panel === 'ops' && !state.dialog) refreshOpenDrawerBody(true);
      toast(msg, 3800); announce(msg + '。');
      return;
    }
    const a = fixture.armies.find(x => x.id === id), p = state.plans[id]; if (!a || !p) return;
    const scope = '原型演示：';
    if (kind === 'primary') {
      if (p.status === 'preparing') {
        p.status = 'executing';
        toast(scope + '进攻计划进入执行态。样例战区仅演示界面状态。', 3000);
      } else if (p.status === 'executing') {
        p.status = 'paused';
        toast(scope + '计划已暂停。', 2800);
      } else {
        p.status = 'executing';
        toast(scope + '恢复执行（仅原型界面状态）。', 2200);
      }
    } else {
      p.status = 'preparing';
      toast(scope + '计划已取消，回到准备态。', 2800);
    }
    renderArmies(); updateCommandBar();
    announce(`${a.name}：计划${planLabel(p.status)}。`);
  }

  /* ── B2 政治与法案面板 ─────────────────────────────────────── */
  function fmtSigned(v, digits) {
    const n = Number(v) || 0;
    return `${n >= 0 ? '+' : ''}${n.toFixed(digits == null ? 2 : digits)}`;
  }
  function renderLawPreviewBlock(category, lawId) {
    if (!state.sim || !politics) return '';
    const pv = politics.previewLawChange(state.sim, state.sim.playerId, category, lawId);
    if (!pv) return '';
    const st = pv.status, b = pv.before, a = pv.after;
    const confirm = st.available
      ? `<button class="p-btn p-btn-red" type="button" data-action="confirm-law" data-focus-key="confirm-law" title="确认消耗 ${pv.cost} PP 颁布「${esc(pv.law.label)}」">确认颁布（${pv.cost} PP）</button>`
      : `<button class="p-btn p-btn-red" type="button" disabled data-focus-key="confirm-law" title="${esc(st.reason)}">不可颁布</button>`;
    return `<div class="law-preview" role="region" aria-label="法案预览">
      <h4>预览：${esc(pv.law.label)} <span class="p-tag is-red">候选</span></h4>
      <p>${esc(pv.law.desc)}</p>
      <p><b>花费</b> ${pv.cost} PP（${b.pp} → ${a.pp}）· <b>即时</b> 稳定 ${b.stability} → ${a.stability}，战支 ${b.warSupport} → ${a.warSupport}</p>
      <p><b>每日</b> PP ${fmtSigned(b.rates.ppDaily)} → ${fmtSigned(a.rates.ppDaily)}；稳定 ${fmtSigned(b.rates.stabilityDaily)} → ${fmtSigned(a.rates.stabilityDaily)}；战支 ${fmtSigned(b.rates.warSupportDaily)} → ${fmtSigned(a.rates.warSupportDaily)}</p>
      <p><b>法案说明</b> ${esc(pv.law.summary)}</p>
      <div class="p-actions">${confirm}<button class="p-btn p-btn-ghost" type="button" data-action="cancel-law" data-focus-key="cancel-law">取消</button></div>
      ${st.available ? '' : `<p class="p-lock">${esc(st.reason)}</p>`}
    </div>`;
  }
  function renderLawCategory(category) {
    const S = state.sim, me = S.countries[0];
    const laws = rules.laws[category] || [];
    const currentId = me.laws[category];
    const current = politics.lawDef(category, currentId);
    const reco = politics.recommendedLaw(S, S.playerId, category);
    const previewOpen = state.lawPreview && state.lawPreview.category === category ? state.lawPreview.lawId : null;
    const rows = laws.map(law => {
      const st = politics.lawStatus(S, S.playerId, category, law.id);
      const isCurrent = law.id === currentId;
      const isReco = !!(reco && reco.available && reco.lawId === law.id);
      const isNext = !!(reco && !reco.available && reco.lawId === law.id);
      const canPreview = st.available && !isCurrent;
      const reason = isCurrent ? `当前实施中 · ${law.summary}` : (st.available ? `可选 · ${law.summary}` : `不可用：${st.reason} · ${law.summary}`);
      const tags = (isCurrent ? ' <span class="p-tag is-cyan">现行</span>' : '') + (isReco ? ' <span class="p-tag is-red">建议</span>' : '') + (isNext ? ' <span class="p-tag">下一档</span>' : '');
      let btn;
      if (canPreview) {
        btn = `<button class="p-btn p-btn-red law-btn" type="button" data-action="enact-law" data-category="${esc(category)}" data-law="${esc(law.id)}" data-focus-key="law:${esc(category)}:${esc(law.id)}" title="预览颁布「${esc(law.label)}」">预览</button>`;
      } else if (isCurrent) {
        btn = `<button class="p-btn law-btn" type="button" disabled data-focus-key="law:${esc(category)}:${esc(law.id)}" title="当前已实施「${esc(law.label)}」">现行</button>`;
      } else {
        btn = `<button class="p-btn law-btn" type="button" disabled data-focus-key="law:${esc(category)}:${esc(law.id)}" title="${esc(st.reason)}">不可用</button>`;
      }
      return `<div class="law-row${isCurrent ? ' is-current' : ''}" data-law-row="${esc(category)}:${esc(law.id)}">
        <div><b>${esc(law.label)}${tags}</b><small>${esc(law.desc)}</small><small class="law-reason">${esc(reason)}</small></div>
        ${btn}
      </div>`;
    }).join('');
    const recoLine = reco ? `<p class="law-reco"><b>${reco.available ? '建议' : '下一档'}</b>${esc(reco.label)} · ${esc(reco.reason)}</p>` : '';
    return `<div class="p-section" data-law-category="${esc(category)}">
      <h3 class="p-section-title">${esc(politics.lawCategoryLabel(category))} <small>当前：${esc(current ? current.label : '—')}${previewOpen ? ' · 预览中' : ''}</small></h3>
      ${recoLine}
      ${previewOpen ? renderLawPreviewBlock(category, previewOpen) : ''}
      ${rows}
    </div>`;
  }
  function renderPoliticsPanel() {
    if (!state.sim || !politics) return '';
    const S = state.sim, me = S.countries[0];
    const ideo = politics.ideologyOf(me.ideologyId);
    const r = politics.rates(me);
    const mods = r.modifiers;
    return `<p class="p-lead">${esc(me.ruler)}领导下的${esc(me.ideology)}体制（${esc(me.name)}）。B2 已接入小时时钟：${esc(politics.dateLabel(S.clock))} ${esc(politics.timeLabel(S.clock))}；政治点数、稳定度与战争支持度每日结算，可用于颁布两类法案。</p>
      <p class="p-callout"><b>阶段 B2</b>法案切换已实装：选择法案先预览变化，再消耗 PP 确认；更换有冷却，旧效果即时移除。C1 起接入顾问/国策/决策；B3–B5 使用法案的科研/建造/产出/人力修正。</p>
      <div class="p-grid-3">
        <div class="p-stat"><span>政治点数 PP</span><b>${me.pp}</b><small>${fmtSigned(r.ppDaily)} / 日</small></div>
        <div class="p-stat"><span>稳定度</span><b>${me.stability}%</b><small>每日 ${fmtSigned(r.stabilityDaily)}</small></div>
        <div class="p-stat"><span>战争支持度</span><b>${me.warSupport}%</b><small>每日 ${fmtSigned(r.warSupportDaily)}</small></div>
      </div>
      <div class="p-section"><h3 class="p-section-title">执政基础 <small>${esc(me.ideology)}</small></h3>
        <div class="p-card"><h4>${esc(me.name)} · ${esc(me.ruler)}</h4>
          <p>执政联盟：${me.parties.length ? me.parties.map(esc).join(' / ') : '—'}<br>意识形态修正：${esc(ideo ? ideo.summary : '—')}</p>
        </div>
      </div>
      ${rules.lawCategories.map(renderLawCategory).join('')}
      <p class="p-note">PP 日增 =（基准 ${rules.politics.basePpDaily.toFixed(1)} ×（${rules.politics.stabilityFactorBase} + ${rules.politics.stabilityFactorScale} × 稳定度%）+ 法案固定 ${fmtSigned(mods.ppDailyFlat)}）×（1 ${fmtSigned(mods.ppDailyMult)}）。稳定/战支按整数累积，跨过整数阈值才变化。</p>
      <p class="p-lock">阶段 B2 已接入：小时时钟、每日 PP/稳定度/战争支持度结算、4 种意识形态与征兵/经济 2 类法案；其它系统仍按后续阶段接入。</p>`;
  }

  /* ── B3 科研与建造面板 ─────────────────────────────────────── */
  const TECH_MOD_LABELS = {
    researchSpeedMult: '科研速度', constructionSpeedMult: '建造效率', factoryOutputMult: '工厂产出',
    armyOrgMult: '陆军组织', planningBonus: '计划准备', infantrySoftAttackMult: '步兵软攻',
    infantryHardAttackMult: '步兵硬攻', infantryDefenseMult: '步兵防御', artillerySoftAttackMult: '炮兵软攻',
    artilleryHardAttackMult: '炮兵硬攻', artilleryOrgMult: '炮兵组织度', armorSoftAttackMult: '装甲软攻',
    armorHardAttackMult: '装甲硬攻', armorBreakthroughMult: '装甲突破', armorOrgMult: '装甲组织度',
    armorProductionCostMult: '装甲造价', supplyConsumptionMult: '补给消耗', entrenchmentBonus: '工事效率',
    airDefenseMult: '防空', fortAttackMult: '对要塞攻击', armySpeedMult: '行军速度'
  };
  function techEffectText(tech) {
    const out = [];
    const effects = tech.effects || {};
    for (const [k, v] of Object.entries(effects)) {
      if (k === 'researchSlots') out.push(`研究槽 +${v}`);
      else if (TECH_MOD_LABELS[k]) out.push(`${TECH_MOD_LABELS[k]} ${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`);
      else out.push(`${k} ${v >= 0 ? '+' : ''}${v}`);
    }
    return out.join(' · ') || '解锁新装备与后续型号';
  }
  function renderResearchPanel() {
    if (!state.sim || !research) return '';
    const S = state.sim, me = S.countries[0];
    const r = me.research;
    const rate = research.researchRate(me);
    const mods = politics.combinedModifiers(me);
    const totalTechs = rules.research.techs.length;
    const done = r.completed.length;
    let slotsHtml = '';
    for (let i = 0; i < r.slots; i++) {
      const item = r.active[i];
      if (item) {
        const tech = research.techById(item.techId);
        const pct = Math.min(100, Math.floor(item.progress / tech.cost * 100 + 1e-9));
        const remain = Math.max(0, tech.cost - item.progress);
        const days = rate > 0 ? Math.ceil(remain / rate) : 0;
        slotsHtml += `<div class="research-slot is-active" data-slot="${i}">
          <div class="rs-head"><b>槽 ${i + 1} · ${esc(tech.name)}</b><span class="p-tag is-cyan">${esc(research.categoryLabel(tech.category))}</span></div>
          <div class="p-meter-row"><div class="p-meter is-cyan"><i style="width:${pct}%"></i></div><b>${pct}%</b></div>
          <div class="rs-meta"><span>${item.progress.toFixed(1)} / ${tech.cost} 点 · 约 ${days} 日</span><button class="p-btn p-btn-ghost law-btn" type="button" data-action="research-cancel" data-tech="${esc(tech.id)}" data-focus-key="research-cancel:${esc(tech.id)}" title="取消研究（已投入进度不返还）">取消</button></div>
        </div>`;
      } else {
        slotsHtml += `<div class="research-slot is-empty" data-slot="${i}"><b>槽 ${i + 1} · 空闲</b><small>从下方「可立即研究」选择科技</small></div>`;
      }
    }
    const avail = research.availableTechs(S, me.id);
    let availRows = avail.map(({ tech, status }) => {
      const can = status.available;
      const btn = can
        ? `<button class="p-btn p-btn-red law-btn" type="button" data-action="research-start" data-tech="${esc(tech.id)}" data-focus-key="research-start:${esc(tech.id)}" title="${esc(status.reason)}">开始研究</button>`
        : `<button class="p-btn law-btn" type="button" disabled data-focus-key="research-start:${esc(tech.id)}" title="${esc(status.reason)}">不可用</button>`;
      return `<div class="law-row tech-row" data-tech-row="${esc(tech.id)}" data-tech-status="${esc(status.code)}">
        <div><b>${esc(tech.name)} <span class="p-tag">${esc(research.categoryLabel(tech.category))}</span></b>
        <small>${esc(tech.desc)}</small>
        <small class="law-reason">${can ? '可研究 · ' : '不可用：'}${esc(status.reason)} · 成本 ${tech.cost} 点</small></div>
        ${btn}
      </div>`;
    }).join('');
    if (!avail.length) availRows = '<p class="p-lead" style="margin:0">暂无可研究的科技（前置未满足或均已研究 / 在研）。</p>';
    const tree = rules.research.categories.map((cat, idx) => {
      const list = research.techsByCategory(cat);
      const doneInCat = list.filter(t => r.completed.includes(t.id)).length;
      const rows = list.map(tech => {
        const st = research.status(S, me.id, tech.id);
        const isDone = st.code === 'completed', isAct = st.code === 'active';
        const tag = isDone ? '<span class="p-tag is-cyan">已完成</span>' : isAct ? '<span class="p-tag is-amber">研究中</span>' : st.available ? '<span class="p-tag">可研究</span>' : '<span class="p-tag">未满足</span>';
        return `<div class="tech-card${isDone ? ' is-done' : isAct ? ' is-active' : ''}" data-tech-card="${esc(tech.id)}" data-tech-code="${esc(st.code)}">
          <div class="tech-card-head"><b>${esc(tech.name)}</b>${tag}</div>
          <small>${esc(tech.desc)}</small>
          <small class="law-reason">${esc(st.reason)} · 成本 ${tech.cost} 点${tech.prereq.length ? ' · 前置：' + esc(tech.prereq.map(id => { const t = research.techById(id); return t ? t.name : id; }).join('、')) : ''}</small>
          <small>${esc(techEffectText(tech))}${tech.unlocks.length ? ' · 含 ' + esc(tech.unlocks.join('、')) : ''}</small>
        </div>`;
      }).join('');
      return `<details class="tech-cat" data-tech-cat="${esc(cat)}"${idx === 0 ? ' open' : ''}><summary><b>${esc(research.categoryLabel(cat))}</b><span>${doneInCat} / ${list.length} 完成</span></summary><div class="tech-cat-body">${rows}</div></details>`;
    }).join('');
    return `<p class="p-lead">研究槽按日推进：每槽每日获得 ${rate.toFixed(2)} 点科研进度，基础为 ${rules.research.basePointsPerDay} 点 ×（1 + 科研速度修正 ${(mods.researchSpeedMult * 100).toFixed(0)}%）。科研速度修正来自意识形态、法案与已完成科技。科技完成后立即生效、只记录一次，并解锁对应装备、修正或研究槽。</p>
      <p class="p-callout"><b>阶段 B3</b>已实装 34 项科技树（步兵 7 / 火炮 6 / 装甲 7 / 工业 8 / 陆军学说 6）。初始 2 个研究槽，工业科技「工业实验室 I / II」可扩至最多 4 槽；前置未满足或槽位已满时禁用并说明原因；装备与学说解锁由 B4/B5 消费。</p>
      <div class="p-grid-3">
        <div class="p-stat"><span>研究槽</span><b>${r.active.length} / ${r.slots}</b><small>最多 ${rules.research.maxSlots} 槽</small></div>
        <div class="p-stat"><span>科研速度</span><b>+${rate.toFixed(1)}</b><small>点 / 日 / 槽</small></div>
        <div class="p-stat"><span>已完成科技</span><b>${done} / ${totalTechs}</b><small>按类别见下方科技树</small></div>
      </div>
      <div class="p-section" data-research-slots><h3 class="p-section-title">研究槽 <small>按日推进 · 可取消</small></h3>${slotsHtml}</div>
      <div class="p-section" data-research-available><h3 class="p-section-title">可立即研究 <small>${avail.length} 项前置已满足</small></h3>${availRows}</div>
      <div class="p-section" data-research-tree><h3 class="p-section-title">科技树 <small>34 项 · 5 类</small></h3>${tree}</div>
      <p class="p-lock">阶段 B3 已接入：34 项科技、研究槽上限与完成效果（研究槽/科研速度/建造效率等；其余战斗/生产修正字段已保留，由 B4–B8 消费）。</p>`;
  }
  function buildActionButton(S, me, type, target) {
    const def = construction.buildingDef(type);
    const st = construction.statusProjectAdd(S, me.id, type, target);
    const cost = st.cost || def.cost || 0;
    const title = st.available ? st.reason : `不可用：${st.reason}`;
    const key = `build-add:${type}:${target}`;
    if (st.available) {
      return `<button class="p-btn p-btn-red law-btn" type="button" data-action="construction-add" data-type="${esc(type)}" data-target="${esc(target)}" data-focus-key="${esc(key)}" title="${esc(title)}">${esc(def.label)}（${cost} 点）</button>`;
    }
    return `<button class="p-btn law-btn" type="button" disabled data-focus-key="${esc(key)}" title="${esc(title)}">${esc(def.label)} · 不可用</button>`;
  }
  function renderRegionBuildCard(S, me, region) {
    const used = region.civilianFactories + region.militaryFactories;
    const label = construction.regionLabel(S, region);
    const rows = ['civilianFactory', 'militaryFactory', 'infrastructure'].map(type => {
      const def = construction.buildingDef(type);
      const st = construction.statusProjectAdd(S, me.id, type, region.id);
      let info;
      if (type === 'infrastructure') info = `当前 ${region.infrastructure}/${rules.construction.maxInfrastructure} 级；每级本地区效率 +${Math.round(rules.construction.infraSpeedBonus * 100)}%`;
      else info = `占用 1 工厂槽（${used}/${region.factorySlots}）；${type === 'civilianFactory' ? '每日 +5 建造点' : 'B4 分配军工产线'}`;
      return `<div class="build-row"><div><b>${esc(def.label)}</b><small>${esc(info)} · ${esc(st.available ? st.reason : '不可用：' + st.reason)}</small></div>${buildActionButton(S, me, type, region.id)}</div>`;
    }).join('');
    return `<div class="build-card" data-region-card="${esc(region.id)}">
      <div class="build-card-head"><b>${esc(label)}</b><span class="p-tag">工厂槽 ${used}/${region.factorySlots} · 民用 ${region.civilianFactories} · 军用 ${region.militaryFactories} · 基础设施 ${region.infrastructure}/${rules.construction.maxInfrastructure}</span></div>
      ${rows}
    </div>`;
  }
  function renderQueueProjects(S, me) {
    const q = me.construction.queue;
    if (!q.length) return '<p class="p-lead" style="margin:0">建造队列为空：从下方选择地区或省区项目加入。每日建造点会自动投入队首未暂停项目。</p>';
    return q.map((p, idx) => {
      const eff = construction.efficiency(S, p);
      const pct = Math.min(100, Math.floor(p.applied / p.cost * 100 + 1e-9));
      const label = construction.projectLabel(S, p);
      const remaining = Math.max(0, p.cost - p.applied);
      const refund = p.applied * rules.construction.refundRatio;
      const pauseAction = p.paused ? 'construction-resume' : 'construction-pause';
      return `<div class="build-queue-row${p.paused ? ' is-paused' : ''}" data-project="${esc(p.id)}">
        <div class="bq-index">${idx + 1}</div>
        <div class="bq-main"><b>${esc(label)} ${p.paused ? '<span class="p-tag is-amber">已暂停</span>' : '<span class="p-tag is-cyan">建造中</span>'}</b>
          <div class="p-meter-row"><div class="p-meter is-cyan"><i style="width:${pct}%"></i></div><b>${pct}%</b></div>
          <small>${p.applied.toFixed(1)} / ${p.cost} 点 · 还需 ${remaining.toFixed(1)} 点 · 本地区效率 ×${eff.toFixed(2)}${p.applied > 0 ? ` · 取消返还 ${refund.toFixed(1)} 点` : ''}</small>
        </div>
        <div class="bq-actions">
          <button class="p-btn p-btn-ghost law-btn" type="button" data-action="construction-move" data-dir="-1" data-project="${esc(p.id)}" data-focus-key="bq-up:${esc(p.id)}"${idx === 0 ? ' disabled' : ''} title="${idx === 0 ? '已在队首' : '上移'}">↑</button>
          <button class="p-btn p-btn-ghost law-btn" type="button" data-action="construction-move" data-dir="1" data-project="${esc(p.id)}" data-focus-key="bq-down:${esc(p.id)}"${idx === q.length - 1 ? ' disabled' : ''} title="${idx === q.length - 1 ? '已在队尾' : '下移'}">↓</button>
          <button class="p-btn p-btn-ghost law-btn" type="button" data-action="${pauseAction}" data-project="${esc(p.id)}" data-focus-key="bq-pause:${esc(p.id)}" title="${p.paused ? '恢复建造' : '暂停建造'}">${p.paused ? '继续' : '暂停'}</button>
          <button class="p-btn law-btn" type="button" data-action="construction-cancel" data-project="${esc(p.id)}" data-focus-key="bq-cancel:${esc(p.id)}" title="取消项目并返还已投入建造点的 50%">取消</button>
        </div>
      </div>`;
    }).join('');
  }
  function renderProductionTabs() {
    const tab = state.productionTab === 'military' ? 'military' : 'construction';
    const fc = state.sim && production ? production.forecast(state.sim, state.sim.playerId) : null;
    const activeLines = fc ? fc.lines.filter(l => l.factories > 0).length : 0;
    const badge = fc && activeLines ? ` <span class="p-tag is-cyan">${activeLines} 条运行</span>` : '';
    return `<div class="prod-tabs" role="tablist" aria-label="生产面板页签" data-prod-tabs>
      <button class="prod-tab" type="button" role="tab" data-action="production-tab" data-tab="construction" aria-selected="${tab === 'construction'}" data-focus-key="prod-tab:construction">建造与设施</button>
      <button class="prod-tab" type="button" role="tab" data-action="production-tab" data-tab="military" aria-selected="${tab === 'military'}" data-focus-key="prod-tab:military">军工生产${badge}</button>
    </div>`;
  }
  function renderProductionPanel() {
    if (!state.sim || !construction || !resources) return '';
    const me = state.sim.countries[0];
    const tabs = renderProductionTabs();
    return state.productionTab === 'military' ? tabs + renderMilitaryTab(state.sim, me) : tabs + renderConstructionTab(state.sim, me);
  }
  function renderConstructionTab(S, me) {
    const pool = construction.dailyPool(S, me.id);
    const resStatus = resources.status(S, me.id);
    const regions = construction.regionsOf(S, me.id);
    const fc = production ? production.forecast(S, me.id) : null;
    const assigned = fc ? fc.assignedTotal : 0;
    const unassigned = fc ? fc.unassignedMilitaryFactories : pool.militaryFactories;
    const owned = S.provinces.filter(p => p.owner === me.id && p.controller === me.id)
      .sort((a, b) => (a.capital ? -1 : b.capital ? 1 : a.id.localeCompare(b.id, 'en', { numeric: true })));
    let target = state.buildProvinceTarget ? owned.find(p => p.id === state.buildProvinceTarget) : null;
    if (!target) { target = owned.find(p => p.capital) || owned[0] || null; state.buildProvinceTarget = target ? target.id : null; }
    const options = owned.map(p => `<option value="${esc(p.id)}"${target && p.id === target.id ? ' selected' : ''}>${esc(p.name)}${p.capital ? '（首都）' : ''}${p.hub ? '（枢纽）' : ''}${p.rail ? '（铁路）' : ''} · 要塞 ${p.fort}${p.regionId ? ' · ' + esc(construction.regionLabel(S, construction.findRegion(S, p.regionId))) : ''}</option>`).join('');
    let provinceRows;
    if (target) {
      provinceRows = ['railway', 'fort', 'supplyHub'].map(type => {
        const def = construction.buildingDef(type);
        const st = construction.statusProjectAdd(S, me.id, type, target.id);
        const levelInfo = type === 'fort' ? ` 当前 ${target.fort}/${rules.construction.maxFort} 级` : type === 'railway' ? ` 当前${target.rail ? '已建' : '未建'}` : ` 当前${target.hub ? '已有枢纽/首都源' : '无枢纽'}`;
        return `<div class="build-row"><div><b>${esc(def.label)}</b><small>${esc(def.desc)}${levelInfo} · ${esc(st.available ? st.reason : '不可用：' + st.reason)}</small></div>${buildActionButton(S, me, type, target.id)}</div>`;
      }).join('');
    } else {
      provinceRows = '<p class="p-lead" style="margin:0">没有可用的己方省区。</p>';
    }
    const regionCards = regions.map(r => renderRegionBuildCard(S, me, r)).join('');
    const lowText = resStatus.shortage.length
      ? '短缺预警：' + resStatus.shortage.map(id => `${rules.resources.labels[id]}（${resStatus.stock[id]} / 警戒 ${resStatus.thresholds[id]}）`).join('、') + '。B4 军工按资源配方消耗库存，覆盖不足时按比例缩减产出。'
      : '当前无资源低于警戒线。';
    const resLine = rules.resources.ids.map(id => `${rules.resources.labels[id]} ${resStatus.stock[id]}（+${resStatus.income[id]}/日）`).join(' · ');
    const eq = me.equipment || {};
    return `<p class="p-lead">民用工厂提供每日建造点并自动按队列顺序投入项目（跳过暂停项）；地区基础设施提高本地区项目效率，科技 / 意识形态 / 经济法案影响建造点产出。取消项目返还已投入建造点的 ${Math.round(rules.construction.refundRatio * 100)}%。</p>
      <p class="p-callout"><b>阶段 B4</b>已实装 6 类建造项目、4 种战略资源产出与 5 条军工装备产线；军用工厂分配/撤回、效率爬升、资源配方消耗与装备库存见上方「军工生产」页签。</p>
      <div class="p-grid-3">
        <div class="p-stat"><span>民用工厂</span><b>${pool.civilianFactories}</b><small>每厂每日 ${rules.construction.pointsPerCivilianFactory} 点</small></div>
        <div class="p-stat"><span>每日建造点</span><b>+${pool.pool.toFixed(1)}</b><small>建造效率 ${(pool.constructionSpeedMult * 100).toFixed(0)}%</small></div>
        <div class="p-stat"><span>军用工厂</span><b>${pool.militaryFactories}</b><small>已分配 ${assigned} · 未分配 ${unassigned}</small></div>
      </div>
      <p class="p-note">资源：${esc(resLine)}；产物系数 ×${resStatus.multiplier}（${esc(resStatus.richnessLabel)}）。${esc(lowText)}${me.construction.credit > 0 ? ` 返还建造点结余 ${me.construction.credit.toFixed(1)}。` : ''}</p>
      <div class="p-section" data-build-queue><h3 class="p-section-title">建造队列 <small>${me.construction.queue.length} 项 · 顺序执行</small></h3>${renderQueueProjects(S, me)}</div>
      <div class="p-section" data-build-regions><h3 class="p-section-title">地区工程 <small>工厂槽与基础设施</small></h3>${regionCards}</div>
      <div class="p-section" data-build-provinces><h3 class="p-section-title">省区设施 <small>铁路 / 要塞 / 补给枢纽</small></h3>
        <div class="build-target-row"><label for="buildProvinceTarget">目标省区</label><select id="buildProvinceTarget" class="text-input build-select" data-focus-key="buildProvinceTarget" aria-label="选择目标省区">${options}</select></div>
        <div class="build-prov-rows">${provinceRows}</div>
      </div>
      <div class="p-section" data-military-summary><h3 class="p-section-title">军工生产 <small>5 条装备产线 · 已接入</small></h3>
        <p class="p-lead" style="margin:0">军用工厂 ${pool.militaryFactories} 座（已分配 ${assigned} · 未分配 ${unassigned}）；装备库存：步兵 ${eq.infantry || 0} · 支援 ${eq.support || 0} · 火炮 ${eq.artillery || 0} · 装甲 ${eq.armor || 0} · 运输车 ${eq.truck || 0}。切换上方「军工生产」页签调整产线。</p>
      </div>
      <div class="p-actions"><button class="p-btn p-btn-red" type="button" data-action="production-tab" data-tab="military" data-focus-key="prod-goto-military">调整军工产线</button><button class="p-btn" type="button" data-action="show-supply">打开补给地图</button></div>
      <p class="p-lock">阶段 B4 已接入：民用工厂建造队列、6 类建筑/设施、4 种战略资源库存与日产、5 条军工装备产线、资源配方消耗与装备库存；征兵、装备消耗与补员已在 B5 征兵面板接入。</p>`;
  }
  function renderMilitaryTab(S, me) {
    if (!production) return '';
    const fc = production.forecast(S, me.id);
    const R = rules.production;
    const resOrder = rules.resources.ids;
    const mods = politics.combinedModifiers(me);
    const outMult = mods.factoryOutputMult || 0;
    const assigned = fc.assignedTotal, totalMil = fc.totalMilitaryFactories, unassigned = fc.unassignedMilitaryFactories;
    const stockTotal = production.lineOrder.reduce((sum, id) => sum + ((me.equipment && me.equipment[id]) || 0), 0);
    const resRows = resOrder.map(id => {
      const stock = me.resources[id] || 0, income = fc.income[id] || 0, use = fc.consumption[id] || 0, net = fc.net[id] || 0;
      const short = fc.shortageResources.includes(id);
      return `<div class="prod-res-row${short ? ' is-short' : ''}" data-prod-res="${esc(id)}"><span>${esc(rules.resources.labels[id])}</span><b>${stock}</b><small>日产 +${income} · 军工 −${use} · 净 ${net >= 0 ? '+' : '−'}${Math.abs(net)}${short ? ' · 军工缺口' : ''}</small></div>`;
    }).join('');
    const cards = fc.lines.map(st => {
      const def = production.lineDef(st.lineId);
      const recipeItems = resOrder.filter(r => (def.recipe[r] || 0) > 0);
      const recipeText = recipeItems.map(r => `${rules.resources.labels[r]} ×${def.recipe[r]}`).join(' + ') || '无资源配方';
      const consumeText = recipeItems.map(r => {
        const label = rules.resources.labels[r];
        const need = st.needed[r] || 0, use = st.consumption[r] || 0, short = st.shortage[r] || 0;
        if (short > 0) return `<span class="prod-short">${esc(label)} 缺 ${short}</span>`;
        return `${esc(label)} ${use}/${need}`;
      }).join(' · ') || '—';
      const canMinus = st.factories > 0, canPlus = unassigned > 0;
      const cls = ['prod-line'];
      if (st.factories <= 0) cls.push('is-idle');
      else if (st.halted) cls.push('is-halted');
      else if (st.hasShortage || st.coverage < 1 - 1e-9) cls.push('is-short');
      let reason;
      if (st.factories <= 0) reason = `未分配军用工厂：效率保持 / 回到基础 ${R.baseEfficiency}%，分配后按日 +${R.efficiencyGainPerDay}% 爬升。`;
      else if (st.halted) reason = '停摆：所需资源库存为 0，预计产出 0、不扣资源，效率不增长。';
      else if (st.hasShortage || st.coverage < 1 - 1e-9) reason = `资源不足：按库存覆盖 ${Math.round(st.coverage * 100)}% 缩减产出，有效效率上限压低至 ${st.efficiencyCap}%（基础上限 ${st.baseEfficiencyCap}%）。`;
      else if (st.efficiency >= st.efficiencyCap) reason = `效率已达上限 ${st.efficiencyCap}%（基础上限 ${R.baseEfficiencyCap}% ${outMult >= 0 ? '+' : '−'} ${Math.abs(Math.round(outMult * 100))}% 工厂产出修正，夹在 ${R.baseEfficiency}–${R.maxEfficiency}%）。`;
      else reason = `生产正常：日末效率 ${st.efficiency}% → ${st.projectedEfficiency}%（每日 +${R.efficiencyGainPerDay}%）；有效上限 ${st.efficiencyCap}%${st.needFactor !== 1 ? `，装甲造价系数 ×${st.needFactor.toFixed(2)}` : ''}。`;
      const plusTitle = canPlus ? `分配 1 座未分配军用工厂（剩余 ${unassigned}）` : '没有未分配的军用工厂：请从其他产线撤回或建造军用工厂';
      const minusTitle = canMinus ? '撤回 1 座军用工厂（保留当前效率；减到 0 立即重置为基础效率）' : '该产线没有可撤回的军用工厂';
      return `<div class="${cls.join(' ')}" data-prod-line="${esc(st.lineId)}" data-prod-factories="${st.factories}" data-prod-eff="${st.efficiency}" data-prod-cap="${st.efficiencyCap}" data-prod-output="${st.actualOutput}" data-prod-stock="${st.equipmentStock}">
        <div class="prod-line-head">
          <div><b>${esc(st.label)} <span class="p-tag">${esc(st.equipmentLabel)}</span></b><small>${esc(def.desc || '')}</small></div>
          <span class="p-tag ${st.factories > 0 ? 'is-cyan' : 'is-ink'}">工厂 ${st.factories} / ${totalMil}</span>
        </div>
        <div class="p-meter-row"><span>效率 ${st.efficiency}% / 上限 ${st.efficiencyCap}%</span><div class="p-meter is-cyan"><i style="width:${Math.max(0, Math.min(100, st.efficiency))}%"></i></div><b>${st.efficiency}%</b></div>
        <div class="prod-line-meta">
          <span>装备库存 <b>${st.equipmentStock}</b></span>
          <span>预计日产出 <b>${st.actualOutput}</b>${st.actualOutput !== st.desiredOutput ? ` / 潜在 ${st.desiredOutput}` : ''}</span>
          <span>单厂 ${st.outputPerFactory}/日</span>
          <span>累计 ${st.totalProduced}</span>
        </div>
        <small class="prod-recipe">配方：${esc(recipeText)}${st.needFactor !== 1 ? `（系数 ×${st.needFactor.toFixed(2)}）` : ''} · 预计消耗 ${consumeText} · 覆盖 ${Math.round(st.coverage * 100)}%</small>
        <small class="prod-reason">${esc(reason)}</small>
        <div class="prod-line-actions">
          <button class="p-btn law-btn" type="button" data-action="production-assign" data-line="${esc(st.lineId)}" data-delta="-1" data-focus-key="prod-minus:${esc(st.lineId)}"${canMinus ? '' : ' disabled'} title="${esc(minusTitle)}">−1 厂</button>
          <button class="p-btn p-btn-red law-btn" type="button" data-action="production-assign" data-line="${esc(st.lineId)}" data-delta="1" data-focus-key="prod-plus:${esc(st.lineId)}"${canPlus ? '' : ' disabled'} title="${esc(plusTitle)}">+1 厂</button>
          <button class="p-btn p-btn-ghost law-btn" type="button" data-action="production-assign" data-line="${esc(st.lineId)}" data-factories="0" data-focus-key="prod-clear:${esc(st.lineId)}"${canMinus ? '' : ' disabled'} title="撤回该产线全部工厂并立即重置效率为基础值">全部撤回</button>
        </div>
      </div>`;
    }).join('');
    const activeCount = fc.lines.filter(l => l.factories > 0).length;
    const shortNames = fc.lines.filter(l => l.factories > 0 && (l.halted || l.hasShortage || l.coverage < 1 - 1e-9)).map(l => l.label);
    const nameOf = id => (production.lineDef(id) || {}).label || id;
    const stockList = production.lineOrder.map(id => `<span class="prod-stock-item">${esc(nameOf(id))} <b>${(me.equipment && me.equipment[id]) || 0}</b></span>`).join('');
    return `<p class="p-lead">军用工厂可在 5 条装备产线间自由分配与撤回：每日产出 = 工厂数 × 单厂产出 × 效率 ×（1 + 工厂产出修正），按配方消耗国家战略资源；库存覆盖不足时按比例缩减产出，资源为 0 时停摆。效率从 ${R.baseEfficiency}% 起每日 +${R.efficiencyGainPerDay}%，上限 ${R.baseEfficiencyCap}% + 工厂产出修正（夹在 ${R.baseEfficiency}–${R.maxEfficiency}%，当前 ${production.baseEfficiencyCap(me)}%）；撤回全部工厂后重置为 ${R.baseEfficiency}%。</p>
      <p class="p-callout"><b>阶段 B4</b>已实装 5 条装备产线（步兵装备 / 支援装备 / 火炮 / 轻型装甲 / 运输车）、军用工厂分配/撤回、效率爬升与重置、资源配方消耗与停摆、装备共享库存。征兵模板、装备消耗与补员已在 B5 接入。</p>
      <div class="p-grid-3">
        <div class="p-stat"><span>军用工厂</span><b>${totalMil}</b><small>已分配 ${assigned} · 未分配 ${unassigned}</small></div>
        <div class="p-stat"><span>运行产线</span><b>${activeCount} / ${fc.lines.length}</b><small>${shortNames.length ? '受限：' + esc(shortNames.join('、')) : '全部正常'}</small></div>
        <div class="p-stat"><span>装备库存合计</span><b>${stockTotal}</b><small>累计产出 ${S.stats.equipmentProduced || 0}</small></div>
      </div>
      <div class="p-section" data-prod-resources><h3 class="p-section-title">资源平衡 <small>库存 · 当日产出与军工消耗（按产线顺序）</small></h3><div class="prod-res-grid">${resRows}</div></div>
      <div class="p-section" data-prod-lines><h3 class="p-section-title">装备产线 <small>5 条 · 分配 / 撤回军用工厂</small></h3>${cards}</div>
      <div class="p-section" data-prod-stocks><h3 class="p-section-title">装备库存 <small>国家共享 · 上限 ${R.maxEquipmentStock}</small></h3><div class="prod-stock-list">${stockList}</div></div>
      <p class="p-lock">阶段 B4 已接入：军用工厂分配/撤回、5 条产线效率与上限、资源配方覆盖/停摆与装备库存；征兵模板、装备消耗与补员已在 B5 接入，战斗力加成在 B6/B7 消费。</p>`;
  }

  /* ── B5 征兵、师模板与部署面板 ─────────────────────────────── */
  function equipmentText(equip, compact) {
    const parts = [];
    for (const k of recruitment.EQUIP_KEYS) {
      const n = Number(equip && equip[k]) || 0;
      if (n > 0) parts.push(`${rules.production.lines[k].label} ×${n}`);
    }
    return parts.join(compact ? ' / ' : ' · ') || '无';
  }
  function equipmentSummary(equip, stats) {
    const parts = [];
    for (const k of recruitment.EQUIP_KEYS) {
      const need = stats.equipment[k] || 0;
      if (need > 0) parts.push(`${rules.production.lines[k].label} ${(equip && equip[k]) || 0}/${need}`);
    }
    return parts.join(' · ') || '无';
  }
  function templateComposition(tpl) {
    const count = arr => arr.reduce((m, id) => { m[id] = (m[id] || 0) + 1; return m; }, {});
    const bc = count(tpl.battalions), sc = count(tpl.supports);
    const b = rules.recruitment.battalionOrder.filter(id => bc[id]).map(id => `${recruitment.battalionDef(id).label} ×${bc[id]}`);
    const s = rules.recruitment.supportOrder.filter(id => sc[id]).map(id => `${recruitment.supportDef(id).label} ×${sc[id]}`);
    return { battalions: b.join(' + ') || '无', supports: s.join(' + ') || '无' };
  }
  function templateStatsHtml(stats) {
    const rows = [
      ['组织度', stats.org], ['兵力上限', stats.hp], ['软攻', stats.softAttack], ['硬攻', stats.hardAttack],
      ['防御', stats.defense], ['突破', stats.breakthrough], ['装甲 / 穿深', `${stats.armor} / ${stats.piercing}`],
      ['速度', stats.speed], ['宽度', stats.width], ['补给', stats.supply],
      ['人力', stats.manpower], ['训练', `${stats.trainingDays} 日`]
    ];
    return `<div class="tpl-stats">${rows.map(([k, v]) => `<span><small>${esc(k)}</small><b>${esc(String(v))}</b></span>`).join('')}</div>`;
  }
  function templateArraysFromEdit(edit) {
    const battalions = [], supports = [];
    for (const id of rules.recruitment.battalionOrder) for (let i = 0; i < (edit.battalions[id] || 0); i++) battalions.push(id);
    for (const id of rules.recruitment.supportOrder) for (let i = 0; i < (edit.supports[id] || 0); i++) supports.push(id);
    return { battalions, supports };
  }
  function renderTemplateEditor(S, me) {
    const ed = state.templateEdit;
    if (!ed) return '';
    const arrays = templateArraysFromEdit(ed);
    const battalions = arrays.battalions, supports = arrays.supports;
    const stats = recruitment.previewTemplate(me, battalions, supports);
    const totalB = battalions.length, totalS = supports.length;
    const status = recruitment.saveStatus(S, me.id, { templateId: ed.templateId, name: ed.name, battalions, supports });
    const unitRow = (kind, id, label, desc, count, total, max) => {
      const decKey = `tpl-unit:${kind}:${id}:-1`, incKey = `tpl-unit:${kind}:${id}:1`;
      return `<div class="tpl-unit-row" data-tpl-unit="${esc(id)}"><div><b>${esc(label)}</b><small>${esc(desc)}</small></div>
        <div class="tpl-unit-ctl">
          <button class="p-btn p-btn-ghost law-btn" type="button" data-action="template-unit" data-kind="${kind}" data-unit="${esc(id)}" data-delta="-1" data-focus-key="${esc(decKey)}"${count > 0 ? '' : ' disabled'} title="${count > 0 ? '移除 1 个' : '数量为 0'}">−</button>
          <b>${count}</b>
          <button class="p-btn p-btn-red law-btn" type="button" data-action="template-unit" data-kind="${kind}" data-unit="${esc(id)}" data-delta="1" data-focus-key="${esc(incKey)}"${total < max ? '' : ' disabled'} title="${total < max ? '增加 1 个' : `已达上限 ${max}`}">+</button>
        </div></div>`;
    };
    const bRows = rules.recruitment.battalionOrder.map(id => {
      const u = recruitment.battalionDef(id);
      return unitRow('battalion', id, u.label, `宽度 ${u.width} · 人力 ${u.manpower} · 装备 ${equipmentText(u.equipment, true)} · 训练 ${u.trainDays} 日`, ed.battalions[id] || 0, totalB, rules.recruitment.maxBattalions);
    }).join('');
    const sRows = rules.recruitment.supportOrder.map(id => {
      const s = recruitment.supportDef(id);
      return unitRow('support', id, s.label, `人力 ${s.manpower} · 装备 ${equipmentText(s.equipment, true)} · 训练 ${s.trainDays} 日`, ed.supports[id] || 0, totalS, rules.recruitment.maxSupports);
    }).join('');
    const saveTitle = status.available ? status.reason : `不可保存：${status.reason}`;
    const saveBtn = status.available
      ? `<button class="p-btn p-btn-red law-btn" type="button" data-action="template-save" data-focus-key="template-save" title="${esc(saveTitle)}">保存为新版本（v${status.version}）</button>`
      : `<button class="p-btn law-btn" type="button" disabled data-focus-key="template-save" title="${esc(saveTitle)}">保存为新版本 · 不可用</button>`;
    const comp = templateComposition({ battalions, supports });
    return `<div class="tpl-editor" data-template-editor>
      <div class="tpl-editor-head"><b>${ed.templateId ? `编辑模板「${esc(ed.templateId)}」` : '新建师模板'}</b><span class="p-tag is-amber">草稿 · 尚未保存</span></div>
      <div class="field-group"><label class="field-head" for="templateNameInput"><h3>模板名称</h3><span>1–24 字符</span></label><input id="templateNameInput" class="text-input" type="text" maxlength="24" value="${esc(ed.name)}" data-focus-key="templateNameInput" autocomplete="off" spellcheck="false" aria-label="模板名称"></div>
      <div class="tpl-edit-sub">战斗营 <small>${totalB} / ${rules.recruitment.maxBattalions}（至少 1 个）</small></div>
      ${bRows}
      <div class="tpl-edit-sub">支援连 <small>${totalS} / ${rules.recruitment.maxSupports}（不占战斗宽度）</small></div>
      ${sRows}
      <div class="tpl-preview"><b>实时预览</b>${stats ? templateStatsHtml(stats) + `<div class="tpl-tags"><span class="p-tag">战斗营：${esc(comp.battalions)}</span><span class="p-tag">支援连：${esc(comp.supports)}</span></div><small class="tpl-req">装备需求：${esc(equipmentText(stats.equipment))}</small>` : '<p class="p-lead" style="margin:0">编制不合法：至少 1 个战斗营。</p>'}</div>
      <p class="p-note">${esc(status.reason)}</p>
      <div class="p-actions">${saveBtn}<button class="p-btn p-btn-ghost" type="button" data-action="template-edit-cancel" data-focus-key="template-cancel">取消编辑</button></div>
    </div>`;
  }
  function renderTemplateCard(S, me, latest, versions) {
    const stats = recruitment.templateStats(me, latest);
    if (!stats) return '';
    const comp = templateComposition(latest);
    const older = versions.filter(t => t.version < latest.version).map(t => `v${t.version}`).join('、');
    return `<div class="tpl-card" data-template-card="${esc(latest.id)}" data-template-version="${latest.version}">
      <div class="tpl-card-head"><b>${esc(latest.name)}</b><span class="p-tag is-cyan">v${latest.version} 最新</span><button class="p-btn p-btn-ghost law-btn" type="button" data-action="template-edit" data-template="${esc(latest.id)}" data-focus-key="tpl-edit:${esc(latest.id)}" title="基于 v${latest.version} 编辑并保存为新版本">编辑为新版本</button></div>
      <div class="tpl-tags"><span class="p-tag">营：${esc(comp.battalions)}</span><span class="p-tag">连：${esc(comp.supports)}</span></div>
      ${templateStatsHtml(stats)}
      <small class="tpl-req">装备需求：${esc(equipmentText(stats.equipment))}${older ? ` · 历史版本 ${esc(older)}` : ''}</small>
    </div>`;
  }
  function renderRecruitmentPanel() {
    if (!state.sim || !recruitment) return '';
    const S = state.sim, me = S.countries[0];
    const RC = rules.recruitment;
    const latestList = [];
    const byTplId = new Map();
    for (const t of me.templates) {
      if (!byTplId.has(t.id)) byTplId.set(t.id, []);
      byTplId.get(t.id).push(t);
    }
    for (const [id, list] of byTplId) {
      list.sort((a, b) => a.version - b.version);
      latestList.push({ latest: list[list.length - 1], versions: list });
    }
    const templateIds = latestList.map(x => x.latest.id);
    if (!state.trainingTemplateId || !templateIds.includes(state.trainingTemplateId)) state.trainingTemplateId = templateIds[0] || null;
    let count = Number.isInteger(state.trainingCount) ? state.trainingCount : 1;
    count = Math.max(1, Math.min(RC.maxTrainingPerOrder, count));
    state.trainingCount = count;
    const reachable = recruitment.reachableProvinces(S, me.id);
    if (!state.trainingTargetId || !reachable.includes(state.trainingTargetId)) state.trainingTargetId = reachable[0] || null;
    const cards = latestList.map(x => renderTemplateCard(S, me, x.latest, x.versions)).join('');
    const editor = renderTemplateEditor(S, me);
    const templateOptions = latestList.map(x => `<option value="${esc(x.latest.id)}"${x.latest.id === state.trainingTemplateId ? ' selected' : ''}>${esc(x.latest.name)}（v${x.latest.version} · ${x.latest.battalions.length} 营 ${x.latest.supports.length} 连 · 人力 ${recruitment.templateStats(me, x.latest).manpower}）</option>`).join('');
    const countMax = Math.min(5, RC.maxTrainingPerOrder);
    const countOptions = Array.from({ length: countMax }, (_, i) => i + 1).map(n => `<option value="${n}"${n === count ? ' selected' : ''}>${n}</option>`).join('');
    const provinceName = id => { const p = S.provinces.find(x => x.id === id); return p ? p.name : id; };
    const targetOptions = reachable.map(id => `<option value="${esc(id)}"${id === state.trainingTargetId ? ' selected' : ''}>${esc(provinceName(id))}${id === me.capital ? '（首都）' : ''}</option>`).join('');
    const disconnected = S.provinces.filter(p => p.controller === me.id && !reachable.includes(p.id)).length;
    const trStatus = recruitment.trainingStatus(S, me.id, state.trainingTemplateId, count, state.trainingTargetId);
    const enqueueTitle = trStatus.available ? trStatus.reason : `不可征召：${trStatus.reason}`;
    const enqueueBtn = trStatus.available
      ? `<button class="p-btn p-btn-red law-btn" type="button" data-action="training-enqueue" data-focus-key="training-enqueue" title="${esc(enqueueTitle)}">开始训练（${trStatus.manpowerRequired} 人力）</button>`
      : `<button class="p-btn law-btn" type="button" disabled data-focus-key="training-enqueue" title="${esc(enqueueTitle)}">开始训练 · 不可用</button>`;
    const queueRows = me.training.queue.length ? me.training.queue.map(item => {
      const tpl = recruitment.findTemplate(me, item.templateId, item.templateVersion);
      const stats = recruitment.templateStats(me, tpl);
      const pct = Math.min(100, Math.floor(item.progress / item.trainingDays * 100 + 1e-9));
      const fillParts = [];
      if (stats) {
        for (const k of recruitment.EQUIP_KEYS) {
          const need = (stats.equipment[k] || 0) * item.count;
          if (need > 0) fillParts.push(`${rules.production.lines[k].label} ${item.equipmentFilled[k] || 0}/${need}`);
        }
      }
      return `<div class="train-row" data-training-row="${esc(item.id)}" data-training-progress="${item.progress}" data-training-days="${item.trainingDays}">
        <div class="train-head"><b>${esc(tpl ? tpl.name : item.templateId)} v${item.templateVersion} × ${item.count}</b><span class="p-tag is-amber">训练中</span></div>
        <div class="p-meter-row"><div class="p-meter is-amber"><i style="width:${pct}%"></i></div><b>${item.progress}/${item.trainingDays} 日</b></div>
        <small class="train-meta">训练进度 ${pct}% · 预留人力 ${item.manpowerReserved} · 部署目标 ${esc(provinceName(item.targetProvinceId))}</small>
        <small class="train-fill">装备配发（按库存填充，队列优先）：${esc(fillParts.join(' · ') || '无')}</small>
        <div class="p-actions"><button class="p-btn law-btn" type="button" data-action="training-cancel" data-training="${esc(item.id)}" data-focus-key="training-cancel:${esc(item.id)}" title="取消训练：返还 50% 预留人力，已配发装备退回库存">取消训练</button></div>
      </div>`;
    }).join('') : '<p class="p-lead" style="margin:0">训练队列为空：选择模板、数量与部署目标后点击「开始训练」。</p>';
    const divisionRows = me.divisions.map(d => {
      const st = recruitment.divisionStatus(me, d);
      if (!st) return '';
      const tpl = st.template, stats = st.stats;
      const prov = S.provinces.find(p => p.id === d.provinceId);
      const tags = `<span class="p-tag ${st.isFull ? 'is-cyan' : 'is-amber'}">${st.isFull ? '满编' : `缺编 ${st.strength}%`}</span>` +
        (st.canUpgrade ? `<span class="p-tag is-red">新版本 v${st.latest.version}</span>` : `<span class="p-tag">最新模板 v${d.templateVersion}</span>`);
      let upBlock = '';
      if (st.canUpgrade) {
        const up = st.upgrade;
        const upTitle = up.available ? up.reason : `不可升级：${up.reason}`;
        const upBtn = up.available
          ? `<button class="p-btn p-btn-red law-btn" type="button" data-action="division-upgrade" data-division="${esc(d.id)}" data-focus-key="div-upgrade:${esc(d.id)}" title="${esc(upTitle)}">升级至 v${st.latest.version}</button>`
          : `<button class="p-btn law-btn" type="button" disabled data-action="division-upgrade" data-division="${esc(d.id)}" data-focus-key="div-upgrade:${esc(d.id)}" title="${esc(upTitle)}">升级 · 不可用</button>`;
        upBlock = `<div class="p-actions">${upBtn}<small class="div-up-note">消耗装备 ${esc(equipmentText(up.extraEquipment))}${up.extraManpower > 0 ? ` · 人力 ${up.extraManpower}` : ''}；组织度 ${d.org} → ${up.orgPenalty}</small></div>`;
      }
      return `<div class="div-row" data-division-row="${esc(d.id)}" data-div-template="${esc(d.templateId)}" data-div-version="${d.templateVersion}" data-div-strength="${st.strength}" data-div-org="${d.org}">
        <div class="div-head"><b>${esc(d.name)} <span class="p-tag">${esc(tpl.name)} v${d.templateVersion}</span></b>${tags}</div>
        <div class="p-meter-row"><div class="p-meter is-cyan"><i style="width:${Math.max(0, Math.min(100, st.strength))}%"></i></div><b>${st.strength}%</b></div>
        <small class="div-meta">驻地 ${esc(prov ? prov.name : d.provinceId)} · 兵力 ${d.manpower}/${stats.manpower} · 组织度 ${d.org}/${st.maxOrg} · 装备比例 ${Math.round(st.equipmentRatio * 100)}%</small>
        <small class="div-meta">装备：${esc(equipmentSummary(d.equipment, stats))}</small>
        ${upBlock}
      </div>`;
    }).join('') || '<p class="p-lead" style="margin:0">暂无现役师。</p>';
    const avgStrength = me.divisions.length ? Math.round(me.divisions.reduce((s, d) => { const st = recruitment.divisionStatus(me, d); return s + (st ? st.strength : 0); }, 0) / me.divisions.length * 10) / 10 : 0;
    const nextEta = me.training.queue.length ? Math.min(...me.training.queue.map(i => Math.max(0, i.trainingDays - i.progress))) : 0;
    const eqStock = recruitment.EQUIP_KEYS.map(k => `${rules.production.lines[k].label} ${me.equipment[k] || 0}`).join(' · ');
    const mods = politics.combinedModifiers(me);
    const manpowerRatio = mods.manpowerRatio || 0, manpowerMult = mods.manpowerRatioMult || 0;
    return `<p class="p-lead">师模板由 4 种战斗营与 3 种支援连组成，定义不可变版本；属性（组织度/软攻/硬攻/防御/突破/装甲/穿深/速度/宽度/补给/人力/训练日/装备需求）统一由规则模块按模板版本、科技与法案派生，UI 不另算。征兵立即从人力池扣除人力进入训练队列，装备按队列顺序从库存配发，训练完成后在陆地连通可达的己方省区部署；现役师每日自动补员并恢复组织度。</p>
      <p class="p-callout"><b>阶段 B5</b>已实装师模板编辑与版本、人力池（控制省区 × ${RC.populationPerProvince} 人口 × 征兵法案比例 × 意识形态倍率）、征召/训练队列、装备配发、陆地连通部署、现役师补员与模板升级。战损、移动与战斗消耗由 B6/B7 接入。</p>
      <div class="p-grid-3">
        <div class="p-stat"><span>可用人力</span><b>${me.manpower}</b><small>上限 ${me.manpowerMax} · 比例 ${(manpowerRatio * 100).toFixed(1)}%${manpowerMult ? ` ×${(1 + manpowerMult).toFixed(2)}` : ''}</small></div>
        <div class="p-stat"><span>现役师</span><b>${me.divisions.length}</b><small>平均满编 ${avgStrength}% · 待编 ${me.divisions.filter(d => !d.armyId).length}</small></div>
        <div class="p-stat"><span>训练队列</span><b>${me.training.queue.length} / ${RC.maxQueueLength}</b><small>${me.training.queue.length ? `最近项还需 ${nextEta} 日` : '空闲'}</small></div>
      </div>
      <p class="p-note">国家装备库存：${esc(eqStock)}（军工生产入库；训练配发/补员/升级消耗；补给不足会降低补员/恢复与战斗输出，见 B8 补给面板）。</p>
      <div class="p-section" data-template-section><h3 class="p-section-title">师模板 <small>不可变版本 · 属性实时预览</small></h3>
        <div class="p-actions"><button class="p-btn p-btn-red law-btn" type="button" data-action="template-new" data-focus-key="tpl-new" title="新建一个自定义师模板">新建模板</button></div>
        ${editor}
        ${cards}
      </div>
      <div class="p-section" data-training-section><h3 class="p-section-title">征召与训练 <small>消耗人力 · 队列优先配发装备 · 训练完成部署</small></h3>
        <div class="train-form">
          <div class="train-form-grid">
            <label for="trainingTemplate"><span>模板</span><select id="trainingTemplate" class="text-input build-select" data-focus-key="trainingTemplate" aria-label="选择训练模板">${templateOptions}</select></label>
            <label for="trainingCount"><span>数量</span><select id="trainingCount" class="text-input build-select" data-focus-key="trainingCount" aria-label="选择征召数量">${countOptions}</select></label>
            <label for="trainingTarget"><span>部署省区</span><select id="trainingTarget" class="text-input build-select" data-focus-key="trainingTarget" aria-label="选择部署省区">${targetOptions}</select></label>
          </div>
          <p class="p-note">${esc(trStatus.available ? trStatus.reason : `不可征召：${trStatus.reason}`)}${disconnected ? `；另有 ${disconnected} 个己方省区与首都不连通，无法作为部署目标。` : ''}</p>
          <div class="p-actions">${enqueueBtn}</div>
        </div>
        <div class="train-queue" data-training-queue>${queueRows}</div>
      </div>
      <div class="p-section" data-divisions-section><h3 class="p-section-title">现役师 <small>${me.divisions.length} 个师 · 自动补员与组织度恢复</small></h3>${divisionRows}</div>
      <p class="p-lock">阶段 B5 已接入：模板编辑/保存新版本、人力池与征兵法案联动、训练队列与装备配发、陆地连通部署、现役师补员与组织度恢复、模板升级；师移动、战斗损耗与补给限制在 B6–B8 接入。</p>`;
  }

  /* ── B6 集团军与作战计划面板 ─────────────────────────────── */
  function renderOperationsPanel() {
    if (!state.sim || !operations) return '';
    const S = state.sim, me = S.countries[0];
    if (!Array.isArray(me.armies) || !me.armies.length) return '<p class="p-lead">尚无集团军。</p>';
    if (!me.armies.some(a => a.id === state.selectedArmy)) {
      state.selectedArmy = me.armies[0].id;
      const first = me.divisions.find(d => d.armyId === state.selectedArmy) || null;
      state.selectedDivision = first ? first.id : null;
    }
    const army = me.armies.find(a => a.id === state.selectedArmy);
    const info = operations.planInfo(S, me, army);
    if (state.opsEditArmy !== army.id) {
      state.opsEditArmy = army.id;
      state.opsRenameName = army.name;
      state.opsTargets = info.targets.slice();
    }
    const byNum = (a, b) => a.id.localeCompare(b.id, 'en', { numeric: true });
    const neighbors = operations.neighboringCountries(S, me.id);
    const front = army.front;
    let candidates = [];
    if (front) {
      const frontSet = new Set(front.provinceIds);
      candidates = S.provinces.filter(p => p.controller === front.enemyCountryId && (p.adjacent || []).some(nb => frontSet.has(nb))).sort(byNum);
      const candSet = new Set(candidates.map(p => p.id));
      state.opsTargets = state.opsTargets.filter(id => candSet.has(id));
    } else state.opsTargets = [];
    const enemyCountry = front ? S.countries.find(c => c.id === front.enemyCountryId) : null;
    const armyCards = me.armies.map((a, i) => {
      const ai = operations.planInfo(S, me, a);
      const sel = a.id === army.id;
      const enemy = a.front ? (S.countries.find(c => c.id === a.front.enemyCountryId) || {}).name || a.front.enemyCountryId : null;
      const planTag = ai.plan ? `<span class="p-tag ${ai.status === 'executing' ? 'is-cyan' : ai.status === 'paused' ? 'is-amber' : 'is-ink'}">${esc(opsStatusLabel(ai.status))} ${ai.readiness}/${ai.maxReadiness}</span>` : '<span class="p-tag">未设计划</span>';
      const supTag = ai.supplyRatio < 0.999 ? `<span class="p-tag ${ai.supplyRatio < (rules.supply ? rules.supply.planBlockRatio : 0.3) ? 'is-red' : 'is-amber'}">补给 ${Math.round(ai.supplyRatio * 100)}%</span>` : '';
      return `<button type="button" class="ops-army-row${sel ? ' is-selected' : ''}" data-action="ops-select-army" data-army="${esc(a.id)}" data-focus-key="ops-select:${esc(a.id)}" aria-pressed="${sel}" title="选择 ${esc(a.name)}">
        <span class="ops-army-code">A${i + 1}</span>
        <span class="ops-army-txt"><b>${esc(a.name)} ${a.front ? `<span class="p-tag is-amber">前线对${esc(enemy)}</span>` : '<span class="p-tag">未设前线</span>'} ${planTag} ${supTag}</b><small>${ai.divisionCount} 个师 · 战力 ${ai.power}</small></span>
      </button>`;
    }).join('');
    const divRows = me.divisions.map(d => {
      const st = recruitment.divisionStatus(me, d);
      const a = me.armies.find(x => x.id === d.armyId);
      const inArmy = d.armyId === army.id;
      const supTag = supplyTagHtml(S, me, d);
      return `<div class="ops-div-row" data-ops-division="${esc(d.id)}"><div><b>${esc(d.name)}${a ? '' : ' <span class="p-tag">待编</span>'} ${supTag}</b><small>${esc(provinceNameOf(d.provinceId))} · 满编 ${st ? st.strength : 0}% · 组织 ${d.org}/${st ? st.maxOrg : 0} · ${a ? esc(a.name) : '待编'}${d.order ? ` · ${d.order.type === 'move' ? '移动中' : '待进攻'}` : ''}</small></div>
        <button class="p-btn ${inArmy ? '' : 'p-btn-red'} law-btn" type="button" data-action="${inArmy ? 'ops-unassign-division' : 'ops-assign-division'}" data-division="${esc(d.id)}" data-focus-key="ops-div:${esc(d.id)}" title="${inArmy ? '从本集团军调出（待编）' : `编入${esc(army.name)}`}">${inArmy ? '调出' : '编入本军'}</button></div>`;
    }).join('') || '<p class="p-lead" style="margin:0">暂无现役师。</p>';
    const neighborRows = neighbors.length ? neighbors.map(nb => {
      const isCur = !!front && front.enemyCountryId === nb.countryId;
      const nc = S.countries.find(c => c.id === nb.countryId);
      const warTag = nc && nc.capitulated ? '<span class="p-tag">已投降</span>' : me.atWar && nc && nc.atWar ? '<span class="p-tag is-red">交战中</span>' : '';
      return `<div class="ops-row"><div><b>${esc(nb.name)} <span class="p-tag">${nb.provinceIds.length} 个边界省区</span> ${warTag}</b><small>己方边界：${esc(nb.provinceIds.map(provinceNameOf).join('、'))}</small></div>
        <button class="p-btn ${isCur ? '' : 'p-btn-red'} law-btn" type="button" data-action="ops-set-front" data-enemy="${esc(nb.countryId)}" data-focus-key="ops-front:${esc(nb.countryId)}" title="${isCur ? '已设为本军前线' : `沿${esc(nb.name)}边界设防并自动铺开师`}">${isCur ? '已设前线' : '设为前线'}</button></div>`;
    }).join('') : '<p class="p-lead" style="margin:0">当前没有与任何国家接壤的己方控制省区。</p>';
    const warRows = neighbors.length ? neighbors.map(nb => {
      const nc = S.countries.find(c => c.id === nb.countryId);
      const cap = !!(nc && nc.capitulated);
      const atWar = !!(me.atWar && nc && nc.atWar && !cap);
      const statusTag = cap ? '<span class="p-tag">已投降</span>' : atWar ? '<span class="p-tag is-red">交战中</span>' : '<span class="p-tag">未宣战</span>';
      const btn = (!cap && !atWar)
        ? `<button class="p-btn p-btn-red law-btn" type="button" data-action="ops-declare-war" data-enemy="${esc(nb.countryId)}" data-focus-key="ops-war:${esc(nb.countryId)}" title="向${esc(nb.name)}宣战（B7 最小宣战入口；完整外交在 B9/C2）">宣战</button>`
        : `<span class="p-tag ${atWar ? 'is-red' : ''}">${cap ? '已投降' : '交战中'}</span>`;
      return `<div class="ops-row"><div><b>${esc(nb.name)} ${statusTag}</b><small>${cap ? '该国已投降，无法宣战' : atWar ? '可对邻国控制省区右键进攻或执行进攻线' : '宣战后才能越境进攻与占领（右键敌省或执行进攻线）'}</small></div>${btn}</div>`;
    }).join('') : '<p class="p-lead" style="margin:0">当前没有接壤国家可宣战。</p>';
    const vpInfo = combat ? combat.vpStats(S, me.id) : null;
    const myBattles = (S.battles || []).filter(b => b.attackerCountryId === me.id || b.defenderCountryId === me.id);
    const warBattles = myBattles.length ? myBattles.map(b => {
      const prov = S.provinces.find(p => p.id === b.provinceId);
      const atk = S.countries.find(c => c.id === b.attackerCountryId);
      const def = S.countries.find(c => c.id === b.defenderCountryId);
      const binfo = combat ? combat.battleInfo(S, b) : null;
      const actA = binfo ? binfo.attackerActive.length : 0;
      const actD = binfo ? binfo.defenderActive.length : 0;
      return `<div class="battle-row" data-battle-province="${esc(b.provinceId)}"><div><b>${esc(prov ? prov.name : b.provinceId)} <span class="p-tag">${esc(TERRAIN[prov ? prov.terrain : 'plains'] || '')} · 宽 ${b.width}</span></b><small>${esc(atk ? atk.name : b.attackerCountryId)} 参战 ${actA}/${(b.attackerDivisions || []).length} 师 vs ${esc(def ? def.name : b.defenderCountryId)} 参战 ${actD}/${(b.defenderDivisions || []).length} 师 · 已战 ${b.hours} 小时 · 伤亡 ${b.attackerCasualties}/${b.defenderCasualties} · 装备损失 ${b.attackerEquipmentLost}/${b.defenderEquipmentLost}</small></div><button class="p-btn law-btn" type="button" data-action="ops-focus-battle" data-province="${esc(b.provinceId)}" data-focus-key="ops-battle:${esc(b.provinceId)}" title="在地图上选中该省区">定位</button></div>`;
    }).join('') : '<p class="p-lead" style="margin:0">当前没有进行中的战斗；宣战后右键邻接敌省即可发起进攻（无防守省区将直接占领）。</p>';
    const candidateRows = front
      ? (candidates.length ? `<div class="ops-target-grid">${candidates.map(p => {
        const on = state.opsTargets.includes(p.id);
        return `<button type="button" class="ops-target${on ? ' is-on' : ''}" data-action="ops-toggle-target" data-province="${esc(p.id)}" data-focus-key="ops-target:${esc(p.id)}" aria-pressed="${on}" title="切换进攻线目标：${esc(p.name)}"><b>${esc(p.name)}</b><small>${esc(TERRAIN[p.terrain] || p.terrain)} · 邻接前线</small></button>`;
      }).join('')}</div>` : '<p class="p-lead" style="margin:0">前线目标国没有与前线省区相邻的省区。</p>')
      : '<p class="p-lead" style="margin:0">请先设定前线，再选择进攻线目标。</p>';
    const lineStatus = front ? operations.offensiveStatus(S, me.id, army.id, state.opsTargets) : { available: false, reason: '请先设定前线' };
    const lineTitle = lineStatus.available ? lineStatus.reason : `不可设定：${lineStatus.reason}`;
    const lineBtn = lineStatus.available
      ? `<button class="p-btn p-btn-red law-btn" type="button" data-action="ops-set-line" data-focus-key="ops-set-line" title="${esc(lineTitle)}">设定进攻线（${state.opsTargets.length} 目标）</button>`
      : `<button class="p-btn law-btn" type="button" disabled data-focus-key="ops-set-line" title="${esc(lineTitle)}">设定进攻线 · 不可用</button>`;
    const pct = info.plan ? Math.min(100, Math.round(info.readiness / Math.max(1, info.maxReadiness) * 100)) : 0;
    const statusText = info.status === 'none' ? '未设计划'
      : info.status === 'preparing' ? `准备中 ${info.readiness}/${info.threshold}（上限 ${info.maxReadiness}）`
      : info.status === 'executing' ? `执行中 ${info.readiness}/${info.threshold}${info.blockedReason ? ' · 受阻' : ''}`
      : `已暂停 ${info.readiness}/${info.threshold}`;
    let planBtns;
    if (info.status === 'executing') {
      planBtns = `<button class="p-btn law-btn" type="button" data-action="ops-pause-plan" data-focus-key="ops-pause-plan" title="暂停计划并撤回计划命令">暂停计划</button><button class="p-btn p-btn-ghost law-btn" type="button" data-action="ops-cancel-plan" data-focus-key="ops-cancel-plan" title="取消计划并撤回计划命令">取消计划</button>`;
    } else {
      const startDisabled = !info.canStart;
      const label = info.status === 'paused' ? '恢复执行' : '开始执行';
      planBtns = `<button class="p-btn p-btn-red law-btn" type="button" data-action="ops-start-plan" data-focus-key="ops-start-plan"${startDisabled ? ' disabled' : ''} title="${esc(info.startReason)}">${label}${startDisabled ? ' · 不可用' : ''}</button><button class="p-btn p-btn-ghost law-btn" type="button" data-action="ops-cancel-plan" data-focus-key="ops-cancel-plan"${info.plan ? '' : ' disabled'} title="${info.plan ? '取消计划并撤回计划命令' : '尚无进攻计划'}">取消计划</button>`;
    }
    const frontNames = front ? front.provinceIds.map(provinceNameOf).join('、') : '';
    const existingTargets = info.targets.length ? info.targets.map(provinceNameOf).join('、') : '未设定';
    return `${me.capitulated ? '<p class="p-callout"><b>已投降</b>本国已投降，无法继续下达命令；可查看战局与其余国家行动。</p>' : ''}
      <p class="p-lead">为集团军设定前线（己方控制省区与邻国控制省区的边界）后，师会按最少占用自动向前线省区开拔；为已设前线的集团军选择相邻敌省作为进攻线目标，计划进入准备态并按小时累积准备度（上限受学说 planningBonus 影响，速率受侦察/工兵支援连影响）。向邻国宣战后，执行计划或右键敌对省区即可越境进攻：战斗每小时按地形宽度选出参战师（超出为预备队），计入地形/要塞防御与装甲/穿深优势，对组织度、人力与装备造成伤害；守方组织度耗尽会撤往相邻己方省区（无退路则被歼灭），攻方组织度耗尽则停止进攻。</p>
      <p class="p-callout"><b>阶段 B7–B10</b>已实装最小宣战入口、省区战斗（宽度/预备队、地形/要塞/装甲修正、每小时组织度/人力/装备伤害）、撤退/歼灭、攻方耗尽、无防守直接占领、胜利点追踪与投降（首都失守且失去胜利点 ≥ 70%，或无可战师且人力耗尽）；B8 补给与包围、B9 原创事件链/每日 AI/胜负结算与 B10 存档/教程均已接入；完整外交关系/阵营/通行权/贸易/和会仍属 C2。</p>
      <div class="p-grid-3">
        <div class="p-stat"><span>集团军</span><b>${me.armies.length} / ${rules.operations.maxArmies}</b><small>已选 ${esc(army.name)}</small></div>
        <div class="p-stat"><span>本军实力</span><b>${info.divisionCount} 个师</b><small>战力 ${info.power} · 待编 ${me.divisions.filter(d => !d.armyId).length}</small></div>
        <div class="p-stat"><span>准备度</span><b>${info.plan ? `${info.readiness} / ${info.maxReadiness}` : '—'}</b><small>${esc(statusText)}</small></div>
      </div>
      <div class="p-note">当前时间：${esc(politics.dateLabel(S.clock))} ${esc(politics.timeLabel(S.clock))} · ${me.capitulated ? '已投降' : me.atWar ? '处于战争状态（可越境进攻）' : '未宣战（先在下方宣战才能越境进攻）'} · 胜利点 ${vpInfo ? Math.max(0, vpInfo.totalVp - vpInfo.lostVp) : 0}/${vpInfo ? vpInfo.totalVp : 0}${vpInfo && vpInfo.capitalLost ? '（首都失守）' : ''} · 前线目标：${front ? `${esc(enemyCountry ? enemyCountry.name : front.enemyCountryId)}（${esc(frontNames)}）` : '未设置'}</div>
      <div class="p-section" data-ops-war><h3 class="p-section-title">宣战与战争状态 <small>B7 最小宣战入口 · 完整外交在 B9/C2</small></h3>
        <div class="ops-war-actions">${warRows}</div>
      </div>
      <div class="p-section" data-ops-armies><h3 class="p-section-title">集团军 <small>选中 / 新建 / 改名</small></h3>
        <div class="ops-army-grid">${armyCards}</div>
        <div class="ops-inline-form">
          <label for="opsArmyName"><span>改名</span><input id="opsArmyName" class="text-input" type="text" maxlength="${rules.operations.maxArmyNameLength}" value="${esc(state.opsRenameName)}" data-focus-key="opsArmyName" autocomplete="off" spellcheck="false" aria-label="选中集团军名称"></label>
          <button class="p-btn law-btn" type="button" data-action="ops-rename-army" data-focus-key="ops-rename" title="重命名选中的集团军">保存名称</button>
        </div>
        <div class="ops-inline-form">
          <label for="opsNewArmyName"><span>新建</span><input id="opsNewArmyName" class="text-input" type="text" maxlength="${rules.operations.maxArmyNameLength}" value="${esc(state.opsNewArmyName)}" data-focus-key="opsNewArmyName" autocomplete="off" spellcheck="false" aria-label="新集团军名称"></label>
          <button class="p-btn p-btn-red law-btn" type="button" data-action="ops-create-army" data-focus-key="ops-create" title="新建一个集团军">新建集团军</button>
        </div>
      </div>
      <div class="p-section" data-ops-divisions><h3 class="p-section-title">师编组 <small>编入「${esc(army.name)}」或调出为待编</small></h3>${divRows}</div>
      <div class="p-section" data-ops-front><h3 class="p-section-title">前线 <small>己方控制省区 × 邻国控制省区边界</small></h3>
        ${front ? `<p class="p-note">当前前线：${esc(enemyCountry ? enemyCountry.name : front.enemyCountryId)} · ${esc(frontNames)}</p><div class="p-actions"><button class="p-btn p-btn-ghost law-btn" type="button" data-action="ops-clear-front" data-focus-key="ops-clear-front" title="清除前线与进攻计划并取消相关命令">清除前线</button></div>` : ''}
        ${neighborRows}
      </div>
      <div class="p-section" data-ops-battles><h3 class="p-section-title">进行中的战斗 <small>B7 每小时结算 · 宽度/预备队/地形/要塞/装甲</small></h3>
        <div class="battle-list">${warBattles}</div>
      </div>
      <div class="p-section" data-ops-line><h3 class="p-section-title">进攻线与准备度 <small>${front ? `目标国：${esc(enemyCountry ? enemyCountry.name : front.enemyCountryId)}` : '需先设前线'}</small></h3>
        ${candidateRows}
        <div class="p-actions">${lineBtn}</div>
        <div class="ops-plan-box" data-ops-plan data-plan-status="${esc(info.status)}">
          <div class="ops-plan-head"><b>计划：${esc(statusText)}</b><span class="p-tag ${info.status === 'executing' ? 'is-cyan' : info.status === 'paused' ? 'is-amber' : 'is-ink'}">${esc(opsStatusLabel(info.status))}</span></div>
          <div class="p-meter-row"><span>准备度 ${info.readiness} / ${info.threshold}（上限 ${info.maxReadiness}）</span><div class="p-meter ${info.status === 'executing' ? 'is-cyan' : 'is-amber'}"><i style="width:${pct}%"></i></div><b>${info.readiness}/${info.maxReadiness}</b></div>
          <small class="ops-plan-meta">现有目标：${esc(existingTargets)}${front ? ` · 待设定 ${state.opsTargets.length} 个` : ''}</small>
          <small class="ops-plan-meta">集团军补给比例 ${Math.round((info.supplyRatio == null ? 1 : info.supplyRatio) * 100)}%（战斗输出系数 ${Number(info.supplyFactor == null ? 1 : info.supplyFactor).toFixed(2)}）；低于 ${Math.round((rules.supply ? rules.supply.planBlockRatio : 0.3) * 100)}% 时执行受阻；补员与组织度恢复按省区补给比例缩放</small>
          <small class="ops-plan-meta">速率 +${info.gainPerDay.toFixed(1)}/日（基础 ${rules.operations.baseReadinessGainPerDay}${info.recon ? ` +侦察 ${Math.round(rules.operations.reconGainBonus * 100)}%` : ''}${info.engineer ? ` +工兵 ${Math.round(rules.operations.engineerGainBonus * 100)}%` : ''}）；上限 ${info.maxReadiness} = ${rules.operations.baseReadinessCap} + 学说 ${Math.round(info.planningBonus * 100)}%；门槛 ${info.threshold}</small>
          ${info.blockedReason ? `<small class="ops-plan-blocked">受阻：${esc(info.blockedReason)}</small>` : ''}
          <div class="p-actions">${planBtns}</div>
        </div>
      </div>
      <p class="p-lock">阶段 B10 已接入：集团军编组/前线/进攻线/准备度/执行暂停取消、师移动与相邻攻击、宣战、省区战斗（宽度/预备队、地形/要塞/装甲、组织度/人力/装备损失、补给输出修正）、撤退/歼灭/攻方耗尽、无防守与战斗占领、胜利点与投降、补给网络（首都/枢纽源、铁路与地形边权、距离衰减与容量、短缺/孤立/每日损耗、补员与恢复缩放）、B9 事件链/AI/胜负与 B10 存档/教程；完整外交/和会仍属 C2。</p>`;
  }

  /* ── 抽屉面板 ─────────────────────────────────────────────── */
  /* ── B8 后勤与补给面板 ─────────────────────────────────────── */
  function renderSupplyPanel() {
    const S = state.sim, me = playerCountry();
    if (!S || !me || !supply) return '';
    const sum = supply.countrySupply(S, me.id) || { sources: [], suppliedCount: 0, shortageCount: 0, isolatedCount: 0, totalCapacity: 0, totalDemand: 0, isolatedDivisions: 0, shortageDivisions: 0, suppliedDivisions: 0 };
    const entries = S.provinces.filter(p => p.controller === me.id).map(p => ({ p, e: supply.entryFor(S, p.id) })).filter(x => x.e);
    const sorted = entries.slice().sort((a, b) => (a.e.ratio - b.e.ratio) || a.p.id.localeCompare(b.p.id, 'en', { numeric: true }));
    const isolated = sorted.filter(x => x.e.status === 'isolated');
    const shortage = sorted.filter(x => x.e.status === 'shortage');
    const provRows = (list, kind) => list.length ? list.map(({ p, e }) => {
      const tag = kind === 'isolated' ? '<span class="p-tag is-red">断供孤立</span>' : '<span class="p-tag is-amber">短缺</span>';
      const meta = [p.capital ? '首都' : '省区', TERRAIN[p.terrain] || p.terrain, p.rail ? '铁路' : '无铁路', p.hub ? '枢纽' : '', `容量 ${e.capacity.toFixed(1)} / 需求 ${e.demand.toFixed(1)}`, e.distance != null ? `距离 ${e.distance}` : ''].filter(Boolean).join(' · ');
      return `<div class="p-row supply-row" data-supply-province="${esc(p.id)}" data-supply-status="${esc(e.status)}"><div><b>${esc(p.name)} ${tag}</b><small>${esc(meta)}</small></div><span class="p-val ${kind === 'isolated' ? 'is-red' : 'is-amber'}">${kind === 'isolated' ? '0%' : Math.round(e.ratio * 100) + '%'}</span></div>`;
    }).join('') : `<p class="p-lead" style="margin:0">${kind === 'isolated' ? '当前没有与补给源断开的孤立省区。' : '当前没有容量不足的短缺省区。'}</p>`;
    const affected = me.divisions.map(d => ({ d, sup: supply.forDivision(S, me, d) })).filter(x => x.sup.status !== 'supplied');
    const divRows = affected.length ? affected.map(({ d, sup }) => {
      const p = S.provinces.find(x => x.id === d.provinceId);
      const tag = sup.status === 'isolated' ? '<span class="p-tag is-red">断供孤立</span>' : '<span class="p-tag is-amber">短缺 ' + Math.round(sup.ratio * 100) + '%</span>';
      return `<div class="p-row" data-supply-division="${esc(d.id)}" data-supply-status="${esc(sup.status)}"><div><b>${esc(d.name)} ${tag}</b><small>${esc(p ? p.name : d.provinceId)} · 组织 ${d.org} · 人力 ${d.manpower} · 战斗输出 ×${supply.combatFactorFromRatio(sup.ratio).toFixed(2)}</small></div><span class="p-val ${sup.status === 'isolated' ? 'is-red' : 'is-amber'}">${supply.statusLabel(sup.status)}</span></div>`;
    }).join('') : '<p class="p-lead" style="margin:0">全部现役师均处于正常补给。断供/短缺会按比例降低组织度恢复与补员，并按日造成人力与装备损耗。</p>';
    const sourceTags = (sum.sources || []).map(id => { const p = S.provinces.find(x => x.id === id); if (!p) return ''; return `<span class="p-tag is-cyan">${esc(p.name)}${p.id === me.capital ? ' · 首都' : ' · 枢纽'}</span>`; }).filter(Boolean).join(' ');
    const attPct = Math.round((rules.supply ? rules.supply.attritionPerDay : 0.02) * 100);
    const railFactor = rules.supply ? rules.supply.railFactor : 0.5;
    const decay = rules.supply ? rules.supply.distanceDecay : 0.92;
    const maxDist = rules.supply ? rules.supply.maxDistance : 18;
    const floor = rules.supply ? rules.supply.combatFloor : 0.35;
    return `<p class="p-lead">B8 生成世界：${esc(me.name)} 的补给由己方控制的首都（容量 ${rules.supply ? rules.supply.sourceCapacity : 48}）与补给枢纽（容量 ${rules.supply ? rules.supply.hubCapacity : 28}）沿己方控制省区传导。每段边成本 = 地形补给成本 ×（目标省有铁路 ? ×${railFactor} : ×1）×（基础设施减免，最低 ×${rules.supply ? rules.supply.minEdgeFactor : 0.5}）；容量按每距离 ×${decay} 衰减，超过距离 ${maxDist} 或走廊被切断即为断供孤立。省区需求 = 驻留师的模板补给 ×（1 + 补给消耗修正），容量不足时进入短缺并按比例限制组织度恢复、补员/装备补充与战斗输出（最低 ×${floor}）；短缺/孤立每日按 ${attPct}%×(1−比例) 造成人力与装备损耗。</p>
      <p class="p-callout"><b>阶段 B8</b>已实装补给源/铁路与地形边权/距离衰减/容量、短缺与孤立状态、补给层（青线链路、菱形源、橙斜线短缺、红斜线断供）、部队补给状态与每日损耗；打通往补给源的控制走廊或将部队撤至正常补给省区即可恢复。空运与跨海补给不列入 B（C4 接入海上运输）。</p>
      <div class="p-grid-3" data-supply-panel>
        <div class="p-stat"><span>补给源</span><b>${(sum.sources || []).length}</b><small>${sourceTags || '无可用补给源'}</small></div>
        <div class="p-stat"><span>总容量 / 总需求</span><b>${Number(sum.totalCapacity || 0).toFixed(1)} / ${Number(sum.totalDemand || 0).toFixed(1)}</b><small>${sum.suppliedCount} 省正常 · ${sum.shortageCount} 短缺 · ${sum.isolatedCount} 孤立</small></div>
        <div class="p-stat"><span>受影响部队</span><b>${affected.length} 个师</b><small>断供 ${sum.isolatedDivisions || 0} · 短缺 ${sum.shortageDivisions || 0} · 正常 ${sum.suppliedDivisions || 0}</small></div>
      </div>
      <div class="p-section" data-supply-isolated><h3 class="p-section-title">断供 / 孤立省区 <small>${isolated.length} 个</small></h3>${provRows(isolated, 'isolated')}</div>
      <div class="p-section" data-supply-shortage><h3 class="p-section-title">短缺省区 <small>${shortage.length} 个</small></h3>${provRows(shortage, 'shortage')}</div>
      <div class="p-section" data-supply-divisions><h3 class="p-section-title">受影响的师 <small>短缺/断供按比例缩放补员与恢复并每日损耗</small></h3>${divRows}</div>
      <div class="p-actions"><button class="p-btn p-btn-red" type="button" data-action="show-supply">打开补给地图</button><button class="p-btn" type="button" disabled title="请在建造队列中于己方省区修建补给枢纽">新建补给枢纽</button></div>
      <p class="p-lock">阶段 B8 已接入：补给容量、距离衰减、铁路/地形/基础设施边权、断路与断供惩罚、补给图层与部队补给状态；空运补给与跨海补给不列入 B（C4 接入海上运输）。</p>`;
  }
  /* ── B10 存档面板与读档流程 ───────────────────────────────── */
  function refreshContinueButton() {
    const btn = $('startContinue'); if (!btn) return;
    if (!saveApi) { btn.hidden = true; return; }
    const found = saveApi.latest(null);
    if (found && found.summary) {
      const s = found.summary;
      btn.hidden = false;
      btn.dataset.slot = String(found.slot);
      const desc = $('continueDesc');
      if (desc) desc.textContent = `槽位 0${found.slot} · 第 ${s.day} 日 · ${s.countryName} · 种子 ${s.seed || '—'}${s.status === 'finished' ? ' · 已结束' : ''}`;
    } else {
      btn.hidden = true;
      btn.dataset.slot = '';
    }
  }
  function autoSaveNow(reason) {
    if (!saveApi || !state.sim || !state.activeWorld) return null;
    const res = saveApi.autosave(null, state.sim, state.activeWorld);
    if (!res.ok) {
      if (!saveErrorShown) {
        const msg = `自动存档失败：${res.reason || res.code}`;
        toast(msg, 4600); announce(msg + '。'); saveErrorShown = true;
      }
      return res;
    }
    if (state.panel === 'save' && !state.dialog && !state.confirmOpen) refreshOpenDrawerBody(true);
    return res;
  }
  function applyLoadedSave(res) {
    const payload = res && (res.payload || res);
    const active = payload && (payload.activeWorld || res.activeWorld);
    const sim = payload && (payload.sim || res.sim);
    if (!active || !sim) { toast('读取存档失败：存档内容不完整。', 3600); return; }
    stopTicker();
    if ($('sheetDialog').open) closeDialog();
    if ($('eventDialog') && $('eventDialog').open) closeEventDialog();
    if ($('resultDialog') && $('resultDialog').open) closeResultDialog();
    if (state.panel) closePanel({ silent: true });
    hidePreviewLayer();
    state.activeWorld = active;
    state.sim = sim;
    if (state.sim && typeof state.sim.speed === 'number') state.sim.speed = 0;
    state.previewWorld = null; state.previewSelectedId = null; state.previewRestore = null; state.worldOrigin = null; state.worldTriggerEl = null;
    state.lawPreview = null; state.buildProvinceTarget = null; state.productionTab = 'construction';
    state.templateEdit = null; state.trainingTemplateId = null; state.trainingCount = 1; state.trainingTargetId = null;
    state.opsEditArmy = null; state.opsRenameName = ''; state.opsNewArmyName = '新编集团军'; state.opsTargets = [];
    state.selectedDivision = null; state.eventOpen = null; state.resultOpen = false;
    state.mode = 'playing'; state.menuOpen = false; state.dialog = null; sheetTrigger = null; confirmAction = null;
    state.speed = 0; state.lastSpeed = 1; updateSpeedButtons();
    const app = $('app'); app.inert = false; app.removeAttribute('inert');
    $('startMenu').hidden = true;
    document.body.classList.remove('is-menu-open');
    $('map').tabIndex = 0;
    adoptFixture(active);
    state.mapMode = 'control'; clearHover(); lastBattleSig = '';
    map.setWorld(active);
    setMapMode('control', { silent: true });
    syncHud(); renderArmies(); renderAlerts(); updateCommandBar(); updateProvinceCard();
    const firstArmy = (active.armies || [])[0];
    if (firstArmy) selectArmy(firstArmy.id, { silent: true }); else { clearProvince(); updateCommandBar(); }
    lastAutoSaveDay = politics.dayNumber(sim.clock);
    saveErrorShown = false;
    const me = sim.countries[0];
    const msg = `已读取存档（${res.slot ? '槽位 0' + res.slot : '导入'}）：第 ${politics.dayNumber(sim.clock)} 日 · ${me ? me.name : ''} · ${active.meta ? active.meta.provinceCount : '—'} 省区${res.migrations && res.migrations.length ? ' · 已迁移 ' + res.migrations.join('、') : ''}`;
    toast(msg, 3800); announce(msg + '。');
    if (sim.status === 'finished' && sim.result) showResultDialog(sim.result);
    else showNextEventDialog();
    $('map').focus({ preventScroll: true });
  }
  function loadSaveSlot(slot) {
    if (!saveApi) return;
    const res = saveApi.readSlot(null, slot);
    if (!res.ok) { const msg = `读取存档失败：${res.reason || res.code}`; toast(msg, 3800); announce(msg + '。'); refreshContinueButton(); return; }
    applyLoadedSave(res);
  }
  function continueLatestCampaign() {
    if (!saveApi) return;
    const res = saveApi.loadLatest(null);
    if (!res.ok) { const msg = `读取存档失败：${res.reason || res.code}`; toast(msg, 3600); announce(msg + '。'); refreshContinueButton(); return; }
    applyLoadedSave(res);
  }
  function saveNowAction() {
    if (!saveApi || !state.sim) return;
    const res = autoSaveNow('manual');
    if (!res) return;
    if (!res.ok) { toast(`保存失败：${res.reason || res.code}`, 3800); announce(`保存失败：${res.reason || res.code}。`); return; }
    const msg = `已保存到槽位 0${res.slot}：第 ${res.summary.day} 日 · ${res.summary.countryName}（${Math.max(1, Math.round(res.bytes / 1024))} KB）`;
    toast(msg, 3600); announce(msg + '。');
    if (state.panel === 'save' && !state.dialog) refreshOpenDrawerBody('save-now');
  }
  function exportSaveAction() {
    if (!saveApi || !state.sim) return;
    try {
      const text = saveApi.exportText(state.sim, state.activeWorld || fixture);
      const day = politics.dayNumber(state.sim.clock);
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `iron-atlas-save-day${day}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 0);
      const msg = `已导出 JSON 存档：iron-atlas-save-day${day}.json（${Math.max(1, Math.round(text.length / 1024))} KB），不占自动档位`;
      toast(msg, 3800); announce(msg + '。');
    } catch (e) {
      const msg = `导出失败：${e && e.message ? e.message : '未知错误'}`;
      toast(msg, 3800); announce(msg + '。');
    }
  }
  function importSaveText(text) {
    if (!saveApi) return;
    const res = saveApi.parse(text);
    if (!res.ok) {
      const msg = `导入失败：${res.reason || res.code}（当前对局未改变）`;
      toast(msg, 4600); announce(msg + '。');
      return;
    }
    applyLoadedSave(res);
  }
  function renderSavePanel() {
    const S = state.sim, me = playerCountry();
    if (!S) return '';
    const slots = saveApi ? saveApi.list(null) : [];
    const slotRows = slots.map(s => {
      if (!s.exists) return `<div class="p-row save-row" data-save-slot="${s.slot}" data-save-state="empty"><div><b>槽位 0${s.slot} <span class="p-tag">空</span></b><small>尚无自动档；每 ${rules.save.autoSaveIntervalDays} 个模拟日与对局结束时轮换写入，或点击「立即保存」</small></div><span class="p-val">—</span></div>`;
      if (!s.valid) return `<div class="p-row save-row" data-save-slot="${s.slot}" data-save-state="invalid"><div><b>槽位 0${s.slot} <span class="p-tag is-red">损坏/不兼容</span></b><small>${esc(s.error || '无法校验此存档')}</small></div><button class="p-btn p-btn-ghost law-btn" type="button" data-action="save-delete" data-slot="${s.slot}" data-focus-key="save-delete:${s.slot}">删除</button></div>`;
      const sm = s.summary;
      const date = politics ? `${politics.dateLabel(sm.clock)} ${politics.timeLabel(sm.clock)}` : `第 ${sm.day} 日`;
      return `<div class="p-row save-row" data-save-slot="${s.slot}" data-save-state="valid"><div><b>槽位 0${s.slot} · 第 ${sm.day} 日 · ${esc(sm.countryName)} ${sm.status === 'finished' ? '<span class="p-tag is-amber">已结束</span>' : '<span class="p-tag is-cyan">可续玩</span>'}</b><small>${esc(date)} · 种子 ${esc(sm.seed || '—')} · ${sm.provinces || '—'} 省 · ${sm.factions || '—'} 势力${sm.outcome ? ' · 结果 ' + esc(sm.outcome) : ''}</small></div><div class="p-actions"><button class="p-btn p-btn-red law-btn" type="button" data-action="save-load" data-slot="${s.slot}" data-focus-key="save-load:${s.slot}">读取</button><button class="p-btn p-btn-ghost law-btn" type="button" data-action="save-delete" data-slot="${s.slot}" data-focus-key="save-delete:${s.slot}">删除</button></div></div>`;
    }).join('');
    const day = politics.dayNumber(S.clock);
    return `<p class="p-lead">B10 存档：自动档 ${rules.save.slots} 槽轮换（每 ${rules.save.autoSaveIntervalDays} 个模拟日与对局结束时自动写入下一槽，也可立即保存）；读档不重新生成世界并恢复到保存时的完整局面；手动导出的 JSON 不占自动档。</p>
      <p class="p-callout"><b>阶段 B10</b>存档仅写入本地浏览器存储（键前缀 iron-atlas: ，不触碰既有文明游戏键），无网络请求；写入/读取失败会在界面提示；损坏、超版本或校验失败的导入不会改变当前对局。显示偏好同样保存在本地。</p>
      <div class="p-grid-3" data-save-panel data-save-current-day="${day}">
        <div class="p-stat"><span>当前对局</span><b>第 ${day} 日</b><small>${esc(me ? me.name : '—')} · ${S.status === 'finished' ? '已结束' : '进行中'}</small></div>
        <div class="p-stat"><span>自动档槽位</span><b>${slots.filter(s => s.valid).length} / ${rules.save.slots}</b><small>${lastAutoSaveDay ? `最近保存：第 ${lastAutoSaveDay} 日` : '尚未触发自动保存'}</small></div>
        <div class="p-stat"><span>手动导出 / 导入</span><b>JSON</b><small>不占自动档位</small></div>
      </div>
      <div class="p-section" data-save-slots><h3 class="p-section-title">自动档槽位 <small>${rules.save.slots} 槽轮换</small></h3>${slotRows}</div>
      <div class="p-actions"><button class="p-btn p-btn-red law-btn" type="button" data-action="save-now" data-focus-key="save-now">立即保存到下一槽</button><button class="p-btn law-btn" type="button" data-action="save-export" data-focus-key="save-export">导出 JSON 存档</button><label class="p-btn law-btn save-import-label">导入存档文件<input id="importSaveFile" type="file" accept=".json,application/json" hidden></label></div>
      <div class="p-section" data-save-import><h3 class="p-section-title">粘贴 JSON 导入 <small>用于手动导入/测试；不占自动档</small></h3>
        <label for="importSaveText" class="p-lead" style="margin:0 0 4px">将导出的 JSON 粘贴到下方文本框后点击「导入 JSON 文本」。</label>
        <textarea id="importSaveText" class="text-input save-textarea" rows="3" placeholder='{"schema":1,...}' spellcheck="false" autocomplete="off" aria-label="粘贴存档 JSON"></textarea>
        <div class="p-actions"><button class="p-btn law-btn" type="button" data-action="save-import-text" data-focus-key="save-import-text">导入 JSON 文本</button></div>
      </div>
      <p class="p-lock">阶段 B10 已接入：3 槽轮换自动档、立即保存/读取/删除、JSON 导出与粘贴/文件导入、版本迁移（v0→v1）、载入前世界与状态校验、偏好本地持久化、主菜单「返回当前战役」、教程与帮助；旧文明游戏存储键不受影响。</p>`;
  }
  const panelDefs = {
    politics: {
      kicker: 'POLITICAL DIRECTORATE · B2',
      title: '政治与法案',
      render() {
        if (isGen() && state.sim && politics) return renderPoliticsPanel();
        const f = fixture.factions[0];
        return `<p class="p-lead">${esc(f.ruler)}领导下的${esc(f.ideology)}体制。政治点数用于颁布法案与后续国策、顾问；稳定度与战争支持度影响动员能力。</p>
          <p class="p-callout"><b>样例战区</b>本样例夹具不运行 B2 时钟、PP 结算与法案；请通过主菜单「开始新战役 → 生成世界」体验 B2。</p>
          <div class="p-grid-3">
            <div class="p-stat"><span>政治点数 PP</span><b>${f.pp}</b><small>样例</small></div>
            <div class="p-stat"><span>稳定度</span><b>${f.support.stability}%</b><small>样例</small></div>
            <div class="p-stat"><span>战争支持度</span><b>${f.support.warSupport}%</b><small>样例</small></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">执政基础 <small>${esc(f.ideology)}</small></h3>
            <div class="p-card"><h4>${esc(f.name)} · ${esc(f.ruler)}</h4><p>执政联盟：${f.parties.map(esc).join(' / ')}。意识形态修正方向：稳定度与政治点数。</p></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">法案 <small>样例 · 未接入</small></h3>
            <div class="p-row"><div><b>征兵法案 · 志愿兵役</b><small>提供基础人力；更高档位将提高可用人力比例并压低稳定度。</small></div><span class="p-tag is-ink">样例</span></div>
            <div class="p-row"><div><b>经济法案 · 部分动员</b><small>提高民用与军用工厂产出，同时增加消费品占用。</small></div><span class="p-tag is-ink">样例</span></div>
          </div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="样例战区未启用 B2 法案">调整法案</button><button class="p-btn" type="button" disabled title="样例战区未启用 B2 修正">查看修正明细</button></div>
          <p class="p-lock">B2 已在生成世界启用：小时时钟、日结与法案切换；样例战区保持阶段 A 夹具演示。</p>`;
      }
    },
    research: {
      kicker: 'RESEARCH BUREAU · B3',
      title: '科研与科技树',
      render() {
        if (isGen() && state.sim && research) return renderResearchPanel();
        const rows = fixture.panels.research.map(r => `<div class="p-card"><h4>${esc(r.name)} <span class="p-tag is-cyan">${esc(r.dept)}</span></h4><p>预计 ${esc(r.eta)}</p><div class="p-meter-row"><span>研究进度</span><div class="p-meter is-cyan"><i style="width:${r.progress}%"></i></div><b>${r.progress}%</b></div></div>`).join('');
        return `<p class="p-lead">研究槽按日推进科技，完成后解锁装备型号、建筑、编制或学说修正。当前显示 2 个进行中的样例项目。</p>
          <p class="p-callout"><b>样例战区</b>本样例夹具不运行 B3 科研；请通过主菜单「开始新战役 → 生成世界」体验 B3 科技树与研究槽。</p>
          <div class="p-section"><h3 class="p-section-title">进行中 <small>样例 · 未接入</small></h3>${rows}</div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="样例战区未启用 B3 科研">选择新研究</button><button class="p-btn" type="button" disabled title="样例战区未启用 B3 科研">打开完整科技树</button></div>
          <p class="p-lock">B3 已在生成世界启用：34 项科技、研究槽与完成解锁；样例战区保持阶段 A 夹具演示。</p>`;
      }
    },
    production: {
      kicker: 'INDUSTRIAL MOBILIZATION · B4',
      title: '生产与建造',
      render() {
        if (isGen() && state.sim && construction) return renderProductionPanel();
        const queue = fixture.panels.queue.map(q => `<div class="p-row"><div><b>${esc(q.name)} · ${esc(q.where)}</b><small>顺序建造 · 剩余 ${q.turns} 周期</small><div class="p-meter-row"><div class="p-meter"><i style="width:${q.progress}%"></i></div><b>${q.progress}%</b></div></div></div>`).join('');
        const lines = fixture.panels.lines.map(l => `<div class="p-row"><div><b>${esc(l.name)} ${l.state === 'short' ? '<span class="p-tag is-amber">缺料</span>' : '<span class="p-tag is-cyan">正常</span>'}</b><small>${l.factories} 座军用工厂 · 效率 ${l.eff}% · ${esc(l.output)} · ${esc(l.resource)}</small></div></div>`).join('');
        return `<p class="p-lead">民用工厂提供建造点，军用工厂分配到 5 类装备产线；以下为样例账本。</p>
          <p class="p-callout"><b>样例战区</b>本样例夹具不运行 B4 建造、资源与军工生产；请通过主菜单「开始新战役 → 生成世界」体验生产面板的建造/军工双页签。</p>
          <div class="p-section"><h3 class="p-section-title">建造队列 <small>样例 · 未接入</small></h3>${queue}</div>
          <div class="p-section"><h3 class="p-section-title">军工产线 <small>样例</small></h3>${lines}</div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="样例战区未启用 B4 建造与军工">调整产线</button><button class="p-btn" type="button" data-action="show-supply">打开补给地图</button></div>
          <p class="p-lock">B4 已在生成世界启用建造队列、6 类建筑/设施与 5 条军工装备产线；样例战区保持阶段 A 夹具演示。</p>`;
      }
    },
    recruitment: {
      kicker: 'MANPOWER & TEMPLATES · B5',
      title: '征兵与部署',
      render() {
        if (isGen() && state.sim && recruitment) return renderRecruitmentPanel();
        const training = fixture.panels.training.map(t => `<div class="p-card"><h4>${esc(t.name)} <span class="p-tag">${esc(t.template)}</span></h4><p>预计 ${esc(t.eta)}</p><div class="p-meter-row"><span>训练进度</span><div class="p-meter is-amber"><i style="width:${t.progress}%"></i></div><b>${t.progress}%</b></div></div>`).join('');
        return `<p class="p-lead">师模板由 4 种战斗营与 3 种支援连组成，属性由模板版本、科技与法案共同计算；征兵消耗人力与装备库存。</p>
          <p class="p-callout"><b>样例战区</b>本样例夹具不运行 B5 师模板、人力池、训练队列与现役师补员；请通过主菜单「开始新战役 → 生成世界」体验真实征兵流程。</p>
          <div class="p-grid-3">
            <div class="p-stat"><span>可用人力</span><b>42,800</b><small>样例</small></div>
            <div class="p-stat"><span>训练队列</span><b>2</b><small>个师</small></div>
            <div class="p-stat"><span>现役师</span><b>5</b><small>2 个集团军</small></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">当前模板 <small>样例 · 不可变版本 v1</small></h3>
            <div class="p-card"><h4>步兵师 · 4 营 + 2 支援连</h4><p>组织度 62 · 软攻 24 · 防御 31 · 突破 12 · 宽度 12。正式规则见生成世界的 B5 数据表与规则模块。</p></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">训练队列 <small>样例</small></h3>${training}</div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="样例战区未启用 B5 征兵">征召新师</button><button class="p-btn" type="button" disabled title="样例战区未启用 B5 模板">编辑模板</button></div>
          <p class="p-lock">B5 已在生成世界启用：师模板版本与编辑、人力池、训练队列与装备配发、陆地连通部署、现役师补员与升级；样例战区保持阶段 A 夹具演示。</p>`;
      }
    },
    ops: {
      kicker: 'ARMY GROUP & OPERATIONS · B10',
      title: '集团军与作战计划',
      render() {
        if (isGen() && state.sim && operations) return renderOperationsPanel();
        return `<p class="p-lead">集团军编组、前线、进攻线、准备度计划与陆战规则仅对生成世界启用。</p>
          <p class="p-callout"><b>样例战区</b>本样例夹具沿用阶段 A 原型计划栏（仅界面三态），不运行 B6/B7 规则；请从主菜单「开始新战役 → 生成世界」体验真实地图作业、作战计划与陆战。</p>
          <p class="p-lock">B10 已在生成世界启用：集团军/师列表、前线与自动铺开、进攻线与准备度、执行/暂停/取消、逐小时移动与相邻攻击、宣战、省区战斗（宽度/预备队/地形/要塞/装甲/补给）、撤退/歼灭/占领与投降、B9 事件/AI/胜负与 B10 存档教程。</p>`;
      }
    },
    logistics: {
      kicker: 'LOGISTICS NETWORK · B8',
      title: '后勤与补给',
      render() {
        if (isGen() && state.sim && supply) return renderSupplyPanel();
        const shortage = fixture.supply.shortage.map(id => { const p = byProvince.get(id); return `<div class="p-row"><div><b>${esc(p.name)} <span class="p-tag is-amber">缺供</span></b><small>${esc(fixture.factions[p.controller].name)}控制 · 补给线中断或容量不足</small></div><span class="p-val is-amber">短缺</span></div>`; }).join('');
        const hubs = fixture.supply.hubs.map(id => { const p = byProvince.get(id); return `<span class="p-tag is-cyan">${esc(p.name)}</span>`; }).join(' ');
        const shortageBlock = shortage || '<p class="p-lead" style="margin:0">当前没有缺供省区。</p>';
        return `<p class="p-lead">补给由首都与补给枢纽经铁路和受控省区传导，逐跳衰减；断供会降低组织度恢复、补员与战斗输出。</p>
          <p class="p-callout"><b>阶段 B8</b>生成世界已实装补给网络与断供惩罚；此处为阶段 A 样例补给演示，可打开补给地图模式定位样例缺供省区。</p>
          <div class="p-grid-3">
            <div class="p-stat"><span>补给枢纽</span><b>${fixture.supply.hubs.length}</b><small>样例</small></div>
            <div class="p-stat"><span>铁路线路</span><b>${fixture.supply.routes.length}</b><small>条</small></div>
            <div class="p-stat"><span>缺供省区</span><b>${fixture.supply.shortage.length}</b><small>红色斜线</small></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">缺供省区 <small>样例</small></h3>${shortageBlock}</div>
          <div class="p-section"><h3 class="p-section-title">补给枢纽 <small>菱形标记</small></h3><p class="p-lead" style="margin:0">${hubs || '<span class="p-tag">无</span>'}</p></div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" data-action="show-supply">打开补给地图</button><button class="p-btn" type="button" disabled title="样例战区未启用 B8 补给网络">新建补给枢纽</button></div>
          <p class="p-lock">阶段 B8 已在生成世界启用：补给容量、距离衰减、铁路/地形边权、断路与断供惩罚；样例战区保持阶段 A 夹具演示。</p>`;
      }
    },
    diplomacy: {
      kicker: 'DIPLOMATIC SERVICE · B9 / C2',
      title: '外交与战局',
      render() {
        const gen = isGen();
        const me = fixture.factions[0];
        const enemy = fixture.factions[1], neutral = fixture.factions[2];
        const others = fixture.factions.slice(1);
        const simC = gen && state.sim && state.sim.countries ? state.sim.countries : null;
        const meC = simC ? simC[0] : null;
        const atWarCount = simC ? simC.filter(c => c.atWar && !c.capitulated).length : 0;
        const capCount = simC ? simC.filter(c => c.capitulated).length : 0;
        const lead = gen
          ? `当前为 B10 生成世界：${esc(me.name)} 与其余 ${others.length} 个势力并立。B7 最小宣战与战争状态、B8 补给与包围、B9 AI 宣战/原创事件链/胜负结算与 B10 存档均已接入；外交关系值、阵营、通行权与贸易尚未模拟（C2 接入）。`
          : '当前样例战局中，阿斯特兰王国与瑟兰共同体处于交战状态；奥兰公国武装中立。阶段 C2 将扩展关系、阵营、通行权与贸易。';
        const relationRows = gen
          ? `<div class="p-row"><div><b>${esc(me.name)} <span class="p-tag is-cyan">本国</span></b><small>${esc(me.ruler)} · ${esc(me.ideology)}${meC && meC.capitulated ? ' · 已投降' : ''}</small></div><span class="p-val">执掌中</span></div>` +
            (simC ? simC.slice(1).map(c => {
              const cap = c.capitulated;
              const war = !cap && meC && meC.atWar && c.atWar;
              const tag = cap ? '<span class="p-tag">已投降</span>' : war ? '<span class="p-tag is-red">交战中</span>' : '<span class="p-tag">未宣战</span>';
              const idx = simC.indexOf(c);
              const f = fixture.factions[idx] || c;
              return `<div class="p-row"><div><b>${esc(c.name)} ${tag} <span class="p-tag">${esc(c.ideology)}</span></b><small>${esc(c.ruler)} · ${f.provinceCount || c.provinceCount || '—'} 省区${cap ? ' · 已投降并解除武装' : ''}</small></div><span class="p-val${war ? ' is-red' : ''}">${cap ? '已投降' : war ? '交战中' : '未宣战'}</span></div>`;
            }).join('') : '')
          : `<div class="p-row"><div><b>${esc(me.name)} <span class="p-tag is-cyan">本国</span></b><small>${esc(me.ruler)} · ${esc(me.ideology)}</small></div><span class="p-val">执掌中</span></div>
            <div class="p-row"><div><b>${esc(enemy.name)} <span class="p-tag is-red">交战</span></b><small>${esc(enemy.ruler)} · ${esc(enemy.ideology)}</small></div><span class="p-val is-red">−100</span></div>
            <div class="p-row"><div><b>${esc(neutral.name)} <span class="p-tag">中立</span></b><small>${esc(neutral.ruler)} · ${esc(neutral.ideology)}</small></div><span class="p-val">+10</span></div>`;
        return `<p class="p-lead">${lead}</p>
          <p class="p-callout"><b>阶段 B9/B10/C2</b>生成世界已接入 AI 宣战、战争状态、原创事件链与结算；完整外交关系/阵营/通行权/贸易/和会仍属 C2。</p>
          <div class="p-grid-2">
            <div class="p-stat"><span>世界紧张度</span><b>${gen ? '—' : '61%'}</b><small>${gen ? 'C2 接入' : '样例'}</small></div>
            <div class="p-stat"><span>交战国</span><b>${gen ? `${atWarCount} / ${fixture.factions.length}${capCount ? ` · 投降 ${capCount}` : ''}` : '2 / 3'}</b><small>${gen ? `${meC && meC.atWar ? '本国处于战争状态' : '本国未宣战'} · 战争状态 B7/B9` : '阿斯特兰 · 瑟兰'}</small></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">势力关系 <small>${gen ? `${fixture.factions.length} 势力名册 · 战争状态 B7/B9` : '样例'}</small></h3>
            ${relationRows}
          </div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="阶段 C2 接入">提出最后通牒</button><button class="p-btn" type="button" disabled title="阶段 C2 接入">贸易与通行权</button></div>
          <p class="p-lock">阶段 C2 接入：外交关系值、阵营、通行权、贸易与和会；当前 AI/玩家宣战入口位于「集团军与计划」面板。</p>`;
      }
    },
    save: {
      kicker: 'ARCHIVE & SESSION · B10',
      title: '存档与原局',
      render() {
        if (isGen() && state.sim && saveApi) return renderSavePanel();
        const me = fixture.factions[0] || { name: '—' };
        return `<p class="p-lead">生成世界对局提供 3 个轮换自动档与 JSON 手动导出/导入；存档保存世界规模/势力/种子与已生成世界，读档不重新生成。</p>
          <p class="p-callout"><b>阶段 B10</b>生成世界对局会写入本地自动档并支持主菜单「返回当前战役」；此处为阶段 A 样例战区，不写入存档。</p>
          <div class="p-section"><h3 class="p-section-title">自动档槽位 <small>样例 · 不写入</small></h3>
            <div class="p-row"><div><b>槽位 01 · 样例</b><small>第 47 日 · 阿斯特兰王国 · 阶段 A 原型（不保存）</small></div><span class="p-tag is-amber">样例</span></div>
            <div class="p-row"><div><b>槽位 02</b><small>请开始新战役体验自动档</small></div><span class="p-tag">样例</span></div>
            <div class="p-row"><div><b>槽位 03</b><small>请开始新战役体验自动档</small></div><span class="p-tag">样例</span></div>
          </div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="样例战区不写入存档">导出 JSON 存档</button><button class="p-btn" type="button" disabled title="样例战区不读取存档">导入存档</button><button class="p-btn p-btn-ghost" type="button" data-action="open-menu">返回主菜单</button></div>
          <p class="p-lock">阶段 B10 已在生成世界接入：3 槽轮换、校验、迁移与存储失败可见提示；现有文明游戏 hex-civilizations-* 键不会被触碰。</p>`;
      }
    }
  };

  function updateDrawerFooter() {
    const foot = document.querySelectorAll('#drawer .drawer-foot span');
    if (foot.length < 2) return;
    if (isGen()) {
      if (state.panel === 'politics' && state.sim) {
        foot[0].textContent = '阶段 B2 · 政治与法案';
        foot[1].textContent = '小时时钟/日结已运行 · C1 深化';
      } else if (state.panel === 'research' && state.sim) {
        foot[0].textContent = '阶段 B3 · 科研与科技树';
        foot[1].textContent = '34 项科技 · 按日推进 · B4/B5 消费解锁';
      } else if (state.panel === 'production' && state.sim) {
        foot[0].textContent = state.productionTab === 'military' ? '阶段 B4 · 军工生产与装备库存' : '阶段 B4 · 建造与设施';
        foot[1].textContent = state.productionTab === 'military' ? '5 条装备产线 · 军用工厂分配/撤回 · 效率与资源配方' : '民用工厂建造队列 · 军工产线已接入';
      } else if (state.panel === 'recruitment' && state.sim) {
        foot[0].textContent = '阶段 B5 · 师模板与征兵';
        foot[1].textContent = '模板版本 · 训练队列 · 现役师补员与升级';
      } else if (state.panel === 'ops' && state.sim) {
        foot[0].textContent = '阶段 B10 · 集团军、作战计划与陆战';
        foot[1].textContent = '编组/前线/进攻线 · 宣战 · 战斗/占领/投降';
      } else if (state.panel === 'diplomacy' && state.sim) {
        foot[0].textContent = '阶段 B10/B9/C2 · 外交与战局';
        foot[1].textContent = '最小宣战 B7 · AI/事件/胜负 B9 · 完整外交与和会 C2';
      } else if (state.panel === 'logistics' && state.sim) {
        foot[0].textContent = '阶段 B8/B10 · 后勤与补给';
        foot[1].textContent = '补给网络/断供/包围已接入 B8 · 海上补给 C4';
      } else if (state.panel === 'save' && state.sim) {
        foot[0].textContent = '阶段 B10 · 存档与原局';
        foot[1].textContent = '3 槽自动档 · JSON 导出导入 · 偏好本地保存';
      } else {
        foot[0].textContent = '阶段 B10 · 生成世界';
        foot[1].textContent = '样例面板占位 · 规则按后续阶段接入';
      }
    } else {
      foot[0].textContent = '阶段 A · 原型壳层';
      foot[1].textContent = '样例数据，非正式对局';
    }
  }
  function renderOpenDrawerBody(focusKey) {
    const def = panelDefs[state.panel]; if (!def) return false;
    const bodyEl = $('drawerBody');
    const scroll = bodyEl.scrollTop;
    bodyEl.innerHTML = def.render();
    bodyEl.scrollTop = scroll;
    updateDrawerFooter();
    if (focusKey) {
      const el = bodyEl.querySelector(`[data-focus-key="${focusKey}"]`);
      if (el && !el.disabled) { el.focus({ preventScroll: true }); return true; }
    }
    return false;
  }
  function refreshOpenDrawerBody(preserveOrKey) {
    if (!state.panel) return;
    const active = document.activeElement;
    const hadFocusInBody = !!(active && $('drawerBody').contains(active));
    let key = typeof preserveOrKey === 'string' ? preserveOrKey : null;
    if (preserveOrKey === true && active && active.dataset && active.dataset.focusKey) key = active.dataset.focusKey;
    const focused = renderOpenDrawerBody(key);
    if (!focused && hadFocusInBody) {
      const close = $('drawer').querySelector('.drawer-close');
      if (close) close.focus({ preventScroll: true });
    }
  }
  function openPanel(key, opts) {
    opts = opts || {};
    const def = panelDefs[key]; if (!def) return;
    panelTrigger = opts.trigger || (opts.silent ? null : document.activeElement);
    state.panel = key;
    state.lawPreview = null;
    $('drawerKicker').textContent = def.kicker;
    $('drawerTitle').textContent = def.title;
    renderOpenDrawerBody();
    $('drawer').hidden = false;
    document.body.classList.add('drawer-open');
    document.querySelectorAll('.rail-btn').forEach(b => b.setAttribute('aria-expanded', String(b.dataset.panel === key)));
    clearHover();
    if (!opts.silent) {
      const close = $('drawer').querySelector('.drawer-close');
      if (close) close.focus({ preventScroll: true });
      announce(`已打开${def.title}面板。`);
    }
  }
  function closePanel(opts) {
    opts = opts || {};
    if ($('drawer').hidden) return;
    $('drawer').hidden = true;
    state.panel = null;
    state.lawPreview = null;
    document.body.classList.remove('drawer-open');
    document.querySelectorAll('.rail-btn').forEach(b => b.setAttribute('aria-expanded', 'false'));
    if (!opts.silent && panelTrigger && document.contains(panelTrigger) && !panelTrigger.disabled && !panelTrigger.closest('[inert]')) {
      panelTrigger.focus({ preventScroll: true });
    } else if (!opts.silent && !state.menuOpen) {
      $('map').focus({ preventScroll: true });
    }
    panelTrigger = null;
    updateProvinceCard();
    announce('已关闭面板。');
  }

  /* ── 世界设定 / 设置 / 帮助对话框 ─────────────────────────── */
  function optCard(kind, value, current, title, main, sub) {
    return `<button type="button" class="opt-card" data-${kind}="${value}" aria-pressed="${current === value}"><b>${esc(title)}</b><span>${esc(main)}</span><small>${esc(sub)}</small></button>`;
  }
  function worldSheet() {
    const inSession = state.mode === 'playing' || state.mode === 'sample';
    return {
      kicker: 'NEW CAMPAIGN · WORLD SETUP (B10)',
      title: '新战役：设定你的大世界',
      body: `
        <p class="sheet-lead">世界规模、势力数量、大陆形态、资源、难度与种子由你在开局前决定。B10 保留确定性生成器并接入完整陆战核心闭环：时钟、政治/法案、科研/建造/资源、军工生产、征兵部署、地图作业/作战计划、陆战/占领/投降、补给/包围、AI/原创事件/胜负结算与 3 槽存档/导出导入/教程：同配置 + 同种子复现同一世界；生成后进入全屏预览并选择你要执掌的势力。</p>
        ${inSession ? '<p class="p-callout" style="margin:8px 0 0"><b>注意</b>开始新世界会替换当前对局；当前对局可通过「存档」面板保存到 3 槽自动档或导出 JSON；点「返回」则保留当前对局。</p>' : ''}
        <div class="field-group">
          <div class="field-head"><h3>世界规模</h3><span>四档规模 · 巨型世界为多大陆特大型世界</span></div>
          <div class="opt-grid opt-four">
            ${presets.sizes.map(s => optCard('size', s.id, state.setup.size, s.label, s.sub, s.note)).join('')}
          </div>
        </div>
        <div class="field-grid">
          <div class="field-group">
            <label class="field-head" for="setupFactions"><h3>势力数量</h3><span id="factionsOut">${state.setup.factions} 个势力</span></label>
            <input id="setupFactions" class="range" type="range" step="1" aria-label="势力数量">
            <div class="range-ends" data-range-ends></div>
          </div>
          <div class="field-group">
            <label class="field-head" for="setupSeed"><h3>世界种子</h3><span>1–${presets.seed.maxLength} 字符；留空则随机</span></label>
            <input id="setupSeed" class="text-input" type="text" maxlength="${presets.seed.maxLength}" value="${esc(state.setup.seed)}" placeholder="留空则随机" autocomplete="off" spellcheck="false">
          </div>
        </div>
        <div class="field-group">
          <div class="field-head"><h3>大陆形态</h3><span id="landNote"></span></div>
          <div class="opt-grid opt-three">
            ${presets.landforms.map(l => optCard('land', l.id, state.setup.land, l.label, l.sub, l.note)).join('')}
          </div>
        </div>
        <div class="field-grid">
          <div class="field-group">
            <div class="field-head"><h3>资源丰度</h3><span>影响省区资源分布与初始库存</span></div>
            <div class="opt-grid opt-three">
              ${presets.resources.map(r => optCard('resource', r.id, state.setup.resource, r.label, r.sub, r.note)).join('')}
            </div>
          </div>
          <div class="field-group">
            <div class="field-head"><h3>难度</h3><span>B10 影响 AI 决策阈值/反应时间（不直接改状态）</span></div>
            <div class="opt-grid opt-three">
              ${presets.difficulties.map(d => optCard('difficulty', d.id, state.setup.difficulty, d.label, d.sub, d.note)).join('')}
            </div>
          </div>
        </div>
        <div class="summary-strip"><span>当前世界蓝图</span><strong data-summary>${esc(setupSummary())}</strong></div>
        <div class="gen-result" id="worldSummaryResult" hidden></div>
        <p class="fine-print">巨型世界固定为 3–5 块大小不一的大陆隔海相望，每块大陆至少 2 个势力且内部陆地连通；B 阶段跨陆不可通行，海军登陆与跨海投送在阶段 C4 接入。B1–B10 已接入：时钟、政治/法案、科研/建造、资源产出、军工生产、征兵部署、作战计划、陆战/占领/投降、补给/包围、AI/事件/胜负与存档/教程；后续阶段 C/D 扩展聚焦、外交、空战、海军与发布。</p>`,
      foot: `<button class="p-btn p-btn-ghost" type="button" data-close-sheet>返回</button><button class="p-btn p-btn-red" type="button" data-action="world-generate">生成世界并预览</button>`
    };
  }
  function settingsSheet() {
    const row = (key, title, desc) => `<div class="pref-row"><div><b>${title}</b><small>${desc}</small></div><button class="switch" type="button" role="switch" aria-checked="${state.prefs[key]}" data-pref="${key}" aria-label="${title}"><span></span></button></div>`;
    return {
      kicker: 'DISPLAY PREFERENCES · B10',
      title: '显示与动态效果',
      body: `<p class="sheet-lead">以下开关会立即作用于当前界面，并自动保存到本地偏好（键前缀 iron-atlas:）；读取存档/刷新页面后保持。事件弹出自动暂停默认开启，可按偏好关闭。</p>
        <div class="pref-list">
          ${row('reduced', '减少动态效果', '停用兵牌脉冲、箭头流动、抽屉与面板过渡；画面保留静态态势')}
          ${row('compact', '紧凑界面', '收紧顶栏、抽屉与列表间距，接近较小的桌面窗口')}
          ${row('contrast', '高对比文字', '提高深色 HUD 与纸面附页的次级文字对比度')}
          ${row('eventPause', '事件弹出自动暂停', '事件链触发时自动暂停时钟并弹出选择窗口；关闭后事件仍会弹出但不暂停时钟')}
          <div class="pref-row is-unavailable"><div><b>程序化音效</b><small>按钮、警报与战斗结果提示音；阶段 D 才评估接入，本原型保持静音</small></div><span class="pref-badge">阶段 D 接入</span></div>
        </div>
        <p class="fine-print">快捷键：Space 暂停/继续，1–5 速度，M 切换地图模式，WASD/方向键平移，+/- 缩放，Home 复位镜头，Esc 关闭面板。</p>`,
      foot: `<button class="p-btn p-btn-ghost" type="button" data-action="reset-prefs">恢复默认</button><button class="p-btn p-btn-red" type="button" data-close-sheet>应用并返回</button>`
    };
  }
  function helpSheet() {
    return {
      kicker: 'FIELD MANUAL · STAGE B10',
      title: '操作与阶段 B10 说明（含新手教程）',
      body: `<p class="sheet-lead">当前是 P3 / 阶段 B10：在阶段 A「铁幕夜哨」界面与 B1 世界生成、B2 时钟/政治/法案、B3 科研/建造/资源、B4 军工、B5 师模板/征兵、B6 集团军/作战计划、B7 陆战/占领/投降之上，接入 B8 补给与包围、B9 原创事件链/每日 AI/胜负结算，以及 B10 3 槽轮换自动档/JSON 导出导入/偏好持久化/教程帮助。地图与数值来自 B10 生成世界；16 省区样例夹具仅作阶段 A 对照。</p>
        <p class="p-callout"><b>重要边界</b>B1–B10 已形成可玩的陆战核心闭环；外交关系值/阵营/通行权/贸易/和会（C2）、国家聚焦与顾问（C1）、空战/海军登陆/占领抵抗与情报（C3–C5）等阶段 C/D 扩展尚未接入。带删除线的按钮或禁用按钮均带不可用原因；B 阶段跨陆不可通行（C4 接入海军登陆与跨海投送）。</p>
        <div class="p-section" data-tutorial><h3 class="p-section-title">新手教程 <small>5 步上手一局</small></h3>
          <div class="p-row"><div><b>1. 生成世界并选择势力</b><small>主菜单「开始新战役」→ 选规模/势力数/大陆形态/资源/难度/种子 →「生成世界并预览」→ 选择任一势力开始。开局默认暂停，建议先按空格或 1–3 档观察时钟与日结。</small></div></div>
          <div class="p-row"><div><b>2. 打好内政基础</b><small>依次查看政治（颁布征兵/经济法案）、科研（选 2 个低成本科技起步）、生产（建造页加民用/军用工厂与基础设施；军工页给步兵装备等产线分配军用工厂）、征兵（征召新师并在连通省区部署）。</small></div></div>
          <div class="p-row"><div><b>3. 组织军队并宣战</b><small>在「集团军与计划…」新建/改名集团军、编入师、设置前线（师会自动开拔）；在「宣战与战争状态」向接壤邻国宣战；选择相邻敌省设进攻线并等准备度达到门槛后开始执行，或关闭面板后选中师右键敌对省区直接进攻。</small></div></div>
          <div class="p-row"><div><b>4. 推进战局并维持补给</b><small>战斗中观察右侧「进行中的战斗」与地图战斗标记；打开「后勤」面板或按 M 切到补给地图查看青线链路/菱形源/橙斜线短缺/红斜线断供，打通走廊或后撤休整；断供省区的师会按日损耗且恢复/补员受限。</small></div></div>
          <div class="p-row"><div><b>5. 处理事件、胜负与存档</b><small>第 12 日起会陆续触发 3 条原创事件链（默认自动暂停并弹窗，可在设置关闭自动暂停）；达到征服/胜利点霸权/本国投降或第 180 日到期计分时结算；在「存档」面板查看 3 槽自动档、立即保存、读取、删除或导出/导入 JSON；主菜单可「返回当前战役」。</small></div></div>
        </div>
        <div class="p-section"><h3 class="p-section-title">完整规则速查 <small>B1–B10</small></h3>
          <div class="p-row"><div><b>时钟与日结</b><small>Space 暂停/继续，1–5 档（1/2/4/8/16 模拟小时/秒）；逢 24:00 固定顺序：科研 → 建造 → 资源 → 军工 → 征兵训练/补员 → 政治；每小时先师移动/准备度/计划，再战斗，再补给重算与胜负检查；再执行事件链与 AI 每日决策。1 档与 5 档到同一小时的事件流与状态一致。</small></div></div>
          <div class="p-row"><div><b>陆战与投降（B7）</b><small>地形宽度（平原 24/森林 20/丘陵 16/山地 10）选参战师，超出为预备队；防御值吃地形/要塞（+8%/级）并受装甲/穿深优势（输出 ×1.5/承伤 ×0.5）影响；守方组织度耗尽撤退（无退路歼灭），攻方耗尽停止；占领按胜利点推进，首都失守且失去胜利点 ≥70% 或无可战师且人力耗尽即投降。</small></div></div>
          <div class="p-row"><div><b>补给与包围（B8）</b><small>首都（容量 48）与补给枢纽（容量 28）为源，沿己方控制省区传导；边成本 = 地形成本 ×（铁路 ×0.5 或 1）× 基础设施减免，容量每距离 ×0.92 衰减，超过距离 18 或走廊被切断即孤立断供。短缺/孤立按比例降低组织度恢复、补员/装备补充与战斗输出（最低 ×0.35），并每日按 2%×(1−比例) 造成人力与装备损耗；占领后立即重建前线并调整受影响训练目标/无效订单。</small></div></div>
          <div class="p-row"><div><b>AI、事件与胜负（B9）</b><small>AI 国家自第 12 日起每日通过同一命令层决定法案/科研/建造/军工/征兵，第 40 日起按索引错开向较弱邻国宣战并设定前线/进攻线/计划与直接进攻；尝试与受阻原因记录在 S.ai.actions（上限 1500）。3 条原创事件链各 2 个事件（第 12/14/16 日起触发，后续需前一事件标记）：玩家弹窗选择，AI 按意识形态自动选择；同一事件不重复。胜负：本国投降败北、其余势力全部投降征服胜利、控制世界胜利点 ≥65% 霸权胜利、第 180 日按胜利点 50%/人力 30%/工业 20% 计分（最高分并列平局）；结算界面显示路线、日期、世界设置、计分与统计。</small></div></div>
          <div class="p-row"><div><b>存档、偏好与教程（B10）</b><small>自动档 3 槽轮换（每 3 模拟日与对局结束自动写入下一槽），可立即保存/读取/删除、导出 JSON 与文件/粘贴导入；导入前校验世界与状态，v0→v1 自动迁移，损坏/超版本/不匹配不会改变当前对局；偏好本地持久化；主菜单「返回当前战役」读取最近有效自动档；读档不重新生成世界。</small></div></div>
          <div class="p-row"><div><b>战略资源与生产</b><small>顶栏显示钢铁/燃料/橡胶/稀有金属库存与净日产；资源来自控制省区标记 × 丰度系数，上限 2000；科研 34 项、6 类建造（民用/军用工厂、基础设施、铁路、要塞、补给枢纽）、5 条军工装备产线与装备库存；师模板 4 战斗营 + 3 支援连与不可变版本。</small></div></div>
        </div>
        <div class="p-section"><h3 class="p-section-title">快捷键 <small>输入框与预览中按提示</small></h3>
          <dl class="p-key-list">
            <dt><span class="p-kbd">Space</span></dt><dd>暂停 / 恢复时钟（样例战区仅切换界面状态；对局结束后时钟停止）</dd>
            <dt><span class="p-kbd">1</span> … <span class="p-kbd">5</span></dt><dd>时间速度档（1/2/4/8/16 模拟小时/秒）</dd>
            <dt><span class="p-kbd">M</span></dt><dd>循环切换地形 / 控制 / 补给地图模式</dd>
            <dt><span class="p-kbd">WASD</span> / 方向键</dt><dd>平移地图视角</dd>
            <dt><span class="p-kbd">+</span> / <span class="p-kbd">−</span></dt><dd>以地图安全区中心缩放</dd>
            <dt><span class="p-kbd">Home</span></dt><dd>复位镜头至全图适配</dd>
            <dt><span class="p-kbd">Esc</span></dt><dd>关闭对话框 / 抽屉 / 确认框（事件弹窗需先选择）、取消选中省区；世界预览返回设定</dd>
            <dt><span class="p-kbd">右键省区</span></dt><dd>选中己方师后：右键己方控制省区移动；右键敌对省区进攻（需先宣战）</dd>
          </dl>
        </div>
        <p class="fine-print">验收路径：开始新战役并选势力 → 内政/科研/建造/军工/征兵 → 集团军/前线/宣战/右键进攻 → 战斗/占领/投降 → 后勤补给与断供/恢复 → 处理事件弹窗 → 推进到结算界面（征服/胜利点 ≥65%/本国投降/第 180 日计分）→ 存档面板保存/读取或刷新后主菜单「返回当前战役」续玩。B11 全量回归与整局模拟已完成；仍需用户完成 Gate B 试玩确认后进入 C/D 阶段。</p>`,
      foot: `<button class="p-btn p-btn-red" type="button" data-close-sheet>知道了</button>`
    };
  }
  function buildSheet(kind) {
    if (kind === 'world') return worldSheet();
    if (kind === 'settings') return settingsSheet();
    if (kind === 'help') return helpSheet();
    return null;
  }
  function refreshWorldSheet() {
    const bodyEl = $('sheetBody'); if (!bodyEl) return;
    const size = sizeDef(state.setup.size);
    bodyEl.querySelectorAll('[data-size]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.size === state.setup.size)));
    bodyEl.querySelectorAll('[data-land]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.land === state.setup.land)));
    bodyEl.querySelectorAll('[data-resource]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.resource === state.setup.resource)));
    bodyEl.querySelectorAll('[data-difficulty]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.difficulty === state.setup.difficulty)));
    const range = bodyEl.querySelector('#setupFactions');
    if (range) {
      range.min = String(size.minFactions); range.max = String(size.maxFactions); range.value = String(state.setup.factions);
      const ends = bodyEl.querySelector('[data-range-ends]');
      if (ends) ends.innerHTML = `<span>${size.minFactions} 个</span><span>${size.maxFactions} 个</span>`;
    }
    const out = bodyEl.querySelector('#factionsOut'); if (out) out.textContent = `${state.setup.factions} 个势力`;
    bodyEl.querySelectorAll('[data-summary]').forEach(el => { el.textContent = setupSummary(); });
    const note = bodyEl.querySelector('#landNote');
    if (note) note.textContent = size.multiContinent ? '多大陆格局固定；决定各大陆海岸与通道' : '决定陆块、海岸与通道';
    const errBox = bodyEl.querySelector('#worldSummaryResult');
    if (errBox) errBox.hidden = true;
  }
  function refreshSheetPrefs() {
    const dlg = $('sheetDialog');
    dlg.querySelectorAll('[data-pref]').forEach(btn => btn.setAttribute('aria-checked', String(!!state.prefs[btn.dataset.pref])));
  }
  function openSheet(kind, opts) {
    opts = opts || {};
    const data = buildSheet(kind); if (!data) return;
    const dlg = $('sheetDialog');
    if (dlg.open) dlg.close();
    sheetTrigger = opts.trigger || (opts.silent ? null : document.activeElement);
    state.dialog = kind;
    $('sheetKicker').textContent = data.kicker;
    $('sheetTitle').textContent = data.title;
    $('sheetBody').innerHTML = data.body;
    $('sheetFoot').innerHTML = data.foot;
    dlg.setAttribute('data-kind', kind);
    if (!dlg.open) dlg.showModal();
    if (kind === 'world') refreshWorldSheet(); else refreshSheetPrefs();
    if (!opts.silent) announce(`已打开${data.title}。`);
  }
  function closeDialog() {
    const dlg = $('sheetDialog');
    if (dlg && dlg.open) dlg.close();
  }
  function openConfirm(opts) {
    const dlg = $('confirmDialog'); if (!dlg) return;
    if (dlg.open) dlg.close();
    confirmTrigger = document.activeElement;
    confirmAction = opts.onOk || null;
    state.confirmOpen = true;
    $('confirmKicker').textContent = opts.kicker || 'CONFIRM ACTION';
    $('confirmTitle').textContent = opts.title || '确认操作';
    $('confirmBody').innerHTML = opts.body || '';
    $('confirmFoot').innerHTML = `<button class="p-btn p-btn-ghost" type="button" data-confirm-cancel>${esc(opts.cancelLabel || '取消')}</button><button class="p-btn p-btn-red" type="button" data-confirm-ok>${esc(opts.okLabel || '确认')}</button>`;
    dlg.showModal();
    const cancel = dlg.querySelector('[data-confirm-cancel]');
    if (cancel) cancel.focus({ preventScroll: true });
    announce((opts.title || '确认操作') + '。默认焦点在取消按钮。');
  }
  function closeConfirm() {
    const dlg = $('confirmDialog');
    if (dlg && dlg.open) dlg.close();
    state.confirmOpen = false;
    confirmAction = null;
  }
  function onConfirmClose() {
    const trigger = confirmTrigger; confirmTrigger = null;
    state.confirmOpen = false; confirmAction = null;
    if (trigger && document.contains(trigger) && !trigger.disabled && !trigger.closest('[inert]')) {
      trigger.focus({ preventScroll: true });
    } else if (state.panel) {
      const close = $('drawer').querySelector('.drawer-close');
      if (close) close.focus({ preventScroll: true });
    } else if (map) {
      $('map').focus({ preventScroll: true });
    }
  }
  function applyPrefs(opts) {
    const b = document.body;
    b.classList.toggle('is-reduced', state.prefs.reduced);
    b.classList.toggle('is-compact', state.prefs.compact);
    b.classList.toggle('is-contrast', state.prefs.contrast);
    if (map) { map.setReduced(state.prefs.reduced); map.resize(); }
    if (opts && opts.announce) announce(`显示设置：减少动态${state.prefs.reduced ? '开启' : '关闭'}，紧凑${state.prefs.compact ? '开启' : '关闭'}，高对比${state.prefs.contrast ? '开启' : '关闭'}。`);
  }

  /* ── B1 世界生成、预览与开局 ─────────────────────────────── */
  function showWorldError(msg) {
    const box = $('worldSummaryResult'); if (!box) return;
    box.hidden = false;
    box.innerHTML = `<b>无法生成世界</b><p>${esc(msg)}</p><small>请检查规模、势力数量、大陆形态、资源、难度与种子（1–${presets.seed.maxLength} 字符）。</small>`;
    announce(`无法生成世界：${msg}`);
  }
  function openPreviewFromSetup() {
    if (!worldgen) { showWorldError('世界生成器未加载，请检查脚本顺序。'); return null; }
    const v = worldgen.validateConfig(setupRaw());
    if (!v.ok) { showWorldError('世界设定无效（' + v.errors.join('、') + '）'); return null; }
    let preview;
    try { preview = worldgen.generate(v.config); }
    catch (err) { showWorldError('生成器错误：' + (err && err.message ? err.message : '未知错误')); return null; }
    state.setup.seed = v.config.seed;
    openWorldPreview(preview);
    return preview;
  }
  function inkForColor(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return '#16120e';
    const n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#16120e' : '#f7ecd8';
  }
  function previewHintText(selected) {
    const p = state.previewWorld; if (!p) return '';
    if (!selected) return '请选择一个势力：点击卡片，或按 ↑ / ↓ 切换后 Enter 确认。开始后你执掌米白势力，其余势力转为 AI。';
    const cap = byProvince.get(selected.capital);
    const armyCount = (p.armiesAll || []).filter(a => a.factionId === selected.id).length;
    return `已选：${selected.name}（${selected.ideology} · ${selected.rulerTitle || selected.ruler}）。首都 ${cap ? cap.name : selected.capital} · ${selected.provinceCount} 省区 · ${armyCount} 个初始集团军。开始后你执掌米白，其余 ${p.factions.length - 1} 个势力转为 AI；B10 将启用小时时钟、政治/法案、科研/建造、资源产出、军工生产、征兵部署、作战计划、陆战/占领/投降、补给/包围、AI/事件/胜负与 3 槽存档。`;
  }
  function updatePreviewSelectionUI(hintOverride) {
    const p = state.previewWorld, listEl = $('wpFactionList'); if (!p || !listEl) return;
    const sel = state.previewSelectedId ? p.factions.find(f => f.id === state.previewSelectedId) || null : null;
    listEl.querySelectorAll('.wp-faction').forEach(btn => {
      const on = !!sel && btn.dataset.factionId === sel.id;
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
    });
    if (!sel) { const first = listEl.querySelector('.wp-faction'); if (first) first.tabIndex = 0; }
    const start = $('wpStart');
    start.disabled = !sel;
    start.textContent = sel ? `以 ${sel.name} 开始` : '选择势力后开始';
    const hint = $('wpHint');
    hint.textContent = hintOverride || previewHintText(sel);
  }
  function renderPreviewWorld(hintOverride) {
    const p = state.previewWorld; if (!p) return;
    const cfg = p.meta.config;
    const size = sizeDef(cfg.size), land = byId(presets.landforms, cfg.landform), res = byId(presets.resources, cfg.resource), diff = byId(presets.difficulties, cfg.difficulty);
    const k = p.meta.continentCount || 1;
    const continentSizes = (p.meta.continentSizes || []).slice().sort((a, b) => b - a);
    $('wpSummary').textContent = `${size.label}（约 ${size.provinces} 省区）· 实生成 ${p.meta.provinceCount} 省区 · ${p.factions.length} 势力 · ${land.label}${k > 1 ? ` · ${k} 块大陆（省区 ${continentSizes.join(' / ')}）` : ' · 单块大陆'} · 资源${res.label} · ${diff.label} · 种子 ${cfg.seed}`;
    $('wpStats').textContent = '同配置 + 同种子可复现同一世界 · 世界生成/预览不限时；开局后 B10 小时时钟、政治/法案、34 项科技、建造队列、4 种资源产出、5 条军工产线、师模板/征兵部署、集团军/计划、陆战/占领/投降、补给/包围、AI/事件/胜负与 3 槽存档运行 · 跨海作战 C4 接入';
    $('wpFactionCount').textContent = `${p.factions.length} 个可选 · 种子 ${cfg.seed}`;
    const listEl = $('wpFactionList');
    listEl.innerHTML = p.factions.map((f, i) => {
      const cap = byProvince.get(f.capital);
      const armies = (p.armiesAll || []).filter(a => a.factionId === f.id).length;
      const flagChar = [...String(f.short || f.name || '?')][0] || '?';
      const on = state.previewSelectedId === f.id;
      return `<button type="button" class="wp-faction" role="option" data-faction-id="${esc(f.id)}" aria-selected="${on}" tabindex="${on || (!state.previewSelectedId && i === 0) ? 0 : -1}" title="选择 ${esc(f.name)}">
        <span class="wp-flag" style="--fc:${esc(f.color)};--fink:${inkForColor(f.color)}" aria-hidden="true">${esc(flagChar)}</span>
        <span class="wp-f-txt"><b>${esc(f.name)}</b><small>${esc(f.ideology)} · ${esc(f.rulerTitle || f.ruler)} · 首都 ${esc(cap ? cap.name : f.capital)} · ${armies} 集团军</small></span>
        <span class="wp-f-side"><span class="wp-tag">${f.provinceCount} 省</span></span>
      </button>`;
    }).join('');
    updatePreviewSelectionUI(hintOverride);
  }
  function selectPreviewFaction(id, opts) {
    opts = opts || {};
    const p = state.previewWorld; if (!p) return;
    const f = p.factions.find(x => x.id === id); if (!f) return;
    state.previewSelectedId = id;
    updatePreviewSelectionUI();
    if (!opts.silent) announce(`已选择${f.name}：${f.ideology}，${f.provinceCount} 个省区。`);
  }
  function openWorldPreview(preview) {
    if (!preview || state.mode === 'preview') return;
    const fromMode = state.mode;
    state.previewRestore = {
      mode: fromMode,
      fixture,
      plans: state.plans,
      selectedProvince: state.selectedProvince,
      selectedCounter: state.selectedCounter,
      selectedArmy: state.selectedArmy,
      mapMode: state.mapMode,
      sim: state.sim,
      speed: state.speed
    };
    state.worldOrigin = fromMode;
    stopTicker();
    state.sim = null;
    state.lawPreview = null;
    state.previewWorld = preview;
    state.previewSelectedId = null;
    state.mode = 'preview'; // 先切模式，确保 dialog close 事件不抢焦点
    closeDialog();
    state.dialog = null; sheetTrigger = null;
    if (state.panel) closePanel({ silent: true });
    state.menuOpen = false;
    $('startMenu').hidden = true;
    document.body.classList.remove('is-menu-open');
    document.body.classList.add('is-previewing');
    $('worldPreview').hidden = false;
    adoptFixture(preview, { keepPlans: true });
    $('map').tabIndex = 0;
    state.mapMode = 'control';
    map.setWorld(preview);
    map.setMode('control');
    document.querySelectorAll('.mode-btn').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mapMode === 'control')));
    const legend = $('modeLegend'); if (legend) legend.textContent = modeNote('control');
    renderPreviewWorld();
    announce(`世界已生成：${preview.meta.provinceCount} 省区，${preview.factions.length} 势力。请选择要执掌的势力。`);
    const first = $('wpFactionList').querySelector('[tabindex="0"]');
    if (first) first.focus({ preventScroll: true }); else $('map').focus({ preventScroll: true });
  }
  function regeneratePreview() {
    const p = state.previewWorld; if (!p || !worldgen) return;
    const cfg = { ...p.meta.config, seed: worldgen.randomSeed() };
    let next;
    try { next = worldgen.generate(cfg); }
    catch (err) {
      const hint = $('wpHint'); if (hint) hint.textContent = '换种子重生成失败：' + (err && err.message ? err.message : '未知错误');
      return;
    }
    state.setup.seed = next.meta.config.seed;
    state.previewWorld = next;
    state.previewSelectedId = null;
    adoptFixture(next, { keepPlans: true });
    state.mapMode = 'control';
    map.setWorld(next);
    map.setMode('control');
    document.querySelectorAll('.mode-btn').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mapMode === 'control')));
    renderPreviewWorld(`已换种子并重新生成（种子 ${next.meta.config.seed}）。请选择一个势力。`);
    const first = $('wpFactionList').querySelector('[tabindex="0"]');
    if (first) first.focus({ preventScroll: true });
    announce(`已换种子并重新生成世界，种子 ${next.meta.config.seed}。`);
  }
  function previewBack() {
    if (state.mode !== 'preview') return;
    const restore = state.previewRestore;
    hidePreviewLayer();
    state.previewWorld = null; state.previewSelectedId = null; state.previewRestore = null;
    clearHover();
    const origin = restore ? restore.mode : 'menu';
    if (origin === 'menu' || !restore) {
      detachSim();
      state.mode = 'menu'; state.menuOpen = true;
      $('startMenu').hidden = false;
      document.body.classList.add('is-menu-open');
      const app = $('app'); app.inert = true; app.setAttribute('inert', '');
      $('map').tabIndex = -1;
      adoptFixture(SAMPLE_WORLD);
      state.mapMode = 'control';
      map.setWorld(fixture); map.setMode('control');
      document.querySelectorAll('.mode-btn').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mapMode === 'control')));
      const legend = $('modeLegend'); if (legend) legend.textContent = modeNote('control');
      syncHud(); renderArmies(); renderAlerts(); updateCommandBar(); clearProvince();
      map.setState({ hover: null, selected: null, selectedArmy: null, selectedCounter: null });
      const trig = state.worldTriggerEl && document.contains(state.worldTriggerEl) ? state.worldTriggerEl : visibleStartItems().find(b => b.dataset.action === 'open-world');
      openSheet('world', { trigger: trig || null, silent: true });
      announce('已返回世界设定，可调整参数后重新生成。');
      return;
    }
    fixture = restore.fixture;
    byProvince = cloneProvinceMap(fixture.provinces);
    state.plans = restore.plans;
    state.selectedProvince = restore.selectedProvince;
    state.selectedCounter = restore.selectedCounter;
    state.selectedArmy = restore.selectedArmy;
    state.mapMode = restore.mapMode || 'control';
    state.mode = origin;
    state.menuOpen = false;
    state.sim = restore.sim || null;
    state.lawPreview = null;
    state.speed = state.sim ? state.sim.speed : (restore.speed || 0);
    updateSpeedButtons();
    $('startMenu').hidden = true;
    document.body.classList.remove('is-menu-open');
    const app = $('app'); app.inert = false; app.removeAttribute('inert');
    $('map').tabIndex = 0;
    map.setWorld(fixture);
    map.setMode(state.mapMode);
    document.querySelectorAll('.mode-btn').forEach(b => b.setAttribute('aria-selected', String(b.dataset.mapMode === state.mapMode)));
    const legend = $('modeLegend'); if (legend) legend.textContent = modeNote(state.mapMode);
    syncHud(); renderArmies(); renderAlerts(); updateCommandBar(); updateProvinceCard();
    map.setState({ hover: null, selected: state.selectedProvince, selectedArmy: state.selectedArmy, selectedCounter: state.selectedCounter });
    if (state.sim && state.mode === 'playing' && state.sim.speed > 0) startTicker();
    const trig = state.worldTriggerEl && document.contains(state.worldTriggerEl) ? state.worldTriggerEl : null;
    openSheet('world', { trigger: trig, silent: true });
    announce('已返回世界设定，可调整参数后重新生成。');
  }
  function startFromPreview() {
    const p = state.previewWorld, id = state.previewSelectedId;
    if (!p) return;
    if (!id) { $('wpHint').textContent = '请先选择一个势力，再开始对局。'; announce('请先选择一个势力。'); return; }
    if (!worldgen) { $('wpHint').textContent = '世界生成器未加载，无法开始。'; return; }
    let active, sim;
    try {
      active = worldgen.composeActiveWorld(p, id, SAMPLE_WORLD.panels);
      sim = simState.create(active);
    } catch (err) {
      const msg = '开局失败：' + (err && err.message ? err.message : '未知错误');
      $('wpHint').textContent = msg; announce(msg); return;
    }
    stopTicker();
    if ($('confirmDialog') && $('confirmDialog').open) closeConfirm();
    if ($('eventDialog') && $('eventDialog').open) closeEventDialog();
    if ($('resultDialog') && $('resultDialog').open) closeResultDialog();
    state.eventOpen = null; state.resultOpen = false;
    lastAutoSaveDay = 0; saveErrorShown = false;
    state.activeWorld = active;
    state.sim = sim;
    lastBattleSig = '';
    state.lawPreview = null;
    state.productionTab = 'construction';
    state.templateEdit = null;
    state.trainingTemplateId = null;
    state.trainingCount = 1;
    state.trainingTargetId = null;
    state.opsEditArmy = null;
    state.opsRenameName = '';
    state.opsNewArmyName = '新编集团军';
    state.opsTargets = [];
    state.selectedDivision = null;
    state.speed = 0; state.lastSpeed = 1;
    updateSpeedButtons();
    state.previewWorld = null; state.previewSelectedId = null; state.previewRestore = null; state.worldOrigin = null; state.worldTriggerEl = null;
    hidePreviewLayer();
    $('startMenu').hidden = true;
    document.body.classList.remove('is-menu-open');
    const app = $('app'); app.inert = false; app.removeAttribute('inert');
    $('map').tabIndex = 0;
    state.mode = 'playing'; state.menuOpen = false; state.dialog = null; sheetTrigger = null;
    if (state.panel) closePanel({ silent: true });
    adoptFixture(active);
    state.mapMode = 'control';
    clearHover();
    map.setWorld(active);
    setMapMode('control', { silent: true });
    syncHud(); renderArmies(); renderAlerts(); updateCommandBar(); updateProvinceCard();
    const firstArmy = (active.armies || [])[0];
    if (firstArmy) selectArmy(firstArmy.id, { silent: true });
    else { clearProvince(); updateCommandBar(); }
    const me = active.factions[0], k = active.meta.continentCount || 1;
    const msg = `已执掌${me.name}并开局：${active.meta.provinceCount} 省区 / ${active.factions.length} 势力${k > 1 ? ` / ${k} 块大陆` : ''} · B10 已启用时钟、政治/法案、科研/建造、资源、军工、征兵、作战计划、陆战、补给、事件/AI 与存档（先在「集团军与计划」宣战，再右键敌对省区进攻；按 Space 或 1–5 推进时间）`;
    toast(msg, 4400);
    announce(msg + '。');
    $('map').focus({ preventScroll: true });
  }

  /* ── 事件处理 ─────────────────────────────────────────────── */
  function handleAction(action, trigger) {
    if (action === 'enter-map') enterMap();
    else if (action === 'open-menu') openMenu();
    else if (action === 'continue-campaign') continueLatestCampaign();
    else if (action === 'open-world') {
      if (state.mode === 'preview') return;
      state.worldOrigin = state.mode;
      state.worldTriggerEl = trigger || null;
      openSheet('world', { trigger });
    }
    else if (action === 'open-settings') openSheet('settings', { trigger });
    else if (action === 'open-help') openSheet('help', { trigger });
  }
  function onDialogClick(e) {
    const dlg = $('sheetDialog');
    if (e.target === dlg) { dlg.close(); return; }
    const t = e.target.closest('button, [data-close-sheet]');
    if (!t) return;
    if (t.hasAttribute('data-close-sheet')) { dlg.close(); return; }
    if (t.dataset.size) {
      state.setup.size = t.dataset.size;
      const s = sizeDef(state.setup.size);
      state.setup.factions = Math.max(s.minFactions, Math.min(s.maxFactions, state.setup.factions));
      refreshWorldSheet(); return;
    }
    if (t.dataset.land) { state.setup.land = t.dataset.land; refreshWorldSheet(); return; }
    if (t.dataset.resource) { state.setup.resource = t.dataset.resource; refreshWorldSheet(); return; }
    if (t.dataset.difficulty) { state.setup.difficulty = t.dataset.difficulty; refreshWorldSheet(); return; }
    if (t.dataset.pref) {
      const key = t.dataset.pref; if (!(key in state.prefs)) return;
      state.prefs[key] = !state.prefs[key];
      applyPrefs({ announce: true });
      refreshSheetPrefs();
      if (saveApi) saveApi.savePrefs(null, state.prefs);
      toast(`${t.closest('.pref-row').querySelector('b').textContent}：${state.prefs[key] ? '已开启' : '已关闭'}（B10 已保存到本地偏好）`, 2400);
      return;
    }
    const action = t.dataset.action;
    if (action === 'world-generate') {
      openPreviewFromSetup();
    } else if (action === 'reset-prefs') {
      state.prefs.reduced = mediaReduced; state.prefs.compact = false; state.prefs.contrast = false; state.prefs.eventPause = true;
      applyPrefs({ announce: true }); refreshSheetPrefs();
      if (saveApi) saveApi.savePrefs(null, state.prefs);
      toast('显示偏好已恢复默认并保存到本地（B10）', 2400);
    }
  }
  function onDialogInput(e) {
    const t = e.target;
    if (t.id === 'setupFactions') {
      const s = sizeDef(state.setup.size);
      state.setup.factions = Math.max(s.minFactions, Math.min(s.maxFactions, Math.round(Number(t.value) || s.minFactions)));
      refreshWorldSheet();
    } else if (t.id === 'setupSeed') {
      state.setup.seed = t.value.slice(0, presets.seed.maxLength);
      const box = $('worldSummaryResult'); if (box) box.hidden = true;
    }
  }
  function onDialogClose() {
    const trigger = sheetTrigger; sheetTrigger = null; state.dialog = null;
    if (state.mode === 'preview') return;
    if (state.menuOpen) {
      const first = visibleStartItems()[0];
      const target = trigger && document.contains(trigger) && !trigger.hidden && !trigger.closest('[inert]') ? trigger : first;
      if (target) target.focus({ preventScroll: true });
    } else if (trigger && document.contains(trigger) && !trigger.disabled && !trigger.closest('[inert]')) {
      trigger.focus({ preventScroll: true });
    } else if (map) {
      $('map').focus({ preventScroll: true });
    }
  }

  function confirmLawAction() {
    if (!state.sim || !state.lawPreview || !commands) return;
    const preview = state.lawPreview;
    const res = commands.dispatch(state.sim, {
      type: 'law.enact', countryId: state.sim.playerId, category: preview.category, lawId: preview.lawId
    });
    if (!res.ok) {
      const reason = (res.params && res.params.reason) || res.code;
      state.lawPreview = null;
      refreshOpenDrawerBody(`law:${preview.category}:${preview.lawId}`);
      toast(`无法颁布：${reason}`, 3200);
      announce(`无法颁布：${reason}。`);
      return;
    }
    const ev = res.events[0];
    state.lawPreview = null;
    syncHud();
    const active = document.activeElement;
    const focusInBody = !!(active && $('drawerBody').contains(active));
    renderOpenDrawerBody();
    if (focusInBody) {
      const close = $('drawer').querySelector('.drawer-close');
      if (close) close.focus({ preventScroll: true });
    }
    const me = playerCountry();
    const r = politics.rates(me);
    const msg = `已颁布「${ev.label}」：PP ${ev.ppBefore} → ${ev.ppAfter}（消耗 ${ev.cost}）；即时 稳定 ${ev.stabilityBefore} → ${ev.stabilityAfter}、战支 ${ev.warSupportBefore} → ${ev.warSupportAfter}；每日 PP 现为 ${fmtSigned(r.ppDaily)}（稳定/意识形态/法案重算）；冷却至第 ${ev.lockedUntil} 日。`;
    toast(msg, 5200);
    announce(msg);
  }

  function activeFocusKey() {
    const a = document.activeElement;
    return a && a.dataset ? (a.dataset.focusKey || null) : null;
  }
  function researchAction(cmdType, techId) {
    if (!state.sim || !isPlayingSim() || !commands) return;
    const res = commands.dispatch(state.sim, { type: cmdType, countryId: state.sim.playerId, techId });
    if (!res.ok) {
      const reason = (res.params && res.params.reason) || res.code;
      toast(`无法执行：${reason}`, 3000); announce(`无法执行：${reason}。`);
      return;
    }
    const ev = res.events[0];
    syncHud();
    const focusKey = cmdType === 'research.start' ? `research-cancel:${techId}` : `research-start:${techId}`;
    refreshOpenDrawerBody(focusKey);
    const msg = cmdType === 'research.start'
      ? `已开始研究「${ev.name}」：占用研究槽 ${ev.slotsUsed}/${ev.slots}，每槽每日 +${ev.rate.toFixed(2)} 点（成本 ${ev.cost} 点）。`
      : `已取消研究「${ev.name}」：已投入 ${ev.progressLost.toFixed(1)} 点进度不返还，研究槽 ${ev.slotsUsed}/${ev.slots}。`;
    toast(msg, 4200); announce(msg);
  }
  function constructionAction(action, projectId, dir) {
    if (!state.sim || !isPlayingSim() || !commands) return;
    const beforeFocus = activeFocusKey();
    let cmd;
    if (action === 'pause') cmd = { type: 'construction.pause', countryId: state.sim.playerId, projectId };
    else if (action === 'resume') cmd = { type: 'construction.resume', countryId: state.sim.playerId, projectId };
    else if (action === 'move') cmd = { type: 'construction.move', countryId: state.sim.playerId, projectId, direction: Number(dir) };
    else return;
    const res = commands.dispatch(state.sim, cmd);
    if (!res.ok) {
      const reason = (res.params && res.params.reason) || res.code;
      toast(`无法执行：${reason}`, 3000); announce(`无法执行：${reason}。`);
      return;
    }
    const ev = res.events[0];
    syncHud();
    const focusKey = action === 'move' ? beforeFocus : `bq-pause:${projectId}`;
    refreshOpenDrawerBody(focusKey);
    const msg = action === 'pause'
      ? `已暂停建造「${ev.label}」；日结将跳过该项并继续处理后续项目。`
      : action === 'resume'
        ? `已恢复建造「${ev.label}」；将在下一次日结恢复消耗建造点。`
        : `已移动「${ev.label}」：队列第 ${ev.from + 1} 位 → 第 ${ev.to + 1} 位。`;
    toast(msg, 3600); announce(msg);
  }
  function confirmConstructionCancel(projectId) {
    if (!state.sim || !isPlayingSim()) return;
    const country = playerCountry();
    const project = country ? country.construction.queue.find(p => p.id === projectId) : null;
    if (!project) { toast('项目不在建造队列中。', 2600); return; }
    const label = construction.projectLabel(state.sim, project);
    const refund = project.applied * rules.construction.refundRatio;
    openConfirm({
      kicker: 'CONFIRM DEMOLITION · B10',
      title: '取消在建项目？',
      body: `<p class="sheet-lead">将取消 <b>${esc(label)}</b>（已投入 ${project.applied.toFixed(1)} / ${project.cost} 点，进度 ${Math.floor(project.applied / project.cost * 100)}%）。</p>
        <p class="p-callout"><b>返还</b>已投入建造点的 ${Math.round(rules.construction.refundRatio * 100)}%，约 ${refund.toFixed(1)} 点，转为下一次日结可用的返还建造点；该操作不可撤销。</p>`,
      okLabel: '确认取消',
      cancelLabel: '保留项目',
      onOk() {
        if (!state.sim) return;
        const res = commands.dispatch(state.sim, { type: 'construction.cancel', countryId: state.sim.playerId, projectId });
        if (!res.ok) {
          const reason = (res.params && res.params.reason) || res.code;
          toast(`无法取消：${reason}`, 3000); announce(`无法取消：${reason}。`);
          return;
        }
        const ev = res.events[0];
        syncHud();
        refreshOpenDrawerBody(`bq-cancel:${projectId}`); // 已移除时回退到关闭按钮
        const msg = `已取消「${ev.label}」：返还 ${ev.refund.toFixed(1)} 点建造点（已投入 ${ev.appliedBeforeCancel.toFixed(1)} 点的 ${Math.round(rules.construction.refundRatio * 100)}%），队列剩余 ${ev.queueLength} 项。`;
        toast(msg, 4400); announce(msg);
      }
    });
  }

  function productionAction(lineId, el) {
    if (!state.sim || !isPlayingSim() || !commands || !production) return;
    const me = playerCountry();
    if (!me || !me.production) return;
    const line = me.production.lines.find(l => l.id === lineId);
    const def = production.lineDef(lineId);
    if (!line || !def) return;
    const before = line.factories;
    let target;
    if (el.dataset.factories !== undefined && el.dataset.factories !== '') target = Number(el.dataset.factories);
    else target = before + Number(el.dataset.delta || 0);
    target = Math.max(0, Math.min(999, Math.round(target)));
    if (target === before) return;
    const res = commands.dispatch(state.sim, { type: 'production.assign', countryId: state.sim.playerId, lineId, factories: target });
    if (!res.ok) {
      const reason = (res.params && res.params.reason) || res.code;
      toast(`无法调整产线：${reason}`, 3200); announce(`无法调整产线：${reason}。`);
      return;
    }
    const ev = res.events[0];
    syncHud();
    const fcAfter = production.forecast(state.sim, state.sim.playerId);
    let focusKey;
    if (target <= 0) focusKey = `prod-plus:${lineId}`;
    else if (target < before) focusKey = `prod-minus:${lineId}`;
    else focusKey = fcAfter.unassignedMilitaryFactories > 0 ? `prod-plus:${lineId}` : `prod-minus:${lineId}`;
    refreshOpenDrawerBody(focusKey);
    const st = production.lineStatus(state.sim, me.id, lineId);
    let msg;
    if (target <= 0) msg = `已撤回「${def.label}」全部工厂：效率重置为 ${ev.efficiencyAfter}%，装备库存保留 ${st.equipmentStock}，未分配军用工厂 ${ev.unassignedMilitaryFactories}。`;
    else if (ev.efficiencyReset) msg = `已向「${def.label}」分配 ${target} 座军用工厂：效率自 ${ev.efficiencyAfter}% 起重新爬升（上限 ${st.efficiencyCap}%），预计日产出 ${st.actualOutput}，未分配 ${ev.unassignedMilitaryFactories}。`;
    else msg = `已调整「${def.label}」：工厂 ${ev.from} → ${ev.to}，效率 ${ev.efficiencyBefore}% → ${ev.efficiencyAfter}%，预计日产出 ${st.actualOutput}${st.desiredOutput !== st.actualOutput ? ` / 潜在 ${st.desiredOutput}` : ''}（效率上限 ${st.efficiencyCap}%），未分配 ${ev.unassignedMilitaryFactories}。`;
    toast(msg, 4200); announce(msg);
  }

  function templateEditFrom(tpl) {
    const battalions = {}, supports = {};
    for (const id of rules.recruitment.battalionOrder) battalions[id] = 0;
    for (const id of rules.recruitment.supportOrder) supports[id] = 0;
    for (const id of tpl.battalions) battalions[id] = (battalions[id] || 0) + 1;
    for (const id of tpl.supports) supports[id] = (supports[id] || 0) + 1;
    return { templateId: tpl.id, name: tpl.name, battalions, supports };
  }
  function templateAction(action, el) {
    if (!state.sim || !isPlayingSim() || !recruitment) return;
    const me = playerCountry();
    if (!me) return;
    if (action === 'new') {
      state.templateEdit = {
        templateId: null, name: '新编师',
        battalions: { infantry: 2, artillery: 0, armor: 0, motorized: 0 },
        supports: { engineer: 0, recon: 0, fieldHospital: 0 }
      };
      refreshOpenDrawerBody('templateNameInput');
      announce('已打开新建师模板编辑器：2 个步兵营，可增减战斗营与支援连。');
      return;
    }
    if (action === 'edit') {
      const tpl = recruitment.latestTemplate(me, el.dataset.template);
      if (!tpl) { toast('模板不存在。', 2600); return; }
      state.templateEdit = templateEditFrom(tpl);
      refreshOpenDrawerBody('templateNameInput');
      announce(`正在编辑「${tpl.name}」v${tpl.version}；保存将生成新版本，已部署师保留原版本。`);
      return;
    }
    if (action === 'cancel') {
      state.templateEdit = null;
      refreshOpenDrawerBody('tpl-new');
      announce('已取消模板编辑。');
      return;
    }
    if (action === 'unit') {
      const ed = state.templateEdit; if (!ed) return;
      const kind = el.dataset.kind, unit = el.dataset.unit, delta = Number(el.dataset.delta) || 0;
      const bucket = kind === 'battalion' ? ed.battalions : kind === 'support' ? ed.supports : null;
      if (!bucket || bucket[unit] === undefined) return;
      const next = bucket[unit] + delta;
      if (next < 0) return;
      const max = kind === 'battalion' ? rules.recruitment.maxBattalions : rules.recruitment.maxSupports;
      const total = Object.values(bucket).reduce((s, n) => s + n, 0);
      if (delta > 0 && total >= max) return;
      bucket[unit] = next;
      const totalAfter = total + delta;
      let focusKey = `tpl-unit:${kind}:${unit}:${delta}`;
      if (delta > 0 && totalAfter >= max) focusKey = `tpl-unit:${kind}:${unit}:-1`;
      if (next === 0 && delta < 0) focusKey = `tpl-unit:${kind}:${unit}:1`;
      refreshOpenDrawerBody(focusKey);
      return;
    }
    if (action === 'save') {
      const ed = state.templateEdit; if (!ed) return;
      const arrays = templateArraysFromEdit(ed);
      const res = commands.dispatch(state.sim, {
        type: 'template.save', countryId: state.sim.playerId,
        templateId: ed.templateId || undefined, name: ed.name,
        battalions: arrays.battalions, supports: arrays.supports
      });
      if (!res.ok) {
        const reason = (res.params && res.params.reason) || res.code;
        toast(`无法保存模板：${reason}`, 3200); announce(`无法保存模板：${reason}。`);
        return;
      }
      const ev = res.events[0];
      state.templateEdit = null;
      refreshOpenDrawerBody(`tpl-edit:${ev.templateId}`);
      const msg = `已保存模板「${ev.name}」v${ev.version}：${ev.battalions.length} 营 ${ev.supports.length} 连，人力 ${ev.manpower}，训练 ${ev.trainingDays} 日，装备需 ${equipmentText(ev.equipment)}；已部署师保留其原版本。`;
      toast(msg, 4600); announce(msg + '。');
      return;
    }
  }
  function trainingAction(action, el) {
    if (!state.sim || !isPlayingSim() || !recruitment || !commands) return;
    const me = playerCountry(); if (!me) return;
    if (action === 'enqueue') {
      const res = commands.dispatch(state.sim, {
        type: 'training.enqueue', countryId: state.sim.playerId,
        templateId: state.trainingTemplateId, count: state.trainingCount, targetProvinceId: state.trainingTargetId
      });
      if (!res.ok) {
        const reason = (res.params && res.params.reason) || res.code;
        toast(`无法开始训练：${reason}`, 3200); announce(`无法开始训练：${reason}。`);
        return;
      }
      const ev = res.events[0];
      syncHud();
      const st = recruitment.trainingStatus(state.sim, state.sim.playerId, state.trainingTemplateId, state.trainingCount, state.trainingTargetId);
      refreshOpenDrawerBody(st.available ? 'training-enqueue' : `training-cancel:${ev.trainingId}`);
      const msg = `已开始训练「${ev.templateName}」×${ev.count}（${ev.trainingId}）：消耗 ${ev.manpowerReserved} 人力，训练 ${ev.trainingDays} 日，部署目标 ${ev.targetProvinceName}；队列 ${ev.queueLength} 项。`;
      toast(msg, 4400); announce(msg + '。');
      return;
    }
    if (action === 'cancel') {
      const id = el.dataset.training;
      const res = commands.dispatch(state.sim, { type: 'training.cancel', countryId: state.sim.playerId, trainingId: id });
      if (!res.ok) {
        const reason = (res.params && res.params.reason) || res.code;
        toast(`无法取消训练：${reason}`, 3200); announce(`无法取消训练：${reason}。`);
        return;
      }
      const ev = res.events[0];
      syncHud();
      refreshOpenDrawerBody('training-enqueue');
      const msg = `已取消训练 ${ev.trainingId}：返还 ${ev.refundManpower} 人力（预留人力的 50%），退回装备 ${ev.returnedTotal} 件；队列剩余 ${ev.queueLength} 项。`;
      toast(msg, 4400); announce(msg + '。');
    }
  }
  function divisionUpgradeAction(divisionId) {
    if (!state.sim || !isPlayingSim() || !commands) return;
    const res = commands.dispatch(state.sim, { type: 'division.upgrade', countryId: state.sim.playerId, divisionId });
    if (!res.ok) {
      const reason = (res.params && res.params.reason) || res.code;
      toast(`无法升级：${reason}`, 3400); announce(`无法升级：${reason}。`);
      return;
    }
    const ev = res.events[0];
    syncHud();
    refreshOpenDrawerBody('training-enqueue');
    const msg = `已升级「${ev.divisionName}」：模板 v${ev.fromVersion} → v${ev.toVersion}，消耗装备 ${equipmentText(ev.equipmentSpent)}${ev.manpowerSpent ? `、人力 ${ev.manpowerSpent}` : ''}；组织度 ${ev.orgBefore} → ${ev.orgAfter}（换装惩罚 40%），当前满编 ${ev.strength}%。`;
    toast(msg, 5200); announce(msg + '。');
  }

  function opsAfterChange(focusKey, msg) {
    syncHud(); renderArmies(); renderDivisions(); updateCommandBar(); updateMapOverlay();
    if (state.panel === 'ops' && !state.dialog) refreshOpenDrawerBody(focusKey || true);
    if (msg) { toast(msg, 4000); announce(msg + '。'); }
  }
  function opsSelectArmy(armyId) {
    const me = playerCountry(); if (!me) return;
    const a = me.armies.find(x => x.id === armyId); if (!a) return;
    state.selectedArmy = armyId;
    const div = me.divisions.find(d => d.armyId === armyId) || null;
    state.selectedDivision = div ? div.id : null;
    state.opsEditArmy = null;
    state.opsTargets = [];
    state.selectedProvince = div ? div.provinceId : a.hqProvinceId;
    const c = counterAt(state.selectedProvince);
    state.selectedCounter = c ? c.id : null;
    renderArmies(); renderDivisions(); updateCommandBar(); updateMapOverlay();
    if (map) map.setState({ selected: state.selectedProvince, selectedArmy: armyId, selectedCounter: state.selectedCounter });
    updateProvinceCard();
    if (state.panel === 'ops' && !state.dialog) refreshOpenDrawerBody(`ops-select:${armyId}`);
    announce(`已选择集团军「${a.name}」。`);
  }
  function opsAction(action, el) {
    if (!state.sim || !isPlayingSim() || !commands || !operations) return;
    const me = playerCountry(); if (!me) return;
    const army = me.armies.find(a => a.id === state.selectedArmy);
    if (!army) return;
    const day = politics.dayNumber(state.sim.clock);
    const failMsg = (prefix, res) => {
      const reason = (res.params && res.params.reason) || res.code;
      toast(`${prefix}：${reason}`, 3400); announce(`${prefix}：${reason}。`);
    };
    if (action === 'ops-rename-army') {
      const res = commands.dispatch(state.sim, { type: 'army.rename', countryId: me.id, armyId: army.id, name: state.opsRenameName });
      if (!res.ok) { failMsg('无法改名', res); return; }
      if (!res.events.length) { toast('集团军名称未变化。', 2200); if (state.panel === 'ops') refreshOpenDrawerBody('opsArmyName'); return; }
      const ev = res.events[0];
      state.opsEditArmy = null;
      opsAfterChange(`ops-select:${army.id}`, `已将集团军「${ev.from}」改名为「${ev.to}」。`);
      return;
    }
    if (action === 'ops-create-army') {
      const res = commands.dispatch(state.sim, { type: 'army.create', countryId: me.id, name: state.opsNewArmyName });
      if (!res.ok) { failMsg('无法新建集团军', res); return; }
      const ev = res.events[0];
      state.opsNewArmyName = '新编集团军';
      state.selectedArmy = ev.armyId;
      state.selectedDivision = null;
      state.selectedProvince = ev.hqProvinceId;
      const c = counterAt(ev.hqProvinceId);
      state.selectedCounter = c ? c.id : null;
      state.opsEditArmy = null;
      state.opsTargets = [];
      if (map) map.setState({ selected: ev.hqProvinceId, selectedArmy: ev.armyId, selectedCounter: state.selectedCounter });
      opsAfterChange(`ops-select:${ev.armyId}`, `已新建集团军「${ev.name}」（${ev.armyId}，司令部 ${provinceNameOf(ev.hqProvinceId)}），可继续编入师并设定前线。`);
      return;
    }
    if (action === 'ops-assign-division' || action === 'ops-unassign-division') {
      const divId = el.dataset.division;
      const cmd = action === 'ops-assign-division'
        ? { type: 'army.assignDivision', countryId: me.id, armyId: army.id, divisionId: divId }
        : { type: 'army.unassignDivision', countryId: me.id, divisionId: divId };
      const res = commands.dispatch(state.sim, cmd);
      if (!res.ok) { failMsg(action === 'ops-assign-division' ? '无法编入' : '无法调出', res); return; }
      if (!res.events.length) { toast('师编组未变化。', 2200); if (state.panel === 'ops') refreshOpenDrawerBody(`ops-div:${divId}`); return; }
      const div = me.divisions.find(d => d.id === divId);
      let msg = action === 'ops-assign-division' ? `已将「${div ? div.name : divId}」编入「${army.name}」。` : `已将「${div ? div.name : divId}」调出为待编。`;
      const dis = res.events.find(e => e.type === 'plan.disrupted');
      if (dis) msg += `原集团军计划准备度 ${dis.readinessBefore}→${dis.readinessAfter}，状态变为${opsStatusLabel(dis.statusAfter)}。`;
      opsAfterChange(`ops-div:${divId}`, msg);
      return;
    }
    if (action === 'ops-set-front') {
      const enemyId = el.dataset.enemy;
      const res = commands.dispatch(state.sim, { type: 'army.setFront', countryId: me.id, armyId: army.id, enemyCountryId: enemyId });
      if (!res.ok) { failMsg('无法设定前线', res); return; }
      if (!res.events.length) { toast('该方向已是本军前线。', 2400); refreshOpenDrawerBody(`ops-front:${enemyId}`); return; }
      const ev = res.events[0];
      state.opsEditArmy = null; state.opsTargets = [];
      const moves = ev.spread.filter(x => x.path && x.path.length).length;
      const blocked = ev.spread.filter(x => x.blocked).length;
      const msg = `已为「${army.name}」设定对「${ev.enemyName}」的前线：${ev.provinceIds.length} 个边界省区；${moves} 个师自动开拔${blocked ? `，${blocked} 个师无路可达` : ''}${ev.planCleared ? '；原进攻计划已清除' : ''}。`;
      opsAfterChange(`ops-front:${enemyId}`, msg);
      return;
    }
    if (action === 'ops-clear-front') {
      const res = commands.dispatch(state.sim, { type: 'army.setFront', countryId: me.id, armyId: army.id, enemyCountryId: null });
      if (!res.ok) { failMsg('无法清除前线', res); return; }
      if (!res.events.length) { toast('当前没有前线。', 2200); if (state.panel === 'ops') refreshOpenDrawerBody(); return; }
      const ev = res.events[0];
      state.opsEditArmy = null; state.opsTargets = [];
      opsAfterChange(`ops-select:${army.id}`, `已清除「${army.name}」前线${ev.planCleared ? '与进攻计划' : ''}，撤回 ${ev.ordersCleared} 条命令。`);
      return;
    }
    if (action === 'ops-declare-war') {
      const enemyId = el.dataset.enemy;
      const res = commands.dispatch(state.sim, { type: 'diplomacy.declareWar', countryId: me.id, targetCountryId: enemyId });
      if (!res.ok) { failMsg('无法宣战', res); return; }
      const ev = res.events[0];
      state.opsEditArmy = null;
      syncHud(); renderArmies(); renderDivisions(); renderBattles(); updateCommandBar(); updateMapOverlay();
      if (state.panel === 'ops' && !state.dialog) refreshOpenDrawerBody(`ops-select:${army.id}`);
      if (state.selectedProvince) updateProvinceCard();
      const msg = `已向「${ev.targetCountryName}」宣战：可对邻国控制省区右键进攻，或在进攻线计划执行时越境作战。`;
      toast(msg, 4200); announce(msg + '。');
      return;
    }
    if (action === 'ops-focus-battle') {
      const pid = el.dataset.province;
      selectProvince(pid, { silent: true });
      toast(`已定位战斗省区：${provinceNameOf(pid)}。`, 2200);
      announce(`已定位战斗省区：${provinceNameOf(pid)}。`);
      return;
    }
    if (action === 'ops-toggle-target') {
      const pid = el.dataset.province;
      const set = new Set(state.opsTargets);
      if (set.has(pid)) set.delete(pid); else set.add(pid);
      state.opsTargets = [...set];
      if (state.panel === 'ops' && !state.dialog) refreshOpenDrawerBody(`ops-target:${pid}`);
      announce(`进攻线待设定目标 ${state.opsTargets.length} 个。`);
      return;
    }
    if (action === 'ops-set-line') {
      const res = commands.dispatch(state.sim, { type: 'army.setOffensiveLine', countryId: me.id, armyId: army.id, targetProvinceIds: state.opsTargets.slice() });
      if (!res.ok) { failMsg('无法设定进攻线', res); return; }
      if (!res.events.length) { toast('进攻线目标未变化。', 2200); if (state.panel === 'ops') refreshOpenDrawerBody('ops-set-line'); return; }
      const ev = res.events[0];
      state.opsEditArmy = null;
      const msg = ev.created
        ? `已为「${army.name}」设定进攻线（${ev.targetProvinceIds.length} 个目标），计划进入准备态：上限 ${ev.maxReadiness}%，门槛 ${ev.threshold}%，速率 +${ev.gainPerDay.toFixed(1)}/日。`
        : `已更新「${army.name}」进攻线（${ev.targetProvinceIds.length} 个目标）：准备度 ${ev.readinessBefore}→${ev.readinessAfter}（改目标 −${ev.penalty}），回到准备态。`;
      opsAfterChange('ops-set-line', msg);
      return;
    }
    if (action === 'ops-start-plan' || action === 'ops-pause-plan' || action === 'ops-cancel-plan') {
      const type = action === 'ops-start-plan' ? 'army.startPlan' : action === 'ops-pause-plan' ? 'army.pausePlan' : 'army.cancelPlan';
      const res = commands.dispatch(state.sim, { type, countryId: me.id, armyId: army.id });
      if (!res.ok) { failMsg(action === 'ops-start-plan' ? '无法执行计划' : action === 'ops-pause-plan' ? '无法暂停计划' : '无法取消计划', res); return; }
      const ev = res.events[0];
      let msg;
      if (action === 'ops-start-plan') msg = `${ev.resumed ? '已恢复执行' : '已开始执行'}「${army.name}」计划：准备度 ${ev.readiness}/${ev.threshold}${me.atWar ? '' : '（未宣战：先在「集团军与计划」向邻国宣战，越境进攻受阻，受阻原因显示在底栏）'}。`;
      else if (action === 'ops-pause-plan') msg = `已暂停「${army.name}」计划：准备度保持 ${ev.readiness}%，撤回计划命令 ${ev.clearedOrders} 条。`;
      else msg = `已取消「${army.name}」进攻计划，撤回计划命令 ${ev.clearedOrders} 条。`;
      if (action === 'ops-cancel-plan') state.opsEditArmy = null;
      opsAfterChange(action === 'ops-cancel-plan' ? 'ops-select:' + army.id : 'ops-set-line', msg);
    }
  }

  function bindEvents() {
    $('startMenu').addEventListener('click', e => {
      const b = e.target.closest('[data-action]'); if (b) handleAction(b.dataset.action, b);
    });
    $('worldPreview').addEventListener('click', e => {
      if (state.mode !== 'preview') return;
      const opt = e.target.closest('[data-faction-id]');
      if (opt) { selectPreviewFaction(opt.dataset.factionId); return; }
      const act = e.target.closest('[data-action]');
      if (!act) return;
      const action = act.dataset.action;
      if (action === 'preview-back') previewBack();
      else if (action === 'preview-regen') regeneratePreview();
      else if (action === 'preview-start') startFromPreview();
    });
    $('wpFactionList').addEventListener('keydown', e => {
      if (state.mode !== 'preview') return;
      const btns = [...$('wpFactionList').querySelectorAll('[data-faction-id]')];
      if (!btns.length) return;
      const idx = btns.indexOf(document.activeElement);
      let next = -1;
      if (e.key === 'ArrowDown') next = idx < 0 ? 0 : (idx + 1) % btns.length;
      else if (e.key === 'ArrowUp') next = idx < 0 ? btns.length - 1 : (idx - 1 + btns.length) % btns.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = btns.length - 1;
      if (next < 0) return;
      e.preventDefault();
      const b = btns[next];
      selectPreviewFaction(b.dataset.factionId, { silent: true });
      b.focus({ preventScroll: true });
      if (b.scrollIntoView) b.scrollIntoView({ block: 'nearest' });
      const f = state.previewWorld ? state.previewWorld.factions.find(x => x.id === b.dataset.factionId) : null;
      if (f) announce(`已选择${f.name}：${f.ideology}，${f.provinceCount} 个省区。`);
    });
    $('topbar').addEventListener('click', e => {
      const act = e.target.closest('[data-action]');
      if (act) { handleAction(act.dataset.action, act); return; }
      const sp = e.target.closest('[data-speed]');
      if (sp) setSpeed(Number(sp.dataset.speed));
    });
    $('navRail').addEventListener('click', e => {
      const b = e.target.closest('[data-panel]'); if (!b) return;
      if (state.panel === b.dataset.panel) closePanel(); else openPanel(b.dataset.panel, { trigger: b });
    });
    $('outliner').addEventListener('click', e => {
      const toggle = e.target.closest('#outToggle');
      if (toggle) {
        const out = $('outliner');
        const collapsed = out.classList.toggle('is-collapsed');
        toggle.setAttribute('aria-expanded', String(!collapsed));
        toggle.setAttribute('aria-label', collapsed ? '展开战区栏' : '折叠战区栏');
        toggle.textContent = collapsed ? '〉' : '〈';
        map.resize();
        announce(collapsed ? '战区栏已折叠。' : '战区栏已展开。');
        return;
      }
      const army = e.target.closest('[data-army]');
      if (army) { selectArmy(army.dataset.army); return; }
      const div = e.target.closest('[data-division]');
      if (div) { selectDivision(div.dataset.division); return; }
      const battleRow = e.target.closest('[data-battle-province]');
      if (battleRow) {
        const pid = battleRow.dataset.battleProvince;
        selectProvince(pid);
        toast(`已定位战斗省区：${provinceNameOf(pid)}。`, 2200);
        return;
      }
      const alert = e.target.closest('[data-alert]');
      if (alert) {
        const alerts = (fixture.panels && fixture.panels.alerts) || [];
        const a = alerts[Number(alert.dataset.alert)]; if (!a) return;
        if (a.army) { state.selectedArmy = a.army; renderArmies(); updateCommandBar(); }
        if (a.mode) setMapMode(a.mode, { silent: true });
        selectProvince(a.province);
        const ap = byProvince.get(a.province);
        toast(`已定位：${ap ? ap.name : a.province}${a.mode ? ' · 补给地图模式' : ''}`, 2600);
      }
    });
    document.querySelector('.map-modes').addEventListener('click', e => {
      const b = e.target.closest('[data-map-mode]'); if (b) setMapMode(b.dataset.mapMode);
    });
    $('provinceCard').addEventListener('click', e => { if (e.target.closest('#pcClose')) { clearProvince(); announce('已取消选中省区。'); } });
    $('commandBar').addEventListener('click', e => {
      if (e.target.closest('#planPrimary')) planAction('primary');
      else if (e.target.closest('#planCancel')) planAction('cancel');
      else if (e.target.closest('#opsOpen')) openPanel('ops', { trigger: e.target.closest('#opsOpen') });
    });
    $('drawer').addEventListener('click', e => {
      if (e.target.closest('[data-close-drawer]')) { closePanel(); return; }
      const act = e.target.closest('[data-action]'); if (!act) return;
      if (act.dataset.action === 'enact-law') {
        if (!state.sim || !isPlayingSim() || !politics) return;
        const category = act.dataset.category, lawId = act.dataset.law;
        const st = politics.lawStatus(state.sim, state.sim.playerId, category, lawId);
        if (!st.available) { toast(`不可颁布：${st.reason}`, 3000); return; }
        state.lawPreview = { category, lawId };
        refreshOpenDrawerBody('confirm-law');
        const pv = politics.previewLawChange(state.sim, state.sim.playerId, category, lawId);
        if (pv) announce(`已打开预览：${pv.law.label}，消耗 ${pv.cost} PP，即时稳定 ${pv.before.stability} → ${pv.after.stability}、战支 ${pv.before.warSupport} → ${pv.after.warSupport}；确认后颁布。`);
        return;
      }
      if (act.dataset.action === 'cancel-law') {
        const prev = state.lawPreview;
        state.lawPreview = null;
        refreshOpenDrawerBody(prev ? `law:${prev.category}:${prev.lawId}` : null);
        announce('已取消法案预览。');
        return;
      }
      if (act.dataset.action === 'confirm-law') { confirmLawAction(); return; }
      if (act.dataset.action === 'research-start') { researchAction('research.start', act.dataset.tech); return; }
      if (act.dataset.action === 'research-cancel') { researchAction('research.cancel', act.dataset.tech); return; }
      if (act.dataset.action === 'construction-add') {
        if (!state.sim || !isPlayingSim() || !commands) return;
        const res = commands.dispatch(state.sim, { type: 'construction.add', countryId: state.sim.playerId, building: act.dataset.type, target: act.dataset.target });
        if (!res.ok) {
          const reason = (res.params && res.params.reason) || res.code;
          toast(`无法加入队列：${reason}`, 3000); announce(`无法加入队列：${reason}。`);
          return;
        }
        const ev = res.events[0];
        syncHud();
        refreshOpenDrawerBody();
        if (!document.activeElement || document.activeElement === document.body) {
          const close = $('drawer').querySelector('.drawer-close'); if (close) close.focus({ preventScroll: true });
        }
        const msg = `已加入建造队列：${ev.label}（第 ${ev.position} 项，预计 ${ev.cost} 建造点）。`;
        toast(msg, 3600); announce(msg);
        return;
      }
      if (act.dataset.action === 'construction-pause') { constructionAction('pause', act.dataset.project); return; }
      if (act.dataset.action === 'construction-resume') { constructionAction('resume', act.dataset.project); return; }
      if (act.dataset.action === 'construction-move') { constructionAction('move', act.dataset.project, act.dataset.dir); return; }
      if (act.dataset.action === 'construction-cancel') { confirmConstructionCancel(act.dataset.project); return; }
      if (act.dataset.action === 'production-tab') {
        state.productionTab = act.dataset.tab === 'military' ? 'military' : 'construction';
        refreshOpenDrawerBody(`prod-tab:${state.productionTab}`);
        announce(state.productionTab === 'military' ? '已切换至军工生产页签。' : '已切换至建造与设施页签。');
        return;
      }
      if (act.dataset.action === 'production-assign') { productionAction(act.dataset.line, act); return; }
      if (act.dataset.action === 'template-new') { templateAction('new', act); return; }
      if (act.dataset.action === 'template-edit') { templateAction('edit', act); return; }
      if (act.dataset.action === 'template-edit-cancel') { templateAction('cancel', act); return; }
      if (act.dataset.action === 'template-unit') { templateAction('unit', act); return; }
      if (act.dataset.action === 'template-save') { templateAction('save', act); return; }
      if (act.dataset.action === 'training-enqueue') { trainingAction('enqueue', act); return; }
      if (act.dataset.action === 'training-cancel') { trainingAction('cancel', act); return; }
      if (act.dataset.action === 'division-upgrade') { divisionUpgradeAction(act.dataset.division); return; }
      if (act.dataset.action === 'ops-select-army') { opsSelectArmy(act.dataset.army); return; }
      if (act.dataset.action && act.dataset.action.startsWith('ops-')) { opsAction(act.dataset.action, act); return; }
      if (act.dataset.action === 'save-now') { saveNowAction(); return; }
      if (act.dataset.action === 'save-load') { loadSaveSlot(Number(act.dataset.slot)); return; }
      if (act.dataset.action === 'save-delete') {
        if (!saveApi) return;
        const slot = Number(act.dataset.slot);
        const r = saveApi.deleteSlot(null, slot);
        if (!r.ok) { toast(`删除失败：${r.reason || r.code}`, 3400); return; }
        toast(`已删除槽位 0${slot} 的自动档。`, 2600); announce(`已删除槽位 0${slot} 的自动档。`);
        if (state.panel === 'save' && !state.dialog) refreshOpenDrawerBody('save-load:' + slot);
        return;
      }
      if (act.dataset.action === 'save-export') { exportSaveAction(); return; }
      if (act.dataset.action === 'save-import-text') {
        const ta = $('importSaveText');
        if (ta) importSaveText(ta.value);
        return;
      }
      if (act.dataset.action === 'show-supply') {
        closePanel({ silent: true });
        setMapMode('supply', { silent: true });
        if (isGen()) {
          const target = (fixture.factions[0] && fixture.factions[0].capital) || (fixture.supply.hubs || [])[0] || null;
          if (target) selectProvince(target, { silent: true });
          toast(`已切换至补给地图：显示${fixture.factions[0].short}的补给链路、补给源、短缺与断供省区（B8）。`, 3200);
        } else {
          selectProvince('p12', { silent: true });
          toast('已切换至补给地图：风蚀滩、鹰巢为样例缺供省区。真实补给网络已在生成世界 B8 接入。', 3200);
        }
        $('map').focus({ preventScroll: true });
      } else if (act.dataset.action === 'open-menu') {
        closePanel({ silent: true }); openMenu();
      }
    });
    $('drawer').addEventListener('change', e => {
      if (e.target && e.target.id === 'importSaveFile') {
        const file = e.target.files && e.target.files[0];
        if (file) {
          const reader = new FileReader();
          reader.onload = () => { importSaveText(String(reader.result || '')); };
          reader.onerror = () => { toast('读取存档文件失败。', 3200); announce('读取存档文件失败。'); };
          reader.readAsText(file);
        }
        e.target.value = '';
        return;
      }
      if (e.target && e.target.id === 'buildProvinceTarget') {
        state.buildProvinceTarget = e.target.value;
        refreshOpenDrawerBody('buildProvinceTarget');
        const p = state.sim ? construction.findProvince(state.sim, state.buildProvinceTarget) : null;
        if (p) announce(`已选择目标省区：${p.name}。`);
        return;
      }
      if (e.target && e.target.id === 'trainingTemplate') {
        state.trainingTemplateId = e.target.value;
        refreshOpenDrawerBody('trainingTemplate');
        return;
      }
      if (e.target && e.target.id === 'trainingCount') {
        state.trainingCount = Math.max(1, Math.min(rules.recruitment.maxTrainingPerOrder, Math.round(Number(e.target.value) || 1)));
        refreshOpenDrawerBody('trainingCount');
        return;
      }
      if (e.target && e.target.id === 'trainingTarget') {
        state.trainingTargetId = e.target.value;
        refreshOpenDrawerBody('trainingTarget');
        return;
      }
      if (e.target && e.target.id === 'templateNameInput' && state.templateEdit) {
        state.templateEdit.name = e.target.value;
        refreshOpenDrawerBody('templateNameInput');
        return;
      }
    });
    $('drawer').addEventListener('input', e => {
      if (e.target && e.target.id === 'templateNameInput' && state.templateEdit) state.templateEdit.name = e.target.value;
      if (e.target && e.target.id === 'opsArmyName') state.opsRenameName = e.target.value;
      if (e.target && e.target.id === 'opsNewArmyName') state.opsNewArmyName = e.target.value;
    });
    const confirmDlg = $('confirmDialog');
    confirmDlg.addEventListener('click', e => {
      const dlg = $('confirmDialog');
      if (e.target === dlg) { if (dlg.open) dlg.close(); return; }
      if (e.target.closest('[data-close-confirm],[data-confirm-cancel]')) { if (dlg.open) dlg.close(); return; }
      const ok = e.target.closest('[data-confirm-ok]');
      if (ok) {
        const act = confirmAction;
        confirmAction = null;
        if (dlg.open) dlg.close();
        if (act) act();
      }
    });
    confirmDlg.addEventListener('close', onConfirmClose);
    const evDlg = $('eventDialog');
    if (evDlg) {
      evDlg.addEventListener('click', e => {
        const btn = e.target.closest('[data-event-choice]');
        if (btn) chooseEventOption(btn.dataset.eventId, btn.dataset.eventChoice);
      });
      evDlg.addEventListener('cancel', e => { e.preventDefault(); toast('请先选择一项事件选项，再继续推进时钟。', 2800); });
    }
    const resDlg = $('resultDialog');
    if (resDlg) {
      resDlg.addEventListener('click', e => {
        if (e.target.closest('[data-result-continue]')) { closeResultDialog(); return; }
        if (e.target.closest('[data-result-save]')) { closeResultDialog(); openPanel('save'); return; }
        if (e.target.closest('[data-result-menu]')) { closeResultDialog(); openMenu(); return; }
      });
      resDlg.addEventListener('close', () => { state.resultOpen = false; });
      resDlg.addEventListener('cancel', e => { state.resultOpen = false; });
    }
    const dlg = $('sheetDialog');
    dlg.addEventListener('click', onDialogClick);
    dlg.addEventListener('input', onDialogInput);
    dlg.addEventListener('close', onDialogClose);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && dlg.open) { e.preventDefault(); dlg.close(); }
    }, true);

    bindMapInteraction();
    bindKeyboard();
  }

  /* ── 地图指针与滚轮 ───────────────────────────────────────── */
  function bindMapInteraction() {
    const canvas = $('map');
    let drag = null;
    function hoverAt(e) {
      if (state.menuOpen || state.dialog) return;
      const pid = map.pickAt(e.clientX, e.clientY);
      if (pid !== state.hoverProvince) {
        state.hoverProvince = pid;
        map.setState({ hover: pid });
        if (pid) updateTooltip(pid, e.clientX, e.clientY); else $('tooltip').hidden = true;
      } else if (pid) {
        updateTooltip(pid, e.clientX, e.clientY);
      }
      previewClassFor(pid);
    }
    function previewClassFor(pid) {
      const p = pid ? byProvince.get(pid) : null;
      canvas.classList.toggle('can-order', !!(p && state.selectedArmy));
    }
    canvas.addEventListener('pointerdown', e => {
      if (state.menuOpen || state.dialog) return;
      if (e.button !== 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false };
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      canvas.classList.add('is-dragging');
      $('tooltip').hidden = true;
    });
    canvas.addEventListener('pointermove', e => {
      if (state.menuOpen || state.dialog) return;
      if (drag && drag.id === e.pointerId) {
        const dx = e.clientX - drag.lx, dy = e.clientY - drag.ly;
        if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true;
        if (drag.moved) {
          map.panBy(dx, dy);
          drag.lx = e.clientX; drag.ly = e.clientY;
          $('tooltip').hidden = true;
          return;
        }
      }
      hoverAt(e);
    });
    canvas.addEventListener('pointerup', e => {
      if (!drag || drag.id !== e.pointerId) return;
      const wasDrag = drag.moved; drag = null;
      canvas.classList.remove('is-dragging');
      try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      if (state.menuOpen || state.dialog) return;
      if (!wasDrag && e.button === 0) {
        selectProvince(map.pickAt(e.clientX, e.clientY));
      }
    });
    canvas.addEventListener('pointercancel', () => { drag = null; canvas.classList.remove('is-dragging'); });
    canvas.addEventListener('pointerleave', () => {
      if (!drag) { clearHover(); canvas.classList.remove('can-order'); }
    });
    canvas.addEventListener('wheel', e => {
      if (state.menuOpen || state.dialog) return;
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0012);
      map.zoomAt(e.clientX, e.clientY, factor);
    }, { passive: false });
    canvas.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (state.menuOpen || state.dialog) return;
      if (state.mode === 'preview') {
        toast('B10 预览：点击右侧势力卡片选择执掌势力后开始；开局后可宣战/建设/战斗/存档。', 3000);
        return;
      }
      const pid = map.pickAt(e.clientX, e.clientY);
      if (!pid) { toast('此处没有省区目标。', 2200); return; }
      const p = byProvince.get(pid);
      if (isGen() && state.sim && state.mode === 'playing' && operations) {
        const sp = state.sim.provinces.find(x => x.id === pid);
        if (!sp) return;
        const c = playerCountry(); if (!c) return;
        if (!state.selectedDivision || !c.divisions.some(d => d.id === state.selectedDivision)) {
          const first = c.divisions.find(d => d.armyId === state.selectedArmy) || c.divisions[0];
          if (!first) { toast('尚无现役师可下达命令。', 2600); return; }
          state.selectedDivision = first.id;
          if (first.armyId) state.selectedArmy = first.armyId;
        }
        const div = c.divisions.find(d => d.id === state.selectedDivision);
        if (!div) return;
        if (sp.controller === c.id) {
          const res = commands.dispatch(state.sim, { type: 'division.move', countryId: c.id, divisionId: div.id, targetProvinceId: pid });
          if (!res.ok) {
            const reason = (res.params && res.params.reason) || res.code;
            toast(`无法移动：${reason}`, 3400); announce(`无法移动：${reason}。`);
            return;
          }
          const ev = res.events.find(e => e.type === 'division.move_ordered') || res.events[0];
          const dis = res.events.find(e => e.type === 'plan.disrupted');
          syncHud(); renderArmies(); renderDivisions(); updateCommandBar(); updateMapOverlay();
          if (state.panel === 'ops' && !state.dialog) refreshOpenDrawerBody(true);
          const msg = `已下令「${div.name}」移动至「${sp.name}」：${ev.path.length} 省区，预计 ${ev.etaHours.toFixed(1)} 小时（速度 ${ev.speed}）${dis ? `；集团军计划准备度 ${dis.readinessBefore}→${dis.readinessAfter}${dis.statusAfter === 'paused' ? '，计划转为已暂停' : ''}` : ''}。`;
          toast(msg, 4200); announce(msg + '。');
        } else {
          const res = commands.dispatch(state.sim, { type: 'division.attack', countryId: c.id, divisionId: div.id, targetProvinceId: pid });
          if (!res.ok) {
            const reason = (res.params && res.params.reason) || res.code;
            toast(`无法进攻：${reason}`, 3800); announce(`无法进攻：${reason}。`);
            return;
          }
          const ev = res.events[0];
          syncHud(); renderArmies(); renderDivisions(); updateCommandBar(); updateMapOverlay();
          if (state.panel === 'ops' && !state.dialog) refreshOpenDrawerBody(true);
          const holder = state.sim.countries.find(x => x.id === sp.controller);
          const msg = `已下令「${div.name}」进攻「${sp.name}」（${holder ? holder.short : sp.controller}控制）：${ev.note || operations.attackNote}。`;
          toast(msg, 4200); announce(msg + '。');
        }
        return;
      }
      if (!state.selectedArmy) { toast('请先在右侧「战区编制」选择一个集团军。', 2400); return; }
      const fl = fixture.factions[p.controller].short;
      if (isGen()) toast('B10 生成世界：请先开始对局后再下达移动/进攻命令。', 2600);
      else if (p.controller === 0) toast(`阶段 A 原型：向「${p.name}」移动的命令与路线预览已在 B10 生成世界启用；样例战区不运行规则。`, 3000);
      else if (p.controller === 1) toast(`阶段 A 原型：对「${p.name}」（${fl}）的进攻与战斗结算由 B10 生成世界提供；样例战区不运行规则。`, 2800);
      else toast(`「${p.name}」属于${fl}：外交关系与通行权将在 C2 接入。`, 2600);
    });
  }

  /* ── 键盘快捷键 ───────────────────────────────────────────── */
  function zoomCenter(factor) {
    const cam = map.camera;
    map.zoomAt(cam.anchorX, cam.anchorY, factor);
  }
  function bindKeyboard() {
    document.addEventListener('keydown', e => {
      if (state.confirmOpen) return; // 确认对话框由原生 <dialog> 处理 Esc/Tab
      if (state.mode === 'preview') {
        if (e.key === 'Escape') { e.preventDefault(); previewBack(); }
        return;
      }
      if (e.key === 'Escape') {
        if (state.dialog) return; // 原生 dialog 处理 Esc 并触发 close
        if (state.menuOpen) return;
        if (state.panel) { e.preventDefault(); closePanel(); return; }
        if (state.selectedProvince) { e.preventDefault(); clearProvince(); announce('已取消选中省区。'); }
        return;
      }
      if (state.dialog || state.menuOpen) return;
      const t = e.target;
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (typing) return;
      const onInteractive = t && t.closest && t.closest('button, a, [role="button"]');
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ') {
        if (onInteractive) return;
        e.preventDefault(); togglePause(); return;
      }
      if (e.key >= '1' && e.key <= '5') { e.preventDefault(); setSpeed(Number(e.key)); return; }
      const k = e.key;
      if (k === 'm' || k === 'M') { e.preventDefault(); cycleMapMode(); return; }
      if (k === '+' || k === '=') { e.preventDefault(); zoomCenter(1.2); return; }
      if (k === '-' || k === '_') { e.preventDefault(); zoomCenter(1 / 1.2); return; }
      if (k === 'Home') { e.preventDefault(); map.resetCamera(); toast('镜头已复位至全图适配。', 1800); return; }
      if (k === 'ArrowLeft' || k === 'a' || k === 'A') { e.preventDefault(); map.panBy(42, 0); return; }
      if (k === 'ArrowRight' || k === 'd' || k === 'D') { e.preventDefault(); map.panBy(-42, 0); return; }
      if (k === 'ArrowUp' || k === 'w' || k === 'W') { e.preventDefault(); map.panBy(0, 42); return; }
      if (k === 'ArrowDown' || k === 's' || k === 'S') { e.preventDefault(); map.panBy(0, -42); return; }
    });
  }

  /* ── 初始化 ───────────────────────────────────────────────── */
  function init() {
    map = IA.render.createMap($('map'), fixture);
    bindEvents();
    adoptFixture(fixture);
    syncHud(); renderArmies(); renderAlerts(); updateCommandBar(); updateProvinceCard();
    setMapMode('control', { silent: true });
    if (saveApi) {
      const savedPrefs = saveApi.loadPrefs(null);
      if (savedPrefs) {
        for (const k of saveApi.PREF_KEYS) if (typeof savedPrefs[k] === 'boolean' && (k in state.prefs)) state.prefs[k] = savedPrefs[k];
      }
    }
    applyPrefs();
    const params = new URLSearchParams(window.location.search);
    if (params.get('prototype') === 'map') {
      enterMap({ silent: true });
      if (params.get('mode')) setMapMode(params.get('mode'), { silent: true });
      if (params.get('army')) selectArmy(params.get('army'), { silent: true });
      if (params.get('select')) selectProvince(params.get('select'), { silent: true });
      if (params.get('panel')) openPanel(params.get('panel'), { silent: true });
      if (params.get('sheet')) openSheet(params.get('sheet'), { silent: true });
    } else {
      openMenu({ silent: true });
    }
  }

  IA.ui.shell = Object.freeze({ version: 'b10', state, map: () => map });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
