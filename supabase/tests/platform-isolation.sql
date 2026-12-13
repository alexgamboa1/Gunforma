-- Platform isolation (20261209120000_platform_isolation.sql): P365 and P320
-- parts never match each other. Driven over fixtures created through the
-- real create_product(), on both platforms; everything rolls back.
--
--   pi-p365-grip     P365 XMACRO grip module
--   pi-p365-slide    P365 4.3in FUSE-length slide (the 12-slide leak)
--   pi-p365-barrel   P365 4.3in threaded 1/2x28 barrel
--   pi-p365-comp     P365 1/2x28 thread-on comp (the 10-comp leak)
--   pi-p320-grip     P320 XCarry grip module
--   pi-p320-slide    P320 3.9in slide
--   pi-p320-barrel   P320 3.9in threaded 1/2x28 barrel (needs the dropped
--                    barrel_length_valid CHECK)
--   pi-p320-comp     P320 1/2x28 thread-on comp
--
-- A cross-platform pair must produce NO ROW (not a "doesn't fit" row); a
-- same-platform pair keeps its verdict. Then the guards: a grip module filed
-- in the other platform's class is refused in words, and a product_platforms
-- row cannot be taken out from under its spec sheet.

begin;

do $$
declare
  v_var constant jsonb := '[{"color":"Black","msrp":100,"image_url":"https://example.com/pi.jpg","is_default":true}]';
  -- a slide variant names its cut (20261213120000_slide_optic_cut_required.sql)
  v_var_slide constant jsonb := '[{"color":"Black","msrp":100,"image_url":"https://example.com/pi.jpg","is_default":true,"optic_cut":"none"}]';
begin
  perform public.create_product(
    '{"brand":"Platiso","name":"PI P365 Grip","category":"frame","platforms":["p365"],"url":"https://example.com/pi-p365-grip","slug":"pi-p365-grip"}'::jsonb, v_var,
    '{"housing_class":"xmacro","has_rail":true,"grip_rail_type":"picatinny","grip_texture":"Standard"}'::jsonb);
  perform public.create_product(
    '{"brand":"Platiso","name":"PI P365 Slide","category":"slide","platforms":["p365"],"url":"https://example.com/pi-p365-slide","slug":"pi-p365-slide"}'::jsonb, v_var_slide,
    '{"slide_length_in":4.3,"barrel_length_in":4.3,"comp_style":"none","barrel_included":false,"comes_with_sights":false,"integrated_comp":false,"lightening_cuts":false,"has_lci":false,"required_spring_weight":"P365 FUSE Recoil Spring Assembly","threaded_barrel_ok":true}'::jsonb);
  perform public.create_product(
    '{"brand":"Platiso","name":"PI P365 Barrel","category":"barrel","platforms":["p365"],"url":"https://example.com/pi-p365-barrel","slug":"pi-p365-barrel"}'::jsonb, v_var,
    '{"barrel_length_in":4.3,"barrel_type":"threaded","thread_pitch":"1/2x28","caliber":"9mm","is_lci":false}'::jsonb);
  perform public.create_product(
    '{"brand":"Platiso","name":"PI P365 Comp","category":"compensator","platforms":["p365"],"url":"https://example.com/pi-p365-comp","slug":"pi-p365-comp"}'::jsonb, v_var,
    '{"caliber":"9mm","comes_with_barrel":false,"mounting_type":"Set-Screw","port_design":"Top Port Only","requires_threaded_barrel":true,"thread_pitch":"1/2x28"}'::jsonb);

  perform public.create_product(
    '{"brand":"Platiso","name":"PI P320 Grip","category":"frame","platforms":["p320"],"url":"https://example.com/pi-p320-grip","slug":"pi-p320-grip"}'::jsonb, v_var,
    '{"housing_class":"p320-xcarry","has_rail":true,"grip_rail_type":"picatinny","grip_texture":"Standard"}'::jsonb);
  perform public.create_product(
    '{"brand":"Platiso","name":"PI P320 Slide","category":"slide","platforms":["p320"],"url":"https://example.com/pi-p320-slide","slug":"pi-p320-slide"}'::jsonb, v_var_slide,
    '{"slide_length_in":3.9,"barrel_length_in":3.9,"comp_style":"none","barrel_included":false,"comes_with_sights":false,"integrated_comp":false,"lightening_cuts":false,"has_lci":false,"required_spring_weight":"P320 Carry Recoil Spring Assembly","threaded_barrel_ok":true}'::jsonb);
  perform public.create_product(
    '{"brand":"Platiso","name":"PI P320 Barrel","category":"barrel","platforms":["p320"],"url":"https://example.com/pi-p320-barrel","slug":"pi-p320-barrel"}'::jsonb, v_var,
    '{"barrel_length_in":3.9,"barrel_type":"threaded","thread_pitch":"1/2x28","caliber":"9mm","is_lci":false}'::jsonb);
  perform public.create_product(
    '{"brand":"Platiso","name":"PI P320 Comp","category":"compensator","platforms":["p320"],"url":"https://example.com/pi-p320-comp","slug":"pi-p320-comp"}'::jsonb, v_var,
    '{"caliber":"9mm","comes_with_barrel":false,"mounting_type":"Set-Screw","port_design":"Top Port Only","requires_threaded_barrel":true,"thread_pitch":"1/2x28"}'::jsonb);
