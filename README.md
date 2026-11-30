# 智选 Alpha · macOS / Windows 桌面版

把 A 股全市场扫描、六因子 AI 评分、个股技术研判、交易计划与可选的大模型深度分析，做成一个支持 macOS（Apple Silicon / Intel）与 Windows 11 的本地量化研究桌面应用。

![市场概览](assets/screenshot-dashboard.png)

![AI 选股](assets/screenshot-screener.png)

![个股研判](assets/screenshot-detail.png)

![策略中心 · 量价技术](assets/screenshot-strategies.png)

![策略中心 · 机器学习](assets/screenshot-ml.png)

![策略中心 · NLP 舆情](assets/screenshot-nlp.png)

## Antigravity 对接

项目已内置 Antigravity 工作区配置：

- `.agents/mcp_config.json`：启动本地 MCP server，向 Antigravity 提供信号、行情、回测、自选、新闻工具
- `AGENTS.md`：项目规则和构建约束
- `.agents/skills/zhixuan-alpha/SKILL.md`：每日复盘 / 策略比较 / 改代码的工作流

MCP server 不调用大模型、不读取 API Key，只有 `zx_nlp_scan` 会写入本地新闻缓存。

在 Antigravity 中打开本目录，然后在 Agent 面板的 **MCP Servers → Manage MCP Servers** 里确认 `zhixuan-alpha` 已加载。详细说明见 [integrations/antigravity/README.md](integrations/antigravity/README.md)。

## 直接运行（推荐）

1. 解压 [dist/ZhiXuanAlpha-Windows-x64.zip](dist/ZhiXuanAlpha-Windows-x64.zip)。
2. 进入解压后的文件夹，双击 `ZhiXuanAlpha.exe`。
3. 首次打开会扫描沪深京约 5,500 只 A 股（约 1–3 秒），之后使用本地缓存并在盘中自动刷新。

Windows 11 首次运行若提示「Windows 已保护你的电脑」：

> 点击「更多信息」→「仍要运行」。

本版本是本地 ad-hoc / 未签名构建，没有购买商业代码签名证书。请只从本机项目目录获取该文件。

也可以直接运行未压缩的便携目录：

```
dist/ZhiXuanAlpha-win32-x64/ZhiXuanAlpha.exe
```

## macOS 适配与构建

- **原生窗口与体验**：`hiddenInset` 无边框毛玻璃标题栏（`vibrancy: under-window`）、全屏自动收起红绿灯预留空间、原生深色模式、Dock 图标、关于面板与中文顶部菜单栏（含 `⌘,` 设置、`⌘K` 搜索、`⌘R` 刷新、`⌘1`–`⌘5` 视图切换）。
- **小屏自适应**：自动按 MacBook 屏幕可用工作区限制默认窗口尺寸，避免 13"/14" 屏幕溢出。
- **APFS 大小写兼容**：行情缓存独立存放于 `~/Library/Application Support/ZhiXuanAlpha/market-cache`，避开 Chromium 的 `Cache/` 目录。
- **本地构建 `.app` + `.dmg`**：

```bash
npm run pack:mac        # 自动匹配当前 Mac 架构（arm64 / x64）
npm run pack:mac:arm64  # Apple Silicon
npm run pack:mac:x64    # Intel Mac
```

构建产物：

```text
dist/智选 Alpha.app               原生 macOS 应用（已 ad-hoc 签名）
dist/ZhiXuanAlpha-macOS-arm64.dmg 拖拽安装镜像（含 Applications 快捷方式）
```

> 首次打开若 macOS 提示「无法验证开发者」，可在「系统设置 → 隐私与安全性」点击「仍要打开」，或右键 `.app` 选择「打开」。

## Windows 适配点

- **Windows 11 原生窗口**：隐藏系统标题栏，但保留原生最小化 / 最大化 / 关闭按钮（`titleBarOverlay`），深色按钮与界面一致。
- **窗口自适应**：默认尺寸根据 Windows 工作区计算，避免 1366 / 1440 宽屏笔记本上超出屏幕。
- **Segoe UI 字体**：Windows 优先使用 Segoe UI Variable / Microsoft YaHei UI；macOS 保留 SF Pro / PingFang。
- **快捷键**：搜索框与导航使用 `Ctrl+K` / `Ctrl+1` 等 Windows 习惯写法，而不是 `⌘`。
- **任务栏**：设置 `AppUserModelID`，窗口与任务栏使用应用图标。
- **无系统菜单栏**：Windows 下不显示额外菜单栏，功能都在页面内；开发模式可按 `F12` 打开 DevTools。
- **数据目录**：`%APPDATA%\ZhiXuanAlpha`（自选、设置、行情缓存与历史库）。

