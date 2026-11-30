'use strict';

const fs = require('fs');
const path = require('path');
const { shanghaiDate } = require('./nlp');

const STRATEGY_KEYS = ['resonance', 'technical', 'ml', 'nlp'];
const STRATEGY_LABELS = {
  resonance: '三策共振',
  technical: '量价技术',
  ml: '机器学习',
  nlp: 'NLP 舆情'
};

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeAtomic(file, payload) {
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function firstIndexAfter(dates, targetDate) {
  let lo = 0;
  let hi = dates.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= targetDate) lo = mid + 1;
    else hi = mid;
  }
  return lo < dates.length ? lo : -1;
}

function findDateIndex(dates, targetDate) {
  let lo = 0;
  let hi = dates.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] === targetDate) return mid;
    if (dates[mid] < targetDate) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

function summarizeHorizon(items, key) {
  const valid = items.filter((item) => item[key] != null && Number.isFinite(item[key].ret));
  if (!valid.length) return null;
  const avgReturn = valid.reduce((sum, item) => sum + item[key].ret, 0) / valid.length;
  const benchItems = valid.filter((item) => Number.isFinite(item[key].benchRet));
  const benchReturn = benchItems.length
    ? benchItems.reduce((sum, item) => sum + item[key].benchRet, 0) / benchItems.length
    : 0;
  const wins = valid.filter((item) => item[key].ret > 0).length;
  const beatBench = valid.filter((item) => item[key].ret > (item[key].benchRet || 0)).length;
  return {
    count: valid.length,
    avgReturn: Number((avgReturn * 100).toFixed(2)),
    benchReturn: Number((benchReturn * 100).toFixed(2)),
    excess: Number(((avgReturn - benchReturn) * 100).toFixed(2)),
    winRate: Number(((wins / valid.length) * 100).toFixed(1)),
    beatRate: Number(((beatBench / valid.length) * 100).toFixed(1))
  };
}

function aggregateSnapshots(snapshots, key) {
  const valid = snapshots.filter((snap) => snap[key] && Number.isFinite(snap[key].avgReturn));
  if (!valid.length) return null;
  const avgReturn = valid.reduce((sum, s) => sum + s[key].avgReturn, 0) / valid.length;
  const benchReturn = valid.reduce((sum, s) => sum + s[key].benchReturn, 0) / valid.length;
  const excess = valid.reduce((sum, s) => sum + s[key].excess, 0) / valid.length;
  const wins = valid.filter((s) => s[key].avgReturn > 0).length;
  const beat = valid.filter((s) => s[key].excess > 0).length;
  return {
    periods: valid.length,
    avgReturn: Number(avgReturn.toFixed(2)),
    benchReturn: Number(benchReturn.toFixed(2)),
    excess: Number(excess.toFixed(2)),
    winRate: Number(((wins / valid.length) * 100).toFixed(1)),
    beatRate: Number(((beat / valid.length) * 100).toFixed(1))
  };
}

