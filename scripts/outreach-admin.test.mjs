// outreach-admin.test.mjs — supabase/functions/outreach-admin against a fake
// Supabase client and a stubbed fetch.
//
//   node --test scripts/outreach-admin.test.mjs      (Node 22.13 or newer)
//
// Run it before `supabase functions deploy outreach-admin`. Not a build
// check, for the same reason as launch-invite.test.mjs: stripping the
// function's TypeScript needs node:module's stripTypeScriptTypes, which the
// site build's Node 20 lacks (NOT_BUILD_CHECKS in scripts/check-all.sh).
//
// Pins the two things the dashboard's safety rests on:
//
//   - ADMIN ONLY. No token, a bad JWT, a signed-in non-admin, or a user with
//     no profile row: 403, and before it nothing is read but the caller's
//     own profile row and nothing is fetched. The tables are deny-all, so
//     this function is the only door.
//   - THE LINK IS NEVER STORED. Copy DM calls creator-invite new-link (DM)
//     or launch-invite link (email) with the service key and hands the URL
//     back once; the link_copied event it writes carries no URL and no
//     token, and no write anywhere carries one. A note or a person's notes
//     holding a token-shaped value is refused before any write.
//
// And Post a Build's one step (2026-12-05): post-invite makes or finds the
// person and the creator invite for the saved draft; a held handle (a live
// invite, a profile, an email invite) is refused before anything is written
// and offered add-to-invite instead; send-email emails a creator invite with
// the shown link only when its token hashes to the stored one, else rotates.
//
// global fetch is REPLACED for the whole run; only the two invite functions
// and Resend are answered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as nodeModule from 'node:module';
import { mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC  = join(ROOT, 'supabase/functions/outreach-admin/index.ts');
const URL_BASE = 'https://proj.supabase.test';
const SERVICE  = 'service-key-test';

const ADMIN  = '00000000-0000-4000-8000-00000000000a';
const READER = '00000000-0000-4000-8000-00000000000b';
const NOPROF = '00000000-0000-4000-8000-00000000000c';
const P_DM   = '10000000-0000-4000-8000-000000000001';
const P_MAIL = '10000000-0000-4000-8000-000000000002';
const INV_DM = '20000000-0000-4000-8000-000000000001';
const INV_EM = '20000000-0000-4000-8000-000000000002';
const BUILD  = '30000000-0000-4000-8000-000000000001';
const RAW    = 'RawTokenRawTokenRawToken123';
const RAW_HASH = createHash('sha256').update(RAW).digest('hex');
const DRAFT  = '30000000-0000-4000-8000-000000000002';
const DRAFT2 = '30000000-0000-4000-8000-000000000003';
const LIVE   = '30000000-0000-4000-8000-000000000004';

// ── the fake ────────────────────────────────────────────────────────────────
let db, reads, writes, fetches, replies, authUsers, rpcs, rateHits, resends, rpcMissing;

function reset() {
  db = {
    profiles: [{ id: ADMIN, role: 'admin', username: 'alex' }, { id: READER, role: 'user', username: 'taken_name' }],
    prospects: [
      { id: P_DM,   handle: 'carry_guy', creator_invite_id: INV_DM, claim_invite_id: null, lost_at: null },
      { id: P_MAIL, handle: null,        creator_invite_id: null,   claim_invite_id: INV_EM, lost_at: null },
    ],
    creator_invites: [{ id: INV_DM, handle: 'carry_guy', status: 'invited', token_hash: RAW_HASH }],
    claim_invites:   [{ id: INV_EM, email: 'builder@example.invalid', build_id: BUILD }],
    outreach_events: [],
    outreach_pipeline: [
      { person_id: P_DM,   person: '@carry_guy', stage: 'opened',  channel: 'dm',    build_ids: [], is_test: false },
      { person_id: P_MAIL, person: 'Builder',    stage: 'invited', channel: 'email', build_ids: [], is_test: false },
      { person_id: 'test-row', person: '@test_creator_x', stage: 'invited', channel: 'dm', build_ids: [], is_test: true },
    ],
    prospect_builds: [],
    builds: [
      { id: BUILD,  name: 'Email build',        status: 'approved', user_id: 'someone' },
      { id: DRAFT,  name: 'New slide on the X', status: 'draft',    user_id: null },
      { id: DRAFT2, name: 'Second draft',       status: 'draft',    user_id: null },
      { id: LIVE,   name: 'Public build',       status: 'approved', user_id: null },
    ],
    build_photos: [],
    creator_invite_builds: [{ invite_id: INV_DM, build_id: BUILD, position: 0 }],
    signup_completions: [],
  };
  reads = []; writes = []; fetches = []; replies = {};
  authUsers = {}; rpcs = []; rateHits = {}; resends = []; rpcMissing = false;
}

function from(table) {
  if (!(table in db)) throw new Error('outreach-admin reached a table the fake does not have: ' + table);
  const q = { filters: [], op: 'select', row: null, single: false };
  const api = {
    select() { return api; },
    insert(row) { q.op = 'insert'; q.row = row; return api; },
    update(patch) { q.op = 'update'; q.row = patch; return api; },
    upsert(rows) { q.op = 'upsert'; q.row = rows; return api; },
    delete() { q.op = 'delete'; return api; },
    eq(c, v) { q.filters.push((r) => r[c] === v); return api; },
    neq(c, v) { q.filters.push((r) => r[c] !== v); return api; },
    is(c, v) { q.filters.push((r) => (v === null ? r[c] == null : r[c] === v)); return api; },
    in(c, vs) { q.filters.push((r) => vs.includes(r[c])); return api; },
    ilike(c, v) { q.filters.push((r) => String(r[c] || '').toLowerCase() === String(v).toLowerCase()); return api; },
    order() { return api; }, limit() { return api; }, not() { return api; },
    maybeSingle() { q.single = true; return api; },
    single() { q.single = true; return api; },
    then(res, rej) { return Promise.resolve().then(run).then(res, rej); },
  };
  function run() {
    if (q.op === 'select') reads.push(table); else writes.push([table, q.op, q.row]);
    if (q.op === 'insert' || q.op === 'upsert') {
      const rows = (Array.isArray(q.row) ? q.row : [q.row]).map((r) => ({ id: 'new-' + (writes.length), at: new Date().toISOString(), ...r }));
      db[table].push(...rows);
      return { data: q.single ? rows[0] : rows, error: null };
    }
    const hit = db[table].filter((r) => q.filters.every((f) => f(r)));
    if (q.op === 'update') hit.forEach((r) => Object.assign(r, q.row));
    if (q.op === 'delete') db[table] = db[table].filter((r) => !hit.includes(r));
    if (q.single) return { data: hit[0] ? { ...hit[0] } : null, error: null };
    return { data: hit.map((r) => ({ ...r })), error: null };
  }
  return api;
}

const TOKENS = { 'jwt-admin': ADMIN, 'jwt-reader': READER, 'jwt-noprof': NOPROF };
// The two RPCs the simple sign-up added (auth_email_confirmed, the rate
// limiter) and the Auth calls Resend confirmation makes. rpcMissing is the
// state before the migration: PostgREST's "function not found".
async function rpc(fn, args) {
  rpcs.push([fn, args]);
  if (rpcMissing) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
  if (fn === 'auth_email_confirmed') {
    return { data: args.p_user_ids.filter((id) => authUsers[id]).map((id) => ({ user_id: id, confirmed: !!authUsers[id].email_confirmed_at })), error: null };
  }
  if (fn === 'signup_rate_hit') {
    rateHits[args.p_key] = (rateHits[args.p_key] || 0) + 1;
    return { data: rateHits[args.p_key] <= args.p_max, error: null };
  }
  throw new Error('outreach-admin called an rpc the fake does not have: ' + fn);
}
globalThis.__fakeSupabase = {
  createClient: (_url, key) => ({
    from,
    rpc,
    auth: {
      getUser: async (t) => (TOKENS[t] ? { data: { user: { id: TOKENS[t] } }, error: null } : { data: { user: null }, error: { message: 'invalid JWT' } }),
      admin: { getUserById: async (id) => (authUsers[id] ? { data: { user: { id, ...authUsers[id] } }, error: null } : { data: { user: null }, error: { message: 'User not found' } }) },
      resend: async (o) => { resends.push({ key, ...o }); return { data: {}, error: null }; },
    },
  }),
};

globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  fetches.push({ url: String(url), init, body });
  if (String(url) === 'https://api.resend.com/emails') {
    if (replies.resend) return new Response(JSON.stringify(replies.resend.body), { status: replies.resend.status });
    return new Response(JSON.stringify({ id: 'resend-msg-1' }), { status: 200 });
  }
  const fn = String(url).replace(URL_BASE + '/functions/v1/', '');
  const key = fn + ':' + body.action;
  if (replies[key]) return new Response(JSON.stringify(replies[key].body), { status: replies[key].status });
  if (key === 'creator-invite:invite') {
    // What the real function and the insert trigger do: a live invite for
    // the handle, linked to the person waiting under it.
    const inv = { id: 'inv-new', handle: body.handle, status: 'invited', token_hash: RAW_HASH };
    db.creator_invites.push(inv);
    body.build_ids.forEach((b, i) => db.creator_invite_builds.push({ invite_id: inv.id, build_id: b, position: i }));
    const p = db.prospects.find((x) => String(x.handle || '').toLowerCase() === body.handle.toLowerCase());
    if (p) p.creator_invite_id = inv.id;
  }
  if (fn === 'creator-invite') return new Response(JSON.stringify({ success: true, claim_url: `https://gunforma.com/gunforma-creator.html?t=${RAW}`, expires_at: '2026-12-31T00:00:00Z' }), { status: 200 });
  if (fn === 'launch-invite')  return new Response(JSON.stringify({ success: true, claim_url: `https://gunforma.com/gunforma-claim.html?t=${RAW}`, expires_at: '2026-12-12T00:00:00Z' }), { status: 200 });
  throw new Error('outreach-admin fetched something it should not: ' + url);
};
const logged = [];
console.log = (...a) => logged.push(a.join(' '));
console.error = (...a) => logged.push(a.join(' '));

