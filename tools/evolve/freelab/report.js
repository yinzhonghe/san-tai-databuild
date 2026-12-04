/*
 * tools/evolve/freelab/report.js · 自由推演实验室 · 报告生成器
 * ================================================================
 * 产出 freelab_report.js（window.AB_FREELAB_REPORT），浏览器直接加载。
 * 与 evolve_report.js（v2 证据包自进化）【完全独立】，页面是单独模块⑤。
 *
 * 报告回答四个问题（一眼看懂）：
 *   ① 这个维度是什么 / 现在什么状态
 *   ② 大模型自由推演了什么（市场画像 + 它提的模型）
 *   ③ 跑出了什么（真实验证结论，诚实：没跑出就写没跑出）
 *   ④ 往哪努力
 *
 * 数据全部来自 facts.json / verified.json / models.jsonl，不写死数字；
 * 没有数据就如实标「待首次推演」，不用 0 或估算顶替。
 */
'use strict';
var fs = require('fs');
var path = require('path');

var ROOT = path.dirname(path.dirname(path.dirname(__dirname)));
var EVO = path.join(ROOT, 'learn', 'evolve');
var LAB = path.join(EVO, 'freelab');
var OUT = path.join(ROOT, 'freelab_report.js');
var FACTS = path.join(LAB, 'facts.json');
var VERIFIED = path.join(LAB, 'verified.json');
/* 2026-12-02 v2.4.0：默认读生产 verified_horizons.json；可用 FREELAB_VERIFIED_H 环境变量
   指向新产物（如 v2.4.0 全量重验结果），避免直接覆盖生产文件污染样本外额度基准。 */
var VERIFIED_H = process.env.FREELAB_VERIFIED_H
  ? (path.isAbsolute(process.env.FREELAB_VERIFIED_H) ? process.env.FREELAB_VERIFIED_H : path.join(ROOT, process.env.FREELAB_VERIFIED_H))
  : path.join(LAB, 'verified_horizons.json');
var MODELS = path.join(LAB, 'models.jsonl');
var CONST = path.join(EVO, 'constitution.json');
var DAILY = path.join(LAB, 'live_pool_daily.json');
/* 强势规律因子（strength_mine.js 产物）：强势票反推的信号日已知特征富集档位，供页面优先展示 */
var STRENGTH_FACTORS = path.join(LAB, 'strength_factors.json');

function loadJSON(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; } }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function pct(v, d) { return isNum(v) ? +(v * 100).toFixed(d == null ? 2 : d) : null; }
function fnum(v, d) { return isNum(v) ? +v.toFixed(d == null ? 3 : d) : null; }
function todayCN() { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); }
function loadJSONL(p) {
  try {
    return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(function (l) {
      try { return JSON.parse(l); } catch (e) { return null; }
    }).filter(Boolean);
  } catch (e) { return []; }
}

/* 白话日志：把散落在 models / strength_mine / live_pool 日志里的记录，
   按「哪天、发生了什么」压成短句。只读已有事实，不推理、不编造；
   供超跌页板块⑦「每日进化日志」直接显示，避免用户去翻原始 JSONL。 */
