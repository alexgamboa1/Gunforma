#!/usr/bin/env node
// check-routes.mjs — assert routing behaviour against a REAL deployed origin.
//
// WHY THIS EXISTS, AND WHY IT CANNOT BE A BUILD CHECK
// scripts/check-all.sh proves a check exists and runs. Nothing proved a code
// path was REACHABLE, and that gap cost a whole feature:
//
//   build-og.mjs shipped an isShareRoute() branch that made the legacy
//   ?id= URL soft-serve the page instead of 404ing. It never executed. The
//   branch read x-nf-original-path, and Netlify does not set that header on
//   the rule that route uses. Two independent local suites passed, because a
//   synthetic Request carries whatever header the test author writes and
//   netlify dev is not production.
//
// A synthetic Request cannot catch that by construction: the thing under test
// IS what Netlify puts on the wire. So this runs against a URL — a deploy
// preview or production — and asks the deploy, not a mock.
//
// It cannot run in the Netlify build: the site is not serving yet at build
// time, and a check that fetched the PREVIOUS deploy would grade the wrong
// artifact. It runs from .github/workflows/check-routes.yml on every
// successful deploy, and by hand:
//
//   node scripts/check-routes.mjs https://deploy-preview-74--velvety-stardust-4de48f.netlify.app
//
// WHAT IT ASSERTS, AND WHAT IT ONLY RECORDS
// Asserted: the behaviour readers and crawlers actually get — status codes,
// one canonical, the two build URL shapes agreeing, the bare legacy path
// 301ing to the gallery, 410 on a uuid that is no build and 404 on no id.
//
// Recorded, not asserted: which source build-og resolved the id from, read
// off the x-build-og-id-source response header. That is a fact about
// Netlify's plumbing, not a promise this repo makes, and pinning it would
// turn a Netlify change into a red build for no user-visible reason. It is
// printed on every run so the next person reasoning about a rewrite reads a
// measurement instead of guessing — which is the mistake this file exists to
// stop repeating.
import { auditFieldNotePage } from './field-note-page-audit.mjs';
import { auditFragments } from './fragment-audit.mjs';

const origin = (process.argv[2] || process.env.DEPLOY_URL || '').replace(/\/$/, '');
if (!origin) {
  console.error('usage: node scripts/check-routes.mjs <origin>');
  console.error('   eg: node scripts/check-routes.mjs https://gunforma.com');
  process.exit(2);
}

let failures = 0;
const ok = (c, label, detail) => {
  console.log((c ? 'PASS  ' : 'FAIL  ') + label + (detail !== undefined && detail !== '' ? `   [${detail}]` : ''));
  if (!c) failures++;
};
const note = (label, detail) => console.log(`   ·  ${label}${detail !== undefined ? ': ' + detail : ''}`);

async function get(path, headers) {
  const res = await fetch(origin + path, { redirect: 'manual', headers: headers || {} });
  const body = res.headers.get('content-type')?.includes('text/') ? await res.text() : '';
  return {
    status: res.status,
    body,
    location: res.headers.get('location'),
    robotsHeader: res.headers.get('x-robots-tag'),
    goLog: res.headers.get('x-go-log'),
    goKey: res.headers.get('x-go-key'),
    cacheControl: res.headers.get('cache-control'),
    idSource: res.headers.get('x-build-og-id-source'),
    origHeader: res.headers.get('x-build-og-orig'),
    guideOptics: res.headers.get('x-guide-optics'),
    guideFresh: res.headers.get('x-guide-fresh-priced'),
    hubGun: res.headers.get('x-gun-hub'),
    hubGuides: res.headers.get('x-gun-hub-guides'),
    hubMags: res.headers.get('x-gun-hub-mags'),
    fieldNote: res.headers.get('x-field-note'),
    fnSource: res.headers.get('x-field-note-source'),
    fnProducts: res.headers.get('x-field-note-products'),
    fnFits: res.headers.get('x-field-note-fits'),
    fnToc: res.headers.get('x-field-note-toc'),
    fnItemLists: res.headers.get('x-field-note-itemlists'),
    fnRelated: res.headers.get('x-field-note-related'),
    fitSection: res.headers.get('x-fit-section'),
    fitsOn: res.headers.get('x-fits-on'),
    discontinued: res.headers.get('x-discontinued'),
    canon: [...body.matchAll(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/g)].map(m => m[1]),
    hasOg: /property=["']og:image["']/.test(body),
  };
}

// A build that is live on the site. Asked of PostgREST, not scraped from
// /gunforma-builds.html — that page renders its cards in the browser, so its
// served HTML contains no /b/ link at all and a scrape finds nothing while
// looking like it worked.
//
// Same anon key and same status=eq.approved filter build-og.mjs uses, and
// the same dependency-free fetch: RLS means this can only see what a
// visitor can see. Without a build the route shapes cannot be exercised at
// all, so a miss is a hard failure rather than a skip — a check that quietly
// tests nothing is the thing this file exists to prevent.
// Every /go/ request this script makes carries this. Our own tooling must not
// show up in link_clicks: 493 of that table's 537 rows are a link sweep from
// one of our sessions, and seven more are this script's own scheduled runs.
// See netlify/edge-functions/go.js for why the caller declares itself instead
// of us filtering the rows afterwards.
const NO_LOG = { 'x-go-no-log': '1' };

const SB_URL  = 'https://lagjjcpclvzrjlrswojt.supabase.co';
const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxhZ2pqY3BjbHZ6cmpscnN3b2p0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODUzODY1MDAsImV4cCI6MjEwMDk2MjUwMH0.sxOq3pWnK2k60rE-w6in2rcuWyQOT3ngrsAzY0VcVY4';

async function pickLiveBuild() {
  const res = await fetch(
    `${SB_URL}/rest/v1/builds?select=id,name,parts_snapshot&status=eq.approved&limit=1`,
    { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } },
  );
  if (!res.ok) return null;
  const rows = await res.json();
  if (!Array.isArray(rows) || !rows.length) return null;
  const { id, name, parts_snapshot } = rows[0];
  // The slug form is built the same way the site builds it, so this exercises
  // the real URL a reader would follow rather than a hand-made one.
  const { buildPath } = await import('../netlify/functions/_build-url.mjs');
  const partRefIds = (Array.isArray(parts_snapshot) ? parts_snapshot : [])
    .map((p) => p && p.refId).filter(Boolean);
  return { id, name, partRefIds, path: buildPath(id, name), bare: '/b/' + id };
}

// Same escaping build-og.mjs applies before writing a build's name into the
// page, so the assertion below looks for the exact bytes the server emits.
const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

console.log(`checking routes on ${origin}\n`);

// ── the legacy bare path is a 301 to the gallery ────────────────────────
// A build page with no build served the static file at 200, and Search
// Console called it a soft 404 (2026-10-12). netlify.toml now 301s it to the
// gallery, at the gallery's own canonical URL so the redirect lands on a page
// that does not point elsewhere. The redirect rule — not build-og — answers
// it, so no function header may be present; and the ?id= rule above it in
// netlify.toml must still win when an id IS present, which the "legacy ?id=:
// 200" assertion below is what proves. Both halves, because a rule with no
// query condition matches any query string: this 301 ordered first would
// swallow every ?id= link and the second assertion is the one that would
// catch it.
{
  const r = await get('/gunforma-build-detail.html');
  ok(r.status === 301, 'bare /gunforma-build-detail.html: 301, not a 200 empty page', r.status);
  ok(r.location === '/gunforma-builds.html' || r.location === origin + '/gunforma-builds.html',
     'Location is the gallery at its canonical URL', r.location);
  ok(r.idSource === null,
     'answered by the redirect rule, not through build-og',
     r.idSource === null ? 'no function headers' : 'id-source=' + r.idSource);
  const t = await get('/gunforma-builds.html');
  ok(t.status === 200, 'and the gallery answers 200', t.status);
}

