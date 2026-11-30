#!/usr/bin/env python3
"""Feature / label / model ablation for the ML strategy.

Compares:
  - 15 base features vs 35 expanded features
  - raw 10-day excess label vs industry-neutral 10-day excess label
  - Ridge regression vs LightGBM
  - rank-average ensemble

Train:   <= 2025-03-31
Valid:   2025-04-01 .. 2025-06-30
Test:    >= 2025-07-01

Selection should use validation; test is reported once for the final comparison.
"""
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "ml-dataset-v2.csv"
OUT = ROOT / "reports" / "ml-ablation.json"

BASE15 = [
    'ret5', 'ret20', 'ret60', 'rel20', 'maTrend', 'ma20Slope',
    'breakout20', 'breakout60', 'volRatio', 'rsi', 'atrPct',
    'vol20', 'obvSlope', 'turnover', 'amountLog'
]

df = pd.read_csv(DATA)
df['date'] = df['date'].astype(str)
df['industry'] = df['industry'].fillna('未分类').astype(str)
df = df[np.isfinite(df['label'])].copy()
df['label'] = df['label'].clip(df['label'].quantile(0.01), df['label'].quantile(0.99))

# Industry-neutral label: subtract the same-date/same-industry median.
df['label_ind'] = df['label'] - df.groupby(['date', 'industry'])['label'].transform('median')
df['label_ind'] = df['label_ind'].clip(df['label_ind'].quantile(0.01), df['label_ind'].quantile(0.99))

train = df[df['date'] <= '2025-03-31'].copy()
valid = df[(df['date'] >= '2025-04-01') & (df['date'] <= '2025-06-30')].copy()
test = df[df['date'] >= '2025-07-01'].copy()
print('sizes train/valid/test', len(train), len(valid), len(test))

ALL_FEATURES = [c for c in df.columns if c not in ('date', 'code', 'industry', 'label', 'label_ind')]
print('features', len(ALL_FEATURES))

def spearman(a, b):
    ar = a.rank().to_numpy(dtype=float, copy=True)
    br = b.rank().to_numpy(dtype=float, copy=True)
    ar -= ar.mean()
    br -= br.mean()
    denom = np.sqrt((ar * ar).sum() * (br * br).sum())
    return float((ar * br).sum() / denom) if denom > 1e-12 else 0.0

def evaluate(frame, pred, raw_label='label'):
    frame = frame.copy()
    frame['pred'] = pred
    ics = []
    top = []
    for _, group in frame.groupby('date'):
        if len(group) < 30:
            continue
        ic = spearman(group['pred'], group[raw_label])
        if pd.notna(ic):
            ics.append(float(ic))
        top.append(float(group.nlargest(20, 'pred')[raw_label].mean()))
    ics = np.array(ics)
    top = np.array(top)
    return {
        'rankIC': round(float(ics.mean()), 4) if len(ics) else 0,
        'icir': round(float(ics.mean() / ics.std(ddof=1)), 3) if len(ics) > 1 and ics.std(ddof=1) > 1e-9 else 0,
        'top20MeanExcess': round(float(top.mean() * 100), 4) if len(top) else 0,
        'top20WinRate': round(float((top > 0).mean() * 100), 2) if len(top) else 0,
        'dateCount': int(len(ics))
    }

def ridge_fit_predict(Xtr, ytr, Xva, Xte, alpha=20.0):
    mean = Xtr.mean(axis=0)
    std = Xtr.std(axis=0)
    std[std < 1e-9] = 1.0
    Xtr = np.clip((Xtr - mean) / std, -8, 8)
    Xva = np.clip((Xva - mean) / std, -8, 8)
    Xte = np.clip((Xte - mean) / std, -8, 8)
    Xtr = np.column_stack([np.ones(len(Xtr)), Xtr])
    Xva = np.column_stack([np.ones(len(Xva)), Xva])
    Xte = np.column_stack([np.ones(len(Xte)), Xte])
    reg = np.eye(Xtr.shape[1]) * alpha
    reg[0, 0] = 0
    coef = np.linalg.solve(Xtr.T @ Xtr + reg, Xtr.T @ ytr)
    return Xva @ coef, Xte @ coef

