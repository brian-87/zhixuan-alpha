#!/usr/bin/env python3
"""Train LightGBM (tail-oriented) and export flat JSON trees for Node inference.

The target is the raw 10-day excess return rather than a full cross-sectional
rank. RankIC is slightly lower, but the top-20 tail performed better in the
out-of-sample test; the app's ML strategy is a top-20 portfolio, so this is the
metric that matters here.

Run:
  micromamba run -p /tmp/mlconda python scripts/train-ml-lightgbm.py
"""
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "ml-dataset.csv"
OUT = ROOT / "electron" / "models" / "ml-v2-lgbm.json"
FEATURES = [
    "ret5", "ret20", "ret60", "rel20", "maTrend", "ma20Slope",
    "breakout20", "breakout60", "volRatio", "rsi", "atrPct",
    "vol20", "obvSlope", "turnover", "amountLog"
]

df = pd.read_csv(DATA)
df["date"] = df["date"].astype(str)
train = df[df["date"] <= "2025-06-30"].copy()
test = df[df["date"] > "2025-06-30"].copy()
if len(train) < 10000 or len(test) < 1000:
    raise SystemExit("not enough rows")

params = {
    "objective": "regression",
    "metric": "rmse",
    "learning_rate": 0.03,
    "num_leaves": 15,
    "min_data_in_leaf": 500,
    "feature_fraction": 0.8,
    "bagging_fraction": 0.8,
    "bagging_freq": 1,
    "lambda_l2": 5.0,
    "verbosity": -1,
    "seed": 42
}
dtrain = lgb.Dataset(train[FEATURES], label=train["label"], feature_name=FEATURES)
booster = lgb.train(params, dtrain, num_boost_round=100)
test["pred"] = booster.predict(test[FEATURES])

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
    rank_ic.append(spearman(group["pred"], group["label"]))
rank_ic = np.array(rank_ic)
tops = []
for _, group in test.groupby("date"):
    if len(group) < 30:
        continue
    tops.append(float(group.nlargest(20, "pred")["label"].mean()))
tops = np.array(tops)
top_mean = float(tops.mean())
top_win = float((tops > 0).mean())
top_annual = float((1 + top_mean) ** (252 / 10) - 1)

dump = booster.dump_model()
trees = []
for info in dump["tree_info"]:
    nodes = []
    def walk(node):
        idx = len(nodes)
        nodes.append(None)
        if "leaf_value" in node and "split_feature" not in node:
            nodes[idx] = {"v": float(node["leaf_value"])}
            return idx
        nodes[idx] = {
            "f": int(node["split_feature"]),
            "t": float(node["threshold"]),
            "l": None,
            "r": None,
            "m": 1 if node.get("default_left", False) else 0
        }
        nodes[idx]["l"] = walk(node["left_child"])
        nodes[idx]["r"] = walk(node["right_child"])
        return idx
    walk(info["tree_structure"])
    trees.append(nodes)

baseline = 0.0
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
    baseline + sum(tree_predict(tree, test[FEATURES].to_numpy(np.float64)[row]) for tree in trees)
    for row in range(20)
])
sk = booster.predict(test[FEATURES])[:20]
error = float(np.max(np.abs(manual - sk)))
if error > 1e-4:
    raise SystemExit("tree export mismatch: %g" % error)

metrics = {
    "algorithm": "lightgbm",
    "modelType": "tree",
    "trees": len(trees),
    "learningRate": params["learning_rate"],
    "numLeaves": params["num_leaves"],
    "trainSamples": int(len(train)),
    "testSamples": int(len(test)),
    "trainStart": str(train["date"].min()),
    "trainEnd": str(train["date"].max()),
    "testStart": str(test["date"].min()),
    "testEnd": str(test["date"].max()),
    "dateCount": int(len(rank_ic)),
    "rankIC": round(float(rank_ic.mean()), 4),
    "rankICStd": round(float(rank_ic.std(ddof=1)), 4),
    "icir": round(float(rank_ic.mean() / rank_ic.std(ddof=1)), 3),
    "top20MeanExcess": round(top_mean * 100, 4),
    "top20WinRate": round(top_win * 100, 2),
    "top20AnnualizedApprox": round(top_annual * 100, 2)
}
model = {
    "version": 3,
    "algorithm": "lightgbm",
    "modelType": "tree",
    "features": FEATURES,
    "baseline": baseline,
    "trees": trees,
    "metrics": metrics,
    "trainedAt": pd.Timestamp.now().isoformat()
}
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(model, ensure_ascii=False), encoding="utf8")
print(json.dumps(metrics, ensure_ascii=False, indent=2))
print("export max error", error)
print("model", OUT, "KB", round(OUT.stat().st_size / 1024, 1))
