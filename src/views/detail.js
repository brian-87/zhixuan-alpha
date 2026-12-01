'use strict';

import { drawCandles, drawRadar } from '../charts.js';
import { clamp, esc, fmtCap, fmtPct, fmtPrice, icon, isNum, renderMarkdown, tagClass, timeOf, tone } from '../utils.js';

function factorBarsHTML(factors) {
  const rows = [
    ['趋势', factors.trend],
    ['估值', factors.value],
    ['质量', factors.quality],
    ['资金', factors.flow],
    ['流动', factors.liquidity],
    ['风控', factors.risk]
  ];
  return rows.map(([label, value]) =>
    '<div class="factor-row"><span>' + label + '</span><span class="track"><i style="width:' + value + '%"></i></span><b>' + value + '</b></div>'
  ).join('');
}

function metric(label, value, cls) {
  return '<div class="metric"><label>' + esc(label) + '</label><b class="' + (cls || '') + '">' + value + '</b></div>';
}

function planScale(plan, price) {
  const min = plan.stop;
  const max = plan.target2;
  const span = Math.max(max - min, 0.01);
  const pos = (value) => clamp(((value - min) / span) * 100, 0, 100);
  const marker = (value, label, cls) =>
    '<span class="marker ' + (cls || '') + '" style="left:' + pos(value).toFixed(1) + '%"><span>' + esc(label) + '</span></span>';
  return '<div class="plan-scale"><span class="rail"></span>' +
    marker(plan.stop, '止损 ' + fmtPrice(plan.stop)) +
    marker(price, '现价 ' + fmtPrice(price), 'price') +
    marker(plan.target1, '目标 ' + fmtPrice(plan.target1)) +
    '</div>';
}

export function detailSkeleton() {
  return '<div class="detail"><div class="skeleton" style="height:52px;width:380px"></div><div class="detail-grid"><div class="skeleton" style="height:460px;border-radius:18px"></div><div class="skeleton" style="height:460px;border-radius:18px"></div></div><div class="detail-lower"><div class="skeleton" style="height:300px;border-radius:18px"></div><div class="skeleton" style="height:300px;border-radius:18px"></div></div></div>';
}

export function deepAreaHTML(state) {
  if (state.deep.loading) {
    return '<div class="deep-loading"><span class="spinner"></span><span>正在调用 ' + esc(state.settings.llm.model || '大模型') + ' 生成研究简报，通常需要 10-30 秒…</span></div>';
  }
  if (state.deep.error) {
    return '<div class="test-result err show" style="margin-top:0">' + esc(state.deep.error) + '</div><div style="margin-top:10px"><button class="btn sm" data-action="deep">重试</button></div>';
  }
  if (state.deep.content) {
    return '<div class="deep-output">' + renderMarkdown(state.deep.content) + '</div>' +
      '<div class="deep-meta"><span>模型：' + esc(state.deep.model || state.settings.llm.model) + '</span><span>生成于 ' + timeOf(state.deep.generatedAt) + '</span><span>内容由大模型生成，请自行核验</span></div>';
  }
  const hasKey = state.settings.llm.hasKey;
  return '<div class="deep-placeholder">' +
    '六因子模型已给出量化结论与交易计划。你还可以调用大模型，结合趋势、估值、资金与风险数据生成一份更完整的中文研究简报。' +
    (hasKey ? '' : ' 需要先在「设置与模型」中配置 API Key。') +
    '</div>' +
    '<div style="margin-top:12px;display:flex;gap:9px;align-items:center">' +
    (hasKey
      ? '<button class="btn primary" data-action="deep">' + icon('sparkles') + '生成深度研判</button>'
      : '<button class="btn" data-action="open-settings">' + icon('sliders') + '配置 AI 模型</button>') +
    '<span style="color:#5f6b80;font-size:9px">使用 ' + esc(state.settings.llm.model || 'deepseek-chat') + ' · 仅发送当前股票的结构化数据</span>' +
    '</div>';
}

