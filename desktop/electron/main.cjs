/* Muse2API Studio — Electron main process
 * Local-first desktop shell around the project's Python backend.
 * Security posture: no nodeIntegration, contextIsolation + sandbox, strict IPC allowlist,
 * CSP in renderer, external links via shell.openExternal only, no telemetry / auto-updater.
 */
const {
  app, BrowserWindow, WebContentsView, Tray, Menu, ipcMain, nativeImage, shell, dialog, Notification, nativeTheme,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const APP_NAME = 'Muse2API Studio';
const APP_ID = 'com.plfeng.muse2api.studio';
const FORK = { slug: 'PLFENG/muse2api', url: 'https://github.com/PLFENG/muse2api', branch: 'main' };
const IS_DEMO = process.env.MUSE_DESKTOP_DEMO === '1';
const CLOSE_TO_TRAY = process.env.MUSE_DESKTOP_CLOSE_TO_TRAY !== '0';
// Embedded incognito login-import defaults. The *_URL overrides are for local automated tests only.
const LOGIN_URL = process.env.MUSE_DESKTOP_LOGIN_URL || 'https://muse.ai/';
const LOGIN_PROBE_URL = process.env.MUSE_DESKTOP_LOGIN_PROBE_URL || 'https://muse.ai/api/session';
const LOGIN_POLL_MS = Math.max(120, Number(process.env.MUSE_DESKTOP_LOGIN_POLL_MS) || 1000);
const LOGIN_TIMEOUT_MS = Math.max(2000, Number(process.env.MUSE_DESKTOP_LOGIN_TIMEOUT_MS) || 10 * 60 * 1000);
const LOGIN_ESSENTIAL_COOKIE = 'hatch_sess';
const LOGIN_USER_AGENT = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;

app.setName(APP_NAME);
app.setAppUserModelId(APP_ID);
// Automated tests can point Electron at a throw-away profile so they never touch the
// real user's canvas autosave, login session or account data. Never set in normal use.
if (process.env.MUSE_DESKTOP_USER_DATA) app.setPath('userData', path.resolve(process.env.MUSE_DESKTOP_USER_DATA));

const ASSETS = path.join(__dirname, 'assets');
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow = null;
let tray = null;
let trayHintShown = false;
let quitting = false;
let backendProc = null;
let backendOwned = false;
let backendState = IS_DEMO ? 'demo' : 'starting';
let backendError = '';
let backendRestartTimer = null;
let backendFailures = 0;
let projectRoot = '';
let backendPort = 18610;
let backendBase = 'http://127.0.0.1:18610';
let apiKey = '';
let backendLogPath = '';
let trayImages = {};
let userProxy = null;
let loginView = null;
let loginSession = null;
let loginSessionPartition = '';
let loginPollTimer = null;
let loginTimeoutTimer = null;
let loginCaptureBusy = false;
let loginGeneration = 0;
let loginLabel = '';
let loginDefaultLabel = '';
const loginExtraWindows = new Set();
let loginState = {
  status: 'idle', message: '', urlHost: '', cookieNames: [], cookieCount: 0,
  error: '', account: null, updatedAt: 0,
};

function resolveProjectRoot() {
  const candidates = [];
  if (process.env.MUSE2API_ROOT) candidates.push(path.resolve(process.env.MUSE2API_ROOT));
  if (app.isPackaged) candidates.push(path.join(process.resourcesPath, 'backend'));
  candidates.push(path.resolve(__dirname, '..', '..'));
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'app.py')) && fs.existsSync(path.join(dir, 'config.py'))) return dir;
  }
  return candidates[0];
}

// Code lives in resources/backend (replaced on every rebuild); user data must not.
// Dev runs keep using <repo>/, packaged builds keep .env + data under Electron userData.
function resolveConfigHome() {
  const override = String(process.env.MUSE2API_HOME || '').trim();
  if (override) return path.resolve(override);
  return app.isPackaged ? app.getPath('userData') : projectRoot;
}

function copyMissingFiles(src, dst) {
  if (!fs.existsSync(src)) return 0;
  if (fs.statSync(src).isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    let copied = 0;
    for (const name of fs.readdirSync(src)) {
      copied += copyMissingFiles(path.join(src, name), path.join(dst, name));
    }
    return copied;
  }
  if (fs.existsSync(dst)) return 0;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  try {
    fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
    return 1;
  } catch (err) {
    if (err && err.code === 'EEXIST') return 0;
    throw err;
  }
}

// One-time, non-destructive migration for installed builds.
// 1) Old portable builds stored data inside resources/backend/data; repacking wiped it.
// 2) Users who previously ran the repo dev shell have their accounts in <repo>/data.
function migrateLegacyPackagedHome() {
  if (!app.isPackaged || String(process.env.MUSE2API_HOME || '').trim()) return;
  const home = app.getPath('userData');
  fs.mkdirSync(home, { recursive: true });
  const envSrc = path.join(projectRoot, '.env');
  const envDst = path.join(home, '.env');
  if (fs.existsSync(envSrc) && !fs.existsSync(envDst)) fs.copyFileSync(envSrc, envDst);
  const dataDst = path.join(home, 'data');
  copyMissingFiles(path.join(projectRoot, 'data'), dataDst);
  if (!fs.existsSync(path.join(dataDst, 'accounts.json'))) {
    const devAccounts = path.resolve(projectRoot, '..', '..', '..', '..', '..', 'data', 'accounts.json');
    if (fs.existsSync(devAccounts)) copyMissingFiles(devAccounts, path.join(dataDst, 'accounts.json'));
  }
}

function readDotEnv(root) {
  const map = {};
  const file = path.join(root, '.env');
  try {
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith('#') || !s.includes('=')) continue;
      const i = s.indexOf('=');
      map[s.slice(0, i).trim()] = s.slice(i + 1).trim().replace(/^['"]|['"]$/g, '');
    }
  } catch (_) { /* first run: backend will create .env */ }
  return map;
}

