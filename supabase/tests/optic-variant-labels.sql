-- Optic option labels (20261215150000_optic_variant_labels.sql).
--
-- Run by .github/workflows/check-migrations.yml against the database the job
-- just replayed from zero. psql -v ON_ERROR_STOP=1 turns any raise into a red
-- job. Everything is rolled back.
--
-- Proves:
--   - optic_variant_label(): body colour always (Black too), dot colour +
--     reticle, the dot colour said once when the reticle names it (any
--     case), NV → Night Vision, any other bundle as stored, blanks skipped,
--     never the finish;
--   - create_product() and add_variants() store the optic rule on an optic
--     with no label sent, keep a label that is sent, and leave a sight (which
--     carries reticle data) and a slide on colour · finish;
--   - create_variant() called alone on an optic stores the rule over what it
--     knows (the colour), never colour · finish;
--   - update_variant() on an optic: the label follows a dot colour, reticle,
--     bundle or colour change while it is the rule's label for the OLD
--     values, does not move on a finish change, stays (with a warning naming
--     colour, dot or bundle) when typed by hand, and a blank label is the
--     rule's; on a sight a reticle change moves nothing and a colour change
--     follows colour · finish; on a slide a finish change follows colour ·
--     finish exactly as before;
--   - the backup table exists, private: anon and authenticated cannot read it;
--   - authenticated (the add-a-part preview) may call optic_variant_label, anon may not.

begin;

do $$
declare
  v_pid uuid; v_red uuid; v_green uuid; v_hand uuid; v_nv uuid; v_added uuid; v_direct uuid;
  v_sight uuid; v_slide uuid; r jsonb; l text;
