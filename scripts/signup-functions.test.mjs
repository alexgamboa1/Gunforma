// The simple sign-up's server half (2026-12-06): creator-claim's
// signup_and_claim and account-signup's signup / resend / fix_email, run
// under Node against a fake Supabase that keeps auth users, profiles, the
// invite and the rate counters, and plays Supabase's own sign-up answers
// (a confirmed address: a fake user with no identities; an unconfirmed one:
// the OLD user back).
//
// Holds them to:
//   - an email claim goes live WITHOUT confirmation: one unconfirmed account,
//     the invite claimed by it, the Turnstile token handed to Supabase, the
//     confirmation returning to this invite's page, a completion secret back
//   - a short password, a taken username, a bad / claimed / declined /
//     expired token create NOTHING — Supabase's sign-up is never called
//   - a claim that fails after the account exists deletes the account: keep
//     nothing
//   - an address that already has an account (confirmed or not) is
//     email_exists — no second account, nothing claimed onto the old one
//   - rate limits per invite and per IP; Resend 3 an hour and Fix it 3 a day
//     per account; both need the completion secret and refuse a confirmed
//     account
//   - the plain sign-up: the username in the profile, ?next= only when it
//     is a bare page path, the agreement box required
//
// Fake people and fake tokens only — the repo is public. Needs Node 22.13
// (node:module stripTypeScriptTypes), so it sits under NOT_BUILD_CHECKS like
// outreach-admin.test.mjs. Run it before deploying creator-claim and
// account-signup.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import * as nodeModule from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// A fresh fake token per reset(): creator-claim also keeps its own
// in-memory brake (30 calls per token per isolate), which one shared token
// would trip across the whole file.
let RAW, HASH, tokenN = 0;
const HANDLE = 'test_builder_a';

if (typeof nodeModule.stripTypeScriptTypes !== 'function') {
  throw new Error('signup-functions.test.mjs needs Node 22.13 or newer. This is Node ' + process.version);
}

// ── the fake ────────────────────────────────────────────────────────────────
let w;
function reset(over = {}) {
  RAW = 'FakeRawTokenFakeRawToken' + String(++tokenN).padStart(4, '0');
  HASH = createHash('sha256').update(RAW).digest('hex');
  w = {
    users: {},          // id -> { id, email, email_confirmed_at, created_at, meta }
    profiles: [],       // { id, username }
    held: [],
    invite: { id: 'inv-1', handle: HANDLE, status: 'invited', expires_at: new Date(Date.now() + 864e5).toISOString(), token_hash: HASH, claimed_by: null },
    completions: [],
    rate: {},
    signUps: [], resends: [], deletes: [], updates: [],
    claimAnswer: null,          // { error: '...' } to fail the claim
    claims: [],                 // every claim_creator_invite call's arguments
    profileReadFails: false,    // a profiles read answers with an error
    completionInsertFails: false,
    nextId: 1,
    ...over,
  };
}
const ago = (ms) => new Date(Date.now() - ms).toISOString();
function addUser(email, { confirmed = false, username = null, createdAgo = 864e5, role = 'user' } = {}) {
  const id = 'u-' + (w.nextId++);
  w.users[id] = { id, email, email_confirmed_at: confirmed ? ago(1000) : null, created_at: ago(createdAgo), identities: [{}] };
  w.profiles.push({ id, username, role, marketing_consent: false });
  return id;
}

