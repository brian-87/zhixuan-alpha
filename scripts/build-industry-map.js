'use strict';

/** Export code -> industry mapping for label-neutralized training. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { JsonStore } = require('../electron/lib/store');
const { MarketService } = require('../electron/lib/market');
const { HistoryService } = require('../electron/lib/history');

(async () => {
  const store = new JsonStore(path.join(os.homedir(), 'Library/Application Support/ZhiXuanAlpha'));
  const market = new MarketService(store, {});
  const history = new HistoryService(store, market, {});
  const items = await history.loadAll();
  const map = {};
  for (const item of items) map[item.code] = item.industry || '未分类';
  const out = path.join(__dirname, '..', 'data', 'industry-map.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(map));
  console.log('industries', new Set(Object.values(map)).size, 'stocks', Object.keys(map).length, out);
})().catch((error) => { console.error(error); process.exit(1); });