## 功能

- **市场概览**：上证 / 深证 / 创业板 / 科创 50 / 恒生 / 美股指数，涨跌家数、涨停跌停、成交额、行业热度，以及基于市场广度与指数 20 日趋势的「AI 市场雷达」。
- **AI 今日精选**：全市场六因子评分后，过滤 ST、次新、涨停、低流动性与北交所标的，并做行业分散，给出每日 10 只研究候选。
- **AI 选股**：按板块、行业、PE、市值、60 日动量、AI 评分实时过滤；支持排序与分页。
- **个股研判**：前复权日 K、MA5/20/60、成交量、AI 综合分、六维雷达、财务指标、52 周位置、支撑压力、AI 研判摘要、风险清单与结构化交易计划（买入区间 / 止损 / 目标 / 盈亏比 / 参考仓位）。
- **我的自选**：本地持久化，评分随行情刷新。
- **大模型深度研判（可选）**：支持 DeepSeek 或任意 OpenAI 兼容接口，生成 500–750 字研究简报。未配置 Key 时，本地六因子分析仍可完整使用。
- **三种风格**：稳健 / 均衡 / 进取，对应不同因子权重。
- **策略中心**：侧栏展开后分三个独立页面（量价技术 / 机器学习 / NLP 舆情），各自有独立的信号列表和回测/说明，不混在同一屏。
  - **量价技术**：动量、趋势、相对强度、量能、突破、风险六维横截面评分；配套 800 只 × 3 年历史库与可复现回测（T+1、开盘成交、双边 0.15% 成本、涨跌停近似过滤）。
  - **机器学习**：15 个价量特征 + LightGBM 树模型（100 棵浅树），按时间切分训练/测试，样本外 RankIC、ICIR、Top20 超额与回测。
  - **NLP 舆情**：东方财富公告 + 资讯，本地事件/情感规则评分；配置 API Key 后可对候选股做一次批量 LLM 精评，保留原文证据。

### ML / NLP 说明

- 当前 ML 是 **LightGBM 树模型**（100 棵浅树）；生产模型文件 `electron/models/ml-v4-ind.json`，Node 直接推理，Windows 端不依赖 Python。Ridge 和旧版 LightGBM 保留为回退/对照。
- 训练目标从 10 日原始超额改为 **10 日行业中性超额**：先减去同日同行业的中位收益，减少银行、半导体等行业整体涨跌对排序的干扰。
- 样本外 RankIC 0.0405、ICIR 0.243、Top20 10 日平均超额 2.06%、胜率 63.5%。Top20 收益比旧模型高，但胜率略低，说明它更集中押注少数强信号。
- 样本外回测：累计 **+107.80%**、年化 71.96%、最大回撤 **-36.59%**、Sharpe 1.55、胜率 70.6%。回撤仍不小，卡片中展示，不隐藏。
- 特征扩展实验（15 → 35 个价量特征）没有跑赢 15 个基线特征，因此生产模型只采用 **15 特征 + 行业中性标签**。实验记录在 `reports/ml-ablation.json`。
- 训练数据只使用价量特征，避免当前财务数据造成未来函数；训练区间 2023-10 → 2025-06，样本外测试 2025-07 → 2026-11。
- NLP 本地规则评分可离线跑；「LLM 精评」使用设置里的大模型 Key，一次最多评估 Top 10，结果保留摘要与风险，不直接下单。
- 每次 NLP 扫描会把 Top 50 快照写入 `userData/nlp-history/YYYY-MM-DD.json`，用于后续事件研究。
- NLP 目前没有历史新闻归档，因此**不做历史回测**；建议持续积累每日舆情再做事件研究。
- 重新训练当前 ML：

```bash
node scripts/build-ml-dataset.js
node scripts/build-industry-map.js
python3 scripts/train-ml-lgbm-ind-base.py
```

