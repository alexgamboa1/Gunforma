// creator-claim — Supabase Edge Function (PUBLIC by token)
// -----------------------------------------------------------------------------
// What gunforma-creator.html calls. The raw 30-day token from the DM'd URL is
// the credential, exactly as redeem-claim treats claim tokens: the page calls
// with the anon key (verify_jwt stays on), this function hashes the token and
// lets the database functions decide. A read of the database never yields a
// working token.
//
// Body: { action, token, ... }:
//
//   preview   { token }
//             What the private page shows: handle, bio, links, and the draft
//             builds with photos and parts. Stamps opened_at on first load.
//             Everything else in the world sees none of this — the builds
//             are unowned drafts and RLS hides them.
//
//   decline   { token }
//             "Not interested." Deletes the draft builds AND their storage
//             objects, wipes the drafted bio/links, keeps the handle held so
//             nobody can pose as the creator who said no. No account needed:
//             saying no must not require signing up. Works on an expired
//             token too — a no is always accepted.
//
//   claim     { token, agreement_version, username?, marketing_consent? }
//             + the creator's own JWT. marketing_consent true (the opt-in box
//             ticked) sets profiles.marketing_consent once the claim stands;
//             absent or false changes nothing.
//             The signed-in creator takes the page: their profile gets the
//             username they chose (the invite's handle when they send none;
//             the handle then stays reserved for their account), bio and links (never overwriting anything they already
//             set), the builds get their consent and go live under their
//             account, all in ONE database transaction
//             (public.claim_creator_invite). The JWT in the Authorization
//             header is whose account it lands in — the token says WHICH
//             page, the JWT says WHO.
//             An ADMIN never claims (admin_cannot_claim, 403, nothing
//             written). An account that ALREADY HAS a username keeps it: the
//             claim runs under that name and a username in the body is
//             ignored — a claim never renames an account. Only an account
//             with no username yet takes the chosen name or the handle.
//
//   signup_and_claim  { token, email, password, captcha_token,
//                       agreement_version, username?, marketing_consent? }   (no JWT: signed out)
//             The simple sign-up (2026-12-06, Alex's call: the claim goes live
//             BEFORE the email is confirmed). In one server operation: the
//             invite is checked (live, unclaimed), the username and the
//             password (8+), then Supabase's own sign-up creates the account
//             UNCONFIRMED (it verifies the Turnstile token and sends its
//             Confirm signup email, returning to this page with ?t=), a
//             completion secret is issued for Resend / Fix it, and the claim
//             runs (claim_creator_invite, unchanged). If any step after the
//             account exists fails, the account is deleted: nothing is kept.
//             An address that already has an account is refused
//             (email_exists — "You already have an account. Sign in to
//             claim"), never claimed onto. Rate-limited per IP and per invite
//             in the database (signup_rate_hit). Logic: _shared/signup.ts.
//
// Rate limit: 30 calls per token per hour, same windowed shape as
// redeem-claim, tracked in memory per isolate (cheap brake, not a guarantee —
// the token is 32 random bytes, so enumeration is not a real path in).
//
// Deploy:
//   supabase functions deploy creator-claim --project-ref lagjjcpclvzrjlrswojt
// -----------------------------------------------------------------------------

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { sha256Hex } from '../_shared/token.ts';
import { SITE } from '../_shared/email.ts';
import {
  PASSWORD_MIN, EMAIL_RE, LIMITS, clientIp, cleanEmail, rateOk,
  serverSignUp, usernameFree, issueCompletion,
} from '../_shared/signup.ts';

const ALLOWED_ORIGINS = new Set([
  'https://gunforma.com',
  'http://localhost:8794',
]);

function corsHeadersFor(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : '';
  return {
    'Access-Control-Allow-Origin':  allowOrigin,
    'Vary':                         'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeadersFor(req) },
  });
}

