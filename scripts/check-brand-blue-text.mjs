// check-brand-blue-text.mjs — the old brand blues stay off light backgrounds.
//
// THIS IS A VALUE-BAN, NOT A MEASURED CONTRAST CHECK. It knows two colours
// and a list of rules allowed to keep them; it never computes a ratio or
// looks at what a colour sits on. The measured version — compose each blue's
// real background in a browser, hover/focus states included, the way the
// 2026-12-02 audit did — needs a deployed page, so it belongs in
// scripts/check-routes.mjs, and is a follow-up, not this file.
//
// Why: the brand-blue audit (Wave 1) found #4a9edd and #2a7bbd used as text,
// links, control fills, focus borders and checkbox accents on light
// backgrounds, failing WCAG AA: #4a9edd is 2.91:1 on white and 2.78:1 on
// the #fafaf8 page body; #2a7bbd is 4.31:1 on #fafaf8, 4.04:1 on the #eaf4fc
// hover fill, and passes on pure white only by 0.0002. Every one moved to
// #1d6fb8 (5.23:1 on white, 4.69:1 on #eaf4fc), and fills that darken on
// hover to #175a96. This file keeps them from coming back.
//
// What is allowed: a blue on a DARK background. On #0e0f11 / #17181b,
// #4a9edd is 6.60 / 6.11:1 and #1d6fb8 would FAIL (3.67 / 3.40:1), so those
// rules keep it and are named below, each with the background it was
// MEASURED on (Wave 1 and Wave 2 both checked every entry in a browser, not
// by its name): the nav bar and menu, the auth pages' dark hero strip, the
// profile's dark header and tab bar, the homepage hero's ghost buttons, the
// functions' shared 404 page, the inbox in the nav, and the Gun Guide share
// image's palette (drawn on its own #0e0f11). And one inversion: on the legal
// and how-we-check pages the nav CTA is DARK text (#0e0f11) on a #4a9edd fill
// — 6.60:1 — where #1d6fb8 would be 3.67:1. A blue fill with WHITE text is
// never allowed: white on #4a9edd is 2.91:1 (those became #1d6fb8, 5.23:1).
//
// Scope: Wave 1's five files (the audit) and Wave 2's sweep of every other
// file that used the two blues. A file that starts using one is not covered
// until it is added to FILES.
//
// How: every CSS rule in these files sits on one line, so each line holding
// a banned colour is read for the selector before its `{`. A line with no
// selector to read (a rule split over lines, a colour set from JS) fails —
// it cannot be allowlisted by name, so it must not hold the colour. A stale
// allowlist entry (its rule gone, or no longer holding the colour) fails too.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const BANNED = ['#4a9edd', '#2a7bbd'];

// Wave 1: the audited five. Wave 2: everything else that used the blues.
export const FILES = [
  'gunforma-parts-catalog.html',
  'gunforma-build-detail.html',
  'gunforma-gun-guides.html',
  'netlify/functions/gun-hub.mjs',
  'netlify/functions/_page-chrome.mjs',
  // Wave 2 — pages
  'index.html', 'gunforma-armory.html', 'gunforma-builds.html', 'gunforma-profile.html',
  'gunforma-post-build.html', 'gunforma-notifications.html', 'field-notes.html',
  'how-gunforma-checks-parts.html', 'gunforma-legal.html', 'privacy-policy.html',
  'terms-of-service.html', 'builder-agreement.html', 'gunforma-signin.html',
  'gunforma-signup.html', 'gunforma-complete-profile.html', 'auth-callback.html',
  'gunforma-claim.html', 'gunforma-creator.html', 'gunforma-admin-queue.html',
  'gunforma-admin-post.html', 'gunforma-admin-part.html', 'gunforma-admin-data.html',
  'gunforma-admin-creators.html', 'gunforma-admin-field-notes.html',
  // Wave 2 — functions and scripts
  'netlify/functions/product-page.mjs', 'netlify/functions/field-note.mjs',
  'netlify/functions/guide-page.mjs', 'netlify/functions/guide-share.mjs',
  'netlify/functions/parts-index.mjs', 'netlify/functions/build-og.mjs',
  'netlify/functions/profile-og.mjs', 'netlify/functions/_build-cards.mjs',
  'netlify/functions/guide-og.mjs', 'netlify/edge-functions/go.js',
  'js/nav.js', 'js/part-picker.js', 'js/armory-builds.js', 'js/photos.js',
  'js/gun-model.js', 'js/redact.js',
];

