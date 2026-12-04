// launch-invite.test.mjs — every branch of supabase/functions/launch-invite,
// run against a fake Supabase and a stubbed Resend.
//
//   node --test scripts/launch-invite.test.mjs      (Node 22.13 or newer)
//
// Run it before `supabase functions deploy launch-invite`. It is NOT a build
// check: the function is TypeScript, and stripping its types needs
// node:module's stripTypeScriptTypes, which the site build's Node 20 does not
// have. See NOT_BUILD_CHECKS in scripts/check-all.sh.
//
// What it is for. The function has three actions and most of its lines are
// refusals. Since the 7-day claim links (supabase/claim_invites.sql) it no
// longer sends through Supabase's mailer: it creates the user pre-confirmed,
// writes a claim_invites row holding sha256(token), and POSTs OUR OWN email
// to Resend carrying the raw token. So the things worth watching fail are:
//
//   - the hash in the row is the hash of the token in the email, and the raw
//     token is nowhere else — not in the row, not in the response;
//   - a re-run is an idempotent skip that sends nothing;
//   - resend needs an open invite, rotates the token, and the old one dies;
//   - release is refused the moment claimed_at is set, and otherwise hands
//     the build back without the cascade eating it (builds.user_id ->
//     profiles, profiles.id -> auth.users, build_photos.user_id -> auth.users,
//     claim_invites.user_id -> auth.users — the fake implements all four);
//   - a Resend outage is reported as a warning, never as a clean launch.
//
// global fetch is REPLACED for the whole run. Every call is recorded and only
// the Resend endpoint is answered; anything else throws. No real email can
// leave this file.
//
// What it cannot tell you: whether Supabase behaves like the fake. The one
// assumption that matters is that auth.admin.createUser with email_confirm
// refuses an address that already exists rather than returning the old user.
// That is how supabase/auth's admin handler reads (internal/api/admin.go),
// and the function tolerates either answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as nodeModule from 'node:module';

const ROOT   = join(dirname(fileURLToPath(import.meta.url)), '..');
const FN_DIR = join(ROOT, 'supabase/functions');
const SRC    = join(FN_DIR, 'launch-invite/index.ts');

const ADMIN = '00000000-0000-4000-8000-00000000000a';
const BUILD = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CLAIM = 'https://gunforma.com/gunforma-claim.html';
const RESEND_URL = 'https://api.resend.com/emails';
const RESEND_KEY = 'resend-test-key';
const DAY_MS = 24 * 60 * 60 * 1000;

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

