import { drawSpark, drawCandles, drawRadar, drawEquityCurve } from './charts.js';

const API = window.stockAPI;

// 在首屏渲染前标记平台，避免侧栏顶部红绿灯预留空间闪动。
const IS_WINDOWS = /Windows/i.test(navigator.userAgent);
const IS_MAC = /Macintosh|Mac OS X/i.test(navigator.userAgent);
if (IS_WINDOWS) document.documentElement.classList.add('platform-win');
if (IS_MAC) document.documentElement.classList.add('platform-mac');

const VIEW_META = {
  dashboard: { title: '市场概览', sub: 'A 股全市场 · AI 多因子雷达' },
  screener: { title: 'AI 选股', sub: '六因子模型 · 全市场扫描' },
  strategies: { title: '策略中心', sub: '共振合成 · 量价技术 · 机器学习 · NLP 舆情 · 信号跟踪' },
  watchlist: { title: '我的自选', sub: '重点跟踪标的' },
  stock: { title: '个股研判', sub: 'AI 深度分析' }
};

const state = {
  bootstrap: null,
  settings: { riskProfile: 'balanced', autoRefresh: true, llm: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', hasKey: false } },
  watchlist: [],
  overview: null,
  stocks: null,
  industries: [],
  detail: null,
  detailCode: null,
  detailRequest: 0,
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
    nlp: null,
    nlpLoading: false,
    nlpScanning: false,
    nlpProgress: null,
    nlpLlmLoading: false,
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

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const icon = (name, cls = '') => '<svg class="ic ' + cls + '"><use href="#i-' + name + '"/></svg>';
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function fmtPrice(value) {
  if (!isNum(value)) return '--';
  return value.toFixed(value >= 1000 ? 2 : value >= 100 ? 2 : 2);
}
function fmtPct(value, digits = 2) {
  if (!isNum(value)) return '--';
  return (value > 0 ? '+' : '') + value.toFixed(digits) + '%';
}
function fmtAmount(value) {
  if (!isNum(value)) return '--';
  if (Math.abs(value) >= 1e12) return (value / 1e12).toFixed(2) + ' 万亿';
  if (Math.abs(value) >= 1e8) return (value / 1e8).toFixed(2) + ' 亿';
  if (Math.abs(value) >= 1e4) return (value / 1e4).toFixed(1) + ' 万';
  return value.toFixed(0);
}
function fmtCap(value) {
  if (!isNum(value)) return '--';
  if (value >= 1e12) return (value / 1e12).toFixed(2) + ' 万亿';
  return (value / 1e8).toFixed(0) + ' 亿';
}
function fmtInt(value) {
  if (!isNum(value)) return '--';
  return value.toLocaleString('zh-CN');
}
function tone(value) {
  if (!isNum(value)) return 'flat';
  return value > 0.001 ? 'up' : value < -0.001 ? 'down' : 'flat';
}
function scoreTone(value) {
  return value >= 75 ? 'high' : value >= 60 ? 'mid' : 'low';
}
function timeOf(ts) {
  if (!ts) return '--:--';
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
}
function tagClass(text) {
  if (/涨停|强势|资金流入|高ROE/.test(text)) return 'tag gold';
  if (/ST|退市|风险|亏损|流出/.test(text)) return 'tag red';
  if (/低估|高质|业绩/.test(text)) return 'tag blue';
  if (/高波动|高换手|弱势/.test(text)) return 'tag green';
  return 'tag';
}
function cleanError(error) {
  const text = String((error && error.message) || error || '未知错误');
  return text
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '');
}
function profileLabel() {
  const profiles = (state.bootstrap && state.bootstrap.profiles) || {};
  return (profiles[state.settings.riskProfile] && profiles[state.settings.riskProfile].label) || '均衡型';
}
function activeStatus() {
  return (state.overview && state.overview.status) || (state.bootstrap && state.bootstrap.status) || { key: 'closed', label: '数据加载中', date: '' };
}

function toast(message, type = 'ok') {
  const root = $('#toastRoot');
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.innerHTML = icon(type === 'err' ? 'alert' : type === 'ok' ? 'check' : 'info') + '<span>' + esc(message) + '</span>';
  root.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  }, 3200);
}

function updateWatchCount() {
  const el = $('#watchCount');
  if (el) el.textContent = String(state.watchlist.length);
  const sub = $('#watchSubCount');
  if (sub) sub.textContent = String(state.watchlist.length);
}

function setNavGroup(name, expanded) {
  const group = document.querySelector('[data-nav-group="' + name + '"]');
  if (!group) return;
  group.classList.toggle('collapsed', !expanded);
  const toggle = group.querySelector('[data-group-toggle]');
  if (toggle) toggle.setAttribute('aria-expanded', String(expanded));
}

function toggleNavGroup(name) {
  const group = document.querySelector('[data-nav-group="' + name + '"]');
  if (!group) return;
  setNavGroup(name, group.classList.contains('collapsed'));
}

function setStatus(status) {
  const el = $('#marketStatus');
  if (!el || !status) return;
  el.className = 'status-pill ' + status.key;
  el.innerHTML = '<span class="dot"></span><span>' + esc(status.label) + (status.date ? ' · ' + esc(status.date.slice(5)) : '') + '</span>';
}

