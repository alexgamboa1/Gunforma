-- Retailer links on the Edit part page (2026-12-15): update_variant_links().
--
-- Drives the function on the replayed database and holds every rule:
--   - add: the tracked link is BUILT for an Awin partner — the same string
--     create_product() builds for the same URL (one construction,
--     awin_tracked_url()) — and absent for a partner without an Awin id;
--   - a typed Awin link whose merchant id is not the partner's is refused
--     naming both ids (awinmid= and pclick's m=), and an Awin link on a
--     partner with no Awin id is refused;
--   - change: a new URL or a new retailer REBUILDS the tracked link, and the
--     before -> after list shows it; a retailer with no Awin id clears it;
--     a tracked link sent blank is rebuilt; a typed one is checked and kept;
--   - only http(s) addresses, in add, change and the tracked link, and in
--     create_product() too; the sync's keys and the rest refused by name;
--   - retire: the link leaves the live read go.js makes; restore brings it
--     back; a retired variant's links stay retired (every action refused);
--   - no two live links to the same retailer and URL on one variant;
--   - History: part_history() returns each link action as kind 'link' with
--     its link_id; sending an entry's "from" values back restores the link
--     and writes a NEW audit row;
--   - the dry run writes nothing (links, audit, price_history); price_history
--     gets one baseline row per ADDED link (its existing trigger) and none
--     from a change, a retire or a restore; link_clicks is never touched;
--   - a signed-in non-admin cannot call it; anon cannot execute it.
begin;

create function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.dry(q text) returns jsonb language plpgsql as $$
declare d text;
begin
  execute q;
  raise exception 'expected a P0DRY dry run, the call wrote: %', q;
exception when sqlstate 'P0DRY' then
  get stacked diagnostics d = pg_exception_detail;
  return d::jsonb;
end $$;
create function pg_temp.must(q text, want text) returns void language plpgsql as $$
declare m text := pg_temp.err(q);
begin
  if m is null then raise exception 'expected a refusal containing "%", it ran: %', want, q; end if;
  if position(want in m) = 0 then raise exception 'expected "%", got: %', want, m; end if;
end $$;

create temp table t_ids (k text primary key, id uuid);

do $$
declare
  v_pid uuid; v_black uuid; v_gray uuid; v_other uuid; a uuid := gen_random_uuid(); u uuid := gen_random_uuid();
  v_l1 uuid; v_l2 uuid; v_cp uuid; d jsonb; r jsonb; n int; n2 int; ph int; lc int; vc int; e jsonb; ch jsonb; x jsonb;
  c_built constant text := 'https://www.awin1.com/cread.php?awinmid=99001&awinaffid=2959345&clickref=build-detail_linktest-ledge&ued=https%3A%2F%2Fshop-a.example.com%2Fp%2F1';
begin
  insert into public.partners (slug, name, awin_merchant_id) values
    ('linktest-awin-a', 'Linktest Shop A', '99001'), ('linktest-awin-b', 'Linktest Shop B', '99002'), ('linktest-plain', 'Linktest Plain Shop', null);

  -- create_product() builds the link for the same URL: the construction both must share
  perform public.create_product(
    '{"brand":"Linktest","name":"Linktest Ledge","category":"other","part_type":"thumb ledge","platforms":["p365"],"url":"https://example.com/linktest","slug":"linktest-ledge","material_family":"Aluminum"}',
    '[{"color":"Black","msrp":40,"image_url":"https://example.com/l1.jpg","is_default":true,"sku":"LT-BLK","links":[{"partner_slug":"linktest-awin-a","url":"https://shop-a.example.com/p/1"}]},
      {"color":"Gray","msrp":50,"image_url":"https://example.com/l2.jpg","sku":"LT-GRY"}]'::jsonb);
  select id into v_pid from public.products where slug = 'linktest-ledge';
  select id into v_black from public.product_variants where product_id = v_pid and color = 'Black';
  select id into v_gray from public.product_variants where product_id = v_pid and color = 'Gray';
  select id into v_other from public.product_variants where id <> v_black and id <> v_gray and retired_at is null limit 1;
  select id into v_cp from public.affiliate_links where variant_id = v_black;
  if (select affiliate_url from public.affiliate_links where id = v_cp) is distinct from c_built then
    raise exception 'create_product built %, not the construction', (select affiliate_url from public.affiliate_links where id = v_cp);
  end if;
  insert into t_ids values ('pid', v_pid), ('black', v_black), ('gray', v_gray), ('other', v_other), ('cp', v_cp), ('admin', a), ('user', u);
  insert into auth.users (id, email) values (a, 'lt-admin@example.com'), (u, 'lt-user@example.com');
  insert into public.profiles (id, username, role) values (a, 'lt_admin', 'admin') on conflict (id) do update set role = 'admin', username = excluded.username;
  insert into public.profiles (id, username, role) values (u, 'lt_user', 'user') on conflict (id) do update set role = 'user', username = excluded.username;
  -- create_product() now holds the retailer URL to http(s) as well
  perform pg_temp.must($q$select public.create_product('{"brand":"Linktest","name":"Linktest Bad Url","category":"other","part_type":"thumb ledge","platforms":["p365"],"url":"https://example.com/lt-bad","slug":"linktest-bad-url","material_family":"Aluminum"}',
    '[{"color":"Black","msrp":40,"image_url":"https://example.com/l1.jpg","is_default":true,"links":[{"partner_slug":"linktest-plain","url":"ftp://shop.example.com/x"}]}]'::jsonb)$q$,
    'must be a web address starting with http:// or https://');

  -- ------------------------------------------------------ dry run, nothing written
  select count(*) into n from public.affiliate_links where variant_id = v_gray;
  select count(*) into vc from public.variant_changes where variant_id = v_gray;
  select count(*) into ph from public.price_history;
  d := pg_temp.dry(format($q$select public.update_variant_links(%L, '{"add":[{"partner_slug":"linktest-awin-a","url":"https://shop-a.example.com/p/1"}]}', true)$q$, v_gray));
  if (select count(*) from public.affiliate_links where variant_id = v_gray) <> n
     or (select count(*) from public.variant_changes where variant_id = v_gray) <> vc
     or (select count(*) from public.price_history) <> ph then
    raise exception 'the dry run wrote something';
  end if;
  if not exists (select 1 from jsonb_array_elements(d -> 'changes') c where c ->> 'field' = 'affiliate_url' and c ->> 'to' = c_built and c ->> 'text' like '%(built)') then
    raise exception 'the dry run does not show the built tracked link: %', d;
  end if;

  -- ------------------------------------------------------------- add, Awin
  r := public.update_variant_links(v_gray, '{"add":[{"partner_slug":"linktest-awin-a","url":"https://shop-a.example.com/p/1","notes":"first"}]}');
  v_l1 := (r -> 'ops' -> 0 ->> 'link_id')::uuid;
  if (select affiliate_url from public.affiliate_links where id = v_l1) is distinct from c_built then
    raise exception 'added link not built like create_product: %', (select affiliate_url from public.affiliate_links where id = v_l1);
  end if;
  if (select count(*) from public.price_history) <> ph + 1 then raise exception 'an added link should get exactly one baseline price_history row (its trigger)'; end if;
  if not exists (select 1 from public.variant_changes where variant_id = v_gray and action = 'link_add' and detail ->> 'link_id' = v_l1::text) then
    raise exception 'the add was not audited';
  end if;
  -- --------------------------------------------------------- add, not Awin
  r := public.update_variant_links(v_gray, '{"add":[{"partner_slug":"linktest-plain","url":"https://plain.example.com/item"}]}');
  v_l2 := (r -> 'ops' -> 0 ->> 'link_id')::uuid;
  if (select affiliate_url from public.affiliate_links where id = v_l2) is not null then raise exception 'a non-Awin partner got a tracked link'; end if;
  if not exists (select 1 from jsonb_array_elements_text(r -> 'warnings') w where w like '%no Awin merchant id%no commission%') then
    raise exception 'no "earns no commission" warning for an untracked link: %', r;
  end if;
  insert into t_ids values ('l1', v_l1), ('l2', v_l2);

  -- --------------------------------------------------- merchant id mismatch
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"add":[{"partner_slug":"linktest-awin-a","url":"https://shop-a.example.com/p/2","affiliate_url":"https://www.awin1.com/cread.php?awinmid=46059&awinaffid=2959345&ued=x"}]}')$q$, v_gray),
    'carries Awin merchant 46059 but partner "linktest-awin-a" is merchant 99001');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"add":[{"partner_slug":"linktest-awin-a","url":"https://shop-a.example.com/p/2","affiliate_url":"https://www.awin1.com/pclick.php?p=1&a=2959345&m=46059"}]}')$q$, v_gray),
    'carries Awin merchant 46059 but partner "linktest-awin-a" is merchant 99001');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"change":[{"id":"%s","affiliate_url":"https://www.awin1.com/cread.php?awinmid=99002&awinaffid=2959345"}]}')$q$, v_gray, v_l1),
    'carries Awin merchant 99002 but partner "linktest-awin-a" is merchant 99001');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"add":[{"partner_slug":"linktest-plain","url":"https://plain.example.com/2","affiliate_url":"https://www.awin1.com/cread.php?awinmid=99001"}]}')$q$, v_gray),
    'carries Awin merchant 99001 but partner "linktest-plain" is not an Awin merchant');
  -- a typed tracked link with the right merchant is stored as typed
  r := public.update_variant_links(v_gray, format('{"change":[{"id":"%s","affiliate_url":"https://www.awin1.com/cread.php?awinmid=99001&awinaffid=2959345&clickref=typed&ued=x"}]}', v_l1)::jsonb);
  if (select affiliate_url from public.affiliate_links where id = v_l1) not like '%clickref=typed%' then raise exception 'a typed tracked link was not kept'; end if;
  -- sent blank, it is rebuilt
  r := public.update_variant_links(v_gray, format('{"change":[{"id":"%s","affiliate_url":""}]}', v_l1)::jsonb);
  if (select affiliate_url from public.affiliate_links where id = v_l1) is distinct from c_built then raise exception 'a blank tracked link was not rebuilt'; end if;

  -- ------------------------------------------- partner or URL change rebuilds
  ph := (select count(*) from public.price_history);
  d := pg_temp.dry(format($q$select public.update_variant_links(%L, '{"change":[{"id":"%s","url":"https://shop-a.example.com/p/9"}]}', true)$q$, v_gray, v_l1));
  if not exists (select 1 from jsonb_array_elements(d -> 'changes') c where c ->> 'field' = 'affiliate_url' and c ->> 'from' = c_built
                  and c ->> 'to' like '%ued=https%3A%2F%2Fshop-a.example.com%2Fp%2F9' and c ->> 'text' like '%(rebuilt)') then
    raise exception 'a URL change does not show the rebuilt tracked link before -> after: %', d -> 'changes';
  end if;
  r := public.update_variant_links(v_gray, format('{"change":[{"id":"%s","partner_slug":"linktest-awin-b"}]}', v_l1)::jsonb);
  if (select affiliate_url from public.affiliate_links where id = v_l1) not like 'https://www.awin1.com/cread.php?awinmid=99002&%ued=https%3A%2F%2Fshop-a.example.com%2Fp%2F1' then
    raise exception 'a retailer change did not rebuild with the new merchant: %', (select affiliate_url from public.affiliate_links where id = v_l1);
  end if;
  r := public.update_variant_links(v_gray, format('{"change":[{"id":"%s","partner_slug":"linktest-plain","url":"https://plain.example.com/other"}]}', v_l1)::jsonb);
  if (select affiliate_url from public.affiliate_links where id = v_l1) is not null then raise exception 'moving to a non-Awin retailer did not clear the tracked link'; end if;
  if not exists (select 1 from jsonb_array_elements_text(r -> 'warnings') w where w like 'Tracked link cleared%') then raise exception 'no warning when the tracked link was cleared'; end if;
  if (select count(*) from public.price_history) <> ph then raise exception 'a change wrote price_history'; end if;
  -- back to Awin A and the first URL, for what follows
  r := public.update_variant_links(v_gray, format('{"change":[{"id":"%s","partner_slug":"linktest-awin-a","url":"https://shop-a.example.com/p/1"}]}', v_l1)::jsonb);
  if (select affiliate_url from public.affiliate_links where id = v_l1) is distinct from c_built then raise exception 'moving back did not rebuild'; end if;

  -- pins: a URL change with pins set warns; a pin sent blank is cleared
  update public.affiliate_links set op_mpn = 'LT-MPN-1' where id = v_l1;   -- as the sync would fill it
  r := public.update_variant_links(v_gray, format('{"change":[{"id":"%s","url":"https://shop-a.example.com/p/3"}]}', v_l1)::jsonb);
  if not exists (select 1 from jsonb_array_elements_text(r -> 'warnings') w where w like '%sync pins stay (Sync pin: MPN LT-MPN-1)%') then raise exception 'no pin warning: %', r -> 'warnings'; end if;
  r := public.update_variant_links(v_gray, format('{"change":[{"id":"%s","op_mpn":""}]}', v_l1)::jsonb);
  if (select op_mpn from public.affiliate_links where id = v_l1) is not null then raise exception 'a pin sent blank was not cleared'; end if;
