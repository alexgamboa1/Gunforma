# Gunforma — working notes for Claude Code

Technical context for this repo. Read before making changes.

Three companion files, all under `claude/` (blocked from the web by netlify.toml):

- **`claude/operations.md`** — configuration that lives OUTSIDE this repo: Supabase
  dashboard settings, Resend, Cloudflare DNS and Email Routing, where each secret
  lives, and which security-advisor findings are deliberately accepted and why.
  Read it before changing anything in a dashboard, and before "fixing" an advisor
  warning — some of them are the intended design.
- **`claude/loadouts-spec.md`** — the Loadouts spec; shipped as the Armory
  and Gun Guides, down to §7.5 (title moderation), the one piece left.
- **`claude/todo.md`** — open items: phase-1 follow-ups, known data gaps,
  and pointers to the older logged-in-place items.

## Stack

- Static HTML + vanilla JS. **No framework, no bundler, no transpile step.** Pages are
  hand-written HTML that load `js/*.js` as plain `<script src>` tags.
- Hosted on Netlify, deployed from `main`. Serverless code lives in `netlify/functions/`
  (Node, `.mjs`) and `netlify/edge-functions/` (Deno).
- Backend is Supabase (project **Gunforma-v2**), reached over PostgREST via
  `@supabase/supabase-js` from the browser, using the public anon key in
  `js/supabase-client.js`. Row-level security is what protects data — never assume the
  client is trusted.

Because there is no build step, what is in the repo is what ships. Edit the real file;
there is nothing to compile. One function has npm dependencies —
`guide-og.mjs`, the Gun Guide share image — pinned in the root `package.json`;
Netlify installs them before the build, and you run `npm ci` before
`check-all.sh` (see **The share image** under Gun Guide pages).

## Cloning

Always use a **full clone**. Do not use `--depth`, and never create a nested clone inside
an existing working copy — the whole repo root is published, so a nested copy becomes a
duplicate live site.

## Branches and PRs

**Never commit or push to `main`.** Every change goes on a branch and merges
through a PR. The site deploys from `main`, so a commit there is a deploy —
there is no step between writing it and shipping it, and no deploy preview on
which to do the signed-in verification that **Verifying changes** below
requires.

**Several Claude sessions edit this one working tree**, which is what turns
that from a preference into a rule. The tree is not yours, and its current
state is not a fact about your task:

- **`git fetch origin` and branch from `origin/main`** — not from whatever the
  tree happens to be on. Another session may have left it on their branch
  mid-edit, and a branch cut from that silently carries their unmerged work
  into your PR. `git checkout -b <name> origin/main`.
- **`git status` before touching anything.** If the tree holds someone else's
  uncommitted changes, **stop and say so.** Do not stash them, commit them, or
  edit around them — they are the only copy.
- **Two sessions needing the tree at once is what `git worktree add` is for**,
  and it lives **outside** the repo:
  `git worktree add --detach ~/gunforma-wt-main origin/main`. Cloning above
  applies unchanged — `publish = "."` ships the whole repo root, so a worktree
  inside it is a duplicate live site exactly as a nested clone is, and that rule
  does not name worktrees. **Detached on purpose**: it claims no branch, so it
  cannot collide with whatever the other session has checked out — cut your
  branch inside it as normal. `git worktree remove` when done.
- **`bash scripts/check-all.sh` must pass before the PR opens.** See
  **Build-time guards**; the deploy runs it anyway, so a failure found here is
  the same failure found earlier.

**And a change that depends on a migration is merged and deployed BEFORE the
migration is applied, never after.** The schema is shared and the branch is
not, so these two cannot be ordered by whichever is ready first. Deploy the
code that tolerates both shapes, confirm it is live, then apply the migration.

Both halves of that have already cost something:

- **A production catalog outage.** A migration dropped a column while the
  frontend fix for it sat unmerged on a branch. The branch was finished and
  the checks were green — it simply was not on `main`, so production went on
  asking for a column that no longer existed. Nothing about the branch looked
  wrong, because nothing about it was wrong; the ordering was.
- **A diverged local `main`.** Two commits landed straight on `main` while
  origin had moved on, leaving the tree ahead 2 and behind 1. Pushing it would
  have put unreviewed work on `main` as a deploy. The commits were fine. The
  route was not, and it took a reset to undo.

Both are the same shape as the failures the rest of this file is about: the
work was correct, the browser looked normal, and nothing reported a problem.

## Schema changes go through `supabase/migrations/`

**`MIGRATIONS.md` is the rule.** A database change is a file in
`supabase/migrations/`, tested on an empty database (`supabase db reset`
locally, or the `check-migrations` workflow on the PR, or a Supabase branch)
and applied to production with `supabase db push --linked` after merge.
Never the dashboard SQL editor, never the MCP's `apply_migration` — both are
how production came to hold 223 history rows the repo could not replay.
The loose files that used to live under `supabase/` are in
`supabase/migrations_archive/`; the baseline dump replaced them.

## PostgREST embeds: the PGRST201 rule

`products` and `product_variants` reference **each other** — one foreign key in
each direction:

- `product_variants.product_id → products.id` (many-to-one — almost always the one you want)
- `products.lowest_price_variant_id → product_variants.id` (one-to-many)

Because there are two FKs between the same *pair* of tables, an embed between
them is ambiguous in **both directions**, and PostgREST rejects the **entire
query** with `PGRST201`. Both directions must name the FK — and it is the same
FK name either way:

```js
// from products → variants
products!inner(id, name, product_variants!product_variants_product_id_fkey(msrp, is_default))

// from variants → products  (same trap, easy to miss)
product_variants!inner(id, sku, products!product_variants_product_id_fkey(name, category))
```

A join-type hint is not an FK name: `products!inner(...)` off
`product_variants` is exactly as ambiguous as `products(...)`. Write
`products!product_variants_product_id_fkey!inner(...)`.

This fails quietly: `supabase-js` returns an error object rather than throwing, so the page
renders its generic "could not load" state with nothing in the console. It has shipped
broken twice. Before pushing:

```bash
scripts/check-embeds.sh
```

The check covers both directions and runs on every deploy — see **Build-time
guards** below.

Embeds from `affiliate_links` and `variant_images` each have exactly one FK to
`product_variants`, so their bare embeds are correct — do not "fix" those.
Likewise a bare `products(...)` embed is fine from single-FK parents such as
`part_favorites` and `product_platforms`. Several spec tables
(`barrel_specs`, `optic_specs`, `slide_specs`, `trigger_specs` and others) carry
two or more FKs to `products` and are ambiguous too — `guide-page.mjs` now
embeds through `optic_specs` and names the FK
(`products!optic_specs_product_id_fkey`).

`optic_specs → footprints` is a second instance of the same trap with a
different shape: one direct FK **plus** a many-to-many through
`optic_adapter_footprints`, so a bare `footprints(...)` embed off
`optic_specs` dies the same way. Found on the wire while building
guide-page.mjs, after this file's earlier note said "nothing embeds through
them today". Name it — `footprints!optic_specs_footprint_id_fkey(...)` — and
note `check-embeds.sh` now covers this pair (its safe-parent match requires
a query form, `table?` or `.from('table')`, because the first version was
defeated by its own documentation: a comment naming the safe parent within
the scan window cleared the very embed it described).

## Server-rendered pages

Crawlers do not run JS, so anything that needs real content in the HTML is server-rendered
by a Netlify function. Two working precedents to copy from:

- `netlify/functions/profile-og.mjs` — `/u/:username`, injects OG meta into the existing
  profile page.
- `netlify/functions/product-page.mjs` — `/parts/:category/:slug`, renders a full product
  page with JSON-LD.

Both are dependency-free (plain `fetch` against PostgREST, no `supabase-js`), use the anon
key only, and return a real 404 for unknown slugs rather than a soft 404.

`netlify/functions/gun-hub.mjs` is the newest, `/p365/:gun-slug` plus
`/p365/` as its index — page type #4, the page a fit guide links UP to. It
follows `guide-page.mjs` exactly: declared-registry only (`GUN_HUBS`), apex
canonical, JSON-LD, hard 404 for an undeclared gun. **Its `<title>` names
the fit question** — `hubTitle()` in `_guide-meta.mjs`, "P365 XMacro: Which
Mags, Red Dots & Parts Fit | Gunforma", under 60 characters (the two
longest names drop "& Parts"), pinned by `check-guide-content.mjs` — and
its meta description is built from the live counts the page renders (mags
that fit, red dots that fit, the cut), never typed. The H1 stays the model
name. The red-dot count walks the guide's own chain (`countFitOptics`) and
is reported as `x-gun-hub-optics`; it must equal the guide's
`x-guide-optics`.

**Its reason for existing is a defect worth remembering.** The nine `/fit/`
pages shipped in #104 and #119 were **orphaned** — a grep of every `.html`,
`.js` and `.mjs` for `/fit/` hit only the four files that produce the pages
themselves. The sitemap was the sole discovery path, so the cluster had no
internal link equity and no route a reader could follow. Shipping a page type
without its inbound links is a thing that passes every guard in this repo and
every check in a browser. The fix is links in both directions, and
`check-routes.mjs` now asserts the inbound one on the wire: an optic product
page must link into a fit guide.

`netlify/functions/sitemap.mjs` is a third, `/sitemap.xml`, generated from the
database. **Since 2026-10-20 it is a sitemap INDEX** with one typed child per
page type — `/sitemap-static.xml`, `-hubs`, `-fit`, `-builds`, `-profiles`,
`-parts` (`SITEMAP_CHILDREN`) — so Search Console reports indexing per page
type instead of "113 of 319". Same function, routed by pathname; the
`/sitemap-*` rule in `netlify.toml` sends the children to it and it 404s any
child it does not declare. The union of the children is exactly the old flat
list, and `scripts/check-sitemap.mjs` walks the index and every child, holds
each child to its own URL shape, and asserts the union against the pinned
baseline. A `/sitemap-field-notes.xml` child appears only while
`_field-notes-meta.mjs` holds a live article (`SITEMAP_CHILDREN` is
computed at module load; an empty child is a sitemap that says nothing).
**lastmod is the row's own date, never the request time**:
`products.updated_at`, `builds.updated_at`, the newest build for a profile,
the registry `updated` for a fit page or a field note, and for a hub the
latest change among the hub and its fit rows; static pages carry none. Three things about it are
load-bearing:

- It builds `/b/` URLs with `buildUrl()` from `_build-url.mjs` — the same
  module `build-og.mjs` uses for the canonical it injects into that page. **A
  sitemap that disagreed with the canonical it points at is worse than no
  sitemap**: it hands a crawler two URLs for one document and then contradicts
  itself on arrival. Sharing the builder makes that impossible by construction
  rather than by review. `scripts/check-sitemap.mjs` asserts it on the wire.
- On any query failure it returns **503, never a partial sitemap**. A crawler
  keeps the last good one on a 5xx and acts on a 200 — and a 200 that has
  quietly dropped 231 product URLs is how a catalogue gets deindexed with
  nothing having failed.

Only approved builds appear (`status=eq.approved`, redundant with RLS on
purpose, same as `build-og.mjs`), and a profile is listed only if it has one —
a `/u/` page with nothing on it is a thin page. **The four legal pages are
not submitted** (since 2026-10-22): `gunforma-legal`, `privacy-policy`,
`terms-of-service` and `builder-agreement` stay served and indexable, linked
from every footer, but a sitemap says what we want indexed and nobody
searches this site for its terms. They are under `RETIRED` in
`check-sitemap.mjs`, and the static child is asserted to carry none of them.

### The homepage and the gallery are served by functions too

`/` and `/gunforma-builds.html` are forced rewrites to
`netlify/functions/home-page.mjs` and `builds-page.mjs` (since 2026-10-22).
Measured before that: the homepage's raw HTML held **zero** `/b/` links and
the gallery served "Loading builds…" — every build card was drawn in the
browser, so to a crawler the builds were reachable through the sitemap and
nothing else, the orphan shape the hubs fixed for `/fit/`. Both functions
follow `build-og.mjs`: the static page from the bundle (`included_files`),
exact-string replaces of one-line placeholders held to the page by
`check-canonical-coupling.mjs` (`keepsCanonical`: neither touches the
`<head>`), the page's own JS hydrating over identical markup, and
`CDN_CACHE_PAGE` on the 200. The cards, the query and the MSRP totals live
once, in `_build-cards.mjs`, which also renders a hub's **"Owner builds on
the {model}"** (`builds.gun_id`, browse links only) and a build page's
**"More {model} builds"**. Three things differ from `build-og.mjs`:

- **A failed read serves the static page unchanged at 200, never a 503.**
  There is no 410 trap here, and the page's JS draws the cards itself,
  which is exactly what shipped before the function existed. The headers
  `x-home-builds`, `x-home-counts` and `x-builds-page` say which happened
  (`static`, or a count); `check-routes.mjs` holds the body to them.
- **The homepage shows the newest builds, not three random ones.**
  `loadFeatured()` reshuffled on every load; a crawler needs the links to
  be there, and a page served with one set of cards must not repaint a
  different one. The script leaves a row marked `data-server` alone and
  keeps its random pick only as the fallback for a row that is still the
  static tile. The hero counts are rendered the same way, under the same
  definitions as `loadHeroStats()`, which rewrites them with the same
  numbers.
- **Netlify's Pretty URLs post-processing is OFF**, in `netlify.toml`
  (`[build.processing.html] pretty_urls = false`). Read off the site
  2026-10-22: it was rewriting every `href="x.html"` in the *static* pages
  to `href='/x'` on the wire, so the served homepage linked
  `/gunforma-builds` while every function page linked
  `/gunforma-builds.html`, and the one-URL rules made each of those a 301
  hop. The repo said `.html` everywhere; the wire did not. A repo sweep
  cannot see this; `check-routes.mjs` asserts the served links.

`/llms.txt` is a static file at the root, generated once from the registry
(hubs and fit guides by name) and checked on the wire: every
`https://gunforma.com` URL it names must answer 200, which is also what
`check-routes.mjs` asserts on every run. It names no number that can rot.

### One URL per page

Every static page declares its **`.html` form** as canonical, the sitemap
lists it and every internal link uses it — and Netlify also answered the
extensionless form (`/gunforma-legal`) at 200, so each content page had two
live addresses. Since 2026-10-20 the bare form is a **forced 301** to the
`.html` form in `netlify.toml` (forced because Netlify's implicit `.html`
lookup can satisfy the bare path before an unforced rule is consulted); the
home page goes the other way, `/index.html` → `/`, and every nav logo and
Home link says `href="/"`. The `/builds`, `/build` and `/field-notes`
aliases pointed at indexable content and are 301s too; the aliases for
noindex app screens (`/signin`, `/signup`, `/post-build`, `/admin`) are
untouched. `scripts/check-routes.mjs` ("one URL per page") asserts every
pair on the wire. Do not flip a canonical to the bare form: nothing indexed
moves this way, and flipping would.

**App screens are noindex, and `gunforma-profile.html` is one of them**
(it redirects to sign-in without a username). It is also the file
`profile-og.mjs` serves at `/u/<username>`, so that function strips the
robots tag by exact string, as it already stripped the static canonical —
`scripts/check-canonical-coupling.mjs` now holds **both** injecting
functions (`build-og.mjs` ↔ the build page, `profile-og.mjs` ↔ the profile
page) to their pages, and refuses a noindex or canonical in a page that its
function never strips.

### Edge caching: `_cache.mjs`

Measured 2026-10-20: every server-rendered page sent `s-maxage=1800`, which
the edge honoured per node and never stored durably (`Netlify Durable;
fwd=bypass`), so a "warm" second hit on a hub was still an 814 ms miss and
every cold hub, guide, part and build paid the Supabase round trips at
1.5–1.6 s. `netlify/functions/_cache.mjs` holds the three directives:
`CDN_CACHE_PAGE` (`public, durable, s-maxage=3600,
stale-while-revalidate=86400`) on every 200 from the hubs, guides, parts
pages and `/parts`; `CDN_CACHE_BUILD` (the same hour, **no**
stale-while-revalidate) on a `/b/` 200, so a reviewer's correction to a
live build reaches every reader within the hour including the first request
after it; and `CDN_CACHE_NO_STORE` on every 404, 410, 502 and 503,
`_pg.mjs`'s `unavailable()` included — a not-found cached durably keeps
saying not-found after the row appears. Browser `Cache-Control` is
unchanged. Spell none of these inline.

`netlify/functions/build-og.mjs` is the fourth, and it holds to the same rule.
Two routes reach it — `/b/<slug>-<uuid>`, the share URL, and
`/gunforma-build-detail.html?id=<uuid>`, the legacy one, routed here so both
emit the same canonical instead of one declaring the id-less one until its
fetch lands. **A uuid that resolves to no approved build gets a real 410 on
both; a request with no uuid in it gets a 404.** 410 because Search Console
kept re-crawling two deleted builds it listed as 404s (2026-10-12), and 410
is what tells it to stop. The function cannot tell deleted from pending
(anon key, `status=eq.approved`), so a pending build's share URL also says
410 until approval — the same moment it stopped saying 404 before, and a
URL Google never holds. **The id-less legacy path itself is a 301 to the
gallery** (`netlify.toml`, the rule under the `?id=` rewrite): served as a
file it was a 200 whose JS painted "Build not found", and Search Console
called it a soft 404. The `?id=` rule must stay ABOVE that 301, because a
rule with no query condition matches any query string.

It server-renders the build's **body**, not just its meta: the H1, the
builder's description, the photos, and a flat parts list whose entries link
to their `/parts/` pages, plus Article + ItemList JSON-LD. It does this by
exact-string-replacing the page's placeholder elements ("—", "Loading…", the
empty containers), which the page's own JS then hydrates over with identical
content. Every one of those literals is held to the page byte-for-byte by
`scripts/check-canonical-coupling.mjs` — editing a placeholder in
`gunforma-build-detail.html` means changing the matching literal in
`build-og.mjs` in the same commit, and the guard says so. Replacements are
arrow functions on purpose: a plain replacement string interprets `$`
sequences, and builders write "$250" in descriptions. The parts list is
deliberately flat — the section taxonomy lives in `js/build-categories.js`,
and a server copy of it is the drift `check-categories.mjs` refuses.
The title and meta description are built from the DATA (platform + most
notable parts by category priority), not from the builder's caption alone,
because nobody searches a caption. `product-page.mjs` renders the mirror
link — "Used in these builds" — so builds and parts link both ways in
served HTML. `scripts/check-routes.mjs` asserts the served /b/ body on every
scheduled run: real H1, parts links, JSON-LD.

It briefly had a split: hard 404 on `/b/…`, and a 200 serving the page
unadorned on the legacy URL so the client could render its own "Build not
found", on the reasoning that an old link should not start refusing. That was
wrong twice over. A 200 carrying "Build not found" is a soft 404 and Google
penalises it — and the branch never ran anyway, because it told the routes
apart with `x-nf-original-path`, which that route does not carry. See
**Netlify redirects** below; it is the second instance of the same class of
mistake.

### Which barrels fit which slides, on both product pages

`product-page.mjs` lists **"Barrels that fit this slide (3.1in)"** on a
slide page — the heading carries the BARREL length the slide takes, which
on the 8 internal-comp slides differs from the slide's own length, and
never a gun name (Alex, 2026-11-17) — grouped Ported / Threaded / Flush
(`barrel_type` `standard` reads "Flush"), and **"Slides this barrel
fits"** on a barrel page, from `v_barrel_slide_fit` where
`fit_status = 'fits'`.

**P365 and P320 parts never match** (Alex, 2026-12-08;
`20261209120000_platform_isolation.sql`). `v_slide_frame_fit`,
`v_barrel_slide_fit` and `v_comp_barrel_fit` produce **no row at all**
for a cross-platform pair — not a "doesn't fit" row — so nothing
downstream can show one: slide and barrel by their own `platform_id`, a
grip by its housing class's `housing_classes.platform_id`, a comp by its
`product_platforms`. Only optics (cut → footprint) and lights (rail)
cross platforms, and `v_optic_slide_variant_fit` / `v_frame_light_fit`
stay cross-platform on purpose. `enforce_spec_platform()` refuses, in
words, a slide/barrel/grip spec sheet on a platform its product is not
listed for (a P365 grip in a `p320-*` class), and a deferred constraint
trigger refuses taking a `product_platforms` row out from under one.
`supabase/tests/platform-isolation.sql` drives real P320 and P365 parts
through all of it on every migration PR; guards 8 and 9 in
`check-fitment-data.mjs` sweep the live rows.

**Factory X-series slides warn in the Armory, and only there** (Alex,
2026-12-22; `*_x_series_barrel_and_gun_lci.sql`). Some makers say their
barrel doesn't fit FACTORY P320 X-series slides (X-Carry, X-Compact), whose
breech shape changed by production year; current SIG and aftermarket slides
take it. So `v_barrel_slide_fit` does not know about it, and
`js/armory-fit.js` (`xSeriesVerdict()`) asks it of a P320 build's STOCK slide
only: `guns.factory_x_series_slide` (NULL = depends on the year) against
`barrel_specs.fits_x_series_factory_slide` (what the MAKER says; NULL = not
stated). TRUE × FALSE is the **`warning`** tag, "May not fit": amber,
pickable, `ok: false`, never counted in "N fit". TRUE × NULL and NULL × FALSE
are `unconfirmed`. **A new tag key needs every reader taught**: the Armory's
`fitIssues()` and row count, and `renderFit()` in `js/armory-share.js`.
`guns.has_lci` is the factory slide's LCI lever, the gun-level twin of
`slide_specs.has_lci`, and refuses a barrel without the cut in the Armory and
on `/l/`. `js/build-fit-line.js` does not read it: it says nothing for a P320
build, so **teach it before setting `has_lci` true on a P365 gun**. A P320
barrel page prints one line when the maker says no (`x-x-series`).

**And a part is on ONE platform, unless it is an optic or a light**
(`20261209180000_one_platform_guard.sql`): a comp has no platform column,
so a comp listed on both would match barrels on both. `create_product()`
refuses a second platform for every other category in words ("a
compensator belongs to one platform; only optics and lights cross"), and
`enforce_one_platform()` — a deferred constraint trigger on
`product_platforms` and on a `products.category` change — holds every
other writer to it. The add-a-part page still offers several platform
chips; its Check shows the refusal. `supabase/tests/one-platform.sql`
pins it. The slide page's recoil springs are scoped the same way: listed
on the slide's own platform (`slide_specs.platform_id`), never by length
alone — `recoil_spring_specs` has no platform column.

**Since 2026-11-17 the VIEW is the fit rule** (the follow-up to #251 —
before it, the view judged length + barrel locks only, and the Bull
Barrel Set's page served four standard barrels its larger bore cannot
take). A pair is `fits` only when: barrel length matches the SLIDE'S
BARREL length; a locked barrel's slide is one of its
`barrel_slide_requirements`; `bore_profile` matches on both spec tables
(`standard` | `bull` — Norsso bull-barrel slides take Norsso bull barrels
only, mechanism-based, no locks needed); and the slide's maker does not
refuse the type — `threaded-not-allowed` / `ported-not-allowed` when
`threaded_barrel_ok` / `ported_barrel_ok` is FALSE; and, last in
precedence since 2026-12-07, `lci-barrel-required` when the slide has a
loaded chamber indicator lever (`slide_specs.has_lci` TRUE, the CA/MA
style) and the barrel has no LCI cut (`barrel_specs.is_lci` not TRUE).
Two different facts, labelled differently on purpose: the slide's is the
lever ("LCI" in Field Notes compares, "Loaded Chamber Indicator" on the
slide page), the barrel's is the witness cut ("LCI Cut-Out"). Every slide
read FALSE when the column landed (Alex's review of all 55); the Armory
(`armory-fit.js` and the pickers) and guard 7 apply the same rule. NULL stays allowed
("not stated"), flagged in the `fits` verdict, never confirmed. **The
asymmetry is deliberate — do not "fix" it**: a ported barrel in a slide
without matching ports is dangerous; a plain barrel in a ported slide is
harmless, so ported slides DO list standard barrels, worded "Fits — no
comp effect". Existing statuses kept their exact precedence (`blocked`
before `length-mismatch` before the new three), so no old pair changed
status. The page KEEPS its own thread query filters as deliberate
redundancy. `supabase/tests/barrel-slide-fit.sql` drives the view over
created fixtures on every PR; guard 7 in `check-fitment-data.mjs` sweeps
the live rows. A locked barrel still says "Only these slides — the maker
says this barrel should not be used in any other slide." The pages link
both ways in served HTML, like builds and parts.

**The generated Compensation block** sits above the spec table on a slide
page, in the hub of a factory-comp model, and in the Armory's fit bar —
one rule, `js/comp-label.js` ↔ `_comp-label.mjs` (`comp-label.test.mjs`
pins the pair and the approved wording), never a hand-written paragraph.
It names the port as "{display_name} ({geometry})", says "Arc Division
names no port design for it" where `slide_specs.port_style_is_makers_name`
is false (the two Arc Reactor rows), and always states the recoil-spring
trap: **the spring follows SLIDE length, not barrel length**. Under it,
**Recoil spring**: the requirement in words (the `part_classes`
display name — "3.7in (P365 X, XL, XMacro, AXG)" — slide and spring
classes by slide length, never barrels), then the catalog's springs for
that `slide_length_in`, listed on the slide's own platform, as buyable rows ("Compatible springs", never "the
required spring"; factory-first derived from the brand, no slug list;
zero springs renders the requirement line alone). The "Required Spring
Weight" spec row is gone from slide pages; the COLUMN stays, guard 6
unchanged. Both ride tolerant side reads (`x-comp-label`, `x-springs`),
so the code deploys before the fit-rules migration.

- **One query per page** (`fitQueryPath()`): the view, the other side's
  product embedded with its brand, live listings and approval. Every embed
  names its FK — the view's two product columns come through
  `barrel_specs` and `slide_specs`, both ambiguous to `products`.
- **A locked barrel always warns.** Its lock rows, with the locked slides'
  brand, ride in the barrel's own `barrel_specs` read (the spec table's
  query, `BARREL_LOCKS_EMBED`), never on the fit rows — those can be empty
  (every locked slide unapproved or discontinued) and the fit read can
  fail. With slides listed the line is "Only these slides — …"; with none
  it is "Only for specific <brand> slides — the maker says this barrel
  should not be used in any other slide." The Zaffiri P365XL ported
  barrel showed the second until its one slide (the ZPS.P) was approved
  by `*_catalog_approvals_photos.sql`; since then no live barrel does, and
  `fit-sections.test.mjs` keeps the case covered. Rooting the fit
  query on `products` instead does not work: PostgREST reads the view's
  barrel column as unique (it inherits `barrel_specs`' key) and returns
  ONE fit row as an object.
- **Threads are decided in that query, not in the view.** A slide whose
  `threaded_barrel_ok` is false asks for no threaded barrel; a threaded
  barrel asks for no slide that says false. NULL ("not stated by maker")
  is listed with "Maker doesn't state threaded fit". The page's own spec
  row, already read for the spec table, supplies its side; without one the
  section is skipped rather than guessed.
- **Listed parts are approved and not discontinued.** Approval is
  `products.is_approved`, a PostgREST computed field
  (`supabase/migrations/*_products_is_approved.sql`): the boolean from
  `product_data_status()` and nothing else from it, SECURITY DEFINER
  because anon cannot run `product_data_status()`. A row without
  `is_approved === true` is dropped, so a missing field never reads as
  approval.
- **"From $X" is the headline rule** — fresh prices only, in-stock first —
  through the same `freshPriceSet()`; no fresh price, no number.
- **Otherwise nothing renders when nothing is listed** — an open barrel
  or a slide with no listed counterpart has no heading.
- **Observable**: `x-fit-section` is `n/a`, `no-spec`, `failed`, or
  `listed:<n>`, either with `;locked`. `failed` is what every slide and
  barrel page answered between this code deploying and the `is_approved`
  migration being applied. `scripts/fit-sections.test.mjs` pins the query and the
  HTML on every deploy; `scripts/check-routes.mjs` walks every live locked
  barrel on the wire — heading and warning served, every listed slide a
  `fits` pair — and checks that a slide saying no lists no threaded
  barrel.

## Netlify redirects

Rules are **first-match-wins**, and `netlify.toml` takes precedence over `_redirects`. A
broad rule shadows every more specific rule below it — so more specific `/parts/…` routes
must be ordered **above** the catch-all `/parts/*`.

Named `:placeholder` values are **not** substituted into a rewrite target's query string in
production, though `netlify dev` does substitute them — which hides the bug locally. Use
`:splat`, and have the function fall back to parsing the path and `x-nf-original-path`.

**A function receives the ORIGINAL request URL, not the rewrite target.**
Measured on a deploy preview, by having `build-og.mjs` report where it found
the id:

| request | `x-build-og-id-source` | `x-nf-original-path` |
|---|---|---|
| `/b/<slug>-<uuid>` | `path` | **absent** |
| `/gunforma-build-detail.html?id=<uuid>` | `query` | **absent** |

So `req.url` inside the function is what the reader asked for: `url.pathname`
is `/b/<slug>-<uuid>`, and `url.searchParams` is the reader's own query. **A
rewrite target does not need to carry the id** — the pre-rewrite path is
already there.

**`x-nf-original-path` was absent on both routes and has never been observed
set anywhere in this repo.** Anything reading it is insurance, not a source.
A function that branches on it to tell which rule routed a request will
silently take the same branch every time — `netlify dev` and any synthetic
`Request` supply whatever header the caller writes, so no local test can see
this. That shipped once: an `isShareRoute()` branch in `build-og.mjs` that
never executed, with two local suites green over it.

Corollary: **do not branch on which rule routed a request.** Derive what you
need from the request itself, or split into two functions.

And when behaviour depends on Netlify's plumbing, **make the plumbing
observable from outside.** `build-og.mjs` returns `x-build-og-id-source` and
`x-build-og-orig`, and `scripts/check-routes.mjs` prints them on every run, so
this table stays a measurement instead of reverting to a belief. Both of the
guesses it replaced — mine and a reviewer's — were wrong, and in different
ways.

That is twice now that a rewrite behaved differently in production than
locally, and twice that a green local test covered it. A rewrite's behaviour
is not verified until it has been observed on a deploy.

### Not found means PostgREST said zero rows

**A server-rendered page answers 404 — or 410, for a build — only when
PostgREST positively returned an empty array.** A timeout, a network error,
a non-2xx, or a 2xx whose body is not the array PostgREST always sends is a
failure to read, not an answer about the row, and the function answers
**503 with `Retry-After`** (text/plain, `no-store`, the shape `sitemap.mjs`
already used) after **one retry**. A crawler keeps what it has on a 5xx and
comes back; on a 404 it starts forgetting, and on a 410 it forgets fast —
which is why #161, in making deleted builds 410, made this rule urgent.

The reader is **`netlify/functions/_pg.mjs`**: `pgRows(path)` resolves only
to an array (possibly empty — the one real not-found) and throws
`UpstreamError` on everything else, with a per-attempt timeout so a hung
connection cannot eat the retry's turn; `unavailable()` is the one 503.
`build-og.mjs`, `product-page.mjs`, `guide-page.mjs`, `gun-hub.mjs`,
`field-note.mjs` and `guide-share.mjs` read through it. Do not add a local `pgGet` back to any of them, and do not write
`Array.isArray(rows) && rows.length ? rows[0] : null` as a way of surviving
a bad body: that line is exactly how a 2xx proxy page used to become a 404.
(`parts-index.mjs` and `profile-og.mjs` still carry their own copies, logged
for the next pass; `profile-og` has the same bad-body-to-404 shape.)

Two deliberate exceptions, both on a positive answer: a declared guide or hub
whose gun has **zero** `gun_optic_cuts` rows answers 502 without
`Retry-After` — a data regression to be fixed, not a blip to be retried —
and a request with no key in it at all (no uuid, a slug that fails the
pattern) is 404 before any read.

`scripts/upstream-failure.test.mjs` runs the four lookup handlers against a
stubbed `fetch` that fails each of those ways and requires the 503, the
header, the retry count, and that an empty array alone yields the 404/410.
`scripts/field-notes.test.mjs` does the same for `field-note.mjs`, where an
empty array is a 200 that names the missing part, not a 404 — the page is
the prose; the catalog only decorates it. `scripts/guide-share.test.mjs`
does it for `/gg/`, where not-found takes zero rows from BOTH tables.

### Gun Guide pages: `/gg/<slug>-<uuid>`

`netlify/functions/guide-share.mjs` (2026-11-01) gives every Gun Guide its
own page — before it a guide lived only inside `build-templates.html`,
drawn in the browser, with nothing to link to and nothing a crawler could
read. It copies `build-og.mjs`'s URL shape and `gun-hub.mjs`'s chrome:

- **The uuid at the END resolves; the slug (from the title) is
  decoration.** `_guide-url.mjs` ↔ `js/guide-url.js` is the pair, the same
  split as `_build-url.mjs` ↔ `js/build-url.js`, held by
  `scripts/guide-url.test.mjs` — and its slug rule IS `buildSlug()`. The
  canonical, the sitemap URL, the card title links on Gun Guides and the
  Share buttons all come from it.
- **One uuid space, two tables**: a published Gunforma guide (`guides`,
  `is_published=eq.true`) is read first, then a community guide
  (`gun_guides`, `is_removed=eq.false`) — both filters redundant with RLS,
  on purpose. A draft is never served. Zero rows from both is the 404; any
  failed read is `_pg.mjs`'s 503.
- **Published Gunforma guides are indexable and in the sitemap**
  (`/sitemap-guides.xml`, no lastmod — `guides` has no `updated_at`).
  **Armory builds — a reader's `gun_guides` row, called a "community
  guide" until 2026-11-02 — live at `/l/<share_id>` since #246** (the
  share-links migration, applied 2026-11-11): their `/gg/` address 301s
  to `/l/` once the row's `share_id` resolves, and a Gunforma guide's
  `/gg/` page gains no probe and no redirect. The `/l/` page (same
  function, routed by pathname) is `noindex` **meta and `X-Robots-Tag`**,
  declares its own `/l/` canonical, and is never submitted — until titles
  can be reported (loadouts-spec §7.5). It reads "Armory build by
  @username" or **no byline at all** for an account-less build (never a
  placeholder), credits "Based on @user's build" linked to its source's
  `/l/`, and its crumb leads to the Armory, not to Gun Guides (which
  lists Gunforma's own guides only).
- **`/l/` is one cacheable page for everyone.** The owner banner, the
  export panel, the comment box and each comment's action slots are
  served **empty**; `js/armory-share.js` (the browser half) fills what
  depends on who is looking — fit tags and the fit bar through the shared
  `js/armory-fit.js`, Copy link / Copy for Reddit for every visitor, the
  owner's banner and export panel, and the claim
  (`claim_armory_build`, signed in with the token, the link unchanged).
  Ownership is the signed-in session matching `user_id`, or the **edit
  token** for an anonymous build — localStorage `gf-armory-edit-tokens`
  only, sent only as an RPC argument, **never in any URL**. **Comments
  (#247)** are server-rendered with the page — the count, the OP tag on
  the list's owner alone, bodies as text never markup — and every post,
  delete or report is believed only when a row comes back
  (`armory_build_comments`, `armory_comment_reports`; a duplicate report
  reads as reported). The Reddit export exists once, in that module:
  Build-tab row order, both clipboard flavours (#248), `/parts/` links
  never affiliate ones, the shared stale-price rules.
- **Embeds name every FK**: `gun_guides` carries TWO to `guns` (`gun_id`
  and the composite), so a bare `guns(...)` there is PGRST201. The
  builder's username is a separate, non-fatal read (`gun_guides.user_id`
  references `auth.users`, not `profiles`).
- **Prices through the shared modules only**: each part's buy row is its
  SAVED option's listings (`_listing-rules.mjs`, `_maker-link.mjs`),
  falling back to the product's like `js/affiliate.js`'s `getFor()`, with a
  maker-only part whose saved option is gone reading "Check price"; the
  total is `_build-cards.mjs`'s `priceTotal()`. Discontinued and typed
  parts are never sold.
- **The share card is built from the data** — title, `headlineParts()`
  (moved into `_build-cards.mjs`, shared with `build-og.mjs`), the count and
  today's total — and **og:image is the guide's collage** (below), declared
  1200x630 `image/png` with `twitter:image` the same URL. The reads and the
  which-photo rule (`partPicture()`) live in `_guide-data.mjs`, shared with
  the image, because the image's URL is a hash of what it draws and the two
  must read the same rows the same way.
- **Cache**: `CDN_CACHE_BUILD` on the 200 — an unpublished or taken-down
  guide leaves every reader within the hour.
- **Observable**: `x-guide-share` (`curated` | `community`),
  `-index`, `-parts`, `-buy`, `-priced`, `-image` (`collage` | `default`).
  `check-routes.mjs` walks one published guide on the wire;
  `check-sitemap.mjs` holds every submitted `/gg/` URL to the canonical it
  serves and refuses a noindex on one.

#### The share image: `/gg-og/<uuid>-<hash>.png`

`netlify/functions/guide-og.mjs` (2026-11-01) renders loadouts-spec §5's
collage at 1200x630 — the ~1.91:1 shape scrapers give the large card (see
**SEO invariants**): a header band with the Gunforma logo
(`assets/gunforma-logo.png`, 60px tall so it still reads when the card is
shown ~500px wide) and "BUILD TEMPLATE" or "ARMORY BUILD" (`bandLabel()`;
`COLLAGE_VERSION` 4 moved every card off "COMMUNITY GUIDE", 5 off "GUN GUIDE") — a reader's
title never reads as a Gunforma guide — then the parts in build order
(`BuildCategories.orderParts`, the browser file evaluated by
`_build-categories.mjs`, never a server copy), up to six tiles with five
and a "+N" past six, and beside them the title (the largest text), the
model, the part count and "$X today" from the page's own `priceTotal()`.
It is the repo's **first function with npm
dependencies** — `package.json` at the root pins `@resvg/resvg-wasm`
(SVG → PNG with our own font; no system fonts on Lambda) and
`@jsquash/webp`'s decoder (resvg 2.6.2 draws a WebP as **nothing, without
an error** — 149 of 864 live variant photos were WebP). Both are
WebAssembly, so the build's test runs the real renderer. The `.wasm` files,
the fonts (`brand/fonts/`, Barlow Condensed, SIL OFL), the wordmark and
`og-default.png` ship through `included_files`; `node_modules`,
`package.json` and `package-lock.json` are 404 by `netlify.toml`, because
the root is published. Run `npm ci` before `check-all.sh` locally.

- **The URL carries a hash of the MODEL** (`_guide-og.mjs`: exactly what
  the image draws — title, model, count, total, each tile's photo URL or
  swatch, "+N", and `COLLAGE_VERSION`). An edit or a moved total is a new
  URL, so a durably cached image is right for its URL by construction. The
  function rebuilds the model from live rows and **301s a stale hash** to
  the current one. **Bump `COLLAGE_VERSION` whenever the drawing changes**,
  or every cached image keeps the old design under its old URL.
- **Which photo**: `partPicture()`, the page's rule — the saved option's
  own photo, else its colour as a swatch tile (chip, category, colour
  name), never another option's photo. One difference: a photo URL from a
  guide's SNAPSHOT (a saved option no longer live) is not fetched — this
  function fetches server-side and that URL was written by the guide's
  author. Photos are fetched from their makers' hosts with a timeout and a
  size cap, sniffed by their bytes; their hosts are **not** on the
  `[images]` allowlist.
- **Never a broken card**: a photo that fails draws as its swatch and the
  response is `no-store` (the next request retries); a failed read, a
  missing bundle file, a render that throws or decodes to the wrong size
  serves **og-default.png's own bytes** (200, 1200x630, `no-store`). The
  page cannot know whether a later render will succeed, which is why the
  fallback lives at the image URL; the page itself declares og-default.png
  only when it cannot build the model. Zero rows is a 404.
- **Unpublished and noindex rules are the page's**: the image exists for any
  guide `/gg/` serves, and goes with it (`CDN_CACHE_BUILD`, the hour).
- **Observable**: `x-gg-og` (`rendered` | `fallback` | `redirect` |
  `not-found`), `-reason`, `-photos` (loaded/asked), `-hash`.
  `check-og-image.mjs` decodes the first sitemap guide's collage;
  `check-routes.mjs` decodes one on the wire and checks the stale-hash 301.

### Field Notes articles: `/guides/<slug>`

**The public URLs say "Guides"; the plumbing still says "field notes"**
(2026-12, the nav's Builds dropdown + Guides change). Readers see the blog
index at `/guides.html` and articles at `/guides/<slug>`; the templates
gallery (Gunforma's curated `guides` rows, labelled Build Templates) is
`/build-templates.html`. Every old address 301s in ONE hop to its final
one, all forced, all in `netlify.toml`: `/field-notes`, `/field-notes/`,
`/field-notes.html` → `/guides.html`; `/field-notes/*` → `/guides/:splat`
(which is also what keeps `field-notes/<slug>.md` off the wire now — the
old prefix can no longer serve the file); `/gunforma-gun-guides.html` and
`/gunforma-gun-guides` → `/build-templates.html`; and the bare `/guides`,
`/guides/`, `/build-templates`, `/build-templates/` → their `.html` page.
The exact rules sit above the two wildcards. **Not renamed, on purpose**:
the `field-notes/` content folder, `field-note.mjs`,
`_field-notes-meta.mjs`, the admin editor, the `guides` / `gun_guides`
tables, `/gg/`, `/gg-og/`, `/assets/field-notes/`, and the sitemap child
`/sitemap-field-notes.xml` (it lists `/guides/<slug>`;
`/sitemap-guides.xml` is the `/gg/` pages and was taken). `fieldNotePath()`
is the one place an article URL is built. `check-routes.mjs` ("moved
URLs") asserts every pair on the wire, and the lint refuses a prose link
to the old prefix.

`netlify/functions/field-note.mjs` is the fifth server-rendered page type,
built for the article pipeline (an article is link bait first and an SEO
page second, and ships only if it would survive r/P365 the same day). It
follows `guide-page.mjs` exactly: declared-registry only, apex canonical,
Article + BreadcrumbList JSON-LD, the shared chrome, `_pg.mjs`, the cache
directives. What is new:

- **The prose is a Markdown file, `field-notes/<slug>.md`**, with title,
  description, author, `author_credential`, `type` (required: fit / trap /
  comparison / roundup / explainer / builds / new-part — since 2026-11-20;
  the eyebrow reads "Comparison" or "Guide"), `category` and an optional
  `cover` in its front matter. **It is written to `field-notes/VOICE.md`**
  — reference desk, not reviewer — and `scripts/field-notes-voice.mjs`
  holds it there: review language fails the build. It is
  rendered by `_markdown.mjs`, a dependency-free subset (headings, lists,
  tables, quotes, fences, images, links, bold/italic/code). **Raw HTML is
  text, not markup, and a `javascript:` link is dropped to its text.** The
  file ships inside the function through `included_files` in
  `netlify.toml`; a declared article whose file is not in the bundle
  answers **502** with `x-field-note-source: missing`.
- **A page is a deliberate act: `_field-notes-meta.mjs` is the registry.**
  A file alone is not a page; an undeclared slug is a 404 before any read.
  **Dates live in the registry and nowhere else** (`published`, `updated`
  — the latter drives `dateModified` and the sitemap lastmod, so bump it
  when the prose changes). The guard refuses a date in the front matter.
- **`draft: true` is served only off the apex.** On gunforma.com a draft
  is a 404; on a deploy preview, a branch deploy or `netlify dev` it is
  the page, `noindex` and `no-store`. The hostname is read off `req.url`,
  the original request URL, the same thing `canonical-host.js` branches
  on. `renderer-check` is the permanent draft fixture — every construct
  and both blocks on real catalog slugs — and `scripts/field-notes.test.mjs`
  and the preview walk-through both run over it. Keep it.
- **Six block directives are where the live data goes** — and a typed
  dollar figure ANYWHERE (prose, a directive's args, a pros/cons line, an
  FAQ answer, a changelog entry) fails the build, as does a prose link to
  a retailer, which would bypass `/go/`. Three are one line:
  - `::price <slug>[, <slug>…]` renders each part's hero listing under the
    shared stale-price and sort rules (`_listing-rules.mjs`), the partner
    button through `/go/<link>` or the maker button through
    `/go/part/<id>`, and the three-way disclosure.
  - `::fit optic=<slug> gun=<gun-slug>` walks the optic's footprint (and
    its adapter plates) against the gun's cuts by SKU — one verdict per
    `applies_to` row, with the *likely* marker — and
    `::fit magazine=<slug> gun=<gun-slug>` renders the maker's own
    `magazine_housing_fit` claim, or says there is none.
    `::fit barrel=<slug>[,<slug>…]` (no `gun=` needed; one is ignored) is
    a CLOSED `<details>` whose `<summary>` reads "Slides this barrel fits
    (N)" — "Slides these barrels fit (N)" for a group — then the barrels,
    linked, then the slides from `v_barrel_slide_fit` where `fit_status =
    'fits'` (approved, not discontinued), linked, brand then name, no
    length column; zero rows reads "No slide in the Gunforma catalog is on
    record as fitting this barrel." **A group must never hide a
    difference**: every barrel in it must fit exactly the same slides.
    `check-field-notes.mjs` fails a group that does not, against
    `scripts/fixtures/barrel-slide-fit.json` (refresh with `node
    scripts/fit-barrel-block.test.mjs --refresh-fixture` after a fit or
    catalog change), and the renderer re-checks live and refuses a group
    whose sets have diverged, in words, naming the slides. Thread pitch and
    magwell rules are not block kinds yet.
  - `::compare <category> [gun=<slug>] cols=<col,…> slugs=<slug,…>` is the
    spec table: one row per part, one column per named spec plus a live
    "Price today" column (a stale or absent price is "—", never MSRP), a
    null cell "—", never a guess. **The columns an article may name, their
    labels, and each category's rank-card spec set live ONCE, in
    `_guide-blocks.mjs`** — the guard refuses a column, a category, or a
    cross-category slug that module does not declare, and a comparison of
    fewer than two parts.
  The other three carry a body of lines closed by a lone `::`:
  - `::picks` (3–7 lines of `<slug> | <best-for label>`) is the top-picks
    box: rank, display name, label, the hero listing's fresh price (no
    fresh price → no number and the button reads "See current price" —
    never MSRP here), a `/go/` buy button, and a jump link to that part's
    `::rank` anchor (`#rank-<slug>`). Every pick must have its `::rank`
    card on the same page, or the build fails.
  - `::rank <slug> best="…" rank=N [code="…"]` with `+ pro` / `- con` body
    lines is the ranked card: anchor, badge, hero photo (none → no image
    area, no placeholder), price + buy button under the picks rule, up to
    3 more listings as "See price at <retailer>" (same sort as the buy
    rows), the category's declared spec set, pros/cons, and — only when
    N ≥ 1 — "Used in N Gunforma builds", a count of approved builds whose
    `parts_snapshot` carries the product's `refId`, linking the product
    page; **N = 0 renders nothing, never "0 builds"**. `code=` draws a
    "Code X at checkout" chip beside the buy button, for maker deals; no
    codes exist yet.
  - `::faq` (`Q: …` / `A: …` pairs, strictly alternating, one line each)
    renders details/summary pairs — no JS — and emits FAQPage JSON-LD
    merged into the page's ONE structured-data script beside the Article
    and BreadcrumbList. FAQ answers follow the same evidence rules as
    prose, one or two sentences.
  **A `::fit` box closes its group** (Alex, 2026-11-25): it goes after the
  last product card of the parts it covers, never after each card — the
  build fails a `::rank` that follows a `::fit` in the same H2 section
  (an H3 sub-group, one per barrel system say, starts a new group).
  And a note **lists only what fits**: no "doesn't fit" / "not compatible"
  sentences (a voice-lint warning); the Armory warns about bad pairs.
  **Pros/cons and best-for labels are authored text under an evidence
  rule:** every line must be derivable from a spec column, a fitment row,
  the maker's stated wording, or a dated verification note. No "feels
  great", no reliability opinions — a line the catalog cannot back does
  not ship. **And an authored line may never disagree with what a
  live-data block on the same page renders** — a ::fit verdict outranks a
  sentence (the fixture shipped a con claiming "needs a plate" over a
  verdict of "Doesn't fit"; the fit tables had no such plate row).
  `guide-blocks.test.mjs` pins the fixture against that contradiction;
  check-field-notes cannot (no network, and the verdict is live), so for
  an article the rule is editorial.
  **Gunforma guides rank aftermarket parts only** (Alex, 2026-10-26, on
  the XMacro grip guide): an OEM / factory part is never ranked, picked,
  or given a ::rank card in a buyer's guide. It may still appear as fit
  and compatibility information (::fit blocks, the magazine sections) and
  as the stated factory baseline in prose or a pros/cons line ("2.40 oz
  against the factory module's 2.50"). `check-field-notes.mjs` enforces
  the half the data can carry — a ::picks/::rank slug whose brand is an
  OEM's (`OEM_BRANDS` there) and whose stored name carries the standalone
  word "OEM" fails the build; "OEM Style" and "for … OEM Grip" aftermarket
  names pass. A factory part the naming convention does not mark (the
  factory magazines, the manual-safety kit) is carried by this rule, not
  the guard — the catalog has no per-product OEM flag, and
  `manufacturers.is_oem` is too broad (Sig also sells rankable
  accessories).
- **Every slug a picks/rank/compare block names must resolve to a live
  product.** A miss is a visible "not in the catalog" line at request time
  — never a silently skipped card — and the build fails first:
  `check-field-notes.mjs` resolves offline against
  `scripts/fixtures/product-names.json` (refresh with `node
  scripts/display-name.test.mjs --refresh-fixture` after adding a part),
  and `check-routes.mjs` holds the live half on the wire.
- **The trust layer.** `author` in the front matter is optional: absent
  means NO byline — never a placeholder — and the Article JSON-LD credits
  the Organization instead; `author_credential` is its one-line
  plain-facts companion (refused without an author). The registry's
  `updated` IS the reviewed date: it renders "Last reviewed <Month YYYY>"
  in the byline and the author box, drives `dateModified`, and is the
  sitemap lastmod — there is no `reviewed` front-matter key, and the guard
  still refuses any date in the front matter. An optional registry
  `changelog` (an array of `"YYYY-MM-DD: what changed"` strings) renders
  as "Latest updates" at the end, newest first. **The affiliate disclosure
  is automatic**: any article with a `::price`, `::picks` or `::rank`
  block gets the standard line — directly after its first `::picks` box
  when it has one, else under the method line; exactly one per page —
  linking
  `gunforma-legal.html#affiliate` — one implementation
  (`AFFILIATE_DISCLOSURE_HTML` in `_guide-blocks.mjs`), never per-article
  text.
- **Articles are edited through pull requests, never a database** (Alex,
  2026-11-20). `gunforma-admin-field-notes.html` lists every note, edits
  its text beside a live preview from the real renderer (`renderNote()` in
  `field-note.mjs`, mode `admin-preview`: noindex, no analytics), and
  turns every save, publish, unpublish and new draft into a PR through
  `netlify/functions/admin-field-notes.mjs` and the GitHub API — so every
  change still runs check-all, gets a preview, keeps history, and Alex
  merges. The function checks the admin role on every request (Supabase
  Auth, then `get_my_profile()` with the caller's own JWT — no service
  key), writes only `field-notes/<slug>.md`, the registry and (publish
  only) one card in `guides.html`, never merges, never touches
  `main`, never deletes a branch. Its lint is the build's
  (`scripts/field-notes-lint.mjs`, shared with `check-field-notes.mjs`), so
  Save is off while the build would refuse the text. Registry edits are
  one-row text surgery re-imported and compared before commit
  (`_field-notes-admin.mjs`). `GITHUB_FIELD_NOTES_TOKEN` (Netlify env; a
  fine-grained token, this repo only, Contents + Pull requests RW) is the
  only credential; without it the page is read-only.
- **The page furniture is the renderer's, never the article's**
  (2026-11-20): a table of contents (3+ H2s; a sticky rail ≥1024px, a
  collapsed `<details>` under the method line below; plain anchors, an
  IntersectionObserver only marks `aria-current`), the byline row (author ·
  `author_credential` · Last reviewed — ONE visible date; the published
  date lives in the JSON-LD and article meta only, and there is no author
  box at the bottom: Alex, 2026-11-20), ONE `@graph` of structured data
  (Article with a Person author when one is named, BreadcrumbList, an
  ItemList per ranked group, FAQPage — never Review or AggregateRating),
  and ONE Related section: "Related field notes" from the registry's
  optional `tags` (four at most, never a draft), then a single "Keep
  going" line — the note's model hub (`gunsForFieldNote()`, else
  `/p365/`), the Armory, the builds, then All Field Notes last. Never two Related headings.
  `claude/field-notes-authoring.md`
  has the authoring side; `scripts/field-note-page-audit.mjs` is the one
  set of HTML invariants, run by the build's test and by check-routes.
- **Every `/go/` link out of a block carries `?s=<article slug>&loc=<block
  kind>`** (`withGoParams()` in `_guide-blocks.mjs`), so
  `link_clicks.source` / `.section` record which page and which block
  earned the click — see **Which clicks are real**. The product page and
  the other buy-row copies are untouched; they already log
  `referrer_path`.
- **The rewrite is forced.** `publish = "."` would otherwise serve
  `field-notes/<slug>.md` as a static file at the same prefix. The
  function 404s anything that is not a declared slug (a `.md` suffix fails
  its slug test), so forcing the rule never exposes the source. Article
  images therefore cannot live under `/guides/`; put them under
  `/assets/field-notes/` (the guard refuses the other path). `/guides`
  and `/guides/` 301 to `/guides.html`, the index. **Its
  cards are static HTML, one per live article, newest first** (since
  2026-10-26, with the first live article — the mockup `STATIC_POSTS`
  apparatus is gone): crawlers do not run JS, and the first article
  shipped with this grid empty on the wire, the sitemap its only
  discovery path. `check-field-notes.mjs` holds the cards to the registry
  in both directions — a live article with no card, a linked draft, or a
  wrong order fails the build — so publishing an article means adding its
  card in the commit that flips the flag. The filter tabs work over the
  static cards; the tab set still names the mockup-era types and
  categories. The cluster links both ways: `fieldNoteLinksForGun()` in
  `_field-notes-meta.mjs` is the declared gun-slug → article map, rendered
  by `guide-page.mjs` (Related) and `gun-hub.mjs` (links row), and
  draft-filtered so a live page can never link a 404.
  **Product pages link back too** (2026-11-24): "Featured in Field
  Notes", up to three live articles, newest `updated` first, above "Used
  in these builds". The map is DERIVED, never kept by hand —
  `_field-note-features.mjs` parses every live article with the
  renderer's own `renderMarkdown()` and takes the slugs in its
  `::picks`, `::rank`, `::compare`, `::fit barrel=` and `::build` blocks
  (not a `::rank` baseline, not `::fit optic=`/`magazine=`). It reads the
  files at request time from product-page's bundle (`included_files`
  carries `field-notes/*.md`), once per function instance — there is no
  build step to derive it in, and a generated list would be one more copy
  to drift. Drafts are never listed, on any host. `x-field-notes` is
  `listed:<n>` or `failed`; `featured-field-notes.test.mjs` pins it.
- **Observable from outside**: `x-field-note`, `-draft`, `-source`,
  `-blocks`, `-products` (found/asked) and `-fits` (resolved/asked).
  `scripts/check-routes.mjs` asserts on the wire that the raw `.md` is not
  served, that the bundle carries the file, that every slug a block names
  is in the catalog, and that a draft is a 404 on the apex and a page off
  it. `scripts/check-field-notes.mjs` holds registry and files in step
  and sweeps the prose on every deploy.

### The analytics tag: one module, sixteen literals, four deliberate absences

Cloudflare Web Analytics loads from `netlify/functions/_analytics.mjs`
(`ANALYTICS_SNIPPET`), placed immediately before `</body>`. Every function
that emits an HTML document imports it; the static pages carry it as a
literal, held byte-for-byte to the module by
`scripts/check-analytics-snippet.mjs`.

**It is absent on purpose from** `gunforma-admin-*.html`, `auth-callback.html`
and `gunforma-claim.html` (both receive an access token in the URL hash), and
`netlify/edge-functions/go.js`. **Do not add it to `build-og.mjs` or
`profile-og.mjs`'s main path:** they serve the static build and profile pages,
which already carry it, and a second copy counts every `/b/` and `/u/` view
twice. The guard fails on all of these. No host check is needed for deploy
previews: Cloudflare only accepts beacons from hostnames ending in the
registered site's.

### The nav exists in 16 places, three of which are functions

**Changing the site nav means changing sixteen files.** Every root HTML page
carries its own hardcoded copy — desktop `.nav-links` *and* the mobile
`.nav-menu`, so two links per page — and on top of those:

- `js/nav.js`, for the pages that mount it rather than hardcoding
- **`netlify/functions/product-page.mjs`** — server-renders `/parts/:category/:slug`
- **`netlify/functions/parts-index.mjs`** — server-renders `/parts`
- **`netlify/functions/_page-chrome.mjs`** — the nav for `guide-page.mjs`
  (`/fit/p365/...`), `gun-hub.mjs` (`/p365/...`) and `field-note.mjs`
  (`/guides/<slug>`), which share one copy rather than holding three

That last one is the direction to keep going. `_page-chrome.mjs` exists
because `gun-hub.mjs` would otherwise have been the sixteenth copy: it owns
the nav, the footer, the hamburger script and the chrome CSS for both guide
pages and gun hubs, so adding a tenth fit page or a twelfth hub costs nothing
here. **`product-page.mjs` and `parts-index.mjs` have NOT been folded in** —
that is a separate change with its own blast radius on the two most crawled
routes on the site, and it should be its own PR with its own served-HTML
diff. `home-page.mjs` and `builds-page.mjs` are **not** copies either: they
serve `index.html` and `gunforma-builds.html` themselves, nav included, so
the count is unchanged by them.

The functions are the ones that get missed. They are Netlify functions, so they
do not turn up when you sweep `*.html`, and they cannot be checked with
`netlify dev` alone the way a static page can — but they render real nav to
real crawlers on two of the most crawled routes on the site.

Worked example: removing the Armory link (this repo's "park the Armory"
change). Every HTML page and `js/nav.js` came back clean while **production
`/parts` still served the link**, because those two functions hold their own
copy. The sweep that found it was `grep -rn` across `*.html`, `*.js` AND
`*.mjs` — not a sweep of the pages.

Verify a nav change by fetching the *served* HTML of a `/parts/...` URL on a
deploy preview, not by reading the page sources.

Second worked example: adding "Your P365" (`/p365/`, between Builds and
Parts Catalog). Sixteen files, two insertions per static page — twelve
pages, `js/nav.js` (its shared mobile menu plus both link-bearing
variants), `_page-chrome.mjs`, `parts-index.mjs`, `product-page.mjs` — and
the insertion was scripted so each file reported its own count. The server
copies now say which item is active: `navHtml({ active: 'p365' })` on the
hubs and guides. Before that argument existed `_page-chrome.mjs` hardcoded
Parts Catalog as active, so every hub and guide page lit the wrong item,
and nothing failed. `scripts/check-routes.mjs` ("front door to /p365/")
asserts the link on the wire on a static page, a hub, a guide, a product
page and `/parts`, in both the desktop nav and the mobile menu.

Third worked example, and the one that ended the unguarded era: the Armory
link (2026-10-29, Alex's call). The #218 rebuild added it to the two pages
it touched — `gunforma-armory.html` and `build-templates.html` — and
every other copy still reflected the park, so the link appeared only while
you were already on those pages. The fix made the bar **Home / Builds /
Parts Catalog / Armory** everywhere (Armory `active` only on its own page)
and moved **"Your P365" into the hamburger as a dropdown**. Since
2026-10-31 (the Gun Guides launch, Alex's call) the bar is **Builds /
Parts Catalog / Armory / Guides**: Home is gone — the logo already links
home — and Guides (then `gunforma-gun-guides.html`, now
`build-templates.html` under Builds) was `active` only on its own
page; the hamburger's first group follows the same order. **Since 2026-12
the bar is Builds ▾ / Parts Catalog / Armory / Guides**: Builds is a
dropdown (Community Builds `gunforma-builds.html`, Build Templates
`build-templates.html`; the label itself links Community Builds) lit on
either page, and Guides is the blog (`guides.html`), lit only there; the
hamburger lists the same five links flat. The dropdown: a
`<details class="nav-sub">` row listing every `GUN_HUBS` hub (names from
`GUN_META`, order from the registry, the `/p365/` index link last — the
same contract the homepage picker is held to). The dropdown exists once per
rendering path — `navSubHtml()` in `_page-chrome.mjs` for the three
function copies, a literal in `js/nav.js` and in each static page — plus a
five-rule CSS block beside each `.nav-menu { display: none; }`. **Every
copy is now held to that one shape by `scripts/check-nav.mjs`** on every
deploy, so a seventeenth copy that forgets a link fails the build instead
of shipping. A truly shared header is still not possible without a build
step or server-rendering every static page (crawlers must see the links
in-source), which is why the guard, not consolidation, is the fix.

**The server-rendered pages are signed-in aware, in the browser**
(2026-10-30). Every function page serves the signed-out nav — one
document for everyone, so the durable edge cache and crawlers see the same
thing — and `navScript()` in `_page-chrome.mjs` loads supabase-js,
`js/supabase-client.js` and `js/nav.js` exactly as the static pages do;
nav.js repaints the bar and menu through the `#nav-signin` hook. Before
that only `/parts` loaded nav.js, so every product page, hub, guide and
field note told a signed-in reader to "Sign in". nav.js also wires the
hamburger, so those pages carry **no** inline toggle — two listeners on
`.nav-toggle` open and close the menu in one click. `check-nav.mjs` finds
every nav-emitting function and holds it to all three.

## Deploy previews and auth

`js/site-url.js` returns the preview origin on
`deploy-preview-<n>--velvety-stardust-4de48f.netlify.app`, so **Google sign-in works on
deploy previews**. The match is a strict anchored regex on purpose: a loose `.netlify.app`
test would also catch the production mirrors, which are deliberately redirected to the apex.

**Email/password sign-in does not work on previews.** Those paths send a Cloudflare
Turnstile token, and previews use the production site key whose hostname allowlist does not
cover preview URLs. Use Google sign-in to test signed-in features on a preview.

## Security conventions

**Every new public table needs RLS *and* an explicit revoke.** Supabase's default
ACL grants `anon` and `authenticated` full privileges on every table created in
`public`, so a table "protected by RLS alone" still has those grants sitting
underneath it. Enable RLS, then `revoke all ... from anon, authenticated`, and
add back only what a policy needs. The inverse also bites: a policy without a
matching table grant silently returns `permission denied`, which reads like a
policy bug and is not one. `price_history` and
`affiliate_links_is_primary_archive` are the worked examples.

**A `SECURITY DEFINER` function must identify the caller from the request JWT,
never from `current_user`.** Inside a `SECURITY DEFINER` function `current_user`
is the function's OWNER, not the caller — so a guard opening with
`if current_user in ('postgres','service_role') then return new; end if;` is
always true and the whole function becomes a no-op. That is exactly how
`prevent_role_self_escalation` silently stopped guarding anything, letting any
signed-in user set their own `role` to `admin`. Read the caller from
`current_setting('request.jwt.claims', true)::jsonb ->> 'role'`, which PostgREST
sets per request and which the definer context does not disturb. Pin
`search_path` on these functions too.

Guards of this shape cannot be verified by reading them — they look correct
either way. Prove them by simulating a caller (`set local role authenticated`
plus a real `sub` in `request.jwt.claims`) inside a rolled-back transaction.

### A policy's table reads are checked even when the policy doesn't apply

**Never read a table inline from an RLS policy.** Call a `SECURITY DEFINER`
function with a pinned `search_path` instead — which is exactly what
`is_admin()` is for.

Postgres permission-checks **every relation in a query plan**, at plan time,
not lazily per row. So a policy whose expression contains
`exists (select 1 from profiles ...)` needs the *caller* to hold `SELECT` on
`profiles` — and if they don't, the statement throws `42501` **even when the
policy's own predicate is false**. A leading `bucket_id = 'product-images'`
never gets the chance to short-circuit it.

The consequence is the part that surprises people: the policy is scoped to one
bucket, but the failure is not. The expression is attached to
`storage.objects`, so *every* insert/update/delete against that table is
planned with it, and a policy about one bucket breaks writes to all of them.
The same holds for any table with a policy of this shape — the blast radius is
the table the policy is on, not the rows the policy selects.

Worked example: `c9ce30f` ran `revoke select on public.profiles from
authenticated` (audit #5 step 2). Three `product-images` storage policies
still read `profiles` inline and were missed. That took down **build photo
uploads, avatar uploads and photo deletion** — none of which touch the
`product-images` bucket — from 2026-09-22 to 2026-09-25. Three days, and
silently: the only symptom was a generic "Upload failed" toast, with nothing
surfacing the `42501` or naming `profiles`. See
`supabase/migrations_archive/fix_product_image_policies.sql`.

Sweep for the shape whenever a `SELECT` grant is revoked. Check **both**
`polqual` and `polwithcheck` — the insert policy that caused the outage above
had its inline read in `with check`, which a `using`-only sweep misses:

```sql
select polrelid::regclass as on_table, polname,
       coalesce(pg_get_expr(polqual, polrelid), '') as using_expr,
       coalesce(pg_get_expr(polwithcheck, polrelid), '') as check_expr
  from pg_policy
 where coalesce(pg_get_expr(polqual, polrelid), '') ilike '%from %'
    or coalesce(pg_get_expr(polwithcheck, polrelid), '') ilike '%from %';
```

### A revoke is not permanent — default privileges re-grant

**Revoking a grant fixes the tables that exist. `ALTER DEFAULT PRIVILEGES`
fixes the ones that don't yet.** Supabase's default ACL grants `anon` and
`authenticated` full privileges on every table created in `public`, so without
the second step the next `create table` re-grants exactly what was just
revoked and the schema drifts straight back.

```sql
revoke insert, update, delete, truncate on all tables in schema public from anon;

alter default privileges for role postgres in schema public
  revoke insert, update, delete, truncate on tables from anon;
```

**And the second step does not always take.** `ALTER DEFAULT PRIVILEGES` can
only be run by the role owning the entry, or a superuser — and this project
has two entries for `public`, one owned by `postgres` and one by
`supabase_admin`. The `supabase_admin` one cannot be altered from the SQL
editor, so **a table created by Supabase's own tooling still arrives with
write grants for `anon`**. Tables we create are covered; tables created for us
are not, which is the case nobody is watching.

So treat it as drift to sweep for, not a thing that was fixed once:

```sql
select table_name, string_agg(privilege_type, ', ' order by privilege_type)
  from information_schema.role_table_grants
 where table_schema = 'public' and grantee = 'anon'
   and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')
 group by table_name order by table_name;
```

Zero rows is correct. Anything returned is a table carrying grants it should
not have — revoke them, then check whether its RLS policies were ever written,
because a table that slipped past this probably slipped past that too.

Worked example: `supabase/migrations_archive/revoke_anon_write_grants.sql`. RLS was doing the
real work the whole time — no policy admitted `anon` for a write — but the
grants are what turn one missing or mis-scoped policy into a writable table.
`builds` carried a DELETE grant for `anon` with no anon-facing DELETE policy
behind it, found while adding the admin delete.

### service_role bypasses RLS. It does not bypass triggers.

**A trigger guard that identifies the caller with `auth.uid()` will reject
server-side code.** A `service_role` request has no end user, so `auth.uid()`
is NULL, so `is_admin()` — which resolves the caller that way — is false. The
guard then treats the most trusted caller in the system as an anonymous
stranger.

This is not the same trap as the `current_user` one above. That one is about a
`SECURITY DEFINER` function mistaking its owner for its caller, and it fails
*open*. This one fails *closed*, and it bites in a different place: the
statement gets past RLS exactly as expected, and then a BEFORE trigger nobody
was thinking about raises. Reaching for the service key is the standard answer
to "RLS is in my way" and it does work — which is what makes this expensive.
Every trigger on the table still runs, with the authority it always had.

Let service_role through explicitly, reading the role from the same claim
CLAUDE.md already uses elsewhere:

```sql
declare jwt_role text;
begin
  -- current_setting(..., true) yields NULL rather than raising when absent,
  -- and the cast is wrapped as well: a direct psql session has no
  -- request.jwt.claims, and the guard must degrade to "not service_role"
  -- there rather than erroring inside a trigger.
  begin
    jwt_role := coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '');
  exception when others then
    jwt_role := '';
  end;

  if <the thing being guarded>
     and jwt_role <> 'service_role'
     and not public.is_admin()
  then
    raise exception '...';
  end if;
```

Worked example: `prevent_build_photo_path_tampering()` blocked any change to
`build_photos.user_id` unless `is_admin()`. That silently stopped
launch-invite's photo ownership transfer, which runs as service role. The
Edge Function reported the failure as `{ success: true, warning: ... }` and
`scripts/launch-invites.js` printed a green tick and "0 failed" — so a
half-finished invite, which cannot be retried because the function refuses any
build that already has a `user_id`, looked like a clean launch. See
`supabase/migrations_archive/fix_build_photo_tampering_guard.sql`.

Widening a guard for service_role must not widen it for anyone else, and that
is the half worth proving. As with the guards above, simulate both callers in
a rolled-back transaction: service_role should now pass, and a non-admin
acting on a row RLS *does* let them reach should still raise.

### A green result is not evidence the work happened

**Confirm the effect independently of the call that claimed it.** Several
operations in this stack succeed while doing nothing: they return no error,
they take the success branch, and they read as done. The three sections above
are each an instance — a revoke that holds until the next `create table`
silently re-grants it, and two guards that raise correctly at the database and
then reach a person as "Upload failed" or "0 failed". Note that second shape:
the database was loud both times. It went quiet on the way up.

Four from this repo, all of which shipped:

**An RLS-filtered `DELETE` matches zero rows and returns no error.** A builder
removing a photo that was not theirs to remove got a clean result and the
photo stayed. Nothing in the response distinguishes "deleted one row" from
"matched nothing". Verify with `.select('id')` and assert a row came back:

```js
const { data: deleted, error } = await sb.from('builds')
  .delete().eq('id', id).select('id');
if (error) …
if (!Array.isArray(deleted) || deleted.length !== 1) …   // RLS refused it
```

**A public read of a deleted storage object returns 200 from the CDN.** The
smoke test's first real run reported a failed delete — the object was gone,
`storage.objects` had no matching row, and re-fetching it still answered 200.
The re-read was asking the cache, not storage. Confirm a deletion through the
list endpoint, which reads object metadata from the database.

**The Storage list API returns only immediate children**, with folders as
entries whose `id` is `null`. `build-photos` keys are
`<uid>/<draftId>/<file>`, so a flat listing of the bucket root returns folders
and no files at all. A non-recursive backup reports *"0 objects backed up"*
and exits 0 — empty, and proud of it. `scripts/backup-storage.mjs` recurses
for exactly this reason, and `scripts/find-orphan-storage.mjs` inherits it.

**A `{ success: true, warning: … }` response took the success branch** in
`scripts/launch-invites.js`, which printed a green tick and *"0 failed"* over
a half-completed invite — and one that cannot be repaired by re-running,
because the function refuses any build that already has a `user_id`. Partial
success is not success, and a field nobody branches on is a field that does
not exist.

**`supabase db push` runs as `cli_login_postgres`, not `postgres`.** A dry
run through the MCP connects as `postgres` and does not prove a migration
will pass the guards on `builds`. Trust is decided by `is_trusted_backend()`:
a PostgREST request by its role claim, a direct session by `session_user`,
and that list did not name the CLI's login role until
`20261021152900_trust_cli_login_role.sql` — the push of the 2026-10-20
audit's data fixes stopped at its first write to `edit_history` with
`42501`, rolled back whole, after a dry run that had passed. `session_user`
cannot be simulated with `SET ROLE`, so a guard that admits a role is proven
by the real push and nothing else.

The through-line: **status codes, exit codes and log lines are claims. Row
counts, listings and independently-read state are facts.** Prefer the fact.
A call that reports on itself is a witness to its own case — ask the row
count, the listing, or the next query what actually happened.

## Retirement, not deletion

`affiliate_links` and `product_variants` are **never hard-deleted**. They carry
`retired_at timestamptz`; null means live.

Deleting used to destroy the record silently: a link's `price_history` went with
it, and a variant reached history through its links — two hops. So both edges
now refuse:

- `price_history.link_id → affiliate_links` is `ON DELETE RESTRICT`
- `affiliate_links.variant_id → product_variants` is `ON DELETE RESTRICT`

`variant_images` keeps `CASCADE` on purpose — images are derived, not a record.

`trg_retire_links_with_variant` retires a variant's links when the variant is
retired. It only ever **sets** `retired_at`, never clears it, and never
overwrites an earlier retirement date — un-retiring is deliberate and per row, so
a variant coming back does not silently revive listings retired for their own
reasons. Un-retiring a link is a plain `update ... set retired_at = null`.

**Every reader filters retired rows**, and the filter's shape matters:

- top-level (`.is('retired_at', null)`) drops the retired row itself
- embedded (`.is('affiliate_links.retired_at', null)`) keeps the parent and drops
  the retired child

So a product whose every listing is retired still renders — with no buy row —
rather than 404ing. The nightly sync skips retired links and **reports** the
count; they are also excluded from the coverage denominator, since a retired
link is not something the feed failed to account for.

Partial indexes `idx_affiliate_links_live` and `idx_product_variants_live` cover
the `where retired_at is null` reads.

### Discontinued parts

A whole **product** leaving the catalog is `products.is_discontinued = true` —
not `retired_at`, which is per variant and per link, and never a delete.

**A discontinued part is never hidden or deleted** (Alex, 2026-10-30;
`supabase/migrations/*_discontinued_replaced_by.sql`). Owners still have
it, builds still list it, and its page keeps its search traffic. So:

- **Its page stays live and in the sitemap.** `product-page.mjs` renders a
  **"Discontinued"** badge, no price, no buy rows and no JSON-LD offers,
  the options it came in (photo or swatch and label only), its fit tags,
  and, where the Buy section was, **"Replaced by"** or **"Similar parts"**.
  `sitemap.mjs` lists it; `/parts` links it in a collapsed "Discontinued
  parts" list after the live catalog, so it is never orphaned.
- **"Replaced by" only when the maker names the successor**
  (`products.replaced_by_id`; Alex, 2026-10-31). A successor we chose
  ourselves is a claim the maker never made, so without one the page shows
  **Similar parts**: same category, same platform, the same fit key
  (slide/grip `fit_tier`, barrel length, optic footprint, a light's
  `light_compatibility` guns), approved and not discontinued — fresh-priced
  first, four at most. The successor card carries the successor's own hero
  buy row under the listing rules. A successor that is itself discontinued
  or unapproved is not offered; the page falls back to similar parts. The
  column may only be set on a discontinued part
  (`products_replaced_by_discontinued`), and it is read in a query of its
  own, so before the migration every discontinued page says "similar".
  `x-discontinued` reports `n/a`, `replaced:<slug>`, `similar:<n>` or
  `failed`.
- **Builds and guides keep it**, with its photo and fit tags, marked
  "Discontinued": the build page (and its `build-og.mjs` mirror), where a
  line pointing at its page replaces the buy row, and the opened Gun Guide.
  The Armory opens a guide holding one with the part in place.
- **The build pickers offer it** (both builder pages and the review
  queue's + Add a part) — after the live parts, tagged "Discontinued" —
  because an owner is posting the part they have.
- **The catalog and the Armory hide it by default** behind a **"Show
  discontinued"** toggle; fit rules apply as ever. My Favorites shows a
  saved one regardless. The fit guides, hubs and the barrel/slide lists
  stay live-only: they are buying lists.
- **Approval does not ask a discontinued part for a price or a buy link**:
  `product_data_status()` reports a blank `url` and a missing MSRP under
  `optional_blank` for it, not `missing`.
- `scripts/discontinued.test.mjs` pins all of it on every deploy;
  `check-routes.mjs` walks every discontinued page on the wire and
  `check-sitemap.mjs` requires each one listed.

**Four discontinued rows are not discontinuations and still 301**: RAMM's
comp and non-comp Leverage kits (merged into
`ramm-tactical-leverage-trigger-p365`), the duplicate SIG manual-safety kit,
and Icarus's "311 FUSE SL", which Icarus never made. Nobody owns those, so
their addresses 301 to the real product. **A part that 301s is the only
kind left out**: `netlify/functions/_part-redirects.mjs` (`PART_REDIRECTS`)
holds every `/parts/` 301 in `netlify.toml`, with a browser copy in
`js/part-redirects.js` (`window.isRedirectedPart`) — `discontinued.test.mjs`
fails when the three differ. The sitemap and `/parts` skip those addresses,
and the catalog, the Armory, both builder pickers and the review queue drop
those rows, so a merged duplicate is never offered beside its original. To
merge a row into another: the exact-path `301` in `netlify.toml` **above**
the `/parts/*` rewrite, its line in both copies of the list, and the pair in
`check-routes.mjs`'s redirect block.

**A part that moves category takes the same steps** — the 301 above the
rewrite, its line in both copies of the redirect list, the old path in `RETIRED` in
`scripts/check-sitemap.mjs` (its baseline pins every URL the old static
sitemap had), the pair in `check-routes.mjs` — and nothing else: the
product is live, only its address changed. The sitemap
lists the new address on its own, since it is built from `products.category`.
Worked example: `tti-xmacro-completed-mag-w-basepad`, filed as a basepad
before the magazine category existed and moved by
`supabase/migrations_archive/magazine_category.sql`.

Nothing in the repo or the database sets `is_discontinued` back to false
(`add_variants()` only reads it to refuse), and no seed or import script
inserts products — `create_product()` is the one writer.

## Prices we can stand behind

A price is **stale** when **any** of these holds, and stale prices are never
stated — the buy row reads **"Check price"** and the link still works:

- `last_checked` is null
- `op_last_matched_by` is null — **no feed has ever matched this link**
- `last_checked` is older than **7 days**

The middle clause is the load-bearing one. Checking only the date would let a
hand-typed `last_checked` pass as feed-verified, which is exactly the thing the
rule exists to catch: a price nobody has confirmed, wearing a fresh date.

Stale prices are also **excluded from price ranges** (so "From $X" is never
anchored on an unconfirmed number) and their JSON-LD offer ships **without**
`price`/`priceCurrency`, keeping its URL. Absent means "not stated", which is
true; a stale number asserts something we cannot support. Same reasoning as
omitting `availability` when stock is unknown.

A stale row does **not** fall back to MSRP. A listing last seen at $233 whose
list price is $365 would otherwise advertise $365. MSRP is still shown for a
variant with **no listing at all**, where it is the only number there is.

Comparison is in **whole UTC days**, matching the SQL form
`last_checked < current_date - 7`. Comparing elapsed milliseconds makes the
boundary drift with the time of day and disagree with any SQL that counts the
same set.

## Listing order

Listings sort by: **fresh-and-priced → in stock → price ascending → partner name
→ URL**.

The first key is what keeps the hero row honest: `listings[0]` is the listing
whose price is displayed, so the number shown and the button's destination are
the same row. They used to be different rows, because `is_primary` sorted first
while the displayed price came from the cheapest fresh listing.

The last two keys are not decoration. **PostgREST returns embedded rows in
arbitrary order**, so without a deterministic final key two equally-priced
listings swap places between requests — and the hero with them.

`affiliate_links.is_primary` **no longer exists**. It was a hand-set flag with no
writer in this repo, it caused the mismatch above, and the sort has a
deterministic tiebreak now instead. See `supabase/migrations_archive/retire_is_primary.sql`; the
values are archived in `affiliate_links_is_primary_archive`.

## Unpaid links to a part's own store

A variant with no live partner listing is **not a dead end**. It renders a
button to the part's own `products.url` through **`/go/part/<product id>`**,
the second shape of the `go.js` edge function, which 302s to that url and
logs the click against the product. Four surfaces render it — the part page,
the guide table, the catalog detail panel (via `js/affiliate.js`) and the
build page — and partner rows always sort first. Catalog grid cards do not
carry it: `renderHero()` returns `''` for a product with no partner listing.

This **reverses** an earlier decision not to use `products.url` as a buy
link because it earns no commission. A dead end earns nothing either, and
counted clicks to a maker are what we take to that maker when we ask for a
partnership. Measured 2026-10-07: 89 of 250 live parts had no listing at all
(242 rows), 25 more had one on some options only (86 rows); 88 of the 89 had
a url.

Three rules that look like decoration:

- **The label is decided from the host, not assumed.** `products.url` is
  usually the maker's page but not always — three Olight lights point at
  illumn.com, two Grayguns modules at sigsauer.com, the RAMM trigger at
  thetriggerguyusa.com. `makerLink()` reads "Buy from <maker>" only when
  the url's host is the maker's `manufacturers.website_url` host or a
  subdomain of it (`www.` ignored), and "Buy at <host>" otherwise —
  including when the maker has no website saved, and including
  true-precision.com vs trueprecision.com, which is a different host and
  reads as one.
- **`rel="noopener nofollow"`, never `sponsored`.** Nobody pays for these.
  Partner buttons keep `noopener sponsored nofollow` unchanged, and
  `check-buy-links.mjs` now keys on `nofollow` so both kinds must go
  through `/go/`.
- **The disclosure line says what is true of the buttons above it**:
  partner-only, maker-only, both, or no line at all. `buyDisclosure()` holds
  the wording. The guide page keeps its first sentence about prices and
  applies the rule to the second.

### Every product name on a page goes through `displayProductName()`

**Every product name on a page goes through `displayProductName()`.** Not
`p.name`, not `brand + ' ' + name`, not a prefix check of your own. The
rule lives in two byte-for-byte-equivalent copies — the same split, for
the same reason, as `js/maker-link.js` ↔ `_maker-link.mjs`:

- `netlify/functions/_display-name.mjs` — the server copy, imported by
  `gun-hub.mjs`, `guide-page.mjs`, `field-note.mjs`, `build-og.mjs`,
  `parts-index.mjs` and `product-page.mjs`.
- `js/display-name.js` — the browser copy, a plain `<script>` global
  (`window.displayProductName`), loaded by the two builder pages (for
  `js/part-picker.js`), `gunforma-build-detail.html` and
  `gunforma-parts-catalog.html`. `check-script-order.mjs` holds the tag in
  place.

`products.name` carries the brand only when the maker writes it that way:
measured 2026-10-20, 214 of the 277 live names do ("Holosun 507K X2",
every grip module) and 63 do not — every magazine ("AMAG 15 SG9 P365 9mm
15rd Magazine" is Magpul's), every Olight, Streamlight and SureFire light,
ten optics, and short forms like "Osight SE". A row printing the bare name
told a reader nothing. So `displayProductName({ brand, name })` is
"{brand} {name}", unless the name already carries the brand — as a
full-name prefix, the first word of a multi-word brand ("SIG", "Radian"),
its initials ("TTI", "PMM"), a listed alias (`BRAND_ALIASES`: "MPI"), or
the full name anywhere in it. Whole words only, and never a write: the
stored name is untouched, and sorting stays on the stored name everywhere,
so no order changes. It never introduces a doubled brand; a stored name
may already hold one ("Herrington Arms HA Magwell …" is the maker's own
model name) and is printed as stored.

The point of the rule is what it does to the NEXT section or category: a
grip-module row, a recoil-spring card, a page that does not exist yet is
branded by default rather than by somebody remembering. Three guards hold
it:

- `scripts/display-name.test.mjs` pins every live name shape and runs both
  copies over every pinned case, every product in
  `scripts/fixtures/product-names.json` (the catalog as read with the
  public key — `node scripts/display-name.test.mjs --refresh-fixture`
  rewrites it) and a seeded fuzz, and fails if they differ by a character.
- `scripts/check-display-name.mjs` fails the build when a render file
  (root `*.html`, `js/*.js`, `netlify/functions/*.mjs`, the edge
  functions) prints a raw product name — `p.name`, `product.name`,
  `item.name`, `part.name`, `r.name`, `pr.name`, `prod.name` on a line
  that emits HTML or DOM text — outside its allowlist. Every allowlist
  entry names its line and its reason, and a stale entry fails the build
  too. It does not see a name read into a variable on one line and printed
  on another; the rule above does.
- `scripts/check-routes.mjs` runs both copies over the live catalog on
  every scheduled run, asserts every `/parts` row is served under its
  display name with no trailing "— Brand" span, that a product page's
  `<title>`, `og:title`, H1 and JSON-LD `name` are the display name with
  no "by <maker>" line under the H1, and that
  every hub magazine row opens with a brand from `manufacturers` and
  doubles none.

**What is still excused by name, and why** (the allowlist, in short):

- **A brand line directly above the name — decided 2026-10-21: left as
  it is.** The picker cards and selected rows (`js/part-picker.js`), the
  colour-step title, the build page's part card (`.part-brand` over
  `.part-model`, and its server mirror in `build-og.mjs`), the catalog
  card and detail panel, and the profile's Favorite parts card print the
  stored name under a separate brand line, so they read "Icarus
  Precision" over "Icarus Precision 311 Series 311" on the 214 branded
  names. Alex ruled the helper applies only where a name stands alone;
  these cards keep their two lines unchanged, and the alt text,
  aria-labels and `data-name` on the same cards go through the helper. (A
  brand-over-model split was drafted and parked, not applied:
  `display-name-parts-wip-2026-10-21.patch` in the shared notes folder.)
- **The product page's H1 — decided 2026-10-21: it IS the display name,
  and the "by <maker>" line under it is gone.** With the brand in the H1
  the line said the same maker twice. Its `<title>`, `og:title`, meta,
  breadcrumb, hero alt and JSON-LD `name` were already the display name;
  `check-routes.mjs` asserts the H1 on the wire too, and that no product
  page carries a `brand-line`. The maker's own site is still reachable
  from the buy row (`makerLink()`) when a part has no partner listing.
- **Admin screens** (`gunforma-admin-queue.html`, `-part.html`,
  `-data.html`) print brand and name as two fields for the admin matching
  a typed part to a catalog row; no reader sees them.
- **The Armory's picked card and picker card** (see **The Armory: the
  shipped phase-1 builder** — the brand-line-over-name ruling covers
  them).
- **Lines where `p` is a platform or a partner**, not a product.

`matchNameHtml()` in `js/part-picker.js` is a fourth, older copy of the
prefix half of this rule (bold brand, then the name with a leading brand
removed); it is on the same brand-line decision and is not flagged
because it prints local variables.

**The headline price follows the selected option** (Alex, 2026-10-30;
`js/option-price.js`, `optionHeadline()`). Where a headline's number is an
option's MSRP — a maker-only buy box in the catalog panel, the panel's own
price, a build page's maker-only part — an option selected shows **that
option's** price; nothing selected shows **"From $<lowest priced option>"**;
a selected option with no price shows **no number**, in the one wording
**"Check price"** (never "Price N/A", never a sibling option's MSRP). The
catalog panel opens with nothing selected. **When every option costs the
same there is no "From"** — the plain price; an option with no price keeps
the "From", since it could cost more. **Cards follow it too**, so a part
never shows two prices: the catalog grid card, the Armory picker card, the
builder pages' picker card (`js/part-picker.js`) and the profile's Favorite
parts card have nothing selected, so they print the panel's opening
headline; the Armory's picked card and the builder's selected-part row are
the chosen option. Card and panel text go through `optionPriceText()`
(cents only when the price has them), and the catalog's row `price` — what
sort and the price filter read — is that same number (`cardHeadline()`).
**Beside a live retailer price the number is labelled for what it is**
(Alex, 2026-10-30): a catalog card with a retailer row, and the panel of a
product with a partner listing, read "MSRP from $X" / "MSRP $X"
(`optionPriceText(h, { msrp: true })`), so the retailer's price beside Buy
reads as the deal. It is the options' `product_variants.msrp`, the maker's
list price (on 2026-10-30, 392 of 457 fresh retailer prices sat below it);
the `products.lowest_price` fallback for a product with no options is a
repricing-job number and is never labelled MSRP.
`scripts/option-price.test.mjs` pins all of it, running the pages' own
card functions.

**The buy box follows the picked option too** (Alex, 2026-12-15; it used
to keep the product's range and cheapest listing whatever was selected,
so picking Gold MRS on a 507C X3 still sent Buy to the Red one). On the
catalog panel (`selectedHeroHtml()` in `js/affiliate.js`) and on the build
page (the saved option, `renderAffiliateRow()`):

1. **The option has its own listing(s)**: Buy goes to the first in the
   listing sort (the cheapest fresh one), with that listing's price —
   "Check price" when it is stale — and its stock.
2. **It has none**: Buy goes to the part's own store (`/go/part/<id>`) with
   the option's MSRP, same button style, **and no line explaining why** —
   never "not listed at a partner retailer": a reader does not care who
   pays us. No maker link either: the MSRP alone.
3. **Never another option's price or link.**

Nothing selected (a grid card, the panel as it opens, a part saved with no
option) is unchanged: "From $min up to $max", the product's cheapest
listing. "See all N options" still lists every option. The `/parts/`
page has no picker — every option is its own row with its own price and
button — so it has nothing to follow. Build Templates, `/gg/`, `/l/` and
the Reddit export (`getFor()`, `guide-share.mjs`) still fall back to the
product's listings for a saved option with no row at all; logged.
`option-price.test.mjs` and `build-buy-row.test.mjs` pin it.

**No "Standard" badge on the default option** (Alex, 2026-12-15): it said
nothing and read as a product tier. `is_default` still decides the
opening photo, the order and a build's default; only the badge is gone
(the catalog panel, the builder pickers), and an option with no label
reads "Option N" in the Armory, never "Standard".

**Not in the JSON-LD.** A maker link with a hand-typed MSRP is not an offer
we can stand behind in rich results; `product-page.mjs` filters maker rows
out of `offers` explicitly.

**`link_clicks.product_id` is what stores these clicks** —
`supabase/migrations_archive/link_clicks_product_id.sql`, applied 2026-10-07 (migration
`20261007055811`), after #149 was live; the record at the bottom of that
file is what was read back. A row carries exactly one of `link_id` /
`product_id`, enforced by a check constraint. The function was written to
tolerate the column's absence — a failed insert reports as `x-go-debug`'s
`PGRST204` and the redirect still goes out — and still is, which is the
shape to keep: logging must never be able to break buying. The legacy
`/go/<link id>` shape is the money path and is unchanged by a byte.
`scripts/check-routes.mjs` exercises both shapes on the wire, always with
`x-go-no-log: 1`.

### Which clicks are real

**Report clicks from `link_clicks_real`, never from `link_clicks`.** The
table is mostly bot traffic, and partnership decisions are made off it.
`source` and `section` identify the page and block that sent a tracked
click (the Field Notes guide blocks' `?s=`/`&loc=` params, whitelisted and
written by `go.js`; null on every untracked click) — report them from
`link_clicks_real` only, like everything else here. **Reporting also
excludes rows where `source = 'renderer-check'`**: that page is the
renderer's fixture, served on previews only and a 404 on production, so
its rows are test traffic by definition. `scripts/click-report.mjs` is the
report (human clicks first, then where every other row went, per partner,
and the top five user agents not counted); it encodes that filter.

**Since 2026-12-16 `/go/` also STOPS bots, not just labels them.** Measured
that day: of 5,158 rows in 30 days with `is_bot = false`, one "Chrome/152 on
Windows" made 858 clicks on 675 links (up to 83 a minute) and one
"Chrome/131" made 613 with no Sec-Fetch headers — every one redirected, so
Awin counted it as ours. `classifyClick()` in `_lib/go-bot.mjs` now judges
each request BEFORE the redirect, and a bot gets a plain 200 page with the
retailer's **untracked** link (`affiliate_links.url`), `noindex` (meta and
`X-Robots-Tag`), `no-store` — no Location, so the network never sees it. A
reader is redirected exactly as before. The rules, in order, each stored as
`link_clicks.bot_reason`: `ua-missing`, `ua-pattern`, `no-sec-fetch` (a
Chrome ≥ 80 or Firefox ≥ 90 user agent with no Sec-Fetch-Mode — **never
WebKit**, which sometimes omits it, and never an older browser),
`not-navigate`, `no-user-activation` (navigate without Sec-Fetch-User on a
non-WebKit agent), `burst-ua` (more than `BURST_PER_MINUTE` = 5 clicks in
the trailing minute from one user agent — read from `link_clicks` with the
service key **in parallel with the link lookup**, 700 ms timeout,
`idx_link_clicks_ua_ts`) and `burst-ip` (the same per IP, counted in the
edge instance's memory only: **the IP is never stored**, and the privacy
policy's "no IP address" stays true). A count that cannot be read judges
nothing: the gate fails **open**, to the redirect. `x-go-no-log` is never
judged. `x-go-bot` reports the verdict on the wire. 5 came from the data:
2,854 of 2,945 (user agent, minute) pairs held one to three clicks, 32 held
four or five (real tab-opening shoppers among them), and the 59 above five
were the sweeps.

**`link_clicks_classified`** (`*_go_bot_gate.sql`) re-runs those rules over
EVERY row, old ones too (`reason`, NULL = human; `human`), plus `unknown`
for `is_bot` NULL and the old `sweep-minute` rule below, and
**`link_clicks_real` is now its human rows** — same name, `bot_reason`
appended. So a number from before the gate is human-only by the same
definition as one after it, and nothing rewrites a stored row.
`go-gate.test.mjs` holds the view's burst number to `BURST_PER_MINUTE`.
**Slow sweeps are a REPORT rule, never a gate rule** (Alex, 2026-12-16:
"don't send any real reader to the bot page for clicking a lot"). One
Linux Chrome/156 made 440 clicks over 14 days, never more than 4 a minute,
never with a referrer — invisible to every per-minute rule. Since
`*_click_slow_sweep.sql` the view adds **`slow-sweep`**: a click with **no
referrer**, from a user agent that hit **more than 10 different links**
with no referrer that **UTC day**, counted over the rows every other rule
already calls human (`ua_day_targets`). go.js does not apply it — nobody is
sent to the bot page for it. A click from one of our pages always carries
its `referrer_path` (nothing on the site strips the Referer), so it can
never be swept. 10 from the data: (user agent, day) pairs of referrer-less
human clicks by links hit were 1–2: 93, 3–4: 41, 5–6: 13, 7–10: 16, 11–20:
7, 21+: 7; above 10 they spread over 5–24 hours and moved 486 rows in 30
days, 413 of them the Linux Chrome/156. Left in on purpose: a rotation of
Chrome/148–150 agents at 7–10 links a day. `supabase/tests/click-slow-sweep.sql`
pins it (a page click, exactly 10 links, two days of 6, one link eleven
times, bot rows sharing the agent — none swept).

Queried 2026-10-15: 1,047 of its rows landed on 2026-10-12 with referrer
"/" on every one — a page that has no `/go/` links — at 20–40 a minute for
hours across 599 targets; 62 and 97 more on 10-09 and 10-10 were exactly
one click per link, spread out, a slow sweep. Around 80 rows in the whole
table are plausibly people. **The known sweeps are 2026-10-09, 10 and 12**,
and before the migration below was applied the table cannot tell a reader
from a bot at all: it stored no user agent and no fetch metadata. Those rows
stay as they are — nothing deletes or rewrites them — and the first row
with `is_bot` set marks the cutover exactly
(`select min(ts) from link_clicks where is_bot is not null`; the target is
2026-10-15).

**Three columns, written by `go.js` on the logged path only** (a request
with `x-go-no-log` never reaches them), through
`netlify/edge-functions/_lib/go-bot.mjs` — a pure module in a subdirectory
so Netlify bundles it into the function instead of deploying it as one:

- `user_agent` — the User-Agent header, trimmed, at most 256 characters,
  null if absent. The evidence, kept so a verdict can be re-run later.
- `sec_fetch` — Sec-Fetch-Mode "/" Sec-Fetch-User, e.g. `navigate/?1`,
  which is what a real click in a modern browser sends; null if both are
  absent. Recorded, not judged — an older browser sends neither.
- `is_bot` — true when the user agent is **missing** or matches the bot
  pattern (`BOT_PATTERNS` in that module: bot, crawl, spider, headless,
  lighthouse, preview, curl, python, wget, the HTTP client libraries, the
  SEO crawlers, the link-preview fetchers), false otherwise.
  **A missing referrer never sets it** — the rule above `x-go-no-log` in
  `go.js` still holds, and the test asserts it. **Null means unknown, not
  human**: every row before the migration, and nothing after it.

Until `supabase/migrations/*_link_clicks_bot_columns.sql` is applied the
full insert is refused with PGRST204 and `go.js` retries once in the old
shape, so no click is lost to the gap; `x-go-debug: 1` answers
`x-go-insert-shape: full | legacy` so the plumbing is observable rather than
assumed. `scripts/go-bot.test.mjs` runs the classifier over real user
agents on every deploy.

**`link_clicks_real`** (`security_invoker`, every grant revoked from `anon`
and `authenticated`, `service_role` only — the same privacy as the table) is
the rows a number can rest on. **Since 2026-12-16 it is
`link_clicks_classified where human`** (see above), which keeps the three
conditions below and adds the gate's: a Chrome ≥ 80 / Firefox ≥ 90 row with
null `sec_fetch` is out (`no-sec-fetch`), and so is a burst of more than 5
a minute from one user agent. The 2026-10 conditions, all still applied:

- `is_bot = false`, so null is out;
- not in a minute that holds clicks on five or more different targets
  (`coalesce(link_id, product_id)`) — the shape of the 10-12 burst, which
  no pattern can promise to catch next time;
- `sec_fetch` is **null**, or **exactly `navigate/?1`**, or **`navigate/` on
  a WebKit user agent** (`AppleWebKit` present, no `Chrome/` token). Null
  stays in: an older browser sends neither header, and its absence says
  nothing — the same reasoning as the referrer. `navigate/?1` is a
  user-activated navigation in Chrome, Edge, Firefox and Samsung Internet.
  The WebKit clause exists because **WebKit never sends `Sec-Fetch-User`**:
  the first real iPhone click (row 1869, Chrome on iOS, which says `CriOS/`
  and is WebKit like everything on iOS) arrived as `navigate/` and the
  first version of the view excluded it — and with it every iPhone, iPad,
  desktop Safari and iOS in-app browser. `navigate/` on a **Chrome** user
  agent stays out: that is a scripted Chrome (Puppeteer, Playwright, a
  headless run wearing a real user agent) navigating without user
  activation, which is exactly the sweep being filtered. Any other mode
  (`no-cors/`, `same-origin/`, `cors/`) is a script or a subresource fetch
  and is out.

The slow sweeps are not caught by the minute rule and are not meant to be;
the pattern is what catches a tool, and the report-only `slow-sweep`
reason above what catches a slow one. Bots still get their 302 — nothing here
blocks a crawler from following a link, it only stops counting it.

## Build-time guards

`publish = "."` means there is no compile step, so the Netlify build command's
only job is to **refuse to ship a broken tree**. It runs
`bash scripts/check-all.sh`, and anything that exits non-zero fails the deploy.

Registered today:

| check | catches |
|---|---|
| `scripts/check-embeds.sh` | ambiguous PostgREST embeds (PGRST201) |
| `scripts/build-url.test.mjs` | `js/build-url.js` and `_build-url.mjs` drifting apart |
| `scripts/build-total.test.mjs` | `js/build-total.js` and `_build-cards.mjs`'s `priceTotal()` drifting apart — a build's total painted by the gallery differing from the one served on its card and its page's kicker; also either copy breaking the price rules (a stale listing falling back to MSRP, an out-of-stock price beating an in-stock one, a 7-day-old check read as stale) |
| `scripts/variant-label.test.mjs` | the variant-label copies drifting apart |
| `scripts/check-script-order.mjs` | a page using a shared global without loading its definition first |
| `scripts/check-snapshot-fields.mjs` | the `parts_snapshot` field whitelists drifting apart |
| `scripts/snapshot-roundtrip.test.mjs` | a builder hydration path (edit mode, Armory handoff) dropping a `parts_snapshot` field, so the next save deletes it — runs the page's own code, load → save, and requires byte-identical rows |
| `scripts/affiliate-render.test.mjs` | `js/affiliate.js` throwing on a render |
| `scripts/variant-picker.test.mjs` | the picker's colour step throwing on a render |
| `scripts/part-ids.test.mjs` | a reviewer's correction landing on the wrong part — matched by position again, falling back to a neighbour when its part was removed, or a page reading corrections without `js/part-ids.js`; a builder page saving without `PartIds.ensure()`; an added or removed part being read as a correction; a page laying corrections over the stored part again |
| `scripts/part-match.test.mjs` | the catalog-match prompt offering noise ("my trigger job" → three triggers), going silent on a real match ("holosun 407k"), claiming a model the catalog does not have, or swapping a catalog part into the wrong position — run against real catalog names |
| `scripts/check-buy-links.mjs` | a buy link that skips the `/go/` click layer |
| `scripts/check-buy-button-contrast.mjs` | a server-rendered `.buy-btn` under WCAG AA (4.5:1) in any state a reader sees — resting, hover, active, and disabled ("No listing yet") where the page has one — in every `netlify/functions/*.mjs` that defines the rule (`BUY_BTN_CSS` from `_buy-button.mjs` spliced in where a file names it); colours resolved by the cascade (specificity, then source order), so a page-wide link rule (`.article a`, `td a`, any bare-element or page-wrapper ancestor) that out-ranks the button's own colour fails too — the shape that shipped Field Notes' "Buy at OpticsPlanet" as #1d6fb8 on #4a9edd (1.8:1), while white on that blue (product pages, fit guides, the hub and /gg/ hovers) was 2.9:1. A state with no stated colour or background fails. **And the `js/affiliate.js` buttons** — `.part-affiliate-btn` (filled) and `.part-affiliate-variant-btn` (ghost: text on white) — read out of the inline `<style>` of every root page that styles them (today `gunforma-parts-catalog.html`, `gunforma-build-detail.html`, `build-templates.html`; the Armory loads the module for prices only and draws none): each state at AA (the ghost's hover was #2a7bbd on #eaf4fc, 4.04:1), and every colour a state resolves to (text, background, border) identical across the pages, so one copy cannot keep an old blue — the catalog's old #2a7bbd fill passes AA alone at 4.50:1 and is caught only by that. Sizes may differ per page and are not compared. No page styling a class fails too |
| `scripts/check-brand-blue-text.mjs` | the old brand blues #4a9edd / #2a7bbd back on a light background — as text, a link, a control fill, a focus border or outline, a checkbox accent — in every file that used them: Wave 1's five audited files (`gunforma-parts-catalog.html`, `gunforma-build-detail.html`, `build-templates.html`, `gun-hub.mjs`, `_page-chrome.mjs`) and Wave 2's forty more (every other page, the Armory, the admin pages, the functions, `js/part-picker.js` and the other shared scripts, `go.js`). #4a9edd is 2.91:1 on white and 2.78:1 on the #fafaf8 body, #2a7bbd 4.31:1 on #fafaf8 and 4.04:1 on the #eaf4fc hover (4.5002:1 on pure white, by a hair). Light backgrounds take #1d6fb8 (5.23:1 on white, 4.69:1 on #eaf4fc, 4.70:1 on #f4f3ee), and a hover that darkens a blue fill takes #175a96. **Allowed by name, each with the background it was measured on in a browser:** the dark nav's `.nav-link.active`, `.nav-btn.cta` (where it is an outline), `.nav-menu .nav-sub`, `.nav-menu a:hover` (#4a9edd 6.60 / 6.11:1; #1d6fb8 would FAIL at 3.67 / 3.40:1), the legal pages' outline `.nav-btn`, the auth pages' `.hero-eyebrow` on the dark hero strip, the profile's `.avatar`, `.profile-edit-btn:hover` and `.tab-btn.active` in its dark header, the homepage hero's `.btn-ghost:hover` / `.btn-outline-light:hover`, the functions' shared 404 page link, the signed-in inbox in the nav, and the Gun Guide share image's palette (a `line` entry: not CSS, drawn on its own #0e0f11). One inversion: on the legal and how-we-check pages the nav CTA is dark #0e0f11 text on a #4a9edd fill (6.60:1), where #1d6fb8 would be 3.67:1, so it stays; a blue fill with WHITE text is never allowed (2.91:1). A banned colour on a line with no selector to read, or an allowlist entry whose rule is gone, fails too. **A value-ban, not a measured contrast check** — the measured version (compose each blue's real background in a browser, hover and focus included) needs a deployed page and belongs in `check-routes.mjs`, a follow-up. Translucent rgba glows of the same blues (focus halos, the hero gradient) are decoration and not banned. A file that starts using a blue is covered only once it is in `FILES` |
| `scripts/check-analytics-snippet.mjs` | a public page or HTML-emitting function without the Cloudflare Web Analytics tag, an excluded page with it, or a `/b/` or `/u/` page that renders it twice (double-counted) — discovers pages and functions rather than listing them, and renders `build-og.mjs` / `profile-og.mjs` against a stubbed fetch |
| `scripts/check-category-labels.mjs` | a `parts_snapshot` category with no label — `.part-type` is `text-transform: uppercase`, so it reaches a reader shouted ("OTHER_PARTS"); also a section declared with no group, which renders in no group heading and so nowhere at all |
| `scripts/check-categories.mjs` | the browser and server category lists differing; a category in no build section; a page carrying its own category list; a spec sheet the product page never renders |
| `scripts/check-canonical-coupling.mjs` | `build-og.mjs` or `profile-og.mjs` replacing a literal its page no longer contains, or a page carrying a noindex or canonical its function never strips |
| `scripts/listing-rules.test.mjs` | `_listing-rules.mjs` drifting from the documented stale-price and sort rules |
| `scripts/maker-link.test.mjs` | `js/maker-link.js` and `_maker-link.mjs` drifting apart — the same unpaid buy button labelled, or disclosed, differently on the catalog panel and the part page |
| `scripts/variant-swatch.test.mjs` | `js/variant-swatch.js` and `_variant-swatch.mjs` drawing the same colour differently — the catalog chip and the product page's buy-row swatch disagreeing; also an Icarus Precision "FDE/Gold" (frame/panel — `FRAME_COLOUR_BRANDS`) drawn as a two-tone split instead of its frame colour, or another maker's real two-tone ("Black/Cherry") losing its split |
| `scripts/display-name.test.mjs` | `_display-name.mjs` printing a product without its brand ("AMAG 15 SG9") or with it twice ("Magpul Magpul AMAG", "Sig Sauer SIG P365", "Radian Weapons Radian Ramjet") — pins every live name shape: full-brand prefix, first-word and initials short forms, a listed alias, a brand mid-name, another maker's name inside the name; and `js/display-name.js` drifting from it — both copies over every pinned case, every product in `scripts/fixtures/product-names.json` and a seeded fuzz |
| `scripts/check-display-name.mjs` | a render file printing a raw product name (`p.name`, `item.name`, `part.name`, … on a line that emits HTML or DOM text) instead of `displayProductName()`, so a new section or category ships "AMAG 15 SG9" with nothing saying Magpul; also an allowlist entry whose line is gone |
| `scripts/check-guide-content.mjs` | a guide page declared without content or vice versa; typed prices or counts in guide prose; a hub `<title>` at 60 characters or over, or off the "`<model>`: Which Mags … Fit \| Gunforma" shape |
| `scripts/check-home-picker.mjs` | the homepage's "What fits your P365?" picker drifting from `GUN_HUBS` — a hub with no button, a dead button for a gun with no hub, a wrong order or name, the index link not last, or a typed count in its copy |
| `scripts/check-nav.mjs` | a nav copy drifting from the one shape — a public page or nav-rendering function whose header is missing the Armory link (how #218 shipped it on two pages and nowhere else), Armory active off its own page or inactive on it, a flat "Your P365" bar link surviving, the hamburger's "Your P365" dropdown drifting from `GUN_HUBS` (hubs, order, `GUN_META` names, the index link last — the picker's contract), a menu missing its signed-out bottom group (`class="anon"` Sign in / Create account, which nav.js swaps for the account entries on sign-in and restores on sign-out), a menu-styling file missing the dropdown's CSS block, or a server-rendered page (found, not listed: any function emitting a nav) whose nav lacks the `#nav-signin` hook, that renders a nav without `navScript()` (nav.js) once, or that keeps an inline hamburger script beside it; and the Admin bar — any `gunforma-admin-*.html` whose bar is not the one list in order (Review queue, Post a build, Add a part, Edit part, Needs data, Field notes, Outreach, Security, ← Site), whose own entry is not the only one marked `here` + `aria-current`, or that does not style `.here`, or `js/nav.js`'s `ADMIN_MENU_LINKS` (the three-line menu's Admin group) not that list or not rendered |
| `scripts/check-builds-switch.mjs` | the Community Builds / Build Templates switch drifting between its two copies — `gunforma-builds.html` and `build-templates.html` each carry the segmented control above their title, and the guard requires one CSS block (`/* BUILDS SWITCH */`) byte-identical in both, the markup identical apart from `aria-current`, the two links in order, `aria-current="page"` on the page's own segment exactly once, the switch inside `.page-header` above `.page-title`, and segments at least 44px tall on a phone. Plain links, not tabs: each page stays its own URL; `check-routes.mjs` asserts the served copies (builds-page.mjs serves the first) |
| `scripts/upstream-failure.test.mjs` | a server-rendered page answering 404 or 410 when PostgREST failed rather than said zero rows — runs the four lookup functions against a fetch that rejects, times out, answers 5xx or answers 2xx with the wrong body, and requires 503 + Retry-After after one retry |
| `scripts/go-bot.test.mjs` | the `/go/` click classifier calling a reader's browser a bot or a tool a reader — runs `_lib/go-bot.mjs` over real user agents (Chrome, Safari iOS, Firefox, Edge, Samsung Internet → reader; curl, python-requests, Googlebot, Screaming Frog, HeadlessChrome, facebookexternalhit, none at all → bot) and holds that nothing but the user agent decides |
| `scripts/go-gate.test.mjs` | the `/go/` bot gate letting a sweep through to the retailer or stopping a reader — runs `classifyClick()` and `go.js` under Node: each rule in its order (`ua-missing`, `ua-pattern`, `no-sec-fetch` on Chrome ≥ 80 / Firefox ≥ 90 only, `not-navigate`, `no-user-activation` not on WebKit, `burst-ua`, `burst-ip`), the 6th click in a minute gated and the 5th not, an unreadable count failing open; a real click a 302 to the tracked URL with an unchanged row; a burst (by user agent, and eight requests from one IP) a 200 page with no Location, noindex meta + header, the PLAIN retailer URL never the tracked one, and a logged row with `is_bot` true and its `bot_reason`; the burst read sent with the service key, for this user agent, the trailing minute, `limit=5`; a slow or failing read redirecting; `x-go-no-log` never judged or counted; a bot row landing without `bot_reason` (the `no-reason` rung) before the migration; and `BURST_PER_MINUTE` equal to the `link_clicks_classified` view's burst number |
| `scripts/click-report.test.mjs` | the click report counting rows instead of people — `scripts/click-report.mjs`'s `summarize()` / `formatReport()` over fixture rows of `link_clicks_classified`: the headline is the human count, a row is human only when the view says `human = true`, `renderer-check` rows count nowhere, per-partner numbers lead with human, every non-human row is accounted for by reason, the top five non-human user agents most first |
| `scripts/check-field-notes.mjs` | a Field Notes slug declared without a file or a file nothing declares; a fenced ```` ```registry-row ```` block left in a committed note (it renders as visible code; the row lives in `_field-notes-meta.mjs` — checked here, not in the shared lint, because the admin editor lints a pasted draft that still carries it); a date in the front matter (they live in the registry); a typed dollar figure or a retailer link in the prose — or in a directive's args or body (a best-for label, a pros/cons line, an FAQ answer, a changelog entry, a ::build body line); a directive that does not parse, an unclosed picks/rank/faq/build block, or one naming an unknown gun; a picks/rank/compare slug — or an ::unlocks, ::colors or ::build slug (baselines included) — that is not a live catalog product (against `scripts/fixtures/product-names.json`); a `+ pro` / `- con` line in a ::rank card outside the draft fixture and the grandfathered pre-rule article (Field Notes use `~` changes-from-factory and `=` stays-the-same); an ::unlocks or ::build slug in the wrong category for its role, or a ::build role _markdown.mjs's `BUILD_ROLES` and _guide-blocks.mjs's `BUILD_ROLE_META` disagree on; ::picks outside 3–7 entries or naming a part with no ::rank card on the page; a ::compare column or category `_guide-blocks.mjs` does not declare, a compare of one part, or one mixing categories; a malformed registry changelog entry; an image under `/guides/`, which the forced rewrite swallows; the heading lint — a `# ` heading in a body (the title is the page's one H1), an H2 that names nothing ("Overview", "Introduction", "Details", "Conclusion" — the table of contents lists every H2), a malformed or over-long `{toc="…"}` label; a `::rank` card after a `::fit` box in the same H2 section, or H3 sub-group (a fit box goes after the last card of its group, never between cards — `field-notes-lint.mjs`); registry `tags` that are not lowercase slugs or repeat. An H3 outside a ::rank card is a printed warning, not a failure (the TOC skips H3s). **The type check:** a front-matter `type` missing or outside `fit / trap / comparison / roundup / explainer / builds / new-part` fails; each type's required sections (one ::faq of 5–8, no question-word title, and the per-type blocks and H2s in `lintSections()`) print as warnings. **The voice lint** (`scripts/field-notes-voice.mjs`, `field-notes/VOICE.md`) over prose, headings, ::picks / ::rank labels, `~`/`=` lines, ::build names and ::faq answers — blockquotes, code and link URLs skipped — fails implied testing ("we tested", "at the range", "after N rounds"), verdicts ("best overall", "top pick", "worth it", "we recommend"…), feel words ("crisp", "feels"…), hype, a "Pros"/"Cons" heading, a label exactly "Best" or starting "Best overall", and a blockquote without an attribution linking its public build (`/b/…`); unbacked quality words, "downside"/"drawback", vague counts, negative fit language ("doesn't fit", "won't fit", "not compatible", "will not work", "refuses" — a note lists only what fits; the Armory warns about bad pairs) and a ::rank card's prose that never names its product print as warnings. Every hit names file, line, phrase and why |
| `scripts/check-real-builders.mjs` | a real builder's handle or email in a test, fixture, page, doc or comment of this PUBLIC repo — #311 and #312 shipped a real builder's handle, first name, Instagram URL and build name as "fake" test data. The list is kept OUTSIDE the repo (`GUNFORMA_REAL_BUILDERS`, `GUNFORMA_REAL_BUILDERS_FILE`, or `~/.config/gunforma/real-builders.txt`), because the list is the data being kept out; with none present (CI, Netlify) it prints "skipped" and passes, and a list file tracked by git fails it. Whole-token, case-insensitive, `_`/`.` swapped for handles; binaries skipped (check screenshots by eye); `field-notes/` (public builds credited on purpose) and applied migrations exempt. Test data uses obviously fake people: `test_builder_a`, `builder.a@example.com` |
| `scripts/admin-part-platforms.test.mjs` | the add-a-part page letting an admin tick two platforms for a part that is not an optic or a light (a magwell, a comp, a slide), which `create_product()` would only refuse at Check; an optic or light losing its multi-platform checkboxes; a switch from Optic to another category silently dropping a ticked platform instead of blocking until one is left; or the gate's sentence drifting from the database's "only optics and lights cross" — runs the page's own `togglePlatform`, `renderWhat` and `bodyBlocker` |
| `scripts/admin-part-slide.test.mjs` | a slide variant's "Optic cut(s)" not checkbox chips over every `optic_cuts` row (`none` not clearing the rest or another cut not clearing `none`, the order ticked not kept as the primary-first list, two cuts not sent as `optic_cuts` or one not sent as `optic_cut`, several cuts not blocked before the migration, the footprints preview missing, the identity not the SET of cuts, an existing variant's full set not shown); the cut going back to a free-text box (a typo then refused only at Check, after the whole form), the dropdown missing an `optic_cuts` row or `none`, the identity mirror no longer reading `'none'` as blank, or a saved cut not matching a new row with the same cut in add-variant mode; the recoil-spring label (`slide_specs.required_spring_weight`, one string per platform + slide length — guard 6) typed freehand where slides of that platform + length already carry one, a P320 length with no slides not defaulting to SIG's part name, a platform switch leaving the old platform's label behind, a length switch not re-deriving it, another platform's label offered, or a disagreement silently picked; the Optic cut going optional again — a blank slide row not blocking Check and Save (in add-variant mode too), not marked red or not named by row, a value pre-selected, `none` refused, an `optic_cuts` row not selectable, another category gaining a required option, or an existing variant's saved cut not shown — runs the page's own `lookupOptions`, `variantHtml`, `identityOf`, `springLabelFor`, `syncSpringLabel`, `springFieldHtml`, `requiredOptionProblems`, `refreshRequiredMarks`, `saveReady`, `existingOptsHtml`, `runCheck` and `runSave` |
| `scripts/admin-data.test.mjs` | the Needs data page (`gunforma-admin-data.html`) losing its "missing pin" cards or widening them — one card per pin from `js/sync-pins.js`: an OpticsPlanet link with no MPN, or an Olight link with no barcode, not listed, or listed without its Edit link, option, SKU / UPC hint and listing; a link that HAS its retailer's pin, another retailer's link, an OpticsPlanet link on the barcode card, or a retired link listed; a read not sent as live + `<pin> is null` + `partners.slug` in that pin's retailers; the rows moving the Not approved, no-buy-link or Unspecified counts; a failed read taking the page (or the other card) down instead of saying so in its own card; or the page naming a retailer slug itself — runs the page's inline script against a stub that applies the filters it sends |
| `scripts/gtin-norm-browser.test.mjs` | `js/gtin-norm.js` (the barcode shape Edit part suggests) drifting from the nightly sync's `gtinNorm()` — lifts the function's text out of `scripts/refresh-affiliate-prices.mjs` (not imported: that file needs csv-parse, absent from the build) and requires the browser copy's body to be the same text, then runs both over the sync's pinned cases and a seeded fuzz |
| `scripts/sync-pins.test.mjs` | the retailer → price-sync pin mapping having a second copy or drifting from the sync — `js/sync-pins.js` not declaring exactly the merchants `scripts/refresh-affiliate-prices.mjs` routes (`PARTNER_CONFIG`, read as text: same merchant ids and hosts), OpticsPlanet not pinned on the MPN (MPN and barcode starred and suggested, the barcode note) or Olight not on the barcode (only the barcode starred and suggested, its help text, no MPN asked), a partner whose pin is not starred or has no help or warning, the non-Awin `optics-planet` row treated as synced, or any page, `js/` script or function naming a sync partner's slug beside a pin field, or either admin page not loading the file |
| `scripts/admin-part-optic-label.test.mjs` | the add-a-part page's optic label preview holding a JS copy of the optic rule instead of asking `optic_variant_label()` through `sb.rpc` (one request per colour / dot / reticle / bundle); a missing function (PGRST202 — the page shipped before the migration) not falling back to `storedLabel()`'s colour · finish silently, or being asked again; a passing failure not asked again; the "labels differ" banner shown while an optic label is still being asked, or not shown on a real disagreement; a slide or a sight (which carries a dot colour) asking the rule or previewing anything but colour · finish; the Change form's label note not describing the optic rule on an optic — runs the page's own `previewLabel`, `requestOpticLabel`, `visitorLabel` and `labelCheckHtml` with `js/variant-label.js` against a stubbed rpc |
| `scripts/admin-part-variant-edit.test.mjs` | the add-a-variant page's Change breaking its rules — a retired row offering Change, or Retire / Restore / Delete / another Change acting while a form is open; the form not prefilled with the saved label, colour, SKU, MSRP, notes, cut chips, extra photos and stray option values, or not drawn by the new-variant renderer (or carrying its duplicate / remove / retailer furniture); a field sent that did not change, a changed field not highlighted, a cleared text field not sent as null; Check enabled with nothing changed or with no cut ticked on a slide; Save changes enabled before a Check passed, or Save sending after the form moved since that Check; the dry run's before → after list not shown, a refusal shown with its function prefix, a pre-migration Check not saying so; Cancel sending anything or keeping the form; any write except `update_variant()` — runs the page's own `existingRowHtml`, `variantHtml`, `veOpen`, `veChanges`, `veProblems`, `veCheck`, `veSave`, `veStatusHtml`, `refreshEdit`, `onInput` and `onClick` against a recording stub |
| `scripts/admin-part-edit.test.mjs` | the Edit part page (`gunforma-admin-part.html?edit`) breaking its rules — the search not matching brand, name, address and variant SKU (every word), or a result without brand + name, category, platform, active variant count and the discontinued badge; a part not opened prefilled in the add-a-part sections (Product, Fitment notes, Spec sheet, Fits with, Variants, Retailers, History) or its variants not the add-a-variant rows; slug, category or id shown without its locked reason, prices and stock without the sync's; a field sent that did not change, or sent without the loaded `updated_at`; a changed field not marked or counted; a blank required field reaching the database; Save changes on before a Check passed or after the form moved; the platform impact not listed; a stale refusal without Reload, a refusal with its function prefix, a pre-migration Check not saying so; Cancel sending anything or keeping the edits; Edit part not marked in the Admin bar in edit mode; the Edit links gone from Add a part, add-a-variant mode, Needs data or the queue; and History's Revert — a field without its Revert (or an entry of several without "Revert this edit"), a revert sending anything but the entry's old values, to anything but the function that made it (`update_variant` on the entry's own `variant_id` for a variant), or saving before its Check passed; a revert offered when a newer entry changed the same field, when the value now is not the entry's "to", or when the Check's current value is not; a refusal shown with its function prefix; a revert offered while the part form has changes or a Change form is open; an entry that cannot be reverted (retire, restore, delete, a retired or deleted variant, moving the default, a Material mirror, no variant id) hiding its reason; and the Retailers section (2026-12-15) — a link without its retailer, URL, tracked link, pins and the sync's price / stock / last checked / matched by, or an input for any sync column; a change sending a field that did not change, or the page sending a tracked link it built (it sends none; the database builds and rebuilds it, and the Check's before → after shows it), an emptied tracked link not sent as null (rebuild); a non-http(s) URL or tracked link leaving the page; Save on before a Check of exactly the form; a refusal (a merchant-id mismatch naming both ids, a bad URL, a pre-migration Check) shown with its function prefix or with Save on; Retire link / Restore link not checking at once, a retired variant's link offered Restore; a variant Change, Retire or Restore, another link control or a Revert left on while a link form is open, or link controls on while the part form has changes; a link entry in History not reverting through `update_variant_links` on its own `link_id`, or an add, a retire, a retired link or a link changed outside the page hiding its reason; and the Spec sheet section (2026-12-21) — a rule field not drawn, another category's drawn, or a derived column (slide class, fit tier, comped-or-ported) editable or without its reason; `port_style_is_makers_name` not a yes/no or `bore_profile` not a standard / bull dropdown; an unchanged spec field sent, or Save spec sheet on before a Check of exactly the form; the impact list not shown, a refusal shown with its function prefix, or a pre-migration Check not saying so; Cancel sending anything or keeping the edits; the sheet, the part form, the variant buttons and the link controls editable at the same time; a spec entry in History not reverting through `update_product_specs` — runs the page's own `pe*` and `lk*` functions, `renderTarget`, `onInput` and `onClick` against a recording stub; "Fits factory X-series slides" not offered as Yes / No / Not stated on a P320 barrel, or asked on a P365 one |
| `scripts/admin-part-variant-retire.test.mjs` | the add-a-variant page's Retire / Restore / Delete writing anything but its one function (`retire_variant` / `restore_variant` / `delete_variant`) or writing a variant or link table directly; a write before Confirm, or Confirm enabled before the function's dry run passed; retiring the default without the new default in the same call (not preselected and named when only one other variant is live, a dry run before one is chosen), or a non-default retire sending one; Retire enabled on the only live variant; Delete enabled while `variant_references()` reports a blocker, or its reasons not shown; the delete dialog not saying how many photos go; retired variants not greyed with Restore; a refusal shown with its function prefix or not at all; a pre-migration page acting as if the functions existed; and the catalog, product page or Armory read (or `v_optic_slide_variant_fit`) no longer filtering `retired_at` — runs the page's own `existingRowHtml`, `vmWhyNot`, `vmCall`, `vmOpen`, `vmDryRun`, `vmConfirm`, `renderVModal` and `onClick` against a recording stub |
| `scripts/optic-cuts.test.mjs` | a slide variant's several optic cuts read or worded wrong — `js/optic-cuts.js` not reading the `variant_optic_cuts` set in position order (else the one `optic_cut`), "No optic cut" / "X cut" / "display_name (value)" drifting, a plate row undoing a direct fit for the same cut; a slide page not listing every cut and, under each, exactly the approved live optics that fit through it, a two-option slide whose options differ not listed per option, the pre-migration fallback (`;column`) lost, a `none` slide listing optics; an optic page not listing each slide under the cut it fits through (direct before plate) or rendering a heading over nothing; `js/optic-cuts.js` dropped from product-page's `included_files` — runs the helper and `product-page.mjs` against a stubbed PostgREST. The database half is `supabase/tests/variant-optic-cuts.sql` in check-migrations |
| `scripts/live-variant.test.mjs` | a saved part (a build's, a Gunforma guide's, an Armory build's `parts_snapshot` entry) showing the copy it saved instead of its live variant after `update_variant()` changed it — the `/b/` parts list or JSON-LD as served by `build-og.mjs`, the build page's hydration (`resolveVariant`), an opened Build Template's option, photo, "MSRP" or card total, or the Reddit / plain-text export's option or MSRP; a retired or deleted variant, or a failed variant read, not falling back to the saved copy (a blank option, or a 503); a live variant's missing MSRP or photo filled from the saved copy; `build-og.mjs` reading retired variants; `js/affiliate.js` keeping no `VARIANT_BY_ID`; or any surface writing to the snapshot it read — runs `js/live-variant.js`, `build-og.mjs` against a stubbed PostgREST, the pages' own scripts and `js/armory-share.js` over one fixture edited from "Black" $454 to "Stealth Black" $477, then retired |
| `scripts/armory-fit-p320.test.mjs` | `js/armory-fit.js`'s P320 rules judging wrong over production rows (`scripts/fixtures/p320-fit.json`) — a gun build's stock PRO cut not fitting exactly the 15 PRO-pocket optics (an RMR, RMSc or SIG-LOC optic tagged as fitting), a picked slide not judged by its variant's `optic_cut` (`none` → no optics and "No optic cut on this slide."; no cut recorded → the page's Data gap line), an FCU build with no slide given a verdict instead of "Pick a slide to see which optics fit."; a light not judged by the picked grip's `grip_rail_type` (picatinny → the distinct 1913 lights; none → none and "This grip module has no rail."; anything else → no verdict) or, with no grip, by the gun's own `light_compatibility` rows, a light shown twice, an FCU build with no grip given a verdict instead of "Pick a grip module to see which lights fit."; a P320 slide judged by anything but `slide_length_in >= housing_classes.min_slide_length_in` of the picked grip's class, else the stock class; a P320 build offering grips by anything but that rule (`gripOffered()`: a 3.9" slide → all four classes, 3.6" → XCompact only, FCU with no slide → all, a picked slide's length over the stock one) or the list disagreeing with the grip tags; or a P365 XMacro build's verdicts moving off the literals `main` gave before the P320 rules; a factory X-series slide (`guns.factory_x_series_slide`) reading "Fits" over a barrel its maker says doesn't fit one (it is the pickable `warning`, "May not fit"), an unstated barrel not reading unconfirmed there, an aftermarket slide or a P365 build asked at all, the warning outranking a refusal, or a stock slide with `guns.has_lci` taking a barrel without the LCI cut |
| `scripts/armory-p320.test.mjs` | the P320 Armory through the pages' own scripts — the P320 tile opening on gunforma.com or staying shut off it (`isApexHost()` in `js/site-url.js`, the browser copy of `field-note.mjs`'s `isApex()`), the model step listing a P320 that is not in `P320_MODELS` or out of order, the P320 grip list not following the build's slide (`availableFor('frame')` → `gripOffered()`) or the P365 grip list changing, the P365 model step changing, optics and lights not crossing the platform filter on a P320 build (or anything else crossing, or crossing on the P365), a saved P320 build reopening without its optic or light, the `/l/` page (`js/armory-share.js`) judging a P320 gun or FCU build differently from the Armory, a P365 `/l/` page sending a P320 read, or `js/build-fit-line.js` reading or rendering anything for a P320 build; the X-series warning losing its card, its "Works, with a catch" line or its place outside the "N fit" count, `/l/` judging it or the gun-level LCI differently from the Armory (it must read `is_lci`), an outage there read as "Fits", or a missing column breaking either page |
| `scripts/feed-lookup.test.mjs` | the manual Feed lookup workflow (`.github/workflows/feed-lookup.yml` → `scripts/feed-lookup.mjs`) printing anything of the feed URL but its filter segments' names and counts (the Awin API key is in its path), missing a category / brand / merchant filter in that URL (so "not in the feed" would be read as "not sold"), or matching wrongly — a term found as a digit run inside an unrelated barcode (barcodes match whole; the first live run found "200988" in four), an MPN, SKU or barcode not found with its hyphens and spaces ignored, a multi-word name term not found when its words are out of order, a two-letter term matching identifiers by accident — or a hit not printing name, mpn, gtin, price, stock and the merchant link |
| `scripts/admin-field-notes.test.mjs` | the admin field-notes editor (`gunforma-admin-field-notes.html` + `netlify/functions/admin-field-notes.mjs`) overstepping — a request without an admin session (no token, a bad JWT, a signed-in non-admin, a profile that is not the JWT's own user) answered anything but 403, or sending any GitHub request first; a write to a path off the allowlist (`field-notes/<slug>.md`, the registry, `guides.html`) or to a branch that is not `admin-(edit\|publish\|new)/<slug>-<yyyymmdd-hhmm>` not refused before any request; any merge, any DELETE, any move of `main`, a PR not based on main; a save that is not ONE commit of the note + the registry, that writes with a FAIL in the text, without "What changed", or on the fixture, that bumps `updated` without "This is a full review", or that opens a second PR while one is open for the slug; publish/unpublish changing more than `draft` in the row (first publish: `published`/`updated` today + "First published.") or not adding/removing the index card; a pasted draft whose `registry-row` block is left in the file or whose row is not added with `draft: true`; writes without `GITHUB_FIELD_NOTES_TOKEN` not answering "GitHub token not set — see setup"; a registry edit that changes a byte outside its row, or another row (`verifyRegistryEdit` re-imports the file); the editor and `check-field-notes.mjs` not sharing ONE lint (`scripts/field-notes-lint.mjs` → one `VOICE_RULES`); the page without noindex, with an analytics tag, in the sitemap, with a `requireAdmin()` that differs from the other admin pages', a `confirm()` dialog, or an admin bar that does not link it — runs the handler against a mocked GitHub (an in-memory repo seeded from `main`'s real files) and a mocked Supabase Auth, asserting on the requests actually sent |
| `scripts/admin-outreach.test.mjs` | the admin Outreach page (`gunforma-admin-outreach.html`) or the two-factor enrollment page (`gunforma-admin-security.html`) overstepping — a signed-out visitor not sent to sign-in, or a signed-in non-admin not shown "Admins only", or either asking `outreach-admin` (or the MFA API) anything first; the funnel's % taken of anyone but the invited, or not cumulative; Follow up today listing a row the view gave no reason, or out of urgency order; the DM drifting from Alex's wording (the creator wording for a DM invite, the older one for an email invite), or an email address used as a name; Copy link rotating the link before its warning is confirmed, or the link left in the page after the modal closes; an unclaimed person (Invited / Opened, either channel) without Copy link and Send email in its row, its Follow up line and its card, or anyone else with them; Send email with no address not off (with its reason as the tooltip), or sending anything; Send email sending before its warning, or asking anything but `send-email`; the label not the name or @handle over the email and the build name; the card without Copy email, or a DM person's email not editable and saved; `?person=` not opening the card; a `confirm()`, a claim link logged or kept in storage; an enrollment code sent malformed, or the page believing `challengeAndVerify()` over the factor list; a claimed person whose `email_confirmed` is false without the "Email unconfirmed" badge on the row and the card and a Resend confirmation button that asks `resend-confirmation` for that person and nothing else, or either shown for a confirmed, unknown (null) or unclaimed person; an admin page's bar missing Outreach or Security, a page still linking the old creators page, the creators page back, its 301s or the `/gunforma-admin-*` `X-Robots-Tag` gone from `netlify.toml`, or either page indexable or carrying the analytics tag — runs both pages' inline scripts against a stubbed client. The stage and follow-up RULES are the database view's, pinned by `supabase/tests/outreach.sql` in check-migrations; the function's admin check and its never-store-the-link rule by `scripts/outreach-admin.test.mjs` (Node 22, `NOT_BUILD_CHECKS`) |
| `scripts/admin-post-invite.test.mjs` | Post a Build's "Invite the builder" (`gunforma-admin-post.html`) breaking its one step — a handle not ticking and holding "Private creator draft", the button not reading "Save & create invite", an Instagram handle's dots not shown becoming the Gunforma username's underscores; the handle not checked (`check-handle`) BEFORE the build is saved, so a held handle leaves a stray draft; a held handle not offering "Add this build to their existing invite" when the invite can take one (or offering it when it cannot: a profile, a claimed or declined invite), or that button making a second invite instead of `add-to-invite`, or saving the build twice; the draft saved as anything but a hidden `draft` with no consent; `post-invite` not carrying the build, the handle, the Instagram URL, the email, where found and the notes; the result not showing the link once with Copy link, Copy DM message in Alex's wording, Send email only with an email (sending the SHOWN link, not rotating) and Open in Outreach on the person; a link logged, kept in storage, or left in the page after Post another; a throw after a draft insert looking for an approved build to roll back; any admin page invoking `launch-invite` or `invite-builder` (new invites are creator invites only) — runs the page's inline script with `js/invite-dm.js` against a recording client. The person and invite rows are `outreach-admin`'s, pinned by `scripts/outreach-admin.test.mjs` |
| `scripts/creator-claim-username.test.mjs` | the creator claim page (`gunforma-creator.html`) forcing or mishandling the username — the Username field missing, not above the sign-in and the claim, or not pre-filled with the invite handle; the creator's own handle (any case) or the signed-in account's current username not reading Available, or looked up; a name outside 3–24 letters/numbers/underscores not reading "Invalid", a profile's name (any case, `_` escaped for ilike) or one `username_is_held()` holds not reading "Taken"; the preview "Your page will be gunforma.com/u/…", the hero title, the card or the note box not following the name, or the button saying anything but "Claim my build"; Claim enabled without consent AND an available name; the default claim sending a `username` (it must be the old request), a chosen one not sent, the success state naming anything but the name the server wrote; `username_taken` / `username_invalid` not shown at the field; the choice lost on the sign-in round trip (it rides as `&u=` in the return address), or a stored choice read back; the signed-out form out of Alex's order (Google, "or", Username, E-mail, Password with "At least 8 characters", the agreement box, the opt-in, Turnstile, the button) or a confirm-password field back; the signed-in opt-in (its original wording, OPT_IN_TEXT in the harness) reworded, unlinked, pre-ticked, or `marketing_consent` sent when it is not ticked — runs the page's inline script against a recording supabase stub. The database half — the same refusals and the handle staying reserved for the claimer — is `supabase/tests/creator-claim-username.sql` in check-migrations |
| `scripts/creator-claim-signed-in.test.mjs` | a creator claim link opened by someone already signed in claiming in a way that renames or misplaces an account (2026-12-06: an admin opened a creator link signed in and the claim renamed the admin account to the creator's handle) — an account that has a username offered the username field, a claim from it sending any `username` (a name from `&u=` included), the question not "You're signed in as @<name>. Claim these builds with this account?" with "Claim with @<name>" then "Use a different account", that button not signing out and landing on the same `?t=` link alone; an admin shown a claim button, the username field, the agreement or "Not interested — delete this page" (which deletes the creator's drafts), or the note box telling an admin "One click below deletes everything we drafted." instead of "Admin preview: this is what @<handle> sees. Claiming and deleting are turned off for admin accounts." (a creator keeps the original), instead of "You're signed in as an admin. Open this link in a private window to test.", or a server `admin_cannot_claim` not landing on those words; an account with no username yet losing the field; an unreadable account (`get_my_profile()` failing) guessed into a claim screen; a signed-out visit asking who is signed in — runs the page's inline script. The server half (creator-claim's `claim`: `admin_cannot_claim` before any write, an account's own username always sent so it is never renamed, a failed profile read refused) is pinned in `scripts/signup-functions.test.mjs` |
| `scripts/creator-claim-token.test.mjs` | the creator claim page (`gunforma-creator.html`) showing or claiming an invite that is not the one in its URL — a load with no `?t=` previewing a token from localStorage or sessionStorage instead of "Open the link from your message again" (how an email confirmation opened in a phone's browser claimed another creator's invite, 2026-12-06), a stored token from another invite winning over `?t=`, the token written to storage at all, the old `gf_creator_token` / `gf_creator_username` keys left in place, Google's `redirectTo` not this page with `?t=` (and `&u=` for a changed name), the email sign-up done by the browser instead of ONE `signup_and_claim` call carrying this invite's token, a password sign-in or "not you?" reloading without `?t=` in the address bar, an "Is this your Instagram?" step back (removed 2026-12-06 — the invite comes only from the link) or Claim waiting on anything but the one agreement box, `?t=` left in the address bar after a claim or decline — runs the page's inline script (`scripts/_creator-page-harness.mjs`) against a recording supabase stub |
| `scripts/creator-signup-form.test.mjs` | the creator claim page's signed-out form (`gunforma-creator.html`, 2026-12-06) — the opt-in not in its original words with its Privacy Policy link (OPT_IN_TEXT in the harness), not under the agreement box, pre-ticked, or not sent as `marketing_consent` (false unless ticked); a field error anywhere but under its own field (never the top of the page), a form with one sending anything; "At least 8 characters" not shown or not turning green; the server's `email_exists` not under the e-mail as "You already have an account. Sign in to claim" (and that link not switching the form to sign-in), `password_short` / `captcha_failed` / `username_taken` not at their fields, `rate_limited` or an unknown error not right above the button; the button not reset (enabled, "Claim my build", no spinner) or Turnstile not reset after ANY error, or `?t=` dropped from the address bar on a failure; the completion screen not word for word ("Your build is live", "Thanks for joining Gunforma, @<username>!", the address, the spam line, "View your build" to `/u/<username>`, "Resend email · Wrong email? Fix it"); Resend or Fix it not going to `account-signup` with the completion secret, the secret stored anywhere, or the server's rate limit not read as words — runs the page's inline script (`scripts/_creator-page-harness.mjs`). The server half is `scripts/signup-functions.test.mjs` (Node 22, `NOT_BUILD_CHECKS`) |
| `scripts/signup-form.test.mjs` | the plain sign-up page (`gunforma-signup.html`, 2026-12-06) drifting from the simple form — out of order (Google, "or", Username, E-mail, Password, the agreement box, the opt-in, Turnstile, the button), a third checkbox, the opt-in reworded, without its Privacy Policy link, pre-ticked or not sent as `marketing_consent` (false unless ticked), a confirm-password field, the strength meter or a page-top error banner back, or the browser calling `signUp` itself instead of ONE `account-signup` call; a field error not under its field, or a form with one sending anything; `?next=` sent when `js/safe-next.js` refused it; `email_exists` not under the e-mail with a Sign in link; the button or Turnstile not reset after an error; the completion screen not "Registration complete" / the address / the spam line / Home / "Resend email · Wrong email? Fix it"; Resend or Fix it without the completion secret, or the rate limit not read as words — runs the page's inline scripts with `js/safe-next.js` |
| `scripts/claim-admin-open.test.mjs` *(Node 22.13 — under `NOT_BUILD_CHECKS`, like `outreach-admin.test.mjs`; run before deploying either function)* | an admin's own look at a claim link faking "Opened" in Outreach — `creator-claim`'s preview with an admin's session JWT not calling `creator_invite_preview` with `p_stamp_open: false`, or anyone else's (signed out, a non-admin, no profile, a failed profile read) sending more than the token hash; an admin's preview failing instead of falling back to the one-argument call while the migration is unapplied (PGRST202); `redeem-claim` stamping `claim_invites.opened_at` for an admin, not stamping a builder's first open, or moving a stamped one; or the magic link's `redirectTo` not the claim page with the same `?t=` — runs both functions under Node against a fake Supabase. The database half is `supabase/tests/creator-preview-admin-open.sql` in check-migrations |
| `scripts/field-notes-voice.test.mjs` | a voice-lint rule that no longer fires, or fires where it must not — every FAIL phrase, pattern and structural rule (Pros/Cons heading, "Best" label, unattributed quote) caught at its line, every WARN list printed not failed, blockquotes / code / link URLs skipped, whole-word matching ("smoothbore", "almost" do not match), an attributed quote passing, one hit per "Best overall" label (not two), and each type's required-section warnings — runs `lintVoice()` / `lintSections()` over synthetic notes |
| `scripts/field-notes.test.mjs` | `field-note.mjs` answering 404 when PostgREST failed, serving a draft on the apex, serving raw HTML or a `javascript:` link as markup, stating a stale price, or getting a fit verdict wrong — runs the handler over the `renderer-check` fixture against a stubbed catalog and pins every verdict shape |
| `scripts/field-notes-v2.test.mjs` | a Field Notes v2 block breaking its rules — a ::rank card's `~`/`=` lines not rendering under "What it changes from the factory part" / "What stays the same", the `baseline=` part not named and linked, the card's colour swatches not drawn from the live variant colours through the shared swatch rule or the manual-safety line rendered without a `manual_safety_variant` variant (or missing with one); the method line absent, doubled, or not sitting between the byline and the affiliate disclosure on a note with no ::picks (with one, the disclosure follows the picks box — guide-blocks.test.mjs), or not linking `/how-gunforma-checks-parts.html`; an ::unlocks count including an unapproved or discontinued part, losing the verified/likely split or the adapter count, rendering a zero-row line ("0 lights"), omitting the one zero a reader should see (no integrated magwell AND no add-on magwell on record), losing the slide side's direct/with-a-plate split or the derived recoil-spring requirement, or the dated footer; a ::colors table not putting the baseline (factory) row first (or drawing a factory row when `baseline=` is left out — it is optional), abandoning `colors.sort_order`, or the Cerakote column wrong; a ::build stating a stale price or MSRP (no fresh price reads "Check price"), a total that does not name its unpriced parts, a missing "needs a key/adapter, sold separately" or "fit likely, not verified" note, or — the hard rule — a pair the fit views refuse still rendering as a priced build instead of a visible refusal with `x-field-note-build` reporting the shortfall — runs `field-note.mjs` over the renderer-check fixture against a stubbed PostgREST |
| `scripts/field-note-furniture.test.mjs` | the page furniture every field note gets breaking — two elements with one id (the renderer's own `latest-updates` / `related-field-notes` / `on-this-page` must stay reserved), a table-of-contents href that is a bare `#id` (the chrome's `<base href="/"/>` sends it to the homepage) or does not resolve on the page, an H2 the TOC skips or lists out of order, Latest updates / Related field notes not closing it, a TOC on a page with fewer than 3 H2s or none on one with 3+, a second `nav[aria-label="On this page"]`, the collapsed `<details>` copy not directly under the method line or not matching the rail, a `{toc="…"}` label reaching the heading; the byline row out of order (author · credential · Last reviewed), a second visible date in it (the published date lives in the JSON-LD only), or a placeholder name when there is no author; the bottom author box coming back; two Related headings, or a Keep going line missing, not under the related notes, or not closed by All Field Notes (it leads with the note's live model hub, else `/p365/`); the JSON-LD not one `@graph`, Article's author not a Person when one is named, the breadcrumb not Home → Field Notes → title, an ItemList whose items do not match the ::rank cards or whose urls are not the cards' `/parts/` pages (rank 1 restarts a group), a Review or AggregateRating anywhere; a related note that is a draft, the page itself, or untagged-matches-everything, or ordered other than shared tags then newest reviewed, more than four — runs `field-note.mjs` over BOTH declared articles against a stubbed PostgREST; the HTML invariants live in `scripts/field-note-page-audit.mjs`, which `check-routes.mjs` also runs on every served field note (and fetches each ItemList url for a 200) |
| `scripts/fit-barrel-block.test.mjs` | the `::fit barrel=` box served open or without `<details>`/`<summary>` (it must close with JS off), listing a slide the fit view does not call `fits` or an unapproved one, slides out of brand-then-name order or unlinked, a barrel-length column back, a group's barrels not named and linked, a heading count that is not the rows shown or the wrong singular/plural, a zero-row box rendering nothing instead of its sentence, a missing dated footer, the slide embed losing its FK name (PGRST201); a group whose live sets diverged merged instead of refused in words; `check-field-notes.mjs` passing a group whose barrels fit different slides (it must name them and the slides), or a `::fit barrel=` slug not in the catalog or not a barrel; the parser accepting a list for `optic=`/`magazine=` or `optic=`/`magazine=` without `gun=` — runs `field-note.mjs` over `best-p365-fuse-threaded-barrels` against a stubbed PostgREST, and the guard over a temp copy of the tree; `--refresh-fixture` re-reads `scripts/fixtures/barrel-slide-fit.json` |
| `scripts/check-brand-case.mjs` | the brand written lowercase where a person reads it (Alex, 2026-11-23: **Gunforma**, capital G) — a root page or auth email mirror's text, `<title>`, alt / title / aria-label / placeholder, or description / og:title / og:description / twitter meta; a field note's title, description or prose; a string in `js/`, `netlify/functions/` or the edge functions (comments skipped). Only the standalone word is flagged — never a URL, domain, path, file name or email (`gunforma.com`, `/how-gunforma-checks-parts.html`, `contact@gunforma.com`); a sentence ending "…on gunforma." is. Not scanned: `package.json`'s npm name, `supabase/migrations`, the logo, database values |
| `scripts/guide-blocks.test.mjs` | a guide block degrading dishonestly: a picks row or rank card stating MSRP or a stale price as the number (no fresh price must read "See current price"), "Used in 0 builds" (N = 0 renders nothing), a compare cell guessing instead of "—", a missing product silently skipped instead of a visible gap, a /go/ link out of a block without its `s`/`loc` params, FAQPage JSON-LD missing or in a second script, the automatic disclosure absent, the changelog out of order, or a malformed directive parsing — runs `field-note.mjs` over the fixture against a stubbed catalog |
| `scripts/go-redirect.test.mjs` | `go.js` leaking `s`/`loc` into the outbound retailer URL, storing an unwhitelisted `loc`, not truncating `s` at 128, breaking the redirect over a refused insert, logging a `x-go-no-log` request, or losing the PGRST204 ladder (full → bot → legacy, descending only on PGRST204) — runs the edge function under Node with a stubbed Deno and fetch |
| `scripts/fit-sections.test.mjs` | a product page's barrel/slide fit section listing a threaded barrel on a slide whose maker says no (or the reverse), an unapproved or discontinued part, a locked barrel without its heading and warning ("Only these slides", or "Only for specific <brand> slides" when none is listed or the fit read fails), a stale "From" price, or a heading over nothing — runs `product-page.mjs` against a stubbed fetch and pins both the one query it sends and the HTML; the "Not for factory X-series slides" line printed for a maker that says yes or nothing, on a P365 barrel, with "Fits aftermarket slides" on a locked barrel, or its failed read taking the page down |
| `scripts/frame-fit.test.mjs` | the catalog telling a P365 FUSE owner that the FUSE's own factory grip "may not fit", or hiding it from the grip filter; a grip whose maker is silent on the FUSE reading ✗ (it is unjudged, in words) or ✓ (it is not a confirmed fit); an XMacro owner being offered a FUSE-size grip — pins the nine cells (FUSE, FUSE Comp, XMacro × the OEM module, Armory Craft, ECM R11 Fuse) and the silent-maker case |
| `scripts/option-price.test.mjs` | a part's headline price drifting from the selected option — a maker-only buy box showing another option's MSRP (the AXG FUSE read "MSRP $519.99", Black / Black, with FDE / Gold selected), "From $<lowest>" missing when nothing is selected, a number where the selected option has none, or a retailer buy box not following the picked option (its own listing's price and Buy; with no listing its MSRP and the maker link, no partner wording; never another option's price or link; nothing selected, the product range as before); a catalog, Armory, builder-picker or profile Favorites card printing the default option's MSRP instead of "From $<lowest>", a "From" where every option costs the same, a catalog retailer card or panel whose MSRP number is not labelled "MSRP" (or a non-MSRP fallback that is), or the Armory's picked card or the builder's selected row showing another option's number; also any page or function still saying "Price N/A" / "Price n/a" instead of "Check price" — runs `js/option-price.js` and `js/affiliate.js` against the AXG FUSE's real prices |
| `scripts/build-buy-row.test.mjs` | the build page's buy row not following the build's saved option — a sibling option's price, range or listing quoted or linked for it ("from $X at OpticsPlanet" beside its MSRP, Buy to another option), a stale own listing shown as MSRP or a number instead of "Check price", a listing-less option not going to the maker link (`/go/part/<id>`, not sponsored) with its MSRP, any partner/retailer wording on it, the "See all N colors" list lost, or a part saved with no option losing the product range — runs the page's own `renderAffiliateRow` and helpers over a stub catalog |
| `scripts/discontinued.test.mjs` | a discontinued part hidden or sold — its page showing a price, a buy row or a JSON-LD offer, missing its "Discontinued" badge, offering a successor the database does not name or one that is discontinued or unapproved, suggesting an unapproved or discontinued "similar" part, or reading `replaced_by_id` for a live part; a builder picker, the review queue, the catalog or the Armory filtering discontinued parts out of its read again, the catalog's or the Armory's "Show discontinued" toggle starting on, a guide or build no longer marking one; the sitemap or `/parts` dropping discontinued pages, or listing an address that 301s; `PART_REDIRECTS` or `js/part-redirects.js` drifting from the `/parts/` 301s in `netlify.toml`, or a catalog surface offering a row that 301s — runs `product-page.mjs` against a stubbed catalog and reads the pages' sources |
| `scripts/guide-url.test.mjs` | `js/guide-url.js` and `_guide-url.mjs` drifting apart — a Share button or card link naming a different `/gg/` URL from the canonical the page declares — or the guide slug rule drifting from `buildSlug()` |
| `scripts/guide-share.test.mjs` | a `/gg/` page answering 404 when PostgREST failed (503 + Retry-After after one retry, for a failed guides, gun_guides or parts read), answering anything but 404 for zero rows from both tables or for a path with no uuid, serving a Gunforma draft or a taken-down community guide (the published/removed filters must be SENT), a canonical not built from the title, a community guide without noindex or a published one with it, the share card not carrying the count and today's total, a buy row off `/go/`, a stale price stated, a sibling option's listing standing in for the saved one, a discontinued or typed part sold, or an unnamed embed off `gun_guides`; also og:image not naming the collage at its declared 1200x630 image/png — runs `guide-share.mjs` against a stubbed fetch; an Armory build's page saying "community" anywhere, or not "Armory build by @<username>" with its crumb to the Armory |
| `scripts/guide-og.test.mjs` | a Gun Guide's share image that is not 1200x630 in its own bytes; a JPEG, PNG or WebP photo loaded but not DRAWN (pixels read off the render — resvg draws a WebP as nothing); a photo that fails (status, reject, timeout, not an image) taking the card down, not drawing as its swatch, or being cached durably; a failed render or read serving anything but og-default.png's bytes; a stale hash not 301ing to the current one; the hash not moving with a part, an option, the title, a photo or today's total; the logo not drawn in the header band, or a corner wordmark back; the hash not moving with `COLLAGE_VERSION`; tiles out of build order, past six without "+N", borrowing another option's photo or fetching a snapshot's URL; the `/gg/` page naming a URL the image function does not answer 200 on, or not falling back to og-default.png when the collage cannot be named — runs `guide-og.mjs` with the real WebAssembly renderer against a stubbed fetch; a reader's build banded anything but ARMORY BUILD |
| `scripts/gun-guide-buy.test.mjs` | an open Gun Guide selling a part dishonestly — a stale price stated as a number or falling back to MSRP (the buy row must read "Check price"), a sibling option's listing standing in for the SAVED option (a gone saved option falls back to the product block, and a maker-only one then reads "Check price", never a sibling's MSRP), a maker-only part without its `/go/part/<id>` button or with `sponsored` on it, a discontinued or typed part given a buy row, the live total drifting from `js/build-total.js`'s number (the one a build's page shows), per-block disclosures where the guide says ONE line, or the catalog panel's own `renderBlock` losing its disclosure — runs `js/affiliate.js`'s real ingestion and the page's own inline script over a stubbed catalog |
| `scripts/guide-part-order.test.mjs` | a Gun Guides card's thumbnails or open-guide list drifting from build order — sorting on its own again instead of through `BuildCategories.orderParts()` / `groupParts()` (sections in `CATEGORIES` order, barrel before compensator, stable within a section); more or fewer than five thumbnails before the "+N" tile, or a "+N" tile on a guide of five or fewer; a part rendering an empty box instead of its photo or colour swatch, or another option's photo standing in for a saved one — runs the page's own inline script with the real taxonomy and swatch modules |
| `scripts/slide-fit.test.mjs` | the P365 tier rule (`js/slide-fit.js`) drifting from the signed-off 30-cell matrix — a FUSE grip on a 3.1" slide reading anything but "Won't fit", a comp slide offered an add-on comp, a null tier guessed instead of "Fit not confirmed", MSRP-style wrong labels or a tier label showing inches; also the tag table (label, colour, selectable) and the picker sort order |
| `scripts/fits-on.test.mjs` | a P365 product page's "Fits on" grid drifting from the signed-off matrix — a slide page of any kind, or a grip page of any tier, serving a cell the matrix does not say; an add-on-comp column on a comp slide; a part with no tier drawn as a grid of blanks instead of "Fit not confirmed"; a P320 part given the tier grid; a grip label showing inches, a slide row not Alex's size-first label or not led by its bold size, a slide page's intro not naming its slide by size; the builders' "…to finish this build" on a product page instead of "…to cover the grip"; a failed read taking the page down; or a second copy of the rule under `netlify/`, or `js/slide-fit.js` missing from the function's `included_files` — runs `product-page.mjs` against a stubbed fetch |
| `scripts/favorites.test.mjs` | the ♥ claiming a save it did not make — an insert or delete counted done with no row back (RLS matched nothing), an error or a throw that does not flip the heart back and toast; a signed-out click that writes or reads; two writes racing on one part; a heart whose click reaches the card under it (pick, add, open); other hearts for the same part left unpainted; the Parts Catalog keeping its own copy of the heart, writing `part_favorites` itself, or redrawing its My Favorites tab differently than it did (count on every change, the grid when a card must leave or come back); the Armory not loading the module — runs `js/favorites.js` against a recording stub and the catalog's own `onFavoriteChange()` |
| `scripts/safe-next.test.mjs` | sign-in becoming an open redirect, or ignoring `?next=` — `js/safe-next.js` letting through a scheme, `//`, a backslash, an encoded slash, a host, `javascript:`, an unlisted page or a query/hash outside its alphabet; a second copy of `ALLOWED_NEXT`; `gunforma-signin.html` not sending a signed-in reader (an admin too) to a checked next, or forwarding a refused one; next dropped from Google's `redirectTo`, the reset email, sign-up's confirmation email (built by `account-signup` from the checked next the page sends) or the links between the two pages; a reset link with next no longer showing "Choose a new password"; `gunforma-complete-profile.html` not going on to next, or looping on next = itself; `auth-callback.html` forwarding an unchecked next; a page linking to sign-in with a next the rule refuses — runs the module over a table and the four pages' own scripts against stubbed sessions |
| `scripts/claim-flow.test.mjs` | an invited builder lost between the invite and the claim — `gunforma-claim.html`'s form linking away from itself again ("View your build →" above the form is how d5d297e1 left on 2026-10-18 and never came back), a reload or a return visit by a signed-in, unfinished invited builder reading "That invite didn't work" instead of the form (or spending a redemption to get there), `?t=` lost from the address bar after the magic-link round trip, a claim not ending on "Your build is live under @username" with View your build and Copy link to share, `?t=` restored from storage instead of the URL (the magic link must come back carrying it), a `?t=` that did not make the existing session — another invite's account, or a stale, foreign or expired binding — not redeemed, a spent token left in the URL or bound, or a refused clipboard reported as copied; and `js/nav.js`'s "Finish claiming your build: pick a username →" nudge missing for a signed-in account with no username, shown to a signed-out visitor, a finished account, a failed profile read, or on the claim / complete-profile pages, left behind on sign-out, or given a way to dismiss it — runs the claim page's own inline script and nav.js's own nudge functions against a stubbed client |
| `scripts/armory-fit.test.mjs` | `js/armory-fit.js` — the Armory build list's, part pages' and (PR 2) product page's shared fit verdicts — judging a pairing the data cannot back: a ported slide reading "Fits" over a stock barrel it never takes, a matched (locked) ported barrel not reading "Matched barrel", a magazine judged by the FUSE's `housing_class` ('xmacro') instead of the maker's own 'fuse' rows, an aftermarket grip's magazine fit guessed instead of "check with the grip maker", a magwell judged without the stock grip's OEM product, a recoil spring's length mismatch passed, an optic tagged on an aftermarket slide (no cut in the data), a comp thread-pitch mismatch passed, or the slide↔grip verdict drifting from `js/slide-fit.js` (it must delegate, never copy) |
| `scripts/build-fit-line.test.mjs` | the product page's "Fits your build" line (`js/build-fit-line.js`) breaking its trust rules — reading anything when no build is in progress (every visitor on the two most crawled routes would pay those reads), treating an open saved build (`?edit=`'s identity draft) as the build in progress, judging without the product's own rows, rendering a verdict over a FAILED read instead of nothing, a FUSE model's magazine asked of the `xmacro` rows, or `product-page.mjs` losing the placeholder/`?add=` link/script order (or serving any of it on a discontinued page) |
| `scripts/armory-share.test.mjs` | the /l/<share_id> page (an Armory build's share link) breaking its rules — serving without noindex (meta or header), a canonical that is not its own /l/ URL, a community /gg/ link not 301ing to /l/ once `gun_guides.share_id` exists, a pre-migration /gg/ hit 503ing over the missing column instead of serving as before, a Gunforma guide's /gg/ page gaining a share probe or redirect, a malformed /l/ slug reaching the database, zero rows not reading 404 or a failed read not reading 503, a byline invented for an account-less build, the owner banner or export served non-empty (one cacheable page for everyone), or js/armory-share.js's export drifting from the agreed Reddit format, linking affiliate URLs instead of /parts/ pages, or stating a stale or out-of-stock price, rows out of the Build tab's order (stock and picked parts interleave by `CAT_ORDER`, pinned to the page's `ARMORY_GROUPS`), Copy for Reddit not putting text/html (the real table, `exportHtml`) AND text/plain (the Markdown) on the clipboard through `copyExport` — or not falling back to the Markdown alone when rich copy is blocked — or either Reddit tab losing its "switch to Markdown mode" hint line; also the /l/ comments (PR 4) — the thread not server-rendered (count, OP tag on the list's owner alone, bodies as text never markup), action slots or the comment box served non-empty, the page 503ing (or showing a box) before the comments migration, a post or delete believed without a row back, a stranger's delete reported as done, a duplicate report read as an error, or the signed-out box not landing back on this /l/ page after sign-in |
| `scripts/comp-label.test.mjs` | `js/comp-label.js` and `_comp-label.mjs` drifting apart — the generated Compensation block reading differently in the Armory's fit bar than on the product page — or the wording drifting from the approved table: the spring sentence following BARREL length instead of SLIDE length (the trap the block exists to defuse), "not ported" rendered for a comp slide whose maker ships a ported barrel (MCARBO), a maker's port name shown for a maker who names none (the Arc rows), or the bull-set sentence lost |
| `scripts/spec-filter.test.mjs` | the parts catalog's generic sidebar checkbox handler reaching an unnamed checkbox — the spec filters (`data-spec-composite`) carry no `name`, fell through to 'brands' and added the checkbox default value "on" to `F.brands`, so ticking Finish = Polymer emptied the grid while the facet count beside it said 13; also the grid count drifting from the facet count on a ticked spec option, a named brand checkbox no longer narrowing or restoring the grid, or a refactor dropping the named-groups guard; also the Material filter (`products.material_family`, source 'product') losing its schema entry, a material tick reaching `F.brands`, its grid drifting from its facet count or not combining with a variant-level Color tick, "Unspecified" offered as an option, options abandoning `materials.sort_order`, the block rendering over one family, Finish rendering on grip modules (frame asks Material instead, AG 2026-11-19) or missing from another category, or a hidden block's ticked state going on filtering invisibly; also the Finish filter going back to the maker's wording instead of `product_variants.finish_family` — a DLC tick missing "Satin DLC Black", a TiN tick missing "High Polished Gold (TiN)", a raw wording offered as an option, the block losing its "Finish" title, options abandoning `finish_families.sort_order` (alphabetical only when that read fails), a family tick not surviving a switch where it is offered or not dropped where it is not, or `loadEverything()` no longer reading `finish_family` and the lookup; also stale spec state surviving a view change — a filter that is not on screen filtering anyway (the Integrated Comp tick that emptied Barrels and held All at 16), `renderFilters` not reconciling `F.specs` against `specBlockPlan()` before any facet count is built, a dropped block keeping its state, a ticked value the new view does not offer kept (Color = Clear on Barrels), a value the new view DOES offer dropped (Color = Black must survive the switch and keep filtering), a brand/price/other-spec tick shaking spec state loose (the plan is category + platform scoped only), or `specsSectionHtml` growing its own state-delete back — lifts the page's own handler, predicates, `specBlockPlan`/`reconcileSpecState`/`specsSectionHtml` AND schema arrays (never a copy) and runs them over a fixture catalog |
| `scripts/hero-image.test.mjs` | a product page's hero photo ignoring the default variant — the heroImage block taking the first variant with any image in PostgREST's arbitrary embed order, so the Wilson WCP365 XL served the Green variant's photo as its hero, og:image, twitter:image and JSON-LD image while the catalog card (default-first) showed Black; also the default's own gallery not winning by position, the no-image-on-the-default fallback to another variant's photo lost, or a photo-less product not falling back to the swatch placeholder and og-default.png — runs `product-page.mjs` against a stubbed fetch |
| `scripts/featured-field-notes.test.mjs` | a product page's "Featured in Field Notes" section linking a draft, an undeclared article or one whose file is missing; counting a block it must not (`::rank baseline=`, `::fit optic=`/`magazine=`, `::price`, `::colors`, `::unlocks`) or missing one it must (`::picks`, `::rank`, `::compare`, `::fit barrel=`, `::build`); more than three notes, or not newest reviewed first; a heading over no notes; `field-notes/*.md` dropped from product-page's `included_files` — runs `_field-note-features.mjs` over a stubbed registry and over the real articles, and `product-page.mjs` against a stubbed fetch |
| `scripts/check-barrel-fit-fixture.mjs` *(compares only with `SUPABASE_URL` + `SUPABASE_ANON_KEY` set — the Netlify build sets neither, so there it warns and passes; `check-routes.yml` sets both and goes red)* | `scripts/fixtures/barrel-slide-fit.json` — what `check-field-notes.mjs` holds every `::fit barrel=a,b` group to, offline — no longer matching the live `v_barrel_slide_fit` fits rows under the renderer's filter (slide approved, not discontinued; every live barrel present): a barrel or slide added, approved, discontinued or locked without a refresh. Fails with "Barrel fit fixture is out of date. Run node scripts/fit-barrel-block.test.mjs --refresh-fixture." and names each barrel that moved; a failed read with credentials fails too. The read is `scripts/barrel-fit-fixture.mjs`, shared with the refresh, so the two cannot define the fixture differently |
| `scripts/refresh-barrel-fit-fixture.test.mjs` | the scheduled auto-refresh (`.github/workflows/refresh-barrel-fit-fixture.yml` → `scripts/refresh-barrel-fit-fixture.mjs`, after every scheduled "Check routes") breaking its one-PR contract — a second PR opened beside the open one instead of `gh pr edit`, a branch other than `auto/refresh-barrel-fit-fixture`, a title other than "Refresh barrel fit fixture", any `gh pr merge` / auto-merge / push to `main`, a checkout of anything but `main`, a commit of anything but the fixture, a PR main no longer needs left open, a run on anything but a scheduled check or by hand, a key other than the site's public anon key; the PR body not listing every changed barrel once with each change; the shared live read counting an unapproved or discontinued slide, or answering a failed read with an empty map — over a stubbed PostgREST and the workflow's own text (the workflow itself only runs on GitHub) |
| `scripts/refresh-slide-fit-fixture.test.mjs` | the same contract for the SLIDE fixture (`.github/workflows/refresh-slide-fit-fixture.yml` → `scripts/refresh-slide-fit-fixture.mjs`), which had no auto-refresh at all until 2026-12-24 and so sat captured 2026-12-14 while 20 P320 slides went live, failing every scheduled run in between: a second PR beside the open one, a branch other than `auto/refresh-slide-fit-fixture`, a title other than "Refresh slide fit fixture", a concurrency group or branch it shares with the barrel refresh (both fire off the same "Check routes"), any `gh pr merge` / auto-merge / push to `main`, a checkout of anything but `main`, a commit of anything but the fixture (the barrel fixture included), a run on anything but a scheduled check or by hand, a key other than the site's public anon key; the PR body not listing every changed slide once — including a verdict that moved, whose slug is NOT the text before the first colon (`<slide> on <class>:`); the shared live read counting an unapproved or discontinued grip module, reading the view in ONE request instead of paging it (a full first page is not the whole answer), or answering a failed read with an empty map — over a stubbed PostgREST and the workflow's own text |
| `scripts/check-photo-changes.test.mjs` | the scheduled photo-change alarm (`scripts/check-photo-changes.mjs`, `check-routes.yml`) reading a failed read as clean — a 401, a 5xx, a network error or a non-array body must fail; only PGRST205 (the audit table not created yet) passes, with a notice — or asking for anything but unapproved, unreviewed `photo_changes` rows, or not listing every flagged variant with its old → new value and who; no credentials not warning, or sending a request anyway; the step missing from `check-routes.yml` or its service-role secret, or the check landing in the build instead of `NOT_BUILD_CHECKS` — over a stubbed PostgREST. The triggers themselves are `supabase/tests/photo-changes.sql`, in `check-migrations.yml` |
| `scripts/parts-index-anchors.test.mjs` | a category jump link on `/parts` going to the homepage — `parts-index.mjs` sets `<base href="/"/>`, so a bare `href="#barrels"` resolves to `/#barrels`; the links must read `/parts#<segment>`, no href on the page may start with `#`, every jump link must hit a section id, and the Discontinued list gets no bare-fragment link — runs the handler against a stubbed catalog through `scripts/fragment-audit.mjs`, which `check-routes.mjs` also runs on the served `/parts` |
| `scripts/fit-slide-block.test.mjs` | the Field Notes `::fit slide=a,b against=frame\|barrel` box breaking its rules — not a closed `<details>`, a grip class or barrel listed that the fit views do not say fits (fits = true / fit_status = 'fits' only; unapproved or discontinued parts dropped), grip classes out of slide-length order or counted with an unapproved grip, the "no comp effect" barrels not listed apart, an embed off the views without its named FK; a group whose slides do not share ONE fit set merged instead of refused in words (live), or passing the build (against `scripts/fixtures/slide-frame-fit.json` and the barrel fixture turned around); an unknown slug or a non-slide passing; also the slide `::compare` `port_style` column (display name + geometry, "—" unported) and a slide `::rank` card with a null weight rendering a blank row instead of none — runs `field-note.mjs` over the FUSE slides draft against a stubbed PostgREST |
| `scripts/check-slide-fit-fixture.mjs` | `scripts/fixtures/slide-frame-fit.json` no longer matching `v_slide_frame_fit` (paged — the view holds more than PostgREST's 1000-row cap), so the build would grade a `::fit slide= against=frame` group against stale data; warns and passes without `SUPABASE_URL` / `SUPABASE_ANON_KEY` (the build), compares in `check-routes.yml` — refreshed on a schedule by `refresh-slide-fit-fixture.yml`, which opens a PR; by hand, `node scripts/fit-slide-block.test.mjs --refresh-fixture` |
| `scripts/check-finish-data.mjs` *(live database — under `NOT_BUILD_CHECKS`, run by `check-routes.yml` beside `check-fitment-data.mjs`, not by the build)* | a variant's finish wording with no `finishes` row, a `finish_family` (on a variant or in `finishes`) with no `finish_families` row, or `product_variants.finish_family` gone stale against the family `finishes` files its wording under (NULL finish ⇔ NULL family); a half-applied schema (the table without the column, or the reverse) — passes with a notice until `*_finish_families.sql` is applied. The database enforces the first two at write time (FK + `set_finish_family()`); this is the second witness |
| `scripts/guide-editor.test.mjs` | the Armory's guide editor sending the wrong write — a Gunforma guide saved anywhere but `guides`, or with a `user_id`; a community guide's UPDATE carrying `user_id` (an admin's edit taking the guide over); an update that matched no row on someone else's guide or a Gunforma guide falling back to an INSERT (a silent copy beside an untouched original); `gun_id` sent to `guides` before the migration adds it; a duplicate theme inserted for a name that exists; an opened guide dropping a part silently instead of listing it, or replacing a build in progress without asking; "Start a new build" leaving part of the identity behind; a plain Armory visit adopting a saved guide's identity from the stored draft; an Edit on a published Gunforma guide opening the live row instead of a draft (new, or the one already saved for it), a Gunforma guide update without the `is_published = false` filter, or publishing a draft of a live guide doing anything but updating the live row, deleting the draft and resetting the builder; and on the gallery, an admin's Gunforma guides not split into Drafts / Published, a live card offering plain Edit instead of Edit as draft, an Unpublish reported done without a row back, Edit / Delete shown to anyone but an admin (every card) or the owner (their own community guide), or a delete reported done when no row came back — runs both pages' inline scripts against a recording supabase stub; and on the Armory's My builds / Saved parts tabs, a read of anyone's rows but the signed-in reader's, anything read or listed for a signed-out visitor (or a sign-in prompt before the session is known), a hash that does not select its tab, `?edit=` dropping the tab's hash, Open or Add to build not landing on the Build tab (or landing there on a "no"), the old My Armory button or panel coming back, an Open that is not `?edit=community:` or that clears the build on screen when the reader says no, an "Add to build" that adds a part the pickers would not offer (or that changes the build's target, `savedId`, `ownerId` or title), a write to `part_favorites` from anything but the ♥, a heart missing from a picker card, a picked card or a saved part, a heart that changes the picks, the open picker, the stored draft or the build's identity, a heart that does not move the Saved parts count and grid (or a failed one that does not put them back in place), a signed-out heart that writes or does not link sign-in back to the Armory, the "Saved" picker filter listing an unsaved part or making a saved part that doesn't fit pickable, a delete reported done without a row back, deleting the open build leaving it pointed at the deleted row, the Armory build card's total, photo or taken-down state; a reader-facing "community guide" / "Gun Guide" for a reader's build; Gun Guides growing a Community tab or a `gun_guides` read back; and a plain Armory visit opening in edit mode or losing the build in progress — the identity-less build not carried over between visits or through the sign-in round trip (`BUILD_KEY`), an identity adopted from a stored blob (only `?edit=` adopts one), an old pre-rebuild draft blob restored, the `?edit=` draft leaking into a plain visit, or `?edit=` losing its guide or a reload's unsaved changes; and the Share / Save split — a signed-out Share redirecting instead of opening the panel (link, export tabs, "Don't lose it" box), its export not riding `ArmoryShare.exportText`, the anonymous save's token not kept or `?edit=` not written, a rate-limited Share showing the raw error instead of "Sharing is busy right now. Sign in to save your build.", Share before the migration sending an RPC that doesn't exist, a signed-out Save writing anything (even an anonymous row) instead of the sign-in modal that holds the picks and finishes the save after the round trip, a signed-in Save of a token-held anonymous build not claiming first (a direct UPDATE RLS matches to nothing), a signed-in Share leaving a link that isn't in My builds, or a Gunforma guide draft growing a Share button; and the token's boundary — the edit token reaching any URL, toast or panel (it lives in `TOKENS_KEY` localStorage only), or a `?edit=community:<id>` opened without the token (the address bar right after a Share, so the URL that gets pasted by mistake) doing anything but landing on the build's `/l/` page (pre-migration, today's toasts) — never adopting the identity, never a write |

This table is the full registry, not a sample. It read "Registered today:"
over three rows while `check-all.sh` ran ten, which is the documentation
version of the bug that file exists to prevent — so when you add a `check`
line there, add the row here in the same commit.

Every one of those guards a failure that **renders perfectly in a browser**.
That is the entry criterion: a guard here earns its place by catching
something nobody would otherwise see until a user mentioned it.

**Adding a check is one line.** Write `scripts/check-<thing>.{sh,mjs}` or
`scripts/<thing>.test.mjs`, then add a `check` line to the registry in
`check-all.sh`. Do not chain commands in `netlify.toml` — the second failure
would hide the third, and every new guard would mean editing deploy config.

**Forgetting that line fails the build.** `check-all.sh` ends with an audit
that finds every `check-*.{sh,mjs}` and `*.test.mjs` in `scripts/` and refuses
to pass if one is neither registered nor listed under `NOT_BUILD_CHECKS` with
a reason. That audit exists because the thing it prevents already happened:
three checks were written and one ran. `scripts/build-url.test.mjs` passed on
a laptop and nowhere else for a whole PR, and a test nothing runs is a comment.

`scripts/gtin-norm.test.mjs` is the one deliberate exclusion — it imports
`csv-parse`, which nothing installs during the site build, so it runs in
`.github/workflows/refresh-affiliate-prices.yml` before the nightly sync
instead, where its dependency exists.

**All checks run, every time.** No early exit: one deploy surfaces every
problem rather than the first.

**A guard nobody has watched fail is not a guard.** Each of these was proved
by breaking the thing it protects and confirming a non-zero exit — see the PR
that introduced the runner.

### And one that cannot run at build time

`scripts/check-routes.mjs` asserts routing behaviour against a **real deployed
origin**: status codes, one canonical, the two build URL shapes agreeing, the
bare legacy path 301ing to the gallery, a hard 410 on every unresolvable
uuid and a 404 on a request with none. Since 2026-10-22 it also walks
**every `/b/` and `/p365/` URL the sitemap submits** (a real H1, the model
crumb, the kicker, the answer block, no empty photo alt, a 200 on every
hub), holds `/`, the gallery and the hubs to the build cards their headers
claim, checks the static pages serve `.html` links (Pretty URLs off), and
fetches every URL named in `/llms.txt`. It is listed under `NOT_BUILD_CHECKS`
because the site is not serving
during its own build, and fetching the previous deploy would grade the wrong
artifact. `.github/workflows/check-routes.yml` runs it on a schedule against
production and on demand against a deploy-preview URL.

It exists because the registry closes a different gap than the one that bit.
The registry proves a check **exists and runs**. Nothing proved a code path was
**reachable** — and a whole branch of `build-og.mjs` shipped having never
executed, with two local suites green over it. A synthetic `Request` cannot
catch that by construction: the thing under test is what Netlify puts on the
wire. Only a request Netlify actually routed can answer it.

## Verifying changes

**Removing or restructuring a visible UI element requires asking first.** A
brand sub-line, a badge, a column, a button: if a reader could see it before
and not after, or in a different place, that is a decision for Alex, not a
side effect of the change you were asked for. Open the PR with the element
intact and the question stated, or stop and ask — never remove it and
report it afterwards. (#187 removed the brand sub-lines under guide and
Field Notes rows while prefixing brands; the prefix was asked for, the
removal was not.)

Anything that touches the database must be verified **signed in, on the deploy preview**,
before merging. RLS means a query can behave completely differently for an anonymous
visitor than for its owner, and an anon-only smoke test proves very little.

Behaviour also differs between `netlify dev` and production (see the redirect note above),
so a local pass is not sufficient evidence on its own.

## SEO invariants

Canonical tags, `og:url`, `sitemap.xml`, `robots.txt` and JSON-LD always use
`https://gunforma.com`, never the current origin. `sitemap.xml` is generated
by `netlify/functions/sitemap.mjs` — the static file is **deleted**, not left
in place, so nothing can shadow the route and keep serving a stale list that
looks perfectly healthy. The site is reachable at several
`*.netlify.app` hostnames; `netlify/edge-functions/canonical-host.js` redirects the
production mirrors to the apex and marks previews `noindex`. Emitting a non-apex URL in any
of those places undoes that.

Auth redirects are the one exception — those correctly follow the current origin via
`js/site-url.js`.

**A share card's layout is chosen from the image's actual pixels, not from
`twitter:card`.** Facebook, iMessage, Slack and LinkedIn give the full-width
card to roughly 1.91:1 at 600px or wider, and a ~160px thumbnail-with-text to
anything portrait or square. `twitter:card=summary_large_image` is
Twitter-only and does not move them. Build photos come off phones and are
mostly portrait, so `build-og.mjs` serves the hero through the Netlify Image
CDN at 1200x900 (`ogTransform()`), declares `og:image:width`/`height` from the
same constants, and never hands a scraper the raw object URL. The
`[images]` allowlist in `netlify.toml` is scoped to the build-photos object
path, not the Supabase host.

Two things about that are easy to get wrong later. Declaring a size the bytes
do not have is worse than declaring nothing — `scripts/check-og-image.mjs`
decodes the returned image and checks, rather than trusting the tag. And
`og:image` stays an absolute apex URL even on a preview, so a preview's own
transform is only exercised by swapping the origin, which that script does.
Testing through Facebook's Sharing Debugger instead will tell you about its
cache for days after you have fixed something.

## Adding a product

**One product is added with one call: `create_product()`**
(`supabase/migrations_archive/create_product.sql`). It writes the brand (found or created), the
product, its platforms, its spec sheet, every variant with its photos and
retailer links, and its fits-with rules in one transaction. It can also swap a
build's pending custom part for the new product. It is `SECURITY DEFINER`, and
its guard is `is_admin() or is_trusted_backend()`. `anon` cannot execute it.
Before it, products arrived only in bulk loads, and `create_variant()` could
only add to a product that already existed. **New variants on an existing
part go through `add_variants()`** — see **Adding a variant to an existing
part** below. Both share one copy of the variant logic.

**What a category needs lives in a table, not in code:
`spec_field_rules`** (`supabase/migrations_archive/spec_field_rules.sql`).

- It holds one row per (category, field), and each row is `required` or
  `optional`.
- A row can be scoped by `only_when_field` / `only_when_values`. Example: a
  barrel's `thread_pitch` applies only when `barrel_type` is threaded.
- Three readers use the same rows:
  - `create_product()` accepts a spec key only if it has a row.
  - `product_data_status()` decides what makes a part approved.
  - `gunforma-admin-part.html` decides what to ask and how to label it.
- To change what a category needs, change a row. Do not add a list anywhere
  else.

**Saving and approval are separate on purpose.**

- **To save, a part needs:** brand, name, category, at least one platform,
  the source `url`, one variant, and a photo and an MSRP on the default
  variant.
- **To be approved, it needs** everything
  `product_data_status(product_id)` checks, which returns
  `{approved, missing[], optional_blank[], platforms[]}`.
- `create_product()` always returns that status, so an unapproved save is
  never silent.
- **Every live variant needs a photo and an MSRP to approve — unless Alex
  has waived it for that variant** (since 2026-10-30,
  `supabase/migrations/*_approve_fuse_grips.sql`).
  `product_variants.no_photo_ok` means no maker photo exists and the colour
  swatch is its picture; `no_msrp_ok` means the price is unconfirmed and the
  variant shows none. A waived gap moves from `missing` to `optional_blank`,
  so Needs data still finds it. Both default false and are set by a
  migration naming the variant, never by add-a-part. **Per variant, not a
  relaxed rule, on purpose**: relaxing it for everyone on 2026-10-30 would
  have approved seven unrelated parts blocked only on photos.
  - A variant with no MSRP shows **no price** — the Armory's picked card and
    the catalog's detail panel no longer fall back to the default variant's
    number, which is a different option's price.
- Only an approved part may carry a `fitment_confidence` other than
  `unverified`.
  - This applies to `create_product()` only. Existing products were not
    re-graded.
- `products_needing_data` lists every unapproved product with what it is
  missing. Only admins and the service role see rows.

**Five things that look like omissions and are not:**

- **Platform is explicit.** Nothing defaults to P365, and a part with no
  platform is refused.
  - **Every part but an optic or a light belongs to exactly one
    platform** (2026-12-08; it was slides and barrels only). A slide's or
    barrel's spec row's
    platform is that platform, and a `platform` spec key that disagrees is
    refused.
  - A platform that is not live yet is accepted, with a warning.
  - A slide or barrel length the platform has not registered in
    `platform_part_lengths` is refused with a readable sentence, not the
    class trigger's raw error.
  - **The length registry is the only length rule.** The old
    `slide_length_valid` / `barrel_length_valid` CHECKs (3.1/3.7/4.3 only)
    were dropped by `20261209120000_platform_isolation.sql`;
    `set_part_class()` refuses any length the part's platform has not
    registered in `platform_part_lengths`. The P320 registers 3.6
    (`p320-36in`) and 3.9 (`p320-39in`), slides and barrels, with
    `fit_tier` NULL (the P320 keeps `FrameFit`). 4.6 (the XCarry Legion's
    threaded barrel) and 4.7 / 5.0 are not registered: barrel products are
    filed at the slide's length.
- **Retailer links are optional:** zero, one or several per variant. A
  missing link shows in `optional_blank` as "retailer link" and never blocks
  approval.
  - There is no "direct from maker" partner, and do not add one. A partner
    without an Awin id is never matched by the sync, so its price is stale
    forever and the buy row reads "Check price" with no MSRP.
- **`products.url` is required, and it is a reference.** It is the page the
  data came from.
  - A product without one is not approved: `product_data_status()` reports a
    blank `url` in `missing`, not `optional_blank`
    (`supabase/migrations_archive/fix_product_data_status_url.sql`).
  - No public page renders it: the catalog and the Armory map it to a
    `buy_url` that nothing reads.
  - Do not start rendering it, and do not drop it.
- **Defaulted spec columns pass silently.** Several required fields have a
  column default: `caliber '9mm'`, `capacity_change 0`, `drop_in true`,
  `is_combo false`, and others.
  - A spec sheet that omits one is saved holding the default, and
    `product_data_status()` then calls it approved.
  - The function does not refuse them, by decision. The page does: see
    **The add-a-part page** below.
- **Material is one fact.**
  - `optic_specs.housing_material` and `mag_release_specs.material` are
    filled from `products.material`.
  - A spec value that disagrees with it is refused.
- **Material family is required for approval; the material's wording is
  not** (`supabase/migrations_archive/material_optional.sql`).
  - `'Unspecified'` is a valid family. It approves, and `optional_blank`
    carries "material family unspecified" so those parts can be found later.
  - A blank `material` sits in `optional_blank`, not `missing`.
  - Except for optics: the optic rule row `housing_material` is required and
    is filled from `material`, so an optic with no material still reads
    missing "spec.housing_material". That is the rule as it stands, not an
    accident; changing it is one row in `spec_field_rules`.

**Never entered by `create_product()`:**

- the sync's columns: `street_price`, `in_stock`, `last_checked` and
  `op_last_matched_by`
- `slide_class` and `barrel_class`, which are owned by triggers
- any spec column with no rule row
- `installation_difficulty` and `best_for`, which are refused by name.
  Existing values stay, and the product page still reads them.

**Try a part with `p_dry_run => true`.** The function does everything, then
raises errcode `P0DRY` with the would-be result JSON in the error's DETAIL, so
nothing is written.

- Through PostgREST it arrives as an error body that carries the result.
- **It is the only safe way to test against production.** `affiliate_links`
  and `price_history` are `ON DELETE RESTRICT`, so a real test product that
  got a link can never be removed.
- For a multi-case test, use one `DO` block that ends in `RAISE EXCEPTION`.
  - Run any case that relies on the direct session's NULL
    `request.jwt.claims` **before** any case that sets the claims. Once a
    connection has set it, a rolled-back or reset value reads `''`, not NULL.
  - **Known defect, logged and not yet fixed:**
    `restrict_owner_edits_on_approved_build` tests `claims is null`, so it
    treats `''` as an API caller. A direct session on such a connection is
    refused an edit to an approved build. The fix is
    `nullif(current_setting('request.jwt.claims', true), '')`, which is what
    `is_trusted_backend()` already does.

**Tracked links are built, not typed.**

- For a partner with an `awin_merchant_id`, the Awin URL is built with the
  clickref `build-detail_<product slug>`.
- A supplied Awin link whose merchant id disagrees with the partner's is
  refused.

### The add-a-part page

`gunforma-admin-part.html` is the form over `create_product()`. Like the
other admin pages it carries its own Admin bar, not the site nav, so it is
not a sixteenth nav copy; it has no analytics tag (the guard exempts
`gunforma-admin-*`) and is `noindex`.

- **The gate is `requireAdmin()` from `gunforma-admin-post.html`.** Nothing
  renders until it passes. A signed-in non-admin gets "Admins only"; anyone
  signed out goes to sign-in.
- **Platform first, then category, then everything else.** Slide and barrel
  lengths come from `platform_part_lengths`; when the chosen platform has
  none, the page prints the same sentence the function would and offers no
  Check or Save.
- **The platform choice is single-select except for an optic or a light**
  (`CROSS_PLATFORM`, `togglePlatform()`), the database's one-platform rule
  drawn as radios: ticking a second platform replaces the first, before a
  category is chosen too. Choosing Optic or Light turns the chips into
  checkboxes. Switching an optic on two platforms to another category drops
  nothing: the chips stay checkboxes and the page blocks until one is left.
  `scripts/admin-part-platforms.test.mjs` runs the page's own functions.
- **The form is rendered from `spec_field_rules`.** What the page holds
  itself is only how to draw a field (`BOOL_FIELDS`, `NUMBER_FIELDS`,
  `LOOKUP_FIELDS`): column types are not readable through PostgREST. Check
  runs the real function, so a wrong entry there is refused, not saved.
- **Lookup tables and enums are strict dropdowns. Free-text fields suggest
  only values already used by two or more products**, which is what keeps
  the typos in `mount_system` ("Rail climp", "1914 clamp") from spreading.
  `mag_release.caliber` stays free text: its live value `9mm/.380` is not in
  `calibers`.
- **Required yes/no and number fields start empty.** When one is left blank
  and the dry run says nothing is missing, the column's default would be
  stored silently, so Save waits until it is answered. That is the page
  honouring the defaults rule above.
- **A yes/no the maker may not state has a third answer.**
  `NOT_STATED_FIELDS` (today only `slide.threaded_barrel_ok`) draws Yes / No
  / Not stated by maker, and Save waits for one of the three. "Not stated"
  is sent as no key, so the column is NULL. Its rule row is `optional`, so
  `product_data_status()` lists a NULL under `optional_blank`, where it stays
  findable, not under `missing`. The product page drops a NULL spec row, as
  it does every unknown. Pick No only when the maker says no: before
  2026-10-22 the form had no third answer, and 14 slides said "Fits Threaded
  Barrel: No" on nothing (`*_threaded_barrel_ok_not_stated.sql` names them).
  To give another field the third answer, add it to that list and make its
  rule row `optional` in one change.
- **A slide variant must name its optic cut** (2026-12-13). The Optic cut
  select opens on "Choose…" with nothing pre-selected; `none` ("No cut
  (un-milled)") is a valid answer but has to be picked, and a blank is never
  saved — an "I don't know" would be a slide the Armory cannot judge a red
  dot on. A blank row is marked red and named ("Variant 2 (Black): choose an
  optic cut, or None if the slide is not milled."), and Check and Save wait,
  in add-variant mode too, where the existing variants show their saved cut
  by name (or "not set"). `required: true` on the column in `OPTION_COLS` is
  the switch; no other category has one. **The database refuses the same
  thing**: `create_variants_for_product()` (the loop `create_product()` and
  `add_variants()` share) raises on a slide variant with a blank cut and
  names the row (`*_slide_optic_cut_required.sql`) — deliberately not a NOT
  NULL constraint, since the column is shared and old rows are untouched.
  The duplicate rule still reads `none` and NULL as the same.
  `create_variant()`, the older single-variant function, is not guarded.
  `supabase/tests/slide-optic-cut.sql` drives both writers.
- **Check, then Save.** Check calls `create_product(…, p_dry_run => true)`,
  which answers **HTTP 500 with `error.code === 'P0DRY'`** and the result in
  `error.details`. The page branches on the code and never on the status.
  Save is enabled only while the form is byte-for-byte what was last checked.
- **`p_specs` and `p_fits` are omitted when empty, never sent as `null`.** A
  JSON null that reaches the function as the jsonb value `'null'` made
  `jsonb_strip_blank()` throw "cannot call jsonb_each on a non-object".
  `supabase/migrations_archive/fix_strip_blank_and_link_result.sql` makes it read any
  non-object as empty; the page keeps omitting them anyway.
- **The page suggests a short slug and always sends it.** `create_product()`
  falls back to brand + full name, which produced a 70-character address
  (Springer's "+3 Magazine Extension for Sig Sauer X Macro 17rd Mags").
  The suggestion is brand, then the name with filler dropped ("for", "sig",
  "sauer", "the", "with", "and", "all", "of", "a", "an"; "magazine"/"mags" →
  "mag") and leading brand words removed, then the model it fits, found in
  the name against the chosen platform's guns ("X Macro" on P365 →
  `p365xmacro`), else the platform. Over 50 characters it drops words from
  the middle, keeping the first word and the last two (the noun). It warns
  over 60, refuses anything but lowercase letters, digits and single
  hyphens, and says "already taken" as the admin types — from the catalog
  loaded with the page, then `products.slug` live.
  - Run over all 243 live products: average 30 characters, longest 52, none
    over 60. Trimming can make two near-identical names collide (the two
    ECM mag releases); the "already taken" check is what catches that.
  - A slug can be changed afterwards in the database (Springer's was), but
    it is the shared address: the old one 404s at once.
- **A retailer row is a retailer and a URL, nothing else.** The page never
  sends `op_merchant_product_id`, `op_mpn` or `op_gtin`: they are the
  retailer feed's own identifiers, which an admin cannot see on the
  retailer's page, and the nightly sync fills them on its first match.
- **After Check, every retailer link says whether a tracked link was
  built.** A partner with no `awin_merchant_id` gets none, and the page says
  so plainly: "untracked: no commission". This matters because `partners`
  lists `optics-planet` (no Awin id) beside `awin-optics-planet`, and the two
  read almost the same in the dropdown. The answer comes from
  `variants[].retailers[].tracked_url` in the function's result (same fix
  file); before that file is applied the page says tracking is not reported.
- **Product photos are pasted https URLs, not uploads, for now.** The page
  previews each one; a photo that does not load is flagged and counts as no
  photo (it is not sent). The database refuses an `http://` photo, or one
  containing whitespace, too, for every writer
  (`product_variants_primary_image_https`, `variant_images_url_https`;
  `supabase/migrations/*_https_image_urls.sql`, which rewrote the six that
  had come in by other routes, two of them with literal spaces now `%20` —
  the share image fetches https only and refuses whitespace, so each drew
  as a swatch). Nothing writes to the `product-images` bucket, and
  a maker changing their site breaks the photo — copying them into our own
  storage is logged for later.
- **The label preview runs `variantLabel()` over what `create_variant()`
  stores.** `create_variant()` always writes `variant_label` as
  `coalesce(p_variant_label, color || ' · ' || finish)`, and `variantLabel()`
  returns a stored label verbatim — so 650 of 779 live variants read
  "Colour · Finish", not the formula's "Colour / Finish". The page mirrors
  that one coalesce, and every Check compares it with the labels the server
  returns.
  **Except optics** (2026-12-15, `*_optic_variant_labels.sql`): an optic
  with no label sent stores `optic_variant_label(color, reticle_color,
  reticle, bundle)` — "Black · Red MRS", "FDE · Red 2.5 MOA · Night
  Vision"; body colour always, never the finish, the dot colour once, `NV`
  read "Night Vision". That SQL function is the one copy of the rule
  (`create_variant()` stores the colour, `create_variants_for_product()`
  completes it once the dot and bundle are written). The page's
  preview asks that function through `sb.rpc` for an optic (one request
  per colour / dot / reticle / bundle, cached; EXECUTE granted to
  `authenticated`) and holds no JS copy; until it answers, or before the
  migration exists, it is `storedLabel()`'s colour · finish, as the server
  then stores. The test is the CATEGORY: a sight carries
  reticle data and keeps colour · finish. `_bak_optic_labels_20261215`
  holds the 160 labels the backfill replaced.
- **Adding a colour** inserts into `colors` and needs
  `supabase/migrations_archive/colors_admin_insert.sql`. Without it the database refuses and
  the page says so.
- **`?build=<uuid>&part=<index>`** prefills brand, name, category and the
  build's platform from a pending custom part and passes both through, so
  Save re-links the part. A section with two categories ("Barrels &
  Compensators") makes the admin pick; a section with none says so.

### Adding a variant to an existing part

`gunforma-admin-part.html?product=<slug>` is the add-a-part page in
**add-a-variant mode**, over `add_variants(p_product_slug, p_variants,
p_dry_run)` (`supabase/migrations_archive/add_variants.sql`). Every part listed under "Already
in the catalog?" links to it.

- **The part is read-only:** name, brand, category, platforms, and every
  live variant with its photo, MSRP and option values. Only new variants are
  entered, in the same variant table, then Check → warnings → Save as
  before. Save links to the part's `/parts` page.
- **The variant logic exists once.** `create_variants_for_product()` turns a
  variant object into a variant — unknown keys, colour vocabulary, the
  option columns folded into the slug, gallery, retailer links with the Awin
  link built. `create_product()` and `add_variants()` both call it. EXECUTE
  is revoked from public, anon and authenticated, so a signed-in user reaches
  it only through those two SECURITY DEFINER callers; `service_role` keeps
  EXECUTE. Change variant rules there, not in either caller.
- **`add_variants()` never changes an existing variant**, except that a new
  variant marked `is_default` takes the default from the old one in the same
  transaction (`variants_one_default_per_product` holds exactly one). Two new
  defaults are refused. Unmarked, the current default stays.
- **Every new variant needs a photo and an MSRP**, refused in the function:
  adding a variant must never unapprove a part.
- **Duplicates are refused against every live variant, discontinued ones
  included, and against the other new ones**, and the message names the
  match. `variant_identity()` is what "the same" means: all 13 option
  columns, trimmed, case-folded, blank = null, `optic_cut 'none'` = none,
  manual safety missing = false. The same rule now applies in
  `create_product()`, which used to compare raw values and saved "Anodized"
  beside "anodized ".
- **`handedness 'ambidextrous'` is NOT normalised away.** The bulk load set
  it on nearly every slide, barrel, light and trigger, and the form has no
  handedness field outside frames and mag releases — but on frames it is a
  real option (Icarus's "Ambi thumb ledge" beside "No thumb ledge", which is
  null). So the PAGE closes the gap instead: a column the form does not show
  that holds one value on every live variant of the part is carried onto
  the new variants and stated on the form. Without that, a page-added copy
  of an existing variant differs from it only by a column nobody can see,
  and the duplicate rule lets it through.
  - **This inheritance exists only on the page.** A direct call to
    `add_variants()` (SQL, a script, the service role) gets no inherited
    columns, and a copy that leaves out `handedness` passes the duplicate
    rule against a sibling that says `ambidextrous`.
  - **The real fix is data, deferred to the field review:** clear
    `handedness 'ambidextrous'` where it means nothing. On 2026-10-05, 477
    variants carried it: 122 frames and 19 mag releases, where it is a real
    option (beside "no thumb ledge", and beside 1 left and 1 right mag
    release), and **336** across the other categories, where it means
    nothing. Those 336 are the rows to clear.
- **Option fields suggest this part's values first, then its category's**,
  unlike add-a-part mode's "used by two or more products". A new value can
  still be typed.
- **A discontinued part is refused.** (`products` has no `retired_at`; it
  has `is_discontinued`.)

### Retiring, restoring and deleting a variant (2026-12-13)

The same page lists every variant of the part, retired ones greyed in their
own group, each with its controls. It never writes a table: each button is
ONE admin-only function in
`supabase/migrations/20261213140000_variant_retire_restore_delete.sql`, the
`add_variants()` pattern (SECURITY DEFINER, `is_admin() or
is_trusted_backend()`, EXECUTE for authenticated + service_role, `p_dry_run`
→ P0DRY, every refusal a sentence naming the variant). Every click opens one
dialog naming the product and the variant (label, colour, optic cut, SKU,
slug), runs the function's dry run, and enables Confirm only when that
passes. Why it exists: on 2026-12-13 the Norsso Reptile C carried two Black
variants (the original, cut NULL, and an `rmr` one added beside it) and
nothing could take one away.

- **Retire variant** (`retire_variant(id, new_default, dry_run)`) sets
  `retired_at`; `trg_retire_links_with_variant` retires its live links with
  the SAME timestamp. Refused on the only active variant. **Retiring the
  default requires the new default in the same call** — a dropdown of the
  other live variants, preselected and named when there is only one, the
  demote written before the promote (`variants_one_default_per_product`).
  A non-default retire refuses a new-default argument.
- **Restore** (`restore_variant`) clears `retired_at`, refused when a live
  sibling is identical under `variant_identity()`, so it can never recreate
  a duplicate (a retired variant never blocks adding an identical one — the
  duplicate rule reads live rows only). It re-activates **only the links
  whose `retired_at` equals the variant's** — the ones retired with it — and
  says how many links retired on their own stay retired. A restored variant
  is never the default.
- **Delete permanently** (`delete_variant`) is the quiet control, enabled
  only when `variant_delete_blockers()` is empty: no `affiliate_links` row
  (retired ones too — `ON DELETE RESTRICT`), no `price_history` through them,
  no `variantId` in `builds` / `guides` / `gun_guides.parts_snapshot` (jsonb,
  no FK — searched as text), not the only variant, not the only active one,
  not the active default. Disabled, the button carries those reasons
  verbatim ("has 1 retailer link, is used by 2 builds"), read through
  `variant_references(slug)`. `variant_images` cascade (the main photo is a
  row too); the dialog says how many go.
- **Audit:** `variant_changes` (action, variant identity copied in so a
  delete keeps its record, `detail`, who via the existing
  `photo_change_caller()`). RLS on, every API grant revoked, service_role
  reads — `photo_changes`' privacy. Not `photo_changes` itself: its `field`
  CHECK is about photos.
- **What a retire hides.** Every public `product_variants` read filters
  `retired_at` (catalog, product page and its fit / spring / similar
  sections, Armory and its saved builds, both builder pickers, build pages
  and cards, hubs, guides, field notes, profile favourites — audited
  2026-12-13). The one gap was `v_optic_slide_variant_fit`, which joined
  retired slide variants into field-note red-dot counts; the migration
  joins live ones only. `v_product_pricing` still counts retired variants;
  nothing reads it.
- **`products.lowest_price` / `lowest_price_variant_id` are untouched**: no
  function or script writes either (frozen bulk-load values; 171 and 18 of
  314 products set on 2026-12-13). A retire leaves them; a delete nulls the
  id by its FK. Nothing reads the id; `lowest_price` is shown only when a
  part has no live option rows, which the last-variant guard prevents.
- **`create_variant()`** (EXECUTE revoked from every API role) is still
  CALLED — by `create_variants_for_product()`, as the per-variant writer
  both `create_product()` and `add_variants()` run through. Left as it is.
- `scripts/admin-part-variant-retire.test.mjs` runs the page's controls;
  `supabase/tests/variant-retire.sql` runs every refusal and the clean
  paths on the PR's replayed database.

### Several optic cuts per slide variant (2026-12-14)

A multi-pattern slide (the Killer Innovations V1 P320C: RMR **and**
DeltaPoint Pro) is ONE variant with several cuts, never two variants.
`supabase/migrations/20261214120000_variant_optic_cuts.sql`:

- **`variant_optic_cuts`** (variant_id, optic_cut, position, notes; PK
  variant + cut; cascades with the variant like `variant_images`; RLS
  read-only for anon/authenticated, the `optic_cut_footprints` shape). The
  set is the truth; **`product_variants.optic_cut` stays as the PRIMARY**
  (position 1), kept in step by triggers both ways — a set change re-syncs
  the column, a direct one-cut write of the column makes the set that one
  cut. Backfilled one row per variant that had a cut; the rolled-back proof
  on production read 2,294 fit-view rows before and after, row for row.
- **`'none'` is exclusive** — refused beside another cut by the function AND
  by a trigger on the table, for every writer.
- **Identity is the SET** (`optic_cut_set_key()`, order ignored, `none` =
  none): `create_variants_for_product()`'s duplicate rule and
  `restore_variant()` compare sets through `variant_cut_key()`.
- **Input**: a variant sends `optic_cuts` (a list, the order is the
  position) or the old one-name `optic_cut` (a one-item list); both, and the
  name must be the list's first. A blank slide set is still refused naming
  the row (the #327 rule).
- **`v_optic_slide_variant_fit` is one row per (optic, variant, CUT)**, the
  cut in `optic_cut`; consumers de-duplicate per product, direct beating a
  plate. The `retired_at` filter stays.
- **`js/optic-cuts.js` is the one reader and the one wording** — the cuts
  of a variant (set, else the column), "No optic cut", "RMR cut", grouping
  fit rows by cut. The admin form, the catalog's detail row, the Armory and
  `/l/` load it; `product-page.mjs` evaluates the same file
  (`_optic-cuts.mjs`, `included_files`). Every page reads the set in a
  tolerant side read, so the code deploys before the migration.
- **Where it shows**: the add-a-part slide field is checkbox chips (the
  first ticked is the primary; `none` clears the rest) with each cut's
  footprints and optic counts under it, existing variants show their full
  set; a slide page lists its cut(s) and **"Red dots that fit this slide"**
  grouped by cut; an optic page lists **"Slides with a cut this optic
  fits"** (`x-optic-cuts`); the Armory's P320 verdict on a picked
  multi-cut slide reads **"Fits via DeltaPoint Pro cut"** (any cut fits,
  direct beats a plate) or "None of your slide's cuts (…) takes the …
  footprint". A P365 aftermarket slide still gets no optic verdict.
- **Still reading the primary only, logged**: the parts catalog's variant
  "Footprint" filter (`variant:optic_cut`), and `create_variant()` (it
  writes the column; the trigger files it as a one-cut set). The catalog's
  `slide_specs.optic_cut` filter entry names a column that does not exist.
- `supabase/tests/variant-optic-cuts.sql` and `scripts/optic-cuts.test.mjs`
  pin it; `armory-fit-p320.test.mjs` the Armory wording.

### Changing an existing variant (2026-12-14)

**Change** sits beside Retire on every ACTIVE variant row of the
add-a-variant page; a retired row has none (Restore first). It opens that
row as a form — the new-variant fields (`variantHtml(…, 'edit')`: colour
list, cut chips, photo fields) plus Label and Notes, prefilled with what is
saved — and writes through ONE function,
`update_variant(p_variant_id, p_changes, p_dry_run)`
(`supabase/migrations/20261214180000_update_variant.sql`), the
`retire_variant()` pattern: admin / service_role only, P0DRY dry run, every
refusal a sentence naming the field. Why: changing one field meant retiring
and re-adding, which left the Reptile C twin (12-13) and the Killer
Innovations Gray at two prices (12-14).

- **The page sends only the fields that differ** (`veChanges()`), each
  highlighted; Check is the dry run and lists the database's own
  "MSRP $454.00 → $477.00"; Save changes is on only while the form is what
  that Check saw. Cancel discards. Nothing else on the page acts while a
  form is open.
- **Editable**: variant_label, color, finish, sku, upc, msrp, notes,
  is_default, the ten option columns, `optic_cuts` (the set), `image_url`
  (the main photo) and `gallery` (extra photos, position 2 on). **Every
  other key is refused by name with its reason** — slugs (permanent),
  retired_at (Retire / Restore), the sync's columns, retailer links (phase
  2), the waivers (a migration's job), `optic_cut` (send `optic_cuts`).
- **The rules are the existing ones**: colour in `colors`, finish in
  `finishes`; a slide keeps a cut, `none` exclusive; no twin of another
  ACTIVE variant under `variant_identity()` + the cut SET; `is_default:
  true` demotes the old default in the same transaction, `false` is
  refused (set it on the variant that should have it); the default never
  loses its photo or MSRP, another variant only under `no_photo_ok` /
  `no_msrp_ok`; a variant without both is never made the default.
- **The label is stored**, so no label formula moved: a label that still
  reads `colour · finish` (what `create_variant()` stored) follows a colour
  or finish change; one typed by hand stays, with a warning. On an optic
  the rule is `optic_variant_label()` instead: a label that is still the
  rule's for the old values follows a colour, dot colour, reticle or bundle
  change (a finish change moves nothing); a blank label is the rule's.
- **Photos**: `primary_image_url`, plus its `variant_images` position-1 row
  only while that still holds the old main photo; extra photos are rewritten
  position by position (an unchanged one writes nothing). The
  `photo_changes` triggers classify them: an admin's own request is
  approved, service_role or an undeclared session is not — so
  `check-photo-changes.mjs` stays green for Alex's edits and still catches
  every other writer. The function does not set `gunforma.photo_edit`.
- **Audit**: `variant_changes.action = 'edit'`, `detail.changes` one
  `{field, label, from, to, text}` per field.
- **Saved copies go stale on purpose, logged**: the build page, Armory
  cards, `/gg/` + `/l/` and the share image read the live variant; the
  server-rendered `/b/` body and its JSON-LD names, the Gun Guides open
  card (label + saved MSRP) and the Armory's Reddit export print
  `parts_snapshot`'s copy (`variantLabel`, `msrp`) until a save rewrites it.
- `scripts/admin-part-variant-edit.test.mjs` runs the page's form;
  `supabase/tests/variant-edit.sql` every rule on the replayed database.

### Editing a part's own details (2026-12-14)

**Edit part** is the add-a-part page in a third mode:
`gunforma-admin-part.html?edit` is a search (brand, name, address, variant
SKU; every word typed must appear — the catalog's own key widened with the
slug and SKUs), `?edit=<slug or id>` opens one part in the add-a-part
sections — Product · Fitment notes · Spec sheet · Fits with · Variants ·
Retailers · History — each a collapsible `<details>`. Linked from the Admin
bar ("Edit part"), from Add a part ("Edit an existing part", and "Edit"
beside each catalog hit), from add-a-variant mode, from Needs data and from
the review queue's catalog-part note.

- **Product and Fitment notes write through ONE function**,
  `update_product(p_product_id, p_changes, p_expected_updated_at,
  p_dry_run)` (`supabase/migrations/20261214220000_update_product.sql`),
  the `update_variant()` pattern: admin / service_role only, P0DRY dry run,
  every refusal a sentence. The page sends only the fields that differ
  (`peChanges()`), each marked and counted per section; Check is the dry
  run and lists the database's own before → after, its warnings and **What
  this reaches** (a platform change names the gun models it leaves and
  joins; a name or brand change counts the saved builds and guides that
  still print the old one); Save changes is on only while the form is what
  that Check saw; Cancel puts the saved values back and sends nothing.
- **Concurrency is `products.updated_at`**: the page sends it as it loaded
  it; a mismatch is refused (40001) "… changed since you opened it … Reload
  the page", and the page offers Reload. A null is refused too.
- **Editable**: brand (a new name creates the maker, with a warning),
  name, part_type (Other Parts only), platforms (one unless optic/light;
  `enforce_platform_kept()` still refuses moving a slide/barrel/grip off its
  spec sheet's platform), url, description, family, material (copied to the
  spec column that mirrors it — material is one fact), material_family,
  weight_oz, restricted_states, is_discontinued (un-discontinuing is
  refused while `replaced_by_id` is set), fitment_confidence (above
  `unverified` only on an approved part), installation_difficulty,
  best_for, fitment_notes, build_warning, build_notes, and the staff note
  (`product_internal.internal_notes`). Brand, name, url and material family
  stay required.
- **Locked, refused by name with the reason**: slug and id (the address is
  permanent), category (decides the spec sheet), brand_id, replaced_by_id,
  the lowest_price columns, search_vector, timestamps, the sync's columns,
  and specs / fits (specs and links are their own functions, below; fits are
  Phase 2b). The page shows slug, category and id
  locked with those reasons. **A slug rename is not built**: it would need
  the old address 301ing (`netlify.toml` above `/parts/*`, both copies of
  the redirect list, `RETIRED` in `check-sitemap.mjs`, the pair in
  `check-routes.mjs`) — the "part that moves category" steps.
- **Audit: `product_changes`** (action `edit`, the part's slug and name,
  `detail.changes` one `{field, label, from, to, text}` per field, who via
  `photo_change_caller()`), RLS on, every API grant revoked, service_role
  reads — `variant_changes`' privacy. `part_history(product_id)` (admin
  only) merges it with the part's `variant_changes`, newest first, for the
  page's History panel.
- **Variants are the add-a-variant rows themselves** (`renderTarget()` in
  edit mode): Change / Retire / Restore / Delete, never a copy.
- **What moves when a part changes**: `search_vector` (generated from
  name, family, description) and the sitemap lastmod (`updated_at`). The
  product page, catalog, hubs, guides and field-note blocks read live
  (behind the hour's CDN cache). Saved copies do not: `parts_snapshot`
  carries `brand` and `name`, printed by the `/b/` body and JSON-LD, the
  build page, Gun Guides, `/gg/` + `/l/`, the Reddit export and Armory
  cards until a save rewrites it — the Check counts them.
- **Revert, from History** (2026-12-15). Every edit entry carries a
  Revert per field, and "Revert this edit" when it changed several. A
  revert is **not a delete**: it sends the entry's `from` values back
  through the function that made it — `update_product()` for a part entry,
  `update_variant()` for a variant entry, on the variant `part_history()`
  names (`variant_id`, `20261215090000_part_history_ids.sql`; a label is
  neither unique nor stable) — Check first (the database's before → after
  list), then **Save revert**, so it lands in History as a new row and
  both stay. It is refused, in words, when the field was **changed again**
  after that entry: a newer entry on the same part or variant touched it
  ("Changed again on <date> by <who>; revert that edit first"), the value
  now is not the entry's `to`, or — at Check — the database's own `from`
  is not the entry's `to`. The functions' own rules (locked, required,
  duplicate, stale `updated_at`) refuse in their words. Nothing is hidden:
  an entry that cannot be reverted says why (retire → "Undo with Restore",
  a deleted or retired variant, moving the default, a spec-sheet mirror of
  Material, an open form).
- **Retailer links** (2026-12-15). The Retailers section lists
  every link per variant (live first, then retired; a retired variant's
  links stay retired and say so) with its retailer, URL, tracked link,
  notes, sync pins and the sync's price / stock / last checked / matched
  by, shown and never sent. **+ Add a link**, **Change**, **Retire link**
  and **Restore link** write through ONE function,
  `update_variant_links(p_variant_id, p_changes, p_dry_run)`
  (`supabase/migrations/20261215120000_update_variant_links.sql`) —
  `p_changes` is `{add: [...], change: [{id, …}], retire: [id], restore:
  [id]}` — one at a time, a dry run first, Save only on exactly what was
  checked. A new function rather than more keys on `update_variant()`:
  links are a list of rows with their own ids. **The tracked link is the
  database's, never the page's**: `awin_tracked_url()` is the construction
  `create_product()` always used (moved out of
  `create_variants_for_product()`, which now calls it), built for an Awin
  partner on add and REBUILT when the retailer or URL changes or the
  tracked link is sent blank; `tracked_link_problem()` refuses a typed Awin
  link whose merchant id is not the partner's, naming both (also in
  `create_product()`, which now also refuses an Awin link on a partner with
  no Awin id). `link_url_problem()`: http(s) only, in both writers. A
  retailer without an Awin id gets no tracked link (a warning says it
  earns nothing). Editable: partner_slug, url, affiliate_url, notes and the
  three `op_*` pins (the sync fills an empty one and never overwrites, so
  clearing one re-points the link — a URL or retailer change with pins
  left set warns). Refused by name: the sync's four columns, retired_at,
  variant_id, partner_id. No two live links to one retailer and URL on a
  variant. Audit: `variant_changes` actions `link_add` / `link_edit` /
  `link_retire` / `link_restore`, `detail.link_id` + `subject` +
  `changes`; `part_history()` returns them as kind `link` with `link_id`,
  and Revert sends a `link_edit`'s old values back through the same
  function on that link (an add says "Undo with Retire link", a retire
  "Undo with Restore link"). An ADDED link gets one baseline
  `price_history` row from its existing trigger, exactly as
  `create_product()`'s do; a change, retire or restore writes none.
  **The pins in plain English, per retailer** (2026-12-15, #335 and its
  Olight follow-up): the three fields read "Manufacturer part number
  (MPN)", "Barcode (UPC / GTIN)" and "Retailer item number (optional)".
  **Which pin a retailer's sync needs lives ONCE, in `js/sync-pins.js`**
  (`window.SyncPins`), read by Edit part and Needs data, keyed by partner
  slug (the browser cannot read `awin_merchant_id`), and held to the
  sync's own `PARTNER_CONFIG` merchants by `sync-pins.test.mjs` — a
  merchant added to the sync fails the build until its pin is declared.
  The sync's six tiers are the same for every merchant, but the FEED
  decides which can fire: **OpticsPlanet pins on the MPN** (459 of 498
  links re-found by `stored_op_mpn`; MPN and barcode starred, the barcode
  the tie-breaker), **Olight on the barcode** (its feed has no MPN and its
  URLs differ from ours: 18 of 24 by `stored_op_gtin`; only the barcode
  starred, no MPN asked or suggested). Any other retailer gets no
  asterisk, wording, warning or suggestion. Never a refusal: a Check of a
  link missing its retailer's pin warns it will probably get no price
  (`data-sync-warn="<field>"`), an OpticsPlanet link with an MPN but no
  barcode gets a lighter note (`data-sync-note`), and all save. Adding a
  link suggests each empty, untouched pin the retailer lists under
  `suggest` — the MPN from the variant's SKU, the barcode from its UPC
  (`js/gtin-norm.js`, the sync's `gtinNorm()`, held to it by
  `gtin-norm-browser.test.mjs`); switching retailer takes an untouched
  suggestion back, a typed value is never replaced, and a Change never
  fills — it offers "Use …". Needs data has one card per pin
  (`SyncPins.pins()`): OpticsPlanet links with no part number, Olight
  links with no barcode — links, not parts: no other count moves, and
  each card's read fails alone.
  Retire is `retired_at`, so `/go/<id>` (which reads `retired_at=is.null`)
  answers its 404 "no longer available" at once; buy boxes on cached pages
  follow within the hour.
- **The spec sheet** (2026-12-21) writes through
  `update_product_specs(p_product_id, p_changes, p_expected_updated_at,
  p_dry_run)` (`*_update_product_specs.sql`), with its own Check / Save spec
  sheet; while it has changes, the other forms wait. `spec_field_rules` is
  the whitelist and the form (the add form's `specFieldHtml`). NOT NULL and
  rule-required fields are never blanked (an old gap does not block another
  edit); `slide_class`, `barrel_class`, `fit_tier`, `is_comped_or_ported`
  and the material mirrors are never set; an unregistered length is refused
  in words before `set_part_class()` can raise; a slide's or barrel's
  platform change moves `product_platforms` with it. The Check compares the
  SET of fit-view pairs before and after (`product_fit_pairs()`), never the
  count — a 3.1 → 3.7 slide can swap every barrel and keep the same number —
  and names what came in and what went out; "no pair" prints only when the
  sets are equal. Audit: `product_changes` action
  `spec_edit`, fields `spec.<field>`; Revert uses the same function. A spec
  row has no timestamp, so a trigger on every `*_specs` table moves
  `products.updated_at` for any writer — **a new spec table needs that
  trigger too**.
- `scripts/admin-part-edit.test.mjs` runs the page; `supabase/tests/spec-edit.sql`, `supabase/tests/product-edit.sql`,
  `supabase/tests/history-revert.sql` and `supabase/tests/retailer-links.sql`
  every rule on the replayed database.

**The Admin bar is one list on every admin page** (2026-12-14): Review
queue · Post a build · Add a part · Edit part · Needs data · Field notes ·
Outreach · Security (· Builds on the queue and post pages) · ← Site, the
page's own entry `class="nav-right-link here" aria-current="page"` and
styled. Add a part used to be missing from its own page's bar, and the
queue and post bars from theirs. The site nav's three-line menu Admin group
(`ADMIN_MENU_LINKS` in `js/nav.js`) lists the same eight; the inline bar
keeps Queue and Post build. `check-nav.mjs` holds all of it.

Logged for later, not built:

- **Phase 2b of editing**: fits-with rules (the read-only section of Edit
  part). Variants, retailer links and the part's
  own fields are above.
- **`sig-sauer-manual-safety-kit-p365` has two live variants identical on
  every option**: "Rose Gold", `…-matte-rose` (SKU 8901340) and
  `…-rose-gold` (SKU 8901337). Left alone by ruling; one can now be retired
  from its add-a-variant page.
- `create_product()`'s "already exists" refusals still say "use
  create_variant"; the page's "Add a variant" link is the real answer.

### Recoil Springs, Sights and Other Parts

Three categories added together (`supabase/migrations_archive/add_categories_enum.sql`, then
`supabase/migrations_archive/add_categories.sql`), on every surface: catalog tab, `/parts/`
address and index, build section, add-a-part with its rules, Needs data and
the sitemap.

**An enum value is its own migration, applied first.** Postgres refuses to
USE a value in the transaction that added it, so `add_categories_enum.sql`
holds only the three `add value` lines and was applied before anything that
names them could even be dry-run. It touches no row, and no page reads a
value until a product has it. The pages tolerate both states: categories and
names live in code, a Check on a new category before its rules exist says
"not available yet", and nothing reads `products.part_type` except for an
`other` product — a column named in a main query before it exists fails the
whole query (every product page, the whole catalog).

| category | segment | build section | group | spec sheet |
|---|---|---|---|---|
| `recoil_spring` | `recoil-springs` | Recoil Springs | Core build, after Barrels & Compensators | `recoil_spring_specs` |
| `sight` | `sights` | Sights | Core build, after Optics | `sight_specs` |
| `other` | `other-parts` | Other Parts (`misc`) | Carry and finish, last | none |

- **Recoil springs:** slide length (required, one of the slide lengths
  registered for the part's platforms — refused in words otherwise), spring
  weight (required, free text: makers write "13 lb" or "Reduced (Soft)"),
  captured (required), spring type and guide rod material (optional; the guide
  rod material is filled from the product's material, "material is one fact").
  **A different weight or length is a different product, not a variant**: neither
  is an option column, so `variant_identity()` would refuse two weights as
  identical.
- **Sights:** front / rear / set, standard / suppressor height, and night /
  fiber / night + fiber / plain — all required, strict dropdowns, and CHECKs on
  `sight_specs`. **The three lists live in three places** — those CHECKs,
  `create_product()` (which refuses a value outside them in words naming the
  allowed ones, `supabase/migrations_archive/sight_values_in_words.sql`, instead of the raw
  constraint error) and `SIGHT_CHOICES` in `gunforma-admin-part.html`.
  Change all three together. Dovetail and rear notch optional: a required free-text field
  an admin cannot answer gets filled with guesses. **The front dot colour is a
  variant option** reusing `reticle_color`; add-a-part labels it "Front dot
  colour" for sights through `axisLabel()`, the one place a variant column is
  named per category.
- **Other Parts:** catalog parts that fit no other category. No spec sheet;
  one extra fact, **`products.part_type`** — two or three words ("thumb
  ledge"), suggested from the values already entered in the category. The
  table rule `products_part_type_other` ties it to the category both ways (an
  Other Part must have one; nothing else may), comparing the category as text
  so it does not depend on the enum at plan time; `create_product()` refuses
  either case in words first. anon reads `products` through COLUMN grants, so
  the column is granted explicitly. Pages show the part type in place of the
  category name in a sentence ("Thumb ledge for the Sig Sauer P365").
- Both new spec tables arrive with RLS on, every grant revoked, and SELECT
  only, for anon and authenticated, behind a read policy.

Logged for later, not built:

- **Spring weight as a variant option** (one product, several weights).
- **The older spec tables carry broad grants** — `authenticated` holds
  INSERT/UPDATE/DELETE/TRUNCATE on `slide_release_specs` and its siblings,
  behind a read-only policy. RLS refuses the writes; the grants are the drift
  pattern under **A revoke is not permanent**.
- **Catalog backing for magazines, holsters and knives**, and **optic adapter
  plates, fire control parts and grip weights** as categories once builds show
  them.
- `create_product()` refuses a spec sheet sent for a category without one as
  "a other has no spec sheet" — the generic "a %" sentence; the page never
  sends one.

### Magazines, and restricted states

The fourth category added after the catalog's first sixteen
(`supabase/migrations_archive/magazine_category_enum.sql`, then `supabase/migrations_archive/magazine_category.sql`,
same two-file shape as the three above and for the same reason). `magazine`,
ordered right after `magwell` in the enum and in both category lists;
segment `magazines`; "Magazines" / "Magazine"; spec sheet `magazine_specs`.
It backs the builder's existing **Magazines** section, whose key stays
`mags` because every magazine ever typed into a build was saved under it —
the section simply gained a `dbCategory`, so the catalog picker, the review
queue's "Link to existing part" and add-a-part now reach it. Before this a
magazine had nowhere to go and TTI's X-Macro completed magazine was filed as
a basepad; that one product moves with the migration (see **Discontinued
parts** for the three steps a move takes).

- **Rules:** capacity (rounds, whole number), caliber (free text, as the
  maker writes it), style (`Flush` / `Finger Extension` / `Extended`) and
  fits_models (the maker's own words) are required; not_compatible_with,
  body_material, witness_holes and included_extras are optional. **The style
  list lives in three places** — the `magazine_specs` CHECK,
  `create_product()` (refuses in words) and `MAG_CHOICES` in
  `gunforma-admin-part.html` — change all three together, as with sights.
  A capacity that is not a whole number is refused in words too.
- **A different capacity is a different product**, not a variant: capacity is
  not an option column, so `variant_identity()` would call two capacities
  identical.
- **`body_material` is deliberately not tied to `products.material`.** A
  completed magazine's product material can describe the basepad as well
  ("Aluminum Basepad, Steel Magazine Body"), so "material is one fact" does
  not hold here; the sheet's body material is its own fact.
- **A magazine may send `p_fits: {"frames": [...]}`**, exactly as a magwell
  does, written to **`magazine_frame_requirements`** (the same shape as
  `magwell_frame_requirements`, its own table because the columns are named
  for the part). Zero rows means no claim. Nothing reads it yet; it is what
  a "which mag fits my P365" question will be built on.

**`products.restricted_states`** is a product field, not a magazine one: the
two-letter codes of the states a part cannot be shipped to, `text[]`, NULL
for "no restriction". The table's CHECK holds it to the 50 states and DC,
refuses an empty list and a NULL element, and is case-sensitive;
`create_product()` accepts `restricted_states` as a product key, upper-cases,
trims and de-duplicates it, refuses anything that is not a code **by name**,
and reports the stored list in its result (so a dry run shows it). The part
page prints **"Not available in: CA, NY"** directly above the buy rows,
reading the column in a query of its own (`fetchRestrictedStates()`), never
in the product select — a column named there that does not exist yet fails
every product page, and the house order is code first. Until the migration
is applied that side read answers 400, is logged, and renders nothing. The
catalog's detail panel and the build page do **not** print it yet; that is
logged, not done. It is not in the JSON-LD either.

**Without `capacity` a magazine saves unapproved and says so** (`missing:
["spec.capacity"]`), the same as every other category's required field — the
function never refuses an unfinished spec sheet; see **Saving and approval
are separate on purpose**. Only `fitment_confidence` other than `unverified`
turns that into a refusal. The add-a-part page's own gate still waits for a
blank required number field before offering Save.

**The TTI move leaves its `basepad_specs` row in place** (nothing in the
migration deletes) and creates an **empty** `magazine_specs` row, so
`product_data_status()` reports capacity, caliber, style and fits_models as
missing for Alex to fill. None of the old values map cleanly: `completed-mag`
is what the category now says, `17rd-xmacro` is a magazine family rather
than the maker's model list, and `capacity_change 3` is a delta, not a
capacity.

### Slide-on-grip fit on the P365: tiers (`js/slide-fit.js`)

**Since 2026-10-29 (Alex's sign-off) the P365 judges slide-on-grip fit by
TIER, never by hiding parts.** Every P365 slide mechanically goes on every
P365 grip (FCU permitting); what changes is where the slide ends. The rule is
one function, `SlideFit.tag(slide, grip, addOnComp)` in `js/slide-fit.js`,
and `scripts/slide-fit.test.mjs` pins the signed-off 30-cell matrix
(10 slide setups × 3 grip tiers) plus every label, colour and reason.

- **Tiers are names, never inches:** `short` (P365/X/XL grips, 3.1" slides),
  `xmacro` (XMacro/AXG/OEM-FUSE grips, 3.7"-class slides), `fuse`
  (full-FUSE-length aftermarket grips, 4.3"-class slides). A slide's tier is
  where the SLIDE ends — an XMacro Comp slide carries a 3.1" barrel and is
  still `xmacro` tier — which is why `slide_specs.fit_tier` exists apart
  from `barrel_length_in` (Rule 1, barrel ↔ slide match, is unchanged).
- **`comp_style`** (`none` / `short_barrel` / `ported_barrel`) decides
  whether a one-tier gap reads "Needs comp" (plain slide) or "Won't fit"
  (a comp slide's comp slot is taken). Neither comp style takes an add-on
  comp. On a `ported_barrel` slide (FDEZ), threaded barrels stay listed
  with a note; the maker's own chunk barrel (its
  `barrel_slide_requirements` row) is badged **Matched barrel** (Alex,
  2026-11-11 — it said "Recommended" first) and sorts
  first. `slide_specs.barrel_included` (the ARC Reactor kits, the MCARBO
  set, the Norsso bull-barrel set) hides the barrel picker: "Barrel
  included with this kit". It used to key on `includes_barrel`, a
  duplicate column that disagreed with `barrel_included` on two of the
  four sets (FALSE on MCARBO and the bull set), so those two were still
  offered a barrel picker — the column is dropped (2026-11-16) and
  `armory-fit.test.mjs` pins both sets.
- **The model prefills, never filters.** Choosing a model sets the stock
  slide and grip tier from `guns.grip_fit_tier` / `slide_fit_tier` /
  `slide_comp_style`; every grip stays listed, tagged. "Won't fit" options
  are shown DISABLED with the reason — never hidden. "Needs comp" is
  pickable but holds Save until a comp resolves it. Changing the model
  never drops a grip; only a picked slide × picked grip pair turning
  "Won't fit" does (the Armory's `reconcilePicks`).
- **NULL tier = "Fit not confirmed", never a guess** — and a comp's
  `fit_result` is NULL on every comp today (makers don't publish it), so an
  add-on comp bridging a tier reads "Comp flush / partially flush". Owner
  fit reports fill it in later; that feature does not exist yet.
- **Dark until `supabase/migrations/20261030013433_fitment_tiers.sql` is
  applied** (it is, since 2026-10-30 — the fallback below is now the
  shape to copy, not the live state), the same as `js/gun-model.js`: the Armory and the catalog
  read the tier columns in queries of their OWN (never in a main select —
  a named missing column fails the whole load) and fall back to the
  `FrameFit` behaviour below on any error. **P320 keeps `FrameFit`
  permanently**; the tier path keys on the platform (Armory) and on the
  gun's tier columns being non-null (catalog), so P320's null tiers never
  enter it.
- **That migration also fixes the mis-classed FUSE rows**:
  `guns.housing_class` for P365 FUSE and FUSE Comp becomes `xmacro`,
  because SIG ships the XMacro-size module on the FUSE — which also moves
  the FUSE hub's magazine list onto the XMacro family rows, the true claim.
  `frame_specs.housing_class` keeps `fuse` for the aftermarket full-length
  modules: the class stays a grouping label; it no longer decides fit on
  the P365.
- **The product pages draw it, server-rendered** (2026-10-30, §4.4 of the
  ship prompt). A P365 **slide** page has a **"Fits on"** grid: one row per
  grip tier (Short / XMacro / FUSE, each with the grips it means, never
  inches) with the slide's tag, plus a "With an add-on comp" column on a
  plain slide only. A P365 **grip** page has **"Slides on this grip"**: the
  ten slide setups of the signed-off matrix, in matrix order, each with its
  tag. **Grips never show inches; slides lead with their size** (Alex,
  2026-10-30): every row is Alex's label verbatim ("XL slide 3.7", ported
  barrel comp (3.7" barrel)"), its slide size the bold lead, and a slide
  page's intro names its own slide the same way ("This XL slide 3.7" on
  each length of grip"). A slide is named by where it ENDS, so an XMacro
  Comp is an "XL slide 3.7"" over a 3.1" barrel. "Needs comp" on these
  pages reads **"Needs a threaded barrel and add-on comp to cover the
  grip."** — the `{ context: 'page' }` wording of `SlideFit.tag()`; the
  Armory and the catalog keep the default "…to finish this build." A
  part with no tier reads "Fit not confirmed" as one line, never a grid of
  blanks; a P320 part gets no section (it keeps `FrameFit`). Both sit after
  the buy rows, above the barrel/slide list.
  - **There is no server copy of the rule.** `product-page.mjs` evaluates
    `js/slide-fit.js` itself through `netlify/functions/_slide-fit.mjs`,
    shipped by `included_files` (`[functions."product-page"]` in
    `netlify.toml`) — Alex's call, "no second copy of the rule", in place
    of the copy-plus-parity-test shape the other pairs use. So
    `js/slide-fit.js` must stay a plain script that touches only the
    `global` it is handed.
  - **Observable**: `x-fits-on` is `n/a`, `no-spec`, `not-p365`,
    `no-rule` (the rule file missing from the bundle), `failed`,
    `unconfirmed`, or `tier:<tier>` (`tier:<tier>/<comp style>` on a
    slide). `scripts/fits-on.test.mjs` holds every served cell to the
    signed-off matrix, written out in labels; `scripts/check-routes.mjs`
    fetches one live part of every kind and every untiered grip and
    requires the header to match the database and the grid to be served.

### Slide porting vocabulary, and what each column means (2026-11-16)

The slide comp/porting cleanup (every value verified by Alex,
2026-11-15/16) settled this vocabulary. Read it before touching
`slide_specs`, `barrel_specs.port_style` or `port_styles`:

- **`lightening_cuts`** (renamed from `window_cuts`): openings milled into
  the slide to reduce mass — **not** gas-venting. Industry "window" often
  means gas-venting, and Gunforma does not use that word here.
- **`port_count`**: gas openings in the SLIDE, null when none. Null if and
  only if `port_style` is null (`slide_specs_port_count_matches_port_style`
  enforces the pair).
- **`port_styles.port_style` vs `port_styles.geometry`**: `port_style` is
  the maker's own word for the pattern; `geometry` is Gunforma's
  plain-words classification. Several maker names may share one geometry —
  e-port and geo-port are both a straight port. Pages render
  **"{display_name} ({geometry})"**. `display_name` copies each maker
  exactly ("E Port" has no hyphen because Norsso writes it that way,
  "C-Port" keeps its hyphen) — do not normalise.
- **`ported_barrel_ok`**: may this slide take a ported barrel? Null = the
  maker has not stated it; FALSE only where a maker says so (SIG's
  Spectre Comp, Norsso's N365DG non-XP slides). The threaded_barrel_ok
  convention.
- **`comp_style`**: `short_barrel` = a comp chamber ahead of a shorter
  barrel (slide longer than its barrel); `ported_barrel` = slide ports fed
  by a matching ported barrel (equal lengths, `port_style` set). **Classify
  by MECHANISM, never by the maker's marketing word** — 13 Norsso/Zaffiri
  slides sat at 'none' while 8 mechanically identical Fdez/ARC rows said
  'ported_barrel', pure data-entry drift along maker lines.
  `is_comped_or_ported` is the generated combined fact (`comp_style <>
  'none' OR port_style IS NOT NULL`); `internally_ported` is GONE — it
  equalled `port_style IS NOT NULL` on every row.
- Classification basis (Alex, 2026-11-15): port systems reduce muzzle
  rise; the matched barrel is required because port angles differ between
  makers; on the DG XP slides the comp chamber and the ports work
  together.

**XMacro is a GRIP MODULE class** — longer frame covering the slide,
picatinny rail, longer grip for 17-round MACRO magazines — running the
same 3.7in slide as the XL. `fit_tier='xmacro'` is the 3.7in SLIDE tier
and fits both XL and XMacro grips. `part_classes.xmacro` is a separate
unused class. Never conflate the three.

**The guards.** Three are CHECK constraints on `slide_specs`
(`*_slide_port_guards.sql`): slide longer than barrel ⇒ `short_barrel`;
equal lengths + port ⇒ `ported_barrel`; port_count ⇔ port_style. A NULL
length passes them (unjudged, never wrong). **And `comp_style` is NOT NULL
since `*_slide_comp_rules_rmrcc_cut.sql`** — every CHECK above also passed
a NULL comp_style, and add-a-part could not set the column at all (no
`spec_field_rules` row), so a page-added slide saved unguarded. The rule
rows exist now: `comp_style` required (a strict three-value dropdown on the
page, `COMP_STYLE_CHOICES`) and `ported_barrel_ok` optional with the
not-stated convention (`NOT_STATED_FIELDS`, like `threaded_barrel_ok`).
A slide sheet missing comp_style is refused in words by `create_product()`'s
existing NOT-NULL-without-default sweep — no function change was needed. All nine invariants — those
three plus: every ported slide has a barrel lock or `barrel_included`,
every `barrel_slide_requirements` row has a `source`,
(platform, slide_length_in) is 1:1 with `slide_class` / `fit_tier` /
`required_spring_weight` — **and `fit_tier` is never NULL on a measured
slide** (guard 6, 2026-11-18): `set_part_class()` derives it from
`platform_part_lengths.fit_tier` beside `part_class` since the
derive-fit-tier migration, because add-part used to save slides with the
class derived and the tier NULL, and their "Fits on" grids read "Fit not
confirmed" (the four Norsso bull sets). A registered length whose row
carries no tier derives NULL on purpose — P320 keeps FrameFit, and guard 6
judges only lengths whose `platform_part_lengths` row has a tier — and no
`v_barrel_slide_fit` pair is `fits`
against the slide's own thread/ported refusals or across mismatched bore
profiles (guard 7, 2026-11-17), and the platform-isolation pair (guards 8
and 9, 2026-12-08: no fit-view row across platforms, every spec sheet on a
platform its product is listed for) — run against the live database in
`scripts/check-fitment-data.mjs` (check-routes.yml; under
`NOT_BUILD_CHECKS` because the build cannot see the database), which also
fails a NULL length so it cannot hide. And one rule-row wrinkle:
`spec_field_rules.only_when_values` can only express value LISTS (both
SQL readers evaluate `= any(...)`), so the port_count rule names the six
live styles by hand — **a seventh port style must be added to that row
too**, and guard 4 is the backstop that catches the omission.

### Finish families: the maker's wording stays, filtering gets a family (2026-11-19)

`product_variants.finish` is the maker's exact wording ("High Polished
Black DLC", "Satin DLC Black") and is what every reader DISPLAYS —
`variant_label`, the buy rows, the product page. Behind it,
`product_variants.finish_family` (DLC) is what a filter should read. The
shape is colors / materials again (`*_finish_families.sql`):

- **`finish_families`** (family, sort_order) — eleven, ordered Cerakote,
  DLC, Nitride, PVD, TiN, TiCN, TiAlN, Anodized, Black Oxide, Plated,
  Uncoated.
- **`finishes`** (wording → family) — every wording a variant may carry.
  `product_variants.finish` references it, `ON UPDATE CASCADE` like the
  colors FK, so a typo ("Cerkote", "Anodize") cannot be saved again.
- **`finish_family` is derived, never typed.** `set_finish_family()`
  (BEFORE INSERT OR UPDATE OF finish, finish_family) looks the wording up
  and **raises in words** on one with no row — the `set_part_class()`
  pattern — and re-derives a direct write. A NULL finish is a NULL family.
  Moving a wording to another family (or renaming a family, which
  cascades into `finishes`) re-derives every variant carrying it
  (`trg_sync_variant_finish_family`).
- **A new maker wording needs its `finishes` row first.** Add-a-part
  saves any listed finish as before and is refused in words on a new one;
  `finishes_admin_insert` admits an admin's insert (the
  `colors_admin_insert` twin), which an "add a finish" control on the page
  will use — there is no such control yet.
- **The parts catalog's Finish filter reads the family** (2026-11-20):
  the universal schema entry is `variant:finish_family`, titled "Finish",
  still `hideFor: ['frame']`, options ordered by
  `finish_families.sort_order` (`FINISH_FAMILY_SORT`, a non-fatal side
  read beside `materials`; alphabetical if it fails). The detail panel's
  Finish row still prints the wording. `scripts/spec-filter.test.mjs`
  pins it.
- `scripts/check-finish-data.mjs` (check-routes.yml, `NOT_BUILD_CHECKS`)
  holds the live rows to it; `supabase/tests/finish-families.sql` drives
  the trigger through the real `create_product()` on every migration PR.

### Grip-module fit in the catalog: `js/frame-fit.js`

**The P320's rule, and the P365's pre-migration fallback** — see the tier
section above for what judges the P365 once the fitment columns exist.
**One rule, one file, read by the catalog's grip filter (`frameOk()`),
`subModelCompat()` and the detail panel's badge.** Base: a grip module fits
a gun when `frame_specs.housing_class` equals `guns.housing_class`. **The
one exception is the FUSE:** Sig ships the XMacro-size module on the P365
FUSE (its own listing says "Factory grip module of the P365-FUSE"), so a
`fuse`-class gun also takes an `xmacro`-class module — **but only when the
maker states FUSE fit**, which is `MAKER_STATES_FUSE_FIT` in that file,
slug by slug, each with the page that says it (four on 2026-10-22: both
Sig OEM modules, Armory Craft, Mischief Machine's Commander G2 X-Macro).

- **A maker that is silent is `unjudged`, not ✗ and not ✓.** The badge says
  "FUSE fit not stated by the maker" in a neutral grey pill; the filter
  still hides the part, because it shows confirmed fits only. No maker
  says no; sixteen of twenty were silent when the list was read.
- **The other direction does not bend:** an `xmacro`-class gun on a
  `fuse`-class module is ✗ — the FUSE sizes want a FUSE slide, or an XL
  slide with a comp, which this rule cannot see.
- **The list in code is temporary.** It is a maker's fitment claim with a
  source — exactly what `magazine_housing_fit` holds for magazines. A
  `frame_housing_fit` table (module, housing class, fit, source)
  **replaces it in a follow-up**, so add-a-part records the claim and
  nothing in code changes when a maker publishes one. Until then a slug
  goes in only with the maker's own sentence behind its URL.
- Browser-only: no server function judges frame fit (the hubs and guides
  read `magazine_housing_fit` and optic cuts), so there is no server copy
  and no parity test. `scripts/frame-fit.test.mjs` pins the verdicts.

### Pending build parts → the catalog, and the needs-data page

A builder's hand-typed part is stored as a **pending custom part**
(`pending: true`, no `refId`) and shows "Pending catalog review" in
`gunforma-admin-queue.html`. Beside each one the queue offers:

- **Add to catalog** → `gunforma-admin-part.html?build=<id>&part=<index>`.
  `create_product()` re-links the part when it saves.
- **Link to existing part** → pick a product (only those in the part's
  section, by `js/build-categories.js`) and a variant; the page calls
  `relink_build_part(build, index, product, variant, variant_specs)`
  (`supabase/migrations_archive/relink_build_part.sql`).
- A part whose section has **no catalog category** (mags, holsters, paintjob,
  knife) gets a reason line and neither action.
- **Other Parts (`misc`) is the catch-all.** Add to catalog pre-selects no
  category and offers all of them; Link searches the whole catalog. Linking a
  part stored under `misc` — through either `create_product()` or
  `relink_build_part()` — **rewrites its `category` to the product's own**, so
  the DMP recoil spring typed under Other Parts renders under Recoil Springs.
  Only `misc`: a part in any other section keeps the category it was saved
  under (`supabase/migrations_archive/add_categories.sql`; the dry run in that PR shows both).

**The index is the part's ORIGINAL index in `parts_snapshot`.** The queue
renders parts in stored order, so its row index is that index.

`relink_build_part()` writes what `create_product()`'s re-link writes, **plus
`variantSpecs`**, which the queue computes with `js/variant-label.js` and the
function stores only when non-empty. It refuses a part that is not pending,
a variant that is not the product's or is retired, and **a part with
corrections in `builds.edit_history`** — the build page lays those over the
entry, so a linked part would read as the correction; it says how many. It
does not check category against section: the page restricts the picker, and
a SQL copy of the taxonomy would be a third one.

`scripts/snapshot-roundtrip.test.mjs` runs post-build's two hydration paths
and `buildPartsSnapshot()` over the exact entry the function stored in its
dry run, so a re-linked part surviving an edit-and-save is checked on every
deploy. (Its keys are compared as a set: Postgres stores jsonb keys in its
own order, so a stored row never had the writer's order.)

**`gunforma-admin-data.html` ("Needs data")** lists `products_needing_data`
by how many approved builds use each part, then fewest missing; approved
parts with no buy link (the partnership pipeline, grouped by brand); and
material family "Unspecified". Read-only: editing an existing product is
the next project, and the page says so instead of linking to a dead end.
Same gate as the add-a-part page, `noindex`, no analytics tag.

Noticed here and not fixed:

- `create_product()`'s own re-link writes no `variantSpecs`, and does not
  refuse a part that has corrections. `relink_build_part()` does both.

A second item logged here — `prevent_owner_edit_history_change()` refusing
the service role and a direct session — is fixed by `supabase/migrations_archive/part_ids.sql`,
which found the same guard refusing every visitor's flag too; see **The
flag never worked**.

## Adding an affiliate link (CSV import)

New `affiliate_links` rows come from three places:

- **`create_product()`**, for a new product's links. See **Adding a
  product**. It builds the tracked URL and never sets the sync's columns.
- **The Edit part page's Retailers section**, through
  `update_variant_links()`, for a link on a product that exists — the
  same construction and checks, plus change / retire / restore. See
  **Editing a part's own details**. Prefer it to the CSV.
- **The Supabase dashboard's CSV import**, for a link on a product that
  already exists. This section covers the CSV.

Nothing else inserts into the table. The nightly sync only PATCHes existing
rows.

**The template's columns, in order:**

| Column | | Notes |
|---|---|---|
| `variant_id` | **required** | uuid, FK to `product_variants.id`. `ON DELETE RESTRICT`. |
| `partner_id` | strongly recommended | uuid, FK to `partners.id`. Nullable, but a link with no partner has no retailer name and the sync cannot route it — the feed is matched **per partner**. |
| `url` | **required** | the retailer's own product URL. Also what the sync's URL tier matches on. |
| `affiliate_url` | optional | the tracked link. Readers prefer it and fall back to `url`, so a row with only `url` earns no commission. |
| `notes` | optional | free text, not displayed. |

**Leave these out — the sync owns them.** A hand-typed value here is worse than
an empty one, because `op_last_matched_by` being null is exactly how the stale
guard knows a price was never feed-verified. Typing a `last_checked` does not
make a price fresh; it only makes it look fresh:

- `street_price`, `in_stock`, `last_checked`
- `op_last_matched_by` — written by the sync, never by hand

**`op_mpn` / `op_gtin` / `op_merchant_product_id` are the exception.** Fill one
in when you already know the identifier and want the link pinned to that exact
product from the first run; otherwise leave them empty and the sync fills them.
The sync **never overwrites** one that is already set — a disagreement is
withheld to `sync_drift_review` instead. To re-point a link, clear the stored
identifier and let the next run refill it.

**Never in the template:** `id`, `created_at`, `updated_at` (defaulted),
`retired_at` (retirement is deliberate, not an import), and `is_primary`, which
**no longer exists** — see `supabase/migrations_archive/retire_is_primary.sql`. An import carrying
an `is_primary` column now fails.

A new row therefore looks like: a variant, a partner, a URL, its tracked URL,
and nothing else. It will show as "Check price" until the first sync matches it.

## Product photos are Alex's

**Every product photo URL Alex entered is correct by definition** (Alex,
2026-11-24): he chose each one by looking at it, and where it is hosted
does not matter. The only problem is a photo changed by anything other
than Alex. So nothing automated writes a photo, and every write is
recorded (`supabase/migrations/*_photo_changes_audit.sql`):

- **`public.photo_changes`** gets one row per change to
  `product_variants.primary_image_url` (insert with a photo, any change)
  and to `variant_images` (insert, delete, url, position) — old and new
  value, when, the JWT role and user, the session, and the declared
  reason. Written by AFTER triggers through a SECURITY DEFINER function, so
  no caller can skip it. Private: RLS on, no policies, no grants to `anon`
  or `authenticated`.
- **`approved`** is true only for Alex's flow: an **admin's own request**
  (the add-part page through `create_product()` / `add_variants()`), or a
  transaction that **declares itself**:
  `set local gunforma.photo_edit = 'Alex: <why>';` — the add-part skill's
  corrections, a restore migration, any SQL Alex asked for. A direct
  session that does not declare itself (the MCP SQL tool, the dashboard, a
  migration), the service role and anyone else are recorded unapproved.
  **A migration or SQL that changes a photo must declare itself**, or it
  turns the scheduled job red.
- **`scripts/check-photo-changes.mjs`** runs in `check-routes.yml` twice a
  day with the service key and fails, listing each variant, while an
  unapproved row has no `reviewed_at`. Clear one by setting `reviewed_at`
  and `review_note` (never delete a row). `NOT_BUILD_CHECKS`: a data event
  must not fail a deploy.
- **The writers, as of 2026-11-25** — the only paths that can change a
  photo: the admin add-part page (`create_product()`, `add_variants()`),
  and direct SQL (migrations, the MCP / dashboard, the add-part skill's
  corrections), which must declare itself. The price sync's fill is
  **removed**; `create_variant()` is **closed** to every API role (its
  service-role CSV loader, `scripts/add-variants.mjs`, is deleted). Readers
  have no write path: neither table has a write policy.
- `supabase/tests/photo-changes.sql` drives every caller kind through the
  real triggers on every migration PR.

## Affiliate price sync

`scripts/refresh-affiliate-prices.mjs` runs nightly from
`.github/workflows/refresh-affiliate-prices.yml` and updates `street_price`,
`in_stock`, `last_checked` and four `op_*` audit columns on `affiliate_links`.
**It writes no photo** (since 2026-11-25). It used to backfill an empty
`product_variants.primary_image_url` from the feed's image columns; that path
was switched off on 2026-11-21 and is now removed, not flagged off — see
**Product photos are Alex's** below. `sync-gtin-tiebreak.test.mjs` fails if a
write to `product_variants` or `variant_images` reappears in the script.
`check-routes.mjs` still audits the live rows: no feed placeholder photo
anywhere, and no photo shared across two products.

**It is multi-merchant.** One combined Awin feed (`AWIN_FEED_URL_V2`) carries
every joined merchant, and rows are routed by the feed's `merchant_id` to
`partners.awin_merchant_id`. Per-partner settings — the URL host a link must be
on, and the match-rate floor — live in `PARTNER_CONFIG` in that script. Adding a
merchant means adding its `awin_merchant_id` to `partners` **and** an entry to
`PARTNER_CONFIG`; a partner missing from either side is skipped with a warning.
There is no hardcoded partner name or host anywhere in the script — reintroducing
one silently discards every other merchant's rows.

**Two safety limits, guarding different failures.** The **floor** is a circuit
breaker on *coverage* — `(matched + withheld for review) / rows` — and catches a
feed that has broken, changed shape, or dropped a catalogue, i.e. links no
longer found at all. A link withheld for review *was* found, so it counts toward
coverage; folding deliberate holds into that number would make a working guard
fire for the wrong reason. The **withheld ceiling** is the opposite check: a cap
on how many links are being held back, because coverage can look perfect while
the matching quietly rots — every link found, every one contested. Either limit
**skips that partner** (the others still write) and exits non-zero so the
Actions job goes red. Both live in `PARTNER_CONFIG` with the measured numbers.

**Looking a part up in the feed: the Feed lookup workflow** (2026-12-16).
`.github/workflows/feed-lookup.yml` is `workflow_dispatch` only, with one
input, `terms` (comma-separated MPNs, SKUs, barcodes or words). It streams
the same `AWIN_FEED_URL_V2` feed and prints every row whose part number (punctuation ignored)
or product name contains a term, or whose barcode IS one — name, mpn, gtin,
price, stock, `merchant_deep_link`, and which field matched — plus rows per
merchant and whether the feed URL carries a category / brand / merchant
filter. **Read-only**: no database, no artifact, no write; it never prints
the URL. It is for finding a retailer listing for an unlinked option; the
link itself goes in through the add-part skill's dry run or Edit part.

**GTINs are not always bare digits.** Olight ships them as `"<EAN-13> <digits>"`,
e.g. `6978095650162 78`. `gtinNorm` therefore splits on whitespace and keeps the
first token before stripping non-digits and leading zeros. Normalising across
the whole string concatenates them into a non-GTIN that matches nothing, which
silently cost every Olight GTIN match. `scripts/gtin-norm.test.mjs` pins this;
`node --test` runs in the workflow before the sync.

### The sync never overwrites an identifier

`op_mpn`, `op_gtin` and `op_merchant_product_id` are what pin a link to one
specific product. The sync may **fill** one that is null; it must **never**
overwrite one that is already set.

This is not a style preference. Tiers T1/T2 match on the stored identifier, so
overwriting it re-points the link at a different product *and* makes every later
run re-confirm the new, wrong mapping. Earlier versions wrote the feed's values
unconditionally and merely logged the disagreement as a "drift warning" — that
is how link `269535fb` ended up on the green Osight SE variant while carrying
the red product's MPN, price and URL.

Two things are withheld rather than written, both to `sync_drift_review`:

- **identifier drift** — the feed contradicts a stored identifier. The price and
  stock are withheld too, because a contradicted identifier makes the whole
  match suspect.
- **candidate conflict** — several feed rows resolve to the same link. The old
  code let whichever row came last in the file win silently.

Conflicts are common because **MPNs are not unique across brands** in the
OpticsPlanet feed: `69408` is both a Primos choke tube and a Streamlight
TLR-7 X, `69500` is both a Redding die kit and a TLR-1 HL-X. T1 matches on MPN
alone, so without this guard a choke tube can capture a weapon-light link.

To re-point a link deliberately, clear the stored identifier and let the next
run refill it — do not teach the sync to overwrite.

**A retail/open-box pair resolves to the retail row** (Alex, 2026-11-16).
OP's open-box rows reuse the retail item's MPN *and* GTIN — only the
merchant_product_id differs — so they confirm a stored identifier, survive
the demo-drop, and used to withhold the link as a conflict every night (the
Romeo2 and Osight SE, since 2026-09-21). When exactly one distinct
fingerprint among the surviving candidates is a retail row and every other
survivor is affirmatively non-retail (OP's name prefixes and DEMO mpn
suffix — the feed has no condition column), the retail row is the pick.
Two distinct retail rows (a bundle beside the item, a 3-pack beside the
single — OP gives bundles the component's GTIN) are still a genuine
conflict and stay withheld; zero retail rows stay withheld too — no price
beats a demo price. **A stored merchant id breaks the bundle tie** (Alex,
2026-11-17): a bundle reuses the component's MPN and GTIN, so the
merchant_product_id is the one identifier naming the exact LISTING — when
the link stores one and exactly one surviving candidate matches it, that
candidate is the pick, before the condition rule is consulted (the record
beats inference; a stored mid naming the open-box row keeps it, the same
policy as the demo-drop's confirmsStored exception). The six nightly
bundle conflicts were pinned by `*_bundle_conflict_mids.sql` — and three
of the six (both DeltaPoint Pros, the Tyrant takedown lever) were
CORRECTIONS, not fills: the overwrite-era sync had pinned them to a
bundle's mid and stored the bundle's price as the part's. That migration
is the one sanctioned shape for re-pointing a link that conflicts —
clear-and-let-refill cannot work there, since several candidates means
no fill, forever. **Stored-MPN comparisons are hyphen-insensitive**
(`mpnNorm`): OP respelled Holosun's MPNs without hyphens, which read as
drift nightly; the comparison bends, the stored value is never rewritten,
and the T1 index refuses a key two links share once hyphens are ignored.
`scripts/sync-gtin-tiebreak.test.mjs` pins all of it, and the workflow's
test step names BOTH sync test files explicitly — #253 narrowed it to one
and silently left the resolver test running nowhere.

### price_history

`price_history` is written by a trigger on `affiliate_links`, not by application
code:

- **INSERT** on `affiliate_links` always appends a baseline row (`old_price` null).
- **UPDATE** appends only when `street_price` or `in_stock` actually changed.
  Touching `last_checked` or the `op_*` columns alone writes nothing.

So a bulk edit across many links produces a matching spike in `price_history`.
That is expected, but it means a careless mass update is permanently visible in
the price chart — check how many rows an update will touch before running it.

`price_history` is **private by design**: RLS is enabled, it has **no policies
and no grants at all**. Do not "fix" that by adding a public read policy. Note
that a policy without a matching table grant silently returns `permission
denied` — and conversely, Supabase's default ACL hands `anon` and
`authenticated` full privileges on every new public table, so a table protected
by RLS alone still has those grants sitting underneath it. `price_history` has
an explicit revoke for exactly that reason.

## Duplicated logic to keep in sync

Three PLACES carry their own copy of the buy-row logic — the variant-label
axes, the stale-price rule, and the sort. Change all three, or the same
listing reads differently depending on which page you are on:

- `js/affiliate.js` — the browser module. `gunforma-parts-catalog.html` and
  `gunforma-armory.html` render through it and hold no copy of their own.
- `netlify/functions/_listing-rules.mjs` — the ONE server copy, imported by
  `product-page.mjs` and `guide-page.mjs` (both plain ESM functions, so
  there is no bundler boundary between them and no excuse for two copies —
  same reasoning as `_variant-label.mjs`). Dependency-free by design, so it
  cannot import the browser module. `scripts/listing-rules.test.mjs` pins
  its behaviour to the documented rules on every deploy.
- `gunforma-build-detail.html` — inline copy for a build's parts list

**What a build costs has its own pair too** (2026-10-22):
`netlify/functions/_build-cards.mjs` (`priceTotal()`, `priceTotalText()`,
imported by `build-og.mjs`, `home-page.mjs` and `builds-page.mjs`) and
`js/build-total.js` (`window.buildPriceTotal`, `window.priceTotalText`,
loaded by `index.html` and `gunforma-builds.html` — `check-script-order`
holds the tag). One price per catalog part under the rules above — the
cheapest fresh partner price in stock first, MSRP only for a part with no
listing, nothing for a stale one or a typed one — summed, with a `+` when
the figure is a floor. The homepage and gallery cards used to sum MSRPs
while the build page's kicker used this rule, so one build read "~$1176"
on its card and "$1,017" on its page. `scripts/build-total.test.mjs` runs
both copies over the same rows on every deploy, and `check-routes.mjs`
asserts on the wire that every gallery and homepage card's total equals
the kicker of the page it links to. The browser copy carries its own
`isStalePrice` — the fourth browser copy of that rule.

**The unpaid buy button has its own pair**, split the same way as
`js/build-url.js` ↔ `_build-url.mjs`: `js/maker-link.js` (browser global,
loaded by the catalog, the Armory and the build page — `check-script-order`
enforces the order) and `netlify/functions/_maker-link.mjs` (imported by
`product-page.mjs` and `guide-page.mjs`). Both hold `makerLink()` — the
"Buy from <maker>" / "Buy at <host>" rule — and `buyDisclosure()`, the
three-way disclosure line. `scripts/maker-link.test.mjs` runs both over the
same inputs on every deploy. See **Unpaid links to a part's own store**.

### One category list, two copies

Every `products.category` value — its `/parts/` URL segment, its plural name
("Grip Modules", for headings, tabs and sections) and its singular name ("Grip
Module", for sentences, the product page's eyebrow and its JSON-LD
`category`) — lives in two files with **identical contents**:

- `js/category-map.js` — the browser copy, a plain `<script>` global
  (`categoryPlural()`, `categorySingular()`, `productPath()`,
  `CATEGORY_KEYS`).
- `netlify/functions/_category-meta.mjs` — the server copy (`CATEGORY_META`,
  `CATEGORIES_WITHOUT_SPEC_SHEET`), imported by `product-page.mjs`,
  `parts-index.mjs` and `sitemap.mjs`.

Two copies for the usual reason (no module loader on the pages). **Every other
surface derives from them**: the catalog's and Armory's tabs and labels,
add-a-part's category list and sentences, Needs data, and the build sections
in `js/build-categories.js` (a one-category section takes that category's
plural). **One name per category, everywhere; the builder's names won**:
"Grip Modules" not "Frame Modules", "Basepads" not "Base plate", "Magazine
Releases" (plural, like the rest). "Barrels & Compensators" is one build
section over two catalog categories: layout, not a second name.

`scripts/check-categories.mjs` (every deploy) fails when the two copies differ
by a character, when a category sits in no build section or in two, when any
other file maps three or more categories to strings itself, when
`product-page.mjs`'s `SPEC_TABLES` misses a category that has a spec sheet,
and when a page reads the globals without loading `js/category-map.js`. The
build cannot see the database, so `scripts/check-routes.mjs` (scheduled,
against production) adds the live half: every category that has a product
must be in the lists, and one product per category must answer 200 at its
`/parts/` address. A category with no products cannot be hidden from anyone,
so it is not asserted.

**Adding a category** is therefore: the enum value (its own migration — see
**Adding a product**), one line in each copy, its build section, and — if it
has a spec sheet — its `SPEC_TABLES` entry and rules. The guard names whatever
is missing. `supabase/migrations_archive/magazine_category.sql` is the latest worked example;
note that the guard's "no hand-written copies" rule counts `<category>: '…'`
pairs, so a word that becomes a category (`magazine`) can turn an unrelated
map in a page into a false positive — quote its keys.

The axis columns they read (`reticle`, `reticle_color`, `color`, `optic_cut`,
`bundle`, `clamp`, `manual_safety_variant`) feed **labels only**. Nothing filters
on them, and the product page's spec table reads `optic_specs` instead — so a
wrong axis value shows up as a wrong label next to the buy button while the spec
table underneath still reads correctly. That split is what hid 16 Sig Sauer
Romeo variants whose `reticle` was swapped between the 3 MOA and 6 MOA rows.

`variant_label` overrides the computed label verbatim when non-empty.

### A saved part shows its live variant (`js/live-variant.js`, 2026-12-14)

A build, a Gunforma guide and an Armory build each SAVE a copy of the
option they picked — `variantLabel`, `variantColor`, `variantFinish`,
`imageUrl`, and on guides `msrp` — beside its `variantId`. Since
`update_variant()` (#330) a variant can change after that copy was made.
**Every reader shows the LIVE variant while it is active, and the saved
copy when it is retired or gone** — a build never goes blank. A live row
with no MSRP or photo has none: the saved one is never a stand-in.

- **One rule, one file**: `js/live-variant.js` (`LiveVariant.resolve(part,
  liveById)`), loaded by the build page, Build Templates, the Armory and
  `/l/`; `build-og.mjs` evaluates the same file through
  `_live-variant.mjs` (`included_files`, the `_optic-cuts.mjs` shape), so
  the served `/b/` HTML and the page's hydration cannot disagree.
  `x-build-og-variants` is `live:<found>/<asked>`, `n/a`, `failed` or
  `no-rule`; a failed read serves the saved copy at 200.
- **Readers only.** Nothing writes the snapshot back; the writers and the
  whitelists (`check-snapshot-fields.mjs`) are as they were. A builder
  editing their build in post-build still sees, and re-saves, the copy
  their form holds — the editor is a writer and was left alone.
- **Who reads what** (audited 2026-12-14): live — the build page
  (`resolveVariant`), `/b/` as served, Build Templates (option, photo,
  MSRP, card total), the Reddit / plain-text export, Armory build cards
  (`js/armory-builds.js`), `/gg/` and `/l/` (`_guide-data.mjs`
  `partPicture()`, `guide-share.mjs`), and the share collage. Build totals
  (`_build-cards.mjs`, `js/build-total.js`) never read the snapshot's
  prices. A curated guide's part saved with no option has nothing to
  resolve and keeps its saved MSRP.
- `scripts/live-variant.test.mjs` pins it.

### A build's URL is built in two places, on purpose

`/b/:id` is really `/b/<name-slug>-<uuid>`. **The uuid at the end is what
resolves**; the slug is decoration, so renaming a build never breaks a link
and two builds with the same name never collide. `/b/<uuid>` with no slug
keeps working forever — plenty of those are already out there.

The slug function lives in two files, the same split and for the same reason
as `js/category-map.js` ↔ `netlify/functions/_category-meta.mjs`:

- `js/build-url.js` — the browser copy, a plain `<script>` global. Loaded by
  every page that renders a build card or sends a reader to a build.
- `netlify/functions/_build-url.mjs` — the server copy, ESM, imported by
  `build-og.mjs`.

**Do not inline the slug logic anywhere else.** Call `buildPath(id, name)`
for an href and `buildUrl(id, name)` for an absolute URL.

**This pair is stricter than the category one.** A category out of sync ships
a link that 404s, and somebody notices. This pair produces the **canonical
tag** — `build-og.mjs` emits it server-side, and the page re-emits it from the
browser copy once the build data loads. If the two disagree by one character
the build declares two different canonical URLs over one page load, renders
perfectly, and quietly re-creates the duplicate-URL problem `/b/` exists to
fix. `scripts/build-url.test.mjs` runs both copies over the same inputs and
fails if they differ. It runs on every deploy — see **Build-time guards**.

Three things about that canonical are load-bearing:

- **Extraction takes the LAST 8-4-4-4-12 group**, never the whole path
  segment. Every slug contains hyphens, some contain hex, and a build can be
  named after a uuid — anchoring at the end is what keeps all of those from
  being mistaken for the id.
- **`gunforma-build-detail.html` writes nothing at parse time.** It has only
  the id then, and the slug needs the name. It must not emit `/b/<uuid>` as a
  placeholder: that is a second, different canonical for the same content. A
  canonical that is briefly absent is one a crawler falls back from; a
  canonical that is wrong is one it believes. `setCanonical()` runs from
  `renderBuild()`.
- **The static `<link rel="canonical">` on line 13 of that page is matched
  byte for byte** by `build-og.mjs`, which strips it before injecting its
  own. Change the line without changing the replace and `/b/` pages ship two
  canonicals and look completely normal in a browser.

### Neither is the photo uploader

`js/photos.js` owns the build-photo uploader — the four slots, the
validate → redact → normalize → upload pipeline, and the full-size preview
overlay. It injects its own CSS, its own grid markup and its own overlay
markup, and it is loaded by the same two pages as the redact modal.

A page mounts it once, after its auth gate has resolved:

```js
PhotoUploader.init({
  mount:    '#photo-grid-mount',   // grid, messages and file input render here
  photos:   () => state.photos,    // the page still owns the store
  ownerId:  () => currentUser.id,  // currentAdmin.id on the admin page
  draftId:  () => draftId,         // storage folder for this draft
  onChange: renderSidebar,
});
```

**Every one of those is a function, and that is not style.** A captured
value is wrong for three of them: `gunforma-admin-post.html`'s
`postAnother()` used to replace `state.photos` wholesale, `draftId` is
reassigned when `gunforma-post-build.html` loads a build to edit and again
by `postAnother()`, and `ownerId` does not exist until the auth gate
resolves. `PhotoUploader.reset()` exists for the same reason — it empties
the slots **in place** and revokes the object URLs, because `photoCount()`
and `submitBuild()` on both pages read `state.photos` directly and a fresh
object would leave them reading a detached one.

This is the third thing that had to be extracted rather than copied, and
the uploader is the worked example of what the copy costs. Thirteen
functions and about sixty CSS rules lived in both pages, and the admin
copy fell behind twice:

- it had no redact gate at all until `#62`, so there was no way to blur a
  serial when posting on someone else's behalf
- it then missed all of `#65` — the preview overlay, square slots, the
  fixed action strip, keyboard-reachable slots, and reading the result of
  a storage delete — so an admin could blur a serial and had no way to
  confirm the blur had landed

Both gaps are the same shape: the page nobody was looking at kept the old
behaviour, and nothing failed. Meanwhile `js/redact.js`, already shared,
delivered the iOS pinch-zoom fix to both pages without anyone having to
remember the second one.

### The redact modal is not on that list, and must not join it

The pre-upload photo redaction modal — markup, CSS and JS — lives in
**`js/redact.js` and nowhere else**. It is loaded as a plain `<script src>`
global by the pages that upload a build photo:

- `gunforma-post-build.html` — a builder posting their own build
- `gunforma-admin-post.html` — an admin posting on a builder's behalf
- `gunforma-admin-queue.html` — the queue's **+ Add a photo**, through
  `PhotoUploader.uploadOne()` (no grid; see **Editing a build** below)

The module injects its own markup into `document.body` and its own CSS into
`document.head` on the first call, so a page adds the script tag and nothing
else. The whole public surface is one function:

```js
const redactedFile = await openRedactModal(file);   // File | null
if (!redactedFile) return;                          // null = user cancelled
file = redactedFile;
```

Call it **after the type and size checks and before `normalizeImage`**, so
nothing unredacted ever reaches normalize, upload or preview. Both pages call
it at that exact point; their `processFile` bodies are otherwise identical
apart from `currentUser` vs `currentAdmin`.

Do not inline any part of it into a page, and do not copy it to a third
upload path — add the script tag and the four lines above. The admin page is
the worked example of what the copy would have cost: it shipped running the
same validate → normalize → upload pipeline with no redaction gate at all,
so there was no way to blur a serial when posting on someone else's
behalf — the case where it matters most, because the photo came from the
builder and the admin may never have looked closely. The fix was to extract
the one copy, not to grow a second.

### Nor is the part picker

`js/part-picker.js` owns the picker's **card layer**: `partImageHtml`,
`partCardHtml`, `selectedPartThumbHtml`, `selectedPartHtml`,
`selectedPartsHtml`, `groupHeadHtml`, `findCatalogItem`, `scrollToCategory`
and `closePickerAfterAdd`, plus the ~100 CSS rules they render into. It
injects its own CSS into `<head>` on init and is loaded by the same two pages
as the uploader and the redact modal.

`groupHeadHtml(g)` draws one of the four stage headings, and **it counts
sections, not parts** — three optics light one segment of Core build, because
a parts count would read as progress for buying the same thing twice. It is
also the shortest-lived duplication in this file's history: it shipped as a
`categoryGroupHeadHtml` in both pages in `#114` and was extracted in the next
PR, which is the right lag for a repo with this record.

```js
PartPicker.init({
  catalog:  () => CATALOG,      // reassigned wholesale by loadCatalog()
  state:    () => state,        // the page still owns the store
  render:   renderParts,
  onChange: renderSidebar,      // optional
});
```

Functions again, and for a live reason this time: `loadCatalog()` does
`CATALOG = grouped` and the admin page's `postAnother()` does `CATALOG = {}`,
so a captured reference keeps serving the previous platform's parts into the
next build. Mount it **before the first `renderParts()`** — it injects the
CSS those cards are styled by. Unlike `PhotoUploader` it needs nothing from
the auth gate, so it does not wait for one.

**The page must define two globals**, `addCatalogPart(catKey, itemId)` and
`removePart(uid)`: the emitted markup names them in inline `onclick`
attributes. `init()` throws if either is missing, because the alternative is
a card that renders perfectly and does nothing when clicked.

This is the fourth thing extracted rather than copied, and it is the one that
proves the rule costs something every time it is ignored. `#81` fixed three
defects in `gunforma-post-build.html` — the picker not closing on a pick,
product photos cropped to a 100px letterbox, added parts as text chips with
no photo to check them against. The byte-identical code in
`gunforma-admin-post.html` kept all three, plus the inline
`style="object-fit:cover"` that made the CSS fix a no-op. Same shape as the
uploader and the redact modal before it: the page nobody is looking at keeps
the old behaviour, and nothing fails.

#### The catalog match lives there too

A builder who cannot find a part types it by hand, and a typed part is a
pending custom part: no photo, no price, **no buy link**, and work for
whoever reviews the build. Often the part is in the catalog and they looked
in the wrong section. So `js/part-picker.js` searches the catalog for them,
in two places, on both builder pages:

- **while they type** — under the custom form's Brand / Part name inputs
  ("Already in the catalog?"), before a typed part exists
- **beside the submit button** — a prompt listing every typed part that looks
  like a catalog part, with "Use this" and "Keep what I typed"

**It only ever offers.** Nothing is replaced without a click and nothing
blocks submitting. Each page's share is two `oninput` attributes and a
`#cs-<key>` mount in `customFormFieldsHtml`, a `#unlinked-nudge` mount in the
sidebar, and one `PartPicker.renderUnlinkedNudge()` call at the top of
`renderSidebar()`. The matching, the markup and the CSS exist once.

Four things about it that are decisions, not accidents:

- **`matchIn()` is pure, and its judgement is pinned by a build check.** It
  scores each typed word by how few catalog parts contain it ("p365" says
  nothing, "407k" says everything), lets a typed brand outrank shared words
  (a Sig is not a Wilson Combat), and refuses one common word as a match.
  Every one of those fails silently in a browser — an empty mount is what "no
  match" looks like — so `scripts/part-match.test.mjs` runs it against real
  catalog names on every deploy. Change a threshold there, not by eye.
- **The sidebar prompt uses a stricter bar (`strong`) than the typing list.**
  The typing list is a glance; the prompt makes a claim and stays on screen.
  "Sig" + "Romeo Zero" is offered the Romeo-X while typing and is never told
  it "looks like" one: the catalog has no Zero, and that builder's optic is
  not the one we carry.
- **"Use this" replaces the typed part IN PLACE, and only when the add
  completes.** A product with colours goes through the colour step first and
  the builder can back out, so the intent is remembered (`pendingSwap`) and
  applied in `closePickerAfterAdd()` — the one function every add on both
  pages ends in. It is consumed by the next add whatever that add was, and
  forgotten by `PartPicker.cancelSwap()` when the builder backs out of the
  colour step (both pages' `cancelVariantPick()` call it) — otherwise adding
  that same product by hand later would still replace the typed part.
- **Typed-only sections get nothing.** Magazines, holsters and knives have no
  catalog parts, and searching for one finds things it is not (a typed "Sig
  17rd magazine" is a close match for a +3 basepad). The test is whether
  `CATALOG` has rows under that section for this pistol.

`PartPicker.init()` takes an optional `canSwap(uid)`. `gunforma-post-build.html`
passes it so a part pinned under an old-style (by-position) correction is
neither offered nor swapped — see **Corrections follow their part**. Since
corrections name parts by id, nothing is pinned unless such an entry exists.

**Not measured yet.** On 2026-10-07 the live builds held one typed part
between them, and it was a paint job. Every build so far was posted by an
admin picking from the catalog. Whether real builders type parts the catalog
already has is unknown until they arrive; the number to watch is typed parts
in catalog-backed sections per submitted build.

**What is still duplicated**, and is the obvious next extraction — these live
in both pages and must be changed in both: `renderParts`,
`buildCategoryBlock`, `categoryPickerState`, `customFormFieldsHtml`,
`filterCards`, `togglePicker`, `toggleCustomForm`, `addCatalogPart`,
`addCustomPart`, `removePart` and `loadCatalog`.

The `CATEGORIES` list is **no longer on that list** — it is
`js/build-categories.js` now. See below.

**`gunforma-armory.html` is not a third copy and must not be made one.** It
renders a different card that happens to share class names — `.part-card`,
`.part-card-body`, `.part-card-brand`, `.part-card-name`, `.part-card-price`
— with its own values, its own `.part-card-photo` slot, favourites, affiliate
actions and a stretched-link overlay. It does not load `js/part-picker.js`,
and it should not: the module's injected CSS would land on those shared
selectors and restyle the armory grid. Extracting the armory card is a
separate question from extracting the picker.

### Nor is the model question — and it is dark until its column exists

`js/gun-model.js` asks **"Which P365 is it?"** on the two builder pages and
stores the answer in `builds.gun_id` (a `guns.id`) and `builds.fcu_only`. It
owns the buttons, the
submit gate (`answered()`), the payload (`payload()`), the edit-mode read
(`hydrate()`), the summary name, and the **stock notes**: with a model chosen
the Slides section says "Stock P365 XL slide (3.7") — leave this empty unless
you swapped it", and the sections flagged `stockDefault` in
`js/build-categories.js` (trigger, slide release, takedown lever, safety) say
the factory part needs no entry.

That last part is the reason it exists. A build named its platform and nothing
narrower, so the only way to say XL or XMacro Comp was to type the factory
slide in as a part — and thorough builders typed the factory slide catch and
takedown lever in with it. Rows with no buy link, on the builds posted by the
people most worth having.

```js
GunModel.init({
  state:    () => state,          // reads state.platform; owns state.gun,
                                  //   state.gunFcuOnly, state.gunNotListed
  mount:    '#gun-model-mount',   // inside #card-platform, so the live-build
                                  //   lock makes it inert with the pistol
  onChange: () => { renderParts(); renderSidebar(); },
  locked:   () => editState.approvedLock,   // post-build only
});
```

Mount it **before the first `renderParts()`** — both builder pages call
`GunModel.sectionNoteHtml()` and `GunModel.answered()` from their first
render, and `check-script-order` holds the tag in place.

**A stock slide is not a part, and an absent slide is not a stock slide.**
Nothing is written to `parts_snapshot` for a factory slide, so the
whitelists, the Armory, the review queue and `part_ids` have nothing to
learn — do not "fix" that by writing a `{stock:true}` row. But to every
READER a build with no slide entry has an **unknown** slide, not the
model's. The builder pages' stock note is the one place that still reads
the absence as "still the factory one"; it is a description inferred from
`gun_id`, it is the hole named under **gun_id is provenance, never
fitment** below, and nothing else may copy it.

**Three answers, two columns:**

| the builder picked | `gun_id` | `fcu_only` |
|---|---|---|
| a factory model | `guns.id` | false |
| **P365 FCU only** | NULL | **true** |
| Not listed | NULL | false |

"Not listed" is the same row as "nobody asked" (every build before this). The
form tells those apart only while it is open (`state.gunNotListed`); a build
reopened that way is asked again. `payload()` always sends both columns
together — the check `builds_fcu_xor_gun` refuses `fcu_only` beside a model,
and sending one alone would leave the other's old value in place.

**FCU only is not a model, and must not become a row in `guns`.** It means the
build started from a bare fire control unit — the serialised internals — and
everything around it was chosen. `guns` is "factory models" to the catalog's
model picker, the optic-cut table, `platform_skus` and the gun hubs; a row
with no slide length, no barrel and no grip class would have to be
special-cased in every one of them. Two things follow, and the second is for
whoever builds a fit question over builds:

- The Slides section says the **opposite** of what it says for a model: "An
  FCU build has no stock slide — add the slide you used." The trigger, slide
  catch, takedown lever and safety keep the factory-part line, because those
  *are* the fire control unit.
- **A build with no slide part has an UNKNOWN slide.** Not the model's
  stock slide: FCU build or factory model, the rule is the same. Anything
  that fits barrels, compensators or optics by slide length, thread or cut
  takes the answer from the slide PART when there is one, and when there is
  not it has **no answer** — filter nothing, show nothing, never substitute
  the model's slide. Two reasons that are not caution: the owner of a
  factory model may have swapped the slide, and most models carry two
  optic cuts by SKU, so even a confirmed-factory slide has no single cut
  until the form asks which SKU. The form does not ask yet; until it does,
  a length-, thread- or cut-dependent question about a slide-less build is
  unanswerable, and must read that way. See **gun_id is provenance, never
  fitment** below.

**The model travels with the platform.** `builds_gun_fkey` is composite,
`(gun_id, platform_id) → guns`, so a model must belong to the build's
platform and the two columns cannot disagree. Any writer that changes
`platform_id` must clear or replace `gun_id` in the same statement — the
editor's "Change pistol" calls `GunModel.reset()`, and both columns go in one
UPDATE. On a **live** build `gun_id` is on
`restrict_owner_edits_on_approved_build`'s blocked list, beside the platform.

**It is dark until `supabase/migrations_archive/builds_gun_id.sql` is applied**, because the
house order is code first:

- `probe()` asks PostgREST for `builds.gun_id` once per page load. Any error
  means "not there": the question is never drawn, `answered()` never blocks,
  `payload()` is `{}`, `hydrate()` does nothing. The pages behave exactly as
  they did before the file existed.
- `hydrate()` reads `gun_id` in a query **of its own**. Named in the editor's
  select list, a missing column would fail the whole load.
- `gunforma-admin-queue.html` does the same with `loadGunModels()` — a side
  read whose failure shows nothing. So the model is **not in
  `reviewSignature()` yet**: `ensureUnchanged()` re-reads with `BUILD_FIELDS`,
  and a signature naming a field the re-read lacks would refuse every
  approval. Until that moves, a builder who changes only the model under a
  reviewer is not caught by the re-check.

**Once the migration is applied**, the first change after it should: put
`gun_id` in `BUILD_FIELDS` and `gun` in `reviewSignature()`, delete
`loadGunModels()`, and — in the same commit — either delete the probe or
leave every tolerant read alone. Naming the column in one select while the
probe still guards the rest is the half-state that breaks.

**Done 2026-10-22, now that the column is live:** the public build page and
`build-og.mjs` read `gun_id`, `fcu_only` and the `guns!builds_gun_fkey`
embed (the composite FK) and name the build by them — `buildModel()` in
`_build-cards.mjs`, with `buildModelName()` in the page as the browser copy
of the name half only. The breadcrumb reads Builds / **{model}** / {title},
the model linked to its hub when `GUN_HUBS` declares one (the page's JS
leaves a server-rendered crumb alone: it has no registry); the `<title>` is
"{Model} build: {parts} — by {builder} | Gunforma" with the model never
truncated, "SIG P365" only when `gun_id` is null and "P365 FCU build" when
`fcu_only`; a **kicker** under the H1 ("{Model} · {n} parts · ${total} at
today's prices · by {builder}", the total under the catalog's own price
rules and a `+` when a part priced to nothing); the chip under the
description says the **same model name** as the crumb and the kicker,
never the platform beside them (one gun, one name, everywhere on the
page); an **answer block** of two sentences from stored fields only —
who built it and for what, what it runs — whose first 150 characters are
the meta description, and which never quotes the builder's description
(that prints once, in full, in its own line right below); every photo alt
"{optic} on {model} with {slide or grip} — photo i of n" (thumbnails
included, none empty); a
`BreadcrumbList` and the full image array in the JSON-LD; and "More
{model} builds". `renderBuild()` writes `document.title` only over the
static placeholder, never over the served one. `x-build-og-model`,
`-priced` and `-more` report each on the wire. The model will **never**
filter the picker: a 3.1" gun is offered 3.7" barrels today, and the fact
that could narrow that is the slide PART in the build, which nothing reads
for fit yet either.

### gun_id is provenance, never fitment

**`claude/gun-identity-decision.md` is the decision record** — the
reasoning, the per-family join table for builds-as-proof, the confirmed-
default chip that replaces the silent stock slide, and the phased plan with
its triggers. This section is the rule; read that file before building a
guide family or anything that renders the model.

`builds.gun_id` records what box a build came in. It never answers a
fitment question. On the P365 the FCU is the firearm; slide, barrel and grip
are swappable, so the factory model name is history, not a description.

- `gun_id` is for browse/filter and a **"Started as: <model>"** line. NULL
  renders nothing — never a fallback to "SIG P365".
- A guide's builds-as-proof section joins on **the attribute the guide is
  about, from the build's parts**: slide optic cut for red dots, grip
  housing class and magazine family for grip modules, barrel length + thread
  pitch + comes_with_barrel for comps, grip light rail type for lights.
- **Never route a build onto a guide by `gun_id`.** A build labeled
  "P365 XL" running an aftermarket RMR-cut slide must not appear under "red
  dots that fit the P365 XL".
- A factory slide is not in the snapshot and therefore has no recorded cut.
  **Do not infer it from the model** — most models have two cuts by SKU. The
  build form must ask the SKU when the model is ambiguous. Until it does,
  factory-slide builds cannot be red-dot proof.
- `fcu_only = true` renders **"FCU build — no factory slide, barrel or
  grip"**.

Two strings used to treat the model as a description and were cut back to
the name: the form hint in `js/gun-model.js` ("What it started as", nothing
after the dash) and the review queue's model line (`gunModelHtml()`, no
derived barrel length, "built-in comp" or "no stock slide"). The stock-slide
note in `sectionNoteHtml()` is the remaining instance, left in place on
purpose: it is the architectural hole above, and it needs the SKU question,
not a string edit.

### Nor is the category list — and that one has three pages, not two

`js/build-categories.js` owns the parts taxonomy: which sections exist, what
order they render in, which of the four group headings each sits under, and
what label a stored `parts_snapshot` value renders as. It is a plain
`<script src>` global (`window.BuildCategories`), loaded by **three** pages —
the two builder pages above, plus `gunforma-build-detail.html`, which has no
picker but renders the same sections on a published build.

```js
const CATEGORIES         = window.BuildCategories.CATEGORIES;         // render order
const GROUPED_CATEGORIES = window.BuildCategories.GROUPED_CATEGORIES; // + group headings
window.BuildCategories.categoryLabel(key);   // never returns a raw key
window.BuildCategories.sectionKeyFor(raw);   // stored value -> section, or null
```

**Everything is derived from `CATEGORIES`.** Labels, the
`products.category` -> section reverse map and the grouped order are computed,
not hand-listed, so a new section declares its facts once. A section holding
one category takes that category's plural from `js/category-map.js`, **which
must load first** (`check-script-order.mjs` enforces it; the module throws
without it). The only hand-written map is `LEGACY_SECTION_ALIASES`: retired
keys that may sit in old snapshots fold into the section that replaced them —
`other_parts` → `misc` (Other Parts), `sights` → `sight` — so they never open
a second heading with the same name.

**Other Parts is the `misc` section, renamed.** Its key stays `misc` (every
part typed there was saved under it), it is backed by the `other` catalog
category, and it keeps the typed-in form. It is the catch-all, so it carries
`anyCategory`: the review queue's link picker and add-a-part offer every
category for a pending part from it, and linking one rewrites its category to
the product's own (see **Pending build parts**). `other` is a
`products.category` value and `other_parts` a retired section key; neither is
ever used as the other, and `check-category-labels.mjs` asserts it.

**The admin page is the worked example again, and it had drifted three ways:**
no Magazine Release section, `magwells` with its `dbCategory` hint dropped so
six seeded P365 products were unreachable from it, and a Sights section the
public page does not have. Nothing failed — same shape as the photo uploader,
the redact modal and the part picker before it.

**The two vocabularies are the thing to understand.** `parts_snapshot` holds
section keys from the builder pages (`optics`) *and* raw `products.category`
values from Armory-saved parts (`optic`), and `barrel`/`compensator` are two
values for one section. `sectionKeyFor()` collapses all of that, which is what
stops one build opening two sections with the same heading. The builder pages
send an unrecognised value to `misc` so the part stays reachable; the published
build keeps the raw key as its own trailing section so nothing is silently
relabelled.

**`renderPartCard` takes a part's ORIGINAL index in `parts_snapshot`** and
looks up its edit history by it. The published build reorders **sections**
only — never the indexes.

**A section with no group renders nowhere.** The builder pages render group by
group, so a `group:` value that matches no entry in `CATEGORY_GROUPS` drops
every section in it off the page while the page still looks perfectly normal.
`scripts/check-category-labels.mjs` evaluates this module and refuses that,
along with an unlabelled key and a group order that disagrees with
`CATEGORIES` order — which would make the builder and the published build list
the same sections differently.

**The catalog's names are no longer a separate vocabulary.** This section
used to say the catalog's own `CATEGORY_LABELS` ("Frame Modules") were a
different vocabulary from the build's sections and must not be merged. That
was the drift: one part had four names depending on the page. They are one
list now — see **One category list, two copies** above.

### Where sign-in sends the reader: `?next=`, one rule (2026-11-02)

**Until 2026-11-02 `gunforma-signin.html` never read `?next=`.** Every
sign-in landed on the homepage (the admin queue for an admin), so the
`?next=gunforma-armory.html` the Armory's sign-in links carried, and the
profile's `?next=gunforma-profile.html`, did nothing — a link that renders,
works and goes to the wrong place. Now four pages honour it, through ONE
rule:

- **`js/safe-next.js` (`window.SafeNext`) is the rule and the only home of
  `ALLOWED_NEXT`** — `auth-callback.html` used to hold the list itself; do
  not grow a copy back. A value passes only as a bare page path ("/",
  "/x.html" or "x.html") whose page is on the list, with an optional query
  (letters, digits, `- . _ ~ = & :`) and hash (letters, digits, `- _`).
  That alphabet has no `/`, `\`, `%`, whitespace or scheme separator, so
  nothing can name a host or decode into one; the result always starts
  with exactly one `/` and a listed page. Anything else is null and the
  page routes as it did before. **To let sign-in return to a new page, add
  it to the list** — and only a page, never a pattern.
- **`gunforma-signin.html`** sends a signed-in reader to next — password
  sign-in, Google, the already-signed-in arrival and a saved reset
  password — admins included; without one, today's routing. A reader not
  yet onboarded goes to `gunforma-complete-profile.html?next=…`, which goes
  on to next once the username is saved (and ignores a next naming itself,
  which would bounce forever).
- **next rides through every round trip**: Google's `redirectTo` and the
  reset email's (both `/gunforma-signin.html?next=…`), "Create one free"
  to `gunforma-signup.html`, and back through sign-up's Google
  `redirectTo`, its confirmation email (`emailRedirectTo`) and its "Sign
  in" link. **Supabase's Redirect URL allowlist accepts the sign-in page
  with a query string** — probed 2026-11-02 with the failed-verify probe,
  production and a preview, a non-listed control falling back to the site
  URL — so nothing in the dashboard changed. A reset link with next still
  shows "Choose a new password": the query does not touch the hash that
  marks a recovery.
- **`auth-callback.html`** goes to `SafeNext.check(next) || '/'`.
- **The Armory's Sign in links carry `?next=gunforma-armory.html`**, so
  the reader lands back on the Armory; the build in progress survives
  the round trip in localStorage (`BUILD_KEY` — see **A plain visit
  never opens edit mode**). `next` only says where to land; what comes
  back is the store's business, never the URL's. Since #246,
  `/l/<share_id>` also passes `SafeNext` (the `/l/` page's own sign-in
  door).
- `scripts/safe-next.test.mjs` pins the rule over a table of values and
  runs the four pages' own scripts, and requires every `?next=` a page
  links to sign-in with to pass the rule.

### Sign-up runs on the server: one form, claim before confirmation (2026-12-06)

**Both sign-up forms are one shape**: "Continue with Google", "or",
Username, E-mail, Password with "At least 8 characters" always under it,
the required box ("I'm 18 or older and agree to the Terms of Service and
Builder Agreement"), then the optional opt-in in its original pre-#314 words ("I'd like to
receive emails from Gunforma about new builds, parts releases, community
highlights, and product recommendations. You can unsubscribe at any time.
Privacy Policy", the last two words linking `privacy-policy.html`;
**never pre-ticked**; restored 2026-12-07), Turnstile, the button. The
password field has the eye toggle on all three pages (sign-in, sign-up,
the creator claim) from ONE file, `js/password-toggle.js`
(`check-script-order.mjs` holds the tag). No confirm-password, no "Is
this your Instagram?" step.

**The opt-in is `profiles.marketing_consent`, with its time in
`marketing_consent_at`** — stamped by the `trg_stamp_marketing_consent`
trigger for every writer (`handle_new_user()` from the sign-up metadata,
`creator-claim` after a signed-in claim, the complete-profile page): set
when consent turns true, cleared when withdrawn, never writable by hand.
Opt-ins from before 2026-12-06 have no recorded time (NULL). A signed-in
claim sends `marketing_consent` only when ticked and only ever turns it on
— an unticked box is not a withdrawal of a yes given elsewhere. Every error sits under the field it is about; the
server's sit right above the button; any error resets the button and
Turnstile.

**The browser never calls `signUp` itself.** `gunforma-creator.html` sends
`signup_and_claim` to `creator-claim`; `gunforma-signup.html` sends `signup`
to `account-signup`. Both run Supabase's own `/auth/v1/signup` with the
ANON key (`_shared/signup.ts`), so Supabase still verifies the Turnstile
token and sends its own Confirm signup template — nothing new holds the
captcha secret. Three things about it are load-bearing:

- **A creator's claim goes live before the email is confirmed** (Alex's
  call). One server operation: invite live and unclaimed, password 8+,
  username free (the handle is held FOR them), the unconfirmed account, a
  completion secret, `claim_creator_invite` unchanged. **Any failure after
  the account exists deletes it** — keep nothing. The confirmation email
  returns to the creator page with `?t=`; the plain page's still returns to
  sign-in, and there confirmation STAYS required.
- **An address that already has an account is `email_exists`, never a
  second sign-up and never a claim onto it.** Supabase answers a confirmed
  address with a fake user (`identities: []`) and an unconfirmed one with
  the OLD user; `serverSignUp()` reads both. Claiming onto someone's
  pending account would hand their invite to whoever typed the address.
- **Resend and "Wrong email? Fix it" need the completion secret** — 32
  random bytes returned with the success answer, held in page memory only,
  sha256 in `signup_completions` (service_role only, 7 days, gone with the
  account). The browser has no session for an unconfirmed account, so
  without it anyone with the address could re-point the account at their
  own and take it over by password reset. Rate limits are durable rows
  (`signup_rate_hit()`): sign-up 10/h per IP and 5/h per invite, Resend
  3/h, Fix it 3/day per account.

Every sign-up now reaches Supabase from the function's egress, so
Supabase's own per-IP auth limits apply to the function as a whole, beside
the project's 30 auth emails an hour. Outreach shows **"Email unconfirmed"**
on a claimed person who has not confirmed (`auth_email_confirmed()`), with
**Resend confirmation** (`outreach-admin` `resend-confirmation`, 3/h).
`scripts/signup-functions.test.mjs` (Node 22) pins the server half;
`creator-signup-form.test.mjs` and `signup-form.test.mjs` the pages.

### Auth emails live in the dashboard, not in this repo

The Supabase Auth email templates are configured in the Supabase dashboard
(Authentication -> Email Templates). **Editing the files below changes nothing
until someone pastes them in.** They are versioned mirrors, so the templates are
reviewable and diffable in git — they are not the thing that sends.

| Template | Fired by | Repo mirror |
|---|---|---|
| Confirm signup | Supabase's sign-up and `resend({type:'signup'})`, called from `supabase/functions/account-signup` (the sign-up page; Resend and Fix it on both completion screens), `creator-claim`'s `signup_and_claim` and `outreach-admin`'s `resend-confirmation` — all with the anon key, so it is the same template (since 2026-12-06) | `scripts/confirm-signup-email-template.html` |
| Reset Password | `resetPasswordForEmail()` in `gunforma-signin.html` | `scripts/reset-password-email-template.html` |
| Invite user | `admin.inviteUserByEmail()` in BOTH `supabase/functions/launch-invite` and `supabase/functions/invite-builder` | `scripts/invite-email-template.html` |

Magic Link, Change Email Address and Reauthentication are unreachable — nothing
calls `signInWithOtp` or `verifyOtp`, and the only `updateUser` calls set a
password (the claim page, and the reset form on the sign-in page), which sends
no email. If an email-change feature is
ever added to the profile page, that template goes live as Supabase's stock
default: no logo, no brand, no warning.

This mirror drifted three times in a single day. Both directions fail silently:
editing the repo file sends nothing, and editing the dashboard leaves the repo
describing an email that does not exist. `check-all.sh` does not inspect these
files and cannot — the live template is readable only through the Management
API. The only guard is changing both in the same sitting.

**Never delete an invited user in the dashboard.** `launch-invite` links the
build and its photo rows to the account the moment the invite is sent, and
`builds.user_id → profiles`, `profiles.id → auth.users` and
`build_photos.user_id → auth.users` are all `ON DELETE CASCADE` — the build
goes with the user. `scripts/launch-invites.js --resend <email>` sends a fresh
link and `--release <email>` undoes an unclaimed invite safely; both are
actions on the `launch-invite` function. `claude/operations.md`, "The invite
trap", has the table. `scripts/launch-invite.test.mjs` runs every branch
against a fake that implements the cascade — run it before deploying the
function (it is not a build check: it needs Node 22.13).

**A reset link signs the person in, so the sign-in page must hold them.**
`gunforma-signin.html` tells a recovery arrival from any other signed-in visit
by `type=recovery` in the URL hash (and, second, by the client's
`PASSWORD_RECOVERY` event), and shows a "choose a new password" form instead
of redirecting. Before that form existed the page redirected like any sign-in:
the reset email's link worked, no password was ever chosen, and nothing
failed. The hash is read in an inline script placed BEFORE
`js/supabase-client.js`, because creating the client consumes the hash. With
supabase-js 2.117.2 a later read still sees it, so the order is a precaution
against an unpinned CDN library, not a measured failure.

Two things inside those templates are load-bearing and look like decoration:

- The logo is `assets/email-logo.png`, which **bakes the `#0e0f11` background
  into the image**. `assets/gunforma-logo.png` is light-on-transparent — its
  "GUN" half is cream `#f2efe8` — and vanishes on a white panel. Do not
  substitute it, and do not regenerate it at a different size.
- The hidden `<div>` on line 1 of each template is the **preheader**: the grey
  preview text beside the subject in an inbox list. It must EXTEND the subject,
  never repeat it. The trailing run of `&zwnj;&nbsp;` fills the client's preview
  buffer so Gmail stops scraping the logo alt text and headline in behind it.

**Sending and receiving are separate systems and fail independently.** Outbound
is Resend as `build@gunforma.com`, which sends whether or not anything receives
there. Inbound is Cloudflare Email Routing, which routes **per address** and
drops mail to any address with no rule. `contact@gunforma.com` is published six
times across `privacy-policy.html`, `terms-of-service.html` and
`gunforma-legal.html` and had no routing rule at all until 2026-09-30 — every
message ever sent to it was discarded, with nothing anywhere reporting a
failure. A catch-all is now enabled. There is no dashboard that says "0 emails
received"; the only way this surfaces is someone asking why you never replied.

## Editing a build after it is submitted

**One editor: `gunforma-post-build.html?id=<uuid>&mode=edit`.** Who it lets
in, and what they may change, by status:

| status | its owner | an admin, in this editor | an admin, from the review queue |
|---|---|---|---|
| draft | everything | only if the build has no owner | — |
| **pending** | **everything; it stays pending** | only if the build has no owner | correct, add and remove parts |
| rejected | everything; saving resubmits it | only if the build has no owner | — |
| approved | name, description, activity | only if the build has no owner — then everything, and it stays live | correct, add and remove parts |

**Pending was closed until 2026-10, and only by the page.** The profile card
was a dead `<div>` and the editor refused the build, so the one build a
builder most wants to fix — the one submitted a minute ago with a part
missing — could only be deleted and posted again. RLS allowed the edit all
along (`Owners can edit their own builds` has no status clause, and the
`build_photos` owner policies name `draft` and `pending`).

**An admin edits a build only when nobody owns it** (`user_id is null`):
posted from `gunforma-admin-post.html` and not claimed yet. Those had no
editor at all — the queue's per-part "Edit" writes a *correction*, and Undo
only moves a build back to pending. The queue links to the editor for them
("Edit build →"). The save sends **no `status`**, so a live build stays live
and a pending one stays pending, and it filters on `user_id is null`.

**An admin is deliberately not let into the editor for a build that has an
owner.** A rewrite from the editor would leave no record. The tool for an
owned build is the review queue's per-part **Edit / Remove / + Add a part**
(see **A reviewer's part changes** below): parts only, each change logged in
`edit_history` and shown to the builder. Name and description stay the
builder's, and so do the photos with two exceptions: the queue can **+ Add
a photo** (below the photo grid) for the builder who sends one in after
posting, and it can **reorder** them (◀ / Make hero / ▶ under each gallery
thumbnail). Removing or replacing a photo on a live build is still **Undo**
(back to pending), they edit it, approve it again.

**+ Add a photo** (2026-10) is `PhotoUploader.uploadOne()` from the queue:
the same validate → redact → normalize → upload pipeline as the two posting
pages, by construction — `uploadOne()` and the slots' `processFile()` call
the same three functions, so do not give the queue a copy of any of them.
No migration carried it: "Admins can add photos to any build" (INSERT,
`is_admin()`) already admits the row, `trg_enforce_build_photo_limit`
refuses a fifth photo (the button hides at four so that refusal is a
backstop), and the storage object goes under the **admin's** uid because
`build_photos_owner_insert` requires the first path segment to be
`auth.uid()`. The row's `user_id` is the build's **owner**, so they can
delete it like any of their photos (after an Undo, on a live build); on an
unowned build it is the admin's id, the placeholder launch-invite moves to
the builder with the rest. `ensureUnchanged()` runs twice — before the
redact modal and again right before the insert — and a refusal discards the
uploaded pair (`PhotoUploader.removeUploaded()`). Deliberately **not**
logged to `edit_history` and no notification: the builder asked for the
photo, and `notify_build_changes()` would need a new kind, the build page a
renderer, `PartIds.changeText()` a sentence. If adds start happening that a
builder did not ask for, that logging is the next change.

**Reorder / Make hero** (2026-10) is the companion: ◀ / ▶ swaps a gallery
photo with its neighbour, Make hero swaps it with the hero. Order
everywhere — the build page, the home cards, the OG image, the queue — is
"hero first, then the rest by position", so the write is just those two
columns: the build's photos are renumbered 1..n in the new order with
`is_hero` on the first, one UPDATE per row that changed (≤4), which also
normalises any legacy duplicate positions. **Demotions are written before
the promotion**, because `build_photos_one_hero_per_build` is a unique
partial index — one `is_hero` per build — and promote-first is refused
with a unique violation mid-sequence. That is exactly how this shipped
broken on its first preview: the index was invisible to a `pg_constraint`
dump, because a standalone unique index lives only in `pg_indexes` — check
both before declaring what a table enforces. "Admins can edit any build
photo" (UPDATE, `is_admin()`) admits it and the path-tampering trigger
guards other columns, so again no migration. A failure partway can leave a
half-applied order — at worst briefly no hero, never two; every reader
falls back deterministically, the error path reloads and says so, and one
more click finishes. Because the queue
now writes order, `reviewSignature()` includes `position`, so a builder
re-ordering a pending build under an open review trips `ensureUnchanged()`
like any other photo change. Same logging stance as the add: arrangement,
not content, so no `edit_history` entry and no notification.

### A build in review has two writers

That is the reason pending was closed. It is handled where each write
happens, on both sides, and none of it is a lock:

**The owner's save is conditional on `updated_at`.** It is read when the
build loads and sent as a filter; the UPDATE asks for its row back, and a
save that matches nothing is reported, not toasted as "saved". Without it,
an owner who opened the form before a reviewer re-linked a part would put
the old list back over the link. The stamp is refreshed from every save,
because "Save as draft" does not leave the page.

**Every reviewer write goes through `ensureUnchanged()`** in
`gunforma-admin-queue.html` first — Approve, Reject, Save correction and
Link to existing part. It re-reads the build and compares it with
`REVIEWED[id]`: `reviewSignature()` (words, pistol, parts, and photos by id)
of the build **as the reviewer was last shown it**. A mismatch reloads the
queue, says so, and writes nothing. Approve, Reject and Save correction are
then also conditional on the `updated_at` that re-read returned, with a row
count.

Three things about that are easy to undo by accident:

- **It compares with `REVIEWED`, not with `BUILDS`.** `loadBuilds()` runs
  after every action on the page and silently swaps fresh rows into
  `BUILDS`. Compared with that, "save a correction, then approve" would
  publish whatever the builder changed in between — fresh against fresh.
  `REVIEWED` moves only in `selectBuild()`, in `ensureUnchanged()`'s own
  refusal, and after the reviewer's own link. Do not set it in
  `loadBuilds()`.
- **Photos are compared directly, not through `updated_at`.** A photo row
  can be added or removed without touching `builds`, so the stamp alone
  would miss the one change that most needs a second look.
- **Corrections and links need it more than Approve does.** They are
  WRITTEN against a part by its **index** — the one the reviewer is looking
  at — so against a list the builder has since shortened they land on a
  different part, with no error. (A correction then follows its part by id;
  see **Corrections follow their part** below. Writing it to the right part
  in the first place is this check's job.) "Add to catalog" has the
  same exposure across a page load, so `gunforma-admin-part.html` re-reads
  the part at that index just before Save (`buildPartMoved()`) and stops if
  it is not, key for key, the one the page was opened for.

What is left is the gap between a re-check and its write: milliseconds, and
closed for anything on the `builds` row by the `updated_at` condition. A
photo swapped inside that gap is not caught, and `relink_build_part()` and
`create_product()` take no `updated_at` at all. Closing those properly means
a database-side check, not another client one.

### Corrections follow their part: every part has its own id

**Every element of `parts_snapshot` carries `partId`** — 12 lowercase hex
characters, unique within its build, assigned once and never changed. **A
correction in `builds.edit_history` names its part by that, as `part_id`**,
beside the `part_index` it was written at. One rule decides which part an
entry belongs to, and it lives in **`js/part-ids.js`** (`window.PartIds`),
loaded by the queue, the build page and both builder pages:

- an entry with a `part_id` belongs to the part with that `partId`, **and
  only to it**. If that part was removed, the entry matches nothing — it
  never falls back to whatever now sits at its old position, because that
  fallback IS the bug this replaced;
- an entry with only `part_index` (written before ids) is matched by
  position, as every entry used to be, and the editor still **pins** parts
  0..that index (`PartIds.pinnedThrough()`). None existed when ids shipped;
- anything else (the `resubmit` marker) is not a correction.

**What it replaced.** Corrections used to be matched by position. An owner
who removed an earlier part shifted the list under them, and the build page
laid "name corrected to X" over a different part — no error anywhere; the
harness reproduced exactly that, C wearing B's correction. The editor pinned
every part up to the last corrected one to stop it, which locked a builder
out of removing the very part a reviewer rejected the build for. Now a
removed part takes its corrections with it, and nothing is pinned.

**Where ids come from:**

- `PartIds.ensure(state.parts)` before every save on both builder pages
  (`scripts/part-ids.test.mjs` counts saves against calls). It keeps any
  valid id, re-ids a duplicate, and mutates the page's state so the id stays
  put across later saves without a reload.
- **`trg_assign_part_ids`** (`supabase/migrations_archive/part_ids.sql`), BEFORE INSERT OR
  UPDATE OF `parts_snapshot`, for any writer that sends a part without one —
  the parked Armory, a script, SQL by hand, a tab opened before the deploy.
  It only ever adds an id. **A part that arrives without one but is identical
  to a part already on the row (every other key equal) keeps that part's
  id**, so a page that drops the key does not re-id the list and orphan
  every correction. Each old id is claimed once; an id a part brings itself
  is reserved for it.
- Both re-link paths keep the id without changing: `relink_build_part()` and
  `create_product()` merge into the existing part (`v_part || …`).

**Carry it everywhere a part is copied.** `partId` is in all five snapshot
whitelists (`check-snapshot-fields.mjs`) and both post-build load paths
(`snapshot-roundtrip.test.mjs` has fixtures carrying one). A load path that
drops it re-ids the part on the next save — the trigger's identical-part
rule usually rescues that, but a part that also changed would lose its
corrections, on a page that renders perfectly.

**The database matches by id too.** `contest_build_part(build, index)`
keeps its signature: the page sends the position it rendered, and the
function reads the `partId` there and finds the correction by it.
`relink_build_part()` counts "this part's corrections" the same way, so a
correction left with a stale `part_index` neither blocks the wrong part nor
lets the right one through. `build_part_flags.part_id` records which part
was flagged.

#### The flag never worked

"This looks wrong — flag for review" on a corrected part calls
`contest_build_part()`, which is `SECURITY DEFINER` — but the
`edit_history` guard (`prevent_owner_edit_history_change`) identifies the
caller with `is_admin()`, and the caller is still the visitor. So every
non-admin flag was refused with "Only admins can modify edit_history", the
page said "Something went wrong", and on 2026-10-09 the database held zero
contested entries and zero flag rows. Found by the dry run of
`supabase/migrations_archive/part_ids.sql` (Claude Code, #152), not by anyone using the site.
**The definer context changes whose privileges a statement runs with; it
does not change who `auth.uid()` says the caller is**, so every trigger the
function's writes fire still sees the visitor.

(Since 2026-10 the link is offered only in the builder's own "What Gunforma
changed" list; visitors no longer see corrections at all.)

Fixed in the guard, narrowly: for anyone who is not an admin or a trusted
backend, the one change allowed to `edit_history` is marking existing
entries `contested` on a build that is live and stays live — same entries,
same order, every other key equal. Adding, removing, rewriting, reordering
and un-contesting are still refused (eleven cases, in the PR). The service
role and a direct session now pass by name, which closes the item logged
under **Pending build parts**. The page tells a signed-out visitor to sign
in, and decides what the toast says by reading the row back — the RPC
returns nothing either way, and "nothing came back" is what the broken
version returned too.

Still addressed by **index**, deliberately: the queue's "Link to existing
part" and add-a-part's re-link. They act on the list the admin is looking
at and are guarded by `ensureUnchanged()` / `buildPartMoved()` above; an id
would not make them safer, and changing `create_product()`'s signature
would.

Not done, logged: `create_product()`'s re-link still does not refuse a part
that carries corrections (`relink_build_part()` does); with ids, such a
correction would show over the linked part, as before.

### A reviewer's part changes, and who sees them

Since 2026-10 the review queue can **correct, add and remove parts on a
pending or a live build, whoever owns it** — for the builder who could not
enter a part properly, and for the live build where a commenter points out
the wrong model. It is meant to be occasional; the queue says so beside
every action ("the builder is notified and sees every change").

**Every change is written INTO `parts_snapshot`, and logged.** The log is
`builds.edit_history`, append-only:

| change | entry |
|---|---|
| correction | `{ part_id, part_index, field, from_value, to_value, edited_by, edited_at, status, reason? }` |
| added part | `{ kind: 'part_added', part: {partId, category, brand, name, …}, edited_by, edited_at, status, reason? }` |
| removed part | `{ kind: 'part_removed', part: {…}, … }` |

Corrections used to live *only* in the log: the queue laid each `to_value`
over the part, the public page never did, so a corrected build went on
showing the wrong name to every visitor and to Google. Nothing lays anything
over a part now — the stored row is the part, and the log is a record.
`supabase/migrations_archive/admin_part_changes.sql` (applied 2026-10-13 as `20261013033628`)
wrote the one correction that existed then into its build.

**Added and removed parts carry their part under `part`, never a top-level
`part_id`.** They are not corrections. Everything that matches corrections
to parts — `PartIds.isCorrection()`, `contest_build_part()`,
`relink_build_part()`'s "this part has corrections" refusal, the editor's
pin — would otherwise read "added by a reviewer" as "corrected", and refuse
to link the very part a reviewer just added. `PartIds.changes()` is the list
of a reviewer's changes (both kinds), `PartIds.changeText()` the sentence
for one; the queue and the build page both use them.

**Catalog parts:** brand and name are read-only in the queue's Edit — they
are the product the row links to. The fix for a wrong catalog part is
Remove, then + Add a part. A part with corrections still cannot be linked
("Link to existing part"; `relink_build_part()` refuses it); Remove + Add is
the way round that too.

**+ Add a part** offers the builder's own sections, grouped and ordered
(`js/build-categories.js`), and the builder's own catalog query: live,
not discontinued, fits the build's pistol. A section with no catalog
(Magazines, Holsters, Tactical Knife) or a part the catalog lacks is typed —
pending, like a part a builder types, so Add to catalog / Link still apply.
The row is built by `snapshotRow()`, which is on
`check-snapshot-fields.mjs`'s list.

All three go through `writeParts()`: `ensureUnchanged()` first, then one
UPDATE of `parts_snapshot`, `edit_history` and `tier`, conditional on status
and `updated_at`, counted, then `markReviewed()` from the row the UPDATE
returned (not from the reload — a builder edit landing in between must still
trip the next check). There is no database function: RLS already lets an
admin update any build, and `restrict_owner_edits_on_approved_build()`
admits admins.

**Who sees the log: the builder and admins.** The public build page shows
the parts and nothing else — no "corrected" badge, no before/after (there
used to be one on every corrected part, for everyone). The owner, signed in,
sees **"What Gunforma changed"** above the parts, newest first, with the
reviewer's note, a send-back link on corrections (`contest_build_part()`,
live builds only) and an email address. **This is what the page shows, not
access control:** `edit_history` is a column of a public row and readable
through the API. Hiding the column is a separate change (a column revoke
plus a function the owner reads it through), logged.

**The builder is told once, by the database.** `trg_zz_notify_build_changes`
(BEFORE UPDATE, named to run after every guard and after
`stamp_build_review`; `supabase/migrations_archive/admin_part_changes.sql`, applied 2026-10-13
as `20261013033628`, after #163 was live) keeps `builds.changes_notified_count` — how many log
entries the builder has been told about, a **position** because `edited_at`
is the reviewer's browser clock. On a live build with entries past it, it
writes ONE `kind = 'changes'` notification listing them and moves the
counter. While the build is in review it holds them, so they arrive with the
approval. Nobody owns the build, or the reviewer owns it: the counter moves,
nobody is told. Only an admin or a trusted backend moves the counter. No
email yet — the row is stamped `email_sent_at` at insert so a sender added
later starts from new rows; see the file's header.

### Only a reviewer can approve or reject

**The database enforces the review queue; the pages do not have to.**
`trg_restrict_build_status` on `builds` (BEFORE INSERT OR UPDATE,
`supabase/migrations_archive/restrict_build_status_to_reviewers.sql`, applied 2026-10-06 as
`20261006235015`): a caller who is not an admin and not a trusted backend
may insert a build only as `draft` or `pending`, and may change a status
only *to* `draft` or `pending`. Writing `approved` or `rejected` is refused
with `42501` and a sentence a person can read.

Before it, any signed-in user could `update builds set status = 'approved'`
on their own build, or insert one already approved. The owner policies check
`auth.uid() = user_id` and nothing else, and `status` is a column owners
must be able to write (draft → pending is how a build is submitted) — RLS
says which rows, never which values. The older guard,
`restrict_owner_edits_on_approved_build`, only looks at builds that are
*already* live, so it said nothing about how one becomes live. Nothing on
the site did this; the anon key is public and the browser console is one
line away. Checked before closing it: it had never been used.

Who passes: `is_admin()` (the queue's approve / reject / undo, and
`gunforma-admin-post.html`, which inserts `approved`) and
`is_trusted_backend()` (a service-role request, or a session with no request
context — the SQL editor, a migration). **A new server-side path that sets a
build's status must run as one of those**, or it is refused exactly like a
stranger; that is the "service_role bypasses RLS, not triggers" trap above,
and here the service role is let through by name.

**Do not drop it to make something work.** The rollback file reopens the
hole. If the guard refuses a caller it should admit, admit that caller in
the function.

The file's header has the measurement, and its footer the seventeen-case
dry run and the same seventeen re-run against the applied guard.

## Replacing the builder's contents: identity, and asking first

**Any action that REPLACES the builder's contents, or CHANGES which row it
writes to, must do two things:**

- **(a) clear or deliberately adopt the identity** — `STATE.buildId`,
  `STATE.buildName`, `nameTouched`, `savedSignature`, and the `?build=`
  query param. Not one of them: all five. They are what decides whether the
  next save INSERTs a new row or UPDATEs an existing one, and which one.
- **(b) ask before discarding unsaved work — BEFORE mutating anything,
  never after.** Put the prompt after the cheap validity checks so it never
  asks and then fails, and before the first assignment so declining leaves
  state byte-identical.

**Why this needs writing down: a wrong-row UPDATE is silent.** It returns no
error and touches no guard. `.eq('status', 'draft')` does not save you — it
passes, because the row it is about to corrupt really is a draft. The only
symptom `remixGuide()` produced was a header showing one build's name over
another build's parts, and nobody was looking at that.

Three instances turned up in one session, and the third is the corollary:
**after the mutation, show what happened.** The picker re-rendered a grid of
forty cards with no visible confirmation that the add had landed
(`#81`/`#83`) — no wrong row, no lost work, but the same class of silence.

### The audit, and why "keeps buildId" is not the test

Every wholesale `STATE.parts` reassignment in `gunforma-armory.html`:

| function | identity handling | verdict |
|---|---|---|
| `resetBuilderState()` | clears buildId, buildName, nameTouched, savedSignature; caller scrubs the URL | correct — a new build |
| `loadBuildById()` | sets buildId + buildName from the row, `nameTouched = false`, `markClean()` | correct — deliberately **adopts** an identity |
| `selectPlatform()` | **keeps** buildId | correct — see below |
| `removePartByRefId()` / `removePartByUid()` | single-part filters | not identity-changing |
| `remixGuide()` | none at all | **the bug** |

`selectPlatform()` and `remixGuide()` both kept `buildId`, and one was right.
Changing the pistol **is** an edit of the draft you have open, so its save
belongs on that row. A remix is a **different build**, so its save does not —
and leaving `buildId` set made "Remix" overwrite whatever draft happened to
be open, replacing its `parts_snapshot` *and* its `platform_id`.

So the rule is about **intent**, not a mechanical "does it clear buildId".
Ask: *after this action, is the thing on screen the same build the user was
editing?* If yes, keep the identity. If no, clear it. Either way, decide on
purpose and say which in a comment — the two cases look identical in a diff.

### Only ask when something is actually lost

Both halves matter. `selectPlatform()` silently dropped every catalog part on
a pistol switch; it now confirms — but **only when the count is non-zero**,
and it names it: *"Switching to SIG P320 will remove 3 parts that don't fit
it."* The pistol row is two buttons side by side, so an unconditional confirm
would fire on nearly every click and train people to dismiss it, at which
point it protects nothing.

**Do not reach for `confirmDiscardIfDirty()` here.** Its condition is "the
build is dirty", and that is not the same question. A freshly loaded,
perfectly clean draft still loses every catalog part to a platform switch,
and `isDirty()` is false for it — so the dirty check waves through exactly
the case where *saved* work is on the line. Key the prompt to what would
actually be destroyed.

## The Armory: the shipped phase-1 builder

**Rebuilt again 2026-11-11** (Alex's 2026-11-10/11 sign-off — the phase-1
ship doc): the picking flow is now **start → model → build list → part
pages**, all inside `gunforma-armory.html`'s Build tab, routed by hash
(`#start`, `#model`, `#build`, `#part-<category>`). What changed and what
holds:

- **"What are you starting with?"** is one card per P365 model in `guns`
  (facts from the row's own columns; blurb from `guns.armory_blurb`, which
  arrives with `supabase/migrations/*_armory_reference.sql` and is absent
  tolerated) plus **Just the FCU** (`STATE.gunMode` `'model' | 'fcu'`). A
  factory model fills its **stock grip, slide and barrel** into the build
  list as rows (text, never `parts_snapshot` entries), each tagged against
  the picks; FCU starts empty and says to start with the grip module.
- **`js/armory-fit.js` is the ONE verdict module** — the build list, the
  part pages and (PR 2) the product page's "Fits your build" line all judge
  through it, over a context the page builds (`buildCtx()`). Slide↔grip
  DELEGATES to `js/slide-fit.js` (never a copy); the rest is the
  compatibility rules plus the new checks: magazines through
  `magazine_housing_fit` (a FUSE **model** asks the `fuse` rows even though
  `guns.housing_class` says `xmacro`; an aftermarket grip is unconfirmed,
  "check with the grip maker"), magwells against the picked grip or the
  stock grip's OEM product (`gun_stock_parts`, same migration), recoil
  springs by `slide_length_in`, optics on a STOCK slide through
  `gun_optic_cuts` → `optic_cut_footprints` → `optic_specs.footprint_id`
  (an aftermarket slide has no cut in the data: no tag, a stated gap).
  `scripts/armory-fit.test.mjs` pins the verdicts.
- **The fit bar** (Must fix / Works, with a catch / Heads up) reports
  stock-vs-picked conflicts — the stock barrel in a ported slide is the
  worked case — and needs_comp/unconfirmed pairings; picked-vs-picked
  conflicts are still prevented (`availableFor`) or reconciled away.
- **Part pages** (`#part-<cat>`): facets/search/sort/compare(≤3) over
  `partCardHtml` cards; wont_fit is hidden behind "Show them with the
  reason", never silently. Cards link to `/parts/` pages, price by the
  fresh in-stock hero (`js/affiliate.js`, loaded lazily per category) else
  the `optionHeadline` MSRP. The "♡ Saved" filter lives here now.
- **The build in progress persists** in localStorage `gf-armory-build-v2`
  and restores on every plain visit (the ship doc overrode #241's
  always-blank rule for identity-LESS builds). An identity still lives
  only in `?edit=` + `gf-armory-picks-v1`, so a plain visit can never land
  in edit mode. The beforeunload prompt and the sign-in resume stash are
  gone — nothing is lost to a reload.
- **`?add=<product id>[&variant=<id>]`** (the product pages' Add to build,
  PR 2): into the build in progress, or held as `STATE.pending` while the
  model step asks first. Cleared from the URL once handled.
- **Share and Save are two buttons** (Alex, 2026-11-11 — the prototype's
  split). The side card stacks **Share** (primary) over **Save**, with one
  line under them: "Share gets you a link, no account needed. Save keeps
  it in your account."; the phone bottom bar carries both (Save, then
  Share). **Share** saves — the anonymous RPCs signed out, the account
  signed in, so a signed-in reader never holds a link that isn't in My
  builds — and opens a **panel on the build page**: the `/l/` link +
  Copy, Copy for Reddit / Plain text tabs whose export is
  `ArmoryShare.exportText` (the ONE copy of the format, `js/armory-share.js`,
  loaded by the page; lowest price default, MSRP labelled MSRP as
  fallback), the "Don't lose it" save box until the build is in an
  account, and "Open the share page ›". No redirect to `/l/` — the panel
  is the landing — and the save writes `?edit=community:<id>` so a reload
  keeps the build. **Save** signed out opens the sign-up/sign-in modal
  ("your picks stay right here while you sign in"; the build rides
  BUILD_KEY, and `gf-armory-save-v1` in sessionStorage finishes the save
  once, signed in, on the way back); signed in it saves straight to the
  account — **claiming** a token-held anonymous row first
  (`claim_armory_build`, same link, token spent), never a direct UPDATE
  RLS matches to nothing — then toasts "Saved to your account. Find it
  under My builds." and the button reads "Saved to My builds ✓" while
  clean. The anonymous caps read as "Sharing is busy right now. Sign in
  to save your build." with a sign-in link, never the raw error. The
  share-links migration (`20261111120000`) **is applied** (2026-11-11);
  the code still tolerates its absence, and would fall back to the old
  Save & share (sign-in prompt signed out, save-and-copy-link signed
  in). A Gunforma
  guide draft keeps the one-button save (no `/l/` page to share). **The
  edit token never reaches a URL** — it lives in `TOKENS_KEY`
  localStorage and travels only as an RPC's `p_edit_token` — so a pasted
  `?edit=community:<id>` (what the address bar shows right after a Share)
  carries no rights: `openForEdit` sends whoever lacks the token (and, on
  an owned row, isn't the owner) to the build's `/l/` page, where Edit
  offers a copy; without a `share_id` the old toasts stand. The
  database enforces the same boundary underneath (the RPCs demand the
  token; a stranger's UPDATE matches no row).
- **The P320 (2026-12-10, prompt rev 5)**: its tile opens off the apex
  only (`p320Open()` → `!isApexHost()`; make it return true to open it to
  everyone), with a model step over `P320_MODELS` (the five worked guns)
  plus Just the FCU. On a P320 build optics and lights cross the platform
  filter (`inPlatform()`) and are judged instead — optics by the picked
  slide variant's `optic_cut`, else the gun's `gun_optic_cuts`; lights by
  the picked grip's `grip_rail_type`, else the gun's `light_compatibility`
  rows — and a slide fits when it is at least the grip class's
  `min_slide_length_in` (`v_slide_frame_fit`'s rule). All of it is in
  `js/armory-fit.js` behind `isP320()`; the P365 never reaches it. The `/l/`
  page reads the same rows; the product page's "Fits your build" line says
  nothing for a P320 build yet. Grip modules on a P320 build are any P320
  grip the build's slide fits (`gripOffered()`, the same rule: the picked
  slide's length, else the stock slide's) — not only the gun's own size
  (Alex, 2026-12-10). The parts catalog still uses `FrameFit` for the P320.
- **Unchanged**: the save plan (`savePlan` to `gun_guides` / `guides`),
  `?edit=` drafts/Publish/Unpublish (#230), `?from=` (#233), the
  Build | My builds | Saved parts tabs (#239), hearts (#240), discontinued
  toggling, redirect-row filtering. `scripts/guide-editor.test.mjs` still
  pins all of it, updated for the new flow.

**The earlier rebuild, 2026-10-27** (Alex's call): `gunforma-armory.html`
became **pick-and-save only** — platform → model → one part per catalog
category, filtered live by PARTS_BUILDER_COMPATIBILITY_LOGIC.md
(barrel↔slide length + `barrel_slide_requirements`, `threaded_barrel_ok`,
the comp rules, `FrameFit` for grips, `magwell_frame_requirements`). Saving writes a row to
**`gun_guides`** (`supabase/migrations/20261027120000_gun_guides.sql`), shown
by the Armory's **My builds** tab and the profile's **Armory builds** tab
(see **The Armory's tabs** below) and on its own page — `/gg/` then,
`/l/<share_id>` since #246.
**`build-templates.html`** lists the curated `guides` rows only (so
that table has TWO readers — the old "only `from('guides')` query" claim
is dead). The old page's drafts list, remix, favourites sort,
`?prefill=`/`?build=` handling and post-build handoff are **gone on purpose**;
posting a real build is still only `gunforma-post-build.html`, and the
`ARMORY_POST_KEY` handshake there is untouched. The Armory no longer reads or
writes `builds.parts_snapshot` at all, which is why it is out of
`check-snapshot-fields.mjs`. Both pages tolerate a missing `gun_guides` table
(save says "isn't switched on yet", the gallery shows a coming-online empty
state), so the **code deploys before the migration**, per the house rule.

**The Armory got its nav link on 2026-10-29** (Alex's explicit request —
the "Armory becomes a permanent header link" PR): every nav copy now
carries it after Parts Catalog, desktop and hamburger, guarded by
`scripts/check-nav.mjs`. **And on 2026-10-30 it launched for search**: the
noindex is gone from `gunforma-armory.html`, the page is in `sitemap.mjs`'s
`STATIC_PATHS`, and its path is out of `RETIRED` in `check-sitemap.mjs`, so
the baseline guard covers it again. **Gun Guides launched 2026-10-31**
(Alex's go, the guides launch plan): the noindex is gone from
`build-templates.html`, the page is in `sitemap.mjs`'s `STATIC_PATHS`
(it was never in the pinned baseline, so no `RETIRED` entry to clear), and
**"Guides" replaced "Home" on the nav bar** — the logo already links home —
in every copy, desktop and hamburger, guarded by `check-nav.mjs`. The other
entry points in the launch plan (Armory "Start from a guide", per-hub guide
links, a homepage guide row) are separate PRs, not shipped with the launch.

**The Armory is also the guide editor** (2026-10-30, Alex's call — no
separate admin form; it already has the picker, the photos and every fit
rule):

- **Two tables, one save.** A signed-in reader saves a community guide
  (`gun_guides`). An admin's save step adds **Save to: Community / Gunforma
  guide**; a Gunforma guide goes to **`guides`** with a **theme** and a
  **Published** switch. Themes are rows in **`guide_themes`** (the CHECK
  over four literals is gone; `guides.category` is a foreign key to it), and
  "New theme…" in the save step inserts one — admins only.
- **Edit on every card, for who may use it** — on Gun Guides, admins on
  every card and nobody else (`canEdit()` in the gallery); a reader's own
  Armory builds open from the Armory's My builds tab and the profile. Both open
  `gunforma-armory.html?edit=<curated|community>:<uuid>`,
  which ADOPTS the row: `STATE.target`, `savedId`, `ownerId` and the theme
  settings are the build's identity, set together on open and cleared
  together by "Start a new build" (see **Replacing the builder's
  contents**). Save then updates in place from any device, which also ended
  the old same-browser limit on "Update your Gun Guide". Opening asks before
  replacing a build in progress; parts the Armory cannot bring back (not in
  the live catalog for that pistol, a second part in one category, a pair
  that no longer fits) are listed in the sidebar, never silently dropped.
- **An admin's edit of a community guide keeps its owner**: an UPDATE never
  sends `user_id`. **And an update that matches no row never becomes an
  INSERT** on someone else's guide or a Gunforma guide — that would leave
  the original untouched and add a copy. Only a reader's own community
  guide, deleted from another tab, is made again on save, as before.
- **Delete** sits beside Edit, behind a confirm, and counts only when a row
  comes back (an RLS-refused delete matches nothing and says nothing).
- **The database decides, not the page**:
  `supabase/migrations/20261030200231_guides_admin_writes.sql` — admin-only
  insert / update / delete on `guides` and a read of unpublished rows, all
  through `is_admin()` and scoped `TO authenticated` (anon cannot execute
  it, and a public-role policy calling it would break every anonymous read);
  admin update / delete on `gun_guides` beside the owner policies; the
  grants on `guides` reset to SELECT for anon and authenticated plus the
  writes the admin policies use. Its PR carries a 23-case rolled-back dry
  run (admin, a signed-in reader, anon). The pages read `guide_themes` to
  tell whether it is applied, and until then an admin-only save or delete
  says it isn't switched on yet instead of sending a write RLS would refuse.
  `scripts/guide-editor.test.mjs` pins what each page sends.
- An admin's **Gunforma guides tab is two sections, Drafts and
  Published**; every Gunforma guide card names its theme.

**Drafts and published** (Alex, 2026-11-01). Two things shipped wrong in
the editor above, and both looked fine in a browser:

- **"Build yours in the Armory" opened the last guide an admin had edited,
  in edit mode.** The identity lived in the localStorage draft, and every
  plain visit restored it — so the next thing typed into a "new" build was
  one Save away from rewriting a live guide. **The identity is now adopted
  only through `?edit=`**: the URL carries it while a saved guide is open
  (set on open and after each save, cleared by "Start a new build"), and a
  plain visit never restores an identity — see **A plain visit never
  opens edit mode** below.
- **A published guide was edited in place**, so every save was public at
  once. **Now a published Gunforma guide is never a save target.** Edit on
  one ("Edit as draft" on its card) opens a **draft**: a separate
  unpublished `guides` row whose `draft_of` names the live guide
  (`supabase/migrations/20261101120000_guide_drafts.sql` — one draft per
  live guide, a draft is always unpublished). Reopening finds the same
  draft. **Publishing a draft of a live guide copies it onto the live row**
  (same id) and deletes the draft; publishing a plain draft flips
  `is_published`. Either way the Armory then lets go of the build — a
  published guide is locked. **Every update to a Gunforma guide carries
  `.eq('is_published', false)`**, so a stale identity matches no row
  instead of writing to a live guide. **Unpublish** on a live card moves it
  to Drafts. New Gunforma guides start unpublished. Before the migration
  both pages probe for `draft_of` and the draft's link to its live guide
  lives in the editing browser only. Community guides (`gun_guides`) have
  no publish state and are unchanged.

**A plain visit never opens edit mode** (phase 1's revision of #241's
"blank builder" rule, 2026-11-11). #241 made every plain visit blank
because the stored draft used to carry an admin's edit IDENTITY back, one
Save from rewriting a live guide. Phase 1 keeps the half that mattered
and drops the half that lost work. `openOnLoad()` now decides:

- **`?edit=` and `?from=` load what they name**; `?edit=` still keeps an
  open guide's unsaved changes across a reload.
- **A plain visit restores the build in progress** — the identity-LESS
  build in localStorage `gf-armory-build-v2` (`BUILD_KEY`), written as it
  changes. A blob that somehow carries an identity, or an old pre-rebuild
  `gf-armory-picks-v1` new-build blob, is dropped, never restored.
- **An identity lives only in `?edit=` plus `gf-armory-picks-v1`**
  (`DRAFT_KEY`, a draft with a `savedId` or `draftOf`), so a plain visit
  can never land in edit mode.
- **The sign-in round trip loses nothing by construction**: the build
  rides `BUILD_KEY` like any visit, and `gf-armory-save-v1` in
  sessionStorage (one-shot, cleared on read) finishes a pending Save
  once the reader is back signed in. The old `gf-armory-resume-v1`
  stash (`stashForSignIn()`) and the `beforeunload` "Leave site?" prompt
  are **gone** — nothing is lost to a reload, so there is nothing to ask
  about. The Armory's Sign in links still carry
  `?next=gunforma-armory.html` (see **Where sign-in sends the reader**),
  which only says where to land.
- `scripts/guide-editor.test.mjs` pins all of it: the build carrying
  over between visits and through sign-in, a forged identity blob and an
  old v1 blob dropped, an edit draft kept for its `?edit=` and only
  there, and `?edit=` keeping a reload's unsaved changes.

**History — why the old Armory was parked** (kept because the reasoning still
binds the rebuild): the pre-rebuild page worked — `#83`–`#86` fixed its
picker, save, remix and photos — but it was the wrong object. It produced
*draft builds*,
which is what `gunforma-post-build.html` already owns — "a saved parts list"
and "a posted build" were the same row and should not be. The rebuild is that
distinct object: the loadouts-spec concept, shipped under the name **Gun
Guides** (`gun_guides` table, not `loadouts` — Alex's naming, 2026-10-27).

**`claude/loadouts-spec.md` remains the canonical spec for what is still
unbuilt — now only title moderation's report button** (§7.5; the table
already carries `is_removed`, and the `/l/` pages stay noindex until it
ships). The collage (§5, `guide-og.mjs`) and the share-route family
(`/l/<share_id>`, #246) are built.
Its §9 renderer warning is honoured: the rebuilt page renders the CHOSEN
variant's photo, with `variant-swatch.js` when it has none, never the default
variant's photo as a stand-in.

**What went with the park, and where it stands after the rebuild:**

- The **four published guides** — Sig P365 Concealed Carry / Home Defense /
  Range & Competition / Duty — went dark with the park; they are **back**, on
  `build-templates.html`'s "Gunforma guides" tab. The rows and table were
  never touched.
- **Add to Armory build** on the parts-catalog detail panel stays removed.
- The profile's **parts-only-draft** route (`routeForBuild()`) stays removed;
  every draft goes to post-build's edit mode. `isPartsOnlyDraft()` is still
  kept, uncalled. Old Armory draft builds stay as draft builds (loadouts-spec
  §4: not worth migrating).
- The old Armory's `?prefill=` / `?build=` handling did NOT survive the
  rebuild — the rebuilt page has no builds read at all. Post-build's
  `ARMORY_POST_KEY` handshake is intact but currently has no sender.
- `/gunforma-armory.html` stays in `ALLOWED_NEXT` (`js/safe-next.js`),
  and `/l/<share_id>` joined it with #246. Share needs no account;
  Save's sign-in links carry `?next=gunforma-armory.html`, and the build
  in progress survives the round trip in `BUILD_KEY` (see **A plain
  visit never opens edit mode**).

**The Armory's tabs (Alex, 2026-11-02).** Under the title, Gun Guides'
tab bar: **Build | My builds (N) | Saved parts (N)**. Build is the builder
and the default. Each tab is a link to its own hash — `#build` (or none),
`#my-builds`, `#saved-parts` — so the profile and toasts link straight to
one and Back/Forward and reload keep it; `setEditParam()` keeps the hash
when it writes `?edit=`. Counts show only when signed in; signed out both
tabs say "Sign in to see your saved builds / parts" with a button, and
before the session is read they say "Loading…", never a sign-in flash.
Both are full-width grids of the Gun Guides card (`.ab-grid` / `.ab-card`
in `js/armory-builds.js`, Gun Guides' values under its own prefix), one
per row at phone width.

- **My builds** are the reader's own `gun_guides` rows (`user_id` =
  them, newest first), drawn by **`js/armory-builds.js`** — the one read
  and card, shared with the profile's **Armory builds** tab so the two
  lists cannot drift: the first five parts as photo tiles in build order
  and a "+N" (the saved option's photo, else its swatch), model, title
  (linking the build's `/l/` page — `/gg/` until the share-links
  migration, through a tolerant side read), today's total from
  `js/build-total.js` and the part
  count. Empty: "No saved builds yet. Build one →" (to `#build`). Actions:
  **Open** (`?edit=community:<id>#build`; in the page it runs
  `openForEdit(…, { inPage: true })`, which asks about the build ON SCREEN
  and leaves it, its identity, its `?edit=` and the tab untouched on a
  "no", and lands on the Build tab with the build loaded on a yes), **Share** (copies the
  `/l/` URL; not on a build an admin took down) and **Delete** (confirm,
  done only when a row comes back). Deleting the build that is open keeps
  its parts and drops its identity, so the next save is a new row rather
  than a quiet re-make of the deleted one. The profile tab offers Open and
  Share only.
- **Saved parts** are the reader's `part_favorites` rows, each with its
  ♥ (tap to remove — see **The heart** below).
  Empty: "Heart parts in the Parts Catalog to save them here →".
  "Add to build" puts one in the build on screen — then lands on the Build
  tab, scrolled to that part's slot — only when the pickers would offer it (`availableFor()` and the same fit tags), and otherwise is
  disabled with the reason ("Doesn't fit with <the pick it clashes
  with>.", "Not a <pistol> part.", a tag's reason). Adding is not
  replacing the builder's contents: target, `savedId`, `ownerId` and the
  title are untouched.
- **Names.** A reader's saved build is an **"Armory build"** everywhere a
  reader sees it — the side card's buttons ("Share" / "Save", below),
  "Update your Armory build →" / "Saved to My builds ✓", the edit banner,
  the share card's band and the `/l/` page. `STATE.target`, `?edit=` and
  `x-guide-share` keep `community`: identifiers, not copy. **Gun Guides
  shows Gunforma guides only** — the Community builds tab is gone, and the
  gallery never reads `gun_guides`; an admin edits or deletes a reader's
  build from its `?edit=community:` link, not from a gallery card.
  `scripts/guide-editor.test.mjs` pins all of it.

**The heart: one module, two pages that write (Alex, 2026-11-02).**
`part_favorites` is a standalone watchlist that will back price-drop
emails. It used to be written only by the Parts Catalog's heart; since
2026-11-02 **the Armory hearts parts too**, and both pages do it through
**`js/favorites.js`** (`window.Favorites`, a plain `<script>` global like
`js/affiliate.js`; `check-script-order.mjs` holds the tag) — the read, the
write, the button's markup and styles, and its painting live there once.
Do not give a third page its own copy; add the tag and `Favorites.init()`.

- **A write is done only when a row comes back.** Insert and delete both
  ask for `product_id` back; no row (an RLS refusal matches nothing and
  says nothing), an error or a throw flips the heart back and toasts
  "Couldn't save — try again". One write per part at a time — a second
  click while one is saving does nothing. The catalog's heart used to
  count "no error" as saved; that is the one thing about it that changed.
- **Signed out**, a heart shows outline and a click writes nothing: "Sign in
  to save parts", linking the page's `signInHref`. On the Armory the
  build in progress survives the round trip anyway — `BUILD_KEY`
  persists across visits (see **A plain visit never opens edit mode**).
- **The heart never does anything but heart.** Its click stops at the
  button (`stopPropagation` + `preventDefault`), so it cannot open the
  catalog's detail panel or pick, add or remove an Armory part; and the
  Armory's change handler (`onFavoriteChange()`) touches `MY.parts` and the
  tabs only — never `STATE.picks` or the build's identity.
- **In the Armory**: a heart on every picker card (over the photo, as in
  the catalog), on each picked card (beside Remove) and on each Saved parts
  card. Every heart for a part on the page is repainted together, the
  Saved parts count and grid move with each change without a reload
  (the grid is `MY.parts`, seeded by the tab's own read, which also seeds
  the hearts — no second read), and an un-heart in Saved parts drops the
  card there and empties the picker's heart. Each open picker has a
  **"♡ Saved"** switch (signed in only; one switch for every picker) that
  narrows it to hearted parts: those the picker lists, plus any saved part
  it leaves out, drawn **disabled with the reason** (`whyNotAvailable()`)
  — saving a part never makes it pickable.
- **In the catalog** nothing else moved: the tab count on every change,
  the My Favorites grid redrawn when a card must leave (un-heart) or come
  back (a failed write), the detail panel's heart through the same toggle.
  `scripts/favorites.test.mjs` pins the module and the catalog's handler;
  `scripts/guide-editor.test.mjs` pins the Armory's.

The profile's "Favorite parts" tab keeps its own **Remove** (a delete,
older than the module) — a third write path, left as it was; fold it into
the module when that page is next touched. Favourites never need the
Armory: the catalog's My Favorites tab and the profile read the table
directly.
