/*
 * tools/update_live_bars.js · 活体池数据增量更新（每日定时任务用）
 * ======================================================================
 * 问题：ohlc_v2 的 8 个股票分片 + ETF 分片是历史快照（曾停在 11-18），
 *       每日定时任务需把最新交易日 bar 追加进去，否则 scan 永远扫旧数据、
 *       pending 信号永不结算。全量重建（chan_data_sina.js raw+build）拉 5483 只
 *       全历史、耗时数十分钟，不适合每日跑。
 *
 * 方案（v2，2026-12-02 重写）：用腾讯【批量实时行情接口】qt.gtimg.cn/q=code1,code2,...
 *   一次 500 只、5461 只仅 11 批、几秒完成（对比逐只拉日K需数分钟且触发限流）。
 *   实时接口返回【不复权当日 OHLC + 昨收】，分片是【后复权】序列，换算：
 *     scale = 分片最后一根后复权收盘 / 昨收(realtime f[4])
 *     新bar = [date, 开×scale, 收×scale, 高×scale, 低×scale, 成交量]
 *   这样新增 bar 与历史后复权序列无缝衔接。
 *
 * 字段（qt.gtimg.cn 行情串，~分隔）：
 *   f[3]=当前/收盘 f[4]=昨收 f[5]=今开 f[6]=成交量(手) f[30]=日期时间(YYYYMMDDHHMMSS)
 *   f[33]=最高 f[34]=最低
 *
 * 红线：只追加 date>末尾日期 的新 bar，不改写历史；实时价与昨收异常(≤0)标失败、
 *       保留旧数据不编造；不覆盖宪法/验证产物/活体池信号，仅更新行情分片。
 *
 * 用法：node tools/update_live_bars.js [--dry] [--conc N]
 */
'use strict';
var fs = require('fs');
var path = require('path');
var zlib = require('zlib');

var ROOT = path.dirname(__dirname);
var PARTS = [];
for (var p = 0; p < 8; p++) PARTS.push(path.join(ROOT, 'ohlc_v2_p' + p + '.json.gz'));
var ETF_PART = path.join(ROOT, 'ohlc_v2_etf.json.gz');
var META = path.join(ROOT, 'ohlc_v2_meta.json');
var RAW = path.join(ROOT, '_sina_raw');
var DRY = false, FORCE = false, BATCH = 500, CONC = 6;

function args() {
  var a = process.argv.slice(2);
  DRY = a.indexOf('--dry') >= 0;
  FORCE = a.indexOf('--force') >= 0;
  var ci = a.indexOf('--conc');
  if (ci >= 0) CONC = Math.max(1, Math.min(12, parseInt(a[ci + 1], 10) || 6));
}
function txSym(code) {
  var m = /^(\d{6})\.(SH|SZ|BJ)$/.exec(code);
  if (!m) return null;
  return (m[2] === 'SH' ? 'sh' : m[2] === 'SZ' ? 'sz' : 'bj') + m[1];
}
function loadPart(f) {
  if (!fs.existsSync(f)) return null;
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));
}
function savePart(f, o) { fs.writeFileSync(f, zlib.gzipSync(Buffer.from(JSON.stringify(o)), { level: 6 })); }
function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
function decodeGBK(ab) {
  // Node 无内置 GBK 解码器，行情串里的中文名用不上（代码即可），按 latin1 读、字段全是数字/ASCII
  return Buffer.from(ab).toString('latin1');
}

/* 批量拉一批 code 的实时行情 → {code: {date, o,c,h,l,v, prev}} */
async function fetchBatch(codes) {
  var syms = codes.map(txSym).filter(Boolean);
  if (!syms.length) return {};
  var url = 'https://qt.gtimg.cn/q=' + syms.join(',');
  for (var attempt = 0; attempt < 3; attempt++) {
    try {
      var r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      var s = decodeGBK(await r.arrayBuffer());
      var out = {};
      s.split(';').forEach(function (line) {
        var eq = line.indexOf('=');
        if (eq < 0) return;
        var sym = line.slice(0, eq).trim().replace(/^v_/, '');
        var f = line.slice(eq + 1).replace(/^"|"$/g, '').split('~');
        if (f.length < 35) return;
        var dt = f[30] || '';
        if (dt.length < 8) return;
        var c = +f[3], prev = +f[4], o = +f[5], v = +f[6], hi = +f[33], lo = +f[34];
        // 2026-12-11 门禁：成交量必须是有效数值。旧版缺量时写出 5 字段 bar，
        // 下游 features.js 的 5 日均值被 undefined 污染成 NaN，埋伏池连续 5 天静默 0 信号。
        if (!(c > 0 && prev > 0 && o > 0 && hi > 0 && lo > 0 && hi >= lo)) return;
        if (!(typeof v === 'number' && isFinite(v) && v >= 0)) return;
        // code = 6位.SH/SZ/BJ
        var code = sym.slice(2) + '.' + (sym.slice(0, 2).toUpperCase() === 'SH' ? 'SH' : sym.slice(0, 2).toUpperCase() === 'SZ' ? 'SZ' : 'BJ');
        out[code] = { date: dt.slice(0, 4) + '-' + dt.slice(4, 6) + '-' + dt.slice(6, 8),
          o: o, c: c, h: hi, l: lo, v: v, prev: prev };
      });
      return out;
    } catch (e) {
      if (attempt === 2) return {};
      await sleep(400 * (attempt + 1));
    }
  }
  return {};
}

