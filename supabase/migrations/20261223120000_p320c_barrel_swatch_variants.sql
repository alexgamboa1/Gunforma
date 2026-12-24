-- Two P320 Compact/Carry barrel options with no photo (Alex, 2026-12-23).
--
--   true-precision-p320c-3-9-barrel                 Black · Nitride
--     SKU TP-P32CB-XBL, $179.99, OpticsPlanet, op_mpn TPP32CBXBL
--   grey-ghost-precision-p320c-3-9-threaded-barrel  Stainless Steel
--     SKU BARREL-P320-C-T-NC, $194.99, OpticsPlanet, op_mpn BARRELP320CTNC
--
-- Both get no_photo_ok = true: the colour swatch is their picture, and
-- product_data_status() lists the missing photo as optional, not missing.
--
-- add_variants() refuses a variant without a photo, so this calls the writer
-- it shares with create_product(), create_variants_for_product(). That keeps
-- every variant rule (colour and finish vocabulary, duplicates, slug) and
-- builds the tracked link itself through awin_tracked_url() for
-- awin-optics-planet. No tracked URL is typed here. Price, stock and
-- last_checked stay empty: the nightly sync owns them.
--
-- A product that is not in the catalog is skipped with a NOTICE, so an empty
-- database (check-migrations) replays this file and does nothing. Both were
-- added to production on 2026-12-23. The file still refuses, and writes
-- nothing, when a product is discontinued, when either SKU already exists, or
-- when the new photo-less variant would become the part's default.
do $$
declare
  c_rows constant jsonb := '[
    {"product": "true-precision-p320c-3-9-barrel",
     "variant": {"color": "Black", "finish": "Nitride", "variant_label": "Black · Nitride",
                 "sku": "TP-P32CB-XBL", "msrp": 179.99,
                 "links": [{"partner_slug": "awin-optics-planet", "op_mpn": "TPP32CBXBL",
                            "url": "https://www.opticsplanet.com/true-precision-sig-sauer-p320-compact-carry-non-threaded-barrel.html"}]}},
    {"product": "grey-ghost-precision-p320c-3-9-threaded-barrel",
     "variant": {"color": "Stainless Steel", "variant_label": "Stainless Steel",
                 "sku": "BARREL-P320-C-T-NC", "msrp": 194.99,
                 "links": [{"partner_slug": "awin-optics-planet", "op_mpn": "BARRELP320CTNC",
                            "url": "https://www.opticsplanet.com/grey-ghost-precision-p320-compact-threaded-pistol-barrel.html"}]}}
  ]';
  r jsonb; v_product record; v_result jsonb; v_id uuid; v record;
begin
  for r in select value from jsonb_array_elements(c_rows) loop
    select p.id, p.slug, p.is_discontinued into v_product from public.products p where p.slug = r ->> 'product';
    if not found then
      raise notice 'p320c_barrel_swatch_variants: % is not in the catalog; skipped', r ->> 'product';
      continue;
    end if;
    if v_product.is_discontinued then
      raise exception 'p320c_barrel_swatch_variants: % is discontinued. Nothing was written.', v_product.slug;
    end if;
    -- added by hand since this was written: stop rather than add a second one
    if exists (select 1 from public.product_variants pv where pv.sku = r -> 'variant' ->> 'sku') then
      raise exception 'p320c_barrel_swatch_variants: a variant with SKU % already exists. Nothing was written.', r -> 'variant' ->> 'sku';
    end if;

    v_result := public.create_variants_for_product(
      v_product.id, v_product.slug, jsonb_build_array(r -> 'variant'), 'p320c_barrel_swatch_variants');
    v_id := (v_result -> 'variant_ids' ->> 0)::uuid;

    update public.product_variants set no_photo_ok = true where id = v_id;

    -- read back what was written
    select pv.slug, pv.variant_label, pv.no_photo_ok, pv.is_default,
           (select count(*) from public.affiliate_links al
              join public.partners pa on pa.id = al.partner_id
             where al.variant_id = pv.id and pa.slug = 'awin-optics-planet'
               and al.op_mpn = r -> 'variant' -> 'links' -> 0 ->> 'op_mpn'
               and al.affiliate_url = public.awin_tracked_url(pa.awin_merchant_id, v_product.slug, al.url)) as links
      into v from public.product_variants pv where pv.id = v_id;
    if v.no_photo_ok is not true or v.links is distinct from 1
       or v.variant_label is distinct from r -> 'variant' ->> 'variant_label' then
      raise exception 'p320c_barrel_swatch_variants: % did not read back as expected (%). Nothing was written.', v_product.slug, to_jsonb(v);
    end if;
    -- the first variant of a part becomes its default, and a default needs a photo
    if v.is_default then
      raise exception 'p320c_barrel_swatch_variants: % has no default variant yet, so this photo-less one would become it. Nothing was written.', v_product.slug;
    end if;
    raise notice 'p320c_barrel_swatch_variants: added % (%)', v.slug, v.variant_label;
  end loop;
end $$;
