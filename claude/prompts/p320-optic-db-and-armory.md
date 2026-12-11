# Claude Code prompt — P320 optic cut in the DB + Armory takes P320 parts — 2026-12-10 (rev 5)

**If your copy does not say "rev 5" in this title, stop: it is stale. Use the project copy.**

**Scope (Alex, 12-10): one thing at a time.** Get the database and the Armory ready so P320 parts (slides first) can be added through add-a-part and work in the Armory with the right optic fit. Nothing else.

Replaces `claude/prompts/p320-grip-lights-and-spring-label.md` for now (only its parts 2, 3, 5 are carried here, trimmed). Parked for later prompts: rail_bridge / Field Notes lights, P365 barrel-warning noise, footprint label, P320 gun hubs, sig-loc-pro, several cuts per variant, RMR, the parts catalog's platform filter for optics/lights, an `fcu` product category, P320 verdicts in the product page "Fits your build" line.

Source of truth for models and rulings: `claude/p320-model-matrix-2026-12-10.md`. If they ever disagree, the matrix wins.

History: rev 1–4 12-10 (Claude Code reviews + Alex's answers: optics by cut, lights by the gun's rows, P320 model step + "Just the FCU" card, tile gated like Field Notes drafts, fit rules in js/armory-fit.js, stubbed-catalog proof, slide rule from min_slide_length_in). Rev 5 applies Claude Code's fourth review: the two other fit-context builders (js/armory-share.js, js/build-fit-line.js) are named; the "pick first" lines are written out (they don't exist today); lights follow a picked grip module first, the same order as optics; www.gunforma.com check on the gate.