function from(table) {
  const q = { filters: [], op: 'select', row: null, single: false };
  const api = {
    select() { return api; }, limit() { return api; },
    eq(c, v) { q.filters.push((r) => r[c] === v); return api; },
    ilike(c, v) { const want = String(v).replace(/\\_/g, '_').toLowerCase(); q.filters.push((r) => String(r[c] || '').toLowerCase() === want); return api; },
    insert(row) { q.op = 'insert'; q.row = row; return api; },
    update(patch) { q.op = 'update'; q.row = patch; return api; },
    maybeSingle() { q.single = true; return api; },
    then(res, rej) { return Promise.resolve().then(run).then(res, rej); },
  };
  function rows() {
    if (table === 'creator_invites') return [w.invite];
    if (table === 'profiles') return w.profiles;
    if (table === 'signup_completions') return w.completions;
    throw new Error('the function reached a table the fake does not have: ' + table);
  }
  function run() {
    if (q.op === 'insert') {
      if (table === 'signup_completions' && w.completionInsertFails) return { data: null, error: { message: 'boom' } };
      rows().push({ id: 'c-' + (w.nextId++), created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 7 * 864e5).toISOString(), ...q.row });
      return { data: null, error: null };
    }
    if (table === 'profiles' && q.op === 'select' && w.profileReadFails) return { data: null, error: { message: 'fake read failure' } };
    const hit = rows().filter((r) => q.filters.every((f) => f(r)));
    if (q.op === 'update') { hit.forEach((r) => Object.assign(r, q.row)); return { data: null, error: null }; }
    return { data: q.single ? (hit[0] ? { ...hit[0] } : null) : hit.map((r) => ({ ...r })), error: null };
  }
  return api;
}

async function rpc(fn, args) {
  if (fn === 'signup_rate_hit') {
    w.rate[args.p_key] = (w.rate[args.p_key] || 0) + 1;
    return { data: w.rate[args.p_key] <= args.p_max, error: null };
  }
  if (fn === 'username_is_held') return { data: w.held.includes(String(args.p_username).toLowerCase()), error: null };
  if (fn === 'claim_creator_invite') {
    w.claims.push({ ...args });
    if (w.claimAnswer) return { data: w.claimAnswer, error: null };
    if (args.p_token_hash !== w.invite.token_hash) return { data: { error: 'invalid' }, error: null };
    const prof = w.profiles.find((p) => p.id === args.p_user_id);
    if (!prof) return { data: { error: 'no_profile' }, error: null };
    w.invite.status = 'claimed'; w.invite.claimed_by = args.p_user_id;
    prof.username = args.p_username || HANDLE;
    return { data: { handle: HANDLE, username: prof.username, build_ids: ['b1'] }, error: null };
  }
  throw new Error('the function called an rpc the fake does not have: ' + fn);
}

// Supabase's /auth/v1/signup, as it answers (anti-enumeration included).
async function signUp(o) {
  w.signUps.push(JSON.parse(JSON.stringify(o)));
  const old = Object.values(w.users).find((u) => u.email === o.email);
  if (old && old.email_confirmed_at) return { data: { user: { id: 'fake-' + Math.random(), identities: [], created_at: new Date().toISOString() } }, error: null };
  if (old) return { data: { user: { ...old } }, error: null };
  if (o.password.length < 6) return { data: {}, error: { code: 'weak_password', message: 'Password should be at least 6 characters.' } };
  const id = addUser(o.email, { createdAgo: 0, username: o.options?.data?.username ?? null });
  // handle_new_user(): the metadata's marketing_consent, false when absent.
  w.profiles.find((p) => p.id === id).marketing_consent = o.options?.data?.marketing_consent === true;
  return { data: { user: { ...w.users[id] } }, error: null };
}

globalThis.__fakeSupabase = {
  createClient: (_url, key) => ({
    from, rpc,
    auth: {
      getUser: async (jwt) => (w.jwts && w.jwts[jwt] ? { data: { user: { id: w.jwts[jwt] } }, error: null } : { data: { user: null }, error: { message: 'bad jwt' } }),
      signUp: key === 'anon-key-test' ? signUp : () => { throw new Error('signed up with the SERVICE key'); },
      resend: async (o) => { w.resends.push({ key, ...o }); return { data: {}, error: null }; },
      admin: {
        // What the database does: profiles and signup_completions go with the
        // user (on delete cascade).
        deleteUser: async (id) => { w.deletes.push(id); delete w.users[id]; w.profiles = w.profiles.filter((p) => p.id !== id); w.completions = w.completions.filter((c) => c.user_id !== id); return { error: null }; },
        getUserById: async (id) => (w.users[id] ? { data: { user: { ...w.users[id] } }, error: null } : { data: { user: null }, error: { message: 'User not found' } }),
        updateUserById: async (id, patch) => {
          w.updates.push([id, patch]);
          if (Object.values(w.users).some((u) => u.id !== id && u.email === patch.email)) return { data: null, error: { code: 'email_exists', message: 'A user with this email address has already been registered' } };
          w.users[id].email = patch.email;
          return { data: { user: w.users[id] }, error: null };
        },
      },
    },
  }),
};

