/* Temporary visual probe for the v2 canvas (isolated throw-away profile). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const outDir = path.resolve(desktopDir, '..', '.bak');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-probe-profile-'));
const env = { ...process.env, MUSE_DESKTOP_DEMO: '1', MUSE_DESKTOP_CLOSE_TO_TRAY: '0', MUSE_DESKTOP_WIDTH: '1440', MUSE_DESKTOP_HEIGHT: '900', MUSE_DESKTOP_USER_DATA: profile };
delete env.ELECTRON_RUN_AS_NODE;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let app;
try {
  app = await electron.launch({ executablePath: electronPath, args: [desktopDir], env, timeout: 120000 });
  const page = await app.firstWindow({ timeout: 60000 });
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await page.waitForSelector('[data-testid="sidebar"]', { timeout: 60000 });
  await page.evaluate(() => { localStorage.setItem('muse2api_studio_theme', 'dark'); localStorage.setItem('muse2api_studio_page', 'canvas'); localStorage.setItem('muse2api_studio_sidebar', 'expanded'); localStorage.removeItem('muse2api_canvas_v1'); });
  await page.reload();
  await page.waitForSelector('[data-testid="page-canvas"]', { timeout: 30000 });
  await sleep(1600);
  await page.mouse.move(720, 860); await sleep(300);
  await page.screenshot({ path: path.join(outDir, 'probe-v2-idle-1440.png') });
  const metrics = await page.evaluate(() => {
    const rect = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
    const stage = document.querySelector('[data-testid="canvas-stage"]'); const lib = document.querySelector('[data-testid="canvas-library"]');
    const nodes = [...document.querySelectorAll('.canvas-node')].map((el) => ({ type: el.dataset.nodeType, rect: rect(el), title: el.querySelector('.c-node-title')?.textContent }));
    const edges = [...document.querySelectorAll('[data-testid="canvas-edge"]')].map((g) => {
      const path = g.querySelector('.c-edge-line'); const a = path.getPointAtLength(0); const b = path.getPointAtLength(path.getTotalLength()); const m = path.getScreenCTM(); const p1 = new DOMPoint(a.x, a.y).matrixTransform(m); const p2 = new DOMPoint(b.x, b.y).matrixTransform(m);
      const src = document.querySelector(`.canvas-node[data-node-id="${g.dataset.fromNode}"] .c-port.out[data-port-id="${g.dataset.fromPort}"]`); const dst = document.querySelector(`.canvas-node[data-node-id="${g.dataset.toNode}"] .c-port.in[data-port-id="${g.dataset.toPort}"]`);
      const c = (el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
      return { type: g.dataset.edgeType, from: g.dataset.fromPort, to: g.dataset.toPort, start: { x: Math.round(p1.x), y: Math.round(p1.y) }, end: { x: Math.round(p2.x), y: Math.round(p2.y) }, srcPort: c(src), dstPort: c(dst) };
    });
    const ports = [...document.querySelectorAll('.canvas-node .c-port')].map((el) => ({ node: el.dataset.portNode, dir: el.dataset.portDir, id: el.dataset.portId, key: el.dataset.portKey, rect: rect(el) }));
    return { lib: rect(lib), stage: rect(stage), nodes, edges, ports, zoom: document.querySelector('[data-testid="canvas-zoom-value"]')?.textContent, shellClass: document.querySelector('[data-testid="page-canvas"]')?.className };
  });
  console.log(JSON.stringify(metrics, null, 2));
  console.log('errors', errs);
} catch (e) { console.error('PROBE FAILED', e); process.exitCode = 1; } finally { if (app) await app.close().catch(() => {}); await sleep(700); try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {} process.exit(process.exitCode || 0); }
