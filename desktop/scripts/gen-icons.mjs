/* Generate app/tray/taskbar raster assets from SVG paths.
 * Brand glyph: custom SVG path (same geometry as src/components/BrandMark.tsx)
 * Taskbar/tray action icons: Lucide icons (ISC) tinted, never hand-redrawn bitmaps.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import pngToIco from 'png-to-ico';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopDir = path.resolve(__dirname, '..');
const assets = path.join(desktopDir, 'electron', 'assets');
fs.mkdirSync(assets, { recursive: true });

const markSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <defs>
    <linearGradient id="bg" x1="6" y1="2" x2="58" y2="62" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#7c8cff"/><stop offset="0.52" stop-color="#5868ea"/><stop offset="1" stop-color="#33cdea"/>
    </linearGradient>
    <linearGradient id="sheen" x1="32" y1="3" x2="32" y2="40" gradientUnits="userSpaceOnUse">
      <stop stop-color="#ffffff" stop-opacity="0.30"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <rect x="3" y="3" width="58" height="58" rx="16" fill="url(#bg)"/>
  <rect x="3" y="3" width="58" height="58" rx="16" fill="url(#sheen)"/>
  <rect x="3.8" y="3.8" width="56.4" height="56.4" rx="15.2" fill="none" stroke="#ffffff" stroke-opacity="0.26" stroke-width="1.6"/>
  <path d="M14.5 42V22.8c0-2.1 2.6-3.1 4.1-1.6L32 34.6l13.4-13.4c1.5-1.5 4.1-.5 4.1 1.6V42" fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="47.4" cy="12.2" r="4.1" fill="#dffbff"/>
</svg>`;
fs.writeFileSync(path.join(assets, 'mark.svg'), markSvg, 'utf8');

async function markPng(size) {
  return sharp(Buffer.from(markSvg)).resize(size, size).png().toBuffer();
}

const icoSizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
const icoPngs = await Promise.all(icoSizes.map(markPng));
fs.writeFileSync(path.join(assets, 'icon.ico'), await pngToIco(icoPngs));
fs.writeFileSync(path.join(assets, 'tray.ico'), await pngToIco(await Promise.all([16, 20, 24, 32, 40, 48, 64].map(markPng))));
fs.writeFileSync(path.join(assets, 'icon.png'), await markPng(512));
fs.writeFileSync(path.join(assets, 'tray-32.png'), await markPng(32));
fs.writeFileSync(path.join(assets, 'tray-16.png'), await markPng(16));

const lucideDir = path.join(desktopDir, 'node_modules', 'lucide-static', 'icons');
async function renderLucide(name, outFile, size, color = '#e8eeff') {
  let svg = fs.readFileSync(path.join(lucideDir, name + '.svg'), 'utf8');
  svg = svg.replace(/<!--[\s\S]*?-->/g, '').replaceAll('currentColor', color);
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(path.join(assets, outFile));
}

// Windows taskbar thumbnail toolbar (16 px) — white glyphs for dark taskbar.
await renderLucide('layout-dashboard', 'taskbar-dashboard.png', 32, '#eef3ff');
await renderLucide('refresh-cw', 'taskbar-refresh.png', 32, '#eef3ff');
await renderLucide('minimize-2', 'taskbar-hide.png', 32, '#eef3ff');

// Tray context menu icons (native menu will scale as needed).
await renderLucide('layout-dashboard', 'tray-dashboard.png', 20, '#dbe6ff');
await renderLucide('list-checks', 'tray-tasks.png', 20, '#dbe6ff');
await renderLucide('users', 'tray-accounts.png', 20, '#dbe6ff');
await renderLucide('refresh-cw', 'tray-refresh.png', 20, '#dbe6ff');
await renderLucide('power', 'tray-power.png', 20, '#ffb3be');

// Taskbar overlay badge: small gradient disc with a white Lucide bolt path.
const zapSvg = fs.readFileSync(path.join(lucideDir, 'zap.svg'), 'utf8');
const inner = zapSvg.replace(/<!--[\s\S]*?-->/g, '').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
  .replaceAll('currentColor', '#ffffff').replace(/width="24"|height="24"/g, 'width="16" height="16"');
const overlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <defs><linearGradient id="o" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse"><stop stop-color="#7c8cff"/><stop offset="1" stop-color="#36cdea"/></linearGradient></defs>
  <circle cx="32" cy="32" r="29" fill="url(#o)" stroke="#ffffff" stroke-opacity="0.7" stroke-width="3"/>
  <g transform="translate(16 16) scale(1.3333)">${inner}</g>
</svg>`;
fs.writeFileSync(path.join(assets, 'overlay.png'), await sharp(Buffer.from(overlaySvg)).resize(48, 48).png().toBuffer());

console.log('Generated icon assets in', assets);
for (const f of fs.readdirSync(assets).sort()) console.log(' ', f, fs.statSync(path.join(assets, f)).size, 'bytes');
