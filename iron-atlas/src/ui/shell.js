/* Iron Atlas · 阶段 B1 界面壳层（继承阶段 A P2/A）
 * 样例夹具 + B1 可配置世界生成：世界设定对话框 → 真实生成 → 全屏世界预览与势力选择 → 开局。
 * 经济/法案/科研/生产/战斗/AI/存档仍属 B2–B11；界面明确标注未接入并以原因禁用按钮。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas;
  if (!IA || !IA.ui) return;
  if (typeof document === 'undefined' || !IA.data || !IA.data.fixture || !IA.data.presets || !IA.render || !IA.render.createMap) {
    IA.ui.shell = Object.freeze({ version: 'b1' });
    return;
  }

  const SAMPLE_WORLD = IA.data.fixture;
  const presets = IA.data.presets;
  const worldgen = IA.sim && IA.sim.worldgen ? IA.sim.worldgen : null;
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
    previewRestore: null,
    worldOrigin: 'menu',
    worldTriggerEl: null
  };
  let map = null;
  let toastTimer = 0;
  let panelTrigger = null;
  let sheetTrigger = null;

  function isGen() { return !!(fixture && fixture.meta && fixture.meta.source === 'generated'); }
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
    if (mode === 'terrain') return '地形着色 · 粗线为省区边界 · B1 生成世界';
    if (mode === 'control') return `米白：${f0.short}（我方） · 其余色块：${Math.max(0, fixture.factions.length - 1)} 个 AI 势力`;
    return '青色线：首都出发的补给链路 · 菱形：枢纽（B8 接入容量与断供）';
  }

  /* ── 菜单 / 界面切换 ──────────────────────────────────────── */
  function visibleStartItems() {
    return [...$('startMenu').querySelectorAll('.start-item')].filter(b => !b.hidden);
  }
  function updateOutlinerMeta() {
    const smalls = document.querySelectorAll('#outliner .out-title small');
    const armies = fixture.armies || [];
    if (smalls[0]) smalls[0].textContent = `${armies.length} 支 · ${armies.reduce((sum, a) => sum + (a.divisions || 0), 0)} 个师`;
    const alerts = fixture.panels && fixture.panels.alerts ? fixture.panels.alerts : [];
    if (smalls[1]) smalls[1].textContent = `${alerts.length} 条`;
    const note = document.querySelector('#outliner .out-note');
    if (note) {
      if (isGen()) note.textContent = `B1 生成世界 · ${fixture.meta.provinceCount} 省区 · ${fixture.factions.length} 势力${fixture.meta.continentCount > 1 ? ' · ' + fixture.meta.continentCount + ' 大陆' : ''} · 规则从 B2 接入`;
      else note.textContent = '样例夹具 · 16 省区 · 操作见「?」';
    }
  }
  function syncHud() {
    const me = fixture.factions[0]; if (!me) return;
    const gen = isGen();
    $('hudNation').textContent = me.name;
    $('hudPP').textContent = String(me.pp);
    $('hudStability').textContent = `${me.support.stability}%`;
    $('hudWar').textContent = `${me.support.warSupport}%`;
    $('hudSteel').textContent = String(me.resources.steel);
    $('hudFuel').textContent = String(me.resources.fuel);
    $('hudRubber').textContent = String(me.resources.rubber);
    $('hudRare').textContent = String(me.resources.rare);
    const rubberRes = $('hudRubberRes');
    if (rubberRes) {
      if (gen) { rubberRes.classList.toggle('is-short', me.resources.rubber < 90); rubberRes.title = '橡胶库存初始值（B1 未接消耗；B4/B8 接入）'; }
      else { rubberRes.classList.add('is-short'); rubberRes.title = '橡胶库存：低于 12 日需求'; }
    }
    document.querySelectorAll('#topbar .tb-res .res small').forEach((el, i) => { el.textContent = gen ? '初始' : (SAMPLE_TICKS[i] || ''); });
    const eyebrow = document.querySelector('.tb-clock .eyebrow');
    if (eyebrow) eyebrow.textContent = gen ? '第 1 日 · B1 生成世界' : '第 47 日 · 原型时局';
    const clock = $('clockText'); if (clock) clock.textContent = '06:00';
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

  /* ── 时间速度演示 ─────────────────────────────────────────── */
  function setSpeed(n, opts) {
    if (![0, 1, 2, 3, 4, 5].includes(n)) return;
    state.speed = n;
    if (n > 0) state.lastSpeed = n;
    document.querySelectorAll('#speedControls button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.speed) === n)));
    const label = n === 0 ? '暂停' : `${n} 档`;
    announce(`原型时间速度：${label}。B1 不推进模拟时钟（B2 接入）。`);
    if (!opts || !opts.silent) toast(`时间速度：${label} · B1 不推进时钟（B2 接入）`, 2200);
  }
  function togglePause() {
    if (state.speed > 0) { state.lastSpeed = state.speed; setSpeed(0); }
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
    const tail = state.mode === 'preview' ? 'B1 预览 · 点击右侧势力卡片选择执掌势力' : isGen() ? '点击选中省区 · 右键查看 B1 开局提示' : '点击选中 · 右键查看原型反馈';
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
      ? `${cText}。B1 生成世界：兵牌为静态开局值，移动、战斗与命令结算从 B6/B7 接入。`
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
    if (!opts.silent) announce(`已选择${a.name}，${a.divisions} 个师，准备度 ${state.plans[id].readiness}%。`);
  }

  /* ── 右侧战区栏与作战计划栏 ───────────────────────────────── */
  function planLabel(s) { return s === 'executing' ? '执行中' : s === 'paused' ? '已暂停' : '准备中'; }
  function renderArmies() {
    const rootEl = $('armyList');
    rootEl.innerHTML = (fixture.armies || []).map((a, i) => {
      const p = state.plans[a.id] || (state.plans[a.id] = { status: a.status || 'preparing', readiness: a.readiness || 0 });
      return `<button type="button" class="army-card${a.id === state.selectedArmy ? ' is-selected' : ''}" data-army="${a.id}" aria-pressed="${a.id === state.selectedArmy}" title="选择 ${esc(a.name)}">
        <span class="army-code">A${i + 1}</span>
        <span class="army-txt"><b>${esc(a.name)}</b><small>${esc(a.desc)} · 准备度 ${p.readiness}%</small></span>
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
    $('cmdDesc').textContent = `${a.desc} · ${a.front} → ${a.target}`;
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
    const scope = isGen() ? 'B1 生成世界 · 原型计划：' : '原型演示：';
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

  /* ── 抽屉面板 ─────────────────────────────────────────────── */
  const panelDefs = {
    politics: {
      kicker: 'POLITICAL DIRECTORATE · B2',
      title: '政治与法案',
      render() {
        const f = fixture.factions[0];
        return `<p class="p-lead">${esc(f.ruler)}领导下的${esc(f.ideology)}体制。政治点数用于颁布法案与后续国策、顾问；稳定度与战争支持度影响动员能力。</p>
          <p class="p-callout"><b>阶段 B2</b>${isGen() ? '以下法案与 PP 日增为样例占位（非本局结算）；' : ''}法案切换、PP 消耗与四类意识形态修正将在核心循环阶段接入；本面板先展示信息结构。</p>
          <div class="p-grid-3">
            <div class="p-stat"><span>政治点数 PP</span><b>${f.pp}</b><small>${isGen() ? 'B1 初始值' : '+2.4 / 日（样例）'}</small></div>
            <div class="p-stat"><span>稳定度</span><b>${f.support.stability}%</b><small>战时内阁</small></div>
            <div class="p-stat"><span>战争支持度</span><b>${f.support.warSupport}%</b><small>边境冲突</small></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">执政基础 <small>${esc(f.ideology)}</small></h3>
            <div class="p-card"><h4>${esc(f.name)} · ${esc(f.ruler)}</h4><p>执政联盟：${f.parties.map(esc).join(' / ')}。意识形态修正方向：稳定度与政治点数。</p></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">法案 <small>2 类 · 样例</small></h3>
            <div class="p-row"><div><b>征兵法案 · 志愿兵役</b><small>提供基础人力；更高档位将提高可用人力比例并压低稳定度。</small></div><span class="p-tag is-ink">已实施</span></div>
            <div class="p-row"><div><b>经济法案 · 部分动员</b><small>提高民用与军用工厂产出，同时增加消费品占用。</small></div><span class="p-tag is-ink">已实施</span></div>
          </div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="阶段 B2 接入">调整法案</button><button class="p-btn" type="button" disabled title="阶段 B2 接入">查看修正明细</button></div>
          <p class="p-lock">阶段 B2 接入：法案前置、PP 成本、冷却与效果即时切换。</p>`;
      }
    },
    research: {
      kicker: 'RESEARCH BUREAU · B3',
      title: '科研与科技树',
      render() {
        const rows = fixture.panels.research.map(r => `<div class="p-card"><h4>${esc(r.name)} <span class="p-tag is-cyan">${esc(r.dept)}</span></h4><p>预计 ${esc(r.eta)}</p><div class="p-meter-row"><span>研究进度</span><div class="p-meter is-cyan"><i style="width:${r.progress}%"></i></div><b>${r.progress}%</b></div></div>`).join('');
        return `<p class="p-lead">研究槽按日推进科技，完成后解锁装备型号、建筑、编制或学说修正。当前显示 2 个进行中的样例项目。</p>
          <p class="p-callout"><b>阶段 B3</b>${isGen() ? 'B1 生成世界沿用样例账本，非本局结算；' : ''}34 项科技树、研究槽上限与解锁效果将在 B3 接入。</p>
          <div class="p-section"><h3 class="p-section-title">进行中 <small>2 / 2 研究槽</small></h3>${rows}</div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="阶段 B3 接入">选择新研究</button><button class="p-btn" type="button" disabled title="阶段 B3 接入">打开完整科技树</button></div>
          <p class="p-lock">阶段 B3 接入：前置校验、成本、研究槽排队与完成解锁。</p>`;
      }
    },
    production: {
      kicker: 'INDUSTRIAL MOBILIZATION · B3 / B4',
      title: '生产与军工',
      render() {
        const queue = fixture.panels.queue.map(q => `<div class="p-row"><div><b>${esc(q.name)} · ${esc(q.where)}</b><small>顺序建造 · 剩余 ${q.turns} 周期</small><div class="p-meter-row"><div class="p-meter"><i style="width:${q.progress}%"></i></div><b>${q.progress}%</b></div></div></div>`).join('');
        const lines = fixture.panels.lines.map(l => `<div class="p-row"><div><b>${esc(l.name)} ${l.state === 'short' ? '<span class="p-tag is-amber">缺料</span>' : '<span class="p-tag is-cyan">正常</span>'}</b><small>${l.factories} 座军用工厂 · 效率 ${l.eff}% · ${esc(l.output)} · ${esc(l.resource)}</small></div></div>`).join('');
        const lead = isGen()
          ? '民用工厂提供建造点，军用工厂分配到 5 类装备产线；以下为样例账本，尚未与 B1 生成世界资源绑定。'
          : '民用工厂提供建造点，军用工厂分配到 5 类装备产线；橡胶库存偏低正在影响装甲与运输车产线。';
        return `<p class="p-lead">${lead}</p>
          <p class="p-callout"><b>阶段 B3/B4</b>${isGen() ? 'B1 生成世界沿用样例账本，非本局结算；' : ''}建造队列、资源配方与产线效率在 B3/B4 接入；当前只呈现账本结构。</p>
          <div class="p-section"><h3 class="p-section-title">建造队列 <small>2 项 · 样例</small></h3>${queue}</div>
          <div class="p-section"><h3 class="p-section-title">军工产线 <small>已用 9 座军用工厂</small></h3>${lines}</div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="阶段 B3/B4 接入">调整产线</button><button class="p-btn" type="button" data-action="show-supply">打开补给地图</button></div>
          <p class="p-lock">阶段 B3/B4 接入：加入/取消队列、工厂分配、资源缺口与效率变化。</p>`;
      }
    },
    recruitment: {
      kicker: 'MANPOWER & TEMPLATES · B5',
      title: '征兵与部署',
      render() {
        const training = fixture.panels.training.map(t => `<div class="p-card"><h4>${esc(t.name)} <span class="p-tag">${esc(t.template)}</span></h4><p>预计 ${esc(t.eta)}</p><div class="p-meter-row"><span>训练进度</span><div class="p-meter is-amber"><i style="width:${t.progress}%"></i></div><b>${t.progress}%</b></div></div>`).join('');
        return `<p class="p-lead">师模板由 4 种战斗营与 3 种支援连组成，属性由模板版本、科技与法案共同计算；征兵消耗人力与装备库存。</p>
          <p class="p-callout"><b>阶段 B5</b>${isGen() ? 'B1 生成世界沿用样例模板与训练队列，非本局结算；' : ''}模板版本、属性派生、征召训练与补员部署将在 B5 接入。</p>
          <div class="p-grid-3">
            <div class="p-stat"><span>可用人力</span><b>42,800</b><small>样例</small></div>
            <div class="p-stat"><span>训练队列</span><b>2</b><small>个师</small></div>
            <div class="p-stat"><span>现役师</span><b>5</b><small>2 个集团军</small></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">当前模板 <small>不可变版本 v1</small></h3>
            <div class="p-card"><h4>步兵师 · 4 营 + 2 支援连</h4><p>组织度 62 · 软攻 24 · 防御 31 · 突破 12 · 宽度 12。技能与装备需求以 B5 数据表为准。</p></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">训练队列 <small>样例</small></h3>${training}</div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="阶段 B5 接入">征召新师</button><button class="p-btn" type="button" disabled title="阶段 B5 接入">编辑模板</button></div>
          <p class="p-lock">阶段 B5 接入：模板编辑与版本、装备填充、训练完成部署到陆地连通省区。</p>`;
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
          ? 'B1 生成世界建立了以首都为根、连接所属省区的初始补给树；青色链路仅示意控制范围，尚不计算容量与逐跳衰减。'
          : '补给由首都与补给枢纽经铁路和受控省区传导，逐跳衰减；断供会降低组织度恢复、补员与战斗输出。';
        const shortageBlock = shortage || `<p class="p-lead" style="margin:0">${gen ? 'B1 尚未模拟补给消耗与断供：当前没有缺供省区（B8 接入容量、距离衰减与断路）。' : '当前没有缺供省区。'}</p>`;
        return `<p class="p-lead">${lead}</p>
          <p class="p-callout"><b>阶段 B8</b>补给图、断路与包围损耗将在 B8 接入。${gen ? '当前补给链路为 B1 初始树占位。' : '此处可实际操作：打开补给地图模式并定位缺供省区。'}</p>
          <div class="p-grid-3">
            <div class="p-stat"><span>补给枢纽</span><b>${fixture.supply.hubs.length}</b><small>${gen ? 'B1 初始' : '样例'}</small></div>
            <div class="p-stat"><span>铁路线路</span><b>${fixture.supply.routes.length}</b><small>条</small></div>
            <div class="p-stat"><span>缺供省区</span><b>${fixture.supply.shortage.length}</b><small>${gen ? 'B8 接入' : '红色斜线'}</small></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">缺供省区 <small>${gen ? 'B1 未模拟断供' : '样例'}</small></h3>${shortageBlock}</div>
          <div class="p-section"><h3 class="p-section-title">补给枢纽 <small>菱形标记</small></h3><p class="p-lead" style="margin:0">${hubs || '<span class="p-tag">无</span>'}</p></div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" data-action="show-supply">打开补给地图</button><button class="p-btn" type="button" disabled title="阶段 B8 接入">新建补给枢纽</button></div>
          <p class="p-lock">阶段 B8 接入：补给容量、距离衰减、断路与断供惩罚；${gen ? 'B1 生成世界仅含初始补给树示意。' : '真实补给网络尚不存在。'}</p>`;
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
          ? `当前为 B1 生成世界：${esc(me.name)} 与其余 ${others.length} 个势力并立。战争状态、关系、阵营、通行权与贸易尚未模拟（B9/C2 接入），以下为静态名册。`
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
        return `<p class="p-lead">阶段 B10 将提供 3 个轮换自动档与 JSON 手动导出/导入；存档保存世界规模/势力/种子与已生成世界，读档不重新生成。</p>
          <p class="p-callout"><b>阶段 B10</b>当前 B1 进度不会写入浏览器存储；刷新页面即回到开场主菜单，不保存对局。</p>
          <div class="p-section"><h3 class="p-section-title">自动档槽位 <small>示意</small></h3>
            <div class="p-row"><div><b>槽位 01 · 当前${gen ? '对局' : '样例'}</b><small>${gen ? `第 1 日 · ${esc(me.name)} · B1 生成世界（未保存）` : '第 47 日 · 阿斯特兰王国 · 阶段 A 原型（未保存）'}</small></div><span class="p-tag is-amber">不写入</span></div>
            <div class="p-row"><div><b>槽位 02</b><small>阶段 B10 接入</small></div><span class="p-tag">未启用</span></div>
            <div class="p-row"><div><b>槽位 03</b><small>阶段 B10 接入</small></div><span class="p-tag">未启用</span></div>
          </div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="阶段 B10 接入">导出 JSON 存档</button><button class="p-btn" type="button" disabled title="阶段 B10 接入">导入存档</button><button class="p-btn p-btn-ghost" type="button" data-action="open-menu">返回主菜单</button></div>
          <p class="p-lock">阶段 B10 接入：3 槽轮换、校验、迁移与存储失败可见提示；现有文明游戏 hex-civilizations-* 键不会被触碰。</p>`;
      }
    }
  };

  function openPanel(key, opts) {
    opts = opts || {};
    const def = panelDefs[key]; if (!def) return;
    panelTrigger = opts.trigger || (opts.silent ? null : document.activeElement);
    state.panel = key;
    $('drawerKicker').textContent = def.kicker;
    $('drawerTitle').textContent = def.title;
    $('drawerBody').innerHTML = def.render();
    const foot = document.querySelectorAll('#drawer .drawer-foot span');
    if (foot.length >= 2) {
      foot[0].textContent = isGen() ? '阶段 B1 · 生成世界' : '阶段 A · 原型壳层';
      foot[1].textContent = isGen() ? '样例面板占位 · 规则从 B2 接入' : '样例数据，非正式对局';
    }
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
      kicker: 'NEW CAMPAIGN · WORLD SETUP (B1)',
      title: '新战役：设定你的大世界',
      body: `
        <p class="sheet-lead">世界规模、势力数量、大陆形态、资源、难度与种子由你在开局前决定。B1 已接入确定性生成器：同配置 + 同种子复现同一世界；生成后进入全屏预览并选择你要执掌的势力。</p>
        ${inSession ? '<p class="p-callout" style="margin:8px 0 0"><b>注意</b>开始新世界会替换当前 B1 对局且不保存（存档在 B10 接入）；点「返回」则保留当前对局。</p>' : ''}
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
            <div class="field-head"><h3>难度</h3><span>B1 记录配置 · 修正后续接入</span></div>
            <div class="opt-grid opt-three">
              ${presets.difficulties.map(d => optCard('difficulty', d.id, state.setup.difficulty, d.label, d.sub, d.note)).join('')}
            </div>
          </div>
        </div>
        <div class="summary-strip"><span>当前世界蓝图</span><strong data-summary>${esc(setupSummary())}</strong></div>
        <div class="gen-result" id="worldSummaryResult" hidden></div>
        <p class="fine-print">巨型世界固定为 3–5 块大小不一的大陆隔海相望，每块大陆至少 2 个势力且内部陆地连通；B1 跨陆不可通行，海军登陆与跨海投送在阶段 C4 接入。经济、法案、科研、生产、战斗、AI 与存档从 B2 起接入。</p>`,
      foot: `<button class="p-btn p-btn-ghost" type="button" data-close-sheet>返回</button><button class="p-btn p-btn-red" type="button" data-action="world-generate">生成世界并预览</button>`
    };
  }
  function settingsSheet() {
    const row = (key, title, desc) => `<div class="pref-row"><div><b>${title}</b><small>${desc}</small></div><button class="switch" type="button" role="switch" aria-checked="${state.prefs[key]}" data-pref="${key}" aria-label="${title}"><span></span></button></div>`;
    return {
      kicker: 'DISPLAY PREFERENCES · B1',
      title: '显示与动态效果',
      body: `<p class="sheet-lead">以下开关会立即作用于当前界面，用于检查不同信息密度与动效条件下的可用性；B1 不写入偏好文件，偏好持久化在阶段 B10 接入。</p>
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
      kicker: 'FIELD MANUAL · STAGE B1',
      title: '操作与阶段 B1 说明',
      body: `<p class="sheet-lead">当前是 P3 / 阶段 B1：在阶段 A「铁幕夜哨」（D 铁幕公报主题配色 × B 午夜作战室发光兵牌）界面壳层上接入真实可配置世界生成、世界预览与势力选择。地图与数值来自 B1 生成世界或 16 省区原创样例夹具。</p>
        <p class="p-callout"><b>重要边界</b>B1 只生成开局世界与初始态：不运行时钟推进、经济、法案、科研、生产、征兵、战斗、AI、外交或存档；带删除线的按钮均写明未接入原因，生成世界后的抽屉面板为样例占位。</p>
        <div class="p-section"><h3 class="p-section-title">当前可操作 <small>真实 B1 流程</small></h3>
          <div class="p-row"><div><b>开始新战役</b><small>四档规模（小型约 72 / 标准约 144 / 大型约 360 原巨型规模 / 巨型约 600 多大陆）、势力数量（随规模收紧 4–6 / 6–10 / 10–16 / 16–24）、大陆形态、资源、难度与种子（1–24 字符，可留空随机）。同配置 + 同种子复现同一世界。</small></div></div>
          <div class="p-row"><div><b>世界预览与选势力</b><small>生成后进入全屏预览：可拖动、缩放、悬停/选中省区；右侧列出全部势力（旗帜色块、意识形态、首都、省区数）。点击卡片或 ↑↓/Home/End 切换、Enter 选择；「返回修改」保留当前参数，「换种子重生成」刷新世界，「开始」以所选势力进入米白我方、其余 AI 的开局。</small></div></div>
          <div class="p-row"><div><b>进入样例战区</b><small>保留阶段 A 的 16 省区夹具演示，用于对照与验收界面壳层（不含正式规则）。</small></div></div>
          <div class="p-row"><div><b>沙盘地图</b><small>拖动平移、滚轮缩放、点击省区/兵牌选中；选中的己方兵牌联动集团军；地形 / 控制 / 补给三种模式，B1 生成世界的控制模式以米白标出我方、其余色块为其势力，补给模式绘出首都初始补给树。</small></div></div>
          <div class="p-row"><div><b>战区编制与作战计划栏</b><small>切换集团军、切换准备/执行/暂停的原型状态（仅界面态）；现场警报可定位省区与模式。</small></div></div>
          <div class="p-row"><div><b>抽屉面板与显示设置</b><small>政治/科研/生产/征兵/后勤/外交/存档展示信息结构与禁用原因；后勤面板可打开补给地图；显示设置即时生效。</small></div></div>
        </div>
        <div class="p-section"><h3 class="p-section-title">后续接入 <small>按路线图</small></h3>
          <div class="p-row"><div><b>B2–B5</b><small>时钟经济、法案/科研、建造生产、征兵编制；B6–B10 命令战斗、AI、补给、外交、存档；C 阶段扩展跨海投送、海军、空域等。</small></div></div>
        </div>
        <div class="p-section"><h3 class="p-section-title">快捷键 <small>输入框与预览中按提示</small></h3>
          <dl class="p-key-list">
            <dt><span class="p-kbd">Space</span></dt><dd>暂停 / 恢复（仅原型状态，不推进时钟）</dd>
            <dt><span class="p-kbd">1</span> … <span class="p-kbd">5</span></dt><dd>设置时间速度档</dd>
            <dt><span class="p-kbd">M</span></dt><dd>循环切换地形 / 控制 / 补给地图模式</dd>
            <dt><span class="p-kbd">WASD</span> / 方向键</dt><dd>平移地图视角</dd>
            <dt><span class="p-kbd">+</span> / <span class="p-kbd">−</span></dt><dd>以地图安全区中心缩放</dd>
            <dt><span class="p-kbd">Home</span></dt><dd>复位镜头至全图适配</dd>
            <dt><span class="p-kbd">Esc</span></dt><dd>关闭对话框 / 抽屉、取消选中省区；世界预览中返回世界设定</dd>
            <dt><span class="p-kbd">↑</span> / <span class="p-kbd">↓</span> / <span class="p-kbd">Enter</span></dt><dd>世界预览中切换并选择执掌势力</dd>
            <dt><span class="p-kbd">右键省区</span></dt><dd>查看该省区在 B6/B7/B9 将接入的命令类别（B1 不执行真实命令）</dd>
          </dl>
        </div>
        <p class="fine-print">验收路径：主菜单 → 开始新战役 → 设定并生成世界 → 预览并选择势力 → 开始；阶段 B1 完成后仍需 B2–B11 全部验收才会进入 Gate B。</p>`,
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
    return `已选：${selected.name}（${selected.ideology} · ${selected.rulerTitle || selected.ruler}）。首都 ${cap ? cap.name : selected.capital} · ${selected.provinceCount} 省区 · ${armyCount} 个初始集团军。开始后你执掌米白，其余 ${p.factions.length - 1} 个势力转为 AI；经济、科研、生产、战斗与 AI 规则从 B2 接入。`;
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
    $('wpStats').textContent = '同配置 + 同种子可复现同一世界 · B1 仅生成地形 / 省区 / 势力 / 初始兵牌与补给树；经济、科研、生产、战斗与 AI 从 B2 起接入 · 跨海作战 C4 接入';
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
      mapMode: state.mapMode
    };
    state.worldOrigin = fromMode;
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
    const trig = state.worldTriggerEl && document.contains(state.worldTriggerEl) ? state.worldTriggerEl : null;
    openSheet('world', { trigger: trig, silent: true });
    announce('已返回世界设定，可调整参数后重新生成。');
  }
  function startFromPreview() {
    const p = state.previewWorld, id = state.previewSelectedId;
    if (!p) return;
    if (!id) { $('wpHint').textContent = '请先选择一个势力，再开始对局。'; announce('请先选择一个势力。'); return; }
    if (!worldgen) { $('wpHint').textContent = '世界生成器未加载，无法开始。'; return; }
    let active;
    try { active = worldgen.composeActiveWorld(p, id, SAMPLE_WORLD.panels); }
    catch (err) {
      const msg = '开局失败：' + (err && err.message ? err.message : '未知错误');
      $('wpHint').textContent = msg; announce(msg); return;
    }
    state.activeWorld = active;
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
    const msg = `已执掌${me.name}并开局：${active.meta.provinceCount} 省区 / ${active.factions.length} 势力${k > 1 ? ` / ${k} 块大陆` : ''} · B1 生成世界（规则与存档从 B2 接入）`;
    toast(msg, 3800);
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
      toast(`${t.closest('.pref-row').querySelector('b').textContent}：${state.prefs[key] ? '已开启' : '已关闭'}（B1 仅当前会话生效）`, 2200);
      return;
    }
    const action = t.dataset.action;
    if (action === 'world-generate') {
      openPreviewFromSetup();
    } else if (action === 'reset-prefs') {
      state.prefs.reduced = mediaReduced; state.prefs.compact = false; state.prefs.contrast = false;
      applyPrefs({ announce: true }); refreshSheetPrefs();
      toast('显示偏好已恢复默认（B1 仅当前会话生效）', 2200);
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
      if (act.dataset.action === 'show-supply') {
        closePanel({ silent: true });
        setMapMode('supply', { silent: true });
        if (isGen()) {
          const target = (fixture.supply.hubs || [])[0] || (fixture.factions[0] && fixture.factions[0].capital) || null;
          if (target) selectProvince(target, { silent: true });
          toast(`已切换至补给地图：显示${fixture.factions[0].short}的初始补给链路与枢纽（B1 示意；容量与断供在 B8 接入）。`, 3200);
        } else {
          selectProvince('p12', { silent: true });
          toast('已切换至补给地图：风蚀滩、鹰巢为样例缺供省区。阶段 B8 接入真实补给网络。', 3200);
        }
        $('map').focus({ preventScroll: true });
      } else if (act.dataset.action === 'open-menu') {
        closePanel({ silent: true }); openMenu();
      }
    });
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
        toast('B1 预览：点击右侧势力卡片选择执掌势力后开始；右键命令将在 B6/B7 接入。', 2800);
        return;
      }
      const pid = map.pickAt(e.clientX, e.clientY);
      if (!pid) { toast('此处没有省区目标。', 2200); return; }
      const p = byProvince.get(pid);
      if (!state.selectedArmy) { toast('请先在右侧「战区编制」选择一个集团军。', 2400); return; }
      const fl = fixture.factions[p.controller].short;
      if (isGen()) {
        if (p.controller === 0) toast(`B1 生成世界：向「${p.name}」移动的命令与路线预览将在 B6 接入。`, 2600);
        else toast(`B1 生成世界：「${p.name}」属于${fl}；移动、进攻与战斗结算将在 B6/B7 接入（B1 尚未定义交战状态）。`, 2800);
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

  IA.ui.shell = Object.freeze({ version: 'b1', state });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
