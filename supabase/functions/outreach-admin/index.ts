// outreach-admin — Supabase Edge Function (a signed-in ADMIN only)
// -----------------------------------------------------------------------------
// The server half of gunforma-admin-outreach.html: every read and write the
// Outreach dashboard makes. The outreach tables (prospects, prospect_builds,
// outreach_events) and the outreach_pipeline view are deny-all to anon and
// authenticated — RLS on, no policies, grants revoked — so this function is
// the only door, and it checks the caller first:
//
//   auth.getUser(jwt) resolves the user, then profiles.role = 'admin' is read
//   with the SERVICE client. NOT is_admin(): a service-client query carries
//   no request context, so auth.uid() inside it is NULL (the same reasoning
//   as creator-invite). Anyone else gets 403 before any data is read.
//
// Body: { action, ... }
//   pipeline     every person (test rows left out), the builds they show,
//                and today's date on the server
//   person       { id } one person: the row, the timeline, the builds
//   drafts       unowned draft builds (the invite picker) and who holds each
//   add          { handle?, display_name?, instagram_url?, youtube_url?,
//                  other_url?, where_found?, follower_count?, notes?,
//                  build_ids?, build_links? }            a new prospect
//   update       { id, ...the same fields, follow_up_at? }
//   attach       { id, build_ids?, build_links? }       builds onto a person
//   detach       { id, build_id }
//   log          { id, type: dm_sent|followup_sent|note, channel?, note? }
//   lost         { id, reason }     mark lost by hand (logged)
//   reopen       { id }             undo a manual lost (logged)
//   copy-dm      { id }   rotate the person's claim link and return it ONCE:
//                creator invites through creator-invite new-link, email
//                invites through launch-invite link. Logs link_copied —
//                never the URL.
//   invite       { id, handle, build_ids, display_name?, bio?,
//                  instagram_url?, youtube_url? }  a new creator invite for
//                this person through creator-invite; returns the link ONCE
//   revoke       { id }   creator invite: creator-invite revoke (handle
//                released, drafts kept). Email invite: launch-invite release
//                (refused once the account was ever used).
//   check-handle { handle }   who holds this handle, if anyone: a live
//                creator invite (and whether a build can still be added to
//                it), a profile, or a person on an email invite. Post a Build
//                asks before it saves.
//   post-invite  { build_id, handle, instagram_url?, email?, where_found?,
//                  notes?, display_name? }   Post a Build's one step: the
//                person (found by handle, or made), then a creator invite for
//                the just-saved private draft. Returns the link ONCE.
//   add-to-invite { handle, build_id }   a private draft onto a handle's
//                live invite; the link already sent keeps working.
//   send-email   { id, claim_url? }   email the invite. Creator invite: the
//                creator email to the person's address — with the claim_url
//                Post a Build just showed (its token must hash to the stored
//                one), or else a fresh link (the old one stops working).
//                Email invite: launch-invite resend. Logs email_sent — never
//                the URL.
//   resend-confirmation { id }   the person claimed with an email sign-up
//                and never confirmed it (2026-12-06: a claim goes live
//                before confirmation): Supabase's own Confirm signup email,
//                again, to the account's address. 3 per hour per account;
//                refused once confirmed. Logs a note.
//
// pipeline and person carry email_confirmed (true / false, or null while
// auth_email_confirmed() is not there yet) for every person who claimed: the
// "email unconfirmed" badge.
//
// New invites are creator invites only (2026-12-05): a private draft and a
// handle. Nothing here creates an email-style invite (launch-invite invite,
// account pre-created, build public); those stay for the people who already
// have one.
//
// The raw claim URL passes through this function to the admin's browser and
// nowhere else: not into a table, not into a log line. It is the only copy
// (the invite tables store a hash), and the admin is the person who sends it.
//
// Deploy (code first, then the migration — CLAUDE.md):
//   supabase functions deploy outreach-admin --project-ref lagjjcpclvzrjlrswojt
// -----------------------------------------------------------------------------

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { creatorInviteEmail, loadEmailBuild, sendEmail, logSend, SITE } from '../_shared/email.ts';
import { sha256Hex } from '../_shared/token.ts';
import { rateOk, resendConfirmation } from '../_shared/signup.ts';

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
    'Cache-Control':                'no-store',
  };
}

function bearerOf(req: Request): string | null {
  const m = (req.headers.get('Authorization') || '').match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

// The one door. Returns the admin's user id, or null.
async function adminUserId(req: Request, supabase: SupabaseClient): Promise<string | null> {
  const token = bearerOf(req);
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data?.user) return null;
  const { data: prof, error: pErr } = await supabase
    .from('profiles').select('role').eq('id', data.user.id).maybeSingle();
  if (pErr || !prof || prof.role !== 'admin') return null;
  return data.user.id;
}

