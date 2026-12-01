'use strict';

const { app, BrowserWindow, Menu, ipcMain, shell, nativeTheme, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { JsonStore } = require('./lib/store');
const { MarketService, breadthOf } = require('./lib/market');
const { HistoryService } = require('./lib/history');
const { TechnicalStrategy } = require('./lib/strategies/technical');
const { MlStrategy } = require('./lib/strategies/ml');
const { NewsService } = require('./lib/news');
const { NlpStrategy } = require('./lib/strategies/nlp');
const { ResonanceStrategy } = require('./lib/strategies/resonance');
const { SignalTracker } = require('./lib/strategies/tracker');
const engine = require('./lib/engine');

app.setName('ZhiXuanAlpha');

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

// Windows 任务栏分组 / 通知需要显式 AppUserModelID。
if (IS_WIN) app.setAppUserModelId('com.zhixuan.alpha');

const isDev = !app.isPackaged;
const shotArg = process.argv.find((arg) => arg.startsWith('--screenshot='));
const routeArg = process.argv.find((arg) => arg.startsWith('--route='));
const userDataArg = process.argv.find((arg) => arg.startsWith('--zx-userdata='));
const SCREENSHOT = shotArg ? shotArg.split('=').slice(1).join('=') : null;
const START_ROUTE = routeArg ? routeArg.split('=').slice(1).join('=') : '';
const SELFTEST = process.argv.includes('--selftest');
const OPEN_SETTINGS = process.argv.includes('--open-settings');
const clickArg = process.argv.find((arg) => arg.startsWith('--click-selector='));
const CLICK_SELECTOR = clickArg ? clickArg.split('=').slice(1).join('=') : '';
const scrollArg = process.argv.find((arg) => arg.startsWith('--scroll='));
const SCROLL_TO = scrollArg ? Number(scrollArg.split('=')[1]) : 0;
const winArg = process.argv.find((arg) => arg.startsWith('--win='));
const [WIN_WIDTH, WIN_HEIGHT] = winArg
  ? winArg.split('=')[1].split('x').map((value) => Number(value))
  : [1512, 952];

if (userDataArg) {
  const dir = userDataArg.split('=').slice(1).join('=');
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
}

let mainWindow = null;
let store = null;
let market = null;
let historyService = null;
let technicalStrategy = null;
let mlStrategy = null;
let newsService = null;
let nlpStrategy = null;
let resonanceStrategy = null;
let signalTracker = null;

const state = {
  overview: null,
  scored: null,
  computedAt: 0,
  profileKey: null,
  regimeKey: null,
  strategyIndex: null
};

async function getStrategyIndex() {
  if (!historyService || !historyService.status().ready) return null;
  const asOf = historyService.meta && historyService.meta.asOf;
  if (state.strategyIndex && state.strategyIndex.asOf === asOf && Date.now() - state.strategyIndex.ts < 300000) {
    return state.strategyIndex;
  }
  try {
    const [techRes, mlRes] = await Promise.all([
      technicalStrategy.latest(1000),
      mlStrategy.latest(1000, { maxPerIndustry: 0 })
    ]);
    const techPicks = techRes.picks || [];
    const mlPicks = mlRes.picks || [];
    state.strategyIndex = {
      asOf: mlRes.asOf || techRes.asOf || asOf,
      ts: Date.now(),
      techTotal: techPicks.length,
      mlTotal: mlPicks.length,
      techByCode: new Map(techPicks.map((item) => [item.code, item])),
      mlByCode: new Map(mlPicks.map((item) => [item.code, item]))
    };
    return state.strategyIndex;
  } catch {
    return null;
  }
}

function evaluateStockAlerts(stock, note, nlpItem) {
  const alerts = [];
  if (stock && Number.isFinite(stock.price) && note) {
    if (Number.isFinite(note.alertHigh) && stock.price >= note.alertHigh) {
      alerts.push({
        type: 'price_high',
        tone: 'up',
        label: '触及上限 ≥ ¥' + note.alertHigh.toFixed(2)
      });
    }
    if (Number.isFinite(note.alertLow) && stock.price <= note.alertLow) {
      alerts.push({
        type: 'price_low',
        tone: 'down',
        label: '触及下限 ≤ ¥' + note.alertLow.toFixed(2)
      });
    }
  }
  if (nlpItem && nlpItem.riskFlag) {
    const vr = nlpItem.vetoReasons && nlpItem.vetoReasons[0];
    const tag = vr && vr.tags && vr.tags[0] ? vr.tags[0] : '负面舆情';
    alerts.push({
      type: 'nlp_risk',
      tone: 'risk',
      label: '负面公告：' + tag,
      title: vr ? vr.title : (nlpItem.reason || ''),
      date: vr ? vr.date : ''
    });
  }
  return alerts;
}

function buildWatchlistBundle(byCode = null) {
  const meta = store.getWatchlistMeta();
  const flat = [...new Set(meta.groups.flatMap((g) => g.codes))];
  const alertsByCode = {};
  let alertCount = 0;
  for (const code of flat) {
    const stock = byCode ? byCode.get(code) : null;
    const note = meta.notes[code] || null;
    const nlpItem = stock && nlpStrategy ? nlpStrategy.analyzeOne(stock) : null;
    const alerts = evaluateStockAlerts(stock, note, nlpItem);
    if (alerts.length) {
      alertsByCode[code] = alerts;
      alertCount += alerts.length;
    }
  }
  return {
    groups: meta.groups,
    notes: meta.notes,
    flat,
    alertsByCode,
    alertCount
  };
}

function marketStatus(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const weekday = map.weekday;
  const hour = Number(map.hour);
  const minute = Number(map.minute);
  const minutes = hour * 60 + minute;
  const date = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now).replaceAll('/', '-');

  if (weekday === 'Sat' || weekday === 'Sun') return { key: 'closed', label: '周末休市', date };
  if (minutes < 555) return { key: 'pre', label: '未开盘', date };
  if (minutes < 570) return { key: 'auction', label: '集合竞价', date };
  if (minutes <= 690) return { key: 'open', label: '交易中', date };
  if (minutes < 780) return { key: 'break', label: '午间休市', date };
  if (minutes <= 900) return { key: 'open', label: '交易中', date };
  return { key: 'closed', label: '已收盘', date };
}

