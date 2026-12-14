-- Edit an existing part's own details from the Edit part page (2026-12-14).
--
-- WHY. #328–#330 let an admin retire, restore, delete and change a VARIANT.
-- The part itself — its name, description, build warning, platform, the
-- fitment notes — could only be changed by SQL. Most later edits will be a
-- description or a build warning. This is the sibling of update_variant():
-- one admin-only function, dry run first, every refusal a sentence.
--
--   update_product(p_product_id uuid, p_changes jsonb,
--                  p_expected_updated_at timestamptz, p_dry_run boolean)
--
-- p_changes holds only the fields that change. EDITABLE:
--   brand (by name: an existing maker, else a new one is made, as
--   create_product() does), name, description, family, url, material,
--   material_family, part_type (Other Parts only), weight_oz,
--   restricted_states, is_discontinued, fitment_confidence,
--   installation_difficulty, best_for, fitment_notes, build_warning,
--   build_notes, internal_notes (product_internal, admins only) and
--   platforms (a list of platform slugs).
-- LOCKED, refused BY NAME with the reason — never ignored: slug and id (the
-- address is permanent), category (it decides which spec sheet exists),
-- brand_id (send brand), replaced_by_id, lowest_price* (maintained by
-- nothing), search_vector (derived), created_at / updated_at, the spec
-- sheet / fits-with / retailer keys (Phase 2), and the sync's columns.
--
-- THE RULES — each one that already exists, said in words first:
--   - brand, name, a platform, the source url and the material family stay
--     required (the add-a-part "needed to save" list); a blank is refused;
--   - one brand + name pair per part (create_product()'s duplicate rule);
--   - material family from materials; installation_difficulty and
--     fitment_confidence from their enums; restricted_states the 50 states
--     and DC (create_product()'s normalising); weight > 0; url http(s);
--   - part_type: an Other Part keeps one; no other category takes one;
--   - is_discontinued back to false is refused while replaced_by_id names a
--     successor (products_replaced_by_discontinued);
--   - fitment_confidence other than 'unverified' only on a part that is
--     approved AFTER the change (create_product()'s rule);
--   - platforms: at least one, exactly one unless the part is an optic or a
--     light, every slug a platform. The two DEFERRED triggers that guard
--     product_platforms (one platform; never take a platform out from under
--     the spec sheet) are made to fire inside the function (SET CONSTRAINTS
--     ALL IMMEDIATE) so a dry run that passes is a save that passes;
--   - material is one fact: a material change is copied to the spec sheet's
--     own copy (optic housing_material, mag release material, recoil spring
--     guide_rod_material) and listed as a change.
--
-- CONCURRENCY. p_expected_updated_at is products.updated_at as the page
-- loaded it. If the row has moved since, the edit is refused: "this part
-- changed since you opened it, reload". Every edit moves updated_at (the
-- products_updated_at trigger), including a platforms-only edit.
--
-- IMPACT. Check returns, beside the before -> after list, what the change
-- reaches: a platform change names the guns on the platforms that go or
-- come and the saved builds / templates / Armory builds holding the part; a
-- name or brand change counts the saved copies that keep printing the old
-- one (parts_snapshot is a copy: see the PR); discontinuing names the same
-- builds. And whether the part stays approved.
--
-- AUDIT. product_changes, one row per edit: the changes (field, label,
-- from, to, text), warnings and impact, who and when (photo_change_caller(),
-- the same identity variant_changes records). variant_changes does not fit:
-- its variant_id is NOT NULL. part_history() returns both tables' rows for
-- one part, newest first, for the page's History panel (admins only; both
-- tables stay private).
--
-- Not applied by Claude Code. Code first: the page treats PGRST202 as "not
-- switched on yet".

-- ------------------------------------------------------------------- audit
create table if not exists public.product_changes (
  id                 bigint generated always as identity primary key,
  action             text not null check (action in ('edit')),
  product_id         uuid not null,               -- no FK: the record outlives anything
  product_slug       text,
  product_name       text,
  detail             jsonb not null default '{}'::jsonb,
  changed_at         timestamptz not null default now(),
  changed_by_role    text,
  changed_by_user    uuid,
  session_user_name  text default session_user
);
alter table public.product_changes enable row level security;
revoke all on table public.product_changes from public, anon, authenticated;
grant select on table public.product_changes to service_role;
create index if not exists product_changes_product_idx on public.product_changes (product_id, changed_at desc);

-- ------------------------------------------------ one change, in words
create or replace function public.product_change_text(p_field text, p_val jsonb)
returns text
language sql
immutable
set search_path to ''
as $$
  select case
    when p_val is null or jsonb_typeof(p_val) = 'null' then '(none)'
    when jsonb_typeof(p_val) = 'boolean' then case when (p_val #>> '{}')::boolean then 'yes' else 'no' end
    when p_field = 'weight_oz' then (p_val #>> '{}') || ' oz'
    when jsonb_typeof(p_val) = 'array' then
      case when jsonb_array_length(p_val) = 0 then '(none)'
           else (select string_agg(x, ', ' order by o) from jsonb_array_elements_text(p_val) with ordinality t(x, o)) end
    when length(p_val #>> '{}') > 80 then '"' || left(p_val #>> '{}', 77) || '…"'
    when jsonb_typeof(p_val) = 'string' then '"' || (p_val #>> '{}') || '"'
    else p_val #>> '{}'
  end
$$;
alter function public.product_change_text(text, jsonb) owner to postgres;
revoke all on function public.product_change_text(text, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------- update
create or replace function public.update_product(
  p_product_id uuid, p_changes jsonb, p_expected_updated_at timestamptz, p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  -- the order the before -> after list is written in (the page's order)
  c_editable constant text[] := array['brand','name','part_type','platforms','url','description','family','material','material_family',
    'weight_oz','restricted_states','is_discontinued','fitment_confidence','installation_difficulty','best_for',
    'fitment_notes','build_warning','build_notes','internal_notes'];
  c_text constant text[] := array['brand','name','part_type','url','description','family','material','material_family',
    'fitment_confidence','installation_difficulty','fitment_notes','build_warning','build_notes','internal_notes'];
  c_required constant text[] := array['brand','name','url','material_family'];
  c_labels constant jsonb := '{"brand":"Brand","name":"Name","part_type":"Part type","platforms":"Platforms","url":"Source URL",
    "description":"Description","family":"Family","material":"Material","material_family":"Material family","weight_oz":"Weight",
    "restricted_states":"Not available in","is_discontinued":"Discontinued","fitment_confidence":"Fitment confidence",
    "installation_difficulty":"Install difficulty","best_for":"Best for","fitment_notes":"Fitment notes","build_warning":"Build warning",
    "build_notes":"Build notes","internal_notes":"Staff note"}';
  c_states constant text[] := array['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME',
    'MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT',
    'VA','WA','WV','WI','WY'];
  v record; v_cat text; k text; x jsonb; val jsonb; v_bad text[] := '{}';
  cur jsonb; nw jsonb; v_brand_id uuid; v_brand_name text; v_brand_new boolean := false;
  v_changes jsonb := '[]'::jsonb; v_warn text[] := '{}'; v_impact text[] := '{}'; v_text text[] := '{}';
  v_plats text[]; v_old_plats text[]; v_gone text[]; v_came text[]; v_s text; v_n int; v_n2 int; v_n3 int;
  v_before jsonb; v_after jsonb; v_new_updated timestamptz; v_dup text; v_spec text; v_spec_col text; v_old_spec text;
  v_result jsonb;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'update_product: admin or service_role only' using errcode = '42501';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'update_product: the changes must be an object of field: new value.';
  end if;

  -- every key is either editable or refused by name, with the reason
  for k in select jsonb_object_keys(p_changes) order by 1 loop
    if k = any (c_editable) then continue; end if;
    v_bad := v_bad || (k || ' (' || case
      when k in ('slug','id') then 'a part''s address and identity are permanent: the URL never changes'
      when k = 'category' then 'the category decides which spec sheet exists; to change it, retire the part and add a new one'
      when k = 'brand_id' then 'send brand, the maker''s name'
      when k = 'replaced_by_id' then 'the successor is set by a migration naming both parts, not here yet'
      when k in ('lowest_price','lowest_price_variant_id','lowest_price_updated_at') then 'nothing maintains it; it is not edited by hand'
      when k = 'search_vector' then 'it is derived from the name, family and description'
      when k in ('created_at','updated_at') then 'the database sets it'
      when k in ('street_price','in_stock','last_checked','op_mpn','op_gtin','op_merchant_product_id','op_last_matched_by')
        then 'the nightly price sync owns it'
      when k in ('specs','spec','fits','links','retailers') then 'spec sheets, fits-with rules and retailer links are edited in Phase 2'
      when k in ('variants') then 'change a variant with its own Change button'
      else 'not a part field' end || ')');
  end loop;
  if cardinality(v_bad) > 0 then
    raise exception 'update_product: these fields cannot be changed here: %.', array_to_string(v_bad, '; ');
  end if;

  select p.* into v from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'update_product: no part with id %', p_product_id using errcode = 'foreign_key_violation';
  end if;
  v_cat := v.category::text;
  if p_expected_updated_at is null then
    raise exception 'update_product: send the part''s updated_at as the page loaded it, so a change made since then is not overwritten.';
  end if;
  if v.updated_at is distinct from p_expected_updated_at then
    raise exception 'update_product: "%" changed since you opened it (saved again at % UTC). Reload the page to see the change, then make your edit again.',
      v.name, to_char(v.updated_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS') using errcode = '40001';
  end if;

  select array_agg(pl.slug order by pl.slug) into v_old_plats
    from public.product_platforms pp join public.platforms pl on pl.id = pp.platform_id where pp.product_id = v.id;
  v_old_plats := coalesce(v_old_plats, '{}');
  cur := jsonb_build_object(
    'brand', (select m.name from public.manufacturers m where m.id = v.brand_id),
    'name', v.name, 'part_type', v.part_type, 'platforms', to_jsonb(v_old_plats), 'url', v.url,
    'description', v.description, 'family', v.family, 'material', v.material, 'material_family', v.material_family,
    'weight_oz', v.weight_oz, 'restricted_states', coalesce((select to_jsonb(array_agg(s order by s)) from unnest(v.restricted_states) s), 'null'::jsonb),
    'is_discontinued', v.is_discontinued, 'fitment_confidence', v.fitment_confidence::text,
    'installation_difficulty', v.installation_difficulty::text, 'best_for', to_jsonb(coalesce(v.best_for, '{}'::text[])),
    'fitment_notes', v.fitment_notes, 'build_warning', v.build_warning, 'build_notes', v.build_notes,
    'internal_notes', (select pi.internal_notes from public.product_internal pi where pi.product_id = v.id));
  -- jsonb_build_object keeps a NULL as json null; nothing to put back
  nw := cur;

  -- read each change into nw, refusing a value of the wrong shape by field
  for k in select jsonb_object_keys(p_changes) loop
    x := p_changes -> k;
    if k = any (c_text) then
      if jsonb_typeof(x) not in ('string', 'null') then
        raise exception 'update_product: % must be text.', c_labels ->> k;
      end if;
      val := coalesce(to_jsonb(nullif(btrim(x #>> '{}'), '')), 'null'::jsonb);
    elsif k = 'weight_oz' then
      if jsonb_typeof(x) = 'null' or (jsonb_typeof(x) = 'string' and btrim(x #>> '{}') = '') then
        val := 'null'::jsonb;
      elsif jsonb_typeof(x) = 'number' or (jsonb_typeof(x) = 'string' and btrim(x #>> '{}') ~ '^[0-9]*\.?[0-9]+$') then
        val := to_jsonb(btrim(x #>> '{}')::numeric);
        if (val #>> '{}')::numeric <= 0 then raise exception 'update_product: Weight must be more than 0 oz, or left blank.'; end if;
      else
        raise exception 'update_product: Weight must be a number of ounces, like 1.6 (got %).', x;
      end if;
    elsif k = 'is_discontinued' then
      if jsonb_typeof(x) <> 'boolean' then raise exception 'update_product: Discontinued must be yes or no (true / false).'; end if;
      val := x;
    elsif k in ('platforms', 'best_for', 'restricted_states') then
      if jsonb_typeof(x) = 'null' then x := '[]'::jsonb; end if;
      if jsonb_typeof(x) <> 'array' or exists (select 1 from jsonb_array_elements(x) e where jsonb_typeof(e) <> 'string') then
        raise exception 'update_product: % must be a list.', c_labels ->> k;
      end if;
      if k = 'restricted_states' then
        val := (select coalesce(jsonb_agg(s order by s), '[]'::jsonb) from (select distinct upper(btrim(e)) s from jsonb_array_elements_text(x) e where btrim(e) <> '') q);
        select string_agg(s, ', ') into v_s from jsonb_array_elements_text(val) s where s <> all (c_states);
        if v_s is not null then
          raise exception 'update_product: Not available in: % is not a US state. Use the two-letter postal codes (CA, NY, …), or DC.', v_s;
        end if;
        if jsonb_array_length(val) = 0 then val := 'null'::jsonb; end if;   -- NULL means no restriction (the CHECK refuses an empty list)
      elsif k = 'platforms' then
        val := (select coalesce(jsonb_agg(s order by s), '[]'::jsonb) from (select distinct lower(btrim(e)) s from jsonb_array_elements_text(x) e where btrim(e) <> '') q);
      else
        val := (select coalesce(jsonb_agg(s order by o), '[]'::jsonb) from (select btrim(e) s, min(o) o from jsonb_array_elements_text(x) with ordinality t(e, o) where btrim(e) <> '' group by 1) q);
      end if;
    end if;
    nw := jsonb_set(nw, array[k], val);
  end loop;

  -- brand: an existing maker by name (or slug), else a new one, as create_product() does.
  -- Read before the changes list, so a change of case only is no change.
  if jsonb_typeof(nw -> 'brand') = 'string' then
  select m.id, m.name into v_brand_id, v_brand_name from public.manufacturers m
   where lower(m.name) = lower(nw ->> 'brand') or m.slug = public.slugify(nw ->> 'brand') order by (lower(m.name) = lower(nw ->> 'brand')) desc limit 1;
  if v_brand_id is null then
    v_brand_new := true;
    v_warn := v_warn || ('"' || (nw ->> 'brand') || '" is not a brand in the catalog yet: saving adds it as a new brand. If it is a different spelling of a brand you have, use that spelling.');
  elsif (nw ->> 'brand') is distinct from (cur ->> 'brand') then
    nw := jsonb_set(nw, '{brand}', to_jsonb(v_brand_name));   -- the catalog's spelling
  end if;
  end if;
  -- what actually changes, in form order
  foreach k in array c_editable loop
    if (nw -> k) is distinct from (cur -> k) then
      v_changes := v_changes || jsonb_build_object('field', k, 'label', c_labels ->> k, 'from', cur -> k, 'to', nw -> k,
        'text', (c_labels ->> k) || ' ' || public.product_change_text(k, cur -> k) || ' → ' || public.product_change_text(k, nw -> k));
      v_text := v_text || ((c_labels ->> k) || ' ' || public.product_change_text(k, cur -> k) || ' → ' || public.product_change_text(k, nw -> k));
    end if;
  end loop;
  if jsonb_array_length(v_changes) = 0 then
    raise exception 'update_product: nothing to change on "%": every value sent is the one already saved.', v.name;
  end if;

  -- ---------------------------------------------------------------- rules
  foreach k in array c_required loop
    if jsonb_typeof(nw -> k) = 'null' then
      raise exception 'update_product: % is required and cannot be blank. Change it instead of clearing it.', c_labels ->> k
        using errcode = 'not_null_violation';
    end if;
  end loop;
  if (nw ->> 'url') !~* '^https?://[^[:space:]/]+\.[^[:space:]]+$' then
    raise exception 'update_product: Source URL must be a web address starting with https:// (got "%").', nw ->> 'url';
  end if;
  if not exists (select 1 from public.materials m where m.material_family = nw ->> 'material_family') then
    raise exception 'update_product: Material family "%" is not one of the listed families.', nw ->> 'material_family' using errcode = 'foreign_key_violation';
  end if;
  if nw ->> 'fitment_confidence' is not null and (nw ->> 'fitment_confidence') not in ('verified', 'likely', 'unverified') then
    raise exception 'update_product: Fitment confidence must be verified, likely or unverified (got "%").', nw ->> 'fitment_confidence';
  end if;
  if jsonb_typeof(nw -> 'fitment_confidence') = 'null' then nw := jsonb_set(nw, '{fitment_confidence}', '"unverified"'); end if;
  if nw ->> 'installation_difficulty' is not null and (nw ->> 'installation_difficulty') not in ('easy', 'moderate', 'hard', 'gunsmith') then
    raise exception 'update_product: Install difficulty must be easy, moderate, hard or gunsmith (got "%").', nw ->> 'installation_difficulty';
  end if;
  if v_cat = 'other' and jsonb_typeof(nw -> 'part_type') = 'null' then
    raise exception 'update_product: an Other Part keeps its part type (two or three words, e.g. "thumb ledge").' using errcode = 'not_null_violation';
  elsif v_cat <> 'other' and (nw -> 'part_type') is distinct from (cur -> 'part_type') then
    raise exception 'update_product: only an Other Part has a part type; this one is filed under its category.';
  end if;
  if not (nw ->> 'is_discontinued')::boolean and v.replaced_by_id is not null then
    raise exception 'update_product: "%" names a successor (%), so it stays discontinued. The successor is cleared by a migration first.',
      v.name, (select p.slug from public.products p where p.id = v.replaced_by_id);
  end if;

  select p.slug into v_dup from public.products p
   where p.id <> v.id and p.brand_id = v_brand_id and lower(p.name) = lower(nw ->> 'name') limit 1;
  if v_dup is not null then
    raise exception 'update_product: % already has a part named "%" (%). Two parts cannot share a brand and a name.', v_brand_name, nw ->> 'name', v_dup
      using errcode = 'unique_violation';
  end if;

  -- platforms: the one-platform rule in words; what the change reaches
  select array(select jsonb_array_elements_text(nw -> 'platforms')) into v_plats;
  if v_plats is distinct from v_old_plats then
    if cardinality(v_plats) = 0 then
      raise exception 'update_product: a part keeps at least one platform.' using errcode = 'not_null_violation';
    end if;
    select string_agg(s, ', ') into v_s from unnest(v_plats) s where not exists (select 1 from public.platforms pl where pl.slug = s);
    if v_s is not null then raise exception 'update_product: unknown platform(s): %.', v_s using errcode = 'foreign_key_violation'; end if;
    if cardinality(v_plats) > 1 and v_cat not in ('optic', 'light') then
      raise exception 'update_product: a % belongs to one platform; only optics and lights cross. Choose one.',
        case v_cat when 'other' then 'part' else replace(v_cat, '_', ' ') end;
    end if;
    v_gone := array(select s from unnest(v_old_plats) s where s <> all (v_plats));
    v_came := array(select s from unnest(v_plats) s where s <> all (v_old_plats));
    select count(*) into v_n from public.guns g join public.platforms pl on pl.id = g.platform_id where pl.slug = any (v_gone);
    select count(*) into v_n2 from public.guns g join public.platforms pl on pl.id = g.platform_id where pl.slug = any (v_came);
    if cardinality(v_gone) > 0 then
      v_impact := v_impact || ('Leaves ' || array_to_string(v_gone, ', ') || ': ' || v_n || ' gun model' || case when v_n = 1 then '' else 's' end ||
        ' there stop listing it, and the Armory, the parts catalog and the fit guides stop offering it for that platform.');
    end if;
    if cardinality(v_came) > 0 then
      v_impact := v_impact || ('Joins ' || array_to_string(v_came, ', ') || ': offered for ' || v_n2 || ' gun model' || case when v_n2 = 1 then '' else 's' end ||
        ' there. Its spec sheet and fit rules are not changed by this; check them on the part page.');
    end if;
  end if;

  -- saved copies: builds, templates and Armory builds that hold this part
  select count(*) into v_n from public.builds b, jsonb_array_elements(b.parts_snapshot) e where b.status = 'approved' and e ->> 'refId' = v.id::text;
  select count(*) into v_n2 from public.guides g, jsonb_array_elements(g.parts_snapshot) e where e ->> 'refId' = v.id::text;
  select count(*) into v_n3 from public.gun_guides g, jsonb_array_elements(g.parts_snapshot) e where not g.is_removed and e ->> 'refId' = v.id::text;
  if (v_n + v_n2 + v_n3) > 0 and ((nw -> 'name') is distinct from (cur -> 'name') or (nw -> 'brand') is distinct from (cur -> 'brand')) then
    v_impact := v_impact || ('Saved copies keep the old ' ||
      case when (nw -> 'name') is distinct from (cur -> 'name') and (nw -> 'brand') is distinct from (cur -> 'brand') then 'brand and name'
           when (nw -> 'name') is distinct from (cur -> 'name') then 'name' else 'brand' end ||
      ' until each is saved again: ' || v_n || ' in live builds, ' || v_n2 || ' in Build Templates, ' || v_n3 ||
      ' in Armory builds. The part page, the catalog and the field notes show the new one within the hour.');
  end if;
  if (nw -> 'is_discontinued') is distinct from (cur -> 'is_discontinued') then
    v_impact := v_impact || case when (nw ->> 'is_discontinued')::boolean
      then 'Discontinued: its page stays live with no price or buy button, the catalog and the Armory hide it behind "Show discontinued", and the '
           || v_n || ' live build' || case when v_n = 1 then '' else 's' end || ' holding it mark it "Discontinued".'
      else 'Back in production: its page sells it again, and the catalog and the Armory list it.' end;
  end if;

  -- ---------------------------------------------------------------- write
  select public.product_data_status(v.id) into v_before;

  -- a new brand, only once nothing above refused (a dry run rolls it back with the rest)
  if v_brand_new then
    insert into public.manufacturers (slug, name) values (public.slugify(nw ->> 'brand'), nw ->> 'brand') returning id into v_brand_id;
  end if;
  update public.products set
    brand_id = v_brand_id, name = nw ->> 'name', part_type = nw ->> 'part_type', url = nw ->> 'url',
    description = nw ->> 'description', family = nw ->> 'family', material = nw ->> 'material',
    material_family = nw ->> 'material_family', weight_oz = (nw ->> 'weight_oz')::numeric,
    restricted_states = case when jsonb_typeof(nw -> 'restricted_states') = 'array'
                             then array(select jsonb_array_elements_text(nw -> 'restricted_states')) end,
    is_discontinued = (nw ->> 'is_discontinued')::boolean,
    fitment_confidence = (nw ->> 'fitment_confidence')::public.fitment_confidence,
    installation_difficulty = (nw ->> 'installation_difficulty')::public.install_difficulty,
    best_for = array(select jsonb_array_elements_text(nw -> 'best_for')),
    fitment_notes = nw ->> 'fitment_notes', build_warning = nw ->> 'build_warning', build_notes = nw ->> 'build_notes',
    updated_at = now()
  where id = v.id
  returning updated_at into v_new_updated;

  if (nw -> 'internal_notes') is distinct from (cur -> 'internal_notes') then
    insert into public.product_internal (product_id, internal_notes, updated_at) values (v.id, nw ->> 'internal_notes', now())
      on conflict (product_id) do update set internal_notes = excluded.internal_notes, updated_at = now();
  end if;

  if v_plats is distinct from v_old_plats then
    delete from public.product_platforms pp using public.platforms pl
     where pp.product_id = v.id and pl.id = pp.platform_id and pl.slug <> all (v_plats);
    insert into public.product_platforms (product_id, platform_id)
    select v.id, pl.id from public.platforms pl where pl.slug = any (v_plats) on conflict do nothing;
  end if;

  -- material is one fact: the spec sheet's own copy follows
  if (nw -> 'material') is distinct from (cur -> 'material') then
    v_spec := case v_cat when 'optic' then 'optic_specs' when 'mag_release' then 'mag_release_specs' when 'recoil_spring' then 'recoil_spring_specs' end;
    v_spec_col := case v_cat when 'optic' then 'housing_material' when 'mag_release' then 'material' when 'recoil_spring' then 'guide_rod_material' end;
    if v_spec is not null then
      execute format('select %I::text from public.%I where product_id = $1', v_spec_col, v_spec) into v_old_spec using v.id;
      -- EXECUTE does not set FOUND: ask whether the sheet exists
      execute format('select count(*) from public.%I where product_id = $1', v_spec) into v_n using v.id;
      if v_n > 0 and v_old_spec is distinct from (nw ->> 'material') then
        execute format('update public.%I set %I = $1 where product_id = $2', v_spec, v_spec_col) using nw ->> 'material', v.id;
        v_changes := v_changes || jsonb_build_object('field', 'spec.' || v_spec_col, 'label', 'Spec sheet ' || replace(v_spec_col, '_', ' '),
          'from', to_jsonb(v_old_spec), 'to', nw -> 'material',
          'text', 'Spec sheet ' || replace(v_spec_col, '_', ' ') || ' ' || public.product_change_text('x', to_jsonb(v_old_spec)) || ' → ' || public.product_change_text('x', nw -> 'material') || ' (material is one fact)');
      end if;
    end if;
  end if;

  -- the deferred guards on product_platforms fire HERE, so a dry run that
  -- passes is a save that passes; their own sentences reach the page
  set constraints all immediate;

  select public.product_data_status(v.id) into v_after;
  if (nw ->> 'fitment_confidence') <> 'unverified' and not coalesce((v_after ->> 'approved')::boolean, false) then
    raise exception 'update_product: Fitment confidence "%" is only for an approved part, and after this change "%" is not approved (missing: %).',
      nw ->> 'fitment_confidence', nw ->> 'name', (select string_agg(m, ', ') from jsonb_array_elements_text(v_after -> 'missing') m);
  end if;
  if coalesce((v_before ->> 'approved')::boolean, false) and not coalesce((v_after ->> 'approved')::boolean, false) then
    v_warn := v_warn || ('This change unapproves the part (missing: ' ||
      (select string_agg(m, ', ') from jsonb_array_elements_text(v_after -> 'missing') m) || '). It leaves the fit guides and stays on Needs data until fixed.');
  elsif not coalesce((v_before ->> 'approved')::boolean, false) and coalesce((v_after ->> 'approved')::boolean, false) then
    v_warn := v_warn || 'This change approves the part.';
  end if;

  v_result := jsonb_build_object(
    'action', 'edit', 'product_id', v.id, 'slug', v.slug,
    'changes', v_changes, 'warnings', to_jsonb(v_warn), 'impact', to_jsonb(v_impact),
    'approved_before', coalesce((v_before ->> 'approved')::boolean, false),
    'approved', coalesce((v_after ->> 'approved')::boolean, false), 'missing', coalesce(v_after -> 'missing', '[]'::jsonb),
    'updated_at', v_new_updated,
    'message', 'Changed "' || (nw ->> 'name') || '": ' || array_to_string(v_text, '; ') || '.');
  insert into public.product_changes (action, product_id, product_slug, product_name, detail, changed_by_role, changed_by_user)
  select 'edit', v.id, v.slug, nw ->> 'name',
         jsonb_build_object('changes', v_changes, 'warnings', to_jsonb(v_warn), 'impact', to_jsonb(v_impact)),
         c.caller_role, c.caller_user
    from public.photo_change_caller() c;

  if p_dry_run then
    raise exception 'update_product: dry run, nothing was written' using errcode = 'P0DRY', detail = v_result::text;
  end if;
  return v_result;
end;
$$;
alter function public.update_product(uuid, jsonb, timestamptz, boolean) owner to postgres;
revoke all on function public.update_product(uuid, jsonb, timestamptz, boolean) from public, anon;
grant execute on function public.update_product(uuid, jsonb, timestamptz, boolean) to authenticated, service_role;

-- --------------------------------------------------------------- history
-- Every edit to one part and its variants, newest first: who (their
-- username, else the role), when, what. Admins and the service role only;
-- product_changes and variant_changes stay private.
create or replace function public.part_history(p_product_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare v_slug text;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'part_history: admin or service_role only' using errcode = '42501';
  end if;
  select slug into v_slug from public.products where id = p_product_id;
  return coalesce((
    select jsonb_agg(h order by h ->> 'at' desc) from (
      select jsonb_build_object('at', pc.changed_at, 'kind', 'part', 'action', pc.action, 'subject', pc.product_name,
               'changes', coalesce(pc.detail -> 'changes', '[]'::jsonb),
               'who', coalesce((select pr.username from public.profiles pr where pr.id = pc.changed_by_user), pc.changed_by_role)) h
        from public.product_changes pc where pc.product_id = p_product_id
      union all
      select jsonb_build_object('at', vc.changed_at, 'kind', 'variant', 'action', vc.action,
               'subject', coalesce(vc.variant_label, vc.variant_slug),
               'changes', coalesce(vc.detail -> 'changes', '[]'::jsonb),
               'who', coalesce((select pr.username from public.profiles pr where pr.id = vc.changed_by_user), vc.changed_by_role))
        from public.variant_changes vc where vc.product_slug = v_slug
    ) q(h)), '[]'::jsonb);
end;
$$;
alter function public.part_history(uuid) owner to postgres;
revoke all on function public.part_history(uuid) from public, anon;
grant execute on function public.part_history(uuid) to authenticated, service_role;
