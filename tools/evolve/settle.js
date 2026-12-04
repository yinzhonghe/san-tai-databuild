/*
 * tools/evolve/settle.js · 信号级净收益结算器（B/T4 定稿）
 * ==========================================================
 * 修复 v1 的致命统计错误：v1 只统计「命中启动」样本的 ret3，未命中样本的收益被丢弃——
 * 等于「只算赢的牌，不算输的牌」。本结算器按定稿口径：
 *   - 每个信号都算钱：T 日收盘买入 → T+3 收盘卖出（无论是否命中启动）
 *   - 一字板（sigOneWord）不可成交 → 剔除，不参与结算
 *   - 扣成本：双边佣金 + 卖出印花税 + 滑点 = 0.21%/次（constitution.costModel）
 *   - 机会成本：必须跑赢同期持有沪深300（constitution.target.opportunityCost）
 *   - 覆盖率：低覆盖信号只能进构件池，不能单独上场
 *   - 最短板稳健分：各子时间段取最差而非平均（M5）
 *   - 逐条件消融：剔除每个条件重跑，识别噪声条件（M5）
 *
 * 用法：
 *   node tools/evolve/settle.js --baseline          # 算固定标尺（信号级）
 *   node tools/evolve/settle.js --rule <rule.json>  # 结算单条规则的信号级净收益
 *   node tools/evolve/settle.js --ablate <rule.json># 逐条件消融
 */
'use strict';
var fs = require('fs');
var path = require('path');
var R = require('./rules.js');
var K = require('./kernel.js');

var ROOT = path.dirname(path.dirname(__dirname));
var EVO = path.join(ROOT, 'learn', 'evolve');
var PANEL = path.join(EVO, 'panel.jsonl');
var PANEL_FAST = path.join(EVO, 'panel_sample100k.jsonl');
/* 资金流增强样本（build_fundflow_samples.js 生成，f 注入 main5/superRatio5/accel/mainPctT）。
   默认不启用，避免污染不认识资金流的老链路；用 EVOLVE_PANEL=ff / ff-full 显式切换。 */
var PANEL_FF = path.join(EVO, 'panel_sample100k_ff.jsonl');
var PANEL_FF_FULL = path.join(EVO, 'panel_ff.jsonl');
var CONST = path.join(EVO, 'constitution.json');
function loadJSON(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; } }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function cons() { return loadJSON(CONST, {}); }
/* 多轨：
   - 默认 fast = 10万采样（秒级）；
   - EVOLVE_PANEL=full 全样本（精确）；
   - EVOLVE_PANEL=ff / ff-full 资金流增强样本（98% join，缺数据字段不写→skip）。
   增强样本不存在时自动回退到对应普通样本，不编造。 */
function panelPath() {
  var mode = process.env.EVOLVE_PANEL || '';
  if (mode === 'ff' || mode === 'ff-full') {
    var ff = mode === 'ff-full' ? PANEL_FF_FULL : PANEL_FF;
    if (fs.existsSync(ff)) return ff;
    return mode === 'ff-full' ? PANEL : (fs.existsSync(PANEL_FAST) ? PANEL_FAST : PANEL);
  }
  if (mode === 'full') return PANEL;
  return fs.existsSync(PANEL_FAST) ? PANEL_FAST : PANEL;
}

/* 2026-12-04：进程内面板缓存。
   一代演化里几百条规则反复读同一个 56MB 面板，逐条 readline+JSON.parse 是主要耗时，
   500+ 并发时还会耗尽文件句柄。样本在单代内只读；enrichFn 走浅拷贝，绝不污染缓存。 */
var PANEL_ROWS = null;
var PANEL_ROWS_PATH = '';
function loadPanelRows(p) {
  if (PANEL_ROWS && PANEL_ROWS_PATH === p) return PANEL_ROWS;
  var rows = [];
  var text = fs.readFileSync(p, 'utf8');
  var lines = text.split('\n');
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch (e) { /* 与流式版一致：坏行跳过 */ }
  }
  PANEL_ROWS = rows;
  PANEL_ROWS_PATH = p;
  return rows;
}

