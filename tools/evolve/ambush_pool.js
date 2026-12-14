/*
 * tools/evolve/ambush_pool.js · 埋伏活体池（真前瞻跟踪）
 * ============================================================
 * 把宪法 v3.0.0 的 9 条「提前埋伏启动新发最强势票」规则落地成可跟踪候选池：
 * 每天用最新已完成交易日收盘特征扫描 → 下一个交易日开盘价真实入场 → T+3/T+20 收益回填。
 *
 * 口径红线（与宪法一致，绝不未来函数）：
 *   1. 信号特征只用信号日 S 收盘及之前数据（FEAT.compute，与面板同口径）。
 *   2. 入场价 = 信号日 S 收盘价（提前埋伏，与宪法 v3 回测同口径），不使用 T+1 开盘追高。
 *   3. 结算：E 开盘买 → 持 3 / 20 交易日收盘卖，扣往返成本 0.31%。
 *   4. 是否启动 / 是否强势票 = 事后验证字段，只观察规则是否真富集强势票，绝不进 when。
 *   5. 最新交易日以分片 asOf 众数为准，不用裸 date.today()（时区坑）。
 *
 * 「今日可埋伏」= 信号日 S = 最新交易日的候选，入场价 = S 日收盘价，可立即按此价观察。
 * 「历史跟踪」= 更早信号，已有真实入场价和 T+N 收益，用于修正模型。
 *
 * 输出：learn/evolve/ambush_ledger.json（累积账本） + ambush_pool.js（window.AB_AMBUSH_POOL）
 * 用法：node tools/evolve/ambush_pool.js [--asof YYYY-MM-DD] [--dry] [--lookback N]
 */
'use strict';
var fs = require('fs'), path = require('path'), zlib = require('zlib');
var ROOT = path.dirname(path.dirname(__dirname));
var FEAT = require(path.join(ROOT, 'tools/evolve/features.js'));
var RULES = require(path.join(ROOT, 'tools/evolve/rules.js'));
var PANEL = require(path.join(ROOT, 'tools/evolve/panel.js'));

var LEDGER = path.join(ROOT, 'learn/evolve/ambush_ledger.jsonl');  // 流式行账本，避免206MB JSON整体重写
var OUT = path.join(ROOT, 'ambush_pool.js');
var COST = 0.31;
var ARGS = process.argv.slice(2);
var DRY = ARGS.indexOf('--dry') >= 0;
var LI = ARGS.indexOf('--lookback');
var LOOKBACK = LI >= 0 ? (parseInt(ARGS[LI + 1], 10) || 400) : 400;  // 默认全历史（与回测口径一致）；账本只留近60日明细
var AI = ARGS.indexOf('--asof');
var ASOF_OVERRIDE = AI >= 0 ? ARGS[AI + 1] : null;
var RESET = ARGS.indexOf('--reset-ledger') >= 0;  // v3.3 改口径：旧账本备份后按新门槛重扫

function num(v) { return typeof v === 'number' && isFinite(v); }
function med(a) { if (!a.length) return null; a.sort(function (x, y) { return x - y; }); return a[Math.floor(a.length / 2)]; }
function bjToday() {
  var d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}

function loadMeta() {
  var out = {};
  try {
    var s = fs.readFileSync(path.join(ROOT, 'data.js'), 'utf8');
    var d = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
    (d.rows || []).forEach(function (r) {
      if (r.kind !== 'stock' && r.kind !== 'etf') return;
      // closes 是未复权真实价序列（末值=baseDate 收盘，与腾讯昨收实测一致）。
      // 展示层的「信号日收盘/信号后累计」必须用真实价；sigClose(后复权)只用于回测结算。
      out[r.code] = { name: r.name, ind: r.ind || r.indL2 || '', kind: r.kind, isEtf: r.kind === 'etf',
        nmc: num(r.nmc) ? r.nmc : null, closes: Array.isArray(r.closes) ? r.closes : null };
    });
  } catch (e) { console.error('[ambush] data.js 读取失败：' + e.message); }
  try {
    var im = JSON.parse(fs.readFileSync(path.join(ROOT, '_ind_map.json'), 'utf8'));
    Object.keys(im).forEach(function (c) { if (out[c] && !out[c].ind) out[c].ind = im[c].ind || im[c].l2 || ''; });
  } catch (e) { /* 行业补充失败不影响主流程 */ }
  return out;
}

