-- Several optic cuts per slide variant (20261214120000_variant_optic_cuts.sql).
--
-- Run by .github/workflows/check-migrations.yml against the database the job
-- just replayed from zero. psql -v ON_ERROR_STOP=1 turns any raise into a red
-- job. Everything is rolled back.
--
-- Proves:
--   the set and the column: every variant with an optic_cut has exactly the
--     matching set row at position 1 as its first; a variant without one has
--     no row; a multi-cut variant's primary is its first cut;
--   the fit view: a variant with RMR + DeltaPoint Pro fits an RMR optic once
--     (through rmr) and a DeltaPoint Pro optic once (through delta-point), an
--     ACRO optic not at all, and nothing is duplicated; a retired variant
--     leaves it;
--   the input: optic_cuts (a list) and the older optic_cut (one name) both
--     work; a blank slide set, an unknown cut, 'none' beside another cut and
--     an optic_cut that is not the list's first are each refused, naming the
--     row;
--   'none' is exclusive for every writer (the trigger, not only the function);
--   the duplicate rule compares the SET: the same cuts in another order are
--     identical, a different set is distinct; restore refuses a true
--     duplicate;
--   direct writes: a one-cut write of product_variants.optic_cut makes the
--     set that one cut; deleting the primary from the set moves the primary;
--     deleting the variant takes its set with it;
--   anon reads the set and cannot write it.

begin;

do $$
declare
  spec constant jsonb := '{"slide_length_in":3.7,"barrel_length_in":3.7,"comp_style":"none","barrel_included":false,"comes_with_sights":false,"integrated_comp":false,"lightening_cuts":false,"has_lci":false,"required_spring_weight":"P365XL/X-MACRO Recoil Spring Assembly","threaded_barrel_ok":true}';
  v_pid uuid; v_multi uuid; v_single uuid; v_none uuid; v_brand uuid;
  fp_rmr uuid; fp_dp uuid; fp_acro uuid;
  o_rmr uuid; o_dp uuid; o_acro uuid;
  msg text; n int; r jsonb; v_twin uuid;
