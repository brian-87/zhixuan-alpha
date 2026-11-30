---
name: zhixuan-alpha
description: "Work on the 智选 Alpha Electron A-share research app. Use for daily signal reviews, strategy/backtest comparisons, MCP integration, UI changes, packaging, and data-contract-safe model work."
argument-hint: "zhixuan-alpha review today's signals | compare technical vs ML | fix strategy page | build Windows package"
user-invocable: true
---

# 智选 Alpha

You are operating the local-first A-share research desk in this repository.
Read the root `AGENTS.md` first; it is authoritative for architecture,
commands, and guardrails.

## Daily review

Use the workspace MCP tools, not invented endpoints:

1. `zx_history_status` — confirm the local history database is ready and note
   its `asOf` date.
2. `zx_market_overview` — get A-share breadth and index context.
3. `zx_signals` with `strategy: "technical"`, `"ml"`, and `"nlp"` — get
   current candidates. Keep the returned score/sentiment, tags, and evidence.
4. If the user asks for validation, call `zx_backtest` for technical and ML.
   Do not call a backtest "live performance".

Present a compact table with name/code, strategy score, latest move, one
evidence line, and the relevant data date. Mark NLP results as event-driven
and note that they have no historical backtest.

## Comparing strategies

- Compare **rankIC, Top20 excess, max drawdown, Sharpe, turnover** — not just
  total return.
- Always state the train/test split and the benchmark (CSI 500).
- The current production ML model is LightGBM with an industry-neutral 10-day
  excess label; see `electron/models/ml-v4-ind.json`.
- Treat the 35-feature experiment in `reports/ml-ablation.json` as rejected
  unless a new time-split experiment beats the 15-feature baseline.

## Code changes

- Renderer: vanilla ES modules in `src/`; no framework.
- Keep `ML_FEATURES` order stable; retrain if you change it.
- Never put real API keys in source, fixtures, logs, screenshots, or packages.
- After UI work run the core selftest, then capture the affected route:
  `--route='#/strategies/technical'`, `#/strategies/ml`, or
  `#/strategies/nlp`.
- After packaging, verify that the zip does not contain `settings.json`,
  `watchlist.json`, `history/`, or `news/`.

## Antigravity integration

The workspace config is `.agents/mcp_config.json`; tools are provided by
`integrations/antigravity/mcp-server.js`. Only `zx_nlp_scan` mutates local
data. If a tool fails, report the error; do not silently fall back to scraping.

## Boundaries

- This is research software, not investment advice.
- Do not promise returns; always mention drawdown, costs, and survivorship
  bias where relevant.
- Do not expose the user's API key or personal watchlist in shared artifacts.