const UUID_RE   = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_ANY  = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const HANDLE_RE = /^[a-zA-Z0-9_]{3,24}$/;
const DATE_RE   = /^\d{4}-\d{2}-\d{2}$/;
const TOKEN_RE  = /[?&]t=[A-Za-z0-9_-]{16,}/i;
const EMAIL_RE  = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;   // the prospects.email CHECK
const IG_RE     = /^https:\/\/(www\.)?instagram\.com\//;   // creator-invite's
const CREATOR_LINK = `${SITE}/gunforma-creator.html?t=`;
const LOG_TYPES = ['dm_sent', 'followup_sent', 'note'];
const CHANNELS  = ['dm', 'email', 'other'];
const ACTIONS   = ['pipeline', 'person', 'drafts', 'add', 'update', 'attach', 'detach',
                   'log', 'lost', 'reopen', 'copy-dm', 'invite', 'revoke',
                   'check-handle', 'post-invite', 'add-to-invite', 'send-email',
                   'resend-confirmation'];
const RESEND_CONFIRMATION_LIMIT = { max: 3, window: '1 hour' };
// A live invite a build can still be added to.
const OPEN_STATUSES_EXCLUDED = ['claimed', 'declined', 'revoked'];

// The build id a pasted /b/<slug>-<uuid> link (or a bare uuid) names: the
// LAST uuid in it, the same rule as _build-url.mjs.
export function buildIdFromLink(s: string): string | null {
  const all = String(s || '').match(UUID_ANY);
  return all && all.length ? all[all.length - 1].toLowerCase() : null;
}

const str = (v: unknown) => { const s = String(v ?? '').trim(); return s || null; };

