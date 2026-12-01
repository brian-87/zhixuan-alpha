'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('stockAPI', {
  bootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  overview: (options) => ipcRenderer.invoke('market:overview', options || {}),
  stocks: (options) => ipcRenderer.invoke('market:stocks', options || {}),
  detail: (code, force) => ipcRenderer.invoke('stock:detail', { code, force: Boolean(force) }),
  fetchStockNews: (code, name) => ipcRenderer.invoke('stock:fetch-news', { code, name }),
  search: (q, limit) => ipcRenderer.invoke('stock:search', { q, limit }),
  setWatchlist: (codes) => ipcRenderer.invoke('watchlist:set', codes),
  watchlistMeta: () => ipcRenderer.invoke('watchlist:meta'),
  createWatchGroup: (name) => ipcRenderer.invoke('watchlist:group-create', { name }),
  renameWatchGroup: (id, name) => ipcRenderer.invoke('watchlist:group-rename', { id, name }),
  deleteWatchGroup: (id) => ipcRenderer.invoke('watchlist:group-delete', { id }),
  setStockGroups: (code, groupIds) => ipcRenderer.invoke('watchlist:set-stock-groups', { code, groupIds }),
  saveStockNote: (payload) => ipcRenderer.invoke('watchlist:save-note', payload),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  testLlm: (payload) => ipcRenderer.invoke('settings:test-llm', payload),
  deepAnalysis: (code) => ipcRenderer.invoke('stock:deep', { code }),
  revealData: () => ipcRenderer.invoke('app:reveal-data'),
  historyStatus: () => ipcRenderer.invoke('history:status'),
  syncHistory: () => ipcRenderer.invoke('history:sync'),
  technical: () => ipcRenderer.invoke('strategy:technical'),
  technicalBacktest: (options) => ipcRenderer.invoke('strategy:technical-backtest', options || {}),
  ml: (options) => ipcRenderer.invoke('strategy:ml', options || {}),
  mlBacktest: (options) => ipcRenderer.invoke('strategy:ml-backtest', options || {}),
  nlp: () => ipcRenderer.invoke('strategy:nlp'),
  resonance: (options) => ipcRenderer.invoke('strategy:resonance', options || {}),
  tracker: (options) => ipcRenderer.invoke('strategy:tracker', options || {}),
  captureTracker: () => ipcRenderer.invoke('strategy:tracker-capture'),
  scanNlp: () => ipcRenderer.invoke('strategy:nlp-scan'),
  nlpLlm: () => ipcRenderer.invoke('strategy:nlp-llm'),
  onNlpProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('nlp:progress', listener);
    return () => ipcRenderer.removeListener('nlp:progress', listener);
  },
  onHistoryProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('history:progress', listener);
    return () => ipcRenderer.removeListener('history:progress', listener);
  },
  onScanProgress: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('scan:progress', listener);
    return () => ipcRenderer.removeListener('scan:progress', listener);
  },
  onFullscreenChange: (callback) => {
    const listener = (_event, isFull) => callback(Boolean(isFull));
    ipcRenderer.on('window:fullscreen', listener);
    return () => ipcRenderer.removeListener('window:fullscreen', listener);
  },
  onMenuCommand: (callback) => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('app:menu-command', listener);
    return () => ipcRenderer.removeListener('app:menu-command', listener);
  }
});
