'use strict';

import { drawEquityCurve } from '../charts.js';
import { clamp, esc, fmtInt, fmtPct, fmtPrice, icon, tagClass, timeOf, tone } from '../utils.js';

export function strategyProgress(state) {
  const status = state.strategy.status;
  return state.strategy.progress || (status && status.progress) || null;
}

export function strategyProgressPct(progress) {
  if (!progress || !progress.total) return 4;
  return clamp((progress.done / progress.total) * 100, 2, 100);
}

function historyBannerHTML(state) {
  const status = state.strategy.status;
  const progress = strategyProgress(state);
  if (!status) {
    return '<div class="history-banner"><div class="orb">' + icon('cpu') + '</div><div class="history-copy"><h3>正在读取历史库状态…</h3><p>检查本地历史行情缓存。</p></div></div>';
  }
  const syncing = status.syncing || (progress && progress.phase && progress.phase !== 'done' && progress.phase !== 'error');
  if (syncing) {
    const pct = strategyProgressPct(progress);
    const label = progress ? progress.label + ' ' + progress.done + ' / ' + (progress.total || '--') : '正在准备…';
    return '<div class="history-banner"><div class="orb">' + icon('cpu') + '</div><div class="history-copy"><h3>正在构建历史行情库</h3><p>首次构建约 50 MB，预计 1–3 分钟；期间可以继续浏览其他页面。</p>' +
      '<div class="history-progress"><div class="bar"><i id="historyProgressBar" style="width:' + pct.toFixed(1) + '%"></i></div><span id="historyProgressText">' + esc(label) + '</span></div>' +
      '</div></div>';
  }
  if (!status.ready) {
    return '<div class="history-banner"><div class="orb">' + icon('cpu') + '</div><div class="history-copy"><h3>先构建历史行情库</h3><p>量价技术、机器学习和回测都需要它。只下载成交额前 800 只、约 3 年日线，后续每天更新。</p>' +
      '<div class="meta"><span>股票池 <b>800</b> 只</span><span>历史 <b>3 年</b></span><span>约 <b>50 MB</b></span><span>预计 <b>1–3 分钟</b></span></div>' +
      (status.lastError ? '<p style="color:#ff6b81">上次失败：' + esc(status.lastError) + '</p>' : '') +
      '</div><div class="history-actions"><button class="btn primary" data-action="sync-history">' + icon('zap') + '开始构建</button></div></div>';
  }
  return '<div class="history-banner"><div class="orb">' + icon('check') + '</div><div class="history-copy"><h3>历史行情库已就绪</h3>' +
    '<div class="meta"><span>股票池 <b>' + fmtInt(status.count) + '</b> 只</span><span>日线 <b>' + fmtInt(status.barCount) + '</b> 根</span><span>截至 <b>' + esc(status.asOf || '--') + '</b></span><span>更新 <b>' + timeOf(status.updatedAt) + '</b></span>' + (status.failed ? '<span>失败 <b>' + status.failed + '</b> 只</span>' : '') + '</div>' +
    '</div><div class="history-actions"><button class="btn sm" data-action="sync-history">' + icon('refresh') + '更新历史库</button></div></div>';
}

function strategyRowHTML(stock) {
  const tags = (stock.tags || []).slice(0, 2).map((tag) => '<span class="' + tagClass(tag) + '">' + esc(tag) + '</span>').join('');
  return '<div class="strategy-row" data-code="' + esc(stock.code) + '">' +
    '<span class="rank">' + String(stock.rank).padStart(2, '0') + '</span>' +
    '<div class="strategy-name"><b>' + esc(stock.name) + '</b><span>' + esc(stock.code) + ' · ' + esc(stock.board) + '</span><div class="reason">' + esc(stock.reason) + '</div></div>' +
    '<div class="strategy-quote"><strong>' + fmtPrice(stock.price) + '</strong><span class="' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '</span></div>' +
    '<div class="strategy-score"><b>' + stock.score.toFixed(1) + '</b><div class="bar"><i style="width:' + clamp(stock.score, 0, 100) + '%"></i></div></div>' +
    '<div class="strategy-tags">' + tags + '</div>' +
    '</div>';
}

