-- P320 optic cut fixes (Alex's rulings 2026-12-09 / 12-10;
-- claude/p320-model-matrix-2026-12-10.md, prompt rev 5 section 1).
--
-- 1a. The P320 Compact is optic ready. SIG's 9mm Compact page
--     (320C-9-BSSP-MS-MA): "Optic Ready with PRO Optic Footprint". Its
--     gun_optic_cuts row goes 'none' -> 'sig-pro' (confidence stays
--     'verified', source_url set), and "No optic cut" leaves guns.notes and
--     guns.armory_blurb. The rear sight stays in its dovetail.
-- 1b. sig-pro's display_name drops "rear sight on cover plate": the PRO
--     pocket is the same cut whether the rear sight rides the cover plate
--     (X-Series, Legion, M17, M18, XCompact) or stays in a dovetail
--     (standard Compact, RX, many aftermarket slides). Its notes name both.
--     Footprint rows (romeo1pro, deltapoint-pro, both direct) unchanged.
-- 1c. XCarry Legion barrel_length_in 4.6 -> 3.9. Threaded barrels are filed
--     at the slide's nominal length (the 12-08 rule); 4.6 is the threaded
--     barrel's overall length and goes in notes / armory_blurb.
-- 1d. The other four guns' gun_optic_cuts notes, one wording.
-- 1e. romeo1pro footprint notes: no P365 cut takes it (P365 is RMSc /
--     SIG-LOC Compact); sig-pro is its only cut. common_name unchanged.
--
-- Not here (decided, later prompts): RMR / plate fits, sig-loc-pro, several
-- cuts per variant, the footprint label.
--
-- Fresh database (no guns yet; seed.sql loads after the migrations and
-- carries these rows with the same values): NOTICE and return. Rerunnable:
-- every write is to a fixed value. Afterwards every row is read back and the
-- migration fails if one is wrong.

do $$
declare
  n_wrong integer;
