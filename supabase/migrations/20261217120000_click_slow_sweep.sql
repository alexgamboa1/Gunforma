-- link_clicks_classified: a "slow-sweep" reason. REPORTS ONLY — /go/ does
-- not change and nobody is sent to the bot page by this rule (Alex,
-- 2026-12-16: "don't send any real reader to the bot page for clicking a
-- lot"). Nothing rewrites a row; the view re-reads every row, old ones too.
--
-- THE RULE: a click with NO referrer, from a user agent that clicked MORE
-- THAN 10 different links (coalesce(link_id, product_id)) with no referrer
-- on the same UTC day, counting only the rows every other rule calls
-- human — so bot rows sharing a reader's user agent never push a
-- reader's click over the line.
--
--   * Only referrer-less rows are counted and only referrer-less rows are
--     flagged. A click from a Gunforma page carries its on-site path
--     (go.js records referrer_path whenever the Referer is same-origin, and
--     no page sets a referrer policy that strips it), so no click that came
--     from one of our pages can be swept, whatever its user agent did.
--   * Distinct LINKS, not clicks: a reader opening the same buy link
--     eleven times is one target.
--   * Per UTC calendar day.
--
-- WHY 10, measured 2026-12-17 over the 30 days of human rows (after the
-- 2026-12-16 gate's rules) with no referrer — (user agent, day) pairs by
-- how many different links they hit: 1–2: 93 · 3–4: 41 · 5–6: 13 ·
-- 7–10: 16 · 11–20: 7 · 21+: 7. Every pair above 10 spread its clicks over
-- 5 to 24 hours (first to last), not one sitting. The
-- worst, Linux Chrome/156, hit 88 links on 2026-12-12 from 00:10 to 23:59
-- and has never sent a click with a referrer. At 10 the rule moves 486
-- rows across 6 user agents (Linux Chrome/156 413; Windows Chrome/154 21,
-- one day; Mac Chrome/148 15, /150 13, /149 12; Windows Chrome/148 12);
-- at 6 it would move more, reaching a common Windows Chrome/150 that also
-- sends real referrer clicks. The Nov 26–28 rotation (Chrome/148–150 on
-- Mac and Windows, 7–10 links a day each, never a referrer) is mostly left
-- in at 10 — a deliberate miss in favour of never counting a real
-- reader out.
--
-- Precedence: after every existing reason, so a row keeps the reason it
-- had and only rows that were human can become slow-sweep.
--
-- Read back, 2026-12-17, applied and rolled back on production: 30 days,
-- human 3,050 → 2,564; slow-sweep 486, every one with referrer_path NULL;
-- human clicks WITH a referrer unchanged (2,038). All time, 744.
-- supabase/tests/click-slow-sweep.sql passed in the same transaction.
--
-- Columns: unchanged, plus ua_day_targets appended (create or replace view
-- may only append). link_clicks_real reads `where human` and keeps its own
-- columns, so it needs no change.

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
  ), slow as (
    -- counted over the rows every rule above calls human, so a reader's
    -- click is never swept because bot rows shared its user agent that day
    select user_agent, (ts at time zone 'utc')::date as day,
           count(distinct coalesce(link_id, product_id)) as day_targets
      from k
     where reason is null and referrer_path is null
     group by 1, 2
  ), f as (
    select k.*, sl.day_targets,
           coalesce(k.reason,
                    case when sl.day_targets > 10 then 'slow-sweep' end) as final_reason
      from k
      left join slow sl on k.referrer_path is null
                       and k.reason is null
                       and sl.user_agent = k.user_agent
                       and sl.day = (k.ts at time zone 'utc')::date
  )
  select id, link_id, product_id, ts, referrer_path, user_agent, sec_fetch, is_bot,
         source, section, bot_reason, ua_last_minute::int as ua_last_minute,
         final_reason as reason, (final_reason is null) as human,
         day_targets::int as ua_day_targets
    from f;

comment on view public.link_clicks_classified is
  'Every link_clicks row with reason (NULL = human) and human. Re-runs go.js''s bot rules over every row, old ones included, so a number from before the 2026-12-16 gate is human-only by the same definition as one after it: unknown (is_bot NULL), the row''s bot_reason (or ua-missing / ua-pattern), no-sec-fetch, not-navigate, no-user-activation, burst-ua (more than 5 clicks a minute from one user agent), sweep-minute (5+ targets in one minute), slow-sweep (a referrer-less click from a user agent that hit more than 10 different links with no referrer that UTC day; reports only, go.js does not apply it). ua_day_targets is that count, on referrer-less rows. Report human clicks by default (link_clicks_real is this view''s human rows). service_role only.';

-- create or replace keeps the view's grants; restated so this file alone
-- says who may read it.
revoke all on public.link_clicks_classified from public, anon, authenticated;
grant select on public.link_clicks_classified to service_role;
