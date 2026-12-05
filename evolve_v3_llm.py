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

DEFAULT_MODEL = 'glm-5.3-flash'  # 2026-12-05：flashx 资源包已耗尽(429)，flash 仍有 1132万 tokens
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
    'breakout20': '收盘/前20日高点-1', 'pullback20': '收盘/近20日高点-1',
    'maGap20': '收盘/MA20-1', 'maGap60': '收盘/MA60-1',
    'bodyRatio': '|收-开|/(高-低)', 'closePos': '(收-低)/(高-低)',
    'gapPct': '开/前收-1', 'consecDown': '连阴天数', 'streakLimit': '连板数',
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
        '- 【v3.3.0 已封印宪法，当前口径】目标=提前埋伏「真新发→新发健康继续连涨」的强势票（v3.2跨阶段定义不变）。'
        '主攻口径按月(T+20,month)：T日收盘买入持20天，用 sigRet20 结算（钱在启动前，不在追板）。'
        '基准=同口径全市场 T+20 埋伏中位数(-0.30%)；超额>0 指跑赢它。T+3(day)降为次级观察。\n'
        '- 【强势定义跨阶段·本轮核心变化】state-phase.js 的真实流转：启动 d1~2=新发、d3~8=新发健康、'
        'd9~15=观察、>15=退化。v3.1 只盯启动当天涨幅和10日内累计上涨天数，漏掉了「进入健康阶段后继续涨」的主升段。'
        'v3.2 强势票事后定义 y.eliteV5 = 真新发(E: T+1~3放量突破/非一字涨停/前5日无连续2板/当日不跌超3%)'
        ' + E+1~E+10 连续上涨≥3天且至少一天落在健康期(d3~8) + 每天跌幅≤3%'
        ' + 上涨段≥2天涨幅全市场前2%(或启动日前2%且段内1天前2%)。'
        '实测 79/99222=0.08%，提前埋伏持20天平均+44.4%、胜率88.6%；严格版(上涨段每天前2%)11条 +51.2%/90.9%。方向成立。\n'
        '- 【第六关·强势票富集】eliteLift=命中样本强势票占比/全样本强势票占比(新基线0.08%)，'
        '须≥1.5 且命中率≥0.1% 且强势命中≥3条（基线更稀疏，防单条噪声）。'
        '六关全过：净>0、t≥3、Wilson≥基线+2pp、覆盖≥0.5%、超额>0、elite 关。'
        '别再重复 maGap60/ret60/amtTrend 老方向；要找「启动前就埋下、启动后跨阶段连涨」的 T 日共性。\n'
        '- 【铁律·未来函数】强势标签(hit/hitNew/eliteV4/eliteV5/eliteV5s/chgRank/upDays/maxDn/phaseStreak/'
        'phaseHealthDays/phaseN98/phaseRankMin/phaseMaxDn/rankE/eDate/sigRet20/entry/未来收益)只允许做事后验证，'
        '绝对禁止写进 when/unless 条件——硬验证层会直接 FATAL 拒绝。when 只能用 f 里 T 日当时可观测的特征'
        '(如 ret5/ret20/ret60/maGap20/maGap60/amtTrend/volSqueeze60/rsSlope20 等历史价量)。'
        '注意 f.ret20 是合法的「过去20日涨幅」特征，禁止的是 y 里的「未来收益/强势标签」。\n'
        '- 【v3.3.0 小资金红线·覆盖上限+多簇共振】单条规则覆盖率必须 0.5%~8%，超过8%直接判 REFUTED（不是低覆盖精准信号）。\n'
        '历史实测：34条旧active覆盖3.56%~22.71%、今日并集422只；按when的(f,op)签名分语义簇后，'
        '只留覆盖≤8%的12条并要求≥3个不同簇共振，覆盖降到4.26%、净收益反升到+1.61%、胜率52.76%。'
        '同一草图的不同阈值变体算同一簇，数量共振无效——草图必须提出结构上不同的条件组合，别只换阈值。\n'
        '- 裁判按已封印宪法 v3.3.0 执行：Wilson 门槛=基线胜率+2pp（不是绝对0.5），覆盖率区间0.5%~8%，'
        '另设极低频特批轨（唯一不过覆盖率但 t≥8/净≥1%/Wilson≥基线+3pp/超额≥0.5pp 可放行，但仍须过 elite 关）。'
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
