/* UI regression for the account-row "更多操作" menu (offline demo mode, no backend).
 * Verifies the menu is portalled outside the clipped table card, stays fully within the viewport
 * (including on the last row / minimum window height), exposes keepalive + delete, and delete wires
 * to the confirm dialog without deleting in demo mode.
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + msg); }

const env = {
  ...process.env, MUSE_DESKTOP_DEMO: '1', MUSE_DESKTOP_CLOSE_TO_TRAY: '0',
  MUSE_DESKTOP_WIDTH: '1440', MUSE_DESKTOP_HEIGHT: '900',
};
let app = null;
try {
  app = await electron.launch({ executablePath: electronPath, args: [desktopDir], env, timeout: 90000 });
  const page = await app.firstWindow({ timeout: 60000 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60000 });
  await page.evaluate(() => {
    localStorage.setItem('muse2api_studio_theme', 'dark');
    localStorage.setItem('muse2api_studio_page', 'accounts');
    localStorage.setItem('muse2api_studio_sidebar', 'expanded');
  });
  await page.reload();
  await page.waitForSelector('[data-testid="page-accounts"]', { timeout: 20000 });
  await page.waitForSelector('[data-testid="account-row"]', { timeout: 15000 });
  await sleep(700);

  async function checkMenu(tag, takeShot) {
    const rows = page.locator('[data-testid="account-row"]');
    const count = await rows.count();
    assert(count >= 3, 'demo accounts missing');
    const last = rows.nth(count - 1);
    await last.scrollIntoViewIfNeeded();
    await sleep(250);
    await last.locator('[data-testid="account-more"]').click();
    await page.waitForSelector('[role="menu"]', { timeout: 5000 });
    await sleep(350);
    const info = await page.evaluate(() => {
      const menu = document.querySelector('[role="menu"]');
      const pop = menu.closest('.fui-MenuPopover') || menu;
      const r = pop.getBoundingClientRect();
      const card = document.querySelector('.table-card');
      const cr = card.getBoundingClientRect();
      const items = [...menu.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent.trim());
      return {
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom), right: Math.round(r.right) },
        viewport: { w: innerWidth, h: innerHeight }, card: { top: Math.round(cr.top), bottom: Math.round(cr.bottom), right: Math.round(cr.right) },
        insideViewport: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5,
        outsideCard: !card.contains(menu) && !card.contains(pop),
        items,
        zIndex: getComputedStyle(pop).zIndex,
      };
    });
    console.log(tag, JSON.stringify(info));
    assert(info.insideViewport, tag + ': menu is outside viewport / clipped');
    assert(info.outsideCard, tag + ': menu is still inside clipped table-card DOM');
    assert(info.items.includes('立即保活会话') && info.items.includes('删除账号'), tag + ': missing menu actions: ' + info.items.join(','));
    if (takeShot) {
      const p = path.join(outDir, takeShot);
      await page.screenshot({ path: p });
      console.log(tag, 'captured', p);
    }
    return info;
  }

  const wide = await checkMenu('wide-1440x900:', '13-account-menu-dark-1440.png');
  // Delete item should open the existing confirm dialog; cancel it.
  await page.locator('[data-testid="account-delete"]').click();
  await page.waitForSelector('[role="dialog"]', { timeout: 6000 });
  const dialogText = await page.locator('[role="dialog"]').innerText();
  assert(dialogText.includes('删除账号') && dialogText.includes('确认删除'), 'delete menu item did not open confirm dialog: ' + dialogText.slice(0, 160));
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await sleep(450);
  assert((await page.locator('[role="dialog"]').count()) === 0, 'confirm dialog did not close after cancel');
  console.log('delete menu item -> confirm dialog -> cancel: PASS');

  // Keepalive item should be clickable and close the menu (demo bridge answers locally).
  const rows = page.locator('[data-testid="account-row"]');
  const last = rows.nth((await rows.count()) - 1);
  await last.locator('[data-testid="account-more"]').click();
  await page.waitForSelector('[role="menu"]', { timeout: 5000 });
  await page.locator('[data-testid="account-keepalive"]').click();
  await sleep(500);
  assert((await page.locator('[role="menu"]').count()) === 0, 'menu should close after choosing keepalive');
  console.log('keepalive menu item click closes menu: PASS');

  // Minimum supported window: last-row menu must still be fully visible (flip/collision handling).
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.setContentSize(1120, 700); });
  await sleep(800);
  const narrow = await checkMenu('narrow-1120x700:', '14-account-menu-dark-1120.png');
  await page.keyboard.press('Escape');
  await sleep(250);
  assert((await page.locator('[role="menu"]').count()) === 0, 'Escape should close menu');
  console.log('renderer errors:', errors.length ? errors : 'none');
  assert(errors.length === 0, 'renderer errors: ' + errors.join(' | '));
  console.log('ACCOUNT MENU UI PASS', JSON.stringify({ wide: wide.rect, narrow: narrow.rect }));
  await app.close();
  app = null;
} catch (e) {
  console.error('ACCOUNT MENU UI FAILED:', e.message || e);
  process.exitCode = 1;
} finally {
  if (app) await app.close().catch(() => {});
  setTimeout(() => process.exit(process.exitCode || 0), 500);
}
