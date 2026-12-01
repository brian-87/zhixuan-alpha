'use strict';

const fs = require('fs');
const path = require('path');
const { fetchJson, mapLimit } = require('./http');

const FIELDS = [
  'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10',
  'f12', 'f13', 'f14', 'f15', 'f16', 'f17', 'f18', 'f20', 'f21', 'f22',
  'f23', 'f24', 'f25', 'f26', 'f37', 'f38', 'f39', 'f40', 'f41', 'f45',
  'f46', 'f49', 'f57', 'f62', 'f100', 'f102', 'f103'
].join(',');

// 沪深主板 + 创业板 + 科创板 + 北交所
const ALL_A_SHARES = 'm:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23,m:0+t:81+s:2048';

const INDEX_LIST = [
  { secid: '1.000001', code: '000001', name: '上证指数', short: '上证' },
  { secid: '0.399001', code: '399001', name: '深证成指', short: '深成' },
  { secid: '0.399006', code: '399006', name: '创业板指', short: '创业板' },
  { secid: '1.000688', code: '000688', name: '科创50', short: '科创50' },
  { secid: '100.HSI', code: 'HSI', name: '恒生指数', short: '恒生' },
  { secid: '100.DJIA', code: 'DJIA', name: '道琼斯', short: '道指' },
  { secid: '100.NDX', code: 'NDX', name: '纳斯达克', short: '纳指' },
  { secid: '100.SPX', code: 'SPX', name: '标普500', short: '标普' }
];

