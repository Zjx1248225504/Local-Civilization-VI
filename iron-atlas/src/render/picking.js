/* Iron Atlas · 省区拾取：包围盒粗筛 + 点在多边形内 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas;
  if (!IA || !IA.render) return;
  const pointInPoly = IA.core.util.pointInPoly;

  function bbox(poly) {
    let maxX = -Infinity, minX = Infinity, maxY = -Infinity, minY = Infinity;
    for (const p of poly) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
    return { minX, maxX, minY, maxY };
  }

  // 包围盒缓存放在 WeakMap：B1 开局世界省区对象被冻结，不能把缓存字段写回省区。
  const boxCache = new WeakMap();
  function boxOf(p) {
    let b = boxCache.get(p);
    if (!b) { b = bbox(p.poly); boxCache.set(p, b); }
    return b;
  }

  IA.render.pickProvince = function pickProvince(fixture, wx, wy) {
    const provinces = fixture.provinces;
    for (let i = provinces.length - 1; i >= 0; i--) {
      const p = provinces[i];
      const b = boxOf(p);
      if (wx < b.minX || wx > b.maxX || wy < b.minY || wy > b.maxY) continue;
      if (pointInPoly(wx, wy, p.poly)) return p.id;
    }
    return null;
  };
})(typeof window !== 'undefined' ? window : globalThis);
