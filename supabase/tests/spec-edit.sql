-- Editing a spec sheet from the Edit part page (update_product_specs(),
-- 2026-12-21), on the replayed database. Everything is rolled back.
--
--   - one optional field saves alone, with an audit row holding old and new;
--   - a required column is never blanked, per table, and by name;
--   - a length with no platform_part_lengths row is refused in words;
--   - a fit-critical change lists its impact, and the fit view moves by it;
--   - a swap that leaves the pair COUNT alone names what came in and what
--     went out, and "no pair" prints only when no pair moved;
--   - keys of another category and derived columns are refused by name;
--   - stale updated_at, a non-admin and anon are refused; a dry run writes
--     nothing;
--   - History's revert writes a new row; one that would blank a required
--     field is refused;
--   - a part with no sheet gets one under the same rules;
--   - a slide moves platform with its part; a direct SQL spec write moves
--     products.updated_at.
begin;

create temp table t_ids (k text primary key, id uuid) on commit drop;

-- the refusal of one call, or 'it ran'
create function pg_temp.refusal(p uuid, ch jsonb, p_dry boolean default false) returns text language plpgsql as $f$
begin
  perform public.update_product_specs(p, ch, (select updated_at from public.products where id = p), p_dry);
  return 'it ran';
exception when others then return sqlerrm;
end $f$;
create function pg_temp.save(p uuid, ch jsonb) returns jsonb language sql as $f$
  select public.update_product_specs(p, ch, (select updated_at from public.products where id = p))
$f$;
create function pg_temp.expect(msg text, pattern text, what text) returns void language plpgsql as $f$
begin
  if msg not like pattern then raise exception '%: got "%"', what, msg; end if;
end $f$;
create function pg_temp.id(key text) returns uuid language sql as $f$ select id from t_ids where k = key $f$;

do $$
declare
  p record;
begin
  for p in select * from (values
    ('slide', 'slide', 'p365', '{"slide_length_in":3.1,"barrel_length_in":3.1,"comp_style":"none","barrel_included":false,"comes_with_sights":false,"integrated_comp":false,"lightening_cuts":false,"has_lci":false,"required_spring_weight":"Spec Test Spring","threaded_barrel_ok":true}'),
    ('barrel', 'barrel', 'p365', '{"barrel_length_in":3.1,"barrel_type":"standard","caliber":"9mm","is_lci":false}'),
    -- fits only once the slide is 3.7: the swap a pair COUNT cannot see
    ('barrel37', 'barrel', 'p365', '{"barrel_length_in":3.7,"barrel_type":"standard","caliber":"9mm","is_lci":false}'),
    ('frame', 'frame', 'p365', '{"housing_class":"xmacro","has_rail":false,"grip_texture":"stipple"}'),
    ('optic', 'optic', 'p365', null),
    ('comp', 'compensator', 'p365', '{"caliber":"9mm","mounting_type":"Set-Screw","requires_threaded_barrel":false,"comes_with_barrel":false,"port_design":"single"}'),
    ('magrel', 'mag_release', 'p365', '{"caliber":"9mm","style":"extended","texture":"checkered"}'),
    ('pad', 'basepad', 'p365', null)
  ) t(k, cat, plat, specs) loop
    perform public.create_product(
      jsonb_build_object('brand', 'Spectest', 'name', 'Spec Test ' || p.k, 'category', p.cat, 'platforms', jsonb_build_array(p.plat),
        'url', 'https://example.com/spec-' || p.k, 'slug', 'spec-test-' || p.k, 'description', 'Fixture.', 'material_family', 'Steel'),
      jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('color', 'Black', 'msrp', 10, 'image_url', 'https://example.com/spec-' || p.k || '.jpg', 'is_default', true,
        'optic_cut', case when p.cat = 'slide' then 'none' end))),
      p.specs::jsonb);
    insert into t_ids select p.k, id from public.products where slug = 'spec-test-' || p.k;
  end loop;
  -- the optic gets its sheet here, directly: create_product() needs 19 fields
  insert into public.optic_specs (product_id, category, footprint_id)
  select pg_temp.id('optic'), 'optic', id from public.footprints order by slug limit 1;
