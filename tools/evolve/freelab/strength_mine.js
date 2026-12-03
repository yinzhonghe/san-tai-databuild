/*
 * tools/evolve/freelab/strength_mine.js · 强势规律因子挖掘引擎
 * ==============================================================================
 * 用户要求（2026-12-03）：每次信号出来后，对活体池里最强势的部分不断挖掘规律因子，
 * 不断升级，用来选出每个池子里的强势票，并在页面优先展示。
 *
 * 真前瞻红线（grill 共识）：
 *   - 强势票是【事后】用 strengthBoards（净收益+超额分位）选出的正样本标签，
 *     但规律本身【只用信号日已知特征 f】描述"强势票在信号日长什么样"，
 *     绝不把 netRet/excess/走势/退出价 当作规则输入。
 *   - 挖出的规律做成候选规则的"线索"，去重进 hunt_ledger（status=strengthClue），
 *     再由 hunt_round.py 注入下一轮 LLM 提示词，走正常 verify_horizons 验证，
 *     验证通过才升级——不直接改 constitution / models.jsonl。
 *
 * 方法：每维度取 strength TOP_N 强势组 vs 该维度全池对照，逐特征分 5 个分位档，
 *   算强势组落在每档的占比 / 对照组占比 = lift（富集倍数），筛 strongN>=MIN_N 且
 *   lift>=MIN_LIFT 的档位，按 lift 降序取 TOP_K 条规律。
 *
 * 产物：learn/evolve/freelab/strength_factors.json（规律榜 + 线索）
 *       learn/evolve/freelab/strength_mine_log.jsonl（每轮摘要，观察规律演化）
 * 用法：node tools/evolve/freelab/strength_mine.js [--top 120]
 */
'use strict';
var fs = require('fs');
var path = require('path');

var ROOT = path.dirname(path.dirname(path.dirname(__dirname)));
var LAB = path.join(ROOT, 'learn', 'evolve', 'freelab');
var POOL = path.join(LAB, 'live_pool.jsonl');
var DAILY = path.join(LAB, 'live_pool_daily.json');
var OUT = path.join(LAB, 'strength_factors.json');
var LOG = path.join(LAB, 'strength_mine_log.jsonl');
var featMeta = require('../features.js').META;

var TOP_N = 120;    // 每维度强势组取 TOP N 只
var MIN_N = 8;      // 单档最少强势样本，避免小样本噪声
var MIN_LIFT = 1.25;
var TOP_K = 8;      // 每维度输出规律条数
var NB = 5;

function isNum(v) { return typeof v === 'number' && isFinite(v); }
function r(v, d) { return isNum(v) ? +v.toFixed(d == null ? 3 : d) : null; }
function loadJSON(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; } }
function readJSONL(p) { try { return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(function (l) { return JSON.parse(l); }); } catch (e) { return []; } }
function todayCN() { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); }

var DIMS = [
  { key: 'month', name: '月线·T+20' },
  { key: 'week', name: '周线·T+5' },
  { key: 'day', name: '日线·T+1' }
];

/* 强势组标记：从 strengthBoards 每维度取 TOP_N（已按 strength/净收益降序）。 */
function buildStrongSet(daily) {
  var set = {};
  (daily.strengthBoards || []).forEach(function (b) {
    // 优先用 allSignals（全量已排序强势票），兼容旧版只有 signals TOP10
    var arr = b.allSignals || b.signals || [];
    arr.slice(0, TOP_N).forEach(function (s) {
      set[b.horizon + '|' + s.code + '|' + s.date + '|' + s.mid] = {
        strength: s.strength, netRet: s.netRet, excess: s.excess, fullWindow: s.fullWindow
      };
    });
  });
  return set;
}

/* 分位分箱：对全池有效值排序切 NB 档，返回每档 [lo,hi]。
   边界用全池分位，保证强势组/对照组落在同一把尺子上。 */