function compactStock(stock) {
  return {
    code: stock.code,
    name: stock.name,
    market: stock.market,
    board: stock.board,
    price: stock.price,
    pct: stock.pct,
    change: stock.change,
    amount: stock.amount,
    turnover: stock.turnover,
    pe: stock.pe,
    pb: stock.pb,
    mcap: stock.mcap,
    floatMcap: stock.floatMcap,
    mom60: stock.mom60,
    ytd: stock.ytd,
    roe: stock.roe,
    revenueGrowth: stock.revenueGrowth,
    profitGrowth: stock.profitGrowth,
    grossMargin: stock.grossMargin,
    debtRatio: stock.debtRatio,
    inflow: stock.inflow,
    industry: stock.industry,
    listDate: stock.listDate,
    volRatio: stock.volRatio,
    amplitude: stock.amplitude,
    limitPct: stock.limitPct,
    isST: stock.isST,
    score: stock.score,
    rank: stock.rank,
    factors: stock.factors,
    tags: stock.tags
  };
}

function getScored(snapshot, settings, regime, force = false) {
  const sameProfile = state.profileKey === settings.riskProfile;
  const sameRegime = state.regimeKey === (regime && regime.key);
  if (!force && state.scored && sameProfile && sameRegime && Date.now() - state.computedAt < 90000) {
    return state.scored;
  }
  const result = engine.scoreUniverse(snapshot.stocks, settings, regime);
  state.scored = result;
  state.profileKey = settings.riskProfile;
  state.regimeKey = regime && regime.key;
  state.computedAt = Date.now();
  return result;
}

async function composeOverview(force = false) {
  const settings = store.getSettings();
  const [snapshot, indices, sectors] = await Promise.all([
    market.getSnapshot({ force }),
    market.getIndices({ force }),
    market.getSectors({ force })
  ]);
  const breadth = breadthOf(snapshot.stocks);
  const regime = engine.buildRegime(indices.list, breadth);
  const { scored, profile } = getScored(snapshot, settings, regime, force);

  const picks = engine.selectPicks(scored, 10);
  const pickCards = await Promise.all(
    picks.map(async (stock) => {
      let spark = [];
      try {
        const bars = await market.getKline(stock.market, stock.code, 40, { key: 'pick_' + stock.code });
        spark = bars.map((bar) => bar.close);
      } catch {
        spark = [];
      }
      return {
        ...compactStock(stock),
        reason: engine.pickReason(stock),
        spark
      };
    })
  );

  const byCode = new Map(scored.map((stock) => [stock.code, stock]));
  const watchlistMeta = buildWatchlistBundle(byCode);
  const watchCards = watchlistMeta.flat
    .map((code) => byCode.get(code))
    .filter(Boolean)
    .map((stock) => ({
      ...compactStock(stock),
      alerts: watchlistMeta.alertsByCode[stock.code] || [],
      note: watchlistMeta.notes[stock.code] || null
    }));

  const topSectors = sectors.list.slice(0, 12);
  const coolSectors = sectors.list.slice(-4).reverse();

  state.overview = {
    updatedAt: Date.now(),
    dataTime: snapshot.ts,
    stale: Boolean(snapshot.stale || indices.stale || sectors.stale),
    profile: { key: settings.riskProfile, label: profile.label, desc: profile.desc, weights: profile.weights },
    regime,
    breadth,
    indices: indices.list,
    sectors: topSectors,
    coolSectors,
    picks: pickCards,
    watchlist: watchCards,
    watchlistMeta,
    stats: {
      scanned: snapshot.stocks.length,
      totalAmount: breadth.totalAmount,
      medianPct: breadth.medianPct,
      upRatio: breadth.upRatio
    },
    status: marketStatus(),
    marketStatus: marketStatus()
  };
  return state.overview;
}

