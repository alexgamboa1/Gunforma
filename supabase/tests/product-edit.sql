-- Editing a part (20261214220000_update_product.sql).
--
-- Run by .github/workflows/check-migrations.yml against the database the job
-- just replayed from zero. psql -v ON_ERROR_STOP=1 turns any raise into a red
-- job. Everything is rolled back.
--
-- Proves:
--   - a description-only edit changes the description and nothing else on
--     the row (the whole row compared before and after), writes one
--     product_changes row with the old and the new value, and its dry run
--     writes nothing; the same for build_warning;
--   - an updated_at that is not the row's is refused ("changed since you
--     opened it"), and a missing one;
--   - locked keys (slug, category, the sync's columns) and unknown keys are
--     refused by name, with the reason;
--   - brand, name, source url and material family cannot be blanked; an
--     Other Part keeps its part type; a brand + name pair already taken is
--     refused naming the part;
--   - platforms: two on a part that is not an optic or a light is refused in
--     words; moving an Other Part from P365 to P320 lists the impact in the
--     dry run and then saves; moving a SLIDE is refused in its dry run by
--     the deferred guard that keeps the spec sheet's platform (made to fire
--     inside the function, so the dry run and the save agree);
--   - fitment confidence above 'unverified' on a part that is not approved
--     is refused; an edit that unapproves a part warns;
--   - an edit that APPROVES a part warns and does not raise: the warning
--     was appended to a text[] with no cast (22P02 malformed array
--     literal), which only this branch hit and no test covered;
--   - a new brand is a warning, not a refusal;
--   - part_history lists the edits; a signed-in non-admin can call neither
--     function, and anon has no EXECUTE.

begin;

create temp table t_ids (k text primary key, id uuid);
grant all on t_ids to public;
create temp table t_log (n serial, msg text);
grant all on t_log to public;
grant all on sequence t_log_n_seq to public;

do $$
declare
  spec constant jsonb := '{"slide_length_in":3.7,"barrel_length_in":3.7,"comp_style":"none","barrel_included":false,"comes_with_sights":false,"integrated_comp":false,"lightening_cuts":false,"has_lci":false,"required_spring_weight":"P365XL/X-MACRO Recoil Spring Assembly","threaded_barrel_ok":true}';
  v_pid uuid; v_slide uuid; v_other uuid; ts timestamptz;
  before jsonb; after jsonb; msg text; det text; r jsonb; n int; a uuid := gen_random_uuid(); u uuid := gen_random_uuid();
