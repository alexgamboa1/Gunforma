// The invite claim flow: the builder stays on the form until they have
// claimed, and an unfinished claim is nudged on every page until it is done.
//
// WHY: every failure here renders perfectly. On 2026-10-18 an invited builder
// (profile d5d297e1) landed on the claim form, tapped "View your build →"
// above it, saw a build that looked finished, and never came back. Two days
// later they were on the site again, signed in, with no username — and no
// page said a word. A reload of the claim page meanwhile read "That invite
// didn't work" to someone who was signed in the whole time. None of that is
// an error; all of it is a builder quietly lost.
//
// This runs the REAL inline script of gunforma-claim.html in node:vm against
// a stubbed Supabase client and a minimal DOM, and the real nudge functions
// lifted out of js/nav.js, and holds them to:
//
//   - the form shows the build's photo and nothing that leads away from it;
//   - a signed-in, unfinished invited builder gets the form with no ?t= (a
//     reload, a come-back) — and without spending a redemption;
//   - ?t= stays in the address bar after the magic-link round trip — from
//     the URL, because the link comes back carrying it, and NEVER from
//     storage (a token another invite left there is deleted, not used);
//   - a ?t= that did not make the existing session (another invite's
//     account, or a binding that is stale, foreign or expired) is redeemed,
//     so the link in the URL decides whose account opens (2026-12-06);
//   - a claim ends on "Your build is live under @username", with the build
//     link and Copy link to share, and the token dropped;
//   - the nudge shows for a signed-in account with no username, never for a
//     signed-out visitor, a finished account, a failed profile read, or on
//     the claim and complete-profile pages; and nav.js calls it in both
//     branches.
//
// Run: node --test scripts/claim-flow.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');

const CLAIM_HTML = read('gunforma-claim.html');
const CLAIM_SCRIPT = (() => {
  const blocks = [...CLAIM_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const s = blocks.find((b) => b.includes('async function init()'));
  assert.ok(s, 'gunforma-claim.html has no inline script with init()');
  return s;
})();

const USER = { id: 'u-1', email: 'builder@example.com', user_metadata: { invited: true } };
const BUILD = { id: 'bbbbbbbb-0000-4000-8000-000000000001', name: 'Test P365 build', platforms: { name: 'P365' },
  build_photos: [{ storage_path: 'x/hero.jpg', thumb_path: 'x/hero-thumb.jpg', is_hero: true, position: 1 }] };

// A DOM just big enough for the page: elements by id, created on demand,
// holding textContent / innerHTML / value / checked.
function fakeDom() {
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) {
      els.set(id, {
        id, textContent: '', innerHTML: '', value: '', checked: false, disabled: false, className: '',
        classList: { toggle() {}, add() {}, remove() {} },
        setAttribute() {}, remove() {},
      });
    }
    return els.get(id);
  };
  return { els, el, document: { getElementById: el, querySelector: () => null, querySelectorAll: () => [] } };
}

