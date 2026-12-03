#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""自动拉取 a-share-regime-radar 的最新公开数据，生成三态看板「规律雷达」数据文件。

数据源（上游每日 15:00 北京时间开始更新，约 18:00 前后落盘）：
  https://github.com/yinzhonghe/a-share-regime-radar
    dashboard/dashboard_data.js  16 赛道 / 175 核心池 / 商品 / 一致预期
    dashboard/scan_data.js       全市场板块周扫描

输出：
  window.AB_REGIME_DATA={...};   默认写到站点根目录 regime_data.js
  去掉 closes / drv_closes 长数组，控制体积；搜索与展示所需字段全保留。

用法：
  python tools/build_regime_data.py                 # 本地更新
  python tools/build_regime_data.py --out /tmp/regime_data.js   # 云端 workflow 用
"""
import argparse
import base64
import datetime
import json
import os
import sys
import urllib.request
import urllib.error

REPO = "yinzhonghe/a-share-regime-radar"
RAW = "https://raw.githubusercontent.com/%s/main/" % REPO
API = "https://api.github.com/repos/%s/contents/" % REPO
SITE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = {"User-Agent": "san-tai-regime-builder/1.0"}


def _get(url, timeout=40):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch(path):
    """优先 raw（无速率限制），失败退 GitHub contents API（base64）。"""
    try:
        return _get(RAW + path).decode("utf-8")
    except Exception as e:
        sys.stderr.write("raw 拉取 %s 失败：%s，改用 API\n" % (path, e))
    buf = json.loads(_get(API + path).decode("utf-8"))
    return base64.b64decode(buf["content"]).decode("utf-8")


def load_js(text):
    i = text.find("{")
    j = text.rfind("}")
    if i < 0 or j <= i:
        raise ValueError("不是预期的 window.XXX={...} 结构")
    return json.loads(text[i:j + 1])


STOCK_KEYS = ["code", "name", "type", "type_name", "note", "price", "pos", "lo52", "hi52",
              "width", "width_med", "drift", "t", "vr", "vol", "level", "driver", "cons",
              "corr", "last", "hist", "macro", "verdict", "explain", "ch"]
SCAN_KEYS = ["code", "name", "kind", "cap", "pct", "amt", "n", "date", "rel60", "rel20", "acc",
             "pos", "amt_ratio", "phase", "why", "lo52", "hi52", "px", "id", "in_radar",
             "radar_key", "radar_name", "score", "new", "watch", "stocks"]
CHAIN_KEYS = ["id", "n", "theme", "theme_label", "tier", "score", "tradable", "who", "a",
              "note", "est", "cr3", "cycle", "gap", "up", "par"]


def build():
    d = load_js(fetch("dashboard/dashboard_data.js"))
    sc = load_js(fetch("dashboard/scan_data.js"))
    try:
        chain = json.loads(fetch("data/chain.json"))
    except Exception as e:
        sys.stderr.write("链条数据拉取失败，跳过：%s\n" % e)
        chain = None

    out = {
        # 固定写北京时间：云端 runner 是 UTC，页面比较新旧不能因时区判反
        "builtAt": datetime.datetime.now(
            datetime.timezone(datetime.timedelta(hours=8))).strftime("%Y-%m-%d %H:%M:%S"),
        "source": "https://github.com/yinzhonghe/a-share-regime-radar (MIT)",
        "dashDate": d.get("date"),
        "dashTs": d.get("ts"),
        "scanWeek": sc.get("week"),
        "scanTs": sc.get("ts"),
        "market": d.get("market", {}),
        "stats": d.get("stats", {}),
        "summary": sc.get("summary", {}),
        "corrSummary": d.get("corr_summary", {}),
        "byType": d.get("by_type", {}),
        "note": sc.get("note", ""),
        "themes": d.get("themes", []),
        "stocks": [{k: x[k] for k in STOCK_KEYS if k in x} for x in d.get("stocks", [])],
        "commodities": d.get("commodities", []),
        "consensus": d.get("consensus", []),
        "changes": d.get("changes", []),
        "news": d.get("news", {}),
        "chainTop": (d.get("chain", {}) or {}).get("top", []),
        # 完整产业链：80 个环节节点 + 公司→环节映射（全局搜索 / 链条搜索用）
        "chainNodes": [{k: x[k] for k in CHAIN_KEYS if k in x}
                       for x in chain.get("nodes", [])]
                       if chain else [],
        "chainByName": chain.get("name2nodes", {}) if chain else {},
        "boards": [{k: x[k] for k in SCAN_KEYS if k in x} for x in sc.get("items", [])],
        "topNew": sc.get("top_new", []),
        "topWatch": sc.get("top_watch", []),
    }
    if not out["themes"] or not out["stocks"]:
        raise RuntimeError("上游数据不完整（赛道/核心池为空），拒绝覆盖现有文件")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(SITE, "regime_data.js"))
    args = ap.parse_args()
    out = build()
    payload = "window.AB_REGIME_DATA=" + json.dumps(
        out, ensure_ascii=False, separators=(",", ":")) + ";\n"
    with open(args.out, "w", encoding="utf-8") as f:
        f.write(payload)
    print("写出", args.out, os.path.getsize(args.out), "bytes")
    print("数据日期", out["dashDate"], "周扫描", out["scanWeek"],
          "赛道", len(out["themes"]), "核心池", len(out["stocks"]), "板块", len(out["boards"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
