-- Outreach: one record per person Gunforma is bringing in, an event log, and
-- a read-only pipeline view over both invite systems.
--
-- The two invite tables stay exactly as they are. claim_invites (email,
-- launch-invite) and creator_invites (DM, creator-invite) keep their own
-- lifecycles and their own functions; this file adds what neither has:
--
--   prospects          the PERSON. Every invite has one (the triggers below
--                      create it), and so does anyone found but not invited
--                      yet. Holds where they were found, follower count,
--                      notes, follow_up_at, and a manual "lost".
--   prospect_builds    builds attached to a person before an invite exists
--                      (what makes them "Ready").
--   outreach_events    the timeline: dm_sent / followup_sent / note /
--                      link_copied / opened / claimed / declined, plus
--                      invited / revoked / lost. opened, claimed, declined,
--                      invited and revoked are written by TRIGGERS on the
--                      invite tables, so the claim pages and their functions
--                      fill the timeline without changing a line.
--   outreach_pipeline  one row per person: channel, stage, builds, dates,
--                      follow-up reasons, next action. THE stage and
--                      follow-up rules live here and nowhere else;
--                      supabase/tests/outreach.sql pins them.
--
-- Access: the creator_invites pattern. RLS on, no policies, every grant
-- revoked from anon and authenticated (and public). The only reader and
-- writer is the outreach-admin Edge Function, which checks
-- profiles.role = 'admin' on the server and then uses the service role.
--
-- No claim URL or token is ever stored here: the note columns refuse
-- anything shaped like a claim link (?t=<token>).
--
-- Backfill (production only — a fresh database has no invites, so it
-- inserts nothing): a person row for every non-test invite that exists
-- (today: the one live DM invite, and the six email invites, claimed or not),
-- with its timeline built from the invite's own timestamps.

-- ── tables ─────────────────────────────────────────────────────────────────

create table public.prospects (
  id                 uuid primary key default gen_random_uuid(),
  handle             text check (handle is null or length(handle) between 1 and 60),
  display_name       text check (display_name is null or length(display_name) <= 80),
  instagram_url      text check (instagram_url is null or instagram_url ~* '^https://'),
  youtube_url        text check (youtube_url   is null or youtube_url   ~* '^https://'),
  other_url          text check (other_url     is null or other_url     ~* '^https://'),
  where_found        text check (where_found is null or length(where_found) <= 200),
  follower_count     integer check (follower_count is null or follower_count >= 0),
  notes              text check (notes is null or (length(notes) <= 4000
                                 and notes !~* '[?&]t=[A-Za-z0-9_-]{16,}')),
  follow_up_at       date,
  lost_at            timestamptz,
  lost_reason        text check (lost_reason is null or length(lost_reason) <= 500),
  is_test            boolean not null default false,
  creator_invite_id  uuid unique references public.creator_invites(id) on delete set null,
  claim_invite_id    uuid unique references public.claim_invites(id)   on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint prospects_named check (handle is not null or display_name is not null
                                    or creator_invite_id is not null or claim_invite_id is not null)
);

comment on table public.prospects is
  'Outreach: one row per person being brought onto Gunforma. Service role only (outreach-admin).';

create table public.prospect_builds (
  prospect_id  uuid not null references public.prospects(id) on delete cascade,
  build_id     uuid not null references public.builds(id)    on delete cascade,
  position     smallint not null default 0,
  created_at   timestamptz not null default now(),
  primary key (prospect_id, build_id)
);

create table public.outreach_events (
  id           uuid primary key default gen_random_uuid(),
  prospect_id  uuid not null references public.prospects(id) on delete cascade,
  type         text not null check (type in (
                 'dm_sent', 'followup_sent', 'note', 'link_copied',
                 'opened', 'claimed', 'declined',
                 'invited', 'revoked', 'lost', 'reopened')),
  channel      text check (channel is null or channel in ('dm', 'email', 'other')),
  at           timestamptz not null default now(),
  note         text check (note is null or (length(note) <= 2000
                           and note !~* '[?&]t=[A-Za-z0-9_-]{16,}')),
  actor        uuid,
  created_at   timestamptz not null default now()
);

create index outreach_events_prospect_at on public.outreach_events (prospect_id, at desc);
create index prospect_builds_build on public.prospect_builds (build_id);

alter table public.prospects       enable row level security;
alter table public.prospect_builds enable row level security;
alter table public.outreach_events enable row level security;

revoke all on public.prospects, public.prospect_builds, public.outreach_events
  from public, anon, authenticated;
grant select, insert, update, delete
  on public.prospects, public.prospect_builds, public.outreach_events to service_role;

-- ── who is a test row ──────────────────────────────────────────────────────
-- test_creator_*, test_ui_invite, or any build named "TEST - …". One
-- definition, used by the triggers (stored on the row at creation, so a
-- released test invite stays a test row) and by the view.

