-- Optic option labels: colour · dot · bundle, never the finish.
--
-- WHY. Every live optic option (173 on 2026-12-15) carried a stored
-- variant_label, 160 of them colour · finish ("Black · Anodized"), and
-- js/variant-label.js / _variant-label.mjs print a stored label verbatim — so
-- the Holosun 507C X3's Red, Green and Gold MRS options all read
-- "Black · Anodized" on the catalog panel, build pages, the picker and the
-- buy rows. The dot (reticle, reticle_color) was complete on all 173 rows.
-- This is a data fix plus the rule in the two writers; no page changes.
--
-- THE RULE (Alex, 2026-12-15), optics only:
--   colour · [dot colour + reticle] · [bundle]
--   - the body colour always, Black included ("Black · Red MRS");
--   - never the finish (only Anodized / Cerakote exist on optics, and the
--     colour already implies it);
--   - the dot colour is not repeated when the reticle already names it
--     ("Red Circle Dot" stays "Red Circle Dot");
--   - bundle 'NV' reads "Night Vision"; any other bundle as stored
--     ("Ronin"); none, nothing; blanks skipped, " · " between parts.
-- It lives ONCE, in public.optic_variant_label(). Every other category —
-- slides and barrels above all, where DLC / Nitride / TiN is a real buying
-- axis — keeps colour · finish exactly. The test is the CATEGORY, never
-- "has a reticle": iron sights carry reticle data and keep their hand-set
-- labels ("Yellow ring · Black rear (tritium)").
--
-- WHAT THIS FILE DOES
--   1. public.optic_variant_label(colour, dot colour, reticle, bundle).
--   2. _bak_optic_labels_20261215: id + old label of every row the backfill
--      changes, written before it (private: RLS on, every API grant revoked).
--   3. The backfill: live optic variants whose label is not the rule's. The
--      dry run on production read 173 live optic variants, 160 to change, 13
--      already the rule's (Romeo RS Compact / Pro), 0 blank, 0 duplicate
--      labels within any product. The update refuses (and rolls back) if it
--      would leave a duplicate label within a product or a blank one.
--   4. create_variant(): an optic with no label sent stores the rule's label
--      (it is not told the dot or the bundle, so: the colour), and
--   5. create_variants_for_product() — the loop create_product() and
--      add_variants() share, which writes the dot and the bundle right after
--      create_variant() — completes it with the dot and the bundle.
--   6. update_variant(): an optic's label follows a change to colour, dot
--      colour, reticle or bundle (not finish) when it is still exactly the
--      rule's label for the OLD values; a label typed by hand stays, with a
--      warning — the same idea as the colour · finish check, which every
--      other category keeps unchanged. A label sent blank is the rule's.
--
-- Retired optic variants are left as they are (they are shown nowhere).
-- Fresh database (check-migrations' replay): product_variants is empty, so
-- the backup table is created empty and the backfill matches nothing.
--
-- Rollback of the data: update public.product_variants v set variant_label =
-- b.variant_label from public._bak_optic_labels_20261215 b where b.id = v.id;
-- supabase/tests/optic-variant-labels.sql drives every path.

-- ------------------------------------------------------------- 1. the rule
create or replace function public.optic_variant_label(p_color text, p_reticle_color text, p_reticle text, p_bundle text)
returns text
language sql
immutable
set search_path to ''
as $$
  select nullif(concat_ws(' · ',
    nullif(btrim(p_color), ''),
    nullif(case
      -- the reticle already names the dot colour: say it once
      when nullif(btrim(p_reticle_color), '') is not null and nullif(btrim(p_reticle), '') is not null
           and strpos(lower(btrim(p_reticle)), lower(btrim(p_reticle_color))) > 0
        then btrim(p_reticle)
      else concat_ws(' ', nullif(btrim(p_reticle_color), ''), nullif(btrim(p_reticle), ''))
    end, ''),
    case when btrim(p_bundle) = 'NV' then 'Night Vision' else nullif(btrim(p_bundle), '') end), '')
$$;
alter function public.optic_variant_label(text, text, text, text) owner to postgres;
-- authenticated may call it: the add-a-part page asks it for an optic's
-- label preview (pure, reads nothing) instead of holding a JS copy
revoke all on function public.optic_variant_label(text, text, text, text) from public, anon;
grant execute on function public.optic_variant_label(text, text, text, text) to authenticated, service_role;
comment on function public.optic_variant_label(text, text, text, text) is
  'The one copy of the optic option label rule: colour · dot colour + reticle (dot colour once) · bundle (NV = Night Vision). Never the finish.';

-- ------------------------------------------------------------ 2. backup
create table public._bak_optic_labels_20261215 as
  select v.id, v.variant_label
    from public.product_variants v join public.products p on p.id = v.product_id
   where p.category = 'optic' and v.retired_at is null
     and v.variant_label is distinct from public.optic_variant_label(v.color, v.reticle_color, v.reticle, v.bundle);
alter table public._bak_optic_labels_20261215 add primary key (id);
alter table public._bak_optic_labels_20261215 enable row level security;
revoke all on table public._bak_optic_labels_20261215 from public, anon, authenticated;
comment on table public._bak_optic_labels_20261215 is
  'Optic variant labels before 20261215150000_optic_variant_labels.sql. Restore by joining on id. Drop once Alex is satisfied.';

-- ------------------------------------------------------------ 3. backfill
do $$
declare v_n int; v_dup text; v_blank int;
begin
  update public.product_variants v
     set variant_label = public.optic_variant_label(v.color, v.reticle_color, v.reticle, v.bundle)
    from public.products p
   where p.id = v.product_id and p.category = 'optic' and v.retired_at is null
     and v.variant_label is distinct from public.optic_variant_label(v.color, v.reticle_color, v.reticle, v.bundle);
  get diagnostics v_n = row_count;

  select count(*) into v_blank
    from public.product_variants v join public.products p on p.id = v.product_id
   where p.category = 'optic' and v.retired_at is null and coalesce(btrim(v.variant_label), '') = '';
  select string_agg(format('%s: "%s" ×%s', d.slug, d.variant_label, d.n), '; ') into v_dup
    from (select p.slug, v.variant_label, count(*) n
            from public.product_variants v join public.products p on p.id = v.product_id
           where p.category = 'optic' and v.retired_at is null
           group by 1, 2 having count(*) > 1) d;
  if v_blank > 0 or v_dup is not null then
    raise exception 'optic labels: the backfill would leave % blank label(s) and these duplicates within a product: %. Nothing was written.',
      v_blank, coalesce(v_dup, 'none');
  end if;
  raise notice 'optic labels: % live optic variant label(s) rewritten to the optic rule', v_n;
end;
$$;

-- --------------------------------------------------- 4. create_variant()
CREATE OR REPLACE FUNCTION "public"."create_variant"("p_product_slug" "text", "p_color" "text", "p_finish" "text" DEFAULT NULL::"text", "p_sku" "text" DEFAULT NULL::"text", "p_upc" "text" DEFAULT NULL::"text", "p_msrp" numeric DEFAULT NULL::numeric, "p_image_url" "text" DEFAULT NULL::"text", "p_partner_slug" "text" DEFAULT NULL::"text", "p_url" "text" DEFAULT NULL::"text", "p_affiliate_url" "text" DEFAULT NULL::"text", "p_street_price" numeric DEFAULT NULL::numeric, "p_in_stock" boolean DEFAULT NULL::boolean, "p_variant_label" "text" DEFAULT NULL::"text", "p_optic_cut" "text" DEFAULT NULL::"text", "p_handedness" "text" DEFAULT NULL::"text", "p_notes" "text" DEFAULT NULL::"text", "p_make_default" boolean DEFAULT NULL::boolean) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_product_id uuid; v_variant_id uuid; v_partner_id uuid;
  v_slug text; v_base_slug text; v_n int := 1; v_is_default boolean;
  v_category text;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'create_variant: admin or service_role only' using errcode = '42501';
  end if;
  select id, category::text into v_product_id, v_category from public.products where slug = p_product_slug;
  if v_product_id is null then
    raise exception 'create_variant: no product with slug "%"', p_product_slug using errcode = 'foreign_key_violation';
  end if;
  if p_color is null or btrim(p_color) = '' then
    raise exception 'create_variant: color is required';
  end if;
  if not exists (select 1 from public.colors c where c.color = p_color) then
    raise exception 'create_variant: "%" is not in public.colors. Add it there first (with a color_family) so the filter stays clean.',
      p_color using errcode = 'foreign_key_violation';
  end if;
  if (p_url is not null) <> (p_partner_slug is not null) then
    raise exception 'create_variant: p_url and p_partner_slug must be supplied together';
  end if;
  if p_partner_slug is not null then
    select id into v_partner_id from public.partners where slug = p_partner_slug;
    if v_partner_id is null then
      raise exception 'create_variant: no partner with slug "%"', p_partner_slug using errcode = 'foreign_key_violation';
    end if;
  end if;

  -- slug: <product-slug>-<color>[-<finish>], de-duped with -2, -3 ...
  v_base_slug := public.slugify(p_product_slug || '-' || p_color || coalesce('-' || p_finish, ''));
  v_slug := v_base_slug;
  while exists (select 1 from public.product_variants where slug = v_slug) loop
    v_n := v_n + 1; v_slug := v_base_slug || '-' || v_n;
  end loop;

  -- first variant of a product becomes the default
  v_is_default := coalesce(p_make_default,
    not exists (select 1 from public.product_variants where product_id = v_product_id and is_default));
  if v_is_default then
    update public.product_variants set is_default = false where product_id = v_product_id and is_default;
  end if;

  insert into public.product_variants
    (slug, product_id, color, finish, sku, upc, msrp, is_default, primary_image_url, variant_label, optic_cut, handedness, notes)
  values
    (v_slug, v_product_id, p_color, p_finish, p_sku, p_upc, p_msrp, v_is_default, p_image_url,
     -- an optic's label is the optic rule (optic_variant_label); this
     -- function is not told the dot or the bundle, so it stores the body
     -- colour and create_variants_for_product() completes it once it has
     -- written them. Every other category: colour · finish, as before.
     coalesce(p_variant_label, case when v_category = 'optic' then public.optic_variant_label(p_color, null, null, null)
                                    else p_color || coalesce(' · ' || p_finish, '') end), p_optic_cut, p_handedness, p_notes)
  returning id into v_variant_id;

  if p_image_url is not null then
    insert into public.variant_images (variant_id, url, position, alt_text)
    values (v_variant_id, p_image_url, 1,
            (select name from public.products where id = v_product_id) || ' — ' || p_color || coalesce(' ' || p_finish, ''));
  end if;

  -- price_history row is written by the existing record_price_change trigger
  if p_url is not null then
    insert into public.affiliate_links (variant_id, partner_id, url, affiliate_url, street_price, in_stock, last_checked)
    values (v_variant_id, v_partner_id, p_url, p_affiliate_url, p_street_price, p_in_stock,
            case when p_street_price is not null or p_in_stock is not null then current_date end);
  end if;

  return v_variant_id;
end;
$$;



-- ---------------------------------------- 5. create_variants_for_product()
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
      clamp_rail_type = v->>'clamp_rail_type', clamp = v->>'clamp',
      -- an optic with no label sent: the optic rule over the dot and the
      -- bundle just written (create_variant() could only store the colour)
      variant_label = case when v_category = 'optic' and v->>'variant_label' is null
                           then public.optic_variant_label(v->>'color', v->>'reticle_color', v->>'reticle', v->>'bundle')
                           else variant_label end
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

-- ---------------------------------------------------- 6. update_variant()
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
  v_old_auto text; v_new_auto text; v_label_moves boolean; v_twin uuid; v_old_default uuid; v_i int; v_n int; v_s text;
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
  -- the label follows a change to what it is built from only when it was
  -- never typed by hand. An optic's label is the optic rule
  -- (optic_variant_label: colour, dot, bundle — never the finish); every
  -- other category's is colour · finish.
  if v_cat = 'optic' then
    v_old_auto := public.optic_variant_label(cur ->> 'color', cur ->> 'reticle_color', cur ->> 'reticle', cur ->> 'bundle');
    v_new_auto := public.optic_variant_label(nw ->> 'color', nw ->> 'reticle_color', nw ->> 'reticle', nw ->> 'bundle');
    v_label_moves := (nw -> 'color') is distinct from (cur -> 'color') or (nw -> 'reticle_color') is distinct from (cur -> 'reticle_color')
                  or (nw -> 'reticle') is distinct from (cur -> 'reticle') or (nw -> 'bundle') is distinct from (cur -> 'bundle');
  else
    v_old_auto := (cur ->> 'color') || coalesce(' · ' || (cur ->> 'finish'), '');
    v_new_auto := (nw ->> 'color') || coalesce(' · ' || (nw ->> 'finish'), '');
    v_label_moves := (nw -> 'color') is distinct from (cur -> 'color') or (nw -> 'finish') is distinct from (cur -> 'finish');
  end if;
  if not (p_changes ? 'variant_label') and v_label_moves then
    if (cur ->> 'variant_label') is not distinct from v_old_auto then
      nw := jsonb_set(nw, '{variant_label}', to_jsonb(v_new_auto));
    else
      v_warn := v_warn || ('The label "' || coalesce(cur ->> 'variant_label', '') || '" was typed by hand, so it is unchanged. If it names the old '
        || case when v_cat = 'optic' then 'colour, dot or bundle' else 'colour or finish' end || ', change the label too.');
    end if;
  end if;
  if jsonb_typeof(nw -> 'variant_label') = 'null' then
    nw := jsonb_set(nw, '{variant_label}', to_jsonb(v_new_auto));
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
