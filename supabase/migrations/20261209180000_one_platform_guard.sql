-- One platform per part, except optics and lights (Alex, 2026-12-08).
--
-- P365 and P320 parts never combine (20261209120000_platform_isolation.sql).
-- The fit views keep slides, barrels and grips on one platform by their own
-- platform columns, but a compensator has none: v_comp_barrel_fit judges it
-- by product_platforms, so a comp listed on BOTH platforms would match
-- barrels on both. Nothing refused that: create_product() limited only
-- slides and barrels to one platform. Measured 2026-12-08: no product is on
-- more than one platform, so this closes the door before anything walks in.
--
-- Two writers, two guards:
--   1. create_product(): every category but optic and light names exactly
--      one platform, refused in words. The function below is the live
--      definition (pg_get_functiondef, 2026-12-08, = 20261117030000) with
--      that one check widened; nothing else in it changes.
--   2. enforce_one_platform(): a DEFERRED constraint trigger on
--      product_platforms (insert/update) and on products (a category
--      change), for every other writer. Deferred so a script can swap a
--      part's platform (delete + insert, either order) in one transaction.

do $$
declare v_bad text;
begin
  select string_agg(p.slug || ' (' || p.category || ')', ', ') into v_bad
    from public.products p
   where p.category::text not in ('optic', 'light')
     and (select count(*) from public.product_platforms pp where pp.product_id = p.id) > 1;
  if v_bad is not null then
    raise exception 'one-platform guard: these parts are already on more than one platform: %', v_bad;
  end if;
end $$;

