'use strict';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const PROFILES = {
  conservative: {
    label: '稳健型',
    desc: '重视估值与质量，降低波动暴露',
    weights: { trend: 18, value: 26, quality: 28, flow: 8, liquidity: 6, risk: 14 }
  },
  balanced: {
    label: '均衡型',
    desc: '趋势、价值与资金面的平衡配置',
    weights: { trend: 30, value: 20, quality: 20, flow: 15, liquidity: 5, risk: 10 }
  },
  aggressive: {
    label: '进取型',
    desc: '追逐趋势与资金共振，容忍更高波动',
    weights: { trend: 40, value: 10, quality: 10, flow: 25, liquidity: 5, risk: 10 }
  }
};

const VALID_PE = (v) => v != null && v > 0 && v <= 300;
const VALID_PB = (v) => v != null && v > 0 && v <= 30;

// 市场状态会改变因子的边际有效性，做温和的动态加权。
const REGIME_TWEAKS = {
  offense: { trend: 5, flow: 3, value: -5, quality: -2, liquidity: 0, risk: -1 },
  strong: { trend: 2, flow: 1, value: -2, quality: -1, liquidity: 0, risk: 0 },
  neutral: { trend: 0, flow: 0, value: 0, quality: 0, liquidity: 0, risk: 0 },
  defense: { trend: -5, flow: -2, value: 4, quality: 2, liquidity: 0, risk: 1 },
  riskoff: { trend: -7, flow: -3, value: 6, quality: 3, liquidity: 1, risk: 0 }
};

