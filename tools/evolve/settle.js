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
/* 2026-12-04：宪法 primaryHorizon=month(T+20)，但原面板/结算器只有 sigRet3，月维从未有过实测。
   月线面板由 tools/evolve 外的补数脚本从 kline 生成，落在 D 盘（不污染 C 盘源码目录）。
   EVOLVE_PANEL=m|month 切换；缺未来20日数据的尾部样本 fail-closed 跳过，绝不编造。 */
/* 2026-12-17 云端兼容：面板本地落 D 盘绝对路径，云端 checkout main 后落在仓库内 learn/evolve/。
   优先用本地 D 盘（本机主力口径逐字节不变），缺则回落仓库相对路径（云端 runner 无 D 盘）。
   pickPanel 返回存在的路径；都不存在时返回 D 盘路径让 eliteCut/panelPath 的 existsSync 判定 fail-closed。 */
function pickPanel(file) {
  var localD = 'D:/WorkBuddyData/WorkBuddy/2026-12-01-16-31-57/' + file;
  if (fs.existsSync(localD)) return localD;
  var inRepo = path.join(EVO, file);
  return fs.existsSync(inRepo) ? inRepo : localD;
}
var PANEL_M = pickPanel('panel_sample100k_m.jsonl');
/* 2026-12-05 v3.1.0：v4 面板带真强势标签 y.eliteV4（真新发+涨幅前2%+连涨≥4天+回撤≤3%）。
   m 模式优先用它；缺则回退旧月线面板（ Elite 统计会退化为旧 ret20 top10 口径，但不会崩）。 */
var PANEL_V4 = pickPanel('panel_v4.jsonl');
/* 2026-12-05 v3.2.0：v5 面板把强势标签改成跨阶段口径——真新发→新发健康(d3~8)继续连涨3~10天，
   每天跌幅≤3% 且上涨段至少2天全市场涨幅前2%（严格版每天前2%另存 eliteV5s 仅供参考）。 */
var PANEL_V5 = pickPanel('panel_v5.jsonl');
var PANEL_V6 = pickPanel('panel_v6.jsonl');  // v3.4 连板标签（strong35 强势口径底座）
var CONST = path.join(EVO, 'constitution.json');
function loadJSON(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; } }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
/* 2026-12-05 性能修复：旧版 cons() 每次都读宪法文件，而 isElite() 在样本循环里
   每条样本都调它——3500规则×10万样本=3.5亿次磁盘读取，一代跑不完。
   这里按 mtime 缓存宪法；循环内也不再调用 eliteCut()。 */
var _consCache = null, _consMtimeMs = -1;
function cons() {
  var st = null;
  try { st = fs.statSync(CONST); } catch (e) { /* 缺文件返回空对象 */ }
  if (_consCache && st && st.mtimeMs === _consMtimeMs) return _consCache;
  _consCache = loadJSON(CONST, {});
  _consMtimeMs = st ? st.mtimeMs : -1;
  return _consCache;
}
/* 多轨：
   - 默认 fast = 10万采样（秒级）；
   - EVOLVE_PANEL=full 全样本（精确）；
   - EVOLVE_PANEL=ff / ff-full 资金流增强样本（98% join，缺数据字段不写→skip）。
   增强样本不存在时自动回退到对应普通样本，不编造。 */
function panelPath() {
  var mode = process.env.EVOLVE_PANEL || '';
  if (mode === 'v6' || mode === 'limit2') return fs.existsSync(PANEL_V6) ? PANEL_V6 : PANEL_V5;
  if (mode === 'm' || mode === 'month') {
    if (fs.existsSync(PANEL_V5)) return PANEL_V5;
    return fs.existsSync(PANEL_V4) ? PANEL_V4 : PANEL_M;
  }
  if (mode === 'ff' || mode === 'ff-full') {
    var ff = mode === 'ff-full' ? PANEL_FF_FULL : PANEL_FF;
    if (fs.existsSync(ff)) return ff;
    return mode === 'ff-full' ? PANEL : (fs.existsSync(PANEL_FAST) ? PANEL_FAST : PANEL);
  }
  if (mode === 'full') return PANEL;
  return fs.existsSync(PANEL_FAST) ? PANEL_FAST : PANEL;
}
/* 持有期口径：m/month=宪法主口径 T+20；其余保持原 T+3 行为不变。 */
/* v3.4 连板面板 v6/limit2 与月线同为 T+20 口径（连板是 E 后 T+20 窗口内的未来事件），
   必须判为 month 并用 sigRet20 结算；否则用 T+3 收益结算 T+20 连板标签=口径错配。 */
