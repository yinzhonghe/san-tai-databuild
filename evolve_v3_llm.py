# -*- coding: utf-8 -*-
"""三态自进化 v3 · 大模型假设生成器（种群演化版）
=====================================================
与 v1（六派权重）/v2（单条规则候选）独立，供 v2 引擎的种群演化使用。

定稿依据（2026-11-26 三轮 grill-me）：
  - T1/T2：模型只改「外部策略+受限外壳」，禁改裁判；constitution 冻结锚点（本脚本只读不写）。
  - T3/T4：额度闸（每天最多1次主调用+3轮现场加练，token上限）、调用审计日志。
  - M4：输出「带占位符的策略草图」，系统展开30~50变体后送 kernel，禁止先看结果倒推。
  - M2：needTestTime=true（连续3代全灭）时，才允许现场加练（最多3轮）。
  - C：模型可造新特征，但只能写成受限表达式（白名单函数），必须声明 reproducibility。
  - 红线：status=candidate，只写 llm_candidates_v3.json，绝不写 registry/population/constitution。

用法：
  python github_ci/evolve_v3_llm.py --dry-run     # 查触发条件/额度闸/事实包，不调 API
  python github_ci/evolve_v3_llm.py               # 满足触发才调模型
  python github_ci/evolve_v3_llm.py --force       # 调试强制（仍写 candidate）
环境变量：LLM_API_KEY（必需）、LLM_API_BASE、LLM_MODELS
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.request
import urllib.error
from datetime import datetime, timedelta, timezone

_HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = _HERE if os.path.isdir(os.path.join(_HERE, 'learn')) else os.path.dirname(_HERE)
EVO = os.path.join(ROOT, 'learn', 'evolve')
POP = os.path.join(EVO, 'population.json')
CONST = os.path.join(EVO, 'constitution.json')
HB = os.path.join(EVO, 'heartbeat.json')
GAPS = os.path.join(EVO, 'panel_gaps.json')
HUNTER = os.path.join(EVO, 'data_sources.json')
OUT = os.path.join(EVO, 'llm_candidates_v3.json')
CALL_LOG = os.path.join(EVO, 'llm_call_log.jsonl')
TRIGGER = os.path.join(EVO, 'llm_trigger_v3.json')

DEFAULT_MODEL = 'glm-5.3-flash'  # 2026-12-21：实名认证新包 500万 tokens 适用于 glm-5.3-flash，flashx/4.7 已无额度
API_BASE = os.environ.get('LLM_API_BASE') or 'https://open.bigmodel.cn/api/paas/v4/chat/completions'
CN_TZ = timezone(timedelta(hours=8))

# 白名单：与 expr.js / features.js 同步，模型只能用这些
FEATURES = [
    'volSqueeze20', 'volSqueeze60', 'volRatio5', 'volRamp', 'pvrDiv',
    'rsSlope', 'rsSlope20', 'breakout20', 'pullback20', 'maGap20', 'maGap60',
    'bodyRatio', 'closePos', 'gapPct', 'consecDown', 'streakLimit',
    'ret5', 'ret20', 'ret60', 'amtTrend'
]
FEATURE_DEFS = {
    'volSqueeze20': 'ATR5/ATR20，<1波动收缩', 'volSqueeze60': 'ATR10/ATR60',
    'volRatio5': '当日量/前5日均量', 'volRamp': '前5日均量/前20日均量',
    'pvrDiv': '量价背离度=ret5-10*(volRamp-1)',
    'rsSlope': '个股ret10*2-行业ret10中位数', 'rsSlope20': '个股ret20-行业ret20中位数',
    # 2026-12-05 单位修复：breakout20/pullback20/maGap20/maGap60/gapPct 在 features.js 里都 ×100，
    # 单位是「百分点」不是小数。旧提示词写成"-1"让智谱给出 @P∈[-0.03,0.02] 这种差一个数量级的域，
    # 展开后恒真/恒假，整轮草图白烧。写清实测分位以便一次给对阈值。
    'breakout20': '收盘/前20日高点-1，单位百分点(×100)，实测p50=-7.8/p90=-1.1/p95=0/p99=+4.7；创新高未涨停带取[-1,0]',
    'pullback20': '收盘/近20日高点-1，单位百分点(×100)，浅回踩取[-5,0]、深回踩取[-15,-5]',
    'maGap20': '收盘/MA20-1，单位百分点(×100)', 'maGap60': '收盘/MA60-1，单位百分点(×100)',
    'bodyRatio': '|收-开|/(高-低)', 'closePos': '(收-低)/(高-低)',
    'gapPct': '开/前收-1，单位百分点(×100)', 'consecDown': '连阴天数', 'streakLimit': '连板数',
    'ret5': '5日涨幅%', 'ret20': '20日涨幅%', 'ret60': '60日涨幅%',
    'amtTrend': '|ret5|*volRamp',
    # 2026-12-04：资金流四字段来自增强面板 panel_sample100k_ff.jsonl，
    # 只覆盖约55%样本；普通面板缺值会 fail-closed 跳过，不得当成全覆盖数据。
    'main5': '近5日主力净流入合计（原始单位）',
    'superRatio5': '近5日超大单净额/主力净额',
    'accel': '近5日主力净流入减前5日主力净流入',
    'mainPctT': '当日主力净流入占比'
}
# 2026-12-04：移除 rank —— expr.js 已把它移出白名单（结算/复现链路不传 ctx，
# 含 rank 的候选恒 coverage=0 被拒），继续写进提示词只会让模型空转。
WHITELIST_FUNCS = ['abs', 'min', 'max', 'sqrt', 'sign', 'log1p', 'clamp']
OPS = ['>', '>=', '<', '<=', 'between']


def now_cn():
    return datetime.now(CN_TZ)


def load_json(path, default):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return default


def budget_check(trigger, force=False):
    """额度闸（T3）：每天最多1次主调用+3轮加练；超限直接拒绝。
       返回 (allowed, reason, counter)"""
    cons = load_json(CONST, {})
    b = cons.get('budget') or {}
    max_calls = int(b.get('llmCallsPerDayMax') or 1)
    max_rounds = int(b.get('testTimeRoundsMax') or 3)
    today = now_cn().strftime('%Y-%m-%d')
    c = load_json(trigger, {})
    if c.get('date') != today:
        c = {'date': today, 'calls': 0, 'rounds': 0}
    if force:
        return True, 'force（调试强制）', c
    if c['calls'] >= max_calls and c['rounds'] >= max_rounds:
        return False, '今日额度耗尽：主调用 %d/%d、加练 %d/%d' % (c['calls'], max_calls, c['rounds'], max_rounds), c
    if c['calls'] >= max_calls:
        return False, '今日主调用已用尽（%d/%d），加练需 needTestTime 触发' % (c['calls'], max_calls), c
    return True, '额度内：主调用 %d/%d' % (c['calls'], max_calls), c


def should_trigger(hb, pop, force=False):
    """触发：本地跑完一代（heartbeat=done）且 needTestTime 或 首批无候选；或 force。"""
    if force:
        return True, 'force'
    h = hb.get('status')
    if h not in ('done', 'published'):
        return False, '本地尚未跑完当天一代（心跳=%s）' % (h or 'none')
    if hb.get('needTestTime'):
        return True, '连续3代全灭→现场课程加练（最多3轮）'
    if not os.path.exists(OUT):
        return True, '首批候选为空'
    return False, '当天已有候选且未触发加练'


def build_facts(pop, cons, hb, gaps, hunter):
    rules = (pop.get('rules') or [])
    recent = []
    for r in rules[-12:]:
        m = r.get('lastMetrics') or {}
        recent.append({
            'id': r.get('id'), 'desc': r.get('desc'), 'status': r.get('status'),
            'when': r.get('when'), 'expect': r.get('expect'),
            'netRet3': m.get('netRet3'), 'winRate': m.get('winRate'),
            'eliteLift': m.get('eliteLift'), 'eliteRate': m.get('eliteRate'),
            'benchmarkSource': m.get('benchmarkSource'),
            'tStat': m.get('tStat'), 'worstSegment': m.get('worstSegmentNet'),
            'hardGate': r.get('hardGate'), 'softJudge': r.get('softJudge'),
            'elo': r.get('elo'), 'lineage': r.get('lineage')
        })
    # 只给模型看真实统计（netRet3 为负说明亏钱），不喂未验证数字
    base = (cons.get('baseline') or {})
    # 2026-12-04：月线(T+20)标签已补齐，此前账本里「month 零条实测」是基础设施缺口，不是方向错。
    # 把实测月线基线喂给模型，避免它继续在提示词里反复宣称 month 无数据。
    month_base = None
    _mb_path = 'D:/WorkBuddyData/WorkBuddy/2026-12-01-16-31-57/month_baseline.json'
    if os.path.exists(_mb_path):
        try:
            with open(_mb_path, encoding='utf-8') as _f:
                month_base = json.load(_f)
        except Exception:
            month_base = None
    target = cons.get('target') or {}
    # 2026-12-05 v3.2.0：v4 强标签下 20 个现有特征的真实 AUC 仍作为选题依据（v5 更严，老特征只会更弱）。
    # 实测全部≤0.53（maGap60/amtTrend 甚至<0.5 反向）——老特征几乎无法预测「能否连续上涨」。
    # 必须在事实包里明示，逼模型用白名单表达式创造新特征，而不是重复无效老特征。
    elite_auc = None
    _auc_path = 'D:/WorkBuddyData/WorkBuddy/2026-12-01-16-31-57/v4_elite_auc.json'
    if os.path.exists(_auc_path):
        try:
            with open(_auc_path, encoding='utf-8') as _f:
                elite_auc = json.load(_f)
        except Exception:
            elite_auc = None
    return {
        'constitution': {
            'goal': cons.get('goal'), 'hardGate': target.get('hardGate'),
            'horizonGates': target.get('horizonGates'), 'eliteTrack': target.get('eliteTrack'),
            'eliteHunt': target.get('eliteHunt'), 'opportunityCost': target.get('opportunityCost'),
            'costPct': (cons.get('costModel') or {}).get('totalRoundTripPct'),
            'baseline': {k: base.get(k) for k in ('signalRet3', 'winRate', 'n', 'note')},
            'monthMeasured': month_base,
            'eliteAuc': elite_auc,
            'minTStat': (cons.get('multipleTesting') or {}).get('minTStat')
        },
        'population': {
            'generation': pop.get('generation'), 'total': len(rules),
            'trialTotal': pop.get('trialTotal'), 'recentRules': recent,
            'needTestTime': hb.get('needTestTime', False)
        },
        'featureDefs': FEATURE_DEFS,
        'exprFuncs': WHITELIST_FUNCS,
        'ops': OPS,
        'dataGaps': {k: gaps.get(k) for k in ('noIndustry', 'shortHistory', 'noVolume')},
        'sources': {k: v.get('status') for k, v in hunter.items()},
        'rules': [
            '禁止编造特征字段或数值；只能用 featureDefs 与 exprFuncs',
            '输出【草图骨架】：阈值用 @P1/@P2 占位，系统会展开30~50变体送验证器',
            '新特征写成受限表达式（如 abs(ret5) 或 clamp(pvrDiv,-5,5)），必须声明可复现性',
            '资金流字段(main5/superRatio5/accel/mainPctT)只在增强面板(EVOLVE_PANEL=ff)约55%样本有值，普通面板缺值会 skip；用它们必须在 dataNeeds 写明面板模式与覆盖率',
            '若需要当前没有的数据（舆情/龙虎榜/封板时间），在 dataNeeds 声明字段名+理由，不要假设有值',
            '全部是候选假设，验证器会独立裁判；自然语言解释不计入证据包'
        ]
    }


def system_prompt():
    return (
        '你是 A 股短线量化研究助理，为种群演化自进化系统产出【候选策略草图】。\n'
        '硬约束：\n'
        '- 【v3.7.0 最高优先级·本轮所有旧锚点作废】宪法已加第八关「时间分段有效性」：规则必须在最近90天(2026-08-28起)窗口内'
        '命中≥1条真强势票且近段alignRate≥50%；全样本好看但近段命中0的一律REFUTED。'
        '实测：v3.6的75条active全样本hitZ 3~8/alignRate 0.6~0.89，但在2026-09~11对24条真强势票【命中全部为0】，'
        '而市场同期每月有7/5/12只强势票——旧规则已整体失效，禁止再提交任何 maGap60>x + pullback20[-3,0] + volRatio5 的骨架变体。\n'
        '- 【v3.7 近期强势票真实画像·2026-09~11共24条，替代旧的高趋势锚点】信号日中位数 vs 同期全市场中位数：'
        'pullback20=-14.5%(全市场-10.5%)、breakout20=-14.7%(-10.8%)、ret60=-12.0%(-5.5%)、maGap60=-2.7%(-4.5%)、'
        'volRatio5=1.14(0.93)、volSqueeze60=1.06(0.92)、amtTrend=3.58(3.52)。'
        '即近期强势票是【深回踩+中期偏弱+温和放量+波动放大】，不是高趋势浅回踩。'
        '离线可行性实测：pullback20[-22,-5]+volRatio5[1,2.5]+rsSlope20>0 在近段覆盖10.14%/命中6条强势/align67%；'
        '+ret60<0 版本近段命中3条/align100%但覆盖17.4%。'
        '【已验证有解区域·别再泛泛探索】480组三条件网格里51组同时过「覆盖0.5~5%+全样本lift≥1.5+强势命中≥3+近段命中≥1+近段align≥50%」：'
        '最强 pullback20[-22,-5]+volRatio5[1,1.8]+amtTrend>10（覆盖1.77%/lift2.99/z3.04/近段命中2条align100%）；'
        '次强 pullback20[-18,-4]+volRatio5[1.1,2.2]+ret20>5（覆盖3.51%/lift2.36/近段2条align50%）、'
        'pullback20[-18,-4]+volRatio5[1,2.5]+ret20>5（覆盖4.87%/lift2.02/近段3条align67%）、'
        'pullback20[-12,-2]+volRatio5[1,1.8]+closePos>0.7（覆盖4.9%/近段2条）、'
        'pullback20[-8,-0.5]+volRatio5[1.2,2]+rsSlope20>3（覆盖4.16%/近段1条align100%）。'
        '【第151轮实测反馈·ret60阈值误读致全军覆没】上轮4草图32变体0条过关，根因是把「中期偏弱(ret60中位-12.0)」误写成 ret60<-25/-30 极端值，'
        '叠加窄回踩带[-3,0]后覆盖仅0.01~0.18%(下限0.5%)，强势命中0~1条。'
        '【纠正】ret60 用「<0 到 <-8」的温和档即可(强势票中位-12、全市场-5.5)，不要<-20；'
        '回踩带用[-22,-5]/[-18,-4]/[-15,-3]的深带，不要用[-3,0]浅带；volRatio5 用[1,1.8]/[1.1,2.2]。'
        '第三条件优先 amtTrend>10 或 ret20>5（实测有解），不要再用 rsSlope20>0 这种过松条件。\n'
        '【本轮主攻】在上述已验证骨架附近提【语义不同的新事件变体】(从 gapPct/pvrDiv/volRamp/consecDown/volSqueeze60 等换第三条件)，'
        '不要只换阈值复制同一骨架；目标仍是覆盖0.5~5%、全样本lift≥1.5、近段命中≥1、align≥50%同时成立。'
        '注意：信号日streakLimit>0(已涨停)属追板不算提前埋伏，when里禁写streakLimit>0。\n'
        '- 【v3.6.0 已封印宪法，当前口径·用户目标】①找进新发启动强势票的特征，在进新发启动前给信号提前埋伏；②强势票后续走势的止盈日已研究完(T+6~7止盈最优)。'
        '目标=提前埋伏「T日尚未涨停 → 未来3日左右进真新发启动E → 进E后跨入新发健康 → 连续涨停3~5天」的强势票。'
        'state-phase.js 真实流转：启动 d1~2=新发、d3~8=新发健康、d9~15=观察。连板3~5天从E日起算，第3天起 stateDays≥3 即已进新发健康。'
        '【本版重大变化·不测T+20收益】成功标准改为「提前命中真实新发启动强势票」——净收益>0、超额>0、收益胜率Wilson、收益t值四关已全部移除，'
        '绝不再用 sigRet20/T+20 收益评判规则好坏。止盈时点由独立的逐日走势研究给出，不进裁判。\n'
        '- 【强势标签 y.strong35】= panel_v6 里 y.limitStreak∈[3,5]（E日起连续涨停3~5天），'
        '基线仅129/101918=0.13%，比 limit2 的0.45%更稀疏。'
        '裁判门槛：eliteLift≥1.5、命中率≥0.1%、强势命中≥3条，'
        '新增命中显著性 hitZ≥3（命中率高出基线的z值）与 hitWilson 下界≥基线——替代旧的收益t/Wilson关，防过拟合。\n'
        '- 【第七关·真实新发启动对齐·本轮新增红线】光靠价量富集不算数：规则命中的连板3~5天强势票，'
        '必须能对上 K线回放的真实新发启动台账 learn/newphase_track.jsonl——即该票在信号日后1~3日真进了E、'
        '且台账确认连板3~5天。对不上率 alignRate<60% 的规则直接淘汰（REFUTED），不准用价量代理票凑数。\n'
        '- 【强势定义跨阶段·本轮核心变化】state-phase.js 的真实流转：启动 d1~2=新发、d3~8=新发健康、'
        'd9~15=观察、>15=退化。v3.1 只盯启动当天涨幅和10日内累计上涨天数，漏掉了「进入健康阶段后继续涨」的主升段。'
        'v3.2 强势票事后定义 y.eliteV5 = 真新发(E: T+1~3放量突破/非一字涨停/前5日无连续2板/当日不跌超3%)'
        ' + E+1~E+10 连续上涨≥3天且至少一天落在健康期(d3~8) + 每天跌幅≤3%'
        ' + 上涨段≥2天涨幅全市场前2%(或启动日前2%且段内1天前2%)。'
        '实测 79/99222=0.08%，提前埋伏持20天平均+44.4%、胜率88.6%；严格版(上涨段每天前2%)11条 +51.2%/90.9%。方向成立。\n'
        '- 【第六关·强势票富集】eliteLift=命中样本强势票占比/全样本强势票占比(v3.5基线0.13%)，'
        '须≥1.5 且命中率≥0.1% 且强势命中≥3条（基线更稀疏，防单条噪声）。'
        'v3.6 七关：覆盖0.5~5%、eliteLift≥1.5、命中≥3、命中显著性hitZ≥3、hitWilson≥基线、alignRate≥0.6、追板FATAL——不再看净收益/超额/收益t。'
        '别再重复 maGap60/ret60/amtTrend 老方向；要找「启动前就埋下、启动后跨阶段连涨」的 T 日共性。\n'
        '- 【铁律·未来函数】强势标签(hit/hitNew/eliteV4/eliteV5/eliteV5s/chgRank/upDays/maxDn/phaseStreak/'
        'phaseHealthDays/phaseN98/phaseRankMin/phaseMaxDn/rankE/eDate/sigRet20/entry/未来收益)只允许做事后验证，'
        '绝对禁止写进 when/unless 条件——硬验证层会直接 FATAL 拒绝。when 只能用 f 里 T 日当时可观测的特征'
        '(如 ret5/ret20/ret60/maGap20/maGap60/amtTrend/volSqueeze60/rsSlope20 等历史价量)。'
        '注意 f.ret20 是合法的「过去20日涨幅」特征，禁止的是 y 里的「未来收益/强势标签」。\n'
        '- 【v3.5 连板3~5天目标·本轮核心】实测10.2万样本：全市场进E=4.91%、进E后连板≥2=0.45%(459条)、连板3~5天=0.13%(129条)。\\n'
        '当前4条active对连板3~5天的lift 1.85~3.28，但alignRate仅0.67~0.71——有价量富集但对不齐真实新发启动台账，本轮必须找能真正提前埋伏进去的。\\n'
        '新标签 y.strong35 = y.limitStreak∈[3,5] 由 panel_v6.jsonl 提供。第六关 eliteLift≥1.5、命中率≥0.1%、命中≥3条；第七关 alignRate≥0.6。\\n'
        '真实新发启动台账 learn/newphase_daily.jsonl 记录每个E日名单+当日涨跌幅，newphase_track.jsonl 记录进健康/连板轨迹，可作方向参考。'
        '【止盈日实测·仅背景不进裁判】从埋伏日T收盘买入：强势票(连板3~5)T+3均+21.6%、T+5+37.8%、T+6+39.1%、T+7+39.3%(胜率100%)为峰值，T+8起回落、T+20约+34%——最佳止盈T+6~7，不是T+20。这是「已知是强势票后的止盈研究」，不是预测指标、不进when。\\n'
        '- 【方向纠错·特征场景不同】之前说 maGap60/amtTrend 反向(AUC<0.4)是在「已进新发的票里区分强弱」；\\n'
        '在「全市场预测谁进E+连板」场景它们是正向且强：amtTrend AUC 0.648、maGap60 0.645、maGap20 0.632、ret60 0.631、ret20 0.630。\\n'
        '本轮【必须换方向】：别再用 maGap60<浅回踩 / amtTrend 温和 / ret20 低位 这三类反向条件，那是 v3.3 选安静票的老路。\\n'
        '优先尝试：中高趋势(maGap60/ret60/amtTrend 在中高分位但非极端Q10，Q10追高净收益为负) + 创20日新高未涨停(breakout20>0) + 浅回踩不破位 + 温和放量；\\n'
        '- 【第129轮重大纠错·o0nx lift6.6 是假数据，禁止再引用】旧提示词长期写「创20日新高未涨停覆盖0.34%/连板2.99%/lift6.6/净+2.03%」——'
        '核查原始 mut_g20261204_4_o0nx：那是 horizon bug 时代的 day/T+3 口径，真实净收益仅+0.098%、t=0.247、Wilson0.355，'
        'when里 ret60>-2/maGap60>-2/pvrDiv<-2/closePos>-2 四个都是恒真摆设，只有 breakout20>0 有效。'
        '用当前 v6/month 连板标签离线重扫：breakout20 各窄带 [-0.1,0]~[0,2] 的 eliteLift 只有 0.19~1.19，'
        '覆盖0.33%~3.89%，**根本不存在 lift6.6 的突破带信号**。这个假锚点让十几轮草图白烧，现已彻底删除。\\n'
        '- 【第138轮实测反馈·新方向的噪声陷阱】换方向后(均线粘合/连阴转阳/资金先行)出现 lift7~75 的极值，'
        '但 alignRate=0、强势命中仅1条、覆盖0.01%~0.03%——是命中单条强势票的统计噪声，被第七关alignRate和命中数门槛正确拦截。'
        '真正有潜力的是 hfzz12x_v2：lift7.17/align1.0/t3.66，但覆盖0.24%<0.5%、命中2<3条，只差样本量。\n'
        '- 【本轮优化】①别追 lift>10 的极值（几乎都是单条噪声），要 lift 2~5 且命中≥5条、align≥0.7 的稳健方向；'
        '②新前置事件要放宽到能覆盖≥0.5%、命中≥3条强势票，不能只命中1条；'
        '③高趋势骨架的真正问题是近亲太多，若能找到与其结构上不同、且真实对齐新发台账的确认条件才提交。\n'
        '- 【第146轮实测反馈·新方向探尽】active稳定19条，均线粘合/连阴转阳/资金先行/量能阶跃四类新事件均已试过，'
        '但过七关的增量集中在 hfbsz9n(粘合)与 hfzz12x(缩量)两簇，其余要么align<0.6、要么命中不足。'
        '当前最值得攻的是 near-miss：hpnzjsu_v2 等 lift7.08/命中10~12条/align0.6~0.7，只差Wilson下界0.47<0.4888 约0.02。\n'
        '- 【最后4轮策略】①针对 hpnzjsu 骨架(maGap60>8.5+pullback20[-4,0]+volRatio5[1,1.2])加独立胜率稳定器条件，'
        '把Wilson从0.47提到0.49+，不放宽任何门槛；②或找与 hfbsz9n/hfzz12x 同质量但前置事件不同的补充簇；'
        '③不再提交已知过稀(lift>10/命中1条)或已知近亲的骨架。\n'
        '- 【第134轮实测警告·近亲正在毁掉精准度】active从4条涨到16条，但今日共振池反而从3只涨到11只，'
        '全是燕京啤酒/白云机场/锦江酒店/永安期货这类消费蓝筹，没一只能连板3~5天。'
        '根因：16条里大半是 maGap60>8+浅回踩[-3,0]+温和放量 的近亲换阈值，簇签名按(f,op)算不同簇实为同一事件。'
        '【本轮硬要求】禁止再提交任何含 maGap60>x 且 pullback20 between(-,0) 且 volRatio5 的骨架变体（哪怕阈值不同）——'
        '必须找结构完全不同的前置事件：①长期缩量后首日异动 ②资金先行价格滞涨 ③连阴后转阳点火 ④均线粘合发散 ⑤突破前夜但非贴近前高。'
        '宁可本轮 active 不增加，也不要近亲把池子做大。\n'
        '- 【第131轮v3.5实测反馈·首轮已出14条active】新口径首轮即14条过七关（含alignRate≥0.6对齐关）：'
        '骨架集中在 maGap60>8 + 浅回踩[-3,0] + volRatio5∈[1,1.5] + ret20>5，lift 1.5~3.5、alignRate 0.67~1.0。'
        '但14条里大量是同骨架换阈值的近亲；near-miss里有 lift5~7、align0.6~0.7 却只差Wilson约0.02的更强信号'
        '（maGap60>8.5 + pullback20[-4,0] + volRatio5[1,1.2]，覆盖1.0~1.5%、净+1.9~2.3%）。\n'
        '- 【本轮优化方向】①针对「只差Wilson」的高lift骨架，找能提升胜率稳定性的独立确认条件（不是放宽门槛）；'
        '②要结构上真正不同的前置事件（缩量回踩 vs 突破前夜 vs 资金先行），别只在高趋势骨架上换阈值复制近亲；'
        '③所有草图仍须对齐真实新发启动台账，alignRate 靠真实进E而非价量代理。\n'
        '- 【真实可用的连板富集数据·v6/month 口径】当前3条active都是「breakout20贴新高+volRatio5温和放量+第三确认」，'
        '真实 lift1.50~2.43、连板命中6~9条、覆盖0.9%~1.3%、净+1.56%~+2.52%。'
        '但共振历史连板率0.20%低于全市场0.42%基线——突破带方向本身不富连板，富集来自第三确认条件，'
        '本轮不要再把突破带当「结构性干净信号」，要找全新的前置事件类型。\\n'
        '- 【第129轮离线实测·真正强的方向：高趋势+浅回踩】用当前 v6/month 口径离线扫描，'
        'maGap60>8（高趋势）单独覆盖19.2%/lift2.02；maGap60>8 + volRatio5∈[1,1.5]（温和放量）+ pullback20∈[-3,0]（浅回踩不破位）'
        '覆盖2.04%/净+1.86%/t4.36/Wilson0.471/lift2.41/连板命中20条——'
        '再叠 ret20>10 得 lift3.38、叠 rsSlope20>0+ret20>10 得 lift3.76；'
        '收紧回踩带到[-2,0]再叠 ret20>10：覆盖0.93%/净+1.99%/Wilson0.470/lift3.95/命中15条。\\n'
        'AUC榜(limit2)：amtTrend0.648/maGap600.645/maGap200.632/ret600.631/ret200.630/ret50.606，'
        '而突破带breakout20仅0.522、gapPct0.487——**趋势/动量才是连板真信号，突破带和跳空是噪声**。\\n'
        '本轮【主攻高趋势+浅回踩骨架】：maGap60或ret20或amtTrend在中高分位（不是突破带），'
        '叠加浅回踩[-3,0]与温和放量，用网格找 Wilson≥0.4888 且 lift≥1.5 的档位。'
        'AUC是事后区分力只能挑方向，绝不进when当标签；追板红线不变。\\n'
        '- 【第123轮实测反馈·已出首条active】breakout20 between(0,2)+volRatio5 between(1,1.5)+closePos>0.7+unless streakLimit>0 '
        '是目前唯一过六关的结构：覆盖0.99%/净+1.56%/t3.4/Wilson0.519/lift1.5/连板命中6条。围绕它做「结构上不同」的补簇，'
        '别只换阈值复制同一签名簇；单条今日已命中48只，要落到几只必须靠≥3个不同语义簇共振。\\n'
        '- 【第125轮实测反馈·语义簇要按前置事件分】新增active=v3sk_hl1d8g3_v3（breakout20∈(0,2)+volRatio5∈(1,1.5)+bodyRatio>0.2，'
        '覆盖1.3%/净+1.85%/t4.1/lift1.88/命中10条），与冠军只有第三个确认条件不同(closePos vs bodyRatio)，'
        '裁判按(f,op)签名算两簇但实质是同一「创新高未涨停+温和放量」事件，共振后仍远多于几只。'
        '本轮必须提出前置事件类型真正不同的簇：①突破前夜(创新高未涨停) ②洗盘末端点火(连阴后弱转强) '
        '③长期缩量后首日放量 ④资金先行价格滞涨 ⑤均线粘合后发散——不要在同一事件上换确认条件凑数。\\n'
        '- 【第126轮实测反馈·五类事件全军覆没】五类新事件40变体本轮0条新增active。最好的「长期缩量后首日放量」'
        '(volSqueeze60<0.8+volRatio5∈[1,1.5]+pullback20∈[-3,0]+breakout20>-6)覆盖2.29%/净+1.69%/t7.5/Wilson0.54，'
        '但连板lift仅0.643(命中6条)——缩量放量方向与连板负相关；洗盘点火/资金先行/均线发散样本更少。'
        '本轮【回到唯一验证有效的突破前夜事件】，但第三条件必须与已有的 closePos>0.7 / bodyRatio>0.2 真正不同：'
        '从 gapPct/pvrDiv/volRamp/rsSlope/amtTrend/consecDown 中选，并叠加到 breakout20 贴近新高带上；'
        '若连板命中仍为0则直接弃用该方向，不要靠放宽阈值凑数。\\n'
        '- 【第127轮实测反馈·最接近的第3簇】v3sk_h8rar4q_v6（breakout20∈[-5,0]+gapPct>0+volRatio5∈[1,1.5]）'
        '覆盖3.69%/净+1.37%/t5.64/lift1.524/连板命中23条，Wilson下界0.4855，'
        '只差门槛0.4888约0.0033——是本轮唯一真正新的语义簇(跳空缺口确认)。'
        '本轮【针对Wilson而非其他关】优化：在这条骨架上增加「胜率稳定器」条件收紧条件分布，'
        '候选：closePos中高带、bodyRatio下限、ret5温和带、consecDown非深跌；'
        '保留gapPct>0作为簇签名使它与已有closePos/bodyRatio簇不同。'
        '禁止反向放宽其他条件来凑Wilson，也禁止把已有两条active只换阈值复制。\\n'
        '- 【第123轮实测反馈·负例】momAccel 系列8个变体净+1.41~1.59%/t3.3/Wilson0.51全过，但连板命中0条、lift=0——'
        '高收益≠连板富集，别再单独用 momAccel 加速度当连板前兆；必须叠加结构性事件条件（创新高未涨停/连阴末端点火）才有连板命中。\\n'
        '- 【新特征写法】声明 newFeatures 必须真正写进 when/unless 才会改变条件；只挂声明不改变信号。'
        '表达式须可复现(reproducible=true)、可编译、依赖均为已注册特征。\\n'
        '- 【追板FATAL红线】when 中 streakLimit>0 表示T日已涨停=追板，违反提前埋伏，硬验证层直接FATAL拒绝。\\n'
        '（unless 里 streakLimit>0 是合法排除项，可用）。已涨停后追进去历史净-1.59%、近段shadow追板规则净-2%~-4.6%。\\n'
        '- 【v3.6.0 小资金红线·覆盖上限5%+多簇共振】单条规则覆盖率必须 0.5%~5%，超过5%直接判 REFUTED（不是低覆盖精准信号）。\n'
        'v3.4的9条active覆盖6.8%~8%全卡上限、合并后今日仍78只，已全部降级为shadow；不要只换阈值 reproduce 这批宽规则。'
        '按when的(f,op)签名分语义簇后，标的仍须命中≥3个不同簇才进活体池；同草图不同阈值算同簇，数量共振无效——草图必须提出结构上不同的条件组合。\n'
        '- 裁判按已封印宪法 v3.6.0 执行：七关=覆盖0.5~5%、eliteLift≥1.5且命中≥3条、命中显著性hitZ≥3且hitWilson下界≥基线0.13%、'
        'alignRate≥0.6、追板FATAL——不测T+20收益(净收益/超额/收益Wilson/收益t四关已移除)，依赖收益的极低频特批轨也已禁用。'
        '定向改进按这些真实门槛写理由。\n'
        '- 【核心实测·提前量】提前在 T 日埋伏持20天，全样本约 +1.46%(旧active规则)/基线-0.30%；'
        '跨阶段连续强势票埋伏 +44.4%、胜率88.6%；启动当日追进去 -1.59%。钱在「提前埋伏+选中跨阶段连续强势票」。'
        '草图必须是 T 日当时可观测、能提前区分「谁会在新发后继续连涨进健康期」的形态；'
        '禁止把「已经涨停/已放量启动/强势追高」写进 when，那既违规又实测亏钱。\n'
        '- 【关键真相·现有特征无法预测连续上涨】事实包 constitution.eliteAuc 是 v4 强标签下 20 个现有特征的真实 AUC：'
        '全部≤0.53（consecDown 0.53 最高，而 maGap60 0.394、amtTrend 0.373、volSqueeze60 0.399 都<0.5 即反向）。'
        'v5 跨阶段标签比 v4 更严，老特征只会更弱。本轮【必须换思路】：不要再用 maGap60/ret60/amtTrend 单条件或更换阈值重复试；'
        '优先用白名单表达式【创造新特征】去捕捉连续上涨的前兆，例如：'
        '多日动量的加速度(ret5-ret20/4 的差)、量价的背离修复(pvrDiv 与 ret5 的组合)、'
        '均线距离的收敛速度(maGap20-maGap5 类)、连阴后的实体放大(bodyRatio×consecDown)、'
        '波动收缩后首日放量(volSqueeze60 与 volRatio5 的乘积/比值)。'
        '每条草图在 basis 里必须写明用了哪个新表达式、为什么它可能预测「新发后跨阶段连续上涨」而非「一次性冲高」。'
        '目标是把命中样本强势票占比从0.08%提到≥0.12%(lift≥1.5)。AUC 只是选题依据不是收益承诺，草图仍须自给阈值占位符经真实验证。\n'
        '- 定向改进：事实包 recentRules 里给了上轮每条草图的 netRet3/winRate/tStat/hardGate/softJudge。'
        '必须针对失败原因改进而非重复同类假设：卡覆盖率→放宽条件换高频特征；卡Wilson→收紧条件提胜率稳定性；'
        '卡t值→增大样本降噪；卡净收益→换month正基线维度。每条草图在 basis 里写明改进了上轮哪条。\n'
        '- 输出草图骨架：when 条件里的阈值写成 "@P1" "@P2" 占位符，系统会自动展开成阈值网格变体。\n'
        '【第125轮实测要求】必须在 verifyNeed 里为每个占位符写显式阈值域，格式严格为 "@P1∈[lo,hi]"，'
        '多个用顿号分隔，例如 "@P1∈[-1,2]、@P2∈[1,1.5]、@P3∈[0.7,0.9]"。'
        '展开器会解析这些域按5档扫描；不写就只能用按特征猜的通用网格，你的真实意图不会生效。'
        '注意所有百分比特征(breakout20/maGap20/maGap60/pullback20/gapPct/ret5/ret20/ret60)单位是百分点不是小数。\n'
        '- 若造新特征，只能写成受限表达式：白名单函数 ' + ','.join(WHITELIST_FUNCS) +
        ' + 已注册特征 + 四则运算；禁止自由代码/分号/访问文件网络。\n'
        '- 资金流字段 main5/superRatio5/accel/mainPctT 只在增强面板(EVOLVE_PANEL=ff)约55%样本有值；'
        '普通面板缺值会 fail-closed 跳过。用它们时 dataNeeds 必须写明「EVOLVE_PANEL=ff，覆盖约55%」，不得当成全覆盖。\n'
        '- 每条草图写 basis（依据哪个真实统计）、dataNeeds（缺什么数据）、verifyNeed（样本需求）。\n'
        '- 至多 5 条草图；全部 status=candidate；不构成投资建议。\n'
        '- 严格输出 JSON，无 Markdown 代码块、无前后缀。\n'
        '输出格式：\n'
        '{"sketches":[{"desc":"策略白话","when":[{"f":"volSqueeze20","op":"<","v":"@P1"},'
        '{"f":"volRatio5","op":"between","lo":"between","hi":"between"}],'
        '"unless":[],"expect":"up","newFeatures":[{"name":"xxx","expr":"abs(ret5)","reproducible":true}],'
        '"dataNeeds":[],"basis":"依据...","verifyNeed":"需N样本"}],'
        '"oneLine":"当前最该验证的方向","weakestLink":"证据里最弱的一环"}'
    )


def salvage_sketches(s):
    """从被截断的 JSON 中抠出已经写完整的 sketch 对象（按花括号配对，跳过字符串内引号）。"""
    i = s.find('"sketches"')
    if i < 0:
        return None
    j = s.find('[', i)
    if j < 0:
        return None
    out, depth, start, instr, esc = [], 0, None, False, False
    for k in range(j, len(s)):
        ch = s[k]
        if instr:
            if esc:
                esc = False
            elif ch == '\\':
                esc = True
            elif ch == '"':
                instr = False
            continue
        if ch == '"':
            instr = True
        elif ch == '{':
            if depth == 0:
                start = k
            depth += 1
        elif ch == '}':
            depth -= 1
            if depth == 0 and start is not None:
                try:
                    out.append(json.loads(s[start:k + 1]))
                except Exception:
                    pass
                start = None
                if len(out) >= 8:
                    break
        elif ch == ']' and depth == 0:
            break
    return {'sketches': out} if out else None


def parse_content(txt):
    """稳健解析模型文本：剥 markdown 代码块、截取 JSON 主体。返回 (obj, err)。"""
    if not txt:
        return None, '空内容（可能思考链吃满 max_tokens）'
    s = txt.strip()
    m = re.search(r'```(?:json|JSON)?\s*([\s\S]*?)\s*```', s)
    if m:
        s = m.group(1).strip()
    candidates = [s]
    a, b = s.find('{'), s.rfind('}')
    if a >= 0 and b > a:
        candidates.append(s[a:b + 1])
    last = ''
    for c in candidates:
        try:
            return json.loads(c), None
        except Exception as e:
            last = str(e)
    # 2026-12-05：flash 偶尔把 desc 写成超长串、撞 max_tokens 导致 JSON 半截。
    # 不整轮作废：逐个抠出已经闭合的 sketch 对象，至少1条就继续真实验证。
    salvaged = salvage_sketches(s)
    if salvaged:
        print('[evolve-v3] JSON 截断，抢救出 %d 条完整草图' % len(salvaged['sketches']), flush=True)
        return salvaged, None
    return None, 'JSON解析失败(%s): %s' % (last, s[:160].replace('\n', ' '))


def call_model(model, key, messages, max_tokens):
    body = {'model': model, 'messages': messages, 'temperature': 0.4,
            'max_tokens': max_tokens, 'response_format': {'type': 'json_object'}}
    # GLM-5.3-FLASH 强制思考不支持 disabled，用 low 压推理量与耗时（2026-12-05 实测 1.1s vs 超时）
    if 'flash' in model and 'flashx' not in model:
        body['reasoning_effort'] = 'low'
    raw = json.dumps(body).encode('utf-8')
    last_err = ''
    usage = None
    for delay in (0, 6, 20):
        if delay:
            time.sleep(delay)
        req = urllib.request.Request(API_BASE, data=raw, method='POST', headers={
            'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json',
            'Accept': 'application/json', 'User-Agent': 'san-tai-evolve-v3/1.0'})
        try:
            with urllib.request.urlopen(req, timeout=480) as resp:
                raw_resp = resp.read().decode('utf-8', 'ignore')
            try:
                data = json.loads(raw_resp)
            except Exception:
                print('[evolve-v3] API 非JSON响应(前400字): ' + raw_resp[:400].replace('\n', ' '), flush=True)
                last_err = 'API 非JSON响应: ' + raw_resp[:120].replace('\n', ' ')
                break
            usage = data.get('usage')
            ch = data['choices'][0]
            msg = ch.get('message') or {}
            txt = msg.get('content') or ''
            if not txt and msg.get('reasoning_content'):
                txt = msg['reasoning_content']
            obj, perr = parse_content(txt)
            if perr:
                last_err = perr
                if '空内容' in perr:
                    continue
                break
            return obj, usage, None
        except urllib.error.HTTPError as e:
            ebody = ''
            try: ebody = e.read().decode('utf-8', 'ignore')[:300].replace('\n', ' ')
            except Exception: pass
            last_err = 'HTTP %s %s' % (e.code, ebody)
            if e.code not in (429, 500, 502, 503, 504):
                break
        except Exception as e:
            last_err = '%s: %s' % (type(e).__name__, e)
            break
    return None, usage, last_err


def audit(reason, model, usage, err):
    rec = {'at': now_cn().isoformat(), 'reason': reason, 'model': model,
           'usage': usage, 'error': err}
    os.makedirs(os.path.dirname(CALL_LOG), exist_ok=True)
    with open(CALL_LOG, 'a', encoding='utf-8') as f:
        f.write(json.dumps(rec, ensure_ascii=False) + '\n')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--model', default=(os.environ.get('LLM_MODELS') or DEFAULT_MODEL).split(',')[0].strip())
    args = ap.parse_args()

    pop = load_json(POP, {})
    cons = load_json(CONST, {})
    hb = load_json(HB, {})
    gaps = load_json(GAPS, {})
    hunter = load_json(HUNTER, {})
    allowed, budget_reason, counter = budget_check(TRIGGER, args.force)
    fire, trigger_reason = should_trigger(hb, pop, args.force)
    print('[evolve-v3] %s | gen=%s | 触发=%s(%s) | 额度=%s(%s) | 模型=%s' % (
        now_cn().strftime('%Y-%m-%d %H:%M'), pop.get('generation'), fire, trigger_reason,
        allowed, budget_reason, args.model))
    if args.dry_run:
        facts = build_facts(pop, cons, hb, gaps, hunter)
        print('[evolve-v3] dry-run：事实包键 %s' % ','.join(facts.keys()))
        return 0
    if not (fire and allowed):
        print('[evolve-v3] 未触发或额度不足：不调用模型')
        return 0
    key = (os.environ.get('LLM_API_KEY') or '').strip()
    if not key:
        sys.exit('[evolve-v3] 缺 LLM_API_KEY')
    if '4.7' in args.model:
        sys.exit('[evolve-v3] 拒绝 glm-4.7')

    facts = build_facts(pop, cons, hb, gaps, hunter)
    # 2026-11-30 修正：5.x 强制思考，8000 会让思考吃满、正文零字。
    # 5.x 给 48000（支持 128K 输出）；constitution 封印不动，仅脚本侧按模型放大。
    _base_mt = int((cons.get('budget') or {}).get('maxTokensPerCall') or 8000)
    max_tokens = (24000 if ('flash' in args.model and 'flashx' not in args.model) else 48000) if args.model.startswith('glm-5') else _base_mt
    print('[evolve-v3] max_tokens=%d（模型=%s）' % (max_tokens, args.model), flush=True)
    obj, usage, err = call_model(args.model, key, [
        {'role': 'system', 'content': system_prompt()},
        {'role': 'user', 'content': '事实包（真实台账）：\n' + json.dumps(facts, ensure_ascii=False)[:50000]}], max_tokens)
    audit(trigger_reason, args.model, usage, err)
    if err:
        sys.exit('[evolve-v3] 模型调用失败：%s' % err)

    out = {
        'at': now_cn().strftime('%Y-%m-%d %H:%M'), 'model': args.model, 'usage': usage,
        'status': 'candidate', 'generation': pop.get('generation'), 'trigger': trigger_reason,
        'disclaimer': '候选草图，未经 kernel 验证；不构成投资建议。',
        'gate': '系统展开30~50变体→kernel硬验证→settle信号级结算→softJudge；本文件不改population/constitution',
        'result': obj
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.write('\n')
    # 更新额度计数
    counter['calls'] = int(counter.get('calls') or 0) + 1
    counter['date'] = now_cn().strftime('%Y-%m-%d')
    with open(TRIGGER, 'w', encoding='utf-8') as f:
        json.dump(counter, f, ensure_ascii=False, indent=2)
    print('[evolve-v3] 候选草图已写入 %s' % OUT)
    print('[evolve-v3] 一句话：%s' % (obj.get('oneLine') or '（模型未给）'))
    return 0


if __name__ == '__main__':
    sys.exit(main())