begin
  if not exists (select 1 from public.guns where slug = 'p320-compact') then
    raise notice 'guns has no p320-compact row (fresh database): seed.sql carries the P320 optic rows';
    return;
  end if;

  -- 1a. Compact: optic ready.
  update public.gun_optic_cuts c
     set optic_cut  = 'sig-pro',
         confidence = 'verified',
         source_url = 'https://www.sigsauer.com/p320-compact.html',
         notes      = 'SIG: Optic Ready with PRO Optic Footprint (9mm). Rear sight stays in a dovetail; it is not on the optic cover plate as on X-Series. Older 320C-9-BSS (no P) SKUs and the .45 Compact are not cut. Alex 2026-12-09.'
    from public.guns g
   where g.id = c.gun_id and g.slug = 'p320-compact'
     and c.optic_cut = 'none' and c.applies_to = 'default';

  update public.guns
     set notes        = 'Standard Compact grip module. 15-rd flush; 17 and 21-rd fit extended.',
         armory_blurb = '3.9" slide and 3.9" barrel on the standard Compact grip module, with 15-round magazines (17 and 21-round fit, extended). PRO optic cut (ROMEO1PRO / DeltaPoint Pro footprint); the rear sight stays in its dovetail when a dot is mounted. 1913 rail.'
   where slug = 'p320-compact';

  -- 1b. sig-pro: one cut, both slide styles.
  update public.optic_cuts
     set display_name = 'SIG PRO cut (P320)',
         notes        = 'SIG PRO footprint milled into the slide: ROMEO1PRO / DeltaPoint Pro, direct mount. On X-Series, Legion, M17, M18 and XCompact slides the rear sight rides the optic cover plate and comes off with it; on the standard Compact, RX and many aftermarket slides the rear sight stays in a dovetail. Adapter plates are not interchangeable between those two slide styles. Rear-sight style goes in the slide variant label.'
   where optic_cut = 'sig-pro';

  -- 1c. XCarry Legion: barrel filed at the slide's nominal length.
  update public.guns
     set barrel_length_in = 3.9,
         notes        = 'TXG tungsten-infused XCarry grip module with a detachable magwell (included). No manual safety. Ships with a 3.9in-class barrel threaded 1/2x28 (4.6in overall); also takes standard non-threaded 3.9in barrels. Three 17-rd mags; 21-rd fit extended.',
         armory_blurb = '3.9" carry slide with a threaded (1/2x28) barrel, 4.6" overall, on a tungsten-infused TXG XCarry grip module with a detachable magwell. Three 17-round magazines. No manual safety. Optic-ready for the SIG PRO (DeltaPoint Pro) footprint. 1913 rail.'
   where slug = 'p320-xcarry-legion';

  -- 1d. The other four guns' cut notes.
  update public.gun_optic_cuts c
     set notes = 'SIG PRO cut (ROMEO1PRO / DeltaPoint Pro). Rear sight rides the optic cover plate. Alex 2026-12-10.'
    from public.guns g
   where g.id = c.gun_id and c.optic_cut = 'sig-pro' and c.applies_to = 'default'
     and g.slug in ('p320-xcompact', 'p320-m18', 'p320-xcarry', 'p320-xcarry-legion');

  -- 1e. romeo1pro: not a P365 footprint.
  update public.footprints
     set notes = 'SIG''s PRO footprint. Shares the DeltaPoint Pro pocket on P320 PRO-cut slides. Not a P365 footprint.'
   where slug = 'romeo1pro';

  -- ------------------------------------------------------------ read back

  -- Every worked P320 gun: exactly one cut row, sig-pro, default.
  select count(*) into n_wrong
    from public.guns g
   where g.slug in ('p320-compact', 'p320-xcompact', 'p320-m18', 'p320-xcarry', 'p320-xcarry-legion')
     and (select count(*) from public.gun_optic_cuts c where c.gun_id = g.id) <> 1
      or g.slug in ('p320-compact', 'p320-xcompact', 'p320-m18', 'p320-xcarry', 'p320-xcarry-legion')
     and not exists (select 1 from public.gun_optic_cuts c
                      where c.gun_id = g.id and c.optic_cut = 'sig-pro' and c.applies_to = 'default');
  if n_wrong > 0 then
    raise exception 'P320 optic fixes: % of the 5 worked guns do not read back as one sig-pro cut', n_wrong;
  end if;

  if (select count(*) from public.gun_optic_cuts c join public.guns g on g.id = c.gun_id
       where g.slug = 'p320-compact' and c.source_url = 'https://www.sigsauer.com/p320-compact.html') <> 1 then
    raise exception 'P320 optic fixes: the Compact cut row has no SIG source';
  end if;

  if exists (select 1 from public.guns where slug = 'p320-compact'
              and (notes ilike '%no optic cut%' or armory_blurb ilike '%no optic cut%')) then
    raise exception 'P320 optic fixes: the Compact still says "No optic cut"';
  end if;

  if (select barrel_length_in from public.guns where slug = 'p320-xcarry-legion') is distinct from 3.9 then
    raise exception 'P320 optic fixes: the XCarry Legion barrel should read 3.9';
  end if;

  if (select display_name from public.optic_cuts where optic_cut = 'sig-pro') <> 'SIG PRO cut (P320)' then
    raise exception 'P320 optic fixes: sig-pro display_name did not take';
  end if;

  -- Footprints unchanged: exactly romeo1pro + deltapoint-pro, both direct.
  if (select count(*) from public.optic_cut_footprints x join public.footprints f on f.id = x.footprint_id
       where x.optic_cut = 'sig-pro' and x.fit = 'direct' and f.slug in ('romeo1pro', 'deltapoint-pro')) <> 2
     or (select count(*) from public.optic_cut_footprints where optic_cut = 'sig-pro') <> 2 then
    raise exception 'P320 optic fixes: sig-pro should map to exactly romeo1pro + deltapoint-pro, direct';
  end if;

  if (select notes from public.footprints where slug = 'romeo1pro') not like '%Not a P365 footprint.' then
    raise exception 'P320 optic fixes: romeo1pro notes did not take';
  end if;
end $$;
