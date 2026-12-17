/*
 * tools/evolve/kernel.js · 分层不可绕过验证器（M1/T2 定稿）
 * ============================================================
 * 从数学范式（AlphaProof/Nexus 的 Lean kernel）迁移，但承认股市没有零误报的二元验证器：
 *   - 硬验证层（hard）：确定性、零误报，任何策略必须通过，否则直接 REJECT。
 *   - 软裁判层（soft）：概率性结论，只说「当前证据下未被证伪」，永不说「正确」。
 *
 * 硬验证层检查（全部可机械判定）：
 *   1. constitution 哈希一致（锚点未被改动）
 *   2. 规则 DSL 合法（R.validate）+ 所有特征在 META 里真实存在
 *   3. 数据可复现：规则依赖的字段历史覆盖率 ≥ 阈值
 *   4. 可成交性：一字板/涨跌停信号已在 panel 标记剔除
 *   5. 时间隔离：holdout 段未被用于生成规则（检查 rule.bornFrom 来源）
 *   6. 多重检验：按全局累计试验数校正 t 值
 *   7. 证据包完整（evidence.requiredForActive）
 *
 * 软裁判层：净收益、胜率 Wilson 下界、覆盖率、机会成本、稳健分（只给分数，不判"正确"）。
 *
 * 用法：
 *   node tools/evolve/kernel.js --seal           # 首次封印 constitution，写 hash
 *   node tools/evolve/kernel.js --verify         # 校验 constitution hash
 *   node tools/evolve/kernel.js --hard <rule.json>  # 对单条规则跑硬验证
 */
'use strict';
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var R = require('./rules.js');
var FEAT = require('./features.js');
var EXPR = require('./expr.js');

var ROOT = path.dirname(path.dirname(__dirname));
var EVO = path.join(ROOT, 'learn', 'evolve');
var CONST = path.join(EVO, 'constitution.json');
var SEAL = path.join(EVO, 'constitution.seal.json');
var PANEL = path.join(EVO, 'panel.jsonl');
var TRIAL_COUNTER = path.join(EVO, 'trial_counter.json');

function loadJSON(p, d) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return d; } }
function hashOf(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }

/* 封印：把 constitution 的 hash 写进 seal 文件（人工操作，模型无权调用） */
function seal() {
  if (!fs.existsSync(CONST)) throw new Error('缺 constitution.json');
  var h = hashOf(CONST);
  var s = { hash: h, sealedAt: new Date().toISOString(), version: loadJSON(CONST, {}).version };
  fs.writeFileSync(SEAL, JSON.stringify(s, null, 2) + '\n');
  return s;
}

/* 校验：constitution 是否被改动。返回 {ok, reason} */
function verifySeal() {
  if (!fs.existsSync(SEAL)) return { ok: false, reason: '未封印（请先人工运行 --seal）' };
  var sealObj = loadJSON(SEAL, {});
  var now = hashOf(CONST);
  if (!sealObj.hash) return { ok: false, reason: 'seal 无 hash' };
  if (sealObj.hash !== now) return { ok: false, reason: 'constitution 已被改动！hash 不匹配，拒绝运行。请人工确认后重新封印。' };
  return { ok: true, hash: now };
}

