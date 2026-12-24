// refresh-slide-fit-fixture.test.mjs — the scheduled auto-refresh of the
// slide fit fixture.
//
// .github/workflows/refresh-slide-fit-fixture.yml runs
// scripts/refresh-slide-fit-fixture.mjs after each scheduled "Check routes"
// and keeps ONE pull request open with the rewritten fixture. A workflow is
// only exercised on GitHub, twice a day, so what can be held offline is
// held here — the twin of refresh-barrel-fit-fixture.test.mjs:
//
//   - the PR body lists every changed slide once, sorted, with each line of
//     what changed, including a verdict that moved ("<slide> on <class>:"),
//     whose slug is NOT simply the text before the first colon;
//   - the live read and the diff over a stubbed PostgREST: a grip class
//     gained, one lost, a verdict changed, a slide added, a slide gone —
//     and an unapproved or discontinued grip module never counted;
//   - the paging the view needs (it holds more than PostgREST's 1000-row
//     cap, and a single read once returned half the slides with no grip
//     class at all);
//   - the workflow's contract: titled "Refresh slide fit fixture", ONE
//     branch (the script's PR_BRANCH), the existing PR updated rather than a
//     second opened, closed when main catches up, checks out main, commits
//     only the fixture, never merges, never pushes main, runs only after a
//     SCHEDULED Check routes (or by hand).
//
// Run: node scripts/refresh-slide-fit-fixture.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const R = await import(pathToFileURL(join(ROOT, 'scripts/refresh-slide-fit-fixture.mjs')).href);
const FIX = await import(pathToFileURL(join(ROOT, 'scripts/slide-fit-fixture.mjs')).href);
const WF = await readFile(join(ROOT, '.github/workflows/refresh-slide-fit-fixture.yml'), 'utf8');

// A stubbed PostgREST for readLiveSlideFrameFits(). pages is a list of row
// pages, served in order, so the paging loop can be driven.
function stub({ slides, pages }) {
  const queue = [...pages];
  return async (url) => {
    const u = decodeURIComponent(String(url));
    const body = u.includes('/rest/v1/products?') ? slides.map((slug) => ({ slug }))
      : u.includes('/rest/v1/v_slide_frame_fit?') ? (queue.shift() || [])
      : null;
    return new Response(JSON.stringify(body), { status: body ? 200 : 404 });
  };
}
const row = (slide, housing_class, verdict = 'Flush fit.', frame = {}) =>
  ({ housing_class, verdict, slide: { slug: slide }, frame: { is_approved: true, is_discontinued: false, ...frame } });

test('the live read and the diff', async () => {
  const live = await FIX.readLiveSlideFrameFits({
    url: 'https://x.supabase.co', key: 'k',
    fetchImpl: stub({
      slides: ['s-one', 's-two', 's-new'],
      pages: [[
        row('s-one', 'p365', 'Slide overhangs the grip. Intentional and fine.'),
        row('s-one', 'xmacro'),
        row('s-two', 'fuse', 'Flush fit.', { is_approved: false }),
        row('s-two', 'p365xl', 'Flush fit.', { is_discontinued: true }),
        row('s-gone', 'p365'),                       // a discontinued slide
      ]],
    }),
  });
  assert.deepEqual(live, {
    's-one': { p365: 'Slide overhangs the grip. Intentional and fine.', xmacro: 'Flush fit.' },
    's-two': {}, 's-new': {},
  }, 'only approved, live grip modules count; a discontinued slide is dropped');

  const stored = { 's-one': { p365: 'Flush fit.' }, 's-two': { fuse: 'Flush fit.' }, 's-old': {} };
  assert.deepEqual(FIX.diffSlideFits(stored, live), [
    's-new: live slide missing from the fixture',
    's-old: in the fixture, not a live slide',
    's-one on p365: fixture says "Flush fit.", live says "Slide overhangs the grip. Intentional and fine."',
    's-one on xmacro: fixture says null, live says "Flush fit."',
    's-two on fuse: fixture says "Flush fit.", live says null',
  ]);
  assert.deepEqual(FIX.diffSlideFits(live, live), [], 'same fits, no diff');
});

test('the view is paged, never read once', async () => {
  const full = Array.from({ length: 1000 }, (_, i) => row('s-one', 'c' + String(i).padStart(4, '0')));
  const live = await FIX.readLiveSlideFrameFits({
    url: 'https://x', key: 'k',
    fetchImpl: stub({ slides: ['s-one', 's-two'], pages: [full, [row('s-two', 'p365')]] }),
  });
  assert.equal(Object.keys(live['s-one']).length, 1000, 'the first full page is not the whole answer');
  assert.deepEqual(live['s-two'], { p365: 'Flush fit.' }, 'the second page is read too');
});

test('a failed read throws, never returns an empty map', async () => {
  const fail = async () => new Response('nope', { status: 503 });
  await assert.rejects(FIX.readLiveSlideFrameFits({ url: 'https://x', key: 'k', fetchImpl: fail }), /PostgREST 503/);
  const proxy = async () => new Response('{"ok":true}', { status: 200 });
  await assert.rejects(FIX.readLiveSlideFrameFits({ url: 'https://x', key: 'k', fetchImpl: proxy }), /non-array/);
});

