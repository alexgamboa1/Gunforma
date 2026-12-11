# P320 model matrix and optic rulings (2026-12-10)

Source of truth for the five worked P320 guns. Where this disagrees with `p320-data-input-spec-2026-12-07.md`, `claude/prompts/p320-compact-class-batch.md` or the 12-08 status table, this doc wins. Rulings are Alex's, 12-09 and 12-10.

**Current build prompt: `claude/prompts/p320-optic-db-and-armory.md` (rev 5)** (DB optic fixes + add-a-part + Armory takes P320). `claude/prompts/p320-grip-lights-and-spring-label.md` is parked. Hand Claude Code the project copy, not a downloaded file.

## Model matrix

| Model | Gun slug | Housing class | Slide / barrel (nominal) | Mags | Grip | Optic cut | Rail | Rear sight |
|---|---|---|---|---|---|---|---|---|
| P320 Compact (9mm, 320C-9-BSSP-MS-MA) | p320-compact | p320-compact | 3.9 / 3.9 | 15+1 (17, 21 fit extended) | Polymer | sig-pro | 1913 | Dovetail; stays when a dot is mounted |
| P320 XCompact | p320-xcompact | p320-xcompact | 3.6 / 3.6 | 15+1 (17, 21 fit extended) | Polymer | sig-pro | 1913 | Rides the cover plate (SIG 3.6" slide page: removable optics plate); confirm with a photo |
| P320 M18 (Carry) | p320-m18 | p320-carry | 3.9 / 3.9 | 21+1 | Polymer | sig-pro | 1913 | Rides the cover plate; manual safety (fit rule is note-only) |
| P320 XCarry | p320-xcarry | p320-xcarry | 3.9 / 3.9 | 17+1 | Polymer | sig-pro | 1913 | Rides the cover plate (SIG XCarry page: rear sight plate assembly) |
| P320 XCarry Legion | p320-xcarry-legion | p320-xcarry | 3.9 / 3.9, threaded | 17+1 | TXG Polymer | sig-pro | 1913 | Rides the cover plate; no Legion-specific SIG page says so, confirm with a photo |

Not worked: Full Size, XFull, M17, XFive Legion, XFive Legion DH3 (seeded 2026-08-01, left alone until Alex starts those classes).

Legion barrel length: threaded barrels are filed at the slide's nominal length (12-08 rule), so Legion = 3.9 threaded and 4.6 overall goes in notes.

`guns` has no rail or magazine-family column; the Armory card reads those from `armory_blurb`.

## Slide fit rule (from production housing_classes, 12-10)
A slide fits a grip when slide_length_in >= the housing class's min_slide_length_in (same rule as the v_slide_frame_fit view, within one platform). Production: p320-xcompact 3.6; p320-compact, p320-carry, p320-xcarry 3.9. So:
- 3.6" slide: fits p320-xcompact only (on a Compact grip the dust cover sticks out past it).
- 3.9" slide: fits all four (on an XCompact grip it overhangs, which is fine).
In the Armory the grip is the picked grip module if there is one, otherwise the gun's stock housing class.

## Armory rules for P320 (Alex 12-10)
- Fit rules live in js/armory-fit.js (the one verdict module). The Armory page, js/armory-share.js (/l/) and js/build-fit-line.js all feed it; /l/ must match the Armory. The product page "Fits your build" line shows nothing for P320 builds until a later PR.
- Optics are judged by cut, not platform tag: picked slide's variant optic_cut first, else the gun's gun_optic_cuts; FCU with no slide -> "Pick a slide to see which optics fit." Do not tag optics p320.
- Lights are judged by rail, not platform tag, in the same order: picked grip module's grip_rail_type first (picatinny -> distinct 1913 lights from light_compatibility; none -> no lights, "This grip module has no rail."), else the chosen gun's own light_compatibility rows (28 per gun, 25 live); FCU with no grip -> "Pick a grip module to see which lights fit." Do not tag lights p320.
- Both exemptions from the platform filter apply to P320 builds only; P365 stays as today.
- P320 model step: the five worked guns plus a "Just the FCU" card, like P365.
- The P320 tile is gated like Field Notes drafts (browser copy of isApex in js/site-url.js; www.gunforma.com counts as the apex if it doesn't redirect): enabled on previews, branch deploys and netlify dev, "Coming soon" on gunforma.com until Alex flips it (target 20+ grips).
- All other parts (slides, grips, barrels, comps) stay platform-isolated.

## Catalog optics that fit sig-pro direct (production 12-10, 15 live)
- romeo1pro (4): SIG Romeo1Pro, Romeo2, Romeo2 Large Shroud, Romeo3Pro.
- deltapoint-pro (11): Leupold DeltaPoint Pro, SIG Romeo-X Pro, Romeo-X Enclosed Pro, Romeo RS Pro, EOTech EFLX, EFLX CE, Osight SE DPP, Vortex Defender ST, Defender ST Enclosed, Defender XL, Venom Enclosed.
- Spot-check against makers before P320 goes public: Venom Enclosed, Defender XL, Romeo3Pro.

## Production check (read 2026-12-10) — what must change before adding parts
All covered by `claude/prompts/p320-optic-db-and-armory.md` unless noted.

| Item | Production now | Should be |
|---|---|---|
| p320-compact gun_optic_cuts | `none`, note "Per Alex 2026-12-08: no optic cut"; no confidence / source_url | `sig-pro`, verified, SIG Compact page as source |
| p320-compact armory_blurb | "No optic cut" | "PRO optic cut (ROMEO1PRO / DeltaPoint Pro footprint)"; rear sight stays in dovetail |
| sig-pro display_name | "SIG PRO cut (P320, rear sight on cover plate)" | "SIG PRO cut (P320)" |
| sig-pro notes | Rear sight rides the cover plate only | Name both slide styles |
| p320-xcarry-legion barrel_length_in | 4.6 | 3.9 (threaded; 4.6 overall in notes/blurb) |
| romeo1pro footprint notes | "Common on P320/P365 family" | "Not a P365 footprint" |
| Armory P320 tile | Disabled "Coming soon" | Gated off the apex (3a) |
| Armory P320 model step | None | Five worked guns + FCU (3b) |
| Optics in Armory | Platform-tagged p365 only | By cut for P320 (3c) |
| Lights in Armory | Platform-tagged p365 only, no fit logic | By picked grip's rail, else the gun's rows, for P320 (3d) |
| P320 slide-on-grip | Not judged | min_slide_length_in rule (3e) |
| sig-loc-pro optic cut | Missing (the sig-loc-pro footprint row exists) | New cut; later prompt |
| Rear-sight line in blurbs | Not stated | Later, content |

sig-pro footprints in production: two rows, both `direct` (romeo1pro, deltapoint-pro). No RMR. Matches the rulings.

## Optic rulings

1. One cut for every worked P320: `sig-pro`. Footprints, both direct: `romeo1pro`, `deltapoint-pro`. ROMEO2 is not a separate footprint; SIG lists it with the PRO pocket optics.
2. `delta-point` is not used on P320. Any slide cut to the PRO pocket is `sig-pro`, whatever the rear sight does.
3. Rear-sight behaviour is not a second cut. It goes in the gun notes / `armory_blurb` and in slide variant labels. A structured `rear_sight_mount` field waits until adapter plates are catalogued.
4. RMR is **not entered** on any gun for now (Alex 12-10: "go with sig-pro for now"). What we know, for later:
   - SIG's newer PRO-CUT slide pages (3.6, 3.9, 4.7, Spectre) list "ROMEO1-PRO, ROMEO2, DeltaPoint Pro, and RMR (requires sealing plate)". The plate is SIG part 1303084-R, sold separately (about $36); nothing found says it ships with the gun.
   - RMR status by model: XCompact SIG-sourced (3.6" slide page); XCarry per Alex 12-10 (current SIG XCarry page: "ROMEO1PRO, ROMEO2, PRO footprint, and RMR"); Legion SIG copy as quoted by retailers; Compact per Alex 12-10, SIG source only via the 3.9" non-X replacement slide page; M18 unverified.
   - Third parties say many slides from about 2020 have RMR holes (6-40 thread) in the PRO pocket, but not all. Do not enter RMR holes as fact without a SIG or maker source.
5. No plate fit level yet. When RMR is entered, it is a plate fit (production fit value `via-plate`), marked verified only where a SIG page carries the "requires sealing plate" line.
6. SIG-LOC PRO: add a `sig-loc-pro` cut with footprints `sig-loc-pro`, `romeo1pro`, `deltapoint-pro` (SIG: SIG-LOC slides still take plain PRO optics; SIG-LOC optics need a SIG-LOC slide). Until it exists, do not enter SIG-LOC PRO slides.
7. Aftermarket slides cut for several patterns: allow several cuts per variant (schema change, like `gun_optic_cuts`). Separate PR; not needed for the first slides.
8. M18 also exists with a military-style slide and ROMEO-M17 optic (retailers describe SIG-LOC); it is not the commercial 3.9" PRO cut. Do not file it as `sig-pro`.

## Adding slides now
- Any slide cut to the PRO pocket: optic_cut `sig-pro`. Rear-sight behaviour in the variant label, e.g. "PRO cut, rear sight on cover plate" or "PRO cut, dovetail rear".
- Slide fit per the rule above (3.6 -> XCompact only; 3.9 -> all four). Fit tiers stay NULL on P320.
- Wait for `claude/prompts/p320-optic-db-and-armory.md` to merge and be pushed first.
- Skip SIG-LOC PRO slides and M18 military-style slides until their cuts exist.

## Still open
- Spot-check the three optics above against makers.
- RMR on the Compact and M18: SIG support answer, or the underside of the slide.
- Whether the sealing plate ships with any gun.
- Photos to confirm the cover-plate rear sight on the XCompact and Legion.
- Later prompts: sig-loc-pro; several cuts per variant; parts catalog judges optics/lights by cut and rail; "Fits your build" line handles P320; `fcu` product category; P320 gun hubs.
