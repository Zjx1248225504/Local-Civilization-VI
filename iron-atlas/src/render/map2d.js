/* Iron Atlas · Canvas 2D 地图视图（阶段 A 原型）
 * D 铁幕公报主题配色底图 + B 午夜作战室风格发光兵牌。
 * 只读 fixture 与 state，不修改对局状态；鼠标/键盘交互由 ui/shell 转发。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas;
  if (!IA || !IA.render || !IA.render.basemap) return;
  const Camera = IA.render.Camera;
  const pick = IA.render.pickProvince;
  const BASE_SCALE = 1.5;
  const MODES = ['terrain', 'control', 'supply'];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function polyPath(ctx, poly) {
    ctx.beginPath();
    for (let i = 0; i < poly.length; i++) {
      if (i === 0) ctx.moveTo(poly[i][0], poly[i][1]); else ctx.lineTo(poly[i][0], poly[i][1]);
    }
    ctx.closePath();
  }
  function starPath(ctx, cx, cy, spikes, outer, inner, rot) {
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = rot - Math.PI / 2 + i * Math.PI / spikes;
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function createMap(canvas, initialWorld) {
    let fixture = initialWorld;
    const ctx = canvas.getContext('2d');
    let world = fixture.meta.world;
    const camera = new Camera(world);
    let provinceById = new Map(fixture.provinces.map(p => [p.id, p]));
    const base = document.createElement('canvas');
    const bctx = base.getContext('2d');

    let mode = 'control', baseMode = null;
    let vw = 0, vh = 0, dpr = 1, running = false, reduced = false, raf = 0;
    const state = { hover: null, selected: null, selectedArmy: 'army-1', selectedCounter: null };

    function buildBase() {
      base.width = Math.round(world.w * BASE_SCALE);
      base.height = Math.round(world.h * BASE_SCALE);
      bctx.setTransform(BASE_SCALE, 0, 0, BASE_SCALE, 0, 0);
      bctx.clearRect(0, 0, world.w, world.h);
      IA.render.basemap.paintBase(bctx, mode, fixture);
      baseMode = mode;
    }

    function safeRect() {
      if (document.body.classList.contains('is-previewing')) {
        const panel = document.querySelector('.wp-panel');
        const pr = panel ? panel.getBoundingClientRect() : null;
        const right = pr ? pr.left - 20 : vw - 20;
        return { x: 28, y: 122, w: Math.max(260, right - 28), h: Math.max(220, vh - 146) };
      }
      const nav = document.querySelector('.nav-rail');
      const top = document.querySelector('.topbar');
      const out = document.querySelector('.outliner');
      const nr = nav ? nav.getBoundingClientRect() : null;
      const tr = top ? top.getBoundingClientRect() : null;
      const or = out ? out.getBoundingClientRect() : null;
      const left = (nr ? nr.right : 0) + 26;
      const right = (or ? or.left : vw) - 26;
      const y = (tr ? tr.bottom : 0) + 16;
      const bottom = vh - 78;
      return { x: left, y, w: Math.max(280, right - left), h: Math.max(220, bottom - y) };
    }

    function drawGlyph(ctx, kind, color) {
      ctx.save();
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.85; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      if (kind === 'armor') {
        ctx.beginPath(); ctx.ellipse(0, 0, 9, 5.6, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-3.4, 0); ctx.lineTo(3.4, 0); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, 1.6, 0, Math.PI * 2); ctx.fill();
      } else if (kind === 'arty') {
        ctx.beginPath(); ctx.arc(0, 2.8, 3.2, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.moveTo(0, 0.8); ctx.lineTo(8.4, -6.6); ctx.stroke();
      } else {
        ctx.strokeRect(-7.6, -7.6, 15.2, 15.2);
        ctx.beginPath();
        ctx.moveTo(-7.6, -7.6); ctx.lineTo(7.6, 7.6); ctx.moveTo(7.6, -7.6); ctx.lineTo(-7.6, 7.6); ctx.stroke();
      }
      ctx.restore();
    }

    function drawCounter(ctx, c, index, t) {
      const f = fixture.factions[c.faction];
      const p = provinceById.get(c.province);
      if (!f || !p) return;
      const col = fixture.meta.source === 'generated' ? (c.faction === 0 ? '#5bdbea' : '#ffae53') : f.glow;
      const isArmy = c.faction === 0 && c.army === state.selectedArmy;
      const isSel = isArmy || state.selectedCounter === c.id;
      const pulse = reduced ? 0.35 : 0.35 + 0.3 * (0.5 + 0.5 * Math.sin(t * 2.1 + index * 1.2));
      const w = 58, h = 38;
      ctx.save();
      ctx.translate(p.cx, p.cy);
      if (fixture.meta.source === 'generated') {
        const k = Math.min(2.8, Math.max(1, 0.54 / camera.scale));
        ctx.scale(k, k);
      }
      // B 方案玻璃指令台兵牌：深色玻璃 + 冷青/琥珀荧光
      ctx.save();
      ctx.shadowColor = col; ctx.shadowBlur = isSel ? 20 : 9 + pulse * 5;
      ctx.fillStyle = 'rgba(4,15,23,.9)';
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.strokeStyle = col; ctx.lineWidth = isSel ? 2.1 : 1.15;
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      ctx.restore();
      // 角标
      ctx.strokeStyle = col; ctx.lineWidth = 2.3; ctx.lineCap = 'square';
      ctx.beginPath();
      ctx.moveTo(-w / 2, -h / 2 + 9); ctx.lineTo(-w / 2, -h / 2); ctx.lineTo(-w / 2 + 10, -h / 2);
      ctx.moveTo(w / 2 - 10, h / 2); ctx.lineTo(w / 2, h / 2); ctx.lineTo(w / 2, h / 2 - 9);
      ctx.stroke();
      // 选中光环
      if (isSel) {
        ctx.save();
        ctx.strokeStyle = col; ctx.globalAlpha = 0.45 + pulse * 0.3; ctx.lineWidth = 1.1;
        ctx.setLineDash([5, 5]); ctx.strokeRect(-w / 2 - 6, -h / 2 - 6, w + 12, h + 12);
        ctx.restore();
      }
      ctx.save(); ctx.translate(-16, -2); ctx.globalAlpha = 0.95; drawGlyph(ctx, c.kind, col); ctx.restore();
      ctx.fillStyle = '#ecfbff';
      ctx.font = '700 22px "Bahnschrift", "DIN Alternate", "Arial Narrow", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(String(c.count), w / 2 - 8, -1);
      // 组织度条
      ctx.fillStyle = 'rgba(255,255,255,.15)'; ctx.fillRect(-21, 11.5, 42, 2.6);
      ctx.fillStyle = col; ctx.fillRect(-21, 11.5, 42 * c.org, 2.6);
      ctx.restore();
    }

    function drawArrow(ctx, t) {
      const md = fixture.mapDecor; if (!md || !md.arrow) return;
      const a = md.arrow;
      const p0 = { x: a.start[0], y: a.start[1] }, c = { x: a.ctrl[0], y: a.ctrl[1] }, p1 = { x: a.end[0], y: a.end[1] };
      const dx = p1.x - c.x, dy = p1.y - c.y, len = Math.hypot(dx, dy) || 1;
      const dir = { x: dx / len, y: dy / len };
      const trace = () => { ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.quadraticCurveTo(c.x, c.y, p1.x, p1.y); };
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'miter';
      trace(); ctx.strokeStyle = '#090908'; ctx.lineWidth = 27; ctx.stroke();
      trace(); ctx.strokeStyle = '#efe2ca'; ctx.lineWidth = 17; ctx.stroke();
      trace(); ctx.strokeStyle = '#c1392c'; ctx.lineWidth = 4.2; ctx.stroke();
      if (!reduced) {
        trace(); ctx.strokeStyle = 'rgba(9,9,8,.5)'; ctx.lineWidth = 1.4;
        ctx.setLineDash([7, 11]); ctx.lineDashOffset = -t * 18; ctx.stroke(); ctx.setLineDash([]);
      }
      const bx = p1.x - dir.x * 52, by = p1.y - dir.y * 52, px = -dir.y, py = dir.x;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(bx + px * 31, by + py * 31);
      ctx.lineTo(bx - px * 31, by - py * 31);
      ctx.closePath();
      ctx.fillStyle = '#efe2ca'; ctx.fill(); ctx.strokeStyle = '#090908'; ctx.lineWidth = 5; ctx.stroke();
      // 起点圆标：荧光青（B 沙盘提示色）
      const st = { x: p0.x, y: p0.y };
      ctx.shadowColor = '#5bdbea'; ctx.shadowBlur = 12;
      ctx.fillStyle = '#07131b'; ctx.strokeStyle = '#5bdbea'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.arc(st.x, st.y, 10, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.shadowBlur = 0; ctx.fillStyle = '#5bdbea'; ctx.beginPath(); ctx.arc(st.x, st.y, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    function drawBattle(ctx, t) {
      const md = fixture.mapDecor; if (!md || !md.battle) return;
      const b = md.battle;
      const pulse = reduced ? 1 : 1 + Math.sin(t * 2.1) * 0.055;
      ctx.save();
      ctx.translate(b.x, b.y); ctx.rotate(-0.08);
      ctx.fillStyle = '#090908'; starPath(ctx, 3, 4, 12, 33 * pulse, 14, 0.2); ctx.fill();
      ctx.fillStyle = '#c1392c'; starPath(ctx, 0, 0, 12, 31 * pulse, 13, 0.2); ctx.fill();
      ctx.strokeStyle = '#090908'; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.fillStyle = '#efe2ca'; starPath(ctx, 0, 0, 8, 15 * pulse, 6.5, 0.2); ctx.fill();
      ctx.fillStyle = '#090908'; ctx.beginPath(); ctx.arc(0, 0, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    function drawOverlay(ctx, t) {
      const inv = fixture.meta.source === 'generated' ? clamp(0.55 / camera.scale, 1, 2.8) : 1;
      // 悬停/选中高亮
      const hov = state.hover ? provinceById.get(state.hover) : null;
      const sel = state.selected ? provinceById.get(state.selected) : null;
      if (hov && hov.id !== (sel && sel.id)) {
        polyPath(ctx, hov.poly); ctx.fillStyle = 'rgba(239,226,202,.08)'; ctx.fill();
        ctx.save(); ctx.strokeStyle = 'rgba(239,226,202,.72)'; ctx.lineWidth = 2 * inv; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore();
      }
      if (sel) {
        polyPath(ctx, sel.poly); ctx.fillStyle = 'rgba(198,58,44,.17)'; ctx.fill();
        ctx.save();
        ctx.shadowColor = 'rgba(91,219,234,.75)'; ctx.shadowBlur = 12;
        ctx.strokeStyle = '#f0e3ca'; ctx.lineWidth = 3 * inv; ctx.lineJoin = 'round'; ctx.stroke();
        ctx.restore();
        ctx.save(); ctx.strokeStyle = '#5bdbea'; ctx.lineWidth = 1.1 * inv; ctx.setLineDash([7 * inv, 6 * inv]); ctx.stroke(); ctx.restore();
      }
      drawArrow(ctx, t);
      drawBattle(ctx, t);
      (fixture.counters || []).forEach((c, i) => drawCounter(ctx, c, i, t));
    }

    function draw(now) {
      if (!vw || !vh) return;
      if (baseMode !== mode) buildBase();
      const t = (now || 0) / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, vw, vh);
      ctx.fillStyle = '#080909'; ctx.fillRect(0, 0, vw, vh);
      const s = camera.scale;
      const dx = camera.anchorX - camera.x * s, dy = camera.anchorY - camera.y * s;
      ctx.drawImage(base, dx, dy, world.w * s, world.h * s);
      ctx.save();
      ctx.translate(dx, dy); ctx.scale(s, s);
      drawOverlay(ctx, reduced ? 0 : t);
      ctx.restore();
    }

    function loop(now) {
      if (!running) return;
      if (!document.hidden) draw(now);
      raf = requestAnimationFrame(loop);
    }
    function start() {
      if (reduced || running) return;
      running = true; raf = requestAnimationFrame(loop);
    }
    function stop() { running = false; cancelAnimationFrame(raf); }

    function resize() {
      vw = window.innerWidth; vh = window.innerHeight;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
      camera.setSafe(safeRect(), true);
      draw(performance.now());
      if (reduced) draw(performance.now());
    }

    function setMode(next) {
      if (!MODES.includes(next)) return;
      if (next === mode) return;
      mode = next;
      if (reduced) draw(0);
    }
    function setState(patch) {
      Object.assign(state, patch);
      if (reduced) draw(0);
    }
    function setReduced(flag) {
      reduced = !!flag;
      if (reduced) { stop(); draw(0); } else start();
    }
    function pickAt(clientX, clientY) {
      const r = canvas.getBoundingClientRect();
      const p = camera.toWorld(clientX - r.left, clientY - r.top);
      return pick(fixture, p.x, p.y);
    }
    function zoomAt(clientX, clientY, factor) {
      const r = canvas.getBoundingClientRect();
      camera.zoomAt(clientX - r.left, clientY - r.top, factor);
      if (reduced) draw(0);
    }
    function panBy(dx, dy) {
      camera.panBy(dx, dy);
      if (reduced) draw(0);
    }
    function resetCamera() { camera.reset(); if (reduced) draw(0); }

    function setWorld(nextWorld) {
      if (!nextWorld || !nextWorld.meta || !nextWorld.meta.world || !Array.isArray(nextWorld.provinces)) return;
      fixture = nextWorld;
      world = fixture.meta.world;
      provinceById = new Map(fixture.provinces.map(p => [p.id, p]));
      baseMode = null;
      camera.world = { w: world.w, h: world.h };
      state.hover = null; state.selected = null; state.selectedArmy = null; state.selectedCounter = null;
      resize();
      if (reduced) draw(0);
    }

    window.addEventListener('resize', () => { resize(); });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && running) { cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); }
    });

    resize();
    return {
      camera, resize, setWorld, setMode, setState, setReduced, pickAt, zoomAt, panBy, resetCamera, start, stop,
      draw: () => draw(performance.now()),
      getMode: () => mode,
      getState: () => ({ ...state }),
      isReduced: () => reduced,
      screenOf(provinceId) {
        const p = provinceById.get(provinceId); if (!p) return null;
        return camera.toScreen(p.cx, p.cy);
      }
    };
  }

  IA.render.createMap = createMap;
})(typeof window !== 'undefined' ? window : globalThis);
