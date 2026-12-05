// _shared/email.ts — the claim invite and its reminder, in one place.
// -----------------------------------------------------------------------------
// launch-invite and resend-claim send through this module; redeem-claim and
// creator-invite import SITE from it and nothing else. So the sender, the
// headers and the two bodies below are the INVITE PATH's, not the site's:
// auth email goes through Supabase's SMTP as build@gunforma.com, and
// send-build-approved keeps its own inline copy (deliberately not migrated —
// it works, and leaving it avoids touching a live path).
//
// Why it reads like a note (2026-12-04). A test invite landed in Yahoo Spam
// with its links disabled while Gmail put it in Primary, and the auth records
// were right. The email itself read like phishing: a no-name sender, a white
// system card, "Claim your account", and a long token link printed in full.
// So the invite comes from a person (Alex at Gunforma, replies reach him),
// shows the builder their own build — its name in the subject, its photo in
// the body — says in two sentences why it is there, and keeps the raw link
// short and low. List-Unsubscribe carries an https one-click URL beside the
// mailto (RFC 8058), which Gmail and Yahoo read as a sender that can be told
// to stop.
//
// Bundling: an IMPORTED .ts like this IS bundled by `supabase functions
// deploy`. The Oct-1 ENOENT was a NON-imported sibling .html read at runtime —
// a different failure. Importing ../_shared/email.ts is safe.
//
// Provider: Resend, verified for gunforma.com (DKIM resend._domainkey, the
// return path on send.gunforma.com). The caller reads RESEND_API_KEY from the
// environment and passes it to sendEmail(); this module never reads env.
// -----------------------------------------------------------------------------

export const SITE = 'https://gunforma.com';
export const FROM = 'Alex at Gunforma <alex@gunforma.com>';
// Cloudflare Email Routing forwards alex@gunforma.com to Alex's own mailbox.
// Sending and receiving fail independently (CLAUDE.md, "Auth emails"): Resend
// sends as this address whether or not anything receives there.
export const REPLY_TO = 'alex@gunforma.com';
export const LOGO = 'https://gunforma.com/assets/email-logo.png';
// The storage origin the [images] allowlist in netlify.toml names. A build
// photo is served through the Netlify Image CDN on gunforma.com, so the image
// in the email is on the sender's own domain and sized for it.
export const BUILD_PHOTOS = 'https://lagjjcpclvzrjlrswojt.supabase.co/storage/v1/object/public/build-photos/';

// Colours. The whole email is #0e0f11, logo band included (email-logo.png
// bakes that background in). Text and link colours are chosen to read on it;
// the button is the brand blue that carries white text at AA (#1d6fb8 — the
// lighter #4a9edd does not).
const BG = '#0e0f11';
const TEXT = '#e8e6e1';
const MUTED = '#9a9893';
const LINK = '#6fb3ea';
const BUTTON = '#1d6fb8';
const RULE = '#26282c';
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function esc(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// The preheader is the grey preview line beside the subject in an inbox list.
// It must EXTEND the subject, never repeat it, and the trailing &zwnj;&nbsp;
// run fills the client's preview buffer so it stops scraping the logo alt text
// and the first line in behind it.
function preheader(text: string): string {
  const spacer = '&zwnj;&nbsp;'.repeat(24);
  return `<div style="display:none;max-height:0;overflow:hidden;font-size:1px;line-height:1px;color:${BG};opacity:0;">${esc(text)} ${spacer}</div>`;
}

// The build an email is about. name is the builder's own text (escaped where
// it is printed); photoUrl is a Netlify Image CDN URL on gunforma.com, or null.
export interface EmailBuild {
  name: string | null;
  photoUrl: string | null;
}

// A hero photo's storage path → the CDN URL the email shows: 960x720 (shown
// at 480x360, so it is sharp on a phone), cropped to fill, JPEG.
export function buildPhotoUrl(storagePath: string): string {
  return `${SITE}/.netlify/images?url=${encodeURIComponent(BUILD_PHOTOS + storagePath)}&w=960&h=720&fit=cover&fm=jpg`;
}

// Read the build's name and hero photo for the email. Never blocks a send: a
// failed read is an email without the photo (and "your build" for a name),
// not an invite that does not go out.
// deno-lint-ignore no-explicit-any
export async function loadEmailBuild(supabase: any, buildId: string | null): Promise<EmailBuild> {
  const out: EmailBuild = { name: null, photoUrl: null };
  if (!buildId) return out;
  try {
    const { data: b } = await supabase.from('builds').select('id, name').eq('id', buildId).maybeSingle();
    const name = b && typeof b.name === 'string' ? b.name.trim() : '';
    out.name = name || null;
  } catch { /* keep the defaults */ }
  try {
    const { data: photos } = await supabase.from('build_photos')
      .select('storage_path, is_hero, position').eq('build_id', buildId);
    if (Array.isArray(photos) && photos.length) {
      // deno-lint-ignore no-explicit-any
      const sorted = photos.slice().sort((a: any, b: any) =>
        (b.is_hero ? 1 : 0) - (a.is_hero ? 1 : 0) || (a.position ?? 0) - (b.position ?? 0));
      if (sorted[0] && sorted[0].storage_path) out.photoUrl = buildPhotoUrl(sorted[0].storage_path);
    }
  } catch { /* no photo */ }
  return out;
}

// ── the one-click unsubscribe link ───────────────────────────────────────────
// https://<project>.supabase.co/functions/v1/invite-unsubscribe?i=<invite id>&s=<sig>
// sig is HMAC-SHA256 over the invite id, keyed by the service-role key every
// Edge Function in the project already has, so no new secret exists to lose
// or copy. It names the invite and nothing else: no claim token, no address.
// A guessed id without its sig is refused.
const UNSUB_LABEL = 'gunforma-invite-unsubscribe:v1:';

function b64url(bytes: ArrayBuffer): string {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function unsubscribeSig(inviteId: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(UNSUB_LABEL + inviteId)));
}