// Error code → HTTP status, so the page can switch on either.
const ERROR_STATUS: Record<string, number> = {
  invalid: 404, expired: 410, already_claimed: 409, declined: 410,
  handle_taken: 409, builds_changed: 409, no_profile: 409, admin_cannot_claim: 403,
  username_taken: 409, username_invalid: 400,
  email_exists: 409, email_invalid: 400, password_short: 400, captcha_failed: 400,
  rate_limited: 429, signup_failed: 502, unavailable: 503, terms_required: 400,
};

// profiles_username_check. The database checks it too; this only saves a
// round trip for a name that cannot be one.
const USERNAME_RE = /^[a-zA-Z0-9_]{3,24}$/;

const ACTIONS = ['preview', 'decline', 'claim', 'signup_and_claim'];
const RATE_MAX_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;
const rateByHash = new Map<string, { start: number; count: number }>();

function rateLimited(hash: string): boolean {
  const now = Date.now();
  const w = rateByHash.get(hash);
  if (!w || now - w.start > HOUR_MS) {
    rateByHash.set(hash, { start: now, count: 1 });
    return false;
  }
  w.count++;
  return w.count > RATE_MAX_PER_HOUR;
}

// True only for a request whose Authorization is a signed-in ADMIN's session
// JWT (profiles.role read with the service client, as outreach-admin does).
// Signed out, the header is the anon key and getUser fails: not an admin.
// Any failure reads as "not an admin", which means the open is stamped —
// the behaviour before this check existed.
// deno-lint-ignore no-explicit-any
async function isAdminCaller(req: Request, supabase: any): Promise<boolean> {
  const m = (req.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  try {
    const { data, error } = await supabase.auth.getUser(m[1].trim());
    if (error || !data?.user) return false;
    const { data: prof, error: pErr } = await supabase
      .from('profiles').select('role').eq('id', data.user.id).maybeSingle();
    return !pErr && !!prof && prof.role === 'admin';
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeadersFor(req) });
  if (req.method !== 'POST')    return json(req, { error: 'method_not_allowed' }, 405);

  // deno-lint-ignore no-explicit-any
  let body: any;
  try { body = await req.json(); }
  catch { return json(req, { error: 'invalid' }, 400); }

  const action   = String(body.action || '').trim().toLowerCase();
  const rawToken = String(body.token || '').trim();
  if (!ACTIONS.includes(action)) return json(req, { error: 'invalid' }, 400);
  if (!rawToken)                 return json(req, { error: 'invalid' }, 400);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) return json(req, { error: 'server_misconfigured' }, 500);
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const tokenHash = await sha256Hex(rawToken);
  if (rateLimited(tokenHash)) return json(req, { error: 'rate_limited' }, 429);

  // Every path funnels through one of the three SQL functions, which run as
  // the service role and return either the data or { error: <code> }.
  // deno-lint-ignore no-explicit-any
  function finish(res: { data: any; error: any }): Response {
    if (res.error) return json(req, { error: 'server_error' }, 500);
    const code = res.data && res.data.error;
    if (code) return json(req, res.data, ERROR_STATUS[code] || 400);
    return json(req, res.data);
  }

  // ============================ action: preview ============================
  // An admin opening a creator's link to check it is not the creator opening
  // it: Outreach's "Opened" must stay the creator's own act. Only a request
  // carrying an admin's session asks the database not to stamp; everyone
  // else makes the one-argument call they always made. Until the migration
  // adding p_stamp_open is applied, the two-argument call answers PGRST202
  // and the admin's preview falls back to the old call (and stamps, as it
  // did before) rather than failing.
  if (action === 'preview') {
    if (await isAdminCaller(req, supabase)) {
      const res = await supabase.rpc('creator_invite_preview', { p_token_hash: tokenHash, p_stamp_open: false });
      if (!(res.error && res.error.code === 'PGRST202')) return finish(res);
    }
    return finish(await supabase.rpc('creator_invite_preview', { p_token_hash: tokenHash }));
  }

  // ======================== action: signup_and_claim ========================
  if (action === 'signup_and_claim') {
    return json(req, ...(await signupAndClaim(req, supabase, supabaseUrl, body, rawToken, tokenHash)));
  }

  // ============================ action: decline ============================
  if (action === 'decline') {
    const res = await supabase.rpc('decline_creator_invite', { p_token_hash: tokenHash });
    if (res.error) return json(req, { error: 'server_error' }, 500);
    if (res.data && res.data.error) {
      return json(req, res.data, ERROR_STATUS[res.data.error] || 400);
    }
    // The rows are gone (one transaction). The storage objects are cleanup:
    // report a failure rather than hiding it, but the decline itself stands.
    const paths: string[] = (res.data && res.data.storage_paths) || [];
    let filesRemoved = 0;
    let fileWarning: string | null = null;
    if (paths.length) {
      const { data: removed, error: rmErr } = await supabase.storage.from('build-photos').remove(paths);
      filesRemoved = (removed || []).length;
      if (rmErr) fileWarning = 'photo rows are gone but some storage files were not removed';
      else if (filesRemoved !== paths.length) fileWarning = `photo rows are gone but only ${filesRemoved} of ${paths.length} storage files were removed`;
    }
    return json(req, {
      declined: true,
      deleted_builds: res.data.deleted_builds,
      ...(fileWarning ? { warning: fileWarning } : {}),
    });
  }

  // ============================= action: claim =============================
  // The Authorization header must be the CREATOR's session JWT — that is the
  // account the page lands in. functions.invoke sends it automatically for a
  // signed-in user; signed out, the header is the anon key and getUser fails.
  const m = (req.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!m) return json(req, { error: 'not_signed_in' }, 401);
  const { data: userData, error: userErr } = await supabase.auth.getUser(m[1].trim());
  const userId = userData?.user?.id;
  if (userErr || !userId) return json(req, { error: 'not_signed_in' }, 401);

  const agreementVersion = String(body.agreement_version || '').trim();
  if (!agreementVersion) return json(req, { error: 'invalid' }, 400);

  // WHO is claiming decides what happens to their name (2026-12-06, after an
  // admin opened a creator link signed in and the claim renamed the admin
  // account to the creator's handle):
  //   - an admin never claims: admin_cannot_claim, before anything is written;
  //   - an account that already has a username claims under THAT name, and
  //     a username in the body is ignored — the claim never renames anyone;
  //   - only an account with no username yet gets the chosen name (or the
  //     invite's handle).
  // A profile that cannot be read is a refusal, never a guess: guessing
  // "no username" is exactly the rename this exists to stop.
  const { data: me, error: meErr } = await supabase
    .from('profiles').select('username, role').eq('id', userId).maybeSingle();
  if (meErr) return json(req, { error: 'server_error' }, 500);
  if (me && me.role === 'admin') return json(req, { error: 'admin_cannot_claim' }, 403);
  const ownUsername = me && typeof me.username === 'string' ? me.username.trim() : '';

  // username is optional: absent or blank claims under the invite's handle,
  // exactly as before. Sent only when given, so a claim without one calls
  // the database with the same three arguments it always did. An account
  // that has a name sends that name, which the database writes back unchanged.
  const username = ownUsername || String(body.username ?? '').trim();
  if (!ownUsername && username && !USERNAME_RE.test(username)) return json(req, { error: 'username_invalid' }, 400);

  const claimed = await supabase.rpc('claim_creator_invite', {
    p_token_hash:        tokenHash,
    p_user_id:           userId,
    p_agreement_version: agreementVersion,
    ...(username ? { p_username: username } : {}),
  });
  // The opt-in box, ticked: record the yes once the claim stands. Only ever
  // false → true (an unticked box is not a withdrawal), and a failure here
  // never undoes the claim — it is logged and the page goes live.
  if (body.marketing_consent === true && !claimed.error && !(claimed.data && claimed.data.error)) {
    const mc = await supabase.from('profiles').update({ marketing_consent: true })
      .eq('id', userId).eq('marketing_consent', false);
    if (mc.error) console.error('[creator-claim] claim: could not record marketing consent', mc.error.message);
  }
  return finish(claimed);
});