end $$;

-- ---- The length spec's four proofs (claude/prompts/p320-length-checks.md),
-- for slides AND barrels, each on its own: P365 unchanged, P320 opened,
-- the registry still guards, lengths are per platform. barrel_specs has no
-- fit_tier column, so the tier half is asserted on slides only.
do $$
declare
  v_var constant jsonb := '[{"color":"Black","msrp":100,"image_url":"https://example.com/pi.jpg","is_default":true}]';
  -- a slide variant names its cut (20261213120000_slide_optic_cut_required.sql)
  v_var_slide constant jsonb := '[{"color":"Black","msrp":100,"image_url":"https://example.com/pi.jpg","is_default":true,"optic_cut":"none"}]';
  v_slide constant jsonb := '{"comp_style":"none","barrel_included":false,"comes_with_sights":false,"integrated_comp":false,"lightening_cuts":false,"has_lci":false,"required_spring_weight":"x","threaded_barrel_ok":true}';
  v_barrel constant jsonb := '{"barrel_type":"standard","caliber":"9mm","is_lci":false}';
  r record;
  v_class text; v_tier text;
begin
  -- 1. P365 3.7 saves -> xl, fit_tier xmacro
  perform public.create_product(('{"brand":"Platiso","name":"PI LP1 Slide","category":"slide","platforms":["p365"],"url":"https://example.com/lp1s","slug":"pi-lp1-slide"}')::jsonb, v_var_slide,
    v_slide || '{"slide_length_in":3.7,"barrel_length_in":3.7}');
  perform public.create_product(('{"brand":"Platiso","name":"PI LP1 Barrel","category":"barrel","platforms":["p365"],"url":"https://example.com/lp1b","slug":"pi-lp1-barrel"}')::jsonb, v_var,
    v_barrel || '{"barrel_length_in":3.7}');
  select s.slide_class, s.fit_tier into v_class, v_tier from public.slide_specs s join public.products p on p.id = s.product_id where p.slug = 'pi-lp1-slide';
  if v_class is distinct from 'xl' or v_tier is distinct from 'xmacro' then
    raise exception 'proof 1 slide: P365 3.7 got class % tier %, want xl / xmacro', v_class, v_tier;
  end if;
  if (select b.barrel_class from public.barrel_specs b join public.products p on p.id = b.product_id where p.slug = 'pi-lp1-barrel') is distinct from 'xl' then
    raise exception 'proof 1 barrel: P365 3.7 barrel did not take class xl';
  end if;
  raise notice 'proof 1: P365 3.7 slide -> xl/xmacro, barrel -> xl';

  -- 2. P320 3.9 saves -> p320-39in, fit_tier NULL (the fixtures above)
  select s.slide_class, s.fit_tier into v_class, v_tier from public.slide_specs s join public.products p on p.id = s.product_id where p.slug = 'pi-p320-slide';
  if v_class is distinct from 'p320-39in' or v_tier is not null then
    raise exception 'proof 2 slide: P320 3.9 got class % tier %, want p320-39in / NULL', v_class, v_tier;
  end if;
  if (select b.barrel_class from public.barrel_specs b join public.products p on p.id = b.product_id where p.slug = 'pi-p320-barrel') is distinct from 'p320-39in' then
    raise exception 'proof 2 barrel: P320 3.9 barrel did not take class p320-39in';
  end if;
  raise notice 'proof 2: P320 3.9 slide -> p320-39in/NULL, barrel -> p320-39in';

  -- 3. P320 4.7 refused, 4. P365 3.9 refused — slide and barrel each
  for r in select * from (values
      ('3 slide',  'slide',  'p320', 4.7, '%no SIG P320 slide is registered at 4.7%'),
      ('3 barrel', 'barrel', 'p320', 4.7, '%no SIG P320 barrel is registered at 4.7%'),
      ('4 slide',  'slide',  'p365', 3.9, '%no SIG P365 slide is registered at 3.9%'),
      ('4 barrel', 'barrel', 'p365', 3.9, '%no SIG P365 barrel is registered at 3.9%')
    ) t(proof, cat, plat, len, msg)
  loop
    begin
      perform public.create_product(
        jsonb_build_object('brand','Platiso','name','PI Proof '||r.proof,'category',r.cat,'platforms',jsonb_build_array(r.plat),
                           'url','https://example.com/proof','slug','pi-proof-'||replace(r.proof,' ','-')),
        case r.cat when 'slide' then v_var_slide else v_var end,
        case r.cat when 'slide' then v_slide || jsonb_build_object('slide_length_in',r.len,'barrel_length_in',r.len)
                   else v_barrel || jsonb_build_object('barrel_length_in',r.len) end);
      raise exception 'proof %: a % % % in was saved', r.proof, r.plat, r.cat, r.len;
    exception when others then
      if sqlerrm not like r.msg then raise; end if;
      raise notice 'proof %: refused — %', r.proof, sqlerrm;
    end;
  end loop;