create or replace function public.outreach_is_test_handle(p_handle text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(p_handle ~* '^test_creator_' or lower(p_handle) = 'test_ui_invite', false)
$$;

create or replace function public.outreach_is_test_build(p_build uuid)
returns boolean language sql stable set search_path = public as $$
  select coalesce((select name ilike 'TEST - %' from public.builds where id = p_build), false)
$$;

revoke all on function public.outreach_is_test_handle(text) from public, anon, authenticated;
revoke all on function public.outreach_is_test_build(uuid)  from public, anon, authenticated;

-- ── triggers: the invite tables write the person and the timeline ──────────
-- SECURITY DEFINER with a pinned search_path so they can write the deny-all
-- tables whoever made the change (a service-role function, the
-- mark_claim_claimed profiles trigger). They must never break the write
-- that fired them: a claim matters more than its log line, so any failure
-- here is a WARNING and the invite change goes through.

create or replace function public.outreach_creator_invite_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pid uuid;
begin
  begin
    if tg_op = 'INSERT' then
      -- A person already waiting under this handle (the dashboard creates
      -- the person first) is linked; anyone else gets a new row.
      select id into pid from public.prospects
       where lower(handle) = lower(new.handle)
         and (creator_invite_id is null
              or creator_invite_id in (select id from public.creator_invites where status = 'revoked'))
       order by created_at limit 1;
      if pid is null then
        insert into public.prospects (handle, display_name, instagram_url, youtube_url, where_found,
                                      is_test, creator_invite_id)
        values (new.handle, new.display_name,
                case when new.instagram_url ~* '^https://' then new.instagram_url end,
                case when new.youtube_url   ~* '^https://' then new.youtube_url end,
                new.source, public.outreach_is_test_handle(new.handle), new.id)
        returning id into pid;
      else
        update public.prospects
           set creator_invite_id = new.id, lost_at = null, lost_reason = null, updated_at = now()
         where id = pid;
      end if;
      insert into public.outreach_events (prospect_id, type, channel, at)
      values (pid, 'invited', 'dm', new.created_at);
      return new;
    end if;

    select id into pid from public.prospects where creator_invite_id = new.id;
    if pid is null then return new; end if;

    if old.opened_at is null and new.opened_at is not null then
      insert into public.outreach_events (prospect_id, type, channel, at) values (pid, 'opened', 'dm', new.opened_at);
    end if;
    if old.claimed_at is null and new.claimed_at is not null then
      insert into public.outreach_events (prospect_id, type, channel, at) values (pid, 'claimed', 'dm', new.claimed_at);
    end if;
    if old.declined_at is null and new.declined_at is not null then
      insert into public.outreach_events (prospect_id, type, channel, at) values (pid, 'declined', 'dm', new.declined_at);
    end if;
    if old.revoked_at is null and new.revoked_at is not null then
      insert into public.outreach_events (prospect_id, type, channel, at) values (pid, 'revoked', 'dm', new.revoked_at);
    end if;
  exception when others then
    raise warning 'outreach log skipped for creator invite %: % (%)', new.id, sqlerrm, sqlstate;
  end;
  return new;
end $$;

create or replace function public.outreach_claim_invite_changed()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  pid uuid;
begin
  begin
    if tg_op = 'INSERT' then
      insert into public.prospects (display_name, is_test, claim_invite_id)
      values (nullif(trim(new.name), ''),
              new.build_id is not null and public.outreach_is_test_build(new.build_id),
              new.id)
      returning id into pid;
      insert into public.outreach_events (prospect_id, type, channel, at)
      values (pid, 'invited', 'email', coalesce(new.sent_at, new.created_at));
      return new;
    end if;

    if tg_op = 'DELETE' then
      -- launch-invite's release deletes the account and this row cascades
      -- away. The person stays, marked lost, so the timeline survives.
      update public.prospects
         set lost_at = coalesce(lost_at, now()),
             lost_reason = coalesce(lost_reason, 'Invite released'),
             updated_at = now()
       where claim_invite_id = old.id
      returning id into pid;
      if pid is not null then
        insert into public.outreach_events (prospect_id, type, channel, note)
        values (pid, 'revoked', 'email', 'Invite released (account removed, build unowned again)');
      end if;
      return old;
    end if;

    select id into pid from public.prospects where claim_invite_id = new.id;
    if pid is null then return new; end if;

    if old.opened_at is null and new.opened_at is not null then
      insert into public.outreach_events (prospect_id, type, channel, at) values (pid, 'opened', 'email', new.opened_at);
    end if;
    if old.claimed_at is null and new.claimed_at is not null then
      insert into public.outreach_events (prospect_id, type, channel, at) values (pid, 'claimed', 'email', new.claimed_at);
    end if;
  exception when others then
    raise warning 'outreach log skipped for claim invite %: % (%)',
      coalesce(new.id, old.id), sqlerrm, sqlstate;
  end;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

revoke all on function public.outreach_creator_invite_changed() from public, anon, authenticated;
revoke all on function public.outreach_claim_invite_changed()   from public, anon, authenticated;

create trigger trg_outreach_creator_invite
  after insert or update on public.creator_invites
  for each row execute function public.outreach_creator_invite_changed();

create trigger trg_outreach_claim_invite
  after insert or update on public.claim_invites
  for each row execute function public.outreach_claim_invite_changed();

create trigger trg_outreach_claim_invite_delete
  before delete on public.claim_invites
  for each row execute function public.outreach_claim_invite_changed();

-- ── the pipeline view: THE stage and follow-up rules ───────────────────────
--
-- Stage, first match wins:
--   active    claimed, and since the claim AND within the last 30 days: an
--             approved build created, a comment (build or Armory), or a like
--             (a build fire ♡, a comment upvote, a part heart)
--   claimed   claimed_at set
--   lost      declined, revoked, released, or marked lost by hand
--   opened    opened_at set
--   invited   an invite exists
--   ready     no invite, at least one build attached
--   prospect  no invite, no builds
-- An expired link does NOT make anyone lost: link_expired is a flag, and an
-- expired invite appears in Follow up today (Alex, 2026-12-05).
--
-- Follow-up reasons (never for claimed, active or lost):
--   opened_no_claim  opened, and 2+ days since the later of the open and the
--                    last touch
--   no_open          invited, not opened, 4+ days since the last touch
--   link_expiring    the link expires within 3 days
--   link_expired     the link has expired
--   follow_up_due    follow_up_at is today or earlier (any open stage)
-- "Last touch" is the latest of: the invite being made or its link re-sent
-- (claim_invites.last_sent_at), and every dm_sent / followup_sent /
-- link_copied event.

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
        where e.prospect_id = b.id and e.type in ('dm_sent', 'followup_sent', 'link_copied'))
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
           s.cl_email)                                  as person,
  coalesce(s.cr_handle, s.handle)                       as handle,
  s.cl_email                                            as email,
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

