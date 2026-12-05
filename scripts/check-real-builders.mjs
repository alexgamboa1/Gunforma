#!/usr/bin/env node
// check-real-builders.mjs — no real builder's handle or email in the repo.
//
// The repo is public. Tests, fixtures, screenshots' source data and code
// comments must use obviously fake people (test_builder_a,
// builder.a@example.com). #311 and #312 both shipped a real builder's
// handle, first name, Instagram URL and build name as "fake" test data,
// because an example in a request looked invented and was not.
//
// THE LIST LIVES OUTSIDE THE REPO, because the list is the very data this
// guard keeps out. One entry per line (a handle, an email; # comments):
//
//   GUNFORMA_REAL_BUILDERS       entries inline, newline- or comma-separated
//   GUNFORMA_REAL_BUILDERS_FILE  a path to a file of entries
//   ~/.config/gunforma/real-builders.txt   the default file
//
// With none of those present (CI, Netlify) it SKIPS, exit 0, and says so:
// the build must not depend on a file only one laptop has. A list file that
// is tracked by git is refused outright — committing it would publish it.
//
// What it scans: every file git tracks (and untracked, unignored files,
// so a new fixture is caught before `git add`), as text; binaries are
// skipped — a screenshot cannot be read here, so check those by eye.
// A handle matches as a whole token, case-insensitively, and with "_" and
// "." swapped (Instagram's dots become Gunforma's underscores). An email
// matches as written, case-insensitively.
//
// Exempt, each for a reason:
//   field-notes/       Field Notes credit a public build by its builder's
//                      username on purpose (VOICE.md: every quote links
//                      its public /b/ page). Those builders' pages are
//                      public by their own choice.
//   supabase/migrations/, supabase/migrations_archive/
//                      applied history: an applied migration is never
//                      edited (MIGRATIONS.md).
//
// The output names the file, the line and the entry. Run locally only; the
// entries never reach a CI log because CI has no list.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXEMPT = ['field-notes/', 'supabase/migrations/', 'supabase/migrations_archive/'];

function git(args) {
  return execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

// ── the list ────────────────────────────────────────────────────────────────
function loadList() {
  if (process.env.GUNFORMA_REAL_BUILDERS) {
    return { source: 'GUNFORMA_REAL_BUILDERS', text: process.env.GUNFORMA_REAL_BUILDERS.replace(/,/g, '\n') };
  }
  const file = process.env.GUNFORMA_REAL_BUILDERS_FILE
    || path.join(os.homedir(), '.config', 'gunforma', 'real-builders.txt');
  if (!fs.existsSync(file)) return null;
  const abs = fs.realpathSync(file);
  if (abs.startsWith(fs.realpathSync(ROOT) + path.sep)) {
    const rel = path.relative(ROOT, abs);
    let tracked = false;
    try { git(['ls-files', '--error-unmatch', rel]); tracked = true; } catch { /* untracked */ }
    if (tracked) {
      console.error(`check-real-builders: ${rel} is TRACKED by git. The list must never be committed — git rm --cached it and move it out of the repo.`);
      process.exit(1);
    }
  }
  return { source: file, text: fs.readFileSync(abs, 'utf8') };
}

export function parseList(text) {
  return [...new Set(String(text).split('\n')
    .map((l) => l.replace(/#.*/, '').trim().toLowerCase())
    .filter((l) => l.length >= 3))];
}

// One regex per entry, its forms joined. Whole token: no letter or digit on
// either side, so "test_builder_a" does not match "test_builder_ab".
export function patternFor(entry) {
  const forms = new Set([entry]);
  if (!entry.includes('@')) {
    if (entry.includes('_')) forms.add(entry.replace(/_/g, '.'));
    if (entry.includes('.')) forms.add(entry.replace(/\./g, '_'));
  }
  const alt = [...forms].map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`(?<![A-Za-z0-9])(?:${alt})(?![A-Za-z0-9])`, 'i');
}

export function scanText(text, entries) {
  const hits = [];
  const pats = entries.map((e) => [e, patternFor(e)]);
  text.split('\n').forEach((line, i) => {
    for (const [e, re] of pats) if (re.test(line)) hits.push({ line: i + 1, entry: e });
  });
  return hits;
}

function isBinary(buf) {
  return buf.subarray(0, 8000).includes(0);
}

// ── main ────────────────────────────────────────────────────────────────────
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const list = loadList();
  if (!list) {
    console.log('check-real-builders: skipped — no real-builder list (set GUNFORMA_REAL_BUILDERS_FILE, or ~/.config/gunforma/real-builders.txt). CI has none by design.');
    process.exit(0);
  }
  const entries = parseList(list.text);
  if (!entries.length) {
    console.log(`check-real-builders: skipped — ${list.source} has no entries.`);
    process.exit(0);
  }
  const files = git(['ls-files', '-co', '--exclude-standard']).split('\n').filter(Boolean)
    .filter((f) => !EXEMPT.some((x) => f.startsWith(x)));
  let bad = 0;
  let scanned = 0;
  for (const f of files) {
    let buf;
    try { buf = fs.readFileSync(path.join(ROOT, f)); } catch { continue; }   // deleted, not yet staged
    if (isBinary(buf)) continue;
    scanned++;
    for (const h of scanText(buf.toString('utf8'), entries)) {
      console.error(`  ${f}:${h.line}  "${h.entry}" — a real builder. Use an obviously fake one (test_builder_a, builder.a@example.com).`);
      bad++;
    }
  }
  if (bad) {
    console.error(`check-real-builders: ${bad} line(s) name a real builder from ${list.source}.`);
    process.exit(1);
  }
  console.log(`check-real-builders: ${scanned} files clean against ${entries.length} entries from ${list.source === 'GUNFORMA_REAL_BUILDERS' ? 'the env var' : 'the list file'}.`);
}