function parseProxySetting(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  if (/[\s\x00-\x1f]/.test(s)) return null;
  if (!s.includes('://')) s = 'http://' + s;
  let u;
  try { u = new URL(s); } catch (_) { return null; }
  if (!['http:', 'socks5:', 'socks5h:'].includes(u.protocol)) return null;
  if (!u.hostname || u.pathname && u.pathname !== '/' || u.search || u.hash) return null;
  const port = Number(u.port || (u.protocol === 'http:' ? 80 : 1080));
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  let username = '', password = '';
  try {
    username = decodeURIComponent(u.username || '');
    password = decodeURIComponent(u.password || '');
  } catch (_) { return null; }
  if (/[\x00-\x1f]/.test(username + password)) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const hostUrl = host.includes(':') ? `[${host}]` : host;
  const scheme = u.protocol.slice(0, -1);
  const rulesScheme = scheme === 'socks5h' ? 'socks5' : scheme;
  return {
    server: `${u.protocol}//${hostUrl}:${port}`, scheme, host, port, username, password,
    proxyRules: `${rulesScheme}://${hostUrl}:${port}`,
  };
}

function refreshSettings() {
  const env = readDotEnv(resolveConfigHome());
  backendPort = Number(env.MUSE2API_PORT || process.env.MUSE2API_PORT || 18610) || 18610;
  backendBase = `http://127.0.0.1:${backendPort}`;
  apiKey = (env.MUSE2API_KEY || '').trim();
  const rawProxy = (Object.prototype.hasOwnProperty.call(env, 'MUSE2API_USER_PROXY')
    ? env.MUSE2API_USER_PROXY
    : env.MUSE2API_GLOBAL_PROXY || process.env.MUSE2API_USER_PROXY || process.env.MUSE2API_GLOBAL_PROXY || '').trim();
  userProxy = parseProxySetting(rawProxy);
}

async function applyProxyToSession(ses) {
  if (!ses) return;
  if (userProxy) {
    await ses.setProxy({ proxyRules: userProxy.proxyRules, proxyBypassRules: '<-loopback>' });
  } else {
    await ses.setProxy({ mode: 'direct' });
  }
  try { if (typeof ses.forceReloadProxyConfig === 'function') await ses.forceReloadProxyConfig(); } catch (_) {}
  try { if (typeof ses.closeAllConnections === 'function') ses.closeAllConnections(); } catch (_) {}
}

function broadcast(channel, payload) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
  } catch (_) { /* window is closing */ }
}

function backendSnapshot() {
  return {
    state: backendState,
    base: backendBase,
    owned: backendOwned,
    error: backendError,
    port: backendPort,
    isDemo: IS_DEMO,
  };
}

function setBackendState(state, error = '') {
  backendState = state;
  backendError = error || '';
  broadcast('backend:status', backendSnapshot());
  refreshTrayMenu();
  updateTaskbarButtons();
}

async function checkHealth(timeoutMs = 1200) {
  try {
    const res = await fetch(`${backendBase}/healthz`, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
    if (!res.ok) return false;
    const data = await res.json();
    return data && data.status === 'ok';
  } catch (_) {
    return false;
  }
}

function resolvePython() {
  const envPy = process.env.MUSE2API_PYTHON;
  if (envPy && fs.existsSync(envPy)) return envPy;
  const venv = path.join(projectRoot, 'venv', 'Scripts');
  for (const name of ['pythonw.exe', 'python.exe']) {
    const p = path.join(venv, name);
    if (fs.existsSync(p)) return p;
  }
  return '';
}

function startBackendProcess() {
  refreshSettings();
  const configHome = resolveConfigHome();
  const python = resolvePython();
  if (!python) throw new Error(`未找到便携 Python 环境（${path.join(projectRoot, 'venv', 'Scripts')}）`);
  const logDir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  backendLogPath = path.join(logDir, 'backend.log');
  const outFd = fs.openSync(backendLogPath, 'a');
  const env = {
    ...process.env,
    MUSE2API_HOME: configHome,
    MUSE2API_PORT: String(backendPort),
    PYTHONUTF8: '1',
    PYTHONUNBUFFERED: '1',
  };
  // Packaged/portable build: user .env lives in userData; use bundled Chromium/FFmpeg/profile unless overridden.
  const dotEnv = readDotEnv(configHome);
  if (!dotEnv.MUSE2API_CHROMIUM) {
    const bundledChrome = path.join(projectRoot, 'runtime', 'chrome-win64', 'chrome.exe');
    if (fs.existsSync(bundledChrome)) env.MUSE2API_CHROMIUM = bundledChrome;
  }
  if (!dotEnv.MUSE2API_PROFILE_ROOT) {
    const profiles = path.join(app.getPath('userData'), 'profiles');
    fs.mkdirSync(profiles, { recursive: true });
    env.MUSE2API_PROFILE_ROOT = profiles;
  }
  if (!dotEnv.MUSE2API_EXTRA_PATH) {
    const bundledFfmpeg = path.join(projectRoot, 'runtime', 'ffmpeg', 'bin');
    if (fs.existsSync(bundledFfmpeg)) env.MUSE2API_EXTRA_PATH = bundledFfmpeg;
  }
  const child = spawn(python, ['-m', 'uvicorn', 'app:app', '--host', '127.0.0.1', '--port', String(backendPort)], {
    cwd: projectRoot,
    env,
    windowsHide: true,
    stdio: ['ignore', outFd, outFd],
  });
  backendProc = child;
  backendOwned = true;
  setBackendState('starting');
  child.on('exit', (code) => {
    try { fs.closeSync(outFd); } catch (_) {}
    if (backendProc === child) { backendProc = null; backendOwned = false; }
    if (quitting) return;
    if (backendState === 'restarting') return;
    setBackendState('stopped', `本地后端已退出（代码 ${code ?? '?'}）`);
    scheduleBackendRestart();
  });
  child.on('error', (err) => {
    setBackendState('error', `本地后端进程启动失败：${err.message}`);
  });
  return child;
}

function scheduleBackendRestart() {
  if (quitting || IS_DEMO || backendRestartTimer) return;
  backendFailures += 1;
  const delay = Math.min(15000, 1200 * backendFailures);
  backendRestartTimer = setTimeout(async () => {
    backendRestartTimer = null;
    if (quitting) return;
    if (await checkHealth()) {
      refreshSettings();
      backendFailures = 0;
      setBackendState('running');
      return;
    }
    restartBackend().catch(() => scheduleBackendRestart());
  }, delay);
}

async function restartBackend() {
  if (IS_DEMO) return;
  if (backendRestartTimer) { clearTimeout(backendRestartTimer); backendRestartTimer = null; }
  if (await checkHealth()) { refreshSettings(); setBackendState('running'); return; }
  setBackendState('restarting');
  try {
    startBackendProcess();
  } catch (err) {
    setBackendState('error', err.message || String(err));
    scheduleBackendRestart();
    return;
  }
  const startedAt = Date.now();
  while (Date.now() - startedAt < 45000) {
    if (quitting) return;
    if (await checkHealth(900)) {
      refreshSettings();
      backendFailures = 0;
      setBackendState('running');
      return;
    }
    if (!backendProc) break;
    await new Promise((r) => setTimeout(r, 450));
  }
  if (!quitting && backendState !== 'running') {
    setBackendState('error', `本地后端未在 45 秒内就绪，请查看日志：${backendLogPath}`);
    scheduleBackendRestart();
  }
}

async function ensureBackend() {
  projectRoot = resolveProjectRoot();
  refreshSettings();
  if (IS_DEMO) { setBackendState('demo'); return; }
  if (await checkHealth()) {
    refreshSettings();
    backendOwned = false;
    setBackendState('running');
    return;
  }
  await restartBackend();
}

async function forceRestartBackend() {
  if (IS_DEMO) return;
  if (backendRestartTimer) { clearTimeout(backendRestartTimer); backendRestartTimer = null; }
  if (!backendOwned || !backendProc) {
    // External instance: never kill a process this desktop did not start.
    if (await checkHealth()) { refreshSettings(); setBackendState('running'); return; }
    await restartBackend();
    return;
  }
  const child = backendProc;
  backendProc = null;
  backendOwned = false;
  setBackendState('restarting');
  try {
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 8000 });
    else child.kill('SIGTERM');
  } catch (_) {}
  const waitStart = Date.now();
  while (Date.now() - waitStart < 8000) {
    if (!(await checkHealth(500))) break;
    await new Promise((r) => setTimeout(r, 250));
  }
  await restartBackend();
}