// Person fields an admin may write; each validated. Returns the patch or an error.
// deno-lint-ignore no-explicit-any
function personPatch(body: any): { patch: Record<string, unknown> } | { error: string } {
  const patch: Record<string, unknown> = {};
  const text = (k: string, max: number) => {
    if (!(k in body)) return null;
    const v = str(body[k]);
    if (v && v.length > max) return `${k} is over ${max} characters`;
    patch[k] = v; return null;
  };
  const url = (k: string) => {
    if (!(k in body)) return null;
    const v = str(body[k]);
    if (v && !/^https:\/\//i.test(v)) return `${k} must start with https://`;
    patch[k] = v; return null;
  };
  const errs = [
    text('handle', 60), text('display_name', 80), text('where_found', 200), text('notes', 4000),
    url('instagram_url'), url('youtube_url'), url('other_url'),
  ].filter(Boolean);
  if (errs.length) return { error: errs[0] as string };
  if (typeof patch.notes === 'string' && TOKEN_RE.test(patch.notes)) {
    return { error: 'notes look like they hold a claim link. Links are never stored — remove it.' };
  }
  if ('follower_count' in body) {
    const raw = body.follower_count;
    if (raw === null || raw === '') patch.follower_count = null;
    else {
      const n = Number(String(raw).replace(/[, ]/g, ''));
      if (!Number.isInteger(n) || n < 0) return { error: 'follower_count must be a whole number' };
      patch.follower_count = n;
    }
  }
  if ('email' in body) {
    const v = str(body.email);
    if (v && (v.length > 254 || !EMAIL_RE.test(v))) return { error: 'email does not look like an address' };
    patch.email = v ? v.toLowerCase() : null;
  }
  if ('follow_up_at' in body) {
    const v = str(body.follow_up_at);
    if (v && !DATE_RE.test(v)) return { error: 'follow_up_at must be a date (YYYY-MM-DD)' };
    patch.follow_up_at = v;
  }
  return { patch };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeadersFor(req) });
  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...corsHeadersFor(req) } });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!supabaseUrl || !serviceKey) return json({ error: 'Server misconfigured' }, 500);
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  const actor = await adminUserId(req, supabase);
  if (!actor) return json({ error: 'Forbidden: admins only' }, 403);

  // deno-lint-ignore no-explicit-any
  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Invalid JSON body' }, 400); }
  const action = String(body?.action || '').trim().toLowerCase();
  if (!ACTIONS.includes(action)) return json({ error: 'action must be one of: ' + ACTIONS.join(', ') }, 400);

  // ── helpers ────────────────────────────────────────────────────────────
  // deno-lint-ignore no-explicit-any
  async function logEvent(prospectId: string, type: string, channel: string | null, note: string | null): Promise<any> {
    const { data, error } = await supabase.from('outreach_events')
      .insert({ prospect_id: prospectId, type, channel, note, actor }).select('id, type, channel, at, note').single();
    return error ? { error: error.message } : data;
  }

  // deno-lint-ignore no-explicit-any
  async function buildsById(ids: string[]): Promise<Record<string, any>> {
    const out: Record<string, unknown> = {};
    const uniq = [...new Set(ids.filter((x) => UUID_RE.test(x)))];
    if (!uniq.length) return out;
    const { data } = await supabase.from('builds')
      .select('id, name, status, user_id, created_at, build_photos(storage_path, thumb_path, is_hero, position)')
      .in('id', uniq);
    for (const b of data || []) {
      // deno-lint-ignore no-explicit-any
      const ph = ((b as any).build_photos || []).slice().sort((a: any, c: any) =>
        (c.is_hero ? 1 : 0) - (a.is_hero ? 1 : 0) || (a.position || 0) - (c.position || 0))[0];
      out[b.id] = { id: b.id, name: b.name, status: b.status, owned: !!b.user_id, created_at: b.created_at,
                    thumb: ph ? (ph.thumb_path || ph.storage_path) : null };
    }
    // deno-lint-ignore no-explicit-any
    return out as Record<string, any>;
  }

  // Whether each claimed account has confirmed its email. Tolerant: before
  // the signup-completions migration the function is not there and every
  // answer is null (no badge), never an error.
  async function confirmedMap(userIds: string[]): Promise<Record<string, boolean> | null> {
    const uniq = [...new Set(userIds.filter((x) => UUID_RE.test(x)))];
    if (!uniq.length) return {};
    const { data, error } = await supabase.rpc('auth_email_confirmed', { p_user_ids: uniq });
    if (error || !Array.isArray(data)) return null;
    const out: Record<string, boolean> = {};
    // deno-lint-ignore no-explicit-any
    for (const r of data as any[]) out[r.user_id] = r.confirmed === true;
    return out;
  }
  // deno-lint-ignore no-explicit-any
  function withConfirmed(row: any, map: Record<string, boolean> | null): any {
    if (!row) return row;
    const known = row.user_id && map && row.user_id in map;
    return { ...row, email_confirmed: known ? map![row.user_id] : null };
  }

  // deno-lint-ignore no-explicit-any
  async function personRow(id: string): Promise<any> {
    const { data } = await supabase.from('outreach_pipeline').select('*').eq('person_id', id).maybeSingle();
    if (!data || !data.user_id) return data ? { ...data, email_confirmed: null } : data;
    return withConfirmed(data, await confirmedMap([data.user_id]));
  }

  // Resolve ids and /b/ links to builds an admin may attach: they exist and
  // nobody owns them (a private draft, or an admin-posted unowned build).
  async function resolveBuilds(ids: unknown, links: unknown): Promise<{ ok: string[]; refused: string[] }> {
    const wanted: string[] = [];
    const refused: string[] = [];
    for (const x of Array.isArray(ids) ? ids : []) {
      const s = String(x || '').trim().toLowerCase();
      if (UUID_RE.test(s)) wanted.push(s); else refused.push(`${x}: not a build id`);
    }
    for (const l of Array.isArray(links) ? links : []) {
      const s = buildIdFromLink(String(l));
      if (s) wanted.push(s); else refused.push(`${l}: no build id in that link`);
    }
    const map = await buildsById(wanted);
    const ok: string[] = [];
    for (const id of [...new Set(wanted)]) {
      const b = map[id];
      if (!b)       refused.push(`${id}: no such build`);
      else if (b.owned) refused.push(`${b.name || id}: already has an owner`);
      else ok.push(id);
    }
    return { ok, refused };
  }

  async function attachBuilds(pid: string, ids: string[]) {
    if (!ids.length) return null;
    const { data: have } = await supabase.from('prospect_builds').select('position').eq('prospect_id', pid);
    // deno-lint-ignore no-explicit-any
    let pos = Math.max(-1, ...((have || []).map((r: any) => r.position)));
    const rows = ids.map((b) => ({ prospect_id: pid, build_id: b, position: ++pos }));
    const { error } = await supabase.from('prospect_builds').upsert(rows, { onConflict: 'prospect_id,build_id', ignoreDuplicates: true });
    return error ? error.message : null;
  }

  // Calls another invite function with the service key — the CLI's door.
  // deno-lint-ignore no-explicit-any
  async function callFn(name: string, payload: unknown): Promise<{ status: number; body: any }> {
    try {
      const res = await fetch(`${supabaseUrl}/functions/v1/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${serviceKey}`, apikey: serviceKey! },
        body: JSON.stringify(payload),
      });
      let b = null;
      try { b = await res.json(); } catch { /* non-JSON */ }
      return { status: res.status, body: b || {} };
    } catch (e) {
      return { status: 0, body: { error: `could not reach ${name}: ${(e as Error).message}` } };
    }
  }

  // Who holds a handle. A revoked invite holds nothing; a claimed or declined
  // one still does (the handle is that person's), but takes no more builds.
  // deno-lint-ignore no-explicit-any
  async function heldBy(handle: string): Promise<any> {
    const { data: inv } = await supabase.from('creator_invites')
      .select('id, handle, status').ilike('handle', handle).neq('status', 'revoked').maybeSingle();
    if (inv) {
      const { data: p } = await supabase.from('prospects').select('id').eq('creator_invite_id', inv.id).maybeSingle();
      const { data: links } = await supabase.from('creator_invite_builds').select('build_id').eq('invite_id', inv.id);
      return {
        kind: 'invite', handle: inv.handle, status: inv.status, person_id: p?.id || null,
        builds: (links || []).length, can_add: !OPEN_STATUSES_EXCLUDED.includes(inv.status),
      };
    }
    const { data: prof } = await supabase.from('profiles').select('id').ilike('username', handle).limit(1);
    if (prof && prof.length) return { kind: 'profile', handle, can_add: false };
    const { data: pe } = await supabase.from('prospects').select('id, claim_invite_id').ilike('handle', handle).limit(1);
    if (pe && pe.length && pe[0].claim_invite_id) return { kind: 'email_invite', handle, person_id: pe[0].id, can_add: false };
    return null;
  }

  function heldSentence(h: { kind: string; handle: string; status?: string }): string {
    if (h.kind === 'invite') {
      return h.status === 'claimed' ? `@${h.handle} already claimed their invite — this is a real account now`
        : h.status === 'declined' ? `@${h.handle} said no to their invite`
        : `@${h.handle} already has an invite (${h.status})`;
    }
    if (h.kind === 'profile') return `a Gunforma account already uses @${h.handle}`;
    return `@${h.handle} is already on an email invite`;
  }

  // A build that may go onto an invite: an unowned private draft on no invite.
  async function freeDraft(buildId: string): Promise<string | null> {
    const { data: b } = await supabase.from('builds').select('id, status, user_id').eq('id', buildId).maybeSingle();
    if (!b) return 'no such build';
    if (b.status !== 'draft') return 'that build is not a private draft';
    if (b.user_id) return 'that build already has an owner';
    const { data: on } = await supabase.from('creator_invite_builds').select('build_id').eq('build_id', buildId);
    if (on && on.length) return 'that build is already on an invite';
    return null;
  }

  // ── check-handle ───────────────────────────────────────────────────────
  if (action === 'check-handle') {
    const handle = String(body.handle || '').trim().replace(/^@/, '');
    if (!HANDLE_RE.test(handle)) return json({ error: 'handle must be 3–24 characters: letters, numbers, underscores' }, 400);
    const held = await heldBy(handle);
    const { data: pe } = await supabase.from('prospects').select('id, email').ilike('handle', handle).limit(1);
    return json({ handle, held: held ? { ...held, message: heldSentence(held) } : null,
                  person_id: pe && pe.length ? pe[0].id : null, has_email: !!(pe && pe.length && pe[0].email) });
  }

  // ── post-invite: Post a Build's one step ───────────────────────────────
  if (action === 'post-invite') {
    const handle = String(body.handle || '').trim().replace(/^@/, '');
    if (!HANDLE_RE.test(handle)) return json({ error: 'handle must be 3–24 characters: letters, numbers, underscores' }, 400);
    const buildId = String(body.build_id || '').trim().toLowerCase();
    if (!UUID_RE.test(buildId)) return json({ error: 'build_id is required' }, 400);
    const ig = str(body.instagram_url);
    if (ig && !IG_RE.test(ig)) return json({ error: 'instagram_url must start with https://instagram.com/' }, 400);
    const pp = personPatch({ email: body.email, where_found: body.where_found, notes: body.notes });
    if ('error' in pp) return json({ error: pp.error }, 400);

    const held = await heldBy(handle);
    if (held) return json({ error: heldSentence(held), held: { ...held, message: heldSentence(held) } }, 409);
    const notFree = await freeDraft(buildId);
    if (notFree) return json({ error: notFree }, 409);

    // The person: found by handle (blanks filled, nothing overwritten), or made.
    let personId: string;
    const { data: found } = await supabase.from('prospects').select('*').ilike('handle', handle).limit(1);
    if (found && found.length) {
      const p = found[0];
      personId = p.id;
      const fill: Record<string, unknown> = {};
      for (const [k, v] of Object.entries({ ...pp.patch, instagram_url: ig, display_name: str(body.display_name) })) {
        if (v && !p[k]) fill[k] = v;
      }
      if (Object.keys(fill).length) {
        const { error } = await supabase.from('prospects').update({ ...fill, updated_at: new Date().toISOString() }).eq('id', personId);
        if (error) return json({ error: 'could not update the person: ' + error.message }, 500);
      }
    } else {
      const row: Record<string, unknown> = { handle, instagram_url: ig, display_name: str(body.display_name) };
      for (const [k, v] of Object.entries(pp.patch)) if (v) row[k] = v;
      const { data: ins, error } = await supabase.from('prospects').insert(row).select('id').single();
      if (error || !ins) return json({ error: 'could not add the person: ' + (error?.message || 'no row') }, 500);
      personId = ins.id;
    }

    const r = await callFn('creator-invite', {
      action: 'invite', handle, build_ids: [buildId],
      display_name: str(body.display_name) || undefined,
      instagram_url: ig || undefined,
      source: pp.patch.where_found || undefined,
    });
    if (r.body?.skipped) {
      const again = await heldBy(handle);
      return json({ error: r.body.reason || 'an invite for this handle already exists', held: again ? { ...again, message: heldSentence(again) } : null }, 409);
    }
    if (r.status !== 200 || !r.body?.claim_url) {
      // Keep the build with the person, so Outreach shows it ready to invite.
      await attachBuilds(personId, [buildId]);
      return json({ error: (r.body?.error || `creator-invite answered ${r.status}`) + ' — the build is saved and waiting under this person in Outreach',
                    person_id: personId }, r.status && r.status !== 200 ? r.status : 502);
    }
    const { data: linked } = await supabase.from('prospects').select('creator_invite_id, email').eq('id', personId).maybeSingle();
    if (!linked?.creator_invite_id) {
      return json({ error: 'the invite was made but is not linked to this person — reload Outreach; the link below still works',
                    claim_url: r.body.claim_url, person_id: personId }, 500);
    }
    await logEvent(personId, 'link_copied', 'dm', 'Invite created from Post a Build; link shown once');
    return json({ success: true, handle, claim_url: r.body.claim_url, expires_at: r.body.expires_at,
                  person_id: personId, has_email: !!linked.email });
  }

  // ── add-to-invite: a build onto a handle's live invite ─────────────────
  if (action === 'add-to-invite') {
    const handle = String(body.handle || '').trim().replace(/^@/, '');
    if (!HANDLE_RE.test(handle)) return json({ error: 'handle must be 3–24 characters: letters, numbers, underscores' }, 400);
    const buildId = String(body.build_id || '').trim().toLowerCase();
    if (!UUID_RE.test(buildId)) return json({ error: 'build_id is required' }, 400);
    const held = await heldBy(handle);
    if (!held || held.kind !== 'invite') return json({ error: `@${handle} has no invite to add to` }, 409);
    if (!held.can_add) return json({ error: heldSentence(held) + ' — no builds can be added' }, 409);
    const notFree = await freeDraft(buildId);
    if (notFree) return json({ error: notFree }, 409);
    const { data: inv } = await supabase.from('creator_invites').select('id').ilike('handle', handle).neq('status', 'revoked').maybeSingle();
    if (!inv) return json({ error: 'the invite is gone' }, 409);
    const { data: links } = await supabase.from('creator_invite_builds').select('position').eq('invite_id', inv.id);
    // deno-lint-ignore no-explicit-any
    const pos = Math.max(-1, ...((links || []).map((l: any) => l.position ?? 0))) + 1;
    const { data: ins, error } = await supabase.from('creator_invite_builds')
      .insert({ invite_id: inv.id, build_id: buildId, position: pos }).select('build_id');
    if (error || !ins || !ins.length) return json({ error: 'not added: ' + (error?.message || 'no row came back') }, 500);
    if (held.person_id) {
      const { data: b } = await supabase.from('builds').select('name').eq('id', buildId).maybeSingle();
      await logEvent(held.person_id, 'note', null, `Build added to the invite from Post a Build: ${b?.name || buildId}`);
    }
    return json({ success: true, handle: held.handle, person_id: held.person_id, builds: held.builds + 1 });
  }

  // ── pipeline ───────────────────────────────────────────────────────────
  if (action === 'pipeline') {
    let q = supabase.from('outreach_pipeline').select('*').order('created_at', { ascending: false });
    if (!body.include_tests) q = q.eq('is_test', false);
    const { data, error } = await q;
    if (error) return json({ error: error.message }, 500);
    // deno-lint-ignore no-explicit-any
    const ids = (data || []).flatMap((r: any) => r.build_ids || []);
    // deno-lint-ignore no-explicit-any
    const map = await confirmedMap((data || []).map((r: any) => r.user_id).filter(Boolean));
    // deno-lint-ignore no-explicit-any
    const people = (data || []).map((r: any) => withConfirmed(r, map));
    return json({ people, builds: await buildsById(ids), today: new Date().toISOString().slice(0, 10) });
  }

  // ── drafts: the invite picker ──────────────────────────────────────────
  if (action === 'drafts') {
    const { data, error } = await supabase.from('builds')
      .select('id, name, created_at, platforms(name), build_photos(storage_path, thumb_path, is_hero, position)')
      .eq('status', 'draft').is('user_id', null).order('created_at', { ascending: false });
    if (error) return json({ error: error.message }, 500);
    const { data: onInvites } = await supabase.from('creator_invite_builds')
      .select('build_id, creator_invites!inner(handle, status)').neq('creator_invites.status', 'revoked');
    const held: Record<string, string> = {};
    // deno-lint-ignore no-explicit-any
    for (const r of (onInvites || []) as any[]) held[r.build_id] = '@' + r.creator_invites.handle;
    const map = await buildsById((data || []).map((b) => b.id));
    return json({
      // deno-lint-ignore no-explicit-any
      drafts: (data || []).map((b: any) => ({ ...map[b.id], platform: b.platforms?.name || null, on_invite: held[b.id] || null })),
    });
  }

  // ── add ────────────────────────────────────────────────────────────────
  if (action === 'add') {
    const pp = personPatch(body);
    if ('error' in pp) return json({ error: pp.error }, 400);
    if (!pp.patch.handle && !pp.patch.display_name) return json({ error: 'a handle or a name is required' }, 400);
    if (pp.patch.handle) {
      const { data: dup } = await supabase.from('prospects').select('id').ilike('handle', String(pp.patch.handle)).limit(1);
      if (dup && dup.length) return json({ error: `@${pp.patch.handle} is already in Outreach`, existing_id: dup[0].id }, 409);
    }
    const { ok, refused } = await resolveBuilds(body.build_ids, body.build_links);
    const { data: ins, error } = await supabase.from('prospects').insert(pp.patch).select('id').single();
    if (error || !ins) return json({ error: 'could not add: ' + (error?.message || 'no row') }, 500);
    const attachErr = await attachBuilds(ins.id, ok);
    return json({ success: true, person: await personRow(ins.id), refused, attach_error: attachErr });
  }

  // Every other action names one person.
  const id = String(body.id || '').trim();
  if (!UUID_RE.test(id)) return json({ error: 'id is required' }, 400);
  const { data: prospect, error: pErr } = await supabase.from('prospects').select('*').eq('id', id).maybeSingle();
  if (pErr) return json({ error: 'person lookup failed: ' + pErr.message }, 500);
  if (!prospect) return json({ error: 'no such person' }, 404);

  if (action === 'person') {
    const row = await personRow(id);
    const { data: events } = await supabase.from('outreach_events')
      .select('id, type, channel, at, note').eq('prospect_id', id).order('at', { ascending: false });
    let invite = null;
    if (prospect.creator_invite_id) {
      const { data } = await supabase.from('creator_invites')
        .select('handle, status, display_name, bio, instagram_url, youtube_url, sent_via, source').eq('id', prospect.creator_invite_id).maybeSingle();
      invite = data;
    }
    // The account's username once claimed: a creator may choose their own
    // at claim time, so it can differ from the invite handle.
    let username: string | null = null;
    if (row?.user_id) {
      const { data } = await supabase.from('profiles').select('username').eq('id', row.user_id).maybeSingle();
      username = data?.username ?? null;
    }
    return json({ person: row, prospect, invite, username, events: events || [], builds: await buildsById(row?.build_ids || []) });
  }

  if (action === 'update') {
    const pp = personPatch(body);
    if ('error' in pp) return json({ error: pp.error }, 400);
    if (!Object.keys(pp.patch).length) return json({ error: 'nothing to update' }, 400);
    const { data, error } = await supabase.from('prospects')
      .update({ ...pp.patch, updated_at: new Date().toISOString() }).eq('id', id).select('id');
    if (error) return json({ error: error.message }, 500);
    if (!data || data.length !== 1) return json({ error: 'not saved: no row updated' }, 500);
    return json({ success: true, person: await personRow(id) });
  }

  if (action === 'attach') {
    const { ok, refused } = await resolveBuilds(body.build_ids, body.build_links);
    const err = await attachBuilds(id, ok);
    if (err) return json({ error: err, refused }, 500);
    return json({ success: true, attached: ok.length, refused, person: await personRow(id) });
  }

  if (action === 'detach') {
    const b = String(body.build_id || '');
    const { data, error } = await supabase.from('prospect_builds').delete().eq('prospect_id', id).eq('build_id', b).select('build_id');
    if (error) return json({ error: error.message }, 500);
    if (!data || !data.length) return json({ error: 'that build is not attached to this person (an invite\'s builds are changed on the invite)' }, 409);
    return json({ success: true, person: await personRow(id) });
  }

  if (action === 'log') {
    const type = String(body.type || '');
    if (!LOG_TYPES.includes(type)) return json({ error: 'type must be one of: ' + LOG_TYPES.join(', ') }, 400);
    const channel = str(body.channel);
    if (channel && !CHANNELS.includes(channel)) return json({ error: 'channel must be dm, email or other' }, 400);
    const note = str(body.note);
    if (type === 'note' && !note) return json({ error: 'a note needs text' }, 400);
    if (note && note.length > 2000) return json({ error: 'note is over 2000 characters' }, 400);
    if (note && TOKEN_RE.test(note)) return json({ error: 'that note holds a claim link. Links are never stored — remove it.' }, 400);
    const ev = await logEvent(id, type, channel, note);
    if (ev.error) return json({ error: ev.error }, 500);
    return json({ success: true, event: ev, person: await personRow(id) });
  }

  if (action === 'lost') {
    const reason = str(body.reason);
    if (!reason) return json({ error: 'say why — the reason is the record' }, 400);
    if (reason.length > 500) return json({ error: 'reason is over 500 characters' }, 400);
    const { data, error } = await supabase.from('prospects')
      .update({ lost_at: new Date().toISOString(), lost_reason: reason, updated_at: new Date().toISOString() })
      .eq('id', id).select('id');
    if (error || !data || data.length !== 1) return json({ error: 'not saved: ' + (error?.message || 'no row updated') }, 500);
    await logEvent(id, 'lost', null, reason);
    return json({ success: true, person: await personRow(id) });
  }

  if (action === 'reopen') {
    if (!prospect.lost_at) return json({ error: 'not marked lost' }, 409);
    const { data, error } = await supabase.from('prospects')
      .update({ lost_at: null, lost_reason: null, updated_at: new Date().toISOString() }).eq('id', id).select('id');
    if (error || !data || data.length !== 1) return json({ error: 'not saved: ' + (error?.message || 'no row updated') }, 500);
    await logEvent(id, 'reopened', null, null);
    return json({ success: true, person: await personRow(id) });
  }

  // ── copy-dm: rotate and return the link once ───────────────────────────
  if (action === 'copy-dm') {
    let r;
    let channel: string;
    if (prospect.creator_invite_id) {
      const { data: inv } = await supabase.from('creator_invites').select('handle, status').eq('id', prospect.creator_invite_id).maybeSingle();
      if (!inv) return json({ error: 'the invite is gone' }, 409);
      r = await callFn('creator-invite', { action: 'new-link', handle: inv.handle });
      channel = 'dm';
    } else if (prospect.claim_invite_id) {
      const { data: inv } = await supabase.from('claim_invites').select('email, build_id').eq('id', prospect.claim_invite_id).maybeSingle();
      if (!inv) return json({ error: 'the invite is gone' }, 409);
      r = await callFn('launch-invite', { action: 'link', email: inv.email, build_id: inv.build_id });
      channel = 'email';
    } else {
      return json({ error: 'no invite yet — create one first' }, 409);
    }
    if (r.status !== 200 || !r.body?.claim_url) {
      return json({ error: r.body?.error || `the invite function answered ${r.status}` }, r.status && r.status !== 200 ? r.status : 502);
    }
    // The URL goes back to the admin and nowhere else; the event says only
    // that a link was made, and on which invite.
    await logEvent(id, 'link_copied', channel === 'dm' ? 'dm' : null,
      channel === 'dm' ? 'Fresh DM link (the previous one stopped working)' : 'Fresh link for the email invite (the previous one stopped working)');
    return json({ success: true, claim_url: r.body.claim_url, expires_at: r.body.expires_at, person: await personRow(id) });
  }

  // ── invite: a new creator invite for this person ───────────────────────
  if (action === 'invite') {
    if (prospect.claim_invite_id) return json({ error: 'this person already has an email invite' }, 409);
    if (prospect.creator_invite_id) {
      const { data: inv } = await supabase.from('creator_invites').select('status').eq('id', prospect.creator_invite_id).maybeSingle();
      if (inv && inv.status !== 'revoked') return json({ error: 'this person already has a live invite — use Copy DM' }, 409);
    }
    const handle = String(body.handle || '').trim().replace(/^@/, '');
    if (!HANDLE_RE.test(handle)) return json({ error: 'handle must be 3–24 characters: letters, numbers, underscores' }, 400);
    const ids = (Array.isArray(body.build_ids) ? body.build_ids : []).map((x: unknown) => String(x));
    if ('email' in body && str(body.email)) {
      const ep = personPatch({ email: body.email });
      if ('error' in ep) return json({ error: ep.error }, 400);
      const { error } = await supabase.from('prospects').update({ email: ep.patch.email, updated_at: new Date().toISOString() }).eq('id', id);
      if (error) return json({ error: 'could not save the email: ' + error.message }, 500);
    }
    if (!ids.length) return json({ error: 'pick at least one private draft build' }, 400);
    // The insert trigger links the invite to the person waiting under this
    // handle, so the person carries the invite's handle before the call.
    if ((prospect.handle || '').toLowerCase() !== handle.toLowerCase()) {
      const { error } = await supabase.from('prospects').update({ handle, updated_at: new Date().toISOString() }).eq('id', id);
      if (error) return json({ error: 'could not set the handle: ' + error.message }, 500);
    }
    const r = await callFn('creator-invite', {
      action: 'invite', handle, build_ids: ids,
      display_name: str(body.display_name) || prospect.display_name || undefined,
      bio: str(body.bio) || undefined,
      instagram_url: str(body.instagram_url) || prospect.instagram_url || undefined,
      youtube_url: str(body.youtube_url) || prospect.youtube_url || undefined,
      source: prospect.where_found || undefined,
    });
    if (r.status !== 200 || !r.body?.claim_url) {
      return json({ error: r.body?.error || r.body?.reason || `creator-invite answered ${r.status}` }, r.status && r.status !== 200 ? r.status : 502);
    }
    // Believe the row, not the call: the person must now carry the invite.
    const { data: linked } = await supabase.from('prospects').select('creator_invite_id').eq('id', id).maybeSingle();
    if (!linked?.creator_invite_id) {
      return json({ error: 'the invite was made but is not linked to this person — reload; the link below still works', claim_url: r.body.claim_url }, 500);
    }
    // The builds now live on the invite; drop them from the person's own list.
    await supabase.from('prospect_builds').delete().eq('prospect_id', id).in('build_id', ids);
    await logEvent(id, 'link_copied', 'dm', 'Invite created; DM link made');
    return json({ success: true, claim_url: r.body.claim_url, expires_at: r.body.expires_at, person: await personRow(id) });
  }

  // ── send-email ─────────────────────────────────────────────────────────
  if (action === 'send-email') {
    if (prospect.creator_invite_id) {
      const to = str(prospect.email);
      if (!to) return json({ error: 'no email for this person — add one first' }, 409);
      const resendKey = Deno.env.get('RESEND_API_KEY');
      if (!resendKey) return json({ error: 'Server misconfigured: RESEND_API_KEY missing' }, 500);
      const { data: inv } = await supabase.from('creator_invites')
        .select('id, handle, status, token_hash').eq('id', prospect.creator_invite_id).maybeSingle();
      if (!inv || inv.status === 'revoked') return json({ error: 'the invite is gone' }, 409);
      if (inv.status === 'claimed')  return json({ error: 'already claimed — nothing to send' }, 409);
      if (inv.status === 'declined') return json({ error: 'they said no — no email for a declined invite' }, 409);
      // The link Post a Build just showed, if it is still the live one;
      // otherwise a fresh one (which kills the old).
      let claimUrl: string | null = null;
      let rotated = false;
      const given = str(body.claim_url);
      if (given) {
        const raw = given.startsWith(CREATOR_LINK) ? given.slice(CREATOR_LINK.length) : '';
        if (!raw || !/^[A-Za-z0-9_-]{16,}$/.test(raw) || !inv.token_hash || (await sha256Hex(raw)) !== inv.token_hash) {
          return json({ error: 'that link is no longer the current one — use Send email in Outreach for a fresh one' }, 409);
        }
        claimUrl = given;
      } else {
        const r = await callFn('creator-invite', { action: 'new-link', handle: inv.handle });
        if (r.status !== 200 || !r.body?.claim_url) {
          return json({ error: r.body?.error || `creator-invite answered ${r.status}` }, r.status && r.status !== 200 ? r.status : 502);
        }
        claimUrl = r.body.claim_url;
        rotated = true;
      }
      const { data: first } = await supabase.from('creator_invite_builds')
        .select('build_id, position').eq('invite_id', inv.id).order('position', { ascending: true }).limit(1);
      const mail = creatorInviteEmail(claimUrl!, inv.handle, await loadEmailBuild(supabase, first && first.length ? first[0].build_id : null));
      const sent = await sendEmail({ apiKey: resendKey, to, subject: mail.subject, html: mail.html, text: mail.text });
      logSend('outreach-admin', 'creator-invite-email', inv.id, sent);
      if (!sent.ok) {
        // A rotated link is the only live one now, so it goes back to the
        // admin with the failure — to DM instead.
        return json({ error: `Resend did not accept the email (${sent.status}: ${sent.body})`,
                      ...(rotated ? { claim_url: claimUrl } : {}) }, 502);
      }
      await logEvent(id, 'email_sent', 'email', rotated
        ? 'Creator invite emailed (new link; the previous one stopped working)'
        : 'Creator invite emailed');
      return json({ success: true, rotated, person: await personRow(id) });
    }
    if (prospect.claim_invite_id) {
      const { data: inv } = await supabase.from('claim_invites').select('email, build_id').eq('id', prospect.claim_invite_id).maybeSingle();
      if (!inv) return json({ error: 'the invite is gone' }, 409);
      const r = await callFn('launch-invite', { action: 'resend', email: inv.email, build_id: inv.build_id });
      if (r.status !== 200 || !r.body?.success) {
        return json({ error: r.body?.error || `launch-invite answered ${r.status}` }, r.status && r.status !== 200 ? r.status : 502);
      }
      await logEvent(id, 'email_sent', 'email', 'Email invite re-sent (new link; the previous one stopped working)');
      return json({ success: true, rotated: true, person: await personRow(id) });
    }
    return json({ error: 'no invite yet — create one first' }, 409);
  }

  // ── revoke ─────────────────────────────────────────────────────────────
  if (action === 'revoke') {
    if (prospect.creator_invite_id) {
      const { data: inv } = await supabase.from('creator_invites').select('handle').eq('id', prospect.creator_invite_id).maybeSingle();
      if (!inv) return json({ error: 'the invite is gone' }, 409);
      const r = await callFn('creator-invite', { action: 'revoke', handle: inv.handle });
      if (r.status !== 200) return json({ error: r.body?.error || `creator-invite answered ${r.status}` }, r.status || 502);
      return json({ success: true, person: await personRow(id), draft_builds_kept: r.body.draft_builds_kept || [] });
    }
    if (prospect.claim_invite_id) {
      const { data: inv } = await supabase.from('claim_invites').select('email, build_id').eq('id', prospect.claim_invite_id).maybeSingle();
      if (!inv) return json({ error: 'the invite is gone' }, 409);
      const r = await callFn('launch-invite', { action: 'release', email: inv.email, build_id: inv.build_id });
      if (r.status !== 200) return json({ error: r.body?.error || `launch-invite answered ${r.status}` }, r.status || 502);
      return json({ success: true, person: await personRow(id), warning: r.body.warning || null });
    }
    return json({ error: 'no invite to revoke — use Mark lost' }, 409);
  }

  // ── resend-confirmation ────────────────────────────────────────────────
  // Supabase's own Confirm signup email again, for a claimed account that
  // never confirmed. Through the ANON client, the way the sign-up sent it,
  // to the return address the sign-up recorded (signup_completions), else
  // the sign-in page.
  if (action === 'resend-confirmation') {
    const row = await personRow(id);
    if (!row?.user_id) return json({ error: 'this person has no account yet' }, 409);
    const u = await supabase.auth.admin.getUserById(row.user_id);
    const user = u?.data?.user;
    if (u.error || !user) return json({ error: 'the account is gone' }, 409);
    if (user.email_confirmed_at) return json({ error: 'already_confirmed', person: row }, 409);
    if (!user.email) return json({ error: 'the account has no email address' }, 409);
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    if (!anonKey) return json({ error: 'Server misconfigured' }, 500);
    const ok = await rateOk(supabase, 'admin-resend:' + row.user_id, RESEND_CONFIRMATION_LIMIT);
    if (ok === null) return json({ error: 'unavailable' }, 503);
    if (!ok) return json({ error: 'rate_limited' }, 429);
    const { data: comp } = await supabase.from('signup_completions').select('return_url').eq('user_id', row.user_id).maybeSingle();
    const anon = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
    if (!await resendConfirmation(anon, user.email, comp?.return_url || `${SITE}/gunforma-signin.html`)) {
      return json({ error: 'send_failed' }, 502);
    }
    const event = await logEvent(id, 'note', 'email', 'Resent the confirmation email');
    return json({ success: true, event, person: row });
  }

  return json({ error: 'unhandled action' }, 400);
});