function backtestPanelHTML(state) {
  const status = state.strategy.status;
  const bt = state.strategy.backtest;
  const loading = state.strategy.loadingBacktest;
  let body;
  if (loading) {
    body = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">正在运行回测…</p></div>';
  } else if (bt) {
    const m = bt.metrics;
    body = '<div class="backtest-metrics">' +
      '<div class="metric-kv"><label>累计收益</label><b class="' + (m.totalReturn >= 0 ? 'up' : 'down') + '">' + fmtPct(m.totalReturn) + '</b></div>' +
      '<div class="metric-kv"><label>年化</label><b class="' + (m.annualized >= 0 ? 'up' : 'down') + '">' + fmtPct(m.annualized) + '</b></div>' +
      '<div class="metric-kv"><label>超额</label><b class="' + (m.excessReturn >= 0 ? 'up' : 'down') + '">' + fmtPct(m.excessReturn) + '</b></div>' +
      '<div class="metric-kv"><label>Sharpe</label><b>' + m.sharpe.toFixed(2) + '</b></div>' +
      '<div class="metric-kv"><label>最大回撤</label><b class="down">' + fmtPct(m.maxDrawdown) + '</b></div>' +
      '<div class="metric-kv"><label>胜率</label><b>' + m.winRate.toFixed(1) + '%</b></div>' +
      '</div>' +
      '<div class="equity-wrap"><div id="equityChart" class="lw-chart-host"></div></div>' +
      '<div class="backtest-foot"><span>' + esc(bt.startDate) + ' → ' + esc(bt.endDate) + '</span><span class="spacer"></span><span>10 日调仓 · Top 20 · 双边 0.15%</span></div>' +
      '<div class="backtest-warning">' + bt.warnings.slice(0, 2).map(esc).join('<br>') + '</div>';
  } else if (status && status.ready) {
    body = '<div class="strategy-empty"><div class="orb" style="width:40px;height:40px;margin:0 auto 8px">' + icon('activity') + '</div><p>用历史数据检验这套技术信号。</p><button class="btn primary" data-action="run-backtest">运行回测</button></div>';
  } else {
    body = '<div class="strategy-empty"><p>构建历史库后即可回测。</p></div>';
  }
  return '<section class="panel backtest-panel">' +
    '<div class="panel-head"><h3>策略回测</h3><span class="sub">量价技术 · 中证 500 基准</span><div class="spacer"></div>' +
    (bt ? '<button class="link-btn" data-action="run-backtest">重新回测' + icon('refresh') + '</button>' : '') + '</div>' +
    body + '</section>';
}

function mlBacktestPanelHTML(state) {
  const bt = state.strategy.mlBacktest;
  const loading = state.strategy.mlLoading;
  const riskOn = state.strategy.mlRiskControl !== false;
  let body;
  if (loading) {
    body = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">加载 LightGBM 并运行样本外回测…</p></div>';
  } else if (!bt) {
    body = '<div class="strategy-empty"><p>模型尚未加载或回测失败。</p><button class="btn primary" data-action="load-ml">重新加载</button></div>';
  } else {
    const m = bt.metrics;
    const base = bt.baseline && bt.baseline.metrics ? bt.baseline.metrics : null;
    const compareHTML = base
      ? '<div class="risk-compare">' +
          '<div class="rc-head"><span>风控前后对比（同一 OOS 区间）</span><span class="tag green">行业≤3 + 择时控仓</span></div>' +
          '<div class="rc-grid">' +
            '<div><label>最大回撤</label><b><s class="dim">' + fmtPct(base.maxDrawdown) + '</s> → <span class="up">' + fmtPct(m.maxDrawdown) + '</span></b></div>' +
            '<div><label>Sharpe / Calmar</label><b><s class="dim">' + base.sharpe.toFixed(2) + '</s> → <span class="gold">' + m.sharpe.toFixed(2) + '</span> / ' + (m.calmar || 0).toFixed(2) + '</b></div>' +
            '<div><label>单行业峰值</label><b><s class="dim">' + base.maxIndustryShare + '%</s> → ' + m.maxIndustryShare + '%</b></div>' +
            '<div><label>平均仓位 / 换手</label><b>' + m.avgExposure + '% · 换手 ' + m.avgTurnover + '%</b></div>' +
          '</div>' +
        '</div>'
      : '';
    body = '<div class="backtest-metrics">' +
      '<div class="metric-kv"><label>样本外累计</label><b class="' + (m.totalReturn >= 0 ? 'up' : 'down') + '">' + fmtPct(m.totalReturn) + '</b></div>' +
      '<div class="metric-kv"><label>年化</label><b class="' + (m.annualized >= 0 ? 'up' : 'down') + '">' + fmtPct(m.annualized) + '</b></div>' +
      '<div class="metric-kv"><label>超额</label><b class="' + (m.excessReturn >= 0 ? 'up' : 'down') + '">' + fmtPct(m.excessReturn) + '</b></div>' +
      '<div class="metric-kv"><label>Sharpe</label><b>' + m.sharpe.toFixed(2) + '</b></div>' +
      '<div class="metric-kv"><label>最大回撤</label><b class="down">' + fmtPct(m.maxDrawdown) + '</b></div>' +
      '<div class="metric-kv"><label>胜率</label><b>' + m.winRate.toFixed(1) + '%</b></div>' +
      '</div>' +
      compareHTML +
      '<div class="equity-wrap"><div id="mlEquityChart" class="lw-chart-host"></div></div>' +
      '<div class="backtest-foot"><span>' + esc(bt.startDate) + ' → ' + esc(bt.endDate) + '</span><span class="spacer"></span><span>10 日调仓 · Top 20 · 双边 0.15%</span></div>' +
      '<div class="backtest-warning">' + bt.warnings.slice(0, 3).map(esc).join('<br>') + '</div>';
  }
  return '<section class="panel backtest-panel"><div class="panel-head"><h3>LightGBM 样本外回测</h3><div class="spacer"></div><button class="btn sm risk-toggle' + (riskOn ? ' active' : '') + '" data-action="toggle-ml-risk">' + (riskOn ? '风控：开' : '风控：关') + '</button></div>' + body + '</section>';
}

