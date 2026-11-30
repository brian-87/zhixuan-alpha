'use strict';

/**
 * Volume-price / technical strategy.
 *
 * Transparent, rule-based feature set with cross-sectional percentile ranking.
 * It is intentionally explainable: every pick carries the raw metrics and the
 * reasons that produced the score.
 */

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const last = (arr) => arr[arr.length - 1];

function smaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function emaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  const k = 2 / (period + 1);
  let prev = null;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i];
    if (!Number.isFinite(value)) { out[i] = prev; continue; }
    prev = prev == null ? value : value * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function rsiSeries(values, period = 14) {
  const out = new Array(values.length).fill(null);
  if (values.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff; else loss -= diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < values.length; i += 1) {
    const diff = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function macdSeries(values) {
  const ema12 = emaSeries(values, 12);
  const ema26 = emaSeries(values, 26);
  const dif = values.map((_, i) => (ema12[i] != null && ema26[i] != null ? ema12[i] - ema26[i] : null));
  const dea = emaSeries(dif.map((v) => (v == null ? 0 : v)), 9);
  const hist = dif.map((v, i) => (v != null && dea[i] != null ? (v - dea[i]) * 2 : null));
  return { dif, dea, hist };
}

function atrSeries(highs, lows, closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  const trs = [];
  for (let i = 1; i < closes.length; i += 1) {
    trs.push(Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1])));
  }
  let value = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  out[period] = value;
  for (let i = period; i < trs.length; i += 1) {
    value = (value * (period - 1) + trs[i]) / period;
    out[i + 1] = value;
  }
  return out;
}

function rollingMaxPrev(values, period) {
  const out = new Array(values.length).fill(null);
  for (let i = period; i < values.length; i += 1) {
    let max = -Infinity;
    for (let j = i - period; j < i; j += 1) max = Math.max(max, values[j]);
    out[i] = max;
  }
  return out;
}

function avgPrev(values, period) {
  const out = new Array(values.length).fill(null);
  for (let i = period; i < values.length; i += 1) {
    let sum = 0;
    for (let j = i - period; j < i; j += 1) sum += values[j];
    out[i] = sum / period;
  }
  return out;
}

function rollingMinPrev(values, period) {
  const out = new Array(values.length).fill(null);
  for (let i = period; i < values.length; i += 1) {
    let min = Infinity;
    for (let j = i - period; j < i; j += 1) min = Math.min(min, values[j]);
    out[i] = min;
  }
  return out;
}

function downsideSeries(values, period) {
  const out = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i += 1) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      const value = Math.min(0, values[j]);
      sum += value * value;
    }
    out[i] = Math.sqrt(sum / period);
  }
  return out;
}

function skewSeries(values, period) {
  const out = new Array(values.length).fill(null);
  for (let i = period - 1; i < values.length; i += 1) {
    let mean = 0;
    for (let j = i - period + 1; j <= i; j += 1) mean += values[j];
    mean /= period;
    let m2 = 0;
    let m3 = 0;
    for (let j = i - period + 1; j <= i; j += 1) {
      const d = values[j] - mean;
      m2 += d * d;
      m3 += d * d * d;
    }
    m2 /= period;
    m3 /= period;
    out[i] = m2 > 1e-9 ? m3 / Math.pow(m2, 1.5) : 0;
  }
  return out;
}

function rollingStd(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    sumSq += values[i] * values[i];
    if (i >= period) {
      sum -= values[i - period];
      sumSq -= values[i - period] * values[i - period];
    }
    if (i >= period - 1) {
      const mean = sum / period;
      out[i] = Math.sqrt(Math.max(0, sumSq / period - mean * mean));
    }
  }
  return out;
}