class SignalTracker {
  constructor(store, history, market) {
    this.store = store;
    this.history = history;
    this.market = market;
    this.dir = path.join(store.dir, 'signal-history');
    this.nlpHistoryDir = path.join(store.dir, 'nlp-history');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  snapshotFile(date) {
    return path.join(this.dir, date + '.json');
  }

  recordSnapshot(strategyKey, result, options = {}) {
    if (!STRATEGY_KEYS.includes(strategyKey)) return null;
    if (!result || !Array.isArray(result.picks) || !result.picks.length) return null;
    const rawDate = typeof result.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(result.asOf)
      ? result.asOf
      : shanghaiDate(Date.now());
    if (!rawDate) return null;

    const file = this.snapshotFile(rawDate);
    const existing = readJsonSafe(file) || { date: rawDate, savedAt: Date.now(), strategies: {} };
    if (!existing.strategies || typeof existing.strategies !== 'object') existing.strategies = {};

    const picks = result.picks.slice(0, 20).map((item, idx) => ({
      code: String(item.code || ''),
      name: String(item.name || ''),
      industry: String(item.industry || '其他'),
      rank: item.rank || idx + 1,
      price: Number.isFinite(Number(item.price)) ? Number(item.price) : null,
      score: Number.isFinite(Number(item.score)) ? Number(item.score) : null,
      sentiment: Number.isFinite(Number(item.sentiment)) ? Number(item.sentiment) : null,
      tierLabel: item.tierLabel || null,
      tags: Array.isArray(item.tags) ? item.tags.slice(0, 3) : []
    })).filter((p) => /^\d{6}$/.test(p.code));

    if (!picks.length) return null;

    const prev = existing.strategies[strategyKey];
    if (!options.force && prev && Array.isArray(prev.picks) && prev.picks.length === picks.length) {
      const same = prev.picks.every((p, idx) => p.code === picks[idx].code);
      if (same) return { saved: false, date: rawDate, strategy: strategyKey, count: picks.length };
    }

    existing.savedAt = Date.now();
    existing.strategies[strategyKey] = {
      asOf: rawDate,
      recordedAt: Date.now(),
      picks
    };
    writeAtomic(file, existing);
    return { saved: true, date: rawDate, strategy: strategyKey, count: picks.length };
  }

  async captureAll(strategies = {}) {
    const captured = [];
    const errors = [];
    const tasks = [
      ['technical', async () => strategies.technical && strategies.technical.latest(20)],
      ['ml', async () => strategies.ml && strategies.ml.latest(20)],
      ['resonance', async () => strategies.resonance && strategies.resonance.latest({ limit: 20 })],
      ['nlp', async () => strategies.nlp && strategies.nlp.latest({ universeSize: 120, limit: 20 })]
    ];

    for (const [key, runner] of tasks) {
      try {
        const res = await runner();
        if (res && Array.isArray(res.picks) && res.picks.length) {
          const rec = this.recordSnapshot(key, res, { force: true });
          if (rec) captured.push(rec);
        }
      } catch (err) {
        errors.push({ strategy: key, error: err && err.message ? err.message : String(err) });
      }
    }
    const evaluation = await this.evaluate({ strategy: 'all' });
    return { captured, errors, evaluation };
  }

  _listRawRecords() {
    const byDate = new Map();
    const readDirDates = (dir) => {
      try {
        return fs.readdirSync(dir)
          .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
          .sort();
      } catch {
        return [];
      }
    };

    for (const name of readDirDates(this.dir)) {
      const data = readJsonSafe(path.join(this.dir, name));
      if (!data || !data.strategies) continue;
      const date = data.date || name.slice(0, 10);
      byDate.set(date, { date, strategies: { ...data.strategies } });
    }

    // 兼容只读合并已有的 nlp-history/YYYY-MM-DD.json 快照，不修改原目录
    for (const name of readDirDates(this.nlpHistoryDir)) {
      const date = name.slice(0, 10);
      const data = readJsonSafe(path.join(this.nlpHistoryDir, name));
      if (!data || !Array.isArray(data.picks) || !data.picks.length) continue;
      if (!byDate.has(date)) byDate.set(date, { date, strategies: {} });
      const rec = byDate.get(date);
      if (!rec.strategies.nlp) {
        rec.strategies.nlp = {
          asOf: date,
          recordedAt: data.savedAt || null,
          source: 'nlp-history',
          picks: data.picks.slice(0, 20).map((item, idx) => ({
            code: String(item.code || ''),
            name: String(item.name || ''),
            industry: String(item.industry || '其他'),
            rank: idx + 1,
            price: Number.isFinite(Number(item.price)) ? Number(item.price) : null,
            score: null,
            sentiment: Number.isFinite(Number(item.sentiment)) ? Number(item.sentiment) : null,
            tags: Array.isArray(item.tags) ? item.tags.slice(0, 3) : []
          })).filter((p) => /^\d{6}$/.test(p.code))
        };
      }
    }

    return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  }

  async evaluate(options = {}) {
    const strategyFilter = STRATEGY_KEYS.includes(options.strategy) ? options.strategy : 'all';
    const maxSnapshots = clamp(Number(options.limit) || 30, 1, 90);
    const records = this._listRawRecords();

    const benchRaw = this.history ? (this.history.readIndex('000905') || this.history.readIndex('000001')) : null;
    const benchBars = benchRaw && Array.isArray(benchRaw.bars) ? benchRaw.bars : [];
    const benchDates = benchBars.map((b) => b[0]);
    const benchOpens = benchBars.map((b) => Number(b[1]));
    const benchCloses = benchBars.map((b) => Number(b[2]));
    const latestHistoryDate = benchDates.length ? benchDates[benchDates.length - 1] : null;

    let liveQuoteByCode = new Map();
    let liveDate = null;
    let liveBenchPrice = null;
    if (this.market) {
      try {
        const snap = await this.market.getSnapshot({ force: false });
        if (snap && Array.isArray(snap.stocks)) {
          liveDate = snap.ts ? shanghaiDate(snap.ts) : null;
          liveQuoteByCode = new Map(snap.stocks.map((s) => [s.code, s]));
        }
      } catch {
        // 离线或盘前无快照时仅使用本地历史库评估
      }
      try {
        const idx = await this.market.getIndices({ force: false });
        const list = (idx && idx.list) || [];
        const sh = list.find((item) => item.code === '000001');
        if (sh && Number.isFinite(sh.price) && sh.price > 0) liveBenchPrice = sh.price;
      } catch {
        // ignore
      }
    }

    const stockCache = new Map();
    const getStockBars = (code) => {
      if (stockCache.has(code)) return stockCache.get(code);
      const raw = this.history ? this.history.readStock(code) : null;
      const bars = raw && Array.isArray(raw.bars) ? raw.bars : [];
      const dates = bars.map((b) => b[0]);
      const entry = { bars, dates };
      stockCache.set(code, entry);
      return entry;
    };

    const evaluatedAll = [];

    for (const rec of records) {
      const signalDate = rec.date;
      const benchEntryIdx = firstIndexAfter(benchDates, signalDate);
      const entryDate = benchEntryIdx >= 0 ? benchDates[benchEntryIdx] : null;
      const benchSignalIdx = findDateIndex(benchDates, signalDate);

      for (const strategyKey of STRATEGY_KEYS) {
        const entry = rec.strategies[strategyKey];
        if (!entry || !Array.isArray(entry.picks) || !entry.picks.length) continue;

        const pickResults = entry.picks.map((pick) => {
          const { bars, dates } = getStockBars(pick.code);
          const live = liveQuoteByCode.get(pick.code) || null;
          const livePrice = live && Number.isFinite(live.price) && live.price > 0 ? live.price : null;

          let entryPrice = null;
          let stockEntryIdx = -1;
          let executionMode = 'pending';

          if (entryDate && dates.length) {
            stockEntryIdx = findDateIndex(dates, entryDate);
            if (stockEntryIdx < 0) stockEntryIdx = firstIndexAfter(dates, signalDate);
            if (stockEntryIdx >= 0 && Number.isFinite(Number(bars[stockEntryIdx][1])) && Number(bars[stockEntryIdx][1]) > 0) {
              entryPrice = Number(bars[stockEntryIdx][1]);
              executionMode = 't1_open';
            }
          }

          let refClose = Number.isFinite(pick.price) && pick.price > 0 ? pick.price : null;
          if (!refClose && dates.length) {
            const sigIdx = findDateIndex(dates, signalDate);
            if (sigIdx >= 0 && Number.isFinite(Number(bars[sigIdx][2]))) refClose = Number(bars[sigIdx][2]);
          }

          const horizonMetrics = (days) => {
            if (stockEntryIdx < 0 || !entryPrice) return null;
            const exitIdx = stockEntryIdx + days;
            if (exitIdx >= bars.length) return null;
            const exitOpen = Number(bars[exitIdx][1]);
            if (!Number.isFinite(exitOpen) || exitOpen <= 0) return null;
            const ret = exitOpen / entryPrice - 1;
            let benchRet = 0;
            if (benchEntryIdx >= 0 && benchEntryIdx + days < benchOpens.length && benchOpens[benchEntryIdx] > 0) {
              benchRet = benchOpens[benchEntryIdx + days] / benchOpens[benchEntryIdx] - 1;
            }
            return {
              ret,
              benchRet,
              exitDate: dates[exitIdx]
            };
          };

          const t5 = horizonMetrics(5);
          const t10 = horizonMetrics(10);
          const t20 = horizonMetrics(20);

          let latest = null;
          if (stockEntryIdx >= 0 && entryPrice) {
            const lastBarIdx = bars.length - 1;
            const useLive = Boolean(livePrice && liveDate && liveDate > dates[lastBarIdx]);
            const curPrice = useLive ? livePrice : Number(bars[lastBarIdx][2]);
            if (Number.isFinite(curPrice) && curPrice > 0) {
              const ret = curPrice / entryPrice - 1;
              let benchRet = 0;
              if (benchEntryIdx >= 0 && benchOpens[benchEntryIdx] > 0) {
                const benchEnd = benchCloses[benchCloses.length - 1];
                if (Number.isFinite(benchEnd) && benchEnd > 0) {
                  benchRet = benchEnd / benchOpens[benchEntryIdx] - 1;
                }
              }
              latest = {
                ret,
                benchRet,
                price: curPrice,
                holdingDays: Math.max(1, lastBarIdx - stockEntryIdx + (useLive ? 1 : 0)),
                asOf: useLive ? liveDate : dates[lastBarIdx]
              };
            }
          } else if (refClose && livePrice && liveDate && liveDate > signalDate) {
            // 信号日后最新盘中尚未落入历史库，按信号日收盘价做盘中参考跟踪
            const ret = livePrice / refClose - 1;
            let benchRet = 0;
            if (benchSignalIdx >= 0 && benchCloses[benchSignalIdx] > 0 && liveBenchPrice && benchRaw && benchRaw.code === '000001') {
              benchRet = liveBenchPrice / benchCloses[benchSignalIdx] - 1;
            }
            latest = {
              ret,
              benchRet,
              price: livePrice,
              holdingDays: 1,
              asOf: liveDate,
              intradayRef: true
            };
            executionMode = 'live_ref';
          }

          return {
            code: pick.code,
            name: pick.name,
            industry: pick.industry,
            rank: pick.rank,
            score: pick.score,
            sentiment: pick.sentiment,
            tierLabel: pick.tierLabel || null,
            tags: pick.tags || [],
            signalPrice: refClose,
            entryPrice: entryPrice || refClose,
            executionMode,
            t5: t5 ? { ret: Number((t5.ret * 100).toFixed(2)), benchRet: Number((t5.benchRet * 100).toFixed(2)), exitDate: t5.exitDate } : null,
            t10: t10 ? { ret: Number((t10.ret * 100).toFixed(2)), benchRet: Number((t10.benchRet * 100).toFixed(2)), exitDate: t10.exitDate } : null,
            t20: t20 ? { ret: Number((t20.ret * 100).toFixed(2)), benchRet: Number((t20.benchRet * 100).toFixed(2)), exitDate: t20.exitDate } : null,
            latest: latest
              ? {
                  ret: Number((latest.ret * 100).toFixed(2)),
                  benchRet: Number((latest.benchRet * 100).toFixed(2)),
                  price: Number(latest.price.toFixed(2)),
                  holdingDays: latest.holdingDays,
                  asOf: latest.asOf
                }
              : null,
            _raw: { t5, t10, t20, latest }
          };
        });

        const rawItems = pickResults.map((p) => p._raw);
        const t5 = summarizeHorizon(rawItems, 't5');
        const t10 = summarizeHorizon(rawItems, 't10');
        const t20 = summarizeHorizon(rawItems, 't20');
        const latest = summarizeHorizon(rawItems, 'latest');
        const holdingDaysList = pickResults.map((p) => p.latest && p.latest.holdingDays).filter(Boolean);
        const holdingDays = holdingDaysList.length ? Math.max(...holdingDaysList) : 0;
        const status = t20 ? 'settled' : latest ? 'tracking' : 'pending';

        evaluatedAll.push({
          id: signalDate + '_' + strategyKey,
          date: signalDate,
          entryDate,
          strategy: strategyKey,
          strategyLabel: STRATEGY_LABELS[strategyKey],
          pickCount: pickResults.length,
          status,
          holdingDays,
          t5,
          t10,
          t20,
          latest,
          picks: pickResults.map(({ _raw, ...rest }) => rest)
        });
      }
    }

    const summaryByStrategy = {};
    for (const key of STRATEGY_KEYS) {
      const list = evaluatedAll.filter((item) => item.strategy === key);
      summaryByStrategy[key] = {
        strategy: key,
        label: STRATEGY_LABELS[key],
        snapshotCount: list.length,
        trackedCount: list.filter((item) => item.status !== 'pending').length,
        t5: aggregateSnapshots(list, 't5'),
        t10: aggregateSnapshots(list, 't10'),
        t20: aggregateSnapshots(list, 't20'),
        latest: aggregateSnapshots(list, 'latest')
      };
    }

    const filtered = strategyFilter === 'all'
      ? evaluatedAll
      : evaluatedAll.filter((item) => item.strategy === strategyFilter);

    return {
      asOf: liveDate || latestHistoryDate || shanghaiDate(Date.now()),
      latestHistoryDate,
      liveDate,
      totalSnapshots: evaluatedAll.length,
      totalDates: records.length,
      summaryByStrategy,
      snapshots: filtered.slice(0, maxSnapshots),
      updatedAt: Date.now()
    };
  }
}

module.exports = { SignalTracker, STRATEGY_KEYS, STRATEGY_LABELS };