function mlModelPanelHTML(state) {
  const ml = state.strategy.ml;
  if (!ml) return '';
  const m = ml.model;
  const rc = ml.riskControl || null;
  const regime = rc && rc.regime ? rc.regime : null;
  const ind = rc && rc.industrySummary ? rc.industrySummary : null;
  const indText = ind && ind.list && ind.list.length
    ? ind.list.slice(0, 3).map((x) => x.industry + '(' + x.count + ')').join(' · ')
    : '--';
  return '<section class="panel model-info-panel"><div class="panel-head"><h3>模型与风控状态</h3><span class="sub">可复现基线</span></div>' +
    '<div class="model-facts">' +
      '<div><label>模型 / 特征</label><b>LightGBM ' + (m.trees || 100) + ' 树 · 15 特征</b></div>' +
      '<div><label>训练目标</label><b>' + (m.label === 'industry_neutral' ? '10 日行业中性超额' : '10 日原始超额') + '</b></div>' +
      '<div><label>样本外区间</label><b>' + esc(m.testStart) + ' → ' + esc(m.testEnd) + '</b></div>' +
      '<div><label>RankIC / ICIR</label><b>' + m.rankIC.toFixed(3) + ' / ' + m.icir.toFixed(2) + '</b></div>' +
      (regime ? '<div><label>当前择时仓位</label><b>' + Math.round(regime.exposure * 100) + '% · ' + esc(regime.label) + '</b></div>' : '') +
      (ind ? '<div><label>行业分散 (' + ind.unique + ' 行业)</label><b>' + esc(indText) + '</b></div>' : '') +
    '</div>' +
    '<div class="backtest-warning" style="padding:0 0 2px">行业上限与中证 500 择时仅使用信号日及之前数据（无未来函数）；强趋势急跌反弹期择时存在滞后风险。</div></section>';
}

function renderMlPage(state) {
  const ml = state.strategy.ml;
  const loading = state.strategy.mlLoading;
  let rows;
  if (loading) {
    rows = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">LightGBM 推理与排序…</p></div>';
  } else if (!ml) {
    rows = '<div class="strategy-empty"><p>ML 模型尚未加载。</p><button class="btn primary" data-action="load-ml">加载模型</button></div>';
  } else if (!ml.picks.length) {
    rows = '<div class="strategy-empty"><p>今天没有满足条件的 ML 候选。</p></div>';
  } else {
    rows = ml.picks.slice(0, 20).map(strategyRowHTML).join('');
  }
  return '<div class="strategy-grid">' +
    '<section class="panel strategy-picks">' +
      '<div class="panel-head"><div class="eyebrow">' + icon('cpu') + 'MACHINE LEARNING</div><h3>LightGBM 选股</h3><span class="sub">' + (ml ? '截至 ' + esc(ml.asOf) + ' · ' + ml.candidateCount + ' 只候选' : '量价特征 · 横截面排序') + '</span><div class="spacer"></div>' + (ml ? '<button class="link-btn" data-action="load-ml">重新推理' + icon('refresh') + '</button>' : '') + '</div>' +
      '<div class="strategy-picks">' + rows + '</div>' +
      '<div class="picks-foot"><span>' + icon('cpu') + ' 15 个价量特征 · 不使用未来财务数据</span><span class="dotline"></span><span>下一交易日开盘执行</span></div>' +
    '</section>' +
    '<aside class="strategy-side">' + mlBacktestPanelHTML(state) + mlModelPanelHTML(state) + '</aside>' +
  '</div>';
}

function nlpRowHTML(item) {
  const tags = ((item.llmTags && item.llmTags.length ? item.llmTags : item.tags) || []).slice(0, 3);
  const cats = (item.categories || []).slice(0, 2);
  const evidence = item.llmSummary || (item.evidence && item.evidence[0] ? item.evidence[0].title : item.reason);
  const source = item.evidence && item.evidence[0] ? item.evidence[0].source + ' · ' + item.evidence[0].date : '近期无明确事件';
  return '<div class="nlp-row" data-code="' + esc(item.code) + '">' +
    '<span class="rank">' + String(item.rank || 0).padStart(2, '0') + '</span>' +
    '<div class="nlp-main"><div class="nlp-title"><b>' + esc(item.name) + '</b><span>' + esc(item.code) + ' · ' + esc(item.industry || '') + '</span>' + (item.riskFlag ? '<span class="tag red">风控警示</span>' : '') + '</div>' +
    '<div class="nlp-evidence">' + esc(String(evidence || '').slice(0, 96)) + '</div>' +
    '<div class="nlp-meta"><span>' + esc(source) + '</span>' + cats.map((c) => '<span class="tag gold">' + esc(c) + '</span>').join('') + tags.map((tag) => '<span class="tag">' + esc(tag) + '</span>').join('') + (item.llm ? '<span class="tag green">LLM</span>' : '') + '</div>' +
    (item.llmRisk ? '<div class="nlp-risk">风险：' + esc(item.llmRisk) + '</div>' : '') +
    '</div>' +
    '<div class="nlp-sentiment ' + tone(item.sentiment) + '">' + (item.sentiment > 0 ? '+' : '') + Number(item.sentiment).toFixed(0) + '</div>' +
    '<div class="nlp-pct ' + tone(item.pct) + '">' + fmtPct(item.pct) + '</div>' +
  '</div>';
}

