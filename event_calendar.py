# -*- coding: utf-8 -*-
"""事件日历采集（2026-12-01 新增）。

参考稿的硬信息优势之一是「带日期的未来节点」：解禁市值/占比、MSCI 与富时调整、
FOMC/非农/CPI、GTC/OPEC 等会议日程。原有 facts 包只有快讯和定向检索，
模型写第四段「中期时间轴」和 watch 时只能拿到模糊表述，信息密度天生差一截。

本模块提供两类真实来源，抓不到就返回空、由 diag 标缺口，绝不推算或编造：
  1. grab_unlock_calendar() —— 东财数据中心限售股解禁日历（RPT_LIFT_STAGE，已实测可用）。
  2. extract_horizon_events() —— 从当天快讯/深料原文里抽取「未来日期 + 事件」节点，
     （MSCI 调整、FOMC、GTC、非农等散落在快讯里的硬日程，无需依赖不稳定的第三方日历接口）。
"""
import datetime
import json
import re
import urllib.parse
import urllib.request

def _bj_today():
    """北京时间今天。GitHub Actions 跑在 UTC，date.today() 早报时段会差一天。"""
    return datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).date()


DC_API = 'https://datacenter-web.eastmoney.com/api/data/v1/get'
UA = {'User-Agent': 'Mozilla/5.0 (compatible; san-tai-report/1.0)',
      'Referer': 'https://data.eastmoney.com/'}

# 只有带这些关键词的「未来日期」才算事件节点，避免把股价、涨跌幅等数字误抽成日程。
EVENT_KW = (
    '会议', '议息', 'fomc', '非农', 'cpi', 'pce', 'gdp', '数据', '公布', '发布', '听证',
    'gtc', 'opec', 'msci', '富时', '调整', '生效', '实施', '解禁', '财报', '业绩',
    '上市', '签约', '大会', '论坛', '峰会', '开盘', '验收', '表决', '投票', '大选',
    '政策', '关税', '降息', '加息', '谈判', '结算', '交割', '展期', '纪要',
)
DATE_PAT = re.compile(r'(?:(20\d{2})[-年/])?(\d{1,2})[-月/](\d{1,2})\s*日?')


def _http_get(url, timeout=20):
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read().decode('utf-8', 'ignore'), ''
    except Exception as exc:
        return '', '%s %s' % (type(exc).__name__, str(exc)[:90])


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def fmt_cap(wan):
    """东财 LIFT_MARKET_CAP 单位是万元；转成人类可读的亿/万。"""
    yi = wan / 10000.0
    if yi >= 1:
        return '%.2f亿' % yi
    return '%.0f万' % wan


def grab_unlock_calendar(start_date=None, end_date=None, cap=12, timeout=20):
    """未来一段时间的大额解禁。返回按市值排序的事件列表 + 错误说明。

    东财字段口径（实测 2026-12-01）：
      FREE_DATE 解禁日、SECURITY_NAME_ABBR/SECURITY_CODE 标的、
      LIFT_MARKET_CAP 解禁市值（万元）、TOTAL_RATIO 占总股本比例（小数）、
      FREE_SHARES_TYPE 股份类型。
    """
    today = _bj_today()
    start = start_date or today.isoformat()
    end = end_date or (today + datetime.timedelta(days=30)).isoformat()
    params = {
        'reportName': 'RPT_LIFT_STAGE', 'columns': 'ALL',
        'filter': "(FREE_DATE>='%s')(FREE_DATE<='%s')" % (start, end),
        'pageNumber': '1', 'pageSize': '500',
        'sortColumns': 'FREE_DATE,LIFT_MARKET_CAP', 'sortTypes': '1,-1',
        'source': 'WEB', 'client': 'WEB',
    }
    body, err = _http_get(DC_API + '?' + urllib.parse.urlencode(params), timeout)
    if err:
        return [], err
    try:
        payload = json.loads(body)
        rows = ((payload.get('result') or {}).get('data') or [])
    except Exception as exc:
        return [], '解析失败 %s' % str(exc)[:70]
    by_date = {}
    for row in rows:
        date = str(row.get('FREE_DATE') or '')[:10]
        name = row.get('SECURITY_NAME_ABBR') or ''
        code = row.get('SECURITY_CODE') or ''
        wan = _num(row.get('LIFT_MARKET_CAP'))
        ratio = _num(row.get('TOTAL_RATIO')) * 100
        if not date or not name or wan <= 0:
            continue
        kind = row.get('FREE_SHARES_TYPE') or '限售股'
        ev = {
            '日期': date,
            '类型': '解禁',
            '事件': '%s(%s) %s解禁，占总股本%.2f%%（%s）'
                    % (name, code, fmt_cap(wan), ratio, kind),
            '来源': '东财解禁日历',
            '_cap': wan,
        }
        by_date.setdefault(date, []).append(ev)
    # 每天最多取 2 个，避免某一天的小额解禁刷屏；再按市值全局取前 cap。
    picked = []
    for date in sorted(by_date):
        picked.extend(sorted(by_date[date], key=lambda e: -e['_cap'])[:2])
    picked.sort(key=lambda e: -e['_cap'])
    out = picked[:cap]
    for ev in out:
        ev.pop('_cap', None)
    note = '%d 条（最大 %s）' % (len(out), out[0]['事件'] if out else '无')
    return out, note