function pageMeta() {
  if (state.view === 'stock') {
    const stock = state.detail && state.detail.stock;
    return {
      title: stock ? stock.name + ' · 研判' : '个股研判',
      sub: stock ? stock.code + ' · ' + stock.industry + ' · AI 六因子分析' : '正在加载个股数据…'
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
  if (state.view === 'watchlist') {
    return { title: '我的自选', sub: '跟踪 ' + state.watchlist.length + ' 只标的 · 实时评分' };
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
    watchGroup.querySelectorAll('[data-view="watchlist"]').forEach((item) => item.classList.toggle('active', active));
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
  if (state.view === 'stock' && !state.detail) return;
  if ((state.view === 'dashboard' || state.view === 'watchlist') && !state.overview) return;
  if (state.view === 'screener' && !state.stocks) return;
  if (state.view === 'strategies') {
    if (!state.strategy.status) return;
    const selected = state.strategy.selected || 'technical';
    if (state.strategy.status.ready) {
      if (selected === 'technical' && !state.strategy.live) return;
      if (selected === 'ml' && !state.strategy.ml) return;
    }
    if (selected === 'nlp' && !state.strategy.nlp) return;
  }
  requestAnimationFrame(() => {
    window.__APP_READY_ROUTE__ = location.hash || '#/dashboard';
    window.__APP_READY__ = true;
  });
}

let bootHidden = false;
function hideBoot() {
  if (bootHidden) return;
  bootHidden = true;
  const boot = $('#boot');
  if (boot) {
    boot.classList.add('hidden');
    setTimeout(() => boot.remove(), 600);
  }
}
function showBootError(message) {
  hideBoot();
  const view = $('#view');
  if (view) {
    view.innerHTML = '<div class="error-panel">' + icon('alert') + '<h3>行情数据加载失败</h3><p>' + esc(message) + '</p><button class="btn primary" data-action="retry">重新加载</button></div>';
  }
}

async function loadOverview(force = false) {
  if (state.loadingOverview) return;
  state.loadingOverview = true;
  if (!state.overview) render();
  try {
    const data = await API.overview({ force });
    state.overview = data;
    state.error = null;
  } catch (error) {
    state.error = cleanError(error);
  } finally {
    state.loadingOverview = false;
    render();
    hideBoot();
    markReady();
  }
}

async function loadStocks(force = false) {
  if (state.loadingStocks) return;
  state.loadingStocks = true;
  if (!state.stocks) render();
  try {
    const data = await API.stocks({ force });
    state.stocks = data;
    const counts = new Map();
    for (const stock of data.stocks) counts.set(stock.industry, (counts.get(stock.industry) || 0) + 1);
    state.industries = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
    state.error = null;
  } catch (error) {
    state.error = cleanError(error);
  } finally {
    state.loadingStocks = false;
    render();
    hideBoot();
    markReady();
  }
}

async function loadDetail(code, force = false) {
  const request = ++state.detailRequest;
  state.loadingDetail = true;
  state.detailError = null;
  if (state.detailCode !== code) {
    state.detail = null;
    state.deep = { loading: false, content: '', error: '', model: '', generatedAt: null };
  }
  state.detailCode = code;
  render();
  try {
    const data = await API.detail(code, force);
    if (request !== state.detailRequest) return;
    state.detail = data;
    state.detailError = null;
    state.chartCount = Math.min(state.chartCount, data.bars.length);
  } catch (error) {
    if (request !== state.detailRequest) return;
    state.detailError = cleanError(error);
  } finally {
    if (request === state.detailRequest) {
      state.loadingDetail = false;
      render();
      hideBoot();
      markReady();
    }
  }
}

function parseHash() {
  const hash = (location.hash || '#/dashboard').replace(/^#\/?/, '');
  const parts = hash.split('/').filter(Boolean);
  if (parts[0] === 'stock' && parts[1]) return { view: 'stock', code: parts[1] };
  if (parts[0] === 'screener') return { view: 'screener' };
  if (parts[0] === 'strategies') {
    const strategy = ['resonance', 'technical', 'ml', 'nlp', 'tracker'].includes(parts[1]) ? parts[1] : 'technical';
    return { view: 'strategies', strategy };
  }
  if (parts[0] === 'watchlist') return { view: 'watchlist' };
  return { view: 'dashboard' };
}

function handleRoute() {
  const route = parseHash();
  if (route.view !== 'stock' && state.view !== 'stock') state.lastList = state.view;
  state.view = route.view;
  window.__APP_READY__ = false;
  if (route.view === 'stock') {
    if (state.loadingDetail && state.detailCode === route.code) render();
    else if (route.code !== state.detailCode || !state.detail) loadDetail(route.code);
    else render();
  } else {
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
  if (location.hash === hash) {
    handleRoute();
  } else {
    location.hash = hash;
  }
}

/* ---------------- dashboard ---------------- */
function statCard(label, value, sub, accent, iconName) {
  return '<div class="stat-card' + (accent ? ' accent' : '') + '">' +
    '<div class="stat-label">' + icon(iconName) + esc(label) + '</div>' +
    '<div class="stat-value">' + value + '</div>' +
    '<div class="stat-sub">' + esc(sub) + '</div>' +
    '</div>';
}

function renderDashboard() {
  const data = state.overview;
  if (!data) {
    if (state.error) return '<div class="error-panel">' + icon('alert') + '<h3>行情数据加载失败</h3><p>' + esc(state.error) + '</p><button class="btn primary" data-action="retry">重新加载</button></div>';
    return dashboardSkeleton();
  }
  const b = data.breadth;
  const upPct = b.total ? (b.up / b.total) * 100 : 0;
  const downPct = b.total ? (b.down / b.total) * 100 : 0;
  const flatPct = Math.max(0, 100 - upPct - downPct);
  const maxSectorPct = Math.max(...data.sectors.map((s) => Math.abs(s.pct || 0)), 1);

  const indices = (data.indices || []).map((item) => {
    const t = tone(item.pct);
    return '<div class="index-card">' +
      '<div class="top"><span class="name">' + esc(item.short || item.name) + '</span><span class="pct ' + t + '">' + fmtPct(item.pct) + '</span></div>' +
      '<div class="price">' + (isNum(item.price) ? item.price.toFixed(2) : '--') + '</div>' +
      '<canvas class="spark" data-spark-index="' + esc(item.code) + '"></canvas>' +
      '</div>';
  }).join('');

  const picks = (data.picks || []).map((stock, index) => {
    const tags = (stock.tags || []).slice(0, 2).map((tag) => '<span class="' + tagClass(tag) + '">' + esc(tag) + '</span>').join('');
    return '<div class="pick-row" data-code="' + esc(stock.code) + '">' +
      '<div class="pick-rank">' + String(index + 1).padStart(2, '0') + '</div>' +
      '<div class="pick-main">' +
      '<div class="pick-title"><strong>' + esc(stock.name) + '</strong><span>' + esc(stock.code) + ' · ' + esc(stock.board) + '</span></div>' +
      '<div class="pick-tags">' + tags + '</div>' +
      '</div>' +
      '<canvas class="pick-spark" data-spark-pick="' + esc(stock.code) + '"></canvas>' +
      '<div class="pick-score"><div class="score-line"><b>' + stock.score.toFixed(1) + '</b><span>AI</span></div><div class="score-track"><i style="width:' + clamp(stock.score, 0, 100) + '%"></i></div></div>' +
      '<div class="pick-quote"><strong>' + fmtPrice(stock.price) + '</strong><span class="' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '</span></div>' +
      icon('chevron-right', 'chev') +
      '</div>';
  }).join('');

  const sectors = (data.sectors || []).slice(0, 8).map((sector, index) => {
    const up = (sector.pct || 0) >= 0;
    return '<div class="sector-row ' + (up ? '' : 'down') + '" data-sector="' + esc(sector.name) + '">' +
      '<span class="sector-idx">' + String(index + 1).padStart(2, '0') + '</span>' +
      '<div><div class="sector-name">' + esc(sector.name) + '</div>' +
      '<div class="sector-leader">领涨 <b>' + esc(sector.leader || '--') + '</b><em>' + fmtPct(sector.leaderPct) + '</em></div></div>' +
      '<div class="sector-bar"><i style="width:' + clamp((Math.abs(sector.pct || 0) / maxSectorPct) * 100, 4, 100) + '%"></i></div>' +
      '<span class="sector-pct ' + tone(sector.pct) + '">' + fmtPct(sector.pct) + '</span>' +
      '</div>';
  }).join('');

  const watchRows = (data.watchlist || []).slice(0, 4).map((stock) =>
    '<div class="watch-mini-row" data-code="' + esc(stock.code) + '">' +
    '<div class="w-name"><b>' + esc(stock.name) + '</b><span>' + esc(stock.code) + '</span></div>' +
    '<div class="w-price">' + fmtPrice(stock.price) + '<em class="' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '</em></div>' +
    '</div>'
  ).join('');

  const watchBody = data.watchlist && data.watchlist.length
    ? '<div class="watch-mini">' + watchRows + '</div>'
    : '<div class="empty-state" style="padding:22px 10px 16px">' +
      '<div class="orb">' + icon('star') + '</div>' +
      '<p>还没有自选股，点击任意个股右上角「加自选」开始跟踪。</p>' +
      '<button class="btn sm" data-action="go-screener">去 AI 选股</button>' +
      '</div>';

  return '<div class="dash view-enter">' +
    '<div class="hero">' +
      '<article class="regime-card">' +
        '<div class="eyebrow">' + icon('sparkles') + 'AI MARKET RADAR<span class="live">· 实时</span></div>' +
        '<div class="regime-top">' +
          '<div class="regime-main">' +
            '<div class="regime-title"><span class="regime-label ' + esc(data.regime.tone) + '">' + esc(data.regime.label) + '</span><h2>' + data.regime.score + '</h2><span class="score-num">/ 100</span></div>' +
            '<p class="regime-narrative">' + esc(data.regime.narrative) + '</p>' +
          '</div>' +
          '<div class="position-box"><span>建议总仓位</span><strong>' + esc(data.regime.position) + '</strong><small>基于市场广度与指数趋势动态调整</small></div>' +
        '</div>' +
        '<div class="regime-foot">' +
          '<div class="breadth-bar"><i class="up-bar" style="width:' + upPct + '%"></i><i class="flat-bar" style="width:' + flatPct + '%"></i><i class="down-bar" style="width:' + downPct + '%"></i></div>' +
          '<span><b class="tick">' + fmtInt(b.up) + '</b> 涨</span><span><b class="tick">' + fmtInt(b.down) + '</b> 跌</span>' +
          '<span>涨停 <b class="tick up">' + b.limitUp + '</b></span><span>跌停 <b class="tick down">' + b.limitDown + '</b></span>' +
        '</div>' +
      '</article>' +
      '<div class="stat-grid">' +
        statCard('上涨家数', '<span class="up">' + fmtInt(b.up) + '</span>', '上涨占比 ' + (b.upRatio * 100).toFixed(1) + '%', false, 'activity') +
        statCard('涨停家数', '<span class="up">' + b.limitUp + '</span>', '跌停 ' + b.limitDown + ' 家 · 情绪强度', false, 'zap') +
        statCard('全市场成交额', fmtAmount(b.totalAmount).replace(' 万亿', '<small style="font-size:9px"> 万亿</small>'), '沪深京合计 · ' + fmtInt(b.total) + ' 只', false, 'wallet') +
        statCard('涨跌中位数', '<span class="' + tone(b.medianPct) + '">' + fmtPct(b.medianPct) + '</span>', '今日全市场中位表现', true, 'info') +
      '</div>' +
    '</div>' +
    '<div class="index-grid">' + indices + '</div>' +
    '<div class="dash-columns">' +
      '<section class="panel picks-panel">' +
        '<div class="panel-head">' +
          '<div class="eyebrow">' + icon('sparkles') + 'AI PICKS</div>' +
          '<h3>AI 今日精选</h3><span class="sub">' + profileLabel() + ' · 行业分散</span>' +
          '<div class="spacer"></div>' +
          '<button class="link-btn" data-action="go-screener">全部选股' + icon('arrow-up-right') + '</button>' +
        '</div>' +
        '<div class="picks-list">' + (picks || '<div class="empty-state"><p>当前市场环境下没有满足条件的标的，建议降低筛选阈值或等待情绪修复。</p></div>') + '</div>' +
        '<div class="picks-foot"><span>' + icon('shield') + ' 已过滤 ST、次新、涨停、低流动性与北交所标的</span><span class="dotline"></span><span>更新 ' + timeOf(data.updatedAt) + '</span></div>' +
      '</section>' +
      '<aside class="dash-side">' +
        '<section class="panel">' +
          '<div class="panel-head"><h3>行业热度</h3><span class="sub">按日涨幅</span><div class="spacer"></div><button class="link-btn" data-action="go-screener">全部' + icon('chevron-right') + '</button></div>' +
          '<div class="panel-body sector-list">' + sectors + '</div>' +
        '</section>' +
        '<section class="panel">' +
          '<div class="panel-head"><h3>我的自选</h3><span class="sub">' + state.watchlist.length + ' 只</span><div class="spacer"></div><button class="link-btn" data-action="go-watchlist">管理' + icon('chevron-right') + '</button></div>' +
          '<div class="panel-body">' + watchBody + '</div>' +
        '</section>' +
      '</aside>' +
    '</div>' +
    '<div style="display:flex;justify-content:space-between;color:#465166;font-size:9px;padding:0 2px 4px"><span>数据来源：东方财富公开行情 · 扫描 ' + fmtInt(data.stats.scanned) + ' 只 A 股 · 模型 ' + profileLabel() + '</span><span>' + (data.stale ? '当前为缓存数据' : '行情实时更新') + ' · 仅供研究，不构成投资建议</span></div>' +
    '</div>';
}

function dashboardSkeleton() {
  return '<div class="dash">' +
    '<div class="hero">' +
      '<div class="skeleton" style="height:224px;border-radius:18px"></div>' +
      '<div class="stat-grid">' + Array.from({ length: 4 }, () => '<div class="skeleton" style="height:106px;border-radius:15px"></div>').join('') + '</div>' +
    '</div>' +
    '<div class="index-grid">' + Array.from({ length: 8 }, () => '<div class="skeleton" style="height:92px;border-radius:14px"></div>').join('') + '</div>' +
    '<div class="dash-columns"><div class="skeleton" style="height:540px;border-radius:18px"></div><div class="skeleton" style="height:540px;border-radius:18px"></div></div>' +
    '</div>';
}

function drawDashboardCharts() {
  const data = state.overview;
  if (!data) return;
  for (const canvas of $$('[data-spark-index]')) {
    const index = data.indices.find((item) => item.code === canvas.dataset.sparkIndex);
    if (index && index.spark && index.spark.length) drawSpark(canvas, index.spark, index.pct >= 0 ? '#ff6b81' : '#35c98f');
  }
  for (const canvas of $$('[data-spark-pick]')) {
    const pick = data.picks.find((item) => item.code === canvas.dataset.sparkPick);
    if (pick && pick.spark && pick.spark.length) drawSpark(canvas, pick.spark, pick.pct >= 0 ? '#ff6b81' : '#35c98f');
  }
}

/* ---------------- screener ---------------- */
function filteredStocks() {
  if (!state.stocks) return [];
  const f = state.filters;
  const q = f.q.trim().toLowerCase();
  let list = state.stocks.stocks.filter((stock) => {
    if (f.board !== '全部' && stock.board !== f.board) return false;
    if (f.industry !== '全部' && stock.industry !== f.industry) return false;
    if (stock.score < f.minScore) return false;
    if (f.maxPe > 0 && (!isNum(stock.pe) || stock.pe <= 0 || stock.pe > f.maxPe)) return false;
    if (f.minMcap > 0 && (!isNum(stock.mcap) || stock.mcap < f.minMcap * 1e8)) return false;
    if (f.minMom60 > -50 && (!isNum(stock.mom60) || stock.mom60 < f.minMom60)) return false;
    if (q && !(stock.name.toLowerCase().includes(q) || stock.code.includes(q) || (stock.industry || '').toLowerCase().includes(q))) return false;
    return true;
  });
  const key = state.sort.key;
  const dir = state.sort.dir === 'desc' ? -1 : 1;
  list = [...list].sort((a, b) => {
    let av = a[key];
    let bv = b[key];
    if (key === 'pe') {
      av = isNum(av) && av > 0 ? av : Infinity;
      bv = isNum(bv) && bv > 0 ? bv : Infinity;
    }
    if (key === 'mcap' || key === 'amount') {
      av = isNum(av) ? av : -Infinity;
      bv = isNum(bv) ? bv : -Infinity;
    }
    if (!isNum(av) && !isNum(bv)) return 0;
    if (!isNum(av)) return 1;
    if (!isNum(bv)) return -1;
    return (av - bv) * dir;
  });
  return list;
}

function factorMini(factors) {
  const values = [factors.trend, factors.value, factors.quality, factors.flow, factors.liquidity, factors.risk];
  return '<span class="factor-mini">' + values.map((value) => {
    const cls = value >= 75 ? 'hot' : value >= 55 ? 'on' : '';
    const height = clamp((value / 100) * 12, 3, 12);
    return '<i class="' + cls + '" style="height:' + height.toFixed(1) + 'px"></i>';
  }).join('') + '</span>';
}

function th(label, key, cls) {
  const sorted = state.sort.key === key;
  return '<th class="' + (cls || '') + (key ? ' sortable' : '') + (sorted ? ' sorted' : '') + '"' +
    (key ? ' data-sort="' + key + '"' : '') + '>' + esc(label) +
    (sorted ? (state.sort.dir === 'desc' ? ' ↓' : ' ↑') : '') + '</th>';
}

function screenerTableHTML(list) {
  if (!list.length) {
    return '<div class="panel"><div class="empty-state"><div class="orb">' + icon('sliders') + '</div><h4>没有符合条件的股票</h4><p>尝试降低 AI 评分阈值、放宽 PE 或市值限制，或重置全部筛选条件。</p><button class="btn sm" data-action="reset-filters">重置筛选</button></div></div>';
  }
  const start = (state.page - 1) * state.pageSize;
  const rows = list.slice(start, start + state.pageSize).map((stock) => {
    const tagHtml = (stock.tags || []).slice(0, 2).map((tag) => '<span class="' + tagClass(tag) + '">' + esc(tag) + '</span>').join('');
    return '<tr data-code="' + esc(stock.code) + '">' +
      '<td class="left"><div class="stock-cell"><span class="rank">' + stock.rank + '</span><div class="nm"><b>' + esc(stock.name) + '</b><span>' + esc(stock.code) + ' · ' + esc(stock.board) + '</span></div></div></td>' +
      '<td class="mono">' + fmtPrice(stock.price) + '</td>' +
      '<td class="mono ' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '</td>' +
      '<td><div class="score-cell"><b>' + stock.score.toFixed(1) + '</b><span class="track"><i style="width:' + clamp(stock.score, 0, 100) + '%"></i></span></div></td>' +
      '<td>' + factorMini(stock.factors) + '</td>' +
      '<td class="mono ' + tone(stock.mom60) + '">' + fmtPct(stock.mom60) + '</td>' +
      '<td class="mono">' + (isNum(stock.pe) && stock.pe > 0 ? stock.pe.toFixed(1) : '亏损') + '</td>' +
      '<td class="mono">' + fmtCap(stock.mcap) + '</td>' +
      '<td class="mono">' + (isNum(stock.turnover) ? stock.turnover.toFixed(1) + '%' : '--') + '</td>' +
      '<td class="left" style="color:#9aa6ba">' + esc(stock.industry) + '</td>' +
      '<td class="left tag-cell">' + tagHtml + '</td>' +
      '</tr>';
  }).join('');
  return '<div class="table-wrap"><table class="data-table"><thead><tr>' +
    th('股票', '', 'left') + th('现价', 'price') + th('涨跌幅', 'pct') + th('AI 评分', 'score') + th('六维因子', '') +
    th('60 日', 'mom60') + th('PE', 'pe') + th('总市值', 'mcap') + th('换手', 'turnover') + th('行业', '', 'left') + th('标签', '', 'left') +
    '</tr></thead><tbody>' + rows + '</tbody></table></div>';
}

function pagerHTML(totalPages) {
  if (totalPages <= 1) return '';
  const page = state.page;
  const nums = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i += 1) nums.push(i);
  } else {
    nums.push(1);
    if (page > 4) nums.push('...');
    for (let i = Math.max(2, page - 1); i <= Math.min(totalPages - 1, page + 1); i += 1) nums.push(i);
    if (page < totalPages - 3) nums.push('...');
    nums.push(totalPages);
  }
  return '<div class="pager">' +
    '<button data-page="prev"' + (page <= 1 ? ' disabled' : '') + '>上一页</button>' +
    nums.map((value) => value === '...'
      ? '<span>…</span>'
      : '<button data-page="' + value + '"' + (value === page ? ' class="active"' : '') + '>' + value + '</button>').join('') +
    '<button data-page="next"' + (page >= totalPages ? ' disabled' : '') + '>下一页</button>' +
    '</div>';
}

function renderScreenerTableOnly() {
  const list = filteredStocks();
  const totalPages = Math.max(1, Math.ceil(list.length / state.pageSize));
  if (state.page > totalPages) state.page = totalPages;
  const bar = document.getElementById('resultBar');
  if (bar) {
    bar.innerHTML = '符合条件 <b>' + fmtInt(list.length) + '</b> 只 <span class="dotline" style="width:1px;height:10px;background:rgba(255,255,255,0.08)"></span> 全市场 ' + fmtInt(state.stocks.stocks.length) + ' 只 <span class="spacer"></span>' +
      '<span class="legend"><span><i style="background:#e8c37f"></i>评分</span><span><i style="background:#ff6b81"></i>因子≥75</span></span>';
  }
  const table = document.getElementById('screenerTable');
  if (table) table.innerHTML = screenerTableHTML(list);
  const pager = document.getElementById('screenerPager');
  if (pager) pager.innerHTML = pagerHTML(totalPages);
}

function rangeField(label, key, min, max, step, value, suffix) {
  const display = value <= min && key === 'minMom60' ? '不限' : String(value) + (suffix || '');
  return '<div class="range-field"><span>' + esc(label) + '</span>' +
    '<input type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '" data-filter-range="' + key + '" />' +
    '<output data-output="' + key + '">' + esc(display) + '</output></div>';
}

function renderScreener() {
  if (!state.stocks) {
    if (state.error) return '<div class="error-panel">' + icon('alert') + '<h3>选股数据加载失败</h3><p>' + esc(state.error) + '</p><button class="btn primary" data-action="retry">重新加载</button></div>';
    return '<div class="screener"><div class="loading-block">' +
      '<div class="skeleton" style="height:34px;width:320px"></div>' +
      '<div class="skeleton" style="height:88px;border-radius:14px"></div>' +
      '<div class="skeleton" style="height:520px;border-radius:14px"></div>' +
      '</div></div>';
  }
  const profiles = (state.bootstrap && state.bootstrap.profiles) || {};
  const profileButtons = ['conservative', 'balanced', 'aggressive'].map((key) => {
    const profile = profiles[key];
    if (!profile) return '';
    return '<button data-profile="' + key + '" class="' + (state.settings.riskProfile === key ? 'active' : '') + '">' + esc(profile.label) + '</button>';
  }).join('');
  const industries = state.industries.map((name) => '<option value="' + esc(name) + '"' + (state.filters.industry === name ? ' selected' : '') + '>' + esc(name) + '</option>').join('');
  const peOptions = [[0, '不限'], [15, '≤ 15'], [30, '≤ 30'], [50, '≤ 50'], [100, '≤ 100']].map(([value, label]) =>
    '<option value="' + value + '"' + (state.filters.maxPe === value ? ' selected' : '') + '>' + label + '</option>').join('');
  const boards = ['全部', '沪主板', '深主板', '创业板', '科创板', '北交所'].map((board) =>
    '<button data-board="' + board + '" class="' + (state.filters.board === board ? 'active' : '') + '">' + board + '</button>').join('');

  return '<div class="screener view-enter">' +
    '<div class="screener-top">' +
      '<div class="profile-switch">' + profileButtons + '</div>' +
      '<div class="screener-summary"><span>已扫描 <b>' + fmtInt(state.stocks.stocks.length) + '</b> 只 A 股</span><span class="dotline"></span><span>' + esc(profileLabel()) + '</span><span class="dotline"></span><span>市场 <b>' + esc(state.stocks.regime.label) + '</b></span></div>' +
      '<div class="spacer"></div>' +
      '<div class="searchbox" style="width:236px">' + icon('search') + '<input id="screenerSearch" type="text" placeholder="筛选名称 / 代码 / 行业" value="' + esc(state.filters.q) + '" spellcheck="false" /></div>' +
    '</div>' +
    '<div class="filter-panel">' +
      '<div class="filter-row">' +
        '<div class="board-tabs">' + boards + '</div>' +
        '<label class="field">' + icon('grid') + '行业 <select data-filter="industry"><option value="全部">全部行业</option>' + industries + '</select></label>' +
        '<label class="field">' + icon('activity') + 'PE ' + '<select data-filter="maxPe">' + peOptions + '</select></label>' +
        rangeField('AI 评分 ≥', 'minScore', 0, 90, 5, state.filters.minScore, '') +
        '<button class="reset" data-action="reset-filters">重置条件</button>' +
      '</div>' +
      '<div class="filter-row">' +
        rangeField('市值 ≥', 'minMcap', 0, 500, 50, state.filters.minMcap, ' 亿') +
        rangeField('60 日涨幅 ≥', 'minMom60', -50, 50, 5, state.filters.minMom60, '%') +
        '<span class="hint">提示：点击表头可排序；行业、PE、评分与动量条件实时组合过滤。</span>' +
      '</div>' +
    '</div>' +
    '<div class="result-bar" id="resultBar"></div>' +
    '<div id="screenerTable"></div>' +
    '<div id="screenerPager"></div>' +
    '</div>';
}

function drawDetailCharts() {
  const detail = state.detail;
  if (!detail) return;
  const canvas = document.getElementById('mainChart');
  if (canvas) {
    drawCandles(canvas, detail.bars, { count: state.chartCount, tip: document.getElementById('chartTip') });
  }
  const radar = document.getElementById('radarChart');
  if (radar) drawRadar(radar, detail.stock.factors);
}

/* ---------------- detail ---------------- */
function factorBarsHTML(factors) {
  const rows = [
    ['趋势', factors.trend],
    ['估值', factors.value],
    ['质量', factors.quality],
    ['资金', factors.flow],
    ['流动', factors.liquidity],
    ['风控', factors.risk]
  ];
  return rows.map(([label, value]) =>
    '<div class="factor-row"><span>' + label + '</span><span class="track"><i style="width:' + value + '%"></i></span><b>' + value + '</b></div>'
  ).join('');
}

function metric(label, value, cls) {
  return '<div class="metric"><label>' + esc(label) + '</label><b class="' + (cls || '') + '">' + value + '</b></div>';
}

function planScale(plan, price) {
  const min = plan.stop;
  const max = plan.target2;
  const span = Math.max(max - min, 0.01);
  const pos = (value) => clamp(((value - min) / span) * 100, 0, 100);
  const marker = (value, label, cls) =>
    '<span class="marker ' + (cls || '') + '" style="left:' + pos(value).toFixed(1) + '%"><span>' + esc(label) + '</span></span>';
  return '<div class="plan-scale"><span class="rail"></span>' +
    marker(plan.stop, '止损 ' + fmtPrice(plan.stop)) +
    marker(price, '现价 ' + fmtPrice(price), 'price') +
    marker(plan.target1, '目标 ' + fmtPrice(plan.target1)) +
    '</div>';
}

function detailSkeleton() {
  return '<div class="detail"><div class="skeleton" style="height:52px;width:380px"></div><div class="detail-grid"><div class="skeleton" style="height:460px;border-radius:18px"></div><div class="skeleton" style="height:460px;border-radius:18px"></div></div><div class="detail-lower"><div class="skeleton" style="height:300px;border-radius:18px"></div><div class="skeleton" style="height:300px;border-radius:18px"></div></div></div>';
}

function renderDetail() {
  if (!state.detail) {
    if (state.detailError) {
      return '<div class="error-panel">' + icon('alert') + '<h3>个股数据加载失败</h3><p>' + esc(state.detailError) + '</p><button class="btn primary" data-action="retry-detail">重新加载</button><button class="btn ghost" data-action="back" style="margin-left:8px">返回</button></div>';
    }
    return detailSkeleton();
  }
  const detail = state.detail;
  const stock = detail.stock;
  const ind = detail.indicators;
  const plan = detail.plan;
  const narrative = detail.narrative;
  const watched = state.watchlist.includes(stock.code);
  const tags = (stock.tags || []).length
    ? stock.tags.map((tag) => '<span class="' + tagClass(tag) + '">' + esc(tag) + '</span>').join('')
    : '<span class="tag">多因子均衡</span>';

  const paragraphs = narrative.paragraphs.map((block) =>
    '<div class="narr-block"><div class="narr-label">' + esc(block.label) + '</div><p>' + esc(block.text) + '</p></div>'
  ).join('');
  const risks = narrative.risks.map((risk) => '<li>' + esc(risk) + '</li>').join('');

  const ranges = [[60, '3M'], [120, '6M'], [250, '1Y']].map(([count, label]) =>
    '<button class="range-tab ' + (state.chartCount === count ? 'active' : '') + '" data-range="' + count + '">' + label + '</button>').join('');

  return '<div class="detail view-enter">' +
    '<div class="detail-head">' +
      '<button class="back-btn" data-action="back" title="返回">' + icon('arrow-left') + '</button>' +
      '<div class="stock-id"><h2>' + esc(stock.name) + ' <span>' + esc(stock.code) + ' · ' + esc(stock.board) + '</span></h2><div class="tags">' + tags + '</div></div>' +
      '<div class="detail-price"><strong>' + fmtPrice(stock.price) + '</strong><span class="' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '　' + (isNum(stock.change) && stock.change > 0 ? '+' : '') + (isNum(stock.change) ? stock.change.toFixed(2) : '--') + '</span></div>' +
      '<div class="spacer"></div>' +
      '<div class="detail-actions">' +
        '<button class="btn ' + (watched ? 'primary' : '') + '" data-action="toggle-watch" data-code="' + esc(stock.code) + '">' + icon('star') + (watched ? '已自选' : '加自选') + '</button>' +
        '<button class="icon-btn" data-action="refresh-detail" title="刷新">' + icon('refresh') + '</button>' +
      '</div>' +
    '</div>' +
    '<div class="detail-grid">' +
      '<section class="panel chart-panel">' +
        '<div class="chart-toolbar"><div class="range-tabs">' + ranges + '</div>' +
          '<div class="chart-legend"><span><i style="background:#e8c37f"></i>MA5</span><span><i style="background:#63a9ff"></i>MA20</span><span><i style="background:#a78bfa"></i>MA60</span></div>' +
        '</div>' +
        '<div class="chart-canvas-wrap"><canvas id="mainChart"></canvas><div class="chart-tip" id="chartTip"></div></div>' +
        '<div class="chart-foot"><span>前复权 · 日线</span><span>52 周区间 ' + fmtPrice(ind.low52) + ' — ' + fmtPrice(ind.high52) + '（分位 ' + ind.pos52 + '%）</span><span class="spacer"></span><span>支撑 ' + fmtPrice(ind.support) + ' · 压力 ' + fmtPrice(ind.resistance) + '</span></div>' +
      '</section>' +
      '<aside class="panel score-panel">' +
        '<div class="score-hero">' +
          '<div class="score-ring" style="--pct:' + Math.round(stock.score) + '"><div class="ring-inner"><b>' + stock.score.toFixed(1) + '</b><small>AI 综合分</small></div></div>' +
          '<div class="score-verdict"><div class="verdict-label">' + esc(narrative.verdict) + ' <em>全市场 #' + stock.rank + '</em></div><p>' + esc(profileLabel()) + '权重 · 行业 ' + esc(stock.industry) + ' · 市值 ' + fmtCap(stock.mcap) + '</p></div>' +
        '</div>' +
        '<div class="radar-wrap"><canvas id="radarChart"></canvas></div>' +
        '<div class="factor-bars">' + factorBarsHTML(stock.factors) + '</div>' +
        '<div class="metric-grid">' +
          metric('PE', isNum(stock.pe) && stock.pe > 0 ? stock.pe.toFixed(1) : '亏损') +
          metric('PB', isNum(stock.pb) ? stock.pb.toFixed(2) : '--') +
          metric('ROE', isNum(stock.roe) ? stock.roe.toFixed(1) + '%' : '--') +
          metric('营收同比', isNum(stock.revenueGrowth) ? fmtPct(stock.revenueGrowth, 1) : '--', tone(stock.revenueGrowth)) +
          metric('净利同比', isNum(stock.profitGrowth) ? fmtPct(stock.profitGrowth, 1) : '--', tone(stock.profitGrowth)) +
          metric('毛利率', isNum(stock.grossMargin) ? stock.grossMargin.toFixed(1) + '%' : '--') +
          metric('负债率', isNum(stock.debtRatio) ? stock.debtRatio.toFixed(1) + '%' : '--') +
          metric('总市值', fmtCap(stock.mcap)) +
          metric('流通市值', fmtCap(stock.floatMcap)) +
          metric('换手率', isNum(stock.turnover) ? stock.turnover.toFixed(2) + '%' : '--') +
          metric('量比', isNum(stock.volRatio) ? stock.volRatio.toFixed(2) : '--') +
          metric('52 周分位', ind.pos52 + '%') +
        '</div>' +
      '</aside>' +
    '</div>' +
    '<div class="detail-lower">' +
      '<section class="panel narrative-panel">' +
        '<div class="panel-head"><div class="eyebrow">' + icon('sparkles') + 'AI RESEARCH</div><h3>AI 研判摘要</h3><span class="sub">本地六因子模型生成</span></div>' +
        paragraphs +
        '<div class="narr-block"><div class="narr-label">风险清单</div><ul class="risk-list">' + risks + '</ul></div>' +
      '</section>' +
      '<aside class="panel plan-panel">' +
        '<div class="panel-head"><h3>AI 交易计划</h3><span class="sub">研究参考</span><div class="spacer"></div><span class="tag gold">' + esc(plan.horizon) + '</span></div>' +
        '<div class="plan-body">' +
          '<div class="plan-verdict"><span>建议仓位（占总资金）</span><b>' + plan.positionPct + '%</b></div>' +
          '<div class="plan-grid">' +
            '<div class="plan-item"><label>买入观察区间</label><b>' + fmtPrice(plan.entryLow) + ' — ' + fmtPrice(plan.entryHigh) + '</b></div>' +
            '<div class="plan-item stop"><label>结构止损</label><b>' + fmtPrice(plan.stop) + '</b></div>' +
            '<div class="plan-item target"><label>目标价 1</label><b>' + fmtPrice(plan.target1) + '</b></div>' +
            '<div class="plan-item target"><label>目标价 2</label><b>' + fmtPrice(plan.target2) + '</b></div>' +
          '</div>' +
          planScale(plan, stock.price) +
          '<div class="plan-stats"><div><label>盈亏比</label><b>1 : ' + plan.rr.toFixed(1) + '</b></div><div><label>止损空间</label><b class="down">-' + plan.riskPct.toFixed(1) + '%</b></div><div><label>目标空间</label><b class="up">+' + plan.rewardPct.toFixed(1) + '%</b></div></div>' +
          '<p class="plan-note" style="margin-top:9px">' + esc(plan.note) + '</p>' +
        '</div>' +
      '</aside>' +
    '</div>' +
    '<section class="panel deep-panel">' +
      '<div class="deep-head"><div class="ai-badge">' + icon('cpu') + 'LLM</div><div><h3 style="margin:0;font-size:13px">大模型深度研判</h3><span class="sub" style="color:#5f6b80;font-size:9.5px">接入 DeepSeek / OpenAI 兼容接口，生成结构化研究简报</span></div><div class="spacer"></div><span class="tag ' + (state.settings.llm.hasKey ? 'green' : '') + '">' + (state.settings.llm.hasKey ? '已配置 · ' + esc(state.settings.llm.model) : '未配置模型') + '</span></div>' +
      '<div class="deep-body" id="deepArea">' + deepAreaHTML() + '</div>' +
    '</section>' +
    '</div>';
}

function deepAreaHTML() {
  if (state.deep.loading) {
    return '<div class="deep-loading"><span class="spinner"></span><span>正在调用 ' + esc(state.settings.llm.model || '大模型') + ' 生成研究简报，通常需要 10-30 秒…</span></div>';
  }
  if (state.deep.error) {
    return '<div class="test-result err show" style="margin-top:0">' + esc(state.deep.error) + '</div><div style="margin-top:10px"><button class="btn sm" data-action="deep">重试</button></div>';
  }
  if (state.deep.content) {
    return '<div class="deep-output">' + renderMarkdown(state.deep.content) + '</div>' +
      '<div class="deep-meta"><span>模型：' + esc(state.deep.model || state.settings.llm.model) + '</span><span>生成于 ' + timeOf(state.deep.generatedAt) + '</span><span>内容由大模型生成，请自行核验</span></div>';
  }
  const hasKey = state.settings.llm.hasKey;
  return '<div class="deep-placeholder">' +
    '六因子模型已给出量化结论与交易计划。你还可以调用大模型，结合趋势、估值、资金与风险数据生成一份更完整的中文研究简报。' +
    (hasKey ? '' : ' 需要先在「设置与模型」中配置 API Key。') +
    '</div>' +
    '<div style="margin-top:12px;display:flex;gap:9px;align-items:center">' +
    (hasKey
      ? '<button class="btn primary" data-action="deep">' + icon('sparkles') + '生成深度研判</button>'
      : '<button class="btn" data-action="open-settings">' + icon('sliders') + '配置 AI 模型</button>') +
    '<span style="color:#5f6b80;font-size:9px">使用 ' + esc(state.settings.llm.model || 'deepseek-chat') + ' · 仅发送当前股票的结构化数据</span>' +
    '</div>';
}

function renderDeepArea() {
  const area = document.getElementById('deepArea');
  if (area) area.innerHTML = deepAreaHTML();
}

function renderMarkdown(text) {
  const lines = esc(text).split(/\r?\n/);
  const out = [];
  let list = null;
  let paragraph = [];
  const flushParagraph = () => {
    if (paragraph.length) {
      out.push('<p>' + paragraph.join('<br>') + '</p>');
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      out.push('<' + list.tag + '>' + list.items.map((item) => '<li>' + item + '</li>').join('') + '</' + list.tag + '>');
      list = null;
    }
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flushParagraph(); flushList(); continue; }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      flushParagraph(); flushList();
      const level = Math.min(3, heading[1].length);
      out.push('<h' + level + '>' + heading[2] + '</h' + level + '>');
      continue;
    }
    const bullet = line.match(/^[-*•]\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; }
      list.items.push(bullet[1]);
      continue;
    }
    const numbered = line.match(/^\d+[.、)]\s+(.*)$/);
    if (numbered) {
      flushParagraph();
      if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; }
      list.items.push(numbered[1]);
      continue;
    }
    flushList();
    paragraph.push(line.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'));
  }
  flushParagraph();
  flushList();
  return out.join('');
}

