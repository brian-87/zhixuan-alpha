import * as klinecharts from './vendor/klinecharts.esm.js';
import {
  createChart,
  AreaSeries,
  LineSeries,
  ColorType,
  LineStyle
} from './vendor/lightweight-charts.esm.js';
import echarts from './vendor/echarts.esm.js';

const UP = '#ff6b81';
const DOWN = '#35c98f';
const GOLD = '#e8c37f';
const BLUE = '#63a9ff';
const VIOLET = '#a78bfa';
const PINK = '#f472b6';

const klineRegistry = new WeakMap();
const lwcRegistry = new WeakMap();
const echartsObservers = new WeakMap();

function prepareSparkCanvas(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);
  return { ctx, w: rect.width, h: rect.height };
}

export function drawSpark(canvas, data, color) {
  const prepared = prepareSparkCanvas(canvas);
  if (!prepared || !Array.isArray(data) || data.length < 2) return;
  const { ctx, w, h } = prepared;
  const values = data.filter((v) => Number.isFinite(v));
  if (values.length < 2) return;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const padX = 2;
  const padY = 5;
  const step = (w - padX * 2) / (data.length - 1);
  const pts = data.map((value, index) => ({
    x: padX + index * step,
    y: Number.isFinite(value) ? padY + (1 - (value - min) / span) * (h - padY * 2) : null
  }));
  const stroke = color || (data[data.length - 1] >= data[0] ? UP : DOWN);

  const gradient = ctx.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, `${stroke}2e`);
  gradient.addColorStop(1, `${stroke}00`);
  ctx.beginPath();
  let started = false;
  for (const point of pts) {
    if (point.y == null) continue;
    if (!started) { ctx.moveTo(point.x, point.y); started = true; }
    else ctx.lineTo(point.x, point.y);
  }
  const validPts = pts.filter((p) => p.y != null);
  if (!validPts.length) return;
  ctx.lineTo(validPts[validPts.length - 1].x, h);
  ctx.lineTo(validPts[0].x, h);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.beginPath();
  started = false;
  for (const point of pts) {
    if (point.y == null) continue;
    if (!started) { ctx.moveTo(point.x, point.y); started = true; }
    else ctx.lineTo(point.x, point.y);
  }
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

export function disposeCandles(container) {
  const el = typeof container === 'string' ? document.querySelector(container) : container;
  if (!el) return;
  const prev = klineRegistry.get(el);
  if (prev) {
    try { prev.observer?.disconnect(); } catch {}
    try { klinecharts.dispose(el); } catch {}
    klineRegistry.delete(el);
  }
}

export function disposeEquityCurve(container) {
  const el = typeof container === 'string' ? document.querySelector(container) : container;
  if (!el) return;
  const prev = lwcRegistry.get(el);
  if (prev) {
    try { prev.observer?.disconnect(); } catch {}
    try { prev.chart?.remove(); } catch {}
    lwcRegistry.delete(el);
  }
}

export function disposeEChart(container) {
  const el = typeof container === 'string' ? document.querySelector(container) : container;
  if (!el) return;
  const obs = echartsObservers.get(el);
  if (obs) {
    try { obs.disconnect(); } catch {}
    echartsObservers.delete(el);
  }
  const inst = echarts.getInstanceByDom(el);
  if (inst) {
    try { inst.dispose(); } catch {}
  }
}

