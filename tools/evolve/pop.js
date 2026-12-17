/*
 * tools/evolve/pop.js · 种群演化引擎（A/D/M3/M4/M5 定稿）
 * ==============================================================
 * AlphaZero 式闭环（本地实现，诚实标注为「统计演化」非围棋自对弈）：
 *   初始种群 = 六派/现有特征当人类种子 → 每代：
 *     1. Elo 排名（只作繁殖权重，绝不作采纳依据 M3）
 *     2. 交叉/变异：阈值扰动、特征替换、条件增删（自动，不花额度 D）
 *     3. 草图批量变体：骨架+占位符 → 30~50 变体（M4，禁止先看结果倒推）
 *     4. 裁判：kernel.hardGate + settle 信号级净收益 + softJudge（永不说"正确"）
 *     5. 存活者进活体池逐日考核；连续跑输退役；记录血缘
 *   久攻不下：连续3代全灭 → 现场课程（拆子问题/子空间，最多3轮 M2）
 *
 * 文件：learn/evolve/population.json（种群+Elo+血缘）、live_pool.json（活体池）
 * 用法：
 *   node tools/evolve/pop.js --init                    # 用人类种子初始化种群
 *   node tools/evolve/pop.js --generation              # 跑一代（本地裁判）
 *   node tools/evolve/pop.js --variants <sketch.json>  # 草图批量变体
 *   node tools/evolve/pop.js --status                  # 查看种群状态
 */
'use strict';
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var R = require('./rules.js');
var FEAT = require('./features.js');
var K = require('./kernel.js');
var S = require('./settle.js');
var EXPR = require('./expr.js');

var ROOT = path.dirname(path.dirname(__dirname));
var EVO = path.join(ROOT, 'learn', 'evolve');
var POP = path.join(EVO, 'population.json');
var LIVE = path.join(EVO, 'live_pool.json');
var CONST = path.join(EVO, 'constitution.json');
function loadJSON(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; } }
function saveJSON(p, o) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, 2) + '\n'); }
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function cons() { return loadJSON(CONST, {}); }
function today() { return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); }

/* 人类种子：六派/现有特征里「直觉上合理」的规则，仅作起点，不是答案 */
var HUMAN_SEEDS = [
  { id: 'seed_volSqueeze', desc: '[人类种子] 波动收缩+温和放量', when: [
    { f: 'volSqueeze20', op: '<', v: 0.9 }, { f: 'volRatio5', op: 'between', lo: 1.0, hi: 2.2 }],
    expect: 'up', deps: ['high', 'low', 'close', 'volume'], origin: 'human_seed' },
  { id: 'seed_pullback', desc: '[人类种子] 20日高点回撤5~15%+缩量', when: [
    { f: 'pullback20', op: 'between', lo: -15, hi: -5 }, { f: 'volSqueeze20', op: '<', v: 0.95 }],
    expect: 'up', deps: ['high', 'close'], origin: 'human_seed' },
  { id: 'seed_breakout', desc: '[人类种子] 逼近20日高点+量能温和', when: [
    { f: 'breakout20', op: 'between', lo: -3, hi: 0 }, { f: 'volRamp', op: '>', v: 1.05 }],
    expect: 'up', deps: ['high', 'close', 'volume'], origin: 'human_seed' },
  { id: 'seed_ma', desc: '[人类种子] 站在60日线上方+短期回踩', when: [
    { f: 'maGap60', op: '>', v: 0 }, { f: 'maGap20', op: 'between', lo: -2, hi: 1 }],
    expect: 'up', deps: ['close'], origin: 'human_seed' }
];

function init() {
  var elo = (cons().elo || {});
  var pop = { version: '2.0', bornAt: today(), generation: 0,
    rules: HUMAN_SEEDS.map(function (r) {
      return Object.assign({}, r, { status: 'seed', elo: elo.initialRating || 1500,
        bornGen: 0, parentIds: [], lineage: [], hash: null });
    }),
    history: [], trialTotal: 0 };
  saveJSON(POP, pop);
  return pop;
}

