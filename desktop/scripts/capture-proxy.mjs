/* Capture the real Settings → global user proxy panel (uses project .env as-is; no fixture writes). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const projectRoot = path.resolve(desktopDir, '..');
const out = path.join(projectRoot, 'docs', 'design', 'screenshots', 'proxy-01-global-proxy-settings.png');
const envText = fs.readFileSync(path.join(projectRoot, '.env'), 'utf8');
const m = envText.match(/^MUSE2API_USER_PROXY=(.*)$/m);
const want = m ? m[1].trim().replace(/^['"]|['"]$/g, '') : '';
if (!want) { console.error('MUSE2API_USER_PROXY is empty in .env'); process.exit(1); }
const env = { ...process.env, MUSE_DESKTOP_CLOSE_TO_TRAY: '0' };
delete env.MUSE_DESKTOP_DEMO;
let app;
try {
  app = await electron.launch({ executablePath: electronPath, args: [desktopDir], env, timeout: 120000 });
  const page = await app.firstWindow({ timeout: 60000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60000 });
  await page.click('[data-testid="nav-settings"]');
  await page.waitForSelector('[data-testid="page-settings"]', { timeout: 20000 });
  await page.waitForSelector('[data-testid="proxy-server"]', { timeout: 10000 });
  await page.waitForFunction((val) => document.querySelector('[data-testid="proxy-server"]')?.value === val, want, { timeout: 10000 });
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid="proxy-server"]');
    if (!el) return false;
    const panel = el.closest('.fui-Card, .panel, section, [class*="panel"]') || el.parentElement?.parentElement?.parentElement?.parentElement;
    return document.body.innerText.includes('全局代理已启用');
  }, { timeout: 15000 });
  await page.locator('[data-testid="page-settings"]').scrollIntoViewIfNeeded();
  await page.evaluate(() => { const main = document.querySelector('.content-scroll'); if (main) main.scrollTop = 0; });
  await page.mouse.move(800, 880);
  await page.waitForTimeout(1800);
  const proxy = await page.evaluate(() => window.museDesktop.apiRequest('/admin/proxy'));
  console.log('settings proxy state:', JSON.stringify(proxy.data || proxy));
  if (!proxy?.ok || !proxy.data?.enabled || proxy.data.server !== want) throw new Error('proxy panel state mismatch');
  await page.screenshot({ path: out });
  console.log('captured', out, '| renderer errors:', errors.length ? errors : 'none');
  await app.close();
  app = null;
  if (errors.length) process.exitCode = 1;
} catch (e) {
  console.error('capture proxy failed:', e.message || e);
  process.exitCode = 1;
} finally {
  if (app) await app.close().catch(() => {});
  setTimeout(() => process.exit(process.exitCode || 0), 500);
}
