-- A slide variant must name its optic cut (20261213120000_slide_optic_cut_required.sql).
--
-- Run by .github/workflows/check-migrations.yml against the database the job
-- just replayed from zero, so it drives the REAL create_product() and
-- add_variants() through the REAL create_variants_for_product(). psql
-- -v ON_ERROR_STOP=1 turns any raise here into a red job. Rolled back.
--
-- Proves: a blank (absent, empty or whitespace) slide cut is refused by both
-- writers and names the row; 'none' and a real cut save; a non-slide
-- (barrel) variant with no cut is unaffected; an existing NULL-cut slide row
-- and a new 'none' row are still the same variant to the duplicate rule.
-- The same ten cases ran against production in a rolled-back transaction
-- before this file existed (the PR has the output).

begin;

do $$
declare
  msg text;
  spec constant jsonb := '{"slide_length_in":3.7,"barrel_length_in":3.7,"comp_style":"none","barrel_included":false,"comes_with_sights":false,"integrated_comp":false,"lightening_cuts":false,"has_lci":false,"required_spring_weight":"P365XL/X-MACRO Recoil Spring Assembly","threaded_barrel_ok":true}';
  prod constant jsonb := '{"brand":"Cuttest","name":"Cut Test Slide","category":"slide","platforms":["p365"],"url":"https://example.com/cut-slide","slug":"cut-test-slide"}';
  n int;
  cut_blank text;
begin
  -- 1. create_product: a slide variant with no cut is refused, by row
  foreach cut_blank in array array['absent', '', '   '] loop
    msg := null;
    begin
      perform public.create_product(prod,
        case when cut_blank = 'absent'
          then '[{"color":"Black","msrp":100,"image_url":"https://example.com/s1.jpg","is_default":true}]'::jsonb
          else jsonb_build_array(jsonb_build_object('color','Black','msrp',100,'image_url','https://example.com/s1.jpg','is_default',true,'optic_cut',cut_blank)) end,
        spec);
    exception when others then msg := sqlerrm;
    end;
    if msg is null or msg not like 'create_product: variant 1 (Black): choose an optic cut%' then
      raise exception 'create_product, slide cut %: expected the optic-cut refusal, got %', cut_blank, coalesce(msg, 'a save');
    end if;
  end loop;

  -- 2. create_product: the second row is the one named
  msg := null;
  begin
    perform public.create_product(prod,
      '[{"color":"Black","msrp":100,"image_url":"https://example.com/s1.jpg","is_default":true,"optic_cut":"rmr"},
        {"color":"Gold","msrp":100,"image_url":"https://example.com/s2.jpg"}]'::jsonb, spec);
  exception when others then msg := sqlerrm;
  end;
  if msg is null or msg not like 'create_product: variant 2 (Gold): choose an optic cut%' then
    raise exception 'create_product, row 2 blank: got %', coalesce(msg, 'a save');
  end if;

  -- 3. 'none' saves (an un-milled slide is a choice), and so does a real cut
  perform public.create_product(prod,
    '[{"color":"Black","msrp":100,"image_url":"https://example.com/s1.jpg","is_default":true,"optic_cut":"none"},
      {"color":"Gold","msrp":100,"image_url":"https://example.com/s2.jpg","optic_cut":"rmr"}]'::jsonb, spec);
  select count(*) into n from public.product_variants v join public.products p on p.id = v.product_id
   where p.slug = 'cut-test-slide' and v.optic_cut in ('none', 'rmr');
  if n <> 2 then raise exception 'the none + rmr slide saved % variants with their cuts, expected 2', n; end if;

  -- 4. add_variants: blank refused, by row; 'none' and a cut accepted
  msg := null;
  begin
    perform public.add_variants('cut-test-slide', '[{"color":"FDE","msrp":100,"image_url":"https://example.com/s3.jpg"}]'::jsonb);
  exception when others then msg := sqlerrm;
  end;
  if msg is null or msg not like 'add_variants: variant 1 (FDE): choose an optic cut%' then
    raise exception 'add_variants, blank slide cut: got %', coalesce(msg, 'a save');
  end if;
  perform public.add_variants('cut-test-slide', '[{"color":"FDE","msrp":100,"image_url":"https://example.com/s3.jpg","optic_cut":"acro"}]'::jsonb);

  -- 5. the duplicate rule: an old NULL-cut row and a new 'none' row are one variant.
  --    Write the old shape directly (as rows from before the rule exist), then
  --    ask add_variants() for the same colour with 'none'.
  update public.product_variants v set optic_cut = null
    from public.products p where p.id = v.product_id and p.slug = 'cut-test-slide' and v.color = 'Black';
  msg := null;
  begin
    perform public.add_variants('cut-test-slide', '[{"color":"Black","msrp":100,"image_url":"https://example.com/s4.jpg","optic_cut":"none"}]'::jsonb);
  exception when others then msg := sqlerrm;
  end;
  if msg is null or msg not like '%identical on every option%' then
    raise exception 'none vs an old NULL cut: expected the duplicate refusal, got %', coalesce(msg, 'a save');
  end if;

  -- 6. a non-slide category is unaffected: a barrel variant with no cut saves
  perform public.create_product(
    '{"brand":"Cuttest","name":"Cut Test Barrel","category":"barrel","platforms":["p365"],"url":"https://example.com/cut-barrel","slug":"cut-test-barrel"}'::jsonb,
    '[{"color":"Black","msrp":100,"image_url":"https://example.com/b1.jpg","is_default":true}]'::jsonb,
    '{"barrel_length_in":3.7,"barrel_type":"standard","caliber":"9mm","is_lci":false}'::jsonb);
  perform public.add_variants('cut-test-barrel', '[{"color":"Gold","msrp":100,"image_url":"https://example.com/b2.jpg"}]'::jsonb);
  select count(*) into n from public.product_variants v join public.products p on p.id = v.product_id
   where p.slug = 'cut-test-barrel' and v.optic_cut is null;
  if n <> 2 then raise exception 'barrel variants with no cut: % saved, expected 2', n; end if;

  raise notice 'slide-optic-cut: all six proofs passed';
end $$;

rollback;
