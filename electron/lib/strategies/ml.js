'use strict';

const fs = require('fs');
const path = require('path');
const { rawAt } = require('./technical');
const { mlFeatureVector } = require('./ml-features');

const MODEL_PATH = path.join(__dirname, '..', '..', 'models', 'ml-v4-ind.json');
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

function loadModel() {
  let raw;
  try {
    raw = fs.readFileSync(MODEL_PATH, 'utf8');
  } catch {
    raw = fs.readFileSync(path.join(__dirname, '..', '..', 'models', 'ml-v1.json'), 'utf8');
  }
  const model = JSON.parse(raw);
  if (!Array.isArray(model.features) || (!Array.isArray(model.coef) && !Array.isArray(model.trees))) {
    throw new Error('模型文件无效');
  }
  return model;
}

function treeValue(nodes, vector) {
  let index = 0;
  while (nodes[index] && nodes[index].v === undefined) {
    const node = nodes[index];
    const value = vector[node.f];
    if (!Number.isFinite(value)) index = node.m ? node.l : node.r;
    else index = value <= node.t ? node.l : node.r;
  }
  return nodes[index] ? nodes[index].v : 0;
}

function predict(model, raw) {
  const vector = mlFeatureVector(raw);
  if (model.modelType === 'tree' && Array.isArray(model.trees)) {
    let value = model.baseline || 0;
    for (const tree of model.trees) value += treeValue(tree, vector);
    return value;
  }
  let value = model.intercept;
  for (let i = 0; i < model.features.length; i += 1) {
    const x = clamp((vector[i] - model.mean[i]) / (model.std[i] || 1), -8, 8);
    value += x * model.coef[i];
  }
  return value;
}

function percentile(values) {
  const pairs = values.map((value, index) => [value, index]).sort((a, b) => a[0] - b[0]);
  const out = new Array(values.length).fill(50);
  const n = pairs.length;
  for (let i = 0; i < n; i += 1) {
    out[pairs[i][1]] = n === 1 ? 50 : (i / (n - 1)) * 100;
  }
  return out;
}

function findBarIndex(dates, target) {
  let lo = 0;
  let hi = dates.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] === target) return mid;
    if (dates[mid] < target) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

class MlStrategy {
  constructor(history, technical) {
    this.history = history;
    this.technical = technical;
    this.model = null;
  }

  getModel() {
    if (!this.model) this.model = loadModel();
    return this.model;
  }