/* 数据源：kline/ 为回测同源后复权序列（450根、到12-01），ohlc_v2_ 提供最新交易日增量。
   两者在重叠期价格一致（实测 ratio=1.0），所以直接把 kline 末尾之后的 bar 拼上去。
   绝不能只用 ohlc_v2_：它 11-18 后跳到 12-02 有缺口、且只有122根，会让 ret60/maGap60 严重失真。 */
function loadBars() {
  var bars = {};
  // 1) kline 主体（回测同口径）
  var idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'kline/index.json'), 'utf8'));
  var byShard = {};
  Object.keys(idx.map || {}).forEach(function (c) { (byShard[idx.map[c]] = byShard[idx.map[c]] || []).push(c); });
  Object.keys(byShard).forEach(function (sh) {
    var f = path.join(ROOT, 'kline/s' + sh + '.json');
    if (!fs.existsSync(f)) return;
    var j = JSON.parse(fs.readFileSync(f, 'utf8'));
    byShard[sh].forEach(function (c) {
      if (j.codes && j.codes[c]) bars[c] = PANEL.decodeKline(j.codes[c]);
    });
  });
  // 2) ohlc_v2_ 追加 kline 末尾之后的新 bar
  ['p0','p1','p2','p3','p4','p5','p6','p7','etf'].forEach(function (p) {
    var f = path.join(ROOT, 'ohlc_v2_' + p + '.json.gz');
    if (!fs.existsSync(f)) return;
    var d = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
    Object.keys(d.codes).forEach(function (c) {
      var rec = d.codes[c];
      if (!rec || !rec.bars || !bars[c]) return;
      var last = bars[c][bars[c].length - 1].d;
      rec.bars.forEach(function (b) {
        if (b[0] > last) bars[c].push({ d: b[0], o: b[1], c: b[2], h: b[3], l: b[4], v: b[5] });
      });
    });
  });
  return bars;
}

// 行业RS：按日期分组、同行业 ret10 / ret20 中位数（与 panel.js 同口径，逐日截面）
// 2026-12-05 修复：rsSlope 需要 industryRet10，旧版只算 r20 导致 rsSlope 恒 null、用它的 active 规则全 skip。
function buildIndRS(codes, meta, bars, dates) {
  var want = {}; dates.forEach(function (d) { want[d] = 1; });
  var bucket10 = {}, bucket20 = {};
  codes.forEach(function (c) {
    var m = meta[c];
    if (!m.ind || m.isEtf) return;
    var b = bars[c], closes = b.map(function (x) { return x.c; });
    for (var i = 61; i < b.length; i++) {
      if (!want[b[i].d]) continue;
      var r10 = FEAT.ret(closes, i, 10), r20 = FEAT.ret(closes, i, 20);
      if (r10 == null || r20 == null) continue;
      var k = b[i].d + '|' + m.ind;
      (bucket10[k] = bucket10[k] || []).push(r10);
      (bucket20[k] = bucket20[k] || []).push(r20);
    }
  });
  var out = {};
  Object.keys(bucket20).forEach(function (k) { out[k] = { r10: med(bucket10[k]), r20: med(bucket20[k]) }; });
  return out;
}

function labelHit(bars, code, sIdx, limitPct) {
  var b = bars[code];
  if (!b) return null;
  for (var k = sIdx + 1; k <= Math.min(sIdx + 3, b.length - 1); k++) {
    var prev = b[k - 1].c, cur = b[k].c;
    if (num(prev) && num(cur) && prev > 0 && (cur / prev - 1) * 100 >= limitPct - 0.5) {
      return { hit: true, hitDate: b[k].d, dayOffset: k - sIdx };
    }
  }
  return { hit: false };
}