async function composeStocks(force = false) {
  const settings = store.getSettings();
  const [snapshot, indices] = await Promise.all([
    market.getSnapshot({ force }),
    market.getIndices({ force })
  ]);
  const breadth = breadthOf(snapshot.stocks);
  const regime = engine.buildRegime(indices.list, breadth);
  const { scored, profile } = getScored(snapshot, settings, regime, force);
  return {
    updatedAt: Date.now(),
    stale: Boolean(snapshot.stale),
    profile: { key: settings.riskProfile, label: profile.label, weights: profile.weights },
    regime,
    stocks: scored.map(compactStock)
  };
}

async function getDetail(code, force = false) {
  const settings = store.getSettings();
  const [snapshot, indices] = await Promise.all([
    market.getSnapshot({ force }),
    market.getIndices({ force })
  ]);
  const breadth = breadthOf(snapshot.stocks);
  const regime = engine.buildRegime(indices.list, breadth);
  const { scored, industries } = getScored(snapshot, settings, regime, force);
  const stock = scored.find((item) => item.code === code);
  if (!stock) throw new Error('未找到股票 ' + code);
  const [bars, indexBars, stratIdx] = await Promise.all([
    market.getKline(stock.market, stock.code, 300),
    market.getKline(1, '000001', 300, { key: 'index_000001_detail' }).catch(() => []),
    getStrategyIndex()
  ]);
  const detail = engine.buildDetail(stock, bars, indexBars, { regime, industries, settings });
  const techItem = stratIdx && stratIdx.techByCode.get(stock.code);
  const mlItem = stratIdx && stratIdx.mlByCode.get(stock.code);
  const nlpItem = nlpStrategy ? nlpStrategy.analyzeOne(stock) : null;
  const watchMetaAll = store.getWatchlistMeta();
  const groupIds = watchMetaAll.groups.filter((g) => g.codes.includes(stock.code)).map((g) => g.id);
  const note = watchMetaAll.notes[stock.code] || null;
  const alerts = evaluateStockAlerts(stock, note, nlpItem);

  return {
    stock,
    bars,
    indicators: detail.indicators,
    plan: detail.plan,
    narrative: detail.narrative,
    industry: detail.industry,
    strategyContext: {
      asOf: stratIdx ? stratIdx.asOf : null,
      historyReady: Boolean(historyService && historyService.status().ready),
      technical: techItem
        ? {
            rank: techItem.rank,
            total: stratIdx.techTotal,
            score: techItem.score,
            tags: techItem.tags || [],
            reason: techItem.reason || ''
          }
        : null,
      ml: mlItem
        ? {
            rank: mlItem.rank,
            total: stratIdx.mlTotal,
            score: mlItem.score,
            prediction: mlItem.prediction,
            tags: mlItem.tags || [],
            reason: mlItem.reason || ''
          }
        : null,
      nlp: nlpItem
        ? {
            cached: true,
            sentiment: nlpItem.sentiment,
            materiality: nlpItem.materiality,
            confidence: nlpItem.confidence,
            categories: nlpItem.categories || [],
            riskFlag: Boolean(nlpItem.riskFlag),
            vetoReasons: nlpItem.vetoReasons || [],
            tags: nlpItem.tags || [],
            evidence: nlpItem.evidence || [],
            articleCount: nlpItem.articleCount || 0,
            reason: nlpItem.reason || ''
          }
        : { cached: false }
    },
    watchMeta: {
      groupIds,
      note,
      alerts
    },
    regime,
    profile: settings.riskProfile,
    updatedAt: Date.now(),
    status: marketStatus()
  };
}

function normalizeBase(baseUrl) {
  let base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (base.endsWith('/chat/completions')) return base;
  if (/\/v\d+$/.test(base)) return base + '/chat/completions';
  return base + '/chat/completions';
}

async function chatCompletion(messages, options = {}, overrideLlm = null) {
  const settings = store.getSettings();
  const llm = { ...(settings.llm || {}), ...(overrideLlm || {}) };
  if (!llm.apiKey) {
    const error = new Error('尚未配置 AI 模型 API Key');
    error.code = 'NO_KEY';
    throw error;
  }
  const url = normalizeBase(llm.baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + llm.apiKey
      },
      body: JSON.stringify({
        model: llm.model || 'deepseek-chat',
        messages,
        temperature: options.temperature == null ? 0.6 : options.temperature,
        max_tokens: options.maxTokens || 1400
      })
    });
    const text = await response.text();
    if (!response.ok) throw new Error('模型接口 ' + response.status + ': ' + text.slice(0, 300));
    let payload;
    try { payload = JSON.parse(text); } catch { throw new Error('模型返回非 JSON 内容'); }
    const content = payload && payload.choices && payload.choices[0] && payload.choices[0].message && payload.choices[0].message.content;
    if (!content) throw new Error('模型没有返回有效内容');
    return { content, model: payload.model || llm.model, usage: payload.usage || null };
  } finally {
    clearTimeout(timer);
  }
}

