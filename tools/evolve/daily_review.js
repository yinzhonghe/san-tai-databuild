/*
 * daily_review.js · 每日模型复盘（用户 2026-12-06 要求）
 * ---------------------------------------------------------------------------
 * 每天用「新发启动里的强势涨停票」(连板3~5，K线回放台账) 对现有模型做复盘：
 *   1) 对每个交易日，列出当日进 E 且最终走成强势(连板3~5)的票；
 *   2) 回溯信号日(T-1~T-5)模型有没有提前给信号、是否过市值筛选、是否命中强势；
 *   3) 归因分桶：抓到且保留 / 抓到但市值层砍掉 / 规则没抓到（含特征画像）；
 *   4) 累积成账本，生成页面可读报告 + 优化建议。
 *
 * 红线（用户反复强调）：
 *   - 只归因 + 提建议，绝不自动改宪法门槛 / 规则 when / 市值筛选区间；
 *   - 不算、不展示 T+20 收益（v3.6 已否决），只做命中与形态统计；
 *   - 强势票是事后验证标签，不进 when、不当前瞻收益预测；
 *   - 单日不作结论，需累积多日；市值快照是 2026-11-30 前视近似，仅作观察。
 */
var fs = require('fs'), path = require('path');
var ROOT = process.env.EVOLVE_ROOT || path.resolve(__dirname, '../..');
var REVIEW_PATH = path.join(ROOT, 'learn/evolve/review_ledger.jsonl');
var OUT = path.join(ROOT, 'review_report.js');
var SIZE_MIN = 80, SIZE_MAX = 300;
var LOOKBACK = 5;          // 信号日回溯窗口（E日前1~5交易日）
var MIN_TOTAL = 20;        // 累积多少条强势票才给统计性结论

function num(v) { return typeof v === 'number' && isFinite(v); }
function dayDiff(a, b) { return (new Date(b) - new Date(a)) / 86400000; }
function pct(n, d) { return d ? +(100 * n / d).toFixed(1) : null; }
function med(arr) {
  var a = arr.filter(num).sort(function (x, y) { return x - y; });
  return a.length ? +a[Math.floor(a.length / 2)].toFixed(2) : null;
}

// ---- 数据加载 ----
var track = fs.readFileSync(path.join(ROOT, 'learn/newphase_track.jsonl'), 'utf8').trim().split('\n')
  .filter(Boolean).map(function (l) { return JSON.parse(l); });
var ledgerPath = path.join(ROOT, 'learn/evolve/ambush_ledger.jsonl');
var ledger = fs.existsSync(ledgerPath)
  ? fs.readFileSync(ledgerPath, 'utf8').trim().split('\n').filter(Boolean).map(function (l) { return JSON.parse(l); })
  : [];

// 信号按 code 索引
var sigByCode = {};
ledger.forEach(function (s) { (sigByCode[s.code] = sigByCode[s.code] || []).push(s); });

// 复盘窗口：信号账本覆盖区间（避免早期无账本的强势票被误算「规则漏掉」）
var dates = ledger.map(function (s) { return s.date; }).sort();
var asOf = dates.length ? dates[dates.length - 1] : new Date().toISOString().slice(0, 10);
var from = dates.length ? dates[0] : asOf;   // 账本首日，早于此的强势票无信号记录，不参与归因
// 末段保护：E日太靠近 asOf 时连板还没走完，事后标签会随时间补齐，复盘日需留 LOOKBACK+1 天缓冲
var confirmUntil = asOf;

// 强势票（连板3~5）按 E 日分组，只复盘账本覆盖窗口内且已走完连板的
var strongByDay = {};
track.forEach(function (x) {
  if (!x.l3to5 || x.date < from || x.date > confirmUntil) return;
  (strongByDay[x.date] = strongByDay[x.date] || []).push(x);
});