function renderNlpPage(state) {
  const nlp = state.strategy.nlp;
  const progress = state.strategy.nlpProgress;
  const pct = progress && progress.total ? clamp((progress.done / progress.total) * 100, 2, 100) : 5;
  let rows;
  if (state.strategy.nlpLoading) {
    rows = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">读取本地舆情缓存…</p></div>';
  } else if (state.strategy.nlpScanning) {
    rows = '<div class="scan-status"><div class="bar"><i id="nlpProgressBar" style="width:' + pct.toFixed(1) + '%"></i></div><span id="nlpProgressText">' + esc(progress ? progress.label + ' ' + progress.done + ' / ' + progress.total : '准备抓取…') + '</span></div>';
  } else if (!nlp || !nlp.picks.length) {
    rows = '<div class="strategy-empty"><div class="orb" style="width:44px;height:44px;margin:0 auto 10px">' + icon('sparkles') + '</div><p>扫描成交额前 120 只股票的公告/资讯，提取事件与情绪。</p><button class="btn primary" data-action="scan-nlp">' + icon('search') + '扫描舆情</button></div>';
  } else {
    rows = nlp.picks.slice(0, 20).map((item, index) => nlpRowHTML({ ...item, rank: index + 1 })).join('');
  }
  const llmStatus = state.settings.llm.hasKey ? '已配置 · ' + (state.settings.llm.model || '') : '未配置，仅本地规则';
  return '<div class="strategy-grid">' +
    '<section class="panel strategy-picks">' +
      '<div class="panel-head"><div class="eyebrow">' + icon('sparkles') + 'NLP / LLM</div><h3>公告与资讯舆情</h3><span class="sub">' + (nlp ? '已缓存 ' + fmtInt(nlp.cached) + ' 只 · 记录 ' + fmtInt(nlp.historyDays || 0) + ' 天' : '事件驱动') + '</span><div class="spacer"></div>' +
      '<button class="btn sm" data-action="scan-nlp">' + icon('refresh') + '扫描</button>' +
      (state.settings.llm.hasKey ? '<button class="btn sm" data-action="nlp-llm"' + (state.strategy.nlpLlmLoading ? ' disabled' : '') + '>' + icon('sparkles') + (state.strategy.nlpLlmLoading ? '精评中…' : 'LLM 精评') + '</button>' : '') +
      '</div>' +
      '<div class="strategy-picks">' + rows + '</div>' +
      '<div class="picks-foot"><span>' + icon('search') + ' 东方财富公告 + 资讯 · 本地规则评分</span><span class="dotline"></span><span>实时事件，暂不做历史回测</span></div>' +
    '</section>' +
    '<aside class="strategy-side">' +
      '<section class="panel model-info-panel"><div class="panel-head"><h3>舆情工作台</h3><span class="sub">实时信号</span></div>' +
        '<div class="model-facts">' +
          '<div><label>扫描股票</label><b>成交额前 120 只</b></div>' +
          '<div><label>已缓存</label><b>' + (nlp ? fmtInt(nlp.cached) : 0) + ' 只</b></div>' +
          '<div><label>事件快照</label><b>' + (nlp ? fmtInt(nlp.historyDays || 0) : 0) + ' 天</b></div>' +
          '<div><label>LLM</label><b>' + esc(llmStatus) + '</b></div>' +
        '</div>' +
        '<div class="backtest-warning" style="padding:0 0 2px">LLM 只做辅助解读，不直接产生买卖指令。配置 API Key 后可对 Top 10 做一次精评。</div>' +
      '</section>' +
      '<section class="panel model-info-panel"><div class="panel-head"><h3>事件评分方法</h3><span class="sub">否定词去误判</span></div>' +
        '<div class="model-facts">' +
          '<div><label>复合优先</label><b>终止减持 / 增长不及预期 / 撤销警示</b></div>' +
          '<div><label>否定窗口</label><b>过滤「不存在亏损」「无处罚」等误判</b></div>' +
          '<div><label>风控否决</label><b>立案 / 处罚 / 预亏 / 减持触发联动过滤</b></div>' +
          '<div><label>时间基准</label><b>10 日指数衰减 · 北京时间归档</b></div>' +
        '</div>' +
        '<div class="backtest-warning" style="padding:0 0 2px">仅统计标题以该股票为主角的公告/资讯，并按子句拆分与长度优先掩码避免重复计分。</div>' +
      '</section>' +
    '</aside>' +
  '</div>';
}

