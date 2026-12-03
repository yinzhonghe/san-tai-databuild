# -*- coding: utf-8 -*-
"""持续模型搜索 · 单轮执行器
================================================================
每跑一轮做四件事：
  1. 从 hunt_ledger 取「已试签名 + 各维度最优差距」作为定向反馈（避免重复劳动）
  2. 调大模型生成候选（复用 freelab_llm 的诚实画像 + 定向改进提示）
  3. 规则签名去重：已试过的原样规则丢弃，只保留新结构
  4. 写候选 → 调 verify_horizons 用长历史样本验证 → 更新台账与最优追踪
  5. 立即汇报本轮结果并停下，等用户确认再跑下一轮（用户 2026-12-02 拍板）

红线：不改 constitution / population / heartbeat；候选仍走 models.jsonl；
      验证只读、诊断用 --no-budget 不消耗样本外额度；缺 T0 数据不编造。

用法：
  python github_ci/hunt_round.py --dry-run     # 只看台账反馈/待试方向，不调 API
  python github_ci/hunt_round.py               # 跑一轮（真实调用 + 验证 + 汇报）
"""
import argparse
import json
import os
import subprocess
import sys
from datetime import datetime, timedelta, timezone

_HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = _HERE if os.path.isdir(os.path.join(_HERE, 'learn')) else os.path.dirname(_HERE)
EVO = os.path.join(ROOT, 'learn', 'evolve')
LAB = os.path.join(EVO, 'freelab')
CN_TZ = timezone(timedelta(hours=8))

import freelab_llm as FL

LEDGER_JS = os.path.join(ROOT, 'tools', 'evolve', 'freelab', 'hunt_ledger.js')
VERIFY_JS = os.path.join(ROOT, 'tools', 'evolve', 'freelab', 'verify_horizons.js')
# 2026-12-02：支持 EVOLVE_SAMPLE 环境变量覆盖，便于用含 ETF 的长样本验证日内维度。
LONG_SAMPLE = os.environ.get('EVOLVE_SAMPLE') or os.path.join(LAB, 'horizon_sample_long.jsonl')
SHORT_SAMPLE = os.path.join(LAB, 'horizon_sample.jsonl')
# 输出文件名跟随样本，避免旧样本/含ETF样本结果互相覆盖
_suffix = '_etf' if 'etf' in os.path.basename(LONG_SAMPLE) else ''
OUT_LONG = os.path.join(LAB, 'verified_hunt_long%s.json' % _suffix)


def now_cn():
    return datetime.now(CN_TZ)


def node_json(args):
    """调 node 脚本拿 JSON 输出；失败返回 None。"""
    try:
        r = subprocess.run(['node'] + args, cwd=ROOT, capture_output=True, text=True, timeout=30)
        if r.returncode != 0:
            sys.stderr.write('[hunt] node 失败: %s\n' % r.stderr[:300])
            return None
        return json.loads(r.stdout)
    except Exception as e:
        sys.stderr.write('[hunt] node 调用异常: %s\n' % e)
        return None


def node_text(args):
    try:
        r = subprocess.run(['node'] + args, cwd=ROOT, capture_output=True, text=True, timeout=30)
        return r.stdout.strip() if r.returncode == 0 else ''
    except Exception:
        return ''


def load_ledger_sigs():
    """读已试签名集合（通过 node 避免重复实现哈希）。"""
    out = node_json([LEDGER_JS, '--sigs'])
    return set(out.get('sigs', [])) if out else set()


def sig_of(model):
    out = node_json([LEDGER_JS, '--sig', json.dumps(model, ensure_ascii=False)])
    return (out or {}).get('sig')


def feedback_text():
    return node_text([LEDGER_JS, '--feedback'])


