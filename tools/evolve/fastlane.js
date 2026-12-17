/*
 * tools/evolve/fastlane.js · 证据包「多轮快跑」编排（对齐自由推演持续搜索逻辑）
 * ======================================================================
 * 背景：证据包原来每天只跑一代（智谱草图→注入→验证），太慢；且云端 dispatch
 *       每天空跑 gen1、状态从不落盘（git diff --quiet 判空 bug），日志停在 12-02。
 * 本脚本把「一代」压缩成可连续执行的一轮：
 *   ① 智谱基于历史台账（含上一轮真实验证反馈）提草图 → llm_candidates_v3.json
 *   ② 结构签名去重（不重复已试规则）→ 展开成 sketch_variant 注入种群
 *   ③ generation() 真金白银验证（kernel 硬门槛 + settle 信号级结算 + Elo）
 *   ④ 记账到 fastlane_log.jsonl：本轮改了什么/为什么/效果/下一步
 *
 * 红线：
 *   - 不改 constitution / 封印（先验封印，失效拒绝运行）
 *   - 不重复已试规则：结构签名（when/unless/expect + 特征 + 归一阈值）命中即跳过
 *   - 强势分/事后规律绝不混进收益预测；本脚本只用历史已结算证据
 *   - 小资金前提：低覆盖精准信号、可空仓、零冲击
 *   - 默认只跑 1 轮即停（每日例行训练的标准节奏，无需逐次授权；
 *     连续多轮 --rounds N / 改宪法 才需用户单独确认）
 *
 * 用法：
 *   node tools/evolve/fastlane.js                    # 跑 1 轮（默认）
 *   node tools/evolve/fastlane.js --rounds 3         # 显式连续 3 轮（需已获同意）
 *   node tools/evolve/fastlane.js --dry-run          # 只检查封印/状态/凭据，不调用
 *   node tools/evolve/fastlane.js --model glm-5.3-flash
 */
'use strict';
/* 2026-12-17 口径修复：宪法 v3.6+ target.metricMode=strongHit，裁判依赖 panel_v6 的
   y.limitStreak(strong35) 强势标签做 hitZ/近段命中判定。此前本脚本未显式设面板口径，
   process.env.EVOLVE_PANEL 缺省为空 → settle.panelPath 回落到 fast 面板（无 strong35
   标签）→ universeElite=0/hitZ=null → softJudge 100% REFUTED → 7760 条规则全 shadow、
   active 从 gen163(2026-12-06) 起永久归零。这里把默认口径固定为 v6（month/T+20 连板
   标签轨），与宪法 strongHit 一致；显式传 EVOLVE_PANEL 时仍尊重调用方。 */
if (!process.env.EVOLVE_PANEL) process.env.EVOLVE_PANEL = 'v6';
var fs = require('fs');
var path = require('path');
var cp = require('child_process');
var K = require('./kernel.js');
var P = require('./pop.js');

var ROOT = path.dirname(path.dirname(__dirname));
var EVO = path.join(ROOT, 'learn', 'evolve');
var LOG = path.join(EVO, 'fastlane_log.jsonl');
var CAND = path.join(EVO, 'llm_candidates_v3.json');
var LLM_PY = path.join(ROOT, 'github_ci', 'evolve_v3_llm.py');
var INJECT = path.join(ROOT, 'tools', 'evolve', 'inject_sketches.js');
var KEY_ENV_CANDIDATES = [
  'D:/WorkBuddyData/三态看板/2026-12-01/zhipu_key.env'
];

function stamp() { return new Date(Date.now() + 8 * 3600000).toISOString().replace('T', ' ').slice(0, 16); }
function loadJSON(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; } }
function text(p) { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return ''; } }
function arg(name, def) { var i = process.argv.indexOf(name); return i >= 0 ? (process.argv[i + 1] || def) : def; }
function has(name) { return process.argv.indexOf(name) >= 0; }

