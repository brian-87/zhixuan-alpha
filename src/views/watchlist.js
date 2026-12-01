'use strict';

import { esc, fmtPct, fmtPrice, icon, isNum, scoreTone, tagClass, tone } from '../utils.js';

export function renderSidebarWatchGroups(state) {
  const container = document.getElementById('watchNavSub');
  if (!container) return;
  const groups = (state.watchlistMeta && state.watchlistMeta.groups) || [{ id: 'default', name: '默认自选池', codes: state.watchlist || [] }];
  const activeGroup = state.watchlistGroup || 'all';
  const activeView = state.view === 'watchlist';
  container.innerHTML = groups.map((group) => {
    const active = activeView && (activeGroup === group.id || (activeGroup === 'all' && group.id === 'default' && groups.length === 1));
    return '<button class="nav-sub-item' + (active ? ' active' : '') + '" data-watch-group="' + esc(group.id) + '"><i></i><span>' + esc(group.name) + '</span><em>' + group.codes.length + '</em></button>';
  }).join('');
}

export function renderWatchlist(state) {
  const meta = state.watchlistMeta || {
    groups: [{ id: 'default', name: '默认自选池', codes: state.watchlist || [] }],
    notes: {},
    alertsByCode: {},
    alertCount: 0
  };
  const groups = meta.groups || [];
  const activeGroupId = state.watchlistGroup || 'all';
  const activeGroup = activeGroupId === 'all' ? null : groups.find((g) => g.id === activeGroupId) || null;
  const targetCodes = activeGroup ? activeGroup.codes : state.watchlist;

  const groupTabs = '<div class="watch-group-bar">' +
    '<button class="btn sm' + (activeGroupId === 'all' ? ' primary' : '') + '" data-select-watch-group="all">全部自选 <em>' + state.watchlist.length + '</em></button>' +
    groups.map((g) =>
      '<button class="btn sm' + (activeGroupId === g.id ? ' primary' : '') + '" data-select-watch-group="' + esc(g.id) + '">' + esc(g.name) + ' <em>' + g.codes.length + '</em></button>'
    ).join('') +
    '<div class="spacer"></div>' +
    '<button class="btn sm" data-action="new-watch-group">' + icon('plus') + '新建分组</button>' +
    (activeGroup && activeGroup.id !== 'default'
      ? '<button class="btn sm" data-action="rename-watch-group" data-group-id="' + esc(activeGroup.id) + '">重命名</button>' +
        '<button class="btn sm ghost" data-action="delete-watch-group" data-group-id="' + esc(activeGroup.id) + '">删除分组</button>'
      : '') +
  '</div>';

  if (!state.watchlist.length) {
    return '<div class="watchlist view-enter">' +
      '<div class="watch-head"><div><h2>自选组合</h2><p>支持多分组管理、个股研究笔记与价位/负面公告提醒</p></div><div class="spacer"></div><button class="btn sm" data-action="go-screener">' + icon('sliders') + 'AI 选股</button></div>' +
      groupTabs +
      '<div class="panel"><div class="empty-state" style="padding:72px 20px">' +
      '<div class="orb">' + icon('star') + '</div><h4>还没有自选股</h4><p>在 AI 精选或个股研判页点击「加自选」，就能在这里按分组跟踪评分、笔记与提醒。</p>' +
      '<button class="btn primary" data-action="go-screener">浏览 AI 精选</button></div></div></div>';
  }

  if (!state.overview) {
    return '<div class="watchlist"><div class="skeleton" style="height:42px;width:260px"></div><div class="watch-grid">' +
      Array.from({ length: 3 }, () => '<div class="skeleton" style="height:160px;border-radius:14px"></div>').join('') + '</div></div>';
  }

  const stockByCode = new Map((state.overview.watchlist || []).map((s) => [s.code, s]));
  const visibleStocks = targetCodes.map((code) => stockByCode.get(code)).filter(Boolean);

  const triggeredAlerts = [];
  for (const stock of visibleStocks) {
    const alerts = (meta.alertsByCode && meta.alertsByCode[stock.code]) || stock.alerts || [];
    for (const a of alerts) {
      triggeredAlerts.push({ code: stock.code, name: stock.name, ...a });
    }
  }

  const alertStripHTML = triggeredAlerts.length
    ? '<div class="watch-alerts panel">' +
        '<div class="wa-head">' + icon('alert') + '<b>提醒触发（' + triggeredAlerts.length + '）</b><span>价格提醒与本地 NLP 负面公告联动监测</span></div>' +
        '<div class="wa-list">' + triggeredAlerts.slice(0, 8).map((item) =>
          '<button class="wa-pill ' + esc(item.tone || 'risk') + '" data-code="' + esc(item.code) + '">' +
            '<b>' + esc(item.name) + '</b><span>' + esc(item.label) + '</span>' +
          '</button>'
        ).join('') + '</div>' +
      '</div>'
    : '';

  const cards = visibleStocks.length
    ? visibleStocks.map((stock) => {
        const note = (meta.notes && meta.notes[stock.code]) || stock.note || null;
        const alerts = (meta.alertsByCode && meta.alertsByCode[stock.code]) || stock.alerts || [];
        const belongGroups = groups.filter((g) => g.codes.includes(stock.code));
        const tags = (stock.tags || []).slice(0, 2).map((tag) => '<span class="' + tagClass(tag) + '">' + esc(tag) + '</span>').join('');
        const alertTags = alerts.slice(0, 2).map((a) => '<span class="tag ' + (a.tone === 'down' ? 'green' : 'red') + '">' + esc(a.label) + '</span>').join('');
        const priceRange = note && (note.alertHigh != null || note.alertLow != null)
          ? '<div class="watch-alert-targets">' +
              (note.alertHigh != null ? '<span>上限 <b>¥' + note.alertHigh.toFixed(2) + '</b></span>' : '') +
              (note.alertLow != null ? '<span>下限 <b>¥' + note.alertLow.toFixed(2) + '</b></span>' : '') +
            '</div>'
          : '';
        const notePreview = note && note.text
          ? '<div class="watch-note-preview">' + esc(note.text.slice(0, 68)) + (note.text.length > 68 ? '…' : '') + '</div>'
          : '';
        const groupChips = belongGroups.map((g) => '<span class="tag">' + esc(g.name) + '</span>').join('');
        return '<article class="watch-card' + (alerts.length ? ' has-alert' : '') + '" data-code="' + esc(stock.code) + '">' +
          '<div class="top"><div><b>' + esc(stock.name) + '</b><span>' + esc(stock.code) + ' · ' + esc(stock.board) + '</span></div>' +
          '<span class="score-badge ' + scoreTone(stock.score) + '">' + stock.score.toFixed(1) + '</span>' +
          '<button class="watch-remove" data-action="remove-watch" data-code="' + esc(stock.code) + '" title="移除">' + icon('trash') + '</button></div>' +
          '<div class="quote"><strong>' + fmtPrice(stock.price) + '</strong><span class="' + tone(stock.pct) + '">' + fmtPct(stock.pct) + '</span></div>' +
          '<div class="watch-tags-line">' + alertTags + tags + '</div>' +
          priceRange +
          notePreview +
          '<div class="watch-card-foot">' +
            '<div class="watch-group-chips">' + groupChips + '</div>' +
            '<button class="watch-edit-btn" data-action="open-note-modal" data-code="' + esc(stock.code) + '" title="分组 / 笔记 / 提醒">笔记/提醒</button>' +
          '</div>' +
          '<div class="meta"><span>PE <b>' + (isNum(stock.pe) && stock.pe > 0 ? stock.pe.toFixed(1) : '亏损') + '</b></span><span>60日 <b class="' + tone(stock.mom60) + '">' + fmtPct(stock.mom60) + '</b></span><span>' + esc(stock.industry) + '</span></div>' +
          '</article>';
      }).join('')
    : '<div class="panel"><div class="empty-state" style="padding:56px 20px"><div class="orb">' + icon('star') + '</div><h4>该分组暂无自选股</h4><p>可以在个股研判页或点击其他自选卡片上的「笔记/提醒」将标的归入「' + esc(activeGroup ? activeGroup.name : '') + '」。</p></div></div>';

  return '<div class="watchlist view-enter">' +
    '<div class="watch-head"><div><h2>自选组合</h2><p>' + (activeGroup ? '当前分组：' + esc(activeGroup.name) + '（' + visibleStocks.length + ' 只）' : '共 ' + state.watchlist.length + ' 只 · ' + groups.length + ' 个分组') + ' · 评分与提醒随行情更新</p></div><div class="spacer"></div><button class="btn sm" data-action="go-screener">' + icon('sliders') + 'AI 选股</button></div>' +
    groupTabs +
    alertStripHTML +
    (visibleStocks.length ? '<div class="watch-grid">' + cards + '</div>' : cards) +
    '<div style="color:#465166;font-size:9px">自选分组、研究笔记与价位提醒保存在本地 watchlist-meta.json；负面公告提醒基于本地 NLP 缓存。</div>' +
    '</div>';
}