def hunt_system_prompt():
    """在自由推演系统提示基础上，强化定向搜索与去重纪律。"""
    base = FL.system_prompt()
    return base + (
        '\n\n【小资金前提·最高优先级·2026-12-02 用户明确】本策略服务的是【小资金账户】，'
        '所有推演必须站在小资金立场，不要被机构/大资金的玩法束缚：\n'
        '1. 【发挥优势】零冲击成本 → 可专挑小盘/冷门/低关注标的，不必追求大容量高流动性；'
        '可长期空仓等待 → 只在最精准的时机出手，覆盖率低不是缺陷是优势；'
        '可做 T+0 ETF 日内快进快出；资金小无建仓/减仓冲击，信号级别的机会就能用。\n'
        '2. 【避开劣势】资金小无法分散 → 单信号必须高质量(净收益/t/Wilson/超额四关都要过)，'
        '不要提"靠组合分散"的方案；无融券/期权等对冲工具 → 不要提需要对冲、套利、'
        '做空才能成立的假设；无调研/level2/舆情信息优势 → 只用公开价量特征，'
        '在 dataNeeds 里提需要私有数据的假设会被判 narrative 不予采纳。\n'
        '3. 【覆盖率自由度】宪法覆盖率门槛已为小资金降到 0.5%，'
        '你可以大胆提覆盖率 0.5%~3% 的低频精准信号，一年几十次交易即可，'
        '不要为了凑覆盖率把条件放宽成"大水漫灌"的无差别信号。\n'
        '4. 【不要做的】不要模仿机构的高换手、大容量、组合再平衡、对冲套利玩法；'
        '那些是小资金的死穴不是优势。\n'
        '\n\n【持续搜索模式·强制】这是一场多轮接力搜索，不是一次性答题：\n'
        '1. 你会收到 searchLedger：历史已试规则签名（只给数量与维度最优差距，不给具体已试规则）。'
        '禁止重提已验证失败的同类结构；每条新规则必须能在结构上区别于「当前最优」。\n'
        '2. 针对每个维度当前最优「差的那一关」做结构性改进：\n'
        '   - 差覆盖率→放宽主条件阈值或换更高频特征，把覆盖从 1.x% 抬到 2%+ 且不让胜率崩掉；\n'
        '   - 差 Wilson→在保持覆盖前提下提高胜率一致性（加一个过滤项削掉尾部亏损样本）；\n'
        '   - 差 t 值→增大样本（放宽条件）或降低单笔波动；\n'
        '   - 差净收益/跑赢基准→换条件方向，优先从画像里 bestNet 显著为正的档位取阈值。\n'
        '3. 写 improveOver 字段：指明本条改进了哪个维度当前最优的哪一关、靠什么结构变化。\n'
        '4. 每个维度至少 1 条，最多 8 条；宁可少而精，不要凑数重复。\n'
        '5. 【规则格式硬约束·违反即作废】条件对象里 op="between" 必须【同时】给出数值 lo 与 hi，'
        '例如 {"f":"volRatio5","op":"between","lo":1.1,"hi":1.8}，缺一个数字整条规则会被验证器拒绝；'
        'op 为 >/>=/</<= 时必须给数值 v（如 {"f":"ret20","op":"<","v":-12.5}）。'
        '禁止写 op="between" 却省略 lo/hi、禁止把阈值写成区间字符串。'
        '本轮提交前会机器自检，格式不合法的候选会被丢弃，等于白跑一次。\n'
    )


def strength_clue_text():
    """读 strength_factors.json 的强势规律线索，注入下一轮 LLM 提示。
       强势票是事后标签，但线索里的 when 条件只用信号日已知特征，无未来信息。
       线索是搜索方向建议，不是已验证规则，仍需 verify_horizons 验证通过才升级。"""
    p = os.path.join(ROOT, 'learn', 'evolve', 'freelab', 'strength_factors.json')
    d = FL.load_json(p, None)
    if not d or not d.get('clues'):
        return '（暂无强势规律线索：可先跑 node tools/evolve/freelab/strength_mine.js）'
    lines = []
    by_h = {}
    for c in d['clues']:
        by_h.setdefault(c.get('horizon', '?'), []).append(c)
    for h, cs in by_h.items():
        lines.append('[%s]' % h)
        for c in cs[:8]:
            w = c.get('when') or {}
            lines.append('  - %s（when: %s %s %s~%s，富集%s×，仅作方向参考，须独立验证）' % (
                c.get('text', ''), w.get('f'), w.get('op'), w.get('lo'), w.get('hi'), c.get('lift')))
    return '\n'.join(lines)


def build_hunt_prompt(facts, fb_text, strength_text=''):
    pack = json.loads(FL.build_user_prompt(facts).split('：\n', 1)[-1])
    pack['searchLedger'] = fb_text
    pack['strengthMineClues'] = strength_text or ''
    return ('以下是【真实市场画像】+【持续搜索台账】+【强势票挖出的规律线索】。'
            '强势线索是从"事后最强势的票"反推其【信号日已知特征】的富集档位——这是已被真金白银验证过的强势共性，'
            '优先围绕这些档位设计新规则（可用线索的 when 阈值起步再做结构性改进），但不得直接照搬：'
            '每条仍需经 verify_horizons 全样本验证五关。请针对各维度当前最优的差距做结构性改进，'
            '提出能跑赢对应维度基线+2pp 的新模型（月线基线为正，周/日/日内基线为负，超额>0 即可）：\n'
            + json.dumps(pack, ensure_ascii=False)[:64000])


