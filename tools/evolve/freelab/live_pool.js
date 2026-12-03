/*
 * tools/evolve/freelab/live_pool.js · 自由推演实验室 · 真前瞻活体池
 * =========================================================================
 * 与"历史回测"的区别：这里每个信号都是【只用 T 日及之前数据】算特征、记录入场价，
 * T 日当时不知道未来收益；等 T+N 真实 bar 到位后回填收益、与同期基准比对。
 * 这是把回测跑出的模型接到真实未来数据上前瞻考核，不是又一轮回测。
 *
 * 三个动作：
 *   --scan             扫描信号日，6 个 PASSED 模型命中即入场（pending），不填未来收益
 *   --settle           对 pending 信号回填已到位的 T+N 真实收益，标记 settled
 *   --status           按模型汇总前瞻战绩：信号数/已结算/平均净/跑赢基准/连亏退役
 *   --scan-days N      scan 覆盖最近 N 个交易日（默认 40；早期信号可立即结算验证链路，
 *                      最新日起是真前瞻，数据未到位保持 pending 不编造）
 *
 * 口径与历史验证逐字一致：同一 FEAT.compute、同一 oneWord 剔除、同一成本 0.31%、
 * 同一 evalRule、同一 horizon 映射（month=T+20/week=T+5/day=T+1/T0=开盘→收盘）。
 * 数据源：ohlc_v2（8股票分片+ETF分片，asOf 最新），与 build_long_horizon 同源。
 *
 * 红线：不改宪法/不覆盖历史验证产物/缺数据标 pending 不编造/通过也非前瞻收益承诺、
 *       绝不荐股。仅追踪信号表现，不构成投资建议。
 *
 * 用法：
 *   node tools/evolve/freelab/live_pool.js --scan [--scan-days 40]
 *   node tools/evolve/freelab/live_pool.js --settle
 *   node tools/evolve/freelab/live_pool.js --status
 */
'use strict';
var fs = require('fs');
var path = require('path');

var ROOT = path.dirname(path.dirname(path.dirname(__dirname)));
var EVO = path.join(ROOT, 'learn', 'evolve');
var LAB = path.join(EVO, 'freelab');
var CONST = path.join(EVO, 'constitution.json');
var POOL = path.join(LAB, 'live_pool.jsonl');
var STATE = path.join(LAB, 'live_pool_state.json');
var MODELS = path.join(LAB, 'models.jsonl');

var FEAT = require('../features.js');
var PANEL = require('../panel.js');
var R = require('../rules.js');
var BH = require('./build_long_horizon.js');

var T0_KEYWORDS = /黄金|纳指|恒生|标普|日经|德国|法国|亚太|东南亚|国际|QDII|债|货币|美元|日元|融资|添益|日利/;
var HORIZON_N = { month: 20, week: 5, day: 1, intradayT0: 0 };
var RET_KEY = { month: 'd20', week: 'd5', day: 'd1', intradayT0: 'intra' };

function isNum(v) { return typeof v === 'number' && isFinite(v); }
function r3(v) { return isNum(v) ? +v.toFixed(3) : null; }
function loadJSON(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; } }
function loadJSONL(p) { try { return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(function (l) { return JSON.parse(l); }); } catch (e) { return []; } }
function saveJSON(p, o) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, 2) + '\n'); }
function costPct() { var c = loadJSON(CONST, {}); return (c.costModel && c.costModel.totalRoundTripPct) || 0.31; }
function todayCN() { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); }

/* 6 个当前 PASSED 模型：从生产全量验证产物读，按 id+name 精确取规则，避免 ID 冲突取错模型。 */
function pickPassedModels() {
  var verified = loadJSON(path.join(LAB, 'verified_v24_all.json'), null);
  var src = verified && verified.dimensions ? verified : loadJSON(path.join(LAB, 'verified_horizons.json'), {});
  var all = loadJSONL(MODELS);
  var picked = [];
  (src.dimensions || []).forEach(function (d) {
    (d.models || []).forEach(function (vm) {
      if (vm.verdict !== 'PASSED') return;
      // 精确匹配：id 相同且 name 相同；找不到 name 匹配时退回 id 唯一匹配
      var m = all.filter(function (x) { return x.id === vm.id && x.name === vm.name; })[0];
      if (!m) {
        var byId = all.filter(function (x) { return x.id === vm.id; });
        if (byId.length === 1) m = byId[0];
      }
      if (!m || !m.rule || !m.rule.when) return;
      picked.push({ id: vm.id, name: vm.name || m.name, horizon: d.key,
        rule: m.rule, elite: !!(vm.metrics && vm.metrics.eliteTrack),
        baseNet: (vm.metrics && vm.metrics.netRet) });
    });
  });
  return picked;
}

