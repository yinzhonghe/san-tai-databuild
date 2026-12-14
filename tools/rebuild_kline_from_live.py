# -*- coding: utf-8 -*-
"""云端 K 线地基重建：main 分支旧 kline 分片 + data 分支每日 ohlc_v2 增量 → 最新 kline 分片。

背景（2026-12-14 根治）：
  tools/build_kline.py 的 --cache 默认写死 Windows 路径 C:/Users/.../Temp/kc，
  GitHub Linux runner 上 glob 为空 → 从不生成 kline → panel.js 0 样本 →
  panel_sample100k.jsonl 从无产出，而 workflow 用 `|| echo warning` 吞掉失败仍报 success。
  其实 main 分支已随包带完整 kline 分片（250 根、asOf=12-01），data 分支每天产出
  live_shards/ohlc_v2_*.json.gz（最新交易日增量）。两者拼接即可把地基推到最新，
  无需在 runner 上重新抓全市场（20~30 分钟且易被 IP 限流）。

用法：
  python tools/rebuild_kline_from_live.py --live-dir /tmp/fl_state/live_shards --kline-dir kline
  python tools/rebuild_kline_from_live.py --live-dir ... --dry-run     # 只校验不写盘

数据口径：
  ohlc_v2 bar = [date, open, close, high, low, volume]（与 build_kline.encode 入参一致）。
  kline 分片是 encode() 打包串；decode() 返回 (day, o, h, l, c, v)，
  需还原成日期串并按 encode 的 (date, o, c, h, l, v) 顺序重排后再追加、重编码。
  绝不用未复权价覆盖复权序列，避免除权日假跳空。
"""
import argparse
import datetime
import glob
import gzip
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_kline import encode, decode, _days_since_epoch

BASE = datetime.date(2020, 1, 1)
BARS = 250


def _bar_key(bar):
    """bar 第一元素统一成 yyyymmdd 字符串，用于去重/排序。"""
    return str(bar[0])[:10].replace('-', '')


def load_live(live_dir):
    """读取 data 分支的 ohlc_v2_*.json.gz，按 code 汇总去重后的 bar（encode 入参格式）。"""
    out = {}
    files = sorted(glob.glob(os.path.join(live_dir, 'ohlc_v2_*.json.gz')))
    if not files:
        raise RuntimeError('live 目录无 ohlc_v2_*.json.gz: %s' % live_dir)
    for f in files:
        try:
            with gzip.open(f, 'rb') as fh:
                d = json.loads(fh.read().decode('utf-8', 'ignore'))
        except Exception as e:
            print('[rebuild] 跳过损坏分片 %s: %s' % (os.path.basename(f), str(e)[:80]))
            continue
        for code, rec in (d.get('codes') or {}).items():
            if not isinstance(rec, dict):
                continue
            for b in (rec.get('bars') or []):
                if not isinstance(b, list) or len(b) < 6:
                    continue
                ds = _bar_key(b)
                if len(ds) != 8 or not ds.isdigit():
                    continue
                try:
                    vals = [float(b[1]), float(b[2]), float(b[3]), float(b[4]), float(b[5])]
                except (TypeError, ValueError):
                    continue
                if min(vals[:4]) <= 0 or vals[4] < 0:
                    continue
                out.setdefault(code, {})[ds] = [ds] + vals  # [date, o, c, h, l, v]
    # 按日期排序
    return {c: [v for _, v in sorted(items.items())] for c, items in out.items()}


