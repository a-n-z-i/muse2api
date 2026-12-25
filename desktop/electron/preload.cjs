/* Minimal, allowlisted bridge exposed to the sandboxed renderer. */
const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => { try { callback(payload); } catch (_) {} };
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('museDesktop', {
  isElectron: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  isDemo: Boolean(process.env && process.env.MUSE_DESKTOP_DEMO === '1'),
  getInfo: () => ipcRenderer.invoke('app:info'),
  apiRequest: (path, options = {}) => ipcRenderer.invoke('api:request', {
    path,
    method: options.method || 'GET',
    body: options.body,
    timeoutMs: options.timeoutMs,
  }),
  streamApi: async (path, options = {}, onEvent) => {
    const streamId = 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
    const off = subscribe('api:stream:event', (ev) => {
      if (ev && ev.streamId === streamId && ev.type === 'chunk' && typeof ev.text === 'string') {
        try { if (typeof onEvent === 'function') onEvent({ type: 'chunk', text: ev.text }); } catch (_) {}
      }
    });
    try {
      return await ipcRenderer.invoke('api:stream', {
        streamId, path, method: options.method || 'POST', body: options.body, timeoutMs: options.timeoutMs,
      });
    } finally { off(); }
  },
  onBackendStatus: (cb) => subscribe('backend:status', cb),
  onNavigate: (cb) => subscribe('app:navigate', cb),
  onRefresh: (cb) => subscribe('app:refresh', cb),
  windowControls: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    close: () => ipcRenderer.invoke('window:close'),
    onMaximizedChange: (cb) => subscribe('window:maximized', cb),
  },
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  openLogs: () => ipcRenderer.invoke('app:openLogs'),
  saveMedia: (apiPath, filename) => ipcRenderer.invoke('media:save', { apiPath, filename }),
  // Canvas only: read a local generated image back as a data URL so it can feed a downstream node.
  readMediaDataUrl: (apiPath) => ipcRenderer.invoke('media:data-url', { apiPath }),
  // Canvas video-to-video only: same loopback-only read-back for a generated clip (video MIME, ≤40 MiB).
  readMediaVideoDataUrl: (apiPath) => ipcRenderer.invoke('media:video-data-url', { apiPath }),
  exportWorkflowFile: (payload = {}) => ipcRenderer.invoke('workflow:export', {
    suggestedName: typeof payload.suggestedName === 'string' ? payload.suggestedName : '',
    content: typeof payload.content === 'string' ? payload.content : '',
  }),
  startLoginImport: (options = {}) => ipcRenderer.invoke('login-import:start', {
    label: typeof options.label === 'string' ? options.label : '',
  }),
  retryLoginImport: () => ipcRenderer.invoke('login-import:retry'),
  cancelLoginImport: () => ipcRenderer.invoke('login-import:cancel'),
  getLoginSnapshot: () => ipcRenderer.invoke('login-import:snapshot'),
  setLoginLabel: (label) => ipcRenderer.send('login-import:set-label', typeof label === 'string' ? label : ''),
  setLoginBounds: (bounds) => ipcRenderer.send('login-import:set-bounds', bounds || {}),
  onLoginImportState: (cb) => subscribe('login-import:state', cb),
  restartBackend: () => ipcRenderer.invoke('backend:restart'),
  quitApp: () => ipcRenderer.invoke('app:quit'),
  notify: (payload) => ipcRenderer.invoke('app:notify', payload),
  updateTaskbar: (payload) => ipcRenderer.send('taskbar:update', payload),
});