const DARK = 'measured on #0e0f11: #4a9edd 6.60:1 here, #1d6fb8 would be 3.67:1';
const WHY = {
  '.nav-link.active': 'the nav bar\'s active underline, ' + DARK,
  '.nav-btn.cta': 'the nav CTA outline on the nav bar, ' + DARK,
  '.nav-menu .nav-sub': 'the menu\'s "Your P365" borders, ' + DARK,
  '.nav-menu a:hover': 'the menu hover, measured on #17181b / #0e0f11: #4a9edd 6.11 / 6.60:1, #1d6fb8 would be 3.40 / 3.67:1',
  '.nav-drop-menu a:hover, .nav-drop-menu a:focus': 'the Builds dropdown hover on the nav bar (2026-12-02), the same #17181b / #0e0f11 panel as the menu: #4a9edd 6.11 / 6.60:1, #1d6fb8 would be 3.40 / 3.67:1',
  '.nav-btn': 'the outline nav button on the nav bar, ' + DARK,
  '.hero-eyebrow': 'the eyebrow on the dark .hero-strip, ' + DARK,
  'a': 'the shared 404 page (body #0e0f11), ' + DARK,
};
const ALL_NAV = ['.nav-link.active', '.nav-btn.cta', '.nav-menu .nav-sub', '.nav-menu a:hover', '.nav-drop-menu a:hover, .nav-drop-menu a:focus'];
const NO_CTA = ['.nav-link.active', '.nav-menu .nav-sub', '.nav-menu a:hover', '.nav-drop-menu a:hover, .nav-drop-menu a:focus'];
// file → the dark-background selectors it keeps (each measured, Wave 1 / Wave 2)
const KEEP = {
  'gunforma-parts-catalog.html': ALL_NAV, 'gunforma-build-detail.html': [...ALL_NAV, '.part-lightbox-close:focus-visible'],
  'gunforma-gun-guides.html': ALL_NAV, 'netlify/functions/_page-chrome.mjs': ALL_NAV,
  'netlify/functions/gun-hub.mjs': ['a'],
  // the six pages whose CTA is a white-text FILL moved it to #1d6fb8, so they keep no CTA rule
  'index.html': [...NO_CTA, '.btn-ghost:hover', '.btn-outline-light:hover'],
  'field-notes.html': NO_CTA, 'builder-agreement.html': NO_CTA, 'privacy-policy.html': NO_CTA,
  'terms-of-service.html': NO_CTA, 'gunforma-post-build.html': [...NO_CTA, '.toast-check'],
  'gunforma-armory.html': ALL_NAV, 'gunforma-builds.html': ALL_NAV, 'gunforma-notifications.html': ALL_NAV,
  'gunforma-profile.html': [...ALL_NAV, '.avatar', '.profile-edit-btn:hover', '.tab-btn.active'],
  'gunforma-legal.html': [...ALL_NAV, '.nav-btn'], 'how-gunforma-checks-parts.html': [...ALL_NAV, '.nav-btn'],
  'gunforma-signin.html': ['.nav-link.active', '.hero-eyebrow'], 'gunforma-signup.html': ['.nav-link.active', '.hero-eyebrow'],
  'gunforma-claim.html': ['.nav-link.active', '.hero-eyebrow'], 'gunforma-complete-profile.html': ['.nav-link.active', '.hero-eyebrow'],
  'gunforma-admin-post.html': ['.nav-link.active', '.toast-check'],
  'gunforma-admin-queue.html': ['.toast-dot.blue', '.photo-lightbox-close:focus-visible, .photo-lightbox-nav:focus-visible'],
  'auth-callback.html': ['.hero-eyebrow'], 'gunforma-creator.html': ['.hero-eyebrow'],
  // product-page and parts-index carry their OWN nav copy (see CLAUDE.md, the nav exists in 16 places)
  'netlify/functions/product-page.mjs': [...ALL_NAV, 'a'], 'netlify/functions/parts-index.mjs': ALL_NAV, 'netlify/functions/field-note.mjs': ['a'],
  'netlify/functions/guide-page.mjs': ['a'], 'netlify/functions/guide-share.mjs': ['a'],
  'netlify/functions/build-og.mjs': ['a'], 'netlify/functions/profile-og.mjs': ['a'],
  'js/nav.js': ['.nav-inbox:hover, .nav-inbox.has-unread'],
};
const SPECIAL_WHY = {
  'gunforma-legal.html .nav-btn.cta': 'the nav CTA here is DARK text #0e0f11 on a #4a9edd fill: 6.60:1; on #1d6fb8 it would be 3.67:1',
  'how-gunforma-checks-parts.html .nav-btn.cta': 'the nav CTA here is DARK text #0e0f11 on a #4a9edd fill: 6.60:1; on #1d6fb8 it would be 3.67:1',
  'index.html .btn-ghost:hover': 'the dark homepage hero (#0e0f11), ' + DARK,
  'index.html .btn-outline-light:hover': 'the dark homepage hero (#0e0f11), ' + DARK,
  'gunforma-profile.html .avatar': 'the avatar ring and initial in the dark .profile-hero: #4a9edd 6.60:1 (text), #2a7bbd 4.26:1 (border, 3:1 needed)',
  'gunforma-profile.html .profile-edit-btn:hover': 'the transparent edit button in the dark .profile-hero, ' + DARK,
  'gunforma-profile.html .tab-btn.active': 'the active-tab underline on the dark .tabs-bar, ' + DARK,
  'gunforma-post-build.html .toast-check': 'the check in the dark toast (#1a1a1a), measured signed in: #4a9edd 5.99:1, #1d6fb8 would be 3.33:1',
  'gunforma-admin-post.html .toast-check': 'the check in the dark toast (#1a1a1a): #4a9edd 5.99:1, #1d6fb8 would be 3.33:1',
  'gunforma-admin-queue.html .toast-dot.blue': 'a dot in the dark toast (#1a1a1a), non-text: #4a9edd 5.99:1',
  'gunforma-admin-queue.html .photo-lightbox-close:focus-visible, .photo-lightbox-nav:focus-visible': 'focus rings on the dark photo lightbox (rgba(14,15,17,0.94) ≈ #121315): #4a9edd 6.40:1, #1d6fb8 would be 3.56:1',
  'gunforma-build-detail.html .part-lightbox-close:focus-visible': 'the focus ring on the dark part lightbox (#212224, measured in the Wave 1 audit): #4a9edd 5.48:1, #1d6fb8 only 3.05:1 (Wave 1 moved it; Wave 2 moved it back)',
  'js/nav.js .nav-inbox:hover, .nav-inbox.has-unread': 'the inbox on the nav bar at every width (signed in), ' + DARK,
};
export const ALLOWED = [
  ...Object.entries(KEEP).flatMap(([file, sels]) => sels.map((selector) => ({ file, selector, why: SPECIAL_WHY[file + ' ' + selector] || WHY[selector] }))),
  // not CSS: the share image's palette object, drawn on its own bg #0e0f11
  { file: 'netlify/functions/guide-og.mjs', line: "blue: '#4a9edd'", why: "the Gun Guide share image draws this on its palette's bg #0e0f11: 6.60:1 (an image, not page CSS)" },
];