let served;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: URL_BASE, SUPABASE_SERVICE_ROLE_KEY: SERVICE, SUPABASE_ANON_KEY: 'anon-key-test', RESEND_API_KEY: 're_test' })[k] }, serve: (fn) => { served = fn; } };

if (typeof nodeModule.stripTypeScriptTypes !== 'function') {
  throw new Error('outreach-admin.test.mjs needs Node 22.13 or newer (node:module stripTypeScriptTypes). This is Node ' + process.version);
}
const IMPORT = "import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';";
const ts = await readFile(SRC, 'utf8');
assert.ok(ts.includes(IMPORT), 'outreach-admin no longer imports supabase-js the way this test expects');
assert.ok(ts.includes("from '../_shared/email.ts'") && ts.includes("from '../_shared/token.ts'"),
  'outreach-admin no longer imports the _shared modules the way this test expects');
const dir = await mkdtemp(join(tmpdir(), 'outreach-admin-'));
await mkdir(join(dir, '_shared'));
// The shared modules are the real ones: the hash compared is token.ts's, the
// email sent is email.ts's.
for (const m of ['token', 'email', 'signup']) {
  const src = await readFile(join(ROOT, 'supabase/functions/_shared', m + '.ts'), 'utf8');
  await writeFile(join(dir, '_shared', m + '.mjs'), nodeModule.stripTypeScriptTypes(src.replace("from './token.ts'", "from './token.mjs'")));
}
const out = join(dir, 'index.mjs');
await writeFile(out, nodeModule.stripTypeScriptTypes(ts.replace(IMPORT,
  'const { createClient } = globalThis.__fakeSupabase; class SupabaseClient {}')
  .replace("'../_shared/token.ts'", "'./_shared/token.mjs'")
  .replace("'../_shared/email.ts'", "'./_shared/email.mjs'")
  .replace("'../_shared/signup.ts'", "'./_shared/signup.mjs'")));