def decode_to_encode(packed):
    """decode() -> encode 入参。
    decode 返回 (day, o, h, l, c, v)，day 是距 2020-01-01 的天数；
    encode 入参是 (date, o, c, h, l, v)，需还原日期串并交换 h/l/c 顺序。
    """
    rows = []
    for r in decode(packed):
        try:
            day = BASE + datetime.timedelta(days=int(r[0]))
        except Exception:
            continue
        rows.append([day.strftime('%Y%m%d'), r[1], r[4], r[2], r[3], r[5]])
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--live-dir', required=True, help='data 分支 live_shards 目录')
    ap.add_argument('--kline-dir', default='kline')
    ap.add_argument('--out-dir', default='', help='默认原地写 kline-dir；可指定临时目录先验证')
    ap.add_argument('--bars', type=int, default=BARS)
    ap.add_argument('--dry-run', action='store_true')
    args = ap.parse_args()

    kdir = args.kline_dir
    odir = args.out_dir or kdir
    idx_path = os.path.join(kdir, 'index.json')
    if not os.path.exists(idx_path):
        raise RuntimeError('缺少 %s（应随 main 分支带上）' % idx_path)
    idx = json.loads(open(idx_path, encoding='utf-8').read())
    live = load_live(args.live_dir)
    print('[rebuild] 增量文件覆盖 %d 只 · 最新 %s' % (len(live), max((b[-1][0] for b in live.values()), default='—')))

    code_map = idx.get('map') or {}
    data = {}
    asof = idx.get('asOf')
    appended = 0
    for sid in sorted({int(v) for v in code_map.values()}):
        shard = os.path.join(kdir, 's%d.json' % sid)
        if not os.path.exists(shard):
            raise RuntimeError('缺分片 %s' % shard)
        j = json.loads(open(shard, encoding='utf-8').read())
        for code, packed in (j.get('codes') or {}).items():
            kl = decode_to_encode(packed)
            if not kl:
                continue
            fresh = live.get(code) or []
            if fresh:
                last = kl[-1][0]
                extra = [b for b in fresh if b[0] > last]
                if extra:
                    kl.extend(extra)
                    appended += 1
            kl = kl[-args.bars:]
            packed_new = encode(kl)
            if not packed_new:
                continue
            data[code] = (sid, packed_new)
            d = kl[-1][0]
            if asof is None or d > asof:
                asof = d
    if not data:
        raise RuntimeError('合并后无可用 K 线，拒绝写盘')

    # 门禁：每只 bar 数足够、asOf 必须 >= 旧 asOf（禁止倒灌）
    old_asof = str(idx.get('asOf') or '')
    if asof < old_asof:
        raise RuntimeError('asOf 倒灌: %s < %s' % (asof, old_asof))
    short = [c for c, (_, p) in data.items() if len(p) < 4 + 60 * 17]
    if len(short) > len(data) * 0.05:
        raise RuntimeError('有效 bar<60 的标的过多: %d/%d' % (len(short), len(data)))

    print('[rebuild] 合并完成 %d 只 · 追加增量 %d 只 · asOf %s -> %s' % (len(data), appended, old_asof, asof))
    if args.dry_run:
        print('[rebuild] dry-run 通过，未写盘')
        return 0

    os.makedirs(odir, exist_ok=True)
    by_shard = {}
    for c, (sid, packed) in data.items():
        by_shard.setdefault(sid, {})[c] = packed
    for sid, codes in by_shard.items():
        p = os.path.join(odir, 's%d.json' % sid)
        tmp = p + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as fh:
            json.dump({'asOf': asof, 'codes': codes}, fh, ensure_ascii=False, separators=(',', ':'))
        if os.path.getsize(tmp) < 1000:
            raise RuntimeError('分片 %s 异常小，拒绝替换' % p)
        os.replace(tmp, p)
    # 清理旧分片尾号（若新分片数更少）
    new_idx = {'asOf': asof, 'bars': args.bars, 'shards': len(by_shard),
               'stamp': int(time.time()), 'map': {c: v[0] for c, v in data.items()}}
    tmp = os.path.join(odir, 'index.json.tmp')
    with open(tmp, 'w', encoding='utf-8') as fh:
        json.dump(new_idx, fh, ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, os.path.join(odir, 'index.json'))
    print('[rebuild] 已写 %s：%d 分片 · %d 只 · asOf=%s' % (odir, len(by_shard), len(data), asof))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as e:
        print('[rebuild] ::error:: %s' % e, file=sys.stderr)
        sys.exit(1)