def rule_format_check(model):
    """提交前自检：返回 None 表示合法，否则返回错误原因。
       2026-12-02 第一轮教训：模型写了 between 却漏 lo/hi，验证器判「规则不合法」白费候选。"""
    rule = model.get('rule') or {}
    if not rule.get('when'):
        return '缺 when 条件'
    for c in (rule.get('when') or []) + (rule.get('unless') or []):
        op = c.get('op')
        if op == 'between':
            lo, hi = c.get('lo'), c.get('hi')
            if lo is None or hi is None:
                return '%s between 缺 lo/hi' % (c.get('f') or '?')
            try:
                if float(lo) >= float(hi):
                    return '%s between lo>=hi' % (c.get('f') or '?')
            except (ValueError, TypeError):
                return '%s between 非数值' % (c.get('f') or '?')
        elif op in ('>', '>=', '<', '<='):
            v = c.get('v')
            if v is None:
                return '%s %s 缺 v' % (c.get('f') or '?', op)
            try:
                float(v)
            except (ValueError, TypeError):
                return '%s %s 非数值' % (c.get('f') or '?', op)
    if not rule.get('deps'):
        return '缺 deps'
    return None


def verify_round(sample_path, out_path):
    """调 verify_horizons 验证本轮新增候选（全量 models.jsonl，--no-budget 不消耗样本外额度）。"""
    env = os.environ.copy()
    env['EVOLVE_SAMPLE'] = sample_path
    cmd = ['node', VERIFY_JS, '--no-budget', '--out', out_path]
    print('[hunt] 验证命令: EVOLVE_SAMPLE=%s node verify_horizons.js --no-budget' % os.path.basename(sample_path), flush=True)
    try:
        r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=900, env=env)
        print(r.stdout[-2000:], flush=True)
        if r.returncode != 0:
            print('[hunt] 验证失败 stderr: %s' % r.stderr[:500], flush=True)
            return None
    except Exception as e:
        print('[hunt] 验证超时/异常: %s' % e, flush=True)
        return None
    try:
        return json.load(open(out_path, encoding='utf-8'))
    except Exception:
        return None


