-- Variant retire / restore / delete (20261213140000_variant_retire_restore_delete.sql).
--
-- Run by .github/workflows/check-migrations.yml against the database the job
-- just replayed from zero. psql -v ON_ERROR_STOP=1 turns any raise into a red
-- job. Everything is rolled back.
--
-- Proves:
--   retire: the last active variant is refused; the default needs a new
--     default (refused without one, refused with a retired or foreign one);
--     a non-default refuses a new-default argument; a retire sets retired_at,
--     moves the default, retires the live links with it and logs the change;
--     the fit view drops the retired variant; the dry run writes nothing.
--   restore: refused when an active sibling is identical; brings back only the
--     links retired WITH the variant (a link retired earlier stays retired);
--     a retired twin does not block add_variants() adding the same variant.
--   delete: refused for a link, price history, a build, a Gunforma guide, an
--     Armory build, the only active variant and the default, each by name;
--     a clean variant is deleted with its photos counted, and logged.
--   none of the four functions runs for a signed-in non-admin.

begin;

do $$
declare
  spec constant jsonb := '{"slide_length_in":3.7,"barrel_length_in":3.7,"comp_style":"none","barrel_included":false,"comes_with_sights":false,"integrated_comp":false,"lightening_cuts":false,"has_lci":false,"required_spring_weight":"P365XL/X-MACRO Recoil Spring Assembly","threaded_barrel_ok":true}';
  v_pid uuid; v_plat uuid;
  v_black uuid; v_gold uuid; v_fde uuid; v_od uuid;
  v_link1 uuid; v_link2 uuid;
  v_partner uuid;
  msg text; r jsonb; n int; t timestamptz;
