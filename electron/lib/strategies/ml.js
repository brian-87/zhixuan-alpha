'use strict';

const fs = require('fs');
const path = require('path');
const { rawAt } = require('./technical');
const { mlFeatureVector } = require('./ml-features');

const MODEL_PATH = path.join(__dirname, '..', '..', 'models', 'ml-v4-ind.json');
const DEFAULT_MAX_PER_INDUSTRY = 3;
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

/**
 * Zero-look-ahead market regime exposure scaler using only benchmark closes <= signalIdx.
 */
function computeRegimeExposure(benchmark, signalIdx) {
  if (!benchmark || !Array.isArray(benchmark.closes) || signalIdx < 60 || signalIdx >= benchmark.closes.length) {
    return { exposure: 1, key: 'normal', label: '正常满仓', ma20Diff: 0, ma60Diff: 0, vol20: 0, dd60: 0 };
  }
  const closes = benchmark.closes;
  const close = closes[signalIdx];
  let sum20 = 0;
  for (let i = signalIdx - 19; i <= signalIdx; i += 1) sum20 += closes[i];
  const ma20 = sum20 / 20;

  let sum60 = 0;
  let peak60 = 0;
  for (let i = signalIdx - 59; i <= signalIdx; i += 1) {
    sum60 += closes[i];
    if (closes[i] > peak60) peak60 = closes[i];
  }
  const ma60 = sum60 / 60;
  const dd60 = peak60 > 0 ? close / peak60 - 1 : 0;

  const rets = [];
  for (let i = signalIdx - 19; i <= signalIdx; i += 1) {
    if (closes[i - 1] > 0) rets.push(closes[i] / closes[i - 1] - 1);
  }
  const meanRet = rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
  const varRet = rets.length > 1
    ? rets.reduce((sum, r) => sum + (r - meanRet) ** 2, 0) / (rets.length - 1)
    : 0;
  const vol20 = Math.sqrt(varRet) * Math.sqrt(252);

  const ma20Diff = ma20 > 0 ? ((close / ma20) - 1) * 100 : 0;
  const ma60Diff = ma60 > 0 ? ((close / ma60) - 1) * 100 : 0;

  let exposure = 1.0;
  let key = 'normal';
  let label = '趋势良好 · 正常仓位';
  if (close < ma20 && close < ma60) {
    if (vol20 >= 0.32 || dd60 <= -0.12) {
      exposure = 0.25;
      key = 'defensive_high_vol';
      label = '弱势高波 · 深度防守';
    } else {
      exposure = 0.35;
      key = 'defensive';
      label = '均线压制 · 防守降仓';
    }
  } else if (close < ma20 || close < ma60 || vol20 >= 0.28) {
    exposure = 0.65;
    key = 'neutral';
    label = '震荡分化 · 中性控仓';
  }

  return {
    exposure,
    key,
    label,
    ma20Diff: Number(ma20Diff.toFixed(2)),
    ma60Diff: Number(ma60Diff.toFixed(2)),
    vol20: Number((vol20 * 100).toFixed(1)),
    dd60: Number((dd60 * 100).toFixed(2))
  };
}

function selectWithIndustryCap(sortedItems, limit, maxPerIndustry, industryGetter) {
  if (!maxPerIndustry || maxPerIndustry <= 0) {
    const selected = sortedItems.slice(0, limit);
    return { selected, droppedByCap: 0 };
  }
  const counts = new Map();
  const selected = [];
  let droppedByCap = 0;
  for (const item of sortedItems) {
    const ind = industryGetter(item) || '其他';
    const current = counts.get(ind) || 0;
    if (current >= maxPerIndustry) {
      droppedByCap += 1;
      continue;
    }
    counts.set(ind, current + 1);
    selected.push(item);
    if (selected.length >= limit) break;
  }
  return { selected, droppedByCap };
}

