'use strict';

import { drawSectorTreemap, drawSpark } from '../charts.js';
import { $$, clamp, esc, fmtAmount, fmtInt, fmtPct, fmtPrice, icon, isNum, tagClass, timeOf, tone } from '../utils.js';

function statCard(label, value, sub, accent, iconName) {
  return '<div class="stat-card' + (accent ? ' accent' : '') + '">' +
    '<div class="stat-label">' + icon(iconName) + esc(label) + '</div>' +
    '<div class="stat-value">' + value + '</div>' +
    '<div class="stat-sub">' + esc(sub) + '</div>' +
    '</div>';
}

export function dashboardSkeleton() {
  return '<div class="dash">' +
    '<div class="hero">' +
      '<div class="skeleton" style="height:224px;border-radius:18px"></div>' +
      '<div class="stat-grid">' + Array.from({ length: 4 }, () => '<div class="skeleton" style="height:106px;border-radius:15px"></div>').join('') + '</div>' +
    '</div>' +
    '<div class="index-grid">' + Array.from({ length: 8 }, () => '<div class="skeleton" style="height:92px;border-radius:14px"></div>').join('') + '</div>' +
    '<div class="dash-columns"><div class="skeleton" style="height:540px;border-radius:18px"></div><div class="skeleton" style="height:540px;border-radius:18px"></div></div>' +
    '</div>';
}

