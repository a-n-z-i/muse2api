/* Launch the real Electron app in offline demo mode with Playwright and capture design screens.
 * Usage: node scripts/capture.mjs [outputDir]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const outDir = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(desktopDir, '..', 'docs', 'design', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });

const env = {
  ...process.env,
  MUSE_DESKTOP_DEMO: '1',
  MUSE_DESKTOP_CLOSE_TO_TRAY: '1',
  MUSE_DESKTOP_WIDTH: '1440',
  MUSE_DESKTOP_HEIGHT: '900',
  ELECTRON_ENABLE_LOGGING: process.env.ELECTRON_ENABLE_LOGGING || '0',
};
delete env.ELECTRON_RUN_AS_NODE;

const app = await electron.launch({ executablePath: electronPath, args: [desktopDir], env, timeout: 90000 });
const errors = [];
try {
  const page = await app.firstWindow({ timeout: 60000 });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60000 });
  await page.evaluate(() => {
    localStorage.setItem('muse2api_studio_theme', 'dark');
    localStorage.setItem('muse2api_studio_page', 'overview');
    localStorage.setItem('muse2api_studio_sidebar', 'expanded');
    localStorage.removeItem('muse2api_canvas_v1');
  });
  await page.reload();
  await page.waitForSelector('[data-testid="page-overview"]', { timeout: 30000 });
  await page.waitForTimeout(900);
  const size = await page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio }));
  console.log('window content size', size);

  const shot = async (name) => {
    await page.mouse.move(820, 520);
    const p = path.join(outDir, name);
    await page.screenshot({ path: p });
    console.log('captured', p);
  };
  const nav = async (key, testid) => {
    await page.click(`[data-testid="nav-${key}"]`);
    await page.waitForSelector(`[data-testid="${testid}"]`, { timeout: 15000 });
    await page.waitForTimeout(650);
  };

  await shot('01-overview-dark-1440.png');

  await nav('accounts', 'page-accounts');
  await shot('02-accounts-dark-1440.png');
  await page.click('[data-testid="open-manual-import"]');
  await page.waitForTimeout(500);
  await shot('03-import-dialog-dark-1440.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await nav('tasks', 'page-tasks');
  await shot('04-tasks-dark-1440.png');
  await page.click('[data-testid="task-row"] button[aria-label="查看任务详情"]');
  await page.waitForTimeout(650);
  await shot('05-task-detail-dark-1440.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await nav('media', 'page-media');
  await shot('06-media-dark-1440.png');
  await page.click('[data-testid="media-card"]');
  await page.waitForTimeout(700);
  await shot('07-media-preview-dark-1440.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  await nav('canvas', 'page-canvas');
  await page.waitForTimeout(900);
  await shot('08-canvas-dark-1440.png');

  await nav('integration', 'page-integration');
  await shot('09-integration-dark-1440.png');

  await nav('settings', 'page-settings');
  await page.waitForTimeout(800);
  await shot('10-settings-dark-1440.png');

  // Light theme overview snapshot.
  await nav('overview', 'page-overview');
  await page.click('button[aria-label="切换主题"]');
  await page.mouse.move(820, 520);
  await page.waitForTimeout(900);
  await shot('11-overview-light-1440.png');
  await page.click('button[aria-label="切换主题"]');
  await page.waitForTimeout(500);

  // Narrower desktop width (responsive breakpoint).
  await app.evaluate(async ({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setSize(1120, 780); });
  await page.waitForTimeout(900);
  await shot('12-overview-dark-1120.png');

  console.log('errors:', errors.length ? errors : 'none');
  if (errors.length) process.exitCode = 2;
} finally {
  await app.close().catch(() => {});
}
