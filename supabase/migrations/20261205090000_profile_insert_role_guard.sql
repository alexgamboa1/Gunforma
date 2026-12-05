-- Security: block the admin role on a profile INSERT.
--
-- trg_prevent_role_self_escalation fired BEFORE UPDATE only, while
-- `authenticated` holds INSERT on profiles.role and the policy "Users can
-- insert their own profile" checks nothing but auth.uid() = id. So a
-- signed-in user whose profiles row was ever missing could insert their own
-- row with role = 'admin' and become one. Today nothing reaches that: every
-- auth.users row has a profile (handle_new_user writes it at signup), and no
-- policy lets a user delete their own — so the insert dies on the primary
-- key. That is a coincidence of the data, not a guard. Found while auditing
-- admin access for the Outreach dashboard (2026-12-04).
--
-- The fix: the same function, now BEFORE INSERT OR UPDATE.
--   INSERT  a non-admin, non-trusted caller may insert role = 'user' only.
--   UPDATE  unchanged, byte for byte, below the INSERT branch.
--
-- Who passes, the same as before: a service-role request and a session with
-- no request context ('' claims — the SQL editor, a migration, GoTrue's own
-- connection running handle_new_user at signup). handle_new_user never names
-- role anyway, so its row takes the column default 'user' and would pass even
-- as a signed-in caller. An admin passes through is_admin().
--
-- The builder-agreement block stays UPDATE-only on purpose: this change is
-- about role and nothing else.

create or replace function public.prevent_role_self_escalation()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  jwt_role text;
begin
  -- The CALLER's role. Do NOT use current_user here: in a SECURITY DEFINER
  -- function it is the owner, which is exactly what broke this guard.
  jwt_role := coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    ''
  );

  if jwt_role = 'service_role' or jwt_role = '' then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.role is distinct from 'user' and not public.is_admin() then
      raise exception 'Only admins can change role'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.role is distinct from old.role and not public.is_admin() then
    raise exception 'Only admins can change role';
  end if;

  if (new.builder_agreement_accepted    is distinct from old.builder_agreement_accepted
      or new.builder_agreement_version     is distinct from old.builder_agreement_version
      or new.builder_agreement_accepted_at is distinct from old.builder_agreement_accepted_at)
     and not public.is_admin()
     and coalesce(current_setting('app.bypass_consent_guard', true), 'false') <> 'true'
     and not (new.id = auth.uid()
              and old.builder_agreement_accepted = false
              and new.builder_agreement_accepted = true)
  then
    raise exception 'Builder agreement fields can only be set by accepting the agreement or submitting a build';
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_prevent_role_self_escalation on public.profiles;
create trigger trg_prevent_role_self_escalation
  before insert or update on public.profiles
  for each row execute function public.prevent_role_self_escalation();
