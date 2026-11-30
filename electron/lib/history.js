'use strict';

const fs = require('fs');
const path = require('path');
const { fetchJson, mapLimit, sleep } = require('./http');

const HISTORY_VERSION = 2;
const DEFAULT_DAYS = 800;
const UNIVERSE_SIZE = 800;
const INDEX_CODE = '000905';
const FALLBACK_INDEX_CODE = '000001';

const num = (value) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

function parseKlines(raw) {
  // Compact storage: [date, open, close, high, low, volume, amount, amplitude, pct, change, turnover]
  return (raw || []).map((line) => {
    const p = line.split(',');
    return [
      p[0],
      Number(p[1]),
      Number(p[2]),
      Number(p[3]),
      Number(p[4]),
      Number(p[5]),
      Number(p[6]),
      Number(p[7]),
      Number(p[8]),
      Number(p[9]),
      Number(p[10])
    ];
  });
}

function writeCompact(file, value) {
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
  fs.renameSync(tmp, file);
}

class HistoryService {
  constructor(store, market, options = {}) {
    this.store = store;
    this.market = market;
    this.onProgress = options.onProgress || (() => {});
    // 历史库属于用户数据，放在 userData/history，而不是可被清理的 cache 目录。
    this.dir = path.join(store.dir, 'history');
    fs.mkdirSync(this.dir, { recursive: true });
    this.metaFile = path.join(this.dir, 'meta.json');
    this.meta = this.readJson(this.metaFile, null);
    this.syncing = false;
    this.progress = null;
    this.lastError = null;
  }

  readJson(file, fallback) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
  }

  stockFile(code) {
    return path.join(this.dir, code + '.json');
  }

  indexFile(code) {
    return path.join(this.dir, 'index_' + code + '.json');
  }

  readStock(code) {
    return this.readJson(this.stockFile(code), null);
  }

  readIndex(code = INDEX_CODE) {
    return this.readJson(this.indexFile(code), null);
  }

  status() {
    const meta = this.meta;
    return {
      ready: Boolean(meta && meta.version === HISTORY_VERSION && meta.count >= 100),
      version: HISTORY_VERSION,
      count: meta ? meta.count : 0,
      expected: UNIVERSE_SIZE,
      barCount: meta ? meta.barCount : 0,
      days: meta ? meta.days : DEFAULT_DAYS,
      universe: meta ? meta.universe || [] : [],
      updatedAt: meta ? meta.updatedAt : null,
      asOf: meta ? meta.asOf : null,
      failed: meta ? meta.failed || 0 : 0,
      syncing: this.syncing,
      progress: this.progress,
      lastError: this.lastError
    };
  }

  selectUniverse(snapshot) {
    const now = Date.now();
    return snapshot.stocks
      .filter((stock) => {
        if (!Number.isFinite(stock.price) || stock.price < 2) return false;
        if (stock.isST || String(stock.name).includes('退')) return false;
        if (stock.board === '北交所') return false;
        if (!Number.isFinite(stock.amount) || stock.amount < 3e7) return false;
        if (stock.listDate) {
          const days = (now - new Date(stock.listDate + 'T00:00:00+08:00').getTime()) / 86400000;
          if (days < 90) return false;
        }
        return true;
      })
      .sort((a, b) => (b.amount || 0) - (a.amount || 0))
      .slice(0, UNIVERSE_SIZE)
      .map((stock) => ({
        code: stock.code,
        name: stock.name,
        market: stock.market,
        board: stock.board,
        industry: stock.industry,
        limitPct: stock.limitPct,
        amount: stock.amount
      }));
  }

  async fetchBars(market, code, days = DEFAULT_DAYS) {
    const url =
      'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + market + '.' + code +
      '&klt=101&fqt=1&lmt=' + days + '&end=20500101' +
      '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61';
    const payload = await fetchJson(url, { timeout: 20000, retries: 2 });
    return parseKlines(payload && payload.data && payload.data.klines);
  }

  async sync(options = {}) {
    if (this.syncing) return this.status();
    this.syncing = true;
    this.lastError = null;
    const force = Boolean(options.force);
    const emit = (payload) => {
      this.progress = payload;
      this.onProgress(payload);
    };
    try {
      emit({ phase: 'prepare', done: 0, total: 0, label: '准备股票池' });
      const snapshot = await this.market.getSnapshot({ force: false });
      const universe = this.selectUniverse(snapshot);
      if (universe.length < 100) throw new Error('股票池不足：' + universe.length);

      emit({ phase: 'index', done: 0, total: 2, label: '同步基准指数' });
      const indexes = [];
      for (const code of [INDEX_CODE, FALLBACK_INDEX_CODE]) {
        try {
          const bars = await this.fetchBars(1, code, DEFAULT_DAYS);
          if (bars.length > 60) {
            writeCompact(this.indexFile(code), { code, bars, updatedAt: Date.now() });
            indexes.push(code);
          }
        } catch (error) {
          // 基准指数失败不阻塞个股历史同步
        }
        emit({ phase: 'index', done: indexes.length, total: 2, label: '同步基准指数' });
      }
      if (!indexes.length) throw new Error('无法获取基准指数');

      const total = universe.length;
      let done = 0;
      let bars = 0;
      let failures = 0;
      const failedCodes = [];

      await mapLimit(universe, 6, async (item) => {
        try {
          await sleep(20);
          const data = await this.fetchBars(item.market, item.code, DEFAULT_DAYS);
          if (data.length < 80) throw new Error('K线不足');
          writeCompact(this.stockFile(item.code), {
            v: HISTORY_VERSION,
            code: item.code,
            name: item.name,
            market: item.market,
            board: item.board,
            limitPct: item.limitPct,
            industry: item.industry,
            bars: data
          });
          bars += data.length;
        } catch (error) {
          failures += 1;
          failedCodes.push(item.code);
        } finally {
          done += 1;
          if (done === 1 || done % 10 === 0 || done === total) {
            emit({ phase: 'history', done, total, label: '同步历史行情' });
          }
        }
      });

      const asOf = (() => {
        const index = this.readIndex(INDEX_CODE) || this.readIndex(FALLBACK_INDEX_CODE);
        const list = index && index.bars ? index.bars : [];
        return list.length ? list[list.length - 1][0] : null;
      })();

      this.meta = {
        version: HISTORY_VERSION,
        createdAt: this.meta && this.meta.createdAt ? this.meta.createdAt : Date.now(),
        updatedAt: Date.now(),
        days: DEFAULT_DAYS,
        count: total - failures,
        expected: total,
        barCount: bars,
        failed: failures,
        failedCodes: failedCodes.slice(0, 50),
        asOf,
        universe
      };
      writeCompact(this.metaFile, this.meta);
      this.syncing = false;
      emit({ phase: 'done', done: total, total, label: '历史库已就绪' });
      return this.status();
    } catch (error) {
      this.lastError = error.message;
      emit({ phase: 'error', done: 0, total: 0, label: '同步失败：' + error.message });
      throw error;
    } finally {
      this.syncing = false;
    }
  }

  async loadAll() {
    if (!this.meta || !Array.isArray(this.meta.universe)) return [];
    const items = [];
    for (const item of this.meta.universe) {
      const data = this.readStock(item.code);
      if (data && Array.isArray(data.bars) && data.bars.length >= 120) {
        items.push({ ...item, bars: data.bars });
      }
    }
    return items;
  }

  async loadBenchmark() {
    return this.readIndex(INDEX_CODE) || this.readIndex(FALLBACK_INDEX_CODE);
  }
}

module.exports = { HistoryService, HISTORY_VERSION, DEFAULT_DAYS, UNIVERSE_SIZE };
