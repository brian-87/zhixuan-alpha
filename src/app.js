'use strict';

import {
  $, $$, clamp, cleanError, esc, fmtInt, fmtPct, fmtPrice, icon, isNum, timeOf, toast, tone
} from './utils.js';
import { installLucideSprite } from './vendor/lucide-sprite.js';
import './vendor/ninja-keys.esm.js';
import { disposeCandles, disposeEChart, disposeEquityCurve } from './charts.js';
import { renderDashboard, drawDashboardCharts } from './views/dashboard.js';
import { renderScreener, renderScreenerTableOnly, destroyScreenerTable, exportScreenerCSV } from './views/screener.js';
import { renderDetail, drawDetailCharts, deepAreaHTML } from './views/detail.js';
import { renderWatchlist, renderSidebarWatchGroups } from './views/watchlist.js';
import { renderStrategies, drawStrategyCharts, strategyProgressPct } from './views/strategies.js';
import { renderWorkspace, mountWorkspace, updateWorkspacePanels, destroyWorkspace, resetWorkspaceLayout } from './views/workspace.js';

const API = window.stockAPI;

// 在首屏渲染前标记平台，避免侧栏顶部红绿灯预留空间闪动。
const IS_WINDOWS = /Windows/i.test(navigator.userAgent);
const IS_MAC = /Macintosh|Mac OS X/i.test(navigator.userAgent);
if (IS_WINDOWS) document.documentElement.classList.add('platform-win');
if (IS_MAC) document.documentElement.classList.add('platform-mac');

