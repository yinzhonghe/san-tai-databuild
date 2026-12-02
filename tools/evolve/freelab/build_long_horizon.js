/*
 * tools/evolve/freelab/build_long_horizon.js · 长历史(ohlc_v2)四维度验证样本生成器
 * =============================================================================
 * 背景：现有 horizon_sample.jsonl 只覆盖 2025-03~2026-11（kline 短分片 450 根），
 *       导致 holdout 只能切 20 天。真正可用的长历史带量数据躺在 ohlc_v2_p0~p7.json.gz
 *       （5461 标的 / 1188 万根 bar / 2014-07~2026-11 / 6 字段含成交量）。
 *       本模块把长历史数据转成与现有 horizon_sample 完全同构的样本，供多年滚动验证。
 *
 * 口径一致性（已对账 2026-12-02）：
 *   - ohlc_v2 是 sina 原始价+除权缺口修复，kline 是前复权；重叠 441 天收盘价比值=1.0，
 *     ret5 相关系数 0.963 / 平均绝对差 0.22%（差异集中在除权日）。特征可直接套用。
 *   - ohlc_v2 bar 顺序 [date, o, c, h, l, v]（注意 c/h/l 顺序），映射到 {d,o,h,l,c,v}。
 *   - 成交量单位是股，features 只用比值(volRatio5/volRamp)，单位不影响。
 *   - 特征用同一个 features.js compute，破关模型条件可直接迁移。
 *
 * 采样：每STEP个交易日取一个信号日（默认 25 → 每票约 120 点），覆盖全历史且不爆量。
 * 红线：不改 constitution / 不覆盖 horizon_sample.jsonl / 缺数据一律 null / oneWord 标记剔除。
 *
 * 用法：node tools/evolve/freelab/build_long_horizon.js [--step 25] [--check]
 */
'use strict';
var fs = require('fs');
var path = require('path');
var zlib = require('zlib');

var ROOT = path.dirname(path.dirname(path.dirname(__dirname)));  // tools/evolve/freelab -> 根
var EVO = path.join(ROOT, 'learn', 'evolve');
var LAB = path.join(EVO, 'freelab');
var OUT = path.join(LAB, 'horizon_sample_long.jsonl');
var STATUS = path.join(LAB, 'horizon_sample_long_status.json');
var DATAJS = path.join(ROOT, 'data.js');

var FEAT = require('../features.js');
var PANEL = require('../panel.js');
var T0_KEYWORDS = /黄金|纳指|恒生|标普|日经|德国|法国|亚太|东南亚|国际|QDII|债|货币|美元|日元|融资|添益|日利/;

function isNum(v) { return typeof v === 'number' && isFinite(v); }
function r3(v) { return isNum(v) ? +v.toFixed(3) : null; }
function retPct(a, b) { return (isNum(a) && isNum(b) && a > 0) ? +((b / a - 1) * 100).toFixed(3) : null; }

/* 读 ohlc_v2 8 分片 + T0 ETF 分片 → {bars:{code:[{d,o,h,l,c,v}]}, asOf, beg}
   2026-12-02：合并 ohlc_v2_etf.json.gz（54 只 T0 ETF 的腾讯后复权长历史），
   否则 intradayT0 维度在长历史上 n=0 物理无解。两个分片格式一致，ETF 分片单独存在不覆盖股票分片。 */
function loadOHLCV2() {
  var bars = {}, asOf = '', beg = '', parts = 0;
  var files = [];
  for (var p = 0; p < 8; p++) files.push(path.join(ROOT, 'ohlc_v2_p' + p + '.json.gz'));
  var etfFile = path.join(ROOT, 'ohlc_v2_etf.json.gz');
  if (fs.existsSync(etfFile)) files.push(etfFile);   // 追加 ETF 分片
  files.forEach(function (f) {
    if (!fs.existsSync(f)) return;
    try {
      var d = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));
      asOf = d.asOf || asOf; beg = d.beg || beg; parts++;
      Object.keys(d.codes || {}).forEach(function (code) {
        var raw = d.codes[code].bars || [];
        // v2 顺序 [date,o,c,h,l,v] → {d,o,h,l,c,v}
        bars[code] = raw.map(function (b) {
          return { d: b[0], o: b[1], h: b[3], l: b[4], c: b[2], v: b[5] };
        });
      });
    } catch (e) { console.log('[long-horizon] 分片读取失败 ' + path.basename(f) + ': ' + e.message); }
  });
  return { bars: bars, asOf: asOf, beg: beg, parts: parts };
}

/* data.js 白名单 + 元数据（name/ind/kind）*/
function loadMeta() {
  var out = {};
  try {
    var s = fs.readFileSync(DATAJS, 'utf8');
    var d = JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1));
    (d.rows || []).forEach(function (r) {
      if (r.kind !== 'stock' && r.kind !== 'etf') return;
      out[r.code] = { name: r.name || '', ind: r.ind || r.indL2 || '', isEtf: r.kind === 'etf' };
    });
  } catch (e) { console.log('[long-horizon] data.js 读取失败：' + e.message); }
  return out;
}

