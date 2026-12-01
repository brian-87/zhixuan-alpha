'use strict';

import { Tabulator } from '../vendor/tabulator.esm.js';
import { clamp, esc, fmtCap, fmtInt, fmtPct, fmtPrice, icon, isNum, tagClass, tone } from '../utils.js';

let activeTable = null;
let activeTableHost = null;

export function filteredStocks(state) {
  if (!state.stocks) return [];
  const f = state.filters;
  const q = f.q.trim().toLowerCase();
  let list = state.stocks.stocks.filter((stock) => {
    if (f.board !== '全部' && stock.board !== f.board) return false;
    if (f.industry !== '全部' && stock.industry !== f.industry) return false;
    if (stock.score < f.minScore) return false;
    if (f.maxPe > 0 && (!isNum(stock.pe) || stock.pe <= 0 || stock.pe > f.maxPe)) return false;
    if (f.minMcap > 0 && (!isNum(stock.mcap) || stock.mcap < f.minMcap * 1e8)) return false;
    if (f.minMom60 > -50 && (!isNum(stock.mom60) || stock.mom60 < f.minMom60)) return false;
    if (q && !(stock.name.toLowerCase().includes(q) || stock.code.includes(q) || (stock.industry || '').toLowerCase().includes(q))) return false;
    return true;
  });
  const key = state.sort.key;
  const dir = state.sort.dir === 'desc' ? -1 : 1;
  list = [...list].sort((a, b) => {
    let av = a[key];
    let bv = b[key];
    if (key === 'pe') {
      av = isNum(av) && av > 0 ? av : Infinity;
      bv = isNum(bv) && bv > 0 ? bv : Infinity;
    }
    if (key === 'mcap' || key === 'amount') {
      av = isNum(av) ? av : -Infinity;
      bv = isNum(bv) ? bv : -Infinity;
    }
    if (!isNum(av) && !isNum(bv)) return 0;
    if (!isNum(av)) return 1;
    if (!isNum(bv)) return -1;
    return (av - bv) * dir;
  });
  return list;
}

function factorMini(factors) {
  if (!factors) return '';
  const values = [factors.trend, factors.value, factors.quality, factors.flow, factors.liquidity, factors.risk];
  return '<span class="factor-mini">' + values.map((value) => {
    const cls = value >= 75 ? 'hot' : value >= 55 ? 'on' : '';
    const height = clamp((value / 100) * 12, 3, 12);
    return '<i class="' + cls + '" style="height:' + height.toFixed(1) + 'px"></i>';
  }).join('') + '</span>';
}

export function destroyScreenerTable() {
  if (activeTable) {
    try { activeTable.destroy(); } catch {}
    activeTable = null;
  }
  activeTableHost = null;
}

export function exportScreenerCSV() {
  if (!activeTable) return false;
  activeTable.download('csv', 'zhixuan-screener.csv');
  return true;
}

