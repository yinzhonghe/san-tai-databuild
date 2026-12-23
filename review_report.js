/* 自动生成 by tools/evolve/daily_review.js，勿手改 */
window.AB_MODEL_REVIEW = {
  "version": "1.0",
  "asOf": "2026-12-23",
  "from": "2026-09-18",
  "generatedAt": "2026-12-23 08:22",
  "note": "用新发启动强势票（连板3~5，K线回放事后确认）复盘现有模型的提前埋伏能力；只归因+建议，不改模型。窗口限定在信号账本覆盖的 2026-09-18 ~ 2026-12-23，早期无信号账本的强势票不计入，避免误判漏掉。",
  "summary": {
    "totalStrong": 129,
    "caught": 11,
    "caughtHit": 9,
    "cutBySize": 55,
    "missed": 63,
    "withSignal": 66,
    "caughtRate": 8.5,
    "missRate": 48.8,
    "cutRate": 83.3,
    "enough": true,
    "minTotal": 20
  },
  "features": {
    "note": "有信号的强势票在信号日的特征中位数（来自账本 f 字段，仅描述不算门槛）",
    "pullback20": 0,
    "ret60": null,
    "volRatio5": null,
    "amtTrend": 22.72,
    "rsSlope20": 20.48,
    "nmc": 35.11
  },
  "suggestions": [
    {
      "level": "主攻",
      "target": "规则覆盖",
      "finding": "强势票中 63/129 条（48.8%）在信号窗内完全无信号——现有 active 规则的特征域没覆盖到这类票。",
      "action": "把这些漏掉强势票的信号日前特征整理成证据包，交给下一轮智谱快跑提草图；仍走 kernel+settle 正式八关，命中强势票显著性 + 近段对齐率都过才准进 active。不改门槛、不手工塞规则。"
    },
    {
      "level": "主攻",
      "target": "市值筛选层",
      "finding": "被现有规则抓到但市值层砍掉 55 条（占有信号票 83.3%）。",
      "action": "按 strong35 标签在离线全样本上重新统计各市值档强势命中率，若小盘档系统性更高，用正式流程重标定下限；绝不因单日哪只涨停就临时改。"
    },
    {
      "level": "红线",
      "target": "不可自动执行",
      "finding": "复盘发现的问题只用于定位原因和优化方向。",
      "action": "不自动改宪法封印 / 规则 when / 市值区间；不算 T+20 收益；强势票是事后标签，永不进规则条件。"
    }
  ],
  "days": [
    {
      "date": "2026-09-22",
      "strong": 2,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "001234.SZ",
          "name": "泰慕士",
          "streak": 3,
          "chg": 10,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 18.2 亿不在 80~300 区间",
          "sigDate": "2026-09-22",
          "nmc": 18.2
        },
        {
          "code": "002238.SZ",
          "name": "天威视讯",
          "streak": 3,
          "chg": 9.95,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-09-23",
      "strong": 3,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 2
      },
      "detail": [
        {
          "code": "600802.SH",
          "name": "福建水泥",
          "streak": 3,
          "chg": 10.05,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 21.3 亿不在 80~300 区间",
          "sigDate": "2026-09-23",
          "nmc": 21.3
        },
        {
          "code": "603396.SH",
          "name": "金辰股份",
          "streak": 3,
          "chg": 10.02,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "603949.SH",
          "name": "雪龙集团",
          "streak": 4,
          "chg": 10.17,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-09-24",
      "strong": 2,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 2
      },
      "detail": [
        {
          "code": "000678.SZ",
          "name": "襄阳轴承",
          "streak": 4,
          "chg": 10,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "603949.SH",
          "name": "雪龙集团",
          "streak": 3,
          "chg": 10.16,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-09-28",
      "strong": 3,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 2
      },
      "detail": [
        {
          "code": "000011.SZ",
          "name": "深物业A",
          "streak": 3,
          "chg": 10,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "000678.SZ",
          "name": "襄阳轴承",
          "streak": 3,
          "chg": 10.02,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 77.1 亿不在 80~300 区间",
          "sigDate": "2026-09-28",
          "nmc": 77.1
        },
        {
          "code": "301190.SZ",
          "name": "善水科技",
          "streak": 3,
          "chg": 20.29,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-09-29",
      "strong": 4,
      "buckets": {
        "抓到且命中": 1,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 3
      },
      "detail": [
        {
          "code": "002058.SZ",
          "name": "紫竹高科",
          "streak": 4,
          "chg": 10.01,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "002242.SZ",
          "name": "九阳股份",
          "streak": 5,
          "chg": 9.97,
          "bucket": "抓到且命中",
          "reason": "信号日提前给信号且对上真启动",
          "sigDate": "2026-09-29",
          "nmc": 243.8
        },
        {
          "code": "002866.SZ",
          "name": "传艺科技",
          "streak": 3,
          "chg": 10.03,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "603200.SH",
          "name": "上海洗霸",
          "streak": 4,
          "chg": 10.01,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-09-30",
      "strong": 2,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 2
      },
      "detail": [
        {
          "code": "000668.SZ",
          "name": "荣丰控股",
          "streak": 3,
          "chg": 9.94,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "603200.SH",
          "name": "上海洗霸",
          "streak": 3,
          "chg": 10.01,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-10-08",
      "strong": 1,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "600812.SH",
          "name": "华北制药",
          "streak": 3,
          "chg": 10.04,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-10-09",
      "strong": 5,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 2,
        "规则未命中": 3
      },
      "detail": [
        {
          "code": "002343.SZ",
          "name": "慈文传媒",
          "streak": 5,
          "chg": 9.95,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "002696.SZ",
          "name": "百洋股份",
          "streak": 5,
          "chg": 10.08,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 21.9 亿不在 80~300 区间",
          "sigDate": "2026-10-09",
          "nmc": 21.9
        },
        {
          "code": "603096.SH",
          "name": "新经典",
          "streak": 4,
          "chg": 10.03,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "605136.SH",
          "name": "丽人丽妆",
          "streak": 3,
          "chg": 10.02,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 30.6 亿不在 80~300 区间",
          "sigDate": "2026-10-09",
          "nmc": 30.6
        },
        {
          "code": "605577.SH",
          "name": "龙版传媒",
          "streak": 3,
          "chg": 9.98,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-10-12",
      "strong": 3,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 2,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "002343.SZ",
          "name": "慈文传媒",
          "streak": 4,
          "chg": 10.03,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "002696.SZ",
          "name": "百洋股份",
          "streak": 4,
          "chg": 9.97,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 21.9 亿不在 80~300 区间",
          "sigDate": "2026-10-09",
          "nmc": 21.9
        },
        {
          "code": "603968.SH",
          "name": "醋化股份",
          "streak": 3,
          "chg": 10.03,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 18.5 亿不在 80~300 区间",
          "sigDate": "2026-10-12",
          "nmc": 18.5
        }
      ]
    },
    {
      "date": "2026-10-13",
      "strong": 2,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "000530.SZ",
          "name": "冰山冷热",
          "streak": 4,
          "chg": 9.98,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "001318.SZ",
          "name": "阳光乳业",
          "streak": 3,
          "chg": 10.04,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 33.1 亿不在 80~300 区间",
          "sigDate": "2026-10-13",
          "nmc": 33.1
        }
      ]
    },
    {
      "date": "2026-10-14",
      "strong": 1,
      "buckets": {
        "抓到且命中": 1,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 0
      },
      "detail": [
        {
          "code": "601811.SH",
          "name": "新华文轩",
          "streak": 3,
          "chg": 10.06,
          "bucket": "抓到且命中",
          "reason": "信号日提前给信号且对上真启动",
          "sigDate": "2026-10-14",
          "nmc": 119
        }
      ]
    },
    {
      "date": "2026-10-15",
      "strong": 2,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 2
      },
      "detail": [
        {
          "code": "002889.SZ",
          "name": "东方嘉盛",
          "streak": 3,
          "chg": 9.97,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "003029.SZ",
          "name": "吉大正元",
          "streak": 4,
          "chg": 10.02,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-10-16",
      "strong": 4,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 2,
        "规则未命中": 2
      },
      "detail": [
        {
          "code": "003029.SZ",
          "name": "吉大正元",
          "streak": 3,
          "chg": 10.01,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 37.7 亿不在 80~300 区间",
          "sigDate": "2026-10-16",
          "nmc": 37.7
        },
        {
          "code": "600148.SH",
          "name": "长春一东",
          "streak": 3,
          "chg": 10,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "600178.SH",
          "name": "东安动力",
          "streak": 4,
          "chg": 9.98,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 37.9 亿不在 80~300 区间",
          "sigDate": "2026-10-13",
          "nmc": 37.9
        },
        {
          "code": "600860.SH",
          "name": "京城股份",
          "streak": 3,
          "chg": 10.01,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-10-19",
      "strong": 3,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 2,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "002929.SZ",
          "name": "润建股份",
          "streak": 3,
          "chg": 10.01,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "600178.SH",
          "name": "东安动力",
          "streak": 3,
          "chg": 10.05,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 37.9 亿不在 80~300 区间",
          "sigDate": "2026-10-19",
          "nmc": 37.9
        },
        {
          "code": "603278.SH",
          "name": "大业股份",
          "streak": 5,
          "chg": 9.99,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 40.1 亿不在 80~300 区间",
          "sigDate": "2026-10-16",
          "nmc": 40.1
        }
      ]
    },
    {
      "date": "2026-10-20",
      "strong": 1,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 0
      },
      "detail": [
        {
          "code": "002076.SZ",
          "name": "星光股份",
          "streak": 3,
          "chg": 9.85,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 21.7 亿不在 80~300 区间",
          "sigDate": "2026-10-20",
          "nmc": 21.7
        }
      ]
    },
    {
      "date": "2026-10-21",
      "strong": 1,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "600838.SH",
          "name": "上海九百",
          "streak": 5,
          "chg": 10.05,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-10-22",
      "strong": 7,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 5,
        "规则未命中": 2
      },
      "detail": [
        {
          "code": "000678.SZ",
          "name": "襄阳轴承",
          "streak": 5,
          "chg": 9.96,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 77.1 亿不在 80~300 区间",
          "sigDate": "2026-10-20",
          "nmc": 77.1
        },
        {
          "code": "002535.SZ",
          "name": "林州重机",
          "streak": 3,
          "chg": 10,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 15.9 亿不在 80~300 区间",
          "sigDate": "2026-10-22",
          "nmc": 15.9
        },
        {
          "code": "301502.SZ",
          "name": "华阳智能",
          "streak": 3,
          "chg": 20,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "600838.SH",
          "name": "上海九百",
          "streak": 4,
          "chg": 10.01,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 33.5 亿不在 80~300 区间",
          "sigDate": "2026-10-22",
          "nmc": 33.5
        },
        {
          "code": "603028.SH",
          "name": "赛福天",
          "streak": 4,
          "chg": 10.07,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 17.7 亿不在 80~300 区间",
          "sigDate": "2026-10-22",
          "nmc": 17.7
        },
        {
          "code": "603089.SH",
          "name": "正裕工业",
          "streak": 3,
          "chg": 9.97,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 23.4 亿不在 80~300 区间",
          "sigDate": "2026-10-22",
          "nmc": 23.4
        },
        {
          "code": "603528.SH",
          "name": "多伦科技",
          "streak": 4,
          "chg": 9.96,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-10-23",
      "strong": 2,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 2,
        "规则未命中": 0
      },
      "detail": [
        {
          "code": "000678.SZ",
          "name": "襄阳轴承",
          "streak": 4,
          "chg": 9.98,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 77.1 亿不在 80~300 区间",
          "sigDate": "2026-10-20",
          "nmc": 77.1
        },
        {
          "code": "603528.SH",
          "name": "多伦科技",
          "streak": 3,
          "chg": 10,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 46.5 亿不在 80~300 区间",
          "sigDate": "2026-10-23",
          "nmc": 46.5
        }
      ]
    },
    {
      "date": "2026-10-26",
      "strong": 1,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "002708.SZ",
          "name": "光洋股份",
          "streak": 4,
          "chg": 9.98,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-10-27",
      "strong": 4,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 3,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "001219.SZ",
          "name": "青岛食品",
          "streak": 5,
          "chg": 9.99,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 28.8 亿不在 80~300 区间",
          "sigDate": "2026-10-27",
          "nmc": 28.8
        },
        {
          "code": "002708.SZ",
          "name": "光洋股份",
          "streak": 3,
          "chg": 10.03,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "600715.SH",
          "name": "文投控股",
          "streak": 3,
          "chg": 10,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 54.4 亿不在 80~300 区间",
          "sigDate": "2026-10-23",
          "nmc": 54.4
        },
        {
          "code": "601956.SH",
          "name": "东贝集团",
          "streak": 3,
          "chg": 9.92,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 28.4 亿不在 80~300 区间",
          "sigDate": "2026-10-23",
          "nmc": 28.4
        }
      ]
    },
    {
      "date": "2026-10-28",
      "strong": 2,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "002172.SZ",
          "name": "澳洋健康",
          "streak": 4,
          "chg": 9.91,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "603131.SH",
          "name": "上海沪工",
          "streak": 3,
          "chg": 10.02,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 44.8 亿不在 80~300 区间",
          "sigDate": "2026-10-28",
          "nmc": 44.8
        }
      ]
    },
    {
      "date": "2026-10-29",
      "strong": 4,
      "buckets": {
        "抓到且命中": 1,
        "抓到未命中强势": 0,
        "市值层砍掉": 3,
        "规则未命中": 0
      },
      "detail": [
        {
          "code": "002086.SZ",
          "name": "东方海洋",
          "streak": 4,
          "chg": 9.83,
          "bucket": "抓到且命中",
          "reason": "信号日提前给信号且对上真启动",
          "sigDate": "2026-10-29",
          "nmc": 110.3
        },
        {
          "code": "002172.SZ",
          "name": "澳洋健康",
          "streak": 3,
          "chg": 10.04,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 34.0 亿不在 80~300 区间",
          "sigDate": "2026-10-29",
          "nmc": 34
        },
        {
          "code": "002275.SZ",
          "name": "桂林三金",
          "streak": 3,
          "chg": 10.14,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 73.6 亿不在 80~300 区间",
          "sigDate": "2026-10-29",
          "nmc": 73.6
        },
        {
          "code": "600261.SH",
          "name": "阳光照明",
          "streak": 4,
          "chg": 10.06,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 46.6 亿不在 80~300 区间",
          "sigDate": "2026-10-29",
          "nmc": 46.6
        }
      ]
    },
    {
      "date": "2026-10-30",
      "strong": 2,
      "buckets": {
        "抓到且命中": 1,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 0
      },
      "detail": [
        {
          "code": "000995.SZ",
          "name": "皇台酒业",
          "streak": 3,
          "chg": 10.01,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 25.0 亿不在 80~300 区间",
          "sigDate": "2026-10-30",
          "nmc": 25
        },
        {
          "code": "002086.SZ",
          "name": "东方海洋",
          "streak": 3,
          "chg": 10.12,
          "bucket": "抓到且命中",
          "reason": "信号日提前给信号且对上真启动",
          "sigDate": "2026-10-30",
          "nmc": 110.3
        }
      ]
    },
    {
      "date": "2026-11-02",
      "strong": 5,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 4
      },
      "detail": [
        {
          "code": "002058.SZ",
          "name": "紫竹高科",
          "streak": 3,
          "chg": 10.02,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "002623.SZ",
          "name": "亚玛顿",
          "streak": 4,
          "chg": 9.98,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "600892.SH",
          "name": "大晟文化",
          "streak": 3,
          "chg": 10.08,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 25.4 亿不在 80~300 区间",
          "sigDate": "2026-10-29",
          "nmc": 25.4
        },
        {
          "code": "601599.SH",
          "name": "浙文影业",
          "streak": 5,
          "chg": 10.16,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "605577.SH",
          "name": "龙版传媒",
          "streak": 3,
          "chg": 9.98,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-11-03",
      "strong": 2,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 2,
        "规则未命中": 0
      },
      "detail": [
        {
          "code": "002088.SZ",
          "name": "鲁阳节能",
          "streak": 4,
          "chg": 10.04,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 34.2 亿不在 80~300 区间",
          "sigDate": "2026-11-03",
          "nmc": 34.2
        },
        {
          "code": "603381.SH",
          "name": "永臻股份",
          "streak": 4,
          "chg": 10.03,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 20.3 亿不在 80~300 区间",
          "sigDate": "2026-11-03",
          "nmc": 20.3
        }
      ]
    },
    {
      "date": "2026-11-04",
      "strong": 4,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 2,
        "规则未命中": 2
      },
      "detail": [
        {
          "code": "002088.SZ",
          "name": "鲁阳节能",
          "streak": 3,
          "chg": 9.96,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 34.2 亿不在 80~300 区间",
          "sigDate": "2026-11-04",
          "nmc": 34.2
        },
        {
          "code": "002388.SZ",
          "name": "新亚制程",
          "streak": 3,
          "chg": 9.98,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "603381.SH",
          "name": "永臻股份",
          "streak": 3,
          "chg": 10.01,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 20.3 亿不在 80~300 区间",
          "sigDate": "2026-11-04",
          "nmc": 20.3
        },
        {
          "code": "603657.SH",
          "name": "春光科技",
          "streak": 3,
          "chg": 10.02,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-11-05",
      "strong": 1,
      "buckets": {
        "抓到且命中": 1,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 0
      },
      "detail": [
        {
          "code": "002086.SZ",
          "name": "东方海洋",
          "streak": 3,
          "chg": 10.06,
          "bucket": "抓到且命中",
          "reason": "信号日提前给信号且对上真启动",
          "sigDate": "2026-11-03",
          "nmc": 110.3
        }
      ]
    },
    {
      "date": "2026-11-06",
      "strong": 4,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 1,
        "市值层砍掉": 3,
        "规则未命中": 0
      },
      "detail": [
        {
          "code": "002310.SZ",
          "name": "东方新能",
          "streak": 3,
          "chg": 9.95,
          "bucket": "抓到未命中强势",
          "reason": "有信号但未演化成强势，属正常噪声",
          "sigDate": "2026-11-06",
          "nmc": 93.3
        },
        {
          "code": "600327.SH",
          "name": "大东方",
          "streak": 5,
          "chg": 10.09,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 34.7 亿不在 80~300 区间",
          "sigDate": "2026-11-06",
          "nmc": 34.7
        },
        {
          "code": "601188.SH",
          "name": "龙江交通",
          "streak": 3,
          "chg": 10.12,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 54.6 亿不在 80~300 区间",
          "sigDate": "2026-11-04",
          "nmc": 54.6
        },
        {
          "code": "603366.SH",
          "name": "日出东方",
          "streak": 5,
          "chg": 10.04,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 67.2 亿不在 80~300 区间",
          "sigDate": "2026-11-06",
          "nmc": 67.2
        }
      ]
    },
    {
      "date": "2026-11-09",
      "strong": 5,
      "buckets": {
        "抓到且命中": 1,
        "抓到未命中强势": 0,
        "市值层砍掉": 3,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "002708.SZ",
          "name": "光洋股份",
          "streak": 3,
          "chg": 10.02,
          "bucket": "抓到且命中",
          "reason": "信号日提前给信号且对上真启动",
          "sigDate": "2026-11-09",
          "nmc": 151.2
        },
        {
          "code": "002931.SZ",
          "name": "锋龙股份",
          "streak": 3,
          "chg": 10.01,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "600327.SH",
          "name": "大东方",
          "streak": 4,
          "chg": 9.98,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 34.7 亿不在 80~300 区间",
          "sigDate": "2026-11-09",
          "nmc": 34.7
        },
        {
          "code": "600715.SH",
          "name": "文投控股",
          "streak": 3,
          "chg": 10.21,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 54.4 亿不在 80~300 区间",
          "sigDate": "2026-11-09",
          "nmc": 54.4
        },
        {
          "code": "603706.SH",
          "name": "东方环宇",
          "streak": 4,
          "chg": 10.03,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 34.8 亿不在 80~300 区间",
          "sigDate": "2026-11-09",
          "nmc": 34.8
        }
      ]
    },
    {
      "date": "2026-11-10",
      "strong": 3,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 2
      },
      "detail": [
        {
          "code": "603536.SH",
          "name": "惠发食品",
          "streak": 3,
          "chg": 10.01,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "603706.SH",
          "name": "东方环宇",
          "streak": 3,
          "chg": 10,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 34.8 亿不在 80~300 区间",
          "sigDate": "2026-11-10",
          "nmc": 34.8
        },
        {
          "code": "605255.SH",
          "name": "天普股份",
          "streak": 4,
          "chg": 10,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-11-11",
      "strong": 2,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "002148.SZ",
          "name": "北纬科技",
          "streak": 4,
          "chg": 10.05,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "605255.SH",
          "name": "天普股份",
          "streak": 3,
          "chg": 10.01,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 65.0 亿不在 80~300 区间",
          "sigDate": "2026-11-11",
          "nmc": 65
        }
      ]
    },
    {
      "date": "2026-11-12",
      "strong": 3,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 2
      },
      "detail": [
        {
          "code": "002148.SZ",
          "name": "北纬科技",
          "streak": 3,
          "chg": 10.05,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "002187.SZ",
          "name": "广百股份",
          "streak": 3,
          "chg": 10.07,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 35.1 亿不在 80~300 区间",
          "sigDate": "2026-11-10",
          "nmc": 35.1
        },
        {
          "code": "002205.SZ",
          "name": "国统股份",
          "streak": 3,
          "chg": 10.02,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-11-13",
      "strong": 1,
      "buckets": {
        "抓到且命中": 1,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 0
      },
      "detail": [
        {
          "code": "002685.SZ",
          "name": "华东重机",
          "streak": 4,
          "chg": 9.92,
          "bucket": "抓到且命中",
          "reason": "信号日提前给信号且对上真启动",
          "sigDate": "2026-11-13",
          "nmc": 83.9
        }
      ]
    },
    {
      "date": "2026-11-16",
      "strong": 1,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 1,
        "市值层砍掉": 0,
        "规则未命中": 0
      },
      "detail": [
        {
          "code": "002685.SZ",
          "name": "华东重机",
          "streak": 3,
          "chg": 9.93,
          "bucket": "抓到未命中强势",
          "reason": "有信号但未演化成强势，属正常噪声",
          "sigDate": "2026-11-16",
          "nmc": 83.9
        }
      ]
    },
    {
      "date": "2026-11-17",
      "strong": 4,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 4
      },
      "detail": [
        {
          "code": "002771.SZ",
          "name": "真视通",
          "streak": 5,
          "chg": 10,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "301391.SZ",
          "name": "卡莱特",
          "streak": 3,
          "chg": 20,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "603030.SH",
          "name": "全筑股份",
          "streak": 3,
          "chg": 10.23,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "603324.SH",
          "name": "盛剑科技",
          "streak": 5,
          "chg": 9.98,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-11-18",
      "strong": 1,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 1,
        "规则未命中": 0
      },
      "detail": [
        {
          "code": "002771.SZ",
          "name": "真视通",
          "streak": 4,
          "chg": 10.02,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 24.2 亿不在 80~300 区间",
          "sigDate": "2026-11-18",
          "nmc": 24.2
        }
      ]
    },
    {
      "date": "2026-11-19",
      "strong": 1,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 1
      },
      "detail": [
        {
          "code": "002579.SZ",
          "name": "中京电子",
          "streak": 5,
          "chg": 10.04,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-11-20",
      "strong": 6,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 0,
        "规则未命中": 6
      },
      "detail": [
        {
          "code": "002086.SZ",
          "name": "东方海洋",
          "streak": 3,
          "chg": 9.97,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "002199.SZ",
          "name": "东晶电子",
          "streak": 3,
          "chg": 10.01,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "002548.SZ",
          "name": "金新农",
          "streak": 4,
          "chg": 9.94,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "002579.SZ",
          "name": "中京电子",
          "streak": 4,
          "chg": 10.02,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "603960.SH",
          "name": "克来机电",
          "streak": 5,
          "chg": 10,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "605018.SH",
          "name": "长华集团",
          "streak": 3,
          "chg": 9.97,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-11-23",
      "strong": 7,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 4,
        "规则未命中": 3
      },
      "detail": [
        {
          "code": "002122.SZ",
          "name": "汇洲智能",
          "streak": 3,
          "chg": 10.04,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 57.2 亿不在 80~300 区间",
          "sigDate": "2026-11-23",
          "nmc": 57.2
        },
        {
          "code": "002164.SZ",
          "name": "宁波东力",
          "streak": 3,
          "chg": 9.99,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "002242.SZ",
          "name": "九阳股份",
          "streak": 3,
          "chg": 10.01,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 321.1 亿不在 80~300 区间",
          "sigDate": "2026-11-19",
          "nmc": 321.1
        },
        {
          "code": "002548.SZ",
          "name": "金新农",
          "streak": 3,
          "chg": 10.11,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 29.9 亿不在 80~300 区间",
          "sigDate": "2026-11-23",
          "nmc": 29.9
        },
        {
          "code": "300703.SZ",
          "name": "创源股份",
          "streak": 3,
          "chg": 20,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "600814.SH",
          "name": "杭州解百",
          "streak": 4,
          "chg": 10.05,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 49.9 亿不在 80~300 区间",
          "sigDate": "2026-11-23",
          "nmc": 49.9
        },
        {
          "code": "603926.SH",
          "name": "铁流股份",
          "streak": 3,
          "chg": 10,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        }
      ]
    },
    {
      "date": "2026-11-24",
      "strong": 6,
      "buckets": {
        "抓到且命中": 0,
        "抓到未命中强势": 0,
        "市值层砍掉": 3,
        "规则未命中": 3
      },
      "detail": [
        {
          "code": "002651.SZ",
          "name": "利君股份",
          "streak": 3,
          "chg": 9.95,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "002872.SZ",
          "name": "天圣制药",
          "streak": 3,
          "chg": 10.07,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 14.3 亿不在 80~300 区间",
          "sigDate": "2026-11-24",
          "nmc": 14.3
        },
        {
          "code": "600180.SH",
          "name": "*ST瑞茂",
          "streak": 3,
          "chg": 10,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "600722.SH",
          "name": "金牛化工",
          "streak": 3,
          "chg": 10.04,
          "bucket": "规则未命中",
          "reason": "信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区",
          "sigDate": null,
          "nmc": null
        },
        {
          "code": "600814.SH",
          "name": "杭州解百",
          "streak": 3,
          "chg": 10,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 49.9 亿不在 80~300 区间",
          "sigDate": "2026-11-23",
          "nmc": 49.9
        },
        {
          "code": "603030.SH",
          "name": "全筑股份",
          "streak": 3,
          "chg": 10.23,
          "bucket": "市值层砍掉",
          "reason": "规则命中但流通市值 28.8 亿不在 80~300 区间",
          "sigDate": "2026-11-24",
          "nmc": 28.8
        }
      ]
    }
  ]
};
