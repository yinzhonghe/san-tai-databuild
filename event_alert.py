# -*- coding: utf-8 -*-
"""三报 · 重大事件强预警库（2026-11-27）
==========================================
痛点：2026-11-27 国常会午间定调「持续深化资本市场投融资综合改革、完善稳市机制、
优化中央汇金类平准基金功能」，午后 A 股全线暴涨（科创50盘中 +11%、创业板 +8%），
而早报/午报对国家毫无预告——因为三报的检索词、案例库、写作提示里都没有「国常会」
这类顶层会议维度。

本模块做三件事：
  1) 汇总史上引发 A 股暴涨/暴跌的大事件类型，每类写清「触发词 / 提前信号 /
     历史案例（带公开复盘数字）/ 首次反应方向 / 结构分化 / 强预警级别 / 操作提示」。
  2) 在事实包里对当次抓到的新闻 + 深度检索做关键词扫描，命中即生成 eventAlerts，
     区分「已发生 / 即将发生（预告类）」两种阶段。
  3) 把「规律」文字接进三报注意事项（SYSTEM / BACKTEST_PRIMER），让模型在命中时
     必须把强预警写进 oneLine 与第一/第四段，而不是埋在新闻堆里。

红线：
  - 案例数字全部来自公开复盘（央广网/央视/上证报/新华社等），只作历史类比，禁止冒充今日事实。
  - 没有命中就是没有命中，不为了「显得有用」硬造预警；扫描结果写进 diagnostics 可回溯。
  - 本模块只读，不改 constitution/population/heartbeat，不写任何生产状态。
  - 被 gen_report.py import；单独运行 python event_alert.py --self-test 做守护自测。
"""
import datetime
import json
import re
import sys

# 事件时效：强预警是「今天要用的交易信号」，不是历史事件博物馆。
# 2026-12-04 复盘：11-27 国常会复盘稿被深料检索每天抓到，关键词命中后
# 天天被打成「已发生·强」，早报连续一周把它当重点事件——加时间闸根治。
HAPPENED_MAX_AGE_DAYS = 1   # 已发生：当天 + 前 1 天（隔夜新闻跨日仍算数）
UPCOMING_MAX_AGE_DAYS = 3   # 即将发生：预告发得早一些，但也只认 3 天内的
NO_DATE_IS_TODAY = True     # 没写日期的条目按「当天快讯」处理（快讯多半只有 HH:MM）