// ── the fake ────────────────────────────────────────────────────────────────
let db;
let nextId = 1;
const uid = () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(nextId++).padStart(12, '0')}`;

function reset() {
  nextId = 1;
  db = {
    users:    [{ id: ADMIN, email: 'admin@gunforma.test', email_confirmed_at: 'x', last_sign_in_at: 'x' }],
    profiles: [{ id: ADMIN, role: 'admin', created_at: '2026-01-01', onboarding_complete: true }],
    builds:   [{ id: BUILD, user_id: null, name: 'P365 Complete Build' }, { id: OTHER, user_id: null, name: 'Other <Build> & Co' }],
    // p2 is the hero on purpose: the email must pick the hero, not the first row.
    photos:   [{ id: 'p1', build_id: BUILD, user_id: ADMIN, storage_path: 'adm/b1/second.jpg', is_hero: false, position: 1 },
               { id: 'p2', build_id: BUILD, user_id: ADMIN, storage_path: 'adm/b1/hero.jpg', is_hero: true, position: 2 },
               { id: 'p3', build_id: OTHER, user_id: ADMIN, storage_path: 'adm/b2/hero.jpg', is_hero: true, position: 1 }],
    invites:  [],          // public.claim_invites
    sent:     [],          // every Resend POST: { auth, from, reply_to, to, subject, html, text, headers }
    // Switches for the failures worth simulating.
    unlinkMatchesNothing: false,
    unsubColumnMissing:   false,   // before *_claim_invites_unsubscribed.sql is applied
    inviteInsertFails:    false,
    resendFails:          false,
    resendNoId:           false,   // a 2xx with no message id: not a send
  };
}

const TABLES = { builds: 'builds', build_photos: 'photos', profiles: 'profiles', claim_invites: 'invites' };

// Enough of the PostgREST query builder for what the function writes:
// select/update/insert, eq/is, order/limit, maybeSingle/single, awaited.
function from(table) {
  const key = TABLES[table];
  if (!key) throw new Error('launch-invite reached a table the fake does not have: ' + table);
  const q = { filters: [], patch: null, insertRow: null, wantRows: false, single: false, lim: null, ord: null };
  const api = {
    select(cols)  { q.wantRows = true; q.cols = cols || ''; return api; },
    update(patch) { q.patch = patch; q.wantRows = false; return api; },
    insert(row)   { q.insertRow = row; q.wantRows = false; return api; },
    eq(col, val)  { q.filters.push((r) => r[col] === val); return api; },
    is(col, val)  { q.filters.push((r) => (val === null ? r[col] == null : r[col] === val)); return api; },
    order(col, opt) { q.ord = [col, opt && opt.ascending === false ? -1 : 1]; return api; },
    limit(n)      { q.lim = n; return api; },
    maybeSingle() { q.single = true; return api; },
    single()      { q.single = true; return api; },
    then(resolve, reject) { return Promise.resolve().then(run).then(resolve, reject); },
  };
  function run() {
    // Before the migration, any read or write naming the new column fails the
    // whole statement, the way PostgREST answers 42703.
    if (key === 'invites' && db.unsubColumnMissing &&
        ((q.cols || '').includes('unsubscribed_at') || (q.patch && 'unsubscribed_at' in q.patch))) {
      return { data: null, error: { message: 'column claim_invites.unsubscribed_at does not exist' } };
    }
    if (q.insertRow) {
      if (key === 'invites' && db.inviteInsertFails) {
        return { data: null, error: { message: 'insert refused (simulated)' } };
      }
      const row = {
        id: uid(), send_count: 0, redeem_count: 0, resend_count: 0, claimed_at: null,
        created_at: new Date(Date.now() + db[key].length).toISOString(),   // insertion order
        ...q.insertRow,
      };
      db[key].push(row);
      return { data: q.single ? { ...row } : [{ ...row }], error: null };
    }
    let hit = db[key].filter((r) => q.filters.every((f) => f(r)));
    if (q.patch) {
      if (key === 'builds' && db.unlinkMatchesNothing && q.patch.user_id === null) hit = [];
      hit.forEach((r) => Object.assign(r, q.patch));
      return { data: q.wantRows ? hit.map((r) => ({ ...r })) : null, error: null };
    }
    if (q.ord) hit = hit.slice().sort((a, b) => (a[q.ord[0]] < b[q.ord[0]] ? -1 : 1) * q.ord[1]);
    if (q.lim != null) hit = hit.slice(0, q.lim);
    if (q.single) return { data: hit[0] ? { ...hit[0] } : null, error: null };
    return { data: hit.map((r) => ({ ...r })), error: null };
  }
  return api;
}

const admin = {
  async listUsers({ page, perPage }) {
    const start = (page - 1) * perPage;
    return { data: { users: db.users.slice(start, start + perPage).map((u) => ({ ...u })) }, error: null };
  },
  // Mirrors supabase/auth internal/api/admin.go: an existing address is
  // refused; a new one is created, confirmed at once when email_confirm is
  // set, and handle_new_user seeds its profile unonboarded.
  async createUser({ email, email_confirm }) {
    if (db.users.find((u) => u.email === email)) {
      return { data: { user: null }, error: { message: 'A user with this email address has already been registered' } };
    }
    const user = { id: uid(), email, email_confirmed_at: email_confirm ? 'now' : null, last_sign_in_at: null };
    db.users.push(user);
    db.profiles.push({ id: user.id, role: 'user', created_at: '2026-10-16', onboarding_complete: false });
    return { data: { user: { ...user } }, error: null };
  },
  // The four cascades, as the live schema has them.
  async deleteUser(id) {
    db.users    = db.users.filter((u) => u.id !== id);
    db.profiles = db.profiles.filter((p) => p.id !== id);
    const gone  = db.builds.filter((b) => b.user_id === id).map((b) => b.id);
    db.builds   = db.builds.filter((b) => b.user_id !== id);
    db.photos   = db.photos.filter((p) => p.user_id !== id && !gone.includes(p.build_id));
    db.invites  = db.invites.filter((i) => i.user_id !== id);
    return { data: {}, error: null };
  },
};

globalThis.__fakeSupabase = { createClient: () => ({ from, auth: { admin } }) };

// ── the network ─────────────────────────────────────────────────────────────
// Replaced for the whole run. Only Resend is answered; everything else is a
// test failure, not a request.
globalThis.fetch = async (url, init) => {
  if (String(url) !== RESEND_URL) throw new Error('launch-invite made a network call this test does not expect: ' + url);
  const body = JSON.parse(init.body);
  db.sent.push({ auth: init.headers.Authorization, from: body.from, reply_to: body.reply_to, to: body.to, subject: body.subject, html: body.html, text: body.text, headers: body.headers });
  if (db.resendFails) return new Response('simulated resend outage', { status: 500 });
  if (db.resendNoId) return new Response('{}', { status: 200 });
  return new Response(JSON.stringify({ id: 'email_' + db.sent.length }), { status: 200 });
};

// The function's own log lines (logSend and the link line) are captured, not
// printed, so the test can hold them to what they may say.
const fnLogs = [];
for (const k of ['log', 'error']) {
  const orig = console[k].bind(console);
  console[k] = (...a) => {
    if (typeof a[0] === 'string' && a[0].startsWith('{"fn":')) fnLogs.push({ level: k, line: a[0] });
    else orig(...a);
  };
}

// ── load the real functions ─────────────────────────────────────────────────
// launch-invite, resend-claim and invite-unsubscribe, each with the real
// _shared modules and the fake client, each captured from its Deno.serve.
let handler;
const env = { SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'env-service-key', RESEND_API_KEY: RESEND_KEY };
let served = null;
globalThis.Deno = {
  env: { get: (k) => env[k] },
  serve: (fn) => { served = fn; },
};

if (typeof nodeModule.stripTypeScriptTypes !== 'function') {
  throw new Error('launch-invite.test.mjs needs Node 22.13 or newer (node:module stripTypeScriptTypes). This is Node ' + process.version);
}
const IMPORT = "import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';";
let shared;   // the stripped _shared/email module, for signing and rendering in tests
async function loadFn(name) {
  const ts = await readFile(join(FN_DIR, name, 'index.ts'), 'utf8');
  // If the import lines change, this must fail loudly rather than test a file
  // that still reaches for the real client or the real modules.
  assert.ok(ts.includes(IMPORT), name + ' no longer imports supabase-js the way this test expects');
  assert.ok(ts.includes("from '../_shared/email.ts'"), name + ' no longer imports _shared/email.ts the way this test expects');
  const dir = await mkdtemp(join(tmpdir(), name + '-'));
  await mkdir(join(dir, '_shared'));
  // The shared modules are real: the hash the test recomputes is the hash
  // the function stores only if token.ts is the one under test.
  for (const m of ['token', 'email']) {
    const src = await readFile(join(FN_DIR, '_shared', m + '.ts'), 'utf8');
    await writeFile(join(dir, '_shared', m + '.mjs'), nodeModule.stripTypeScriptTypes(src));
  }
  const js = nodeModule.stripTypeScriptTypes(ts
    .replace(IMPORT, 'const { createClient } = globalThis.__fakeSupabase;')
    .replace("'../_shared/token.ts'", "'./_shared/token.mjs'")
    .replace("'../_shared/email.ts'", "'./_shared/email.mjs'"));
  const out = join(dir, 'index.mjs');
  await writeFile(out, js);
  served = null;
  await import(pathToFileURL(out).href);
  assert.equal(typeof served, 'function', name + ' never called Deno.serve');
  if (!shared) shared = await import(pathToFileURL(join(dir, '_shared', 'email.mjs')).href);
  return served;
}
{
  const ts = await readFile(SRC, 'utf8');
  assert.ok(ts.includes("from '../_shared/token.ts'"), 'launch-invite no longer imports _shared/token.ts the way this test expects');
}
handler = await loadFn('launch-invite');
const resendClaim = await loadFn('resend-claim');
const unsubscribeFn = await loadFn('invite-unsubscribe');

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (role) => `h.${b64({ role })}.s`;

async function call(body, { role = 'service_role' } = {}) {
  const res = await handler(new Request('http://fn/launch-invite', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt(role)}` },
    body: JSON.stringify(body),
  }));
  return { status: res.status, body: await res.json() };
}