end $$;

-- ---------------------------------------------------- refusals, by name
do $$
declare v_gray uuid := (select id from t_ids where k = 'gray'); v_l1 uuid := (select id from t_ids where k = 'l1');
  v_other uuid := (select id from t_ids where k = 'other'); v_cp uuid := (select id from t_ids where k = 'cp');
begin
  -- only http(s)
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"add":[{"partner_slug":"linktest-plain","url":"ftp://plain.example.com/x"}]}')$q$, v_gray),
    'The retailer URL must be a web address starting with http:// or https://, with no spaces (got "ftp://plain.example.com/x")');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"add":[{"partner_slug":"linktest-plain","url":"javascript:alert(1)"}]}')$q$, v_gray), 'starting with http:// or https://');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"add":[{"partner_slug":"linktest-plain","url":"www.example.com/x"}]}')$q$, v_gray), 'starting with http:// or https://');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"change":[{"id":"%s","url":"https://shop a.example.com/x"}]}')$q$, v_gray, v_l1), 'with no spaces');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"change":[{"id":"%s","affiliate_url":"data:text/html,x"}]}')$q$, v_gray, v_l1), 'the tracked link must be a web address');
  -- the sync's keys, and the rest, by name with the reason
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"change":[{"id":"%s","street_price":1,"in_stock":true,"last_checked":"2026-12-01","op_last_matched_by":"x"}]}')$q$, v_gray, v_l1),
    'in_stock (the nightly price sync owns it); last_checked (the nightly price sync owns it); op_last_matched_by (the nightly price sync owns it); street_price (the nightly price sync owns it)');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"change":[{"id":"%s","retired_at":null}]}')$q$, v_gray, v_l1), 'retired_at (use Retire link or Restore link)');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"change":[{"id":"%s","variant_id":"%s"}]}')$q$, v_gray, v_l1, v_other), 'variant_id (a link stays on its variant');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"delete":["%s"]}')$q$, v_gray, v_l1), '"delete" is not something this does');
  -- a link of another variant, a cleared retailer or URL, nothing to change, a duplicate
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"retire":["%s"]}')$q$, v_gray, v_cp), 'has no retailer link');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"change":[{"id":"%s","url":""}]}')$q$, v_gray, v_l1), 'a link needs its retailer URL: it cannot be cleared');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"change":[{"id":"%s","notes":"first"}]}')$q$, v_gray, v_l1), 'every value sent is the one already saved');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"add":[{"partner_slug":"linktest-awin-a","url":"https://shop-a.example.com/p/3"}]}')$q$, v_gray), 'already has a live Linktest Shop A link to that URL');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"add":[{"partner_slug":"no-such-shop","url":"https://x.example.com"}]}')$q$, v_gray), 'there is no retailer "no-such-shop"');
  raise notice 'retailer-links: refusals passed';