  async latest(limit = 20) {
    const model = this.getModel();
    const { prepared, benchmark, benchmarkRaw } = await this.technical.loaded();
    const asOf = benchmarkRaw && benchmarkRaw.bars.length
      ? benchmarkRaw.bars[benchmarkRaw.bars.length - 1][0]
      : (this.history.meta && this.history.meta.asOf);
    const asOfIndex = benchmark ? benchmark.dateMap.get(asOf) : null;
    const candidates = [];
    for (const p of prepared) {
      const i = p.n - 1;
      if (i < 70) continue;
      const benchIdx = benchmark ? benchmark.dateMap.get(p.dates[i]) : null;
      if (asOfIndex != null && benchIdx != null && asOfIndex - benchIdx > 7) continue;
      const raw = rawAt(p, i, benchmark);
      if (!raw) continue;
      if (raw.limitUp || raw.amount < 5e7 || raw.close < 2) continue;
      const prediction = predict(model, raw);
      candidates.push({ p, i, raw, prediction });
    }
    const ranks = percentile(candidates.map((c) => c.prediction));
    const picks = candidates.map((c, idx) => {
      const raw = c.raw;
      const tags = [];
      if (raw.breakout20 > 0) tags.push('20日突破');
      if (raw.volRatio >= 1.5) tags.push('放量');
      if (raw.ma5 > raw.ma20 && raw.ma20 > raw.ma60) tags.push('均线多头');
      if (raw.rel20 > 3) tags.push('相对强势');
      if (ranks[idx] >= 80) tags.push('ML高分');
      const reasons = [];
      if (raw.breakout20 > 0) reasons.push('突破20日高点');
      if (raw.volRatio >= 1.5) reasons.push('量比 ' + raw.volRatio.toFixed(1) + 'x');
      if (raw.rel20 > 0) reasons.push('跑赢指数 ' + raw.rel20.toFixed(1) + '%');
      return {
        code: c.p.meta.code,
        name: c.p.meta.name,
        board: c.p.meta.board,
        industry: c.p.meta.industry,
        date: raw.date,
        price: raw.close,
        pct: raw.pct,
        amount: raw.amount,
        turnover: raw.turnover,
        score: Math.round(ranks[idx] * 10) / 10,
        prediction: Number(c.prediction.toFixed(5)),
        factors: {
          model: Math.round(ranks[idx]),
          momentum: Math.round(clamp(raw.ret20 * 5 + 50, 0, 100)),
          trend: Math.round(clamp(raw.maTrend * 500 + 50, 0, 100)),
          volume: Math.round(clamp(raw.volRatio * 25, 0, 100)),
          risk: Math.round(clamp(100 - raw.vol20 * 900, 0, 100))
        },
        metrics: {
          ret5: Number(raw.ret5.toFixed(2)),
          ret20: Number(raw.ret20.toFixed(2)),
          ret60: Number(raw.ret60.toFixed(2)),
          rel20: Number(raw.rel20.toFixed(2)),
          ma20: Number(raw.ma20.toFixed(2)),
          volRatio: Number(raw.volRatio.toFixed(2)),
          rsi: Number(raw.rsi.toFixed(1)),
          vol20: Number((raw.vol20 * 100).toFixed(2))
        },
        tags: tags.slice(0, 4),
        reason: reasons.slice(0, 3).join(' · ') || '模型综合排序靠前'
      };
    }).sort((a, b) => b.prediction - a.prediction).map((item, index) => ({ ...item, rank: index + 1 }));

    return {
      asOf,
      universe: prepared.length,
      candidateCount: picks.length,
      picks: picks.slice(0, limit),
      model: {
        version: model.version,
        algorithm: model.metrics.algorithm,
        trainedAt: model.trainedAt,
        trainStart: model.metrics.trainStart,
        trainEnd: model.metrics.trainEnd,
        testStart: model.metrics.testStart,
        testEnd: model.metrics.testEnd,
        rankIC: model.metrics.rankIC,
        icir: model.metrics.icir,
        top20MeanExcess: model.metrics.top20MeanExcess,
        top20WinRate: model.metrics.top20WinRate,
        dateCount: model.metrics.dateCount,
        label: model.metrics.label || 'raw',
        trees: model.metrics.trees || 0,
        maxLeafNodes: model.metrics.maxLeafNodes || 0
      },
      updatedAt: Date.now()
    };
  }