function strategyAggregateHTML(detail, state, profileLabel) {
  const stock = detail.stock;
  const ctx = detail.strategyContext || {};
  const tech = ctx.technical || null;
  const ml = ctx.ml || null;
  const nlp = ctx.nlp || { cached: false };
  const fetchingNews = Boolean(state.detailNewsLoading);

  const techCard = tech
    ? '<div class="agg-card"><div class="agg-head"><span>量价技术</span><em class="tag">#' + tech.rank + ' / ' + tech.total + '</em></div>' +
      '<div class="agg-val gold">' + tech.score.toFixed(1) + '</div>' +
      '<div class="agg-sub">' + esc((tech.tags && tech.tags.length ? tech.tags.slice(0, 2).join(' · ') : tech.reason) || '六维横截面') + '</div></div>'
    : '<div class="agg-card muted"><div class="agg-head"><span>量价技术</span><em>' + (ctx.historyReady ? '池外' : '未建库') + '</em></div>' +
      '<div class="agg-val dim">--</div>' +
      '<div class="agg-sub">' + (ctx.historyReady ? '不在前 800 成交额历史池' : '在策略中心构建历史库后显示') + '</div></div>';

  const mlCard = ml
    ? '<div class="agg-card"><div class="agg-head"><span>LightGBM ML</span><em class="tag">#' + ml.rank + ' / ' + ml.total + '</em></div>' +
      '<div class="agg-val gold">' + ml.score.toFixed(1) + '</div>' +
      '<div class="agg-sub">预测超额 ' + (ml.prediction >= 0 ? '+' : '') + (ml.prediction * 100).toFixed(2) + '%</div></div>'
    : '<div class="agg-card muted"><div class="agg-head"><span>LightGBM ML</span><em>' + (ctx.historyReady ? '池外' : '未建库') + '</em></div>' +
      '<div class="agg-val dim">--</div>' +
      '<div class="agg-sub">' + (ctx.historyReady ? '不在前 800 成交额历史池' : '构建历史库后自动推理') + '</div></div>';

  const nlpCard = nlp.cached
    ? '<div class="agg-card' + (nlp.riskFlag ? ' risk' : '') + '"><div class="agg-head"><span>NLP 舆情</span>' +
      (nlp.riskFlag ? '<em class="tag red">风控警示</em>' : '<em class="tag">' + (nlp.articleCount || 0) + ' 篇</em>') + '</div>' +
      '<div class="agg-val ' + tone(nlp.sentiment) + '">' + (nlp.sentiment > 0 ? '+' : '') + Number(nlp.sentiment || 0).toFixed(0) + '</div>' +
      '<div class="agg-sub">' + esc((nlp.categories && nlp.categories.length ? nlp.categories.join(' · ') : nlp.reason) || '近期无明确事件') + '</div></div>'
    : '<div class="agg-card muted"><div class="agg-head"><span>NLP 舆情</span><em>未缓存</em></div>' +
      '<div class="agg-val dim">--</div>' +
      '<div class="agg-sub">点击右上角拉取近期公告与资讯</div></div>';

  const evidence = (nlp.cached && Array.isArray(nlp.evidence)) ? nlp.evidence : [];
  const evidenceHTML = evidence.length
    ? '<div class="agg-news">' + evidence.slice(0, 4).map((ev) => {
        const contribCls = ev.contribution > 0 ? 'up' : ev.contribution < 0 ? 'down' : 'flat';
        const titleNode = ev.url
          ? '<a href="' + esc(ev.url) + '" target="_blank" rel="noopener noreferrer">' + esc(ev.title) + '</a>'
          : '<span>' + esc(ev.title) + '</span>';
        return '<div class="agg-news-row">' +
          '<span class="tag">' + esc(ev.source || '资讯') + '</span>' +
          '<div class="agg-news-title">' + titleNode + '</div>' +
          '<span class="agg-news-date">' + esc(ev.date || '') + '</span>' +
          '<span class="agg-news-score ' + contribCls + '">' + (ev.contribution > 0 ? '+' : '') + Number(ev.contribution).toFixed(1) + '</span>' +
        '</div>';
      }).join('') + '</div>'
    : '<div class="agg-news-empty">' + (nlp.cached ? '近 30 天内未检索到以该股票为主角的显著事件公告或资讯。' : '本地尚未缓存该股公告/资讯，点击「拉取最新公告」可即时获取并用否定词规则评分。') + '</div>';

  return '<section class="panel agg-panel">' +
    '<div class="panel-head">' +
      '<div class="eyebrow">' + icon('zap') + 'OMNI SIGNALS</div>' +
      '<h3>全维策略与舆情聚合</h3>' +
      '<span class="sub">' + (ctx.asOf ? '策略截至 ' + esc(ctx.asOf) : '六因子 × 量价 × ML × NLP') + '</span>' +
      '<div class="spacer"></div>' +
      '<button class="btn sm" data-action="fetch-stock-news" data-code="' + esc(stock.code) + '"' + (fetchingNews ? ' disabled' : '') + '>' + icon('refresh') + (fetchingNews ? '拉取中…' : (nlp.cached ? '刷新公告/舆情' : '拉取最新公告')) + '</button>' +
    '</div>' +
    '<div class="agg-grid">' +
      '<div class="agg-card"><div class="agg-head"><span>六因子综合</span><em class="tag gold">#' + stock.rank + '</em></div>' +
        '<div class="agg-val gold">' + stock.score.toFixed(1) + '</div>' +
        '<div class="agg-sub">' + esc(profileLabel) + ' · ' + esc(stock.industry || '') + '</div></div>' +
      techCard + mlCard + nlpCard +
    '</div>' +
    evidenceHTML +
  '</section>';
}

