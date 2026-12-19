/* Iron Atlas · 阶段 B5 界面壳层（继承阶段 A 与 B1–B4）
 * B1：世界设定 → 确定性生成 → 全屏预览与势力选择 → 开局。
 * B2：生成世界开局后接入真实小时时钟、速度档、每日 PP/稳定度/战争支持度与两类法案。
 * B3：34 项科技与 2–4 研究槽、民用工厂建造队列与 6 类建筑/设施、4 种战略资源产出与短缺预警。
 * B4：生产面板建造/军工双页签、5 条装备产线工厂分配/撤回、效率、资源配方覆盖/停摆与装备库存。
 * B5：征兵面板（师模板编辑/版本、人力池、训练队列、连通目标部署、现役师补员与升级）与地图兵牌同步。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas;
  if (!IA || !IA.ui) return;
  if (typeof document === 'undefined' || !IA.data || !IA.data.fixture || !IA.data.presets || !IA.data.rules || !IA.core || !IA.core.rng || !IA.sim || !IA.sim.worldgen || !IA.sim.politics || !IA.sim.resources || !IA.sim.research || !IA.sim.construction || !IA.sim.production || !IA.sim.recruitment || !IA.render || !IA.render.createMap) {
    IA.ui.shell = Object.freeze({ version: 'b5' });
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
  const simState = IA.sim.state;
  const simTick = IA.sim.tick;
  const commands = IA.sim.commands;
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
  let byProvince = new Map(fixture.provinces.map(p => [p.id, p]));

  const state = {
    mode: 'menu', // 'menu' | 'sample' | 'preview' | 'playing'
    menuOpen: true,
    dialog: null,
    panel: null,
    mapMode: 'control',
    selectedProvince: null,
    selectedArmy: 'army-1',
    selectedCounter: null,
    hoverProvince: null,
    speed: 0,
    lastSpeed: 1,
    plans: Object.fromEntries(SAMPLE_WORLD.armies.map(a => [a.id, { status: a.status || 'preparing', readiness: a.readiness }])),
    prefs: { reduced: mediaReduced, compact: false, contrast: false },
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
    confirmOpen: false,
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

  function isGen() { return !!(fixture && fixture.meta && fixture.meta.source === 'generated'); }
  function isPlayingSim() { return !!(state.sim && state.mode === 'playing'); }
  function playerCountry() { return state.sim && state.sim.countries ? state.sim.countries[0] : null; }
  function initPlans() {
    state.plans = Object.fromEntries((fixture.armies || []).map(a => [a.id, { status: a.status || 'preparing', readiness: typeof a.readiness === 'number' ? a.readiness : 0 }]));
  }
  function adoptFixture(next, opts) {
    opts = opts || {};
    fixture = next;
    byProvince = new Map(fixture.provinces.map(p => [p.id, p]));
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
    if (mode === 'terrain') return '地形着色 · 粗线为省区边界 · B5 生成世界';
    if (mode === 'control') return `米白：${f0.short}（我方） · 其余色块：${Math.max(0, fixture.factions.length - 1)} 个 AI 势力`;
    return '青色线：首都出发的补给链路 · 菱形：枢纽（B8 接入容量与断供）';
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
    const pid = state.sim.playerId;
    const list = Array.isArray(events) ? events : [];
    const daySettled = list.some(e => e.type === 'country.daily' && e.countryId === pid);
    const researchDone = list.filter(e => e.type === 'research.completed' && e.countryId === pid);
    const buildDone = list.filter(e => e.type === 'construction.completed' && e.countryId === pid);
    const prodDaily = list.filter(e => e.type === 'production.daily' && e.countryId === pid);
    const trainingDone = list.filter(e => e.type === 'training.completed' && e.countryId === pid);
    const reinforced = list.filter(e => e.type === 'division.reinforced' && e.countryId === pid);
    if ((daySettled || researchDone.length || buildDone.length || prodDaily.length || trainingDone.length) && !state.dialog && !state.confirmOpen) {
      if (['politics', 'research', 'production', 'recruitment'].includes(state.panel)) refreshOpenDrawerBody(true);
    }
    if (isGen()) {
      renderArmies();
      if (state.selectedProvince) updateProvinceCard();
    }
    if (researchDone.length || buildDone.length || prodDaily.length || trainingDone.length) {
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
      const msg = parts.join(' · ');
      toast(msg, 4600);
      announce(msg + '。');
    } else if (reinforced.length && state.panel === 'recruitment') {
      // 补员/组织度恢复仅在征兵面板打开时以状态栏提示，避免每日刷屏
      announce(`现役师补员：${reinforced.length} 个师更新了人力、装备或组织度。`);
    }
  }
  function detachSim() {
    stopTicker();
    if ($('confirmDialog').open) closeConfirm();
    state.sim = null;
    state.lawPreview = null;
    state.buildProvinceTarget = null;
    state.productionTab = 'construction';
    state.templateEdit = null;
    state.trainingTemplateId = null;
    state.trainingCount = 1;
    state.trainingTargetId = null;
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
    if (smalls[0]) {
      if (isGen() && state.sim && state.sim.countries[0]) {
        const me = state.sim.countries[0];
        const unassigned = me.divisions.filter(d => !d.armyId).length;
        smalls[0].textContent = `${armies.length} 支 · ${me.divisions.length} 个师${unassigned ? `（待编 ${unassigned}）` : ''}`;
      } else {
        smalls[0].textContent = `${armies.length} 支 · ${armies.reduce((sum, a) => sum + (a.divisions || 0), 0)} 个师`;
      }
    }
    const alerts = fixture.panels && fixture.panels.alerts ? fixture.panels.alerts : [];
    if (smalls[1]) smalls[1].textContent = `${alerts.length} 条`;
    const note = document.querySelector('#outliner .out-note');
    if (note) {
      if (isGen()) {
        const k = fixture.meta.continentCount > 1 ? ` · ${fixture.meta.continentCount} 大陆` : '';
        const tail = isPlayingSim() ? '时钟/政治/科研/建造/军工/征兵运行中' : 'B5 生成世界（待开局）';
        note.textContent = `B5 生成世界 · ${fixture.meta.provinceCount} 省区 · ${fixture.factions.length} 势力${k} · ${tail}`;
      } else note.textContent = '样例夹具 · 16 省区 · 操作见「?」';
    }
  }
  function syncHud() {
    const gen = isGen();
    const sc = gen && state.sim ? state.sim.countries[0] : null;
    const me = sc || fixture.factions[0]; if (!me) return;
    if (gen && sc) syncMapCounters();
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
        if (gen) { rubberRes.classList.toggle('is-short', res.rubber < 90); rubberRes.title = '橡胶库存初始值（B5 军工消耗与征兵装备消耗已接入；B8 接入补给消耗）'; }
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
      if (eyebrow) eyebrow.textContent = '第 1 日 · B5 待开局';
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
  }

  /* ── 时间速度：生成世界走真实 B5 时钟；样例战区仅 UI 演示 ─── */
  function setSpeed(n, opts) {
    if (![0, 1, 2, 3, 4, 5].includes(n)) return;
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
    announce(`样例战区时间速度：${label}。样例夹具不推进时钟；生成世界由 B5 时钟推进。`);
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
    const tail = state.mode === 'preview' ? 'B5 预览 · 点击右侧势力卡片选择执掌势力' : isGen() ? '点击选中省区 · 右键查看 B5 提示' : '点击选中 · 右键查看原型反馈';
    tip.innerHTML = `<b>${esc(p.name)}</b><span>${esc(TERRAIN[p.terrain])} · ${esc(f ? f.short : '无主')}控制 · 胜利点 ${p.vp}</span>` +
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
    const c = counterAt(p.id);
    $('pcName').textContent = p.name;
    $('pcSub').textContent = `${f.name} · ${p.capital ? '首都' : '省区'} · ${p.resource !== 'none' ? RESOURCE[p.resource] + '产地' : '无资源标记'}`;
    $('pcTerrain').textContent = TERRAIN[p.terrain];
    $('pcOwner').textContent = f.short;
    $('pcVp').textContent = `${p.vp} / 5`;
    $('pcSupply').textContent = fixture.supply.shortage.includes(p.id) ? '短缺 · 断供' : p.hub ? '枢纽 · 正常' : '正常';
    const cText = c ? `${fixture.factions[c.faction].short} ${KIND[c.kind]} × ${c.count}（组织度 ${Math.round(c.org * 100)}%）` : '无驻军标记';
    $('pcNote').textContent = isGen()
      ? `${cText}。B5 生成世界：兵牌同步现役师部署；时钟、政治、科研、建造、军工与征兵已运行；移动、战斗与命令结算从 B6/B7 接入。`
      : `${cText}。阶段 A 样例夹具，战斗与命令结算尚未接入。`;
    card.hidden = false;
  }
  function clearProvince() {
    state.selectedProvince = null; state.selectedCounter = null;
    if (map) map.setState({ selected: null, selectedCounter: null });
    updateProvinceCard();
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
    if (c && c.faction === 0) { state.selectedArmy = c.army; renderArmies(); updateCommandBar(); }
    if (map) map.setState({ selected: pid, selectedCounter: state.selectedCounter, selectedArmy: state.selectedArmy });
    updateProvinceCard();
    if (!opts.silent) announce(`已选中${p.name}，${fixture.factions[p.controller].name}控制。`);
  }
  function selectArmy(id, opts) {
    opts = opts || {};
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
    rootEl.innerHTML = (fixture.armies || []).map((a, i) => {
      const p = state.plans[a.id] || (state.plans[a.id] = { status: a.status || 'preparing', readiness: a.readiness || 0 });
      const count = armyDivisionCount(a);
      const desc = isGen() && state.sim ? `${count} 个师` : a.desc;
      return `<button type="button" class="army-card${a.id === state.selectedArmy ? ' is-selected' : ''}" data-army="${a.id}" aria-pressed="${a.id === state.selectedArmy}" title="选择 ${esc(a.name)}">
        <span class="army-code">A${i + 1}</span>
        <span class="army-txt"><b>${esc(a.name)}</b><small>${esc(desc)} · 准备度 ${p.readiness}%</small></span>
        <span class="army-state">${planLabel(p.status)}</span>
      </button>`;
    }).join('');
    updateOutlinerMeta();
  }
  function renderAlerts() {
    const alerts = fixture.panels && fixture.panels.alerts ? fixture.panels.alerts : [];
    $('alertList').innerHTML = alerts.map((a, i) =>
      `<button type="button" class="alert-item" data-alert="${i}" data-level="${a.level}" title="定位到相关省区"><span class="alert-mark" aria-hidden="true">!</span><span>${esc(a.text)}</span></button>`
    ).join('');
    updateOutlinerMeta();
  }
  function updateCommandBar() {
    const bar = $('commandBar');
    const a = fixture.armies.find(x => x.id === state.selectedArmy);
    if (!a) { bar.hidden = true; return; }
    bar.hidden = false;
    const p = state.plans[a.id];
    const idx = fixture.armies.indexOf(a) + 1;
    $('cmdBadge').textContent = 'A' + idx;
    $('cmdArmy').textContent = a.name;
    const cmdCount = armyDivisionCount(a);
    $('cmdDesc').textContent = `${isGen() && state.sim ? `${cmdCount} 个师` : a.desc} · ${a.front} → ${a.target}`;
    $('cmdStatus').textContent = `计划：${planLabel(p.status)}`;
    $('cmdMeter').style.width = p.readiness + '%';
    $('cmdPercent').textContent = p.readiness + '%';
    bar.classList.toggle('is-executing', p.status === 'executing');
    bar.classList.toggle('is-paused', p.status === 'paused');
    $('planPrimary').textContent = p.status === 'executing' ? '暂停计划' : p.status === 'paused' ? '恢复执行' : '开始执行';
  }
  function planAction(kind) {
    const id = state.selectedArmy; if (!id) return;
    const a = fixture.armies.find(x => x.id === id), p = state.plans[id]; if (!a || !p) return;
    const scope = isGen() ? 'B5 生成世界 · 原型计划：' : '原型演示：';
    if (kind === 'primary') {
      if (p.status === 'preparing') {
        p.status = 'executing';
        toast(scope + '进攻计划进入执行态。真实进攻线推进与战斗结算在 B6/B7 接入。', 3000);
      } else if (p.status === 'executing') {
        p.status = 'paused';
        toast(scope + '计划已暂停。阶段 B6 将接入被攻击/手动打断对准备度的影响。', 3000);
      } else {
        p.status = 'executing';
        toast(scope + '恢复执行（仅原型界面状态）。', 2200);
      }
    } else {
      p.status = 'preparing';
      toast(scope + '计划已取消，回到准备态。真实准备度累积在 B6 接入。', 3000);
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
      <p class="p-note">国家装备库存：${esc(eqStock)}（军工生产入库；训练配发/补员/升级消耗；补给不足效果在 B8 接入）。</p>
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

  /* ── 抽屉面板 ─────────────────────────────────────────────── */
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
    logistics: {
      kicker: 'LOGISTICS NETWORK · B8',
      title: '后勤与补给',
      render() {
        const gen = isGen();
        const shortage = fixture.supply.shortage.map(id => { const p = byProvince.get(id); return `<div class="p-row"><div><b>${esc(p.name)} <span class="p-tag is-amber">缺供</span></b><small>${esc(fixture.factions[p.controller].name)}控制 · 补给线中断或容量不足</small></div><span class="p-val is-amber">短缺</span></div>`; }).join('');
        const hubs = fixture.supply.hubs.map(id => { const p = byProvince.get(id); return `<span class="p-tag is-cyan">${esc(p.name)}</span>`; }).join(' ');
        const lead = gen
          ? 'B5 生成世界建立了以首都为根、连接所属省区的初始补给树；青色链路仅示意控制范围，尚不计算容量与逐跳衰减。'
          : '补给由首都与补给枢纽经铁路和受控省区传导，逐跳衰减；断供会降低组织度恢复、补员与战斗输出。';
        const shortageBlock = shortage || `<p class="p-lead" style="margin:0">${gen ? 'B5 尚未模拟补给消耗与断供：当前没有缺供省区（B8 接入容量、距离衰减与断路）。' : '当前没有缺供省区。'}</p>`;
        return `<p class="p-lead">${lead}</p>
          <p class="p-callout"><b>阶段 B8</b>补给图、断路与包围损耗将在 B8 接入。${gen ? '当前补给链路为 B5 初始树占位。' : '此处可实际操作：打开补给地图模式并定位缺供省区。'}</p>
          <div class="p-grid-3">
            <div class="p-stat"><span>补给枢纽</span><b>${fixture.supply.hubs.length}</b><small>${gen ? 'B5 初始' : '样例'}</small></div>
            <div class="p-stat"><span>铁路线路</span><b>${fixture.supply.routes.length}</b><small>条</small></div>
            <div class="p-stat"><span>缺供省区</span><b>${fixture.supply.shortage.length}</b><small>${gen ? 'B8 接入' : '红色斜线'}</small></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">缺供省区 <small>${gen ? 'B5 未模拟断供' : '样例'}</small></h3>${shortageBlock}</div>
          <div class="p-section"><h3 class="p-section-title">补给枢纽 <small>菱形标记</small></h3><p class="p-lead" style="margin:0">${hubs || '<span class="p-tag">无</span>'}</p></div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" data-action="show-supply">打开补给地图</button><button class="p-btn" type="button" disabled title="阶段 B8 接入">新建补给枢纽</button></div>
          <p class="p-lock">阶段 B8 接入：补给容量、距离衰减、断路与断供惩罚；${gen ? 'B5 生成世界仅含初始补给树示意。' : '真实补给网络尚不存在。'}</p>`;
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
        const lead = gen
          ? `当前为 B5 生成世界：${esc(me.name)} 与其余 ${others.length} 个势力并立。战争状态、关系、阵营、通行权与贸易尚未模拟（B9/C2 接入），以下为静态名册。`
          : '当前样例战局中，阿斯特兰王国与瑟兰共同体处于交战状态；奥兰公国武装中立。阶段 C2 将扩展关系、阵营、通行权与贸易。';
        const relationRows = gen
          ? `<div class="p-row"><div><b>${esc(me.name)} <span class="p-tag is-cyan">本国</span></b><small>${esc(me.ruler)} · ${esc(me.ideology)}</small></div><span class="p-val">执掌中</span></div>` +
            others.map(f => `<div class="p-row"><div><b>${esc(f.name)} <span class="p-tag">${esc(f.ideology)}</span></b><small>${esc(f.ruler)} · ${f.provinceCount} 省区</small></div><span class="p-val">未接战 · B9/C2</span></div>`).join('')
          : `<div class="p-row"><div><b>${esc(me.name)} <span class="p-tag is-cyan">本国</span></b><small>${esc(me.ruler)} · ${esc(me.ideology)}</small></div><span class="p-val">执掌中</span></div>
            <div class="p-row"><div><b>${esc(enemy.name)} <span class="p-tag is-red">交战</span></b><small>${esc(enemy.ruler)} · ${esc(enemy.ideology)}</small></div><span class="p-val is-red">−100</span></div>
            <div class="p-row"><div><b>${esc(neutral.name)} <span class="p-tag">中立</span></b><small>${esc(neutral.ruler)} · ${esc(neutral.ideology)}</small></div><span class="p-val">+10</span></div>`;
        return `<p class="p-lead">${lead}</p>
          <p class="p-callout"><b>阶段 B9/C2</b>宣战、参战链、通行权与和会将在后续阶段接入；当前为只读${gen ? '名册' : '样例'}。</p>
          <div class="p-grid-2">
            <div class="p-stat"><span>世界紧张度</span><b>${gen ? '—' : '61%'}</b><small>${gen ? 'B9 接入' : '样例'}</small></div>
            <div class="p-stat"><span>交战国</span><b>${gen ? `0 / ${fixture.factions.length}` : '2 / 3'}</b><small>${gen ? 'B9 接入' : '阿斯特兰 · 瑟兰'}</small></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">势力关系 <small>${gen ? `${fixture.factions.length} 势力名册 · 未接战` : '样例'}</small></h3>
            ${relationRows}
          </div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="阶段 B9/C2 接入">提出最后通牒</button><button class="p-btn" type="button" disabled title="阶段 C2 接入">贸易与通行权</button></div>
          <p class="p-lock">阶段 B9/C2 接入：宣战与自动参战、外交关系动作、停战与和会。</p>`;
      }
    },
    save: {
      kicker: 'ARCHIVE & SESSION · B10',
      title: '存档与原局',
      render() {
        const gen = isGen();
        const me = fixture.factions[0] || { name: '—' };
        const simNow = gen && state.sim && politics ? `${politics.dateLabel(state.sim.clock)} ${politics.timeLabel(state.sim.clock)}` : '第 1 日 06:00';
        return `<p class="p-lead">阶段 B10 将提供 3 个轮换自动档与 JSON 手动导出/导入；存档保存世界规模/势力/种子与已生成世界，读档不重新生成。</p>
          <p class="p-callout"><b>阶段 B10</b>当前 B5 进度（含时钟、政治、科研、建造、军工与征兵部署状态）不会写入浏览器存储；刷新页面即回到开场主菜单，不保存对局。</p>
          <div class="p-section"><h3 class="p-section-title">自动档槽位 <small>示意</small></h3>
            <div class="p-row"><div><b>槽位 01 · 当前${gen ? '对局' : '样例'}</b><small>${gen ? `${esc(simNow)} · ${esc(me.name)} · B5 实时政治、军工与征兵（未保存）` : '第 47 日 · 阿斯特兰王国 · 阶段 A 原型（未保存）'}</small></div><span class="p-tag is-amber">不写入</span></div>
            <div class="p-row"><div><b>槽位 02</b><small>阶段 B10 接入</small></div><span class="p-tag">未启用</span></div>
            <div class="p-row"><div><b>槽位 03</b><small>阶段 B10 接入</small></div><span class="p-tag">未启用</span></div>
          </div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="阶段 B10 接入">导出 JSON 存档</button><button class="p-btn" type="button" disabled title="阶段 B10 接入">导入存档</button><button class="p-btn p-btn-ghost" type="button" data-action="open-menu">返回主菜单</button></div>
          <p class="p-lock">阶段 B10 接入：3 槽轮换、校验、迁移与存储失败可见提示；现有文明游戏 hex-civilizations-* 键不会被触碰。</p>`;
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
      } else {
        foot[0].textContent = '阶段 B5 · 生成世界';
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
      kicker: 'NEW CAMPAIGN · WORLD SETUP (B5)',
      title: '新战役：设定你的大世界',
      body: `
        <p class="sheet-lead">世界规模、势力数量、大陆形态、资源、难度与种子由你在开局前决定。B5 保留确定性生成器并接入了时钟、政治/法案、科研/建造/资源、军工生产与征兵部署：同配置 + 同种子复现同一世界；生成后进入全屏预览并选择你要执掌的势力。</p>
        ${inSession ? '<p class="p-callout" style="margin:8px 0 0"><b>注意</b>开始新世界会替换当前 B5 对局且不保存（存档在 B10 接入）；点「返回」则保留当前对局。</p>' : ''}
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
            <div class="field-head"><h3>难度</h3><span>B5 记录配置 · 修正后续接入</span></div>
            <div class="opt-grid opt-three">
              ${presets.difficulties.map(d => optCard('difficulty', d.id, state.setup.difficulty, d.label, d.sub, d.note)).join('')}
            </div>
          </div>
        </div>
        <div class="summary-strip"><span>当前世界蓝图</span><strong data-summary>${esc(setupSummary())}</strong></div>
        <div class="gen-result" id="worldSummaryResult" hidden></div>
        <p class="fine-print">巨型世界固定为 3–5 块大小不一的大陆隔海相望，每块大陆至少 2 个势力且内部陆地连通；B5 跨陆不可通行，海军登陆与跨海投送在阶段 C4 接入。时钟、政治/法案、科研/建造、资源产出、军工生产与征兵部署已接入；战斗 B6/B7、AI/事件 B9 与存档 B10 接入。</p>`,
      foot: `<button class="p-btn p-btn-ghost" type="button" data-close-sheet>返回</button><button class="p-btn p-btn-red" type="button" data-action="world-generate">生成世界并预览</button>`
    };
  }
  function settingsSheet() {
    const row = (key, title, desc) => `<div class="pref-row"><div><b>${title}</b><small>${desc}</small></div><button class="switch" type="button" role="switch" aria-checked="${state.prefs[key]}" data-pref="${key}" aria-label="${title}"><span></span></button></div>`;
    return {
      kicker: 'DISPLAY PREFERENCES · B5',
      title: '显示与动态效果',
      body: `<p class="sheet-lead">以下开关会立即作用于当前界面，用于检查不同信息密度与动效条件下的可用性；B5 不写入偏好文件，偏好持久化在阶段 B10 接入。</p>
        <div class="pref-list">
          ${row('reduced', '减少动态效果', '停用兵牌脉冲、箭头流动、抽屉与面板过渡；画面保留静态态势')}
          ${row('compact', '紧凑界面', '收紧顶栏、抽屉与列表间距，接近较小的桌面窗口')}
          ${row('contrast', '高对比文字', '提高深色 HUD 与纸面附页的次级文字对比度')}
          <div class="pref-row is-unavailable"><div><b>程序化音效</b><small>按钮、警报与战斗结果提示音；阶段 D 才评估接入，本原型保持静音</small></div><span class="pref-badge">阶段 D 接入</span></div>
        </div>
        <p class="fine-print">快捷键：Space 暂停/继续，1–5 速度，M 切换地图模式，WASD/方向键平移，+/- 缩放，Home 复位镜头，Esc 关闭面板。</p>`,
      foot: `<button class="p-btn p-btn-ghost" type="button" data-action="reset-prefs">恢复默认</button><button class="p-btn p-btn-red" type="button" data-close-sheet>应用并返回</button>`
    };
  }
  function helpSheet() {
    return {
      kicker: 'FIELD MANUAL · STAGE B5',
      title: '操作与阶段 B5 说明',
      body: `<p class="sheet-lead">当前是 P3 / 阶段 B5：在阶段 A「铁幕夜哨」界面、B1 世界生成、B2 时钟/政治/法案、B3 科技/建造/资源与 B4 军工生产之上，接入师模板编辑与不可变版本、人力池、征兵/训练队列（装备按队列优先配发）、陆地连通部署、现役师自动补员与模板升级。地图与数值来自 B5 生成世界；16 省区样例夹具仅作阶段 A 对照。</p>
        <p class="p-callout"><b>重要边界</b>B5 已运行时钟、政治/法案、科研、建造、资源产出、军工生产与征兵部署；命令与战斗 B6/B7、补给网络 B8、AI/事件/胜负 B9、存档 B10 尚未接入，相关抽屉保持样例占位并写明未接入原因。带删除线的按钮均不可用。</p>
        <div class="p-section"><h3 class="p-section-title">当前可操作 <small>真实 B5 流程</small></h3>
          <div class="p-row"><div><b>开始新战役</b><small>四档规模（72/144/360/600 省区）、势力数量随规模夹紧、大陆形态、资源、难度与种子（1–24 字符）。同配置 + 同种子复现同一世界；生成后在预览中选择任一势力开始。</small></div></div>
          <div class="p-row"><div><b>时钟与固定日结</b><small>开局默认暂停；Space 暂停/继续，1–5 档（1/2/4/8/16 模拟小时/秒）。逢 24:00 日界固定顺序结算：科研推进 → 建造队列 → 资源产出 → 军工生产 → 征兵训练/补员 → 政治（PP/稳定/战支）。1 档与 5 档到同一小时的状态与事件流一致。</small></div></div>
          <div class="p-row"><div><b>政治与法案</b><small>政治面板查看 PP/稳定/战支与日率、执政联盟/意识形态修正、征兵/经济各 4 档法案；先预览再确认颁布，消耗 PP、进入冷却、旧效果即时移除，禁用原因可见。</small></div></div>
          <div class="p-row"><div><b>科研与科技树</b><small>科研面板显示研究槽（初始 2，工业科技「工业实验室 I/II」可扩至 4）、每日科研点与已完成科技。34 项科技分 5 类（步 7/炮 6/装 7/工 8/学说 6）：从「可立即研究」开始研究或取消（进度不返还）；前置未满足或槽位已满时禁用并注明原因；完成立即生效、只记录一次并提示。</small></div></div>
          <div class="p-row"><div><b>生产与建造</b><small>生产面板分「建造与设施 / 军工生产」两个页签。建造页：民用/军用工厂、每日建造点（每民用工厂 5 点 × 法案/意识形态/科技修正）、建造队列与地区/省区项目；队列按顺序自动投入（可上移/下移/暂停/继续）；取消需确认并返还已投入的 50%（转为返还建造点结余）。地区工程：民用工厂、军用工厂（占工厂槽）、基础设施（最高 5 级，每级本地区效率 +5%）；省区设施：铁路（需相邻首都/枢纽/铁路）、要塞（最高 3 级）、补给枢纽（首都/已有枢纽不可重复）。</small></div></div>
          <div class="p-row"><div><b>军工生产与装备库存</b><small>军工页：5 条固定产线（步兵装备 8/厂、支援装备 5/厂、火炮 5/厂、轻型装甲 5/厂、运输车 6/厂），用「+1 厂 / −1 厂 / 全部撤回」把军用工厂在产线间分配；每条产线显示效率与上限、资源配方与覆盖/缺口、预计日产出与装备库存。效率从 30% 起每日 +5%，上限 75% + 工厂产出修正（夹在 30–100%）；库存覆盖不足按比例缩减产出并压低有效上限，资源为 0 时停摆；撤回全部工厂后效率重置为 30%。每日消耗战略资源，产出进入国家共享装备库存（上限 99999）。</small></div></div>
          <div class="p-row"><div><b>征兵与部署</b><small>征兵面板：可用人力 = 控制省区 × 人口基准 × 征兵法案人力比例 ×（1 + 意识形态人力倍率）；开局师来自生成世界兵牌（满编）。师模板由 4 类战斗营（步兵/炮兵/轻型装甲/摩托化）与 3 类支援连（工兵/侦察/野战医院）组成，支持新建与「编辑为新版本」（旧版本保留、已部署师不追溯改变）；编辑器实时预览组织度/软攻/硬攻/防御/突破/装甲/穿深/速度/宽度/补给/人力/训练日/装备需求。选择模板、数量与陆地连通可达的己方省区后「开始训练」立即扣人力入队；队列每日按顺序从装备库存配发、进度 +1 日，完成后在目标省区部署（装备不足则缺编部署，综合满编率 = 50% 人力率 + 50% 装备率）；现役师每日自动用人力池与装备库存补员并恢复组织度（每日 +6，最高为模板组织度）；取消训练返还 50% 预留人力并退回已配发装备；模板新版本可对现役师「升级」，消耗差额装备/人力并把组织度降至 60%。</small></div></div>
          <div class="p-row"><div><b>战略资源</b><small>顶栏与军工页签显示钢铁/燃料/橡胶/稀有金属库存、日产、军工消耗与净变化：来自己方省区资源标记 × 资源丰度系数（匮乏 ×0.5 / 标准 ×1 / 丰沛 ×2），上限 2000，低于警戒线或军工出现缺口时显示短缺预警。</small></div></div>
          <div class="p-row"><div><b>沙盘地图 / 战区 / 计划栏</b><small>拖动/缩放/点选、三地图模式、集团军切换与警报定位、计划栏三态（仅 UI 原型状态）保持可用；地图与兵牌为基础层。</small></div></div>
          <div class="p-row"><div><b>进入样例战区</b><small>保留阶段 A 的 16 省区夹具演示（不运行 B2/B3/B4/B5 规则，仅界面与交互对照）。</small></div></div>
        </div>
        <div class="p-section"><h3 class="p-section-title">后续接入 <small>按路线图</small></h3>
          <div class="p-row"><div><b>B6–B10</b><small>B6–B7 命令/移动/战斗与占领、B8 补给与包围、B9 AI/事件/胜负、B10 存档与教程；C 阶段扩展聚焦、外交、空域、海军登陆等。</small></div></div>
        </div>
        <div class="p-section"><h3 class="p-section-title">快捷键 <small>输入框与预览中按提示</small></h3>
          <dl class="p-key-list">
            <dt><span class="p-kbd">Space</span></dt><dd>暂停 / 恢复时钟（样例战区仅切换界面状态）</dd>
            <dt><span class="p-kbd">1</span> … <span class="p-kbd">5</span></dt><dd>时间速度档（1/2/4/8/16 模拟小时/秒）</dd>
            <dt><span class="p-kbd">M</span></dt><dd>循环切换地形 / 控制 / 补给地图模式</dd>
            <dt><span class="p-kbd">WASD</span> / 方向键</dt><dd>平移地图视角</dd>
            <dt><span class="p-kbd">+</span> / <span class="p-kbd">−</span></dt><dd>以地图安全区中心缩放</dd>
            <dt><span class="p-kbd">Home</span></dt><dd>复位镜头至全图适配</dd>
            <dt><span class="p-kbd">Esc</span></dt><dd>关闭对话框 / 抽屉 / 确认框、取消选中省区；世界预览中返回世界设定</dd>
            <dt><span class="p-kbd">↑</span> / <span class="p-kbd">↓</span> / <span class="p-kbd">Enter</span></dt><dd>世界预览切换势力；面板按钮 Tab/Enter 操作（法案预览、科研、建造队列、军工产线、模板/征兵/升级）</dd>
            <dt><span class="p-kbd">右键省区</span></dt><dd>查看该省区在 B6/B7/B9 将接入的命令类别（B5 不执行移动/战斗命令）</dd>
          </dl>
        </div>
        <p class="fine-print">验收路径：开始新战役 → 生成并选势力 → 推进时钟 → 科研面板开始研究直至完成 → 生产面板加入项目、分配/撤回军用工厂并推进日结 → 征兵面板编辑模板保存新版本 → 选择模板/数量/连通省区开始训练并推进日结观察装备配发与部署 → 部署后继续推进观察补员/组织度恢复，或取消训练查看 50% 人力返还与装备退回 → 保存新版模板后对现役师升级并观察组织度惩罚。B5 完成后仍需 B6–B11 全部验收才会进入 Gate B。</p>`,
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
    return `已选：${selected.name}（${selected.ideology} · ${selected.rulerTitle || selected.ruler}）。首都 ${cap ? cap.name : selected.capital} · ${selected.provinceCount} 省区 · ${armyCount} 个初始集团军。开始后你执掌米白，其余 ${p.factions.length - 1} 个势力转为 AI；B5 将启用小时时钟、政治/法案、科研/建造、资源产出、军工生产与征兵部署，战斗/AI/存档从 B6/B9/B10 接入。`;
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
    $('wpStats').textContent = '同配置 + 同种子可复现同一世界 · 世界生成/预览不限时；开局后 B5 小时时钟、政治/法案、34 项科技、建造队列、4 种资源产出、5 条军工产线与师模板/征兵部署运行；战斗 B6/B7 与 AI B9 接入 · 跨海作战 C4 接入';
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
    byProvince = new Map(fixture.provinces.map(p => [p.id, p]));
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
    state.activeWorld = active;
    state.sim = sim;
    state.lawPreview = null;
    state.productionTab = 'construction';
    state.templateEdit = null;
    state.trainingTemplateId = null;
    state.trainingCount = 1;
    state.trainingTargetId = null;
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
    const msg = `已执掌${me.name}并开局：${active.meta.provinceCount} 省区 / ${active.factions.length} 势力${k > 1 ? ` / ${k} 块大陆` : ''} · B5 已启用时钟、政治/法案、科研/建造、资源、军工生产与征兵部署（按 Space 或 1–5 推进时间）`;
    toast(msg, 4400);
    announce(msg + '。');
    $('map').focus({ preventScroll: true });
  }

  /* ── 事件处理 ─────────────────────────────────────────────── */
  function handleAction(action, trigger) {
    if (action === 'enter-map') enterMap();
    else if (action === 'open-menu') openMenu();
    else if (action === 'continue-campaign') { /* B10 存档接入前保持隐藏 */ }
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
      toast(`${t.closest('.pref-row').querySelector('b').textContent}：${state.prefs[key] ? '已开启' : '已关闭'}（B5 仅当前会话生效）`, 2200);
      return;
    }
    const action = t.dataset.action;
    if (action === 'world-generate') {
      openPreviewFromSetup();
    } else if (action === 'reset-prefs') {
      state.prefs.reduced = mediaReduced; state.prefs.compact = false; state.prefs.contrast = false;
      applyPrefs({ announce: true }); refreshSheetPrefs();
      toast('显示偏好已恢复默认（B5 仅当前会话生效）', 2200);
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
      kicker: 'CONFIRM DEMOLITION · B5',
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
      if (act.dataset.action === 'show-supply') {
        closePanel({ silent: true });
        setMapMode('supply', { silent: true });
        if (isGen()) {
          const target = (fixture.supply.hubs || [])[0] || (fixture.factions[0] && fixture.factions[0].capital) || null;
          if (target) selectProvince(target, { silent: true });
          toast(`已切换至补给地图：显示${fixture.factions[0].short}的初始补给链路与枢纽（B5 示意；容量与断供在 B8 接入）。`, 3200);
        } else {
          selectProvince('p12', { silent: true });
          toast('已切换至补给地图：风蚀滩、鹰巢为样例缺供省区。阶段 B8 接入真实补给网络。', 3200);
        }
        $('map').focus({ preventScroll: true });
      } else if (act.dataset.action === 'open-menu') {
        closePanel({ silent: true }); openMenu();
      }
    });
    $('drawer').addEventListener('change', e => {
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
        toast('B5 预览：点击右侧势力卡片选择执掌势力后开始；右键命令将在 B6/B7 接入。', 2800);
        return;
      }
      const pid = map.pickAt(e.clientX, e.clientY);
      if (!pid) { toast('此处没有省区目标。', 2200); return; }
      const p = byProvince.get(pid);
      if (!state.selectedArmy) { toast('请先在右侧「战区编制」选择一个集团军。', 2400); return; }
      const fl = fixture.factions[p.controller].short;
      if (isGen()) {
        if (p.controller === 0) toast(`B5 生成世界：向「${p.name}」移动的命令与路线预览将在 B6 接入。`, 2600);
        else toast(`B5 生成世界：「${p.name}」属于${fl}；移动、进攻与战斗结算将在 B6/B7 接入（B5 尚未定义交战状态）。`, 2800);
      } else if (p.controller === 0) toast(`阶段 A 原型：向「${p.name}」移动的命令与路线预览将在 B6 接入。`, 2600);
      else if (p.controller === 1) toast(`阶段 A 原型：对「${p.name}」（${fl}）的进攻与战斗结算将在 B6/B7 接入。`, 2600);
      else toast(`「${p.name}」属于${fl}：外交与通行权将在 B9/C2 接入。`, 2600);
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

  IA.ui.shell = Object.freeze({ version: 'b5', state });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
