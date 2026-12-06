// _shared/signup.ts — the server half of the simple sign-up (2026-12-06).
//
// Used by creator-claim (signup_and_claim: an invite) and account-signup
// (signup: the plain page; resend and fix_email: both completion screens).
//
// The sign-up itself is Supabase's own /auth/v1/signup, called from here
// with the ANON key: Supabase verifies the Turnstile token against the secret
// it already holds (Auth → Attack Protection), creates the account
// UNCONFIRMED and sends its own Confirm signup email to the return URL given.
// Nothing new holds the captcha secret, and the email is the dashboard
// template, unchanged. What the server adds:
//
//   - one password rule (8+), one username rule, and the email checked once,
//     before anything is created;
//   - a completion secret (32 random bytes; sha256 stored in
//     signup_completions) returned to the browser, so Resend and Fix it can
//     act on the account it just made and nobody else's;
//   - durable rate limits (signup_rate_hit) per IP, per invite, per
//     completion.
//
// Classifying Supabase's answer is the load-bearing part:
//   - a CONFIRMED address answers with a fake user whose identities array is
//     empty (anti-enumeration) and sends nothing → email_exists;
//   - an address that already has an UNCONFIRMED account answers with that
//     old account → email_exists too (judged by created_at): this sign-up
//     made nothing, and claiming onto someone else's pending account is the
//     takeover this whole change must not open.

import { newToken, sha256Hex } from './token.ts';

export const PASSWORD_MIN = 8;
export const USERNAME_RE = /^[a-zA-Z0-9_]{3,24}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const LIMITS = {
  signupPerIp:     { max: 10, window: '1 hour' },
  signupPerInvite: { max: 5,  window: '1 hour' },
  resend:          { max: 3,  window: '1 hour' },
  fix:             { max: 3,  window: '1 day' },
  resendPerIp:     { max: 20, window: '1 hour' },
};

// The caller's address as the edge saw it. Supabase's edge sets
// x-forwarded-for; its first entry is the client.
export function clientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for') || '';
  const first = xff.split(',')[0].trim();
  return first || req.headers.get('cf-connecting-ip') || 'unknown';
}

export function cleanEmail(raw: unknown): string {
  return String(raw ?? '').trim().toLowerCase();
}

// true = allowed, false = over the limit, null = the limiter is not there
// yet (the migration is not applied): the caller refuses the action rather
// than run it unlimited.
// deno-lint-ignore no-explicit-any
export async function rateOk(service: any, key: string, lim: { max: number; window: string }): Promise<boolean | null> {
  const { data, error } = await service.rpc('signup_rate_hit', { p_key: key, p_max: lim.max, p_window: lim.window });
  if (error) return null;
  return data === true;
}

export type SignUpResult =
  | { ok: true; userId: string }
  | { ok: false; error: 'email_exists' | 'email_invalid' | 'password_short' | 'captcha_failed' | 'rate_limited' | 'username_taken' | 'signup_failed' };

// Supabase's sign-up, classified. `data` lands in raw_user_meta_data, which
// handle_new_user() reads for the profile (username, marketing_consent).
// deno-lint-ignore no-explicit-any
export async function serverSignUp(anon: any, o: {
  email: string; password: string; captchaToken: string; redirectTo: string; data?: Record<string, unknown>;
}): Promise<SignUpResult> {
  const started = Date.now();
  let res;
  try {
    res = await anon.auth.signUp({
      email: o.email,
      password: o.password,
      options: { captchaToken: o.captchaToken, emailRedirectTo: o.redirectTo, data: o.data || {} },
    });
  } catch {
    return { ok: false, error: 'signup_failed' };
  }
  if (res.error) {
    const code = String(res.error.code || '');
    const msg = String(res.error.message || '').toLowerCase();
    const status = Number(res.error.status || 0);
    if (code === 'weak_password' || msg.includes('password should be')) return { ok: false, error: 'password_short' };
    if (msg.includes('captcha')) return { ok: false, error: 'captcha_failed' };
    if (status === 429 || code.includes('rate_limit')) return { ok: false, error: 'rate_limited' };
    if (code === 'user_already_exists' || code === 'email_exists' || msg.includes('already registered')) return { ok: false, error: 'email_exists' };
    if (code === 'email_address_invalid' || code === 'validation_failed' || msg.includes('invalid')) return { ok: false, error: 'email_invalid' };
    // handle_new_user() refused the profile: the username was taken between
    // our check and the insert (unique, or held for an invite).
    if (msg.includes('database error saving new user')) return { ok: false, error: 'username_taken' };
    return { ok: false, error: 'signup_failed' };
  }
  const user = res.data && res.data.user;
  if (!user || !user.id) return { ok: false, error: 'signup_failed' };
  if (Array.isArray(user.identities) && user.identities.length === 0) return { ok: false, error: 'email_exists' };
  const created = Date.parse(user.created_at || '');
  if (Number.isFinite(created) && created < started - 60_000) return { ok: false, error: 'email_exists' };
  return { ok: true, userId: user.id };
}

