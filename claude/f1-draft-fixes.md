# F1 draft fixes: PR #297 (best-p365-fuse-slides)

Put this file in the repo as `claude/f1-draft-fixes.md` and tell Claude Code: "Read claude/f1-draft-fixes.md, apply it to PR #297, don't merge."

Alex's True/False answers (2026-11-25) plus the review of the draft as pushed on 11-25 (commit 27e5768). Change only what's listed. Keep every block, slug and count not mentioned.

---

## 1. True/False answers
1. **True.** The Arc Division Reactor 365F is a FUSE slide (4.3" slide and barrel). Keep it.
2. **Arc barrel wording.** Never call it a "Chunk Port barrel". Use "its matched ported Reactor barrel, similar to a chunk-port slide and barrel setup". Change these places:
   - picks line: `Slide and Chunk Port barrel in one kit` → `Slide and matched ported Reactor barrel in one kit`
   - rank card `best=` label → `Slide and matched ported barrel kit`
   - rank card line `~ Chunk Port (front port); ...` → `~ Ported slide with a matched ported Reactor barrel, similar to a chunk-port setup; the factory P365 FUSE slide is unported`
   - prose: "comes with its Chunk Port barrel" → "comes with its matched ported Reactor barrel"
   - decision table Arc row, "Port style" cell: `Ported (similar to chunk port)`
3. **True.** The three Norsso EDC slides share every spec; they differ in slide design. The current Rail EDC sentence says this. Keep it.
4. **Internals.** Add this FAQ (it covers the "p365 fuse slide assembly" keyword):
   > Q: Is a P365 FUSE slide sold as a complete assembly?
   > A: Aftermarket P365 FUSE slides are generally sold without internals, so plan on moving your factory internals over or buying an internals kit. Arc Division states the Reactor 365F kit doesn't include an internal parts kit.

## 2. Review fixes
1. **Answer block, the threaded count is wrong.** It says "four plain slides take threaded barrels", but seven do (the plain four plus the three Fdez Werx slides; the FAQ already says seven). Rewrite the last sentence: "The barrel sets them apart: seven take a threaded barrel, the four Norsso C-Port and E Port slides take a matched ported barrel, and one kit ships with its own." Recheck 40–60 words.
2. **Remove the holster sentence** on the Fdez Werx P365 FUSE 4.3" card ("fits FUSE holsters and open-end Macro holsters, with adjustable retention recommended"). Holster claims are out of scope. Replace it with: "Per Fdez Werx, it fits all P365 FCUs and grip modules."
3. **No repeated card lines.** "= Unported, like the factory P365 FUSE slide" appears on all 4 plain cards, and the same `~` port line repeats on the 3 Fdez cards and the 2 cards in each Norsso pair. Say it once in the group's intro sentence (most already do) and drop the repeated line. Keep a `~`/`=` line only where it differs within the group (e.g. "lightening cuts" vs "no lightening cuts"). If a card ends up with no lines, the `::rank` card stands without them; check the renderer allows that, and if it requires a line, use the one fact unique to that slide.
4. **Delete** "None of the 12 appears in a Gunforma build yet." (filler, and negative).
5. **FUSE Comp FAQ:** add the spring. "Yes, with a 4.3" FUSE barrel and the P365-FUSE recoil spring assembly. The FUSE Comp's stock barrel is 3.7", and these 12 slides take 4.3" barrels."
6. **Frame-fit intro:** "because the slide rides on the fire control unit, not the grip" isn't from a catalog row. Change it to "because the P365 slide mounts to the fire control unit (FCU), and every P365 grip size holds the same FCU", or drop the clause.
7. **Optic cut (still open).** In Step 2 you listed RMSc for every group, and RMSc or SIG-LOC Compact for Fdez Werx. Check the variant-level optic cut data (`gun_optic_cuts`, variant optic cut, `v_optic_slide_variant_fit`). If it's stored, add an "Optic cut" column to the decision table and an optic-cut FAQ. If it isn't stored, report that and leave it out.

## 3. Then
Run `check-all.sh`, push to PR #297, and send Alex the preview link plus a one-paragraph list of what changed. Don't merge.
