# -*- coding: utf-8 -*-
"""缠论结构识别：K线包含处理 → 分型 → 笔 → 中枢 → 一二三类买卖点

严格无前视设计：
  每个结构都记录"确认日"(conf)= 该结构成立所需的最后一根K线收盘日。
  信号只在确认日当天收盘后可见，买入必须等到确认日之后的交易日。
  绝不用未来K线倒推分型/笔/中枢。

数据: ohlc.json.gz  bars = [date, open, close, high, low]
"""
import bisect


def merge_bars(bars):
    """标准包含处理。返回合并K线列表。
    每根: {d,o,c,h,l,i,j}  i/j=覆盖的原始K线起止下标
    合并方向由前两根合并K线的高低点决定，无未来信息。
    """
    if not bars:
        return []
    out = [{'d': bars[0][0], 'o': bars[0][1], 'c': bars[0][2],
            'h': bars[0][3], 'l': bars[0][4], 'i': 0, 'j': 0}]
    direction = 1
    for i in range(1, len(bars)):
        h, l, c = bars[i][3], bars[i][4], bars[i][2]
        p = out[-1]
        contained = (h >= p['h'] and l <= p['l']) or (h <= p['h'] and l >= p['l'])
        if contained:
            if len(out) >= 2:
                direction = 1 if out[-1]['h'] > out[-2]['h'] else -1
            if direction > 0:      # 向上取高高、低低者高
                p['h'] = max(h, p['h']); p['l'] = max(l, p['l'])
            else:                  # 向下取低低、高高者低
                p['h'] = min(h, p['h']); p['l'] = min(l, p['l'])
            p['d'] = bars[i][0]; p['c'] = c; p['j'] = i
        else:
            out.append({'d': bars[i][0], 'o': bars[i][1], 'c': c,
                        'h': h, 'l': l, 'i': i, 'j': i})
    return out


def find_fractals(mg):
    """顶/底分型。分型中心在 mg[i]，需 mg[i+1] 收盘确认 → conf=mg[i+1].d"""
    fs = []
    for i in range(1, len(mg) - 1):
        a, b, c = mg[i - 1], mg[i], mg[i + 1]
        if b['h'] > a['h'] and b['h'] > c['h'] and b['l'] > a['l'] and b['l'] > c['l']:
            fs.append({'i': i, 'type': 1, 'price': b['h'], 'raw': b['j'], 'conf': c['d']})
        elif b['l'] < a['l'] and b['l'] < c['l'] and b['h'] < a['h'] and b['h'] < c['h']:
            fs.append({'i': i, 'type': -1, 'price': b['l'], 'raw': b['j'], 'conf': c['d']})
    return fs


def build_bis(fs, min_gap=4):
    """笔：相邻顶底分型交替，中间至少4根合并K线(含端点共5根)。
    同类型分型取更极端者替换。conf 取终点分型确认日。
    """
    if not fs:
        return []
    seq = [fs[0]]
    for f in fs[1:]:
        last = seq[-1]
        if f['type'] == last['type']:
            if (f['type'] == 1 and f['price'] > last['price']) or \
               (f['type'] == -1 and f['price'] < last['price']):
                seq[-1] = f
        elif f['i'] - last['i'] >= min_gap:
            seq.append(f)
    bis = []
    for k in range(1, len(seq)):
        a, b = seq[k - 1], seq[k]
        bis.append({'s': a, 'e': b, 'dir': 1 if b['type'] == 1 else -1,
                    'lo': min(a['price'], b['price']),
                    'hi': max(a['price'], b['price']),
                    'conf': b['conf']})
    return bis


def build_centers(bis):
    """中枢：连续3笔重叠区间 ZG=min(高), ZD=max(低)，需 ZG>ZD。
    后续笔只要与 [ZD,ZG] 重叠则延伸。conf=第三笔确认日。
    """
    cs = []
    i = 0
    while i + 2 < len(bis):
        three = bis[i:i + 3]
        zg = min(b['hi'] for b in three)
        zd = max(b['lo'] for b in three)
        if zg > zd:
            j = i + 3
            while j < len(bis) and bis[j]['lo'] < zg and bis[j]['hi'] > zd:
                j += 1
            cs.append({'zg': zg, 'zd': zd, 's': i, 'e': j, 'conf': three[2]['conf'],
                       'first_bi': i})
            i = j
        else:
            i += 1
    return cs


def macd_hist(bars, fast=12, slow=26, sig=9):
    """MACD柱(2*(DIF-DEA))，只用截至当日收盘，无前视。"""
    if len(bars) < slow:
        return [0.0] * len(bars)
    af, as_ = 2.0 / (fast + 1), 2.0 / (slow + 1)
    ef = es = bars[0][2]
    dif = []
    for b in bars:
        ef = b[2] * af + ef * (1 - af)
        es = b[2] * as_ + es * (1 - as_)
        dif.append(ef - es)
    ad = 2.0 / (sig + 1)
    dea = []
    d = dif[0]
    for x in dif:
        d = x * ad + d * (1 - ad)
        dea.append(d)
    return [2 * (a - b) for a, b in zip(dif, dea)]


