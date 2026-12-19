/*
 * Iron Atlas · 测试/调试工作目录 — 风格预览运行时（预览演示，不是正式游戏规则）
 * 仅用于在选型阶段预览菜单即画面的构图、程序化省区沙盘与控件风格。
 * 无外部资源、无网络请求、无持久化；正式功能在风格确认后另行开发。
 */
(() => {
  'use strict';

  const body = document.body;
  const STYLE = body.dataset.scene || 'atlas';
  const TAU = Math.PI * 2;
  const W = 1440, H = 900;

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  /* ------------------------------------------------------------------ *
   * 确定性工具：种子随机、值噪声、fbm
   * ------------------------------------------------------------------ */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash2(ix, iy) {
    let h = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }
  function vnoise(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    return lerp(lerp(a, b, u), lerp(c, d, u), v);
  }
  function fbm(x, y) {
    let sum = 0, amp = 0.55, freq = 1, norm = 0;
    for (let i = 0; i < 5; i++) {
      sum += amp * vnoise(x * freq + i * 13.1, y * freq + i * 7.7);
      norm += amp; amp *= 0.5; freq *= 2.07;
    }
    return sum / norm;
  }
  function hexToRgb(hex) {
    let s = String(hex || '#000').replace('#', '');
    if (s.length === 3) s = s.split('').map(ch => ch + ch).join('');
    const n = parseInt(s.slice(0, 6), 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgba(hex, alpha) {
    const [r, g, b] = hexToRgb(hex);
    return `rgba(${r},${g},${b},${alpha})`;
  }
  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  /* ------------------------------------------------------------------ *
   * 原创省区沙盘：同一份几何供四套视觉方案比较
   * ------------------------------------------------------------------ */
  const FACTION_NAMES = ['阿斯特兰王国', '瑟兰共同体', '奥兰公国'];
  const BLOBS = [
    [0.265, 0.335, 0.225, 0.285, 1.16],
    [0.355, 0.625, 0.175, 0.215, 1.04],
    [0.675, 0.345, 0.235, 0.295, 1.18],
    [0.690, 0.655, 0.185, 0.215, 1.02],
    [0.170, 0.720, 0.085, 0.105, 0.78],
    [0.845, 0.770, 0.075, 0.080, 0.66]
  ];

  function fieldAt(nx, ny) {
    let v = 0;
    for (const b of BLOBS) {
      const dx = (nx - b[0]) / b[2], dy = (ny - b[1]) / b[3];
      const t = 1 - dx * dx - dy * dy;
      if (t > 0) v = Math.max(v, b[4] * t);
    }
    // 中部内海，把三块陆地分开又保留通道
    const sx = (nx - 0.512) / 0.075, sy = (ny - 0.472) / 0.108;
    const sea = 1 - sx * sx - sy * sy;
    if (sea > 0) v -= 0.86 * sea;

    const n = (fbm(nx * 4.7 + 1.3, ny * 4.7 + 4.8) - 0.5) * 0.36
      + (fbm(nx * 10.6 + 7.1, ny * 10.6 + 2.4) - 0.5) * 0.13;
    const ex = clamp(Math.min(nx, 1 - nx) / 0.075, 0, 1);
    const ey = clamp(Math.min(ny, 1 - ny) / 0.07, 0, 1);
    const edge = Math.pow(Math.min(ex, ey), 0.75);
    return (v + n - 0.275) * edge;
  }

  function clipHalf(poly, a, b, c) {
    const out = [];
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const p = poly[i], q = poly[(i + 1) % n];
      const dp = a * p[0] + b * p[1] + c;
      const dq = a * q[0] + b * q[1] + c;
      if (dp <= 0) out.push(p);
      if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
        const t = dp / (dp - dq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    return out;
  }

  function traceRiver(sx, sy) {
    const pts = [[sx, sy]];
    let x = sx, y = sy;
    for (let k = 0; k < 130; k++) {
      let best = fieldAt(x / W, y / H), bx = x, by = y;
      for (let a = 0; a < 8; a++) {
        const ang = a * TAU / 8;
        const nx = x + Math.cos(ang) * 13, ny = y + Math.sin(ang) * 13;
        if (nx < 6 || nx > W - 6 || ny < 6 || ny > H - 6) continue;
        const f = fieldAt(nx / W, ny / H);
        if (f < best - 0.0002) { best = f; bx = nx; by = ny; }
      }
      if (bx === x && by === y) break;
      x = bx; y = by; pts.push([x, y]);
      if (best <= 0) break;
    }
    return pts;
  }

  function buildWorld() {
    const rand = mulberry32(0x51A7E193);
    const COLS = 18, ROWS = 11;
    const seeds = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        seeds.push({
          x: (c + 0.5 + (rand() - 0.5) * 0.74) * W / COLS,
          y: (r + 0.5 + (rand() - 0.5) * 0.74) * H / ROWS
        });
      }
    }

    const cells = seeds.map((s, i) => {
      let poly = [[0, 0], [W, 0], [W, H], [0, H]];
      for (let j = 0; j < seeds.length && poly.length >= 3; j++) {
        if (j === i) continue;
        const a = seeds[j].x - s.x, b = seeds[j].y - s.y;
        const c = -(a * (s.x + seeds[j].x) / 2 + b * (s.y + seeds[j].y) / 2);
        poly = clipHalf(poly, a, b, c);
      }
      let area = 0, sx = 0, sy = 0;
      for (let k = 0; k < poly.length; k++) {
        const p = poly[k], q = poly[(k + 1) % poly.length];
        const cross = p[0] * q[1] - q[0] * p[1];
        area += cross; sx += (p[0] + q[0]) * cross; sy += (p[1] + q[1]) * cross;
      }
      area /= 2;
      if (!Number.isFinite(area) || Math.abs(area) < 14) {
        return { i, x: s.x, y: s.y, poly: [], area: 0, cx: s.x, cy: s.y, land: false, owner: -1 };
      }
      const cx = sx / (6 * area), cy = sy / (6 * area);
      return { i, x: s.x, y: s.y, poly, area: Math.abs(area), cx, cy, land: false, owner: -1 };
    });

    const used = new Set();
    const capitalTargets = [[0.255, 0.325], [0.675, 0.335], [0.455, 0.72]];
    const capitals = capitalTargets.map(t => {
      let best = -1, bd = Infinity;
      for (const c of cells) {
        if (c.area < 20 || used.has(c.i)) continue;
        const nx = c.cx / W, ny = c.cy / H;
        const f = fieldAt(nx, ny);
        const d = Math.hypot(nx - t[0], ny - t[1]) + Math.max(0, 0.02 - f) * 2;
        if (d < bd) { bd = d; best = c.i; }
      }
      used.add(best);
      return best;
    });

    for (const c of cells) {
      if (c.area < 14) continue;
      const nx = c.cx / W, ny = c.cy / H;
      const f = fieldAt(nx, ny);
      c.field = f;
      c.land = f > 0;
      c.noise = hash2(c.i * 17 + 3, c.i * 31 + 7);
      c.terrain = 0;
      if (c.land) {
        if (f > 0.30) c.terrain = 3;
        else if (f > 0.105) c.terrain = c.noise > 0.5 ? 2 : 1;
        else c.terrain = c.noise > 0.86 ? 1 : 0;
      }
    }

    const biases = [0.93, 1.0, 1.14];
    for (const c of cells) {
      if (!c.land) continue;
      let best = 0, bd = Infinity;
      for (let f = 0; f < capitals.length; f++) {
        const cap = cells[capitals[f]];
        const d = Math.hypot(c.cx - cap.cx, c.cy - cap.cy) * biases[f];
        if (d < bd) { bd = d; best = f; }
      }
      c.owner = best;
    }

    const coastEdges = [];
    const frontEdges = [];
    const frontKeys = new Set();
    for (const c of cells) {
      if (!c.land || !c.poly.length) continue;
      for (let k = 0; k < c.poly.length; k++) {
        const p = c.poly[k], q = c.poly[(k + 1) % c.poly.length];
        const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
        if (mx < 2 || mx > W - 2 || my < 2 || my > H - 2) continue;
        let j = -1, bd = Infinity;
        for (let t = 0; t < seeds.length; t++) {
          if (t === c.i) continue;
          const dx = mx - seeds[t].x, dy = my - seeds[t].y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bd) { bd = d2; j = t; }
        }
        if (j < 0) continue;
        const di = Math.hypot(mx - c.x, my - c.y), dj = Math.sqrt(bd);
        if (Math.abs(dj - di) > 3) continue;
        const nb = cells[j];
        if (!nb || nb.area < 14) continue;
        if (!nb.land) {
          coastEdges.push([p, q]);
        } else if (nb.owner !== c.owner) {
          const key = Math.round(mx / 2) + ':' + Math.round(my / 2);
          if (!frontKeys.has(key)) {
            frontKeys.add(key);
            frontEdges.push({ p, q, a: c.owner, b: nb.owner });
          }
        }
      }
    }

    const rivers = [];
    const byHeight = cells.filter(c => c.land).sort((a, b) => b.field - a.field);
    for (const c of byHeight) {
      if (rivers.length >= 3) break;
      if (rivers.every(r => Math.hypot(r[0][0] - c.cx, r[0][1] - c.cy) > 215)) {
        const pts = traceRiver(c.cx, c.cy);
        if (pts.length >= 4) rivers.push(pts);
      }
    }

    const seaNames = ['镜海', '翡翠洋', '东岚海', '北溟'];
    const seaTargets = [[0.512, 0.475], [0.135, 0.875], [0.875, 0.56], [0.4, 0.07]];
    const seaLabels = seaTargets.map((t, idx) => {
      let best = null, bd = Infinity;
      for (const c of cells) {
        if (c.land || c.area < 240) continue;
        const d = Math.hypot(c.cx / W - t[0], c.cy / H - t[1]);
        if (d < bd) { bd = d; best = c; }
      }
      return { name: seaNames[idx], x: best ? clamp(best.cx, 70, W - 70) : t[0] * W, y: best ? clamp(best.cy, 60, H - 60) : t[1] * H };
    });

    const counters = [];
    const anchors = [
      [0, 565, 350, 'inf', 3, 0.82], [0, 455, 505, 'armor', 2, 0.66],
      [1, 880, 350, 'inf', 5, 0.86], [1, 920, 505, 'arty', 4, 0.72],
      [0, 640, 275, 'inf', 6, 0.9], [1, 760, 565, 'armor', 3, 0.58],
      [2, 655, 690, 'inf', 2, 0.74]
    ];
    for (const [owner, ax, ay, glyph, count, org] of anchors) {
      let best = null, bd = Infinity;
      for (const c of cells) {
        if (!c.land || c.owner !== owner || c.area < 80) continue;
        if (counters.some(ct => Math.hypot(ct.cx - c.cx, ct.cy - c.cy) < 76)) continue;
        const d = Math.hypot(c.cx - ax, c.cy - ay);
        if (d < bd) { bd = d; best = c; }
      }
      if (best) counters.push({ cx: best.cx, cy: best.cy, owner, glyph, count, org, cell: best.i });
    }

    const capA = cells[capitals[0]], capB = cells[capitals[1]];
    const dx = capB.cx - capA.cx, dy = capB.cy - capA.cy;
    const len = Math.hypot(dx, dy) || 1;
    const perp = { x: -dy / len, y: dx / len };
    const arrow = {
      start: { x: capA.cx + dx * 0.36 - perp.x * 6, y: capA.cy + dy * 0.36 - perp.y * 6 },
      ctrl: { x: capA.cx + dx * 0.61 - perp.x * 78, y: capA.cy + dy * 0.61 - perp.y * 78 },
      end: { x: capA.cx + dx * 0.82 - perp.x * 4, y: capA.cy + dy * 0.82 - perp.y * 4 }
    };
    const target = { x: capA.cx + dx * 0.58, y: capA.cy + dy * 0.58 };
    let battle = { x: target.x, y: target.y - 20 };
    let bd = Infinity;
    for (const e of frontEdges) {
      const mx = (e.p[0] + e.q[0]) / 2, my = (e.p[1] + e.q[1]) / 2;
      const d = Math.hypot(mx - target.x, my - target.y);
      if (d < bd) { bd = d; battle = { x: mx, y: my }; }
    }

    return {
      cells, capitals, counters, rivers, coastEdges, frontEdges, arrow, battle, seaLabels,
      landCount: cells.filter(c => c.land).length
    };
  }

  const WORLD = buildWorld();

  /* ------------------------------------------------------------------ *
   * 四套风格的场景配色与绘制语法
   * ------------------------------------------------------------------ */
  const SCENES = {
    atlas: {
      label: '鎏金参谋', anchor: [0.62, 0.52], focus: [860, 440],
      sea: ['#08232b', '#103a40', '#1b4a4d'], seaPattern: 'atlas',
      land: { 0: '#b0b27c', 1: '#839c6e', 2: '#b69767', 3: '#938676' },
      fillMode: 'wash', ownerColors: ['#2b7f8d', '#b25e42', '#8d9466'], ownerAlpha: 0.25,
      border: 'rgba(20,42,38,.62)', borderWidth: 1.05,
      coast: '#ebd197', coastGlow: 'rgba(232,199,134,.36)', coastWidth: 2.6,
      front: ['#eacb82', '#d77356'], frontInk: 'rgba(7,21,22,.86)', frontWidth: 7.2,
      river: 'rgba(70,139,150,.92)', riverWidth: 2.4,
      labelPlate: false, labelColors: ['#f6e8c8', '#ffe6c1', '#ebe1bf'],
      labelHalo: 'rgba(8,24,26,.82)', labelHaloWidth: 4.5,
      fontCountry: '600 21px Georgia,"Songti SC","SimSun",serif', countrySpacing: '2px',
      labelOffset: [[2, -38], [-4, -40], [0, 35]],
      seaLabelColor: 'rgba(226,204,156,.34)', fontSea: 'italic 21px Georgia,"Songti SC",serif',
      seaNames: ['镜 海', '翡 翠 洋', '东 岚 海', '北 溟'],
      counter: 'plaque', arrowStyle: 'gilt', arrowColor: '#e6c57b', arrowInk: '#0b2022',
      counterInk: ['#f8eed9', '#f8eed9', '#f8eed9'],
      compass: 'atlas', battleStyle: 'gilt', scan: false
    },
    midnight: {
      label: '午夜作战室', anchor: [0.61, 0.5], focus: [850, 450],
      sea: ['#020b12', '#061923', '#0a2732'], seaPattern: 'midnight',
      land: { 0: '#102a34', 1: '#13343b', 2: '#16313e', 3: '#1d3441' },
      fillMode: 'wash', ownerColors: ['#25bdd8', '#ffad4f', '#8d86c9'], ownerAlpha: 0.26,
      border: 'rgba(86,166,188,.23)', borderWidth: 0.8,
      coast: '#65dbe8', coastGlow: 'rgba(62,211,238,.55)', coastWidth: 1.9,
      front: ['#4ee2f4', '#ffb14b'], frontInk: 'rgba(1,9,14,.78)', frontWidth: 6.2,
      river: 'rgba(95,215,236,.6)', riverWidth: 1.9,
      labelPlate: false, labelColors: ['#e2f9fc', '#ffe3b8', '#d5d2f0'],
      labelHalo: 'rgba(2,12,19,.88)', labelHaloWidth: 4,
      fontCountry: '700 18px "Microsoft YaHei","Segoe UI",sans-serif', countrySpacing: '3px',
      labelOffset: [[104, 72], [0, -38], [0, 34]],
      seaLabelColor: 'rgba(109,210,231,.30)', fontSea: '600 13px "Bahnschrift","Consolas",monospace',
      seaNames: ['MIRROR SEA · 镜海', 'JADE OCEAN · 翡翠洋', 'EAST GALE · 东岚海', 'NORTH DEEP · 北溟'],
      counter: 'hud', arrowStyle: 'neon', arrowColor: '#58e2f3', arrowInk: '#041a22',
      counterInk: ['#defbff', '#ffe5bf', '#e8e5ff'],
      compass: 'midnight', battleStyle: 'midnight', scan: true
    },
    drafting: {
      label: '黄铜制图桌', anchor: [0.63, 0.5], focus: [860, 450],
      sea: ['#cfd7cb', '#dbe0d3', '#e7e4d6'], seaPattern: 'drafting',
      land: { 0: '#eee4c9', 1: '#d6d9bd', 2: '#dec7a1', 3: '#c3b59d' },
      fillMode: 'wash', ownerColors: ['#2c6883', '#a54735', '#917d40'], ownerAlpha: 0.19,
      border: 'rgba(35,56,70,.42)', borderWidth: 0.95,
      coast: '#244b60', coastGlow: 'rgba(46,86,106,.12)', coastWidth: 2.2,
      front: ['#245b78', '#a73f30'], frontInk: 'rgba(242,234,215,.9)', frontWidth: 6.6,
      river: 'rgba(45,94,120,.72)', riverWidth: 2.1,
      labelPlate: false, labelColors: ['#1d3f55', '#73281e', '#564c26'],
      labelHalo: 'rgba(244,237,219,.92)', labelHaloWidth: 5,
      fontCountry: '700 22px "Songti SC","SimSun",Georgia,serif', countrySpacing: '1.5px',
      labelOffset: [[0, -37], [0, -38], [0, 34]],
      seaLabelColor: 'rgba(39,75,95,.42)', fontSea: 'italic 20px Georgia,"Songti SC",serif',
      seaNames: ['镜 海', '翡 翠 洋', '东 岚 海', '北 溟'],
      counter: 'card', arrowStyle: 'pencil', arrowColor: '#9f3b2c', arrowInk: '#243b4b',
      counterInk: ['#1d3445', '#1d3545', '#1d3445'],
      compass: 'drafting', battleStyle: 'pencil', scan: false
    },
    bulletin: {
      label: '铁幕公报', anchor: [0.63, 0.48], focus: [850, 450],
      sea: ['#090b0b', '#101212', '#151616'], seaPattern: 'bulletin',
      fillMode: 'solid',
      land: { 0: '#d6c7a8', 1: '#a3392b', 2: '#c2b091', 3: '#8f7d65' },
      ownerColors: ['#b93327', '#d8c9aa', '#5b584f'], ownerAlpha: 1,
      terrainShade: ['rgba(255,244,220,.07)', 'rgba(0,0,0,.09)', 'rgba(0,0,0,.19)', 'rgba(0,0,0,.32)'],
      border: 'rgba(9,9,8,.86)', borderWidth: 1.35,
      coast: '#e8dbc1', coastGlow: 'rgba(210,62,46,.22)', coastWidth: 2.9,
      front: ['#c83a2c', '#eee1c5'], frontInk: '#090a09', frontWidth: 8.2,
      river: 'rgba(233,220,195,.58)', riverWidth: 2.2,
      labelPlate: true, labelColors: ['#f5ebd6', '#17130f', '#f5ebd6'],
      labelHalo: 'rgba(9,9,8,.9)', labelHaloWidth: 0,
      fontCountry: '900 22px Impact,"Arial Black","Microsoft YaHei",sans-serif', countrySpacing: '1.5px',
      labelOffset: [[9999, 9999], [0, -42], [0, 38]],
      seaLabelColor: 'rgba(233,219,193,.28)', fontSea: '900 15px Impact,"Arial Black",sans-serif',
      seaNames: ['MIRROR SEA · 镜海', 'JADE OCEAN · 翡翠洋', 'EAST GALE · 东岚海', 'NORTH DEEP · 北溟'],
      counter: 'stamp', arrowStyle: 'poster', arrowColor: '#eadcc0', arrowInk: '#0b0b0a',
      counterInk: ['#f5ecd9', '#191510', '#f5ecd9'],
      compass: 'bulletin', battleStyle: 'poster', scan: false
    }
  };
  const cfg = SCENES[STYLE] || SCENES.atlas;

  /* ------------------------------------------------------------------ *
   * 绘制基础助手
   * ------------------------------------------------------------------ */
  function polyPath(ctx, poly) {
    ctx.beginPath();
    for (let i = 0; i < poly.length; i++) {
      if (i === 0) ctx.moveTo(poly[i][0], poly[i][1]);
      else ctx.lineTo(poly[i][0], poly[i][1]);
    }
    ctx.closePath();
  }
  function chamferPath(ctx, x, y, w, h, cut) {
    ctx.beginPath();
    ctx.moveTo(x + cut, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h - cut);
    ctx.lineTo(x + w - cut, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x, y + cut);
    ctx.closePath();
  }
  function starPath(ctx, cx, cy, spikes, outer, inner, rot = 0) {
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outer : inner;
      const a = rot - Math.PI / 2 + i * Math.PI / spikes;
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
  function strokeEdges(ctx, edges, lineWidth, strokeStyle, glowColor, glowBlur) {
    ctx.save();
    ctx.lineWidth = lineWidth; ctx.strokeStyle = strokeStyle; ctx.lineCap = 'round';
    if (glowColor) { ctx.shadowColor = glowColor; ctx.shadowBlur = glowBlur || 12; }
    ctx.beginPath();
    for (const e of edges) {
      const p = Array.isArray(e) ? e[0] : e.p, q = Array.isArray(e) ? e[1] : e.q;
      ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
    }
    ctx.stroke();
    ctx.restore();
  }
  function quadraticPoint(p0, c, p1, t) {
    const u = 1 - t;
    return {
      x: u * u * p0.x + 2 * u * t * c.x + t * t * p1.x,
      y: u * u * p0.y + 2 * u * t * c.y + t * t * p1.y
    };
  }

  function paintSea(ctx, scene) {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, scene.sea[0]);
    grad.addColorStop(0.52, scene.sea[1]);
    grad.addColorStop(1, scene.sea[2]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    if (scene.seaPattern === 'atlas') {
      ctx.save();
      ctx.strokeStyle = 'rgba(222,195,135,.075)';
      ctx.lineWidth = 1;
      for (let x = 90; x < W; x += 110) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + 18, H); ctx.stroke(); }
      for (let y = 70; y < H; y += 96) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y - 9); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(237,214,160,.11)';
      for (let i = 0; i < 34; i++) {
        const x = 60 + hash2(i, 11) * (W - 120), y = 55 + hash2(i, 29) * (H - 110);
        if (fieldAt(x / W, y / H) > -0.05) continue;
        ctx.beginPath();
        ctx.moveTo(x - 8, y); ctx.quadraticCurveTo(x - 4, y - 3, x, y);
        ctx.quadraticCurveTo(x + 4, y + 3, x + 8, y); ctx.stroke();
      }
      ctx.restore();
    } else if (scene.seaPattern === 'midnight') {
      ctx.save();
      ctx.strokeStyle = 'rgba(93,205,229,.075)';
      ctx.lineWidth = 1;
      for (let x = 60; x < W; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 48; y < H; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(93,205,229,.13)';
      for (let x = 0; x < W; x += 180) for (let y = 0; y < H; y += 144) {
        ctx.beginPath(); ctx.moveTo(x - 5, y); ctx.lineTo(x + 5, y); ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 5); ctx.stroke();
      }
      ctx.restore();
    } else if (scene.seaPattern === 'drafting') {
      ctx.save();
      ctx.strokeStyle = 'rgba(50,93,116,.13)';
      ctx.lineWidth = 0.9;
      for (let x = 0; x < W; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 0; y < H; y += 60) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      ctx.strokeStyle = 'rgba(50,93,116,.23)';
      for (let x = 0; x < W; x += 240) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
      for (let y = 0; y < H; y += 240) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      ctx.fillStyle = 'rgba(44,82,103,.36)';
      ctx.font = '600 11px "Consolas","Courier New",monospace';
      for (let x = 240; x < W; x += 240) ctx.fillText(String(x), x + 6, 18);
      for (let y = 240; y < H; y += 240) ctx.fillText(String(y), 8, y - 6);
      ctx.restore();
    } else {
      ctx.save();
      ctx.strokeStyle = 'rgba(231,218,192,.06)';
      ctx.lineWidth = 1;
      for (let x = -H; x < W + H; x += 44) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + H, H); ctx.stroke(); }
      ctx.restore();
    }
  }

  function paintCoastHalo(ctx, scene) {
    if (!scene.coastGlow || !WORLD.coastEdges.length) return;
    if (scene.compass === 'atlas') {
      strokeEdges(ctx, WORLD.coastEdges, 26, rgba('#ead094', 0.05));
      strokeEdges(ctx, WORLD.coastEdges, 15, rgba('#ead094', 0.08));
      strokeEdges(ctx, WORLD.coastEdges, 7, rgba('#ead094', 0.12));
    } else if (scene.compass === 'midnight') {
      strokeEdges(ctx, WORLD.coastEdges, 13, 'rgba(52,196,224,.16)', scene.coastGlow, 18);
    } else if (scene.compass === 'drafting') {
      strokeEdges(ctx, WORLD.coastEdges, 19, 'rgba(52,94,116,.055)');
      strokeEdges(ctx, WORLD.coastEdges, 9, 'rgba(52,94,116,.08)');
    } else {
      strokeEdges(ctx, WORLD.coastEdges, 15, 'rgba(211,62,46,.11)', scene.coastGlow, 9);
    }
  }

  function paintLand(ctx, scene) {
    for (const c of WORLD.cells) {
      if (!c.land || !c.poly.length) continue;
      polyPath(ctx, c.poly);
      if (scene.fillMode === 'solid') {
        ctx.fillStyle = scene.ownerColors[c.owner];
        ctx.fill();
        ctx.fillStyle = scene.terrainShade[c.terrain];
        ctx.fill();
        ctx.fillStyle = c.noise > 0.5 ? 'rgba(255,244,222,.035)' : 'rgba(0,0,0,.045)';
        ctx.fill();
      } else {
        ctx.fillStyle = scene.land[c.terrain];
        ctx.fill();
        ctx.fillStyle = rgba(scene.ownerColors[c.owner], scene.ownerAlpha * (0.86 + c.noise * 0.28));
        ctx.fill();
        if (c.terrain === 3) {
          ctx.save(); polyPath(ctx, c.poly); ctx.clip();
          ctx.strokeStyle = scene.compass === 'drafting' ? 'rgba(55,78,90,.20)' : 'rgba(246,236,214,.15)';
          ctx.lineWidth = 1.1;
          const ang = -0.58 + c.noise * 0.24;
          for (let k = -2; k <= 2; k++) {
            const ox = c.cx + Math.cos(ang + Math.PI / 2) * k * 9, oy = c.cy + Math.sin(ang + Math.PI / 2) * k * 9;
            ctx.beginPath(); ctx.moveTo(ox - Math.cos(ang) * 22, oy - Math.sin(ang) * 22);
            ctx.lineTo(ox + Math.cos(ang) * 22, oy + Math.sin(ang) * 22); ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    // 省区边界
    ctx.save();
    ctx.strokeStyle = scene.border; ctx.lineWidth = scene.borderWidth; ctx.lineJoin = 'round';
    for (const c of WORLD.cells) {
      if (!c.land || !c.poly.length) continue;
      polyPath(ctx, c.poly); ctx.stroke();
    }
    ctx.restore();
  }

  function paintRivers(ctx, scene) {
    ctx.save();
    ctx.strokeStyle = scene.river; ctx.lineWidth = scene.riverWidth; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const pts of WORLD.rivers) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0], last[1]); ctx.stroke();
    }
    ctx.restore();
  }

  function paintFronts(ctx, scene) {
    ctx.save();
    ctx.lineCap = 'round';
    for (const e of WORLD.frontEdges) {
      const dx = e.q[0] - e.p[0], dy = e.q[1] - e.p[1];
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const off = scene.frontWidth * 0.27;
      ctx.strokeStyle = scene.frontInk; ctx.lineWidth = scene.frontWidth + 2.2;
      ctx.beginPath(); ctx.moveTo(e.p[0], e.p[1]); ctx.lineTo(e.q[0], e.q[1]); ctx.stroke();
      for (let side = 0; side < 2; side++) {
        const s = side === 0 ? 1 : -1;
        ctx.strokeStyle = scene.front[side]; ctx.lineWidth = scene.frontWidth * 0.44;
        ctx.beginPath();
        ctx.moveTo(e.p[0] + nx * off * s, e.p[1] + ny * off * s);
        ctx.lineTo(e.q[0] + nx * off * s, e.q[1] + ny * off * s);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function paintCountryLabels(ctx, scene) {
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let i = 0; i < WORLD.capitals.length; i++) {
      const cap = WORLD.cells[WORLD.capitals[i]];
      if (!cap) continue;
      const off = scene.labelOffset[i] || [0, -36];
      const x = cap.cx + off[0], y = cap.cy + off[1];
      if (scene.labelPlate) {
        ctx.save();
        ctx.translate(x, y); ctx.rotate(i === 1 ? 0.016 : i === 2 ? -0.01 : -0.012);
        ctx.font = scene.fontCountry;
        if ('letterSpacing' in ctx) ctx.letterSpacing = scene.countrySpacing;
        const w = ctx.measureText(FACTION_NAMES[i]).width + 30;
        ctx.fillStyle = '#0a0b0a'; ctx.fillRect(-w / 2 + 4, -16 + 4, w, 32);
        ctx.fillStyle = '#f1e5cd'; ctx.fillRect(-w / 2, -16, w, 32);
        ctx.fillStyle = i === 0 ? '#b93327' : i === 1 ? '#191510' : '#5b584f';
        ctx.fillRect(-w / 2, -16, 6, 32);
        ctx.fillStyle = '#14110d';
        ctx.fillText(FACTION_NAMES[i], 3, 1);
        ctx.restore();
      } else {
        ctx.font = scene.fontCountry;
        if ('letterSpacing' in ctx) ctx.letterSpacing = scene.countrySpacing;
        if (scene.labelHaloWidth > 0) {
          ctx.lineWidth = scene.labelHaloWidth; ctx.strokeStyle = scene.labelHalo; ctx.lineJoin = 'round';
          ctx.strokeText(FACTION_NAMES[i], x, y);
        }
        ctx.fillStyle = scene.labelColors[i];
        ctx.fillText(FACTION_NAMES[i], x, y);
      }
    }
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';

    // 首都标记
    for (let i = 0; i < WORLD.capitals.length; i++) {
      const cap = WORLD.cells[WORLD.capitals[i]];
      if (!cap) continue;
      ctx.save();
      ctx.translate(cap.cx, cap.cy);
      if (scene.compass === 'midnight') {
        ctx.strokeStyle = scene.labelColors[i]; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(0, 0, 6.5, 0, TAU); ctx.stroke();
        ctx.fillStyle = scene.labelColors[i]; ctx.beginPath(); ctx.arc(0, 0, 2, 0, TAU); ctx.fill();
      } else if (scene.compass === 'drafting') {
        ctx.fillStyle = '#f5eedf'; ctx.strokeStyle = scene.labelColors[i]; ctx.lineWidth = 1.8;
        starPath(ctx, 0, 0, 5, 7.5, 3.2); ctx.fill(); ctx.stroke();
      } else if (scene.compass === 'bulletin') {
        ctx.fillStyle = '#0b0c0b'; ctx.beginPath(); ctx.arc(0, 0, 10, 0, TAU); ctx.fill();
        ctx.fillStyle = i === 1 ? '#d9caab' : '#f1e5ce'; ctx.beginPath(); ctx.arc(0, 0, 5.5, 0, TAU); ctx.fill();
      } else {
        ctx.fillStyle = '#102527'; ctx.strokeStyle = scene.coast; ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(0, 0, 6.2, 0, TAU); ctx.fill(); ctx.stroke();
        ctx.fillStyle = scene.coast; ctx.beginPath(); ctx.arc(0, 0, 2.1, 0, TAU); ctx.fill();
      }
      ctx.restore();
    }

    // 海域名称
    ctx.font = scene.fontSea;
    ctx.fillStyle = scene.seaLabelColor;
    if ('letterSpacing' in ctx) ctx.letterSpacing = scene.compass === 'midnight' || scene.compass === 'bulletin' ? '1.5px' : '4px';
    for (const s of WORLD.seaLabels) ctx.fillText(s.name, s.x, s.y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.restore();
  }

  function paintCompass(ctx, scene) {
    ctx.save();
    const x = 1318, y = 772;
    if (scene.compass === 'atlas') {
      ctx.translate(x, y); ctx.strokeStyle = 'rgba(234,207,150,.62)'; ctx.fillStyle = 'rgba(234,207,150,.7)';
      ctx.lineWidth = 1.2;
      for (const r of [50, 42, 25]) { ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke(); }
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        ctx.save(); ctx.rotate(a);
        ctx.beginPath(); ctx.moveTo(0, -46); ctx.lineTo(6, -8); ctx.lineTo(0, 0); ctx.lineTo(-6, -8); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = 'rgba(11,31,33,.92)'; ctx.beginPath(); ctx.arc(0, 0, 9, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(234,207,150,.82)'; ctx.font = '600 13px Georgia,serif'; ctx.textAlign = 'center'; ctx.fillText('N', 0, -58);
    } else if (scene.compass === 'midnight') {
      ctx.translate(x, y); ctx.strokeStyle = 'rgba(108,224,240,.45)'; ctx.lineWidth = 1;
      for (const r of [44, 24]) { ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(-58, 0); ctx.lineTo(58, 0); ctx.moveTo(0, -58); ctx.lineTo(0, 58); ctx.stroke();
      ctx.setLineDash([3, 5]); ctx.beginPath(); ctx.arc(0, 0, 32, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(108,224,240,.85)'; ctx.beginPath(); ctx.moveTo(0, -44); ctx.lineTo(7, 0); ctx.lineTo(0, 44); ctx.lineTo(-7, 0); ctx.closePath(); ctx.stroke();
      ctx.fillStyle = 'rgba(108,224,240,.8)'; ctx.font = '600 10px "Consolas",monospace'; ctx.textAlign = 'center';
      ctx.fillText('N / 00', 0, -64);
    } else if (scene.compass === 'drafting') {
      ctx.translate(x, y);
      ctx.strokeStyle = 'rgba(35,65,83,.62)'; ctx.fillStyle = 'rgba(35,65,83,.7)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(0, 0, 42, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 34, 0, TAU); ctx.stroke();
      for (let i = 0; i < 16; i++) {
        const a = i * TAU / 16, r0 = i % 2 ? 37 : 33, r1 = 42;
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); ctx.stroke();
      }
      ctx.save(); ctx.rotate(-Math.PI / 4);
      ctx.beginPath(); ctx.moveTo(0, -31); ctx.lineTo(5, 0); ctx.lineTo(0, 31); ctx.lineTo(-5, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.font = '700 12px Georgia,serif'; ctx.textAlign = 'center'; ctx.fillText('N', 0, -52);
      // 比例尺
      ctx.translate(-190, 50); ctx.strokeStyle = 'rgba(35,65,83,.7)'; ctx.fillStyle = 'rgba(35,65,83,.8)'; ctx.lineWidth = 1.1;
      for (let i = 0; i < 5; i++) {
        if (i % 2 === 0) ctx.fillRect(i * 24, 0, 24, 5);
        else { ctx.strokeRect(i * 24, 0, 24, 5); }
      }
      ctx.font = '600 10px "Consolas",monospace'; ctx.textAlign = 'left'; ctx.fillText('0', 0, -8); ctx.fillText('200 公里', 90, 20);
    } else {
      ctx.translate(x, y); ctx.strokeStyle = 'rgba(232,218,191,.55)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(0, 0, 46, 0, TAU); ctx.stroke();
      ctx.fillStyle = 'rgba(201,58,44,.9)'; starPath(ctx, 0, 0, 8, 40, 14, 0.15); ctx.fill();
      ctx.fillStyle = 'rgba(233,220,195,.9)'; starPath(ctx, 0, 0, 8, 23, 9, 0.15 + Math.PI / 8); ctx.fill();
      ctx.fillStyle = '#090a09'; ctx.beginPath(); ctx.arc(0, 0, 7, 0, TAU); ctx.fill();
      ctx.fillStyle = 'rgba(233,220,195,.78)'; ctx.font = '900 14px Impact,"Arial Black",sans-serif'; ctx.textAlign = 'center'; ctx.fillText('N / 01', 0, -59);
    }
    ctx.restore();
  }

  function paintBase(bctx, scene) {
    paintSea(bctx, scene);
    paintCoastHalo(bctx, scene);
    paintLand(bctx, scene);
    strokeEdges(bctx, WORLD.coastEdges, scene.coastWidth, scene.coast, scene.compass === 'midnight' ? scene.coastGlow : null, scene.compass === 'midnight' ? 10 : 0);
    paintRivers(bctx, scene);
    paintFronts(bctx, scene);
    paintCountryLabels(bctx, scene);
    paintCompass(bctx, scene);
  }

  /* ------------------------------------------------------------------ *
   * 动态/叠加层：箭头、战斗标记、兵牌
   * ------------------------------------------------------------------ */
  function drawArrowHead(ctx, tip, dir, len, half, fill, ink, inkWidth) {
    const px = -dir.y, py = dir.x;
    const bx = tip.x - dir.x * len, by = tip.y - dir.y * len;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(bx + px * half, by + py * half);
    ctx.lineTo(bx - px * half, by - py * half);
    ctx.closePath();
    ctx.fillStyle = fill; ctx.fill();
    if (inkWidth > 0) { ctx.strokeStyle = ink; ctx.lineWidth = inkWidth; ctx.lineJoin = 'round'; ctx.stroke(); }
    ctx.restore();
  }

  function drawArrow(ctx, scene, t) {
    const a = WORLD.arrow;
    const p0 = a.start, c = a.ctrl, p1 = a.end;
    const dirLen = Math.hypot(p1.x - c.x, p1.y - c.y) || 1;
    const dir = { x: (p1.x - c.x) / dirLen, y: (p1.y - c.y) / dirLen };
    const trace = () => { ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.quadraticCurveTo(c.x, c.y, p1.x, p1.y); };
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';

    if (scene.arrowStyle === 'gilt') {
      ctx.save();
      trace(); ctx.strokeStyle = 'rgba(4,15,16,.45)'; ctx.lineWidth = 18; ctx.stroke();
      trace(); ctx.strokeStyle = scene.arrowColor; ctx.lineWidth = 10; ctx.stroke();
      ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(255,246,220,.85)'; ctx.lineWidth = 2; ctx.setLineDash([11, 13]); ctx.lineDashOffset = -t * 28; ctx.stroke();
      ctx.setLineDash([]);
      drawArrowHead(ctx, p1, dir, 36, 21, scene.arrowColor, scene.arrowInk, 2.2);
      ctx.restore();
      const tail = quadraticPoint(p0, c, p1, 0.04);
      ctx.fillStyle = rgba('#0b2022', 0.85); ctx.strokeStyle = scene.arrowColor; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(tail.x, tail.y, 7, 0, TAU); ctx.fill(); ctx.stroke();
    } else if (scene.arrowStyle === 'neon') {
      ctx.save();
      ctx.shadowColor = scene.arrowColor; ctx.shadowBlur = 16 + Math.sin(t * 2) * 3;
      trace(); ctx.strokeStyle = 'rgba(62,206,232,.35)'; ctx.lineWidth = 12; ctx.stroke();
      trace(); ctx.strokeStyle = scene.arrowColor; ctx.lineWidth = 4.4; ctx.stroke();
      ctx.shadowBlur = 0;
      trace(); ctx.strokeStyle = 'rgba(235,253,255,.95)'; ctx.lineWidth = 1.5; ctx.setLineDash([13, 10]); ctx.lineDashOffset = -t * 40; ctx.stroke();
      ctx.setLineDash([]);
      drawArrowHead(ctx, p1, dir, 32, 17, scene.arrowColor, scene.arrowInk, 1.2);
      ctx.fillStyle = '#dffbff'; ctx.beginPath(); ctx.arc(p0.x, p0.y, 4.5, 0, TAU); ctx.fill();
      ctx.restore();
    } else if (scene.arrowStyle === 'pencil') {
      ctx.save();
      trace(); ctx.strokeStyle = 'rgba(37,55,67,.16)'; ctx.lineWidth = 9; ctx.stroke();
      trace(); ctx.strokeStyle = 'rgba(31,60,79,.34)'; ctx.lineWidth = 6.4; ctx.translate(1.6, 1.8); ctx.stroke(); ctx.translate(-1.6, -1.8);
      trace(); ctx.strokeStyle = scene.arrowColor; ctx.lineWidth = 5.4; ctx.stroke();
      trace(); ctx.strokeStyle = 'rgba(157,58,43,.55)'; ctx.lineWidth = 1.2; ctx.setLineDash([9, 7]); ctx.lineDashOffset = -t * 8; ctx.stroke();
      ctx.setLineDash([]);
      drawArrowHead(ctx, p1, dir, 34, 19, 'rgba(247,239,223,.6)', scene.arrowColor, 3.4);
      ctx.restore();
    } else {
      ctx.save();
      ctx.lineJoin = 'miter';
      trace(); ctx.strokeStyle = scene.arrowInk; ctx.lineWidth = 28; ctx.stroke();
      trace(); ctx.strokeStyle = scene.arrowColor; ctx.lineWidth = 17; ctx.stroke();
      trace(); ctx.strokeStyle = 'rgba(185,51,39,.88)'; ctx.lineWidth = 4; ctx.stroke();
      drawArrowHead(ctx, p1, dir, 50, 31, scene.arrowColor, scene.arrowInk, 5);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawBattle(ctx, scene, t) {
    const b = WORLD.battle;
    const pulse = 1 + Math.sin(t * 2.1) * 0.05;
    ctx.save();
    ctx.translate(b.x, b.y);
    if (scene.battleStyle === 'gilt') {
      ctx.lineWidth = 1.4; ctx.strokeStyle = 'rgba(236,210,154,.72)';
      ctx.beginPath(); ctx.arc(0, 0, 30 * pulse, 0, TAU); ctx.stroke();
      ctx.setLineDash([4, 5]); ctx.beginPath(); ctx.arc(0, 0, 36 * pulse, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#f2d28b'; ctx.strokeStyle = '#0e2325'; ctx.lineWidth = 2;
      starPath(ctx, 0, 0, 8, 19 * pulse, 7.5, Math.PI / 8); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#0e2325'; ctx.beginPath(); ctx.arc(0, 0, 4.4, 0, TAU); ctx.fill();
    } else if (scene.battleStyle === 'midnight') {
      ctx.shadowColor = '#57e3f5'; ctx.shadowBlur = 16;
      ctx.strokeStyle = '#8af0fb'; ctx.lineWidth = 1.8; ctx.rotate(Math.PI / 4);
      ctx.strokeRect(-14 * pulse, -14 * pulse, 28 * pulse, 28 * pulse);
      ctx.rotate(-Math.PI / 4);
      ctx.strokeStyle = 'rgba(255,177,75,.9)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-7, -7); ctx.lineTo(7, 7); ctx.moveTo(7, -7); ctx.lineTo(-7, 7); ctx.stroke();
      ctx.rotate(Math.PI / 4);
      ctx.strokeStyle = 'rgba(99,221,238,.42)'; ctx.lineWidth = 1;
      ctx.strokeRect(-24 * pulse, -24 * pulse, 48 * pulse, 48 * pulse);
    } else if (scene.battleStyle === 'pencil') {
      ctx.rotate(-0.12);
      ctx.strokeStyle = '#a03a2b'; ctx.fillStyle = 'rgba(247,237,216,.6)'; ctx.lineWidth = 2.1; ctx.lineJoin = 'round';
      starPath(ctx, 0, 0, 10, 21 * pulse, 11, 0.06); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#223a4d'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-7, -7); ctx.lineTo(7, 7); ctx.moveTo(7, -7); ctx.lineTo(-7, 7); ctx.stroke();
    } else {
      ctx.rotate(-0.08);
      ctx.fillStyle = '#090a09'; starPath(ctx, 3, 4, 12, 32 * pulse, 14, 0.2); ctx.fill();
      ctx.fillStyle = '#c6382b'; starPath(ctx, 0, 0, 12, 30 * pulse, 13, 0.2); ctx.fill();
      ctx.strokeStyle = '#090a09'; ctx.lineWidth = 2.4; ctx.stroke();
      ctx.fillStyle = '#efe2c8'; starPath(ctx, 0, 0, 8, 15 * pulse, 6.5, 0.2); ctx.fill();
      ctx.fillStyle = '#11100d'; ctx.beginPath(); ctx.arc(0, 0, 3.2, 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  function drawGlyph(ctx, kind, size, color) {
    const s = size / 2;
    ctx.save();
    ctx.strokeStyle = color; ctx.fillStyle = color;
    ctx.lineWidth = Math.max(1.35, s * 0.16); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (kind === 'inf') {
      ctx.strokeRect(-s * 0.82, -s * 0.88, s * 1.64, s * 1.76);
      ctx.beginPath();
      ctx.moveTo(-s * 0.82, -s * 0.88); ctx.lineTo(s * 0.82, s * 0.88);
      ctx.moveTo(s * 0.82, -s * 0.88); ctx.lineTo(-s * 0.82, s * 0.88);
      ctx.stroke();
    } else if (kind === 'armor') {
      ctx.beginPath(); ctx.ellipse(0, 0, s * 0.92, s * 0.56, 0, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-s * 0.36, 0); ctx.lineTo(s * 0.36, 0); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, s * 0.16, 0, TAU); ctx.fill();
    } else if (kind === 'arty') {
      ctx.beginPath(); ctx.arc(0, s * 0.25, s * 0.34, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.moveTo(0, s * 0.1); ctx.lineTo(s * 0.82, -s * 0.72); ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(-s * 0.7, -s * 0.65); ctx.lineTo(s * 0.3, 0); ctx.lineTo(-s * 0.7, s * 0.65);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-s * 0.05, -s * 0.65); ctx.lineTo(s * 0.95, 0); ctx.lineTo(-s * 0.05, s * 0.65);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawCounter(ctx, scene, ct, index, t) {
    const ownerColor = scene.ownerColors[ct.owner];
    const ink = scene.counterInk[ct.owner];
    ctx.save();
    ctx.translate(ct.cx, ct.cy);

    if (scene.counter === 'plaque') {
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
      chamferPath(ctx, -23, -15, 46, 30, 6); ctx.fillStyle = 'rgba(8,24,26,.94)'; ctx.fill();
      ctx.restore();
      chamferPath(ctx, -23, -15, 46, 30, 6); ctx.strokeStyle = '#d8b56c'; ctx.lineWidth = 1.35; ctx.stroke();
      ctx.fillStyle = ownerColor; ctx.fillRect(-20, -11, 3.5, 22);
      ctx.save(); ctx.translate(-10, 0); drawGlyph(ctx, ct.glyph, 16, '#f3e8d2'); ctx.restore();
      ctx.fillStyle = '#f8eed9'; ctx.font = '700 16px Georgia,serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(String(ct.count), 19, 0);
      ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.fillRect(-15, 9.5, 33, 2.2);
      ctx.fillStyle = ownerColor; ctx.fillRect(-15, 9.5, 33 * ct.org, 2.2);
    } else if (scene.counter === 'hud') {
      ctx.save();
      ctx.shadowColor = ownerColor; ctx.shadowBlur = 9;
      ctx.fillStyle = 'rgba(4,19,28,.86)'; ctx.fillRect(-24, -15, 48, 30);
      ctx.strokeStyle = ownerColor; ctx.lineWidth = 1.15; ctx.strokeRect(-24, -15, 48, 30);
      ctx.restore();
      ctx.strokeStyle = ownerColor; ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-24, -8); ctx.lineTo(-24, -15); ctx.lineTo(-17, -15);
      ctx.moveTo(24, 8); ctx.lineTo(24, 15); ctx.lineTo(17, 15);
      ctx.stroke();
      ctx.globalAlpha = 0.92;
      ctx.save(); ctx.translate(-9, -1); ctx.globalAlpha = 1; drawGlyph(ctx, ct.glyph, 15, ownerColor); ctx.restore();
      ctx.fillStyle = ink; ctx.font = '700 16px "Bahnschrift","Segoe UI",sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(String(ct.count), 20, 0);
      ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.fillRect(-17, 10, 34, 2); ctx.fillStyle = ownerColor; ctx.fillRect(-17, 10, 34 * ct.org, 2);
    } else if (scene.counter === 'card') {
      ctx.save();
      ctx.rotate((index % 3 - 1) * 0.025 + (index === 3 ? -0.035 : 0));
      ctx.fillStyle = 'rgba(37,54,67,.25)'; ctx.fillRect(-21, -11, 46, 30);
      ctx.fillStyle = '#f6eedc'; ctx.fillRect(-23, -14, 46, 29);
      ctx.strokeStyle = '#263d4f'; ctx.lineWidth = 1.4; ctx.strokeRect(-23, -14, 46, 29);
      ctx.fillStyle = ownerColor; ctx.fillRect(-23, -14, 4, 29);
      ctx.strokeStyle = 'rgba(38,61,79,.35)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(-12, -6); ctx.lineTo(-12, 6); ctx.stroke();
      ctx.save(); ctx.translate(-4, 0); drawGlyph(ctx, ct.glyph, 15, ink); ctx.restore();
      ctx.fillStyle = ink; ctx.font = '700 16px Georgia,serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle'; ctx.fillText(String(ct.count), 19, -1);
      ctx.fillStyle = 'rgba(38,61,79,.18)'; ctx.fillRect(-14, 8, 32, 2.1);
      ctx.fillStyle = ownerColor; ctx.fillRect(-14, 8, 32 * ct.org, 2.1);
      ctx.restore();
    } else {
      ctx.save();
      ctx.rotate((index % 2 ? 1 : -1) * 0.018);
      ctx.fillStyle = '#090a09'; ctx.fillRect(-20, -12, 45, 29);
      ctx.fillStyle = ownerColor; ctx.fillRect(-23, -15, 45, 29);
      ctx.strokeStyle = '#090a09'; ctx.lineWidth = 2; ctx.strokeRect(-23, -15, 45, 29);
      ctx.fillStyle = 'rgba(235,222,197,.16)'; ctx.fillRect(-23, 8, 45, 2.4); ctx.fillStyle = ink; ctx.fillRect(-23, 8.3, 45 * ct.org, 2.2);
      ctx.save(); ctx.translate(-5, 0); drawGlyph(ctx, ct.glyph, 15, ink); ctx.restore();
      ctx.fillStyle = ink; ctx.font = '900 18px Impact,"Arial Black",sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
      ctx.fillText(String(ct.count), 19, -1);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawOverlay(ctx, scene, t) {
    drawArrow(ctx, scene, t);
    drawBattle(ctx, scene, t);
    WORLD.counters.forEach((ct, i) => drawCounter(ctx, scene, ct, i, t));
  }

  /* ------------------------------------------------------------------ *
   * 场景引擎：离屏底图 + 视角裁切 + 按需动画
   * ------------------------------------------------------------------ */
  const initialReduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const motion = { reduced: initialReduced, running: false, raf: 0 };

  function createScene() {
    const canvas = document.getElementById('scene');
    if (!canvas) return { start() {}, stop() {}, redraw() {}, resize() {} };
    const ctx = canvas.getContext('2d');
    const base = document.createElement('canvas');
    base.width = 1920; base.height = 1200;
    const bctx = base.getContext('2d');
    bctx.scale(1920 / W, 1920 / W);
    paintBase(bctx, cfg);

    let vw = 0, vh = 0, dpr = 1, view = null, rafId = 0, running = false;

    function computeView() {
      vw = window.innerWidth; vh = window.innerHeight;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const scale = Math.max(vw / W, vh / H) * 1.12;
      let dx = vw * cfg.anchor[0] - cfg.focus[0] * scale;
      let dy = vh * cfg.anchor[1] - cfg.focus[1] * scale;
      dx = clamp(dx, vw - W * scale, 0);
      dy = clamp(dy, vh - H * scale, 0);
      view = { scale, dx, dy };
      canvas.width = Math.round(vw * dpr); canvas.height = Math.round(vh * dpr);
    }

    function resize() {
      computeView();
      if (!running) render(performance.now());
    }

    function render(now) {
      if (!view) computeView();
      if (!canvas.width || !canvas.height) return;
      const t = (now || 0) / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, vw, vh);
      ctx.drawImage(base, view.dx, view.dy, W * view.scale, H * view.scale);
      ctx.save();
      ctx.translate(view.dx, view.dy);
      ctx.scale(view.scale, view.scale);
      drawOverlay(ctx, cfg, motion.reduced ? 0 : t);
      ctx.restore();
    }

    function loop(now) {
      if (!running) return;
      if (!document.hidden) render(now);
      rafId = requestAnimationFrame(loop);
    }
    function start() {
      if (motion.reduced || running) return;
      running = true; motion.running = true;
      rafId = requestAnimationFrame(loop);
    }
    function stop() {
      running = false; motion.running = false;
      cancelAnimationFrame(rafId);
    }

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && running) { cancelAnimationFrame(rafId); rafId = requestAnimationFrame(loop); }
    });
    resize();
    return { start, stop, redraw: () => render(performance.now()), resize };
  }

  const scene = createScene();

  /* ------------------------------------------------------------------ *
   * 预览交互：世界设定、继续、样本图鉴、显示设置
   * 仅为选型服务的界面演示；不改地图、不写存档、不启动真实模拟
   * ------------------------------------------------------------------ */
  const SIZES = {
    small: { label: '小型战区', provinces: 72, min: 4, max: 6, tier: '一隅争霸' },
    standard: { label: '标准地区', provinces: 144, min: 6, max: 10, tier: '诸国并立' },
    large: { label: '大型大陆', provinces: 360, min: 10, max: 16, tier: '原巨型规模 · 广域大陆' },
    huge: { label: '巨型世界', provinces: 600, min: 16, max: 24, tier: '多大陆重洋 · 特大型世界', multiContinent: true }
  };
  const LANDFORMS = { continent: '大陆与内海', coast: '破碎海岸', islands: '群岛湾流' };
  const RESOURCES = { lean: '匮乏', standard: '标准', rich: '丰沛' };
  const DIFFICULTY = { cadet: '见习参谋', balanced: '均衡局势', hardened: '铁血危局' };
  const setup = { size: 'standard', factions: 8, land: 'continent', resource: 'standard', difficulty: 'balanced', seed: 'HL-0714' };
  const defaults = { reduced: initialReduced, compact: false, contrast: false };
  const prefs = { ...defaults };

  function setupSummary() {
    const sz = SIZES[setup.size];
    return `${sz.label} · 约 ${sz.provinces} 省区 · ${setup.factions} 势力${sz.multiContinent ? ' · 多大陆重洋' : ''} · ${LANDFORMS[setup.land]} · 资源${RESOURCES[setup.resource]} · ${DIFFICULTY[setup.difficulty]}`;
  }
  function updateSceneMeta() {
    for (const el of document.querySelectorAll('[data-scene-meta]')) el.textContent = setupSummary();
    for (const el of document.querySelectorAll('[data-scene-seed]')) el.textContent = setup.seed || '随机';
  }

  function applyPrefs() {
    body.classList.toggle('is-reduced', prefs.reduced);
    body.classList.toggle('is-compact', prefs.compact);
    body.classList.toggle('is-contrast', prefs.contrast);
    motion.reduced = prefs.reduced;
    if (prefs.reduced) { scene.stop(); scene.redraw(); }
    else scene.start();
  }

  const toast = document.createElement('div');
  toast.className = 'preview-toast';
  toast.id = 'previewToast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');
  toast.hidden = true;
  document.body.appendChild(toast);
  let toastTimer = 0;
  function showToast(text) {
    toast.textContent = text;
    toast.hidden = false;
    requestAnimationFrame(() => toast.classList.add('is-visible'));
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.classList.remove('is-visible');
      window.setTimeout(() => { toast.hidden = true; }, 220);
    }, 3200);
  }

  const scrim = document.createElement('div');
  scrim.className = 'sheet-scrim';
  scrim.hidden = true;
  scrim.setAttribute('data-close-sheet', '');
  const sheet = document.createElement('aside');
  sheet.className = 'sheet';
  sheet.id = 'previewSheet';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-labelledby', 'sheetTitle');
  sheet.hidden = true;
  sheet.innerHTML = `
    <header class="sheet-head">
      <div class="sheet-heading"><span class="sheet-kicker" id="sheetKicker"></span><h2 id="sheetTitle"></h2></div>
      <button class="sheet-close" type="button" data-close-sheet aria-label="关闭面板">×</button>
    </header>
    <div class="sheet-body" id="sheetBody"></div>
    <footer class="sheet-foot" id="sheetFoot"></footer>`;
  document.body.append(scrim, sheet);
  const sheetKicker = sheet.querySelector('#sheetKicker');
  const sheetTitle = sheet.querySelector('#sheetTitle');
  const sheetBody = sheet.querySelector('#sheetBody');
  const sheetFoot = sheet.querySelector('#sheetFoot');
  let sheetMode = '', lastTrigger = null;

  function optButton(kind, value, current, title, main, sub) {
    return `<button type="button" class="opt" data-${kind}="${value}" aria-pressed="${current === value}"><b>${title}</b><span>${main}</span><small>${sub}</small></button>`;
  }

  function worldSetupMarkup(kind) {
    const sz = SIZES[setup.size];
    const isNew = kind === 'new';
    const heading = isNew ? '新战役：生成你的地区大世界' : '世界设定：在开局前决定世界形状';
    const kicker = isNew ? 'NEW CAMPAIGN' : 'WORLD SETUP';
    return {
      kicker, title: heading,
      body: `
        <p class="sheet-lead">${isNew
          ? '世界规模、势力数量、大陆形态与难度都由你在开局前决定。确认风格后，这里会生成可检查的真实省区世界，再选择你要执掌的势力。'
          : '这里是开局参数的风格化样式样本：所有选项均可切换，并即时汇总为一张“世界蓝图”。正式版本的改动将进入真实世界生成。'}</p>
        <div class="field-group">
          <div class="field-head"><h3>世界规模</h3><span>省区与势力范围随规模变化</span></div>
          <div class="opt-grid opt-four">
            ${optButton('size', 'small', setup.size, '小型战区', '约 72 省区', '势力 4–6 · 一隅争霸')}
            ${optButton('size', 'standard', setup.size, '标准地区', '约 144 省区', '势力 6–10 · 诸国并立')}
            ${optButton('size', 'large', setup.size, '大型大陆', '约 360 省区', '势力 10–16 · 原巨型规模')}
            ${optButton('size', 'huge', setup.size, '巨型世界', '约 600 省区', '势力 16–24 · 多大陆重洋')}
          </div>
        </div>
        <div class="field-grid">
          <div class="field-group">
            <label class="field-head" for="setupFactions"><h3>势力数量</h3><span id="factionsOut">${setup.factions} 个势力</span></label>
            <input id="setupFactions" class="range" type="range" min="${sz.min}" max="${sz.max}" step="1" value="${setup.factions}" aria-label="势力数量">
            <div class="range-ends"><span>${sz.min} 个</span><span>${sz.max} 个</span></div>
          </div>
          <div class="field-group">
            <label class="field-head" for="setupSeed"><h3>世界种子</h3><span>决定地图与势力分布</span></label>
            <input id="setupSeed" class="text-input" type="text" maxlength="24" value="${escapeHtml(setup.seed)}" placeholder="留空则随机" autocomplete="off" spellcheck="false">
          </div>
        </div>
        <div class="field-group">
          <div class="field-head"><h3>大陆形态</h3><span id="landNote">决定陆块、海岸与通道</span></div>
          <div class="opt-grid opt-three">
            ${optButton('land', 'continent', setup.land, '大陆与内海', '完整大陆', '内海切开战线')}
            ${optButton('land', 'coast', setup.land, '破碎海岸', '半岛纵深', '长海岸与峡湾')}
            ${optButton('land', 'islands', setup.land, '群岛湾流', '多岛陆桥', '跳岛与海权要冲')}
          </div>
        </div>
        <div class="field-grid">
          <div class="field-group">
            <div class="field-head"><h3>资源丰度</h3><span>影响省区产出</span></div>
            <div class="opt-grid opt-three compact-opts">
              ${optButton('resource', 'lean', setup.resource, '匮乏', '资源紧张', '精打细算')}
              ${optButton('resource', 'standard', setup.resource, '标准', '均衡产出', '推荐起点')}
              ${optButton('resource', 'rich', setup.resource, '丰沛', '资源充足', '大工业战')}
            </div>
          </div>
          <div class="field-group">
            <div class="field-head"><h3>难度</h3><span>只改 AI 参数与显式修正</span></div>
            <div class="opt-grid opt-three compact-opts">
              ${optButton('difficulty', 'cadet', setup.difficulty, '见习参谋', '宽松节奏', '熟悉系统')}
              ${optButton('difficulty', 'balanced', setup.difficulty, '均衡局势', '标准对抗', '推荐开局')}
              ${optButton('difficulty', 'hardened', setup.difficulty, '铁血危局', '强硬对手', '承压推演')}
            </div>
          </div>
        </div>
        <div class="summary-strip" aria-live="polite">
          <span>当前蓝图</span><strong data-summary>${setupSummary()}</strong>
        </div>
        <div class="gen-result" data-gen-result hidden>
          <b>世界蓝图（预览示意）</b>
          <p>种子 <strong data-result="seed"></strong> · <span data-result="summary"></span></p>
          <small>正式版本将按此生成省区、地形、资源与势力首都；预览页不生成真实世界，也不保存设置。</small>
        </div>
        <p class="fine-print">风格预览：以上控件只演示布局与反馈，不运行世界生成算法。正式生成、校验与国家选择在风格确认后的阶段实现。</p>`,
      foot: `
        <button class="btn btn-ghost" type="button" data-close-sheet>返回</button>
        <button class="btn btn-primary" type="button" data-action="generate-world">${isNew ? '按此蓝图生成 · 预览示意' : '生成世界蓝图 · 预览示意'}</button>`
    };
  }

  function sheetMarkup(kind) {
    if (kind === 'new' || kind === 'world') return worldSetupMarkup(kind);
    if (kind === 'continue') {
      return {
        kicker: 'CAMPAIGN LEDGER', title: '继续上次推演',
        body: `
          <div class="campaign-card">
            <div class="campaign-top"><span class="tag-pill">示例存档</span><span class="campaign-date">第 47 日 · 06:00</span></div>
            <h3>阿斯特兰王国</h3>
            <p>标准地区 · 8 个势力 · 大陆与内海 · 均衡局势</p>
            <div class="campaign-grid">
              <div><span>控制省区</span><b>38 / 144</b></div>
              <div><span>师数量</span><b>14</b></div>
              <div><span>战争支持</span><b>68%</b></div>
            </div>
          </div>
          <div class="meter-list">
            <div class="meter-row"><div><span>西线进攻计划准备度</span><b>74%</b></div><div class="meter"><i style="width:74%"></i></div></div>
            <div class="meter-row"><div><span>军工产线效率</span><b>56%</b></div><div class="meter"><i style="width:56%"></i></div></div>
            <div class="meter-row"><div><span>补给网络完整度</span><b>82%</b></div><div class="meter"><i style="width:82%"></i></div></div>
          </div>
          <p class="fine-print">以上为风格演示数据，不代表正式存档。预览页不会读取或写入任何存档。</p>`,
        foot: `
          <button class="btn btn-ghost" type="button" data-close-sheet>返回</button>
          <button class="btn btn-primary" type="button" data-action="demo-continue">继续推演 · 预览演示</button>`
      };
    }
    if (kind === 'codex') {
      return {
        kicker: 'STYLE SPECIMEN', title: '军政图鉴 · 组件样本',
        body: `
          <p class="sheet-lead">同一套信息结构，在选定风格下会呈现不同的材质、层级与强调方式。下列均为演示样本。</p>
          <div class="codex-grid">
            <section class="codex-card">
              <span class="codex-kicker">势力铭牌 · FACTIONS</span>
              <div class="faction-line"><span class="flag flag-a" aria-hidden="true">阿</span><div><b>阿斯特兰王国</b><small>议会共和 · 工业动员 42%</small></div></div>
              <div class="faction-line"><span class="flag flag-b" aria-hidden="true">瑟</span><div><b>瑟兰共同体</b><small>革新联合 · 边境摩擦</small></div></div>
              <div class="faction-line"><span class="flag flag-c" aria-hidden="true">奥</span><div><b>奥兰公国</b><small>王权保守 · 武装中立</small></div></div>
            </section>
            <section class="codex-card">
              <span class="codex-kicker">读数与进度 · READOUT</span>
              <div class="meter-row"><div><span>战争支持</span><b>68%</b></div><div class="meter"><i style="width:68%"></i></div></div>
              <div class="meter-row"><div><span>计划准备</span><b>74%</b></div><div class="meter"><i style="width:74%"></i></div></div>
              <div class="meter-row"><div><span>补给状态</span><b>46%</b></div><div class="meter"><i style="width:46%"></i></div></div>
            </section>
          </div>
          <div class="codex-states">
            <button class="btn btn-primary" type="button" data-close-sheet>确认命令</button>
            <button class="btn btn-ghost" type="button" data-close-sheet>返回地图</button>
            <button class="btn btn-primary is-disabled-demo" type="button" disabled title="政治点数不足：需 50，现有 12">宣战 · 点数不足</button>
          </div>
          <p class="fine-print">禁用按钮直接写明条件；不同风格会用边框、徽记或删除线等各自语法表达不可用状态。</p>`,
        foot: `<button class="btn btn-primary" type="button" data-close-sheet>返回主菜单</button>`
      };
    }
    return {
      kicker: 'DISPLAY PREFERENCES', title: '显示与动态效果',
      body: `
        <p class="sheet-lead">以下开关会立即作用于当前预览页，用于检查风格在不同信息密度与动效条件下的可读性；不写入偏好文件。</p>
        <div class="pref-list">
          <div class="pref-row"><div><b>减少动态效果</b><small>停用沙盘箭头流动、脉冲与界面过渡，只保留静态态势</small></div><button type="button" class="switch" role="switch" aria-checked="${prefs.reduced}" data-pref="reduced" aria-label="减少动态效果"><span></span></button></div>
          <div class="pref-row"><div><b>紧凑界面</b><small>收紧菜单与面板间距，模拟更小的桌面窗口</small></div><button type="button" class="switch" role="switch" aria-checked="${prefs.compact}" data-pref="compact" aria-label="紧凑界面"><span></span></button></div>
          <div class="pref-row"><div><b>高对比文字</b><small>提高正文与地图标签的明暗反差，便于快速扫读</small></div><button type="button" class="switch" role="switch" aria-checked="${prefs.contrast}" data-pref="contrast" aria-label="高对比文字"><span></span></button></div>
          <div class="pref-row is-unavailable"><div><b>程序化音效</b><small>界面点击与态势提示音；正式阶段接入，预览页不可用</small></div><span class="pref-badge">正式阶段</span></div>
        </div>
        <p class="fine-print">这里仅演示“偏好开关”的视觉状态。正式设置将写入独立偏好并作用于全游戏。</p>`,
      foot: `
        <button class="btn btn-ghost" type="button" data-action="reset-prefs">恢复默认</button>
        <button class="btn btn-primary" type="button" data-close-sheet>应用并返回</button>`
    };
  }

  function refreshSetupUI() {
    const sz = SIZES[setup.size];
    sheetBody.querySelectorAll('[data-size]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.size === setup.size)));
    sheetBody.querySelectorAll('[data-land]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.land === setup.land)));
    sheetBody.querySelectorAll('[data-resource]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.resource === setup.resource)));
    sheetBody.querySelectorAll('[data-difficulty]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.difficulty === setup.difficulty)));
    const range = sheetBody.querySelector('#setupFactions');
    if (range) {
      range.min = String(sz.min); range.max = String(sz.max); range.value = String(setup.factions);
      const ends = sheetBody.querySelector('.range-ends');
      if (ends) ends.innerHTML = `<span>${sz.min} 个</span><span>${sz.max} 个</span>`;
    }
    const out = sheetBody.querySelector('#factionsOut');
    if (out) out.textContent = `${setup.factions} 个势力`;
    for (const el of sheetBody.querySelectorAll('[data-summary]')) el.textContent = setupSummary();
    const landNote = sheetBody.querySelector('#landNote');
    if (landNote) landNote.textContent = sz.multiContinent ? '多大陆格局固定；影响各大陆海岸' : '决定陆块、海岸与通道';
    updateSceneMeta();
  }

  function refreshPrefsUI() {
    sheet.querySelectorAll('[data-pref]').forEach(btn => {
      const on = !!prefs[btn.dataset.pref];
      btn.setAttribute('aria-checked', String(on));
      btn.classList.toggle('is-on', on);
    });
  }

  function openSheet(kind, trigger) {
    const data = sheetMarkup(kind);
    sheetMode = kind;
    lastTrigger = trigger || document.activeElement;
    sheetKicker.textContent = data.kicker;
    sheetTitle.textContent = data.title;
    sheetBody.innerHTML = data.body;
    sheetFoot.innerHTML = data.foot;
    sheet.hidden = false; scrim.hidden = false;
    body.classList.add('sheet-open');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');
    refreshSetupUI();
    refreshPrefsUI();
    const closeBtn = sheet.querySelector('.sheet-close');
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }

  function closeSheet() {
    if (sheet.hidden) return;
    sheet.hidden = true; scrim.hidden = true;
    body.classList.remove('sheet-open');
    document.querySelectorAll('[data-sheet][aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
    if (lastTrigger && typeof lastTrigger.focus === 'function') lastTrigger.focus({ preventScroll: true });
    sheetMode = '';
  }

  sheet.addEventListener('click', e => {
    const close = e.target.closest('[data-close-sheet]');
    if (close) { closeSheet(); return; }
    const prefBtn = e.target.closest('[data-pref]');
    if (prefBtn) {
      const key = prefBtn.dataset.pref;
      if (key in prefs) {
        prefs[key] = !prefs[key];
        applyPrefs();
        refreshPrefsUI();
        showToast(`${prefBtn.closest('.pref-row').querySelector('b').textContent}：${prefs[key] ? '已开启' : '已关闭'}（预览页内临时生效）`);
      }
      return;
    }
    const sizeBtn = e.target.closest('[data-size]');
    if (sizeBtn) {
      const key = sizeBtn.dataset.size;
      if (!SIZES[key]) return;
      setup.size = key;
      setup.factions = clamp(setup.factions, SIZES[key].min, SIZES[key].max);
      refreshSetupUI();
      return;
    }
    const landBtn = e.target.closest('[data-land]');
    if (landBtn) { setup.land = landBtn.dataset.land; refreshSetupUI(); return; }
    const resBtn = e.target.closest('[data-resource]');
    if (resBtn) { setup.resource = resBtn.dataset.resource; refreshSetupUI(); return; }
    const diffBtn = e.target.closest('[data-difficulty]');
    if (diffBtn) { setup.difficulty = diffBtn.dataset.difficulty; refreshSetupUI(); return; }
    const action = e.target.closest('[data-action]');
    if (action) {
      const name = action.dataset.action;
      if (name === 'generate-world') {
        const box = sheet.querySelector('[data-gen-result]');
        if (box) {
          box.hidden = false;
          box.querySelector('[data-result="seed"]').textContent = (setup.seed || '').trim() || '自动生成（示例为 HL-0714）';
          box.querySelector('[data-result="summary"]').textContent = setupSummary();
        }
        updateSceneMeta();
        showToast('世界蓝图已汇总 · 预览演示，不生成真实世界');
      } else if (name === 'demo-continue') {
        closeSheet();
        showToast('预览演示到此为止；正式功能将在设计风格确认后开发');
      } else if (name === 'reset-prefs') {
        Object.assign(prefs, defaults);
        applyPrefs(); refreshPrefsUI();
        showToast('预览页显示偏好已恢复默认');
      }
    }
  });

  sheet.addEventListener('input', e => {
    if (e.target.id === 'setupFactions') {
      const sz = SIZES[setup.size];
      setup.factions = clamp(Math.round(Number(e.target.value) || sz.min), sz.min, sz.max);
      refreshSetupUI();
    } else if (e.target.id === 'setupSeed') {
      setup.seed = e.target.value.slice(0, 24);
      updateSceneMeta();
    }
  });

  scrim.addEventListener('click', closeSheet);
  document.addEventListener('keydown', e => {
    if (sheet.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); closeSheet(); return; }
    if (e.key !== 'Tab') return;
    const focusables = [...sheet.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
      .filter(el => el.getClientRects().length > 0);
    if (!focusables.length) return;
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && (document.activeElement === first || !sheet.contains(document.activeElement))) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !sheet.contains(document.activeElement))) {
      e.preventDefault(); first.focus();
    }
  });

  document.querySelectorAll('[data-sheet]').forEach(btn => {
    btn.addEventListener('click', () => openSheet(btn.dataset.sheet, btn));
  });

  updateSceneMeta();
  applyPrefs();

  // 调试用：?sheet=world|new|continue|codex|settings 可直接以指定面板状态打开预览
  const initialSheet = new URLSearchParams(window.location.search).get('sheet');
  if (initialSheet && ['continue', 'new', 'world', 'codex', 'settings'].includes(initialSheet)) {
    const trigger = document.querySelector(`[data-sheet="${initialSheet}"]`);
    if (trigger) openSheet(initialSheet, trigger);
  }
})();
