-- creator_invite_preview(p_token_hash, p_stamp_open)
-- (20261206120000_creator_preview_admin_open.sql).
--
-- Drives the REAL function over fake invites: the default call (the one
-- every existing caller makes, one argument) stamps opened_at the first time
-- as before; p_stamp_open => false
-- (an admin's preview, sent by creator-claim) returns the same page and
-- stamps nothing; a later default call still stamps; a stamped open is never
-- moved. Also: only one signature exists, and only service_role may run it.
--
-- Run by .github/workflows/check-migrations.yml on the database the job just
-- replayed from zero. Everything rolls back.

begin;

do $$
declare
  res  jsonb;
  t1   timestamptz;
  t2   timestamptz;
  n    int;
begin
  insert into public.creator_invites (handle, token_hash, expires_at) values
    ('pv_admin_open', 'pv-hash-1', now() + interval '10 days'),
    ('pv_plain_open', 'pv-hash-2', now() + interval '10 days');

  -- ── an admin's preview: the page, no stamp ────────────────────────────
  res := public.creator_invite_preview('pv-hash-1', false);
  if res ? 'error' or res ->> 'handle' <> 'pv_admin_open' then
    raise exception 'admin preview did not return the page: %', res;
  end if;
  select opened_at into t1 from public.creator_invites where token_hash = 'pv-hash-1';
  if t1 is not null then raise exception 'an admin preview stamped opened_at'; end if;

  -- ── the default call, as every existing caller makes it ───────────────
  res := public.creator_invite_preview('pv-hash-1');
  if res ? 'error' then raise exception 'default preview refused: %', res; end if;
  select opened_at into t1 from public.creator_invites where token_hash = 'pv-hash-1';
  if t1 is null then raise exception 'the creator''s open was not stamped'; end if;

  -- A later admin preview, or a second open, never moves it.
  perform pg_sleep(0.01);
  perform public.creator_invite_preview('pv-hash-1', false);
  perform public.creator_invite_preview('pv-hash-1', true);
  select opened_at into t2 from public.creator_invites where token_hash = 'pv-hash-1';
  if t2 is distinct from t1 then raise exception 'opened_at moved from % to %', t1, t2; end if;

  -- An explicit true is the default.
  perform public.creator_invite_preview('pv-hash-2', true);
  select opened_at into t1 from public.creator_invites where token_hash = 'pv-hash-2';
  if t1 is null then raise exception 'p_stamp_open => true did not stamp'; end if;

  -- ── one signature, service_role only ──────────────────────────────────
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname = 'creator_invite_preview';
  if n <> 1 then raise exception 'expected one creator_invite_preview, found %', n; end if;
  if has_function_privilege('anon', 'public.creator_invite_preview(text, boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.creator_invite_preview(text, boolean)', 'execute') then
    raise exception 'anon or authenticated may run creator_invite_preview';
  end if;
  if not has_function_privilege('service_role', 'public.creator_invite_preview(text, boolean)', 'execute') then
    raise exception 'service_role lost creator_invite_preview';
  end if;

  raise notice 'creator-preview-admin-open: all cases passed';
end $$;

rollback;
