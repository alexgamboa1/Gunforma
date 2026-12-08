-- barrel_specs.is_lci: Alex's barrel-by-barrel review, 2026-12-07
-- ("P365 Barrels LCI Review.xlsx", all 30 barrels filled in).
--
-- is_lci = the barrel has a loaded chamber indicator cut: the witness notch
-- or peep hole in the top of the barrel hood. It is the barrel half of the
-- slide LCI fit rule (slide_specs.has_lci, 20261207120000), which refuses a
-- barrel without the cut in a slide with the CA/MA lever. Today no slide has
-- the lever, so no fit result changes either way.
--
-- The review changes three barrels; the other 27 already matched:
--   norsso-n365xl-bb-geo-port-bull-barrel   true  -> false
--   norsso-n365xl-bb-standard-bull-barrel   true  -> false
--   zaffiri-p365-xl-flush-crown             false -> true
-- and the Zaffiri XL Flush & Crown description, which said the barrel had
-- "no threading or LCI notch", loses the LCI half of that phrase so the page
-- doesn't contradict its own spec row.
--
-- Rerunnable: only rows that differ are touched, and the description edit
-- only matches the old wording. Afterwards every reviewed barrel must match
-- the review, or the migration fails. Fresh database (no barrels): NOTICE.

do $$
declare
  n_barrels  integer;
  n_missing  integer;
  n_changed  integer;
  n_desc     integer;
  n_wrong    integer;
begin
  select count(*) into n_barrels from public.barrel_specs;
  if n_barrels = 0 then
    raise notice 'barrel_specs is empty (fresh database): no barrel LCI review to apply';
    return;
  end if;

  create temp table _lci_review (slug text primary key, is_lci boolean not null) on commit drop;
  insert into _lci_review (slug, is_lci) values
    ('fdez-werx-p365-fuse-chunk-port-barrel', false),
    ('fdez-werx-p365-fuse-flush-barrel',      false),
    ('fdez-werx-p365-fuse-ported-barrel',     false),
    ('fdez-werx-p365-fuse-threaded-barrel',   false),
    ('fdez-werx-p365-flush-barrel',           false),
    ('fdez-werx-p365-xl-ported-barrel',       false),
    ('fdez-werx-p365-xl3-v-ported-barrel',    false),
    ('fdez-werx-p365-xl-flush-barrel',        false),
    ('norsso-n365-cport',                     false),
    ('norsso-n365-fuse-cport',                false),
    ('norsso-n365-fuse-eport',                false),
    ('norsso-n365xl-cport',                   false),
    ('norsso-n365xl-bb-geo-port-bull-barrel', false),
    ('norsso-n365xl-bb-standard-bull-barrel', false),
    ('norsso-p365-standard-lvl1-5',           false),
    ('norsso-p365-threaded-lvl1-5',           false),
    ('norsso-p365-fuse-standard',             false),
    ('norsso-p365-xl-standard-lvl1-5',        false),
    ('norsso-p365-xl-threaded-lvl1-5',        false),
    ('true-precision-p365-non-threaded',      false),
    ('true-precision-p365-threaded',          false),
    ('true-precision-p365-fuse-non-threaded', false),
    ('true-precision-p365-fuse-threaded',     false),
    ('true-precision-p365-xl-non-threaded',   false),
    ('true-precision-p365-xl-threaded',       false),
    ('zaffiri-p365-flush-crown',              true ),
    ('zaffiri-p365-threaded',                 true ),
    ('zaffiri-p365-xl-flush-crown',           true ),
    ('zaffiri-p365-xl-ported',                false),
    ('zaffiri-p365-xl-threaded',              false);

  -- Every reviewed slug must still be a barrel.
  select count(*) into n_missing
    from _lci_review r
   where not exists (select 1 from public.products p
                       join public.barrel_specs b on b.product_id = p.id
                      where p.slug = r.slug);
  if n_missing <> 0 then
    raise exception 'is_lci review: % reviewed slug(s) are not barrels in this database', n_missing;
  end if;

  update public.barrel_specs b
     set is_lci = r.is_lci
    from public.products p, _lci_review r
   where p.id = b.product_id and p.slug = r.slug
     and b.is_lci is distinct from r.is_lci;
  get diagnostics n_changed = row_count;

  update public.products
     set description = replace(description,
           'with no threading or LCI notch to worry about',
           'with no threading to worry about')
   where slug = 'zaffiri-p365-xl-flush-crown'
     and description like '%with no threading or LCI notch to worry about%';
  get diagnostics n_desc = row_count;

  select count(*) into n_wrong
    from _lci_review r
    join public.products p on p.slug = r.slug
    join public.barrel_specs b on b.product_id = p.id
   where b.is_lci is distinct from r.is_lci;
  if n_wrong <> 0 then
    raise exception 'is_lci review: % barrel(s) still differ from the review', n_wrong;
  end if;
  if exists (select 1 from public.products
              where slug = 'zaffiri-p365-xl-flush-crown' and description ilike '%LCI notch%') then
    raise exception 'is_lci review: the Zaffiri XL Flush & Crown description still says it has no LCI notch';
  end if;

  raise notice 'is_lci review: % barrel row(s) changed (3 expected on production as of 2026-12-07), % description(s) edited', n_changed, n_desc;
end $$;
