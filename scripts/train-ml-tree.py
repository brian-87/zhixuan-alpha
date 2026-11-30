#!/usr/bin/env python3
"""Train the tree-based ML model (scikit-learn HistGradientBoosting) and export
plain JSON trees for Node inference.

Run in a clean Python 3.11+ venv:
  python3 -m venv .venv
  .venv/bin/pip install pandas scikit-learn numpy
  .venv/bin/python scripts/train-ml-tree.py
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "ml-dataset.csv"
OUT = ROOT / "electron" / "models" / "ml-v2-tree.json"
FEATURES = [
    "ret5", "ret20", "ret60", "rel20", "maTrend", "ma20Slope",
    "breakout20", "breakout60", "volRatio", "rsi", "atrPct",
    "vol20", "obvSlope", "turnover", "amountLog"
]

df = pd.read_csv(DATA)
df["date"] = df["date"].astype(str)
df["target"] = df.groupby("date")["label"].rank(pct=True)
train = df[df["date"] <= "2025-06-30"].copy()
test = df[df["date"] > "2025-06-30"].copy()
if len(train) < 10000 or len(test) < 1000:
    raise SystemExit("not enough rows: train=%d test=%d" % (len(train), len(test)))

X_train = train[FEATURES].to_numpy(np.float32)
y_train = train["target"].to_numpy(np.float64)
model = HistGradientBoostingRegressor(
    max_iter=300,
    learning_rate=0.04,
    max_leaf_nodes=31,
    min_samples_leaf=200,
    l2_regularization=1.0,
    early_stopping=False,
    random_state=42
)
model.fit(X_train, y_train)

X_test = test[FEATURES].to_numpy(np.float32)
test["pred"] = model.predict(X_test)

# Daily RankIC (Spearman) with rank + Pearson, no scipy.
def spearman(a, b):
    ar = a.rank().to_numpy(dtype=float, copy=True)
    br = b.rank().to_numpy(dtype=float, copy=True)
    ar -= ar.mean()
    br -= br.mean()
    denom = np.sqrt((ar * ar).sum() * (br * br).sum())
    return float((ar * br).sum() / denom) if denom > 1e-12 else 0.0

rank_ic = []
for _, group in test.groupby("date"):
    if len(group) < 30:
        continue
    ic = spearman(group["pred"], group["label"])
    if pd.notna(ic):
        rank_ic.append(float(ic))
rank_ic = np.array(rank_ic)
mean_ic = float(rank_ic.mean()) if len(rank_ic) else 0.0
std_ic = float(rank_ic.std(ddof=1)) if len(rank_ic) > 1 else 0.0
icir = float(mean_ic / std_ic) if std_ic > 1e-9 else 0.0

top_returns = []
for _, group in test.groupby("date"):
    if len(group) < 30:
        continue
    ret = float(group.nlargest(20, "pred")["label"].mean())
    top_returns.append(ret)
top_returns = np.array(top_returns)
top_mean = float(top_returns.mean()) if len(top_returns) else 0.0
top_win = float((top_returns > 0).mean()) if len(top_returns) else 0.0
top_annual = float((1 + top_mean) ** (252 / 10) - 1) if len(top_returns) else 0.0

# Export each tree as flat nodes: f=feature, t=threshold, l/r=left/right,
# m=missing-left, v=leaf value. Root is node 0.
def export_tree(predictor):
    nodes = predictor.nodes
    out = []
    for node in nodes:
        if int(node["is_leaf"]):
            out.append({"v": float(node["value"])})
        else:
            out.append({
                "f": int(node["feature_idx"]),
                "t": float(node["num_threshold"]),
                "l": int(node["left"]),
                "r": int(node["right"]),
                "m": int(node["missing_go_to_left"])
            })
    return out

trees = []
for iteration in model._predictors:
    for predictor in iteration:
        trees.append(export_tree(predictor))

baseline = float(np.asarray(model._baseline_prediction).ravel()[0])

# Sanity check: JSON traversal must match sklearn.predict.
def tree_predict(nodes, vector):
    i = 0
    while "v" not in nodes[i]:
        node = nodes[i]
        value = vector[node["f"]]
        if np.isnan(value):
            i = node["l"] if node["m"] else node["r"]
        else:
            i = node["l"] if value <= node["t"] else node["r"]
    return nodes[i]["v"]

manual = np.array([
    baseline + sum(tree_predict(tree, X_test[row]) for tree in trees)
    for row in range(min(10, len(X_test)))
])
sk = model.predict(X_test[:len(manual)])
error = float(np.max(np.abs(manual - sk)))
if error > 1e-4:
    raise SystemExit("tree export mismatch: max error %g" % error)

metrics = {
    "algorithm": "hist_gbdt",
    "modelType": "tree",
    "trees": len(trees),
    "maxIter": 300,
    "learningRate": 0.04,
    "maxLeafNodes": 31,
    "trainSamples": int(len(train)),
    "testSamples": int(len(test)),
    "trainStart": str(train["date"].min()),
    "trainEnd": str(train["date"].max()),
    "testStart": str(test["date"].min()),
    "testEnd": str(test["date"].max()),
    "dateCount": int(len(rank_ic)),
    "rankIC": round(mean_ic, 4),
    "rankICStd": round(std_ic, 4),
    "icir": round(icir, 3),
    "top20MeanExcess": round(top_mean * 100, 4),
    "top20WinRate": round(top_win * 100, 2),
    "top20AnnualizedApprox": round(top_annual * 100, 2)
}
model_json = {
    "version": 2,
    "algorithm": "hist_gbdt",
    "modelType": "tree",
    "features": FEATURES,
    "baseline": baseline,
    "trees": trees,
    "metrics": metrics,
    "trainedAt": pd.Timestamp.now().isoformat()
}
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(model_json, ensure_ascii=False), encoding="utf8")
print(json.dumps(metrics, ensure_ascii=False, indent=2))
print("export max error", error)
print("model", OUT, "KB", round(OUT.stat().st_size / 1024, 1))