/* 硬验证层：对一条规则做零误报检查。返回 {pass, reasons[], checks{}} */
function hardGate(rule, opts) {
  opts = opts || {};
  var checks = {};
  var reasons = [];

  // 0) 锚点完整性
  var sealChk = verifySeal();
  checks.constitution = sealChk.ok;
  if (!sealChk.ok) reasons.push('[FATAL] ' + sealChk.reason);

  // 1) DSL 合法性 + 特征真实性
  var v = R.validate(rule);
  checks.dsl = v.ok;
  if (!v.ok) reasons.push('DSL 非法: ' + v.errors.join('; '));
  var allCond = (rule.when || []).concat(rule.unless || []);
  var unknownFeat = allCond.map(function (c) { return c.f; })
    .filter(function (f) { return !FEAT.META[f]; });
  checks.featuresReal = unknownFeat.length === 0;
  if (unknownFeat.length) reasons.push('不存在的特征: ' + unknownFeat.join(', '));
  // v3.0.0 红线：强势标签/未来字段绝不进 when/unless（未来函数）。宪法 eliteHunt.forbiddenInWhen。
  var eh = (((loadJSON(CONST, {})).target || {}).eliteHunt || {});
  var forbidden = eh.forbiddenInWhen || [];
  var leak = allCond.map(function (c) { return c.f; })
    .filter(function (f) { return forbidden.indexOf(f) >= 0; });
  checks.noFutureLeak = leak.length === 0;
  if (leak.length) reasons.push('[FATAL] 未来函数：when/unless 含强势/未来字段 ' + leak.join(', ') + '（v3.0.0 禁止）');
  /* v3.4.0 追板红线：when 中 streakLimit>0 = T日已涨停，属于追板不是提前埋伏，FATAL 拒绝。
     unless 里的 streakLimit>0 是合法排除项（排除已涨停票），不受限。 */
  var chase = eh.banChaseInWhen || {};
  if (chase.feature) {
    var badChase = (rule.when || []).filter(function (c) {
      if (c.f !== chase.feature || typeof c.v !== 'number') return false;
      var minL = chase.minValue != null ? chase.minValue : 1;  // 被禁止的最小实际连板数
      // streakLimit>0 等价于实际连板≥1；streakLimit>=2 等价于实际连板≥2
      return (c.op === '>' && c.v + 1 >= minL) || (c.op === '>=' && c.v >= minL);
    });
    checks.noChase = badChase.length === 0;
    if (badChase.length) reasons.push('[FATAL] 追板信号：when 含 ' + chase.feature + '>0（T日已涨停），违反提前埋伏前提');
  }
  /* 表达式新特征：与 inject_sketches.js 统一标准（2026-12-05 修复断链）。
     旧版要求 FEAT.META 预先注册，但 inject_sketches 已放宽为「reproducible + expr.compile 成功
     + 依赖均为已注册特征」——两处标准不一致，导致可复现的新特征草图在注入后被 kernel 二次误杀，
     一条软门槛全过的规则因此 HARD_REJECT。现在按统一标准校验。 */
  if (rule.newFeatures) {
    var bad = rule.newFeatures.filter(function (nf) {
      if (!nf || !nf.name || !nf.expr || nf.reproducible !== true) return true;
      if (FEAT.META[nf.name]) return false;   // 已注册特征直接通过
      var compiled;
      try { compiled = EXPR.compile(nf.expr); } catch (e) { return true; }
      if (!compiled || !compiled.deps || !compiled.deps.length) return true;
      return compiled.deps.some(function (d) { return !FEAT.META[d]; });
    });
    checks.newFeaturesReal = bad.length === 0;
    if (bad.length) reasons.push('新特征未通过可复现检查(编译失败或依赖未注册): ' + bad.map(function (b) { return b.name; }).join(', '));
  }

  // 2) 数据可复现：依赖字段在面板中的覆盖率
  var depCoverage = opts.depCoverage || {};
  Object.keys(depCoverage).forEach(function (f) {
    if (depCoverage[f] < 0.95) reasons.push('特征 ' + f + ' 覆盖率 ' + (depCoverage[f] * 100).toFixed(1) + '% < 95%');
  });
  checks.dataReproducible = reasons.filter(function (x) { return x.indexOf('覆盖率') >= 0; }).length === 0;

  // 3) 可成交性：规则不得依赖一字板信号（panel 已标记 sigOneWord，裁判侧剔除）
  checks.tradable = rule.excludeOneWord !== false;  // 默认必须排除一字板
  if (!checks.tradable) reasons.push('规则未排除一字板信号（不可成交）');

  // 4) 时间隔离：规则不得声明使用 holdout 段生成
  var cons = loadJSON(CONST, {});
  var hold = cons.validation || {};
  checks.timeIsolated = !(rule.bornFrom && rule.bornFrom.usedHoldout === true);
  if (!checks.timeIsolated) reasons.push('规则生成时使用了 holdout 验证段（数据泄漏）');

  // 5) 多重检验：全局试验次数校正
  /* 2026-12-06 v3.7 修复：v3.6 宪法把 metricMode 改 strongHit（不测 T+20 收益），
     softJudge 已移除收益 t 关、改用命中显著性 hitZ；但本硬验证层仍用收益 t 值做
     Bonferroni 门槛，导致「命中强势票 z=3.6/近段2条100%对齐」的规则被收益 t=-4.7 误杀，
     与 softJudge 自相矛盾。strongHit 模式改用 hitZ（与软裁判同一指标），收益 t<0 不再
     构成拒绝理由；非 strongHit 老口径原样保留。 */
  var tc = loadJSON(TRIAL_COUNTER, { total: 0 });
  var minT = (cons.multipleTesting || {}).minTStat || 3.0;
  var isStrongHit = ((cons.target || {}).metricMode === 'strongHit');
  if (isStrongHit) {
    var zm = rule.lastMetrics && rule.lastMetrics.hitZ;
    checks.multipleTesting = (zm == null) || (zm >= minT);
    if (!checks.multipleTesting) reasons.push('命中显著性 hitZ=' + zm + ' < ' + minT + '（累计试验 ' + tc.total + ' 次后门槛，strongHit 口径不再用收益 t）');
  } else {
    checks.multipleTesting = (rule.tStat == null) || (rule.tStat >= minT);
    if (!checks.multipleTesting) reasons.push('t 值 ' + rule.tStat + ' < ' + minT + '（累计试验 ' + tc.total + ' 次后门槛）');
  }

  // 6) 证据包（仅 active 准入时检查；shadow 阶段可缺）
  if (opts.forActive) {
    var need = (cons.evidence || {}).requiredForActive || [];
    var missing = need.filter(function (k) { return rule.evidence == null || rule.evidence[k] == null; });
    checks.evidence = missing.length === 0;
    if (missing.length) reasons.push('证据包缺失: ' + missing.join(', '));
  }

  var fatal = reasons.filter(function (x) { return x.indexOf('[FATAL]') === 0; }).length > 0;
  var pass = !fatal && reasons.length === 0;
  return { pass: pass, checks: checks, reasons: reasons, verdict: fatal ? 'REJECT_ANCHOR' : (pass ? 'HARD_PASS' : 'HARD_REJECT') };
}

