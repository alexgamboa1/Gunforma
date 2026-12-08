# Claude Code prompt — delete the P320 AXG Legion gun row — 2026-12-08

Run **after PR #321 (platform isolation) is merged and pushed**. Own small PR.

Alex approved 12-08 ("delete it"). Reason: the row was seeded 2026-08-01 with the P320 platform, not from Alex's information. Rule: the P320 catalog holds only what Alex has confirmed.

Scope: **only** `guns.slug = 'p320-axg-legion'`. Do not touch `p320-xfive-legion-dh3` or any other row (Alex has not approved those).

## Before
Audited in chat 12-08: nothing references the row (gun_stock_parts, platform_skus, light_compatibility, gun_optic_cuts, gun_guides, guides, builds: all 0). Re-check that right before deleting; if any count is now non-zero, stop and report.

```sql
select id, slug, name, housing_class from guns where slug = 'p320-axg-legion';
-- reference counts (all must be 0)
```

## Delete
Ship as a migration through a PR, the same way as #320 and #321. On an empty database it should no-op.
```sql
delete from guns where slug = 'p320-axg-legion';
```
Also remove the row from `supabase/seed.sql` if it's there.

## After
- Read back: no `p320-axg-legion`; the P320 has 10 gun rows; `p320-carry` contains only P320 M18 (Carry).
- Remove the AXG Legion questions from `claude/todo.md` and CLAUDE.md.
- grep the repo for `p320-axg-legion` / "AXG Legion" in P320 code paths and report any hits (expect none; P365 AXG references are unrelated and stay).