function toKLineTimestamp(dateStr) {
  if (typeof dateStr === 'number' && Number.isFinite(dateStr)) return dateStr;
  const raw = String(dateStr || '').slice(0, 10);
  const parsed = Date.parse(`${raw}T00:00:00+08:00`);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function klineStyles() {
  return {
    grid: {
      show: true,
      horizontal: { show: true, size: 1, color: 'rgba(255, 255, 255, 0.055)', style: 'solid' },
      vertical: { show: true, size: 1, color: 'rgba(255, 255, 255, 0.035)', style: 'dashed' }
    },
    candle: {
      type: 'candle_solid',
      bar: {
        compareRule: 'current_open',
        upColor: UP,
        downColor: DOWN,
        noChangeColor: '#7d8aa0',
        upBorderColor: UP,
        downBorderColor: DOWN,
        noChangeBorderColor: '#7d8aa0',
        upWickColor: UP,
        downWickColor: DOWN,
        noChangeWickColor: '#7d8aa0'
      },
      priceMark: {
        show: true,
        high: { show: true, color: '#8f9bb0', textSize: 10 },
        low: { show: true, color: '#8f9bb0', textSize: 10 },
        last: {
          show: true,
          upColor: UP,
          downColor: DOWN,
          noChangeColor: '#7d8aa0',
          line: { show: true, style: 'dashed', size: 1 },
          text: { show: true, size: 11, color: '#0b0f17', paddingLeft: 10, paddingRight: 10, paddingTop: 2, paddingBottom: 2, borderRadius: 3 }
        }
      },
      tooltip: {
        showRule: 'follow_cross',
        showType: 'standard',
        offsetTop: 6,
        offsetLeft: 8,
        title: { show: false },
        legend: {
          size: 11,
          family: 'SF Mono, Consolas, monospace',
          color: '#95a3b8',
          marginRight: 10
        }
      }
    },
    indicator: {
      ohlc: {
        compareRule: 'current_open',
        upColor: 'rgba(255, 107, 129, 0.72)',
        downColor: 'rgba(53, 201, 143, 0.72)',
        noChangeColor: '#7d8aa0'
      },
      bars: [{
        style: 'fill',
        borderSize: 1,
        borderDashedValue: [2, 2],
        upColor: 'rgba(255, 107, 129, 0.65)',
        downColor: 'rgba(53, 201, 143, 0.65)',
        noChangeColor: '#7d8aa0'
      }],
      lines: [
        { style: 'solid', smooth: false, size: 1.3, color: GOLD },
        { style: 'solid', smooth: false, size: 1.3, color: BLUE },
        { style: 'solid', smooth: false, size: 1.3, color: VIOLET },
        { style: 'solid', smooth: false, size: 1.3, color: PINK }
      ],
      tooltip: {
        showRule: 'follow_cross',
        showType: 'standard',
        title: { show: true, showName: true, showParams: true, color: '#c4cddb', size: 11 },
        legend: { size: 11, color: '#95a3b8' }
      }
    },
    xAxis: {
      axisLine: { show: true, color: 'rgba(255, 255, 255, 0.08)', size: 1 },
      tickLine: { show: true, size: 1, length: 3, color: 'rgba(255, 255, 255, 0.08)' },
      tickText: { show: true, color: '#7d8aa0', size: 11, family: 'SF Mono, Consolas, monospace' }
    },
    yAxis: {
      axisLine: { show: true, color: 'rgba(255, 255, 255, 0.08)', size: 1 },
      tickLine: { show: true, size: 1, length: 3, color: 'rgba(255, 255, 255, 0.08)' },
      tickText: { show: true, color: '#7d8aa0', size: 11, family: 'SF Mono, Consolas, monospace' }
    },
    separator: {
      size: 1,
      color: 'rgba(255, 255, 255, 0.08)',
      fill: true,
      activeBackgroundColor: 'rgba(232, 195, 127, 0.22)'
    },
    crosshair: {
      show: true,
      horizontal: {
        show: true,
        line: { show: true, style: 'dashed', size: 1, color: 'rgba(232, 195, 127, 0.48)' },
        text: { show: true, color: '#eef2f7', size: 11, backgroundColor: '#1a2232', borderColor: 'rgba(232, 195, 127, 0.4)', borderSize: 1, borderRadius: 4 }
      },
      vertical: {
        show: true,
        line: { show: true, style: 'dashed', size: 1, color: 'rgba(232, 195, 127, 0.48)' },
        text: { show: true, color: '#eef2f7', size: 11, backgroundColor: '#1a2232', borderColor: 'rgba(232, 195, 127, 0.4)', borderSize: 1, borderRadius: 4 }
      }
    }
  };
}

export function drawCandles(container, bars, options = {}) {
  const el = typeof container === 'string' ? document.querySelector(container) : container;
  if (!el || !Array.isArray(bars) || !bars.length) return null;

  disposeCandles(el);
  el.innerHTML = '';

  const chart = klinecharts.init(el, {
    locale: 'zh-CN',
    timezone: 'Asia/Shanghai',
    styles: klineStyles()
  });
  if (!chart) return null;

  const formatted = bars.map((bar) => ({
    timestamp: toKLineTimestamp(bar.date),
    open: Number(bar.open),
    high: Number(bar.high),
    low: Number(bar.low),
    close: Number(bar.close),
    volume: Number(bar.volume || 0),
    turnover: Number(bar.amount || 0)
  }));

  chart.setDataLoader({
    getBars: ({ type, callback }) => {
      callback(type === 'init' ? formatted : [], false);
    }
  });
  chart.setSymbol({
    ticker: options.code || 'STOCK',
    pricePrecision: 2,
    volumePrecision: 0
  });
  chart.setPeriod({ span: 1, type: 'day' });

  let currentMain = options.mainIndicator || 'MA';
  let currentSub = options.subIndicator || 'VOL';
  let currentCount = options.count || 120;

  function applyMainIndicator(name) {
    currentMain = name || 'NONE';
    try { chart.removeIndicator({ paneId: 'candle_pane' }); } catch {}
    if (currentMain && currentMain !== 'NONE') {
      chart.createIndicator({ name: currentMain, paneId: 'candle_pane' }, false);
    }
  }

  function applySubIndicator(name) {
    currentSub = name || 'VOL';
    try { chart.removeIndicator({ paneId: 'sub_pane' }); } catch {}
    if (currentSub && currentSub !== 'NONE') {
      chart.createIndicator({ name: currentSub, paneId: 'sub_pane' }, false);
      try { chart.setPaneOptions({ id: 'sub_pane', height: 92 }); } catch {}
    }
  }

  function setVisibleCount(count) {
    currentCount = Math.max(20, Math.min(bars.length, Number(count) || 120));
    const plotW = Math.max(240, (el.clientWidth || 720) - 72);
    const barSpace = Math.max(3, Math.min(18, plotW / currentCount));
    chart.setBarSpace(barSpace);
    chart.scrollToRealTime(0);
  }

  applyMainIndicator(currentMain);
  applySubIndicator(currentSub);
  try {
    chart.overrideYAxis({ paneId: 'candle_pane', gap: { top: 0.16, bottom: 0.08 } });
  } catch {}
  setVisibleCount(currentCount);

  const observer = new ResizeObserver(() => {
    try { chart.resize(); } catch {}
  });
  observer.observe(el);

  const entry = { chart, observer };
  klineRegistry.set(el, entry);

  return {
    chart,
    setMainIndicator: applyMainIndicator,
    setSubIndicator: applySubIndicator,
    setVisibleCount,
    resize: () => { try { chart.resize(); } catch {} },
    dispose: () => disposeCandles(el)
  };
}

export function drawRadar(container, factors = {}) {
  const el = typeof container === 'string' ? document.querySelector(container) : container;
  if (!el) return null;

  disposeEChart(el);
  if (el.clientWidth < 10 || el.clientHeight < 10) return null;

  const items = [
    { name: '趋势', max: 100, val: Math.round(Number(factors.trend) || 0) },
    { name: '估值', max: 100, val: Math.round(Number(factors.value) || 0) },
    { name: '质量', max: 100, val: Math.round(Number(factors.quality) || 0) },
    { name: '资金', max: 100, val: Math.round(Number(factors.flow) || 0) },
    { name: '流动', max: 100, val: Math.round(Number(factors.liquidity) || 0) },
    { name: '风控', max: 100, val: Math.round(Number(factors.risk) || 0) }
  ];

  const chart = echarts.init(el, null, { renderer: 'canvas' });
  chart.setOption({
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      confine: true,
      backgroundColor: 'rgba(13, 18, 28, 0.96)',
      borderColor: 'rgba(232, 195, 127, 0.35)',
      textStyle: { color: '#eef2f7', fontSize: 12 },
      formatter: () => items
        .map((item) => `<div style="display:flex;justify-content:space-between;gap:16px"><span>${item.name}</span><strong style="color:${GOLD}">${item.val}</strong></div>`)
        .join('')
    },
    radar: {
      radius: '64%',
      center: ['50%', '52%'],
      splitNumber: 4,
      indicator: items.map((item) => ({ name: item.name, max: item.max })),
      axisName: {
        color: '#9aa7bc',
        fontSize: 11,
        fontWeight: 500
      },
      axisNameGap: 10,
      splitArea: {
        areaStyle: {
          color: ['rgba(255,255,255,0.01)', 'rgba(255,255,255,0.028)']
        }
      },
      splitLine: {
        lineStyle: { color: 'rgba(255,255,255,0.08)' }
      },
      axisLine: {
        lineStyle: { color: 'rgba(255,255,255,0.08)' }
      }
    },
    series: [{
      type: 'radar',
      symbol: 'circle',
      symbolSize: 5,
      itemStyle: { color: GOLD },
      lineStyle: { color: GOLD, width: 1.8 },
      areaStyle: { color: 'rgba(232, 195, 127, 0.22)' },
      data: [{ value: items.map((i) => i.val), name: '六维因子分' }]
    }]
  });

  const observer = new ResizeObserver(() => {
    try { chart.resize(); } catch {}
  });
  observer.observe(el);
  echartsObservers.set(el, observer);
  return chart;
}

