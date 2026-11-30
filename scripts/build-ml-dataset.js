'use strict';

/**
 * Build the training matrix from the local history cache.
 * Features are produced by the same rawAt() used at inference time, so the
 * model contract cannot drift between Python training and Node inference.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { JsonStore } = require('../electron/lib/store');
const { MarketService } = require('../electron/lib/market');
const { HistoryService } = require('../electron/lib/history');
const { prepare, rawAt } = require('../electron/lib/strategies/technical');
const { ML_FEATURES, mlFeatureVector } = require('../electron/lib/strategies/ml-features');

const OUT = path.join(__dirname, '..', 'data', 'ml-dataset.csv');

async function main() {
  const dir = path.join(os.homedir(), 'Library/Application Support/ZhiXuanAlpha');
  const store = new JsonStore(dir);
  const market = new MarketService(store, {});
  const history = new HistoryService(store, market, {});
  const items = await history.loadAll();
  const benchRaw = await history.loadBenchmark();
  if (!items.length || !benchRaw) throw new Error('history not ready');
  const benchmark = (() => {
    const bars = benchRaw.bars;
    const dates = bars.map((b) => b[0]);
    const closes = bars.map((b) => b[2]);
    const ret20 = new Array(bars.length).fill(0);
    for (let i = 20; i < closes.length; i += 1) {
      ret20[i] = ((closes[i] - closes[i - 20]) / closes[i - 20]) * 100;
    }
    return { bars, dates, closes, ret20, dateMap: new Map(dates.map((d, i) => [d, i])) };
  })();

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const stream = fs.createWriteStream(OUT, { encoding: 'utf8' });
  stream.write(['date', 'code', 'label', ...ML_FEATURES].join(',') + '\n');

  let rows = 0;
  let skipped = 0;
  let buffer = [];
  const started = Date.now();
  for (const item of items) {
    const p = prepare(item);
    for (let i = 70; i + 10 < p.n; i += 1) {
      const raw = rawAt(p, i, benchmark);
      if (!raw) { skipped += 1; continue; }
      if (raw.amount < 5e7 || raw.limitUp || raw.close < 2) { skipped += 1; continue; }
      const benchIdx = benchmark.dateMap.get(p.dates[i]);
      if (benchIdx == null || benchIdx + 10 >= benchmark.closes.length) { skipped += 1; continue; }
      const stockFwd = p.closes[i + 10] / p.closes[i] - 1;
      const benchFwd = benchmark.closes[benchIdx + 10] / benchmark.closes[benchIdx] - 1;
      const label = stockFwd - benchFwd;
      if (!Number.isFinite(label)) { skipped += 1; continue; }
      const vector = mlFeatureVector(raw);
      if (vector.some((v) => !Number.isFinite(v))) { skipped += 1; continue; }
      buffer.push([p.dates[i], item.code, label.toFixed(6), ...vector.map((v) => Number(v).toFixed(6))].join(','));
      rows += 1;
      if (buffer.length >= 2000) {
        if (!stream.write(buffer.join('\n') + '\n')) {
          await new Promise((resolve) => stream.once('drain', resolve));
        }
        buffer = [];
      }
    }
    if (rows % 50000 < 1000) process.stdout.write('rows ' + rows + '\n');
  }
  if (buffer.length) stream.write(buffer.join('\n') + '\n');
  await new Promise((resolve) => stream.end(resolve));
  console.log('dataset rows', rows, 'skipped', skipped, 'sec', ((Date.now() - started) / 1000).toFixed(1));
  console.log('file', OUT, 'MB', (fs.statSync(OUT).size / 1e6).toFixed(1));
}

main().catch((error) => { console.error(error); process.exit(1); });
