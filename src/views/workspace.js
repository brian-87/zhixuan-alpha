'use strict';

import { createDockview, themeAbyss } from '../vendor/dockview.esm.js';
import { drawCandles, disposeCandles } from '../charts.js';
import { clamp, esc, fmtCap, fmtPct, fmtPrice, icon, isNum, tagClass, tone } from '../utils.js';

const LAYOUT_KEY = 'zx_dockview_layout_v1';

let dockApi = null;
let dockHost = null;
let layoutDisp = null;
let resizeObs = null;
let activePanelHosts = {};
let workspaceChartCtrl = null;
let currentCallbacks = {};

function pickDefaultCode(state) {
  if (state.workspaceCode) return state.workspaceCode;
  if (state.watchlist && state.watchlist.length) return state.watchlist[0];
  if (state.overview && state.overview.picks && state.overview.picks.length) return state.overview.picks[0].code;
  if (state.stocks && state.stocks.stocks && state.stocks.stocks.length) return state.stocks.stocks[0].code;
  return '600519';
}

function workspaceCandidateList(state) {
  const seen = new Set();
  const out = [];
  const pushItem = (item, sourceTag) => {
    if (!item || !item.code || seen.has(item.code)) return;
    seen.add(item.code);
    out.push({ ...item, sourceTag });
  };

  if (state.overview && Array.isArray(state.overview.watchlist)) {
    for (const s of state.overview.watchlist) pushItem(s, '自选');
  }
  if (state.overview && Array.isArray(state.overview.picks)) {
    for (const s of state.overview.picks) pushItem(s, '精选');
  }
  if (state.stocks && Array.isArray(state.stocks.stocks)) {
    for (const s of state.stocks.stocks.slice(0, 14)) pushItem(s, '全市场');
  }
  return out.slice(0, 24);
}

function renderWatchPane(el, state) {
  if (!el) return;
  const activeCode = pickDefaultCode(state);
  const items = workspaceCandidateList(state);
  if (!items.length) {
    el.innerHTML = '<div class="ws-empty">暂无自选或市场候选数据</div>';
    return;
  }
  el.innerHTML = '<div class="ws-watch-list">' +
    items.map((item) => {
      const isAct = item.code === activeCode;
      return '<button class="ws-watch-row' + (isAct ? ' active' : '') + '" data-ws-code="' + esc(item.code) + '">' +
        '<div class="ws-w-left"><b>' + esc(item.name || item.code) + '</b><span>' + esc(item.code) + ' · ' + esc(item.sourceTag) + '</span></div>' +
        '<div class="ws-w-right"><b>' + fmtPrice(item.price) + '</b><em class="' + tone(item.pct) + '">' + fmtPct(item.pct) + '</em></div>' +
      '</button>';
    }).join('') +
  '</div>';

  el.querySelectorAll('[data-ws-code]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const code = btn.dataset.wsCode;
      if (code && currentCallbacks.onSelectCode) currentCallbacks.onSelectCode(code);
    });
  });
}