def lgb_fit_predict(Xtr, ytr, Xva, Xte):
    params = {
        'objective': 'regression',
        'metric': 'rmse',
        'learning_rate': 0.03,
        'num_leaves': 15,
        'min_data_in_leaf': 500,
        'feature_fraction': 0.8,
        'bagging_fraction': 0.8,
        'bagging_freq': 1,
        'lambda_l2': 5.0,
        'verbosity': -1,
        'seed': 42,
        'num_threads': 4
    }
    ds = lgb.Dataset(Xtr, label=ytr)
    model = lgb.train(params, ds, num_boost_round=100)
    return model.predict(Xva), model.predict(Xte)

configs = []
predictions = {}
for feature_name, features in [('base15', BASE15), ('expanded35', ALL_FEATURES)]:
    for label_name, label_col in [('raw', 'label'), ('industry_neutral', 'label_ind')]:
        Xtr = train[features].to_numpy(np.float32)
        ytr = train[label_col].to_numpy(np.float64)
        Xva = valid[features].to_numpy(np.float32)
        Xte = test[features].to_numpy(np.float32)
        print('running', feature_name, label_name, len(features))
        rv, rt = ridge_fit_predict(Xtr, ytr, Xva, Xte)
        lv, lt = lgb_fit_predict(Xtr, ytr, Xva, Xte)
        for model_name, pv, pt in [('ridge', rv, rt), ('lightgbm', lv, lt)]:
            entry = {
                'features': feature_name,
                'featureCount': len(features),
                'label': label_name,
                'model': model_name,
                'valid': evaluate(valid, pv),
                'test': evaluate(test, pt)
            }
            configs.append(entry)
            predictions[(feature_name, label_name, model_name)] = (pv, pt)

# Simple rank-average ensemble for each feature/label pair.
for feature_name in ('base15', 'expanded35'):
    for label_name in ('raw', 'industry_neutral'):
        rv, rt = predictions[(feature_name, label_name, 'ridge')]
        lv, lt = predictions[(feature_name, label_name, 'lightgbm')]
        valid_rank = pd.Series(rv).groupby(valid['date'].to_numpy()).rank(pct=True).to_numpy()
        test_rank = pd.Series(rt).groupby(test['date'].to_numpy()).rank(pct=True).to_numpy()
        valid_lgb = pd.Series(lv).groupby(valid['date'].to_numpy()).rank(pct=True).to_numpy()
        test_lgb = pd.Series(lt).groupby(test['date'].to_numpy()).rank(pct=True).to_numpy()
        configs.append({
            'features': feature_name,
            'featureCount': len(BASE15) if feature_name == 'base15' else len(ALL_FEATURES),
            'label': label_name,
            'model': 'ensemble',
            'valid': evaluate(valid, valid_rank * 0.5 + valid_lgb * 0.5),
            'test': evaluate(test, test_rank * 0.5 + test_lgb * 0.5)
        })

# Print a compact table sorted by validation top20.
configs.sort(key=lambda x: (x['valid']['top20MeanExcess'], x['valid']['rankIC']), reverse=True)
for c in configs:
    print('%-12s %-17s %-8s valid IC %.4f top %.3f%% win %.1f%% | test IC %.4f top %.3f%% win %.1f%%' % (
        c['features'], c['label'], c['model'],
        c['valid']['rankIC'], c['valid']['top20MeanExcess'], c['valid']['top20WinRate'],
        c['test']['rankIC'], c['test']['top20MeanExcess'], c['test']['top20WinRate']
    ))

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps({'configs': configs, 'data': {
    'trainSamples': len(train), 'validSamples': len(valid), 'testSamples': len(test),
    'featureCountExpanded': len(ALL_FEATURES)
}}, ensure_ascii=False, indent=2), encoding='utf8')
print('report', OUT)