const build  = (id = BUILD) => db.builds.find((b) => b.id === id);
const user   = (email) => db.users.find((u) => u.email === email);
const invite = (email) => db.invites.find((i) => i.email === email);
const owners = (id = BUILD) => [...new Set(db.photos.filter((p) => p.build_id === id).map((p) => p.user_id))];
// What the trigger mark_claim_claimed does when onboarding completes.
const claim  = (email) => { invite(email).claimed_at = 'now'; db.profiles.find((p) => p.id === user(email).id).onboarding_complete = true; };
// The raw token, read from where it is meant to be: the emailed URL.
const tokenIn = (mail) => {
  if (typeof mail === 'string') mail = { html: mail };
  const m = mail.html.match(/gunforma-claim\.html\?t=([A-Za-z0-9_-]+)/);
  assert.ok(m, 'the email carries no claim URL');
  return m[1];
};
const snapshot = () => JSON.stringify({ users: db.users, builds: db.builds, photos: db.photos, profiles: db.profiles, invites: db.invites });

// ── invite ──────────────────────────────────────────────────────────────────
test('invite: creates a confirmed user, links the build and its photos, stores sha256(token), emails the token', async () => {
  reset();
  const before = Date.now();
  const r = await call({ email: 'A@Example.com', build_id: BUILD, name: 'Ada', phone: '555-0100' });
  assert.equal(r.status, 200);
  assert.equal(r.body.success, true);
  assert.equal(r.body.resent, false);
  assert.equal(r.body.warning, undefined);

  const u = user('a@example.com');
  assert.ok(u, 'no user was created');
  assert.ok(u.email_confirmed_at, 'the user was created unconfirmed — the token, not the email, is the credential');
  assert.equal(db.profiles.find((p) => p.id === u.id).onboarding_complete, false);
  assert.equal(r.body.user_id, u.id);
  assert.equal(build().user_id, u.id);
  assert.deepEqual(owners(), [u.id]);
  assert.deepEqual(owners(OTHER), [ADMIN], 'another build\'s photos were touched');

  // One email, through Resend, with our key, to the lowercased address.
  assert.equal(db.sent.length, 1);
  const mail = db.sent[0];
  assert.equal(mail.auth, 'Bearer ' + RESEND_KEY);
  assert.equal(mail.to, 'a@example.com');
  assert.equal(mail.from, 'Alex at Gunforma <alex@gunforma.com>');
  assert.equal(mail.reply_to, 'alex@gunforma.com');
  assert.equal(mail.subject, 'P365 Complete Build is up on Gunforma');
  const raw = tokenIn(mail);
  assert.match(raw, /^[A-Za-z0-9_-]{43}$/, '32 random bytes as base64url');
  assert.ok(mail.html.includes(`${CLAIM}?t=${raw}`));

  // The row holds the hash of THAT token, 7 days of life, and nothing raw.
  const inv = invite('a@example.com');
  assert.ok(inv, 'no claim_invites row');
  assert.equal(inv.token_hash, sha256(raw));
  assert.equal(inv.user_id, u.id);
  assert.equal(inv.build_id, BUILD);
  assert.equal(inv.name, 'Ada');
  assert.equal(inv.phone, '555-0100');
  assert.equal(inv.send_count, 1);
  assert.equal(inv.claimed_at, null);
  assert.ok(inv.sent_at && inv.last_sent_at);
  const life = new Date(inv.expires_at).getTime() - new Date(inv.sent_at).getTime();
  assert.ok(Math.abs(life - 7 * DAY_MS) < 5000, `expires ${life / DAY_MS} days after sending, not 7`);
  assert.ok(new Date(inv.expires_at).getTime() >= before + 7 * DAY_MS - 5000);
  assert.equal(r.body.expires_at, inv.expires_at);

  assert.ok(!JSON.stringify(db.invites).includes(raw), 'the raw token reached the database');
  assert.ok(!JSON.stringify(r.body).includes(raw), 'the raw token reached the caller');
  assert.ok(!JSON.stringify(r.body).includes(inv.token_hash), 'the token hash reached the caller');
});

test('invite: a re-run is an idempotent skip — nothing sent, nothing created, and it says who has not claimed', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  const before = snapshot();

  const again = await call({ email: 'a@example.com', build_id: BUILD });
  assert.equal(again.status, 200);
  assert.equal(again.body.skipped, true);
  assert.equal(again.body.unclaimed, true);
  assert.match(again.body.reason, /not claimed yet/);
  assert.equal(again.body.user_id, user('a@example.com').id);
  assert.equal(again.body.invited_at, invite('a@example.com').sent_at);
  assert.equal(db.sent.length, 1, 'a plain re-run emailed the builder again');
  assert.equal(snapshot(), before, 'a plain re-run changed something');

  claim('a@example.com');
  const claimed = await call({ email: 'a@example.com', build_id: BUILD });
  assert.equal(claimed.body.skipped, true);
  assert.equal(claimed.body.unclaimed, undefined);
  assert.match(claimed.body.reason, /already claimed/);
  assert.equal(db.sent.length, 1);
});

test('invite: never overwrites a build linked to someone else, and never adopts an account it did not invite', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  const owner = build().user_id;

  const stranger = await call({ email: 'b@example.com', build_id: BUILD });
  assert.equal(stranger.body.skipped, true);
  assert.match(stranger.body.reason, /refusing to overwrite/);
  assert.equal(build().user_id, owner);
  assert.equal(user('b@example.com'), undefined, 'an account was created for a refused invite');
  assert.equal(invite('b@example.com'), undefined, 'an invite row was written for a refused invite');

  // An account with no invite row — made some other way — is a question, not
  // an invite.
  db.users.push({ id: uid(), email: 'c@example.com', email_confirmed_at: 'x', last_sign_in_at: null });
  const orphan = await call({ email: 'c@example.com', build_id: OTHER });
  assert.equal(orphan.body.skipped, true);
  assert.match(orphan.body.reason, /investigate/);
  assert.equal(build(OTHER).user_id, null);

  // A build already linked to this email's account, but no invite row: the
  // half-finished shape, which --release repairs.
  db.invites = [];
  const half = await call({ email: 'a@example.com', build_id: BUILD });
  assert.equal(half.body.skipped, true);
  assert.match(half.body.reason, /release it first/);

  assert.equal(db.sent.length, 1, 'a refused invite sent an email');
});

