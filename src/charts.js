const UP = '#ff6b81';
const DOWN = '#35c98f';
const GOLD = '#e8c37f';
const BLUE = '#63a9ff';
const VIOLET = '#a78bfa';
const GRID = 'rgba(255,255,255,0.055)';
const AXIS = '#5f6b80';

function prepare(canvas) {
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
  const prepared = prepare(canvas);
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
  gradient.addColorStop(0, stroke + '2e');
  gradient.addColorStop(1, stroke + '00');
  ctx.beginPath();
  let started = false;
  for (const point of pts) {
    if (point.y == null) continue;
    if (!started) { ctx.moveTo(point.x, point.y); started = true; }
    else ctx.lineTo(point.x, point.y);
  }
  const first = pts.find((point) => point.y != null);
  const last = [...pts].reverse().find((point) => point.y != null);
  if (first && last) {
    ctx.lineTo(last.x, h);
    ctx.lineTo(first.x, h);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
  }

  ctx.beginPath();
  started = false;
  for (const point of pts) {
    if (point.y == null) continue;
    if (!started) { ctx.moveTo(point.x, point.y); started = true; }
    else ctx.lineTo(point.x, point.y);
  }
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.4;
  ctx.lineJoin = 'round';
  ctx.stroke();

  if (last) {
    ctx.beginPath();
    ctx.arc(last.x, last.y, 1.8, 0, Math.PI * 2);
    ctx.fillStyle = stroke;
    ctx.fill();
  }
}

