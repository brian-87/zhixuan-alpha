'use strict';

/**
 * Build the expanded-feature training matrix from the local history cache.
 * The feature order comes from ml-features.js and is shared with Node inference.
 *
 * Output columns: date, code, industry, label, ...ML_FEATURES_V2
 * label is the 10-day excess return vs the CSI 500 benchmark.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { JsonStore } = require('../electron/lib/store');
const { MarketService } = require('../electron/lib/market');
const { HistoryService } = require('../electron/lib/history');
const { prepare, rawAt } = require('../electron/lib/strategies/technical');
const { ML_FEATURES_V2, mlFeatureVectorV2 } = require('../electron/lib/strategies/ml-features');

const OUT = path.join(__dirname, '..', 'data', 'ml-dataset-v2.csv');

function quote(value) {
  const text = String(value == null ? '' : value);
  return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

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
  stream.write(['date', 'code', 'industry', 'label', ...ML_FEATURES_V2].join(',') + '\n');

  let rows = 0;
  let skipped = 0;
  let buffer = [];
  const started = Date.now();
  for (const item of items) {
    const p = prepare(item);
    for (let i = 130; i + 10 < p.n; i += 1) {
      const raw = rawAt(p, i, benchmark);
      if (!raw) { skipped += 1; continue; }
      if (raw.amount < 5e7 || raw.limitUp || raw.close < 2) { skipped += 1; continue; }
      const benchIdx = benchmark.dateMap.get(p.dates[i]);
      if (benchIdx == null || benchIdx + 10 >= benchmark.closes.length) { skipped += 1; continue; }
      const stockFwd = p.closes[i + 10] / p.closes[i] - 1;
      const benchFwd = benchmark.closes[benchIdx + 10] / benchmark.closes[benchIdx] - 1;
      const label = stockFwd - benchFwd;
      if (!Number.isFinite(label)) { skipped += 1; continue; }
      const vector = mlFeatureVectorV2(raw);
      if (vector.some((v) => !Number.isFinite(v))) { skipped += 1; continue; }
      buffer.push([
        p.dates[i],
        item.code,
        quote(item.industry || '未分类'),
        label.toFixed(6),
        ...vector.map((v) => Number(v).toFixed(6))
      ].join(','));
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
  console.log('features', ML_FEATURES_V2.length);
  console.log('file', OUT, 'MB', (fs.statSync(OUT).size / 1e6).toFixed(1));
}

main().catch((error) => { console.error(error); process.exit(1); });
