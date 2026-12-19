/* Iron Atlas · 可序列化确定性 PRNG（模拟流；与世界生成内部 RNG 隔离）
 * sfc32 + xmur3 种子扩展；状态仅含 4 个 uint32 字段，可直接 JSON 序列化。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.core = IA.core || {};

  function xmur3(str) {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      h ^= h >>> 16;
      return h >>> 0;
    };
  }

  const U32 = 4294967296;
  function normalize(state) {
    if (!state || typeof state !== 'object') throw new Error('rng: state required');
    const out = {
      a: Number(state.a) >>> 0,
      b: Number(state.b) >>> 0,
      c: Number(state.c) >>> 0,
      d: Number(state.d) >>> 0
    };
    for (const k of ['a', 'b', 'c', 'd']) {
      if (!Number.isFinite(Number(state[k]))) throw new Error('rng: invalid state.' + k);
      if (Number(state[k]) < 0 || Number(state[k]) >= U32 || Math.floor(Number(state[k])) !== Number(state[k])) throw new Error('rng: state.' + k + ' must be uint32');
    }
    return out;
  }

  function next(state) {
    const s = state;
    let a = s.a >>> 0, b = s.b >>> 0, c = s.c >>> 0, d = (s.d + 1) >>> 0;
    let t = (a + b) | 0;
    t = (t + d) | 0;
    a = (b ^ (b >>> 9)) >>> 0;
    b = (c + (c << 3)) | 0;
    b >>>= 0;
    c = ((c << 21) | (c >>> 11)) >>> 0;
    c = (c + t) | 0;
    c >>>= 0;
    s.a = a; s.b = b; s.c = c; s.d = d;
    return (t >>> 0) / U32;
  }

  function create(seed) {
    const h = xmur3(String(seed));
    const state = { a: h(), b: h(), c: h(), d: h() };
    for (let i = 0; i < 12; i++) next(state);
    return state;
  }

  function snapshot(state) {
    const s = normalize(state);
    return { a: s.a, b: s.b, c: s.c, d: s.d };
  }

  function restore(snap) {
    return normalize(snap);
  }

  function clone(state) { return snapshot(state); }

  IA.core.rng = Object.freeze({ create, next, snapshot, restore, clone });
})(typeof window !== 'undefined' ? window : globalThis);