function run() {
  var bars = loadBars(), meta = loadMeta();
  var codes = Object.keys(bars).filter(function (c) { return meta[c] && meta[c].kind === 'stock'; });
  if (!codes.length) throw new Error('无可用标的');

  var cnt = {};
  codes.forEach(function (c) { var d = bars[c][bars[c].length - 1].d; cnt[d] = (cnt[d] || 0) + 1; });
  var T = ASOF_OVERRIDE || Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0];
  console.log('[ambush] 最新交易日 T=' + T + ' · 标的 ' + codes.length);

  var pop = JSON.parse(fs.readFileSync(path.join(ROOT, 'learn/evolve/population.json'), 'utf8'));
  var cons = JSON.parse(fs.readFileSync(path.join(ROOT, 'learn/evolve/constitution.json'), 'utf8'));
  var cap = ((cons.target || {}).hardGate || {}).maxCoveragePct;
  var pf = (cons.target || {}).portfolio || {};
  var minClusters = pf.enabled ? (pf.minDistinctClusters || 3) : 1;
  /* v3.3：只扫覆盖≤上限的低覆盖 active 规则；语义簇=when 的(f,op)签名，同草图不同阈值算同簇。 */
  var rules = pop.rules.filter(function (r) {
    if (r.status !== 'active') return false;
    var cov = (r.lastMetrics || {}).coverage;
    return cap == null || (num(cov) && cov <= cap);
  });
  if (!rules.length) throw new Error('无低覆盖 active 规则（宪法 v3.3 过六关且 coverage≤' + cap + '%）');
  function clusterOf(r) { return (r.when || []).map(function (c) { return (c.f || '') + ':' + (c.op || ''); }).sort().join('|'); }
  /* v3.4 簇内去重：9条active里7条是同一草图的近亲变体(覆盖7.4~8%)，
     若全部参与命中，数量共振会把今日撑到81只。每簇只留 eliteLift 最高的一条代表，
     既保留结构独立的 N 个方向，又不让近亲放大覆盖。 */
  var bestByCluster = {};
  rules.forEach(function (r) {
    var k = clusterOf(r), cur = bestByCluster[k];
    if (!cur || ((r.lastMetrics || {}).eliteLift || 0) > ((cur.lastMetrics || {}).eliteLift || 0)) bestByCluster[k] = r;
  });
  var dedup = Object.keys(bestByCluster).map(function (k) { return bestByCluster[k]; });
  if (dedup.length < minClusters) throw new Error('独立语义簇只有 ' + dedup.length + ' 个，不足共振门槛 ' + minClusters);
  console.log('[ambush] v3.4 active ' + rules.length + ' 条 → 每簇取最强代表 ' + dedup.length + ' 条（上限' + cap + '%）· 共振≥' + minClusters + '簇');
  rules = dedup;
  var clusters = rules.map(clusterOf);

  // 收集最近 LOOKBACK+1 个交易日（含 T）
  var allDates = {};
  codes.forEach(function (c) { bars[c].forEach(function (b) { if (b.d <= T) allDates[b.d] = 1; }); });
  var dateList = Object.keys(allDates).sort();
  var scanDates = dateList.slice(-(LOOKBACK + 1));
  var indRS = buildIndRS(codes, meta, bars, scanDates);
  console.log('[ambush] 回扫信号日 ' + scanDates.length + ' 个（' + scanDates[0] + ' ~ ' + T + '）');

  function idxOf(c, date) {
    var b = bars[c];
    for (var i = b.length - 1; i >= 0; i--) if (b[i].d === date) return i;
    return -1;
  }
  function dateOf(c, i) { return bars[c] && bars[c][i] ? bars[c][i].d : ''; }
  /* 未复权真实信号日收盘（展示专用，不进回测结算）。
     bars 是后复权序列；data.js 的 closes 是未复权真实价、末值对应 baseDate(与 T 同日)。
     两条序列交易日对齐，用「距末根的偏移」取值可精确拿到信号日真实收盘。
     超出 closes 窗口时用最新交易日复权因子折算（同月无除权时准确），绝不拿后复权价冒充。 */
  function realCloseOf(c, i, b) {
    var arr = (meta[c] || {}).closes;
    if (!arr || !arr.length || !(b && b.length)) return null;
    var k = b.length - 1 - i;
    if (k >= 0 && k < arr.length) return +Number(arr[arr.length - 1 - k]).toFixed(4);
    var last = b[b.length - 1];
    if (last && last.c > 0) return +(b[i].c * arr[arr.length - 1] / last.c).toFixed(4);
    return null;
  }

  // 扫描所有信号日
  var allSigs = [];
  codes.forEach(function (c) {
    var m = meta[c], b = bars[c];
    if (/ST|退|\*/.test(String(m.name || ''))) return;
    var closes = b.map(function (x) { return x.c; });
    scanDates.forEach(function (S) {
      var i = idxOf(c, S);
      if (i < 61 || i >= b.length) return;
      var rs = m.ind ? indRS[S + '|' + m.ind] : null;
      // rsSlope 需要 industryRet10、rsSlope20 需要 industryRet20（与 panel.js compute 同口径）
      var ctx = { limitPct: 9.8,
        industryRet10: (rs && num(rs.r10)) ? rs.r10 : null,
        industryRet20: (rs && num(rs.r20)) ? rs.r20 : null };
      var f = FEAT.compute(b, ctx, i);
      var row = { code: c, f: f };
      var matched = [], cs = {};
      rules.forEach(function (r, ri) {
        if (RULES.evalRule(r, row) === 'match') { matched.push(r); cs[clusters[ri]] = 1; }
      });
      if (!matched.length) return;
      var clusterCount = Object.keys(cs).length;
      if (clusterCount < minClusters) return;  // 近亲变体数量共振不算，必须语义结构不同
      var best = matched.slice().sort(function (a, b2) { return (b2.lastMetrics.eliteLift || 0) - (a.lastMetrics.eliteLift || 0); })[0];
      var fam = {};
      matched.forEach(function (r) { var key = (r.id.match(/^(v3sk_[a-z0-9]+)/) || [null, r.id])[1]; fam[key] = 1; });
      var sig = {
        sigId: S + '_' + c,
        date: S, entryDate: S, code: c, name: m.name, ind: m.ind || '—', nmc: m.nmc || null,
        rule: best.id, ruleDesc: (best.desc || '').slice(0, 90),
        lift: best.lastMetrics.eliteLift || null,
        backtestNet: best.lastMetrics.netRet3 || null,
        matchCount: matched.length, familyCount: Object.keys(fam).length, clusterCount: clusterCount,
        allRules: matched.map(function (r) { return r.id; }),
        sigClose: +b[i].c.toFixed(4),
        sigCloseReal: realCloseOf(c, i, b),   // 展示用未复权真实收盘；sigClose 仍为后复权仅供回测结算
        f: { rsSlope20: num(f.rsSlope20) ? +f.rsSlope20.toFixed(3) : null,
             maGap60: num(f.maGap60) ? +f.maGap60.toFixed(3) : null,
             pullback20: num(f.pullback20) ? +f.pullback20.toFixed(3) : null,
             amtTrend: num(f.amtTrend) ? +f.amtTrend.toFixed(3) : null,
             closePos: num(f.closePos) ? +f.closePos.toFixed(4) : null,
             ret20: num(f.ret20) ? +f.ret20.toFixed(3) : null,
             volRamp: num(f.volRamp) ? +f.volRamp.toFixed(4) : null }
      };
      allSigs.push(sig);
    });
  });
  /* 2026-12-09 用户要「进入时间」列：若最新交易日无 3 簇共振（12-05~12-08 实测为 0），
     展示池自动回退到最近一个真有信号的交易日，并显式写 entryDate / signalDate / signalStale，
     绝不把旧信号冒充今日信号；账本/历史统计仍按全量真实日期。 */
  var sigDateSet = {};
  allSigs.forEach(function (s) { sigDateSet[s.date] = 1; });
  var sigDates = Object.keys(sigDateSet).filter(function (d) { return d <= T; }).sort();
  var signalDate = sigDates.length ? sigDates[sigDates.length - 1] : T;
  var signalStale = signalDate !== T;
  var todaySigs = allSigs.filter(function (s) { return s.date === signalDate; });
  console.log('[ambush] 共振后回扫 ' + allSigs.length + ' 条 · 最新交易日 T=' + T + ' 共振 ' + allSigs.filter(function (s) { return s.date === T; }).length
    + ' 只 · 展示信号日 ' + signalDate + ' 共振 ' + todaySigs.length + ' 只' + (signalStale ? '（非今日，已显式标注）' : ''));

  /* 市值分层实盘筛选层（2026-12-09 用户要求放开下限，不改宪法六关/不进规则when/不改历史账本）：
     原口径 80~300 亿：依据旧标签 y.limit2（连板≥2）的离线 10.2万样本（lift 3.07）。
     2026-12-09 用户看 §⑤ 市值复核表（当前目标 y.strong35，连板3~5）后指出：
     强势票 74% 在 80 亿以下、20~50 亿 lift1.46 / 50~80 亿 lift1.32 均为富集，
     原筛选砍掉的正是强势票最密集区间。故按用户要求把下限放开到 0（保留 >300 亿负富集上限）。
     ⚠ 诚实留痕：这只是展示/实盘选股口径调整，不是规则变强——埋伏账本显示 20~80 亿档启动命中率
     20.52% 反而低于 80~300 亿档 22.41%，今日池从 1 只扩到多只不等于命中率提升，绝不据此改宪法门槛。
     只对今日可埋伏列表过滤，历史账本保持全量以便继续跟踪选中票真实表现。
     局限：nmc 用 2026-11-30 data.js 快照，非信号日历史市值（前视近似），仅作实盘选股约束，不进回测结算。 */
  var SIZE_MIN = 0, SIZE_MAX = 300;
  var todayAll = todaySigs.slice();
  todaySigs = todaySigs.filter(function (s) { return num(s.nmc) && s.nmc >= SIZE_MIN && s.nmc < SIZE_MAX; });
  console.log('[ambush] 市值筛选 ' + SIZE_MIN + '~' + SIZE_MAX + '亿：今日 ' + todayAll.length + ' → ' + todaySigs.length + ' 只');

  // 载入账本，合并（同 sigId 保留最早的原始记录）
  var ledger = { version: '1.0', createdAt: bjToday(), updatedAt: bjToday(),
    source: '宪法v3.4.1·连板前置·低覆盖' + cap + '%·≥' + minClusters + '语义簇共振', costPct: COST, lookback: LOOKBACK, signals: [] };
  var known = {};
  if (fs.existsSync(LEDGER) && !RESET) {
    fs.readFileSync(LEDGER, 'utf8').split('\n').forEach(function (line) {
      if (!line.trim()) return;
      try { var o = JSON.parse(line); known[o.sigId] = o; } catch (e) { /* 跳过损坏行 */ }
    });
  }
  var added = 0;
  allSigs.forEach(function (s) {
    if (!known[s.sigId]) { known[s.sigId] = s; ledger.signals.push(s); added++; }
    else {
      // 已存在的信号：保留原始特征，只用最新结算数据覆盖
      var old = known[s.sigId];
      ledger.signals.push(old);
    }
  });
  console.log('[ambush] 账本新增 ' + added + ' · 累计 ' + ledger.signals.length);

  // 回填所有信号：入场 = 信号日下一交易日开盘
  var settled = 0, pending = 0, unfilled = 0, eliteSeen = 0;
  /* 市值子集成绩：与今日筛选层同口径(0~300亿，即剔除>300亿负富集蓝筹)，让展示的票有可核对的历史表现，
     避免拿全量负收益冒充筛选后结果。仅统计，不改账本、不改规则。 */
  var sizeAgg = { n: 0, sum3: 0, n3: 0, sum20: 0, n20: 0, win3: 0, win20: 0, hit: 0, elite: 0 };
  var sizeIn = function (s) { return num(s.nmc) && s.nmc >= SIZE_MIN && s.nmc < SIZE_MAX; };
  ledger.signals.forEach(function (s) {
    var b = bars[s.code];
    if (!b) return;
    var si = idxOf(s.code, s.date);
    if (si < 0) return;
    /* 宪法口径：信号日 T 收盘价入场（提前埋伏），与回测 net +1.27~1.54% 同口径。
       不用 T+1 开盘——会系统性吃掉强势票隔夜高开，那是「追高」不是「埋伏」。 */
    var entry = b[si].c;
    if (!num(entry) || entry <= 0) { s.status = 'unfilled'; s.entryPrice = null; unfilled++; return; }
    s.entryDate = s.date;
    s.entryPrice = +entry.toFixed(4);
    function retAt(n) {
      var j = si + n;  // 信号日 T 买，持 n 交易日收盘卖
      if (j >= b.length || !num(b[j].c)) return null;
      return +((b[j].c / entry - 1) * 100 - COST).toFixed(3);
    }
    s.ret3 = retAt(3);
    s.ret20 = retAt(20);
    /* 启动标签复用 panel.labelOf，与回测面板完全同口径（放量突破/涨停、排除一字板）。
       这是事后验证字段，仅用于观察规则是否真富集启动，绝不进 when。 */
    var lab = PANEL.labelOf(b, si, 9.8);
    s.hit = lab ? !!lab.hit : null;
    s.hitDate = lab && lab.hit && lab.day ? b[si + lab.day].d : null;
    /* v3.4.1 连板事后验证：宪法目标改为「进真新发E后连续涨停≥2天」。
       活体池没有 stateDays 与全市场涨停分位，做可复现近似：信号日起10日内出现
       连续≥2天涨停(主板9.8%/创业科创19.8%/北交29.5%)，且单日跌幅≤3%。
       这只做事后验证、绝不进规则。 */
    if (si + 10 < b.length) {
      var streak = 0, best = 0, maxDn = 0;
      for (var j = si + 1; j <= si + 10; j++) {
        if (!num(b[j].c) || !num(b[j - 1].c) || b[j - 1].c <= 0) break;
        var ch = (b[j].c / b[j - 1].c - 1) * 100;
        maxDn = Math.min(maxDn, ch);
        var lim = /^(30|68|8|4)/.test(s.code) ? 19.8 : (/^9/.test(s.code) ? 29.5 : 9.8);
        if (ch >= lim) { streak++; if (streak > best) best = streak; }
        else streak = 0;
        if (ch < -3) break;
      }
      s.eliteAfter = (best >= 2 && maxDn >= -3);
    } else s.eliteAfter = null;
    if (s.eliteAfter === true) eliteSeen++;
    /* T+3 与 T+20 分开结算：回扫窗口内 T+20 多数还没走满，
       若要求两者都有才算 settled，会导致历史跟踪长期显示 0，无法修正模型。 */
    s.settled3 = num(s.ret3);
    s.settled20 = num(s.ret20);
    s.status = s.settled3 ? 'settled' : 'pending';   // 主状态按 T+3（最快可验证窗口）
    if (s.settled3) settled++; else pending++;
    if (sizeIn(s) && s.settled3) {
      sizeAgg.n++;
      if (num(s.ret3)) { sizeAgg.sum3 += s.ret3; sizeAgg.n3++; if (s.ret3 > 0) sizeAgg.win3++; }
      if (num(s.ret20)) { sizeAgg.sum20 += s.ret20; sizeAgg.n20++; if (s.ret20 > 0) sizeAgg.win20++; }
      if (s.hit) sizeAgg.hit++;
      if (s.eliteAfter) sizeAgg.elite++;
    }
  });
  ledger.updatedAt = bjToday();
  ledger.stats = { total: ledger.signals.length, settled: settled, pending: pending,
    unfilled: unfilled, eliteAfter: eliteSeen };
  console.log('[ambush] 回填 settled=' + settled + ' pending=' + pending + ' unfilled=' + unfilled + ' 事后强势票=' + eliteSeen);

  // 报告
  var rankedToday = todaySigs.slice().sort(function (a, b) {
    return (b.familyCount - a.familyCount) || ((b.lift || 0) - (a.lift || 0)) || ((b.backtestNet || 0) - (a.backtestNet || 0));
  });
  // 历史跟踪：按信号日聚合（每个信号日一条摘要）+ 已结算明细 top
  var byDate = {};
  ledger.signals.forEach(function (s) {
    var d = byDate[s.date] = byDate[s.date] || { date: s.date, n: 0, settled: 0, sum3: 0, n3: 0, sum20: 0, n20: 0, hits: 0, elite: 0 };
    d.n++;
    if (s.status === 'settled') {
      d.settled++;
      if (num(s.ret3)) { d.sum3 += s.ret3; d.n3++; }
      if (num(s.ret20)) { d.sum20 += s.ret20; d.n20++; }
      if (s.hit) d.hits++;
      if (s.eliteAfter) d.elite++;
    }
  });
  var history = Object.keys(byDate).sort().reverse().slice(0, 40).map(function (d) {
    var x = byDate[d];
    return { date: d, signals: x.n, settled: x.settled,
      avgRet3: x.n3 ? +(x.sum3 / x.n3).toFixed(3) : null,
      avgRet20: x.n20 ? +(x.sum20 / x.n20).toFixed(3) : null,
      hitRate: x.settled ? +(x.hits / x.settled).toFixed(3) : null,
      eliteRate: x.settled ? +(x.elite / x.settled).toFixed(3) : null };
  });
  var settledArr = ledger.signals.filter(function (s) { return s.status === 'settled'; });
  function avg(a) { return a.length ? +(a.reduce(function (s, x) { return s + x; }, 0) / a.length).toFixed(3) : null; }
  var report = {
    at: bjToday(), T: T, signalDate: signalDate, signalStale: signalStale,
    version: 'v3.4.1·连板前置埋伏池', lookback: LOOKBACK,
    disclaimer: '真前瞻活体池(v3.4)：单条规则覆盖≤' + cap + '%且标的要求≥' + minClusters + '个不同语义簇共振（同草图不同阈值算同簇），信号只用信号日及之前数据，信号日收盘价埋伏入场，T+3/T+20 真实收益回填。事后连板验证≈10日内连续涨停≥2天且单日跌幅≤3%（近似v3.4口径，未含真新发E判定），不进规则、不构成投资建议。',
    entryRule: '信号日 S 收盘扫描 → 只保留≥' + minClusters + '簇共振 → S 日收盘价埋伏买入（与宪法 v3 回测同口径，非 T+1 追高）→ 持 3/20 交易日收盘卖，扣往返 ' + COST + '%',
    resonance: { minClusters: minClusters, maxCoveragePct: cap, eligibleRules: rules.length,
      clusterDef: 'when 条件的(特征名,运算符)集合签名，忽略阈值；同草图不同阈值算同簇' },
    /* 市值实盘筛选层：2026-12-09 用户要求放开下限（0~300亿），仅剔 >300 亿负富集蓝筹。不改宪法/规则/历史回测。 */
    sizeFilter: { enabled: true, minNmcYi: SIZE_MIN, maxNmcYi: SIZE_MAX,
      todayBefore: todayAll.length, todayAfter: todaySigs.length,
      /* 被剔除票保留完整特征/命中规则，供次日归因验证。放开下限后只剩 >300 亿与市值缺失票。 */
      excluded: todayAll.filter(function (s) { return !(num(s.nmc) && s.nmc >= SIZE_MIN && s.nmc < SIZE_MAX); })
        .map(function (s) { return { date: s.date, code: s.code, name: s.name, ind: s.ind, nmc: s.nmc,
          clusterCount: s.clusterCount, matchCount: s.matchCount, rule: s.rule,
          allRules: s.allRules, sigClose: s.sigClose, sigCloseReal: s.sigCloseReal, f: s.f,
          reason: !num(s.nmc) ? '市值缺失' : (s.nmc < SIZE_MIN ? '低于下限' : '超过300亿(大盘负富集)') }; }),
      basis: '2026-12-09 用户看§⑤复核表后要求放开下限：当前目标 y.strong35 下强势票74%在80亿以下、20~50亿lift1.46/50~80亿lift1.32为富集，原下限砍掉的正是强势票密集区；仅保留>300亿负富集上限',
      limitation: 'nmc为2026-11-30快照非信号日历史市值（前视近似），仅作今日实盘选股约束，不进回测结算；历史账本保留全量未筛。20~80亿档历史启动命中率20.52%反低于80~300亿档22.41%，扩池≠命中率提升',
      note: '这是展示/选股口径调整（放开下限纳入小盘），不是规则变强；今日池由1只扩为多只不代表信号质量提升，规则六关与宪法封印均未改动' },
    costPct: COST, stats: ledger.stats,
    settledStats: {
      n: settledArr.length,
      avgRet3: avg(settledArr.map(function (s) { return s.ret3; }).filter(num)),
      avgRet20: avg(settledArr.map(function (s) { return s.ret20; }).filter(num)),
      win3: settledArr.length ? +(settledArr.filter(function (s) { return s.ret3 > 0; }).length / settledArr.length).toFixed(3) : null,
      win20: settledArr.length ? +(settledArr.filter(function (s) { return s.ret20 > 0; }).length / settledArr.length).toFixed(3) : null,
      hitRate: settledArr.length ? +(settledArr.filter(function (s) { return s.hit; }).length / settledArr.length).toFixed(3) : null,
      eliteRate: settledArr.length ? +(settledArr.filter(function (s) { return s.eliteAfter; }).length / settledArr.length).toFixed(3) : null
    },
    /* 与今日筛选层同口径(0~300亿，剔除>300亿蓝筹)的历史成绩，供核对；注意nmc为快照近似。 */
    sizeSettledStats: {
      n: sizeAgg.n,
      avgRet3: sizeAgg.n3 ? +(sizeAgg.sum3 / sizeAgg.n3).toFixed(3) : null,
      avgRet20: sizeAgg.n20 ? +(sizeAgg.sum20 / sizeAgg.n20).toFixed(3) : null,
      win3: sizeAgg.n ? +(sizeAgg.win3 / sizeAgg.n).toFixed(3) : null,
      win20: sizeAgg.n20 ? +(sizeAgg.win20 / sizeAgg.n20).toFixed(3) : null,
      hitRate: sizeAgg.n ? +(sizeAgg.hit / sizeAgg.n).toFixed(3) : null,
      eliteRate: sizeAgg.n ? +(sizeAgg.elite / sizeAgg.n).toFixed(3) : null
    },
    /* 按月聚合：全历史 vs 近60日，揭示策略周期性失效（近段亏钱不代表规则被证伪） */
    byMonth: (function () {
      var m = {};
      settledArr.forEach(function (s) {
        var k = s.date.slice(0, 7);
        var o = m[k] = m[k] || { month: k, n: 0, sum3: 0, sum20: 0, n20: 0, hit: 0, elite: 0 };
        o.n++;
        if (num(s.ret3)) o.sum3 += s.ret3;
        if (num(s.ret20)) { o.sum20 += s.ret20; o.n20++; }
        if (s.hit) o.hit++;
        if (s.eliteAfter) o.elite++;
      });
      return Object.keys(m).sort().reverse().slice(0, 18).map(function (k) {
        var o = m[k];
        return { month: o.month, n: o.n, avgRet3: +(o.sum3 / o.n).toFixed(3),
          avgRet20: o.n20 ? +(o.sum20 / o.n20).toFixed(3) : null,
          hitRate: +(o.hit / o.n).toFixed(3), eliteRate: +(o.elite / o.n).toFixed(3) };
      });
    })(),
    today: rankedToday,
    history: history,
    recentSettled: settledArr.slice().filter(function (s) { return s.date >= dateList[Math.max(0, dateList.length - 60)]; })
      .sort(function (a, b) { return b.date.localeCompare(a.date); }).slice(0, 60)
  };
  if (!DRY) {
    // 流式写账本：只保留最近60个交易日的明细（足够跟踪T+20+修正近期模型），避免165MB巨账本
    var keepDates = {};
    var sortedDates = dateList.slice(-60);
    sortedDates.forEach(function (d) { keepDates[d] = 1; });
    var kept = ledger.signals.filter(function (s) { return keepDates[s.date]; });
    var lw = fs.createWriteStream(LEDGER, { encoding: 'utf8' });
    kept.forEach(function (s) { lw.write(JSON.stringify(s) + '\n'); });
    lw.end();
    console.log('[ambush] 账本保留近60日 ' + kept.length + ' 条（全历史统计仍在报告中）');
    fs.writeFileSync(OUT, 'window.AB_AMBUSH_POOL = ' + JSON.stringify(report) + ';\n');
    console.log('[ambush] 已写 ' + path.basename(LEDGER) + ' + ' + path.basename(OUT));
  } else {
    console.log('[ambush] DRY 今日TOP8：' + rankedToday.slice(0, 8).map(function (s) {
      return s.name + '(' + s.clusterCount + '簇/lift' + (s.lift || 0).toFixed(2) + ')';
    }).join('、'));
  }
}
run();