const mod = await import(pathToFileURL(out).href);
assert.equal(typeof served, 'function', 'outreach-admin never called Deno.serve');

async function call(body, { token = 'jwt-admin', method = 'POST' } = {}) {
  const headers = { 'Content-Type': 'application/json', Origin: 'https://gunforma.com' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await served(new Request('https://fn.test/outreach-admin', { method, headers, body: method === 'POST' ? JSON.stringify(body) : undefined }));
  let json = null; try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
}

// ── admin only ──────────────────────────────────────────────────────────────

test('no token, a bad JWT, a non-admin, a user with no profile: 403 with nothing read or fetched', async () => {
  for (const [token, label] of [[null, 'no token'], ['garbage', 'bad JWT'], ['jwt-reader', 'non-admin'], ['jwt-noprof', 'no profile']]) {
    for (const action of ['pipeline', 'copy-dm', 'log', 'revoke', 'resend-confirmation']) {
      reset();
      const r = await call({ action, id: P_DM, type: 'note', note: 'x' }, { token });
      assert.equal(r.status, 403, `${label} ${action}`);
      assert.match(r.json.error, /admins only/i);
      assert.deepEqual(reads.filter((t) => t !== 'profiles'), [], `${label} ${action} read ${reads}`);
      assert.deepEqual(writes, [], `${label} ${action} wrote`);
      assert.equal(fetches.length, 0, `${label} ${action} fetched`);
      assert.ok(!r.json.people && !r.json.claim_url);
    }
  }
});

test('an admin reaches the pipeline; OPTIONS answers CORS; GET is refused', async () => {
  reset();
  const r = await call({ action: 'pipeline' });
  assert.equal(r.status, 200);
  assert.equal(r.json.people.length, 2, 'test rows are left out');
  assert.equal((await call({ action: 'pipeline', include_tests: true })).json.people.length, 3);
  const o = await served(new Request('https://fn.test/x', { method: 'OPTIONS', headers: { Origin: 'https://gunforma.com' } }));
  assert.equal(o.status, 204);
  assert.equal(o.headers.get('Access-Control-Allow-Origin'), 'https://gunforma.com');
  const evil = await served(new Request('https://fn.test/x', { method: 'OPTIONS', headers: { Origin: 'https://evil.test' } }));
  assert.equal(evil.headers.get('Access-Control-Allow-Origin'), '');
  assert.equal((await call({}, { method: 'GET' })).status, 405);
  assert.equal((await call({ action: 'drop-tables' })).status, 400);
});

// ── the link is never stored ────────────────────────────────────────────────

function assertNoLinkStored() {
  for (const [table, op, row] of writes) {
    const s = JSON.stringify(row);
    assert.ok(!s.includes(RAW) && !/[?&]t=/.test(s), `${table} ${op} carried the link: ${s}`);
  }
}

test('Copy DM on a DM invite: creator-invite new-link with the service key, link back once, link_copied logged without it', async () => {
  reset();
  const r = await call({ action: 'copy-dm', id: P_DM });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.claim_url.endsWith('?t=' + RAW));
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].url, URL_BASE + '/functions/v1/creator-invite');
  assert.deepEqual(fetches[0].body, { action: 'new-link', handle: 'carry_guy' });
  assert.equal(fetches[0].init.headers.Authorization, 'Bearer ' + SERVICE);
  const ev = writes.filter(([t]) => t === 'outreach_events');
  assert.equal(ev.length, 1);
  assert.equal(ev[0][2].type, 'link_copied');
  assert.equal(ev[0][2].actor, ADMIN);
  assertNoLinkStored();
});

