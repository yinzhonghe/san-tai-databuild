/* 自动生成 by tools/evolve/freelab/report.js，勿手改 */
window.AB_FREELAB_REPORT = {
  "summary": {
    "state": "自由推演实验室已就位：市场画像来自 0 条真实信号（扣0.31%成本、一字板剔除）；大模型已提 7 个模型；按月主口径分层验证跑出 0 个 / T+3次级口径 0 个 / 未证明 4 个。",
    "did": "把 0 条样本整理成「市场画像」——每个特征按真实取值分 5 档，逐档算信号级净收益/胜率/超额，再按月份、行业切片。让大模型读这份画像【自由推演】，不受六派种子/白名单草图约束，自己提出模型（可执行规则 / 新特征表达式 / 纯叙事假设皆可），然后用同一套真实结算器逐条验钱。",
    "result": "大模型提了 7 个模型，但真实结算后【0 个跑出可交易模型】——4 个栽在净收益/t值/覆盖率/跑赢基准上，1 个还是无法回测的叙事假设。这是诚实结论，不是没跑。",
    "direction": "自由度放在「假设」——鼓励大模型跨特征组合、造新表达式、提市场状态机/分域模型；严格度放在「验证」——任何模型都要过净收益>0、t≥3、覆盖率≥2%、Wilson下界、跑赢持有基准五关。现已按【按月 / 按周 / 按日 / T0ETF·日内】四维度分类推演：每维度用真实 kline 算自己的基准（月T+20、周T+5、日T+1、日内开盘→收盘），模型只在自己声明的维度上结算，不拿T+3的旧尺子量所有持有期。下一步：补历史资金流维度（数据猎手抓取中），让大模型有更多真实素材可推演；叙事型假设先工程化成可执行规则再验。"
  },
  "at": "2026-12-02",
  "generatedAt": "2026-12-02T07:31:24.721Z",
  "version": "freelab-v2-horizons",
  "model": "glm-5.3-flashx",
  "modelSource": "llm_call_log（真实调用）",
  "dataAsOf": "20261127",
  "hasFacts": true,
  "hasRun": true,
  "disclaimer": "自由推演是【研究性实验】：大模型假设 + 历史回测，含幸存者偏差与过拟合风险，非实盘前瞻收益，不构成投资建议。与 v2 证据包自进化相互独立、互不影响。",
  "baseline": {
    "constitutionNet": -0.5671,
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
    "notProvenCount": 4,
    "freeHypothesisCount": 1,
    "sealOk": true,
    "models": [
      {
        "id": "free_20261202_01",
        "thesis": "从20日波动收缩中带确认突破的标的，中期趋势延续概率显著高于按月正基线，目标T+20超额>0。",
        "origin": "llm_free",
        "modelType": "rule",
        "at": "2026-12-02 15:31",
        "verdict": "REJECT",
        "reason": "新特征未过可复现检查: 不可复现[sqzBreak]: 无样本可验",
        "metrics": null
      },
      {
        "id": "free_20261202_02",
        "thesis": "20日相对强度斜率为正且60日中期趋势未破的标的，月度维度延续跑赢，目标超额>0于按月正基线。",
        "origin": "llm_free",
        "modelType": "rule",
        "at": "2026-12-02 15:31",
        "verdict": "NOT_PROVEN",
        "reason": "未过门槛: 净收益、t≥3、覆盖率、Wilson下界、跑赢基准（历史回测，非前瞻收益）",
        "metrics": {
          "n": 0,
          "tradable": 0,
          "eligible": 0,
          "skippedOneWord": 0,
          "skippedNoData": 0,
          "coverage": 0,
          "benchmarkRet": null,
          "benchmarkSource": "none",
          "excessOverHold": null,
          "grossAvg": null,
          "costPct": 0.31,
          "netRet3": null,
          "winRate": null,
          "wilsonLower": null,
          "tStat": null,
          "worstSegmentNet": null,
          "segments": 0,
          "note": "信号级口径：每个T日信号都算钱；一字板剔除；扣往返成本0.31%；概率性结论非「正确」"
        }
      },
      {
        "id": "free_20261202_03",
        "thesis": "主力净流入为正且边际加速、量能斜坡抬升的标的，未来一周资金接力概率高于按周基线。",
        "origin": "llm_free",
        "modelType": "rule",
        "at": "2026-12-02 15:31",
        "verdict": "NOT_PROVEN",
        "reason": "未过门槛: 净收益、t≥3、覆盖率、Wilson下界、跑赢基准（历史回测，非前瞻收益）",
        "metrics": {
          "n": 0,
          "tradable": 0,
          "eligible": 0,
          "skippedOneWord": 0,
          "skippedNoData": 0,
          "coverage": 0,
          "benchmarkRet": null,
          "benchmarkSource": "none",
          "excessOverHold": null,
          "grossAvg": null,
          "costPct": 0.31,
          "netRet3": null,
          "winRate": null,
          "wilsonLower": null,
          "tStat": null,
          "worstSegmentNet": null,
          "segments": 0,
          "note": "信号级口径：每个T日信号都算钱；一字板剔除；扣往返成本0.31%；概率性结论非「正确」"
        }
      },
      {
        "id": "free_20261202_04",
        "thesis": "缩量整理末端出现温和放量但价格未涨的标的，一周内向上变盘概率高于按周基线。",
        "origin": "llm_free",
        "modelType": "rule",
        "at": "2026-12-02 15:31",
        "verdict": "NOT_PROVEN",
        "reason": "未过门槛: 净收益、t≥3、覆盖率、Wilson下界、跑赢基准（历史回测，非前瞻收益）",
        "metrics": {
          "n": 0,
          "tradable": 0,
          "eligible": 0,
          "skippedOneWord": 0,
          "skippedNoData": 0,
          "coverage": 0,
          "benchmarkRet": null,
          "benchmarkSource": "none",
          "excessOverHold": null,
          "grossAvg": null,
          "costPct": 0.31,
          "netRet3": null,
          "winRate": null,
          "wilsonLower": null,
          "tStat": null,
          "worstSegmentNet": null,
          "segments": 0,
          "note": "信号级口径：每个T日信号都算钱；一字板剔除；扣往返成本0.31%；概率性结论非「正确」"
        }
      },
      {
        "id": "free_20261202_05",
        "thesis": "连续≥3日阴线、距20日高点回撤超5%、收盘贴近日内低点的标的，次日出现情绪修复反抽，跑赢为负的按日基线。",
        "origin": "llm_free",
        "modelType": "rule",
        "at": "2026-12-02 15:31",
        "verdict": "NOT_PROVEN",
        "reason": "未过门槛: 净收益、t≥3、覆盖率、Wilson下界、跑赢基准（历史回测，非前瞻收益）",
        "metrics": {
          "n": 0,
          "tradable": 0,
          "eligible": 0,
          "skippedOneWord": 0,
          "skippedNoData": 0,
          "coverage": 0,
          "benchmarkRet": null,
          "benchmarkSource": "none",
          "excessOverHold": null,
          "grossAvg": null,
          "costPct": 0.31,
          "netRet3": null,
          "winRate": null,
          "wilsonLower": null,
          "tStat": null,
          "worstSegmentNet": null,
          "segments": 0,
          "note": "信号级口径：每个T日信号都算钱；一字板剔除；扣往返成本0.31%；概率性结论非「正确」"
        }
      },
      {
        "id": "free_20261202_06",
        "thesis": "20日乖离过度拉伸(>15%)且近5日急涨的标的，次日兑现压力主导、均值回归，方向看跌，用于规避或对冲以跑赢按日基线。",
        "origin": "llm_free",
        "modelType": "rule",
        "at": "2026-12-02 15:31",
        "verdict": "REJECT",
        "reason": "新特征未过可复现检查: 不可复现[stretch60]: 无样本可验",
        "metrics": null
      },
      {
        "id": "free_20261202_07",
        "thesis": "跨境/黄金类T+0 ETF的二级市场溢价(相对IOPV偏离)具有日内均值回归性：高溢价时日内偏空回避、平价或折价时日内偏多，目标跑赢T0基线。",
        "origin": "llm_free",
        "modelType": "narrative",
        "at": "2026-12-02 15:31",
        "verdict": "FREE_HYPOTHESIS",
        "reason": "自由假设（叙事/无法直接执行的模型），尚未工程化为可回测规则；不计入「跑出模型」。",
        "metrics": null
      }
    ]
  },
  "breakthrough": {
    "primaryHorizon": "month",
    "passedCount": 0,
    "models": [],
    "caution": "历史回测含幸存者偏差与过拟合风险，最差月份回撤大，须经活体前瞻考核，不构成投资建议。"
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
      "notProvenCount": 1,
      "models": [
        {
          "name": "月线·缩量突破质量分",
          "thesis": "从20日波动收缩中带确认突破的标的，中期趋势延续概率显著高于按月正基线，目标T+20超额>0。",
          "verdict": "REJECT",
          "reason": "新特征: 不可复现[sqzBreak]: 无样本可验",
          "netRet": null,
          "tStat": null,
          "coverage": null
        },
        {
          "name": "月线·板块相对强度惯性",
          "thesis": "20日相对强度斜率为正且60日中期趋势未破的标的，月度维度延续跑赢，目标超额>0于按月正基线。",
          "verdict": "NOT_PROVEN",
          "reason": "未过门槛: 净收益、t≥3、覆盖率<1%、Wilson下界<0.5、跑赢基准",
          "netRet": null,
          "tStat": null,
          "coverage": 0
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
      "notProvenCount": 2,
      "models": [
        {
          "name": "周线·资金加速度共振",
          "thesis": "主力净流入为正且边际加速、量能斜坡抬升的标的，未来一周资金接力概率高于按周基线。",
          "verdict": "NOT_PROVEN",
          "reason": "未过门槛: 净收益、t≥3、覆盖率<2%、Wilson下界<0.5、跑赢基准",
          "netRet": null,
          "tStat": null,
          "coverage": 0
        },
        {
          "name": "周线·温和放量蓄势",
          "thesis": "缩量整理末端出现温和放量但价格未涨的标的，一周内向上变盘概率高于按周基线。",
          "verdict": "NOT_PROVEN",
          "reason": "未过门槛: 净收益、t≥3、覆盖率<2%、Wilson下界<0.5、跑赢基准",
          "netRet": null,
          "tStat": null,
          "coverage": 0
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
      "notProvenCount": 1,
      "models": [
        {
          "name": "日线·乖离过热回落",
          "thesis": "20日乖离过度拉伸(>15%)且近5日急涨的标的，次日兑现压力主导、均值回归，方向看跌，用于规避或对冲以跑赢按日基线。",
          "verdict": "REJECT",
          "reason": "新特征: 不可复现[stretch60]: 无样本可验",
          "netRet": null,
          "tStat": null,
          "coverage": null
        },
        {
          "name": "日线·连阴超跌反抽",
          "thesis": "连续≥3日阴线、距20日高点回撤超5%、收盘贴近日内低点的标的，次日出现情绪修复反抽，跑赢为负的按日基线。",
          "verdict": "NOT_PROVEN",
          "reason": "未过门槛: 净收益、t≥3、覆盖率<2%、Wilson下界<0.5、跑赢基准",
          "netRet": null,
          "tStat": null,
          "coverage": 0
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
      "notProvenCount": 1,
      "models": [
        {
          "name": "T0ETF·溢价均值回归(叙事)",
          "thesis": "跨境/黄金类T+0 ETF的二级市场溢价(相对IOPV偏离)具有日内均值回归性：高溢价时日内偏空回避、平价或折价时日内偏多，目标跑赢T0基线。",
          "verdict": "NOT_PROVEN",
          "reason": "未过门槛: 净收益、t≥3、覆盖率<2%、Wilson下界<0.5、跑赢基准",
          "netRet": null,
          "tStat": null,
          "coverage": 0
        }
      ]
    }
  ],
  "horizonDisclaimer": "四维度收益来自真实 kline（月=T+20 / 周=T+5 / 日=T+1 / 日内=T开盘→收盘），已扣往返成本、剔除一字板；日内T0只对名称命中跨境/黄金/债券/货币的ETF放行。全部为历史回测，含幸存者偏差，非前瞻收益、不构成投资建议。",
  "oneLine": "本轮画像分桶/基线数值全空属冷启动：以机制先验提交七条假设——月线缩量突破与相对强度惯性、周线资金加速度与温和放量蓄势、日线超跌买/超涨避对称结构、T0ETF溢价回归叙事——待真实分桶回填后逐一校准证伪。",
  "lastModelAt": "2026-12-02 15:31"
};
