-- Retailer links on the Edit part page (2026-12-15).
--
-- WHY. A retailer link is the buy button, and it could be fixed only by SQL.
-- This gives the Edit part page's Retailers section its writes: add a link,
-- change one, retire one, restore one, several per variant — each a dry run
-- first, audited, and revertable from History like every other edit.
--
-- WHAT. One admin-only function, the update_variant() pattern exactly:
-- SECURITY DEFINER, search_path '', guard `is_admin() or
-- is_trusted_backend()`, EXECUTE for authenticated and service_role only,
-- p_dry_run raises P0DRY with the would-be result in DETAIL, every refusal a
-- sentence that names the field and the link.
--
--   update_variant_links(p_variant_id uuid, p_changes jsonb, p_dry_run boolean)
--
--   p_changes = { "add":     [ {partner_slug, url, affiliate_url?, notes?, op_mpn?, op_gtin?, op_merchant_product_id?} ],
--                 "change":  [ {id, <only the fields that change>} ],
--                 "retire":  [ link id, … ],
--                 "restore": [ link id, … ] }
--
-- WHY A NEW FUNCTION, not more keys on update_variant(): a variant is one
-- row and update_variant() is a diff of its columns; links are a LIST of
-- rows, each with its own id, added and retired on their own. Folding them in
-- would turn update_variant()'s "every key is a column" whitelist into two
-- shapes, and every #330 test would have to learn the second. Here the
-- variant is only the scope: every link named must be one of its links.
--
-- EDITABLE per link: partner_slug, url (the retailer's plain product page),
-- affiliate_url (the tracked link), notes, op_mpn, op_gtin,
-- op_merchant_product_id (the sync pins: the sync FILLS an empty one and
-- never overwrites a set one, so clearing one is how a link is re-pointed).
-- REFUSED BY NAME with the reason: street_price, in_stock, last_checked,
-- op_last_matched_by (the nightly price sync owns them), retired_at (retire
-- / restore), variant_id (a link stays on its variant), partner_id (send
-- partner_slug), id / created_at / updated_at.
--
-- THE TRACKED LINK, one rule for both writers. awin_tracked_url() is the
-- construction create_product() has always used (awinmid, Gunforma's
-- awinaffid, clickref build-detail_<product slug>, the plain URL in ued) —
-- moved out of create_variants_for_product() so there is one copy, and that
-- function now calls it. tracked_link_problem() is the merchant-id check,
-- moved the same way: an Awin link whose merchant id disagrees with the
-- partner's is refused naming both ids. One tightening, in both writers: an
-- Awin link on a partner with NO Awin merchant id is refused too (it
-- disagrees just the same; no live row has one).
--   - add: no affiliate_url → built for an Awin partner, none otherwise.
--   - change: partner or URL changed and no affiliate_url sent → REBUILT
--     (an Awin partner) or CLEARED (a partner without an Awin id, with a
--     warning); affiliate_url sent as null/blank → rebuilt the same way;
--     affiliate_url sent → checked and stored as typed.
-- URLs: http:// or https:// with a host and no spaces, anything else refused
-- by name (link_url_problem(); create_product() now refuses it too).
--
-- OTHER RULES: a retired variant is refused (Restore it first) — so its
-- links stay retired; a retired link is not changed (restore it first); a
-- variant may not hold two LIVE links to the same retailer and URL (one
-- such pair exists from 2026-08-12 and is reported in the PR, not touched).
--
-- AUDIT. variant_changes, through log_variant_change(), one row per link
-- action: link_add / link_edit / link_retire / link_restore. detail holds
-- link_id, subject ("OpticsPlanet (Awin) · https://…") and changes — one
-- {field, label, from, to, text} per field, from / to in the shape this
-- function takes, so History's Revert sends `from` straight back.
-- part_history() returns them as kind 'link' with link_id.
--
-- NOT TOUCHED: link_clicks; price_history is written only by its existing
-- trigger, which appends a baseline row when a link is INSERTED (exactly as
-- create_product() does) and never on these updates (it fires on
-- street_price / in_stock changes only, which this function never makes).
--
-- Not applied by Claude Code. Code first: the page treats PGRST202 as "not
-- switched on yet".

-- ------------------------------------------------------------ the helpers
-- The tracked link, built. The format create_variants_for_product() has
-- always built; 2959345 is Gunforma's Awin publisher id (public: it is in
-- every live link).
create or replace function public.awin_tracked_url(p_mid text, p_product_slug text, p_url text)
returns text
language sql
immutable
set search_path to ''
as $$
  select 'https://www.awin1.com/cread.php?awinmid=' || p_mid || '&awinaffid=2959345'
      || '&clickref=' || public.url_encode('build-detail_' || p_product_slug)
      || '&ued=' || public.url_encode(p_url)
$$;
alter function public.awin_tracked_url(text, text, text) owner to postgres;
revoke all on function public.awin_tracked_url(text, text, text) from public, anon, authenticated;

-- An http(s) address with a host and no whitespace, or a sentence why not.
create or replace function public.link_url_problem(p_what text, p_url text)
returns text
language sql
immutable
set search_path to ''
as $$
  select case
    when p_url is null then null
    when p_url !~* '^https?://[^\s/?#]+' or p_url ~ '\s'
      then p_what || ' must be a web address starting with http:// or https://, with no spaces (got "' || left(p_url, 80) || '")'
  end