const state = {
  bootstrap: null,
  settings: { riskProfile: 'balanced', autoRefresh: true, llm: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', hasKey: false } },
  watchlist: [],
  watchlistMeta: { groups: [{ id: 'default', name: '默认自选池', codes: [] }], notes: {}, alertsByCode: {}, alertCount: 0 },
  watchlistGroup: 'all',
  overview: null,
  stocks: null,
  industries: [],
  detail: null,
  detailCode: null,
  detailRequest: 0,
  detailNewsLoading: false,
  view: 'dashboard',
  loadingOverview: false,
  loadingStocks: false,
  loadingDetail: false,
  error: null,
  detailError: null,
  scan: { done: 0, total: 0 },
  filters: { board: '全部', industry: '全部', minScore: 60, maxPe: 0, minMcap: 0, minMom60: -50, q: '' },
  sort: { key: 'score', dir: 'desc' },
  page: 1,
  pageSize: 40,
  chartCount: 120,
  sectorViewMode: 'treemap',
  klineMain: 'MA',
  klineSub: 'VOL',
  klineCtrl: null,
  workspaceCode: null,
  workspaceDetail: null,
  workspaceLoading: false,
  workspaceError: '',
  workspaceRequest: 0,
  lastList: 'dashboard',
  deep: { loading: false, content: '', error: '', model: '', generatedAt: null },
  search: { items: [], index: 0, timer: null, open: false },
  strategy: {
    selected: 'technical',
    status: null,
    live: null,
    backtest: null,
    loadingStatus: false,
    loadingLive: false,
    loadingBacktest: false,
    error: '',
    progress: null,
    ml: null,
    mlBacktest: null,
    mlRiskControl: true,
    mlLoading: false,
    mlBacktestLoading: false,
    mlError: '',
    nlp: null,
    nlpLoading: false,
    nlpScanning: false,
    nlpProgress: null,
    nlpLlmLoading: false,
    nlpError: '',
    resonance: null,
    resonanceLoading: false,
    resonanceError: '',
    tracker: null,
    trackerLoading: false,
    trackerCapturing: false,
    trackerError: '',
    trackerFilter: 'all',
    trackerExpandedId: null
  },
  modal: null
};

function profileLabel(key = state.settings.riskProfile) {
  const map = { conservative: '稳健风格', balanced: '均衡风格', aggressive: '进取风格' };
  return map[key] || '均衡风格';
}

function activeStatus() {
  return (state.overview && state.overview.status) || (state.detail && state.detail.status) || (state.bootstrap && state.bootstrap.status) || { key: 'closed', label: '连接中' };
}

function updateWatchCount() {
  const el = document.getElementById('watchCount');
  if (el) el.textContent = String(state.watchlist.length);
  renderSidebarWatchGroups(state);
}

function setNavGroup(name, open) {
  const group = document.querySelector('[data-nav-group="' + name + '"]');
  if (!group) return;
  group.classList.toggle('collapsed', !open);
  const toggle = group.querySelector('[data-group-toggle]');
  if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function toggleNavGroup(name) {
  const group = document.querySelector('[data-nav-group="' + name + '"]');
  if (!group) return;
  setNavGroup(name, group.classList.contains('collapsed'));
}

function setStatus(status) {
  const pill = document.getElementById('marketStatus');
  if (!pill || !status) return;
  pill.className = 'status-pill ' + (status.key === 'open' || status.key === 'auction' ? 'open' : 'closed');
  pill.innerHTML = '<span class="dot"></span><span>' + esc(status.label) + '</span>';
}

function pageMeta() {
  if (state.view === 'stock') {
    const stock = state.detail && state.detail.stock;
    return {
      title: stock ? stock.name + ' · 研判' : '个股研判',
      sub: stock ? stock.code + ' · ' + stock.industry + ' · 全维策略与六因子分析' : '正在加载个股数据…'
    };
  }
  if (state.view === 'screener') {
    const count = state.stocks ? state.stocks.stocks.length : 0;
    return { title: 'AI 选股', sub: count ? '全市场 ' + fmtInt(count) + ' 只 · ' + profileLabel() + ' · 六因子排序' : '六因子模型 · 全市场扫描' };
  }
  if (state.view === 'strategies') {
    const selected = state.strategy.selected || 'technical';
    const titles = {
      resonance: '三策共振合成',
      technical: '量价技术策略',
      ml: '机器学习策略',
      nlp: 'NLP 舆情策略',
      tracker: '历史信号实盘跟踪'
    };
    const subs = {
      resonance: '量价 × ML × NLP 共振加权 · 负面公告一票否决 · 行业分散',
      technical: '动量 · 趋势 · 相对强度 · 量能 · 突破 · 风险',
      ml: 'LightGBM 树模型 · 行业分散上限 · 中证 500 择时控仓',
      nlp: '公告 / 资讯 · 否定词与复合事件规则 · LLM 精评',
      tracker: '每日真实快照归档 · T+5 / T+10 / T+20 实盘表现跟踪'
    };
    return { title: titles[selected] || '策略中心', sub: subs[selected] || '策略中心' };
  }
  if (state.view === 'workspace') {
    return {
      title: '分屏看盘工作台',
      sub: '多面板自由拖拽分屏 · 自选 × K 线 × 策略 × 舆情实时联动'
    };
  }
  if (state.view === 'watchlist') {
    const groups = (state.watchlistMeta && state.watchlistMeta.groups) || [];
    const active = groups.find((g) => g.id === state.watchlistGroup);
    return {
      title: active ? '自选 · ' + active.name : '我的自选',
      sub: '跟踪 ' + state.watchlist.length + ' 只标的 · ' + groups.length + ' 个分组 · 笔记与提醒'
    };
  }
  const data = state.overview;
  return {
    title: '市场概览',
    sub: data ? 'A 股全市场 · ' + data.status.date + ' · 数据 ' + timeOf(data.updatedAt) : 'A 股全市场 · AI 多因子雷达'
  };
}

function updateChrome() {
  const meta = pageMeta();
  $('#pageTitle').textContent = meta.title;
  $('#pageSub').textContent = meta.sub;
  const navKey = state.view === 'stock' ? 'screener' : state.view;
  $$('.nav-item[data-view]').forEach((item) => {
    item.classList.toggle('active', item.dataset.view === navKey);
  });
  const strategyGroup = document.querySelector('[data-nav-group="strategies"]');
  const watchGroup = document.querySelector('[data-nav-group="watchlist"]');
  if (strategyGroup) {
    const active = state.view === 'strategies';
    strategyGroup.classList.toggle('active', active);
    strategyGroup.querySelectorAll('[data-strategy]').forEach((item) => {
      item.classList.toggle('active', active && item.dataset.strategy === state.strategy.selected);
    });
    if (active) setNavGroup('strategies', true);
  }
  if (watchGroup) {
    const active = state.view === 'watchlist';
    watchGroup.classList.toggle('active', active);
    if (active) setNavGroup('watchlist', true);
  }
  updateWatchCount();
  setStatus(activeStatus());
  const engineDesc = $('#engineDesc');
  const engineMeta = $('#engineMeta');
  const profile = (state.bootstrap && state.bootstrap.profiles && state.bootstrap.profiles[state.settings.riskProfile]) || null;
  if (engineDesc && profile) engineDesc.textContent = '六因子动态加权 · ' + profileLabel();
  if (engineMeta) {
    if (state.overview) engineMeta.textContent = '扫描 ' + fmtInt(state.overview.stats.scanned) + ' 只 · 更新 ' + timeOf(state.overview.updatedAt);
    else if (state.loadingOverview) engineMeta.textContent = '正在扫描全市场…';
  }
  const meter = $('#engineMeter');
  if (meter && state.overview) meter.style.width = '100%';
  else if (meter && state.loadingOverview) meter.style.width = '45%';
}

function markReady() {
  const selected = state.strategy.selected || 'technical';
  const ready =
    (state.view === 'dashboard' && Boolean(state.overview)) ||
    (state.view === 'screener' && Boolean(state.stocks)) ||
    (state.view === 'strategies' && Boolean(state.strategy.status) && !state.strategy.loadingStatus && (
      selected === 'nlp'
        ? !state.strategy.nlpLoading
        : selected === 'tracker'
          ? !state.strategy.trackerLoading
          : selected === 'ml'
            ? !state.strategy.mlLoading
            : selected === 'resonance'
              ? !state.strategy.resonanceLoading
              : (!state.strategy.loadingLive && (!state.strategy.status.ready || Boolean(state.strategy.live)))
    )) ||
    (state.view === 'watchlist' && (state.watchlist.length === 0 || Boolean(state.overview))) ||
    (state.view === 'workspace' && !state.workspaceLoading && (Boolean(state.workspaceDetail) || Boolean(state.workspaceError))) ||
    (state.view === 'stock' && Boolean(state.detail));
  window.__APP_READY__ = ready;
  if (ready) window.__APP_READY_ROUTE__ = location.hash || '#/dashboard';
}

function hideBoot() {
  const boot = document.getElementById('boot');
  if (boot && !boot.classList.contains('hidden')) {
    const bar = document.getElementById('bootBar');
    if (bar) bar.style.width = '100%';
    boot.classList.add('hidden');
  }
}

function showBootError(message) {
  const boot = document.getElementById('boot');
  if (boot) boot.classList.add('hidden');
  state.error = cleanError(message);
  render();
}

function syncWatchState(payload) {
  if (!payload) return;
  if (Array.isArray(payload.watchlist)) state.watchlist = payload.watchlist;
  if (payload.watchlistMeta) {
    state.watchlistMeta = payload.watchlistMeta;
    if (Array.isArray(payload.watchlistMeta.flat)) state.watchlist = payload.watchlistMeta.flat;
  }
  updateWatchCount();
}

/* ---------------- data loaders ---------------- */
async function loadOverview(force = false) {
  if (state.loadingOverview) return;
  state.loadingOverview = true;
  state.error = null;
  updateChrome();
  try {
    const data = await API.overview({ force });
    state.overview = data;
    if (data.watchlistMeta) syncWatchState({ watchlistMeta: data.watchlistMeta });
    hideBoot();
  } catch (error) {
    showBootError(error);
  } finally {
    state.loadingOverview = false;
    render();
  }
}

async function loadStocks(force = false) {
  if (state.loadingStocks) return;
  state.loadingStocks = true;
  state.error = null;
  render();
  try {
    const data = await API.stocks({ force });
    state.stocks = data;
    const set = new Set(data.stocks.map((stock) => stock.industry).filter(Boolean));
    state.industries = [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
    hideBoot();
  } catch (error) {
    state.error = cleanError(error);
    hideBoot();
  } finally {
    state.loadingStocks = false;
    render();
  }
}

async function loadDetail(code, force = false) {
  const requestId = ++state.detailRequest;
  state.detailCode = code;
  state.loadingDetail = true;
  state.detailError = null;
  state.detailNewsLoading = false;
  state.detail = null;
  state.deep = { loading: false, content: '', error: '', model: '', generatedAt: null };
  render();
  try {
    const detail = await API.detail(code, force);
    if (requestId !== state.detailRequest) return;
    state.detail = detail;
    hideBoot();
  } catch (error) {
    if (requestId !== state.detailRequest) return;
    state.detailError = cleanError(error);
    hideBoot();
  } finally {
    if (requestId === state.detailRequest) {
      state.loadingDetail = false;
      render();
    }
  }
}

async function fetchDetailStockNews(code) {
  const targetStock = (state.view === 'workspace' ? state.workspaceDetail?.stock : state.detail?.stock);
  if (!targetStock || state.detailNewsLoading) return;
  const stockCode = code || targetStock.code;
  state.detailNewsLoading = true;
  if (state.view === 'workspace') updateWorkspacePanels(state);
  else render();
  try {
    const nlp = await API.fetchStockNews(stockCode, targetStock.name);
    if (state.detail && state.detail.stock.code === stockCode) {
      if (!state.detail.strategyContext) state.detail.strategyContext = {};
      state.detail.strategyContext.nlp = nlp;
    }
    if (state.workspaceDetail && state.workspaceDetail.stock.code === stockCode) {
      if (!state.workspaceDetail.strategyContext) state.workspaceDetail.strategyContext = {};
      state.workspaceDetail.strategyContext.nlp = nlp;
    }
    const meta = await API.watchlistMeta();
    syncWatchState({ watchlistMeta: meta });
    if (state.detail?.watchMeta && state.detail.stock.code === stockCode) {
      state.detail.watchMeta.alerts = (meta.alertsByCode && meta.alertsByCode[stockCode]) || [];
    }
    toast('已更新该股近期公告与舆情评分');
  } catch (error) {
    toast('拉取公告失败：' + cleanError(error), 'err');
  } finally {
    state.detailNewsLoading = false;
    if (state.view === 'workspace') updateWorkspacePanels(state);
    else render();
  }
}

async function loadWorkspaceStock(code, force = false) {
  const target = code || state.workspaceCode || (state.watchlist && state.watchlist[0]) || state.overview?.picks?.[0]?.code || state.stocks?.stocks?.[0]?.code || '600519';
  state.workspaceCode = target;
  if (!force && state.workspaceDetail && state.workspaceDetail.stock.code === target) {
    updateWorkspacePanels(state);
    markReady();
    return;
  }
  const reqId = ++state.workspaceRequest;
  state.workspaceLoading = true;
  state.workspaceError = '';
  if (state.view === 'workspace') updateWorkspacePanels(state);
  try {
    const detail = await API.detail(target, force);
    if (reqId !== state.workspaceRequest) return;
    state.workspaceDetail = detail;
    state.workspaceError = '';
  } catch (error) {
    if (reqId !== state.workspaceRequest) return;
    state.workspaceError = cleanError(error);
  } finally {
    if (reqId === state.workspaceRequest) {
      state.workspaceLoading = false;
      hideBoot();
      if (state.view === 'workspace') {
        updateWorkspacePanels(state);
        markReady();
      }
    }
  }
}

/* ---------------- strategy loaders ---------------- */
async function loadMl(forceBacktest = false) {
  if (state.strategy.mlLoading) return;
  state.strategy.mlLoading = true;
  state.strategy.mlError = '';
  const riskControl = state.strategy.mlRiskControl !== false;
  if (state.view === 'strategies') render();
  try {
    state.strategy.ml = await API.ml({ maxPerIndustry: riskControl ? 3 : 0 });
    if (forceBacktest || !state.strategy.mlBacktest || Boolean(state.strategy.mlBacktest.config && state.strategy.mlBacktest.config.riskControl) !== riskControl) {
      try {
        state.strategy.mlBacktest = await API.mlBacktest({
          rebalanceDays: 10,
          topN: 20,
          riskControl,
          maxPerIndustry: riskControl ? 3 : 0,
          regimeScale: riskControl
        });
      } catch (error) { state.strategy.mlError = cleanError(error); }
    }
  } catch (error) {
    state.strategy.mlError = cleanError(error);
  } finally {
    state.strategy.mlLoading = false;
    if (state.view === 'strategies') render();
  }
}

async function toggleMlRiskControl() {
  state.strategy.mlRiskControl = !state.strategy.mlRiskControl;
  await loadMl(true);
}

async function loadResonance() {
  if (state.strategy.resonanceLoading) return;
  state.strategy.resonanceLoading = true;
  state.strategy.resonanceError = '';
  if (state.view === 'strategies') render();
  try {
    state.strategy.resonance = await API.resonance({ limit: 20, maxPerIndustry: 3, vetoNegative: true });
  } catch (error) {
    state.strategy.resonanceError = cleanError(error);
  } finally {
    state.strategy.resonanceLoading = false;
    if (state.view === 'strategies') render();
  }
}

async function loadTracker() {
  if (state.strategy.trackerLoading) return;
  state.strategy.trackerLoading = true;
  state.strategy.trackerError = '';
  if (state.view === 'strategies') render();
  try {
    state.strategy.tracker = await API.tracker({ strategy: 'all', limit: 40 });
  } catch (error) {
    state.strategy.trackerError = cleanError(error);
  } finally {
    state.strategy.trackerLoading = false;
    if (state.view === 'strategies') render();
  }
}

async function captureTrackerSnapshots() {
  if (state.strategy.trackerCapturing) return;
  state.strategy.trackerCapturing = true;
  state.strategy.trackerError = '';
  render();
  try {
    const res = await API.captureTracker();
    if (res && res.evaluation) state.strategy.tracker = res.evaluation;
    const count = (res && res.captured && res.captured.length) || 0;
    toast(count ? '已归档 ' + count + ' 个策略快照' : '暂无可归档快照（请先确认历史库已就绪）', count ? 'ok' : 'info');
  } catch (error) {
    state.strategy.trackerError = cleanError(error);
    toast('归档失败：' + cleanError(error), 'err');
  } finally {
    state.strategy.trackerCapturing = false;
    render();
  }
}

async function loadNlp() {
  if (state.strategy.nlpLoading) return;
  state.strategy.nlpLoading = true;
  if (state.view === 'strategies') render();
  try {
    state.strategy.nlp = await API.nlp();
  } catch (error) {
    state.strategy.nlpError = cleanError(error);
  } finally {
    state.strategy.nlpLoading = false;
    if (state.view === 'strategies') render();
  }
}

async function scanNlp() {
  if (state.strategy.nlpScanning) return;
  state.strategy.nlpScanning = true;
  state.strategy.nlpProgress = { phase: 'start', done: 0, total: 120, label: '准备抓取' };
  render();
  try {
    const result = await API.scanNlp();
    if (!result.started) {
      state.strategy.nlpScanning = true;
      toast('扫描已在进行中', 'info');
    }
  } catch (error) {
    state.strategy.nlpScanning = false;
    toast('扫描失败：' + cleanError(error), 'err');
    render();
  }
}

async function runNlpLlm() {
  if (state.strategy.nlpLlmLoading) return;
  if (!state.settings.llm.hasKey) { toast('请先配置大模型 API Key', 'err'); openSettings(); return; }
  state.strategy.nlpLlmLoading = true;
  render();
  try {
    const result = await API.nlpLlm();
    if (state.strategy.nlp && Array.isArray(result.items)) {
      const byCode = new Map(result.items.map((item) => [item.code, item]));
      state.strategy.nlp.picks = state.strategy.nlp.picks.map((item) => byCode.get(item.code) ? { ...item, ...byCode.get(item.code) } : item);
      state.strategy.nlp.llmModel = result.model;
    }
    toast('LLM 舆情精评完成');
  } catch (error) {
    toast('LLM 精评失败：' + cleanError(error), 'err');
  } finally {
    state.strategy.nlpLlmLoading = false;
    render();
  }
}

function handleNlpProgress(payload) {
  state.strategy.nlpProgress = payload;
  if (state.view === 'strategies') {
    const bar = document.getElementById('nlpProgressBar');
    const text = document.getElementById('nlpProgressText');
    if (bar && payload.total) bar.style.width = clamp((payload.done / payload.total) * 100, 2, 100).toFixed(1) + '%';
    if (text) text.textContent = payload.label + ' ' + (payload.done || 0) + ' / ' + (payload.total || '--');
  }
  if (payload.phase === 'done') {
    state.strategy.nlpScanning = false;
    setTimeout(() => { if (state.view === 'strategies') loadNlp(); }, 400);
  } else if (payload.phase === 'error') {
    state.strategy.nlpScanning = false;
    state.strategy.nlpError = payload.label;
    toast(payload.label || '舆情扫描失败', 'err');
    if (state.view === 'strategies') render();
  }
}

async function initStrategyPage() {
  if (state.strategy.loadingStatus) return;
  state.strategy.loadingStatus = true;
  state.strategy.error = '';
  render();
  const selected = state.strategy.selected || 'technical';
  try {
    const status = await API.historyStatus();
    state.strategy.status = status;
    if (status.syncing && status.progress) state.strategy.progress = status.progress;
    if (selected === 'nlp' && !state.strategy.nlp) {
      await loadNlp();
    } else if (selected === 'tracker' && !state.strategy.tracker) {
      await loadTracker();
    } else if (status.ready) {
      if (selected === 'technical' && !state.strategy.live) {
        state.strategy.loadingLive = true;
        render();
        try { state.strategy.live = await API.technical(); }
        catch (error) { state.strategy.error = cleanError(error); }
        state.strategy.loadingLive = false;
      } else if (selected === 'ml' && !state.strategy.ml) {
        await loadMl();
      } else if (selected === 'resonance' && !state.strategy.resonance) {
        await loadResonance();
      }
    }
  } catch (error) {
    state.strategy.error = cleanError(error);
  } finally {
    state.strategy.loadingStatus = false;
    render();
    hideBoot();
    markReady();
    if (selected === 'technical' && state.strategy.live && !state.strategy.backtest && !state.strategy.loadingBacktest) {
      runTechnicalBacktest(false);
    }
    const current = state.strategy.selected || 'technical';
    const missing = (current === 'nlp' && !state.strategy.nlp) ||
      (current === 'tracker' && !state.strategy.tracker) ||
      (state.strategy.status && state.strategy.status.ready && (
        (current === 'technical' && !state.strategy.live) ||
        (current === 'ml' && !state.strategy.ml) ||
        (current === 'resonance' && !state.strategy.resonance)
      ));
    if (missing) setTimeout(() => initStrategyPage(), 0);
  }
}

async function refreshTechnical() {
  if (state.strategy.loadingLive) return;
  state.strategy.loadingLive = true;
  state.strategy.error = '';
  render();
  try {
    state.strategy.live = await API.technical();
    toast('技术信号已刷新');
  } catch (error) {
    state.strategy.error = cleanError(error);
    toast('刷新失败：' + cleanError(error), 'err');
  } finally {
    state.strategy.loadingLive = false;
    render();
  }
}

async function runTechnicalBacktest(showLoading = true) {
  if (state.strategy.loadingBacktest) return;
  state.strategy.loadingBacktest = true;
  state.strategy.error = '';
  if (showLoading) render();
  try {
    state.strategy.backtest = await API.technicalBacktest({ rebalanceDays: 10, topN: 20, costPct: 0.15 });
  } catch (error) {
    state.strategy.error = cleanError(error);
    if (showLoading) toast('回测失败：' + cleanError(error), 'err');
  } finally {
    state.strategy.loadingBacktest = false;
    render();
  }
}

async function startHistorySync() {
  if (state.strategy.status && state.strategy.status.syncing) return;
  try {
    const result = await API.syncHistory();
    if (result.status) state.strategy.status = result.status;
    state.strategy.progress = (result.status && result.status.progress) || { phase: 'prepare', done: 0, total: 0, label: '准备股票池' };
    toast('已开始构建历史行情库');
    render();
  } catch (error) {
    state.strategy.error = cleanError(error);
    toast('启动失败：' + cleanError(error), 'err');
    render();
  }
}

function handleHistoryProgress(payload) {
  state.strategy.progress = payload;
  if (state.view === 'strategies') {
    const bar = document.getElementById('historyProgressBar');
    const text = document.getElementById('historyProgressText');
    if (bar) bar.style.width = strategyProgressPct(payload).toFixed(1) + '%';
    if (text && payload) text.textContent = payload.label + ' ' + (payload.done || 0) + ' / ' + (payload.total || '--');
  }
  if (payload.phase === 'done') {
    state.strategy.live = null;
    state.strategy.backtest = null;
    state.strategy.ml = null;
    state.strategy.mlBacktest = null;
    state.strategy.resonance = null;
    if (state.view === 'strategies') setTimeout(() => initStrategyPage(), 500);
  } else if (payload.phase === 'error') {
    state.strategy.error = payload.label || '历史库同步失败';
    if (state.view === 'strategies') render();
  }
}

/* ---------------- routing & render ---------------- */
function parseHash() {
  const hash = (location.hash || '#/dashboard').replace(/^#\/?/, '');
  const parts = hash.split('/').filter(Boolean);
  if (parts[0] === 'stock' && parts[1]) return { view: 'stock', code: parts[1] };
  if (parts[0] === 'screener') return { view: 'screener' };
  if (parts[0] === 'workspace') return { view: 'workspace' };
  if (parts[0] === 'strategies') {
    const strategy = ['resonance', 'technical', 'ml', 'nlp', 'tracker'].includes(parts[1]) ? parts[1] : 'technical';
    return { view: 'strategies', strategy };
  }
  if (parts[0] === 'watchlist') return { view: 'watchlist', group: parts[1] || 'all' };
  return { view: 'dashboard' };
}

function handleRoute() {
  const route = parseHash();
  const prevView = state.view;
  if (prevView !== route.view) {
    if (prevView === 'screener') destroyScreenerTable();
    if (prevView === 'workspace') destroyWorkspace();
    disposeCandles('#mainChart');
    disposeEquityCurve('#equityChart');
    disposeEquityCurve('#mlEquityChart');
    disposeEChart('#radarChart');
    disposeEChart('#sectorTreemap');
    state.klineCtrl = null;
  }
  if (route.view !== 'stock' && state.view !== 'stock') state.lastList = state.view;
  state.view = route.view;
  window.__APP_READY__ = false;
  if (route.view === 'stock') {
    if (state.loadingDetail && state.detailCode === route.code) render();
    else if (route.code !== state.detailCode || !state.detail) loadDetail(route.code);
    else render();
  } else if (route.view === 'workspace') {
    render();
    if (!state.overview) loadOverview();
    loadWorkspaceStock(state.workspaceCode, false);
  } else {
    if (route.view === 'watchlist') {
      state.watchlistGroup = route.group || 'all';
    }
    if (route.view === 'dashboard' || route.view === 'watchlist') {
      if (!state.overview) loadOverview();
      else render();
    }
    if (route.view === 'screener') {
      if (!state.stocks) loadStocks();
      else render();
    }
    if (route.view === 'strategies') {
      const selected = route.strategy || 'technical';
      const changed = state.strategy.selected !== selected;
      state.strategy.selected = selected;
      const needsData = (selected === 'nlp' && !state.strategy.nlp) ||
        (selected === 'tracker' && !state.strategy.tracker) ||
        (state.strategy.status && state.strategy.status.ready && (
          (selected === 'technical' && !state.strategy.live) ||
          (selected === 'ml' && !state.strategy.ml) ||
          (selected === 'resonance' && !state.strategy.resonance)
        ));
      if (!state.strategy.status || changed || needsData) initStrategyPage();
      else render();
    }
  }
  const content = $('.content');
  if (content) content.scrollTop = 0;
}

function navigate(hash) {
  if (location.hash === hash) handleRoute();
  else location.hash = hash;
}

function selectSectorFromDashboard(sectorName) {
  if (!sectorName) return;
  state.filters = { ...state.filters, board: '全部', industry: '全部', q: sectorName, minScore: 0 };
  state.page = 1;
  navigate('#/screener');
}

function render() {
  updateChrome();
  const root = document.getElementById('view');
  if (!root) return;
  if (state.view === 'dashboard') {
    root.innerHTML = renderDashboard(state, profileLabel());
    requestAnimationFrame(() => drawDashboardCharts(state, selectSectorFromDashboard));
  } else if (state.view === 'screener') {
    root.innerHTML = renderScreener(state, profileLabel());
    if (state.stocks) renderScreenerTableOnly(state, (code) => navigate('#/stock/' + code));
  } else if (state.view === 'workspace') {
    root.innerHTML = renderWorkspace(state);
    requestAnimationFrame(() => mountWorkspace(state, { onSelectCode: (code) => loadWorkspaceStock(code, false) }));
  } else if (state.view === 'strategies') {
    root.innerHTML = renderStrategies(state);
    requestAnimationFrame(() => drawStrategyCharts(state));
  } else if (state.view === 'watchlist') {
    root.innerHTML = renderWatchlist(state);
  } else if (state.view === 'stock') {
    root.innerHTML = renderDetail(state, profileLabel());
    requestAnimationFrame(() => drawDetailCharts(state));
  }
  markReady();
}

function renderDeepArea() {
  const area = document.getElementById('deepArea');
  if (area) area.innerHTML = deepAreaHTML(state);
}

/* ---------------- modals ---------------- */
function closeModal() {
  const root = document.getElementById('modalRoot');
  root.innerHTML = '';
  delete root.dataset.open;
}

function openSettings() {
  const profiles = (state.bootstrap && state.bootstrap.profiles) || {};
  const keys = ['conservative', 'balanced', 'aggressive'];
  const colors = ['#e8c37f', '#63a9ff', '#35c98f', '#a78bfa', '#ff6b81', '#5f6b80'];
  const cards = keys.map((key) => {
    const profile = profiles[key];
    if (!profile) return '';
    const segments = Object.values(profile.weights).map((weight, index) =>
      '<i style="width:' + weight + '%;background:' + colors[index] + '"></i>').join('');
    return '<button class="risk-card ' + (state.settings.riskProfile === key ? 'active' : '') + '" data-profile-card="' + key + '">' +
      '<b>' + esc(profile.label) + '</b><span>' + esc(profile.desc) + '</span><span class="weights">' + segments + '</span></button>';
  }).join('');
  const llm = state.settings.llm || {};
  const root = document.getElementById('modalRoot');
  root.innerHTML = '<div class="modal-backdrop" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true">' +
    '<div class="modal-head"><h3>设置与 AI 模型</h3><span class="sub">设置仅本地保存 · 模型请求直连服务商</span><div class="spacer"></div><button class="icon-btn" data-action="close-modal">' + icon('x') + '</button></div>' +
    '<div class="modal-body">' +
      '<div class="setting-section"><h4>投资风格</h4><p>风格决定六因子的基础权重，市场状态会在此基础上做温和调整。切换后评分与精选结果立即重算。</p><div class="risk-cards">' + cards + '</div>' +
        '<p class="hint" style="margin-top:10px">六因子：趋势、估值、质量、资金、流动性、风控。评分为全市场百分位相对强弱，不预测收益。</p></div>' +
      '<div class="divider"></div>' +
      '<div class="setting-section"><h4>大模型接口（可选）</h4><p>用于「深度研判」。支持 DeepSeek 及任意 OpenAI 兼容接口，API Key 仅保存在本机设置文件中。</p>' +
        '<div class="form-split"><div class="form-row"><label>Base URL</label><input class="input" id="llmBaseUrl" value="' + esc(llm.baseUrl || '') + '" placeholder="https://api.deepseek.com" /></div>' +
        '<div class="form-row"><label>模型名称</label><input class="input" id="llmModel" value="' + esc(llm.model || '') + '" placeholder="deepseek-chat" /></div></div>' +
        '<div class="form-row"><label>API Key</label><input class="input" id="llmKey" type="password" autocomplete="off" placeholder="' + (llm.hasKey ? '已保存 ' + esc(llm.keyMask || '••••') + '，留空保持不变' : 'sk-...') + '" /></div>' +
        (llm.hasKey ? '<label style="display:flex;align-items:center;gap:7px;color:#5f6b80;font-size:9.5px;margin-bottom:10px"><input type="checkbox" id="clearKey" /> 清除已保存的 API Key</label>' : '') +
        '<div style="display:flex;gap:8px;align-items:center"><button class="btn sm" data-action="test-llm">测试连接</button><span class="hint">测试会发送一条极短的连通性请求。</span></div>' +
        '<div class="test-result" id="testResult"></div>' +
      '</div>' +
      '<div class="divider"></div>' +
      '<div class="setting-section"><h4>本地数据</h4><p>行情缓存、自选分组/笔记与设置都保存在本机。</p>' +
        '<div class="data-actions"><button class="btn sm" data-action="reveal-data">' + icon('external') + '打开数据目录</button><span class="hint" style="align-self:center">模型 Key 以明文保存在 settings.json，请注意保管。</span></div></div>' +
    '</div>' +
    '<div class="modal-foot"><span class="hint">仅供研究学习，不构成投资建议</span><div class="spacer"></div><button class="btn ghost" data-action="close-modal">取消</button><button class="btn primary" data-action="save-settings">保存设置</button></div>' +
    '</div></div>';
  root.dataset.open = '1';
}

function openGroupModal(mode, groupId = '') {
  const groups = (state.watchlistMeta && state.watchlistMeta.groups) || [];
  const existing = groupId ? groups.find((g) => g.id === groupId) : null;
  const title = mode === 'rename' ? '重命名自选分组' : '新建自选分组';
  const root = document.getElementById('modalRoot');
  root.innerHTML = '<div class="modal-backdrop" data-modal-backdrop><div class="modal" style="width:420px" role="dialog" aria-modal="true">' +
    '<div class="modal-head"><h3>' + title + '</h3><div class="spacer"></div><button class="icon-btn" data-action="close-modal">' + icon('x') + '</button></div>' +
    '<div class="modal-body">' +
      '<div class="form-row"><label>分组名称</label><input class="input" id="watchGroupNameInput" maxlength="24" value="' + esc(existing ? existing.name : '') + '" placeholder="例如：高股息 / 机器人 / 季报关注" /></div>' +
    '</div>' +
    '<div class="modal-foot"><div class="spacer"></div><button class="btn ghost" data-action="close-modal">取消</button>' +
    '<button class="btn primary" data-action="confirm-watch-group" data-mode="' + esc(mode) + '" data-group-id="' + esc(groupId) + '">确定</button></div>' +
  '</div></div>';
  root.dataset.open = '1';
  const input = document.getElementById('watchGroupNameInput');
  if (input) { input.focus(); input.select(); }
}

function openNoteModal(code) {
  const meta = state.watchlistMeta || { groups: [], notes: {} };
  const groups = meta.groups || [];
  const note = (meta.notes && meta.notes[code]) || { text: '', alertHigh: '', alertLow: '' };
  const stock = state.overview && state.overview.watchlist ? state.overview.watchlist.find((s) => s.code === code) : null;
  const title = stock ? stock.name + ' (' + code + ')' : code;
  const groupChecks = groups.map((g) => {
    const checked = g.codes.includes(code);
    return '<label class="modal-group-check"><input type="checkbox" data-modal-group="' + esc(g.id) + '"' + (checked ? ' checked' : '') + ' /><span>' + esc(g.name) + '</span></label>';
  }).join('');
  const root = document.getElementById('modalRoot');
  root.innerHTML = '<div class="modal-backdrop" data-modal-backdrop><div class="modal" style="width:500px" role="dialog" aria-modal="true">' +
    '<div class="modal-head"><h3>' + esc(title) + '</h3><span class="sub">分组 · 研究笔记 · 提醒价位</span><div class="spacer"></div><button class="icon-btn" data-action="close-modal">' + icon('x') + '</button></div>' +
    '<div class="modal-body">' +
      '<div class="form-row"><label>所属自选分组</label><div class="modal-group-grid">' + groupChecks + '</div></div>' +
      '<div class="form-row"><label>研究笔记</label><textarea class="input note-textarea" id="modalNoteText" rows="3" placeholder="记录关注逻辑、业绩催化或观察条件…">' + esc(note.text || '') + '</textarea></div>' +
      '<div class="form-split">' +
        '<div class="form-row"><label>上限提醒价（突破/止盈 ¥）</label><input class="input" id="modalAlertHigh" type="number" step="0.01" min="0" value="' + (isNum(note.alertHigh) ? note.alertHigh : '') + '" placeholder="留空不提醒" /></div>' +
        '<div class="form-row"><label>下限提醒价（关注/止损 ¥）</label><input class="input" id="modalAlertLow" type="number" step="0.01" min="0" value="' + (isNum(note.alertLow) ? note.alertLow : '') + '" placeholder="留空不提醒" /></div>' +
      '</div>' +
    '</div>' +
    '<div class="modal-foot"><span class="hint">提醒会联动本地 NLP 负面公告一并展示</span><div class="spacer"></div><button class="btn ghost" data-action="close-modal">取消</button>' +
    '<button class="btn primary" data-action="save-modal-note" data-code="' + esc(code) + '">保存</button></div>' +
  '</div></div>';
  root.dataset.open = '1';
}

async function saveSettingsFromModal() {
  const active = document.querySelector('[data-profile-card].active');
  const profile = active ? active.dataset.profileCard : state.settings.riskProfile;
  const baseUrl = (document.getElementById('llmBaseUrl') || {}).value || '';
  const model = (document.getElementById('llmModel') || {}).value || '';
  const keyInput = document.getElementById('llmKey');
  const apiKey = keyInput ? keyInput.value.trim() : '';
  const clearBox = document.getElementById('clearKey');
  const patch = { riskProfile: profile, llm: { baseUrl: baseUrl.trim(), model: model.trim() } };
  if (apiKey) patch.llm.apiKey = apiKey;
  if (clearBox && clearBox.checked) patch.llm.clearKey = true;
  const changedProfile = profile !== state.settings.riskProfile;
  try {
    const result = await API.saveSettings(patch);
    state.bootstrap.settings = result.settings;
    state.settings = result.settings;
    closeModal();
    toast('设置已保存');
    if (changedProfile) {
      state.overview = null;
      state.stocks = null;
      state.detail = null;
      state.detailCode = null;
      state.error = null;
      if (state.view === 'stock') loadDetail(parseHash().code || state.detailCode);
      else handleRoute();
    } else {
      render();
    }
  } catch (error) {
    toast('保存失败：' + cleanError(error), 'err');
  }
}

async function testLlmFromModal() {
  const result = document.getElementById('testResult');
  const baseUrl = (document.getElementById('llmBaseUrl') || {}).value || '';
  const model = (document.getElementById('llmModel') || {}).value || '';
  const keyInput = document.getElementById('llmKey');
  const apiKey = keyInput ? keyInput.value.trim() : '';
  if (!result) return;
  result.className = 'test-result show';
  result.style.color = '#8d99ad';
  result.textContent = '正在连接…';
  try {
    const response = await API.testLlm({ baseUrl, model, apiKey: apiKey || undefined });
    result.className = 'test-result ok show';
    result.textContent = '连接成功：' + (response.content || 'OK') + ' · ' + (response.model || model);
  } catch (error) {
    result.className = 'test-result err show';
    result.textContent = '连接失败：' + cleanError(error);
  }
}

/* ---------------- actions ---------------- */
async function changeProfile(key) {
  if (key === state.settings.riskProfile) return;
  const previous = state.settings.riskProfile;
  state.settings.riskProfile = key;
  try {
    const result = await API.saveSettings({ riskProfile: key });
    state.settings = result.settings;
    state.bootstrap.settings = result.settings;
    state.overview = null;
    state.stocks = null;
    state.detail = null;
    state.detailCode = null;
    state.error = null;
    toast('已切换为' + profileLabel() + '，正在重算评分');
    handleRoute();
  } catch (error) {
    state.settings.riskProfile = previous;
    toast('切换失败：' + cleanError(error), 'err');
    render();
  }
}

async function toggleWatch(code) {
  if (!code) return;
  const set = new Set(state.watchlist);
  const added = !set.has(code);
  if (added) set.add(code); else set.delete(code);
  const previous = state.watchlist;
  state.watchlist = [...set];
  updateWatchCount();
  if (state.overview && !added) {
    state.overview.watchlist = (state.overview.watchlist || []).filter((item) => item.code !== code);
  }
  if (state.view === 'stock' || state.view === 'watchlist') render();
  try {
    const res = await API.setWatchlist(state.watchlist);
    syncWatchState(res);
    toast(added ? '已加入默认自选池' : '已移出自选');
    loadOverview();
  } catch (error) {
    state.watchlist = previous;
    updateWatchCount();
    toast('操作失败：' + cleanError(error), 'err');
    render();
  }
}

async function toggleDetailGroup(code, groupId) {
  const groups = (state.watchlistMeta && state.watchlistMeta.groups) || [];
  const currentIds = groups.filter((g) => g.codes.includes(code)).map((g) => g.id);
  const nextSet = new Set(currentIds);
  if (nextSet.has(groupId)) nextSet.delete(groupId);
  else nextSet.add(groupId);
  try {
    const res = await API.setStockGroups(code, [...nextSet]);
    syncWatchState(res);
    if (state.detail && state.detail.stock.code === code && state.detail.watchMeta) {
      state.detail.watchMeta.groupIds = [...nextSet];
    }
    toast('已更新自选分组');
    render();
    loadOverview();
  } catch (error) {
    toast('更新分组失败：' + cleanError(error), 'err');
  }
}

async function saveNoteFromInputs(code, textId, highId, lowId, groupCheckboxes = null) {
  const text = (document.getElementById(textId) || {}).value || '';
  const alertHigh = (document.getElementById(highId) || {}).value || '';
  const alertLow = (document.getElementById(lowId) || {}).value || '';
  try {
    if (groupCheckboxes) {
      const ids = Array.from(groupCheckboxes).filter((el) => el.checked).map((el) => el.dataset.modalGroup);
      const groupRes = await API.setStockGroups(code, ids);
      syncWatchState(groupRes);
    }
    const res = await API.saveStockNote({ code, text, alertHigh, alertLow });
    syncWatchState(res);
    if (state.detail && state.detail.stock.code === code && state.detail.watchMeta) {
      state.detail.watchMeta.note = (res.watchlistMeta && res.watchlistMeta.notes && res.watchlistMeta.notes[code]) || null;
      state.detail.watchMeta.alerts = (res.watchlistMeta && res.watchlistMeta.alertsByCode && res.watchlistMeta.alertsByCode[code]) || [];
    }
    toast('已保存研究笔记与提醒');
    return true;
  } catch (error) {
    toast('保存失败：' + cleanError(error), 'err');
    return false;
  }
}

async function runDeep() {
  if (!state.detail) return;
  if (!state.settings.llm.hasKey) {
    toast('请先配置大模型 API Key', 'err');
    openSettings();
    return;
  }
  state.deep = { loading: true, content: '', error: '', model: '', generatedAt: null };
  renderDeepArea();
  try {
    const result = await API.deepAnalysis(state.detail.stock.code);
    state.deep = { loading: false, content: result.content, error: '', model: result.model, generatedAt: result.generatedAt };
  } catch (error) {
    state.deep = { loading: false, content: '', error: cleanError(error), model: '', generatedAt: null };
  }
  renderDeepArea();
}

function resetFilters() {
  state.filters = { board: '全部', industry: '全部', minScore: 60, maxPe: 0, minMcap: 0, minMom60: -50, q: '' };
  state.page = 1;
  render();
}

/* ---------------- event delegation ---------------- */
function onViewClick(event) {
  const actionEl = event.target.closest('[data-action]');
  if (actionEl) {
    const action = actionEl.dataset.action;
    if (action === 'go-screener') { navigate('#/screener'); return; }
    if (action === 'go-watchlist') { navigate('#/watchlist'); return; }
    if (action === 'go-dashboard') { navigate('#/dashboard'); return; }
    if (action === 'open-settings') { openSettings(); return; }
    if (action === 'close-modal') { closeModal(); return; }
    if (action === 'save-settings') { saveSettingsFromModal(); return; }
    if (action === 'test-llm') { testLlmFromModal(); return; }
    if (action === 'reveal-data') { API.revealData().then(() => toast('已打开数据目录')).catch((error) => toast(cleanError(error), 'err')); return; }
    if (action === 'retry') {
      if (state.view === 'screener') loadStocks(true);
      else loadOverview(true);
      return;
    }
    if (action === 'retry-detail' || action === 'refresh-detail') { loadDetail(state.detailCode, true); return; }
    if (action === 'fetch-stock-news') { fetchDetailStockNews(actionEl.dataset.code || state.detailCode); return; }
    if (action === 'back') {
      const target = state.lastList === 'screener'
        ? '#/screener'
        : state.lastList === 'strategies'
          ? '#/strategies/' + (state.strategy.selected || 'technical')
          : state.lastList === 'watchlist'
            ? '#/watchlist' + (state.watchlistGroup && state.watchlistGroup !== 'all' ? '/' + state.watchlistGroup : '')
            : '#/dashboard';
      navigate(target);
      return;
    }
    if (action === 'toggle-watch') { toggleWatch(actionEl.dataset.code || state.detailCode); return; }
    if (action === 'remove-watch') { event.stopPropagation(); toggleWatch(actionEl.dataset.code); return; }
    if (action === 'toggle-detail-group') { toggleDetailGroup(actionEl.dataset.code, actionEl.dataset.groupId); return; }
    if (action === 'save-detail-note') {
      saveNoteFromInputs(actionEl.dataset.code || state.detailCode, 'detailNoteText', 'detailAlertHigh', 'detailAlertLow')
        .then((ok) => { if (ok) { render(); loadOverview(); } });
      return;
    }
    if (action === 'open-note-modal') { event.stopPropagation(); openNoteModal(actionEl.dataset.code); return; }
    if (action === 'new-watch-group') { openGroupModal('create'); return; }
    if (action === 'rename-watch-group') { openGroupModal('rename', actionEl.dataset.groupId); return; }
    if (action === 'delete-watch-group') {
      const gid = actionEl.dataset.groupId;
      API.deleteWatchGroup(gid).then((res) => {
        syncWatchState(res);
        state.watchlistGroup = 'all';
        toast('已删除自定义分组');
        navigate('#/watchlist');
        loadOverview();
      }).catch((err) => toast(cleanError(err), 'err'));
      return;
    }
    if (action === 'reset-filters') { resetFilters(); return; }
    if (action === 'deep') { runDeep(); return; }
    if (action === 'sync-history') { startHistorySync(); return; }
    if (action === 'refresh-technical') { refreshTechnical(); return; }
    if (action === 'run-backtest') { runTechnicalBacktest(true); return; }
    if (action === 'scan-nlp') { scanNlp(); return; }
    if (action === 'nlp-llm') { runNlpLlm(); return; }
    if (action === 'load-ml') { loadMl(true); return; }
    if (action === 'toggle-ml-risk') { toggleMlRiskControl(); return; }
    if (action === 'load-resonance') { loadResonance(); return; }
    if (action === 'load-tracker') { loadTracker(); return; }
    if (action === 'capture-tracker') { captureTrackerSnapshots(); return; }
    if (action === 'export-screener-csv') {
      if (exportScreenerCSV()) toast('已导出选股 CSV');
      return;
    }
    if (action === 'workspace-open-detail') {
      const code = state.workspaceDetail?.stock?.code || state.workspaceCode;
      if (code) navigate('#/stock/' + code);
      return;
    }
    if (action === 'workspace-reset-layout') {
      resetWorkspaceLayout(state);
      toast('工作台布局已重置');
      return;
    }
  }

  const sectorModeEl = event.target.closest('[data-sector-mode]');
  if (sectorModeEl) {
    state.sectorViewMode = sectorModeEl.dataset.sectorMode === 'list' ? 'list' : 'treemap';
    render();
    return;
  }

  const klineMainEl = event.target.closest('[data-kline-main]');
  if (klineMainEl) {
    state.klineMain = klineMainEl.dataset.klineMain || 'MA';
    $$('[data-kline-main]').forEach((item) => item.classList.toggle('active', item === klineMainEl));
    if (state.klineCtrl) state.klineCtrl.setMainIndicator(state.klineMain);
    else drawDetailCharts(state);
    return;
  }

  const klineSubEl = event.target.closest('[data-kline-sub]');
  if (klineSubEl) {
    state.klineSub = klineSubEl.dataset.klineSub || 'VOL';
    $$('[data-kline-sub]').forEach((item) => item.classList.toggle('active', item === klineSubEl));
    if (state.klineCtrl) state.klineCtrl.setSubIndicator(state.klineSub);
    else drawDetailCharts(state);
    return;
  }

  const watchGroupTab = event.target.closest('[data-select-watch-group]');
  if (watchGroupTab) {
    const gid = watchGroupTab.dataset.selectWatchGroup || 'all';
    state.watchlistGroup = gid;
    navigate(gid === 'all' ? '#/watchlist' : '#/watchlist/' + gid);
    return;
  }

  const trackerFilterEl = event.target.closest('[data-tracker-filter]');
  if (trackerFilterEl) {
    state.strategy.trackerFilter = trackerFilterEl.dataset.trackerFilter || 'all';
    render();
    return;
  }

  const trackerToggleEl = event.target.closest('[data-tracker-toggle]');
  if (trackerToggleEl) {
    const id = trackerToggleEl.dataset.trackerToggle;
    state.strategy.trackerExpandedId = state.strategy.trackerExpandedId === id ? null : id;
    render();
    return;
  }

  const rangeEl = event.target.closest('[data-range]');
  if (rangeEl) {
    state.chartCount = Number(rangeEl.dataset.range);
    $$('[data-range]').forEach((item) => item.classList.toggle('active', item === rangeEl));
    if (state.klineCtrl) state.klineCtrl.setVisibleCount(state.chartCount);
    else drawDetailCharts(state);
    return;
  }

  const profileEl = event.target.closest('[data-profile]');
  if (profileEl) { changeProfile(profileEl.dataset.profile); return; }

  const boardEl = event.target.closest('[data-board]');
  if (boardEl) {
    state.filters.board = boardEl.dataset.board;
    state.page = 1;
    render();
    return;
  }

  const sortEl = event.target.closest('[data-sort]');
  if (sortEl) {
    const key = sortEl.dataset.sort;
    if (!key) return;
    if (state.sort.key === key) state.sort.dir = state.sort.dir === 'desc' ? 'asc' : 'desc';
    else { state.sort.key = key; state.sort.dir = 'desc'; }
    state.page = 1;
    renderScreenerTableOnly(state);
    return;
  }

  const pageEl = event.target.closest('[data-page]');
  if (pageEl) {
    const value = pageEl.dataset.page;
    const totalPages = Math.max(1, Math.ceil((state.stocks ? state.stocks.stocks.length : 0) / state.pageSize));
    if (value === 'prev') state.page = Math.max(1, state.page - 1);
    else if (value === 'next') state.page = Math.min(totalPages, state.page + 1);
    else state.page = Number(value);
    renderScreenerTableOnly(state);
    const wrap = document.querySelector('.content');
    if (wrap) wrap.scrollTop = 0;
    return;
  }

  const sectorEl = event.target.closest('[data-sector]');
  if (sectorEl) {
    selectSectorFromDashboard(sectorEl.dataset.sector);
    return;
  }

  const codeEl = event.target.closest('[data-code]');
  if (codeEl && codeEl.dataset.code) {
    navigate('#/stock/' + codeEl.dataset.code);
  }
}

function onViewChange(event) {
  const select = event.target.closest('[data-filter]');
  if (!select) return;
  const key = select.dataset.filter;
  state.filters[key] = key === 'maxPe' ? Number(select.value) : select.value;
  state.page = 1;
  renderScreenerTableOnly(state);
}

function onViewInput(event) {
  if (event.target.id === 'screenerSearch') {
    state.filters.q = event.target.value;
    state.page = 1;
    renderScreenerTableOnly(state);
    return;
  }
  const range = event.target.closest('[data-filter-range]');
  if (range) {
    const key = range.dataset.filterRange;
    const value = Number(range.value);
    state.filters[key] = value;
    state.page = 1;
    const output = document.querySelector('[data-output="' + key + '"]');
    if (output) {
      if (key === 'minMom60' && value <= -50) output.textContent = '不限';
      else if (key === 'minMcap') output.textContent = value + ' 亿';
      else if (key === 'minMom60') output.textContent = value + '%';
      else output.textContent = String(value);
    }
    renderScreenerTableOnly(state);
  }
}

/* ---------------- search ---------------- */
function hideSearch() {
  state.search.open = false;
  const drop = document.getElementById('searchDrop');
  if (drop) drop.classList.remove('open');
}

function renderSearchDrop() {
  const drop = document.getElementById('searchDrop');
  if (!drop) return;
  if (!state.search.open || !state.search.items.length) {
    drop.classList.remove('open');
    return;
  }
  drop.innerHTML = state.search.items.map((item, index) =>
    '<div class="search-hit ' + (index === state.search.index ? 'active' : '') + '" data-code="' + esc(item.code) + '">' +
    '<b>' + esc(item.name) + '</b><span class="code">' + esc(item.code) + '</span>' +
    '<span class="pct ' + tone(item.pct) + '">' + fmtPct(item.pct) + '</span></div>'
  ).join('');
  drop.classList.add('open');
}

async function performSearch(query) {
  const text = query.trim();
  if (!text) {
    state.search.items = [];
    hideSearch();
    return;
  }
  try {
    const items = await API.search(text, 8);
    state.search.items = items;
    state.search.index = 0;
    state.search.open = items.length > 0;
    renderSearchDrop();
  } catch {
    hideSearch();
  }
}

function selectSearch(code) {
  hideSearch();
  const input = document.getElementById('searchInput');
  if (input) { input.value = ''; input.blur(); }
  navigate('#/stock/' + code);
}

/* ---------------- events & lifecycle ---------------- */
let resizeTimer = null;
function bindEvents() {
  document.getElementById('nav').addEventListener('click', (event) => {
    const toggle = event.target.closest('[data-group-toggle]');
    if (toggle) {
      toggleNavGroup(toggle.dataset.groupToggle);
      return;
    }
    const strategyItem = event.target.closest('[data-strategy]');
    if (strategyItem) {
      setNavGroup('strategies', true);
      navigate('#/strategies/' + strategyItem.dataset.strategy);
      return;
    }
    const watchGroupItem = event.target.closest('[data-watch-group]');
    if (watchGroupItem) {
      setNavGroup('watchlist', true);
      const gid = watchGroupItem.dataset.watchGroup;
      navigate(gid === 'default' && state.watchlistGroup === 'all' ? '#/watchlist/default' : '#/watchlist/' + gid);
      return;
    }
    const item = event.target.closest('[data-view]');
    if (!item) return;
    navigate('#/' + item.dataset.view);
  });
  document.getElementById('settingsBtn').addEventListener('click', openSettings);
  document.getElementById('refreshBtn').addEventListener('click', () => refreshCurrent(true));
  document.getElementById('searchDrop').addEventListener('click', (event) => {
    const hit = event.target.closest('[data-code]');
    if (hit) selectSearch(hit.dataset.code);
  });

  const searchInput = document.getElementById('searchInput');
  searchInput.addEventListener('input', () => {
    clearTimeout(state.search.timer);
    const value = searchInput.value;
    state.search.timer = setTimeout(() => performSearch(value), 180);
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (state.search.items.length) {
        state.search.open = true;
        state.search.index = (state.search.index + 1) % state.search.items.length;
        renderSearchDrop();
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (state.search.items.length) {
        state.search.open = true;
        state.search.index = (state.search.index - 1 + state.search.items.length) % state.search.items.length;
        renderSearchDrop();
      }
    } else if (event.key === 'Enter') {
      if (state.search.items.length) selectSearch(state.search.items[state.search.index].code);
    } else if (event.key === 'Escape') {
      hideSearch();
      searchInput.blur();
    }
  });
  searchInput.addEventListener('focus', () => {
    if (state.search.items.length) { state.search.open = true; renderSearchDrop(); }
  });
  searchInput.addEventListener('blur', () => setTimeout(() => {
    const drop = document.getElementById('searchDrop');
    if (drop) drop.classList.remove('open');
  }, 180));

  const view = document.getElementById('view');
  view.addEventListener('click', onViewClick);
  view.addEventListener('change', onViewChange);
  view.addEventListener('input', onViewInput);

  const modalRoot = document.getElementById('modalRoot');
  modalRoot.addEventListener('click', async (event) => {
    if (event.target.matches('[data-modal-backdrop]')) { closeModal(); return; }
    const actionEl = event.target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === 'close-modal') closeModal();
      else if (action === 'save-settings') saveSettingsFromModal();
      else if (action === 'test-llm') testLlmFromModal();
      else if (action === 'reveal-data') API.revealData().then(() => toast('已打开数据目录')).catch((error) => toast(cleanError(error), 'err'));
      else if (action === 'confirm-watch-group') {
        const mode = actionEl.dataset.mode;
        const gid = actionEl.dataset.groupId;
        const name = ((document.getElementById('watchGroupNameInput') || {}).value || '').trim();
        try {
          if (mode === 'rename') {
            const res = await API.renameWatchGroup(gid, name);
            syncWatchState(res);
            toast('分组已重命名');
          } else {
            const res = await API.createWatchGroup(name);
            syncWatchState(res);
            state.watchlistGroup = res.groupId || 'all';
            toast('已创建分组「' + name + '」');
          }
          closeModal();
          render();
        } catch (error) {
          toast(cleanError(error), 'err');
        }
      } else if (action === 'save-modal-note') {
        const code = actionEl.dataset.code;
        const checks = modalRoot.querySelectorAll('[data-modal-group]');
        const ok = await saveNoteFromInputs(code, 'modalNoteText', 'modalAlertHigh', 'modalAlertLow', checks);
        if (ok) {
          closeModal();
          render();
          loadOverview();
        }
      }
      return;
    }
    const profileCard = event.target.closest('[data-profile-card]');
    if (profileCard) {
      document.querySelectorAll('[data-profile-card]').forEach((card) => card.classList.toggle('active', card === profileCard));
    }
  });

  window.addEventListener('hashchange', handleRoute);
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (state.view === 'dashboard' && state.overview) drawDashboardCharts(state, selectSectorFromDashboard);
    }, 180);
  });

  setupCommandPalette();

  document.addEventListener('keydown', (event) => {
    const meta = event.metaKey || event.ctrlKey;
    if (meta && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openCommandPalette();
      return;
    }
    if (meta && event.key === ',') { event.preventDefault(); openSettings(); return; }
    if (meta && event.key === '1') { event.preventDefault(); navigate('#/screener'); return; }
    if (meta && event.key === '2') { event.preventDefault(); navigate('#/watchlist'); return; }
    if (meta && event.key === '3') { event.preventDefault(); navigate('#/dashboard'); return; }
    if (meta && event.key === '4') { event.preventDefault(); navigate('#/strategies/' + (state.strategy.selected || 'resonance')); return; }
    if (meta && event.key === '5') { event.preventDefault(); navigate('#/strategies/tracker'); return; }
    if (meta && event.key === '6') { event.preventDefault(); navigate('#/workspace'); return; }
    if (event.key === 'Escape') {
      if (document.getElementById('modalRoot').dataset.open) { closeModal(); return; }
      hideSearch();
    }
  });
}