/* ---------------- watchlist ---------------- */
function renderWatchlist() {
  if (!state.watchlist.length) {
    return '<div class="watchlist view-enter"><div class="panel"><div class="empty-state" style="padding:80px 20px">' +
      '<div class="orb">' + icon('star') + '</div><h4>还没有自选股</h4><p>在 AI 精选或个股研判页点击「加自选」，就能在这里持续跟踪评分与关键指标。</p>' +
      '<button class="btn primary" data-action="go-screener">浏览 AI 精选</button></div></div></div>';
  }
  if (!state.overview) {
    return '<div class="watchlist"><div class="skeleton" style="height:42px;width:260px"></div><div class="watch-grid">' +
      Array.from({ length: 3 }, () => '<div class="skeleton" style="height:160px;border-radius:14px"></div>').join('') + '</div></div>';
  }
  const cards = (state.overview.watchlist || []).map((stock) => {
    const tags = (stock.tags || []).slice(0, 2).map((tag) => '<span class="' + tagClass(tag) + '">' + esc(tag) + '</span>').join('');
    return '<article class="watch-card" data-code="' + esc(stock.code) + '">' +
      '<div class="top"><div><b>' + esc(stock.name) + '</b><span>' + esc(stock.code) + ' · ' + esc(stock.board) + '</span></div>' +
      '<span class="score-badge ' + scoreTone(stock.score) + '">' + stock.score.toFixed(1) + '</span>' +
      '<button class="watch-remove" data-action="remove-watch" data-code="' + esc(stock.code) + '" title="移除">' + icon('trash') + '</button></div>' +
      '<div class="quote"><strong>' + fmtPrice(stock.price) + '</strong><span class="' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '</span></div>' +
      '<div style="display:flex;gap:4px;min-height:19px">' + tags + '</div>' +
      '<div class="meta"><span>PE <b>' + (isNum(stock.pe) && stock.pe > 0 ? stock.pe.toFixed(1) : '亏损') + '</b></span><span>60日 <b class="' + tone(stock.mom60) + '">' + fmtPct(stock.mom60) + '</b></span><span>' + esc(stock.industry) + '</span></div>' +
      '</article>';
  }).join('');
  return '<div class="watchlist view-enter">' +
    '<div class="watch-head"><div><h2>自选组合</h2><p>共 ' + state.watchlist.length + ' 只 · 评分随行情自动更新</p></div><div class="spacer"></div><button class="btn sm" data-action="go-screener">' + icon('sliders') + 'AI 选股</button></div>' +
    '<div class="watch-grid">' + cards + '</div>' +
    '<div style="color:#465166;font-size:9px">自选股列表保存在本地；行情来自东方财富公开接口。</div>' +
    '</div>';
}

