-- Variant retire / restore / delete for the add-a-variant page (2026-12-13).
--
-- WHY. The add-a-part page could only ADD variants. On 2026-12-13 the Norsso
-- Reptile C slide (norsso-reptile-c-sub-compact-3-6-slide-p320) ended up with
-- two Black variants (the original, optic_cut NULL and the default, and a new
-- one with optic_cut 'rmr') and nothing on the site could take one away. This
-- is the "No edit path" gap; it covers retire / restore / delete only, never
-- editing a variant's fields.
--
-- WHAT. Three admin-only functions, one per button, the create_product() /
-- add_variants() pattern exactly: SECURITY DEFINER, search_path '', guard
-- `is_admin() or is_trusted_backend()`, EXECUTE for authenticated and
-- service_role only, `p_dry_run` raises P0DRY with the would-be result in
-- DETAIL, every refusal a sentence naming the variant and the problem. The page
-- writes no table; it calls these.
--
--   retire_variant(p_variant_id, p_new_default_id, p_dry_run)
--     Sets retired_at. trg_retire_links_with_variant (existing) retires the
--     variant's live retailer links with the SAME timestamp. Refuses the last
--     active variant of a product. Retiring the default REQUIRES
--     p_new_default_id, an active sibling, which becomes the default in the
--     same transaction (demote first: variants_one_default_per_product is a
--     unique partial index). A non-default retire refuses a p_new_default_id,
--     so a stray argument never moves the default.
--
--   restore_variant(p_variant_id, p_dry_run)
--     Clears retired_at. Refused when an ACTIVE sibling is identical under
--     variant_identity() — the same rule add_variants() uses, so a restore can
--     never recreate a duplicate. Re-activates only the links whose retired_at
--     EQUALS the variant's: those are the ones the trigger retired with it.
--     A link retired on its own, earlier, keeps its retirement.
--
--   delete_variant(p_variant_id, p_dry_run)
--     Hard delete, only for a variant nothing references:
--     variant_delete_blockers() names every reason it is refused — any
--     affiliate_links row (ON DELETE RESTRICT, retired ones included), any
--     price_history row through them, a variantId in builds / guides /
--     gun_guides .parts_snapshot (jsonb, no FK, searched as text), the only
--     variant, the only active variant, or the active default. variant_images
--     go with it (ON DELETE CASCADE; the main photo is a variant_images row
--     too); the result counts them.
--
--   variant_references(p_product_slug)
--     Read-only, admin-only: every variant of a part (retired included) with
--     its counts and its delete blockers, so the page shows Delete disabled
--     with the same reasons the function would give.
--
-- AUDIT. A new table, variant_changes: who (photo_change_caller(), the
-- existing helper photo_changes uses — role and user from the request JWT,
-- 'session' for a direct session), when, the action, and the variant's
-- identity (label, colour, cut, SKU, slugs) copied in, so a delete still has
-- its record. Same privacy as photo_changes: RLS on, every API grant revoked,
-- service_role reads. photo_changes itself was not reused: its `field` CHECK
-- is about photos, and a delete's cascade still writes its own photo rows.
--
-- THE FIT VIEW. v_optic_slide_variant_fit joined every slide variant with an
-- optic cut, retired ones included, so a field note's red-dot counts still
-- counted a cut whose only variant was retired. It now joins live variants
-- only; columns unchanged, security_invoker kept.
--
-- NOT TOUCHED: create_variant() (EXECUTE revoked from every API role since
-- 20261125061155; nothing calls it). products.lowest_price /
-- lowest_price_variant_id: no function or script writes either (frozen
-- bulk-load values); a retire leaves them as they are and a delete nulls the
-- id by its FK. Nothing reads lowest_price_variant_id.

-- ---------------------------------------------------------------- audit log
create table public.variant_changes (
  id                 bigint generated always as identity primary key,
  action             text not null check (action in ('retire', 'restore', 'delete')),
  variant_id         uuid not null,               -- no FK: a deleted variant keeps its record
  variant_slug       text,
  product_slug       text,
  variant_label      text,
  color              text,
  optic_cut          text,
  sku                text,
  detail             jsonb not null default '{}'::jsonb,
  changed_at         timestamptz not null default now(),
  changed_by_role    text,
  changed_by_user    uuid,
  session_user_name  text default session_user
);
alter table public.variant_changes enable row level security;
revoke all on table public.variant_changes from public, anon, authenticated;
grant select on table public.variant_changes to service_role;
create index variant_changes_variant_idx on public.variant_changes (variant_id);