$$;
alter function public.link_url_problem(text, text) owner to postgres;
revoke all on function public.link_url_problem(text, text) from public, anon, authenticated;

-- A typed tracked link: an http(s) address, and an Awin link's merchant id
-- (awinmid=, or m= on a pclick link) must be the partner's. A sentence, or null.
create or replace function public.tracked_link_problem(p_aff text, p_partner_slug text, p_partner_mid text)
returns text
language plpgsql
immutable
set search_path to ''
as $$
declare v_mid text;
begin
  if p_aff is null then return null; end if;
  if public.link_url_problem('the tracked link', p_aff) is not null then return public.link_url_problem('the tracked link', p_aff); end if;
  if p_aff !~* '^https?://([^/]*\.)?awin1\.com' then return null; end if;
  v_mid := coalesce(substring(p_aff from '[?&]awinmid=(\d+)'), substring(p_aff from '[?&]m=(\d+)'));
  if v_mid is distinct from p_partner_mid then
    return 'the tracked link carries Awin merchant ' || coalesce(v_mid, '(none)') || ' but partner "' || p_partner_slug || '" is '
        || case when p_partner_mid is null then 'not an Awin merchant' else 'merchant ' || p_partner_mid end;
  end if;
  return null;
end;
$$;
alter function public.tracked_link_problem(text, text, text) owner to postgres;
revoke all on function public.tracked_link_problem(text, text, text) from public, anon, authenticated;