async function load(name) {
  let served;
  globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: 'https://proj.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'service-key-test', SUPABASE_ANON_KEY: 'anon-key-test' })[k] }, serve: (fn) => { served = fn; } };
  const IMPORT = "import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';";
  const ts = await readFile(join(ROOT, 'supabase/functions', name, 'index.ts'), 'utf8');
  assert.ok(ts.includes(IMPORT), name + ' no longer imports supabase-js the way this test expects');
  const dir = await mkdtemp(join(tmpdir(), name + '-'));
  await mkdir(join(dir, '_shared'));
  for (const m of ['token', 'email', 'signup']) {
    const src = await readFile(join(ROOT, 'supabase/functions/_shared', m + '.ts'), 'utf8');
    await writeFile(join(dir, '_shared', m + '.mjs'), nodeModule.stripTypeScriptTypes(src.replace("from './token.ts'", "from './token.mjs'")));
  }
  const out = join(dir, 'index.mjs');
  await writeFile(out, nodeModule.stripTypeScriptTypes(ts.replace(IMPORT, 'const { createClient } = globalThis.__fakeSupabase;')
    .replace("'../_shared/token.ts'", "'./_shared/token.mjs'")
    .replace("'../_shared/email.ts'", "'./_shared/email.mjs'")
    .replace("'../_shared/signup.ts'", "'./_shared/signup.mjs'")));
  await import(pathToFileURL(out).href);
  assert.equal(typeof served, 'function', name + ' never called Deno.serve');
  return async (body, ip = '203.0.113.7', jwt = null) => {
    const res = await served(new Request('https://proj.supabase.test/functions/v1/' + name, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://gunforma.com', 'x-forwarded-for': ip, ...(jwt ? { Authorization: 'Bearer ' + jwt } : {}) },
      body: JSON.stringify(body),
    }));
    return { status: res.status, json: await res.json() };
  };
}
const creatorClaim = await load('creator-claim');
const accountSignup = await load('account-signup');

const claimBody = (over = {}) => ({ action: 'signup_and_claim', token: RAW, email: 'builder.a@example.com', password: 'longenough1', captcha_token: 'captcha-fake', agreement_version: '2026-11-01', ...over });
const nothingMade = (label) => {
  assert.deepEqual(Object.keys(w.users), [], label + ': an account was kept');
  assert.equal(w.invite.status, 'invited', label + ': the invite moved');
  assert.equal(w.completions.length, 0, label + ': a completion was kept');
};

// ── signup_and_claim ────────────────────────────────────────────────────────

test('an email claim goes live before confirmation: one unconfirmed account, the invite claimed by it', async () => {
  reset();
  const r = await creatorClaim(claimBody());
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const ids = Object.keys(w.users);
  assert.equal(ids.length, 1);
  const u = w.users[ids[0]];
  assert.equal(u.email_confirmed_at, null, 'the account was confirmed');
  assert.equal(w.invite.status, 'claimed');
  assert.equal(w.invite.claimed_by, u.id);
  assert.equal(w.profiles.find((p) => p.id === u.id).username, HANDLE);
  assert.equal(r.json.email_confirmed, false);
  assert.equal(r.json.username, HANDLE);
  assert.ok(typeof r.json.secret === 'string' && r.json.secret.length >= 32);
  // Supabase verified the captcha and sends its own email back to THIS invite.
  const s = w.signUps[0];
  assert.equal(s.options.captchaToken, 'captcha-fake');
  assert.equal(s.options.emailRedirectTo, 'https://gunforma.com/gunforma-creator.html?t=' + RAW);
  assert.deepEqual(s.options.data, { marketing_consent: false }, 'no username in the metadata (the invite holds the handle); the opt-in unticked');
  // The completion stores only the secret's hash.
  assert.equal(w.completions.length, 1);
  assert.equal(w.completions[0].secret_hash, createHash('sha256').update(r.json.secret).digest('hex'));
  assert.equal(w.completions[0].invite_id, 'inv-1');
  assert.ok(!JSON.stringify(w.completions).includes(r.json.secret));
});

