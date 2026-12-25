/* Lifecycle smoke: default close-to-tray, backend restart, API key rotation re-auth, quit cleanup. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env, MUSE_DESKTOP_WIDTH: '1280', MUSE_DESKTOP_HEIGHT: '820' };
delete env.MUSE_DESKTOP_DEMO;
delete env.MUSE_DESKTOP_CLOSE_TO_TRAY;
const net = await import('node:net');
const portOpen = () => new Promise((resolve) => { const s = net.connect({ host: '127.0.0.1', port: 18610 }); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); setTimeout(() => { s.destroy(); resolve(false); }, 700); });

let app;
let failed = null;
try {
  app = await electron.launch({ executablePath: electronPath, args: [desktopDir], env, timeout: 120000 });
  const page = await app.firstWindow({ timeout: 60000 });
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60000 });
  const info = await page.evaluate(() => window.museDesktop.getInfo());
  console.log('start:', JSON.stringify({ state: info.backendState, owned: info.backendOwned, closeToTray: info.closeToTray }));
  if (!info.backendOwned || info.backendState !== 'running') throw new Error('backend not owned/running');
  if (!info.closeToTray) throw new Error('close-to-tray not enabled by default');

  // 1. Close button hides window to tray, keeps app + backend alive.
  await page.evaluate(() => window.museDesktop.windowControls.close());
  await page.waitForTimeout(800);
  const vis = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));
  const stillOpen = await portOpen();
  console.log('after titlebar close: windows visible =', JSON.stringify(vis), 'backend port open =', stillOpen);
  if (vis.some(Boolean)) throw new Error('window did not hide to tray');
  if (!stillOpen) throw new Error('backend stopped when hiding to tray');
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.show(); w.focus(); });
  await page.waitForTimeout(500);

  // 2. Restart the owned backend via IPC.
  const restarted = await page.evaluate(() => window.museDesktop.restartBackend());
  console.log('restartBackend:', JSON.stringify({ state: restarted.state, owned: restarted.owned, error: restarted.error }));
  if (restarted.state !== 'running' || !restarted.owned) throw new Error('backend restart failed');
  const h = await page.evaluate(() => window.museDesktop.apiRequest('/healthz'));
  if (!h?.ok) throw new Error('health failed after restart');

  // 3. Rotate API key; main process must re-read .env after the 401 and succeed.
  const oldKey = (await page.evaluate(() => window.museDesktop.apiRequest('/admin/apikey')))?.data?.api_key;
  const rot = await page.evaluate(() => window.museDesktop.apiRequest('/admin/apikey/rotate', { method: 'POST', body: {} }));
  console.log('rotate HTTP:', rot?.status, 'changed:', Boolean(rot?.data?.api_key && rot.data.api_key !== oldKey));
  if (!rot?.ok || !rot.data?.api_key || rot.data.api_key === oldKey) throw new Error('key rotation failed');
  const after = await page.evaluate(() => window.museDesktop.apiRequest('/admin/status'));
  console.log('admin/status with rotated key -> HTTP', after?.status);
  if (!after?.ok) throw new Error('main process did not recover with rotated key');
  const stale = await page.evaluate((oldKey) => fetch ? null : null, oldKey); // noop (fetch not exposed in renderer CSP anyway)

  // 4. Real quit from renderer (tray menu calls the same app.quit()).
  if (await portOpen() !== true) throw new Error('backend unexpectedly down before quit');
  const closed = app.waitForEvent('close', { timeout: 20000 }).catch(() => null);
  await page.evaluate(() => window.museDesktop.quitApp());
  await closed;
  app = null;
  await new Promise((r) => setTimeout(r, 1600));
  const free = !(await portOpen());
  console.log('after quit: owned backend stopped =', free);
  if (!free) throw new Error('owned backend still running after quit');
  console.log('LIFECYCLE PASS');
} catch (e) {
  failed = e;
  console.error('LIFECYCLE FAILED:', e.message || e);
} finally {
  if (app) await app.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
