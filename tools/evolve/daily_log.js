/*
 * tools/evolve/daily_log.js · 每日进化日志（白话版）压缩器
 * ==========================================================
 * 把两份大报告（evolve_report.js / freelab_report.js，合计约 10MB）压成
 * 一个小于 50KB 的 evolve_daily_log.js，供超跌页板块⑦每天从云端快速拉取。
 *
 * 只读已有报告里的 dailyHistory / plainLog 与结论字段，不推理、不编造；
 * 报告缺失时输出空 days，页面会明确写「暂无记录」，不拿 0 冒充。
 *
 * 用法：node tools/evolve/daily_log.js
 */
'use strict';
var fs = require('fs');
var path = require('path');

var ROOT = path.dirname(path.dirname(__dirname));
var OUT = path.join(ROOT, 'evolve_daily_log.js');
var FASTLOG = path.join(ROOT, 'learn', 'evolve', 'fastlane_log.jsonl');

function loadReport(name, globalName) {
  try {
    var code = fs.readFileSync(path.join(ROOT, name), 'utf8');
    var w = {};
    new Function('window', code)(w);
    return w[globalName] || null;
  } catch (e) { return null; }
}

function bjDay(s) {
  if (!s) return '';
  var m = String(s).match(/(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  var t = Date.parse(s);
  return isFinite(t) ? new Date(t + 8 * 3600000).toISOString().slice(0, 10) : '';
}

function build() {
  var E = loadReport('evolve_report.js', 'AB_EVOLVE_REPORT') || {};
  var F = loadReport('freelab_report.js', 'AB_FREELAB_REPORT') || {};
  var items = [];

  // 证据包自进化：报告里逐代留下的日志
  (E.dailyHistory || []).forEach(function (x) {
    var d = bjDay(x.at);
    if (!d) return;
    items.push({ date: d, system: '证据包自进化', tone: x.active > 0 ? 'good' : 'info',
      text: '跑到第 ' + (x.gen || 0) + ' 代，评估 ' + (x.evaluated || 0) + ' 条规则，启用 '
        + (x.active || 0) + ' 条；其余留在影子区继续观察，不冒充战果。' });
  });

  // 证据包快跑：每轮单独一条，写清「提了啥/去掉啥/验出啥」，不混进普通代次里
  var fastLines = [];
  try {
    fastLines = fs.readFileSync(FASTLOG, 'utf8').split('\n').filter(Boolean).map(function (l) {
      try { return JSON.parse(l); } catch (e) { return null; }
    }).filter(Boolean);
  } catch (e) { /* 无快跑日志则跳过 */ }
  fastLines.forEach(function (r) {
    var d = bjDay(r.at);
    if (!d) return;
    var dup = r.dedupSkipped || 0;
    var isV3 = (r.panel === 'm' || r.panel === 'month' || r.panel === 'v6' || r.panel === 'limit2');
    // 第78轮起 v3.1.0；第88轮起 v3.2.0；第124轮起 v3.4.0；第129轮起 v3.4.1（覆盖上限5%）。
    var panelTag = isV3 ? ((r.round || 0) >= 129 ? '（连板前置·v3.4.1·5%上限）'
        : ((r.round || 0) >= 124 ? '（连板前置·v3.4.0）'
        : ((r.round || 0) >= 118 ? '（低覆盖共振·v3.3.0）'
        : ((r.round || 0) >= 88 ? '（跨阶段连续强势·v3.2.0）'
        : ((r.round || 0) >= 78 ? '（连续强势·v3.1.0）' : '（强势票埋伏·v3.0.0）')))))
      : (r.panel && r.panel !== 'fast' ? '（增强面板·含资金流）' : '');
    items.push({ date: d, system: '证据包快跑', tone: r.active > 0 ? 'good' : 'info',
      text: '第 ' + (r.round || 0) + ' 轮' + panelTag + '：智谱提 '
        + (r.sketches || 0) + ' 条方向，剔除重复 ' + dup + ' 条，注入 ' + (r.injected || 0)
        + ' 个变体；真实回测评估 ' + (r.evaluated || 0) + ' 条，过六关 ' + (r.active || 0)
        + ' 条。' + (r.oneLine ? '方向：' + r.oneLine : '') });
  });

  // 自由推演：报告生成器已从原始日志压好的短句
  (F.plainLog || []).forEach(function (day) {
    (day.items || []).forEach(function (it) {
      items.push({ date: day.date, system: it.system || '自由推演', text: it.text || '', tone: it.tone || 'info' });
    });
  });
  items.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });

  /* v3.0.0：summary.evidence 优先读 population.json 真实状态（快跑每代都会写），
     旧报告 evolve_report.js 的 population 快照可能滞后，避免总览与快跑明细对不上。 */
  var popFile = path.join(ROOT, 'learn', 'evolve', 'population.json');
  var livePop = null;
  try { livePop = JSON.parse(fs.readFileSync(popFile, 'utf8')); } catch (e) { /* 读不到就用报告快照 */ }
  var reportPop = E.population || {};
  var pop = livePop && livePop.generation
    ? { generation: livePop.generation,
        evaluated: (livePop.rules || []).length,
        active: (livePop.rules || []).filter(function (r) { return r.status === 'active'; }).length,
        trialTotal: livePop.trialTotal }
    : reportPop;
  var dims = F.dimensions || [];
  var passed = 0, byDim = [];
  var dimName = { month: '月', week: '周', day: '日', intradayT0: '日内' };
  dims.forEach(function (d) {
    var n = d.passedCount || 0;
    passed += n;
    byDim.push((dimName[d.key] || d.key) + n);
  });
  var lp = F.livePool || {};
  var dateSet = {};
  items.forEach(function (x) { dateSet[x.date] = 1; });
  var dates = Object.keys(dateSet).sort().reverse();

  return {
    at: new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10),
    generatedAt: new Date().toISOString(),
    source: { evolveReportAt: E.at || '', freelabReportAt: F.at || '' },
    /* 2026-12-05 宪法 v3.4.1：覆盖上限8%→5%；目标仍为连板前置埋伏；horizon 口径 bug 已修。 */
    caliber: {
      label: '连板前置埋伏 v3.4.1（T日未涨停→进真新发E→连板≥2，单规则覆盖≤5%，2026-12-05 修宪重封印）',
      monthBaseline: '同口径基准=全市场T+20埋伏中位数 -0.30%；全样本净 +0.42% / 胜率 46.88%。',
      earlyVsChase: '用户指出60只仍太多、绝大多数进不了新发更谈不上连板。实测：全市场进E 4.91%、进E后连板≥2仅0.45%；'
        + '当前共振信号进E率3.85%反低于基线=在选不会启动的安静票。一旦进E，连板≥2占10.4%、埋伏净+12.85%/胜率71.8%。',
      eliteCommon: '强势改为「进E后连续涨停≥2」(y.limit2, panel_v6, 10.2万条/409正例/基线0.42%)。'
        + '连板票埋伏T+20 平均+22.5%/胜率77.3%。追板红线：when含streakLimit>0(T日已涨停)FATAL拒绝——'
        + 'shadow里lift 11~20倍的高富集规则全是追板，近段净-2%~-4.6%，不能用。',
      gate: '六关：净>0、t≥3、Wilson≥基线+2pp、覆盖0.5%~5%（v3.4.1硬上限）、超额>0、连板富集eliteLift≥1.5（基线0.42%）'
        + '且命中率≥0.3%且连板命中≥3条；连板标签只做事后验证绝不进when；追板FATAL硬拦截',
      note: 'v3.4首轮0条暴露口径bug：settle.horizonOf()只看EVOLVE_PANEL=m|month，v6被判day/T+3。修复后gen124起5轮出9条active，'
        + '但这9条覆盖6.8%~8%全卡上限、合并今日78只。v3.4.1把上限收紧到5%后gen129=0条：'
        + '12条旧规则其余五关+连板关全过(净+1.5%/t8.2/lift2.1~2.2)仅因覆盖>5%降级。'
        + '第120轮又抓到草图展开器严重bug：breakout20 between(0,@P1)被旧网格展开成-12.5~-7.5，方向完全反。'
        + '修成按特征语义整段展开并重验gen132仍0条：o0nx突破带叠加maGap60/量比后覆盖0.89~1.25%、净+1.26%/t3.7，但lift仅0.29~0.60；'
        + '单独突破带在覆盖0.5~5%内lift最高1.19，无法同时过覆盖与elite关。'
        + '第122轮全新草图仍0条：4草图/32变体/gen133评估5525条。发现智谱提示词单位错配——'
        + 'breakout20/maGap/gapPct 在features.js里都×100(百分点)，提示词却写成小数，导致智谱给出[-0.03,0.02]这类差一个数量级的阈值域，已修。'
        + '当前低覆盖≤5%且过五关+连板命中≥3的有43条，其中2条只差Wilson：lift2.57/命中34条(覆盖3.23%)与lift1.67/命中27条(覆盖3.96%)。'
        + '不为页面数字好看临时放宽门槛。'
        + '第123~128轮连跑5轮+轮间优化：①修kernel新特征门槛与inject标准不一致(一条软门槛全过的规则被HARD_REJECT误杀)'
        + '②evalSig缓存键加入kernel/rules/expr/features的mtime，逻辑改动自动失效③提示词单位与显式阈值域@P∈[lo,hi]落地'
        + '④between单侧占位符固定侧不再被整段覆盖⑤按实测负例逐轮纠偏(momAccel/缩量放量/换确认条件凑簇)。'
        + '结果：全局active由0→3条(v3sk_hs8pdex_v3/v3sk_hl1d8g3_v3/v3sk_hlcnyr4_v3)，今日≥3簇共振池8只。'
        + '但3条实质同为「创新高未涨停+温和放量」事件(第三确认条件不同)，今日8只全是格力/温氏/白云机场/北京银行等大盘蓝筹，'
        + '非目标的小盘启动新发连板票；共振历史T+20净+0.85%/胜率46.6%，连板率0.20%反低于全市场0.42%基线，'
        + '2026-06~11逐月T+20 -16.17%~+0.84%几乎全负。**数量达标但质量不达标，不上线**，页面仍v3.3快照。'
        + '第129轮抓到最隐蔽的根因：提示词里「o0nx lift6.6」是horizon bug时代的day/T+3假数据(真实净+0.098%/t0.247/when四个恒真条件)，'
        + '当前v6/month重扫breakout20各带lift仅0.19~1.19。彻底删除假锚点后按v6真实AUC(amtTrend0.648/maGap600.645/ret200.630,'
        + '而breakout20仅0.522)改攻高趋势+浅回踩，新增全新骨架active hp1n9by_v1(覆盖4.15%/净+1.73%/t7.07/lift1.64/命中28条)，'
        + '全局active 3→4。但共振池8→10只仍被同批蓝筹主导，连板率0.2%低于基线、近月全负，仍未达标不上线。'
        + '第130轮/gen141：5草图40变体本批0新增(32条近门槛全卡Wilson但lift3.0~3.4)。'
        + '关键突破：查到根因是20个规则特征全是价量形态、无规模字段，看不见盘子大小。'
        + '离线10.19万样本+y.limit2严格验证：连板富集在中盘80~300亿(lift3.07/净+3.91%/连板率1.38%)，>300亿负富集0.91、<80亿1.27、微盘<20亿仅0.35——反直觉不是越小越好；'
        + '分年度2025/2026一致(>300亿 lift0.64/0.41)排除快照前视偶然。'
        + '落地为中盘市值实盘筛选层(只筛今日池10→3、历史账本全量不筛、不动宪法六关/规则when/回测)，报告加sizeFilter与子集同口径统计；'
        + '今日3只=白云机场191亿/羚锐制药137亿/济川药业275亿，子集T+20 +1.69% vs 全量+1.07%，但近月仍多负、连板近似率0.2%已如实展示。'
        + '已上线v3.4.1+中盘筛选(原分享链接不变)。筛选是收紧非放水，nmc用2026-11-30快照属前视近似、不进回测结算。'
        + '【v3.5.0 2026-12-06 用户总原则·20轮】目标收紧为「提前埋伏→未来3日进真新发启动E→跨入新发健康→连板3~5天」。'
        + '①补齐每日名单：K线回放462天/49483条E日，learn/newphase_daily.jsonl(逐日名单+当日收盘涨跌幅)、newphase_track.jsonl(进健康/连板/T+20轨迹)，页面板块③可逐日查。'
        + '②新标签y.strong35=limitStreak∈[3,5](129条/0.13%)，埋伏T+20 +31.7~38.6%。'
        + '③新增第七关alignRate≥0.6：强势命中票须对上真实台账(T+1~3进E且连板3~5)，对不上即淘汰——已淘汰100+条lift虚高但对齐0的噪声。'
        + '④20轮(第131~150轮/gen161)active 4→23，但今日共振池反从3涨到12只，全是消费/医药蓝筹，且这12只历史连板3~5次数全为0。'
        + '根因实测：真正区分连板3~5的是趋势动量(ret60差10pp/ret20差7/maGap60差6.8/amtTrend差6)，而closePos/bodyRatio/volRatio5等形态特征差≈0；'
        + '当前规则靠形态条件凑Wilson，对连板无区分力。**数量达标但质量未达标，v3.5池不上线**，页面埋伏池仍保持3只快照，只新增历史台账查询功能。'
        + '【v3.6.0 2026-12-06 用户：不要测T+20收益率】目标改为①找进新发启动强势票特征、进E前给埋伏信号，②统计强势票后续走势定最佳止盈日。'
        + '宪法 metricMode=strongHit：softJudge移除净收益>0/超额>0/收益Wilson/收益t四关，'
        + '改用命中强势票显著性(hitZ≥3 + hitWilson下界≥基线0.13%)防过拟合，保留覆盖0.5~5%/eliteLift≥1.5/命中≥3/alignRate≥0.6/追板FATAL，禁用依赖收益的特批轨。'
        + 'settle新增hitZ/hitWilsonLower指标。重封印hash 993414bc…。'
        + '止盈日研究(exit_day_analysis.js)：从埋伏日T收盘买入，强势票(连板3~5)T+3均+21.6%/T+5+37.8%/T+6+39.1%/T+7+39.3%(胜率100%)为峰值，'
        + 'T+8起回落、T+20约+34%——最佳止盈T+6~7非T+20；连板2的票T+4见顶、进E未连板T+3见顶。这是已知强势票后的止盈研究、非预测。页面板块③已加逐日走势表。'
        + '【v3.7.0 2026-12-06 时间分段有效性漏洞】诊断发现v3.6的75条active全样本hitZ3~8/alignRate0.6~0.89，'
        + '但在2026-09~11对24条真强势票【命中全为0】，市场同期每月实有7/5/12只强势票；2025年alignRate恒1.00(台账与面板同源，同义反复)。'
        + '根因=裁判只看全局alignRate，历史段把近段失效稀释。新增第八关：最近90天(起2026-08-28)强势命中≥1且近段alignRate≥50%，无近段指标fail-closed。'
        + 'settle新增recentN/recentEliteHit/recentAlignRate/recentCutoff；实测h5k5c50_v5(全样本hitZ8/lift5.6/对齐76%)被正确判REFUTED。'
        + '提示词同步近期真画像：强势票pullback20中位-14.5(ret60-12/volRatio5 1.14)，是深回踩+中期偏弱+温和放量，非旧高趋势浅回踩。重封印hash 3d65959a…。'
    },
    summary: {
      stamp: dates.length ? dates[0] : '',
      evidence: {
        generation: pop.generation || 0,
        evaluated: pop.evaluated || (E.heartbeat && E.heartbeat.evaluated) || 0,
        active: pop.active || 0,
        trialTotal: pop.trialTotal || 0,
        next: (function () {
          // 最新快跑方向优先，其次报告，最后兜底
          for (var i = fastLines.length - 1; i >= 0; i--) {
            if (fastLines[i] && fastLines[i].oneLine) return fastLines[i].oneLine;
          }
          return E.llmOneLine || (E.nextSteps && E.nextSteps[0]) || '继续积累样本，没过六关就不启用。';
        })()
      },
      freelab: {
        modelCount: (F.verified && F.verified.modelCount) || 0,
        passed: passed,
        byDim: byDim.join(' / '),
        pending: lp.totalPending || 0,
        settled: lp.totalSettled || 0,
        next: F.oneLine || (F.fundflow && F.fundflow.joinRate
          ? '资金流已接入 ' + (F.fundflow.joinRate * 100).toFixed(1) + '% 样本，继续补覆盖并把强势规律回验成模型。'
          : '继续补新数据与新特征，叙事假设先工程化再验。')
      }
    },
    days: dates.slice(0, 21).map(function (d) {
      return { date: d, items: items.filter(function (x) { return x.date === d; }) };
    }),
    caveat: '历史回测≠实盘前瞻；强势分是事后验证；触发数只是信号日命中，不构成投资建议。'
  };
}

var data = build();
fs.writeFileSync(OUT, '/* 自动生成 by tools/evolve/daily_log.js，勿手改 */\n'
  + 'window.AB_EVOLVE_DAILY = ' + JSON.stringify(data, null, 2) + ';\n', 'utf8');
console.log('[evolve-daily-log] 已写入 %s（%d 天 / %d 字节）', OUT, data.days.length,
  fs.statSync(OUT).size);
