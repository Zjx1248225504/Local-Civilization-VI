/* Iron Atlas · 开局世界预设（阶段 A 壳层与 B1 共用口径）
 * 2026-12-19 调整：大型大陆沿用原巨型世界规模；巨型世界为多大陆特大型世界。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.data = IA.data || {};
  IA.data.presets = Object.freeze({
    sizes: Object.freeze([
      Object.freeze({ id: 'small', label: '小型战区', provinces: 72, minFactions: 4, maxFactions: 6, sub: '约 72 省区', note: '势力 4–6 · 一隅争霸', detail: '单块陆地与近岸岛屿，补给线短、开局紧凑。' }),
      Object.freeze({ id: 'standard', label: '标准地区', provinces: 144, minFactions: 6, maxFactions: 10, sub: '约 144 省区', note: '势力 6–10 · 诸国并立', detail: '多国接壤的中等战区，适合作为默认起点。' }),
      Object.freeze({ id: 'large', label: '大型大陆', provinces: 360, minFactions: 10, maxFactions: 16, sub: '约 360 省区', note: '势力 10–16 · 原巨型规模', detail: '沿用原“巨型世界”的大小设置：一整块广域大陆与内海、长战线与更大工业纵深。' }),
      Object.freeze({ id: 'huge', label: '巨型世界', provinces: 600, minFactions: 16, maxFactions: 24, sub: '约 600 省区', note: '势力 16–24 · 多大陆重洋', detail: '特大型世界地图：3–5 块大小不一的大陆隔海相望，每块大陆至少容纳 2 个势力；跨海作战在阶段 C4 接入。', multiContinent: true })
    ]),
    landforms: Object.freeze([
      Object.freeze({ id: 'continent', label: '大陆与内海', sub: '完整大陆', note: '内海切开战线' }),
      Object.freeze({ id: 'coast', label: '破碎海岸', sub: '半岛纵深', note: '长海岸与峡湾' }),
      Object.freeze({ id: 'islands', label: '群岛湾流', sub: '多岛陆桥', note: '跳岛与海权要冲' })
    ]),
    resources: Object.freeze([
      Object.freeze({ id: 'lean', label: '匮乏', sub: '资源紧张', note: '精打细算' }),
      Object.freeze({ id: 'standard', label: '标准', sub: '均衡产出', note: '推荐起点' }),
      Object.freeze({ id: 'rich', label: '丰沛', sub: '资源充足', note: '大工业战' })
    ]),
    difficulties: Object.freeze([
      Object.freeze({ id: 'cadet', label: '见习参谋', sub: '宽松节奏', note: '熟悉系统' }),
      Object.freeze({ id: 'balanced', label: '均衡局势', sub: '标准对抗', note: '推荐开局' }),
      Object.freeze({ id: 'hardened', label: '铁血危局', sub: '强硬对手', note: '承压推演' })
    ]),
    seed: Object.freeze({ maxLength: 24, default: 'HL-0714' })
  });
})(typeof window !== 'undefined' ? window : globalThis);