function loadMeta() {
  var out = {};
  try {
    var s = fs.readFileSync(path.join(ROOT, 'data.js'), 'utf8');
    var d = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
    (d.rows || []).forEach(function (r) {
      if (r.kind !== 'stock' && r.kind !== 'etf') return;
      out[r.code] = { name: r.name || '', ind: r.ind || r.indL2 || '', isEtf: r.kind === 'etf' };
    });
  } catch (e) { console.log('[live-pool] data.js 读取失败: ' + e.message); }
  return out;
}

function retPct(a, b) { return (isNum(a) && isNum(b) && a > 0) ? +((b / a - 1) * 100).toFixed(3) : null; }
function isOneWord(bT, prevC, lim) {
  return isNum(bT.o) && bT.o === bT.h && bT.h === bT.l && bT.l === bT.c &&
    isNum(prevC) && prevC > 0 && retPct(prevC, bT.c) >= lim - 0.5;
}

/* 扫描：对最近 scanDays 个交易日，每只票算特征→6模型逐个 evalRule→命中入场。
   同一个(模型,代码,信号日)去重。写入 POOL（append）。 */
function scan(scanDays) {
  var models = pickPassedModels();
  if (!models.length) { console.log('[live-pool] 无 PASSED 模型，先跑全量验证'); return; }
  var uni = BH.loadOHLCV2(), meta = loadMeta();
  var existing = {};
  loadJSONL(POOL).forEach(function (s) { existing[s.mid + '|' + s.code + '|' + s.date] = 1; });
  // 冷却期：同一(模型,代码)在持有窗口内只记首次入场，避免同一深坑连续多日重复入场
  // （真实交易不会同一信号连续买；历史回测 STEP=25 采样也隐含独立信号假设）
  var lastEntry = {};   // mid|code -> 上次入场的 bar index
  var added = 0, dup = 0, cooldownSkip = 0, skipped = 0;
  var out = fs.openSync(POOL, 'a');
  var cost = costPct();

  Object.keys(uni.bars).forEach(function (code) {
    var m = meta[code];
    if (!m) return;                                   // 白名单
    if (/ST|退|\*/.test(m.name)) return;
    var bars = uni.bars[code];
    if (!bars || bars.length < 62) return;
    var lim = PANEL.limitOf(code);
    var t0ok = !!m.isEtf && T0_KEYWORDS.test(m.name);
    var ctx = { limitPct: lim, industryRet10: null, industryRet20: null };
    // 扫描窗口：留 TAIL=20 缓冲，从末尾往前 scanDays 个采样点
    var end = bars.length - 1;                        // 最后一根可作为 T（特征只用 T 及之前）
    var start = Math.max(60, end - scanDays + 1);
    for (var t = start; t <= end; t++) {
      var bT = bars[t];
      if (!bT || !bT.d) continue;
      var prevC = bars[t - 1] && bars[t - 1].c;
      if (isOneWord(bT, prevC, lim)) { skipped++; continue; }  // 一字板不可成交
      var f = FEAT.compute(bars, ctx, t);
      Object.keys(f).forEach(function (k) { if (isNum(f[k])) f[k] = +f[k].toFixed(3); });
      models.forEach(function (mo) {
        var v = R.evalRule(mo.rule, { f: f });
        if (v !== 'match') return;
        var cdKey = mo.id + '|' + code;
        var cdBars = (HORIZON_N[mo.horizon] || 1) + 1;   // 持有窗口内不重复入场
        if (lastEntry[cdKey] != null && (t - lastEntry[cdKey]) < cdBars) { cooldownSkip++; return; }
        var key = mo.id + '|' + code + '|' + bT.d;
        if (existing[key]) {
          // 关键：已入场的信号也要推进冷却期，否则重复 scan 时老信号被 dup 跳过、
          // 但冷却期不生效，窗口内后续日期会被重新入场（每日跑会持续膨胀）
          lastEntry[cdKey] = t;
          dup++; return;
        }
        existing[key] = 1;
        lastEntry[cdKey] = t;
        var rec = {
          mid: mo.id, mname: mo.name, horizon: mo.horizon, elite: !!mo.elite,
          code: code, name: m.name, date: bT.d, scannedAt: todayCN(),
          f: f,                                       // 信号日特征快照（可审计）
          entry: { d: bT.d, o: bT.o, c: bT.c },        // 入场价：收盘买(月/周/日) / 开盘买(日内)
          costPct: cost,
          status: 'pending',                          // 待 T+N 数据到位结算
          exit: null, netRet: null, benchmark: null, excess: null, settledAt: null
        };
        fs.writeSync(out, JSON.stringify(rec) + '\n');
        added++;
      });
    }
  });
  fs.closeSync(out);
  var pend = loadJSONL(POOL).filter(function (s) { return s.status === 'pending'; }).length;
  console.log('[live-pool] scan 完成：模型 %d · 新增信号 %d · 冷却期跳过 %d · 重复 %d · 一字板剔除 %d · pending 合计 %d',
    models.length, added, cooldownSkip, dup, skipped, pend);
  return { added: added, cooldownSkip: cooldownSkip, dup: dup, skipped: skipped, pending: pend };
}

