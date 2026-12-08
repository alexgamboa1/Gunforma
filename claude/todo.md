# Gunforma — open items

Phase 1 of the Armory design (2026-11-10/11 ship doc) is **complete and
live** as of 2026-11-11: #244 (start → model → build list → part pages,
stock parts as rows, all 18 catalog categories, `js/armory-fit.js` as the
one verdict module), #245 (product-page "Add to Armory build" + "Fits your
build" line), #246 (`/l/<share_id>` share links, anonymous saves through
the SECURITY DEFINER RPCs, the Share / Save split with the on-page share
panel), #247 (comments on `/l/`, signed in only, with `armory_comment`
notifications) and #248 (Reddit export in build-list order, rich copy).
Both migrations (`20261111120000_armory_share_links`,
`20261111150000_armory_build_comments`) are applied. CLAUDE.md's
**"The Armory: the shipped phase-1 builder"** section is the behaviour
reference; this file is what's left.

## The add-part skill's corrections must declare themselves (2026-11-25)

`photo_changes` (CLAUDE.md, **Product photos are Alex's**) approves a
photo change only from an admin request or a transaction that runs
`set local gunforma.photo_edit = 'Alex: <why>';` first. The
`gunforma-add-part` skill's Step 6 corrections run direct SQL through the
connector, so each photo correction must open with that line, or the
scheduled check flags it (harmlessly — it is then reviewed by hand). The
skill is an installed plugin outside this repo; the line goes into its
Step 6 there.

## Barrel fit fixture: refreshed by a workflow, which needs one setting

The add-part flows (the `gunforma-add-part` skill, the admin add-part
page) cannot run the refresh or commit. Since 2026-11-25
`.github/workflows/refresh-barrel-fit-fixture.yml` does it: after every
scheduled "Check routes" it re-reads production and, when
`scripts/fixtures/barrel-slide-fit.json` is stale, keeps ONE PR open on
`auto/refresh-barrel-fit-fixture` titled "Refresh barrel fit fixture",
listing the changed barrels; Alex merges. **It needs Settings → Actions →
General → "Allow GitHub Actions to create and approve pull requests"
turned on** (it was off on 2026-11-25). Until then the run pushes the
branch and fails at "Open or update the PR", naming the setting.

## Follow-ups, logged during phase 1

- **Turnstile via a Netlify function** (logged in #246). The anonymous
  save's caps (20/day per hashed address, 500/day global, inside
  `create_armory_build`) are the only abuse brake; a serverless verify
  step in front of the anonymous create would let the caps rise without
  inviting scripts. Until then a capped reader sees "Sharing is busy
  right now. Sign in to save your build."
- **Title moderation / the report button** (loadouts-spec §7.5 — the one
  piece of that spec still unbuilt; `gun_guides.is_removed` already
  exists). It is the gate for ever indexing Armory builds: every `/l/`
  page stays noindex (meta + header, never in the sitemap) until a
  reader-visible title can be reported.
- **`armory_comment_reports` has no admin surface.** Readers can report
  a comment (the insert is live, duplicates read as reported) but
  nothing lists the reports — an admin today would query the table by
  hand. Small admin-queue section, or a count on the existing admin
  pages.
- **Whichever-merges-second debt is paid**: #247 was rebased past #248;
  no open Armory branches remain (`armory/phase1-*` deleted 2026-11-11).

## Known data gaps (read 2026-11-11, production, read-only)

- **2 of 11 P365 guns have no `gun_stock_parts` rows**: P365 AXG Legion
  and P365 XF DH3 AXG. A magwell judged against their stock grip comes
  back unjudged until the rows exist.
- **2 live grips have no `fit_tier`**: `ecm-precision-r11-fuse-comp` and
  `ecm-precision-r11-edge-fuse-comp` (`frame_specs.fit_tier` null), so
  they read "Fit not confirmed" in the Armory and on their pages. Every
  live slide is tiered; every P365 gun has its `armory_blurb`.
- **`compensator_specs.fit_result` is null on every comp** (0 of them
  set) — makers don't publish it, so an add-on comp bridging a tier
  reads "Comp flush / partially flush" unconfirmed. Owner fit reports
  were always the plan for filling it; that feature doesn't exist.
- **480 variants carry `handedness = 'ambidextrous'`**, most meaning
  nothing (the bulk-load artifact; real only on frames and mag
  releases). Deferred to the field review — see CLAUDE.md, "Adding a
  variant to an existing part".
- The TTI X-Macro completed mag's `magazine_specs` row was created
  empty by the category move (capacity / caliber / style / fits_models
  for Alex to fill — it sits in Needs data until then).

## Older items still logged in CLAUDE.md, in place

Each of these is documented where it bites; listed here only so one file
holds the set: `parts-index.mjs` / `profile-og.mjs` still carry their own
PostgREST readers (profile-og keeps the bad-body→404 shape); folding
`product-page.mjs` / `parts-index.mjs` into `_page-chrome.mjs` (its own
PR); hiding `builds.edit_history` from the public API; `create_product()`'s
re-link writing no `variantSpecs` and not refusing corrected parts; a
report script for `link_clicks_real` that encodes the `renderer-check`
filter; a `frame_housing_fit` table to replace `MAKER_STATES_FUSE_FIT`;
copying maker photos into our own storage; the admin edit-a-part /
retire-a-variant page; the profile's Favorite parts Remove folded into
`js/favorites.js`; `restricted_states` on the catalog panel and build
page.

## P320 models (2026-12-08 class batches)

- **P320 AXG Legion** (`p320-axg-legion`) is untouched: still `p320-carry`,
  3.9, 21+1, Alloy, no optic-cut row. Needs Alex's answers on which class,
  and which cut (SIG sells plain optic-ready, ROMEO X PRO and SIG-LOC PRO
  versions; AXG slides are the RX/Pro dovetail family, not `sig-pro`).
- **Full Size, XFull, M17, XFive Legion, XFive Legion DH3** have NULL
  slide lengths and no optic-cut rows.
- **Manual safety as a fit rule**: the M18 needs a manual-safety grip
  module. Note only until grip modules go in.
- **Open SKU questions from Alex's Compact answers**: the MA-compliant,
  PRO-footprint optic-ready 320C SKU (the Compact has no cut by default),
  and XCompact 320XC-9-BXR3-RXSL shipping with a SIG-LOC PRO optic. Neither
  is modelled unless Alex wants SKU-scoped rows.
- **P320 magazines**: 15/17/21-rd fit is in the class notes;
  `magazine_housing_fit` rows once P320 magazine products exist.

## Next PR: optics and lights reach a P320 gun (prompt, 2026-12-08)

**Order:** after platform isolation (`20261209120000_platform_isolation.sql`)
and the AXG Legion delete; **before the P320 platform goes live**
(`platforms.is_live`). Nothing is visible to readers until then, which is
the only reason it is not a bug today.

**Rule (Alex, 2026-12-08):** P365 and P320 parts never combine. Only
optics (by optic cut → footprint) and lights (by rail) cross platforms.
Every optic and light in the catalog has exactly one `product_platforms`
row, `p365`, and that stays: some lights fit only the P365's proprietary
rail, so do NOT bulk-add P320 rows to lights or optics. A light reaches a
P320 gun only through `light_compatibility` (28 lights x 5 live P320 guns,
`rail_type='1913'`, `confirmed=false`); an optic reaches one through the
gun's `gun_optic_cuts` -> `optic_cut_footprints` -> `optic_specs.footprint_id`
(and `optic_adapter_footprints` for a plate).

**Audit (2026-12-08, read only):**

| surface | picks optics/lights by | P320 result |
|---|---|---|
| Gun hubs, fit guides (`gun-hub.mjs`, `guide-page.mjs`) | optic cut chain | correct, but `GUN_HUBS` declares P365 guns only |
| `js/armory-fit.js`, `js/build-fit-line.js` (verdicts) | optic cut chain for a stock slide | correct; no light verdict at all |
| Field Notes `::fit` (`field-note.mjs`) | the fit views | correct |
| Product page, light (`product-page.mjs` "similar"/fit) | `light_compatibility.gun_id` | correct |
| **Armory** (`gunforma-armory.html`) | `productsForPlatform()` = `product_platforms` includes the platform; `?add=` refuses "That's not a P320 part" | **no optics, no lights for a P320 build** |
| **Parts catalog** (`gunforma-parts-catalog.html`) | platform filter = `product_platforms`; `subModelCompat()` returns true for optics and lights without judging them | **no optics or lights under P320; unjudged under a P320 model** |
| Product page, discontinued "Similar parts" | `product_platforms` | P365 only (acceptable: same-platform replacements) |

**Build:**
1. Armory: for `optic` and `light`, candidates are not `product_platforms`
   but "fits a gun on this platform": an optic whose footprint (or an
   adapter plate's) is direct/plate-mountable on the chosen gun's cuts (the
   stock slide), or on the picked slide's cut once slides carry one; a
   light with a `light_compatibility` row for the chosen gun (or, with no
   gun chosen, for any gun on the platform). `?add=` admits an optic/light
   by the same test. Every other category keeps `product_platforms`.
2. Catalog: the platform filter admits an optic/light by the same test,
   and `subModelCompat()` judges optics and lights against the selected
   model instead of returning true.
3. One shared JS rule for "optic/light fits this gun" used by both pages
   (and `js/armory-fit.js`), not a copy per page; a parity/verdict test
   beside `armory-fit.test.mjs`.
4. Prove it with the P320 platform toggled live on a deploy preview only
   (never production): P320 XCarry shows the 28 1913 lights and the SIG
   PRO optics (DeltaPoint Pro, ROMEO1PRO direct; others by plate), a P365
   proprietary-rail-only light does not appear, and every P365 page's
   optic/light lists are unchanged (counts before/after).

