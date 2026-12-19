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

  IA.render.pickProvince = function pickProvince(fixture, wx, wy) {
    const provinces = fixture.provinces;
    for (let i = provinces.length - 1; i >= 0; i--) {
      const p = provinces[i];
      const b = p._box || (p._box = bbox(p.poly));
      if (wx < b.minX || wx > b.maxX || wy < b.minY || wy > b.maxY) continue;
      if (pointInPoly(wx, wy, p.poly)) return p.id;
    }
    return null;
  };
})(typeof window !== 'undefined' ? window : globalThis);