function horizonOf() { return /^(m|month|v6|limit2)$/.test(process.env.EVOLVE_PANEL || '') ? 'month' : 'day'; }
function retKeyOf() { return horizonOf() === 'month' ? 'sigRet20' : 'sigRet3'; }
function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }); return s[Math.floor(s.length / 2)]; }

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

/* 机会成本基准（v3.0.0 宪法 target.opportunityCost.benchmark）：
   - MARKET_MEDIAN_AMBUSH（默认，v3.0.0）：同口径全市场 T+20 埋伏中位数——小资金埋伏个股的机会成本
     是「同期随便埋一只」，不是买蓝筹 ETF。样本充分、口径一致。
   - CSI300（旧口径，保留可回溯）：沪深300ETF，仅作历史对照。 */
function benchmarkMode() {
  var oc = (cons().target || {}).opportunityCost || {};
  return oc.benchmark || 'MARKET_MEDIAN_AMBUSH';
}
/* 基准中位数与样本集无关，整代只算一次；旧版每条规则都重排9.7万个数，是第二大耗时源。 */
var _benchCache = {};
function findBenchmarkRet(rows, retKey) {
  var key = retKey || 'sigRet3';
  var ck = panelPath() + '|' + key + '|' + benchmarkMode();
  if (Object.prototype.hasOwnProperty.call(_benchCache, ck)) return _benchCache[ck];
  var out;
  if (benchmarkMode() === 'CSI300') {
    var hs300 = rows.filter(function (r) { return /510300|510310/.test(r.code); });
    out = (hs300.length && isNum(hs300[0].y[key]))
      ? { ret: hs300[0].y[key], source: 'CSI300_ETF' }
      : { ret: null, source: 'none' };
  } else {
    var rets = rows.map(function (r) { return r.y && r.y[key]; }).filter(isNum).sort(function (a, b) { return a - b; });
    out = rets.length ? { ret: rets[Math.floor(rets.length / 2)], source: 'market_median_ambush' }
      : { ret: null, source: 'none' };
  }
  _benchCache[ck] = out;
  return out;
}
/* 强势票事后标签（v3.2.0 eliteHunt）：v5 面板 y.eliteV5 = 真新发→新发健康继续连涨3~10天
   + 每日跌幅≤3% + 上涨段至少2天涨幅前2%。只读不写，绝不进 evalRule。
   面板缺字段时 eliteHit 恒 0 → fail-closed，绝不把旧 ret20 口径冒充新强势。 */