test('the opt-in reaches the new profile: ticked is a yes, absent or false is a no', async () => {
  reset();
  await creatorClaim(claimBody({ marketing_consent: true }));
  assert.equal(w.signUps[0].options.data.marketing_consent, true);
  assert.equal(w.profiles[0].marketing_consent, true);
  reset();
  await creatorClaim(claimBody({ marketing_consent: 'yes' }));
  assert.equal(w.signUps[0].options.data.marketing_consent, false, 'anything but true is a no');
  reset();
  await accountSignup({ action: 'signup', username: 'test_builder_b', email: 'builder.b@example.com', password: 'longenough1', terms: true, captcha_token: 'c', marketing_consent: true });
  assert.equal(w.signUps[0].options.data.marketing_consent, true);
});

test('signed-in claim: a ticked opt-in sets marketing_consent once the claim stands; never on a failed claim', async () => {
  reset();
  const me = addUser('builder.a@example.com', { confirmed: true });
  w.jwts = { 'jwt-builder': me };
  let r = await creatorClaim({ action: 'claim', token: RAW, agreement_version: '2026-11-01', marketing_consent: true }, undefined, 'jwt-builder');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(w.profiles.find((p) => p.id === me).marketing_consent, true);

  reset();
  const me2 = addUser('builder.a@example.com', { confirmed: true });
  w.jwts = { 'jwt-builder': me2 };
  await creatorClaim({ action: 'claim', token: RAW, agreement_version: '2026-11-01' }, undefined, 'jwt-builder');
  assert.equal(w.profiles.find((p) => p.id === me2).marketing_consent, false, 'no box, no yes');

  reset({ claimAnswer: { error: 'builds_changed' } });
  const me3 = addUser('builder.a@example.com', { confirmed: true });
  w.jwts = { 'jwt-builder': me3 };
  r = await creatorClaim({ action: 'claim', token: RAW, agreement_version: '2026-11-01', marketing_consent: true }, undefined, 'jwt-builder');
  assert.equal(w.profiles.find((p) => p.id === me3).marketing_consent, false, 'a failed claim recorded a yes');
});

// ── claim, signed in: never rename, never an admin (2026-12-06) ─────────────

const signedInClaim = (over = {}) => ({ action: 'claim', token: RAW, agreement_version: '2026-11-01', ...over });

test('signed-in claim by an account that HAS a username: claimed under it, never renamed — a username in the body is ignored', async () => {
  reset();
  const me = addUser('builder.b@example.com', { confirmed: true, username: 'test_builder_b' });
  w.jwts = { 'jwt-builder': me };
  const r = await creatorClaim(signedInClaim({ username: 'test_builder_c' }), undefined, 'jwt-builder');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(w.claims.length, 1);
  assert.equal(w.claims[0].p_username, 'test_builder_b', 'the claim was asked to write another name');
  assert.equal(w.profiles.find((p) => p.id === me).username, 'test_builder_b', 'the account was renamed');
  assert.equal(r.json.username, 'test_builder_b');

  // With no username in the body at all: still their own, never the handle.
  reset();
  const me2 = addUser('builder.b@example.com', { confirmed: true, username: 'test_builder_b' });
  w.jwts = { 'jwt-builder': me2 };
  await creatorClaim(signedInClaim(), undefined, 'jwt-builder');
  assert.equal(w.claims[0].p_username, 'test_builder_b');
  assert.equal(w.profiles.find((p) => p.id === me2).username, 'test_builder_b', 'renamed to the invite handle');
});