function movingAverage(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function drawLine(ctx, series, start, end, xOf, yOf, color, width) {
  ctx.beginPath();
  let started = false;
  for (let i = start; i <= end; i += 1) {
    const value = series[i];
    if (!Number.isFinite(value)) continue;
    const x = xOf(i);
    const y = yOf(value);
    if (!started) { ctx.moveTo(x, y); started = true; }
    else ctx.lineTo(x, y);
  }
  if (!started) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = width || 1.1;
  ctx.lineJoin = 'round';
  ctx.globalAlpha = 0.9;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

export function drawCandles(canvas, bars, options = {}) {
  const prepared = prepare(canvas);
  if (!prepared || !Array.isArray(bars) || !bars.length) return null;
  const { ctx, w, h } = prepared;

  const count = Math.min(options.count || 120, bars.length);
  const data = bars.slice(-count);
  const pad = { top: 18, right: 62, bottom: 22, left: 8 };
  const priceH = Math.max(120, h * 0.72);
  const volTop = priceH + 24;
  const volH = Math.max(28, h - volTop - pad.bottom);
  const plotW = w - pad.left - pad.right;

  let min = Infinity;
  let max = -Infinity;
  for (const bar of data) {
    min = Math.min(min, bar.low);
    max = Math.max(max, bar.high);
  }
  const ma5 = movingAverage(bars.map((b) => b.close), 5).slice(-count);
  const ma20 = movingAverage(bars.map((b) => b.close), 20).slice(-count);
  const ma60 = movingAverage(bars.map((b) => b.close), 60).slice(-count);
  const series = [ma5, ma20, ma60];
  for (const line of series) {
    for (const value of line) {
      if (Number.isFinite(value)) { min = Math.min(min, value); max = Math.max(max, value); }
    }
  }
  const paddingY = (max - min) * 0.06 || 0.1;
  min -= paddingY;
  max += paddingY;
  const span = max - min || 1;
  const step = plotW / data.length;
  const bodyW = Math.max(1.2, Math.min(7, step * 0.62));

  const xOf = (i) => pad.left + (i + 0.5) * step;
  const yOf = (price) => pad.top + (1 - (price - min) / span) * priceH;

  function render(hover) {
    ctx.clearRect(0, 0, w, h);

    // horizontal grid + price axis
    ctx.font = '9px "SF Mono", "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const lastCloseY = yOf(data[data.length - 1].close);
    for (let i = 0; i <= 4; i += 1) {
      const y = pad.top + (priceH / 4) * i;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.strokeStyle = GRID;
      ctx.lineWidth = 1;
      ctx.stroke();
      if (Math.abs(y - lastCloseY) < 9) continue;
      const value = max - (span / 4) * i;
      ctx.fillStyle = AXIS;
      ctx.fillText(formatPrice(value), w - pad.right + 8, y);
    }

    // volume subtitle
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    ctx.fillRect(pad.left, volTop - 4, plotW, volH + 4);
    let maxVol = 0;
    for (const bar of data) maxVol = Math.max(maxVol, bar.volume);
    if (maxVol > 0) {
      data.forEach((bar, i) => {
        const barH = (bar.volume / maxVol) * (volH - 2);
        const x = xOf(i) - bodyW / 2;
        ctx.fillStyle = bar.close >= bar.open ? 'rgba(255,107,129,0.42)' : 'rgba(53,201,143,0.42)';
        ctx.fillRect(x, volTop + volH - barH, bodyW, barH);
      });
      ctx.fillStyle = AXIS;
      ctx.textAlign = 'right';
      ctx.fillText('VOL', w - pad.right - 4, volTop + 7);
      ctx.textAlign = 'left';
    }

    // candles
    data.forEach((bar, i) => {
      const x = xOf(i);
      const up = bar.close >= bar.open;
      const color = up ? UP : DOWN;
      const yHigh = yOf(bar.high);
      const yLow = yOf(bar.low);
      const yOpen = yOf(bar.open);
      const yClose = yOf(bar.close);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.moveTo(x, yHigh);
      ctx.lineTo(x, yLow);
      ctx.stroke();

      const top = Math.min(yOpen, yClose);
      const height = Math.max(1, Math.abs(yClose - yOpen));
      ctx.fillStyle = up ? 'rgba(255,107,129,0.82)' : 'rgba(53,201,143,0.82)';
      ctx.fillRect(x - bodyW / 2, top, bodyW, height);
      ctx.globalAlpha = 1;
    });

    // moving averages
    drawLine(ctx, ma5, 0, data.length - 1, xOf, yOf, GOLD, 1.15);
    drawLine(ctx, ma20, 0, data.length - 1, xOf, yOf, BLUE, 1.15);
    drawLine(ctx, ma60, 0, data.length - 1, xOf, yOf, VIOLET, 1.15);

    // last price marker
    const lastBar = data[data.length - 1];
    const lastY = yOf(lastBar.close);
    const lastUp = lastBar.close >= (data[data.length - 2] || lastBar).close;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(pad.left, lastY);
    ctx.lineTo(w - pad.right, lastY);
    ctx.strokeStyle = lastUp ? 'rgba(255,107,129,0.55)' : 'rgba(53,201,143,0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
    const label = formatPrice(lastBar.close);
    ctx.font = '9px "SF Mono", "Cascadia Mono", Consolas, monospace';
    const labelW = ctx.measureText(label).width + 10;
    ctx.fillStyle = lastUp ? UP : DOWN;
    ctx.fillRect(w - pad.right + 4, lastY - 8, labelW, 16);
    ctx.fillStyle = '#10141c';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, w - pad.right + 9, lastY + 0.5);

    // x axis labels
    ctx.fillStyle = AXIS;
    ctx.textAlign = 'center';
    ctx.font = '9px "SF Mono", "Cascadia Mono", Consolas, monospace';
    const labelCount = Math.min(6, data.length);
    for (let i = 0; i < labelCount; i += 1) {
      const index = Math.round((i / (labelCount - 1)) * (data.length - 1));
      const bar = data[index];
      ctx.fillText(bar.date.slice(5), xOf(index), h - 8);
    }

    if (hover != null && hover >= 0 && hover < data.length) {
      const bar = data[hover];
      const x = xOf(hover);
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, volTop + volH);
      ctx.stroke();
      ctx.setLineDash([]);
      const y = yOf(bar.close);
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fillStyle = GOLD;
      ctx.fill();
    }
  }

  render(null);

  let frame = null;
  const tip = options.tip;
  const onMove = (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const index = Math.max(0, Math.min(data.length - 1, Math.floor((x - pad.left) / step)));
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => render(index));
    if (tip) {
      const bar = data[index];
      const up = bar.close >= bar.open;
      const pct = bar.pct == null ? '' : (bar.pct >= 0 ? '+' : '') + bar.pct.toFixed(2) + '%';
      const prev = index > 0 ? data[index - 1].close : bar.open;
      const chg = ((bar.close - prev) / prev) * 100;
      tip.innerHTML =
        '<div style="color:#8d99ad;margin-bottom:3px">' + bar.date + '</div>' +
        '开 <b>' + formatPrice(bar.open) + '</b>　收 <b class="' + (up ? 'up' : 'down') + '">' + formatPrice(bar.close) + '</b><br>' +
        '高 <b>' + formatPrice(bar.high) + '</b>　低 <b>' + formatPrice(bar.low) + '</b><br>' +
        '涨跌 <b class="' + (chg >= 0 ? 'up' : 'down') + '">' + (chg >= 0 ? '+' : '') + chg.toFixed(2) + '%</b><br>' +
        '成交 <b>' + formatAmount(bar.amount) + '</b>';
      tip.style.display = 'block';
      const tw = tip.offsetWidth;
      const th = tip.offsetHeight;
      let left = x + 16;
      if (left + tw > rect.width - 8) left = x - tw - 16;
      let top = event.clientY - rect.top - th - 10;
      if (top < 6) top = 6;
      tip.style.left = left + 'px';
      tip.style.top = top + 'px';
    }
  };
  const onLeave = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => render(null));
    if (tip) tip.style.display = 'none';
  };
  canvas.onmousemove = onMove;
  canvas.onmouseleave = onLeave;

  return {
    redraw: () => drawCandles(canvas, bars, options)
  };
}

