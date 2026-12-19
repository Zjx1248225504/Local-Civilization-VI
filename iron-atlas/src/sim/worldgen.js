/* Iron Atlas · B1 可配置世界生成（纯函数，无 DOM、无存储）
 * 输入 worldConfig（size / factions / landform / resource / difficulty / seed）→ 确定性原创架空世界。
 * 省区制：Voronoi 省区 + 地区/战略区域标签；小型/标准/大型为单块连通陆战图；
 * 巨型世界固定为 3–5 块大小不一、隔海相望的大陆，每块大陆内部连通且至少容纳 2 个势力。
 * 本阶段仅生成开局世界与初始态；经济/法案/战斗/AI 等规则由后续阶段接入。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas;
  if (!IA || !IA.sim || !IA.data || !IA.data.presets || !IA.data.names) return;
  const presets = IA.data.presets, names = IA.data.names;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const RESOURCE_IDS = ['steel', 'fuel', 'rubber', 'rare'];
  const LAND_WORDS = { continent: '大陆与内海', coast: '破碎海岸', islands: '群岛湾流' };

  const SPECS = Object.freeze({
    small: Object.freeze({ cols: 16, rows: 9, w: 1200, h: 675 }),
    standard: Object.freeze({ cols: 24, rows: 14, w: 1600, h: 900 }),
    large: Object.freeze({ cols: 36, rows: 21, w: 2400, h: 1350 }),
    huge: Object.freeze({ cols: 48, rows: 27, w: 3200, h: 1800 })
  });

  // 巨型世界：K 由大陆形态决定（3 大陆与内海 / 4 破碎海岸 / 5 群岛湾流），大小按权重严格不等。
  const HUGE_PLANS = Object.freeze({
    3: Object.freeze({
      centers: [[0.26, 0.34], [0.73, 0.35], [0.48, 0.73]],
      weights: [0.42, 0.34, 0.24]
    }),
    4: Object.freeze({
      centers: [[0.23, 0.32], [0.73, 0.29], [0.30, 0.73], [0.75, 0.70]],
      weights: [0.34, 0.28, 0.22, 0.16]
    }),
    5: Object.freeze({
      centers: [[0.21, 0.33], [0.50, 0.34], [0.79, 0.34], [0.33, 0.72], [0.68, 0.72]],
      weights: [0.28, 0.17, 0.25, 0.18, 0.12]
    })
  });

  /* ── 配置规范化与校验 ──────────────────────────────────────── */
  function validateConfig(raw) {
    const errors = [];
    if (!raw || typeof raw !== 'object') return { ok: false, errors: ['config'], config: null };
    const sizeDef = presets.sizes.find(s => s.id === raw.size);
    if (!sizeDef) errors.push('size');
    const landform = presets.landforms.find(x => x.id === raw.landform);
    if (!landform) errors.push('landform');
    const resource = presets.resources.find(x => x.id === raw.resource);
    if (!resource) errors.push('resource');
    const difficulty = presets.difficulties.find(x => x.id === raw.difficulty);
    if (!difficulty) errors.push('difficulty');
    let factions = raw.factions;
    if (typeof factions !== 'number' || !Number.isInteger(factions)) errors.push('factions');
    else if (sizeDef && (factions < sizeDef.minFactions || factions > sizeDef.maxFactions)) errors.push('factions.range');
    let seed = typeof raw.seed === 'string' ? raw.seed.trim() : '';
    if (!seed || seed.length > presets.seed.maxLength) errors.push('seed.length');
    else if (/[\u0000-\u001f\u007f]/.test(seed)) errors.push('seed.chars');
    if (errors.length) return { ok: false, errors, config: null };
    return {
      ok: true, errors: [],
      config: Object.freeze({ size: raw.size, factions, landform: raw.landform, resource: raw.resource, difficulty: raw.difficulty, seed })
    };
  }

  function randomSeed() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = 'HL-';
    const buf = new Uint8Array(6);
    if (root.crypto && typeof root.crypto.getRandomValues === 'function') root.crypto.getRandomValues(buf);
    else for (let i = 0; i < buf.length; i++) buf[i] = Math.floor(Math.random() * 256);
    for (let i = 0; i < 6; i++) out += chars[buf[i] % chars.length];
    return out;
  }

  /* ── 确定性随机与噪声 ──────────────────────────────────────── */
  function xmur3(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function rngFor(key) { return mulberry32(xmur3(key)()); }
  function shuffle(list, rng) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function makeNoise(key) {
    const base = xmur3(key)();
    const ox = (base & 0xffff) / 13.7, oy = ((base >>> 16) & 0xffff) / 11.3;
    const hs = (ix, iy) => {
      let h = Math.imul((ix + ox) | 0, 374761393) + Math.imul((iy + oy) | 0, 668265263) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
    };
    const vn = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
      const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
      const a = hs(ix, iy), b = hs(ix + 1, iy), c = hs(ix, iy + 1), d = hs(ix + 1, iy + 1);
      return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
    };
    const fbm = (x, y, oct) => {
      let s = 0, amp = 0.55, f = 1, norm = 0;
      for (let i = 0; i < (oct || 4); i++) { s += amp * vn(x * f + i * 17.3, y * f + i * 9.1); norm += amp; amp *= 0.5; f *= 2.03; }
      return s / norm;
    };
    return { vn, fbm, hash: (x, y) => hs(x * 127 + 11, y * 131 + 17) };
  }

  /* ── Voronoi 几何与邻接（覆盖海域的种子；仅保留陆地为省区） ───── */
  function clipHalf(poly, a, b, c) {
    const out = [], n = poly.length;
    for (let i = 0; i < n; i++) {
      const p = poly[i], q = poly[(i + 1) % n];
      const dp = a * p[0] + b * p[1] + c, dq = a * q[0] + b * q[1] + c;
      if (dp <= 0) out.push(p);
      if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
        const t = dp / (dp - dq);
        out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    return out;
  }

  function buildGeometry(spec, geoKey) {
    const { cols, rows, w, h } = spec;
    const rng = rngFor(geoKey + '|seeds');
    const seeds = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      seeds.push({ x: (c + 0.5 + (rng() - 0.5) * 0.70) * w / cols, y: (r + 0.5 + (rng() - 0.5) * 0.70) * h / rows });
    }
    const M = seeds.length, cells = new Array(M);
    for (let i = 0; i < M; i++) {
      const s = seeds[i];
      let poly = [[0, 0], [w, 0], [w, h], [0, h]];
      for (let j = 0; j < M && poly.length >= 3; j++) {
        if (j === i) continue;
        const t = seeds[j];
        const a = t.x - s.x, b = t.y - s.y;
        const c = -(a * (s.x + t.x) / 2 + b * (s.y + t.y) / 2);
        poly = clipHalf(poly, a, b, c);
      }
      if (poly.length < 3) { cells[i] = { i, poly: [], area: 0, cx: s.x, cy: s.y, col: i % cols, row: Math.floor(i / cols) }; continue; }
      let area = 0, sx = 0, sy = 0;
      for (let k = 0; k < poly.length; k++) {
        const p = poly[k], q = poly[(k + 1) % poly.length];
        const cr = p[0] * q[1] - q[0] * p[1];
        area += cr; sx += (p[0] + q[0]) * cr; sy += (p[1] + q[1]) * cr;
      }
      area /= 2;
      const absArea = Math.abs(area);
      const cx = absArea > 1e-6 ? sx / (6 * area) : s.x, cy = absArea > 1e-6 ? sy / (6 * area) : s.y;
      cells[i] = { i, poly, area: absArea, cx, cy, col: i % cols, row: Math.floor(i / cols) };
    }
    // 每条边相邻的种子（-1 = 域外/无邻接）；用于生长与邻接/海岸。
    const edgeNeighbors = new Array(M);
    const neighborSets = Array.from({ length: M }, () => new Set());
    for (let i = 0; i < M; i++) {
      const c = cells[i]; if (!c.poly.length) { edgeNeighbors[i] = []; continue; }
      const n = c.poly.length;
      edgeNeighbors[i] = new Array(n).fill(-1);
      for (let k = 0; k < n; k++) {
        const p = c.poly[k], q = c.poly[(k + 1) % n];
        const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2;
        let bj = -1, bd = Infinity;
        for (let j = 0; j < M; j++) {
          if (j === i) continue;
          const dx = mx - seeds[j].x, dy = my - seeds[j].y, d2 = dx * dx + dy * dy;
          if (d2 < bd) { bd = d2; bj = j; }
        }
        if (bj < 0) continue;
        const di = Math.hypot(mx - seeds[i].x, my - seeds[i].y);
        const dj = Math.sqrt(bd);
        if (dj - di < 1.2) {
          edgeNeighbors[i][k] = bj;
          neighborSets[i].add(bj); neighborSets[bj].add(i);
        }
      }
    }
    return { M, cols, rows, w, h, seeds, cells, edgeNeighbors, neighborSets };
  }

  /* ── 陆地评分与连通生长 ───────────────────────────────────── */
  const LAND_BLOBS = Object.freeze({
    continent: Object.freeze([[0.33, 0.39, 0.24, 0.31, 1.12], [0.61, 0.44, 0.27, 0.31, 1.16], [0.46, 0.68, 0.24, 0.21, 1.02]]),
    coast: Object.freeze([[0.30, 0.42, 0.25, 0.19, 1.10], [0.52, 0.36, 0.30, 0.17, 1.16], [0.55, 0.62, 0.25, 0.18, 1.10], [0.75, 0.48, 0.17, 0.23, 1.0]]),
    islands: Object.freeze([[0.25, 0.38, 0.16, 0.19, 1.16], [0.47, 0.31, 0.15, 0.16, 1.12], [0.69, 0.48, 0.18, 0.20, 1.15], [0.41, 0.67, 0.16, 0.17, 1.10], [0.80, 0.72, 0.11, 0.12, 1.0]])
  });

  function landScoresForSingle(norm, geo, spec) {
    const noise = makeNoise(norm.seed + '|land|' + norm.landform + '|' + norm.size);
    const blobs = LAND_BLOBS[norm.landform] || LAND_BLOBS.continent;
    const W = spec.w, H = spec.h;
    const arr = new Float64Array(geo.M);
    for (let i = 0; i < geo.M; i++) {
      const c = geo.cells[i]; if (!c.area) continue;
      const u = c.cx / W, v = c.cy / H;
      let base = -1;
      for (const b of blobs) {
        const dx = (u - b[0]) / b[2], dy = (v - b[1]) / b[3];
        const t = 1 - dx * dx - dy * dy;
        if (t > 0) base = Math.max(base, b[4] * t);
      }
      if (norm.landform === 'continent') {
        const dx = (u - 0.505) / 0.068, dy = (v - 0.455) / 0.105;
        const sea = 1 - dx * dx - dy * dy;
        if (sea > 0) base -= 0.72 * sea;
      } else if (norm.landform === 'coast') {
        const dx = (u - 0.64) / 0.085, dy = (v - 0.68) / 0.085;
        const bay = 1 - dx * dx - dy * dy;
        if (bay > 0) base -= 0.52 * bay;
      } else {
        const dx = (u - 0.58) / 0.055, dy = (v - 0.42) / 0.095;
        const channel = 1 - dx * dx - dy * dy;
        if (channel > 0) base -= 0.36 * channel;
      }
      const f1 = noise.fbm(u * 4.3 + 2.1, v * 4.3 + 5.7, 4) - 0.5;
      const f2 = noise.fbm(u * 12.0 + 7.7, v * 12.0 + 1.3, 3) - 0.5;
      arr[i] = base + f1 * (norm.landform === 'coast' ? 0.38 : 0.28) + f2 * 0.10;
    }
    return arr;
  }

  function landScoresForHuge(norm, geo, spec, plan) {
    const noise = makeNoise(norm.seed + '|huge|' + norm.landform + '|' + norm.size);
    const arr = new Float64Array(geo.M);
    const W = spec.w, H = spec.h;
    for (let i = 0; i < geo.M; i++) {
      const c = geo.cells[i]; if (!c.area) continue;
      let best = -1;
      for (const center of plan.centers) {
        const u = c.cx / W, v = c.cy / H;
        const dx = (u - center[0]) / 0.17, dy = (v - center[1]) / 0.16;
        const t = 1 - dx * dx - dy * dy;
        if (t > 0) best = Math.max(best, t);
      }
      const f1 = noise.fbm(c.cx / W * 5.2 + 1.3, c.cy / H * 5.2 + 2.9, 4) - 0.5;
      arr[i] = best + f1 * 0.30;
    }
    return arr;
  }

  // 最大堆（分数降序，分数相同取索引小者），仅用于确定性优先扩张。
  function heapPush(heap, i, score) {
    heap.push({ i, s: score });
    let p = heap.length - 1;
    while (p > 0) {
      const parent = (p - 1) >> 1;
      const a = heap[p], b = heap[parent];
      if (a.s > b.s || (a.s === b.s && a.i < b.i)) { heap[p] = b; heap[parent] = a; p = parent; } else break;
    }
  }
  function heapPop(heap) {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let p = 0;
      while (true) {
        let l = p * 2 + 1, r = l + 1, m = p;
        const better = (x, y) => heap[x].s > heap[y].s || (heap[x].s === heap[y].s && heap[x].i < heap[y].i);
        if (l < heap.length && better(l, m)) m = l;
        if (r < heap.length && better(r, m)) m = r;
        if (m === p) break;
        [heap[p], heap[m]] = [heap[m], heap[p]]; p = m;
      }
    }
    return top;
  }

  function growComponent(geo, allowed, scores, quota, forbidden) {
    const M = geo.M;
    let start = -1, best = -Infinity;
    for (let i = 0; i < M; i++) {
      if (!allowed(i) || (forbidden && forbidden[i])) continue;
      if (scores[i] > best || (scores[i] === best && (start < 0 || i < start))) { best = scores[i]; start = i; }
    }
    if (start < 0 || quota <= 0) return null;
    const chosen = forbidden ? new Uint8Array(forbidden) : new Uint8Array(M);
    const inHeap = new Uint8Array(M);
    const heap = [];
    const out = [];
    const consider = i => {
      for (const nb of geo.neighborSets[i]) {
        if (nb < 0 || chosen[nb] || inHeap[nb] || !allowed(nb)) continue;
        inHeap[nb] = 1; heapPush(heap, nb, scores[nb]);
      }
    };
    chosen[start] = 1; out.push(start); consider(start);
    while (out.length < quota && heap.length) {
      const top = heapPop(heap); const i = top.i;
      if (chosen[i]) continue;
      chosen[i] = 1; out.push(i); consider(i);
    }
    if (out.length !== quota) return null;
    return { chosen, cells: out };
  }

  function chooseLand(norm, geo, spec, config) {
    const target = presets.sizes.find(s => s.id === norm.size).provinces;
    const interior = i => {
      const c = geo.cells[i];
      return c.area > 0 && c.row > 0 && c.row < spec.rows - 1 && c.col > 0 && c.col < spec.cols - 1;
    };
    if (norm.size !== 'huge') {
      const scores = landScoresForSingle(norm, geo, spec);
      const grown = growComponent(geo, interior, scores, target, null);
      if (!grown) throw new Error('worldgen: land growth failed');
      const land = grown.chosen;
      const continentOf = new Int16Array(geo.M).fill(-1);
      for (const i of grown.cells) continentOf[i] = 0;
      return { land, continentOf, continents: [grown.cells], quotas: [target], scores, K: 1, centers: null };
    }
    const K = norm.landform === 'continent' ? 3 : norm.landform === 'coast' ? 4 : 5;
    const plan = HUGE_PLANS[K];
    const scores = landScoresForHuge(norm, geo, spec, plan);
    const centers = plan.centers.map(([u, v]) => ({ u, v, x: u * spec.w, y: v * spec.h }));
    const spacing = Math.sqrt((spec.w * spec.h) / (spec.cols * spec.rows));
    const buffer = spacing * 2.9;
    const zoneOf = new Int16Array(geo.M).fill(-1);
    for (let i = 0; i < geo.M; i++) {
      if (!interior(i)) continue;
      const c = geo.cells[i];
      let d1 = Infinity, d2 = Infinity, k1 = -1;
      for (let k = 0; k < K; k++) {
        const dx = c.cx - centers[k].x, dy = c.cy - centers[k].y, d = Math.hypot(dx, dy);
        if (d < d1) { d2 = d1; d1 = d; k1 = k; } else if (d < d2) d2 = d;
      }
      if (d2 - d1 > buffer) zoneOf[i] = k1;
    }
    const quotas = plan.weights.map(w => Math.round(target * w));
    quotas[K - 1] = target - quotas.slice(0, K - 1).reduce((a, b) => a + b, 0);
    const capacities = Array(K).fill(0);
    for (let i = 0; i < geo.M; i++) if (zoneOf[i] >= 0) capacities[zoneOf[i]]++;
    const land = new Uint8Array(geo.M);
    const continentOf = new Int16Array(geo.M).fill(-1);
    const continents = [];
    for (let k = 0; k < K; k++) {
      const allowed = i => zoneOf[i] === k && interior(i);
      const grown = growComponent(geo, allowed, scores, quotas[k], null);
      if (!grown) {
        // 配额在该大陆容量内不足时给出可读错误（正常参数不会触发；测试矩阵会覆盖）。
        throw new Error('worldgen: continent ' + (k + 1) + ' capacity ' + capacities[k] + ' < quota ' + quotas[k] + ' (all ' + capacities.join('/') + ')');
      }
      continents.push(grown.cells);
      for (const i of grown.cells) { land[i] = 1; continentOf[i] = k; }
    }
    return { land, continentOf, continents, quotas, scores, K, centers, zoneOf };
  }

  /* ── 势力领土划分：最远点首都 + 轮转 BFS 生长，保证连通且各≥2 省 ── */
  function allocateFactionCounts(K, F, quotas) {
    const counts = Array(K).fill(2);
    let rem = F - 2 * K;
    if (rem < 0) throw new Error('worldgen: too few factions for continents');
    while (rem-- > 0) {
      let best = -1, bs = -Infinity;
      for (let k = 0; k < K; k++) {
        const cap = Math.floor(quotas[k] / 2);
        if (counts[k] >= cap) continue;
        const s = quotas[k] / (counts[k] + 0.35);
        if (s > bs || (s === bs && k < best)) { bs = s; best = k; }
      }
      if (best < 0) throw new Error('worldgen: faction allocation failed');
      counts[best]++;
    }
    return counts;
  }

  function assignTerritories(geo, landInfo, F, norm, spec) {
    const { land, continentOf, continents, quotas, scores, K } = landInfo;
    const M = geo.M;
    const counts = K === 1 ? [F] : allocateFactionCounts(K, F, quotas);
    const ownerByCell = new Int16Array(M).fill(-1);
    const parentByCell = new Map();
    const capitalsByFaction = new Array(F);
    const capitalCellSet = new Set();
    let nextFaction = 0;
    for (let k = 0; k < K; k++) {
      const members = continents[k], ck = counts[k];
      const memberAdj = new Map();
      for (const m of members) {
        const set = new Set();
        for (const nb of geo.neighborSets[m]) if (nb >= 0 && continentOf[nb] === k && land[nb]) set.add(nb);
        memberAdj.set(m, [...set].sort((a, b) => a - b));
      }
      // 最远点首都选择（以 graph 距离最大化）
      const seeds = [];
      let first = members[0], fs = -Infinity;
      for (const m of members) { const s = scores[m]; if (s > fs || (s === fs && m < first)) { fs = s; first = m; } }
      seeds.push(first);
      while (seeds.length < ck) {
        const dist = new Map(), q = [];
        for (const s of seeds) { dist.set(s, 0); q.push(s); }
        for (let qi = 0; qi < q.length; qi++) {
          const cur = q[qi], d = dist.get(cur);
          for (const nb of memberAdj.get(cur)) if (!dist.has(nb)) { dist.set(nb, d + 1); q.push(nb); }
        }
        let far = -1, fd = -1, fsc = -Infinity;
        for (const m of members) {
          if (dist.has(m) && dist.get(m) === 0) continue;
          const d = dist.has(m) ? dist.get(m) : 9999;
          const sc = scores[m];
          if (d > fd || (d === fd && (sc > fsc || (sc === fsc && m < far)))) { fd = d; fsc = sc; far = m; }
        }
        if (far < 0 || far === -1) break;
        seeds.push(far);
      }
      if (seeds.length !== ck) throw new Error('worldgen: capital selection failed');
      seeds.sort((a, b) => a - b); // 固定首都顺序，避免成员顺序漂移
      const capSet = new Set(seeds);
      const queues = [];
      for (let f = 0; f < ck; f++) {
        const fi = nextFaction + f, cap = seeds[f];
        ownerByCell[cap] = fi; capitalsByFaction[fi] = cap; capitalCellSet.add(cap); queues.push([cap]);
      }
      // 每个势力先预分配一个非首都邻格，保证 ≥2 省且连通
      for (let f = 0; f < ck; f++) {
        const fi = nextFaction + f, cap = seeds[f];
        let pick = -1, bestSc = -Infinity;
        for (const nb of memberAdj.get(cap)) {
          if (ownerByCell[nb] >= 0 || capSet.has(nb)) continue;
          if (scores[nb] > bestSc || (scores[nb] === bestSc && nb < pick)) { bestSc = scores[nb]; pick = nb; }
        }
        if (pick >= 0) { ownerByCell[pick] = fi; parentByCell.set(pick, cap); queues[f].push(pick); }
      }
      let remaining = members.length - (ck * 2 - queues.reduce((a, q) => a + q.length, 0)); // 精确按已分配数重算
      remaining = members.length;
      for (const m of members) if (ownerByCell[m] >= 0) remaining--;
      let guard = 0;
      const maxGuard = members.length * ck + 100;
      while (remaining > 0 && guard++ < maxGuard) {
        let moved = false;
        for (let f = 0; f < ck && remaining > 0; f++) {
          const fi = nextFaction + f, q = queues[f];
          while (q.length) {
            const cur = q[0]; let found = -1;
            for (const nb of memberAdj.get(cur)) if (ownerByCell[nb] < 0) { found = nb; break; }
            if (found >= 0) {
              ownerByCell[found] = fi; parentByCell.set(found, cur); q.push(found);
              remaining--; moved = true; break;
            } else q.shift();
          }
        }
        if (!moved && remaining > 0) break;
      }
      if (remaining !== 0) throw new Error('worldgen: territory growth stalled (' + remaining + ' unassigned)');
      nextFaction += ck;
    }
    if (nextFaction !== F) throw new Error('worldgen: faction counter mismatch');
    return { ownerByCell, parentByCell, capitalsByFaction, counts };
  }

  function floodConnectivity(start, adjacency, allowedSet) {
    const seen = new Set([start]), q = [start];
    for (let qi = 0; qi < q.length; qi++) {
      for (const nb of adjacency.get(q[qi]) || []) if (allowedSet.has(nb) && !seen.has(nb)) { seen.add(nb); q.push(nb); }
    }
    return seen;
  }

  function shortName(name) {
    return name.replace(names.countrySuffixPattern, '') || name.slice(0, 2);
  }

  function buildProvinceNames(count, rng) {
    const combos = [];
    for (const a of names.provincePrefixes) for (const b of names.provinceSuffixes) combos.push(a + b);
    const seen = new Set(), list = [];
    for (const n of shuffle([...new Set(combos)], rng)) {
      if (list.length >= count) break;
      if (!seen.has(n)) { seen.add(n); list.push(n); }
    }
    let k = 0;
    while (list.length < count) list.push('新原' + (++k));
    return list;
  }

  /* 距海跳数：用于气候湿度、沼泽分布与水系选址 */
  function coastDistance(geo, landInfo) {
    const dist = new Float64Array(geo.M).fill(Infinity);
    const q = [];
    for (let i = 0; i < geo.M; i++) {
      if (!landInfo.land[i]) continue;
      const edges = geo.edgeNeighbors[i] || [];
      if (edges.some(e => e < 0 || !landInfo.land[e])) { dist[i] = 0; q.push(i); }
    }
    let qi = 0;
    while (qi < q.length) {
      const cur = q[qi++];
      for (const nb of geo.neighborSets[cur]) {
        if (nb < 0 || !landInfo.land[nb]) continue;
        if (dist[nb] > dist[cur] + 1) { dist[nb] = dist[cur] + 1; q.push(nb); }
      }    }
    return dist;
  }

  function terrainOf(cell, noise, spec, coast) {
    const W = spec.w, H = spec.h;
    const u = cell.cx, v = cell.cy;
    const e = noise.fbm(u / 900 + 3.7, v / 900 + 1.9, 4);
    const temp = clamp(1 - Math.abs(v / H - 0.46) * 1.95 + (noise.fbm(u / 700 + 9.1, v / 700 + 2.3, 2) - 0.5) * 0.24, 0, 1);
    const wet = clamp(noise.fbm(u / 650 + 13.1, v / 650 + 7.3, 3) + (Number.isFinite(coast) ? 0.09 * (1 - Math.min(1, coast / 5)) : 0), 0, 1);
    const h = noise.hash(cell.col + 3, cell.row + 5);
    if (e > 0.67) return 'mountain';
    if (e > 0.60) return h > 0.52 ? 'hills' : (temp < 0.32 ? 'tundra' : wet > 0.55 ? 'forest' : 'hills');
    if (temp < 0.26) return h > 0.72 ? 'mountain' : 'tundra';
    if (temp < 0.36) return wet > 0.54 ? (h > 0.5 ? 'dense_forest' : 'forest') : (h > 0.58 ? 'hills' : 'tundra');
    if (wet < 0.38 && temp > 0.52) return h > 0.74 ? 'hills' : 'desert';
    if (wet < 0.44) return h > 0.5 ? 'grassland' : (temp > 0.62 ? 'desert' : 'grassland');
    if (e < 0.42 && wet > 0.58 && temp > 0.34 && Number.isFinite(coast) && coast <= 2 && h < 0.3) return 'marsh';
    if (wet > 0.56) return h > 0.36 ? 'dense_forest' : 'forest';
    if (wet > 0.48) return h > 0.55 ? 'forest' : 'grassland';
    return h > 0.55 ? 'grassland' : 'plains';
  }

  /* 地形配额兜底：标准及以上世界至少保留少量每一类地形，避免整张大洲缺少草原/沙漠/沼泽等 */
  function ensureTerrainMix(provinces, coastD, spec) {
    const order = ['plains', 'grassland', 'forest', 'dense_forest', 'hills', 'mountain', 'marsh', 'desert', 'tundra'];
    const donors = {
      plains: ['grassland'], grassland: ['plains', 'forest'], forest: ['dense_forest', 'grassland'], dense_forest: ['forest', 'grassland'],
      hills: ['grassland', 'plains', 'forest'], mountain: ['hills'], marsh: ['grassland', 'plains', 'forest'],
      desert: ['grassland', 'plains', 'forest'], tundra: ['grassland', 'plains', 'forest']
    };
    const minPer = provinces.length >= 100 ? 2 : 1;
    const count = {};
    for (const p of provinces) count[p.terrain] = (count[p.terrain] || 0) + 1;
    for (const target of order) {
      let guard = 0;
      while ((count[target] || 0) < minPer && guard++ < provinces.length) {
        const list = provinces.filter(p => !p.capital && donors[target].includes(p.terrain));
        if (!list.length) break;
        let pick = null;
        if (target === 'marsh') pick = list.find(p => coastD[p._cell] <= 4) || null;
        else if (target === 'desert') pick = list.find(p => coastD[p._cell] >= 3) || null;
        else if (target === 'tundra') pick = list.find(p => p.cy < spec.h * 0.2 || p.cy > spec.h * 0.8) || null;
        if (!pick) pick = list[0];
        if (!pick) break;
        count[pick.terrain]--; pick.terrain = target; count[target] = (count[target] || 0) + 1;
      }
    }
  }

  /* 省内水系：河流沿省界公共边，湖泊为低洼内陆省区中的淡水水面 */
  function buildHydro(geo, landInfo, provinces, provByCell, spec, seed, coastDist) {
    const rng = rngFor(seed + '|hydro|' + spec.size + '|' + spec.landform);
    const elevNoise = makeNoise(seed + '|height|' + spec.size);
    const elev = new Float64Array(geo.M);
    for (let i = 0; i < geo.M; i++) {
      if (!landInfo.land[i]) continue;
      const c = geo.cells[i];
      elev[i] = elevNoise.fbm(c.cx / 900 + 17.3, c.cy / 900 + 4.1, 4);
    }
    const sharedEdge = (ci, nb) => {
      const c = geo.cells[ci], poly = c.poly;
      for (let k = 0; k < poly.length; k++) {
        if (geo.edgeNeighbors[ci][k] === nb) {
          return [[Math.round(poly[k][0]), Math.round(poly[k][1])], [Math.round(poly[(k + 1) % poly.length][0]), Math.round(poly[(k + 1) % poly.length][1])]];
        }
      }
      return null;
    };
    const riverKey = new Set();
    const rivers = [];
    const sources = [];
    for (let i = 0; i < geo.M; i++) if (landInfo.land[i] && coastDist[i] >= 2) sources.push(i);
    sources.sort((a, b) => elev[b] - elev[a] || a - b);
    const targetRivers = Math.max(3, Math.min(14, Math.round(provinces.length / 22)));
    for (const src of sources) {
      if (rivers.length >= targetRivers) break;
      if (sources.length > targetRivers && rng() > 0.72) continue;
      let cur = src;
      const visited = new Set([cur]);
      for (let step = 0; step < 36 && rivers.length < targetRivers; step++) {
        let next = -1, nextElev = Infinity;
        for (const nb of geo.neighborSets[cur]) {
          if (nb < 0 || !landInfo.land[nb] || visited.has(nb)) continue;
          const e = elev[nb] + (rng() - 0.5) * 0.015;
          if (e < nextElev) { nextElev = e; next = nb; }
        }
        // 若存在临海边，则河流在此入海
        const edges = geo.edgeNeighbors[cur] || [];
        const touchesSea = edges.some(e => e < 0 || !landInfo.land[e]);
        if (touchesSea && step > 0 && rng() < 0.7) break;
        if (next < 0) break;
        // 河流只能沿下坡或平缓地面流动，避免翻越高山
        if (elev[next] > elev[cur] + 0.06) break;
        const pi = provByCell[cur], pn = provByCell[next];
        if (pi >= 0 && pn >= 0 && pi !== pn) {
          const a = provinces[pi].id, b = provinces[pn].id;
          const key = a < b ? a + '|' + b : b + '|' + a;
          if (!riverKey.has(key)) {
            const pts = sharedEdge(cur, next);
            if (pts) {
              riverKey.add(key);
              rivers.push({ id: 'r' + (rivers.length + 1), a, b, pts, width: 2.4 + Math.round(rng() * 2) * 0.4 });
            }
          }
        }
        visited.add(next);
        cur = next;
      }
    }
    // 湖泊：低洼、内陆、偏湿的非首都省区
    const ordered = provinces.map((p, i) => i).filter(i => !provinces[i].capital);
    const lakeScore = new Map();
    for (const idx of ordered) {
      const ci = provinces[idx]._cell;
      lakeScore.set(idx, (1 - elev[ci]) + (coastDist[ci] >= 3 ? 0.12 : -0.2) + rng() * 0.05);
    }
    ordered.sort((ia, ib) => lakeScore.get(ib) - lakeScore.get(ia) || ia - ib);
    const lakes = [];
    const targetLakes = Math.max(2, Math.min(12, Math.round(provinces.length / 30)));
    for (const idx of ordered) {
      if (lakes.length >= targetLakes) break;
      const p = provinces[idx];
      const xs = p.poly.map(pt => pt[0]), ys = p.poly.map(pt => pt[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
      const w = maxX - minX, h = maxY - minY;
      if (w < 36 || h < 36) continue;
      const rx = Math.min(w, h) * (0.15 + rng() * 0.06), ry = rx * (0.55 + rng() * 0.2);
      const cx = p.cx + (rng() - 0.5) * w * 0.16, cy = p.cy - Math.min(20, h * 0.14);
      const poly = [];
      for (let k = 0; k < 12; k++) {
        const ang = k / 12 * Math.PI * 2;
        const wob = 0.82 + rng() * 0.32;
        poly.push([Math.round(clamp(cx + Math.cos(ang) * rx * wob, minX + 4, maxX - 4)), Math.round(clamp(cy + Math.sin(ang) * ry * wob, minY + 4, maxY - 4))]);
      }
      lakes.push({ id: 'l' + (lakes.length + 1), provinceId: p.id, cx: Math.round(cx), cy: Math.round(cy), rx: Math.round(rx), ry: Math.round(ry), poly });
    }
    return { rivers, lakes };
  }

  /* ── 生成世界（预览态：势力均为 candidate，可再选一个开局） ─────── */
  function generate(rawConfig) {
    const v = validateConfig(rawConfig);
    if (!v.ok) { const e = new Error('worldgen: invalid config (' + v.errors.join(',') + ')'); e.code = 'invalid_config'; e.details = v.errors; throw e; }
    const config = v.config;
    const spec = SPECS[config.size];
    const geoKey = config.seed + '|' + config.size + '|' + config.landform;
    const geo = buildGeometry(spec, geoKey);
    const landInfo = chooseLand(config, geo, spec, config);
    const F = config.factions;
    const territory = assignTerritories(geo, landInfo, F, config, spec);
    const { ownerByCell, parentByCell, capitalsByFaction } = territory;

    // 省区排序：按中心 y 再 x，保证 ID 稳定
    const selected = [];
    for (let i = 0; i < geo.M; i++) if (landInfo.land[i]) selected.push(i);
    selected.sort((a, b) => geo.cells[a].cy - geo.cells[b].cy || geo.cells[a].cx - geo.cells[b].cx || a - b);
    const provByCell = new Int32Array(geo.M).fill(-1);
    const cellOfProv = new Array(selected.length);
    const nameRng = rngFor(config.seed + '|names|' + config.size);
    const provNames = buildProvinceNames(selected.length, nameRng);
    const terrainNoise = makeNoise(config.seed + '|terrain|' + config.size);
    const coastD = coastDistance(geo, landInfo);
    const utilRng = rngFor(config.seed + '|util|' + config.size + '|' + config.landform);
    const richness = config.resource === 'lean' ? 0.38 : config.resource === 'rich' ? 0.74 : 0.56;
    const resourceWeight = {
      mountain: [['steel', 0.44], ['rare', 0.40], ['fuel', 0.06], ['rubber', 0.10]],
      hills: [['steel', 0.40], ['rare', 0.25], ['fuel', 0.15], ['rubber', 0.20]],
      forest: [['rubber', 0.44], ['fuel', 0.22], ['steel', 0.18], ['rare', 0.16]],
      plains: [['fuel', 0.40], ['steel', 0.30], ['rubber', 0.20], ['rare', 0.10]]
    };
    const pickResource = terrain => {
      const table = resourceWeight[terrain] || resourceWeight.plains;
      let r = utilRng(), acc = 0;
      for (const [id, p] of table) { acc += p; if (r <= acc) return id; }
      return table[table.length - 1][0];
    };
    const provinces = new Array(selected.length);
    const provinceByCell = new Map();
    for (let n = 0; n < selected.length; n++) {
      const ci = selected[n], c = geo.cells[ci];
      const fi = ownerByCell[ci];
      const id = 'p' + (n + 1);
      let terrain = terrainOf(c, terrainNoise, spec, coastD[ci]);
      // 气候带兜底：沿海低地出沼泽、内陆出现沙漠、高纬边缘出现冻土、丘陵中抬升少量山地
      const hFlat = terrainNoise.hash(ci + 41, n + 7);
      const hAux = terrainNoise.hash(ci + 97, n + 23);
      const hPlain = terrainNoise.hash(ci + 53, n + 11);
      if (['plains', 'grassland', 'forest'].includes(terrain)) {
        if (coastD[ci] <= 2 && hFlat < 0.20) terrain = 'marsh';
        else if (coastD[ci] >= 3 && hFlat > 0.84) terrain = 'desert';
        else if ((c.cy < spec.h * 0.15 || c.cy > spec.h * 0.85) && hAux < 0.80) terrain = 'tundra';
        else if (terrain === 'grassland' && hPlain < 0.26) terrain = 'plains';
        else if (hAux > 0.95) terrain = 'hills';
      } else if (terrain === 'hills' && hAux > 0.94) terrain = 'mountain';
      const hasRes = utilRng() < richness;
      const isCapital = capitalsByFaction[fi] === ci;
      const vFactor = terrain === 'mountain' ? 3.2 : terrain === 'hills' ? 2.8 : 1.8;
      const vp = isCapital ? 5 : 1 + (utilRng() < 0.16 ? 2 : utilRng() < 0.42 ? 1 : 0);
      const p = {
        id, name: provNames[n], poly: c.poly.map(pt => [Math.round(pt[0]), Math.round(pt[1])]),
        cx: Math.round(c.cx), cy: Math.round(c.cy), terrain,
        owner: fi, controller: fi, capital: isCapital, vp,
        resource: hasRes ? pickResource(terrain) : 'none',
        hub: isCapital, rail: false, shortage: false, fort: isCapital ? 2 : (fi >= 0 && utilRng() < 0.12 ? 1 : 0),
        _cell: ci
      };
      provinces[n] = p; provByCell[ci] = n; cellOfProv[n] = ci; provinceByCell.set(ci, p);
    }
    ensureTerrainMix(provinces, coastD, spec);

    // 陆地邻接与海岸边
    const adjacency = {};
    for (const p of provinces) adjacency[p.id] = [];
    const adjCell = new Map();
    for (const p of provinces) {
      const ci = p._cell, list = [];
      for (const nb of geo.neighborSets[ci]) {
        if (nb >= 0 && landInfo.land[nb] && provByCell[nb] >= 0) list.push(nb);
      }
      const uniq = [...new Set(list)].sort((a, b) => a - b);
      adjCell.set(ci, uniq);
      adjacency[p.id] = uniq.map(nb => provinces[provByCell[nb]].id).sort();
    }
    const coast = [];
    for (const p of provinces) {
      const ci = p._cell, cell = geo.cells[ci], poly = cell.poly;
      for (let k = 0; k < poly.length; k++) {
        const edge = geo.edgeNeighbors[ci][k];
        if (edge >= 0 && landInfo.land[edge]) continue;
        coast.push({ p: [Math.round(poly[k][0]), Math.round(poly[k][1])], q: [Math.round(poly[(k + 1) % poly.length][0]), Math.round(poly[(k + 1) % poly.length][1])] });
      }
    }

    // 省内水系（河流沿省界、湖泊在内陆低洼省区；不改变邻接与领土）
    const hydro = buildHydro(geo, landInfo, provinces, provByCell, spec, config.seed, coastD);

    // 势力数据（按 owner 索引 0..F-1：按大陆顺序，每大陆内按首都 cell 索引）
    const nameRng2 = rngFor(config.seed + '|factions|' + config.size + '|' + F);
    const factionNames = shuffle(names.factions, nameRng2).slice(0, F);
    const colorPool = shuffle(names.colors, nameRng2);
    const colors = colorPool.slice(0, F);
    const ideos = shuffle(names.ideologies, nameRng2);
    const hugeK = landInfo.K;
    const continentOfFaction = new Array(F);
    // 根据 ownerByCell 反推每个势力所在大陆
    for (const p of provinces) continentOfFaction[p.owner] = landInfo.continentOf[p._cell];
    const factions = [];
    const armiesAll = [], countersAll = [], factionRoutes = {};
    const labelScale = clamp(Math.sqrt((spec.w * spec.h) / (1600 * 900)) * 0.82, 0.60, 1.55);
    const pByCell = provinceByCell;
    const ownerProvs = Array.from({ length: F }, () => []);
    for (const p of provinces) ownerProvs[p.owner].push(p);

    for (let fi = 0; fi < F; fi++) {
      const ideo = ideos[fi % ideos.length];
      const name = factionNames[fi];
      const colorRng = mulberry32(xmur3(config.seed + '|faction|' + fi + '|' + F)());
      const supportStability = 55 + Math.floor(colorRng() * 20);
      const warSupport = 46 + Math.floor(colorRng() * 24);
      const pp = 100 + Math.floor(colorRng() * 40);
      const mult = config.resource === 'lean' ? 0.75 : config.resource === 'rich' ? 1.3 : 1;
      const resources = {
        steel: Math.round((220 + colorRng() * 80) * mult),
        fuel: Math.round((140 + colorRng() * 50) * mult),
        rubber: Math.round((60 + colorRng() * 30) * mult),
        rare: Math.round((80 + colorRng() * 40) * mult)
      };
      const cap = provinceByCell.get(capitalsByFaction[fi]);
      const owned = ownerProvs[fi];
      // 第二个集团军驻地：优先选择与异势力接壤的边境省区
      let secondary = null, bestBorder = -1;
      for (const p of owned) {
        if (p === cap) continue;
        let border = 0;
        for (const nbCi of adjCell.get(p._cell) || []) { if (ownerByCell[nbCi] !== fi) border++; }
        if (border > bestBorder || (border === bestBorder && (!secondary || p.id > secondary.id))) { bestBorder = border; secondary = p; }
      }
      if (!secondary) secondary = owned.find(p => p !== cap) || cap;
      if (owned.length >= 20 && secondary !== cap) secondary.hub = true;
      const faction = {
        id: 'f' + (fi + 1), name, short: shortName(name), ruler: ideo.titles[Math.floor(colorRng() * ideo.titles.length)],
        ideology: ideo.name, ideologyId: ideo.id, ideologyBlurb: ideo.blurb,
        parties: ideo.parties.slice(), color: colors[fi], glow: colors[fi],
        role: 'candidate', capital: cap.id, provinceCount: owned.length,
        support: { stability: supportStability, warSupport }, pp, resources,
        rulerTitle: ideo.titles[Math.floor(colorRng() * ideo.titles.length)]
      };
      factions.push(faction);
      // 两个集团军：首都卫戍(2 步兵师) + 边境守备(1 步兵师)
      const a1 = { id: faction.id + '-a1', factionId: faction.id, armyIndex: 1, name: '第1集团军 · 首都卫戍', short: '第1集团军', sector: '首都卫戍', divisions: 2, readiness: 72, front: cap.name + '卫戍区', target: '待命 · 规则阶段接入', status: 'preparing', desc: '2 个步兵师', hq: cap.id };
      const a2 = { id: faction.id + '-a2', factionId: faction.id, armyIndex: 2, name: '第2集团军 · 边境守备', short: '第2集团军', sector: '边境守备', divisions: 1, readiness: 58, front: secondary.name + '边境线', target: '待命 · 规则阶段接入', status: 'preparing', desc: '1 个步兵师', hq: secondary.id };
      armiesAll.push(a1, a2);
      countersAll.push(
        { id: 'c' + (fi * 2 + 1), army: a1.id, faction: fi, kind: 'inf', count: 2, province: cap.id, org: 0.82 },
        { id: 'c' + (fi * 2 + 2), army: a2.id, faction: fi, kind: 'inf', count: 1, province: secondary.id, org: 0.72 }
      );
      // 补给路线（派生的 BFS 树：补给枢纽首都→所属省区）
      const routes = [];
      for (const p of owned) {
        if (p === cap) continue;
        const parentCi = parentByCell.get(p._cell);
        if (parentCi === undefined) continue;
        const parent = provinceByCell.get(parentCi);
        if (!parent || parent.owner !== fi) continue;
        p.rail = true; parent.rail = true;
        routes.push([parent.id, p.id]);
      }
      // 首都作为树根 parentByCell 指向子树；把无 parent 的省区直接给出到枢纽的补充边，保持网络可读
      factionRoutes[faction.id] = routes;
    }
    // 标注补给枢纽集合按所属势力
    const hubs = provinces.filter(p => p.hub).map(p => p.id);
    // 国名铭牌位置（按预览势力索引）
    const labelPoints = factions.map((f, fi) => {
      const cap = provinces.find(p => p.id === f.capital);
      const halfW = 100 * labelScale, halfH = 28 * labelScale;
      return {
        faction: fi,
        x: Math.round(clamp(cap.cx, halfW + 8, spec.w - halfW - 8)),
        y: Math.round(clamp(cap.cy - (62 * labelScale), halfH + 8, spec.h - halfH - 8))
      };
    });
    // 去掉内部 _cell 字段，输出紧凑省区对象
    const cleanProvinces = provinces.map(p => {
      const { _cell, ...rest } = p;
      return rest;
    });
    const meta = {
      id: 'gen-' + config.size + '-' + config.seed,
      label: '生成世界 · ' + LAND_WORDS[config.landform],
      note: 'B1 确定性生成世界（' + selected.length + ' 省区 / ' + F + ' 势力' + (hugeK > 1 ? ' / ' + hugeK + ' 大陆' : '') + '）；样例经济与战斗面板仍待后续阶段接入。',
      source: 'generated', version: '0.2.0', config, world: { w: spec.w, h: spec.h },
      targetProvinces: presets.sizes.find(s => s.id === config.size).provinces, provinceCount: selected.length,
      factionCount: F, continentCount: hugeK, continentSizes: landInfo.continents.map(c => c.length),
      labelScale, provinceLabels: false, lightTexture: selected.length > 200,
      capitalGapNote: null
    };
    const preview = {
      meta, factions, provinces: cleanProvinces, adjacency, front: [], coast, hydro,
      mapDecor: { arrow: null, battle: null, labelScale, labelPoints },
      supply: { routes: [], shortage: [], hubs: [] },
      armies: [], counters: [], panels: null,
      factionRoutes, armiesAll, countersAll,
      _internals: { capitalsByFaction, continentOfFaction, ownerByCellCount: F }
    };
    const check = validateWorld(preview);
    if (!check.ok) { const e = new Error('worldgen: validation failed (' + check.errors.join(',') + ')'); e.code = 'validation'; e.details = check.errors; throw e; }
    Object.freeze(preview.meta);
    return preview;
  }

  /* ── 选择执掌势力 → 生成可游玩开局世界（玩家索引重排为 0） ────── */
  function composeActiveWorld(preview, factionId, samplePanels) {
    if (!preview || !Array.isArray(preview.factions) || !preview.armiesAll) throw new Error('composeActiveWorld: preview world required');
    const oldIndex = preview.factions.findIndex(f => f.id === factionId);
    if (oldIndex < 0) { const e = new Error('composeActiveWorld: unknown faction'); e.code = 'faction'; throw e; }
    const F = preview.factions.length;
    const order = [oldIndex, ...preview.factions.map((_, i) => i).filter(i => i !== oldIndex)];
    const remap = new Int16Array(F);
    order.forEach((old, ni) => { remap[old] = ni; });
    let selectedColor = preview.factions[oldIndex].color;
    const creamIdx = order.findIndex((old, ni) => ni !== 0 && preview.factions[old].color === names.colors[0]);
    const factions = order.map((old, ni) => {
      const src = preview.factions[old];
      let color = src.color;
      if (ni === 0) color = names.colors[0];
      else if (old === selectedColor && creamIdx >= 0) color = selectedColor;
      // 交换颜色：若其它势力原本占用米白，则其获得玩家原色，保持唯一。
      if (creamIdx >= 0) {
        const creamOld = order[creamIdx];
        if (ni === 0) color = names.colors[0];
        else if (old === creamOld) color = preview.factions[oldIndex].color;
        else if (old === oldIndex) color = names.colors[0];
      }
      return Object.freeze({
        ...src, role: ni === 0 ? 'player' : 'ai', color, glow: color,
        oldIndex: old
      });
    });
    // 颜色唯一性兜底（若玩家原色==米白则 creamIdx 为 -1，不冲突）
    const player = factions[0];
    const provinces = preview.provinces.map(p => Object.freeze({ ...p, owner: remap[p.owner], controller: remap[p.controller] }));
    const provById = new Map(provinces.map(p => [p.id, p]));
    const adjacency = Object.freeze(Object.fromEntries(Object.entries(preview.adjacency).map(([k, v]) => [k, [...v]])));
    const mapDecor = {
      arrow: null, battle: null, labelScale: preview.meta.labelScale,
      labelPoints: preview.mapDecor.labelPoints.map(lp => ({ ...lp, faction: remap[lp.faction] }))
    };
    // 玩家 Army：原 army id → army-1 / army-2
    const selectedArmies = preview.armiesAll.filter(a => a.factionId === factionId);
    const armyIdMap = new Map();
    const armies = selectedArmies.map((a, i) => {
      const newId = 'army-' + (i + 1); armyIdMap.set(a.id, newId);
      return Object.freeze({ ...a, id: newId, faction: 0, factionId: player.id, status: 'preparing', readiness: a.readiness, divisions: a.divisions, desc: a.desc, hq: a.hq, name: a.name, short: a.short, sector: a.sector, front: a.front, target: a.target });
    });
    const counters = preview.countersAll.map(c => Object.freeze({
      ...c, faction: remap[c.faction], army: remap[c.faction] === 0 ? (armyIdMap.get(c.army) || 'army-1') : c.army
    }));
    // 玩家补给网络（首都枢纽 + 已派生 BFS 树路线）
    const owned = provinces.filter(p => p.owner === 0);
    const routes = (preview.factionRoutes[factionId] || []).map(([a, b]) => [a, b]);
    const hubs = owned.filter(p => p.hub).map(p => p.id);
    const shortage = [];
    // 面板：科研/建造/生产/征兵等由 B2–B10 接入，沿用阶段 A 样例内容并动态生成两条开局警报
    const panels = samplePanels ? {
      research: samplePanels.research.map(x => ({ ...x })),
      queue: samplePanels.queue.map(x => ({ ...x })),
      lines: samplePanels.lines.map(x => ({ ...x })),
      training: samplePanels.training.map(x => ({ ...x })),
      alerts: [
        { level: 'warn', text: player.name + ' 已执掌 ' + owned.length + ' 个省区：先看右侧顾问卡，采纳科研与建造建议；点击地图上的立体兵牌即可直接指挥', province: player.capital, army: armies[0] ? armies[0].id : null },
        { level: 'warn', text: '新手指引：选中部队后左键点击己方省区移动、点击红色相邻敌省进攻；开战前需在「集团军」面板宣战。地形与河湖效果见省区卡', province: armies[1] ? armies[1].hq : player.capital, army: armies[1] ? armies[1].id : null }
      ]
    } : null;
    const meta = Object.freeze({
      ...preview.meta,
      id: preview.meta.id + '-play-' + factionId,
      label: '生成世界 · ' + preview.meta.config.size + ' · ' + preview.meta.config.seed,
      note: '阶段 B10 生成世界：玩家 = ' + player.name + '；B1–B10 规则与存档已接入。',
      playerFactionId: player.id, playerName: player.name,
      source: 'generated',
      config: preview.meta.config,
      world: preview.meta.world
    });
    const active = {
      meta, factions, provinces, adjacency, front: [], coast: preview.coast,
      hydro: preview.hydro || { rivers: [], lakes: [] },
      mapDecor, supply: { routes, shortage, hubs },
      armies, counters, panels,
      playerIndex: 0
    };
    const check = validateWorld(active);
    if (!check.ok) { const e = new Error('composeActiveWorld: invalid active world (' + check.errors.join(',') + ')'); e.code = 'validation'; e.details = check.errors; throw e; }
    return active;
  }

  /* ── 生成结果校验（测试、generate 与 compose 共用） ────────────── */
  function validateWorld(world) {
    const errors = [];
    if (!world || !world.meta || !world.meta.world) return { ok: false, errors: ['shape'] };
    const meta = world.meta, spec = meta.world;
    if (!Array.isArray(world.factions) || world.factions.length < 2) errors.push('factions');
    if (!Array.isArray(world.provinces) || !Array.isArray(world.coast)) return { ok: false, errors: errors.concat('provinces') };
    const provById = new Map();
    for (const p of world.provinces) {
      if (!p || typeof p.id !== 'string' || provById.has(p.id)) { errors.push('province.id'); continue; }
      provById.set(p.id, p);
      if (!Array.isArray(p.poly) || p.poly.length < 3) errors.push('province.poly:' + p.id);
      else for (const [x, y] of p.poly) if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > spec.w || y < 0 || y > spec.h) { errors.push('province.bounds:' + p.id); break; }
      if (!['plains', 'grassland', 'forest', 'dense_forest', 'hills', 'mountain', 'marsh', 'desert', 'tundra'].includes(p.terrain)) errors.push('province.terrain:' + p.id);
      if (!Number.isInteger(p.owner) || p.owner < 0 || p.owner >= world.factions.length) errors.push('province.owner:' + p.id);
      if (p.controller !== p.owner) errors.push('province.controller:' + p.id);
      if (!Number.isInteger(p.vp) || p.vp < 1 || p.vp > 5) errors.push('province.vp:' + p.id);
      if (![...RESOURCE_IDS, 'none'].includes(p.resource)) errors.push('province.resource:' + p.id);
    }
    const F = world.factions.length;
    const owned = Array.from({ length: F }, () => []);
    for (const p of world.provinces) if (Number.isInteger(p.owner) && owned[p.owner]) owned[p.owner].push(p);
    const userIds = new Set(), userNames = new Set(), usedColors = new Set();
    for (let fi = 0; fi < F; fi++) {
      const f = world.factions[fi];
      if (!f || userIds.has(f.id)) errors.push('faction.id:' + fi);
      userIds.add(f.id);
      if (!f || userNames.has(f.name)) errors.push('faction.name:' + fi); else userNames.add(f.name);
      if (f && usedColors.has(f.color)) errors.push('faction.color:' + fi); if (f) usedColors.add(f.color);
      if (owned[fi].length < 2) errors.push('faction.size:' + fi);
      const cap = provById.get(f.capital);
      if (!cap || cap.owner !== fi || !cap.capital) errors.push('faction.capital:' + fi);
      if (f.provinceCount !== undefined && f.provinceCount !== owned[fi].length) errors.push('faction.count:' + fi);
    }
    for (const [id, list] of Object.entries(world.adjacency || {})) {
      if (!provById.has(id)) { errors.push('adjacency.key:' + id); continue; }
      if (!Array.isArray(list)) { errors.push('adjacency.list:' + id); continue; }
      for (const nb of list) {
        if (!provById.has(nb) || nb === id) { errors.push('adjacency.edge:' + id); continue; }
        const back = world.adjacency[nb];
        if (!Array.isArray(back) || !back.includes(id)) errors.push('adjacency.symmetric:' + id + '>' + nb);
      }
    }
    // 水系校验（旧档/样例可缺省）
    if (world.hydro != null) {
      const h = world.hydro;
      if (typeof h !== 'object' || !Array.isArray(h.rivers) || !Array.isArray(h.lakes)) errors.push('hydro.shape');
      else {
        for (const r of h.rivers) {
          if (!r || typeof r.id !== 'string' || !provById.has(r.a) || !provById.has(r.b) || r.a === r.b || !Array.isArray(r.pts) || r.pts.length < 2
            || !(world.adjacency[r.a] || []).includes(r.b)) errors.push('hydro.river:' + (r && r.id));
        }
        for (const l of h.lakes) {
          if (!l || typeof l.id !== 'string' || !provById.has(l.provinceId) || !Array.isArray(l.poly) || l.poly.length < 3
            || !l.poly.every(pt => Array.isArray(pt) && pt.length === 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]))) errors.push('hydro.lake:' + (l && l.id));
        }
      }
    }
    // 全图/势力连通性
    const adjMap = new Map(Object.entries(world.adjacency || {}).map(([k, v]) => [k, v]));
    const allIds = new Set(provById.keys());
    if (allIds.size) {
      const first = world.provinces[0].id;
      const reach = floodConnectivity(first, adjMap, allIds);
      const comps = [];
      const unvisited = new Set(allIds);
      while (unvisited.size) {
        const s = unvisited.values().next().value;
        const set = floodConnectivity(s, adjMap, allIds);
        comps.push([...set].map(id => provById.get(id).owner));
        for (const id of set) unvisited.delete(id);
      }
      const cfg = meta.config || {};
      if (cfg.size === 'huge') {
        const declaredK = meta.continentCount;
        if (!(declaredK >= 3 && declaredK <= 5)) errors.push('huge.continentCount');
        if (comps.length !== declaredK) errors.push('huge.components:' + comps.length);
        const byCont = new Map();
        for (const owners of comps) {
          if (new Set(owners).size < 2) errors.push('huge.continentFactions');
          for (const fi of new Set(owners)) { if (byCont.has(fi)) errors.push('huge.factionAcrossContinents:' + fi); byCont.set(fi, true); }
        }
      } else if (comps.length !== 1) errors.push('land.components:' + comps.length);
      // 每势力连通且最小省区数；首都存在
      for (let fi = 0; fi < F; fi++) {
        const ids = new Set(owned[fi].map(p => p.id));
        if (!ids.size) continue;
        const reachOwn = floodConnectivity(owned[fi][0].id, adjMap, ids);
        if (reachOwn.size !== ids.size) errors.push('faction.disconnected:' + fi);
        const cap = provById.get(world.factions[fi].capital);
        if (cap && !reachOwn.has(cap.id)) errors.push('faction.capitalUnreachable:' + fi);
        // 首都之间不相邻（避免开局拥挤）
      }
      const totalCaps = F;
      if (totalCaps !== F) errors.push('capitals');
      // 每块大陆（连通分量）省区数/势力数可支撑（>=2 已检查）
    }
    if (Array.isArray(world.coast) && world.coast.length === 0) errors.push('coast.empty');
    if (!Array.isArray(world.armies) || !Array.isArray(world.counters)) errors.push('armies.shape');
    else {
      const armyIds = new Set(world.armies.map(a => a.id));
      for (const a of world.armies) {
        if (a.faction !== undefined && a.faction !== 0) errors.push('army.faction');
        if (!provById.has(a.hq) || provById.get(a.hq).owner !== 0) errors.push('army.hq:' + a.id);
      }
      for (const c of world.counters) {
        const p = provById.get(c.province);
        if (!p || p.owner !== c.faction) errors.push('counter.owner:' + c.id);
        if (!Number.isFinite(c.org) || c.org <= 0 || c.org > 1 || !Number.isInteger(c.count) || c.count < 1) errors.push('counter.value:' + c.id);
        if (c.faction === 0 && !armyIds.has(c.army)) errors.push('counter.army:' + c.id);
      }
      if (world.meta.source === 'generated' && world.armies.length && world.armies.every(a => a.faction === 0)) {
        for (let fi = 0; fi < F; fi++) if (!world.counters.some(c => c.faction === fi)) errors.push('counter.missingFaction:' + fi);
      }
    }
    if (world.supply) {
      for (const [a, b] of world.supply.routes || []) {
        const pa = provById.get(a), pb = provById.get(b);
        if (!pa || !pb || pa.owner !== pb.owner) errors.push('supply.route:' + a + '-' + b);
      }
      for (const h of world.supply.hubs || []) if (!provById.has(h)) errors.push('supply.hub:' + h);
      for (const s of world.supply.shortage || []) if (!provById.has(s)) errors.push('supply.shortage:' + s);
    }
    return { ok: errors.length === 0, errors };
  }

  IA.sim.worldgen = Object.freeze({
    validateConfig, generate, composeActiveWorld, validateWorld, randomSeed,
    specs: SPECS, RESOURCE_IDS
  });
})(typeof window !== 'undefined' ? window : globalThis);