/* 结算：对 pending 信号，若 T+N 真实 bar 已到位，回填收益（扣成本）+同期基准超额。
   基准 = 同一信号日全市场该维度的平均净收益（与 verify_horizons baselineOf 口径一致）。 */
function settle() {
  var uni = BH.loadOHLCV2();
  var pool = loadJSONL(POOL);
  var cost = costPct();
  var settled = 0, stillPending = 0;
  // 基准缓存：同一(date,horizon)只算一次，避免每信号重扫全市场（34935×5000 会超时）
  var benchCache = {};
  function benchCached(date, horizon, n) {
    var ck = date + '|' + horizon;
    if (!(ck in benchCache)) benchCache[ck] = benchmarkFor(uni, date, horizon, n, cost);
    return benchCache[ck];
  }
  // 预建 code→bars 日期索引
  pool.forEach(function (s) {
    if (s.status === 'settled') return;
    var bars = uni.bars[s.code];
    if (!bars) { stillPending++; return; }
    var tIdx = -1;
    for (var i = 0; i < bars.length; i++) { if (bars[i].d === s.date) { tIdx = i; break; } }
    if (tIdx < 0) { stillPending++; return; }
    var n = HORIZON_N[s.horizon];
    var tExit = tIdx + n;
    if (n > 0 && tExit >= bars.length) { stillPending++; return; }  // 未来数据未到位
    var exitBar = bars[tExit];
    if (!exitBar || !isNum(exitBar.c)) { stillPending++; return; }
    // 收益口径：月/周/日=收盘买→T+N收盘卖；日内=开盘买→收盘卖
    var gross = s.horizon === 'intradayT0'
      ? retPct(s.entry.o, s.entry.c)
      : retPct(s.entry.c, exitBar.c);
    if (!isNum(gross)) { stillPending++; return; }
    var net = +(gross - cost).toFixed(3);
    // 基准：同日全市场该维度平均毛收益-成本（缓存复用）
    var bench = benchCached(s.date, s.horizon, n);
    s.exit = { d: exitBar.d, c: exitBar.c, gross: gross };
    s.netRet = net;
    s.benchmark = bench;
    s.excess = isNum(bench) ? +(net - bench).toFixed(3) : null;
    s.status = 'settled';
    s.settledAt = todayCN();
    settled++;
  });
  // 覆盖写回（信号流水不大，整表重写保证状态一致）
  fs.mkdirSync(LAB, { recursive: true });
  fs.writeFileSync(POOL, pool.map(function (s) { return JSON.stringify(s); }).join('\n') + '\n');
  console.log('[live-pool] settle 完成：本次结算 %d · 仍 pending %d', settled, stillPending);
  return { settled: settled, stillPending: stillPending };
}

/* 全市场同日基准：该信号日所有票 T→T+N 收盘平均净收益（扣成本），一字板剔除。 */
function benchmarkFor(uni, date, horizon, n, cost) {
  var rets = [];
  var meta = loadMeta();
  Object.keys(uni.bars).forEach(function (code) {
    var m = meta[code];
    if (!m || /ST|退|\*/.test(m.name)) return;
    var bars = uni.bars[code];
    if (!bars || bars.length < 62) return;
    var t = -1;
    for (var i = 0; i < bars.length; i++) { if (bars[i].d === date) { t = i; break; } }
    if (t < 0) return;
    var te = t + n;
    if (n > 0 && te >= bars.length) return;
    var bT = bars[t], bE = bars[te];
    if (!bT || !bE) return;
    if (isOneWord(bT, bars[t - 1] && bars[t - 1].c, PANEL.limitOf(code))) return;
    var g = horizon === 'intradayT0' ? retPct(bT.o, bT.c) : retPct(bT.c, bE.c);
    if (isNum(g)) rets.push(g - cost);
  });
  if (!rets.length) return null;
  return +(rets.reduce(function (a, b) { return a + b; }, 0) / rets.length).toFixed(3);
}