end $$;

-- ----------------------------------------- retire, restore, a retired variant
do $$
declare v_gray uuid := (select id from t_ids where k = 'gray'); v_l1 uuid := (select id from t_ids where k = 'l1'); v_l2 uuid := (select id from t_ids where k = 'l2');
  ph int := (select count(*) from public.price_history); lc int := (select count(*) from public.link_clicks); r jsonb;
begin
  r := public.update_variant_links(v_gray, format('{"retire":["%s"]}', v_l2)::jsonb);
  if (select retired_at from public.affiliate_links where id = v_l2) is null then raise exception 'retire did not set retired_at'; end if;
  -- the read go.js makes: /rest/v1/affiliate_links?id=eq.<id>&retired_at=is.null — nothing comes back, so /go/ answers 404
  set local role anon;
  if exists (select 1 from public.affiliate_links where id = v_l2 and retired_at is null) then raise exception 'a retired link is still in the live read'; end if;
  if not exists (select 1 from public.affiliate_links where id = v_l1 and retired_at is null) then raise exception 'anon cannot read a live link'; end if;
  set local role postgres;
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"change":[{"id":"%s","notes":"x"}]}')$q$, v_gray, v_l2), 'is retired (since');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"retire":["%s"]}')$q$, v_gray, v_l2), 'is already retired');
  r := public.update_variant_links(v_gray, format('{"restore":["%s"]}', v_l2)::jsonb);
  if (select retired_at from public.affiliate_links where id = v_l2) is not null then raise exception 'restore did not clear retired_at'; end if;
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"restore":["%s"]}')$q$, v_gray, v_l2), 'is not retired');
  if (select count(*) from public.price_history) <> ph then raise exception 'retire / restore wrote price_history'; end if;

  -- a retired variant: its links retire with it and stay retired
  perform public.retire_variant(v_gray, null, false);
  if exists (select 1 from public.affiliate_links where variant_id = v_gray and retired_at is null) then raise exception 'retiring the variant left a live link'; end if;
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"restore":["%s"]}')$q$, v_gray, v_l1), 'its retailer links stay retired with it. Restore the variant first');
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"add":[{"partner_slug":"linktest-plain","url":"https://plain.example.com/z"}]}')$q$, v_gray), 'Restore the variant first');
  perform public.restore_variant(v_gray, false);
  if (select count(*) from public.link_clicks) <> lc then raise exception 'link_clicks changed'; end if;
  raise notice 'retailer-links: retire, restore and a retired variant passed';