// signup_and_claim — see the header. Returns [body, status].
// deno-lint-ignore no-explicit-any
async function signupAndClaim(req: Request, supabase: any, supabaseUrl: string, body: any, rawToken: string, tokenHash: string): Promise<[Record<string, unknown>, number]> {
  const fail = (error: string, extra: Record<string, unknown> = {}): [Record<string, unknown>, number] =>
    [{ error, ...extra }, ERROR_STATUS[error] || 400];

  // ── inputs, before anything is read or written ─────────────────────────
  const email = cleanEmail(body.email);
  const password = String(body.password ?? '');
  const captcha = String(body.captcha_token ?? '').trim();
  const agreementVersion = String(body.agreement_version ?? '').trim();
  const chosen = String(body.username ?? '').trim().replace(/^@+/, '');
  if (!EMAIL_RE.test(email)) return fail('email_invalid');
  if (password.length < PASSWORD_MIN) return fail('password_short');
  if (chosen && !USERNAME_RE.test(chosen)) return fail('username_invalid');
  if (!agreementVersion) return fail('terms_required');
  if (!captcha) return fail('captcha_failed');

  // ── rate limits: per IP, per invite ────────────────────────────────────
  const okIp = await rateOk(supabase, 'signup-ip:' + clientIp(req), LIMITS.signupPerIp);
  if (okIp === null) return fail('unavailable');
  if (!okIp) return fail('rate_limited');
  const okInv = await rateOk(supabase, 'signup-invite:' + tokenHash, LIMITS.signupPerInvite);
  if (okInv === null) return fail('unavailable');
  if (!okInv) return fail('rate_limited');

  // ── the invite: live and unclaimed ─────────────────────────────────────
  const inv = await supabase.from('creator_invites')
    .select('id, handle, status, expires_at').eq('token_hash', tokenHash).maybeSingle();
  if (inv.error) return fail('signup_failed');
  const invite = inv.data;
  if (!invite || invite.status === 'revoked') return fail('invalid');
  if (invite.status === 'claimed') return fail('already_claimed', { handle: invite.handle });
  if (invite.status === 'declined') return fail('declined');
  if (Date.parse(invite.expires_at) < Date.now()) return fail('expired');

  // ── the username: the invite's handle is held FOR this claim; any other
  // name must be free. claim_creator_invite checks again inside the claim.
  const username = chosen || invite.handle;
  if (username.toLowerCase() !== String(invite.handle).toLowerCase()) {
    const free = await usernameFree(supabase, username);
    if (free === null) return fail('signup_failed');
    if (!free) return fail('username_taken');
  }

  // ── the account: Supabase's own sign-up, unconfirmed ───────────────────
  // No username in the metadata: the invite holds the handle, and
  // handle_new_user() would be refused writing it. The claim writes it.
  // marketing_consent is the opt-in box; handle_new_user() writes it and
  // stamp_marketing_consent() stamps marketing_consent_at.
  const returnUrl = SITE + '/gunforma-creator.html?t=' + encodeURIComponent(rawToken);
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const anon = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const su = await serverSignUp(anon, { email, password, captchaToken: captcha, redirectTo: returnUrl,
    data: { marketing_consent: body.marketing_consent === true } });
  if (!su.ok) return fail(su.error);
  const userId = su.userId;

  // From here on, a failure deletes the account: keep nothing.
  const undo = async () => {
    const d = await supabase.auth.admin.deleteUser(userId);
    if (d.error) console.error('[creator-claim] signup_and_claim: could not delete the half-made account', userId, d.error.message);
  };

  const secret = await issueCompletion(supabase, { userId, inviteId: invite.id, returnUrl });
  if (!secret) { await undo(); return fail('unavailable'); }

  const claim = await supabase.rpc('claim_creator_invite', {
    p_token_hash:        tokenHash,
    p_user_id:           userId,
    p_agreement_version: agreementVersion,
    ...(chosen ? { p_username: chosen } : {}),
  });
  if (claim.error) { await undo(); return fail('signup_failed'); }
  if (claim.data && claim.data.error) { await undo(); return fail(String(claim.data.error)); }

  return [{
    handle: claim.data.handle,
    username: claim.data.username || claim.data.handle,
    build_ids: claim.data.build_ids,
    email,
    secret,
    email_confirmed: false,
  }, 200];
}
