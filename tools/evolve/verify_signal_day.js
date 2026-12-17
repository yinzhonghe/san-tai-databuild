/*
 * verify_signal_day.js · 埋伏信号次日验证与归因
 * ============================================================
 * 用途：用户点名要验证——「明天开盘后，浙江世宝若没涨停，而别的票涨停了，
 *       要找原因及对应优化办法」。本脚本固化信号日的共振候选（含被市值筛选剔除的），
 *       在验证日收盘后拉真实行情，逐只判断是否涨停/大涨，并自动归因到筛选层。
 *
 * 口径红线：
 *   1. 只做【事后验证】，验证结果绝不写回规则 when、不改宪法封印、不进回测。
 *   2. 「涨停」按各板块真实涨跌幅上限判断（主板10%、创业板/科创20%、北交所30%），
 *      用腾讯实时接口 f[32] 涨幅，取不到就标 null，不编造。
 *   3. T+20 收益已按宪法 v3.6 否决，本脚本只统计涨停/大涨命中，不算持有收益。
 *
 * 用法：node tools/evolve/verify_signal_day.js [--date YYYY-MM-DD] [--dry]
 *   默认读 learn/evolve/candidates_20261204.json，验证日=最新交易日收盘后。
 */
'use strict';
var fs = require('fs'), path = require('path'), https = require('https');
var ROOT = path.dirname(path.dirname(__dirname));
var CAND = path.join(ROOT, 'learn/evolve/candidates_20261204.json');
var OUT = path.join(ROOT, 'verify_result.js');
var DRY = process.argv.indexOf('--dry') >= 0;

function limitPct(code) {
  if (/^(30|68)/.test(code.slice(0, 2))) return 20;   // 创业板/科创板
  if (/^(8|4)/.test(code.slice(0, 1))) return 30;     // 北交所
  return 10;                                           // 主板
}
function txSym(code) {
  var m = /^(\d{6})\.(SH|SZ|BJ)$/.exec(code);
  if (!m) return null;
  return (m[2] === 'SH' ? 'sh' : m[2] === 'SZ' ? 'sz' : 'bj') + m[1];
}
function fetchQuotes(codes, cb) {
  var syms = codes.map(txSym).filter(Boolean);
  var url = 'https://qt.gtimg.cn/q=' + syms.join(',');
  https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://gu.qq.com/' } }, function (r) {
    var bufs = [];
    r.on('data', function (d) { bufs.push(d); });
    r.on('end', function () {
      var s = new TextDecoder('gbk').decode(Buffer.concat(bufs));
      var q = {};
      s.split('\n').forEach(function (line) {
        var f = line.split('~');
        if (f.length < 35) return;
        var code6 = f[2];
        q[code6] = { price: +f[3], prevClose: +f[4], open: +f[5],
          pct: num(f[32]) ? +f[32] : null, time: f[30], name: f[1] };
      });
      cb(null, q);
    });
  }).on('error', function (e) { cb(e, null); });
}
function num(v) { return v !== '' && v != null && isFinite(+v); }