/* ---------------- strategy center ---------------- */
function strategyProgress() {
  const status = state.strategy.status;
  return state.strategy.progress || (status && status.progress) || null;
}

function strategyProgressPct(progress) {
  if (!progress || !progress.total) return 4;
  return clamp((progress.done / progress.total) * 100, 2, 100);
}

function historyBannerHTML() {
  const status = state.strategy.status;
  const progress = strategyProgress();
  if (!status) {
    return '<div class="history-banner"><div class="orb">' + icon('cpu') + '</div><div class="history-copy"><h3>正在读取历史库状态…</h3><p>检查本地历史行情缓存。</p></div></div>';
  }
  const syncing = status.syncing || (progress && progress.phase && progress.phase !== 'done' && progress.phase !== 'error');
  if (syncing) {
    const pct = strategyProgressPct(progress);
    const label = progress ? progress.label + ' ' + progress.done + ' / ' + (progress.total || '--') : '正在准备…';
    return '<div class="history-banner"><div class="orb">' + icon('cpu') + '</div><div class="history-copy"><h3>正在构建历史行情库</h3><p>首次构建约 50 MB，预计 1–3 分钟；期间可以继续浏览其他页面。</p>' +
      '<div class="history-progress"><div class="bar"><i id="historyProgressBar" style="width:' + pct.toFixed(1) + '%"></i></div><span id="historyProgressText">' + esc(label) + '</span></div>' +
      '</div></div>';
  }
  if (!status.ready) {
    return '<div class="history-banner"><div class="orb">' + icon('cpu') + '</div><div class="history-copy"><h3>先构建历史行情库</h3><p>量价技术、机器学习和回测都需要它。只下载成交额前 800 只、约 3 年日线，后续每天增量更新。</p>' +
      '<div class="meta"><span>股票池 <b>800</b> 只</span><span>历史 <b>3 年</b></span><span>约 <b>50 MB</b></span><span>预计 <b>1–3 分钟</b></span></div>' +
      (status.lastError ? '<p style="color:#ff6b81">上次失败：' + esc(status.lastError) + '</p>' : '') +
      '</div><div class="history-actions"><button class="btn primary" data-action="sync-history">' + icon('zap') + '开始构建</button></div></div>';
  }
  return '<div class="history-banner"><div class="orb">' + icon('check') + '</div><div class="history-copy"><h3>历史行情库已就绪</h3>' +
    '<div class="meta"><span>股票池 <b>' + fmtInt(status.count) + '</b> 只</span><span>日线 <b>' + fmtInt(status.barCount) + '</b> 根</span><span>截至 <b>' + esc(status.asOf || '--') + '</b></span><span>更新 <b>' + timeOf(status.updatedAt) + '</b></span>' + (status.failed ? '<span>失败 <b>' + status.failed + '</b> 只</span>' : '') + '</div>' +
    '</div><div class="history-actions"><button class="btn sm" data-action="sync-history">' + icon('refresh') + '更新历史库</button></div></div>';
}

function strategyRowHTML(stock) {
  const tags = (stock.tags || []).slice(0, 2).map((tag) => '<span class="' + tagClass(tag) + '">' + esc(tag) + '</span>').join('');
  return '<div class="strategy-row" data-code="' + esc(stock.code) + '">' +
    '<span class="rank">' + String(stock.rank).padStart(2, '0') + '</span>' +
    '<div class="strategy-name"><b>' + esc(stock.name) + '</b><span>' + esc(stock.code) + ' · ' + esc(stock.board) + '</span><div class="reason">' + esc(stock.reason) + '</div></div>' +
    '<div class="strategy-quote"><strong>' + fmtPrice(stock.price) + '</strong><span class="' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '</span></div>' +
    '<div class="strategy-score"><b>' + stock.score.toFixed(1) + '</b><div class="bar"><i style="width:' + clamp(stock.score, 0, 100) + '%"></i></div></div>' +
    '<div class="strategy-tags">' + tags + '</div>' +
    '</div>';
}