let paletteTimer = null;

function staticPaletteCommands() {
  return [
    { id: 'nav-dash', title: '市场概览', section: '导航', hotkey: 'cmd+3', handler: () => navigate('#/dashboard') },
    { id: 'nav-screener', title: 'AI 选股筛选器', section: '导航', hotkey: 'cmd+1', handler: () => navigate('#/screener') },
    { id: 'nav-workspace', title: '分屏看盘工作台', section: '导航', hotkey: 'cmd+6', handler: () => navigate('#/workspace') },
    { id: 'nav-watch', title: '我的自选与分组', section: '导航', hotkey: 'cmd+2', handler: () => navigate('#/watchlist') },
    { id: 'nav-res', title: '策略中心 · 三策共振合成', section: '导航', hotkey: 'cmd+4', handler: () => navigate('#/strategies/resonance') },
    { id: 'nav-tech', title: '策略中心 · 量价技术', section: '导航', handler: () => navigate('#/strategies/technical') },
    { id: 'nav-ml', title: '策略中心 · LightGBM 机器学习', section: '导航', handler: () => navigate('#/strategies/ml') },
    { id: 'nav-nlp', title: '策略中心 · NLP 舆情雷达', section: '导航', handler: () => navigate('#/strategies/nlp') },
    { id: 'nav-tracker', title: '策略中心 · 历史信号实盘跟踪', section: '导航', hotkey: 'cmd+5', handler: () => navigate('#/strategies/tracker') },
    { id: 'act-refresh', title: '刷新当前页面行情', section: '操作', hotkey: 'cmd+r', handler: () => refreshCurrent(true) },
    { id: 'act-settings', title: '打开设置与大模型配置', section: '操作', hotkey: 'cmd+,', handler: () => openSettings() },
    { id: 'act-capture', title: '归档今日策略快照', section: '操作', handler: () => { navigate('#/strategies/tracker'); captureTrackerSnapshots(); } },
    { id: 'act-ml-risk', title: '切换 ML 行业集中度与择时风控', section: '操作', handler: () => { navigate('#/strategies/ml'); toggleMlRiskControl(); } },
    { id: 'act-csv', title: '导出当前选股结果 CSV', section: '操作', handler: () => { if (state.view !== 'screener') navigate('#/screener'); else if (exportScreenerCSV()) toast('已导出选股 CSV'); } },
    { id: 'prof-cons', title: '切换投研风格：稳健', section: '操作', handler: () => changeProfile('conservative') },
    { id: 'prof-bal', title: '切换投研风格：均衡', section: '操作', handler: () => changeProfile('balanced') },
    { id: 'prof-agg', title: '切换投研风格：进取', section: '操作', handler: () => changeProfile('aggressive') }
  ];
}