test('invite: a Resend outage is a 502 naming Resend\'s error and the resend command, and the row stays so --resend can repair it', async () => {
  reset();
  db.resendFails = true;
  const r = await call({ email: 'a@example.com', build_id: BUILD });
  assert.equal(r.status, 502, 'an email Resend refused was answered as sent');
  assert.notEqual(r.body.success, true);
  assert.equal(r.body.email_failed, true);
  assert.match(r.body.error, /Resend did not accept the email \(500: simulated resend outage\)/);
  assert.match(r.body.error, /--resend a@example\.com/);
  assert.ok(user('a@example.com'));
  assert.equal(build().user_id, user('a@example.com').id);
  assert.ok(invite('a@example.com'), 'the invite row was lost with the email');
  assert.equal(db.sent.length, 1, 'the one attempt');

  // And the repair works: a resend over a healthy Resend.
  db.resendFails = false;
  const fixed = await call({ email: 'a@example.com', build_id: BUILD, action: 'resend' });
  assert.equal(fixed.body.resent, true);
  assert.equal(fixed.body.warning, undefined);
  assert.equal(invite('a@example.com').token_hash, sha256(tokenIn(db.sent[1])));
});

test('invite: a 2xx from Resend with no message id is not a send', async () => {
  reset();
  db.resendNoId = true;
  const r = await call({ email: 'a@example.com', build_id: BUILD });
  assert.equal(r.status, 502);
  assert.equal(r.body.email_failed, true);
  db.resendNoId = false;
  const ok = await call({ email: 'a@example.com', build_id: BUILD, action: 'resend' });
  assert.equal(ok.status, 200);
  assert.match(ok.body.email_id, /^email_\d+$/, 'the Resend id is not passed back');
});

test('invite: the email carries a plain-text part with the same claim URL, and no markup or entities', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  const mail = db.sent[0];
  assert.equal(typeof mail.text, 'string', 'sent HTML only');
  const url = `${CLAIM}?t=${tokenIn(mail)}`;
  assert.ok(mail.text.split('\n').includes(url), 'the claim URL is not on a line of its own in the text part');
  assert.doesNotMatch(mail.text, /<[a-z\/]|&[a-z#0-9]+;/i, 'markup or an HTML entity leaked into the text part');
  assert.match(mail.text, /Claim your build:/);
  assert.match(mail.text, /This link works for 7 days\./);
  assert.match(mail.text, /Hey, it's Alex from Gunforma\. I put your P365 Complete Build up on the site:/);
});

test('invite: a claim_invites insert that fails sends nothing and says so', async () => {
  reset();
  db.inviteInsertFails = true;
  const r = await call({ email: 'a@example.com', build_id: BUILD });
  assert.equal(r.body.success, true);
  assert.match(r.body.warning, /claim-invite row failed/);
  assert.equal(db.sent.length, 0, 'an email went out carrying a token nothing stored');
  assert.equal(db.invites.length, 0);
});

// ── resend ──────────────────────────────────────────────────────────────────
test('resend: rotates the token on the existing row, kills the old link, and changes nothing else', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  const first = { ...invite('a@example.com') };     // a copy: the row is updated in place
  const oldHash = first.token_hash;
  const oldToken = tokenIn(db.sent[0]);
  const before = JSON.stringify({ users: db.users, builds: db.builds, photos: db.photos, profiles: db.profiles });

  const r = await call({ email: 'a@example.com', build_id: BUILD, action: 'resend' });
  assert.equal(r.status, 200);
  assert.equal(r.body.resent, true);
  assert.equal(r.body.warning, undefined);
  assert.equal(r.body.user_id, user('a@example.com').id);

  assert.equal(db.invites.length, 1, 'a resend made a second row');
  const inv = invite('a@example.com');
  assert.equal(inv.id, first.id);
  assert.notEqual(inv.token_hash, oldHash, 'the token was not rotated');
  assert.equal(db.sent.length, 2);
  assert.equal(db.sent[1].to, 'a@example.com');
  assert.equal(db.sent[1].subject, 'P365 Complete Build is up on Gunforma');
  const newToken = tokenIn(db.sent[1]);
  assert.notEqual(newToken, oldToken);
  assert.equal(inv.token_hash, sha256(newToken), 'the emailed token is not the stored one');
  assert.equal(db.invites.some((i) => i.token_hash === sha256(oldToken)), false, 'the old link still redeems');
  assert.equal(inv.send_count, 2);
  assert.ok(new Date(inv.last_sent_at) >= new Date(first.last_sent_at));
  assert.ok(new Date(inv.expires_at) >= new Date(first.expires_at));
  assert.equal(r.body.expires_at, inv.expires_at);
  assert.equal(JSON.stringify({ users: db.users, builds: db.builds, photos: db.photos, profiles: db.profiles }), before);
});

test('resend: needs an existing, unclaimed invite', async () => {
  reset();
  const none = await call({ email: 'a@example.com', build_id: BUILD, action: 'resend' });
  assert.equal(none.status, 409);
  assert.match(none.body.error, /nothing to resend/);

  await call({ email: 'a@example.com', build_id: BUILD });
  claim('a@example.com');
  const before = snapshot();
  const claimed = await call({ email: 'a@example.com', build_id: BUILD, action: 'resend' });
  assert.equal(claimed.status, 409);
  assert.equal(claimed.body.claimed, true);
  assert.match(claimed.body.error, /already claimed/);
  assert.equal(snapshot(), before, 'a refused resend changed the row');
  assert.equal(db.sent.length, 1, 'a refused resend sent an email');
});

test('logs: every send logs Resend\'s id or its error, and no log line carries a token or an address', async () => {
  reset();
  fnLogs.length = 0;
  await call({ email: 'a@example.com', build_id: BUILD });
  db.resendFails = true;
  await call({ email: 'a@example.com', build_id: BUILD, action: 'resend' });
  db.resendFails = false;
  const linked = await call({ email: 'a@example.com', build_id: BUILD, action: 'link' });
  const parsed = fnLogs.map((l) => ({ ...l, j: JSON.parse(l.line) }));
  const ok = parsed.find((l) => l.j.what === 'invite');
  assert.equal(ok.level, 'log');
  assert.equal(ok.j.resend_id, 'email_1');
  const bad = parsed.find((l) => l.j.what === 'resend');
  assert.equal(bad.level, 'error');
  assert.equal(bad.j.resend_id, null);
  assert.match(bad.j.error, /simulated resend outage/);
  assert.ok(parsed.find((l) => l.j.what === 'link'), 'a link is not logged');
  const tokens = [...db.sent.map((m) => tokenIn(m)), tokenIn(linked.body.claim_url)];
  for (const l of fnLogs) {
    for (const t of tokens) assert.equal(l.line.includes(t), false, 'a raw token reached the function log');
    assert.equal(l.line.includes('a@example.com'), false, 'an address reached the function log');
  }
});

// ── link ────────────────────────────────────────────────────────────────────
test('link: rotates the token exactly like resend, returns the URL instead of emailing it, and the old link dies', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  const first = { ...invite('a@example.com') };
  const oldToken = tokenIn(db.sent[0]);
  const before = JSON.stringify({ users: db.users, builds: db.builds, photos: db.photos, profiles: db.profiles });

  const r = await call({ email: 'a@example.com', build_id: BUILD, action: 'link' });
  assert.equal(r.status, 200);
  assert.equal(r.body.success, true);
  assert.equal(r.body.linked, true);
  assert.equal(db.sent.length, 1, 'a link request sent an email');
  assert.match(r.body.claim_url, /^https:\/\/gunforma\.com\/gunforma-claim\.html\?t=[A-Za-z0-9_-]{43}$/);

  const inv = invite('a@example.com');
  const token = tokenIn(r.body.claim_url);
  assert.equal(db.invites.length, 1);
  assert.equal(inv.id, first.id);
  assert.equal(inv.token_hash, sha256(token), 'the returned token is not the stored one');
  assert.notEqual(token, oldToken);
  assert.equal(db.invites.some((i) => i.token_hash === sha256(oldToken)), false, 'the old link still redeems');
  assert.equal(inv.send_count, 2);
  assert.equal(r.body.expires_at, inv.expires_at);
  const days = (new Date(inv.expires_at) - new Date(inv.last_sent_at)) / DAY_MS;
  assert.ok(Math.abs(days - 7) < 1e-6, 'not a 7-day link');
  assert.equal(JSON.stringify({ users: db.users, builds: db.builds, photos: db.photos, profiles: db.profiles }), before);

  // The raw token is in that one response and nowhere in the database.
  assert.equal(JSON.stringify(db).includes(token), false, 'the raw token was stored');

  // A second link kills the first.
  const again = await call({ email: 'a@example.com', build_id: BUILD, action: 'link' });
  assert.equal(db.invites.some((i) => i.token_hash === sha256(token)), false, 'the previous DM link still redeems');
  assert.equal(invite('a@example.com').token_hash, sha256(tokenIn(again.body.claim_url)));
});

