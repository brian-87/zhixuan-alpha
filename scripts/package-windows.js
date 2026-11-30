'use strict';

/**
 * Cross-platform builder for the Windows portable edition.
 *
 * It downloads the official Electron Windows runtime, assembles a portable
 * app folder (resources/app) and zips it. Running on Windows is supported;
 * running on macOS/Linux cross-builds the same folder.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const ROOT = path.resolve(__dirname, '..');
const pkg = require(path.join(ROOT, 'package.json'));
const VERSION = String((pkg.devDependencies && pkg.devDependencies.electron) || '33.4.11').replace(/^[^0-9]*/, '');
const ARCH = process.argv[2] === 'arm64' || process.env.ARCH === 'arm64' ? 'arm64' : 'x64';
const ZIP_NAME = 'electron-v' + VERSION + '-win32-' + ARCH + '.zip';
const CACHE_DIR = path.join(ROOT, '.build-cache');
const STAGE_DIR = path.join(ROOT, '.build-stage', 'win32-' + ARCH);
const OUT_DIR = path.join(ROOT, 'dist', 'ZhiXuanAlpha-win32-' + ARCH);
const OUT_ZIP = path.join(ROOT, 'dist', 'ZhiXuanAlpha-Windows-' + ARCH + '.zip');
const MIRRORS = [
  'https://npmmirror.com/mirrors/electron/' + VERSION + '/' + ZIP_NAME,
  'https://github.com/electron/electron/releases/download/v' + VERSION + '/' + ZIP_NAME
];

function log(message) { console.log('[win-build] ' + message); }
function fail(message) { console.error('[win-build] ERROR: ' + message); process.exit(1); }

async function download(url, destination) {
  log('downloading ' + url);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error('HTTP ' + response.status);
  const total = Number(response.headers.get('content-length')) || 0;
  await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(destination));
  if (total) log('downloaded ' + (total / 1024 / 1024).toFixed(1) + ' MB');
}

async function ensureElectronZip() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const target = path.join(CACHE_DIR, ZIP_NAME);
  if (fs.existsSync(target) && fs.statSync(target).size > 50 * 1024 * 1024) {
    log('using cached ' + target);
    return target;
  }
  let lastError;
  for (const url of MIRRORS) {
    try {
      if (fs.existsSync(target)) fs.rmSync(target);
      await download(url, target);
      return target;
    } catch (error) {
      lastError = error;
      log('mirror failed: ' + error.message);
      if (fs.existsSync(target)) fs.rmSync(target);
    }
  }
  throw lastError || new Error('download failed');
}

function extractZip(zipFile, destination) {
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  if (process.platform === 'win32') {
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      'Expand-Archive -LiteralPath "' + zipFile.replace(/"/g, '""') + '" -DestinationPath "' + destination.replace(/"/g, '""') + '" -Force'
    ], { stdio: 'inherit' });
  } else {
    execFileSync('unzip', ['-q', '-o', zipFile, '-d', destination], { stdio: 'inherit' });
  }
}

function copyDir(from, to) {
  fs.cpSync(from, to, { recursive: true });
}

function prepareOutput() {
  log('assembling ' + OUT_DIR);
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(OUT_DIR), { recursive: true });
  copyDir(STAGE_DIR, OUT_DIR);

  const resources = path.join(OUT_DIR, 'resources');
  fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });
  const appDir = path.join(resources, 'app');
  fs.rmSync(appDir, { recursive: true, force: true });
  fs.mkdirSync(appDir, { recursive: true });

  const appPackage = {
    name: pkg.name,
    productName: pkg.productName,
    version: pkg.version,
    description: pkg.description,
    main: pkg.main,
    private: true
  };
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(appPackage, null, 2), 'utf8');

  for (const name of ['electron', 'src']) {
    copyDir(path.join(ROOT, name), path.join(appDir, name));
  }
  fs.mkdirSync(path.join(appDir, 'assets'), { recursive: true });
  for (const icon of ['AppIcon.ico', 'AppIcon-256.png', 'AppIcon-1024.png']) {
    fs.copyFileSync(path.join(ROOT, 'assets', icon), path.join(appDir, 'assets', icon));
  }

  const exe = path.join(OUT_DIR, 'electron.exe');
  if (fs.existsSync(exe)) fs.renameSync(exe, path.join(OUT_DIR, 'ZhiXuanAlpha.exe'));
  else fail('electron.exe missing after extraction');

  fs.copyFileSync(path.join(ROOT, 'WINDOWS-README.txt'), path.join(OUT_DIR, 'README-Windows.txt'));

  const totalSize = fs.statSync(path.join(OUT_DIR, 'ZhiXuanAlpha.exe')).size;
  log('executable ready: ' + path.join(OUT_DIR, 'ZhiXuanAlpha.exe') + ' (' + (totalSize / 1024 / 1024).toFixed(1) + ' MB)');
}

function zipOutput() {
  fs.rmSync(OUT_ZIP, { force: true });
  log('zipping ' + path.basename(OUT_ZIP));
  if (process.platform === 'win32') {
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      'Compress-Archive -Path "' + OUT_DIR.replace(/"/g, '""') + '" -DestinationPath "' + OUT_ZIP.replace(/"/g, '""') + '" -Force'
    ], { stdio: 'inherit' });
  } else {
    execFileSync('zip', ['-r', '-q', '-X', OUT_ZIP, path.basename(OUT_DIR)], { cwd: path.dirname(OUT_DIR), stdio: 'inherit' });
  }
  const size = fs.statSync(OUT_ZIP).size;
  log('zip ready: ' + OUT_ZIP + ' (' + (size / 1024 / 1024).toFixed(1) + ' MB)');
}

async function main() {
  if (VERSION !== '33.4.11') log('electron version ' + VERSION);
  const zip = await ensureElectronZip();
  extractZip(zip, STAGE_DIR);
  prepareOutput();
  zipOutput();
  log('done. Portable folder: ' + OUT_DIR);
  log('On Windows: unzip the zip, then run ZhiXuanAlpha.exe.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
