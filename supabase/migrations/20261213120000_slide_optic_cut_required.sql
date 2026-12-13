-- A slide variant must name its optic cut (2026-12-13, Alex).
--
-- norsso-reptile-c-sub-compact-3-6-slide-p320 was saved on 2026-12-13 with
-- product_variants.optic_cut NULL — the add-a-part page offered a blank "—"
-- and nothing refused it. It was the one blank among the live slide variants.
-- The page now holds Check and Save until every slide row has a cut; this
-- makes the database refuse the same thing, because the page can be bypassed
-- (SQL, a script, the service role).
--
-- WHERE: create_variants_for_product(), pass 1 ("refuse before writing
-- anything"). It is the one variant loop both create_product() and
-- add_variants() call, so one check covers both and names the row:
--   create_product: variant 2 (Black): choose an optic cut, or 'none' if the
--   slide is not milled. A slide variant's optic_cut is required.
--
-- WHAT IT IS NOT:
--   - not a NOT NULL constraint. Other categories use (or may use) the column
--     as NULL, and no existing row is touched or re-validated;
--   - not for any other category: the check reads products.category and
--     acts on 'slide' only;
--   - not a change to the duplicate rule: variant_identity() still reads
--     'none' and NULL as the same (an old NULL row and a new 'none' row are
--     identical), unchanged below.
--   - not create_variant() (the older single-variant function, admin-guarded,
--     still granted to authenticated): it is a third direct path and is
--     logged, not changed here.
--
-- Everything else in the function body is byte-for-byte the live definition
-- (pg_get_functiondef, read 2026-12-13).

create or replace function public.create_variants_for_product(p_product_id uuid, p_product_slug text, p_variants jsonb, p_caller text)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
declare
  c_awin_affid   constant text   := '2959345';   -- Gunforma's Awin publisher id; public, it is in every live link
  c_variant_keys constant text[] := array['color','finish','sku','upc','msrp','image_url','gallery','variant_label','optic_cut','handedness','notes','is_default','manual_safety_variant','reticle','reticle_color','battery_type','mount_system','bundle','clamp_style','clamp_rail_type','clamp','partner_slug','url','affiliate_url','links','use_in_build'];
  c_link_keys    constant text[] := array['partner_slug','url','affiliate_url','op_mpn','op_gtin','op_merchant_product_id','notes'];
  v jsonb; l jsonb; v_i int := 0; v_j int; v_bad text;
  v_variant_id uuid; v_build_variant uuid; v_links jsonb; v_partner_id uuid;
  v_mid text; v_aff text; v_aff_mid text;
  v_axes text; v_vslug text; v_vbase text; v_n int;
  v_ids uuid[] := '{}'; v_new text[] := '{}'; v_ident text; v_match record;
  v_category text;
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
    -- a slide variant names its cut; 'none' (un-milled) is a choice, a blank
    -- (or whitespace, which jsonb_strip_blank keeps) is not
    if v_category = 'slide' and nullif(btrim(v->>'optic_cut'), '') is null then
      raise exception '%: variant % (%): choose an optic cut, or ''none'' if the slide is not milled. A slide variant''s optic_cut is required.',
        p_caller, v_i, coalesce(v->>'color', 'no colour')
        using errcode = 'not_null_violation';
    end if;
    v_ident := public.variant_identity(v->>'color', v->>'finish', v->>'optic_cut', v->>'handedness', (v->>'manual_safety_variant')::boolean,
                 v->>'reticle', v->>'reticle_color', v->>'battery_type', v->>'mount_system', v->>'bundle',
                 v->>'clamp', v->>'clamp_style', v->>'clamp_rail_type');
    select pv.slug, pv.variant_label into v_match from public.product_variants pv
     where pv.product_id = p_product_id and pv.retired_at is null
       and public.variant_identity(pv.color, pv.finish, pv.optic_cut, pv.handedness, pv.manual_safety_variant,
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

    v_variant_id := public.create_variant(
      p_product_slug => p_product_slug, p_color => v->>'color', p_finish => v->>'finish', p_sku => v->>'sku', p_upc => v->>'upc',
      p_msrp => (v->>'msrp')::numeric, p_image_url => v->>'image_url', p_variant_label => v->>'variant_label',
      p_optic_cut => v->>'optic_cut', p_handedness => v->>'handedness', p_notes => v->>'notes',
      p_make_default => case when (v->>'is_default')::boolean then true end);

    -- the options create_variant does not carry; when present they also go into the slug
    v_axes := concat_ws('-', nullif(v->>'optic_cut','none'), v->>'reticle_color', v->>'reticle', v->>'clamp', v->>'bundle',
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
      select pa.id, pa.awin_merchant_id into v_partner_id, v_mid from public.partners pa where pa.slug = l->>'partner_slug';
      if v_partner_id is null then
        raise exception '%: variant %: no partner with slug "%"', p_caller, v_i, l->>'partner_slug' using errcode = 'foreign_key_violation';
      end if;
      v_aff := l->>'affiliate_url';
      if v_mid is not null then
        if v_aff is null then
          v_aff := 'https://www.awin1.com/cread.php?awinmid=' || v_mid || '&awinaffid=' || c_awin_affid
                || '&clickref=' || public.url_encode('build-detail_' || p_product_slug)
                || '&ued=' || public.url_encode(l->>'url');
        elsif v_aff ~ 'awin1\.com' then
          v_aff_mid := coalesce(substring(v_aff from '[?&]awinmid=(\d+)'), substring(v_aff from '[?&]m=(\d+)'));
          if v_aff_mid is distinct from v_mid then
            raise exception '%: variant %: the tracked link carries Awin merchant % but partner "%" is merchant %', p_caller, v_i, coalesce(v_aff_mid,'(none)'), l->>'partner_slug', v_mid;
          end if;
        end if;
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

-- Ownership and grants are those of the function it replaces (CREATE OR
-- REPLACE keeps them); restated so a fresh database matches production.
alter function public.create_variants_for_product(uuid, text, jsonb, text) owner to postgres;
revoke all on function public.create_variants_for_product(uuid, text, jsonb, text) from public, anon, authenticated;
