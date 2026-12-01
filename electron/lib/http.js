'use strict';

const http = require('http');
const https = require('https');
const zlib = require('zlib');

const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Native Node http/https GET with Connection: close.
 * Eastmoney push2his.eastmoney.com frequently resets undici keep-alive sockets
 * (UND_ERR_SOCKET), while fresh non-pooled connections succeed reliably.
 */
function nativeGetText(urlStr, options = {}, redirectDepth = 0) {
  const { timeout = 15000, headers = {} } = options;
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch (err) {
      reject(err);
      return;
    }
    const client = parsed.protocol === 'http:' ? http : https;
    const req = client.get(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        agent: false,
        headers: {
          'User-Agent': DEFAULT_UA,
          Accept: 'application/json, text/plain, */*',
          'Accept-Encoding': 'gzip, deflate, br',
          Referer: 'https://quote.eastmoney.com/',
          Connection: 'close',
          ...headers
        }
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location && redirectDepth < 3) {
          res.resume();
          const nextUrl = new URL(res.headers.location, urlStr).toString();
          nativeGetText(nextUrl, options, redirectDepth + 1).then(resolve, reject);
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error('HTTP ' + status));
          return;
        }
        let stream = res;
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        if (enc === 'gzip') stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());

        const chunks = [];
        stream.on('data', (chunk) => chunks.push(chunk));
        stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        stream.on('error', reject);
      }
    );
    req.setTimeout(timeout, () => {
      req.destroy(new Error('Timeout after ' + timeout + 'ms'));
    });
    req.on('error', reject);
  });
}

async function fetchTextWithUndici(url, options = {}) {
  const { timeout = 15000, headers = {} } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://quote.eastmoney.com/',
        ...headers
      }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

let electronNet = null;
function getElectronNet() {
  if (electronNet !== null) return electronNet;
  if (process.versions && process.versions.electron) {
    try {
      const electron = require('electron');
      if (electron && electron.net && typeof electron.net.fetch === 'function') {
        electronNet = electron.net;
        return electronNet;
      }
    } catch {
      // ignore outside Electron main process
    }
  }
  electronNet = false;
  return false;
}

async function fetchTextWithElectronNet(url, options = {}) {
  const net = getElectronNet();
  if (!net) throw new Error('Electron net unavailable');
  const { timeout = 15000, headers = {} } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await net.fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://quote.eastmoney.com/',
        ...headers
      }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch JSON with retries, timeout, browser-like headers, and multi-transport fallback:
 * 1) Electron Chromium net.fetch (native Chrome TLS/HTTP2 + macOS/Windows proxy) when in Electron
 * 2) Node native https.get (Connection: close) & undici fetch fallback
 */
async function fetchJson(url, options = {}) {
  const { timeout = 15000, retries = 2, headers = {} } = options;
  const inElectron = Boolean(getElectronNet());
  const preferNative = /push2his\.eastmoney\.com/i.test(url);
  let lastError;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      let text;
      if (inElectron) {
        try {
          text = await fetchTextWithElectronNet(url, { timeout, headers });
        } catch {
          text = await nativeGetText(url, { timeout, headers });
        }
      } else if (preferNative || attempt > 0) {
        text = await nativeGetText(url, { timeout, headers });
      } else {
        try {
          text = await fetchTextWithUndici(url, { timeout, headers });
        } catch {
          text = await nativeGetText(url, { timeout, headers });
        }
      }
      if (!text || text.trim() === '') throw new Error('Empty response');
      return JSON.parse(text);
    } catch (error) {
      lastError = error;
      if (attempt < retries) await sleep(350 * (attempt + 1));
    }
  }
  throw new Error('Request failed: ' + url.slice(0, 120) + ' (' + (lastError && lastError.message) + ')');
}

/** Run async tasks with bounded concurrency while preserving result order. */
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

module.exports = { fetchJson, nativeGetText, mapLimit, sleep };