需要 lightgbm 环境；脚本会同时导出原始标签和行业中性标签两个模型，生产使用 `ml-v4-ind.json`。

特征消融实验（15 vs 35 特征、Ridge vs LightGBM、原始 vs 行业中性标签）：

```bash
node scripts/build-ml-dataset-v2.js
python3 scripts/experiment-ml-v2.py
```

模型会写入 `electron/models/`。训练集约 51 万行，CSV 约 84 MB，脚本生成后可删除。

### 策略中心怎么用

首次进入「策略中心」需要点击「开始构建」：

- 股票池：成交额前 800 只（过滤 ST、北交所、次新、低流动性）
- 历史：约 3 年日线，约 50 MB
- 预计：1–3 分钟
- 存放：`%APPDATA%\ZhiXuanAlpha\history`（Windows）/ `~/Library/Application Support/ZhiXuanAlpha/history`（macOS）

构建完成后会显示当日技术信号、六维因子和回测净值。回测使用当前股票池，存在幸存者偏差；涨跌停与滑点为近似模拟，结果仅供研究。

## 大模型配置

1. 点击左下角「设置与模型」。
2. 填写 Base URL、模型名称与 API Key。
   - DeepSeek：`https://api.deepseek.com` + `deepseek-chat`
   - OpenAI：`https://api.openai.com/v1` + 例如 `gpt-4o-mini`
3. 点「测试连接」，保存后在个股页使用「生成深度研判」。

API Key 只保存在本机：

```
%APPDATA%\ZhiXuanAlpha\settings.json
```

为明文存储，请勿在共享电脑保存长期 Key。

## 从源码构建

要求：Windows 10/11 64 位、Node.js 18+。

最简单的方式：双击 `build-windows.bat`。

或手动：

```bat
npm install
npm run pack:win
```

构建脚本会下载 Electron Windows 运行时（约 110 MB），输出：

```
dist/ZhiXuanAlpha-win32-x64/      便携目录
dist/ZhiXuanAlpha-Windows-x64.zip 压缩包
```

在 macOS / Linux 上也可以交叉构建同一个 Windows 便携包：

```bash
node scripts/package-windows.js
```

ARM64 Windows（如 Surface Pro X / Snapdragon X）：

```bat
npm run pack:win:arm64
```

## 评分方法

对全市场股票逐项计算百分位排名，再按风格加权：

| 因子 | 主要输入 | 说明 |
| --- | --- | --- |
| 趋势 | 60 日涨跌、年初至今、当日涨跌 | 衡量相对强势 |
| 估值 | PE、PB | 负 PE / 极端低 PE 会被降权 |
| 质量 | ROE、营收/净利增速、毛利率、负债率 | 极端利润增速会被视为一次性损益降权 |
| 资金 | 主力净流入 / 流通市值、换手率 | 资金关注度 |
| 流动性 | 成交额、换手适度性 | 过滤难成交标的 |
| 风控 | 振幅、当日波动、负债率 | 分数越高越稳 |

市场雷达会结合指数 20 日趋势与当日广度，动态微调因子权重；单日暴涨不会直接等同于中期进攻。所有评分是**相对排名**，不是收益预测。

## 数据与限制

- 行情、板块、K 线来自东方财富公开 Web 接口；可能存在延迟、缺失或接口变更。应用会缓存最近一次成功快照，断网时回退缓存。
- 仅覆盖 A 股个股，港股/美股仅作指数参考。
- 不含交易执行、账户资金、收益承诺。
- 当前 Windows 包是在 macOS 上交叉构建的：已完成 PE 结构检查，并用同源 Electron 运行时跑通了完整 UI 自测；但**尚未在真实 Windows 机器上做最终启动冒烟测试**。如在 Windows 上遇到报错，把截图或日志发我，我会继续修。
- 便携版未做代码签名；`ZhiXuanAlpha.exe` 的文件资源管理器图标可能是 Electron 默认图标，应用窗口/任务栏图标为智选 Alpha。若需要完整 exe 图标和安装器，可在 Windows 上用 electron-builder / rcedit 重新打包。

## 免责声明

本应用仅用于量化研究与学习，不构成任何投资建议。市场有风险，决策需独立判断。