function stopBackend() {
  if (backendRestartTimer) { clearTimeout(backendRestartTimer); backendRestartTimer = null; }
  const child = backendProc;
  if (!child || !backendOwned) return;
  backendProc = null;
  backendOwned = false;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 8000 });
    } else {
      child.kill('SIGTERM');
    }
  } catch (_) { /* process may already be gone */ }
}

/* ----------------------------- safe renderer bridge ----------------------------- */

const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
function validateApiPath(apiPath) {
  if (typeof apiPath !== 'string' || apiPath.length > 4096) return false;
  if (!apiPath.startsWith('/') || apiPath.startsWith('//')) return false;
  if (apiPath.includes('..') || /[\r\n]/.test(apiPath)) return false;
  return /^\/(admin|v1|healthz|readyz)(\/|\?|$)/.test(apiPath);
}

ipcMain.handle('api:request', async (_event, payload = {}) => {
  refreshSettings();
  const apiPath = payload.path;
  const method = String(payload.method || 'GET').toUpperCase();
  if (!validateApiPath(apiPath)) return { ok: false, status: 0, error: '已拦截：只允许访问本地 muse2api 的 /admin 与 /v1 路径' };
  if (!METHODS.has(method)) return { ok: false, status: 0, error: `不支持的方法 ${method}` };
  let url;
  try { url = new URL(apiPath, backendBase); } catch (_) { return { ok: false, status: 0, error: '无效的 API 路径' }; }
  if (url.origin !== new URL(backendBase).origin) return { ok: false, status: 0, error: '已拦截：禁止跨源请求' };
  const headers = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  let body;
  if (payload.body !== undefined && payload.body !== null && method !== 'GET') {
    if (typeof payload.body === 'string') body = payload.body;
    else body = JSON.stringify(payload.body);
    headers['Content-Type'] = 'application/json';
  }
  const timeoutMs = Math.max(1500, Math.min(Number(payload.timeoutMs) || 30000, 15 * 60 * 1000));
  try {
    let res = await fetch(url, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 401) {
      // Key may have been rotated from the UI (or externally in .env): re-read once and retry.
      refreshSettings();
      headers.Authorization = apiKey ? `Bearer ${apiKey}` : '';
      if (!headers.Authorization) delete headers.Authorization;
      res = await fetch(url, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    }
    const text = await res.text();
    const ct = res.headers.get('content-type') || '';
    let data = null;
    if (ct.includes('json') && text) {
      try { data = JSON.parse(text); } catch (_) { data = null; }
    }
    if (res.ok && method === 'PUT' && /^\/admin\/proxy(\?|$)/.test(apiPath)) {
      refreshSettings();
      if (loginSession) {
        try { await applyProxyToSession(loginSession); } catch (_) {}
      }
    }
    return {
      ok: res.ok, status: res.status, statusText: res.statusText,
      contentType: ct, data, text: res.ok ? '' : text.slice(0, 2000),
    };
  } catch (err) {
    const isTimeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      ok: false, status: 0, statusText: isTimeout ? 'TIMEOUT' : 'NETWORK',
      error: isTimeout ? '请求超时，请检查本地后端状态或稍后重试' : '无法连接本地 muse2api 后端',
    };
  }
});

/* Local streaming bridge for Playground chat: only POST /v1/chat/completions|responses|messages.
 * Raw decoded text chunks are pushed to the requesting renderer; no API key or upstream URL is exposed. */