function prepare(item) {
  const bars = item.bars;
  const n = bars.length;
  const dates = new Array(n);
  const opens = new Array(n);
  const closes = new Array(n);
  const highs = new Array(n);
  const lows = new Array(n);
  const volumes = new Array(n);
  const amounts = new Array(n);
  const pcts = new Array(n);
  const turnovers = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const b = bars[i];
    dates[i] = b[0];
    opens[i] = b[1];
    closes[i] = b[2];
    highs[i] = b[3];
    lows[i] = b[4];
    volumes[i] = b[5];
    amounts[i] = b[6];
    pcts[i] = b[8];
    turnovers[i] = b[10];
  }
  const ma5 = smaSeries(closes, 5);
  const ma10 = smaSeries(closes, 10);
  const ma20 = smaSeries(closes, 20);
  const ma60 = smaSeries(closes, 60);
  const rsi6 = rsiSeries(closes, 6);
  const rsi14 = rsiSeries(closes, 14);
  const macd = macdSeries(closes);
  const atr14 = atrSeries(highs, lows, closes, 14);
  const avgVol5 = avgPrev(volumes, 5);
  const avgVol20 = avgPrev(volumes, 20);
  const avgTurnover5 = avgPrev(turnovers, 5);
  const avgTurnover20 = avgPrev(turnovers, 20);
  const high20 = rollingMaxPrev(highs, 20);
  const high60 = rollingMaxPrev(highs, 60);
  const high120 = rollingMaxPrev(highs, 120);
  const low120 = rollingMinPrev(lows, 120);
  const vol20 = rollingStd(pcts, 20);
  const downside20 = downsideSeries(pcts, 20);
  const skew20 = skewSeries(pcts, 20);
  return {
    meta: item,
    bars, n, dates, opens, closes, highs, lows, volumes, amounts, pcts, turnovers,
    ma5, ma10, ma20, ma60, rsi6, rsi14, macd, atr14, avgVol5, avgVol20,
    avgTurnover5, avgTurnover20, high20, high60, high120, low120, vol20, downside20, skew20
  };
}

function prepareBenchmark(benchmark) {
  if (!benchmark || !Array.isArray(benchmark.bars)) return null;
  const bars = benchmark.bars;
  const dates = bars.map((b) => b[0]);
  const closes = bars.map((b) => b[2]);
  const opens = bars.map((b) => b[1]);
  const ret20 = new Array(bars.length).fill(0);
  for (let i = 20; i < closes.length; i += 1) {
    const base = closes[i - 20];
    if (base) ret20[i] = ((closes[i] - base) / base) * 100;
  }
  const dateMap = new Map(dates.map((date, index) => [date, index]));
  return { bars, dates, closes, opens, ret20, dateMap };
}

function obvSlopeAt(p, i, period) {
  if (i < period + 1 || !p.avgVol5[i]) return 0;
  let obv = 0;
  let obvPast = 0;
  for (let k = i - period; k <= i; k += 1) {
    const sign = k > 0 ? Math.sign(p.closes[k] - p.closes[k - 1]) : 0;
    const contribution = sign * p.volumes[k];
    if (k === i - period) obvPast = obv;
    obv += contribution;
  }
  return (obv - obvPast) / (p.avgVol5[i] * period);
}

