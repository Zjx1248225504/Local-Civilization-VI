/* Iron Atlas · 单一命名空间（正式工程不创建其他全局变量） */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.core = IA.core || {};
  IA.data = IA.data || {};
  IA.sim = IA.sim || {};
  IA.render = IA.render || {};
  IA.ui = IA.ui || {};

  IA.core.util = Object.freeze({
    clamp(v, a, b) { return Math.max(a, Math.min(b, v)); },
    lerp(a, b, t) { return a + (b - a) * t; },
    easeInOut(t) { return t * t * (3 - 2 * t); },
    pointInPoly(x, y, poly) {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
        const hit = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-9) + xi);
        if (hit) inside = !inside;
      }
      return inside;
    }
  });
})(typeof window !== 'undefined' ? window : globalThis);