ipcMain.handle('api:stream', async (event, payload = {}) => {
  refreshSettings();
  const streamId = String(payload.streamId || '').slice(0, 120);
  const apiPath = payload.path;
  const method = String(payload.method || 'POST').toUpperCase();
  if (!streamId) return { ok: false, status: 0, error: '缺少流式请求标识' };
  if (method !== 'POST' || !validateApiPath(apiPath) || !/^\/v1\/(chat\/completions|responses|messages)(\?|$)/.test(String(apiPath || ''))) {
    return { ok: false, status: 0, error: '已拦截：流式通道只允许调用本地对话端点' };
  }
  let url;
  try { url = new URL(apiPath, backendBase); } catch (_) { return { ok: false, status: 0, error: '无效的 API 路径' }; }
  if (url.origin !== new URL(backendBase).origin) return { ok: false, status: 0, error: '已拦截：禁止跨源流式请求' };
  const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const body = typeof payload.body === 'string' ? payload.body : JSON.stringify(payload.body ?? {});
  const timeoutMs = Math.max(5000, Math.min(Number(payload.timeoutMs) || 310000, 15 * 60 * 1000));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const doFetch = () => fetch(url, { method: 'POST', headers, body, redirect: 'error', signal: controller.signal });
    let res = await doFetch();
    if (res.status === 401) {
      try { await res.arrayBuffer(); } catch (_) {}
      refreshSettings();
      headers.Authorization = apiKey ? `Bearer ${apiKey}` : '';
      if (!headers.Authorization) delete headers.Authorization;
      res = await doFetch();
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let msg = `流式请求失败（HTTP ${res.status}）`;
      try {
        const parsed = text ? JSON.parse(text) : null;
        if (parsed && typeof parsed.detail === 'string') msg = parsed.detail;
      } catch (_) {}
      return { ok: false, status: res.status, error: msg };
    }
    if (!res.body) return { ok: false, status: res.status, error: '本地后端没有返回可读的流式响应体' };
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      if (text && !event.sender.isDestroyed()) event.sender.send('api:stream:event', { streamId, type: 'chunk', text });
    }
    const tail = decoder.decode();
    if (tail && !event.sender.isDestroyed()) event.sender.send('api:stream:event', { streamId, type: 'chunk', text: tail });
    return { ok: true, status: res.status };
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) return { ok: false, status: 0, error: '流式请求超时或已中断' };
    return { ok: false, status: 0, error: '流式连接中断，无法读取本地后端响应' };
  } finally { clearTimeout(timeout); }
});