function rawAt(p, i, bench) {
  if (i < 70 || p.ma60[i] == null || p.high20[i] == null || !Number.isFinite(p.closes[i])) return null;
  const close = p.closes[i];
  const ma20 = p.ma20[i];
  const ma60 = p.ma60[i];
  if (!ma20 || !ma60) return null;
  const ret1 = i >= 1 ? (close / p.closes[i - 1] - 1) * 100 : 0;
  const ret3 = i >= 3 ? (close / p.closes[i - 3] - 1) * 100 : 0;
  const ret5 = (close / p.closes[i - 5] - 1) * 100;
  const ret10 = i >= 10 ? (close / p.closes[i - 10] - 1) * 100 : 0;
  const ret20 = (close / p.closes[i - 20] - 1) * 100;
  const ret60 = (close / p.closes[i - 60] - 1) * 100;
  const ret120 = i >= 120 ? (close / p.closes[i - 120] - 1) * 100 : 0;
  const maTrend = (close / ma20 - 1) * 0.4 + (p.ma5[i] / ma20 - 1) * 0.3 + (ma20 / ma60 - 1) * 0.3;
  const breakout20 = (close / p.high20[i] - 1) * 100;
  const breakout60 = p.high60[i] ? (close / p.high60[i] - 1) * 100 : breakout20;
  const volRatio = p.avgVol5[i] ? p.volumes[i] / p.avgVol5[i] : 1;
  const rsi = p.rsi14[i];
  const atrPct = p.atr14[i] ? (p.atr14[i] / close) * 100 : 0;
  const vol20 = p.vol20[i] == null ? 0 : p.vol20[i];
  const benchIdx = bench ? bench.dateMap.get(p.dates[i]) : null;
  const indexRet20 = benchIdx != null ? bench.ret20[benchIdx] : 0;
  const rel20 = ret20 - indexRet20;
  const ma20Slope = p.ma20[i - 5] ? (ma20 / p.ma20[i - 5] - 1) * 100 : 0;
  const ma60Slope = i >= 70 ? (ma60 / p.ma60[i - 10] - 1) * 100 : 0;
  const obvSlope = obvSlopeAt(p, i, 10);
  const obvSlope20 = obvSlopeAt(p, i, 20);
  const high120 = p.high120[i];
  const low120 = p.low120[i];
  const pos120 = high120 != null && low120 != null && high120 > low120
    ? Math.max(0, Math.min(100, ((close - low120) / (high120 - low120)) * 100))
    : 50;
  const drawdown120 = high120 ? (close / high120 - 1) * 100 : 0;
  const turnover5 = p.avgTurnover5[i] || 0;
  const turnover20 = p.avgTurnover20[i] || 0;
  let limitUp20 = 0;
  let upDays20 = 0;
  const limitPct = p.meta.limitPct || 10;
  for (let k = Math.max(0, i - 19); k <= i; k += 1) {
    if (p.pcts[k] >= limitPct - 0.3) limitUp20 += 1;
    if (p.pcts[k] > 0) upDays20 += 1;
  }
  return {
    close,
    pct: p.pcts[i],
    amount: p.amounts[i],
    turnover: p.turnovers[i],
    ret1,
    ret3,
    ret5,
    ret10,
    ret20,
    ret60,
    ret120,
    rel20,
    maTrend,
    ma20Slope,
    ma60Slope,
    breakout20,
    breakout60,
    volRatio,
    volRatio20: p.avgVol20[i] ? p.volumes[i] / p.avgVol20[i] : 1,
    rsi,
    rsi6: p.rsi6[i] == null ? rsi : p.rsi6[i],
    macdDif: p.macd.dif[i] ? (p.macd.dif[i] / close) * 100 : 0,
    atrPct,
    vol20,
    downsideVol20: p.downside20[i] == null ? vol20 : p.downside20[i],
    skew20: p.skew20[i] || 0,
    pos120,
    drawdown120,
    turnover5,
    turnover20,
    turnoverAccel: turnover20 ? (turnover5 / turnover20 - 1) * 100 : 0,
    obvSlope,
    obvSlope20,
    gap: i > 0 && p.closes[i - 1] ? (p.opens[i] / p.closes[i - 1] - 1) * 100 : 0,
    intraday: p.opens[i] ? (close / p.opens[i] - 1) * 100 : 0,
    limitUp20,
    upDays20,
    ma5: p.ma5[i],
    ma20,
    ma60,
    limitPct,
    limitUp: p.pcts[i] >= (p.meta.limitPct || 10) - 0.3,
    date: p.dates[i]
  };
}

function percentileMap(items, getValue) {
  const pairs = [];
  for (const item of items) {
    const value = getValue(item);
    if (Number.isFinite(value)) pairs.push([value, item]);
  }
  pairs.sort((a, b) => a[0] - b[0]);
  const map = new Map();
  const n = pairs.length;
  for (let i = 0; i < n; i += 1) {
    let j = i;
    while (j + 1 < n && pairs[j + 1][0] === pairs[i][0]) j += 1;
    const pct = n === 1 ? 50 : ((i + j) / 2 / (n - 1)) * 100;
    for (let k = i; k <= j; k += 1) map.set(pairs[k][1], pct);
    i = j;
  }
  return map;
}

