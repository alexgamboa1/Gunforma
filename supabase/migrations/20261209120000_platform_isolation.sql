-- Platform isolation: P365 and P320 parts never match each other.
-- Alex, 2026-12-08: "P365 and P320 parts never combine. Only optics (by
-- optic cut / footprint) and lights (by rail) cross platforms." This must
-- ship before any P320 grip module, slide, barrel or comp is added.
--
-- What was wrong (audited against production 2026-12-08): the three
-- part-to-part fit views cross-join every part against every part and judge
-- by length or thread pitch alone. Once a P320 part exists:
--   * v_slide_frame_fit would call the 12 P365 4.3in slides a fit on every
--     P320 Compact/Carry/XCarry grip ("Slide overhangs the grip. Intentional
--     and fine."), and a P320 3.9in slide a fit on P365 X/XL/XMACRO grips.
--   * v_comp_barrel_fit would call the 10 P365 1/2x28 comps a fit on every
--     P320 threaded barrel.
--   * v_barrel_slide_fit is safe only by coincidence (P365 3.1/3.7/4.3 vs
--     P320 3.6/3.9 are never equal), and emits cross-platform 'unknown' rows
--     for a slide with no barrel length.
--
-- In order:
--
-- 1. P320 LENGTHS. slide_length_valid and barrel_length_valid allowed only
--    3.1/3.7/4.3, so no P320 slide or barrel could be saved. They are
--    dropped: platform_part_lengths is the rule, enforced per platform by
--    set_part_class() (it raises on any length the platform has not
--    registered). The P320 registers 3.6 and 3.9 since
--    20261208180000_p320_compact_carry_classes.sql. This comes first so the
--    fixture test (supabase/tests/platform-isolation.sql) can use a real
--    3.9in P320 barrel.
--
-- 2. housing_classes.platform_id, NOT NULL. Backfill: p320-* -> p320,
--    everything else -> p365. Before this a P320 class was told apart only
--    by its name prefix.
--
-- 3. GUARDS. A slide or barrel's platform_id, and a grip module's housing
--    class's platform, must be among the part's product_platforms:
--    enforce_spec_platform(), BEFORE INSERT/UPDATE on slide_specs,
--    barrel_specs and frame_specs. create_product() writes product_platforms
--    before the spec sheet, so it refuses a P365 grip filed in a P320 class
--    (or the reverse) in words, at the save. The other direction, a
--    product_platforms row removed or changed out from under a spec sheet,
--    is a DEFERRED constraint trigger, so swapping a platform inside one
--    transaction (delete, then insert) still works.
--
-- 4. THE VIEWS. Same columns, same verdicts, one added condition each.
--    A cross-platform pair produces NO ROW AT ALL (not a "doesn't fit" row),
--    so nothing downstream can show one:
--      v_slide_frame_fit   slide_specs.platform_id = the grip class's platform
--      v_barrel_slide_fit  barrel_specs.platform_id = slide_specs.platform_id
--      v_comp_barrel_fit   the comp's product_platforms include the barrel's
--                          platform_id (compensator_specs has no platform)
--    Slides and barrels use their own platform_id, not product_platforms:
--    each belongs to exactly one platform, and the guard in 3 holds it to
--    product_platforms. v_optic_slide_variant_fit and v_frame_light_fit stay
--    cross-platform: optics and lights are the intended crossover.
--
-- Every live product is on the P365 only (312 products, one
-- product_platforms row each), so no existing fit row changes. Measured
-- before: v_slide_frame_fit 2860 rows (2104 fits), v_barrel_slide_fit 1650
-- (301 fits), v_comp_barrel_fit 360 (56 fits). The migration refuses to
-- finish if any of those counts moves, or if a live row already breaks a
-- guard. On a fresh database (no rows) every count is zero both sides.

-- ------------------------------------------------------------ 1. lengths

alter table public.slide_specs  drop constraint if exists slide_length_valid;
alter table public.barrel_specs drop constraint if exists barrel_length_valid;

-- ------------------------------------------------ before: fit row counts

create temp table _iso_before as
select (select count(*) from public.v_slide_frame_fit)                       as sff,
       (select count(*) from public.v_slide_frame_fit where fits)             as sff_fits,
       (select count(*) from public.v_barrel_slide_fit)                       as bsf,
       (select count(*) from public.v_barrel_slide_fit where fit_status = 'fits') as bsf_fits,
       (select count(*) from public.v_comp_barrel_fit)                        as cbf,
       (select count(*) from public.v_comp_barrel_fit where fit_status = 'fits')  as cbf_fits;

-- ------------------------------------- 2. housing_classes.platform_id

alter table public.housing_classes
  add column if not exists platform_id uuid references public.platforms (id);

update public.housing_classes hc
   set platform_id = p.id
  from public.platforms p
 where hc.platform_id is null
   and p.slug = case when hc.housing_class like 'p320-%' then 'p320' else 'p365' end;

do $$
begin
  if exists (select 1 from public.housing_classes where platform_id is null) then
    raise exception 'platform isolation: housing classes left without a platform: %',
      (select string_agg(housing_class, ', ') from public.housing_classes where platform_id is null);
  end if;
end $$;

alter table public.housing_classes alter column platform_id set not null;

comment on column public.housing_classes.platform_id is
  'The pistol this grip class belongs to. A grip module filed in this class must be listed on this platform (enforce_spec_platform); v_slide_frame_fit pairs it only with slides of this platform.';

-- --------------------------------------------- live rows break no guard

do $$
declare n integer;
begin
  select count(*) into n from (
    select f.product_id from public.frame_specs f
      join public.housing_classes hc on hc.housing_class = f.housing_class
     where not exists (select 1 from public.product_platforms pp
                        where pp.product_id = f.product_id and pp.platform_id = hc.platform_id)
    union all
    select s.product_id from public.slide_specs s
     where not exists (select 1 from public.product_platforms pp
                        where pp.product_id = s.product_id and pp.platform_id = s.platform_id)
    union all
    select b.product_id from public.barrel_specs b
     where not exists (select 1 from public.product_platforms pp
                        where pp.product_id = b.product_id and pp.platform_id = b.platform_id)
  ) bad;
  if n > 0 then
    raise exception 'platform isolation: % spec rows are filed on a platform their product is not listed for; fix the data first', n;
  end if;
end $$;

-- -------------------------------------------------------------- 3. guards

create or replace function public.enforce_spec_platform()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_platform uuid;
  v_name     text;
  v_listed   text;
begin
  if tg_table_name = 'frame_specs' then
    select platform_id into v_platform from housing_classes where housing_class = new.housing_class;
  else
    v_platform := new.platform_id;
  end if;

  -- An unknown housing class is the foreign key's to report, not ours.
  if v_platform is null then
    return new;
  end if;

  if not exists (select 1 from product_platforms
                  where product_id = new.product_id and platform_id = v_platform) then
    select name into v_name from platforms where id = v_platform;
    select coalesce(string_agg(pl.name, ', ' order by pl.name), 'no platform') into v_listed
      from product_platforms pp join platforms pl on pl.id = pp.platform_id
     where pp.product_id = new.product_id;
    if tg_table_name = 'frame_specs' then
      raise exception
        'Grip module class "%" is a % class, but this part is listed for %. P365 and P320 parts never mix: list the part on the %, or choose a % class.',
        new.housing_class, v_name, v_listed, v_name, v_listed
        using errcode = 'check_violation';
    else
      raise exception
        'This % is for the %, but the part is listed for %. P365 and P320 parts never mix.',
        case tg_table_name when 'slide_specs' then 'slide' else 'barrel' end, v_name, v_listed
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists frame_specs_platform  on public.frame_specs;
drop trigger if exists slide_specs_platform  on public.slide_specs;
drop trigger if exists barrel_specs_platform on public.barrel_specs;

create trigger frame_specs_platform
  before insert or update of housing_class, product_id on public.frame_specs
  for each row execute function public.enforce_spec_platform();
create trigger slide_specs_platform
  before insert or update of platform_id, product_id on public.slide_specs
  for each row execute function public.enforce_spec_platform();
create trigger barrel_specs_platform
  before insert or update of platform_id, product_id on public.barrel_specs
  for each row execute function public.enforce_spec_platform();

create or replace function public.enforce_platform_kept()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (select 1 from frame_specs f join housing_classes hc on hc.housing_class = f.housing_class
              where f.product_id = old.product_id
                and not exists (select 1 from product_platforms pp
                                 where pp.product_id = f.product_id and pp.platform_id = hc.platform_id))
  or exists (select 1 from slide_specs s
              where s.product_id = old.product_id
                and not exists (select 1 from product_platforms pp
                                 where pp.product_id = s.product_id and pp.platform_id = s.platform_id))
  or exists (select 1 from barrel_specs b
              where b.product_id = old.product_id
                and not exists (select 1 from product_platforms pp
                                 where pp.product_id = b.product_id and pp.platform_id = b.platform_id))
  then
    raise exception
      'This part''s spec sheet is filed on a platform it would no longer be listed for. Change the spec sheet''s platform (or grip class) first.'
      using errcode = 'check_violation';
  end if;
  return null;
end $$;

drop trigger if exists product_platforms_keep_spec_platform on public.product_platforms;
create constraint trigger product_platforms_keep_spec_platform
  after delete or update on public.product_platforms
  deferrable initially deferred
  for each row execute function public.enforce_platform_kept();

revoke all on function public.enforce_spec_platform() from public, anon, authenticated;
revoke all on function public.enforce_platform_kept() from public, anon, authenticated;

-- --------------------------------------------------------------- 4. views

create or replace view public.v_slide_frame_fit with (security_invoker = true) as
 select sl.product_id as slide_product_id,
        fr.product_id as frame_product_id,
        sl.slide_length_in,
        sl.slide_class,
        fr.housing_class,
        hc.min_slide_length_in,
        (sl.slide_length_in >= hc.min_slide_length_in) as fits,
        case
          when sl.slide_length_in < hc.min_slide_length_in then 'Grip module extends past the slide. Not a usable build.'::text
          when sl.slide_length_in > hc.min_slide_length_in then 'Slide overhangs the grip. Intentional and fine.'::text
          else 'Flush fit.'::text
        end as verdict
   from public.slide_specs sl
  cross join public.frame_specs fr
   join public.housing_classes hc on hc.housing_class = fr.housing_class
  where sl.platform_id = hc.platform_id;

create or replace view public.v_barrel_slide_fit with (security_invoker = true) as
 select b.product_id as barrel_product_id,
        s.product_id as slide_product_id,
        b.barrel_length_in,
        s.barrel_length_in as slide_barrel_length_in,
        b.barrel_type,
        case
          when s.barrel_length_in is null then 'unknown'::text
          when exists (select 1 from public.barrel_slide_requirements r where r.barrel_product_id = b.product_id)
           and not exists (select 1 from public.barrel_slide_requirements r
                            where r.barrel_product_id = b.product_id and r.slide_product_id = s.product_id) then 'blocked'::text
          when b.barrel_length_in <> s.barrel_length_in then 'length-mismatch'::text
          when b.bore_profile is distinct from s.bore_profile then 'profile-mismatch'::text
          when b.barrel_type = any (array['threaded'::public.barrel_type, 'threaded-and-ported'::public.barrel_type])
           and s.threaded_barrel_ok is false then 'threaded-not-allowed'::text
          when b.barrel_type = any (array['ported'::public.barrel_type, 'threaded-and-ported'::public.barrel_type])
           and s.ported_barrel_ok is false then 'ported-not-allowed'::text
          when s.has_lci is true and b.is_lci is not true then 'lci-barrel-required'::text
          else 'fits'::text
        end as fit_status,
        case
          when s.barrel_length_in is null then 'Slide barrel length not recorded. Verify before building.'::text
          when exists (select 1 from public.barrel_slide_requirements r where r.barrel_product_id = b.product_id)
           and not exists (select 1 from public.barrel_slide_requirements r
                            where r.barrel_product_id = b.product_id and r.slide_product_id = s.product_id) then 'Maker specifies this barrel for other slides only. Do not build.'::text
          when b.barrel_length_in <> s.barrel_length_in then 'Barrel length does not match the slide.'::text
          when b.bore_profile is distinct from s.bore_profile then 'Norsso bull-barrel slides take Norsso bull barrels only.'::text
          when b.barrel_type = any (array['threaded'::public.barrel_type, 'threaded-and-ported'::public.barrel_type])
           and s.threaded_barrel_ok is false then 'This slide''s maker says threaded barrels don''t fit.'::text
          when b.barrel_type = any (array['ported'::public.barrel_type, 'threaded-and-ported'::public.barrel_type])
           and s.ported_barrel_ok is false then 'This slide''s maker says ported barrels must not be used.'::text
          when s.has_lci is true and b.is_lci is not true then 'This slide has a loaded chamber indicator lever, and this barrel has no LCI cut. It won''t go into battery until the lever is removed.'::text
          when b.barrel_type = any (array['threaded'::public.barrel_type, 'threaded-and-ported'::public.barrel_type])
           and s.threaded_barrel_ok is null then 'Compatible by length; the maker doesn''t state threaded fit.'::text
          when b.barrel_type = 'standard'::public.barrel_type and s.comp_style = 'ported_barrel'::public.comp_style then 'Fits — no comp effect; designed for the matching ported barrel.'::text
          else 'Compatible.'::text
        end as verdict
   from public.barrel_specs b
  cross join public.slide_specs s
  where b.platform_id = s.platform_id;

create or replace view public.v_comp_barrel_fit with (security_invoker = true) as
 select c.product_id as comp_product_id,
        b.product_id as barrel_product_id,
        c.thread_pitch as comp_thread_pitch,
        b.thread_pitch as barrel_thread_pitch,
        case
          when c.comes_with_barrel then 'kit-barrel-only'::text
          when b.barrel_type <> all (array['threaded'::public.barrel_type, 'threaded-and-ported'::public.barrel_type]) then 'needs-threaded-barrel'::text
          when c.thread_pitch is null or b.thread_pitch is null then 'pitch-not-stated'::text
          when c.thread_pitch <> b.thread_pitch then 'thread-mismatch'::text
          else 'fits'::text
        end as fit_status
   from public.compensator_specs c
  cross join public.barrel_specs b
  where exists (select 1 from public.product_platforms pp
                 where pp.product_id = c.product_id and pp.platform_id = b.platform_id);

-- ------------------------------------------- after: nothing live moved

do $$
declare b record;
begin
  select * into b from _iso_before;
  if (select count(*) from public.v_slide_frame_fit) <> b.sff
  or (select count(*) from public.v_slide_frame_fit where fits) <> b.sff_fits
  or (select count(*) from public.v_barrel_slide_fit) <> b.bsf
  or (select count(*) from public.v_barrel_slide_fit where fit_status = 'fits') <> b.bsf_fits
  or (select count(*) from public.v_comp_barrel_fit) <> b.cbf
  or (select count(*) from public.v_comp_barrel_fit where fit_status = 'fits') <> b.cbf_fits then
    raise exception 'platform isolation: an existing fit row count changed (before: %); every live part is P365, so none should',
      row_to_json(b);
  end if;
  raise notice 'platform isolation: fit counts unchanged (%)', row_to_json(b);
end $$;

drop table _iso_before;