ipcMain.handle('media:save', async (_event, payload = {}) => {
  const apiPath = String(payload.apiPath || '');
  const name = path.basename(String(payload.filename || 'media.bin')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'media.bin';
  if (!apiPath.startsWith('/v1/media/') || apiPath.includes('..') || /[\r\n]/.test(apiPath)) {
    return { ok: false, error: '已拦截：只允许保存本机媒体文件' };
  }
  try {
    const res = await fetch(`${backendBase}${apiPath}`, { signal: AbortSignal.timeout(120000), redirect: 'error' });
    if (!res.ok) return { ok: false, error: `读取媒体失败（HTTP ${res.status}）` };
    const result = await dialog.showSaveDialog(mainWindow, { defaultPath: name, title: '保存媒体文件' });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(result.filePath, Buffer.from(await res.arrayBuffer()));
    return { ok: true, path: result.filePath };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

/* Canvas workflow export: renderer supplies already-serialised workflow JSON; the main process owns the
 * native Save dialog and the only disk write. Suggested names are sanitised to a basename; the renderer
 * never chooses an arbitrary directory. Import uses the renderer's user-picked <input type=file> instead. */
ipcMain.handle('workflow:export', async (event, payload = {}) => {
  try {
    const content = typeof payload.content === 'string' ? payload.content : '';
    if (!content.trim()) return { ok: false, error: '没有可导出的工作流内容' };
    if (Buffer.byteLength(content, 'utf8') > 180 * 1024 * 1024) return { ok: false, error: '工作流文件超过 180 MB 上限' };
    const rawName = path.basename(String(payload.suggestedName || 'workflow.muse2api-flow.json')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'workflow.muse2api-flow.json';
    const suggested = /\.json$/i.test(rawName) ? rawName : `${rawName}.json`;
    const owner = BrowserWindow.fromWebContents(event.sender) || mainWindow;
    const result = await dialog.showSaveDialog(owner, {
      title: '导出工作流', defaultPath: path.join(app.getPath('documents'), suggested),
      filters: [{ name: 'Muse2API Flow 工作流 (*.json)', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    const filePath = /\.json$/i.test(result.filePath) ? result.filePath : `${result.filePath}.json`;
    await fs.promises.writeFile(filePath, content, 'utf8');
    return { ok: true, path: filePath };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

/* Canvas: turn a local, backend-generated image into a data URL for a downstream reference input.
 * Loopback media only, no query strings, image MIME only, bounded size. Never touches arbitrary files or URLs. */
ipcMain.handle('media:data-url', async (_event, payload = {}) => {
  const apiPath = String(payload.apiPath || '');
  if (!apiPath.startsWith('/v1/media/') || apiPath.includes('..') || /[?#\r\n]/.test(apiPath)) {
    return { ok: false, error: '已拦截：只允许读取本机媒体库中的图片' };
  }
  try {
    const res = await fetch(`${backendBase}${apiPath}`, { signal: AbortSignal.timeout(120000), redirect: 'error' });
    if (!res.ok) return { ok: false, error: `读取图像失败（HTTP ${res.status}）` };
    const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!/^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(mime)) return { ok: false, error: '上游媒体不是受支持的图片格式' };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 42 * 1024 * 1024) return { ok: false, error: '上游图像超过 42 MB，无法作为下游参考图' };
    return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}`, bytes: buf.length };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

/* Canvas video-to-video: read a local generated clip back as a data URL so an upstream VIDEO output can feed a
 * downstream video node's reference-video port. Same loopback-only allowlist as images, video MIME only, and the
 * 40 MiB single-attachment cap the backend enforces before uploading to Muse. Never touches arbitrary files/URLs. */
ipcMain.handle('media:video-data-url', async (_event, payload = {}) => {
  const apiPath = String(payload.apiPath || '');
  if (!apiPath.startsWith('/v1/media/') || apiPath.includes('..') || /[?#\r\n]/.test(apiPath)) {
    return { ok: false, error: '已拦截：只允许读取本机媒体库中的视频' };
  }
  try {
    const res = await fetch(`${backendBase}${apiPath}`, { signal: AbortSignal.timeout(180000), redirect: 'error' });
    if (!res.ok) return { ok: false, error: `读取视频失败（HTTP ${res.status}）` };
    const mime = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!/^video\/(mp4|quicktime|webm|3gpp)$/.test(mime)) return { ok: false, error: '上游媒体不是受支持的视频格式（MP4 / MOV / WebM / 3GP）' };
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > 40 * 1024 * 1024) return { ok: false, error: '上游视频超过 40 MB，无法作为下游参考视频' };
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 40 * 1024 * 1024) return { ok: false, error: '上游视频超过 40 MB，无法作为下游参考视频' };
    return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}`, bytes: buf.length };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  }
});

ipcMain.handle('app:info', () => ({
  name: APP_NAME,
  appVersion: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  isDemo: IS_DEMO,
  isPackaged: app.isPackaged,
  platform: process.platform,
  backendBase,
  backendOwned,
  backendState,
  backendError,
  backendLogPath,
  closeToTray: CLOSE_TO_TRAY,
  keyAvailable: Boolean(apiKey),
  projectRoot,
  repo: FORK,
  updateSource: FORK.slug,
  telemetry: { ipify: false, analytics: false, autoUpdate: false },
  login: loginSnapshot(),
}));

ipcMain.handle('app:openLogs', async () => {
  if (backendLogPath && fs.existsSync(backendLogPath)) shell.showItemInFolder(backendLogPath);
  return { ok: true };
});

ipcMain.handle('shell:openExternal', async (_event, rawUrl) => {
  try {
    const u = new URL(String(rawUrl));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false };
    await shell.openExternal(u.toString());
    return { ok: true };
  } catch (_) { return { ok: false }; }
});

ipcMain.on('taskbar:update', (_event, payload = {}) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const active = Math.max(0, Math.floor(Number(payload.active) || 0));
  const queued = Math.max(0, Math.floor(Number(payload.queued) || 0));
  const progress = Number(payload.progress);
  try {
    if (active > 0) {
      const overlay = nativeImage.createFromPath(path.join(ASSETS, 'overlay.png'));
      mainWindow.setOverlayIcon(overlay.isEmpty() ? null : overlay, `${active} 个任务运行中`);
      mainWindow.setProgressBar(Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 2, { mode: 'normal' });
    } else {
      mainWindow.setOverlayIcon(null, '');
      mainWindow.setProgressBar(-1);
    }
    const text = IS_DEMO ? '演示模式' : `本地服务 ${backendState === 'running' ? '在线' : backendState} · 运行 ${active} · 排队 ${queued}`;
    if (tray) tray.setToolTip(`${APP_NAME}\n${text}`);
    refreshTrayMenu(active, queued);
  } catch (_) { /* taskbar APIs unavailable on some shells */ }
});

/* ----------------------------- embedded incognito login import ----------------------------- */
// A WebContentsView backed by a random non-persistent partition ("muse-login-<uuid>"):
// nothing is written to disk for the login session, and every import starts fresh.
// Validity follows tools/get_muse_cookie.py + extension/popup.js: hatch_sess must exist and be non-empty;
// hatch_vml / hatch_gw / one-tap / device are captured when present but never required for import.
// Expiry timestamps are the browser's real cookie expirationDate values; the backend store derives
// expires_at (hatch_vml actual, else ~2 day estimate) and caps it by hatch_sess.

function loginSnapshot() {
  return { ...loginState, cookieNames: [...(loginState.cookieNames || [])], account: loginState.account ? { ...loginState.account } : null };
}

function emitLoginState(patch = {}) {
  loginState = { ...loginState, ...patch, updatedAt: Date.now() };
  broadcast('login-import:state', loginSnapshot());
}

function clearLoginTimers() {
  if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null; }
  if (loginTimeoutTimer) { clearTimeout(loginTimeoutTimer); loginTimeoutTimer = null; }
}

function buildDefaultLoginLabel() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `Muse 账号 · ${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function cleanupLoginResources() {
  clearLoginTimers();
  loginGeneration += 1;
  const view = loginView;
  const ses = loginSession;
  loginView = null;
  loginSession = null;
  loginSessionPartition = '';
  for (const w of [...loginExtraWindows]) {
    try { if (!w.isDestroyed()) w.destroy(); } catch (_) {}
  }
  loginExtraWindows.clear();
  if (view) {
    try { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(view); } catch (_) {}
    try { if (!view.webContents.isDestroyed()) view.webContents.close(); } catch (_) {}
  }
  if (ses) {
    try { await ses.clearStorageData(); } catch (_) {}
    try { await ses.clearCache(); } catch (_) {}
  }
}

async function postCapturedAccount(body) {
  refreshSettings();
  const doPost = () => {
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    return fetch(`${backendBase}/admin/accounts`, {
      method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(30000),
    });
  };
  let res;
  try {
    res = await doPost();
    if (res.status === 401) {
      refreshSettings();
      res = await doPost();
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) {}
    if (!res.ok) {
      const detail = data && typeof data.detail === 'string' ? data.detail : '';
      throw new Error(detail || `写入本地账号池失败（HTTP ${res.status}）`);
    }
    return data;
  } catch (err) {
    if (err && err.name === 'TimeoutError') throw new Error('写入本地账号池超时，请检查后端状态');
    if (err instanceof TypeError) throw new Error('无法连接本地后端，请确认后端在线后重试');
    throw err;
  }
}

async function checkLoginCookies(view, gen) {
  if (gen !== loginGeneration || loginView !== view || loginCaptureBusy) return;
  if (!['opening', 'waiting'].includes(loginState.status)) return;
  const ses = loginSession;
  if (!ses) return;
  let raw;
  try { raw = await ses.cookies.get({ url: LOGIN_PROBE_URL }); } catch (_) { return; }
  if (gen !== loginGeneration || loginView !== view) return;
  const nowSec = Math.floor(Date.now() / 1000);
  const cookies = Object.create(null);
  const expires = Object.create(null);
  for (const c of raw || []) {
    if (!c || !c.name || !c.value) continue;
    if (Object.prototype.hasOwnProperty.call(cookies, c.name)) continue;
    const exp = Number(c.expirationDate);
    if (Number.isFinite(exp) && exp > 0 && exp <= nowSec) continue;
    cookies[c.name] = c.value;
    if (Number.isFinite(exp) && exp > 0) expires[c.name] = Math.floor(exp);
  }
  const names = Object.keys(cookies);
  if (!cookies[LOGIN_ESSENTIAL_COOKIE]) {
    const previousCount = Number(loginState.cookieCount) || 0;
    if (loginState.status === 'opening' || names.length !== previousCount) {
      emitLoginState({
        status: 'waiting', cookieNames: names, cookieCount: names.length, error: '',
        message: names.length ? `已读取 ${names.length} 条准备中的 Cookie，继续等待核心 ${LOGIN_ESSENTIAL_COOKIE}…` : '等待你在下方页面完成登录…',
      });
    }
    return;
  }
  loginCaptureBusy = true;
  clearLoginTimers();
  emitLoginState({
    status: 'importing', cookieNames: names, cookieCount: names.length, error: '',
    message: `已捕获核心 Cookie ${LOGIN_ESSENTIAL_COOKIE}（共 ${names.length} 条），正在自动导入…`,
  });
  try {
    const label = loginLabel.trim() || loginDefaultLabel;
    const data = await postCapturedAccount({ label, cookies, expires });
    if (gen !== loginGeneration) return;
    const added = Array.isArray(data && data.added) ? data.added[0] : null;
    if (!added) throw new Error('本地后端没有返回新账号信息');
    emitLoginState({
      status: 'imported', message: `已自动导入账号「${added.label}」`, error: '',
      account: { id: added.id, label: added.label, cookie_count: added.cookie_count, expires_at: added.expires_at },
    });
    await cleanupLoginResources();
  } catch (err) {
    if (gen === loginGeneration) {
      emitLoginState({
        status: 'failed', message: '已捕获 Cookie，但自动导入未成功；可重试导入或取消',
        error: (err && err.message) || String(err),
      });
    }
  } finally {
    loginCaptureBusy = false;
  }
}

function startLoginTimers(view, gen) {
  clearLoginTimers();
  loginPollTimer = setInterval(() => { void checkLoginCookies(view, gen); }, LOGIN_POLL_MS);
  loginTimeoutTimer = setTimeout(() => {
    if (gen !== loginGeneration || loginView !== view) return;
    if (!['opening', 'waiting'].includes(loginState.status)) return;
    clearLoginTimers();
    emitLoginState({ status: 'failed', error: '等待登录超时', message: '等待登录超时，可重试导入或取消' });
  }, LOGIN_TIMEOUT_MS);
}

function handleLoginPopup(rawUrl, gen) {
  if (gen !== loginGeneration) return { action: 'deny' };
  let u;
  try { u = new URL(String(rawUrl)); } catch (_) { return { action: 'deny' }; }
  if (u.protocol !== 'https:') return { action: 'deny' };
  return {
    action: 'allow',
    overrideBrowserWindowOptions: {
      parent: mainWindow, modal: false, show: true, width: 520, height: 720,
      autoHideMenuBar: true, backgroundColor: '#0b1020', title: '登录 Muse（无痕）',
      webPreferences: {
        partition: loginSessionPartition, contextIsolation: true, nodeIntegration: false,
        sandbox: true, webSecurity: true, spellcheck: false, devTools: false,
      },
    },
  };
}

async function startLoginImport(payload = {}) {
  if (IS_DEMO) return { ok: false, error: '演示模式不连接真实账号；可用「手动粘贴」体验导入流程' };
  if (quitting || !mainWindow || mainWindow.isDestroyed()) return { ok: false, error: '主窗口不可用' };
  if (loginView && !loginView.webContents.isDestroyed()) return { ok: true, state: loginSnapshot() };
  await cleanupLoginResources();
  const gen = ++loginGeneration;
  loginCaptureBusy = false;
  loginLabel = String((payload && payload.label) || '').trim().slice(0, 80);
  loginDefaultLabel = buildDefaultLoginLabel();
  let loginUrl;
  try { loginUrl = new URL(LOGIN_URL); } catch (_) { return { ok: false, error: '登录地址配置无效' }; }
  if (!['https:', 'http:'].includes(loginUrl.protocol)) return { ok: false, error: '登录地址只允许 HTTP(S)' };
  loginState = {
    status: 'opening', message: '正在准备无痕会话…', urlHost: loginUrl.host,
    cookieNames: [], cookieCount: 0, error: '', account: null, updatedAt: Date.now(),
  };
  broadcast('login-import:state', loginSnapshot());
  const partition = `muse-login-${crypto.randomUUID()}`;
  loginSessionPartition = partition;
  let view;
  try {
    view = new WebContentsView({
      webPreferences: {
        partition, contextIsolation: true, nodeIntegration: false, sandbox: true,
        webSecurity: true, spellcheck: false, devTools: false, webviewTag: false,
        allowRunningInsecureContent: false,
      },
    });
  } catch (err) {
    emitLoginState({ status: 'failed', error: (err && err.message) || String(err), message: '无法创建无痕登录视图' });
    return { ok: false, error: (err && err.message) || String(err) };
  }
  loginView = view;
  loginSession = view.webContents.session;
  refreshSettings();
  try {
    await applyProxyToSession(loginSession);
  } catch (err) {
    const message = `无法应用全局代理：${(err && err.message) || String(err)}`;
    await cleanupLoginResources();
    emitLoginState({ status: 'failed', error: message, message: '无法应用全局代理设置，请检查代理配置' });
    return { ok: false, error: message };
  }
  try {
    loginSession.setUserAgent(LOGIN_USER_AGENT, 'zh-CN,zh;q=0.9,en;q=0.8');
    loginSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    loginSession.setPermissionCheckHandler(() => false);
    loginSession.setSpellCheckerEnabled(false);
  } catch (_) {}
  mainWindow.contentView.addChildView(view);
  try { view.setBounds({ x: 0, y: 0, width: 0, height: 0 }); } catch (_) {}
  try { view.setBackgroundColor('#0b1020'); } catch (_) {}
  const reportHost = (raw) => {
    try {
      const host = new URL(raw).host;
      if (host && host !== loginState.urlHost) emitLoginState({ urlHost: host });
    } catch (_) {}
  };
  view.webContents.on('did-finish-load', () => {
    if (gen !== loginGeneration || loginView !== view) return;
    reportHost(view.webContents.getURL());
    if (['opening', 'waiting'].includes(loginState.status)) {
      emitLoginState({ status: 'waiting', message: '请在下方页面登录 muse.ai；检测到 hatch_sess 后会自动导入', error: '' });
    }
    try { view.webContents.focus(); } catch (_) {}
  });
  view.webContents.on('did-navigate', (_event, url) => { if (gen === loginGeneration) reportHost(url); });
  view.webContents.on('did-navigate-in-page', (_event, url) => { if (gen === loginGeneration) reportHost(url); });
  view.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || gen !== loginGeneration) return;
    emitLoginState({ status: 'failed', error: `登录页加载失败（${errorCode} ${errorDescription}）`, message: '无法加载登录页面，可重试或取消' });
  });
  view.webContents.setWindowOpenHandler(({ url }) => handleLoginPopup(url, gen));
  view.webContents.on('did-create-window', (win) => {
    loginExtraWindows.add(win);
    win.on('closed', () => loginExtraWindows.delete(win));
  });
  view.webContents.on('will-navigate', (event, url) => { if (!/^https?:\/\//i.test(url)) event.preventDefault(); });
  startLoginTimers(view, gen);
  view.webContents.loadURL(loginUrl.toString()).catch((err) => {
    if (gen !== loginGeneration) return;
    emitLoginState({ status: 'failed', error: (err && err.message) || String(err), message: '无法打开登录页面，可重试或取消' });
  });
  return { ok: true, state: loginSnapshot() };
}

async function retryLoginImport() {
  if (IS_DEMO) return { ok: false, error: '演示模式不连接真实账号' };
  if (!loginView || !loginSession || loginView.webContents.isDestroyed()) return startLoginImport({ label: loginLabel });
  if (loginCaptureBusy) return { ok: true, state: loginSnapshot() };
  emitLoginState({ status: 'waiting', error: '', message: '重新检查登录 Cookie…' });
  startLoginTimers(loginView, loginGeneration);
  return { ok: true, state: loginSnapshot() };
}

async function cancelLoginImport() {
  if (IS_DEMO) return { ok: true };
  await cleanupLoginResources();
  loginState = {
    status: 'closed', message: '已取消登录，无痕会话已清理', urlHost: '', cookieNames: [],
    cookieCount: 0, error: '', account: null, updatedAt: Date.now(),
  };
  broadcast('login-import:state', loginSnapshot());
  return { ok: true };
}

ipcMain.handle('login-import:start', (_event, payload = {}) => startLoginImport(payload || {}));
ipcMain.handle('login-import:retry', () => retryLoginImport());
ipcMain.handle('login-import:cancel', () => cancelLoginImport());
ipcMain.handle('login-import:snapshot', () => loginSnapshot());
ipcMain.on('login-import:set-label', (_event, label = '') => { loginLabel = String(label || '').trim().slice(0, 80); });
ipcMain.on('login-import:set-bounds', (_event, bounds = {}) => {
  if (!loginView || loginView.webContents.isDestroyed()) return;
  const clamp = (v) => { const n = Math.round(Number(v) || 0); return Number.isFinite(n) ? Math.max(0, Math.min(10000, n)) : 0; };
  const x = clamp(bounds.x), y = clamp(bounds.y), width = clamp(bounds.width), height = clamp(bounds.height);
  try { loginView.setBounds({ x, y, width, height }); } catch (_) {}
});

/* ----------------------------- window chrome ----------------------------- */

ipcMain.handle('window:minimize', () => { mainWindow?.minimize(); return true; });
ipcMain.handle('window:toggleMaximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize(); else mainWindow.maximize();
  return mainWindow.isMaximized();
});
ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()));
ipcMain.handle('window:close', () => { mainWindow?.close(); return true; });
ipcMain.handle('app:quit', () => { quitting = true; app.quit(); return true; });
ipcMain.handle('backend:restart', async () => { await forceRestartBackend(); return backendSnapshot(); });
ipcMain.handle('app:notify', async (_e, { title, body } = {}) => {
  if (!Notification.isSupported()) return false;
  new Notification({ title: String(title || APP_NAME).slice(0, 80), body: String(body || '').slice(0, 200), silent: false }).show();
  return true;
});

function showWindow(route) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) mainWindow.show();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
  if (route) broadcast('app:navigate', route);
}

function navigate(route) {
  showWindow(route);
}

function sendRefresh() {
  showWindow();
  broadcast('app:refresh');
}

function refreshTrayMenu(active = 0, queued = 0) {
  if (!tray) return;
  const stateLabel = IS_DEMO ? '演示模式（本地数据）' : ({
    running: '本地后端：在线', starting: '本地后端：启动中…', restarting: '本地后端：重启中…',
    stopped: '本地后端：已停止', error: '本地后端：异常', demo: '演示模式',
  }[backendState] || `本地后端：${backendState}`);
  const template = [
    { label: `${APP_NAME}  ·  v${app.getVersion()}`, enabled: false },
    { label: stateLabel, enabled: false },
    { type: 'separator' },
    { label: '显示主窗口', icon: trayImages.mark, click: () => showWindow() },
    { label: '仪表盘', icon: trayImages.dashboard, click: () => navigate('overview') },
    { label: '任务中心', icon: trayImages.tasks, click: () => navigate('tasks') },
    { label: '账号池', icon: trayImages.accounts, click: () => navigate('accounts') },
    { type: 'separator' },
    { label: '刷新数据', icon: trayImages.refresh, click: sendRefresh },
    { label: '重启本地后端', click: async () => { await forceRestartBackend(); sendRefresh(); } },
    { label: '设置与 Fork 更新', click: () => navigate('settings') },
    { type: 'separator' },
    { label: '退出 Muse2API Studio', icon: trayImages.power, click: () => { quitting = true; app.quit(); } },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const width = Math.max(1120, Number(process.env.MUSE_DESKTOP_WIDTH) || 1440);
  const height = Math.max(720, Number(process.env.MUSE_DESKTOP_HEIGHT) || 900);
  mainWindow = new BrowserWindow({
    width, height, minWidth: 1080, minHeight: 700,
    show: false,
    frame: false,
    title: APP_NAME,
    backgroundColor: '#0B1020',
    icon: path.join(ASSETS, 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: process.env.MUSE_DESKTOP_DEVTOOLS === '1' || !app.isPackaged,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  mainWindow.removeMenu();
  mainWindow.once('ready-to-show', () => {
    if (process.env.MUSE_DESKTOP_START_HIDDEN !== '1') mainWindow.show();
  });
  mainWindow.on('maximize', () => broadcast('window:maximized', true));
  mainWindow.on('unmaximize', () => broadcast('window:maximized', false));
  mainWindow.on('close', (event) => {
    if (!quitting && CLOSE_TO_TRAY && tray) {
      event.preventDefault();
      mainWindow.hide();
      if (!trayHintShown) {
        trayHintShown = true;
        try { tray.displayBalloon({ title: APP_NAME, content: '已最小化到托盘，点击托盘图标可重新打开。', iconType: 'info' }); } catch (_) {}
      }
    }
  });
  mainWindow.on('closed', () => { void cleanupLoginResources(); mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow?.webContents.getURL();
    if (url !== current && !url.startsWith('file://')) event.preventDefault();
  });
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());
  mainWindow.webContents.on('did-finish-load', () => {
    broadcast('backend:status', backendSnapshot());
  });
  mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

function createTray() {
  const mark = (name) => {
    const img = nativeImage.createFromPath(path.join(ASSETS, name));
    return img.isEmpty() ? undefined : img;
  };
  trayImages = {
    mark: mark('tray-32.png'),
    dashboard: mark('tray-dashboard.png'),
    tasks: mark('tray-tasks.png'),
    accounts: mark('tray-accounts.png'),
    refresh: mark('tray-refresh.png'),
    power: mark('tray-power.png'),
  };
  const trayIcon = mark('tray.ico') || mark('tray-32.png');
  if (!trayIcon) return;
  tray = new Tray(trayIcon);
  tray.setToolTip(`${APP_NAME}\n本地服务${backendState === 'running' ? '在线' : backendState}`);
  tray.on('click', () => {
    if (mainWindow && mainWindow.isVisible() && mainWindow.isFocused()) mainWindow.hide(); else showWindow();
  });
  tray.on('double-click', () => showWindow());
  refreshTrayMenu();
}

function updateTaskbarButtons() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const img = (name) => { const i = nativeImage.createFromPath(path.join(ASSETS, name)); return i.isEmpty() ? undefined : i; };
  const iconOf = (name) => { const i = img(name); return i ? i.resize({ width: 16, height: 16 }) : undefined; };
  try {
    mainWindow.setThumbarButtons([
      { tooltip: '仪表盘', icon: iconOf('taskbar-dashboard.png'), click: () => navigate('overview') },
      { tooltip: '刷新数据', icon: iconOf('taskbar-refresh.png'), click: sendRefresh },
      { tooltip: '隐藏到托盘', icon: iconOf('taskbar-hide.png'), click: () => mainWindow?.hide() },
    ]);
  } catch (_) { /* not supported on this Windows build */ }
}

app.on('second-instance', (_event, argv) => {
  if (!mainWindow) return;
  showWindow();
  const routeArg = (argv || []).find((a) => typeof a === 'string' && a.startsWith('--route='));
  if (routeArg) broadcast('app:navigate', routeArg.slice('--route='.length));
});

app.on('before-quit', () => { quitting = true; void cleanupLoginResources(); stopBackend(); });
app.on('window-all-closed', () => { if (!CLOSE_TO_TRAY || quitting) app.quit(); });
app.on('activate', () => { if (mainWindow) showWindow(); else if (app.isReady()) createWindow(); });
app.on('login', (event, _webContents, _details, authInfo, callback) => {
  if (!authInfo || !authInfo.isProxy) return;
  refreshSettings();
  if (!userProxy || !userProxy.username) return;
  const host = String(authInfo.host || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (host && host !== userProxy.host.toLowerCase()) return;
  event.preventDefault();
  callback(userProxy.username, userProxy.password);
});

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  projectRoot = resolveProjectRoot();
  try { migrateLegacyPackagedHome(); } catch (err) { console.error('[desktop] legacy data migration failed', err); }
  refreshSettings();
  createWindow();
  try { createTray(); } catch (_) { /* tray optional */ }
  try {
    await ensureBackend();
  } catch (err) {
    setBackendState('error', err.message || String(err));
  }
});

process.on('uncaughtException', (err) => {
  try { console.error('[desktop] uncaught', err); } catch (_) {}
});
