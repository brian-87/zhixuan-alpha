'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_WATCH_GROUPS = [
  { id: 'default', name: '默认自选池' },
  { id: 'observe', name: '观察池' },
  { id: 'swing', name: '中线跟踪' },
  { id: 'earnings', name: '财报季' }
];

function cleanCodes(codes) {
  return [...new Set((codes || []).map((c) => String(c || '').trim()).filter((c) => /^\d{6}$/.test(c)))];
}

function parseAlertNum(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : null;
}

class JsonStore {
  constructor(dir) {
    this.dir = dir;
    this.settingsFile = path.join(dir, 'settings.json');
    this.watchlistFile = path.join(dir, 'watchlist.json');
    this.watchlistMetaFile = path.join(dir, 'watchlist-meta.json');
    // 使用独立目录 market-cache，避免在 macOS/Windows 不区分大小写文件系统上与 Chromium 的 Cache/ 冲突。
    this.cacheDir = path.join(dir, 'market-cache');
    this.legacyCacheDir = path.join(dir, 'cache');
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
    return Array.isArray(list) ? cleanCodes(list) : [];
  }

  getWatchlistMeta() {
    const legacy = this.getWatchlist();
    const raw = this.readJson(this.watchlistMetaFile, null);
    let groups;
    if (raw && Array.isArray(raw.groups) && raw.groups.length) {
      groups = raw.groups
        .filter((g) => g && typeof g.id === 'string' && g.id.trim())
        .map((g) => ({
          id: String(g.id).trim(),
          name: String(g.name || g.id).trim().slice(0, 24) || '未命名分组',
          codes: cleanCodes(g.codes)
        }));
    } else {
      groups = DEFAULT_WATCH_GROUPS.map((g) => ({ ...g, codes: g.id === 'default' ? [...legacy] : [] }));
    }

    if (!groups.some((g) => g.id === 'default')) {
      groups.unshift({ id: 'default', name: '默认自选池', codes: [] });
    }
    const defaultGroup = groups.find((g) => g.id === 'default');
    const groupedSet = new Set(groups.flatMap((g) => g.codes));
    for (const code of legacy) {
      if (!groupedSet.has(code)) {
        defaultGroup.codes.push(code);
        groupedSet.add(code);
      }
    }

    const notes = {};
    if (raw && raw.notes && typeof raw.notes === 'object') {
      for (const [code, item] of Object.entries(raw.notes)) {
        if (!/^\d{6}$/.test(code) || !item || typeof item !== 'object') continue;
        const text = String(item.text || '').trim().slice(0, 500);
        const alertHigh = parseAlertNum(item.alertHigh);
        const alertLow = parseAlertNum(item.alertLow);
        if (text || alertHigh != null || alertLow != null) {
          notes[code] = { text, alertHigh, alertLow, updatedAt: Number(item.updatedAt) || Date.now() };
        }
      }
    }

    return { groups, notes };
  }

  _persistWatchlistMeta(meta) {
    const flat = cleanCodes(meta.groups.flatMap((g) => g.codes));
    this.writeJson(this.watchlistMetaFile, { version: 1, groups: meta.groups, notes: meta.notes });
    this.writeJson(this.watchlistFile, flat);
    return { ...meta, flat };
  }

  setWatchlist(codes) {
    const clean = cleanCodes(codes);
    const keep = new Set(clean);
    const meta = this.getWatchlistMeta();
    for (const group of meta.groups) {
      group.codes = group.codes.filter((c) => keep.has(c));
    }
    const existing = new Set(meta.groups.flatMap((g) => g.codes));
    const defaultGroup = meta.groups.find((g) => g.id === 'default');
    for (const code of clean) {
      if (!existing.has(code)) defaultGroup.codes.push(code);
    }
    this._persistWatchlistMeta(meta);
    return clean;
  }

  createWatchGroup(name) {
    const cleanName = String(name || '').trim().slice(0, 24);
    if (!cleanName) throw new Error('请输入分组名称');
    const meta = this.getWatchlistMeta();
    if (meta.groups.length >= 12) throw new Error('最多创建 12 个自选分组');
    if (meta.groups.some((g) => g.name === cleanName)) throw new Error('已存在同名分组');
    const id = 'g_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    meta.groups.push({ id, name: cleanName, codes: [] });
    return { groupId: id, ...this._persistWatchlistMeta(meta) };
  }

  renameWatchGroup(id, name) {
    const cleanName = String(name || '').trim().slice(0, 24);
    if (!cleanName) throw new Error('分组名称不能为空');
    const meta = this.getWatchlistMeta();
    const target = meta.groups.find((g) => g.id === id);
    if (!target) throw new Error('未找到分组');
    target.name = cleanName;
    return this._persistWatchlistMeta(meta);
  }

  deleteWatchGroup(id) {
    if (id === 'default') throw new Error('默认自选池不可删除');
    const meta = this.getWatchlistMeta();
    meta.groups = meta.groups.filter((g) => g.id !== id);
    return this._persistWatchlistMeta(meta);
  }

  setStockGroups(code, groupIds = []) {
    const cleanCode = String(code || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) throw new Error('股票代码无效');
    const want = new Set((groupIds || []).map((id) => String(id)));
    const meta = this.getWatchlistMeta();
    for (const group of meta.groups) {
      const has = group.codes.includes(cleanCode);
      if (want.has(group.id) && !has) group.codes.push(cleanCode);
      else if (!want.has(group.id) && has) group.codes = group.codes.filter((c) => c !== cleanCode);
    }
    return this._persistWatchlistMeta(meta);
  }

  saveStockNote(code, payload = {}) {
    const cleanCode = String(code || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) throw new Error('股票代码无效');
    const meta = this.getWatchlistMeta();
    const text = String(payload.text || '').trim().slice(0, 500);
    const alertHigh = parseAlertNum(payload.alertHigh);
    const alertLow = parseAlertNum(payload.alertLow);
    if (alertHigh != null && alertLow != null && alertHigh <= alertLow) {
      throw new Error('上限提醒价必须高于下限提醒价');
    }
    if (!text && alertHigh == null && alertLow == null) {
      delete meta.notes[cleanCode];
    } else {
      meta.notes[cleanCode] = { text, alertHigh, alertLow, updatedAt: Date.now() };
    }
    return this._persistWatchlistMeta(meta);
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
      try {
        return JSON.parse(fs.readFileSync(path.join(this.legacyCacheDir, name), 'utf8'));
      } catch {
        return null;
      }
    }
  }

  writeCache(name, value) {
    this.writeJson(this.cachePath(name), value);
  }
}

module.exports = { JsonStore };