function renderChartPane(el, state) {
  if (!el) return;
  const detail = state.workspaceDetail;
  const code = pickDefaultCode(state);
  if (state.workspaceLoading && (!detail || detail.stock.code !== code)) {
    el.innerHTML = '<div class="ws-empty"><span class="spinner"></span><p>加载 ' + esc(code) + ' K 线数据…</p></div>';
    return;
  }
  if (!detail || !detail.bars || !detail.bars.length) {
    el.innerHTML = '<div class="ws-empty"><p>' + esc(state.workspaceError || '暂无 K 线数据，请点击左侧股票或刷新。') + '</p></div>';
    return;
  }

  const stock = detail.stock;
  const ind = detail.indicators || {};
  const ranges = [[60, '3M'], [120, '6M'], [250, '1Y']].map(([cnt, label]) =>
    '<button class="range-tab' + (state.chartCount === cnt ? ' active' : '') + '" data-ws-range="' + cnt + '">' + label + '</button>'
  ).join('');
  const kMain = state.klineMain || 'MA';
  const kSub = state.klineSub || 'VOL';
  const mains = [['MA', 'MA'], ['BOLL', 'BOLL'], ['NONE', '隐藏']].map(([id, label]) =>
    '<button class="range-tab' + (kMain === id ? ' active' : '') + '" data-ws-main="' + id + '">' + label + '</button>'
  ).join('');
  const subs = [['VOL', 'VOL'], ['MACD', 'MACD'], ['KDJ', 'KDJ'], ['RSI', 'RSI']].map(([id, label]) =>
    '<button class="range-tab' + (kSub === id ? ' active' : '') + '" data-ws-sub="' + id + '">' + label + '</button>'
  ).join('');

  el.innerHTML = '<div class="ws-chart-wrap">' +
    '<div class="ws-chart-bar">' +
      '<div class="ws-chart-stock"><b>' + esc(stock.name) + '</b><span>' + esc(stock.code) + '</span>' +
        '<strong class="mono">' + fmtPrice(stock.price) + '</strong><em class="' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '</em>' +
      '</div>' +
      '<div class="spacer"></div>' +
      '<div class="range-tabs">' + ranges + '</div>' +
      '<div class="range-tabs">' + mains + '</div>' +
      '<div class="range-tabs">' + subs + '</div>' +
    '</div>' +
    '<div class="ws-kline-host" id="wsKlineHost"></div>' +
    '<div class="ws-chart-foot"><span>支撑 ' + fmtPrice(ind.support) + '</span><span>压力 ' + fmtPrice(ind.resistance) + '</span><span>52周分位 ' + (ind.pos52 ?? '--') + '%</span></div>' +
  '</div>';

  const host = el.querySelector('#wsKlineHost');
  if (host) {
    workspaceChartCtrl = drawCandles(host, detail.bars, {
      code: stock.code,
      count: state.chartCount || 120,
      mainIndicator: kMain,
      subIndicator: kSub
    });
  }

  el.querySelectorAll('[data-ws-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cnt = Number(btn.dataset.wsRange) || 120;
      state.chartCount = cnt;
      el.querySelectorAll('[data-ws-range]').forEach((b) => b.classList.toggle('active', Number(b.dataset.wsRange) === cnt));
      workspaceChartCtrl?.setVisibleCount(cnt);
    });
  });

  el.querySelectorAll('[data-ws-main]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.wsMain;
      state.klineMain = id;
      el.querySelectorAll('[data-ws-main]').forEach((b) => b.classList.toggle('active', b.dataset.wsMain === id));
      workspaceChartCtrl?.setMainIndicator(id);
    });
  });

  el.querySelectorAll('[data-ws-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.wsSub;
      state.klineSub = id;
      el.querySelectorAll('[data-ws-sub]').forEach((b) => b.classList.toggle('active', b.dataset.wsSub === id));
      workspaceChartCtrl?.setSubIndicator(id);
    });
  });
}

function renderSignalsPane(el, state) {
  if (!el) return;
  const detail = state.workspaceDetail;
  if (!detail) {
    el.innerHTML = '<div class="ws-empty">选择股票以查看多因子评分与交易计划</div>';
    return;
  }
  const stock = detail.stock;
  const factors = stock.factors || {};
  const plan = detail.plan || {};
  const ctx = detail.strategyContext || {};
  const factorRows = [
    ['趋势', factors.trend],
    ['估值', factors.value],
    ['质量', factors.quality],
    ['资金', factors.flow],
    ['流动', factors.liquidity],
    ['风控', factors.risk]
  ].map(([label, val]) =>
    '<div class="factor-row"><span>' + label + '</span><span class="track"><i style="width:' + clamp(Number(val || 0), 0, 100) + '%"></i></span><b>' + Math.round(Number(val || 0)) + '</b></div>'
  ).join('');

  const mlText = ctx.ml && ctx.ml.score != null ? Number(ctx.ml.score).toFixed(1) + ' (#' + ctx.ml.rank + ')' : '未进榜';
  const techText = ctx.technical && ctx.technical.score != null ? Number(ctx.technical.score).toFixed(1) + ' (#' + ctx.technical.rank + ')' : '未进榜';
  const nlpScore = ctx.nlp && Number.isFinite(ctx.nlp.sentiment) ? (ctx.nlp.sentiment > 0 ? '+' : '') + Number(ctx.nlp.sentiment).toFixed(0) : '0';

  el.innerHTML = '<div class="ws-pane-scroll">' +
    '<div class="ws-sig-head"><div><span>AI 综合评分</span><strong class="gold">' + Number(stock.score || 0).toFixed(1) + '</strong></div>' +
      '<div class="ws-sig-tags">' + (stock.tags || []).slice(0, 3).map((t) => '<span class="' + tagClass(t) + '">' + esc(t) + '</span>').join('') + '</div>' +
    '</div>' +
    '<div class="factor-bars">' + factorRows + '</div>' +
    '<div class="ws-kv-grid">' +
      '<div><label>量价技术</label><b>' + esc(techText) + '</b></div>' +
      '<div><label>LightGBM</label><b>' + esc(mlText) + '</b></div>' +
      '<div><label>NLP 情绪</label><b class="' + tone(ctx.nlp?.sentiment) + '">' + esc(nlpScore) + '</b></div>' +
      '<div><label>总市值 / PE</label><b>' + fmtCap(stock.mcap) + ' · ' + (isNum(stock.pe) && stock.pe > 0 ? stock.pe.toFixed(1) : '亏损') + '</b></div>' +
    '</div>' +
    '<div class="ws-plan-box">' +
      '<div class="ws-sub-title">参考关键位（' + esc(plan.horizon || '研究观察') + '）</div>' +
      '<div class="ws-kv-grid">' +
        '<div><label>观察区间</label><b>' + fmtPrice(plan.entryLow) + ' — ' + fmtPrice(plan.entryHigh) + '</b></div>' +
        '<div><label>结构止损</label><b class="down">' + fmtPrice(plan.stop) + '</b></div>' +
        '<div><label>目标 1 / 2</label><b class="up">' + fmtPrice(plan.target1) + ' / ' + fmtPrice(plan.target2) + '</b></div>' +
        '<div><label>建议仓位</label><b class="gold">' + (plan.positionPct ?? '--') + '%</b></div>' +
      '</div>' +
    '</div>' +
  '</div>';
}

