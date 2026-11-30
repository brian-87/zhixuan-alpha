'use strict';

const fs = require('fs');
const path = require('path');
const { SOURCE_WEIGHT } = require('../news');

const POSITIVE = [
  ['预增', 4], ['扭亏', 4], ['回购', 3], ['增持', 3], ['中标', 3], ['分红', 2.5],
  ['高送转', 3], ['涨价', 2.5], ['订单', 2.5], ['合作', 1.5], ['突破', 1.5],
  ['获批', 3], ['超预期', 3.5], ['上调', 2.5], ['净利润增长', 3], ['创历史新高', 2.5],
  ['满产', 2], ['签订', 2], ['战略合作', 2], ['增资', 1.5], ['量产', 2], ['国产替代', 2],
  ['中标金额', 3], ['业绩增长', 2.5], ['毛利率提升', 2]
];
const NEGATIVE = [
  ['预亏', -4], ['亏损', -2.5], ['减持', -3], ['问询', -2], ['立案', -4],
  ['处罚', -3], ['诉讼', -2.5], ['质押', -1.5], ['商誉减值', -4], ['退市', -5],
  ['ST', -3], ['下调', -2.5], ['低于预期', -3.5], ['终止', -2.5], ['解禁', -2],
  ['违约', -3.5], ['冻结', -2.5], ['监管', -1.5], ['风险提示', -1.5], ['业绩下滑', -3],
  ['暴跌', -2], ['产能过剩', -2], ['降价', -2], ['裁员', -2], ['延期', -1.5]
];

function daysBetween(date, now) {
  if (!date) return 30;
  const parsed = new Date(date + 'T00:00:00+08:00').getTime();
  if (!Number.isFinite(parsed)) return 30;
  return Math.max(0, (now - parsed) / 86400000);
}

function analyze(stock, articles, now = Date.now()) {
  const evidence = [];
  let score = 0;
  let materiality = 0;
  let relevant = 0;
  const tags = new Set();
  for (const article of articles || []) {
    const age = daysBetween(article.date, now);
    if (age > 30) continue;
    const title = String(article.title || '');
    const text = title + ' ' + String(article.summary || '');
    // 只保留“以该股票为主角”的标题；市场综述里顺带提到不算个股利好。
    const primary = title.includes(stock.name) || title.includes(stock.code) || article.source === '公告';
    if (!primary) continue;
    relevant += 1;
    const sourceWeight = SOURCE_WEIGHT[article.source] || 0.8;
    const recency = Math.exp(-age / 10);
    let articleScore = 0;
    for (const [term, weight] of POSITIVE) {
      if (text.includes(term)) { articleScore += weight; tags.add(term); materiality = Math.max(materiality, Math.abs(weight)); }
    }
    for (const [term, weight] of NEGATIVE) {
      if (text.includes(term)) { articleScore += weight; tags.add(term); materiality = Math.max(materiality, Math.abs(weight)); }
    }
    const weighted = articleScore * sourceWeight * recency;
    score += weighted;
    if (articleScore !== 0) {
      evidence.push({
        date: article.date,
        title: article.title,
        source: article.source,
        url: article.url,
        contribution: Number(weighted.toFixed(2))
      });
    }
  }
  evidence.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  const sentiment = Math.round(100 * Math.tanh(score / 12) * 10) / 10;
  const confidence = Math.min(100, Math.round((relevant / 6) * 100));
  return {
    code: stock.code,
    name: stock.name,
    board: stock.board,
    industry: stock.industry,
    price: stock.price,
    pct: stock.pct,
    amount: stock.amount,
    sentiment,
    materiality: Math.min(100, Math.round(materiality * 20)),
    confidence,
    tags: [...tags].slice(0, 4),
    evidence: evidence.slice(0, 4),
    articleCount: relevant,
    reason: evidence.length
      ? evidence[0].title.slice(0, 48)
      : '近期无明确事件'
  };
}

class NlpStrategy {
  constructor(market, news) {
    this.market = market;
    this.news = news;
    this.lastScanAt = null;
    this.historyDir = path.join(news.store.dir, 'nlp-history');
    fs.mkdirSync(this.historyDir, { recursive: true });
  }

  saveSnapshot(result) {
    try {
      const date = new Date().toISOString().slice(0, 10);
      const payload = {
        date,
        savedAt: Date.now(),
        picks: result.picks.slice(0, 50).map((item) => ({
          code: item.code,
          name: item.name,
          sentiment: item.sentiment,
          materiality: item.materiality,
          tags: item.tags,
          evidence: item.evidence ? item.evidence.slice(0, 2) : []
        }))
      };
      const file = path.join(this.historyDir, date + '.json');
      fs.writeFileSync(file, JSON.stringify(payload), 'utf8');
    } catch {
      // Snapshot failure must not break the scan.
    }
  }

  historyDays() {
    try {
      return fs.readdirSync(this.historyDir).filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)).length;
    } catch {
      return 0;
    }
  }

  selectStocks(snapshot, size = 120) {
    return snapshot.stocks
      .filter((s) => s.price > 2 && !s.isST && s.board !== '北交所' && s.amount > 5e7)
      .sort((a, b) => (b.amount || 0) - (a.amount || 0))
      .slice(0, size)
      .map((s) => ({ code: s.code, name: s.name, board: s.board, industry: s.industry, price: s.price, pct: s.pct, amount: s.amount }));
  }

  cached(stocks) {
    const now = Date.now();
    return stocks.map((stock) => {
      const cache = this.news.readCache(stock.code);
      if (!cache || !Array.isArray(cache.items)) return null;
      return analyze(stock, cache.items, now);
    }).filter(Boolean).sort((a, b) => b.sentiment - a.sentiment);
  }

  async latest(options = {}) {
    const size = Number(options.universeSize) || 120;
    const snapshot = await this.market.getSnapshot();
    const stocks = this.selectStocks(snapshot, size);
    const picks = this.cached(stocks);
    return {
      asOf: snapshot.ts ? new Date(snapshot.ts).toISOString().slice(0, 10) : null,
      universe: stocks.length,
      cached: picks.length,
      historyDays: this.historyDays(),
      picks: picks.slice(0, Number(options.limit) || 20),
      updatedAt: Date.now(),
      method: '公告 + 资讯 · 规则情感/事件评分 · 本地运行'
    };
  }

  async scan(options = {}) {
    const size = Number(options.universeSize) || 120;
    const snapshot = await this.market.getSnapshot();
    const stocks = this.selectStocks(snapshot, size);
    await this.news.scan(stocks, { force: Boolean(options.force) });
    this.lastScanAt = Date.now();
    const result = await this.latest({ universeSize: size, limit: options.limit || 20 });
    this.saveSnapshot(result);
    result.historyDays = this.historyDays();
    return result;
  }
}

module.exports = { NlpStrategy, analyze };