function build(opts) {
  opts = opts || {};
  var STEP = Math.max(1, opts.step || 25);
  var WARM = 60, TAIL = 20;   // TAIL=20 因为 d20 需要 T+20
  var outFile = opts.out || OUT;
  var uni = loadOHLCV2(), meta = loadMeta();
  var st = { parts: uni.parts, beg: uni.beg, asOf: uni.asOf, step: STEP,
    totalCodes: 0, usedCodes: 0, shortHist: 0, stSkipped: 0, noIndustry: 0,
    rows: 0, oneWord: 0, t0Eligible: 0, d1: 0, d5: 0, d20: 0, intra: 0,
    firstDate: '', lastDate: '', byYear: {} };
  var stream = opts.check ? null : fs.createWriteStream(outFile, { encoding: 'utf8' });

  Object.keys(uni.bars).forEach(function (code) {
    st.totalCodes++;
    var m = meta[code];
    if (!m) return;                                   // 白名单：只保留 data.js 里真实存在的标的
    if (/ST|退|\*/.test(m.name)) { st.stSkipped++; return; }
    var bars = uni.bars[code];
    if (!bars || bars.length < WARM + TAIL + 1) { st.shortHist++; return; }
    if (!m.ind) st.noIndustry++;
    st.usedCodes++;
    var lim = PANEL.limitOf(code);
    var t0ok = !!m.isEtf && T0_KEYWORDS.test(m.name);
    if (t0ok) st.t0Eligible++;
    var ctx = { limitPct: lim, industryRet10: null, industryRet20: null };

    for (var t = WARM; t + TAIL < bars.length; t += STEP) {
      var bT = bars[t];
      var f = FEAT.compute(bars, ctx, t);
      // 特征降精度压缩（与 panel.js 同口径）
      Object.keys(f).forEach(function (k) { if (isNum(f[k])) f[k] = +f[k].toFixed(3); });
      var y = {
        d1: retPct(bT.c, bars[t + 1] && bars[t + 1].c),
        d5: retPct(bT.c, bars[t + 5] && bars[t + 5].c),
        d20: retPct(bT.c, bars[t + 20] && bars[t + 20].c),
        intra: retPct(bT.o, bT.c)
      };
      var oneWord = isNum(bT.o) && bT.o === bT.h && bT.h === bT.l && bT.l === bT.c &&
        t > 0 && bars[t - 1].c > 0 && retPct(bars[t - 1].c, bT.c) >= lim - 0.5;
      if (oneWord) st.oneWord++;
      ['d1', 'd5', 'd20', 'intra'].forEach(function (k) { if (isNum(y[k])) st[k]++; });
      var yr = bT.d.slice(0, 4);
      st.byYear[yr] = (st.byYear[yr] || 0) + 1;
      if (!st.firstDate || bT.d < st.firstDate) st.firstDate = bT.d;
      if (!st.lastDate || bT.d > st.lastDate) st.lastDate = bT.d;
      if (!opts.check) stream.write(JSON.stringify({
        code: code, date: bT.d, ind: m.ind, isEtf: !!m.isEtf, name: m.name,
        lim: lim, t0ok: t0ok, f: f, y: y, oneWord: oneWord
      }) + '\n');
      st.rows++;
    }
  });

  if (!opts.check) {
    stream.end();
    st.generatedOn = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    fs.mkdirSync(LAB, { recursive: true });
    fs.writeFileSync(opts.status || STATUS, JSON.stringify(st, null, 2) + '\n');
  }
  return st;
}

function main() {
  var si = process.argv.indexOf('--step');
  var step = si >= 0 ? parseInt(process.argv[si + 1], 10) : 25;
  var check = process.argv.indexOf('--check') >= 0;
  var oi = process.argv.indexOf('--out');
  var outFile = oi >= 0 ? process.argv[oi + 1] : null;
  var t0 = Date.now();
  var s = build({ step: step, check: check, out: outFile,
    status: outFile ? outFile.replace(/\.jsonl$/, '_status.json') : null });
  console.log('[long-horizon] %s | 分片 %d · 代码 %d/%d · 采样步长 %d · 样本 %d · 一字板 %d · %ds',
    check ? '检查' : '生成', s.parts, s.usedCodes, s.totalCodes, s.step, s.rows, s.oneWord,
    Math.round((Date.now() - t0) / 1000));
  console.log('[long-horizon] 有效收益 d1=%d d5=%d d20=%d intra=%d | %s~%s | 年份分布 %s',
    s.d1, s.d5, s.d20, s.intra, s.firstDate, s.lastDate,
    Object.keys(s.byYear).sort().map(function (y) { return y + ':' + s.byYear[y]; }).join(' '));
  if (!check) console.log('[long-horizon] 已写入 %s 与 %s', outFile || OUT,
    outFile ? outFile.replace(/\.jsonl$/, '_status.json') : STATUS);
}
if (require.main === module) main();
module.exports = { build: build, loadOHLCV2: loadOHLCV2 };
