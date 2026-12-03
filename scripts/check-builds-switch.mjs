// check-builds-switch — the Community Builds / Build Templates switch is
// one component in two pages, and the two copies must not drift.
//
// gunforma-builds.html and build-templates.html each carry the segmented
// control above their page title: the same markup (two plain <a> links,
// each page its own URL) and the same CSS block between
// /* BUILDS SWITCH … */ and /* /BUILDS SWITCH */. There is no shared
// header without a build step (CLAUDE.md, "The nav exists in 16 places"),
// so — like check-nav — a guard holds the copies to one shape instead:
//
//   - the CSS block is byte-identical in both pages;
//   - the markup is byte-identical once aria-current is removed, and links
//     exactly gunforma-builds.html then build-templates.html;
//   - aria-current="page" is on the page's OWN segment, once, and nowhere
//     else in the switch;
//   - the switch sits above the page title, inside .page-header;
//   - a segment is at least 44px tall on a phone (the mobile rule).
//
// builds-page.mjs serves gunforma-builds.html with cards injected by exact
// string replaces of other placeholders, so the served page carries the
// switch as written here; check-routes asserts it on the wire.
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = ['gunforma-builds.html', 'build-templates.html'];
const SEGMENTS = ['gunforma-builds.html', 'build-templates.html'];
let failures = 0;
const fail = (m) => { failures++; console.error('FAIL  ' + m); };

const css = {};
const markup = {};
for (const page of PAGES) {
  const html = await readFile(join(ROOT, page), 'utf8');
  const c = html.match(/\/\* BUILDS SWITCH[\s\S]*?\/\* \/BUILDS SWITCH \*\//g) || [];
  if (c.length !== 1) { fail(`${page}: expected one BUILDS SWITCH CSS block, found ${c.length}`); continue; }
  css[page] = c[0];
  const m = html.match(/<div class="bswitch"[^>]*>[\s\S]*?<\/div>/g) || [];
  if (m.length !== 1) { fail(`${page}: expected one .bswitch element, found ${m.length}`); continue; }
  markup[page] = m[0];

  const hrefs = [...m[0].matchAll(/<a class="bswitch-seg" href="([^"]+)"/g)].map((x) => x[1]);
  if (hrefs.join(' ') !== SEGMENTS.join(' ')) fail(`${page}: switch links ${hrefs.join(', ') || 'nothing'}, want ${SEGMENTS.join(', ')}`);
  const current = [...m[0].matchAll(/href="([^"]+)" aria-current="page"/g)].map((x) => x[1]);
  if (current.length !== 1 || current[0] !== page) fail(`${page}: aria-current="page" must be on its own segment once; found on ${current.join(', ') || 'none'}`);
  if ((m[0].match(/aria-current/g) || []).length !== 1) fail(`${page}: aria-current appears more than once in the switch`);

  const head = html.indexOf('<div class="page-header">');
  const sw = html.indexOf(m[0]);
  const title = html.indexOf('<div class="page-title">');
  if (head === -1 || !(head < sw && sw < title)) fail(`${page}: the switch must sit inside .page-header, above .page-title`);

  if (!/@media \(max-width: 600px\) \{[^}]*\}[^@]*\.bswitch-seg \{[^}]*min-height: 44px/.test(c[0])) fail(`${page}: the mobile rule must give .bswitch-seg min-height: 44px`);
}

const [a, b] = PAGES;
if (css[a] && css[b] && css[a] !== css[b]) fail(`the BUILDS SWITCH CSS differs between ${a} and ${b} — change both in the same commit`);
const strip = (s) => s.replace(/ aria-current="page"/g, '');
if (markup[a] && markup[b] && strip(markup[a]) !== strip(markup[b])) fail(`the switch markup differs between ${a} and ${b} (beyond aria-current)`);

if (failures) { console.error(`\n${failures} builds-switch failure(s).`); process.exit(1); }
console.log('builds switch: one markup and one CSS block in ' + PAGES.join(' and ') + ', aria-current on each page\'s own segment, 44px on mobile');