function watchWorkspaceHTML(detail, state) {
  const stock = detail.stock;
  const meta = state.watchlistMeta || { groups: [{ id: 'default', name: '默认自选池', codes: state.watchlist || [] }], notes: {} };
  const groups = meta.groups || [];
  const note = (meta.notes && meta.notes[stock.code]) || (detail.watchMeta && detail.watchMeta.note) || { text: '', alertHigh: '', alertLow: '' };
  const alerts = (meta.alertsByCode && meta.alertsByCode[stock.code]) || (detail.watchMeta && detail.watchMeta.alerts) || [];

  const alertBanner = alerts.length
    ? '<div class="detail-alert-strip">' + icon('alert') + alerts.map((a) => '<span class="tag ' + (a.tone === 'down' ? 'green' : 'red') + '">' + esc(a.label) + '</span>').join('') + '</div>'
    : '';

  const groupChips = groups.map((g) => {
    const active = g.codes.includes(stock.code);
    return '<button class="group-toggle' + (active ? ' active' : '') + '" data-action="toggle-detail-group" data-code="' + esc(stock.code) + '" data-group-id="' + esc(g.id) + '">' +
      (active ? icon('check') : icon('plus')) + esc(g.name) +
    '</button>';
  }).join('');

  return '<section class="panel note-panel">' +
    '<div class="panel-head"><div class="eyebrow">' + icon('star') + 'RESEARCH WORKSPACE</div><h3>自选分组 · 研究笔记与提醒</h3><span class="sub">本地持久化</span></div>' +
    alertBanner +
    '<div class="note-body">' +
      '<div class="note-groups"><label>所属分组</label><div class="group-toggle-list">' + groupChips + '</div></div>' +
      '<div class="note-inputs">' +
        '<div class="note-field"><label>研究笔记</label><textarea class="input note-textarea" id="detailNoteText" rows="2" placeholder="记录关注逻辑、业绩催化、关键观察点…">' + esc(note.text || '') + '</textarea></div>' +
        '<div class="alert-price-fields">' +
          '<div class="note-field"><label>上限提醒价（突破/止盈 ¥）</label><input class="input" id="detailAlertHigh" type="number" step="0.01" min="0" value="' + (isNum(note.alertHigh) ? note.alertHigh : '') + '" placeholder="例如 ' + fmtPrice(stock.price ? stock.price * 1.08 : 0) + '" /></div>' +
          '<div class="note-field"><label>下限提醒价（关注/止损 ¥）</label><input class="input" id="detailAlertLow" type="number" step="0.01" min="0" value="' + (isNum(note.alertLow) ? note.alertLow : '') + '" placeholder="例如 ' + fmtPrice(stock.price ? stock.price * 0.93 : 0) + '" /></div>' +
          '<button class="btn primary sm" data-action="save-detail-note" data-code="' + esc(stock.code) + '" style="align-self:flex-end;height:34px">保存笔记与提醒</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
  '</section>';
}