```
## Context
Supabase Gunforma-v2 (lagjjcpclvzrjlrswojt). P320 has 0 parts. Alex will enter P320 slides through gunforma-admin-part.html (create_product()), then grip modules. One PR on a branch. Do not merge. No production writes except `supabase db push` after Alex's go.

## How to prove things
- Deploy previews read PRODUCTION; the migration is pushed only after merge. The preview shows new code against today's data and must work with it (code ships first, works with old and new data). P365 must be unchanged.
- Migration effects (section 1): rolled-back transaction against production; paste the query output. No local `supabase db reset` + served pages (seed.sql has no products; js/supabase-client.js is hardwired to production).
- Fit rules (3c–3e, in js/armory-fit.js): scripts/armory-fit.test.mjs pattern, over a stubbed catalog built from real production rows.
- Page behaviour (3a gate, 3b model step, the platform-filter exemption at ~:1280): scripts/guide-editor.test.mjs pattern, which runs a page's own script for real.
- Live check by Claude in chat after `db push` and Alex's first real slide, on a deploy preview. No Supabase branch.

## STOP rule
A STOP blocks only its own item. Build and prove everything else; list STOP items at the top of the PR with a table/question for Alex.

## 1. Optic cut data (migration + seed.sql)

Rulings (do not reopen): all five worked P320 guns use one cut, `sig-pro`, footprints romeo1pro (direct) and deltapoint-pro (direct), as in production. No RMR, no plate fits, no adapter parts. Rear-sight behaviour is notes / labels, not a second cut. Threaded barrels are filed at the slide's nominal length.

1a. P320 Compact is optic ready. gun_optic_cuts p320-compact: optic_cut 'none' -> 'sig-pro'. Set confidence 'verified' and source_url https://www.sigsauer.com/p320-compact.html (both new; the current row has neither). notes -> "SIG: Optic Ready with PRO Optic Footprint (9mm). Rear sight stays in a dovetail; it is not on the optic cover plate as on X-Series. Older 320C-9-BSS (no P) SKUs and the .45 Compact are not cut. Alex 2026-12-09." guns p320-compact: drop "No optic cut" from notes and armory_blurb; armory_blurb says "PRO optic cut (ROMEO1PRO / DeltaPoint Pro footprint); the rear sight stays in its dovetail when a dot is mounted." Rest of the row unchanged.

1b. sig-pro: display_name -> "SIG PRO cut (P320)". notes -> "SIG PRO footprint milled into the slide: ROMEO1PRO / DeltaPoint Pro, direct mount. On X-Series, Legion, M17, M18 and XCompact slides the rear sight rides the optic cover plate and comes off with it; on the standard Compact, RX and many aftermarket slides the rear sight stays in a dovetail. Adapter plates are not interchangeable between those two slide styles. Rear-sight style goes in the slide variant label." Footprint rows unchanged. List readers of optic_cuts.display_name (known: gun-hub.mjs ~:316/~:338 for P365, admin dropdown) and confirm P365 text is unchanged.

1c. XCarry Legion: guns p320-xcarry-legion barrel_length_in 4.6 -> 3.9 (the 12-08 migration chose 4.6 as "what SIG ships"; Alex's threaded-at-slide-length rule overrides). notes: "Ships with a 3.9in-class barrel threaded 1/2x28 (4.6in overall); also takes standard non-threaded 3.9in barrels." armory_blurb starts "3.9\" carry slide with a threaded (1/2x28) barrel, 4.6\" overall, ..." List readers of guns.barrel_length_in with before/after (known: Armory ~:1559/~:1756; Armory barrel rule ~:1324 compares lengths, so 3.9 lets the stock barrel match 3.9 slides). STOP on this item only if a reader breaks.

1d. gun_optic_cuts notes on p320-xcompact, p320-m18, p320-xcarry, p320-xcarry-legion -> "SIG PRO cut (ROMEO1PRO / DeltaPoint Pro). Rear sight rides the optic cover plate. Alex 2026-12-10."

1e. romeo1pro footprint (used only by sig-pro): notes "Common on P320/P365 family. Sig proprietary." is wrong (no P365 takes it) -> "SIG's PRO footprint. Shares the DeltaPoint Pro pocket on P320 PRO-cut slides. Not a P365 footprint." Leave common_name as is.

Proof (rolled back): p320-compact resolves to romeo1pro + deltapoint-pro like p320-xcarry; sig-pro display_name; Legion 3.9; no rmr row for sig-pro.

## 2. Add-a-part takes P320 slides cleanly (no migration)

2a. Optic cut on slide variants: make the free-text box a strict dropdown from optic_cuts, showing display_name (value), including `none`. Keep variant_identity() / 'none' = blank (~:1424). Test: lists every optic_cuts row; a saved variant round-trips its cut in ?product= add-variant mode.

2b. Recoil-spring label (slide_specs.required_spring_weight; guard 6 in check-fitment-data.mjs needs one string per platform + slide length):
- Slides already exist for that platform + length -> fill from them, read-only, note where it came from.
- None yet -> default (editable) with a note that later slides lock to it: 3.6 `P320 XCompact/Subcompact Recoil Spring Assembly`; 3.9 `P320C/CA/M18 Recoil Spring Assembly` (Alex confirms in the PR).
- Never suggest another platform's labels; no hardcoded P365 values.
- Unit tests: existing locks; none -> default; platform switch clears; length switch re-derives.

Proof on the preview: add-a-part, P320, Slide, 3.9: spring label prefilled, optic cut dropdown lists sig-pro. Dry run only, no save.

## 3. Build: the Armory takes P320 builds (the point of this PR)

Today (from the reviews): the P320 tile is a disabled "Coming soon" button (gunforma-armory.html ~:1503); every non-P365 platform skips the model step (~:1459, ~:1546); parts are listed only when tagged with the chosen platform (~:1280), and all 47 live optics and 30 live lights are tagged p365 only; there is no light-fit logic; aftermarket slides and FCU builds with no slide show a "Data gap" optic line (~:2342); P320 fit tiers are off (~:1193) and FrameFit only matches grip modules to the gun by housing class. The only "pick … first" text today is the comp-needs-a-threaded-barrel line.

All of 3a–3f is new work requested by this PR, not a check of existing code.

Where code goes:
- js/armory-fit.js is the one verdict module (CLAUDE.md). The fit rules in 3c–3e go there.
- Three places gather fit context and then ask the module for a verdict. All three must pass the P320 data the rules need:
  - the Armory page's own script;
  - js/armory-share.js (the /l/ share page): today it reads gun_optic_cuts and optic_cut_footprints but not light_compatibility. Add that read (for the build's gun) and the picked grip's grip_rail_type, and pass them through, so /l/ verdicts match the Armory;
  - js/build-fit-line.js (the product page "Fits your build" line): for a build on the P320 platform, render nothing in this PR. Never a P365-assumption verdict on a P320 build. P320 verdicts there are a later prompt.
- Only the gate (3a), the model step (3b) and the platform-filter exemption at ~:1280 belong in the page's own script.

### 3a. Build: P320 tile gate (browser copy of isApex)
- The Field Notes drafts gate is isApex(req) in netlify/functions/field-note.mjs ~:73: server-side, private to that function, true when the request hostname is gunforma.com. There is no shared helper to reuse.
- Add a browser-side check with the same rule to js/site-url.js (it already reads location.hostname), e.g. isApexHost(). Comment that it must stay in step with isApex().
- Check whether www.gunforma.com redirects to the apex (canonical-host.js edge function, netlify.toml / _redirects; curl the live host if needed). If it does not redirect, isApexHost() must treat www.gunforma.com as the apex too, so the tile stays "Coming soon" there. Say which in the PR.
- The P320 tile is enabled when !isApexHost() (deploy previews, branch deploys, netlify dev) and stays the disabled "Coming soon" tile on gunforma.com.
- Flipping it public later (after 20+ grips) is a one-line change; say where.
- Shared /l/ links to P320 builds open for anyone (the gate is on the tile, not on builds).

### 3b. Build: P320 model step (page script)
- When P320 is picked, show a model step like P365's: the five worked guns (p320-compact, p320-xcompact, p320-m18, p320-xcarry, p320-xcarry-legion) plus a "Just the FCU" card, behaving like P365's. Not the seeded unworked guns (full, xfull, m17, xfive legion, dh3). Keep the gun list in one place (data-driven or one constant); say which.
- Remove the "skip model step for non-P365" path (~:1459, ~:1546) for P320 only.
- Card fields come from guns columns that exist (name, slide_length_in, barrel_length_in, oem_capacity, frame_material) plus armory_blurb for everything else (magazines detail, grip, rail, optic line). guns has no rail or magazine-family column; do not hardcode them. Legion: after the migration barrel_length_in reads 3.9 and the blurb carries "threaded, 4.6″ overall".
- The chosen gun sets the build's housing class, stock slide/barrel lengths and stock optic cut, the way P365's model step does.
- "Just the FCU" (Alex 12-10): copy P365's FCU card. No stock grip, slide, barrel or cut; the user picks them. Fit comes only from picked parts (3c–3e).
- P365's model step stays identical.

### Lines used below (exact wording, new; P320 builds only)
- No optic cut on the picked slide: "No optic cut on this slide."
- FCU build, no slide picked yet (optics): "Pick a slide to see which optics fit."
- FCU build, no grip module picked yet (lights): "Pick a grip module to see which lights fit."
- Picked grip module has no rail (lights): "This grip module has no rail."
Keep the existing "Data gap" line for a picked slide with no cut recorded.

### 3c. Build: optics judged by cut (js/armory-fit.js; P320 only)
- Page: exempt optics from the platform filter at ~:1280 for P320 builds only. P365 keeps the filter exactly as today.
- Module, in this order:
  1. a slide is picked: its variant's optic_cut. 'none' -> no optics + "No optic cut on this slide."; no cut recorded -> existing "Data gap" line;
  2. no slide picked, gun build: the gun's gun_optic_cuts row(s);
  3. no slide picked, FCU build: no verdict + "Pick a slide to see which optics fit."
  An optic fits when its optic_specs.footprint_id is in optic_cut_footprints for that cut.
- For any sig-pro build that is the 15 PRO-pocket optics: romeo1pro (Romeo1Pro, Romeo2, Romeo2 Large Shroud, Romeo3Pro) and deltapoint-pro (EOTech EFLX, EFLX CE, Leupold DeltaPoint Pro, Osight SE DPP, Romeo RS Pro, Romeo-X Enclosed Pro, Romeo-X Pro, Vortex Defender ST, Defender ST Enclosed, Defender XL, Venom Enclosed). No RMR, RMSc or SIG-LOC optics.
- P365 optic behaviour (including its "Data gap" line) stays exactly as today.
- Do not tag optics p320.

### 3d. Build: lights (js/armory-fit.js; P320 only)
- Page: exempt lights from the platform filter at ~:1280 for P320 builds only.
- Module, in the same order as optics:
  1. a grip module is picked: its grip_rail_type. picatinny -> lights with any light_compatibility row with rail_type '1913' (distinct by light); none -> no lights + "This grip module has no rail."; any other value -> no verdict (STOP on that item only if a P320 grip could carry it);
  2. no grip picked, gun build: lights with a light_compatibility row for the chosen gun_id (the product-page.mjs ~:853 approach). Each of the five guns has 28 rows, one per light;
  3. no grip picked, FCU build: no verdict + "Pick a grip module to see which lights fit."
- Show each light once; don't invent a confidence. Discontinued parts stay hidden by default as today (25 of the 28 are live; the 1913 set is also 25 live).
- P365 light listing stays exactly as today (platform-tagged). Do not tag lights p320.

### 3e. Build: P320 slide-on-grip rule (js/armory-fit.js)
- A P320 slide fits when slide_length_in >= housing_classes.min_slide_length_in for the grip in the build: the picked grip module's housing class if one is picked, otherwise the gun's stock housing class; FCU build with no grip picked -> no verdict. Same rule as v_slide_frame_fit; reuse its logic, don't duplicate constants.
- Production: p320-xcompact 3.6; p320-compact, p320-carry, p320-xcarry 3.9. So a 3.6 slide fits p320-xcompact only; a 3.9 slide fits all four.
- Re-check when a grip module is picked after a slide.
- P320 parts never combine with P365 parts (platform isolation, #321): slides, grips, barrels, comps stay platform-filtered. Only optics and lights cross, by cut and by rail / the gun's rows.

### 3f. Proof
armory-fit.test.mjs pattern (stubbed catalog from real rows: the five guns, their gun_optic_cuts, optic_cut_footprints, housing_classes, the 15 PRO-pocket optics plus RMR / RMSc / SIG-LOC negatives, the guns' light_compatibility rows plus a no-row light and a discontinued light, fake 3.6 and 3.9 P320 slides with variants sig-pro / none / no cut, fake P320 grip modules with grip_rail_type picatinny and none). One table, one row per gun plus FCU:
- slide verdicts for 3.6 and 3.9 against the stock grip and a picked p320-compact / p320-xcompact grip;
- optics: stock -> exactly the 15 by product id, none of the negatives; picked slide sig-pro -> same 15; 'none' -> none + its line; no cut -> data-gap line; FCU no slide -> its line;
- lights: gun build no grip -> the gun's distinct lights, no-row light excluded; picked picatinny grip -> the distinct 1913 lights; picked no-rail grip -> none + its line (on a gun build too); FCU no grip -> its line;
- /l/ share page (js/armory-share.js with its new light_compatibility read) gives the same verdicts as the Armory for one P320 gun build and one P320 FCU build;
- js/build-fit-line.js renders nothing for a P320 build, and is unchanged for a P365 build.
- P365: one XMACRO build's optics, lights, slide fit and "Data gap" line identical before/after.

guide-editor.test.mjs pattern (page script run for real):
- tile enabled when hostname is a preview / localhost, disabled "Coming soon" on gunforma.com (and www.gunforma.com if it doesn't redirect);
- P320 model step shows the five guns + FCU, not the unworked guns; P365 model step unchanged;
- the ~:1280 exemption applies to P320 only.

Deploy preview, today's data (before db push), off the apex so the tile is on:
- P320 opens; five model cards + FCU render; the Legion card still reads 4.6″ and the Compact shows no cut (migration not pushed yet).
- Optics: the 15 on the four sig-pro guns; none on the Compact until the migration.
- Lights: 25 live lights per gun (28 with discontinued shown).
- FCU: both "Pick a …" lines show.
- Slide list empty without errors. Screenshots.
On gunforma.com the tile still says "Coming soon".

## Done means
- PR open; top: plain-English summary for Alex (what changes, what he approves, how to see P320 on a preview) and any STOP items.
- Migration file name(s) (not applied), seed.sql diff, reader tables (display_name, barrel_length_in), rolled-back proof output, the 3f tables, tests passing, check-all.sh green on the preview, preview screenshots, the www redirect finding.
```

After merge: Alex says go, Claude Code runs `supabase db push`, Claude reads back the Compact cut, sig-pro, the Legion barrel and romeo1pro notes, dry-runs one P320 slide, Alex adds the first real slide, and Claude checks the Armory on a deploy preview (Compact now shows 15 optics, Legion 3.9″, the slide appears for the right guns).

Next prompts (not now): parts catalog judges optics/lights by cut and rail; "Fits your build" line handles P320; P365 Armory light fit; `fcu` product category; flip the P320 tile public once 20+ grips are in.