-- ------------------------------------- create_product()'s loop, same rules
-- Everything not named here is the live definition
-- (20261214120000_variant_optic_cuts.sql) unchanged: the tracked link is
-- built by awin_tracked_url() and checked by tracked_link_problem() instead
-- of inline, and the retailer URL is held to link_url_problem().
create or replace function public.create_variants_for_product(p_product_id uuid, p_product_slug text, p_variants jsonb, p_caller text)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
declare
  c_variant_keys constant text[] := array['color','finish','sku','upc','msrp','image_url','gallery','variant_label','optic_cut','optic_cuts','handedness','notes','is_default','manual_safety_variant','reticle','reticle_color','battery_type','mount_system','bundle','clamp_style','clamp_rail_type','clamp','partner_slug','url','affiliate_url','links','use_in_build'];
  c_link_keys    constant text[] := array['partner_slug','url','affiliate_url','op_mpn','op_gtin','op_merchant_product_id','notes'];
  v jsonb; l jsonb; v_i int := 0; v_j int; v_bad text;
  v_variant_id uuid; v_build_variant uuid; v_links jsonb; v_partner_id uuid;
  v_mid text; v_aff text;
  v_axes text; v_vslug text; v_vbase text; v_n int;
  v_ids uuid[] := '{}'; v_new text[] := '{}'; v_ident text; v_match record;
  v_category text;
  v_cuts text[]; v_cutsets jsonb := '[]'::jsonb;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception '%: admin or service_role only', p_caller using errcode = '42501';
  end if;

  select p.category::text into v_category from public.products p where p.id = p_product_id;

  -- pass 1: refuse before writing anything
  for v in select value from jsonb_array_elements(p_variants) loop
    v_i := v_i + 1;
    if jsonb_typeof(v) <> 'object' then raise exception '%: variant % is not an object', p_caller, v_i; end if;
    v := public.jsonb_strip_blank(v);
    select string_agg(k, ', ') into v_bad from jsonb_object_keys(v) k where k <> all (c_variant_keys);
    if v_bad is not null then
      raise exception '%: variant %: unknown field(s): %', p_caller, v_i, v_bad;
    end if;
    -- The variant's optic cuts (2026-12-14): optic_cuts, a list (the page
    -- sends it), or the older optic_cut, one name (the add-part skill and any
    -- older caller), read as a one-item list. Both may be sent only when
    -- optic_cut is the list's first (primary) cut. Trimmed, lower-cased,
    -- de-duplicated, order kept: the first is the primary cut that
    -- product_variants.optic_cut carries.
    if v ? 'optic_cuts' then
      if jsonb_typeof(v->'optic_cuts') <> 'array' then
        raise exception '%: variant % (%): optic_cuts must be a list of cut names.', p_caller, v_i, coalesce(v->>'color', 'no colour');
      end if;
      select coalesce(array_agg(s.c order by s.ord), '{}') into v_cuts
        from (select lower(btrim(x)) c, min(t.ord) ord
                from jsonb_array_elements_text(v->'optic_cuts') with ordinality t(x, ord)
               where nullif(btrim(x), '') is not null group by 1) s;
      if nullif(btrim(v->>'optic_cut'), '') is not null and lower(btrim(v->>'optic_cut')) is distinct from v_cuts[1] then
        raise exception '%: variant % (%): optic_cut "%" is not the first of optic_cuts (%). Send one or the other.',
          p_caller, v_i, coalesce(v->>'color', 'no colour'), v->>'optic_cut', array_to_string(v_cuts, ', ');
      end if;
    elsif nullif(btrim(v->>'optic_cut'), '') is not null then
      v_cuts := array[lower(btrim(v->>'optic_cut'))];
    else
      v_cuts := '{}';
    end if;
    -- a slide variant names its cut(s); 'none' (un-milled) is a choice, a
    -- blank (or whitespace, which jsonb_strip_blank keeps) is not
    if v_category = 'slide' and cardinality(v_cuts) = 0 then
      raise exception '%: variant % (%): choose an optic cut, or ''none'' if the slide is not milled. A slide variant''s optic_cut is required.',
        p_caller, v_i, coalesce(v->>'color', 'no colour')
        using errcode = 'not_null_violation';
    end if;
    select string_agg(c, ', ') into v_bad from unnest(v_cuts) c
     where not exists (select 1 from public.optic_cuts oc where oc.optic_cut = c);
    if v_bad is not null then
      raise exception '%: variant % (%): unknown optic cut(s): %. Choose from the optic_cuts list.',
        p_caller, v_i, coalesce(v->>'color', 'no colour'), v_bad using errcode = 'foreign_key_violation';
    end if;
    if 'none' = any(v_cuts) and cardinality(v_cuts) > 1 then
      raise exception '%: variant % (%): ''none'' (not milled) cannot be combined with another optic cut (%).',
        p_caller, v_i, coalesce(v->>'color', 'no colour'), array_to_string(v_cuts, ', ');
    end if;
    v_cutsets := v_cutsets || jsonb_build_array(to_jsonb(v_cuts));
    v_ident := public.variant_identity(v->>'color', v->>'finish', public.optic_cut_set_key(v_cuts), v->>'handedness', (v->>'manual_safety_variant')::boolean,
                 v->>'reticle', v->>'reticle_color', v->>'battery_type', v->>'mount_system', v->>'bundle',
                 v->>'clamp', v->>'clamp_style', v->>'clamp_rail_type');
    select pv.slug, pv.variant_label into v_match from public.product_variants pv
     where pv.product_id = p_product_id and pv.retired_at is null
       and public.variant_identity(pv.color, pv.finish, public.variant_cut_key(pv.id, pv.optic_cut), pv.handedness, pv.manual_safety_variant,
             pv.reticle, pv.reticle_color, pv.battery_type, pv.mount_system, pv.bundle,
             pv.clamp, pv.clamp_style, pv.clamp_rail_type) = v_ident
     order by pv.slug limit 1;
    if found then
      raise exception '%: variant % is identical on every option to the existing variant "%" (%). Change its colour, finish or an option, or edit that variant instead.',
        p_caller, v_i, coalesce(v_match.variant_label, v_match.slug), v_match.slug;
    end if;
    v_j := array_position(v_new, v_ident);
    if v_j is not null then
      raise exception '%: variants % and % are identical on every option. Each one must differ by colour, finish or another option.', p_caller, v_j, v_i;
    end if;
    v_new := v_new || v_ident;
  end loop;

  -- pass 2: write
  v_i := 0;
  for v in select value from jsonb_array_elements(p_variants) loop
    v_i := v_i + 1;
    v := public.jsonb_strip_blank(v);
    v_cuts := array(select jsonb_array_elements_text(v_cutsets->(v_i - 1)));

    v_variant_id := public.create_variant(
      p_product_slug => p_product_slug, p_color => v->>'color', p_finish => v->>'finish', p_sku => v->>'sku', p_upc => v->>'upc',
      p_msrp => (v->>'msrp')::numeric, p_image_url => v->>'image_url', p_variant_label => v->>'variant_label',
      p_optic_cut => v_cuts[1], p_handedness => v->>'handedness', p_notes => v->>'notes',
      p_make_default => case when (v->>'is_default')::boolean then true end);

    -- the options create_variant does not carry; when present they also go into the slug
    v_axes := concat_ws('-', nullif(array_to_string(array_remove(v_cuts, 'none'), '-'), ''), v->>'reticle_color', v->>'reticle', v->>'clamp', v->>'bundle',
                        case when (v->>'manual_safety_variant')::boolean then 'ms' end,
                        case when v->>'handedness' in ('left','right') then v->>'handedness' end);
    v_vslug := null;
    if v_axes <> '' then
      v_vbase := public.slugify(p_product_slug || '-' || v_axes || '-' || (v->>'color') || coalesce('-' || (v->>'finish'), ''));
      v_vslug := v_vbase; v_n := 1;
      while exists (select 1 from public.product_variants where slug = v_vslug and id <> v_variant_id) loop
        v_n := v_n + 1; v_vslug := v_vbase || '-' || v_n;
      end loop;
    end if;
    update public.product_variants set
      slug = coalesce(v_vslug, slug),
      manual_safety_variant = (v->>'manual_safety_variant')::boolean,
      reticle = v->>'reticle', reticle_color = v->>'reticle_color', battery_type = v->>'battery_type',
      mount_system = v->>'mount_system', bundle = v->>'bundle', clamp_style = v->>'clamp_style',
      clamp_rail_type = v->>'clamp_rail_type', clamp = v->>'clamp'
    where id = v_variant_id;

    -- the full set: create_variant() wrote the primary (first) cut, and
    -- trg_variant_primary_cut_to_set put it in the set at position 1
    insert into public.variant_optic_cuts (variant_id, optic_cut, position)
    select v_variant_id, u.c, u.ord::smallint from unnest(v_cuts) with ordinality u(c, ord)
    on conflict (variant_id, optic_cut) do update set position = excluded.position;

    if v ? 'gallery' then
      if v->>'image_url' is null then
        raise exception '%: variant %: gallery photos need a main photo first', p_caller, v_i;
      end if;
      insert into public.variant_images (variant_id, url, position)
      select v_variant_id, g.url, (g.ord + 1)::smallint
        from jsonb_array_elements_text(v->'gallery') with ordinality g(url, ord);
    end if;

    -- retailer links: zero or more per variant. street_price / in_stock /
    -- last_checked / op_last_matched_by are never set — the sync owns them.
    v_links := coalesce(v->'links', '[]'::jsonb);
    if jsonb_typeof(v_links) <> 'array' then raise exception '%: variant %: links must be a list', p_caller, v_i; end if;
    if v ? 'url' or v ? 'partner_slug' or v ? 'affiliate_url' then
      v_links := v_links || jsonb_build_array(jsonb_build_object('partner_slug', v->>'partner_slug', 'url', v->>'url', 'affiliate_url', v->>'affiliate_url'));
    end if;
    for l in select value from jsonb_array_elements(v_links) loop
      l := public.jsonb_strip_blank(l);
      select string_agg(k, ', ') into v_bad from jsonb_object_keys(l) k where k <> all (c_link_keys);
      if v_bad is not null then raise exception '%: variant %: retailer link: unknown field(s): %', p_caller, v_i, v_bad; end if;
      if l->>'partner_slug' is null or l->>'url' is null then
        raise exception '%: variant %: each retailer link needs a retailer and a URL', p_caller, v_i;
      end if;
      v_bad := public.link_url_problem('the retailer URL', l->>'url');
      if v_bad is not null then raise exception '%: variant %: %', p_caller, v_i, v_bad; end if;
      select pa.id, pa.awin_merchant_id into v_partner_id, v_mid from public.partners pa where pa.slug = l->>'partner_slug';
      if v_partner_id is null then
        raise exception '%: variant %: no partner with slug "%"', p_caller, v_i, l->>'partner_slug' using errcode = 'foreign_key_violation';
      end if;
      -- the tracked link: built by awin_tracked_url(), or checked by
      -- tracked_link_problem() — the one copy of each rule, shared with
      -- update_variant_links()
      v_aff := l->>'affiliate_url';
      if v_aff is null then
        if v_mid is not null then v_aff := public.awin_tracked_url(v_mid, p_product_slug, l->>'url'); end if;
      else
        v_bad := public.tracked_link_problem(v_aff, l->>'partner_slug', v_mid);
        if v_bad is not null then raise exception '%: variant %: %', p_caller, v_i, v_bad; end if;
      end if;
      insert into public.affiliate_links (variant_id, partner_id, url, affiliate_url, notes, op_mpn, op_gtin, op_merchant_product_id)
      values (v_variant_id, v_partner_id, l->>'url', v_aff, l->>'notes', l->>'op_mpn', l->>'op_gtin', l->>'op_merchant_product_id');
    end loop;

    v_ids := v_ids || v_variant_id;
    if (v->>'use_in_build')::boolean then v_build_variant := v_variant_id; end if;
  end loop;

  return jsonb_build_object('variant_ids', to_jsonb(v_ids), 'build_variant', v_build_variant);