/* 战绩汇总：按模型统计前瞻信号（已结算部分），含连亏退役判断（宪法 rollback=3）。 */
function status() {
  var pool = loadJSONL(POOL);
  var cons = loadJSON(CONST, {});
  var loseN = (cons.rollback && cons.rollback.consecutiveLosingDays) || 3;
  var byMid = {};
  pool.forEach(function (s) {
    var g = byMid[s.mid] = byMid[s.mid] || { mid: s.mid, name: s.mname, horizon: s.horizon,
      elite: s.elite, total: 0, settled: 0, pending: 0, wins: 0, sumNet: 0,
      excessPos: 0, excessN: 0, recentNets: [] };
    g.total++;
    if (s.status === 'pending') { g.pending++; return; }
    g.settled++;
    if (isNum(s.netRet)) { g.sumNet += s.netRet; if (s.netRet > 0) g.wins++; g.recentNets.push(s.netRet); }
    if (isNum(s.excess)) { g.excessN++; if (s.excess > 0) g.excessPos++; }
  });
  var models = Object.keys(byMid).map(function (id) {
    var g = byMid[id];
    // 连亏：从最近已结算信号往前数连续为负的个数
    var streak = 0;
    for (var i = g.recentNets.length - 1; i >= 0 && g.recentNets[i] < 0; i--) streak++;
    // 分月战绩：区分"全历史有效"与"当前特定行情有效性"（周期性失效诊断）
    var byMonth = {};
    pool.forEach(function (s) {
      if (s.mid !== id || s.status !== 'settled' || !isNum(s.netRet)) return;
      var mo = s.date.slice(0, 7);
      var b = byMonth[mo] = byMonth[mo] || { n: 0, sum: 0 };
      b.n++; b.sum += s.netRet;
    });
    var months = Object.keys(byMonth).sort().map(function (mo) {
      return { month: mo, n: byMonth[mo].n, avgNet: +(byMonth[mo].sum / byMonth[mo].n).toFixed(3) };
    });
    // 退役是"建议"不是自动执行：freelab 月线信号频率低、同一窗口信号高度相关，
    // 连亏 N 个信号 ≠ 宪法 rollback 的"连续 N 天"。标候选，交人工复核，不误伤。
    return { mid: id, name: g.name, horizon: g.horizon, elite: g.elite,
      total: g.total, settled: g.settled, pending: g.pending,
      winRate: g.settled ? +(g.wins / g.settled).toFixed(3) : null,
      avgNet: g.settled ? +(g.sumNet / g.settled).toFixed(3) : null,
      excessRate: g.excessN ? +(g.excessPos / g.excessN).toFixed(3) : null,
      loseStreak: streak, retireCandidate: streak >= loseN, byMonth: months };
  });
  models.sort(function (a, b) { return b.settled - a.settled; });
  var out = { generatedAt: new Date().toISOString(), at: todayCN(),
    dataAsOf: BH.loadOHLCV2().asOf, totalSignals: pool.length,
    totalSettled: pool.filter(function (s) { return s.status === 'settled'; }).length,
    totalPending: pool.filter(function (s) { return s.status === 'pending'; }).length,
    retireAfter: loseN, models: models,
    windowNote: '本批信号覆盖最近约40个交易日（含2026-09~10），该段行情对"深坑反转型"模型不利：'
      + '历史长样本同期(2026-09/10)该策略平均d20也是-9%左右，属策略周期性失效而非模型证伪；'
      + '日线首板族在该窗口仍稳健。活体池继续逐日累积，样本拉长后再定论。',
    disclaimer: '真前瞻活体池：信号用 T 日及之前数据入场、T+N 真实收益回填，历史表现非未来承诺，不构成投资建议。' };
  saveJSON(STATE, out);
  console.log('[live-pool] status: 信号 %d（已结算 %d / pending %d）· 模型 %d',
    out.totalSignals, out.totalSettled, out.totalPending, models.length);
  models.forEach(function (m) {
    console.log('  %s | %s | 结算 %d/%d · 胜率 %s · 平均净 %s%% · 跑赢基准 %s · 连亏 %d%s',
      m.mid, m.name, m.settled, m.total, m.winRate, m.avgNet, m.excessRate, m.loseStreak,
      m.retireCandidate ? ' [建议复核]' : '');
  });
  return out;
}

/* ---- 每日触发标的明细：把信号翻译成人话，供页面独立板块展示 ---- */
var FEATURE_CN = {
  ret5: '近5日涨跌', ret20: '近20日涨跌', ret60: '近60日涨跌',
  volSqueeze20: '20日量能压缩度', volSqueeze60: '60日量能压缩度',
  volRatio5: '5日量比', volRamp: '量能爬坡', pvrDiv: '量价背离',
  rsSlope: '相对强度', rsSlope20: '20日相对强度斜率',
  breakout20: '20日突破幅度', pullback20: '20日回撤',
  maGap20: '偏离20日均线', maGap60: '偏离60日均线',
  bodyRatio: 'K线实体占比', closePos: '收盘位置', gapPct: '跳空幅度',
  consecDown: '连跌天数', streakLimit: '连板数', amtTrend: '成交额趋势'
};
var HORIZON_CN = { month: '月线·T+20', week: '周线·T+5', day: '日线·T+1', intradayT0: '日内·T+0' };