async function runClaim({ search = '', hash = '', session = null, profile = { onboarding_complete: false },
  profileError = null, redeem = { data: { action_link: 'https://lagjjcpclvzrjlrswojt.supabase.co/auth/v1/verify?token=x&type=magiclink&redirect_to=https%3A%2F%2Fgunforma.com%2Fgunforma-claim.html' } },
  stash = {}, origin = 'https://gunforma.com' } = {}) {
  const dom = fakeDom();
  const calls = { invoke: [], rpc: [], setSession: 0, replaced: [], updateUser: [], profileUpdate: [], clipboard: [] };
  const storage = { ...stash };
  let current = session;
  const sb = {
    auth: {
      onAuthStateChange() {},
      async getSession() { return { data: { session: current ? { user: current } : null } }; },
      async setSession() { calls.setSession++; current = USER; return { data: { session: { user: USER } }, error: null }; },
      async updateUser(p) { calls.updateUser.push(p); return { error: null }; },
      async signOut() {},
    },
    rpc(name) {
      calls.rpc.push(name);
      return { maybeSingle: async () => (profileError ? { data: null, error: profileError } : { data: profile, error: null }) };
    },
    functions: { async invoke(name, opts) { calls.invoke.push({ name, body: opts.body }); return redeem; } },
    from(table) {
      const q = {
        select() { return q; }, eq() { return q; }, order() { return q; }, limit() { return Promise.resolve({ data: table === 'builds' ? [BUILD] : [] }); },
        update(patch) { calls.profileUpdate.push(patch); return { eq: async () => ({ error: null }) }; },
      };
      return q;
    },
  };
  const location = { search, hash, pathname: '/gunforma-claim.html', origin, href: origin + '/gunforma-claim.html' + search + hash };
  const ctx = {
    console, URL, URLSearchParams, encodeURIComponent, setTimeout, clearTimeout,
    document: dom.document,
    location,
    history: { replaceState: (_s, _t, url) => { calls.replaced.push(url); } },
    sessionStorage: { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); }, removeItem: (k) => { delete storage[k]; } },
    navigator: { clipboard: { writeText: async (t) => { calls.clipboard.push(t); } } },
    buildPath: (id, name) => `/b/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${id}`,
    buildUrl: (id, name) => `https://gunforma.com/b/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${id}`,
  };
  ctx.window = ctx;
  ctx.window.sb = sb;
  vm.createContext(ctx);
  vm.runInContext(CLAIM_SCRIPT, ctx, { filename: 'gunforma-claim.html' });
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  return { ctx, dom, calls, storage, location };
}

const card = (r) => r.dom.el('card').innerHTML;