test('Copy DM on an email invite: launch-invite link for that email and build', async () => {
  reset();
  const r = await call({ action: 'copy-dm', id: P_MAIL });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(fetches[0].url, URL_BASE + '/functions/v1/launch-invite');
  assert.deepEqual(fetches[0].body, { action: 'link', email: 'builder@example.invalid', build_id: BUILD });
  assert.equal(writes.filter(([t, , row]) => t === 'outreach_events' && row.type === 'link_copied').length, 1);
  assertNoLinkStored();
});

test('a note or notes holding a claim link is refused before any write', async () => {
  reset();
  const link = `https://gunforma.com/gunforma-creator.html?t=${RAW}`;
  let r = await call({ action: 'log', id: P_DM, type: 'note', note: 'sent ' + link });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /claim link/);
  r = await call({ action: 'update', id: P_DM, notes: 'link ' + link });
  assert.equal(r.status, 400);
  r = await call({ action: 'add', handle: 'new_one', notes: link });
  assert.equal(r.status, 400);
  assert.deepEqual(writes, []);
  // An ordinary note goes through.
  r = await call({ action: 'log', id: P_DM, type: 'note', note: 'Asked about the 3.7 slide' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(writes.length, 1);
});

test('buildIdFromLink takes the LAST uuid, the /b/ rule', () => {
  assert.equal(mod.buildIdFromLink(`https://gunforma.com/b/my-build-${BUILD}`), BUILD);
  assert.equal(mod.buildIdFromLink(`/b/${INV_DM}-named-${BUILD.toUpperCase()}`), BUILD);
  assert.equal(mod.buildIdFromLink('no id here'), null);
});

// ── Post a Build: one save makes the person and the invite ─────────────────

test('post-invite: a new handle gets a person (handle, Instagram, email, where found, notes) and a creator invite for the draft, link back once, never stored', async () => {
  reset();
  const r = await call({ action: 'post-invite', handle: '@test_builder_a', build_id: DRAFT,
    instagram_url: 'https://instagram.com/test.builder.a', email: 'Builder.A@Example.invalid',
    where_found: 'r/P365 thread', notes: 'Runs the 3.7 slide' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.claim_url.endsWith('?t=' + RAW));
  assert.equal(r.json.handle, 'test_builder_a');
  assert.equal(r.json.has_email, true);
  const p = db.prospects.find((x) => x.handle === 'test_builder_a');
  assert.ok(p, 'no person made');
  assert.equal(p.email, 'builder.a@example.invalid');
  assert.equal(p.instagram_url, 'https://instagram.com/test.builder.a');
  assert.equal(p.where_found, 'r/P365 thread');
  assert.equal(p.notes, 'Runs the 3.7 slide');
  assert.equal(p.creator_invite_id, 'inv-new');
  assert.equal(r.json.person_id, p.id);
  const inv = fetches.find((f) => f.body.action === 'invite');
  assert.deepEqual(inv.body.build_ids, [DRAFT]);
  assert.equal(inv.body.handle, 'test_builder_a');
  assert.equal(inv.init.headers.Authorization, 'Bearer ' + SERVICE);
  // The person exists BEFORE the invite, so the trigger links it rather than
  // making a second person.
  const order = [...writes.map(([t, op]) => t + ':' + op)];
  assert.ok(order.indexOf('prospects:insert') >= 0);
  const ev = writes.filter(([t]) => t === 'outreach_events');
  assert.deepEqual(ev.map(([, , row]) => row.type), ['link_copied']);
  assertNoLinkStored();
  assert.ok(!logged.some((l) => l.includes(RAW)), 'a log line carried the token');
});

test('post-invite: an existing person keeps what they had; blanks are filled', async () => {
  reset();
  db.prospects.push({ id: 'p-old', handle: 'test_builder_a', email: null, notes: 'old note', where_found: null, creator_invite_id: null, claim_invite_id: null });
  const r = await call({ action: 'post-invite', handle: 'test_builder_a', build_id: DRAFT, email: 'a@b.invalid', notes: 'new note', where_found: 'IG' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const p = db.prospects.find((x) => x.id === 'p-old');
  assert.equal(p.notes, 'old note');
  assert.equal(p.email, 'a@b.invalid');
  assert.equal(p.where_found, 'IG');
  assert.equal(db.prospects.filter((x) => x.handle === 'test_builder_a').length, 1);
});

test('post-invite: a held handle is refused before anything is written, and offers add-to-invite', async () => {
  reset();
  let r = await call({ action: 'check-handle', handle: 'Carry_Guy' });
  assert.equal(r.status, 200);
  assert.equal(r.json.held.kind, 'invite');
  assert.equal(r.json.held.can_add, true);
  assert.equal(r.json.held.person_id, P_DM);
  assert.match(r.json.held.message, /already has an invite/);

  reset();
  r = await call({ action: 'post-invite', handle: 'carry_guy', build_id: DRAFT, email: 'x@y.invalid' });
  assert.equal(r.status, 409);
  assert.equal(r.json.held.can_add, true);
  assert.deepEqual(writes, [], 'a held handle wrote something');
  assert.equal(fetches.length, 0);
  assert.ok(!r.json.claim_url);

  // A profile holds it too, and takes no builds.
  reset();
  r = await call({ action: 'post-invite', handle: 'taken_name', build_id: DRAFT });
  assert.equal(r.status, 409);
  assert.equal(r.json.held.kind, 'profile');
  assert.equal(r.json.held.can_add, false);
  assert.deepEqual(writes, []);

  // A claimed invite takes no builds either.
  reset();
  db.creator_invites[0].status = 'claimed';
  r = await call({ action: 'check-handle', handle: 'carry_guy' });
  assert.equal(r.json.held.can_add, false);
  r = await call({ action: 'add-to-invite', handle: 'carry_guy', build_id: DRAFT });
  assert.equal(r.status, 409);
  assert.deepEqual(writes, []);
});

test('add-to-invite: the draft goes onto the live invite after its builds, no new link, no fetch', async () => {
  reset();
  const r = await call({ action: 'add-to-invite', handle: 'carry_guy', build_id: DRAFT });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(fetches.length, 0, 'adding a build must not rotate the link');
  const link = db.creator_invite_builds.find((l) => l.build_id === DRAFT);
  assert.deepEqual([link.invite_id, link.build_id, link.position], [INV_DM, DRAFT, 1]);
  assert.ok(!r.json.claim_url);
  const ev = writes.filter(([t]) => t === 'outreach_events');
  assert.equal(ev.length, 1);
  assert.equal(ev[0][2].prospect_id, P_DM);
  // Not a draft, or already on an invite: refused.
  assert.equal((await call({ action: 'add-to-invite', handle: 'carry_guy', build_id: LIVE })).status, 409);
  assert.equal((await call({ action: 'add-to-invite', handle: 'carry_guy', build_id: DRAFT })).status, 409);
});

test('post-invite: a build that is not an unowned draft is refused; a failed invite keeps the build with the person', async () => {
  reset();
  let r = await call({ action: 'post-invite', handle: 'new_one', build_id: LIVE });
  assert.equal(r.status, 409);
  assert.deepEqual(writes, []);
  reset();
  replies['creator-invite:invite'] = { status: 500, body: { error: 'boom' } };
  r = await call({ action: 'post-invite', handle: 'new_one', build_id: DRAFT });
  assert.equal(r.status, 500);
  assert.match(r.json.error, /waiting under this person/);
  const p = db.prospects.find((x) => x.handle === 'new_one');
  assert.ok(db.prospect_builds.some((b) => b.prospect_id === p.id && b.build_id === DRAFT));
});

// ── send-email ──────────────────────────────────────────────────────────────

test('send-email: no email on the person is refused with nothing fetched', async () => {
  reset();
  const r = await call({ action: 'send-email', id: P_DM });
  assert.equal(r.status, 409);
  assert.match(r.json.error, /no email/);
  assert.equal(fetches.length, 0);
  assert.deepEqual(writes, []);
});

test('send-email on a creator invite: the shown link is reused only when it hashes to the stored token; email_sent logged, never the link', async () => {
  reset();
  db.prospects[0].email = 'carry@example.invalid';
  const link = `https://gunforma.com/gunforma-creator.html?t=${RAW}`;
  let r = await call({ action: 'send-email', id: P_DM, claim_url: link });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.rotated, false);
  assert.deepEqual(fetches.map((f) => f.url), ['https://api.resend.com/emails'], 'a matching link must not be rotated');
  const mail = fetches[0].body;
  assert.equal(mail.to, 'carry@example.invalid');
  assert.equal(mail.from, 'Alex at Gunforma <alex@gunforma.com>');
  assert.ok(mail.html.includes(link) && mail.text.includes(link));
  assert.match(mail.text, /private until you claim it: pick a password and it goes live under @carry_guy/);
  assert.match(mail.text, /This link works for 30 days\./);
  const ev = writes.filter(([t]) => t === 'outreach_events');
  assert.deepEqual(ev.map(([, , row]) => [row.type, row.channel]), [['email_sent', 'email']]);
  assertNoLinkStored();
  assert.ok(!logged.some((l) => l.includes(RAW) || l.includes('carry@example')), 'a log line carried the token or the address');

  // A link that is not the live one: refused, nothing sent.
  reset();
  db.prospects[0].email = 'carry@example.invalid';
  r = await call({ action: 'send-email', id: P_DM, claim_url: 'https://gunforma.com/gunforma-creator.html?t=SomeOtherTokenSomeOther1' });
  assert.equal(r.status, 409);
  assert.equal(fetches.length, 0);
  r = await call({ action: 'send-email', id: P_DM, claim_url: `https://evil.test/gunforma-creator.html?t=${RAW}` });
  assert.equal(r.status, 409);
  assert.equal(fetches.length, 0);

  // No link given (Outreach): rotate, then send the fresh one.
  reset();
  db.prospects[0].email = 'carry@example.invalid';
  r = await call({ action: 'send-email', id: P_DM });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.rotated, true);
  assert.deepEqual(fetches.map((f) => f.body.action || 'resend'), ['new-link', 'resend']);
  assert.ok(!r.json.claim_url, 'a sent email returns no link');
  assertNoLinkStored();
});

test('send-email: Resend refusing is a failure, not email_sent; a rotated link comes back to DM instead', async () => {
  reset();
  db.prospects[0].email = 'carry@example.invalid';
  replies.resend = { status: 422, body: { message: 'bad' } };
  const r = await call({ action: 'send-email', id: P_DM });
  assert.equal(r.status, 502);
  assert.ok(r.json.claim_url.endsWith(RAW));
  assert.equal(writes.filter(([t]) => t === 'outreach_events').length, 0);
});

test('send-email on an email invite: launch-invite resend for that email and build', async () => {
  reset();
  const r = await call({ action: 'send-email', id: P_MAIL });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].url, URL_BASE + '/functions/v1/launch-invite');
  assert.deepEqual(fetches[0].body, { action: 'resend', email: 'builder@example.invalid', build_id: BUILD });
  assert.deepEqual(writes.filter(([t]) => t === 'outreach_events').map(([, , row]) => row.type), ['email_sent']);
});