// ── a build that actually exists ───────────────────────────────────────
const live = await pickLiveBuild();
if (!live) {
  ok(false, 'found a live build to exercise the routes with',
     'no /b/<uuid> link on /gunforma-builds.html — cannot check the routes');
} else {
  note('using build', live.id);
  const legacy = '/gunforma-build-detail.html?id=' + live.id;

  const a = await get(live.path);
  const b = await get(legacy);
  const bare = await get(live.bare);

  ok(a.status === 200, `${live.path}: 200`, a.status);
  ok(a.canon.length === 1, 'slug URL: exactly one canonical', a.canon.length);
  ok(a.hasOg, 'slug URL: og meta server-rendered');

  ok(b.status === 200, 'legacy ?id=: 200', b.status);
  ok(b.canon.length === 1, 'legacy ?id=: exactly one canonical', b.canon.length);
  ok(b.hasOg, 'legacy ?id=: og meta server-rendered');

  ok(a.canon[0] === b.canon[0], 'both shapes emit the IDENTICAL canonical', a.canon[0]);
  ok((a.canon[0] || '').includes('/b/'), 'and it is the /b/ form', a.canon[0]);
  ok(!(a.body + b.body).includes('href="https://gunforma.com/gunforma-build-detail.html"'),
     'the id-less canonical is stripped on both');

  ok(bare.status === 200 && bare.canon[0] === a.canon[0],
     '/b/<bare uuid> resolves to the same build and canonical', bare.status + ' ' + bare.canon[0]);

  // ── the body is server-rendered, not the "—" shell ──────────────────
  // Google's first fetch does not run JS, so the ranking content has to be
  // in these bytes: the real H1 (not the placeholder), and — when the build
  // lists catalog parts — at least one /parts/ link in the parts list.
  ok(!a.body.includes('<h1 class="build-title" id="build-title">—</h1>'),
     'slug URL: H1 is server-rendered, not the — placeholder');
  ok(a.body.includes(escHtml(live.name)),
     'slug URL: build name present in the served HTML', JSON.stringify(live.name));
  ok(!a.body.includes('<div id="parts-container"></div>'),
     'slug URL: parts container is server-rendered, not empty');
  if (live.partRefIds.length) {
    ok(/href="\/parts\//.test(a.body),
       'slug URL: at least one /parts/ link in the server-rendered parts list',
       (a.body.match(/href="\/parts\//g) || []).length + ' links');
  } else {
    note('parts links', 'build has no catalog parts — link assertion skipped');
  }
  ok(a.body.includes('application/ld+json'),
     'slug URL: JSON-LD present');

  // Recorded, not asserted — see the header of this file.
  note('id source, /b/ slug   ', `${a.idSource}   (x-nf-original-path ${a.origHeader})`);
  note('id source, /b/ bare   ', `${bare.idSource}   (x-nf-original-path ${bare.origHeader})`);
  note('id source, legacy ?id=', `${b.idSource}   (x-nf-original-path ${b.origHeader})`);
}

// ── an id that resolves to nothing: BOTH routes refuse it ──────────────
// This is the assertion the previous release got wrong. A 200 carrying
// "Build not found" is a soft 404 and Google penalises it.
//
// A uuid that is not an approved build is 410 Gone — Search Console listed
// two deleted builds as 404s it kept re-crawling (2026-10-12), and 410 is
// what tells it to stop. A request with no uuid in it at all stays 404:
// nothing was ever there. The split is build-og.mjs's notFound(); this
// asserts it on the wire, where the status is what a crawler actually gets.
const GONE = '00000000-0000-4000-8000-000000000000';
for (const [label, path, want] of [
  ['/b/<unknown uuid>',        '/b/' + GONE,                                    410],
  ['/b/<slug>-<unknown uuid>', '/b/some-build-' + GONE,                         410],
  ['/b/not-a-uuid',            '/b/not-a-uuid',                                 404],
  ['legacy ?id=<unknown uuid>', '/gunforma-build-detail.html?id=' + GONE,       410],
  ['legacy ?id=garbage',        '/gunforma-build-detail.html?id=not-a-uuid',    404],
]) {
  const r = await get(path);
  ok(r.status === want, `${label}: hard ${want}, not a soft one`, r.status +
     (r.status === 200 && /Build not found/i.test(r.body) ? ' — SOFT 404' : ''));
}


// ── /go/ — the outbound click layer ────────────────────────────────────
// Asserted against a REAL deploy, not locally, for the reason this whole file
// exists: a rewrite's behaviour is not verified until it has been observed on
// one, and this repo has been burned twice believing otherwise. An edge
// function is worse than a redirect rule that way — netlify dev runs it in a
// different runtime from production's.
//
// UNKNOWN AND RETIRED CONVERGE. The lookup carries retired_at=is.null, so a
// retired link returns zero rows exactly as an unknown id does and falls
// through the same branch. There were zero retired links when this was
// written, so the retired case cannot be exercised with real data — the
// assertion below covers the branch they share, and the filter itself is
// asserted by reading the function's source rather than claimed.
{
  const goLive = await (async () => {
    const res = await fetch(
      `${SB_URL}/rest/v1/affiliate_links?select=id,url,affiliate_url&retired_at=is.null&limit=1`,
      { headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}` } },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  })();

  console.log('\n── /go/ click layer');
  ok(!!goLive, 'found a live affiliate link to exercise /go/ with');

  if (goLive) {
    const expected = goLive.affiliate_url || goLive.url;
    // x-go-no-log, so this check does not spend a click on itself. It used to:
    // seven of the stray rows in link_clicks on 2026-10-01 are this script's
    // scheduled runs, one per run, each indistinguishable from a reader.
    const r = await get('/go/' + goLive.id, NO_LOG);
    ok(r.status === 302, `/go/<live id>: 302, not 200 and not a rewrite`, r.status);
    // Byte-for-byte. A tracking URL that loses or reorders a query parameter
    // still resolves to the right product page and silently stops earning.
    ok(r.location === expected, '302 Location is affiliate_url byte for byte',
       r.location === expected ? 'identical' : `got ${r.location}\n        want ${expected}`);
    ok(/no-store/.test(r.cacheControl || ''),
       'not cacheable — the sync can re-point a link under the same id', r.cacheControl);
    // Reports what happened to the LOGGING, never to the redirect. 'skipped'
    // is the answer to x-go-no-log and proves two things at once: the skip
    // works, and the logging block still runs far enough to decide — a
    // 'no-service-key' here would mean the redirect worked and the config is
    // broken, which must not be silent.
    ok(r.goLog === 'skipped', 'click was NOT logged (x-go-no-log honoured)', r.goLog);

    // THE ONE THING THE SKIP WOULD OTHERWISE STOP TELLING US. Logging depends
    // on SUPABASE_SERVICE_ROLE_KEY being set in Netlify's env, and a normal
    // click reports its absence as x-go-log: no-service-key. This check no
    // longer makes a normal click, so without asking the key could go missing
    // — an env change, a context that does not inherit it, a rotation that
    // only landed in one place — and the only symptom would be a click table
    // that quietly stopped growing. Nobody watches a number for not going up.
    //
    // Asserted, not recorded: an unset key means every buy click since it went
    // is unrecorded and unrecoverable, which is worth a red build.
    ok(r.goKey === 'ok', 'SUPABASE_SERVICE_ROLE_KEY is configured — logging would work', r.goKey);

    // WHAT THE LINE ABOVE GIVES UP, AND HOW TO GET IT BACK.
    // Asserting 'skipped' on every run no longer exercises the path a real
    // click takes. There is no free way to cover it: logging means writing a
    // row, and this script running daily is how the table filled with its own
    // traffic in the first place. So it is deliberate and opt-in — one row,
    // when a person asks for it:
    //
    //   GO_LOG_CHECK=1 node scripts/check-routes.mjs <origin>
    //
    // 'queued' still only means the insert was HANDED to waitUntil, never
    // that it landed. x-go-debug: 1 is the header that awaits and reports it.
    if (process.env.GO_LOG_CHECK === '1') {
      const rl = await get('/go/' + goLive.id);
      ok(rl.status === 302, 'GO_LOG_CHECK: a normal request still redirects', rl.status);
      ok(rl.goLog === 'queued', 'GO_LOG_CHECK: a normal request still logs', rl.goLog);
    } else {
      note('logging path not exercised (costs one link_clicks row)', 'set GO_LOG_CHECK=1 to include it');
    }
  }

  for (const [label, path] of [
    ['/go/nope (not a uuid)',   '/go/nope'],
    ['/go/<unknown uuid>',      '/go/00000000-0000-4000-8000-000000000000'],
    ['/go/ (no id at all)',     '/go/'],
  ]) {
    // None of these reach the logging block at all — they 404 before it — but
    // the header goes on every /go/ request this script makes, so there is no
    // call site to remember to update if that ever changes.
    const r = await get(path, NO_LOG);
    ok(r.status === 404, `${label}: hard 404, never a redirect home`,
       r.status + (r.status >= 300 && r.status < 400 ? ` — REDIRECTED to ${r.location}` : ''));
  }

  // ── /go/part/<product id> — the unpaid link to a part's own store ──────
  // Same edge function, second shape. The destination is products.url, read
  // from the database; a discontinued part and an unknown id share the 404.
  // x-go-no-log on every request, as above: a maker click is a number we
  // take to that maker, and this script must not be in it.
  console.log('\n── /go/part/ click layer');
  const partLive = await (async () => {
    const res = await fetch(
      `${SB_URL}/rest/v1/products?select=id,url&is_discontinued=eq.false&url=like.http*&limit=1`,
      { headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}` } },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  })();
  const partGone = await (async () => {
    const res = await fetch(
      `${SB_URL}/rest/v1/products?select=id,url&is_discontinued=eq.true&url=like.http*&limit=1`,
      { headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}` } },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  })();
  ok(!!partLive, 'found a live part with a url to exercise /go/part/ with');
  if (partLive) {
    const r = await get('/go/part/' + partLive.id, NO_LOG);
    ok(r.status === 302, '/go/part/<live id>: 302', r.status);
    ok(r.location === partLive.url, '302 Location is products.url byte for byte',
       r.location === partLive.url ? 'identical' : `got ${r.location}\n        want ${partLive.url}`);
    ok(/no-store/.test(r.cacheControl || ''), 'not cacheable', r.cacheControl);
    ok(r.goLog === 'skipped', 'click was NOT logged (x-go-no-log honoured)', r.goLog);
    ok(r.goKey === 'ok', 'service key still reported on this shape', r.goKey);
  }
  // A discontinued part still has a product page (old builds keep their
  // links) but no buy button — so its /go/part/ must be a 404, not a
  // redirect to a page for something nobody can buy. Two exist today; if
  // none did, this would be a skip and say so, not a silent pass.
  if (partGone) {
    const r = await get('/go/part/' + partGone.id, NO_LOG);
    ok(r.status === 404, '/go/part/<discontinued id>: hard 404', r.status +
       (r.status >= 300 && r.status < 400 ? ` — REDIRECTED to ${r.location}` : ''));
  } else {
    note('discontinued case not exercised', 'no discontinued product with a url');
  }
  for (const [label, path] of [
    ['/go/part/<unknown uuid>',   '/go/part/00000000-0000-4000-8000-000000000000'],
    ['/go/part/nope',             '/go/part/nope'],
    ['/go/part (no id)',          '/go/part'],
    ['/go/x/<uuid> (not a shape)', '/go/x/00000000-0000-4000-8000-000000000000'],
  ]) {
    const r = await get(path, NO_LOG);
    ok(r.status === 404, `${label}: hard 404, never a redirect home`,
       r.status + (r.status >= 300 && r.status < 400 ? ` — REDIRECTED to ${r.location}` : ''));
  }
}

// ── buy rows on the served part page: no dead ends, honest disclosure ───
// Three parts are picked from the database with the public key — one with no
// partner listing at all, one with a listing on some options only, one with
// a listing on every option — and the SERVED HTML of each is read. Asserted:
// a part with a url never renders "No listing yet"; a maker button goes
// through /go/part/ and is nofollow without sponsored; the disclosure line
// matches what the buy area contains. The functions build this at request
// time, so only the wire can confirm it — same reason as everything above.
{
  console.log('\n── part pages: maker buttons and disclosure');
  const { CATEGORY_META } = await import('../netlify/functions/_category-meta.mjs');
  const res = await fetch(`${SB_URL}/rest/v1/products?select=id,slug,category,url,` +
    encodeURIComponent('product_variants!product_variants_product_id_fkey(id,affiliate_links(id))') +
    '&is_discontinued=eq.false&product_variants.retired_at=is.null&product_variants.affiliate_links.retired_at=is.null' +
    '&order=slug.asc&limit=5000',
    { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
  const rows = res.ok ? await res.json() : [];
  ok(Array.isArray(rows) && rows.length > 0, 'products with their listings readable with the public key', res.status);

  const classify = (p) => {
    const vs = p.product_variants || [];
    const listed = vs.filter((v) => (v.affiliate_links || []).length).length;
    if (!vs.length) return null;
    if (listed === 0) return 'maker-only';
    if (listed === vs.length) return 'partner-only';
    return 'mixed';
  };
  const hasUrl = (p) => /^https?:\/\//i.test(p.url || '');
  const pick = (kind, needUrl) => rows.find((p) => classify(p) === kind && (!needUrl || hasUrl(p)) && CATEGORY_META[p.category]);
  const EXPECT = {
    'maker-only':   "These links go straight to the seller&#39;s own store. Gunforma earns nothing on them.",
    'mixed':        "Gunforma may earn a commission on retailer links. Links to a maker&#39;s own store earn us nothing.",
    'partner-only': 'Gunforma may earn a commission on purchases made through these links.',
  };
  const ALL = Object.values(EXPECT);

  for (const kind of ['maker-only', 'mixed', 'partner-only']) {
    const p = pick(kind, kind !== 'partner-only');
    if (!p) { ok(false, `found a ${kind} part to check`, 'none in the catalog'); continue; }
    const path = '/parts/' + CATEGORY_META[p.category][0] + '/' + p.slug;
    const r = await get(path);
    ok(r.status === 200, `${kind}: ${path}: 200`, r.status);
    const makerTags   = [...r.body.matchAll(/<a\b[^>]*href="\/go\/part\/[^>]*>/g)].map((m) => m[0]);
    const partnerTags = [...r.body.matchAll(/<a\b[^>]*href="\/go\/(?!part\/)[^>]*>/g)].map((m) => m[0]);
    if (kind !== 'partner-only') {
      ok(!r.body.includes('No listing yet'), `${kind}: never renders "No listing yet" when a url exists`);
      ok(makerTags.length > 0, `${kind}: renders a /go/part/ button`, makerTags.length);
      ok(makerTags.every((t) => /rel="noopener nofollow"/.test(t) && !/sponsored/.test(t)),
         `${kind}: maker buttons are nofollow and never sponsored`, makerTags[0]);
      ok(makerTags.every((t) => t.includes('/go/part/' + p.id)), `${kind}: maker buttons name THIS product`, p.id);
      // Verbatim from the page: the label the reader sees.
      note('maker label', (r.body.match(/\/go\/part\/[^>]*>([^<]+)</) || [])[1]);
    } else {
      ok(makerTags.length === 0, `${kind}: no /go/part/ button on a fully-listed part`, makerTags.length);
    }
    ok((kind === 'maker-only') === (partnerTags.length === 0),
       `${kind}: partner buttons ${kind === 'maker-only' ? 'absent' : 'present'}`, partnerTags.length);
    ok(partnerTags.every((t) => /rel="noopener sponsored nofollow"/.test(t)),
       `${kind}: partner buttons keep their rel unchanged`);
    const found = ALL.filter((t) => r.body.includes(t));
    ok(found.length === 1 && found[0] === EXPECT[kind],
       `${kind}: disclosure line matches the buy area`, found.length ? found.map((t) => t.slice(0, 40) + '…').join(' | ') : 'no disclosure');
    note('part', p.slug);
  }

  // The one live part with no listing AND no url keeps its non-link state —
  // and no disclosure at all, because there is nothing to disclose.
  const bare = rows.find((p) => classify(p) === 'maker-only' && !hasUrl(p) && CATEGORY_META[p.category]);
  if (bare) {
    const path = '/parts/' + CATEGORY_META[bare.category][0] + '/' + bare.slug;
    const r = await get(path);
    ok(r.status === 200 && r.body.includes('No listing yet') && !r.body.includes('/go/'),
       `no-url part keeps "No listing yet" and no /go/ link`, bare.slug);
    ok(!ALL.some((t) => r.body.includes(t)), 'no-url part carries no disclosure line');
  } else {
    note('no-url case not exercised', 'every unlisted part has a url now');
  }
}

// ── /fit/ — the guide pages ────────────────────────────────────────────
// The live set comes from the same registry guide-page.mjs serves and
// sitemap.mjs lists, so this exercises exactly the pages that claim to
// exist — a page added to the registry without content (or vice versa)
// fails the build earlier, in scripts/check-guide-content.mjs.
{
  console.log('\n── /fit/ guide pages');
  const { GUIDE_PAGES, guidePath, hubPath, isLiveGunHub } = await import('../netlify/functions/_guide-meta.mjs');

  for (const p of GUIDE_PAGES) {
    const path = guidePath(p.family, p.gun);
    const r = await get(path);
    ok(r.status === 200, `${path}: 200`, r.status);
    ok(r.canon.length === 1, `${path}: exactly one canonical`, r.canon.length);
    ok(r.canon[0] === 'https://gunforma.com' + path,
       `${path}: canonical is the apex /fit/ form`, r.canon[0]);
    ok(/application\/ld\+json/.test(r.body), `${path}: JSON-LD present`);
    ok(r.body.includes('href="/go/'), `${path}: buy links go through /go/`);
    // The other direction of "links in both directions": a fit page links UP
    // to its hub. #120 asserted hub → fit and shipped without this one, so
    // the hub was reachable from nowhere a fit-page reader could see.
    if (isLiveGunHub(p.gun)) {
      ok(r.body.includes('href="' + hubPath(p.gun) + '"'),
         `${path}: links up to its hub ${hubPath(p.gun)}`);
    }
    // Recorded, not asserted — live counts are time-dependent facts.
    note('optics on page', r.guideOptics + ' (' + r.guideFresh + ' fresh-priced)');
  }

  for (const [label, path] of [
    ['/fit/p365/red-dots/<unknown gun>', '/fit/p365/red-dots/p999'],
    ['/fit/p365/<unknown family>/p365-xl', '/fit/p365/nope/p365-xl'],
    ['/fit/<wrong platform>/red-dots/p365-xl', '/fit/glock/red-dots/p365-xl'],
    ['/fit/p365/red-dots (no gun)', '/fit/p365/red-dots'],
  ]) {
    const r = await get(path);
    ok(r.status === 404, `${label}: hard 404`, r.status);
  }
}

// ── /gg/ — every Gun Guide's own page ───────────────────────────────────
// One PUBLISHED Gunforma guide, asked of PostgREST with the public key (the
// read guide-share.mjs and the sitemap make), on the wire: both URL shapes
// 200 with one apex canonical built from the title, indexable, a real H1,
// /parts/ links, buy rows through /go/ only, the live total, and the Guides
// item active. Then the refusals: a uuid no guide has is a 404, and a path
// with no uuid is a 404 — never a 200 under a URL we did not mean to serve.
// A miss on the read is a FAIL, not a skip: four guides are published.
{
  console.log('\n── /gg/ Gun Guide pages');
  const { gunGuidePath, gunGuideUrl } = await import('../netlify/functions/_guide-url.mjs');
  const res = await fetch(`${SB_URL}/rest/v1/guides?select=id,title,parts_snapshot&is_published=eq.true&order=title.asc&limit=1`,
    { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
  const rows = res.ok ? await res.json() : null;
  const g = Array.isArray(rows) && rows[0];
  ok(!!g, 'a published Gunforma guide is readable with the public key', res.status);
  if (g) {
    const path = gunGuidePath(g.id, g.title);
    const canon = gunGuideUrl(g.id, g.title);
    for (const p of [path, '/gg/' + g.id]) {
      const r = await fetch(origin + p, { redirect: 'manual' });
      const body = await r.text();
      const canons = [...body.matchAll(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/g)].map((m) => m[1]);
      ok(r.status === 200, `${p}: 200`, r.status);
      ok(canons.length === 1 && canons[0] === canon, `${p}: one canonical, the apex /gg/<slug>-<uuid> from the title`, canons.join(' '));
      ok(r.headers.get('x-guide-share') === 'curated' && r.headers.get('x-guide-share-index') === 'index' &&
         !/name=["']robots["'][^>]*noindex/.test(body),
         `${p}: a published Gunforma guide is indexable`, r.headers.get('x-guide-share') + '/' + r.headers.get('x-guide-share-index'));
      ok(body.includes('<h1>' + escHtml(g.title) + '</h1>'), `${p}: the H1 is the guide's title`);
      ok(/class="nav-link active" href="gunforma-builds\.html">Builds</.test(body), `${p}: Builds (Build Templates' dropdown) is the active nav item`);
      const parts = Number(r.headers.get('x-guide-share-parts'));
      const buys = Number(r.headers.get('x-guide-share-buy'));
      const snapshot = Array.isArray(g.parts_snapshot) ? g.parts_snapshot.filter(Boolean).length : 0;
      ok(parts === snapshot, `${p}: every saved part is served`, parts + ' of ' + snapshot);
      ok((body.match(/href="\/parts\//g) || []).length >= 1, `${p}: parts link to their /parts/ pages`);
      const buyAnchors = [...body.matchAll(/<a [^>]*rel="[^"]*nofollow[^"]*"[^>]*>/g)].map((m) => m[0]);
      ok(buyAnchors.length === buys && buyAnchors.every((a) => /href="\/go\//.test(a)),
         `${p}: every buy row goes through /go/`, buyAnchors.length + ' anchors, header says ' + buys);
      const priced = r.headers.get('x-guide-share-priced');
      ok(priced === 'none' || body.includes('<strong>' + escHtml(priced) + '</strong>'),
         `${p}: the live total the header claims is on the page`, priced);
    }
    const missing = await fetch(origin + '/gg/no-such-guide-00000000-0000-4000-8000-000000000000', { redirect: 'manual' });
    ok(missing.status === 404, '/gg/<unknown uuid>: 404', missing.status);
    const noId = await fetch(origin + '/gg/not-a-guide', { redirect: 'manual' });
    ok(noId.status === 404, '/gg/<no uuid>: 404', noId.status);

    // The share image: the collage the page names (guide-og.mjs), fetched
    // from THIS origin and decoded — a PNG of exactly the size the page
    // declares, rendered (not the og-default.png fallback), and no redirect
    // on the way (the page and the image agree on the hash). A stale hash
    // 301s to the current one; an unknown uuid is a 404.
    const { GG_OG_W, GG_OG_H, GG_OG_PREFIX, ogImagePath } = await import('../netlify/functions/_guide-og.mjs');
    const SITE = 'https://gunforma.com';
    const page = await (await fetch(origin + path)).text();
    const tag = (prop) => (page.match(new RegExp(`<meta property="${prop}" content="([^"]*)"`)) || [])[1];
    const img = tag('og:image') || '';
    ok(img.startsWith(SITE + GG_OG_PREFIX + g.id + '-'), `${path}: og:image is the guide's collage`, img);
    ok(tag('og:image:width') === String(GG_OG_W) && tag('og:image:height') === String(GG_OG_H) && tag('og:image:type') === 'image/png',
       `${path}: og:image declared ${GG_OG_W}x${GG_OG_H} image/png`,
       tag('og:image:width') + 'x' + tag('og:image:height') + ' ' + tag('og:image:type'));
    if (img.startsWith(SITE + GG_OG_PREFIX)) {
      const r = await fetch(img.replace(SITE, origin), { redirect: 'manual', headers: { 'User-Agent': 'facebookexternalhit/1.1' } });
      const buf = Buffer.from(await r.arrayBuffer());
      const png = buf[0] === 0x89 && buf[1] === 0x50 ? { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) } : null;
      ok(r.status === 200, 'the collage answers 200 at the URL the page names (no stale-hash hop)', r.status);
      ok((r.headers.get('content-type') || '').startsWith('image/png'), 'the collage is served as image/png', r.headers.get('content-type'));
      ok(r.headers.get('x-gg-og') === 'rendered', 'the collage rendered, not the og-default.png fallback',
         (r.headers.get('x-gg-og') || '<none>') + (r.headers.get('x-gg-og-reason') ? ' — ' + r.headers.get('x-gg-og-reason') : ''));
      ok(!!png && png.w === GG_OG_W && png.h === GG_OG_H, `the decoded bytes are ${GG_OG_W}x${GG_OG_H}`, png ? png.w + 'x' + png.h : 'not a PNG');
      note('collage photos loaded', r.headers.get('x-gg-og-photos'));
      const stale = await fetch(origin + ogImagePath(g.id, '0000000000'), { redirect: 'manual' });
      ok(stale.status === 301 && (stale.headers.get('location') || '').endsWith(img.slice(SITE.length)),
         'a stale collage hash 301s to the current one', stale.status + ' → ' + stale.headers.get('location'));
      const gone = await fetch(origin + ogImagePath('00000000-0000-4000-8000-000000000000', '0000000000'), { redirect: 'manual' });
      ok(gone.status === 404, 'the collage of an unknown uuid is a 404', gone.status);
    }
  }
}

// ── /l/ — Armory build share links ──────────────────────────────────────
// One Armory build (gun_guides), on the wire: once *_armory_share_links.sql
// is applied its /gg/ address 301s to /l/<share_id>, and the /l/ page
// serves 200 with noindex BOTH ways (header and meta) and its own /l/
// canonical — it is never in the sitemap, so noindex is all that stands
// between a shared link and the index. Before the migration (share_id
// probe refused) the /gg/ page must still serve, noindex, exactly as
// before — never a 503 over a page that can render. No builds yet: skipped.
{
  console.log('\n── /l/ Armory build share links');
  const res = await fetch(`${SB_URL}/rest/v1/gun_guides?select=id,title&is_removed=eq.false&order=created_at.asc&limit=1`,
    { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
  const rows = res.ok ? await res.json() : null;
  const b = Array.isArray(rows) && rows[0];
  if (!b) {
    console.log('   (no Armory builds yet — skipped)');
  } else {
    const probe = await fetch(`${SB_URL}/rest/v1/gun_guides?select=share_id&id=eq.${b.id}&limit=1`,
      { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
    const share = probe.ok ? (((await probe.json())[0] || {}).share_id || null) : null;
    const gg = await fetch(origin + '/gg/' + b.id, { redirect: 'manual' });
    if (!share) {
      ok(gg.status === 200 && gg.headers.get('x-robots-tag') === 'noindex',
         '/gg/<armory build> pre-migration: served as before, noindex', gg.status + '/' + gg.headers.get('x-robots-tag'));
    } else {
      ok(gg.status === 301 && gg.headers.get('location') === 'https://gunforma.com/l/' + share,
         '/gg/<armory build>: 301 to its /l/ page', gg.status + ' → ' + gg.headers.get('location'));
      const r = await fetch(origin + '/l/' + share, { redirect: 'manual' });
      const body = await r.text();
      ok(r.status === 200 && r.headers.get('x-armory-share') === 'build', `/l/${share}: 200, the share page`, r.status);
      ok(r.headers.get('x-robots-tag') === 'noindex' && /name=["']robots["'][^>]*noindex/.test(body),
         `/l/${share}: noindex, header and meta`, r.headers.get('x-robots-tag'));
      const canons = [...body.matchAll(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/g)].map((m) => m[1]);
      ok(canons.length === 1 && canons[0] === 'https://gunforma.com/l/' + share,
         `/l/${share}: one canonical, its own /l/ URL`, canons.join(' '));
      const bogus = await fetch(origin + '/l/zzzzzz99', { redirect: 'manual' });
      ok(bogus.status === 404, '/l/<unknown slug>: 404', bogus.status);
    }
  }
}

// ── /p365/ — the gun hubs ──────────────────────────────────────────────
// The hubs are what un-orphan the /fit/ pages, so the assertion that
// matters is not just "the hub renders" but "the hub links DOWN to its
// declared fit pages and the fit page is reachable from it". A hub that
// 200s with no links is the same orphan problem one level up.
{
  console.log('\n── /p365/ gun hubs');
  const { GUN_HUBS, GUIDE_PAGES, hubPath, guidePath, HUB_INDEX_PATH } =
    await import('../netlify/functions/_guide-meta.mjs');
  const { brandForms, hasDoubledBrand } = await import('../netlify/functions/_display-name.mjs');
  // The brands a row may open with, read with the public key. When the
  // read fails the brand assertions are skipped and said to be — never
  // passed on a guess.
  const BRANDS = await (async () => {
    const res = await fetch(`${SB_URL}/rest/v1/manufacturers?select=name&order=name.asc&limit=1000`,
      { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
    const rows = res.ok ? await res.json() : null;
    const names = Array.isArray(rows) ? rows.map((m) => m && m.name).filter(Boolean) : null;
    ok(Array.isArray(names) && names.length > 0, 'manufacturers readable with the public key', res.status + ', ' + (names ? names.length : 0) + ' brands');
    return names && names.length ? names : null;
  })();
  const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

  const idx = await get(HUB_INDEX_PATH);
  ok(idx.status === 200, `${HUB_INDEX_PATH}: 200`, idx.status);
  ok(idx.canon.length === 1, `${HUB_INDEX_PATH}: exactly one canonical`, idx.canon.length);
  ok(idx.canon[0] === 'https://gunforma.com' + HUB_INDEX_PATH,
     `${HUB_INDEX_PATH}: canonical is the apex form`, idx.canon[0]);
  for (const h of GUN_HUBS) {
    ok(idx.body.includes('href="' + hubPath(h.gun) + '"'),
       `${HUB_INDEX_PATH}: links to ${h.gun}`);
  }

  for (const h of GUN_HUBS) {
    const path = hubPath(h.gun);
    const r = await get(path);
    ok(r.status === 200, `${path}: 200`, r.status);
    ok(r.canon.length === 1, `${path}: exactly one canonical`, r.canon.length);
    ok(r.canon[0] === 'https://gunforma.com' + path,
       `${path}: canonical is the apex /p365/ form`, r.canon[0]);
    ok(/application\/ld\+json/.test(r.body), `${path}: JSON-LD present`);
    // The point of the page: every declared fit page for this gun is linked.
    for (const g of GUIDE_PAGES.filter((p) => p.gun === h.gun)) {
      ok(r.body.includes('href="' + guidePath(g.family, g.gun) + '"'),
         `${path}: links down to ${guidePath(g.family, g.gun)}`);
    }
    note('hub guides linked', r.hubGuides);

    // Magazines that fit: when the function served fit rows (the header
    // counts them), the section must be in the HTML with at least one
    // product link that answers 200 — a header that says "3/2" over a page
    // with no section is the exact silent failure this file exists for.
    // Zero rows (the table not applied yet, or a model with none) is noted,
    // not failed: the rule is "render nothing", and nothing is what it is.
    const magCounts = (r.hubMags || '0/0').split('/').map(Number);
    note('magazine rows served (fit/doesn\'t fit)', r.hubMags || 'header absent');
    if (magCounts[0] > 0) {
      ok(r.body.includes('id="magazines"'), `${path}: magazine section served`);
      // Every row names its brand, exactly once. "AMAG 15 SG9 15rd" told a
      // reader nothing; "Magpul Magpul AMAG …" is the fix gone wrong. Both
      // render perfectly, so the served text of each .mag-name link and
      // each "doesn't fit" link is held to open with a form of a brand in
      // `manufacturers` (full name, first word, initials or a listed alias
      // — _display-name.mjs) and to not open with that brand twice. The
      // row count must match the header: a header that says 7 over 5 rows
      // is the silent failure this file exists for.
      const rowNames = [...r.body.matchAll(/<a class="mag-name" href="[^"]*">([^<]*)<\/a>/g)].map((m) => unesc(m[1]));
      ok(rowNames.length === magCounts[0], `${path}: one .mag-name per served fit row`, rowNames.length + ' rows, header ' + magCounts[0]);
      const noFitBlock = (r.body.match(/<p class="mag-nofit">[\s\S]*?<\/p>/) || [''])[0];
      const noFitNames = [...noFitBlock.matchAll(/<a href="\/parts\/magazines\/[^"]*">([^<]*)<\/a>/g)].map((m) => unesc(m[1]));
      ok(noFitNames.length === magCounts[1], `${path}: one "doesn't fit" link per served not-compatible row`, noFitNames.length + ' links, header ' + magCounts[1]);
      if (BRANDS) {
        for (const name of [...rowNames, ...noFitNames]) {
          const brand = BRANDS.find((b) => brandForms(b).some((f) => new RegExp('^' + f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z0-9])', 'i').test(name)));
          ok(Boolean(brand), `${path}: "${name}" starts with a known brand`, brand || 'NONE');
          if (brand) ok(!hasDoubledBrand(name, brand), `${path}: "${name}" does not double its brand`, brand);
        }
        note('magazine row names', [...rowNames, ...noFitNames].join(' | '));
      }
      const magLinks = [...new Set([...r.body.matchAll(/href="(\/parts\/magazines\/[^"#?]+)"/g)].map((m) => m[1]))];
      ok(magLinks.length >= 1, `${path}: magazine section links to a product page`, magLinks.length + ' linked');
      ok(magLinks.length >= magCounts[0], `${path}: every served fit row is linked`, magLinks.length + ' of ' + magCounts[0]);
      if (magLinks.length) {
        const pr = await get(magLinks[0]);
        ok(pr.status === 200, `${path}: first magazine link ${magLinks[0]} answers 200`, pr.status);
      }
      if (magCounts[1] > 0) ok(/Doesn.{0,8}t fit the /.test(r.body), `${path}: "doesn't fit" line served for the not-compatible rows`);
    }
  }

  for (const [label, path] of [
    ['/p365/<undeclared gun>',  '/p365/p365-xmacro-comp'],
    ['/p365/<unknown slug>',    '/p365/not-a-pistol'],
    ['/p365/<too deep>',        '/p365/p365-xl/extra'],
  ]) {
    const r = await get(path);
    ok(r.status === 404, `${label}: hard 404`, r.status);
  }
}

// ── every product name goes through displayProductName() ───────────────
// The rule exists in two copies — netlify/functions/_display-name.mjs and
// js/display-name.js — and scripts/display-name.test.mjs holds them equal
// over a fixture of the catalog. This is the live half: both copies over
// every product the public key can read today, so a part added after the
// fixture was captured is covered; then the served /parts index and a
// product page, where the rule lands on the wire. "AMAG 15 SG9 …" with no
// Magpul, and "… by Magpul" after a name that already says Magpul, both
// render perfectly.
{
  console.log('\n── product names: both copies, live catalog, served pages');
  const server = await import('../netlify/functions/_display-name.mjs');
  const browser = await (async () => {
    const { readFile } = await import('node:fs/promises');
    const src = await readFile(new URL('../js/display-name.js', import.meta.url), 'utf8');
    const g = {};
    new Function('window', src)(g);
    return g;
  })();
  const res = await fetch(`${SB_URL}/rest/v1/products?select=slug,category,name,manufacturers!products_brand_id_fkey(name)&is_discontinued=eq.false&order=slug.asc&limit=1000`,
    { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
  const products = res.ok ? await res.json() : null;
  ok(Array.isArray(products) && products.length > 0, 'live products readable with the public key', res.status + ', ' + (products ? products.length : 0) + ' products');
  if (Array.isArray(products) && products.length) {
    let disagree = 0, changed = 0, doubled = 0;
    for (const p of products) {
      const brand = p.manufacturers ? p.manufacturers.name : null;
      const s = server.displayProductName({ name: p.name, brand });
      const b = browser.displayProductName({ name: p.name, brand });
      if (s !== b) { disagree++; note(`copies disagree on ${p.slug}`, `server "${s}" / browser "${b}"`); }
      if (s !== p.name) changed++;
      if (server.hasDoubledBrand(s, brand) && !server.hasDoubledBrand(p.name, brand)) { doubled++; note(`doubled brand on ${p.slug}`, s); }
    }
    ok(disagree === 0, 'js/display-name.js and _display-name.mjs agree on every live product', disagree + ' disagreement(s) over ' + products.length);
    ok(doubled === 0, 'the rule never introduces a doubled brand on a live product', doubled);
    note('live names the rule prefixes with a brand', changed + ' of ' + products.length);

    // The served /parts index: one link per product, each reading as the
    // rule says, and no trailing "— Brand" span (it would double the brand).
    const idx = await get('/parts');
    ok(idx.status === 200, '/parts: 200', idx.status);
    const unesc = (t) => t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
    const served = new Map([...idx.body.matchAll(/<li><a href="\/parts\/[^/"]+\/([^"]+)">([^<]*)<\/a><\/li>/g)].map((m) => [m[1], unesc(m[2])]));
    ok(!idx.body.includes('<span class="brand">'), '/parts: no trailing "— Brand" span on any row');
    let wrong = 0;
    for (const p of products) {
      const want = server.displayProductName({ name: p.name, brand: p.manufacturers ? String(p.manufacturers.name).replace(/\s*\([^)]*\)\s*$/, '').trim() : null });
      const got = served.get(p.slug);
      if (got !== want) { wrong++; if (wrong <= 5) note(`/parts row for ${p.slug}`, `served "${got}", expected "${want}"`); }
    }
    ok(wrong === 0, '/parts: every live product is served under its display name', wrong + ' wrong of ' + products.length);

    // The jump nav under <base href="/"/>: a bare "#barrels" resolves to
    // "/#barrels", the homepage (shipped 2026-11-22). Every in-page link must
    // name /parts, and every one must land on an id the page carries.
    const frag = auditFragments(idx.body, '/parts');
    ok(frag.bare.length === 0, '/parts: no bare "#…" href under <base href> (it would resolve to the homepage)', frag.bare.slice(0, 5).join(' ') || 'none');
    ok(frag.selfLinks.length > 0, '/parts: the category jump nav is served as /parts#<segment> links', frag.selfLinks.length);
    ok(frag.missing.length === 0, '/parts: every jump link targets a section id on the page', frag.missing.join(' ') || 'all resolve');

    // A product page whose stored name lacks its brand: the title opens
    // with the brand and never says "by <brand>" after a name that has it.
    const unbranded = products.find((p) => p.manufacturers && server.displayProductName({ name: p.name, brand: p.manufacturers.name }) !== p.name);
    const branded   = products.find((p) => p.manufacturers && server.nameCarriesBrand(p.name, p.manufacturers.name));
    for (const p of [unbranded, branded].filter(Boolean)) {
      const { CATEGORY_META } = await import('../netlify/functions/_category-meta.mjs');
      const path = '/parts/' + CATEGORY_META[p.category][0] + '/' + p.slug;
      const r = await get(path);
      const want = server.displayProductName({ name: p.name, brand: p.manufacturers.name });
      const title = unesc((r.body.match(/<title>([^<]*)<\/title>/) || ['', ''])[1]);
      ok(r.status === 200, `${path}: 200`, r.status);
      ok(title === want + ' | Gunforma', `${path}: <title> is the display name`, title);
      ok(r.body.includes('<meta property="og:title" content="' + want.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + ' | Gunforma"/>'), `${path}: og:title matches`);
      const ld = (r.body.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1];
      let ldName = null; try { ldName = JSON.parse(ld).name; } catch (e) { /* asserted below */ }
      ok(ldName === want, `${path}: JSON-LD Product.name is the display name`, ldName);
      // Decided 2026-10-21: the H1 is the display name too, and the "by
      // <maker>" line that used to sit under it is gone — with the brand in
      // the H1 it named the same maker twice.
      const h1 = unesc((r.body.match(/<h1>([^<]*)<\/h1>/) || ['', ''])[1]);
      ok(h1 === want, `${path}: <h1> is the display name`, h1);
      ok(!r.body.includes('class="brand-line"'), `${path}: no "by <maker>" line under the H1`);
      ok(!server.hasDoubledBrand(h1, p.manufacturers.name), `${path}: <h1> does not double its brand`, h1);
    }
  }
}

// ── the front door: the nav's dropdown and Armory link, the picker on / ─
// The /p365/ cluster was reachable by crawlers (sitemap) and by nobody
// else: no nav item, no homepage link. This asserts the way in on the
// wire, on a static page, a hub, a guide AND a function-rendered product
// page (the function copies are the ones a sweep of *.html misses), and
// every hub button of the homepage picker. Since 2026-10-29 the nav item
// is a hamburger-menu dropdown — one <summary>, every hub link, the index
// link — and the Armory holds the old bar slot, desktop and mobile. The
// build holds the picker and every dropdown copy to GUN_HUBS
// (scripts/check-home-picker.mjs, scripts/check-nav.mjs); this is the
// live half, so the front door cannot quietly disappear from what a
// reader is actually served.
{
  console.log('\n── front door to /p365/ and the Armory');
  const { GUN_HUBS, GUIDE_PAGES, hubPath, guidePath, HUB_INDEX_PATH } =
    await import('../netlify/functions/_guide-meta.mjs');
  const ARMORY_LINK = 'href="gunforma-armory.html">Armory</a>';
  const g0 = GUIDE_PAGES[0];
  for (const [label, path] of [
    ['static page',   '/gunforma-builds.html'],
    ['gun hub',       hubPath(GUN_HUBS[0].gun)],
    ['fit guide',     guidePath(g0.family, g0.gun)],
    ['product page',  '/parts/optics/holosun-507k-x2'],
    ['parts index',   '/parts'],
  ]) {
    const r = await get(path);
    const armory = r.body.split(ARMORY_LINK).length - 1;
    ok(r.status === 200 && armory >= 2, `${label} ${path}: Armory in desktop nav and mobile menu`, `${r.status}, ${armory} link(s)`);
    const summaries = r.body.split('<summary>Your P365</summary>').length - 1;
    ok(summaries === 1, `${label} ${path}: one "Your P365" dropdown in the menu`, `${summaries} dropdown(s)`);
    const missing = GUN_HUBS.filter((h) => !r.body.includes('href="' + hubPath(h.gun) + '">'));
    ok(missing.length === 0 && r.body.includes('href="' + HUB_INDEX_PATH + '">All P365 models'),
       `${label} ${path}: the dropdown links every hub and the index`,
       missing.length ? 'missing ' + missing.map((h) => h.gun).join(', ') : undefined);
    ok(!r.body.includes('href="/p365/">Your P365</a>'), `${label} ${path}: no flat "Your P365" bar link`);
  }
  const home = await get('/');
  ok(home.status === 200, '/: 200', home.status);
  ok(home.body.includes('What fits your P365?'), '/: picker heading in served HTML');
  for (const h of GUN_HUBS) {
    ok(home.body.includes('class="model-btn" href="' + hubPath(h.gun) + '"'), `/: picker links to ${hubPath(h.gun)}`);
  }
  ok(home.body.includes('class="model-btn more" href="' + HUB_INDEX_PATH + '"'), `/: picker links to ${HUB_INDEX_PATH}`);
  // A no-JS user agent sees the same bytes; the point is that nothing here
  // is injected after load.
  const bot = await get('/', { 'User-Agent': 'GPTBot' });
  ok(bot.status === 200 && bot.body.includes('class="model-btn" href="' + hubPath(GUN_HUBS[0].gun) + '"'),
     '/: picker present for a non-browser user agent', bot.status);
}

// ── the /fit/ cluster is no longer orphaned ────────────────────────────
// The defect this PR fixes, asserted on the wire rather than in review:
// a product page for an optic must link INTO a fit guide.
{
  console.log('\n── inbound links to /fit/');
  const { GUIDE_PAGES, guidePath } = await import('../netlify/functions/_guide-meta.mjs');
  const r = await get('/parts/optics/holosun-507k-x2');
  ok(r.status === 200, '/parts/optics/holosun-507k-x2: 200', r.status);
  const linked = GUIDE_PAGES.filter((g) => r.body.includes('href="' + guidePath(g.family, g.gun) + '"'));
  ok(linked.length > 0,
     'an optic product page links to at least one fit guide', linked.length + ' linked');
  note('fit guides linked from that product page', linked.map((g) => g.gun).join(', '));
  // Since 2026-10-20 the same "Fits these pistols" card also links UP to the
  // gun's hub — before, an optic page reached no hub but the nav index, so
  // the hubs had inbound links from the homepage picker and nothing else.
  const { hubPath, GUN_HUBS } = await import('../netlify/functions/_guide-meta.mjs');
  const hubs = GUN_HUBS.filter((h) => r.body.includes('class="fg-gun" href="' + hubPath(h.gun) + '"'));
  ok(hubs.length > 0 && hubs.length === linked.length,
     'and to the hub of every one of those models', hubs.length + ' hub links, ' + linked.length + ' guide links');
}

// ── Guides articles: /guides/<slug> (field-note.mjs) ────────────────────
// field-note.mjs serves a declared article from a Markdown file bundled
// with the function (included_files) behind a FORCED rewrite. Three things
// here can only be seen on the wire: that the forced rule beats the static
// file and the raw .md is not served; that the bundle actually carries the
// file (x-field-note-source: file, not missing); and that every part and
// pistol the blocks name exists in the catalog this origin reads
// (x-field-note-products / -fits, found/asked). A draft is asserted both
// ways: a 404 on the apex, a page on a preview.
{
  console.log('\n── field notes');
  const { FIELD_NOTES, fieldNotePath } = await import('../netlify/functions/_field-notes-meta.mjs');
  const apex = origin === 'https://gunforma.com';
  const NAV_LINK = 'href="gunforma-armory.html">Armory</a>';
  const NOINDEX = /<meta[^>]+name=["']robots["'][^>]+noindex/i;
  const same = (ratio) => { const [a, b] = String(ratio || '').split('/'); return a !== undefined && a === b; };

  let r = await get('/guides/not-an-article');
  ok(r.status === 404 && r.fieldNote === 'none', '/guides/<undeclared>: the function\'s own 404', `${r.status}, x-field-note=${r.fieldNote}`);
  for (const a of FIELD_NOTES) {
    const raw = fieldNotePath(a.slug) + '.md';
    r = await get(raw);
    ok(r.status === 404 && r.fieldNote === 'none', `${raw}: the Markdown source is not served`, `${r.status}, x-field-note=${r.fieldNote}`);
  }
  for (const a of FIELD_NOTES) {
    const path = fieldNotePath(a.slug);
    r = await get(path);
    if (a.draft && apex) { ok(r.status === 404, `${path}: a draft is a 404 on the apex`, r.status); continue; }
    ok(r.status === 200, `${path}: 200${a.draft ? ' (draft, off the apex)' : ''}`, r.status);
    ok(r.fnSource === 'file', `${path}: the Markdown file is in the bundle`, `x-field-note-source=${r.fnSource}`);
    ok(r.canon.length === 1 && r.canon[0] === 'https://gunforma.com' + path, `${path}: one apex canonical`, r.canon.join(' | ') || 'none');
    ok(r.body.split(NAV_LINK).length - 1 >= 2, `${path}: the shared nav, desktop and mobile`);
    ok(r.body.includes('"@type":"Article"'), `${path}: Article JSON-LD`);
    ok(r.body.split('cloudflareinsights').length - 1 === 1, `${path}: analytics tag once`);
    ok(same(r.fnProducts), `${path}: every part a block names is in the catalog`, `x-field-note-products=${r.fnProducts}`);
    ok(same(r.fnFits), `${path}: every fit block resolved its part and pistol`, `x-field-note-fits=${r.fnFits}`);
    if (a.draft) ok(NOINDEX.test(r.body) && r.cacheControl === 'no-store', `${path}: draft is noindex and no-store`, r.cacheControl);
    else ok(!NOINDEX.test(r.body) && /s-maxage/.test(r.cacheControl || ''), `${path}: live article is indexable and cached`, r.cacheControl);
    // The page furniture, held on the served HTML by the same audit the
    // build's test runs on stubbed pages: unique ids, every TOC href
    // resolving, one h1, the ItemList matching the ::rank cards, no draft
    // in Related field notes, no Review/AggregateRating.
    const problems = auditFieldNotePage(r.body, a.slug);
    ok(problems.length === 0, `${path}: page furniture holds (TOC, ids, h1, ItemList, related)`, problems.join('; '));
    note(`${path}: furniture`, `toc=${r.fnToc} itemlists=${r.fnItemLists} related=${r.fnRelated}`);
    // …and every ItemList url answers 200 on this origin — the schema
    // must never point a crawler at a part page that is not there.
    const ld = (r.body.match(/<script type="application\/ld\+json">(.*?)<\/script>/s) || [])[1];
    let urls = [];
    try { urls = (JSON.parse(String(ld).replaceAll('\\u003c', '<'))['@graph'] || []).filter((n) => n['@type'] === 'ItemList').flatMap((l) => l.itemListElement.map((i) => i.url)); } catch { /* the audit above already failed it */ }
    for (const u of urls) {
      const pr = await get(u.replace('https://gunforma.com', ''));
      ok(pr.status === 200, `  ItemList url ${u.replace('https://gunforma.com', '')}: 200`, pr.status);
    }
  }
}

// ── one URL per page: the bare forms 301 to the .html canonical ──────────
// Every static page declares its .html form canonical, and Netlify also
// answered the extensionless form at 200, so each content page had two live
// addresses (2026-10-20). The bare form is a forced 301 in netlify.toml now;
// the home page goes the other way (/index.html → /). The /builds, /build
// and /field-notes aliases, which pointed at indexable content, are 301s
// too. Asserted on the wire because a forced rule is the only kind that
// beats Netlify's implicit .html lookup, and whether it does is not
// something a local run can see.
{
  console.log('\n── one URL per page');
  for (const [from, to] of [
    ['/index.html',             '/'],
    ['/gunforma-builds',        '/gunforma-builds.html'],
    ['/gunforma-parts-catalog', '/gunforma-parts-catalog.html'],
    ['/gunforma-legal',         '/gunforma-legal.html'],
    ['/privacy-policy',         '/privacy-policy.html'],
    ['/terms-of-service',       '/terms-of-service.html'],
    ['/builder-agreement',      '/builder-agreement.html'],
    ['/how-gunforma-checks-parts', '/how-gunforma-checks-parts.html'],
    ['/guides',                 '/guides.html'],
    ['/guides/',                '/guides.html'],
    ['/build-templates',        '/build-templates.html'],
    ['/build-templates/',       '/build-templates.html'],
    ['/builds',                 '/gunforma-builds.html'],
    ['/build',                  '/gunforma-builds.html'],
    ['/gunforma-post-build-v6.html', '/gunforma-post-build.html'],
  ]) {
    const r = await get(from);
    const loc = (r.location || '').replace(/^https?:\/\/[^/]+/, '');
    ok(r.status === 301, `${from}: 301`, r.status);
    ok(loc === to, `  -> ${to}`, r.location);
  }
  for (const p of ['/gunforma-builds.html', '/gunforma-parts-catalog.html', '/gunforma-legal.html', '/guides.html', '/build-templates.html', '/how-gunforma-checks-parts.html']) {
    const r = await get(p);
    ok(r.status === 200 && r.canon[0] === 'https://gunforma.com' + p, `${p}: 200 and canonical to itself`, r.status + ' ' + (r.canon[0] || 'none'));
  }
}

// ── the moved URLs: one hop to the new address, never a 200 ────────────
// 2026-12: the blog index and articles moved from /field-notes to /guides,
// and the templates gallery from gunforma-gun-guides.html to
// build-templates.html, so the URLs match the nav labels. Every old address
// must 301 straight to its final one (the Location itself answers 200, not
// another 301), and the Markdown source must never answer 200 from either
// prefix. Asserted for every declared live article.
{
  console.log('\n── moved URLs');
  const { FIELD_NOTES, fieldNotePath } = await import('../netlify/functions/_field-notes-meta.mjs');
  const pairs = [
    ['/field-notes',               '/guides.html'],
    ['/field-notes/',              '/guides.html'],
    ['/field-notes.html',          '/guides.html'],
    ['/gunforma-gun-guides.html',  '/build-templates.html'],
    ['/gunforma-gun-guides',       '/build-templates.html'],
  ];
  for (const a of FIELD_NOTES.filter((n) => !n.draft)) {
    pairs.push(['/field-notes/' + a.slug, fieldNotePath(a.slug)]);
    pairs.push(['/field-notes/' + a.slug + '.md', fieldNotePath(a.slug) + '.md']);
  }
  for (const [from, to] of pairs) {
    const r = await get(from);
    const loc = (r.location || '').replace(/^https?:\/\/[^/]+/, '');
    ok(r.status === 301 && loc === to, `${from}: 301 -> ${to}`, `${r.status} ${r.location || ''}`);
    const t = await get(to);
    if (to.endsWith('.md')) {
      ok(t.status === 404 && !/^---\n/.test(t.body || ''), `  ${to}: 404, never the Markdown`, t.status);
    } else {
      ok(t.status === 200, `  ${to}: 200 in one hop`, t.status);
      ok(t.canon.length === 1 && t.canon[0] === 'https://gunforma.com' + to, `  ${to}: canonical to itself`, t.canon.join(' | ') || 'none');
    }
  }
}

// ── the Community Builds / Build Templates switch, as served ───────────
// gunforma-builds.html is served by builds-page.mjs with cards injected, so
// the header a reader gets is the function's output, not the file. Both
// pages must serve the switch with aria-current on their own segment, the
// page title and the "+ Post your build" / Armory button.
{
  console.log('\n── builds switch');
  for (const [p, own, title, btn] of [
    ['/gunforma-builds.html', 'gunforma-builds.html', 'Community Builds', 'href="gunforma-post-build.html">+ Post your build</a>'],
    ['/build-templates.html', 'build-templates.html', 'Build Templates', 'href="gunforma-armory.html">Build yours in the Armory'],
  ]) {
    const r = await get(p);
    const sw = (r.body.match(/<div class="bswitch"[^>]*>[\s\S]*?<\/div>/) || [''])[0];
    ok(r.status === 200 && /href="gunforma-builds\.html"/.test(sw) && /href="build-templates\.html"/.test(sw), `${p}: serves the builds switch`, r.status);
    ok(new RegExp('href="' + own.replace('.', '\\.') + '" aria-current="page"').test(sw) && (sw.match(/aria-current/g) || []).length === 1,
       `  aria-current on its own segment only`);
    ok(r.body.includes('<div class="page-title">' + title + '</div>') && r.body.includes('<div class="page-sub">') && r.body.includes(btn),
       `  title "${title}", description and button served`);
  }
}

// ── app screens are noindex; content is not ──────────────────────────────
// A noindex that lands on a content page is the quietest way to lose it,
// and the bare profile page (an app screen) is the same file /u/<username>
// is served from — profile-og.mjs must strip the tag it carries.
{
  console.log('\n── robots meta');
  const NOINDEX = /<meta[^>]+name=["']robots["'][^>]+noindex/i;
  for (const p of ['/gunforma-signin.html', '/gunforma-post-build.html', '/gunforma-profile.html', '/gunforma-admin-queue.html']) {
    const r = await get(p);
    ok(r.status === 200 && NOINDEX.test(r.body), `${p}: noindex`, r.status);
  }
  const { GUN_HUBS, hubPath } = await import('../netlify/functions/_guide-meta.mjs');
  for (const p of [hubPath(GUN_HUBS[0].gun), '/parts/optics/holosun-507k-x2', '/gunforma-builds.html']) {
    const r = await get(p);
    ok(r.status === 200 && !NOINDEX.test(r.body), `${p}: no noindex`, r.status);
  }
}

// ── admin pages: an X-Robots-Tag on every one, and Creators moved ─────────
// The meta tag only works once a crawler fetches the HTML; the header also
// covers anything that is not a page. /admin and /admin-post are 200
// rewrites, so they carry their own path. The creators page became Outreach
// (2026-12-05) and its old addresses 301 there.
{
  console.log('\n── admin pages');
  for (const p of ['/gunforma-admin-queue.html', '/gunforma-admin-outreach.html', '/gunforma-admin-security.html', '/admin', '/admin-post']) {
    const r = await get(p);
    ok(/noindex/i.test(r.robotsHeader || ''), `${p}: X-Robots-Tag noindex`, `${r.status} ${r.robotsHeader || 'none'}`);
  }
  for (const from of ['/gunforma-admin-creators.html', '/gunforma-admin-creators']) {
    const r = await get(from);
    const loc = (r.location || '').replace(/^https?:\/\/[^/]+/, '');
    ok(r.status === 301 && loc === '/gunforma-admin-outreach.html', `${from}: 301 -> /gunforma-admin-outreach.html`, `${r.status} ${r.location || ''}`);
  }
}

// ── magazines link back up to the hubs ─────────────────────────────────
// The mirror of the hub section: a magazine product page with fit rows
// must serve its "Fits" links, each to a live hub that answers 200. Asked
// of PostgREST first with the public key, so the assertion is conditional
// on rows existing (the table may not be applied yet) and never on a guess.
{
  console.log('\n── magazines → hubs');
  const slug = 'sig-sauer-p365-17rd-mag';
  const pres = await fetch(`${SB_URL}/rest/v1/magazine_housing_fit?select=housing_class,fit,products!magazine_housing_fit_magazine_product_id_fkey(slug)&products.slug=eq.${slug}`,
    { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
  const fitRows = pres.ok ? (await pres.json()).filter((x) => x.products && x.fit !== 'not_compatible') : [];
  note('fit rows for ' + slug + ' (PostgREST ' + pres.status + ')', fitRows.length);
  const r = await get('/parts/magazines/' + slug);
  ok(r.status === 200, `/parts/magazines/${slug}: 200`, r.status);
  if (fitRows.length) {
    ok(r.body.includes('class="fitguides mag-fits"'), `/parts/magazines/${slug}: "Fits" section served`);
    const hubLinks = [...new Set([...r.body.matchAll(/class="fitguides mag-fits"[\s\S]*?<\/div>/g)].flatMap((m) => [...m[0].matchAll(/href="(\/p365\/[^"]+)"/g)].map((x) => x[1])))];
    ok(hubLinks.length >= 1, `/parts/magazines/${slug}: links up to at least one hub`, hubLinks.length + ' linked');
    for (const h of hubLinks) {
      const hr = await get(h);
      ok(hr.status === 200, `/parts/magazines/${slug}: hub ${h} answers 200`, hr.status);
    }
  }
}

// ── every category that has a product is on every list ───────────────────
// scripts/check-categories.mjs holds the lists to one another at build time,
// but the build cannot see the database (the API description is closed to
// the public key). This is the live half: read every products.category in
// use, with the same public key and the same visibility a visitor has, and
// fail when one is missing from _category-meta.mjs — its products would have
// no /parts/ address, no catalog name and no builder section. A category
// with no products cannot be hidden from anyone, so it is not asserted.
// Then one product per category must answer 200 at its /parts/ address —
// a live one: a discontinued part may 301 to its successor (netlify.toml).
{
  console.log('\n── categories in use');
  const { CATEGORY_META } = await import('../netlify/functions/_category-meta.mjs');
  const res = await fetch(`${SB_URL}/rest/v1/products?select=category,slug&is_discontinued=eq.false&order=slug.asc&limit=5000`,
    { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
  const rows = res.ok ? await res.json() : null;
  ok(Array.isArray(rows) && rows.length > 0, 'products readable with the public key', res.status);
  const firstByCat = new Map();
  for (const r of rows || []) if (!firstByCat.has(r.category) && r.slug) firstByCat.set(r.category, r.slug);
  for (const cat of [...new Set((rows || []).map((r) => r.category))].sort()) {
    ok(Boolean(CATEGORY_META[cat]), `category '${cat}' (has products) is in the category lists`,
       CATEGORY_META[cat] ? CATEGORY_META[cat][1] : 'MISSING');
  }
  for (const [cat, slug] of firstByCat) {
    if (!CATEGORY_META[cat]) continue;
    const path = '/parts/' + CATEGORY_META[cat][0] + '/' + slug;
    const r = await get(path);
    ok(r.status === 200, `${path}: 200`, r.status);
  }
  note('categories with products', [...firstByCat.keys()].length + ' of ' + Object.keys(CATEGORY_META).length);
}

// ── discontinued parts redirect to their successor; moved parts to their ──
// ── new address ─────────────────────────────────────────────────────────
// The rules are exact paths in netlify.toml, above the /parts/* rewrite. If
// one slips below it, product-page.mjs answers instead and the old page
// renders at 200 — so assert the 301 and its target on the wire. The TTI
// pair is a category move (basepad -> magazine), not a discontinuation.
{
  console.log('\n── discontinued and moved parts');
  for (const [from, to] of [
    ['/parts/triggers/ramm-tactical-leverage-c-p365',  '/parts/triggers/ramm-tactical-leverage-trigger-p365'],
    ['/parts/triggers/ramm-tactical-leverage-nc-p365', '/parts/triggers/ramm-tactical-leverage-trigger-p365'],
    ['/parts/basepads/tti-xmacro-completed-mag-w-basepad', '/parts/magazines/tti-xmacro-completed-mag-w-basepad'],
    ['/parts/safety-selectors/sig-sauer-manual-safety-parts-kit-black-p365', '/parts/safety-selectors/sig-sauer-manual-safety-kit-p365'],
    ['/parts/frames/icarus-precision-311-fuse-sl', '/parts/frames/icarus-precision-311-fuse'],
    // The ARC Reactor 365F is a FUSE slide; the fitment-tiers migration moves
    // its slug off ...-p365-xmacro. The redirect deploys with the code, so the
    // target answers 404 until `supabase db push --linked` runs — a scheduled
    // red here in that window means the push is overdue, which is the point.
    ['/parts/slides/arc-division-reactor-365f-p365-xmacro', '/parts/slides/arc-division-reactor-365f-p365-fuse'],
    // The SIG factory RSA, renamed the day it was added (2026-11-17) off a
    // slug that named the guns instead of the part. Same deploy-before-push
    // window as the ARC rename above.
    ['/parts/recoil-springs/sig-sauer-xmacro-p365xl', '/parts/recoil-springs/sig-sauer-recoil-spring-assembly-p365xl'],
  ]) {
    const r = await get(from);
    const loc = (r.location || '').replace(/^https?:\/\/[^/]+/, '');
    ok(r.status === 301, `${from}: 301`, r.status);
    ok(loc === to, `  -> ${to}`, r.location);
    const t = await get(to);
    ok(t.status === 200, `  and ${to} answers 200`, t.status);
  }
}

// ── discontinued parts stay live ───────────────────────────────────────
// Alex's policy (2026-10-30): a discontinued part's page answers 200, says
// "Discontinued", sells nothing, and names the maker's successor
// (products.replaced_by_id) or similar parts — and /parts links it, in its
// collapsed Discontinued list. Every discontinued part whose address does
// not 301 is walked. A replaced part's card must link the successor the
// database names; before the column exists every page says similar.
{
  console.log('\n── discontinued parts stay live');
  const { PART_REDIRECTS } = await import(new URL('../netlify/functions/_part-redirects.mjs', import.meta.url));
  const { CATEGORY_META } = await import(new URL('../netlify/functions/_category-meta.mjs', import.meta.url));
  const H = { headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}` } };
  const rest = async (q) => { const r = await fetch(`${SB_URL}/rest/v1/${q}`, H); return r.ok ? r.json() : null; };
  const disc = await rest('products?select=id,slug,category&is_discontinued=eq.true&order=slug.asc');
  ok(Array.isArray(disc), 'discontinued parts readable with the public key', (disc || []).length);
  // replaced_by_id may not exist yet (code ships before the migration).
  const succ = await rest('products?select=id,replaced_by_id&is_discontinued=eq.true&replaced_by_id=not.is.null');
  const slugById = new Map(((await rest('products?select=id,slug,category')) || []).map((p) => [p.id, p]));
  note('replaced_by_id', Array.isArray(succ) ? succ.length + ' set' : 'column not there yet');
  const index = await get('/parts');
  const discList = (index.body.match(/<details class="category discontinued"[\s\S]*?<\/details>/) || [''])[0];
  for (const p of disc || []) {
    const meta = CATEGORY_META[p.category];
    if (!meta || !p.slug) continue;
    const path = '/parts/' + meta[0] + '/' + p.slug;
    if (PART_REDIRECTS.has(path)) continue;            // a merged or never-real row: asserted as a 301 above
    const r = await get(path + '?v=' + Date.now());
    ok(r.status === 200, `${path}: 200`, r.status);
    ok(/<div class="disc-badge">Discontinued<\/div>/.test(r.body), '  says Discontinued');
    ok(!/<div class="section-title">Buy<\/div>/.test(r.body) && !r.body.includes('/go/part/' + p.id),
      '  and sells nothing of its own');
    const row = Array.isArray(succ) ? succ.find((x) => x.id === p.id) : null;
    const s = row ? slugById.get(row.replaced_by_id) : null;
    if (s) {
      const want = '/parts/' + CATEGORY_META[s.category][0] + '/' + s.slug;
      ok(r.discontinued === 'replaced:' + s.slug, '  replaced by the successor the database names', r.discontinued);
      ok(r.body.includes('<a class="successor-name" href="' + want + '"'), '  its card links ' + want);
    } else {
      ok(/^similar:\d+$/.test(r.discontinued || ''), '  no successor: similar parts', r.discontinued);
    }
    ok(discList.includes('href="' + path + '"'), '  /parts links it in its Discontinued list');
  }
}

// ── the nightly price sync is alive ─────────────────────────────────────
// max(last_checked) over live links, read fresh from PostgREST. The sync
// was dead from 2026-11-01 to 2026-11-16 — guide-og.test.mjs, swept into
// its workflow's test step by a glob, needed the root package.json's
// dependencies, which that workflow never installs — and NOTHING reported
// it: the Actions emails looked like any other red, every price just went
// quietly stale, and every buy row read "Check price". The workflow step
// is fixed (named file, not a glob); this is the alarm on the symptom, so
// the next silent death of the sync fails the scheduled run within a day.
//
// last_checked is a DATE (whole UTC days — the stale-price rule's own
// granularity), so "older than 48h" is day-granular here: today, yesterday
// and the day before pass — one missed night plus GitHub's documented
// schedule slip never false-alarms — and three days with no write fails.
{
  console.log('\n── affiliate price sync freshness');
  const res = await fetch(`${SB_URL}/rest/v1/affiliate_links?select=last_checked&retired_at=is.null&order=last_checked.desc.nullslast&limit=1`,
    { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
  const rows = res.ok ? await res.json() : null;
  const newest = Array.isArray(rows) && rows[0] ? rows[0].last_checked : null;
  const floorDate = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  ok(newest != null && newest >= floorDate,
    'a live link was price-checked in the last 48h (day-granular)',
    'newest last_checked: ' + (newest || 'none') + ', floor: ' + floorDate);
}

// ── a variant's photo is its own: no two colours share one ─────────────
// Live data, so it lives here and not in check-all.sh (same reasoning as
// check-variant-image-sku.mjs, which only sees a sibling's SKU in a
// filename). The rule from the 2026-10-21 audit: a photo sits on a variant
// only if it is the maker's image of that colour and finish; a variant with
// no real photo carries none and the pages draw its swatch. So two live
// variants of one product with a DIFFERENT colour or finish must never
// share a primary_image_url. Same colour and finish may (a 2 MOA and a 6
// MOA optic are one housing). A group shot that is the only photo a product
// has may stay on named variants, listed here with the variants and the
// reason. The variants are part of the ruling: a group that holds any other
// variant fails. (Until 2026-10-30 an entry passed any group that held the
// default, so the Anarchy composite sat on all five colours while its note
// said Black alone — catalog_approvals_photos.sql made the note true, and
// naming the variants keeps it true.)
{
  console.log('\n── variant photos: one colour, one photo');
  const SHARED_PHOTO_ALLOWED = {
    // One photo on all four finishes of the XL ported barrel: Black DLC,
    // Copper (the default), Gold and Stainless. Alex set it on all four,
    // 2026-11-22 (before that only Gold and Copper shared it, 2026-10-22).
    'fdez-werx-p365-xl-ported-barrel': {
      variants: ['fdez-werx-p365-xl-ported-barrel-copper-high-polished-copper', 'fdez-werx-p365-xl-ported-barrel-black-high-polished-black-dlc', 'fdez-werx-p365-xl-ported-barrel-gold-high-polished-gold-tin', 'fdez-werx-p365-xl-ported-barrel-stainless-steel-high-polished-stainless'],
      reason: 'one photo on all four finishes (Alex, 2026-11-22)',
    },
    // One photo on all six finishes of the XL flush barrel (Alex,
    // 2026-11-22).
    'fdez-werx-p365-xl-flush-barrel': {
      variants: ['fdez-werx-p365-xl-flush-barrel-copper-satin-copper', 'fdez-werx-p365-xl-flush-barrel-black-satin-dlc', 'fdez-werx-p365-xl-flush-barrel-blue-satin-blue', 'fdez-werx-p365-xl-flush-barrel-gold-satin-gold', 'fdez-werx-p365-xl-flush-barrel-satin-stainless-steel-satin-stainless', 'fdez-werx-p365-xl-flush-barrel-stainless-steel-high-polished-stainless'],
      reason: 'one photo on all six finishes (Alex, 2026-11-22)',
    },
    // Fdez's four-finish group shot of the FUSE flush barrel, on all four
    // variants: it shows every colour, so none is misleading (Alex,
    // 2026-11-21).
    'fdez-werx-p365-fuse-flush-barrel': {
      variants: ['fdez-werx-p365-fuse-flush-barrel-copper-high-polished-copper-rose', 'fdez-werx-p365-fuse-flush-barrel-black-high-polished-black-dlc', 'fdez-werx-p365-fuse-flush-barrel-gold-high-polished-gold', 'fdez-werx-p365-fuse-flush-barrel-stainless-steel-high-polished-stainless'],
      reason: 'Fdez four-finish group shot, shows every colour (Alex, 2026-11-21)',
    },
    // OpticsPlanet's five-plate composite stays on Black (the default);
    // Purple has its own photo and Blue, Gold and Red show the swatch.
    // One variant cannot share with itself, so this entry never excuses a
    // group: it records the ruling, and any second colour on the composite
    // fails.
    'anarchy-outdoors-slide-plate-p365': {
      variants: ['anarchy-outdoors-slide-plate-p365-black'],
      reason: 'five-colour composite kept on the default variant only (audit 2026-10-21, item 3; Alex, 2026-10-30)',
    },
    // OpticsPlanet photographs ONE black of this plate: every other colour
    // has its own -<code>-rms-main.jpg, and the Nitride's BL code 404s on
    // every image pattern (probed 2026-11-16). Black DLC (the default) and
    // Black Nitride are the same housing in the same colour, two
    // coatings, so the one photo is not misleading. Alex, 2026-11-16:
    // "if the retailer only has one photo, allowlist it with a note".
    'true-precision-p365-fuse': {
      variants: ['true-precision-p365-fuse-black-dl-rmsc', 'true-precision-p365-fuse-black-n-rmsc'],
      reason: 'OpticsPlanet has one black photo; DLC (default) and Nitride share it (Alex, 2026-11-16)',
    },
    // Norsso publishes one array photo showing all four finishes and no
    // per-finish photos (Alex, 2026-11-16). The slugs are from the
    // add-part dry run — the product is being added beside this PR, and
    // the entry fires only once it exists.
    'norsso-n365xl-bb-geo-port-bull-barrel': {
      variants: ['norsso-n365xl-bb-geo-port-bull-barrel-satin-stainless-steel', 'norsso-n365xl-bb-geo-port-bull-barrel-black', 'norsso-n365xl-bb-geo-port-bull-barrel-copper', 'norsso-n365xl-bb-geo-port-bull-barrel-gold'],
      reason: 'Norsso publishes one array photo showing all four finishes and no per-finish photos (Alex, 2026-11-16)',
    },
    // Same ruling for the standard (non-ported) bull barrel: one Norsso
    // array photo of all four finishes (…Bull_Barrel_Standard_Barrel_
    // Array…png), no per-finish photos. The slugs mirror the geo-port
    // set's four colours (Satin Stainless default, Black, Copper, Gold) —
    // the product is being added beside this PR, and the entry fires only
    // once it exists.
    'norsso-n365xl-bb-standard-bull-barrel': {
      variants: ['norsso-n365xl-bb-standard-bull-barrel-satin-stainless-steel', 'norsso-n365xl-bb-standard-bull-barrel-black', 'norsso-n365xl-bb-standard-bull-barrel-copper', 'norsso-n365xl-bb-standard-bull-barrel-gold'],
      reason: 'Norsso publishes one array photo of all four finishes (Alex, 2026-11-18)',
    },
    // The P320 pair of the same thing, found by this check on 2026-12-23
    // once the P320 barrels went live: Norsso publishes one array photo per
    // bull barrel and no per-finish photos, so every finish carries it.
    'norsso-n320c-length-9mm-standard-bull-barrel-p320': {
      variants: ['norsso-n320c-length-9mm-standard-bull-barrel-p320-satin-stainless-steel', 'norsso-n320c-length-9mm-standard-bull-barrel-p320-black', 'norsso-n320c-length-9mm-standard-bull-barrel-p320-copper', 'norsso-n320c-length-9mm-standard-bull-barrel-p320-gold'],
      reason: 'Norsso shows all four finishes in one array photo; same case as the P365 bull barrels allowed in November (Alex, 2026-12-23)',
    },
    'norsso-n320c-length-9mm-geo-port-bull-barrel-p320': {
      variants: ['norsso-n320c-length-9mm-geo-port-bull-barrel-p320-satin-stainless-steel', 'norsso-n320c-length-9mm-geo-port-bull-barrel-p320-black', 'norsso-n320c-length-9mm-geo-port-bull-barrel-p320-copper', 'norsso-n320c-length-9mm-geo-port-bull-barrel-p320-gold'],
      reason: 'Norsso shows all four finishes in one array photo; same case as the P365 bull barrels allowed in November (Alex, 2026-12-23)',
    },
    // One photo shared by all four finishes: Black DLC, Copper (the
    // default), Gold and Stainless. Alex set it on all four, 2026-11-22
    // (before that Gold kept its own photo, 2026-10-22).
    'fdez-werx-p365-fuse-ported-barrel': {
      variants: ['fdez-werx-p365-fuse-ported-barrel-black-high-polished-black-dlc', 'fdez-werx-p365-fuse-ported-barrel-copper-high-polished-copper-rose', 'fdez-werx-p365-fuse-ported-barrel-gold-high-polished-gold-tin', 'fdez-werx-p365-fuse-ported-barrel-stainless-steel-high-polished-stainless'],
      reason: 'one photo shared by all four finishes (Alex, 2026-11-22)',
    },
  };
  const res = await fetch(`${SB_URL}/rest/v1/product_variants?select=slug,color,finish,is_default,primary_image_url,products!product_variants_product_id_fkey(slug,is_discontinued)&retired_at=is.null&primary_image_url=not.is.null&limit=3000`,
    { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
  const variants = res.ok ? await res.json() : null;
  ok(Array.isArray(variants) && variants.length > 0, 'live variants with a photo readable with the public key', res.status + ', ' + (variants ? variants.length : 0) + ' variants');
  if (Array.isArray(variants) && variants.length) {
    const byProduct = new Map();
    for (const v of variants) {
      const p = v.products;
      if (!p || p.is_discontinued) continue;
      if (!byProduct.has(p.slug)) byProduct.set(p.slug, []);
      byProduct.get(p.slug).push(v);
    }
    const key = (v) => (v.color || '').trim().toLowerCase() + '|' + (v.finish || '').trim().toLowerCase();
    let shared = 0, allowed = 0;
    for (const [slug, vs] of byProduct) {
      const byUrl = new Map();
      for (const v of vs) { if (!byUrl.has(v.primary_image_url)) byUrl.set(v.primary_image_url, []); byUrl.get(v.primary_image_url).push(v); }
      for (const [url, group] of byUrl) {
        const colours = new Set(group.map(key));
        if (colours.size < 2) continue;
        const rule = SHARED_PHOTO_ALLOWED[slug];
        if (rule && group.every((v) => rule.variants.includes(v.slug))) { allowed++; note(`${slug}: allowed`, rule.reason); continue; }
        shared++;
        note(`${slug}: ${group.map((v) => v.slug).join(', ')} share one photo`, url);
      }
    }
    ok(shared === 0, 'no two variants of different colour or finish share a primary_image_url', shared + ' shared photo(s) over ' + byProduct.size + ' products, ' + allowed + ' allowlisted');

    // Cross-product: one photo never sits on two DIFFERENT products unless
    // Alex has ruled that it genuinely shows both. The per-product audit
    // above cannot see this — each product's group holds one variant —
    // which is how Awin's noimage.gif placeholder sat on a Timber Creek
    // mag release AND a Zaffiri barrel from the bulk load until 2026-11-16,
    // each the only variant of its product on that URL. The first sweep
    // found eleven shares; Alex ruled seven pairs stay — an eighth, the
    // ECM R11 Fuse / Fuse Comp, on 2026-11-20 — (the photo
    // genuinely shows both products) and the rest get their own photos
    // (the 2026-11-16 feed_placeholder_photos migration) or none.
    // Keyed by the sorted product slugs, not the URL — the mischief pairs
    // share one image under two size paths, so the URL is not the stable
    // half of the ruling. A pair here passes whatever photo it shares,
    // which is as precise as the data lets the ruling be.
    const CROSS_PRODUCT_PHOTO_ALLOWED = {
      'killer-innovations-velo-v1-p365 + killer-innovations-velo-v1-p365-xl':
        "the maker's quarter-view group shot shows both slides, both colours (Alex, 2026-11-16)",
      'pmm-tbarrel-comp-p365 + pmm-tbarrel-comp-p365xl':
        "PMM's one photo covers both lengths of the same comp (Alex, 2026-11-16)",
      'radian-ramjet-afterburner-p365-comp + radian-ramjet-afterburner-p365-xl-comp':
        'one OpticsPlanet photo for both lengths of the Ramjet/Afterburner (Alex, 2026-11-16)',
      'mischief-machine-com-g2-fuse + mischief-machine-com-g2-xl':
        'one Commander G2 photo for the sibling slides (Alex, 2026-11-16)',
      'mischief-machine-com-g2-xmacro + mischief-machine-com-g2-xxl':
        "one Commander G2 photo for the sibling slides — the XXL's own photo stays an open outreach item (Alex, 2026-11-16)",
      'ecm-precision-r11-edge-fuse + ecm-precision-r11-edge-fuse-comp':
        'ECM sells the R11 Edge as ONE page (r11-edge-macro, size options Macro / Fuse / Fuse for comp) with exactly one photo; no per-size photo exists (Alex, 2026-11-16)',
      // The R11 (not Edge) pair: ecm-precision-r11-fuse-black-ns and
      // ecm-precision-r11-fuse-comp-black-ns share the R11 Fuse photo.
      'ecm-precision-r11-fuse + ecm-precision-r11-fuse-comp':
        'intentional — on 2026-11-19 Alex set the R11 Fuse Comp black option (ecm-precision-r11-fuse-comp-black-ns) to the R11 Fuse photo (ecm-precision-r11-fuse-black-ns) because ECM publishes no separate one (Alex, 2026-11-20)',
      // Both are N320SC-slug products (the 3.9in is named "N320C 3.9\" Threaded
      // Barrel"), and their Black options carry the one
      // N320SC_9mm_Threaded_Barrel_Black_DLC photo. Their other finishes have
      // their own photos; only Black is shared.
      'norsso-n320sc-3-6-threaded-barrel-p320 + norsso-n320sc-3-9-threaded-barrel-p320':
        'Norsso uses the same Black DLC photo on both product pages; the barrels look the same in the photo (Alex, 2026-12-23)',
      'holosun-407c-x3 + holosun-507c-x3':
        "no 507C-X3 photo exists anywhere — Holosun's own 507C-X3 page and OpticsPlanet's 507C-X3 gallery both use the 407C-X3 image set; no reticle is visible in any of them and the X3 housings are externally identical (Alex, 2026-11-16)",
    };
    const byUrlAll = new Map();
    for (const [slug, vs] of byProduct)
      for (const v of vs) {
        if (!byUrlAll.has(v.primary_image_url)) byUrlAll.set(v.primary_image_url, new Map());
        const m = byUrlAll.get(v.primary_image_url);
        m.set(slug, (m.get(slug) || []).concat(v.slug));
      }
    let cross = 0, crossAllowed = 0;
    for (const [url, prods] of byUrlAll) {
      if (prods.size < 2) continue;
      const pairKey = [...prods.keys()].sort().join(' + ');
      if (CROSS_PRODUCT_PHOTO_ALLOWED[pairKey]) {
        crossAllowed++;
        note(pairKey + ': allowed', CROSS_PRODUCT_PHOTO_ALLOWED[pairKey]);
        continue;
      }
      cross++;
      note([...prods.entries()].map(([p, vs]) => `${p} (${vs.join(', ')})`).join(' and ') + ' share one photo', url);
    }
    ok(cross === 0, 'no two different products share a primary_image_url',
      cross + ' cross-product shared photo(s), ' + crossAllowed + ' allowlisted');

    // And no live photo is a feed placeholder at all. The cross-product
    // check only fires when a placeholder lands on TWO products; this
    // catches the first one. Awin's noimage.gif is the known case, and the
    // productserve host is out whole — it is Awin's own CDN of low-res feed
    // previews, never the merchant's photo. refresh-affiliate-prices.mjs
    // rejects the same URLs at import (feedImage()); this is the live half.
    const placeholders = variants.filter((v) => v.products && !v.products.is_discontinued
      && /noimage|\/\/images\d*\.productserve\.com\//i.test(v.primary_image_url || ''));
    ok(placeholders.length === 0, 'no live variant photo is a feed placeholder (noimage / productserve)',
      placeholders.length ? placeholders.map((v) => v.slug).join(', ') : 'none');
  }
}

// ── barrels and slides say which fit each other ─────────────────────────────
// product-page.mjs lists, on a slide, the barrels that fit it and, on a
// barrel, the slides it fits (v_barrel_slide_fit, fit_status 'fits').
// Asserted on the wire because the one thing that must never happen — a
// barrel the maker locks to other slides listed under one it is not locked
// to — renders as an ordinary row. Parts are picked through PostgREST, not
// typed here, so a part leaving the catalog does not turn this red.
{
  const H = { headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}` } };
  const rest = async (q) => { const r = await fetch(`${SB_URL}/rest/v1/${q}`, H); return r.ok ? r.json() : null; };
  const listed = (body, segment) => [...new Set([...body.matchAll(new RegExp('<li class="fit-row"><span><a href="/parts/' + segment + '/([a-z0-9-]+)"', 'g'))].map((m) => m[1]))];

  // EVERY live locked barrel: the heading and a lock line are always
  // served — "Only these slides …" over the slides it lists, or "Only for
  // specific <brand> slides …" when none is listed — and every slide it
  // lists is a 'fits' pair, never a blocked one. Locks are read the way the
  // page reads them, through barrel_specs.
  const lockedBarrels = await rest('barrel_specs?select=' + encodeURIComponent(
    'product_id,p:products!barrel_specs_product_id_fkey!inner(slug,is_discontinued),' +
    'locks:barrel_slide_requirements!barrel_slide_requirements_barrel_product_id_fkey!inner(slide_product_id)') +
    '&p.is_discontinued=is.false');
  ok(Array.isArray(lockedBarrels) && lockedBarrels.length > 0, 'live locked barrels readable with the public key',
    lockedBarrels ? lockedBarrels.length + ' locked barrels' : 'no answer');
  const fitPairs = await rest('v_barrel_slide_fit?fit_status=eq.fits&select=barrel_product_id,' + encodeURIComponent(
    'slide:products!slide_specs_product_id_fkey!inner(slug)'));
  ok(Array.isArray(fitPairs), 'fit pairs readable with the public key', fitPairs ? fitPairs.length + ' pairs' : 'no answer');
  for (const b of lockedBarrels || []) {
    const slug = b.p.slug;
    const fitsFor = new Set((fitPairs || []).filter((r) => r.barrel_product_id === b.product_id).map((r) => r.slide.slug));
    const r = await get('/parts/barrels/' + slug);
    note('x-fit-section on /parts/barrels/' + slug, r.fitSection);
    ok(r.status === 200 && /;locked$/.test(r.fitSection || ''), 'locked barrel ' + slug + ': the page knows it is locked', r.fitSection);
    const hasHeading = r.body.includes('<div class="section-title">Slides this barrel fits</div>');
    const listedLine = r.body.includes('<div class="fit-lock">Only these slides &mdash; the maker says this barrel should not be used in any other slide.</div>');
    const noneLine = /<div class="fit-lock">Only for specific [^<]*slides &mdash; the maker says this barrel should not be used in any other slide\.<\/div>/.test(r.body);
    const shown = listed(r.body, 'slides');
    ok(hasHeading && (shown.length ? listedLine : noneLine), 'locked barrel ' + slug + ': heading and warning always served',
      shown.length ? shown.length + ' listed' : 'none listed');
    ok(shown.every((s) => fitsFor.has(s)), 'locked barrel ' + slug + ': every slide listed is a "fits" pair, none blocked',
      shown.filter((s) => !fitsFor.has(s)).join(', ') || 'ok');
  }

  // A live slide whose maker says no to threaded barrels lists none.
  const noThread = await rest('slide_specs?threaded_barrel_ok=is.false&select=' +
    encodeURIComponent('p:products!slide_specs_product_id_fkey!inner(slug,is_discontinued)') + '&p.is_discontinued=is.false&limit=1');
  if (Array.isArray(noThread) && noThread.length) {
    const slug = noThread[0].p.slug;
    const r = await get('/parts/slides/' + slug);
    note('x-fit-section on /parts/slides/' + slug, r.fitSection);
    ok(r.status === 200 && /^listed:\d+$/.test(r.fitSection || ''), 'slide that takes no threaded barrel: the fit section was read', r.fitSection);
    ok(!r.body.includes('<div class="fit-group">Threaded</div>'), 'slide that takes no threaded barrel: lists no threaded barrel', slug);
  } else {
    note('no live slide with threaded_barrel_ok false; thread exclusion not exercised');
  }
}

// ── P365 slides and grips say where a slide ends ("Fits on") ─────────────
// product-page.mjs judges every cell with js/slide-fit.js, which it reads
// from its own bundle (included_files) — so the one failure only the wire
// can show is the rule missing from the deploy: x-fits-on: no-rule, and no
// grid on any page. The cells themselves are pinned to the signed-off
// matrix by scripts/fits-on.test.mjs; here every kind of P365 slide (one
// per tier and comp style) and grip (one per tier, and every grip with no
// tier) is fetched, and the served section must match the tier the
// database holds. Parts are picked through PostgREST, so a part leaving
// the catalog does not turn this red.
{
  console.log('\n── P365 slides and grips: "Fits on" grids');
  const H = { headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}` } };
  const rest = async (q) => { const r = await fetch(`${SB_URL}/rest/v1/${q}`, H); return r.ok ? r.json() : null; };
  const p365 = (row) => (row.p.product_platforms || []).some((pp) => pp.platforms && pp.platforms.slug === 'p365');
  const PART = 'p:products!%s_product_id_fkey!inner(slug,is_discontinued,is_approved,product_platforms(platforms(slug)))';
  const slides = await rest('slide_specs?select=fit_tier,comp_style,' + encodeURIComponent(PART.replace('%s', 'slide_specs')) + '&p.is_discontinued=is.false');
  const grips = await rest('frame_specs?select=fit_tier,' + encodeURIComponent(PART.replace('%s', 'frame_specs')) + '&p.is_discontinued=is.false');
  ok(Array.isArray(slides) && Array.isArray(grips), 'slide and grip tiers readable with the public key',
    (slides || []).length + ' slides, ' + (grips || []).length + ' grips');
  // One live, approved P365 part per kind, and every part with no tier.
  const pick = (rows, keyOf) => {
    const byKind = new Map();
    for (const r of (rows || []).filter((r) => r.p.is_approved === true && p365(r)).sort((a, b) => (a.p.slug < b.p.slug ? -1 : 1))) {
      const k = keyOf(r) ?? 'untiered:' + r.p.slug;
      if (!byKind.has(k)) byKind.set(k, r);
    }
    return [...byKind.values()];
  };
  const tableRows = (body, title) => {
    const i = body.indexOf('<div class="section-title">' + title + '</div>');
    if (i === -1) return null;
    const end = body.indexOf('<div class="section-title">', i + 10);
    const sec = body.slice(i, end === -1 ? undefined : end);
    return { sec, rows: (sec.match(/<tr><th scope="row">/g) || []).length };
  };
  const cases = [
    ...pick(slides, (r) => (r.fit_tier ? r.fit_tier + '/' + (r.comp_style || 'unstated') : null)).map((r) => ({ r, seg: 'slides', title: 'Fits on', want: r.fit_tier ? 'tier:' + r.fit_tier + '/' + (r.comp_style || 'unstated') : 'unconfirmed', n: 3 })),
    ...pick(grips, (r) => (r.fit_tier || null)).map((r) => ({ r, seg: 'frames', title: 'Slides on this grip', want: r.fit_tier ? 'tier:' + r.fit_tier : 'unconfirmed', n: 10 })),
  ];
  for (const c of cases) {
    const path = '/parts/' + c.seg + '/' + c.r.p.slug;
    const res = await get(path);
    note('x-fits-on on ' + path, res.fitsOn);
    ok(res.status === 200 && res.fitsOn === c.want, path + ': x-fits-on is the tier the database holds', res.fitsOn + ' (want ' + c.want + ')');
    const t = tableRows(res.body, c.title);
    if (c.want === 'unconfirmed') {
      ok(!!t && t.rows === 0 && t.sec.includes('Fit not confirmed'), path + ': no tier reads "Fit not confirmed", not an empty grid', t ? t.rows + ' rows' : 'no section');
    } else {
      ok(!!t && t.rows === c.n, path + ': the grid is served', t ? t.rows + ' rows' : 'no section');
    }
  }
}

// ── every build and every hub the sitemap submits is served whole ────────
// Cheap insurance (2026-10-22): on 2026-10-20 cloud fetches saw 404s on
// /p365/ hubs and an empty shell on one /b/ page. That was the durable
// edge cache from #182 warming, not a routing bug — but a crawler that
// is handed a sitemap URL and gets a "—" H1 or a 404 is the exact thing
// the sitemap exists to prevent, so every URL it lists is fetched here.
{
  console.log('\n── every /b/ and /p365/ URL in the sitemap is served whole');
  const SITE = 'https://gunforma.com';
  const locsOf = async (child) => {
    const r = await fetch(origin + child);
    const xml = r.status === 200 ? await r.text() : '';
    ok(r.status === 200, `${child}: 200`, r.status);
    return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).filter((u) => u.startsWith(SITE + '/')).map((u) => u.slice(SITE.length));
  };
  const builds = await locsOf('/sitemap-builds.xml');
  ok(builds.length > 0, '/sitemap-builds.xml lists at least one build', builds.length);
  // The stored descriptions, read with the public key, so "printed exactly
  // once" is judged against what the builder wrote and not against what
  // the page happened to print. Every assertion in this loop runs on the
  // RAW FETCHED HTML (get() is a fetch, never a DOM): crawlers do not
  // hydrate, and a fix that only lands after the page's JS runs is not a
  // fix for them.
  const DESC_BY_ID = await (async () => {
    const res = await fetch(`${SB_URL}/rest/v1/builds?select=id,description&status=eq.approved&limit=1000`,
      { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
    const rows = res.ok ? await res.json() : [];
    return Object.fromEntries((Array.isArray(rows) ? rows : []).map((b) => [b.id, b.description]));
  })();
  const stripTags = (s) => String(s || '').replace(/<[^>]+>/g, '');
  for (const path of builds) {
    const r = await get(path);

    // ── one gun, one name: crumb, kicker and chip say the same model ─────
    // Found on the preview 2026-10-22: a crumb and kicker saying "P365
    // XMacro Comp" over a chip still saying "SIG P365". The chip is the
    // first .build-tag.blue in #build-tags; the kicker's model is its first
    // " · " segment; the crumb's is the span's text with its hub link
    // stripped. All three from the served bytes.
    const crumbModel = stripTags((r.body.match(/<span id="breadcrumb-platform">(.*?)<\/span>/) || ['', ''])[1]);
    const kickerModel = ((r.body.match(/<div class="build-kicker" id="build-kicker">([^<]*)<\/div>/) || ['', ''])[1]).split(' · ')[0];
    const chipModel = (r.body.match(/<div class="build-tags" id="build-tags"><span class="build-tag blue">([^<]*)<\/span>/) || ['', ''])[1];
    ok(crumbModel && crumbModel === kickerModel && kickerModel === chipModel,
       `${path}: crumb, kicker and chip name the same model (served HTML)`,
       `crumb=${JSON.stringify(crumbModel)} kicker=${JSON.stringify(kickerModel)} chip=${JSON.stringify(chipModel)}`);

    // ── the builder's description prints exactly once ────────────────────
    // Found on the same walk: the answer block quoted it and the description
    // line printed it again. Judged against the STORED text (DESC_BY_ID),
    // escaped the way the server escapes it. A description shorter than 15
    // characters can legitimately recur as a part's words, so for those
    // the assertion is "at least once, in its own line" and the count is
    // noted rather than failed.
    const id = (path.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i) || [])[1];
    const stored = (id && DESC_BY_ID[id] ? String(DESC_BY_ID[id]) : '').trim();
    if (stored) {
      const needle = escHtml(stored).replace(/\s+/g, ' ');
      const occurrences = r.body.replace(/\s+/g, ' ').split(needle).length - 1;
      const inOwnLine = r.body.replace(/\s+/g, ' ').includes('<div class="build-desc" id="build-desc">' + needle + '</div>');
      if (stored.length >= 15) {
        ok(occurrences === 1 && inOwnLine, `${path}: the builder's description appears exactly once, in its own line (served HTML)`,
           `${occurrences} occurrence(s)`);
      } else {
        ok(occurrences >= 1 && inOwnLine, `${path}: the builder's short description is in its own line (served HTML)`,
           `${occurrences} occurrence(s) of ${JSON.stringify(stored)}`);
      }
      ok(!r.body.includes('The builder says:'), `${path}: the answer block does not quote the description`);
    } else {
      note(`${path}: no description stored — nothing to print once`);
    }
    const h1 = (r.body.match(/<h1 class="build-title" id="build-title">([^<]*)<\/h1>/) || [])[1];
    ok(r.status === 200 && h1 !== undefined && h1 !== '—' && h1.trim() !== '',
       `${path}: 200 with a real H1`, `${r.status} h1=${JSON.stringify(h1)}`);
    // The model crumb and the kicker are server-rendered on every build —
    // not the "—" placeholder, not an empty element — and no photo on the
    // page ships an empty alt.
    const crumb = (r.body.match(/<span id="breadcrumb-platform">(.*?)<\/span>/) || [])[1];
    ok(crumb && crumb !== '—', `${path}: model crumb server-rendered`, crumb);
    const kicker = (r.body.match(/<div class="build-kicker" id="build-kicker">([^<]*)<\/div>/) || [])[1];
    ok(kicker && kicker.length > 0, `${path}: kicker server-rendered`, kicker);
    const answer = (r.body.match(/<p class="build-answer" id="build-answer">([^<]*)<\/p>/) || [])[1];
    ok(answer && answer.length > 0, `${path}: answer block server-rendered`, (answer || '').slice(0, 60));
    const photoAlts = [...r.body.matchAll(/<div class="build-hero"[\s\S]*?<\/div>|<div class="build-gallery"[\s\S]*?<\/div>/g)]
      .flatMap((m) => [...m[0].matchAll(/<img[^>]*alt="([^"]*)"/g)].map((a) => a[1]));
    ok(photoAlts.every((a) => a.trim().length > 0), `${path}: no build photo with an empty alt`, photoAlts.length + ' photo alt(s)');
    const title = (r.body.match(/<title>([^<]*)<\/title>/) || [])[1] || '';
    ok(/ build: | build — by | build \| Gunforma$|FCU build/.test(title), `${path}: title opens with the model`, title.slice(0, 80));
    ok(r.body.includes('"@type":"BreadcrumbList"'), `${path}: BreadcrumbList in the JSON-LD`);
  }
  const hubs = await locsOf('/sitemap-hubs.xml');
  ok(hubs.length > 0, '/sitemap-hubs.xml lists at least one hub', hubs.length);
  for (const path of hubs) {
    const r = await get(path);
    ok(r.status === 200, `${path}: 200`, r.status);
  }
}

// ── builds are linked from the front door: /, the gallery, the hubs ──────
// Measured 2026-10-22: the homepage's raw HTML held zero /b/ links and the
// gallery served "Loading builds…"; every build page was an orphan reachable
// only through the sitemap. home-page.mjs and builds-page.mjs now render
// the newest approved builds into both, and a hub lists the builds recorded
// as its model. Each function says what it served in a header; the body is
// held to it, so a header saying 9 over a page with no card fails.
{
  console.log('\n── builds linked from /, the gallery and the hubs');
  const approvedCount = await (async () => {
    const res = await fetch(`${SB_URL}/rest/v1/builds?select=id&status=eq.approved&limit=1000`,
      { headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON } });
    const rows = res.ok ? await res.json() : null;
    return Array.isArray(rows) ? rows.length : null;
  })();
  note('approved builds', approvedCount);
  const bLinks = (body) => [...new Set([...body.matchAll(/href="(\/b\/[^"]+)"/g)].map((m) => m[1]))];

  const home = await fetch(origin + '/');
  const homeBody = await home.text();
  const homeServed = home.headers.get('x-home-builds');
  ok(home.status === 200, '/: 200', home.status);
  ok(homeServed !== null && homeServed !== 'static', '/: served by home-page.mjs with builds rendered in', homeServed);
  const homeLinks = bLinks(homeBody);
  ok(homeLinks.length === Math.min(Number(homeServed) || 0, approvedCount ?? Infinity) && homeLinks.length > 0,
     '/: one /b/ link per served build', `${homeLinks.length} links, header ${homeServed}`);
  ok(homeBody.includes('id="featured-builds" data-server="'), '/: the featured row is marked server-rendered');
  const counts = home.headers.get('x-home-counts');
  note('x-home-counts', counts);
  ok(counts && counts !== 'static' && !/<span class="hero-stat-num" id="stat-parts">—<\/span>/.test(homeBody),
     '/: hero counts server-rendered, not dashes', counts);
  ok(!homeBody.includes('Platform roadmap') && !/\bGlock\b/.test(homeBody), '/: no platform roadmap');
  ok(/<meta name="description" content="Real SIG P365 builds from owners, with exact parts, fitment and live prices\." \/>/.test(homeBody),
     '/: meta description is the owners-builds line');

  const gal = await fetch(origin + '/gunforma-builds.html');
  const galBody = await gal.text();
  const galServed = gal.headers.get('x-builds-page');
  ok(gal.status === 200, '/gunforma-builds.html: 200', gal.status);
  ok(galServed !== null && galServed !== 'static', '/gunforma-builds.html: served by builds-page.mjs with builds rendered in', galServed);
  const galLinks = bLinks(galBody);
  ok(galLinks.length === (Number(galServed) || 0) && galLinks.length > 0,
     '/gunforma-builds.html: one /b/ link per served build', `${galLinks.length} links, header ${galServed}`);
  ok(!galBody.includes('<div class="loading">Loading builds…</div>'), '/gunforma-builds.html: no "Loading builds…" shell');

  // ── one build, one total ─────────────────────────────────────────────
  // The gallery card, the homepage card and the build page's kicker all
  // print priceTotal() from _build-cards.mjs. Found on the preview
  // 2026-10-22: the cards summed MSRPs ("~$1176") while the kicker used the
  // catalog's price rules ("$1,017"), and the same build showed two
  // figures. Held on the wire: the card's text IS the kicker's figure (or
  // the card says "—" / parts and the kicker carries no figure).
  const kickerTotal = (body) => {
    const k = (body.match(/<div class="build-kicker" id="build-kicker">([^<]*)<\/div>/) || ['', ''])[1];
    const m = k.match(/(\$[\d,]+\+?) at today/);
    return m ? m[1] : null;
  };
  const galCards = [...galBody.matchAll(/<a class="build-card" href="(\/b\/[^"]+)">[\s\S]*?<div class="build-card-total">([^<]*)<\/div>/g)]
    .map((m) => ({ path: m[1], total: m[2] === '—' ? null : m[2] }));
  const homeCards = [...homeBody.matchAll(/<a href="(\/b\/[^"]+)" style="[^"]*"><div class="build-card">[\s\S]*?<span class="build-price">([^<]*)<\/span>/g)]
    .map((m) => ({ path: m[1], total: (m[2].match(/^(\$[\d,]+\+?) today$/) || [])[1] || null }));
  ok(galCards.length === galLinks.length, '/gunforma-builds.html: every served card carries a total cell', galCards.length);
  for (const c of galCards) {
    const r = await get(c.path);
    const kt = kickerTotal(r.body);
    ok(r.status === 200 && kt === c.total, `  ${c.path}: gallery card total equals the page kicker`, `card ${c.total} / kicker ${kt}`);
    const hc = homeCards.find((h) => h.path === c.path);
    if (hc) ok(hc.total === kt, `  ${c.path}: homepage card total equals the page kicker`, `card ${hc.total} / kicker ${kt}`);
  }

  // Every hub: the header's count and the body agree, and each card's
  // build answers 200.
  const { GUN_HUBS, hubPath } = await import('../netlify/functions/_guide-meta.mjs');
  let hubsWithBuilds = 0;
  for (const h of GUN_HUBS) {
    const res = await fetch(origin + hubPath(h.gun));
    const body = await res.text();
    const n = Number(res.headers.get('x-gun-hub-builds') || 0);
    const cards = (body.match(/class="bcard"/g) || []).length;
    ok(res.status === 200 && cards === n, `${hubPath(h.gun)}: owner-build cards match x-gun-hub-builds`, `${cards} cards, header ${n}`);
    if (n > 0) {
      hubsWithBuilds++;
      ok(body.includes('id="builds"'), `${hubPath(h.gun)}: owner builds section served`);
      const first = bLinks(body.slice(body.indexOf('id="builds"')))[0];
      const br = await get(first);
      ok(br.status === 200, `${hubPath(h.gun)}: first owner build ${first} answers 200`, br.status);
    }
  }
  note('hubs with owner builds', hubsWithBuilds);
}

// ── internal links say .html on the wire, on static pages too ────────────
// Netlify's Pretty URLs post-processing rewrote every href="x.html" in the
// STATIC pages to href='/x' on the wire — so the homepage linked
// /gunforma-builds while the function-rendered pages linked
// /gunforma-builds.html, and with the one-URL rules above the bare form is
// a 301 hop on every nav click. netlify.toml turns it off
// ([build.processing.html] pretty_urls = false); this is the wire half.
{
  console.log('\n── static pages serve .html links (Pretty URLs off)');
  for (const p of ['/', '/gunforma-builds.html', '/gunforma-parts-catalog.html', '/guides.html']) {
    const r = await get(p);
    const bare = (r.body.match(/href=['"]\/gunforma-(?:builds|parts-catalog|legal|signin|post-build)['"]/g) || []).length;
    ok(r.status === 200 && bare === 0, `${p}: no bare /gunforma-* link in the served HTML`, bare + ' bare link(s)');
    ok(r.body.includes('href="gunforma-parts-catalog.html"') || r.body.includes('href="/gunforma-parts-catalog.html"'),
       `${p}: Parts Catalog link is the .html form`);
  }
}

// ── /llms.txt: present, plain text, every URL in it answers 200 ──────────
{
  console.log('\n── /llms.txt');
  const r = await fetch(origin + '/llms.txt');
  const body = r.status === 200 ? await r.text() : '';
  ok(r.status === 200, '/llms.txt: 200', r.status);
  ok(/^text\/plain/.test(r.headers.get('content-type') || ''), '/llms.txt: text/plain', r.headers.get('content-type'));
  ok(body.startsWith('# Gunforma'), '/llms.txt: opens with the site name');
  const urls = [...new Set([...body.matchAll(/https:\/\/gunforma\.com[^\s)]*/g)].map((m) => m[0].replace(/[.,]$/, '')))];
  ok(urls.length >= 10, '/llms.txt: names at least ten site URLs', urls.length);
  for (const u of urls) {
    const path = u.slice('https://gunforma.com'.length).split('#')[0];
    const res = await fetch(origin + path, { redirect: 'manual' });
    ok(res.status === 200, `  ${path}: 200`, res.status);
  }
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures ? 1 : 0);