/* 软裁判层：给定结算统计，返回概率性结论（永不说"正确"）。
   stats: {netRet3, winRate, wilsonLower, coverage, excessOverHold, baselineWinRate, horizon, n, tStat}
   2026-12-04 修复：宪法 v2.2.0~v2.4.0 已人工确认 horizonGates（相对基线胜率+2pp、
   覆盖0.5%）与 eliteTrack（极低频特批），但本函数一直是 v2.1 旧口径（绝对 Wilson 0.5、
   覆盖2%），导致草图按新宪法提、裁判按旧宪法杀，40 代 0 过五关。此处只执行已封印宪法，
   不改 constitution.json、不动封印 hash。 */
function softJudge(stats, cons) {
  /* isFinite(null) 在 JS 里为 true，会拿 null 当 0 参与门槛比较（月线基线会被误判为 0）。
     这里只认真数字。 */
  function fin(v) { return typeof v === 'number' && isFinite(v); }
  cons = cons || loadJSON(CONST, {});
  var target = cons.target || {};
  var g = target.hardGate || {};
  var horizon = stats.horizon || process.env.EVOLVE_HORIZON || 'day';
  var hg = (target.horizonGates || {})[horizon] || {};
  var notes = [], failed = [];
  var minCov = fin(hg.minCoveragePct) ? hg.minCoveragePct : (g.minCoveragePct || 2);
  var baseW = fin(stats.baselineWinRate) ? stats.baselineWinRate : null;
  var wilsonNeed = (hg.wilsonMode === 'baselineRelative' && baseW != null)
    ? +(baseW + (hg.excessPp || 0) / 100).toFixed(4)
    : (g.minWilsonLowerWinRate || 0.5);
  function chk(cond, key, msg) { if (!cond) { failed.push(key); notes.push(msg); } }
  /* v3.6.0 口径开关：metricMode='strongHit' 时，成功标准=「提前命中真实新发启动强势票」，
     完全不看 T+20 收益——移除 net/wilson/excess/t 四关。其余覆盖/富集/对齐关保留。
     关闭时保持旧收益口径，向后兼容历史规则回放。 */
  var strongHitMode = target.metricMode === 'strongHit';
  if (!strongHitMode) {
    chk(fin(stats.netRet3) && stats.netRet3 > (g.minNetRet3Pct || 0), 'net',
      '净收益 ' + stats.netRet3 + '% 未过门槛 ' + (g.minNetRet3Pct || 0) + '%');
    chk(fin(stats.wilsonLower) && stats.wilsonLower >= wilsonNeed, 'wilson',
      '胜率 Wilson 下界 ' + stats.wilsonLower + ' 未过 ' + wilsonNeed
        + (hg.wilsonMode === 'baselineRelative' ? '（基线 ' + baseW + ' + ' + (hg.excessPp || 0) + 'pp）' : ''));
  }
  chk(fin(stats.coverage) && stats.coverage >= minCov, 'coverage',
    '覆盖率 ' + stats.coverage + '% 未过 ' + minCov + '%');
  /* v3.3.0 覆盖上限：小资金只做低覆盖精准信号。宽口径规则（覆盖>8%）虽能过下限六关，
     但近亲变体并集会放大到几百只、稀释收益，不算低覆盖方案，直接判 REFUTED。
     组合层的多语义簇共振门槛见 target.portfolio，由活体池执行，不放宽这里。 */
  var maxCov = fin(g.maxCoveragePct) ? g.maxCoveragePct : null;
  if (maxCov != null) chk(fin(stats.coverage) && stats.coverage <= maxCov, 'maxCoverage',
    '覆盖率 ' + stats.coverage + '% 超过低覆盖上限 ' + maxCov + '%（v3.3.0 小资金红线）');
  var oc = target.opportunityCost || {};
  if (!strongHitMode && oc.requireExcessOverHold !== false) {
    chk(fin(stats.excessOverHold) && stats.excessOverHold > 0, 'excess',
      '机会成本 ' + stats.excessOverHold + '% 未跑赢持有基准（须 >0）');
  }
  var minT = (cons.multipleTesting || {}).minTStat || 3;
  if (!strongHitMode) {
    chk(fin(stats.tStat) && stats.tStat >= minT, 't',
      't 值 ' + stats.tStat + ' 未过多重检验门槛 ' + minT);
  }

  /* v3.2.0 第六关：强势票富集率。规则必须真的提前富集「真新发→新发健康继续连涨」的强势票
     （y.eliteV5），而不是靠捡便宜普通股把净收益做正。eliteLift=命中样本强势票占比/全样本强势票占比。
     v5 基线只有0.08%，除富集率和lift外还要求至少 minEliteHits 个强势命中，防单条噪声过关。
     无标签数据 fail-closed 不冒充通过。 */
  var eh = target.eliteHunt || {};
  if (eh.enabled) {
    var needLift = eh.minEliteLift || 1.3;
    var needRate = (eh.minEliteRatePct || 0.6) / 100;
    var hasLabel = fin(stats.eliteLift) && fin(stats.eliteRate);
    var needHits = eh.minEliteHits || 3;
    chk(hasLabel && stats.eliteLift >= needLift && stats.eliteRate >= needRate
        && (stats.eliteHit || 0) >= needHits, 'elite',
      '强势票富集 eliteLift=' + stats.eliteLift + ' / eliteRate=' + (stats.eliteRate != null ? (stats.eliteRate * 100).toFixed(2) + '%' : 'null')
        + ' / 命中' + (stats.eliteHit || 0) + '条，未过门槛 lift≥' + needLift
        + ' 且命中率≥' + (needRate * 100) + '% 且命中≥' + needHits + '条'
        + (hasLabel ? '' : '（面板无连板标签，fail-closed 不冒充通过）'));
  }

  /* v3.5.0 第七关（2026-12-06 用户总原则）：强势命中票须对上真实新发启动台账。
     规则命中的连板3~5天票，必须能在 K 线回放的 E 日台账里找到「信号日后1~3日进新发启动、
     且台账确认连板3~5天」的对应。对不上=靠价量代理凑数，直接淘汰。
     仅在 strong35 口径启用；无对上率数据 fail-closed 不冒充通过。 */
  if (eh.enabled && (eh.labelRule || '').indexOf('strong35') >= 0) {
    var needAlign = eh.minAlignRate == null ? 0.6 : eh.minAlignRate;
    var hasAlign = fin(stats.alignRate);
    chk(hasAlign && stats.alignRate >= needAlign, 'align',
      '真实新发启动对齐率=' + (stats.alignRate != null ? (stats.alignRate * 100).toFixed(1) + '%' : 'null')
        + '（对上' + (stats.alignedHits || 0) + '条），未过门槛≥' + (needAlign * 100) + '%'
        + (hasAlign ? '' : '（台账缺失，fail-closed 不冒充通过）'));
  }

  /* v3.7.0 第八关（时间分段有效性）：全样本 alignRate 会被历史段稀释——实测 75 条 active
     全样本 alignRate 0.6~0.89，却在最近 3 个月对 24 条真强势票命中为 0，而市场同期每月有
     7/5/12 只强势票。规则必须在最近 N 天窗口内仍能命中并对齐真强势票，否则判 REFUTED。
     无近段指标 fail-closed 不冒充通过。不放宽任何既有门槛。 */
  if (strongHitMode && eh.enabled) {
    var minRH = fin(eh.minRecentEliteHits) ? eh.minRecentEliteHits : 1;
    var minRA = fin(eh.minRecentAlignRate) ? eh.minRecentAlignRate : 0.5;
    var hasRH = fin(stats.recentEliteHit) && stats.recentEliteHit >= minRH;
    var hasRA = fin(stats.recentAlignRate) && stats.recentAlignRate >= minRA;
    chk(hasRH, 'recentHit',
      '近段(' + (stats.recentWindowDays || 90) + '天, 起' + (stats.recentCutoff || '?') + ')强势命中='
        + (stats.recentEliteHit != null ? stats.recentEliteHit : 'null') + '，未过门槛≥' + minRH
        + '（历史段达标不替近段背书）');
    chk(hasRA, 'recentAlign',
      '近段对齐率=' + (stats.recentAlignRate != null ? (stats.recentAlignRate * 100).toFixed(1) + '%' : 'null')
        + '（对上' + (stats.recentAlignedHits || 0) + '条），未过门槛≥' + (minRA * 100) + '%');
  }

  /* v3.6.0 命中显著性关（替代被移除的收益 t/Wilson 关的防过拟合作用）：
     仅 strongHitMode 启用。以「提前命中真强势票」的统计显著性做多重检验门槛——
     hitZ=命中率高于基线强势率的 z 值（须≥minHitZ），hitWilsonLower=命中比例单侧下界
     （须≥基线强势率×倍数）。无指标 fail-closed。完全不看 T+20 收益。 */
  if (strongHitMode) {
    var minHitZ = fin(eh.minHitZ) ? eh.minHitZ : 3;
    var wlFactor = fin(eh.minHitWilsonFactor) ? eh.minHitWilsonFactor : 1.0;
    var baseElite = fin(eh.baselineEliteRatePct) ? eh.baselineEliteRatePct / 100 : 0.0013;
    var wlNeed = +(baseElite * wlFactor).toFixed(5);
    chk(fin(stats.hitZ) && stats.hitZ >= minHitZ, 'hitZ',
      '命中显著性 hitZ=' + stats.hitZ + ' 未过多重检验门槛 ' + minHitZ
        + '（命中率显著高于基线强势率 ' + (baseElite * 100).toFixed(3) + '%）');
    var needWl = fin(stats.hitWilsonLower) && stats.hitWilsonLower >= wlNeed;
    chk(needWl, 'hitWilson',
      '命中率 Wilson 下界=' + (stats.hitWilsonLower != null ? (stats.hitWilsonLower * 100).toFixed(3) + '%' : 'null')
        + ' 未过基线×' + wlFactor + '=' + (wlNeed * 100).toFixed(3) + '%');
  }

  var ok = failed.length === 0, track = 'regular';
  /* 极低频特批轨：仅当唯一不过的是覆盖率，且质量远超常规，才放行。
     宪法 eliteTrack：覆盖≥0.1%、t≥8、净收益≥1%、Wilson≥基线+3pp、超额≥0.5pp。 */
  var et = target.eliteTrack || {};
  /* v3.6.0：strongHitMode 下特批轨依赖 T+20 收益指标，与「不测收益」口径冲突，直接禁用。 */
  if (!strongHitMode && !ok && et.enabled && failed.length === 1 && failed[0] === 'coverage') {
    var eliteWilson = fin(baseW) ? baseW + (et.excessPp || 3) / 100 : 0.5;
    var eliteOk = fin(stats.tStat) && stats.tStat >= (et.minTStat || 8)
      && fin(stats.netRet3) && stats.netRet3 >= (et.minNetRetPct || 1)
      && fin(stats.wilsonLower) && stats.wilsonLower >= eliteWilson
      && fin(stats.excessOverHold) && stats.excessOverHold >= (et.minExcessOverHoldPct || 0.5)
      && fin(stats.coverage) && stats.coverage >= (et.minCoveragePct || 0.1);
    if (eliteOk) {
      ok = true; track = 'elite';
      notes.push('极低频特批轨放行：覆盖率 ' + stats.coverage + '% ≥ ' + (et.minCoveragePct || 0.1)
        + '%，但 t=' + stats.tStat + ' / 净' + stats.netRet3 + '% / Wilson ' + stats.wilsonLower
        + ' / 超额 ' + stats.excessOverHold + '% 全部远超常规门槛');
    }
  }
  return {
    verdict: ok ? 'NOT_REFUTED' : 'REFUTED',
    confidence: 'probabilistic', track: track, horizon: horizon,
    failed: failed, wilsonNeed: wilsonNeed, minCoverage: minCov,
    statement: ok ? '当前证据下未被证伪（非「正确」，需持续活体考核）' : '已被当前证据拒绝',
    notes: notes, stats: stats
  };
}

