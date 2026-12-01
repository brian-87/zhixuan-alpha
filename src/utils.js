'use strict';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export const esc = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

export const icon = (name, cls = '') =>
  '<svg class="ic ' + cls + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>';

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function fmtPrice(v) {
  if (!isNum(v)) return '--';
  return v >= 100 ? v.toFixed(2) : v.toFixed(2);
}

export function fmtPct(v, digits = 2) {
  if (!isNum(v)) return '--';
  return (v > 0 ? '+' : '') + v.toFixed(digits) + '%';
}

export function fmtAmount(v) {
  if (!isNum(v)) return '--';
  if (Math.abs(v) >= 1e12) return (v / 1e12).toFixed(2) + ' 万亿';
  if (Math.abs(v) >= 1e8) return (v / 1e8).toFixed(1) + ' 亿';
  if (Math.abs(v) >= 1e4) return (v / 1e4).toFixed(0) + ' 万';
  return String(Math.round(v));
}

export function fmtCap(v) {
  if (!isNum(v) || v <= 0) return '--';
  if (v >= 1e12) return (v / 1e12).toFixed(2) + ' 万亿';
  return (v / 1e8).toFixed(0) + ' 亿';
}

export function fmtInt(v) {
  return isNum(v) ? Math.round(v).toLocaleString('zh-CN') : '--';
}

export function tone(v) {
  if (!isNum(v) || Math.abs(v) < 0.005) return 'flat';
  return v > 0 ? 'up' : 'down';
}

export function scoreTone(score) {
  return score >= 75 ? 'high' : score >= 58 ? 'mid' : 'low';
}

export function timeOf(ts) {
  if (!ts) return '--';
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function tagClass(tag) {
  if (/(强势|突破|高ROE|成长|高质地|共振|ML高分)/.test(tag)) return 'tag gold';
  if (/(低估|合理|稳健|缩量|终止减持)/.test(tag)) return 'tag green';
  if (/(资金|放量|活跃|多头)/.test(tag)) return 'tag blue';
  if (/(风险|警示|减持|立案|预亏|亏损|问询|触及)/.test(tag)) return 'tag red';
  return 'tag';
}

export function cleanError(error) {
  return String(error && error.message ? error.message : error)
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim();
}

export function toast(message, type = 'ok') {
  const root = document.getElementById('toastRoot');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  const ic = type === 'err' ? 'alert' : type === 'ok' ? 'check' : 'info';
  el.innerHTML = icon(ic) + '<span>' + esc(message) + '</span>';
  root.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  }, 3000);
}

export function renderMarkdown(text) {
  const lines = esc(text).split(/\r?\n/);
  const out = [];
  let list = null;
  let paragraph = [];
  const flushParagraph = () => {
    if (paragraph.length) {
      out.push('<p>' + paragraph.join('<br>') + '</p>');
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list) {
      out.push('<' + list.tag + '>' + list.items.map((item) => '<li>' + item + '</li>').join('') + '</' + list.tag + '>');
      list = null;
    }
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flushParagraph(); flushList(); continue; }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      flushParagraph(); flushList();
      const level = Math.min(3, heading[1].length);
      out.push('<h' + level + '>' + heading[2] + '</h' + level + '>');
      continue;
    }
    const bullet = line.match(/^[-*•]\s+(.*)$/);
    if (bullet) {
      flushParagraph();
      if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; }
      list.items.push(bullet[1]);
      continue;
    }
    const numbered = line.match(/^\d+[.、)]\s+(.*)$/);
    if (numbered) {
      flushParagraph();
      if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; }
      list.items.push(numbered[1]);
      continue;
    }
    flushList();
    paragraph.push(line.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>'));
  }
  flushParagraph();
  flushList();
  return out.join('');
}
