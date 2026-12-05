/*
 * 构建 v4 面板：给 panel_sample100k_m.jsonl 每行加 y.hitNew / y.eliteV4
 * hitNew = 真启动新发（T+1~3 放量突破/非一字涨停 + 前5日无连续2板 + 启动日不深跌）
 * eliteV4 = hitNew 且 启动日涨幅全市场前2% + 后续10日内上涨≥4天 + 单日最大跌幅≤3%
 * 只读 kline，输出到 D 盘新面板；保留全部既有 f 与 y 字段。
 */
'use strict';
var fs = require('fs'), path = require('path');
var SRC = 'C:/Users/36352/Desktop/三态看板/三态看盘-便携版-含对话-20261113f/三态看盘-便携版-含对话';
var PANEL = require(path.join(SRC, 'tools', 'evolve', 'panel.js'));
var KDIR = path.join(SRC, 'kline');
var IN = 'D:/WorkBuddyData/WorkBuddy/2026-12-01-16-31-57/panel_sample100k_m.jsonl';
var OUT = 'D:/WorkBuddyData/WorkBuddy/2026-12-01-16-31-57/panel_v4.jsonl';
function num(v) { return typeof v === 'number' && isFinite(v); }
function limitOf(code) { var b = String(code || '').split('.')[0]; if (/^(30|68)/.test(b)) return 19.8; if (/^(8|4|920)/.test(b)) return 29.5; return 9.8; }
var idx = JSON.parse(fs.readFileSync(path.join(KDIR, 'index.json'), 'utf8'));
var rows = fs.readFileSync(IN, 'utf8').split('\n').filter(Boolean).map(function (l) { return JSON.parse(l); });
var codes = {}; rows.forEach(function (r) { codes[r.code] = 1; });
var byShard = {};
Object.keys(idx.map || {}).forEach(function (c) { if (codes[c]) (byShard[idx.map[c]] = byShard[idx.map[c]] || []).push(c); });
var bars = {};
Object.keys(byShard).forEach(function (s) {
  var p = path.join(KDIR, 's' + s + '.json'); if (!fs.existsSync(p)) return;
  var j = JSON.parse(fs.readFileSync(p, 'utf8'));
  byShard[s].forEach(function (c) { if (j.codes && j.codes[c]) bars[c] = PANEL.decodeKline(j.codes[c]); });
});
// 全市场涨幅分位
var dateChg = {};
Object.keys(bars).forEach(function (c) {
  var b = bars[c];
  for (var i = 1; i < b.length; i++) {
    if (!num(b[i].c) || !num(b[i - 1].c) || b[i - 1].c <= 0) continue;
    (dateChg[b[i].d] = dateChg[b[i].d] || []).push((b[i].c / b[i - 1].c - 1) * 100);
  }
});
Object.keys(dateChg).forEach(function (d) { dateChg[d].sort(function (a, b) { return a - b; }); });
function chgRank(date, chg) { var a = dateChg[date]; if (!a || !a.length) return null; var lo = 0, hi = a.length; while (lo < hi) { var m = (lo + hi) >> 1; if (a[m] < chg) lo = m + 1; else hi = m; } return lo / a.length; }

function labelV4(b, code, t) {
  var lim = limitOf(code), E = -1, echg = 0;
  for (var dt = 1; dt <= 3; dt++) {
    var i = t + dt; if (i >= b.length) break;
    var cur = b[i], prev = b[i - 1];
    if (!num(cur.c) || !num(prev.c) || prev.c <= 0) continue;
    var chg = (cur.c / prev.c - 1) * 100;
    if (chg <= -3) continue;
    var streak = 0;
    for (var q = i - 1; q >= Math.max(1, i - 5); q--) {
      if (!num(b[q].c) || !num(b[q - 1].c) || b[q - 1].c <= 0) break;
      if ((b[q].c / b[q - 1].c - 1) * 100 >= lim - 0.5) streak++; else break;
    }
    if (streak >= 2) continue;
    var v5 = 0, n = 0;
    for (var u = Math.max(0, i - 5); u < i; u++) if (num(b[u].v)) { v5 += b[u].v; n++; }
    var avgV = n ? v5 / n : null;
    var volOk = num(cur.v) && num(avgV) && avgV > 0 ? (cur.v / avgV >= 1.3) : false;
    var oneWord = num(cur.o) && cur.o === cur.h && cur.h === cur.l && cur.l === cur.c && chg >= lim - 0.5;
    if (oneWord) continue;
    if ((chg >= lim * 0.6 && volOk) || chg >= lim - 0.5) { E = i; echg = chg; break; }
  }
  if (E < 0) return { hitNew: false, eliteV4: false };
  var rank = chgRank(b[E].d, echg);
  var upDays = 0, maxDn = 0;
  for (var j = E + 1; j < Math.min(b.length, E + 11); j++) {
    if (!num(b[j].c) || !num(b[j - 1].c) || b[j - 1].c <= 0) break;
    var ch = (b[j].c / b[j - 1].c - 1) * 100;
    maxDn = Math.min(maxDn, ch);
    if (ch > 0) upDays++;
    if (ch < -3) break;
  }
  var elite = rank != null && rank >= 0.98 && upDays >= 4 && maxDn >= -3;
  return { hitNew: true, eliteV4: elite, chgRank: rank, upDays: upDays, maxDn: +maxDn.toFixed(2), eDate: b[E].d };
}

var stat = { rows: rows.length, withBars: 0, hitNew: 0, eliteV4: 0, eliteRate: 0 };
var w = fs.createWriteStream(OUT, { encoding: 'utf8' }), buf = [];
for (var k = 0; k < rows.length; k++) {
  var r = rows[k], b = bars[r.code];
  if (b) {
    var t = -1;
    for (var q = b.length - 1; q >= 0; q--) { if (b[q].d === r.date) { t = q; break; } }
    if (t >= 1 && t + 13 < b.length) {
      stat.withBars++;
      var L = labelV4(b, r.code, t);
      r.y.hitNew = L.hitNew; r.y.eliteV4 = L.eliteV4;
      r.y.chgRank = L.chgRank == null ? null : +L.chgRank.toFixed(4);
      r.y.upDays = L.upDays || 0; r.y.maxDn = L.maxDn == null ? null : L.maxDn; r.y.eDate = L.eDate || null;
      if (L.hitNew) stat.hitNew++;
      if (L.eliteV4) stat.eliteV4++;
    }
  }
  buf.push(JSON.stringify(r));
  if (buf.length >= 2000) { w.write(buf.join('\n') + '\n'); buf = []; }
}
if (buf.length) w.write(buf.join('\n') + '\n');
w.end();
stat.eliteRate = +(stat.eliteV4 / stat.withBars * 100).toFixed(3);
setTimeout(function () { console.log(JSON.stringify({ out: OUT, stat: stat, bytes: fs.statSync(OUT).size }, null, 2)); }, 500);
