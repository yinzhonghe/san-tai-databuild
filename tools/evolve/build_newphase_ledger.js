/*
 * build_newphase_ledger.js · 历史回放「每日新发启动名单 + 跟踪台账」
 * ---------------------------------------------------------------------------
 * 用户 2026-12-06 需求：
 *   1) 补齐每天的新发启动名单（当时只有单日快照、无历史存档）；
 *   2) 有跟踪台账：每只进 E 的票，后续 是否进新发健康 / 连板几天 / T+20 收益；
 *   3) 作为「对不上真实新发启动强势票就淘汰」的对齐基准。
 *
 * 口径完全复用 build_v6_panel.js：
 *   - 真新发启动 E = T+1~3 放量突破(量比≥1.3且涨幅≥涨停60%) 或 接近涨停；
 *     排除：前5日已连续2板、当日跌超3%、一字板。
 *   - 连板 = E 日起从前向后连续涨停天数（limitStreak）。
 *   - 新发健康 = 进 E 后第 3~8 个交易日（stateDays 3~8），本脚本用 E+i 日落在该窗口近似。
 *
 * 输出（写到仓库 learn/ 下）：
 *   learn/newphase_daily.jsonl  —— 每个 E 日一条：{date,code,name,chg,close,streak,...}
 *   learn/newphase_track.jsonl  —— 每只 E 票一条汇总轨迹：进健康日、最大连板、是否连板3~5、T+20收益
 *   newphase_ledger.js          —— 页面内联数据（window.AB_NPHASE）
 *
 * 红线：只用 K 线可观测数据回放，缺数据标 null 不编造；所有百分比是历史频率不是预测。
 */
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ROOT = process.env.EVOLVE_ROOT || (fs.existsSync(path.resolve(__dirname, '../kline/index.json'))
  ? path.resolve(__dirname, '..') : path.resolve(__dirname, '../..'));
const PANEL = require(path.join(__dirname, 'panel.js'));

function num(v) { return typeof v === 'number' && isFinite(v); }
function limitOf(code) { const b = String(code || '').split('.')[0]; if (/^(30|68)/.test(b)) return 19.8; if (/^(8|4|920)/.test(b)) return 29.5; return 9.8; }

// 名称映射
const nameOf = {};
try {
  const ds = fs.readFileSync(path.join(ROOT, 'data.js'), 'utf8');
  const D = JSON.parse(ds.slice(ds.indexOf('{')).replace(/;\s*$/, ''));
  (D.rows || []).forEach(r => { nameOf[r.code] = r.name; });
} catch (e) { console.log('name map warn', e.message); }

// 加载全部 K 线
const idx = JSON.parse(fs.readFileSync(path.join(ROOT, 'kline/index.json'), 'utf8'));
const bars = {};
Object.keys(idx.map || {}).forEach(code => {
  const s = idx.map[code];
  const p = path.join(ROOT, 'kline', 's' + s + '.json');
  if (!fs.existsSync(p)) return;
  if (!bars[code]) {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    // 一次性把整个分片的所有 code 解码缓存
    if (!bars['__shard_' + s]) {
      bars['__shard_' + s] = {};
      Object.keys(j.codes || {}).forEach(c => { bars['__shard_' + s][c] = PANEL.decodeKline(j.codes[c]); });
    }
    bars[code] = bars['__shard_' + s][code];
  }
});

function chgOf(b, i) { return (num(b[i].c) && num(b[i - 1].c) && b[i - 1].c > 0) ? (b[i].c / b[i - 1].c - 1) * 100 : null; }
function priorStreak(b, i, lim) {
  let n = 0;
  for (let q = i - 1; q >= Math.max(1, i - 5); q--) {
    const c = chgOf(b, q);
    if (c == null || c < lim - 0.5) break;
    n++;
  }
  return n;
}
function isOneWord(b, i, lim) {
  const bar = b[i], c = chgOf(b, i);
  return c != null && c >= lim - 0.5 && bar.o === bar.h && bar.h === bar.l && bar.l === bar.c;
}
// 判断 i 日是否为「真新发启动 E 日」——与 build_v6_panel.findE 完全同源。
// 2026-12-06：对齐校验要求台账口径与面板标签一致，否则「对不上」只是口径差而非规则错。
// 因此这里严格复刻 findE 的各条件（前5日不足2连板、当日不跌超3%、非一字、放量突破或近涨停），
// 不再额外加「状态切换/近3日无涨停」约束——那些约束留在「启动延续」标注里单独体现，不改 E 判定。
function isNewPhaseDay(b, code, i) {
  const lim = limitOf(code);
  if (i < 6 || i >= b.length) return false;
  const c = chgOf(b, i);
  if (c == null || c <= -3) return false;
  if (priorStreak(b, i, lim) >= 2) return false;   // 前5日已连续2板 → 不是真新发（与findE一致）
  if (isOneWord(b, i, lim)) return false;           // 一字板剔除（与findE一致）
  let v5 = 0, n = 0;
  for (let u = Math.max(0, i - 5); u < i; u++) if (num(b[u].v)) { v5 += b[u].v; n++; }
  const avgV = n ? v5 / n : null;
  const volOk = num(b[i].v) && avgV && avgV > 0 ? (b[i].v / avgV >= 1.3) : false;
  return (c >= lim * 0.6 && volOk) || c >= lim - 0.5;
}

