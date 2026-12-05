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
// global fetch is REPLACED for the whole run; only the two invite functions
// are answered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as nodeModule from 'node:module';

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

// ── the fake ────────────────────────────────────────────────────────────────
let db, reads, writes, fetches;

function reset() {
  db = {
    profiles: [{ id: ADMIN, role: 'admin' }, { id: READER, role: 'user' }],
    prospects: [
      { id: P_DM,   handle: 'carry_guy', creator_invite_id: INV_DM, claim_invite_id: null, lost_at: null },
      { id: P_MAIL, handle: null,        creator_invite_id: null,   claim_invite_id: INV_EM, lost_at: null },
    ],
    creator_invites: [{ id: INV_DM, handle: 'carry_guy', status: 'invited' }],
    claim_invites:   [{ id: INV_EM, email: 'builder@example.invalid', build_id: BUILD }],
    outreach_events: [],
    outreach_pipeline: [
      { person_id: P_DM,   person: '@carry_guy', stage: 'opened',  channel: 'dm',    build_ids: [], is_test: false },
      { person_id: P_MAIL, person: 'Builder',    stage: 'invited', channel: 'email', build_ids: [], is_test: false },
      { person_id: 'test-row', person: '@test_creator_x', stage: 'invited', channel: 'dm', build_ids: [], is_test: true },
    ],
    prospect_builds: [], builds: [], creator_invite_builds: [],
  };
  reads = []; writes = []; fetches = [];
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
globalThis.__fakeSupabase = {
  createClient: () => ({
    from,
    auth: { getUser: async (t) => (TOKENS[t] ? { data: { user: { id: TOKENS[t] } }, error: null } : { data: { user: null }, error: { message: 'invalid JWT' } }) },
  }),
};

globalThis.fetch = async (url, init) => {
  fetches.push({ url: String(url), init, body: JSON.parse(init.body) });
  const fn = String(url).replace(URL_BASE + '/functions/v1/', '');
  if (fn === 'creator-invite') return new Response(JSON.stringify({ success: true, claim_url: `https://gunforma.com/gunforma-creator.html?t=${RAW}`, expires_at: '2026-12-31T00:00:00Z' }), { status: 200 });
  if (fn === 'launch-invite')  return new Response(JSON.stringify({ success: true, claim_url: `https://gunforma.com/gunforma-claim.html?t=${RAW}`, expires_at: '2026-12-12T00:00:00Z' }), { status: 200 });
  throw new Error('outreach-admin fetched something it should not: ' + url);
};

let served;
globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: URL_BASE, SUPABASE_SERVICE_ROLE_KEY: SERVICE })[k] }, serve: (fn) => { served = fn; } };

if (typeof nodeModule.stripTypeScriptTypes !== 'function') {
  throw new Error('outreach-admin.test.mjs needs Node 22.13 or newer (node:module stripTypeScriptTypes). This is Node ' + process.version);
}
const IMPORT = "import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';";
const ts = await readFile(SRC, 'utf8');
assert.ok(ts.includes(IMPORT), 'outreach-admin no longer imports supabase-js the way this test expects');
const dir = await mkdtemp(join(tmpdir(), 'outreach-admin-'));
const out = join(dir, 'index.mjs');
await writeFile(out, nodeModule.stripTypeScriptTypes(ts.replace(IMPORT,
  'const { createClient } = globalThis.__fakeSupabase; class SupabaseClient {}')));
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
    for (const action of ['pipeline', 'copy-dm', 'log', 'revoke']) {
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
