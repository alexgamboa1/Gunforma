-- P320 Compact/XCompact and Carry/XCarry: grip classes, length classes,
-- the SIG PRO optic cut, and the five factory guns' facts.
-- Alex's answers, 2026-12-08 (two confirmed batches, applied in order:
-- Compact first, because it creates the 3.6/3.9 length classes and the
-- sig-pro cut the Carry batch uses).
--
-- COMPACT
--   * The old p320-compact class is split. p320-compact is the standard
--     Compact grip (shortest slide 3.9); new p320-xcompact is the X-Compact
--     grip (shortest slide 3.6). Both "compact" sizing, 15-rd magazine.
--   * P320 Compact: 3.9/3.9, 15+1, Polymer, no optic cut ('none').
--   * P320 XCompact: 3.6/3.6, 15+1, Polymer, sig-pro cut.
--   * Length classes p320-36in and p320-39in, registered for the P320 as
--     slide and barrel lengths (fit_tier NULL: the P320 keeps FrameFit).
--     Barrel PRODUCTS are filed at the slide's length, threaded or not
--     (the P365 convention). Gun rows record what SIG ships.
--   * sig-pro: the ROMEO1PRO / DeltaPoint Pro footprint with the rear sight
--     riding the cover plate (X-Series, Legion, M17/M18). Not "sig-pro-x":
--     the M18 uses it and is not X-Series. RX / Pro Series / AXG dovetail
--     slides will get their own value. Kept apart from 'delta-point' on
--     purpose: that cut's plates are not this cut's plates.
--
-- CARRY
--   * p320-carry is the standard (non-X) Carry grip; its factory gun is the
--     M18, renamed "P320 M18 (Carry)" and moved off p320-compact.
--   * New p320-xcarry: the X-Series Carry grip. XCarry and XCarry Legion.
--   * M18: 3.9/3.9, 21+1, Polymer. XCarry: 3.9/3.9, 17+1, Polymer.
--     XCarry Legion: 3.9 slide over a 4.6 threaded barrel (what SIG ships),
--     17+1, TXG Polymer. All three: sig-pro.
--   * P320 AXG Legion is NOT touched (still p320-carry, 3.9, 21+1, Alloy):
--     it needs its own answers (class, and which optic cut).
--
-- BOTH
--   * All five guns have an M1913 rail, so each gets the lights that already
--     fit a 1913 rail, confirmed=false ("not yet confirmed on a P320").
--
-- Measured before (2026-12-08): the five guns had NULL slide lengths; M18
-- was p320-compact 10+1; XCarry Legion was Steel; no P320 gun had an
-- optic-cut row; 28 lights fit a 1913 rail. Dry run of this file's
-- statements in a rolled-back transaction: 140 light rows (28 x 5), 5 cut
-- rows, 4 length rows, sig-pro -> 2 footprints.
--
-- Fresh database (no guns yet; seed.sql loads after the migrations and
-- carries these rows itself): NOTICE and return. Rerunnable: inserts skip
-- rows that exist, updates are to fixed values. Afterwards every row is
-- read back and the migration fails if one is wrong.

do $$
declare
  v_platform uuid;
  n_wrong    integer;
  n_lights   integer;
  n_1913     integer;
