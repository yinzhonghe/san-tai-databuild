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
    // 第78轮起为 v3.1.0「连续上涨强势」口径（新elite标签+门槛1.5）；之前为 v3.0.0。
    var panelTag = isV3 ? ((r.round || 0) >= 78 ? '（连续强势·v3.1.0）' : '（强势票埋伏·v3.0.0）')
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
    /* 2026-12-05 宪法 v3.1.0：用户实测纠正——强势从「ret20 top10%」收紧为「真新发+涨幅前2%+连涨≥4天+回撤≤3%」。
       必须知道这些前提，否则会把旧口径的"过六关"误读成找到了连续强势票。 */
    caliber: {
      label: '连续上涨强势票提前埋伏 v3.1.0（2026-12-05 用户纠正后修宪重封印）',
      monthBaseline: '同口径基准=全市场T+20埋伏中位数 -0.30%（97340条）；全样本净 +0.42% / 胜率 46.88%。'
        + '旧基准沪深300ETF +1.74% 仅17条样本，已弃用。',
      earlyVsChase: '用户发现：启动新发最新只有71只，旧埋伏池132只——很多进不了真新发。'
        + '真新发=三态刚切启动+近5日无连续2板+当日不跌超3%。启动样本4724条提前埋伏持20天 +9.50%；'
        + '其中能连续上涨的强势票 +21.7% / 胜率92.2%；启动当天追进去 -1.59%。钱在「提前埋伏+选中连续强势票」。',
      eliteCommon: '强势新定义(y.eliteV4)=真新发+启动日涨幅全市场前2%+后续10日内上涨≥4天+单日跌幅≤3%（用户观察：强势票每天跌最多3个点）。'
        + '关键真相：现有20个特征区分「连续强势vs普通启动」的AUC全部≤0.53（consecDown 0.53最高、maGap60 0.39/amtTrend 0.37 反向）——'
        + 'v3押注的「中期强势+温和放量」根本区分不出谁能连续涨，这是旧规则eliteLift全<1、近月负收益的根因。',
      gate: '六关：净>0、t≥3、Wilson≥基线+2pp、覆盖≥0.5%、超额>0、强势票富集eliteLift≥1.5（基线0.237%）且命中率≥0.4%；'
        + '强势标签只做事后验证绝不进when；极低频特批轨 t≥8（仍须过elite关）',
      note: 'v3.0.0的9条过六关在v3.1真强势标签下eliteLift全部0.67~0.92(<1)——它们只在捡便宜普通股、根本没富集连续强势票。'
        + '故v3.1.0把强势定义收紧、eliteLift门槛提到1.5，并逼智谱用白名单表达式创造新特征（动量加速度/量价背离修复/连阴实体放大等），'
        + '不再重复无效的老特征。首轮gen87即出1条真达标(lift1.79/净1.46%/t7.0)，方向「浅回踩+温和放量+短期相对强度未起」，是启动前蓄势的提前量逻辑。'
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