function summarizeIndustries(items, industryGetter) {
  const counts = new Map();
  for (const item of items) {
    const ind = industryGetter(item) || '其他';
    counts.set(ind, (counts.get(ind) || 0) + 1);
  }
  const list = [...counts.entries()]
    .map(([industry, count]) => ({ industry, count }))
    .sort((a, b) => b.count - a.count);
  const maxCount = list.length ? list[0].count : 0;
  const maxShare = items.length ? Number(((maxCount / items.length) * 100).toFixed(1)) : 0;
  return { list: list.slice(0, 6), unique: list.length, maxCount, maxShare };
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

  async latest(limit = 20, options = {}) {
    const model = this.getModel();
    const maxPerIndustry = options.maxPerIndustry === undefined
      ? DEFAULT_MAX_PER_INDUSTRY
      : clamp(Number(options.maxPerIndustry) || 0, 0, 20);
    const { prepared, benchmark, benchmarkRaw } = await this.technical.loaded();
    const asOf = benchmarkRaw && benchmarkRaw.bars.length
      ? benchmarkRaw.bars[benchmarkRaw.bars.length - 1][0]
      : (this.history.meta && this.history.meta.asOf);
    const asOfIndex = benchmark ? benchmark.dateMap.get(asOf) : null;
    const regime = computeRegimeExposure(benchmark, asOfIndex != null ? asOfIndex : (benchmark ? benchmark.closes.length - 1 : -1));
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
    const allSorted = candidates.map((c, idx) => {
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
    }).sort((a, b) => b.prediction - a.prediction);

    const { selected, droppedByCap } = selectWithIndustryCap(allSorted, limit, maxPerIndustry, (item) => item.industry);
    const picks = selected.map((item, index) => ({ ...item, rank: index + 1 }));
    const industrySummary = summarizeIndustries(picks, (item) => item.industry);

    return {
      asOf,
      universe: prepared.length,
      candidateCount: allSorted.length,
      picks,
      riskControl: {
        maxPerIndustry,
        droppedByCap,
        industrySummary,
        regime
      },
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

  _runBacktestPass(prepared, benchmark, model, params) {
    const { rebalanceDays, topN, cost, minAmount, maxPerIndustry, regimeScale } = params;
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
    let exposureSum = 0;
    let turnoverSum = 0;
    let maxIndustrySharePeak = 0;
    let prevWeights = new Map();
    const periodReturns = [];
    const benchReturns = [];

    for (let signalIdx = start; signalIdx + rebalanceDays + 1 < dates.length; signalIdx += rebalanceDays) {
      const signalDate = dates[signalIdx];
      const entryIdx = signalIdx + 1;
      const exitIdx = signalIdx + rebalanceDays + 1;
      const entryDate = dates[entryIdx];
      const exitDate = dates[exitIdx];
      const regime = regimeScale
        ? computeRegimeExposure(benchmark, signalIdx)
        : { exposure: 1, key: 'normal', label: '无择时满仓' };

      const candidates = [];
      for (const p of prepared) {
        const idx = findBarIndex(p.dates, signalDate);
        if (idx < 70) continue;
        const raw = rawAt(p, idx, benchmark);
        if (!raw || raw.limitUp || raw.amount < minAmount || raw.close < 2) continue;
        candidates.push({ p, i: idx, raw, prediction: predict(model, raw) });
      }
      const sorted = candidates.sort((a, b) => b.prediction - a.prediction);
      const { selected: ranked } = selectWithIndustryCap(sorted, topN, maxPerIndustry, (c) => c.p.meta.industry);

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
        fills.push({
          code: p.meta.code,
          industry: p.meta.industry || '其他',
          ret: exitOpen / entryOpen - 1
        });
      }

      const activeExposure = fills.length ? regime.exposure : 0;
      const currWeights = new Map();
      if (fills.length && activeExposure > 0) {
        const w = activeExposure / fills.length;
        for (const item of fills) currWeights.set(item.code, w);
        const indSummary = summarizeIndustries(fills, (item) => item.industry);
        if (indSummary.maxShare > maxIndustrySharePeak) maxIndustrySharePeak = indSummary.maxShare;
      }

      const allCodes = new Set([...prevWeights.keys(), ...currWeights.keys()]);
      let absDiff = 0;
      for (const code of allCodes) {
        absDiff += Math.abs((currWeights.get(code) || 0) - (prevWeights.get(code) || 0));
      }
      const oneWayTurnover = periods === 0 ? activeExposure : absDiff / 2;
      prevWeights = currWeights;

      const grossStock = fills.length ? fills.reduce((sum, item) => sum + item.ret, 0) / fills.length : 0;
      const gross = activeExposure * grossStock;
      // 沿用双边成本口径：按当期有效仓位扣除双边成本，保守反映交易摩擦。
      const periodCost = activeExposure * cost;
      const net = fills.length ? gross - periodCost : 0;
      const benchRet = benchmark.opens[entryIdx] && benchmark.opens[exitIdx]
        ? benchmark.opens[exitIdx] / benchmark.opens[entryIdx] - 1
        : 0;

      value *= 1 + net;
      benchmarkValue *= 1 + benchRet;
      periods += 1;
      fillsTotal += fills.length;
      exposureSum += activeExposure;
      turnoverSum += oneWayTurnover;
      if (net > 0) wins += 1;
      periodReturns.push(net);
      benchReturns.push(benchRet);
      equity.push({
        date: exitDate,
        value: Number(value.toFixed(4)),
        benchmark: Number(benchmarkValue.toFixed(4)),
        periodReturn: Number((net * 100).toFixed(2)),
        benchReturn: Number((benchRet * 100).toFixed(2)),
        holdings: fills.length,
        exposure: Number((activeExposure * 100).toFixed(0))
      });
      trades.push({
        signalDate,
        entryDate,
        exitDate,
        selected: ranked.length,
        filled: fills.length,
        exposure: Number((activeExposure * 100).toFixed(0)),
        regime: regime.key,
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
    const annualized = (Math.pow(value, 1 / years) - 1) * 100;
    const maxDrawdownPct = maxDrawdown * 100;
    const calmar = maxDrawdownPct < -0.01 ? annualized / Math.abs(maxDrawdownPct) : 0;

    return {
      startDate: equity[0] && equity[0].date,
      endDate: equity[equity.length - 1] && equity[equity.length - 1].date,
      metrics: {
        periods,
        totalReturn: Number(((value - 1) * 100).toFixed(2)),
        annualized: Number(annualized.toFixed(2)),
        benchmarkReturn: Number(((benchmarkValue - 1) * 100).toFixed(2)),
        excessReturn: Number(((value - benchmarkValue) * 100).toFixed(2)),
        sharpe: Number((std > 0 ? (mean / std) * Math.sqrt(252 / rebalanceDays) : 0).toFixed(2)),
        calmar: Number(calmar.toFixed(2)),
        maxDrawdown: Number(maxDrawdownPct.toFixed(2)),
        winRate: Number(((wins / periods) * 100).toFixed(1)),
        avgExposure: Number(((exposureSum / periods) * 100).toFixed(1)),
        avgTurnover: Number(((turnoverSum / periods) * 100).toFixed(1)),
        maxIndustryShare: Number(maxIndustrySharePeak.toFixed(1)),
        totalFills: fillsTotal
      },
      equity,
      trades: trades.slice(-30)
    };
  }

  async backtest(options = {}) {
    const model = this.getModel();
    const rebalanceDays = clamp(Number(options.rebalanceDays) || 10, 5, 20);
    const topN = clamp(Number(options.topN) || 20, 5, 50);
    const cost = Number.isFinite(Number(options.costPct)) ? Number(options.costPct) / 100 : 0.0015;
    const minAmount = Number(options.minAmount) || 5e7;
    const riskControl = options.riskControl !== false;
    const maxPerIndustry = options.maxPerIndustry !== undefined
      ? clamp(Number(options.maxPerIndustry) || 0, 0, 20)
      : (riskControl ? DEFAULT_MAX_PER_INDUSTRY : 0);
    const regimeScale = options.regimeScale !== undefined
      ? Boolean(options.regimeScale)
      : riskControl;
    const compareBaseline = options.compareBaseline !== false;

    const { prepared, benchmark } = await this.technical.loaded();
    if (!benchmark || benchmark.bars.length < 160) throw new Error('基准指数历史不足');

    const mainPass = this._runBacktestPass(prepared, benchmark, model, {
      rebalanceDays,
      topN,
      cost,
      minAmount,
      maxPerIndustry,
      regimeScale
    });

    let baseline = null;
    if (compareBaseline && (maxPerIndustry > 0 || regimeScale)) {
      const basePass = this._runBacktestPass(prepared, benchmark, model, {
        rebalanceDays,
        topN,
        cost,
        minAmount,
        maxPerIndustry: 0,
        regimeScale: false
      });
      baseline = {
        metrics: basePass.metrics,
        config: { maxPerIndustry: 0, regimeScale: false }
      };
    }

    const dates = benchmark.dates;
    return {
      config: {
        rebalanceDays,
        topN,
        costPct: cost * 100,
        minAmount,
        riskControl: maxPerIndustry > 0 || regimeScale,
        maxPerIndustry,
        regimeScale
      },
      asOf: dates[dates.length - 1],
      startDate: mainPass.startDate,
      endDate: mainPass.endDate,
      universe: prepared.length,
      metrics: mainPass.metrics,
      baseline,
      equity: mainPass.equity,
      trades: mainPass.trades,
      model: model.metrics,
      warnings: [
        '当前模型：' + (model.metrics.algorithm === 'lightgbm' ? 'LightGBM 树模型' : 'Ridge 线性基线') +
          (model.metrics.label === 'industry_neutral' ? '，训练目标为行业中性超额' : '') + '。',
        (maxPerIndustry > 0 || regimeScale)
          ? '风控约束：' + (maxPerIndustry > 0 ? '单行业上限 ' + maxPerIndustry + ' 只' : '无行业上限') +
            ' + ' + (regimeScale ? '中证 500 趋势/波动率动态控仓（仅用信号日及之前数据）' : '固定满仓') + '。'
          : '当前为无风控约束基线（满仓且不限单行业数量）。',
        '训练/测试按时间切分，测试期从 ' + model.metrics.testStart + ' 开始；模型没有见过该区间数据。',
        '股票池为当前成交额前 ' + prepared.length + ' 只，存在幸存者偏差；开盘成交、双边 ' + (cost * 100).toFixed(2) + '% 成本。'
      ]
    };
  }
}

module.exports = {
  MlStrategy,
  loadModel,
  predict,
  computeRegimeExposure,
  selectWithIndustryCap,
  summarizeIndustries
};