function buildColumns() {
  return [
    {
      title: '股票',
      field: 'name',
      frozen: true,
      width: 204,
      minWidth: 170,
      headerSort: false,
      formatter: (cell) => {
        const stock = cell.getRow().getData();
        return '<div class="stock-cell"><span class="rank">' + stock.rank + '</span><div class="nm"><b>' + esc(stock.name) + '</b><span>' + esc(stock.code) + ' · ' + esc(stock.board) + '</span></div></div>';
      }
    },
    {
      title: '现价',
      field: 'price',
      hozAlign: 'right',
      width: 82,
      formatter: (cell) => '<span class="mono">' + fmtPrice(cell.getValue()) + '</span>'
    },
    {
      title: '涨跌幅',
      field: 'pct',
      hozAlign: 'right',
      width: 88,
      formatter: (cell) => {
        const v = cell.getValue();
        return '<span class="mono ' + tone(v) + '">' + fmtPct(v) + '</span>';
      }
    },
    {
      title: 'AI 评分',
      field: 'score',
      hozAlign: 'right',
      width: 122,
      formatter: (cell) => {
        const v = Number(cell.getValue() || 0);
        return '<div class="score-cell"><b>' + v.toFixed(1) + '</b><span class="track"><i style="width:' + clamp(v, 0, 100) + '%"></i></span></div>';
      }
    },
    {
      title: '六维因子',
      field: 'factors',
      headerSort: false,
      hozAlign: 'center',
      width: 88,
      formatter: (cell) => factorMini(cell.getValue()),
      accessorDownload: (v) => (v ? [v.trend, v.value, v.quality, v.flow, v.liquidity, v.risk].join('/') : '')
    },
    {
      title: '60 日',
      field: 'mom60',
      hozAlign: 'right',
      width: 84,
      formatter: (cell) => {
        const v = cell.getValue();
        return '<span class="mono ' + tone(v) + '">' + fmtPct(v) + '</span>';
      }
    },
    {
      title: 'PE',
      field: 'pe',
      hozAlign: 'right',
      width: 78,
      sorter: (a, b) => {
        const av = isNum(a) && a > 0 ? a : Infinity;
        const bv = isNum(b) && b > 0 ? b : Infinity;
        return av - bv;
      },
      formatter: (cell) => {
        const v = cell.getValue();
        return '<span class="mono">' + (isNum(v) && v > 0 ? v.toFixed(1) : '亏损') + '</span>';
      }
    },
    {
      title: '总市值',
      field: 'mcap',
      hozAlign: 'right',
      width: 92,
      formatter: (cell) => '<span class="mono">' + fmtCap(cell.getValue()) + '</span>'
    },
    {
      title: '换手',
      field: 'turnover',
      hozAlign: 'right',
      width: 78,
      formatter: (cell) => {
        const v = cell.getValue();
        return '<span class="mono">' + (isNum(v) ? v.toFixed(1) + '%' : '--') + '</span>';
      }
    },
    {
      title: '行业',
      field: 'industry',
      width: 112,
      formatter: (cell) => '<span style="color:#9aa6ba">' + esc(cell.getValue() || '--') + '</span>'
    },
    {
      title: '标签',
      field: 'tags',
      headerSort: false,
      minWidth: 146,
      formatter: (cell) => {
        const tags = (cell.getValue() || []).slice(0, 2);
        return '<div class="tag-cell">' + tags.map((tag) => '<span class="' + tagClass(tag) + '">' + esc(tag) + '</span>').join('') + '</div>';
      },
      accessorDownload: (v) => (Array.isArray(v) ? v.join(';') : '')
    }
  ];
}

export function renderScreenerTableOnly(state, onSelectStock) {
  const list = filteredStocks(state);
  const bar = document.getElementById('resultBar');
  if (bar) {
    bar.innerHTML = '符合条件 <b>' + fmtInt(list.length) + '</b> 只 <span class="dotline" style="width:1px;height:10px;background:rgba(255,255,255,0.08)"></span> 全市场 ' + fmtInt(state.stocks.stocks.length) + ' 只 <span class="spacer"></span>' +
      '<span class="legend"><span><i style="background:#e8c37f"></i>评分</span><span><i style="background:#ff6b81"></i>因子≥75</span></span>' +
      '<button class="btn sm" data-action="export-screener-csv" style="margin-left:10px">' + icon('download') + '导出 CSV</button>';
  }
  const pager = document.getElementById('screenerPager');
  if (pager) pager.innerHTML = '';

  const tableHost = document.getElementById('screenerTable');
  if (!tableHost) return;

  if (!list.length) {
    destroyScreenerTable();
    tableHost.innerHTML = '<div class="panel"><div class="empty-state"><div class="orb">' + icon('sliders') + '</div><h4>没有符合条件的股票</h4><p>尝试降低 AI 评分阈值、放宽 PE 或市值限制，或重置全部筛选条件。</p><button class="btn sm" data-action="reset-filters">重置筛选</button></div></div>';
    return;
  }

  if (activeTable && activeTableHost === tableHost && document.body.contains(tableHost)) {
    activeTable.replaceData(list);
    return;
  }

  destroyScreenerTable();
  tableHost.innerHTML = '';

  const table = new Tabulator(tableHost, {
    data: list,
    height: 'calc(100vh - 306px)',
    minHeight: 380,
    layout: 'fitDataStretch',
    renderVertical: 'virtual',
    placeholder: '没有符合条件的股票',
    resizableColumnFit: false,
    columnDefaults: {
      resizable: true
    },
    rowFormatter: (row) => {
      const d = row.getData();
      if (d && d.code) row.getElement().dataset.code = d.code;
    },
    columns: buildColumns()
  });

  table.on('rowClick', (_e, row) => {
    const d = row.getData();
    if (!d || !d.code) return;
    if (typeof onSelectStock === 'function') {
      onSelectStock(d.code);
    } else {
      window.location.hash = '#/stock/' + d.code;
    }
  });

  activeTable = table;
  activeTableHost = tableHost;
}

