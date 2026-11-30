'use strict';

const fs = require('fs');
const path = require('path');
const { SOURCE_WEIGHT } = require('../news');

function shanghaiDate(input = Date.now()) {
  const date = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return map.year + '-' + map.month + '-' + map.day;
}

// 优先匹配的复合/反转短语：先覆盖子串，避免“终止减持”“增长不及预期”“不存在亏损”被正向/负向反算。
const COMPOUND_RULES = [
  // 正向或风险解除类复合短语
  ['提前终止减持', 2.8, '减持解禁', '终止减持', false],
  ['终止减持', 2.5, '减持解禁', '终止减持', false],
  ['取消减持', 2.5, '减持解禁', '取消减持', false],
  ['放弃减持', 2.2, '减持解禁', '放弃减持', false],
  ['承诺不减持', 2.5, '减持解禁', '不减持承诺', false],
  ['不减持', 2.0, '减持解禁', '不减持', false],
  ['撤销退市风险警示', 3.5, '监管风险', '撤销风险警示', false],
  ['消除退市风险', 3.0, '监管风险', '消除退市风险', false],
  ['摘帽', 2.8, '监管风险', '摘帽', false],
  ['扭亏为盈', 4.0, '业绩', '扭亏为盈', false],
  ['不存在亏损', 0.5, '业绩', null, false],
  ['未发生亏损', 0.5, '业绩', null, false],
  ['无立案调查', 0, '监管风险', null, false],
  ['不存在立案', 0, '监管风险', null, false],
  ['未受到处罚', 0, '监管风险', null, false],
  ['免于处罚', 0.5, '监管风险', null, false],
  ['未发现违规', 0, '监管风险', null, false],
  ['不存在违约', 0, '监管风险', null, false],
  ['未发生违约', 0, '监管风险', null, false],
  ['不构成重大不利影响', 0, '监管风险', null, false],
  ['解除质押', 1.2, '资本运作', '解除质押', false],
  ['解除冻结', 1.2, '监管风险', '解除冻结', false],

  // 负向反转类复合短语
  ['业绩增长不及预期', -3.5, '业绩', '不及预期', true],
  ['增长不及预期', -3.5, '业绩', '不及预期', true],
  ['业绩不及预期', -3.5, '业绩', '不及预期', true],
  ['不及预期', -3.0, '业绩', '不及预期', true],
  ['增长低于预期', -3.5, '业绩', '低于预期', true],
  ['低于预期', -3.5, '业绩', '低于预期', true],
  ['业绩预减', -3.2, '业绩', '业绩预减', true],
  ['业绩变脸', -3.8, '业绩', '业绩变脸', true],
  ['净利润下滑', -3.2, '业绩', '业绩下滑', true],
  ['净利润下降', -3.0, '业绩', '业绩下滑', true],
  ['业绩下滑', -3.2, '业绩', '业绩下滑', true],
  ['毛利率下滑', -2.2, '业绩', '毛利率下滑', false],
  ['增速放缓', -2.0, '业绩', '增速放缓', false],
  ['终止回购', -2.5, '回购增持', '终止回购', false],
  ['取消回购', -2.5, '回购增持', '取消回购', false],
  ['终止增持', -2.5, '回购增持', '终止增持', false],
  ['取消增持', -2.5, '回购增持', '取消增持', false],
  ['取消分红', -2.2, '业绩', '取消分红', false],
  ['不派发现金分红', -2.0, '业绩', '不分红', false],
  ['不进行利润分配', -2.0, '业绩', '不分红', false],
  ['不分红', -2.0, '业绩', '不分红', false],
  ['终止合作', -2.5, '订单合作', '终止合作', false],
  ['终止收购', -2.5, '资本运作', '终止收购', false],
  ['终止重组', -2.8, '资本运作', '终止重组', false],
  ['未能中标', -2.2, '订单合作', '未能中标', false],
  ['订单取消', -2.8, '订单合作', '订单取消', false],
  ['订单减少', -2.2, '订单合作', '订单减少', false],
  ['立案调查', -4.5, '监管风险', '立案调查', true],
  ['涉嫌违规', -4.0, '监管风险', '涉嫌违规', true],
  ['行政处罚', -3.8, '监管风险', '行政处罚', true],
  ['监管警示', -2.5, '监管风险', '监管警示', true],
  ['警示函', -2.5, '监管风险', '警示函', true],
  ['责令改正', -2.8, '监管风险', '责令改正', true],
  ['商誉减值', -4.0, '业绩', '商誉减值', true],
  ['资产减值', -3.0, '业绩', '资产减值', true],
  ['退市风险', -5.0, '监管风险', '退市风险', true]
].sort((a, b) => b[0].length - a[0].length);

