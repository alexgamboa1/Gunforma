# P320 model matrix and rulings (2026-12-10)

The same text as Appendix A of `claude/prompts/p320-optic-db-and-armory.md` (rev 6). Keep the two identical.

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