test('link: works without Resend — a DM link does not depend on email', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  db.resendFails = true;
  const r = await call({ email: 'a@example.com', build_id: BUILD, action: 'link' });
  assert.equal(r.status, 200);
  assert.equal(db.sent.length, 1);
});

test('link: only for an existing, unclaimed invite for THIS build, and only for the service role', async () => {
  reset();
  const none = await call({ email: 'a@example.com', build_id: BUILD, action: 'link' });
  assert.equal(none.status, 409);
  assert.match(none.body.error, /nothing to link/);
  assert.equal(none.body.claim_url, undefined);

  await call({ email: 'a@example.com', build_id: BUILD });
  const wrong = await call({ email: 'a@example.com', build_id: OTHER, action: 'link' });
  assert.equal(wrong.status, 409);
  assert.match(wrong.body.error, /invite is for build/);
  assert.equal(wrong.body.claim_url, undefined);

  const anon = await call({ email: 'a@example.com', build_id: BUILD, action: 'link' }, { role: 'anon' });
  assert.equal(anon.status, 403);
  assert.equal(anon.body.claim_url, undefined);

  claim('a@example.com');
  const before = snapshot();
  const claimed = await call({ email: 'a@example.com', build_id: BUILD, action: 'link' });
  assert.equal(claimed.status, 409);
  assert.equal(claimed.body.claimed, true);
  assert.equal(claimed.body.claim_url, undefined);
  assert.equal(snapshot(), before, 'a refused link rotated the token');
});

// ── the script's --link ─────────────────────────────────────────────────────
// Runs scripts/launch-invites.js for real, against a local server standing in
// for the function, and holds it to the one rule that matters: the URL goes to
// stdout, alone, once — and nowhere else.
async function runScript(args, answer, builders) {
  const { createServer } = await import('node:http');
  const { spawn } = await import('node:child_process');
  const dir = await mkdtemp(join(tmpdir(), 'launch-invites-script-'));
  const bpath = join(dir, 'builders.json');
  await writeFile(bpath, JSON.stringify(builders));
  const seen = [];
  const server = createServer((req, res) => {
    let b = '';
    req.on('data', (d) => { b += d; });
    req.on('end', () => {
      seen.push(JSON.parse(b));
      res.writeHead(answer.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer.body));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, [join(ROOT, 'scripts/launch-invites.js'), ...args], {
        env: { ...process.env, FUNCTION_URL: `http://127.0.0.1:${port}/`, SUPABASE_SERVICE_ROLE_KEY: 'k', BUILDERS_PATH: bpath },
      });
      let out = '', err = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('close', (code) => resolve({ code, out, err, seen }));
    });
  } finally {
    server.close();
  }
}

test('script --link: prints only the claim URL on stdout, sends action=link with the build from builders.json', async () => {
  const url = 'https://gunforma.com/gunforma-claim.html?t=' + 'A'.repeat(43);
  const r = await runScript(['--link', 'B@Example.com'],
    { status: 200, body: { success: true, linked: true, claim_url: url, user_id: 'u1', build_id: BUILD, expires_at: '2026-12-10T00:00:00Z' } },
    [{ email: 'other@example.com', build_id: OTHER }, { email: 'b@example.com', build_id: BUILD }]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, url + '\n', 'stdout must be the URL and nothing else');
  assert.equal(r.err.includes('A'.repeat(43)), false, 'the token leaked into stderr');
  assert.deepEqual(r.seen, [{ email: 'b@example.com', build_id: BUILD, action: 'link' }]);
  assert.match(r.err, /Nothing was emailed/);
});

