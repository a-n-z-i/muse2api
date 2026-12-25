/* Demo-only poster artwork for `npm run demo` / screenshots. Not loaded by the real app. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(__dirname, '..', 'public', 'demo');
fs.mkdirSync(out, { recursive: true });

const posters = [
  { id: 1, c: ['#0b1020', '#1d2f6e', '#51d6f0', '#b28dff'], aura: '#6ee7ff', title: 'AURORA / GLASS' },
  { id: 2, c: ['#0a1026', '#1b2fa0', '#4f7cff', '#45e0d0'], aura: '#7c9cff', title: 'SILK / FLOW' },
  { id: 3, c: ['#2a1020', '#7a2d4b', '#ff9a5c', '#ffd37a'], aura: '#ffb066', title: 'DUNE / SUNSET' },
  { id: 4, c: ['#071918', '#174c4b', '#46a99b', '#b6e3c9'], aura: '#86e0cf', title: 'CELADON / TEA' },
  { id: 5, c: ['#10141d', '#303b50', '#9fb2cf', '#f1f5ff'], aura: '#d8e4ff', title: 'STEEL / STUDIO' },
  { id: 6, c: ['#130a2a', '#3e1a7a', '#a463ff', '#ff8bd8'], aura: '#e2a8ff', title: 'NEBULA / CUBE' },
];

posters.forEach((p, i) => {
  const [c0, c1, c2, c3] = p.c;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="600" viewBox="0 0 960 600">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="960" y2="600" gradientUnits="userSpaceOnUse"><stop stop-color="${c0}"/><stop offset="0.55" stop-color="${c1}"/><stop offset="1" stop-color="${c0}"/></linearGradient>
    <radialGradient id="glow1" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(${620 + i * 18} ${120 + (i % 3) * 36}) rotate(122) scale(420 330)"><stop stop-color="${c2}" stop-opacity="0.9"/><stop offset="0.45" stop-color="${p.aura}" stop-opacity="0.3"/><stop offset="1" stop-color="${c2}" stop-opacity="0"/></radialGradient>
    <radialGradient id="glow2" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(${180 + (i % 4) * 50} ${470 - (i % 2) * 60}) rotate(-35) scale(360 260)"><stop stop-color="${c3}" stop-opacity="0.62"/><stop offset="1" stop-color="${c3}" stop-opacity="0"/></radialGradient>
    <linearGradient id="orb" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffffff" stop-opacity="0.85"/><stop offset="0.28" stop-color="${c2}" stop-opacity="0.9"/><stop offset="0.72" stop-color="${c1}" stop-opacity="0.65"/><stop offset="1" stop-color="${c3}" stop-opacity="0.8"/></linearGradient>
    <linearGradient id="line" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffffff" stop-opacity="0.3"/><stop offset="0.5" stop-color="${c3}" stop-opacity="0.85"/><stop offset="1" stop-color="${c2}" stop-opacity="0.25"/></linearGradient>
    <filter id="blur"><feGaussianBlur stdDeviation="28"/></filter>
    <pattern id="grid" width="48" height="48" patternUnits="userSpaceOnUse"><path d="M48 0H0V48" fill="none" stroke="#ffffff" stroke-opacity="0.035"/></pattern>
  </defs>
  <rect width="960" height="600" fill="url(#bg)"/>
  <rect width="960" height="600" fill="url(#grid)"/>
  <rect width="960" height="600" fill="url(#glow1)"/>
  <rect width="960" height="600" fill="url(#glow2)"/>
  <g filter="url(#blur)" opacity="0.65"><ellipse cx="${640 - i * 30}" cy="${330 + (i % 2) * 40}" rx="170" ry="170" fill="${c2}" opacity="0.44"/><ellipse cx="${280 + i * 26}" cy="${200 + i * 14}" rx="150" ry="90" fill="${c1}" opacity="0.8"/></g>
  <g transform="translate(${560 - i * 16} ${112 + (i % 3) * 22}) rotate(${-16 + i * 5} 150 180)">
    <rect x="45" y="65" width="220" height="270" rx="56" fill="#050914" opacity="0.28"/>
    <rect x="34" y="34" width="220" height="270" rx="52" fill="url(#orb)" opacity="0.92"/>
    <rect x="34" y="34" width="220" height="270" rx="52" fill="none" stroke="#ffffff" stroke-opacity="0.5" stroke-width="2"/>
    <path d="M76 88c54-42 120-48 168-18" fill="none" stroke="#ffffff" stroke-opacity="0.75" stroke-width="6" stroke-linecap="round"/>
    <circle cx="94" cy="94" r="17" fill="#ffffff" opacity="0.72"/>
  </g>
  <g transform="translate(${140 + i * 18} ${330 - (i % 2) * 50}) rotate(${-22 + i * 9} 140 80)">
    <path d="M0 96C80 4 182-8 280 40c-66 18-146 66-202 136C38 210 12 166 0 96Z" fill="${c3}" opacity="0.16"/>
    <path d="M0 96C80 4 182-8 280 40" fill="none" stroke="url(#line)" stroke-width="5" stroke-linecap="round"/>
    <path d="M32 142c76-72 160-92 230-78" fill="none" stroke="${p.aura}" stroke-opacity="0.6" stroke-width="2" stroke-linecap="round"/>
    <path d="M68 184c62-58 134-80 198-84" fill="none" stroke="#ffffff" stroke-opacity="0.3" stroke-width="1.5" stroke-linecap="round"/>
  </g>
  <g opacity="0.78"><path d="M${720 + i * 8} ${470 - i * 12}l12-22 12 22-12 22Z" fill="${c3}" opacity="0.72"/><circle cx="${208 + i * 44}" cy="${112 + (i % 3) * 22}" r="3.5" fill="#fff" opacity="0.8"/><circle cx="${250 + i * 30}" cy="${88 + (i % 2) * 34}" r="2" fill="#fff" opacity="0.55"/><circle cx="${652 - i * 22}" cy="${476 - (i % 2) * 30}" r="2.4" fill="#fff" opacity="0.6"/></g>
  <text x="54" y="70" font-family="Segoe UI, Arial, sans-serif" font-size="15" font-weight="600" letter-spacing="5" fill="#ffffff" opacity="0.68">MUSE IMAGE 2 · DEMO</text>
  <text x="54" y="546" font-family="Segoe UI Variable Display, Segoe UI, Arial, sans-serif" font-size="34" font-weight="700" letter-spacing="1.2" fill="#ffffff">${p.title}</text>
  <text x="56" y="572" font-family="Segoe UI, Arial, sans-serif" font-size="13" letter-spacing="1.6" fill="#ffffff" opacity="0.58">LOCAL STUDIO PREVIEW — NOT A REAL GENERATION</text>
</svg>`;
  fs.writeFileSync(path.join(out, `poster-${p.id}.svg`), svg, 'utf8');
});
console.log('Wrote', posters.length, 'demo posters to', out);
