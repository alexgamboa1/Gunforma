-- /go/ bot gate: bot_reason, a burst index, and one classified view that
-- every click number reads.
--
-- APPLY ONLY AFTER THE go.js THAT SENDS bot_reason IS LIVE (CLAUDE.md,
-- "Branches and PRs": code first, then migration). Until then go.js's
-- PGRST204 ladder drops bot_reason and writes the row without it (the
-- "no-reason" rung), and its burst read uses user_agent and ts, which exist
-- today. A reader's row never carries bot_reason, so a reader's insert is
-- byte-for-byte what it was.
--
-- WHY. link_clicks for the 30 days to 2026-12-16: 5,857 rows, 5,158 with
-- is_bot = false — and most of those were not people. One "Chrome/152 on
-- Windows" made 858 clicks on 675 links over 10 days, up to 83 a minute;
-- one "Chrome/131" made 613 with no Sec-Fetch headers at all. go.js
-- redirected every one of them to the retailer, so Awin counted them as our
-- clicks. go.js now judges each request first (classifyClick in
-- netlify/edge-functions/_lib/go-bot.mjs) and a bot gets a plain page with
-- the retailer's link instead of the redirect. Every request is still
-- logged; this file is the reporting half.
--
-- THREE THINGS:
--
--   link_clicks.bot_reason  which rule called the click a bot, written by
--     go.js: ua-missing, ua-pattern, no-sec-fetch, not-navigate,
--     no-user-activation, burst-ua, burst-ip. NULL on a reader's click and
--     on every row before this file. Nothing here rewrites a row: is_bot on
--     the old rows stays what the user-agent rule said on the day.
--
--   idx_link_clicks_ua_ts  (user_agent, ts): go.js counts a user agent's
--     clicks in the trailing minute on every click, in parallel with the
--     link lookup. Without it that read is a scan of the table.
--
--   link_clicks_classified  every row, with `reason` (NULL = human) and
--     `human`. The view RE-RUNS the rules over every row, old ones too, so
--     the numbers before the gate existed are human-only by the same
--     definition as the numbers after it:
--       unknown             is_bot NULL — before 2026-10-15, never human
--       <bot_reason>        is_bot true: go.js's reason, or ua-missing /
--                           ua-pattern for a row from before bot_reason
--       no-sec-fetch        a Chrome-family (>= 80) or Firefox (>= 90) user
--                           agent and no Sec-Fetch-Mode
--       not-navigate        Sec-Fetch-Mode present and not navigate
--       no-user-activation  navigate without Sec-Fetch-User on a non-WebKit
--                           user agent (WebKit never sends it)
--       burst-ua            more than 5 clicks from one user agent in the
--                           trailing 60 seconds, this one counted — go.js's
--                           BURST_PER_MINUTE; scripts/go-gate.test.mjs fails
--                           if the two numbers differ
--       sweep-minute        a minute holding clicks on five or more
--                           different targets, site-wide — link_clicks_real's
--                           rule since 2026-10-15, kept
--     The order is go.js's, so a row's reason is the rule go.js would have
--     named. burst-ip cannot be re-run (no IP is stored); it survives only
--     as a bot_reason go.js wrote.
--
--   link_clicks_real  is now `select … from link_clicks_classified where
--     human`. Same name, same columns (bot_reason appended), so everything
--     that already reads "the real clicks" reads the human ones.
--
-- Both views: security_invoker, every grant revoked, service_role only —
-- link_clicks' own privacy.

alter table public.link_clicks add column if not exists bot_reason text;

comment on column public.link_clicks.bot_reason is
  'Which rule of go.js''s classifyClick (netlify/edge-functions/_lib/go-bot.mjs) called this click a bot: ua-missing, ua-pattern, no-sec-fetch, not-navigate, no-user-activation, burst-ua or burst-ip. A bot got a plain page with the retailer link, not the redirect. NULL on a reader''s click and on every row before 2026-12-16.';

