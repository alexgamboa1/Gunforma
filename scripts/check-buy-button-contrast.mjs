// check-buy-button-contrast.mjs — every server-rendered `.buy-btn` must pass
// WCAG AA (4.5:1) in each state a reader can see: resting, hover, active and
// disabled ("No listing yet").
//
// Why it exists: the blue buy button shipped at 2.9:1 (white on #4a9edd) on
// product pages and fit guides, and at 1.8:1 on Field Notes, where
// `.article a { color: #1d6fb8 }` outranked `.buy-btn { color: #fff }` and
// painted the label link-blue on blue. Both render perfectly in a browser.
//
// How: for each netlify/functions/*.mjs that defines a `.buy-btn` rule, the
// CSS is read out of the source's string literals (with BUY_BTN_CSS from
// _buy-button.mjs spliced in where a file names it), then each state's
// `color` and `background(-color)` are resolved by the cascade — specificity,
// then source order — over the rules that apply in that state:
//
//   resting   .buy-btn, a.buy-btn, a.buy-btn:link, a.buy-btn:visited
//   hover     resting + :hover
//   active    hover + :active (a mouse press is also a hover)
//   disabled  .buy-btn + .buy-btn.disabled (the span: no a.*, no :hover)
//             — only where a `.disabled` rule exists
//
// It also resolves the ORIGINAL bug's shape: a page-wide link rule — `td a`,
// `.article a`, any bare element or PAGE_WRAPPERS ancestor — competes for the
// label colour of every anchor state, so one that out-ranks the button's own
// colour fails here. Link rules scoped to other containers are not judged.
//
// A state with no stated colour or background fails: "inherits whatever is
// around it" is not a contrast we can stand behind.
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FN_DIR = join(ROOT, 'netlify/functions');
const MIN = 4.5;
// The outermost content wrappers of the server-rendered pages: a link-colour
// rule on one of these reaches every button inside the page.
const PAGE_WRAPPERS = ['.page', '.article', '.wrap', 'main', '.main'];

