# -*- coding: utf-8 -*-
"""缠论候选池 + 买点→卖点跟踪 · 云端版（GitHub Actions 每天跑）

与本地 chanlun_candidate_build.py 的区别：
  - 本地版依赖通达信 TCP 抓 1 分钟做 30m/60m 共振，云端跑不了
  - 本版用腾讯前复权日K（fetch_kline_tencent），纯日线跑缠论 detect
  - 信号口径：日线 B1/B2/B3 买点 + 其后第一个 S1/S2/S3 卖点
  - 买卖价：买点确认日 T+1 开盘买 → 卖点确认日 T+1 开盘卖，扣 0.31% 成本
  - 严格无前视：结构确认日当天收盘后可见，买卖都在确认日之后
  - 卖点每天更新：新出现的卖点自动补进台账

股票清单来自 data.js（build.yml 每天更新，6082 只）；日K 结果缓存 6 小时内复用，
避免每次全量重抓。输出 chanlun_cloud_data.js → window.AB_CHANLUN_CLOUD。

用法：python github_ci/chanlun_cloud.py [--max 200] [--threads 8]
"""
import os, sys, json, gzip, time, re, io, threading, datetime, statistics, argparse
from concurrent.futures import ThreadPoolExecutor, as_completed

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
from chanlun import detect

COST = 0.31
PRIO_B = {'B1': 1, 'B2': 2, 'B3': 3}
PRIO_S = {'S1': 1, 'S2': 2, 'S3': 3}
CACHE = os.path.join(ROOT, '.chanlun_kline_cache.json')

# ---- 腾讯前复权日K：三入口轮换 + 串行限流（与 build_data.py 同款） ----
TC_HOSTS = [
    "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get",
    "https://ifzq.gtimg.cn/appstock/app/fqkline/get",
    "https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get",
]
TC_MIN_INTERVAL = float(os.environ.get("TC_MIN_INTERVAL", "0.08"))
_tc_lock = threading.Lock()
_tc_last, _tc_rr = {}, [0]
try:
    import urllib.request
except ImportError:
    urllib = None


def http_get(url, timeout=15, referer=None):
    req = urllib.request.Request(url)
    req.add_header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
    if referer:
        req.add_header("Referer", referer)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read().decode("utf-8", "ignore")
    except Exception:
        return None


def _tc_throttle(host):
    while True:
        with _tc_lock:
            nowt = time.time()
            gap = TC_MIN_INTERVAL - (nowt - _tc_last.get(host, 0))
            if gap <= 0:
                _tc_last[host] = nowt
                return
        time.sleep(gap)


def fetch_kline(code, n=200):
    """腾讯前复权日K → [date,o,c,h,l,v]，失败返回 None。code 形如 601166.SH"""
    bare = code[:6]
    sym = ('sh' if code.endswith('.SH') else 'sz' if code.endswith('.SZ') else 'bj') + bare
    with _tc_lock:
        start = _tc_rr[0]
    for k in range(len(TC_HOSTS)):
        host = TC_HOSTS[(start + k) % len(TC_HOSTS)]
        _tc_throttle(host)
        txt = http_get(host + "?param=%s,day,,,%d,qfq" % (sym, n))
        if not txt:
            continue
        try:
            node = (json.loads(txt).get("data") or {}).get(sym) or {}
        except Exception:
            continue
        rows = node.get("qfqday") or node.get("day") or []
        out = []
        for r in rows:
            if len(r) < 6:
                continue
            try:
                out.append([str(r[0])[:10], float(r[1]), float(r[2]),
                            float(r[3]), float(r[4]), float(r[5])])
            except (TypeError, ValueError):
                continue
        if out:
            with _tc_lock:
                _tc_rr[0] = (start + k + 1) % len(TC_HOSTS)
            return out
    return None


def load_universe(path=None):
    """从 data.js 拿股票清单（排除 ETF/北交所按 kind 过滤可选）"""
    p = path or os.path.join(ROOT, 'data.js')
    s = io.open(p, 'r', encoding='utf-8', errors='replace').read()
    m = re.search(r'window\.AB_DATA\s*=\s*(\{.*?\});', s, re.S)
    if not m:
        raise RuntimeError('data.js 里找不到 AB_DATA')
    d = json.loads(m.group(1))
    rows = d.get('rows', [])
    return [(r['code'], r.get('name', '')) for r in rows if r.get('code')]