/* 成本模型：从 constitution 读，净收益 = 毛收益 - 往返成本 */
function roundTripCostPct() {
  var c = cons().costModel || {};
  return (c.commissionPctPerSide || 0.03) * 2 + (c.stampTaxPctSell || 0.05) +
    (c.slippagePctPerSide || 0.1) * 2;
}

/* 机会成本基准：同期沪深300涨幅（从 panel 里 isEtf 且代码是 510300 的样本近似；
   若面板无该代码，用全市场中位数收益作代理，并在 note 标明） */
function findBenchmarkRet(rows) {
  var hs300 = rows.filter(function (r) { return /510300|510310/.test(r.code); });
  if (hs300.length && isNum(hs300[0].y.sigRet3)) return { ret: hs300[0].y.sigRet3, source: 'CSI300_ETF' };
  var rets = rows.map(function (r) { return r.y.sigRet3; }).filter(isNum).sort(function (a, b) { return a - b; });
  if (!rets.length) return { ret: null, source: 'none' };
  return { ret: rets[Math.floor(rets.length / 2)], source: 'market_median_proxy' };
}

/* 2026-12-02：训练/holdout 时间切分（宪法 validation 从纸面落地）。
   口径：按 panel 样本日期，取最后 holdoutDays 个自然日为 holdout，之前为 train。
   规则须在 train 段生成/评分，holdout 段只做一次性验证；默认不切分（传 null）保持老链路行为。
   maxDate 由调用方从样本扫描获得后传入，避免重复全表扫描。 */
function splitFilter(segment, maxDate, opts) {
  var v = cons().validation || {};
  if (!v.enforced || !maxDate) return null;
  var days = v.holdoutDays || 20;
  var end = new Date(maxDate + 'T00:00:00+08:00').getTime();
  var cut = end - days * 86400000;
  return function (s) {
    var t = Date.parse(s.date + 'T00:00:00+08:00');
    if (!isFinite(t)) return false;
    return segment === 'holdout' ? (t >= cut) : (t < cut);
  };
}

/* 扫描样本日期范围（一次线性扫），返回 {min, max, n}。供 splitFilter 使用。 */
function scanDateRange(panelFile) {
  return new Promise(function (resolve) {
    var p = panelFile || panelPath();
    var min = null, max = null, n = 0;
    var rl = require('readline').createInterface({ input: fs.createReadStream(p, { encoding: 'utf8' }), crlfDelay: Infinity });
    rl.on('line', function (line) {
      if (!line.trim()) return;
      var d; try { d = JSON.parse(line).date; } catch (e) { return; }
      if (!d) return;
      n++;
      if (!min || d < min) min = d;
      if (!max || d > max) max = d;
    });
    rl.on('close', function () { resolve({ min: min, max: max, n: n }); });
  });
}

/* 核心：对过滤后的样本做信号级结算。
   rule 可为 null（全样本 baseline）。filterFn 可选（时间段/子空间）。
   enrichFn 可选：在 evalRule 之前给 s.f 注入【已编译且可复现】的新特征
   （自由推演实验室造新特征用；不传则生产链路行为完全不变）。 */
