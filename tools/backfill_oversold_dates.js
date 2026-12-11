// 回填 oversold_data.js 的进入时间字段与真实价格口径。
// 用于历史快照缺字段、或价格是后复权价时修复显示；新数据由 tools/final_pick.js 直接生成。
// 用法：node tools/backfill_oversold_dates.js <data.js路径> <输出路径>
// 口径与 final_pick.js 完全一致：跌≥45% + 曾翻倍 = 入池；池内反弹≥5% = 满足入场。
// 价格：drop/surge/rebound 是比例不动；px/entryTarget/stopPrice/ma 用未复权真实收盘重算。
const fs = require('fs');
const path = require('path');
const G = require('./fetch_gate');

const SRC = path.resolve(process.argv[2] || 'oversold_data.js');
const OUT = path.resolve(process.argv[3] || SRC);
const ENTRY_REBOUND = 5;

function txSymbol(code) {
  const m = code.match(/^(\d{6})\.(SH|SZ|BJ)$/);
  return ({ SH: 'sh', SZ: 'sz', BJ: 'bj' })[m[2]] + m[1];
}

function entryDates(arr) {
  const n = arr.length;
  if (n < 260) return { poolDate: '', readyDate: '', poolDays: 0, readyDays: 0 };
  const dt = arr.map(function (b) { return b[0]; });
  const cl = arr.map(function (b) { return +b[2]; }); // [date, open, close, ...]
  const inPool = new Array(n).fill(false);
  const ready = new Array(n).fill(false);
  for (let i = 249; i < n; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let j = i - 249; j <= i; j++) { if (cl[j] > hi) hi = cl[j]; if (cl[j] < lo) lo = cl[j]; }
    if (!(hi > 0) || !(lo > 0)) continue;
    if (cl[i] / hi - 1 > -0.45 || hi / lo - 1 < 1) continue;
    inPool[i] = true;
    let lo20 = Infinity;
    for (let j = Math.max(0, i - 19); j <= i; j++) if (cl[j] < lo20) lo20 = cl[j];
    ready[i] = lo20 > 0 && cl[i] / lo20 - 1 >= ENTRY_REBOUND / 100;
  }
  function lastRunStart(flag) {
    let end = -1;
    for (let i = n - 1; i >= 0; i--) if (flag[i]) { end = i; break; }
    if (end < 0) return -1;
    let s = end;
    while (s > 0 && flag[s - 1]) s--;
    return s;
  }
  const ps = lastRunStart(inPool), rs = lastRunStart(ready);
  return {
    poolDate: ps >= 0 ? dt[ps] : '',
    readyDate: rs >= 0 ? dt[rs] : '',
    readyIdx: rs, poolIdx: ps,
    poolDays: ps >= 0 ? n - ps : 0,
    readyDays: rs >= 0 ? n - rs : 0
  };
}

(async function () {
  const s = fs.readFileSync(SRC, 'utf8');
  const m = s.match(/window\.AB_OVERSOLD\s*=\s*(\{[\s\S]*\});/);
  if (!m) throw new Error('未找到 AB_OVERSOLD 数据对象');
  const d = JSON.parse(m[1]);
  const asOf = d.date;
  console.log('快照日期', asOf, '标的', d.items.length);
  let ok = 0;
  for (const x of d.items) {
    // 后复权序列：算两个条件的连续满足日（比例口径，不受复权影响）
    let hit = null;
    for (const fq of ['hfq', 'qfq']) {
      const r = await G.txKline(txSymbol(x.code), { fq: fq, beg: '', end: asOf, n: 640, tries: 3 });
      if (!r) continue;
      const rows = r.rows.filter(function (b) { return b[0] <= asOf && +b[2] > 0; });
      if (rows.length >= 260) { hit = rows; break; }
    }
    // 未复权真实收盘：算现价/止损/入场目标/均线（页面显示用）
    let real = null;
    for (const fq of ['', 'qfq']) {
      const r = await G.txKline(txSymbol(x.code), { fq: fq, beg: '', end: asOf, n: 640, tries: 3 });
      if (!r) continue;
      const rows = r.rows.filter(function (b) { return b[0] <= asOf && +b[2] > 0; });
      if (rows.length >= 60) { real = rows; break; }
    }
    if (!hit) { console.log('  失败', x.code, x.name); continue; }
    const E = entryDates(hit);
    x.poolDate = E.poolDate; x.readyDate = E.readyDate;
    x.poolDays = E.poolDays; x.readyDays = E.readyDays;
    if (real) {
      const cl = real.map(function (b) { return +b[2]; });
      const px = cl[cl.length - 1];
      const lo20 = Math.min.apply(null, cl.slice(-20));
      const ma = function (k) { let s = 0; for (let i = cl.length - k; i < cl.length; i++) s += cl[i]; return s / k; };
      x.px = +px.toFixed(2);
      x.entryTarget = +(lo20 * (1 + ENTRY_REBOUND / 100)).toFixed(2);
      x.stopPrice = +(px * 0.92).toFixed(2);
      x.stopFromEntry = +(lo20 * 1.05 * 0.92).toFixed(2);
      x.ma20 = +ma(20).toFixed(2);
      x.ma60 = +ma(60).toFixed(2);
      x.priceBasis = 'real';
      // 信号日基准价：未复权真实收盘里 E.readyDate 那一根（按日期匹配，不用索引，避免序列错位）
      var sigReal = E.readyDate ? real.find(function (b) { return b[0] === E.readyDate && +b[2] > 0; }) : null;
      x.signalPx = (x.ready && sigReal) ? +(+sigReal[2]).toFixed(2) : null;
    }
    ok++;
    console.log(' ', x.code, x.name, '现价', x.px, '入池', E.poolDate || '—', '满足', E.readyDate || '—', '连续', E.readyDays);
  }
  const out = '/* 超跌反弹观察池 · 由 tools/final_pick.js 生成，勿手改 */\n'
    + 'window.AB_OVERSOLD = ' + JSON.stringify(d, null, 1) + ';\n';
  fs.writeFileSync(OUT, out);
  console.log('完成 %d/%d → %s', ok, d.items.length, OUT);
})().catch(function (e) { console.error(e); process.exit(1); });
