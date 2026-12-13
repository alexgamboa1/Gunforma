-- norsso-reptile-c-sub-compact-3-6-slide-p320: optic cut RMR (Alex, 2026-12-13).
--
-- The slide was saved on 2026-12-13 with optic_cut NULL (SKU
-- N320SC-REPCOMP-RMR-BLK) — the one blank live slide cut, and the case that
-- made 20261213120000_slide_optic_cut_required.sql. Alex checked Norsso's page
-- (https://norsso.com/slides/p320-reptile-c-sub-compact-slide/): the cut is
-- RMR. Its sibling norsso-reptile-ported-sub-compact-3-6-slide-p320 already
-- carries 'rmr'.
--
-- This is Alex's ruling for THIS slide only. It adds RMR to no other part,
-- adapter or gun row, and adds no optic_cut_footprints row.
--
-- One row, nothing else: no price, photo, default or label change. Keeps its
-- WHERE (sku AND still blank), so a re-run, or a row someone already fixed,
-- updates nothing. On a fresh database (check-migrations replays on an empty
-- schema; seed.sql holds no product_variants) the row does not exist and this
-- returns with a NOTICE, as it does when an rmr variant with that SKU already
-- exists (added by hand on 2026-12-13, see below). Anything else — the row present with a different
-- cut, or more than one row updated — refuses, so the push stops rather than
-- writes the wrong thing.
do $$
declare
  v_n int;
  v_cut text;
  v_rows int;
begin
  select count(*) into v_rows from public.product_variants where sku = 'N320SC-REPCOMP-RMR-BLK';
  if v_rows = 0 then
    raise notice 'norsso_reptile_c_optic_cut_rmr: no variant with SKU N320SC-REPCOMP-RMR-BLK (fresh database); nothing to do';
    return;
  end if;
  -- Since this file was written (and before it was applied) an admin added the
  -- RMR Black variant by hand through add-a-variant, beside the blank original.
  -- Setting the original to 'rmr' now would make two identical variants. The
  -- original is for the new Retire button (20261213140000), not for this file.
  if exists (select 1 from public.product_variants where sku = 'N320SC-REPCOMP-RMR-BLK' and optic_cut = 'rmr') then
    raise notice 'norsso_reptile_c_optic_cut_rmr: an rmr variant with SKU N320SC-REPCOMP-RMR-BLK already exists; the blank original is left for Retire. Nothing written.';
    return;
  end if;
  if v_rows > 1 then
    raise exception 'norsso_reptile_c_optic_cut_rmr: % variants carry SKU N320SC-REPCOMP-RMR-BLK; expected one. Nothing written.', v_rows;
  end if;

  update public.product_variants set optic_cut = 'rmr'
   where sku = 'N320SC-REPCOMP-RMR-BLK' and optic_cut is null;
  get diagnostics v_n = row_count;

  select optic_cut into v_cut from public.product_variants where sku = 'N320SC-REPCOMP-RMR-BLK';
  if v_cut is distinct from 'rmr' then
    raise exception 'norsso_reptile_c_optic_cut_rmr: the variant reads optic_cut % after the update, expected rmr. Nothing written.', coalesce(v_cut, 'NULL');
  end if;
  raise notice 'norsso_reptile_c_optic_cut_rmr: % row(s) updated; optic_cut is rmr', v_n;
end $$;