/** Rank-based percentile map. Missing values are simply absent. */
function percentileMap(stocks, getValue) {
  const pairs = [];
  for (const stock of stocks) {
    const value = getValue(stock);
    if (Number.isFinite(value)) pairs.push([value, stock]);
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

const get = (map, stock, fallback = 50) => {
  const value = map.get(stock);
  return value == null ? fallback : value;
};

function industryStats(stocks) {
  const groups = new Map();
  for (const stock of stocks) {
    const key = stock.industry || '其他';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(stock);
  }
  const stats = new Map();
  for (const [key, list] of groups) {
    const pes = list.filter((s) => VALID_PE(s.pe)).map((s) => s.pe).sort((a, b) => a - b);
    const pbs = list.filter((s) => VALID_PB(s.pb)).map((s) => s.pb).sort((a, b) => a - b);
    const median = (arr) => (arr.length ? arr[Math.floor(arr.length / 2)] : null);
    stats.set(key, { count: list.length, pe: median(pes), pb: median(pbs) });
  }
  return stats;
}

function scoreUniverse(stocks, settings = {}, regime = null) {
  const profileKey = PROFILES[settings.riskProfile] ? settings.riskProfile : 'balanced';
  const baseWeights = PROFILES[profileKey].weights;
  const tweak = regime && REGIME_TWEAKS[regime.key] ? REGIME_TWEAKS[regime.key] : null;
  const weights = tweak
    ? {
        trend: baseWeights.trend + tweak.trend,
        value: baseWeights.value + tweak.value,
        quality: baseWeights.quality + tweak.quality,
        flow: baseWeights.flow + tweak.flow,
        liquidity: baseWeights.liquidity + tweak.liquidity,
        risk: baseWeights.risk + tweak.risk
      }
    : { ...baseWeights };

  const pTrend60 = percentileMap(stocks, (s) => s.mom60);
  const pYtd = percentileMap(stocks, (s) => s.ytd);
  const pDay = percentileMap(stocks, (s) => s.pct);
  const pPe = percentileMap(stocks, (s) => (VALID_PE(s.pe) ? s.pe : null));
  const pPb = percentileMap(stocks, (s) => (VALID_PB(s.pb) ? s.pb : null));
  const pRoe = percentileMap(stocks, (s) => (Number.isFinite(s.roe) ? clamp(s.roe, -50, 40) : null));
  const pProfit = percentileMap(stocks, (s) => (Number.isFinite(s.profitGrowth) ? clamp(s.profitGrowth, -100, 200) : null));
  const pGross = percentileMap(stocks, (s) => (Number.isFinite(s.grossMargin) ? clamp(s.grossMargin, 0, 100) : null));
  const pDebt = percentileMap(stocks, (s) => (Number.isFinite(s.debtRatio) ? clamp(s.debtRatio, 0, 100) : null));
  const pAmount = percentileMap(stocks, (s) => (Number.isFinite(s.amount) ? Math.log10(Math.max(1, s.amount)) : null));
  const pTurnover = percentileMap(stocks, (s) => (Number.isFinite(s.turnover) ? clamp(s.turnover, 0, 30) : null));
  const pInflow = percentileMap(stocks, (s) =>
    Number.isFinite(s.inflow) && Number.isFinite(s.floatMcap) && s.floatMcap > 0
      ? clamp((s.inflow / s.floatMcap) * 100, -8, 8)
      : null
  );
  const pAmp = percentileMap(stocks, (s) => (Number.isFinite(s.amplitude) ? clamp(s.amplitude, 0, 30) : null));
  const pAbsPct = percentileMap(stocks, (s) => (Number.isFinite(s.pct) ? clamp(Math.abs(s.pct), 0, 20) : null));

  const scored = stocks.map((stock) => {
    const trend =
      0.55 * get(pTrend60, stock) + 0.3 * get(pYtd, stock) + 0.15 * get(pDay, stock);
    let peScore = stock.pe == null
      ? 50
      : stock.pe <= 0
        ? 18
        : VALID_PE(stock.pe)
          ? 100 - get(pPe, stock)
          : 30;
    // 极低 PE 往往来自一次性收益或周期顶部，不做满额奖励。
    if (stock.pe != null && stock.pe > 0 && stock.pe < 5) peScore = Math.min(peScore, 82);
    const pbScore = stock.pb == null
      ? 50
      : stock.pb <= 0
        ? 30
        : VALID_PB(stock.pb)
          ? 100 - get(pPb, stock)
          : 35;
    const value = 0.6 * peScore + 0.4 * pbScore;
    let quality =
      0.4 * get(pRoe, stock) +
      0.3 * get(pProfit, stock) +
      0.2 * get(pGross, stock) +
      0.1 * (100 - get(pDebt, stock));
    // 利润增速极端值通常含一次性损益，降低质量评分的可信度。
    if (Number.isFinite(stock.profitGrowth) && stock.profitGrowth > 300) quality -= 9;
    if (Number.isFinite(stock.profitGrowth) && stock.profitGrowth < -50) quality -= 4;
    quality = clamp(quality, 0, 100);
    const flow = 0.65 * get(pInflow, stock) + 0.35 * get(pTurnover, stock);
    const amountP = get(pAmount, stock);
    const turnoverModeration = Number.isFinite(stock.turnover)
      ? clamp(100 - Math.abs(stock.turnover - 7) * 5, 0, 100)
      : 50;
    const liquidity = 0.7 * amountP + 0.3 * turnoverModeration;
    const risk = clamp(
      100 - (0.5 * get(pAmp, stock) + 0.3 * get(pAbsPct, stock) + 0.2 * get(pDebt, stock)),
      0,
      100
    );

    let score =
      (trend * weights.trend +
        value * weights.value +
        quality * weights.quality +
        flow * weights.flow +
        liquidity * weights.liquidity +
        risk * weights.risk) /
      100;

    const tags = [];
    if (stock.isST) tags.push('ST风险');
    if (stock.name.includes('退')) tags.push('退市风险');
    if (stock.listDate) {
      const days = (Date.now() - new Date(stock.listDate + 'T00:00:00+08:00').getTime()) / 86400000;
      if (days < 90) tags.push('次新股');
    }
    if (trend >= 82) tags.push('强势趋势');
    if (trend <= 22) tags.push('弱势趋势');
    if (value >= 80) tags.push('低估值');
    if (quality >= 80) tags.push('高质地');
    if (Number.isFinite(stock.roe) && stock.roe >= 15) tags.push('高ROE');
    if (flow >= 82) tags.push('资金流入');
    if (Number.isFinite(stock.inflow) && stock.inflow < -5e7) tags.push('资金流出');
    if (risk <= 25) tags.push('高波动');
    if (Number.isFinite(stock.mom60) && stock.mom60 >= 35) tags.push('六十日强势');
    if (Number.isFinite(stock.ytd) && stock.ytd <= -35) tags.push('深度回调');
    if (Number.isFinite(stock.turnover) && stock.turnover >= 20) tags.push('高换手');
    if (Number.isFinite(stock.amount) && stock.amount < 5e7) tags.push('流动性弱');
    if (Number.isFinite(stock.mcap) && stock.mcap < 5e9) tags.push('小市值');
    if (Number.isFinite(stock.pct) && stock.pct >= stock.limitPct - 0.2) tags.push('涨停');
    if (Number.isFinite(stock.pe) && stock.pe <= 0) tags.push('亏损');
    if (Number.isFinite(stock.pe) && stock.pe > 0 && stock.pe < 5) tags.push('极低估值');
    if (Number.isFinite(stock.profitGrowth) && stock.profitGrowth > 300) tags.push('业绩异动');

    if (stock.isST) score = Math.min(score, 32);
    if (stock.listDate) {
      const days = (Date.now() - new Date(stock.listDate + 'T00:00:00+08:00').getTime()) / 86400000;
      if (days < 90) score = Math.min(score, 62);
    }
    if (Number.isFinite(stock.price) && stock.price < 2) score -= 6;
    if (Number.isFinite(stock.amount) && stock.amount < 2e7) score -= 8;
    if (Number.isFinite(stock.pe) && stock.pe <= 0) score -= 4;
    if (Number.isFinite(stock.turnover) && stock.turnover > 25) score -= 4;
    if (risk < 20) score -= 5;
    // 估值便宜但趋势持续走弱，常见于价值陷阱，降低综合分。
    if (Number.isFinite(stock.mom60) && stock.mom60 < -5 && Number.isFinite(stock.ytd) && stock.ytd < 0) score -= 4;
    if (Number.isFinite(stock.mom60) && stock.mom60 < -15) score -= 4;
    if (Number.isFinite(stock.pe) && stock.pe > 0 && stock.pe < 5 && Number.isFinite(stock.mom60) && stock.mom60 < 0) score -= 5;
    score = clamp(score, 0, 99.9);

    return {
      ...stock,
      score: Math.round(score * 10) / 10,
      factors: {
        trend: Math.round(trend),
        value: Math.round(value),
        quality: Math.round(quality),
        flow: Math.round(flow),
        liquidity: Math.round(liquidity),
        risk: Math.round(risk)
      },
      tags: tags.slice(0, 5)
    };
  });

  scored.sort((a, b) => b.score - a.score);
  scored.forEach((stock, index) => { stock.rank = index + 1; });
  return { scored, profile: PROFILES[profileKey], industries: industryStats(stocks), weights };
}

function trendOfIndex(index) {
  if (!index || !Array.isArray(index.spark) || index.spark.length < 22) {
    return { trend20: 0, aboveMa20: false };
  }
  const spark = index.spark;
  const last = spark[spark.length - 1];
  const base = spark[spark.length - 21];
  const ma20 = spark.slice(-20).reduce((sum, value) => sum + value, 0) / 20;
  return {
    trend20: base ? ((last - base) / base) * 100 : 0,
    aboveMa20: last >= ma20
  };
}

function buildRegime(indices, breadth) {
  const byCode = new Map((indices || []).map((item) => [item.code, item]));
  const sh = byCode.get('000001') || {};
  const cyb = byCode.get('399006') || {};
  const shPct = sh.pct || 0;
  const cybPct = cyb.pct || 0;
  const median = breadth.medianPct || 0;
  const upRatio = breadth.upRatio == null ? 0.5 : breadth.upRatio;
  const limitDiff = (breadth.limitUp || 0) - (breadth.limitDown || 0);

  // 单日情绪：广度 + 指数涨幅 + 涨停差
  const dayScore = clamp(
    50 +
      clamp(shPct, -6, 6) * 4 +
      clamp(cybPct, -9, 9) * 1.2 +
      clamp(median, -6, 6) * 4.5 +
      (upRatio - 0.5) * 46 +
      clamp(limitDiff, -60, 120) * 0.1,
    0,
    100
  );

  // 中期趋势：20 日收益 + 是否站上 MA20，避免把单日反弹误判为进攻
  const shTrend = trendOfIndex(sh);
  const cybTrend = trendOfIndex(cyb);
  const trend20 = (shTrend.trend20 + cybTrend.trend20) / 2;
  const aboveMa20 = shTrend.aboveMa20 || cybTrend.aboveMa20;
  const trendScore = clamp(
    50 + clamp(trend20, -12, 12) * 4 + (aboveMa20 ? 10 : -10),
    0,
    100
  );

  const score = Math.round(clamp(dayScore * 0.45 + trendScore * 0.55, 0, 100));

  let key = 'neutral';
  let label = '震荡';
  let position = '4-6 成';
  let tone = 'neutral';
  if (score >= 75) { key = 'offense'; label = '进攻'; position = '7-9 成'; tone = 'bull'; }
  else if (score >= 60) { key = 'strong'; label = '偏强'; position = '5-7 成'; tone = 'warm'; }
  else if (score >= 42) { key = 'neutral'; label = '震荡'; position = '4-6 成'; tone = 'neutral'; }
  else if (score >= 26) { key = 'defense'; label = '防守'; position = '2-4 成'; tone = 'cool'; }
  else { key = 'riskoff'; label = '避险'; position = '0-2 成'; tone = 'bear'; }

  const amountYi = (breadth.totalAmount || 0) / 1e8;
  const strongDay = dayScore >= 72;
  const weakTrend = trendScore < 45;
  let advice;
  if (strongDay && weakTrend) {
    advice = '今日出现显著反弹，但指数中期趋势尚未修复，暂以超跌反弹对待；建议 ' + position + ' 仓位参与，等待放量站稳 20 日均线后再提升。';
  } else if (key === 'offense') {
    advice = '市场情绪与趋势共振向上，赚钱效应强，可顺势提高仓位，但应回避连续加速后的追高。';
  } else if (key === 'strong') {
    advice = '市场偏强，结构性机会较多，适合围绕强趋势与资金流入方向布局。';
  } else if (key === 'neutral') {
    advice = '市场多空拉锯，建议控制仓位、精选个股，等待放量突破信号。';
  } else if (key === 'defense') {
    advice = '市场偏弱，赚钱效应不足，应降低仓位并优先防守型资产。';
  } else {
    advice = '市场处于避险状态，建议以现金管理为主，等待情绪修复。';
  }

  const narrative =
    '全市场 ' + breadth.up + ' 家上涨、' + breadth.down + ' 家下跌，涨跌中位数 ' +
    median.toFixed(2) + '%，涨停 ' + breadth.limitUp + ' 家，成交额 ' +
    amountYi.toFixed(0) + ' 亿元。上证指数 ' + (shPct >= 0 ? '+' : '') + shPct.toFixed(2) +
    '%，创业板指 ' + (cybPct >= 0 ? '+' : '') + cybPct.toFixed(2) +
    '%，但指数 20 日趋势 ' + (trend20 >= 0 ? '+' : '') + trend20.toFixed(1) +
    '%、' + (aboveMa20 ? '已站上' : '仍低于') + ' 20 日均线。' + advice;

  return { key, label, score, position, tone, narrative, dayScore: Math.round(dayScore), trendScore: Math.round(trendScore), trend20: Math.round(trend20 * 10) / 10, aboveMa20 };
}

const round2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const nz = (v) => (v == null ? '--' : v);

function sma(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function ema(values, period) {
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

function rsi(values, period = 14) {
  if (values.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const diff = values[i] - values[i - 1];
    if (diff >= 0) gain += diff; else loss -= diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let i = period + 1; i < values.length; i += 1) {
    const diff = values[i] - values[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period;
  }
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function atrSeries(bars, period = 14) {
  if (bars.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < bars.length; i += 1) {
    const bar = bars[i];
    const prevClose = bars[i - 1].close;
    trs.push(Math.max(bar.high - bar.low, Math.abs(bar.high - prevClose), Math.abs(bar.low - prevClose)));
  }
  let value = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i += 1) {
    value = (value * (period - 1) + trs[i]) / period;
  }
  return value;
}

function stddev(values) {
  if (!values.length) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function computeIndicators(bars, indexBars) {
  const closes = bars.map((b) => b.close);
  const highs = bars.map((b) => b.high);
  const lows = bars.map((b) => b.low);
  const volumes = bars.map((b) => b.volume);
  const price = closes[closes.length - 1];
  const ma5 = sma(closes, 5);
  const ma10 = sma(closes, 10);
  const ma20 = sma(closes, 20);
  const ma60 = sma(closes, 60);
  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const dif = closes.map((_, i) => (ema12[i] != null && ema26[i] != null ? ema12[i] - ema26[i] : null));
  const dea = ema(dif.map((v) => (v == null ? 0 : v)), 9);
  const macdHist = dif.map((v, i) => (v != null && dea[i] != null ? (v - dea[i]) * 2 : null));

  const last = (arr) => arr[arr.length - 1];
  const last20 = bars.slice(-20);
  const last60 = bars.slice(-60);
  const last250 = bars.slice(-250);
  const high52 = Math.max(...last250.map((b) => b.high));
  const low52 = Math.min(...last250.map((b) => b.low));
  const support = Math.min(...last20.map((b) => b.low));
  const resistance = Math.max(...last60.map((b) => b.high));
  const avgVol5 = volumes.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, volumes.length);
  const avgVol20 = volumes.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, volumes.length);
  const bollMid = last(ma20);
  const bollStd = stddev(closes.slice(-20));
  const rsi14 = rsi(closes, 14);
  const atr14 = atrSeries(bars, 14);

  const returnOf = (arr, days) => {
    if (arr.length <= days) return null;
    const base = arr[arr.length - 1 - days];
    return base ? ((arr[arr.length - 1] - base) / base) * 100 : null;
  };
  const stock20 = returnOf(closes, 20);
  let index20 = null;
  if (indexBars && indexBars.length > 20) {
    const ic = indexBars.map((b) => b.close);
    index20 = returnOf(ic, 20);
  }

  return {
    price,
    ma5: round2(last(ma5)),
    ma10: round2(last(ma10)),
    ma20: round2(last(ma20)),
    ma60: round2(last(ma60)),
    ma20Prev: round2(ma20[ma20.length - 6]),
    rsi14: round2(rsi14),
    atr14: round2(atr14),
    dif: round2(last(dif)),
    dea: round2(last(dea)),
    macdHist: round2(last(macdHist)),
    bollMid: round2(bollMid),
    bollUpper: round2(bollMid != null ? bollMid + 2 * bollStd : null),
    bollLower: round2(bollMid != null ? bollMid - 2 * bollStd : null),
    high52: round2(high52),
    low52: round2(low52),
    pos52: high52 > low52 ? Math.round(((price - low52) / (high52 - low52)) * 100) : 50,
    drawdown: high52 ? round2(((price - high52) / high52) * 100) : null,
    support: round2(support),
    resistance: round2(resistance),
    avgVol5: Math.round(avgVol5),
    avgVol20: Math.round(avgVol20),
    volRatio5: avgVol5 ? Math.round((volumes[volumes.length - 1] / avgVol5) * 100) / 100 : null,
    return20: round2(stock20),
    index20: round2(index20),
    alpha20: stock20 != null && index20 != null ? round2(stock20 - index20) : null,
    volatility20: round2(stddev(bars.slice(-20).map((b) => b.pct || 0))),
    ma20Slope: ma20[ma20.length - 1] != null && ma20[ma20.length - 6] != null
      ? round2(((ma20[ma20.length - 1] - ma20[ma20.length - 6]) / ma20[ma20.length - 6]) * 100)
      : null
  };
}

function buildPlan(stock, ind, regime) {
  const price = stock.price;
  const atr = ind.atr14 || price * 0.03;
  const ma20 = ind.ma20 || price;
  let entryLow = Math.max(price - 1.1 * atr, ma20 * 0.985);
  let entryHigh = Math.min(price + 0.35 * atr, price * 1.02);
  if (entryLow > price) entryLow = price * 0.985;
  if (entryHigh < entryLow) entryHigh = price;
  let stop = Math.min(entryLow - 1.0 * atr, ind.support * 0.985);
  if (!Number.isFinite(stop) || stop >= entryLow) stop = price * 0.92;
  if ((price - stop) / price > 0.12) stop = price * 0.9;

  const riskPerShare = Math.max(price - stop, price * 0.02);
  const resistance = ind.resistance && ind.resistance > price * 1.02 ? ind.resistance : null;
  const t1Raw = Math.min(price + 2.6 * riskPerShare, resistance || Infinity);
  const target1 = Math.max(t1Raw, price + 1.2 * riskPerShare);
  const target2 = Math.max(price + 4.2 * riskPerShare, target1 * 1.03);
  const rr = (target1 - price) / riskPerShare;

  const base = { offense: 12, strong: 10, neutral: 8, defense: 5, riskoff: 3 }[regime.key] || 8;
  const positionPct = Math.round(clamp((base * stock.score) / 72, 2, 15));

  return {
    entryLow: round2(entryLow),
    entryHigh: round2(entryHigh),
    stop: round2(stop),
    target1: round2(target1),
    target2: round2(target2),
    riskPct: round2(((price - stop) / price) * 100),
    rewardPct: round2(((target1 - price) / price) * 100),
    rr: Math.round(rr * 10) / 10,
    positionPct,
    horizon: stock.score >= 78 ? '1-3 个月' : '2-4 周',
    note: '以结构止损控制单笔风险，跌破止损位则计划失效。'
  };
}

function buildNarrative(stock, ind, industry, regime, settings) {
  const f = stock.factors;
  const peText = stock.pe == null ? 'PE 数据缺失' : stock.pe <= 0 ? '当前亏损（PE 为负）' : 'PE ' + stock.pe.toFixed(1) + ' 倍';
  const industryPe = industry && industry.pe ? '，行业中位数 ' + industry.pe.toFixed(1) + ' 倍' : '';
  const inflowYi = Number.isFinite(stock.inflow) ? (stock.inflow / 1e8).toFixed(2) + ' 亿元' : '暂无数据';
  const maWord = ind.ma5 > ind.ma20 && ind.ma20 > ind.ma60
    ? '均线呈多头排列'
    : ind.ma5 < ind.ma20 && ind.ma20 < ind.ma60
      ? '均线呈空头排列'
      : '均线交织';
  const priceWord = ind.price >= ind.ma20 ? '价格站上 MA20' : '价格位于 MA20 下方';
  const rsiWord = ind.rsi14 == null ? '' : ind.rsi14 >= 75 ? 'RSI 进入超买区' : ind.rsi14 <= 30 ? 'RSI 处于超卖区' : 'RSI 位于中性区间';
  const positionWord = ind.pos52 >= 85 ? '接近 52 周高位' : ind.pos52 <= 20 ? '处于 52 周低位区域' : '位于 52 周区间中部';

  const verdict = stock.score >= 80 ? '重点关注' : stock.score >= 70 ? '积极观察' : stock.score >= 60 ? '保持观察' : '暂时回避';
  const plan = buildPlan(stock, ind, regime);

  const paragraphs = [
    {
      label: '结论',
      text:
        'AI 综合评分 ' + stock.score.toFixed(1) + ' 分（全市场第 ' + stock.rank + ' 名），给出「' +
        verdict + '」评级。当前' + regime.label + '市场环境下建议总仓位 ' + regime.position +
        '，该股参考仓位约 ' + plan.positionPct + '%。'
    },
    {
      label: '趋势结构',
      text:
        '现价 ' + stock.price.toFixed(2) + ' 元，20 日涨跌 ' + (ind.return20 >= 0 ? '+' : '') +
        (ind.return20 == null ? '--' : ind.return20.toFixed(2)) + '%，相对上证指数超额 ' +
        (ind.alpha20 == null ? '--' : (ind.alpha20 >= 0 ? '+' : '') + ind.alpha20.toFixed(2)) +
        '%。' + maWord + '（MA5 ' + nz(ind.ma5) + ' / MA20 ' + nz(ind.ma20) + ' / MA60 ' + nz(ind.ma60) + '），' + priceWord + '，' + rsiWord +
        '。' + positionWord + '，距 52 周高点 ' + (ind.drawdown == null ? '--' : ind.drawdown.toFixed(1)) + '%。'
    },
    {
      label: '估值与基本面',
      text:
        peText + industryPe + '，PB ' + (stock.pb == null ? '--' : stock.pb.toFixed(2)) + ' 倍。ROE ' +
        (stock.roe == null ? '--' : stock.roe.toFixed(1)) + '%，营收同比 ' +
        (stock.revenueGrowth == null ? '--' : stock.revenueGrowth.toFixed(1)) + '%，净利润同比 ' +
        (stock.profitGrowth == null ? '--' : stock.profitGrowth.toFixed(1)) + '%。估值因子 ' +
        f.value + ' 分、质量因子 ' + f.quality + ' 分，' +
        (f.value >= 70 && f.quality >= 70 ? '属于「低估值 + 高质量」组合。' : f.value >= 70 ? '估值具备一定吸引力，但质量因子一般。' : f.quality >= 70 ? '基本面质量较好，估值不算便宜。' : '估值与质量均无显著优势，需依赖趋势与资金驱动。')
    },
    {
      label: '资金与情绪',
      text:
        '当日主力净流入 ' + inflowYi + '，换手率 ' + (stock.turnover == null ? '--' : stock.turnover.toFixed(2)) +
        '%，量比 ' + (stock.volRatio == null ? '--' : stock.volRatio.toFixed(2)) + '，近 5 日量能比 ' +
        (ind.volRatio5 == null ? '--' : ind.volRatio5.toFixed(2)) + '。资金因子 ' + f.flow +
        ' 分、流动性因子 ' + f.liquidity + ' 分，' +
        (f.flow >= 75 ? '资金关注度较高，短线动能充足。' : f.flow <= 40 ? '资金面偏弱，缺乏持续买盘。' : '资金面中性，等待放量确认。')
    }
  ];

  const risks = [];
  if (!Number.isFinite(stock.pe) || stock.pe <= 0) risks.push('公司处于亏损状态，估值支撑弱');
  else if (stock.pe > 80) risks.push('PE ' + stock.pe.toFixed(0) + ' 倍，估值处于高位');
  if (ind.rsi14 >= 75) risks.push('RSI ' + ind.rsi14.toFixed(0) + '，短线超买，追高风险大');
  if (ind.ma20 && ind.price > ind.ma20 * 1.15) risks.push('股价较 MA20 偏离 ' + (((ind.price / ind.ma20) - 1) * 100).toFixed(0) + '%，存在均值回归压力');
  if (stock.amplitude >= 8) risks.push('日内振幅 ' + stock.amplitude.toFixed(1) + '%，波动剧烈');
  if (stock.inflow < 0 || f.flow < 35) risks.push('主力资金流出或关注度不足');
  if (stock.mcap < 5e9) risks.push('总市值仅 ' + (stock.mcap / 1e8).toFixed(0) + ' 亿元，小市值流动性风险');
  if (stock.debtRatio > 70) risks.push('资产负债率 ' + stock.debtRatio.toFixed(0) + '%，财务杠杆偏高');
  if (stock.profitGrowth < -30) risks.push('净利润同比 ' + stock.profitGrowth.toFixed(0) + '%，业绩承压');
  if (stock.profitGrowth > 300) risks.push('净利润同比异常（' + stock.profitGrowth.toFixed(0) + '%），可能含一次性收益，需核对财报');
  if (Number.isFinite(stock.pe) && stock.pe > 0 && stock.pe < 5) risks.push('PE 仅 ' + stock.pe.toFixed(1) + ' 倍，低估值可能反映盈利不可持续');
  if (stock.isST) risks.push('ST 标的，存在退市与流动性风险');
  if (!risks.length) risks.push('暂未识别到突出的个股风险，但仍需关注大盘系统性波动');

  return { verdict, paragraphs, risks: risks.slice(0, 5) };
}

function buildDetail(stock, bars, indexBars, context) {
  const ind = computeIndicators(bars, indexBars);
  const regime = context.regime;
  const industry = context.industries ? context.industries.get(stock.industry) : null;
  const plan = buildPlan(stock, ind, regime);
  const narrative = buildNarrative(stock, ind, industry, regime, context.settings || {});
  return { indicators: ind, plan, narrative, industry };
}

function selectPicks(scored, limit = 10) {
  const picks = [];
  const industryCount = new Map();
  for (const stock of scored) {
    if (picks.length >= limit) break;
    if (stock.isST) continue;
    if (stock.name.includes('退')) continue;
    if (stock.board === '北交所') continue;
    if (!Number.isFinite(stock.price) || stock.price < 2) continue;
    if (!Number.isFinite(stock.amount) || stock.amount < 8e7) continue;
    if (stock.score < 65) continue;
    if (stock.factors.trend < 42) continue;
    if (Number.isFinite(stock.mom60) && stock.mom60 < -12) continue;
    if (Number.isFinite(stock.ytd) && stock.ytd < -25) continue;
    if (Number.isFinite(stock.pct) && stock.pct >= stock.limitPct - 0.3) continue;
    if (stock.listDate) {
      const days = (Date.now() - new Date(stock.listDate + 'T00:00:00+08:00').getTime()) / 86400000;
      if (days < 90) continue;
    }
    const count = industryCount.get(stock.industry) || 0;
    if (count >= 2) continue;
    industryCount.set(stock.industry, count + 1);
    picks.push(stock);
  }
  return picks;
}

function pickReason(stock) {
  const bits = [];
  if (stock.factors.trend >= 70) bits.push('趋势向上');
  if (stock.factors.value >= 70) bits.push('估值具备吸引力');
  if (stock.factors.quality >= 70) bits.push('基本面扎实');
  if (stock.factors.flow >= 70) bits.push('资金流入');
  if (stock.factors.risk >= 65) bits.push('波动可控');
  if (!bits.length) bits.push('多因子均衡');
  return bits.slice(0, 3).join(' · ');
}

module.exports = {
  PROFILES,
  scoreUniverse,
  selectPicks,
  buildRegime,
  buildDetail,
  pickReason,
  computeIndicators,
  industryStats
};
