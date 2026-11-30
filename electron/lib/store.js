'use strict';

const fs = require('fs');
const path = require('path');

class JsonStore {
  constructor(dir) {
    this.dir = dir;
    this.settingsFile = path.join(dir, 'settings.json');
    this.watchlistFile = path.join(dir, 'watchlist.json');
    this.cacheDir = path.join(dir, 'cache');
    fs.mkdirSync(this.cacheDir, { recursive: true });
  }

  readJson(file, fallback) {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return fallback;
    }
  }

  writeJson(file, value) {
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  getSettings() {
    const saved = this.readJson(this.settingsFile, {});
    return {
      riskProfile: 'balanced',
      autoRefresh: true,
      llm: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: '' },
      ...saved,
      llm: {
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        apiKey: '',
        ...(saved.llm || {})
      }
    };
  }

  saveSettings(patch) {
    const next = { ...this.getSettings(), ...patch };
    if (patch && patch.llm) next.llm = { ...this.getSettings().llm, ...patch.llm };
    this.writeJson(this.settingsFile, next);
    try { fs.chmodSync(this.settingsFile, 0o600); } catch {}
    return next;
  }

  getWatchlist() {
    const list = this.readJson(this.watchlistFile, []);
    return Array.isArray(list) ? list : [];
  }

  setWatchlist(codes) {
    const clean = [...new Set((codes || []).filter((c) => /^\d{6}$/.test(String(c))))];
    this.writeJson(this.watchlistFile, clean);
    return clean;
  }

  cachePath(name) {
    return path.join(this.cacheDir, name);
  }

  readCache(name, maxAgeMs) {
    const file = this.cachePath(name);
    try {
      const stat = fs.statSync(file);
      if (maxAgeMs && Date.now() - stat.mtimeMs > maxAgeMs) return null;
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return null;
    }
  }

  readStaleCache(name) {
    try {
      return JSON.parse(fs.readFileSync(this.cachePath(name), 'utf8'));
    } catch {
      return null;
    }
  }

  writeCache(name, value) {
    this.writeJson(this.cachePath(name), value);
  }
}

module.exports = { JsonStore };
