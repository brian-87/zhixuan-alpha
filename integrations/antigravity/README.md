# 智选 Alpha × Antigravity

This folder connects the local stock-research app to Google Antigravity via
the Model Context Protocol (MCP). Antigravity can call the app's data and
strategy layer directly instead of scraping the UI.

## What is already configured

- `.agents/mcp_config.example.json` — workspace MCP server template (copy to `.agents/mcp_config.json` with your local paths)
- `AGENTS.md` — project rules Antigravity reads
- `.agents/skills/zhixuan-alpha/SKILL.md` — daily-review / strategy workflow
- `integrations/antigravity/mcp-server.js` — dependency-free stdio MCP server

Antigravity reads workspace customizations from `.agents/` and root
`AGENTS.md` / `GEMINI.md`.

## Open it

Open this folder as an Antigravity workspace:

```bash
open -a Antigravity "/path/to/zhixuan-alpha"
```

Then in the agent panel: **... → MCP Servers → Manage MCP Servers**.
The `zhixuan-alpha` server should appear from `.agents/mcp_config.json`.
If it does not, choose **View raw config** and confirm the JSON is loaded.

## Tools

| Tool | Read-only | Purpose |
| --- | --- | --- |
| `zx_history_status` | yes | Check 800-stock / 3-year local history and latest date |
| `zx_signals` | yes | Current technical / ML / NLP picks |
| `zx_market_overview` | yes | A-share breadth, turnover, index quotes |
| `zx_stock` | yes | Quote + technical metrics for one code |
| `zx_watchlist` | yes | Local watchlist and quotes |
| `zx_backtest` | yes | Technical or ML backtest with app assumptions |
| `zx_news` | yes | Cached announcements/news for one code |
| `zx_nlp_scan` | **no** | Fetch news for top 20–120 stocks and update cache |

The server reads the same userData the desktop app uses:

- macOS: `~/Library/Application Support/ZhiXuanAlpha`
- Windows: `%APPDATA%\ZhiXuanAlpha`

It does **not** read the API key, call an LLM, or place orders. The only
write is the NLP scan cache.

## Test without Antigravity

```bash
node - <<'NODE'
const {spawn}=require('child_process');
const readline=require('readline');
const child=spawn(process.execPath,['integrations/antigravity/mcp-server.js'],{stdio:['pipe','pipe','pipe']});
const rl=readline.createInterface({input:child.stdout});
const send=(o)=>child.stdin.write(JSON.stringify(o)+'\n');
rl.on('line',(line)=>{
  const m=JSON.parse(line);
  if(m.id===1){ send({jsonrpc:'2.0',id:2,method:'tools/list'}); }
  if(m.id===2){ console.log(m.result.tools.map(t=>t.name)); child.kill(); }
});
send({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'cli',version:'1'}}});
NODE
```

## Path note

Copy `.agents/mcp_config.example.json` to `.agents/mcp_config.json` (gitignored) and
fill in the absolute paths to your local `node` binary, `mcp-server.js`, and userData
directory, then reload Antigravity.

For a Windows checkout, use the Windows Node executable and set
`ZHI_XUAN_HOME` to `%APPDATA%\ZhiXuanAlpha`.
