#!/usr/bin/env python3
"""Train a transparent linear ML baseline on the local feature matrix.

This is intentionally a small, reproducible model rather than a black box:
- cross-sectional rank target
- standardized features
- ridge regression (closed form)
- strict time split; no random shuffle
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "ml-dataset.csv"
OUT = ROOT / "electron" / "models" / "ml-v1.json"
FEATURES = [
    "ret5", "ret20", "ret60", "rel20", "maTrend", "ma20Slope",
    "breakout20", "breakout60", "volRatio", "rsi", "atrPct",
    "vol20", "obvSlope", "turnover", "amountLog"
]

df = pd.read_csv(DATA)
df["date"] = df["date"].astype(str)
df = df[df["label"].notna()].copy()
df["target"] = df.groupby("date")["label"].rank(pct=True)
train = df[df["date"] <= "2025-06-30"].copy()
test = df[df["date"] > "2025-06-30"].copy()
if len(train) < 10000 or len(test) < 1000:
    raise SystemExit("not enough rows: train=%d test=%d" % (len(train), len(test)))

X_train = train[FEATURES].to_numpy(dtype=np.float64)
y_train = train["target"].to_numpy(dtype=np.float64)
mean = X_train.mean(axis=0)
std = X_train.std(axis=0)
std[std < 1e-8] = 1.0
X_train = np.clip((X_train - mean) / std, -8, 8)
y_mean = y_train.mean()
y_train = y_train - y_mean

alpha = 8.0
A = X_train.T @ X_train + alpha * np.eye(X_train.shape[1])
b = X_train.T @ y_train
coef = np.linalg.solve(A, b)

X_test = np.clip((test[FEATURES].to_numpy(dtype=np.float64) - mean) / std, -8, 8)
test["pred"] = X_test @ coef + y_mean

# Daily RankIC (Spearman) implemented with rank + Pearson, no scipy dependency.
def spearman(a, b):
    ar = a.rank().to_numpy(dtype=float)
    br = b.rank().to_numpy(dtype=float)
    ar = ar - ar.mean()
    br = br - br.mean()
    denom = np.sqrt((ar * ar).sum() * (br * br).sum())
    return float((ar * br).sum() / denom) if denom > 1e-12 else 0.0

rank_ic = []
for date, group in test.groupby("date"):
    if len(group) < 30:
        continue
    ic = spearman(group["pred"], group["label"])
    if pd.notna(ic):
        rank_ic.append(float(ic))
rank_ic = np.array(rank_ic)
mean_ic = float(rank_ic.mean()) if len(rank_ic) else 0.0
std_ic = float(rank_ic.std(ddof=1)) if len(rank_ic) > 1 else 0.0
icir = float(mean_ic / std_ic) if std_ic > 1e-9 else 0.0

# Long-only top-20 per rebalance date, 10-day forward excess.
top_returns = []
top_wins = 0
for date, group in test.groupby("date"):
    if len(group) < 30:
        continue
    top = group.nlargest(20, "pred")
    ret = float(top["label"].mean())
    top_returns.append(ret)
    if ret > 0:
        top_wins += 1
top_returns = np.array(top_returns)
top_mean = float(top_returns.mean()) if len(top_returns) else 0.0
top_win = float(top_wins / len(top_returns)) if len(top_returns) else 0.0
# 10 trading-day returns compounded approximately; annualization is a guide only.
top_annual = float((1 + top_mean) ** (252 / 10) - 1) if len(top_returns) else 0.0

metrics = {
    "algorithm": "ridge",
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

model = {
    "version": 1,
    "features": FEATURES,
    "mean": mean.tolist(),
    "std": std.tolist(),
    "coef": coef.tolist(),
    "intercept": float(y_mean),
    "metrics": metrics,
    "trainedAt": pd.Timestamp.now().isoformat()
}
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(model, ensure_ascii=False), encoding="utf8")
print(json.dumps(metrics, ensure_ascii=False, indent=2))
print("model", OUT, "KB", round(OUT.stat().st_size / 1024, 1))
