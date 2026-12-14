-- Several optic cuts per slide variant (2026-12-14, Alex; the 12-10 ruling
-- "Aftermarket multi-pattern slides: several cuts per variant, separate
-- schema PR" — this is that PR).
--
-- WHY. product_variants.optic_cut holds one cut, and #327 made it required
-- on slides. A slide milled for two patterns could not be recorded:
-- killer-innovations-v1-p320c-3-9-slide-p320 was saved as RMR only while the
-- maker also lists the Leupold DeltaPoint Pro, so every fit reader
-- under-reported it. Many aftermarket slides are like this.
--
-- WHAT.
--   1. variant_optic_cuts (variant_id, optic_cut, position, notes): a
--      variant's SET of cuts. PK (variant_id, optic_cut). variant_id cascades
--      on delete like variant_images (a cut row is part of the variant, not a
--      record of its own); optic_cut references optic_cuts. RLS on, read-only
--      to anon and authenticated (every other grant revoked).
--   2. product_variants.optic_cut STAYS, as the PRIMARY cut — the set's
--      first by position — so every existing reader keeps working unchanged.
--      Two triggers keep the pair in step, in both directions:
--        - a change to the set rewrites the primary
--          (trg_variant_optic_cuts_primary);
--        - a direct write of product_variants.optic_cut (create_variant(),
--          SQL by hand) makes the set exactly that one cut, the old
--          one-cut meaning (trg_variant_primary_cut_to_set).
--      Each skips when fired from inside the other (pg_trigger_depth() > 1),
--      so they cannot loop.
--   3. 'none' (un-milled) is exclusive: a variant with 'none' has no other
--      cut (trg_variant_optic_cuts_guard, BEFORE, every writer).
--   4. Backfill: one row per variant that has an optic_cut, position 1.
--      After it the set and the column say the same thing on every row, so
--      every reader sees exactly what it saw before.
--   5. v_optic_slide_variant_fit unions over the set: an optic that fits a
--      variant through two cuts appears once per cut, and its optic_cut
--      column is the cut it fits THROUGH. Same columns, same retired_at
--      filter, security_invoker kept. Readers de-duplicate (direct beats
--      plate).
--   6. The duplicate rule compares the SET: optic_cut_set_key() is the sorted
--      cut list ('delta-point+rmr'; 'none' and blank are no cut), passed to
--      the unchanged variant_identity() in the optic_cut slot. For one cut it
--      is that cut, so every existing identity is unchanged. Used by
--      create_variants_for_product() (add and create) and restore_variant().
--   7. create_variants_for_product() — the one variant loop create_product()
--      and add_variants() both call — accepts optic_cuts (a list) beside the
--      older optic_cut (one name, read as a one-item list), refuses a blank
--      slide set (the #327 rule, unchanged message), an unknown cut and
--      'none' beside another cut, each naming the row, and writes the set.
--   8. variant_desc() names every cut ("optic cut rmr + delta-point"), so
--      retire / restore / delete messages and the audit read right.
--
-- NOT TOUCHED: gun_optic_cuts (guns already carry several cuts through
-- applies_to); create_variant() (it writes the primary cut, and the
-- trigger files it in the set); variant_identity(); create_product() (its
-- variant-key list is declared and never read — the check is in
-- create_variants_for_product()); the Killer Innovations rows (Alex retires
-- and re-adds them from the page, which is the end-to-end test).
--
-- Not applied by Claude Code. Code first: every page reads the set in a
-- tolerant side read and falls back to product_variants.optic_cut.

-- 1. the table --------------------------------------------------------------
create table public.variant_optic_cuts (
  variant_id uuid not null references public.product_variants(id) on delete cascade,
  optic_cut  text not null references public.optic_cuts(optic_cut) on update cascade,
  position   smallint not null default 1 check (position >= 1),
  notes      text,
  created_at timestamptz not null default now(),
  primary key (variant_id, optic_cut)
);
create index variant_optic_cuts_cut_idx on public.variant_optic_cuts (optic_cut);
comment on table public.variant_optic_cuts is
  'A variant''s optic cuts (several on a multi-pattern slide). The first by position is the primary cut, mirrored in product_variants.optic_cut by trigger. ''none'' is exclusive.';

alter table public.variant_optic_cuts enable row level security;
revoke all on table public.variant_optic_cuts from public, anon, authenticated;
grant select on table public.variant_optic_cuts to anon, authenticated;
grant all on table public.variant_optic_cuts to service_role;
create policy variant_optic_cuts_public_read on public.variant_optic_cuts
  for select to anon, authenticated using (true);

-- 4. backfill (before the triggers: nothing to keep in step yet) -------------
insert into public.variant_optic_cuts (variant_id, optic_cut, position)
select pv.id, pv.optic_cut, 1 from public.product_variants pv where pv.optic_cut is not null
on conflict (variant_id, optic_cut) do nothing;

-- 6. the set key -------------------------------------------------------------
create or replace function public.optic_cut_set_key(p_cuts text[])
returns text
language sql
immutable
set search_path to ''
as $$
  select string_agg(s.c, '+' order by s.c)
    from (select distinct lower(btrim(x)) c from unnest(coalesce(p_cuts, '{}'::text[])) x
           where nullif(btrim(x), '') is not null) s
   where s.c <> 'none';
$$;
alter function public.optic_cut_set_key(text[]) owner to postgres;
revoke all on function public.optic_cut_set_key(text[]) from public, anon, authenticated;
grant execute on function public.optic_cut_set_key(text[]) to service_role;

create or replace function public.variant_cut_key(p_variant_id uuid, p_optic_cut text)
returns text
language sql
stable
set search_path to ''
as $$
  select case when exists (select 1 from public.variant_optic_cuts vc where vc.variant_id = p_variant_id)
              then (select public.optic_cut_set_key(array_agg(vc.optic_cut)) from public.variant_optic_cuts vc where vc.variant_id = p_variant_id)
              else public.optic_cut_set_key(array[p_optic_cut]) end;
$$;
alter function public.variant_cut_key(uuid, text) owner to postgres;
revoke all on function public.variant_cut_key(uuid, text) from public, anon, authenticated;
grant execute on function public.variant_cut_key(uuid, text) to service_role;

-- 2–3. the triggers ----------------------------------------------------------
create or replace function public.variant_optic_cuts_guard()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  new.optic_cut := lower(btrim(new.optic_cut));
  if exists (select 1 from public.variant_optic_cuts x
              where x.variant_id = new.variant_id
                and (tg_op = 'INSERT' or x.optic_cut <> old.optic_cut or x.variant_id <> old.variant_id)
                and x.optic_cut <> new.optic_cut
                and ((x.optic_cut = 'none') <> (new.optic_cut = 'none'))) then
    raise exception 'variant_optic_cuts: ''none'' (not milled) cannot be combined with another optic cut on %',
      coalesce(public.variant_desc(new.variant_id), new.variant_id::text) using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
alter function public.variant_optic_cuts_guard() owner to postgres;
revoke all on function public.variant_optic_cuts_guard() from public, anon, authenticated;

create or replace function public.sync_variant_primary_cut(p_variant_id uuid)
returns void
language sql
set search_path to ''
as $$
  update public.product_variants pv
     set optic_cut = (select vc.optic_cut from public.variant_optic_cuts vc
                       where vc.variant_id = p_variant_id order by vc.position, vc.optic_cut limit 1)
   where pv.id = p_variant_id
     and pv.optic_cut is distinct from (select vc.optic_cut from public.variant_optic_cuts vc
                       where vc.variant_id = p_variant_id order by vc.position, vc.optic_cut limit 1);
$$;
alter function public.sync_variant_primary_cut(uuid) owner to postgres;
revoke all on function public.sync_variant_primary_cut(uuid) from public, anon, authenticated;

create or replace function public.variant_optic_cuts_primary()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  -- fired from trg_variant_primary_cut_to_set (or a cascade): that trigger
  -- has already made the column and the set agree
  if pg_trigger_depth() > 1 then return null; end if;
  if tg_op in ('INSERT', 'UPDATE') then perform public.sync_variant_primary_cut(new.variant_id); end if;
  if tg_op in ('DELETE', 'UPDATE') and (tg_op = 'DELETE' or old.variant_id <> new.variant_id) then
    perform public.sync_variant_primary_cut(old.variant_id);
  end if;
  return null;
end;
$$;
alter function public.variant_optic_cuts_primary() owner to postgres;
revoke all on function public.variant_optic_cuts_primary() from public, anon, authenticated;

create or replace function public.variant_primary_cut_to_set()
returns trigger
language plpgsql
set search_path to ''
as $$
declare v_primary text;
begin
  -- fired from trg_variant_optic_cuts_primary: the set wrote this value
  if pg_trigger_depth() > 1 then return null; end if;
  select vc.optic_cut into v_primary from public.variant_optic_cuts vc
   where vc.variant_id = new.id order by vc.position, vc.optic_cut limit 1;
  if new.optic_cut is not distinct from v_primary then return null; end if;
  -- a direct one-cut write: the set becomes that one cut
  delete from public.variant_optic_cuts where variant_id = new.id;
  if new.optic_cut is not null then
    insert into public.variant_optic_cuts (variant_id, optic_cut, position) values (new.id, new.optic_cut, 1);
  end if;
  return null;
end;
$$;
alter function public.variant_primary_cut_to_set() owner to postgres;
revoke all on function public.variant_primary_cut_to_set() from public, anon, authenticated;

create trigger trg_variant_optic_cuts_guard
  before insert or update on public.variant_optic_cuts
  for each row execute function public.variant_optic_cuts_guard();
create trigger trg_variant_optic_cuts_primary
  after insert or update or delete on public.variant_optic_cuts
  for each row execute function public.variant_optic_cuts_primary();
create trigger trg_variant_primary_cut_to_set
  after insert or update of optic_cut on public.product_variants
  for each row execute function public.variant_primary_cut_to_set();

-- 5. the fit view, over the set ---------------------------------------------
create or replace view public.v_optic_slide_variant_fit with (security_invoker = true) as
 SELECT DISTINCT o.product_id AS optic_product_id,
    v.id AS slide_variant_id,
    v.product_id AS slide_product_id,
    vc.optic_cut,
    oc.mounting,
    fp.slug AS footprint_slug,
        CASE
            WHEN ((ocf.footprint_id = o.footprint_id) AND (ocf.fit = 'direct'::public.footprint_fit)) THEN 'direct'::text
            ELSE 'plate'::text
        END AS mount_method,
    (ocf.footprint_id <> o.footprint_id) AS uses_optic_adapter
   FROM (((((public.optic_specs o
     CROSS JOIN public.variant_optic_cuts vc)
     JOIN public.product_variants v ON (((v.id = vc.variant_id) AND (v.retired_at IS NULL))))
     JOIN public.optic_cuts oc ON ((oc.optic_cut = vc.optic_cut)))
     JOIN public.optic_cut_footprints ocf ON ((ocf.optic_cut = vc.optic_cut)))
     JOIN public.footprints fp ON ((fp.id = ocf.footprint_id)))
  WHERE ((oc.mounting <> 'none'::public.optic_mounting) AND ((ocf.footprint_id = o.footprint_id) OR (EXISTS ( SELECT 1
           FROM public.optic_adapter_footprints oaf
          WHERE ((oaf.optic_product_id = o.product_id) AND (oaf.footprint_id = ocf.footprint_id))))));

-- 8. variant_desc names every cut ---------------------------------------------
create or replace function public.variant_desc(p_variant_id uuid)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select '"' || coalesce(nullif(btrim(v.variant_label), ''), v.color, v.slug) || '"'
      || ' (colour ' || coalesce(v.color, 'none')
      || ', optic cut ' || coalesce((select string_agg(vc.optic_cut, ' + ' order by vc.position, vc.optic_cut)
                                       from public.variant_optic_cuts vc where vc.variant_id = v.id),
                                    v.optic_cut, 'not set')
      || ', SKU ' || coalesce(nullif(btrim(v.sku), ''), 'none') || ')'
      || ' of ' || coalesce(p.name, p.slug)
    from public.product_variants v join public.products p on p.id = v.product_id
   where v.id = p_variant_id
$$;
alter function public.variant_desc(uuid) owner to postgres;
revoke all on function public.variant_desc(uuid) from public, anon, authenticated;

-- 7. the one variant loop -----------------------------------------------------
-- Everything not named in the header is the live definition
-- (20261213120000_slide_optic_cut_required.sql) unchanged.
create or replace function public.create_variants_for_product(p_product_id uuid, p_product_slug text, p_variants jsonb, p_caller text)
 returns jsonb
 language plpgsql
 set search_path to ''
as $function$
declare
  c_awin_affid   constant text   := '2959345';   -- Gunforma's Awin publisher id; public, it is in every live link
  c_variant_keys constant text[] := array['color','finish','sku','upc','msrp','image_url','gallery','variant_label','optic_cut','optic_cuts','handedness','notes','is_default','manual_safety_variant','reticle','reticle_color','battery_type','mount_system','bundle','clamp_style','clamp_rail_type','clamp','partner_slug','url','affiliate_url','links','use_in_build'];
  c_link_keys    constant text[] := array['partner_slug','url','affiliate_url','op_mpn','op_gtin','op_merchant_product_id','notes'];
  v jsonb; l jsonb; v_i int := 0; v_j int; v_bad text;
  v_variant_id uuid; v_build_variant uuid; v_links jsonb; v_partner_id uuid;
  v_mid text; v_aff text; v_aff_mid text;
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

-- restore_variant: the duplicate rule compares the cut SET. Otherwise the
-- definition from 20261213140000_variant_retire_restore_delete.sql unchanged.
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
     and public.variant_identity(pv.color, pv.finish, public.variant_cut_key(pv.id, pv.optic_cut), pv.handedness, pv.manual_safety_variant,
           pv.reticle, pv.reticle_color, pv.battery_type, pv.mount_system, pv.bundle, pv.clamp, pv.clamp_style, pv.clamp_rail_type)
       = public.variant_identity(v.color, v.finish, public.variant_cut_key(v.id, v.optic_cut), v.handedness, v.manual_safety_variant,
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

-- read back: the set and the column agree on every variant -------------------
do $$
declare v_bad int;
begin
  select count(*) into v_bad from public.product_variants pv
   where pv.optic_cut is distinct from (select vc.optic_cut from public.variant_optic_cuts vc
                                         where vc.variant_id = pv.id order by vc.position, vc.optic_cut limit 1);
  if v_bad > 0 then raise exception 'variant_optic_cuts backfill: % variant(s) whose primary cut disagrees with the set', v_bad; end if;
  select count(*) into v_bad from public.variant_optic_cuts vc
   join public.product_variants pv on pv.id = vc.variant_id
   group by vc.variant_id having count(*) > 1 limit 1;
  if coalesce(v_bad, 0) > 0 then raise exception 'variant_optic_cuts backfill: a variant has more than one cut after a one-cut backfill'; end if;
end $$;