function setupCommandPalette() {
  const palette = document.getElementById('cmdPalette');
  if (!palette) return;
  const baseCommands = staticPaletteCommands();
  palette.data = baseCommands;
  palette.addEventListener('change', (event) => {
    const q = String(event.detail?.search || '').trim();
    clearTimeout(paletteTimer);
    if (!q) {
      palette.data = baseCommands;
      return;
    }
    paletteTimer = setTimeout(async () => {
      try {
        const items = await API.search(q, 8);
        const stockCmds = (items || []).map((item) => ({
          id: 'stock-' + item.code,
          title: item.name + ' (' + item.code + ')',
          section: '股票搜索',
          keywords: item.code + ' ' + item.name + ' ' + (item.industry || ''),
          handler: () => navigate('#/stock/' + item.code)
        }));
        palette.data = [...stockCmds, ...baseCommands];
      } catch {
        palette.data = baseCommands;
      }
    }, 180);
  });
}

function openCommandPalette() {
  const palette = document.getElementById('cmdPalette');
  if (palette && typeof palette.open === 'function') {
    palette.open();
    return;
  }
  const input = document.getElementById('searchInput');
  if (input) { input.focus(); input.select(); }
}

async function refreshCurrent(manual) {
  const button = document.getElementById('refreshBtn');
  if (button) button.classList.add('spinning');
  try {
    if (state.view === 'stock') await loadDetail(state.detailCode, true);
    else if (state.view === 'workspace') await loadWorkspaceStock(state.workspaceCode, true);
    else if (state.view === 'screener') await loadStocks(true);
    else if (state.view === 'strategies') {
      const sel = state.strategy.selected || 'technical';
      if (sel === 'resonance') await loadResonance();
      else if (sel === 'ml') await loadMl(true);
      else if (sel === 'nlp') await loadNlp();
      else if (sel === 'tracker') await loadTracker();
      else await refreshTechnical();
    } else await loadOverview(true);
    if (manual && state.view !== 'strategies') toast('行情已更新');
  } catch (error) {
    if (manual) toast('刷新失败：' + cleanError(error), 'err');
  } finally {
    if (button) button.classList.remove('spinning');
  }
}

