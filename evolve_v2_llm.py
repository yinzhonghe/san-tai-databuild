# -*- coding: utf-8 -*-
"""三态「提前预警」自进化 v2 —— 派生特征 + 新规则假设生成器。

与 evolve_llm.py（v1，六派权重归因）完全独立，不动那条链路。

设计红线（grill-me 定稿）：
  1) 触发式调用：默认每周一次；或距上次调用后新增结算样本 ≥ 50 才跑。
     绝不每天烧额度，也绝不在小样本下天天出结论。
  2) 模型只产出【候选】：派生特征定义 + 规则 DSL（JSON），全部 status=candidate，
     写 learn/evolve/llm_candidates.json。绝不直接写 registry.json / 打分链路。
  3) 规则若需要当前快照没有的数据，必须声明 dataNeeds；数据猎手会去查适配器/
     全网搜索。取不到数据的候选规则永远停在 shadow，不进裁判。
  4) 只能用 features.META 里真实存在的派生特征，禁止编造字段或数值。
  5) 模型用用户有额度的 glm-5.3-flash；拒绝 glm-4.7 和无额度旗舰。

用法：
  python github_ci/evolve_v2_llm.py --dry-run        # 只检查触发条件/事实包，不调 API
  python github_ci/evolve_v2_llm.py                  # 满足触发条件才调模型
  python github_ci/evolve_v2_llm.py --force          # 忽略触发条件强制（调试，仍写候选）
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
REGISTRY = os.path.join(EVO, 'registry.json')
PANEL_GAPS = os.path.join(EVO, 'panel_gaps.json')
HUNTER = os.path.join(EVO, 'data_sources.json')
OUT_JSON = os.path.join(EVO, 'llm_candidates.json')
TRIGGER_JSON = os.path.join(EVO, 'llm_trigger.json')

DEFAULT_MODEL = 'glm-5.3-flash'  # 2026-12-21：实名认证新包 500万 tokens 适用于 glm-5.3-flash，flashx 已耗尽(429)
API_BASE = os.environ.get('LLM_API_BASE') or 'https://open.bigmodel.cn/api/paas/v4/chat/completions'
MIN_SETTLED = 30           # 与 judge.MIN_N 对齐
NEW_SAMPLES_TRIGGER = 50   # 距上次调用新增结算样本阈值
WEEKLY_DAYS = 7
CN_TZ = timezone(timedelta(hours=8))

# 可用派生特征（与 features.js META 一一对应）——从 features.js 同步，禁止模型编造
FEATURES = [
    'volSqueeze20', 'volSqueeze60', 'volRatio5', 'volRamp', 'pvrDiv',
    'rsSlope', 'rsSlope20', 'breakout20', 'pullback20', 'maGap20', 'maGap60',
    'bodyRatio', 'closePos', 'gapPct', 'consecDown', 'streakLimit',
    'ret5', 'ret20', 'ret60', 'amtTrend'
]
FEATURE_DEFS = {
    'volSqueeze20': 'ATR5/ATR20，<1 表示波动收缩',
    'volSqueeze60': 'ATR10/ATR60',
    'volRatio5': '当日量/前5日均量',
    'volRamp': '前5日均量/前20日均量',
    'pvrDiv': '量价背离度=ret5-10*(volRamp-1)',
    'rsSlope': '个股ret5*2 - 行业ret10中位数（需行业数据）',
    'rsSlope20': '个股ret20 - 行业ret20中位数（需行业数据）',
    'breakout20': '收盘/前20日高点-1',
    'pullback20': '收盘/近20日高点-1',
    'maGap20': '收盘/MA20-1',
    'maGap60': '收盘/MA60-1',
    'bodyRatio': '|收-开|/(高-低)',
    'closePos': '(收-低)/(高-低)',
    'gapPct': '开/前收-1',
    'consecDown': '连阴天数',
    'streakLimit': '连续涨停天数',
    'ret5': '5日涨幅%', 'ret20': '20日涨幅%', 'ret60': '60日涨幅%',
    'amtTrend': '|ret5|*volRamp'
}
OPS = ['>', '>=', '<', '<=', '=', 'between', 'isUp', 'isDown']


def now_cn():
    return datetime.now(CN_TZ)


def load_json(path, default):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return default


def settled_count(reg):
    base = (reg.get('baseline') or {})
    return int(base.get('n') or 0)


def should_trigger(reg, trigger):
    """触发式：首次 / 距上次≥7天 / 新增结算样本≥50。返回 (bool, 原因)。"""
    n = settled_count(reg)
    if n < MIN_SETTLED:
        return False, '结算样本 %d < 门槛 %d' % (n, MIN_SETTLED)
    last_at = trigger.get('lastRunAt')
    if not last_at:
        return True, '首次调用'
    try:
        last = datetime.fromisoformat(last_at)
        days = (now_cn() - last).days
    except Exception:
        return True, '上次时间无效'
    if days >= WEEKLY_DAYS:
        return True, '距上次 %d 天 ≥ %d' % (days, WEEKLY_DAYS)
    delta = n - int(trigger.get('lastSettled') or 0)
    if delta >= NEW_SAMPLES_TRIGGER:
        return True, '新增结算样本 %d ≥ %d' % (delta, NEW_SAMPLES_TRIGGER)
    return False, '距上次 %d 天且新增样本 %d，未达触发条件' % (days, delta)


def build_facts(reg, gaps, hunter):
    base = reg.get('baseline') or {}
    rules = reg.get('rules') or []
    # 只给模型看真实的、已裁判的统计；不喂未验证数字
    rubbish = []
    for r in rules:
        m = r.get('lastMetrics') or {}
        rubbish.append({
            'id': r.get('id'), 'desc': r.get('desc'), 'status': r.get('status'),
            'when': r.get('when'), 'expect': r.get('expect'),
            'n': m.get('n'), 'hitRate': m.get('hitRate'), 'avgRet3': m.get('avgRet3'),
            'verdict': (r.get('lastJudge') or {}).get('verdict')
        })
    available_sources = {k: v.get('status') for k, v in hunter.items()}
    return {
        'baseline': {k: base.get(k) for k in ('n', 'hits', 'hitRate', 'avgRet3', 'frozenAt', 'note')},
        'settled': int(base.get('n') or 0),
        'existingRules': rubbish[:20],
        'featureDefs': FEATURE_DEFS,
        'ops': OPS,
        'dataGaps': {k: gaps.get(k) for k in ('noIndustry', 'noVolume', 'shortHistory')},
        'dataSourcesStatus': available_sources,
        'goal': '在盘整→启动前1~3天识别可交易启动；baseline的3日平均收益为负，需找出能显著跑赢的规则',
        'target': '命中率Wilson下界 > baseline命中率 且 3日收益 > baseline收益+0.1%'
    }


def system_prompt():
    return (
        '你是 A 股短线量化研究助理，为「盘整→启动前1~3天提前预警」自进化系统产出【候选规则】。\n'
        '只能用 featureDefs 列出的真实派生特征（这些都能从历史OHLCV算出），禁止编造字段或数值。\n'
        '硬约束：\n'
        '- baseline 的3日平均收益是负数，说明「命中启动」本身不赚钱。你要找的是能把收益转正的筛选条件。\n'
        '- 每条规则必须是机器可执行的 JSON：when 是条件数组，每项 {f:特征名, op:操作符, v:阈值} 或 {f,op:"between",lo,hi}。\n'
        '- 可选用 unless（排除项）和 expect（up=提高命中/收益，down=回避型）。\n'
        '- 若某条件需要 dataDefs 之外的外部数据，必须在 dataNeeds 声明字段名+理由；不要假设它有值。\n'
        '- 至多产出 5 条候选规则，每条写 basis（依据哪个统计）、verifyNeed（需多少样本）。\n'
        '- 全部是候选假设，不是投资建议；系统会在独立样本上裁判后才决定是否采纳。\n'
        '- 严格输出 JSON，不要 Markdown 代码块、不要前后缀。\n'
        '输出格式：\n'
        '{"hypotheses":[{"desc":"规则白话描述","when":[{"f":"volSqueeze20","op":"<","v":0.85}],'
        '"unless":[{"f":"streakLimit","op":">=","v":2}],"expect":"up",'
        '"deps":["high","low","close"],"dataNeeds":[],"basis":"依据...","verifyNeed":"需N样本"}],'
        '"oneLine":"一句话：当前最该验证的方向","weakestLink":"证据里最弱的一环"}'
    )


def user_prompt(facts):
    return '事实包（全部来自真实台账，空/0=数据不足）：\n%s\n请按系统提示词输出 JSON。' % json.dumps(facts, ensure_ascii=False)[:50000]


def call_model(model, key, messages):
    body = {'model': model, 'messages': messages, 'temperature': 0.4,
            'max_tokens': 8000, 'response_format': {'type': 'json_object'}}
    raw = json.dumps(body).encode('utf-8')
    last_err = ''
    for delay in (0, 6, 20):
        if delay:
            time.sleep(delay)
        req = urllib.request.Request(API_BASE, data=raw, method='POST', headers={
            'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json',
            'Accept': 'application/json', 'User-Agent': 'san-tai-evolve-v2/1.0'})
        try:
            with urllib.request.urlopen(req, timeout=240) as resp:
                data = json.loads(resp.read().decode('utf-8', 'ignore'))
            ch = data['choices'][0]
            txt = (ch.get('message') or {}).get('content') or ''
            if not txt and (ch.get('message') or {}).get('reasoning_content'):
                txt = ch['message']['reasoning_content']
            txt = re.sub(r'^```(?:json)?|```$', '', txt.strip(), flags=re.M).strip()
            return json.loads(txt), data.get('usage'), None
        except urllib.error.HTTPError as e:
            last_err = 'HTTP %s' % e.code
            if e.code not in (429, 500, 502, 503, 504):
                break
        except Exception as e:
            last_err = '%s: %s' % (type(e).__name__, e)
            break
    return None, None, last_err


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--force', action='store_true')
    ap.add_argument('--model', default=(os.environ.get('LLM_MODELS') or DEFAULT_MODEL).split(',')[0].strip())
    args = ap.parse_args()

    reg = load_json(REGISTRY, {})
    gaps = load_json(PANEL_GAPS, {})
    hunter = load_json(HUNTER, {})
    trigger = load_json(TRIGGER_JSON, {})
    fire, reason = should_trigger(reg, trigger)
    print('[evolve-v2] %s | 结算=%d | 触发=%s (%s) | 模型=%s'
          % (now_cn().strftime('%Y-%m-%d %H:%M'), settled_count(reg), fire, reason, args.model))

    if (not fire or args.dry_run) and not args.force:
        print('[evolve-v2] 未触发或 dry-run：不调用模型。')
        if args.dry_run:
            facts = build_facts(reg, gaps, hunter)
            print('[evolve-v2] 事实包字段: %s' % ','.join(facts.keys()))
        return 0

    key = (os.environ.get('LLM_API_KEY') or '').strip()
    if not key:
        sys.exit('[evolve-v2] 缺 LLM_API_KEY')
    if '4.7' in args.model:
        sys.exit('[evolve-v2] 拒绝 glm-4.7：用户要求有额度的 glm-5.3-flash')

    facts = build_facts(reg, gaps, hunter)
    obj, usage, err = call_model(args.model, key, [
        {'role': 'system', 'content': system_prompt()},
        {'role': 'user', 'content': user_prompt(facts)}])
    if err:
        sys.exit('[evolve-v2] 模型调用失败：%s' % err)

    out = {
        'at': now_cn().strftime('%Y-%m-%d %H:%M'), 'model': args.model, 'usage': usage,
        'status': 'candidate', 'settled': settled_count(reg),
        'disclaimer': '全部为候选规则，未经独立样本裁判；不构成投资建议。',
        'gate': '候选须经 judge.js 双门槛(Wilson下界+3日收益)与≥10日影子期才可能写回；本文件不改打分。',
        'result': obj
    }
    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)
    with open(OUT_JSON, 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.write('\n')
    # 更新触发器
    with open(TRIGGER_JSON, 'w', encoding='utf-8') as f:
        json.dump({'lastRunAt': now_cn().isoformat(), 'lastSettled': settled_count(reg)}, f, ensure_ascii=False, indent=2)
    print('[evolve-v2] 候选已写入 %s（status=candidate）' % OUT_JSON)
    print('[evolve-v2] 一句话：%s' % (obj.get('oneLine') or '（模型未给）'))
    return 0


if __name__ == '__main__':
    sys.exit(main())
