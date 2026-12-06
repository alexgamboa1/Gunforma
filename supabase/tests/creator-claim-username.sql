-- Creator claim with a chosen username (20261205180000_creator_claim_username.sql).
--
-- Drives the REAL claim_creator_invite() and the REAL profiles trigger over
-- fake invites and fake accounts: the default claim is unchanged, a free
-- custom name is written, a name taken by a profile or held by another
-- invite is refused as username_taken, a malformed one as username_invalid,
-- and the original handle stays reserved for the claimer — the owner can
-- take it back, nobody else can, and a deleted account releases it.
--
-- Run by .github/workflows/check-migrations.yml on the database the job just
-- replayed from zero. Everything rolls back.

begin;

do $$
declare
  u1 uuid := gen_random_uuid();   -- keeps the default handle
  u2 uuid := gen_random_uuid();   -- picks a free custom name
  u3 uuid := gen_random_uuid();   -- an unrelated account
  u4 uuid := gen_random_uuid();   -- tries the refusals, then claims
  res jsonb;
  st  text;
  nm  text;
begin
  insert into auth.users (id, email) values
    (u1, 'cc-one@example.invalid'), (u2, 'cc-two@example.invalid'),
    (u3, 'cc-three@example.invalid'), (u4, 'cc-four@example.invalid');

  insert into public.creator_invites (handle, token_hash, expires_at) values
    ('cc_default', 'cc-hash-1', now() + interval '10 days'),
    ('cc_custom',  'cc-hash-2', now() + interval '10 days'),
    ('cc_three',   'cc-hash-3', now() + interval '10 days'),
    ('cc_other',   'cc-hash-4', now() + interval '10 days');

  -- ── default: no p_username → the handle, as before ────────────────────
  res := public.claim_creator_invite('cc-hash-1', u1, 'v1-test');
  if res ? 'error' then raise exception 'default claim refused: %', res; end if;
  select username into nm from public.profiles where id = u1;
  if nm <> 'cc_default' or res ->> 'username' <> 'cc_default' or res ->> 'handle' <> 'cc_default' then
    raise exception 'default claim wrote %, returned %', nm, res;
  end if;

  -- ── custom, free ──────────────────────────────────────────────────────
  res := public.claim_creator_invite('cc-hash-2', u2, 'v1-test', 'cc_chosen');
  if res ? 'error' then raise exception 'custom claim refused: %', res; end if;
  select username into nm from public.profiles where id = u2;
  if nm <> 'cc_chosen' or res ->> 'username' <> 'cc_chosen' then
    raise exception 'custom claim wrote %, returned %', nm, res;
  end if;
  select status into st from public.creator_invites where token_hash = 'cc-hash-2';
  if st <> 'claimed' then raise exception 'custom claim left the invite %', st; end if;

  -- ── the original handle stays reserved for u2 ─────────────────────────
  if not public.username_is_held('cc_custom') then
    raise exception 'the claimed handle is not reserved';
  end if;
  if not public.username_is_held('CC_Custom') then
    raise exception 'the reservation is case-sensitive';
  end if;
  begin
    update public.profiles set username = 'cc_custom' where id = u3;
    raise exception 'another account took a reserved handle';
  exception when unique_violation then null;
  end;
  begin
    insert into auth.users (id, email, raw_user_meta_data)
      values (gen_random_uuid(), 'cc-five@example.invalid', '{"username":"cc_custom"}');
    raise exception 'a new sign-up took a reserved handle';
  exception when unique_violation then null;
  end;
  -- The owner can switch to it, and back.
  update public.profiles set username = 'cc_custom' where id = u2;
  update public.profiles set username = 'cc_chosen' where id = u2;

  -- The default claimer's handle is theirs too (claimed, and their username).
  if public.username_held_for('cc_default', u1) then
    raise exception 'u1''s own handle held against u1';
  end if;

  -- ── refusals, each leaving the invite unclaimed ───────────────────────
  update public.profiles set username = 'cc_someone' where id = u3;

  res := public.claim_creator_invite('cc-hash-3', u4, 'v1-test', 'CC_Someone');
  if res ->> 'error' is distinct from 'username_taken' then
    raise exception 'a name taken by a profile (other case): %', res;
  end if;
  res := public.claim_creator_invite('cc-hash-3', u4, 'v1-test', 'cc_other');
  if res ->> 'error' is distinct from 'username_taken' then
    raise exception 'a name held by another live invite: %', res;
  end if;
  res := public.claim_creator_invite('cc-hash-3', u4, 'v1-test', 'cc_custom');
  if res ->> 'error' is distinct from 'username_taken' then
    raise exception 'a handle reserved for another account: %', res;
  end if;
  res := public.claim_creator_invite('cc-hash-3', u4, 'v1-test', 'ab');
  if res ->> 'error' is distinct from 'username_invalid' then
    raise exception 'a two-character name: %', res;
  end if;
  res := public.claim_creator_invite('cc-hash-3', u4, 'v1-test', 'bad-name');
  if res ->> 'error' is distinct from 'username_invalid' then
    raise exception 'a hyphenated name: %', res;
  end if;
  res := public.claim_creator_invite('cc-hash-3', u4, 'v1-test', 'a_name_that_is_25_chars__');
  if res ->> 'error' is distinct from 'username_invalid' then
    raise exception 'a 25-character name: %', res;
  end if;
  select status into st from public.creator_invites where token_hash = 'cc-hash-3';
  if st <> 'invited' then raise exception 'a refused claim changed the invite to %', st; end if;
  select username into nm from public.profiles where id = u4;
  if nm is not null then raise exception 'a refused claim wrote username %', nm; end if;

  -- Their own handle in another case is their handle, not a custom name.
  res := public.claim_creator_invite('cc-hash-3', u4, 'v1-test', 'CC_Three');
  if res ? 'error' then raise exception 'own handle (other case) refused: %', res; end if;

  -- ── a deleted account releases its reservation ────────────────────────
  delete from auth.users where id = u2;
  if public.username_is_held('cc_custom') then
    raise exception 'a deleted account''s reservation still holds';
  end if;
  update public.profiles set username = 'cc_custom' where id = u3;

  -- ── privileges ─────────────────────────────────────────────────────────
  if has_function_privilege('anon', 'public.username_held_for(text, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.username_held_for(text, uuid)', 'execute') then
    raise exception 'username_held_for is callable from the API';
  end if;
  if has_function_privilege('anon', 'public.claim_creator_invite(text, uuid, text, text)', 'execute')
     or has_function_privilege('authenticated', 'public.claim_creator_invite(text, uuid, text, text)', 'execute') then
    raise exception 'claim_creator_invite is callable from the API';
  end if;
  if not has_function_privilege('anon', 'public.username_is_held(text)', 'execute') then
    raise exception 'username_is_held lost its anon grant';
  end if;

  raise notice 'creator-claim-username: all cases pass';
end;
$$;

rollback;
