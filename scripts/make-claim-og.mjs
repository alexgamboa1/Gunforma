// make-claim-og.mjs — renders og-claim.png, the link-preview card for the two
// claim pages (gunforma-claim.html, gunforma-creator.html).
//
//   node scripts/make-claim-og.mjs        (after npm ci)
//
// Generic on purpose: the Gunforma logo on black and two lines of text. No
// build photo, no build name, no handle — a claim link goes out BEFORE the
// build is public, and a preview card is fetched and cached by whatever app
// the DM is sent in. Same renderer and font as the Gun Guide share card
// (guide-og.mjs): @resvg/resvg-wasm with Barlow Condensed, no system fonts.
// Run it again only if the wording or the logo changes; the PNG is committed.
import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initWasm, Resvg } from '@resvg/resvg-wasm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const W = 1200, H = 630;

const [wasm, bold, medium, logo] = await Promise.all([
  readFile(join(ROOT, 'node_modules/@resvg/resvg-wasm/index_bg.wasm')),
  readFile(join(ROOT, 'brand/fonts/BarlowCondensed-Bold.ttf')),
  readFile(join(ROOT, 'brand/fonts/BarlowCondensed-Medium.ttf')),
  readFile(join(ROOT, 'assets/gunforma-logo.png')),
]);
await initWasm(wasm);

// The logo is 1496x211; drawn 560 wide keeps its ratio (79 tall).
const LOGO_W = 560, LOGO_H = Math.round(560 * 211 / 1496);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#0e0f11"/>
  <rect x="0" y="${H - 10}" width="${W}" height="10" fill="#4a9edd"/>
  <image x="${(W - LOGO_W) / 2}" y="150" width="${LOGO_W}" height="${LOGO_H}"
         xlink:href="data:image/png;base64,${logo.toString('base64')}"/>
  <text x="${W / 2}" y="352" text-anchor="middle" font-family="Barlow Condensed" font-weight="700"
        font-size="76" fill="#f2efe8">Your Gunforma build page is ready</text>
  <text x="${W / 2}" y="432" text-anchor="middle" font-family="Barlow Condensed" font-weight="500"
        font-size="48" fill="#b8b4ab">Claim it in 30 seconds.</text>
</svg>`;

const png = new Resvg(svg, {
  font: { fontBuffers: [new Uint8Array(bold), new Uint8Array(medium)], loadSystemFonts: false, defaultFontFamily: 'Barlow Condensed' },
  fitTo: { mode: 'original' },
}).render();
if (png.width !== W || png.height !== H) throw new Error(`rendered ${png.width}x${png.height}, expected ${W}x${H}`);
const out = join(ROOT, 'assets/og-claim.png');
await writeFile(out, png.asPng());
console.log('wrote', out, `${W}x${H}`);