export async function verifyUnsubscribe(inviteId: string, sig: string, secret: string): Promise<boolean> {
  if (!inviteId || !sig || !secret) return false;
  const want = await unsubscribeSig(inviteId, secret);
  if (want.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}

export async function unsubscribeUrl(supabaseUrl: string, inviteId: string, secret: string): Promise<string> {
  const base = supabaseUrl.replace(/\/+$/, '');
  return `${base}/functions/v1/invite-unsubscribe?i=${encodeURIComponent(inviteId)}&s=${await unsubscribeSig(inviteId, secret)}`;
}

// ── the bodies ───────────────────────────────────────────────────────────────
// Each body is a list of paragraphs, with PHOTO standing where the build's
// photo goes. The HTML and the plain-text part are both rendered from the
// same list, so they say the same words by construction.
type Para = string;   // plain text; {NAME} is the build name, bolded in HTML
const PHOTO = '{PHOTO}';

interface Note {
  subject: string;
  preheader: string;
  paras: Para[];        // before the button
  ctaLabel: string;
  after: Para[];        // after the button
  signoff: string;
  expiry?: string;      // the footer's expiry line; the claim invite's 7 days when absent
}

const EXPIRY = 'This link works for 7 days.';
const WHY = "It's under your name, but your name won't show on it until you claim it. It takes about 30 seconds: you pick a username and it's yours.";

function inviteNote(name: string | null): Note {
  return {
    subject: `${name || 'Your build'} is up on Gunforma`,
    preheader: 'It takes about 30 seconds to claim it.',
    paras: [
      `Hey, it's Alex from Gunforma. I put your ${name ? '{NAME}' : 'build'} up on the site:`,
      PHOTO,
      WHY,
    ],
    ctaLabel: 'Claim your build',
    after: ['Any questions, just reply to this email.'],
    signoff: 'Alex',
  };
}

function reminderNote(name: string | null): Note {
  return {
    subject: `${name || 'Your build'} is still waiting for you on Gunforma`,
    preheader: 'Claiming it takes about 30 seconds.',
    paras: [
      `Hey, it's Alex again. Your ${name ? '{NAME}' : 'build'} is still up on Gunforma:`,
      PHOTO,
      WHY,
    ],
    ctaLabel: 'Claim your build',
    after: ['Any questions, just reply to this email.'],
    signoff: 'Alex',
  };
}

// The creator invite (2026-12-05): the build is a PRIVATE draft until they
// claim it, and claiming is a password, not a username — the account takes
// the handle Alex invited. The same words as the DM Post a Build hands Alex,
// so a builder who gets both reads one message twice, not two stories.
// handle is HANDLE_RE-checked by the caller (letters, digits, underscores),
// so it needs no escaping beyond what the renderer already does.
function creatorNote(name: string | null, handle: string): Note {
  return {
    subject: `${name || 'Your build'} is up on Gunforma`,
    preheader: `It's private until you claim it. About 30 seconds.`,
    paras: [
      `Hey @${handle}, it's Alex from Gunforma. I put your ${name ? '{NAME}' : 'build'} up on the site:`,
      PHOTO,
      `It's private until you claim it: pick a password and it goes live under @${handle}. It takes about 30 seconds.`,
    ],
    ctaLabel: 'Claim your build',
    after: ['Any questions, just reply to this email.'],
    signoff: 'Alex',
    expiry: 'This link works for 30 days.',
  };
}

// ── rendering ────────────────────────────────────────────────────────────────
function paraHtml(p: Para, build: EmailBuild): string {
  if (p === PHOTO) {
    if (!build.photoUrl) return '';
    const alt = build.name ? `Photo of ${build.name}` : 'Photo of your build';
    return `<tr><td style="padding:4px 0 20px;">
          <img src="${esc(build.photoUrl)}" width="480" height="360" alt="${esc(alt)}" style="display:block;width:100%;max-width:480px;height:auto;border:0;border-radius:8px;background:#1a1c20;color:${MUTED};font-family:${FONT};font-size:14px;"/>
        </td></tr>`;
  }
  const html = esc(p).replace('{NAME}', () => `<strong style="color:#ffffff;font-weight:600;">${esc(build.name || '')}</strong>`);
  return `<tr><td style="padding:0 0 18px;font-family:${FONT};font-size:16px;line-height:1.6;color:${TEXT};">${html}</td></tr>`;
}

function renderHtml(note: Note, build: EmailBuild, claimUrl: string): string {
  const u = esc(claimUrl);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(note.subject)}</title>
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body { margin:0; padding:0; background:${BG}; }
  a { color:${LINK}; }
</style>
</head>
<body bgcolor="${BG}" style="margin:0;padding:0;background:${BG};">
${preheader(note.preheader)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${BG}" style="background:${BG};">
  <tr><td align="center" bgcolor="${BG}" style="padding:32px 20px 40px;background:${BG};">
    <table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:480px;">
      <tr><td bgcolor="${BG}" style="padding:0 0 28px;background:${BG};">
        <a href="${SITE}" style="text-decoration:none;">
          <img src="${LOGO}" width="176" height="32" alt="Gunforma" style="display:block;width:176px;height:32px;border:0;color:${TEXT};font-family:${FONT};font-size:16px;font-weight:600;letter-spacing:0.12em;"/>
        </a>
      </td></tr>
      ${note.paras.map((p) => paraHtml(p, build)).join('\n      ')}
      <tr><td style="padding:6px 0 26px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td bgcolor="${BUTTON}" style="background:${BUTTON};border-radius:6px;">
            <a href="${u}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;">${esc(note.ctaLabel)} &rarr;</a>
          </td>
        </tr></table>
      </td></tr>
      ${note.after.map((p) => paraHtml(p, build)).join('\n      ')}
      <tr><td style="padding:0 0 32px;font-family:${FONT};font-size:16px;line-height:1.6;color:${TEXT};">${esc(note.signoff)}</td></tr>
      <tr><td style="border-top:1px solid ${RULE};padding:18px 0 0;font-family:${FONT};font-size:13px;line-height:1.6;color:${MUTED};">
        ${esc(note.expiry || EXPIRY)} Button not working? <a href="${u}" target="_blank" style="color:${LINK};">Use this link</a>.
      </td></tr>
      <tr><td style="padding:14px 0 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${MUTED};">
        Gunforma &middot; <a href="${SITE}" style="color:${MUTED};">gunforma.com</a>
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}

// The plain-text part: the same paragraphs, word for word, with the photo as
// a labelled line and the claim URL on a line of its own (a client that wraps
// text still keeps it clickable). An HTML-only message is a spam signal.
function renderText(note: Note, build: EmailBuild, claimUrl: string): string {
  const lines: string[] = [];
  for (const p of note.paras) {
    if (p === PHOTO) { if (build.photoUrl) lines.push(`[Photo: ${build.name || 'your build'}]`, ''); continue; }
    lines.push(p.replace('{NAME}', () => build.name || ''), '');
  }
  lines.push(`${note.ctaLabel}:`, claimUrl, '');
  for (const p of note.after) lines.push(p, '');
  lines.push(note.signoff, '', note.expiry || EXPIRY, '', 'Gunforma · gunforma.com', '');
  return lines.join('\n');
}

export interface Mail { subject: string; html: string; text: string }

function render(note: Note, build: EmailBuild, claimUrl: string): Mail {
  return { subject: note.subject, html: renderHtml(note, build, claimUrl), text: renderText(note, build, claimUrl) };
}

// The launch invite: I put your build up, come claim it.
export function inviteEmail(claimUrl: string, build: EmailBuild = { name: null, photoUrl: null }): Mail {
  return render(inviteNote(build.name), build, claimUrl);
}

// The hour-20 reminder: it is still waiting for you.
export function reminderEmail(claimUrl: string, build: EmailBuild = { name: null, photoUrl: null }): Mail {
  return render(reminderNote(build.name), build, claimUrl);
}

// The creator invite: the private draft, a password, live under @handle.
// No one-click unsubscribe URL exists for a creator invite (invite-unsubscribe
// signs claim_invites ids), so its List-Unsubscribe is the mailto alone.
export function creatorInviteEmail(claimUrl: string, handle: string, build: EmailBuild = { name: null, photoUrl: null }): Mail {
  return render(creatorNote(build.name, handle), build, claimUrl);
}

// ── sending ──────────────────────────────────────────────────────────────────
// List-Unsubscribe always carries the mailto; with an unsubscribe URL it leads
// with the https URL and adds List-Unsubscribe-Post, the RFC 8058 pair. The
// POST header is never sent without an https URL beside it: a one-click
// claim with nothing to POST to is worse than none.
export function mailHeaders(unsubscribeUrl?: string | null): Record<string, string> {
  const mailto = `<mailto:${REPLY_TO}?subject=unsubscribe>`;
  if (unsubscribeUrl && /^https:\/\//.test(unsubscribeUrl)) {
    return {
      'List-Unsubscribe': `<${unsubscribeUrl}>, ${mailto}`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };
  }
  return { 'List-Unsubscribe': mailto };
}

// The Resend POST, in one place. Returns what Resend actually said: the
// message id on success (the handle to look a message up in Resend's log —
// delivered, bounced, marked spam), Resend's own error text otherwise. A 2xx
// with no id is NOT a send: ok is false, so no caller reports a message
// Resend never accepted. Callers log the result with logSend().
export async function sendEmail(opts: {
  apiKey: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
  unsubscribeUrl?: string | null;
}): Promise<{ ok: boolean; status: number; body: string; id: string | null }> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: FROM,
      to: opts.to,
      reply_to: REPLY_TO,
      subject: opts.subject,
      html: opts.html,
      ...(opts.text ? { text: opts.text } : {}),
      headers: mailHeaders(opts.unsubscribeUrl),
    }),
  });
  const raw = await res.text().catch(() => '');
  let id: string | null = null;
  if (res.ok) {
    try { const j = JSON.parse(raw); id = typeof j?.id === 'string' && j.id ? j.id : null; } catch { /* not JSON */ }
  }
  const ok = res.ok && !!id;
  return { ok, status: res.status, body: ok ? '' : (raw || 'no response body').slice(0, 300), id };
}

// One log line per send, in the function's logs (Supabase → Edge Functions →
// Logs). The Resend id or the error, never the address or the claim URL: the
// URL carries the token, and the log is not where a credential belongs.
export function logSend(fn: string, what: string, ref: string | null, r: { ok: boolean; status: number; body: string; id: string | null }) {
  const line = JSON.stringify({ fn, what, ref, resend_status: r.status, resend_id: r.id, error: r.ok ? null : r.body });
  if (r.ok) console.log(line); else console.error(line);
}

// Whether this invite has opted out. Read in a query of its own and an error
// read as "no": the column arrives with *_claim_invites_unsubscribed.sql,
// which is pushed AFTER this code is deployed, and until then the select
// fails — which must not stop a send.
// deno-lint-ignore no-explicit-any
export async function isUnsubscribed(supabase: any, inviteId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.from('claim_invites')
      .select('id, unsubscribed_at').eq('id', inviteId).maybeSingle();
    if (error || !data) return false;
    return !!data.unsubscribed_at;
  } catch { return false; }
}