function settleStream(rule, filterFn, enrichFn) {
  var cost = roundTripCostPct();
  var rows = loadPanelRows(panelPath());
  return new Promise(function (resolve, reject) {
    try {
      var st = { n: 0, tradable: 0, eligible: 0, skippedOneWord: 0, skippedNoData: 0,
        sumNet: 0, netN: 0, wins: 0, rets: [], bySegment: {}, byDate: {},
        benchRet: null, universeRets: [] };
      for (var i = 0; i < rows.length; i++) {
        var s = rows[i];
        if (filterFn && !filterFn(s)) continue;
        // enrichFn 是自由推演的新特征注入；缓存对象绝不能被它改脏
        if (enrichFn) { s = Object.assign({}, s, { f: Object.assign({}, s.f || {}) }); enrichFn(s.f); }
        if (s.y && s.y.sigOneWord) { st.skippedOneWord++; continue; }
        if (!s.y || !isNum(s.y.sigRet3)) { st.skippedNoData++; continue; }
        st.eligible++;
        st.universeRets.push(s.y.sigRet3);
        if (/510300|510310/.test(s.code) && st.benchRet == null) st.benchRet = s.y.sigRet3;
        if (rule) {
          var v = R.evalRule(rule, s);
          if (v !== 'match') continue;
        }
        st.n++;
        st.tradable++;
        var net = s.y.sigRet3 - cost;
        st.sumNet += net; st.netN++;
        if (net > 0) st.wins++;
        st.rets.push(net);
        var seg = s.date.slice(0, 7);
        var g = st.bySegment[seg] = st.bySegment[seg] || { n: 0, sum: 0, wins: 0 };
        g.n++; g.sum += net; if (net > 0) g.wins++;
        var dg = st.byDate[s.date] = st.byDate[s.date] || { n: 0, sum: 0, wins: 0 };
        dg.n++; dg.sum += net; if (net > 0) dg.wins++;
      }
      var avgNet = st.netN ? st.sumNet / st.netN : null;
      var winRate = st.netN ? st.wins / st.netN : null;
      var wilson = (st.netN && st.wins != null) ? K.wilsonLower(st.wins, st.netN) : null;
      var sd = 0;
      if (st.netN > 1 && st.rets.length) {
        var mean = avgNet, ss = 0;
        for (var j = 0; j < st.rets.length; j++) ss += (st.rets[j] - mean) * (st.rets[j] - mean);
        sd = Math.sqrt(ss / (st.rets.length - 1));
      }
      var tStat = (sd > 0 && st.netN > 1) ? avgNet / (sd / Math.sqrt(st.netN)) : null;
      var coverage = st.eligible ? +(st.n / st.eligible * 100).toFixed(2) : 0;
      var bench = st.benchRet != null ? { ret: st.benchRet, source: 'CSI300_ETF' }
        : (st.universeRets.length
          ? (function () { var a = st.universeRets.slice().sort(function (x, y) { return x - y; });
              return { ret: a[Math.floor(a.length / 2)], source: 'market_median_proxy' }; })()
          : { ret: null, source: 'none' });
      var excess = (isNum(bench.ret) && isNum(avgNet)) ? +(avgNet - bench.ret).toFixed(4) : null;
      var segNets = Object.keys(st.bySegment).map(function (k) {
        var g = st.bySegment[k]; return g.n >= 20 ? g.sum / g.n : null;
      }).filter(isNum);
      var worstSeg = segNets.length ? Math.min.apply(null, segNets) : null;
      resolve({
        n: st.n, tradable: st.tradable, eligible: st.eligible,
        skippedOneWord: st.skippedOneWord, skippedNoData: st.skippedNoData,
        coverage: coverage, benchmarkRet: bench.ret, benchmarkSource: bench.source,
        excessOverHold: excess,
        grossAvg: st.netN ? (st.sumNet + cost * st.netN) / st.netN : null,
        costPct: cost, netRet3: avgNet == null ? null : +avgNet.toFixed(4),
        winRate: winRate == null ? null : +winRate.toFixed(4),
        wilsonLower: wilson == null ? null : +wilson.toFixed(4),
        tStat: tStat == null ? null : +tStat.toFixed(3),
        worstSegmentNet: worstSeg == null ? null : +worstSeg.toFixed(4),
        segments: Object.keys(st.bySegment).length,
        note: '信号级口径：每个T日信号都算钱；一字板剔除；扣往返成本' + cost.toFixed(2) + '%；概率性结论非「正确」'
      });
    } catch (e) { reject(e); }
  });
}

