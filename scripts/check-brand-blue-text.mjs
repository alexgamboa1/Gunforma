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
// What is allowed: the dark nav. On #0e0f11 / #17181b, #4a9edd is 6.60 /
// 6.11:1 and #1d6fb8 would FAIL (3.67 / 3.40:1), so those rules keep it and
// are named below, each with its reason. The hub's 404 page is the same
// dark background.
//
// Scope: the five files the audit measured. The rest of the site (the
// Armory, js/part-picker.js, index.html, the Field Notes hovers…) is Wave 2;
// add a file to FILES when its sweep lands.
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

export const FILES = [
  'gunforma-parts-catalog.html',
  'gunforma-build-detail.html',
  'gunforma-gun-guides.html',
  'netlify/functions/gun-hub.mjs',
  'netlify/functions/_page-chrome.mjs',
];

const NAV = 'the dark nav (#0e0f11): #4a9edd 6.60:1 here, #1d6fb8 would be 3.67:1';
const NAV_HOVER = 'the dark menu hover (#17181b): #4a9edd 6.11:1 here, #1d6fb8 would be 3.40:1';
const NAV_FILES = FILES.filter((f) => f !== 'netlify/functions/gun-hub.mjs');
export const ALLOWED = [
  ...NAV_FILES.flatMap((file) => [
    { file, selector: '.nav-link.active', why: NAV },
    { file, selector: '.nav-btn.cta', why: NAV },
    { file, selector: '.nav-menu .nav-sub', why: NAV },
    { file, selector: '.nav-menu a:hover', why: NAV_HOVER },
  ]),
  { file: 'netlify/functions/gun-hub.mjs', selector: 'a', why: "notFound()'s 404 page, body background #0e0f11: 6.60:1" },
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
      const allow = sel && ALLOWED.find((a) => a.file === file && a.selector === sel);
      if (allow) { used.add(allow); continue; }
      problems.push(`${file}:${i + 1}: ${hit} ${sel ? `in "${sel}"` : '(no selector on this line — a split rule or a colour set from JS)'} — use #1d6fb8 on a light background (#175a96 for a hover that darkens a #1d6fb8 fill), or, if this really sits on the dark nav, name it in ALLOWED with its measured ratio`);
    }
  });
  for (const a of ALLOWED.filter((x) => x.file === file)) {
    if (!used.has(a)) problems.push(`${file}: ALLOWED entry "${a.selector}" matches no rule holding ${BANNED.join(' / ')} — remove it from the list`);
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