function resonanceRowHTML(item) {
  const tierClass = item.tier === 'triple' ? 'gold' : item.tier === 'dual' ? 'green' : '';
  const tech = item.sources && item.sources.technical;
  const ml = item.sources && item.sources.ml;
  const nlp = item.sources && item.sources.nlp;
  const badges = [
    '<span class="tag ' + tierClass + '">' + esc(item.tierLabel || '研究候选') + '</span>',
    ml ? '<span class="tag">ML #' + ml.rank + '</span>' : '',
    tech ? '<span class="tag">量价 #' + tech.rank + '</span>' : '',
    nlp ? '<span class="tag ' + (nlp.sentiment >= 15 ? 'green' : nlp.sentiment <= -15 ? 'red' : '') + '">舆情 ' + (nlp.sentiment > 0 ? '+' : '') + Math.round(nlp.sentiment) + '</span>' : ''
  ].filter(Boolean).join('');
  return '<div class="resonance-row" data-code="' + esc(item.code) + '">' +
    '<span class="rank">' + String(item.rank || 0).padStart(2, '0') + '</span>' +
    '<div class="strategy-name"><b>' + esc(item.name) + '</b><span>' + esc(item.code) + ' · ' + esc(item.industry || '') + ' · ' + esc(item.board || '') + '</span><div class="reason">' + esc(item.reason || '') + '</div></div>' +
    '<div class="res-badges">' + badges + '</div>' +
    '<div class="strategy-quote"><strong>' + fmtPrice(item.price) + '</strong><span class="' + tone(item.pct) + '">' + fmtPct(item.pct) + '</span></div>' +
    '<div class="strategy-score"><b>' + Number(item.score).toFixed(1) + '</b><div class="bar"><i style="width:' + clamp(item.score, 0, 100) + '%"></i></div></div>' +
  '</div>';
}

function renderResonancePage(state) {
  const res = state.strategy.resonance;
  const loading = state.strategy.resonanceLoading;
  let rows;
  if (loading) {
    rows = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">合成量价技术、LightGBM 与本地 NLP 舆情…</p></div>';
  } else if (!res) {
    rows = '<div class="strategy-empty"><p>共振策略尚未计算。</p><button class="btn primary" data-action="load-resonance">开始合成</button></div>';
  } else if (!res.picks.length) {
    rows = '<div class="strategy-empty"><p>今日没有满足条件的共振研究候选。</p></div>';
  } else {
    rows = res.picks.map(resonanceRowHTML).join('');
  }

  const sum = res && res.summary ? res.summary : null;
  const regime = sum && sum.regime ? sum.regime : null;
  const vetoed = (res && res.vetoed) || [];
  const vetoListHTML = vetoed.length
    ? vetoed.map((item) => {
        const vr = (item.vetoReasons && item.vetoReasons[0]) || null;
        const tag = vr && vr.tags && vr.tags[0] ? vr.tags[0] : '负面舆情';
        const title = vr ? vr.title : (item.reason || '舆情负向触发拦截');
        const dt = vr && vr.date ? vr.source + ' · ' + vr.date : '';
        return '<div class="veto-item" data-code="' + esc(item.code) + '">' +
          '<div class="veto-head"><b>' + esc(item.name) + '</b><span>' + esc(item.code) + ' · 原排 #' + item.preVetoRank + '</span><div class="spacer"></div><span class="tag red">' + esc(tag) + '</span></div>' +
          '<div class="veto-title">' + esc(String(title).slice(0, 68)) + '</div>' +
          (dt ? '<div class="veto-meta">' + esc(dt) + '</div>' : '') +
        '</div>';
      }).join('')
    : '<div class="strategy-empty" style="padding:20px 16px"><p>当前高分候选中未检出重大负面公告/舆情拦截标的。</p></div>';

  return '<div class="strategy-grid">' +
    '<section class="panel strategy-picks">' +
      '<div class="panel-head"><div class="eyebrow">' + icon('zap') + 'MULTI-STRATEGY FUSION</div><h3>三策共振研究候选</h3><span class="sub">' + (res ? '截至 ' + esc(res.asOf) + ' · 候选 ' + res.candidateCount + ' 只' : '量价 × ML × NLP') + '</span><div class="spacer"></div><button class="link-btn" data-action="load-resonance">刷新合成' + icon('refresh') + '</button></div>' +
      '<div class="strategy-picks">' + rows + '</div>' +
      '<div class="picks-foot"><span>' + icon('shield') + ' 46% ML + 44% 量价 + 10% NLP · 单行业≤3</span><span class="dotline"></span><span>负面公告自动一票否决</span></div>' +
    '</section>' +
    '<aside class="strategy-side">' +
      '<section class="panel model-info-panel"><div class="panel-head"><h3>共振概览</h3><span class="sub">横截面合成</span></div>' +
        '<div class="model-facts">' +
          '<div><label>三策共振</label><b>' + (sum ? sum.tripleCount : 0) + ' 只</b></div>' +
          '<div><label>双策共振</label><b>' + (sum ? sum.dualCount : 0) + ' 只</b></div>' +
          '<div><label>风控拦截</label><b>' + (sum ? sum.vetoedCount : 0) + ' 只</b></div>' +
          '<div><label>本地舆情覆盖</label><b>' + (sum ? sum.nlpCachedCount : 0) + ' 只</b></div>' +
          (regime ? '<div><label>建议研究仓位</label><b>' + Math.round(regime.exposure * 100) + '% · ' + esc(regime.label) + '</b></div>' : '') +
          (sum && sum.industrySummary ? '<div><label>行业分散</label><b>' + sum.industrySummary.unique + ' 行业 · 单行业≤' + sum.maxPerIndustry + '</b></div>' : '') +
        '</div>' +
        '<div class="backtest-warning" style="padding:0 0 2px">若本地舆情覆盖数偏少，可先在「NLP 舆情」页执行一次扫描，共振页会自动接入最新公告风险过滤。</div>' +
      '</section>' +
      '<section class="panel model-info-panel"><div class="panel-head"><h3>负面舆情拦截清单</h3><span class="sub">' + vetoed.length + ' 只已过滤</span></div>' +
        '<div class="veto-list">' + vetoListHTML + '</div>' +
      '</section>' +
    '</aside>' +
  '</div>';
}