# ---------------------------------------------------------------- 事件库
# level: 强 / 中 / 观察；dir: up / down / mixed
# trigger：正文出现即算「已发生」；forecast：出现即算「即将发生」（预告/日程/预期）
# sector：历史上这类事件的结构分化（受益 / 受害），只作类比
EVENT_LIBRARY = [
    {
        'id': 'gov_council_capital_market',
        'name': '国务院常务会议定调资本市场',
        'level': '强', 'dir': 'up',
        'trigger': ['国务院常务会议', '国常会', '李强主持召开国务院'],
        'must': ['资本市场', '稳市', '投融资', '汇金', '平准基金', '中长期资金', '分红回购', '增量政策'],
        'forecast': ['国常会', '国务院常务会议'],
        'forecast_hint': ['将于', '即将', '拟于', '下周', '安排', '研究', '部署', '预期', '前瞻'],
        'cases': [
            '【历史复盘·2026-11-27】国常会研究深化投融资综合改革、优化汇金类平准基金，午后成长指数放量拉升（新华社/腾讯财经）。',
            '2024-09-24 一行一局一会一揽子政策：上证 +4.15%、深成指 +4.36%、创业板 +5.54%，成交 9744 亿，四交易日沪指累计涨超 12%（公开复盘）。'
        ],
        'sector': '利好整体：券商/非银、成长（创业板/科创）、宽基ETF弹性最大；银行/红利相对稳定。',
        'action': '盘中命中即按「政策底」处理：不追已涨停的脉冲，盯宽基ETF申购与券商二次发力；若尾盘量能不续，按脉冲而非趋势对待。',
        'why': '顶层会议把「稳市机制/增量政策」写进通稿，等于给指数托底背书；A股利好看整体，且常在午后发酵（会议通稿中午出）。'
    },
    {
        'id': 'politburo_cewc',
        'name': '政治局会议 / 中央经济工作会议定调',
        'level': '强', 'dir': 'mixed',
        'trigger': ['政治局会议', '中央政治局会议', '中央经济工作会议', '国务院金融委'],
        'must': ['资本市场', '股市', '活跃资本市场', '稳增长', '适度宽松', '降准', '降息', '扩大内需'],
        'forecast': ['政治局会议', '中央经济工作会议'],
        'forecast_hint': ['将于', '临近', '下周', '本月', '12月', '召开', '预期', '前瞻'],
        'cases': [
            '2023-07 政治局会议提「活跃资本市场、提振投资者信心」→ 8-27 印花税减半落地，市场短期提振；',
            '2018-10-19 高层与一行两会密集发声纾困 → 当日沪指 +2.58%，一个月反弹至 2700 上方（央视财经复盘）。'
        ],
        'sector': '定调「活跃/稳市」→ 券商、地产链、消费；定调「防风险/强监管」→ 高估值题材承压。',
        'action': '会议前一周起进入强预警观察：提前列出「若通稿含X则做Y」的条件单，通稿落地当日按结构而非指数判断。',
        'why': '最高层定调决定未来 1–3 个月政策方向，A 股对「预期差」最敏感，通稿措辞变化比数字更重要。'
    },
    {
        'id': 'pboc_liquidity',
        'name': '央行降准降息 / 流动性组合拳',
        'level': '强', 'dir': 'up',
        'trigger': ['降准', '降息', '下调存款准备金率', '逆回购', 'MLF', '互换便利', '回购增持再贷款', '适度宽松'],
        'must': ['央行', '降准', '降息', '流动性', '净投放', '再贷款', '互换便利'],
        'forecast': ['降准预期', '降息预期', '宽松预期'],
        'forecast_hint': ['预期', '将于', '本周', '下周', '落地', '窗口', '即将'],
        'cases': [
            '2024-09-24 央行创设证券基金保险公司互换便利、股票回购增持再贷款 → 当日沪指 +4.15%（公开复盘）。',
            '1996–1999 年 7 次降息、2 次降准，存款利率 10.98%→2.25%，为后续牛市提供流动性底色（百度百科/公开史料）。'
        ],
        'sector': '直接利好券商、银行、地产链与高股息；流动性宽松时成长弹性更大。',
        'action': '降准降息落地日盯成交额是否放大：放量则持股待涨，缩量高开则按利好兑现处理。',
        'why': '资金价格与流动性是估值分母，A 股对货币宽松的首次反应通常最直接，但持续性取决于成交。'
    },
    {
        'id': 'stamp_duty',
        'name': '证券交易印花税调整',
        'level': '强', 'dir': 'mixed',
        'trigger': ['印花税', '证券交易印花税'],
        'must': ['印花税', '减半', '下调', '上调', '单边', '征收'],
        'forecast': ['印花税'],
        'forecast_hint': ['研究', '拟', '预期', '将', '下调', '减半'],
        'cases': [
            '2008-04-24 印花税 3‰→1‰，当日沪指 +9.29%（央广网）；2008-09-19 改单边征收，当日 +9.45%、两市个股全部涨停。',
            '2007-05-29 深夜宣布 1‰→3‰，次日沪指跌约 6.5%、859 只跌停（央视网复盘）——上调是暴跌信号。'
        ],
        'sector': '下调→券商、非银金融、银行直接受益（2008-09-19 银行板块当日 +10.02%）；上调→全市场普跌、高估值首当其冲。',
        'action': '区分方向：下调/减半是强烈做多信号（历史上当日近涨停），上调/双边征收是立即降仓信号。',
        'why': '印花税直接改变交易成本与政策态度，是 A 股历史上最强烈的单日方向信号之一，上下行都极端。'
    },
    {
        'id': 'national_team_etf',
        'name': '国家队 / 汇金增持 ETF（类平准基金）',
        'level': '强', 'dir': 'up',
        'trigger': ['中央汇金', '国家队', '类平准基金', '平准基金', '中国诚通', '中国国新', '增持ETF', '增持交易型开放式指数基金'],
        'must': ['汇金', '国家队', '平准基金', '增持', '诚通', '国新'],
        'forecast': ['汇金', '国家队', '平准基金'],
        'forecast_hint': ['将', '拟', '继续', '预期', '支持', '增持'],
        'cases': [
            '2015-07 证金+汇金+21家券商合计不低于1200亿投蓝筹ETF → 7-09 附近形成政策底，一个月沪指最高反弹至 4184（央视财经）。',
            '2024-02 汇金扩大 ETF 增持范围 → A股春节前后快速反弹；2024 年底汇金持有 ETF 超万亿（上海证券报）。',
            '2025-04-07/08 汇金再增持 ETF 并首次明确类「平准基金」定位 → 情绪修复速度明显加快。'
        ],
        'sector': '宽基ETF（沪深300/上证50/中证1000/创业板/科创）直接受益；价值股估值修复，成长风格在流动性风险阶段获流动性。',
        'action': '出现「增持/继续增持/平准基金」字样即上调仓位下限；这是政策底信号，不等于市场底，仍需看杠杆出清是否完成。',
        'why': '真金白银入场改变资金供需，且常伴随央行流动性支持，是 A 股最可靠的「跌不深」变量。'
    },
    {
        'id': 'external_shock',
        'name': '外部冲击：关税 / 地缘战争 / 全球熔断',
        'level': '强', 'dir': 'down',
        'trigger': ['对等关税', '加征关税', '关税', '俄乌', '战争', '熔断', '油价战', 'OPEC', '中东', '伊朗'],
        'must': ['关税', '战争', '熔断', '油价', 'OPEC', '中东', '伊朗', '俄乌'],
        'forecast': ['关税', '地缘', '美联储', 'OPEC'],
        'forecast_hint': ['将于', '落地', '生效', '威胁', '预期', '决议', '会议'],
        'cases': [
            '2025-04-07 美国"对等关税"超预期：上证 -7.34%、创业板 -12.5%，成交 1.59 万亿；农业/稀土逆势（公开复盘）。',
            '2022-02-24 俄乌战争：上证 -1.70%、深成指 -2.20%，石油 +3.22%、黄金 +0.73%、军工走强。',
            '2020-02-03 疫情后首日：上证 -7.72%、深成指 -8.45%，逾3000股跌停；次日 V 型反弹。'
        ],
        'sector': '利空看结构：油气/黄金/军工/农业逆势；消费电子/跨境电商/锂电/高位题材重挫。',
        'action': '低开不追卖，先看是否有国家队/稳市政策接力；恐慌低开常是短线黄金坑，前提是没有新利空接力。',
        'why': '外部冲击制造情绪缺口，A 股指数跌幅有限但结构剧烈分化；国家队的对冲力度决定日内反转幅度。'
    },
    {
        'id': 'fed_monetary',
        'name': '美联储议息 / 美债利率 / 美元异动',
        'level': '中', 'dir': 'mixed',
        'trigger': ['美联储', 'FOMC', '加息', '降息', '点阵图', '美债收益率', '美元指数', 'CME'],
        'must': ['美联储', 'FOMC', '加息', '降息', '美债', '美元'],
        'forecast': ['FOMC', '美联储议息', 'CME'],
        'forecast_hint': ['将于', '本周', '下周', '概率', '预期', '决议', '公布'],
        'cases': [
            '2026-11 市场围绕美联储 12 月降息概率反复定价，CME FedWatch 概率变化直接影响 A 股开盘风险偏好（见当日深度检索）。',
            '美债收益率与美元指数走高通常压制成长股估值；人民币汇率企稳时外资流出压力减轻。'
        ],
        'sector': '美元/美债走强→高估值成长承压、黄金承压；降息预期升温→成长/贵金属受益。',
        'action': '把 CME 概率与美债方向写进开盘条件句；符合预期的议息冲击有限，「超预期」才是风险。',
        'why': '海外流动性通过汇率与外资风险偏好传导，影响开盘与成长风格，但很少单独决定 A 股全天方向。'
    },
    {
        'id': 'regulatory_crackdown',
        'name': '监管收紧 / 财务造假 / 违规减持查处',
        'level': '中', 'dir': 'down',
        'trigger': ['财务造假', '违规减持', '立案', '退市', '强监管', '全链条监管', '处罚'],
        'must': ['造假', '减持', '退市', '监管', '立案', '处罚'],
        'forecast': ['监管', '退市', '减持'],
        'forecast_hint': ['将', '拟', '新规', '征求意见', '从严'],
        'cases': [
            '2024-09-24 国常会与证监会同时强调「坚决查处财务造假、违规减持」——利好整体但题材股分化。',
            '历史上监管收紧期，微盘股/高质押/问题股风险显著上升，蓝筹相对抗跌。'
        ],
        'sector': '问题股、微盘股、高质押标的承压；优质蓝筹与高股息相对受益。',
        'action': '把它当作「结构过滤」而非「指数利空」：规避财务瑕疵标的，不因监管标题整体减仓。',
        'why': '严监管改变个股风险溢价，短期压制题材投机，长期利好市场生态。'
    },
    {
        'id': 'supply_policy',
        'name': '产业政策 / 涨价周期 / 重大工程',
        'level': '中', 'dir': 'mixed',
        'trigger': ['涨价', '合约价', '集邦', 'DRAM', 'NAND', '算力', '资本开支', 'OPEC', '反内卷', '收储'],
        'must': ['涨价', '合约价', 'DRAM', 'NAND', '算力', '集邦', '反内卷', '收储'],
        'forecast': ['合约价', '涨价', '资本开支'],
        'forecast_hint': ['预期', '将', '上调', '发布', '会议', '答辩'],
        'cases': [
            '存储周期：DRAM 强 / NAND 弱的剪刀差，2017/2021 涨价周期曾带动存储板块大幅跑赢（公开复盘）。',
            '2026-11 市场关注 DRAM/NAND 合约价与 AI 算力资本开支，集邦数据成为板块定价锚。'
        ],
        'sector': '直接受益上游与核心环节；成本敏感的下游制造承压。',
        'action': '把产业数据（合约价/资本开支）与股价背离当成主线索，缺一手数据时明说缺口，不编数字。',
        'why': '产业趋势是个股 alpha 的主来源，但对指数影响有限；把它写进「主线分两层」而非大盘判断。'
    }
]