end $$;

-- ------------------------------------------------------ History and Revert
do $$
declare v_pid uuid := (select id from t_ids where k = 'pid'); v_gray uuid := (select id from t_ids where k = 'gray'); v_l1 uuid := (select id from t_ids where k = 'l1');
  before jsonb; after jsonb; e jsonb; ch jsonb; c jsonb; n int;
begin
  select to_jsonb(al) - 'updated_at' into before from public.affiliate_links al where id = v_l1;
  perform public.update_variant_links(v_gray, format('{"change":[{"id":"%s","url":"https://shop-a.example.com/p/7","notes":"moved"}]}', v_l1)::jsonb);
  e := public.part_history(v_pid) -> 0;
  if e ->> 'kind' <> 'link' or e ->> 'action' <> 'link_edit' or (e ->> 'link_id')::uuid is distinct from v_l1
     or (e ->> 'variant_id')::uuid is distinct from v_gray or e ->> 'subject' not like 'Linktest Shop A · https://shop-a.example.com/p/7' then
    raise exception 'part_history link entry: %', e;
  end if;
  if jsonb_array_length(e -> 'changes') <> 3 then raise exception 'url + notes + rebuilt tracked link expected: %', e -> 'changes'; end if;
  -- what the page's Revert sends: every field's "from"
  ch := jsonb_build_object('id', v_l1);
  for c in select * from jsonb_array_elements(e -> 'changes') loop ch := ch || jsonb_build_object(c ->> 'field', c -> 'from'); end loop;
  perform public.update_variant_links(v_gray, jsonb_build_object('change', jsonb_build_array(ch)));
  select to_jsonb(al) - 'updated_at' into after from public.affiliate_links al where id = v_l1;
  if before is distinct from after then raise exception 'revert did not restore the link exactly: % -> %', before, after; end if;
  select count(*) into n from public.variant_changes where action = 'link_edit' and detail ->> 'link_id' = v_l1::text
     and detail -> 'changes' @> '[{"field":"url","to":"https://shop-a.example.com/p/7"}]';
  if n <> 1 then raise exception 'the original audit row is gone'; end if;
  select count(*) into n from public.variant_changes where action = 'link_edit' and detail ->> 'link_id' = v_l1::text
     and detail -> 'changes' @> '[{"field":"url","from":"https://shop-a.example.com/p/7","to":"https://shop-a.example.com/p/3"}]';
  if n <> 1 then raise exception 'the revert did not write a new, from/to swapped audit row'; end if;
  if not exists (select 1 from jsonb_array_elements(public.part_history(v_pid)) h where h ->> 'action' = 'link_retire' and h ->> 'kind' = 'link') then
    raise exception 'a link retire is not in History';
  end if;
  raise notice 'retailer-links: History and Revert passed';
