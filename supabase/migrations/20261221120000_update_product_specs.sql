-- Edit a part's spec sheet from the Edit part page (Phase 2a, 2026-12-21).
--
-- WHY. A wrong spec could only be fixed by SQL. On 2026-12-20 a P320 slide
-- was deleted and entered again only because port_style and port_count were
-- blank and the form could not fill them.
--
--   update_product_specs(p_product_id uuid, p_changes jsonb,
--                        p_expected_updated_at timestamptz, p_dry_run boolean)
--
-- A sibling of update_product(), not an extension of it: the page already
-- saves variants and retailer links through their own functions with their
-- own Check, the accepted keys here depend on the category's table, and
-- update_product() does not have to be redefined.
--
-- p_changes holds only the fields that change, keyed as spec_field_rules
-- names them (the same names the add form uses: "footprint" and "platform"
-- by slug). THE RULE ROWS ARE THE WHITELIST, as in create_product(): a key
-- with no rule for this category is refused by name.
--
-- RULES, each said in words before the database can say it in code:
--   - a NOT NULL column is never blanked;
--   - a field the rules require is never blanked, and a change that makes a
--     conditional field required must fill it. A gap that was already there
--     does not block an unrelated correction;
--   - slide_class, barrel_class, fit_tier and is_comped_or_ported are never
--     set here (a trigger, a migration or the database fills them);
--   - material mirrors follow products.material (update_product());
--   - a slide or barrel length must be registered for its platform;
--   - a slide's or barrel's platform is the PART's platform, so changing it
--     here moves product_platforms with it, in the same transaction (before
--     this, neither side could move: each guard refused the other);
--   - a part with no spec row gets one, under the same NOT NULL and required
--     rules.
--
-- CONCURRENCY. p_expected_updated_at is products.updated_at. A spec row has
-- no timestamp of its own, so (1) this function moves products.updated_at
-- and (2) a trigger on every spec table does the same for any other writer
-- (SQL, a migration), so a page opened before that write is refused.
--
-- IMPACT. The Check compares the SET of pairs this part has in each fit view
-- before and after the write, never the count: a slide moved from 3.1 to 3.7
-- can lose seven barrels and gain seven others. What came in and what went
-- out are named, with the gun models and saved builds reached.
--
-- AUDIT. product_changes, action 'spec_edit', one row per edit, each field
-- as "spec.<field>" with from and to. part_history() already returns it, and
-- History's Revert sends the old values back through this function.
--
-- Not applied by Claude Code. Code first: the page treats PGRST202 as "not
-- switched on yet".

alter table public.product_changes drop constraint if exists product_changes_action_check;
alter table public.product_changes add constraint product_changes_action_check check (action in ('edit', 'spec_edit'));

-- ------------------------------- a spec write moves the part's updated_at
create or replace function public.touch_product_of_spec()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  update public.products set updated_at = now()
   where id = case when tg_op = 'DELETE' then old.product_id else new.product_id end;
  return null;
end;
$$;
alter function public.touch_product_of_spec() owner to postgres;
revoke all on function public.touch_product_of_spec() from public, anon, authenticated;

do $$
declare t text;
begin
  for t in
    select c.relname from pg_catalog.pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
       and c.relname like '%\_specs' and c.relname not like '\_%'
  loop
    execute format('drop trigger if exists %I on public.%I', t || '_touch_product', t);
    execute format('create trigger %I after insert or delete on public.%I for each row execute function public.touch_product_of_spec()', t || '_touch_product', t);
    execute format('drop trigger if exists %I on public.%I', t || '_touch_product_update', t);
    execute format('create trigger %I after update on public.%I for each row when (old.* is distinct from new.*) execute function public.touch_product_of_spec()', t || '_touch_product_update', t);
  end loop;
end $$;

