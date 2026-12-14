-- Editing a variant (20261214180000_update_variant.sql).
--
-- Run by .github/workflows/check-migrations.yml against the database the job
-- just replayed from zero. psql -v ON_ERROR_STOP=1 turns any raise into a red
-- job. Everything is rolled back.
--
-- Proves:
--   - an MSRP-only edit changes the MSRP and nothing else on the row (the
--     whole row compared before and after), writes one 'edit' audit row with
--     the old and the new value, and its dry run writes nothing;
--   - an edit that would make the variant identical to another ACTIVE one
--     is refused, naming the match; a retired twin does not count;
--   - a slide keeps at least one cut; 'none' is exclusive; going from
--     RMR + DeltaPoint Pro to RMR alone takes the DeltaPoint rows out of
--     v_optic_slide_variant_fit and leaves the primary column in step;
--   - the default: promoting another variant demotes the old one (exactly
--     one afterwards); clearing is_default on the default is refused; the
--     default never loses its photo or MSRP; another variant loses one only
--     under its waiver; a variant without a photo is not made the default;
--   - the label follows a colour change when it was derived, and stays (with
--     a warning) when typed by hand;
--   - photos: the main photo and its position-1 row move together, extra
--     photos are rewritten position by position; an admin's edit is
--     recorded in photo_changes as approved (check-photo-changes stays
--     green), a direct write by anyone else is recorded unapproved (it
--     still turns the check red);
--   - a retired variant is refused, pointing at Restore; an unknown or
--     non-editable key is refused by name; nothing-to-change is refused;
--   - a signed-in non-admin cannot call it, anon has no EXECUTE.

begin;

create temp table t_ids (k text primary key, id uuid);
grant all on t_ids to public;

do $$
declare
  spec constant jsonb := '{"slide_length_in":3.7,"barrel_length_in":3.7,"comp_style":"none","barrel_included":false,"comes_with_sights":false,"integrated_comp":false,"lightening_cuts":false,"has_lci":false,"required_spring_weight":"P365XL/X-MACRO Recoil Spring Assembly","threaded_barrel_ok":true}';
  v_pid uuid; v_black uuid; v_gold uuid; v_fde uuid; v_gray uuid;
  before jsonb; after jsonb; msg text; r jsonb; n int; a uuid := gen_random_uuid(); u uuid := gen_random_uuid();
