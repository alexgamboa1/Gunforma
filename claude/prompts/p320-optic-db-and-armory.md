# Claude Code prompt — P320 optic cut in the DB + Armory takes P320 parts — 2026-12-10 (rev 6)

**If your copy does not say "rev 6" in this title, stop: it is stale. Use the project copy.**

**Scope (Alex, 12-10): one thing at a time.** Get the database and the Armory ready so P320 parts (slides first) can be added through add-a-part and work in the Armory with the right optic fit. Nothing else.

Built as PR #326 (alexgamboa1/Gunforma) from rev 5. Rev 6 changes for that PR: the model matrix is embedded below as Appendix A (this file is now self-contained); spring labels approved (2b); P320 grip modules offered by slide fit, not same size only (3e). Everything else is unchanged from rev 5.

Replaces `claude/prompts/p320-grip-lights-and-spring-label.md` for now (only its parts 2, 3, 5 are carried here, trimmed). Parked for later prompts: rail_bridge / Field Notes lights, P365 barrel-warning noise, footprint label, P320 gun hubs, sig-loc-pro, several cuts per variant, RMR, the parts catalog's platform filter for optics/lights, an `fcu` product category, P320 verdicts in the product page "Fits your build" line.

Source of truth for models and rulings: **Appendix A** below (same text as `claude/p320-model-matrix-2026-12-10.md`; keep the repo copy identical). If the instructions and Appendix A ever disagree, Appendix A wins.