-- ── backfill: a person for every invite that already exists ────────────────
-- On a fresh database both invite tables are empty and this does nothing.

do $$
declare
  r record;
  pid uuid;
begin
  for r in select * from public.creator_invites
            where not exists (select 1 from public.prospects p where p.creator_invite_id = creator_invites.id)
            order by created_at loop
    insert into public.prospects (handle, display_name, instagram_url, youtube_url, where_found, notes,
                                  is_test, creator_invite_id, created_at)
    values (r.handle, r.display_name,
            case when r.instagram_url ~* '^https://' then r.instagram_url end,
            case when r.youtube_url   ~* '^https://' then r.youtube_url end,
            r.source, r.notes,
            public.outreach_is_test_handle(r.handle)
              or exists (select 1 from public.creator_invite_builds cib
                          where cib.invite_id = r.id and public.outreach_is_test_build(cib.build_id)),
            r.id, r.created_at)
    returning id into pid;
    insert into public.outreach_events (prospect_id, type, channel, at, note)
    values (pid, 'invited', 'dm', r.created_at, 'From the invite record');
    if r.opened_at   is not null then insert into public.outreach_events (prospect_id, type, channel, at, note) values (pid, 'opened',   'dm', r.opened_at,   'From the invite record'); end if;
    if r.claimed_at  is not null then insert into public.outreach_events (prospect_id, type, channel, at, note) values (pid, 'claimed',  'dm', r.claimed_at,  'From the invite record'); end if;
    if r.declined_at is not null then insert into public.outreach_events (prospect_id, type, channel, at, note) values (pid, 'declined', 'dm', r.declined_at, 'From the invite record'); end if;
    if r.revoked_at  is not null then insert into public.outreach_events (prospect_id, type, channel, at, note) values (pid, 'revoked',  'dm', r.revoked_at,  'From the invite record'); end if;
  end loop;

  for r in select * from public.claim_invites
            where not exists (select 1 from public.prospects p where p.claim_invite_id = claim_invites.id)
            order by created_at loop
    insert into public.prospects (display_name, is_test, claim_invite_id, created_at)
    values (nullif(trim(r.name), ''),
            r.build_id is not null and public.outreach_is_test_build(r.build_id),
            r.id, r.created_at)
    returning id into pid;
    insert into public.outreach_events (prospect_id, type, channel, at, note)
    values (pid, 'invited', 'email', coalesce(r.sent_at, r.created_at), 'From the invite record');
    if coalesce(r.send_count, 1) > 1 and r.last_sent_at is not null then
      insert into public.outreach_events (prospect_id, type, channel, at, note)
      values (pid, 'link_copied', null, r.last_sent_at,
              'From the invite record: link re-sent (' || r.send_count || ' sends in all)');
    end if;
    if r.opened_at  is not null then insert into public.outreach_events (prospect_id, type, channel, at, note) values (pid, 'opened',  'email', r.opened_at,  'From the invite record'); end if;
    if r.claimed_at is not null then insert into public.outreach_events (prospect_id, type, channel, at, note) values (pid, 'claimed', 'email', r.claimed_at, 'From the invite record'); end if;
  end loop;
end $$;