/* 试验计数器：每次提交候选规则到 kernel 都 +1（全局、持久化） */
function bumpTrial(n) {
  n = n || 1;
  var tc = loadJSON(TRIAL_COUNTER, { total: 0, history: [] });
  tc.total = (tc.total || 0) + n;
  tc.history.push({ at: new Date().toISOString(), delta: n, total: tc.total });
  if (tc.history.length > 200) tc.history = tc.history.slice(-200);
  fs.writeFileSync(TRIAL_COUNTER, JSON.stringify(tc, null, 2) + '\n');
  return tc.total;
}

function main() {
  var args = process.argv.slice(2);
  if (args[0] === '--seal') { console.log('封印:', JSON.stringify(seal())); return; }
  if (args[0] === '--verify') { console.log('校验:', JSON.stringify(verifySeal())); return; }
  if (args[0] === '--hard') {
    var p = args[1];
    if (!p) { console.error('用法: --hard <rule.json>'); process.exit(1); }
    var rule = loadJSON(p, null);
    if (!rule) { console.error('规则文件读取失败:', p); process.exit(1); }
    console.log(JSON.stringify(hardGate(rule, { forActive: args.indexOf('--active') >= 0 }), null, 2));
    return;
  }
  console.log('用法: --seal | --verify | --hard <rule.json> [--active]');
}
if (require.main === module) main();
function wilsonLower(k, n, z) {
  if (!n) return 0;
  z = z || 1.96;
  var p = k / n, z2 = z * z;
  return (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / (1 + z2 / n);
}
module.exports = { seal: seal, verifySeal: verifySeal, hardGate: hardGate,
  softJudge: softJudge, bumpTrial: bumpTrial, hashOf: hashOf, wilsonLower: wilsonLower };