const BASE_RULES = [
  // [term, weight, category, isVeto]
  ['净利润增长', 3.0, '业绩', false],
  ['业绩增长', 2.5, '业绩', false],
  ['毛利率提升', 2.0, '业绩', false],
  ['创历史新高', 2.5, '市场表现', false],
  ['中标金额', 3.0, '订单合作', false],
  ['战略合作', 2.0, '订单合作', false],
  ['国产替代', 2.0, '订单合作', false],
  ['超预期', 3.5, '业绩', false],
  ['高送转', 2.5, '资本运作', false],
  ['预增', 4.0, '业绩', false],
  ['扭亏', 4.0, '业绩', false],
  ['回购', 3.0, '回购增持', false],
  ['增持', 3.0, '回购增持', false],
  ['中标', 3.0, '订单合作', false],
  ['分红', 2.2, '业绩', false],
  ['涨价', 2.5, '业绩', false],
  ['订单', 2.2, '订单合作', false],
  ['获批', 3.0, '资本运作', false],
  ['上调', 2.2, '业绩', false],
  ['满产', 2.0, '订单合作', false],
  ['量产', 2.0, '订单合作', false],
  ['签订', 1.8, '订单合作', false],
  ['合作', 1.5, '订单合作', false],
  ['突破', 1.5, '订单合作', false],
  ['增资', 1.5, '资本运作', false],

  ['产能过剩', -2.0, '业绩', false],
  ['风险提示', -1.8, '监管风险', false],
  ['退市', -5.0, '监管风险', true],
  ['立案', -4.2, '监管风险', true],
  ['预亏', -4.0, '业绩', true],
  ['违约', -3.8, '监管风险', true],
  ['处罚', -3.2, '监管风险', true],
  ['减持', -3.0, '减持解禁', true],
  ['ST', -3.0, '监管风险', true],
  ['亏损', -2.6, '业绩', true],
  ['下调', -2.5, '业绩', false],
  ['终止', -2.2, '资本运作', false],
  ['诉讼', -2.5, '监管风险', false],
  ['冻结', -2.5, '监管风险', true],
  ['问询', -2.2, '监管风险', true],
  ['解禁', -2.0, '减持解禁', false],
  ['暴跌', -2.0, '市场表现', false],
  ['降价', -2.0, '业绩', false],
  ['裁员', -2.0, '监管风险', false],
  ['质押', -1.5, '资本运作', false],
  ['监管', -1.5, '监管风险', false],
  ['延期', -1.5, '资本运作', false]
].sort((a, b) => b[0].length - a[0].length);

const NEGATION_RE = /(?:不存在|未发生|未发现|不涉及|并未|不再|没有|免于|取消|终止|撤销|消除|未能|难以|尚无|暂无|不|未|无|非)[\u4e00-\u9fa5a-zA-Z0-9]{0,4}$/;

function daysBetween(date, now) {
  if (!date) return 30;
  const parsed = new Date(date + 'T00:00:00+08:00').getTime();
  if (!Number.isFinite(parsed)) return 30;
  return Math.max(0, (now - parsed) / 86400000);
}

function isRangeUsed(used, start, end) {
  for (let i = start; i < end; i += 1) {
    if (used[i]) return true;
  }
  return false;
}

function markRangeUsed(used, start, end) {
  for (let i = start; i < end; i += 1) used[i] = true;
}

function scoreClause(clause) {
  const used = new Array(clause.length).fill(false);
  let clauseScore = 0;
  let maxMateriality = 0;
  const tags = [];
  const categories = [];
  const vetoTags = [];

  for (const [term, weight, category, tag, isVeto] of COMPOUND_RULES) {
    let pos = clause.indexOf(term);
    while (pos >= 0) {
      const end = pos + term.length;
      if (!isRangeUsed(used, pos, end)) {
        markRangeUsed(used, pos, end);
        clauseScore += weight;
        maxMateriality = Math.max(maxMateriality, Math.abs(weight));
        if (category) categories.push(category);
        if (tag) tags.push(tag);
        if (isVeto && weight < 0) vetoTags.push(tag || term);
      }
      pos = clause.indexOf(term, end);
    }
  }

  for (const [term, weight, category, isVeto] of BASE_RULES) {
    let pos = clause.indexOf(term);
    while (pos >= 0) {
      const end = pos + term.length;
      if (!isRangeUsed(used, pos, end)) {
        markRangeUsed(used, pos, end);
        const prefix = clause.slice(Math.max(0, pos - 8), pos);
        const negated = NEGATION_RE.test(prefix);
        if (negated) {
          if (weight > 0) {
            // 否定正向表述（如“未能获批”“无分红”）转为轻度负向
            const flipped = -weight * 0.65;
            clauseScore += flipped;
            maxMateriality = Math.max(maxMateriality, Math.abs(flipped));
            if (category) categories.push(category);
            tags.push('未' + term);
          }
          // 否定负向表述（如“未亏损”“无处罚”）归零，不反向误判也不触发风控否决
        } else {
          clauseScore += weight;
          maxMateriality = Math.max(maxMateriality, Math.abs(weight));
          if (category) categories.push(category);
          tags.push(term);
          if (isVeto && weight < 0) vetoTags.push(term);
        }
      }
      pos = clause.indexOf(term, end);
    }
  }

  return { clauseScore, maxMateriality, tags, categories, vetoTags };
}