History: rev 1–5 12-10 (four Claude Code reviews + Alex's answers). Rev 6: matrix embedded; spring labels approved; grip rule.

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

1a. P320 Compact is optic ready. gun_optic_cuts p320-compact: optic_cut 'none' -> 'sig-pro'. Set confidence 'verified' (already verified in production) and source_url https://www.sigsauer.com/p320-compact.html. notes -> "SIG: Optic Ready with PRO Optic Footprint (9mm). Rear sight stays in a dovetail; it is not on the optic cover plate as on X-Series. Older 320C-9-BSS (no P) SKUs and the .45 Compact are not cut. Alex 2026-12-09." guns p320-compact: drop "No optic cut" from notes and armory_blurb; armory_blurb says "PRO optic cut (ROMEO1PRO / DeltaPoint Pro footprint); the rear sight stays in its dovetail when a dot is mounted." Rest of the row unchanged. In the PR, paste the Compact's current production notes next to the new text.

1b. sig-pro: display_name -> "SIG PRO cut (P320)". notes -> "SIG PRO footprint milled into the slide: ROMEO1PRO / DeltaPoint Pro, direct mount. On X-Series, Legion, M17, M18 and XCompact slides the rear sight rides the optic cover plate and comes off with it; on the standard Compact, RX and many aftermarket slides the rear sight stays in a dovetail. Adapter plates are not interchangeable between those two slide styles. Rear-sight style goes in the slide variant label." Footprint rows unchanged. List readers of optic_cuts.display_name (known: gun-hub.mjs ~:316/~:338 for P365, admin dropdown) and confirm P365 text is unchanged.

1c. XCarry Legion: guns p320-xcarry-legion barrel_length_in 4.6 -> 3.9 (the 12-08 migration chose 4.6 as "what SIG ships"; Alex's threaded-at-slide-length rule overrides). notes: "Ships with a 3.9in-class barrel threaded 1/2x28 (4.6in overall); also takes standard non-threaded 3.9in barrels." armory_blurb starts "3.9\" carry slide with a threaded (1/2x28) barrel, 4.6\" overall, ..." List readers of guns.barrel_length_in with before/after. STOP on this item only if a reader breaks.

1d. gun_optic_cuts notes on p320-xcompact, p320-m18, p320-xcarry, p320-xcarry-legion -> "SIG PRO cut (ROMEO1PRO / DeltaPoint Pro). Rear sight rides the optic cover plate. Alex 2026-12-10."

1e. romeo1pro footprint (used only by sig-pro): notes -> "SIG's PRO footprint. Shares the DeltaPoint Pro pocket on P320 PRO-cut slides. Not a P365 footprint." Leave common_name as is.

Proof (rolled back): p320-compact resolves to romeo1pro + deltapoint-pro like p320-xcarry; sig-pro display_name; Legion 3.9; no rmr row for sig-pro.

## 2. Add-a-part takes P320 slides cleanly (no migration)

2a. Optic cut on slide variants: strict dropdown from optic_cuts, showing display_name (value), including `none`. Keep variant_identity() / 'none' = blank (~:1424). Test: lists every optic_cuts row; a saved variant round-trips its cut in ?product= add-variant mode.

2b. Recoil-spring label (slide_specs.required_spring_weight; guard 6 in check-fitment-data.mjs needs one string per platform + slide length):
- Slides already exist for that platform + length -> fill from them, read-only, note where it came from.
- None yet -> default (editable) with a note that later slides lock to it. **Approved by Alex 12-10:** 3.6 `P320 XCompact/Subcompact Recoil Spring Assembly`; 3.9 `P320C/CA/M18 Recoil Spring Assembly`.
- Never suggest another platform's labels; no hardcoded P365 values.
- Unit tests: existing locks; none -> default; platform switch clears; length switch re-derives.

Proof on the preview: add-a-part, P320, Slide, 3.9: spring label prefilled, optic cut dropdown lists sig-pro. Dry run only, no save. (Needs admin sign-in; Alex checks.)

## 3. Build: the Armory takes P320 builds (the point of this PR)

Today (from the reviews): the P320 tile is a disabled "Coming soon" button (gunforma-armory.html ~:1503); every non-P365 platform skips the model step (~:1459, ~:1546); parts are listed only when tagged with the chosen platform (~:1280), and all 47 live optics and 30 live lights are tagged p365 only; there is no light-fit logic; aftermarket slides and FCU builds with no slide show a "Data gap" optic line (~:2342); P320 fit tiers are off (~:1193) and FrameFit only matches grip modules to the gun by housing class. The only "pick … first" text today is the comp-needs-a-threaded-barrel line.

All of 3a–3f is new work requested by this PR, not a check of existing code.

Where code goes:
- js/armory-fit.js is the one verdict module (CLAUDE.md). The fit rules in 3c–3e go there.
- Three places gather fit context and then ask the module for a verdict. All three must pass the P320 data the rules need:
  - the Armory page's own script;
  - js/armory-share.js (the /l/ share page): add the light_compatibility read (for the build's gun) and the picked grip's grip_rail_type, and pass them through, so /l/ verdicts match the Armory;
  - js/build-fit-line.js (the product page "Fits your build" line): for a build on the P320 platform, render nothing in this PR. Never a P365-assumption verdict on a P320 build.
- Only the gate (3a), the model step (3b) and the platform-filter exemption at ~:1280 belong in the page's own script.

### 3a. Build: P320 tile gate (browser copy of isApex)
- The Field Notes drafts gate is isApex(req) in netlify/functions/field-note.mjs ~:73 (server-side, private). Add a browser-side check with the same rule to js/site-url.js, e.g. isApexHost(). Comment that it must stay in step with isApex().
- www.gunforma.com redirects to the apex (confirmed in PR #326), so isApexHost() only needs gunforma.com.
- The P320 tile is enabled when !isApexHost() and stays the disabled "Coming soon" tile on gunforma.com. Flipping it public later is one line (p320Open()).
- Shared /l/ links to P320 builds open for anyone (the gate is on the tile, not on builds).

### 3b. Build: P320 model step (page script)
- When P320 is picked, show a model step like P365's: the five worked guns (p320-compact, p320-xcompact, p320-m18, p320-xcarry, p320-xcarry-legion) plus a "Just the FCU" card, behaving like P365's. Not the seeded unworked guns. Keep the gun list in one constant.
- Remove the "skip model step for non-P365" path (~:1459, ~:1546) for P320 only.
- Card fields come from guns columns that exist (name, slide_length_in, barrel_length_in, oem_capacity, frame_material) plus armory_blurb for everything else. guns has no rail or magazine-family column; do not hardcode them.
- The chosen gun sets the build's housing class, stock slide/barrel lengths and stock optic cut, the way P365's model step does.
- "Just the FCU" (Alex 12-10): copy P365's FCU card. No stock grip, slide, barrel or cut; fit comes only from picked parts (3c–3e).
- P365's model step stays identical.

### Lines used below (exact wording, new; P320 builds only)
- No optic cut on the picked slide: "No optic cut on this slide."
- FCU build, no slide picked yet (optics): "Pick a slide to see which optics fit."
- FCU build, no grip module picked yet (lights): "Pick a grip module to see which lights fit."
- Picked grip module has no rail (lights): "This grip module has no rail."
Keep the existing "Data gap" line for a picked slide with no cut recorded.

### 3c. Build: optics judged by cut (js/armory-fit.js; P320 only)
- Page: exempt optics from the platform filter at ~:1280 for P320 builds only.
- Module, in this order:
  1. a slide is picked: its variant's optic_cut. 'none' -> no optics + "No optic cut on this slide."; no cut recorded -> existing "Data gap" line;
  2. no slide picked, gun build: the gun's gun_optic_cuts row(s);
  3. no slide picked, FCU build: no verdict + "Pick a slide to see which optics fit."
  An optic fits when its optic_specs.footprint_id is in optic_cut_footprints for that cut.
- For any sig-pro build that is the 15 PRO-pocket optics in Appendix A. No RMR, RMSc or SIG-LOC optics.
- P365 optic behaviour stays exactly as today. Do not tag optics p320.

### 3d. Build: lights (js/armory-fit.js; P320 only)
- Page: exempt lights from the platform filter at ~:1280 for P320 builds only.
- Module, in the same order as optics:
  1. a grip module is picked: its grip_rail_type. picatinny -> lights with any light_compatibility row with rail_type '1913' (distinct by light); none -> no lights + "This grip module has no rail."; any other value -> no verdict;
  2. no grip picked, gun build: lights with a light_compatibility row for the chosen gun_id (28 per gun, 25 live);
  3. no grip picked, FCU build: no verdict + "Pick a grip module to see which lights fit."
- Show each light once; don't invent a confidence. Discontinued parts stay hidden by default.
- P365 light listing stays exactly as today. Do not tag lights p320.

### 3e. Build: P320 slides and grip modules (js/armory-fit.js)
- Slide on grip: a P320 slide fits when slide_length_in >= housing_classes.min_slide_length_in for the grip in the build: the picked grip module's housing class if one is picked, otherwise the gun's stock housing class; FCU build with no grip picked -> no verdict. Same rule as v_slide_frame_fit; reuse its logic, don't duplicate constants. Re-check when a grip module is picked after a slide.
- **Grip modules offered (Alex 12-10, new in rev 6): on a P320 build, offer any P320 grip module the build's slide fits, not only grips of the gun's own size.** Slide length = the picked slide's length if one is picked, else the gun's stock slide length; offer a grip when that length >= the grip's housing_classes.min_slide_length_in. So a 3.9″ build lists XCompact, Compact, Carry and XCarry grips; a 3.6″ build lists XCompact only. FCU build with no slide picked: list all P320 grips. P320 only; P365's grip filter stays exactly as today.
- Production: p320-xcompact 3.6; p320-compact, p320-carry, p320-xcarry 3.9.
- P320 parts never combine with P365 parts (platform isolation, #321): slides, grips, barrels, comps stay platform-filtered. Only optics and lights cross, by cut and by rail / the gun's rows.

### 3f. Proof
armory-fit.test.mjs pattern (stubbed catalog from real rows: the five guns, their gun_optic_cuts, optic_cut_footprints, housing_classes, the 15 PRO-pocket optics plus RMR / RMSc / SIG-LOC negatives, the guns' light_compatibility rows plus a no-row light and a discontinued light, fake 3.6 and 3.9 P320 slides with variants sig-pro / none / no cut, fake P320 grip modules in each of the four housing classes, with grip_rail_type picatinny and one with none). One table, one row per gun plus FCU:
- slide verdicts for 3.6 and 3.9 against the stock grip and a picked p320-compact / p320-xcompact grip;
- grips offered: 3.9 build -> all four classes; 3.6 build (XCompact, or a picked 3.6 slide) -> xcompact only; FCU no slide -> all;
- optics: stock -> exactly the 15 by product id, none of the negatives; picked slide sig-pro -> same 15; 'none' -> none + its line; no cut -> data-gap line; FCU no slide -> its line;
- lights: gun build no grip -> the gun's distinct lights, no-row light excluded; picked picatinny grip -> the distinct 1913 lights; picked no-rail grip -> none + its line; FCU no grip -> its line;
- /l/ share page gives the same verdicts as the Armory for one P320 gun build and one P320 FCU build;
- js/build-fit-line.js renders nothing for a P320 build, unchanged for a P365 build.
- P365: one XMACRO build's optics, lights, slide fit, grips offered and "Data gap" line identical before/after.

guide-editor.test.mjs pattern (page script run for real):
- tile enabled on a preview / localhost hostname, disabled "Coming soon" on gunforma.com;
- P320 model step shows the five guns + FCU, not the unworked guns; P365 model step unchanged;
- the ~:1280 exemption applies to P320 only.

Deploy preview, today's data (before db push), off the apex:
- P320 opens; five model cards + FCU render; Legion still 4.6″ and Compact no cut until the migration.
- Optics: the 15 on the four sig-pro guns; none on the Compact until the migration.
- Lights: 25 live per gun. FCU: both "Pick a …" lines show. Slide and grip lists empty without errors.
On gunforma.com the tile still says "Coming soon".

## Done means
- PR updated; top: plain-English summary for Alex and any STOP items.
- Repo copy of claude/p320-model-matrix-2026-12-10.md identical to Appendix A.
- Migration file (not applied), seed.sql diff, reader tables, rolled-back proof output, the 3f tables, tests passing, check-all.sh green on the preview, preview screenshots, the Compact notes before/after.
```

After merge: Alex says go, Claude Code runs `supabase db push`, Claude reads back the Compact cut, sig-pro, the Legion barrel and romeo1pro notes, dry-runs one P320 slide, Alex adds the first real slide, and Claude checks the Armory on a deploy preview.

Next prompts (not now): parts catalog judges optics/lights by cut and rail; "Fits your build" line handles P320; P365 Armory light fit; `fcu` product category; flip the P320 tile public once 20+ grips are in.

---

## Appendix A — P320 model matrix and rulings (copy of `claude/p320-model-matrix-2026-12-10.md`, 2026-12-10)

### Model matrix

| Model | Gun slug | Housing class | Slide / barrel (nominal) | Mags | Grip | Optic cut | Rail | Rear sight |
|---|---|---|---|---|---|---|---|---|
| P320 Compact (9mm, 320C-9-BSSP-MS-MA) | p320-compact | p320-compact | 3.9 / 3.9 | 15+1 (17, 21 fit extended) | Polymer | sig-pro | 1913 | Dovetail; stays when a dot is mounted |
| P320 XCompact | p320-xcompact | p320-xcompact | 3.6 / 3.6 | 15+1 (17, 21 fit extended) | Polymer | sig-pro | 1913 | Rides the cover plate (SIG 3.6" slide page: removable optics plate); confirm with a photo |
| P320 M18 (Carry) | p320-m18 | p320-carry | 3.9 / 3.9 | 21+1 | Polymer | sig-pro | 1913 | Rides the cover plate; manual safety (fit rule is note-only) |
| P320 XCarry | p320-xcarry | p320-xcarry | 3.9 / 3.9 | 17+1 | Polymer | sig-pro | 1913 | Rides the cover plate (SIG XCarry page: rear sight plate assembly) |
| P320 XCarry Legion | p320-xcarry-legion | p320-xcarry | 3.9 / 3.9, threaded | 17+1 | TXG Polymer | sig-pro | 1913 | Rides the cover plate; no Legion-specific SIG page says so, confirm with a photo |

Not worked: Full Size, XFull, M17, XFive Legion, XFive Legion DH3 (seeded 2026-08-01, left alone until Alex starts those classes).

Legion barrel length: threaded barrels are filed at the slide's nominal length (12-08 rule), so Legion = 3.9 threaded and 4.6 overall goes in notes. (At 4.6 the catalog's barrel filter showed the Legion no barrels; 3.9 fixes that.)

`guns` has no rail or magazine-family column; the Armory card reads those from `armory_blurb`.

### Recoil-spring labels (approved, Alex 12-10)
- 3.6": `P320 XCompact/Subcompact Recoil Spring Assembly` (SIG RSA-320SC-9-357-40)
- 3.9": `P320C/CA/M18 Recoil Spring Assembly` (SIG KIT-320C-9-RECOIL-SPRING; also serves the 4.6" overall threaded barrel)

### Slide fit rule (production housing_classes)
A slide fits a grip when slide_length_in >= the housing class's min_slide_length_in. Production: p320-xcompact 3.6; p320-compact, p320-carry, p320-xcarry 3.9.
- 3.6" slide: fits p320-xcompact only.
- 3.9" slide: fits all four.
In the Armory the grip is the picked grip module if there is one, otherwise the gun's stock housing class.

### Armory rules for P320 (Alex 12-10)
- Fit rules live in js/armory-fit.js. The Armory page, js/armory-share.js (/l/) and js/build-fit-line.js feed it; /l/ must match the Armory. "Fits your build" shows nothing for P320 builds until a later PR.
- Optics by cut: picked slide's variant optic_cut first, else the gun's gun_optic_cuts; FCU with no slide -> "Pick a slide to see which optics fit." Do not tag optics p320.
- Lights by rail, same order: picked grip's grip_rail_type first (picatinny -> distinct 1913 lights; none -> "This grip module has no rail."), else the gun's own light_compatibility rows (28 per gun, 25 live); FCU with no grip -> "Pick a grip module to see which lights fit." Do not tag lights p320.
- Grip modules: on a P320 build, offer any P320 grip module the build's slide fits (3.9 -> all four classes; 3.6 -> XCompact only), not only the gun's own size.
- Platform-filter exemptions apply to P320 builds only; P365 unchanged.
- Model step: five worked guns + "Just the FCU".
- P320 tile gated off the apex (browser copy of isApex; www redirects to the apex); public via p320Open() once 20+ grips are in.
- Slides, grips, barrels, comps stay platform-isolated.

### Catalog optics that fit sig-pro direct (production 12-10, 15 live)
- romeo1pro (4): SIG Romeo1Pro, Romeo2, Romeo2 Large Shroud, Romeo3Pro.
- deltapoint-pro (11): Leupold DeltaPoint Pro, SIG Romeo-X Pro, Romeo-X Enclosed Pro, Romeo RS Pro, EOTech EFLX, EFLX CE, Osight SE DPP, Vortex Defender ST, Defender ST Enclosed, Defender XL, Venom Enclosed.
- Spot-check against makers before P320 goes public: Venom Enclosed, Defender XL, Romeo3Pro.

### Optic rulings
1. One cut for every worked P320: `sig-pro`. Footprints, both direct: `romeo1pro`, `deltapoint-pro`. ROMEO2 is not a separate footprint.
2. `delta-point` is not used on P320. Any slide cut to the PRO pocket is `sig-pro`, whatever the rear sight does.
3. Rear-sight behaviour is not a second cut; it goes in gun notes / `armory_blurb` and slide variant labels.
4. RMR is not entered on any gun for now. SIG's newer PRO-CUT slide pages list RMR "requires sealing plate" (SIG 1303084-R, sold separately). RMR status: XCompact SIG-sourced; XCarry per Alex 12-10 (current SIG page); Legion per SIG copy quoted by retailers; Compact per Alex 12-10 via SIG's 3.9" non-X slide page; M18 unverified. Don't enter RMR holes as fact without a SIG or maker source.
5. No plate fit level yet. When RMR is entered it is a `via-plate` fit, verified only where a SIG page carries the sealing-plate line.
6. SIG-LOC PRO gets its own cut `sig-loc-pro` (footprints sig-loc-pro, romeo1pro, deltapoint-pro), later. Don't enter SIG-LOC PRO slides until it exists.
7. Aftermarket multi-pattern slides: several cuts per variant, separate schema PR.
8. M18 military-style slide (ROMEO-M17, SIG-LOC) is not `sig-pro`; don't file it as such.

### Adding slides (after PR #326 merges and db push)
- Any PRO-pocket slide: optic_cut `sig-pro`; rear-sight behaviour in the variant label ("PRO cut, rear sight on cover plate" / "PRO cut, dovetail rear").
- Slide fit per the rule above. Fit tiers stay NULL on P320. Spring label fills itself.
- Skip SIG-LOC PRO slides and M18 military-style slides.

### Still open
- Spot-check the three optics above.
- RMR on the Compact and M18; whether the sealing plate ships with any gun.
- Photos of the cover-plate rear sight on the XCompact and Legion.
- Later prompts: sig-loc-pro; several cuts per variant; parts catalog by cut and rail; "Fits your build" for P320; `fcu` category; P320 gun hubs.