/* 交叉/变异：从存活者生成新候选（自动，不调 LLM） */
function mutate(parents, n) {
  var allFeats = Object.keys(FEAT.META);
  var ops = ['>', '<', 'between'];
  var out = [];
  var seed = parents.length ? parents : HUMAN_SEEDS;
  for (var i = 0; i < n; i++) {
    var p = seed[Math.floor(Math.random() * seed.length)];
    var conds = (p.when || []).map(function (c) { return Object.assign({}, c); });
    var opType = ['threshold', 'feature', 'drop', 'add'][Math.floor(Math.random() * 4)];
    var mutated = false;
    if (conds.length && opType === 'threshold' && isNum(conds[0].v)) {
      var jitter = 1 + (Math.random() - 0.5) * 0.3;
      conds[0].v = +(conds[0].v * jitter).toFixed(3); mutated = true;
    } else if (conds.length && opType === 'feature') {
      var idx = Math.floor(Math.random() * conds.length);
      var f2 = allFeats[Math.floor(Math.random() * allFeats.length)];
      if (f2 !== conds[idx].f) { conds[idx].f = f2; conds[idx].op = ops[Math.floor(Math.random() * ops.length)];
        if (conds[idx].op === 'between') { conds[idx].lo = -5; conds[idx].hi = 5; delete conds[idx].v; }
        else { conds[idx].v = 0; delete conds[idx].lo; delete conds[idx].hi; }
        mutated = true; }
    } else if (conds.length > 1 && opType === 'drop') {
      conds.splice(Math.floor(Math.random() * conds.length), 1); mutated = true;
    } else if (opType === 'add') {
      var nf = allFeats[Math.floor(Math.random() * allFeats.length)];
      conds.push({ f: nf, op: '>', v: 0 }); mutated = true;
    }
    // [CHANGED] between 条件没有 v 字段，直接扰动 v 会产生 NaN 阈值并持续产出无效候选；按 op 分别扰动。
    // 2026-12-05 修复：注入的规则偶有未展开占位符(v='@P5'，字符串)，(c0.v||0)+random 会拼成字符串
    // 再调 toFixed 抛错，整代中断。这里只扰动真数值；非数值给合法默认阈值，绝不让脏进 population。
    if (!mutated && conds.length) {
      var c0 = conds[0];
      if (c0.op === 'between') {
        c0.lo = +( (isNum(c0.lo) ? c0.lo : 0) + (Math.random() - 0.5)).toFixed(3);
        c0.hi = +( (isNum(c0.hi) ? c0.hi : 5) + (Math.random() - 0.5)).toFixed(3);
      } else {
        c0.v = +( (isNum(c0.v) ? c0.v : 0) + (Math.random() - 0.5)).toFixed(3);
      }
      mutated = true;
    }
    if (!conds.length) conds = [{ f: 'ret5', op: '>', v: 0 }];
    out.push({ id: 'mut_g' + today().replace(/-/g, '') + '_' + i + '_' + Math.random().toString(36).slice(2, 6),
      desc: '[变异] ' + (p.desc || p.id), when: conds, expect: 'up',
      deps: p.deps || [], origin: 'mutation',
      parentIds: [p.id], lineage: (p.lineage || []).concat([p.id]) });
  }
  return out;
}

/* 草图批量变体（M4）：骨架带占位符 {f:..., op:'>', v:'@P1'} → 阈值网格展开 30~50 个
   红线：变体在 kernel 之前生成，绝不看结算结果倒推条件。
   2026-12-05 严重修复：旧版把「任一侧是字符串」的 between 整条覆盖成 g*5±2.5，
   导致智谱写的 breakout20 between(0,@P1)（创新高未涨停带）被展开成 -12.5~-7.5，
   方向完全相反还消耗了一整轮验证。现改为：
     ① between 作为「整段」展开，按特征给语义合理的带（量比不能是负数、突破带贴 0 等）；
     ② 单个阈值 v 也按特征给网格；
     ③ 核心条件（第一个 when）放在最内层，快跑每条只取前 8 个变体时也能扫到主方向。 */
