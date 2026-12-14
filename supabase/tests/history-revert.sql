-- Revert from History (2026-12-15): an entry's "from" values sent back
-- through update_product() / update_variant() as an ordinary edit.
--
-- The page does the reverting (gunforma-admin-part.html, peRvStart): it
-- reads an entry from part_history() and sends {field: from} to the same
-- function that made it. This file proves, on the replayed database, that
-- doing exactly that:
--   - restores the old value, changes nothing else on the row, and writes a
--     NEW audit row (from/to swapped) — the original row stays;
--   - works for a several-field entry, and for a variant entry through
--     update_variant();
--   - is refused, in words, for a locked field, a required field sent back
--     as blank, a variant revert that would recreate a twin (the duplicate
--     rule), and a stale updated_at;
--   - part_history() names each entry's row id and its variant.
-- "Changed again since" is the page's rule (a newer entry on the same field,
-- or the database's current "from" not being the entry's "to"); it is pinned
-- in scripts/admin-part-edit.test.mjs.
begin;

do $$
declare
  v_pid uuid; v_black uuid; v_gray uuid; ts timestamptz; ts0 timestamptz;
  before jsonb; after jsonb; msg text; r jsonb; n int; e jsonb; ch jsonb; k text;
begin
  perform public.create_product(
    '{"brand":"Reverttest","name":"Revert Test Ledge","category":"other","part_type":"thumb ledge","platforms":["p365"],"url":"https://example.com/revert-ledge","slug":"revert-test-ledge","description":"First description.","material_family":"Aluminum"}',
    '[{"color":"Black","msrp":40,"image_url":"https://example.com/r1.jpg","is_default":true,"sku":"RTL-BLK"},
      {"color":"Gray","msrp":50,"image_url":"https://example.com/r2.jpg","sku":"RTL-GRY"}]'::jsonb);
  select id into v_pid from public.products where slug = 'revert-test-ledge';
  select id into v_black from public.product_variants where product_id = v_pid and color = 'Black';
  select id into v_gray from public.product_variants where product_id = v_pid and color = 'Gray';

  -- ---------------------------------------------------- one-field part revert
  select to_jsonb(p) - 'updated_at' - 'search_vector' into before from public.products p where id = v_pid;
  select updated_at into ts from public.products where id = v_pid;
  perform public.update_product(v_pid, '{"description": "Second description."}', ts);
  -- what the page does: the entry, as part_history() returns it
  e := public.part_history(v_pid) -> 0;
  if e ->> 'kind' <> 'part' or e ->> 'id' is null then raise exception 'part entry without its id: %', e; end if;
  ch := '{}'::jsonb;
  for r in select * from jsonb_array_elements(e -> 'changes') loop ch := ch || jsonb_build_object(r ->> 'field', r -> 'from'); end loop;
  select updated_at into ts from public.products where id = v_pid;
  r := public.update_product(v_pid, ch, ts);
  select to_jsonb(p) - 'updated_at' - 'search_vector' into after from public.products p where id = v_pid;
  if before is distinct from after then raise exception 'revert did not restore the row exactly: % -> %', before, after; end if;
  select count(*) into n from public.product_changes where product_id = v_pid;
  if n <> 2 then raise exception 'revert: expected the original and a new audit row, found %', n; end if;
  if not exists (select 1 from public.product_changes where product_id = v_pid
                  and detail -> 'changes' -> 0 ->> 'from' = 'Second description.'
                  and detail -> 'changes' -> 0 ->> 'to' = 'First description.') then
    raise exception 'the revert''s audit row is not from/to swapped';
  end if;
  if not exists (select 1 from public.product_changes where product_id = v_pid
                  and detail -> 'changes' -> 0 ->> 'to' = 'Second description.') then
    raise exception 'the original audit row is gone';
  end if;

  -- ------------------------------------------------ several-field part revert
  select to_jsonb(p) - 'updated_at' - 'search_vector' into before from public.products p where id = v_pid;
  select updated_at into ts from public.products where id = v_pid;
  perform public.update_product(v_pid, '{"name": "Revert Test Ledge Two", "build_warning": "Long pin.", "best_for": ["carry"]}', ts);
  e := public.part_history(v_pid) -> 0;
  if jsonb_array_length(e -> 'changes') <> 3 then raise exception 'three-field entry: %', e; end if;
  ch := '{}'::jsonb;
  for r in select * from jsonb_array_elements(e -> 'changes') loop ch := ch || jsonb_build_object(r ->> 'field', r -> 'from'); end loop;
  select updated_at into ts from public.products where id = v_pid;
  perform public.update_product(v_pid, ch, ts);
  select to_jsonb(p) - 'updated_at' - 'search_vector' into after from public.products p where id = v_pid;
  if before is distinct from after then raise exception 'several-field revert did not restore the row: % -> %', before, after; end if;

  -- --------------------------------------------------------- variant revert
  select to_jsonb(v) into before from public.product_variants v where id = v_gray;
  perform public.update_variant(v_gray, '{"msrp": 55, "sku": "RTL-GRY-2"}');
  select x into e from jsonb_array_elements(public.part_history(v_pid)) x where x ->> 'kind' = 'variant' limit 1;
  if (e ->> 'variant_id')::uuid is distinct from v_gray or e ->> 'id' is null or e ->> 'variant_slug' is null then
    raise exception 'variant entry does not name its variant: %', e;
  end if;
  ch := '{}'::jsonb;
  for r in select * from jsonb_array_elements(e -> 'changes') loop ch := ch || jsonb_build_object(r ->> 'field', r -> 'from'); end loop;
  perform public.update_variant((e ->> 'variant_id')::uuid, ch);
  select to_jsonb(v) into after from public.product_variants v where id = v_gray;
  if before - 'updated_at' is distinct from after - 'updated_at' then raise exception 'variant revert did not restore: % -> %', before, after; end if;
  select count(*) into n from public.variant_changes where variant_id = v_gray and action = 'edit';
  if n <> 2 then raise exception 'variant revert: expected 2 edit rows, found %', n; end if;

  -- ------------------------------------------------- refusals keep their words
  -- a locked field (an entry written outside the page can name one)
  select updated_at into ts from public.products where id = v_pid;
  msg := null;
  begin perform public.update_product(v_pid, '{"slug": "revert-test-ledge-old"}', ts, true); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%slug (a part''s address and identity are permanent%' then raise exception 'locked revert: got %', coalesce(msg, 'it ran'); end if;
  -- a required field whose old value was blank
  msg := null;
  begin perform public.update_product(v_pid, '{"name": null}', ts, true); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%Name is required and cannot be blank%' then raise exception 'required revert: got %', coalesce(msg, 'it ran'); end if;
  -- the duplicate rule: Gray -> Green, then Black -> Gray; reverting the first would make two Grays
  perform public.update_variant(v_gray, '{"color": "Green"}');
  perform public.update_variant(v_black, '{"color": "Gray"}');
  msg := null;
  begin perform public.update_variant(v_gray, '{"color": "Gray"}', true); exception when others then msg := sqlerrm; end;
  if msg is null or msg like '%dry run%' then raise exception 'twin revert: got %', coalesce(msg, 'it ran'); end if;
  -- a stale updated_at
  ts0 := ts - interval '1 day';
  msg := null;
  begin perform public.update_product(v_pid, '{"description": "x"}', ts0, true); exception when others then msg := sqlerrm; end;
  if msg is null or msg not like '%changed since you opened it%' then raise exception 'stale revert: got %', coalesce(msg, 'it ran'); end if;

  raise notice 'history-revert: every case passed';
end $$;

rollback;
