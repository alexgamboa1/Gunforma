-- Outreach (20261205120000_outreach.sql): the stage rules, the follow-up
-- rules, the triggers that write the timeline, the test-row flag, the token
-- refusal, and that nobody but service_role can read any of it. And
-- 20261205150000_outreach_invite_email.sql: a person's own email (checked,
-- shown by the view when no email invite names one) and email_sent, which
-- is a touch like a DM.
--
-- Run by .github/workflows/check-migrations.yml against the database the job
-- just replayed from zero, so it drives the REAL triggers and the REAL view.
-- psql -v ON_ERROR_STOP=1 turns any raise into a red job. Everything rolls
-- back.
--
-- Stages (first match wins): active > claimed > lost > opened > invited >
-- ready > prospect. Lost is declined / revoked / released / marked lost,
-- NEVER an expired link (Alex, 2026-12-05): expired keeps its stage, sets
-- link_expired, and shows in Follow up today.

begin;

do $$
declare
  plat  uuid := (select id from public.platforms where slug = 'p365');
  owner uuid := gen_random_uuid();
  fan   uuid := gen_random_uuid();
  b1 uuid; b2 uuid; btest uuid;
  inv uuid; inv2 uuid; inv3 uuid; inv4 uuid; cl uuid; cl2 uuid;
  pid uuid; pid2 uuid;
  r record;
  n int;