function backtestPanelHTML() {
  const status = state.strategy.status;
  const bt = state.strategy.backtest;
  const loading = state.strategy.loadingBacktest;
  let body;
  if (loading) {
    body = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">正在运行回测…</p></div>';
  } else if (bt) {
    const m = bt.metrics;
    body = '<div class="backtest-metrics">' +
      '<div class="metric-kv"><label>累计收益</label><b class="' + (m.totalReturn >= 0 ? 'up' : 'down') + '">' + fmtPct(m.totalReturn) + '</b></div>' +
      '<div class="metric-kv"><label>年化</label><b class="' + (m.annualized >= 0 ? 'up' : 'down') + '">' + fmtPct(m.annualized) + '</b></div>' +
      '<div class="metric-kv"><label>超额</label><b class="' + (m.excessReturn >= 0 ? 'up' : 'down') + '">' + fmtPct(m.excessReturn) + '</b></div>' +
      '<div class="metric-kv"><label>Sharpe</label><b>' + m.sharpe.toFixed(2) + '</b></div>' +
      '<div class="metric-kv"><label>最大回撤</label><b class="down">' + fmtPct(m.maxDrawdown) + '</b></div>' +
      '<div class="metric-kv"><label>胜率</label><b>' + m.winRate.toFixed(1) + '%</b></div>' +
      '</div>' +
      '<div class="equity-wrap"><canvas id="equityChart"></canvas></div>' +
      '<div class="backtest-foot"><span>' + esc(bt.startDate) + ' → ' + esc(bt.endDate) + '</span><span class="spacer"></span><span>10 日调仓 · Top 20 · 双边 0.15%</span></div>' +
      '<div class="backtest-warning">' + bt.warnings.slice(0, 2).map(esc).join('<br>') + '</div>';
  } else if (status && status.ready) {
    body = '<div class="strategy-empty"><div class="orb" style="width:40px;height:40px;margin:0 auto 8px">' + icon('activity') + '</div><p>用历史数据检验这套技术信号。</p><button class="btn primary" data-action="run-backtest">运行回测</button></div>';
  } else {
    body = '<div class="strategy-empty"><p>构建历史库后即可回测。</p></div>';
  }
  return '<section class="panel backtest-panel">' +
    '<div class="panel-head"><h3>策略回测</h3><span class="sub">量价技术 · 中证 500 基准</span><div class="spacer"></div>' +
    (bt ? '<button class="link-btn" data-action="run-backtest">重新回测' + icon('refresh') + '</button>' : '') + '</div>' +
    body + '</section>';
}

function miniPickHTML(item, kind) {
  const isNlp = kind === 'nlp';
  const tags = (isNlp && item.llmTags && item.llmTags.length ? item.llmTags : item.tags || []).slice(0, 2);
  const score = isNlp ? item.sentiment : item.score;
  const evidence = isNlp
    ? (item.llmSummary || (item.evidence && item.evidence[0] ? item.evidence[0].title : item.reason))
    : item.reason;
  return '<div class="mini-pick" data-code="' + esc(item.code) + '">' +
    '<div class="mini-name"><b>' + esc(item.name) + '</b><span>' + esc(item.code) + '</span></div>' +
    '<div class="mini-score ' + (isNlp ? tone(score) : 'gold') + '">' + (isNlp ? (score > 0 ? '+' : '') + Number(score).toFixed(0) : Number(score).toFixed(1)) + '</div>' +
    '<div class="mini-pct ' + tone(item.pct) + '">' + fmtPct(item.pct) + '</div>' +
    '<div class="mini-evidence">' + esc(String(evidence || '').slice(0, 40)) + '</div>' +
    '<div class="mini-tags">' + tags.map((tag) => '<span class="tag">' + esc(tag) + '</span>').join('') + '</div>' +
    '</div>';
}

function mlCardHTML() {
  const ml = state.strategy.ml;
  const bt = state.strategy.mlBacktest;
  let body;
  if (state.strategy.mlLoading) {
    body = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">加载 ML 模型并排序…</p></div>';
  } else if (!ml) {
    body = '<div class="strategy-empty"><p>ML 模型尚未训练或加载失败。</p></div>';
  } else {
    const model = ml.model;
    body = '<div class="mini-stats">' +
      '<div><label>RankIC</label><b>' + model.rankIC.toFixed(3) + '</b></div>' +
      '<div><label>ICIR</label><b>' + model.icir.toFixed(2) + '</b></div>' +
      '<div><label>Top20 均超额</label><b class="up">+' + model.top20MeanExcess.toFixed(2) + '%</b></div>' +
      '<div><label>胜率</label><b>' + model.top20WinRate.toFixed(1) + '%</b></div>' +
      '</div>' +
      (bt ? '<div class="mini-backtest"><span>样本外累计 <b class="' + (bt.metrics.totalReturn >= 0 ? 'up' : 'down') + '">' + fmtPct(bt.metrics.totalReturn) + '</b></span><span>年化 <b>' + fmtPct(bt.metrics.annualized) + '</b></span><span>回撤 <b class="down">' + fmtPct(bt.metrics.maxDrawdown) + '</b></span></div>' : '') +
      '<div class="mini-list">' + ml.picks.slice(0, 5).map((item) => miniPickHTML(item, 'ml')).join('') + '</div>' +
      '<div class="mini-foot">' + (model.algorithm === 'lightgbm' ? 'LightGBM 树模型 · ' + (model.trees || '--') + ' 棵树' : 'Ridge 线性基线') + ' · 训练 ' + esc(model.trainStart) + ' → ' + esc(model.trainEnd) + ' · 样本外 ' + esc(model.testStart) + ' → ' + esc(model.testEnd) + '</div>';
  }
  return '<section class="panel strategy-mini"><div class="panel-head"><div class="eyebrow">' + icon('cpu') + 'MACHINE LEARNING</div><h3>机器学习策略</h3><span class="tag green">已上线</span><div class="spacer"></div><span class="sub">' + (ml ? '样本外' : '加载中') + '</span></div>' + body + '</section>';
}

function nlpCardHTML() {
  const nlp = state.strategy.nlp;
  const progress = state.strategy.nlpProgress;
  const pct = progress && progress.total ? clamp((progress.done / progress.total) * 100, 2, 100) : 5;
  let body;
  if (state.strategy.nlpLoading) {
    body = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">读取本地舆情缓存…</p></div>';
  } else if (state.strategy.nlpScanning) {
    body = '<div class="scan-status"><div class="bar"><i id="nlpProgressBar" style="width:' + pct.toFixed(1) + '%"></i></div><span id="nlpProgressText">' + esc(progress ? progress.label + ' ' + progress.done + ' / ' + progress.total : '准备抓取…') + '</span></div>';
  } else if (!nlp || !nlp.picks.length) {
    body = '<div class="strategy-empty"><p>扫描成交额前 120 只股票的公告/资讯，提取事件与情绪。</p><button class="btn primary" data-action="scan-nlp">' + icon('search') + '扫描舆情</button></div>';
  } else {
    body = '<div class="mini-list">' + nlp.picks.slice(0, 5).map((item) => miniPickHTML(item, 'nlp')).join('') + '</div>' +
      '<div class="mini-actions"><button class="btn sm" data-action="scan-nlp">' + icon('refresh') + '重新扫描</button>' +
      (state.settings.llm.hasKey
        ? '<button class="btn sm" data-action="nlp-llm"' + (state.strategy.nlpLlmLoading ? ' disabled' : '') + '>' + icon('sparkles') + (state.strategy.nlpLlmLoading ? '精评中…' : 'LLM 精评') + '</button>'
        : '<button class="link-btn" data-action="open-settings">配置 Key 后 LLM 精评</button>') +
      '</div>' +
      '<div class="mini-foot">本地规则评分 · ' + fmtInt(nlp.cached) + ' 只已缓存 · 已记录 ' + fmtInt(nlp.historyDays || 0) + ' 天事件 · 暂不做历史回测</div>';
  }
  return '<section class="panel strategy-mini"><div class="panel-head"><div class="eyebrow">' + icon('sparkles') + 'NLP / LLM</div><h3>NLP 舆情策略</h3><span class="tag green">已上线</span><div class="spacer"></div><span class="sub">' + (nlp ? fmtInt(nlp.cached) + ' 只缓存' : '待扫描') + '</span></div>' + body + '</section>';
}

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

function mlBacktestPanelHTML() {
  const bt = state.strategy.mlBacktest;
  const loading = state.strategy.mlLoading;
  const riskOn = state.strategy.mlRiskControl !== false;
  let body;
  if (loading) {
    body = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">加载 LightGBM 并运行样本外回测…</p></div>';
  } else if (!bt) {
    body = '<div class="strategy-empty"><p>模型尚未加载或回测失败。</p><button class="btn primary" data-action="load-ml">重新加载</button></div>';
  } else {
    const m = bt.metrics;
    const base = bt.baseline && bt.baseline.metrics ? bt.baseline.metrics : null;
    const compareHTML = base
      ? '<div class="risk-compare">' +
          '<div class="rc-head"><span>风控前后对比（同一 OOS 区间）</span><span class="tag green">行业≤3 + 择时控仓</span></div>' +
          '<div class="rc-grid">' +
            '<div><label>最大回撤</label><b><s class="dim">' + fmtPct(base.maxDrawdown) + '</s> → <span class="up">' + fmtPct(m.maxDrawdown) + '</span></b></div>' +
            '<div><label>Sharpe / Calmar</label><b><s class="dim">' + base.sharpe.toFixed(2) + '</s> → <span class="gold">' + m.sharpe.toFixed(2) + '</span> / ' + (m.calmar || 0).toFixed(2) + '</b></div>' +
            '<div><label>单行业峰值</label><b><s class="dim">' + base.maxIndustryShare + '%</s> → ' + m.maxIndustryShare + '%</b></div>' +
            '<div><label>平均仓位 / 换手</label><b>' + m.avgExposure + '% · 换手 ' + m.avgTurnover + '%</b></div>' +
          '</div>' +
        '</div>'
      : '';
    body = '<div class="backtest-metrics">' +
      '<div class="metric-kv"><label>样本外累计</label><b class="' + (m.totalReturn >= 0 ? 'up' : 'down') + '">' + fmtPct(m.totalReturn) + '</b></div>' +
      '<div class="metric-kv"><label>年化</label><b class="' + (m.annualized >= 0 ? 'up' : 'down') + '">' + fmtPct(m.annualized) + '</b></div>' +
      '<div class="metric-kv"><label>超额</label><b class="' + (m.excessReturn >= 0 ? 'up' : 'down') + '">' + fmtPct(m.excessReturn) + '</b></div>' +
      '<div class="metric-kv"><label>Sharpe</label><b>' + m.sharpe.toFixed(2) + '</b></div>' +
      '<div class="metric-kv"><label>最大回撤</label><b class="down">' + fmtPct(m.maxDrawdown) + '</b></div>' +
      '<div class="metric-kv"><label>胜率</label><b>' + m.winRate.toFixed(1) + '%</b></div>' +
      '</div>' +
      compareHTML +
      '<div class="equity-wrap"><canvas id="mlEquityChart"></canvas></div>' +
      '<div class="backtest-foot"><span>' + esc(bt.startDate) + ' → ' + esc(bt.endDate) + '</span><span class="spacer"></span><span>10 日调仓 · Top 20 · 双边 0.15%</span></div>' +
      '<div class="backtest-warning">' + bt.warnings.slice(0, 3).map(esc).join('<br>') + '</div>';
  }
  return '<section class="panel backtest-panel"><div class="panel-head"><h3>LightGBM 样本外回测</h3><div class="spacer"></div><button class="btn sm risk-toggle' + (riskOn ? ' active' : '') + '" data-action="toggle-ml-risk">' + (riskOn ? '风控：开' : '风控：关') + '</button></div>' + body + '</section>';
}