const num = (value) => {
  if (value === null || value === undefined || value === '-' || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const fmtDate = (value) => {
  const text = String(value || '');
  if (!/^\d{8}$/.test(text)) return null;
  return text.slice(0, 4) + '-' + text.slice(4, 6) + '-' + text.slice(6, 8);
};

const boardOf = (market, code) => {
  if (/^(688|689)/.test(code)) return '科创板';
  if (/^(300|301)/.test(code)) return '创业板';
  if (/^(8|4|92)/.test(code)) return '北交所';
  if (market === 1) return '沪主板';
  return '深主板';
};

const limitPctOf = (stock) => {
  const name = stock.name || '';
  if (stock.board === '创业板' || stock.board === '科创板') return 20;
  if (stock.board === '北交所') return 30;
  if (/ST|退/.test(name)) return 5;
  return 10;
};

const normalizeStock = (row) => {
  const code = String(row.f12 || '');
  const market = num(row.f13);
  if (!/^\d{6}$/.test(code)) return null;
  const price = num(row.f2);
  const stock = {
    code,
    market,
    name: String(row.f14 || '').trim(),
    price,
    pct: num(row.f3),
    change: num(row.f4),
    volume: num(row.f5),
    amount: num(row.f6),
    amplitude: num(row.f7),
    turnover: num(row.f8),
    pe: num(row.f9),
    volRatio: num(row.f10),
    high: num(row.f15),
    low: num(row.f16),
    open: num(row.f17),
    prevClose: num(row.f18),
    mcap: num(row.f20),
    floatMcap: num(row.f21),
    speed: num(row.f22),
    pb: num(row.f23),
    mom60: num(row.f24),
    ytd: num(row.f25),
    listDate: fmtDate(row.f26),
    roe: num(row.f37),
    totalShares: num(row.f38),
    floatShares: num(row.f39),
    revenue: num(row.f40),
    revenueGrowth: num(row.f41),
    netProfit: num(row.f45),
    profitGrowth: num(row.f46),
    grossMargin: num(row.f49),
    debtRatio: num(row.f57),
    inflow: num(row.f62),
    industry: row.f100 && row.f100 !== '-' ? String(row.f100) : '其他',
    region: row.f102 && row.f102 !== '-' ? String(row.f102) : '',
    concepts: row.f103 && row.f103 !== '-' ? String(row.f103).split(',').filter(Boolean).slice(0, 12) : []
  };
  stock.board = boardOf(market, code);
  stock.isST = /ST|退/.test(stock.name);
  stock.limitPct = limitPctOf(stock);
  return stock;
};

function breadthOf(stocks) {
  const priced = stocks.filter((s) => s.price != null && s.pct != null);
  const up = priced.filter((s) => s.pct > 0.001).length;
  const down = priced.filter((s) => s.pct < -0.001).length;
  const flat = priced.length - up - down;
  const limitUp = priced.filter((s) => s.pct >= s.limitPct - 0.25 && s.pct > 0).length;
  const limitDown = priced.filter((s) => s.pct <= -(s.limitPct - 0.25)).length;
  const sorted = priced.map((s) => s.pct).sort((a, b) => a - b);
  const medianPct = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  const totalAmount = priced.reduce((sum, s) => sum + (s.amount || 0), 0);
  return {
    total: priced.length,
    up,
    down,
    flat,
    limitUp,
    limitDown,
    medianPct,
    totalAmount,
    upRatio: up + down > 0 ? up / (up + down) : 0.5
  };
}

class MarketService {
  constructor(store, options = {}) {
    this.store = store;
    this.onProgress = options.onProgress || (() => {});
    this.memory = { snapshot: null, indices: null, sectors: null, klines: new Map() };
  }

  async fetchStockPages() {
    const first = await this.fetchPage(1);
    const total = Number(first && first.data && first.data.total) || 0;
    const pages = Math.max(1, Math.ceil(total / 100));
    const rows = [...((first && first.data && first.data.diff) || [])];
    let done = 1;
    this.onProgress({ phase: 'stocks', done, total: pages, label: '扫描全市场' });

    const pageNumbers = Array.from({ length: pages - 1 }, (_, i) => i + 2);
    const failedPages = [];
    const rest = await mapLimit(pageNumbers, 5, async (pn) => {
      try {
        const payload = await this.fetchPage(pn);
        done += 1;
        this.onProgress({ phase: 'stocks', done, total: pages, label: '扫描全市场' });
        const diff = (payload && payload.data && payload.data.diff) || [];
        if (!diff.length) failedPages.push(pn);
        return diff;
      } catch {
        failedPages.push(pn);
        done += 1;
        this.onProgress({ phase: 'stocks', done, total: pages, label: '扫描全市场' });
        return [];
      }
    });
    for (const chunk of rest) rows.push(...chunk);
    if (failedPages.length) {
      const retried = await mapLimit(failedPages, 3, async (pn) => {
        try {
          const payload = await this.fetchPage(pn);
          return (payload && payload.data && payload.data.diff) || [];
        } catch {
          return [];
        }
      });
      for (const chunk of retried) rows.push(...chunk);
    }
    return { total, rows };
  }

  fetchPage(pn) {
    const url =
      'https://push2.eastmoney.com/api/qt/clist/get?pn=' + pn +
      '&pz=100&po=1&np=1&fltt=2&invt=2&fid=f3&fs=' + ALL_A_SHARES +
      '&fields=' + FIELDS;
    return fetchJson(url, { timeout: 20000, retries: 2 });
  }

  async getSnapshot(options = {}) {
    const { force = false, maxAgeMs = 120000 } = options;
    if (!force && this.memory.snapshot && Date.now() - this.memory.snapshot.ts < maxAgeMs) {
      return this.memory.snapshot;
    }
    if (!force && !this.memory.snapshot) {
      const disk = this.store.readCache('stocks.json', maxAgeMs);
      if (disk && Array.isArray(disk.stocks) && disk.stocks.length > 1000) {
        this.memory.snapshot = disk;
        return disk;
      }
    }

    try {
      const { total, rows } = await this.fetchStockPages();
      const map = new Map();
      const premarketMap = new Map();
      for (const row of rows) {
        const stock = normalizeStock(row);
        if (!stock) continue;
        if (stock.price != null && stock.price > 0) {
          map.set(stock.code, stock);
        } else if (stock.prevClose != null && stock.prevClose > 0) {
          premarketMap.set(stock.code, {
            ...stock,
            price: stock.prevClose,
            pct: stock.pct != null ? stock.pct : 0,
            change: stock.change != null ? stock.change : 0
          });
        }
      }
      const stocks = [...map.values()];
      const minExpected = total > 2000 ? Math.min(3500, Math.floor(total * 0.7)) : 1000;
      if (stocks.length < minExpected) {
        // 盘前集合竞价前东方财富 f2 为 "-"，优先回退上一交易日完整缓存；若无缓存再用昨收价兜底。
        const stale = this.store.readStaleCache('stocks.json');
        if (stale && Array.isArray(stale.stocks) && stale.stocks.length > 1000) {
          stale.stale = true;
          this.memory.snapshot = stale;
          return stale;
        }
        const fallbackStocks = [...premarketMap.values()];
        if (fallbackStocks.length >= 1000) {
          const snapshot = { ts: Date.now(), total, stocks: fallbackStocks, premarket: true };
          this.memory.snapshot = snapshot;
          this.store.writeCache('stocks.json', snapshot);
          return snapshot;
        }
        throw new Error('Only received ' + stocks.length + ' stocks');
      }
      const snapshot = { ts: Date.now(), total, stocks };
      this.memory.snapshot = snapshot;
      this.store.writeCache('stocks.json', snapshot);
      return snapshot;
    } catch (error) {
      const stale = this.store.readStaleCache('stocks.json');
      if (stale && Array.isArray(stale.stocks) && stale.stocks.length > 1000) {
        stale.stale = true;
        this.memory.snapshot = stale;
        return stale;
      }
      throw error;
    }
  }

  async getIndices(options = {}) {
    const { force = false, maxAgeMs = 120000 } = options;
    if (!force && this.memory.indices && Date.now() - this.memory.indices.ts < maxAgeMs) {
      return this.memory.indices;
    }
    if (!force && !this.memory.indices) {
      const disk = this.store.readCache('indices.json', maxAgeMs);
      if (disk && Array.isArray(disk.list)) this.memory.indices = disk;
    }
    if (this.memory.indices && !force) return this.memory.indices;

    try {
      const secids = INDEX_LIST.map((item) => item.secid).join(',');
      const url =
        'https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2' +
        '&fields=f1,f2,f3,f4,f6,f12,f13,f14,f104,f105,f106&secids=' + secids;
      const payload = await fetchJson(url, { timeout: 15000, retries: 2 });
      const diff = (payload && payload.data && payload.data.diff) || [];
      const byCode = new Map(diff.map((row) => [String(row.f12), row]));
      const list = INDEX_LIST.map((meta) => {
        const row = byCode.get(meta.code) || {};
        return {
          ...meta,
          price: num(row.f2),
          pct: num(row.f3),
          change: num(row.f4),
          amount: num(row.f6),
          up: num(row.f104),
          down: num(row.f105),
          flat: num(row.f106),
          spark: []
        };
      });
      const withSpark = await Promise.all(
        list.map(async (item) => {
          try {
            const kline = await this.getKline(item.secid.split('.')[0], item.code, 45, { key: 'index_' + item.code });
            return { ...item, spark: kline.map((bar) => bar.close) };
          } catch {
            return item;
          }
        })
      );
      const indices = { ts: Date.now(), list: withSpark };
      this.memory.indices = indices;
      this.store.writeCache('indices.json', indices);
      return indices;
    } catch (error) {
      const stale = this.store.readStaleCache('indices.json');
      if (stale) {
        stale.stale = true;
        this.memory.indices = stale;
        return stale;
      }
      throw error;
    }
  }

  async getSectors(options = {}) {
    const { force = false, maxAgeMs = 120000 } = options;
    if (!force && this.memory.sectors && Date.now() - this.memory.sectors.ts < maxAgeMs) {
      return this.memory.sectors;
    }
    if (!force && !this.memory.sectors) {
      const disk = this.store.readCache('sectors.json', maxAgeMs);
      if (disk && Array.isArray(disk.list)) this.memory.sectors = disk;
    }
    if (this.memory.sectors && !force) return this.memory.sectors;

    try {
      const url =
        'https://push2.eastmoney.com/api/qt/clist/get?pn=1&pz=100&po=1&np=1&fltt=2&invt=2' +
        '&fid=f3&fs=m:90+t:2+f:!50&fields=f12,f14,f2,f3,f62,f104,f105,f128,f136,f140,f141';
      const payload = await fetchJson(url, { timeout: 15000, retries: 2 });
      const rows = (payload && payload.data && payload.data.diff) || [];
      const list = rows.map((row) => ({
        code: String(row.f12 || ''),
        name: String(row.f14 || ''),
        pct: num(row.f3),
        inflow: num(row.f62),
        up: num(row.f104),
        down: num(row.f105),
        leader: row.f128 && row.f128 !== '-' ? String(row.f128) : '',
        leaderCode: row.f140 && row.f140 !== '-' ? String(row.f140) : '',
        leaderPct: num(row.f136)
      }));
      const sectors = { ts: Date.now(), list };
      this.memory.sectors = sectors;
      this.store.writeCache('sectors.json', sectors);
      return sectors;
    } catch (error) {
      const stale = this.store.readStaleCache('sectors.json');
      if (stale) {
        stale.stale = true;
        this.memory.sectors = stale;
        return stale;
      }
      throw error;
    }
  }

  _tencentSymbol(market, code) {
    const c = String(code || '').trim();
    const m = String(market);
    if (m === '100') {
      if (c === 'HSI') return 'hkHSI';
      return null;
    }
    if (/^(8|4|92)/.test(c)) return null;
    if (m === '1' || /^(6|900|000001|000688|000300|000905)/.test(c)) return 'sh' + c;
    return 'sz' + c;
  }

  async _fetchKlineTencent(market, code, days) {
    const sym = this._tencentSymbol(market, code);
    if (!sym) return [];
    const url =
      'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' +
      encodeURIComponent(sym + ',day,,,' + Math.min(640, Math.max(30, Number(days) || 260)) + ',qfq');
    const payload = await fetchJson(url, {
      timeout: 12000,
      retries: 1,
      headers: { Referer: 'https://gu.qq.com/' }
    });
    const node = payload && payload.data && payload.data[sym];
    const raw = (node && (node.qfqday || node.day)) || [];
    const bars = [];
    let prevClose = null;
    for (const row of raw) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const date = String(row[0] || '');
      const open = Number(row[1]);
      const close = Number(row[2]);
      const high = Number(row[3]);
      const low = Number(row[4]);
      const volume = Number(row[5]) || 0;
      if (!date || !Number.isFinite(open) || !Number.isFinite(close) || close <= 0) continue;
      const change = prevClose && prevClose > 0 ? Number((close - prevClose).toFixed(3)) : 0;
      const pct = prevClose && prevClose > 0 ? Number((((close - prevClose) / prevClose) * 100).toFixed(2)) : 0;
      const amplitude = prevClose && prevClose > 0 ? Number((((high - low) / prevClose) * 100).toFixed(2)) : 0;
      prevClose = close;
      bars.push({
        date,
        open,
        close,
        high,
        low,
        volume,
        amount: volume * close * 100,
        amplitude,
        pct,
        change,
        turnover: 0
      });
    }
    return bars.slice(-days);
  }

  _readLocalHistoryKline(code, days, isIndex = false) {
    if (!this.store || !this.store.dir) return [];
    const file = path.join(this.store.dir, 'history', (isIndex ? 'index_' : '') + String(code) + '.json');
    try {
      const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
      const raw = (payload && payload.bars) || [];
      return raw.slice(-days).map((b) => ({
        date: String(b[0]),
        open: Number(b[1]),
        close: Number(b[2]),
        high: Number(b[3]),
        low: Number(b[4]),
        volume: Number(b[5]) || 0,
        amount: Number(b[6]) || 0,
        amplitude: Number(b[7]) || 0,
        pct: Number(b[8]) || 0,
        change: Number(b[9]) || 0,
        turnover: Number(b[10]) || 0
      })).filter((b) => b.date && Number.isFinite(b.close) && b.close > 0);
    } catch {
      return [];
    }
  }

  async getKline(market, code, days = 260, options = {}) {
    const key = options.key || 'k_' + market + '_' + code + '_' + days;
    const cached = this.memory.klines.get(key);
    const ttl = options.ttl || 180000;
    if (cached && Date.now() - cached.ts < ttl) return cached.bars;

    const isIndex = String(key).startsWith('index_') || String(market) === '100';
    let lastError = null;

    // 1) 主源：东方财富前复权日 K（底层已自动改用 Connection: close 原生 socket）
    try {
      const url =
        'https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=' + market + '.' + code +
        '&klt=101&fqt=1&lmt=' + days + '&end=20500101' +
        '&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61';
      const payload = await fetchJson(url, { timeout: 12000, retries: 1 });
      const raw = (payload && payload.data && payload.data.klines) || [];
      const bars = raw.map((line) => {
        const [date, open, close, high, low, volume, amount, amplitude, pct, change, turnover] = line.split(',');
        return {
          date,
          open: Number(open),
          close: Number(close),
          high: Number(high),
          low: Number(low),
          volume: Number(volume),
          amount: Number(amount),
          amplitude: Number(amplitude),
          pct: Number(pct),
          change: Number(change),
          turnover: Number(turnover)
        };
      }).filter((b) => b.date && Number.isFinite(b.close) && b.close > 0);
      if (bars.length) {
        this.memory.klines.set(key, { ts: Date.now(), bars });
        return bars;
      }
    } catch (error) {
      lastError = error;
    }

    // 2) 备源：腾讯财经前复权日 K
    try {
      const tencentBars = await this._fetchKlineTencent(market, code, days);
      if (tencentBars.length) {
        this.memory.klines.set(key, { ts: Date.now(), bars: tencentBars });
        return tencentBars;
      }
    } catch (error) {
      lastError = error;
    }

    // 3) 离线/限流兜底：内存旧缓存或本地 800 股历史库
    if (cached && cached.bars && cached.bars.length) return cached.bars;
    const localBars = this._readLocalHistoryKline(code, days, isIndex);
    if (localBars.length) {
      this.memory.klines.set(key, { ts: Date.now(), bars: localBars });
      return localBars;
    }

    throw lastError || new Error('No kline for ' + code);
  }

  async search(query, limit = 8) {
    const snapshot = await this.getSnapshot();
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    return snapshot.stocks
      .filter((s) => s.code.includes(q) || s.name.toLowerCase().includes(q))
      .slice(0, limit)
      .map((s) => ({ code: s.code, name: s.name, price: s.price, pct: s.pct, board: s.board }));
  }
}

module.exports = { MarketService, INDEX_LIST, breadthOf, num };