export function renderDashboard(state, profileLabel) {
  const data = state.overview;
  if (!data) {
    if (state.error) {
      return '<div class="error-panel">' + icon('alert') + '<h3>行情数据加载失败</h3><p>' + esc(state.error) + '</p><button class="btn primary" data-action="retry">重新加载</button></div>';
    }
    return dashboardSkeleton();
  }
  const b = data.breadth;
  const upPct = b.total ? (b.up / b.total) * 100 : 0;
  const downPct = b.total ? (b.down / b.total) * 100 : 0;
  const flatPct = Math.max(0, 100 - upPct - downPct);
  const maxSectorPct = Math.max(...data.sectors.map((s) => Math.abs(s.pct || 0)), 1);

  const indices = (data.indices || []).map((item) => {
    const t = tone(item.pct);
    return '<div class="index-card">' +
      '<div class="top"><span class="name">' + esc(item.short || item.name) + '</span><span class="pct ' + t + '">' + fmtPct(item.pct) + '</span></div>' +
      '<div class="price">' + (isNum(item.price) ? item.price.toFixed(2) : '--') + '</div>' +
      '<canvas class="spark" data-spark-index="' + esc(item.code) + '"></canvas>' +
      '</div>';
  }).join('');

  const picks = (data.picks || []).map((stock, index) => {
    const tags = (stock.tags || []).slice(0, 2).map((tag) => '<span class="' + tagClass(tag) + '">' + esc(tag) + '</span>').join('');
    return '<div class="pick-row" data-code="' + esc(stock.code) + '">' +
      '<div class="pick-rank">' + String(index + 1).padStart(2, '0') + '</div>' +
      '<div class="pick-main">' +
      '<div class="pick-title"><strong>' + esc(stock.name) + '</strong><span>' + esc(stock.code) + ' · ' + esc(stock.board) + '</span></div>' +
      '<div class="pick-tags">' + tags + '</div>' +
      '</div>' +
      '<canvas class="pick-spark" data-spark-pick="' + esc(stock.code) + '"></canvas>' +
      '<div class="pick-score"><div class="score-line"><b>' + stock.score.toFixed(1) + '</b><span>AI</span></div><div class="score-track"><i style="width:' + clamp(stock.score, 0, 100) + '%"></i></div></div>' +
      '<div class="pick-quote"><strong>' + fmtPrice(stock.price) + '</strong><span class="' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '</span></div>' +
      icon('chevron-right', 'chev') +
      '</div>';
  }).join('');

  const sectors = (data.sectors || []).slice(0, 8).map((sector, index) => {
    const up = (sector.pct || 0) >= 0;
    return '<div class="sector-row ' + (up ? '' : 'down') + '" data-sector="' + esc(sector.name) + '">' +
      '<span class="sector-idx">' + String(index + 1).padStart(2, '0') + '</span>' +
      '<div><div class="sector-name">' + esc(sector.name) + '</div>' +
      '<div class="sector-leader">领涨 <b>' + esc(sector.leader || '--') + '</b><em>' + fmtPct(sector.leaderPct) + '</em></div></div>' +
      '<div class="sector-bar"><i style="width:' + clamp((Math.abs(sector.pct || 0) / maxSectorPct) * 100, 4, 100) + '%"></i></div>' +
      '<span class="sector-pct ' + tone(sector.pct) + '">' + fmtPct(sector.pct) + '</span>' +
      '</div>';
  }).join('');

  const watchRows = (data.watchlist || []).slice(0, 5).map((stock) => {
    const hasAlert = Array.isArray(stock.alerts) && stock.alerts.length > 0;
    return '<div class="watch-mini-row" data-code="' + esc(stock.code) + '">' +
      '<div class="w-name"><b>' + esc(stock.name) + (hasAlert ? '<span class="alert-dot" title="' + esc(stock.alerts[0].label) + '"></span>' : '') + '</b><span>' + esc(stock.code) + (hasAlert ? ' · ' + esc(stock.alerts[0].label) : '') + '</span></div>' +
      '<div class="w-price">' + fmtPrice(stock.price) + '<em class="' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '</em></div>' +
      '</div>';
  }).join('');

  const watchBody = data.watchlist && data.watchlist.length
    ? '<div class="watch-mini">' + watchRows + '</div>'
    : '<div class="empty-state" style="padding:22px 10px 16px">' +
      '<div class="orb">' + icon('star') + '</div>' +
      '<p>还没有自选股，点击任意个股右上角「加自选」开始跟踪。</p>' +
      '<button class="btn sm" data-action="go-screener">去 AI 选股</button>' +
      '</div>';

  const alertCount = (state.watchlistMeta && state.watchlistMeta.alertCount) || 0;

  const sectorMode = state.sectorViewMode || 'treemap';
  const sectorBody = sectorMode === 'list'
    ? '<div class="panel-body sector-list">' + sectors + '</div>'
    : '<div class="panel-body"><div id="sectorTreemap" class="sector-treemap"></div></div>';

  return '<div class="dash view-enter">' +
    '<div class="hero">' +
      '<article class="regime-card">' +
        '<div class="eyebrow">' + icon('sparkles') + 'AI MARKET RADAR<span class="live">· 实时</span></div>' +
        '<div class="regime-top">' +
          '<div class="regime-main">' +
            '<div class="regime-title"><span class="regime-label ' + esc(data.regime.tone) + '">' + esc(data.regime.label) + '</span><h2>' + data.regime.score + '</h2><span class="score-num">/ 100</span></div>' +
            '<p class="regime-narrative">' + esc(data.regime.narrative) + '</p>' +
          '</div>' +
          '<div class="position-box"><span>建议总仓位</span><strong>' + esc(data.regime.position) + '</strong><small>基于市场广度与指数趋势动态调整</small></div>' +
        '</div>' +
        '<div class="regime-foot">' +
          '<div class="breadth-bar"><i class="up-bar" style="width:' + upPct + '%"></i><i class="flat-bar" style="width:' + flatPct + '%"></i><i class="down-bar" style="width:' + downPct + '%"></i></div>' +
          '<span><b class="tick">' + fmtInt(b.up) + '</b> 涨</span><span><b class="tick">' + fmtInt(b.down) + '</b> 跌</span>' +
          '<span>涨停 <b class="tick up">' + b.limitUp + '</b></span><span>跌停 <b class="tick down">' + b.limitDown + '</b></span>' +
        '</div>' +
      '</article>' +
      '<div class="stat-grid">' +
        statCard('上涨家数', '<span class="up">' + fmtInt(b.up) + '</span>', '上涨占比 ' + (b.upRatio * 100).toFixed(1) + '%', false, 'activity') +
        statCard('涨停家数', '<span class="up">' + b.limitUp + '</span>', '跌停 ' + b.limitDown + ' 家 · 情绪强度', false, 'zap') +
        statCard('全市场成交额', fmtAmount(b.totalAmount).replace(' 万亿', '<small style="font-size:9px"> 万亿</small>'), '沪深京合计 · ' + fmtInt(b.total) + ' 只', false, 'wallet') +
        statCard('涨跌中位数', '<span class="' + tone(b.medianPct) + '">' + fmtPct(b.medianPct) + '</span>', '今日全市场中位表现', true, 'info') +
      '</div>' +
    '</div>' +
    '<div class="index-grid">' + indices + '</div>' +
    '<div class="dash-columns">' +
      '<section class="panel picks-panel">' +
        '<div class="panel-head">' +
          '<div class="eyebrow">' + icon('sparkles') + 'AI PICKS</div>' +
          '<h3>AI 今日精选</h3><span class="sub">' + esc(profileLabel) + ' · 行业分散</span>' +
          '<div class="spacer"></div>' +
          '<button class="link-btn" data-action="go-screener">全部选股' + icon('arrow-up-right') + '</button>' +
        '</div>' +
        '<div class="picks-list">' + (picks || '<div class="empty-state"><p>当前市场环境下没有满足条件的标的，建议降低筛选阈值或等待情绪修复。</p></div>') + '</div>' +
        '<div class="picks-foot"><span>' + icon('shield') + ' 已过滤 ST、次新、涨停、低流动性与北交所标的</span><span class="dotline"></span><span>更新 ' + timeOf(data.updatedAt) + '</span></div>' +
      '</section>' +
      '<aside class="dash-side">' +
        '<section class="panel">' +
          '<div class="panel-head"><h3>行业热度</h3><span class="sub">按日涨幅</span><div class="spacer"></div>' +
          '<div class="sector-mode-switch">' +
            '<button class="' + (sectorMode === 'treemap' ? 'active' : '') + '" data-sector-mode="treemap">热力图</button>' +
            '<button class="' + (sectorMode === 'list' ? 'active' : '') + '" data-sector-mode="list">列表</button>' +
          '</div>' +
          '<button class="link-btn" data-action="go-screener" style="margin-left:8px">全部' + icon('chevron-right') + '</button></div>' +
          sectorBody +
        '</section>' +
        '<section class="panel">' +
          '<div class="panel-head"><h3>我的自选</h3><span class="sub">' + state.watchlist.length + ' 只' + (alertCount ? ' · <span class="up">' + alertCount + ' 提醒</span>' : '') + '</span><div class="spacer"></div><button class="link-btn" data-action="go-watchlist">管理' + icon('chevron-right') + '</button></div>' +
          '<div class="panel-body">' + watchBody + '</div>' +
        '</section>' +
      '</aside>' +
    '</div>' +
    '<div style="display:flex;justify-content:space-between;color:#465166;font-size:9px;padding:0 2px 4px"><span>数据来源：东方财富公开行情 · 扫描 ' + fmtInt(data.stats.scanned) + ' 只 A 股 · 模型 ' + esc(profileLabel) + '</span><span>' + (data.stale ? '当前为缓存数据' : '行情实时更新') + ' · 仅供研究，不构成投资建议</span></div>' +
    '</div>';
}

export function drawDashboardCharts(state, onSelectSector) {
  const data = state.overview;
  if (!data) return;
  for (const canvas of $$('[data-spark-index]')) {
    const index = data.indices.find((item) => item.code === canvas.dataset.sparkIndex);
    if (index && index.spark && index.spark.length) drawSpark(canvas, index.spark, index.pct >= 0 ? '#ff6b81' : '#35c98f');
  }
  for (const canvas of $$('[data-spark-pick]')) {
    const pick = data.picks.find((item) => item.code === canvas.dataset.sparkPick);
    if (pick && pick.spark && pick.spark.length) drawSpark(canvas, pick.spark, pick.pct >= 0 ? '#ff6b81' : '#35c98f');
  }
  const treemapEl = document.getElementById('sectorTreemap');
  if (treemapEl && data.sectors && data.sectors.length) {
    drawSectorTreemap(treemapEl, data.sectors, onSelectSector);
  }
}
