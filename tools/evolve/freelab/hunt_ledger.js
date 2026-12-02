/*
 * tools/evolve/freelab/hunt_ledger.js · 模型搜索实验台账（去重 + 最优追踪）
 * ==============================================================================
 * 目的：让"大模型不断跑"变成可累积的搜索，而不是每轮重复撞同一堵墙。
 *   - 每条候选生成一个稳定的 rule 签名（when/unless/expect + 特征 + 阈值），
 *     同一签名永不重复提交给 LLM 做验证，避免浪费 token。
 *   - 记录每轮的验证结果（verdict / 距离通过的差距），供下一轮定向改进。
 *   - 追踪每个维度"最接近通过"的模型（fewest fails + 最高 Wilson 余量），
 *     作为"最优"候选持续刷新。
 *
 * 红线：只读/写 learn/evolve/freelab/hunt_ledger.jsonl 与 hunt_best.json；
 *       不碰 constitution / population / models.jsonl（候选仍由 freelab_llm 写入）。
 */
'use strict';
var fs = require('fs');
var path = require('path');

var ROOT = path.dirname(path.dirname(path.dirname(__dirname)));
var LAB = path.join(ROOT, 'learn', 'evolve', 'freelab');
var LEDGER = path.join(LAB, 'hunt_ledger.jsonl');
var BEST = path.join(LAB, 'hunt_best.json');

function loadJSONL(p) {
  try { return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(function (l) { return JSON.parse(l); }); }
  catch (e) { return []; }
}
function loadJSON(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; } }

/* 规则签名：结构+阈值归一，浮点保留2位，条件排序消除顺序差异。
   同一条规则无论名字怎么改，签名一致 → 视作已试过。 */
function ruleSig(m) {
  var rule = m.rule || {};
  function normCond(c) {
    var o = { f: c.f || '', op: c.op || '' };
    if (c.v !== undefined) o.v = +Number(c.v).toFixed(2);
    if (c.lo !== undefined) o.lo = +Number(c.lo).toFixed(2);
    if (c.hi !== undefined) o.hi = +Number(c.hi).toFixed(2);
    return JSON.stringify(o);
  }
  var when = (rule.when || []).map(normCond).sort();
  var unless = (rule.unless || []).map(normCond).sort();
  var nf = (m.newFeatures || []).map(function (n) { return n.name + '=' + (n.expr || ''); }).sort();
  var core = (m.horizon || 'day') + '|' + (rule.expect || 'up') + '|W[' + when.join(',') +
    ']|U[' + unless.join(',') + ']|F[' + nf.join(',') + ']';
  var crypto = require('crypto');
  return crypto.createHash('sha256').update(core).digest('hex').slice(0, 16);
}

/* 读取已试签名集合 */
function triedSignatures() {
  var set = {};
  loadJSONL(LEDGER).forEach(function (r) { if (r.sig) set[r.sig] = 1; });
  return set;
}

/* 追加一轮记录：entries=[{sig,horizon,name,status,...}] */
function append(entries) {
  fs.mkdirSync(LAB, { recursive: true });
  entries.forEach(function (e) {
    fs.appendFileSync(LEDGER, JSON.stringify(Object.assign({ at: new Date().toISOString() }, e)) + '\n');
  });
  return entries.length;
}

/* 从 verified JSON 提取每模型失败数，更新"最优"追踪。
   best.json 结构：{ month:{sig,name,fails,metrics,reason,at}, week:{...}, ... } */
function updateBest(verified) {
  var b = loadJSON(BEST, {});
  (verified.dimensions || []).forEach(function (d) {
    var key = d.key;
    (d.models || []).forEach(function (m) {
      // 2026-12-02 修：格式错误(REJECT, metrics=null) / 规则不合法 的候选不参与最优排名，
      // 否则「差1关(规则不合法)」会挤掉真正「差1关(覆盖率)」的模型，误导下一轮方向。
      if (!m.metrics || m.verdict === 'REJECT' ||
          (m.reason || '').indexOf('规则不合法') >= 0 ||
          (m.reason || '').indexOf('新特征:') >= 0) return;
      var fails = (m.reason || '').replace('未过门槛:', '').split('、').filter(function (x) { return x.trim(); });
      var nFails = m.verdict === 'PASSED' ? 0 : fails.length;
      var prev = b[key];
      var better = !prev || nFails < prev.fails ||
        (nFails === prev.fails && (m.metrics && m.metrics.netRet || -999) > (prev.metrics && prev.metrics.netRet || -999));
      if (better) {
        b[key] = { sig: m.sig || null, id: m.id, name: m.name, verdict: m.verdict,
          fails: nFails, reason: m.reason, metrics: m.metrics, at: new Date().toISOString() };
      }
    });
  });
  fs.mkdirSync(LAB, { recursive: true });
  fs.writeFileSync(BEST, JSON.stringify(b, null, 2) + '\n');
  return b;
}

