'use strict';

// The feature order is part of the model contract. Do not reorder without
// retraining and re-exporting the model.
const ML_FEATURES = [
  'ret5',
  'ret20',
  'ret60',
  'rel20',
  'maTrend',
  'ma20Slope',
  'breakout20',
  'breakout60',
  'volRatio',
  'rsi',
  'atrPct',
  'vol20',
  'obvSlope',
  'turnover',
  'amountLog'
];

function mlFeatureVector(raw) {
  return [
    raw.ret5,
    raw.ret20,
    raw.ret60,
    raw.rel20,
    raw.maTrend,
    raw.ma20Slope,
    raw.breakout20,
    raw.breakout60,
    raw.volRatio,
    raw.rsi,
    raw.atrPct,
    raw.vol20,
    raw.obvSlope,
    raw.turnover,
    Math.log10(Math.max(1, raw.amount))
  ];
}

const ML_FEATURES_V2 = [
  ...ML_FEATURES,
  'ret1',
  'ret3',
  'ret10',
  'ret120',
  'ma60Slope',
  'rsi6',
  'macdDif',
  'pos120',
  'drawdown120',
  'downsideVol20',
  'skew20',
  'volRatio20',
  'turnover5',
  'turnover20',
  'turnoverAccel',
  'obvSlope20',
  'gap',
  'intraday',
  'limitUp20',
  'upDays20'
];

function mlFeatureVectorV2(raw) {
  return [
    ...mlFeatureVector(raw),
    raw.ret1,
    raw.ret3,
    raw.ret10,
    raw.ret120,
    raw.ma60Slope,
    raw.rsi6,
    raw.macdDif,
    raw.pos120,
    raw.drawdown120,
    raw.downsideVol20,
    raw.skew20,
    raw.volRatio20,
    raw.turnover5,
    raw.turnover20,
    raw.turnoverAccel,
    raw.obvSlope20,
    raw.gap,
    raw.intraday,
    raw.limitUp20,
    raw.upDays20
  ];
}

module.exports = { ML_FEATURES, ML_FEATURES_V2, mlFeatureVector, mlFeatureVectorV2 };