/* 机会成本比较：规则净收益 vs 同期持有基准/全市场中位数 */
function withOpportunityCost(stats, benchRet) {
  var out = Object.assign({}, stats);
  out.benchmarkRet = benchRet.ret;
  out.benchmarkSource = benchRet.source;
  out.excessOverHold = (isNum(benchRet.ret) && isNum(stats.netRet3))
    ? +(stats.netRet3 - benchRet.ret).toFixed(4) : null;
  return out;
}

/* 逐条件消融（M5）：去掉每个 when 条件重跑，识别噪声/核心条件 */
function ablate(rule) {
  var conds = rule.when || [];
  var tasks = [{ label: 'full', rule: rule }];
  conds.forEach(function (c, i) {
    var r2 = Object.assign({}, rule, { when: conds.filter(function (_, j) { return j !== i; }) });
    tasks.push({ label: 'without[' + i + ']:' + c.f + c.op, rule: r2 });
  });
  return Promise.all(tasks.map(function (t) {
    return settleStream(t.rule.when.length ? t.rule : null).then(function (s) {
      return { label: t.label, netRet3: s.netRet3, n: s.n };
    });
  })).then(function (results) {
    var full = results[0].netRet3;
    results.slice(1).forEach(function (r) {
      var delta = (isNum(full) && isNum(r.netRet3)) ? +(full - r.netRet3).toFixed(4) : null;
      r.contribution = delta;                       // 去掉该条件后净收益跌多少 = 该条件贡献
      r.role = delta == null ? 'unknown' : (Math.abs(delta) < 0.02 ? 'noise' : 'core');
    });
    return { full: full, conditions: results.slice(1),
      noise: results.slice(1).filter(function (r) { return r.role === 'noise'; }).map(function (r) { return r.label; }),
      core: results.slice(1).filter(function (r) { return r.role === 'core'; }).map(function (r) { return r.label; }) };
  });
}

function main() {
  var args = process.argv.slice(2);
  if (args[0] === '--baseline') {
    settleStream(null).then(function (s) {
      console.log('=== 信号级 baseline（全样本）===');
      console.log(JSON.stringify(s, null, 2));
      // --out <path>：把实测基线写盘，供 report.js 展示「当前窗口实测值」。
      // 宪法冻结基线是旧窗口标尺、不随样本漂移；这个文件是当前窗口的实测口径，二者不可混用。
      var oi = args.indexOf('--out');
      if (oi >= 0 && args[oi + 1]) {
        var rec = Object.assign({}, s, {
          generatedAt: new Date().toISOString(),
          panel: path.basename(panelPath()),
          note: '当前窗口实测基线（全样本口径）；宪法 baseline 冻结于旧窗口仅作参照，勿相减当超额'
        });
        fs.writeFileSync(args[oi + 1], JSON.stringify(rec, null, 2) + '\n');
        console.log('[settle] 实测基线已写入 ' + args[oi + 1]);
      }
    });
    return;
  }
  if (args[0] === '--rule' || args[0] === '--ablate') {
    var p = args[1];
    if (!p) { console.error('用法: --rule|--ablate <rule.json>'); process.exit(1); }
    var rule = loadJSON(p, null);
    if (!rule) { console.error('规则读取失败'); process.exit(1); }
    if (args[0] === '--ablate') {
      ablate(rule).then(function (a) { console.log(JSON.stringify(a, null, 2)); });
    } else {
      settleStream(rule).then(function (s) { console.log(JSON.stringify(s, null, 2)); });
    }
    return;
  }
  console.log('用法: --baseline | --rule <rule.json> | --ablate <rule.json>');
}
if (require.main === module) main();
module.exports = { settleStream: settleStream, ablate: ablate, withOpportunityCost: withOpportunityCost,
  roundTripCostPct: roundTripCostPct, findBenchmarkRet: findBenchmarkRet,
  splitFilter: splitFilter, scanDateRange: scanDateRange };
