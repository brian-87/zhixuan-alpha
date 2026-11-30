'use strict';

const os = require('os');
const path = require('path');
const fs = require('fs');
const { JsonStore } = require('../electron/lib/store');
const { MarketService, breadthOf } = require('../electron/lib/market');
const engine = require('../electron/lib/engine');

async function main() {
  const dir = path.join(os.tmpdir(), 'zhixuan-probe');
  fs.mkdirSync(dir, { recursive: true });
  const store = new JsonStore(dir);
  const market = new MarketService(store, {
    onProgress: (p) => {
      if (p.done === 1 || p.done % 10 === 0 || p.done === p.total) {
        process.stdout.write('  scan ' + p.done + '/' + p.total + '\n');
      }
    }
  });

  console.log('Fetching snapshot...');
  const t0 = Date.now();
  const snapshot = await market.getSnapshot();
  console.log('snapshot', snapshot.stocks.length, 'stocks in', ((Date.now() - t0) / 1000).toFixed(1) + 's');

  const indices = await market.getIndices();
  const sectors = await market.getSectors();
  console.log('indices', indices.list.map((i) => i.name + ' ' + i.pct + '%').join(' | '));
  console.log('sectors', sectors.list.length, 'top:', sectors.list.slice(0, 3).map((s) => s.name + ' ' + s.pct + '%').join(', '));

  const breadth = breadthOf(snapshot.stocks);
  console.log('breadth', JSON.stringify(breadth));
  const regime = engine.buildRegime(indices.list, breadth);
  console.log('regime', JSON.stringify(regime));

  const settings = { riskProfile: 'balanced' };
  const { scored, profile, industries } = engine.scoreUniverse(snapshot.stocks, settings, regime);
  console.log('profile', profile.label, 'scored', scored.length);
  console.log('top 15:');
  for (const s of scored.slice(0, 15)) {
    console.log(
      [s.code, s.name, s.price, (s.pct > 0 ? '+' : '') + s.pct + '%', 'score=' + s.score,
        'T' + s.factors.trend, 'V' + s.factors.value, 'Q' + s.factors.quality,
        'F' + s.factors.flow, 'R' + s.factors.risk, s.industry, s.tags.join('/')].join('  ')
    );
  }
  const picks = engine.selectPicks(scored, 10);
  console.log('picks', picks.map((s) => s.code + ' ' + s.name + ' ' + s.score).join(' | '));

  const top = picks[0] || scored[0];
  const kline = await market.getKline(top.market, top.code, 260);
  const indexBars = await market.getKline(1, '000001', 260, { key: 'index_000001' });
  const detail = engine.buildDetail(top, kline, indexBars, { regime, industries, settings });
  console.log('\nDETAIL', top.code, top.name, 'bars', kline.length);
  console.log(JSON.stringify(detail.indicators, null, 1));
  console.log(JSON.stringify(detail.plan, null, 1));
  console.log(detail.narrative.paragraphs.map((p) => '[' + p.label + '] ' + p.text).join('\n'));
  console.log('RISKS:', detail.narrative.risks.join(' | '));
}

main().catch((error) => {
  console.error('PROBE FAILED:', error);
  process.exit(1);
});
