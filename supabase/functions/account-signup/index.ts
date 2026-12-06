// account-signup — Supabase Edge Function (PUBLIC; the anon key calls it)
// -----------------------------------------------------------------------------
// The server half of the simple sign-up (2026-12-06). Logic lives in
// _shared/signup.ts, shared with creator-claim's signup_and_claim.
//
//   signup     { username, email, password, captcha_token, marketing_consent?,
//                next? }
//              gunforma-signup.html: a plain account. Email confirmation STAYS
//              required here — Supabase's own sign-up creates the account
//              unconfirmed and sends its Confirm signup email (returning to
//              the sign-in page, with ?next= when given and safe). Checks the
//              password (8+) and the username (free, not held for an invite)
//              before anything is created; an address that already has an
//              account is refused (email_exists), never re-signed-up. Answers
//              with a completion secret for the completion screen.
//              marketing_consent: the opt-in box ("Email me new builds and part
//              deals.", unticked by default); true only when ticked, written
//              by handle_new_user() and timed by stamp_marketing_consent().
//
//   resend     { secret }
//              Resend the confirmation email to the unconfirmed account the
//              secret names. 3 per hour per account, 20 per hour per IP.
//
//   fix_email  { secret, email }
//              "Wrong email? Fix it": point the unconfirmed account at the
//              address the person meant, and send the confirmation there.
//              3 per day per account. A confirmed account, an expired secret
//              or someone else's address is refused.
//
// Both completion actions serve creator-claim's signup_and_claim too: the
// creator page's completion screen holds the same kind of secret.
//
// Deploy:
//   supabase functions deploy account-signup --project-ref lagjjcpclvzrjlrswojt
// -----------------------------------------------------------------------------

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SITE } from '../_shared/email.ts';
import {
  PASSWORD_MIN, USERNAME_RE, EMAIL_RE, LIMITS, clientIp, cleanEmail, rateOk,
  serverSignUp, usernameFree, issueCompletion, completionAction,
} from '../_shared/signup.ts';

const ALLOWED_ORIGINS = new Set([
  'https://gunforma.com',
  'http://localhost:8794',
]);

function corsHeadersFor(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin':  ALLOWED_ORIGINS.has(origin) ? origin : '',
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

const STATUS: Record<string, number> = {
  email_exists: 409, email_invalid: 400, password_short: 400, captcha_failed: 400,
  rate_limited: 429, signup_failed: 502, unavailable: 503, username_taken: 409,
  username_invalid: 400, terms_required: 400,
};

// The same alphabet js/safe-next.js allows: a bare page path with an optional
// query and hash. The sign-in page checks it again; this only keeps anything
// else out of the confirmation email's return address.
const NEXT_RE = /^\/?(?:[a-zA-Z0-9-]+\.html)?(?:\?[A-Za-z0-9\-._~=&:]*)?(?:#[A-Za-z0-9_-]*)?$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeadersFor(req) });
  if (req.method !== 'POST')    return json(req, { error: 'method_not_allowed' }, 405);

  // deno-lint-ignore no-explicit-any
  let body: any;
  try { body = await req.json(); }
  catch { return json(req, { error: 'invalid' }, 400); }
  const action = String(body.action || '');

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey     = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !serviceKey || !anonKey) return json(req, { error: 'server_misconfigured' }, 500);
  const service = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const anon    = createClient(supabaseUrl, anonKey,    { auth: { autoRefreshToken: false, persistSession: false } });

  if (action === 'resend' || action === 'fix_email') {
    const r = await completionAction(service, anon, req, body);
    return json(req, r.body, r.status);
  }
  if (action !== 'signup') return json(req, { error: 'invalid' }, 400);

  const fail = (error: string) => json(req, { error }, STATUS[error] || 400);

  const username = String(body.username ?? '').trim().replace(/^@+/, '');
  const email = cleanEmail(body.email);
  const password = String(body.password ?? '');
  const captcha = String(body.captcha_token ?? '').trim();
  const next = String(body.next ?? '').trim();
  if (!USERNAME_RE.test(username)) return fail('username_invalid');
  if (!EMAIL_RE.test(email)) return fail('email_invalid');
  if (password.length < PASSWORD_MIN) return fail('password_short');
  if (body.terms !== true) return fail('terms_required');
  if (!captcha) return fail('captcha_failed');

  const okIp = await rateOk(service, 'signup-ip:' + clientIp(req), LIMITS.signupPerIp);
  if (okIp === null) return fail('unavailable');
  if (!okIp) return fail('rate_limited');

  const free = await usernameFree(service, username);
  if (free === null) return fail('signup_failed');
  if (!free) return fail('username_taken');

  const returnUrl = SITE + '/gunforma-signin.html' + (next && NEXT_RE.test(next) ? '?next=' + encodeURIComponent(next) : '');
  const su = await serverSignUp(anon, {
    email, password, captchaToken: captcha, redirectTo: returnUrl,
    data: { username, marketing_consent: body.marketing_consent === true },
  });
  if (!su.ok) return fail(su.error);

  const secret = await issueCompletion(service, { userId: su.userId, returnUrl });
  if (!secret) {
    // Keep nothing: without the secret the completion screen cannot resend
    // or fix, and the person would be left with an account they cannot reach.
    const d = await service.auth.admin.deleteUser(su.userId);
    if (d.error) console.error('[account-signup] could not delete the half-made account', su.userId, d.error.message);
    return fail('unavailable');
  }
  return json(req, { email, username, secret });
});