function renderNewsPane(el, state) {
  if (!el) return;
  const detail = state.workspaceDetail;
  if (!detail) {
    el.innerHTML = '<div class="ws-empty">暂无公告与笔记</div>';
    return;
  }
  const stock = detail.stock;
  const ctx = detail.strategyContext || {};
  const nlp = ctx.nlp || {};
  const evidence = Array.isArray(nlp.evidence) ? nlp.evidence : [];
  const meta = state.watchlistMeta || { notes: {} };
  const note = (meta.notes && meta.notes[stock.code]) || (detail.watchMeta && detail.watchMeta.note) || {};

  const newsRows = evidence.length
    ? evidence.slice(0, 6).map((ev) => {
        const cls = ev.contribution > 0 ? 'up' : ev.contribution < 0 ? 'down' : 'flat';
        return '<div class="ws-news-row">' +
          '<div class="ws-news-top"><span class="tag">' + esc(ev.source || '公告') + '</span><span>' + esc(ev.date || '') + '</span><em class="' + cls + '">' + (ev.contribution > 0 ? '+' : '') + Number(ev.contribution || 0).toFixed(1) + '</em></div>' +
          '<div class="ws-news-title">' + esc(ev.title) + '</div>' +
        '</div>';
      }).join('')
    : '<div class="ws-empty-inline">暂无已缓存公告事件，点击右上角「拉取公告」即时扫描。</div>';

  el.innerHTML = '<div class="ws-pane-scroll">' +
    '<div class="ws-news-head"><span>近期公告与资讯</span>' +
      '<button class="btn sm" data-action="fetch-stock-news" data-code="' + esc(stock.code) + '">' + icon('refresh') + '拉取公告</button>' +
    '</div>' +
    '<div class="ws-news-list">' + newsRows + '</div>' +
    '<div class="ws-note-box"><div class="ws-sub-title">研究笔记</div>' +
      '<p>' + (note.text ? esc(note.text) : '尚未填写个股笔记，可在个股详情页添加分组与提醒价格。') + '</p>' +
    '</div>' +
  '</div>';
}

function refreshWorkspaceToolbar(state) {
  const pill = document.getElementById('wsActiveStockPill');
  if (!pill) return;
  const detail = state.workspaceDetail;
  if (detail && detail.stock) {
    pill.innerHTML = '<b>' + esc(detail.stock.name) + '</b><span>' + esc(detail.stock.code) + '</span>' +
      '<strong class="mono">' + fmtPrice(detail.stock.price) + '</strong>' +
      '<em class="' + tone(detail.stock.pct) + '">' + fmtPct(detail.stock.pct) + '</em>';
  } else {
    const code = pickDefaultCode(state);
    pill.innerHTML = '<span>当前标的</span><b>' + esc(code) + '</b>';
  }
}

function buildDefaultLayout(api) {
  api.addPanel({
    id: 'watch',
    component: 'watch',
    title: '自选 & 共振',
    initialWidth: 255
  });
  api.addPanel({
    id: 'chart',
    component: 'chart',
    title: 'K 线技术主图',
    position: { referencePanel: 'watch', direction: 'right' }
  });
  api.addPanel({
    id: 'signals',
    component: 'signals',
    title: '六维因子 · 交易计划',
    initialWidth: 320,
    position: { referencePanel: 'chart', direction: 'right' }
  });
  api.addPanel({
    id: 'news',
    component: 'news',
    title: '公告舆情 · 研究笔记',
    position: { referencePanel: 'signals', direction: 'below' }
  });
}