test('signed-in claim by an account with NO username yet: the chosen name, or the handle', async () => {
  reset();
  const me = addUser('builder.c@example.com', { confirmed: true });
  w.jwts = { 'jwt-builder': me };
  await creatorClaim(signedInClaim({ username: 'test_builder_c' }), undefined, 'jwt-builder');
  assert.equal(w.profiles.find((p) => p.id === me).username, 'test_builder_c');

  reset();
  const me2 = addUser('builder.c@example.com', { confirmed: true });
  w.jwts = { 'jwt-builder': me2 };
  await creatorClaim(signedInClaim(), undefined, 'jwt-builder');
  assert.equal('p_username' in w.claims[0], false, 'the default claim changed shape');
  assert.equal(w.profiles.find((p) => p.id === me2).username, HANDLE);
});

test('an admin can never claim: admin_cannot_claim, nothing written', async () => {
  reset();
  const admin = addUser('admin.test@example.com', { confirmed: true, username: 'test_admin', role: 'admin' });
  w.jwts = { 'jwt-admin': admin };
  for (const body of [signedInClaim(), signedInClaim({ username: 'test_builder_c', marketing_consent: true })]) {
    const r = await creatorClaim(body, undefined, 'jwt-admin');
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'admin_cannot_claim');
  }
  assert.equal(w.claims.length, 0, 'the claim ran for an admin');
  assert.equal(w.invite.status, 'invited');
  const prof = w.profiles.find((p) => p.id === admin);
  assert.deepEqual([prof.username, prof.role, prof.marketing_consent], ['test_admin', 'admin', false]);
});

test('a profile that cannot be read is a refusal, never a guess', async () => {
  reset();
  const me = addUser('builder.b@example.com', { confirmed: true, username: 'test_builder_b' });
  w.jwts = { 'jwt-builder': me };
  w.profileReadFails = true;
  const r = await creatorClaim(signedInClaim(), undefined, 'jwt-builder');
  assert.equal(r.status, 500);
  assert.equal(w.claims.length, 0, 'claimed without knowing whose name it would write');
  assert.equal(w.invite.status, 'invited');
});

test('a chosen username is claimed under that name', async () => {
  reset();
  const r = await creatorClaim(claimBody({ username: 'test_builder_c' }));
  assert.equal(r.status, 200);
  assert.equal(r.json.username, 'test_builder_c');
});

test('a short password, a taken or held username, a bad / claimed / declined / expired token: nothing is created', async () => {
  const cases = [
    ['short password', () => reset(), () => claimBody({ password: 'short77' }), 'password_short'],
    ['bad email', () => reset(), () => claimBody({ email: 'nope' }), 'email_invalid'],
    ['no captcha', () => reset(), () => claimBody({ captcha_token: '' }), 'captcha_failed'],
    ['no agreement', () => reset(), () => claimBody({ agreement_version: '' }), 'terms_required'],
    ['invalid username', () => reset(), () => claimBody({ username: 'bad-name' }), 'username_invalid'],
    ['taken username', () => { reset(); addUser('someone@example.com', { confirmed: true, username: 'Test_Builder_C' }); }, () => claimBody({ username: 'test_builder_c' }), 'username_taken'],
    ['held username', () => reset({ held: ['test_builder_c'] }), () => claimBody({ username: 'test_builder_c' }), 'username_taken'],
    ['bad token', () => reset(), () => claimBody({ token: 'NotTheTokenNotTheToken99' }), 'invalid'],
    ['revoked', () => { reset(); w.invite.status = 'revoked'; }, () => claimBody(), 'invalid'],
    ['declined', () => { reset(); w.invite.status = 'declined'; }, () => claimBody(), 'declined'],
    ['expired', () => { reset(); w.invite.expires_at = ago(1000); }, () => claimBody(), 'expired'],
  ];
  for (const [label, setup, body, code] of cases) {
    setup();
    // bodies are built after setup(): each reset() makes a fresh token
    const before = Object.keys(w.users).length;
    const r = await creatorClaim(body());
    assert.equal(r.json.error, code, label);
    assert.ok(r.status >= 400, label);
    assert.equal(w.signUps.length, 0, label + ': Supabase sign-up was called');
    assert.equal(Object.keys(w.users).length, before, label + ': an account was made');
    assert.equal(w.completions.length, 0, label);
  }
  // Already claimed: refused, the claimer untouched.
  reset(); w.invite.status = 'claimed';
  const r = await creatorClaim(claimBody());
  assert.equal(r.json.error, 'already_claimed');
  assert.equal(w.signUps.length, 0);
});

