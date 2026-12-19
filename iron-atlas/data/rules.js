/* Iron Atlas · B2 规则数据表（政治、法案、意识形态、历法与速度）
 * 纯数据，深度冻结；名称/说明为原创架空设定，不与现实国家、人物、政党或事件对应。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.data = IA.data || {};

  function freezeDeep(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const v of Object.values(value)) freezeDeep(v);
    }
    return value;
  }

  IA.data.rules = freezeDeep({
    version: '0.3.0',
    calendar: {
      startYear: 437,
      startHour: 6,          // 第 1 日 06:00 开局
      hoursPerDay: 24,
      daysPerMonth: 30,
      months: ['初春月', '仲春月', '暮春月', '初夏月', '仲夏月', '暮夏月', '初秋月', '仲秋月', '暮秋月', '初冬月', '仲冬月', '暮冬月']
    },
    speedHoursPerSecond: [0, 1, 2, 4, 8, 16],
    politics: {
      basePpDaily: 2.4,
      stabilityFactorBase: 0.75,
      stabilityFactorScale: 0.5,
      recommendedMinStability: 30,
      defaultLaws: { conscription: 'volunteer', economy: 'civilian' }
    },
    lawCategories: ['conscription', 'economy'],
    lawCategoryLabels: { conscription: '征兵法案', economy: '经济法案' },
    laws: {
      conscription: [
        {
          id: 'volunteer', label: '志愿兵役', order: 0, cost: 20, cooldownDays: 15,
          desc: '基础征兵体制：仅招募志愿兵，几乎不扰动社会。',
          summary: '即时 稳定 +1；人力基准 1.5%',
          prereq: {},
          effects: { stability: 1, warSupport: 0 },
          modifiers: { manpowerRatio: 0.015 }
        },
        {
          id: 'limited', label: '有限征兵', order: 1, cost: 35, cooldownDays: 20,
          desc: '扩大征召范围，补充常备与预备役；社会承压，但士气上扬。',
          summary: '即时 稳定 −2 / 战支 +2；每日 战支 +0.02、稳定 −0.01、PP −0.05；人力基准 2.5%',
          prereq: { stabilityMin: 40 },
          effects: { stability: -2, warSupport: 2 },
          modifiers: { ppDailyFlat: -0.05, stabilityDaily: -0.01, warSupportDaily: 0.02, manpowerRatio: 0.025 }
        },
        {
          id: 'universal', label: '普遍义务兵役', order: 2, cost: 70, cooldownDays: 30,
          desc: '适龄人口大规模服役；需要较高的战争支持度。',
          summary: '即时 稳定 −4 / 战支 +3；每日 战支 +0.05、稳定 −0.02；人力基准 4.0%；陆军组织 +5%',
          prereq: { warSupportMin: 60 },
          effects: { stability: -4, warSupport: 3 },
          modifiers: { stabilityDaily: -0.02, warSupportDaily: 0.05, manpowerRatio: 0.04, armyOrgMult: 0.05 }
        },
        {
          id: 'total', label: '全民动员', order: 3, cost: 110, cooldownDays: 45,
          desc: '国家进入总体战体制；须处于战争状态，并付出高昂稳定度代价。',
          summary: '即时 稳定 −8 / 战支 +6；每日 战支 +0.09、稳定 −0.05；人力基准 6.0%；陆军组织 +8%',
          prereq: { atWar: true },
          effects: { stability: -8, warSupport: 6 },
          modifiers: { stabilityDaily: -0.05, warSupportDaily: 0.09, manpowerRatio: 0.06, armyOrgMult: 0.08 }
        }
      ],
      economy: [
        {
          id: 'civilian', label: '民用经济', order: 0, cost: 20, cooldownDays: 15,
          desc: '优先民用生产与民生；工厂产出与建造效率较低。',
          summary: '即时 稳定 +1；消费品占用 38%、工厂产出 −12%、建造速度 −10%',
          prereq: {},
          effects: { stability: 1, warSupport: 0 },
          modifiers: { consumerGoods: 0.38, factoryOutputMult: -0.12, constructionSpeedMult: -0.10 }
        },
        {
          id: 'partial', label: '部分动员', order: 1, cost: 40, cooldownDays: 20,
          desc: '民用工业部分转向军工，并开始增加政治点数产出。',
          summary: '即时 稳定 −2 / 战支 +1；每日 PP +0.10、稳定 −0.01；消费品占用 28%',
          prereq: { stabilityMin: 40 },
          effects: { stability: -2, warSupport: 1 },
          modifiers: { ppDailyFlat: 0.10, stabilityDaily: -0.01, consumerGoods: 0.28 }
        },
        {
          id: 'war', label: '战时经济', order: 2, cost: 80, cooldownDays: 30,
          desc: '全面转入战时生产；需要较高的战争支持度支撑。',
          summary: '即时 稳定 −4 / 战支 +2；每日 PP +0.20、稳定 −0.01、战支 +0.01；消费品占用 18%、工厂产出 +15%、建造速度 +12%',
          prereq: { warSupportMin: 55 },
          effects: { stability: -4, warSupport: 2 },
          modifiers: { ppDailyFlat: 0.20, stabilityDaily: -0.01, warSupportDaily: 0.01, consumerGoods: 0.18, factoryOutputMult: 0.15, constructionSpeedMult: 0.12 }
        },
        {
          id: 'totalWar', label: '总动员经济', order: 3, cost: 120, cooldownDays: 45,
          desc: '全部工业服务于战争；须处于战争状态。',
          summary: '即时 稳定 −7 / 战支 +4；每日 PP +0.35、稳定 −0.03、战支 +0.03；消费品占用 8%、工厂产出 +30%、建造速度 +25%',
          prereq: { atWar: true },
          effects: { stability: -7, warSupport: 4 },
          modifiers: { ppDailyFlat: 0.35, stabilityDaily: -0.03, warSupportDaily: 0.03, consumerGoods: 0.08, factoryOutputMult: 0.30, constructionSpeedMult: 0.25 }
        }
      ]
    },
    ideologies: {
      parliament: {
        label: '议会共和',
        summary: '初始 稳定 +4 / PP +8；每日 PP 倍率 +15%、稳定度 +0.02',
        initial: { pp: 8, stability: 4, warSupport: 0 },
        modifiers: { ppDailyMult: 0.15, stabilityDaily: 0.02 }
      },
      crown: {
        label: '王权保守',
        summary: '初始 稳定 +6 / 战支 +3；每日 战支 +0.02、PP 倍率 −5%',
        initial: { pp: 0, stability: 6, warSupport: 3 },
        modifiers: { ppDailyMult: -0.05, warSupportDaily: 0.02 }
      },
      junta: {
        label: '军务集权',
        summary: '初始 战支 +8 / 稳定 −2；每日 战支 +0.03、PP 倍率 −5%；人力修正 +10%、陆军组织 +5%',
        initial: { pp: 0, stability: -2, warSupport: 8 },
        modifiers: { ppDailyMult: -0.05, warSupportDaily: 0.03, manpowerRatioMult: 0.10, armyOrgMult: 0.05 }
      },
      reform: {
        label: '革新联合',
        summary: '初始 稳定 −2 / 战支 −2 / PP +4；每日 PP 倍率 +10%、稳定度 +0.01；科研 +5%、建造 +10%',
        initial: { pp: 4, stability: -2, warSupport: -2 },
        modifiers: { ppDailyMult: 0.10, stabilityDaily: 0.01, researchSpeedMult: 0.05, constructionSpeedMult: 0.10 }
      }
    },
    research: {
      basePointsPerDay: 10,
      initialSlots: 2,
      maxSlots: 4,
      categories: ['infantry', 'artillery', 'armor', 'industry', 'doctrine'],
      categoryLabels: { infantry: '步兵', artillery: '火炮', armor: '装甲', industry: '工业', doctrine: '陆军学说' },
      techs: [
        { id: 'inf_eq_1', name: '步兵装备改良 I', category: 'infantry', cost: 20, prereq: [], effects: {}, unlocks: ['步兵装备 II 型号'], desc: '改进制式步枪与班用机枪，为后续步兵装备与支援连奠定基础。' },
        { id: 'inf_support_1', name: '支援连装备', category: 'infantry', cost: 28, prereq: ['inf_eq_1'], effects: { armyOrgMult: 0.02 }, unlocks: ['支援装备 I 型号', '支援连：机枪连'], desc: '为步兵师配发迫击炮、机枪与补给支援装备。' },
        { id: 'inf_engineer', name: '工兵与野战工事', category: 'infantry', cost: 35, prereq: ['inf_eq_1'], effects: { entrenchmentBonus: 0.10 }, unlocks: ['支援连：工兵连', '工事构筑效率 +10%'], desc: '训练工兵并改良野战堑壕，提高驻守工事效率（战斗在 B7 接入）。' },
        { id: 'inf_eq_2', name: '步兵装备改良 II', category: 'infantry', cost: 45, prereq: ['inf_eq_1'], effects: { infantrySoftAttackMult: 0.08 }, unlocks: ['步兵装备 III 型号'], desc: '半自动步枪与新型班组武器提升步兵火力。' },
        { id: 'inf_at', name: '便携反装甲武器', category: 'infantry', cost: 55, prereq: ['inf_eq_2'], effects: { infantryHardAttackMult: 0.15 }, unlocks: ['反坦克步枪型号'], desc: '为步兵班配发反装甲武器，提升对装甲目标硬攻。' },
        { id: 'inf_art_support', name: '团属火炮支援', category: 'infantry', cost: 65, prereq: ['inf_eq_2'], effects: { infantrySoftAttackMult: 0.10 }, unlocks: ['团属支援火炮'], desc: '把轻火炮下放到团级，增强步兵师软攻。' },
        { id: 'inf_elite', name: '精锐步兵条令', category: 'infantry', cost: 80, prereq: ['inf_engineer', 'inf_art_support'], effects: { armyOrgMult: 0.05, infantryDefenseMult: 0.10 }, unlocks: ['学说：精锐步兵'], desc: '整合工兵、火力与训练，提高步兵组织度与防御。' },

        { id: 'art_1', name: '野战火炮 I', category: 'artillery', cost: 24, prereq: [], effects: {}, unlocks: ['野战火炮 II 型号'], desc: '新型 75mm 级野战炮，提高炮兵基础火力。' },
        { id: 'art_2', name: '野战火炮 II', category: 'artillery', cost: 42, prereq: ['art_1'], effects: { artillerySoftAttackMult: 0.08 }, unlocks: ['野战火炮 III 型号'], desc: '长身管与改良炮架提升射程与软攻。' },
        { id: 'art_aa', name: '防空火炮', category: 'artillery', cost: 40, prereq: ['art_1'], effects: { airDefenseMult: 0.10 }, unlocks: ['防空炮型号'], desc: '中口径防空炮，为后续空战与防空修正提供装备（空战 C3 接入）。' },
        { id: 'art_at', name: '反坦克炮', category: 'artillery', cost: 50, prereq: ['art_1'], effects: { artilleryHardAttackMult: 0.12 }, unlocks: ['反坦克炮型号'], desc: '专用反坦克炮，提高炮兵硬攻。' },
        { id: 'art_motor', name: '摩托化炮兵', category: 'artillery', cost: 62, prereq: ['art_2'], effects: { artilleryOrgMult: 0.05 }, unlocks: ['摩托化牵引车', '摩托化炮兵'], desc: '卡车牵引提升炮兵机动与组织度。' },
        { id: 'art_heavy', name: '重型攻城炮', category: 'artillery', cost: 80, prereq: ['art_2', 'art_motor'], effects: { artillerySoftAttackMult: 0.15, fortAttackMult: 0.15 }, unlocks: ['重型攻城炮'], desc: '大口径重炮，对要塞与坚固阵地有额外加成。' },

        { id: 'arm_light_1', name: '轻型装甲 I', category: 'armor', cost: 26, prereq: [], effects: {}, unlocks: ['轻型装甲型号 A'], desc: '早期轻型坦克，兼顾侦察与突破。' },
        { id: 'arm_light_2', name: '轻型装甲 II', category: 'armor', cost: 44, prereq: ['arm_light_1'], effects: { armorSoftAttackMult: 0.08 }, unlocks: ['轻型装甲型号 B'], desc: '改进悬挂与炮塔，提升轻型装甲火力。' },
        { id: 'arm_welded', name: '焊接车体', category: 'armor', cost: 46, prereq: ['arm_light_1'], effects: { armorProductionCostMult: -0.05 }, unlocks: ['焊接装甲工艺'], desc: '焊接车体降低装甲生产成本（B4 生产接入）。' },
        { id: 'arm_medium', name: '中型坦克', category: 'armor', cost: 64, prereq: ['arm_light_2'], effects: { armorBreakthroughMult: 0.08 }, unlocks: ['中型装甲型号'], desc: '均衡火力与装甲的中型坦克。' },
        { id: 'arm_diesel', name: '柴油动力', category: 'armor', cost: 60, prereq: ['arm_light_2'], effects: { armorOrgMult: 0.05 }, unlocks: ['柴油引擎'], desc: '柴油动力提升行程与可靠性，提高装甲组织度。' },
        { id: 'arm_heavy', name: '重型坦克', category: 'armor', cost: 86, prereq: ['arm_medium', 'arm_diesel'], effects: { armorBreakthroughMult: 0.12, armorHardAttackMult: 0.10 }, unlocks: ['重型装甲型号'], desc: '重装甲与大口径主炮，用于突破坚固防线。' },
        { id: 'arm_doctrine', name: '装甲集群条令', category: 'armor', cost: 95, prereq: ['arm_medium'], effects: { armorBreakthroughMult: 0.10, armyOrgMult: 0.03 }, unlocks: ['学说：装甲集群'], desc: '集中使用装甲部队的条令，提高突破与组织度。' },

        { id: 'ind_lab_1', name: '工业实验室 I', category: 'industry', cost: 18, prereq: [], effects: { researchSlots: 1 }, unlocks: ['研究槽 +1'], desc: '建立工业实验室，增加 1 个并行研究槽（2 → 3）。' },
        { id: 'ind_construction_1', name: '标准化施工', category: 'industry', cost: 26, prereq: [], effects: { constructionSpeedMult: 0.05 }, unlocks: ['建造效率 +5%'], desc: '统一施工标准与预制构件，提高建造点产出。' },
        { id: 'ind_resources', name: '综合勘探', category: 'industry', cost: 34, prereq: ['ind_construction_1'], effects: { constructionSpeedMult: 0.05 }, unlocks: ['勘探规程', '建造效率 +5%'], desc: '改进地质勘探与资源调度，配合基础设施提高建造效率；资源开采加成在 B4 扩展。' },
        { id: 'ind_factory_1', name: '流水线管理', category: 'industry', cost: 38, prereq: ['ind_construction_1'], effects: { factoryOutputMult: 0.05, constructionSpeedMult: 0.05 }, unlocks: ['工厂产出 +5%', '建造效率 +5%'], desc: '流水线与工序管理提升工厂产出与建造效率。' },
        { id: 'ind_lab_2', name: '工业实验室 II', category: 'industry', cost: 52, prereq: ['ind_lab_1', 'ind_construction_1'], effects: { researchSlots: 1, researchSpeedMult: 0.05 }, unlocks: ['研究槽 +1', '科研速度 +5%'], desc: '扩大实验室规模：研究槽 3 → 4，科研速度 +5%。' },
        { id: 'ind_factory_2', name: '大规模量产', category: 'industry', cost: 66, prereq: ['ind_factory_1'], effects: { factoryOutputMult: 0.10, constructionSpeedMult: 0.05 }, unlocks: ['工厂产出 +10%', '建造效率 +5%'], desc: '标准化大规模量产，提高工厂产出与建造效率。' },
        { id: 'ind_refining', name: '精炼与合成材料', category: 'industry', cost: 60, prereq: ['ind_factory_1'], effects: { factoryOutputMult: 0.05, constructionSpeedMult: 0.05 }, unlocks: ['合成材料工艺'], desc: '改良精炼与合成材料，提高工厂产出与建造效率；资源配方在 B4 接入。' },
        { id: 'ind_total', name: '工业总动员', category: 'industry', cost: 88, prereq: ['ind_lab_2', 'ind_factory_2', 'ind_refining'], effects: { researchSpeedMult: 0.10, constructionSpeedMult: 0.10, factoryOutputMult: 0.10 }, unlocks: ['总动员工业体系', '科研速度 +10%', '建造效率 +10%', '工厂产出 +10%'], desc: '整合科研、建造与量产体系，为总体战提供工业基础。' },

        { id: 'doc_planning', name: '参谋作业', category: 'doctrine', cost: 24, prereq: [], effects: { planningBonus: 0.05 }, unlocks: ['学说：参谋作业'], desc: '规范参谋计划流程，提高进攻计划准备度上限（B6 接入）。' },
        { id: 'doc_mobile', name: '机动战学说', category: 'doctrine', cost: 38, prereq: ['doc_planning'], effects: { armySpeedMult: 0.10, planningBonus: 0.05 }, unlocks: ['学说：机动战'], desc: '强调快速机动与纵深穿插，提高行军速度与计划准备。' },
        { id: 'doc_firepower', name: '火力优势', category: 'doctrine', cost: 46, prereq: ['doc_planning'], effects: { artillerySoftAttackMult: 0.10 }, unlocks: ['学说：火力优势'], desc: '集中火炮与支援火力压制敌军，提高炮兵软攻。' },
        { id: 'doc_logistics', name: '后勤条令', category: 'doctrine', cost: 52, prereq: ['doc_mobile'], effects: { supplyConsumptionMult: -0.05, armyOrgMult: 0.03 }, unlocks: ['学说：后勤条令', '补给消耗 −5%'], desc: '优化补给与运输组织，降低补给消耗并提高组织度（B8 接入）。' },
        { id: 'doc_defense', name: '弹性防御', category: 'doctrine', cost: 58, prereq: ['doc_firepower'], effects: { infantryDefenseMult: 0.10, entrenchmentBonus: 0.10 }, unlocks: ['学说：弹性防御'], desc: '纵深防御与反突击条令，提高步兵防御与工事效果。' },
        { id: 'doc_grand', name: '大兵团作战', category: 'doctrine', cost: 85, prereq: ['doc_logistics', 'doc_defense'], effects: { armyOrgMult: 0.08, planningBonus: 0.10 }, unlocks: ['学说：大兵团作战'], desc: '多集团军协同作战条令，提高组织度与计划准备。' }
      ]
    },
    resources: {
      ids: ['steel', 'fuel', 'rubber', 'rare'],
      labels: { steel: '钢铁', fuel: '燃料', rubber: '橡胶', rare: '稀有金属' },
      baseYieldPerProvince: 2,
      richnessMultiplier: { lean: 0.5, standard: 1, rich: 2 },
      richnessLabels: { lean: '匮乏', standard: '标准', rich: '丰沛' },
      maxStock: 2000,
      lowStockThreshold: { steel: 100, fuel: 80, rubber: 90, rare: 60 }
    },
    construction: {
      regionSize: 5,
      factorySlotsPerRegion: 5,
      pointsPerCivilianFactory: 5,
      refundRatio: 0.5,
      infraSpeedBonus: 0.05,
      maxInfrastructure: 5,
      maxFort: 3,
      maxQueueLength: 12,
      buildingOrder: ['civilianFactory', 'militaryFactory', 'infrastructure', 'railway', 'fort', 'supplyHub'],
      buildings: {
        civilianFactory: { label: '民用工厂', scope: 'region', cost: 40, desc: '每日提供 5 点建造点；占用地区 1 个工厂槽。' },
        militaryFactory: { label: '军用工厂', scope: 'region', cost: 32, desc: '用于军工产线（B4 接入分配与产出）；占用地区 1 个工厂槽。' },
        infrastructure: { label: '基础设施', scope: 'region', costs: [24, 36, 48, 60, 72], desc: '每级使本地区项目建造效率 +5%（最高 5 级），并提高地区补给上限（B8 接入）。' },
        railway: { label: '铁路', scope: 'province', cost: 16, desc: '连接相邻省区构成补给线网；需与首都、补给枢纽或已建铁路相邻。' },
        fort: { label: '要塞', scope: 'province', costs: [20, 30, 40], desc: '提高驻守防御与堑壕上限（最高 3 级，战斗在 B7 接入）。' },
        supplyHub: { label: '补给枢纽', scope: 'province', cost: 28, desc: '新增补给源；需接入铁路线网方可在 B8 生效。' }
      }
    },
    production: {
      baseEfficiency: 30,
      efficiencyGainPerDay: 5,
      baseEfficiencyCap: 75,
      maxEfficiency: 100,
      maxEquipmentStock: 99999,
      lineOrder: ['infantry', 'support', 'artillery', 'armor', 'truck'],
      lines: {
        infantry: {
          label: '步兵装备', equipmentLabel: '步兵装备', outputPerFactory: 8,
          recipe: { steel: 1, rubber: 1 },
          desc: '步枪、机枪与班组武器；装备步兵营。'
        },
        support: {
          label: '支援装备', equipmentLabel: '支援装备', outputPerFactory: 5,
          recipe: { steel: 2, rare: 1 },
          desc: '迫击炮、工兵与医疗补给；装备支援连。'
        },
        artillery: {
          label: '火炮', equipmentLabel: '火炮', outputPerFactory: 5,
          recipe: { steel: 3, rare: 1 },
          desc: '野战炮、防空炮与反坦克炮；装备炮兵营。'
        },
        armor: {
          label: '轻型装甲', equipmentLabel: '轻型装甲', outputPerFactory: 5,
          recipe: { steel: 4, rubber: 2, rare: 1 },
          desc: '轻型与中型装甲车辆；装备装甲营（焊接车体科技 B4 起降低资源成本）。'
        },
        truck: {
          label: '运输车/卡车', equipmentLabel: '运输车/卡车', outputPerFactory: 6,
          recipe: { steel: 2, rubber: 2 },
          desc: '卡车与牵引车；装备摩托化营与后勤。'
        }
      }
    },
    recruitment: {
      populationPerProvince: 250000,
      maxBattalions: 5,
      maxSupports: 3,
      maxQueueLength: 12,
      maxTrainingPerOrder: 10,
      trainingCancelRefundRatio: 0.5,
      orgRecoveryPerDay: 6,
      upgradeOrgPenalty: 0.4,
      maxOrg: 100,
      defaultDivisionTemplate: 'infantry',
      defaultTemplates: [
        { id: 'infantry', name: '步兵师', battalions: ['infantry', 'infantry', 'infantry', 'infantry'], supports: ['engineer', 'fieldHospital'] },
        { id: 'armor', name: '装甲师', battalions: ['armor', 'armor', 'motorized', 'infantry'], supports: ['recon', 'engineer', 'fieldHospital'] }
      ],
      battalionOrder: ['infantry', 'artillery', 'armor', 'motorized'],
      supportOrder: ['engineer', 'recon', 'fieldHospital'],
      battalions: {
        infantry: {
          label: '步兵营', short: '步', glyph: 'inf', group: 'infantry',
          org: 60, hp: 25, softAttack: 12, hardAttack: 2, defense: 18, breakthrough: 4, armor: 0, piercing: 2,
          speed: 4, width: 2, supply: 1.0, trainDays: 3, manpower: 1000, equipment: { infantry: 15 },
          desc: '制式步兵营：占 2 宽度，消耗步兵装备与人力。'
        },
        artillery: {
          label: '炮兵营', short: '炮', glyph: 'arty', group: 'artillery',
          org: 40, hp: 15, softAttack: 18, hardAttack: 4, defense: 8, breakthrough: 3, armor: 0, piercing: 4,
          speed: 3, width: 2, supply: 1.2, trainDays: 4, manpower: 600, equipment: { artillery: 6 },
          desc: '野战炮兵营：提供主要软攻，速度较慢。'
        },
        armor: {
          label: '轻型装甲营', short: '装', glyph: 'armor', group: 'armor',
          org: 35, hp: 15, softAttack: 14, hardAttack: 8, defense: 10, breakthrough: 16, armor: 18, piercing: 12,
          speed: 6, width: 3, supply: 1.5, trainDays: 5, manpower: 500, equipment: { armor: 8 },
          desc: '轻型装甲营：高突破与装甲，占 3 宽度。'
        },
        motorized: {
          label: '摩托化营', short: '摩', glyph: 'inf', group: 'infantry',
          org: 55, hp: 25, softAttack: 10, hardAttack: 2, defense: 14, breakthrough: 5, armor: 0, piercing: 2,
          speed: 9, width: 2, supply: 1.3, trainDays: 4, manpower: 900, equipment: { infantry: 10, truck: 5 },
          desc: '卡车机动的步兵营：提高行军速度，消耗运输车。'
        }
      },
      supports: {
        engineer: {
          label: '工兵连', short: '工', orgBonus: 3, defenseBonus: 4, speedBonus: 0, softAttackBonus: 0, hpBonus: 0,
          trainDays: 2, manpower: 300, equipment: { support: 6 },
          desc: '支援连：不占战斗宽度，提高组织度与防御，消耗支援装备。'
        },
        recon: {
          label: '侦察连', short: '侦', orgBonus: 2, defenseBonus: 0, speedBonus: 0.4, softAttackBonus: 3, hpBonus: 0,
          trainDays: 2, manpower: 250, equipment: { support: 5 },
          desc: '支援连：提高行军速度与软攻，消耗支援装备。'
        },
        fieldHospital: {
          label: '野战医院', short: '医', orgBonus: 4, defenseBonus: 0, speedBonus: 0, softAttackBonus: 0, hpBonus: 5,
          trainDays: 3, manpower: 350, equipment: { support: 6 },
          desc: '支援连：提高组织度与兵力上限，消耗支援装备。'
        }
      }
    }
  });
})(typeof window !== 'undefined' ? window : globalThis);