// ── colour maths (WCAG 2.x relative luminance) ──────────────────────────────
const NAMED = { white: '#ffffff', black: '#000000' };
export function parseColor(v) {
  if (!v) return null;
  v = v.trim().toLowerCase().replace(/\s*!important$/, '');
  if (NAMED[v]) v = NAMED[v];
  let m = v.match(/^#([0-9a-f]{3})$/);
  if (m) return m[1].split('').map((c) => parseInt(c + c, 16));
  m = v.match(/^#([0-9a-f]{6})$/);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  m = v.match(/^rgb\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)\s*\)$/);
  if (m) return [m[1], m[2], m[3]].map(Number);
  return null;
}
const lum = (rgb) => {
  const [r, g, b] = rgb.map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// ── CSS out of a function's source ──────────────────────────────────────────
function cssOf(src, shared) {
  if (shared != null) src = src.replace(/\bBUY_BTN_CSS\b(?!\s*=)/g, () => "'" + shared.replace(/'/g, "\\'") + "'");
  const lits = [];
  const re = /'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
  let m;
  while ((m = re.exec(src))) {
    const s = m[1] ?? m[2];
    if (/\{[^{}]*:[^{}]*\}/.test(s)) lits.push(s);
  }
  return lits.join('\n');
}

function rulesOf(css) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m, order = 0;
  while ((m = re.exec(css))) {
    const decls = {};
    for (const d of m[2].split(';')) {
      const i = d.indexOf(':');
      if (i < 0) continue;
      decls[d.slice(0, i).trim().toLowerCase()] = d.slice(i + 1).trim();
    }
    for (const sel of m[1].split(',')) out.push({ sel: sel.trim().replace(/\s+/g, ' '), decls, order: order++ });
  }
  return out;
}

// (ids, classes + attributes + pseudo-classes, elements)
function specificity(sel) {
  const s = sel.replace(/::[a-z-]+/g, '');
  const ids = (s.match(/#[\w-]+/g) || []).length;
  const cls = (s.match(/\.[\w-]+|:[\w-]+(\([^)]*\))?|\[[^\]]*\]/g) || []).length;
  const els = s.split(/[\s>+~]+/).filter((p) => /^[a-z]/i.test(p)).length;
  return ids * 10000 + cls * 100 + els;
}

const STATES = {
  resting:  { anchor: true,  pseudos: ['link', 'visited'] },
  hover:    { anchor: true,  pseudos: ['link', 'visited', 'hover'] },
  active:   { anchor: true,  pseudos: ['link', 'visited', 'hover', 'active'] },
  disabled: { anchor: false, pseudos: [], disabled: true },
};

// Does this compound selector apply to the button in this state?
function applies(sel, st) {
  const parts = sel.split(/\s*[>+~]\s*|\s+/);
  const last = parts[parts.length - 1];
  const descendant = parts.length > 1;
  const el = (last.match(/^[a-z][\w-]*/i) || [''])[0].toLowerCase();
  const classes = (last.match(/\.[\w-]+/g) || []).map((c) => c.slice(1));
  const pseudos = (last.match(/:[\w-]+/g) || []).map((p) => p.slice(1));
  if (el && el !== (st.anchor ? 'a' : 'span')) return false;
  if (pseudos.some((p) => p !== 'focus' && p !== 'focus-visible' && !st.pseudos.includes(p))) return false;
  if (pseudos.some((p) => p === 'focus' || p === 'focus-visible')) return false; // focus is not one of the four states
  if (classes.includes('buy-btn')) {
    if (classes.some((c) => c !== 'buy-btn' && !(c === 'disabled' && st.disabled))) return false;
    return true;
  }
  // `<ancestor> a { color }` — the shape that repainted the Field Notes label
  // (`.article a`). Judged when the ancestor is one a buy button really sits
  // in: any bare element (`td a`, `body a` — buy rows are table cells) or a
  // page wrapper in PAGE_WRAPPERS. A link rule scoped to some other container
  // (`.fn-toc-list a`, `.mag-nofit a`) does not reach a button and is not.
  if (!descendant || el !== 'a' || classes.length || !st.anchor) return false;
  if (/\[/.test(last)) return false;
  const anc = parts.slice(0, -1);
  return anc.length === 1 && (/^[a-z][\w-]*$/i.test(anc[0]) || PAGE_WRAPPERS.includes(anc[0]));
}

function resolve(rules, st) {
  const hit = rules.filter((r) => applies(r.sel, st))
    .sort((a, b) => specificity(a.sel) - specificity(b.sel) || a.order - b.order);
  let color = null, bg = null, colorFrom = null, bgFrom = null;
  for (const r of hit) {
    if (r.decls.color) { color = r.decls.color; colorFrom = r.sel; }
    const b = r.decls['background-color'] || (r.decls.background && r.decls.background.split(/\s+/).find(parseColor));
    if (b) { bg = b; bgFrom = r.sel; }
  }
  return { color, bg, colorFrom, bgFrom };
}

export function checkSource(name, src, shared) {
  const rules = rulesOf(cssOf(src, shared));
  if (!rules.some((r) => /\.buy-btn\b/.test(r.sel))) return null;
  const hasDisabled = rules.some((r) => /\.buy-btn\.disabled|\.disabled\.buy-btn/.test(r.sel));
  const results = [];
  for (const [state, st] of Object.entries(STATES)) {
    if (st.disabled && !hasDisabled) continue;
    const r = resolve(rules, st);
    const fg = parseColor(r.color), bg = parseColor(r.bg);
    let ratio = null, problem = null;
    if (!fg) problem = r.color ? `colour "${r.color}" is not a colour this check reads` : 'no text colour stated';
    else if (!bg) problem = r.bg ? `background "${r.bg}" is not a colour this check reads` : 'no background stated';
    else {
      ratio = contrast(fg, bg);
      if (ratio < MIN) problem = `${r.color} on ${r.bg} is ${ratio.toFixed(2)}:1 (text from "${r.colorFrom}", background from "${r.bgFrom}")`;
    }
    results.push({ name, state, ratio, problem, color: r.color, bg: r.bg });
  }
  return results;
}

// ── run ─────────────────────────────────────────────────────────────────────
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { BUY_BTN_CSS } = await import(join(FN_DIR, '_buy-button.mjs'));
  let failed = 0, files = 0;
  for (const f of readdirSync(FN_DIR).filter((f) => f.endsWith('.mjs')).sort()) {
    const res = checkSource(f, readFileSync(join(FN_DIR, f), 'utf8'), BUY_BTN_CSS);
    if (!res) continue;
    files++;
    for (const r of res) {
      if (r.problem) { failed++; console.log(`  FAIL  ${f} ${r.state}: ${r.problem}`); }
      else console.log(`  pass  ${f} ${r.state}: ${r.color} on ${r.bg} = ${r.ratio.toFixed(2)}:1`);
    }
  }
  if (!files) { console.log('  FAIL  no function defines a .buy-btn rule — the check is reading nothing'); process.exit(1); }
  if (failed) { console.log(`buy button contrast: ${failed} state(s) under ${MIN}:1`); process.exit(1); }
  console.log(`buy button contrast: every state in ${files} files is at least ${MIN}:1`);
}
