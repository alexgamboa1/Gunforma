# Claude Code prompt — keep P365 and P320 parts from matching each other — 2026-12-08

**Blocking: ship this before ANY P320 part (grip module, slide, barrel, comp) is added.** Alex's rule: P365 and P320 parts never combine. Only **optics** (by optic cut / footprint) and **lights** (by rail) cross platforms.

## What's wrong today (audited 12-08 against production)
None of the fit views checks platform. They cross-join every part against every part and judge by length or thread only:

| View | Judges by | Leak once P320 parts exist |
|---|---|---|
| `v_slide_frame_fit` | slide length ≥ grip's `min_slide_length_in` | **12 P365 slides (4.3 FUSE) would "fit" every P320 Compact/Carry/XCarry grip** ("Slide overhangs the grip. Intentional and fine."). P320 3.9 slides would "fit" P365 XMACRO/X/XL grips. |
| `v_barrel_slide_fit` | barrel length = slide's barrel length | Safe today only by coincidence (P365 3.1/3.7/4.3 vs P320 3.6/3.9 never equal). Also emits cross-platform "unknown" rows when a slide's barrel length is null. |
| `v_comp_barrel_fit` | thread pitch | **10 P365 comps on 1/2x28 would "fit" every P320 threaded barrel.** |
| `v_frame_light_fit` | rail bridge | Correct to cross (lights). |
| `v_optic_slide_variant_fit` | optic cut → footprint | Correct to cross (optics). |
| `magazine_housing_fit`, `magwell_frame_requirements`, `barrel_slide_requirements` | explicit pair lists | Safe (rows are explicit). |

Also: `housing_classes` has no platform column (P320 classes are only told apart by the `p320-` prefix), and `frame_specs` has no `platform_id` (slides and barrels do). Every product today has exactly one `product_platforms` row, all `p365` — including optics and lights.

## Fix

### 1. Give housing classes a platform
- `alter table housing_classes add column platform_id uuid references platforms(id)`; backfill: `p320-*` → p320, everything else → p365; then `set not null`.
- Guard (trigger on `frame_specs` insert/update, plus a check in `create_product()`): the frame product's `product_platforms` must include its housing class's platform. A P365 grip can't be filed in a P320 class or the reverse.

### 2. Same-platform rule in every part-to-part view
Add to `v_slide_frame_fit`, `v_barrel_slide_fit`, `v_comp_barrel_fit` (and any other part×part view or function you find) a condition that both products share a platform:
```sql
exists (select 1 from product_platforms a join product_platforms b on b.platform_id = a.platform_id
        where a.product_id = <left>.product_id and b.product_id = <right>.product_id)
```
For `v_slide_frame_fit` also require the slide's `platform_id` = the grip's housing class `platform_id`. Cross-platform pairs must produce **no row at all** (not a "doesn't fit" row), so nothing downstream can show them.

Leave `v_optic_slide_variant_fit` and `v_frame_light_fit` cross-platform: that is the intended crossover.

### 3. Optics and lights: how they reach P320
Their `product_platforms` rows are all `p365`. Do not bulk-add P320 rows to lights: some lights fit only the P365's proprietary rail. Lights reach a P320 gun only through `light_compatibility` (28 lights have 1913 rows on the five live P320 guns). Optics reach a P320 gun through the gun's optic cut → footprint.
**Find every place the site lists parts for a gun** (Armory, catalog "fits my gun", gun hubs, product-page fit blocks, Field Notes fit blocks) and confirm optics and lights are chosen by those fit tables, not by `product_platforms`. Report each place and what it uses before changing anything. If any of them uses `product_platforms` for optics/lights, P320 owners will see none; propose the fix, don't guess.

### 4. A guard that fails the build
Add to `scripts/check-all.sh` (or the routes workflow) a SQL check that returns 0 rows:
- any `v_slide_frame_fit` / `v_barrel_slide_fit` / `v_comp_barrel_fit` row whose two products share no platform;
- any frame whose housing class platform isn't in its `product_platforms`;
- any slide/barrel whose `platform_id` isn't in its `product_platforms`.

### 5. Prove it
Dry run (DO block ending in RAISE EXCEPTION): create one fake P320 XCarry grip module and one fake P320 1/2x28 threaded 3.9 barrel via `create_product(p_dry_run => true)` or inside the block, then show:
- the 12 P365 4.3 slides do **not** appear against the P320 grip;
- the 10 P365 1/2x28 comps do **not** appear against the P320 barrel;
- every existing P365 fit row count is unchanged (compare counts before/after per view).

Then a migration + PR, the same way as #320.

## Order
1. This PR (platform isolation).
2. `claude/prompts/p320-length-checks.md` (P320 slide/barrel lengths).
3. Then P320 grip modules.