UP_MARK = ('涨', '利好', '大涨', '拉升', '反弹', '涨停', '走强', '普涨', '稳市', '托底', '增持', '降准', '降息')
DOWN_MARK = ('跌', '利空', '暴跌', '跌停', '重挫', '杀跌', '收紧', '立案', '处罚', '加征', '熔断')

# 严格的「未来时」标记：只有这些词出现才算预告，避免把「研究/部署/召开」这类
# 已发生新闻里的常态词误判成即将发生。逐事件的 forecast_hint 用于兜底，但不含歧义词。
FUTURE_MARKERS = ('将于', '即将', '拟于', '预计将', '预期将', '前瞻', '临近',
                  '下周将', '计划于', '有望', '料将', '市场预期', '将召开', '将研究')


def _has_any(text, words):
    return any(w in text for w in words if w)


def _snippet(text, kw, width=46):
    i = text.find(kw)
    if i < 0:
        return text[:width]
    return text[max(0, i - 12):i + width]


def _parse_day(value):
    """从 '2026-11-27 10:30' / '2026/11/27' / '11月27日' 里取日期；失败返回 None。"""
    s = str(value or '')
    m = re.search(r'(20\d{2})[-/年.](\d{1,2})[-/月.](\d{1,2})', s)
    if not m:
        return None
    try:
        return datetime.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def _item_day(x, today):
    """条目事件日：优先 date，其次 time；都没有则按今天（快讯只有 HH:MM）。"""
    day = _parse_day(x.get('date') or '')
    if day:
        return day
    day = _parse_day(x.get('time') or '')
    if day:
        return day
    return today if NO_DATE_IS_TODAY else None


