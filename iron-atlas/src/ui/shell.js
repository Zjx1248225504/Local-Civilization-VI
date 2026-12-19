/* Iron Atlas · 阶段 A 界面壳层（P2/A）
 * 样例夹具上的 HUD、主菜单、抽屉、世界设定/设置/帮助对话框、地图选择与作战计划栏交互。
 * 不运行真实规则/世界生成/存档；明确以「阶段 A 原型」标注并提示后续任务归属。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas;
  if (!IA || !IA.ui) return;
  if (typeof document === 'undefined' || !IA.data || !IA.data.fixture || !IA.data.presets || !IA.render || !IA.render.createMap) {
    IA.ui.shell = Object.freeze({ version: 'stage-a' });
    return;
  }

  const fixture = IA.data.fixture;
  const presets = IA.data.presets;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const byProvince = new Map(fixture.provinces.map(p => [p.id, p]));
  const TERRAIN = { plains: '平原', forest: '森林', hills: '丘陵', mountain: '山地' };
  const RESOURCE = { steel: '钢铁', fuel: '燃料', rubber: '橡胶', rare: '稀有金属', none: '—' };
  const KIND = { inf: '步兵', armor: '装甲', arty: '炮兵' };
  const MODE_NOTE = {
    terrain: '地形着色 · 粗线为势力边界',
    control: '米白：阿斯特兰 / 朱红：瑟兰 / 炭灰：奥兰',
    supply: '青色线：补给链路 · 菱形：枢纽 · 斜线：缺供'
  };
  const modeOrder = ['terrain', 'control', 'supply'];
  const mediaReduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false;

  const state = {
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
    plans: Object.fromEntries(fixture.armies.map(a => [a.id, { status: a.status || 'preparing', readiness: a.readiness }])),
    prefs: { reduced: mediaReduced, compact: false, contrast: false },
    setup: {
      size: 'standard',
      factions: 8,
      land: 'continent',
      resource: 'standard',
      difficulty: 'balanced',
      seed: presets.seed.default
    }
  };
  let map = null;
  let toastTimer = 0;
  let panelTrigger = null;
  let sheetTrigger = null;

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

  /* ── 菜单 / 界面切换 ──────────────────────────────────────── */
  function enterMap(opts) {
    opts = opts || {};
    state.menuOpen = false;
    $('startMenu').hidden = true;
    document.body.classList.remove('is-menu-open');
    const app = $('app');
    app.inert = false; app.removeAttribute('inert');
    $('map').tabIndex = 0;
    if (!opts.silent) {
      $('map').focus({ preventScroll: true });
      announce('已进入阶段 A 战区原型。样例夹具，非正式对局。');
    }
  }
  function openMenu(opts) {
    opts = opts || {};
    if (state.dialog) closeDialog();
    if (state.panel) closePanel({ silent: true });
    state.menuOpen = true;
    $('startMenu').hidden = false;
    document.body.classList.add('is-menu-open');
    const app = $('app');
    app.inert = true; app.setAttribute('inert', '');
    $('map').tabIndex = -1;
    clearHover();
    if (map) map.setState({ selected: null, selectedArmy: null, selectedCounter: null });
    if (!opts.silent) {
      const first = $('startMenu').querySelector('.start-item');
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
    announce(`原型时间速度：${label}。阶段 A 不推进模拟时钟。`);
    if (!opts || !opts.silent) toast(`时间速度：${label} · 阶段 A 原型不推进时钟（B2 接入）`, 2200);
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
    const legend = $('modeLegend'); if (legend) legend.textContent = MODE_NOTE[mode];
    announce(`地图模式：${{ terrain: '地形', control: '控制', supply: '补给' }[mode]}。${MODE_NOTE[mode]}`);
  }
  function cycleMapMode() { setMapMode(modeOrder[(modeOrder.indexOf(state.mapMode) + 1) % modeOrder.length]); }

  /* ── 省区选择与悬停 ───────────────────────────────────────── */
  function counterAt(pid) { return fixture.counters.find(c => c.province === pid) || null; }
  function clearHover() {
    state.hoverProvince = null;
    if (map) map.setState({ hover: null });
    const tip = $('tooltip'); if (tip) tip.hidden = true;
  }
  function updateTooltip(pid, x, y) {
    const tip = $('tooltip');
    if (!pid) { tip.hidden = true; return; }
    const p = byProvince.get(pid), f = fixture.factions[p.controller], c = counterAt(pid);
    tip.innerHTML = `<b>${esc(p.name)}</b><span>${esc(TERRAIN[p.terrain])} · ${esc(f.short)}控制 · 胜利点 ${p.vp}</span>` +
      (c ? `<small>${esc(f.short)} ${KIND[c.kind]} × ${c.count}</small>` : '') +
      '<small>点击选中 · 右键查看原型反馈</small>';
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
    $('pcNote').textContent = `${cText}。阶段 A 样例夹具，战斗与命令结算尚未接入。`;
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
    renderArmies();
    if (map) map.setState({ selected: a.hq, selectedArmy: id, selectedCounter: state.selectedCounter });
    updateProvinceCard(); updateCommandBar();
    if (!opts.silent) announce(`已选择${a.name}，${a.divisions} 个师，准备度 ${state.plans[id].readiness}%。`);
  }

  /* ── 右侧战区栏与作战计划栏 ───────────────────────────────── */
  function planLabel(s) { return s === 'executing' ? '执行中' : s === 'paused' ? '已暂停' : '准备中'; }
  function renderArmies() {
    const rootEl = $('armyList');
    rootEl.innerHTML = fixture.armies.map((a, i) => {
      const p = state.plans[a.id];
      return `<button type="button" class="army-card${a.id === state.selectedArmy ? ' is-selected' : ''}" data-army="${a.id}" aria-pressed="${a.id === state.selectedArmy}" title="选择 ${esc(a.name)}">
        <span class="army-code">A${i + 1}</span>
        <span class="army-txt"><b>${esc(a.name)}</b><small>${esc(a.desc)} · 准备度 ${p.readiness}%</small></span>
        <span class="army-state">${planLabel(p.status)}</span>
      </button>`;
    }).join('');
  }
  function renderAlerts() {
    $('alertList').innerHTML = fixture.panels.alerts.map((a, i) =>
      `<button type="button" class="alert-item" data-alert="${i}" data-level="${a.level}" title="定位到相关省区"><span class="alert-mark" aria-hidden="true">!</span><span>${esc(a.text)}</span></button>`
    ).join('');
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
    const a = fixture.armies.find(x => x.id === id), p = state.plans[id];
    if (kind === 'primary') {
      if (p.status === 'preparing') {
        p.status = 'executing';
        toast('原型演示：进攻计划进入执行态。真实进攻线推进与战斗结算在 B6/B7 接入。', 3000);
      } else if (p.status === 'executing') {
        p.status = 'paused';
        toast('原型演示：计划已暂停。阶段 B6 将接入被攻击/手动打断对准备度的影响。', 3000);
      } else {
        p.status = 'executing';
        toast('原型演示：恢复执行。', 2200);
      }
    } else {
      p.status = 'preparing';
      toast('原型演示：计划已取消，回到准备态。真实准备度累积在 B6 接入。', 3000);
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
          <p class="p-callout"><b>阶段 B2</b>法案切换、PP 消耗与四类意识形态修正将在核心循环阶段接入；本面板先展示信息结构。</p>
          <div class="p-grid-3">
            <div class="p-stat"><span>政治点数 PP</span><b>${f.pp}</b><small>+2.4 / 日（样例）</small></div>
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
          <p class="p-callout"><b>阶段 B3</b>34 项科技树、研究槽上限与解锁效果将在 B3 接入。</p>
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
        return `<p class="p-lead">民用工厂提供建造点，军用工厂分配到 5 类装备产线；橡胶库存偏低正在影响装甲与运输车产线。</p>
          <p class="p-callout"><b>阶段 B3/B4</b>建造队列、资源配方与产线效率在 B3/B4 接入；当前只呈现账本结构。</p>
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
          <p class="p-callout"><b>阶段 B5</b>模板版本、属性派生、征召训练与补员部署将在 B5 接入。</p>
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
        const shortage = fixture.supply.shortage.map(id => { const p = byProvince.get(id); return `<div class="p-row"><div><b>${esc(p.name)} <span class="p-tag is-amber">缺供</span></b><small>${esc(fixture.factions[p.controller].name)}控制 · 补给线中断或容量不足</small></div><span class="p-val is-amber">短缺</span></div>`; }).join('');
        const hubs = fixture.supply.hubs.map(id => { const p = byProvince.get(id); return `<span class="p-tag is-cyan">${esc(p.name)}</span>`; }).join(' ');
        return `<p class="p-lead">补给由首都与补给枢纽经铁路和受控省区传导，逐跳衰减；断供会降低组织度恢复、补员与战斗输出。</p>
          <p class="p-callout"><b>阶段 B8</b>补给图、断路与包围损耗将在 B8 接入。此处可实际操作：打开补给地图模式并定位缺供省区。</p>
          <div class="p-grid-3">
            <div class="p-stat"><span>补给枢纽</span><b>${fixture.supply.hubs.length}</b><small>样例</small></div>
            <div class="p-stat"><span>铁路线路</span><b>${fixture.supply.routes.length}</b><small>条</small></div>
            <div class="p-stat"><span>缺供省区</span><b>${fixture.supply.shortage.length}</b><small>红色斜线</small></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">缺供省区 <small>样例</small></h3>${shortage}</div>
          <div class="p-section"><h3 class="p-section-title">补给枢纽 <small>菱形标记</small></h3><p class="p-lead" style="margin:0">${hubs}</p></div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" data-action="show-supply">打开补给地图</button><button class="p-btn" type="button" disabled title="阶段 B8 接入">新建补给枢纽</button></div>
          <p class="p-lock">阶段 B8 接入：补给容量、距离衰减、断路与断供惩罚；真实补给网络尚不存在。</p>`;
      }
    },
    diplomacy: {
      kicker: 'DIPLOMATIC SERVICE · B9 / C2',
      title: '外交与战局',
      render() {
        const enemy = fixture.factions[1], neutral = fixture.factions[2], me = fixture.factions[0];
        return `<p class="p-lead">当前样例战局中，阿斯特兰王国与瑟兰共同体处于交战状态；奥兰公国武装中立。阶段 C2 将扩展关系、阵营、通行权与贸易。</p>
          <p class="p-callout"><b>阶段 B9/C2</b>宣战、参战链、通行权与和会将在后续阶段接入；当前为只读样例。</p>
          <div class="p-grid-2">
            <div class="p-stat"><span>世界紧张度</span><b>61%</b><small>样例</small></div>
            <div class="p-stat"><span>交战国</span><b>2 / 3</b><small>阿斯特兰 · 瑟兰</small></div>
          </div>
          <div class="p-section"><h3 class="p-section-title">势力关系 <small>样例</small></h3>
            <div class="p-row"><div><b>${esc(me.name)} <span class="p-tag is-cyan">本国</span></b><small>${esc(me.ruler)} · ${esc(me.ideology)}</small></div><span class="p-val">执掌中</span></div>
            <div class="p-row"><div><b>${esc(enemy.name)} <span class="p-tag is-red">交战</span></b><small>${esc(enemy.ruler)} · ${esc(enemy.ideology)}</small></div><span class="p-val is-red">−100</span></div>
            <div class="p-row"><div><b>${esc(neutral.name)} <span class="p-tag">中立</span></b><small>${esc(neutral.ruler)} · ${esc(neutral.ideology)}</small></div><span class="p-val">+10</span></div>
          </div>
          <div class="p-actions"><button class="p-btn p-btn-red" type="button" disabled title="阶段 B9/C2 接入">提出最后通牒</button><button class="p-btn" type="button" disabled title="阶段 C2 接入">贸易与通行权</button></div>
          <p class="p-lock">阶段 B9/C2 接入：宣战与自动参战、外交关系动作、停战与和会。</p>`;
      }
    },
    save: {
      kicker: 'ARCHIVE & SESSION · B10',
      title: '存档与原局',
      render() {
        return `<p class="p-lead">阶段 B10 将提供 3 个轮换自动档与 JSON 手动导出/导入；存档保存世界规模/势力/种子与已生成世界，读档不重新生成。</p>
          <p class="p-callout"><b>阶段 A</b>当前进度不会写入浏览器存储；刷新页面即回到开场主菜单。</p>
          <div class="p-section"><h3 class="p-section-title">自动档槽位 <small>示意</small></h3>
            <div class="p-row"><div><b>槽位 01 · 当前样例</b><small>第 47 日 · 阿斯特兰王国 · 阶段 A 原型（未保存）</small></div><span class="p-tag is-amber">不写入</span></div>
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
    return {
      kicker: 'NEW CAMPAIGN · WORLD SETUP (SHELL)',
      title: '新战役：设定你的地区大世界',
      body: `
        <p class="sheet-lead">世界规模、势力数量、大陆形态、资源、难度与种子由你在开局前决定。阶段 A 固化设定界面与控件反馈；真实世界生成、预览与选择势力在阶段 B1 接入。</p>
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
            <label class="field-head" for="setupSeed"><h3>世界种子</h3><span>1–${presets.seed.maxLength} 字符；留空随机</span></label>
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
            <div class="field-head"><h3>资源丰度</h3><span>影响省区产出</span></div>
            <div class="opt-grid opt-three">
              ${presets.resources.map(r => optCard('resource', r.id, state.setup.resource, r.label, r.sub, r.note)).join('')}
            </div>
          </div>
          <div class="field-group">
            <div class="field-head"><h3>难度</h3><span>只影响 AI 参数与显式修正</span></div>
            <div class="opt-grid opt-three">
              ${presets.difficulties.map(d => optCard('difficulty', d.id, state.setup.difficulty, d.label, d.sub, d.note)).join('')}
            </div>
          </div>
        </div>
        <div class="summary-strip"><span>当前世界蓝图</span><strong data-summary>${esc(setupSummary())}</strong></div>
        <div class="gen-result" id="worldSummaryResult" hidden>
          <b>世界蓝图已汇总（原型示意）</b>
          <p>种子 <strong data-result-seed></strong> · <span data-result-summary></span></p>
          <small>阶段 B1 将按此生成真实省区、地形、资源与势力，并在预览后选择任一势力开局。阶段 A 不生成世界、不写存档。</small>
        </div>
        <p class="fine-print">选中「巨型世界」时固定为 3–5 块大小不一的大陆隔海相望；下方大陆形态影响各大陆海岸与通道形态。跨海作战与投送在阶段 C4 接入。</p>`,
      foot: `<button class="p-btn p-btn-ghost" type="button" data-close-sheet>返回</button><button class="p-btn p-btn-red" type="button" data-action="world-summary">汇总世界蓝图 · 原型示意</button>`
    };
  }
  function settingsSheet() {
    const row = (key, title, desc) => `<div class="pref-row"><div><b>${title}</b><small>${desc}</small></div><button class="switch" type="button" role="switch" aria-checked="${state.prefs[key]}" data-pref="${key}" aria-label="${title}"><span></span></button></div>`;
    return {
      kicker: 'DISPLAY PREFERENCES · PROTOTYPE',
      title: '显示与动态效果',
      body: `<p class="sheet-lead">以下开关会立即作用于当前界面，用于检查不同信息密度与动效条件下的可用性；阶段 A 不写入偏好文件，偏好持久化在阶段 B10 接入。</p>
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
      kicker: 'FIELD MANUAL · STAGE A PROTOTYPE',
      title: '操作与原型说明',
      body: `<p class="sheet-lead">当前是 P2/A 阶段 A 正式界面原型：采用 Gate S 选定的「铁幕夜哨」——D 铁幕公报主题配色 + B 午夜作战室发光兵牌。地图与数值来自 16 省区的原创样例夹具。</p>
        <p class="p-callout"><b>重要边界</b>本原型不运行世界生成、时钟推进、科研/法案结算、战斗、AI 或存档；带删除线的按钮均写明未接入原因。</p>
        <div class="p-section"><h3 class="p-section-title">当前可操作 <small>真实原型反馈</small></h3>
          <div class="p-row"><div><b>沙盘地图</b><small>拖动平移、滚轮缩放、点击省区/兵牌选中；选中的己方兵牌会联动切换集团军。</small></div></div>
          <div class="p-row"><div><b>地图模式</b><small>地形 / 控制 / 补给三种绘制；补给模式显示链路、枢纽与缺供省区。</small></div></div>
          <div class="p-row"><div><b>战区编制与作战计划栏</b><small>切换集团军、切换准备/执行/暂停的原型状态；现场警报可定位省区与模式。</small></div></div>
          <div class="p-row"><div><b>世界设定壳层</b><small>四档规模包括大型大陆（原 360 省区规模）与巨型世界（600 省区多大陆）；切换规模会收紧势力滑杆范围。</small></div></div>
        </div>
        <div class="p-section"><h3 class="p-section-title">快捷键 <small>输入框内不抢占</small></h3>
          <dl class="p-key-list">
            <dt><span class="p-kbd">Space</span></dt><dd>暂停 / 恢复（仅原型状态，不推进时钟）</dd>
            <dt><span class="p-kbd">1</span> … <span class="p-kbd">5</span></dt><dd>设置时间速度档</dd>
            <dt><span class="p-kbd">M</span></dt><dd>循环切换地形 / 控制 / 补给地图模式</dd>
            <dt><span class="p-kbd">WASD</span> / 方向键</dt><dd>平移地图视角</dd>
            <dt><span class="p-kbd">+</span> / <span class="p-kbd">−</span></dt><dd>以地图安全区中心缩放</dd>
            <dt><span class="p-kbd">Home</span></dt><dd>复位镜头至全图适配</dd>
            <dt><span class="p-kbd">Esc</span></dt><dd>关闭对话框 / 抽屉，或取消选中省区</dd>
            <dt><span class="p-kbd">右键省区</span></dt><dd>查看该省区在阶段 B6/B7 将接入的命令类别（不执行真实命令）</dd>
          </dl>
        </div>
        <p class="fine-print">验收用品：工具栏「世界」「设置」、返回主菜单、主菜单遮挡与焦点、三档分辨率下的布局均由阶段 A 原型自查；正式 Gate A 仍待你审阅。</p>`,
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
    sheetTrigger = opts.silent ? null : (opts.trigger || document.activeElement);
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

  /* ── 事件处理 ─────────────────────────────────────────────── */
  function handleAction(action, trigger) {
    if (action === 'enter-map') enterMap();
    else if (action === 'open-menu') openMenu();
    else if (action === 'open-world') openSheet('world', { trigger });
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
      toast(`${t.closest('.pref-row').querySelector('b').textContent}：${state.prefs[key] ? '已开启' : '已关闭'}（阶段 A 仅当前会话生效）`, 2200);
      return;
    }
    const action = t.dataset.action;
    if (action === 'world-summary') {
      const box = $('worldSummaryResult');
      if (box) {
        box.hidden = false;
        box.querySelector('[data-result-seed]').textContent = state.setup.seed.trim() || '自动生成（随机）';
        box.querySelector('[data-result-summary]').textContent = setupSummary();
        announce(`世界蓝图已汇总：${setupSummary()}。原型示意，不生成真实世界。`);
        toast('世界蓝图已汇总 · 原型示意，不生成真实世界（B1 接入）', 2800);
      }
    } else if (action === 'reset-prefs') {
      state.prefs.reduced = mediaReduced; state.prefs.compact = false; state.prefs.contrast = false;
      applyPrefs({ announce: true }); refreshSheetPrefs();
      toast('显示偏好已恢复默认（阶段 A 仅当前会话生效）', 2200);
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
    }
  }
  function onDialogClose() {
    const trigger = sheetTrigger; sheetTrigger = null; state.dialog = null;
    if (state.menuOpen) {
      if (trigger && document.contains(trigger) && !trigger.closest('[inert]')) trigger.focus({ preventScroll: true });
      else $('startMenu').querySelector('.start-item')?.focus({ preventScroll: true });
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
        const a = fixture.panels.alerts[Number(alert.dataset.alert)]; if (!a) return;
        if (a.army) { state.selectedArmy = a.army; renderArmies(); updateCommandBar(); }
        if (a.mode) setMapMode(a.mode, { silent: true });
        selectProvince(a.province);
        toast(`已定位：${byProvince.get(a.province).name}${a.mode ? ' · 补给地图模式' : ''}`, 2600);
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
        selectProvince('p12', { silent: true });
        toast('已切换至补给地图：风蚀滩、鹰巢为样例缺供省区。阶段 B8 接入真实补给网络。', 3200);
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
      const pid = map.pickAt(e.clientX, e.clientY);
      if (!pid) { toast('此处没有省区目标。', 2200); return; }
      const p = byProvince.get(pid);
      if (!state.selectedArmy) { toast('请先在右侧「战区编制」选择一个集团军。', 2400); return; }
      const fl = fixture.factions[p.controller].short;
      if (p.controller === 0) toast(`阶段 A 原型：向「${p.name}」移动的命令与路线预览将在 B6 接入。`, 2600);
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
    renderArmies(); renderAlerts(); updateCommandBar(); setMapMode(state.mapMode, { silent: true });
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

  IA.ui.shell = Object.freeze({ version: 'stage-a', state });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})(typeof window !== 'undefined' ? window : globalThis);
