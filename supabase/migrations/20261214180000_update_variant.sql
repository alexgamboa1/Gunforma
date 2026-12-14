-- Edit an existing variant from the add-a-variant page (2026-12-14).
--
-- WHY. Changing one field on a live variant (a price, a label, a photo, a
-- cut) meant retiring it and adding it again. That made a duplicate Reptile C
-- on 12-13 and left the Killer Innovations slide with two Gray rows at two
-- prices (retired $454, new $477) on 12-14. #328 gave retire / restore /
-- delete and #329 several cuts per variant; this is the edit. The old rule
-- "add_variants() never changes an existing variant" still holds for
-- add_variants(); editing is this function's job and nothing else's.
--
-- WHAT. One admin-only function, the retire_variant() pattern exactly:
-- SECURITY DEFINER, search_path '', guard `is_admin() or
-- is_trusted_backend()`, EXECUTE for authenticated and service_role only,
-- p_dry_run raises P0DRY with the would-be result in DETAIL, every refusal a
-- sentence that names the field and the variant.
--
--   update_variant(p_variant_id uuid, p_changes jsonb, p_dry_run boolean)
--
-- p_changes holds only the fields that change. EDITABLE: variant_label,
-- color, finish, sku, upc, msrp, notes, is_default, the option columns
-- (handedness, manual_safety_variant, reticle, reticle_color, battery_type,
-- mount_system, bundle, clamp, clamp_style, clamp_rail_type), optic_cuts (the
-- set, a list; the first is the primary), image_url (the main photo) and
-- gallery (the extra photos, the full list in order). A blank string or null
-- clears a text field. Any other key is REFUSED BY NAME with the reason —
-- never ignored: slug / id / product_id (a variant's address is permanent),
-- retired_at (Retire / Restore), the sync's columns, retailer links (phase
-- 2), the photo / MSRP waivers (a migration's job), optic_cut (send
-- optic_cuts).
--
-- THE RULES, each the one that already exists, not a new copy:
--   - a retired variant is refused (Restore first);
--   - colour must be in colors, finish in finishes, handedness / clamp
--     style / clamp rail type in their lookup tables, UPC 8–14 digits, MSRP
--     >= 0, photos https with no whitespace — the same constraints and FKs,
--     said in words first;
--   - a slide keeps at least one cut; 'none' is exclusive; every cut is in
--     optic_cuts (the #327 / #329 rules, the same sentences);
--   - duplicates: after the change the variant must not be identical under
--     variant_identity() — every option plus the cut SET (variant_cut_key) —
--     to another ACTIVE variant of the part; the match is named;
--   - default: is_default true makes this the default and demotes the old
--     one in the same transaction (demote first:
--     variants_one_default_per_product). is_default false is refused: a part
--     always has one, so the way to move it is to set it on the variant that
--     should have it. A variant without a photo or an MSRP is not made the
--     default;
--   - photo / MSRP: the default never loses either. Another variant loses
--     one only when its waiver says so (no_photo_ok / no_msrp_ok, the flags
--     product_data_status() reads), so an edit never unapproves a part.
--     Extra photos need a main photo.
--
-- THE LABEL. variant_label is STORED (create_variant() writes
-- coalesce(label, colour || ' · ' || finish)) and js/variant-label.js /
-- _variant-label.mjs print a stored label verbatim, so no label formula
-- changes here and the two copies stay as they are. When the colour or
-- finish changes and the stored label is still exactly the one
-- create_variant() derived from the OLD colour and finish (733 of 1006 rows
-- on 2026-12-14), the label follows: it is re-derived the same way and
-- listed as a change. A label typed by hand is left alone, with a warning.
-- A label sent blank is stored as the derived one, never NULL.
--
-- PHOTOS. image_url is product_variants.primary_image_url, the photo every
-- page heads with. create_variant() also wrote it as variant_images
-- position 1; when that row still holds the OLD main photo it is kept in
-- step (151 variants have no position-1 row and 26 hold a different photo
-- there — those rows are left as they are). gallery is variant_images
-- position 2 onward, compared position by position, so an unchanged photo
-- writes nothing. Every one of these writes goes through the existing
-- photo_changes triggers: an admin's own request is recorded approved (the
-- add-part flow), any other caller — service_role, a direct session that
-- does not set gunforma.photo_edit — is recorded unapproved, and
-- check-photo-changes.mjs reports it. The function does NOT declare
-- gunforma.photo_edit itself: that would approve every caller.
--
-- AUDIT. variant_changes gets action 'edit'. Its detail holds the changes —
-- one {field, label, from, to, text} per field — and the warnings; the
-- variant's identity columns are copied in as for the other actions.
--
-- NOT TOUCHED: slugs (product or variant), retailer links and their sync
-- columns, product fields and spec sheets (phase 2), parts_snapshot copies
-- in builds / guides / gun_guides (see the PR: most readers read the live
-- variant; a few print the saved copy), products.lowest_price (frozen, read
-- by nothing that matters here).
--
-- Not applied by Claude Code. Code first: the page treats PGRST202 as "not
-- switched on yet".

