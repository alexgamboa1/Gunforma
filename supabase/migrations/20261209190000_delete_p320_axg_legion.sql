-- Delete the P320 AXG Legion gun row (Alex, 2026-12-08: "delete it").
--
-- The row was seeded 2026-08-01 with the P320 platform, not from Alex's
-- information; the P320 catalog holds only what Alex has confirmed.
-- Scope: guns.slug = 'p320-axg-legion' and nothing else. The P365 AXG Legion
-- (p365-axg) and the P320 XFive Legion DH3 are untouched.
--
-- Nothing referenced it on 2026-12-08 (gun_stock_parts, platform_skus,
-- light_compatibility, gun_optic_cuts, gun_guides, guides, builds: all 0 —
-- every foreign key into guns). The block re-checks at apply time and
-- refuses rather than delete a row something now points at. On an empty
-- database (check-migrations) the row does not exist yet and this is a
-- no-op; supabase/seed.sql no longer carries it.

do $$
declare
  v_id   uuid;
  v_refs text;
begin
  select id into v_id from public.guns where slug = 'p320-axg-legion';
  if v_id is null then
    raise notice 'p320-axg-legion: no such row, nothing to delete';
    return;
  end if;

  select string_agg(t || ' ' || n, ', ') into v_refs from (
    select 'gun_stock_parts' t, count(*) n from public.gun_stock_parts where gun_id = v_id
    union all select 'platform_skus', count(*) from public.platform_skus where gun_id = v_id
    union all select 'light_compatibility', count(*) from public.light_compatibility where gun_id = v_id
    union all select 'gun_optic_cuts', count(*) from public.gun_optic_cuts where gun_id = v_id
    union all select 'gun_guides', count(*) from public.gun_guides where gun_id = v_id
    union all select 'guides', count(*) from public.guides where gun_id = v_id
    union all select 'builds', count(*) from public.builds where gun_id = v_id
  ) z where n > 0;
  if v_refs is not null then
    raise exception 'p320-axg-legion is referenced (%); not deleting', v_refs;
  end if;

  delete from public.guns where id = v_id;

  if exists (select 1 from public.guns where slug = 'p320-axg-legion') then
    raise exception 'p320-axg-legion: still present after delete';
  end if;
  if (select array_agg(slug order by slug) from public.guns where housing_class = 'p320-carry') is distinct from array['p320-m18'] then
    raise exception 'p320-carry should now hold only p320-m18, holds %',
      (select array_agg(slug order by slug) from public.guns where housing_class = 'p320-carry');
  end if;
  raise notice 'p320-axg-legion deleted; p320-carry holds only p320-m18';
end $$;