function treemapTileColor(pct) {
  if (!Number.isFinite(pct)) return '#253045';
  if (pct >= 3) return '#b83248';
  if (pct >= 1.2) return '#8d293a';
  if (pct > 0) return '#592331';
  if (pct === 0) return '#253045';
  if (pct <= -3) return '#157d61';
  if (pct <= -1.2) return '#1a614e';
  return '#1b443b';
}

export function drawSectorTreemap(container, sectors, onSelectSector) {
  const el = typeof container === 'string' ? document.querySelector(container) : container;
  if (!el || !Array.isArray(sectors) || !sectors.length) return null;

  disposeEChart(el);
  if (el.clientWidth < 10 || el.clientHeight < 10) return null;

  const chart = echarts.init(el, null, { renderer: 'canvas' });
  const data = sectors.slice(0, 12).map((sector) => ({
    name: sector.name,
    value: Math.max(2, Number(sector.up || 0) + Number(sector.down || 0) || Math.round(Math.abs(sector.pct || 0) * 10 + 4)),
    sector,
    itemStyle: {
      color: treemapTileColor(sector.pct),
      borderColor: '#0c111b',
      borderWidth: 2,
      gapWidth: 2
    }
  }));

  chart.setOption({
    backgroundColor: 'transparent',
    tooltip: {
      confine: true,
      backgroundColor: 'rgba(12, 16, 25, 0.96)',
      borderColor: 'rgba(232, 195, 127, 0.32)',
      textStyle: { color: '#eef2f7', fontSize: 12 },
      formatter: (params) => {
        const s = params?.data?.sector;
        if (!s) return '';
        const pct = Number(s.pct || 0);
        const pctText = `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`;
        const pctColor = pct >= 0 ? UP : DOWN;
        const inflow = Number(s.inflow || 0);
        const inflowText = `${inflow >= 0 ? '+' : ''}${(inflow / 1e8).toFixed(1)}亿`;
        const leader = s.leader ? `${s.leader.name} (${s.leader.pct >= 0 ? '+' : ''}${Number(s.leader.pct || 0).toFixed(2)}%)` : '—';
        return [
          `<div style="font-weight:600;margin-bottom:4px">${s.name} <span style="color:${pctColor}">${pctText}</span></div>`,
          `<div style="color:#9aa7bc">涨跌家数：${s.up || 0} 涨 / ${s.down || 0} 跌</div>`,
          `<div style="color:#9aa7bc">净流向：${inflowText} · 均分：${Math.round(s.avgScore || 0)}</div>`,
          `<div style="color:#9aa7bc">领涨：${leader}</div>`
        ].join('');
      }
    },
    series: [{
      type: 'treemap',
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      roam: false,
      nodeClick: false,
      breadcrumb: { show: false },
      label: {
        show: true,
        position: 'inside',
        formatter: (params) => {
          const s = params?.data?.sector;
          if (!s) return params.name;
          const pct = Number(s.pct || 0);
          return `{name|${s.name}}\n{pct|${pct > 0 ? '+' : ''}${pct.toFixed(2)}%}`;
        },
        rich: {
          name: {
            color: '#f4f7fc',
            fontSize: 12,
            fontWeight: 600,
            lineHeight: 17
          },
          pct: {
            color: 'rgba(244, 247, 252, 0.88)',
            fontSize: 11,
            fontFamily: 'SF Mono, Consolas, monospace',
            lineHeight: 16
          }
        }
      },
      data
    }]
  });

  if (typeof onSelectSector === 'function') {
    chart.on('click', (params) => {
      const name = params?.data?.sector?.name || params?.name;
      if (name) onSelectSector(name);
    });
  }

  const observer = new ResizeObserver(() => {
    try { chart.resize(); } catch {}
  });
  observer.observe(el);
  echartsObservers.set(el, observer);
  return chart;
}

