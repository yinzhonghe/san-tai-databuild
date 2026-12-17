/*
 * align_check.js · v3.5.0 「对不上真实新发启动强势票就淘汰」硬校验
 * ---------------------------------------------------------------------------
 * 用户 2026-12-06 总原则：
 *   提前埋伏 → 未来3日左右进新发启动 E → 进新发健康 → 连板3~5天。
 *   凡是跑出来的规则，若其「强势命中票」对不上新发启动台账里的真实强势票，一律淘汰。
 *
 * 台账来源：learn/newphase_track.jsonl（build_newphase_ledger.js 用 K 线回放的 E 日 + 连板轨迹）。
 * 校验逻辑：一条规则命中的样本里，被判为强(y.limitStreak 3~5)的票，须满足：
 *   ① 同 code 在台账中有 E 日 e，使得 e ∈ [信号日T+1, T+3]（提前埋伏后 3 日内真进新发启动）；
 *   ② 该 E 日记录的 streak 也在 3~5（台账确认连板3~5天）。
 * 命中强势票的「对上率」低于门槛 → 淘汰（REFUTED）。
 *
 * 这是独立硬校验，不进 when、不进结算指标、不能靠价量代理票凑数。
 */
'use strict';
var fs = require('fs'), path = require('path');
var ROOT = path.dirname(path.dirname(__dirname));
var TRACK = path.join(ROOT, 'learn', 'newphase_track.jsonl');

var _cache = null, _mtime = -1;
function loadTrack() {
  var st = null;
  try { st = fs.statSync(TRACK); } catch (e) { return null; }
  if (_cache && st.mtimeMs === _mtime) return _cache;
  var byCode = {};
  fs.readFileSync(TRACK, 'utf8').split('\n').forEach(function (line) {
    if (!line.trim()) return;
    var o; try { o = JSON.parse(line); } catch (e) { return; }
    (byCode[o.code] = byCode[o.code] || []).push(o);
  });
  _cache = byCode; _mtime = st.mtimeMs;
  return byCode;
}
function dayMs(d) { var t = Date.parse(d + 'T00:00:00+08:00'); return isFinite(t) ? t : NaN; }

/* 一条命中样本是否在台账中对齐到真实新发启动强势票。
   sample: {code, date, y:{limitStreak}}  strong: 是否已判为强势(3~5) */
function aligned(sample, strong) {
  if (!strong || !sample || !sample.code || !sample.date) return false;
  var byCode = loadTrack();
  if (!byCode) return false;   // 台账缺失 fail-closed
  var list = byCode[sample.code];
  if (!list || !list.length) return false;
  var t = dayMs(sample.date);
  if (!isFinite(t)) return false;
  for (var i = 0; i < list.length; i++) {
    var e = list[i];
    if (!(e.l3to5)) continue;                 // 台账里也必须是连板3~5天
    var et = dayMs(e.date);
    if (!isFinite(et)) continue;
    var dd = (et - t) / 86400000;
    if (dd >= 1 && dd <= 3) return true;      // 信号日后1~3日进新发启动 E
  }
  return false;
}

/* 批量校验：matched=规则命中且强势的样本数组 [{code,date,limitStreak}]。
   返回 {strongHits, alignedHits, alignRate, verdict}。 */
function check(samples, minRate) {
  var strongHits = 0, alignedHits = 0;
  (samples || []).forEach(function (s) {
    var st = s.limitStreak != null ? s.limitStreak : (s.y && s.y.limitStreak);
    var strong = st >= 3 && st <= 5;
    if (!strong) return;
    strongHits++;
    if (aligned(s, true)) alignedHits++;
  });
  var rate = strongHits ? +(alignedHits / strongHits).toFixed(4) : 0;
  var need = minRate == null ? 0.6 : minRate;
  return { strongHits: strongHits, alignedHits: alignedHits, alignRate: rate,
    verdict: strongHits === 0 ? 'NO_STRONG' : (rate >= need ? 'PASS' : 'REFUTED') };
}

module.exports = { aligned: aligned, check: check, loadTrack: loadTrack };