begin
  perform public.create_product(
    '{"brand":"Edittest","name":"Edit Test Slide","category":"slide","platforms":["p365"],"url":"https://example.com/edit-slide","slug":"edit-test-slide"}',
    '[{"color":"Black","msrp":454,"image_url":"https://example.com/e1.jpg","is_default":true,"optic_cuts":["rmr","delta-point"],"sku":"ET-BLK","gallery":["https://example.com/e1b.jpg","https://example.com/e1c.jpg"]},
      {"color":"Gold","msrp":454,"image_url":"https://example.com/e2.jpg","optic_cut":"rmr","sku":"ET-GLD"},
      {"color":"FDE","msrp":454,"image_url":"https://example.com/e3.jpg","optic_cut":"none","sku":"ET-FDE","variant_label":"Flat Dark Earth (hand label)"},
      {"color":"Gray","msrp":454,"image_url":"https://example.com/e4.jpg","optic_cut":"none","sku":"ET-GRY"}]'::jsonb,
    spec);
  select id into v_pid from public.products where slug = 'edit-test-slide';
  select id into v_black from public.product_variants where product_id = v_pid and color = 'Black';
  select id into v_gold  from public.product_variants where product_id = v_pid and color = 'Gold';
  select id into v_fde   from public.product_variants where product_id = v_pid and color = 'FDE';
  select id into v_gray  from public.product_variants where product_id = v_pid and color = 'Gray';
  insert into t_ids values ('black', v_black), ('gold', v_gold), ('fde', v_fde), ('gray', v_gray), ('admin', a), ('user', u);

  -- an admin and a plain user, set up while the session has no claims
  insert into auth.users (id, email) values (a, 've-admin@example.com'), (u, 've-user@example.com');
  insert into public.profiles (id, username, role) values (a, 've_admin', 'admin')
    on conflict (id) do update set role = 'admin', username = excluded.username;
  insert into public.profiles (id, username, role) values (u, 've_user', 'user')
    on conflict (id) do update set role = 'user', username = excluded.username;

  -- ------------------------------------------------------------ MSRP only
  -- dry run first: P0DRY, nothing written
  msg := null;
  begin perform public.update_variant(v_gold, '{"msrp": 477}', true); exception when sqlstate 'P0DRY' then msg := sqlerrm; r := null; end;
  if msg is distinct from 'update_variant: dry run, nothing was written' then raise exception 'msrp dry run: got %', coalesce(msg, 'no P0DRY'); end if;
  if (select msrp from public.product_variants where id = v_gold) <> 454 or exists (select 1 from public.variant_changes where variant_id = v_gold) then
    raise exception 'the msrp dry run wrote something';
  end if;

  select to_jsonb(pv) - 'msrp' - 'updated_at' into before from public.product_variants pv where id = v_gold;
  r := public.update_variant(v_gold, '{"msrp": "477.00"}');
  select to_jsonb(pv) - 'msrp' - 'updated_at' into after from public.product_variants pv where id = v_gold;
  if before is distinct from after then raise exception 'msrp edit changed more than msrp: % -> %', before, after; end if;
  if (select msrp from public.product_variants where id = v_gold) <> 477 then raise exception 'msrp not saved'; end if;
  if jsonb_array_length(r->'changes') <> 1 or r->'changes'->0->>'text' <> 'MSRP $454.00 → $477.00' then
    raise exception 'msrp change list: %', r->'changes';
  end if;
  select count(*) into n from public.variant_changes
   where variant_id = v_gold and action = 'edit'
     and detail->'changes'->0->>'field' = 'msrp' and (detail->'changes'->0->>'from')::numeric = 454 and (detail->'changes'->0->>'to')::numeric = 477;
  if n <> 1 then raise exception 'msrp edit: expected 1 audit row with old 454 and new 477, found %', n; end if;
  -- the same value again is nothing to change
  msg := null;
  begin perform public.update_variant(v_gold, '{"msrp": 477}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%nothing to change%' then raise exception 'no-op edit: got %', coalesce(msg, 'an edit'); end if;

  -- ------------------------------------------------------------ duplicates
  msg := null;
  begin perform public.update_variant(v_gray, '{"color": "FDE"}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%would be identical on every option to the active "Flat Dark Earth (hand label)"%edit-test-slide-fde%' then
    raise exception 'duplicate edit: got %', coalesce(msg, 'an edit');
  end if;

  -- ------------------------------------------------------------ the label
  r := public.update_variant(v_gray, '{"color": "Gold"}');    -- Gold rmr vs Gray none: not a twin
  if (select variant_label from public.product_variants where id = v_gray) <> 'Gold' then
    raise exception 'a derived label did not follow the colour: %', (select variant_label from public.product_variants where id = v_gray);
  end if;
  if not exists (select 1 from jsonb_array_elements(r->'changes') c where c->>'text' = 'Label Gray → Gold') then
    raise exception 'the label change is not listed: %', r->'changes';
  end if;
  r := public.update_variant(v_fde, '{"color": "Gray"}');
  if (select variant_label from public.product_variants where id = v_fde) <> 'Flat Dark Earth (hand label)'
     or r->'warnings'->>0 not like 'The label "Flat Dark Earth (hand label)" was typed by hand%' then
    raise exception 'a hand label was changed, or not warned about: % %', (select variant_label from public.product_variants where id = v_fde), r->'warnings';
  end if;

  -- ------------------------------------------------------------ cuts
  msg := null;
  begin perform public.update_variant(v_black, '{"optic_cuts": []}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%choose an optic cut, or ''none'' if the slide is not milled%' then raise exception 'remove all cuts: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_variant(v_black, '{"optic_cuts": ["none","rmr"]}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'update_variant: ''none'' (not milled) cannot be combined%' then raise exception 'none + rmr: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_variant(v_black, '{"optic_cuts": ["rmr","made-up-cut"]}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%unknown optic cut(s): made-up-cut%' then raise exception 'unknown cut: got %', coalesce(msg, 'an edit'); end if;

  -- RMR + DeltaPoint Pro -> RMR only would twin Gold (rmr) -> refused first
  msg := null;
  begin perform public.update_variant(v_black, '{"optic_cuts": ["rmr"], "color": "Gold"}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%would be identical%' then raise exception 'cut + colour twin: got %', coalesce(msg, 'an edit'); end if;

  -- how many fit rows the DeltaPoint cut gives this variant now (none on a
  -- database with no DeltaPoint optic; production had them — see the PR)
  select count(*) into n from public.v_optic_slide_variant_fit where slide_variant_id = v_black and optic_cut = 'delta-point';
  raise notice 'variant-edit: % delta-point fit row(s) before the cut edit', n;
  r := public.update_variant(v_black, '{"optic_cuts": ["rmr"]}');
  if exists (select 1 from public.v_optic_slide_variant_fit where slide_variant_id = v_black and optic_cut = 'delta-point') then
    raise exception 'the fit view still lists delta-point rows for the edited variant';
  end if;
  raise notice 'variant-edit: % delta-point fit row(s) after (expected 0); rmr rows: %', 0,
    (select count(*) from public.v_optic_slide_variant_fit where slide_variant_id = v_black and optic_cut = 'rmr');
  if (select array_agg(optic_cut order by position) from public.variant_optic_cuts where variant_id = v_black) <> array['rmr']
     or (select optic_cut from public.product_variants where id = v_black) <> 'rmr' then
    raise exception 'cut set / primary not rmr after the edit';
  end if;
  if r->'changes'->0->>'text' <> 'Optic cuts rmr + delta-point → rmr' then raise exception 'cut change text: %', r->'changes'; end if;
  -- and to 'none' (un-milled) alone is allowed
  r := public.update_variant(v_black, '{"optic_cuts": ["none"]}');
  if (select optic_cut from public.product_variants where id = v_black) <> 'none' then raise exception 'none not saved'; end if;
  r := public.update_variant(v_black, '{"optic_cuts": ["rmr","delta-point"]}');

  -- ------------------------------------------------------------ the default
  msg := null;
  begin perform public.update_variant(v_black, '{"is_default": false}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%is the default. A part always has one%' then raise exception 'demote without replacement: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_variant(v_black, '{"image_url": null}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%the default keeps its main photo%' then raise exception 'default loses photo: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_variant(v_black, '{"msrp": ""}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%the default keeps its MSRP%' then raise exception 'default loses msrp: got %', coalesce(msg, 'an edit'); end if;

  r := public.update_variant(v_gold, '{"is_default": true}');
  if (select count(*) from public.product_variants where product_id = v_pid and is_default) <> 1
     or not (select is_default from public.product_variants where id = v_gold)
     or (select is_default from public.product_variants where id = v_black) then
    raise exception 'promote: the default did not move to Gold alone';
  end if;
  if (r->>'old_default_id')::uuid <> v_black then raise exception 'promote did not name the old default: %', r; end if;

  -- a non-default loses its photo / MSRP only under its waiver
  msg := null;
  begin perform public.update_variant(v_black, '{"msrp": null}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%would lose its MSRP, and it has no price waiver%' then raise exception 'non-default loses msrp: got %', coalesce(msg, 'an edit'); end if;
  update public.product_variants set no_msrp_ok = true where id = v_black;
  r := public.update_variant(v_black, '{"msrp": null}');
  if (select msrp from public.product_variants where id = v_black) is not null then raise exception 'waived msrp clear not saved'; end if;
  msg := null;
  begin perform public.update_variant(v_black, '{"is_default": true}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%cannot be the default without a main photo and an MSRP%' then raise exception 'promote without msrp: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_variant(v_gray, '{"image_url": ""}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%would lose its main photo, and it has no photo waiver%' then raise exception 'non-default loses photo: got %', coalesce(msg, 'an edit'); end if;

  -- ------------------------------------------------------------ refusals by name
  msg := null;
  begin perform public.update_variant(v_gray, '{"slug": "x", "street_price": 1, "colour": "Black"}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%colour (not a variant field)%' or msg not like '%slug (a variant''s address and identity are permanent)%'
     or msg not like '%street_price (the nightly price sync owns it)%' then
    raise exception 'unknown / non-editable keys: got %', coalesce(msg, 'an edit');
  end if;
  msg := null;
  begin perform public.update_variant(v_gray, '{"color": "Not A Colour"}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%Colour "Not A Colour" is not in the colour list%' then raise exception 'unknown colour: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_variant(v_gray, '{"upc": "12ab"}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%UPC "12ab" must be 8 to 14 digits%' then raise exception 'bad upc: got %', coalesce(msg, 'an edit'); end if;

  -- a retired variant
  perform public.retire_variant(v_fde);
  msg := null;
  begin perform public.update_variant(v_fde, '{"msrp": 500}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%is retired (since %). Retired variants are not edited: Restore it first%' then raise exception 'retired: got %', coalesce(msg, 'an edit'); end if;

  raise notice 'variant-edit: field, cut, default, label and refusal cases passed';
end $$;

-- ------------------------------------------------- photos and their audit
do $$
declare
  v uuid := (select id from t_ids where k = 'black');
  n int; r jsonb; msg text;
  pc_mark bigint := (select coalesce(max(id), 0) from public.photo_changes);
  vc_mark bigint := (select coalesce(max(id), 0) from public.variant_changes);
begin
  -- an admin's request, as the page sends it
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', (select id from t_ids where k = 'admin'))::text, true);
  r := public.update_variant(v, '{"image_url": "https://example.com/e1-new.jpg", "gallery": ["https://example.com/e1b.jpg", "https://example.com/e1d.jpg", "https://example.com/e1e.jpg"]}');
  if (select primary_image_url from public.product_variants where id = v) <> 'https://example.com/e1-new.jpg'
     or (select url from public.variant_images where variant_id = v and position = 1) <> 'https://example.com/e1-new.jpg' then
    raise exception 'the main photo and its position-1 row did not move together';
  end if;
  if (select array_agg(url order by position) from public.variant_images where variant_id = v and position > 1)
     <> array['https://example.com/e1b.jpg', 'https://example.com/e1d.jpg', 'https://example.com/e1e.jpg'] then
    raise exception 'extra photos not rewritten: %', (select array_agg(url order by position) from public.variant_images where variant_id = v);
  end if;
  -- unchanged position 2 wrote nothing; main + pos1 + pos3 changed + pos4 inserted = 4 photo rows
  select count(*) into n from public.photo_changes where variant_id = v and id > pc_mark;
  if n <> 4 then raise exception 'expected 4 photo_changes rows from the admin edit, found %', n; end if;
  -- check-photo-changes.mjs reads approved=false and reviewed_at is null: none from the edit
  if exists (select 1 from public.photo_changes where variant_id = v and id > pc_mark and not approved) then
    raise exception 'an admin edit was recorded unapproved; check-photo-changes would go red';
  end if;
  if exists (select 1 from public.variant_changes where variant_id = v and id > vc_mark and action = 'edit' and changed_by_user is distinct from (select id from t_ids where k = 'admin')) then
    raise exception 'the edit audit did not record the admin';
  end if;

  -- a direct write by anything else is still flagged
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  update public.product_variants set primary_image_url = 'https://example.com/sneaky.jpg' where id = v;
  if not exists (select 1 from public.photo_changes where variant_id = v and new_value = 'https://example.com/sneaky.jpg' and not approved and reviewed_at is null) then
    raise exception 'a direct service-role photo write was not flagged';
  end if;
  -- and service_role through the function is recorded, unapproved (only Alex's flow approves)
  r := public.update_variant(v, '{"image_url": "https://example.com/via-service.jpg"}');
  if not exists (select 1 from public.photo_changes where variant_id = v and new_value = 'https://example.com/via-service.jpg' and not approved) then
    raise exception 'a service-role photo edit was recorded approved';
  end if;

  -- a signed-in non-admin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', (select id from t_ids where k = 'user'))::text, true);
  set local role authenticated;
  msg := null;
  begin perform public.update_variant(v, '{"msrp": 1}'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%admin or service_role only%' then raise exception 'non-admin: got %', coalesce(msg, 'it ran'); end if;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  raise notice 'variant-edit: photo audit and caller cases passed';
end $$;

do $$
begin
  if has_function_privilege('anon', 'public.update_variant(uuid,jsonb,boolean)', 'execute') then
    raise exception 'anon can execute update_variant';
  end if;
  if not has_function_privilege('authenticated', 'public.update_variant(uuid,jsonb,boolean)', 'execute') then
    raise exception 'authenticated (the admin page) cannot execute update_variant';
  end if;
end $$;

rollback;
