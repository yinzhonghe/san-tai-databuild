/*
 * tools/make_live_shards.js · 生成云端活体池用的精简行情分片
 * =====================================================================
 * 背景：ohlc_v2_p0~p7 + etf 是全历史后复权分片（约 200MB），19000+ 信号、
 *       3000 根 bar/票。云端 GitHub Actions 每天要拉/推这些分片，太重。
 *
 * 观察：live_pool 的 scan 只需最近 scanDays(7) 个交易日入场，特征计算最长
 *       回看 ma60/ret60（60 根），settle 最长 T+20。故保留最近 KEEP(默认 120)
 *       根 bar 即可完整运行，体积从 200MB 降到约 8MB。
 *
 * 产物：live_shards/ohlc_v2_p0.json.gz ... p7 + etf（格式与原分片完全一致，
 *       update_live_bars.js / build_long_horizon.js 无需改动即可读取）。
 *       保留 asOf/beg/codes 结构，codes 每票 bars 只留末尾 KEEP 根。
 *
 * 用法：node tools/make_live_shards.js [--keep 120] [--out live_shards]
 */
'use strict';
var fs = require('fs');
var path = require('path');
var zlib = require('zlib');

var ROOT = path.dirname(__dirname);
var KEEP = 120, OUTDIR = 'live_shards';
(function () {
  var a = process.argv.slice(2);
  var k = a.indexOf('--keep'); if (k >= 0) KEEP = parseInt(a[k + 1], 10) || 120;
  var o = a.indexOf('--out'); if (o >= 0) OUTDIR = a[o + 1];
})();
var OUT = path.isAbsolute(OUTDIR) ? OUTDIR : path.join(ROOT, OUTDIR);
fs.mkdirSync(OUT, { recursive: true });

var files = [];
for (var p = 0; p < 8; p++) files.push('ohlc_v2_p' + p + '.json.gz');
files.push('ohlc_v2_etf.json.gz');

var totalIn = 0, totalOut = 0, totalCodes = 0, maxAsOf = '';
files.forEach(function (name) {
  var src = path.join(ROOT, name);
  if (!fs.existsSync(src)) { console.log('[skip] 缺 ' + name); return; }
  var bufIn = fs.readFileSync(src);
  var d = JSON.parse(zlib.gunzipSync(bufIn).toString('utf8'));
  var codes = {}, nCodes = 0;
  Object.keys(d.codes || {}).forEach(function (code) {
    var bars = d.codes[code].bars || [];
    if (!bars.length) return;
    codes[code] = { bars: bars.slice(-KEEP) };
    nCodes++;
  });
  var out = { asOf: d.asOf || '', beg: d.beg || '', codes: codes };
  var bufOut = zlib.gzipSync(Buffer.from(JSON.stringify(out)), { level: 6 });
  fs.writeFileSync(path.join(OUT, name), bufOut);
  totalIn += bufIn.length; totalOut += bufOut.length; totalCodes += nCodes;
  if ((d.asOf || '') > maxAsOf) maxAsOf = d.asOf;
  console.log('%s  票 %d  %s → %s', name, nCodes,
    (bufIn.length / 1048576).toFixed(1) + 'MB', (bufOut.length / 1048576).toFixed(2) + 'MB');
});
console.log('\n[make-live-shards] 完成：%d 票 · asOf=%s · %sMB → %sMB（%s%%）',
  totalCodes, maxAsOf, (totalIn / 1048576).toFixed(1), (totalOut / 1048576).toFixed(2),
  (totalOut / totalIn * 100).toFixed(1));
console.log('[make-live-shards] 产物目录：' + OUT);
