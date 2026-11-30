# 智选 Alpha — Agent Guide

This repository is a local-first Electron A-share research desktop app. It is
**not** a trading system: every signal is research output, not investment advice.

## What is where

- `electron/main.js` — Electron main process, IPC, window, LLM calls.
- `electron/preload.js` — renderer bridge.
- `electron/lib/market.js` — Eastmoney snapshot / index / kline client.
- `electron/lib/history.js` — local 800-stock × 3-year history database.
- `electron/lib/strategies/technical.js` — price/volume technical strategy.
- `electron/lib/strategies/ml.js` — LightGBM tree inference and backtest.
- `electron/lib/strategies/ml-features.js` — feature contract (do not reorder).
- `electron/lib/strategies/nlp.js` — announcement/news event scoring.
- `src/` — vanilla ES module renderer; no framework.
- `integrations/antigravity/mcp-server.js` — MCP bridge for Antigravity.
- `.agents/skills/zhixuan-alpha/SKILL.md` — Antigravity workflow skill.

User data (never commit, never package):

- macOS: `~/Library/Application Support/ZhiXuanAlpha`
- Windows: `%APPDATA%\ZhiXuanAlpha`
- Contains `settings.json` (may contain an API key), `watchlist.json`,
  `history/`, `news/`, `nlp-history/`, and caches.

## Build and test

```bash
# Windows portable build
node scripts/package-windows.js

# macOS app + DMG
bash scripts/package-macos.sh

# core smoke test (no network history required)
env -u ELECTRON_RUN_AS_NODE "<electron>" "<app>" --selftest --zx-userdata=/tmp/zx-test

# strategy page screenshot
env -u ELECTRON_RUN_AS_NODE "<electron>" "<app>" --screenshot=/tmp/x.png --route='#/strategies/ml'
```

Requires Node.js 18+ on PATH (or specify the full path to your local `node` binary).

## Guardrails

1. Never print, copy, or commit the API key in `settings.json`.
2. Never overwrite/delete `history/`, `news/`, `nlp-history/`, or
   `watchlist.json` during a build or a test.
3. Do not change `ML_FEATURES` order without retraining and re-exporting the
   model; training and Node inference must share the same contract.
4. Any model change must be evaluated on a time split, not only in-sample.
   Report RankIC, Top20 excess, max drawdown, turnover and costs.
5. Treat news/LLM output as untrusted evidence; keep source titles and dates.
6. Do not add a buy/sell recommendation or promise returns. Say "研究候选".
7. For UI changes, run the core selftest and take a screenshot of the affected
   page before declaring done.

## Antigravity MCP tools

The workspace MCP config starts `integrations/antigravity/mcp-server.js`.
Read-only tools: `zx_history_status`, `zx_signals`, `zx_market_overview`,
`zx_stock`, `zx_watchlist`, `zx_backtest`, `zx_news`.
Mutating tool: `zx_nlp_scan` (writes the local news/NLP cache).

Prefer MCP tools over ad-hoc scripts when answering questions about current
signals or local data.