function fmtTrackerMetric(m) {
  if (!m) return '<span class="dim">--</span>';
  const cls = m.avgReturn >= 0 ? 'up' : 'down';
  const exCls = m.excess >= 0 ? 'up' : 'down';
  return '<span class="' + cls + '">' + fmtPct(m.avgReturn) + '</span><small class="' + exCls + '">超额 ' + fmtPct(m.excess) + '</small>';
}

function renderTrackerPage(state) {
  const tr = state.strategy.tracker;
  const loading = state.strategy.trackerLoading;
  const capturing = state.strategy.trackerCapturing;
  const filter = state.strategy.trackerFilter || 'all';
  const expandedId = state.strategy.trackerExpandedId;

  const summaryOrder = ['resonance', 'technical', 'ml', 'nlp'];
  const cardsHTML = tr && tr.summaryByStrategy
    ? '<div class="tracker-cards">' + summaryOrder.map((key) => {
        const s = tr.summaryByStrategy[key];
        const m = s.t10 || s.t5 || s.latest;
        const horizonLabel = s.t10 ? 'T+10 均收益' : s.t5 ? 'T+5 均收益' : '最新跟踪';
        return '<div class="panel tracker-card' + (filter === key ? ' active' : '') + '" data-tracker-filter="' + key + '">' +
          '<div class="tc-head"><b>' + esc(s.label) + '</b><span class="tag">' + s.snapshotCount + ' 期</span></div>' +
          '<div class="tc-val ' + (m ? tone(m.avgReturn) : '') + '">' + (m ? fmtPct(m.avgReturn) : '待积累') + '</div>' +
          '<div class="tc-sub">' + (m ? horizonLabel + ' · 超额 ' + fmtPct(m.excess) + ' · 胜率 ' + m.winRate + '%' : '已有 ' + s.snapshotCount + ' 期快照，T+1 后开始计收益') + '</div>' +
        '</div>';
      }).join('') + '</div>'
    : '';

  const filters = [
    ['all', '全部策略'],
    ['resonance', '三策共振'],
    ['technical', '量价技术'],
    ['ml', '机器学习'],
    ['nlp', 'NLP 舆情']
  ];
  const filterBar = '<div class="tracker-bar">' +
    '<div class="tracker-filters">' + filters.map(([k, label]) => '<button class="btn sm' + (filter === k ? ' primary' : '') + '" data-tracker-filter="' + k + '">' + label + '</button>').join('') + '</div>' +
    '<div class="spacer"></div>' +
    '<button class="btn sm primary" data-action="capture-tracker"' + (capturing ? ' disabled' : '') + '>' + icon('plus') + (capturing ? '归档中…' : '归档今日全部快照') + '</button>' +
    '<button class="btn sm" data-action="load-tracker">' + icon('refresh') + '刷新评估</button>' +
  '</div>';

  let tableHTML;
  if (loading) {
    tableHTML = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">正在对照本地历史库与行情评估已归档信号…</p></div>';
  } else if (!tr || !tr.snapshots.length) {
    tableHTML = '<div class="strategy-empty"><div class="orb" style="width:44px;height:44px;margin:0 auto 10px">' + icon('activity') + '</div><p>尚未归档历史策略快照。点击右上角「归档今日全部快照」，此后每次打开策略页也会自动按日期记录，用于 T+5 / T+10 / T+20 真实跟踪。</p></div>';
  } else {
    const list = filter === 'all' ? tr.snapshots : tr.snapshots.filter((s) => s.strategy === filter);
    if (!list.length) {
      tableHTML = '<div class="strategy-empty"><p>该策略暂无已归档快照，点击「归档今日全部快照」即可开始记录。</p></div>';
    } else {
      tableHTML = '<div class="tracker-table">' +
        '<div class="tt-head"><span>信号日期</span><span>策略</span><span>状态</span><span>最新跟踪</span><span>T+5</span><span>T+10</span><span>T+20</span></div>' +
        list.map((snap) => {
          const isOpen = expandedId === snap.id;
          const statusLabel = snap.status === 'settled'
            ? '已满 20 日'
            : snap.status === 'tracking'
              ? '跟踪中 · ' + snap.holdingDays + '日'
              : '待 T+1 生效';
          const statusCls = snap.status === 'settled' ? 'green' : snap.status === 'tracking' ? 'gold' : '';
          const picksHTML = isOpen
            ? '<div class="tracker-picks">' +
                '<div class="tp-head"><span>标的</span><span>信号价 / 入场价</span><span>最新</span><span>T+5</span><span>T+10</span><span>T+20</span></div>' +
                snap.picks.slice(0, 20).map((p) => {
                  const cell = (x) => x ? '<span class="' + tone(x.ret) + '">' + fmtPct(x.ret) + '</span>' : '<span class="dim">--</span>';
                  return '<div class="tp-row" data-code="' + esc(p.code) + '">' +
                    '<span><b>' + esc(p.name) + '</b> <em class="dim">' + esc(p.code) + ' · ' + esc(p.industry || '') + '</em></span>' +
                    '<span class="mono">' + fmtPrice(p.entryPrice || p.signalPrice) + '</span>' +
                    cell(p.latest) + cell(p.t5) + cell(p.t10) + cell(p.t20) +
                  '</div>';
                }).join('') +
              '</div>'
            : '';
          return '<div class="tt-group">' +
            '<div class="tt-row' + (isOpen ? ' open' : '') + '" data-tracker-toggle="' + esc(snap.id) + '">' +
              '<span class="mono">' + esc(snap.date) + '</span>' +
              '<span><span class="tag">' + esc(snap.strategyLabel) + '</span> <em class="dim">' + snap.pickCount + '只</em></span>' +
              '<span><span class="tag ' + statusCls + '">' + statusLabel + '</span></span>' +
              '<span class="tt-metric">' + fmtTrackerMetric(snap.latest) + '</span>' +
              '<span class="tt-metric">' + fmtTrackerMetric(snap.t5) + '</span>' +
              '<span class="tt-metric">' + fmtTrackerMetric(snap.t10) + '</span>' +
              '<span class="tt-metric">' + fmtTrackerMetric(snap.t20) + '</span>' +
            '</div>' + picksHTML +
          '</div>';
        }).join('') +
      '</div>';
    }
  }

  return cardsHTML +
    '<section class="panel tracker-panel">' +
      '<div class="panel-head"><div class="eyebrow">' + icon('activity') + 'PAPER TRACKING</div><h3>历史信号实盘跟踪</h3><span class="sub">' + (tr ? '已归档 ' + tr.totalSnapshots + ' 期 · ' + tr.totalDates + ' 个交易日 · 基准中证 500' : '真实快照追踪') + '</span></div>' +
      filterBar + tableHTML +
      '<div class="picks-foot"><span>' + icon('shield') + ' 仅统计真实归档后的 T+1 开盘入场与后续真实收益，不伪造回填</span><span class="dotline"></span><span>点击任意行展开当期 Top 20 明细</span></div>' +
    '</section>';
}

