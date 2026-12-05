/*
 * 补月线标签：给 panel_sample100k.jsonl 每行加 y.sigRet20 / y.ret20
 * 原因：宪法 primaryHorizon=month(T+20)，但面板/结算器只有 sigRet3，月维从未有过实测。
 * 只读 kline，不修改任何既有文件；输出新面板到 D 盘。
 */
'use strict';
var fs = require('fs');
var path = require('path');
var SRC = 'C:/Users/36352/Desktop/三态看板/三态看盘-便携版-含对话-20261113f/三态看盘-便携版-含对话';
var PANEL = require(path.join(SRC, 'tools', 'evolve', 'panel.js'));
var IN = path.join(SRC, 'learn', 'evolve', 'panel_sample100k.jsonl');
var KDIR = path.join(SRC, 'kline');
var OUT = 'D:/WorkBuddyData/WorkBuddy/2026-12-01-16-31-57/panel_sample100k_m.jsonl';

var idx = JSON.parse(fs.readFileSync(path.join(KDIR, 'index.json'), 'utf8'));
var lines = fs.readFileSync(IN, 'utf8').split('\n').filter(Boolean);
var rows = new Array(lines.length);
var codeSet = {};
for (var i = 0; i < lines.length; i++) {
  var r = JSON.parse(lines[i]);
  rows[i] = r;
  codeSet[r.code] = 1;
}
var byShard = {};
Object.keys(idx.map || {}).forEach(function (c) {
  if (!codeSet[c]) return;
  var s = idx.map[c];
  (byShard[s] = byShard[s] || []).push(c);
});
var bars = {};
Object.keys(byShard).forEach(function (s) {
  var p = path.join(KDIR, 's' + s + '.json');
  if (!fs.existsSync(p)) return;
  var j = JSON.parse(fs.readFileSync(p, 'utf8'));
  byShard[s].forEach(function (c) {
    if (j.codes && j.codes[c]) bars[c] = PANEL.decodeKline(j.codes[c]);
  });
});

var added = 0, skipped = 0, noBars = 0;
var w = fs.createWriteStream(OUT, { encoding: 'utf8' });
var buf = [];
for (var k = 0; k < rows.length; k++) {
  var row = rows[k];
  var b = bars[row.code];
  if (!b) { noBars++; buf.push(JSON.stringify(row)); }
  else {
    var t = -1;
    for (var q = b.length - 1; q >= 0; q--) { if (b[q].d === row.date) { t = q; break; } }
    if (t >= 0 && t + 20 < b.length && b[t].c > 0 && b[t + 20].c > 0) {
      row.y.sigRet20 = +((b[t + 20].c / b[t].c - 1) * 100).toFixed(3);
      if (row.y.entry > 0) row.y.ret20 = +((b[t + 20].c / row.y.entry - 1) * 100).toFixed(3);
      added++;
    } else skipped++;
    buf.push(JSON.stringify(row));
  }
  if (buf.length >= 2000) { w.write(buf.join('\n') + '\n'); buf = []; }
}
if (buf.length) w.write(buf.join('\n') + '\n');
w.end();
setTimeout(function () {
  console.log(JSON.stringify({ out: OUT, rows: rows.length, added: added, skippedNoFuture20: skipped, noBars: noBars, bytes: fs.statSync(OUT).size }, null, 2));
}, 500);
