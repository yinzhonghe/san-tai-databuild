/*
 * 三态看盘 v2 · 应用逻辑
 * 哈希路由单页；全市场/我的看板/行业/方法论；内联个股透镜（去 iframe）。
 * 实时行情走 AB_DS 多源降级；快照结论（三态/六派）直接取自 data.js。
 */
(function () {
  'use strict';
  var DS = window.AB_DS;
  if (DS && DS.init) DS.init();

  // ---------- 基础工具 ----------
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function fmt(v, d) { if (!isNum(v)) return '—'; return v.toFixed(d == null ? 2 : d); }
  function pct(v) { if (!isNum(v)) return '—'; return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'; }
  function signCls(v) { return v > 0 ? 'up' : (v < 0 ? 'down' : 'mut'); }
  function asOfClean(meta) { var a = (meta && meta.asOf) || '构建日'; var i = a.indexOf(' · '); return i >= 0 ? a.slice(0, i) : a; }
  /* 事件委托用的向上查找：浏览器原生 closest 优先，附带极简兜底 */
  function closest(node, sel) {
    if (!node) return null;
    if (node.closest) { try { return node.closest(sel); } catch (e) {} }
    var p = /^([a-zA-Z]*)(?:\.([\w-]+))?(?:\[([\w-]+)\])?$/.exec(sel);
    if (!p) return null;
    while (node && node !== document) {
      var ok = true;
      if (p[1] && (!node.tagName || String(node.tagName).toLowerCase() !== p[1].toLowerCase())) ok = false;
      if (ok && p[2] && !(node.classList && node.classList.contains(p[2]))) ok = false;
      if (ok && p[3] && !(node.getAttribute && node.getAttribute(p[3]) != null)) ok = false;
      if (ok) return node;
      node = node.parentNode;
    }
    return null;
  }

  var STATE_MAP = {
    '启动': { cls: 'launch', tri: '▲' },
    '盘整': { cls: 'consol', tri: '—' },
    '走完': { cls: 'done', tri: '▼' }
  };
  function statePill(s) {
    var m = STATE_MAP[s] || { cls: 'unk', tri: '·' };
    return '<span class="pill ' + m.cls + '"><span class="tri">' + m.tri + '</span>' + esc(s || '未知') + '</span>';
  }
  var SIX = [
    { k: 'structure', n: '结构' }, { k: 'volume', n: '量价' }, { k: 'fund', n: '资金' },
    { k: 'senti', n: '情绪' }, { k: 'config', n: '配置' }, { k: 'news', n: '舆情' }
  ];
  function votesOf(r) { return (r && r.votes) || {}; }
  function bullCount(r) {
    if (isNum(r.resonance)) return r.resonance;
    var v = votesOf(r), c = 0;
    SIX.forEach(function (s) { if (v[s.k] === 1) c++; });
    return c;
  }
  function sixTags(r) {
    var v = votesOf(r);
    return '<div class="six">' + SIX.map(function (s) {
      var val = v[s.k];
      var cls = val === 1 ? 'bull' : (val === -1 ? 'bear' : 'mid');
      var ic = val === 1 ? '✓' : (val === -1 ? '✗' : '—');
      return '<span class="tag ' + cls + '"><span class="ic">' + ic + '</span>' + s.n + '</span>';
    }).join('') + '</div>';
  }

  /* ---------- 三态时间 · 六派各自的判断时点 ----------
   * 数据口径：e2.stateHistory 是快照中约 250/60/20/5 日前的三态采样锚点(date/state/back)；
   * e2.stateSince / stateDays 为当前三态的起始日与持续天数；窗口日期取自 meta.windows / newsMeta.window。
   * 六派观察窗口不同（见 voteDef 与 e2.votes 原文），按各自可见锚点找出最近一段「启动」的起始日，
   * 即该派认定的启动起点。仅为快照锚点的时间归属整理，非逐日重算、非各派当日实发信号。
   */
  var SIX_WIN = [
    { k: 'structure', name: '结构派', winKey: 'w250', backs: [20, 60, 250], note: '中期结构 / 阶段 / 背离' },
    { k: 'volume', name: '量价派', winKey: 'w20', backs: [5, 20], note: '近5 / 近20 日量价' },
    { k: 'fund', name: '资金派', winKey: 'w5', backs: [5], note: '主力净流入（最近落库日）' },
    { k: 'senti', name: '情绪派', winKey: 'w5', backs: [5], note: '情绪温度 / 近5日强度' },
    { k: 'config', name: '配置派', winKey: 'w60', backs: [20, 60], note: 'RRG 相对强度与动量' },
    { k: 'news', name: '舆情派', winKey: '', backs: [5], note: '资讯 8 天窗口（近1日 / 前7日）' }
  ];
  function metaInfo() { return (DS && DS.meta && DS.meta()) || RAW().meta || {}; }
  function dayStr(s) { var m = /(\d{4}-\d{2}-\d{2})/.exec(String(s == null ? '' : s)); return m ? m[1] : ''; }
  function md(d) { return d ? String(d).slice(5) : '—'; }
  function winPart(w, i) { var s = String((metaInfo().windows || {})[w] || '').split('~'); return dayStr(s[i] || ''); }
  function winStart(w) { return winPart(w, 0); }
  function winEnd(w) { return winPart(w, 1); }
  function stateRangeLabel(r) {
    var e2 = r.e2 || {}, since = dayStr(e2.stateSince);
    var m = metaInfo();
    // 终点用 DATA 再生时点（部分行由页面实时引擎重算，stateSince 会晚于快照收盘日）
    var to = dayStr(m.asOf) || dayStr(m.asOfCore) || winEnd('w5');
    if (!since) return '时间未记录';
    if (to && to < since) to = since;           // 防时间倒挂
    if (!to || to === since) return md(since) + ' 起';
    return md(since) + ' → ' + md(to);
  }
  function sixTimingRows(r) {
    var e2 = r.e2 || {}, m = metaInfo(), ev = e2.votes || {}, v = votesOf(r);
    var hist = (Array.isArray(e2.stateHistory) ? e2.stateHistory : []).slice()
      .sort(function (a, b) { return String(a.date || '').localeCompare(String(b.date || '')); });
    var nw = String((m.newsMeta || {}).window || '');
    var core = dayStr(m.asOfCore) || dayStr(m.asOf) || winEnd('w5');
    var ext = dayStr(m.asOfExt) || core;
    var regen = dayStr(m.asOf) || core;
    return SIX_WIN.map(function (w) {
      var vis = hist.filter(function (x) { return w.backs.indexOf(Number(x.back)) >= 0; });
      var last = -1, i;
      for (i = vis.length - 1; i >= 0; i--) { if (vis[i].state === '启动') { last = i; break; } }
      var since = '';
      if (last >= 0) {
        since = dayStr(vis[last].date);
        for (i = last - 1; i >= 0 && vis[i].state === '启动'; i--) since = dayStr(vis[i].date);
      }
      var latest = vis.length ? vis[vis.length - 1] : null;
      var from = w.k === 'news' ? dayStr(nw.split('~')[0]) : winStart(w.winKey);
      var to = w.k === 'news' ? dayStr(nw.split('~')[1]) : core;
      // 每派都给出明确的「判断日期」：资金/舆情依据最新落库日，其余依据快照收盘日
      var voteAsOf = (w.k === 'fund' || w.k === 'news') ? ext : core;
      return {
        k: w.k, name: w.name, dir: v[w.k], note: w.note,
        voteAsOf: voteAsOf, age: daysFrom(voteAsOf), regen: regen,
        range: (from || '—') + ' ~ ' + (to || '—'),
        since: since,
        latest: latest ? (dayStr(latest.date) + ' ' + (latest.state || '')) : '窗口内无采样',
        txt: (ev[w.k] && ev[w.k].txt) || '快照未记录该派依据'
      };
    });
  }
  function stateCellHtml(r) {
    var open = !!STTIME_OPEN[r.code], e2 = r.e2 || {};
    return '<td class="st-cell"><div>' + stateDated(r, true) + '</div>'
      + '<button class="st-time" data-sttime="' + esc(r.code) + '" title="'
      + esc(dayStr(e2.stateSince) || '—') + ' 起 · 约 ' + esc(e2.stateDays != null ? e2.stateDays + ' 天' : '—')
      + '；点开查看六派各自判断的时间">' + esc(stateRangeLabel(r))
      + ' <span class="ar">' + (open ? '▴' : '▾') + '</span></button></td>';
  }
  function sixTimingHtml(r, noToggle) {
    var rows = sixTimingRows(r), e2 = r.e2 || {};
    var ds = rows.map(function (x) { return x.since; }).filter(Boolean).sort();
    var rng = ds.length > 1 ? (md(ds[0]) + ' ~ ' + md(ds[ds.length - 1])) : (ds.length ? md(ds[0]) + ' 起' : '可见窗口内无启动采样');
    var hist = (Array.isArray(e2.stateHistory) ? e2.stateHistory : []).map(function (x) {
      return esc(dayStr(x.date) || x.date || '—') + ' ' + esc(x.state || '') + (x.back != null ? '（约 ' + esc(x.back) + ' 日前）' : '');
    }).join(' → ') || '无历史锚点';
    var trs = rows.map(function (x) {
      var ic = x.dir === 1 ? '✓' : (x.dir === -1 ? '✗' : '—');
      var cls = x.dir === 1 ? 'bull' : (x.dir === -1 ? 'bear' : 'mid');
      var cell = x.since
        ? '<span class="d">' + esc(x.since) + '</span>'
          + (String(x.latest).indexOf('启动') < 0 ? '<br/><span class="cat">最新采样：' + esc(x.latest) + '</span>' : '')
        : '<span class="mut">—（该派窗口内无启动采样锚点，属当前时点信号）</span>';
      return '<tr><td>' + esc(x.name) + '</td><td><span class="tag ' + cls + '"><span class="ic">' + ic + '</span></span></td>'
        + '<td><span class="d">' + esc(x.voteAsOf || '—') + '</span>'
        + '<br/><span class="cat">距今 ' + (x.age != null ? x.age + ' 天' : '—') + ' · 非当日重算</span></td>'
        + '<td>' + esc(x.range) + '<br/><span class="cat">' + esc(x.note) + '</span></td>'
        + '<td>' + cell + '</td><td>' + esc(x.txt) + '</td></tr>';
    }).join('');
    return '<div class="st-panel">'
      + '<div class="hd"><b>' + esc(r.name) + ' · 六派判断时间明细</b>' + stateDated(r, true)
      + '<span class="cat">当前状态 ' + esc(dayStr(e2.stateSince) || '—') + ' 起 · 约 '
      + esc(e2.stateDays != null ? e2.stateDays + ' 天' : '—') + '</span>'
      + (noToggle ? '' : '<button class="st-time" data-sttime="' + esc(r.code) + '" style="margin-left:auto">收起 ▴</button>')
      + '</div>'
      + '<div class="sum">六派投启动票 <b>' + bullCount(r) + '/6</b>；其中 <b>' + ds.length
      + ' 派</b>在历史采样锚点中可追溯「启动」起点区间 <b>' + esc(rng) + '</b>。'
      + '票数与有起点的派数<b>不必相等</b>：快照只在约 250 / 60 / 20 / 5 日前等少数时点记录三态，'
      + '短窗派（资金 / 情绪 / 舆情）窗口内可能没有「启动」采样锚点，属于<b>当前时点信号而非数据缺失</b>，'
      + '其判断日期见下表。✗ 仅表示未投启动票，<b>不代表看跌</b>。</div>'
      + '<table class="st-table six-timing"><thead><tr><th>派别</th><th>当前票</th><th>判断日期（依据截至）</th>'
      + '<th>判断依据窗口</th><th>该派认定的启动起点</th><th>原文依据</th></tr></thead><tbody>' + trs + '</tbody></table>'
      + '<div class="st-tl"><b>三态历史采样锚点</b>：' + hist + ' → 当前 ' + esc(r.state) + '</div>'
      + '<div class="notice">口径：启动起点由快照三态历史锚点（约 250 / 60 / 20 / 5 日前的状态采样）与各派数据窗口推导，'
      + '<b>不是逐日重算，也不是各派当日实际发出的信号</b>；判断日期为该派依据数据的截至日，窗口日期取自 DATA 再生的区间口径。'
      + '三态为阶段判断，与涨跌无必然关系，<b>不构成投资建议，不预示未来收益</b>。</div>'
      + '<div class="insight" data-insight-code="' + esc(r.code) + '"><div class="insight-sec">'
      + '<h4>三态 / 六派前瞻胜率（1周 / 1月 / 3月）· 与前世今生 / 透镜同一口径</h4>'
      + '<div class="insight-bt"><div class="hint">正在读取前复权日K 并逐日重算历史信号…</div></div>'
      + '</div><div class="insight-risk"></div></div>'
      + '</div>';
  }
  var STTIME_OPEN = {};   // 全市场表里已展开的标的（排序/筛选重绘后保持）

  function typeLabel(r) {
    if (!r) return '—';
    var k = r.kind || '';
    if (/ETF/i.test(k)) return 'ETF';
    if (/LC|GP|股|STOCK/i.test(k)) return '个股';
    return r.cat || r.kind || '—';
  }

  // ---------- 关注池（本地存储） ----------
  var FOLLOW_KEY = 'ab_follows_v2';
  function getFollows() { try { return JSON.parse(localStorage.getItem(FOLLOW_KEY) || '[]'); } catch (e) { return []; } }
  function setFollows(a) { try { localStorage.setItem(FOLLOW_KEY, JSON.stringify(a)); } catch (e) {} }
  function isFollow(code) { return getFollows().indexOf(code) >= 0; }
  function toggleFollow(code) {
    var a = getFollows(); var i = a.indexOf(code);
    if (i >= 0) a.splice(i, 1); else a.push(code);
    setFollows(a); return a;
  }
  function starHtml(code) { return '<span class="row-star' + (isFollow(code) ? ' on' : '') + '" data-code="' + esc(code) + '">' + (isFollow(code) ? '★' : '☆') + '</span>'; }

  /* ================================================================
   * 统一分析组件：判断日期 / 风险预警 / 历史结论表现 / 六派回测胜率
   * 全站所有显示三态、六派结论的页面共用同一套口径与展示逻辑。
   * ================================================================ */
  function daysFrom(d) {
    if (!d) return null;
    var t = Date.parse(String(d).slice(0, 10) + 'T00:00:00');
    if (!isFinite(t)) return null;
    var a = new Date(t), b = new Date();
    // 用日历日差，避免「昨天」被 24 小时四舍五入算成 2 天
    var da = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
    var db = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
    return Math.max(0, Math.round((db - da) / 86400000));
  }
  function stateDateInfo(r) {
    var e2 = (r && r.e2) || {}, m = metaInfo();
    var since = dayStr(e2.stateSince);
    var asOf = dayStr(m.asOf) || dayStr(m.asOfCore) || winEnd('w5');
    return {
      since: since, asOf: asOf, core: dayStr(m.asOfCore) || asOf,
      age: daysFrom(asOf), days: e2.stateDays, state: r && r.state,
      bull: r ? bullCount(r) : 0
    };
  }
  /* 判断日期标签：compact 用于表格/列表，full 用于详情页。
   * 明确「依据截至 + 距今 + 状态起点」，让用户自行判断是否仍采纳该结论。 */
  function stateDateTag(r, compact) {
    if (!r) return '';
    var i = stateDateInfo(r), stale = i.age != null && i.age >= 3;
    var txt = compact
      ? ('判断日 ' + (i.asOf ? md(i.asOf) : '—') + (i.age != null ? ' · 距今 ' + i.age + '天' : '')
        + (i.since ? ' · 起 ' + md(i.since) : ''))
      : ('判断依据截至 ' + (i.asOf || '—') + (i.age != null ? '（距今 ' + i.age + ' 天）' : '')
        + (i.since ? ' · 当前状态自 ' + i.since + ' 起' + (i.days != null ? '（约 ' + i.days + ' 天）' : '') : ''));
    return '<span class="st-asof' + (stale ? ' stale' : '') + '" title="三态/六派为快照与再生口径，非当日实时重算；请结合判断日期自行决定是否仍采纳。不构成投资建议。">'
      + esc(txt) + '</span>';
  }
  function stateDated(r, compact) { return statePill(r && r.state) + stateDateTag(r, compact); }

  /* ---------- 风险预警（解释「6/6 看启动却跌停」并给出可提前提示的信号） ----------
   * 理论参考（GitHub）：AkatQuas/stock-radar 的 ATR 波动率过高 / RSI 极端 / 均线走弱 /
   * 放量下跌 / 回撤过大 / 跳空低开 / MACD 空头 / CCI 顶部陷阱；
   * Stock-Crash-Early-Warning-System 的 RSI14+波动率+量能突增+单日跌≥5%；
   * 动量崩溃（momentum crash）与滚动波动率 EWS。 */
  var RISK_THEORY = '风险信号口径参考 GitHub：AkatQuas/stock-radar（ATR/RSI/放量下跌/回撤/跳空/MACD 空头/CCI 顶部陷阱）、Stock-Crash-Early-Warning-System（RSI14 + 波动率 + 量能突增 + 单日跌≥5%），以及动量崩溃与滚动波动率预警（EWS）。均为客观历史条件，<b>不预测未来</b>。';
  function techStats(bars) {
    if (!bars || bars.length < 25) return null;
    var c = bars.map(function (b) { return b.c; }), v = bars.map(function (b) { return b.v || 0; });
    var n = c.length;
    function avg(a, k) { var s = 0; for (var i = n - k; i < n; i++) s += a[i]; return s / k; }
    var ma5 = avg(c, 5), ma20 = avg(c, 20), ma60 = n >= 60 ? avg(c, 60) : null;
    var v20 = avg(v, 20) || 1;
    var gains = 0, losses = 0, i;
    for (i = n - 14; i < n; i++) { var d = c[i] - c[i - 1]; if (d > 0) gains += d; else losses -= d; }
    var rsi = losses ? 100 - 100 / (1 + gains / losses) : 100;
    var rets = [];
    for (i = n - 20; i < n; i++) rets.push(c[i] / c[i - 1] - 1);
    var mr = rets.reduce(function (a, b) { return a + b; }, 0) / rets.length;
    var vol = Math.sqrt(rets.reduce(function (a, b) { return a + (b - mr) * (b - mr); }, 0) / rets.length) * 100;
    var hi = Math.max.apply(null, c.slice(-60));
    return {
      ma5: ma5, ma20: ma20, ma60: ma60, rsi: rsi, vol: vol,
      last: bars[n - 1], prev: bars[n - 2], volRatio: (v[n - 1] || 0) / v20,
      drawdown: (c[n - 1] / hi - 1) * 100
    };
  }
  function riskAlerts(r, q, bars) {
    var out = [], p = r.pct || {}, chg = q && q.chg, i = stateDateInfo(r), t = techStats(bars);
    // ① 快照结论与当日走势背离（闽发铝业 6/6 却跌停的根因解释）
    if (isNum(chg) && chg <= -5 && i.bull >= 4) {
      out.push({ lv: 'high', t: '快照结论与当日走势背离',
        d: '六派 ' + i.bull + '/6 看启动、三态为「' + esc(r.state) + '」，但今日 <b>' + pct(chg) + '</b>。'
          + '快照判断依据截至 ' + (i.core || i.asOf) + '，<b>不含当日</b>，六派不是对今天行情的预测；当日大跌属结论生成之后的新信息，需重新评估。' });
    } else if (isNum(chg) && chg <= -3 && r.state === '启动') {
      out.push({ lv: 'mid', t: '启动态与当日走势背离',
        d: '今日 ' + pct(chg) + '，与快照「启动」阶段判断不一致；快照不含当日，可核对状态是否即将切换。' });
    }
    // ② 判断依据陈旧
    if (i.age != null && i.age >= 3) {
      out.push({ lv: i.age >= 5 ? 'high' : 'mid', t: '判断依据距今 ' + i.age + ' 天',
        d: '三态 / 六派结论基于 ' + (i.asOf || '—') + ' 的快照与再生口径，未逐日重算；间隔越久，结论失效可能性越高，请自行判断是否仍采纳。' });
    }
    // ③ 涨幅透支 / 拥挤（动量崩溃前置条件）
    if (isNum(p.w20) && p.w20 >= 50) out.push({ lv: 'mid', t: '近20日 ' + pct(p.w20) + ' · 短期涨幅透支',
      d: '短期涨幅过大时，动量崩溃（momentum crash）与获利回吐风险上升；可核对量能是否衰竭。' });
    if (isNum(p.w60) && p.w60 >= 100) out.push({ lv: 'mid', t: '近60日 ' + pct(p.w60) + ' · 拥挤度偏高',
      d: '中期累积涨幅较大，交易拥挤时负面信息的冲击常被放大（客观历史规律，非预测）。' });
    // ④ 日K 技术预警（有真实日K才给）
    if (t) {
      if (t.rsi >= 70) out.push({ lv: 'mid', t: 'RSI14 = ' + fmt(t.rsi, 1) + ' · 超买区', d: '参考 RSI 极端与顶部陷阱信号；超买后回落属常见历史形态。' });
      if (t.last.c < t.ma20) out.push({ lv: 'mid', t: '收盘跌破 MA20', d: '最新收盘 ' + fmt(t.last.c, 2) + ' 低于 20 日均线 ' + fmt(t.ma20, 2) + '，中期均线支撑转弱。' });
      if (t.volRatio >= 2 && t.last.c < t.prev.c) out.push({ lv: 'high', t: '放量下跌 · 量比 ' + fmt(t.volRatio, 1) + '×', d: '成交量显著高于 20 日均量且收阴，参考 Volume Selloff 风险信号。' });
      if (t.drawdown <= -20) out.push({ lv: 'mid', t: '距 60 日高点回撤 ' + fmt(t.drawdown, 1) + '%', d: '回撤过大是常见风险标记（客观历史事实）。' });
      if (t.vol >= 5) out.push({ lv: 'mid', t: '20 日波动率 ' + fmt(t.vol, 1) + '% · 波动放大', d: '滚动波动率抬升是 EWS 常用的风险前置条件。' });
    }
    if (!out.length) out.push({ lv: 'ok', t: '未触发预设风险条件', d: '这不代表无风险；快照结论仍不含当日，且所有模型都无法覆盖突发消息、停牌、政策等事件。' });
    return out;
  }
  function riskHtml(r, q, bars) {
    var list = riskAlerts(r, q, bars);
    return '<div class="risk-box"><div class="risk-hd">⚠ 风险提示 · 结论时效'
      + '<span class="cat">客观历史数据 · 非预测 · 不构成投资建议</span></div>'
      + list.map(function (a) {
        return '<div class="risk-item ' + a.lv + '"><b>' + esc(a.t) + '</b><span>' + a.d + '</span></div>';
      }).join('')
      + '<div class="risk-theory">' + RISK_THEORY + '</div></div>';
  }

  /* ---------- 历史三态结论 + 结论后涨跌幅 ----------
   * series 固定 5 个锚点：约250/60/20/5日前 + 今日；x[2]＝该锚点到今日涨跌幅。
   * stateHistory 的 back 与之一一对应（back=0 对应「今日」，尚无后续区间）。 */
  /* ============================================================
   * 前瞻统计引擎（2026-11-13 用户确认口径）
   * GitHub 依据：injoyai/strategy-tail「买入信号未来N天收益分析」（信号数/平均收益/
   *   胜率/最大收益/最大亏损汇总表）、PEAD-Validation（+5/+21/+63 交易日）、
   *   QuantMind 事件研究（T+0~T+20 累计收益与胜率曲线）、
   *   kronos-india signal tracker（n / Wins / Win rate / Expectancy）。
   * 口径：
   *  - 周期 +5 / +21 / +63 交易日 ≈ 1周 / 1月 / 3月；基准为信号日收盘，
   *    统计区间从 T+1 开始（执行滞后一根K线，避免前视偏差）。
   *  - 方向胜率：看多上涨记赢 / 看空下跌记赢 / 盘整按振幅收敛记赢
   *    （1周 |涨跌|<5%、1月 <12%、3月 <25%，仅衡量是否维持震荡）。
   *  - 每周期给 样本数·方向胜率·平均方向收益·中位收益·到最高点最大涨幅(MFE)·
   *    到最低点最大跌幅(MAE)·终点涨跌。
   *  - 信号定义：三态按「状态切换日」；六派按「各派由中性转多/转空的独立触发日」，
   *    因此各派样本数不同。
   *  - 样本来自前复权日K 逐日重算，不是快照 4 个锚点（那 4 个只作个案幅度）。
   * ============================================================ */
  var HORIZONS = [
    { key: 'w1', n: 5, t: '约1周' },
    { key: 'm1', n: 21, t: '约1月' },
    { key: 'm3', n: 63, t: '约3月' }
  ];
  var KLINE_CACHE = {};   // code -> {p, bars, source}；全站共享，避免重复请求
  var KLINE_CAP_MS = 9000;   // 整体超时上限：4 源 × 9s 会拖到 36s，这里封顶，避免「永久卡在加载」
  function klineFor(code) {
    var c = KLINE_CACHE[code];
    if (c && c.p) return c.p;
    var src = DS.getKline(code, 3000);
    var p = new Promise(function (resolve) {
      var done = false;
      var t = setTimeout(function () { if (done) return; done = true; resolve(null); }, KLINE_CAP_MS);
      src.then(function (k) { if (done) return; done = true; clearTimeout(t); resolve(k); })
        .catch(function () { if (done) return; done = true; clearTimeout(t); resolve(null); });
    });
    KLINE_CACHE[code] = { p: p, bars: null, source: null };
    p.then(function (k) {
      KLINE_CACHE[code] = { p: p, bars: (k && k.bars) || null, source: k && k.source };
    });
    return p;
  }
  function cachedBars(code) { var c = KLINE_CACHE[code]; return c && c.bars && c.bars.length > 80 ? c.bars : null; }
  function medianOf(a) { if (!a.length) return null; var b = a.slice().sort(function (x, y) { return x - y; }); return b[Math.floor(b.length / 2)]; }
  function dateIndex(dates, d) {
    if (!d || !dates || !dates.length) return -1;
    var s = String(d).slice(0, 10), i;
    var first = String(dates[0]).slice(0, 10), last = String(dates[dates.length - 1]).slice(0, 10);
    if (s < first || s > last) return -1;   // 早于日K 起点：交给 back 天数兜底
    for (i = 0; i < dates.length; i++) { if (String(dates[i]).slice(0, 10) === s) return i; }
    for (i = 0; i < dates.length; i++) { if (String(dates[i]).slice(0, 10) >= s) return i; }
    return -1;
  }
  /* 历史锚点定位：优先按真实日期；日K 覆盖不到时按「约 N 交易日前」估算 */
  function caseIndex(ds, x) {
    var i = dateIndex(ds.dates, dayStr(x.date) || x.date);
    if (i >= 0) return i;
    var b = Number(x.back);
    return isFinite(b) && b > 0 ? Math.max(0, ds.n - 1 - Math.round(b)) : -1;
  }
  /* 逐日重算：三态状态序列 + 六派每日方向票。三态为可解释的阶段代理规则，
   * 与快照「阶段判断」同向但非快照原文模型，页面会明确标注。 */
  function dailySignals(bars) {
    var sig = sixSignals(bars), n = bars.length, i;
    var close = bars.map(function (b) { return b.c; });
    var high = bars.map(function (b) { return isNum(b.h) && b.h > 0 ? b.h : b.c; });
    var low = bars.map(function (b) { return isNum(b.l) && b.l > 0 ? b.l : b.c; });
    var dates = bars.map(function (b) { return b.d; });
    var states = new Array(n);
    for (i = 0; i < n; i++) {
      if (i < 62) { states[i] = '盘整'; continue; }
      var bull = 0, bear = 0;
      SIX.forEach(function (s) { var v = sig[s.k][i] || 0; if (v > 0) bull++; else if (v < 0) bear++; });
      var ma20 = maAt(close, i, 20);
      if (bull >= 4 && (!ma20 || close[i] >= ma20)) states[i] = '启动';
      else if (bear >= 4 && ma20 && close[i] < ma20) states[i] = '走完';
      else states[i] = '盘整';
    }
    return { sig: sig, states: states, close: close, high: high, low: low, dates: dates, n: n };
  }
  /* 由真实日K 逐日重算的三态「连续段」：用于历史三态演化带 + K 线背景着色。
   * 直接回应「6/5–7/22 明明是上涨启动，为什么页面只给走完」——这里按真实日K 重算，
   * 那段若被规则判为启动会显示为蓝带，与快照当前态相互独立。 */
  function stateRuns(bars) {
    if (!bars || bars.length < 63) return null;
    var ds = dailySignals(bars), st = ds.states, d = ds.dates, n = ds.n, runs = [], i = 0;
    while (i < n) {
      var s = st[i], j = i;
      while (j + 1 < n && st[j + 1] === s) j++;
      runs.push({ state: s, i0: i, i1: j, d0: d[i], d1: d[j], days: j - i + 1 });
      i = j + 1;
    }
    return { runs: runs, ds: ds };
  }
  /* 事件：三态切换日（每个状态段只记一次）+ 六派各派独立触发日 */
  function buildEvents(ds) {
    var st = [], six = {}, i;
    SIX.forEach(function (s) { six[s.k] = []; });
    for (i = 62; i < ds.n; i++) {
      if (ds.states[i] !== ds.states[i - 1]) {
        var s = ds.states[i];
        st.push({ i: i, date: ds.dates[i], state: s, dir: s === '启动' ? 1 : (s === '走完' ? -1 : 0) });
      }
      SIX.forEach(function (p) {
        var v = ds.sig[p.k][i] || 0, pv = ds.sig[p.k][i - 1] || 0;
        /* 独立触发日：方向发生变化的当天才算新信号（含 0→多空、多→空翻转）。
         * 只认「0→非0」会让 OBV / 量能这类几乎不回中性的因子样本为 0。 */
        if (v !== 0 && v !== pv) six[p.k].push({ i: i, date: ds.dates[i], dir: v });
      });
    }
    return { states: st, six: six };
  }
  function forwardStats(ds, events) {
    return HORIZONS.map(function (h) {
      var cnt = 0, win = 0, sum = 0, rets = [], mf = [], ma = [], ends = [];
      events.forEach(function (ev) {
        var i = ev.i, j = Math.min(ds.n - 1, i + h.n);
        if (j <= i || !(ds.close[i] > 0)) return;
        var base = ds.close[i], hi = -Infinity, lo = Infinity, t;
        for (t = i + 1; t <= j; t++) { if (ds.high[t] > hi) hi = ds.high[t]; if (ds.low[t] < lo) lo = ds.low[t]; }
        var end = (ds.close[j] / base - 1) * 100;
        var up = (hi / base - 1) * 100, dn = (lo / base - 1) * 100;
        var d = ev.dir, ok;
        /* 中性（盘整）信号以「区间振幅收敛」为胜，阈值随周期放大，
         * 否则 1 月 / 3 月用固定 3% 会得到接近 0 的无意义胜率。 */
        if (d > 0) ok = end > 0;
        else if (d < 0) ok = end < 0;
        else ok = Math.abs(end) < (h.n <= 5 ? 5 : (h.n <= 21 ? 12 : 25));
        if (ok) win++;
        var signed = d === 0 ? end : d * end;
        cnt++; sum += signed; rets.push(signed); mf.push(up); ma.push(dn); ends.push(end);
      });
      var avgOf = function (a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; };
      return {
        key: h.key, t: h.t, n: h.n, count: cnt,
        winRate: cnt ? win / cnt * 100 : null,
        avg: cnt ? sum / cnt : null, median: medianOf(rets),
        mfeAvg: avgOf(mf), maeAvg: avgOf(ma), endAvg: avgOf(ends),
        mfeMax: mf.length ? Math.max.apply(null, mf) : null,
        maeMin: ma.length ? Math.min.apply(null, ma) : null
      };
    });
  }
  function statGroups(ds) {
    var ev = buildEvents(ds), gs = [];
    ['启动', '盘整', '走完'].forEach(function (s) {
      gs.push({ name: s, detail: '状态切换日（首次进入该状态）',
        stats: forwardStats(ds, ev.states.filter(function (x) { return x.state === s; })) });
    });
    SIX.forEach(function (s) {
      gs.push({ name: s.n + '派', detail: SIX_FACTOR[s.k], k: s.k,
        stats: forwardStats(ds, ev.six[s.k]) });
    });
    return { groups: gs, events: ev, stateGroups: gs.slice(0, 3), sixGroups: gs.slice(3) };
  }
  function wrCell(st) {
    if (!st || !st.count) return '<td class="mut">—</td>';
    if (st.winRate == null) return '<td class="mut">样本不足</td>';
    var cls = st.winRate >= 55 ? 'fw-hi' : (st.winRate < 45 ? 'fw-lo' : '');
    return '<td><b class="' + cls + '">' + fmt(st.winRate, 1) + '%</b></td>';
  }
  function forwardTable(groups, title, note) {
    var rows = groups.map(function (g) {
      var m1 = g.stats[1];
      return '<tr><td class="nm"><b>' + esc(g.name) + '</b><span class="cat">' + esc(g.detail) + '</span></td>'
        + '<td>' + (m1.count || '—') + '</td>'
        + g.stats.map(wrCell).join('')
        + '<td class="' + (m1.avg != null ? signCls(m1.avg) : 'mut') + '">' + (m1.avg != null ? pct(m1.avg) : '—') + '</td>'
        + '<td class="up">' + (m1.mfeAvg != null ? pct(m1.mfeAvg) : '—') + '</td>'
        + '<td class="down">' + (m1.maeAvg != null ? pct(m1.maeAvg) : '—') + '</td>'
        + '</tr>';
    }).join('');
    return '<div class="fw"><div class="fw-t">' + esc(title) + '</div>'
      + '<table class="st-table fw-table"><thead><tr><th>信号</th><th>1月样本</th>'
      + '<th>1周胜率</th><th>1月胜率</th><th>3月胜率</th>'
      + '<th>1月平均方向收益</th><th>1月内到最高点</th><th>1月内到最低点</th></tr></thead>'
      + '<tbody>' + rows + '</tbody></table>' + (note ? '<div class="risk-theory">' + note + '</div>' : '') + '</div>';
  }
  function anchorOf(r, back) {
    var label = Number(back) === 0 ? '今日' : '约' + back + '日前';
    var s = (Array.isArray(r.series) ? r.series : []).filter(function (x) { return x[0] === label; })[0];
    return s ? { label: s[0], val: Number(s[1]), chg: Number(s[2]) } : null;
  }
  function historyOutcomes(r) {
    var hist = (r.e2 && Array.isArray(r.e2.stateHistory)) ? r.e2.stateHistory : [];
    var order = [250, 60, 20, 5, 0];
    return hist.map(function (x) {
      var b = Number(x.back), a = anchorOf(r, b);
      var near = order.filter(function (o) { return o < b; }).sort(function (p, q2) { return q2 - p; })[0];
      var an = near != null ? anchorOf(r, near) : null;
      var seg = (a && an && isNum(a.val) && a.val) ? (an.val / a.val - 1) * 100 : null;
      return {
        date: dayStr(x.date) || x.date, state: x.state, back: b,
        label: a ? a.label : '—', toNow: a && isNum(a.chg) ? a.chg : null,
        toNext: isNum(seg) ? seg : null, nextLabel: an ? an.label : null
      };
    });
  }
  /* ---------- 快照历史结论 · 个案幅度 ----------
   * 用户口径：某日给出「启动」，就给「从启动到最高点涨了多少 / 盘整区间 /
   * 走完后下跌了多少」。状态区间 = 该结论日 → 下一个结论日；有日K 时用真实
   * 前复权高低点算 MFE / MAE，无日K 时退回快照归一化锚点并明确标注。
   * 注意：这 4 个锚点是「个案」，样本=1，不参与上方前瞻胜率统计。 */
  function anchorCaseRows(r, bars) {
    var hist = ((r.e2 && Array.isArray(r.e2.stateHistory)) ? r.e2.stateHistory : [])
      .slice().sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
    var ds = bars && bars.length > 80 ? dailySignals(bars) : null;
    var snap = historyOutcomes(r);
    return hist.map(function (x, idx) {
      var next = hist[idx + 1];
      var out = {
        date: dayStr(x.date) || x.date, state: x.state,
        up: null, dn: null, end: null, span: null, basis: '快照归一化锚点', days: null
      };
      if (ds) {
        var i = caseIndex(ds, x);
        var j = next ? caseIndex(ds, next) : ds.n - 1;
        if (i >= 0 && j > i && ds.close[i] > 0) {
          var base = ds.close[i], hi = -Infinity, lo = Infinity, t, hiAt = i, loAt = i;
          for (t = i + 1; t <= Math.min(j, ds.n - 1); t++) {
            if (ds.high[t] > hi) { hi = ds.high[t]; hiAt = t; }
            if (ds.low[t] < lo) { lo = ds.low[t]; loAt = t; }
          }
          out.up = (hi / base - 1) * 100;
          out.dn = (lo / base - 1) * 100;
          out.end = (ds.close[Math.min(j, ds.n - 1)] / base - 1) * 100;
          out.span = ds.dates[i] + ' ~ ' + ds.dates[Math.min(j, ds.n - 1)];
          out.days = Math.max(hiAt - i, loAt - i);
          out.basis = '前复权日K';
        }
      }
      if (out.end == null) {
        var o = snap.filter(function (z) { return String(z.date).slice(0, 10) === String(out.date).slice(0, 10); })[0];
        if (o) out.end = o.toNext != null ? o.toNext : o.toNow;
      }
      return out;
    });
  }
  function outcomeHtml(r, compact) {
    var rows = anchorCaseRows(r, cachedBars(r.code));
    if (!rows.length) return '<div class="hint">快照未记录历史状态节点，暂无个案幅度可核对。</div>';
    var rowsHtml = rows.map(function (x) {
      var cell = function (v) { return isNum(v) ? '<span class="' + signCls(v) + '">' + pct(v) + '</span>' : '<span class="mut">—</span>'; };
      return '<tr><td>' + esc(x.date || '—') + '</td><td>' + statePill(x.state) + '</td>'
        + '<td>' + (x.span ? esc(x.span) + '<span class="cat">' + esc(x.basis) + '</span>' : '<span class="cat">' + esc(x.basis) + ' · 无日K区间</span>')
        + '</td><td>' + cell(x.up) + '</td><td>' + cell(x.dn) + '</td><td>' + cell(x.end) + '</td>'
        + '<td>' + (x.days != null && x.days > 0 ? esc(x.days) + ' 交易日' : '—') + '</td></tr>';
    }).join('');
    return '<div class="outcome' + (compact ? ' compact' : '') + '">'
      + '<div class="out-sum">每个历史结论给出<b>该状态区间内（结论日 → 下一个结论日）的'
      + '到最高点最大涨幅 / 到最低点最大跌幅 / 区间终点涨跌</b>：'
      + '<b>启动看上行、盘整看振幅、走完看下行</b>'
      + '<span class="cat">仅 ' + rows.length + ' 个个案、样本=1，不参与胜率统计</span></div>'
      + '<table class="st-table"><thead><tr><th>结论日期</th><th>当时三态</th><th>状态区间 · 依据</th>'
      + '<th>区间内到最高点</th><th>区间内到最低点</th><th>区间终点</th><th>极值到达</th></tr></thead>'
      + '<tbody>' + rowsHtml + '</tbody></table>'
      + '<div class="risk-theory">幅度由<b>前复权日K 的真实最高/最低价</b>相对结论日收盘计算；'
      + '日K 不可用时退回快照归一化锚点反推（今日=100）并标注依据。以上为<b>客观历史涨跌幅</b>，'
      + '三态是阶段判断、不是涨跌建议，<b>不构成投资建议，不预示未来收益</b>。</div></div>';
  }
  /* ---------- 六派历史方向命中率（浏览器端日K 现场回测） ----------
   * 参考 GitHub：kronos-india signal tracker（Total signals / Wins / Win rate / Expectancy）、
   * multi-strategy-backtester（执行滞后一根 K 线，避免前视偏差）、walk-forward 样本外口径。
   * 口径：T 日算出的方向信号，只用 T+1 收盘收益判定命中；仅统计非中性信号。
   * 注意：历史资讯密度序列不可得，舆情派用「量能异动方向」作可解释的代理因子。 */
  function maAt(c, i, k) {
    if (i < k - 1) return null;
    var s = 0, j;
    for (j = i - k + 1; j <= i; j++) s += c[j];
    return s / k;
  }
  function sixSignals(bars) {
    var c = bars.map(function (b) { return b.c; }), v = bars.map(function (b) { return b.v || 0; });
    var n = c.length, obv = [0], i, j;
    for (i = 1; i < n; i++) obv.push(obv[i - 1] + (c[i] > c[i - 1] ? v[i] : (c[i] < c[i - 1] ? -v[i] : 0)));
    var out = { structure: [], volume: [], fund: [], senti: [], config: [], news: [] };
    for (i = 0; i < 61; i++) { Object.keys(out).forEach(function (k) { out[k].push(0); }); }
    for (i = 61; i < n; i++) {
      var ma20 = maAt(c, i, 20), ma60 = maAt(c, i, 60), ma60p = maAt(c, i - 10, 60), ma20p = maAt(c, i - 5, 20);
      var r5 = (c[i] / c[i - 5] - 1) * 100;
      var v20 = 0;
      for (j = i - 20; j < i; j++) v20 += v[j];
      v20 = (v20 / 20) || 1;
      var g = 0, l = 0;
      for (j = i - 13; j <= i; j++) { var d = c[j] - c[j - 1]; if (d > 0) g += d; else l -= d; }
      var rsi = l ? 100 - 100 / (1 + g / l) : 100;
      out.structure.push(c[i] > ma60 && ma60 >= ma60p ? 1 : (c[i] < ma60 && ma60 < ma60p ? -1 : 0));
      out.volume.push(r5 > 1 && v[i] > v20 ? 1 : (r5 < -1 && v[i] > v20 ? -1 : 0));
      out.fund.push(obv[i] > obv[i - 10] ? 1 : (obv[i] < obv[i - 10] ? -1 : 0));
      out.senti.push(rsi > 55 ? 1 : (rsi < 45 ? -1 : 0));
      out.config.push(ma20 > ma20p && c[i] > ma20 ? 1 : (ma20 < ma20p && c[i] < ma20 ? -1 : 0));
      /* 舆情派历史资讯序列不可得，用「量能异动 + 当日方向」作代理：
       * 放量 >1.25× 或 缩量 <0.72× 前20日均量均记异动（原 2× 过严，正常行情几乎无样本）。 */
      out.news.push((v[i] > 1.25 * v20 || v[i] < 0.72 * v20) ? (c[i] >= c[i - 1] ? 1 : -1) : 0);
    }
    return out;
  }
  var SIX_FACTOR = {
    structure: '收盘 vs MA60 且 MA60 方向', volume: '近5日动量 + 放量',
    fund: 'OBV 10 日净变化', senti: 'RSI14（>55 / <45）',
    config: 'MA20 斜率 + 价格位置', news: '成交量异动方向（代理）'
  };
  function sixBacktest(r, bars) {
    if (!bars || bars.length < 80) return { ok: false, bars: bars ? bars.length : 0 };
    var ds = dailySignals(bars);
    return { ok: true, source: 'kline', bars: bars.length, ds: ds, stats: statGroups(ds) };
  }
  function backtestHtml(r, bt) {
    if (!bt || !bt.ok) {
      return '<div class="ind-empty">前复权日K 暂不可用（已尝试 离线静态 / 东财 push2his / 东财 push2 / 腾讯 / 新浪）：'
        + '<b>暂无足够样本计算前瞻胜率</b>，缺口如实标注，不以零代替。下方快照历史结论的个案幅度仍可查看。</div>';
    }
    var ev = bt.stats.events, nState = ev.states.length, nSix = 0;
    Object.keys(ev.six).forEach(function (k) { nSix += ev.six[k].length; });
    return '<div class="bt-sum">口径：基于近 <b>' + bt.bars + '</b> 根前复权日K <b>逐日重算</b>三态与六派信号，'
      + '共 <b>' + nState + '</b> 个三态切换日 / <b>' + nSix + '</b> 个六派独立触发日；'
      + '信号日收盘为基准，统计 T+5 / T+21 / T+63 交易日（约1周 / 1月 / 3月），'
      + '看多上涨记赢、看空下跌记赢；<b>盘整（中性）按振幅收敛记赢</b>'
      + '（1周 |涨跌|&lt;5%、1月 &lt;12%、3月 &lt;25%，阈值随周期放大，仅衡量是否维持震荡）。</div>'
      + forwardTable(bt.stats.stateGroups, '三态信号 · 出现后前瞻表现',
          '三态按「状态切换日」计一次信号，每个状态段不重复计数。「到最高点 / 到最低点」为该周期内相对信号日收盘的最大有利 / 不利偏移均值。')
      + forwardTable(bt.stats.sixGroups, '六派信号 · 各派独立触发日',
          '各派按「该派代理因子由中性转多 / 转空」的触发日分别计数，<b>各派样本数不同</b>；舆情派因缺历史资讯序列，以量能异动方向作代理。')
      + '<div class="risk-theory">说明：以上为<b>浏览器端用前复权日K 现场逐日重算的代理回测</b>，'
      + '不是快照里六派原文模型的历史信号序列，也不含交易成本与滑点；重叠窗口未做去相关处理。'
      + '三态 / 六派是阶段判断，<b>历史胜率不预示未来、不构成投资建议</b>。'
      + '若需逐派真实历史信号胜率，需 DATA 再生脚本输出每派历史状态序列。</div>';
  }
  /* ---------- 全站统一展示块 ----------
   * 判断日期 + 风险预警 + 快照历史结论个案幅度 + 三态/六派前瞻胜率。
   * 透镜 / 前世今生 / 体检 / 全市场展开面板 / 行业成分股全部复用同一口径。 */
  function insightBlock(r, q, skipOutcome) {
    var code = esc(r.code);
    return '<div class="insight" data-insight-code="' + code + '">'
      + '<div class="insight-hd">结论时效 · 风险提示 · 历史表现 <span class="cat">全站统一口径</span></div>'
      + stateDateTag(r, false)
      + '<div class="insight-risk">' + riskHtml(r, q || {}, null) + '</div>'
      + (skipOutcome ? '' : '<div class="insight-sec"><h4>快照历史结论 · 个案幅度</h4>'
          + '<div class="insight-case" data-case-code="' + code + '">' + outcomeHtml(r, true) + '</div></div>')
      + '<div class="insight-sec"><h4>三态 / 六派信号 · 前瞻胜率（1周 / 1月 / 3月）</h4>'
      + '<div class="insight-bt"><div class="hint">正在读取前复权日K 并逐日重算历史信号…</div></div></div>'
      + '</div>';
  }
  function fillAll(sel, html) {
    if (!document.querySelectorAll) return;
    Array.prototype.forEach.call(document.querySelectorAll(sel), function (el) { el.innerHTML = html; });
  }
  /* 异步水合：日K 到位后统一补 胜率表 / 技术预警 / 个案幅度 / 六派每行胜率。
   * klineFor 带全站缓存，多个页面、多次渲染不会重复请求。 */
  function hydrateInsights() {
    var codes = {}, sel = function (s) { return document.querySelectorAll ? document.querySelectorAll(s) : []; };
    Array.prototype.forEach.call(sel('.insight[data-insight-code]'), function (el) {
      var c = el.getAttribute('data-insight-code'); if (c) codes[c] = 1;
    });
    Array.prototype.forEach.call(sel('[data-evi-wr]'), function (el) {
      var v = String(el.getAttribute('data-evi-wr') || '').split('|')[0]; if (v) codes[v] = 1;
    });
    Array.prototype.forEach.call(sel('.arch-wrap[data-archive-code]'), function (el) {
      var v = el.getAttribute('data-archive-code'); if (v) codes[v] = 1;
    });
    Object.keys(codes).forEach(function (code) {
      var r = DS.snapshot(code);
      klineFor(code).then(function (k) {
        var bars = k && k.bars, bt = sixBacktest(r, bars);
        var root = '.insight[data-insight-code="' + code + '"]';
        fillAll(root + ' .insight-bt', backtestHtml(r, bt));
        fillAll(root + ' .insight-risk', riskHtml(r, QUOTES[code] || {}, bars));
        if (r) {
          fillAll('.insight-case[data-case-code="' + code + '"]', outcomeHtml(r, true));
          fillAll('.arch-wrap[data-archive-code="' + code + '"]', historyArchive(r, bars));
          fillAll('.evo-wrap[data-evo-code="' + code + '"]', historyStateEvolution(r, bars));
        }
        var g = {};
        if (bt.ok) bt.stats.sixGroups.forEach(function (x) { g[x.k] = x.stats[1]; });
        Array.prototype.forEach.call(sel('[data-evi-wr]'), function (el) {
          var v = String(el.getAttribute('data-evi-wr') || '').split('|');
          if (v[0] !== code) return;
          var st = g[v[1]];
          el.innerHTML = (st && st.count)
            ? '<b class="' + (st.winRate >= 55 ? 'fw-hi' : (st.winRate < 45 ? 'fw-lo' : '')) + '">'
              + fmt(st.winRate, 0) + '%</b> 历史1月胜率 · n=' + st.count
            : '<span class="mut">历史胜率：样本不足</span>';
        });
      }).catch(function () {
        var root = '.insight[data-insight-code="' + code + '"]';
        fillAll(root + ' .insight-bt', backtestHtml(r, { ok: false }));
        Array.prototype.forEach.call(sel('[data-evi-wr]'), function (el) {
          if (String(el.getAttribute('data-evi-wr') || '').split('|')[0] === code) {
            el.innerHTML = '<span class="mut">历史胜率：日K 不可用</span>';
          }
        });
      });
    });
    try { window.dispatchEvent(new Event('ab:hydrated')); } catch (e) {}
  }
  /* ---------- 原生 Canvas K 线（零依赖，不依赖 ECharts CDN） ----------
   * 参考 GitHub：klinecharts/KLineChart（Canvas 零依赖 K 线）、Vibe-Research /
   * hanai-investment-dsh（概览页直接给 5/10/20/60 均线 + 成交量 + 前复权日K）。
   * 有日K画蜡烛 + MA5/MA20 + 成交量；无日K画快照归一化净值折线，永不空白。 */
  var UP_C = '#e0433a', DOWN_C = '#16a06a';   // A 股约定：红涨绿跌
  function drawCanvasChart(el, cfg) {
    if (!el) return;
    var bars = cfg.bars || [], series = cfg.series || [];
    /* 全历史日K 可能上千根，主图只画最近 N 根（统计仍用全量） */
    var showLast = cfg.showLast || 120;
    if (bars.length > showLast) bars = bars.slice(-showLast);
    var mode = bars.length > 1 ? 'kline' : (series.length > 1 ? 'line' : 'empty');
    try {
      el.innerHTML = '';
      if (mode === 'empty') { el.innerHTML = '<div class="ind-empty">暂无可用行情数据；下方锚点卡仍可查看。</div>'; return; }
      if (cfg.notice) {
        var nd = document.createElement('div'); nd.className = 'kline-note';
        nd.innerHTML = cfg.notice; el.appendChild(nd);
      }
      var cv = document.createElement('canvas'); cv.className = 'kline-cv';
      var tip = document.createElement('div'); tip.className = 'kline-tip';
      el.appendChild(cv); el.appendChild(tip);
      var g = cv.getContext && cv.getContext('2d');
      if (!g) { el.innerHTML = '<div class="ind-empty">当前浏览器不支持 Canvas 图表；下方锚点数据仍可查看。</div>'; return; }

      var meta = { idx: -1, x0: 0, dx: 1, n: 1, padL: 52, padR: 58, top: 14, mainH: 1, volTop: 1, volH: 1 };
      function fmtVol(v) {
        if (!isFinite(v)) return '—';
        return v >= 1e8 ? fmt(v / 1e8, 2) + '亿' : (v >= 1e4 ? fmt(v / 1e4, 1) + '万' : String(Math.round(v)));
      }
      function paint() {
        var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
        var W = Math.max(280, el.clientWidth || rect.width || 600), H = Math.max(180, el.clientHeight || rect.height || 280);
        var dpr = window.devicePixelRatio || 1;
        cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
        cv.style.width = W + 'px'; cv.style.height = H + 'px';
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, W, H);
        g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
        var padL = 52, padR = 58, top = 16, bot = 24;
        var mainH = (H - top - bot) * 0.72, volH = (H - top - bot) * 0.20;
        var volTop = top + mainH + 10, plotW = W - padL - padR;
        g.font = '10px system-ui,-apple-system,"Microsoft YaHei",sans-serif';
        g.strokeStyle = '#eef1f7'; g.lineWidth = 1; g.fillStyle = '#98a2b3';
        var i, y;
        for (i = 0; i <= 4; i++) {
          y = top + mainH * i / 4;
          g.beginPath(); g.moveTo(padL, y + .5); g.lineTo(W - padR, y + .5); g.stroke();
        }
        var lo, hi, labels = [], vals = [];
        if (mode === 'kline') {
          lo = Math.min.apply(null, bars.map(function (b) { return b.l || b.c; }));
          hi = Math.max.apply(null, bars.map(function (b) { return b.h || b.c; }));
          vals = bars.map(function (b) { return b.c; });
          labels = bars.map(function (b) { return b.d; });
        } else {
          vals = series.map(function (x) { return Number(x[1]); });
          lo = Math.min.apply(null, vals); hi = Math.max.apply(null, vals);
          labels = series.map(function (x) { return x[0]; });
        }
        var span = (hi - lo) || 1; lo -= span * .06; hi += span * .06;
        function py(v) { return top + mainH - (v - lo) / (hi - lo) * mainH; }
        for (i = 0; i <= 4; i++) {
          var pv = hi - (hi - lo) * i / 4;
          g.fillStyle = '#98a2b3'; g.textAlign = 'right';
          g.fillText(mode === 'kline' ? fmt(pv, 2) : fmt(pv, 1), padL - 6, top + mainH * i / 4 + 3);
        }
        // 日期刻度
        g.textAlign = 'center'; g.fillStyle = '#98a2b3';
        var step = Math.max(1, Math.floor(labels.length / 5));
        for (i = 0; i < labels.length; i += step) {
          g.fillText(String(labels[i]).slice(5), padL + plotW * (i + .5) / labels.length, H - 6);
        }
        if (mode === 'line') {
          // 快照归一化净值折线 + 渐变填充 + 锚点
          var grad = g.createLinearGradient(0, top, 0, top + mainH);
          grad.addColorStop(0, 'rgba(37,99,235,.22)'); grad.addColorStop(1, 'rgba(124,58,237,.02)');
          g.beginPath();
          vals.forEach(function (v, k) { var x = padL + plotW * (k + .5) / vals.length; k ? g.lineTo(x, py(v)) : g.moveTo(x, py(v)); });
          g.lineTo(padL + plotW * (vals.length - .5) / vals.length, top + mainH);
          g.lineTo(padL + plotW * .5 / vals.length, top + mainH); g.closePath();
          g.fillStyle = grad; g.fill();
          g.beginPath();
          vals.forEach(function (v, k) { var x = padL + plotW * (k + .5) / vals.length; k ? g.lineTo(x, py(v)) : g.moveTo(x, py(v)); });
          g.strokeStyle = '#6d4ae8'; g.lineWidth = 2; g.stroke();
          vals.forEach(function (v, k) {
            var x = padL + plotW * (k + .5) / vals.length;
            g.beginPath(); g.arc(x, py(v), 3.5, 0, Math.PI * 2); g.fillStyle = '#fff'; g.fill();
            g.strokeStyle = '#6d4ae8'; g.lineWidth = 1.5; g.stroke();
            g.fillStyle = '#5b6478'; g.textAlign = 'center'; g.fillText(fmt(v, 1), x, py(v) - 9);
          });
        } else {
          // 蜡烛 + 成交量 + MA5 / MA20
          var n = bars.length, dx = plotW / n, bw = Math.max(1, Math.min(9, dx * .62));
          /* 三态演化背景带：逐日重算（蓝=启动 / 灰=盘整 / 橙=走完），画在蜡烛之下 */
          if (cfg.bands) {
            var sr = stateRuns(bars);
            if (sr) {
              sr.runs.forEach(function (rn) {
                var x0 = padL + dx * rn.i0, x1 = padL + dx * (rn.i1 + 1);
                var col = rn.state === '启动' ? 'rgba(37,99,235,.12)'
                  : (rn.state === '走完' ? 'rgba(180,83,9,.12)' : 'rgba(152,162,179,.07)');
                g.fillStyle = col; g.fillRect(x0, top, Math.max(dx, x1 - x0), mainH);
              });
              g.strokeStyle = 'rgba(120,130,150,.28)'; g.lineWidth = 1;
              sr.runs.forEach(function (rn) {
                if (rn.i0 === 0) return;
                var x = padL + dx * rn.i0; g.beginPath(); g.moveTo(x, top); g.lineTo(x, top + mainH); g.stroke();
              });
            }
          }
          var vmax = Math.max.apply(null, bars.map(function (b) { return b.v || 0; })) || 1;
          for (i = 0; i < n; i++) {
            var b = bars[i], x = padL + dx * (i + .5);
            var up = b.c >= b.o, col = up ? UP_C : DOWN_C;
            g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 1;
            g.beginPath(); g.moveTo(x, py(b.h || Math.max(b.o, b.c))); g.lineTo(x, py(b.l || Math.min(b.o, b.c))); g.stroke();
            var y1 = py(Math.max(b.o, b.c)), y2 = py(Math.min(b.o, b.c));
            g.fillRect(x - bw / 2, y1, bw, Math.max(1, y2 - y1));
            g.globalAlpha = .55;
            g.fillRect(x - bw / 2, volTop + volH - (b.v || 0) / vmax * volH, bw, (b.v || 0) / vmax * volH);
            g.globalAlpha = 1;
          }
          [[5, '#f0a616'], [20, '#2563eb']].forEach(function (ma) {
            g.beginPath(); g.strokeStyle = ma[1]; g.lineWidth = 1.3;
            var started = false;
            for (i = 0; i < n; i++) {
              var mv = maAt(vals, i, ma[0]); if (mv == null) continue;
              var x2 = padL + dx * (i + .5);
              started ? g.lineTo(x2, py(mv)) : (g.moveTo(x2, py(mv)), started = true);
            }
            g.stroke();
          });
          g.fillStyle = '#f0a616'; g.textAlign = 'left'; g.fillText('MA5', padL + 4, top + 10);
          g.fillStyle = '#2563eb'; g.fillText('MA20', padL + 42, top + 10);
          g.fillStyle = '#98a2b3'; g.fillText('成交量', padL + 4, volTop + 10);
          meta = { idx: -1, x0: padL, dx: dx, n: n, padL: padL, padR: padR, top: top, mainH: mainH, volTop: volTop, volH: volH };
        }
        // 数据来源角标
        g.textAlign = 'right'; g.fillStyle = '#98a2b3';
        g.fillText(mode === 'kline' ? ('前复权日K · ' + (cfg.source || '多源')) : '快照归一化净值（今日=100，非逐日K线）', W - padR, top + 10);
      }
      paint();
      if (window.ResizeObserver) {
        try { var ro = new ResizeObserver(function () { try { paint(); } catch (e) {} }); ro.observe(el); } catch (e) {}
      }
      if (requestAnimationFrame) requestAnimationFrame(function () { requestAnimationFrame(function () { try { paint(); } catch (e) {} }); });
      if (cv.addEventListener) cv.addEventListener('mousemove', function (ev) {
        if (mode !== 'kline' || !meta.dx) return;
        var rect = cv.getBoundingClientRect ? cv.getBoundingClientRect() : { left: 0, top: 0 };
        var x = (ev.clientX || 0) - rect.left;
        var k = Math.max(0, Math.min(meta.n - 1, Math.floor((x - meta.x0) / meta.dx)));
        var b = bars[k], prev = bars[k - 1];
        if (!b) return;
        var chg = prev && prev.c ? (b.c / prev.c - 1) * 100 : null;
        tip.innerHTML = '<b>' + esc(b.d) + '</b> 开 ' + fmt(b.o, 2) + ' 高 ' + fmt(b.h, 2)
          + ' 低 ' + fmt(b.l, 2) + ' 收 <b class="' + (chg != null ? signCls(chg) : '') + '">' + fmt(b.c, 2)
          + (chg != null ? '（' + pct(chg) + '）' : '') + '</b> 量 ' + fmtVol(b.v);
        tip.style.display = 'block';
        tip.style.left = Math.min(rect.width - 240, Math.max(4, x + 10)) + 'px';
        tip.style.top = '4px';
      });
      if (cv.addEventListener) cv.addEventListener('mouseleave', function () { tip.style.display = 'none'; });
    } catch (e) {
      try { el.innerHTML = '<div class="ind-empty">图表绘制失败（' + esc(e && e.message) + '）；下方锚点数据仍可查看。</div>'; } catch (e2) {}
    }
  }

  // ---------- 行情（多源） ----------
  var QUOTES = {};           // code -> {price,chg,source}
  var QUOTES_TS = 0;
  function loadQuotes(codes, force) {
    var now = Date.now();
    if (!force && QUOTES_TS && now - QUOTES_TS < 15000 && Object.keys(QUOTES).length) {
      return Promise.resolve(QUOTES);
    }
    return DS.getTodayQuotes(codes).then(function (res) {
      Object.keys(res.map).forEach(function (k) { QUOTES[k] = res.map[k]; });
      QUOTES_TS = Date.now();
      updateStateBanner(res.source, res.update);
      return QUOTES;
    }).catch(function () { updateStateBanner('snapshot', 0); return QUOTES; });
  }
  function updateStateBanner(source, ts) {
    var dot = $('stateDot'), txt = $('stateText');
    var meta = DS.meta() || {};
    if (source === 'snapshot' || source === 'cache' && !Object.keys(QUOTES).length) {
      dot.className = 'dot snap';
      txt.textContent = '实时源暂不可用 · 已用快照口径（数据截至 ' + asOfClean(meta) + '，不含当日）';
    } else {
      dot.className = 'dot live';
      txt.textContent = '实时行情来源：' + ({ em: '东方财富', tencent: '腾讯', sina: '新浪', cache: '本地缓存' }[source] || source)
        + ' · 已更新 ' + new Date(ts || Date.now()).toLocaleTimeString('zh-CN', { hour12: false });
    }
  }

  // ---------- 图表（防压扁） ----------
  function makeChart(elId, option) {
    var el = $(elId); if (!el) return null;
    if (typeof echarts === 'undefined') return null;
    // 重复进入视图时先销毁旧实例，避免叠图 / 内存泄漏
    try { var old = echarts.getInstanceByDom(el); if (old) old.dispose(); } catch (e) {}
    var c = echarts.init(el);
    c.setOption(option);
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(function () { try { c.resize(); } catch (e) {} });
      ro.observe(el);
    }
    // 双 rAF 兜底：容器从 0 宽展开后重绘
    requestAnimationFrame(function () { requestAnimationFrame(function () { try { c.resize(); } catch (e) {} }); });
    return c;
  }

  // ---------- 路由 ----------
  function currentRoute() {
    var h = location.hash.replace(/^#/, '') || '/';
    var q = {};
    var qi = h.indexOf('?');
    if (qi >= 0) {
      h.slice(qi + 1).split('&').forEach(function (p) { var kv = p.split('='); q[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || ''); });
      h = h.slice(0, qi);
    }
    return { path: h, q: q };
  }
  function navigate(path) { location.hash = path; }

  function setActiveNav(path) {
    var nav = (path === '/history') ? '/picker' : path;   // 完整报告归到「前世今生」入口
    var mob = (nav === '/health' || nav === '/method' || nav === '/sector') ? '/picker' : nav;
    document.querySelectorAll('#nav a').forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('data-route') === nav);
    });
    document.querySelectorAll('#mobnav a').forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('data-route') === mob);
    });
  }

  var lastPath = null;
  var ACTIVE_CODE = null;         // 最近打开的标的（供 /history 与 /picker 复用）
  function render() {
    var r = currentRoute();
    var path = r.path;
    if (r.q.code) ACTIVE_CODE = r.q.code;
    // 分享深链接收端：?ref=VID 或 hash 内的 ref，来自 guard 邀请 / 分享卡
    if (r.q.ref) REF_FROM = r.q.ref;
    else {
      try { REF_FROM = new URLSearchParams(location.search).get('ref') || ''; } catch (e) {}
    }

    // 完整前世今生报告 / 选股入口：独立全屏视图
    if (path === '/history' || path === '/picker') {
      hideDrawer();
      renderPath(path);
      return;
    }
    // lens 通过 ?code= 打开抽屉，不切换主视图
    if (r.q.code) {
      if (!lastPath || lastPath === '/lens' || lastPath === '/picker' || lastPath === '/history') renderPath('/all');
      openLens(r.q.code);
    } else {
      hideDrawer();
      renderPath(path);
    }
  }
  function renderPath(path) {
    setActiveNav(path);
    lastPath = path;
    var view = $('view');
    if (path === '/') view.innerHTML = viewHome();
    else if (path === '/all') view.innerHTML = viewAll();
    else if (path === '/sector') view.innerHTML = viewSector();
    else if (path === '/news') view.innerHTML = viewNews();
    else if (path === '/rrg') view.innerHTML = viewRrg();
    else if (path === '/health') view.innerHTML = viewHealth();
    else if (path === '/method') view.innerHTML = viewMethod();
    else if (path === '/history') view.innerHTML = viewHistory(ACTIVE_CODE);
    else if (path === '/picker') view.innerHTML = viewPicker();
    else view.innerHTML = viewHome();
    bindView(path);
    if (path === '/sector') {
      loadIndustryData().then(function () {
        if (lastPath === '/sector') renderSectorBody();
      });
    }
    hydrateInsights();      // 所有含 .insight / .arch-wrap 的页面统一水合日K 档案、预警与胜率
    try { if (window.scrollTo) window.scrollTo(0, 0); } catch (e) {}
  }

  // ---------- 视图：我的看板 ----------
  function viewHome() {
    var meta = DS.meta() || {};
    var recs = DS.allRecords();
    var follows = getFollows().map(function (c) { return DS.snapshot(c); }).filter(Boolean);
    var signals = recs.slice().sort(function (a, b) {
      var sa = (a.state === '启动' ? 2 : 0) + ((a.newsMain && a.newsMain.surge) || 0);
      var sb = (b.state === '启动' ? 2 : 0) + ((b.newsMain && b.newsMain.surge) || 0);
      return sb - sa;
    }).slice(0, 8);

    var hero = '<section class="hero">'
      + '<div class="hero-kicker">DAILY SIGNAL · 每日看盘</div>'
      + '<h1>用三态看懂 A 股处在 <em>启动 · 盘整 · 走完</em></h1>'
      + '<p class="sub">每日信号 + 我的看板 · 数据截至 ' + esc(asOfClean(meta)) + '（实时行情开盘后自动补全当日）</p>'
      + '<div class="hero-signals">'
      + sigCard('关注标的', follows.length + ' <small>只</small>', '★ 我的看板')
      + sigCard('今日启动信号', recs.filter(function (r) { return r.state === '启动'; }).length + ' <small>只</small>', '▲ 三态=启动')
      + sigCard('舆情激增', recs.filter(function (r) { return r.newsMain && r.newsMain.surge > 0.5; }).length + ' <small>只</small>', '◎ 资讯密度异常')
      + trialCard()
      + '</div>'
      + heroActions()
      + '</section>';

    var body = '';
    if (follows.length) {
      body += '<div class="section-title"><h2>我的关注</h2><span class="desc">你标记过的标的，每日回来就能看到变化</span></div>';
      body += '<div class="grid cols-3" id="followGrid">' + follows.map(stockCard).join('') + '</div>';
    } else {
      body += '<div class="section-title"><h2>今日信号 · 启动 + 舆情激增</h2><span class="desc">没关注？先看看这些 · 点 ☆ 加入我的看板</span></div>';
      body += '<div class="grid cols-4" id="signalGrid">' + signals.map(stockCard).join('') + '</div>';
    }

    // 舆情激增雷达 · 首页速览（完整 16 主题在 #/news）
    var themes = themeList().slice().sort(function (a, b) { return (b.eff || 0) - (a.eff || 0); }).slice(0, 6);
    if (themes.length) {
      body += '<div class="section-title"><h2>舆情激增雷达 · 速览</h2><span class="desc">近 1 日资讯密度 vs 前 7 日基线 · <a href="#/news" style="color:var(--blue-d)">查看完整 16 主题 ›</a></span></div>';
      body += '<div class="card"><div class="six" style="gap:10px">'
        + themes.map(function (t) {
          return '<span class="tag bull" style="cursor:pointer" data-ntheme="' + esc(t.key) + '">' + esc(t.name)
            + ' <b>' + fmt(t.eff != null ? t.eff : (t.surge || 0), 1) + '×</b></span>';
        }).join('') + '</div><div class="hint" style="margin-top:8px">点主题进完整雷达；徽标为有效激增倍数（已对噪声降权并乘方向系数）。</div></div>';
    }

    body += legendBlock();
    return hero + marketBar() + quickLinks() + changesBlock() + body;
  }
  function sigCard(t, v, s) { return '<div class="sig-card"><div class="t">' + t + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div></div>'; }

  // ---------- guard.js 兼容层：试用倒计时 / 邀请入口 / 价值时刻 ----------
  // guard.js 由 *.app.workbuddy.host 网关注入，同步暴露 window.AB_USER。
  // 本地预览或未注入时全部优雅降级（不显示试用卡、不报错）。
  function trialInner(u) {
    var v, s;
    if (u.licensed) { v = '已授权'; s = '长期可用 · 设备码 ' + esc(u.vid); }
    else {
      var d = (u.daysLeft != null ? u.daysLeft : u.trialLeft);
      v = (d != null ? d + ' <small>交易日</small>' : '—');
      s = u.invites ? '含邀请 +' + (u.invites * (u.inviteDays || 3)) + ' 日' : '免费试用 · 邀请可 +3 日/人';
    }
    return '<div class="t">试用剩余</div><div class="v">' + v + '</div><div class="s">' + s + '</div>';
  }
  function trialCard() {
    var u = window.AB_USER;
    return u ? '<div class="sig-card" id="trialCard">' + trialInner(u) + '</div>' : '';
  }
  function heroActions() {
    var u = window.AB_USER;
    var h = '<div class="hero-actions">'
      + '<a class="btn btn-primary" href="#/picker">查看个股 / ETF 前世今生 ›</a>'
      + '<a class="btn" href="#/all">浏览三态总表</a>';
    if (u && u.inviteLink) {
      h += '<button class="btn-invite" id="inviteBtn">邀请好友 · 双方各 +' + (u.inviteDays || 3) + ' 交易日</button>'
        + '<span class="hero-trial-note" id="abTrialNote">设备码 ' + esc(u.vid) + ' · 邀请奖励自动到账</span>';
    }
    return h + '</div>';
  }
  function refreshTrialUI() {
    var u = window.AB_USER; if (!u) return;
    var c = $('trialCard'); if (c) c.innerHTML = trialInner(u);
    var n = $('abTrialNote');
    if (n) n.textContent = (u.licensed ? '已授权' : '已邀请 ' + (u.invites || 0) + ' 人') + ' · 设备码 ' + u.vid + ' · 奖励自动到账';
  }
  function copyText(t) {
    function legacy() {
      var ta = document.createElement('textarea');
      ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); } catch (e) {}
      if (ta.parentNode) ta.parentNode.removeChild(ta);
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).catch(legacy);
      else legacy();
    } catch (e) { legacy(); }
  }
  function bindInvite() {
    var b = $('inviteBtn'); if (!b) return;
    b.addEventListener('click', function () {
      var u = window.AB_USER; if (!u || !u.inviteLink) return;
      copyText(u.inviteLink);
      var old = b.textContent; b.textContent = '✓ 邀请链接已复制';
      setTimeout(function () { b.textContent = old; }, 1800);
    });
  }
  // F：首次「+关注」后派发价值时刻，触发 guard.js 的一次性邀请轻推
  function fireValueMoment() {
    try {
      if (localStorage.getItem('ab_value_moment_v2')) return;
      localStorage.setItem('ab_value_moment_v2', '1');
      var ev;
      if (typeof CustomEvent === 'function') ev = new CustomEvent('ab:value-moment');
      else { ev = document.createEvent('Event'); ev.initEvent('ab:value-moment', false, false); }
      window.dispatchEvent(ev);
    } catch (e) {}
  }

  function stockCard(r) {
    var q = QUOTES[r.code] || {};
    var dayChg = q.chg;
    return '<div class="card" data-open="' + esc(r.code) + '" style="cursor:pointer">'
      + '<div style="display:flex;justify-content:space-between;align-items:flex-start">'
      + '<div><b>' + esc(r.name) + '</b> <span class="cat">' + esc(r.code) + '</span><div style="font-size:11px;color:var(--hint);margin-top:2px">' + typeLabel(r) + ' · ' + esc(r.ind || '') + '</div></div>'
      + starHtml(r.code) + '</div>'
      + '<div style="margin:10px 0 8px">' + stateDated(r, true) + ' <span style="font-size:12px;color:var(--muted);margin-left:8px">六派 ' + bullCount(r) + '/6 看启动</span></div>'
      + '<div class="kpis">'
      + kpi('今日', dayChg != null ? '<span class="' + signCls(dayChg) + '">' + pct(dayChg) + '</span>' : '<span class="mut">—</span>', dayChg != null ? '实时' : '快照无当日')
      + kpi('近5日', '<span class="mut">' + pct(r.pct && r.pct.w5) + '</span>', '快照')
      + kpi('近60日', '<span class="mut">' + pct(r.pct && r.pct.w60) + '</span>', '快照')
      + '</div></div>';
  }
  function kpi(l, v, s) { return '<div class="kpi"><div class="l">' + l + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div></div>'; }

  function legendBlock() {
    return '<div class="glossary">'
      + '<div class="legend">'
      + '<div class="item"><span class="sw" style="background:var(--state-launch)"></span>启动 ▲：三态判断为启动阶段（非看涨）</div>'
      + '<div class="item"><span class="sw" style="background:var(--state-consol)"></span>盘整 —：震荡整理</div>'
      + '<div class="item"><span class="sw" style="background:var(--state-done)"></span>走完 ▼：阶段接近尾声（非看跌）</div>'
      + '</div>'
      + '<div class="st-legend-note">三态后的时间＝当前状态的持续区间（起点 → 数据再生时点）；<b>点开时间</b>可查看六派各自判断的窗口日期与认定的启动起点。</div>'
      + '<details><summary>三态 / 六派 是什么？（点开）</summary>'
      + '<p><b>三态</b>：把任一只标的所处的位置归纳为「启动 / 盘整 / 走完」三个阶段，是对「现在处在哪儿」的阶段判断，<b>不预示涨跌</b>。</p>'
      + '<p><b>六派</b>：结构 / 量价 / 资金 / 情绪 / 配置 / 舆情 六个维度分别给出看多(✓)/看空(✗)/中性(—)，合计「X/6 派看启动」。</p>'
      + '<p>今日% 为东财/腾讯/新浪实时（红涨绿跌，事实表述）；近5/20/60/250日为快照区间，<b>不含当日</b>，避免误读。</p>'
      + '</details></div>';
  }

  // ---------- 视图：全市场 ----------
  var SORT = { key: 'resonance', dir: -1 };
  var ALL_COLS = [
    { k: 'name', t: '名称', lft: true },
    { k: 'type', t: '类型' },
    { k: 'state', t: '三态 · 时间', title: '三态后的区间＝当前状态持续区间；点时间可展开六派各自判断的时点' },
    { k: 'day', t: '今日%', title: '东财/腾讯/新浪实时；失败显示 —' },
    { k: 'w5', t: '近5日', title: '快照区间涨跌·截至构建日·不含当日' },
    { k: 'w20', t: '近20日', title: '快照区间涨跌·不含当日' },
    { k: 'w60', t: '近60日', title: '快照区间涨跌·不含当日' },
    { k: 'w250', t: '近250日', title: '快照区间涨跌·不含当日' },
    { k: 'resonance', t: '六派' },
    { k: 'quad', t: 'RRG 象限', title: '相对强度/动量四象限（配置派依据）' },
    { k: 'news', t: '舆情', title: '舆情有效激增倍数（快照口径）' },
    { k: 'star', t: '★' }
  ];
  function allHeadHtml() {
    return '<tr>' + ALL_COLS.map(function (c) {
      var on = SORT.key === c.k;
      return '<th class="' + (c.lft ? 'lft ' : '') + (on ? 'on' : '') + '" data-sort="' + c.k + '"' + (c.title ? ' title="' + c.title + '"' : '') + '>'
        + c.t + (on ? '<span class="ar">' + (SORT.dir < 0 ? '▼' : '▲') + '</span>' : '') + '</th>';
    }).join('') + '</tr>';
  }
  function renderAllHead() { var h = $('allHead'); if (h) h.innerHTML = allHeadHtml(); }
  function viewAll() {
    var recs = DS.allRecords();
    return '<div class="section-title"><h2>三态总表</h2><span class="desc">' + recs.length + ' 只标的 · 点任意一行打开个股透镜</span></div>'
      + '<div class="notice" style="background:linear-gradient(135deg,#f3f7ff,#f6f1ff)">'
      + '本表覆盖 <b>' + recs.length + ' 只</b> A 股全部上市公司（免费开源源 akshare 重算，不依赖同花顺 iFinD），'
      + '逐只算三态 / 六派。运行再生脚本加 <code>--fund</code> 才含主力资金流（资金派）；'
      + '主题 / 舆情证据等语义富化免费源无法可靠生成，已诚实留空，不编造。搜索框仍可查任意标的实时行情。</div>'
      + filterBar()
      + '<div class="table-wrap"><table><thead id="allHead">' + allHeadHtml() + '</thead><tbody id="allBody"></tbody></table></div>'
      + legendBlock();
  }
  function filterBar() {
    return '<div id="filters" style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0">'
      + chip('st', '全部') + chip('st', '启动') + chip('st', '盘整') + chip('st', '走完')
      + chip('ty', '全部') + chip('ty', 'ETF') + chip('ty', '个股')
      + '<label style="font-size:12px;color:var(--muted);display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border:1px solid var(--line);border-radius:9px"><input type="checkbox" id="surgeOnly"> 仅看舆情激增</label>'
      + '</div>';
  }
  function chip(group, val) { var on = FILTER[group] === val ? ' active' : ''; return '<span class="tag fchip' + on + '" data-group="' + group + '" data-val="' + val + '" style="cursor:pointer;user-select:none">' + val + '</span>'; }

  var FILTER = { st: '全部', ty: '全部', surge: false };
  function renderAllBody() {
    var recs = DS.allRecords().slice();
    recs = recs.filter(function (r) {
      if (FILTER.st !== '全部' && r.state !== FILTER.st) return false;
      if (FILTER.ty !== '全部' && typeLabel(r) !== FILTER.ty) return false;
      if (FILTER.surge && !(r.newsMain && r.newsMain.surge > 0.4)) return false;
      return true;
    });
    recs.sort(function (a, b) {
      var va, vb, dir = SORT.dir;
      if (SORT.key === 'name') { va = a.name || ''; vb = b.name || ''; return dir * va.localeCompare(vb, 'zh'); }
      if (SORT.key === 'type') { va = typeLabel(a); vb = typeLabel(b); return dir * va.localeCompare(vb, 'zh'); }
      if (SORT.key === 'state') { va = ({ '启动': 0, '盘整': 1, '走完': 2 }[a.state] != null ? ({ '启动': 0, '盘整': 1, '走完': 2 }[a.state]) : 9); vb = ({ '启动': 0, '盘整': 1, '走完': 2 }[b.state] != null ? ({ '启动': 0, '盘整': 1, '走完': 2 }[b.state]) : 9); return dir * (va - vb); }
      va = val(a, SORT.key); vb = val(b, SORT.key); return dir * (va - vb);
    });
    var body = $('allBody'); if (!body) return;
    body.innerHTML = recs.map(function (r) {
      var q = QUOTES[r.code] || {};
      var day = q.chg;
      var surge = r.newsMain && isNum(r.newsMain.surge) ? r.newsMain.surge : null;
      // 快照结论与当日走势背离：如 6/6 看启动却跌停，列表直接给可见预警
      var riskMark = (isNum(day) && day <= -5 && bullCount(r) >= 4)
        ? ' <span class="risk-mark" title="六派看启动但今日大跌：快照结论不含当日，请重新评估">⚠</span>' : '';
      return '<tr data-open="' + esc(r.code) + '" title="点击查看个股透镜 / 前世今生" style="cursor:pointer">'
        + '<td class="name"><b>' + esc(r.name) + '</b><span class="cat">' + esc(r.code) + '</span> '
        + '<span style="color:var(--blue);font-size:11px">详情 ›</span> '
        + '<button class="share-btn" data-share="' + esc(r.code) + '" title="生成该标的分享卡">分享</button></td>'
        + '<td>' + typeLabel(r) + '</td>'
        + stateCellHtml(r)
        + '<td class="' + (day != null ? signCls(day) : 'mut') + '">' + (day != null ? pct(day) : '—') + riskMark + '</td>'
        + '<td class="mut">' + pct(r.pct && r.pct.w5) + '</td>'
        + '<td class="mut">' + pct(r.pct && r.pct.w20) + '</td>'
        + '<td class="mut">' + pct(r.pct && r.pct.w60) + '</td>'
        + '<td class="mut">' + pct(r.pct && r.pct.w250) + '</td>'
        + '<td>' + bullCount(r) + '/6</td>'
        + '<td><span class="quad-chip">' + esc(quadOf(r)) + '</span></td>'
        + '<td class="' + (surge != null ? '' : 'mut') + '">' + (surge != null ? fmt(surge, 1) + '×' : '—') + '</td>'
        + '<td>' + starHtml(r.code) + '</td>'
        + '</tr>'
        + (STTIME_OPEN[r.code] ? '<tr class="st-expand"><td colspan="' + ALL_COLS.length + '">' + sixTimingHtml(r) + '</td></tr>' : '');
    }).join('');
  }
  /* 数值列返回原值，dir=-1 即为降序（大在前）；缺失值垫底 */
  function val(r, k) {
    if (k === 'name') return r.name || '';
    if (k === 'type') return typeLabel(r);
    if (k === 'state') return ({ '启动': 0, '盘整': 1, '走完': 2 }[r.state] != null ? ({ '启动': 0, '盘整': 1, '走完': 2 }[r.state]) : 9);
    if (k === 'day') { var q = QUOTES[r.code]; return q && q.chg != null ? q.chg : -1e9; }
    if (k === 'resonance') return bullCount(r);
    if (k === 'quad') return ({ '领先': 4, '改善': 3, '走弱': 2, '落后': 1 }[quadOf(r)] || 0);
    if (k === 'news') return r.newsMain && isNum(r.newsMain.surge) ? r.newsMain.surge : -1e9;
    if (k === 'star') return 0;
    return (r.pct && r.pct[k] != null) ? r.pct[k] : -1e9;
  }

  // ---------- 视图：行业（可排序表格 + 成分股下钻） ----------
  /* 行业口径（2026-11-13 用户确认）：接东财全量行业成分股 + 板块指数当日涨跌。
   * 「标的数」= 全行业成分股数（并标池内 N 只）；「今日」= 真实板块指数涨跌幅，
   * 不再用 158 只池内标的等权均值冒充板块涨跌（工业金属只有 1 只跌停 → -9.93% 的错值）。
   * GitHub 依据：akshare-mcp / astock-data-skill 的 stock_board_industry_name_em / _cons_em。 */
  var IND_DATA = { boards: [], mapped: {}, cons: {}, loaded: false };
  function loadIndustryData() {
    if (IND_DATA.loaded || !DS.getIndustryBoards) return Promise.resolve(IND_DATA);
    return DS.getIndustryBoards().then(function (boards) {
      IND_DATA.boards = boards || [];
      IND_DATA.mapped = {};
      DS.allRecords().forEach(function (r) {
        var g = r.ind || '其他';
        if (Object.prototype.hasOwnProperty.call(IND_DATA.mapped, g)) return;
        IND_DATA.mapped[g] = DS.mapIndustry ? DS.mapIndustry(g, IND_DATA.boards) : null;
      });
      IND_DATA.loaded = true;
      return IND_DATA;
    }).catch(function () { IND_DATA.loaded = true; return IND_DATA; });
  }
  function boardFor(name) { return IND_DATA.mapped[name] || null; }
  function fullConsHtml(name, b, list) {
    var inPool = {};
    DS.allRecords().forEach(function (r) { inPool[String(r.code).replace(/\.[A-Z]{2,4}$/, '')] = r; });
    var rows = list.slice().sort(function (x, y) { return (y.chg == null ? -1e9 : y.chg) - (x.chg == null ? -1e9 : x.chg); })
      .map(function (x) {
        var r = inPool[x.bare];
        return '<tr data-open="' + esc(x.code) + '" title="点击查看个股透镜 / 前世今生 / K线" style="cursor:pointer">'
          + '<td class="name"><b>' + esc(x.name) + '</b> <span class="cat">' + esc(x.code) + '</span>'
          + (r ? ' <span class="tag mid">池内</span>' : '') + '</td>'
          + '<td>' + (x.price != null ? fmt(x.price, 2) : '—') + '</td>'
          + '<td class="' + (x.chg != null ? signCls(x.chg) : 'mut') + '">' + (x.chg != null ? pct(x.chg) : '—') + '</td>'
          + '<td class="cat">' + (x.amt != null ? fmt(x.amt / 1e8, 2) + '亿' : '—') + '</td>'
          + '<td class="cat">' + (x.turn != null ? fmt(x.turn, 2) + '%' : '—') + '</td>'
          + (r ? '<td>' + stateDated(r, true) + '</td>' : '<td class="mut">池外 · 无三态</td>')
          + '</tr>';
      }).join('');
    return '<div class="ind-full"><div class="ind-full-hd"><b>全行业成分股 · ' + esc(b.name)
      + '（' + esc(b.bk) + '）</b> · ' + list.length + ' 只 · 板块当日 <b class="'
      + (b.chg != null ? signCls(b.chg) : 'mut') + '">' + (b.chg != null ? pct(b.chg) : '—')
      + '</b> · 点行打开透镜 / K线</div>'
      + '<div class="table-wrap"><table class="mini-tbl"><thead><tr><th>名称</th><th>最新价</th><th>今日%</th>'
      + '<th>成交额</th><th>换手</th><th>三态（池内）</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
      + '<div class="hint">全量成分股来自东财行业板块（或离线 industry.js），与「158 只快照池」是两套口径；'
      + '三态 / 六派信号<b>只覆盖池内标的</b>，池外标的提供实时价与 K 线。数据为客观行情，不构成投资建议。</div></div>';
  }
  function hydrateIndustryCons() {
    if (!document.querySelectorAll) return;
    Array.prototype.forEach.call(document.querySelectorAll('[data-indcons]'), function (el) {
      var name = el.getAttribute('data-indcons'), b = boardFor(name);
      if (!b || el.getAttribute('data-loaded')) return;
      el.setAttribute('data-loaded', '1');
      var render = function (list) {
        el.innerHTML = list && list.length ? fullConsHtml(name, b, list)
          : '<div class="notice">该板块全量成分股暂未取到（离线 industry.js 未生成且东财接口不可用）；'
            + '下方仍保留 158 只快照池内的标的，<b>不代表全行业</b>。</div>';
      };
      if (IND_DATA.cons[b.bk]) { render(IND_DATA.cons[b.bk]); return; }
      DS.getIndustryCons(b.bk).then(function (list) { IND_DATA.cons[b.bk] = list || []; render(IND_DATA.cons[b.bk]); })
        .catch(function () { render([]); });
    });
  }
  var SEC_SORT = { key: 'avg', dir: -1 };
  var MEM_SORT = {};         // 行业名 -> {key,dir}
  var OPEN_IND = {};         // 当前展开的行业
  var SEC_COLS = [
    { k: 'name', t: '行业', lft: true, tip: '按行业名排序' },
    { k: 'count', t: '成分股数', tip: '全行业成分股数（含池内 N 只）；未匹配到板块时显示池内数' },
    { k: 'avg', t: '板块今日%', tip: '东财行业板块指数当日涨跌幅；取不到时回落池内均涨并标注口径' },
    { k: 'avg5', t: '近5日均%', tip: '快照区间涨跌均值，不含当日' },
    { k: 'launch', t: '启动占比', tip: '三态=启动 的占比' },
    { k: 'up', t: '领涨', tip: '按领涨幅度排序（无实时时用近5日）' },
    { k: 'down', t: '领跌', tip: '按领跌幅度排序' },
    { k: 'states', t: '三态分布', tip: '启动 / 盘整 / 走完 数量', nosort: true }
  ];
  function dayOf(r) { var q = QUOTES[r.code]; return q && q.chg != null ? q.chg : null; }
  function avgOf(a) { if (!a.length) return null; var s = 0; a.forEach(function (x) { s += x; }); return s / a.length; }
  function sectorStats() {
    var groups = {};
    DS.allRecords().forEach(function (r) {
      var g = r.ind || '其他';
      (groups[g] = groups[g] || { name: g, list: [] }).list.push(r);
    });
    return Object.keys(groups).map(function (g) {
      var list = groups[g].list;
      var days = list.map(dayOf).filter(function (x) { return x != null; });
      var w5s = list.map(function (r) { return r.pct && r.pct.w5; }).filter(isNum);
      var byDay = list.filter(function (r) { return dayOf(r) != null; }).sort(function (a, b) { return dayOf(b) - dayOf(a); });
      var byW5 = list.filter(function (r) { return r.pct && isNum(r.pct.w5); }).sort(function (a, b) { return b.pct.w5 - a.pct.w5; });
      function vOf(r) { if (!r) return null; var d = dayOf(r); return d != null ? d : (r.pct && isNum(r.pct.w5) ? r.pct.w5 : null); }
      var b = boardFor(g);
      var full = b && IND_DATA.cons[b.bk] ? IND_DATA.cons[b.bk] : null;
      var up, down, upVal, downVal;
      if (full && full.length) {
        var sf = full.slice().sort(function (x, y) { return (y.chg == null ? -1e9 : y.chg) - (x.chg == null ? -1e9 : x.chg); });
        up = sf[0] || null; down = sf[sf.length - 1] || null;
        upVal = up && up.chg != null ? up.chg : null;
        downVal = down && down.chg != null ? down.chg : null;
      } else {
        up = byDay[0] || byW5[0] || null;
        down = byDay[byDay.length - 1] || byW5[byW5.length - 1] || null;
        upVal = vOf(up); downVal = vOf(down);
      }
      var launch = list.filter(function (r) { return r.state === '启动'; }).length;
      return {
        name: g, list: list, count: list.length,
        board: b, boardChg: b && b.chg != null ? b.chg : null,
        fullCount: full ? full.length : null, consList: full,
        avgDay: avgOf(days), avg5: avgOf(w5s), launch: launch,
        launchPct: list.length ? launch / list.length * 100 : 0,
        up: up, down: down, upVal: upVal, downVal: downVal,
        hasRealtime: days.length > 0,
        states: {
          '启动': launch,
          '盘整': list.filter(function (r) { return r.state === '盘整'; }).length,
          '走完': list.filter(function (r) { return r.state === '走完'; }).length
        }
      };
    });
  }
  function secVal(o, k) {
    if (k === 'name') return o.name;
    if (k === 'count') return o.fullCount != null ? o.fullCount : o.count;
    if (k === 'avg') return o.boardChg != null ? o.boardChg : (o.avgDay == null ? -1e9 : o.avgDay);
    if (k === 'avg5') return o.avg5 == null ? -1e9 : o.avg5;
    if (k === 'launch') return o.launchPct;
    if (k === 'up') return o.upVal == null ? -1e9 : o.upVal;
    if (k === 'down') return o.downVal == null ? 1e9 : o.downVal;
    return 0;
  }
  function sectorHeadHtml() {
    return '<tr>' + SEC_COLS.map(function (c) {
      var on = SEC_SORT.key === c.k;
      var attr = c.nosort ? '' : ' data-ssort="' + c.k + '" style="cursor:pointer"';
      return '<th class="' + (c.lft ? 'lft ' : '') + (on ? 'on' : '') + '"' + attr + ' title="' + c.tip + '">'
        + c.t + (on ? '<span class="ar">' + (SEC_SORT.dir < 0 ? '▼' : '▲') + '</span>' : '') + '</th>';
    }).join('') + '</tr>';
  }
  function viewSector() {
    var n = sectorStats().length;
    return '<div class="section-title"><h2>行业 · 三态下钻</h2><span class="desc">' + n + ' 个行业 · 点列头排序 · 点行业展开成分股</span></div>'
      + '<p class="sort-hint">默认按「板块今日%」降序，该列取<b>东财行业板块指数当日涨跌幅</b>（与看盘软件一致）；'
      + '取不到板块数据时回落到「池内均涨」并明确标注口径，不再用少数池内标的冒充板块。'
      + '「成分股数」为全行业数量并标注池内 N 只；展开后列全量成分股，可点开透镜 / K线。'
      + '<b>三态与六派信号仅覆盖 158 只快照池</b>，宽基 / 主题类（如创业板宽基、港股科技）不是行业板块，不做成分股扩展。</p>'
      + '<div class="table-wrap"><table class="ind-table"><thead id="sectorHead">' + sectorHeadHtml() + '</thead><tbody id="sectorBody"></tbody></table></div>'
      + legendBlock();
  }
  function renderSectorBody() {
    var head = $('sectorHead'); if (head) head.innerHTML = sectorHeadHtml();
    var body = $('sectorBody'); if (!body) return;
    var list = sectorStats();
    list.sort(function (a, b) {
      var va = secVal(a, SEC_SORT.key), vb = secVal(b, SEC_SORT.key), dir = SEC_SORT.dir;
      if (SEC_SORT.key === 'name') return dir * String(va).localeCompare(String(vb), 'zh');
      return dir * (va - vb);
    });
    body.innerHTML = list.map(function (o) {
      var open = !!OPEN_IND[o.name];
      function leader(r, v) {
        if (!r || v == null) return '<span class="mut">—</span>';
        return esc(r.name) + ' <span class="' + signCls(v) + '">' + pct(v) + '</span>';
      }
      var dayV = o.boardChg != null ? o.boardChg : o.avgDay;
      var row = '<tr class="ind-row' + (open ? ' ind-open' : '') + '" data-indtoggle="' + esc(o.name) + '" title="点击展开/收起成分股">'
        + '<td class="name"><b>' + esc(o.name) + '</b> <span style="color:var(--blue);font-size:11px">' + (open ? '▾ 收起' : '▸ 展开') + '</span>'
        + (o.board ? '<span class="cat">' + esc(o.board.name) + '</span>' : '<span class="cat">ETF主题/未匹配</span>') + '</td>'
        + '<td>' + (o.fullCount != null ? '<b>' + o.fullCount + '</b>' : o.count)
        + ' <span class="cat">池内 ' + o.count + '</span></td>'
        + '<td class="' + (dayV != null ? signCls(dayV) : 'mut') + '">' + (dayV != null ? pct(dayV) : '—')
        + '<span class="cat">' + (o.boardChg != null ? '板块指数' : '池内均涨') + '</span></td>'
        + '<td class="' + (o.avg5 != null ? signCls(o.avg5) : 'mut') + '">' + (o.avg5 != null ? pct(o.avg5) : '—') + '</td>'
        + '<td>' + fmt(o.launchPct, 0) + '% <span class="cat">(' + o.launch + '/' + o.count + ')</span></td>'
        + '<td>' + leader(o.up, o.upVal) + (o.hasRealtime ? '' : ' <span class="cat">近5日</span>') + '</td>'
        + '<td>' + leader(o.down, o.downVal) + '</td>'
        + '<td><span style="color:var(--state-launch)">启 ' + o.states['启动'] + '</span> / <span class="cat">整 ' + o.states['盘整'] + '</span> / <span style="color:var(--state-done)">完 ' + o.states['走完'] + '</span></td>'
        + '</tr>';
      if (open) row += '<tr class="ind-detail"><td colspan="8">' + indPanelHtml(o) + '</td></tr>';
      return row;
    }).join('');
    hydrateIndustryCons();   // 展开面板里的全量成分股异步水合
  }
  function indPanelHtml(o) {
    var s = MEM_SORT[o.name] || { key: 'day', dir: -1 };
    var cols = [
      { k: 'name', t: '名称', lft: true }, { k: 'state', t: '三态' },
      { k: 'day', t: '今日%' }, { k: 'w5', t: '近5日' }, { k: 'w20', t: '近20日' },
      { k: 'resonance', t: '六派' }, { k: 'star', t: '★' }
    ];
    function mv(r, k) {
      if (k === 'name') return r.name || '';
      if (k === 'state') return ({ '启动': 0, '盘整': 1, '走完': 2 }[r.state] != null ? ({ '启动': 0, '盘整': 1, '走完': 2 }[r.state]) : 9);
      if (k === 'day') { var d = dayOf(r); return d == null ? -1e9 : d; }
      if (k === 'resonance') return bullCount(r);
      return (r.pct && isNum(r.pct[k])) ? r.pct[k] : -1e9;
    }
    var list = o.list.slice().sort(function (a, b) {
      var va = mv(a, s.key), vb = mv(b, s.key);
      if (s.key === 'name') return s.dir * String(va).localeCompare(String(vb), 'zh');
      return s.dir * (va - vb);
    });
    var th = '<tr>' + cols.map(function (c) {
      var on = s.key === c.k;
      return '<th class="' + (c.lft ? 'lft ' : '') + (on ? 'on' : '') + '" data-msort="' + c.k + '" data-mg="' + esc(o.name) + '" style="cursor:pointer">'
        + c.t + (on ? '<span class="ar">' + (s.dir < 0 ? '▼' : '▲') + '</span>' : '') + '</th>';
    }).join('') + '</tr>';
    var rows = list.map(function (r) {
      var d = dayOf(r);
      return '<tr data-open="' + esc(r.code) + '" title="点击打开个股透镜" style="cursor:pointer">'
        + '<td class="name"><b>' + esc(r.name) + '</b> <span class="cat">' + esc(r.code) + '</span></td>'
        + '<td>' + stateDated(r, true) + '</td>'
        + '<td class="' + (d != null ? signCls(d) : 'mut') + '">' + (d != null ? pct(d) : '—') + '</td>'
        + '<td class="mut">' + pct(r.pct && r.pct.w5) + '</td>'
        + '<td class="mut">' + pct(r.pct && r.pct.w20) + '</td>'
        + '<td>' + bullCount(r) + '/6</td>'
        + '<td>' + starHtml(r.code) + '</td>'
        + '</tr>';
    }).join('');
    var b = boardFor(o.name);
    var fullSlot = b
      ? '<div class="ind-cons-slot" data-indcons="' + esc(o.name) + '">正在加载 <b>' + esc(b.name)
        + '（' + esc(b.bk) + '）</b> 全量成分股…</div>'
      : '<div class="notice"><b>未匹配到东财行业板块</b>：「' + esc(o.name) + '」属于 ETF 宽基 / 主题分类，'
        + '或同花顺行业名与东财板块名不一致；下方仅展示 158 只快照池内的 ' + list.length
        + ' 只，<b>不代表全行业规模</b>。</div>';
    return '<div class="ind-panel">'
      + '<div class="section-title" style="margin:0 0 8px"><h2 style="font-size:14px">全行业成分股 · 当日涨跌榜</h2>'
      + '<span class="desc">东财行业板块口径（或离线 industry.js）</span></div>' + fullSlot
      + '<div class="section-title" style="margin:16px 0 8px"><h2 style="font-size:14px">池内标的 · 三态视角</h2>'
      + '<span class="desc">158 只快照池内 ' + list.length + ' 只 · 点列头排序 · 点行打开透镜</span></div>'
      + '<table class="mini-tbl"><thead>' + th + '</thead><tbody>' + rows + '</tbody></table></div>';
  }

  /* ============================================================
   * 旧版核心功能补齐层
   * GitHub 调研依据：
   *  - RRG（Mrugesh666/RRG-Sector-Rotation-Analyzer、xkqg/MatPlotLibNet）：
   *    RS=标的/基准，标准化为 RS-Ratio 与 RS-Momentum，四象限固定以基准线为原点，
   *    顺时针 领先→走弱→落后→改善。本站 data.js 已给出「相对基准的超额/动量变化」，
   *    故中心为 0/0，等价于标准 RRG 的 100/100。
   *  - 舆情激增（billy3321/worldmonitor、SteveTrewick/DoomTrend）：
   *    短窗口 n1 vs 7 日基线 n7/7，绝对计数下限 + 相对倍数 + 噪声降权 + 方向系数 + 热度交叉验证。
   *  - 关注体检（AnkitaMuni/Smart_Watchlist、recursiverob/ScoreMyStocks）：
   *    Last-Seen 基线对比 + 多因子打分 + 红黄绿分级（此处红黄绿=风险等级，与涨跌无关）。
   *  - 分享海报（walnut-a/text-card-maker、webix-Talib/card-generator）：
   *    纯 Canvas 2× 绘制 + qrcode.js（二维码 ≥100px）+ 无后端 PNG 导出。
   * ============================================================ */
  function RAW() { return window.AB_DATA || {}; }
  function readLS(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function writeLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function bjToday() { try { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); } catch (e) { return 'today'; } }
  function safeUrl(u) { return /^https?:\/\//i.test(String(u || '')) ? String(u) : ''; }
  function themeList() {
    var D = RAW(), out = [], seen = {}, agg = D.themeAgg || {};
    (Array.isArray(D.themes) ? D.themes : []).forEach(function (t) {
      var o = {}, k;
      for (k in t) if (Object.prototype.hasOwnProperty.call(t, k)) o[k] = t[k];
      var a = agg[o.key] || {};
      ['h24max', 'h24avg', 'n24', 'heatWeekMax', 'liveKw'].forEach(function (x) { if (o[x] == null && a[x] != null) o[x] = a[x]; });
      seen[o.key] = 1; out.push(o);
    });
    Object.keys(agg).forEach(function (key) {
      if (seen[key]) return;
      var o = {}, a = agg[key], k;
      for (k in a) if (Object.prototype.hasOwnProperty.call(a, k)) o[k] = a[k];
      o.key = o.key || key; out.push(o);
    });
    return out;
  }

  // ---------- 市场温度 / 全市场概览 ----------
  function marketBar() {
    var m = RAW().market || {}, s = RAW().summary || {}, bm = m.benchmark || {};
    var temp = isNum(m.temp) ? m.temp : 50;
    function cell(l, v, cls) { return '<div class="mkt-cell"><div class="l">' + l + '</div><div class="v ' + (cls || '') + '">' + v + '</div></div>'; }
    return '<div class="market-bar"><div class="mkt-temp">'
      + '<div class="t"><span>市场情绪温度</span><b>' + fmt(temp, 1) + ' / 100</b></div>'
      + '<div class="tempbar"><i style="width:' + Math.max(2, Math.min(100, temp)) + '%"></i></div>'
      + '<div class="note">' + esc(m.phase || '—') + (m.phaseNote ? ' · ' + esc(m.phaseNote) : '') + '</div></div>'
      + '<div class="mkt-cells">'
      + cell('上涨 / 下跌', (isNum(m.up) ? m.up : '—') + ' / ' + (isNum(m.down) ? m.down : '—'), 'up')
      + cell('涨停 / 跌停', (isNum(m.lu) ? m.lu : '—') + ' / ' + (isNum(m.ld) ? m.ld : '—'))
      + cell('两市成交额', isNum(m.amount) ? fmt(m.amount, 0) + ' 亿' : '—')
      + cell('沪深300 近20日', isNum(bm.m20) ? pct(bm.m20) : '—', isNum(bm.m20) ? signCls(bm.m20) : '')
      + cell('近60日', isNum(bm.m60) ? pct(bm.m60) : '—', isNum(bm.m60) ? signCls(bm.m60) : '')
      + cell('覆盖标的', (isNum(s.total) ? s.total : DS.allRecords().length) + ' 只')
      + '</div></div>';
  }
  function quickLinks() {
    return '<div class="quick-links">'
      + '<a href="#/news">◎ 舆情激增雷达</a>'
      + '<a href="#/rrg">◈ RRG 相对轮动</a>'
      + '<a href="#/health">✚ 关注池健康体检</a>'
      + '<a href="#/sector">▤ 行业下钻</a>'
      + '<a href="#/picker">⤢ 个股前世今生</a>'
      + '<button class="btn" data-share="" title="生成今日信号榜分享海报">↗ 今日信号海报</button>'
      + '</div>';
  }

  // ---------- 今日变化 · 上次看以来 / 连胜（Last-Seen 基线） ----------
  var SEEN_KEY = 'ab_seen_v2', STREAK_KEY = 'ab_streak_v2';
  function streakInfo() {
    var days = readLS(STREAK_KEY, []); if (!Array.isArray(days)) days = [];
    var t = bjToday();
    if (days.indexOf(t) < 0) { days.push(t); days = days.slice(-90); writeLS(STREAK_KEY, days); }
    var n = 0, cur;
    try { cur = new Date(t + 'T00:00:00Z'); } catch (e) { return { n: 1, total: days.length }; }
    for (var i = 0; i < 90; i++) {
      var ds = cur.toISOString().slice(0, 10);
      if (days.indexOf(ds) < 0) break;
      n++; cur = new Date(cur.getTime() - 86400e3);
    }
    return { n: n, total: days.length };
  }
  function changesBlock() {
    var seen = readLS(SEEN_KEY, {}), follows = getFollows(), items = [];
    follows.forEach(function (c) {
      var r = DS.snapshot(c); if (!r) return;
      var o = seen[c]; if (!o || !o.state) return;
      if (o.state !== r.state) items.push({ cls: 'flip', name: r.name, code: c,
        txt: '三态由 <b>' + esc(o.state) + '</b> 切换为 <b>' + esc(r.state) + '</b>' });
      else if (isNum(o.resonance) && o.resonance !== bullCount(r))
        items.push({ cls: '', name: r.name, code: c, txt: '六派共振 ' + o.resonance + '/6 → <b>' + bullCount(r) + '/6</b>' });
      else if (isNum(o.w5) && isNum(r.pct && r.pct.w5) && Math.abs(o.w5 - r.pct.w5) > 4)
        items.push({ cls: 'warn', name: r.name, code: c, txt: '近5日区间 ' + pct(o.w5) + ' → <b>' + pct(r.pct.w5) + '</b>' });
    });
    // 记录本次「看到的」状态，供下次对比
    var next = {};
    follows.forEach(function (c) {
      var r = DS.snapshot(c);
      if (r) next[c] = { state: r.state, resonance: bullCount(r), w5: r.pct && r.pct.w5, date: bjToday() };
    });
    writeLS(SEEN_KEY, next);
    var st = streakInfo();
    var head = '<div class="section-title"><h2>今日变化 · 上次看以来</h2>'
      + '<span class="desc">基于上次打开时记下的状态（Last-Seen 基线）</span>'
      + '<span class="streak">✦ 连续访问 ' + st.n + ' 天</span></div>';
    if (!items.length) {
      return head + '<div class="change-grid"><div class="change-card"><b>暂无状态变化</b><div class="d">'
        + (follows.length ? '你关注的 ' + follows.length + ' 只标的，三态 / 六派 / 近5日与上次一致（快照口径）。'
          : '先点 ☆ 关注几只标的，下次回来这里就会显示变化。') + '</div></div></div>';
    }
    return head + '<div class="change-grid">' + items.slice(0, 9).map(function (x) {
      return '<div class="change-card ' + x.cls + '" data-open="' + esc(x.code) + '" style="cursor:pointer">'
        + '<b>' + esc(x.name) + '</b><div class="d">' + x.txt + '</div></div>';
    }).join('') + '</div>';
  }

  // ---------- RRG 相对轮动 ----------
  var RRG_QUADS = [
    { k: '领先', cls: 'q-leading', desc: '相对强度为正 · 动量向上' },
    { k: '改善', cls: 'q-improving', desc: '相对强度偏弱 · 动量转正' },
    { k: '走弱', cls: 'q-weakening', desc: '相对强度仍强 · 动量转弱' },
    { k: '落后', cls: 'q-lagging', desc: '相对强度与动量均偏弱' }
  ];
  var RRG_SEL = '领先';
  function rrgPoints() {
    return DS.allRecords().filter(function (r) { return r.rrg && isFinite(r.rrg.x) && isFinite(r.rrg.y); });
  }
  function quadOf(r) {
    if (r.quad) return r.quad;
    if (!r || !r.rrg) return '—';
    var x = r.rrg.x, y = r.rrg.y;
    if (x >= 0 && y >= 0) return '领先';
    if (x < 0 && y >= 0) return '改善';
    if (x >= 0 && y < 0) return '走弱';
    return '落后';
  }
  function viewRrg() {
    var pts = rrgPoints(), cnt = {}, bm = (RAW().market || {}).benchmark || {};
    pts.forEach(function (r) { var q = quadOf(r); cnt[q] = (cnt[q] || 0) + 1; });
    var cards = RRG_QUADS.map(function (q) {
      return '<div class="quad-card ' + q.cls + (RRG_SEL === q.k ? ' sel' : '') + '" data-quad="' + q.k + '">'
        + '<div class="q">' + q.k + '</div><div class="n">' + (cnt[q.k] || 0) + '</div><div class="s">' + q.desc + '</div></div>';
    }).join('');
    return '<div class="section-title"><h2>配置视角 · RRG 相对轮动</h2><span class="desc">' + pts.length + ' 只标的 · 点圆点或右侧列表打开透镜</span></div>'
      + '<div class="rrg-layout"><div class="rrg-chart" id="rrgChart"></div><div>'
      + '<div class="quad-grid">' + cards + '</div><div class="rrg-list" id="rrgList"></div></div></div>'
      + '<div class="rrg-note"><b>读图</b>：横轴 = 相对强度（近 20 日涨跌 − 沪深300 同期 '
      + (isNum(bm.m20) ? pct(bm.m20) : '—') + '），纵轴 = 相对强度的动量变化。'
      + '中心 0/0 等价于标准 RRG 的 100/100 基准线；典型轮动为顺时针 <b>领先 → 走弱 → 落后 → 改善 → 领先</b>。'
      + '圆点颜色按<b>三态</b>区分（蓝=启动／灰=盘整／橙=走完），与涨跌无关；大点为强启动。本图为客观相对位置，<b>不构成投资建议</b>。</div>'
      + legendBlock();
  }
  function renderRrgList() {
    var el = $('rrgList'); if (!el) return;
    var list = rrgPoints().filter(function (r) { return quadOf(r) === RRG_SEL; })
      .sort(function (a, b) { return (b.rrg.x + b.rrg.y) - (a.rrg.x + a.rrg.y); });
    el.innerHTML = '<div style="font-size:12px;color:var(--muted);margin-bottom:6px"><b>' + esc(RRG_SEL) + '</b> 象限 · '
      + list.length + ' 只（按相对强度+动量排序）</div>'
      + (list.length ? list.map(function (r) {
        return '<div class="row" data-open="' + esc(r.code) + '"><span>' + stateDated(r, true) + ' <b>' + esc(r.name)
          + '</b> <span class="cat">' + esc(r.code) + '</span></span><span><span class="cat">'
          + fmt(r.rrg.x, 1) + ' / ' + fmt(r.rrg.y, 1) + '</span> · ' + bullCount(r) + '/6</span></div>';
      }).join('') : '<div class="ind-empty">该象限暂无标的</div>');
  }
  function drawRrgChart() {
    var el = $('rrgChart'); if (!el) return;
    if (typeof echarts === 'undefined') { el.innerHTML = '<div class="ind-empty">图表库未加载；右侧象限统计与列表仍可查看。</div>'; return; }
    var pts = rrgPoints(); if (!pts.length) return;
    var xs = pts.map(function (p) { return p.rrg.x; }).sort(function (a, b) { return a - b; });
    var ys = pts.map(function (p) { return p.rrg.y; }).sort(function (a, b) { return a - b; });
    function q(a, p) { return a[Math.min(a.length - 1, Math.floor(a.length * p))]; }
    var xmin = Math.min(q(xs, .02), -5) - 3, xmax = Math.max(q(xs, .98), 5) + 3;
    var ymin = Math.min(q(ys, .02), -5) - 3, ymax = Math.max(q(ys, .98), 5) + 3;
    var colors = { '启动': '#1d4ed8', '盘整': '#98a2b3', '走完': '#b45309' };
    var c = makeChart('rrgChart', {
      grid: { left: 54, right: 22, top: 26, bottom: 44 },
      tooltip: { trigger: 'item', backgroundColor: '#fff', borderColor: '#e3e8f2', textStyle: { color: '#111827', fontSize: 12 },
        formatter: function (p) {
          var d = p.data;
          return '<b>' + esc(d.name) + '</b><br/>三态：' + esc(d.state) + ' · 象限：' + esc(d.quad)
            + '<br/>相对强度 ' + fmt(d.value[0], 2) + ' / 动量 ' + fmt(d.value[1], 2) + '<br/>六派 ' + d.bull + '/6';
        } },
      xAxis: { type: 'value', min: xmin, max: xmax, name: '相对强度', nameLocation: 'middle', nameGap: 28,
        nameTextStyle: { color: '#98a2b3', fontSize: 11 }, splitLine: { lineStyle: { color: '#eef1f7' } }, axisLabel: { color: '#98a2b3' } },
      yAxis: { type: 'value', min: ymin, max: ymax, name: '相对动量', nameTextStyle: { color: '#98a2b3', fontSize: 11 },
        splitLine: { lineStyle: { color: '#eef1f7' } }, axisLabel: { color: '#98a2b3' } },
      series: [{
        type: 'scatter',
        data: pts.map(function (r) {
          return { value: [r.rrg.x, r.rrg.y], name: r.name, code: r.code, state: r.state,
            quad: quadOf(r), bull: bullCount(r), strong: !!r.strong,
            symbolSize: r.strong ? 12 : 7,
            itemStyle: { color: colors[r.state] || '#98a2b3', opacity: r.state === '盘整' ? .55 : .95, borderColor: '#fff', borderWidth: 1 } };
        }),
        label: { show: true, position: 'right', fontSize: 10, color: '#43506b',
          formatter: function (p) { return p.data.strong ? String(p.data.name || '').slice(0, 7) : ''; } },
        markArea: { silent: true, data: [
          [{ xAxis: 0, yAxis: 0, itemStyle: { color: 'rgba(37,99,235,.055)' } }, { xAxis: xmax, yAxis: ymax }],
          [{ xAxis: xmin, yAxis: 0, itemStyle: { color: 'rgba(124,58,237,.05)' } }, { xAxis: 0, yAxis: ymax }],
          [{ xAxis: 0, yAxis: ymin, itemStyle: { color: 'rgba(233,147,15,.055)' } }, { xAxis: xmax, yAxis: 0 }],
          [{ xAxis: xmin, yAxis: ymin, itemStyle: { color: 'rgba(102,112,133,.05)' } }, { xAxis: 0, yAxis: 0 }]
        ] },
        markLine: { silent: true, symbol: 'none', lineStyle: { color: '#c9cfda', width: 1, type: 'solid' },
          label: { show: false }, data: [{ xAxis: 0 }, { yAxis: 0 }] }
      }]
    });
    if (c && c.on) c.on('click', function (p) { if (p && p.data && p.data.code) navigate('/lens?code=' + encodeURIComponent(p.data.code)); });
  }

  // ---------- 舆情激增雷达 ----------
  var NEWS_SORT = 'surge';
  var NEWS_TABS = [
    { k: 'surge', t: '按有效激增' }, { k: 'count', t: '按资讯条数' },
    { k: 'heat', t: '按 24h 热度' }, { k: 'dir', t: '按舆情方向' }
  ];
  function themeRelated(key) {
    return DS.allRecords().filter(function (r) { return Array.isArray(r.themes) && r.themes.indexOf(key) >= 0; })
      .sort(function (a, b) { return bullCount(b) - bullCount(a); }).slice(0, 6);
  }
  function newsCard(t) {
    var surge = isNum(t.surge) ? t.surge : 0, eff = isNum(t.eff) ? t.eff : surge;
    var hot = eff >= 1.2, dir = isNum(t.dir) ? t.dir : 0;
    var dirTxt = dir > 0.2 ? '偏正面' : (dir < -0.2 ? '偏谨慎' : '中性/分歧');
    var links = (Array.isArray(t.top) ? t.top.slice(0, 3) : []).map(function (n) {
      var u = safeUrl(n.u);
      return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(n.d || '') + ' · ' + esc(n.t || '') + '</a>'
        : '<span class="cat">' + esc(n.t || '') + '</span>';
    }).join('');
    var rel = themeRelated(t.key);
    return '<div class="news-card"><div class="nh"><div><h3>' + esc(t.name || t.key) + '</h3>'
      + '<div class="kw">检索式：' + esc(t.kw || '—') + '</div></div>'
      + '<div class="news-badge' + (hot ? '' : ' calm') + '">' + fmt(eff, 1) + '×</div></div>'
      + '<div class="news-metrics">'
      + '<span>近1日 <b>' + (isNum(t.n1) ? t.n1 : '—') + '</b> 条</span>'
      + '<span>前7日 <b>' + (isNum(t.n7) ? t.n7 : '—') + '</b> 条</span>'
      + '<span>激增 <b>' + fmt(surge, 2) + '×</b></span>'
      + '<span>有效 <b>' + fmt(eff, 2) + '×</b></span>'
      + '<span>噪声 <b>' + (isNum(t.noise) ? t.noise : 0) + '</b></span>'
      + '<span>方向 <b class="' + (dir > 0.2 ? 'dir-up' : (dir < -0.2 ? 'dir-down' : '')) + '">' + dirTxt + '</b></span>'
      + (isNum(t.h24max) ? '<span>24h 热度峰值 <b>' + fmt(t.h24max, 1) + '</b></span>' : '')
      + (t.flag ? '<span>标记 <b>' + esc(t.flag) + '</b></span>' : '')
      + '</div>'
      + (t.read ? '<div class="news-read">' + esc(String(t.read).slice(0, 260)) + '</div>' : '')
      + (links ? '<div class="news-links"><div class="lb">代表资讯（快照留存 · 点击打开原文）</div>' + links + '</div>' : '')
      + (rel.length ? '<div class="news-related"><span class="lb">关联标的</span>' + rel.map(function (r) {
        return '<span class="tag mid" data-open="' + esc(r.code) + '">' + esc(r.name) + '</span>';
      }).join('') + '</div>' : '')
      + '</div>';
  }
  function viewNews() {
    var list = themeList(), m = (RAW().meta || {}).newsMeta || {};
    function sk(t) {
      if (NEWS_SORT === 'count') return isNum(t.n1) ? t.n1 : -1;
      if (NEWS_SORT === 'heat') return isNum(t.h24max) ? t.h24max : -1;
      if (NEWS_SORT === 'dir') return isNum(t.dir) ? t.dir : -1e9;
      return isNum(t.eff) ? t.eff : (isNum(t.surge) ? t.surge : -1);
    }
    list.sort(function (a, b) { return sk(b) - sk(a); });
    return '<div class="section-title"><h2>舆情激增雷达</h2><span class="desc">' + list.length + ' 个主题 · 短窗口资讯密度 vs 7 日基线</span></div>'
      + '<div class="news-tabs" id="newsTabs">' + NEWS_TABS.map(function (x) {
        return '<span class="tag fchip' + (NEWS_SORT === x.k ? ' active' : '') + '" data-ntab="' + x.k + '" style="cursor:pointer">' + x.t + '</span>';
      }).join('') + '</div>'
      + '<div class="news-grid">' + list.map(newsCard).join('') + '</div>'
      + '<div class="rrg-note"><b>口径</b>（沿用短窗口/基线 + 噪声降权 + 方向系数）：'
      + esc(String(m.method || 'surge = 近1日强相关资讯条数 ÷ max(前7日日均, 0.5)；有效激增对噪声降权并乘主题方向系数。'))
      + '<br/><b>时点</b>：' + esc(m.asOf || (RAW().meta || {}).asOf || '构建日') + ' · 窗口 ' + esc(m.window || '—')
      + '<br/><b>提示</b>：' + esc(String(m.caveat || '召回为强相关片段而非全网全量新闻，激增倍数为相对热度代理值。'))
      + ' 舆情为客观资讯密度观察，<b>不构成投资建议</b>。</div>'
      + legendBlock();
  }

  // ---------- 关注池健康体检 ----------
  function healthDims(r) {
    var e2 = r.e2 || {}, p = r.pct || {}, nm = r.newsMain || {}, d = [];
    function add(name, level, s, detail) { d.push({ name: name, level: level, s: s, detail: detail }); }
    if (r.state === '启动') add('三态', 'good', '▲ 启动', '处于启动阶段，需核对动量是否延续');
    else if (r.state === '盘整') add('三态', 'warn', '— 盘整', '方向未明，六派分歧通常较大');
    else add('三态', 'bad', '▼ 走完', '阶段接近尾声，动能衰减（非看跌）');
    var b = bullCount(r);
    add('六派共振', b >= 5 ? 'good' : (b >= 3 ? 'warn' : 'bad'), b + '/6',
      b >= 5 ? '多派共振' : (b >= 3 ? '分歧偏大' : '共振不足'));
    if (isNum(p.w5) && isNum(p.w20)) {
      if (p.w5 >= 0 && p.w20 >= 0) add('区间动量', 'good', pct(p.w5), '近5/20日均为正');
      else if (p.w5 < 0 && p.w20 < 0) add('区间动量', 'bad', pct(p.w5), '近5/20日均为负');
      else add('区间动量', 'warn', pct(p.w5), '短中期方向不一致');
    } else add('区间动量', 'warn', '—', '快照缺区间数据');
    var surge = isNum(nm.surge) ? nm.surge : 0, dir = isNum(nm.dir) ? nm.dir : 0;
    if (surge > 0.5 && dir < 0) add('舆情', 'bad', fmt(surge, 1) + '×', '资讯激增但方向偏谨慎，需核对');
    else if (surge > 0.4) add('舆情', 'warn', fmt(surge, 1) + '×', '资讯密度异常抬升，需核对');
    else add('舆情', 'good', '常态', '无显著资讯密度异常');
    var veto = Array.isArray(r.veto) ? r.veto.length : 0;
    if (veto) add('风险标记', 'bad', veto + ' 项', '快照记录否决/风险标记');
    else if (e2.falsify && e2.falsify.txt) add('风险标记', 'warn', '有锚点', '存在可证伪条件，需定期核对');
    else add('风险标记', 'good', '无', '未记录额外风险标记');
    return d;
  }
  function viewHealth() {
    var follows = getFollows().map(function (c) { return DS.snapshot(c); }).filter(Boolean);
    var h = '<div class="section-title"><h2>关注池健康体检</h2><span class="desc">五维红黄绿为<b>风险等级</b>，非涨跌判断 · 按紧急度排序</span></div>';
    if (!follows.length) {
      return h + '<div class="health-empty">还没有关注任何标的。去 <a href="#/all" style="color:var(--blue-d)">全市场</a> 点 ☆ 加入几只，这里会给出每只的核对清单。</div>'
        + legendBlock();
    }
    var scored = follows.map(function (r) {
      var d = healthDims(r), bad = d.filter(function (x) { return x.level === 'bad'; }).length,
        warn = d.filter(function (x) { return x.level === 'warn'; }).length;
      return { r: r, d: d, risk: bad * 3 + warn };
    }).sort(function (a, b) { return b.risk - a.risk; });
    h += '<div class="notice">打开即见需要优先核对的标的。以下均为<b>客观事实核对项</b>，<b>不构成买卖建议</b>；颜色表示需要留意的程度，与红涨绿跌无关。</div>';
    h += scored.map(function (o) {
      var r = o.r, e2 = r.e2 || {};
      var level = o.risk >= 6 ? 'high' : (o.risk >= 3 ? 'mid' : 'low');
      var ltxt = level === 'high' ? '优先核对' : (level === 'mid' ? '留意' : '平稳');
      var hist = Array.isArray(e2.stateHistory) ? e2.stateHistory : [];
      var traj = hist.length ? hist.map(function (x) { return esc(x.date || '') + ' ' + esc(x.state || ''); }).join(' → ')
        + ' → 当前 ' + esc(r.state) : '仅记录当前状态：' + esc(r.state);
      return '<div class="health-card"><div class="health-head">'
        + '<b>' + esc(r.name) + '</b> <span class="cat">' + esc(r.code) + '</span> ' + stateDated(r, true)
        + '<span class="risk ' + level + '">' + ltxt + '</span><span style="flex:1"></span>'
        + '<button class="btn" data-open="' + esc(r.code) + '">透镜</button>'
        + '<button class="btn" data-history="' + esc(r.code) + '">前世今生</button>'
        + '<button class="btn" data-share="' + esc(r.code) + '">分享</button>'
        + '</div><div class="health-dims">' + o.d.map(function (x) {
          return '<div class="hdim ' + x.level + '"><div class="l">' + x.name + '</div><div class="s">' + x.s
            + '</div><div class="d">' + esc(x.detail) + '</div></div>';
        }).join('') + '</div>'
        + '<div class="traj"><b>轨迹复盘</b>：' + traj + ' · 当前状态自 ' + esc(e2.stateSince || '—')
        + ' 起，约 ' + esc(e2.stateDays != null ? e2.stateDays + ' 天' : '—') + '。</div>'
        + '<details style="margin-top:8px"><summary style="cursor:pointer;font-size:12px;color:var(--blue-d)">查看决定性证据 / 风险预警 / 六派历史胜率</summary>'
        + '<div style="margin-top:8px">' + sixEvidence(r) + '</div>'
        + insightBlock(r, QUOTES[r.code] || {}, true)
        + (e2.falsify && e2.falsify.txt ? '<div class="notice" style="margin-top:8px">可证伪锚点：' + esc(e2.falsify.txt) + '</div>' : '')
        + '</details></div>';
    }).join('');
    return h + legendBlock();
  }

  // ---------- 视图：方法论 ----------
  function viewMethod() {
    return '<div class="section-title"><h2>方法论 · 三态看盘</h2></div>'
      + '<div class="grid cols-3">'
      + methodCard('▲ 启动', '标的所处阶段被判断为「启动」——资金/结构/情绪开始共振向上。这是阶段位置判断，不等于「明天会涨」。', 'var(--state-launch)')
      + methodCard('— 盘整', '多空拉锯、方向不明的震荡整理期。六派分歧通常最大。', 'var(--state-consol)')
      + methodCard('▼ 走完', '一波阶段接近尾声，动能衰减。不等于「明天会跌」，更多是「再上的性价比下降」。', 'var(--state-done)')
      + '</div>'
      + '<div class="card" style="margin-top:14px"><h3>六派共振（X/6 看启动）</h3>'
      + '<div class="six">' + SIX.map(function (s) { return '<span class="tag mid">' + s.n + '</span>'; }).join('') + '</div>'
      + '<p style="color:var(--muted);font-size:13px;margin-top:10px">六个维度独立投票，合计看多票数即「X/6 派看启动」。每派原文依据可在个股透镜 / 前世今生里逐条查看。</p></div>'
      + '<div class="grid cols-3" style="margin-top:14px">'
      + (Array.isArray(RAW().voteDef) ? RAW().voteDef : []).map(function (v) {
        return methodCard(esc(v.name || v.key), esc(v.desc || ''), 'var(--blue-d)');
      }).join('')
      + '</div>'
      + '<div class="grid cols-3" style="margin-top:14px">'
      + methodCard('舆情激增怎么算', 'n1 = 近 1 日强相关资讯条数，n7 = 前 7 日条数，基线日均 = n7/7；surge = n1 ÷ max(基线日均, 0.5)。有效激增 = surge ÷ (1 + 0.4×噪声数)，再乘主题方向系数；24h 资讯热度作交叉验证。', 'var(--violet)')
      + methodCard('RRG 相对轮动', '横轴为相对强度（近 20 日涨跌 − 沪深300），纵轴为其动量变化。四象限：领先 / 改善 / 走弱 / 落后，典型轮动顺时针。中心基准线与涨跌无关。', 'var(--teal)')
      + methodCard('数据时点与口径', '三态 / 六派 / 舆情主题来自同花顺 iFinD 再生的离线快照（截至页面标注时点）；今日% 与日K 来自东财 / 腾讯 / 新浪三源降级。快照区间不含当日，实时失败会明确标注。', 'var(--amber)')
      + '</div>'
      + '<div class="notice" style="margin-top:14px">合规声明：本工具为客观数据观察，<b>不构成投资建议，不预示未来收益</b>。三态与六派均为基于公开数据的阶段/维度判断，任何投资请独立决策并自担风险。</div>';
  }
  function methodCard(t, d, c) {
    return '<div class="card"><h3 style="color:' + c + '">' + t + '</h3><p style="color:var(--muted);font-size:13px;margin:0">' + d + '</p></div>';
  }

  // ---------- 「前世今生」独立全屏报告 ----------
  function hh(l, v, s) { return '<div class="hh-box"><div class="l">' + l + '</div><div class="v">' + v + '</div><div class="s">' + s + '</div></div>'; }
  function pickerItem(r, note) {
    return '<div class="picker-item" data-history="' + esc(r.code) + '">'
      + '<div><b>' + esc(r.name) + '</b><span class="cat">' + esc(r.code) + (note ? ' · ' + esc(note) : '') + '</span></div>'
      + stateDated(r, true) + '</div>';
  }
  function viewPicker() {
    var recs = DS.allRecords();
    var follows = getFollows().map(function (c) { return DS.snapshot(c); }).filter(Boolean);
    var launch = recs.filter(function (r) { return r.state === '启动'; })
      .sort(function (a, b) { return bullCount(b) - bullCount(a); }).slice(0, 20);
    var surge = recs.filter(function (r) { return r.newsMain && r.newsMain.surge > 0.4; })
      .sort(function (a, b) { return b.newsMain.surge - a.newsMain.surge; }).slice(0, 12);
    var recent = ACTIVE_CODE ? DS.snapshot(ACTIVE_CODE) : null;
    var h = '<div class="section-title"><h2>个股 / ETF · 前世今生</h2><span class="desc">选一只标的，打开完整全景报告</span></div>';
    h += '<div class="notice">也可直接用顶部搜索框输代码 / 名称 / 行业；在「全市场」或「行业」点任意一行进入侧栏透镜后，再点「⤢ 打开完整前世今生」。</div>';
    function group(title, desc, list) {
      if (!list.length) return '';
      return '<div class="section-title"><h2>' + title + '</h2><span class="desc">' + desc + '</span></div>'
        + '<div class="picker-grid">' + list.map(function (r) { return pickerItem(r); }).join('') + '</div>';
    }
    if (recent) h += group('最近查看', '接着看上一只', [recent]);
    h += group('我的关注', follows.length + ' 只', follows);
    h += group('今日启动信号', '按六派共振排序', launch);
    h += group('舆情激增', '资讯密度显著抬升', surge);
    h += '<div class="section-title"><h2>全部标的</h2><span class="desc">' + recs.length + ' 只（点开任意一只）</span></div>'
      + '<details><summary style="cursor:pointer;color:var(--blue);font-weight:600">展开全部标的</summary>'
      + '<div class="picker-grid" style="margin-top:12px">' + recs.map(function (r) { return pickerItem(r); }).join('') + '</div></details>';
    return h;
  }

  /* 结论后表现：明确以「结论日」为基期，逐锚点列出累计涨跌；
   * 直接回应「至约20日前」的歧义——它是从结论日算到约X个交易日前，并非以今日为基期往前推。 */
  function perfLegs(r, x, o) {
    var node = anchorOf(r, x.back);
    if (!node) return '<span class="cat">该锚点无后续行情数据</span>';
    var order = [250, 60, 20, 5, 0].filter(function (b) { return b < Number(x.back); });
    var parts = order.map(function (b) {
      var a = anchorOf(r, b); if (!a || !node.val) return '';
      var chg = (a.val / node.val - 1) * 100;
      var lbl = b === 0 ? '到今日' : ('到约 ' + b + ' 日前');
      return '<span class="perf-leg">' + lbl + ' <b class="' + signCls(chg) + '">' + pct(chg) + '</b></span>';
    }).filter(Boolean);
    var head = '<span class="perf-base">基期＝该结论日（' + esc(x.date || x.t || '—') + '），<b>不是今日</b>；'
      + '锚点为快照归一化区间（今日＝100）。</span>';
    var note = '<span class="cat">「至约 X 日前」＝从结论日算到约 X 个交易日前，'
      + '不是以今日为基期往前推 X 天。以上为客观历史涨跌，不预示未来。</span>';
    return head + '<span class="perf-legs">' + parts.join('') + '</span>' + note;
  }
  /* 前世今生：状态切换时间线（快照记录） */
  function historyTimeline(r) {
    var e2 = r.e2 || {};
    var hist = Array.isArray(e2.stateHistory) ? e2.stateHistory : [];
    var outs = historyOutcomes(r);
    var items = hist.map(function (x, i) {
      var st = x.state || '';
      var cls = STATE_MAP[st] ? STATE_MAP[st].cls : 'unk';
      var o = outs[i] || {};
      var perf = Number(x.back) === 0
        ? '<span class="cat">当日节点，尚无后续区间。</span>'
        : perfLegs(r, x, o);
      return '<li class="tl-item ' + cls + '"><span class="tl-dot"></span>'
        + '<div class="tl-date">' + esc(x.date || x.t || '—') + ' · ' + statePill(st) + '</div>'
        + '<div class="tl-body">' + (x.back != null ? '约 ' + esc(x.back) + ' 日前' : '')
        + (x.from ? ' · 自 ' + esc(x.from) + ' 切换而来' : ' · 快照记录的状态节点') + '</div>'
        + '<div class="tl-outcome">结论后表现：' + perf + '</div></li>';
    });
    var last = e2.lastFlip || {};
    items.push('<li class="tl-item now ' + (STATE_MAP[r.state] ? STATE_MAP[r.state].cls : 'unk') + '"><span class="tl-dot"></span>'
      + '<div class="tl-date">' + esc(e2.stateSince || '当前') + ' 起 · ' + stateDated(r, true) + ' <span class="cat">当前</span></div>'
      + '<div class="tl-body">已持续约 ' + esc(e2.stateDays != null ? e2.stateDays + ' 天' : '—')
      + (last.from ? ' · 上次由 ' + esc(last.from) + ' 切换' : '') + '；三态为阶段判断，不代表涨跌方向。</div>'
      + '<div class="tl-outcome">' + stateDateTag(r, true) + '</div></li>');
    return '<ul class="tl">' + items.join('') + '</ul>'
      + (hist.length ? '' : '<div class="hint">快照未记录更早的状态切换，以上仅显示当前状态。</div>');
  }
  /* 历史三态演化：用真实前复权日K 逐日重算，展示「三段式」演化带 + 各段切换日期。
   * 与快照当前态相互独立；无日K 时退回提示（由 hydrateInsights 在日K 到位后补绘）。 */
  function historyStateEvolution(r, bars) {
    var sr = stateRuns(bars);
    if (!sr) {
      return '<div class="hint">历史三态演化需要前复权日K（当前未取到）。下方「状态脉络」时间线为快照记录的状态节点；'
        + '生成离线日K 或联网后，本模块会自动按真实日K 逐日重算每日三态。</div>';
    }
    var runs = sr.runs;
    var segs = runs.map(function (x) {
      return '<span class="seg seg-' + STATE_MAP[x.state].cls + '" style="flex:' + (x.i1 - x.i0 + 1) + '">'
        + statePill(x.state) + ' ' + esc(x.d0) + (x.d0 !== x.d1 ? '~' + esc(x.d1) : '') + '</span>';
    }).join('');
    var launchRuns = runs.filter(function (x) { return x.state === '启动'; })
      .sort(function (a, b) { return (b.i1 - b.i0) - (a.i1 - a.i0); });
    var longest = launchRuns[0];
    var lc = longest
      ? '<b class="lc">最长一段「启动」：' + esc(longest.d0) + ' ~ ' + esc(longest.d1) + '（' + longest.days + ' 交易日）</b>'
      : '<span class="cat">覆盖区间内未出现「启动」段（按逐日重算规则）。</span>';
    var cur = runs[runs.length - 1];
    return '<div class="evoband">'
      + '<div class="evo-sum">以下「三态演化带」由 <b>' + bars.length + '</b> 根前复权日K <b>逐日重算</b>得出'
      + '（蓝＝启动 / 灰＝盘整 / 橙＝走完），与快照当前态 ' + statePill(r.state) + ' 相互独立。'
      + '<span class="cat">阶段判断，非涨跌建议，不预示未来。</span></div>'
      + '<div class="evo-bar">' + segs + '</div>'
      + '<div class="evo-longest">' + lc + (cur ? ' ｜ 最近一段：' + statePill(cur.state) + ' ' + esc(cur.d0) + ' 起' : '') + '</div>'
      + '<div class="risk-theory">口径：逐日重算为可解释规则代理（六派≥4 看多且站上 MA20→启动；≥4 看空且跌破 MA20→走完；余为盘整），'
      + '与快照「阶段判断」同向但不等同。若与你的直观（如某段明显上涨却标盘整）不符，属规则口径差异，可作复核线索。</div>'
      + '</div>';
  }
  /* 当前位置条：以快照锚点（今日=100）计算区间相对位置，并给出高低位锚点与近似日期 */
  function positionBar(r, bars) {
    var s = Array.isArray(r.series) ? r.series : [];
    var vals = s.map(function (x) { return Number(x[1]); }).filter(isNum);
    if (vals.length < 2) return '';
    var hi = Math.max.apply(null, vals), lo = Math.min.apply(null, vals);
    var pos = hi > lo ? Math.max(0, Math.min(100, (100 - lo) / (hi - lo) * 100)) : 50;
    var hiEntry = s.filter(function (x) { return Number(x[1]) === hi; })[0];
    var loEntry = s.filter(function (x) { return Number(x[1]) === lo; })[0];
    function approxDate(label) {
      function dayLocal(d) {
        return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
      }
      var m = /约\s*(\d+)\s*日前/.exec(label || '');
      if (m) { var td = new Date(); td.setDate(td.getDate() - Math.round(Number(m[1]) * 7 / 5)); return dayLocal(td); }
      if (/今日/.test(label || '')) return dayLocal(new Date());
      return '—';
    }
    var hiDate = approxDate(hiEntry && hiEntry[0]), loDate = approxDate(loEntry && loEntry[0]);
    return '<div class="posbar-wrap">'
      + '<div class="notice posbar-notice">'
      + '<b>当前位置</b>：在快照锚点区间内的相对分位约 <b>' + fmt(pos, 0) + '%</b>（区间最低 ' + fmt(lo, 1) + ' → 最高 ' + fmt(hi, 1) + '，今日＝100）。'
      + '此为归一化锚点区间，<b>非真实历史最高/最低价</b>，仅供相对位置参考。</div>'
      + '<div class="posbar-new"><div class="posbar-mark" style="left:calc(' + fmt(pos, 1) + '% - 1px)"></div>'
      + '<span class="posbar-cap" style="left:' + fmt(pos, 1) + '%">当前 ▲ ' + fmt(100, 0) + '</span></div>'
      + '<div class="posbar-label">'
      + '<span>区间低位<br><b>' + fmt(lo, 1) + '</b><br><span class="pdate">' + esc(loEntry && loEntry[0] || '—') + '<br>≈ ' + loDate + '</span></span>'
      + '<span style="text-align:center;color:var(--muted)">相对分位 ' + fmt(pos, 0) + '%</span>'
      + '<span style="text-align:right">区间高位<br><b>' + fmt(hi, 1) + '</b><br><span class="pdate">' + esc(hiEntry && hiEntry[0] || '—') + '<br>≈ ' + hiDate + '</span></span>'
      + '</div>'
      + (bars && bars.length > 60 ? '<div class="hint" style="margin-top:6px">另：真实前复权日K 的「区间最高/最低 + 确切日期」见上方「个股历史档案 · 里程碑」（实测高低点，非归一化锚点）。</div>' : '')
      + '</div>';
  }
  function anchorCards(r) {
    var s = Array.isArray(r.series) ? r.series : [];
    if (!s.length) return '';
    return '<div class="anchor-row">' + s.map(function (x) {
      return '<div class="anchor"><div class="l">' + esc(x[0]) + '</div><div class="v">' + fmt(Number(x[1]), 1) + '</div>'
        + '<div class="l">至今 <span class="' + signCls(Number(x[2])) + '">' + pct(Number(x[2])) + '</span></div></div>';
    }).join('') + '</div>';
  }
  /* ---------- 个股历史档案（前世今生独有能力，不复用透镜组件） ----------
   * GitHub 参考：Vibe-Research「K线 + 事件回看 + 每项数字带证据/计算ID」、
   * Apex-Analysis / kirot2026/stock-quant-analysis「区间收益 / 最大涨幅 / 最大跌幅 /
   * 波动率 / 最大回撤」、Stock-Market-Analysis-using-R「drawdown underwater / 52周高低」。
   * 全部由全量前复权日K 客观推导；日K 不可用时明确标缺口，不用快照锚点编造数字。 */
  function historyArchive(r, bars) {
    if (!bars || bars.length < 60) {
      return '<div class="ind-empty"><b>历史档案需要前复权日K，当前未取到</b>'
        + '<div>已尝试 离线静态 kline.js / 东财 push2his / 东财 push2 / 腾讯 fqkline / 新浪。'
        + '缺口如实标注，不以快照锚点冒充历史行情。生成离线日K 后本模块会自动补全。</div></div>';
    }
    var n = bars.length, i, j;
    var c = bars.map(function (b) { return b.c; });
    var h = bars.map(function (b) { return isNum(b.h) && b.h > 0 ? b.h : b.c; });
    var l = bars.map(function (b) { return isNum(b.l) && b.l > 0 ? b.l : b.c; });
    var d = bars.map(function (b) { return b.d; });
    var v = bars.map(function (b) { return isNum(b.v) ? b.v : 0; });
    var hi = -Infinity, lo = Infinity, hiI = 0, loI = 0;
    for (i = 0; i < n; i++) { if (h[i] > hi) { hi = h[i]; hiI = i; } if (l[i] < lo) { lo = l[i]; loI = i; } }
    var last = c[n - 1];
    /* 最大回撤（收盘口径）与修复天数 */
    var peak = c[0], peakI = 0, maxDD = 0, ddP = 0, ddT = 0;
    for (i = 0; i < n; i++) {
      if (c[i] > peak) { peak = c[i]; peakI = i; }
      var dd = (c[i] / peak - 1) * 100;
      if (dd < maxDD) { maxDD = dd; ddP = peakI; ddT = i; }
    }
    var repair = null;
    for (i = ddT + 1; i < n; i++) { if (c[i] >= c[ddP]) { repair = i - ddT; break; } }
    /* 年度 / 区间表现 */
    var years = {}, order = [];
    for (i = 0; i < n; i++) {
      var y = String(d[i]).slice(0, 4);
      if (!years[y]) { years[y] = { s: c[i], e: c[i], first: d[i], last: d[i] }; order.push(y); }
      years[y].e = c[i]; years[y].last = d[i];
    }
    var yearRows = order.slice(-6).map(function (y) {
      var o = years[y], rr = (o.e / o.s - 1) * 100;
      return '<tr><td>' + esc(y) + '</td><td class="' + signCls(rr) + '">' + pct(rr) + '</td>'
        + '<td class="cat">' + esc(o.first) + ' ~ ' + esc(o.last) + '</td></tr>';
    }).join('');
    /* 年化波动率（20 / 60 日） */
    function annualVol(k) {
      var rs = [], t, m, s = 0;
      for (t = Math.max(1, n - k); t < n; t++) { if (c[t - 1] > 0) rs.push((c[t] / c[t - 1] - 1) * 100); }
      if (rs.length < 5) return null;
      m = rs.reduce(function (a, b) { return a + b; }, 0) / rs.length;
      rs.forEach(function (x) { s += (x - m) * (x - m); });
      return Math.sqrt(s / (rs.length - 1)) * Math.sqrt(250);
    }
    var v20 = annualVol(20), v60 = annualVol(60);
    /* 放量异动日 Top5（量 / 前20日均量） */
    var spikes = [];
    for (i = 20; i < n; i++) {
      var a = 0; for (j = i - 20; j < i; j++) a += v[j];
      a = (a / 20) || 1;
      var mult = v[i] / a;
      if (mult >= 1.8 && c[i - 1] > 0) spikes.push({ i: i, mult: mult, chg: (c[i] / c[i - 1] - 1) * 100 });
    }
    spikes.sort(function (a, b) { return b.mult - a.mult; });
    spikes = spikes.slice(0, 5);
    var spikeHtml = spikes.length ? '<table class="st-table"><thead><tr><th>日期</th><th>量能倍数</th><th>当日涨跌</th></tr></thead><tbody>'
      + spikes.map(function (x) {
        return '<tr><td>' + esc(d[x.i]) + '</td><td>' + fmt(x.mult, 1) + '×</td>'
          + '<td class="' + signCls(x.chg) + '">' + pct(x.chg) + '</td></tr>';
      }).join('') + '</tbody></table>' : '<div class="hint">覆盖区间内无 ≥1.8× 的量能异动日。</div>';
    /* 里程碑时间线 */
    var ms = [
      { t: '档案起点', d: d[0], x: '覆盖第一根前复权日K，收盘 <b>' + fmt(c[0], 2) + '</b>' },
      { t: '区间最高', d: d[hiI], x: '前复权最高 <b>' + fmt(hi, 2) + '</b>，当前较该点 <b class="' + signCls((last / hi - 1) * 100) + '">' + pct((last / hi - 1) * 100) + '</b>' },
      { t: '区间最低', d: d[loI], x: '前复权最低 <b>' + fmt(lo, 2) + '</b>，当前较该点 <b class="' + signCls((last / lo - 1) * 100) + '">' + pct((last / lo - 1) * 100) + '</b>' },
      { t: '最大回撤', d: d[ddP] + ' ~ ' + d[ddT], x: '<b class="down">' + pct(maxDD) + '</b>（' + (repair != null ? '修复约 ' + repair + ' 交易日' : '区间内尚未修复') + '）' }
    ];
    var msHtml = '<div class="tl">' + ms.map(function (x) {
      return '<li class="tl-item"><span class="tl-dot"></span><div class="tl-date">' + esc(x.t) + ' · ' + esc(x.d) + '</div>'
        + '<div class="tl-body">' + x.x + '</div></li>';
    }).join('') + '</div>';
    var kpiHtml = '<div class="kpis">'
      + kpi('档案覆盖', n + ' 根日K', esc(d[0]) + ' ~ ' + esc(d[n - 1]))
      + kpi('区间最高', fmt(hi, 2), esc(d[hiI]))
      + kpi('区间最低', fmt(lo, 2), esc(d[loI]))
      + kpi('最大回撤', '<span class="down">' + pct(maxDD) + '</span>', repair != null ? '修复 ' + repair + ' 交易日' : '未修复')
      + kpi('20日年化波动', v20 != null ? fmt(v20, 1) + '%' : '—', '由日收益标准差年化')
      + kpi('60日年化波动', v60 != null ? fmt(v60, 1) + '%' : '由日收益标准差年化')
      + '</div>';
    return '<div class="archive">'
      + '<div class="arch-sum">以下每项均由 <b>' + n + ' 根前复权日K</b> 现场计算，'
      + '覆盖 ' + esc(d[0]) + ' ~ ' + esc(d[n - 1]) + '；不含财报 / 估值 / 同行数据（DATA 快照无这些字段，缺口如实标注）。</div>'
      + kpiHtml
      + '<div class="section-title" style="margin:16px 0 8px"><h2 style="font-size:14px">里程碑 · 事件回看</h2>'
      + '<span class="desc">区间起点 / 历史高低点 / 最大回撤</span></div>' + msHtml
      + '<div class="two-col" style="margin-top:14px"><div>'
      + '<div class="section-title"><h2 style="font-size:14px">年度表现</h2><span class="desc">按自然年首尾收盘</span></div>'
      + '<table class="st-table"><thead><tr><th>年份</th><th>区间涨跌</th><th>覆盖区间</th></tr></thead><tbody>' + yearRows + '</tbody></table>'
      + '</div><div>'
      + '<div class="section-title"><h2 style="font-size:14px">放量异动日 Top5</h2><span class="desc">相对前20日均量 ≥1.8×</span></div>'
      + spikeHtml + '</div></div>'
      + '<div class="risk-theory">口径：前复权价格、收盘价计算回撤与年度收益，日内最高/最低用于高低点；'
      + '波动率为日收益标准差 × √250；量能倍数 = 当日成交量 / 前20日均量。'
      + '以上为<b>客观历史统计</b>，样本区间即上方覆盖区间，<b>不构成投资建议，不预示未来收益</b>。</div>'
      + '</div>';
  }
  function sixEvidence(r) {
    var e2 = r.e2 || {}, v = e2.votes || {}, ev = Array.isArray(e2.evidence) ? e2.evidence : [];
    var tm = {}; sixTimingRows(r).forEach(function (x) { tm[x.k] = x; });
    var rows = SIX.map(function (s) {
      var o = v[s.k] || {}, t = tm[s.k] || {};
      var dir = o.dir != null ? o.dir : votesOf(r)[s.k];
      var ic = dir === 1 ? '✓' : (dir === -1 ? '✗' : '—');
      var cls = dir === 1 ? 'bull' : (dir === -1 ? 'bear' : 'mid');
      var when = '<span class="evi-date">判断日 ' + esc(t.voteAsOf || '—')
        + ' · 距今 ' + (t.age != null ? t.age + ' 天' : '—')
        + ' · 启动起点 ' + (t.since ? esc(t.since) : '该派窗口内无启动采样锚点')
        + ' · <b>快照口径，非当日重算</b></span>';
      /* 该派针对本标的的历史胜率（逐日重算的前瞻统计），由 hydrateInsights 异步水合 */
      var wr = '<span class="evi-wr" data-evi-wr="' + esc(r.code) + '|' + s.k + '">'
        + '历史胜率：加载中日K（约数秒）…</span>';
      return '<div class="evi-row"><span class="p">' + s.n + '</span><span class="tag ' + cls + '"><span class="ic">' + ic + '</span></span>'
        + '<span>' + esc(o.txt || '快照未记录该派依据') + when + wr + '</span></div>';
    }).join('');
    var top = ev.slice(0, 3).map(function (e) {
      return '<div class="evi-row"><span class="p">' + esc(e.p || '证据') + '</span><span>' + esc(e.txt || '') + '</span></div>';
    }).join('');
    return '<div class="evi">' + rows + '</div>'
      + (top ? '<div class="section-title" style="margin:14px 0 8px"><h2 style="font-size:14px">决定性证据 Top 3</h2></div><div class="evi">' + top + '</div>' : '')
      + (e2.divergence ? '<div class="notice">分歧提示：' + esc(typeof e2.divergence === 'string' ? e2.divergence : JSON.stringify(e2.divergence)) + '</div>' : '');
  }
  function monitorList(r) {
    var e2 = r.e2 || {}, p = r.pct || {}, items = [];
    if (e2.falsify && e2.falsify.txt) items.push('三态判断的失效条件：' + e2.falsify.txt);
    if (e2.stateSince) items.push('当前状态自 ' + e2.stateSince + ' 起，已持续约 ' + (e2.stateDays != null ? e2.stateDays + ' 天' : '—') + '；可核对状态是否切换。');
    ['w5', 'w20', 'w60', 'w250'].forEach(function (k) {
      if (isNum(p[k]) && p[k] < 0) items.push(({ w5: '近5日', w20: '近20日', w60: '近60日', w250: '近250日' }[k]) + ' 区间为负（' + pct(p[k]) + '），动量偏弱。');
    });
    if (r.newsMain && r.newsMain.name) items.push('舆情主题「' + r.newsMain.name + '」有效激增 ' + fmt(r.newsMain.surge || 0, 1) + '×；可核对资讯密度是否回落。');
    if (Array.isArray(r.veto) && r.veto.length) items.push('快照记录 ' + r.veto.length + ' 项否决/风险标记：' + r.veto.map(function (x) { return esc(typeof x === 'string' ? x : JSON.stringify(x)); }).join('、'));
    if (!items.length) items.push('暂无额外监控项，请以最新快照与实时行情为准。');
    return '<ul class="monitor-list">' + items.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'
      + '<div class="notice">以上为<b>客观事实核对项</b>，用于观察状态是否变化，<b>不构成买卖建议</b>；本工具不提供仓位或止损指令。</div>';
  }
  function identityHtml(r) {
    function row(l, v) { return '<div class="evi-row"><span class="p">' + l + '</span><span>' + (v != null && v !== '' ? esc(v) : '—') + '</span></div>'; }
    var rows = [
      row('类型', typeLabel(r)), row('板块 / 行业', (r.l1 ? r.l1 + ' / ' : '') + (r.ind || '—')),
      row('快照时点', r.asOf), row('数据来源', r.src),
      row('覆盖层级', r.tier === 'core' ? '核心池' : (r.tier === 'ext' ? '扩展池' : r.tier))
    ];
    if (typeLabel(r) === 'ETF') {
      rows.push(row('跟踪指数', r.index));
      rows.push(row('规模', r.size != null ? fmt(Number(r.size), 1) + ' 亿' : null));
      rows.push(row('费率', r.fee != null ? fmt(Number(r.fee), 2) + '%' : null));
    } else {
      rows.push(row('总市值', isNum(r.mcap) ? fmt(r.mcap, 1) + ' 亿' : null));
      rows.push(row('关联 ETF', r.etfLinkName ? r.etfLinkName + '（' + r.etfLink + '）' : null));
    }
    if (r.indInfo && r.indInfo.name) rows.push(row('所属行业指数', r.indInfo.name + ' · ' + r.indInfo.code));
    return '<div class="evi">' + rows.join('') + '</div>';
  }

  function viewHistory(code) {
    var r = code ? DS.snapshot(code) : null;
    if (!r) {
      return '<div class="section-title"><h2>个股 / ETF · 前世今生</h2><span class="desc">未指定标的</span></div>'
        + '<div class="notice">请从下方选一只标的，或用顶部搜索框输入代码 / 名称。</div>' + viewPicker();
    }
    var q = QUOTES[code] || {}, e2 = r.e2 || {}, meta = DS.meta() || {};
    var days = e2.stateDays != null ? e2.stateDays + ' 天' : '—';
    var head = '<div class="page-head">'
      + '<button class="btn" data-back>‹ 返回</button>'
      + '<div class="ph-main"><h1>' + esc(r.name) + ' · 前世今生</h1>'
      + '<div class="ph-sub">' + esc(code) + ' · ' + typeLabel(r) + ' · ' + esc(r.ind || '—') + ' · 三态截至 ' + esc(asOfClean(meta)) + '</div></div>'
      + stateDated(r, true)
      + '<button class="btn' + (isFollow(code) ? ' on' : '') + '" data-star-toggle="' + esc(code) + '">' + (isFollow(code) ? '★ 已关注' : '☆ 加入我的看板') + '</button>'
      + '<button class="btn btn-primary" data-lens="' + esc(code) + '">侧栏透镜 ›</button>'
      + '<button class="btn" data-share="' + esc(code) + '">↗ 分享卡</button>'
      + '</div>';
    var hero = '<div class="hist-hero">'
      + hh('三态', stateDated(r, true), '阶段判断 · 非涨跌建议')
      + hh('六派共振', bullCount(r) + '/6', '看启动票数')
      + hh('已持续', days, '当前状态')
      + hh('今日', q.chg != null ? '<span class="' + signCls(q.chg) + '">' + pct(q.chg) + '</span>' : '<span class="mut">—</span>', q.chg != null ? '实时 · 三源降级' : '实时源暂不可用')
      + '</div>';

    var h = head + hero;
    /* 1) 前世今生独有内容：个股历史档案（不复用透镜组件，根治「和其他板块雷同」） */
    h += sec(1, '前世今生 · 个股历史档案', '全量前复权日K 客观推导 · 每个数字标注口径',
      '<div class="arch-wrap" data-archive-code="' + esc(code) + '">'
      + historyArchive(r, cachedBars(code)) + '</div>');
    h += sec(2, '状态脉络与历史结论', '三态切换时间线 + 真实日K 重算的历史三态演化带 + 每个结论的区间实际幅度',
      historyTimeline(r)
      + '<div class="evo-wrap" data-evo-code="' + esc(code) + '">' + historyStateEvolution(r, cachedBars(code)) + '</div>'
      + positionBar(r, cachedBars(code))
      + '<div class="section-title" style="margin:16px 0 8px"><h2 style="font-size:14px">历史结论 · 个案幅度</h2>'
      + '<span class="desc">启动看上行 / 盘整看振幅 / 走完看下行</span></div>' + outcomeHtml(r, false));
    h += sec(3, '价格全景 · K 线', '真 · 前复权日K（红涨绿跌）+ MA5 / MA20 + 成交量',
      '<div id="histChart" class="chart-box" style="height:320px"></div>'
      + '<div class="hint">K 线由离线静态 / 东财 / 腾讯 / 新浪 多源前复权日K 现场绘制（Canvas 零依赖，不需要图表 CDN）；'
      + '鼠标悬停可看当日开高低收、涨跌幅与成交量。<b>日K 全部源不可用时页面会明确标注「这不是 K 线」</b>，'
      + '不会把快照锚点连线伪装成 K 线。图表仅反映历史走势，不预示未来。</div>'
      + anchorCards(r)
      + '<div class="kpis" style="margin-top:12px">'
      + kpi('近5日', '<span class="mut">' + pct(r.pct && r.pct.w5) + '</span>', '快照·不含当日')
      + kpi('近20日', '<span class="mut">' + pct(r.pct && r.pct.w20) + '</span>', '快照')
      + kpi('近60日', '<span class="mut">' + pct(r.pct && r.pct.w60) + '</span>', '快照')
      + kpi('近250日', '<span class="mut">' + pct(r.pct && r.pct.w250) + '</span>', '快照')
      + kpi('总市值 / 规模', isNum(r.mcap) ? fmt(r.mcap, 1) + '亿' : (r.size != null ? fmt(r.size, 1) + '亿' : '—'), typeLabel(r))
      + '</div>');
    h += sec(4, '三态与六派依据', '每派原文依据 + 该派历史胜率 · 结构/量价/资金/情绪/配置/舆情', sixTags(r)
      + '<div style="height:10px"></div>' + sixEvidence(r)
      + '<details class="st-details"><summary>六派各自判断的时间与启动起点（点开 / 收起）</summary>'
      + sixTimingHtml(r, true) + '</details>');
    h += sec(5, '结论时效 · 风险预警 · 前瞻胜率', '判断日期 / 快照与实时背离 / 1周·1月·3月方向胜率', insightBlock(r, q, true));
    var scores = r.scores || {};
    var scoreRows = SIX.map(function (s) {
      var v = Number(scores[s.k]);
      if (!isNum(v)) return '';
      var w = Math.max(4, Math.min(100, (v + 1.5) / 3 * 100));
      return '<div class="evi-row"><span class="p">' + s.n + '</span><span style="flex:1;background:#eef2fb;border-radius:6px;height:8px;position:relative">'
        + '<span style="position:absolute;left:0;top:0;bottom:0;width:' + fmt(w, 0) + '%;background:var(--grad-brand);border-radius:6px"></span></span>'
        + '<span class="cat">' + fmt(v, 2) + '</span></div>';
    }).join('');
    var ind = r.indInfo || {};
    var appendix = '';
    appendix += sec('A1', '结构、资金与行业位置', '客观因子', '<div class="two-col"><div class="evi">' + (scoreRows || '<div class="mut">无因子分值</div>') + '</div><div class="evi">'
      + '<div class="evi-row"><span class="p">阶段</span><span>' + esc(r.stage || '—') + (r.quad ? ' · RRG ' + esc(r.quad) : '') + '</span></div>'
      + '<div class="evi-row"><span class="p">资金</span><span>' + esc(r.fundLabel || '—') + '</span></div>'
      + '<div class="evi-row"><span class="p">行业</span><span>' + esc(ind.name || r.ind || '—') + (isNum(ind.m20) ? ' · 近20日 ' + pct(ind.m20) : '') + '</span></div>'
      + '<div class="evi-row"><span class="p">行业宽度</span><span>' + (isNum(ind.breadth) ? fmt(ind.breadth, 1) + '%' : '—') + ' · 换手 ' + (isNum(ind.turnover) ? fmt(ind.turnover, 2) + '%' : '—') + '</span></div>'
      + '</div></div>');
    var nm = r.newsMain || {}, themes = Array.isArray(r.themes) ? r.themes : [], tmap = {};
    themeList().forEach(function (t) { tmap[t.key] = t.name; });
    var news = Array.isArray(r.newsItems) ? r.newsItems.slice(0, 4) : [];
    appendix += sec('A2', '舆情与主题', '资讯密度与情绪', (themes.length ? '<div class="six">' + themes.map(function (t) { return '<span class="tag mid">' + esc(tmap[t] || t) + '</span>'; }).join('') + '</div>' : '<div class="mut">无显著主题标签</div>')
      + (nm.name ? '<div class="notice">有效激增：' + esc(nm.name) + ' · ' + fmt(nm.surge || 0, 1) + '×' + (nm.read ? '<br/>' + esc(String(nm.read).slice(0, 240)) : '') + '</div>' : '')
      + (news.length ? '<div class="evi" style="margin-top:10px">' + news.map(function (n) {
        return '<div class="evi-row"><span class="p">' + esc(n.name || '主题') + '</span><span>' + esc(String(n.read || '').slice(0, 150)) + '</span></div>';
      }).join('') + '</div>' : '')
      + newsLinksHtml(r));
    var hs = e2.histStat || {};
    appendix += sec('A3', '历史统计与可证伪锚点', '客观历史 · 不预示未来', '<div class="stat-note">' + esc(hs.txt || '相似形态样本不足，不做概率统计。') + '</div>'
      + (e2.falsify && e2.falsify.txt ? '<div class="notice">可证伪锚点：' + esc(e2.falsify.txt) + '</div>' : '')
      + (e2.falsify && e2.falsify.note ? '<div class="hint">' + esc(e2.falsify.note) + '</div>' : ''));
    appendix += sec('A4', '监控清单', '客观核对项 · 非建议', monitorList(r));
    appendix += sec('A5', '标的身份与关联', '快照字段 / 同类对比 / RRG 位置',
      identityHtml(r) + (r.rrg ? '<div class="notice" style="margin-top:8px">RRG 象限 <b>' + esc(quadOf(r))
        + '</b>：相对强度 ' + fmt(r.rrg.x, 2) + '、相对动量 ' + fmt(r.rrg.y, 2)
        + '（中心 0/0 为沪深300 基准线，顺时针 领先→走弱→落后→改善）。</div>' : ''));
    h += sec(6, '附录 · 快照明细', '客观因子 / 舆情主题 / 历史统计 / 监控清单 / 标的身份（默认折叠，内容不删）',
      '<details class="appendix"><summary>展开快照明细 · 5 组客观数据（点开 / 收起）</summary>'
      + '<div class="apx-body">' + appendix + '</div></details>');
    h += sec(7, '来源与口径', '', '<div class="src">数据：同花顺 iFinD 再生（三态截至 ' + esc(asOfClean(meta)) + '）'
      + '；实时行情：东财 / 腾讯 / 新浪三源降级，实时源不可用则标注快照口径。四窗口为快照区间涨跌，<b>不含当日</b>。'
      + (e2.note ? esc(e2.note) + '。' : '') + '本页为客观历史数据整理，<b>不构成投资建议，不预示未来收益</b>。</div>');
    h += sec(8, '白话词典与数据缺口', '看得懂 · 可核对',
      '<div class="glossary"><details open><summary>名词解释（点开 / 收起）</summary>'
      + '<p><b>三态</b>：启动 / 盘整 / 走完，是「现在处在哪个阶段」的判断，<b>不是买卖建议、不预示涨跌</b>。</p>'
      + '<p><b>六派</b>：结构 / 量价 / 资金 / 情绪 / 配置 / 舆情 六个维度各自投方向票；✓ 认同启动，✗ 不认同（<b>不等于看跌</b>），— 中性。</p>'
      + '<p><b>判断日期</b>：结论所依据数据的截至日；距今越久越可能失效，请自行决定是否仍采纳。</p>'
      + '<p><b>此后表现 / 方向命中率</b>：基于快照锚点与前复权日K 的客观历史统计，样本有限、未计交易成本，<b>不预示未来</b>。</p>'
      + '<p><b>数据缺口</b>：本页不含财报盈利质量 / 同行估值 / 全球对比（DATA 快照没有这些字段，缺口如实标注，不以零代替）；'
      + '历史资讯逐日序列亦不可得，舆情派历史命中率以量能异动方向代理。</p>'
      + '</details></div>');
    return h + legendBlock();
  }

  // ---------- 个股透镜（内联抽屉） ----------
  var SUGGEST_NAMES = {};   // 在线检索得到的池外标的名称（code -> name）
  function openLens(code) {
    var r = DS.snapshot(code);
    if (!r) { openLightLens(code); return; }
    var q = QUOTES[code] || {};
    $('drawerTitle').innerHTML = '<b>' + esc(r.name) + '</b> <span class="cat">' + esc(code) + '</span> ' + stateDated(r, true);
    var body = $('drawerBody');
    body.innerHTML = (REF_FROM ? '<div class="notice" style="background:linear-gradient(135deg,#f3edff,#eef4ff);border-color:#dcd0fb;color:#4b3a91">'
      + '🎁 好友 <b>' + esc(REF_FROM) + '</b> 分享给你这只标的 · 下面是它的三态与六派快照</div>' : '')
      + '<div class="drawer-actions">'
      + '<button class="btn btn-primary" data-history="' + esc(code) + '">⤢ 打开完整前世今生</button>'
      + '<button class="btn' + (isFollow(code) ? ' on' : '') + '" data-star-toggle="' + esc(code) + '">' + (isFollow(code) ? '★ 已关注' : '☆ 加入我的看板') + '</button>'
      + '<button class="btn" data-share="' + esc(code) + '">↗ 生成分享卡</button>'
      + '<button class="btn" data-back>‹ 返回列表</button>'
      + '</div>' + lensReport(r, q);
    $('drawerMask').classList.add('open');
    $('drawer').classList.add('open');
    // 图表 + 实时价（抽屉展开后容器才有宽度）
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        drawLensChart(r);
        refreshLensLive(code);
        hydrateInsights();
      });
    });
  }
  /* 池外标的（如「宇通客车」）：没有三态/六派，但照样给实时报价 + 前复权日K，
   * 避免用户为看一根 K 线再跳去别的软件。参考 Vibe-Research「概览直接看 K 线」。 */
  function openLightLens(code) {
    var name = SUGGEST_NAMES[code] || code;
    $('drawerTitle').innerHTML = '<b>' + esc(name) + '</b> <span class="cat">' + esc(code) + '</span> '
      + '<span class="pill unk">池外标的</span>';
    $('drawerBody').innerHTML = '<div class="notice">该标的<b>未纳入 158 只快照池</b>，因此没有三态 / 六派结论'
      + '（需 DATA 再生脚本纳入后才有，缺口如实标注）。下面提供多源实时报价与前复权日K，'
      + '可直接在站内看盘；<b>不构成投资建议</b>。</div>'
      + '<div class="kpis" id="lightKpis"></div>'
      + '<div id="lensChart" class="chart-box" style="height:320px;margin-top:12px"></div>'
      + '<div class="hint">前复权日K（红涨绿跌）+ MA5 / MA20 + 成交量，Canvas 零依赖；鼠标悬停看当日开高低收。</div>'
      + sec(1, '来源与口径', '', '<div class="src">实时行情：东财 / 腾讯 / 新浪三源降级；日K：东财 / 新浪。'
        + '本页为公开客观行情整理，<b>不构成投资建议，不预示未来收益</b>。</div>');
    $('drawerMask').classList.add('open');
    $('drawer').classList.add('open');
    DS.getTodayQuotes([code]).then(function (out) {
      var q = out && out.map ? out.map[code] : null; if (!q) return;
      QUOTES[code] = q;
      var el = $('lightKpis');
      if (el) el.innerHTML = kpi('最新价', q.price != null ? fmt(q.price, 2) : '—', '实时 · ' + (q.source || ''))
        + kpi('今日', '<span class="' + signCls(q.chg) + '">' + pct(q.chg) + '</span>', '实时');
    }).catch(function () {});
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { drawSeriesChart('lensChart', { code: code, series: [] }); });
    });
  }
  function hideDrawer() {
    $('drawerMask').classList.remove('open');
    $('drawer').classList.remove('open');
  }
  function closeDrawer() { hideDrawer(); }   /* 不再改写 URL，避免破坏分享深链 */
  function lensReport(r, q) {
    var e2 = r.e2 || {};
    var bull = bullCount(r);
    var ev = (e2.evidence && Array.isArray(e2.evidence)) ? e2.evidence : [];
    var topEv = ev.length ? ev[0].txt || ev[0] : (r.newsMain && r.newsMain.read ? r.newsMain.read : '');
    var days = e2.stateDays != null ? e2.stateDays : '—';

    var h = '';
    // 00 结论速览
    h += sec(0, '结论速览', '', '<div class="kpis">'
      + kpi('三态', stateDated(r, true), '阶段判断')
      + kpi('六派共振', bull + '/6 看启动', '看多票数')
      + kpi('已持续', days + ' 天', '当前态')
      + '<div class="kpi" id="lensDayKpi"><div class="l">今日</div><div class="v">' + (q.chg != null ? '<span class="' + signCls(q.chg) + '">' + pct(q.chg) + '</span>' : '<span class="mut">—</span>') + '</div><div class="s">' + (q.chg != null ? '实时' : '快照无当日') + '</div></div>'
      + '</div>' + (topEv ? '<div class="notice" style="background:#eef4fb;border-color:#cfe2f6;color:#1d4e86">' + esc(topEv) + '</div>' : '')
      + insightBlock(r, q));

    // 01 前世今生（状态脉络 + 当前位置）
    h += sec(1, '前世今生', '三态切换脉络 · 快照', historyTimeline(r) + positionBar(r));

    // 02 价格区间 + 图
    h += sec(2, '价格区间表现', '四窗口区间涨跌（快照）', '<div class="kpis">'
      + kpi('近5日', '<span class="mut">' + pct(r.pct && r.pct.w5) + '</span>', '快照·不含当日')
      + kpi('近20日', '<span class="mut">' + pct(r.pct && r.pct.w20) + '</span>', '快照')
      + kpi('近60日', '<span class="mut">' + pct(r.pct && r.pct.w60) + '</span>', '快照')
      + kpi('近250日', '<span class="mut">' + pct(r.pct && r.pct.w250) + '</span>', '快照')
      + kpi('总市值', isNum(r.mcap) ? fmt(r.mcap, 1) + '亿' : '—', typeLabel(r))
      + '</div>'
      + '<div id="lensChart" class="chart-box" style="height:280px;margin-top:12px"></div>'
      + '<div class="hint">前复权日K 蜡烛图（红涨绿跌）+ MA5 / MA20 + 成交量，Canvas 零依赖直接绘制；'
      + '鼠标悬停看当日开高低收。多源日K 均失败时回退快照归一化净值折线（今日=100，非逐日K线）。'
      + '仅反映历史走势，不预示未来。</div>'
      + anchorCards(r));

    // 03 六派详解（每派原文依据 + 决定性证据 Top3）
    h += sec(3, '六派信号详解', '结构 / 量价 / 资金 / 情绪 / 配置 / 舆情 · 每派均带判断日期',
      sixTags(r) + '<div style="height:10px"></div>' + sixEvidence(r)
      + '<details class="st-details"><summary>六派各自判断的时间与启动起点（点开 / 收起）</summary>'
      + sixTimingHtml(r, true) + '</details>');

    // 04 舆情与主题（含代表资讯 + 关联标的 / RRG）
    var themes = Array.isArray(r.themes) ? r.themes : [], tmap = {};
    themeList().forEach(function (t) { tmap[t.key] = t.name; });
    var nm = r.newsMain;
    h += sec(4, '舆情、主题与关联', '资讯密度 / 代表资讯 / 关联标的',
      (themes.length ? '<div class="six">' + themes.map(function (t) { return '<span class="tag mid">' + esc(tmap[t] || t) + '</span>'; }).join('') + '</div>' : '<div class="mut">无显著主题标签</div>')
      + (nm && nm.name ? '<div class="notice">有效激增：' + esc(nm.name) + '（密度 ' + fmt((nm.surge || 0) * 100, 0) + '%）' + (nm.read ? '<br/>' + esc(String(nm.read).slice(0, 220)) : '') + '</div>' : '')
      + newsLinksHtml(r)
      + '<div class="section-title" style="margin:14px 0 8px"><h2 style="font-size:14px">关联标的 / 同类对比 / RRG</h2></div>'
      + etfCompareHtml(r));

    // 05 监控清单（客观核对项，不含任何仓位/买卖指令）
    var basis = e2.basis || e2.note || '';
    h += sec(5, '监控清单', '客观核对项 · 非建议', monitorList(r)
      + (basis ? '<div class="hint">快照口径：' + esc(basis) + '</div>' : ''));

    // 06 来源
    var meta = DS.meta() || {};
    h += sec(6, '来源与口径', '', '<div class="src">数据：同花顺 iFinD 再生（三态截至 ' + esc(asOfClean(meta)) + '）。实时行情：东财/腾讯/新浪三源降级。本页为客观历史快照与公开数据整理，<b>不构成投资建议，不预示未来收益</b>。</div>');
    h += sec(7, '白话词典', '看得懂 · 可核对', '<div class="glossary"><details open><summary>名词解释（点开 / 收起）</summary>'
      + '<p><b>三态</b>：阶段的判断，不是涨跌预测；<b>六派</b>：六个维度各自投方向票，✗ 不代表看跌。</p>'
      + '<p><b>判断日期</b>：结论依据数据的截至日，距今越久越可能失效；<b>此后表现 / 命中率</b>为客观历史统计，样本有限，不预示未来。</p>'
      + '<p><b>数据缺口</b>：无财报盈利质量 / 同行估值 / 全球对比字段，缺口如实标注，不以零代替。</p>'
      + '</details></div>');
    return h;
  }
  function sec(no, t, d, inner) {
    return '<div class="lens-sec"><div class="lh"><span class="no">' + no + '</span><h3>' + esc(t) + '</h3>' + (d ? '<span class="d">' + esc(d) + '</span>' : '') + '</div>' + inner + '</div>';
  }
  function initChart(el) {
    if (typeof echarts === 'undefined') return null;
    try { var old = echarts.getInstanceByDom(el); if (old) old.dispose(); } catch (e) {}
    var c = echarts.init(el);
    if (window.ResizeObserver) { try { var ro = new ResizeObserver(function () { try { c.resize(); } catch (e2) {} }); ro.observe(el); } catch (e3) {} }
    requestAnimationFrame(function () { requestAnimationFrame(function () { try { c.resize(); } catch (e4) {} }); });
    return c;
  }
  /* 价格全景：只在前复权日K 到位时画真蜡烛 K 线。
   * 多源全失败时明确标「这不是 K 线」，绝不把快照 5 锚点连线伪装成 K 线。 */
  function drawSeriesChart(elId, r) {
    var el = $(elId); if (!el) return;
    el.innerHTML = '<div class="kline-loading"><span class="spin"></span>正在获取前复权日K（离线静态 → 东财 → 腾讯 → 新浪，约数秒内）…<br><span class="cat">这是真实请求，并非伪造进度；任一源成功即画真 K 线，全部失败会明确标「非 K 线」。</span></div>';
    if (!r || !r.code || !DS.getKline) return;
    klineFor(r.code).then(function (k) {
      var cur = $(elId); if (!cur) return;
      if (k && k.bars && k.bars.length > 1) {
        drawCanvasChart(cur, {
          bars: k.bars, source: k.source, showLast: 120, bands: true,
          notice: '真 · 前复权日K ｜ 最近 ' + Math.min(120, k.bars.length) + ' / ' + k.bars.length
            + ' 根 · 来源 ' + esc(k.source || '—') + ' · 红涨绿跌 · MA5 / MA20 · 成交量'
            + ' · 背景三态带＝逐日重算（蓝启动/灰盘整/橙走完）'
        });
        return;
      }
      cur.innerHTML = '<div class="kline-fail"><b>前复权日K 暂不可用</b>'
        + '<div>已尝试：离线静态 kline.js / 东财 push2his / 东财 push2 / 腾讯 fqkline / 新浪（整体 ≤9 秒上限）。'
        + '下方仅为快照 5 个锚点的归一化净值连线，<b>不是 K 线、不是逐日行情</b>；'
        + '请检查网络或在交易时段重试，也可运行 tools/regen_offline.py 生成离线日K 后重新发布。</div></div>';
      var s = (r && Array.isArray(r.series)) ? r.series : [];
      if (s.length) {
        var box = document.createElement('div'); box.className = 'kline-fallback';
        cur.appendChild(box);
        drawCanvasChart(box, { series: s, source: '快照锚点' });
      }
    }).catch(function () {
      var cur = $(elId); if (!cur) return;
      cur.innerHTML = '<div class="kline-fail"><b>日K 全部源均未取到</b>'
        + '<div>本页其余快照数据仍可查看；图表位置不显示任何伪装成 K 线的折线。</div></div>';
    });
  }
  function drawLensChart(r) { drawSeriesChart('lensChart', r); }
  function drawHistoryChart(code) { var r = DS.snapshot(code); if (r) drawSeriesChart('histChart', r); }
  function refreshLensLive(code) {
    DS.getQuoteSingle(code).then(function (q) {
      if (!q) return;
      QUOTES[code] = q;
      updateStateBanner(q.source, Date.now());
      var cell = $('lensDayKpi');
      if (cell) cell.innerHTML = '<div class="l">今日</div><div class="v"><span class="' + signCls(q.chg) + '">' + pct(q.chg) + '</span></div><div class="s">实时 · ' + (q.source || '') + '</div>';
    }).catch(function () {});
  }

  /* ---------- 代表资讯 / ETF 关联（透镜与前世今生复用） ---------- */
  function newsLinksHtml(r) {
    var items = Array.isArray(r.newsItems) ? r.newsItems : [], links = [];
    items.forEach(function (n) {
      (Array.isArray(n.top) ? n.top : []).forEach(function (x) {
        var u = safeUrl(x.u);
        if (u) links.push({ d: x.d, t: x.t, u: u });
      });
    });
    if (!links.length) return '';
    return '<div class="news-links"><div class="lb">代表资讯（快照留存 · 点击打开原文）</div>'
      + links.slice(0, 6).map(function (x) {
        return '<a href="' + esc(x.u) + '" target="_blank" rel="noopener noreferrer">'
          + esc(x.d || '') + ' · ' + esc(x.t || '') + '</a>';
      }).join('') + '</div>';
  }
  function etfCompareHtml(r) {
    var rows = [];
    function add(l, v) { if (v != null && v !== '') rows.push('<div class="evi-row"><span class="p">' + l + '</span><span>' + esc(v) + '</span></div>'); }
    if (r.etfLink) add('关联 ETF', (r.etfLinkName || '') + '（' + r.etfLink + '）');
    if (r.index) add('跟踪指数', r.index);
    if (r.fee != null) add('管理费率', fmt(Number(r.fee), 2) + '%');
    if (r.size != null) add('规模', fmt(Number(r.size), 1) + ' 亿');
    if (r.rrg) add('RRG 象限', quadOf(r) + '（相对强度 ' + fmt(r.rrg.x, 1) + ' / 动量 ' + fmt(r.rrg.y, 1) + '）');
    if (Array.isArray(r.alts) && r.alts.length) {
      var alts = r.alts.slice(0, 4).map(function (a) {
        if (typeof a === 'string') return esc(a);
        return esc(a.name || a.code || '') + (a.fee != null ? '（费率 ' + fmt(Number(a.fee), 2) + '%）' : '');
      }).join('、');
      if (alts) add('同类备选', alts);
    }
    if (r.fundLabel) add('资金口径', r.fundLabel + (r.fundProxy ? '（代理值）' : ''));
    return rows.length ? '<div class="evi">' + rows.join('') + '</div>' : '<div class="mut">快照未记录关联标的</div>';
  }

  /* ---------- 动态分享海报（Canvas 2× + 本地 qrcode.js） ----------
   * 深链：?ref=VID&focus=CODE#/lens?code=CODE —— guard.js 仍能从 location.search 捕获 ref，
   * 新版自身从 hash 的 code 打开透镜，接收端展示「XX 分享给你」。 */
  var POSTER_URL = '', POSTER_CODE = '', REF_FROM = '';
  function shareDeepLink(code) {
    var u = window.AB_USER || {}, parts = [], base = location.origin + location.pathname;
    var sc = ''; try { sc = new URLSearchParams(location.search).get('sharecode') || ''; } catch (e) {}
    if (sc) parts.push('sharecode=' + encodeURIComponent(sc));
    if (u.vid) parts.push('ref=' + encodeURIComponent(u.vid));
    if (code) parts.push('focus=' + encodeURIComponent(code));
    return base + (parts.length ? '?' + parts.join('&') : '')
      + '#/lens?code=' + encodeURIComponent(code || '');
  }
  function loadQR() {
    if (window.qrcode) return Promise.resolve(window.qrcode);
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = 'qrcode.js?v=20261113e';
      s.onload = function () { window.qrcode ? res(window.qrcode) : rej(new Error('qrcode 未就绪')); };
      s.onerror = function () { rej(new Error('二维码组件加载失败')); };
      document.head.appendChild(s);
    });
  }
  function drawQR(c, url, x, y, size) {
    if (!window.qrcode) return false;
    try {
      var qr = window.qrcode(0, 'M');
      qr.addData(url); qr.make();
      var n = qr.getModuleCount(), cell = size / n, pad = 10;
      c.fillStyle = '#ffffff'; c.fillRect(x - pad, y - pad, size + pad * 2, size + pad * 2);
      c.fillStyle = '#111827';
      for (var row = 0; row < n; row++) {
        for (var col = 0; col < n; col++) {
          if (qr.isDark(row, col)) c.fillRect(x + col * cell, y + row * cell, Math.ceil(cell), Math.ceil(cell));
        }
      }
      return true;
    } catch (e) { return false; }
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
  }
  function wrapText(c, txt, x, y, maxW, lh, maxLines) {
    var line = '', lines = [], s = String(txt || '');
    for (var i = 0; i < s.length; i++) {
      var test = line + s[i];
      if (c.measureText(test).width > maxW && line) { lines.push(line); line = s[i]; if (lines.length >= maxLines) break; }
      else line = test;
    }
    if (line && lines.length < maxLines) lines.push(line);
    lines.slice(0, maxLines).forEach(function (l, i) { c.fillText(l, x, y + i * lh); });
    return lines.length * lh;
  }
  function posterBase(c, W, H, title, sub) {
    var g = c.createLinearGradient(0, 0, W, 230);
    g.addColorStop(0, '#2563eb'); g.addColorStop(.55, '#5b45d8'); g.addColorStop(1, '#7c3aed');
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);
    c.fillStyle = g; c.fillRect(0, 0, W, 230);
    c.fillStyle = 'rgba(255,255,255,.14)'; c.beginPath(); c.arc(W - 40, 24, 150, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#ffffff'; c.font = '700 42px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText('三态看盘', 50, 92);
    c.font = '500 20px "PingFang SC","Microsoft YaHei",sans-serif'; c.fillStyle = 'rgba(255,255,255,.9)';
    c.fillText('用三态看懂 A 股处在 启动 · 盘整 · 走完', 50, 130);
    c.font = '400 17px "PingFang SC","Microsoft YaHei",sans-serif'; c.fillStyle = 'rgba(255,255,255,.72)';
    c.fillText(sub || ('数据截至 ' + asOfClean(DS.meta())), 50, 168);
    c.font = '700 24px "PingFang SC","Microsoft YaHei",sans-serif'; c.fillStyle = '#ffffff';
    c.fillText(title, 50, 210);
  }
  function posterFoot(c, W, H, url) {
    var y = H - 260;
    c.fillStyle = '#f7f9ff'; c.fillRect(0, y - 22, W, 282);
    c.fillStyle = '#98a2b3'; c.font = '400 17px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText('扫码看这只标的的三态与六派依据', 50, y + 14);
    c.fillText('长按识别 / 保存到相册再分享', 50, y + 40);
    c.fillStyle = '#5b6478'; c.font = '400 15px "PingFang SC","Microsoft YaHei",sans-serif';
    wrapText(c, '本卡为客观历史快照与公开数据整理，不构成投资建议，不预示未来收益。三态为阶段判断，与涨跌无必然关系。',
      50, y + 74, 370, 23, 3);
    var qrSize = 176;                 // >=100px，保证手机可识别（GitHub 实践）
    drawQR(c, url, W - qrSize - 56, y + 8, qrSize);
    c.fillStyle = '#111827'; c.font = '600 16px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText('三态看盘 · 每日信号', 50, H - 24);
  }
  function drawPosterCard(cv, r, url) {
    var c = cv.getContext('2d'); if (!c) return;
    var W = cv.width, H = cv.height;
    posterBase(c, W, H, '单标的分享卡', (r.asOf || ('数据截至 ' + asOfClean(DS.meta()))));
    var e2 = r.e2 || {}, p = r.pct || {}, q = QUOTES[r.code] || {};
    // 主卡
    c.fillStyle = '#ffffff'; rr(c, 40, 258, W - 80, 566, 22); c.fill();
    c.strokeStyle = '#e3e8f2'; c.lineWidth = 2; c.stroke();
    c.fillStyle = '#111827'; c.font = '700 46px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText(String(r.name || '').slice(0, 12), 72, 326);
    c.fillStyle = '#98a2b3'; c.font = '400 20px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText(String(r.code || '') + ' · ' + typeLabel(r) + ' · ' + String(r.ind || '—'), 72, 360);
    // 三态徽标（中性三色，不绑红绿）
    var col = r.state === '启动' ? '#1d4ed8' : (r.state === '盘整' ? '#667085' : '#b45309');
    c.fillStyle = col; rr(c, 72, 384, 216, 66, 14); c.fill();
    c.fillStyle = '#ffffff'; c.font = '700 30px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText((r.state === '启动' ? '▲ ' : r.state === '盘整' ? '— ' : '▼ ') + (r.state || '—'), 94, 429);
    c.fillStyle = '#111827'; c.font = '700 28px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText(bullCount(r) + '/6 派看启动', 312, 427);
    c.fillStyle = '#98a2b3'; c.font = '400 17px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText('阶段判断 · 非涨跌建议', 72, 478);
    // 四窗口
    var wins = [['近5日', p.w5], ['近20日', p.w20], ['近60日', p.w60], ['近250日', p.w250]];
    wins.forEach(function (w, i) {
      var x = 72 + i * 155;
      c.fillStyle = '#f7f9ff'; rr(c, x, 500, 142, 96, 12); c.fill();
      c.fillStyle = '#98a2b3'; c.font = '400 17px "PingFang SC","Microsoft YaHei",sans-serif';
      c.fillText(w[0], x + 14, 528);
      c.fillStyle = '#111827'; c.font = '700 25px "PingFang SC","Microsoft YaHei",sans-serif';
      c.fillText(pct(w[1]), x + 14, 568);
    });
    // 今日（如有）
    c.fillStyle = '#5b6478'; c.font = '400 18px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText('今日（实时）：' + (q.chg != null ? pct(q.chg) : '实时源暂不可用 · 快照不含当日'), 72, 630);
    // 客观历史统计
    c.fillStyle = '#111827'; c.font = '700 20px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText('客观历史统计', 72, 674);
    c.fillStyle = '#5b6478'; c.font = '400 17px "PingFang SC","Microsoft YaHei",sans-serif';
    wrapText(c, (e2.histStat && e2.histStat.txt) || '相似形态样本不足，不做概率统计。', 72, 704, W - 160, 25, 2);
    // 决定性证据
    var ev = Array.isArray(e2.evidence) ? e2.evidence : [];
    if (ev.length) {
      c.fillStyle = '#111827'; c.font = '700 20px "PingFang SC","Microsoft YaHei",sans-serif';
      c.fillText('决定性证据', 72, 770);
      c.fillStyle = '#5b6478'; c.font = '400 17px "PingFang SC","Microsoft YaHei",sans-serif';
      wrapText(c, (ev[0].p ? ev[0].p + '：' : '') + (ev[0].txt || ''), 72, 798, W - 160, 24, 1);
    }
    // 情谊文案
    if (REF_FROM) {
      c.fillStyle = '#7c3aed'; c.font = '600 20px "PingFang SC","Microsoft YaHei",sans-serif';
      c.fillText('好友 ' + String(REF_FROM).slice(0, 12) + ' 分享给你 · 一起用三态看盘', 50, 862);
    }
    posterFoot(c, W, H, url);
  }
  function drawPosterBoard(cv, url) {
    var c = cv.getContext('2d'); if (!c) return;
    var W = cv.width, H = cv.height;
    posterBase(c, W, H, '今日信号分享卡', '启动 + 舆情激增 · 数据截至 ' + asOfClean(DS.meta()));
    var list = DS.allRecords().slice().sort(function (a, b) {
      var sa = (a.state === '启动' ? 2 : 0) + ((a.newsMain && a.newsMain.surge) || 0) + bullCount(a) / 10;
      var sb = (b.state === '启动' ? 2 : 0) + ((b.newsMain && b.newsMain.surge) || 0) + bullCount(b) / 10;
      return sb - sa;
    }).slice(0, 6);
    c.fillStyle = '#ffffff'; rr(c, 40, 258, W - 80, 566, 22); c.fill();
    c.strokeStyle = '#e3e8f2'; c.lineWidth = 2; c.stroke();
    c.fillStyle = '#111827'; c.font = '700 28px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText('今日重点 · 一屏读懂', 72, 310);
    list.forEach(function (r, i) {
      var y = 340 + i * 76;
      c.fillStyle = i % 2 ? '#fbfcff' : '#f7f9ff'; rr(c, 62, y, W - 124, 66, 10); c.fill();
      var col = r.state === '启动' ? '#1d4ed8' : (r.state === '盘整' ? '#667085' : '#b45309');
      c.fillStyle = col; rr(c, 74, y + 16, 96, 34, 8); c.fill();
      c.fillStyle = '#ffffff'; c.font = '700 17px "PingFang SC","Microsoft YaHei",sans-serif';
      c.fillText((r.state === '启动' ? '▲' : r.state === '盘整' ? '—' : '▼') + r.state, 86, y + 40);
      c.fillStyle = '#111827'; c.font = '700 24px "PingFang SC","Microsoft YaHei",sans-serif';
      c.fillText(String(r.name || '').slice(0, 8), 188, y + 41);
      c.fillStyle = '#5b6478'; c.font = '400 18px "PingFang SC","Microsoft YaHei",sans-serif';
      c.fillText(bullCount(r) + '/6 · 近5日 ' + pct(r.pct && r.pct.w5), W - 300, y + 41);
    });
    c.fillStyle = '#98a2b3'; c.font = '400 17px "PingFang SC","Microsoft YaHei",sans-serif';
    c.fillText('按 三态 / 六派共振 / 舆情激增 综合排序 · 阶段判断非涨跌建议', 72, 800);
    posterFoot(c, W, H, url);
  }
  function renderPoster() {
    var cv = $('posterCanvas'); if (!cv || !cv.getContext) return;
    try {
      var r = POSTER_CODE ? DS.snapshot(POSTER_CODE) : null;
      if (POSTER_CODE && r) drawPosterCard(cv, r, POSTER_URL);
      else drawPosterBoard(cv, POSTER_URL);
    } catch (e) {
      var hint = $('posterHint'); if (hint) hint.textContent = '海报绘制失败：' + (e && e.message ? e.message : '未知') + '，可直接复制深链分享';
    }
  }
  function openPoster(code) {
    var modal = $('posterModal'), mask = $('posterMask'); if (!modal || !mask) return;
    POSTER_CODE = code || '';
    POSTER_URL = shareDeepLink(POSTER_CODE);
    var t = $('posterTitle'); if (t) t.textContent = POSTER_CODE ? '单标的分享卡' : '今日信号分享卡';
    var hint = $('posterHint'); if (hint) hint.textContent = '长按图片可保存 · 二维码指向该标的深链';
    modal.classList.add('open'); mask.classList.add('open');
    renderPoster();                                  // 先出不依赖网络的版本
    loadQR().then(function () { renderPoster(); }).catch(function () {});   // 二维码就绪后重绘
  }
  function closePoster() {
    var modal = $('posterModal'), mask = $('posterMask');
    if (modal) modal.classList.remove('open');
    if (mask) mask.classList.remove('open');
  }
  function bindPoster() {
    function on(id, fn) { var el = $(id); if (el) el.addEventListener('click', fn); }
    on('posterClose', closePoster);
    on('posterMask', closePoster);
    on('posterCopy', function () {
      copyText(POSTER_URL);
      var b = $('posterCopy'), old = b ? b.textContent : '';
      if (b) { b.textContent = '✓ 深链已复制'; setTimeout(function () { b.textContent = old; }, 1800); }
    });
    on('posterDownload', function () {
      var cv = $('posterCanvas'); if (!cv) return;
      try {
        var a = document.createElement('a');
        a.download = (POSTER_CODE ? '三态看盘-' + POSTER_CODE : '三态看盘-今日信号') + '.png';
        a.href = cv.toDataURL('image/png');
        document.body.appendChild(a); a.click();
        if (a.parentNode) a.parentNode.removeChild(a);
      } catch (e) {
        var hint = $('posterHint'); if (hint) hint.textContent = '当前环境不支持导出，可长按画布保存或复制深链';
      }
    });
  }

  /* ---------- 任意标的即时查询（不在 158 只快照池也能看实时价） ---------- */
  function quickLookup(bare) {
    var res = $('searchResults'); if (!res) return;
    var x = DS.marketOf ? DS.marketOf(bare) : { bare: bare, m: 0 };
    var full = x.bare + (x.m === 1 ? '.SH' : '.SZ');
    res.innerHTML = '<div class="r mut">正在查询 ' + esc(bare) + ' 实时行情…</div>';
    res.classList.add('open');
    DS.getTodayQuotes([full]).then(function (out) {
      var q = out && out.map ? out.map[full] : null;
      if (!q) { res.innerHTML = '<div class="r mut">' + esc(bare) + ' 未纳入 158 只快照池，且实时行情暂不可用（交易时段重试）。</div>'; return; }
      QUOTES[full] = q;
      res.innerHTML = '<div class="r"><span><b>' + esc(bare) + '</b> <span class="cat">' + esc(full)
        + ' · 仅实时报价，未纳入快照池</span></span><span class="' + signCls(q.chg) + '">'
        + (q.chg != null ? pct(q.chg) : '—') + '</span></div>'
        + '<div class="r mut" style="font-size:11px">三态 / 六派结论需 iFinD 快照再生后才有；当前仅展示多源实时价格。</div>';
    }).catch(function () { res.innerHTML = '<div class="r mut">实时源暂不可用，请稍后重试。</div>'; });
  }

  // ---------- 事件绑定（全局委托：动态生成的行/成分股永远可点） ----------
  function bindView(path) {
    bindInvite();
    if (path === '/all') { renderAllHead(); renderAllBody(); }
    if (path === '/sector') renderSectorBody();
    if (path === '/rrg') { renderRrgList(); drawRrgChart(); }
    if (path === '/history') drawHistoryChart(ACTIVE_CODE);
  }

  function closeSearch() {
    var r = $('searchResults'), i = $('searchInput');
    if (r) r.classList.remove('open');
    if (i) i.value = '';
  }
  function doStar(el) {
    var code = el.getAttribute('data-code') || el.getAttribute('data-star-toggle');
    if (!code) return;
    var list = toggleFollow(code);
    if (el.classList) el.classList.toggle('on', isFollow(code));
    if (el.textContent !== undefined && /^[★☆]$/.test(String(el.textContent).trim())) el.textContent = isFollow(code) ? '★' : '☆';
    else el.innerHTML = isFollow(code) ? '★ 已关注' : '☆ 加入我的看板';
    if (list.length === 1) fireValueMoment();
  }
  function sortAllBy(k) {
    if (SORT.key === k) SORT.dir *= -1;
    else { SORT.key = k; SORT.dir = (k === 'name' || k === 'type' || k === 'state') ? 1 : -1; }
    renderAllHead(); renderAllBody();
  }
  function applyChip(ch) {
    var g = ch.getAttribute('data-group'), v = ch.getAttribute('data-val');
    FILTER[g] = v;
    document.querySelectorAll('.fchip[data-group="' + g + '"]').forEach(function (x) { x.classList.remove('active'); });
    ch.classList.add('active');
    renderAllBody();
  }
  function toggleInd(g) {
    if (OPEN_IND[g]) delete OPEN_IND[g]; else OPEN_IND[g] = 1;
    renderSectorBody();
  }
  function sortSectorBy(k) {
    if (SEC_SORT.key === k) SEC_SORT.dir *= -1;
    else { SEC_SORT.key = k; SEC_SORT.dir = (k === 'name') ? 1 : -1; }
    renderSectorBody();
  }
  function sortMembers(g, k) {
    var s = MEM_SORT[g] || { key: 'day', dir: -1 };
    if (s.key === k) s.dir *= -1; else { s.key = k; s.dir = (k === 'name') ? 1 : -1; }
    MEM_SORT[g] = s;
    renderSectorBody();
  }
  function bindGlobal() {
    document.addEventListener('click', function (e) {
      var t = e.target;
      // 分享海报（优先于 data-open：表格行内的「分享」小按钮不应触发打开透镜）
      var sh = closest(t, '[data-share]');
      if (sh) { openPoster(sh.getAttribute('data-share') || ''); return; }
      // 三态时间：点区间展开/收起六派判断时点（必须先于 data-open，避免同时打开透镜）
      var stt = closest(t, '[data-sttime]');
      if (stt) {
        var sc = stt.getAttribute('data-sttime');
        if (sc) { STTIME_OPEN[sc] = !STTIME_OPEN[sc]; renderAllBody(); hydrateInsights(); }
        return;
      }
      // RRG 象限选择 / 舆情排序 tab / 首页主题速览 / 任意标的即时查询
      var qd = closest(t, '[data-quad]');
      if (qd) {
        RRG_SEL = qd.getAttribute('data-quad');
        document.querySelectorAll('.quad-card').forEach(function (x) { x.classList.toggle('sel', x.getAttribute('data-quad') === RRG_SEL); });
        renderRrgList(); return;
      }
      var nt = closest(t, '[data-ntab]');
      if (nt) { NEWS_SORT = nt.getAttribute('data-ntab'); renderPath('/news'); return; }
      var nth = closest(t, '[data-ntheme]');
      if (nth) { navigate('/news'); return; }
      var qk = closest(t, '[data-quick]');
      if (qk) { quickLookup(qk.getAttribute('data-quick')); return; }
      var star = closest(t, '.row-star');
      if (star) { doStar(star); return; }
      var stg = closest(t, '[data-star-toggle]');
      if (stg) { doStar(stg); return; }
      var hs = closest(t, '[data-history]');
      if (hs) { ACTIVE_CODE = hs.getAttribute('data-history'); navigate('/history?code=' + encodeURIComponent(ACTIVE_CODE)); return; }
      var ln = closest(t, '[data-lens]');
      if (ln) { ACTIVE_CODE = ln.getAttribute('data-lens'); navigate('/lens?code=' + encodeURIComponent(ACTIVE_CODE)); return; }
      var op = closest(t, '[data-open]');
      if (op) {
        var code = op.getAttribute('data-open');
        if (!code) return;
        ACTIVE_CODE = code; closeSearch();
        navigate('/lens?code=' + encodeURIComponent(code));
        return;
      }
      var ind = closest(t, '[data-indtoggle]');
      if (ind) { toggleInd(ind.getAttribute('data-indtoggle')); return; }
      var thA = closest(t, 'th[data-sort]'); if (thA) { sortAllBy(thA.getAttribute('data-sort')); return; }
      var thS = closest(t, 'th[data-ssort]'); if (thS) { sortSectorBy(thS.getAttribute('data-ssort')); return; }
      var thM = closest(t, 'th[data-msort]'); if (thM) { sortMembers(thM.getAttribute('data-mg'), thM.getAttribute('data-msort')); return; }
      var ch = closest(t, '.fchip'); if (ch) { applyChip(ch); return; }
      var bk = closest(t, '[data-back]');
      if (bk) { location.hash = (lastPath && lastPath !== '/history' && lastPath !== '/picker') ? lastPath : '/'; return; }
    });
    document.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'surgeOnly') { FILTER.surge = !!e.target.checked; renderAllBody(); }
    });
  }

  // 搜索
  function bindSearch() {
    var inp = $('searchInput'), res = $('searchResults');
    var timer = null, seq = 0;
    inp.addEventListener('input', function () {
      var q = inp.value.trim().toLowerCase();
      if (!q) { res.classList.remove('open'); return; }
      var recs = DS.allRecords().filter(function (r) {
        return (r.name && r.name.toLowerCase().indexOf(q) >= 0) || (r.code && r.code.toLowerCase().indexOf(q) >= 0) || (r.ind && r.ind.toLowerCase().indexOf(q) >= 0);
      }).slice(0, 12);
      var html = recs.map(function (r) {
        return '<div class="r" data-open="' + esc(r.code) + '"><span>' + esc(r.name) + ' <span class="cat">' + esc(r.code) + '</span></span><span class="mut">' + typeLabel(r) + '</span></div>';
      }).join('');
      if (!recs.length && /^\d{6}$/.test(q)) {
        html = '<div class="r" data-quick="' + esc(q) + '" style="cursor:pointer">' + esc(q)
          + ' 未纳入快照池 · <b style="color:var(--blue-d)">点此查询实时行情 ›</b></div>';
      }
      var mySeq = ++seq;
      res.innerHTML = html || '<div class="r mut">本地快照池无匹配 · 正在检索全 A 股代码表…</div>';
      res.classList.add('open');
      /* 中文名 / 拼音 / 任意 A 股在线联想：参考 1Skip/stock-analyzer 全量名称索引 +
       * qitongw92/stock_analysis 精确优先模糊补充。池外标的点开可看实时价 + K 线。 */
      if (DS.suggest) {
        clearTimeout(timer);
        timer = setTimeout(function () {
          var kw = inp.value.trim();
          DS.suggest(kw).then(function (list) {
            if (mySeq !== seq) return;
            list = (list || []).filter(function (x) { return x && x.code && !DS.snapshot(x.code); }).slice(0, 8);
            if (!list.length) {
              if (!html) res.innerHTML = '<div class="r mut">未找到「' + esc(kw) + '」；可检查名称，或直接输入 6 位代码查询实时行情。</div>';
              return;
            }
            var extra = '<div class="r srch-group">全 A 股在线匹配 · 未纳入快照池（点开看实时价 + K 线）</div>'
              + list.map(function (x) {
                SUGGEST_NAMES[x.code] = x.name;
                return '<div class="r" data-open="' + esc(x.code) + '" style="cursor:pointer"><span><b>' + esc(x.name)
                  + '</b> <span class="cat">' + esc(x.code) + '</span></span><span class="mut">池外 · K 线 ›</span></div>';
              }).join('');
            res.innerHTML = (html || '') + extra;
            res.classList.add('open');
          }).catch(function () {});
        }, 220);
      }
    });
    document.addEventListener('click', function (e) {
      if (!e.target || !e.target.closest) return;
      if (!e.target.closest('#search')) res.classList.remove('open');
    });
  }

  // 抽屉关闭
  function bindDrawer() {
    $('drawerClose').addEventListener('click', function () { location.hash = lastPath || '/'; });
    $('drawerMask').addEventListener('click', function () { location.hash = lastPath || '/'; });
  }

  // 刷新按钮
  function bindRefresh() {
    function go() {
      var codes = DS.allRecords().map(function (r) { return r.code; });
      loadQuotes(codes, true).then(function () {
        var p = currentRoute().path;
        if (p === '/all') renderAllBody();
        else renderPath(p);
      });
    }
    $('refreshBtn').addEventListener('click', go);
    $('stateRefresh').addEventListener('click', go);
  }

  // ---------- 启动 ----------
  function boot() {
    // guard.js 兼容：暴露刷新钩子（邀请奖励到账 / 授权校验完成时由 guard 回调）
    if (!boot._guardDone) {
      boot._guardDone = true;
      window.AB_UPGRADE = window.AB_UPGRADE || {};
      window.AB_UPGRADE.onLive = refreshTrialUI;
      window.addEventListener('ab:user-ready', refreshTrialUI);
      window.addEventListener('load', refreshTrialUI);
      setTimeout(refreshTrialUI, 600);      // guard 若晚于本脚本注入，补足一次
    }

    // data.js / data-service.js 可能晚于本脚本就绪（预览环境尤其常见）：最多等 ~5s
    if (!window.AB_DATA || !window.AB_DS) {
      boot._wait = (boot._wait || 0) + 1;
      if (boot._wait < 42) { setTimeout(boot, 120); return; }
      $('stateText').textContent = '数据加载失败（data.js / data-service.js 未就绪）';
      return;
    }
    DS = window.AB_DS; DS.init();          // 重建索引，确保快照可用
    if (!boot._bound) {
      boot._bound = true;
      bindSearch(); bindDrawer(); bindRefresh(); bindGlobal(); bindPoster();
    }
    var codes = DS.allRecords().map(function (r) { return r.code; });
    loadQuotes(codes, false);
    window.addEventListener('hashchange', render);
    render();
    refreshTrialUI();
  }
  /* 暴露诊断接口给 selfcheck.js（复用真实三态重算引擎，避免规则二次实现导致漂移） */
  window.AB_DIAG = {
    get DS() { return DS; },
    dailySignals: dailySignals, stateRuns: stateRuns, stateDateInfo: stateDateInfo,
    cachedBars: cachedBars, SIX: SIX, STATE_MAP: STATE_MAP, sixSignals: sixSignals, klineFor: klineFor,
    runSelfCheck: null   // 由 selfcheck.js 注入，boot 完成后调用
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