function eliteCut() {
  var e = ((cons().target || {}).eliteHunt || {});
  if (!e.enabled) return null;
  var lr = e.labelRule || '';
  /* v3.5.0（2026-12-06）：用户新口径「连板3~5天+跨入新发健康」。
     strong35 = 面板 y.limitStreak∈[3,5]（E日起连续涨停3~5天，E+2起即 stateDays3~8 健康段）。
     仍走 v6 面板，只是换更严的标签判定。 */
  if (lr.indexOf('strong35') >= 0 && fs.existsSync(PANEL_V6)) return 'strong35';
  if (lr.indexOf('limit2') >= 0 && fs.existsSync(PANEL_V6)) return 'v6';
  return fs.existsSync(PANEL_V5) ? 'v5' : 'v4';
}
function strong35(s) {
  var st = s && s.y ? s.y.limitStreak : null;
  return isNum(st) && st >= 3 && st <= 5;
}
function isElite(s) {
  if (!s || !s.y) return false;
  var cut = eliteCut();
  if (cut === 'strong35') return strong35(s);
  return cut === 'v6' ? s.y.limit2 === true
    : (cut === 'v5' ? s.y.eliteV5 === true : s.y.eliteV4 === true);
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
  var retKey = retKeyOf(), horizon = horizonOf();
  return new Promise(function (resolve, reject) {
    try {
      var eCut = eliteCut();
      var hitElite = eCut === 'strong35'
        ? function (s) { return strong35(s); }
        : (eCut === 'v6'
        ? function (s) { return !!(s && s.y && s.y.limit2 === true); }
        : (eCut === 'v5'
          ? function (s) { return !!(s && s.y && s.y.eliteV5 === true); }
          : (eCut === 'v4'
          ? function (s) { return !!(s && s.y && s.y.eliteV4 === true); }
            : function () { return false; })));
      /* v3.7.0 近段窗口：全样本 alignRate 会被历史段稀释，规则可在 2025 年对齐 100 次、
         2026 近段一次没抓到仍过关（实测 75 条 active 在 2026-09~11 强势命中全 0）。
         近段单独统计命中/对齐，裁判据此淘汰「历史好看、近段失效」的过拟合规则。 */
      var ehCfg = (cons().target || {}).eliteHunt || {};
      var recentDays = isNum(ehCfg.recentWindowDays) ? ehCfg.recentWindowDays : 90;
      var maxDate = '';
      for (var di = 0; di < rows.length; di++) if (rows[di].date > maxDate) maxDate = rows[di].date;
      var recentCutoff = '';
      if (maxDate) {
        var rt = Date.parse(maxDate + 'T00:00:00+08:00') - recentDays * 86400000 + 8 * 3600000;
        if (isFinite(rt)) recentCutoff = new Date(rt).toISOString().slice(0, 10);
      }
      var st = { n: 0, tradable: 0, eligible: 0, skippedOneWord: 0, skippedNoData: 0,
        sumNet: 0, netN: 0, wins: 0, rets: [], bySegment: {}, byDate: {},
        benchRet: null, universeRets: [], universeWins: 0, benchRets: [],
        eliteHit: 0, universeElite: 0, eliteSumNet: 0, eliteWins: 0,
        strongSamples: [], recentN: 0, recentEliteHit: 0, recentStrongSamples: [] };
      for (var i = 0; i < rows.length; i++) {
        var s = rows[i];
        if (filterFn && !filterFn(s)) continue;
        // enrichFn 是自由推演的新特征注入；缓存对象绝不能被它改脏
        if (enrichFn) { s = Object.assign({}, s, { f: Object.assign({}, s.f || {}) }); enrichFn(s.f); }
        if (s.y && s.y.sigOneWord) { st.skippedOneWord++; continue; }
        if (!s.y || !isNum(s.y[retKey])) { st.skippedNoData++; continue; }
        st.eligible++;
        st.universeRets.push(s.y[retKey]);
        if (s.y[retKey] > cost) st.universeWins++;
        /* v3.0.0：全样本强势票基线（事后标签，仅统计）。hit=true 且 ret20≥eCut。 */
        if (hitElite(s)) st.universeElite++;
        if (rule) {
          var v = R.evalRule(rule, s);
          if (v !== 'match') continue;
        }
        st.n++;
        st.tradable++;
        var net = s.y[retKey] - cost;
        st.sumNet += net; st.netN++;
        if (net > 0) st.wins++;
        st.rets.push(net);
        /* v3.0.0：命中样本里的强势票命中数（事后验证，不参与 evalRule）。 */
        if (hitElite(s)) {
          st.eliteHit++; st.eliteSumNet += net; if (net > 0) st.eliteWins++;
          if (eCut === 'strong35') st.strongSamples.push({ code: s.code, date: s.date, limitStreak: s.y.limitStreak });
        }
        /* v3.7.0 近段统计：规则在最近 N 天是否仍能命中真强势票（不可被历史段稀释）。 */
        if (recentCutoff && s.date >= recentCutoff) {
          st.recentN++;
          if (hitElite(s)) {
            st.recentEliteHit++;
            if (eCut === 'strong35') st.recentStrongSamples.push({ code: s.code, date: s.date, limitStreak: s.y.limitStreak });
          }
        }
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
      /* v3.0.0：基准取同口径全市场埋伏中位数（宪法 benchmarkMode），可回溯到 CSI300 旧口径。 */
      var bench = findBenchmarkRet(rows, retKey);
      bench.n = st.universeRets.length;
      var excess = (isNum(bench.ret) && isNum(avgNet)) ? +(avgNet - bench.ret).toFixed(4) : null;
      /* v3.0.0：强势票富集率（事后验证）。eliteRate=命中样本强势票占比；
         eliteLift=eliteRate / 全样本强势票占比。两者只做裁判，不进预测。 */
      var eliteRate = st.n ? +(st.eliteHit / st.n).toFixed(4) : null;
      var universeEliteRate = st.eligible ? +(st.universeElite / st.eligible).toFixed(4) : null;
      var eliteLift = (eliteRate != null && universeEliteRate) ? +(eliteRate / universeEliteRate).toFixed(3) : null;
      /* v3.6.0：命中强势票的统计显著性（替代 T+20 收益 t/Wilson 关）。
         z = (命中率 - 基线强势率)/二项标准误；hitWilsonLower=命中强势票比例的单侧 Wilson 下界。
         两者只度量「提前命中真强势票是否稳健地高于随机基线」，与 T+20 收益完全无关。 */
      var hitZ = null, hitWilsonLower = null;
      if (st.n > 0 && universeEliteRate && universeEliteRate > 0 && eliteRate != null) {
        var se = Math.sqrt(universeEliteRate * (1 - universeEliteRate) / st.n);
        hitZ = se > 0 ? +((eliteRate - universeEliteRate) / se).toFixed(3) : null;
        hitWilsonLower = +K.wilsonLower(st.eliteHit, st.n).toFixed(4);
      }
      /* v3.5.0 对齐校验：强势命中票须对上真实新发启动台账（K线回放的E日+连板3~5）。
         对不上率计入 alignRate，裁判据此淘汰「价量代理凑数」的规则。惰性引入避免常规模式开销。 */
      var alignRate = null, alignedHits = null;
      var recentAlignRate = null, recentAlignedHits = null;
      if (eCut === 'strong35' && st.strongSamples && st.strongSamples.length) {
        try {
          var AC = require('./align_check.js');
          var ar = AC.check(st.strongSamples, null);
          alignRate = ar.alignRate; alignedHits = ar.alignedHits;
          /* v3.7.0 近段对齐率：只用最近 N 天的强势命中票对台账，历史段不再替近段背书。 */
          var rar = AC.check(st.recentStrongSamples || [], null);
          recentAlignRate = rar.alignRate; recentAlignedHits = rar.alignedHits;
        } catch (e) { alignRate = 0; alignedHits = 0; recentAlignRate = 0; recentAlignedHits = 0; }
      }
      var segNets = Object.keys(st.bySegment).map(function (k) {
        var g = st.bySegment[k]; return g.n >= 20 ? g.sum / g.n : null;
      }).filter(isNum);
      var worstSeg = segNets.length ? Math.min.apply(null, segNets) : null;
      resolve({
        n: st.n, tradable: st.tradable, eligible: st.eligible,
        skippedOneWord: st.skippedOneWord, skippedNoData: st.skippedNoData,
        coverage: coverage, benchmarkRet: bench.ret, benchmarkSource: bench.source,
        benchmarkN: bench.n, excessOverHold: excess,
        eliteRate: eliteRate, universeEliteRate: universeEliteRate, eliteLift: eliteLift,
        hitZ: hitZ, hitWilsonLower: hitWilsonLower,
        eliteHit: st.eliteHit, universeElite: st.universeElite,
        alignRate: alignRate, alignedHits: alignedHits,
        recentWindowDays: recentDays, recentCutoff: recentCutoff,
        recentN: st.recentN, recentEliteHit: st.recentEliteHit,
        recentAlignRate: recentAlignRate, recentAlignedHits: recentAlignedHits,
        eliteAvgNet: st.eliteHit ? +(st.eliteSumNet / st.eliteHit).toFixed(4) : null,
        eliteWinRate: st.eliteHit ? +(st.eliteWins / st.eliteHit).toFixed(4) : null,
        horizon: horizon, baselineWinRate: st.eligible ? +(st.universeWins / st.eligible).toFixed(4) : null,
        grossAvg: st.netN ? (st.sumNet + cost * st.netN) / st.netN : null,
        costPct: cost, netRet3: avgNet == null ? null : +avgNet.toFixed(4),
        winRate: winRate == null ? null : +winRate.toFixed(4),
        wilsonLower: wilson == null ? null : +wilson.toFixed(4),
        tStat: tStat == null ? null : +tStat.toFixed(3),
        worstSegmentNet: worstSeg == null ? null : +worstSeg.toFixed(4),
        segments: Object.keys(st.bySegment).length,
        note: '信号级口径(' + (horizon === 'month' ? 'T+20月线' : 'T+3日线') + ')：每个T日信号都算钱；一字板剔除；扣往返成本'
          + cost.toFixed(2) + '%；基准=' + bench.source + '；强势票富集仅事后验证不进预测；概率性结论非「正确」'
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
module.exports = { settleStream: settleStream, horizonOf: horizonOf, retKeyOf: retKeyOf, ablate: ablate, withOpportunityCost: withOpportunityCost,
  panelPath: panelPath, roundTripCostPct: roundTripCostPct, findBenchmarkRet: findBenchmarkRet,
  splitFilter: splitFilter, scanDateRange: scanDateRange };