export function renderWorkspace(state) {
  const detail = state.workspaceDetail;
  const pillHtml = detail && detail.stock
    ? '<b>' + esc(detail.stock.name) + '</b><span>' + esc(detail.stock.code) + '</span><strong class="mono">' + fmtPrice(detail.stock.price) + '</strong><em class="' + tone(detail.stock.pct) + '">' + fmtPct(detail.stock.pct) + '</em>'
    : '<span>当前标的</span><b>' + esc(pickDefaultCode(state)) + '</b>';

  return '<div class="workspace-shell view-enter">' +
    '<div class="workspace-bar">' +
      '<div class="ws-title">' + icon('columns') + '<h3>分屏看盘工作台</h3><span class="sub">拖拽标签重组分屏 · 布局自动保存</span></div>' +
      '<div class="ws-active-pill" id="wsActiveStockPill">' + pillHtml + '</div>' +
      '<div class="spacer"></div>' +
      '<button class="btn sm" data-action="workspace-open-detail">' + icon('external') + '打开详情页</button>' +
      '<button class="btn sm" data-action="workspace-reset-layout">' + icon('rotate') + '重置布局</button>' +
    '</div>' +
    '<div id="workspaceDock" class="workspace-dock"></div>' +
  '</div>';
}

export function updateWorkspacePanels(state) {
  refreshWorkspaceToolbar(state);
  renderWatchPane(activePanelHosts.watch, state);
  renderChartPane(activePanelHosts.chart, state);
  renderSignalsPane(activePanelHosts.signals, state);
  renderNewsPane(activePanelHosts.news, state);
}

export function destroyWorkspace() {
  if (workspaceChartCtrl) {
    try { workspaceChartCtrl.dispose(); } catch {}
    workspaceChartCtrl = null;
  }
  const chartHost = activePanelHosts.chart?.querySelector('#wsKlineHost');
  if (chartHost) disposeCandles(chartHost);
  if (layoutDisp) {
    try { layoutDisp.dispose(); } catch {}
    layoutDisp = null;
  }
  if (resizeObs) {
    try { resizeObs.disconnect(); } catch {}
    resizeObs = null;
  }
  if (dockApi) {
    try { dockApi.dispose(); } catch {}
    dockApi = null;
  }
  dockHost = null;
  activePanelHosts = {};
}

export function mountWorkspace(state, callbacks = {}) {
  currentCallbacks = callbacks;
  const host = document.getElementById('workspaceDock');
  if (!host) return;

  if (dockApi && dockHost === host && document.body.contains(host)) {
    updateWorkspacePanels(state);
    return;
  }

  destroyWorkspace();
  dockHost = host;
  activePanelHosts = {};

  dockApi = createDockview(host, {
    theme: themeAbyss,
    createComponent: (options) => {
      const el = document.createElement('div');
      el.className = 'ws-pane';
      let dimDisp = null;
      return {
        element: el,
        init: (params) => {
          activePanelHosts[options.name] = el;
          if (options.name === 'watch') renderWatchPane(el, state);
          if (options.name === 'chart') renderChartPane(el, state);
          if (options.name === 'signals') renderSignalsPane(el, state);
          if (options.name === 'news') renderNewsPane(el, state);
          dimDisp = params.api.onDidDimensionsChange(() => {
            if (options.name === 'chart') workspaceChartCtrl?.resize();
          });
        },
        dispose: () => {
          try { dimDisp?.dispose(); } catch {}
          if (options.name === 'chart' && workspaceChartCtrl) {
            try { workspaceChartCtrl.dispose(); } catch {}
            workspaceChartCtrl = null;
          }
          delete activePanelHosts[options.name];
        }
      };
    }
  });

  let restored = false;
  try {
    const saved = localStorage.getItem(LAYOUT_KEY);
    if (saved) {
      dockApi.fromJSON(JSON.parse(saved));
      restored = dockApi.panels && dockApi.panels.length >= 2;
    }
  } catch {
    restored = false;
  }

  if (!restored) {
    dockApi.clear();
    buildDefaultLayout(dockApi);
  }

  layoutDisp = dockApi.onDidLayoutChange(() => {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(dockApi.toJSON()));
    } catch {}
  });

  resizeObs = new ResizeObserver(() => {
    if (dockApi && host.clientWidth > 20 && host.clientHeight > 40) {
      try { dockApi.layout(host.clientWidth, host.clientHeight); } catch {}
    }
  });
  resizeObs.observe(host);
}

export function resetWorkspaceLayout(state) {
  try { localStorage.removeItem(LAYOUT_KEY); } catch {}
  if (dockApi) {
    dockApi.clear();
    buildDefaultLayout(dockApi);
    updateWorkspacePanels(state);
  }
}