function mlModelPanelHTML() {
  const ml = state.strategy.ml;
  if (!ml) return '';
  const m = ml.model;
  const rc = ml.riskControl || null;
  const regime = rc && rc.regime ? rc.regime : null;
  const ind = rc && rc.industrySummary ? rc.industrySummary : null;
  const indText = ind && ind.list && ind.list.length
    ? ind.list.slice(0, 3).map((x) => x.industry + '(' + x.count + ')').join(' · ')
    : '--';
  return '<section class="panel model-info-panel"><div class="panel-head"><h3>模型与风控状态</h3><span class="sub">可复现基线</span></div>' +
    '<div class="model-facts">' +
      '<div><label>模型 / 特征</label><b>LightGBM ' + (m.trees || 100) + ' 树 · 15 特征</b></div>' +
      '<div><label>训练目标</label><b>' + (m.label === 'industry_neutral' ? '10 日行业中性超额' : '10 日原始超额') + '</b></div>' +
      '<div><label>样本外区间</label><b>' + esc(m.testStart) + ' → ' + esc(m.testEnd) + '</b></div>' +
      '<div><label>RankIC / ICIR</label><b>' + m.rankIC.toFixed(3) + ' / ' + m.icir.toFixed(2) + '</b></div>' +
      (regime ? '<div><label>当前择时仓位</label><b>' + Math.round(regime.exposure * 100) + '% · ' + esc(regime.label) + '</b></div>' : '') +
      (ind ? '<div><label>行业分散 (' + ind.unique + ' 行业)</label><b>' + esc(indText) + '</b></div>' : '') +
    '</div>' +
    '<div class="backtest-warning" style="padding:0 0 2px">行业上限与中证 500 择时仅使用信号日及之前数据（无未来函数）；强趋势急跌反弹期择时存在滞后风险。</div></section>';
}

function renderMlPage() {
  const ml = state.strategy.ml;
  const loading = state.strategy.mlLoading;
  let rows;
  if (loading) {
    rows = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">LightGBM 推理与排序…</p></div>';
  } else if (!ml) {
    rows = '<div class="strategy-empty"><p>ML 模型尚未加载。</p><button class="btn primary" data-action="load-ml">加载模型</button></div>';
  } else if (!ml.picks.length) {
    rows = '<div class="strategy-empty"><p>今天没有满足条件的 ML 候选。</p></div>';
  } else {
    rows = ml.picks.slice(0, 20).map(strategyRowHTML).join('');
  }
  return '<div class="strategy-grid">' +
    '<section class="panel strategy-picks">' +
      '<div class="panel-head"><div class="eyebrow">' + icon('cpu') + 'MACHINE LEARNING</div><h3>LightGBM 选股</h3><span class="sub">' + (ml ? '截至 ' + esc(ml.asOf) + ' · ' + ml.candidateCount + ' 只候选' : '量价特征 · 横截面排序') + '</span><div class="spacer"></div>' + (ml ? '<button class="link-btn" data-action="load-ml">重新推理' + icon('refresh') + '</button>' : '') + '</div>' +
      '<div class="strategy-picks">' + rows + '</div>' +
      '<div class="picks-foot"><span>' + icon('cpu') + ' 15 个价量特征 · 不使用未来财务数据</span><span class="dotline"></span><span>下一交易日开盘执行</span></div>' +
    '</section>' +
    '<aside class="strategy-side">' + mlBacktestPanelHTML() + mlModelPanelHTML() + '</aside>' +
  '</div>';
}

function nlpRowHTML(item) {
  const tags = ((item.llmTags && item.llmTags.length ? item.llmTags : item.tags) || []).slice(0, 3);
  const cats = (item.categories || []).slice(0, 2);
  const evidence = item.llmSummary || (item.evidence && item.evidence[0] ? item.evidence[0].title : item.reason);
  const source = item.evidence && item.evidence[0] ? item.evidence[0].source + ' · ' + item.evidence[0].date : '近期无明确事件';
  return '<div class="nlp-row" data-code="' + esc(item.code) + '">' +
    '<span class="rank">' + String(item.rank || 0).padStart(2, '0') + '</span>' +
    '<div class="nlp-main"><div class="nlp-title"><b>' + esc(item.name) + '</b><span>' + esc(item.code) + ' · ' + esc(item.industry || '') + '</span>' + (item.riskFlag ? '<span class="tag red">风控警示</span>' : '') + '</div>' +
    '<div class="nlp-evidence">' + esc(String(evidence || '').slice(0, 96)) + '</div>' +
    '<div class="nlp-meta"><span>' + esc(source) + '</span>' + cats.map((c) => '<span class="tag gold">' + esc(c) + '</span>').join('') + tags.map((tag) => '<span class="tag">' + esc(tag) + '</span>').join('') + (item.llm ? '<span class="tag green">LLM</span>' : '') + '</div>' +
    (item.llmRisk ? '<div class="nlp-risk">风险：' + esc(item.llmRisk) + '</div>' : '') +
    '</div>' +
    '<div class="nlp-sentiment ' + tone(item.sentiment) + '">' + (item.sentiment > 0 ? '+' : '') + Number(item.sentiment).toFixed(0) + '</div>' +
    '<div class="nlp-pct ' + tone(item.pct) + '">' + fmtPct(item.pct) + '</div>' +
  '</div>';
}

function renderNlpPage() {
  const nlp = state.strategy.nlp;
  const progress = state.strategy.nlpProgress;
  const pct = progress && progress.total ? clamp((progress.done / progress.total) * 100, 2, 100) : 5;
  let rows;
  if (state.strategy.nlpLoading) {
    rows = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">读取本地舆情缓存…</p></div>';
  } else if (state.strategy.nlpScanning) {
    rows = '<div class="scan-status"><div class="bar"><i id="nlpProgressBar" style="width:' + pct.toFixed(1) + '%"></i></div><span id="nlpProgressText">' + esc(progress ? progress.label + ' ' + progress.done + ' / ' + progress.total : '准备抓取…') + '</span></div>';
  } else if (!nlp || !nlp.picks.length) {
    rows = '<div class="strategy-empty"><div class="orb" style="width:44px;height:44px;margin:0 auto 10px">' + icon('sparkles') + '</div><p>扫描成交额前 120 只股票的公告/资讯，提取事件与情绪。</p><button class="btn primary" data-action="scan-nlp">' + icon('search') + '扫描舆情</button></div>';
  } else {
    rows = nlp.picks.slice(0, 20).map((item, index) => nlpRowHTML({ ...item, rank: index + 1 })).join('');
  }
  const llmStatus = state.settings.llm.hasKey ? '已配置 · ' + (state.settings.llm.model || '') : '未配置，仅本地规则';
  return '<div class="strategy-grid">' +
    '<section class="panel strategy-picks">' +
      '<div class="panel-head"><div class="eyebrow">' + icon('sparkles') + 'NLP / LLM</div><h3>公告与资讯舆情</h3><span class="sub">' + (nlp ? '已缓存 ' + fmtInt(nlp.cached) + ' 只 · 记录 ' + fmtInt(nlp.historyDays || 0) + ' 天' : '事件驱动') + '</span><div class="spacer"></div>' +
      '<button class="btn sm" data-action="scan-nlp">' + icon('refresh') + '扫描</button>' +
      (state.settings.llm.hasKey ? '<button class="btn sm" data-action="nlp-llm"' + (state.strategy.nlpLlmLoading ? ' disabled' : '') + '>' + icon('sparkles') + (state.strategy.nlpLlmLoading ? '精评中…' : 'LLM 精评') + '</button>' : '') +
      '</div>' +
      '<div class="strategy-picks">' + rows + '</div>' +
      '<div class="picks-foot"><span>' + icon('search') + ' 东方财富公告 + 资讯 · 本地规则评分</span><span class="dotline"></span><span>实时事件，暂不做历史回测</span></div>' +
    '</section>' +
    '<aside class="strategy-side">' +
      '<section class="panel model-info-panel"><div class="panel-head"><h3>舆情工作台</h3><span class="sub">实时信号</span></div>' +
        '<div class="model-facts">' +
          '<div><label>扫描股票</label><b>成交额前 120 只</b></div>' +
          '<div><label>已缓存</label><b>' + (nlp ? fmtInt(nlp.cached) : 0) + ' 只</b></div>' +
          '<div><label>事件快照</label><b>' + (nlp ? fmtInt(nlp.historyDays || 0) : 0) + ' 天</b></div>' +
          '<div><label>LLM</label><b>' + esc(llmStatus) + '</b></div>' +
        '</div>' +
        '<div class="backtest-warning" style="padding:0 0 2px">LLM 只做辅助解读，不直接产生买卖指令。点击「LLM 精评」会消耗一次模型调用，只发送当前 Top 10 的标题/摘要。</div>' +
      '</section>' +
      '<section class="panel model-info-panel"><div class="panel-head"><h3>事件评分方法</h3><span class="sub">否定词去误判</span></div>' +
        '<div class="model-facts">' +
          '<div><label>复合优先</label><b>终止减持 / 增长不及预期 / 撤销警示</b></div>' +
          '<div><label>否定窗口</label><b>过滤「不存在亏损」「无处罚」等误判</b></div>' +
          '<div><label>风控否决</label><b>立案 / 处罚 / 预亏 / 减持触发联动过滤</b></div>' +
          '<div><label>时间基准</label><b>10 日指数衰减 · 北京时间归档</b></div>' +
        '</div>' +
        '<div class="backtest-warning" style="padding:0 0 2px">仅统计标题以该股票为主角的公告/资讯，并按子句拆分与长度优先掩码避免重复计分。</div>' +
      '</section>' +
    '</aside>' +
  '</div>';
}

function resonanceRowHTML(item) {
  const tierClass = item.tier === 'triple' ? 'gold' : item.tier === 'dual' ? 'green' : '';
  const tech = item.sources && item.sources.technical;
  const ml = item.sources && item.sources.ml;
  const nlp = item.sources && item.sources.nlp;
  const badges = [
    '<span class="tag ' + tierClass + '">' + esc(item.tierLabel || '研究候选') + '</span>',
    ml ? '<span class="tag">ML #' + ml.rank + '</span>' : '',
    tech ? '<span class="tag">量价 #' + tech.rank + '</span>' : '',
    nlp ? '<span class="tag ' + (nlp.sentiment >= 15 ? 'green' : nlp.sentiment <= -15 ? 'red' : '') + '">舆情 ' + (nlp.sentiment > 0 ? '+' : '') + Math.round(nlp.sentiment) + '</span>' : ''
  ].filter(Boolean).join('');
  return '<div class="resonance-row" data-code="' + esc(item.code) + '">' +
    '<span class="rank">' + String(item.rank || 0).padStart(2, '0') + '</span>' +
    '<div class="strategy-name"><b>' + esc(item.name) + '</b><span>' + esc(item.code) + ' · ' + esc(item.industry || '') + ' · ' + esc(item.board || '') + '</span><div class="reason">' + esc(item.reason || '') + '</div></div>' +
    '<div class="res-badges">' + badges + '</div>' +
    '<div class="strategy-quote"><strong>' + fmtPrice(item.price) + '</strong><span class="' + tone(item.pct) + '">' + fmtPct(item.pct) + '</span></div>' +
    '<div class="strategy-score"><b>' + Number(item.score).toFixed(1) + '</b><div class="bar"><i style="width:' + clamp(item.score, 0, 100) + '%"></i></div></div>' +
  '</div>';
}

function renderResonancePage() {
  const res = state.strategy.resonance;
  const loading = state.strategy.resonanceLoading;
  let rows;
  if (loading) {
    rows = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">合成量价技术、LightGBM 与本地 NLP 舆情…</p></div>';
  } else if (!res) {
    rows = '<div class="strategy-empty"><p>共振策略尚未计算。</p><button class="btn primary" data-action="load-resonance">开始合成</button></div>';
  } else if (!res.picks.length) {
    rows = '<div class="strategy-empty"><p>今日没有满足条件的共振研究候选。</p></div>';
  } else {
    rows = res.picks.map(resonanceRowHTML).join('');
  }

  const sum = res && res.summary ? res.summary : null;
  const regime = sum && sum.regime ? sum.regime : null;
  const vetoed = (res && res.vetoed) || [];
  const vetoListHTML = vetoed.length
    ? vetoed.map((item) => {
        const vr = (item.vetoReasons && item.vetoReasons[0]) || null;
        const tag = vr && vr.tags && vr.tags[0] ? vr.tags[0] : '负面舆情';
        const title = vr ? vr.title : (item.reason || '舆情负向触发拦截');
        const dt = vr && vr.date ? vr.source + ' · ' + vr.date : '';
        return '<div class="veto-item" data-code="' + esc(item.code) + '">' +
          '<div class="veto-head"><b>' + esc(item.name) + '</b><span>' + esc(item.code) + ' · 原排 #' + item.preVetoRank + '</span><div class="spacer"></div><span class="tag red">' + esc(tag) + '</span></div>' +
          '<div class="veto-title">' + esc(String(title).slice(0, 68)) + '</div>' +
          (dt ? '<div class="veto-meta">' + esc(dt) + '</div>' : '') +
        '</div>';
      }).join('')
    : '<div class="strategy-empty" style="padding:20px 16px"><p>当前高分候选中未检出重大负面公告/舆情拦截标的。</p></div>';

  return '<div class="strategy-grid">' +
    '<section class="panel strategy-picks">' +
      '<div class="panel-head"><div class="eyebrow">' + icon('zap') + 'MULTI-STRATEGY FUSION</div><h3>三策共振研究候选</h3><span class="sub">' + (res ? '截至 ' + esc(res.asOf) + ' · 候选 ' + res.candidateCount + ' 只' : '量价 × ML × NLP') + '</span><div class="spacer"></div><button class="link-btn" data-action="load-resonance">刷新合成' + icon('refresh') + '</button></div>' +
      '<div class="strategy-picks">' + rows + '</div>' +
      '<div class="picks-foot"><span>' + icon('shield') + ' 46% ML + 44% 量价 + 10% NLP · 单行业≤3</span><span class="dotline"></span><span>负面公告自动一票否决</span></div>' +
    '</section>' +
    '<aside class="strategy-side">' +
      '<section class="panel model-info-panel"><div class="panel-head"><h3>共振概览</h3><span class="sub">横截面合成</span></div>' +
        '<div class="model-facts">' +
          '<div><label>三策共振</label><b>' + (sum ? sum.tripleCount : 0) + ' 只</b></div>' +
          '<div><label>双策共振</label><b>' + (sum ? sum.dualCount : 0) + ' 只</b></div>' +
          '<div><label>风控拦截</label><b>' + (sum ? sum.vetoedCount : 0) + ' 只</b></div>' +
          '<div><label>本地舆情覆盖</label><b>' + (sum ? sum.nlpCachedCount : 0) + ' 只</b></div>' +
          (regime ? '<div><label>建议研究仓位</label><b>' + Math.round(regime.exposure * 100) + '% · ' + esc(regime.label) + '</b></div>' : '') +
          (sum && sum.industrySummary ? '<div><label>行业分散</label><b>' + sum.industrySummary.unique + ' 行业 · 单行业≤' + sum.maxPerIndustry + '</b></div>' : '') +
        '</div>' +
        '<div class="backtest-warning" style="padding:0 0 2px">若本地舆情覆盖数偏少，可先在「NLP 舆情」页执行一次扫描，共振页会自动接入最新公告风险过滤。</div>' +
      '</section>' +
      '<section class="panel model-info-panel"><div class="panel-head"><h3>负面舆情拦截清单</h3><span class="sub">' + vetoed.length + ' 只已过滤</span></div>' +
        '<div class="veto-list">' + vetoListHTML + '</div>' +
      '</section>' +
    '</aside>' +
  '</div>';
}