test('script --link: prints nothing on stdout when the function refuses or answers without a claim URL', async () => {
  const builders = [{ email: 'b@example.com', build_id: BUILD }];
  const refused = await runScript(['--link', 'b@example.com'],
    { status: 409, body: { error: 'already claimed: …', claimed: true } }, builders);
  assert.equal(refused.code, 1);
  assert.equal(refused.out, '');

  const old = await runScript(['--link', 'b@example.com'],
    { status: 200, body: { success: true, user_id: 'u1', build_id: BUILD } }, builders);   // an older function
  assert.equal(old.code, 1);
  assert.equal(old.out, '');
  assert.match(old.err, /did not return a claim link/);

  const offsite = await runScript(['--link', 'b@example.com'],
    { status: 200, body: { success: true, linked: true, claim_url: 'https://evil.example/x?t=abc' } }, builders);
  assert.equal(offsite.code, 1);
  assert.equal(offsite.out, '', 'a URL that is not a gunforma claim link was printed');

  const missing = await runScript(['--link', 'nobody@example.com'], { status: 200, body: {} }, builders);
  assert.equal(missing.code, 1);
  assert.equal(missing.seen.length, 0, 'an email not in builders.json reached the function');
  assert.equal(missing.out, '');
});

// ── release ─────────────────────────────────────────────────────────────────
test('release: the build survives, its photos go back to the admin, the account and its invite are gone', async () => {
  reset();
  await call({ email: 'typo@example.com', build_id: BUILD });
  const invited = user('typo@example.com').id;

  const r = await call({ email: 'typo@example.com', build_id: BUILD, action: 'release' });
  assert.equal(r.status, 200);
  assert.equal(r.body.released, true);
  assert.equal(r.body.warning, undefined);
  assert.equal(r.body.deleted_user_id, invited);

  assert.ok(build(), 'the build was deleted with the account');
  assert.equal(build().user_id, null);
  assert.deepEqual(owners(), [ADMIN]);
  assert.equal(db.photos.filter((p) => p.build_id === BUILD).length, 2, 'photo rows were lost');
  assert.equal(user('typo@example.com'), undefined);
  assert.equal(db.profiles.find((p) => p.id === invited), undefined);
  assert.equal(invite('typo@example.com'), undefined, 'the live token outlived the account');

  // And the point of it: the right address can now be invited.
  const right = await call({ email: 'right@example.com', build_id: BUILD });
  assert.equal(right.body.success, true);
  assert.equal(build().user_id, user('right@example.com').id);
  assert.equal(db.sent.length, 2);
});

test('release: refused once claimed_at is set, and once the account has signed in', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  claim('a@example.com');
  let before = snapshot();
  const claimed = await call({ email: 'a@example.com', build_id: BUILD, action: 'release' });
  assert.equal(claimed.status, 409);
  assert.equal(claimed.body.claimed, true);
  assert.match(claimed.body.error, /already claimed/);
  assert.equal(snapshot(), before);

  // claimed_at is the signal, but a sign-in without it is still a person.
  reset();
  await call({ email: 'b@example.com', build_id: BUILD });
  user('b@example.com').last_sign_in_at = 'now';
  before = snapshot();
  const signedIn = await call({ email: 'b@example.com', build_id: BUILD, action: 'release' });
  assert.equal(signedIn.status, 409);
  assert.equal(signedIn.body.claimed, true);
  assert.equal(snapshot(), before);
});

test('release: refuses an unknown email and a build that is not this account\'s', async () => {
  reset();
  const unknown = await call({ email: 'a@example.com', build_id: BUILD, action: 'release' });
  assert.equal(unknown.status, 409);
  assert.match(unknown.body.error, /no account exists/);

  await call({ email: 'a@example.com', build_id: BUILD });
  const before = snapshot();
  const wrong = await call({ email: 'a@example.com', build_id: OTHER, action: 'release' });
  assert.equal(wrong.status, 409);
  assert.match(wrong.body.error, /not linked to this email/);
  assert.equal(snapshot(), before);
});

test('release: an unlink that silently matches nothing keeps the account, so nothing cascades', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  db.unlinkMatchesNothing = true;
  const r = await call({ email: 'a@example.com', build_id: BUILD, action: 'release' });
  assert.equal(r.status, 500);
  assert.match(r.body.error, /matched no row/);
  assert.ok(user('a@example.com'), 'the account was deleted while still linked to the build');
  assert.ok(build(), 'the build was deleted');
  assert.ok(invite('a@example.com'));
});

test('release: an account that still owns something else is not deleted', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  const id = user('a@example.com').id;
  build(OTHER).user_id = id;                       // a second build, linked by hand
  const r = await call({ email: 'a@example.com', build_id: BUILD, action: 'release' });
  assert.equal(r.status, 200);
  assert.match(r.body.warning, /NOT deleted/);
  assert.equal(r.body.released, undefined);
  assert.ok(user('a@example.com'));
  assert.ok(build(OTHER), 'the other build was deleted');
  assert.equal(build().user_id, null);
});

// ── the door ────────────────────────────────────────────────────────────────
test('rejects the anon key, an unknown action, a bad body and a missing Resend key before doing anything', async () => {
  reset();
  const anon = await call({ email: 'a@example.com', build_id: BUILD }, { role: 'anon' });
  assert.equal(anon.status, 403);
  const bad = await call({ email: 'a@example.com', build_id: BUILD, action: 'delete' });
  assert.equal(bad.status, 400);
  const noBuild = await call({ email: 'a@example.com', build_id: '33333333-3333-4333-8333-333333333333' });
  assert.equal(noBuild.status, 404);

  const saved = env.RESEND_API_KEY;
  delete env.RESEND_API_KEY;
  try {
    const noKey = await call({ email: 'a@example.com', build_id: BUILD });
    assert.equal(noKey.status, 500);
    assert.match(noKey.body.error, /RESEND_API_KEY/);
  } finally {
    env.RESEND_API_KEY = saved;
  }

  assert.equal(db.users.length, 1);
  assert.equal(db.invites.length, 0);
  assert.equal(db.sent.length, 0);
});