function main() {
  var doc = JSON.parse(fs.readFileSync(CAND, 'utf8'));
  var all = doc.candidates;
  var codes = all.map(function (s) { return s.code; });
  console.log('[verify] 信号日 ' + doc.signalDate + ' · 候选 ' + all.length + ' 只（保留 ' + doc.funnel.kept + ' / 剔除 ' + doc.funnel.excluded + '）');
  if (DRY) { console.log('[verify] DRY 模式，不拉行情'); return; }
  fetchQuotes(codes, function (err, q) {
    if (err) { console.error('[verify] 行情拉取失败', err.message); process.exit(1); }
    var rows = all.map(function (s) {
      var qq = q[s.code.split('.')[0]] || {};
      var lim = limitPct(s.code);
      var pct = qq.pct;
      return { code: s.code, name: s.name, ind: s.ind || '—', nmc: s.nmc, kept: s.kept, reason: s.reason,
        limitPct: lim, pct: pct, isLimitUp: pct != null && pct >= lim - 0.3,
        isBigUp: pct != null && pct >= 5, price: qq.price, quoteTime: qq.time,
        sigClose: s.sigClose, clusterCount: s.clusterCount, rule: s.rule, f: s.f };
    });
    var keptRow = rows.filter(function (r) { return r.kept; })[0] || {};
    var excludedRows = rows.filter(function (r) { return !r.kept; });
    var exLimit = excludedRows.filter(function (r) { return r.isLimitUp; });
    var exBig = excludedRows.filter(function (r) { return r.isBigUp; });

    /* 归因：信号票没涨停、被剔除票涨停 → 市值筛选层可能是主因 */
    var verdict, cause, optimize;
    if (keptRow.isLimitUp) {
      verdict = '信号有效';
      cause = '保留的浙江世宝涨停，市值筛选没有排除强势票。';
      optimize = '维持当前 80~300 亿筛选层，继续逐日累积验证样本（至少 20 个信号日再下结论）。';
    } else if (exLimit.length) {
      verdict = '市值筛选层疑似误杀';
      cause = '浙江世宝未涨停，但被剔除票中有 ' + exLimit.length + ' 只涨停（' + exLimit.map(function (r) { return r.name + '(' + r.nmc + '亿)'; }).join('、') + '）。'
        + '19 只信号全部 3 簇共振、同一代表规则，唯一区别就是流通市值——差异指向筛选层而非规则层。';
      var small = exLimit.filter(function (r) { return r.nmc < 80; }).length;
      var big = exLimit.filter(function (r) { return r.nmc >= 300; }).length;
      optimize = '不直接放宽门槛凑数（那是事后追涨）。分两步：① 统计被剔除小盘/大盘组的涨停频率，'
        + '若小盘组(<80亿)系统性更高，说明 80 亿下限在当前行情段过严，下一轮用【离线全样本分层 backtest】重新标定下限，'
        + '不是看今天哪只涨停就改；② 涨停票若集中在某一市值带，把该带作为独立分层策略跟踪，不混入主池。'
        + '本次涨停中：小盘(<80亿) ' + small + ' 只、大盘(>=300亿) ' + big + ' 只。';
    } else if (exBig.length) {
      verdict = '规则层共振但强度不足';
      cause = '没有一只涨停，但有 ' + exBig.length + ' 只大涨(>=5%)。信号识别到了强势方向但未到涨停级，'
        + '可能是 amtTrend/pullback 阈值过宽，混入了弱势跟随票。';
      optimize = '保持筛选层不动；下一轮快跑收窄 amtTrend 下限 / 深回踩带，用正式 kernel+settle 八关裁判验证，'
        + '不许为凑今日涨停手动改阈值。';
    } else {
      verdict = '本轮信号整体失效';
      cause = '保留票与被剔除票均未涨停、也无明显大涨，整批 3 簇共振信号在次日没有兑现。';
      optimize = '记录为一次失败样本，不做任何规则调整；累积到 20 个信号日后统计整体命中率，'
        + '若系统性失效则按宪法流程重审近段有效性关卡，而非临时改门槛。';
    }

    var result = {
      verifyDate: (q[keptRow.code && keptRow.code.split('.')[0]] || {}).time || '',
      signalDate: doc.signalDate, signalClose: doc.funnel,
      kept: keptRow, excluded: excludedRows,
      summary: { keptLimitUp: !!keptRow.isLimitUp, excludedLimitUp: exLimit.length,
        excludedBigUp: exBig.length, verdict: verdict, cause: cause, optimize: optimize,
        disclaimer: '事后验证，不进规则、不改宪法、不构成投资建议；T+20 收益已按宪法 v3.6 否决，不在本验证范围。' }
    };
    var js = 'window.AB_SIGNAL_VERIFY = ' + JSON.stringify(result, null, 2) + ';\n';
    fs.writeFileSync(OUT, js, 'utf8');
    console.log('\n[verify] 验证日 ' + result.verifyDate);
    console.log('[verify] 保留票 ' + keptRow.name + ' ' + (keptRow.pct == null ? '无行情' : keptRow.pct + '%')
      + (keptRow.isLimitUp ? ' 涨停' : ' 未涨停') + ' · 剔除票涨停 ' + exLimit.length + ' 只 / 大涨 ' + exBig.length + ' 只');
    console.log('[verify] 结论：' + verdict);
    console.log('[verify] 原因：' + cause);
    console.log('[verify] 优化：' + optimize);
    console.log('[verify] 已写 ' + OUT);
  });
}
main();
