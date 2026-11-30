'use strict';

const fs = require('fs');
const path = require('path');
const { fetchJson, mapLimit, sleep } = require('./http');

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const SOURCE_WEIGHT = {
  '公告': 1.25,
  '财联社': 1.15,
  '证券时报': 1.1,
  '上海证券报': 1.1,
  '中国证券报': 1.1,
  '券商中国': 1.05
};

function parseJsonp(text) {
  const start = text.indexOf('(');
  const end = text.lastIndexOf(')');
  if (start < 0 || end <= start) throw new Error('Invalid JSONP');
  return JSON.parse(text.slice(start + 1, end));
}

function dateOnly(value) {
  const text = String(value || '');
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

class NewsService {
  constructor(store, options = {}) {
    this.store = store;
    this.dir = path.join(store.dir, 'news');
    fs.mkdirSync(this.dir, { recursive: true });
    this.onProgress = options.onProgress || (() => {});
    this.scanning = false;
    this.progress = null;
    this.lastError = null;
  }

  fileFor(code) {
    return path.join(this.dir, code + '.json');
  }

  readCache(code) {
    try { return JSON.parse(fs.readFileSync(this.fileFor(code), 'utf8')); } catch { return null; }
  }

  writeCache(code, value) {
    const file = this.fileFor(code);
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
    fs.renameSync(tmp, file);
  }

  async fetchAnnouncements(code, pageSize = 20) {
    const url = 'https://np-anotice-stock.eastmoney.com/api/security/ann?sr=-1&page_size=' + pageSize +
      '&page_index=1&ann_type=A&client_source=web&stock_list=' + code;
    const payload = await fetchJson(url, { timeout: 15000, retries: 1 });
    const list = (payload && payload.data && payload.data.list) || [];
    return list.map((item) => ({
      type: 'announcement',
      date: dateOnly(item.notice_date || item.display_time),
      title: String(item.title_ch || item.title || ''),
      summary: '',
      source: '公告',
      url: 'https://data.eastmoney.com/notices/detail/' + code + '/' + (item.art_code || '') + '.html',
      code: item.art_code || ''
    })).filter((item) => item.date && item.title);
  }

  async fetchNews(name, code, pageSize = 20) {
    const param = {
      uid: '',
      keyword: name,
      type: ['cmsArticleWebOld'],
      client: 'web',
      clientType: 'web',
      clientVersion: 'curr',
      param: {
        cmsArticleWebOld: {
          searchScope: 'default',
          sort: 'time',
          pageIndex: 1,
          pageSize,
          preTag: '',
          postTag: ''
        }
      }
    };
    const url = 'https://search-api-web.eastmoney.com/search/jsonp?cb=cb&param=' + encodeURIComponent(JSON.stringify(param));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': UA, Referer: 'https://so.eastmoney.com/' }
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const payload = parseJsonp(await response.text());
      const rows = (payload && payload.result && payload.result.cmsArticleWebOld) || [];
      return rows.map((item) => ({
        type: 'news',
        date: dateOnly(item.date),
        title: String(item.title || ''),
        summary: String(item.content || '').slice(0, 260),
        source: String(item.mediaName || '资讯'),
        url: String(item.url || ''),
        code: String(item.code || '')
      })).filter((item) => item.date && item.title);
    } finally {
      clearTimeout(timer);
    }
  }

  async getStock(code, name, options = {}) {
    const maxAge = options.maxAgeMs || 6 * 3600 * 1000;
    const existing = this.readCache(code);
    if (!options.force && existing && Date.now() - (existing.updatedAt || 0) < maxAge) return existing;
    const results = [];
    try { results.push(...await this.fetchNews(name, code, 20)); } catch (error) { /* ignore per-source */ }
    try { results.push(...await this.fetchAnnouncements(code, 20)); } catch (error) { /* ignore per-source */ }
    const seen = new Set();
    const items = results.filter((item) => {
      const key = item.url || (item.date + '|' + item.title);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!items.length && existing) return existing;
    const payload = { code, name, updatedAt: Date.now(), items };
    this.writeCache(code, payload);
    return payload;
  }

  async scan(stocks, options = {}) {
    if (this.scanning) return this.status();
    this.scanning = true;
    this.lastError = null;
    const force = Boolean(options.force);
    const total = stocks.length;
    let done = 0;
    const emit = () => {
      this.progress = { phase: 'news', done, total, label: '抓取公告与资讯' };
      this.onProgress(this.progress);
    };
    emit();
    try {
      await mapLimit(stocks, 4, async (stock) => {
        try {
          await sleep(60);
          await this.getStock(stock.code, stock.name, { force });
        } catch (error) {
          this.lastError = error.message;
        } finally {
          done += 1;
          if (done === 1 || done % 10 === 0 || done === total) emit();
        }
      });
      this.progress = { phase: 'done', done: total, total, label: '舆情数据已更新' };
      this.onProgress(this.progress);
      return this.status();
    } catch (error) {
      this.lastError = error.message;
      this.progress = { phase: 'error', done, total, label: '舆情扫描失败：' + error.message };
      this.onProgress(this.progress);
      throw error;
    } finally {
      this.scanning = false;
    }
  }

  status() {
    return { scanning: this.scanning, progress: this.progress, lastError: this.lastError, dir: this.dir };
  }

  readMany(stocks) {
    return stocks.map((stock) => {
      const cached = this.readCache(stock.code);
      return cached ? { ...cached, stock } : null;
    }).filter(Boolean);
  }
}

module.exports = { NewsService, SOURCE_WEIGHT };
