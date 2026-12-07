-- slide_specs.has_lci: does the slide carry a mechanical loaded chamber
-- indicator (LCI) — the lever SIG fits to its California and Massachusetts
-- P365 slides, which pops up above the slide when a round is chambered.
-- Alex, 2026-12-07.
--
-- Not the same fact as barrel_specs.is_lci. A barrel's LCI is a witness
-- cut in the barrel hood; a slide's LCI is the lever that rides in that
-- cut. Together they decide fit: a barrel WITHOUT the cut won't go into
-- battery in a slide WITH the lever until the lever is removed or
-- shortened (True Precision's non-LCI barrel page says exactly this; SIG
-- lists "Loaded Chamber Indicator: Yes/No" on its slide assemblies).
--
-- 1. The column. NULL = not recorded. Nullable like the other maker facts;
--    the add-a-part form asks Yes / No on every new slide (rule below).
--
-- 2. spec_field_rules (slide, has_lci): required, "Loaded chamber indicator
--    (LCI)". The seed carries the same row for fresh databases.
--
-- 3. Data: every slide in the catalog -> false. Alex reviewed the 55 slides
--    on 2026-12-07 ("P365 Slides LCI Review.xlsx") and set all of them to
--    No. Sources: SIG's spec table for the P365-XL Spectre comp slide says
--    "Loaded Chamber Indicator: No"; no other slide maker's page describes
--    an LCI, and none of the catalog's slides is a California or
--    Massachusetts model. Only NULL rows are touched, so a rerun changes
--    nothing; afterwards no slide row may be NULL.
--
-- 4. v_barrel_slide_fit gains 'lci-barrel-required': the slide has the
--    lever (true) and the barrel has no LCI cut (is_lci not true). It sits
--    after every existing status, so no existing pair changes status; with
--    every slide false today, it matches zero pairs. Every reader asks for
--    fit_status = 'fits' only, so a new non-fits status is simply not
--    listed. Columns are unchanged, so CREATE OR REPLACE keeps the grants.
--
-- Fresh database: spec_field_rules comes from seed.sql after migrations and
-- there are no slides, so blocks 2 and 3 are NOTICEs. Blocks 1 and 4 run
-- everywhere.

-- ── 1) the column ─────────────────────────────────────────────────────────
alter table public.slide_specs add column if not exists has_lci boolean;
comment on column public.slide_specs.has_lci is
  'Mechanical loaded chamber indicator (the CA/MA lever) in the slide. true = has the lever, so the barrel needs an LCI cut (barrel_specs.is_lci); false = no lever; NULL = not recorded.';

-- ── 2) the rule row, 3) the data ──────────────────────────────────────────
do $$
declare
  n_rules  integer;
  n_slides integer;
  n_set    integer;
  n_null   integer;
begin
  select count(*) into n_rules from public.spec_field_rules;
  if n_rules = 0 then
    raise notice 'spec_field_rules is empty (fresh database): seed.sql carries the slide has_lci rule';
  else
    insert into public.spec_field_rules (category, field, requirement, only_when_field, only_when_values, label, sort_order)
    select 'slide', 'has_lci', 'required', null, null, 'Loaded chamber indicator (LCI)', 117
     where not exists (select 1 from public.spec_field_rules where category = 'slide' and field = 'has_lci');
  end if;

  select count(*) into n_slides from public.slide_specs;
  if n_slides = 0 then
    raise notice 'slide_specs is empty (fresh database): no slide LCI data to set';
    return;
  end if;

  update public.slide_specs set has_lci = false where has_lci is null;
  get diagnostics n_set = row_count;

  select count(*) into n_null from public.slide_specs where has_lci is null;
  if n_null <> 0 then
    raise exception 'has_lci: % slide rows still NULL after the update', n_null;
  end if;
  if exists (select 1 from public.slide_specs where has_lci is true) then
    raise exception 'has_lci: a slide reads true; Alex''s 2026-12-07 review set every slide to No';
  end if;
  raise notice 'has_lci: % of % slide rows set to false (55 expected on production as of 2026-12-07)', n_set, n_slides;
end $$;

-- ── 4) the view ───────────────────────────────────────────────────────────
-- Identical to 20261117040000_barrel_slide_fit_rules.sql except the two
-- 'lci-barrel-required' branches, placed last before the fall-throughs.
create or replace view public.v_barrel_slide_fit
with (security_invoker = true) as
select b.product_id as barrel_product_id,
    s.product_id as slide_product_id,
    b.barrel_length_in,
    s.barrel_length_in as slide_barrel_length_in,
    b.barrel_type,
    case
      when s.barrel_length_in is null then 'unknown'
      when (exists (select 1 from public.barrel_slide_requirements r
                     where r.barrel_product_id = b.product_id))
           and not (exists (select 1 from public.barrel_slide_requirements r
                             where r.barrel_product_id = b.product_id
                               and r.slide_product_id = s.product_id)) then 'blocked'
      when b.barrel_length_in <> s.barrel_length_in then 'length-mismatch'
      when b.bore_profile is distinct from s.bore_profile then 'profile-mismatch'
      when b.barrel_type in ('threaded', 'threaded-and-ported')
           and s.threaded_barrel_ok is false then 'threaded-not-allowed'
      when b.barrel_type in ('ported', 'threaded-and-ported')
           and s.ported_barrel_ok is false then 'ported-not-allowed'
      when s.has_lci is true and b.is_lci is not true then 'lci-barrel-required'
      else 'fits'
    end as fit_status,
    case
      when s.barrel_length_in is null then 'Slide barrel length not recorded. Verify before building.'
      when (exists (select 1 from public.barrel_slide_requirements r
                     where r.barrel_product_id = b.product_id))
           and not (exists (select 1 from public.barrel_slide_requirements r
                             where r.barrel_product_id = b.product_id
                               and r.slide_product_id = s.product_id)) then 'Maker specifies this barrel for other slides only. Do not build.'
      when b.barrel_length_in <> s.barrel_length_in then 'Barrel length does not match the slide.'
      when b.bore_profile is distinct from s.bore_profile then 'Norsso bull-barrel slides take Norsso bull barrels only.'
      when b.barrel_type in ('threaded', 'threaded-and-ported')
           and s.threaded_barrel_ok is false then 'This slide''s maker says threaded barrels don''t fit.'
      when b.barrel_type in ('ported', 'threaded-and-ported')
           and s.ported_barrel_ok is false then 'This slide''s maker says ported barrels must not be used.'
      when s.has_lci is true and b.is_lci is not true
        then 'This slide has a loaded chamber indicator lever, and this barrel has no LCI cut. It won''t go into battery until the lever is removed.'
      when b.barrel_type in ('threaded', 'threaded-and-ported')
           and s.threaded_barrel_ok is null then 'Compatible by length; the maker doesn''t state threaded fit.'
      when b.barrel_type = 'standard' and s.comp_style = 'ported_barrel'
        then 'Fits — no comp effect; designed for the matching ported barrel.'
      else 'Compatible.'
    end as verdict
from public.barrel_specs b
cross join public.slide_specs s;
