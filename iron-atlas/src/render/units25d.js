/* Iron Atlas · 2.5D 立体兵牌（Canvas 2D，纯程序化）
 * 四类模型：步兵小组、牵引火炮、装甲车辆、摩托化卡车；绘制面片有明暗与投影，
 * 并按待机/行军/进攻/驻守/战斗状态切换姿态与动作。只读 token，不修改对局状态。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.render = IA.render || {};
  if (IA.render.units25d) return;

  const C = {
    steel: '#8f958d', steelDark: '#4d534d', steelLight: '#c5cabf',
    olive: '#68735d', oliveDark: '#394237', oliveLight: '#9aa58a',
    canvas: '#a79a78', tire: '#1a1c1a', skin: '#c9a57e', wood: '#7a5b3c',
    rifle: '#2a2b27', muzzle: '#ffe6a6', rust: '#7d5a3c'
  };
  function mix(hex, f) {
    const n = parseInt(hex.slice(1), 16);
    const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * f)));
    const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * f)));
    const b = Math.max(0, Math.min(255, Math.round((n & 255) * f)));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  function poly(ctx, pts, fill, stroke, lw) {
    ctx.beginPath();
    pts.forEach((p, i) => { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  }
  function line(ctx, a, b, color, lw) {
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
    ctx.strokeStyle = color; ctx.lineWidth = lw || 1.4; ctx.lineCap = 'round'; ctx.stroke();
  }
  function ellipse(ctx, x, y, rx, ry, fill, stroke, lw, rot) {
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, rot || 0, 0, Math.PI * 2);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  }
  function flash(ctx, x, y, r, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    poly(ctx, [[x, y - r], [x + r * 0.55, y - r * 0.2], [x + r, y], [x + r * 0.45, y + r * 0.25], [x, y + r * 0.7], [x - r * 0.4, y + r * 0.2], [x - r * 0.85, y], [x - r * 0.35, y - r * 0.3]], C.muzzle, null);
    ctx.restore();
  }
  function smoke(ctx, x, y, r, alpha) {
    if (alpha <= 0.02) return;
    ctx.save(); ctx.globalAlpha = alpha;
    ellipse(ctx, x, y, r, r * 0.72, '#c4c0b5', null);
    ellipse(ctx, x + r * 0.7, y - r * 0.45, r * 0.75, r * 0.55, '#d7d3c8', null);
    ctx.restore();
  }
  function basePlate(ctx, col, selected, pulse) {
    ctx.save();
    ellipse(ctx, 0, 11, 27, 10.5, 'rgba(4,10,12,.62)', null);
    ellipse(ctx, 0, 9.5, 23, 7.6, 'rgba(8,20,24,.86)', col, selected ? 2.2 : 1.15);
    if (selected) {
      ctx.setLineDash([5, 4]); ctx.strokeStyle = col; ctx.globalAlpha = 0.55 + pulse * 0.3; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.ellipse(0, 9.5, 29, 11.5, 0, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.restore();
  }

  /* 步兵小组：三名士兵，三面体躯干与头盔，腿部随行军摆动 */
  function drawInfantry(ctx, t, anim, col, selected) {
    const stride = anim === 'march' ? Math.sin(t * 8) : 0;
    const brace = anim === 'defend' ? 2.4 : 0;
    const firing = anim === 'attack' || anim === 'combat';
    const recoil = firing ? Math.max(0, Math.sin(t * 7.5)) : 0;
    const xs = [-12, 0, 13];
    const back = [0, -5, 0];
    for (let i = 0; i < 3; i++) {
      const x = xs[i], y = 8 + back[i] + brace + Math.sin(t * 2.3 + i * 1.7) * (anim === 'idle' ? 0.45 : 0.9);
      const sw = stride * (i === 0 ? -1 : i === 1 ? 1 : 0.6);
      // 后腿与后臂（暗面）
      line(ctx, [x + 2, y - 12], [x + 2 + sw * 2.6, y - 1], C.oliveDark, 2.6);
      line(ctx, [x + 2.3, y - 1], [x + 4.3 + sw * 2.6, y + 2.4], C.tire, 2.1);
      // 前腿
      line(ctx, [x, y - 11], [x - sw * 2.8, y - 0.5], C.olive, 2.7);
      line(ctx, [x - sw * 2.8, y - 0.5], [x - sw * 2.8 + 1.8, y + 2.8], C.tire, 2.2);
      // 躯干：正面 + 侧面 + 顶面
      poly(ctx, [[x - 4.2, y - 20], [x + 3.4, y - 20.5], [x + 4.6, y - 9.5], [x - 3.4, y - 9.2]], i === 1 ? C.olive : C.oliveLight, C.oliveDark, 0.8);
      poly(ctx, [[x + 3.4, y - 20.5], [x + 5.8, y - 18.6], [x + 5.2, y - 10], [x + 4.6, y - 9.5]], C.oliveDark, null);
      // 背包
      poly(ctx, [[x - 6, y - 18.5], [x - 3.4, y - 19.6], [x - 2.8, y - 11.4], [x - 5.6, y - 10.6]], C.rust, '#2d241c', 0.7);
      // 头盔与头
      ellipse(ctx, x + 0.2, y - 22.6, 3.5, 3.7, C.skin, '#4a382a', 0.7);
      ctx.beginPath(); ctx.ellipse(x + 0.2, y - 24, 4.5, 3.1, 0, Math.PI, Math.PI * 2); ctx.fillStyle = C.oliveDark; ctx.fill();
      // 步枪（进攻时水平瞄准）
      const aim = firing ? -2.8 : 0.55;
      const rx = x + (firing ? 5.6 : 4.4) - recoil * (i === 1 ? 1.8 : 0.9);
      const ry = y - (firing ? 15.2 : 12.6);
      ctx.save(); ctx.translate(rx, ry); ctx.rotate(aim + sw * 0.05);
      line(ctx, [0, 0], [15, 0], C.rifle, 1.9);
      line(ctx, [2, 0.8], [6, 2.2], C.wood, 1.6);
      ctx.restore();
      if (firing && i === 1) {
        const fa = 0.35 + 0.55 * Math.max(0, Math.sin(t * 9.3 + 0.5));
        flash(ctx, rx + 15, ry - 0.5, 4.2 + recoil * 1.6, fa);
      }
    }
    if (anim === 'combat') smoke(ctx, -6 + Math.sin(t * 1.4) * 3, -15 - ((t * 6) % 12), 5.2, Math.max(0, 0.32 - ((t * 6) % 12) * 0.02));
  }

  /* 牵引火炮：防盾、炮管、炮轮与炮组，开火时后坐与炮口焰 */
  function drawArtillery(ctx, t, anim, col) {
    const firing = anim === 'attack' || anim === 'combat';
    const recoil = firing ? Math.max(0, Math.sin(t * 4.6)) * 3.4 : 0;
    const roll = anim === 'march' ? t * 7 : 0;
    // 炮架与炮轮
    poly(ctx, [[-18, 1], [-10, -3], [12, -3], [19, 2], [10, 7], [-12, 7]], C.oliveDark, '#20261f', 1);
    ellipse(ctx, -9, 6, 7.4, 7.4, C.tire, C.steelDark, 1.4);
    ellipse(ctx, -9, 6, 3.1, 3.1, C.steel, '#252a25', 1);
    for (let k = 0; k < 4; k++) {
      const a = roll + k * Math.PI / 2;
      line(ctx, [-9 + Math.cos(a) * 2, 6 + Math.sin(a) * 2], [-9 + Math.cos(a) * 6.2, 6 + Math.sin(a) * 6.2], C.steelDark, 1.2);
    }
    ellipse(ctx, 14, 6.2, 5.2, 5.2, C.tire, C.steelDark, 1.3);
    ellipse(ctx, 14, 6.2, 2.1, 2.1, C.steel, '#252a25', 0.9);
    // 大架
    line(ctx, [8, 2], [25, 7], C.olive, 3.2);
    poly(ctx, [[22, 4], [28, 7], [25, 10], [20, 7]], C.oliveDark, null);
    // 防盾：正面与侧面
    poly(ctx, [[-6, -15], [8, -16], [10, 0], [-4, 2]], C.olive, C.oliveDark, 1);
    poly(ctx, [[8, -16], [12, -13.5], [13, -1], [10, 0]], C.oliveDark, null);
    line(ctx, [-4, -11], [7, -12], C.oliveLight, 0.9);
    // 炮管 + 后坐
    ctx.save(); ctx.translate(-2 - recoil, -9); ctx.rotate(-0.33);
    poly(ctx, [[0, -3.6], [25, -2.6], [25, 2.6], [0, 3.4]], C.steelDark, '#222722', 0.9);
    poly(ctx, [[0, -3.6], [25, -2.6], [25, -0.8], [0, -1.4]], C.steelLight, null);
    ellipse(ctx, 25, 0, 1.8, 3.4, C.steelDark, null);
    ctx.restore();
    // 炮组
    for (const [px, py] of [[-16, 0], [-24, 3]]) {
      line(ctx, [px, py - 9], [px - 1, py + 1], C.olive, 2.6);
      line(ctx, [px - 1, py + 1], [px + 1.2, py + 3], C.tire, 2);
      ellipse(ctx, px, py - 12.4, 3, 3.2, C.skin, '#4a382a', 0.7);
      ctx.beginPath(); ctx.ellipse(px, py - 13.6, 4, 2.8, 0, Math.PI, Math.PI * 2); ctx.fillStyle = C.oliveDark; ctx.fill();
    }
    if (firing) {
      const fa = 0.3 + 0.65 * Math.max(0, Math.sin(t * 5.7));
      flash(ctx, 26, -18, 6 + recoil, fa);
      smoke(ctx, 18, -24 - ((t * 7) % 14), 5.4, Math.max(0, 0.34 - ((t * 7) % 14) * 0.02));
    }
  }

  /* 装甲车辆：车体三面、炮塔、履带与负重轮；行军滚轮，开火后坐 */
  function drawArmor(ctx, t, anim, col) {
    const firing = anim === 'attack' || anim === 'combat';
    const recoil = firing ? Math.max(0, Math.sin(t * 4.8 + 0.3)) * 3.2 : 0;
    const roll = anim === 'march' ? t * 10 : 0;
    const bob = anim === 'march' ? Math.sin(t * 9) * 0.6 : 0;
    const brace = anim === 'defend' ? 1.2 : 0;
    ctx.save(); ctx.translate(0, brace + bob);
    // 履带与负重轮
    poly(ctx, [[-23, 3], [-18, -4], [17, -4], [23, 3], [19, 10], [-19, 10]], C.tire, '#0e100e', 1.2);
    for (let i = 0; i < 5; i++) {
      const wx = -16 + i * 8;
      ellipse(ctx, wx, 4.2, 3.4, 3.4, C.steelDark, '#111', 0.8);
      line(ctx, [wx + Math.cos(roll) * 1, 4.2 + Math.sin(roll) * 1], [wx + Math.cos(roll) * 2.7, 4.2 + Math.sin(roll) * 2.7], C.steelLight, 0.9);
    }
    // 车体：顶面、正面、侧面
    poly(ctx, [[-21, -6], [15, -8], [22, -3], [-17, 0]], C.olive, C.oliveDark, 0.9);
    poly(ctx, [[-17, 0], [22, -3], [21, 4], [-18, 6]], C.oliveDark, '#232a22', 1);
    poly(ctx, [[15, -8], [21, -5.5], [22, -3], [21, 4], [19, 1.5]], mix(C.olive, 0.82), null);
    // 炮塔：侧面 + 顶面
    poly(ctx, [[-8, -9], [5, -11], [9, -12], [3, -15], [-10, -13]], C.oliveLight, C.oliveDark, 0.8);
    poly(ctx, [[-10, -13], [3, -15], [11, -12], [5, -10], [-8, -9]], C.olive, C.oliveDark, 0.8);
    // 炮管 + 后坐
    ctx.save(); ctx.translate(7 - recoil, -11.6); ctx.rotate(-0.12);
    line(ctx, [0, 0], [22, -1.2], C.steelDark, 3.4);
    line(ctx, [0, -0.7], [22, -1.9], C.steelLight, 1.1);
    ctx.restore();
    // 车首灯与星徽
    ellipse(ctx, -14, -2.4, 1.6, 1.6, '#f0dfae', C.oliveDark, 0.6);
    line(ctx, [-3, -6], [2, -6.3], col, 1.4);
    // 天线
    line(ctx, [-7, -14], [-12, -20], C.steelDark, 0.9);
    ctx.restore();
    if (firing) {
      const fa = 0.35 + 0.6 * Math.max(0, Math.sin(t * 6.2));
      flash(ctx, 26, -14.5, 5.2 + recoil, fa);
      smoke(ctx, 9, -21 - ((t * 5.5) % 12), 4.4, Math.max(0, 0.28 - ((t * 5.5) % 12) * 0.02));
    }
  }

  /* 摩托化卡车：驾驶室、车斗、帆布篷、车轮与乘员 */
  function drawMotorized(ctx, t, anim, col) {
    const firing = anim === 'attack' || anim === 'combat';
    const roll = anim === 'march' ? t * 9 : 0;
    const bob = anim === 'march' ? Math.sin(t * 8.4) * 0.7 : 0;
    const brace = anim === 'defend' ? 0.8 : 0;
    ctx.save(); ctx.translate(0, brace + bob);
    // 车架
    poly(ctx, [[-22, 2], [20, 0], [23, 9], [-20, 10]], C.oliveDark, '#1d231c', 1.1);
    // 车斗帆布篷：顶面与侧面
    poly(ctx, [[-22, -13], [2, -14.5], [6, -10], [-19, -8.5]], C.canvas, '#6f644b', 0.8);
    poly(ctx, [[-19, -8.5], [6, -10], [6, 3], [-20, 4]], mix(C.canvas, 0.8), '#6f644b', 0.8);
    for (let i = 0; i < 3; i++) line(ctx, [-15 + i * 6.5, -8], [-14.6 + i * 6.5, 2.2], 'rgba(70,60,40,.5)', 0.8);
    // 车斗内乘员
    for (let i = 0; i < 2; i++) {
      const hx = -14 + i * 8, hy = -13 + Math.sin(t * 3 + i) * 0.3;
      ellipse(ctx, hx, hy, 2.5, 2.7, C.skin, '#4a382a', 0.6);
      ctx.beginPath(); ctx.ellipse(hx, hy - 1.1, 3.1, 2.2, 0, Math.PI, Math.PI * 2); ctx.fillStyle = C.oliveDark; ctx.fill();
      if (firing) line(ctx, [hx + 2, hy + 1], [hx + 10, hy - 0.6], C.rifle, 1.4);
    }
    // 驾驶室
    poly(ctx, [[6, -10], [16, -9.6], [18, 1.5], [6, 3]], C.olive, C.oliveDark, 0.9);
    poly(ctx, [[7.2, -8.8], [14, -8.5], [14.6, -4.2], [7.2, -4.4]], '#9aa7a0', '#3a443d', 0.7);
    line(ctx, [8.5, -6.4], [13.6, -6.2], 'rgba(230,240,230,.55)', 0.9);
    poly(ctx, [[16, -9.6], [20, -6], [21, 1.5], [18, 1.5]], mix(C.olive, 0.8), null);
    // 保险杠与灯
    poly(ctx, [[19, 2], [24, 1.5], [24, 4], [19.5, 4.5]], C.steelDark, null);
    ellipse(ctx, 20.6, -3.6, 1.5, 1.5, '#f0dfae', C.steelDark, 0.6);
    // 车轮
    for (const wx of [-15, 14]) {
      ellipse(ctx, wx, 7.4, 6.2, 6.2, C.tire, '#0d0f0d', 1.2);
      ellipse(ctx, wx, 7.4, 2.6, 2.6, C.steel, C.steelDark, 0.8);
      const a = roll;
      line(ctx, [wx + Math.cos(a) * 1.2, 7.4 + Math.sin(a) * 1.2], [wx + Math.cos(a) * 4.8, 7.4 + Math.sin(a) * 4.8], C.steelLight, 1.1);
    }
    ctx.restore();
    if (firing) {
      const fa = 0.3 + 0.5 * Math.max(0, Math.sin(t * 8.2));
      flash(ctx, 8, -17.5, 3.1, fa);
      smoke(ctx, 0, -22 - ((t * 4.4) % 11), 3.8, Math.max(0, 0.24 - ((t * 4.4) % 11) * 0.02));
    }
  }

  const TYPE_LABEL = { inf: '步', arty: '炮', armor: '装', motorized: '摩', infantry: '步' };
  const ACTION_LABEL = { idle: '待机', defend: '驻守', march: '行军', attack: '进攻', combat: '交战', hold: '驻守' };

  function drawToken(ctx, token, t, selected, scaleIndex) {
    const col = token.color || '#5bdbea';
    const anim = token.action || 'idle';
    const type = token.type === 'infantry' ? 'inf' : token.type;
    ctx.save();
    ctx.translate(token.x, token.y);
    const k = token.k || 1;
    ctx.scale(k, k);
    const phase = token.phase || 0;
    const tt = t + phase;
    poly(ctx, [[-1, 12], [1, 12], [1, 15], [-1, 15]], 'rgba(0,0,0,.35)', null);
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 3;
    basePlate(ctx, col, selected, 0.5 + 0.5 * Math.sin(tt * 2));
    ctx.restore();
    // 模型本体（按兵种）
    if (type === 'arty') drawArtillery(ctx, tt, anim, col);
    else if (type === 'armor') drawArmor(ctx, tt, anim, col);
    else if (type === 'motorized') drawMotorized(ctx, tt, anim, col);
    else drawInfantry(ctx, tt, anim, col, selected);
    // 兵种角标与组织度
    ctx.fillStyle = 'rgba(4,15,23,.92)';
    ctx.fillRect(-29, -7, 12, 12);
    ctx.strokeStyle = col; ctx.lineWidth = 0.9; ctx.strokeRect(-29, -7, 12, 12);
    ctx.fillStyle = '#f0e7d2'; ctx.font = '700 9px "Microsoft YaHei", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(TYPE_LABEL[type] || '步', -23, -0.6);
    // 组织度条
    ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fillRect(-21, 17, 42, 2.6);
    ctx.fillStyle = col; ctx.fillRect(-21, 17, 42 * Math.max(0, Math.min(1, token.org == null ? 1 : token.org)), 2.6);
    if (token.quietLabel && anim !== 'idle') {
      ctx.font = '600 8px "Microsoft YaHei", sans-serif'; ctx.fillStyle = 'rgba(240,231,210,.86)'; ctx.textAlign = 'center';
      ctx.fillText(ACTION_LABEL[anim] || '', 0, 25);
    }
    ctx.restore();
  }

  IA.render.units25d = Object.freeze({ drawToken, ACTION_LABEL, TYPE_LABEL });
})(typeof window !== 'undefined' ? window : globalThis);