begin
  perform public.create_product(
    '{"brand":"Retiretest","name":"Retire Test Slide","category":"slide","platforms":["p365"],"url":"https://example.com/retire-slide","slug":"retire-test-slide"}',
    '[{"color":"Black","msrp":100,"image_url":"https://example.com/r1.jpg","is_default":true,"optic_cut":"rmr","sku":"RT-BLK","gallery":["https://example.com/r1b.jpg","https://example.com/r1c.jpg"]},
      {"color":"Gold","msrp":100,"image_url":"https://example.com/r2.jpg","optic_cut":"rmr","sku":"RT-GLD"},
      {"color":"FDE","msrp":100,"image_url":"https://example.com/r3.jpg","optic_cut":"none","sku":"RT-FDE","gallery":["https://example.com/r3b.jpg"]},
      {"color":"Gray","msrp":100,"image_url":"https://example.com/r4.jpg","optic_cut":"none","sku":"RT-ODG"}]'::jsonb,
    spec);
  select id into v_pid from public.products where slug = 'retire-test-slide';
  select platform_id into v_plat from public.product_platforms where product_id = v_pid limit 1;
  select id into v_black from public.product_variants where product_id = v_pid and color = 'Black';
  select id into v_gold  from public.product_variants where product_id = v_pid and color = 'Gold';
  select id into v_fde   from public.product_variants where product_id = v_pid and color = 'FDE';
  select id into v_od    from public.product_variants where product_id = v_pid and color = 'Gray';

  insert into public.partners (slug, name) values ('retire-test-shop', 'Retire Test Shop') returning id into v_partner;
  insert into public.affiliate_links (variant_id, partner_id, url) values (v_gold, v_partner, 'https://example.com/shop/gold-1') returning id into v_link1;
  insert into public.affiliate_links (variant_id, partner_id, url, retired_at)
    values (v_gold, v_partner, 'https://example.com/shop/gold-2', now() - interval '30 days') returning id into v_link2;

  -- ---------------------------------------------------------------- retire
  -- the default needs a new default
  msg := null;
  begin perform public.retire_variant(v_black); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'retire_variant: "Black" (colour Black, optic cut rmr, SKU RT-BLK) of Retire Test Slide is the default. Choose the new default%' then
    raise exception 'retire default without a new default: got %', coalesce(msg, 'a retire');
  end if;
  -- a non-default refuses a new-default argument
  msg := null;
  begin perform public.retire_variant(v_fde, v_gold); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%is not the default, so the default stays where it is%' then
    raise exception 'non-default with a new default: got %', coalesce(msg, 'a retire');
  end if;

  -- dry run writes nothing
  msg := null;
  begin perform public.retire_variant(v_gold, null, true); exception when sqlstate 'P0DRY' then msg := 'dry'; end;
  if msg is distinct from 'dry' then raise exception 'retire dry run did not raise P0DRY'; end if;
  if exists (select 1 from public.product_variants where id = v_gold and retired_at is not null)
     or exists (select 1 from public.variant_changes where variant_id = v_gold) then
    raise exception 'retire dry run wrote something';
  end if;

  -- a real retire: links go with it, logged
  r := public.retire_variant(v_gold);
  select retired_at into t from public.product_variants where id = v_gold;
  if t is null then raise exception 'retire did not set retired_at'; end if;
  if (r->>'links_retired')::int <> 1 then raise exception 'retire reported % links, expected 1 (the live one)', r->>'links_retired'; end if;
  if (select retired_at from public.affiliate_links where id = v_link1) is distinct from t then
    raise exception 'the live link was not retired with the variant';
  end if;
  if (select retired_at from public.affiliate_links where id = v_link2) = t then
    raise exception 'the separately retired link was re-stamped';
  end if;
  if not exists (select 1 from public.variant_changes where variant_id = v_gold and action = 'retire' and sku = 'RT-GLD' and product_slug = 'retire-test-slide') then
    raise exception 'retire was not logged with the variant identity';
  end if;
  if exists (select 1 from public.v_optic_slide_variant_fit where slide_variant_id = v_gold) then
    raise exception 'v_optic_slide_variant_fit still lists the retired variant';
  end if;

  -- a retired twin does not block adding the same variant again
  perform public.add_variants('retire-test-slide', '[{"color":"Gold","msrp":100,"image_url":"https://example.com/r5.jpg","optic_cut":"rmr","sku":"RT-GLD2"}]'::jsonb);

  -- restore is refused while that active twin exists
  msg := null;
  begin perform public.restore_variant(v_gold); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%is identical on every option to the active%Restoring it would make a duplicate%' then
    raise exception 'restore over an active twin: got %', coalesce(msg, 'a restore');
  end if;
  -- retire the twin, then restore: only the link retired with it comes back
  perform public.retire_variant((select id from public.product_variants where sku = 'RT-GLD2'));
  r := public.restore_variant(v_gold);
  if (select retired_at from public.product_variants where id = v_gold) is not null then raise exception 'restore did not clear retired_at'; end if;
  if (select retired_at from public.affiliate_links where id = v_link1) is not null then raise exception 'restore left the variant''s own link retired'; end if;
  if (select retired_at from public.affiliate_links where id = v_link2) is null then raise exception 'restore revived a link retired separately'; end if;
  if (r->>'links_restored')::int <> 1 or (r->>'links_still_retired')::int <> 1 then
    raise exception 'restore counts wrong: %', r;
  end if;

  -- the default moves in the same step
  msg := null;
  begin perform public.retire_variant(v_black, v_gold); exception when others then msg := sqlerrm; end;
  -- v_gold is active again, so that works; check the default moved
  if msg is not null then raise exception 'retire default with a new default: %', msg; end if;
  if not (select is_default from public.product_variants where id = v_gold) or (select is_default from public.product_variants where id = v_black) then
    raise exception 'the default did not move to Gold';
  end if;
  select count(*) into n from public.product_variants where product_id = v_pid and is_default;
  if n <> 1 then raise exception '% defaults after the move', n; end if;
  -- a retired variant cannot be the new default
  msg := null;
  begin perform public.retire_variant(v_gold, v_black); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%the new default%is retired. Choose an active variant.' then
    raise exception 'retired new default: got %', coalesce(msg, 'a retire');
  end if;

  -- ---------------------------------------------------------------- delete
  -- a link (and its price history, written by the link's insert trigger)
  msg := null;
  begin perform public.delete_variant(v_gold); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%cannot be deleted: it has 2 retailer links, has % price history row%' then
    raise exception 'delete with links: got %', coalesce(msg, 'a delete');
  end if;
  -- a build reference
  insert into public.builds (platform_id, name, status, parts_snapshot)
    values (v_plat, 'Retire test build', 'draft', jsonb_build_array(jsonb_build_object('refId', v_pid, 'variantId', v_fde, 'category', 'slide')));
  msg := null;
  begin perform public.delete_variant(v_fde); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%cannot be deleted: it is used by 1 build.%' then
    raise exception 'delete with a build reference: got %', coalesce(msg, 'a delete');
  end if;
  -- an Armory build and a Gunforma guide reference
  insert into public.gun_guides (title, platform_id, edit_token_hash, parts_snapshot)
    values ('Retire test armory build', v_plat, 'retire-test-token-hash', jsonb_build_array(jsonb_build_object('refId', v_pid, 'variantId', v_od)));
  insert into public.guides (title, platform_id, parts_snapshot, category)
    select 'Retire test guide', v_plat, jsonb_build_array(jsonb_build_object('refId', v_pid, 'variantId', v_od)), (select key from public.guide_themes limit 1)
     where exists (select 1 from public.guide_themes);
  msg := null;
  begin perform public.delete_variant(v_od); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%used by 1 Armory build%' then
    raise exception 'delete with an Armory build reference: got %', coalesce(msg, 'a delete');
  end if;
  if exists (select 1 from public.guide_themes) and msg not like '%used by 1 Gunforma guide%' then
    raise exception 'delete with a Gunforma guide reference: got %', msg;
  end if;
  -- the default
  msg := null;
  begin perform public.delete_variant(v_gold); exception when others then msg := sqlerrm; end;
  if msg not like '%is the default (retire it and choose a new default first)%' then
    raise exception 'delete the default: got %', msg;
  end if;

  -- a clean variant: Black is retired, unreferenced, has 3 photos (main + 2 gallery)
  if array_length(public.variant_delete_blockers(v_black), 1) is not null then
    raise exception 'Black should be clean, blockers: %', public.variant_delete_blockers(v_black);
  end if;
  msg := null;
  begin perform public.delete_variant(v_black, true); exception when sqlstate 'P0DRY' then msg := 'dry'; end;
  if msg is distinct from 'dry' or not exists (select 1 from public.product_variants where id = v_black) then
    raise exception 'delete dry run wrote something';
  end if;
  r := public.delete_variant(v_black);
  if (r->>'photos_deleted')::int <> 3 then raise exception 'delete counted % photos, expected 3', r->>'photos_deleted'; end if;
  if exists (select 1 from public.product_variants where id = v_black) or exists (select 1 from public.variant_images where variant_id = v_black) then
    raise exception 'delete left the variant or its photos';
  end if;
  if not exists (select 1 from public.variant_changes where variant_id = v_black and action = 'delete' and sku = 'RT-BLK') then
    raise exception 'delete was not logged';
  end if;

  -- the last active variant: retire everything but one, then try it
  perform public.retire_variant((select id from public.product_variants where sku = 'RT-FDE'));
  perform public.retire_variant((select id from public.product_variants where sku = 'RT-ODG'));
  msg := null;
  begin perform public.retire_variant(v_gold); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%is the only active variant. A part needs at least one%' then
    raise exception 'retire the last active variant: got %', coalesce(msg, 'a retire');
  end if;
  if array_to_string(public.variant_delete_blockers(v_gold), ';') not like '%is the only active variant%' then
    raise exception 'delete blockers miss "only active variant": %', public.variant_delete_blockers(v_gold);
  end if;

  raise notice 'variant-retire: retire, restore and delete cases passed';
end $$;

-- --------------------------------------------- a signed-in non-admin is refused
do $$
declare msg text; v uuid; fn text;
begin
  select id into v from public.product_variants limit 1;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', gen_random_uuid())::text, true);
  foreach fn in array array['retire', 'restore', 'delete', 'refs'] loop
    msg := null;
    begin
      case fn
        when 'retire'  then perform public.retire_variant(v);
        when 'restore' then perform public.restore_variant(v);
        when 'delete'  then perform public.delete_variant(v);
        else perform public.variant_references('retire-test-slide');
      end case;
    exception when others then msg := sqlerrm;
    end;
    if msg is null or msg not like '%admin or service_role only%' then
      raise exception 'non-admin % : got %', fn, coalesce(msg, 'it ran');
    end if;
  end loop;
  reset role;
  raise notice 'variant-retire: non-admin refused by all four';
end $$;

-- anon has no EXECUTE at all
do $$
begin
  if has_function_privilege('anon', 'public.retire_variant(uuid,uuid,boolean)', 'execute')
     or has_function_privilege('anon', 'public.restore_variant(uuid,boolean)', 'execute')
     or has_function_privilege('anon', 'public.delete_variant(uuid,boolean)', 'execute')
     or has_function_privilege('anon', 'public.variant_references(text)', 'execute') then
    raise exception 'anon can execute a variant admin function';
  end if;
end $$;

rollback;