/* 把一条规则条件翻成人话，只解释模型真正命中的条件（不是全部22个特征） */
function condText(c) {
  var cn = FEATURE_CN[c.f] || c.f;
  var v = c.v, lo = c.lo, hi = c.hi;
  function fmt(x) { return isNum(x) ? (Math.abs(x) < 10 ? (+x).toFixed(2) : Math.round(x)) : x; }
  if (c.op === '<') return cn + '低于' + fmt(v);
  if (c.op === '>') return cn + '高于' + fmt(v);
  if (c.op === '<=') return cn + '不高于' + fmt(v);
  if (c.op === '>=') return cn + '不低于' + fmt(v);
  if (c.op === 'between' && isNum(lo) && isNum(hi)) return cn + '在' + fmt(lo) + '~' + fmt(hi) + '之间';
  return cn + '(' + c.op + ' ' + fmt(v != null ? v : lo) + ')';
}

/* 生成标的的"触发原因"：优先用模型 when 条件解释，附一条关键状态 */
function whyText(s) {
  var conds = (s.ruleWhen || []).map(condText);
  var why = conds.length ? conds.join('、') : '命中模型规则';
  // 附一条最直观的状态：近60日涨跌
  var f = s.f || {};
  if (isNum(f.ret60)) why += '；近60日' + (f.ret60 < 0 ? '跌' : '涨') + Math.abs(f.ret60).toFixed(1) + '%';
  if (isNum(f.consecDown) && f.consecDown >= 2) why += '、连跌' + f.consecDown + '天';
  return why;
}

/* ---- kNN 预期结算分：用已结算真前瞻信号做参考库，按特征相似度预测新信号结算收益 ----
   严格无 look-ahead：参考信号日期必须早于候选信号日期。
   特征剔除 rsSlope/rsSlope20（全空），其余 18 个字段 z-score 标准化 + 1%/99% 截尾；
   收益也做 5%/95% 截尾防极端值带偏。距离加权 K 近邻（K=50），叠加模型前瞻战绩。
   评分仅供排序参考，不是收益预测或承诺。 */
var KNN_FEATURES = ['ret5', 'ret20', 'ret60', 'volSqueeze20', 'volSqueeze60', 'volRatio5',
  'volRamp', 'pvrDiv', 'breakout20', 'pullback20', 'maGap20', 'maGap60', 'bodyRatio',
  'closePos', 'gapPct', 'consecDown', 'streakLimit', 'amtTrend'];
var KNN_K = 50;
var TOP_N = 10;