end $$;

do $$
declare
  want record;
  got  text;
  n    integer;
begin
  -- The real P320 parts exist at their real lengths (the CHECKs are gone).
  if (select slide_class from public.slide_specs s join public.products p on p.id = s.product_id where p.slug = 'pi-p320-slide') is distinct from 'p320-39in'
  or (select barrel_class from public.barrel_specs b join public.products p on p.id = b.product_id where p.slug = 'pi-p320-barrel') is distinct from 'p320-39in' then
    raise exception 'P320 3.9in slide/barrel did not take class p320-39in';
  end if;

  -- An unregistered length is still refused: the registry is the rule now.
  begin
    perform public.create_product(
      '{"brand":"Platiso","name":"PI P320 Odd Barrel","category":"barrel","platforms":["p320"],"url":"https://example.com/pi-odd","slug":"pi-odd"}'::jsonb,
      '[{"color":"Black","msrp":100,"image_url":"https://example.com/pi.jpg","is_default":true}]'::jsonb,
      '{"barrel_length_in":4.0,"barrel_type":"standard","caliber":"9mm","is_lci":false}'::jsonb);
    raise exception 'a 4.0in P320 barrel was saved: the length registry let it through';
  exception when others then
    if sqlerrm not like '%no SIG P320 barrel is registered at 4.0%' then raise; end if;
  end;

  -- ---- same-platform pairs keep their verdicts
  for want in
    select * from (values
      ('sff', 'pi-p365-slide',  'pi-p365-grip',   'Slide overhangs the grip. Intentional and fine.'),
      ('sff', 'pi-p320-slide',  'pi-p320-grip',   'Flush fit.'),
      ('bsf', 'pi-p365-barrel', 'pi-p365-slide',  'fits'),
      ('bsf', 'pi-p320-barrel', 'pi-p320-slide',  'fits'),
      ('cbf', 'pi-p365-comp',   'pi-p365-barrel', 'fits'),
      ('cbf', 'pi-p320-comp',   'pi-p320-barrel', 'fits')
    ) t(view_name, left_slug, right_slug, expected)
  loop
    got := case want.view_name
      when 'sff' then (select f.verdict from public.v_slide_frame_fit f
                         join public.products a on a.id = f.slide_product_id join public.products b on b.id = f.frame_product_id
                        where a.slug = want.left_slug and b.slug = want.right_slug)
      when 'bsf' then (select f.fit_status from public.v_barrel_slide_fit f
                         join public.products a on a.id = f.barrel_product_id join public.products b on b.id = f.slide_product_id
                        where a.slug = want.left_slug and b.slug = want.right_slug)
      else            (select f.fit_status from public.v_comp_barrel_fit f
                         join public.products a on a.id = f.comp_product_id join public.products b on b.id = f.barrel_product_id
                        where a.slug = want.left_slug and b.slug = want.right_slug)
    end;
    if got is distinct from want.expected then
      raise exception '% % -> %: got %, expected %', want.view_name, want.left_slug, want.right_slug, coalesce(got, 'NO ROW'), want.expected;
    end if;
  end loop;

  -- ---- cross-platform pairs produce no row at all
  select count(*) into n
    from public.v_slide_frame_fit f
    join public.products s on s.id = f.slide_product_id
    join public.products g on g.id = f.frame_product_id
   where (s.slug like 'pi-p365-%' and g.slug like 'pi-p320-%')
      or (s.slug like 'pi-p320-%' and g.slug like 'pi-p365-%');
  if n > 0 then raise exception 'v_slide_frame_fit: % cross-platform rows (a P365 4.3in slide on a P320 grip, or the reverse)', n; end if;

  select count(*) into n
    from public.v_barrel_slide_fit f
    join public.products b on b.id = f.barrel_product_id
    join public.products s on s.id = f.slide_product_id
   where (b.slug like 'pi-p365-%' and s.slug like 'pi-p320-%')
      or (b.slug like 'pi-p320-%' and s.slug like 'pi-p365-%');
  if n > 0 then raise exception 'v_barrel_slide_fit: % cross-platform rows', n; end if;

  select count(*) into n
    from public.v_comp_barrel_fit f
    join public.products c on c.id = f.comp_product_id
    join public.products b on b.id = f.barrel_product_id
   where (c.slug like 'pi-p365-%' and b.slug like 'pi-p320-%')
      or (c.slug like 'pi-p320-%' and b.slug like 'pi-p365-%');
  if n > 0 then raise exception 'v_comp_barrel_fit: % cross-platform rows (a P365 1/2x28 comp on a P320 barrel, or the reverse)', n; end if;

  -- ---- guard: a grip module filed in the other platform's class
  begin
    perform public.create_product(
      '{"brand":"Platiso","name":"PI Wrong Grip A","category":"frame","platforms":["p365"],"url":"https://example.com/pi-wrong-a","slug":"pi-wrong-a"}'::jsonb,
      '[{"color":"Black","msrp":100,"image_url":"https://example.com/pi.jpg","is_default":true}]'::jsonb,
      '{"housing_class":"p320-xcarry","has_rail":true,"grip_rail_type":"picatinny","grip_texture":"Standard"}'::jsonb);
    raise exception 'a P365 grip module was saved in the p320-xcarry class';
  exception when check_violation then
    if sqlerrm not like '%P365 and P320 parts never mix%' then raise; end if;
  end;
  begin
    perform public.create_product(
      '{"brand":"Platiso","name":"PI Wrong Grip B","category":"frame","platforms":["p320"],"url":"https://example.com/pi-wrong-b","slug":"pi-wrong-b"}'::jsonb,
      '[{"color":"Black","msrp":100,"image_url":"https://example.com/pi.jpg","is_default":true}]'::jsonb,
      '{"housing_class":"xmacro","has_rail":true,"grip_rail_type":"picatinny","grip_texture":"Standard"}'::jsonb);
    raise exception 'a P320 grip module was saved in the xmacro class';
  exception when check_violation then
    if sqlerrm not like '%P365 and P320 parts never mix%' then raise; end if;
  end;

  -- ---- guard: moving a filed grip to the other platform's class
  begin
    update public.frame_specs set housing_class = 'xmacro'
     where product_id = (select id from public.products where slug = 'pi-p320-grip');
    raise exception 'a P320 grip module was moved into the xmacro class';
  exception when check_violation then null;
  end;

  -- ---- guard: a product_platforms row taken out from under its spec sheet
  begin
    delete from public.product_platforms
     where product_id = (select id from public.products where slug = 'pi-p320-barrel');
    set constraints public.product_platforms_keep_spec_platform immediate;
    raise exception 'a P320 barrel lost its P320 listing';
  exception when check_violation then null;
  end;
  set constraints public.product_platforms_keep_spec_platform deferred;

  raise notice 'platform isolation: all assertions passed';
end $$;

rollback;
