/* Iron Atlas · 静态底图绘制（D 铁幕公报主题配色；阶段 A 原型）
 * 输入像素坐标已由上下文缩放到世界坐标；不读 DOM、不修改状态。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas;
  if (!IA || !IA.render) return;

  const C = Object.freeze({
    sea0: '#070d0f', sea1: '#0d191b', sea2: '#142426',
    ink: '#090908', cream: '#efe2ca', paper: '#d6c8a8', red: '#b3382a', redHot: '#d34a36',
    muted: '#a99c86', neutral: '#5e5a50', cyan: '#5bdbea', amber: '#ffae53'
  });
  const TERRAIN = Object.freeze({
    plains: '#d9caa9', grassland: '#c9bd8d', forest: '#a3a37f', dense_forest: '#7f8a6b',
    hills: '#b99f7c', mountain: '#8e7c62', marsh: '#93967d', desert: '#dfc795', tundra: '#c3c4ba'
  });
  const SHADE = Object.freeze({
    plains: 0, grassland: 0.015, forest: 0.10, dense_forest: 0.19, hills: 0.07, mountain: 0.24, marsh: 0.06, desert: 0.02, tundra: 0.05
  });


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

  function prand(p, salt) {
    const x = Math.sin((p.cx || 0) * 12.9898 + (p.cy || 0) * 78.233 + salt * 37.719) * 43758.5453;
    return x - Math.floor(x);
  }
  function paintTerrainTexture(ctx, mode, p) {
    const terrain = p.terrain || 'plains';
    const strong = mode === 'terrain';
    if (mode === 'supply') return;
    const xs = p.poly.map(pt => pt[0]), ys = p.poly.map(pt => pt[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const w = maxX - minX, h = maxY - minY;
    ctx.save();
    polyPath(ctx, p.poly); ctx.clip();
    ctx.lineCap = 'round';
    const alpha = strong ? 1 : 0.55;
    if (terrain === 'forest' || terrain === 'dense_forest') {
      const n = Math.max(5, Math.floor(w * h / (terrain === 'dense_forest' ? 2100 : 3300)));
      const color = terrain === 'dense_forest' ? 'rgba(39,53,37,' + (strong ? 0.42 : 0.30) + ')' : 'rgba(54,66,44,' + (strong ? 0.32 : 0.22) + ')';
      ctx.fillStyle = color;
      for (let i = 0; i < n; i++) {
        const x = minX + prand(p, i * 3 + 1) * w, y = minY + prand(p, i * 3 + 2) * h;
        const r = (terrain === 'dense_forest' ? 4.6 : 3.8) * (0.7 + prand(p, i * 3 + 3) * 0.5);
        ctx.beginPath(); ctx.moveTo(x, y - r * 1.3); ctx.lineTo(x - r, y + r * 0.55); ctx.lineTo(x + r, y + r * 0.55); ctx.closePath(); ctx.fill();
        if (terrain === 'dense_forest') { ctx.beginPath(); ctx.moveTo(x, y - r * 1.8); ctx.lineTo(x - r * 0.72, y - r * 0.15); ctx.lineTo(x + r * 0.72, y - r * 0.15); ctx.closePath(); ctx.fill(); }
      }
    } else if (terrain === 'grassland') {
      ctx.strokeStyle = 'rgba(74,83,48,' + (strong ? 0.34 : 0.2) + ')'; ctx.lineWidth = 1;
      for (let i = 0; i < 16; i++) {
        const x = minX + prand(p, i * 2 + 11) * w, y = minY + prand(p, i * 2 + 12) * h;
        ctx.beginPath(); ctx.moveTo(x - 2.5, y + 2); ctx.lineTo(x, y - 3); ctx.lineTo(x + 2.5, y + 1.4); ctx.stroke();
      }
    } else if (terrain === 'plains') {
      ctx.strokeStyle = 'rgba(112,95,60,' + (strong ? 0.18 : 0.11) + ')'; ctx.lineWidth = 1;
      for (let i = 4; i < Math.min(w, h); i += 10) {
        ctx.beginPath(); ctx.moveTo(minX + i, minY + 3); ctx.lineTo(minX + i - 9, minY + 23); ctx.stroke();
      }
    } else if (terrain === 'hills') {
      ctx.strokeStyle = 'rgba(89,67,42,' + (strong ? 0.38 : 0.24) + ')'; ctx.lineWidth = 1.2;
      for (let i = 0; i < 6; i++) {
        const x = minX + prand(p, i * 5 + 21) * w, y = minY + prand(p, i * 5 + 22) * h;
        ctx.beginPath(); ctx.arc(x, y + 10, 11 + prand(p, i * 5 + 23) * 7, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
      }
      for (const k of [0.5]) hatch(ctx, p, 'rgba(60,45,28,.55)', 20, strong ? 0.15 : 0.08, 1);
    } else if (terrain === 'mountain') {
      hatch(ctx, p, '#0a0a09', 8, strong ? 0.26 : 0.18, 1.25);
      ctx.strokeStyle = 'rgba(35,27,20,' + (strong ? 0.44 : 0.28) + ')'; ctx.lineWidth = 1.5;
      for (let i = 0; i < 4; i++) {
        const x = minX + prand(p, i * 7 + 31) * w, y = minY + prand(p, i * 7 + 32) * h;
        ctx.beginPath(); ctx.moveTo(x - 10, y + 7); ctx.lineTo(x, y - 8); ctx.lineTo(x + 10, y + 7); ctx.stroke();
      }
    } else if (terrain === 'marsh') {
      ctx.fillStyle = 'rgba(54,86,88,' + (strong ? 0.42 : 0.25) + ')';
      ctx.strokeStyle = 'rgba(48,66,48,' + (strong ? 0.52 : 0.3) + ')'; ctx.lineWidth = 1;
      for (let i = 0; i < 7; i++) {
        const x = minX + prand(p, i * 4 + 41) * w, y = minY + prand(p, i * 4 + 42) * h;
        ctx.beginPath(); ctx.ellipse(x, y, 8 + prand(p, i * 4 + 43) * 8, 3 + prand(p, i * 4 + 44) * 3, -0.2, 0, Math.PI * 2); ctx.fill();
      }
      for (let i = 0; i < 10; i++) {
        const x = minX + prand(p, i * 2 + 61) * w, y = minY + prand(p, i * 2 + 62) * h;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 2, y - 7); ctx.moveTo(x, y); ctx.lineTo(x + 2, y - 8); ctx.stroke();
      }
    } else if (terrain === 'desert') {
      ctx.strokeStyle = 'rgba(150,111,55,' + (strong ? 0.38 : 0.22) + ')'; ctx.lineWidth = 1.2;
      for (let i = 0; i < 7; i++) {
        const x = minX + prand(p, i * 6 + 51) * w, y = minY + prand(p, i * 6 + 52) * h;
        ctx.beginPath(); ctx.arc(x, y + 12, 22, Math.PI * 1.18, Math.PI * 1.82); ctx.stroke();
      }
    } else if (terrain === 'tundra') {
      ctx.fillStyle = 'rgba(240,244,235,' + (strong ? 0.5 : 0.28) + ')';
      ctx.strokeStyle = 'rgba(93,99,94,' + (strong ? 0.36 : 0.22) + ')'; ctx.lineWidth = 1;
      for (let i = 0; i < 16; i++) {
        const x = minX + prand(p, i * 3 + 71) * w, y = minY + prand(p, i * 3 + 72) * h;
        ctx.beginPath(); ctx.arc(x, y, 1.2 + prand(p, i * 3 + 73) * 1.2, 0, Math.PI * 2); ctx.fill();
      }
      for (let i = 0; i < 5; i++) {
        const x = minX + prand(p, i * 3 + 91) * w, y = minY + prand(p, i * 3 + 92) * h;
        ctx.beginPath(); ctx.moveTo(x - 3, y); ctx.lineTo(x + 3, y); ctx.moveTo(x, y - 3); ctx.lineTo(x, y + 3); ctx.stroke();
      }
    }
    ctx.globalAlpha = alpha;
    ctx.restore();
  }
  function paintHydroStatic(ctx, mode, fixture) {
    const hydro = fixture && fixture.hydro;
    if (!hydro) return;
    // 湖泊：省内低洼水面
    for (const l of hydro.lakes || []) {
      if (!l || !Array.isArray(l.poly) || l.poly.length < 3) continue;
      ctx.save();
      polyPath(ctx, l.poly);
      ctx.fillStyle = mode === 'supply' ? '#16282d' : '#31484b';
      ctx.fill();
      ctx.strokeStyle = mode === 'supply' ? '#5bdbea' : '#d9d2b9';
      ctx.globalAlpha = 0.68; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.globalAlpha = 0.42; ctx.strokeStyle = '#a9ccd0'; ctx.lineWidth = 1;
      const cx = l.cx || l.poly.reduce((s, pt) => s + pt[0], 0) / l.poly.length;
      const cy = l.cy || l.poly.reduce((s, pt) => s + pt[1], 0) / l.poly.length;
      ctx.beginPath(); ctx.moveTo(cx - 5, cy - 1); ctx.lineTo(cx + 4, cy - 1); ctx.moveTo(cx - 2, cy + 3); ctx.lineTo(cx + 3, cy + 3); ctx.stroke();
      ctx.restore();
    }
    // 河流：沿省界公共边
    for (const r of hydro.rivers || []) {
      if (!r || !Array.isArray(r.pts) || r.pts.length < 2) continue;
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(10,20,22,.9)'; ctx.lineWidth = (r.width || 2.6) + 2.8;
      seg(ctx, r.pts[0], r.pts[1]);
      ctx.strokeStyle = mode === 'supply' ? 'rgba(91,219,234,.82)' : 'rgba(86,156,176,.98)';
      ctx.lineWidth = (r.width || 2.6) + 0.4;
      seg(ctx, r.pts[0], r.pts[1]);
      ctx.strokeStyle = 'rgba(225,246,247,.62)'; ctx.lineWidth = 1;
      seg(ctx, r.pts[0], r.pts[1]);
      ctx.restore();
    }
  }

  function paintBase(ctx, mode, fixture) {
    const w = fixture.meta.world.w, h = fixture.meta.world.h;
    ctx.save();
    paintSea(ctx, w, h, mode);
    // 省区面
    for (const p of fixture.provinces) { polyPath(ctx, p.poly); provinceFill(ctx, mode, p, fixture); }
    // 九类地形程序化纹理（随底图缓存；控制/补给模式降低对比度）
    for (const p of fixture.provinces) paintTerrainTexture(ctx, mode, p);
    paintSupply(ctx, mode, fixture);
    // 省界
    ctx.save(); ctx.strokeStyle = 'rgba(9,9,8,.9)'; ctx.lineWidth = 1.35; ctx.lineJoin = 'round';
    for (const p of fixture.provinces) { polyPath(ctx, p.poly); ctx.stroke(); }
    ctx.restore();
    // 河湖绘制在省界之上，保证河流走向与省内湖面清晰可辨
    paintHydroStatic(ctx, mode, fixture);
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