test('a claim that fails after the account exists deletes the account', async () => {
  for (const code of ['builds_changed', 'handle_taken']) {
    reset({ claimAnswer: { error: code } });
    const r = await creatorClaim(claimBody());
    assert.equal(r.json.error, code);
    assert.equal(w.signUps.length, 1);
    assert.equal(w.deletes.length, 1, code + ': the half-made account was not deleted');
    nothingMade(code);
  }
  reset({ completionInsertFails: true });
  const r = await creatorClaim(claimBody());
  assert.equal(r.json.error, 'unavailable');
  assert.equal(w.deletes.length, 1);
  nothingMade('completion insert failed');
});

test('an address that already has an account is "You already have an account" — no duplicate, nothing claimed onto it', async () => {
  for (const confirmed of [true, false]) {
    reset();
    const old = addUser('builder.a@example.com', { confirmed, username: 'test_builder_q' });
    const r = await creatorClaim(claimBody());
    assert.equal(r.status, 409, String(confirmed));
    assert.equal(r.json.error, 'email_exists');
    assert.deepEqual(Object.keys(w.users), [old], 'a second account');
    assert.equal(w.deletes.length, 0, 'the existing account was deleted');
    assert.equal(w.invite.status, 'invited', 'claimed onto the existing account');
    assert.equal(w.profiles.find((p) => p.id === old).username, 'test_builder_q');
  }
});

test('rate limits: 5 sign-ups per invite an hour, 10 per IP', async () => {
  reset({ claimAnswer: { error: 'builds_changed' } });   // each try fails and keeps nothing
  for (let i = 0; i < 5; i++) await creatorClaim(claimBody({ email: `builder.${i}@example.com` }), '198.51.100.' + i);
  const r = await creatorClaim(claimBody({ email: 'builder.z@example.com' }), '198.51.100.99');
  assert.equal(r.status, 429);
  assert.equal(w.signUps.length, 5);

  reset();
  for (let i = 0; i < 10; i++) await accountSignup({ action: 'signup', username: 'test_user_' + i, email: `builder.${i}@example.com`, password: 'longenough1', terms: true, captcha_token: 'c' });
  const ip = await accountSignup({ action: 'signup', username: 'test_user_x', email: 'builder.x@example.com', password: 'longenough1', terms: true, captcha_token: 'c' });
  assert.equal(ip.status, 429);
  assert.equal(w.signUps.length, 10);
});

// ── account-signup ──────────────────────────────────────────────────────────

const plainBody = (over = {}) => ({ action: 'signup', username: 'test_builder_b', email: 'builder.b@example.com', password: 'longenough1', terms: true, captcha_token: 'captcha-fake', ...over });

