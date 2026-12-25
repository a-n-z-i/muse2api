/* End-to-end smoke test: launch the real Electron app (no demo), let it spawn the project venv backend,
 * assert API + pages + self-hosted update check, then verify the owned backend is shut down on exit.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const outDir = path.resolve(desktopDir, '..', 'docs', 'design', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });

const env = { ...process.env, MUSE_DESKTOP_CLOSE_TO_TRAY: '0', MUSE_DESKTOP_WIDTH: '1440', MUSE_DESKTOP_HEIGHT: '900' };
delete env.MUSE_DESKTOP_DEMO; delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ executablePath: electronPath, args: [desktopDir], env, timeout: 120000 });
const errors = [];
let exitCode = 0;
try {
  const page = await app.firstWindow({ timeout: 60000 });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60000 });
  if (!(await page.locator('[data-testid="page-overview"]').count())) await page.click('[data-testid="nav-overview"]');
  await page.waitForSelector('[data-testid="page-overview"]', { timeout: 30000 });
  await page.waitForTimeout(1200);
  await page.evaluate(() => localStorage.removeItem('muse2api_canvas_v1'));
  const info = await page.evaluate(() => window.museDesktop.getInfo());
  console.log('info:', JSON.stringify({ backendState: info.backendState, owned: info.backendOwned, base: info.backendBase, repo: info.repo?.slug, appVersion: info.appVersion, electron: info.electron }));
  if (info.backendState !== 'running' || !info.backendOwned) throw new Error('Electron did not spawn/own the backend');
  if (info.repo?.slug !== 'PLFENG/muse2api') throw new Error('Unexpected update source');
  const pillText = (await page.textContent('[data-testid="backend-pill"]'))?.trim();
  console.log('titlebar backend pill:', pillText);
  if (!pillText?.includes('后端在线')) throw new Error('Titlebar is not online');
  if (await page.locator('[data-testid="page-overview"]').count() !== 1) throw new Error('Overview missing');
  await page.screenshot({ path: path.join(outDir, 'real-01-overview-empty-1440.png') });
  console.log('captured real overview empty state');

  // Page smoke: every route must render against real empty backend without page errors.
  const pages = [['accounts', 'page-accounts', 'real-02-accounts-empty.png'], ['tasks', 'page-tasks', 'real-03-tasks-empty.png'], ['media', 'page-media', 'real-04-media-empty.png'], ['canvas', 'page-canvas', 'real-05-canvas.png'], ['integration', 'page-integration', 'real-06-integration.png'], ['settings', 'page-settings', 'real-07-settings.png']];
  for (const [key, testid, shot] of pages) {
    await page.click(`[data-testid="nav-${key}"]`);
    await page.waitForSelector(`[data-testid="${testid}"]`, { timeout: 15000 });
    await page.waitForTimeout(key === 'settings' ? 3600 : 900);
    if (shot) await page.screenshot({ path: path.join(outDir, shot) });
    console.log('rendered', key);
  }

  // Self-hosted fork update check through the real backend + gh-free git ls-remote transport.
  const update = await page.evaluate(() => window.museDesktop.apiRequest('/admin/update/check?force=true'));
  const u = update?.data;
  console.log('update check:', JSON.stringify({ http: update?.status, repo: u?.repo_url, branch: u?.repo_ref, local: u?.local_version, localSha: u?.local_sha, remote: u?.remote_version, remoteSha: u?.remote_sha, hasUpdate: u?.has_update, upToDate: u?.up_to_date, localDirty: u?.local_dirty, error: u?.check_error }));
  if (!update?.ok) throw new Error('update check HTTP failed: ' + JSON.stringify(update).slice(0, 300));
  if (u?.repo_url !== 'https://github.com/PLFENG/muse2api') throw new Error('update source is not the user fork');
  if (u?.check_error) throw new Error('update check error: ' + u.check_error);
  if (!/^[0-9a-f]{7}$/.test(u?.remote_sha || '')) throw new Error('remote sha missing');
  if (u?.local_dirty !== true) console.log('note: working tree not dirty? ', u?.local_dirty);

  // Blocked surface must be gone.
  const push = await page.evaluate(() => window.museDesktop.apiRequest('/admin/repo/push', { method: 'POST', body: { message: 'x' } }));
  console.log('removed /admin/repo/push -> HTTP', push?.status);
  if (push?.status !== 404 && push?.status !== 405) throw new Error('push route still exists');
  const blocked = await page.evaluate(() => window.museDesktop.apiRequest('https://example.com/steal'));
  console.log('IPC allowlist blocks external path:', blocked?.error || blocked?.status);
  if (blocked?.ok !== false) throw new Error('IPC allowlist did not block external path');
  const leak = await page.evaluate(() => window.museDesktop.apiRequest('/admin/accounts/../../etc'));
  if (leak?.ok !== false) console.log('note: traversal path returned', leak?.status);

  const logs = await page.evaluate(() => window.museDesktop.getInfo().then((i) => i.backendLogPath));
  console.log('backend log:', logs);
  console.log('renderer errors:', errors.length ? errors : 'none');
  if (errors.length) exitCode = 2;
} catch (err) {
  console.error('SMOKE FAILED:', err.message || err);
  exitCode = 1;
} finally {
  await app.close().catch(() => {});
}
await new Promise((r) => setTimeout(r, 1800));
const net = await import('node:net');
const portFree = await new Promise((resolve) => {
  const s = net.connect({ host: '127.0.0.1', port: 18610 });
  s.once('connect', () => { s.destroy(); resolve(false); });
  s.once('error', () => resolve(true));
  setTimeout(() => { s.destroy(); resolve(true); }, 1200);
});
console.log('owned backend stopped after app exit (port 18610 free):', portFree);
if (!portFree) { exitCode = 1; }
process.exit(exitCode);
