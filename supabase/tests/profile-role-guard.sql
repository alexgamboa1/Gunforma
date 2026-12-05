-- Profile role guard (20261205090000_profile_insert_role_guard.sql):
-- trg_prevent_role_self_escalation fires on INSERT as well as UPDATE, so a
-- signed-in non-admin can neither insert nor update their way to admin.
--
-- Run by .github/workflows/check-migrations.yml against the database the
-- job just replayed from zero, so it drives the REAL handle_new_user(), the
-- REAL policies and the REAL trigger. psql -v ON_ERROR_STOP=1 turns any
-- raise here into a red job. Everything is rolled back.
--
-- Asserts:
--   - a new signup (an auth.users insert, no request context — GoTrue's
--     path) still gets its profile from handle_new_user, role 'user'
--   - the trigger fires on INSERT and on UPDATE
--   - a signed-in non-admin with no profile row is REFUSED inserting their
--     own row with role 'admin' (42501), and can insert it with the
--     default role
--   - that non-admin is still refused raising their own role by UPDATE
--     (P0001, the unchanged update branch) and by insert-on-conflict-update
--     (42501: the insert branch refuses the proposed row first)
--   - an admin caller may still insert a row naming another role

begin;

do $$
declare
  u_new   uuid := gen_random_uuid();
  u_admin uuid := gen_random_uuid();
  r text;
  ok boolean;
  n int;
begin
  -- ── a signup, through GoTrue's path ──────────────────────────────────────
  perform set_config('request.jwt.claims', '', true);
  insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
  values
    (u_new,   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'role-guard-new@example.invalid',   '{"username":"rg_new"}',   now(), now()),
    (u_admin, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
     'role-guard-admin@example.invalid', '{"username":"rg_admin"}', now(), now());

  select role into r from public.profiles where id = u_new;
  if r is distinct from 'user' then
    raise exception 'signup: handle_new_user gave role %, expected user', coalesce(r, '<no profile>');
  end if;

  -- The admin fixture, set the trusted way (no request context).
  update public.profiles set role = 'admin' where id = u_admin;

  -- ── the trigger's events ─────────────────────────────────────────────────
  select (tgtype & 4 = 4) and (tgtype & 16 = 16) into ok
    from pg_trigger where tgname = 'trg_prevent_role_self_escalation'
     and tgrelid = 'public.profiles'::regclass;
  if ok is not true then
    raise exception 'trg_prevent_role_self_escalation must fire BEFORE INSERT OR UPDATE';
  end if;

  -- The gap: a non-admin whose profile row is missing.
  delete from public.profiles where id = u_new;

  perform set_config('request.jwt.claims',
    json_build_object('sub', u_new, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  -- ── INSERT as admin: refused ─────────────────────────────────────────────
  begin
    insert into public.profiles (id, username, role) values (u_new, 'rg_new', 'admin');
    raise exception 'REACHED: a non-admin inserted their own profile with role admin';
  exception when insufficient_privilege then null;  -- 42501, the guard
  end;

  -- ── INSERT with the default role: still works ────────────────────────────
  insert into public.profiles (id, username) values (u_new, 'rg_new');
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'a non-admin could not insert their own profile (rows=%)', n; end if;

  -- ── UPDATE and upsert to admin: refused, as before ───────────────────────
  begin
    update public.profiles set role = 'admin' where id = u_new;
    raise exception 'REACHED: a non-admin updated their own role to admin';
  exception when raise_exception then
    if sqlerrm like 'REACHED%' then raise; end if;
  end;
  begin
    -- The INSERT branch judges the proposed row before ON CONFLICT is
    -- resolved, so this is refused there (42501), never reaching UPDATE.
    insert into public.profiles (id, username, role) values (u_new, 'rg_new', 'admin')
      on conflict (id) do update set role = 'admin';
    raise exception 'REACHED: a non-admin upserted their own role to admin';
  exception when insufficient_privilege then null;
  end;

  execute 'reset role';
  select role into r from public.profiles where id = u_new;
  if r is distinct from 'user' then raise exception 'non-admin role ended as %', r; end if;

  -- ── an admin caller may still insert another role ────────────────────────
  delete from public.profiles where id = u_new;
  perform set_config('request.jwt.claims',
    json_build_object('sub', u_admin, 'role', 'authenticated')::text, true);
  insert into public.profiles (id, username, role) values (u_new, 'rg_new', 'admin');
  perform set_config('request.jwt.claims', '', true);

  raise notice 'profile role guard: all assertions passed';
end $$;

reset role;

rollback;