test('the plain sign-up: unconfirmed, the username in the metadata, ?next= only as a bare page path', async () => {
  reset();
  const r = await accountSignup(plainBody({ next: '/gunforma-armory.html' }));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const u = Object.values(w.users)[0];
  assert.equal(u.email_confirmed_at, null);
  assert.equal(w.profiles[0].username, 'test_builder_b');
  assert.equal(w.signUps[0].options.data.username, 'test_builder_b');
  assert.equal(w.signUps[0].options.emailRedirectTo, 'https://gunforma.com/gunforma-signin.html?next=%2Fgunforma-armory.html');
  assert.ok(r.json.secret);

  for (const bad of ['//evil.example', 'https://evil.example/x.html', '/a/b.html', 'x.html?x=<y>']) {
    reset();
    await accountSignup(plainBody({ next: bad }));
    assert.equal(w.signUps[0].options.emailRedirectTo, 'https://gunforma.com/gunforma-signin.html', bad);
  }
});

test('the plain sign-up refuses before creating anything', async () => {
  const cases = [
    [plainBody({ terms: false }), 'terms_required'],
    [plainBody({ password: 'short77' }), 'password_short'],
    [plainBody({ username: 'x' }), 'username_invalid'],
    [plainBody({ username: 'test_held_one' }), 'username_taken'],
  ];
  for (const [body, code] of cases) {
    reset({ held: ['test_held_one'] });
    const r = await accountSignup(body);
    assert.equal(r.json.error, code);
    assert.equal(w.signUps.length, 0, code);
  }
  reset();
  addUser('builder.b@example.com', { confirmed: true, username: 'test_builder_q' });
  const dup = await accountSignup(plainBody());
  assert.equal(dup.json.error, 'email_exists');
  assert.equal(Object.keys(w.users).length, 1);
});

// ── the completion screen: Resend and Fix it ────────────────────────────────

async function made() {
  reset();
  const r = await creatorClaim(claimBody());
  return { secret: r.json.secret, id: Object.keys(w.users)[0] };
}

test('Resend: needs the secret, 3 an hour, nothing once confirmed', async () => {
  const { secret, id } = await made();
  assert.equal((await accountSignup({ action: 'resend', secret: 'not-the-secret-not-the-secret-0000' })).status, 404);
  assert.equal((await accountSignup({ action: 'resend' })).status, 404);
  for (let i = 0; i < 3; i++) {
    const r = await accountSignup({ action: 'resend', secret });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  }
  const over = await accountSignup({ action: 'resend', secret });
  assert.equal(over.status, 429);
  assert.equal(over.json.error, 'rate_limited');
  assert.equal(w.resends.length, 3);
  assert.deepEqual([w.resends[0].key, w.resends[0].type, w.resends[0].email, w.resends[0].options.emailRedirectTo],
    ['anon-key-test', 'signup', 'builder.a@example.com', 'https://gunforma.com/gunforma-creator.html?t=' + RAW]);

  const again = await made();
  w.users[again.id].email_confirmed_at = new Date().toISOString();
  assert.equal((await accountSignup({ action: 'resend', secret: again.secret })).status, 404);
  assert.equal(w.resends.length, 0);
  assert.ok(id);
});

test('Fix it: moves the unconfirmed address and sends there; 3 a day; never onto someone else\'s address', async () => {
  const { secret, id } = await made();
  const r = await accountSignup({ action: 'fix_email', secret, email: 'Builder.B@Example.com ' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(w.users[id].email, 'builder.b@example.com');
  assert.equal(w.resends.at(-1).email, 'builder.b@example.com');

  assert.equal((await accountSignup({ action: 'fix_email', secret, email: 'builder.b@example.com' })).json.error, 'email_same');
  addUser('builder.taken@example.com', { confirmed: true });
  const taken = await accountSignup({ action: 'fix_email', secret, email: 'builder.taken@example.com' });
  assert.equal(taken.status, 409);
  assert.equal(w.users[id].email, 'builder.b@example.com');

  await accountSignup({ action: 'fix_email', secret, email: 'builder.c@example.com' });
  const over = await accountSignup({ action: 'fix_email', secret, email: 'builder.d@example.com' });
  assert.equal(over.status, 429);
  assert.equal(w.users[id].email, 'builder.c@example.com');

  assert.equal((await accountSignup({ action: 'fix_email', secret: 'not-the-secret-not-the-secret-0000', email: 'builder.e@example.com' })).status, 404);
});
