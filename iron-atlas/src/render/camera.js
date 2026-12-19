/* Iron Atlas · 相机：屏幕坐标 ↔ 世界坐标，平移 / 缩放 / 适配安全区 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas;
  if (!IA || !IA.render) return;
  const clamp = IA.core.util.clamp;

  class Camera {
    constructor(world) {
      this.world = { w: world.w, h: world.h };
      this.x = world.w / 2;
      this.y = world.h / 2;
      this.scale = 1;
      this.fitScale = 1;
      this.safe = { x: 0, y: 0, w: 1, h: 1 };
      this.anchorX = 0;
      this.anchorY = 0;
    }

    setSafe(rect, refit) {
      this.safe = { x: rect.x, y: rect.y, w: Math.max(120, rect.w), h: Math.max(120, rect.h) };
      this.anchorX = this.safe.x + this.safe.w / 2;
      this.anchorY = this.safe.y + this.safe.h / 2;
      if (refit) this.fit();
    }

    fit() {
      this.fitScale = Math.min(this.safe.w / this.world.w, this.safe.h / this.world.h);
      this.scale = this.fitScale;
      this.x = this.world.w / 2;
      this.y = this.world.h / 2;
    }

    reset() { this.fit(); }

    zoomAt(sx, sy, factor) {
      const before = this.toWorld(sx, sy);
      const next = clamp(this.scale * factor, this.fitScale * 0.92, this.fitScale * 4.2);
      this.scale = next;
      this.x = before.x - (sx - this.anchorX) / next;
      this.y = before.y - (sy - this.anchorY) / next;
      this.clampCenter();
    }

    panBy(dx, dy) {
      this.x -= dx / this.scale;
      this.y -= dy / this.scale;
      this.clampCenter();
    }

    clampCenter() {
      const padX = this.world.w * 0.16, padY = this.world.h * 0.16;
      this.x = clamp(this.x, padX, this.world.w - padX);
      this.y = clamp(this.y, padY, this.world.h - padY);
    }

    toWorld(sx, sy) {
      return {
        x: (sx - this.anchorX) / this.scale + this.x,
        y: (sy - this.anchorY) / this.scale + this.y
      };
    }

    toScreen(wx, wy) {
      return {
        x: (wx - this.x) * this.scale + this.anchorX,
        y: (wy - this.y) * this.scale + this.anchorY
      };
    }
  }

  IA.render.Camera = Camera;
})(typeof window !== 'undefined' ? window : globalThis);