def _fresh(x, today, max_age):
    day = _item_day(x, today)
    if day is None:
        return False
    return 0 <= (today - day).days <= max_age


def detect_alerts(items, no_forecast=False, today=None):
    """扫描新闻/深料条目，返回命中的重大事件预警列表。

    items: [{'t':标题,'sum':摘要,'time'|'date':时间,'src'|'query':来源}, ...]
    no_forecast: True 时只报「已发生」，不报预告类（收盘档可用）。
    today: 基准日（datetime.date），默认北京时间今天。历史复盘稿超过时效窗口
           一律不计入，避免同一条旧新闻天天被报成「已发生·强预警」。
    """
    if today is None:
        today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).date()
    alerts = []
    for ev in EVENT_LIBRARY:
        happened, upcoming = [], []
        for x in items or []:
            title = str(x.get('t') or x.get('title') or '')
            body = str(x.get('sum') or x.get('content') or '')
            text = title + ' ' + body
            if not text.strip():
                continue
            meta = {
                'title': title[:90],
                'time': str(x.get('time') or x.get('date') or ''),
                'src': str(x.get('src') or x.get('query') or x.get('m') or ''),
                'hit': _snippet(text, next((k for k in ev['trigger'] if k in text), title[:8]))
            }
            # 时效闸：旧新闻（尤其是带历史日期的复盘稿）不能当今天的交易信号。
            # 两条通道分开判：预告可提前 3 天发，已发生只认 1 天内。
            is_future = _has_any(text, FUTURE_MARKERS)
            if not no_forecast and _has_any(text, ev['forecast']) and is_future:
                if _fresh(x, today, UPCOMING_MAX_AGE_DAYS):
                    meta['eventDay'] = str(_item_day(x, today) or '')
                    upcoming.append(meta)
            # 已发生：命中主题词 + 至少一个限定词（避免泛泛提到国常会就算暴涨预警）
            elif _has_any(text, ev['trigger']) and _has_any(text, ev['must']):
                if _fresh(x, today, HAPPENED_MAX_AGE_DAYS):
                    meta['eventDay'] = str(_item_day(x, today) or '')
                    happened.append(meta)
        if not happened and not upcoming:
            continue
        stage = 'happened' if happened else 'upcoming'
        evidence = happened or upcoming
        alerts.append({
            'id': ev['id'], 'name': ev['name'], 'level': ev['level'], 'dir': ev['dir'],
            'stage': stage, 'stageLabel': '已发生' if stage == 'happened' else '即将发生',
            'evidenceCount': len(evidence),
            'evidence': evidence[:3],
            'cases': ev['cases'], 'sector': ev['sector'],
            'action': ev['action'], 'why': ev['why']
        })
    rank = {'强': 0, '中': 1, '观察': 2}
    alerts.sort(key=lambda a: (rank.get(a['level'], 9), 0 if a['stage'] == 'happened' else 1,
                               -a['evidenceCount']))
    return alerts


