import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '..');
const VENDOR_DIR = path.join(ROOT, 'src', 'vendor');
const NM = path.join(ROOT, 'node_modules');

fs.mkdirSync(VENDOR_DIR, { recursive: true });

const COMMON_ESBUILD = {
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome128'],
  minify: true,
  legalComments: 'none',
  logLevel: 'silent'
};

async function buildBundle(label, entryContent, outFile, extra = {}) {
  const result = await esbuild.build({
    ...COMMON_ESBUILD,
    stdin: {
      contents: entryContent,
      resolveDir: ROOT,
      loader: 'js'
    },
    outfile: path.join(VENDOR_DIR, outFile),
    ...extra
  });
  const bytes = fs.statSync(path.join(VENDOR_DIR, outFile)).size;
  console.log(`[vendor] ${label} -> src/vendor/${outFile} (${(bytes / 1024).toFixed(1)} KB)`);
  return result;
}

function extractDockviewCss() {
  const bundlePath = path.join(NM, 'dockview-core', 'dist', 'dockview-core.js');
  const code = fs.readFileSync(bundlePath, 'utf8');
  const marker = 's.textContent = ';
  const idx = code.indexOf(marker);
  if (idx < 0) {
    throw new Error('Could not locate embedded CSS literal in dockview-core.js');
  }
  const strStart = idx + marker.length;
  const quote = code[strStart];
  if (quote !== '"' && quote !== "'") {
    throw new Error(`Unexpected string delimiter in dockview-core.js: ${quote}`);
  }
  let i = strStart + 1;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) break;
    i += 1;
  }
  const rawLiteral = code.slice(strStart, i + 1);
  const cssText = vm.runInNewContext(rawLiteral);
  const outPath = path.join(VENDOR_DIR, 'dockview.css');
  fs.writeFileSync(outPath, cssText, 'utf8');
  console.log(`[vendor] dockview css -> src/vendor/dockview.css (${(Buffer.byteLength(cssText) / 1024).toFixed(1)} KB)`);
}

function copyTabulatorCss() {
  const srcCss = path.join(NM, 'tabulator-tables', 'dist', 'css', 'tabulator_midnight.min.css');
  const outCss = path.join(VENDOR_DIR, 'tabulator.css');
  const content = fs.readFileSync(srcCss, 'utf8');
  fs.writeFileSync(outCss, content, 'utf8');
  console.log(`[vendor] tabulator css -> src/vendor/tabulator.css (${(Buffer.byteLength(content) / 1024).toFixed(1)} KB)`);
}

const LUCIDE_ICON_MAP = {
  'i-grid': 'layout-grid',
  'i-sliders': 'sliders-horizontal',
  'i-star': 'star',
  'i-refresh': 'refresh-cw',
  'i-search': 'search',
  'i-arrow-left': 'arrow-left',
  'i-arrow-up-right': 'arrow-up-right',
  'i-x': 'x',
  'i-sparkles': 'sparkles',
  'i-alert': 'triangle-exclamation-point',
  'i-plus': 'plus',
  'i-chevron-right': 'chevron-right',
  'i-chevron-down': 'chevron-down',
  'i-trash': 'trash',
  'i-cpu': 'cpu',
  'i-zap': 'zap',
  'i-shield': 'shield',
  'i-activity': 'activity',
  'i-info': 'info',
  'i-check': 'check',
  'i-external': 'external-link',
  'i-wallet': 'wallet',
  'i-columns': 'columns-3',
  'i-command': 'command',
  'i-download': 'download',
  'i-rotate': 'rotate-ccw'
};

function attrsToString(attrs) {
  return Object.entries(attrs)
    .filter(([k]) => k !== 'key')
    .map(([k, v]) => `${k}="${String(v).replace(/"/g, '&quot;')}"`)
    .join(' ');
}

function nodesToInnerSvg(iconNodes) {
  return iconNodes
    .map(([tag, attrs]) => `<${tag} ${attrsToString(attrs)}></${tag}>`)
    .join('');
}

async function buildLucideSprite() {
  const symbols = {};
  for (const [symbolId, iconName] of Object.entries(LUCIDE_ICON_MAP)) {
    const iconFile = path.join(NM, 'lucide', 'dist', 'esm', 'icons', `${iconName}.mjs`);
    const mod = await import(pathToFileURL(iconFile).href);
    const nodes = mod.default;
    if (!Array.isArray(nodes)) {
      throw new Error(`Invalid Lucide icon definition for ${iconName}`);
    }
    symbols[symbolId] = nodesToInnerSvg(nodes);
  }

  const outJs = `// Auto-generated from lucide v1.84.0 by scripts/build-vendor.mjs
export const LUCIDE_SYMBOLS = ${JSON.stringify(symbols, null, 2)};

export function installLucideSprite() {
  let sprite = document.querySelector('svg.sprite');
  if (!sprite) {
    sprite = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    sprite.setAttribute('class', 'sprite');
    sprite.setAttribute('aria-hidden', 'true');
    sprite.style.display = 'none';
    document.body.prepend(sprite);
  }
  const defsHtml = Object.entries(LUCIDE_SYMBOLS)
    .map(([id, body]) => \`<symbol id="\${id}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">\${body}</symbol>\`)
    .join('');
  sprite.innerHTML = \`<defs>\${defsHtml}</defs>\`;
}
`;
  const outPath = path.join(VENDOR_DIR, 'lucide-sprite.js');
  fs.writeFileSync(outPath, outJs, 'utf8');
  console.log(`[vendor] lucide sprite -> src/vendor/lucide-sprite.js (${Object.keys(symbols).length} icons, ${(Buffer.byteLength(outJs) / 1024).toFixed(1)} KB)`);
}

async function main() {
  await buildBundle(
    'klinecharts',
    `export * from 'klinecharts';`,
    'klinecharts.esm.js'
  );

  await buildBundle(
    'lightweight-charts',
    `export { createChart, AreaSeries, LineSeries, ColorType, LineStyle } from 'lightweight-charts';`,
    'lightweight-charts.esm.js'
  );

  await buildBundle(
    'tabulator-tables',
    `export { TabulatorFull as Tabulator } from 'tabulator-tables';`,
    'tabulator.esm.js'
  );
  copyTabulatorCss();

  await buildBundle(
    'echarts',
    `import * as echarts from 'echarts/core';
import { TreemapChart, RadarChart } from 'echarts/charts';
import { TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
echarts.use([TreemapChart, RadarChart, TooltipComponent, CanvasRenderer]);
export default echarts;
export { echarts };`,
    'echarts.esm.js'
  );

  await buildBundle(
    'ninja-keys',
    `import 'ninja-keys';`,
    'ninja-keys.esm.js'
  );

  await buildBundle(
    'dockview-core',
    `export * from 'dockview-core';`,
    'dockview.esm.js'
  );
  extractDockviewCss();

  await buildLucideSprite();
  console.log('[vendor] all bundles ready.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