export function drawRadar(canvas, factors) {
  const prepared = prepare(canvas);
  if (!prepared) return;
  const { ctx, w, h } = prepared;
  const items = [
    { label: '趋势', value: factors.trend },
    { label: '估值', value: factors.value },
    { label: '质量', value: factors.quality },
    { label: '资金', value: factors.flow },
    { label: '流动', value: factors.liquidity },
    { label: '风控', value: factors.risk }
  ];
  const cx = w / 2;
  const cy = h / 2 + 2;
  const radius = Math.min(w, h) * 0.34;
  const count = items.length;
  const angleOf = (i) => -Math.PI / 2 + (i / count) * Math.PI * 2;

  for (let ring = 1; ring <= 4; ring += 1) {
    ctx.beginPath();
    for (let i = 0; i < count; i += 1) {
      const angle = angleOf(i);
      const r = (radius * ring) / 4;
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.strokeStyle = ring === 4 ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.045)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  for (let i = 0; i < count; i += 1) {
    const angle = angleOf(i);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.stroke();
  }

  ctx.beginPath();
  items.forEach((item, i) => {
    const angle = angleOf(i);
    const r = (radius * Math.max(0, Math.min(100, item.value || 0))) / 100;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.closePath();
  const fill = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius);
  fill.addColorStop(0, 'rgba(232,195,127,0.26)');
  fill.addColorStop(1, 'rgba(232,195,127,0.07)');
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = 'rgba(232,195,127,0.75)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  items.forEach((item, i) => {
    const angle = angleOf(i);
    const x = cx + Math.cos(angle) * (radius + 17);
    const y = cy + Math.sin(angle) * (radius + 17);
    ctx.beginPath();
    ctx.arc(cx + Math.cos(angle) * radius * (Math.max(0, Math.min(100, item.value || 0)) / 100), cy + Math.sin(angle) * radius * (Math.max(0, Math.min(100, item.value || 0)) / 100), 2, 0, Math.PI * 2);
    ctx.fillStyle = GOLD;
    ctx.fill();
    ctx.fillStyle = '#7f8ca2';
    ctx.font = '9px "PingFang SC", "Microsoft YaHei UI", "Segoe UI", sans-serif';
    ctx.textAlign = Math.abs(Math.cos(angle)) < 0.2 ? 'center' : Math.cos(angle) > 0 ? 'left' : 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.label, x, y);
  });
}

