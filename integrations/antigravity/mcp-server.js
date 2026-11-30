#!/usr/bin/env node
'use strict';

/**
 * Antigravity MCP bridge for 智选 Alpha.
 *
 * Read-only tools expose the local userData (history / signals / watchlist /
 * news cache) to Antigravity. The NLP scan tool is the only mutating tool and
 * is explicitly marked readOnlyHint:false.
 *
 * Protocol: MCP JSON-RPC over stdio. No npm dependencies.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');

const ROOT = path.resolve(__dirname, '..', '..');
const { JsonStore } = require(path.join(ROOT, 'electron/lib/store'));
const { MarketService } = require(path.join(ROOT, 'electron/lib/market'));
const { HistoryService } = require(path.join(ROOT, 'electron/lib/history'));
const { TechnicalStrategy, prepare, rawAt } = require(path.join(ROOT, 'electron/lib/strategies/technical'));
const { MlStrategy } = require(path.join(ROOT, 'electron/lib/strategies/ml'));
const { NewsService } = require(path.join(ROOT, 'electron/lib/news'));
const { NlpStrategy } = require(path.join(ROOT, 'electron/lib/strategies/nlp'));
const { ResonanceStrategy } = require(path.join(ROOT, 'electron/lib/strategies/resonance'));
const { SignalTracker } = require(path.join(ROOT, 'electron/lib/strategies/tracker'));

const SERVER_NAME = 'zhixuan-alpha';
const SERVER_VERSION = '1.0.0';

function userDataDir() {
  if (process.env.ZHI_XUAN_HOME) return process.env.ZHI_XUAN_HOME;
  if (process.platform === 'win32') return path.join(process.env.APPDATA || os.homedir(), 'ZhiXuanAlpha');
  return path.join(os.homedir(), 'Library/Application Support/ZhiXuanAlpha');
}

let services = null;
function getServices() {
  if (services) return services;
  const dir = userDataDir();
  const store = new JsonStore(dir);
  const market = new MarketService(store, {});
  const history = new HistoryService(store, market, {});
  const technical = new TechnicalStrategy(history);
  const ml = new MlStrategy(history, technical);
  const news = new NewsService(store, {});
  const nlp = new NlpStrategy(market, news);
  const resonance = new ResonanceStrategy(technical, ml, nlp);
  const tracker = new SignalTracker(store, history, market);
  services = { dir, store, market, history, technical, ml, news, nlp, resonance, tracker };
  return services;
}

function num(value, fallback, min, max) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function slimQuote(stock) {
  if (!stock) return null;
  return {
    code: stock.code,
    name: stock.name,
    industry: stock.industry,
    board: stock.board,
    price: stock.price,
    pct: stock.pct,
    amount: stock.amount,
    turnover: stock.turnover,
    pe: stock.pe,
    pb: stock.pb,
    roe: stock.roe,
    mcap: stock.mcap
  };
}

function slimPick(item) {
  return {
    rank: item.rank,
    code: item.code,
    name: item.name,
    industry: item.industry,
    board: item.board,
    price: item.price,
    pct: item.pct,
    score: item.score,
    sentiment: item.sentiment,
    materiality: item.materiality,
    prediction: item.prediction,
    tier: item.tier,
    tierLabel: item.tierLabel,
    riskFlag: item.riskFlag,
    categories: item.categories,
    vetoReasons: item.vetoReasons ? item.vetoReasons.slice(0, 2) : undefined,
    sources: item.sources,
    tags: item.tags,
    reason: item.reason,
    evidence: item.evidence ? item.evidence.slice(0, 2) : undefined,
    llmSummary: item.llmSummary,
    llmRisk: item.llmRisk,
    llmTags: item.llmTags
  };
}

async function toolHistoryStatus() {
  const { history } = getServices();
  const status = history.status();
  return {
    ready: status.ready,
    count: status.count,
    expected: status.expected,
    barCount: status.barCount,
    asOf: status.asOf,
    updatedAt: status.updatedAt,
    failed: status.failed,
    syncing: status.syncing,
    dataDir: userDataDir()
  };
}

async function toolSignals(args = {}) {
  const { technical, ml, nlp, resonance } = getServices();
  const strategy = String(args.strategy || 'technical');
  const limit = num(args.limit, 10, 1, 50);
  if (strategy === 'technical') {
    const result = await technical.latest(limit);
    return {
      strategy,
      asOf: result.asOf,
      universe: result.universe,
      candidateCount: result.candidateCount,
      picks: result.picks.slice(0, limit).map(slimPick)
    };
  }
  if (strategy === 'ml') {
    const maxPerIndustry = args.maxPerIndustry === undefined ? 3 : num(args.maxPerIndustry, 3, 0, 20);
    const result = await ml.latest(limit, { maxPerIndustry });
    return {
      strategy,
      asOf: result.asOf,
      universe: result.universe,
      candidateCount: result.candidateCount,
      riskControl: result.riskControl,
      model: result.model,
      picks: result.picks.slice(0, limit).map(slimPick)
    };
  }
  if (strategy === 'nlp') {
    const result = await nlp.latest({ limit, universeSize: num(args.universeSize, 120, 20, 200) });
    return {
      strategy,
      asOf: result.asOf,
      universe: result.universe,
      cached: result.cached,
      riskCount: result.riskCount,
      historyDays: result.historyDays,
      picks: result.picks.slice(0, limit).map(slimPick)
    };
  }
  if (strategy === 'resonance') {
    const maxPerIndustry = args.maxPerIndustry === undefined ? 3 : num(args.maxPerIndustry, 3, 0, 20);
    const result = await resonance.latest({ limit, maxPerIndustry });
    return {
      strategy,
      asOf: result.asOf,
      universe: result.universe,
      candidateCount: result.candidateCount,
      summary: result.summary,
      picks: result.picks.slice(0, limit).map(slimPick),
      vetoed: (result.vetoed || []).slice(0, 10).map(slimPick)
    };
  }
  throw new Error('strategy must be technical, ml, nlp or resonance');
}

async function toolMarketOverview() {
  const { market } = getServices();
  const snapshot = await market.getSnapshot();
  const stocks = snapshot.stocks || [];
  let up = 0;
  let down = 0;
  let flat = 0;
  let limitUp = 0;
  let limitDown = 0;
  let amount = 0;
  for (const stock of stocks) {
    const pct = Number(stock.pct) || 0;
    if (pct > 0.01) up += 1;
    else if (pct < -0.01) down += 1;
    else flat += 1;
    if (pct >= 9.7) limitUp += 1;
    if (pct <= -9.7) limitDown += 1;
    amount += Number(stock.amount) || 0;
  }
  let indices = [];
  try {
    const result = await market.getIndices();
    indices = (result.indices || result || []).slice(0, 8);
  } catch {
    // Snapshot is still useful without indices.
  }
  return {
    asOf: snapshot.ts ? new Date(snapshot.ts).toISOString() : null,
    stale: Boolean(snapshot.stale),
    total: snapshot.total || stocks.length,
    up, down, flat, limitUp, limitDown,
    amount,
    indices
  };
}

async function toolStock(args = {}) {
  const code = String(args.code || '').trim();
  if (!/^[0-9]{6}$/.test(code)) throw new Error('code must be a 6-digit A-share code');
  const { market, technical } = getServices();
  const snapshot = await market.getSnapshot();
  const stock = (snapshot.stocks || []).find((item) => item.code === code) || null;
  if (!stock) throw new Error('stock not found in current snapshot: ' + code);
  let technicalRaw = null;
  try {
    const { prepared, benchmark } = await technical.loaded();
    const p = prepared.find((item) => item.meta.code === code);
    if (p) {
      const raw = rawAt(p, p.n - 1, benchmark);
      if (raw) {
        technicalRaw = {
          asOf: p.dates[p.n - 1],
          ret5: raw.ret5,
          ret20: raw.ret20,
          ret60: raw.ret60,
          rel20: raw.rel20,
          maTrend: raw.maTrend,
          ma20Slope: raw.ma20Slope,
          breakout20: raw.breakout20,
          breakout60: raw.breakout60,
          volRatio: raw.volRatio,
          rsi: raw.rsi,
          atrPct: raw.atrPct,
          vol20: raw.vol20,
          turnover: raw.turnover,
          amount: raw.amount,
          limitUp: raw.limitUp
        };
      }
    }
  } catch (error) {
    technicalRaw = { error: error.message };
  }
  return { quote: slimQuote(stock), technical: technicalRaw };
}

async function toolWatchlist() {
  const { store, market } = getServices();
  const codes = store.getWatchlist();
  const snapshot = await market.getSnapshot();
  const byCode = new Map((snapshot.stocks || []).map((stock) => [stock.code, stock]));
  return {
    count: codes.length,
    stocks: codes.map((code) => slimQuote(byCode.get(code)) || { code, missing: true })
  };
}

async function toolBacktest(args = {}) {
  const { technical, ml } = getServices();
  const strategy = String(args.strategy || 'ml');
  const rebalanceDays = num(args.rebalanceDays, 10, 5, 20);
  const topN = num(args.topN, 20, 10, 50);
  const options = { rebalanceDays, topN, costPct: 0.15 };
  if (strategy === 'ml') {
    if (args.maxPerIndustry !== undefined) options.maxPerIndustry = num(args.maxPerIndustry, 3, 0, 20);
    if (args.regimeScale !== undefined) options.regimeScale = Boolean(args.regimeScale);
    if (args.riskControl !== undefined) options.riskControl = Boolean(args.riskControl);
  }
  const result = strategy === 'technical'
    ? await technical.backtest(options)
    : strategy === 'ml'
      ? await ml.backtest(options)
      : null;
  if (!result) throw new Error('strategy must be technical or ml');
  return {
    strategy,
    config: result.config,
    startDate: result.startDate,
    endDate: result.endDate,
    metrics: result.metrics,
    baseline: result.baseline || null,
    warnings: result.warnings
  };
}

async function toolSignalTracker(args = {}) {
  const { tracker } = getServices();
  const strategy = String(args.strategy || 'all');
  const limit = num(args.limit, 15, 1, 60);
  const result = await tracker.evaluate({ strategy, limit });
  return {
    asOf: result.asOf,
    latestHistoryDate: result.latestHistoryDate,
    liveDate: result.liveDate,
    totalSnapshots: result.totalSnapshots,
    totalDates: result.totalDates,
    summaryByStrategy: result.summaryByStrategy,
    snapshots: result.snapshots.map((snap) => ({
      date: snap.date,
      entryDate: snap.entryDate,
      strategy: snap.strategy,
      strategyLabel: snap.strategyLabel,
      pickCount: snap.pickCount,
      status: snap.status,
      holdingDays: snap.holdingDays,
      t5: snap.t5,
      t10: snap.t10,
      t20: snap.t20,
      latest: snap.latest,
      topPicks: snap.picks.slice(0, 5).map((p) => ({
        code: p.code,
        name: p.name,
        rank: p.rank,
        latest: p.latest,
        t5: p.t5,
        t10: p.t10
      }))
    }))
  };
}

async function toolNews(args = {}) {
  const { news } = getServices();
  const code = String(args.code || '').trim();
  if (!/^[0-9]{6}$/.test(code)) throw new Error('code must be a 6-digit A-share code');
  const cache = news.readCache(code);
  if (!cache) return { code, cached: false, items: [] };
  return {
    code,
    cached: true,
    updatedAt: cache.updatedAt || null,
    items: (cache.items || []).slice(0, num(args.limit, 10, 1, 30)).map((item) => ({
      title: item.title,
      date: item.date,
      source: item.source,
      summary: item.summary
    }))
  };
}

async function toolNlpScan(args = {}) {
  const { nlp } = getServices();
  const universeSize = num(args.universeSize, 60, 20, 120);
  const limit = num(args.limit, 20, 1, 50);
  const result = await nlp.scan({ universeSize, limit });
  return {
    asOf: result.asOf,
    universe: result.universe,
    cached: result.cached,
    historyDays: result.historyDays,
    picks: result.picks.slice(0, limit).map(slimPick)
  };
}

const TOOLS = [
  {
    name: 'zx_history_status',
    description: 'Check whether the local 800-stock / 3-year history database is ready, and its latest date.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'zx_signals',
    description: 'Get current 智选 Alpha stock picks for one strategy: resonance (三策共振+负面过滤), technical (量价技术), ml (LightGBM 含行业分散风控) or nlp (公告/资讯舆情). Read-only; does not trigger a network scan.',
    inputSchema: {
      type: 'object',
      properties: {
        strategy: { type: 'string', enum: ['resonance', 'technical', 'ml', 'nlp'], default: 'technical' },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
        maxPerIndustry: { type: 'integer', minimum: 0, maximum: 20, default: 3, description: 'ML/resonance only: max picks per industry (0 disables cap).' },
        universeSize: { type: 'integer', minimum: 20, maximum: 200, default: 120, description: 'NLP only: number of stocks to read from cache.' }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'zx_market_overview',
    description: 'Get A-share breadth (up/down/limit counts), total turnover and major index quotes from the current snapshot.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'zx_stock',
    description: 'Get a single stock quote plus its latest technical metrics (momentum, RSI, volatility, breakout, turnover).',
    inputSchema: {
      type: 'object',
      properties: { code: { type: 'string', pattern: '^[0-9]{6}$' } },
      required: ['code'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'zx_watchlist',
    description: 'Read the local watchlist and current quotes for each code.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'zx_backtest',
    description: 'Run a strategy backtest with the same T+1 / cost / limit-up assumptions as the app. ML includes industry-cap & regime exposure risk controls with baseline comparison.',
    inputSchema: {
      type: 'object',
      properties: {
        strategy: { type: 'string', enum: ['technical', 'ml'], default: 'ml' },
        rebalanceDays: { type: 'integer', minimum: 5, maximum: 20, default: 10 },
        topN: { type: 'integer', minimum: 10, maximum: 50, default: 20 },
        riskControl: { type: 'boolean', default: true, description: 'ML only: enable industry cap & regime exposure control.' },
        maxPerIndustry: { type: 'integer', minimum: 0, maximum: 20, description: 'ML only: max stocks per industry (default 3).' },
        regimeScale: { type: 'boolean', description: 'ML only: scale exposure by CSI 500 trend/volatility.' }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'zx_signal_tracker',
    description: 'Read archived real historical strategy signal snapshots and evaluate T+5 / T+10 / T+20 and latest forward performance vs CSI 500.',
    inputSchema: {
      type: 'object',
      properties: {
        strategy: { type: 'string', enum: ['all', 'resonance', 'technical', 'ml', 'nlp'], default: 'all' },
        limit: { type: 'integer', minimum: 1, maximum: 60, default: 15 }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'zx_news',
    description: 'Read cached announcements/news for one stock. Does not fetch the network.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', pattern: '^[0-9]{6}$' },
        limit: { type: 'integer', minimum: 1, maximum: 30, default: 10 }
      },
      required: ['code'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'zx_nlp_scan',
    description: 'Scan announcements/news for the top 20-120 stocks by turnover, update the local NLP cache, and return picks. This is the only mutating tool.',
    inputSchema: {
      type: 'object',
      properties: {
        universeSize: { type: 'integer', minimum: 20, maximum: 120, default: 60 },
        limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 }
      },
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false }
  }
];

const HANDLERS = {
  zx_history_status: toolHistoryStatus,
  zx_signals: toolSignals,
  zx_market_overview: toolMarketOverview,
  zx_stock: toolStock,
  zx_watchlist: toolWatchlist,
  zx_backtest: toolBacktest,
  zx_signal_tracker: toolSignalTracker,
  zx_news: toolNews,
  zx_nlp_scan: toolNlpScan
};

function write(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

function result(id, value) {
  write({ jsonrpc: '2.0', id, result: value });
}

function error(id, code, message) {
  write({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handle(message) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    result(id, {
      protocolVersion: (params && params.protocolVersion) || '2025-06-18',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
      instructions: '智选 Alpha MCP tools are read-only except zx_nlp_scan. Use zx_signals for current strategy picks and zx_backtest for validation.'
    });
    return;
  }
  if (method === 'notifications/initialized') return;
  if (method === 'ping') { result(id, {}); return; }
  if (method === 'tools/list') { result(id, { tools: TOOLS }); return; }
  if (method === 'tools/call') {
    const name = params && params.name;
    const handler = HANDLERS[name];
    if (!handler) {
      result(id, { content: [{ type: 'text', text: 'Unknown tool: ' + name }], isError: true });
      return;
    }
    try {
      const data = await handler(params.arguments || {});
      result(id, {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        structuredContent: data
      });
    } catch (err) {
      result(id, {
        content: [{ type: 'text', text: 'Tool failed: ' + (err && err.message ? err.message : String(err)) }],
        isError: true
      });
    }
    return;
  }
  error(id, -32601, 'Method not found: ' + method);
}

const pending = new Set();
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const text = line.trim();
  if (!text) return;
  let message;
  try { message = JSON.parse(text); } catch {
    error(null, -32700, 'Parse error');
    return;
  }
  if (!message || message.jsonrpc !== '2.0') {
    error(message && message.id, -32600, 'Invalid Request');
    return;
  }
  const task = handle(message).catch((err) => error(message.id, -32603, err.message));
  pending.add(task);
  task.finally(() => pending.delete(task));
});
rl.on('close', async () => {
  await Promise.allSettled([...pending]);
  process.exit(0);
});