function startAutoRefresh() {
  setInterval(() => {
    if (document.hidden) return;
    if (!state.settings.autoRefresh) return;
    const status = activeStatus();
    if (status.key !== 'open') return;
    if (state.view === 'dashboard') loadOverview(true);
    else if (state.view === 'screener' && state.stocks && Date.now() - state.stocks.updatedAt > 120000) loadStocks(true);
  }, 120000);
}

function applyPlatformLabels(platform) {
  if (platform === 'darwin') {
    document.documentElement.classList.add('platform-mac');
    return;
  }
  if (platform !== 'win32') return;
  document.documentElement.classList.add('platform-win');
  const input = document.getElementById('searchInput');
  if (input) input.placeholder = '搜索代码 / 名称  Ctrl K';
  const shortcut = document.querySelector('.nav-item kbd');
  if (shortcut) shortcut.textContent = 'Ctrl 1';
}

function bindNativePlatformEvents() {
  if (typeof API.onFullscreenChange === 'function') {
    API.onFullscreenChange((isFull) => {
      document.documentElement.classList.toggle('is-fullscreen', Boolean(isFull));
    });
  }
  if (typeof API.onMenuCommand === 'function') {
    API.onMenuCommand((command) => {
      if (!command) return;
      if (command === 'open-settings') openSettings();
      else if (command === 'focus-search') {
      openCommandPalette();
    } else if (command === 'refresh') {
        refreshCurrent(true);
      } else if (String(command).startsWith('route:')) {
        navigate(String(command).slice(6));
      }
    });
  }
}

