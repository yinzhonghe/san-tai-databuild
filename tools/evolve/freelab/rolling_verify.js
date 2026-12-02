/*
 * tools/evolve/freelab/rolling_verify.js · 多年滚动样本外验证（长历史专用）
 * ===========================================================================
 * 目的：破解"20 天 holdout 撞上大跌、统计功效不足"的困局。
 *       用 12 年长历史做【逐年切段】：对每个 holdout 年份 Y，
 *       用 Y 年数据独立结算破关模型，看它是否在多个年份都跑赢当年基准，
 *       还是只在某一年侥幸成立（=过拟合）。
 *
 * 方法：复用 verify_horizons.js 的 settleInDimension / baselineOf（同一结算器、同一门槛），
 *       只对样本加一个按年份的 filterFn，不改结算逻辑、不碰宪法、不消耗样本外额度
 *       （诊断性质，正式优化仍用 verify_horizons --segment）。
 *
 * 输出：learn/evolve/freelab/rolling_verify.json（不覆盖任何生产结果）
 *
 * 用法：
 *   EVOLVE_SAMPLE=<长历史样本> node tools/evolve/freelab/rolling_verify.js \
 *     --years 2015,2016,2017,2018,2019,2020,2021,2022,2023,2024,2025,2026
 */
'use strict';
var fs = require('fs');
var path = require('path');

var ROOT = path.dirname(path.dirname(path.dirname(__dirname)));
var EVO = path.join(ROOT, 'learn', 'evolve');
var LAB = path.join(EVO, 'freelab');
var CONST = path.join(EVO, 'constitution.json');
var MODELS = path.join(LAB, 'models.jsonl');
var OUT = path.join(LAB, 'rolling_verify.json');
var SAMPLE = process.env.EVOLVE_SAMPLE;
if (!SAMPLE) { console.error('[rolling] 需设置 EVOLVE_SAMPLE=<样本路径>'); process.exit(1); }

var VH = require('./verify_horizons.js');
var K = require('../kernel.js');

function loadJSON(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; } }
function loadJSONL(p) {
  try { return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(function (l) { return JSON.parse(l); }); }
  catch (e) { return []; }
}
function isNum(v) { return typeof v === 'number' && isFinite(v); }

/* 目标模型：默认取全样本已 PASSED 的 + 所有 month 候选（便于对比）。
   可通过 --ids 指定（逗号分隔）。 */
function pickModels(idsArg) {
  var all = loadJSONL(MODELS);
  if (idsArg) {
    var want = idsArg.split(',');
    return all.filter(function (m) { return want.indexOf(m.id) >= 0; });
  }
  var passed = loadJSON(path.join(LAB, 'verified_horizons.json'), {});
  var passedIds = {};
  (passed.dimensions || []).forEach(function (d) {
    (d.models || []).forEach(function (m) { if (m.verdict === 'PASSED') passedIds[m.id] = 1; });
  });
  // 取所有月线候选 + 全样本 PASSED 的
  return all.filter(function (m) { return m.horizon === 'month' || passedIds[m.id]; }).slice(-20);
}

function yearFilter(year) {
  var pre = String(year) + '-01-01', post = String(year + 1) + '-01-01';
  return function (s) { return s.date >= pre && s.date < post; };
}

function run() {
  var cons = loadJSON(CONST, {});
  var seal = K.verifySeal();
  var ai = process.argv.indexOf('--years');
  var years = (ai >= 0 ? process.argv[ai + 1] : '2015,2016,2017,2018,2019,2020,2021,2022,2023,2024,2025,2026')
    .split(',').map(function (x) { return parseInt(x, 10); }).filter(Boolean);
  var ii = process.argv.indexOf('--ids');
  var models = pickModels(ii >= 0 ? process.argv[ii + 1] : null);
  var monthDim = VH.DIMENSIONS.filter(function (d) { return d.key === 'month'; })[0];

  console.log('[rolling] 样本=%s 模型=%d 年份=%s 封印=%s',
    path.basename(SAMPLE), models.length, years.join(','), seal.ok ? '有效' : '失效');

  var results = [];
  // 串行逐年，避免并发读大文件打爆内存
  var chain = Promise.resolve();
  years.forEach(function (y) {
    chain = chain.then(function () {
      var f = yearFilter(y);
      return VH.baselineOf(monthDim, cons, f).then(function (base) {
        var jobs = models.map(function (m) {
          return VH.settleInDimension(m, monthDim, cons, seal.ok, base && base.winRate, f)
            .then(function (r) {
              return {
                id: m.id, name: m.name || '', verdict: r.verdict, reason: r.reason,
                metrics: r.metrics ? {
                  n: r.metrics.n, netRet: r.metrics.netRet, tStat: r.metrics.tStat,
                  winRate: r.metrics.winRate, wilsonLower: r.metrics.wilsonLower,
                  coverage: r.metrics.coverage, excessOverHold: r.metrics.excessOverHold,
                  worstSegmentNet: r.metrics.worstSegmentNet
                } : null
              };
            });
        });
        return Promise.all(jobs).then(function (rows) {
          results.push({ year: y, baseline: base ? {
            n: base.n, netRet: base.netRet, tStat: base.tStat, winRate: base.winRate
          } : null, models: rows });
          var pass = rows.filter(function (x) { return x.verdict === 'PASSED'; }).length;
          console.log('[rolling] %d: 基准净=%s%% t=%s | 模型%d 跑出%d',
            y, base && base.netRet, base && base.tStat, rows.length, pass);
        });
      });
    });
  });

  return chain.then(function () {
    // 汇总：每个模型跨年跑出次数 + 超额为正的年数（robustness 核心指标）
    var summary = models.map(function (m) {
      var hit = 0, excessPos = 0, yearsSeen = 0, nets = [];
      results.forEach(function (r) {
        var row = r.models.filter(function (x) { return x.id === m.id; })[0];
        if (!row || !row.metrics) return;
        yearsSeen++;
        if (row.verdict === 'PASSED') hit++;
        if (isNum(row.metrics.excessOverHold) && row.metrics.excessOverHold > 0) excessPos++;
        if (isNum(row.metrics.netRet)) nets.push(row.metrics.netRet);
      });
      return { id: m.id, name: m.name || '', yearsSeen: yearsSeen,
        passedYears: hit, positiveExcessYears: excessPos,
        avgNet: nets.length ? +(nets.reduce(function (a, b) { return a + b; }, 0) / nets.length).toFixed(3) : null };
    });
    var out = {
      generatedAt: new Date().toISOString(), sample: path.basename(SAMPLE),
      sealOk: seal.ok, years: years, modelCount: models.length,
      disclaimer: '多年滚动样本外诊断：模型在全样本(2025-2026短窗口)生成，此处在更长历史的各年份独立结算，检验是否跨年稳定。历史回测非前瞻收益，不构成投资建议。',
      summary: summary, byYear: results
    };
    fs.mkdirSync(LAB, { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(out, null, 2), 'utf8');
    console.log('[rolling] 汇总（跨年稳健性）：');
    summary.forEach(function (s) {
      console.log('  %s | 跑出 %d/%d 年 · 正超额 %d/%d 年 · 平均净 %s%%',
        s.id, s.passedYears, s.yearsSeen, s.positiveExcessYears, s.yearsSeen, s.avgNet);
    });
    console.log('[rolling] 已写入 %s', OUT);
    return out;
  });
}

run().catch(function (e) { console.error('[rolling] 失败:', e && e.stack || e); process.exit(1); });
module.exports = { run: run };