def load_cache():
    if os.path.exists(CACHE):
        try:
            obj = json.load(open(CACHE, encoding='utf-8'))
            if time.time() - obj.get('ts', 0) < 6 * 3600:  # 6小时内复用
                return obj.get('bars', {})
        except Exception:
            pass
    return {}


def save_cache(bars):
    try:
        tmp = CACHE + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump({'ts': time.time(), 'bars': bars}, f, ensure_ascii=False)
        os.replace(tmp, CACHE)
    except Exception as e:
        print('  cache 写入失败（忽略）:', e)


def stat_group(xs):
    pos = [x for x in xs if x > 0]
    neg = [x for x in xs if x < 0]
    n = len(xs)
    return dict(n=n, win_n=len(pos), loss_n=len(neg),
                win_rate=round(100 * len(pos) / n, 2) if n else 0,
                avg_win=round(statistics.mean(pos), 3) if pos else 0,
                avg_loss=round(statistics.mean(neg), 3) if neg else 0,
                avg=round(statistics.mean(xs), 3) if n else 0,
                pl_ratio=round(statistics.mean(pos) / abs(statistics.mean(neg)), 3)
                          if pos and neg else None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--max', type=int, default=0, help='只处理前 N 只（调试用）')
    ap.add_argument('--threads', type=int, default=8)
    ap.add_argument('--no-cache', action='store_true')
    ap.add_argument('--universe', default='', help='自定义股票清单 data.js 路径（测试用）')
    args = ap.parse_args()

    uni = load_universe(args.universe or None)
    if args.max:
        uni = uni[:args.max]
    print('股票清单 %d 只' % len(uni), flush=True)

    cache = {} if args.no_cache else load_cache()
    bars_all = {}
    need = [(c, nm) for c, nm in uni if c not in cache]
    print('需抓取 %d 只（缓存命中 %d）' % (len(need), len(uni) - len(need)), flush=True)

    t0 = time.time()
    def work(item):
        c, nm = item
        kl = fetch_kline(c, 200)
        if not kl:  # 抓失败重试一次（并发时三入口轮换可能竞争）
            time.sleep(0.3)
            kl = fetch_kline(c, 200)
        return c, kl
    with ThreadPoolExecutor(max_workers=args.threads) as ex:
        futs = {ex.submit(work, it): it[0] for it in need}
        done = ok = 0
        for fut in as_completed(futs):
            done += 1
            c = futs[fut]
            try:
                _, kl = fut.result()
            except Exception:
                kl = None
            if kl and len(kl) >= 60:
                bars_all[c] = kl
                ok += 1
            if done % 500 == 0 or done == len(need):
                print('  抓取 %d/%d 成功%d %.0fs' % (done, len(need), ok, time.time() - t0), flush=True)

    # 合并缓存
    for c, nm in uni:
        if c in bars_all:
            cache[c] = bars_all[c]
    save_cache(cache)
    print('日K就绪 %d 只 · %.0fs' % (len(cache), time.time() - t0), flush=True)

    # 全局交易日序列（信号窗口用）
    alldays = sorted({r[0] for kl in list(cache.values())[:500] for r in kl[-12:]})
    asOf = alldays[-1] if alldays else datetime.date.today().isoformat()
    win = alldays[-8:]
    print('asOf=%s 信号窗口 %s~%s' % (asOf, win[0], win[-1]), flush=True)

    NAMES = dict(uni)
    TRACK = []       # 全部买点→卖点台账
    CAND = []        # 信号窗口内的今日候选
    for code, kl0 in cache.items():
        bars = [[r[0], r[1], r[2], r[3], r[4]] for r in kl0 if r[0] >= '2026-06-01']
        if len(bars) < 60:
            continue
        try:
            sig = detect(code, bars)
        except Exception:
            continue
        if not sig:
            continue
        buys = sorted(d for d, t in sig.items() if any(x.startswith('B') for x in t))
        sells = sorted(d for d, t in sig.items() if any(x.startswith('S') for x in t))
        if not buys:
            continue
        idx = {r[0]: i for i, r in enumerate(bars)}
        last_close = float(bars[-1][2])
        for bd in buys:
            bi = idx.get(bd)
            if bi is None or bi + 1 >= len(bars):
                continue
            bp = float(bars[bi + 1][1])
            if bp <= 0:
                continue
            bt = max((t for t in sig[bd] if t.startswith('B')), key=lambda x: PRIO_B[x])
            sd = next((s for s in sells if s > bd and s in idx), None)
            selld = None
            if sd is not None:
                si = idx[sd]
                st = max((t for t in sig[sd] if t.startswith('S')), key=lambda x: PRIO_S[x])
                if si + 1 < len(bars):
                    sp = float(bars[si + 1][1])
                    if sp > 0:
                        ret = (sp / bp - 1) * 100 - COST
                        selld = dict(sd=sd, st=st, sp=round(sp, 4), ret=round(ret, 3),
                                     hold=(si + 1) - (bi + 1), status='closed')
                else:
                    # 卖点今日刚确认、T+1未到
                    fret = (last_close / bp - 1) * 100 - COST
                    selld = dict(sd=sd, st=st, sp=None, ret=None, fret=round(fret, 3),
                                 hold=si - (bi + 1), status='sell_pending')
            if selld is None:
                fret = (last_close / bp - 1) * 100 - COST
                selld = dict(sd=None, st=None, sp=None, ret=None, fret=round(fret, 3),
                             hold=(len(bars) - 1) - (bi + 1), status='holding')

            rec = dict(code=code, name=NAMES.get(code, ''), bd=bd, bt=bt, bp=round(bp, 4), **selld)
            TRACK.append(rec)
            # 今日候选：信号在窗口内、且是 B3（与本地候选池策略线一致）
            if bd in win and bt == 'B3':
                ri = idx[bd]
                q = bars[ri]
                prev = bars[ri - 1][2] if ri > 0 else float(q[2])
                CAND.append(dict(
                    code=code, name=NAMES.get(code, ''), sig_day=bd,
                    close=round(float(q[2]), 4),
                    chg=round((float(q[2]) / prev - 1) * 100, 3) if prev > 0 else None,
                    bt=bt, bp=round(bp, 4),   # 2026-12-09：主表也走云端，需带买点类型/入场价
                    sell=selld,
                ))

    closed = [x for x in TRACK if x['status'] == 'closed']
    stats = dict(overall=stat_group([x['ret'] for x in closed]),
                 by_buy={b: stat_group([x['ret'] for x in closed if x['bt'] == b])
                         for b in ['B1', 'B2', 'B3']})
    CAND.sort(key=lambda x: (x['sig_day'], x['code']), reverse=True)

    build = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).strftime('%Y-%m-%d %H:%M')
    out = dict(
        version='1.0', asOf=asOf, buildAt=build, cost=COST,
        sigWindow=win, note='云端纯日线缠论（腾讯前复权日K，无分钟共振）：日线B1/B2/B3买点→其后首个S1/S2/S3卖点。'
                            'T+1开盘买→卖点T+1开盘卖，扣0.31%成本。未出卖点标持有中（浮动收益，未实现）。每天自动更新。',
        universe=len(cache), nTrack=len(TRACK), nClosed=len(closed),
        stats=stats,
        candidates=CAND[:300],
        detail=sorted(closed, key=lambda x: x['bd'], reverse=True)[:400],
    )
    txt = 'window.AB_CHANLUN_CLOUD = ' + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ';\n'
    dst = os.path.join(ROOT, 'chanlun_cloud_data.js')
    with open(dst, 'w', encoding='utf-8') as f:
        f.write(txt)
    print('写入', dst, '%.1f KB' % (len(txt.encode()) / 1024), flush=True)
    print('买点%d 已平仓%d 今日候选%d' % (len(TRACK), len(closed), len(CAND)), flush=True)
    o = stats['overall']
    if o['n']:
        print('汇总：盈%d/亏%d 胜率%.1f%% 均%+.2f%%' %
              (o['win_n'], o['loss_n'], o['win_rate'], o['avg']), flush=True)


if __name__ == '__main__':
    main()
