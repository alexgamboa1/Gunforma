-- creator_invite_preview: an admin's preview does not stamp opened_at.
--
-- Outreach reads creator_invites.opened_at (and the 'opened' row the
-- outreach_creator_invite_changed trigger writes beside it) as "the creator
-- opened their page". Alex opening a creator's link to check it, signed in
-- as an admin, stamped it all the same — a stage that said Opened before the
-- creator had seen anything (2026-12-06).
--
-- p_stamp_open defaults to true, so every existing caller behaves exactly as
-- before. creator-claim passes false when the request carries an admin's
-- session JWT. The function is otherwise unchanged: same checks, same
-- result shape.
--
-- Deploy order (CLAUDE.md): the creator-claim function ships first and calls
-- the two-argument form only for an admin, falling back to the one-argument
-- call on PGRST202 while this migration is not yet applied. The old
-- one-argument signature is dropped here so the two cannot be confused; a
-- one-argument call resolves to this function through the default.

drop function if exists public.creator_invite_preview(text);

create or replace function public.creator_invite_preview(p_token_hash text, p_stamp_open boolean default true)
returns jsonb
language plpgsql
set search_path to ''
as $$
declare
  v public.creator_invites;
  v_builds jsonb;
begin
  select * into v from public.creator_invites where token_hash = p_token_hash;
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

  -- An admin previewing the page is not the creator opening it. The Edge
  -- Function passes false for an admin's session, so Outreach's "Opened"
  -- (and its outreach_events 'opened' row) stays the creator's own act.
  if v.opened_at is null and p_stamp_open is not false then
    update public.creator_invites set opened_at = now() where id = v.id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id',          b.id,
           'name',        b.name,
           'description', b.description,
           'activities',  to_jsonb(b.activities),
           'platform',    p.name,
           'part_count',  jsonb_array_length(b.parts_snapshot),
           'parts',       (select coalesce(jsonb_agg(jsonb_build_object(
                                     'category', e ->> 'category',
                                     'brand',    e ->> 'brand',
                                     'name',     e ->> 'name')), '[]'::jsonb)
                             from jsonb_array_elements(b.parts_snapshot) e),
           'photos',      (select coalesce(jsonb_agg(jsonb_build_object(
                                     'path',  ph.storage_path,
                                     'thumb', ph.thumb_path,
                                     'hero',  ph.is_hero)
                                   order by ph.is_hero desc, ph.position), '[]'::jsonb)
                             from public.build_photos ph where ph.build_id = b.id)
         ) order by cib.position, b.created_at), '[]'::jsonb)
    into v_builds
    from public.creator_invite_builds cib
    join public.builds b    on b.id = cib.build_id
    join public.platforms p on p.id = b.platform_id
   where cib.invite_id = v.id
     and b.status = 'draft' and b.user_id is null;

  return jsonb_build_object(
    'handle',        v.handle,
    'display_name',  v.display_name,
    'bio',           v.bio,
    'instagram_url', v.instagram_url,
    'youtube_url',   v.youtube_url,
    'expires_at',    v.expires_at,
    'builds',        v_builds
  );
end;
$$;

revoke execute on function public.creator_invite_preview(text, boolean) from public, anon, authenticated;
grant  execute on function public.creator_invite_preview(text, boolean) to service_role;