function buildDeepPrompt(detail) {
  const s = detail.stock;
  const i = detail.indicators;
  const plan = detail.plan;
  const facts = {
    股票: s.name + '(' + s.code + ')',
    行业: s.industry,
    现价: s.price,
    当日涨跌: s.pct,
    评分: s.score,
    因子: s.factors,
    标签: s.tags,
    估值: { PE: s.pe, PB: s.pb, ROE: s.roe, 营收同比: s.revenueGrowth, 净利同比: s.profitGrowth, 毛利率: s.grossMargin, 负债率: s.debtRatio },
    市值: { 总市值亿: s.mcap ? Math.round(s.mcap / 1e8) : null, 流通市值亿: s.floatMcap ? Math.round(s.floatMcap / 1e8) : null },
    资金: { 主力净流入亿: s.inflow ? Number((s.inflow / 1e8).toFixed(2)) : null, 换手率: s.turnover },
    技术: i,
    计划: plan,
    市场环境: detail.regime,
    风险提示: detail.narrative.risks
  };
  return [
    {
      role: 'system',
      content: '你是一名严谨的 A 股量化研究员。请基于给定的结构化数据，输出中文个股研究简报。要求：1) 分为「核心判断」「关键依据」「主要风险」「操作参考」四段；2) 所有结论必须引用具体数字；3) 明确区分事实与推断；4) 不承诺收益，不给出保证性表述；5) 总字数 500-750 字，语言专业、克制。'
    },
    {
      role: 'user',
      content: '请分析以下股票数据，并给出研究简报：\n' + JSON.stringify(facts, null, 2)
    }
  ];
}

function createWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const defaultWidth = IS_WIN
    ? Math.max(1180, Math.min(1512, workArea.width - 60))
    : Math.max(1100, Math.min(1512, workArea.width - 40));
  const defaultHeight = IS_WIN
    ? Math.max(740, Math.min(952, workArea.height - 80))
    : Math.max(700, Math.min(952, workArea.height - 40));

  const windowOptions = {
    width: Number.isFinite(WIN_WIDTH) ? WIN_WIDTH : defaultWidth,
    height: Number.isFinite(WIN_HEIGHT) ? WIN_HEIGHT : defaultHeight,
    minWidth: IS_MAC ? 1080 : 1180,
    minHeight: IS_MAC ? 700 : (IS_WIN ? 720 : 760),
    backgroundColor: '#0a0e16',
    title: '智选 Alpha',
    show: false,
    icon: path.join(__dirname, '..', 'assets', IS_WIN ? 'AppIcon.ico' : 'AppIcon-1024.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  };

  if (IS_MAC) {
    windowOptions.titleBarStyle = 'hiddenInset';
    windowOptions.trafficLightPosition = { x: 18, y: 20 };
    windowOptions.vibrancy = 'under-window';
    windowOptions.visualEffectState = 'active';
  } else if (IS_WIN) {
    // Windows 11：隐藏系统标题栏，但保留原生最小化 / 最大化 / 关闭按钮。
    windowOptions.titleBarStyle = 'hidden';
    windowOptions.titleBarOverlay = {
      color: '#0a0e16',
      symbolColor: '#e9eef7',
      height: 40
    };
    windowOptions.autoHideMenuBar = true;
    windowOptions.thickFrame = true;
  }

  mainWindow = new BrowserWindow(windowOptions);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (SCREENSHOT) mainWindow.focus();
  });

  if (IS_MAC) {
    mainWindow.on('enter-full-screen', () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('window:fullscreen', true);
    });
    mainWindow.on('leave-full-screen', () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('window:fullscreen', false);
    });
  }

  if (IS_WIN && isDev) {
    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
        event.preventDefault();
        mainWindow.webContents.toggleDevTools();
      }
    });
  }

  if (SELFTEST) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(() => runSelfTest(), 1200);
    });
  }

  mainWindow.loadFile(path.join(__dirname, '..', 'src', 'index.html'));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file:')) event.preventDefault();
  });

  if (START_ROUTE) {
    mainWindow.webContents.once('did-finish-load', () => {
      mainWindow.webContents.executeJavaScript(
        'window.location.hash = ' + JSON.stringify(START_ROUTE) + ';'
      ).catch(() => {});
    });
  }

  if (SCREENSHOT) captureWhenReady();
}

