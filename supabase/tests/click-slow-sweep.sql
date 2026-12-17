-- link_clicks_classified's slow-sweep reason (*_click_slow_sweep.sql):
-- a referrer-less click from a user agent that hit MORE THAN 10 different
-- links with no referrer that UTC day, counting only rows every other rule
-- calls human. Reports only. Driven over fixture clicks on 2030-01-01/02;
-- everything rolls back.
--
--   11 links, no referrer, one day          all 11 slow-sweep
--   the same agent, a click WITH a referrer  human (a page click is never swept)
--   10 links, no referrer                    human (the boundary)
--   6 + 6 links over two days                human (per day)
--   12 links, every one with a referrer      human
--   11 clicks on ONE link, no referrer       human (links, not clicks)
--   10 human links + 1 burst-ip bot row      human (bot rows are not counted)
--   link_clicks_real                         excludes exactly the slow-sweep rows
--
-- Clicks are 20 minutes apart and each case sits on its own minute offset,
-- so the site-wide sweep-minute rule (5+ links in one minute) and burst-ua
-- never fire on the fixture.

begin;

create temp table t_prod (i int primary key, id uuid);

do $$
begin
  for i in 1..12 loop
    perform public.create_product(
      jsonb_build_object('brand', 'Sweepcheck', 'name', 'SS Part ' || i, 'category', 'other',
                         'part_type', 'test part', 'platforms', jsonb_build_array('p365'),
                         'url', 'https://example.com/ss-' || i, 'slug', 'ss-part-' || i),
      '[{"color":"Black","msrp":10,"image_url":"https://example.com/ss.jpg","is_default":true}]'::jsonb);
    insert into t_prod select i, p.id from public.products p where p.slug = 'ss-part-' || i;
  end loop;
  if (select count(*) from t_prod) <> 12 then
    raise exception 'fixture: expected 12 products, got %', (select count(*) from t_prod);
  end if;
end $$;

-- clk(case agent, day, minute offset, the i-th click, product index, referrer, is_bot, bot_reason)
create temp table t_clk (ua text, ts timestamptz, prod int, ref text, is_bot boolean, bot_reason text);

insert into t_clk
  -- sweeper: 11 links, no referrer, plus one page click
  select 'SS-sweeper', '2030-01-01 00:01+00'::timestamptz + (g * interval '20 minutes'), g, null, false, null
    from generate_series(1, 11) g
  union all select 'SS-sweeper', '2030-01-01 05:01+00', 12, '/parts/barrels/x', false, null
  -- ten: exactly 10 links
  union all select 'SS-ten', '2030-01-01 00:02+00'::timestamptz + (g * interval '20 minutes'), g, null, false, null
    from generate_series(1, 10) g
  -- split: 6 links on each of two days
  union all select 'SS-split', '2030-01-01 00:03+00'::timestamptz + (g * interval '20 minutes'), g, null, false, null
    from generate_series(1, 6) g
  union all select 'SS-split', '2030-01-02 00:03+00'::timestamptz + (g * interval '20 minutes'), g + 6, null, false, null
    from generate_series(1, 6) g
  -- ref: 12 links, all from a page
  union all select 'SS-ref', '2030-01-01 00:04+00'::timestamptz + (g * interval '20 minutes'), g, '/guides/x', false, null
    from generate_series(1, 12) g
  -- repeat: 11 clicks, one link
  union all select 'SS-repeat', '2030-01-01 00:05+00'::timestamptz + (g * interval '20 minutes'), 1, null, false, null
    from generate_series(1, 11) g
  -- mixed: 10 human links and an 11th that go.js already called a bot
  union all select 'SS-mixed', '2030-01-01 00:06+00'::timestamptz + (g * interval '20 minutes'), g, null, false, null
    from generate_series(1, 10) g
  union all select 'SS-mixed', '2030-01-01 05:06+00', 11, null, true, 'burst-ip';

insert into public.link_clicks (product_id, ts, referrer_path, user_agent, sec_fetch, is_bot, bot_reason)
  select p.id, c.ts, c.ref,
         'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 ' || c.ua,
         'navigate/?1', c.is_bot, c.bot_reason
    from t_clk c join t_prod p on p.i = c.prod;

create temp view t_v as
  select substring(user_agent from 'SS-[a-z]+$') as agent, *
    from public.link_clicks_classified
   where user_agent like '% SS-%';

do $$
declare n int;
begin
  -- sweeper: the 11 referrer-less clicks are slow-sweep, the page click is human
  select count(*) into n from t_v where agent = 'SS-sweeper' and reason = 'slow-sweep';
  if n <> 11 then raise exception 'sweeper: expected 11 slow-sweep rows, got %', n; end if;
  select count(*) into n from t_v where agent = 'SS-sweeper' and referrer_path is not null and human;
  if n <> 1 then raise exception 'sweeper: the click with a referrer must stay human (got %)', n; end if;
  select count(*) into n from t_v where agent = 'SS-sweeper' and reason = 'slow-sweep' and ua_day_targets <> 11;
  if n <> 0 then raise exception 'sweeper: ua_day_targets must read 11'; end if;

  -- every other agent: nothing swept
  select count(*) into n from t_v where agent <> 'SS-sweeper' and reason = 'slow-sweep';
  if n <> 0 then
    raise exception 'swept a reader: %', (select string_agg(distinct agent, ', ') from t_v where agent <> 'SS-sweeper' and reason = 'slow-sweep');
  end if;
  select count(*) into n from t_v where agent in ('SS-ten', 'SS-split', 'SS-ref', 'SS-repeat') and not human;
  if n <> 0 then raise exception 'the boundary, per-day, referrer and repeat cases must be all human (% not)', n; end if;
  select count(*) into n from t_v where agent = 'SS-mixed' and human;
  if n <> 10 then raise exception 'mixed: the 10 human rows must stay human (got %)', n; end if;
  select count(*) into n from t_v where agent = 'SS-mixed' and reason = 'burst-ip';
  if n <> 1 then raise exception 'mixed: the bot row keeps its own reason'; end if;

  -- no rule above slow-sweep fired on the fixture
  select count(*) into n from t_v where reason in ('burst-ua', 'sweep-minute', 'no-sec-fetch', 'not-navigate', 'no-user-activation');
  if n <> 0 then raise exception 'fixture tripped another rule (% rows)', n; end if;

  -- link_clicks_real is the human rows: no slow-sweep row in it
  select count(*) into n from public.link_clicks_real r join t_v v on v.id = r.id where v.reason = 'slow-sweep';
  if n <> 0 then raise exception 'link_clicks_real carries % slow-sweep rows', n; end if;
  select count(*) into n from public.link_clicks_real r join t_v v on v.id = r.id;
  if n <> (select count(*) from t_v where human) then raise exception 'link_clicks_real is not the human rows'; end if;

  -- privacy unchanged
  if has_table_privilege('anon', 'public.link_clicks_classified', 'select')
     or has_table_privilege('authenticated', 'public.link_clicks_classified', 'select') then
    raise exception 'link_clicks_classified readable by an API role';
  end if;

  raise notice 'click-slow-sweep: all cases pass';
end $$;

rollback;
