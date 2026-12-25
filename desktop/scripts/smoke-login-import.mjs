/* End-to-end test of the embedded incognito login import using a LOCAL mock Muse login server.
 * No real account / no real muse.ai request is used here. Verifies:
 *  - the login page appears in an in-app WebContentsView backed by a non-persistent partition;
 *  - nothing is imported before login completes;
 *  - HttpOnly cookies + real expiry timestamps are captured after hatch_sess appears and auto-imported;
 *  - the backend stores real expiry (hatch_vml ~2d, hatch_sess ~30d), drops transient auth cookies;
 *  - cancel clears the ephemeral view/session and adds no account;
 *  - a session with only non-core cookies (hatch_gw/hatch_vml, no hatch_sess) never auto-imports.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const projectRoot = path.resolve(desktopDir, '..');
const packaged = process.argv.includes('--packaged');
const packagedExe = path.join(desktopDir, 'release', 'win-unpacked', 'Muse2API Studio.exe');
const activeBackendRoot = packaged ? path.join(desktopDir, 'release', 'win-unpacked', 'resources', 'backend') : projectRoot;
const accountsFile = path.join(activeBackendRoot, 'data', 'accounts.json');
const outDir = path.join(projectRoot, 'docs', 'design', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + msg); }

let issued = 0;
function cookieHeaders(mode) {
  if (mode === 'invalid') {
    return [
      'hatch_gw=mock-gateway-only; Path=/; HttpOnly; Max-Age=3600; SameSite=Lax',
      'hatch_vml=mock-vml-but-no-session; Path=/; HttpOnly; Max-Age=172800; SameSite=Lax',
    ];
  }
  issued += 1;
  return [
    `hatch_sess=mock-session-${issued}-secret; Path=/; HttpOnly; Max-Age=2592000; SameSite=Lax`,
    `hatch_vml=mock-vml-${issued}; Path=/; HttpOnly; Max-Age=172800; SameSite=Lax`,
    `hatch_gw=mock-gw-${issued}; Path=/; HttpOnly; Max-Age=3600; SameSite=Lax`,
    `hatch_native_auth_device=mock-device-${issued}; Path=/; HttpOnly; Max-Age=2592000; SameSite=Lax`,
    `hatch_native_auth_temp=mock-ephemeral-${issued}; Path=/; HttpOnly; Max-Age=600; SameSite=Lax`,
    `__Host-hatch_one_tap=mock-onetap-${issued}; Path=/; HttpOnly; Secure; Max-Age=7776000; SameSite=Lax`,
  ];
}
function loginHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Muse 模拟登录</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(900px 500px at 70% 0%,#26316b,#0b1020 65%);color:#edf1fb;font-family:"Segoe UI","Microsoft YaHei UI",sans-serif}.card{width:min(520px,86vw);padding:34px 36px;border-radius:20px;border:1px solid rgba(150,165,215,.24);background:rgba(15,21,36,.9);box-shadow:0 30px 80px -30px #000}.tag{display:inline-block;padding:4px 10px;border-radius:999px;background:rgba(124,140,255,.18);color:#aeb8ff;font-size:12px;letter-spacing:1px}h1{font-size:24px;margin:16px 0 8px}p{color:#a9b4cf;line-height:1.7;font-size:14px}#status{margin-top:18px;padding:12px 14px;border-radius:10px;background:rgba(69,214,245,.1);color:#7fe7ff;font-size:13px}#status.ok{background:rgba(61,220,151,.12);color:#61e6ae}#status.warn{background:rgba(255,200,87,.12);color:#ffd47a}</style></head>
<body><div class="card"><span class="tag">LOCAL MOCK LOGIN · AUTOMATED TEST ONLY</span><h1>登录你的 Muse 账号</h1>
<p>这是端到端测试用的本地模拟登录页，用来验证应用内无痕浏览器的 Cookie 捕获、有效期换算与自动导入。不会访问真实 muse.ai。</p>
<div id="status">正在输入账号并完成登录…</div></div>
<script>
const p = new URLSearchParams(location.search);
const delay = Number(p.get('delay') || '1200');
const mode = p.get('mode') || 'valid';
setTimeout(async () => {
  try {
    const r = await fetch('/api/login?mode=' + encodeURIComponent(mode), { method: 'POST', credentials: 'include' });
    const j = await r.json();
    const el = document.getElementById('status');
    el.textContent = j.message || '已登录';
    el.className = j.ok ? 'ok' : 'warn';
  } catch (e) { document.getElementById('status').textContent = '模拟登录失败：' + e; }
}, delay);
</script></body></html>`;
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  if (u.pathname === '/login') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(loginHtml());
    return;
  }
  if (u.pathname === '/api/login') {
    const mode = u.searchParams.get('mode') === 'invalid' ? 'invalid' : 'valid';
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Set-Cookie': cookieHeaders(mode) };
    res.writeHead(200, headers);
    res.end(JSON.stringify(mode === 'invalid' ? { ok: false, message: '模拟：登录未完成，只拿到非核心 Cookie（缺少 hatch_sess）' } : { ok: true, message: '模拟登录成功，会话 Cookie 已下发' }));
    return;
  }
  if (u.pathname === '/api/session') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'assigned', vm_id: 'mock-vm', vm_state: 'RUNNING' }));
    return;
  }
  res.writeHead(404); res.end('not found');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const base = `http://127.0.0.1:${port}`;
console.log('mock login server:', base);

const portOpen = (p) => new Promise((resolve) => { const s = net.connect({ host: '127.0.0.1', port: p }); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); setTimeout(() => { s.destroy(); resolve(false); }, 700); });

let createdAccountId = null;
async function getAccounts(page) {
  const r = await page.evaluate(() => window.museDesktop.apiRequest('/admin/accounts'));
  if (!r?.ok) throw new Error('list accounts failed ' + JSON.stringify(r).slice(0, 200));
  return r.data.accounts || [];
}
async function waitSnapshot(page, pred, timeout = 20000) {
  const t0 = Date.now(); let snap = null;
  while (Date.now() - t0 < timeout) {
    snap = await page.evaluate(() => window.museDesktop.getLoginSnapshot());
    if (pred(snap)) return snap;
    await sleep(180);
  }
  throw new Error('timeout waiting login snapshot, last=' + JSON.stringify(snap));
}
async function launchApp(query) {
  const env = {
    ...process.env,
    MUSE_DESKTOP_CLOSE_TO_TRAY: '0',
    MUSE_DESKTOP_LOGIN_URL: `${base}/login?${query}`,
    MUSE_DESKTOP_LOGIN_PROBE_URL: `${base}/api/session`,
    MUSE_DESKTOP_LOGIN_POLL_MS: '150',
    MUSE_DESKTOP_LOGIN_TIMEOUT_MS: '15000',
  };
  delete env.MUSE_DESKTOP_DEMO;
  const app = await electron.launch(packaged ? { executablePath: packagedExe, args: [], env, timeout: 120000 } : { executablePath: electronPath, args: [desktopDir], env, timeout: 120000 });
  const page = await app.firstWindow({ timeout: 60000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60000 });
  if (!(await page.locator('[data-testid="page-accounts"]').count())) await page.click('[data-testid="nav-accounts"]');
  await page.waitForSelector('[data-testid="page-accounts"]', { timeout: 20000 });
  return { app, page, errors };
}

let validApp = null;
let invalidApp = null;
try {
  /* ---------- valid flow ---------- */
  const initial = [];
  const { app, page, errors } = await launchApp('mode=valid&delay=1600');
  validApp = app;
  const before = await getAccounts(page);
  console.log('initial accounts:', before.length);
  assert(before.length === 0, 'test expects an empty account pool before import');
  await page.click('[data-testid="open-import"]');
  await page.waitForSelector('[data-testid="login-screen"]', { timeout: 15000 });
  await page.waitForSelector('[data-testid="login-browser-slot"]', { timeout: 10000 });
  await page.fill('[data-testid="login-label"]', '模拟登录账号');
  await sleep(650);
  const mid = await page.evaluate(() => window.museDesktop.getLoginSnapshot());
  const midAccounts = await getAccounts(page);
  console.log('mid-login snapshot:', JSON.stringify({ status: mid.status, cookieCount: mid.cookieCount, urlHost: mid.urlHost }));
  assert(['opening', 'waiting'].includes(mid.status), 'should still be waiting before simulated login finishes, got ' + mid.status);
  assert(midAccounts.length === before.length, 'account must not be imported before login completes');
  const vis = await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => ({ type: w.getType(), url: w.getURL() })));
  const loginWc = vis.find((w) => w.url.startsWith(base + '/login'));
  console.log('embedded login view:', JSON.stringify(loginWc || null));
  assert(Boolean(loginWc), 'embedded WebContentsView did not load the login URL');
  await page.screenshot({ path: path.join(outDir, 'login-01-incognito-frame-1440.png') });
  console.log('captured login frame screenshot');

  const imported = await waitSnapshot(page, (s) => ['imported', 'failed'].includes(s.status), 20000);
  console.log('import snapshot:', JSON.stringify({ status: imported.status, message: imported.message, error: imported.error, account: imported.account, cookieCount: imported.cookieCount, cookieNames: imported.cookieNames }));
  assert(imported.status === 'imported', 'auto import failed: ' + (imported.error || imported.message));
  assert(imported.account && imported.account.label === '模拟登录账号', 'custom label was not applied');
  assert(imported.cookieNames.includes('hatch_sess') && imported.cookieNames.includes('hatch_vml') && imported.cookieNames.includes('hatch_gw') && imported.cookieNames.includes('hatch_native_auth_device'), 'missing expected captured cookies');
  createdAccountId = imported.account.id;
  await sleep(500);
  const after = await getAccounts(page);
  const acc = after.find((a) => a.id === createdAccountId);
  assert(Boolean(acc), 'imported account not present in backend account pool');
  const nowSec = Math.floor(Date.now() / 1000);
  console.log('imported account public fields:', JSON.stringify({ id: acc.id, label: acc.label, cookie_count: acc.cookie_count, essential_ok: acc.essential_ok, sess_days: ((acc.sess_expires_at - nowSec) / 86400).toFixed(2), vml_hours: ((acc.vml_expires_at - nowSec) / 3600).toFixed(2), expires_in_hours: ((acc.expires_at - nowSec) / 3600).toFixed(2), one_tap_ready: acc.one_tap_ready, expires_estimated: acc.expires_estimated }));
  assert(acc.essential_ok === true, 'essential_ok must be true');
  assert(acc.cookie_count >= 4, 'expected at least 4 non-ephemeral cookies, got ' + acc.cookie_count);
  assert(Math.abs(acc.sess_expires_at - (nowSec + 30 * 86400)) < 120, 'hatch_sess expiry should be ~30 days from real Max-Age');
  assert(Math.abs(acc.vml_expires_at - (nowSec + 2 * 86400)) < 120, 'hatch_vml expiry should be ~2 days from real Max-Age');
  assert(Math.abs(acc.expires_at - acc.vml_expires_at) <= 1, 'effective expiry should use real hatch_vml expiry');
  assert(acc.expires_estimated === false, 'real hatch_vml expiry must not be marked estimated');
  const raw = JSON.parse(fs.readFileSync(accountsFile, 'utf8'));
  const stored = raw.find((a) => a.id === createdAccountId);
  assert(Boolean(stored), 'raw accounts.json missing imported account');
  console.log('stored cookie names:', Object.keys(stored.cookies).sort().join(', '));
  assert(stored.cookies.hatch_sess.startsWith('mock-session-') && stored.cookies.hatch_vml.startsWith('mock-vml-'), 'HttpOnly values not stored');
  assert(!('hatch_native_auth_temp' in stored.cookies), 'transient auth handshake cookie must be cleaned by backend');
  assert(stored.cookies_exp.hatch_vml === acc.vml_expires_at && stored.cookies_exp.hatch_sess === acc.sess_expires_at, 'stored expiry map must match public expiry');
  console.log('PASS: HttpOnly cookies + real expiry captured and auto-imported');

  await sleep(600);
  const leftoverLogin = (await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL()))).filter((u) => u.startsWith(base));
  console.log('login webContents left after import:', leftoverLogin.length);
  assert(leftoverLogin.length === 0, 'ephemeral login view should be closed after import');
  const del = await page.evaluate((id) => window.museDesktop.apiRequest(`/admin/accounts/${id}`, { method: 'DELETE' }), createdAccountId);
  assert(del?.ok, 'cleanup DELETE account failed');
  createdAccountId = null;
  const restored = await getAccounts(page);
  assert(restored.length === 0, 'cleanup did not restore empty account pool');
  console.log('PASS: ephemeral login view cleaned up; test account removed');

  // Wait for auto-dismiss overlay then test Cancel before mock login completes.
  await page.waitForSelector('[data-testid="page-accounts"]', { timeout: 8000 });
  await page.click('[data-testid="open-import"]');
  await page.waitForSelector('[data-testid="login-screen"]', { timeout: 15000 });
  await sleep(500);
  await page.click('[data-testid="login-cancel"]');
  const closed = await waitSnapshot(page, (s) => s.status === 'closed', 8000);
  assert(closed.status === 'closed', 'cancel did not close login import');
  await sleep(600);
  assert((await getAccounts(page)).length === 0, 'cancel must not add an account');
  const leftoverCancel = (await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL()))).filter((u) => u.startsWith(base));
  assert(leftoverCancel.length === 0, 'cancel must tear down the embedded login webContents');
  await page.waitForSelector('[data-testid="page-accounts"]', { timeout: 8000 });
  console.log('PASS: cancel login tears down ephemeral session and adds no account');
  console.log('valid-flow renderer errors:', errors.length ? errors : 'none');
  assert(errors.length === 0, 'renderer errors: ' + errors.join(' | '));
  await app.close().catch(() => {});
  validApp = null;
  await sleep(1800);
  assert(!(await portOpen(18610)), 'backend port should be released after closing test app');
  console.log('closed valid-flow Electron app / backend');

  /* ---------- invalid-cookie flow ---------- */
  const second = await launchApp('mode=invalid&delay=250');
  invalidApp = second.app;
  const page2 = second.page;
  assert((await getAccounts(page2)).length === 0, 'invalid flow expects empty account pool');
  await page2.click('[data-testid="open-import"]');
  await page2.waitForSelector('[data-testid="login-screen"]', { timeout: 15000 });
  let invalidSnap = null;
  for (let i = 0; i < 35; i++) {
    await sleep(250);
    invalidSnap = await page2.evaluate(() => window.museDesktop.getLoginSnapshot());
    if ((invalidSnap.cookieCount || 0) >= 2) break;
  }
  console.log('invalid-cookie snapshot:', JSON.stringify({ status: invalidSnap.status, cookieCount: invalidSnap.cookieCount, cookieNames: invalidSnap.cookieNames, message: invalidSnap.message }));
  assert(['opening', 'waiting'].includes(invalidSnap.status), 'non-core cookies must not trigger import, got ' + invalidSnap.status);
  assert(!(invalidSnap.cookieNames || []).includes('hatch_sess'), 'invalid mock should not expose hatch_sess');
  assert((invalidSnap.cookieNames || []).includes('hatch_vml') && (invalidSnap.cookieNames || []).includes('hatch_gw'), 'should see optional cookies waiting');
  assert((await getAccounts(page2)).length === 0, 'non-core cookies must never create an account');
  await page2.click('[data-testid="login-cancel"]');
  await waitSnapshot(page2, (s) => s.status === 'closed', 8000);
  console.log('PASS: missing hatch_sess (only hatch_vml/hatch_gw) never auto-imports');
  await second.app.close().catch(() => {});
  invalidApp = null;
  await sleep(1500);
  console.log('LOGIN IMPORT E2E PASS');
} catch (e) {
  console.error('LOGIN IMPORT E2E FAILED:', e.message || e);
  process.exitCode = 1;
} finally {
  for (const app of [validApp, invalidApp]) { if (app) await app.close().catch(() => {}); }
  // Best-effort cleanup if a test account survived a failure.
  if (createdAccountId && await portOpen(18610)) {
    try {
      const envKey = fs.readFileSync(path.join(activeBackendRoot, '.env'), 'utf8').match(/^MUSE2API_KEY=(.*)$/m)?.[1]?.trim();
      if (envKey) await fetch(`http://127.0.0.1:18610/admin/accounts/${createdAccountId}`, { method: 'DELETE', headers: { Authorization: `Bearer ${envKey}` } });
    } catch (_) {}
  }
  server.close();
  await sleep(300);
  process.exit(process.exitCode || 0);
}