begin
  if not exists (select 1 from public.guns where slug = 'p320-compact') then
    raise notice 'guns has no p320-compact row (fresh database): seed.sql carries the P320 classes';
    return;
  end if;

  select id into strict v_platform from public.platforms where slug = 'p320';

  -- ---------------------------------------------------------------- Compact

  insert into public.part_classes (part_class, display_name, sort_order, notes) values
    ('p320-36in', '3.6in (P320 XCompact)', 100,
     'P320 short slide and barrel. Threaded barrel products for this slide are entered at 3.6 (P365 convention).'),
    ('p320-39in', '3.9in (P320 Compact, Carry, XCarry)', 110,
     'P320 compact-length slide and barrel. Threaded barrel products for this slide are entered at 3.9 (P365 convention).')
  on conflict (part_class) do nothing;

  insert into public.platform_part_lengths (platform_id, part_kind, length_in, part_class, notes, fit_tier)
  select v_platform, v.kind, v.len, v.cls, null, null
    from (values ('slide', 3.6, 'p320-36in'), ('barrel', 3.6, 'p320-36in'),
                 ('slide', 3.9, 'p320-39in'), ('barrel', 3.9, 'p320-39in')) v(kind, len, cls)
   where not exists (select 1 from public.platform_part_lengths l
                      where l.platform_id = v_platform and l.part_kind = v.kind and l.length_in = v.len);

  insert into public.optic_cuts (optic_cut, display_name, mounting, notes) values
    ('sig-pro', 'SIG PRO cut (P320, rear sight on cover plate)', 'direct',
     'ROMEO1PRO / DeltaPoint Pro footprint milled into the slide. The rear sight rides the optic cover plate and comes off with it (X-Series, Legion, M17/M18). Plates for RX / Pro Series / AXG slides, where the rear sight stays in a dovetail, do not fit.')
  on conflict (optic_cut) do nothing;

  insert into public.optic_cut_footprints (optic_cut, footprint_id, fit)
  select 'sig-pro', f.id, 'direct'::public.footprint_fit
    from public.footprints f
   where f.slug in ('deltapoint-pro', 'romeo1pro')
     and not exists (select 1 from public.optic_cut_footprints o
                      where o.optic_cut = 'sig-pro' and o.footprint_id = f.id);

  update public.housing_classes
     set display_name = 'P320 Compact', grip_length = 'compact',
         min_slide_length_in = 3.9, typical_slide_length_in = 3.9,
         notes = 'Standard Compact grip module (15-rd). Dust cover sized for the 3.9in slide; a 3.6in slide leaves the grip sticking out past it. Magazines: 15-rd flush; 17 and 21-rd fit, extended. Same compact sizing family as the XCompact.'
   where housing_class = 'p320-compact';

  insert into public.housing_classes (housing_class, display_name, magazine_family, grip_length, typical_slide_length_in, min_slide_length_in, notes)
  values ('p320-xcompact', 'P320 XCompact', 'p320', 'compact', 3.6, 3.6,
          'X-Compact grip module (15-rd). Dust cover sized for the 3.6in slide; a 3.9in slide overhangs (fine). Magazines: 15-rd flush; 17 and 21-rd fit, extended. Same compact sizing family as the standard Compact.')
  on conflict (housing_class) do nothing;

  update public.guns
     set housing_class = 'p320-compact', slide_length_in = 3.9, barrel_length_in = 3.9,
         oem_capacity = '15+1', frame_material = 'Polymer', slide_comp_style = 'none', integrated_comp = false,
         notes = 'Standard Compact grip module. No optic cut. 15-rd flush; 17 and 21-rd fit extended.',
         armory_blurb = '3.9" slide and 3.9" barrel on the standard Compact grip module, with 15-round magazines (17 and 21-round fit, extended). No optic cut. 1913 rail.'
   where slug = 'p320-compact';

  update public.guns
     set housing_class = 'p320-xcompact', slide_length_in = 3.6, barrel_length_in = 3.6,
         oem_capacity = '15+1', frame_material = 'Polymer', slide_comp_style = 'none', integrated_comp = false,
         notes = 'X-Compact grip module. 15-rd flush; 17 and 21-rd fit extended. XCompact Spectre is a cosmetic variant of this gun.',
         armory_blurb = '3.6" slide and 3.6" barrel on the X-Compact grip module, with 15-round magazines (17 and 21-round fit, extended). Optic-ready for the SIG PRO (DeltaPoint Pro) footprint. 1913 rail.'
   where slug = 'p320-xcompact';

  -- ------------------------------------------------------------------ Carry

  update public.housing_classes
     set display_name = 'P320 Carry', grip_length = 'carry',
         min_slide_length_in = 3.9, typical_slide_length_in = 3.9,
         notes = 'Standard (non-X) Carry grip module: full-height grip, compact-length dust cover for the 3.9in slide. Factory gun: P320 M18 (Carry). Magazines: 17-rd flush; 21-rd fit, extended. Same carry sizing family as the XCarry.'
   where housing_class = 'p320-carry';

  insert into public.housing_classes (housing_class, display_name, magazine_family, grip_length, typical_slide_length_in, min_slide_length_in, notes)
  values ('p320-xcarry', 'P320 XCarry', 'p320', 'carry', 3.9, 3.9,
          'X-Series Carry grip module: full-height grip, compact-length dust cover for the 3.9in slide. Factory guns: XCarry, XCarry Legion. Magazines: 17-rd flush; 21-rd fit, extended. Accepts a magwell. Same carry sizing family as the standard Carry.')
  on conflict (housing_class) do nothing;

  update public.guns
     set name = 'P320 M18 (Carry)', housing_class = 'p320-carry', slide_length_in = 3.9, barrel_length_in = 3.9,
         oem_capacity = '21+1', frame_material = 'Polymer', slide_comp_style = 'none', integrated_comp = false,
         notes = 'Military variant on the standard Carry grip module (coyote). Ambidextrous manual thumb safety. No magwell. 17-rd flush; 21-rd fit extended; non-state-compliant versions ship with the extended 21-rd mag.',
         armory_blurb = '3.9" slide and 3.9" barrel on a coyote Carry grip module with an ambidextrous manual thumb safety. 21-round extended magazines (17-round fit flush). Optic-ready for the SIG PRO (DeltaPoint Pro) footprint. 1913 rail.'
   where slug = 'p320-m18';

  update public.guns
     set housing_class = 'p320-xcarry', slide_length_in = 3.9, barrel_length_in = 3.9,
         oem_capacity = '17+1', frame_material = 'Polymer', slide_comp_style = 'none', integrated_comp = false,
         notes = 'X-Series Carry grip module. No manual safety. Accepts a magwell (not included). 17-rd flush; 21-rd fit extended.',
         armory_blurb = '3.9" slide and 3.9" barrel on the XCarry grip module, with 17-round magazines (21-round fit, extended). No manual safety; takes a magwell. Optic-ready for the SIG PRO (DeltaPoint Pro) footprint. 1913 rail.'
   where slug = 'p320-xcarry';

  update public.guns
     set housing_class = 'p320-xcarry', slide_length_in = 3.9, barrel_length_in = 4.6,
         oem_capacity = '17+1', frame_material = 'TXG Polymer', slide_comp_style = 'none', integrated_comp = false,
         notes = 'TXG tungsten-infused XCarry grip module with a detachable magwell (included). No manual safety. Ships with a 4.6in 1/2x28 threaded barrel; also takes standard non-threaded 3.9in barrels. Three 17-rd mags; 21-rd fit extended.',
         armory_blurb = '3.9" carry slide over a 4.6" threaded (1/2x28) barrel, on a tungsten-infused TXG XCarry grip module with a detachable magwell. Three 17-round magazines. No manual safety. Optic-ready for the SIG PRO (DeltaPoint Pro) footprint. 1913 rail.'
   where slug = 'p320-xcarry-legion';

  -- ------------------------------------------------------ optic cuts, lights

  insert into public.gun_optic_cuts (gun_id, optic_cut, applies_to, confidence, source_url, notes)
  select g.id, v.cut, 'default', 'verified', v.src, v.note
    from (values
      ('p320-compact',       'none',    null::text,                                       'Per Alex 2026-12-08: the P320 Compact has no optic cut.'),
      ('p320-xcompact',      'sig-pro', 'https://www.sigsauer.com/p320-xcompact.html',      'Per Alex 2026-12-08: DeltaPoint Pro footprint.'),
      ('p320-m18',           'sig-pro', 'https://www.sigsauer.com/m18.html',                'Per Alex 2026-12-08: SIG PRO cut.'),
      ('p320-xcarry',        'sig-pro', 'https://www.sigsauer.com/p320-xcarry.html',        'Per Alex 2026-12-08: SIG PRO cut.'),
      ('p320-xcarry-legion', 'sig-pro', 'https://www.sigsauer.com/p320-xcarry-legion.html', 'Per Alex 2026-12-08: SIG PRO cut.')
    ) v(slug, cut, src, note)
    join public.guns g on g.slug = v.slug
  on conflict (gun_id, optic_cut, applies_to) do nothing;

  insert into public.light_compatibility (light_product_id, rail_type, fitment_type, key_or_adapter, gun_make, gun_id, confirmed, notes)
  select distinct on (l.light_product_id, g.id)
         l.light_product_id, '1913', l.fitment_type, l.key_or_adapter, 'Sig Sauer', g.id, false,
         'Derived from this light''s 1913 fit; not yet confirmed on a P320.'
    from public.light_compatibility l
   cross join public.guns g
   where l.rail_type = '1913'
     and g.slug in ('p320-compact', 'p320-xcompact', 'p320-m18', 'p320-xcarry', 'p320-xcarry-legion')
     and not exists (select 1 from public.light_compatibility x
                      where x.light_product_id = l.light_product_id and x.gun_id = g.id)
   order by l.light_product_id, g.id, l.confirmed desc;

  -- -------------------------------------------------------------- read back

  select count(*) into n_wrong
    from (values
      ('p320-compact',       'P320 Compact',       'p320-compact',  3.9,       3.9, '15+1', 'Polymer',     'none'),
      ('p320-xcompact',      'P320 XCompact',      'p320-xcompact', 3.6,       3.6, '15+1', 'Polymer',     'sig-pro'),
      ('p320-m18',           'P320 M18 (Carry)',   'p320-carry',    3.9,       3.9, '21+1', 'Polymer',     'sig-pro'),
      ('p320-xcarry',        'P320 XCarry',        'p320-xcarry',   3.9,       3.9, '17+1', 'Polymer',     'sig-pro'),
      ('p320-xcarry-legion', 'P320 XCarry Legion', 'p320-xcarry',   3.9,       4.6, '17+1', 'TXG Polymer', 'sig-pro')
    ) e(slug, name, hc, sl, bl, cap, fm, cut)
    left join public.guns g on g.slug = e.slug
   where g.id is null
      or g.name <> e.name or g.housing_class <> e.hc
      or g.slide_length_in is distinct from e.sl or g.barrel_length_in is distinct from e.bl
      or g.oem_capacity <> e.cap or g.frame_material <> e.fm
      or not exists (select 1 from public.gun_optic_cuts c
                      where c.gun_id = g.id and c.optic_cut = e.cut and c.applies_to = 'default');
  if n_wrong > 0 then
    raise exception 'P320 classes: % of the 5 gun rows do not read back as intended', n_wrong;
  end if;

  if (select count(*) from public.optic_cut_footprints where optic_cut = 'sig-pro') <> 2 then
    raise exception 'P320 classes: sig-pro should map to exactly 2 footprints (deltapoint-pro, romeo1pro)';
  end if;
  if (select count(*) from public.platform_part_lengths where platform_id = v_platform) <> 4 then
    raise exception 'P320 classes: the P320 should register exactly 4 lengths (3.6 and 3.9, slide and barrel)';
  end if;

  select count(distinct light_product_id) into n_1913 from public.light_compatibility where rail_type = '1913';
  select count(*) into n_lights
    from public.light_compatibility c join public.guns g on g.id = c.gun_id
   where g.slug in ('p320-compact', 'p320-xcompact', 'p320-m18', 'p320-xcarry', 'p320-xcarry-legion');
  if n_lights <> 5 * n_1913 then
    raise exception 'P320 classes: expected % light rows (5 guns x % lights), found %', 5 * n_1913, n_1913, n_lights;
  end if;

  raise notice 'P320 classes: 5 guns, 5 cuts, 4 lengths, % light rows', n_lights;
end $$;
