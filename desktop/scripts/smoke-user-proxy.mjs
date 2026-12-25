/* Real end-to-end check of the global user proxy setting.
 * Starts a local forwarding HTTP proxy + a mock Muse login host only reachable through that proxy.
 * Temporarily points project .env MUSE2API_USER_PROXY at the fixture (restored byte-for-byte in finally).
 * Verifies:
 *  - Electron main + spawned backend load the same global proxy from .env;
 *  - backend update check (git ls-remote / raw version fetch) goes through the proxy;
 *  - the embedded incognito login WebContentsView reaches muse.test solely through the proxy,
 *    captures cookies and auto-imports; the test account is deleted afterwards;
 *  - the Settings UI reads and saves the global proxy through /admin/proxy.
 */
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const projectRoot = path.resolve(desktopDir, '..');
const packaged = process.argv.includes('--packaged');
const packagedExe = path.join(desktopDir, 'release', 'win-unpacked', 'Muse2API Studio.exe');
const activeBackendRoot = packaged ? path.join(desktopDir, 'release', 'win-unpacked', 'resources', 'backend') : projectRoot;
const envFile = path.join(activeBackendRoot, '.env');
if (!fs.existsSync(envFile)) throw new Error('runtime .env not found: ' + envFile + ' (launch the app once first)');
const originalEnv = fs.readFileSync(envFile, 'utf8');
const outDir = path.join(projectRoot, 'docs', 'design', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + msg); }

let issued = 0;
function loginHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Muse Proxy Login Fixture</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b1020;color:#edf1fb;font-family:"Segoe UI","Microsoft YaHei UI",sans-serif}.card{width:min(500px,86vw);padding:32px 34px;border-radius:18px;border:1px solid #34406b;background:#141b2d}h1{font-size:22px;margin:0 0 8px}p{color:#a9b4cf;line-height:1.7;font-size:14px}#s{margin-top:16px;padding:11px 13px;border-radius:9px;background:rgba(69,214,245,.1);color:#7fe7ff;font-size:13px}</style></head>
<body><div class="card"><h1>模拟 Muse 登录（仅经全局代理可达）</h1><p>这个页面位于假域名 muse.test，没有代理时无法解析；出现在应用内说明无痕登录视图正在走全局用户代理。</p><div id="s">正在通过代理完成模拟登录…</div></div>
<script>setTimeout(async()=>{try{const r=await fetch('/api/login',{method:'POST',credentials:'include'});const j=await r.json();document.getElementById('s').textContent=j.message;}catch(e){document.getElementById('s').textContent='失败：'+e;}},1200);</script></body></html>`;
}

const mockServer = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://muse.test');
  if (u.pathname === '/login') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(loginHtml());
    return;
  }
  if (u.pathname === '/api/login') {
    issued += 1;
    const cookies = [
      `hatch_sess=proxy-fixture-sess-${issued}; Path=/; HttpOnly; Max-Age=2592000; SameSite=Lax`,
      `hatch_vml=proxy-fixture-vml-${issued}; Path=/; HttpOnly; Max-Age=172800; SameSite=Lax`,
      `hatch_gw=proxy-fixture-gw-${issued}; Path=/; HttpOnly; Max-Age=3600; SameSite=Lax`,
      `hatch_native_auth_device=proxy-fixture-device-${issued}; Path=/; HttpOnly; Max-Age=2592000; SameSite=Lax`,
    ];
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': cookies });
    res.end(JSON.stringify({ message: '模拟登录成功，已下发 HttpOnly Cookie' }));
    return;
  }
  res.writeHead(404); res.end('not found');
});
await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
const mockPort = mockServer.address().port;

const proxyEvents = [];
const proxyUser = 'fixture-user';
const proxyPass = 'fixture-pass';
const proxyAuthHeader = 'Basic ' + Buffer.from(`${proxyUser}:${proxyPass}`).toString('base64');
const proxyServer = http.createServer((req, res) => {
  if (req.headers['proxy-authorization'] !== proxyAuthHeader) {
    proxyEvents.push(`407 ${req.method} ${req.url}`);
    res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="fixture-proxy"', 'Content-Length': 0 });
    res.end();
    return;
  }
  proxyEvents.push(`${req.method} ${req.url}`);
  let target;
  try { target = new URL(req.url); } catch (_) { res.writeHead(400); res.end('absolute-form URL required'); return; }
  if (['GET', 'POST'].includes(req.method) && target.hostname === 'muse.test' && Number(target.port) === mockPort) {
    const headers = { ...req.headers, host: `127.0.0.1:${mockPort}` };
    delete headers['proxy-connection'];
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      delete headers['transfer-encoding'];
      headers['content-length'] = String(body.length);
      const up = http.request({ host: '127.0.0.1', port: mockPort, path: target.pathname + target.search, method: req.method, headers }, (upRes) => {
        res.writeHead(upRes.statusCode, upRes.headers);
        upRes.pipe(res);
      });
      up.on('error', (e) => { try { res.writeHead(502); res.end(String(e)); } catch (_) {} });
      if (body.length) up.write(body);
      up.end();
    });
    return;
  }
  res.writeHead(502); res.end('fixture proxy only serves muse.test login fixture');
});
proxyServer.on('connect', (req, clientSocket, head) => {
  if (req.headers['proxy-authorization'] !== proxyAuthHeader) {
    proxyEvents.push(`407 CONNECT ${req.url}`);
    try { clientSocket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="fixture-proxy"\r\nContent-Length: 0\r\n\r\n'); } catch (_) {}
    return;
  }
  proxyEvents.push(`CONNECT ${req.url}`);
  const [host, portStr] = String(req.url).split(':');
  const upstream = net.connect(Number(portStr) || 443, host, () => {
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head && head.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });
  upstream.on('error', () => { try { clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); } catch (_) {} });
  clientSocket.on('error', () => upstream.destroy());
});
await new Promise((resolve) => proxyServer.listen(0, '127.0.0.1', resolve));
const proxyPort = proxyServer.address().port;
const proxyUrl = `http://127.0.0.1:${proxyPort}`;
const proxySetting = `http://${proxyUser}:${proxyPass}@127.0.0.1:${proxyPort}`;
console.log('fixture authenticated proxy:', proxyUrl, '| mock login host: muse.test:' + mockPort);