function makeBuckets(vals) {
  var s = vals.slice().sort(function (a, b) { return a - b; });
  if (!s.length) return [];
  var out = [];
  for (var b = 0; b < NB; b++) {
    var i0 = Math.floor(s.length * b / NB);
    var i1 = Math.floor(s.length * (b + 1) / NB);
    if (i0 >= i1) continue;
    out.push({ index: b + 1, lo: s[i0], hi: s[i1 - 1] });
  }
  // 合并重复边界的档（特征值离散时会出现）
  var merged = [];
  out.forEach(function (o) {
    var prev = merged[merged.length - 1];
    if (prev && r(prev.hi, 4) === r(o.hi, 4) && r(prev.lo, 4) === r(o.lo, 4)) return;
    merged.push(o);
  });
  return merged;
}

function bucketOf(v, buckets) {
  for (var i = 0; i < buckets.length; i++) {
    if (v >= buckets[i].lo && v <= buckets[i].hi) return i;
  }
  // 落在合并档空隙：归到最近的档
  var best = 0, bd = Infinity;
  buckets.forEach(function (b, i) {
    var d = v < b.lo ? b.lo - v : (v > b.hi ? v - b.hi : 0);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

/* 主挖掘：对每个维度、每个已知特征算富集规律。 */
function mine(pool, daily) {
  var strongSet = buildStrongSet(daily);
  var featKeys = Object.keys(featMeta).filter(function (k) {
    // 资金流等派生特征若池里没有就不挖；只挖 f 里真实存在的
    return pool.some(function (s) { return s.f && isNum(s.f[k]); });
  });
  var byHorizon = {};

  DIMS.forEach(function (dim) {
    var rows = pool.filter(function (s) { return s.horizon === dim.key && s.f; });
    var strong = rows.filter(function (s) { return strongSet[dim.key + '|' + s.code + '|' + s.date + '|' + s.mid]; });
    var factors = [];

    featKeys.forEach(function (feat) {
      var baseVals = rows.map(function (s) { return s.f[feat]; }).filter(isNum);
      if (baseVals.length < 100) return; // 覆盖太低不挖
      var buckets = makeBuckets(baseVals);
      if (buckets.length < 2) return;

      var strongCnt = buckets.map(function () { return 0; });
      var strongNet = buckets.map(function () { return []; });
      var strongTotal = 0;
      strong.forEach(function (s) {
        var v = s.f[feat];
        if (!isNum(v)) return;
        var bi = bucketOf(v, buckets);
        strongCnt[bi]++;
        strongTotal++;
        var sm = strongSet[dim.key + '|' + s.code + '|' + s.date + '|' + s.mid];
        if (sm && isNum(sm.netRet)) strongNet[bi].push(sm.netRet);
      });
      if (!strongTotal) return;

      buckets.forEach(function (bk, bi) {
        var n = strongCnt[bi];
        if (n < MIN_N) return;
        var strongPct = n / strongTotal;
        var basePct = 0;
        // 对照占比：用全池该档样本数 / 全池有效数
        var cnt = baseVals.filter(function (v) { return bucketOf(v, buckets) === bi; }).length;
        basePct = cnt / baseVals.length;
        if (basePct <= 0) return;
        var lift = strongPct / basePct;
        if (lift < MIN_LIFT) return;
        var nets = strongNet[bi];
        factors.push({
          feature: feat,
          label: featMeta[feat].label || feat,
          bucket: (bi + 1) + '/' + buckets.length,
          lo: r(bk.lo, 3), hi: r(bk.hi, 3),
          lift: r(lift, 2),
          strongPct: r(strongPct * 100, 1),
          basePct: r(basePct * 100, 1),
          strongN: n,
          avgNet: nets.length ? r(nets.reduce(function (a, b) { return a + b; }, 0) / nets.length, 2) : null,
          winRate: nets.length ? r(nets.filter(function (x) { return x > 0; }).length / nets.length * 100, 1) : null
        });
      });
    });

    factors.sort(function (a, b) { return b.lift - a.lift || b.strongN - a.strongN; });
    var top = factors.slice(0, TOP_K);
    // 候选规则线索：between 档位 → when 条件（阈值保留 2 位，供 LLM 参考，不直接采纳）
    var clues = top.map(function (f) {
      return {
        horizon: dim.key,
        feature: f.feature,
        label: f.label,
        when: { f: f.feature, op: 'between', lo: f.lo, hi: f.hi },
        lift: f.lift, strongPct: f.strongPct, basePct: f.basePct, strongN: f.strongN,
        text: dim.name + '强势票中 ' + f.strongPct + '% 的信号日「' + f.label + '」落在 [' + f.lo + ', ' + f.hi + ']，'
          + '全池同档仅 ' + f.basePct + '%（富集 ' + f.lift + '×，强势样本 ' + f.strongN + ' 只）'
      };
    });
    byHorizon[dim.key] = {
      name: dim.name, poolCount: rows.length, strongCount: strong.length,
      factors: top, clues: clues
    };
  });

  return byHorizon;
}

function main() {
  if (!fs.existsSync(POOL) || !fs.existsSync(DAILY)) {
    console.error('[strength-mine] 缺 live_pool.jsonl 或 live_pool_daily.json，请先跑 live_pool --daily');
    process.exit(1);
  }
  var argTop = process.argv.indexOf('--top');
  if (argTop >= 0 && isNum(+process.argv[argTop + 1])) TOP_N = Math.max(30, +process.argv[argTop + 1]);

  var pool = readJSONL(POOL);
  var daily = loadJSON(DAILY, {});
  var byHorizon = mine(pool, daily);

  var allClues = [];
  DIMS.forEach(function (d) { allClues = allClues.concat((byHorizon[d.key].clues) || []); });

  var out = {
    generatedAt: new Date().toISOString(),
    generatedOn: todayCN(),
    source: { pool: path.basename(POOL), poolCount: pool.length, strongSource: path.basename(DAILY), topN: TOP_N },
    note: '强势票是【事后】按净收益+超额分位选出的标签；规律只用【信号日已知特征】描述强势票共性，'
      + '不含未来收益/走势信息。富集倍数 lift=强势组该档占比÷全池同档占比。这些是下一轮模型搜索的线索，'
      + '不是已验证规则，必须经 verify_horizons 真实结算验证通过才升级。仅供研究，不构成投资建议。',
    byHorizon: byHorizon,
    clues: allClues
  };
  fs.mkdirSync(LAB, { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2), 'utf8');

  // 追加每轮摘要，观察规律演化
  var summary = {
    at: out.generatedAt, on: out.generatedOn, topN: TOP_N,
    counts: DIMS.map(function (d) { return d.key + ':' + byHorizon[d.key].factors.length; }).join(' '),
    top: DIMS.map(function (d) {
      var f = byHorizon[d.key].factors[0];
      return d.key + '=' + (f ? f.label + '[' + f.lo + ',' + f.hi + '] ' + f.lift + '×' : '—');
    }).join(' | ')
  };
  fs.appendFileSync(LOG, JSON.stringify(summary) + '\n');

  console.log('[strength-mine] 强势组 TOP%d | 规律 %s | 线索 %d 条',
    TOP_N, summary.counts, allClues.length);
  DIMS.forEach(function (d) {
    var b = byHorizon[d.key], f = b.factors[0];
    console.log('  %s: 池%d/强势%d, 首条 %s', d.name, b.poolCount, b.strongCount,
      f ? (f.label + '[' + f.lo + ',' + f.hi + '] lift=' + f.lift + ' 强势' + f.strongPct + '% vs 全池' + f.basePct + '%') : '无显著规律');
  });
  console.log('[strength-mine] 已写入 %s', OUT);
}

if (require.main === module) main();
module.exports = { mine: mine, buildStrongSet: buildStrongSet, DIMS: DIMS };