async function captureWhenReady() {
  const started = Date.now();
  try {
    while (Date.now() - started < 70000) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      if (!mainWindow || mainWindow.isDestroyed()) return;
      let ready = false;
      try {
        const expected = START_ROUTE || '#/dashboard';
        ready = await mainWindow.webContents.executeJavaScript(
          'Boolean(window.__APP_READY__) && window.__APP_READY_ROUTE__ === ' + JSON.stringify(expected)
        );
      } catch {
        ready = false;
      }
      if (ready) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 800));
    if (SCROLL_TO) {
      await mainWindow.webContents.executeJavaScript(
        'var el = document.querySelector(".content"); if (el) el.scrollTop = ' + SCROLL_TO + ';'
      );
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    if (OPEN_SETTINGS) {
      await mainWindow.webContents.executeJavaScript("document.getElementById('settingsBtn').click();");
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
    if (CLICK_SELECTOR) {
      await mainWindow.webContents.executeJavaScript(
        'var el = document.querySelector(' + JSON.stringify(CLICK_SELECTOR) + '); if (el) el.click();'
      );
      await new Promise((resolve) => setTimeout(resolve, 9000));
    }
    // Screenshot mode: the OS cursor may sit over a chart when the window opens.
    await mainWindow.webContents.executeJavaScript(
      "document.querySelectorAll('canvas').forEach((canvas) => canvas.dispatchEvent(new MouseEvent('mouseleave')));" +
      "const tip = document.getElementById('chartTip'); if (tip) tip.style.display = 'none';"
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    const image = await mainWindow.webContents.capturePage();
    fs.mkdirSync(path.dirname(SCREENSHOT), { recursive: true });
    fs.writeFileSync(SCREENSHOT, image.toPNG());
    console.log('Screenshot saved:', SCREENSHOT);
  } catch (error) {
    console.error('Screenshot failed:', error);
  } finally {
    app.quit();
  }
}

async function runSelfTest() {
  const script = `(async () => {
    const out = { ok: true };
    let stage = 'boot';
    const q = (sel) => document.querySelector(sel);
    const qa = (sel) => Array.from(document.querySelectorAll(sel));
    const txt = (sel) => { const el = q(sel); return el ? el.textContent.trim().replace(/\\s+/g, ' ') : ''; };
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const waitFor = async (fn, label, timeout = 30000) => {
      const started = Date.now();
      while (Date.now() - started < timeout) {
        let value = false;
        try { value = await fn(); } catch { value = false; }
        if (value) return value;
        await sleep(220);
      }
      throw new Error('timeout waiting for ' + label + ' at ' + location.hash);
    };
    try {
      stage = 'dashboard';
      await waitFor(() => window.__APP_READY__, 'dashboard ready');
      out.dashboard = { picks: qa('.pick-row').length, indexCards: qa('.index-card').length, regime: txt('.regime-title') };

      stage = 'screener';
      q('[data-view="screener"]').click();
      await waitFor(() => qa('#screenerTable .tabulator-row').length > 0, 'screener rows');
      out.screener = { rows: qa('#screenerTable .tabulator-row').length, result: txt('#resultBar') };

      stage = 'screener-filter';
      const filterInput = q('#screenerSearch');
      filterInput.value = '600519';
      filterInput.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(700);
      out.filter = { rows: qa('#screenerTable .tabulator-row').length, first: txt('#screenerTable .tabulator-row') };

      stage = 'detail';
      q('#screenerTable .tabulator-row').click();
      await waitFor(() => location.hash === '#/stock/600519' && q('#mainChart') && window.__APP_READY_ROUTE__ === location.hash, 'detail ready');
      await sleep(400);
      out.detail = { title: txt('.stock-id h2'), score: txt('.ring-inner b'), narrative: qa('.narr-block').length, plan: Boolean(q('.plan-panel')) };

      stage = 'watch-add';
      q('[data-action="toggle-watch"]').click();
      await sleep(1500);
      out.watchAdded = { button: txt('[data-action="toggle-watch"]'), count: txt('#watchCount') };

      stage = 'watchlist';
      location.hash = '#/watchlist';
      await waitFor(() => qa('.watch-card').length > 0, 'watchlist card');
      await sleep(400);
      out.watchlist = { cards: qa('.watch-card').length, title: txt('.watch-head h2') };

      stage = 'settings';
      q('#settingsBtn').click();
      await waitFor(() => q('.modal'), 'settings modal');
      out.settings = { riskCards: qa('[data-profile-card]').length, hasKeyInput: Boolean(q('#llmKey')), sections: qa('.setting-section').length };
      q('[data-action="test-llm"]').click();
      await sleep(900);
      out.settingsTest = txt('#testResult');
      q('[data-action="close-modal"]').click();
      await sleep(300);
      out.settingsClosed = !q('.modal');

      stage = 'watch-remove';
      q('[data-action="remove-watch"]').click();
      await sleep(1800);
      out.watchRemoved = { cards: qa('.watch-card').length, count: txt('#watchCount'), empty: Boolean(q('.empty-state')) };

      stage = 'search';
      const searchInput = q('#searchInput');
      searchInput.value = '600519';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor(() => q('.search-hit'), 'search hit');
      out.search = { hits: qa('.search-hit').length, first: txt('.search-hit') };
      q('.search-hit').click();
      await waitFor(() => location.hash === '#/stock/600519' && q('#mainChart'), 'search detail');
      out.searchDetail = { title: txt('.stock-id h2'), candles: Boolean(q('#mainChart')) };
      stage = 'done';
      return out;
    } catch (error) {
      out.ok = false;
      out.stage = stage;
      out.error = String(error && error.message ? error.message : error);
      return out;
    }
  })()`;
  try {
    const result = await mainWindow.webContents.executeJavaScript(script);
    console.log('SELFTEST_RESULT ' + JSON.stringify(result));
  } catch (error) {
    console.log('SELFTEST_ERROR ' + JSON.stringify({ message: String(error && error.message ? error.message : error) }));
  }
  setTimeout(() => app.quit(), 600);
}

function sendMenuCommand(command) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:menu-command', command);
  }
}

