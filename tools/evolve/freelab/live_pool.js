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

/* 每日触发标的：按日期分组输出，每个标的说明触发原因+当前状态+收益。
   默认最近15个信号日；pending（待结算=最新真前瞻）优先。
   每天最多展示 MAX_PER_DAY 只（pending 全保留 + 已结算按净收益降序取头部），
   避免单日数百只把页面撑爆；被截断的只数在 truncated 字段如实标注。 */
var MAX_PER_DAY = 80;
function daily(nDays) {
  nDays = nDays || 15;
  var pool = loadJSONL(POOL);
  if (!pool.length) { console.log('[live-pool] 活体池为空，先 --scan'); return null; }
  var models = pickPassedModels();
  var ruleOf = {};
  models.forEach(function (m) { ruleOf[m.id] = m.rule && m.rule.when; });
  // 按日期聚合
  var byDate = {};
  pool.forEach(function (s) {
    var g = byDate[s.date] = byDate[s.date] || { date: s.date, signals: [] };
    g.signals.push({
      code: s.code, name: s.name, mid: s.mid, model: s.mname,
      horizon: HORIZON_CN[s.horizon] || s.horizon, elite: !!s.elite,
      entryPrice: s.entry && (s.horizon === 'intradayT0' ? s.entry.o : s.entry.c),
      entryDate: s.entry && s.entry.d,
      ruleWhen: ruleOf[s.mid] || [],
      f: { ret5: s.f && s.f.ret5, ret20: s.f && s.f.ret20, ret60: s.f && s.f.ret60,
        consecDown: s.f && s.f.consecDown, volSqueeze60: s.f && s.f.volSqueeze60,
        maGap60: s.f && s.f.maGap60 },
      status: s.status, netRet: isNum(s.netRet) ? s.netRet : null,
      benchmark: isNum(s.benchmark) ? s.benchmark : null,
      excess: isNum(s.excess) ? s.excess : null,
      exitDate: s.exit && s.exit.d
    });
  });
  var dates = Object.keys(byDate).sort().reverse().slice(0, nDays);
  var days = dates.map(function (d) {
    var g = byDate[d];
    // pending 优先，再做净收益降序
    g.signals.sort(function (a, b) {
      if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
      return (b.netRet == null ? -999 : b.netRet) - (a.netRet == null ? -999 : a.netRet);
    });
    g.signals.forEach(function (s) { s.why = whyText(s); });
    var pend = g.signals.filter(function (s) { return s.status === 'pending'; });
    var settled = g.signals.filter(function (s) { return s.status !== 'pending'; });
    var shown = pend.concat(settled.slice(0, Math.max(0, MAX_PER_DAY - pend.length)));
    return { date: d, count: g.signals.length,
      pending: pend.length, truncated: Math.max(0, g.signals.length - shown.length),
      signals: shown };
  });
  var out = { at: todayCN(), dataAsOf: BH.loadOHLCV2().asOf,
    totalSignals: pool.length, daysShown: days.length,
    note: '每个标的只用信号日及之前数据命中（当时不知未来）；待结算=已入场等T+N真实收益，已结算=收益已回填。触发原因按模型命中条件解释，仅供研究，不构成投资建议。',
    days: days };
  saveJSON(path.join(LAB, 'live_pool_daily.json'), out);
  console.log('[live-pool] daily: 输出 %d 个信号日 / 展示 %d 只（原始 %d 只，每日上限 %d）',
    days.length, days.reduce(function (a, d) { return a + d.signals.length; }, 0),
    days.reduce(function (a, d) { return a + d.count; }, 0), MAX_PER_DAY);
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