-- ------------------------------------------------ one-line description
create or replace function public.variant_desc(p_variant_id uuid)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select '"' || coalesce(nullif(btrim(v.variant_label), ''), v.color, v.slug) || '"'
      || ' (colour ' || coalesce(v.color, 'none')
      || ', optic cut ' || coalesce(v.optic_cut, 'not set')
      || ', SKU ' || coalesce(nullif(btrim(v.sku), ''), 'none') || ')'
      || ' of ' || coalesce(p.name, p.slug)
    from public.product_variants v join public.products p on p.id = v.product_id
   where v.id = p_variant_id
$$;
alter function public.variant_desc(uuid) owner to postgres;
revoke all on function public.variant_desc(uuid) from public, anon, authenticated;

create or replace function public.log_variant_change(p_action text, p_variant_id uuid, p_detail jsonb)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare c record;
begin
  select * into c from public.photo_change_caller();
  insert into public.variant_changes
    (action, variant_id, variant_slug, product_slug, variant_label, color, optic_cut, sku, detail,
     changed_by_role, changed_by_user)
  select p_action, v.id, v.slug, p.slug, v.variant_label, v.color, v.optic_cut, v.sku, coalesce(p_detail, '{}'::jsonb),
         c.caller_role, c.caller_user
    from public.product_variants v join public.products p on p.id = v.product_id
   where v.id = p_variant_id;
end;
$$;
alter function public.log_variant_change(text, uuid, jsonb) owner to postgres;
revoke all on function public.log_variant_change(text, uuid, jsonb) from public, anon, authenticated;

-- ------------------------------------------- why a variant cannot be deleted
create or replace function public.variant_delete_blockers(p_variant_id uuid)
returns text[]
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v record; n int; out text[] := '{}';
  v_needle text := p_variant_id::text;
begin
  select pv.id, pv.product_id, pv.is_default, pv.retired_at into v
    from public.product_variants pv where pv.id = p_variant_id;
  if not found then return out; end if;

  select count(*) into n from public.affiliate_links al where al.variant_id = p_variant_id;
  if n > 0 then out := out || (case when n = 1 then 'has 1 retailer link' else 'has ' || n || ' retailer links' end); end if;

  select count(*) into n from public.price_history ph join public.affiliate_links al on al.id = ph.link_id
   where al.variant_id = p_variant_id;
  if n > 0 then out := out || (case when n = 1 then 'has 1 price history row' else 'has ' || n || ' price history rows' end); end if;

  select count(*) into n from public.builds b where b.parts_snapshot::text like '%' || v_needle || '%';
  if n > 0 then out := out || (case when n = 1 then 'is used by 1 build' else 'is used by ' || n || ' builds' end); end if;

  select count(*) into n from public.guides g where g.parts_snapshot::text like '%' || v_needle || '%';
  if n > 0 then out := out || (case when n = 1 then 'is used by 1 Gunforma guide' else 'is used by ' || n || ' Gunforma guides' end); end if;

  select count(*) into n from public.gun_guides g where g.parts_snapshot::text like '%' || v_needle || '%';
  if n > 0 then out := out || (case when n = 1 then 'is used by 1 Armory build' else 'is used by ' || n || ' Armory builds' end); end if;

  select count(*) into n from public.product_variants pv where pv.product_id = v.product_id;
  if n = 1 then
    out := out || 'is the only variant of its part'::text;
  elsif v.retired_at is null then
    select count(*) into n from public.product_variants pv where pv.product_id = v.product_id and pv.retired_at is null;
    if n = 1 then
      out := out || 'is the only active variant'::text;
    elsif v.is_default then
      out := out || 'is the default (retire it and choose a new default first)'::text;
    end if;
  end if;
  return out;