test('the PR body lists every changed slide once', () => {
  const diff = [
    's-two on fuse: fixture says "Flush fit.", live says null',
    's-one on p365: fixture says null, live says "Flush fit."',
    's-one on xmacro: fixture says "Flush fit.", live says null',
    's-new: live slide missing from the fixture',
  ];
  // The slug of an "on <class>" line is not the text before the colon.
  assert.deepEqual(R.changedSlides(diff), ['s-new', 's-one', 's-two']);
  const body = R.prBody(diff, { captured: '2026-12-24', runUrl: 'https://github.com/o/r/actions/runs/1' });
  assert.match(body, /\*\*Changed slides \(3\):\*\*/);
  const listed = [...body.matchAll(/^- `([a-z0-9-]+)`$/gm)].map((m) => m[1]);
  assert.deepEqual(listed, ['s-new', 's-one', 's-two'], 'each changed slide once, sorted');
  for (const d of diff) assert.ok(body.includes('- ' + d.replace(/^([^:]+):/, '`$1`:')), 'lists: ' + d);
  assert.match(body, /captured 2026-12-24/);
  assert.match(body, /actions\/runs\/1/);
  assert.ok(body.includes(R.PR_BRANCH));
  assert.ok(body.includes(FIX.SLIDE_REFRESH_COMMAND), 'names the hand equivalent');
});

test('the workflow keeps to one PR and never merges', () => {
  assert.equal(R.PR_TITLE, 'Refresh slide fit fixture');
  assert.match(WF, /^name: Refresh slide fit fixture$/m);
  assert.match(WF, new RegExp('BRANCH: ' + R.PR_BRANCH.replace(/\//g, '\\/') + '\\n'), 'one branch, the script\'s');
  assert.match(WF, new RegExp('TITLE: ' + R.PR_TITLE + '\\n'));
  // triggers
  assert.match(WF, /workflow_run:\s*\n\s*workflows: \["Check routes"\]\s*\n\s*types: \[completed\]/);
  assert.match(WF, /github\.event\.workflow_run\.event == 'schedule'/, 'only after a SCHEDULED check');
  assert.match(WF, /concurrency:\s*\n\s*group: refresh-slide-fit-fixture/, 'runs never overlap');
  // one PR: look first, edit if open, create only if not
  assert.match(WF, /gh pr list [^\n]*--head "\$BRANCH" --state open/);
  assert.match(WF, /if \[ -n "\$n" \]; then\s*\n\s*gh pr edit "\$n"/);
  assert.match(WF, /elif ! gh pr create [^\n]*--base main --head "\$BRANCH"/);
  assert.equal((WF.match(/gh pr create/g) || []).length, 1);
  assert.match(WF, /stale == 'false' && steps\.pr\.outputs\.number != ''/, 'closes a PR main no longer needs');
  // never merges, never main
  assert.doesNotMatch(WF, /gh pr merge|--auto|git merge/);
  assert.doesNotMatch(WF, /push[^\n]*\bmain\b/);
  assert.match(WF, /git push --force origin "HEAD:refs\/heads\/\$BRANCH"/);
  assert.match(WF, /actions\/checkout@v7\s*\n\s*with:\s*\n\s*ref: main/);
  // only the fixture
  assert.match(WF, /\[ "\$changed" != "scripts\/fixtures\/slide-frame-fit\.json" \]/);
  assert.match(WF, /git add scripts\/fixtures\/slide-frame-fit\.json\n/);
  assert.doesNotMatch(WF, /git add (-A|\.|--all)/);
  assert.doesNotMatch(WF, /barrel-slide-fit\.json/, 'never the barrel fixture');
  assert.match(WF, /run: node scripts\/refresh-slide-fit-fixture\.mjs/);
});

test('it does not collide with the barrel refresh', async () => {
  const B = await import(pathToFileURL(join(ROOT, 'scripts/refresh-barrel-fit-fixture.mjs')).href);
  assert.notEqual(R.PR_BRANCH, B.PR_BRANCH, 'its own branch');
  assert.notEqual(R.PR_TITLE, B.PR_TITLE, 'its own title');
  const BWF = await readFile(join(ROOT, '.github/workflows/refresh-barrel-fit-fixture.yml'), 'utf8');
  const group = (t) => t.match(/concurrency:\s*\n\s*group: (\S+)/)[1];
  assert.notEqual(group(WF), group(BWF), 'its own concurrency group: the two run off the same Check routes');
});

test('the workflow carries the site\'s public key, nothing else', async () => {
  const client = await readFile(join(ROOT, 'js/supabase-client.js'), 'utf8');
  const key = client.match(/eyJ[A-Za-z0-9._-]+/)[0];
  assert.ok(WF.includes('SUPABASE_ANON_KEY: ' + key), 'the anon key from js/supabase-client.js');
  assert.doesNotMatch(WF, /service_role|SERVICE_ROLE/);
});
