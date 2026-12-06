-- Creator claim: the creator picks their username; the invite handle stays
-- reserved for them.
--
-- APPLY AFTER THE PAGE IS LIVE (CLAUDE.md, "Branches and PRs"), and deploy
-- creator-claim AFTER this file: the new function sends p_username, which
-- the old claim_creator_invite() does not take. In the other direction
-- nothing breaks: the function's new parameter defaults to NULL, so the old
-- creator-claim (three named arguments) keeps calling it unchanged.
--
-- WHAT CHANGES
--
--   1. claim_creator_invite() takes an optional p_username (NULL = the
--      invite's handle, exactly as before). A chosen name is checked on the
--      server: the format (profiles_username_check's, 3–24 letters, numbers,
--      underscores) → 'username_invalid'; another profile holding it
--      (case-insensitive, like the handle check) or another invite holding
--      it → 'username_taken'. The default path keeps 'handle_taken'.
--      The result carries 'username' beside 'handle', so the page reports the
--      name that was actually written, never the one it asked for.
--
--   2. A CLAIMED invite keeps its handle reserved for the account that
--      claimed it. No new table: creator_invites already records the handle
--      and who claimed it (claimed_by). So "held" now means
--        status invited or declined                    (as before), or
--        status claimed, claimed_by set, and not you   (new).
--      The owner can take the handle back on their profile at any time; no
--      one else can register it. If the account is deleted, claimed_by goes
--      NULL (on delete set null) and the handle is released — a reservation
--      for nobody would hold it forever.
--      One function answers it, username_held_for(name, user): the profiles
--      trigger asks it with the row's own id, the claim with the claimer's,
--      and username_is_held(name) — the public one-boolean check the four
--      username forms call — with NULL, so a reserved handle reads "Taken"
--      to everyone, including the owner on a page that does not know who
--      they are. The profile page's username field has no pre-check (the
--      trigger decides), so the owner switching back is not blocked there.
--
-- RETROACTIVE EFFECT (read 2026-12-05): three invites are claimed. Two have
-- claimed_by NULL (accounts deleted): released, as before. One account has
-- since renamed away from its handle: that handle becomes reserved for that
-- account. Nobody else holds it today.
--
-- Builds, /u/<username> and the outreach records follow the ACCOUNT
-- (builds.user_id, creator_invites.claimed_by), never the handle, so a
-- chosen name needs nothing else moved.
--
-- Rollback: restore username_is_held / refuse_held_username /
-- claim_creator_invite from 20261027040000_creator_invites.sql, and drop
-- username_held_for(text, uuid) and claim_creator_invite(text, uuid, text, text).

-- ── 2. one answer for "is this name held, and from whom" ─────────────────

create or replace function public.username_held_for(p_username text, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1 from public.creator_invites ci
     where lower(ci.handle) = lower(btrim(p_username))
       and (ci.status in ('invited', 'declined')
            or (ci.status = 'claimed'
                and ci.claimed_by is not null
                and ci.claimed_by is distinct from p_user_id))
  );
$$;

comment on function public.username_held_for(text, uuid) is
  'True when this username (case-insensitive) is held by a creator invite against this user: a live or declined invite holds it from everyone; a claimed invite holds it from everyone but the account that claimed it. Not callable from the API: it takes a user id, and would say whose a reserved name is.';

revoke execute on function public.username_held_for(text, uuid) from public, anon, authenticated;
grant  execute on function public.username_held_for(text, uuid) to service_role;

-- The public check keeps its signature and its one-boolean contract.
create or replace function public.username_is_held(p_username text)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select public.username_held_for(p_username, null);
$$;

comment on function public.username_is_held(text) is
  'True when this exact username (case-insensitive) is held for a creator invite, or reserved for the account that claimed one. One name, one boolean: it cannot enumerate. Pages show "Taken", the same word as for an existing profile.';

revoke execute on function public.username_is_held(text) from public;
grant  execute on function public.username_is_held(text) to anon, authenticated, service_role;

create or replace function public.refuse_held_username()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.username is not null
     and (tg_op = 'INSERT' or new.username is distinct from old.username)
     and public.username_held_for(new.username, new.id)
  then
    -- 23505 on purpose, unchanged: every username form already reads it as
    -- "that username was just taken".
    raise exception 'That username is taken.' using errcode = '23505';
  end if;
  return new;
end;
$$;

revoke execute on function public.refuse_held_username() from public, anon, authenticated;

-- ── 1. the claim takes a username ────────────────────────────────────────
-- Dropped and recreated, not overloaded: two claim_creator_invite functions
-- would make PostgREST's call with three named arguments ambiguous (PGRST203).

drop function public.claim_creator_invite(text, uuid, text);