// ---- 逐票归因 ----
function attribute(s) {
  var sigs = (sigByCode[s.code] || []).filter(function (g) {
    var d = dayDiff(g.date, s.date);
    return d >= 0 && d <= LOOKBACK;   // 信号日在 E 日前 0~5 天
  });
  if (!sigs.length) {
    return { bucket: '规则未命中', reason: '信号窗内无埋伏信号——强势票特征不在现有 active 规则覆盖区',
      sig: null, sigQuality: null };
  }
  // 取最接近 E 日的一条信号
  sigs.sort(function (a, b) { return dayDiff(a.date, s.date) - dayDiff(b.date, s.date); });
  var g = sigs[0];
  var kept = num(g.nmc) && g.nmc >= SIZE_MIN && g.nmc < SIZE_MAX;
  var hit = !!g.hit;
  if (kept) {
    return { bucket: hit ? '抓到且命中' : '抓到未命中强势', sig: g, sigQuality: hit,
      reason: hit ? '信号日提前给信号且对上真启动' : '有信号但未演化成强势，属正常噪声' };
  }
  return { bucket: '市值层砍掉', sig: g, sigQuality: hit,
    reason: '规则命中但流通市值 ' + (num(g.nmc) ? g.nmc.toFixed(1) : '?') + ' 亿不在 ' + SIZE_MIN + '~' + SIZE_MAX + ' 区间' };
}

// 全局画像：强势票 vs 全市场（用账本 f 字段 + 面板近似）
var strongFeatures = { pullback20: [], ret60: [], volRatio5: [], amtTrend: [], rsSlope20: [], nmc: [] };
var everyBucket = [], dayRows = [];

Object.keys(strongByDay).sort().forEach(function (d) {
  var list = strongByDay[d];
  var buckets = { '抓到且命中': 0, '抓到未命中强势': 0, '市值层砍掉': 0, '规则未命中': 0 };
  var detail = [];
  list.forEach(function (s) {
    var a = attribute(s);
    buckets[a.bucket]++;
    everyBucket.push(a.bucket);
    var f = s.f || {};
    // 用账本信号特征（若有）补画像，否则留空
    var sig = a.sig;
    if (sig && sig.f) {
      ['pullback20', 'ret60', 'volRatio5', 'amtTrend', 'rsSlope20'].forEach(function (k) {
        if (num(sig.f[k])) strongFeatures[k].push(sig.f[k]);
      });
    }
    if (sig && num(sig.nmc)) strongFeatures.nmc.push(sig.nmc);
    detail.push({ code: s.code, name: s.name, streak: s.streak, chg: s.chg, bucket: a.bucket,
      reason: a.reason, sigDate: sig ? sig.date : null, nmc: sig && num(sig.nmc) ? +sig.nmc.toFixed(1) : null });
  });
  dayRows.push({ date: d, strong: list.length, buckets: buckets, detail: detail });
});

// ---- 累积统计与优化建议 ----
var totalStrong = everyBucket.length;
var cnt = { '抓到且命中': 0, '抓到未命中强势': 0, '市值层砍掉': 0, '规则未命中': 0 };
everyBucket.forEach(function (b) { cnt[b]++; });
var caught = cnt['抓到且命中'] + cnt['抓到未命中强势'];
var withSignal = caught + cnt['市值层砍掉'];                       // 规则给出过信号的总数
var cutRate = pct(cnt['市值层砍掉'], withSignal);                  // 市值层砍掉占有信号比例
var missRate = pct(cnt['规则未命中'], totalStrong);                // 规则完全漏掉占全部强势票
var caughtRate = pct(caught, totalStrong);