function fmtTrackerMetric(m) {
  if (!m) return '<span class="dim">--</span>';
  const cls = m.avgReturn >= 0 ? 'up' : 'down';
  const exCls = m.excess >= 0 ? 'up' : 'down';
  return '<span class="' + cls + '">' + fmtPct(m.avgReturn) + '</span><small class="' + exCls + '">超额 ' + fmtPct(m.excess) + '</small>';
}

function renderTrackerPage() {
  const tr = state.strategy.tracker;
  const loading = state.strategy.trackerLoading;
  const capturing = state.strategy.trackerCapturing;
  const filter = state.strategy.trackerFilter || 'all';
  const expandedId = state.strategy.trackerExpandedId;

  const summaryOrder = ['resonance', 'technical', 'ml', 'nlp'];
  const cardsHTML = tr && tr.summaryByStrategy
    ? '<div class="tracker-cards">' + summaryOrder.map((key) => {
        const s = tr.summaryByStrategy[key];
        const m = s.t10 || s.t5 || s.latest;
        const horizonLabel = s.t10 ? 'T+10 均收益' : s.t5 ? 'T+5 均收益' : '最新跟踪';
        return '<div class="panel tracker-card' + (filter === key ? ' active' : '') + '" data-tracker-filter="' + key + '">' +
          '<div class="tc-head"><b>' + esc(s.label) + '</b><span class="tag">' + s.snapshotCount + ' 期</span></div>' +
          '<div class="tc-val ' + (m ? tone(m.avgReturn) : '') + '">' + (m ? fmtPct(m.avgReturn) : '待积累') + '</div>' +
          '<div class="tc-sub">' + (m ? horizonLabel + ' · 超额 ' + fmtPct(m.excess) + ' · 胜率 ' + m.winRate + '%' : '已有 ' + s.snapshotCount + ' 期快照，T+1 后开始计收益') + '</div>' +
        '</div>';
      }).join('') + '</div>'
    : '';

  const filters = [
    ['all', '全部策略'],
    ['resonance', '三策共振'],
    ['technical', '量价技术'],
    ['ml', '机器学习'],
    ['nlp', 'NLP 舆情']
  ];
  const filterBar = '<div class="tracker-bar">' +
    '<div class="tracker-filters">' + filters.map(([k, label]) => '<button class="btn sm' + (filter === k ? ' primary' : '') + '" data-tracker-filter="' + k + '">' + label + '</button>').join('') + '</div>' +
    '<div class="spacer"></div>' +
    '<button class="btn sm primary" data-action="capture-tracker"' + (capturing ? ' disabled' : '') + '>' + icon('plus') + (capturing ? '归档中…' : '归档今日全部快照') + '</button>' +
    '<button class="btn sm" data-action="load-tracker">' + icon('refresh') + '刷新评估</button>' +
  '</div>';

  let tableHTML;
  if (loading) {
    tableHTML = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">正在对照本地历史库与行情评估已归档信号…</p></div>';
  } else if (!tr || !tr.snapshots.length) {
    tableHTML = '<div class="strategy-empty"><div class="orb" style="width:44px;height:44px;margin:0 auto 10px">' + icon('activity') + '</div><p>尚未归档历史策略快照。点击右上角「归档今日全部快照」，此后每次打开策略页也会自动按日期记录，用于 T+5 / T+10 / T+20 真实跟踪。</p></div>';
  } else {
    const list = filter === 'all' ? tr.snapshots : tr.snapshots.filter((s) => s.strategy === filter);
    if (!list.length) {
      tableHTML = '<div class="strategy-empty"><p>该策略暂无已归档快照，点击「归档今日全部快照」即可开始记录。</p></div>';
    } else {
      tableHTML = '<div class="tracker-table">' +
        '<div class="tt-head"><span>信号日期</span><span>策略</span><span>状态</span><span>最新跟踪</span><span>T+5</span><span>T+10</span><span>T+20</span></div>' +
        list.map((snap) => {
          const isOpen = expandedId === snap.id;
          const statusLabel = snap.status === 'settled'
            ? '已满 20 日'
            : snap.status === 'tracking'
              ? '跟踪中 · ' + snap.holdingDays + '日'
              : '待 T+1 生效';
          const statusCls = snap.status === 'settled' ? 'green' : snap.status === 'tracking' ? 'gold' : '';
          const picksHTML = isOpen
            ? '<div class="tracker-picks">' +
                '<div class="tp-head"><span>标的</span><span>信号价 / 入场价</span><span>最新</span><span>T+5</span><span>T+10</span><span>T+20</span></div>' +
                snap.picks.slice(0, 20).map((p) => {
                  const cell = (x) => x ? '<span class="' + tone(x.ret) + '">' + fmtPct(x.ret) + '</span>' : '<span class="dim">--</span>';
                  return '<div class="tp-row" data-code="' + esc(p.code) + '">' +
                    '<span><b>' + esc(p.name) + '</b> <em class="dim">' + esc(p.code) + ' · ' + esc(p.industry || '') + '</em></span>' +
                    '<span class="mono">' + fmtPrice(p.entryPrice || p.signalPrice) + '</span>' +
                    cell(p.latest) + cell(p.t5) + cell(p.t10) + cell(p.t20) +
                  '</div>';
                }).join('') +
              '</div>'
            : '';
          return '<div class="tt-group">' +
            '<div class="tt-row' + (isOpen ? ' open' : '') + '" data-tracker-toggle="' + esc(snap.id) + '">' +
              '<span class="mono">' + esc(snap.date) + '</span>' +
              '<span><span class="tag">' + esc(snap.strategyLabel) + '</span> <em class="dim">' + snap.pickCount + '只</em></span>' +
              '<span><span class="tag ' + statusCls + '">' + statusLabel + '</span></span>' +
              '<span class="tt-metric">' + fmtTrackerMetric(snap.latest) + '</span>' +
              '<span class="tt-metric">' + fmtTrackerMetric(snap.t5) + '</span>' +
              '<span class="tt-metric">' + fmtTrackerMetric(snap.t10) + '</span>' +
              '<span class="tt-metric">' + fmtTrackerMetric(snap.t20) + '</span>' +
            '</div>' + picksHTML +
          '</div>';
        }).join('') +
      '</div>';
    }
  }

  return cardsHTML +
    '<section class="panel tracker-panel">' +
      '<div class="panel-head"><div class="eyebrow">' + icon('activity') + 'PAPER TRACKING</div><h3>历史信号实盘跟踪</h3><span class="sub">' + (tr ? '已归档 ' + tr.totalSnapshots + ' 期 · ' + tr.totalDates + ' 个交易日 · 基准中证 500' : '真实快照追踪') + '</span></div>' +
      filterBar + tableHTML +
      '<div class="picks-foot"><span>' + icon('shield') + ' 仅统计真实归档后的 T+1 开盘入场与后续真实收益，不伪造回填</span><span class="dotline"></span><span>点击任意行展开当期 Top 20 明细</span></div>' +
    '</section>';
}

function renderStrategies() {
  const selected = state.strategy.selected || 'technical';
  const meta = {
    resonance: {
      eyebrow: 'MULTI-STRATEGY FUSION',
      title: '三策共振合成',
      heroTitle: '三策共振与风控过滤',
      desc: '将量价技术、LightGBM 机器学习与本地 NLP 舆情横截面合成，突出多策略共振标的并自动拦截重大负面公告风险。'
    },
    technical: {
      eyebrow: 'QUANT TECHNICAL',
      title: '量价技术策略',
      heroTitle: '今日量价信号',
      desc: '动量、趋势、相对强度、量能、突破、风险六维横截面评分；历史库 + 可复现回测。'
    },
    ml: {
      eyebrow: 'MACHINE LEARNING',
      title: '机器学习策略',
      heroTitle: '样本外排序与回撤风控',
      desc: '15 个价量特征、100 棵 LightGBM 浅树（10 日行业中性超额），配套单行业上限与中证 500 趋势/波动率动态控仓。'
    },
    nlp: {
      eyebrow: 'NLP / LLM',
      title: 'NLP 舆情策略',
      heroTitle: '实时事件雷达',
      desc: '公告与资讯事件评分（含否定词与复合短语去误判、北京时间归档），配置 Key 后可做 Top 10 LLM 精评。'
    },
    tracker: {
      eyebrow: 'PAPER TRACKING',
      title: '历史信号实盘跟踪',
      heroTitle: '历史信号实盘复盘',
      desc: '按交易日归档各策略 Top 20 真实快照，持续跟踪 T+5 / T+10 / T+20 相对中证 500 的真实表现与策略衰减。'
    }
  }[selected];
  const status = state.strategy.status;
  const ready = Boolean(status && status.ready);
  const loadingLive = state.strategy.loadingLive;
  let content;
  if (selected === 'resonance') {
    content = renderResonancePage();
  } else if (selected === 'ml') {
    content = renderMlPage();
  } else if (selected === 'nlp') {
    content = renderNlpPage();
  } else if (selected === 'tracker') {
    content = renderTrackerPage();
  } else {
    let rows;
    if (!status) {
      rows = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">读取历史库状态…</p></div>';
    } else if (!ready) {
      rows = '<div class="strategy-empty"><div class="orb" style="width:44px;height:44px;margin:0 auto 10px">' + icon('cpu') + '</div><p>先构建历史行情库，再生成量价技术信号。</p></div>';
    } else if (loadingLive) {
      rows = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">计算技术指标与横截面排名…</p></div>';
    } else if (state.strategy.live && state.strategy.live.picks.length) {
      rows = state.strategy.live.picks.slice(0, 20).map(strategyRowHTML).join('');
    } else {
      rows = '<div class="strategy-empty"><p>今日没有满足流动性/涨跌停/评分条件的标的。</p></div>';
    }
    content = '<div class="strategy-grid">' +
      '<section class="panel strategy-picks">' +
        '<div class="panel-head"><div class="eyebrow">' + icon('activity') + 'QUANT TECHNICAL</div><h3>量价技术选股</h3><span class="sub">' + (state.strategy.live ? '截至 ' + esc(state.strategy.live.asOf) + ' · 候选 ' + state.strategy.live.candidateCount + ' / ' + state.strategy.live.universe : '六维横截面') + '</span><div class="spacer"></div>' + (ready ? '<button class="link-btn" data-action="refresh-technical">刷新信号' + icon('refresh') + '</button>' : '') + '</div>' +
        '<div class="strategy-picks">' + rows + '</div>' +
        '<div class="picks-foot"><span>' + icon('shield') + ' 已过滤涨跌停、低流动性、ST 与次新</span><span class="dotline"></span><span>信号日为收盘，下一交易日开盘执行</span></div>' +
      '</section>' +
      '<aside class="strategy-side">' + backtestPanelHTML() + '</aside>' +
    '</div>';
  }
  const errMsg = state.strategy.error || state.strategy.mlError || state.strategy.nlpError || state.strategy.resonanceError || state.strategy.trackerError;
  const error = errMsg ? '<div class="test-result err show" style="margin:0 20px 12px">' + esc(errMsg) + '</div>' : '';
  const heroIcon = selected === 'ml' ? 'cpu' : selected === 'nlp' ? 'sparkles' : selected === 'resonance' ? 'zap' : 'activity';
  const badgeLabel = { resonance: '三策共振', technical: '量价技术', ml: 'LightGBM', nlp: 'NLP / LLM', tracker: '实盘跟踪' }[selected] || '策略';
  return '<div class="strategies view-enter">' +
    '<div class="strategy-hero"><div><div class="eyebrow">' + icon(heroIcon) + esc(meta.eyebrow) + '</div><h2>' + esc(meta.heroTitle || meta.title) + '</h2><p>' + esc(meta.desc) + '</p></div><div class="spacer"></div><div class="strategy-badges"><span class="tag green">' + badgeLabel + ' · 当前页面</span><span class="tag">研究候选 · 非投资建议</span></div></div>' +
    (selected === 'nlp' || selected === 'tracker' ? '' : historyBannerHTML()) + error + content +
    '<div style="display:flex;justify-content:space-between;color:#465166;font-size:9px;padding:0 2px 4px"><span>数据：东方财富公开行情 · 本地历史库 · 前 800 只成交额股票</span><span>回测存在幸存者偏差与执行近似，仅供研究</span></div>' +
    '</div>';
}

