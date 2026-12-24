-- Factory X-series slides against aftermarket barrels, and a gun-level loaded
-- chamber indicator (Alex, 2026-12-22, option B).
--
-- Several makers say their 3.9" P320 barrel does not fit FACTORY X-series
-- slides (X-Carry, X-Compact): the breech / gas hood shape changed by
-- production year. Current SIG slides and aftermarket slides take the
-- standard barrel, so the catalog's fit (v_barrel_slide_fit) is NOT changed.
-- Only the Armory warns, and only on a build that keeps the gun's stock slide
-- (js/armory-fit.js).
--
-- COLUMNS AND ONE RULE ROW, NO DATA VALUES. Every row starts NULL, which
-- changes no verdict on any page. The values are entered after this lands.
-- The rule row is here and not in seed.sql: the seed loads after migrations,
-- so a second copy is a primary-key violation (the #318 lesson).

alter table public.barrel_specs add column if not exists fits_x_series_factory_slide boolean;
comment on column public.barrel_specs.fits_x_series_factory_slide is
  'Does the MAKER say this barrel fits factory SIG P320 X-series slides (X-Carry, X-Compact)? true = says it fits; false = says it does not; NULL = not stated. Never read by v_barrel_slide_fit: it only warns on a stock slide.';

alter table public.guns add column if not exists factory_x_series_slide boolean;
comment on column public.guns.factory_x_series_slide is
  'Does this gun ship with a factory X-series slide? true / false; NULL = depends on the production year, or unknown.';

alter table public.guns add column if not exists has_lci boolean;
comment on column public.guns.has_lci is
  'Does the gun''s FACTORY slide carry the loaded chamber indicator lever? true = yes, so a barrel needs the LCI cut (barrel_specs.is_lci); false = no; NULL = depends or unknown, and nothing is checked. The gun-level twin of slide_specs.has_lci.';

insert into public.spec_field_rules (category, field, requirement, label, sort_order)
values ('barrel', 'fits_x_series_factory_slide', 'optional', 'Fits factory X-series slides', 75)
on conflict (category, field) do nothing;