CREATE OR REPLACE FUNCTION public.create_product(p_product jsonb, p_variants jsonb, p_specs jsonb DEFAULT NULL::jsonb, p_fits jsonb DEFAULT NULL::jsonb, p_build_id uuid DEFAULT NULL::uuid, p_part_index integer DEFAULT NULL::integer, p_dry_run boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c_awin_affid   constant text   := '2959345';   -- Gunforma's Awin publisher id; public, it is in every live link
  c_product_keys constant text[] := array['brand','name','category','platforms','slug','url','description','family','material','material_family','fitment_notes','build_warning','build_notes','weight_oz','fitment_confidence','internal_notes','part_type','restricted_states'];
  c_variant_keys constant text[] := array['color','finish','sku','upc','msrp','image_url','gallery','variant_label','optic_cut','handedness','notes','is_default','manual_safety_variant','reticle','reticle_color','battery_type','mount_system','bundle','clamp_style','clamp_rail_type','clamp','partner_slug','url','affiliate_url','links','use_in_build'];
  c_link_keys    constant text[] := array['partner_slug','url','affiliate_url','op_mpn','op_gtin','op_merchant_product_id','notes'];
  -- the 50 states and DC, as USPS writes them: what products.restricted_states
  -- may hold (the table's products_restricted_states_codes CHECK is the same list)
  c_state_codes  constant text[] := array['AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT','VT','VA','WA','WV','WI','WY'];
  p jsonb; s jsonb; f jsonb; v jsonb; l jsonb; r jsonb; v_result jsonb; v_status jsonb;
  v_category public.product_category; v_want public.product_category; v_platforms text[];
  v_platform_id uuid; v_platform_name text; v_kind text; v_len numeric; v_lengths text;
  v_brand_id uuid; v_brand_name text; v_brand_created boolean := false;
  v_product_id uuid; v_slug text; v_name text; v_confidence public.fitment_confidence;
  v_i int := 0; v_bad text; v_n int; v_key text;
  v_variant_id uuid; v_build_variant uuid; v_links jsonb; v_partner_id uuid; v_other_id uuid;
  v_mid text; v_aff text; v_aff_mid text;
  v_axes text; v_vslug text; v_vbase text; v_part jsonb;
  v_tbl regclass; v_rule_fields text[]; v_collist text; v_has_specs boolean := false;
  v_warn text[] := '{}';
  v_vr jsonb;
  v_allowed text;
  v_states text[];
  v_lock_barrel uuid; v_lock_source text;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'create_product: admin or service_role only' using errcode = '42501';
  end if;
  if p_product is null or jsonb_typeof(p_product) <> 'object' then
    raise exception 'create_product: p_product must be an object';
  end if;
  p := public.jsonb_strip_blank(p_product);
  if p ? 'installation_difficulty' or p ? 'best_for' then
    raise exception 'create_product: installation_difficulty and best_for are no longer entered. Existing values stay where they are; leave these out.';
  end if;
  select string_agg(k, ', ') into v_bad from jsonb_object_keys(p) k where k <> all (c_product_keys);
  if v_bad is not null then raise exception 'create_product: unknown product field(s): %', v_bad; end if;
  v_name := btrim(coalesce(p->>'name', ''));
  if btrim(coalesce(p->>'brand', '')) = '' or v_name = '' then
    raise exception 'create_product: brand and name are required';
  end if;
  if p->>'category' is null then raise exception 'create_product: category is required'; end if;
  v_category := (p->>'category')::public.product_category;
  v_confidence := coalesce((p->>'fitment_confidence')::public.fitment_confidence, 'unverified');

  -- Other Parts: what the part is, in two or three words, is its one extra
  -- fact (products.part_type). Only that category carries one; the table
  -- rule products_part_type_other says the same, and this says it in words.
  if v_category::text = 'other' and coalesce(btrim(p->>'part_type'), '') = '' then
    raise exception 'create_product: an Other Part needs a part type: two or three words saying what it is (e.g. "thumb ledge")';
  elsif v_category::text <> 'other' and p ? 'part_type' then
    raise exception 'create_product: a part type is only for Other Parts; a % is its own category', v_category;
  end if;

  -- Capacity-restricted states: the two-letter codes of states this part
  -- cannot ship to, on any category (a 20-round magazine today). Upper-cased
  -- and de-duplicated; anything that is not one of the 50 states or DC is
  -- refused by name. An empty list is no restriction at all (NULL).
  if p ? 'restricted_states' then
    if jsonb_typeof(p->'restricted_states') <> 'array' then
      raise exception 'create_product: restricted_states must be a list of two-letter US state codes, e.g. ["CA", "NY"]';
    end if;
    v_states := array(select distinct upper(btrim(x)) from jsonb_array_elements_text(p->'restricted_states') x
                       where btrim(x) <> '' order by 1);
    select string_agg(x, ', ' order by x) into v_bad from unnest(v_states) x where x <> all (c_state_codes);
    if v_bad is not null then
      raise exception 'create_product: restricted_states: % is not a US state. Use the two-letter postal codes (CA, NY, …), or DC.', v_bad;
    end if;
    if cardinality(v_states) = 0 then v_states := null; end if;
  end if;

  -- ── platform: explicit, never defaulted ───────────────────────────────────
  if jsonb_typeof(p->'platforms') is distinct from 'array' or jsonb_array_length(p->'platforms') = 0 then
    raise exception 'create_product: send at least one platform (e.g. "platforms": ["p365"]). Nothing defaults: without one the part never appears in the builder.';
  end if;
  v_platforms := array(select distinct x from jsonb_array_elements_text(p->'platforms') x order by x);
  select string_agg(x, ', ') into v_bad from unnest(v_platforms) x where not exists (select 1 from public.platforms pl where pl.slug = x);
  if v_bad is not null then
    raise exception 'create_product: unknown platform(s): %. Known: %', v_bad,
      (select string_agg(slug, ', ' order by slug) from public.platforms) using errcode = 'foreign_key_violation';
  end if;
  -- One platform per part (Alex, 2026-12-08): only optics (by cut ->
  -- footprint) and lights (by rail) cross platforms. Was slide/barrel only;
  -- a comp or grip on two platforms matched parts on both.
  if v_category not in ('optic', 'light') and cardinality(v_platforms) <> 1 then
    raise exception 'create_product: a % belongs to one platform; only optics and lights cross. This one names %: %. Send one.',
      v_category, cardinality(v_platforms), array_to_string(v_platforms, ', ')
      using errcode = 'check_violation';
  end if;
  select string_agg(pl.name, ', ' order by pl.name) into v_bad from public.platforms pl
   where pl.slug = any (v_platforms) and not pl.is_live;
  if v_bad is not null then
    v_warn := v_warn || ('Not live yet: ' || v_bad || '. The part is saved and appears when the platform launches.');
  end if;

  if p->>'url' is null then
    raise exception 'create_product: the source URL (the product page the data came from) is required';
  end if;
  if p_variants is null or jsonb_typeof(p_variants) <> 'array' or jsonb_array_length(p_variants) = 0 then
    raise exception 'create_product: at least one variant is required';
  end if;
  if (p_build_id is null) <> (p_part_index is null) or p_part_index < 0 then
    raise exception 'create_product: p_build_id and p_part_index must be supplied together';
  end if;

  select m.id, m.name into v_brand_id, v_brand_name from public.manufacturers m
   where lower(m.name) = lower(btrim(p->>'brand')) or m.slug = public.slugify(p->>'brand')
   order by m.created_at limit 1;
  if v_brand_id is null then
    insert into public.manufacturers (slug, name) values (public.slugify(p->>'brand'), btrim(p->>'brand'))
    returning id, name into v_brand_id, v_brand_name;
    v_brand_created := true;
  end if;

  -- The slug is the product's URL for good. Brand is prefixed unless the name
  -- already starts with it. Pass "slug" to choose it by hand.
  v_slug := coalesce(nullif(btrim(p->>'slug'), ''),
    public.slugify(case when left(lower(v_name), length(v_brand_name)) = lower(v_brand_name)
                        then v_name else v_brand_name || ' ' || v_name end));
  if exists (select 1 from public.products where slug = v_slug) then
    raise exception 'create_product: a product with slug "%" already exists. To add a colour or option to it, use create_variant.', v_slug using errcode = 'unique_violation';
  end if;
  if exists (select 1 from public.products where brand_id = v_brand_id and lower(name) = lower(v_name)) then
    raise exception 'create_product: % already has a product named "%". To add a colour or option to it, use create_variant.', v_brand_name, v_name using errcode = 'unique_violation';
  end if;

  insert into public.products (slug, category, brand_id, name, family, url, description, material, material_family,
                               fitment_notes, build_warning, build_notes, weight_oz, fitment_confidence, part_type, restricted_states)
  values (v_slug, v_category, v_brand_id, v_name, p->>'family', p->>'url', p->>'description', p->>'material', p->>'material_family',
          p->>'fitment_notes', p->>'build_warning', p->>'build_notes', (p->>'weight_oz')::numeric, 'unverified', btrim(p->>'part_type'), v_states)
  returning id into v_product_id;
  -- fitment_confidence is set at the end, once the part is known to be approved

  if p ? 'internal_notes' then
    insert into public.product_internal (product_id, internal_notes) values (v_product_id, p->>'internal_notes');
  end if;

  insert into public.product_platforms (product_id, platform_id)
  select v_product_id, pl.id from public.platforms pl where pl.slug = any (v_platforms);

  -- ── spec sheet ────────────────────────────────────────────────────────────
  -- Accepted keys are the category's spec_field_rules fields and nothing else.
  -- Only supplied keys are named in the INSERT, so column defaults survive.
  s := public.jsonb_strip_blank(p_specs);
  v_tbl := to_regclass('public.' || quote_ident(v_category::text || '_specs'));
  v_rule_fields := array(select fr.field from public.spec_field_rules fr where fr.category = v_category order by fr.sort_order);
  if s <> '{}'::jsonb then
    if v_tbl is null then raise exception 'create_product: a % has no spec sheet; leave p_specs out', v_category; end if;
    select string_agg(k, ', ') into v_bad from jsonb_object_keys(s) k where k <> all (v_rule_fields);
    if v_bad is not null then
      raise exception 'create_product: spec sheet: no rule for field(s): %. Fields for a %: %', v_bad, v_category, array_to_string(v_rule_fields, ', ');
    end if;

    -- a sight's three fixed lists. Checked here so an admin reads the
    -- allowed values, not the name of a sight_specs CHECK constraint. The
    -- same lists are those CHECKs (supabase/add_categories.sql) and
    -- SIGHT_CHOICES in gunforma-admin-part.html; change all three together.
    if v_category::text = 'sight' then
      foreach v_key in array array['sight_position', 'height', 'sight_type'] loop
        v_allowed := case v_key when 'sight_position' then 'front, rear, set'
                                when 'height'         then 'standard, suppressor'
                                else                       'night, fiber, night-fiber, plain' end;
        if s ? v_key and not (s->>v_key = any (string_to_array(v_allowed, ', '))) then
          raise exception 'create_product: a sight''s % must be one of: %. "%" is not one of them.',
            case v_key when 'sight_position' then 'position' when 'height' then 'height' else 'type' end,
            v_allowed, s->>v_key;
        end if;
      end loop;
    end if;

    -- a magazine's style is one of three, and its capacity is a count of
    -- rounds. Both refused here in words; the style list is also
    -- magazine_specs' CHECK and MAG_CHOICES in gunforma-admin-part.html.
    -- Compared as text so nothing here casts 'magazine' to the enum.
    if v_category::text = 'magazine' then
      if s ? 'mag_style' and not (s->>'mag_style' = any (array['Flush', 'Finger Extension', 'Extended'])) then
        raise exception 'create_product: a magazine''s style must be one of: Flush, Finger Extension, Extended. "%" is not one of them.', s->>'mag_style';
      end if;
      if s ? 'capacity' and not ((s->>'capacity') ~ '^[1-9][0-9]*$') then
        raise exception 'create_product: a magazine''s capacity is a whole number of rounds, as the maker states it ("17"). "%" is not one.', s->>'capacity';
      end if;
    end if;

    -- platform: the product's one platform. A disagreeing key is refused.
    if 'platform' = any (v_rule_fields) then
      if s ? 'platform' and s->>'platform' <> v_platforms[1] then
        raise exception 'create_product: spec sheet platform "%" disagrees with the product''s platform "%"', s->>'platform', v_platforms[1];
      end if;
      select pl.id, pl.name into v_platform_id, v_platform_name from public.platforms pl where pl.slug = v_platforms[1];
      s := (s - 'platform') || jsonb_build_object('platform_id', v_platform_id);
    end if;
    if s ? 'footprint' then
      select fp.id into v_other_id from public.footprints fp where fp.slug = s->>'footprint';
      if v_other_id is null then
        raise exception 'create_product: spec sheet: no footprint "%". Known: %', s->>'footprint',
          (select string_agg(slug, ', ' order by slug) from public.footprints);
      end if;
      s := (s - 'footprint') || jsonb_build_object('footprint_id', v_other_id);
    end if;

    -- material is one fact held in two places
    foreach v_key in array array['housing_material', 'material', 'guide_rod_material'] loop
      if v_key = any (v_rule_fields) then
        if s ? v_key and p ? 'material' and lower(btrim(s->>v_key)) <> lower(btrim(p->>'material')) then
          raise exception 'create_product: material is one fact: the product says "%" but the spec sheet''s % says "%"', p->>'material', v_key, s->>v_key;
        elsif not s ? v_key and p ? 'material' then
          s := s || jsonb_build_object(v_key, p->>'material');
        elsif s ? v_key and not p ? 'material' then
          update public.products set material = s->>v_key where id = v_product_id;
        end if;
      end if;
    end loop;

    -- only-when fields whose condition holds must come with the sheet
    select string_agg(fr.field, ', ' order by fr.sort_order) into v_bad from public.spec_field_rules fr
     where fr.category = v_category and fr.requirement = 'required' and fr.only_when_field is not null
       and (s ->> fr.only_when_field) = any (fr.only_when_values)
       and coalesce(btrim(s ->> fr.field), '') = '';
    if v_bad is not null then
      raise exception 'create_product: the % spec sheet needs % (it applies here because of %)', v_category, v_bad,
        (select string_agg(distinct fr.only_when_field || ' = ' || (s ->> fr.only_when_field), ', ') from public.spec_field_rules fr
          where fr.category = v_category and fr.only_when_field is not null and fr.field = any (string_to_array(v_bad, ', ')));
    end if;

    -- slide / barrel length must be registered for that platform. Checked
    -- here so an admin reads a sentence, not the class trigger's raw text.
    if v_category in ('slide', 'barrel') then
      v_kind := v_category::text;
      v_len  := (s ->> (v_kind || '_length_in'))::numeric;
      if v_len is not null then
        if not exists (select 1 from public.platform_part_lengths ppl where ppl.platform_id = v_platform_id and ppl.part_kind = v_kind) then
          raise exception 'create_product: % % lengths are not registered yet. Add them to platform_part_lengths before adding a % for it.',
            v_platform_name, v_kind, v_kind;
        end if;
        if not exists (select 1 from public.platform_part_lengths ppl
                        where ppl.platform_id = v_platform_id and ppl.part_kind = v_kind and ppl.length_in = v_len) then
          select string_agg(ppl.length_in::text, ', ' order by ppl.length_in) into v_lengths from public.platform_part_lengths ppl
           where ppl.platform_id = v_platform_id and ppl.part_kind = v_kind;
          raise exception 'create_product: no % % is registered at % in. Registered % lengths: %.', v_platform_name, v_kind, v_len, v_kind, v_lengths;
        end if;
      end if;
    end if;

    -- a recoil spring fits one slide length. It has no platform rule of its
    -- own, so the length must be registered for one of the part's platforms.
    if v_category::text = 'recoil_spring' and s ? 'slide_length_in' then
      v_len := (s ->> 'slide_length_in')::numeric;
      if not exists (select 1 from public.platform_part_lengths ppl join public.platforms pl on pl.id = ppl.platform_id
                      where pl.slug = any (v_platforms) and ppl.part_kind = 'slide' and ppl.length_in = v_len) then
        select string_agg(distinct ppl.length_in::text, ', ' order by ppl.length_in::text) into v_lengths
          from public.platform_part_lengths ppl join public.platforms pl on pl.id = ppl.platform_id
         where pl.slug = any (v_platforms) and ppl.part_kind = 'slide';
        raise exception 'create_product: no slide length of % in is registered for %. Registered slide lengths: %.',
          v_len, array_to_string(v_platforms, ', '), coalesce(v_lengths, 'none');
      end if;
    end if;

    -- columns the table itself declares NOT NULL without a default
    select string_agg(a.attname::text, ', ') into v_bad from pg_catalog.pg_attribute a
     where a.attrelid = v_tbl and a.attnum > 0 and not a.attisdropped and a.attnotnull and not a.atthasdef
       and a.attname::text not in ('product_id', 'category') and not s ? (a.attname::text);
    if v_bad is not null then
      raise exception 'create_product: the % spec sheet needs: %', v_category, replace(replace(v_bad, 'footprint_id', 'footprint'), 'platform_id', 'platform');
    end if;

    s := s || jsonb_build_object('product_id', v_product_id, 'category', v_category);
    select string_agg(quote_ident(k), ', ') into v_collist from jsonb_object_keys(s) k;
    execute format('insert into %s (%s) select %s from jsonb_populate_record(null::%s, $1)', v_tbl, v_collist, v_collist, v_tbl) using s;
    v_has_specs := true;
  end if;

  -- ── variants ──────────────────────────────────────────────────────────────
  -- The loop lives in create_variants_for_product(), shared with
  -- add_variants(): one copy of how a variant object becomes a variant.
  v_vr := public.create_variants_for_product(v_product_id, v_slug, p_variants, 'create_product');
  v_build_variant := (v_vr->>'build_variant')::uuid;

  if exists (select 1 from public.product_variants pv where pv.product_id = v_product_id and pv.is_default
               and (pv.primary_image_url is null or pv.msrp is null)) then
    raise exception 'create_product: the default variant needs a photo and an MSRP';
  end if;

  -- ── fits-with rules ───────────────────────────────────────────────────────
  f := public.jsonb_strip_blank(p_fits);
  for v_key, r in select e.key, e.value from jsonb_each(f) e loop
    if not ((v_category = 'light'   and v_key = 'light_compatibility')
         or (v_category = 'optic'   and v_key = 'adapter_footprints')
         or (v_category = 'barrel'  and v_key = 'slides')
         or (v_category = 'slide'   and v_key = 'barrels')
         or (v_category = 'magwell' and v_key = 'frames')
         or (v_category::text = 'magazine' and v_key = 'frames')
         or (v_category = 'frame'   and v_key = 'magwells')) then
      raise exception 'create_product: fits-with rule "%" does not apply to a %. (light: light_compatibility; optic: adapter_footprints; barrel: slides; slide: barrels; magwell: frames; magazine: frames; frame: magwells)', v_key, v_category;
    end if;
    if jsonb_typeof(r) <> 'array' then raise exception 'create_product: fits-with rule "%" must be a list', v_key; end if;
    -- these four reference the <category>_specs row, not products
    if v_key in ('light_compatibility','adapter_footprints','slides','barrels') and not v_has_specs then
      raise exception 'create_product: fits-with rules for a % need its spec sheet filled in first', v_category;
    end if;
    for l in select value from jsonb_array_elements(r) loop
      if jsonb_typeof(l) = 'string' then l := jsonb_build_object('product', l #>> '{}'); end if;
      l := public.jsonb_strip_blank(l);
      if v_key = 'light_compatibility' then
        select string_agg(k, ', ') into v_bad from jsonb_object_keys(l) k
         where k <> all (array['rail_type','fitment_type','key_or_adapter','gun_make','gun','gun_model_text','confirmed','notes']);
        if v_bad is not null then raise exception 'create_product: light_compatibility: unknown field(s): %', v_bad; end if;
        v_other_id := null;
        if l ? 'gun' then
          select g.id into v_other_id from public.guns g where g.slug = l->>'gun';
          if v_other_id is null then raise exception 'create_product: light_compatibility: no gun "%"', l->>'gun'; end if;
        end if;
        insert into public.light_compatibility (light_product_id, rail_type, fitment_type, key_or_adapter, gun_make, gun_id, gun_model_text, confirmed, notes)
        values (v_product_id, l->>'rail_type', (l->>'fitment_type')::public.light_fitment_type, l->>'key_or_adapter', l->>'gun_make',
                v_other_id, l->>'gun_model_text', coalesce((l->>'confirmed')::boolean, false), l->>'notes');
      elsif v_key = 'adapter_footprints' then
        select string_agg(k, ', ') into v_bad from jsonb_object_keys(l) k where k <> all (array['footprint','plate_included','notes']);
        if v_bad is not null then raise exception 'create_product: adapter_footprints: unknown field(s): %', v_bad; end if;
        if not l ? 'plate_included' then raise exception 'create_product: adapter_footprints: say whether the plate is included'; end if;
        select fp.id into v_other_id from public.footprints fp where fp.slug = l->>'footprint';
        if v_other_id is null then raise exception 'create_product: adapter_footprints: no footprint "%"', l->>'footprint'; end if;
        insert into public.optic_adapter_footprints (optic_product_id, footprint_id, plate_included, notes)
        values (v_product_id, v_other_id, (l->>'plate_included')::boolean, l->>'notes');
      else
        select string_agg(k, ', ') into v_bad from jsonb_object_keys(l) k where k <> all (array['product','source','compatibility_note']);
        if v_bad is not null then raise exception 'create_product: %: unknown field(s): %', v_key, v_bad; end if;
        v_want := case v_key when 'slides' then 'slide' when 'barrels' then 'barrel' when 'frames' then 'frame' else 'magwell' end;
        select pr.id into v_other_id from public.products pr where pr.slug = l->>'product' and pr.category = v_want;
        if v_other_id is null then
          raise exception 'create_product: %: there is no % with slug "%"', v_key, v_want, l->>'product';
        end if;
        if v_key in ('slides','barrels') then
          -- A lock is a maker's claim, and a claim needs its source
          -- (fitment-data guard 5: every lock row has a non-null source).
          -- When the fit object does not say, the provenance defaults to
          -- the BARREL's own row — source from products.url, the page the
          -- data came from; compatibility_note from
          -- barrel_specs.requires_slide_text, the maker's wording — in
          -- both directions. An explicit value still wins, and a lock
          -- that would still have no source is refused in words rather
          -- than written NULL.
          v_lock_barrel := case when v_key = 'slides' then v_product_id else v_other_id end;
          v_lock_source := coalesce(nullif(btrim(l->>'source'), ''),
                                    (select nullif(btrim(pr.url), '') from public.products pr where pr.id = v_lock_barrel));
          if v_lock_source is null then
            raise exception 'create_product: %: a barrel/slide lock needs a source — give one in the fit object, or set the barrel''s url', v_key;
          end if;
          insert into public.barrel_slide_requirements (barrel_product_id, slide_product_id, source, compatibility_note)
          values (v_lock_barrel,
                  case when v_key = 'slides' then v_other_id else v_product_id end,
                  v_lock_source,
                  coalesce(nullif(btrim(l->>'compatibility_note'), ''),
                           (select nullif(btrim(bs.requires_slide_text), '') from public.barrel_specs bs where bs.product_id = v_lock_barrel)));
        elsif v_category::text = 'magazine' then
          -- a magazine's frames: its own table, the same shape as a magwell's
          insert into public.magazine_frame_requirements (magazine_product_id, frame_product_id, source, compatibility_note)
          values (v_product_id, v_other_id, coalesce(l->>'source', 'manufacturer'), l->>'compatibility_note');
        elsif l ? 'source' then
          insert into public.magwell_frame_requirements (magwell_product_id, frame_product_id, source, compatibility_note)
          values (case when v_key = 'frames' then v_product_id else v_other_id end,
                  case when v_key = 'frames' then v_other_id else v_product_id end,
                  l->>'source', l->>'compatibility_note');
        else
          insert into public.magwell_frame_requirements (magwell_product_id, frame_product_id, compatibility_note)
          values (case when v_key = 'frames' then v_product_id else v_other_id end,
                  case when v_key = 'frames' then v_other_id else v_product_id end,
                  l->>'compatibility_note');
        end if;
      end if;
    end loop;
  end loop;

  -- ── things the admin should know, but that do not block ───────────────────
  if v_category = 'slide' and not f ? 'barrels' then
    select string_agg(distinct pr.slug, ', ') into v_bad
      from public.barrel_slide_requirements b join public.products pr on pr.id = b.barrel_product_id;
    if v_bad is not null then
      v_warn := v_warn || ('These barrels only fit the slides listed for them, so they will show as NOT fitting this slide: ' || v_bad);
    end if;
  end if;
  if v_category = 'frame' and not f ? 'magwells' then
    select string_agg(distinct pr.slug, ', ') into v_bad
      from public.magwell_frame_requirements b join public.products pr on pr.id = b.magwell_product_id;
    if v_bad is not null then
      v_warn := v_warn || ('These magwells only fit the frames listed for them, so they will show as NOT fitting this frame: ' || v_bad);
    end if;
  end if;

  -- ── swap the build's pending custom part for this product ─────────────────
  -- variantSpecs is not written into the snapshot here: its formula lives in
  -- js/variant-label.js and _variant-label.mjs, and a third copy in SQL would
  -- drift. The build page reads the spec line from the live variant.
  if p_build_id is not null then
    select b.parts_snapshot -> p_part_index into v_part from public.builds b where b.id = p_build_id for update;
    if not found then raise exception 'create_product: no build %', p_build_id; end if;
    if v_part is null then raise exception 'create_product: build has no part at index %', p_part_index; end if;
    if (v_part->>'pending')::boolean is not true or v_part->>'refId' is not null then
      raise exception 'create_product: part % ("%") on that build is not a pending custom part', p_part_index, v_part->>'name';
    end if;
    if v_build_variant is null then
      select pv.id into v_build_variant from public.product_variants pv where pv.product_id = v_product_id and pv.is_default;
    end if;
    update public.builds b set parts_snapshot = jsonb_set(b.parts_snapshot, array[p_part_index::text],
        v_part
        || jsonb_strip_nulls(jsonb_build_object('name', v_name, 'brand', v_brand_name, 'refId', v_product_id,
             'imageUrl', pv.primary_image_url, 'variantId', pv.id, 'variantColor', pv.color,
             'variantLabel', pv.variant_label, 'variantFinish', pv.finish))
        || jsonb_build_object('pending', false)
        -- Other Parts (stored as `misc`) is the catch-all: a part typed there
        -- takes the product's own category, so it renders in its real section
        -- (the DMP recoil spring under Recoil Springs). Every other section
        -- keeps the category it was saved under.
        || case when v_part->>'category' = 'misc' then jsonb_build_object('category', v_category::text) else '{}'::jsonb end)
    from public.product_variants pv
    where b.id = p_build_id and pv.id = v_build_variant;
  end if;

  -- ── completeness, and the confidence it allows ────────────────────────────
  v_status := public.product_data_status(v_product_id);
  if v_confidence <> 'unverified' then
    if not (v_status->>'approved')::boolean then
      raise exception 'create_product: fitment confidence "%" needs an approved part. Still missing: %',
        v_confidence, (select string_agg(x, ', ') from jsonb_array_elements_text(v_status->'missing') x);
    end if;
    update public.products set fitment_confidence = v_confidence where id = v_product_id;
  end if;

  v_result := jsonb_build_object(
    'product_id', v_product_id, 'slug', v_slug, 'category', v_category,
    'brand', v_brand_name, 'brand_created', v_brand_created, 'build_relinked', p_build_id is not null,
    'has_spec_sheet', v_has_specs, 'fitment_confidence', v_confidence, 'warnings', to_jsonb(v_warn),
    'restricted_states', to_jsonb(v_states),
    'variants', (select jsonb_agg(jsonb_build_object('id', pv.id, 'slug', pv.slug, 'label', pv.variant_label, 'default', pv.is_default,
                    'photos', (select count(*) from public.variant_images vi where vi.variant_id = pv.id),
                    'links', (select count(*) from public.affiliate_links al where al.variant_id = pv.id),
                    -- one entry per retailer link: tracked_url is the link the buy
                    -- button will use, null when none was built (no commission)
                    'retailers', coalesce((select jsonb_agg(jsonb_build_object('partner', pa.slug, 'partner_name', pa.name,
                                     'url', al.url, 'tracked_url', al.affiliate_url) order by pa.slug, al.url)
                                   from public.affiliate_links al join public.partners pa on pa.id = al.partner_id
                                  where al.variant_id = pv.id), '[]'::jsonb))
                  order by pv.is_default desc, pv.slug)
                 from public.product_variants pv where pv.product_id = v_product_id))
    || v_status;

  if p_dry_run then
    raise exception 'create_product: dry run, nothing was written' using errcode = 'P0DRY', detail = v_result::text;
  end if;
  return v_result;
end;
$function$;

create or replace function public.enforce_one_platform()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_product uuid;
  v_category text;
  v_names text;
  v_n integer;
begin
  -- IF, not CASE: a CASE expression reads new.id on product_platforms too,
  -- and that record has no such field.
  if tg_table_name = 'products' then
    v_product := new.id;
  else
    v_product := new.product_id;
  end if;
  select p.category::text into v_category from public.products p where p.id = v_product;
  if v_category is null or v_category in ('optic', 'light') then
    return null;
  end if;
  select count(*), string_agg(pl.name, ', ' order by pl.name) into v_n, v_names
    from public.product_platforms pp join public.platforms pl on pl.id = pp.platform_id
   where pp.product_id = v_product;
  if v_n > 1 then
    raise exception 'A % belongs to one platform; only optics and lights cross. This one is listed on %.', v_category, v_names
      using errcode = 'check_violation';
  end if;
  return null;
end;
$$;
revoke all on function public.enforce_one_platform() from public, anon, authenticated;

drop trigger if exists product_platforms_one_platform on public.product_platforms;
create constraint trigger product_platforms_one_platform
  after insert or update on public.product_platforms
  deferrable initially deferred
  for each row execute function public.enforce_one_platform();

drop trigger if exists products_one_platform on public.products;
create constraint trigger products_one_platform
  after update of category on public.products
  deferrable initially deferred
  for each row execute function public.enforce_one_platform();