// The selector of the rule on this line: the text between the last `}`, `'`
// or `<style>` before the `{` and the `{` itself.
export function selectorOn(line) {
  const brace = line.indexOf('{');
  if (brace < 0) return null;
  const head = line.slice(0, brace);
  const cut = Math.max(head.lastIndexOf('}'), head.lastIndexOf("'"), head.lastIndexOf('"'), head.lastIndexOf('>'));
  const sel = head.slice(cut + 1).trim();
  return sel || null;
}

export function check(file, text) {
  const problems = [];
  const used = new Set();
  text.split('\n').forEach((line, i) => {
    // A line can hold more than one rule (the 404 page's one-line <style>).
    const segments = line.split(/(?<=\})/);
    for (const seg of segments) {
      const hit = BANNED.find((c) => seg.toLowerCase().includes(c));
      if (!hit) continue;
      const sel = selectorOn(seg);
      const allow = ALLOWED.find((a) => a.file === file && (a.line ? seg.includes(a.line) : sel && a.selector === sel));
      if (allow) { used.add(allow); continue; }
      problems.push(`${file}:${i + 1}: ${hit} ${sel ? `in "${sel}"` : '(no selector on this line — a split rule or a colour set from JS)'} — use #1d6fb8 on a light background (#175a96 for a hover that darkens a #1d6fb8 fill), or, if this really sits on the dark nav, name it in ALLOWED with its measured ratio`);
    }
  });
  for (const a of ALLOWED.filter((x) => x.file === file)) {
    if (!used.has(a)) problems.push(`${file}: ALLOWED entry "${a.selector || a.line}" matches no rule holding ${BANNED.join(' / ')} — remove it from the list`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = FILES.flatMap((f) => check(f, readFileSync(join(ROOT, f), 'utf8')));
  if (problems.length) {
    for (const p of problems) console.log('  FAIL  ' + p);
    console.log(`brand blue on light backgrounds: ${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log(`brand blue on light backgrounds: ${BANNED.join(' / ')} only in the ${ALLOWED.length} allowed dark-background rules across ${FILES.length} files`);
}
