/* 自动生成 by tools/evolve/freelab/report.js，勿手改 */
window.AB_FREELAB_REPORT = {
  "summary": {
    "state": "自由推演实验室已就位：市场画像来自 0 条真实信号（扣0.31%成本、一字板剔除）；大模型已提 7 个模型，验证跑出 0 个 / 未证明 0 个。",
    "did": "把 0 条样本整理成「市场画像」——每个特征按真实取值分 5 档，逐档算信号级净收益/胜率/超额，再按月份、行业切片。让大模型读这份画像【自由推演】，不受六派种子/白名单草图约束，自己提出模型（可执行规则 / 新特征表达式 / 纯叙事假设皆可），然后用同一套真实结算器逐条验钱。",
    "result": "大模型提了 7 个模型，但真实结算后【0 个跑出可交易模型】——0 个栽在净收益/t值/覆盖率/跑赢基准上，2 个还是无法回测的叙事假设。这是诚实结论，不是没跑。",
    "direction": "自由度放在「假设」——鼓励大模型跨特征组合、造新表达式、提市场状态机/分域模型；严格度放在「验证」——任何模型都要过净收益>0、t≥3、覆盖率≥2%、Wilson下界、跑赢持有基准五关。现已按【按月 / 按周 / 按日 / T0ETF·日内】四维度分类推演：每维度用真实 kline 算自己的基准（月T+20、周T+5、日T+1、日内开盘→收盘），模型只在自己声明的维度上结算，不拿T+3的旧尺子量所有持有期。下一步：补历史资金流维度（数据猎手抓取中），让大模型有更多真实素材可推演；叙事型假设先工程化成可执行规则再验。"
  },
  "at": "2026-12-01",
  "generatedAt": "2026-12-01T07:35:16.543Z",
  "version": "freelab-v2-horizons",
  "model": "glm-5.3-flash",
  "dataAsOf": "20261127",
  "hasFacts": true,
  "hasRun": true,
  "disclaimer": "自由推演是【研究性实验】：大模型假设 + 历史回测，含幸存者偏差与过拟合风险，非实盘前瞻收益，不构成投资建议。与 v2 证据包自进化相互独立、互不影响。",
  "baseline": {
    "constitutionNet": null,
    "measuredNet": null,
    "measuredWinRate": null,
    "samples": 0,
    "tradable": 0,
    "costPct": 0.31,
    "skippedOneWord": 0,
    "skippedNoData": 0
  },
  "window": {
    "firstDate": null,
    "lastDate": null
  },
  "gaps": {
    "noIndustry": 0,
    "shortHistory": 0,
    "note": "行业/一字板历史等缺口由数据猎手补，取不到就标缺口，不得假设有值；资金流维度见 fundflow 字段（真实抓取，未覆盖样本标缺口，不填0）"
  },
  "portraitHighlights": [],
  "byMonth": [],
  "byIndustry": [],
  "fundflow": {
    "fetchedCodes": 0,
    "joinRate": 0,
    "joinedRows": 0,
    "baseline": {
      "measuredNet": null,
      "measuredWinRate": null,
      "samples": 0,
      "costPct": 0.31
    },
    "status": {
      "fetchedCodes": 0,
      "coveragePct": 0,
      "unsupportedCodes": 0,
      "unsupportedReason": "",
      "failedCodes": 0
    },
    "batchStatus": {
      "source": null,
      "mergedCodes": 0,
      "stockCoveragePct": 0,
      "bjCodes": 0,
      "bjCovered": 0,
      "etfGapRows": 0,
      "window": null
    },
    "etfStatus": {
      "source": null,
      "fetchedEtfCodes": 0,
      "etfCoveragePct": 0,
      "earlyGapRows": 0,
      "earlyGapNote": "",
      "window": null
    },
    "highlights": []
  },
  "verified": {
    "modelCount": 7,
    "passedCount": 0,
    "notProvenCount": 0,
    "freeHypothesisCount": 2,
    "sealOk": false,
    "models": [
      {
        "id": "free_20261201_01",
        "thesis": "60日波动收缩至低位且板块相对强度斜率向上时，压缩后的方向性能在约一个月的持有期内兑现。",
        "origin": "llm_free",
        "modelType": "rule",
        "at": "2026-12-01 15:35",
        "verdict": "REJECT",
        "reason": "[FATAL] 宪法封印失效，拒绝验证。",
        "metrics": null
      },
      {
        "id": "free_20261201_02",
        "thesis": "板块强势具有月度粘性，选rsSlope20高分位且属于当月强势行业的个股按月持有，吃行业轮动的中段。",
        "origin": "llm_free",
        "modelType": "narrative",
        "at": "2026-12-01 15:35",
        "verdict": "FREE_HYPOTHESIS",
        "reason": "自由假设（叙事/无法直接执行的模型），尚未工程化为可回测规则；不计入「跑出模型」。",
        "metrics": null
      },
      {
        "id": "free_20261201_03",
        "thesis": "资金加速度为正而价格尚未兑现时，未来一周出现跟随上涨。",
        "origin": "llm_free",
        "modelType": "expression",
        "at": "2026-12-01 15:35",
        "verdict": "REJECT",
        "reason": "新特征未过可复现检查: 不可复现[flowLead]: 无样本可验",
        "metrics": null
      },
      {
        "id": "free_20261201_04",
        "thesis": "上升趋势中回调5–12%、量能收缩且主力未撤时，一周内完成修复。",
        "origin": "llm_free",
        "modelType": "rule",
        "at": "2026-12-01 15:35",
        "verdict": "REJECT",
        "reason": "[FATAL] 宪法封印失效，拒绝验证。",
        "metrics": null
      },
      {
        "id": "free_20261201_05",
        "thesis": "收盘位置高、实体充分的阳线且非高位连板股，次日存在情绪惯性。",
        "origin": "llm_free",
        "modelType": "expression",
        "at": "2026-12-01 15:35",
        "verdict": "REJECT",
        "reason": "新特征未过可复现检查: 不可复现[closeStrength]: 无样本可验",
        "metrics": null
      },
      {
        "id": "free_20261201_06",
        "thesis": "连阴≥3天后当日出现主力净占比为正且收回上方的反抽阳线，次日延续修复。",
        "origin": "llm_free",
        "modelType": "rule",
        "at": "2026-12-01 15:35",
        "verdict": "REJECT",
        "reason": "[FATAL] 宪法封印失效，拒绝验证。",
        "metrics": null
      },
      {
        "id": "free_20261201_07",
        "thesis": "T+0 ETF(跨境/黄金/债券/货币)的日内超额若存在，更可能来自二级价对IOPV的折溢价回归或隔夜外盘缺口的日内消化，而非个股式技术特征。",
        "origin": "llm_free",
        "modelType": "narrative",
        "at": "2026-12-01 15:35",
        "verdict": "FREE_HYPOTHESIS",
        "reason": "自由假设（叙事/无法直接执行的模型），尚未工程化为可回测规则；不计入「跑出模型」。",
        "metrics": null
      }
    ]
  },
  "dimensions": [
    {
      "key": "month",
      "name": "按月",
      "desc": "T收盘买→T+20收盘卖（约1个月）",
      "retKey": "d20",
      "baseline": {
        "netRet": null,
        "tStat": null,
        "winRate": null,
        "samples": 0,
        "coverage": 0,
        "note": ""
      },
      "modelCount": 2,
      "passedCount": 0,
      "notProvenCount": 0,
      "models": [
        {
          "name": "缩波×板块强度·月线延续(预注册)",
          "thesis": "60日波动收缩至低位且板块相对强度斜率向上时，压缩后的方向性能在约一个月的持有期内兑现。",
          "verdict": "REJECT",
          "reason": "宪法封印失效",
          "netRet": null,
          "tStat": null,
          "coverage": null
        },
        {
          "name": "强势行业月度粘性(叙事·待行业切片)",
          "thesis": "板块强势具有月度粘性，选rsSlope20高分位且属于当月强势行业的个股按月持有，吃行业轮动的中段。",
          "verdict": "REJECT",
          "reason": "宪法封印失效",
          "netRet": null,
          "tStat": null,
          "coverage": null
        }
      ]
    },
    {
      "key": "week",
      "name": "按周",
      "desc": "T收盘买→T+5收盘卖（约1周）",
      "retKey": "d5",
      "baseline": {
        "netRet": null,
        "tStat": null,
        "winRate": null,
        "samples": 0,
        "coverage": 0,
        "note": ""
      },
      "modelCount": 2,
      "passedCount": 0,
      "notProvenCount": 0,
      "models": [
        {
          "name": "资金加速领先价格·flowLead周线跟随(表达式)",
          "thesis": "资金加速度为正而价格尚未兑现时，未来一周出现跟随上涨。",
          "verdict": "REJECT",
          "reason": "新特征: 不可复现[flowLead]: 无样本可验",
          "netRet": null,
          "tStat": null,
          "coverage": null
        },
        {
          "name": "缩量回调主力未撤·周线修复(预注册)",
          "thesis": "上升趋势中回调5–12%、量能收缩且主力未撤时，一周内完成修复。",
          "verdict": "REJECT",
          "reason": "宪法封印失效",
          "netRet": null,
          "tStat": null,
          "coverage": null
        }
      ]
    },
    {
      "key": "day",
      "name": "按日",
      "desc": "T收盘买→T+1收盘卖（次日）",
      "retKey": "d1",
      "baseline": {
        "netRet": null,
        "tStat": null,
        "winRate": null,
        "samples": 0,
        "coverage": 0,
        "note": ""
      },
      "modelCount": 2,
      "passedCount": 0,
      "notProvenCount": 0,
      "models": [
        {
          "name": "强收盘实体·次日惯性(表达式)",
          "thesis": "收盘位置高、实体充分的阳线且非高位连板股，次日存在情绪惯性。",
          "verdict": "REJECT",
          "reason": "新特征: 不可复现[closeStrength]: 无样本可验",
          "netRet": null,
          "tStat": null,
          "coverage": null
        },
        {
          "name": "连阴后资金接刀·次日反抽(预注册)",
          "thesis": "连阴≥3天后当日出现主力净占比为正且收回上方的反抽阳线，次日延续修复。",
          "verdict": "REJECT",
          "reason": "宪法封印失效",
          "netRet": null,
          "tStat": null,
          "coverage": null
        }
      ]
    },
    {
      "key": "intradayT0",
      "name": "T0ETF·日内",
      "desc": "T开盘买→T收盘卖（仅T+0 ETF）",
      "retKey": "intra",
      "baseline": {
        "netRet": null,
        "tStat": null,
        "winRate": null,
        "samples": 0,
        "coverage": 0,
        "note": "仅放行名称命中跨境/黄金/债券/货币的T+0 ETF，其余标缺口不编造"
      },
      "modelCount": 1,
      "passedCount": 0,
      "notProvenCount": 0,
      "models": [
        {
          "name": "T0ETF折溢价回归与隔夜缺口(叙事·数据缺口)",
          "thesis": "T+0 ETF(跨境/黄金/债券/货币)的日内超额若存在，更可能来自二级价对IOPV的折溢价回归或隔夜外盘缺口的日内消化，而非个股式技术特征。",
          "verdict": "REJECT",
          "reason": "宪法封印失效",
          "netRet": null,
          "tStat": null,
          "coverage": null
        }
      ]
    }
  ],
  "horizonDisclaimer": "四维度收益来自真实 kline（月=T+20 / 周=T+5 / 日=T+1 / 日内=T开盘→收盘），已扣往返成本、剔除一字板；日内T0只对名称命中跨境/黄金/债券/货币的ETF放行。全部为历史回测，含幸存者偏差，非前瞻收益、不构成投资建议。",
  "oneLine": "当前画像其实是零样本空壳(全部分桶/月份/行业/四维基准均为null)——最值得做的不是选模型，而是回填数据：先补特征×四维度的分桶结算与fundflow/T0ETF字段，再验证这7条预注册假设；回填之前任何一条都不算规律。",
  "lastModelAt": "2026-12-01 15:35"
};