-- --------------------------------- pairs this part has in each fit view
-- {view: {counterpart key: counterpart name}}. The key is the counterpart's
-- product id; for red dots it adds the slide variant and the cut, because
-- that view holds one row per cut (and a second when a plate also fits).
create or replace function public.product_fit_pairs(p_product_id uuid)
returns jsonb
language sql
stable
set search_path to ''
as $$
  with pairs(view, other, sub, cut) as (
    select 'Barrel and slide', case when f.barrel_product_id = p_product_id then f.slide_product_id else f.barrel_product_id end, null::text, null::text
      from public.v_barrel_slide_fit f where f.fit_status = 'fits' and (f.barrel_product_id = p_product_id or f.slide_product_id = p_product_id)
    union all
    select 'Slide and grip', case when f.slide_product_id = p_product_id then f.frame_product_id else f.slide_product_id end, null, null
      from public.v_slide_frame_fit f where f.fits and (f.slide_product_id = p_product_id or f.frame_product_id = p_product_id)
    union all
    select 'Grip and light', case when f.frame_product_id = p_product_id then f.light_product_id else f.frame_product_id end, null, null
      from public.v_frame_light_fit f where f.frame_product_id = p_product_id or f.light_product_id = p_product_id
    union all
    select 'Red dot and slide cut', case when f.optic_product_id = p_product_id then f.slide_product_id else f.optic_product_id end,
           '|' || f.slide_variant_id || '|' || f.optic_cut, f.optic_cut
      from public.v_optic_slide_variant_fit f where f.optic_product_id = p_product_id or f.slide_product_id = p_product_id
    union all
    select 'Comp and barrel', case when f.comp_product_id = p_product_id then f.barrel_product_id else f.comp_product_id end, null, null
      from public.v_comp_barrel_fit f where f.fit_status = 'fits' and (f.comp_product_id = p_product_id or f.barrel_product_id = p_product_id)
  ), named as (
    select x.view, x.other || coalesce(x.sub, '') as key,
           case when m.name is null or starts_with(lower(p.name), lower(m.name)) then p.name else m.name || ' ' || p.name end ||
           coalesce(' (' || oc.display_name || ')', '') as label
      from pairs x join public.products p on p.id = x.other
      left join public.manufacturers m on m.id = p.brand_id
      left join public.optic_cuts oc on oc.optic_cut = x.cut
  ), views(view) as (values ('Barrel and slide'), ('Slide and grip'), ('Grip and light'), ('Red dot and slide cut'), ('Comp and barrel')),
  sets as (
    select w.view, coalesce(jsonb_object_agg(n.key, n.label) filter (where n.key is not null), '{}'::jsonb) as members
      from views w left join named n on n.view = w.view group by w.view
  )
  select jsonb_object_agg(sets.view, sets.members) from sets