test('a person email is validated and lower-cased', async () => {
  reset();
  assert.equal((await call({ action: 'update', id: P_DM, email: 'not an email' })).status, 400);
  const r = await call({ action: 'update', id: P_DM, email: ' Carry@Example.Invalid ' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(db.prospects[0].email, 'carry@example.invalid');
});

test('nothing creates an email-style invite: no action reaches launch-invite invite or invite-builder', async () => {
  const src = await readFile(SRC, 'utf8');
  assert.ok(!/action:\s*'invite'[^}]*email/.test(src.replace(/callFn\('creator-invite'[\s\S]*?\}\)/g, '')),
    'outreach-admin sends an email-style invite');
  assert.ok(!src.includes("callFn('invite-builder'"));
  const launchCalls = [...src.matchAll(/callFn\('launch-invite',\s*\{\s*action:\s*'(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(launchCalls)].sort(), ['link', 'release', 'resend']);
});

test('person: a claimed creator comes back with the account\'s username, which can differ from the handle', async () => {
  reset();
  const OWNER = '00000000-0000-4000-8000-0000000000dd';
  db.profiles.push({ id: OWNER, role: 'user', username: 'test_builder_c' });
  db.outreach_pipeline[0] = { ...db.outreach_pipeline[0], stage: 'claimed', user_id: OWNER, claimed_at: '2026-12-05T10:00:00Z' };
  db.creator_invites[0] = { ...db.creator_invites[0], status: 'claimed' };
  const r = await call({ action: 'person', id: P_DM });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.username, 'test_builder_c');
  assert.equal(r.json.invite.handle, 'carry_guy');
  // Not claimed: no account, no username.
  reset();
  const r2 = await call({ action: 'person', id: P_DM });
  assert.equal(r2.json.username, null);
});

// ── the "email unconfirmed" badge and Resend confirmation (2026-12-06) ─────
// A creator who claimed by email sign-up is live before confirming.

const OWNER_U = '00000000-0000-4000-8000-0000000000ee';
function claimedUnconfirmed() {
  db.outreach_pipeline[0] = { ...db.outreach_pipeline[0], stage: 'claimed', user_id: OWNER_U, claimed_at: '2026-12-06T10:00:00Z' };
  authUsers[OWNER_U] = { email: 'builder.a@example.com', email_confirmed_at: null };
}

test('pipeline and person say whether a claimed account confirmed its email; unknown is null, never an error', async () => {
  reset();
  claimedUnconfirmed();
  let r = await call({ action: 'pipeline' });
  assert.equal(r.status, 200);
  const byId = Object.fromEntries(r.json.people.map((p) => [p.person_id, p]));
  assert.equal(byId[P_DM].email_confirmed, false);
  assert.equal(byId[P_MAIL].email_confirmed, null, 'nobody claimed: no answer');
  assert.deepEqual(rpcs.filter((x) => x[0] === 'auth_email_confirmed').map((x) => x[1].p_user_ids), [[OWNER_U]], 'one call for the set');
  assert.equal((await call({ action: 'person', id: P_DM })).json.person.email_confirmed, false);

  authUsers[OWNER_U].email_confirmed_at = '2026-12-06T11:00:00Z';
  r = await call({ action: 'pipeline' });
  assert.equal(r.json.people.find((p) => p.person_id === P_DM).email_confirmed, true);

  // Before the migration: the function is not there; the page still loads.
  reset(); claimedUnconfirmed(); rpcMissing = true;
  r = await call({ action: 'pipeline' });
  assert.equal(r.status, 200);
  assert.equal(r.json.people.find((p) => p.person_id === P_DM).email_confirmed, null);
});

test('resend-confirmation: the anon resend to the account\'s address, the sign-up\'s return address, a note logged', async () => {
  reset();
  claimedUnconfirmed();
  db.signup_completions.push({ user_id: OWNER_U, return_url: 'https://gunforma.com/gunforma-creator.html?t=' + RAW });
  const r = await call({ action: 'resend-confirmation', id: P_DM });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(resends.length, 1);
  assert.equal(resends[0].key, 'anon-key-test', 'resent through the anon client, the way the sign-up sent it');
  assert.equal(resends[0].type, 'signup');
  assert.equal(resends[0].email, 'builder.a@example.com');
  assert.equal(resends[0].options.emailRedirectTo, 'https://gunforma.com/gunforma-creator.html?t=' + RAW);
  const ev = writes.filter(([t, op]) => t === 'outreach_events' && op === 'insert');
  assert.equal(ev.length, 1);
  assert.equal(ev[0][2].type, 'note');
  assert.ok(!JSON.stringify(r.json).includes(RAW), 'the return address came back to the browser');
  assertNoLinkStored();

  // No completion row (an older claim): back to sign-in.
  reset(); claimedUnconfirmed();
  await call({ action: 'resend-confirmation', id: P_DM });
  assert.equal(resends[0].options.emailRedirectTo, 'https://gunforma.com/gunforma-signin.html');
});

test('resend-confirmation: 3 an hour per account, refused once confirmed or with no account', async () => {
  reset();
  claimedUnconfirmed();
  for (let i = 0; i < 3; i++) assert.equal((await call({ action: 'resend-confirmation', id: P_DM })).status, 200);
  const r = await call({ action: 'resend-confirmation', id: P_DM });
  assert.equal(r.status, 429);
  assert.equal(r.json.error, 'rate_limited');
  assert.equal(resends.length, 3);

  reset(); claimedUnconfirmed();
  authUsers[OWNER_U].email_confirmed_at = '2026-12-06T11:00:00Z';
  const c = await call({ action: 'resend-confirmation', id: P_DM });
  assert.equal(c.status, 409);
  assert.equal(c.json.error, 'already_confirmed');
  assert.equal(resends.length, 0);

  reset();
  const n = await call({ action: 'resend-confirmation', id: P_DM });
  assert.equal(n.status, 409);
  assert.equal(resends.length, 0);

  // The limiter not there yet: refused, never unlimited.
  reset(); claimedUnconfirmed(); rpcMissing = true;
  assert.equal((await call({ action: 'resend-confirmation', id: P_DM })).status, 503);
  assert.equal(resends.length, 0);
});
