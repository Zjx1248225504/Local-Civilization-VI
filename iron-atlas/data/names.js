/* Iron Atlas · 原创名称池、意识形态与版画色板（B1 世界生成使用）
 * 所有名称为本作原创组合，仅用于架空世界；不指涉现实国家、人物、政党或事件。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.data = IA.data || {};
  IA.data.names = Object.freeze({
    factions: Object.freeze([
      '阿斯特兰王国', '瑟兰共同体', '奥兰公国', '维斯提亚王国', '卡洛文共和国', '北岭联合邦',
      '灰潮共和国', '银湾自治领', '铁桥工团', '双河公国', '赤松联邦', '镜湖共和国',
      '瑟原侯国', '东岚海国', '石垣共同体', '金穗原联合', '苍岩联邦', '风蚀滩行会',
      '南屏议会', '塔尔渡公国', '鹰巢共和国', '礁港同盟', '潮汐自治领', '白垩公约',
      '冷杉帝国', '琥珀自由市', '铁砧联邦', '晓星王国', '白瓷共和国', '灰塔共和国',
      '银杉公国', '雾海联合', '砂洲同盟', '晚钟共同体', '长河帝国', '霜原共和国'
    ]),
    ideologies: Object.freeze([
      Object.freeze({ id: 'parliament', name: '议会共和', blurb: '稳定度与政治点数', titles: Object.freeze(['首相', '摄政议会', '执政官']), parties: Object.freeze(['联邦派', '工业同盟', '农本会']) }),
      Object.freeze({ id: 'crown', name: '王权保守', blurb: '稳定与战争支持', titles: Object.freeze(['国王', '女王', '大公']), parties: Object.freeze(['王党', '贵族院', '乡绅会']) }),
      Object.freeze({ id: 'junta', name: '军务集权', blurb: '征兵与陆军组织', titles: Object.freeze(['护国公', '督政官', '总司令']), parties: Object.freeze(['参谋本部', '国防委员会', '秩序同盟']) }),
      Object.freeze({ id: 'reform', name: '革新联合', blurb: '科研与建造', titles: Object.freeze(['战时内阁', '执行委员会', '执政官']), parties: Object.freeze(['革新派', '工团联合会', '公民同盟']) })
    ]),
    // 版画/旧地图印刷色板：第一色为 D 主题的米白（执掌势力使用），其余为低饱和矿物与植物色。
    colors: Object.freeze([
      '#d6c8a8', '#b53a2e', '#6f8f7a', '#c2954f', '#7a6a9a', '#4e7b8a',
      '#a5654a', '#8b8c5a', '#9a6b7d', '#6f7f9a', '#b99a6b', '#7c5b4b',
      '#4f8f86', '#c17a54', '#86896f', '#9c5a63', '#5b6b8a', '#a89e6b',
      '#aa6e85', '#6a8d68', '#8a6fb0', '#bf8a4e', '#5a8aa0', '#a86a4b'
    ]),
    provincePrefixes: Object.freeze([
      '北', '南', '东', '西', '上', '下', '新', '古', '大', '小', '长', '赤', '青', '白', '黑', '金',
      '银', '铁', '石', '风', '雾', '霜', '松', '柳', '枫', '云', '星', '月', '雪', '雨', '山', '河',
      '海', '湖', '林', '泉', '沙', '草', '花', '竹'
    ]),
    provinceSuffixes: Object.freeze([
      '原', '野', '川', '谷', '岭', '峰', '坡', '滩', '湾', '港', '城', '镇', '关', '渡', '堡', '集',
      '坪', '坳', '塬', '泽', '林', '桥', '洲', '岛', '峡', '门', '口', '丘', '原', '野', '川', '谷',
      '泉', '洲', '汀', '渚', '驿', '坊', '台', '关'
    ]),
    resourceNames: Object.freeze({ steel: '钢铁', fuel: '燃料', rubber: '橡胶', rare: '稀有金属', none: '—' }),
    countrySuffixPattern: /(王国|共同体|公国|共和国|联合邦|自治领|工团|联邦|侯国|海国|联合|行会|议会|同盟|公约|帝国|自由市)$/
  });
})(typeof window !== 'undefined' ? window : globalThis);