begin
  if plat is null then raise exception 'fixture: no p365 platform'; end if;

  insert into auth.users (id, email) values (owner, 'outreach-owner@example.invalid'),
                                            (fan,   'outreach-fan@example.invalid');

  insert into public.builds (platform_id, name) values (plat, 'Outreach fixture one') returning id into b1;
  insert into public.builds (platform_id, name) values (plat, 'Outreach fixture two') returning id into b2;
  insert into public.builds (platform_id, name) values (plat, 'TEST - outreach') returning id into btest;

  -- ── prospect → ready ─────────────────────────────────────────────────────
  insert into public.prospects (handle) values ('or_waiting') returning id into pid;
  select * into r from public.outreach_pipeline where person_id = pid;
  if r.stage <> 'prospect' or r.next_action <> 'Attach their builds' or r.channel is not null then
    raise exception 'prospect: %', row_to_json(r);
  end if;
  insert into public.prospect_builds (prospect_id, build_id) values (pid, b1);
  select * into r from public.outreach_pipeline where person_id = pid;
  if r.stage <> 'ready' or r.next_action <> 'Send the invite' or r.build_ids <> array[b1] then
    raise exception 'ready: %', row_to_json(r);
  end if;

  -- ── a creator invite links the waiting person, no duplicate ──────────────
  insert into public.creator_invites (handle, expires_at, created_at)
  values ('Or_Waiting', now() + interval '10 days', now() - interval '5 days') returning id into inv;
  insert into public.creator_invite_builds (invite_id, build_id, position) values (inv, b2, 0);
  select count(*) into n from public.prospects where lower(handle) = 'or_waiting';
  if n <> 1 then raise exception 'invite made a second person for a waiting handle (%)', n; end if;
  select count(*) into n from public.outreach_events where prospect_id = pid and type = 'invited' and channel = 'dm';
  if n <> 1 then raise exception 'invite insert logged % invited events', n; end if;

  -- invited 5 days ago, no touch since → invited, no_open
  select * into r from public.outreach_pipeline where person_id = pid;
  if r.stage <> 'invited' or r.channel <> 'dm' or r.next_action <> 'Follow up'
     or not ('no_open' = any(r.follow_up_reasons)) or r.link_expired then
    raise exception 'invited: %', row_to_json(r);
  end if;
  -- invite builds first, attached ones after, each once
  if r.build_ids <> array[b2, b1] then raise exception 'build order: %', r.build_ids; end if;

  -- a DM 1 day ago is a touch: no_open goes away
  insert into public.outreach_events (prospect_id, type, channel, at) values (pid, 'dm_sent', 'dm', now() - interval '1 day');
  select * into r from public.outreach_pipeline where person_id = pid;
  if 'no_open' = any(r.follow_up_reasons) then raise exception 'no_open survived a touch: %', r.follow_up_reasons; end if;

  -- ── opened: the trigger logs it; 2+ days with no touch → opened_no_claim ─
  delete from public.outreach_events where prospect_id = pid and type = 'dm_sent';
  update public.creator_invites set opened_at = now() - interval '3 days' where id = inv;
  select count(*) into n from public.outreach_events where prospect_id = pid and type = 'opened';
  if n <> 1 then raise exception 'open logged % events', n; end if;
  select * into r from public.outreach_pipeline where person_id = pid;
  if r.stage <> 'opened' or r.next_action <> 'Nudge to claim' or not ('opened_no_claim' = any(r.follow_up_reasons)) then
    raise exception 'opened: %', row_to_json(r);
  end if;
  -- a second open timestamp change logs nothing more
  update public.creator_invites set opened_at = now() - interval '2 days' where id = inv;
  select count(*) into n from public.outreach_events where prospect_id = pid and type = 'opened';
  if n <> 1 then raise exception 'a second open was logged (%)', n; end if;
  update public.creator_invites set opened_at = now() - interval '3 days' where id = inv;
  -- opened 1 day ago → not yet
  update public.creator_invites set opened_at = now() - interval '1 day' where id = inv;
  select * into r from public.outreach_pipeline where person_id = pid;
  if 'opened_no_claim' = any(r.follow_up_reasons) then raise exception 'opened_no_claim at 1 day'; end if;

  -- ── expiring, then expired: never lost ───────────────────────────────────
  update public.creator_invites set expires_at = now() + interval '2 days' where id = inv;
  select * into r from public.outreach_pipeline where person_id = pid;
  if not ('link_expiring' = any(r.follow_up_reasons)) or r.link_expired then raise exception 'expiring: %', row_to_json(r); end if;
  update public.creator_invites set expires_at = now() - interval '1 hour' where id = inv;
  select * into r from public.outreach_pipeline where person_id = pid;
  if r.stage <> 'opened' or not r.link_expired or r.lost_reason is not null
     or not ('link_expired' = any(r.follow_up_reasons)) or 'link_expiring' = any(r.follow_up_reasons)
     or r.next_action <> 'Send a fresh link' then
    raise exception 'expired must stay opened, flagged: %', row_to_json(r);
  end if;

  -- ── follow_up_at due ─────────────────────────────────────────────────────
  update public.prospects set follow_up_at = current_date + 1 where id = pid;
  select * into r from public.outreach_pipeline where person_id = pid;
  if 'follow_up_due' = any(r.follow_up_reasons) then raise exception 'follow_up_due a day early'; end if;
  update public.prospects set follow_up_at = current_date where id = pid;
  select * into r from public.outreach_pipeline where person_id = pid;
  if not ('follow_up_due' = any(r.follow_up_reasons)) then raise exception 'follow_up_due not set today'; end if;

  -- ── claimed: logged; no follow-ups; then active on a like ────────────────
  update public.creator_invites
     set status = 'claimed', claimed_at = now() - interval '1 hour', claimed_by = owner,
         expires_at = now() + interval '1 day'
   where id = inv;
  select count(*) into n from public.outreach_events where prospect_id = pid and type = 'claimed';
  if n <> 1 then raise exception 'claim logged % events', n; end if;
  select * into r from public.outreach_pipeline where person_id = pid;
  if r.stage <> 'claimed' or r.follow_up_reasons <> '{}' or r.next_action <> 'Ask for their next build'
     or r.user_id <> owner or r.link_expired then
    raise exception 'claimed: %', row_to_json(r);
  end if;
  -- a like from BEFORE the claim does not count
  insert into public.build_fires (build_id, user_id, created_at) values (b2, owner, now() - interval '2 hours');
  select * into r from public.outreach_pipeline where person_id = pid;
  if r.stage <> 'claimed' then raise exception 'a pre-claim like made them active'; end if;
  delete from public.build_fires where user_id = owner;
  insert into public.build_fires (build_id, user_id) values (b2, owner);
  select * into r from public.outreach_pipeline where person_id = pid;
  if r.stage <> 'active' or r.next_action is not null or r.follow_up_reasons <> '{}' then
    raise exception 'active: %', row_to_json(r);
  end if;

  -- ── declined and revoked are lost, and logged ────────────────────────────
  insert into public.creator_invites (handle, expires_at) values ('or_decliner', now() + interval '10 days') returning id into inv2;
  update public.creator_invites set status = 'declined', declined_at = now() where id = inv2;
  select p.id into pid2 from public.prospects p where p.creator_invite_id = inv2;
  select * into r from public.outreach_pipeline where person_id = pid2;
  if r.stage <> 'lost' or r.lost_reason <> 'Declined' or r.follow_up_reasons <> '{}' or r.next_action is not null then
    raise exception 'declined: %', row_to_json(r);
  end if;
  select count(*) into n from public.outreach_events where prospect_id = pid2 and type = 'declined';
  if n <> 1 then raise exception 'decline logged % events', n; end if;

  insert into public.creator_invites (handle, expires_at) values ('or_revoked', now() + interval '10 days') returning id into inv3;
  update public.creator_invites set status = 'revoked', revoked_at = now() where id = inv3;
  select * into r from public.outreach_pipeline where creator_invite_id = inv3;
  if r.stage <> 'lost' or r.lost_reason <> 'Revoked' then raise exception 'revoked: %', row_to_json(r); end if;

  -- a revoked invite's person is reused by the next invite for that handle
  insert into public.creator_invites (handle, expires_at) values ('or_revoked', now() + interval '10 days') returning id into inv4;
  select count(*) into n from public.prospects where lower(handle) = 'or_revoked';
  if n <> 1 then raise exception 're-invite after revoke made % people', n; end if;
  select * into r from public.outreach_pipeline where creator_invite_id = inv4;
  if r.stage <> 'invited' then raise exception 're-invite stage: %', row_to_json(r); end if;

  -- ── marked lost by hand ──────────────────────────────────────────────────
  insert into public.prospects (handle, lost_at, lost_reason) values ('or_gone', now(), 'Not on P365 anymore') returning id into pid2;
  select * into r from public.outreach_pipeline where person_id = pid2;
  if r.stage <> 'lost' or r.lost_reason <> 'Not on P365 anymore' then raise exception 'manual lost: %', row_to_json(r); end if;

  -- ── email invites: inserted, opened, released ────────────────────────────
  insert into public.claim_invites (email, name, build_id, token_hash, expires_at, sent_at)
  values ('or-email@example.invalid', 'Email Person', b1, 'or-hash-1', now() + interval '7 days', now())
  returning id into cl;
  select * into r from public.outreach_pipeline where claim_invite_id = cl;
  if r.stage <> 'invited' or r.channel <> 'email' or r.person <> 'Email Person' or r.is_test then
    raise exception 'email invited: %', row_to_json(r);
  end if;
  pid2 := r.person_id;
  update public.claim_invites set opened_at = now() where id = cl;
  select count(*) into n from public.outreach_events where prospect_id = pid2 and type = 'opened' and channel = 'email';
  if n <> 1 then raise exception 'email open logged % events', n; end if;
  delete from public.claim_invites where id = cl;
  select * into r from public.outreach_pipeline where person_id = pid2;
  if r is null or r.stage <> 'lost' or r.lost_reason <> 'Invite released' then
    raise exception 'released invite must leave the person, lost: %', row_to_json(r);
  end if;
  select count(*) into n from public.outreach_events where prospect_id = pid2 and type = 'revoked';
  if n <> 1 then raise exception 'release logged % revoked events', n; end if;

  -- ── test rows ────────────────────────────────────────────────────────────
  insert into public.creator_invites (handle, expires_at) values ('test_creator_or', now() + interval '1 day');
  select * into r from public.outreach_pipeline where handle = 'test_creator_or';
  if not r.is_test then raise exception 'test_creator_ handle not flagged'; end if;
  insert into public.claim_invites (email, build_id, token_hash, expires_at)
  values ('or-test@example.invalid', btest, 'or-hash-2', now() + interval '7 days') returning id into cl2;
  select * into r from public.outreach_pipeline where claim_invite_id = cl2;
  if not r.is_test then raise exception 'a TEST - build invite not flagged'; end if;
  select * into r from public.outreach_pipeline where person_id = pid;
  if r.is_test then raise exception 'a real person flagged as a test'; end if;

  -- ── no claim link can be stored ──────────────────────────────────────────
  begin
    insert into public.outreach_events (prospect_id, type, note)
    values (pid, 'note', 'sent https://gunforma.com/gunforma-creator.html?t=AbCdEfGhIjKlMnOpQrStUv');
    raise exception 'REACHED: an event note held a claim token';
  exception when check_violation then null;
  end;
  begin
    update public.prospects set notes = 'link: /gunforma-claim.html#x&t=0123456789abcdef0123' where id = pid;
    raise exception 'REACHED: a person note held a claim token';
  exception when check_violation then null;
  end;
  insert into public.outreach_events (prospect_id, type, note) values (pid, 'note', 'Asked about the 3.7 slide; t=short is fine');

  raise notice 'outreach: stage, follow-up, trigger, test-row and token assertions passed';