function analyze(stock, articles, now = Date.now()) {
  const evidence = [];
  const vetoReasons = [];
  let score = 0;
  let materiality = 0;
  let relevant = 0;
  const tags = new Set();
  const categoryCounts = new Map();

  for (const article of articles || []) {
    const age = daysBetween(article.date, now);
    if (age > 30) continue;
    const title = String(article.title || '');
    const text = title + '。' + String(article.summary || '');
    // 只保留“以该股票为主角”的标题；市场综述里顺带提到不算个股利好。
    const primary = title.includes(stock.name) || title.includes(stock.code) || article.source === '公告';
    if (!primary) continue;
    relevant += 1;
    const sourceWeight = SOURCE_WEIGHT[article.source] || 0.8;
    const recency = Math.exp(-age / 10);

    const clauses = text.split(/[，。！？；,;!?\r\n]+/).filter(Boolean);
    let articleScore = 0;
    const articleVetoTags = new Set();
    const articleTags = new Set();

    for (const clause of clauses) {
      const res = scoreClause(clause);
      articleScore += res.clauseScore;
      materiality = Math.max(materiality, res.maxMateriality);
      for (const t of res.tags) {
        tags.add(t);
        articleTags.add(t);
      }
      for (const cat of res.categories) {
        categoryCounts.set(cat, (categoryCounts.get(cat) || 0) + 1);
      }
      for (const vt of res.vetoTags) articleVetoTags.add(vt);
    }

    const weighted = articleScore * sourceWeight * recency;
    score += weighted;
    if (articleScore !== 0) {
      evidence.push({
        date: article.date,
        title: article.title,
        source: article.source,
        url: article.url,
        contribution: Number(weighted.toFixed(2)),
        tags: [...articleTags].slice(0, 3)
      });
    }
    if (articleVetoTags.size && articleScore < 0 && age <= 21) {
      vetoReasons.push({
        tags: [...articleVetoTags].slice(0, 3),
        date: article.date,
        source: article.source,
        title: article.title,
        contribution: Number(weighted.toFixed(2))
      });
    }
  }

  evidence.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  vetoReasons.sort((a, b) => a.contribution - b.contribution);

  const sentiment = Math.round(100 * Math.tanh(score / 12) * 10) / 10;
  const confidence = Math.min(100, Math.round((relevant / 6) * 100));
  const categories = [...categoryCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([cat]) => cat)
    .slice(0, 3);
  const riskFlag = vetoReasons.length > 0 || sentiment <= -25;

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
    categories,
    riskFlag,
    vetoReasons: vetoReasons.slice(0, 3),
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
      const date = shanghaiDate(Date.now());
      const payload = {
        date,
        savedAt: Date.now(),
        picks: result.picks.slice(0, 50).map((item) => ({
          code: item.code,
          name: item.name,
          industry: item.industry,
          price: item.price,
          sentiment: item.sentiment,
          materiality: item.materiality,
          riskFlag: Boolean(item.riskFlag),
          categories: item.categories || [],
          tags: item.tags,
          evidence: item.evidence ? item.evidence.slice(0, 2) : []
        }))
      };
      const file = path.join(this.historyDir, date + '.json');
      const tmp = file + '.tmp-' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      fs.renameSync(tmp, file);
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

  analyzeOne(stock, now = Date.now()) {
    const cache = this.news.readCache(stock.code);
    if (!cache || !Array.isArray(cache.items)) return null;
    return analyze(stock, cache.items, now);
  }

  cached(stocks) {
    const now = Date.now();
    return stocks.map((stock) => this.analyzeOne(stock, now)).filter(Boolean).sort((a, b) => b.sentiment - a.sentiment);
  }

  async latest(options = {}) {
    const size = Number(options.universeSize) || 120;
    const snapshot = await this.market.getSnapshot();
    const stocks = this.selectStocks(snapshot, size);
    const picks = this.cached(stocks);
    const riskCount = picks.filter((p) => p.riskFlag).length;
    return {
      asOf: snapshot.ts ? shanghaiDate(snapshot.ts) : shanghaiDate(Date.now()),
      universe: stocks.length,
      cached: picks.length,
      riskCount,
      historyDays: this.historyDays(),
      picks: picks.slice(0, Number(options.limit) || 20),
      updatedAt: Date.now(),
      method: '公告 + 资讯 · 否定词与复合事件规则评分（北京时间）'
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

module.exports = { NlpStrategy, analyze, shanghaiDate };