export function renderStrategies(state) {
  const selected = state.strategy.selected || 'technical';
  const meta = {
    resonance: {
      eyebrow: 'MULTI-STRATEGY FUSION',
      title: '三策共振合成',
      heroTitle: '三策共振与风控过滤',
      desc: '将量价技术、LightGBM 机器学习与本地 NLP 舆情横截面合成，突出多策略共振标的并自动拦截重大负面公告风险。'
    },
    technical: {
      eyebrow: 'QUANT TECHNICAL',
      title: '量价技术策略',
      heroTitle: '今日量价信号',
      desc: '动量、趋势、相对强度、量能、突破、风险六维横截面评分；历史库 + 可复现回测。'
    },
    ml: {
      eyebrow: 'MACHINE LEARNING',
      title: '机器学习策略',
      heroTitle: '样本外排序与回撤风控',
      desc: '15 个价量特征、100 棵 LightGBM 浅树（10 日行业中性超额），配套单行业上限与中证 500 趋势/波动率动态控仓。'
    },
    nlp: {
      eyebrow: 'NLP / LLM',
      title: 'NLP 舆情策略',
      heroTitle: '实时事件雷达',
      desc: '公告与资讯事件评分（含否定词与复合短语去误判、北京时间归档），配置 Key 后可做 Top 10 LLM 精评。'
    },
    tracker: {
      eyebrow: 'PAPER TRACKING',
      title: '历史信号实盘跟踪',
      heroTitle: '历史信号实盘复盘',
      desc: '按交易日归档各策略 Top 20 真实快照，持续跟踪 T+5 / T+10 / T+20 相对中证 500 的真实表现与策略衰减。'
    }
  }[selected];
  const status = state.strategy.status;
  const ready = Boolean(status && status.ready);
  const loadingLive = state.strategy.loadingLive;
  let content;
  if (selected === 'resonance') {
    content = renderResonancePage(state);
  } else if (selected === 'ml') {
    content = renderMlPage(state);
  } else if (selected === 'nlp') {
    content = renderNlpPage(state);
  } else if (selected === 'tracker') {
    content = renderTrackerPage(state);
  } else {
    let rows;
    if (!status) {
      rows = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">读取历史库状态…</p></div>';
    } else if (!ready) {
      rows = '<div class="strategy-empty"><div class="orb" style="width:44px;height:44px;margin:0 auto 10px">' + icon('cpu') + '</div><p>先构建历史行情库，再生成量价技术信号。</p></div>';
    } else if (loadingLive) {
      rows = '<div class="strategy-empty"><span class="spinner"></span><p style="margin-top:8px">计算技术指标与横截面排名…</p></div>';
    } else if (state.strategy.live && state.strategy.live.picks.length) {
      rows = state.strategy.live.picks.slice(0, 20).map(strategyRowHTML).join('');
    } else {
      rows = '<div class="strategy-empty"><p>今日没有满足流动性/涨跌停/评分条件的标的。</p></div>';
    }
    content = '<div class="strategy-grid">' +
      '<section class="panel strategy-picks">' +
        '<div class="panel-head"><div class="eyebrow">' + icon('activity') + 'QUANT TECHNICAL</div><h3>量价技术选股</h3><span class="sub">' + (state.strategy.live ? '截至 ' + esc(state.strategy.live.asOf) + ' · 候选 ' + state.strategy.live.candidateCount + ' / ' + state.strategy.live.universe : '六维横截面') + '</span><div class="spacer"></div>' + (ready ? '<button class="link-btn" data-action="refresh-technical">刷新信号' + icon('refresh') + '</button>' : '') + '</div>' +
        '<div class="strategy-picks">' + rows + '</div>' +
        '<div class="picks-foot"><span>' + icon('shield') + ' 已过滤涨跌停、低流动性、ST 与次新</span><span class="dotline"></span><span>信号日为收盘，下一交易日开盘执行</span></div>' +
      '</section>' +
      '<aside class="strategy-side">' + backtestPanelHTML(state) + '</aside>' +
    '</div>';
  }
  const errMsg = state.strategy.error || state.strategy.mlError || state.strategy.nlpError || state.strategy.resonanceError || state.strategy.trackerError;
  const error = errMsg ? '<div class="test-result err show" style="margin:0 20px 12px">' + esc(errMsg) + '</div>' : '';
  const heroIcon = selected === 'ml' ? 'cpu' : selected === 'nlp' ? 'sparkles' : selected === 'resonance' ? 'zap' : 'activity';
  const badgeLabel = { resonance: '三策共振', technical: '量价技术', ml: 'LightGBM', nlp: 'NLP / LLM', tracker: '实盘跟踪' }[selected] || '策略';
  return '<div class="strategies view-enter">' +
    '<div class="strategy-hero"><div><div class="eyebrow">' + icon(heroIcon) + esc(meta.eyebrow) + '</div><h2>' + esc(meta.heroTitle || meta.title) + '</h2><p>' + esc(meta.desc) + '</p></div><div class="spacer"></div><div class="strategy-badges"><span class="tag green">' + badgeLabel + ' · 当前页面</span><span class="tag">研究候选 · 非投资建议</span></div></div>' +
    (selected === 'nlp' || selected === 'tracker' ? '' : historyBannerHTML(state)) + error + content +
    '<div style="display:flex;justify-content:space-between;color:#465166;font-size:9px;padding:0 2px 4px"><span>数据：东方财富公开行情 · 本地历史库 · 前 800 只成交额股票</span><span>回测存在幸存者偏差与执行近似，仅供研究</span></div>' +
    '</div>';
}

export function drawStrategyCharts(state) {
  const selected = state.strategy.selected || 'technical';
  if (selected === 'technical') {
    const bt = state.strategy.backtest;
    const canvas = document.getElementById('equityChart');
    if (bt && canvas && bt.equity && bt.equity.length > 1) drawEquityCurve(canvas, bt.equity);
  } else if (selected === 'ml') {
    const bt = state.strategy.mlBacktest;
    const canvas = document.getElementById('mlEquityChart');
    if (bt && canvas && bt.equity && bt.equity.length > 1) drawEquityCurve(canvas, bt.equity);
  }
}
