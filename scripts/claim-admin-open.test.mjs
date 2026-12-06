// An admin opening a claim link is not the builder opening it, and the email
// invite's magic link comes back to THIS invite (2026-12-06).
//
// Runs the real supabase/functions/creator-claim and redeem-claim under Node
// against a fake Supabase client, and holds them to:
//
//   creator-claim, action preview
//     - a request carrying an ADMIN's session JWT calls
//       creator_invite_preview with p_stamp_open: false, so Outreach's
//       "Opened" stays the creator's own act;
//     - signed out (the anon key), a non-admin's JWT, a user with no
//       profile, or a failed profile read: the one-argument call, exactly the
//       request it always sent;
//     - before the p_stamp_open migration is applied the two-argument call
//       answers PGRST202 and the admin's preview falls back to the
//       one-argument call instead of failing.
//
//   redeem-claim
//     - an admin's redemption does not stamp claim_invites.opened_at;
//       anyone else's first redemption does, and a second does not move it;
//     - the magic link's redirectTo is the claim page WITH the same ?t=, so
//       the page that receives the session knows which invite it came from
//       without storing anything.
//
// Fake people and fake tokens only — the repo is public. Needs Node 22.13
// (node:module stripTypeScriptTypes), so it sits under NOT_BUILD_CHECKS like
// outreach-admin.test.mjs. Run it before
//   supabase functions deploy creator-claim / redeem-claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as nodeModule from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADMIN  = '00000000-0000-4000-8000-0000000000a1';
const READER = '00000000-0000-4000-8000-0000000000b1';
const NOPROF = '00000000-0000-4000-8000-0000000000c1';
const RAW = 'FakeRawTokenFakeRawToken42';

if (typeof nodeModule.stripTypeScriptTypes !== 'function') {
  throw new Error('claim-admin-open.test.mjs needs Node 22.13 or newer. This is Node ' + process.version);
}

// ── a fake Supabase, reset per call ─────────────────────────────────────────
let world;
function reset(over = {}) {
  world = {
    users: { 'jwt-admin': ADMIN, 'jwt-reader': READER, 'jwt-noprof': NOPROF },
    roles: { [ADMIN]: 'admin', [READER]: 'user' },
    profileError: false,
    previewFn: 'two-arg',       // 'two-arg' (migrated) | 'one-arg' (not yet)
    rpcs: [],
    invite: { id: 'inv-1', email: 'builder.a@example.com', claimed_at: null, expires_at: new Date(Date.now() + 864e5).toISOString(), opened_at: null, redeem_count: 0, redeem_window_start: null },
    patches: [],
    links: [],
    ...over,
  };
}
globalThis.__fakeSupabase = {
  createClient: () => ({
    auth: {
      getUser: async (jwt) => (world.users[jwt] ? { data: { user: { id: world.users[jwt] } }, error: null } : { data: { user: null }, error: { message: 'bad jwt' } }),
      admin: { generateLink: async (o) => { world.links.push(o); return { data: { properties: { action_link: 'https://proj.supabase.test/auth/v1/verify?token=x' } }, error: null }; } },
    },
    rpc: async (fn, args) => {
      world.rpcs.push([fn, args]);
      if (fn === 'creator_invite_preview' && 'p_stamp_open' in args && world.previewFn === 'one-arg') {
        return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
      }
      return { data: { handle: 'test_builder_a', builds: [] }, error: null };
    },
    from: (table) => {
      const q = { table, filters: [] };
      const api = {
        select() { return api; },
        eq(c, v) { q.filters.push([c, v]); return q.patch ? Promise.resolve({ error: null }) : api; },
        update(p) { q.patch = p; world.patches.push([table, p]); return api; },
        maybeSingle: async () => {
          if (table === 'profiles') {
            if (world.profileError) return { data: null, error: { message: 'boom' } };
            const id = q.filters.find((f) => f[0] === 'id')?.[1];
            return { data: id in world.roles ? { role: world.roles[id] } : null, error: null };
          }
          if (table === 'claim_invites') return { data: world.invite, error: null };
          return { data: null, error: null };
        },
      };
      return api;
    },
  }),
};

async function load(name) {
  let served;
  globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: 'https://proj.supabase.test', SUPABASE_SERVICE_ROLE_KEY: 'service-key-test' })[k] }, serve: (fn) => { served = fn; } };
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
  return (body, jwt) => served(new Request('https://proj.supabase.test/functions/v1/' + name, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://gunforma.com', ...(jwt ? { Authorization: 'Bearer ' + jwt } : {}) },
    body: JSON.stringify(body),
  }));
}

const creator = await load('creator-claim');
const redeem  = await load('redeem-claim');
const previewCalls = () => world.rpcs.filter((r) => r[0] === 'creator_invite_preview').map((r) => r[1]);

test('creator-claim: an admin\'s preview asks the database not to stamp opened_at', async () => {
  reset();
  const res = await creator({ action: 'preview', token: RAW }, 'jwt-admin');
  assert.equal(res.status, 200);
  const calls = previewCalls();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].p_stamp_open, false);
});

test('creator-claim: everyone else\'s preview is the one-argument call it always was', async () => {
  for (const [label, jwt, over] of [
    ['signed out (anon key)', 'anon-key-not-a-user', {}],
    ['no Authorization', null, {}],
    ['a signed-in non-admin', 'jwt-reader', {}],
    ['a user with no profile', 'jwt-noprof', {}],
    ['a failed profile read', 'jwt-admin', { profileError: true }],
  ]) {
    reset(over);
    const res = await creator({ action: 'preview', token: RAW }, jwt);
    assert.equal(res.status, 200, label);
    const calls = previewCalls();
    assert.equal(calls.length, 1, label);
    assert.deepEqual(Object.keys(calls[0]), ['p_token_hash'], label + ' sent more than the token hash');
  }
});

test('creator-claim: before the migration, an admin\'s preview falls back instead of failing', async () => {
  reset({ previewFn: 'one-arg' });
  const res = await creator({ action: 'preview', token: RAW }, 'jwt-admin');
  assert.equal(res.status, 200);
  const calls = previewCalls();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].p_stamp_open, false);
  assert.deepEqual(Object.keys(calls[1]), ['p_token_hash']);
});

test('redeem-claim: an admin\'s redemption does not stamp opened_at; a builder\'s first one does', async () => {
  reset();
  let res = await redeem({ token: RAW }, 'jwt-admin');
  assert.equal(res.status, 200);
  assert.equal(world.patches.length, 1);
  assert.equal('opened_at' in world.patches[0][1], false, 'an admin\'s open was stamped');

  for (const jwt of ['anon-key-not-a-user', 'jwt-reader']) {
    reset();
    res = await redeem({ token: RAW }, jwt);
    assert.equal(res.status, 200);
    assert.ok(world.patches[0][1].opened_at, jwt + ': the builder\'s open was not stamped');
  }

  reset({ invite: { ...world.invite, opened_at: '2026-01-01T00:00:00Z' } });
  await redeem({ token: RAW }, 'jwt-reader');
  assert.equal('opened_at' in world.patches[0][1], false, 'a second open moved opened_at');
});

test('redeem-claim: the magic link comes back to the claim page with the same ?t=', async () => {
  reset();
  await redeem({ token: RAW }, 'anon-key-not-a-user');
  assert.equal(world.links.length, 1);
  assert.equal(world.links[0].options.redirectTo, 'https://gunforma.com/gunforma-claim.html?t=' + encodeURIComponent(RAW));
});