function rangeField(label, key, min, max, step, value, suffix) {
  const display = value <= min && key === 'minMom60' ? '不限' : String(value) + (suffix || '');
  return '<div class="range-field"><span>' + esc(label) + '</span>' +
    '<input type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '" data-filter-range="' + key + '" />' +
    '<output data-output="' + key + '">' + esc(display) + '</output></div>';
}

export function renderScreener(state, profileLabel) {
  if (!state.stocks) {
    destroyScreenerTable();
    if (state.error) {
      return '<div class="error-panel">' + icon('alert') + '<h3>选股数据加载失败</h3><p>' + esc(state.error) + '</p><button class="btn primary" data-action="retry">重新加载</button></div>';
    }
    return '<div class="screener"><div class="loading-block">' +
      '<div class="skeleton" style="height:34px;width:320px"></div>' +
      '<div class="skeleton" style="height:88px;border-radius:14px"></div>' +
      '<div class="skeleton" style="height:520px;border-radius:14px"></div>' +
      '</div></div>';
  }
  const profiles = (state.bootstrap && state.bootstrap.profiles) || {};
  const profileButtons = ['conservative', 'balanced', 'aggressive'].map((key) => {
    const profile = profiles[key];
    if (!profile) return '';
    return '<button data-profile="' + key + '" class="' + (state.settings.riskProfile === key ? 'active' : '') + '">' + esc(profile.label) + '</button>';
  }).join('');
  const industries = state.industries.map((name) => '<option value="' + esc(name) + '"' + (state.filters.industry === name ? ' selected' : '') + '>' + esc(name) + '</option>').join('');
  const peOptions = [[0, '不限'], [15, '≤ 15'], [30, '≤ 30'], [50, '≤ 50'], [100, '≤ 100']].map(([value, label]) =>
    '<option value="' + value + '"' + (state.filters.maxPe === value ? ' selected' : '') + '>' + label + '</option>').join('');
  const boards = ['全部', '沪主板', '深主板', '创业板', '科创板', '北交所'].map((board) =>
    '<button data-board="' + board + '" class="' + (state.filters.board === board ? 'active' : '') + '">' + board + '</button>').join('');

  return '<div class="screener view-enter">' +
    '<div class="screener-top">' +
      '<div class="profile-switch">' + profileButtons + '</div>' +
      '<div class="screener-summary"><span>已扫描 <b>' + fmtInt(state.stocks.stocks.length) + '</b> 只 A 股</span><span class="dotline"></span><span>' + esc(profileLabel) + '</span><span class="dotline"></span><span>市场 <b>' + esc(state.stocks.regime.label) + '</b></span></div>' +
      '<div class="spacer"></div>' +
      '<div class="searchbox" style="width:236px">' + icon('search') + '<input id="screenerSearch" type="text" placeholder="筛选名称 / 代码 / 行业" value="' + esc(state.filters.q) + '" spellcheck="false" /></div>' +
    '</div>' +
    '<div class="filter-panel">' +
      '<div class="filter-row">' +
        '<div class="board-tabs">' + boards + '</div>' +
        '<label class="field">' + icon('grid') + '行业 <select data-filter="industry"><option value="全部">全部行业</option>' + industries + '</select></label>' +
        '<label class="field">' + icon('activity') + 'PE <select data-filter="maxPe">' + peOptions + '</select></label>' +
        rangeField('AI 评分 ≥', 'minScore', 0, 90, 5, state.filters.minScore, '') +
        '<button class="reset" data-action="reset-filters">重置条件</button>' +
      '</div>' +
      '<div class="filter-row">' +
        rangeField('市值 ≥', 'minMcap', 0, 500, 50, state.filters.minMcap, ' 亿') +
        rangeField('60 日涨幅 ≥', 'minMom60', -50, 50, 5, state.filters.minMom60, '%') +
        '<span class="hint">提示：左侧股票列已冻结，支持虚拟滚动、表头排序、拖拽列宽与导出 CSV。</span>' +
      '</div>' +
    '</div>' +
    '<div class="result-bar" id="resultBar"></div>' +
    '<div id="screenerTable" class="screener-table-host"></div>' +
    '<div id="screenerPager"></div>' +
    '</div>';
}
