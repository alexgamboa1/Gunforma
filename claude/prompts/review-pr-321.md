# Claude Code prompt — review PR #321 against its two specs BEFORE merging — 2026-12-08

**Do not merge #321 yet.** Read both spec files in full, then review the PR against them and report. Change nothing in production.

Specs (put both in `claude/prompts/` if they aren't there yet):
1. `claude/prompts/platform-isolation.md`, plus the four corrections Alex accepted 12-08:
   - the live-data guard goes in `scripts/check-fitment-data.mjs` (check-routes.yml) and the fixture test in `supabase/tests/` (check-migrations), not `check-all.sh`;
   - slides and barrels are judged by their own `platform_id`; frames by the housing class's new `platform_id`; comps (no platform column) by `product_platforms`;
   - the frame guard also watches `product_platforms` changes, not only `frame_specs`;
   - the length CHECKs are dropped in the same migration, before the isolation changes, so the test uses a real 3.9in P320 barrel and grip.
2. `claude/prompts/p320-length-checks.md`. When #321 was built, this file wasn't in the repo, and that half was built from a one-line description. Review it hardest.

## 1. Line-by-line checklist
For every requirement in both specs, give one row: requirement · where #321 does it (file:line or test name) · evidence (test output) · ✅ / ❌ / partial. Nothing marked ✅ without evidence.

The length spec's four proofs must each be shown separately, for slides **and** barrels:
1. P365 3.7 saves → `xl`, fit_tier `xmacro`
2. P320 3.9 saves → `p320-39in`, fit_tier NULL
3. P320 4.7 rejected with the readable message
4. P365 3.9 rejected

If the fixture test doesn't cover one, add it to `supabase/tests/platform-isolation.sql` (or a new test file) and re-run the dry run.

## 2. Gaps to check that neither spec closed

**a. Multi-platform parts.** `create_product()` accepts a `platforms` array, so a part can be tagged both `p365` and `p320`. Under #321, a comp tagged both would match barrels on both platforms, because comps are judged by `product_platforms`. Alex's rule: only optics and lights cross platforms. Report:
- whether any product has more than one platform today (expected: 0);
- whether `create_product()` or a guard refuses more than one platform for any category except `optic` and `light`.

If nothing refuses it, **propose** the guard (refuse >1 platform outside optics/lights, with a readable message). Don't build it until Alex says yes.

**b. Site-side length lists.** Follow the "Outside the database" section of `p320-length-checks.md`: grep the admin form, catalog, Armory, `js/` and `netlify/functions/` for P365-only length lists or length→model maps. Report each hit with file:line. If the admin add-part form would stop someone entering a 3.6 or 3.9 P320 slide or barrel, fix it in #321.

**c. Every part×part matcher.** The isolation spec said "and any other part×part view or function you find". List every view, SQL function and JS function that pairs two parts (slide/grip, barrel/slide, comp/barrel, magwell/grip, magazine/grip, basepad/magazine, trigger, mag release, takedown, slide plate, sight). For each one, say how it's kept to one platform after #321. Mark explicit-pair tables (`*_requirements`, `magazine_housing_fit`) as safe by construction, and anything else that matches by attribute only (length, pitch, type) as a leak.

**d. The fit-tier guard change.** You limited guard 6 in `check-fitment-data.mjs` to lengths that have a fit tier. Confirm it still fails when a **P365** slide is missing its fit tier: show a scratch-copy run that fails.

**e. Empty-database replay.** Confirm the PR's check-migrations job ran the new fixture test on a fresh database and passed. Paste the job result. If it hasn't run, say so; don't merge on "should pass".

## 3. Report
1. The checklist table.
2. Gaps a–e: findings, each with ✅ / ❌.
3. What you changed in #321 because of this review, if anything (commits listed).
4. A one-line verdict: **merge** or **don't merge yet, because …**.

Then stop and wait for Alex. After he merges: `supabase db push --linked`, then read back:
- both CHECKs gone;
- every housing class has a platform (6 on P320, the rest on P365);
- existing P365 fit-view row counts unchanged;
- 0 cross-platform rows in the slide/grip, barrel/slide and comp/barrel views.
