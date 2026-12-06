-- signup_completions, signup_rate, signup_rate_hit(), auth_email_confirmed()
-- (20261206180000_signup_completions.sql) — the simple sign-up.
--
-- Drives the REAL objects over fake rows: the rate limit counts per key,
-- refuses past p_max, starts again once the window has passed, and keeps
-- keys apart; auth_email_confirmed() answers for a set of accounts;
-- a completion goes with its account (on delete cascade) and a secret hash
-- is unique; none of it is reachable by anon or authenticated; and the
-- marketing opt-in's timestamp is stamped by every writer: set when consent
-- turns true (handle_new_user at sign-up included), cleared when withdrawn,
-- never writable by hand.
--
-- Run by .github/workflows/check-migrations.yml on the database the job just
-- replayed from zero. Everything rolls back. Fake people only.

begin;

do $$
declare
  ok   boolean;
  i    int;
  n    int;
  u1   uuid := gen_random_uuid();
  u2   uuid := gen_random_uuid();
  u3   uuid := gen_random_uuid();
  u4   uuid := gen_random_uuid();
  at1  timestamptz;
  yes  boolean;
begin
  -- ── the rate limit ─────────────────────────────────────────────────────
  for i in 1..3 loop
    ok := public.signup_rate_hit('test:key-a', 3, interval '1 hour');
    if not ok then raise exception 'hit % of 3 was refused', i; end if;
  end loop;
  ok := public.signup_rate_hit('test:key-a', 3, interval '1 hour');
  if ok then raise exception 'the 4th hit of 3 was allowed'; end if;
  -- Another key has its own count.
  ok := public.signup_rate_hit('test:key-b', 3, interval '1 hour');
  if not ok then raise exception 'one key''s count leaked into another'; end if;
  -- Once the window has passed, the count starts again at 1.
  update public.signup_rate set window_start = now() - interval '2 hours' where key = 'test:key-a';
  ok := public.signup_rate_hit('test:key-a', 3, interval '1 hour');
  if not ok then raise exception 'an expired window still refused'; end if;
  select hits into n from public.signup_rate where key = 'test:key-a';
  if n <> 1 then raise exception 'an expired window restarted at %, not 1', n; end if;

  -- ── auth_email_confirmed ───────────────────────────────────────────────
  insert into auth.users (id, email, email_confirmed_at, aud, role) values
    (u1, 'signup.test.a@example.com', null,  'authenticated', 'authenticated'),
    (u2, 'signup.test.b@example.com', now(), 'authenticated', 'authenticated');
  select count(*) into n from public.auth_email_confirmed(array[u1, u2])
   where (user_id = u1 and confirmed = false) or (user_id = u2 and confirmed = true);
  if n <> 2 then raise exception 'auth_email_confirmed answered % of 2 right', n; end if;
  select count(*) into n from public.auth_email_confirmed(array[gen_random_uuid()]);
  if n <> 0 then raise exception 'an unknown account got an answer'; end if;

  -- ── completions: one per account, unique hash, gone with the account ───
  insert into public.signup_completions (user_id, secret_hash, return_url)
  values (u1, 'test-hash-1', 'https://gunforma.com/gunforma-signin.html');
  begin
    insert into public.signup_completions (user_id, secret_hash, return_url)
    values (u2, 'test-hash-1', 'https://gunforma.com/gunforma-signin.html');
    raise exception 'a duplicate secret hash was accepted';
  exception when unique_violation then null;
  end;
  select count(*) into n from public.signup_completions where user_id = u1 and expires_at > now() + interval '6 days';
  if n <> 1 then raise exception 'a completion did not default to a 7-day life'; end if;
  delete from auth.users where id = u1;
  select count(*) into n from public.signup_completions where user_id = u1;
  if n <> 0 then raise exception 'a completion outlived its account'; end if;

  -- ── the marketing opt-in's timestamp ───────────────────────────────────
  insert into auth.users (id, email, aud, role, raw_user_meta_data) values
    (u3, 'signup.test.c@example.com', 'authenticated', 'authenticated', '{"marketing_consent": true}'),
    (u4, 'signup.test.d@example.com', 'authenticated', 'authenticated', '{"marketing_consent": false}');
  select marketing_consent, marketing_consent_at into yes, at1 from public.profiles where id = u3;
  if yes is not true or at1 is null then raise exception 'a ticked box at sign-up was not stamped (% / %)', yes, at1; end if;
  select marketing_consent, marketing_consent_at into yes, at1 from public.profiles where id = u4;
  if yes is not false or at1 is not null then raise exception 'an unticked box got a consent time'; end if;
  -- A later yes (the claim, the complete-profile page) is stamped too.
  update public.profiles set marketing_consent = true where id = u4;
  select marketing_consent_at into at1 from public.profiles where id = u4;
  if at1 is null then raise exception 'a later yes was not stamped'; end if;
  -- An unrelated update leaves the time alone; a hand-written time is ignored.
  update public.profiles set bio = 'test bio', marketing_consent_at = '2000-01-01' where id = u4;
  if (select marketing_consent_at from public.profiles where id = u4) is distinct from at1 then
    raise exception 'marketing_consent_at moved without the consent changing';
  end if;
  -- Withdrawn: cleared.
  update public.profiles set marketing_consent = false where id = u4;
  if (select marketing_consent_at from public.profiles where id = u4) is not null then
    raise exception 'a withdrawn consent kept its time';
  end if;

  -- ── service_role only ──────────────────────────────────────────────────
  if has_table_privilege('anon', 'public.signup_completions', 'select')
     or has_table_privilege('authenticated', 'public.signup_completions', 'select')
     or has_table_privilege('anon', 'public.signup_rate', 'select')
     or has_table_privilege('authenticated', 'public.signup_rate', 'insert') then
    raise exception 'anon or authenticated can reach the sign-up tables';
  end if;
  if has_function_privilege('anon', 'public.signup_rate_hit(text, integer, interval)', 'execute')
     or has_function_privilege('authenticated', 'public.signup_rate_hit(text, integer, interval)', 'execute')
     or has_function_privilege('anon', 'public.auth_email_confirmed(uuid[])', 'execute')
     or has_function_privilege('authenticated', 'public.auth_email_confirmed(uuid[])', 'execute') then
    raise exception 'anon or authenticated may run a sign-up function';
  end if;
  if not has_function_privilege('service_role', 'public.signup_rate_hit(text, integer, interval)', 'execute')
     or not has_function_privilege('service_role', 'public.auth_email_confirmed(uuid[])', 'execute')
     or not has_table_privilege('service_role', 'public.signup_completions', 'insert') then
    raise exception 'service_role lost what the functions need';
  end if;
  select count(*) into n from pg_class c join pg_namespace s on s.oid = c.relnamespace
   where s.nspname = 'public' and c.relname in ('signup_completions', 'signup_rate') and c.relrowsecurity;
  if n <> 2 then raise exception 'RLS is off on a sign-up table'; end if;

  raise notice 'signup-completions: all cases passed';
end $$;

rollback;