export function drawEquityCurve(canvas, points, options = {}) {
  const prepared = prepare(canvas);
  if (!prepared || !Array.isArray(points) || points.length < 2) return;
  const { ctx, w, h } = prepared;
  const pad = { top: 14, right: 46, bottom: 20, left: 8 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  const values = [];
  for (const point of points) {
    if (Number.isFinite(point.value)) values.push(point.value);
    if (Number.isFinite(point.benchmark)) values.push(point.benchmark);
  }
  if (!values.length) return;
  let min = Math.min(...values);
  let max = Math.max(...values);
  const span = max - min || 0.1;
  min -= span * 0.08;
  max += span * 0.08;
  const range = max - min || 0.1;
  const step = plotW / (points.length - 1);
  const xOf = (i) => pad.left + i * step;
  const yOf = (v) => pad.top + (1 - (v - min) / range) * plotH;

  ctx.font = '9px "SF Mono", "Cascadia Mono", Consolas, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 3; i += 1) {
    const y = pad.top + (plotH / 3) * i;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(w - pad.right, y);
    ctx.strokeStyle = GRID;
    ctx.lineWidth = 1;
    ctx.stroke();
    const value = max - (range / 3) * i;
    ctx.fillStyle = AXIS;
    ctx.fillText(value.toFixed(2), w - pad.right + 8, y);
  }

  const gradient = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
  gradient.addColorStop(0, 'rgba(232,195,127,0.22)');
  gradient.addColorStop(1, 'rgba(232,195,127,0)');
  ctx.beginPath();
  points.forEach((point, i) => {
    const y = yOf(point.value);
    if (i === 0) ctx.moveTo(xOf(i), y); else ctx.lineTo(xOf(i), y);
  });
  ctx.lineTo(xOf(points.length - 1), pad.top + plotH);
  ctx.lineTo(xOf(0), pad.top + plotH);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();

  const drawSeries = (key, color, width, dash) => {
    ctx.beginPath();
    let started = false;
    points.forEach((point, i) => {
      if (!Number.isFinite(point[key])) return;
      const x = xOf(i);
      const y = yOf(point[key]);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    });
    if (!started) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash || []);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  if (options.benchmark !== false) drawSeries('benchmark', 'rgba(99,169,255,0.7)', 1.1, [3, 3]);
  drawSeries('value', GOLD, 1.7, []);

  const last = points[points.length - 1];
  const lastY = yOf(last.value);
  ctx.beginPath();
  ctx.arc(xOf(points.length - 1), lastY, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = GOLD;
  ctx.fill();

  ctx.fillStyle = AXIS;
  ctx.textAlign = 'center';
  const labels = Math.min(4, points.length);
  for (let i = 0; i < labels; i += 1) {
    const idx = Math.round((i / Math.max(1, labels - 1)) * (points.length - 1));
    ctx.fillText(String(points[idx].date || '').slice(2, 7), xOf(idx), h - 7);
  }
}

function formatPrice(value) {
  if (!Number.isFinite(value)) return '--';
  if (Math.abs(value) >= 1000) return value.toFixed(2);
  if (Math.abs(value) >= 100) return value.toFixed(2);
  return value.toFixed(2);
}

function formatAmount(value) {
  if (!Number.isFinite(value)) return '--';
  if (value >= 1e8) return (value / 1e8).toFixed(2) + ' 亿';
  if (value >= 1e4) return (value / 1e4).toFixed(1) + ' 万';
  return value.toFixed(0);
}