def extract_horizon_events(items, today=None, days=21, cap=12):
    """从快讯/深料原文里抽取未来日期节点的事件。

    items: [{'t'/'title':..., 'sum':..., 'src'/'query':...}, ...]
    只保留今天起 days 天内的日期，且语境里必须含会议/数据/调整等事件关键词。
    """
    today = today or _bj_today()
    end = today + datetime.timedelta(days=days)
    out, seen = [], set()
    for item in items or []:
        title = item.get('t') or item.get('title') or ''
        summary = item.get('sum') or ''
        text = (title + ' ' + summary).strip()
        if not text:
            continue
        src = item.get('src') or item.get('query') or '快讯'
        for match in DATE_PAT.finditer(text):
            year = int(match.group(1)) if match.group(1) else today.year
            month, day = int(match.group(2)), int(match.group(3))
            try:
                when = datetime.date(year, month, day)
            except ValueError:
                continue
            if when < today or when > end:
                continue
            tail = text[match.end():match.end() + 80] or text[:max(0, match.start())]
            # 「11月30日至12月3日举行」这类区间：取结束日作为可验证节点，
            # 否则开始日已过去会被过滤掉，整条硬日程就丢了。
            span = re.match(
                r'\s*(?:至|到|—|-|~)\s*(?:(20\d{2})[-年/])?(\d{1,2})[-月/](\d{1,2})\s*日?',
                tail)
            if span:
                year2 = int(span.group(1)) if span.group(1) else today.year
                try:
                    end_date = datetime.date(year2, int(span.group(2)), int(span.group(3)))
                except ValueError:
                    end_date = None
                if end_date and today <= end_date <= end:
                    when = end_date
                tail = tail[span.end():].strip(' ：:，,。；;（）()[]【】')
            tail = re.sub(r'^[至到—\-~]\s*\d+\s*日?', '', tail).strip(' ：:，,。；;')
            # 事件描述优先用完整标题（如「英伟达GTC大会…举行」），
            # 日期后面的残句（-9日FOMC会议临近）不适合当事件名。
            desc = title[:64] if len(title) >= 8 else tail[:64]
            context = (tail + text[:match.start()] + title).lower()
            if not any(word in context for word in EVENT_KW):
                continue
            key = (when.isoformat(), re.sub(r'\W', '', desc)[:22])
            if key in seen:
                continue
            seen.add(key)
            out.append({
                '日期': when.isoformat(),
                '类型': '日程',
                '事件': desc,
                '来源': src,
                '原文': text[:180],
            })
    out.sort(key=lambda e: e['日期'])
    return out[:cap]


def collect(scan_items, start_date=None, end_date=None, cap_unlock=10, cap_horizon=10,
            today=None):
    """一次性采齐两类事件，返回 (事件列表, 诊断字符串)。"""
    today = today or _bj_today()
    events, notes = [], []
    unlock, err = grab_unlock_calendar(start_date, end_date, cap=cap_unlock)
    if err:
        notes.append('解禁日历失败：' + err)
    else:
        events.extend(unlock)
        notes.append('解禁 %d 条' % len(unlock))
    horizon = extract_horizon_events(scan_items, today=today, cap=cap_horizon)
    events.extend(horizon)
    notes.append('文本抽取未来节点 %d 条' % len(horizon))
    events.sort(key=lambda e: e['日期'])
    return events, '；'.join(notes)