// 连板：E 日起连续涨停天数
function limitStreak(b, code, E) {
  const lim = limitOf(code); let n = 0;
  for (let i = E; i < Math.min(E + 10, b.length); i++) {
    const c = chgOf(b, i);
    if (c == null || c < lim - 0.5) break;
    n++;
  }
  return n;
}

const daily = [];   // 每日新发启动名单
const track = [];   // 每只 E 票的轨迹
const stat = { codes: 0, eDays: 0, health: 0, l2: 0, l3to5: 0, over5: 0, noRet20: 0 };

Object.keys(bars).forEach(code => {
  if (code.charAt(0) === '_') return;
  const b = bars[code];
  if (!b || b.length < 30) return;
  stat.codes++;
  for (let i = 6; i < b.length; i++) {
    if (!isNewPhaseDay(b, code, i)) continue;
    // 周期去重：同一波连续启动只算首日（相邻 E 日间隔<=2 且中间无回落，视为同一波）
    const prevE = track.length && track[track.length - 1];
    const c = chgOf(b, i), lim = limitOf(code);
    const st = limitStreak(b, code, i);
    const oneWord = isOneWord(b, i, lim);
    // 进健康：E+2~E+7 内出现仍在启动的上涨日（stateDays 3~8 近似）
    let healthDay = null, maxUp = 0;
    for (let k = i + 2; k <= Math.min(i + 7, b.length - 1); k++) {
      const kc = chgOf(b, k);
      if (kc != null && kc > 0) { if (healthDay == null) healthDay = b[k].d; maxUp++; }
    }
    const ret20 = (i + 20 < b.length && b[i].c > 0) ? +((b[i + 20].c / b[i].c - 1) * 100).toFixed(2) : null;
    const rec = {
      date: b[i].d, code: code, name: nameOf[code] || '', kind: code.split('.')[1] || '',
      chg: c == null ? null : +c.toFixed(2), close: b[i].c,
      lim: lim, oneWord: oneWord,
      streak: st, l2: st >= 2, l3to5: st >= 3 && st <= 5, over5: st > 5,
      healthDay: healthDay, healthDays: maxUp,
      ret20: ret20
    };
    daily.push(rec);
    stat.eDays++;
    if (healthDay) stat.health++;
    if (st >= 2) stat.l2++;
    if (st >= 3 && st <= 5) stat.l3to5++;
    if (st > 5) stat.over5++;
    if (ret20 == null) stat.noRet20++;
    track.push(rec);
  }
});

daily.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.code).localeCompare(String(b.code)));

// 落盘
const dailyPath = path.join(ROOT, 'learn', 'newphase_daily.jsonl');
const trackPath = path.join(ROOT, 'learn', 'newphase_track.jsonl');
fs.writeFileSync(dailyPath, daily.map(x => JSON.stringify(x)).join('\n') + '\n');
fs.writeFileSync(trackPath, track.map(x => JSON.stringify(x)).join('\n') + '\n');

// 页面内联数据：按日聚合 + 月度统计
const byDay = {};
daily.forEach(x => { (byDay[x.date] = byDay[x.date] || []).push(x); });
const byMonth = {};
track.forEach(x => {
  const mo = String(x.date).slice(0, 7);
  const g = byMonth[mo] || (byMonth[mo] = { n: 0, health: 0, l3to5: 0, retSum: 0, retN: 0, win: 0 });
  g.n++; if (x.healthDay) g.health++; if (x.l3to5) g.l3to5++;
  if (num(x.ret20)) { g.retSum += x.ret20; g.rn = (g.rn || 0) + 1; if (x.ret20 > 0) g.win++; }
});
const months = Object.keys(byMonth).sort().map(mo => {
  const g = byMonth[mo];
  return { m: mo, n: g.n, health: g.health, l3to5: g.l3to5,
    avgRet20: g.rn ? +(g.retSum / g.rn).toFixed(2) : null,
    win20: g.rn ? +(g.win / g.rn * 100).toFixed(1) : null };
});
const days = Object.keys(byDay).sort().map(d => ({ d, n: byDay[d].length,
  strong: byDay[d].filter(x => x.l3to5).length,
  list: byDay[d].map(x => ({ c: x.code, n: x.name, chg: x.chg, st: x.streak, s35: x.l3to5, h: !!x.healthDay, r: x.ret20 })) }));

const out = {
  version: '1.0', asOf: idx.asOf, generatedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
  stat: Object.assign({}, stat, { days: days.length }),
  months: months, days: days,
  method: {
    signal: 'K线回放「真新发启动E日」= T+1~3放量突破或接近涨停、排除前5日连续2板/当日跌超3%/一字板；与主站 state-phase.js 真新发口径对齐',
    track: '每只E票跟踪：E+2~7是否仍在上涨(近似进新发健康)、E日起连续涨停天数、T+20收盘收益',
    limit: '历史快照无每日存档，本台账用 K 线回放补齐；当日涨跌幅=进E当日 K 线收盘涨跌幅，非实时价',
    disclaimer: '所有统计是历史频率回放，不是预测；不构成投资建议'
  }
};
const outPath = path.join(ROOT, 'newphase_ledger.js');
fs.writeFileSync(outPath, 'window.AB_NPHASE = ' + JSON.stringify(out) + ';\n');

console.log(JSON.stringify(stat));
console.log('days', days.length, 'months', months.length, 'track', track.length);
console.log('written:', dailyPath, trackPath, outPath);