create function public.claim_creator_invite(
  p_token_hash        text,
  p_user_id           uuid,
  p_agreement_version text,
  p_username          text default null
)
returns jsonb
language plpgsql
set search_path to ''
as $$
declare
  v public.creator_invites;
  v_username text;
  v_custom boolean;
  v_build_ids uuid[];
  v_ready int;
  v_moved int;
begin
  if p_agreement_version is null or length(btrim(p_agreement_version)) = 0 then
    raise exception 'agreement version is required';
  end if;

  select * into v from public.creator_invites
   where token_hash = p_token_hash
   for update;
  if not found or v.status = 'revoked' then
    return jsonb_build_object('error', 'invalid');
  end if;
  if v.status = 'claimed' then
    return jsonb_build_object('error', 'already_claimed', 'handle', v.handle);
  end if;
  if v.status = 'declined' then
    return jsonb_build_object('error', 'declined');
  end if;
  if v.expires_at < now() then
    return jsonb_build_object('error', 'expired');
  end if;

  if not exists (select 1 from public.profiles where id = p_user_id) then
    return jsonb_build_object('error', 'no_profile');
  end if;

  -- The name the account will carry. NULL or blank is the handle, as before;
  -- the handle in another case is still "the handle" (their own).
  v_username := nullif(btrim(coalesce(p_username, '')), '');
  if v_username is null then v_username := v.handle; end if;
  v_custom := lower(v_username) <> lower(v.handle);

  if v_custom and v_username !~ '^[a-zA-Z0-9_]{3,24}$' then
    return jsonb_build_object('error', 'username_invalid');
  end if;

  -- Someone already has this name in another case ("Name" vs "name").
  -- profiles' own unique constraint is case-sensitive, so ask here.
  if exists (select 1 from public.profiles
              where lower(username) = lower(v_username) and id <> p_user_id) then
    return jsonb_build_object('error', case when v_custom then 'username_taken' else 'handle_taken' end);
  end if;

  -- Held by ANOTHER invite (live, declined, or reserved for someone else's
  -- account). This invite's own handle never counts against its claimer.
  if v_custom and exists (
       select 1 from public.creator_invites ci
        where lower(ci.handle) = lower(v_username)
          and ci.id <> v.id
          and (ci.status in ('invited', 'declined')
               or (ci.status = 'claimed' and ci.claimed_by is not null
                   and ci.claimed_by <> p_user_id))) then
    return jsonb_build_object('error', 'username_taken');
  end if;

  select coalesce(array_agg(cib.build_id order by cib.position), '{}')
    into v_build_ids
    from public.creator_invite_builds cib
   where cib.invite_id = v.id;

  -- Every build must still be an unowned draft. If the admin published or
  -- deleted one meanwhile, stop rather than hand over half a page.
  select count(*) into v_ready
    from public.builds b
   where b.id = any(v_build_ids) and b.status = 'draft' and b.user_id is null;
  if v_ready <> coalesce(array_length(v_build_ids, 1), 0) then
    return jsonb_build_object('error', 'builds_changed');
  end if;

  -- Claimed FIRST, so refuse_held_username() sees this account as the
  -- handle's owner: the handle passes if they keep it, and stays reserved
  -- for them if they chose another name.
  update public.creator_invites
     set status = 'claimed', claimed_at = now(), claimed_by = p_user_id
   where id = v.id;

  update public.profiles
     set username                      = v_username,
         onboarding_complete           = true,
         bio                           = coalesce(nullif(bio, ''), v.bio),
         instagram_url                 = coalesce(nullif(instagram_url, ''), v.instagram_url),
         youtube_url                   = coalesce(nullif(youtube_url, ''), v.youtube_url),
         builder_agreement_accepted    = true,
         builder_agreement_version     = p_agreement_version,
         builder_agreement_accepted_at = now()
   where id = p_user_id;

  update public.build_photos
     set user_id = p_user_id
   where build_id = any(v_build_ids);

  update public.builds
     set user_id                   = p_user_id,
         status                    = 'approved',
         legal_confirmed           = true,
         content_license_confirmed = true,
         confirmed_at              = now(),
         builder_agreement_version = p_agreement_version
   where id = any(v_build_ids)
     and status = 'draft' and user_id is null;
  get diagnostics v_moved = row_count;
  if v_moved <> coalesce(array_length(v_build_ids, 1), 0) then
    -- Raise, not return: a raise rolls back the invite and profile writes above.
    raise exception 'claim moved % of % builds', v_moved, coalesce(array_length(v_build_ids, 1), 0);
  end if;

  return jsonb_build_object('handle', v.handle, 'username', v_username,
                            'build_ids', to_jsonb(v_build_ids));
end;
$$;

revoke execute on function public.claim_creator_invite(text, uuid, text, text) from public, anon, authenticated;
grant  execute on function public.claim_creator_invite(text, uuid, text, text) to service_role;