end;
$$;
alter function public.variant_delete_blockers(uuid) owner to postgres;
revoke all on function public.variant_delete_blockers(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------- retire
create or replace function public.retire_variant(p_variant_id uuid, p_new_default_id uuid default null, p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v record; nd record; v_active int; v_links int; v_desc text; v_nd_desc text; v_others text; v_result jsonb; v_now timestamptz := now();
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'retire_variant: admin or service_role only' using errcode = '42501';
  end if;
  select pv.id, pv.product_id, pv.is_default, pv.retired_at into v
    from public.product_variants pv where pv.id = p_variant_id for update;
  if not found then
    raise exception 'retire_variant: no variant with id %', p_variant_id using errcode = 'foreign_key_violation';
  end if;
  perform 1 from public.product_variants pv where pv.product_id = v.product_id for update;
  v_desc := public.variant_desc(v.id);
  if v.retired_at is not null then
    raise exception 'retire_variant: % is already retired (since %). Nothing to do.', v_desc, to_char(v.retired_at at time zone 'UTC', 'YYYY-MM-DD');
  end if;

  select count(*) into v_active from public.product_variants pv where pv.product_id = v.product_id and pv.retired_at is null;
  if v_active <= 1 then
    raise exception 'retire_variant: % is the only active variant. A part needs at least one; add the replacement variant first, then retire this one.', v_desc;
  end if;

  if v.is_default then
    if p_new_default_id is null then
      select string_agg(public.variant_desc(pv.id), '; ' order by pv.slug) into v_others
        from public.product_variants pv where pv.product_id = v.product_id and pv.retired_at is null and pv.id <> v.id;
      raise exception 'retire_variant: % is the default. Choose the new default in the same step: %.', v_desc, v_others;
    end if;
    select pv.id, pv.product_id, pv.retired_at into nd from public.product_variants pv where pv.id = p_new_default_id;
    if not found or nd.product_id <> v.product_id then
      raise exception 'retire_variant: the new default must be another variant of the same part.';
    end if;
    if nd.id = v.id then
      raise exception 'retire_variant: the new default cannot be the variant being retired.';
    end if;
    if nd.retired_at is not null then
      raise exception 'retire_variant: the new default % is retired. Choose an active variant.', public.variant_desc(nd.id);
    end if;
    v_nd_desc := public.variant_desc(nd.id);
  elsif p_new_default_id is not null then
    raise exception 'retire_variant: % is not the default, so the default stays where it is. Send no new default.', v_desc;
  end if;

  select count(*) into v_links from public.affiliate_links al where al.variant_id = v.id and al.retired_at is null;

  if v.is_default then
    update public.product_variants set is_default = false where id = v.id;      -- demote first: one default per product
    update public.product_variants set is_default = true where id = nd.id;
  end if;
  update public.product_variants set retired_at = v_now where id = v.id;      -- trg_retire_links_with_variant retires its live links

  v_result := jsonb_build_object(
    'action', 'retire', 'variant_id', v.id, 'product_id', v.product_id,
    'links_retired', v_links, 'new_default_id', case when v.is_default then p_new_default_id end,
    'message', 'Retired ' || v_desc || '.'
      || case when v_links = 0 then ' It had no live retailer links.'
              when v_links = 1 then ' Its 1 live retailer link was retired with it.'
              else ' Its ' || v_links || ' live retailer links were retired with it.' end
      || case when v.is_default then ' New default: ' || v_nd_desc || '.' else '' end
      || ' Restore brings it back.');
  perform public.log_variant_change('retire', v.id, v_result - 'message' - 'action');

  if p_dry_run then
    raise exception 'retire_variant: dry run, nothing was written' using errcode = 'P0DRY', detail = v_result::text;
  end if;
  return v_result;
end;
$$;
alter function public.retire_variant(uuid, uuid, boolean) owner to postgres;
revoke all on function public.retire_variant(uuid, uuid, boolean) from public, anon;
grant execute on function public.retire_variant(uuid, uuid, boolean) to authenticated, service_role;

-- ------------------------------------------------------------------ restore
create or replace function public.restore_variant(p_variant_id uuid, p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v record; v_twin uuid; v_desc text; v_links int; v_kept int; v_result jsonb; v_demoted boolean := false;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'restore_variant: admin or service_role only' using errcode = '42501';
  end if;
  select pv.* into v from public.product_variants pv where pv.id = p_variant_id for update;
  if not found then
    raise exception 'restore_variant: no variant with id %', p_variant_id using errcode = 'foreign_key_violation';
  end if;
  perform 1 from public.product_variants pv where pv.product_id = v.product_id for update;
  v_desc := public.variant_desc(v.id);
  if v.retired_at is null then
    raise exception 'restore_variant: % is not retired. Nothing to do.', v_desc;
  end if;

  select pv.id into v_twin from public.product_variants pv
   where pv.product_id = v.product_id and pv.retired_at is null and pv.id <> v.id
     and public.variant_identity(pv.color, pv.finish, pv.optic_cut, pv.handedness, pv.manual_safety_variant,
           pv.reticle, pv.reticle_color, pv.battery_type, pv.mount_system, pv.bundle, pv.clamp, pv.clamp_style, pv.clamp_rail_type)
       = public.variant_identity(v.color, v.finish, v.optic_cut, v.handedness, v.manual_safety_variant,
           v.reticle, v.reticle_color, v.battery_type, v.mount_system, v.bundle, v.clamp, v.clamp_style, v.clamp_rail_type)
   limit 1;
  if v_twin is not null then
    raise exception 'restore_variant: % is identical on every option to the active %. Restoring it would make a duplicate; retire that one first if this is the one to keep.', v_desc, public.variant_desc(v_twin);
  end if;

  -- Links the trigger retired WITH the variant carry its exact timestamp;
  -- a link retired on its own, before, does not, and stays retired.
  update public.affiliate_links set retired_at = null
   where variant_id = v.id and retired_at = v.retired_at;
  get diagnostics v_links = row_count;
  select count(*) into v_kept from public.affiliate_links al where al.variant_id = v.id and al.retired_at is not null;

  if v.is_default and exists (select 1 from public.product_variants pv
                               where pv.product_id = v.product_id and pv.is_default and pv.id <> v.id) then
    update public.product_variants set is_default = false where id = v.id;
    v_demoted := true;
  end if;
  update public.product_variants set retired_at = null where id = v.id;

  v_result := jsonb_build_object(
    'action', 'restore', 'variant_id', v.id, 'product_id', v.product_id,
    'links_restored', v_links, 'links_still_retired', v_kept, 'was_retired_at', v.retired_at,
    'message', 'Restored ' || v_desc || '. It is back in the catalog (not the default).'
      || case when v_links = 1 then ' 1 retailer link retired with it is live again.'
              when v_links > 1 then ' ' || v_links || ' retailer links retired with it are live again.' else '' end
      || case when v_kept = 1 then ' 1 link retired separately stays retired.'
              when v_kept > 1 then ' ' || v_kept || ' links retired separately stay retired.' else '' end);
  if not v.is_default or v_demoted then
    null;
  else
    v_result := jsonb_set(v_result, '{message}', to_jsonb(replace(v_result->>'message', ' (not the default)', ' as the default')));
  end if;
  perform public.log_variant_change('restore', v.id, v_result - 'message' - 'action');

  if p_dry_run then
    raise exception 'restore_variant: dry run, nothing was written' using errcode = 'P0DRY', detail = v_result::text;
  end if;
  return v_result;
end;
$$;
alter function public.restore_variant(uuid, boolean) owner to postgres;
revoke all on function public.restore_variant(uuid, boolean) from public, anon;
grant execute on function public.restore_variant(uuid, boolean) to authenticated, service_role;

-- ------------------------------------------------------------------- delete
create or replace function public.delete_variant(p_variant_id uuid, p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v record; v_desc text; v_why text[]; v_photos int; v_result jsonb;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'delete_variant: admin or service_role only' using errcode = '42501';
  end if;
  select pv.id, pv.product_id, pv.primary_image_url into v from public.product_variants pv where pv.id = p_variant_id for update;
  if not found then
    raise exception 'delete_variant: no variant with id %', p_variant_id using errcode = 'foreign_key_violation';
  end if;
  perform 1 from public.product_variants pv where pv.product_id = v.product_id for update;
  v_desc := public.variant_desc(v.id);
  v_why := public.variant_delete_blockers(v.id);
  if array_length(v_why, 1) > 0 then
    raise exception 'delete_variant: % cannot be deleted: it %. Retire it instead.', v_desc, array_to_string(v_why, ', ');
  end if;

  select count(*) into v_photos from public.variant_images vi where vi.variant_id = v.id;
  v_result := jsonb_build_object(
    'action', 'delete', 'variant_id', v.id, 'product_id', v.product_id, 'photos_deleted', v_photos,
    'message', 'Deleted ' || v_desc || ' permanently, with '
      || case when v_photos = 1 then 'its 1 photo' else 'its ' || v_photos || ' photos' end
      || '. This cannot be undone.');
  perform public.log_variant_change('delete', v.id, v_result - 'message' - 'action');
  delete from public.product_variants where id = v.id;   -- variant_images cascade; lowest_price_variant_id sets null

  if p_dry_run then
    raise exception 'delete_variant: dry run, nothing was written' using errcode = 'P0DRY', detail = v_result::text;
  end if;
  return v_result;
end;
$$;
alter function public.delete_variant(uuid, boolean) owner to postgres;
revoke all on function public.delete_variant(uuid, boolean) from public, anon;
grant execute on function public.delete_variant(uuid, boolean) to authenticated, service_role;

-- ------------------------------------------------------------ page's read
create or replace function public.variant_references(p_product_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare v_pid uuid;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'variant_references: admin or service_role only' using errcode = '42501';
  end if;
  select p.id into v_pid from public.products p where p.slug = btrim(coalesce(p_product_slug, ''));
  if not found then
    raise exception 'variant_references: no product with slug "%"', p_product_slug using errcode = 'foreign_key_violation';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', pv.id, 'slug', pv.slug, 'retired_at', pv.retired_at, 'is_default', pv.is_default,
             'photos', (select count(*) from public.variant_images vi where vi.variant_id = pv.id),
             'links_live', (select count(*) from public.affiliate_links al where al.variant_id = pv.id and al.retired_at is null),
             'delete_blockers', to_jsonb(public.variant_delete_blockers(pv.id)))
           order by pv.retired_at nulls first, pv.is_default desc, pv.slug)
      from public.product_variants pv where pv.product_id = v_pid), '[]'::jsonb);
end;
$$;
alter function public.variant_references(text) owner to postgres;
revoke all on function public.variant_references(text) from public, anon;
grant execute on function public.variant_references(text) to authenticated, service_role;

-- ----------------------------------------------- live variants in the fit view
create or replace view public.v_optic_slide_variant_fit with (security_invoker = true) as
 SELECT DISTINCT o.product_id AS optic_product_id,
    v.id AS slide_variant_id,
    v.product_id AS slide_product_id,
    v.optic_cut,
    oc.mounting,
    fp.slug AS footprint_slug,
        CASE
            WHEN ((ocf.footprint_id = o.footprint_id) AND (ocf.fit = 'direct'::public.footprint_fit)) THEN 'direct'::text
            ELSE 'plate'::text
        END AS mount_method,
    (ocf.footprint_id <> o.footprint_id) AS uses_optic_adapter
   FROM ((((public.optic_specs o
     JOIN public.product_variants v ON (((v.optic_cut IS NOT NULL) AND (v.retired_at IS NULL))))
     JOIN public.optic_cuts oc ON ((oc.optic_cut = v.optic_cut)))
     JOIN public.optic_cut_footprints ocf ON ((ocf.optic_cut = v.optic_cut)))
     JOIN public.footprints fp ON ((fp.id = ocf.footprint_id)))
  WHERE ((oc.mounting <> 'none'::public.optic_mounting) AND ((ocf.footprint_id = o.footprint_id) OR (EXISTS ( SELECT 1
           FROM public.optic_adapter_footprints oaf
          WHERE ((oaf.optic_product_id = o.product_id) AND (oaf.footprint_id = ocf.footprint_id))))));