def primer():
    """给三报 SYSTEM 追加的「历史大事件规律 + 强预警写作要求」文字。"""
    return """

【重大事件强预警清单（2026-11-27 汇总；案例数字只作类比，不得冒充今日事实）】
规律一（顶层会议是 A 股最大的单日方向变量）：国务院常务会议 / 政治局会议 / 中央经济工作会议
  一旦出现「资本市场 / 稳市机制 / 增量政策 / 汇金类平准基金 / 中长期资金入市」字样，按政策底处理。
  历史复盘（2026-11-27）午间国常会定调，午后科创50、创业板等成长指数放量大幅拉升；
  历史复盘（2024-09-24）一行一局一会，上证 +4.15%、创业板 +5.54%，四交易日沪指累计涨超12%。
  这些数字是历史类比，今日数字一律以事实包行情为准，禁止照抄。
  这类消息常在午间通稿发布 → 午报必须扫描，不能只看早盘。
规律二（方向信号强度排序）：印花税调整 > 顶层会议定调 > 降准降息 > 国家队增持ETF > 产业/监管。
  2008-04-24 印花税 3‰→1‰ 当日沪指 +9.29%；2008-09-19 改单边当日 +9.45%、个股全线涨停；
  2007-05-29 深夜上调印花税，次日跌约6.5%、859只跌停——上调/收紧是立即降仓信号。
规律三（利空看结构、利好看整体）：外部关税/战争/熔断下指数常只小跌，但油气/黄金/军工/农业逆势大涨；
  国内政策利好是全市场普涨，券商和非银弹性最大。2025-04-07 对等关税：上证 -7.34%、创业板 -12.5%。
规律四（国家队是「跌不深」变量）：2015-07 证金+汇金+券商 1200 亿投蓝筹 ETF，政策底形成；
  2024-02 汇金扩大 ETF 增持后春节前快速反弹；2025-04 汇金明确类「平准基金」定位。
  重大利空日不宜尾盘追卖——先看是否有国家队/稳市政策接力。
规律五（最怕「超预期」三个字）：美联储议息、关税、财报只要符合预期冲击有限，超预期才引发暴跌。
  恐慌低开常是短线黄金坑，前提是没有新利空接力；情绪修复通常 1–5 个交易日。

【强预警写作硬要求（命中事实包「重大事件预警」时最高优先级）】
- oneLine 开头必须点名事件与方向（例：「政策底信号：国常会午间定调稳市，成长指数午后放量拉升…」），
  示例里的措辞不是今日事实，具体涨幅只能照抄事实包，不得照抄提示词里的历史案例数字。
  不得把重大事件埋在新闻列表里。
- 第一段必须出现「⚠事件强预警：事件名（已发生/即将发生）+ 历史参照 + 今日盘面验证点」；
  第四段「中期时间轴」要把该事件的下一时间节点与失效条件写成可验证的条件句。
- watch 至少 1 条写该事件的下一节点（会议/通稿/落地日）与证伪条件。
- 历史案例数字只能作类比并标注「历史复盘/回测案例」，绝不能写成今天已经发生的事实。
"""