end $$;

do $$
declare
  s uuid := pg_temp.id('slide'); b uuid := pg_temp.id('barrel'); f uuid := pg_temp.id('frame'); o uuid := pg_temp.id('optic');
  c uuid := pg_temp.id('comp'); m uuid := pg_temp.id('magrel'); pad uuid := pg_temp.id('pad');
  before jsonb; after jsonb; r jsonb; e jsonb; ch jsonb; x jsonb; msg text; det text; n int; n2 int; ts timestamptz; k text;
begin
  -- ------------------------------------------- one optional field, alone
  select to_jsonb(t) into before from public.barrel_specs t where product_id = b;
  r := pg_temp.save(b, '{"requires_slide_text": "Fixture slides only."}');
  select to_jsonb(t) into after from public.barrel_specs t where product_id = b;
  if (before - 'requires_slide_text') is distinct from (after - 'requires_slide_text') or after ->> 'requires_slide_text' <> 'Fixture slides only.' then
    raise exception 'one-field edit changed more than the field: % -> %', before, after;
  end if;
  if not exists (select 1 from public.product_changes where product_id = b and action = 'spec_edit'
                  and detail -> 'changes' -> 0 ->> 'field' = 'spec.requires_slide_text'
                  and detail -> 'changes' -> 0 -> 'from' = 'null'::jsonb
                  and detail -> 'changes' -> 0 ->> 'to' = 'Fixture slides only.') then
    raise exception 'audit row for the spec edit is missing';
  end if;
  perform pg_temp.expect(pg_temp.refusal(b, '{"requires_slide_text": "Fixture slides only."}'), '%nothing to change%', 'no-op');

  -- ------------------------------------------- required, per table
  perform pg_temp.expect(pg_temp.refusal(s, '{"slide_length_in": ""}'), 'update_product_specs: Slide length% is required%', 'blank slide length');
  perform pg_temp.expect(pg_temp.refusal(s, '{"comp_style": null}'), '%is required on a slide spec sheet%', 'blank comp style');
  perform pg_temp.expect(pg_temp.refusal(s, '{"platform": ""}'), '%is required on a slide spec sheet%', 'blank slide platform');
  perform pg_temp.expect(pg_temp.refusal(b, '{"barrel_type": ""}'), '%is required on a barrel spec sheet%', 'blank barrel type');
  perform pg_temp.expect(pg_temp.refusal(b, '{"barrel_length_in": ""}'), '%is required on a barrel spec sheet%', 'blank barrel length');
  perform pg_temp.expect(pg_temp.refusal(f, '{"housing_class": ""}'), '%is required on a frame spec sheet%', 'blank grip class');
  perform pg_temp.expect(pg_temp.refusal(o, '{"footprint": ""}'), '%is required on a optic spec sheet%', 'blank footprint');
  perform pg_temp.expect(pg_temp.refusal(m, '{"caliber": ""}'), '%is required on a mag release spec sheet%', 'blank caliber');
  perform pg_temp.expect(pg_temp.refusal(c, '{"comes_with_barrel": null}'), '%is required on a compensator spec sheet%', 'blank defaulted column');
  -- required by the rules though the column allows NULL
  perform pg_temp.expect(pg_temp.refusal(s, '{"has_lci": null}'), '%the slide spec sheet needs:%cannot be left blank%', 'blank rule-required field');
  -- newly needed because of another change
  perform pg_temp.expect(pg_temp.refusal(b, '{"barrel_type": "threaded"}'), '%needs:%Thread pitch% (needed because%', 'threaded without pitch');

  -- ------------------------------------------- a gap already there blocks nothing
  -- (the comp has no thread pitch, which its rules require)
  perform pg_temp.save(c, '{"port_design": "double"}');

  -- ------------------------------------------- lengths
  msg := pg_temp.refusal(s, '{"slide_length_in": 4.9}', true);
  perform pg_temp.expect(msg, 'update_product_specs: no SIG P365 slide length of 4.9 in is registered (platform_part_lengths has no row for SIG P365 + 4.9 in). Registered %: 3.1, 3.7, 4.3.', 'unregistered slide length');
  perform pg_temp.expect(pg_temp.refusal(b, '{"barrel_length_in": 4.9}'), '%no SIG P365 barrel length of 4.9 in is registered%', 'unregistered barrel length');
  perform pg_temp.expect(pg_temp.refusal(s, '{"platform": "p320"}'), '%no SIG P320 slide length of 3.1 in is registered%', 'platform without the length');

  -- ------------------------------------------- constraints, in words
  perform pg_temp.expect(pg_temp.refusal(s, '{"port_style": "e-port"}'), '%spec sheet needs:%', 'port style without count');
  perform pg_temp.expect(pg_temp.refusal(s, '{"port_count": 1}'), '%Port style and port count go together%', 'count without style');
  perform pg_temp.expect(pg_temp.refusal(s, '{"slide_length_in": 3.7}'), '%comp style short_barrel%', 'longer slide, no comp');
  perform pg_temp.expect(pg_temp.refusal(s, '{"port_style": "nope", "port_count": 1, "comp_style": "ported_barrel"}'), '%"nope" is not one of the listed values%', 'unknown port style');
  perform pg_temp.expect(pg_temp.refusal(s, '{"comp_style": "big"}'), '%"big" is not a value %', 'unknown enum');
  perform pg_temp.expect(pg_temp.refusal(s, '{"slide_length_in": "long"}'), '%"long" is not a value %', 'not a number');
  perform pg_temp.expect(pg_temp.refusal(o, '{"footprint": "nope"}'), '%no footprint "nope"%', 'unknown footprint');

  -- ------------------------------------------- refused by name
  msg := pg_temp.refusal(s, '{"slide_class": "xl", "fit_tier": "fuse", "is_comped_or_ported": true, "thread_pitch": "x", "product_id": "x"}');
  perform pg_temp.expect(msg, '%slide_class (set automatically%', 'slide_class');
  perform pg_temp.expect(msg, '%fit_tier (set automatically%', 'fit_tier');
  perform pg_temp.expect(msg, '%is_comped_or_ported (computed%', 'generated column');
  perform pg_temp.expect(msg, '%thread_pitch (not a field of a slide spec sheet)%', 'barrel key on a slide');
  perform pg_temp.expect(msg, '%product_id (it decides%', 'product_id');
  perform pg_temp.expect(pg_temp.refusal(b, '{"barrel_class": "xl"}'), '%barrel_class (set automatically%', 'barrel_class');
  perform pg_temp.expect(pg_temp.refusal(f, '{"fit_tier": "fuse", "palm_swell": true}'), '%fit_tier (set by a migration%palm_swell (not on the form)%', 'frame locked');
  perform pg_temp.expect(pg_temp.refusal(o, '{"housing_material": "x"}'), '%follows the part''s Material%', 'material mirror');

  -- ------------------------------------------- dry run writes nothing
  select jsonb_build_object('row', (select to_jsonb(t) from public.slide_specs t where product_id = s), 'ts', (select updated_at from public.products where id = s),
    'audit', (select count(*) from public.product_changes), 'pp', (select jsonb_agg(platform_id) from public.product_platforms where product_id = s)) into before;
  -- fit-critical: 3.1 -> 3.7 slide and barrel. The grip needs 3.7 or longer.
  select count(*) into n from public.v_slide_frame_fit where fits and slide_product_id = s;
  select count(*) into n2 from public.v_barrel_slide_fit where fit_status = 'fits' and slide_product_id = s;
  msg := null; det := null;
  begin
    perform public.update_product_specs(s, '{"slide_length_in": 3.7, "barrel_length_in": 3.7}', (select updated_at from public.products where id = s), true);
  exception when sqlstate 'P0DRY' then msg := sqlerrm; get stacked diagnostics det = pg_exception_detail; end;
  if det is null then raise exception 'fit-critical dry run did not pass'; end if;
  if not exists (select 1 from jsonb_array_elements_text((det::jsonb) -> 'impact') i where i like 'Slide and grip fit: ' || n || ' → ' || (n + 1) || ' pairs%(1 in, 0 out)%Now fits: Spectest Spec Test frame.')
     or not exists (select 1 from jsonb_array_elements_text((det::jsonb) -> 'impact') i where i like 'It is in 0 live builds%') then
    raise exception 'impact list: %', (det::jsonb) -> 'impact';
  end if;
  -- one barrel in and one out: the count does not move, the set does
  if not exists (select 1 from jsonb_array_elements_text((det::jsonb) -> 'impact') i
                  where i like 'Barrel and slide fit:%Now fits:%Spectest Spec Test barrel37%No longer fits:%Spectest Spec Test barrel%') then
    raise exception 'the barrel swap (count unchanged, set moved) is not in the impact list: %', (det::jsonb) -> 'impact';
  end if;
  select jsonb_build_object('row', (select to_jsonb(t) from public.slide_specs t where product_id = s), 'ts', (select updated_at from public.products where id = s),
    'audit', (select count(*) from public.product_changes), 'pp', (select jsonb_agg(platform_id) from public.product_platforms where product_id = s)) into after;
  if before is distinct from after then raise exception 'the dry run wrote: % -> %', before, after; end if;

  perform pg_temp.save(s, '{"slide_length_in": 3.7, "barrel_length_in": 3.7}');
  if (select count(*) from public.v_slide_frame_fit where fits and slide_product_id = s) <> n + 1 then raise exception 'slide-grip pairs did not move as predicted'; end if;
  if (select count(*) from public.v_barrel_slide_fit where fit_status = 'fits' and slide_product_id = s) <> n2 then raise exception 'barrel pairs did not move as predicted'; end if;
  if exists (select 1 from public.v_barrel_slide_fit where fit_status = 'fits' and slide_product_id = s and barrel_product_id = b)
     or not exists (select 1 from public.v_barrel_slide_fit where fit_status = 'fits' and slide_product_id = s and barrel_product_id = pg_temp.id('barrel37')) then
    raise exception 'the barrels did not swap as predicted';
  end if;

  if (select slide_class from public.slide_specs where product_id = s) <> (select part_class from public.platform_part_lengths l join public.platforms pl on pl.id = l.platform_id where pl.slug = 'p365' and part_kind = 'slide' and length_in = 3.7) then
    raise exception 'slide_class did not follow the length';
  end if;

  -- only the barrels swap (the slide stays 3.7): "no pair" would be false
  det := null;
  begin
    perform public.update_product_specs(s, '{"barrel_length_in": 3.1, "comp_style": "short_barrel"}', (select updated_at from public.products where id = s), true);
  exception when sqlstate 'P0DRY' then get stacked diagnostics det = pg_exception_detail; end;
  if det is null or (det::jsonb ->> 'impact') like '%no pair with this part%'
     or not exists (select 1 from jsonb_array_elements_text((det::jsonb) -> 'impact') i
                     where i like 'Barrel and slide fit:%Now fits:%Spectest Spec Test barrel%No longer fits:%Spectest Spec Test barrel37%') then
    raise exception 'a barrel-only swap reads as no change: %', (det::jsonb) -> 'impact';
  end if;
  -- a fit-critical field that moves no pair says so
  det := null;
  begin
    perform public.update_product_specs(s, '{"ported_barrel_ok": true}', (select updated_at from public.products where id = s), true);
  exception when sqlstate 'P0DRY' then get stacked diagnostics det = pg_exception_detail; end;
  if det is null or (det::jsonb ->> 'impact') not like '%no pair with this part is added or removed%' then
    raise exception 'an edit that moves no pair does not say so: %', (det::jsonb) -> 'impact';
  end if;

  -- ------------------------------------------- revert is an ordinary edit
  e := public.part_history(s) -> 0;
  if e ->> 'action' <> 'spec_edit' or e ->> 'kind' <> 'part' then raise exception 'history entry: %', e; end if;
  ch := '{}'::jsonb;
  for x in select * from jsonb_array_elements(e -> 'changes') loop ch := ch || jsonb_build_object(replace(x ->> 'field', 'spec.', ''), x -> 'from'); end loop;
  select count(*) into n from public.product_changes where product_id = s;
  perform pg_temp.save(s, ch);
  if (select slide_length_in from public.slide_specs where product_id = s) <> 3.1 then raise exception 'revert did not restore the length'; end if;
  if (select count(*) from public.product_changes where product_id = s) <> n + 1 then raise exception 'revert did not write a new audit row'; end if;
  -- filling a gap, then reverting it: blank again is refused
  perform pg_temp.save(c, '{"thread_pitch": "1/2x28"}');
  perform pg_temp.expect(pg_temp.refusal(c, '{"thread_pitch": null}'), '%needs:%Thread pitch%cannot be left blank%', 'revert to a blank required field');

  -- ------------------------------------------- a slide moves platform with its part
  r := pg_temp.save(s, '{"platform": "p320", "slide_length_in": 3.9, "barrel_length_in": 3.9}');
  if (select array_agg(pl.slug) from public.product_platforms pp join public.platforms pl on pl.id = pp.platform_id where pp.product_id = s) <> array['p320'] then
    raise exception 'the part did not move with its sheet';
  end if;
  if not exists (select 1 from jsonb_array_elements_text(r -> 'impact') i where i like 'The part moves from p365 to p320%') then raise exception 'move not listed: %', r -> 'impact'; end if;
  set constraints all immediate;
  set constraints all deferred;
  perform pg_temp.save(s, '{"platform": "p365", "slide_length_in": 3.1, "barrel_length_in": 3.1}');

  -- ------------------------------------------- a part with no sheet
  if exists (select 1 from public.basepad_specs where product_id = pad) then raise exception 'fixture: the basepad has a sheet'; end if;
  perform pg_temp.expect(pg_temp.refusal(pad, '{"capacity_change": 2}'), '%the basepad spec sheet needs:%', 'new sheet missing required');
  perform pg_temp.save(pad, jsonb_build_object('capacity_change', 2,
    'basepad_type', (select basepad_type from public.basepad_types order by 1 limit 1), 'fits_mag_type', (select mag_type from public.mag_types order by 1 limit 1)));
  if (select capacity_change from public.basepad_specs where product_id = pad) <> 2 then raise exception 'new sheet not saved'; end if;

  -- ------------------------------------------- stale, and other writers
  msg := null;
  begin perform public.update_product_specs(b, '{"bore_profile": "bull"}', '2000-01-01T00:00:00Z'); exception when others then msg := sqlerrm; end;
  perform pg_temp.expect(coalesce(msg, 'it ran'), '%changed since you opened it%Reload the page%', 'stale updated_at');
  -- now() is one value per transaction: backdate the part with its trigger off
  set constraints all immediate;
  alter table public.products disable trigger products_updated_at;
  update public.products set updated_at = '2000-01-01T00:00:00Z' where id = b;
  alter table public.products enable trigger products_updated_at;
  select updated_at into ts from public.products where id = b;
  update public.barrel_specs set requires_slide_text = 'By SQL.' where product_id = b;
  if (select updated_at from public.products where id = b) = ts then raise exception 'a direct spec write did not move products.updated_at'; end if;
end $$;

-- ------------------------------------------- who may call
do $$
declare u uuid := gen_random_uuid(); msg text;
begin
  insert into auth.users (id, email) values (u, 'spec.editor@example.com');
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', u)::text, true);
  set local role authenticated;
  begin perform public.update_product_specs('00000000-0000-0000-0000-000000000000', '{"caliber": "9mm"}', now()); exception when others then msg := sqlerrm; end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  if msg is null or msg not like '%admin or service_role only%' then raise exception 'non-admin: got %', coalesce(msg, 'it ran'); end if;
  if has_function_privilege('anon', 'public.update_product_specs(uuid,jsonb,timestamptz,boolean)', 'execute') then raise exception 'anon may execute update_product_specs'; end if;
  raise notice 'spec-edit: all cases passed';
end $$;

rollback;