function expandSketch(sketch) {
  var out = [];
  var placeholders = [];
  var genericGrid = sketch.grid || [-2, -1, -0.5, -0.25, 0, 0.25, 0.5, 1, 2];
  /* 第125轮修复：智谱在 verifyNeed 里写「@P1∈[3,8]」这类显式阈值域，旧展开器完全无视，
     一律用硬编码网格——模型给的搜索域从未生效。现在解析并按 5 档（含端点）展开。 */
  var explicit = {};
  (function () {
    var txt = [sketch.verifyNeed, sketch.basis, sketch.desc].filter(Boolean).join(' ');
    var re = /@P(\d+)\s*(?:∈|=|in)\s*\[\s*(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*\]/g;
    var m;
    while ((m = re.exec(txt))) {
      var lo = +m[2], hi = +m[3];
      if (!(hi > lo)) continue;
      var arr = [];
      for (var i = 0; i < 5; i++) arr.push(+(lo + (hi - lo) * i / 4).toFixed(4));
      explicit['@P' + m[1]] = arr;
    }
  })();
  var VAL_GRID = {
    volRatio5: [1, 1.2, 1.5, 2, 0.8, 2.5], volRamp: [1, 1.05, 1.1, 1.2, 0.9, 0.8],
    volSqueeze20: [0.8, 0.9, 0.95, 1, 1.05, 1.1], volSqueeze60: [0.8, 0.9, 0.95, 1, 1.05, 1.1],
    breakout20: [0, 0.25, 0.5, 1, 2, -1, -3], maGap20: [0, 2, 5, -2, -5, 8],
    maGap60: [0, 2, 5, 8, 12, -2, -5], pullback20: [-3, -5, -8, -12, -1, 0, -15],
    ret5: [0, 2, 5, -2, -5, 8], ret20: [0, 5, 10, -5, -10, 20], ret60: [0, 10, 20, -5, -10, 30],
    closePos: [0.7, 0.8, 0.9, 1, 0.5, 0], bodyRatio: [0.2, 0.5, 0.8, 1, 1.5, 0],
    consecDown: [0, 1, 2, 3, -1], streakLimit: [0, 1, 2],
    pvrDiv: [-5, -2, 0, 2, 5, -10], rsSlope: [0, 2, 5, -2, -5], rsSlope20: [0, 2, 5, -2, -5],
    amtTrend: [0, 2, 5, 10, -2, -5], gapPct: [0, 1, 2, -1, -2],
    main5: [0, 0.5, 1, 2, -1], superRatio5: [0, 0.1, 0.3, 0.5, -0.1],
    accel: [0, 0.2, 0.5, 1, -0.2], mainPctT: [0, 2, 5, 10, -2],
    /* 2026-12-05 第123轮补：智谱常用动态新特征。旧版未登记→落到通用对称网格，
       between(sqzFire) 展开出 -3.75~-2.5 这种恒空带，18/40 变体 n=0 白烧。 */
    momAccel: [-2, -1, -0.5, 0, 0.25, 0.5, 1], nhighNoLim: [-2, -1, -0.5, 0],
    sqzFire: [0.5, 1, 1.5, 2, 2.5, 3], sqVolPop: [1, 2, 3, 5, 8],
    maConverge: [0, 1, 2, -1, -2, 3], revBody: [0.2, 0.5, 0.8, 1, 1.5], pvrFix: [-2.5, 0, 1.25, 3.75]
  };
  var BAND_GRID = {
    breakout20: [[0, 0.25], [0, 0.5], [0, 1], [0, 2], [-1, 0], [-3, 0], [-5, 0]],
    maGap60: [[0, 5], [2, 8], [0, 10], [5, 15], [-2, 2], [0, 3]],
    maGap20: [[0, 3], [2, 5], [-2, 2], [-5, 0], [0, 8]],
    volRatio5: [[1, 1.5], [1, 2], [1.2, 2.5], [0.8, 1.2], [1.5, 2.5]],
    volRamp: [[1, 1.2], [1.05, 1.5], [0.9, 1.1], [1.2, 2]],
    volSqueeze20: [[0.8, 0.95], [0.9, 1], [0.95, 1.05], [1, 1.1], [0.7, 0.9]],
    volSqueeze60: [[0.8, 0.95], [0.9, 1], [0.95, 1.05], [1, 1.1], [0.7, 0.9]],
    pullback20: [[-3, 0], [-5, -1], [-8, -3], [-12, -5], [-15, -8], [-2, 1]],
    ret5: [[-2, 2], [0, 5], [-5, 0], [2, 8], [-8, -2]],
    ret20: [[-5, 5], [0, 10], [5, 20], [-10, 0], [-20, -5]],
    ret60: [[-5, 10], [0, 20], [10, 30], [-10, 0]],
    pvrDiv: [[-10, -5], [-5, -2], [-2, 0], [0, 2], [2, 5]],
    rsSlope: [[-2, 0], [0, 2], [2, 5], [-5, -2]], rsSlope20: [[-2, 0], [0, 2], [2, 5], [-5, -2]],
    amtTrend: [[-2, 0], [0, 2], [2, 5], [5, 10], [-5, -2]],
    closePos: [[0.7, 0.9], [0.8, 1], [0.5, 0.8], [0.9, 1.1]],
    bodyRatio: [[0.2, 0.5], [0.5, 0.8], [0.8, 1.2], [0, 0.3]],
    gapPct: [[0, 2], [0, 1], [-1, 0], [-2, 0]], consecDown: [[0, 1], [1, 2], [2, 3], [0, 2]],
    accel: [[0, 0.5], [0.2, 1], [0.5, 2], [-0.2, 0]], mainPctT: [[0, 2], [2, 5], [5, 10], [-2, 0]],
    sqzFire: [[0, 1], [0.5, 1.5], [1, 2], [1, 2.5], [0.5, 2], [1.5, 3]],
    sqVolPop: [[1, 2], [2, 3], [3, 5], [1, 3], [2, 5]],
    maConverge: [[0, 2], [-2, 0], [0, 5], [-5, 0]], revBody: [[0.2, 0.5], [0.5, 0.8], [0.8, 1.2], [0, 0.3]],
    pvrFix: [[-2.5, 1.25], [-1.25, 3.75], [0, 5], [-5, 0]]
  };

  function isPh(x) { return typeof x === 'string' && /^@P\d+$/.test(x); }
  function asNum(x) {
    if (typeof x === 'number' && isFinite(x)) return x;
    if (typeof x === 'string' && x.trim() !== '' && isFinite(+x)) return +x;
    return null;
  }
  function normConds(list) {
    return (list || []).map(function (c) {
      var n = Object.assign({}, c || {});
      ['v', 'lo', 'hi'].forEach(function (k) {
        if (typeof n[k] === 'string' && n[k] !== 'between' && isFinite(+n[k])) n[k] = +n[k];
      });
      return n;
    });
  }
  function gridFor(f) { return VAL_GRID[f] || genericGrid; }
  function bandFor(f) {
    if (BAND_GRID[f]) return BAND_GRID[f];
    return genericGrid.map(function (g) { return [+(g * 5 - 2.5).toFixed(3), +(g * 5 + 2.5).toFixed(3)]; });
  }
  /* 单侧占位符：固定侧必须原样保留，只展开占位符侧。
     第125轮血泪：智谱写 amtTrend between(2,@P2)（中高档放量非极端追高），
     旧版整段覆盖成 [-2,0]，方向完全反；sqzFire 也被展开成负带恒空。 */
  function sideValues(f, fixedSide, fixedVal) {
    var arr = [];
    bandFor(f).forEach(function (b) {
      if (fixedSide === 'lo' && b[0] >= fixedVal - 0.001) arr.push(b[1]);
      if (fixedSide === 'hi' && b[1] <= fixedVal + 0.001) arr.push(b[0]);
    });
    arr = Array.from(new Set(arr)).sort(function (a, b) { return a - b; });
    if (arr.length >= 2) return arr.slice(0, 6);
    return [1.5, 2, 3, 5, 8].map(function (k) {
      return +(fixedSide === 'lo' ? fixedVal * k : fixedVal / k).toFixed(4);
    });
  }
  function collect(list, section) {
    (list || []).forEach(function (c, i) {
      if (!c) return;
      if (isPh(c.v)) placeholders.push({ section: section, cond: i, mode: 'value', values: explicit[c.v] || gridFor(c.f) });
      if (c.op !== 'between') return;
      var loPh = isPh(c.lo), hiPh = isPh(c.hi);
      var loLegacy = c.lo === 'between', hiLegacy = c.hi === 'between';
      if (loPh && hiPh) {
        placeholders.push({ section: section, cond: i, mode: 'band', values: bandFor(c.f) });
      } else if (loPh || hiPh) {
        var phName = loPh ? c.lo : c.hi;
        var fixed = asNum(loPh ? c.hi : c.lo);
        var vals = explicit[phName] || (fixed !== null ? sideValues(c.f, loPh ? 'hi' : 'lo', fixed) : gridFor(c.f));
        placeholders.push({ section: section, cond: i, mode: loPh ? 'lo' : 'hi', values: vals });
      } else if (loLegacy || hiLegacy) {
        placeholders.push({ section: section, cond: i, mode: 'band', values: bandFor(c.f) });
      }
    });
  }
  var baseWhen = normConds(sketch.when), baseUnless = normConds(sketch.unless);
  collect(baseWhen, 'when');
  collect(baseUnless, 'unless');
  // 第一个 when 条件放最内层：快跑每条只取前 8 个变体时，主方向也能拿到多个阈值。
  placeholders.reverse();

  function valid(conds) {
    return conds.when.concat(conds.unless).every(function (c) {
      if (!c || c.op !== 'between') return true;
      var lo = asNum(c.lo), hi = asNum(c.hi);
      return lo !== null && hi !== null && lo < hi;
    });
  }
  function walk(k, conds) {
    if (k >= placeholders.length) {
      if (!valid(conds)) return;
      out.push(Object.assign({}, sketch, {
        id: sketch.id + '_v' + out.length,
        when: conds.when, unless: conds.unless, origin: 'sketch_variant',
        parentIds: sketch.parentIds || [], lineage: (sketch.lineage || []).concat([sketch.id])
      }));
      return;
    }
    var ph = placeholders[k];
    ph.values.forEach(function (x) {
      var c2 = { when: conds.when.map(function (c) { return Object.assign({}, c); }),
                 unless: conds.unless.map(function (c) { return Object.assign({}, c); }) };
      var target = c2[ph.section][ph.cond];
      if (ph.mode === 'band') { target.lo = x[0]; target.hi = x[1]; }
      else if (ph.mode === 'lo') target.lo = x;
      else if (ph.mode === 'hi') target.hi = x;
      else target.v = x;
      walk(k + 1, c2);
    });
  }
  walk(0, { when: baseWhen, unless: baseUnless });
  return out.slice(0, 50);
}

/* Elo 更新：只作繁殖权重（M3），绝不作采纳依据 */
function eloUpdate(ratingA, ratingB, scoreA) {
  var K = 32;
  var expectedA = 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
  return Math.round(ratingA + K * (scoreA - expectedA));
}

/* 2026-12-05 快跑缓存：同一批 --rounds N 内宪法封印/面板/规则条件都不变，
   老规则重复 settleStream 一遍要5~6分钟，20轮就是2小时。用 evalSig 复用上次结算结果；
   新变体、改过条件的规则、封印或面板变化都会强制重算。active 仍留在 evaluated 集合里，
   只是不再重复读盘——绝不改变「获胜者必须参与代际存活」的红线。 */
function evalSig(rule, c, seal) {
  var panel = S.panelPath();
  var st = null;
  try { st = fs.statSync(panel); } catch (e) { /* 缺面板时 sig 仍变化，强制重算 */ }
  /* 2026-12-05 教训：缓存键必须覆盖 hardGate 逻辑，不只是结算口径。
     kernel/rules/expr/features 任一改动都会改变 HARD_PASS 判定（如新特征门槛放宽），
     若 sig 不变，旧 HARD_REJECT 会一直复用，修复永假。 */
  var logicMtime = {};
  ['kernel.js', 'rules.js', 'expr.js', 'features.js'].forEach(function (fn) {
    try { logicMtime[fn] = fs.statSync(path.join(__dirname, fn)).mtimeMs; } catch (e) { logicMtime[fn] = 0; }
  });
  var payload = JSON.stringify({
    cond: { when: rule.when || [], unless: rule.unless || [], expect: rule.expect || '',
            newFeatures: rule.newFeatures || null },
    seal: seal && seal.hash ? seal.hash : seal,
    panel: path.basename(panel), mtime: st ? st.mtimeMs : 0,
    size: st ? st.size : 0,
    /* v3.4 bug 教训：horizon 不能只看环境变量，必须用 settle 实际结算口径。
       horizonOf()/retKeyOf() 一改（如 v6 连板面板判为 month/T+20），sig 自动失效重算，
       避免"结算逻辑已修、缓存仍复用旧 T+3 指标"的静默错误。 */
    settleHorizon: S.horizonOf ? S.horizonOf() : '',
    settleRetKey: S.retKeyOf ? S.retKeyOf() : '',
    horizon: process.env.EVOLVE_HORIZON || '',
    panelMode: process.env.EVOLVE_PANEL || '',
    benchmark: (c.target || {}).opportunityCost || null,
    logicMtime: logicMtime
  });
  return crypto.createHash('sha1').update(payload).digest('hex');
}

/* 一代演化：hard kernel → 结算 → soft judge → 存活/退役 → 血缘 → Elo
   populate 模式：不依赖 LLM，用人类种子 + 自动变异（LLM 候选由 evolve_v2_llm.py 另行注入） */
function generation(opts) {
  opts = opts || {};
  var seal = K.verifySeal();
  if (!seal.ok) return Promise.reject(new Error('constitution 未封印或被篡改，拒绝运行'));
  var pop = loadJSON(POP, null) || init();
  var c = cons();
  var maxVariants = (c.budget || {}).llmCallsPerDayMax || 1;  // 占位：本地变异数不受此限
  /* 2026-12-05 修复 active 清零 bug：原 stage 只留 seed/shadow/mutation/sketch_variant，
     不含 active——active 只在 mutate 里当父母，自身不进 all，pop.rules=evaluated 时就被抹掉。
     v2 时代长期 0 active 所以没暴露；v3 首轮 12 条 active 到下一代全消失。
     active 必须留在 all 里被重新评估（价格/面板变了要能重新判 shadow），才能持续累积战果。 */
  var stage = pop.rules.filter(function (r) { return ['active', 'seed', 'shadow', 'mutation', 'sketch_variant'].indexOf(r.status) >= 0; });
  var candidates = mutate(pop.rules.filter(function (r) { return r.status === 'active' || r.status === 'shadow'; }), 20);
  var all = stage.concat(candidates);
  var evaluated = [];
  var total = 0;

  function evalOne(rule) {
    var sig = evalSig(rule, c, seal);
    if (rule.evalSig === sig && rule.lastMetrics && rule.hardGate && rule.softJudge) {
      total++;
      evaluated.push(rule);   // active/获胜者仍在集合内，只是跳过重复读盘
      return Promise.resolve(rule);
    }
    return S.settleStream(rule).then(function (s) {
      total++;
      // 修复：先用当代结算结果更新 t 值，再做硬验证，避免读到上一代旧 t 值
      rule.tStat = s.tStat;
      rule.lastMetrics = s;
      rule.evalSig = sig;
      var hard = K.hardGate(rule, {});
      var soft = K.softJudge(s, c);
      rule.hardGate = hard.verdict;
      rule.softJudge = soft.verdict;
      rule.status = (hard.pass && soft.verdict === 'NOT_REFUTED') ? 'active' : 'shadow';
      evaluated.push(rule);
      return rule;
    });
  }
  // 2026-12-04 修复：种群膨胀到 500+ 条时，Promise.all 一次性开 500 个
  // createReadStream 读同一个 56MB 面板，文件描述符耗尽 → "UNKNOWN: unknown error, read"。
  // 改为分批并发（每批 24 条），总数不变、结果不变，只是不再挤爆句柄。
  function evalBatch(items, i) {
    if (i >= items.length) return Promise.resolve();
    var slice = items.slice(i, i + 24);
    return Promise.all(slice.map(evalOne)).then(function () { return evalBatch(items, i + 24); });
  }
  return evalBatch(all, 0).then(function () {
    // Elo 锦标赛：按校正净收益两两比较，只更新繁殖权重
    var active = evaluated.filter(function (r) { return r.status === 'active'; });
    for (var i = 0; i < active.length; i++) {
      for (var j = i + 1; j < active.length; j++) {
        var a = active[i], b = active[j];
        var sa = (a.lastMetrics.netRet3 || 0) >= (b.lastMetrics.netRet3 || 0) ? 1 : 0;
        a.elo = eloUpdate(a.elo || 1500, b.elo || 1500, sa);
        b.elo = eloUpdate(b.elo || 1500, a.elo || 1500, 1 - sa);
      }
    }
    pop.generation++;
    pop.rules = evaluated;
    pop.trialTotal = K.bumpTrial(candidates.length);
    pop.history.push({ at: today(), gen: pop.generation, evaluated: evaluated.length,
      active: active.length, trialTotal: pop.trialTotal });
    if (pop.history.length > 60) pop.history = pop.history.slice(-60);
    saveJSON(POP, pop);
    // 活体池：active 规则逐日考核
    var live = loadJSON(LIVE, { rules: [], history: [] });
    active.forEach(function (r) {
      var ex = live.rules.filter(function (x) { return x.id === r.id; })[0];
      if (!ex) live.rules.push({ id: r.id, bornAt: today(), loseStreak: 0, lastNet: r.lastMetrics.netRet3, elo: r.elo });
      else { ex.lastNet = r.lastMetrics.netRet3; ex.elo = r.elo; }
    });
    // 退役：连续 N 天净收益为负
    var losingDays = (c.rollback || {}).consecutiveLosingDays || 3;
    live.rules = live.rules.filter(function (x) {
      x.loseStreak = (x.lastNet != null && x.lastNet < 0) ? (x.loseStreak || 0) + 1 : 0;
      if (x.loseStreak >= losingDays) { x.status = 'retired'; return false; }
      return true;
    });
    live.history.push({ at: today(), active: active.length, live: live.rules.length });
    saveJSON(LIVE, live);
    // 久攻不下：连续3代全灭 → 建议现场课程（由 orchestrator 决定是否触发 LLM 加练）
    var recent = pop.history.slice(-3);
    var allWiped = recent.length === 3 && recent.every(function (h) { return h.active === 0; });
    return { generation: pop.generation, evaluated: evaluated.length, active: active.length,
      shadow: evaluated.length - active.length, allWiped: allWiped,
      trialTotal: pop.trialTotal, livePool: live.rules.length,
      top: active.slice().sort(function (a, b) { return b.elo - a.elo; }).slice(0, 5).map(function (r) {
        return { id: r.id, elo: r.elo, netRet3: r.lastMetrics.netRet3, t: r.tStat }; }) };
  });
}

function main() {
  var args = process.argv.slice(2);
  if (args[0] === '--init') { console.log('初始化:', JSON.stringify(init().rules.length) + ' 个人类种子'); return; }
  if (args[0] === '--status') {
    var p = loadJSON(POP, {});
    console.log(JSON.stringify({ generation: p.generation, rules: (p.rules || []).length,
      active: (p.rules || []).filter(function (r) { return r.status === 'active'; }).length,
      trialTotal: p.trialTotal }, null, 2)); return;
  }
  if (args[0] === '--variants') {
    var sk = loadJSON(args[1], null);
    if (!sk) { console.error('草图读取失败'); process.exit(1); }
    var vs = expandSketch(sk);
    console.log(JSON.stringify({ count: vs.length, ids: vs.map(function (v) { return v.id; }) }, null, 2)); return;
  }
  if (args[0] === '--generation') { generation().then(function (r) { console.log(JSON.stringify(r, null, 2)); }).catch(function (e) { console.error('ERR', e.message); }); return; }
  console.log('用法: --init | --generation | --variants <sketch.json> | --status');
}
if (require.main === module) main();
module.exports = { init: init, generation: generation, mutate: mutate, expandSketch: expandSketch,
  eloUpdate: eloUpdate, HUMAN_SEEDS: HUMAN_SEEDS };