end $$;

-- ------------------------------------------------------------------ callers
do $$
declare v_gray uuid := (select id from t_ids where k = 'gray'); v_l1 uuid := (select id from t_ids where k = 'l1');
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', (select id from t_ids where k = 'user'))::text, true);
  set local role authenticated;
  perform pg_temp.must(format($q$select public.update_variant_links(%L, '{"retire":["%s"]}')$q$, v_gray, v_l1), 'admin or service_role only');
  set local role postgres;
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', (select id from t_ids where k = 'admin'))::text, true);
  perform public.update_variant_links(v_gray, format('{"change":[{"id":"%s","notes":"by the admin"}]}', v_l1)::jsonb);
  if not exists (select 1 from public.variant_changes where detail ->> 'link_id' = v_l1::text and changed_by_user = (select id from t_ids where k = 'admin')) then
    raise exception 'the admin''s link edit was not audited as the admin';
  end if;
  perform set_config('request.jwt.claims', '', true);
  if has_function_privilege('anon', 'public.update_variant_links(uuid,jsonb,boolean)', 'execute') then raise exception 'anon can execute update_variant_links'; end if;
  if not has_function_privilege('authenticated', 'public.update_variant_links(uuid,jsonb,boolean)', 'execute') then raise exception 'the admin page cannot execute update_variant_links'; end if;
  if has_function_privilege('authenticated', 'public.awin_tracked_url(text,text,text)', 'execute') then raise exception 'a helper is callable from the API'; end if;
  raise notice 'retailer-links: every case passed';
end $$;

rollback;
