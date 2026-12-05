-- Outreach, second step: Instagram-first invites from Post a Build.
--
--   prospects.email      the address we have for a person who was invited by
--                        DM (a creator invite). An email invite already has
--                        its address on claim_invites; the view prefers that.
--   email_sent           a new outreach_events type: "Send email" on a
--                        person, either channel. Like link_copied it records
--                        THAT a link went out, never the link.
--   outreach_pipeline    email = the claim invite's address, else the
--                        person's; an email_sent counts as a touch.
--
-- Additive only: a column, a widened CHECK, the view re-created with the same
-- columns in the same order. The deployed outreach-admin (#310) reads and
-- writes neither new piece, so it runs unchanged against this.

alter table public.prospects
  add column email text
  check (email is null or (length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'));

comment on column public.prospects.email is
  'Outreach: an address for a DM-invited person (Send email). Email invites keep theirs on claim_invites.';

alter table public.outreach_events drop constraint outreach_events_type_check;
alter table public.outreach_events add constraint outreach_events_type_check check (type in (
  'dm_sent', 'followup_sent', 'note', 'link_copied', 'email_sent',
  'opened', 'claimed', 'declined',
  'invited', 'revoked', 'lost', 'reopened'));

create or replace view public.outreach_pipeline with (security_invoker = true) as
with base as (
  select
    p.*,
    cr.status        as cr_status,
    cr.handle        as cr_handle,
    cr.source        as cr_source,
    cr.created_at    as cr_created_at,
    cr.expires_at    as cr_expires_at,
    cr.opened_at     as cr_opened_at,
    cr.claimed_at    as cr_claimed_at,
    cr.claimed_by    as cr_claimed_by,
    cr.declined_at   as cr_declined_at,
    cr.revoked_at    as cr_revoked_at,
    cl.email         as cl_email,
    p.email          as p_email,
    cl.user_id       as cl_user_id,
    cl.build_id      as cl_build_id,
    cl.sent_at       as cl_sent_at,
    cl.last_sent_at  as cl_last_sent_at,
    cl.created_at    as cl_created_at,
    cl.expires_at    as cl_expires_at,
    cl.opened_at     as cl_opened_at,
    cl.claimed_at    as cl_claimed_at
  from public.prospects p
  left join public.creator_invites cr on cr.id = p.creator_invite_id
  left join public.claim_invites   cl on cl.id = p.claim_invite_id
),
facts as (
  select
    b.*,
    case when b.creator_invite_id is not null then 'dm'
         when b.claim_invite_id   is not null then 'email' end           as channel,
    coalesce(b.cr_created_at, b.cl_sent_at, b.cl_created_at)            as invited_at,
    coalesce(b.cr_opened_at,  b.cl_opened_at)                           as opened_at,
    coalesce(b.cr_claimed_at, b.cl_claimed_at)                          as claimed_at,
    coalesce(b.cr_expires_at, b.cl_expires_at)                          as expires_at,
    coalesce(b.cr_claimed_by, case when b.cl_claimed_at is not null then b.cl_user_id end) as user_id,
    -- Invite builds first, in the invite's page order, then builds attached
    -- to the person; a build in both counts once.
    (select array_agg(y.build_id order by y.pos, y.build_id) from (
      select x.build_id, min(x.pos) as pos from (
        select cib.build_id, coalesce(cib.position, 0)::int as pos from public.creator_invite_builds cib
         where cib.invite_id = b.creator_invite_id
        union all
        select b.cl_build_id, 0 where b.cl_build_id is not null
        union all
        select pb.build_id, 1000 + pb.position::int from public.prospect_builds pb where pb.prospect_id = b.id
      ) x group by x.build_id) y)                                       as build_ids,
    greatest(
      b.cr_created_at, b.cl_sent_at, b.cl_last_sent_at,
      (select max(e.at) from public.outreach_events e
        where e.prospect_id = b.id and e.type in ('dm_sent', 'followup_sent', 'link_copied', 'email_sent'))
    )                                                                   as last_touch_at
  from base b
),
judged as (
  select
    f.*,
    (f.claimed_at is not null and f.user_id is not null and (
       exists (select 1 from public.builds x where x.user_id = f.user_id and x.status = 'approved'
                and x.created_at > f.claimed_at and x.created_at > now() - interval '30 days')
    or exists (select 1 from public.build_comments x where x.user_id = f.user_id and x.deleted_at is null
                and x.created_at > f.claimed_at and x.created_at > now() - interval '30 days')
    or exists (select 1 from public.armory_build_comments x where x.user_id = f.user_id
                and x.created_at > f.claimed_at and x.created_at > now() - interval '30 days')
    or exists (select 1 from public.build_fires x where x.user_id = f.user_id
                and x.created_at > f.claimed_at and x.created_at > now() - interval '30 days')
    or exists (select 1 from public.build_comment_votes x where x.user_id = f.user_id and x.value > 0
                and x.created_at > f.claimed_at and x.created_at > now() - interval '30 days')
    or exists (select 1 from public.part_favorites x where x.user_id = f.user_id
                and x.created_at > f.claimed_at and x.created_at > now() - interval '30 days')
    ))                                                                  as is_active,
    case
      when f.cr_status = 'declined' or f.cr_declined_at is not null then 'Declined'
      when f.cr_status = 'revoked'  or f.cr_revoked_at  is not null then 'Revoked'
      when f.lost_at is not null then coalesce(nullif(f.lost_reason, ''), 'Marked lost')
    end                                                                 as lost_reason_text,
    (f.channel is not null and f.claimed_at is null
       and f.expires_at is not null and f.expires_at < now())           as link_expired
  from facts f
),
staged as (
  select
    j.*,
    case
      when j.claimed_at is not null and j.is_active then 'active'
      when j.claimed_at is not null                 then 'claimed'
      when j.lost_reason_text is not null           then 'lost'
      when j.opened_at is not null                  then 'opened'
      when j.channel is not null                    then 'invited'
      when coalesce(array_length(j.build_ids, 1), 0) > 0 then 'ready'
      else 'prospect'
    end as stage
  from judged j
)
select
  s.id                                                  as person_id,
  coalesce(nullif(s.display_name, ''),
           case when coalesce(s.cr_handle, s.handle) is not null then '@' || coalesce(s.cr_handle, s.handle) end,
           (select pr.username from public.profiles pr where pr.id = s.cl_user_id),
           s.cl_email, s.p_email)                       as person,
  coalesce(s.cr_handle, s.handle)                       as handle,
  coalesce(s.cl_email, s.p_email)                       as email,
  s.channel,
  coalesce(nullif(s.where_found, ''), s.cr_source)      as source,
  s.stage,
  case when s.stage = 'lost' then s.lost_reason_text end as lost_reason,
  s.link_expired,
  coalesce(s.build_ids, '{}')                           as build_ids,
  s.invited_at,
  s.opened_at,
  s.claimed_at,
  s.expires_at,
  s.user_id,
  s.last_touch_at,
  s.follow_up_at,
  s.follower_count,
  s.instagram_url,
  s.youtube_url,
  s.other_url,
  s.creator_invite_id,
  s.claim_invite_id,
  case when s.stage in ('claimed', 'active', 'lost') then '{}'::text[]
  else array_remove(array[
    case when s.stage = 'opened'
          and greatest(s.opened_at, s.last_touch_at) <= now() - interval '2 days'
         then 'opened_no_claim' end,
    case when s.stage = 'invited'
          and coalesce(s.last_touch_at, s.invited_at) <= now() - interval '4 days'
         then 'no_open' end,
    case when s.channel is not null and not s.link_expired
          and s.expires_at <= now() + interval '3 days'
         then 'link_expiring' end,
    case when s.link_expired then 'link_expired' end,
    case when s.follow_up_at is not null and s.follow_up_at <= current_date
         then 'follow_up_due' end
  ], null) end                                          as follow_up_reasons,
  case
    when s.stage = 'lost'     then null
    when s.stage = 'active'   then null
    when s.stage = 'claimed'  then 'Ask for their next build'
    when s.link_expired       then 'Send a fresh link'
    when s.stage = 'opened'   then 'Nudge to claim'
    when s.stage = 'invited'  then 'Follow up'
    when s.stage = 'ready'    then 'Send the invite'
    else 'Attach their builds'
  end                                                   as next_action,
  (s.is_test
   or public.outreach_is_test_handle(coalesce(s.cr_handle, s.handle))
   or exists (select 1 from unnest(coalesce(s.build_ids, '{}')) bid
               where public.outreach_is_test_build(bid)))  as is_test,
  s.created_at
from staged s;

revoke all on public.outreach_pipeline from public, anon, authenticated;
grant select on public.outreach_pipeline to service_role;