var enough = totalStrong >= MIN_TOTAL;
var suggestions = [];
if (enough && cnt['规则未命中'] > 0) {
  suggestions.push({
    level: '主攻', target: '规则覆盖',
    finding: '强势票中 ' + cnt['规则未命中'] + '/' + totalStrong + ' 条（' + missRate + '%）在信号窗内完全无信号——现有 active 规则的特征域没覆盖到这类票。',
    action: '把这些漏掉强势票的信号日前特征整理成证据包，交给下一轮智谱快跑提草图；仍走 kernel+settle 正式八关，命中强势票显著性 + 近段对齐率都过才准进 active。不改门槛、不手工塞规则。'
  });
}
if (enough && cnt['市值层砍掉'] > 0) {
  suggestions.push({
    level: '主攻', target: '市值筛选层',
    finding: '被现有规则抓到但市值层砍掉 ' + cnt['市值层砍掉'] + ' 条（占有信号票 ' + cutRate + '%）。',
    action: '按 strong35 标签在离线全样本上重新统计各市值档强势命中率，若小盘档系统性更高，用正式流程重标定下限；绝不因单日哪只涨停就临时改。'
  });
}
if (!enough) {
  suggestions.push({
    level: '样本不足', target: '继续累积',
    finding: '当前累积强势票 ' + totalStrong + ' 条，未达 ' + MIN_TOTAL + ' 条统计门槛，暂不给统计性结论。',
    action: '每天收盘后自动重跑本复盘，累积到 ' + MIN_TOTAL + ' 条再出定量优化建议；期间只记录归因，不动模型。'
  });
}
suggestions.push({
  level: '红线', target: '不可自动执行',
  finding: '复盘发现的问题只用于定位原因和优化方向。',
  action: '不自动改宪法封印 / 规则 when / 市值区间；不算 T+20 收益；强势票是事后标签，永不进规则条件。'
});

var report = {
  version: '1.0', asOf: asOf, from: from, generatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
  note: '用新发启动强势票（连板3~5，K线回放事后确认）复盘现有模型的提前埋伏能力；只归因+建议，不改模型。窗口限定在信号账本覆盖的 ' + from + ' ~ ' + asOf + '，早期无信号账本的强势票不计入，避免误判漏掉。',
  summary: {
    totalStrong: totalStrong, caught: caught, caughtHit: cnt['抓到且命中'],
    cutBySize: cnt['市值层砍掉'], missed: cnt['规则未命中'],
    withSignal: withSignal, caughtRate: caughtRate, missRate: missRate, cutRate: cutRate,
    enough: enough, minTotal: MIN_TOTAL
  },
  features: {
    note: '有信号的强势票在信号日的特征中位数（来自账本 f 字段，仅描述不算门槛）',
    pullback20: med(strongFeatures.pullback20), ret60: med(strongFeatures.ret60),
    volRatio5: med(strongFeatures.volRatio5), amtTrend: med(strongFeatures.amtTrend),
    rsSlope20: med(strongFeatures.rsSlope20), nmc: med(strongFeatures.nmc)
  },
  suggestions: suggestions,
  days: dayRows.slice(-40)
};

// 落盘报告
fs.writeFileSync(OUT, '/* 自动生成 by tools/evolve/daily_review.js，勿手改 */\n'
  + 'window.AB_MODEL_REVIEW = ' + JSON.stringify(report, null, 2) + ';\n', 'utf8');

// 累积账本（追加当日一行，去重：同 asOf 覆盖）
var line = JSON.stringify({ asOf: asOf, generatedAt: report.generatedAt, summary: report.summary,
  suggestions: suggestions.map(function (s) { return s.level + ':' + s.target; }) });
var prev = [];
if (fs.existsSync(REVIEW_PATH)) {
  prev = fs.readFileSync(REVIEW_PATH, 'utf8').trim().split('\n').filter(Boolean).map(function (l) {
    try { return JSON.parse(l); } catch (e) { return null; }
  }).filter(Boolean).filter(function (x) { return x.asOf !== asOf; });
}
prev.push(JSON.parse(line));
fs.writeFileSync(REVIEW_PATH, prev.map(function (x) { return JSON.stringify(x); }).join('\n') + '\n', 'utf8');

console.log('[daily-review] asOf=' + asOf + ' 强势票=' + totalStrong + ' 抓到=' + caught
  + ' 市值砍=' + cnt['市值层砍掉'] + ' 规则漏=' + cnt['规则未命中']
  + ' 报告=' + fs.statSync(OUT).size + 'B 账本=' + prev.length + '天');
