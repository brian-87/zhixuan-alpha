#!/usr/bin/env python3
"""Train LightGBM with raw vs industry-neutral 10-day excess labels.

Same base 15 features, same train/test split, same tree parameters. This
isolates the effect of industry-neutral labels from feature expansion.
"""
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'data' / 'ml-dataset-v2.csv'
OUTDIR = ROOT / 'electron' / 'models'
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
df['label_ind'] = df['label'] - df.groupby(['date', 'industry'])['label'].transform('median')
df['label_ind'] = df['label_ind'].clip(df['label_ind'].quantile(0.01), df['label_ind'].quantile(0.99))

train = df[df['date'] <= '2025-06-30'].copy()
test = df[df['date'] > '2025-06-30'].copy()
print('train/test', len(train), len(test))

def spearman(a, b):
    ar = a.rank().to_numpy(dtype=float, copy=True)
    br = b.rank().to_numpy(dtype=float, copy=True)
    ar -= ar.mean()
    br -= br.mean()
    denom = np.sqrt((ar * ar).sum() * (br * br).sum())
    return float((ar * br).sum() / denom) if denom > 1e-12 else 0.0

def evaluate(pred):
    frame = test.copy()
    frame['pred'] = pred
    ics = []
    tops = []
    for _, group in frame.groupby('date'):
        if len(group) < 30:
            continue
        ics.append(spearman(group['pred'], group['label']))
        tops.append(float(group.nlargest(20, 'pred')['label'].mean()))
    ics = np.array(ics)
    tops = np.array(tops)
    return {
        'rankIC': round(float(ics.mean()), 4),
        'icir': round(float(ics.mean() / ics.std(ddof=1)), 3),
        'top20MeanExcess': round(float(tops.mean() * 100), 4),
        'top20WinRate': round(float((tops > 0).mean() * 100), 2),
        'dateCount': int(len(ics))
    }

def export_tree(predictor):
    nodes = []
    def walk(node):
        idx = len(nodes)
        nodes.append(None)
        if 'leaf_value' in node and 'split_feature' not in node:
            nodes[idx] = {'v': float(node['leaf_value'])}
            return idx
        nodes[idx] = {
            'f': int(node['split_feature']),
            't': float(node['threshold']),
            'l': None,
            'r': None,
            'm': 1 if node.get('default_left', False) else 0
        }
        nodes[idx]['l'] = walk(node['left_child'])
        nodes[idx]['r'] = walk(node['right_child'])
        return idx
    walk(predictor['tree_structure'])
    return nodes

def tree_predict(nodes, vector):
    i = 0
    while 'v' not in nodes[i]:
        node = nodes[i]
        value = vector[node['f']]
        if np.isnan(value):
            i = node['l'] if node['m'] else node['r']
        else:
            i = node['l'] if value <= node['t'] else node['r']
    return nodes[i]['v']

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
    'seed': 42
}

results = []
for label_name, label_col in [('raw', 'label'), ('industry_neutral', 'label_ind')]:
    dtrain = lgb.Dataset(train[BASE15], label=train[label_col], feature_name=BASE15)
    booster = lgb.train(params, dtrain, num_boost_round=100)
    pred = booster.predict(test[BASE15])
    metrics = evaluate(pred)
    dump = booster.dump_model()
    trees = [export_tree(info) for info in dump['tree_info']]
    manual = np.array([
        sum(tree_predict(tree, test[BASE15].to_numpy(np.float64)[row]) for tree in trees)
        for row in range(10)
    ])
    sk = booster.predict(test[BASE15])[:10]
    err = float(np.max(np.abs(manual - sk)))
    model = {
        'version': 4,
        'algorithm': 'lightgbm',
        'modelType': 'tree',
        'features': BASE15,
        'baseline': 0.0,
        'trees': trees,
        'metrics': {
            'algorithm': 'lightgbm',
            'modelType': 'tree',
            'label': label_name,
            'trees': len(trees),
            'learningRate': params['learning_rate'],
            'numLeaves': params['num_leaves'],
            'trainSamples': int(len(train)),
            'testSamples': int(len(test)),
            'trainStart': str(train['date'].min()),
            'trainEnd': str(train['date'].max()),
            'testStart': str(test['date'].min()),
            'testEnd': str(test['date'].max()),
            **metrics
        },
        'trainedAt': pd.Timestamp.now().isoformat()
    }
    out = OUTDIR / ('ml-v3-' + ('ind' if label_name == 'industry_neutral' else 'raw') + '.json')
    out.write_text(json.dumps(model, ensure_ascii=False), encoding='utf8')
    print(label_name, metrics, 'export_err', err, 'file', out, 'KB', round(out.stat().st_size / 1024, 1))
    results.append({'label': label_name, 'metrics': metrics, 'file': str(out)})

(OUTDIR / 'ml-v3-compare.json').write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf8')