function scoreCandidates(candidates) {
  if (!candidates.length) return [];
  const pMom = percentileMap(candidates, (c) => c.raw.ret20 * 0.6 + c.raw.ret60 * 0.4);
  const pTrend = percentileMap(candidates, (c) => c.raw.maTrend);
  const pRel = percentileMap(candidates, (c) => c.raw.rel20);
  const pVol = percentileMap(candidates, (c) => c.raw.volRatio);
  const pTurnover = percentileMap(candidates, (c) => c.raw.turnover);
  const pBreakout = percentileMap(candidates, (c) => Math.max(c.raw.breakout20, c.raw.breakout60));
  const pRisk = percentileMap(candidates, (c) => -(c.raw.vol20 * 100 + c.raw.atrPct * 0.5));
  const get = (map, item) => (map.has(item) ? map.get(item) : 50);

  return candidates.map((candidate) => {
    const momentum = get(pMom, candidate);
    const trend = get(pTrend, candidate);
    const relative = get(pRel, candidate);
    const volume = 0.65 * get(pVol, candidate) + 0.35 * get(pTurnover, candidate);
    const breakout = get(pBreakout, candidate);
    const risk = get(pRisk, candidate);
    let score =
      momentum * 0.26 +
      trend * 0.22 +
      relative * 0.16 +
      volume * 0.14 +
      breakout * 0.12 +
      risk * 0.10;
    const raw = candidate.raw;
    if (raw.rsi >= 80) score -= 4;
    if (raw.close > raw.ma20 * 1.25) score -= 5;
    if (raw.amount < 5e7) score -= 10;
    if (raw.vol20 > 0.09) score -= 3;
    if (raw.pct < -9.5) score -= 5;
    score = clamp(score, 0, 99.9);

    const tags = [];
    if (raw.breakout20 > 0) tags.push('20日突破');
    if (raw.breakout60 > 0) tags.push('60日新高');
    if (raw.volRatio >= 1.5) tags.push('放量');
    if (raw.ma5 > raw.ma20 && raw.ma20 > raw.ma60) tags.push('均线多头');
    if (raw.rel20 > 3) tags.push('相对强势');
    if (raw.rsi >= 75) tags.push('RSI超买');
    if (raw.vol20 >= 0.065) tags.push('高波动');
    if (raw.turnover >= 15) tags.push('高换手');
    if (raw.obvSlope > 0.15) tags.push('OBV上行');
    if (score >= 75) tags.push('技术强势');

    const reasons = [];
    if (raw.breakout20 > 0) reasons.push('突破20日高点');
    if (raw.volRatio >= 1.5) reasons.push('量比 ' + raw.volRatio.toFixed(1) + 'x');
    if (raw.rel20 > 0) reasons.push('跑赢指数 ' + raw.rel20.toFixed(1) + '%');
    if (raw.ma5 > raw.ma20 && raw.ma20 > raw.ma60) reasons.push('均线多头');

    return {
      code: candidate.p.meta.code,
      name: candidate.p.meta.name,
      board: candidate.p.meta.board,
      industry: candidate.p.meta.industry,
      date: raw.date,
      price: raw.close,
      pct: raw.pct,
      amount: raw.amount,
      turnover: raw.turnover,
      score: Math.round(score * 10) / 10,
      factors: {
        momentum: Math.round(momentum),
        trend: Math.round(trend),
        relative: Math.round(relative),
        volume: Math.round(volume),
        breakout: Math.round(breakout),
        risk: Math.round(risk)
      },
      metrics: {
        ret5: Number(raw.ret5.toFixed(2)),
        ret20: Number(raw.ret20.toFixed(2)),
        ret60: Number(raw.ret60.toFixed(2)),
        rel20: Number(raw.rel20.toFixed(2)),
        ma5: Number(raw.ma5.toFixed(2)),
        ma20: Number(raw.ma20.toFixed(2)),
        ma60: Number(raw.ma60.toFixed(2)),
        volRatio: Number(raw.volRatio.toFixed(2)),
        rsi: Number(raw.rsi.toFixed(1)),
        atrPct: Number(raw.atrPct.toFixed(2)),
        vol20: Number((raw.vol20 * 100).toFixed(2)),
        obvSlope: Number(raw.obvSlope.toFixed(2))
      },
      tags: tags.slice(0, 4),
      reason: reasons.slice(0, 3).join(' · ') || '技术结构综合评分',
      limitUp: raw.limitUp
    };
  }).sort((a, b) => b.score - a.score).map((item, index) => ({ ...item, rank: index + 1 }));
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

class TechnicalStrategy {
  constructor(history) {
    this.history = history;
    this.cache = null;
    this.cacheKey = null;
  }

  async loaded() {
    const meta = this.history.meta;
    const key = meta ? String(meta.updatedAt) : 'none';
    if (this.cache && this.cacheKey === key) return this.cache;
    const items = await this.history.loadAll();
    if (!items.length) throw new Error('历史库未就绪，请先构建历史行情');
    const prepared = items.map(prepare);
    const benchmarkRaw = await this.history.loadBenchmark();
    const benchmark = prepareBenchmark(benchmarkRaw);
    this.cache = { items, prepared, benchmark, benchmarkRaw };
    this.cacheKey = key;
    return this.cache;
  }

  async latest(limit = 20) {
    const { prepared, benchmark, benchmarkRaw } = await this.loaded();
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
      if (raw.limitUp) continue;
      if (raw.amount < 5e7) continue;
      if (raw.close < 2) continue;
      candidates.push({ p, i, raw });
    }
    const scored = scoreCandidates(candidates);
    return {
      asOf,
      universe: prepared.length,
      candidateCount: scored.length,
      picks: scored.slice(0, limit),
      updatedAt: Date.now(),
      method: '量价技术 · 动量/趋势/相对强度/量能/突破/风险 六维百分位'
    };
  }

  async backtest(options = {}) {
    const rebalanceDays = clamp(Number(options.rebalanceDays) || 10, 5, 20);
    const topN = clamp(Number(options.topN) || 20, 5, 50);
    const cost = Number.isFinite(Number(options.costPct)) ? Number(options.costPct) / 100 : 0.0015;
    const minAmount = Number(options.minAmount) || 5e7;
    const minScore = Number(options.minScore) || 55;
    const { prepared, benchmark, benchmarkRaw } = await this.loaded();
    if (!benchmark || benchmark.bars.length < 160) throw new Error('基准指数历史不足');
    const dates = benchmark.dates;
    const start = 120;
    const equity = [];
    const trades = [];
    let value = 1;
    let benchmarkValue = 1;
    let wins = 0;
    let fillsTotal = 0;
    let periods = 0;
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
        if (!raw) continue;
        if (raw.limitUp) continue;
        if (raw.amount < minAmount) continue;
        if (raw.close < 2) continue;
        candidates.push({ p, i: idx, raw });
      }
      const scored = scoreCandidates(candidates).filter((item) => item.score >= minScore).slice(0, topN);
      const fills = [];
      for (const pick of scored) {
        const p = prepared.find((item) => item.meta.code === pick.code);
        if (!p) continue;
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
        fills.push({ code: pick.code, name: pick.name, entryOpen, exitOpen, ret: exitOpen / entryOpen - 1 });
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
        selected: scored.length,
        filled: fills.length,
        grossReturn: Number((gross * 100).toFixed(2)),
        netReturn: Number((net * 100).toFixed(2)),
        benchReturn: Number((benchRet * 100).toFixed(2)),
        codes: fills.map((item) => item.code)
      });
    }

    if (!periods) throw new Error('回测区间不足');
    const years = (periods * rebalanceDays) / 252;
    const totalReturn = value - 1;
    const benchmarkReturn = benchmarkValue - 1;
    const annualized = Math.pow(value, 1 / years) - 1;
    const benchAnnualized = Math.pow(benchmarkValue, 1 / years) - 1;
    const mean = periodReturns.reduce((a, b) => a + b, 0) / periods;
    const variance = periodReturns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / Math.max(1, periods - 1);
    const std = Math.sqrt(variance);
    const sharpe = std > 0 ? (mean / std) * Math.sqrt(252 / rebalanceDays) : 0;
    let peak = 1;
    let maxDrawdown = 0;
    for (const point of equity) {
      peak = Math.max(peak, point.value);
      maxDrawdown = Math.min(maxDrawdown, point.value / peak - 1);
    }
    const benchMean = benchReturns.reduce((a, b) => a + b, 0) / periods;
    const benchVar = benchReturns.reduce((sum, r) => sum + (r - benchMean) ** 2, 0) / Math.max(1, periods - 1);
    const benchSharpe = Math.sqrt(benchVar) > 0 ? (benchMean / Math.sqrt(benchVar)) * Math.sqrt(252 / rebalanceDays) : 0;
    const avgHoldings = equity.reduce((sum, point) => sum + point.holdings, 0) / periods;

    return {
      config: { rebalanceDays, topN, costPct: cost * 100, minAmount, minScore },
      asOf: dates[dates.length - 1],
      startDate: equity[0] && equity[0].date,
      endDate: equity[equity.length - 1] && equity[equity.length - 1].date,
      universe: prepared.length,
      metrics: {
        periods,
        totalReturn: Number((totalReturn * 100).toFixed(2)),
        annualized: Number((annualized * 100).toFixed(2)),
        benchmarkReturn: Number((benchmarkReturn * 100).toFixed(2)),
        benchmarkAnnualized: Number((benchAnnualized * 100).toFixed(2)),
        excessReturn: Number(((totalReturn - benchmarkReturn) * 100).toFixed(2)),
        sharpe: Number(sharpe.toFixed(2)),
        benchmarkSharpe: Number(benchSharpe.toFixed(2)),
        maxDrawdown: Number((maxDrawdown * 100).toFixed(2)),
        winRate: Number(((wins / periods) * 100).toFixed(1)),
        averageHoldings: Number(avgHoldings.toFixed(1)),
        totalFills: fillsTotal
      },
      equity,
      trades: trades.slice(-30),
      warnings: [
        '股票池为当前成交额前 ' + prepared.length + ' 只，存在幸存者偏差。',
        '按信号日收盘计算，下一交易日开盘买入，持有 ' + rebalanceDays + ' 个交易日后开盘卖出。',
        '已扣除单边 ' + (cost * 100 / 2).toFixed(2) + '% 交易成本，未模拟滑点冲击与停牌。',
        '涨跌停板为近似判断，未模拟封单无法成交的极端情况。'
      ]
    };
  }
}

module.exports = { TechnicalStrategy, prepare, rawAt, scoreCandidates };
