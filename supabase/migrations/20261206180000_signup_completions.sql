-- Simple sign-up: what lets the completion screen's "Resend email" and
-- "Wrong email? Fix it" act on an UNCONFIRMED account, and the durable rate
-- limit every sign-up action counts against (2026-12-06).
--
-- Sign-up now runs on the server (creator-claim's signup_and_claim for an
-- invite, account-signup's signup for the plain page). Supabase verifies the
-- Turnstile token and sends its own Confirm signup email; the account is
-- unconfirmed, so the browser holds no session — nothing in it could prove
-- it owns the new account. The server therefore hands the browser a random
-- completion secret with the success answer and keeps only its sha256 here.
-- Resend and Fix it need that secret: a stranger who has an invite link (or
-- knows someone's email) cannot re-point an unconfirmed account at their own
-- address, confirm it, and take it over with a password reset.
--
-- A completion only ever serves an unconfirmed account: the functions check
-- auth.users.email_confirmed_at before acting, and the row is useless once
-- the account is confirmed or the secret expires.
--
-- signup_rate_hit() is the rate limit: a fixed window per key ("ip:<addr>",
-- "invite:<hash>", "resend:<id>", "fix:<id>", …), stored so it holds across
-- isolates — the in-memory per-isolate brake creator-claim already had is a
-- brake, not a limit.
--
-- Both are service_role only: RLS on, every grant revoked from anon and
-- authenticated, no policies. Nothing in the browser reads them.

create table public.signup_completions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null unique references auth.users (id) on delete cascade,
  secret_hash  text not null unique,
  invite_id    uuid references public.creator_invites (id) on delete set null,
  return_url   text not null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '7 days'
);

comment on table public.signup_completions is
  'Server-side sign-ups: sha256 of the completion secret the browser holds, so Resend / Fix it can act on the unconfirmed account. service_role only.';

alter table public.signup_completions enable row level security;
revoke all on table public.signup_completions from anon, authenticated;
grant select, insert, update, delete on table public.signup_completions to service_role;

create table public.signup_rate (
  key           text primary key,
  window_start  timestamptz not null,
  hits          integer not null
);

comment on table public.signup_rate is
  'Fixed-window counters for the sign-up actions (signup_rate_hit). service_role only.';

alter table public.signup_rate enable row level security;
revoke all on table public.signup_rate from anon, authenticated;
grant select, insert, update, delete on table public.signup_rate to service_role;

-- Counts one hit against p_key and answers whether it is ALLOWED: true while
-- the window holds at most p_max hits, false past it. A window older than
-- p_window starts again at 1. One statement, so two concurrent hits cannot
-- both read the old count.
create or replace function public.signup_rate_hit(p_key text, p_max integer, p_window interval)
returns boolean
language sql
set search_path to ''
as $$
  insert into public.signup_rate as r (key, window_start, hits)
  values (p_key, now(), 1)
  on conflict (key) do update
     set hits         = case when r.window_start < now() - p_window then 1 else r.hits + 1 end,
         window_start = case when r.window_start < now() - p_window then now() else r.window_start end
  returning hits <= p_max;
$$;

revoke execute on function public.signup_rate_hit(text, integer, interval) from public, anon, authenticated;
grant  execute on function public.signup_rate_hit(text, integer, interval) to service_role;

-- Is this account's email confirmed? The admin API answers it too, but one
-- round trip per Outreach person is too many: outreach-admin asks for a set.
create or replace function public.auth_email_confirmed(p_user_ids uuid[])
returns table (user_id uuid, confirmed boolean)
language sql
security definer
set search_path to ''
as $$
  select u.id, u.email_confirmed_at is not null
    from auth.users u
   where u.id = any(p_user_ids);
$$;

revoke execute on function public.auth_email_confirmed(uuid[]) from public, anon, authenticated;
grant  execute on function public.auth_email_confirmed(uuid[]) to service_role;

-- The marketing opt-in's timestamp. profiles.marketing_consent has been a
-- bare boolean since the baseline; the simple sign-up puts the box back
-- ("Email me new builds and part deals.", unticked by default) on both
-- forms, and a yes needs its time. Stamped by a trigger, so every writer —
-- handle_new_user() at sign-up, creator-claim after a claim, the
-- complete-profile page — gets it without knowing about it: set when the
-- consent turns true, cleared when it is withdrawn, untouched otherwise.
-- Rows that already said yes keep NULL: nobody recorded when.
alter table public.profiles add column marketing_consent_at timestamptz;

comment on column public.profiles.marketing_consent_at is
  'When marketing_consent last turned true (stamp_marketing_consent). NULL = no consent, or consent given before 2026-12-06 with no recorded time.';

create or replace function public.stamp_marketing_consent()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  if tg_op = 'INSERT' then
    new.marketing_consent_at := case when new.marketing_consent then now() else null end;
  elsif new.marketing_consent is distinct from old.marketing_consent then
    new.marketing_consent_at := case when new.marketing_consent then now() else null end;
  else
    new.marketing_consent_at := old.marketing_consent_at;   -- not writable by hand
  end if;
  return new;
end;
$$;

create trigger trg_stamp_marketing_consent
  before insert or update on public.profiles
  for each row execute function public.stamp_marketing_consent();