end $$;

-- ── prospect email and email_sent (20261205150000_outreach_invite_email.sql)
do $$
declare
  plat uuid := (select id from public.platforms where slug = 'p365');
  b uuid; inv uuid; pid uuid; r record;
begin
  insert into public.builds (platform_id, name) values (plat, 'Outreach email fixture') returning id into b;
  insert into public.prospects (handle, email) values ('or_mailable', 'or-mailable@example.invalid') returning id into pid;
  select * into r from public.outreach_pipeline where person_id = pid;
  if r.email is distinct from 'or-mailable@example.invalid' then raise exception 'person email not in the view: %', r.email; end if;

  begin
    update public.prospects set email = 'not an email' where id = pid;
    raise exception 'REACHED: a malformed email was stored';
  exception when check_violation then null;
  end;

  -- a creator invite five days old with no touch is no_open; an email_sent is a touch
  insert into public.creator_invites (handle, expires_at, created_at)
  values ('or_mailable', now() + interval '25 days', now() - interval '5 days') returning id into inv;
  insert into public.creator_invite_builds (invite_id, build_id, position) values (inv, b, 0);
  select * into r from public.outreach_pipeline where person_id = pid;
  if not ('no_open' = any(r.follow_up_reasons)) then raise exception 'fixture: expected no_open, got %', r.follow_up_reasons; end if;
  insert into public.outreach_events (prospect_id, type, channel) values (pid, 'email_sent', 'email');
  select * into r from public.outreach_pipeline where person_id = pid;
  if 'no_open' = any(r.follow_up_reasons) then raise exception 'email_sent is not a touch: %', r.follow_up_reasons; end if;
  if r.email is distinct from 'or-mailable@example.invalid' then raise exception 'email lost once invited: %', r.email; end if;

  begin
    insert into public.outreach_events (prospect_id, type) values (pid, 'link_emailed');
    raise exception 'REACHED: an unknown event type';
  exception when check_violation then null;
  end;
end $$;

-- ── nobody but service_role reads or writes it ─────────────────────────────
do $$
declare rel text;
begin
  foreach rel in array array['prospects', 'prospect_builds', 'outreach_events', 'outreach_pipeline'] loop
    if has_table_privilege('anon', 'public.' || rel, 'select')
       or has_table_privilege('authenticated', 'public.' || rel, 'select')
       or has_table_privilege('authenticated', 'public.' || rel, 'insert')
       or has_table_privilege('anon', 'public.' || rel, 'insert') then
      raise exception '% is reachable by anon or authenticated', rel;
    end if;
    if not has_table_privilege('service_role', 'public.' || rel, 'select') then
      raise exception '% is not readable by service_role', rel;
    end if;
  end loop;
end $$;

set local role authenticated;
do $$
begin
  perform 1 from public.outreach_pipeline limit 1;
  raise exception 'REACHED: authenticated read outreach_pipeline';
exception when insufficient_privilege then null;
end $$;
reset role;

set local role anon;
do $$
begin
  perform 1 from public.prospects limit 1;
  raise exception 'REACHED: anon read prospects';
exception when insufficient_privilege then null;
end $$;
reset role;

rollback;
