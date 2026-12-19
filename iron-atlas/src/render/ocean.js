/* Iron Atlas · 海洋动态层（Canvas 2D，离屏半分辨率，只绘制真正水域）
 * 静态底图不动；本层在底图之上、兵牌叠加层之下绘制涌浪、波光与岸边泡沫。
 * 通过世界海洋遮罩（陆地挖空）限制效果，不遮挡陆地与文字；减少动态效果时冻结。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.render = IA.render || {};
  if (IA.render.ocean) return;

  function hashText(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function lcg(seed) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; }

  function create(initialFixture) {
    let fixture = initialFixture;
    let world = fixture.meta.world;
    let mask = null, fx = null, fctx = null, fxW = 0, fxH = 0, vw = 0, vh = 0;
    let glints = [];
    let coast = [];

    function rebuild() {
      world = fixture.meta.world;
      mask = document.createElement('canvas');
      const ms = 0.5;
      mask.width = Math.max(1, Math.round(world.w * ms));
      mask.height = Math.max(1, Math.round(world.h * ms));
      const mc = mask.getContext('2d');
      mc.setTransform(ms, 0, 0, ms, 0, 0);
      mc.fillStyle = '#ffffff';
      mc.fillRect(0, 0, world.w, world.h);
      mc.globalCompositeOperation = 'destination-out';
      mc.fillStyle = '#000000';
      for (const p of fixture.provinces || []) {
        if (!Array.isArray(p.poly) || p.poly.length < 3) continue;
        mc.beginPath();
        p.poly.forEach((pt, i) => { if (i) mc.lineTo(pt[0], pt[1]); else mc.moveTo(pt[0], pt[1]); });
        mc.closePath(); mc.fill();
        // 岸边留出极窄的浅水带，避免泡沫压到省区边界上
        mc.strokeStyle = 'rgba(0,0,0,.55)'; mc.lineWidth = 2.2; mc.stroke();
      }
      mc.globalCompositeOperation = 'source-over';
      const rng = lcg(hashText((fixture.meta && fixture.meta.id) || 'iron-atlas'));
      glints = [];
      const n = Math.min(320, Math.max(110, Math.round((world.w * world.h) / 7200)));
      for (let i = 0; i < n; i++) {
        glints.push({
          x: rng() * world.w, y: rng() * world.h,
          len: 7 + rng() * 20, phase: rng() * Math.PI * 2, speed: 0.12 + rng() * 0.28,
          drift: 4 + rng() * 10, alpha: 0.3 + rng() * 0.4
        });
      }
      coast = Array.isArray(fixture.coast) ? fixture.coast : [];
    }

    function resize(nextW, nextH) {
      vw = nextW; vh = nextH;
      fxW = Math.max(1, Math.round(vw * 0.5));
      fxH = Math.max(1, Math.round(vh * 0.5));
      if (!fx) { fx = document.createElement('canvas'); fctx = fx.getContext('2d'); }
      fx.width = fxW; fx.height = fxH;
    }

    function strokeLine(c, x1, y1, x2, y2) { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); }

    function draw(ctx, camera, mode, now, reduced) {
      if (!fctx || !mask || !vw || !vh) return;
      const t = reduced ? 0 : now;
      const s = camera.scale;
      const dx = camera.anchorX - camera.x * s, dy = camera.anchorY - camera.y * s;
      const supply = mode === 'supply';
      const terrain = mode === 'terrain';
      fctx.setTransform(1, 0, 0, 1, 0, 0);
      fctx.clearRect(0, 0, fxW, fxH);
      fctx.setTransform(0.5 * s, 0, 0, 0.5 * s, 0.5 * dx, 0.5 * dy);
      const x0 = Math.max(0, -dx / s - 40), y0 = Math.max(0, -dy / s - 40);
      const x1 = Math.min(world.w, (vw - dx) / s + 40), y1 = Math.min(world.h, (vh - dy) / s + 40);
      const tint = supply ? '91,219,234' : terrain ? '156,198,190' : '196,206,188';

      // 1) 大尺度涌浪明暗带：缓慢横向平移的正弦带
      fctx.save();
      fctx.lineCap = 'round';
      const bandGap = Math.max(46, Math.min(96, 56 / Math.max(0.6, s) * 1.0));
      for (let y = Math.floor(y0 / bandGap) * bandGap; y < y1 + bandGap; y += bandGap) {
        const shift = Math.sin(t * 0.18 + y * 0.013) * 26;
        const alpha = 0.09 + 0.05 * (0.5 + 0.5 * Math.sin(t * 0.22 + y * 0.021));
        fctx.strokeStyle = 'rgba(' + tint + ',' + alpha.toFixed(3) + ')';
        fctx.lineWidth = Math.max(11, 19 / Math.max(0.7, s));
        fctx.beginPath();
        for (let x = x0 - 40; x <= x1 + 40; x += 34) {
          const wy = y + Math.sin((x + shift) * 0.008 + t * 0.25) * 7 + Math.sin(x * 0.003 - t * 0.12) * 11;
          if (x === x0 - 40) fctx.moveTo(x, wy); else fctx.lineTo(x, wy);
        }
        fctx.stroke();
        // 波峰亮线：比涌浪窄，随相位上下浮动
        fctx.strokeStyle = 'rgba(' + (supply ? '150,235,245' : '176,214,208') + ',' + (0.10 + 0.08 * (0.5 + 0.5 * Math.sin(t * 0.35 + y * 0.03))).toFixed(3) + ')';
        fctx.lineWidth = Math.max(1.2, 1.8 / Math.max(0.75, s));
        fctx.beginPath();
        for (let x = x0 - 40; x <= x1 + 40; x += 26) {
          const wy = y - 7 + Math.sin((x + shift * 1.4) * 0.011 + t * 0.35 + 1.4) * 5 + Math.sin(x * 0.004 + t * 0.18) * 6;
          if (x === x0 - 40) fctx.moveTo(x, wy); else fctx.lineTo(x, wy);
        }
        fctx.stroke();
      }
      fctx.restore();

      // 2) 波光与短浪脊
      if (x1 > x0 && y1 > y0) {
        fctx.save();
        fctx.lineCap = 'round';
        for (const g of glints) {
          if (g.x < x0 - 20 || g.x > x1 + 20 || g.y < y0 - 20 || g.y > y1 + 20) continue;
          const sway = Math.sin(t * g.speed + g.phase);
          const a = g.alpha * (0.45 + 0.55 * (0.5 + 0.5 * sway));
          if (a < 0.04) continue;
          const px = g.x + Math.sin(t * 0.08 + g.phase) * g.drift;
          const py = g.y + Math.cos(t * 0.11 + g.phase * 1.7) * 3;
          const ln = g.len * (0.72 + 0.28 * Math.abs(sway));
          fctx.strokeStyle = 'rgba(' + (supply ? '150,235,245' : '226,232,220') + ',' + a.toFixed(3) + ')';
          fctx.lineWidth = Math.max(1, 1.5 / Math.max(0.8, s));
          fctx.beginPath(); fctx.moveTo(px - ln * 0.5, py);
          fctx.quadraticCurveTo(px, py - 2.2, px + ln * 0.5, py + 0.6);
          fctx.stroke();
        }
        fctx.restore();
      }

      // 3) 岸边泡沫：沿实际海岸线流动的短线，经海洋遮罩裁掉陆地一侧
      if (coast.length && !supply) {
        fctx.save();
        fctx.lineCap = 'round';
        fctx.strokeStyle = 'rgba(231,235,215,0.46)';
        fctx.lineWidth = Math.max(3.5, 7 / Math.max(0.75, s));
        if (!reduced) { fctx.setLineDash([7, 12]); fctx.lineDashOffset = -(t * 9) % 19; }
        fctx.beginPath();
        for (const e of coast) {
          const mx = (e.p[0] + e.q[0]) * 0.5, my = (e.p[1] + e.q[1]) * 0.5;
          if (mx < x0 || mx > x1 || my < y0 || my > y1) continue;
          fctx.moveTo(e.p[0], e.p[1]); fctx.lineTo(e.q[0], e.q[1]);
        }
        fctx.stroke();
        fctx.setLineDash([]);
        fctx.restore();
      }

      // 4) 海洋遮罩：只保留真正的水域
      fctx.globalCompositeOperation = 'destination-in';
      fctx.setTransform(0.5 * s, 0, 0, 0.5 * s, 0.5 * dx, 0.5 * dy);
      fctx.drawImage(mask, 0, 0, world.w, world.h);
      fctx.globalCompositeOperation = 'source-over';

      // 主画布位于 DPR 变换下：按 CSS 像素铺满视口，坐标已与底图/镜头对齐
      ctx.drawImage(fx, 0, 0, vw, vh);
    }

    function setWorld(next) {
      fixture = next;
      rebuild();
    }

    rebuild();
    return { resize, draw, setWorld, rebuild };
  }

  IA.render.ocean = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
