-- claim_invites.unsubscribed_at — the one-click unsubscribe's record.
--
-- The launch invite and its reminder now carry List-Unsubscribe with an https
-- URL plus List-Unsubscribe-Post: List-Unsubscribe=One-Click (RFC 8058), the
-- pair Gmail and Yahoo read as a sender that can be told to stop. The URL is
-- the invite-unsubscribe Edge Function, signed per invite; a POST to it
-- stamps this column, and from then on Gunforma sends that invite no more
-- email it did not ask for:
--
--   - resend-claim's service path (the hour-20 reminder from
--     scripts/claim-status.js, and an admin's resend by email) skips it;
--   - launch-invite's `resend` action refuses it with a 409 naming the
--     opt-out. `link` still works: a DM is not an email.
--
-- The one send it does NOT stop is the claim page's own "send me a fresh
-- link", which the builder asks for themselves.
--
-- NULL means not unsubscribed. The column is written only by the service
-- role (the Edge Function); the table keeps RLS on with no policies, so
-- nothing here changes who can read or write it.
--
-- Code first: every reader of this column reads it in a query of its own
-- and treats an error as "not unsubscribed", so the functions are deployed
-- before this file is pushed, and work on both shapes.

alter table public.claim_invites
  add column if not exists unsubscribed_at timestamptz;

comment on column public.claim_invites.unsubscribed_at is
  'Set by the invite-unsubscribe Edge Function (one-click List-Unsubscribe). Non-null: send this invite no reminder or service resend.';