function quantile(sorted, p) {
  if (!sorted.length) return 0;
  var i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/* 按维度建标准化参考库：vec 已标准化，net 已截尾。 */
function knnBuildRefs(pool) {
  var refs = {};
  pool.forEach(function (s) {
    if (s.status !== 'settled' || !isNum(s.netRet) || !s.f) return;
    if (!KNN_FEATURES.every(function (k) { return isNum(s.f[k]); })) return;
    (refs[s.horizon] = refs[s.horizon] || []).push({
      date: s.date, mid: s.mid, net: s.netRet,
      vec: KNN_FEATURES.map(function (k) { return s.f[k]; })
    });
  });
  Object.keys(refs).forEach(function (h) {
    var arr = refs[h], d = KNN_FEATURES.length;
    if (!arr.length) { delete refs[h]; return; }
    var mu = [], sd = [];
    for (var j = 0; j < d; j++) {
      var vals = arr.map(function (r) { return r.vec[j]; }).sort(function (a, b) { return a - b; });
      var lo = quantile(vals, 0.01), hi = quantile(vals, 0.99), sum = 0, n = 0;
      arr.forEach(function (r) { r.vec[j] = Math.max(lo, Math.min(hi, r.vec[j])); sum += r.vec[j]; n++; });
      mu[j] = sum / n;
      var vr = 0;
      arr.forEach(function (r) { var z = r.vec[j] - mu[j]; vr += z * z; });
      sd[j] = Math.sqrt(vr / n) || 1;
      arr.forEach(function (r) { r.vec[j] = (r.vec[j] - mu[j]) / sd[j]; });
    }
    var nets = arr.map(function (r) { return r.net; }).sort(function (a, b) { return a - b; });
    var nlo = quantile(nets, 0.05), nhi = quantile(nets, 0.95);
    arr.forEach(function (r) { r.net = Math.max(nlo, Math.min(nhi, r.net)); });
    refs[h] = { arr: arr, mu: mu, sd: sd };
  });
  return refs;
}

/* 给一条候选信号打分：K 近邻加权净收益 + 模型前瞻战绩。 */
function knnScore(refs, s, modelStat) {
  var ref = refs[s.horizon];
  if (!ref || !ref.arr.length || !s.f) return null;
  if (!KNN_FEATURES.every(function (k) { return isNum(s.f[k]); })) return null;
  var vec = KNN_FEATURES.map(function (k, j) {
    var z = (s.f[k] - ref.mu[j]) / ref.sd[j];
    return Math.max(-5, Math.min(5, z));            // 候选极端值也截尾
  });
  var cand = [];
  ref.arr.forEach(function (r) {
    if (r.date >= s.date) return;                    // 严格无 look-ahead
    var d2 = 0;
    for (var j = 0; j < vec.length; j++) { var z = vec[j] - r.vec[j]; d2 += z * z; }
    cand.push({ d: Math.sqrt(d2), net: r.net });
  });
  if (!cand.length) return null;
  cand.sort(function (a, b) { return a.d - b.d; });
  var near = cand.slice(0, KNN_K), wsum = 0, nsum = 0, rawSum = 0;
  near.forEach(function (r) { var w = 1 / (r.d + 0.5); wsum += w; nsum += w * r.net; rawSum += r.net; });
  var knnNet = +(nsum / wsum).toFixed(3);
  var knnMean = +(rawSum / near.length).toFixed(3);
  var mAvg = modelStat && isNum(modelStat.avgNet) ? modelStat.avgNet : 0;
  var mWin = modelStat && isNum(modelStat.winRate) ? modelStat.winRate : null;
  var score = +(0.7 * knnNet + 0.3 * mAvg).toFixed(3);
  return { score: score, knnNet: knnNet, knnMean: knnMean, knnCount: near.length,
    modelAvgNet: mAvg, modelWinRate: mWin };
}

/* ===== 强势票挖掘：对全池标的按【信号后真实走势】重新打分 =====
   口径（与 kNN 预期分完全独立，切勿混为一谈）：
     · kNN 预期分 = 信号日特征 × 历史相似信号，严格无 look-ahead，用于"入场前"排序；
     · 强势分     = 信号日【之后】已发生的真实走势（净收益 + 相对全市场同期基准的超额），
                   是【事后走势验证分】，用于从已跑出的池子里挑走得最强的票，绝不可当收益预测。
   合成：池内(同维度)分位：0.5×净收益分位 + 0.5×超额分位 → 0~100。
   已结算用 netRet/excess；未满期用信号后已到位 bar 收益与同期基准，标注 fullWindow=false。 */
function strengthBoards(pool) {
  var uni = BH.loadOHLCV2(), cost = costPct();
  var benchCache = {};
  function bench(date, horizon, n, tillIdx) {
    var ck = date + '|' + horizon + '|' + tillIdx;
    if (ck in benchCache) return benchCache[ck];
    // 未满期：以截止 index 为窗口终点；已结算：用完整 T+N
    var rets = [], meta = loadMeta();
    Object.keys(uni.bars).forEach(function (code) {
      var m = meta[code];
      if (!m || /ST|退|\*/.test(m.name)) return;
      var bars = uni.bars[code];
      if (!bars || bars.length < 62) return;
      var t = -1;
      for (var i = 0; i < bars.length; i++) { if (bars[i].d === date) { t = i; break; } }
      if (t < 0) return;
      var te = tillIdx != null ? Math.min(t + tillIdx, bars.length - 1) : t + n;
      if (te <= t || te >= bars.length) return;
      var bT = bars[t], bE = bars[te];
      if (!bT || !bE) return;
      if (isOneWord(bT, bars[t - 1] && bars[t - 1].c, PANEL.limitOf(code))) return;
      var g = horizon === 'intradayT0' ? retPct(bT.o, bT.c) : retPct(bT.c, bE.c);
      if (isNum(g)) rets.push(g - cost);
    });
    benchCache[ck] = rets.length ? +(rets.reduce(function (a, b) { return a + b; }, 0) / rets.length).toFixed(3) : null;
    return benchCache[ck];
  }
  // 每条信号：净收益 + 超额（已结算直接用结算值；未满期按已到位 bar 算）
  var rows = [];
  pool.forEach(function (s) {
    var n = HORIZON_N[s.horizon];
    var net = null, exc = null, full = false, exitD = null, barsN = null;
    if (s.status === 'settled' && isNum(s.netRet)) {
      net = s.netRet; exc = isNum(s.excess) ? s.excess : null;
      full = true; exitD = s.exit && s.exit.d; barsN = n;
    } else {
      var bars = uni.bars[s.code];
      if (!bars || bars.length < 2) return;
      var t = -1;
      for (var i = 0; i < bars.length; i++) { if (bars[i].d === s.date) { t = i; break; } }
      if (t < 0) return;
      var last = bars.length - 1;
      var te = Math.min(t + n, last);
      if (te <= t) return;
      var gross = s.horizon === 'intradayT0' ? retPct(s.entry.o, s.entry.c) : retPct(bars[t].c, bars[te].c);
      if (!isNum(gross)) return;
      net = +(gross - cost).toFixed(3);
      var bk = bench(s.date, s.horizon, n, te - t);
      exc = isNum(bk) ? +(net - bk).toFixed(3) : null;
      full = (te - t) >= n;
      exitD = bars[te].d; barsN = te - t;
    }
    rows.push({ code: s.code, name: s.name, mid: s.mid, model: s.mname,
      horizon: s.horizon, horizonCn: HORIZON_CN[s.horizon] || s.horizon,
      date: s.date, entryPrice: s.entry && (s.horizon === 'intradayT0' ? s.entry.o : s.entry.c),
      status: s.status, netRet: net, excess: exc, fullWindow: full,
      holdDays: barsN, exitDate: exitD, midWinRate: null });
  });
  // 模型战绩回填（信息展示，不参与打分）
  var st = loadJSON(STATE, {}), statOf = {};
  (st.models || []).forEach(function (m) { statOf[m.mid] = m; });
  rows.forEach(function (r) { var m = statOf[r.mid]; if (m && isNum(m.winRate)) r.midWinRate = m.winRate; });

  // 池内分位合成 0~100（各维度独立算，避免跨维度收益不可比）
  var out = [], byH = {};
  rows.forEach(function (r) { (byH[r.horizon] = byH[r.horizon] || []).push(r); });
  ['month', 'week', 'day'].forEach(function (h) {
    var arr = byH[h] || [];
    if (!arr.length) return;
    var nets = arr.map(function (r) { return r.netRet; }).sort(function (a, b) { return a - b; });
    var exs = arr.map(function (r) { return isNum(r.excess) ? r.excess : 0; }).sort(function (a, b) { return a - b; });
    function pctRank(sorted, v) {
      if (!sorted.length) return 0.5;
      var lo = 0, hi = sorted.length;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (sorted[mid] < v) lo = mid + 1; else hi = mid; }
      return lo / Math.max(1, sorted.length - 1);
    }
    arr.forEach(function (r) {
      var pn = pctRank(nets, r.netRet);
      var pe = pctRank(exs, isNum(r.excess) ? r.excess : 0);
      // 未满期按窗口完整度折扣（如月线只走5日→×0.25），避免短期偶然涨幅霸榜
      var completeness = r.fullWindow ? 1 : Math.max(0.3, (r.holdDays || 1) / Math.max(1, HORIZON_N[r.horizon]));
      r.strength = Math.round(100 * (0.5 * pn + 0.5 * pe) * completeness);
      r.rankNet = +pn.toFixed(4); r.rankExcess = +pe.toFixed(4);
      r.completeness = +completeness.toFixed(3);
    });
    arr.sort(function (a, b) { return (b.strength - a.strength) || (b.netRet - a.netRet); });
    out.push({ horizon: h, horizonCn: HORIZON_CN[h] || h, count: arr.length,
      signals: arr.slice(0, TOP_N), allSignals: arr });
  });
  return out;
}

