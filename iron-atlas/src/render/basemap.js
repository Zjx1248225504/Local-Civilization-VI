/* Iron Atlas · 静态底图绘制（D 铁幕公报主题配色；阶段 A 原型）
 * 输入像素坐标已由上下文缩放到世界坐标；不读 DOM、不修改状态。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas;
  if (!IA || !IA.render) return;

  const C = Object.freeze({
    sea0: '#080909', sea1: '#0f100f', sea2: '#151514',
    ink: '#090908', cream: '#efe2ca', paper: '#d6c8a8', red: '#b3382a', redHot: '#d34a36',
    muted: '#a99c86', neutral: '#5e5a50', cyan: '#5bdbea', amber: '#ffae53'
  });
  const TERRAIN = Object.freeze({
    plains: '#d9caa9', forest: '#a99b79', hills: '#b99f7c', mountain: '#8e7c62'
  });
  const SHADE = Object.freeze({ plains: 0, forest: 0.10, hills: 0.07, mountain: 0.24 });


  function polyPath(ctx, poly) {
    ctx.beginPath();
    for (let i = 0; i < poly.length; i++) {
      if (i === 0) ctx.moveTo(poly[i][0], poly[i][1]); else ctx.lineTo(poly[i][0], poly[i][1]);
    }
    ctx.closePath();
  }
  function seg(ctx, p, q) { ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); }
  function hatch(ctx, prov, color, gap, alpha, width) {
    const xs = prov.poly.map(p => p[0]), ys = prov.poly.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    ctx.save();
    polyPath(ctx, prov.poly); ctx.clip();
    ctx.strokeStyle = color; ctx.globalAlpha = alpha; ctx.lineWidth = width || 1;
    for (let k = -240; k < maxX - minX + maxY - minY; k += gap) {
      ctx.beginPath(); ctx.moveTo(minX + k, minY - 10); ctx.lineTo(minX + k - (maxY - minY) * 0.55, maxY + 10); ctx.stroke();
    }
    ctx.restore();
  }
  function strokeEdges(ctx, edges) {
    ctx.beginPath();
    for (const e of edges) { ctx.moveTo(e.p[0], e.p[1]); ctx.lineTo(e.q[0], e.q[1]); }
    ctx.stroke();
  }

  function paintSea(ctx, w, h, mode) {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, C.sea0); g.addColorStop(0.55, C.sea1); g.addColorStop(1, C.sea2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // 极淡的新闻纸斜线
    ctx.save();
    ctx.strokeStyle = mode === 'supply' ? 'rgba(91,219,234,.045)' : 'rgba(239,226,202,.045)';
    ctx.lineWidth = 1;
    for (let x = -h; x < w + h; x += 38) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + h, h); ctx.stroke(); }
    const rg = ctx.createRadialGradient(w * 0.73, h * 0.2, 40, w * 0.73, h * 0.2, w * 0.55);
    rg.addColorStop(0, mode === 'supply' ? 'rgba(91,219,234,.05)' : 'rgba(198,58,44,.08)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  function provinceFill(ctx, mode, p, fixture) {
    if (mode === 'terrain') {
      ctx.fillStyle = TERRAIN[p.terrain] || TERRAIN.plains; ctx.fill();
      ctx.fillStyle = p.terrain === 'mountain' ? 'rgba(0,0,0,.10)' : 'rgba(255,246,224,.06)'; ctx.fill();
    } else if (mode === 'control') {
      const f = fixture.factions[p.owner];
      ctx.fillStyle = f ? f.color : C.neutral; ctx.fill();
      ctx.fillStyle = `rgba(0,0,0,${SHADE[p.terrain] || 0})`; ctx.fill();
      if (fixture.meta.source !== 'generated' && p.owner === 1) { ctx.fillStyle = 'rgba(9,9,8,.14)'; ctx.fill(); }
    } else {
      ctx.fillStyle = p.owner === 0 ? '#1b1916' : p.owner === 1 ? '#191412' : '#151412'; ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,.12)'; ctx.fill();
    }
  }

  function paintSupply(ctx, mode, fixture) {
    const byId = new Map(fixture.provinces.map(p => [p.id, p]));
    if (mode === 'terrain' || mode === 'control') return;
    // 缺供省区警示排线
    for (const p of fixture.provinces) {
      if (!fixture.supply.shortage.includes(p.id)) continue;
      polyPath(ctx, p.poly); ctx.fillStyle = 'rgba(198,58,44,.24)'; ctx.fill();
      hatch(ctx, p, C.amber, 9, 0.5, 1.5);
    }
  }

  function paintSupplyRoutes(ctx, fixture) {
    const byId = new Map(fixture.provinces.map(p => [p.id, p]));
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const [a, b] of fixture.supply.routes) {
      const pa = byId.get(a), pb = byId.get(b);
      if (!pa || !pb) continue;
      ctx.strokeStyle = 'rgba(5,13,17,.8)'; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.moveTo(pa.cx, pa.cy); ctx.lineTo(pb.cx, pb.cy); ctx.stroke();
      ctx.shadowColor = C.cyan; ctx.shadowBlur = 10;
      ctx.strokeStyle = 'rgba(91,219,234,.78)'; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.moveTo(pa.cx, pa.cy); ctx.lineTo(pb.cx, pb.cy); ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = 'rgba(232,251,255,.8)'; ctx.lineWidth = 1; ctx.setLineDash([6, 8]);
      ctx.beginPath(); ctx.moveTo(pa.cx, pa.cy); ctx.lineTo(pb.cx, pb.cy); ctx.stroke(); ctx.setLineDash([]);
    }
    for (const id of fixture.supply.hubs) {
      const p = byId.get(id); if (!p) continue;
      ctx.save(); ctx.translate(p.cx, p.cy); ctx.rotate(Math.PI / 4);
      ctx.shadowColor = C.cyan; ctx.shadowBlur = 10;
      ctx.fillStyle = '#071218'; ctx.strokeStyle = C.cyan; ctx.lineWidth = 2.2;
      ctx.fillRect(-11, -11, 22, 22); ctx.strokeRect(-11, -11, 22, 22);
      ctx.fillStyle = '#e6d8bd'; ctx.fillRect(-5, -5, 10, 10);
      ctx.restore();
    }
    ctx.restore();
  }

  function paintFronts(ctx, fixture) {
    ctx.save();
    ctx.lineCap = 'round';
    for (const e of fixture.front) {
      const dx = e.q[0] - e.p[0], dy = e.q[1] - e.p[1], len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len, off = 2.3;
      ctx.strokeStyle = C.ink; ctx.lineWidth = 8.4; seg(ctx, e.p, e.q);
      ctx.strokeStyle = C.cream; ctx.lineWidth = 3.4; seg(ctx, [e.p[0] + nx * off, e.p[1] + ny * off], [e.q[0] + nx * off, e.q[1] + ny * off]);
      ctx.strokeStyle = C.redHot; ctx.lineWidth = 3.4; seg(ctx, [e.p[0] - nx * off, e.p[1] - ny * off], [e.q[0] - nx * off, e.q[1] - ny * off]);
    }
    ctx.restore();
  }

  function paintLabels(ctx, mode, fixture) {
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const ls = fixture.meta.labelScale || 1;
    const showProv = fixture.meta.provinceLabels !== false;
    if (showProv) {
      const provFont = Math.round(15 * Math.min(1.25, Math.max(0.8, ls)));
      for (const p of fixture.provinces) {
        if (p.capital) continue;
        let fill, halo;
        if (mode === 'control' && p.owner === 0) { fill = '#1d1813'; halo = 'rgba(246,236,214,.82)'; }
        else if (mode === 'control' && p.owner === 1) { fill = '#f4e8d1'; halo = 'rgba(9,9,8,.82)'; }
        else if (mode === 'supply') { fill = '#e9dcc4'; halo = 'rgba(9,9,8,.85)'; }
        else { fill = '#1d1914'; halo = 'rgba(245,235,214,.78)'; }
        ctx.font = '700 ' + provFont + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
        ctx.lineWidth = Math.max(3, 4.4 * ls); ctx.lineJoin = 'round'; ctx.strokeStyle = halo;
        ctx.strokeText(p.name, p.cx, p.cy + 33);
        ctx.fillStyle = fill; ctx.fillText(p.name, p.cx, p.cy + 33);
      }
    }
    // 国名铭牌：黑底米白硬边 + 阵营色条；字号随世界大小缩放，保证两档分辨率可读。
    const fs = Math.max(16, Math.round(30 * ls));
    ctx.font = '900 ' + fs + 'px Impact, "Arial Black", "Microsoft YaHei", "SimHei", sans-serif';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const padX = Math.round(17 * ls), h = Math.round(44 * ls), barW = Math.max(4, Math.round(8 * ls));
    const shift = Math.max(2, Math.round(5 * ls));
    for (const lp of fixture.mapDecor.labelPoints || []) {
      const f = fixture.factions[lp.faction]; if (!f) continue;
      const textW = ctx.measureText(f.name).width;
      const w = textW + padX * 2 + barW;
      const baseX = Math.round(lp.x - w / 2), baseY = Math.round(lp.y - h / 2);
      ctx.fillStyle = 'rgba(198,58,44,.85)'; ctx.fillRect(baseX + shift, baseY + shift, w, h);
      ctx.fillStyle = '#0b0b0a'; ctx.fillRect(baseX, baseY, w, h);
      ctx.strokeStyle = 'rgba(241,229,206,.82)'; ctx.lineWidth = Math.max(1, 1.6 * Math.min(1.4, ls)); ctx.strokeRect(baseX, baseY, w, h);
      ctx.fillStyle = f.glow || '#ffae53'; ctx.fillRect(baseX, baseY, barW, h);
      ctx.fillStyle = '#f4e8d2';
      ctx.fillText(f.name, baseX + padX + barW, baseY + h / 2 + Math.max(1, fs * 0.05));
    }
    // 首都/枢纽菱形标记
    const cr = Math.max(5, Math.round(8 * Math.min(1.7, Math.max(0.78, ls))));
    for (const p of fixture.provinces) {
      if (!p.capital && !p.hub) continue;
      ctx.save(); ctx.translate(p.cx, p.cy); ctx.rotate(Math.PI / 4);
      const r = p.capital ? cr : cr * 0.68;
      ctx.fillStyle = '#0b0b0a'; ctx.strokeStyle = C.cream; ctx.lineWidth = Math.max(1.2, 2 * Math.min(1.4, ls));
      ctx.fillRect(-r, -r, r * 2, r * 2); ctx.strokeRect(-r, -r, r * 2, r * 2);
      ctx.fillStyle = p.capital ? C.redHot : C.cyan; ctx.fillRect(-r * 0.42, -r * 0.42, r * 0.84, r * 0.84);
      ctx.restore();
    }
    ctx.restore();
  }

  function paintBase(ctx, mode, fixture) {
    const w = fixture.meta.world.w, h = fixture.meta.world.h;
    ctx.save();
    paintSea(ctx, w, h, mode);
    // 省区面
    for (const p of fixture.provinces) { polyPath(ctx, p.poly); provinceFill(ctx, mode, p, fixture); }
    // 材质排线
    if (mode !== 'supply' && !fixture.meta.lightTexture) {
      for (const p of fixture.provinces) {
        if (p.terrain === 'mountain') hatch(ctx, p, '#0a0a09', 8, mode === 'terrain' ? 0.24 : 0.3, 1.25);
        else if (p.terrain === 'forest') hatch(ctx, p, mode === 'terrain' ? '#403a2d' : '#0a0a09', 11, mode === 'terrain' ? 0.16 : 0.12, 1);
      }
    }
    paintSupply(ctx, mode, fixture);
    // 省界
    ctx.save(); ctx.strokeStyle = 'rgba(9,9,8,.9)'; ctx.lineWidth = 1.35; ctx.lineJoin = 'round';
    for (const p of fixture.provinces) { polyPath(ctx, p.poly); ctx.stroke(); }
    ctx.restore();
    // 海岸：粗黑描边 + 米白线 + 红色微光
    if (fixture.coast && fixture.coast.length) {
      ctx.save(); ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(7,8,8,.95)'; ctx.lineWidth = 8; strokeEdges(ctx, fixture.coast);
      ctx.shadowColor = 'rgba(198,58,44,.55)'; ctx.shadowBlur = 9;
      ctx.strokeStyle = mode === 'supply' ? '#c4b69c' : '#eadcc2'; ctx.lineWidth = 3; strokeEdges(ctx, fixture.coast);
      ctx.restore();
    }
    if (mode === 'supply') paintSupplyRoutes(ctx, fixture);
    paintFronts(ctx, fixture);
    paintLabels(ctx, mode, fixture);
    ctx.restore();
  }

  IA.render.basemap = Object.freeze({ paintBase, colors: C, terrain: TERRAIN });
})(typeof window !== 'undefined' ? window : globalThis);
