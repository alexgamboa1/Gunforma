# Claude Code prompt — let P320 slide and barrel lengths save — 2026-12-08

**Status:** folded into PR #321 (platform isolation) at Alex's request. This file is the acceptance spec for that half of #321: the review before merging (`review-pr-321.md`) checks #321 against it line by line.

## Problem
`slide_specs.slide_length_valid` and `barrel_specs.barrel_length_valid` are hardcoded P365 lists: `CHECK (length IN (3.1, 3.7, 4.3))`. No P320 slide or barrel (3.6 / 3.9) can be saved, even though PR #320 registers those lengths in `platform_part_lengths`.

Audited in production 12-08: these two are the **only** CHECK constraints or functions in the public schema that hardcode 3.1 / 3.7 / 4.3. `create_product()` has no length list. `spec_field_rules` has no allowed-value lists for slide or barrel length.

## Fix (Alex approved 12-08)
Drop both CHECKs. They duplicate a better guard: the `set_part_class` trigger already looks the length up in `platform_part_lengths` **per platform** and raises "No slide class registered for platform … at … in" when it isn't there. Dropping the hardcoded list makes that table the single source of valid lengths, so adding the Full (4.7) and XFive (5.0) classes later needs data only, not another constraint change.

```sql
alter table slide_specs drop constraint slide_length_valid;
alter table barrel_specs drop constraint barrel_length_valid;
```

Ship as a migration through a PR and `supabase db push`, not ad hoc.

## Required proof (all four must be shown, not just "a 4.0in barrel is refused")
Through `create_product()` (dry run or inside a rolled-back transaction):
1. A **P365 3.7 slide** still saves and gets `slide_class = 'xl'`, `fit_tier = 'xmacro'`. (Proves P365 is unchanged.)
2. A **P320 3.9 slide** saves and gets `slide_class = 'p320-39in'`, `fit_tier = NULL`. (Proves the fix.)
3. A **P320 4.7 slide** is **rejected** by the trigger with the readable message (4.7 isn't registered for P320 yet). (Proves the guard still guards.)
4. A **P365 3.9 slide** is **rejected** (3.9 isn't registered for P365). (Proves lengths are per platform, not global.)
Plus the same four for barrels (3.7 P365 saves as `xl`; 3.9 P320 saves as `p320-39in`; 4.7 P320 rejected; 3.9 P365 rejected).

## Keep
`slide_barrel_not_longer` (barrel ≤ slide on slide products). Slide products with an included barrel are entered at the slide's length, threaded included, so it still holds.

## Outside the database (check, don't assume)
The database is clean, but the site may have its own P365-only length lists:
- the admin add-part form (`gunforma-admin-part.html`): any slide/barrel length dropdown, datalist, validation or placeholder limited to 3.1 / 3.7 / 4.3;
- the parts catalog and Armory filters or labels keyed on those three lengths (e.g. "3.1 / 3.7 / 4.3" chips, a length→model map);
- `netlify/functions/*` and `js/*` that map a length to a P365 model name.
grep for `3.1`, `3.7`, `4.3`, `slide_length`, `barrel_length` and report every hit with file:line and whether a P320 part would be blocked or mislabelled. Fix the admin form in this PR if it blocks entry; list the rest for the optics/lights PR or a follow-up.

## After it's live
Update CLAUDE.md and claude/todo.md to drop the "P320 slides/barrels can't be saved" note.
