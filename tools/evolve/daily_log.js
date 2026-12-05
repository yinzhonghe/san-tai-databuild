/*
 * tools/evolve/daily_log.js · 每日进化日志（白话版）压缩器
 * ==========================================================
 * 把两份大报告（evolve_report.js / freelab_report.js，合计约 10MB）压成
 * 一个小于 50KB 的 evolve_daily_log.js，供超跌页板块⑦每天从云端快速拉取。
 *
 * 只读已有报告里的 dailyHistory / plainLog 与结论字段，不推理、不编造；
 * 报告缺失时输出空 days，页面会明确写「暂无记录」，不拿 0 冒充。
 *
 * 用法：node tools/evolve/daily_log.js
 */
'use strict';
var fs = require('fs');
var path = require('path');

var ROOT = path.dirname(path.dirname(__dirname));
var OUT = path.join(ROOT, 'evolve_daily_log.js');
var FASTLOG = path.join(ROOT, 'learn', 'evolve', 'fastlane_log.jsonl');

function loadReport(name, globalName) {
  try {
    var code = fs.readFileSync(path.join(ROOT, name), 'utf8');
    var w = {};
    new Function('window', code)(w);
    return w[globalName] || null;
  } catch (e) { return null; }
}

function bjDay(s) {
  if (!s) return '';
  var m = String(s).match(/(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  var t = Date.parse(s);
  return isFinite(t) ? new Date(t + 8 * 3600000).toISOString().slice(0, 10) : '';
}

function build() {
  var E = loadReport('evolve_report.js', 'AB_EVOLVE_REPORT') || {};
  var F = loadReport('freelab_report.js', 'AB_FREELAB_REPORT') || {};
  var items = [];

  // 证据包自进化：报告里逐代留下的日志
  (E.dailyHistory || []).forEach(function (x) {
    var d = bjDay(x.at);
    if (!d) return;
    items.push({ date: d, system: '证据包自进化', tone: x.active > 0 ? 'good' : 'info',
      text: '跑到第 ' + (x.gen || 0) + ' 代，评估 ' + (x.evaluated || 0) + ' 条规则，启用 '
        + (x.active || 0) + ' 条；其余留在影子区继续观察，不冒充战果。' });
  });

  // 证据包快跑：每轮单独一条，写清「提了啥/去掉啥/验出啥」，不混进普通代次里
  var fastLines = [];
  try {
    fastLines = fs.readFileSync(FASTLOG, 'utf8').split('\n').filter(Boolean).map(function (l) {
      try { return JSON.parse(l); } catch (e) { return null; }
    }).filter(Boolean);
  } catch (e) { /* 无快跑日志则跳过 */ }
  fastLines.forEach(function (r) {
    var d = bjDay(r.at);
    if (!d) return;
    var dup = r.dedupSkipped || 0;
    var isV3 = (r.panel === 'm' || r.panel === 'month');
    var panelTag = isV3 ? '（强势票埋伏·v3.0.0）'
      : (r.panel && r.panel !== 'fast' ? '（增强面板·含资金流）' : '');
    items.push({ date: d, system: '证据包快跑', tone: r.active > 0 ? 'good' : 'info',
      text: '第 ' + (r.round || 0) + ' 轮' + panelTag + '：智谱提 '
        + (r.sketches || 0) + ' 条方向，剔除重复 ' + dup + ' 条，注入 ' + (r.injected || 0)
        + ' 个变体；真实回测评估 ' + (r.evaluated || 0) + ' 条，过六关 ' + (r.active || 0)
        + ' 条。' + (r.oneLine ? '方向：' + r.oneLine : '') });
  });

  // 自由推演：报告生成器已从原始日志压好的短句
  (F.plainLog || []).forEach(function (day) {
    (day.items || []).forEach(function (it) {
      items.push({ date: day.date, system: it.system || '自由推演', text: it.text || '', tone: it.tone || 'info' });
    });
  });
  items.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });

  /* v3.0.0：summary.evidence 优先读 population.json 真实状态（快跑每代都会写），
     旧报告 evolve_report.js 的 population 快照可能滞后，避免总览与快跑明细对不上。 */
  var popFile = path.join(ROOT, 'learn', 'evolve', 'population.json');
  var livePop = null;
  try { livePop = JSON.parse(fs.readFileSync(popFile, 'utf8')); } catch (e) { /* 读不到就用报告快照 */ }
  var reportPop = E.population || {};
  var pop = livePop && livePop.generation
    ? { generation: livePop.generation,
        evaluated: (livePop.rules || []).length,
        active: (livePop.rules || []).filter(function (r) { return r.status === 'active'; }).length,
        trialTotal: livePop.trialTotal }
    : reportPop;
  var dims = F.dimensions || [];
  var passed = 0, byDim = [];
  var dimName = { month: '月', week: '周', day: '日', intradayT0: '日内' };
  dims.forEach(function (d) {
    var n = d.passedCount || 0;
    passed += n;
    byDim.push((dimName[d.key] || d.key) + n);
  });
  var lp = F.livePool || {};
  var dateSet = {};
  items.forEach(function (x) { dateSet[x.date] = 1; });
  var dates = Object.keys(dateSet).sort().reverse();

  return {
    at: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
    generatedAt: new Date().toISOString(),
    source: { evolveReportAt: E.at || '', freelabReportAt: F.at || '' },
    /* 2026-12-05 宪法 v3.0.0：目标改成「提前埋伏启动新发里的最强势票」。
       这些是每天看日志时必须知道的前提，否则会拿旧口径误读新结果。 */
    caliber: {
      label: '强势票提前埋伏 v3.0.0（2026-12-05 人工修宪并重封印）',
      monthBaseline: '同口径基准=全市场T+20埋伏中位数 -0.30%（97340条）；全样本净 +0.42% / 胜率 46.88%。'
        + '旧基准沪深300ETF +1.74% 仅17条样本，已弃用（小资金埋伏个股的机会成本不是买蓝筹）。',
      earlyVsChase: '启动新发里最强10%(474条)：提前T日埋伏持20天 +59.6% / 胜率100%；普通启动票埋伏仅 +4.0%；'
        + '启动当天追进去持20天 -1.59% / 胜率36.7%。钱全在「提前量+选中强势票」。',
      eliteCommon: '强势票T日共性(AUC)：maGap60 0.583、ret60 0.578、maGap20 0.572、ret20 0.571、'
        + 'rsSlope20 0.567、amtTrend 0.564——启动前已是中期强势+均线多头+温和放量。',
      gate: '六关：净>0、t≥3、Wilson≥基线+2pp、覆盖≥0.5%、超额>0、强势票富集eliteLift≥1.3；'
        + '强势标签只做事后验证绝不进when；极低频特批轨 t≥8（仍须过elite关）',
      note: 'v3.0.0前 40 代 0 过五关，根因是两个错配：结算的是「追板」（从启动日算，实际亏钱）'
        + '+基准拿沪深300蓝筹(+1.74%鬼门关)。改口径实测：市场基准下47条过原五关，但强势票命中率几乎全0——'
        + '它们只在捡便宜普通股。故新增第六关eliteLift≥1.3（既有规则6条达标），逼其真正找强势票共性，不是放水。'
    },
    summary: {
      stamp: dates.length ? dates[0] : '',
      evidence: {
        generation: pop.generation || 0,
        evaluated: pop.evaluated || (E.heartbeat && E.heartbeat.evaluated) || 0,
        active: pop.active || 0,
        trialTotal: pop.trialTotal || 0,
        next: (function () {
          // 最新快跑方向优先，其次报告，最后兜底
          for (var i = fastLines.length - 1; i >= 0; i--) {
            if (fastLines[i] && fastLines[i].oneLine) return fastLines[i].oneLine;
          }
          return E.llmOneLine || (E.nextSteps && E.nextSteps[0]) || '继续积累样本，没过六关就不启用。';
        })()
      },
      freelab: {
        modelCount: (F.verified && F.verified.modelCount) || 0,
        passed: passed,
        byDim: byDim.join(' / '),
        pending: lp.totalPending || 0,
        settled: lp.totalSettled || 0,
        next: F.oneLine || (F.fundflow && F.fundflow.joinRate
          ? '资金流已接入 ' + (F.fundflow.joinRate * 100).toFixed(1) + '% 样本，继续补覆盖并把强势规律回验成模型。'
          : '继续补新数据与新特征，叙事假设先工程化再验。')
      }
    },
    days: dates.slice(0, 21).map(function (d) {
      return { date: d, items: items.filter(function (x) { return x.date === d; }) };
    }),
    caveat: '历史回测≠实盘前瞻；强势分是事后验证；触发数只是信号日命中，不构成投资建议。'
  };
}

var data = build();
fs.writeFileSync(OUT, '/* 自动生成 by tools/evolve/daily_log.js，勿手改 */\n'
  + 'window.AB_EVOLVE_DAILY = ' + JSON.stringify(data, null, 2) + ';\n', 'utf8');
console.log('[evolve-daily-log] 已写入 %s（%d 天 / %d 字节）', OUT, data.days.length,
  fs.statSync(OUT).size);