function main() {
  args();
  /* 收盘门禁（2026-12-09 新增）：实时接口在盘中返回的是未收盘价，
     若此时追加会把日内价当成当日收盘写进后复权序列，污染所有回测。
     工作日 15:05 之前只允许 --dry；确需调试可显式 --force（留痕在控制台）。 */
  var bj = new Date(Date.now() + 8 * 3600000);
  var wd = bj.getUTCDay(), mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  var stamp = bj.getUTCFullYear() + '-' + String(bj.getUTCMonth() + 1).padStart(2, '0') + '-'
    + String(bj.getUTCDate()).padStart(2, '0') + ' ' + String(bj.getUTCHours()).padStart(2, '0')
    + ':' + String(bj.getUTCMinutes()).padStart(2, '0');
  if (!DRY && !FORCE && wd >= 1 && wd <= 5 && mins < 15 * 60 + 5) {
    console.error('[update-live] 北京时间 ' + stamp + ' 尚未到收盘 15:05，拒绝把盘中价写成当日收盘 bar。'
      + '请用 --dry 观察，或收盘后重跑；调试可 --force。');
    process.exit(2);
  }
  if (FORCE) console.warn('[update-live] ⚠ 使用 --force：可能在盘中写入未收盘 bar，仅限调试。');
  var files = PARTS.concat(fs.existsSync(ETF_PART) ? [ETF_PART] : []);
  var parts = files.map(function (f) { return { f: f, d: loadPart(f) }; }).filter(function (x) { return x.d && x.d.codes; });
  if (!parts.length) { console.error('[update-live] 未找到 ohlc_v2 分片'); process.exit(1); }
  var codeMap = {};
  parts.forEach(function (x) {
    Object.keys(x.d.codes).forEach(function (c) { codeMap[c] = { part: x, rec: x.d.codes[c] }; });
  });
  var codes = Object.keys(codeMap).filter(function (c) { return !!txSym(c); });
  var oldAsOf = parts.reduce(function (m, x) { return x.d.asOf > m ? x.d.asOf : m; }, '');
  console.log('[update-live] 分片 %d · 标的 %d · 旧 asOf=%s · 批量 %d/批%s',
    parts.length, codes.length, oldAsOf, BATCH, DRY ? ' [DRY]' : '');

  var batches = [];
  for (var i = 0; i < codes.length; i += BATCH) batches.push(codes.slice(i, i + BATCH));
  var bi = 0, appended = 0, failed = 0, unchanged = 0, maxDate = '';

  async function worker() {
    while (true) {
      var k = bi++;
      if (k >= batches.length) return;
      var data = await fetchBatch(batches[k]);
      var keys = Object.keys(data);
      if (!keys.length) { failed += batches[k].length; continue; }
      keys.forEach(function (code) {
        var ent = codeMap[code];
        if (!ent) return;
        var bars = ent.rec.bars || [];
        var lastBar = bars[bars.length - 1];
        var lastDate = lastBar ? (lastBar[0] || lastBar.d) : '';
        var q = data[code];
        if (q.date <= lastDate) { unchanged++; if (lastDate > maxDate) maxDate = lastDate; return; }
        // 后复权换算：scale = 分片末尾后复权收盘 / 昨收
        var lastAdjClose = lastBar[2] != null ? lastBar[2] : lastBar.c;
        if (!(lastAdjClose > 0)) { failed++; return; }
        var scale = lastAdjClose / q.prev;
        var add = [q.date,
          +(q.o * scale).toFixed(4), +(q.c * scale).toFixed(4),
          +(q.h * scale).toFixed(4), +(q.l * scale).toFixed(4), q.v];
        if (!DRY) {
          ent.rec.bars = bars.concat([add]);
          ent.rec.last = q.date;
          // 同步 raw（保持数据源一致，避免下次全量 build 回退）
          var rf = path.join(RAW, code + '.json');
          if (fs.existsSync(rf)) {
            try {
              var raw = JSON.parse(fs.readFileSync(rf, 'utf8'));
              if (!(raw.bars || []).some(function (b) { return (b[0] || b.d) === q.date; })) {
                raw.bars = (raw.bars || []).concat([add]);
                fs.writeFileSync(rf, JSON.stringify(raw));
              }
            } catch (e) { /* raw 同步失败不影响分片 */ }
          }
        }
        appended++;
        if (q.date > maxDate) maxDate = q.date;
      });
      // 没返回的票计入失败（停牌/退市，保留旧数据）
      failed += batches[k].length - keys.length;
      console.log('  批次 %d/%d 完成 · 累计追加 %d', k + 1, batches.length, appended);
    }
  }

  (async function () {
    await Promise.all(Array.from({ length: CONC }, function () { return worker(); }));
    console.log('[update-live] 完成：追加 %d 根 · 无新数据 %d · 无行情/失败 %d · 新 asOf=%s',
      appended, unchanged, failed, maxDate || oldAsOf);
    if (!DRY && appended > 0) {
      parts.forEach(function (x) {
        var pAsOf = oldAsOf;
        Object.keys(x.d.codes).forEach(function (c) {
          var b = x.d.codes[c].bars;
          if (b && b.length) {
            var d = b[b.length - 1][0];
            x.d.codes[c].last = d;
            if (d > pAsOf) pAsOf = d;
          }
        });
        x.d.asOf = pAsOf;
        savePart(x.f, x.d);
      });
      if (fs.existsSync(META)) {
        try {
          var meta = JSON.parse(fs.readFileSync(META, 'utf8'));
          meta.asOf = maxDate || oldAsOf;
          meta.updatedAt = new Date().toISOString();
          fs.writeFileSync(META, JSON.stringify(meta, null, 1));
        } catch (e) { }
      }
      console.log('[update-live] 分片已覆盖写回（%d 片）', parts.length);
    }
  })().catch(function (e) { console.error('[update-live] FATAL', e.message); process.exit(1); });
}
main();