end;
$function$;

alter function public.create_variants_for_product(uuid, text, jsonb, text) owner to postgres;
revoke all on function public.create_variants_for_product(uuid, text, jsonb, text) from public, anon, authenticated;

-- ------------------------------------------------------------ audit action
alter table public.variant_changes drop constraint variant_changes_action_check;
alter table public.variant_changes add constraint variant_changes_action_check
  check (action in ('retire', 'restore', 'delete', 'edit', 'link_add', 'link_edit', 'link_retire', 'link_restore'));

-- ------------------------------------------- small pieces of the function
-- One value of a link field, in words ("(none)", the retailer's name).
create or replace function public.link_change_text(p_field text, p_val text)
returns text
language sql
stable
set search_path to ''
as $$
  select case
    when p_val is null then '(none)'
    when p_field = 'partner_slug' then coalesce((select pa.name from public.partners pa where pa.slug = p_val), p_val)
    else p_val
  end
$$;
alter function public.link_change_text(text, text) owner to postgres;
revoke all on function public.link_change_text(text, text) from public, anon, authenticated;

-- The fields of one link sent to add or change: text or null, trimmed, a
-- blank is null. Keys are whitelisted by the caller first.
create or replace function public.link_fields_clean(p_op jsonb)
returns jsonb
language plpgsql
immutable
set search_path to ''
as $$
declare
  c_labels constant jsonb := '{"partner_slug":"Retailer","url":"Retailer URL","affiliate_url":"Tracked link","notes":"Notes",
    "op_mpn":"Sync pin: MPN","op_gtin":"Sync pin: GTIN","op_merchant_product_id":"Sync pin: merchant product id"}';
  k text; x jsonb; v_out jsonb := '{}'::jsonb;