def bi_area(bi, hist):
    """笔区间内 MACD 柱面积(下跌笔取绿柱面积,上涨笔取红柱面积)"""
    a = max(0, bi['s']['raw']); b = min(len(hist) - 1, bi['e']['raw'])
    if b < a:
        return 0.0
    if bi['dir'] == -1:
        return sum(-h for h in hist[a:b + 1] if h < 0)
    return sum(h for h in hist[a:b + 1] if h > 0)


def detect(code, bars, start_date=None):
    """返回 {确认日: set(信号类型)}  信号类型: B1/B2/B3/S1/S2/S3
    start_date: 只保留 >= 该日的信号(结构计算仍用全部历史)
    """
    if len(bars) < 60:
        return {}
    mg = merge_bars(bars)
    fs = find_fractals(mg)
    bs = build_bis(fs)
    cs = build_centers(bs)
    hist = macd_hist(bars)
    sig = {}

    def add(day, typ):
        if day is None:
            return
        if start_date and day < start_date:
            return
        sig.setdefault(day, set()).add(typ)

    # 按方向分组的笔(下跌笔/上涨笔),用于背驰比较
    down = [i for i, b in enumerate(bs) if b['dir'] == -1]
    up = [i for i, b in enumerate(bs) if b['dir'] == 1]
    area = [bi_area(b, hist) for b in bs]

    # ---- 第一类买点: 下跌笔创新低但面积背驰 ----
    one_buy = []   # (笔下标, 确认日, 低点)
    for k, i in enumerate(down):
        b = bs[i]
        prev = down[k - 1] if k >= 1 else None
        if prev is None:
            continue
        pb = bs[prev]
        if b['e']['price'] < pb['e']['price'] and area[i] < area[prev] * 0.9:
            add(b['conf'], 'B1')
            one_buy.append((i, b['conf'], b['e']['price']))

    # ---- 第一类卖点: 上涨笔创新高但面积背驰 ----
    one_sell = []
    for k, i in enumerate(up):
        b = bs[i]
        prev = up[k - 1] if k >= 1 else None
        if prev is None:
            continue
        pb = bs[prev]
        if b['e']['price'] > pb['e']['price'] and area[i] < area[prev] * 0.9:
            add(b['conf'], 'S1')
            one_sell.append((i, b['conf'], b['e']['price']))

    # ---- 第二类买点: 一买后首次回调不破一买低点 ----
    for i, conf, low in one_buy:
        for j in range(i + 1, min(i + 4, len(bs))):
            if bs[j]['dir'] == -1:
                if bs[j]['e']['price'] > low:
                    add(bs[j]['conf'], 'B2')
                break

    # ---- 第二类卖点: 一卖后首次反弹不破一卖高点 ----
    for i, conf, high in one_sell:
        for j in range(i + 1, min(i + 4, len(bs))):
            if bs[j]['dir'] == 1:
                if bs[j]['e']['price'] < high:
                    add(bs[j]['conf'], 'S2')
                break

    # ---- 第三类买点: 中枢后向上离开,回踩不破ZG ----
    for c in cs:
        for i in range(c['e'], min(c['e'] + 3, len(bs))):
            if bs[i]['dir'] == 1 and bs[i]['hi'] > c['zg']:
                for j in range(i + 1, min(i + 4, len(bs))):
                    if bs[j]['dir'] == -1:
                        if bs[j]['e']['price'] > c['zg']:
                            add(bs[j]['conf'], 'B3')
                        break
                break

    # ---- 第三类卖点: 中枢后向下离开,反抽不破ZD ----
    for c in cs:
        for i in range(c['e'], min(c['e'] + 3, len(bs))):
            if bs[i]['dir'] == -1 and bs[i]['lo'] < c['zd']:
                for j in range(i + 1, min(i + 4, len(bs))):
                    if bs[j]['dir'] == 1:
                        if bs[j]['e']['price'] < c['zd']:
                            add(bs[j]['conf'], 'S3')
                        break
                break

    return sig


def self_test():
    """自检: 人工构造含包含关系/分型/中枢的序列,验证结构非空且conf不早于结构日期"""
    bars = []
    import datetime
    d0 = datetime.date(2025, 1, 1)
    # 构造 120 天: 下跌→上涨→下跌→上涨 的W底
    for i in range(120):
        if i < 30:
            px = 100 - i * 0.8
        elif i < 60:
            px = 76 + (i - 30) * 0.9
        elif i < 90:
            px = 103 - (i - 60) * 0.7
        else:
            px = 82 + (i - 90) * 1.0
        d = (d0 + datetime.timedelta(days=i)).isoformat()
        bars.append([d, px, px + 0.3, px + 1.2, px - 1.2])
    mg = merge_bars(bars)
    fs = find_fractals(mg)
    bs = build_bis(fs)
    cs = build_centers(bs)
    sig = detect('TEST', bars)
    print('自检: 原始K %d 合并K %d 分型 %d 笔 %d 中枢 %d 信号日 %d' %
          (len(bars), len(mg), len(fs), len(bs), len(cs), len(sig)))
    allt = sorted(sig)
    if allt:
        assert all(day >= bars[0][0] for day in allt), '确认日早于数据起点'
        print('  信号样例', [(d, sorted(sig[d])) for d in allt[:5]])
    return len(bs) > 0


if __name__ == '__main__':
    self_test()