begin
  -- ------------------------------------------------------------ the rule
  if public.optic_variant_label('Black', 'Red', 'MRS', null) is distinct from 'Black · Red MRS' then
    raise exception 'rule: Black/Red/MRS gave %', public.optic_variant_label('Black', 'Red', 'MRS', null);
  end if;
  if public.optic_variant_label('FDE', 'Red', '3.5 MOA', null) is distinct from 'FDE · Red 3.5 MOA' then raise exception 'rule: ACRO shape'; end if;
  if public.optic_variant_label('Green', 'Red', 'Red Circle Dot', null) is distinct from 'Green · Red Circle Dot' then
    raise exception 'rule: the dot colour was repeated: %', public.optic_variant_label('Green', 'Red', 'Red Circle Dot', null);
  end if;
  if public.optic_variant_label('Black', 'red', 'Red Circle Dot', null) is distinct from 'Black · Red Circle Dot' then raise exception 'rule: case'; end if;
  if public.optic_variant_label('Black', 'Red', '2.5 MOA', 'NV') is distinct from 'Black · Red 2.5 MOA · Night Vision' then raise exception 'rule: NV'; end if;
  if public.optic_variant_label('Black', 'Red', 'MRS', 'Ronin') is distinct from 'Black · Red MRS · Ronin' then raise exception 'rule: Ronin'; end if;
  if public.optic_variant_label('Black', null, ' ', '') is distinct from 'Black' then raise exception 'rule: blanks not skipped'; end if;
  if public.optic_variant_label(null, null, null, null) is not null then raise exception 'rule: nothing should be NULL'; end if;
  if public.optic_variant_label('Black', 'Red_', '%MRS', null) is distinct from 'Black · Red_ %MRS' then raise exception 'rule: LIKE wildcards matched'; end if;

  -- ------------------------------------------- create_product() on an optic
  perform public.create_product(
    '{"brand":"Labeltest","name":"Label Test Optic","category":"optic","platforms":["p365"],"url":"https://example.com/lt-optic","slug":"label-test-optic"}'::jsonb,
    '[{"color":"Black","finish":"Anodized","reticle_color":"Red","reticle":"MRS","msrp":299,"image_url":"https://example.com/o1.jpg","is_default":true},
      {"color":"Black","finish":"Anodized","reticle_color":"Green","reticle":"MRS","msrp":299,"image_url":"https://example.com/o2.jpg"},
      {"color":"Black","finish":"Anodized","reticle_color":"Gold","reticle":"MRS","msrp":435,"image_url":"https://example.com/o3.jpg","variant_label":"Gold (hand label)"},
      {"color":"FDE","finish":"Anodized","reticle_color":"Red","reticle":"2.5 MOA","bundle":"NV","msrp":399,"image_url":"https://example.com/o4.jpg"}]'::jsonb);
  select id into v_pid from public.products where slug = 'label-test-optic';
  select id into v_red   from public.product_variants where product_id = v_pid and reticle_color = 'Red' and bundle is null;
  select id into v_green from public.product_variants where product_id = v_pid and reticle_color = 'Green';
  select id into v_hand  from public.product_variants where product_id = v_pid and reticle_color = 'Gold';
  select id into v_nv    from public.product_variants where product_id = v_pid and bundle = 'NV';
  select string_agg(variant_label, ' / ' order by variant_label) into l from public.product_variants where product_id = v_pid;
  if l is distinct from 'Black · Green MRS / Black · Red MRS / FDE · Red 2.5 MOA · Night Vision / Gold (hand label)' then
    raise exception 'create_product optic labels: %', l;
  end if;

  -- add_variants() on an optic
  perform public.add_variants('label-test-optic',
    '[{"color":"FDE","finish":"Anodized","reticle_color":"Red","reticle":"Red Circle Dot","bundle":"Ronin","msrp":299,"image_url":"https://example.com/o5.jpg"}]'::jsonb);
  select id into v_added from public.product_variants where product_id = v_pid and bundle = 'Ronin';
  if (select variant_label from public.product_variants where id = v_added) is distinct from 'FDE · Red Circle Dot · Ronin' then
    raise exception 'add_variants optic label: %', (select variant_label from public.product_variants where id = v_added);
  end if;

  -- create_variant() alone: it knows only the colour, never colour · finish
  v_direct := public.create_variant(p_product_slug => 'label-test-optic', p_color => 'Black', p_finish => 'Anodized', p_sku => 'LT-DIRECT');
  if (select variant_label from public.product_variants where id = v_direct) is distinct from 'Black' then
    raise exception 'create_variant optic label: %', (select variant_label from public.product_variants where id = v_direct);
  end if;

  -- ------------------------------------- a sight and a slide: colour · finish
  perform public.create_product(
    '{"brand":"Labeltest","name":"Label Test Sight","category":"sight","platforms":["p365"],"url":"https://example.com/lt-sight","slug":"label-test-sight"}'::jsonb,
    '[{"color":"Black","finish":"Anodized","reticle_color":"Yellow","reticle":"Ring","msrp":99,"image_url":"https://example.com/s1.jpg","is_default":true}]'::jsonb);
  select v.id into v_sight from public.product_variants v join public.products p on p.id = v.product_id where p.slug = 'label-test-sight';
  if (select variant_label from public.product_variants where id = v_sight) is distinct from 'Black · Anodized' then
    raise exception 'a sight took the optic rule: %', (select variant_label from public.product_variants where id = v_sight);
  end if;
  perform public.create_product(
    '{"brand":"Labeltest","name":"Label Test Slide","category":"slide","platforms":["p365"],"url":"https://example.com/lt-slide","slug":"label-test-slide"}'::jsonb,
    '[{"color":"Black","finish":"Anodized","optic_cut":"none","msrp":400,"image_url":"https://example.com/sl1.jpg","is_default":true}]'::jsonb);
  select v.id into v_slide from public.product_variants v join public.products p on p.id = v.product_id where p.slug = 'label-test-slide';
  if (select variant_label from public.product_variants where id = v_slide) is distinct from 'Black · Anodized' then
    raise exception 'a slide lost colour · finish: %', (select variant_label from public.product_variants where id = v_slide);
  end if;

  -- ------------------------------------------------ update_variant(), optic
  r := public.update_variant(v_red, '{"reticle_color":"Amber"}');
  if (select variant_label from public.product_variants where id = v_red) is distinct from 'Black · Amber MRS' then
    raise exception 'optic label did not follow a dot change: %', (select variant_label from public.product_variants where id = v_red);
  end if;
  if not exists (select 1 from jsonb_array_elements(r->'changes') c where c->>'field' = 'variant_label') then
    raise exception 'the label change is not listed: %', r->'changes';
  end if;
  perform public.update_variant(v_red, '{"reticle":"2 MOA"}');
  perform public.update_variant(v_red, '{"bundle":"NV"}');
  perform public.update_variant(v_red, '{"color":"FDE"}');
  if (select variant_label from public.product_variants where id = v_red) is distinct from 'FDE · Amber 2 MOA · Night Vision' then
    raise exception 'optic label after reticle, bundle, colour: %', (select variant_label from public.product_variants where id = v_red);
  end if;
  -- a finish change moves nothing on an optic
  r := public.update_variant(v_green, '{"finish":"Hard Anodized"}');
  if (select variant_label from public.product_variants where id = v_green) is distinct from 'Black · Green MRS' then
    raise exception 'a finish change moved an optic label: %', (select variant_label from public.product_variants where id = v_green);
  end if;
  if jsonb_array_length(r->'warnings') > 0 then raise exception 'a finish change warned: %', r->'warnings'; end if;
  -- typed by hand: stays, with a warning
  r := public.update_variant(v_hand, '{"reticle_color":"Red"}');
  if (select variant_label from public.product_variants where id = v_hand) is distinct from 'Gold (hand label)'
     or r->'warnings'->>0 not like 'The label "Gold (hand label)" was typed by hand%colour, dot or bundle, change the label too.' then
    raise exception 'a hand label moved or was not warned about: % %', (select variant_label from public.product_variants where id = v_hand), r->'warnings';
  end if;
  -- a blank label is the rule's
  perform public.update_variant(v_hand, '{"variant_label":""}');
  if (select variant_label from public.product_variants where id = v_hand) is distinct from 'Black · Red MRS' then
    raise exception 'a blank optic label: %', (select variant_label from public.product_variants where id = v_hand);
  end if;

  -- ---------------------------------------- update_variant(), sight + slide
  perform public.update_variant(v_sight, '{"reticle":"Dot"}');
  if (select variant_label from public.product_variants where id = v_sight) is distinct from 'Black · Anodized' then
    raise exception 'a sight label moved on a reticle change: %', (select variant_label from public.product_variants where id = v_sight);
  end if;
  r := public.update_variant(v_sight, '{"color":"FDE"}');
  if (select variant_label from public.product_variants where id = v_sight) is distinct from 'FDE · Anodized' then
    raise exception 'a sight label did not follow colour · finish: %', (select variant_label from public.product_variants where id = v_sight);
  end if;
  perform public.update_variant(v_slide, '{"finish":"Hard Anodized"}');
  if (select variant_label from public.product_variants where id = v_slide) is distinct from 'Black · Hard Anodized' then
    raise exception 'a slide label did not follow a finish change: %', (select variant_label from public.product_variants where id = v_slide);
  end if;
  perform public.update_variant(v_slide, '{"variant_label":"Black Slide (hand)"}');
  r := public.update_variant(v_slide, '{"color":"FDE"}');
  if (select variant_label from public.product_variants where id = v_slide) is distinct from 'Black Slide (hand)'
     or r->'warnings'->>0 not like '%If it names the old colour or finish, change the label too.' then
    raise exception 'a slide hand label: % %', (select variant_label from public.product_variants where id = v_slide), r->'warnings';
  end if;

  raise notice 'optic variant labels: every path holds';
end;
$$;

-- the backup table is private
do $$
begin
  if to_regclass('public._bak_optic_labels_20261215') is null then raise exception 'backup table missing'; end if;
  if has_table_privilege('anon', 'public._bak_optic_labels_20261215', 'select')
     or has_table_privilege('authenticated', 'public._bak_optic_labels_20261215', 'select') then
    raise exception 'the backup table is readable through the API';
  end if;
  if has_function_privilege('anon', 'public.optic_variant_label(text, text, text, text)', 'execute') then
    raise exception 'anon can execute optic_variant_label';
  end if;
  if not has_function_privilege('authenticated', 'public.optic_variant_label(text, text, text, text)', 'execute') then
    raise exception 'authenticated cannot execute optic_variant_label (the add-a-part preview asks it)';
  end if;
end;
$$;

rollback;