-- ------------------------------------------------------------- audit action
alter table public.variant_changes drop constraint variant_changes_action_check;
alter table public.variant_changes add constraint variant_changes_action_check
  check (action in ('retire', 'restore', 'delete', 'edit'));

-- ------------------------------------------------ one change, in words
create or replace function public.variant_change_text(p_field text, p_val jsonb)
returns text
language sql
immutable
set search_path to ''
as $$
  select case
    when p_val is null or jsonb_typeof(p_val) = 'null' then '(none)'
    when p_field = 'msrp' then '$' || to_char((p_val #>> '{}')::numeric, 'FM999,999,990.00')
    when jsonb_typeof(p_val) = 'boolean' then case when (p_val #>> '{}')::boolean then 'yes' else 'no' end
    when p_field = 'gallery' then
      case when jsonb_array_length(p_val) = 0 then '(none)'
           else (select string_agg(x, ', ' order by o) from jsonb_array_elements_text(p_val) with ordinality t(x, o)) end
    when jsonb_typeof(p_val) = 'array' then
      case when jsonb_array_length(p_val) = 0 then '(none)'
           else (select string_agg(x, ' + ' order by o) from jsonb_array_elements_text(p_val) with ordinality t(x, o)) end
    else p_val #>> '{}'
  end
$$;
alter function public.variant_change_text(text, jsonb) owner to postgres;
revoke all on function public.variant_change_text(text, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------- update
create or replace function public.update_variant(p_variant_id uuid, p_changes jsonb, p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  -- the order the before -> after list is written in
  c_editable constant text[] := array['variant_label','color','finish','sku','upc','msrp','notes','is_default',
    'handedness','manual_safety_variant','reticle','reticle_color','battery_type','mount_system','bundle',
    'clamp','clamp_style','clamp_rail_type','optic_cuts','image_url','gallery'];
  c_text constant text[] := array['variant_label','color','finish','sku','upc','notes','image_url',
    'handedness','reticle','reticle_color','battery_type','mount_system','bundle','clamp','clamp_style','clamp_rail_type'];
  c_labels constant jsonb := '{"variant_label":"Label","color":"Colour","finish":"Finish","sku":"SKU","upc":"UPC","msrp":"MSRP",
    "notes":"Notes","is_default":"Default","handedness":"Handedness","manual_safety_variant":"Manual safety","reticle":"Reticle",
    "reticle_color":"Dot colour","battery_type":"Battery","mount_system":"Mount","bundle":"Bundle","clamp":"Clamp",
    "clamp_style":"Clamp style","clamp_rail_type":"Clamp rail type","optic_cuts":"Optic cuts","image_url":"Main photo",
    "gallery":"Extra photos"}';
  v record; v_cat text; v_desc text; k text; x jsonb; val jsonb; v_bad text[] := '{}';
  cur jsonb; nw jsonb;
  cur_cuts text[]; new_cuts text[]; cur_gal text[]; new_gal text[];
  v_changes jsonb := '[]'::jsonb; v_warn text[] := '{}'; v_text text[] := '{}';
  v_old_auto text; v_twin uuid; v_old_default uuid; v_i int; v_n int; v_s text;
  v_result jsonb;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'update_variant: admin or service_role only' using errcode = '42501';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'update_variant: the changes must be an object of field: new value.';
  end if;

  -- every key is either editable or refused by name, with the reason
  for k in select jsonb_object_keys(p_changes) order by 1 loop
    if k = any (c_editable) then continue; end if;
    v_bad := v_bad || (k || ' (' || case
      when k in ('slug','id','product_id') then 'a variant''s address and identity are permanent'
      when k = 'retired_at' then 'use Retire variant or Restore'
      when k in ('street_price','in_stock','last_checked','op_mpn','op_gtin','op_merchant_product_id','op_last_matched_by')
        then 'the nightly price sync owns it'
      when k in ('links','url','partner_slug','affiliate_url') then 'retailer links are not edited here yet'
      when k in ('no_photo_ok','no_msrp_ok') then 'a waiver is set by a migration naming the variant, never from the page'
      when k = 'is_discontinued' then 'a part is discontinued as a whole'
      when k = 'finish_family' then 'it is derived from the finish'
      when k = 'optic_cut' then 'send optic_cuts, the list; its first cut is the primary'
      when k in ('created_at','updated_at') then 'the database sets it'
      else 'not a variant field' end || ')');
  end loop;
  if cardinality(v_bad) > 0 then
    raise exception 'update_variant: these fields cannot be changed here: %.', array_to_string(v_bad, '; ');
  end if;

  select pv.* into v from public.product_variants pv where pv.id = p_variant_id for update;
  if not found then
    raise exception 'update_variant: no variant with id %', p_variant_id using errcode = 'foreign_key_violation';
  end if;
  perform 1 from public.product_variants pv where pv.product_id = v.product_id for update;
  select p.category::text into v_cat from public.products p where p.id = v.product_id;
  v_desc := public.variant_desc(v.id);
  if v.retired_at is not null then
    raise exception 'update_variant: % is retired (since %). Retired variants are not edited: Restore it first, then change it.',
      v_desc, to_char(v.retired_at at time zone 'UTC', 'YYYY-MM-DD');
  end if;

  cur := to_jsonb(v);
  cur_cuts := coalesce((select array_agg(vc.optic_cut order by vc.position, vc.optic_cut) from public.variant_optic_cuts vc where vc.variant_id = v.id),
                       case when v.optic_cut is null then '{}'::text[] else array[v.optic_cut] end);
  cur_gal := coalesce((select array_agg(vi.url order by vi.position) from public.variant_images vi where vi.variant_id = v.id and vi.position > 1), '{}');
  cur := cur || jsonb_build_object('optic_cuts', to_jsonb(cur_cuts), 'gallery', to_jsonb(cur_gal), 'image_url', to_jsonb(v.primary_image_url));
  -- to_jsonb(NULL) is SQL NULL, not a json null: put the key back
  if v.primary_image_url is null then cur := jsonb_set(cur, '{image_url}', 'null'::jsonb); end if;
  nw := cur;

  -- read each change into nw, refusing a value of the wrong shape by field
  for k in select jsonb_object_keys(p_changes) loop
    x := p_changes -> k;
    if k = any (c_text) then
      if jsonb_typeof(x) not in ('string', 'null') then
        raise exception 'update_variant: % must be text.', c_labels ->> k;
      end if;
      val := coalesce(to_jsonb(nullif(btrim(x #>> '{}'), '')), 'null'::jsonb);
    elsif k = 'msrp' then
      if jsonb_typeof(x) = 'null' or (jsonb_typeof(x) = 'string' and btrim(x #>> '{}') = '') then
        val := 'null'::jsonb;
      elsif jsonb_typeof(x) = 'number' or (jsonb_typeof(x) = 'string' and btrim(x #>> '{}') ~ '^[0-9]+(\.[0-9]+)?$') then
        val := to_jsonb(btrim(x #>> '{}')::numeric);
      else
        raise exception 'update_variant: MSRP must be a number of dollars, like 477.00 (got %).', x;
      end if;
      if (val #>> '{}')::numeric < 0 then raise exception 'update_variant: MSRP cannot be negative.'; end if;
    elsif k in ('is_default', 'manual_safety_variant') then
      if jsonb_typeof(x) not in ('boolean', 'null') then
        raise exception 'update_variant: % must be yes or no (true / false).', c_labels ->> k;
      end if;
      val := x;
      if k = 'is_default' and coalesce((x #>> '{}')::boolean, false) = false and v.is_default then
        raise exception 'update_variant: % is the default. A part always has one: to move it, change the variant that should be the default and make it the default there.', v_desc;
      end if;
      if k = 'is_default' and coalesce((x #>> '{}')::boolean, false) = false then val := 'false'::jsonb; end if;
    elsif k in ('optic_cuts', 'gallery') then
      if jsonb_typeof(x) = 'null' then x := '[]'::jsonb; end if;
      if jsonb_typeof(x) <> 'array' or exists (select 1 from jsonb_array_elements(x) e where jsonb_typeof(e) <> 'string') then
        raise exception 'update_variant: % must be a list of %.', c_labels ->> k, case when k = 'gallery' then 'photo addresses' else 'cut names' end;
      end if;
      if k = 'optic_cuts' then
        val := coalesce((select jsonb_agg(s.c order by s.ord) from
                 (select lower(btrim(e)) c, min(t.ord) ord from jsonb_array_elements_text(x) with ordinality t(e, ord)
                   where nullif(btrim(e), '') is not null group by 1) s), '[]'::jsonb);
      else
        val := coalesce((select jsonb_agg(btrim(e) order by ord) from jsonb_array_elements_text(x) with ordinality t(e, ord)
                          where nullif(btrim(e), '') is not null), '[]'::jsonb);
      end if;
    end if;
    nw := jsonb_set(nw, array[k], val);
  end loop;
  -- the label follows a colour / finish change only when it was never typed by hand
  v_old_auto := (cur ->> 'color') || coalesce(' · ' || (cur ->> 'finish'), '');
  if not (p_changes ? 'variant_label') and ((nw -> 'color') is distinct from (cur -> 'color') or (nw -> 'finish') is distinct from (cur -> 'finish')) then
    if (cur ->> 'variant_label') is not distinct from v_old_auto then
      nw := jsonb_set(nw, '{variant_label}', to_jsonb((nw ->> 'color') || coalesce(' · ' || (nw ->> 'finish'), '')));
    else
      v_warn := v_warn || ('The label "' || coalesce(cur ->> 'variant_label', '') || '" was typed by hand, so it is unchanged. If it names the old colour or finish, change the label too.');
    end if;
  end if;
  if jsonb_typeof(nw -> 'variant_label') = 'null' then
    nw := jsonb_set(nw, '{variant_label}', to_jsonb((nw ->> 'color') || coalesce(' · ' || (nw ->> 'finish'), '')));
  end if;

  select array(select jsonb_array_elements_text(nw -> 'optic_cuts')) into new_cuts;
  select array(select jsonb_array_elements_text(nw -> 'gallery')) into new_gal;

  -- what actually changes, in form order
  foreach k in array c_editable loop
    if (nw -> k) is distinct from (cur -> k) and not (k = 'is_default' and coalesce((nw ->> k)::boolean, false) = coalesce((cur ->> k)::boolean, false)) then
      v_changes := v_changes || jsonb_build_object('field', k, 'label', c_labels ->> k, 'from', cur -> k, 'to', nw -> k,
        'text', (c_labels ->> k) || ' ' || public.variant_change_text(k, cur -> k) || ' → ' || public.variant_change_text(k, nw -> k));
      v_text := v_text || ((c_labels ->> k) || ' ' || public.variant_change_text(k, cur -> k) || ' → ' || public.variant_change_text(k, nw -> k));
    end if;
  end loop;
  if jsonb_array_length(v_changes) = 0 then
    raise exception 'update_variant: nothing to change on %: every value sent is the one already saved.', v_desc;
  end if;

  -- ---------------------------------------------------------------- rules
  if nw ->> 'color' is null then
    raise exception 'update_variant: % needs a colour. Choose one from the colour list.', v_desc;
  end if;
  if not exists (select 1 from public.colors c where c.color = nw ->> 'color') then
    raise exception 'update_variant: Colour "%" is not in the colour list. Add it there first (+ Add a colour to the list), then choose it.', nw ->> 'color'
      using errcode = 'foreign_key_violation';
  end if;
  if nw ->> 'finish' is not null and not exists (select 1 from public.finishes f where f.finish = nw ->> 'finish') then
    raise exception 'update_variant: Finish "%" is not in the finish list (finishes). Use a listed wording, or add the new wording to finishes first.', nw ->> 'finish'
      using errcode = 'foreign_key_violation';
  end if;
  if nw ->> 'handedness' is not null and not exists (select 1 from public.handedness_types h where h.handedness = nw ->> 'handedness') then
    raise exception 'update_variant: Handedness "%" is not one of the listed values.', nw ->> 'handedness' using errcode = 'foreign_key_violation';
  end if;
  if nw ->> 'clamp_style' is not null and not exists (select 1 from public.clamp_styles s where s.clamp_style = nw ->> 'clamp_style') then
    raise exception 'update_variant: Clamp style "%" is not one of the listed values.', nw ->> 'clamp_style' using errcode = 'foreign_key_violation';
  end if;
  if nw ->> 'clamp_rail_type' is not null and not exists (select 1 from public.rail_types r where r.rail_type = nw ->> 'clamp_rail_type') then
    raise exception 'update_variant: Clamp rail type "%" is not one of the listed rail types.', nw ->> 'clamp_rail_type' using errcode = 'foreign_key_violation';
  end if;
  if nw ->> 'upc' is not null and (nw ->> 'upc') !~ '^[0-9]{8,14}$' then
    raise exception 'update_variant: UPC "%" must be 8 to 14 digits, nothing else.', nw ->> 'upc';
  end if;
  if nw ->> 'image_url' is not null and ((nw ->> 'image_url') !~* '^https://' or (nw ->> 'image_url') ~ '[[:space:]]') then
    raise exception 'update_variant: Main photo must be an https:// address with no spaces.';
  end if;
  select string_agg(g, ', ') into v_s from unnest(new_gal) g where g !~* '^https://' or g ~ '[[:space:]]';
  if v_s is not null then
    raise exception 'update_variant: Extra photos must be https:// addresses with no spaces: %.', v_s;
  end if;

  -- optic cuts: the #327 / #329 rules and sentences
  if (nw -> 'optic_cuts') is distinct from (cur -> 'optic_cuts') then
    if v_cat = 'slide' and cardinality(new_cuts) = 0 then
      raise exception 'update_variant: % : choose an optic cut, or ''none'' if the slide is not milled. A slide variant keeps at least one optic cut.', v_desc
        using errcode = 'not_null_violation';
    end if;
    select string_agg(c, ', ') into v_s from unnest(new_cuts) c where not exists (select 1 from public.optic_cuts oc where oc.optic_cut = c);
    if v_s is not null then
      raise exception 'update_variant: unknown optic cut(s): %. Choose from the optic_cuts list.', v_s using errcode = 'foreign_key_violation';
    end if;
    if 'none' = any (new_cuts) and cardinality(new_cuts) > 1 then
      raise exception 'update_variant: ''none'' (not milled) cannot be combined with another optic cut (%).', array_to_string(new_cuts, ', ');
    end if;
  end if;

  -- photo and MSRP: an edit never unapproves a part
  if v.primary_image_url is not null and nw ->> 'image_url' is null then
    if v.is_default then
      raise exception 'update_variant: % is the default, and the default keeps its main photo. Replace the photo instead of removing it.', v_desc;
    elsif not v.no_photo_ok then
      raise exception 'update_variant: % would lose its main photo, and it has no photo waiver (no_photo_ok). Replace the photo instead of removing it.', v_desc;
    end if;
  end if;
  if v.msrp is not null and nw ->> 'msrp' is null then
    if v.is_default then
      raise exception 'update_variant: % is the default, and the default keeps its MSRP. Change the price instead of clearing it.', v_desc;
    elsif not v.no_msrp_ok then
      raise exception 'update_variant: % would lose its MSRP, and it has no price waiver (no_msrp_ok). Change the price instead of clearing it.', v_desc;
    end if;
  end if;
  if cardinality(new_gal) > 0 and nw ->> 'image_url' is null then
    raise exception 'update_variant: Extra photos need a main photo first.';
  end if;
  if (nw ->> 'is_default')::boolean and not v.is_default and (nw ->> 'image_url' is null or nw ->> 'msrp' is null) then
    raise exception 'update_variant: % cannot be the default without a main photo and an MSRP.', v_desc;
  end if;

  -- duplicates: every option and the cut SET, against the other active variants
  select pv.id into v_twin from public.product_variants pv
   where pv.product_id = v.product_id and pv.retired_at is null and pv.id <> v.id
     and public.variant_identity(pv.color, pv.finish, public.variant_cut_key(pv.id, pv.optic_cut), pv.handedness, pv.manual_safety_variant,
           pv.reticle, pv.reticle_color, pv.battery_type, pv.mount_system, pv.bundle, pv.clamp, pv.clamp_style, pv.clamp_rail_type)
       = public.variant_identity(nw ->> 'color', nw ->> 'finish', public.optic_cut_set_key(new_cuts), nw ->> 'handedness',
           (nw ->> 'manual_safety_variant')::boolean, nw ->> 'reticle', nw ->> 'reticle_color', nw ->> 'battery_type',
           nw ->> 'mount_system', nw ->> 'bundle', nw ->> 'clamp', nw ->> 'clamp_style', nw ->> 'clamp_rail_type')
   order by pv.slug limit 1;
  if v_twin is not null then
    raise exception 'update_variant: after this change % would be identical on every option to the active % (%). Change another option, or retire one of the two.',
      v_desc, public.variant_desc(v_twin), (select slug from public.product_variants where id = v_twin);
  end if;

  -- ---------------------------------------------------------------- write
  if (nw ->> 'is_default')::boolean and not v.is_default then
    select pv.id into v_old_default from public.product_variants pv where pv.product_id = v.product_id and pv.is_default;
    update public.product_variants set is_default = false where product_id = v.product_id and is_default;   -- demote first
  end if;

  update public.product_variants set
    variant_label = nw ->> 'variant_label', color = nw ->> 'color', finish = nw ->> 'finish',
    sku = nw ->> 'sku', upc = nw ->> 'upc', msrp = (nw ->> 'msrp')::numeric, notes = nw ->> 'notes',
    is_default = coalesce((nw ->> 'is_default')::boolean, false),
    handedness = nw ->> 'handedness', manual_safety_variant = (nw ->> 'manual_safety_variant')::boolean,
    reticle = nw ->> 'reticle', reticle_color = nw ->> 'reticle_color', battery_type = nw ->> 'battery_type',
    mount_system = nw ->> 'mount_system', bundle = nw ->> 'bundle', clamp = nw ->> 'clamp',
    clamp_style = nw ->> 'clamp_style', clamp_rail_type = nw ->> 'clamp_rail_type',
    primary_image_url = nw ->> 'image_url'
  where id = v.id;

  -- the cut set: drop the cuts that go, then write the rest in the new order;
  -- trg_variant_optic_cuts_primary keeps product_variants.optic_cut the first
  if (nw -> 'optic_cuts') is distinct from (cur -> 'optic_cuts') then
    delete from public.variant_optic_cuts where variant_id = v.id and optic_cut <> all (new_cuts);
    insert into public.variant_optic_cuts (variant_id, optic_cut, position)
    select v.id, u.c, u.ord::smallint from unnest(new_cuts) with ordinality u(c, ord)
    on conflict (variant_id, optic_cut) do update set position = excluded.position;
  end if;

  -- the main photo's variant_images row (position 1), only while it still
  -- holds the old main photo
  if (nw -> 'image_url') is distinct from (cur -> 'image_url') and v.primary_image_url is not null then
    if nw ->> 'image_url' is null then
      delete from public.variant_images where variant_id = v.id and position = 1 and url = v.primary_image_url;
    else
      update public.variant_images set url = nw ->> 'image_url' where variant_id = v.id and position = 1 and url = v.primary_image_url;
    end if;
  end if;

  -- extra photos, position by position: an unchanged photo writes nothing
  if (nw -> 'gallery') is distinct from (cur -> 'gallery') then
    v_n := greatest(cardinality(cur_gal), cardinality(new_gal));
    for v_i in 1 .. v_n loop
      if v_i <= cardinality(cur_gal) and v_i <= cardinality(new_gal) then
        if cur_gal[v_i] is distinct from new_gal[v_i] then
          update public.variant_images set url = new_gal[v_i] where variant_id = v.id and position = v_i + 1;
        end if;
      elsif v_i <= cardinality(new_gal) then
        insert into public.variant_images (variant_id, url, position) values (v.id, new_gal[v_i], (v_i + 1)::smallint);
      else
        delete from public.variant_images where variant_id = v.id and position = v_i + 1;
      end if;
    end loop;
  end if;

  v_result := jsonb_build_object(
    'action', 'edit', 'variant_id', v.id, 'product_id', v.product_id,
    'changes', v_changes, 'warnings', to_jsonb(v_warn),
    'old_default_id', v_old_default,
    'message', 'Changed ' || v_desc || ': ' || array_to_string(v_text, '; ') || '.'
      || case when v_old_default is not null then ' It is now the default; ' || public.variant_desc(v_old_default) || ' is not.' else '' end);
  perform public.log_variant_change('edit', v.id, jsonb_build_object('changes', v_changes, 'warnings', to_jsonb(v_warn), 'old_default_id', v_old_default));

  if p_dry_run then
    raise exception 'update_variant: dry run, nothing was written' using errcode = 'P0DRY', detail = v_result::text;
  end if;
  return v_result;
end;
$$;
alter function public.update_variant(uuid, jsonb, boolean) owner to postgres;
revoke all on function public.update_variant(uuid, jsonb, boolean) from public, anon;
grant execute on function public.update_variant(uuid, jsonb, boolean) to authenticated, service_role;