def report(verified, ledger_added, dup_count):
    print('\n' + '=' * 64)
    print('[hunt] 本轮搜索报告  %s' % now_cn().strftime('%Y-%m-%d %H:%M'))
    print('=' * 64)
    print('新增候选 %d 条 | 去重丢弃 %d 条' % (ledger_added, dup_count))
    if not verified:
        print('验证未产出结果，本轮无结论。')
        return
    print('封印: %s | 样本外额度消耗: %s/%s' % (
        '有效' if verified.get('sealOk') else '失效',
        (verified.get('holdoutBudget') or {}).get('used'),
        (verified.get('holdoutBudget') or {}).get('limit')))
    for d in (verified.get('dimensions') or []):
        base = d.get('baseline') or {}
        print('\n[%s] 基线胜率=%s 净=%s%% | 模型%d 跑出%d' % (
            d.get('name'), base.get('winRate'), base.get('netRet'),
            len(d.get('models') or []), d.get('passedCount', 0)))
        for m in (d.get('models') or []):
            flag = 'PASS' if m.get('verdict') == 'PASSED' else '    '
            mm = m.get('metrics') or {}
            print('  %s %s | net=%s%% t=%s cov=%s%% W=%s excess=%s | %s' % (
                flag, (m.get('name') or '')[:22], mm.get('netRet'), mm.get('tStat'),
                mm.get('coverage'), mm.get('wilsonLower'), mm.get('excessOverHold'),
                (m.get('reason') or '')[:80]))
    print('\n[hunt] 本轮结束，等待用户确认后再跑下一轮。')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true')
    ap.add_argument('--model', default=(os.environ.get('LLM_MODELS') or FL.DEFAULT_MODEL).split(',')[0].strip())
    ap.add_argument('--round-tag', default=now_cn().strftime('%Y%m%d_%H%M'))
    args = ap.parse_args()

    facts = FL.load_json(FL.FACTS, None)
    if not facts:
        sys.exit('[hunt] 缺 facts.json，请先跑 facts.js')
    fb = feedback_text()
    print('[hunt] 搜索台账反馈:\n%s' % fb, flush=True)
    strength_text = strength_clue_text()
    print('[hunt] 强势规律线索:\n%s' % strength_text, flush=True)
    if args.dry_run:
        print('[hunt] dry-run：不调 API。待试方向 = 台账反馈里的各维度差距。')
        return 0

    key = (os.environ.get('LLM_API_KEY') or '').strip()
    if not key:
        sys.exit('[hunt] 缺 LLM_API_KEY：无密钥不编造模型。')
    if '4.7' in args.model:
        sys.exit('[hunt] 拒绝 glm-4.7')

    max_tokens = 48000 if args.model.startswith('glm-5') else int(
        (FL.load_json(FL.CONST, {}).get('budget') or {}).get('maxTokensPerCall') or 8000)
    print('[hunt] 模型=%s max_tokens=%d，开始生成…' % (args.model, max_tokens), flush=True)
    obj, usage, err = FL.call_model(args.model, key, [
        {'role': 'system', 'content': hunt_system_prompt()},
        {'role': 'user', 'content': build_hunt_prompt(facts, fb, strength_text)}], max_tokens)
    FL.audit('hunt_round', args.model, usage, err)
    if err:
        sys.exit('[hunt] 模型调用失败: %s' % err)

    # 去重 + 写候选
    tried = load_ledger_sigs()
    print('[hunt] 已试签名 %d 条，开始格式自检+去重…' % len(tried), flush=True)
    stamp = now_cn().strftime('%Y-%m-%d %H:%M')
    kept, dup, badfmt = [], 0, []
    for i, m in enumerate(obj.get('models') or []):
        ferr = rule_format_check(m)
        if ferr:
            badfmt.append({'name': m.get('name'), 'error': ferr, 'horizon': m.get('horizon')})
            continue
        rec = {
            'id': 'hunt_%s_%02d' % (args.round_tag, i + 1),
            'at': stamp, 'origin': 'llm_hunt', 'model': args.model,
            'status': 'candidate', 'round': args.round_tag,
            'modelType': m.get('modelType') or 'rule',
            'horizon': m.get('horizon') or 'day',
            'name': m.get('name') or ('搜索模型%d' % (i + 1)),
            'thesis': m.get('thesis') or '', 'mechanism': m.get('mechanism') or '',
            'falsifier': m.get('falsifier') or '', 'confidence': m.get('confidence') or 'low',
            'dataUsed': m.get('dataUsed') or [], 'rule': m.get('rule') or None,
            'newFeatures': m.get('newFeatures') or [], 'dataNeeds': m.get('dataNeeds') or [],
            'improveOver': m.get('improveOver') or ''
        }
        sig = sig_of(rec)
        if not sig or sig in tried:
            dup += 1
            continue
        tried.add(sig)
        rec['sig'] = sig
        kept.append(rec)
        with open(FL.MODELS, 'a', encoding='utf-8') as f:
            f.write(json.dumps(rec, ensure_ascii=False) + '\n')

    # 台账登记（未验证，先 tentative；验证后由 --update 补结果）
    if kept:
        node_json([LEDGER_JS, '--append', json.dumps([
            {'sig': r['sig'], 'horizon': r['horizon'], 'name': r['name'],
             'round': args.round_tag, 'status': 'tentative'}
            for r in kept], ensure_ascii=False)])

    if badfmt:
        print('[hunt] 格式自检丢弃 %d 条：%s' % (len(badfmt),
          '; '.join('%s(%s)' % (b['name'], b['error']) for b in badfmt)), flush=True)
        # 记入台账 status=badfmt，供下一轮 feedbackText 提示模型纠正
        node_json([LEDGER_JS, '--append', json.dumps([
            {'sig': 'badfmt_' + args.round_tag + '_' + str(i), 'horizon': b.get('horizon') or 'day',
             'name': b.get('name') or '', 'round': args.round_tag,
             'status': 'badfmt', 'error': b.get('error')}
            for i, b in enumerate(badfmt)], ensure_ascii=False)])
    print('[hunt] 保留 %d 条新候选，去重丢弃 %d 条，格式丢弃 %d 条' % (len(kept), dup, len(badfmt)), flush=True)
    if not kept:
        report(None, 0, dup)
        return 0

    # 验证：长历史样本（日内在长历史无 ETF，会标数据缺口，诚实呈现）
    verified = verify_round(LONG_SAMPLE, OUT_LONG)
    # 更新台账与最优追踪
    if verified:
        node_json([LEDGER_JS, '--update-best', json.dumps(verified, ensure_ascii=False)])
    report(verified, len(kept), dup)
    return 0


if __name__ == '__main__':
    sys.exit(main())