test('the form shows the build photo and the claim fields, and nothing that leads away', async () => {
  const r = await runClaim({ hash: '#access_token=a&refresh_token=b&type=magiclink', search: '?t=tok123' });
  const html = card(r);
  assert.match(html, /id="username"/);
  assert.match(html, /id="new-password"/);
  assert.match(html, /id="consent"/);
  assert.match(html, /Claim My Account/);
  assert.match(html, /hero-thumb\.jpg/, 'the build photo is gone from the form');
  assert.doesNotMatch(html, /View your build/, 'the form links away to the build again');
  assert.doesNotMatch(html, /Your build is live/);
  assert.doesNotMatch(html, /target="_blank"[^>]*>[^<]*build/i);
  assert.doesNotMatch(html, /\/b\//, 'the form carries a link to the build page');
});

test('after the magic link, ?t= stays in the address bar from the URL, never from storage', async () => {
  const fromUrl = await runClaim({ hash: '#access_token=a&refresh_token=b&type=magiclink', search: '?t=tok123' });
  assert.deepEqual(fromUrl.calls.replaced, ['/gunforma-claim.html?t=tok123']);
  const bound = JSON.parse(fromUrl.storage['gf-claim-bound']);
  assert.equal(bound.t, 'tok123');
  assert.equal(bound.uid, USER.id);
  assert.ok(bound.exp > Date.now() && bound.exp <= Date.now() + 30 * 60 * 1000, 'bound for 30 minutes at most');

  // A token another invite left in the old stash is never put in the URL, and is deleted.
  const stale = await runClaim({ hash: '#access_token=a&refresh_token=b&type=magiclink', stash: { 'gf-claim-token': 'other_invite_token' } });
  assert.deepEqual(stale.calls.replaced, ['/gunforma-claim.html'], 'a stored token from another invite came back');
  assert.equal(stale.storage['gf-claim-token'], undefined);
  assert.equal(stale.storage['gf-claim-bound'], undefined, 'no ?t=, nothing to bind');
});

test('redeeming ?t= stores nothing and sends the magic link back with THIS ?t=', async () => {
  const r = await runClaim({ search: '?t=tok123' });
  assert.equal(r.calls.invoke.length, 1);
  assert.equal(r.calls.invoke[0].name, 'redeem-claim');
  assert.deepEqual(Object.keys(r.storage), [], 'the token was stored before leaving');
  assert.equal(new URL(r.location.href).searchParams.get('redirect_to'), 'https://gunforma.com/gunforma-claim.html?t=tok123');

  const local = await runClaim({ search: '?t=tok123', origin: 'http://localhost:8794' });
  const back = new URL(local.location.href).searchParams.get('redirect_to');
  assert.equal(back, 'http://localhost:8794/gunforma-claim.html?t=tok123', 'off the apex the link must come back to the page under test');
});

test('no ?t=, signed in as an unfinished invited builder: the form, without spending a redemption', async () => {
  const r = await runClaim({ session: USER });
  assert.match(card(r), /id="username"/, 'a reload while signed in read "That invite didn\'t work" again');
  assert.equal(r.calls.invoke.length, 0);
  assert.match(card(r), /builder@example\.com/);

  // A reload of the kept URL, in the tab this token signed in: the session wins, no redemption.
  const bound = JSON.stringify({ t: 'tok123', uid: USER.id, exp: Date.now() + 60000 });
  const kept = await runClaim({ session: USER, search: '?t=tok123', stash: { 'gf-claim-bound': bound } });
  assert.match(card(kept), /id="username"/);
  assert.equal(kept.calls.invoke.length, 0, 'a reload spent a redemption it did not need');
});

test('a ?t= that did not make the session redeems: the link in the URL decides whose account opens', async () => {
  // Signed in as another invite's unfinished account, opening this link.
  const other = await runClaim({ session: USER, search: '?t=tok999' });
  assert.equal(other.calls.invoke.length, 1, 'another invite\'s session was shown for this link');
  assert.equal(other.calls.invoke[0].body.token, 'tok999');

  // Bound to a different token, or to a different account, or expired.
  for (const b of [
    { t: 'tok123', uid: USER.id, exp: Date.now() + 60000 },
    { t: 'tok999', uid: 'someone-else', exp: Date.now() + 60000 },
    { t: 'tok999', uid: USER.id, exp: Date.now() - 1 },
  ]) {
    const r = await runClaim({ session: USER, search: '?t=tok999', stash: { 'gf-claim-bound': JSON.stringify(b) } });
    assert.equal(r.calls.invoke.length, 1, JSON.stringify(b));
  }
});

test('the session shortcut is only for an unfinished INVITED builder, on a positive answer', async () => {
  const notInvited = await runClaim({ session: { ...USER, user_metadata: {} } });
  assert.match(card(notInvited), /expired or was already used/);

  const finished = await runClaim({ session: USER, profile: { onboarding_complete: true } });
  assert.match(card(finished), /expired or was already used/);

  const failed = await runClaim({ session: USER, profileError: { message: 'boom' } });
  assert.match(card(failed), /expired or was already used/, 'a failed profile read was taken as unfinished');

  const finishedWithToken = await runClaim({ session: USER, profile: { onboarding_complete: true }, search: '?t=tok123' });
  assert.equal(finishedWithToken.calls.invoke.length, 1, 'a finished account with a token must go through redeem-claim, which answers already_claimed');

  const anon = await runClaim({});
  assert.match(card(anon), /expired or was already used/);
  assert.match(card(anon), /Go to sign in/);
});

test('a claim ends on "Your build is live under @username", with the build link and Copy link to share', async () => {
  const r = await runClaim({ hash: '#access_token=a&refresh_token=b&type=magiclink', search: '?t=tok123' });
  r.dom.el('username').value = 'test_builder_a';
  r.dom.el('new-password').value = 'longenough1';
  r.dom.el('consent').checked = true;
  vm.runInContext('usernameValid = true;', r.ctx);
  await r.ctx.handleClaim();
  assert.equal(r.calls.updateUser.length, 1, 'the password was not saved first');
  assert.equal(r.calls.profileUpdate[0].username, 'test_builder_a');
  assert.equal(r.calls.profileUpdate[0].onboarding_complete, true);
  const html = card(r);
  assert.match(html, /Your build is live under @test_builder_a/);
  assert.match(html, /View your build →/);
  assert.match(html, /href="\/b\/test-p365-build-bbbbbbbb-0000-4000-8000-000000000001"/);
  assert.doesNotMatch(html, /target="_blank"/, 'the build link should replace the page now, not open a tab');
  assert.match(html, /Copy link to share/);
  assert.equal(r.storage['gf-claim-bound'], undefined, 'the spent token is still bound');
  assert.equal(r.calls.replaced.at(-1), '/gunforma-claim.html', 'the spent token is still in the address bar');

  await r.ctx.copyBuildLink();
  assert.deepEqual(r.calls.clipboard, ['https://gunforma.com/b/test-p365-build-bbbbbbbb-0000-4000-8000-000000000001']);
  assert.equal(r.dom.el('copy-build-link').textContent, 'Link copied ✓');
});

test('a refused clipboard shows the link instead of claiming a copy', async () => {
  const r = await runClaim({ hash: '#access_token=a&refresh_token=b&type=magiclink' });
  r.ctx.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
  vm.runInContext('LINKED_BUILD = LINKED_BUILD;', r.ctx);
  r.ctx.showClaimed('test_builder_a');
  await r.ctx.copyBuildLink();
  assert.notEqual(r.dom.el('copy-build-link').textContent, 'Link copied ✓');
  assert.match(r.dom.el('copy-note').innerHTML, /https:\/\/gunforma\.com\/b\//);
});

// ── the nudge (js/nav.js) ───────────────────────────────────────────────────
const NAV = read('js/nav.js');
function liftNudge() {
  const start = NAV.indexOf('var CLAIM_NUDGE_EXEMPT');
  const end = NAV.indexOf('function syncClaimNudge');
  assert.ok(start > 0 && end > start, 'js/nav.js no longer defines the claim nudge where this test expects');
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(NAV.slice(start, end), ctx, { filename: 'js/nav.js' });
  return ctx.claimNudgeWanted;
}

test('the nudge shows for a signed-in account with no username, and only then', () => {
  const wanted = liftNudge();
  const u = { id: 'u-1' };
  assert.equal(wanted(u, { username: null }, '/'), true);
  assert.equal(wanted(u, { username: '' }, '/gunforma-builds.html'), true);
  assert.equal(wanted(u, { username: '   ' }, '/p365/'), true);
  assert.equal(wanted(u, { username: 'test_builder_a' }, '/'), false);
  assert.equal(wanted(null, { username: null }, '/'), false, 'a signed-out visitor was nudged');
  assert.equal(wanted(u, null, '/'), false, 'a failed profile read was taken as no username');
  assert.equal(wanted(u, { username: null }, '/gunforma-claim.html'), false);
  assert.equal(wanted(u, { username: null }, '/gunforma-complete-profile.html'), false);
  assert.equal(wanted(u, { username: null }, 'gunforma-complete-profile.html'), false);
});

test('nav.js renders the nudge after the profile read, clears it when signed out, links complete-profile, and offers no dismiss', () => {
  const signedOut = NAV.indexOf('if (!user) {');
  assert.ok(signedOut > 0);
  assert.match(NAV.slice(signedOut, signedOut + 120), /syncClaimNudge\(false\)/, 'signing out leaves the nudge behind');
  const rpc = NAV.indexOf("rpc('get_my_profile')");
  const call = NAV.indexOf('syncClaimNudge(claimNudgeWanted(');
  assert.ok(rpc > 0 && call > rpc, 'the nudge is not decided from get_my_profile()');
  const fn = NAV.slice(NAV.indexOf('function syncClaimNudge'), NAV.indexOf('async function updateNavAuth'));
  assert.match(fn, /a\.href = 'gunforma-complete-profile\.html'/);
  assert.match(fn, /Finish claiming your build: pick a username/);
  assert.doesNotMatch(fn, /dismiss|localStorage|sessionStorage|close/i, 'the nudge grew a way to dismiss it');
});

test('the two pages that finish a claim do not load nav.js, so neither shows the nudge', () => {
  for (const f of ['gunforma-claim.html', 'gunforma-complete-profile.html']) {
    assert.doesNotMatch(read(f), /src="\/?js\/nav\.js"/, `${f} loads nav.js`);
  }
});
