/* Canvas zoom clarity probe: captures the same real Electron canvas at identical zoom levels
 * twice — first with the old `will-change: transform` promotion injected back (before), then
 * with the shipped stylesheet untouched (after). Output goes to docs/design/evidence/zoom
 * (override with ZOOM_OUT). Uses a throw-away demo profile; never touches real user data. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const out = process.env.ZOOM_OUT || path.join(desktopDir, '..', 'docs', 'design', 'evidence', 'zoom');
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-zoom-probe-'));
let app;
try {
  const env = { ...process.env, MUSE_DESKTOP_USER_DATA: profileDir, MUSE_DESKTOP_DEMO: '1', MUSE_DESKTOP_WIDTH: '1440', MUSE_DESKTOP_HEIGHT: '900', MUSE_DESKTOP_CLOSE_TO_TRAY: '0' };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: electronPath, args: [desktopDir], env, timeout: 90000 });
  const page = await app.firstWindow({ timeout: 60000 });
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60000 });
  await page.evaluate(() => {
    localStorage.setItem('muse2api_studio_theme', 'dark');
    localStorage.setItem('muse2api_studio_page', 'canvas');
    localStorage.setItem('muse2api_studio_sidebar', 'expanded');
    localStorage.removeItem('muse2api_canvas_v1');
  });
  await page.reload();
  await page.waitForSelector('[data-testid="page-canvas"] .canvas-node[data-node-type="image"]', { timeout: 30000 });
  await sleep(1600);

  // Steps are deterministic from the 100% reset button: out 1/2/3… or in 1/2/3…
  const steps = [['out', 1], ['out', 3], ['in', 1], ['in', 3], ['in', 5]];
  async function setZoom(dir, count) {
    await page.click('[data-testid="canvas-zoom-value"]');
    await sleep(180);
    for (let i = 0; i < count; i++) { await page.click(`[data-testid="canvas-zoom-${dir}"]`); await sleep(100); }
    await sleep(550);
  }
  async function capture(mode, dir, count) {
    await setZoom(dir, count);
    await page.mouse.move(250, 860);
    await sleep(320);
    const info = await page.evaluate(() => {
      const w = document.querySelector('.canvas-world'); const cs = getComputedStyle(w);
      const rect = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) }; };
      return { zoom: document.querySelector('[data-testid="canvas-zoom-value"]').textContent, willChange: cs.willChange, transform: cs.transform, imageRect: rect('.canvas-node[data-node-type="image"]'), promptRect: rect('.canvas-node[data-node-type="prompt"]') };
    });
    const file = path.join(out, `${mode}-${info.zoom.replace('%', 'pct')}.png`);
    await page.screenshot({ path: file });
    console.log(JSON.stringify({ mode, ...info, file }));
  }

  // "before": emulate the previous stylesheet on the same running app, so only this property differs.
  const oldLayer = await page.addStyleTag({ content: '.canvas-world{will-change:transform !important}' });
  for (const [dir, count] of steps) await capture('before', dir, count);
  await oldLayer.evaluate((el) => el.remove());
  await sleep(700);
  for (const [dir, count] of steps) await capture('after', dir, count);
} finally {
  if (app) await app.close().catch(() => {});
  try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
}