const lines = originalEnv.split(/\r?\n/);
let replaced = false;
const patched = [];
for (const ln of lines) {
  if (ln.trim().startsWith('MUSE2API_USER_PROXY=')) { if (!replaced) { patched.push(`MUSE2API_USER_PROXY=${proxySetting}`); replaced = true; } }
  else patched.push(ln);
}
if (!replaced) patched.push(`MUSE2API_USER_PROXY=${proxySetting}`);
const patchedEnv = patched.join('\n');
fs.writeFileSync(envFile, patchedEnv, 'utf8');

let app = null;
let createdId = null;
const restore = () => { try { fs.writeFileSync(envFile, originalEnv, 'utf8'); } catch (_) {} };
async function getAccounts(page) {
  const r = await page.evaluate(() => window.museDesktop.apiRequest('/admin/accounts'));
  assert(r && r.ok, 'list accounts failed');
  return r.data.accounts || [];
}
async function waitSnapshot(page, pred, timeout = 25000) {
  const t0 = Date.now(); let snap = null;
  while (Date.now() - t0 < timeout) {
    snap = await page.evaluate(() => window.museDesktop.getLoginSnapshot());
    if (pred(snap)) return snap;
    await sleep(200);
  }
  throw new Error('login snapshot timeout: ' + JSON.stringify(snap));
}
try {
  const env = {
    ...process.env, MUSE_DESKTOP_CLOSE_TO_TRAY: '0',
    MUSE_DESKTOP_LOGIN_URL: `http://muse.test:${mockPort}/login`,
    MUSE_DESKTOP_LOGIN_PROBE_URL: `http://muse.test:${mockPort}/api/session`,
    MUSE_DESKTOP_LOGIN_POLL_MS: '150', MUSE_DESKTOP_LOGIN_TIMEOUT_MS: '20000',
  };
  delete env.MUSE_DESKTOP_DEMO;
  app = await electron.launch(packaged ? { executablePath: packagedExe, args: [], env, timeout: 120000 } : { executablePath: electronPath, args: [desktopDir], env, timeout: 120000 });
  app.process().stderr?.on('data', (d) => { const s = String(d).trim(); if (s) console.log('[electron stderr]', s.slice(0, 1200)); });
  const page = await app.firstWindow({ timeout: 60000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60000 });
  if (!(await page.locator('[data-testid="page-accounts"]').count())) {
    if (await page.locator('[data-testid="nav-accounts"]').count()) await page.click('[data-testid="nav-accounts"]');
  }
  await page.waitForSelector('[data-testid="page-accounts"]', { timeout: 20000 });

  const info = await page.evaluate(() => window.museDesktop.apiRequest('/admin/proxy'));
  console.log('backend /admin/proxy:', JSON.stringify(info.data || info));
  assert(info && info.ok && info.data.enabled && info.data.server === proxyUrl && info.data.username === proxyUser && info.data.has_password === true, 'backend did not load authenticated global proxy from .env');
  assert(!JSON.stringify(info.data || {}).includes(proxyPass), 'GET /admin/proxy must not echo password');

  // Read-only Fork update check should tunnel through the same fixture proxy (git + raw version GET).
  const upd = await page.evaluate(() => window.museDesktop.apiRequest('/admin/update/check?force=true', { timeoutMs: 45000 }));
  console.log('update check through fixture proxy:', JSON.stringify(upd?.data ? { ok: upd.ok, status: upd.status, repo: upd.data.repo_url, check_error: upd.data.check_error, remote_sha: upd.data.remote_sha } : upd));
  assert(proxyEvents.some((e) => e.startsWith('CONNECT github.com:')), 'git update check did not go through the global proxy: ' + JSON.stringify(proxyEvents.slice(0, 8)));
  assert(upd?.ok && upd?.data && upd.data.repo_url === 'https://github.com/PLFENG/muse2api', 'update check failed through fixture proxy');

  assert((await getAccounts(page)).length === 0, 'test expects empty account pool');
  await page.click('[data-testid="open-import"]');
  await page.waitForSelector('[data-testid="login-screen"]', { timeout: 15000 });
  const imported = await waitSnapshot(page, (s) => ['imported', 'failed'].includes(s.status), 30000);
  console.log('login via proxy snapshot:', JSON.stringify({ status: imported.status, error: imported.error, account: imported.account, cookieCount: imported.cookieCount }));
  if (imported.status !== 'imported') {
    const dbg = await app.evaluate(async ({ webContents }, probe) => {
      const list = webContents.getAllWebContents();
      const w = list.find((x) => x.getURL().includes('muse.test'));
      if (!w) return { urls: list.map((x) => x.getURL()) };
      return { url: w.getURL(), cookiesAll: await w.session.cookies.get({}), cookiesProbe: await w.session.cookies.get({ url: probe }), proxyForProbe: await w.session.resolveProxy(probe) };
    }, `http://muse.test:${mockPort}/api/session`).catch((e) => ({ debugError: String(e) }));
    console.log('login view debug:', JSON.stringify(dbg));
  }
  assert(imported.status === 'imported', 'embedded login through proxy failed: ' + (imported.error || imported.message));
  createdId = imported.account.id;
  assert(proxyEvents.some((e) => e.includes(`http://muse.test:${mockPort}/login`)), 'embedded login page did not traverse fixture proxy: ' + JSON.stringify(proxyEvents));
  assert(proxyEvents.some((e) => e.includes(`http://muse.test:${mockPort}/api/login`)), 'mock login API did not traverse fixture proxy');
  const accounts = await getAccounts(page);
  const acc = accounts.find((a) => a.id === createdId);
  assert(acc && acc.essential_ok && acc.cookie_count >= 4, 'auto-import through proxy missing account/cookies');
  console.log('captured via proxy -> imported account:', JSON.stringify({ id: acc.id, cookie_count: acc.cookie_count, vml_hours: ((acc.vml_expires_at - Date.now() / 1000) / 3600).toFixed(2), expires_estimated: acc.expires_estimated }));
  const del = await page.evaluate((id) => window.museDesktop.apiRequest(`/admin/accounts/${id}`, { method: 'DELETE' }), createdId);
  assert(del && del.ok, 'cleanup delete failed');
  createdId = null;
  console.log('PASS: embedded incognito login view + backend update check traverse the global proxy; cookies auto-imported');

  await page.waitForSelector('[data-testid="page-accounts"]', { timeout: 8000 });
  await page.click('[data-testid="nav-settings"]');
  await page.waitForSelector('[data-testid="page-settings"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="proxy-server"]', { timeout: 10000 });
  await page.waitForFunction((want) => {
    const el = document.querySelector('[data-testid="proxy-server"]');
    return el && el.value === want;
  }, proxyUrl, { timeout: 10000 });
  const badgeText = await page.locator('[data-testid="page-settings"]').innerText();
  assert(badgeText.includes('全局代理已启用') && badgeText.includes(proxyUrl) && badgeText.includes(proxyUser) && badgeText.includes('已保存认证密码'), 'settings panel did not display loaded global proxy');
  await page.fill('[data-testid="proxy-server"]', proxyUrl);
  await page.click('[data-testid="save-proxy"]');
  await page.waitForSelector('text=全局代理已保存并生效', { timeout: 8000 });
  const savedEnv = fs.readFileSync(envFile, 'utf8');
  assert(savedEnv.includes(`MUSE2API_USER_PROXY=http://${proxyUser}:${proxyPass}@127.0.0.1:${proxyPort}`), '.env authenticated proxy line not preserved after UI save');
  const afterSave = await page.evaluate(() => window.museDesktop.apiRequest('/admin/proxy'));
  assert(afterSave?.ok && afterSave.data.enabled && afterSave.data.username === proxyUser && afterSave.data.has_password === true && !JSON.stringify(afterSave.data).includes(proxyPass), 'saved auth proxy state invalid');
  console.log('settings UI read/save authenticated proxy via /admin/proxy: PASS (password preserved, never echoed)');
  console.log('proxy events observed:', JSON.stringify(proxyEvents.slice(0, 12)));
  console.log('renderer errors:', errors.length ? errors : 'none');
  assert(errors.length === 0, 'renderer errors: ' + errors.join(' | '));
  await app.close();
  app = null;
  await sleep(1500);
  console.log('USER PROXY E2E PASS');
} catch (e) {
  console.error('USER PROXY E2E FAILED:', e.message || e);
  console.error('proxy events at failure:', JSON.stringify(proxyEvents.slice(0, 30)));
  process.exitCode = 1;
} finally {
  if (createdId) {
    try {
      const m = originalEnv.match(/^MUSE2API_KEY=(.*)$/m);
      const key = m ? m[1].trim() : '';
      if (key) {
        // app may still be alive if the test failed mid-way: try its own IPC cleanup first.
        if (app) { const page = await app.firstWindow({ timeout: 3000 }).catch(() => null); if (page) await page.evaluate((id) => window.museDesktop.apiRequest(`/admin/accounts/${id}`, { method: 'DELETE' }), createdId).catch(() => {}); }
        else await fetch(`http://127.0.0.1:18610/admin/accounts/${createdId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${key}` } }).catch(() => {});
      }
    } catch (_) {}
  }
  if (app) await app.close().catch(() => {});
  restore();
  try { mockServer.close(); } catch (_) {}
  try { proxyServer.close(); } catch (_) {}
  await sleep(600);
  process.exit(process.exitCode || 0);
}