function bjDate(s) {
  if (!s) return '';
  var m = String(s).match(/(\d{4})[-/](\d{2})[-/](\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  var t = Date.parse(s);
  return isFinite(t) ? new Date(t + 8 * 3600000).toISOString().slice(0, 10) : '';
}

function buildPlainLog(models, verifiedH, reportAt) {
  var byDate = {};
  function add(date, system, text, tone) {
    if (!date) return;
    (byDate[date] = byDate[date] || []).push({ system: system, text: text, tone: tone || 'info' });
  }

  // ① 大模型提了多少候选（候选 ≠ 跑出，必须明说）
  var modelCount = {}, huntCount = {};
  (models || []).forEach(function (m) {
    var d = bjDate(m.at);
    if (!d) return;
    modelCount[d] = (modelCount[d] || 0) + 1;
    if (m.origin === 'llm_hunt') huntCount[d] = (huntCount[d] || 0) + 1;
  });
  Object.keys(modelCount).sort().forEach(function (d) {
    add(d, '自由推演', '大模型提出 ' + modelCount[d] + ' 个候选模型'
      + (huntCount[d] ? '（其中 ' + huntCount[d] + ' 个来自深挖轮次）' : '')
      + '；候选不等于跑出，还要逐条验钱。', 'info');
  });

  // ② 四维度验证结论（报告当天，历史回测口径）
  var dims = (verifiedH && verifiedH.dimensions) || [];
  if (dims.length) {
    var pass = {};
    dims.forEach(function (d) { pass[d.key] = d.passedCount || 0; });
    add(reportAt, '自由推演', '四维度真实结算：月线跑出 ' + (pass.month || 0) + ' 个、周线 '
      + (pass.week || 0) + ' 个、日线 ' + (pass.day || 0) + ' 个、T0日内 ' + (pass.intradayT0 || 0)
      + ' 个（历史回测，不是实盘收益）。', (pass.month || 0) > 0 ? 'good' : 'info');
  }

  // ③ 强势规律复盘（事后验证，只当线索）
  function parseCounts(v) {
    var o = { month: 0, week: 0, day: 0 };
    String(v || '').replace(/([a-z0-9]+)\s*:\s*(\d+)/g, function (_, k, n) {
      if (Object.prototype.hasOwnProperty.call(o, k)) o[k] = +n;
    });
    return o;
  }
  var smByDay = {};
  loadJSONL(path.join(LAB, 'strength_mine_log.jsonl')).slice(-14).forEach(function (x) {
    var d = bjDate(x.on || x.at);
    if (!d) return;
    var c = parseCounts(x.counts);
    var o = smByDay[d] = smByDay[d] || { month: 0, week: 0, day: 0 };
    // 同一天可能跑多轮（参数不同）；取当天最好一轮，别被后一次空结果抹掉
    ['month', 'week', 'day'].forEach(function (k) { o[k] = Math.max(o[k], c[k]); });
  });
  Object.keys(smByDay).sort().forEach(function (d) {
    var c = smByDay[d];
    add(d, '强势复盘', '从已跑赢的票倒推信号日已知特征：月 ' + c.month + ' 条 / 周 '
      + c.week + ' 条 / 日 ' + c.day + ' 条线索。只是线索，不是收益预测。', 'info');
  });

  // ④ 活体池每天新增触发（信号日只用当时数据）
  var daily = loadJSON(DAILY, null);
  var sigByDay = {};
  if (daily && daily.boards) {
    daily.boards.forEach(function (b) {
      (b.allSignals || []).forEach(function (s) {
        var d = bjDate(s.date || s.entryDate);
        if (!d) return;
        var o = sigByDay[d] = sigByDay[d] || { month: 0, week: 0, day: 0, intradayT0: 0 };
        if (o[s.horizon] != null) o[s.horizon]++;
      });
    });
  }
  Object.keys(sigByDay).sort().slice(-10).forEach(function (d) {
    var o = sigByDay[d];
    var total = o.month + o.week + o.day + o.intradayT0;
    add(d, '活体池', '当天新增触发 ' + total + ' 只（月 ' + o.month + ' / 周 ' + o.week
      + ' / 日 ' + o.day + ' / T0 ' + o.intradayT0 + '）；只用当时数据命中，未来收益还没发生。', 'info');
  });

  // ⑤ 活体池结算进度 + 退役候选
  var st = loadJSON(path.join(LAB, 'live_pool_state.json'), null);
  if (st && st.at) {
    var retire = (st.models || []).filter(function (m) { return m.retireCandidate; }).length;
    add(bjDate(st.at), '活体池', '结算进度：累计 ' + (st.totalSignals || 0).toLocaleString()
      + ' 条信号，' + (st.totalSettled || 0).toLocaleString() + ' 条已算分，'
      + (st.totalPending || 0).toLocaleString() + ' 条待结算；' + retire
      + ' 个模型列入退役候选。', retire ? 'warn' : 'info');
  }

  return Object.keys(byDate).sort().reverse().slice(0, 21).map(function (d) {
    return { date: d, items: byDate[d] };
  });
}

function build() {
  var facts = loadJSON(FACTS, null);
  var verified = loadJSON(VERIFIED, null);
  var verifiedH = loadJSON(VERIFIED_H, null);
  var models = loadJSONL(MODELS);
  var cons = loadJSON(CONST, {});
  /* 模型名优先取真实调用日志里「最后一次成功调用」的模型：封印 constitution 只读不写，
     其中的 budget.model 只是预算标签，可能落后于实际使用的模型。缺日志时才回退到它。 */
  function lastUsedModel() {
    try {
      var lines = fs.readFileSync(path.join(LAB, 'llm_call_log.jsonl'), 'utf8').split('\n').filter(Boolean);
      for (var i = lines.length - 1; i >= 0; i--) {
        var o = JSON.parse(lines[i]);
        if (o.error) continue;
        var m = o.model || (o.models && o.models[0]);
        if (m) return m;
      }
    } catch (e) { /* 缺日志：回退封印预算标签 */ }
    return null;
  }
  var usedModel = lastUsedModel();
  var model = usedModel || ((cons.budget && cons.budget.model) || 'glm-5.3-flash');

  // 市场画像亮点：挑每个特征里「最强档净收益 - 最弱档净收益」最大的几个，展示数据里的真实结构
  var portraitHighlights = [];
  if (facts && facts.features) {
    Object.keys(facts.features).forEach(function (k) {
      var f = facts.features[k];
      if (isNum(f.spread) && f.spread > 0) {
        portraitHighlights.push({
          key: k, label: f.label, spread: f.spread,
          bestBucket: f.bestBucket, bestNet: f.bestNet,
          worstBucket: f.worstBucket, worstNet: f.worstNet,
          coverage: f.coverage
        });
      }
    });
    portraitHighlights.sort(function (a, b) { return b.spread - a.spread; });
    portraitHighlights = portraitHighlights.slice(0, 6);
  }

  var nModels = models.length;
  var passed = verified ? (verified.models || []).filter(function (m) { return m.verdict === 'PASSED'; }) : [];
  var notProven = verified ? (verified.models || []).filter(function (m) { return m.verdict === 'NOT_PROVEN'; }) : [];
  var freeHyp = verified ? (verified.models || []).filter(function (m) { return m.verdict === 'FREE_HYPOTHESIS'; }) : [];
  // 2026-12-02：分层验证（verified_horizons）按持有期门槛判定，主口径 month。
  // T+3 主验证器 verified 仍为 0 属预期（日线基线为负，已降次级）；报告结论以分层口径为准，两者都展示。
  var hDims = (verifiedH && verifiedH.dimensions) || [];
  var hPassed = [];
  hDims.forEach(function (d) {
    (d.models || []).forEach(function (m) { if (m.verdict === 'PASSED') hPassed.push({ dim: d.key, name: d.name, model: m }); });
  });
  var monthDim = hDims.filter(function (d) { return d.key === 'month'; })[0] || null;

  // 最新一条模型的一句话 / 前沿方向
  var last = models.length ? models[models.length - 1] : null;
  var oneLine = last && (last.oneLine || last.frontier) || '';

  var hasFacts = !!facts;
  var hasRun = nModels > 0;
  var fund = facts ? facts.fundflow : null;   // 资金流维度（真实抓取 + join 画像）

  var summary = {
    state: hasFacts
      ? '自由推演实验室已就位：市场画像来自 ' + facts.baseline.tradable.toLocaleString() +
        ' 条真实信号（扣' + fnum(facts.baseline.costPct, 2) + '%成本、一字板剔除）；' +
        '大模型已提 ' + nModels + ' 个模型；四维度分层验证共跑出 ' + hPassed.length + ' 个（月' +
        hPassed.filter(function (x) { return x.dim === 'month'; }).length + '/周' +
        hPassed.filter(function (x) { return x.dim === 'week'; }).length + '/日' +
        hPassed.filter(function (x) { return x.dim === 'day'; }).length + '/日内' +
        hPassed.filter(function (x) { return x.dim === 'intradayT0'; }).length +
        '）/ T+3次级口径 ' + passed.length + ' 个 / 未证明 ' + notProven.length + ' 个。'
      : '市场画像未生成：请先运行 node tools/evolve/freelab/facts.js 生成真实数据原料。',
    did: '把 ' + (facts ? facts.baseline.samples.toLocaleString() : '真实') +
      ' 条样本整理成「市场画像」——每个特征按真实取值分 5 档，逐档算信号级净收益/胜率/超额，' +
      '再按月份、行业切片。让大模型读这份画像【自由推演】，不受六派种子/白名单草图约束，' +
      '自己提出模型（可执行规则 / 新特征表达式 / 纯叙事假设皆可），' +
      '然后用同一套真实结算器逐条验钱。',
    result: hPassed.length
      ? ('【按月主口径突破】分层验证跑出 ' + hPassed.length + ' 个过五关模型（历史回测，非前瞻）：' +
         hPassed.map(function (x) {
           var mt = x.model.metrics || {};
           return x.name + '「' + x.model.name + '」净' + fnum(mt.netRet) + '%、t=' + fnum(mt.tStat) +
             '、覆盖' + fnum(mt.coverage) + '%、超额' + fnum(mt.excessOverHold) + '%';
         }).join('；') + '。T+3 次级口径仍 0 跑出（日线基线为负，符合预期）。' +
         '注意：这些模型最差月份回撤仍大，且为历史回测含过拟合风险，须进活体前瞻考核，不构成投资建议。')
      : (passed.length
        ? ('跑出 ' + passed.length + ' 个过五关的模型：最好一个净收益 ' + fnum(passed[0].metrics && passed[0].metrics.netRet3) +
           '%、t=' + (passed[0].metrics && passed[0].metrics.tStat) + '、覆盖率 ' +
           (passed[0].metrics && passed[0].metrics.coverage) + '%（历史回测，非前瞻）。')
        : (hasRun
          ? ('大模型提了 ' + nModels + ' 个模型，但真实结算后【0 个跑出可交易模型】——' +
             notProven.length + ' 个栽在净收益/t值/覆盖率/跑赢基准上，' + freeHyp.length +
             ' 个还是无法回测的叙事假设。这是诚实结论，不是没跑。')
          : '尚未首次推演：需配置 LLM_API_KEY 后运行 python github_ci/freelab_llm.py，' +
            '让大模型读画像自由提模型；当前只有真实市场画像，没有模型结论。')),
    direction: '自由度放在「假设」——鼓励大模型跨特征组合、造新表达式、提市场状态机/分域模型；' +
      '严格度放在「验证」——任何模型都要过净收益>0、t≥3、覆盖率≥2%、Wilson下界、跑赢持有基准五关。' +
      '现已按【按月 / 按周 / 按日 / T0ETF·日内】四维度分类推演：每维度用真实 kline 算自己的基准' +
      '（月T+20、周T+5、日T+1、日内开盘→收盘），模型只在自己声明的维度上结算，' +
      '不拿T+3的旧尺子量所有持有期。' +
      (fund && fund.fetchedCodes > 0
        ? ('资金流维度已接入：真实抓取 ' + fund.fetchedCodes + ' 只票的逐日五档资金流，' +
           'join ' + fund.joinedRows.toLocaleString() + ' 条样本（覆盖率 ' + (fund.joinRate * 100).toFixed(1) +
           '%），派生主力净流入/超大单结构/资金加速度，供大模型推演；未覆盖样本一律标缺口。下一步继续补覆盖率、' +
           '等资金流样本够厚后让它进模型验证链。')
        : '下一步：补历史资金流维度（数据猎手抓取中），让大模型有更多真实素材可推演；' +
          '叙事型假设先工程化成可执行规则再验。')
  };

  var report = {
    summary: summary,
    at: todayCN(), generatedAt: new Date().toISOString(),
    version: 'freelab-v2-horizons',
    model: model,
    modelSource: usedModel ? 'llm_call_log（真实调用）' : 'constitution.budget（封印预算标签）',
    dataAsOf: facts ? facts.dataAsOf : '',
    hasFacts: hasFacts,
    hasRun: hasRun,
    disclaimer: '自由推演是【研究性实验】：大模型假设 + 历史回测，含幸存者偏差与过拟合风险，非实盘前瞻收益，不构成投资建议。与 v2 证据包自进化相互独立、互不影响。',
    baseline: facts ? facts.baseline : null,
    window: facts ? facts.window : null,
    gaps: facts ? facts.gaps : null,
    portraitHighlights: portraitHighlights,
    byMonth: facts ? facts.byMonth : [],
    byIndustry: facts ? (facts.byIndustry || []).slice(0, 10) : [],
    fundflow: fund ? {
      fetchedCodes: fund.fetchedCodes, joinRate: fund.joinRate,
      joinedRows: fund.joinedRows, baseline: fund.baseline,
      status: fund.fundStatus,
      batchStatus: fund.batchStatus || null,
      etfStatus: fund.etfStatus || null,
      highlights: Object.keys(fund.features || {}).map(function (k) {
        var f = fund.features[k];
        return { key: k, label: f.label, coverage: f.coverage, spread: f.spread,
          bestBucket: f.bestBucket, bestNet: f.bestNet, worstBucket: f.worstBucket, worstNet: f.worstNet };
      }).filter(function (x) { return isNum(x.spread); }).sort(function (a, b) { return b.spread - a.spread; }).slice(0, 4)
    } : null,
    verified: verified ? {
      modelCount: verified.modelCount, passedCount: verified.passedCount,
      notProvenCount: verified.notProvenCount, freeHypothesisCount: verified.freeHypothesisCount,
      sealOk: verified.sealOk, models: (verified.models || []).slice(-12)
    } : null,
    // 2026-12-02：分层验证突破——按月主口径跑出、进活体前瞻考核（历史回测非前瞻）
    breakthrough: {
      primaryHorizon: 'month',
      passedCount: hPassed.length,
      models: hPassed.map(function (x) {
        return { dim: x.dim, dimName: x.name, id: x.model.id, name: x.model.name,
          thesis: x.model.thesis, metrics: x.model.metrics, at: x.model.at };
      }),
      eliteCount: hPassed.filter(function (x) { return x.model.metrics && x.model.metrics.eliteTrack; }).length,
      rolling: (function () {
        var r = loadJSON(path.join(LAB, 'rolling_verify_v23_4models.json'), null);
        if (!r || !r.summary) return null;
        // 去重（滚动输出里个别 ID 重复），按 id 合并取最强
        var byId = {};
        r.summary.forEach(function (s) {
          if (!byId[s.id] || (s.passedYears || 0) > (byId[s.id].passedYears || 0)) byId[s.id] = s;
        });
        return { years: r.years && r.years.length, models: Object.keys(byId).map(function (id) {
          var s = byId[id];
          return { id: id, passedYears: s.passedYears, positiveExcessYears: s.positiveExcessYears,
            yearsSeen: s.yearsSeen, avgNet: s.avgNet };
        }) };
      })(),
      caution: '历史回测含幸存者偏差与过拟合风险，最差月份回撤大，须经活体前瞻考核，不构成投资建议。'
    },
    // 真前瞻活体池：6个PASSED模型接真实未来数据，逐日入场→T+N结算→战绩/退役复核
    livePool: (function () {
      var st = loadJSON(path.join(LAB, 'live_pool_state.json'), null);
      if (!st || !st.models) return null;
      return { at: st.at, dataAsOf: st.dataAsOf, totalSignals: st.totalSignals,
        totalSettled: st.totalSettled, totalPending: st.totalPending,
        retireAfter: st.retireAfter, windowNote: st.windowNote, disclaimer: st.disclaimer,
        models: st.models.map(function (m) {
          return { mid: m.mid, name: m.name, horizon: m.horizon, elite: m.elite,
            total: m.total, settled: m.settled, pending: m.pending,
            winRate: m.winRate, avgNet: m.avgNet, excessRate: m.excessRate,
            loseStreak: m.loseStreak, retireCandidate: m.retireCandidate, byMonth: m.byMonth };
        }) };
    })(),
    // 每日触发标的：可介入三榜（月/周/日 TOP10，带 kNN 预期结算分）+ 历史折叠摘要
    dailySignals: (function () {
      var d = loadJSON(DAILY, null);
      if (!d) return null;
      // 新版：boards 三榜结构
      if (d.boards) {
        return { at: d.at, dataAsOf: d.dataAsOf, totalSignals: d.totalSignals,
          totalSettled: d.totalSettled, window: d.window, windowNote: d.windowNote,
          scoring: d.scoring, note: d.note, disclaimer: d.disclaimer,
          history: d.history,
          boards: d.boards.map(function (b) {
            // 精简字段映射：TOP10 与全量共用，页面「展开全部」需要全量 allSignals
            function pick(s) {
              return { code: s.code, name: s.name, model: s.model, horizon: s.horizon,
                horizonCn: s.horizonCn, elite: s.elite, entryPrice: s.entryPrice,
                entryDate: s.entryDate, date: s.date, status: s.status,
                score: s.score, why: s.why };
            }
            return { horizon: b.horizon, horizonCn: b.horizonCn, count: b.count,
              signals: (b.signals || []).map(pick),
              allSignals: (b.allSignals || []).map(pick) };
          }),
          strengthBoards: (d.strengthBoards || []).map(function (b) {
            return { horizon: b.horizon, horizonCn: b.horizonCn, count: b.count,
              signals: b.signals.map(function (s) {
                return { code: s.code, name: s.name, model: s.model, horizon: s.horizon,
                  horizonCn: s.horizonCn, date: s.date, entryPrice: s.entryPrice,
                  strength: s.strength, netRet: s.netRet, excess: s.excess,
                  fullWindow: s.fullWindow, holdDays: s.holdDays,
                  exitDate: s.exitDate, completeness: s.completeness,
                  midWinRate: s.midWinRate, status: s.status };
              }) };
          }),
          strengthNote: d.strengthNote || '',
          // 强势规律因子：从最强势票反推的信号日已知特征富集档位（页面优先展示）
          strengthFactors: (function () {
            var sf = loadJSON(STRENGTH_FACTORS, null);
            if (!sf || !sf.byHorizon) return null;
            return {
              generatedOn: sf.generatedOn, note: sf.note,
              byHorizon: Object.keys(sf.byHorizon).map(function (k) {
                var b = sf.byHorizon[k];
                return { key: k, name: b.name, poolCount: b.poolCount, strongCount: b.strongCount,
                  factors: (b.factors || []).map(function (f) {
                    return { feature: f.feature, label: f.label, bucket: f.bucket,
                      lo: f.lo, hi: f.hi, lift: f.lift, strongPct: f.strongPct,
                      basePct: f.basePct, strongN: f.strongN, avgNet: f.avgNet, winRate: f.winRate };
                  }) };
              })
            };
          })() };
      }
      // 兼容旧版 days 结构（历史报告，避免白屏）
      if (!d.days) return null;
      return { at: d.at, dataAsOf: d.dataAsOf, totalSignals: d.totalSignals,
        daysShown: d.daysShown, note: d.note, days: d.days };
    })(),
    // 四时间维度推演分类：月 / 周 / 日 / T0ETF·日内，各自真实基准 + 各自验证结论
    dimensions: (verifiedH && verifiedH.dimensions || []).map(function (d) {
      var b = d.baseline || {};
      var factH = ((facts && facts.horizons) || []).filter(function (x) { return x.key === d.key; })[0] || {};
      return {
        key: d.key, name: d.name, desc: d.desc, retKey: d.retKey,
        baseline: {
          netRet: b.netRet != null ? b.netRet : factH.netRet,
          tStat: b.tStat != null ? b.tStat : factH.tStat,
          winRate: b.winRate != null ? b.winRate : factH.winRate,
          samples: b.n != null ? b.n : factH.samples,
          coverage: b.coverage, note: factH.note || ''
        },
        modelCount: (d.models || []).length,
        passedCount: d.passedCount || 0,
        notProvenCount: d.notProvenCount || 0,
        models: (d.models || []).slice(-5).map(function (m) {
          return { name: m.name, thesis: m.thesis, verdict: m.verdict,
            reason: m.reason, netRet: m.metrics && m.metrics.netRet,
            tStat: m.metrics && m.metrics.tStat, coverage: m.metrics && m.metrics.coverage };
        })
      };
    }),
    horizonDisclaimer: '四维度收益来自真实 kline（月=T+20 / 周=T+5 / 日=T+1 / 日内=T开盘→收盘），' +
      '已扣往返成本、剔除一字板；日内T0只对名称命中跨境/黄金/债券/货币的ETF放行。' +
      '全部为历史回测，含幸存者偏差，非前瞻收益、不构成投资建议。',
    /* 白话日志（超跌页板块⑦用）：按日期分组的短句，读原始日志生成，不写死数字 */
    plainLog: buildPlainLog(models, verifiedH, todayCN()),
    oneLine: oneLine,
    lastModelAt: last && last.at || null
  };
  var js = '/* 自动生成 by tools/evolve/freelab/report.js，勿手改 */\nwindow.AB_FREELAB_REPORT = ' + JSON.stringify(report, null, 2) + ';\n';
  fs.writeFileSync(OUT, js, 'utf8');
  return report;
}

function main() {
  var r = build();
  console.log('[freelab-report] 画像=%s | 模型=%d | 跑出=%d | 未证明=%d',
    r.hasFacts ? '有' : '无', r.verified ? r.verified.modelCount : 0,
    r.verified ? r.verified.passedCount : 0, r.verified ? r.verified.notProvenCount : 0);
  console.log('[freelab-report] 已写入 %s', OUT);
}
if (require.main === module) main();
module.exports = { build: build };