$$;
alter function public.product_fit_pairs(uuid) owner to postgres;
revoke all on function public.product_fit_pairs(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------- update
create or replace function public.update_product_specs(
  p_product_id uuid, p_changes jsonb, p_expected_updated_at timestamptz, p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  c_fit constant text[] := array['platform','slide_length_in','barrel_length_in','housing_class','footprint','grip_rail_type','has_rail',
    'barrel_type','thread_pitch','comp_style','bore_profile','threaded_barrel_ok','ported_barrel_ok','has_lci','is_lci'];
  v record; v_cat text; v_table text; v_tbl regclass; v_has_row boolean; v_row jsonb;
  v_fields text[]; v_labels jsonb; r record; k text; x jsonb; val jsonb; v_col text; v_bad text[] := '{}';
  cur jsonb := '{}'::jsonb; nw jsonb; v_cols jsonb := '{}'::jsonb; v_changed text[] := '{}';
  v_changes jsonb := '[]'::jsonb; v_warn text[] := '{}'; v_impact text[] := '{}'; v_text text[] := '{}';
  v_plats text[]; v_plat text; v_plat_id uuid; v_plat_name text; v_s text; v_line text; v_set text; v_list text;
  v_len numeric; v_kind text; v_cons text; v_msg text; v_id uuid;
  v_before jsonb; v_after jsonb; v_fit_before jsonb; v_fit_after jsonb; v_new_updated timestamptz; v_result jsonb;
  v_in text[]; v_out text[]; v_holds boolean; v_held boolean; v_n int; v_n2 int; v_n3 int; v_critical boolean := false; v_delta boolean := false;
begin
  if not (public.is_admin() or public.is_trusted_backend()) then
    raise exception 'update_product_specs: admin or service_role only' using errcode = '42501';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' or p_changes = '{}'::jsonb then
    raise exception 'update_product_specs: the changes must be an object of field: new value.';
  end if;

  select p.* into v from public.products p where p.id = p_product_id for update;
  if not found then
    raise exception 'update_product_specs: no part with id %', p_product_id using errcode = 'foreign_key_violation';
  end if;
  v_cat := v.category::text;
  v_table := v_cat || '_specs';
  v_tbl := to_regclass('public.' || quote_ident(v_table));
  if v_tbl is null then
    raise exception 'update_product_specs: "%" has no spec sheet: its category does not have one.', v.name;
  end if;
  if p_expected_updated_at is null then
    raise exception 'update_product_specs: send the part''s updated_at as the page loaded it, so a change made since then is not overwritten.';
  end if;
  if v.updated_at is distinct from p_expected_updated_at then
    raise exception 'update_product_specs: "%" changed since you opened it (saved again at % UTC). Reload the page to see the change, then make your edit again.',
      v.name, to_char(v.updated_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS') using errcode = '40001';
  end if;

  v_fields := array(select f.field from public.spec_field_rules f where f.category = v.category order by f.sort_order);
  select jsonb_object_agg(f.field, f.label) into v_labels from public.spec_field_rules f where f.category = v.category;

  -- every key is a field of THIS category's sheet, or refused by name
  for k in select jsonb_object_keys(p_changes) order by 1 loop
    if k = any (v_fields) and k not in ('housing_material', 'material', 'guide_rod_material') then continue; end if;
    v_bad := v_bad || (k || ' (' || case
      when k = any (v_fields) then 'it follows the part''s Material: change that under Product'
      when k in ('product_id', 'category') then 'it decides which part and which spec sheet this is'
      when k in ('slide_class', 'barrel_class') then 'set automatically from the length and platform'
      when k = 'fit_tier' and v_cat = 'slide' then 'set automatically from the length and platform'
      when k = 'fit_tier' and v_cat = 'frame' then 'set by a migration; it is not on the add form'
      when k = 'is_comped_or_ported' then 'computed from comp style and port style'
      when exists (select 1 from pg_catalog.pg_attribute a where a.attrelid = v_tbl and a.attname = k and a.attnum > 0 and not a.attisdropped)
        then 'not on the form'
      else 'not a field of a ' || replace(v_cat, '_', ' ') || ' spec sheet' end || ')');
  end loop;
  if cardinality(v_bad) > 0 then
    raise exception 'update_product_specs: these fields cannot be changed here: %.', array_to_string(v_bad, '; ');
  end if;

  execute format('select to_jsonb(s) from public.%I s where s.product_id = $1 for update', v_table) into v_row using v.id;
  v_has_row := v_row is not null;
  select array_agg(pl.slug order by pl.slug) into v_plats
    from public.product_platforms pp join public.platforms pl on pl.id = pp.platform_id where pp.product_id = v.id;
  v_plats := coalesce(v_plats, '{}');

  -- the sheet as it is, keyed by field
  foreach k in array v_fields loop
    val := case
      when not v_has_row then 'null'::jsonb
      when k = 'platform' then coalesce((select to_jsonb(pl.slug) from public.platforms pl where pl.id = (v_row ->> 'platform_id')::uuid), 'null'::jsonb)
      when k = 'footprint' then coalesce((select to_jsonb(fp.slug) from public.footprints fp where fp.id = (v_row ->> 'footprint_id')::uuid), 'null'::jsonb)
      else coalesce(v_row -> k, 'null'::jsonb) end;
    cur := cur || jsonb_build_object(k, val);
  end loop;
  nw := cur;

  -- each new value, typed by the column it goes into
  for k in select jsonb_object_keys(p_changes) order by 1 loop
    x := p_changes -> k;
    if jsonb_typeof(x) in ('object', 'array') then
      raise exception 'update_product_specs: % takes one value.', v_labels ->> k;
    end if;
    if jsonb_typeof(x) = 'string' then x := coalesce(to_jsonb(nullif(btrim(x #>> '{}'), '')), 'null'::jsonb); end if;
    if jsonb_typeof(x) = 'null' then
      val := x;
    elsif k = 'platform' then
      select pl.id into v_id from public.platforms pl where pl.slug = x #>> '{}';
      if v_id is null then raise exception 'update_product_specs: unknown platform "%".', x #>> '{}' using errcode = 'foreign_key_violation'; end if;
      val := x;
    elsif k = 'footprint' then
      if not exists (select 1 from public.footprints fp where fp.slug = x #>> '{}') then
        raise exception 'update_product_specs: no footprint "%". Known: %.', x #>> '{}',
          (select string_agg(slug, ', ' order by slug) from public.footprints) using errcode = 'foreign_key_violation';
      end if;
      val := x;
    else
      begin
        execute format('select to_jsonb(r) -> $2 from jsonb_populate_record(null::public.%I, $1) r', v_table)
          into val using jsonb_build_object(k, x), k;
      exception when others then
        raise exception 'update_product_specs: "%" is not a value % can take.', x #>> '{}', v_labels ->> k;
      end;
    end if;
    nw := jsonb_set(nw, array[k], val);
  end loop;

  -- a new sheet: the platform is the part's own, and material is copied
  if not v_has_row then
    if 'platform' = any (v_fields) and jsonb_typeof(nw -> 'platform') = 'null' and cardinality(v_plats) = 1 then
      nw := jsonb_set(nw, '{platform}', to_jsonb(v_plats[1]));
    end if;
    foreach k in array array['housing_material', 'material', 'guide_rod_material'] loop
      if k = any (v_fields) and v.material is not null then nw := jsonb_set(nw, array[k], to_jsonb(v.material)); end if;
    end loop;
  end if;

  foreach k in array v_fields loop
    if (nw -> k) is distinct from (cur -> k) then
      v_changed := v_changed || k;
      v_line := (v_labels ->> k) || ' ' || public.product_change_text('x', cur -> k) || ' → ' || public.product_change_text('x', nw -> k);
      v_changes := v_changes || jsonb_build_object('field', 'spec.' || k, 'label', v_labels ->> k, 'from', cur -> k, 'to', nw -> k, 'text', v_line);
      v_text := v_text || v_line;
      if k = any (c_fit) then v_critical := true; end if;
    end if;
  end loop;
  if cardinality(v_changed) = 0 then
    raise exception 'update_product_specs: nothing to change on "%": every value sent is the one already saved.', v.name;
  end if;

  -- ---------------------------------------------------------------- required
  select string_agg(v_labels ->> f, ', ') into v_s from unnest(v_fields) f
   where jsonb_typeof(nw -> f) = 'null' and (f = any (v_changed) or not v_has_row)
     and exists (select 1 from pg_catalog.pg_attribute a
                  where a.attrelid = v_tbl and a.attnum > 0 and not a.attisdropped and a.attnotnull
                    and a.attname = case f when 'platform' then 'platform_id' when 'footprint' then 'footprint_id' else f end
                    -- a new row may leave a defaulted column to its default
                    and (v_has_row or not a.atthasdef));
  if v_s is not null then
    raise exception 'update_product_specs: % is required on a % spec sheet and cannot be blank.', v_s, replace(v_cat, '_', ' ')
      using errcode = 'not_null_violation';
  end if;
  v_bad := '{}';
  for r in select f.field, f.only_when_field, f.only_when_values from public.spec_field_rules f
            where f.category = v.category and f.requirement = 'required'
              and f.field not in ('housing_material', 'material', 'guide_rod_material') order by f.sort_order loop
    v_holds := r.only_when_field is null or coalesce((nw ->> r.only_when_field) = any (r.only_when_values), false);
    v_held := v_has_row and (r.only_when_field is null or coalesce((cur ->> r.only_when_field) = any (r.only_when_values), false));
    -- refuse blanking it, or newly needing it; an old gap is left alone
    if v_holds and jsonb_typeof(nw -> r.field) = 'null' and (not v_held or jsonb_typeof(cur -> r.field) <> 'null') then
      v_bad := v_bad || ((v_labels ->> r.field) || case when r.only_when_field is null then ''
        else ' (needed because ' || (v_labels ->> r.only_when_field) || ' is ' || public.product_change_text('x', nw -> r.only_when_field) || ')' end);
    end if;
  end loop;
  if cardinality(v_bad) > 0 then
    raise exception 'update_product_specs: the % spec sheet needs: %. A required field cannot be left blank.', replace(v_cat, '_', ' '), array_to_string(v_bad, ', ')
      using errcode = 'not_null_violation';
  end if;

  -- ------------------------------------------------------- platform, lengths
  if v_cat in ('slide', 'barrel') then
    v_plat := coalesce(nw ->> 'platform', v_plats[1]);
    select pl.id, pl.name into v_plat_id, v_plat_name from public.platforms pl where pl.slug = v_plat;
    v_kind := v_cat;
    v_len := trim_scale((nw ->> (v_cat || '_length_in'))::numeric);
    if v_len is not null and (not v_has_row or 'platform' = any (v_changed) or (v_cat || '_length_in') = any (v_changed))
       and not exists (select 1 from public.platform_part_lengths l where l.platform_id = v_plat_id and l.part_kind = v_kind and l.length_in = v_len) then
      raise exception 'update_product_specs: no % % length of % in is registered (platform_part_lengths has no row for % + % in). Registered % % lengths: %.',
        v_plat_name, v_kind, v_len, v_plat_name, v_len, v_plat_name, v_kind,
        coalesce((select string_agg(trim_scale(l.length_in)::text, ', ' order by l.length_in) from public.platform_part_lengths l
                   where l.platform_id = v_plat_id and l.part_kind = v_kind), 'none')
        using errcode = 'foreign_key_violation';
    end if;
  elsif v_cat = 'recoil_spring' and 'slide_length_in' = any (v_changed) then
    v_len := trim_scale((nw ->> 'slide_length_in')::numeric);
    if not exists (select 1 from public.platform_part_lengths l join public.platforms pl on pl.id = l.platform_id
                    where pl.slug = any (v_plats) and l.part_kind = 'slide' and l.length_in = v_len) then
      raise exception 'update_product_specs: no slide length of % in is registered for % (platform_part_lengths has no row). Registered slide lengths: %.',
        v_len, array_to_string(v_plats, ', '),
        coalesce((select string_agg(distinct trim_scale(l.length_in)::text, ', ' order by trim_scale(l.length_in)::text) from public.platform_part_lengths l
                   join public.platforms pl on pl.id = l.platform_id where pl.slug = any (v_plats) and l.part_kind = 'slide'), 'none')
        using errcode = 'foreign_key_violation';
    end if;
  elsif v_cat = 'frame' and 'housing_class' = any (v_changed) then
    select pl.slug into v_s from public.housing_classes h join public.platforms pl on pl.id = h.platform_id
     where h.housing_class = nw ->> 'housing_class';
    if v_s is not null and not v_s = any (v_plats) then
      raise exception 'update_product_specs: the grip class "%" is for %, and this grip is listed for %.',
        nw ->> 'housing_class', v_s, array_to_string(v_plats, ', ');
    end if;
  end if;

  select public.product_data_status(v.id) into v_before;
  v_fit_before := public.product_fit_pairs(v.id);

  -- ---------------------------------------------------------------- write
  -- A slide or barrel moving platform takes the part with it. The guards on
  -- product_platforms are deferred, so both sides are in place when they run.
  set constraints all deferred;
  if v_cat in ('slide', 'barrel') and 'platform' = any (v_changed) and not (cardinality(v_plats) = 1 and v_plats[1] = v_plat) then
    delete from public.product_platforms pp where pp.product_id = v.id and pp.platform_id <> v_plat_id;
    insert into public.product_platforms (product_id, platform_id) values (v.id, v_plat_id) on conflict do nothing;
    v_impact := v_impact || ('The part moves from ' || array_to_string(v_plats, ', ') || ' to ' || v_plat ||
      ': the Armory, the parts catalog and the fit guides offer it for the new platform only.');
  end if;

  -- only the changed columns are named, so column triggers and defaults keep
  -- their meaning
  foreach k in array v_fields loop
    if not (k = any (v_changed) or (not v_has_row and jsonb_typeof(nw -> k) <> 'null')) then continue; end if;
    if k = 'platform' then
      v_cols := v_cols || jsonb_build_object('platform_id', (select pl.id from public.platforms pl where pl.slug = nw ->> k));
    elsif k = 'footprint' then
      v_cols := v_cols || jsonb_build_object('footprint_id', (select fp.id from public.footprints fp where fp.slug = nw ->> k));
    else
      v_cols := v_cols || jsonb_build_object(k, nw -> k);
    end if;
  end loop;

  begin
    if v_has_row then
      select string_agg(format('%I = n.%I', c, c), ', ') into v_set from jsonb_object_keys(v_cols) c;
      execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) n where t.product_id = $2', v_table, v_set, v_table)
        using v_cols, v.id;
    else
      v_cols := v_cols || jsonb_build_object('product_id', v.id, 'category', v.category);
      select string_agg(quote_ident(c), ', ') into v_list from jsonb_object_keys(v_cols) c;
      execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)', v_table, v_list, v_list, v_table)
        using v_cols;
    end if;
    set constraints all immediate;
  exception
    when check_violation then
      get stacked diagnostics v_cons = constraint_name, v_msg = message_text;
      v_s := case v_cons
        when 'slide_specs_port_count_matches_port_style' then 'Port style and port count go together: fill both, or clear both.'
        when 'slide_barrel_not_longer' then 'The barrel cannot be longer than the slide.'
        when 'slide_specs_short_barrel_means_comp' then 'A slide longer than its barrel has the comp style short_barrel.'
        when 'slide_specs_equal_length_port_means_ported' then 'A ported slide with a barrel of the same length has the comp style ported_barrel.'
        when 'slide_specs_bore_profile_valid' then 'Bore profile is standard or bull.'
        when 'barrel_specs_bore_profile_valid' then 'Bore profile is standard or bull.'
        when 'barrel_thread_consistency' then 'A threaded barrel needs its thread pitch.'
        when 'comp_thread_consistency' then 'A comp that needs a threaded barrel needs its thread pitch.'
        when 'comp_barrel_length_consistency' then 'A barrel length is only for a comp that comes with a barrel: clear it, or set Comes with barrel to yes.'
        when 'compensator_specs_mounting_type_check' then 'Mounting type is Set-Screw, O-Ring, Intra-Lok or Locking-Block.'
        when 'frame_rail_consistency' then 'A grip with a rail names its rail type; a grip without one has no rail type (or "none").'
        when 'light_laser_consistency' then 'A light without a laser has no laser colour: clear it.'
        when 'light_lumens_positive' then 'Lumens must be above 0.'
        when 'light_candela_positive' then 'Candela must be above 0.'
        when 'optic_dot_size_positive' then 'Dot size must be above 0.'
        when 'trigger_pull_range' then 'Pull weight is between 1 and 15 lb.'
        when 'magazine_specs_capacity' then 'Capacity must be above 0.'
        when 'magazine_specs_mag_style' then 'Style is Flush, Finger Extension or Extended.'
        when 'sight_specs_sight_position' then 'Position is front, rear or set.'
        when 'sight_specs_height' then 'Height is standard or suppressor.'
        when 'sight_specs_sight_type' then 'Type is night, fiber, night-fiber or plain.'
        else v_msg end;
      raise exception 'update_product_specs: %', v_s using errcode = 'check_violation';
    when foreign_key_violation then
      get stacked diagnostics v_cons = constraint_name, v_msg = message_text;
      select a.attname into v_col from pg_catalog.pg_constraint c
        join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
       where c.conrelid = v_tbl and c.conname = v_cons;
      if v_col is not null and v_col <> 'product_id' then
        raise exception 'update_product_specs: "%" is not one of the listed values for %.', nw ->> v_col, coalesce(v_labels ->> v_col, v_col)
          using errcode = 'foreign_key_violation';
      end if;
      raise exception 'update_product_specs: %', v_msg using errcode = 'foreign_key_violation';
  end;

  update public.products set updated_at = now() where id = v.id returning updated_at into v_new_updated;

  -- ---------------------------------------------------------------- impact
  v_fit_after := public.product_fit_pairs(v.id);
  for r in select b.key, b.value as was, v_fit_after -> b.key as now from jsonb_each(v_fit_before) b order by b.key loop
    -- the pairs themselves, never how many: equal counts can be different parts
    select count(*), array_agg(distinct e.value order by e.value) into v_n, v_in from jsonb_each_text(r.now) e where not r.was ? e.key;
    select count(*), array_agg(distinct e.value order by e.value) into v_n2, v_out from jsonb_each_text(r.was) e where not r.now ? e.key;
    if v_n + v_n2 > 0 then
      v_delta := true;
      select count(*) into v_n3 from jsonb_object_keys(r.was);
      v_impact := v_impact || (r.key || ' fit: ' || v_n3 || ' → ' || (v_n3 + v_n - v_n2) || ' pairs with this part (' || v_n || ' in, ' || v_n2 || ' out).' ||
        case when v_n > 0 then ' Now fits: ' || array_to_string(v_in[1:5], '; ') ||
          case when cardinality(v_in) > 5 then '; and ' || (cardinality(v_in) - 5) || ' more' else '' end || '.' else '' end ||
        case when v_n2 > 0 then ' No longer fits: ' || array_to_string(v_out[1:5], '; ') ||
          case when cardinality(v_out) > 5 then '; and ' || (cardinality(v_out) - 5) || ' more' else '' end || '.' else '' end);
    end if;
  end loop;
  if v_critical and not v_delta then
    v_impact := v_impact || 'Fit views: no pair with this part is added or removed.'::text;
  end if;
  for k in select f from unnest(v_changed) f where f in ('slide_length_in', 'barrel_length_in', 'platform', 'housing_class') loop
    v_s := null;
    if k = 'housing_class' then
      select string_agg(g.name, ', ' order by g.name) into v_s from public.guns g where g.housing_class in (cur ->> k, nw ->> k);
    elsif v_cat in ('slide', 'barrel', 'recoil_spring') then
      v_col := case when k = 'barrel_length_in' then 'barrel_length_in' else 'slide_length_in' end;
      if v_cat = 'barrel' then v_col := 'barrel_length_in'; end if;
      select string_agg(g.name, ', ' order by g.name) into v_s from public.guns g join public.platforms pl on pl.id = g.platform_id
       where pl.slug in (coalesce(cur ->> 'platform', v_plats[1]), coalesce(nw ->> 'platform', v_plats[1]))
         and case v_col when 'barrel_length_in' then g.barrel_length_in else g.slide_length_in end
             in ((cur ->> v_col)::numeric, (nw ->> v_col)::numeric);
    end if;
    if v_s is not null then
      v_line := 'Gun models matching the old or new ' || lower(v_labels ->> k) || ': ' || v_s || '.';
      if not v_line = any (v_impact) then v_impact := v_impact || v_line; end if;
    end if;
  end loop;
  if v_critical then
    select count(*) into v_n from public.builds b, jsonb_array_elements(b.parts_snapshot) e where b.status = 'approved' and e ->> 'refId' = v.id::text;
    select count(*) into v_n2 from public.guides g, jsonb_array_elements(g.parts_snapshot) e where e ->> 'refId' = v.id::text;
    select count(*) into v_n3 from public.gun_guides g, jsonb_array_elements(g.parts_snapshot) e where not g.is_removed and e ->> 'refId' = v.id::text;
    v_impact := v_impact || ('It is in ' || v_n || ' live builds, ' || v_n2 || ' Build Template entries and ' || v_n3 ||
      ' Armory builds. None is edited; pages that judge fit use the new values within the hour.');
  end if;

  -- --------------------------------------------------------------- warnings
  for r in select f.field, f.only_when_field from public.spec_field_rules f
            where f.category = v.category and f.only_when_field is not null order by f.sort_order loop
    if r.only_when_field = any (v_changed) and jsonb_typeof(nw -> r.field) <> 'null'
       and not coalesce((nw ->> r.only_when_field) = any (select unnest(f2.only_when_values) from public.spec_field_rules f2
                                                           where f2.category = v.category and f2.field = r.field), false) then
      v_warn := v_warn || ((v_labels ->> r.field) || ' still says ' || public.product_change_text('x', nw -> r.field) || ', which no longer applies with ' ||
        (v_labels ->> r.only_when_field) || ' ' || public.product_change_text('x', nw -> r.only_when_field) || '. Clear it if it is wrong.');
    end if;
  end loop;
  if v_cat = 'slide' then
    if (nw ->> 'port_style') is not null and coalesce(nw ->> 'barrel_included', 'false') <> 'true'
       and not exists (select 1 from public.barrel_slide_requirements b where b.slide_product_id = v.id) then
      v_warn := v_warn || 'A ported slide needs a matched barrel on record or "barrel included": the scheduled data check fails until it has one.'::text;
    end if;
    select string_agg(distinct s.required_spring_weight, ' / ') into v_s from public.slide_specs s
     where s.product_id <> v.id and s.platform_id = v_plat_id and s.slide_length_in = v_len
       and s.required_spring_weight is distinct from (nw ->> 'required_spring_weight');
    if v_s is not null then
      v_warn := v_warn || ('Other ' || v_plat_name || ' ' || v_len || ' in slides carry the recoil spring label "' || v_s ||
        '". One length carries one label: the scheduled data check fails until they match.');
    end if;
  end if;
  if 'platform' = any (v_changed) then
    select count(*) into v_n from public.barrel_slide_requirements b where b.barrel_product_id = v.id or b.slide_product_id = v.id;
    if v_n > 0 then
      v_warn := v_warn || ('This part has ' || v_n || ' matched barrel/slide row(s) recorded. They do nothing across platforms.');
    end if;
  end if;

  select public.product_data_status(v.id) into v_after;
  if coalesce((v_before ->> 'approved')::boolean, false) and not coalesce((v_after ->> 'approved')::boolean, false) then
    v_warn := v_warn || ('This change unapproves the part (missing: ' ||
      (select string_agg(m, ', ') from jsonb_array_elements_text(v_after -> 'missing') m) || ').');
  elsif not coalesce((v_before ->> 'approved')::boolean, false) and coalesce((v_after ->> 'approved')::boolean, false) then
    v_warn := v_warn || 'This change approves the part.'::text;
  end if;

  v_result := jsonb_build_object(
    'action', 'spec_edit', 'product_id', v.id, 'slug', v.slug,
    'changes', v_changes, 'warnings', to_jsonb(v_warn), 'impact', to_jsonb(v_impact),
    'approved_before', coalesce((v_before ->> 'approved')::boolean, false),
    'approved', coalesce((v_after ->> 'approved')::boolean, false), 'missing', coalesce(v_after -> 'missing', '[]'::jsonb),
    'updated_at', v_new_updated,
    'message', 'Changed the spec sheet of "' || v.name || '": ' || array_to_string(v_text, '; ') || '.');
  insert into public.product_changes (action, product_id, product_slug, product_name, detail, changed_by_role, changed_by_user)
  select 'spec_edit', v.id, v.slug, v.name,
         jsonb_build_object('changes', v_changes, 'warnings', to_jsonb(v_warn), 'impact', to_jsonb(v_impact)),
         c.caller_role, c.caller_user
    from public.photo_change_caller() c;

  if p_dry_run then
    raise exception 'update_product_specs: dry run, nothing was written' using errcode = 'P0DRY', detail = v_result::text;
  end if;
  return v_result;
end;
$$;
alter function public.update_product_specs(uuid, jsonb, timestamptz, boolean) owner to postgres;
revoke all on function public.update_product_specs(uuid, jsonb, timestamptz, boolean) from public, anon;
grant execute on function public.update_product_specs(uuid, jsonb, timestamptz, boolean) to authenticated, service_role;