export function renderDetail(state, profileLabel) {
  if (!state.detail) {
    if (state.detailError) {
      return '<div class="error-panel">' + icon('alert') + '<h3>个股数据加载失败</h3><p>' + esc(state.detailError) + '</p><button class="btn primary" data-action="retry-detail">重新加载</button><button class="btn ghost" data-action="back" style="margin-left:8px">返回</button></div>';
    }
    return detailSkeleton();
  }
  const detail = state.detail;
  const stock = detail.stock;
  const ind = detail.indicators;
  const plan = detail.plan;
  const narrative = detail.narrative;
  const watched = state.watchlist.includes(stock.code);
  const tags = (stock.tags || []).length
    ? stock.tags.map((tag) => '<span class="' + tagClass(tag) + '">' + esc(tag) + '</span>').join('')
    : '<span class="tag">多因子均衡</span>';

  const paragraphs = narrative.paragraphs.map((block) =>
    '<div class="narr-block"><div class="narr-label">' + esc(block.label) + '</div><p>' + esc(block.text) + '</p></div>'
  ).join('');
  const risks = narrative.risks.map((risk) => '<li>' + esc(risk) + '</li>').join('');

  const ranges = [[60, '3M'], [120, '6M'], [250, '1Y']].map(([count, label]) =>
    '<button class="range-tab ' + (state.chartCount === count ? 'active' : '') + '" data-range="' + count + '">' + label + '</button>').join('');
  const kMain = state.klineMain || 'MA';
  const kSub = state.klineSub || 'VOL';
  const mainPills = [['MA', 'MA'], ['BOLL', 'BOLL'], ['NONE', '隐藏']].map(([id, label]) =>
    '<button class="range-tab ' + (kMain === id ? 'active' : '') + '" data-kline-main="' + id + '">' + label + '</button>').join('');
  const subPills = [['VOL', 'VOL'], ['MACD', 'MACD'], ['KDJ', 'KDJ'], ['RSI', 'RSI']].map(([id, label]) =>
    '<button class="range-tab ' + (kSub === id ? 'active' : '') + '" data-kline-sub="' + id + '">' + label + '</button>').join('');

  return '<div class="detail view-enter">' +
    '<div class="detail-head">' +
      '<button class="back-btn" data-action="back" title="返回">' + icon('arrow-left') + '</button>' +
      '<div class="stock-id"><h2>' + esc(stock.name) + ' <span>' + esc(stock.code) + ' · ' + esc(stock.board) + '</span></h2><div class="tags">' + tags + '</div></div>' +
      '<div class="detail-price"><strong>' + fmtPrice(stock.price) + '</strong><span class="' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '　' + (isNum(stock.change) && stock.change > 0 ? '+' : '') + (isNum(stock.change) ? stock.change.toFixed(2) : '--') + '</span></div>' +
      '<div class="spacer"></div>' +
      '<div class="detail-actions">' +
        '<button class="btn ' + (watched ? 'primary' : '') + '" data-action="toggle-watch" data-code="' + esc(stock.code) + '">' + icon('star') + (watched ? '已自选' : '加自选') + '</button>' +
        '<button class="icon-btn" data-action="refresh-detail" title="刷新">' + icon('refresh') + '</button>' +
      '</div>' +
    '</div>' +
    strategyAggregateHTML(detail, state, profileLabel) +
    '<div class="detail-grid">' +
      '<section class="panel chart-panel">' +
        '<div class="chart-toolbar"><div class="range-tabs">' + ranges + '</div>' +
          '<div class="kline-pills"><div class="range-tabs">' + mainPills + '</div><div class="range-tabs">' + subPills + '</div></div>' +
        '</div>' +
        '<div class="chart-canvas-wrap"><div id="mainChart" class="kline-host"></div></div>' +
        '<div class="chart-foot"><span>前复权 · 日线 · 滚轮缩放</span><span>52 周区间 ' + fmtPrice(ind.low52) + ' — ' + fmtPrice(ind.high52) + '（分位 ' + ind.pos52 + '%）</span><span class="spacer"></span><span>支撑 ' + fmtPrice(ind.support) + ' · 压力 ' + fmtPrice(ind.resistance) + '</span></div>' +
      '</section>' +
      '<aside class="panel score-panel">' +
        '<div class="score-hero">' +
          '<div class="score-ring" style="--pct:' + Math.round(stock.score) + '"><div class="ring-inner"><b>' + stock.score.toFixed(1) + '</b><small>AI 综合分</small></div></div>' +
          '<div class="score-verdict"><div class="verdict-label">' + esc(narrative.verdict) + ' <em>全市场 #' + stock.rank + '</em></div><p>' + esc(profileLabel) + '权重 · 行业 ' + esc(stock.industry) + ' · 市值 ' + fmtCap(stock.mcap) + '</p></div>' +
        '</div>' +
        '<div class="radar-wrap"><div id="radarChart" class="radar-host"></div></div>' +
        '<div class="factor-bars">' + factorBarsHTML(stock.factors) + '</div>' +
        '<div class="metric-grid">' +
          metric('PE', isNum(stock.pe) && stock.pe > 0 ? stock.pe.toFixed(1) : '亏损') +
          metric('PB', isNum(stock.pb) ? stock.pb.toFixed(2) : '--') +
          metric('ROE', isNum(stock.roe) ? stock.roe.toFixed(1) + '%' : '--') +
          metric('营收同比', isNum(stock.revenueGrowth) ? fmtPct(stock.revenueGrowth, 1) : '--', tone(stock.revenueGrowth)) +
          metric('净利同比', isNum(stock.profitGrowth) ? fmtPct(stock.profitGrowth, 1) : '--', tone(stock.profitGrowth)) +
          metric('毛利率', isNum(stock.grossMargin) ? stock.grossMargin.toFixed(1) + '%' : '--') +
          metric('负债率', isNum(stock.debtRatio) ? stock.debtRatio.toFixed(1) + '%' : '--') +
          metric('总市值', fmtCap(stock.mcap)) +
          metric('流通市值', fmtCap(stock.floatMcap)) +
          metric('换手率', isNum(stock.turnover) ? stock.turnover.toFixed(2) + '%' : '--') +
          metric('量比', isNum(stock.volRatio) ? stock.volRatio.toFixed(2) : '--') +
          metric('52 周分位', ind.pos52 + '%') +
        '</div>' +
      '</aside>' +
    '</div>' +
    watchWorkspaceHTML(detail, state) +
    '<div class="detail-lower">' +
      '<section class="panel narrative-panel">' +
        '<div class="panel-head"><div class="eyebrow">' + icon('sparkles') + 'AI RESEARCH</div><h3>AI 研判摘要</h3><span class="sub">本地六因子模型生成</span></div>' +
        paragraphs +
        '<div class="narr-block"><div class="narr-label">风险清单</div><ul class="risk-list">' + risks + '</ul></div>' +
      '</section>' +
      '<aside class="panel plan-panel">' +
        '<div class="panel-head"><h3>AI 交易计划</h3><span class="sub">研究参考</span><div class="spacer"></div><span class="tag gold">' + esc(plan.horizon) + '</span></div>' +
        '<div class="plan-body">' +
          '<div class="plan-verdict"><span>建议仓位（占总资金）</span><b>' + plan.positionPct + '%</b></div>' +
          '<div class="plan-grid">' +
            '<div class="plan-item"><label>买入观察区间</label><b>' + fmtPrice(plan.entryLow) + ' — ' + fmtPrice(plan.entryHigh) + '</b></div>' +
            '<div class="plan-item stop"><label>结构止损</label><b>' + fmtPrice(plan.stop) + '</b></div>' +
            '<div class="plan-item target"><label>目标价 1</label><b>' + fmtPrice(plan.target1) + '</b></div>' +
            '<div class="plan-item target"><label>目标价 2</label><b>' + fmtPrice(plan.target2) + '</b></div>' +
          '</div>' +
          planScale(plan, stock.price) +
          '<div class="plan-stats"><div><label>盈亏比</label><b>1 : ' + plan.rr.toFixed(1) + '</b></div><div><label>止损空间</label><b class="down">-' + plan.riskPct.toFixed(1) + '%</b></div><div><label>目标空间</label><b class="up">+' + plan.rewardPct.toFixed(1) + '%</b></div></div>' +
          '<p class="plan-note" style="margin-top:9px">' + esc(plan.note) + '</p>' +
        '</div>' +
      '</aside>' +
    '</div>' +
    '<section class="panel deep-panel">' +
      '<div class="deep-head"><div class="ai-badge">' + icon('cpu') + 'LLM</div><div><h3 style="margin:0;font-size:13px">大模型深度研判</h3><span class="sub" style="color:#5f6b80;font-size:9.5px">接入 DeepSeek / OpenAI 兼容接口，生成结构化研究简报</span></div><div class="spacer"></div><span class="tag ' + (state.settings.llm.hasKey ? 'green' : '') + '">' + (state.settings.llm.hasKey ? '已配置 · ' + esc(state.settings.llm.model) : '未配置模型') + '</span></div>' +
      '<div class="deep-body" id="deepArea">' + deepAreaHTML(state) + '</div>' +
    '</section>' +
    '</div>';
}

export function drawDetailCharts(state) {
  const detail = state.detail;
  if (!detail) return;
  const host = document.getElementById('mainChart');
  if (host) {
    state.klineCtrl = drawCandles(host, detail.bars, {
      code: detail.stock.code,
      count: state.chartCount,
      mainIndicator: state.klineMain || 'MA',
      subIndicator: state.klineSub || 'VOL'
    });
  }
  const radar = document.getElementById('radarChart');
  if (radar) drawRadar(radar, detail.stock.factors);
}