begin
  for k, x in select key, value from jsonb_each(p_op) loop
    if k = 'id' then continue; end if;
    if jsonb_typeof(x) not in ('string', 'null') then
      raise exception 'update_variant_links: % must be text.', coalesce(c_labels ->> k, k);
    end if;
    v_out := v_out || jsonb_build_object(k, nullif(btrim(x #>> '{}'), ''));
  end loop;
  return v_out;
end;
$$;
alter function public.link_fields_clean(jsonb) owner to postgres;
revoke all on function public.link_fields_clean(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ the edit
create or replace function public.update_variant_links(p_variant_id uuid, p_changes jsonb, p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  -- the order the before -> after list is written in
  c_fields constant text[] := array['partner_slug','url','affiliate_url','notes','op_mpn','op_gtin','op_merchant_product_id'];
  c_pins   constant text[] := array['op_mpn','op_gtin','op_merchant_product_id'];
  c_labels constant jsonb := '{"partner_slug":"Retailer","url":"Retailer URL","affiliate_url":"Tracked link","notes":"Notes",
    "op_mpn":"Sync pin: MPN","op_gtin":"Sync pin: GTIN","op_merchant_product_id":"Sync pin: merchant product id"}';
  c_ops    constant text[] := array['add','change','retire','restore'];
  c_uuid   constant text   := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  v record; l record; pa record;
  v_pslug text; v_desc text; k text; op jsonb; v_bad text[] := '{}'; v_prob text;
  cur jsonb; sent jsonb; nw jsonb; v_ch jsonb; v_subject text; v_prefix text;
  v_rebuild boolean; v_moved boolean; v_id uuid; v_dup uuid; v_live int; v_total int := 0;
  v_warn text[] := '{}'; v_all jsonb := '[]'::jsonb; v_ops jsonb := '[]'::jsonb; v_count jsonb := '{}'::jsonb;
  v_result jsonb;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'update_variant_links: admin or service_role only' using errcode = '42501';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'update_variant_links: the changes must be an object: {"add": [...], "change": [...], "retire": [...], "restore": [...]}.';
  end if;
  for k in select jsonb_object_keys(p_changes) loop
    if k <> all (c_ops) then
      raise exception 'update_variant_links: "%" is not something this does: use add, change, retire or restore.', k;
    end if;
    if jsonb_typeof(p_changes -> k) <> 'array' then
      raise exception 'update_variant_links: "%" must be a list.', k;
    end if;
    v_total := v_total + jsonb_array_length(p_changes -> k);
  end loop;
  if v_total = 0 then
    raise exception 'update_variant_links: nothing to change: add, change, retire or restore at least one link.';
  end if;

  -- every field named in add / change is editable or refused by name, with the reason
  for op in select value from jsonb_array_elements(coalesce(p_changes -> 'add', '[]'::jsonb))
            union all select value from jsonb_array_elements(coalesce(p_changes -> 'change', '[]'::jsonb)) loop
    if jsonb_typeof(op) <> 'object' then
      raise exception 'update_variant_links: each link to add or change must be an object of field: value.';
    end if;
    for k in select jsonb_object_keys(op) loop
      if k = any (c_fields) or k = 'id' then continue; end if;
      v_bad := v_bad || (k || ' (' || case
        when k in ('street_price','in_stock','last_checked','op_last_matched_by') then 'the nightly price sync owns it'
        when k = 'retired_at' then 'use Retire link or Restore link'
        when k = 'variant_id' then 'a link stays on its variant: retire it and add one on the other variant'
        when k = 'partner_id' then 'send partner_slug, the retailer''s slug'
        when k in ('created_at','updated_at') then 'the database sets it'
        else 'not a retailer link field' end || ')');
    end loop;
  end loop;
  if cardinality(v_bad) > 0 then
    raise exception 'update_variant_links: these fields cannot be changed here: %.',
      array_to_string(array(select distinct b from unnest(v_bad) b order by b), '; ');
  end if;

  select pv.* into v from public.product_variants pv where pv.id = p_variant_id for update;
  if not found then
    raise exception 'update_variant_links: no variant with id %', p_variant_id using errcode = 'foreign_key_violation';
  end if;
  v_desc := public.variant_desc(v.id);
  if v.retired_at is not null then
    raise exception 'update_variant_links: % is retired (since %), and its retailer links stay retired with it. Restore the variant first, then change its links.',
      v_desc, to_char(v.retired_at at time zone 'UTC', 'YYYY-MM-DD');
  end if;
  select p.slug into v_pslug from public.products p where p.id = v.product_id;

  -- ------------------------------------------------------------------ add
  for op in select value from jsonb_array_elements(coalesce(p_changes -> 'add', '[]'::jsonb)) loop
    if op ? 'id' then
      raise exception 'update_variant_links: a new link gets its id from the database. To change a link that exists, send it under "change".';
    end if;
    nw := public.link_fields_clean(op);
    if nw ->> 'partner_slug' is null then
      raise exception 'update_variant_links: a new link needs a retailer.';
    end if;
    if nw ->> 'url' is null then
      raise exception 'update_variant_links: a new link needs its retailer URL: the part''s own page at that retailer.';
    end if;
    select p.id, p.slug, p.name, p.awin_merchant_id into pa from public.partners p where p.slug = nw ->> 'partner_slug';
    if not found then
      raise exception 'update_variant_links: there is no retailer "%". Choose one from the list.', nw ->> 'partner_slug' using errcode = 'foreign_key_violation';
    end if;
    v_prob := public.link_url_problem('The retailer URL', nw ->> 'url');
    if v_prob is not null then raise exception 'update_variant_links: %.', v_prob; end if;
    if nw ->> 'affiliate_url' is null then
      if pa.awin_merchant_id is not null then
        nw := nw || jsonb_build_object('affiliate_url', public.awin_tracked_url(pa.awin_merchant_id, v_pslug, nw ->> 'url'));
      else
        v_warn := v_warn || (pa.name || ' has no Awin merchant id, so no tracked link is built: the new link sends people to the plain URL and earns no commission.');
      end if;
    else
      v_prob := public.tracked_link_problem(nw ->> 'affiliate_url', pa.slug, pa.awin_merchant_id);
      if v_prob is not null then raise exception 'update_variant_links: new % link: %.', pa.name, v_prob; end if;
    end if;
    select al.id into v_dup from public.affiliate_links al
     where al.variant_id = v.id and al.partner_id = pa.id and al.url = nw ->> 'url' and al.retired_at is null limit 1;
    if v_dup is not null then
      raise exception 'update_variant_links: % already has a live % link to that URL. Change that link instead of adding a second.', v_desc, pa.name;
    end if;

    insert into public.affiliate_links (variant_id, partner_id, url, affiliate_url, notes, op_mpn, op_gtin, op_merchant_product_id)
    values (v.id, pa.id, nw ->> 'url', nw ->> 'affiliate_url', nw ->> 'notes', nw ->> 'op_mpn', nw ->> 'op_gtin', nw ->> 'op_merchant_product_id')
    returning id into v_id;

    v_subject := pa.name || ' · ' || (nw ->> 'url');
    nw := jsonb_set(nw, '{partner_slug}', to_jsonb(pa.slug));
    select coalesce(jsonb_agg(jsonb_build_object('link_id', v_id, 'action', 'add', 'field', f, 'label', c_labels ->> f,
             'from', null, 'to', nw ->> f,
             'text', 'New link · ' || (c_labels ->> f) || ': ' || public.link_change_text(f, nw ->> f)
                     || case when f = 'affiliate_url' and op ->> 'affiliate_url' is null then ' (built)' else '' end) order by o), '[]'::jsonb)
      into v_ch
      from unnest(c_fields) with ordinality u(f, o) where nw ->> f is not null;
    v_all := v_all || v_ch;
    v_ops := v_ops || jsonb_build_object('action', 'add', 'link_id', v_id, 'subject', v_subject, 'changes', v_ch);
    perform public.log_variant_change('link_add', v.id, jsonb_build_object('link_id', v_id, 'subject', v_subject, 'changes', v_ch));
  end loop;

  -- --------------------------------------------------------------- change
  for op in select value from jsonb_array_elements(coalesce(p_changes -> 'change', '[]'::jsonb)) loop
    if jsonb_typeof(op -> 'id') is distinct from 'string' or (op ->> 'id') !~* c_uuid then
      raise exception 'update_variant_links: each link to change needs its id.';
    end if;
    select al.*, p.slug as partner_slug, p.name as partner_name into l
      from public.affiliate_links al left join public.partners p on p.id = al.partner_id
     where al.id = (op ->> 'id')::uuid for update of al;
    if not found then
      raise exception 'update_variant_links: % has no retailer link %.', v_desc, op ->> 'id' using errcode = 'foreign_key_violation';
    end if;
    if l.variant_id <> v.id then
      raise exception 'update_variant_links: % has no retailer link %.', v_desc, op ->> 'id' using errcode = 'foreign_key_violation';
    end if;
    v_prefix := coalesce(l.partner_name, 'Retailer') || ' link';
    if l.retired_at is not null then
      raise exception 'update_variant_links: the % to % is retired (since %): Restore it first, then change it.',
        v_prefix, l.url, to_char(l.retired_at at time zone 'UTC', 'YYYY-MM-DD');
    end if;
    cur := jsonb_build_object('partner_slug', l.partner_slug, 'url', l.url, 'affiliate_url', l.affiliate_url, 'notes', l.notes,
             'op_mpn', l.op_mpn, 'op_gtin', l.op_gtin, 'op_merchant_product_id', l.op_merchant_product_id);
    sent := public.link_fields_clean(op);
    if sent = '{}'::jsonb then
      raise exception 'update_variant_links: nothing to change on the % to %: send the fields that change.', v_prefix, l.url;
    end if;
    nw := cur || sent;
    if nw ->> 'partner_slug' is null then
      raise exception 'update_variant_links: a link needs a retailer: it cannot be cleared. To take the link away, retire it.';
    end if;
    if nw ->> 'url' is null then
      raise exception 'update_variant_links: a link needs its retailer URL: it cannot be cleared. To take the link away, retire it.';
    end if;
    select p.id, p.slug, p.name, p.awin_merchant_id into pa from public.partners p where p.slug = nw ->> 'partner_slug';
    if not found then
      raise exception 'update_variant_links: there is no retailer "%". Choose one from the list.', nw ->> 'partner_slug' using errcode = 'foreign_key_violation';
    end if;
    if sent ? 'url' then
      v_prob := public.link_url_problem('The retailer URL', nw ->> 'url');
      if v_prob is not null then raise exception 'update_variant_links: %.', v_prob; end if;
    end if;
    v_moved := (nw ->> 'partner_slug') is distinct from (cur ->> 'partner_slug') or (nw ->> 'url') is distinct from (cur ->> 'url');
    -- the tracked link follows the retailer and the URL: rebuilt when either
    -- moves and no tracked link is sent, or when it is sent blank
    v_rebuild := (sent ? 'affiliate_url' and sent ->> 'affiliate_url' is null) or (not (sent ? 'affiliate_url') and v_moved);
    if v_rebuild then
      if pa.awin_merchant_id is not null then
        nw := nw || jsonb_build_object('affiliate_url', public.awin_tracked_url(pa.awin_merchant_id, v_pslug, nw ->> 'url'));
      else
        nw := nw || jsonb_build_object('affiliate_url', null);
        if cur ->> 'affiliate_url' is not null then
          v_warn := v_warn || ('Tracked link cleared: ' || pa.name || ' has no Awin merchant id, so this link sends people to the plain URL and earns no commission.');
        end if;
      end if;
    elsif sent ? 'affiliate_url' then
      v_prob := public.tracked_link_problem(nw ->> 'affiliate_url', pa.slug, pa.awin_merchant_id);
      if v_prob is not null then raise exception 'update_variant_links: % to %: %.', v_prefix, l.url, v_prob; end if;
    end if;

    select coalesce(jsonb_agg(jsonb_build_object('link_id', l.id, 'action', 'change', 'field', f, 'label', c_labels ->> f,
             'from', cur -> f, 'to', nw -> f,
             'text', v_prefix || ' · ' || (c_labels ->> f) || ': ' || public.link_change_text(f, cur ->> f) || ' → ' || public.link_change_text(f, nw ->> f)
                     || case when f = 'affiliate_url' and v_rebuild and nw ->> f is not null then ' (rebuilt)' else '' end) order by o), '[]'::jsonb)
      into v_ch
      from unnest(c_fields) with ordinality u(f, o) where (nw ->> f) is distinct from (cur ->> f);
    if jsonb_array_length(v_ch) = 0 then
      raise exception 'update_variant_links: nothing to change on the % to %: every value sent is the one already saved.', v_prefix, l.url;
    end if;
    if v_moved then
      select al.id into v_dup from public.affiliate_links al
       where al.variant_id = v.id and al.partner_id = pa.id and al.url = nw ->> 'url' and al.retired_at is null and al.id <> l.id limit 1;
      if v_dup is not null then
        raise exception 'update_variant_links: % already has a live % link to that URL. Retire this one instead of making a second.', v_desc, pa.name;
      end if;
      if exists (select 1 from unnest(c_pins) c where cur ->> c is not null and not (sent ? c)) then
        v_warn := v_warn || (v_prefix || ': the sync pins stay (' ||
          array_to_string(array(select (c_labels ->> c) || ' ' || (cur ->> c) from unnest(c_pins) c where cur ->> c is not null and not (sent ? c)), ', ') ||
          '). The nightly sync matches this link by them, not by its URL: if the new retailer or URL is a different product, clear them so the next sync matches it afresh. Price and stock are the sync''s and stay as they are until then.');
      end if;
    end if;

    update public.affiliate_links set
      partner_id = pa.id, url = nw ->> 'url', affiliate_url = nw ->> 'affiliate_url', notes = nw ->> 'notes',
      op_mpn = nw ->> 'op_mpn', op_gtin = nw ->> 'op_gtin', op_merchant_product_id = nw ->> 'op_merchant_product_id'
    where id = l.id;

    v_subject := pa.name || ' · ' || (nw ->> 'url');
    v_all := v_all || v_ch;
    v_ops := v_ops || jsonb_build_object('action', 'change', 'link_id', l.id, 'subject', v_subject, 'changes', v_ch);
    perform public.log_variant_change('link_edit', v.id, jsonb_build_object('link_id', l.id, 'subject', v_subject, 'changes', v_ch));
  end loop;

  -- ------------------------------------------------------ retire, restore
  for k, op in select 'retire', value from jsonb_array_elements(coalesce(p_changes -> 'retire', '[]'::jsonb))
               union all select 'restore', value from jsonb_array_elements(coalesce(p_changes -> 'restore', '[]'::jsonb)) loop
    if jsonb_typeof(op) is distinct from 'string' or (op #>> '{}') !~* c_uuid then
      raise exception 'update_variant_links: each link to % is named by its id.', k;
    end if;
    select al.*, p.slug as partner_slug, p.name as partner_name into l
      from public.affiliate_links al left join public.partners p on p.id = al.partner_id
     where al.id = (op #>> '{}')::uuid for update of al;
    if not found then
      raise exception 'update_variant_links: % has no retailer link %.', v_desc, op #>> '{}' using errcode = 'foreign_key_violation';
    end if;
    if l.variant_id <> v.id then
      raise exception 'update_variant_links: % has no retailer link %.', v_desc, op #>> '{}' using errcode = 'foreign_key_violation';
    end if;
    v_subject := coalesce(l.partner_name, 'Retailer') || ' · ' || l.url;
    if k = 'retire' then
      if l.retired_at is not null then
        raise exception 'update_variant_links: the % link to % is already retired (since %).',
          coalesce(l.partner_name, 'retailer'), l.url, to_char(l.retired_at at time zone 'UTC', 'YYYY-MM-DD');
      end if;
      update public.affiliate_links set retired_at = now() where id = l.id;
      select count(*) into v_live from public.affiliate_links al where al.variant_id = v.id and al.retired_at is null;
      if v_live = 0 then
        v_warn := v_warn || (v_desc || ' has no other live retailer link: its buy button falls back to the maker''s own store.');
      end if;
      v_ch := jsonb_build_array(jsonb_build_object('link_id', l.id, 'action', 'retire',
                'text', 'Retire the ' || v_subject || ' link: it leaves every buy box, and /go/ answers "no longer available".'));
      perform public.log_variant_change('link_retire', v.id, jsonb_build_object('link_id', l.id, 'subject', v_subject, 'changes', '[]'::jsonb));
    else
      if l.retired_at is null then
        raise exception 'update_variant_links: the % link to % is not retired.', coalesce(l.partner_name, 'retailer'), l.url;
      end if;
      select al.id into v_dup from public.affiliate_links al
       where al.variant_id = v.id and al.partner_id is not distinct from l.partner_id and al.url = l.url and al.retired_at is null limit 1;
      if v_dup is not null then
        raise exception 'update_variant_links: % already has a live % link to that URL, so this one stays retired.', v_desc, coalesce(l.partner_name, 'retailer');
      end if;
      update public.affiliate_links set retired_at = null where id = l.id;
      if l.last_checked is null or l.last_checked < current_date - 7 then
        v_warn := v_warn || ('The restored ' || v_subject || ' link shows "Check price" until the nightly sync confirms its price.');
      end if;
      v_ch := jsonb_build_array(jsonb_build_object('link_id', l.id, 'action', 'restore',
                'text', 'Restore the ' || v_subject || ' link: it is a buy button again.'));
      perform public.log_variant_change('link_restore', v.id, jsonb_build_object('link_id', l.id, 'subject', v_subject, 'changes', '[]'::jsonb));
    end if;
    v_all := v_all || v_ch;
    v_ops := v_ops || jsonb_build_object('action', k, 'link_id', l.id, 'subject', v_subject, 'changes', v_ch);
  end loop;

  select jsonb_object_agg(a, n) into v_count from (
    select o ->> 'action' a, count(*) n from jsonb_array_elements(v_ops) o group by 1) x;
  v_result := jsonb_build_object(
    'variant_id', v.id, 'product_id', v.product_id,
    'ops', v_ops, 'changes', v_all, 'warnings', to_jsonb(v_warn),
    'message', 'Retailer links of ' || v_desc || ': ' || array_to_string(array(
        select n || ' ' || case a when 'add' then 'added' when 'change' then 'changed' when 'retire' then 'retired' else 'restored' end
          from jsonb_each_text(v_count) e(a, n) order by array_position(c_ops, a)), ', ') || '.');

  if p_dry_run then
    raise exception 'update_variant_links: dry run, nothing was written' using errcode = 'P0DRY', detail = v_result::text;
  end if;
  return v_result;
end;
$$;
alter function public.update_variant_links(uuid, jsonb, boolean) owner to postgres;
revoke all on function public.update_variant_links(uuid, jsonb, boolean) from public, anon;
grant execute on function public.update_variant_links(uuid, jsonb, boolean) to authenticated, service_role;

-- ------------------------------------------- History: link entries by link
-- part_history() (20261215090000) with link entries as kind 'link': their
-- link_id and subject come from detail, so Revert sends the entry's old
-- values back through update_variant_links() on the right link. Same
-- signature, guard, grants and order.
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
    select jsonb_agg(h order by h ->> 'at' desc, (h ->> 'id')::bigint desc) from (
      select jsonb_build_object('id', pc.id, 'at', pc.changed_at, 'kind', 'part', 'action', pc.action, 'subject', pc.product_name,
               'changes', coalesce(pc.detail -> 'changes', '[]'::jsonb),
               'who', coalesce((select pr.username from public.profiles pr where pr.id = pc.changed_by_user), pc.changed_by_role)) h
        from public.product_changes pc where pc.product_id = p_product_id
      union all
      select jsonb_build_object('id', vc.id, 'at', vc.changed_at,
               'kind', case when vc.action like 'link\_%' then 'link' else 'variant' end, 'action', vc.action,
               'subject', case when vc.action like 'link\_%' then vc.detail ->> 'subject' else coalesce(vc.variant_label, vc.variant_slug) end,
               'variant_subject', coalesce(vc.variant_label, vc.variant_slug),
               'variant_id', vc.variant_id, 'variant_slug', vc.variant_slug,
               'link_id', vc.detail ->> 'link_id',
               'changes', coalesce(vc.detail -> 'changes', '[]'::jsonb),
               'who', coalesce((select pr.username from public.profiles pr where pr.id = vc.changed_by_user), vc.changed_by_role))
        from public.variant_changes vc where vc.product_slug = v_slug
    ) q(h)), '[]'::jsonb);
end;
$$;