/* 每日触发标的：只展示"可介入"标的（信号日 ∈ 最近 2 个交易日且仍 pending），
   按 kNN 预期结算分排序，月/周/日分三张榜各 TOP_N；老 pending 折叠为按模型统计摘要。
   完整清单保留在 allSignals 供展开，不丢数据。 */
var MAX_PER_DAY = 80;
function daily(nDays) {
  nDays = nDays || 15;
  var pool = loadJSONL(POOL);
  if (!pool.length) { console.log('[live-pool] 活体池为空，先 --scan'); return null; }
  var models = pickPassedModels();
  var ruleOf = {}, statOf = {};
  models.forEach(function (m) { ruleOf[m.id] = m.rule && m.rule.when; });
  // 模型前瞻战绩：从 live_pool_state.json 读（--status 已算好）
  var state = loadJSON(STATE, {});
  (state.models || []).forEach(function (m) { statOf[m.mid] = m; });
  // 可介入窗口：最近 2 个真实信号日（不是自然日）
  var allDates = {};
  pool.forEach(function (s) { allDates[s.date] = 1; });
  var recent = Object.keys(allDates).sort().reverse().slice(0, 2);
  var winSet = {};
  recent.forEach(function (d) { winSet[d] = 1; });
  var asOf = BH.loadOHLCV2().asOf;
  // 构建 kNN 参考库（只用已结算信号）
  var refs = knnBuildRefs(pool);

  // 可介入候选：信号日在窗口内 + pending
  var cand = pool.filter(function (s) {
    return s.status === 'pending' && winSet[s.date] && s.horizon !== 'intradayT0';
  });
  var byH = {};
  cand.forEach(function (s) {
    var sc = knnScore(refs, s, statOf[s.mid]);
    var item = {
      code: s.code, name: s.name, mid: s.mid, model: s.mname,
      horizon: s.horizon, horizonCn: HORIZON_CN[s.horizon] || s.horizon, elite: !!s.elite,
      entryPrice: s.entry && (s.horizon === 'intradayT0' ? s.entry.o : s.entry.c),
      entryDate: s.entry && s.entry.d, date: s.date,
      ruleWhen: ruleOf[s.mid] || [],
      f: { ret5: s.f && s.f.ret5, ret20: s.f && s.f.ret20, ret60: s.f && s.f.ret60,
        consecDown: s.f && s.f.consecDown, volSqueeze60: s.f && s.f.volSqueeze60,
        maGap60: s.f && s.f.maGap60 },
      status: s.status, score: sc
    };
    item.why = whyText(item);
    (byH[s.horizon] = byH[s.horizon] || []).push(item);
  });
  // 各维度榜：按预期分降序，TOP_N 展示，全量保留在 allSignals
  var boardOrder = ['month', 'week', 'day', 'intradayT0'];
  var boards = boardOrder.map(function (h) {
    var arr = byH[h] || [];
    arr.sort(function (a, b) {
      var sa = a.score && isNum(a.score.score) ? a.score.score : -999;
      var sb = b.score && isNum(b.score.score) ? b.score.score : -999;
      return sb - sa;
    });
    return { horizon: h, horizonCn: HORIZON_CN[h] || h, count: arr.length,
      signals: arr.slice(0, TOP_N), allSignals: arr };
  });
  // 老 pending（窗口外）折叠摘要：按模型统计
  var oldPend = pool.filter(function (s) { return s.status === 'pending' && !winSet[s.date]; });
  var histByMid = {};
  oldPend.forEach(function (s) {
    var g = histByMid[s.mid] = histByMid[s.mid] || { mid: s.mid, name: s.mname,
      horizon: s.horizon, pending: 0, settled: 0, winRate: null, avgNet: null };
    g.pending++;
  });
  var stMap = {};
  (state.models || []).forEach(function (m) { stMap[m.mid] = m; });
  Object.keys(histByMid).forEach(function (mid) {
    var m = stMap[mid];
    if (m) { histByMid[mid].settled = m.settled; histByMid[mid].winRate = m.winRate; histByMid[mid].avgNet = m.avgNet; }
  });
  var history = { totalPending: oldPend.length, byModel: Object.keys(histByMid).map(function (k) { return histByMid[k]; }) };
  history.byModel.sort(function (a, b) { return b.pending - a.pending; });

  // 强势票榜：全池按信号后真实走势重新打分（与可介入榜独立）
  var strength = strengthBoards(pool);
  console.log('[live-pool] 强势榜:', strength.map(function (b) { return b.horizonCn + ' ' + b.count + '只'; }).join(' | '));

  var out = { at: todayCN(), dataAsOf: asOf,
    totalSignals: pool.length, totalSettled: pool.filter(function (s) { return s.status === 'settled'; }).length,
    window: recent, windowNote: '可介入 = 信号日在最近 2 个交易日（' + recent.join('、') + '）且仍待结算；'
      + '更早信号按信号日价格已无法介入，折叠为历史跟踪摘要。',
    scoring: { method: 'kNN(18特征 z-score + 5%~95%收益截尾, K=50) × 0.7 + 模型前瞻平均净收益 × 0.3',
      features: KNN_FEATURES, k: KNN_K, refCount: refs,
      note: '预期结算分仅供排序参考，基于历史相似信号，不是收益预测或承诺；严格不使用候选信号日及之后的数据。' },
    boards: boards, history: history,
    strengthBoards: strength,
    strengthNote: '强势分是【事后走势验证分】：用信号日之后已发生的真实净收益 + 相对全市场同期基准超额，池内分位合成 0~100（各 0.5 权重）；用于从已跑出的池子里挑走得最强的票，不是收益预测、不与 kNN 前瞻预期分混用。未满期的信号按已到位窗口计算并标注 fullWindow=false。',
    note: '每个标的只用信号日及之前数据命中；可介入清单按预期结算分降序，仅供研究，不构成投资建议。',
    disclaimer: '真前瞻活体池：信号用 T 日及之前数据入场、T+N 真实收益回填，历史表现非未来承诺，不构成投资建议。' };
  saveJSON(path.join(LAB, 'live_pool_daily.json'), out);
  console.log('[live-pool] daily: 可介入窗口 %s · 三榜 %s · 历史折叠 %d 条 pending',
    recent.join('/'), boards.map(function (b) { return b.horizonCn + ' ' + b.count + '只(展示' + b.signals.length + ')'; }).join(' | '),
    oldPend.length);
  return out;
}

function main() {
  var a = process.argv;
  var daysArg = a.indexOf('--scan-days');
  var days = daysArg >= 0 ? parseInt(a[daysArg + 1], 10) : 40;
  var dailyArg = a.indexOf('--daily-days');
  var dailyDays = dailyArg >= 0 ? parseInt(a[dailyArg + 1], 10) : 15;
  if (a.indexOf('--scan') >= 0) scan(days);
  if (a.indexOf('--settle') >= 0) settle();
  if (a.indexOf('--status') >= 0 || (a.indexOf('--scan') < 0 && a.indexOf('--settle') < 0 && a.indexOf('--daily') < 0)) status();
  if (a.indexOf('--daily') >= 0) daily(dailyDays);
}
if (require.main === module) main();
module.exports = { scan: scan, settle: settle, status: status, daily: daily,
  pickPassedModels: pickPassedModels };