/* 生成给 LLM 的"已试签名 + 最优差距"反馈文本，供下一轮定向改进 */
function feedbackText() {
  var tried = triedSignatures();
  var best = loadJSON(BEST, {});
  var lines = [];
  lines.push('【搜索台账】历史已试规则签名 ' + Object.keys(tried).length + ' 条（这些结构已被验证过，禁止原样重提）。');
  var dims = { month: '月线', week: '周线', day: '日线', intradayT0: '日内T0' };
  Object.keys(dims).forEach(function (k) {
    var b = best[k];
    if (!b) { lines.push('- ' + dims[k] + '：尚无候选，请大胆提出。'); return; }
    var mm = b.metrics || {};
    // 日内在长历史样本无 ETF：netRet=null 且 fails=5 是数据缺口不是模型失败；如实注明避免误导。
    var dataGap = (k === 'intradayT0' && mm.netRet === null && b.fails >= 4);
    if (dataGap) {
      lines.push('- ' + dims[k] + '：长历史样本无任何 T0 ETF 数据（基线 n=0），'
        + '当前候选无法结算——这是数据缺口不是模型失败。请继续提出日内 T+0 逻辑，'
        + '但注意模型只在短历史 911 个真实 T0 样本上有意义，不要编造长历史结论。');
      return;
    }
    if (b.fails === 0) {
      lines.push('- ' + dims[k] + '：已有通过模型「' + (b.name || b.id) + '」（五关全过），'
        + '本维度无需再提同类；若要提，必须是结构性不同的新方向（如不同市场状态/不同特征族）。');
      return;
    }
    lines.push('- ' + dims[k] + '：当前最优「' + (b.name || b.id) + '」差 ' + b.fails +
      ' 关（' + b.reason + '），净收益=' + mm.netRet + '% t=' + mm.tStat +
      ' 覆盖=' + mm.coverage + '% Wilson=' + mm.wilsonLower + '。请针对这 ' + b.fails +
      ' 关做结构性改进，不要重提同类规则。');
  });
  return lines.join('\n');
}

module.exports = {
  ruleSig: ruleSig, triedSignatures: triedSignatures, append: append,
  updateBest: updateBest, feedbackText: feedbackText, LEDGER: LEDGER, BEST: BEST
};

/* CLI：供 hunt_round.py 调用
   node hunt_ledger.js --sigs                    → {"sigs":[...]}
   node hunt_ledger.js --sig '<model JSON>'      → {"sig":"..."}
   node hunt_ledger.js --feedback                → 纯文本反馈
   node hunt_ledger.js --append '<entries JSON>' → {"added":n}
   node hunt_ledger.js --update-best '<verified JSON>' → best 对象 */
if (require.main === module) {
  var a = process.argv.slice(2);
  if (a[0] === '--sigs') {
    console.log(JSON.stringify({ sigs: Object.keys(triedSignatures()) }));
  } else if (a[0] === '--sig') {
    try { console.log(JSON.stringify({ sig: ruleSig(JSON.parse(a[1])) })); }
    catch (e) { console.log(JSON.stringify({ sig: null, error: e.message })); }
  } else if (a[0] === '--feedback') {
    console.log(feedbackText());
  } else if (a[0] === '--append') {
    try { console.log(JSON.stringify({ added: append(JSON.parse(a[1])) })); }
    catch (e) { console.log(JSON.stringify({ added: 0, error: e.message })); }
  } else if (a[0] === '--update-best') {
    try { console.log(JSON.stringify(updateBest(JSON.parse(a[1])))); }
    catch (e) { console.log(JSON.stringify({ error: e.message })); }
  } else {
    console.log('用法: --sigs | --sig <json> | --feedback | --append <json> | --update-best <json>');
  }
}