/* 凭据：本地 key.env 优先（不打印值），其次进程环境 */
function llmEnv() {
  var env = Object.assign({}, process.env);
  for (var i = 0; i < KEY_ENV_CANDIDATES.length; i++) {
    var f = KEY_ENV_CANDIDATES[i];
    if (!fs.existsSync(f)) continue;
    text(f).split('\n').forEach(function (line) {
      var s = (line || '').trim();
      if (!s || s.charAt(0) === '#') return;
      var k = s.indexOf('=');
      if (k < 1) return;
      var key = s.slice(0, k).trim(), val = s.slice(k + 1).trim().replace(/^["']|["']$/g, '');
      if (/^(LLM_API_KEY|LLM_API_BASE|LLM_MODELS)$/.test(key) && !env[key]) env[key] = val;
    });
    break;
  }
  return env;
}

/* 结构签名：与 inject_sketches 去重用同一套归一规则（特征+op+阈值2位，占位符保留） */
function sketchSig(sk) {
  var crypto = require('crypto');
  function norm(c) {
    var o = { f: c.f || '', op: c.op || '' };
    if (c.v !== undefined) o.v = (typeof c.v === 'number') ? +c.v.toFixed(2) : String(c.v);
    if (c.lo !== undefined) o.lo = (typeof c.lo === 'number') ? +c.lo.toFixed(2) : String(c.lo);
    if (c.hi !== undefined) o.hi = (typeof c.hi === 'number') ? +c.hi.toFixed(2) : String(c.hi);
    return JSON.stringify(o);
  }
  var when = (sk.when || []).map(norm).sort();
  var unless = (sk.unless || []).map(norm).sort();
  var nf = (sk.newFeatures || []).map(function (n) { return n.name + '=' + (n.expr || ''); }).sort();
  var core = (sk.expect || 'up') + '|W[' + when.join(',') + ']|U[' + unless.join(',') + ']|F[' + nf.join(',') + ']';
  return crypto.createHash('sha256').update(core).digest('hex').slice(0, 16);
}

function triedSigs() {
  var pop = loadJSON(path.join(EVO, 'population.json'), {});
  var set = {};
  (pop.rules || []).forEach(function (r) { set[sketchSig(r)] = 1; });
  text(LOG).split('\n').filter(Boolean).forEach(function (l) {
    try {
      var j = JSON.parse(l);
      (j.sigs || []).forEach(function (s) { set[s] = 1; });
    } catch (e) { /* skip */ }
  });
  return set;
}

function runSync(cmd, args, env, timeout) {
  var out = cp.spawnSync(cmd, args, {
    cwd: ROOT, encoding: 'utf8', timeout: timeout || 600000,
    env: env || process.env, maxBuffer: 20 * 1024 * 1024
  });
  if (out.error) throw out.error;
  if (out.status !== 0) throw new Error((out.stderr || out.stdout || '').slice(-800));
  return out.stdout || '';
}

function brief(gen, llmDoc, injected, sigs, round, ms) {
  var obj = (llmDoc && llmDoc.result) || {};
  return {
    at: stamp(), round: round, elapsedMin: +(ms / 60000).toFixed(1),
    model: llmDoc && llmDoc.model, usage: llmDoc && llmDoc.usage,
    panel: process.env.EVOLVE_PANEL || 'fast',
    sketches: (obj.sketches || []).length, injected: injected, sigs: sigs,
    generation: gen.generation, evaluated: gen.evaluated, active: gen.active,
    shadow: gen.shadow, trialTotal: gen.trialTotal,
    oneLine: obj.oneLine || '', weakestLink: obj.weakestLink || '',
    top: gen.top || [],
    note: '历史面板真实验证；active 为过六关的条数（v3.0.0 含强势票富集 eliteLift≥1.3）；未过不代表方向错，只代表当前证据不够'
  };
}

function main() {
  var dry = has('--dry-run');
  var rounds = Math.max(1, Math.min(20, parseInt(arg('--rounds', '1'), 10) || 1));
  var model = arg('--model', '');
  var seal = K.verifySeal();
  if (!seal.ok) { console.error('[fastlane] 拒绝：宪法封印失效（' + seal.reason + '）'); process.exit(1); }
  var env = llmEnv();
  if (!env.LLM_API_KEY) { console.error('[fastlane] 缺 LLM_API_KEY（key.env 与环境变量均未找到）'); process.exit(1); }
  var pop = loadJSON(path.join(EVO, 'population.json'), {});
  if (dry) {
    console.log(JSON.stringify({ dryRun: true, seal: seal, rounds: rounds,
      keyPresent: true, generation: pop.generation, rules: (pop.rules || []).length,
      triedSigCount: Object.keys(triedSigs()).length }, null, 2));
    return;
  }

  var chain = Promise.resolve();
  var round = 0;
  // 全局轮次：跨进程连续编号，白话日志里不会出现两次「第 1 轮」
  var base = 0;
  text(LOG).split('\n').filter(Boolean).forEach(function (l) {
    try { var j = JSON.parse(l); if (j.round > base) base = j.round; } catch (e) { /* skip */ }
  });
  function next() {
    round++;
    if (round > rounds) return Promise.resolve();
    var t0 = Date.now();
    var tried = triedSigs();
    console.log('\n===== 快跑第 ' + (base + round) + ' 轮（本批 ' + round + '/' + rounds + '） =====');

    // ① 智谱提草图（force：快跑不受每日1次闸限制，但 usage 逐轮记账）
    var llmArgs = [LLM_PY, '--force'];
    if (model) llmArgs.push('--model', model);
    return Promise.resolve().then(function () {
      var out = runSync('python', llmArgs, env, 600000);
      console.log(out.trim().split('\n').slice(0, 4).join('\n'));
      return out;
    }).then(function () {
      var doc = loadJSON(CAND, null);
      if (!doc || !doc.result || !Array.isArray(doc.result.sketches)) throw new Error('智谱未产出草图，本轮终止');
      // ② 结构去重：把已试签名的草图剔掉，避免烧 token 重跑同结构
      var fresh = [], dup = 0;
      (doc.result.sketches || []).forEach(function (sk) {
        var sig = sketchSig(sk);
        if (tried[sig]) { dup++; return; }
        tried[sig] = 1; fresh.push(sk);
      });
      doc.result.sketches = fresh;
      doc.result.dedupSkipped = dup;
      fs.writeFileSync(CAND, JSON.stringify(doc, null, 2) + '\n');
      console.log('[去重] 本轮新草图 ' + fresh.length + ' 条，剔除已试结构 ' + dup + ' 条');

      // ③ 注入 + 一代真实验证
      var injOut = runSync(process.execPath, [INJECT, '--per-sketch', '8'], env, 120000);
      var inj = {};
      try {
        // 注入脚本输出的是 pretty JSON（多行），取首个 { 到最后一个 } 整体解析，
        // 旧版按行取最后一段会得到单独的 '}'，导致注入数永远读成 0。
        var a = injOut.indexOf('{'), b = injOut.lastIndexOf('}');
        if (a >= 0 && b > a) inj = JSON.parse(injOut.slice(a, b + 1));
      } catch (e) { /* skip */ }
      console.log('[注入] ' + (inj.variantsInjected || 0) + ' 个变体；理由：' + (inj.note || '—'));

      return P.generation().then(function (gen) {
        var rec = brief(gen, doc, inj.variantsInjected || 0, fresh.map(sketchSig), base + round, Date.now() - t0);
        rec.dedupSkipped = dup;
        fs.mkdirSync(EVO, { recursive: true });
        fs.appendFileSync(LOG, JSON.stringify(rec) + '\n');
        console.log('[结果] gen' + gen.generation + '：评估 ' + gen.evaluated + ' 条 / 过六关 ' + gen.active +
          ' 条；耗时 ' + rec.elapsedMin + ' 分钟');
        if (rec.oneLine) console.log('[方向] ' + rec.oneLine);
        return next();
      });
    });
  }
  return chain.then(next).then(function () {
    console.log('\n[fastlane] 全部 ' + rounds + ' 轮完成，账本：' + path.relative(ROOT, LOG));
  }).catch(function (e) {
    console.error('[fastlane] 失败：' + (e && e.message || e));
    process.exit(1);
  });
}

if (require.main === module) main();
module.exports = { sketchSig: sketchSig, triedSigs: triedSigs, brief: brief };
