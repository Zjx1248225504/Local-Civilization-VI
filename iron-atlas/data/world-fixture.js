/* Iron Atlas · 阶段 A 原型夹具（Stage A fixture）
 * 16 个原创样例省区，由固定种子一次性生成并冻结；仅供 P2/A 界面原型与测试。
 * 不是正式世界生成器，不代表 B1 的可配置世界结果。 */
(function (root) {
  'use strict';
  const IA = root.IronAtlas = root.IronAtlas || {};
  IA.data = IA.data || {};
  IA.data.fixture = Object.freeze({
  "meta": {
    "id": "stage-a-fixture",
    "label": "阶段 A 原型样例战区",
    "note": "16 个原创样例省区，由固定种子生成的演示夹具，不是正式世界生成结果。",
    "world": {
      "w": 1600,
      "h": 900
    },
    "version": "0.1.0"
  },
  "factions": [
    {
      "id": "astra",
      "name": "阿斯特兰王国",
      "short": "阿斯特兰",
      "ruler": "摄政议会",
      "ideology": "议会共和",
      "capital": "p7",
      "role": "player",
      "color": "#d6c8a8",
      "glow": "#5bdbea",
      "parties": [
        "联邦派",
        "工业同盟",
        "农本会"
      ],
      "support": {
        "stability": 68,
        "warSupport": 74
      },
      "resources": {
        "steel": 420,
        "fuel": 260,
        "rubber": 88,
        "rare": 140
      },
      "pp": 128
    },
    {
      "id": "seran",
      "name": "瑟兰共同体",
      "short": "瑟兰",
      "ruler": "战时内阁",
      "ideology": "革新联合",
      "capital": "p10",
      "role": "enemy",
      "color": "#b0372a",
      "glow": "#ffae53"
    },
    {
      "id": "olan",
      "name": "奥兰公国",
      "short": "奥兰",
      "ruler": "大公",
      "ideology": "王权保守",
      "capital": "p15",
      "role": "neutral",
      "color": "#5e5a50",
      "glow": "#d8cbb2"
    }
  ],
  "provinces": [
    {
      "id": "p1",
      "name": "赤松林",
      "poly": [
        [
          281,
          356
        ],
        [
          187,
          181
        ],
        [
          195,
          172
        ],
        [
          427,
          124
        ],
        [
          477,
          209
        ],
        [
          473,
          272
        ]
      ],
      "cx": 341,
      "cy": 230,
      "terrain": "mountain",
      "owner": 0,
      "controller": 0,
      "capital": false,
      "vp": 1,
      "fort": 1,
      "hub": false,
      "shortage": false,
      "resource": "steel",
      "rail": false
    },
    {
      "id": "p2",
      "name": "东岚岬",
      "poly": [
        [
          1189,
          283
        ],
        [
          1169,
          173
        ],
        [
          1371,
          122
        ],
        [
          1424,
          218
        ],
        [
          1393,
          344
        ],
        [
          1367,
          360
        ]
      ],
      "cx": 1306,
      "cy": 236,
      "terrain": "forest",
      "owner": 1,
      "controller": 1,
      "capital": false,
      "vp": 1,
      "fort": 0,
      "hub": false,
      "shortage": false,
      "resource": "none",
      "rail": false
    },
    {
      "id": "p3",
      "name": "双河渡",
      "poly": [
        [
          473,
          272
        ],
        [
          477,
          209
        ],
        [
          689,
          153
        ],
        [
          712,
          179
        ],
        [
          676,
          394
        ],
        [
          650,
          408
        ],
        [
          476,
          279
        ]
      ],
      "cx": 605,
      "cy": 267,
      "terrain": "mountain",
      "owner": 0,
      "controller": 0,
      "capital": false,
      "vp": 3,
      "fort": 2,
      "hub": false,
      "shortage": false,
      "resource": "rare",
      "rail": true
    },
    {
      "id": "p4",
      "name": "瑟原",
      "poly": [
        [
          889,
          328
        ],
        [
          886,
          248
        ],
        [
          1148,
          149
        ],
        [
          1169,
          173
        ],
        [
          1189,
          283
        ],
        [
          1118,
          382
        ]
      ],
      "cx": 1051,
      "cy": 272,
      "terrain": "mountain",
      "owner": 1,
      "controller": 1,
      "capital": false,
      "vp": 2,
      "fort": 0,
      "hub": false,
      "shortage": false,
      "resource": "fuel",
      "rail": false
    },
    {
      "id": "p5",
      "name": "镜湖",
      "poly": [
        [
          676,
          394
        ],
        [
          712,
          179
        ],
        [
          882,
          241
        ],
        [
          886,
          248
        ],
        [
          889,
          328
        ],
        [
          858,
          380
        ]
      ],
      "cx": 781,
      "cy": 298,
      "terrain": "mountain",
      "owner": 1,
      "controller": 1,
      "capital": false,
      "vp": 3,
      "fort": 1,
      "hub": false,
      "shortage": false,
      "resource": "fuel",
      "rail": false
    },
    {
      "id": "p6",
      "name": "北岭",
      "poly": [
        [
          17,
          235
        ],
        [
          187,
          181
        ],
        [
          281,
          356
        ],
        [
          218,
          477
        ],
        [
          212,
          481
        ]
      ],
      "cx": 167,
      "cy": 312,
      "terrain": "forest",
      "owner": 0,
      "controller": 0,
      "capital": false,
      "vp": 2,
      "fort": 0,
      "hub": false,
      "shortage": false,
      "resource": "steel",
      "rail": false
    },
    {
      "id": "p7",
      "name": "铁桥",
      "poly": [
        [
          218,
          477
        ],
        [
          281,
          356
        ],
        [
          473,
          272
        ],
        [
          476,
          279
        ],
        [
          430,
          514
        ]
      ],
      "cx": 363,
      "cy": 407,
      "terrain": "mountain",
      "owner": 0,
      "controller": 0,
      "capital": true,
      "vp": 5,
      "fort": 2,
      "hub": true,
      "shortage": false,
      "resource": "none",
      "rail": true
    },
    {
      "id": "p8",
      "name": "银湾",
      "poly": [
        [
          1119,
          514
        ],
        [
          1118,
          382
        ],
        [
          1189,
          283
        ],
        [
          1367,
          360
        ],
        [
          1357,
          516
        ],
        [
          1325,
          554
        ]
      ],
      "cx": 1242,
      "cy": 427,
      "terrain": "forest",
      "owner": 1,
      "controller": 1,
      "capital": false,
      "vp": 2,
      "fort": 1,
      "hub": false,
      "shortage": false,
      "resource": "rubber",
      "rail": true
    },
    {
      "id": "p9",
      "name": "石垣",
      "poly": [
        [
          430,
          514
        ],
        [
          476,
          279
        ],
        [
          650,
          408
        ],
        [
          629,
          520
        ],
        [
          618,
          536
        ],
        [
          439,
          524
        ]
      ],
      "cx": 535,
      "cy": 433,
      "terrain": "mountain",
      "owner": 0,
      "controller": 0,
      "capital": false,
      "vp": 2,
      "fort": 1,
      "hub": false,
      "shortage": false,
      "resource": "steel",
      "rail": true
    },
    {
      "id": "p10",
      "name": "苍岩",
      "poly": [
        [
          891,
          521
        ],
        [
          858,
          380
        ],
        [
          889,
          328
        ],
        [
          1118,
          382
        ],
        [
          1119,
          514
        ],
        [
          1088,
          546
        ]
      ],
      "cx": 992,
      "cy": 441,
      "terrain": "hills",
      "owner": 1,
      "controller": 1,
      "capital": true,
      "vp": 5,
      "fort": 2,
      "hub": true,
      "shortage": false,
      "resource": "none",
      "rail": true
    },
    {
      "id": "p11",
      "name": "金穗原",
      "poly": [
        [
          629,
          520
        ],
        [
          650,
          408
        ],
        [
          676,
          394
        ],
        [
          858,
          380
        ],
        [
          891,
          521
        ],
        [
          858,
          569
        ]
      ],
      "cx": 766,
      "cy": 471,
      "terrain": "forest",
      "owner": 2,
      "controller": 2,
      "capital": false,
      "vp": 1,
      "fort": 0,
      "hub": false,
      "shortage": false,
      "resource": "rare",
      "rail": true
    },
    {
      "id": "p12",
      "name": "风蚀滩",
      "poly": [
        [
          201,
          665
        ],
        [
          165,
          557
        ],
        [
          212,
          481
        ],
        [
          218,
          477
        ],
        [
          430,
          514
        ],
        [
          439,
          524
        ],
        [
          410,
          700
        ]
      ],
      "cx": 305,
      "cy": 586,
      "terrain": "plains",
      "owner": 0,
      "controller": 0,
      "capital": false,
      "vp": 2,
      "fort": 0,
      "hub": false,
      "shortage": true,
      "resource": "fuel",
      "rail": true
    },
    {
      "id": "p13",
      "name": "南屏",
      "poly": [
        [
          432,
          725
        ],
        [
          410,
          700
        ],
        [
          439,
          524
        ],
        [
          618,
          536
        ],
        [
          626,
          717
        ]
      ],
      "cx": 521,
      "cy": 628,
      "terrain": "forest",
      "owner": 2,
      "controller": 2,
      "capital": false,
      "vp": 1,
      "fort": 0,
      "hub": false,
      "shortage": false,
      "resource": "rare",
      "rail": false
    },
    {
      "id": "p14",
      "name": "鹰巢",
      "poly": [
        [
          841,
          716
        ],
        [
          858,
          569
        ],
        [
          891,
          521
        ],
        [
          1088,
          546
        ],
        [
          1084,
          693
        ],
        [
          900,
          750
        ]
      ],
      "cx": 963,
      "cy": 631,
      "terrain": "plains",
      "owner": 1,
      "controller": 1,
      "capital": false,
      "vp": 2,
      "fort": 1,
      "hub": false,
      "shortage": true,
      "resource": "steel",
      "rail": true
    },
    {
      "id": "p15",
      "name": "塔尔渡",
      "poly": [
        [
          682,
          773
        ],
        [
          626,
          717
        ],
        [
          618,
          536
        ],
        [
          629,
          520
        ],
        [
          858,
          569
        ],
        [
          841,
          716
        ]
      ],
      "cx": 729,
      "cy": 642,
      "terrain": "mountain",
      "owner": 2,
      "controller": 2,
      "capital": true,
      "vp": 4,
      "fort": 1,
      "hub": true,
      "shortage": false,
      "resource": "rubber",
      "rail": true
    },
    {
      "id": "p16",
      "name": "礁港",
      "poly": [
        [
          1183,
          796
        ],
        [
          1084,
          693
        ],
        [
          1088,
          546
        ],
        [
          1119,
          514
        ],
        [
          1325,
          554
        ],
        [
          1339,
          700
        ]
      ],
      "cx": 1205,
      "cy": 643,
      "terrain": "plains",
      "owner": 1,
      "controller": 1,
      "capital": false,
      "vp": 1,
      "fort": 0,
      "hub": false,
      "shortage": false,
      "resource": "rubber",
      "rail": true
    }
  ],
  "adjacency": {
    "p1": [
      "p3",
      "p6",
      "p7"
    ],
    "p2": [
      "p4",
      "p8"
    ],
    "p3": [
      "p1",
      "p11",
      "p5",
      "p7",
      "p9"
    ],
    "p4": [
      "p10",
      "p2",
      "p5",
      "p8"
    ],
    "p5": [
      "p10",
      "p11",
      "p3",
      "p4"
    ],
    "p6": [
      "p1",
      "p12",
      "p7"
    ],
    "p7": [
      "p1",
      "p12",
      "p3",
      "p6",
      "p9"
    ],
    "p8": [
      "p10",
      "p16",
      "p2",
      "p4"
    ],
    "p9": [
      "p11",
      "p12",
      "p13",
      "p15",
      "p3",
      "p7"
    ],
    "p10": [
      "p11",
      "p14",
      "p16",
      "p4",
      "p5",
      "p8"
    ],
    "p11": [
      "p10",
      "p14",
      "p15",
      "p3",
      "p5",
      "p9"
    ],
    "p12": [
      "p13",
      "p6",
      "p7",
      "p9"
    ],
    "p13": [
      "p12",
      "p15",
      "p9"
    ],
    "p14": [
      "p10",
      "p11",
      "p15",
      "p16"
    ],
    "p15": [
      "p11",
      "p13",
      "p14",
      "p9"
    ],
    "p16": [
      "p10",
      "p14",
      "p8"
    ]
  },
  "front": [
    {
      "p": [
        712,
        179
      ],
      "q": [
        676,
        394
      ],
      "a": 0,
      "b": 1
    },
    {
      "p": [
        676,
        394
      ],
      "q": [
        650,
        408
      ],
      "a": 0,
      "b": 2
    },
    {
      "p": [
        858,
        380
      ],
      "q": [
        676,
        394
      ],
      "a": 1,
      "b": 2
    },
    {
      "p": [
        650,
        408
      ],
      "q": [
        629,
        520
      ],
      "a": 0,
      "b": 2
    },
    {
      "p": [
        629,
        520
      ],
      "q": [
        618,
        536
      ],
      "a": 0,
      "b": 2
    },
    {
      "p": [
        618,
        536
      ],
      "q": [
        439,
        524
      ],
      "a": 0,
      "b": 2
    },
    {
      "p": [
        858,
        380
      ],
      "q": [
        891,
        521
      ],
      "a": 2,
      "b": 1
    },
    {
      "p": [
        891,
        521
      ],
      "q": [
        858,
        569
      ],
      "a": 2,
      "b": 1
    },
    {
      "p": [
        439,
        524
      ],
      "q": [
        410,
        700
      ],
      "a": 0,
      "b": 2
    },
    {
      "p": [
        858,
        569
      ],
      "q": [
        841,
        716
      ],
      "a": 2,
      "b": 1
    }
  ],
  "coast": [
    {
      "p": [
        17,
        235
      ],
      "q": [
        187,
        181
      ]
    },
    {
      "p": [
        212,
        481
      ],
      "q": [
        17,
        235
      ]
    },
    {
      "p": [
        187,
        181
      ],
      "q": [
        195,
        172
      ]
    },
    {
      "p": [
        195,
        172
      ],
      "q": [
        427,
        124
      ]
    },
    {
      "p": [
        427,
        124
      ],
      "q": [
        477,
        209
      ]
    },
    {
      "p": [
        477,
        209
      ],
      "q": [
        689,
        153
      ]
    },
    {
      "p": [
        689,
        153
      ],
      "q": [
        712,
        179
      ]
    },
    {
      "p": [
        712,
        179
      ],
      "q": [
        882,
        241
      ]
    },
    {
      "p": [
        882,
        241
      ],
      "q": [
        886,
        248
      ]
    },
    {
      "p": [
        886,
        248
      ],
      "q": [
        1148,
        149
      ]
    },
    {
      "p": [
        1148,
        149
      ],
      "q": [
        1169,
        173
      ]
    },
    {
      "p": [
        1169,
        173
      ],
      "q": [
        1371,
        122
      ]
    },
    {
      "p": [
        1371,
        122
      ],
      "q": [
        1424,
        218
      ]
    },
    {
      "p": [
        1424,
        218
      ],
      "q": [
        1393,
        344
      ]
    },
    {
      "p": [
        1393,
        344
      ],
      "q": [
        1367,
        360
      ]
    },
    {
      "p": [
        1367,
        360
      ],
      "q": [
        1357,
        516
      ]
    },
    {
      "p": [
        1357,
        516
      ],
      "q": [
        1325,
        554
      ]
    },
    {
      "p": [
        201,
        665
      ],
      "q": [
        165,
        557
      ]
    },
    {
      "p": [
        165,
        557
      ],
      "q": [
        212,
        481
      ]
    },
    {
      "p": [
        410,
        700
      ],
      "q": [
        201,
        665
      ]
    },
    {
      "p": [
        432,
        725
      ],
      "q": [
        410,
        700
      ]
    },
    {
      "p": [
        626,
        717
      ],
      "q": [
        432,
        725
      ]
    },
    {
      "p": [
        682,
        773
      ],
      "q": [
        626,
        717
      ]
    },
    {
      "p": [
        841,
        716
      ],
      "q": [
        682,
        773
      ]
    },
    {
      "p": [
        1084,
        693
      ],
      "q": [
        900,
        750
      ]
    },
    {
      "p": [
        900,
        750
      ],
      "q": [
        841,
        716
      ]
    },
    {
      "p": [
        1183,
        796
      ],
      "q": [
        1084,
        693
      ]
    },
    {
      "p": [
        1325,
        554
      ],
      "q": [
        1339,
        700
      ]
    },
    {
      "p": [
        1339,
        700
      ],
      "q": [
        1183,
        796
      ]
    }
  ],
  "mapDecor": {
    "arrow": {
      "start": [
        513,
        449
      ],
      "ctrl": [
        629,
        337
      ],
      "end": [
        747,
        417
      ]
    },
    "battle": {
      "x": 663,
      "y": 401
    },
    "labelPoints": [
      {
        "faction": 0,
        "x": 363,
        "y": 349
      },
      {
        "faction": 1,
        "x": 986,
        "y": 385
      },
      {
        "faction": 2,
        "x": 729,
        "y": 704
      }
    ]
  },
  "supply": {
    "routes": [
      [
        "p12",
        "p7"
      ],
      [
        "p7",
        "p9"
      ],
      [
        "p9",
        "p3"
      ],
      [
        "p10",
        "p14"
      ],
      [
        "p10",
        "p8"
      ],
      [
        "p14",
        "p16"
      ],
      [
        "p15",
        "p11"
      ]
    ],
    "shortage": [
      "p12",
      "p14"
    ],
    "hubs": [
      "p7",
      "p10",
      "p15"
    ]
  },
  "armies": [
    {
      "id": "army-1",
      "faction": 0,
      "name": "第1集团军 · 西线",
      "short": "第1集团军",
      "sector": "西线",
      "divisions": 3,
      "readiness": 74,
      "front": "铁桥—石垣防线",
      "target": "瑟原方向",
      "status": "preparing",
      "desc": "2 步兵师 · 1 装甲师",
      "hq": "p9"
    },
    {
      "id": "army-2",
      "faction": 0,
      "name": "第2集团军 · 南岸",
      "short": "第2集团军",
      "sector": "南岸",
      "divisions": 2,
      "readiness": 46,
      "front": "风蚀滩—南屏防线",
      "target": "镜湖方向",
      "status": "preparing",
      "desc": "2 步兵师",
      "hq": "p12"
    }
  ],
  "counters": [
    {
      "id": "c1",
      "army": "army-1",
      "faction": 0,
      "kind": "inf",
      "count": 3,
      "province": "p3",
      "org": 0.82
    },
    {
      "id": "c2",
      "army": "army-1",
      "faction": 0,
      "kind": "armor",
      "count": 1,
      "province": "p9",
      "org": 0.91
    },
    {
      "id": "c3",
      "army": "army-2",
      "faction": 0,
      "kind": "inf",
      "count": 2,
      "province": "p12",
      "org": 0.66
    },
    {
      "id": "c4",
      "army": "seran-1",
      "faction": 1,
      "kind": "inf",
      "count": 4,
      "province": "p5",
      "org": 0.88
    },
    {
      "id": "c5",
      "army": "seran-1",
      "faction": 1,
      "kind": "armor",
      "count": 3,
      "province": "p8",
      "org": 0.76
    },
    {
      "id": "c6",
      "army": "seran-2",
      "faction": 1,
      "kind": "inf",
      "count": 3,
      "province": "p10",
      "org": 0.8
    },
    {
      "id": "c7",
      "army": "seran-2",
      "faction": 1,
      "kind": "arty",
      "count": 2,
      "province": "p14",
      "org": 0.7
    },
    {
      "id": "c8",
      "army": "seran-1",
      "faction": 1,
      "kind": "inf",
      "count": 2,
      "province": "p16",
      "org": 0.84
    },
    {
      "id": "c9",
      "army": "olan-1",
      "faction": 2,
      "kind": "inf",
      "count": 2,
      "province": "p15",
      "org": 0.72
    }
  ],
  "panels": {
    "research": [
      {
        "name": "步兵装备改良 II",
        "dept": "步兵",
        "progress": 64,
        "eta": "约 5 日"
      },
      {
        "name": "工业动员 I",
        "dept": "工业",
        "progress": 28,
        "eta": "约 11 日"
      }
    ],
    "queue": [
      {
        "name": "民用工厂",
        "where": "石垣",
        "turns": 3,
        "progress": 52
      },
      {
        "name": "补给枢纽",
        "where": "双河渡",
        "turns": 2,
        "progress": 24
      }
    ],
    "lines": [
      {
        "name": "步兵装备",
        "eff": 78,
        "factories": 4,
        "output": "+36 / 日",
        "resource": "钢铁",
        "state": "ok"
      },
      {
        "name": "火炮",
        "eff": 61,
        "factories": 2,
        "output": "+8 / 日",
        "resource": "钢铁 · 稀有金属",
        "state": "ok"
      },
      {
        "name": "轻型装甲",
        "eff": 44,
        "factories": 2,
        "output": "+3 / 日",
        "resource": "橡胶缺口",
        "state": "short"
      },
      {
        "name": "运输车",
        "eff": 53,
        "factories": 1,
        "output": "+2 / 日",
        "resource": "橡胶缺口",
        "state": "short"
      }
    ],
    "training": [
      {
        "name": "第6步兵师",
        "template": "步兵师",
        "progress": 43,
        "eta": "约 6 日"
      },
      {
        "name": "第7步兵师",
        "template": "步兵师",
        "progress": 17,
        "eta": "约 9 日"
      }
    ],
    "alerts": [
      {
        "level": "danger",
        "text": "西线：瑟兰第1集团军在镜湖—瑟原一线集结",
        "province": "p5",
        "army": "army-1"
      },
      {
        "level": "warn",
        "text": "后勤：橡胶库存低于 12 日需求",
        "province": "p12",
        "mode": "supply"
      }
    ]
  }
});
})(typeof window !== 'undefined' ? window : globalThis);