  async backtest(options = {}) {
    const model = this.getModel();
    const rebalanceDays = clamp(Number(options.rebalanceDays) || 10, 5, 20);
    const topN = clamp(Number(options.topN) || 20, 5, 50);
    const cost = Number.isFinite(Number(options.costPct)) ? Number(options.costPct) / 100 : 0.0015;
    const minAmount = Number(options.minAmount) || 5e7;
    const { prepared, benchmark } = await this.technical.loaded();
    if (!benchmark || benchmark.bars.length < 160) throw new Error('基准指数历史不足');
    const dates = benchmark.dates;
    const testStartIndex = dates.findIndex((date) => date >= model.metrics.testStart);
    if (testStartIndex < 0) throw new Error('模型测试区间不在历史库内');
    const start = Math.max(120, testStartIndex);
    const equity = [];
    const trades = [];
    let value = 1;
    let benchmarkValue = 1;
    let wins = 0;
    let periods = 0;
    let fillsTotal = 0;
    const periodReturns = [];
    const benchReturns = [];

    for (let signalIdx = start; signalIdx + rebalanceDays + 1 < dates.length; signalIdx += rebalanceDays) {
      const signalDate = dates[signalIdx];
      const entryIdx = signalIdx + 1;
      const exitIdx = signalIdx + rebalanceDays + 1;
      const entryDate = dates[entryIdx];
      const exitDate = dates[exitIdx];
      const candidates = [];
      for (const p of prepared) {
        const idx = findBarIndex(p.dates, signalDate);
        if (idx < 70) continue;
        const raw = rawAt(p, idx, benchmark);
        if (!raw || raw.limitUp || raw.amount < minAmount || raw.close < 2) continue;
        candidates.push({ p, i: idx, raw, prediction: predict(model, raw) });
      }
      const ranked = candidates.sort((a, b) => b.prediction - a.prediction).slice(0, topN);
      const fills = [];
      for (const candidate of ranked) {
        const p = candidate.p;
        const entryBarIdx = findBarIndex(p.dates, entryDate);
        const exitBarIdx = findBarIndex(p.dates, exitDate);
        if (entryBarIdx < 1 || exitBarIdx < 1) continue;
        const entryOpen = p.opens[entryBarIdx];
        const exitOpen = p.opens[exitBarIdx];
        if (!Number.isFinite(entryOpen) || !Number.isFinite(exitOpen) || entryOpen <= 0 || exitOpen <= 0) continue;
        if (p.volumes[entryBarIdx] <= 0) continue;
        const prevClose = p.closes[entryBarIdx - 1];
        const limit = p.meta.limitPct || 10;
        if (prevClose && entryOpen >= prevClose * (1 + limit / 100 - 0.003)) continue;
        fills.push({ code: candidate.p.meta.code, ret: exitOpen / entryOpen - 1 });
      }
      const gross = fills.length ? fills.reduce((sum, item) => sum + item.ret, 0) / fills.length : 0;
      const net = fills.length ? gross - cost : 0;
      const benchRet = benchmark.opens[entryIdx] && benchmark.opens[exitIdx]
        ? benchmark.opens[exitIdx] / benchmark.opens[entryIdx] - 1
        : 0;
      value *= 1 + net;
      benchmarkValue *= 1 + benchRet;
      periods += 1;
      fillsTotal += fills.length;
      if (net > 0) wins += 1;
      periodReturns.push(net);
      benchReturns.push(benchRet);
      equity.push({
        date: exitDate,
        value: Number(value.toFixed(4)),
        benchmark: Number(benchmarkValue.toFixed(4)),
        periodReturn: Number((net * 100).toFixed(2)),
        benchReturn: Number((benchRet * 100).toFixed(2)),
        holdings: fills.length
      });
      trades.push({
        signalDate,
        entryDate,
        exitDate,
        selected: ranked.length,
        filled: fills.length,
        netReturn: Number((net * 100).toFixed(2)),
        benchReturn: Number((benchRet * 100).toFixed(2))
      });
    }

    if (!periods) throw new Error('样本外回测区间不足');
    const years = (periods * rebalanceDays) / 252;
    const mean = periodReturns.reduce((a, b) => a + b, 0) / periods;
    const variance = periodReturns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / Math.max(1, periods - 1);
    const std = Math.sqrt(variance);
    let peak = 1;
    let maxDrawdown = 0;
    for (const point of equity) {
      peak = Math.max(peak, point.value);
      maxDrawdown = Math.min(maxDrawdown, point.value / peak - 1);
    }
    return {
      config: { rebalanceDays, topN, costPct: cost * 100, minAmount },
      asOf: dates[dates.length - 1],
      startDate: equity[0] && equity[0].date,
      endDate: equity[equity.length - 1] && equity[equity.length - 1].date,
      universe: prepared.length,
      metrics: {
        periods,
        totalReturn: Number(((value - 1) * 100).toFixed(2)),
        annualized: Number(((Math.pow(value, 1 / years) - 1) * 100).toFixed(2)),
        benchmarkReturn: Number(((benchmarkValue - 1) * 100).toFixed(2)),
        excessReturn: Number(((value - benchmarkValue) * 100).toFixed(2)),
        sharpe: Number((std > 0 ? (mean / std) * Math.sqrt(252 / rebalanceDays) : 0).toFixed(2)),
        maxDrawdown: Number((maxDrawdown * 100).toFixed(2)),
        winRate: Number(((wins / periods) * 100).toFixed(1)),
        totalFills: fillsTotal
      },
      equity,
      trades: trades.slice(-30),
      model: model.metrics,
      warnings: [
        '当前模型：' + (model.metrics.algorithm === 'lightgbm' ? 'LightGBM 树模型' : 'Ridge 线性基线') +
          (model.metrics.label === 'industry_neutral' ? '，训练目标为行业中性超额' : '') + '。',
        '训练/测试按时间切分，测试期从 ' + model.metrics.testStart + ' 开始；模型没有见过该区间数据。',
        '股票池为当前成交额前 ' + prepared.length + ' 只，存在幸存者偏差。',
        '开盘成交、双边 0.15% 成本、涨跌停近似处理，未模拟滑点冲击。'
      ]
    };
  }
}

module.exports = { MlStrategy, loadModel, predict };