function makeMenu() {
  // Windows 使用原生标题栏按钮 + 页面内导航，不需要额外的系统菜单栏。
  if (IS_WIN) {
    Menu.setApplicationMenu(null);
    return;
  }
  const template = [
    {
      label: '智选 Alpha',
      submenu: [
        { role: 'about', label: '关于智选 Alpha' },
        { type: 'separator' },
        { label: '设置与模型…', accelerator: 'CmdOrCtrl+,', click: () => sendMenuCommand('open-settings') },
        { type: 'separator' },
        { role: 'services', label: '服务' },
        { type: 'separator' },
        { role: 'hide', label: '隐藏智选 Alpha' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '显示全部' },
        { type: 'separator' },
        { role: 'quit', label: '退出智选 Alpha' }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      ]
    },
    {
      label: '导航',
      submenu: [
        { label: '搜索代码 / 名称', accelerator: 'CmdOrCtrl+K', click: () => sendMenuCommand('focus-search') },
        { label: '刷新当前页面', accelerator: 'CmdOrCtrl+R', click: () => sendMenuCommand('refresh') },
        { type: 'separator' },
        { label: '市场概览', accelerator: 'CmdOrCtrl+3', click: () => sendMenuCommand('route:#/dashboard') },
        { label: 'AI 选股', accelerator: 'CmdOrCtrl+1', click: () => sendMenuCommand('route:#/screener') },
        { label: '分屏工作台', accelerator: 'CmdOrCtrl+6', click: () => sendMenuCommand('route:#/workspace') },
        { label: '我的自选', accelerator: 'CmdOrCtrl+2', click: () => sendMenuCommand('route:#/watchlist') },
        { label: '策略中心 · 共振合成', accelerator: 'CmdOrCtrl+4', click: () => sendMenuCommand('route:#/strategies/resonance') },
        { label: '策略中心 · 信号跟踪', accelerator: 'CmdOrCtrl+5', click: () => sendMenuCommand('route:#/strategies/tracker') }
      ]
    },
    {
      label: '显示',
      submenu: [
        { role: 'forceReload', label: '强制重新加载窗口', accelerator: 'CmdOrCtrl+Shift+R' },
        ...(isDev ? [{ role: 'toggleDevTools', label: '开发者工具', accelerator: 'Alt+Command+I' }] : []),
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '进入/退出全屏' }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { type: 'separator' },
        { role: 'front', label: '前置全部窗口' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  ipcMain.handle('app:bootstrap', async () => {
    const settings = store.getSettings();
    return {
      version: app.getVersion(),
      platform: process.platform,
      history: historyService ? historyService.status() : null,
      settings: {
        riskProfile: settings.riskProfile,
        autoRefresh: settings.autoRefresh,
        llm: {
          baseUrl: settings.llm.baseUrl,
          model: settings.llm.model,
          hasKey: Boolean(settings.llm.apiKey),
          keyMask: settings.llm.apiKey ? settings.llm.apiKey.slice(0, 4) + '••••' + settings.llm.apiKey.slice(-4) : ''
        }
      },
      watchlist: store.getWatchlist(),
      watchlistMeta: buildWatchlistBundle(null),
      profiles: engine.PROFILES,
      status: marketStatus()
    };
  });

  ipcMain.handle('market:overview', async (_event, options = {}) => composeOverview(Boolean(options.force)));

  ipcMain.handle('market:stocks', async (_event, options = {}) => composeStocks(Boolean(options.force)));

  ipcMain.handle('history:status', async () => historyService.status());

  ipcMain.handle('history:sync', async () => {
    if (historyService.syncing) return { started: false, status: historyService.status() };
    historyService.sync().catch((error) => {
      console.error('History sync failed:', error.message);
    });
    return { started: true, status: historyService.status() };
  });

  ipcMain.handle('strategy:technical', async () => {
    const res = await technicalStrategy.latest(20);
    try { signalTracker.recordSnapshot('technical', res); } catch {}
    return res;
  });

  ipcMain.handle('strategy:technical-backtest', async (_event, options = {}) => technicalStrategy.backtest(options));

  ipcMain.handle('strategy:ml', async (_event, options = {}) => {
    const res = await mlStrategy.latest(20, options || {});
    try { signalTracker.recordSnapshot('ml', res); } catch {}
    return res;
  });

  ipcMain.handle('strategy:ml-backtest', async (_event, options = {}) => mlStrategy.backtest(options));

  ipcMain.handle('strategy:nlp', async () => {
    const res = await nlpStrategy.latest({ universeSize: 120, limit: 20 });
    try { if (res.picks && res.picks.length) signalTracker.recordSnapshot('nlp', res); } catch {}
    return res;
  });

  ipcMain.handle('strategy:resonance', async (_event, options = {}) => {
    const res = await resonanceStrategy.latest(options || {});
    try { signalTracker.recordSnapshot('resonance', res); } catch {}
    return res;
  });

  ipcMain.handle('strategy:tracker', async (_event, options = {}) => signalTracker.evaluate(options || {}));

  ipcMain.handle('strategy:tracker-capture', async () => signalTracker.captureAll({
    technical: technicalStrategy,
    ml: mlStrategy,
    nlp: nlpStrategy,
    resonance: resonanceStrategy
  }));

  ipcMain.handle('strategy:nlp-scan', async () => {
    if (newsService.scanning) return { started: false };
    nlpStrategy.scan({ universeSize: 120, force: false }).catch((error) => {
      console.error('NLP scan failed:', error.message);
    });
    return { started: true };
  });

  ipcMain.handle('strategy:nlp-llm', async () => {
    const latest = await nlpStrategy.latest({ universeSize: 120, limit: 10 });
    if (!latest.picks.length) throw new Error('请先扫描舆情');
    const facts = latest.picks.map((item) => ({
      code: item.code,
      name: item.name,
      ruleSentiment: item.sentiment,
      evidence: item.evidence.slice(0, 3).map((e) => ({ date: e.date, source: e.source, title: e.title }))
    }));
    const result = await chatCompletion([
      {
        role: 'system',
        content: '你是严谨的 A 股舆情研究员。根据给定的公告/资讯证据，评估个股未来 1-4 周的舆情影响。只输出 JSON 数组，不要 Markdown，不要解释。每项格式：{"code":"600000","sentiment":-100到100,"materiality":0到100,"tags":["事件标签"],"summary":"不超过60字","risk":"主要风险，不超过40字"}。事实必须来自给定证据；证据不足时 sentiment 接近 0。'
      },
      { role: 'user', content: '请评估以下股票：\n' + JSON.stringify(facts, null, 2) }
    ], { temperature: 0.2, maxTokens: 1800 });
    const content = result.content || '';
    const start = content.indexOf('[');
    const end = content.lastIndexOf(']');
    if (start < 0 || end <= start) throw new Error('大模型没有返回 JSON 数组');
    let parsed;
    try { parsed = JSON.parse(content.slice(start, end + 1)); } catch { throw new Error('大模型返回的 JSON 无法解析'); }
    if (!Array.isArray(parsed)) throw new Error('大模型返回格式不正确');
    const byCode = new Map(latest.picks.map((item) => [item.code, item]));
    const items = [];
    for (const row of parsed) {
      const base = byCode.get(String(row.code || ''));
      if (!base) continue;
      items.push({
        ...base,
        sentiment: Number.isFinite(Number(row.sentiment)) ? Number(row.sentiment) : base.sentiment,
        materiality: Number.isFinite(Number(row.materiality)) ? Number(row.materiality) : base.materiality,
        llmTags: Array.isArray(row.tags) ? row.tags.slice(0, 4) : [],
        llmSummary: String(row.summary || ''),
        llmRisk: String(row.risk || ''),
        llm: true
      });
    }
    return { items, model: result.model, generatedAt: Date.now() };
  });

  ipcMain.handle('stock:detail', async (_event, payload = {}) => getDetail(payload.code, Boolean(payload.force)));

  ipcMain.handle('stock:fetch-news', async (_event, payload = {}) => {
    const code = String(payload.code || '').trim();
    const name = String(payload.name || '').trim();
    if (!/^\d{6}$/.test(code)) throw new Error('股票代码无效');
    await newsService.getStock(code, name || code, { force: true });
    const stock = (state.scored && state.scored.scored && state.scored.scored.find((s) => s.code === code)) || { code, name: name || code };
    const nlpItem = nlpStrategy.analyzeOne(stock);
    return nlpItem ? { cached: true, ...nlpItem } : { cached: true, sentiment: 0, evidence: [], categories: [], tags: [], riskFlag: false, vetoReasons: [], articleCount: 0, reason: '近期无明确公告/资讯' };
  });

  ipcMain.handle('stock:search', async (_event, payload = {}) => market.search(payload.q, payload.limit || 8));

  ipcMain.handle('watchlist:set', async (_event, codes = []) => {
    const clean = store.setWatchlist(codes);
    if (state.overview) state.overview = null;
    const byCode = state.scored && state.scored.scored ? new Map(state.scored.scored.map((s) => [s.code, s])) : null;
    return { watchlist: clean, watchlistMeta: buildWatchlistBundle(byCode) };
  });

  ipcMain.handle('watchlist:meta', async () => {
    const byCode = state.scored && state.scored.scored ? new Map(state.scored.scored.map((s) => [s.code, s])) : null;
    return buildWatchlistBundle(byCode);
  });

  ipcMain.handle('watchlist:group-create', async (_event, payload = {}) => {
    const res = store.createWatchGroup(payload.name);
    if (state.overview) state.overview = null;
    const byCode = state.scored && state.scored.scored ? new Map(state.scored.scored.map((s) => [s.code, s])) : null;
    return { groupId: res.groupId, watchlist: res.flat, watchlistMeta: buildWatchlistBundle(byCode) };
  });

  ipcMain.handle('watchlist:group-rename', async (_event, payload = {}) => {
    const res = store.renameWatchGroup(payload.id, payload.name);
    if (state.overview) state.overview = null;
    const byCode = state.scored && state.scored.scored ? new Map(state.scored.scored.map((s) => [s.code, s])) : null;
    return { watchlist: res.flat, watchlistMeta: buildWatchlistBundle(byCode) };
  });

  ipcMain.handle('watchlist:group-delete', async (_event, payload = {}) => {
    const res = store.deleteWatchGroup(payload.id);
    if (state.overview) state.overview = null;
    const byCode = state.scored && state.scored.scored ? new Map(state.scored.scored.map((s) => [s.code, s])) : null;
    return { watchlist: res.flat, watchlistMeta: buildWatchlistBundle(byCode) };
  });

  ipcMain.handle('watchlist:set-stock-groups', async (_event, payload = {}) => {
    const res = store.setStockGroups(payload.code, payload.groupIds || []);
    if (state.overview) state.overview = null;
    const byCode = state.scored && state.scored.scored ? new Map(state.scored.scored.map((s) => [s.code, s])) : null;
    return { watchlist: res.flat, watchlistMeta: buildWatchlistBundle(byCode) };
  });

  ipcMain.handle('watchlist:save-note', async (_event, payload = {}) => {
    const res = store.saveStockNote(payload.code, payload);
    if (state.overview) state.overview = null;
    const byCode = state.scored && state.scored.scored ? new Map(state.scored.scored.map((s) => [s.code, s])) : null;
    return { watchlist: res.flat, watchlistMeta: buildWatchlistBundle(byCode) };
  });

  ipcMain.handle('settings:save', async (_event, patch = {}) => {
    const current = store.getSettings();
    const next = { ...patch };
    if (next.llm) {
      const llm = { ...next.llm };
      delete llm.hasKey;
      delete llm.keyMask;
      if (llm.apiKey != null && !String(llm.apiKey).trim()) delete llm.apiKey;
      if (llm.baseUrl != null && !String(llm.baseUrl).trim()) delete llm.baseUrl;
      if (llm.model != null && !String(llm.model).trim()) delete llm.model;
      if (llm.clearKey) {
        llm.apiKey = '';
        delete llm.clearKey;
      }
      next.llm = llm;
    }
    store.saveSettings(next);
    const saved = store.getSettings();
    state.overview = null;
    state.scored = null;
    return {
      settings: {
        riskProfile: saved.riskProfile,
        autoRefresh: saved.autoRefresh,
        llm: {
          baseUrl: saved.llm.baseUrl,
          model: saved.llm.model,
          hasKey: Boolean(saved.llm.apiKey),
          keyMask: saved.llm.apiKey ? saved.llm.apiKey.slice(0, 4) + '••••' + saved.llm.apiKey.slice(-4) : ''
        }
      }
    };
  });

  ipcMain.handle('settings:test-llm', async (_event, payload = {}) => {
    const saved = store.getSettings();
    const llm = {
      ...saved.llm,
      baseUrl: payload.baseUrl || saved.llm.baseUrl,
      model: payload.model || saved.llm.model,
      apiKey: payload.apiKey || saved.llm.apiKey
    };
    if (!llm.apiKey) throw new Error('请先填写 API Key');
    const result = await chatCompletion(
      [
        { role: 'system', content: '你是连通性测试助手。' },
        { role: 'user', content: '只回复两个字：正常' }
      ],
      { maxTokens: 20, temperature: 0 },
      llm
    );
    return { ok: true, content: result.content, model: result.model };
  });

  ipcMain.handle('stock:deep', async (_event, payload = {}) => {
    const detail = await getDetail(payload.code, false);
    const result = await chatCompletion(buildDeepPrompt(detail));
    return {
      content: result.content,
      model: result.model,
      usage: result.usage,
      generatedAt: Date.now()
    };
  });

  ipcMain.handle('app:reveal-data', async () => {
    shell.openPath(app.getPath('userData'));
    return true;
  });
}

function forwardProgress() {
  market = new MarketService(store, {
    onProgress: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('scan:progress', payload);
      }
    }
  });
  historyService = new HistoryService(store, market, {
    onProgress: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('history:progress', payload);
      }
    }
  });
  technicalStrategy = new TechnicalStrategy(historyService);
  mlStrategy = new MlStrategy(historyService, technicalStrategy);
  newsService = new NewsService(store, {
    onProgress: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('nlp:progress', payload);
      }
    }
  });
  nlpStrategy = new NlpStrategy(market, newsService);
  resonanceStrategy = new ResonanceStrategy(technicalStrategy, mlStrategy, nlpStrategy);
  signalTracker = new SignalTracker(store, historyService, market);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark';
    if (IS_MAC) {
      app.setAboutPanelOptions({
        applicationName: '智选 Alpha',
        applicationVersion: app.getVersion(),
        copyright: '仅供量化研究与学习，不构成投资建议'
      });
      if (isDev && app.dock) {
        const dockIcon = path.join(__dirname, '..', 'assets', 'AppIcon-1024.png');
        if (fs.existsSync(dockIcon)) app.dock.setIcon(dockIcon);
      }
    }
    store = new JsonStore(app.getPath('userData'));
    forwardProgress();
    makeMenu();
    registerIpc();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' || SCREENSHOT) app.quit();
  });
}

process.on('unhandledRejection', (error) => {
  console.error('Unhandled rejection:', error);
});