// ── the email itself (2026-12-04: from Alex, shows the build, one-click) ─────
const THIRD = '33333333-3333-4333-8333-333333333333';
const PROSE = [
  "Hey, it's Alex from Gunforma. I put your P365 Complete Build up on the site:",
  "It's under your name, but your name won't show on it until you claim it. It takes about 30 seconds: you pick a username and it's yours.",
  'Any questions, just reply to this email.',
  'Alex',
  'This link works for 7 days.',
];
// What a reader sees in the HTML: tags gone, entities decoded, space collapsed.
const visible = (html) => html
  .replace(/<head>[\s\S]*?<\/head>/, '').replace(/<div style="display:none[\s\S]*?<\/div>/, '')
  .replace(/<[^>]+>/g, ' ').replace(/&rarr;/g, '→').replace(/&middot;/g, '·').replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ').trim();
const postTo = (fn, url, method = 'POST') => fn(new Request(url, {
  method,
  headers: method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {},
  body: method === 'POST' ? 'List-Unsubscribe=One-Click' : undefined,
}));
const unsubUrlOf = (mail) => {
  const m = mail.headers['List-Unsubscribe'].match(/^<(https:[^>]+)>/);
  assert.ok(m, 'List-Unsubscribe carries no https URL');
  return m[1];
};
async function claimFn(body, { service = true } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (service) headers.authorization = `Bearer ${jwt('service_role')}`;
  const res = await resendClaim(new Request('http://fn/resend-claim', { method: 'POST', headers, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}

test('email: sent from Alex at gunforma.com, replies go to Alex, and List-Unsubscribe is the one-click pair', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  const mail = db.sent[0];
  const inv = invite('a@example.com');
  assert.equal(mail.from, 'Alex at Gunforma <alex@gunforma.com>');
  assert.equal(mail.reply_to, 'alex@gunforma.com');
  const sig = await shared.unsubscribeSig(inv.id, 'env-service-key');
  assert.equal(mail.headers['List-Unsubscribe'],
    `<https://fake.supabase.co/functions/v1/invite-unsubscribe?i=${inv.id}&s=${sig}>, <mailto:alex@gunforma.com?subject=unsubscribe>`);
  assert.equal(mail.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  // The unsubscribe URL names the invite, never the claim token or the address.
  assert.equal(mail.headers['List-Unsubscribe'].includes(tokenIn(mail)), false, 'the claim token is in the unsubscribe header');
  assert.equal(mail.headers['List-Unsubscribe'].includes('a@example.com'), false);
  // The POST header never goes out without an https URL to POST to.
  assert.deepEqual(shared.mailHeaders(null), { 'List-Unsubscribe': '<mailto:alex@gunforma.com?subject=unsubscribe>' });
  assert.equal(shared.mailHeaders('http://plain.example/u')['List-Unsubscribe-Post'], undefined);
  // A resend is signed for the same invite.
  await call({ email: 'a@example.com', build_id: BUILD, action: 'resend' });
  assert.equal(db.sent[1].headers['List-Unsubscribe'], mail.headers['List-Unsubscribe']);
  assert.equal(db.sent[1].reply_to, 'alex@gunforma.com');
});

test('email: shows the builder their build — name in the subject and the note, the hero photo on gunforma.com with alt text', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  const { subject, html } = db.sent[0];
  assert.equal(subject, 'P365 Complete Build is up on Gunforma');
  assert.ok(html.includes('I put your <strong style="color:#ffffff;font-weight:600;">P365 Complete Build</strong> up on the site:'));
  const photo = 'https://gunforma.com/.netlify/images?url='
    + encodeURIComponent('https://lagjjcpclvzrjlrswojt.supabase.co/storage/v1/object/public/build-photos/adm/b1/hero.jpg')
    + '&amp;w=960&amp;h=720&amp;fit=cover&amp;fm=jpg';
  assert.ok(html.includes(`<img src="${photo}"`), 'the hero photo (not the first row) through the Netlify Image CDN');
  assert.match(html, /alt="Photo of P365 Complete Build"/);
  assert.equal(html.includes('second.jpg'), false);
  // The photo sits between the first sentence and the second.
  const v = visible(html);
  assert.ok(html.indexOf('up on the site:') < html.indexOf(photo) && html.indexOf(photo) < html.indexOf('under your name'));
  assert.ok(v.indexOf('Claim your build →') > v.indexOf('under your name'));
  assert.ok(v.indexOf('Any questions') > v.indexOf('Claim your build →'));

  // A builder's own name is text, never markup — in the note and the alt.
  reset();
  await call({ email: 'b@example.com', build_id: OTHER });
  assert.equal(db.sent[0].subject, 'Other <Build> & Co is up on Gunforma');
  assert.ok(db.sent[0].html.includes('Other &lt;Build&gt; &amp; Co'));
  assert.equal(db.sent[0].html.includes('<Build>'), false, 'a build name reached the email as markup');
});

test('email: all black, written as a note — no system-card copy, and the raw link only as a short fallback low down', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  const { html } = db.sent[0];
  const url = `${CLAIM}?t=${tokenIn(db.sent[0])}`;
  assert.match(html, /<body bgcolor="#0e0f11" style="margin:0;padding:0;background:#0e0f11;">/);
  assert.doesNotMatch(html, /background:\s*#fff/i, 'a white panel is back');
  assert.match(html, /<meta name="color-scheme" content="light dark">/);
  for (const gone of ['ignore it', 'Claim your account', 'Claim my account', 'first builders', 'copy and paste']) {
    assert.equal(html.includes(gone), false, `"${gone}" is back in the email`);
  }
  const v = visible(html);
  for (const p of PROSE) assert.ok(v.includes(p), 'the HTML does not say: ' + p);
  // The claim URL is only ever an href: never printed as visible text.
  assert.equal(v.includes(url), false, 'the long token link is printed in the email');
  assert.equal(html.split(`href="${url}"`).length - 1, 2, 'the button and the fallback, nothing else');
  const fallback = v.search(/Button not working\? Use this link ?\./);
  assert.ok(fallback > 0, 'no short fallback line');
  assert.ok(fallback > v.lastIndexOf(' Alex '), 'the fallback is above the signature');
});

test('email: the plain-text part is the note, word for word', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  const mail = db.sent[0];
  const url = `${CLAIM}?t=${tokenIn(mail)}`;
  assert.equal(mail.text, [
    "Hey, it's Alex from Gunforma. I put your P365 Complete Build up on the site:",
    '',
    '[Photo: P365 Complete Build]',
    '',
    "It's under your name, but your name won't show on it until you claim it. It takes about 30 seconds: you pick a username and it's yours.",
    '',
    'Claim your build:',
    url,
    '',
    'Any questions, just reply to this email.',
    '',
    'Alex',
    '',
    'This link works for 7 days.',
    '',
    'Gunforma · gunforma.com',
    '',
  ].join('\n'));
  const v = visible(mail.html);
  for (const line of mail.text.split('\n')) {
    if (!line || line === url || line.startsWith('[Photo:') || line === 'Claim your build:') continue;
    assert.ok(v.includes(line), 'the text part says what the HTML does not: ' + line);
  }
});

test('email: a build with no name and no photo still sends, as "your build", with no empty image', async () => {
  reset();
  db.builds.push({ id: THIRD, user_id: null, name: null });
  const r = await call({ email: 'c@example.com', build_id: THIRD });
  assert.equal(r.status, 200);
  const mail = db.sent[0];
  assert.equal(mail.subject, 'Your build is up on Gunforma');
  assert.match(mail.text, /^Hey, it's Alex from Gunforma\. I put your build up on the site:$/m);
  assert.equal(mail.text.includes('[Photo'), false);
  assert.equal(mail.html.includes('.netlify/images'), false, 'an image with no photo behind it');
  assert.equal((mail.html.match(/<img /g) || []).length, 1, 'only the logo');
});

test('resend-claim: the reminder is a note from Alex about the build, signed for its invite', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  const r = await claimFn({ email: 'a@example.com', kind: 'reminder' });
  assert.equal(r.status, 200);
  assert.equal(r.body.resent, true);
  const mail = db.sent[1];
  assert.equal(mail.subject, 'P365 Complete Build is still waiting for you on Gunforma');
  assert.equal(mail.from, 'Alex at Gunforma <alex@gunforma.com>');
  assert.equal(mail.reply_to, 'alex@gunforma.com');
  assert.match(mail.text, /^Hey, it's Alex again\. Your P365 Complete Build is still up on Gunforma:$/m);
  assert.ok(mail.html.includes('adm%2Fb1%2Fhero.jpg'));
  assert.equal(mail.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.equal(unsubUrlOf(mail), unsubUrlOf(db.sent[0]), 'the reminder is signed for a different invite');
  assert.equal(invite('a@example.com').token_hash, sha256(tokenIn(mail)));
});

test('unsubscribe: a signed POST stamps the invite once; GET, a bad signature and a wrong id write nothing', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  await call({ email: 'b@example.com', build_id: OTHER });
  const url = unsubUrlOf(db.sent[0]);
  const otherUrl = unsubUrlOf(db.sent[1]);

  // GET never unsubscribes: link scanners fetch every URL they see.
  const get = await postTo(unsubscribeFn, url, 'GET');
  assert.equal(get.status, 200);
  assert.match(await get.text(), /Unsubscribe button/);
  assert.equal(invite('a@example.com').unsubscribed_at, undefined, 'a GET unsubscribed');

  // A tampered signature, and a's id with b's signature, are refused.
  const bad = await postTo(unsubscribeFn, url.replace(/s=[^&]+$/, 's=AAAA'));
  assert.equal(bad.status, 400);
  const otherId = new URL(otherUrl).searchParams.get('i');
  const swapped = await postTo(unsubscribeFn, url.replace(/i=[^&]+/, 'i=' + otherId));
  assert.equal(swapped.status, 400);
  const noSig = await postTo(unsubscribeFn, url.replace(/&s=.*$/, ''));
  assert.equal(noSig.status, 400);
  assert.equal(invite('a@example.com').unsubscribed_at, undefined);
  assert.equal(invite('b@example.com').unsubscribed_at, undefined);

  const ok = await postTo(unsubscribeFn, url);
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /You're unsubscribed/);
  const stamp = invite('a@example.com').unsubscribed_at;
  assert.ok(stamp, 'the opt-out was not recorded');
  assert.equal(invite('b@example.com').unsubscribed_at, undefined, 'another invite was unsubscribed');
  // Again: still 200, and the first time is the one kept.
  const again = await postTo(unsubscribeFn, url);
  assert.equal(again.status, 200);
  assert.equal(invite('a@example.com').unsubscribed_at, stamp);
  // Only the opt-out changed.
  assert.equal(invite('a@example.com').claimed_at, null);
  assert.equal(db.sent.length, 2, 'unsubscribing sent an email');
});

test('unsubscribe: stops the reminder and the admin resend, not a DM link or the builder\'s own request', async () => {
  reset();
  await call({ email: 'a@example.com', build_id: BUILD });
  await postTo(unsubscribeFn, unsubUrlOf(db.sent[0]));
  const hash = invite('a@example.com').token_hash;

  const reminder = await claimFn({ email: 'a@example.com', kind: 'reminder' });
  assert.equal(reminder.status, 200);
  assert.equal(reminder.body.skipped, true);
  assert.match(reminder.body.reason, /unsubscribed/);
  const adminResend = await claimFn({ email: 'a@example.com' });
  assert.equal(adminResend.body.skipped, true);

  const resend = await call({ email: 'a@example.com', build_id: BUILD, action: 'resend' });
  assert.equal(resend.status, 409);
  assert.equal(resend.body.unsubscribed, true);
  assert.match(resend.body.error, /unsubscribed.*--link/);
  assert.equal(db.sent.length, 1, 'an unsubscribed builder was emailed');
  assert.equal(invite('a@example.com').token_hash, hash, 'a refused resend rotated the token');

  // A DM is not an email.
  const link = await call({ email: 'a@example.com', build_id: BUILD, action: 'link' });
  assert.equal(link.status, 200);
  assert.equal(db.sent.length, 1);
  // The builder asking for a fresh link on the claim page still gets one.
  const own = await claimFn({ token: tokenIn(link.body.claim_url) }, { service: false });
  assert.equal(own.status, 200);
  assert.equal(db.sent.length, 2, 'the builder asked for a link and got nothing');
});

test('unsubscribe: before the migration, a missing column never stops a send, and an opt-out that cannot be stored says so', async () => {
  reset();
  db.unsubColumnMissing = true;
  const r = await call({ email: 'a@example.com', build_id: BUILD });
  assert.equal(r.status, 200);
  const resend = await call({ email: 'a@example.com', build_id: BUILD, action: 'resend' });
  assert.equal(resend.status, 200, 'the opt-out read stopped a resend before the column exists');
  const reminder = await claimFn({ email: 'a@example.com', kind: 'reminder' });
  assert.equal(reminder.body.resent, true);
  assert.equal(db.sent.length, 3);
  const post = await postTo(unsubscribeFn, unsubUrlOf(db.sent[2]));
  assert.equal(post.status, 500, 'an opt-out that was not stored answered as done');
});