def banner(alerts):
    """给 content.eventAlert 用的确定性提示串（模型不可用时也有强预警）。"""
    if not alerts:
        return ''
    out = []
    for a in alerts[:3]:
        out.append('⚠强预警｜%s（%s）｜%s｜%s' % (
            a['name'], a['stageLabel'], a['sector'], a['action']))
    return ' '.join(out)


def self_test():
    assert len(EVENT_LIBRARY) >= 8, '事件库覆盖不足'
    ids = {e['id'] for e in EVENT_LIBRARY}
    for need in ('gov_council_capital_market', 'stamp_duty', 'national_team_etf',
                 'external_shock', 'fed_monetary'):
        assert need in ids, '缺关键事件类型: ' + need
    # 今日国常会案例必须命中「已发生·强·up」
    a = detect_alerts([{'t': '国常会研究持续深化资本市场投融资综合改革',
                        'sum': '完善资本市场稳市机制，优化中央汇金公司类平准基金功能，提供充足流动性保障',
                        'time': '11:30', 'src': '新华社'}])
    g = [x for x in a if x['id'] == 'gov_council_capital_market']
    assert g and g[0]['level'] == '强' and g[0]['dir'] == 'up' and g[0]['stage'] == 'happened', '国常会命中失败'
    # 预告类必须标「即将发生」
    f = detect_alerts([{'t': '国务院常务会议将于下周召开，研究资本市场改革'}])
    gf = [x for x in f if x['id'] == 'gov_council_capital_market']
    assert gf and gf[0]['stage'] == 'upcoming', '预告类识别失败'
    # 时效闸：11-27 的历史复盘稿，12-04 再抓到也不能算「今日已发生」
    base = datetime.date(2026, 12, 4)
    old = detect_alerts([{'t': '【历史复盘·2026-11-27】国常会研究投融资综合改革、优化汇金类平准基金',
                          'date': '2026-11-27 12:00', 'sum': '午后成长指数放量拉升'}], today=base)
    assert not [x for x in old if x['id'] == 'gov_council_capital_market'], '过期复盘稿误报为已发生'
    fresh = detect_alerts([{'t': '国常会研究投融资综合改革、优化汇金类平准基金',
                            'date': '2026-12-04 11:30', 'sum': '午后成长指数放量拉升'}], today=base)
    assert [x for x in fresh if x['id'] == 'gov_council_capital_market'], '当日事件漏报'
    # 印花税上调应判为 down 混合，且区分方向由 must/action 给出
    s = detect_alerts([{'t': '证券交易印花税上调至3‰', 'sum': '两市跌停859家'}])
    assert any(x['id'] == 'stamp_duty' for x in s), '印花税命中失败'
    # 无关新闻不误报
    assert detect_alerts([{'t': '某上市公司发布三季报', 'sum': '业绩符合预期'}]) == [], '误报'
    assert '国常会' in primer() and '印花税' in primer(), '注意事项未接入事件规律'
    assert '强预警' in banner(a), '强预警横幅缺失'
    return True


if __name__ == '__main__':
    if '--self-test' in sys.argv:
        try:
            self_test()
            print('[event_alert] 自测通过：%d 类事件，规律已接入三报注意事项' % len(EVENT_LIBRARY))
        except AssertionError as e:
            print('[event_alert] 自测失败: %s' % e)
            sys.exit(1)
    else:
        print(json.dumps([{'id': e['id'], 'name': e['name'], 'level': e['level']}
                          for e in EVENT_LIBRARY], ensure_ascii=False, indent=1))