begin
  -- optics, one per footprint (direct rows; create_product's optic rules are
  -- beside the point here)
  select footprint_id into fp_rmr  from public.optic_cut_footprints where optic_cut = 'rmr' and fit = 'direct' limit 1;
  select footprint_id into fp_dp   from public.optic_cut_footprints where optic_cut = 'delta-point' and fit = 'direct' limit 1;
  select footprint_id into fp_acro from public.optic_cut_footprints where optic_cut = 'acro' and fit = 'direct' limit 1;
  if fp_rmr is null or fp_dp is null or fp_acro is null then raise exception 'fixture: rmr / delta-point / acro footprints missing'; end if;
  insert into public.manufacturers (slug, name) values ('cuts-test-optics', 'Cutstest Optics') returning id into v_brand;
  insert into public.products (slug, category, brand_id, name) values ('cuts-test-rmr-optic', 'optic', v_brand, 'RMR Optic') returning id into o_rmr;
  insert into public.products (slug, category, brand_id, name) values ('cuts-test-dp-optic', 'optic', v_brand, 'DP Optic') returning id into o_dp;
  insert into public.products (slug, category, brand_id, name) values ('cuts-test-acro-optic', 'optic', v_brand, 'ACRO Optic') returning id into o_acro;
  insert into public.optic_specs (product_id, footprint_id) values (o_rmr, fp_rmr), (o_dp, fp_dp), (o_acro, fp_acro);

  -- a slide: one variant with two cuts (the list), one with one (the old key),
  -- one not milled
  perform public.create_product(
    '{"brand":"Cutstest","name":"Cuts Test Slide","category":"slide","platforms":["p365"],"url":"https://example.com/cuts-slide","slug":"cuts-test-slide"}',
    '[{"color":"Black","msrp":100,"image_url":"https://example.com/c1.jpg","is_default":true,"optic_cuts":["rmr","delta-point"],"sku":"CT-BLK"},
      {"color":"Gray","msrp":100,"image_url":"https://example.com/c2.jpg","optic_cut":"rmr","sku":"CT-GRY"},
      {"color":"FDE","msrp":100,"image_url":"https://example.com/c3.jpg","optic_cuts":["none"],"sku":"CT-FDE"}]'::jsonb,
    spec);
  select id into v_pid from public.products where slug = 'cuts-test-slide';
  select id into v_multi  from public.product_variants where product_id = v_pid and color = 'Black';
  select id into v_single from public.product_variants where product_id = v_pid and color = 'Gray';
  select id into v_none   from public.product_variants where product_id = v_pid and color = 'FDE';

  -- ------------------------------------------------------------ the set
  if (select array_agg(optic_cut order by position) from public.variant_optic_cuts where variant_id = v_multi) is distinct from array['rmr','delta-point'] then
    raise exception 'multi-cut variant set: got %', (select array_agg(optic_cut order by position) from public.variant_optic_cuts where variant_id = v_multi);
  end if;
  if (select optic_cut from public.product_variants where id = v_multi) is distinct from 'rmr' then
    raise exception 'multi-cut variant primary should be rmr (the first)';
  end if;
  if (select slug from public.product_variants where id = v_multi) not like '%rmr-delta-point%' then
    raise exception 'multi-cut variant slug should name both cuts: %', (select slug from public.product_variants where id = v_multi);
  end if;
  if (select array_agg(optic_cut) from public.variant_optic_cuts where variant_id = v_single) is distinct from array['rmr'] then
    raise exception 'the old one-name optic_cut input did not make a one-cut set';
  end if;
  if (select array_agg(optic_cut) from public.variant_optic_cuts where variant_id = v_none) is distinct from array['none'] then
    raise exception 'the none variant set should be {none}';
  end if;
  -- the backfill invariant, over every variant in the database
  select count(*) into n from public.product_variants pv
   where pv.optic_cut is distinct from (select vc.optic_cut from public.variant_optic_cuts vc where vc.variant_id = pv.id order by vc.position, vc.optic_cut limit 1);
  if n > 0 then raise exception '% variant(s) whose optic_cut is not the first of their set', n; end if;
  select count(*) into n from public.variant_optic_cuts vc join public.product_variants pv on pv.id = vc.variant_id where pv.optic_cut is null;
  if n > 0 then raise exception '% set row(s) on variants with no optic_cut', n; end if;

  -- ------------------------------------------------------------ the fit view
  select count(*) into n from public.v_optic_slide_variant_fit where slide_variant_id = v_multi and optic_product_id = o_rmr;
  if n <> 1 then raise exception 'RMR optic on the RMR+DPP variant: % rows, expected 1', n; end if;
  if (select optic_cut from public.v_optic_slide_variant_fit where slide_variant_id = v_multi and optic_product_id = o_rmr) <> 'rmr' then
    raise exception 'RMR optic should fit through the rmr cut';
  end if;
  select count(*) into n from public.v_optic_slide_variant_fit where slide_variant_id = v_multi and optic_product_id = o_dp;
  if n <> 1 then raise exception 'DeltaPoint Pro optic on the RMR+DPP variant: % rows, expected 1', n; end if;
  if (select optic_cut from public.v_optic_slide_variant_fit where slide_variant_id = v_multi and optic_product_id = o_dp) <> 'delta-point' then
    raise exception 'DeltaPoint Pro optic should fit through the delta-point cut';
  end if;
  if exists (select 1 from public.v_optic_slide_variant_fit where slide_variant_id = v_multi and optic_product_id = o_acro) then
    raise exception 'an ACRO optic matches neither cut and must not fit';
  end if;
  if exists (select 1 from public.v_optic_slide_variant_fit where slide_variant_id = v_single and optic_product_id = o_dp) then
    raise exception 'the RMR-only variant must not fit the DeltaPoint Pro optic';
  end if;
  if exists (select 1 from public.v_optic_slide_variant_fit where slide_variant_id = v_none) then
    raise exception 'a none variant fits no optic';
  end if;
  select count(*) into n from (select optic_product_id, slide_variant_id, optic_cut, footprint_slug, count(*) c
                                  from public.v_optic_slide_variant_fit where slide_product_id = v_pid group by 1,2,3,4 having count(*) > 1) d;
  if n > 0 then raise exception 'the fit view duplicated % row(s)', n; end if;

  -- ------------------------------------------------------------ input refusals
  msg := null;
  begin perform public.add_variants('cuts-test-slide', '[{"color":"Gold","msrp":100,"image_url":"https://example.com/c4.jpg","optic_cuts":[]}]'::jsonb);
  exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'add_variants: variant 1 (Gold): choose an optic cut, or ''none'' if the slide is not milled.%' then
    raise exception 'blank set: got %', coalesce(msg, 'a save');
  end if;
  msg := null;
  begin perform public.add_variants('cuts-test-slide', '[{"color":"Gold","msrp":100,"image_url":"https://example.com/c4.jpg","optic_cuts":["none","rmr"]}]'::jsonb);
  exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'add_variants: variant 1 (Gold): ''none'' (not milled) cannot be combined with another optic cut (none, rmr).' then
    raise exception 'none beside a cut: got %', coalesce(msg, 'a save');
  end if;
  msg := null;
  begin perform public.add_variants('cuts-test-slide', '[{"color":"Gold","msrp":100,"image_url":"https://example.com/c4.jpg","optic_cuts":["rmr","rmz"]}]'::jsonb);
  exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'add_variants: variant 1 (Gold): unknown optic cut(s): rmz.%' then
    raise exception 'unknown cut: got %', coalesce(msg, 'a save');
  end if;
  msg := null;
  begin perform public.add_variants('cuts-test-slide', '[{"color":"Gold","msrp":100,"image_url":"https://example.com/c4.jpg","optic_cut":"delta-point","optic_cuts":["rmr","delta-point"]}]'::jsonb);
  exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'add_variants: variant 1 (Gold): optic_cut "delta-point" is not the first of optic_cuts (rmr, delta-point).%' then
    raise exception 'optic_cut disagreeing with the list: got %', coalesce(msg, 'a save');
  end if;
  -- the same cut in both keys is fine
  perform public.add_variants('cuts-test-slide', '[{"color":"Gold","msrp":100,"image_url":"https://example.com/c4.jpg","optic_cut":"rmr","optic_cuts":["rmr","acro"]}]'::jsonb);
  if (select array_agg(vc.optic_cut order by vc.position) from public.variant_optic_cuts vc join public.product_variants pv on pv.id = vc.variant_id
       where pv.product_id = v_pid and pv.color = 'Gold') is distinct from array['rmr','acro'] then
    raise exception 'optic_cut + optic_cuts agreeing should save the list';
  end if;

  -- ------------------------------------------------------------ none is exclusive, for every writer
  msg := null;
  begin insert into public.variant_optic_cuts (variant_id, optic_cut, position) values (v_none, 'rmr', 2);
  exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'variant_optic_cuts: ''none'' (not milled) cannot be combined with another optic cut on "FDE"%' then
    raise exception 'direct insert beside none: got %', coalesce(msg, 'an insert');
  end if;
  msg := null;
  begin insert into public.variant_optic_cuts (variant_id, optic_cut, position) values (v_single, 'none', 2);
  exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'variant_optic_cuts: ''none'' (not milled) cannot be combined%' then
    raise exception 'direct none beside a cut: got %', coalesce(msg, 'an insert');
  end if;

  -- ------------------------------------------------------------ the duplicate rule compares the SET
  msg := null;
  begin perform public.add_variants('cuts-test-slide', '[{"color":"Black","msrp":100,"image_url":"https://example.com/c5.jpg","optic_cuts":["delta-point","rmr"]}]'::jsonb);
  exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'add_variants: variant 1 is identical on every option to the existing variant%' then
    raise exception 'same set, other order, should be identical: got %', coalesce(msg, 'a save');
  end if;
  -- and in the stored order too (one of the two orders is never the sorted
  -- one, so an order-sensitive rule cannot pass both)
  msg := null;
  begin perform public.add_variants('cuts-test-slide', '[{"color":"Black","msrp":100,"image_url":"https://example.com/c5.jpg","optic_cuts":["rmr","delta-point"]}]'::jsonb);
  exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'add_variants: variant 1 is identical on every option to the existing variant%' then
    raise exception 'same set, stored order, should be identical: got %', coalesce(msg, 'a save');
  end if;
  -- two NEW rows with one set in two orders clash with each other
  msg := null;
  begin perform public.add_variants('cuts-test-slide', '[{"color":"Gray","msrp":100,"image_url":"https://example.com/c5.jpg","optic_cuts":["acro","delta-point"]},
                                                         {"color":"Gray","msrp":100,"image_url":"https://example.com/c6.jpg","optic_cuts":["delta-point","acro"]}]'::jsonb);
  exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'add_variants: variants 1 and 2 are identical on every option.%' then raise exception 'two new rows with one set should clash: got %', coalesce(msg, 'a save'); end if;
  -- a different set is a different variant
  perform public.add_variants('cuts-test-slide', '[{"color":"Black","msrp":100,"image_url":"https://example.com/c7.jpg","optic_cuts":["delta-point"]}]'::jsonb);
  -- restore refuses a true duplicate: retire the RMR+DPP Black (default:
  -- name the Gray), add the same set again (a retired twin never blocks),
  -- then restoring the retired one would make two
  perform public.retire_variant(v_multi, v_single);
  perform public.add_variants('cuts-test-slide', '[{"color":"Black","msrp":100,"image_url":"https://example.com/c8.jpg","optic_cuts":["delta-point","rmr"]}]'::jsonb);
  msg := null;
  begin perform public.restore_variant(v_multi); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'restore_variant: "Black" (colour Black, optic cut rmr + delta-point, SKU CT-BLK) of Cuts Test Slide is identical on every option to the active%' then
    raise exception 'restore over a set twin: got %', coalesce(msg, 'a restore');
  end if;
  -- a retired variant leaves the fit view
  if exists (select 1 from public.v_optic_slide_variant_fit where slide_variant_id = v_multi) then
    raise exception 'a retired variant is still in the fit view';
  end if;

  -- ------------------------------------------------------------ direct writes keep the pair in step
  select pv.id into v_twin from public.product_variants pv
   where pv.product_id = v_pid and pv.retired_at is null and pv.color = 'Black'
     and public.variant_cut_key(pv.id, pv.optic_cut) = 'delta-point+rmr';
  delete from public.variant_optic_cuts where variant_id = v_twin and optic_cut = 'delta-point';
  if (select optic_cut from public.product_variants where id = v_twin) <> 'rmr' then
    raise exception 'deleting the primary should move the primary to the next cut';
  end if;
  update public.product_variants set optic_cut = 'acro' where id = v_single;
  if (select array_agg(optic_cut) from public.variant_optic_cuts where variant_id = v_single) is distinct from array['acro'] then
    raise exception 'a direct one-cut write should make the set that one cut';
  end if;
  delete from public.product_variants where id = v_none;
  if exists (select 1 from public.variant_optic_cuts where variant_id = v_none) then
    raise exception 'deleting a variant should take its set with it';
  end if;

  raise notice 'variant-optic-cuts: ALL PASSED';
end $$;

-- anon reads the set and cannot write it
set local role anon;
do $$
declare msg text;
begin
  perform 1 from public.variant_optic_cuts limit 1;
  msg := null;
  begin insert into public.variant_optic_cuts (variant_id, optic_cut) select id, 'rmr' from public.product_variants limit 1;
  exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'permission denied%' then raise exception 'anon wrote variant_optic_cuts: %', coalesce(msg, 'an insert'); end if;
end $$;
reset role;

rollback;