async function init() {
  installLucideSprite();
  bindEvents();
  bindNativePlatformEvents();
  render();
  const bootMsg = document.getElementById('bootMsg');
  const bootBar = document.getElementById('bootBar');
  API.onScanProgress((payload) => {
    state.scan = payload;
    if (bootMsg) bootMsg.textContent = payload.label + ' ' + payload.done + ' / ' + payload.total + ' …';
    if (bootBar) bootBar.style.width = Math.max(4, Math.min(100, (payload.done / Math.max(1, payload.total)) * 100)) + '%';
    const engineMeta = document.getElementById('engineMeta');
    if (engineMeta) engineMeta.textContent = '扫描 ' + payload.done + ' / ' + payload.total + ' 页';
  });
  API.onHistoryProgress(handleHistoryProgress);
  API.onNlpProgress(handleNlpProgress);

  try {
    const bootstrap = await API.bootstrap();
    state.bootstrap = bootstrap;
    state.settings = bootstrap.settings;
    syncWatchState({ watchlist: bootstrap.watchlist || [], watchlistMeta: bootstrap.watchlistMeta });
    state.strategy.status = bootstrap.history || null;
    applyPlatformLabels(bootstrap.platform);
    updateWatchCount();
    handleRoute();
    if (bootBar) bootBar.style.width = '100%';
  } catch (error) {
    state.error = cleanError(error);
    render();
    showBootError(error);
  }
  startAutoRefresh();
}

init();