export function drawEquityCurve(container, points, options = {}) {
  const el = typeof container === 'string' ? document.querySelector(container) : container;
  if (!el || !Array.isArray(points) || points.length < 2) return null;

  disposeEquityCurve(el);
  el.innerHTML = '';

  const deduped = [];
  const seenDates = new Set();
  const sorted = [...points].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  for (const p of sorted) {
    const time = String(p.date || '').slice(0, 10);
    if (!time || seenDates.has(time) || !Number.isFinite(Number(p.value))) continue;
    seenDates.add(time);
    deduped.push({
      time,
      value: Number(p.value),
      benchmark: Number.isFinite(Number(p.benchmark)) ? Number(p.benchmark) : null
    });
  }
  if (deduped.length < 2) return null;

  const wrapper = document.createElement('div');
  wrapper.className = 'lw-wrap';
  const legendEl = document.createElement('div');
  legendEl.className = 'lw-legend';
  const plotEl = document.createElement('div');
  plotEl.className = 'lw-canvas';
  wrapper.appendChild(legendEl);
  wrapper.appendChild(plotEl);
  el.appendChild(wrapper);

  const height = Math.max(180, el.clientHeight || 220);
  const chart = createChart(plotEl, {
    width: Math.max(260, el.clientWidth || 560),
    height,
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' },
      textColor: '#8693a8',
      fontFamily: 'SF Mono, Consolas, monospace',
      fontSize: 11,
      attributionLogo: false
    },
    grid: {
      vertLines: { color: 'rgba(255, 255, 255, 0.04)' },
      horzLines: { color: 'rgba(255, 255, 255, 0.06)' }
    },
    rightPriceScale: {
      borderColor: 'rgba(255, 255, 255, 0.08)',
      scaleMargins: { top: 0.14, bottom: 0.12 }
    },
    timeScale: {
      borderColor: 'rgba(255, 255, 255, 0.08)',
      timeVisible: false
    },
    crosshair: {
      vertLine: { color: 'rgba(232, 195, 127, 0.45)', labelBackgroundColor: '#1a2232' },
      horzLine: { color: 'rgba(232, 195, 127, 0.45)', labelBackgroundColor: '#1a2232' }
    }
  });

  const hasBenchmark = options.benchmark !== false && deduped.some((p) => p.benchmark != null);
  let benchSeries = null;
  if (hasBenchmark) {
    benchSeries = chart.addSeries(LineSeries, {
      color: 'rgba(99, 169, 255, 0.78)',
      lineWidth: 1.5,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: true
    });
    benchSeries.setData(
      deduped.filter((p) => p.benchmark != null).map((p) => ({ time: p.time, value: p.benchmark }))
    );
  }

  const strategySeries = chart.addSeries(AreaSeries, {
    lineColor: GOLD,
    topColor: 'rgba(232, 195, 127, 0.28)',
    bottomColor: 'rgba(232, 195, 127, 0.01)',
    lineWidth: 2,
    priceLineVisible: true,
    lastValueVisible: true
  });
  strategySeries.setData(deduped.map((p) => ({ time: p.time, value: p.value })));

  const lastPt = deduped[deduped.length - 1];
  const renderLegend = (dateStr, val, bench) => {
    const retPct = ((val - 1) * 100);
    const retText = `${retPct >= 0 ? '+' : ''}${retPct.toFixed(1)}%`;
    const benchHtml = hasBenchmark && Number.isFinite(bench)
      ? `<span class="lw-dot" style="background:${BLUE}"></span><span>基准 <b>${bench.toFixed(2)}</b></span>`
      : '';
    legendEl.innerHTML = `
      <span>${dateStr}</span>
      <span class="lw-dot" style="background:${GOLD}"></span>
      <span>策略净值 <b style="color:${GOLD}">${val.toFixed(2)}</b> <em>(${retText})</em></span>
      ${benchHtml}
    `;
  };
  renderLegend(lastPt.time, lastPt.value, lastPt.benchmark);

  chart.subscribeCrosshairMove((param) => {
    if (!param || !param.time) {
      renderLegend(lastPt.time, lastPt.value, lastPt.benchmark);
      return;
    }
    const sData = param.seriesData.get(strategySeries);
    const bData = benchSeries ? param.seriesData.get(benchSeries) : null;
    if (sData && Number.isFinite(sData.value)) {
      renderLegend(String(param.time), sData.value, bData?.value ?? null);
    }
  });

  chart.timeScale().setVisibleLogicalRange({
    from: -Math.max(2, Math.round(deduped.length * 0.035)),
    to: deduped.length + 1
  });

  const observer = new ResizeObserver(() => {
    const w = el.clientWidth;
    const h = el.clientHeight || height;
    if (w > 20 && h > 40) {
      try { chart.applyOptions({ width: w, height: h }); } catch {}
    }
  });
  observer.observe(el);

  lwcRegistry.set(el, { chart, observer });
  return chart;
}