function drawStrategyCharts() {
  const selected = state.strategy.selected || 'technical';
  if (selected === 'technical') {
    const bt = state.strategy.backtest;
    const canvas = document.getElementById('equityChart');
    if (bt && canvas && bt.equity && bt.equity.length > 1) drawEquityCurve(canvas, bt.equity);
  } else if (selected === 'ml') {
    const bt = state.strategy.mlBacktest;
    const canvas = document.getElementById('mlEquityChart');
    if (bt && canvas && bt.equity && bt.equity.length > 1) drawEquityCurve(canvas, bt.equity);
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
        try {
          state.strategy.live = await API.technical();
        } catch (error) {
          state.strategy.error = cleanError(error);
        }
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
    if (state.view === 'strategies') setTimeout(() => initStrategyPage(), 500);
  } else if (payload.phase === 'error') {
    state.strategy.error = payload.label || '历史库同步失败';
    if (state.view === 'strategies') render();
  }
}

/* ---------------- modal ---------------- */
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
        '<p class="hint" style="margin-top:10px">六因子：趋势（60 日 / 年初至今 / 当日）、估值（PE / PB）、质量（ROE / 增速 / 毛利率 / 负债）、资金（主力净流入 / 换手）、流动性（成交额 / 换手适度性）、风控（振幅 / 波动 / 负债）。评分为全市场百分位相对强弱，不预测收益。</p></div>' +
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
      '<div class="setting-section"><h4>本地数据</h4><p>行情缓存、自选股与设置都保存在本机。行情缓存约几分钟自动过期。</p>' +
        '<div class="data-actions"><button class="btn sm" data-action="reveal-data">' + icon('external') + '打开数据目录</button><span class="hint" style="align-self:center">模型 Key 以明文保存在 settings.json，请注意保管。</span></div></div>' +
    '</div>' +
    '<div class="modal-foot"><span class="hint">仅供研究学习，不构成投资建议</span><div class="spacer"></div><button class="btn ghost" data-action="close-modal">取消</button><button class="btn primary" data-action="save-settings">保存设置</button></div>' +
    '</div></div>';
  root.dataset.open = '1';
}

function closeSettings() {
  const root = document.getElementById('modalRoot');
  root.innerHTML = '';
  delete root.dataset.open;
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
    closeSettings();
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

/* ---------------- actions & events ---------------- */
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
  if (state.overview) {
    if (!added) state.overview.watchlist = (state.overview.watchlist || []).filter((item) => item.code !== code);
  }
  if (state.view === 'stock' || state.view === 'watchlist') render();
  try {
    await API.setWatchlist(state.watchlist);
    toast(added ? '已加入自选' : '已移出自选');
    loadOverview();
  } catch (error) {
    state.watchlist = previous;
    updateWatchCount();
    toast('操作失败：' + cleanError(error), 'err');
    render();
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

function onViewClick(event) {
  const actionEl = event.target.closest('[data-action]');
  if (actionEl) {
    const action = actionEl.dataset.action;
    if (action === 'go-screener') { navigate('#/screener'); return; }
    if (action === 'go-watchlist') { navigate('#/watchlist'); return; }
    if (action === 'go-dashboard') { navigate('#/dashboard'); return; }
    if (action === 'open-settings') { openSettings(); return; }
    if (action === 'close-modal') { closeSettings(); return; }
    if (action === 'save-settings') { saveSettingsFromModal(); return; }
    if (action === 'test-llm') { testLlmFromModal(); return; }
    if (action === 'reveal-data') { API.revealData().then(() => toast('已打开数据目录')).catch((error) => toast(cleanError(error), 'err')); return; }
    if (action === 'retry') {
      if (state.view === 'screener') loadStocks(true);
      else loadOverview(true);
      return;
    }
    if (action === 'retry-detail') { loadDetail(state.detailCode, true); return; }
    if (action === 'refresh-detail') { loadDetail(state.detailCode, true); return; }
    if (action === 'back') {
      const target = state.lastList === 'screener' ? '#/screener' : state.lastList === 'strategies' ? '#/strategies/' + (state.strategy.selected || 'technical') : state.lastList === 'watchlist' ? '#/watchlist' : '#/dashboard';
      navigate(target);
      return;
    }
    if (action === 'toggle-watch') { toggleWatch(actionEl.dataset.code || state.detailCode); return; }
    if (action === 'remove-watch') { event.stopPropagation(); toggleWatch(actionEl.dataset.code); return; }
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
    drawDetailCharts();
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
    renderScreenerTableOnly();
    return;
  }

  const pageEl = event.target.closest('[data-page]');
  if (pageEl) {
    const value = pageEl.dataset.page;
    const totalPages = Math.max(1, Math.ceil(filteredStocks().length / state.pageSize));
    if (value === 'prev') state.page = Math.max(1, state.page - 1);
    else if (value === 'next') state.page = Math.min(totalPages, state.page + 1);
    else state.page = Number(value);
    renderScreenerTableOnly();
    const wrap = document.querySelector('.content');
    if (wrap) wrap.scrollTop = 0;
    return;
  }

  const sectorEl = event.target.closest('[data-sector]');
  if (sectorEl) {
    state.filters = { ...state.filters, board: '全部', industry: '全部', q: sectorEl.dataset.sector, minScore: 0 };
    state.page = 1;
    navigate('#/screener');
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
  const value = key === 'industry' ? select.value : Number(select.value);
  state.filters[key] = value;
  state.page = 1;
  renderScreenerTableOnly();
}

function onViewInput(event) {
  if (event.target.id === 'screenerSearch') {
    state.filters.q = event.target.value;
    state.page = 1;
    clearTimeout(state.search.timer);
    state.search.timer = setTimeout(renderScreenerTableOnly, 120);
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
      else if (key === 'minScore') output.textContent = String(value);
      else output.textContent = value + '%';
    }
    renderScreenerTableOnly();
  }
}

function render() {
  updateChrome();
  const view = document.getElementById('view');
  if (!view) return;
  if (state.view === 'dashboard') {
    view.innerHTML = renderDashboard();
    drawDashboardCharts();
  } else if (state.view === 'screener') {
    view.innerHTML = renderScreener();
    if (state.stocks) renderScreenerTableOnly();
  } else if (state.view === 'watchlist') {
    view.innerHTML = renderWatchlist();
  } else if (state.view === 'strategies') {
    view.innerHTML = renderStrategies();
    drawStrategyCharts();
  } else if (state.view === 'stock') {
    view.innerHTML = renderDetail();
    if (state.detail) drawDetailCharts();
  }
  updateWatchCount();
  setStatus(activeStatus());
}

/* ---------------- search ---------------- */
function hideSearch() {
  state.search.open = false;
  state.search.items = [];
  const drop = document.getElementById('searchDrop');
  if (drop) { drop.classList.remove('open'); drop.innerHTML = ''; }
}

function renderSearchDrop() {
  const drop = document.getElementById('searchDrop');
  const input = document.getElementById('searchInput');
  if (!drop || !input) return;
  if (!state.search.open || !state.search.items.length) { drop.classList.remove('open'); return; }
  drop.innerHTML = state.search.items.map((item, index) =>
    '<button class="search-hit' + (index === state.search.index ? ' active' : '') + '" data-code="' + esc(item.code) + '">' +
    '<b>' + esc(item.name) + '</b><span>' + esc(item.code) + '</span><em class="' + tone(item.pct) + '">' + fmtPct(item.pct) + '</em></button>'
  ).join('');
  drop.classList.add('open');
}

async function performSearch(query) {
  const q = query.trim();
  if (!q) { hideSearch(); return; }
  try {
    const items = await API.search(q, 8);
    state.search.items = items;
    state.search.index = 0;
    state.search.open = true;
    const drop = document.getElementById('searchDrop');
    if (!items.length) {
      if (drop) { drop.innerHTML = '<div class="search-empty">没有找到匹配的股票</div>'; drop.classList.add('open'); }
      state.search.open = false;
    } else {
      renderSearchDrop();
    }
  } catch (error) {
    hideSearch();
  }
}

function selectSearch(code) {
  const input = document.getElementById('searchInput');
  if (input) input.value = '';
  hideSearch();
  navigate('#/stock/' + code);
}

/* ---------------- events ---------------- */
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
  modalRoot.addEventListener('click', (event) => {
    if (event.target.matches('[data-modal-backdrop]')) { closeSettings(); return; }
    const actionEl = event.target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === 'close-modal') closeSettings();
      else if (action === 'save-settings') saveSettingsFromModal();
      else if (action === 'test-llm') testLlmFromModal();
      else if (action === 'reveal-data') API.revealData().then(() => toast('已打开数据目录')).catch((error) => toast(cleanError(error), 'err'));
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
      if (state.view === 'stock' && state.detail) drawDetailCharts();
      if (state.view === 'dashboard' && state.overview) drawDashboardCharts();
      if (state.view === 'strategies' && (state.strategy.backtest || state.strategy.mlBacktest)) drawStrategyCharts();
    }, 180);
  });

  document.addEventListener('keydown', (event) => {
    const meta = event.metaKey || event.ctrlKey;
    if (meta && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      const input = document.getElementById('searchInput');
      if (input) { input.focus(); input.select(); }
      return;
    }
    if (meta && event.key === ',') { event.preventDefault(); openSettings(); return; }
    if (meta && event.key === '1') { event.preventDefault(); navigate('#/screener'); return; }
    if (meta && event.key === '2') { event.preventDefault(); navigate('#/watchlist'); return; }
    if (meta && event.key === '3') { event.preventDefault(); navigate('#/dashboard'); return; }
    if (meta && event.key === '4') { event.preventDefault(); navigate('#/strategies/' + (state.strategy.selected || 'resonance')); return; }
    if (meta && event.key === '5') { event.preventDefault(); navigate('#/strategies/tracker'); return; }
    if (event.key === 'Escape') {
      if (document.getElementById('modalRoot').dataset.open) { closeSettings(); return; }
      hideSearch();
    }
  });
}

async function refreshCurrent(manual) {
  const button = document.getElementById('refreshBtn');
  if (button) button.classList.add('spinning');
  try {
    if (state.view === 'stock') await loadDetail(state.detailCode, true);
    else if (state.view === 'screener') await loadStocks(true);
    else if (state.view === 'strategies') {
      const sel = state.strategy.selected || 'technical';
      if (sel === 'resonance') await loadResonance();
      else if (sel === 'ml') await loadMl(true);
      else if (sel === 'nlp') await loadNlp();
      else if (sel === 'tracker') await loadTracker();
      else await refreshTechnical();
    }
    else await loadOverview(true);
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
        const input = document.getElementById('searchInput');
        if (input) { input.focus(); input.select(); }
      } else if (command === 'refresh') {
        refreshCurrent(true);
      } else if (String(command).startsWith('route:')) {
        navigate(String(command).slice(6));
      }
    });
  }
}

async function init() {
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
    state.watchlist = bootstrap.watchlist || [];
    state.strategy.status = bootstrap.history || null;
    applyPlatformLabels(bootstrap.platform);
    updateWatchCount();
    handleRoute();
    if (bootBar) bootBar.style.width = '100%';
  } catch (error) {
    state.error = cleanError(error);
    render();
    showBootError(state.error);
  }
  startAutoRefresh();
}

init();