// Free for a NEW account: no profile has it in any case, and no invite holds
// it (username_is_held answers for every invite state that holds a name).
// deno-lint-ignore no-explicit-any
export async function usernameFree(service: any, username: string): Promise<boolean | null> {
  const esc = username.replace(/_/g, '\\_');
  const p = await service.from('profiles').select('id').ilike('username', esc).limit(1);
  if (p.error) return null;
  if (Array.isArray(p.data) && p.data.length) return false;
  const h = await service.rpc('username_is_held', { p_username: username });
  if (h.error) return null;
  return h.data !== true;
}

// The secret the completion screen holds. Returns the raw secret, or null if
// the row could not be written (the caller then undoes the sign-up).
// deno-lint-ignore no-explicit-any
export async function issueCompletion(service: any, o: { userId: string; inviteId?: string | null; returnUrl: string }): Promise<string | null> {
  const { raw, hash } = await newToken();
  const { error } = await service.from('signup_completions')
    .insert({ user_id: o.userId, secret_hash: hash, invite_id: o.inviteId || null, return_url: o.returnUrl });
  return error ? null : raw;
}

export type Completion = { id: string; user_id: string; return_url: string; email: string };

// The completion this secret names, while it is live AND its account is still
// unconfirmed. Anything else is null: an expired secret, a confirmed account
// (nothing left to resend or fix), a deleted one.
// deno-lint-ignore no-explicit-any
export async function liveCompletion(service: any, secret: string): Promise<Completion | 'unavailable' | null> {
  if (!secret || secret.length < 20) return null;
  const hash = await sha256Hex(secret);
  const { data, error } = await service.from('signup_completions')
    .select('id, user_id, return_url, expires_at').eq('secret_hash', hash).maybeSingle();
  if (error) return 'unavailable';
  if (!data || Date.parse(data.expires_at) < Date.now()) return null;
  const u = await service.auth.admin.getUserById(data.user_id);
  const user = u && u.data && u.data.user;
  if (u.error || !user) return null;
  if (user.email_confirmed_at) return null;
  return { id: data.id, user_id: data.user_id, return_url: data.return_url, email: user.email };
}

// Supabase's own "resend the Confirm signup email". It answers 200 for an
// address with no unconfirmed account and sends nothing (anti-enumeration),
// so the callers only ever point it at the account the completion names.
// deno-lint-ignore no-explicit-any
export async function resendConfirmation(anon: any, email: string, redirectTo: string): Promise<boolean> {
  try {
    const { error } = await anon.auth.resend({ type: 'signup', email, options: { emailRedirectTo: redirectTo } });
    return !error;
  } catch {
    return false;
  }
}

// account-signup's resend / fix_email, and nothing else: both need the
// completion secret, both are rate-limited per completion and per IP.
// deno-lint-ignore no-explicit-any
export async function completionAction(service: any, anon: any, req: Request, body: any):
  Promise<{ status: number; body: Record<string, unknown> }> {
  const action = String(body.action || '');
  const c = await liveCompletion(service, String(body.secret || ''));
  if (c === 'unavailable') return { status: 503, body: { error: 'unavailable' } };
  if (!c) return { status: 404, body: { error: 'invalid' } };
  const ip = clientIp(req);

  if (action === 'resend') {
    const okIp = await rateOk(service, 'resend-ip:' + ip, LIMITS.resendPerIp);
    const ok = okIp && await rateOk(service, 'resend:' + c.id, LIMITS.resend);
    if (ok === null || okIp === null) return { status: 503, body: { error: 'unavailable' } };
    if (!ok) return { status: 429, body: { error: 'rate_limited' } };
    if (!await resendConfirmation(anon, c.email, c.return_url)) return { status: 502, body: { error: 'send_failed' } };
    return { status: 200, body: { sent: true, email: c.email } };
  }

  // fix_email: an unconfirmed address that was mistyped. The account is the
  // completion's; the new address must be free. Admin update sets it
  // directly (no email-change round trip — there is no confirmed address to
  // confirm FROM), then the confirmation goes to the new one.
  const email = cleanEmail(body.email);
  if (!EMAIL_RE.test(email)) return { status: 400, body: { error: 'email_invalid' } };
  if (email === c.email) return { status: 400, body: { error: 'email_same' } };
  const okIp = await rateOk(service, 'resend-ip:' + ip, LIMITS.resendPerIp);
  const ok = okIp && await rateOk(service, 'fix:' + c.id, LIMITS.fix);
  if (ok === null || okIp === null) return { status: 503, body: { error: 'unavailable' } };
  if (!ok) return { status: 429, body: { error: 'rate_limited' } };
  const up = await service.auth.admin.updateUserById(c.user_id, { email });
  if (up.error) {
    const code = String(up.error.code || '');
    const msg = String(up.error.message || '').toLowerCase();
    if (code === 'email_exists' || msg.includes('already') ) return { status: 409, body: { error: 'email_exists' } };
    if (code === 'email_address_invalid' || msg.includes('invalid')) return { status: 400, body: { error: 'email_invalid' } };
    return { status: 502, body: { error: 'fix_failed' } };
  }
  if (!await resendConfirmation(anon, email, c.return_url)) return { status: 502, body: { error: 'send_failed', email } };
  return { status: 200, body: { sent: true, email } };
}
