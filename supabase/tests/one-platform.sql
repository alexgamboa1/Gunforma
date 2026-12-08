-- One platform per part, except optics and lights
-- (20261209180000_one_platform_guard.sql). Fixtures through the real
-- create_product(); everything rolls back.
--
--   1. a comp on p365 + p320 is refused by create_product(), in words
--   2. an optic on p365 + p320 still saves, with two product_platforms rows
--   3. a light on both saves too
--   4. a second platform added straight to product_platforms for a one-
--      platform part is refused at commit (the deferred trigger)
--   5. the same insert for the optic is allowed
--   6. moving a two-platform optic to another category is refused

begin;

do $$
declare
  v_var constant jsonb := '[{"color":"Black","msrp":100,"image_url":"https://example.com/op.jpg","is_default":true}]';
  v_comp constant jsonb := '{"caliber":"9mm","comes_with_barrel":false,"mounting_type":"Set-Screw","port_design":"Top Port Only","requires_threaded_barrel":true,"thread_pitch":"1/2x28"}';
  v_n integer;
begin
  -- 1. a comp on two platforms
  begin
    perform public.create_product(
      '{"brand":"Oneplat","name":"OP Two Comp","category":"compensator","platforms":["p365","p320"],"url":"https://example.com/op-comp2","slug":"op-two-comp"}'::jsonb,
      v_var, v_comp);
    raise exception 'a compensator on two platforms was saved';
  exception when others then
    if sqlstate <> '23514' or sqlerrm not like '%a compensator belongs to one platform; only optics and lights cross. This one names 2%' then raise; end if;
    raise notice '1: refused — %', sqlerrm;
  end;

  -- 2. an optic on two platforms saves
  perform public.create_product(
    '{"brand":"Oneplat","name":"OP Two Optic","category":"optic","platforms":["p365","p320"],"url":"https://example.com/op-optic","slug":"op-two-optic"}'::jsonb,
    v_var);
  select count(*) into v_n from public.product_platforms pp join public.products p on p.id = pp.product_id where p.slug = 'op-two-optic';
  if v_n <> 2 then raise exception 'optic on two platforms: % product_platforms rows, want 2', v_n; end if;
  raise notice '2: optic saved on two platforms';

  -- 3. a light on two platforms saves
  perform public.create_product(
    '{"brand":"Oneplat","name":"OP Two Light","category":"light","platforms":["p365","p320"],"url":"https://example.com/op-light","slug":"op-two-light"}'::jsonb,
    v_var);
  select count(*) into v_n from public.product_platforms pp join public.products p on p.id = pp.product_id where p.slug = 'op-two-light';
  if v_n <> 2 then raise exception 'light on two platforms: % product_platforms rows, want 2', v_n; end if;
  raise notice '3: light saved on two platforms';

  -- a one-platform comp for the direct-write cases
  perform public.create_product(
    '{"brand":"Oneplat","name":"OP One Comp","category":"compensator","platforms":["p365"],"url":"https://example.com/op-comp1","slug":"op-one-comp"}'::jsonb,
    v_var, v_comp);
end $$;

-- 4. a second platform straight into product_platforms, for the comp
-- The write sits INSIDE the exception block, so the refusal's rollback
-- takes the row (and its queued check) with it.
do $$
begin
  begin
    insert into public.product_platforms (product_id, platform_id)
    select p.id, pl.id from public.products p, public.platforms pl where p.slug = 'op-one-comp' and pl.slug = 'p320';
    set constraints public.product_platforms_one_platform immediate;
    raise exception 'a second platform on a compensator was accepted';
  exception when others then
    if sqlstate <> '23514' or sqlerrm not like 'A compensator belongs to one platform; only optics and lights cross. This one is listed on %' then raise; end if;
    raise notice '4: refused — %', sqlerrm;
  end;
end $$;
set constraints public.product_platforms_one_platform deferred;

-- 5. the same for a one-platform optic is fine
do $$
declare v_id uuid;
begin
  perform public.create_product(
    '{"brand":"Oneplat","name":"OP One Optic","category":"optic","platforms":["p365"],"url":"https://example.com/op-optic1","slug":"op-one-optic"}'::jsonb,
    '[{"color":"Black","msrp":100,"image_url":"https://example.com/op.jpg","is_default":true}]'::jsonb);
  select id into v_id from public.products where slug = 'op-one-optic';
  insert into public.product_platforms (product_id, platform_id)
  select v_id, pl.id from public.platforms pl where pl.slug = 'p320';
  set constraints public.product_platforms_one_platform immediate;
  set constraints public.product_platforms_one_platform deferred;
  raise notice '5: second platform added to an optic';
end $$;

-- 6. a two-platform optic cannot become a compensator
do $$
begin
  begin
    update public.products set category = 'compensator' where slug = 'op-two-optic';
    set constraints public.products_one_platform immediate;
    raise exception 'a two-platform optic became a compensator';
  exception when others then
    if sqlstate <> '23514' then raise; end if;
    raise notice '6: refused — %', sqlerrm;
  end;
end $$;
set constraints public.products_one_platform deferred;

do $$ begin raise notice 'one platform guard: all assertions passed'; end $$;

rollback;