create index if not exists idx_link_clicks_ua_ts on public.link_clicks (user_agent, ts);

create or replace view public.link_clicks_classified with (security_invoker = true) as
  with w as (
    select c.*,
           count(*) over (partition by c.user_agent order by c.ts
                          range between interval '60 seconds' preceding and current row) as ua_last_minute,
           nullif(split_part(c.sec_fetch, '/', 1), '') as sf_mode,
           nullif(split_part(c.sec_fetch, '/', 2), '') as sf_user
      from public.link_clicks c
  ), sweep as (
    select date_trunc('minute', ts) as mi,
           count(distinct coalesce(link_id, product_id)) as targets
      from public.link_clicks
     group by 1
  ), k as (
    select w.*,
           case
             when w.is_bot is null then 'unknown'
             when w.is_bot then coalesce(w.bot_reason,
                    case when w.user_agent is null then 'ua-missing' else 'ua-pattern' end)
             when w.sf_mode is null
                  and (coalesce(substring(w.user_agent from 'Chrome/(\d+)')::int, 0) >= 80
                       or coalesce(substring(w.user_agent from 'Firefox/(\d+)')::int, 0) >= 90)
               then 'no-sec-fetch'
             when w.sf_mode is not null and lower(w.sf_mode) <> 'navigate' then 'not-navigate'
             when w.sf_mode is not null and w.sf_user is null
                  and not (w.user_agent like '%AppleWebKit%' and w.user_agent not like '%Chrome/%')
               then 'no-user-activation'
             when w.ua_last_minute > 5 then 'burst-ua'
             when s.targets >= 5 then 'sweep-minute'
           end as reason
      from w
      join sweep s on s.mi = date_trunc('minute', w.ts)
  )
  select id, link_id, product_id, ts, referrer_path, user_agent, sec_fetch, is_bot,
         source, section, bot_reason, ua_last_minute::int as ua_last_minute,
         reason, (reason is null) as human
    from k;

comment on view public.link_clicks_classified is
  'Every link_clicks row with reason (NULL = human) and human. Re-runs go.js''s bot rules over every row, old ones included, so a number from before the 2026-12-16 gate is human-only by the same definition as one after it: unknown (is_bot NULL), the row''s bot_reason (or ua-missing / ua-pattern), no-sec-fetch, not-navigate, no-user-activation, burst-ua (more than 5 clicks a minute from one user agent), sweep-minute (5+ targets in one minute). Report human clicks by default (link_clicks_real is this view''s human rows). service_role only.';

revoke all on public.link_clicks_classified from public, anon, authenticated;
grant select on public.link_clicks_classified to service_role;

-- create or replace may only append columns: the ten existing ones keep
-- their order and bot_reason is added at the end. Grants are kept.
create or replace view public.link_clicks_real with (security_invoker = true) as
  select id, link_id, product_id, ts, referrer_path, user_agent, sec_fetch, is_bot,
         source, section, bot_reason
    from public.link_clicks_classified
   where human;

comment on view public.link_clicks_real is
  'The human clicks: link_clicks_classified where human. Report clicks from here (or from link_clicks_classified, which says why each other row is not human), never from link_clicks. security_invoker: the caller needs SELECT on link_clicks, which only service_role holds.';

revoke all on public.link_clicks_real from public, anon, authenticated;
grant select on public.link_clicks_real to service_role;

-- Read back (CLAUDE.md, "A green result is not evidence the work happened"):
--
--   select reason, count(*) from public.link_clicks_classified
--    where ts > now() - interval '30 days' group by 1 order by 2 desc;
--   -- 2026-12-16, rolled back on production before this was applied:
--   -- human 3,037 · no-sec-fetch 1,161 · burst-ua 745 · ua-pattern 506 ·
--   -- unknown 193 · sweep-minute 184 · no-user-activation 31
--
--   select has_table_privilege('anon', 'public.link_clicks_classified', 'select'),
--          has_table_privilege('authenticated', 'public.link_clicks_real', 'select');
--   -- false, false