begin
  perform public.create_product(
    '{"brand":"Edittest","name":"Edit Test Ledge","category":"other","part_type":"thumb ledge","platforms":["p365"],"url":"https://example.com/edit-ledge","slug":"edit-test-ledge","description":"Old description.","material_family":"Aluminum","build_warning":"Old warning."}',
    '[{"color":"Black","msrp":40,"image_url":"https://example.com/l1.jpg","is_default":true,"sku":"ETL-BLK"}]'::jsonb);
  perform public.create_product(
    '{"brand":"Edittest","name":"Edit Test Slide","category":"slide","platforms":["p365"],"url":"https://example.com/edit-slide","slug":"edit-test-pslide","description":"A slide.","material_family":"Steel"}',
    '[{"color":"Black","msrp":454,"image_url":"https://example.com/s1.jpg","is_default":true,"optic_cut":"rmr","sku":"ETS-BLK"}]'::jsonb,
    spec);
  perform public.create_product(
    '{"brand":"Edittest","name":"Edit Test Other Ledge","category":"other","part_type":"thumb ledge","platforms":["p365"],"url":"https://example.com/edit-ledge-2","slug":"edit-test-ledge-2","material_family":"Aluminum"}',
    '[{"color":"Black","msrp":40,"image_url":"https://example.com/l2.jpg","is_default":true}]'::jsonb);
  select id into v_pid from public.products where slug = 'edit-test-ledge';
  select id into v_slide from public.products where slug = 'edit-test-pslide';
  select id into v_other from public.products where slug = 'edit-test-ledge-2';
  insert into t_ids values ('ledge', v_pid), ('slide', v_slide), ('admin', a), ('user', u);

  insert into auth.users (id, email) values (a, 'pe-admin@example.com'), (u, 'pe-user@example.com');
  insert into public.profiles (id, username, role) values (a, 'test_admin_pe', 'admin')
    on conflict (id) do update set role = 'admin', username = excluded.username;
  insert into public.profiles (id, username, role) values (u, 'test_builder_a', 'user')
    on conflict (id) do update set role = 'user', username = excluded.username;

  -- ------------------------------------------------------- description only
  select updated_at into ts from public.products where id = v_pid;
  msg := null;
  begin perform public.update_product(v_pid, '{"description": "New description."}', ts, true);
  exception when sqlstate 'P0DRY' then msg := sqlerrm; get stacked diagnostics det = pg_exception_detail; end;
  if msg is distinct from 'update_product: dry run, nothing was written' then raise exception 'description dry run: got %', coalesce(msg, 'no P0DRY'); end if;
  if (det::jsonb)->'changes'->0->>'text' <> 'Description "Old description." → "New description."' then raise exception 'dry run change list: %', det; end if;
  if (select description from public.products where id = v_pid) <> 'Old description.' or exists (select 1 from public.product_changes where product_id = v_pid) then
    raise exception 'the description dry run wrote something';
  end if;

  select to_jsonb(p) - 'description' - 'search_vector' into before from public.products p where id = v_pid;
  r := public.update_product(v_pid, '{"description": "New description."}', ts);
  select to_jsonb(p) - 'description' - 'search_vector' into after from public.products p where id = v_pid;
  if before is distinct from after then raise exception 'description edit changed more than the description: % -> %', before, after; end if;
  if (select description from public.products where id = v_pid) <> 'New description.' then raise exception 'description not saved'; end if;
  select count(*) into n from public.product_changes
   where product_id = v_pid and action = 'edit' and jsonb_array_length(detail->'changes') = 1
     and detail->'changes'->0->>'field' = 'description'
     and detail->'changes'->0->>'from' = 'Old description.' and detail->'changes'->0->>'to' = 'New description.';
  if n <> 1 then raise exception 'description edit: expected 1 audit row with old and new, found %', n; end if;

  -- ------------------------------------------------------- build warning only
  select to_jsonb(p) - 'build_warning' into before from public.products p where id = v_pid;
  r := public.update_product(v_pid, '{"build_warning": "Needs the long takedown pin."}', ts);
  select to_jsonb(p) - 'build_warning' into after from public.products p where id = v_pid;
  if before is distinct from after then raise exception 'build_warning edit changed more than the warning: % -> %', before, after; end if;
  if not exists (select 1 from public.product_changes where product_id = v_pid
                  and detail->'changes'->0->>'field' = 'build_warning' and detail->'changes'->0->>'from' = 'Old warning.'
                  and detail->'changes'->0->>'to' = 'Needs the long takedown pin.') then
    raise exception 'build_warning audit row missing';
  end if;
  -- blanking an optional text clears it
  r := public.update_product(v_pid, '{"build_warning": ""}', ts);
  if (select build_warning from public.products where id = v_pid) is not null then raise exception 'a blank build warning was not cleared'; end if;
  -- the same value again is nothing to change
  msg := null;
  begin perform public.update_product(v_pid, '{"description": "New description."}', ts); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%nothing to change%' then raise exception 'no-op edit: got %', coalesce(msg, 'an edit'); end if;

  -- ------------------------------------------------------- stale updated_at
  msg := null;
  begin perform public.update_product(v_pid, '{"description": "x"}', '2000-01-01T00:00:00Z'); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%"Edit Test Ledge" changed since you opened it%Reload the page%' then raise exception 'stale updated_at: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_product(v_pid, '{"description": "x"}', null); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%send the part''s updated_at%' then raise exception 'missing updated_at: got %', coalesce(msg, 'an edit'); end if;

  -- ------------------------------------------------------- refused by name
  msg := null;
  begin perform public.update_product(v_pid, '{"slug": "x", "category": "slide", "street_price": 1, "colour": "Black"}', ts); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%slug (a part''s address and identity are permanent%' or msg not like '%category (the category decides which spec sheet exists%'
     or msg not like '%street_price (the nightly price sync owns it)%' or msg not like '%colour (not a part field)%' then
    raise exception 'locked / unknown keys: got %', coalesce(msg, 'an edit');
  end if;

  -- ------------------------------------------------------- required fields
  msg := null;
  begin perform public.update_product(v_pid, '{"name": "  "}', ts); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'update_product: Name is required and cannot be blank%' then raise exception 'blank name: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_product(v_pid, '{"url": null}', ts); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'update_product: Source URL is required%' then raise exception 'blank url: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_product(v_pid, '{"material_family": ""}', ts); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'update_product: Material family is required%' then raise exception 'blank material family: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_product(v_pid, '{"brand": ""}', ts); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like 'update_product: Brand is required%' then raise exception 'blank brand: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_product(v_pid, '{"part_type": ""}', ts); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%an Other Part keeps its part type%' then raise exception 'blank part type: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_product(v_pid, '{"name": "edit test other ledge"}', ts); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%already has a part named "edit test other ledge" (edit-test-ledge-2)%' then raise exception 'duplicate name: got %', coalesce(msg, 'an edit'); end if;
  msg := null;
  begin perform public.update_product(v_pid, '{"restricted_states": ["CA","XX"]}', ts); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%XX is not a US state%' then raise exception 'bad state: got %', coalesce(msg, 'an edit'); end if;

  -- ------------------------------------------------------- platforms
  msg := null;
  begin perform public.update_product(v_pid, '{"platforms": ["p365","p320"]}', ts); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%a part belongs to one platform; only optics and lights cross%' then raise exception 'two platforms: got %', coalesce(msg, 'an edit'); end if;
  msg := null; det := null;
  begin perform public.update_product(v_pid, '{"platforms": ["p320"]}', ts, true);
  exception when sqlstate 'P0DRY' then msg := sqlerrm; get stacked diagnostics det = pg_exception_detail; end;
  if msg is null or not exists (select 1 from jsonb_array_elements_text((det::jsonb)->'impact') i where i like 'Leaves p365:%gun model%')
     or not exists (select 1 from jsonb_array_elements_text((det::jsonb)->'impact') i where i like 'Joins p320:%') then
    raise exception 'platform dry run did not list the impact: %', det;
  end if;
  r := public.update_product(v_pid, '{"platforms": ["p320"]}', ts);
  if (select array_agg(pl.slug) from public.product_platforms pp join public.platforms pl on pl.id = pp.platform_id where pp.product_id = v_pid) <> array['p320'] then
    raise exception 'platform move not saved';
  end if;
  -- a slide's spec sheet holds its platform: the deferred guard fires in the dry run
  select updated_at into ts from public.products where id = v_slide;
  msg := null;
  begin perform public.update_product(v_slide, '{"platforms": ["p320"]}', ts, true); exception when others then msg := sqlerrm; end;
  if msg is null or msg like '%dry run, nothing was written%' then raise exception 'slide platform move passed its dry run: %', coalesce(msg, 'an edit'); end if;
  insert into t_log (msg) values ('slide platform move refused with: ' || msg);

  -- ------------------------------------------------------- confidence / approval
  select updated_at into ts from public.products where id = v_pid;
  if not (public.product_data_status(v_slide) ->> 'approved')::boolean then
    msg := null;
    begin perform public.update_product(v_slide, '{"fitment_confidence": "verified"}', ts); exception when others then msg := sqlerrm; end;
    if msg is null or msg not like '%is only for an approved part%' then raise exception 'confidence on an unapproved part: got %', coalesce(msg, 'an edit'); end if;
  end if;
  r := public.update_product(v_pid, '{"brand": "Edittest Two"}', ts);
  if not exists (select 1 from jsonb_array_elements_text(r->'warnings') w where w like '"Edittest Two" is not a brand in the catalog yet%') then
    raise exception 'a new brand was not warned about: %', r->'warnings';
  end if;
  if (select m.name from public.products p join public.manufacturers m on m.id = p.brand_id where p.id = v_pid) <> 'Edittest Two' then raise exception 'brand not saved'; end if;

  -- ------------------------------------------- an edit that APPROVES a part
  -- 20261224060000_fix_update_product_approve_warning.sql. The sentence was
  -- appended to a text[] with no cast, so Postgres read it as an ARRAY
  -- literal and raised 22P02 malformed array literal: "This change approves
  -- the part." — a message that names the sentence and sounds like bad data.
  -- Only this branch: the unapprove branch beside it is a concatenation,
  -- which is already text, so it always worked and this one was never run
  -- by a test. edit-test-ledge-2 is created with no description, the one
  -- thing product_data_status() then reports missing, so giving it one
  -- approves it — the live case was a slide missing only that.
  before := public.product_data_status(v_other);
  if (before ->> 'approved')::boolean
     or not exists (select 1 from jsonb_array_elements_text(before -> 'missing') m where m = 'description') then
    raise exception 'approve case: expected a part unapproved for its description alone, got %', before;
  end if;
  select updated_at into ts from public.products where id = v_other;
  msg := null; det := null;
  begin
    perform public.update_product(v_other, '{"description": "A thumb ledge for the P365."}', ts, true);
  exception
    when sqlstate 'P0DRY' then msg := sqlerrm; get stacked diagnostics det = pg_exception_detail;
    when others then raise exception 'the approve dry run raised % (%)', sqlerrm, sqlstate;
  end;
  if msg is null then raise exception 'the approve dry run did not reach P0DRY'; end if;
  if not exists (select 1 from jsonb_array_elements_text((det::jsonb) -> 'warnings') w where w = 'This change approves the part.') then
    raise exception 'the approve dry run did not warn: %', (det::jsonb) -> 'warnings';
  end if;
  if ((det::jsonb) ->> 'approved_before')::boolean or not ((det::jsonb) ->> 'approved')::boolean then
    raise exception 'the approve dry run reported the wrong approval: %', det;
  end if;
  if (public.product_data_status(v_other) ->> 'approved')::boolean then raise exception 'the approve dry run wrote'; end if;
  r := public.update_product(v_other, '{"description": "A thumb ledge for the P365."}', ts);
  if not exists (select 1 from jsonb_array_elements_text(r -> 'warnings') w where w = 'This change approves the part.') then
    raise exception 'the approve save did not warn: %', r -> 'warnings';
  end if;
  if not (public.product_data_status(v_other) ->> 'approved')::boolean then
    raise exception 'the part is still not approved: %', public.product_data_status(v_other);
  end if;

  -- ------------------------------------------------------- history
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', a)::text, true);
  r := public.part_history(v_pid);
  if jsonb_array_length(r) < 4 or r->0->>'kind' <> 'part' then raise exception 'part_history: %', r; end if;
  perform set_config('request.jwt.claims', '', true);
  raise notice 'product-edit: field, refusal, platform and history cases passed';
end $$;

do $$
declare v uuid := (select id from t_ids where k = 'ledge'); ts timestamptz := (select updated_at from public.products where id = (select id from t_ids where k = 'ledge')); msg text;
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', (select id from t_ids where k = 'user'))::text, true);
  set local role authenticated;
  msg := null;
  begin perform public.update_product(v, '{"description": "x"}', ts); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%admin or service_role only%' then raise exception 'non-admin update_product: got %', coalesce(msg, 'it ran'); end if;
  msg := null;
  begin perform public.part_history(v); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%admin or service_role only%' then raise exception 'non-admin part_history: got %', coalesce(msg, 'it ran'); end if;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if has_function_privilege('anon', 'public.update_product(uuid,jsonb,timestamptz,boolean)', 'execute')
     or has_function_privilege('anon', 'public.part_history(uuid)', 'execute') then
    raise exception 'anon can execute update_product or part_history';
  end if;
  if exists (select 1 from information_schema.role_table_grants where table_name = 'product_changes' and grantee in ('anon', 'authenticated')) then
    raise exception 'product_changes is readable by anon or authenticated';
  end if;
  raise notice 'product-edit: caller cases passed';
end $$;

select msg from t_log order by n;

rollback;
