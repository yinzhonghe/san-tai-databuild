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
    items.push({ date: d, system: '证据包快跑', tone: r.active > 0 ? 'good' : 'info',
      text: '第 ' + (r.round || 0) + ' 轮' + (r.panel && r.panel !== 'fast' ? '（增强面板·含资金流）' : '') + '：智谱提 '
        + (r.sketches || 0) + ' 条方向，剔除重复 ' + dup + ' 条，注入 ' + (r.injected || 0)
        + ' 个变体；真实回测评估 ' + (r.evaluated || 0) + ' 条，过五关 ' + (r.active || 0)
        + ' 条。' + (r.oneLine ? '方向：' + r.oneLine : '') });
  });

  // 自由推演：报告生成器已从原始日志压好的短句
  (F.plainLog || []).forEach(function (day) {
    (day.items || []).forEach(function (it) {
      items.push({ date: day.date, system: it.system || '自由推演', text: it.text || '', tone: it.tone || 'info' });
    });
  });
  items.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });

  var pop = E.population || {};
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
    summary: {
      stamp: dates.length ? dates[0] : '',
      evidence: {
        generation: pop.generation || 0,
        evaluated: (E.heartbeat && E.heartbeat.evaluated) || pop.total || 0,
        active: pop.active || 0,
        trialTotal: pop.trialTotal || 0,
        next: E.llmOneLine || (E.nextSteps && E.nextSteps[0]) || '继续积累样本，没过五关就不启用。'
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
