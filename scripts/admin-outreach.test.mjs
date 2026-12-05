// The admin Outreach page (gunforma-admin-outreach.html) and the two-factor
// enrollment page (gunforma-admin-security.html), run as the browser runs
// them: each page's inline script in a vm context against a stubbed
// supabase client and a stubbed DOM, asserting on what the page SENDS.
//
// Pins:
//   - the gate: signed out → sign-in, a signed-in non-admin → "Admins only",
//     and in both cases outreach-admin (or the MFA API) is never asked for
//     anything; an admin's page asks for the pipeline
//   - the funnel: counts per current stage, % of INVITED (never of everyone)
//     for opened / claimed / active, cumulative (a claimed person opened)
//   - Follow up today: only rows the view gave a reason, most urgent first
//   - the DM: Alex's wording, word for word; an email is never a name
//   - Copy DM: the warning comes FIRST and makes no request; only "Make the
//     new link" calls copy-dm; closing the modal wipes the link off the page
//   - every admin page's bar links Outreach and Security; both pages are
//     noindex and carry no analytics tag; the old creators page is gone and
//     301s to Outreach
//
// The stage and follow-up RULES are the database view's and are pinned by
// supabase/tests/outreach.sql; the server's admin check by
// scripts/outreach-admin.test.mjs.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function el(id) {
  const classes = new Set();
  return {
    id, value: '', textContent: '', innerHTML: '', disabled: false, style: {}, dataset: {},
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ?? !classes.has(c)) ? classes.add(c) : classes.delete(c),
      contains: (c) => classes.has(c),
    },
    addEventListener() {}, insertAdjacentHTML(_, h) { this.innerHTML += h; },
    querySelectorAll: () => [], focus() {}, select() {},
  };
}

function loadPage(file, { session = { user: { id: 'u1' } }, profile = { role: 'admin' }, answers = {}, mfa = null } = {}) {
  const els = {};
  const nav = [];
  const invokes = [];
  const mfaCalls = [];
  const sb = {
    auth: {
      getSession: () => Promise.resolve({ data: { session } }),
      onAuthStateChange() {},
      mfa: new Proxy({}, { get: (_, k) => (...a) => { mfaCalls.push([k, ...a]); return Promise.resolve(mfa?.[k] ?? { data: { all: [], totp: [], currentLevel: 'aal1' }, error: null }); } }),
    },
    rpc: () => ({ maybeSingle: () => Promise.resolve({ data: profile, error: null }) }),
    functions: {
      invoke: (name, opts) => {
        invokes.push([name, opts.body]);
        const a = answers[opts.body.action];
        return Promise.resolve({ data: typeof a === 'function' ? a(opts.body) : (a || {}), error: null });
      },
    },
    from: () => ({ select: () => ({ ilike: () => ({ limit: () => Promise.resolve({ data: [] }) }) }) }),
  };
  const ctx = {
    console, Promise, Math, Object, Array, String, Set,
    setTimeout: () => 0, clearTimeout() {},
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    location: { set href(v) { nav.push(v); }, get href() { return 'https://gunforma.com/' + file; } },
    document: {
      getElementById: (id) => els[id] || (els[id] = el(id)),
      addEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
    },
  };
  ctx.window = ctx;
  ctx.sb = sb;
  vm.createContext(ctx);
  const html = read(file);
  for (const [, src, body] of html.matchAll(/<script(?: src="([^"]+)")?>([\s\S]*?)<\/script>/g)) {
    if (src) continue;                // supabase-js and the client are the stub
    vm.runInContext(body, ctx, { filename: `${file} <script>` });
  }
  return { ctx, els, nav, invokes, mfaCalls };
}
const plain = (x) => JSON.parse(JSON.stringify(x));
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

// ── the gate ────────────────────────────────────────────────────────────────

test('gate: signed out goes to sign-in and asks outreach-admin nothing', async () => {
  const p = loadPage('gunforma-admin-outreach.html', { session: null });
  await settle();
  assert.deepEqual(p.nav, ['gunforma-signin.html']);
  assert.equal(p.invokes.length, 0);
});

test('gate: a signed-in non-admin sees "Admins only" and asks outreach-admin nothing', async () => {
  for (const profile of [{ role: 'user' }, null]) {
    const p = loadPage('gunforma-admin-outreach.html', { profile });
    await settle();
    assert.match(p.els.gate.innerHTML, /Admins only/);
    assert.equal(p.invokes.length, 0, JSON.stringify(p.invokes));
    assert.notEqual(p.els.app?.style.display, 'flex');
  }
});

test('gate: an admin\'s page asks for the pipeline and renders it', async () => {
  const p = loadPage('gunforma-admin-outreach.html', {
    answers: { pipeline: { people: [{ person_id: 'a', person: '@one', stage: 'invited', channel: 'dm', follow_up_reasons: [] }], builds: {} } },
  });
  await settle();
  assert.deepEqual(plain(p.invokes), [['outreach-admin', { action: 'pipeline' }]]);
  assert.equal(p.els.app.style.display, 'flex');
  assert.match(p.els.tbody.innerHTML, /@one/);
});

test('security page: a non-admin sees "Admins only" and no MFA call is made', async () => {
  const p = loadPage('gunforma-admin-security.html', { profile: { role: 'user' } });
  await settle();
  assert.match(p.els.gate.innerHTML, /Admins only/);
  assert.equal(p.mfaCalls.length, 0);
  const signedOut = loadPage('gunforma-admin-security.html', { session: null });
  await settle();
  assert.deepEqual(signedOut.nav, ['gunforma-signin.html']);
  assert.equal(signedOut.mfaCalls.length, 0);
});

test('security page: an admin reads status; enrolling verifies, then believes the factor list', async () => {
  const p = loadPage('gunforma-admin-security.html', {
    mfa: {
      listFactors: { data: { all: [], totp: [] }, error: null },
      getAuthenticatorAssuranceLevel: { data: { currentLevel: 'aal1' }, error: null },
      enroll: { data: { id: 'f1', totp: { qr_code: 'data:image/svg+xml;utf8,<svg/>', secret: 'SECRET' } }, error: null },
      challengeAndVerify: { data: {}, error: null },
    },
  });
  await settle();
  assert.deepEqual(p.mfaCalls.map((c) => c[0]), ['listFactors', 'getAuthenticatorAssuranceLevel']);
  assert.match(p.els.status.innerHTML, /Not set up/);
  await p.ctx.startEnroll();
  assert.ok(p.mfaCalls.some((c) => c[0] === 'enroll' && c[1].factorType === 'totp'));
  const code = p.ctx.document.getElementById('enroll-code');
  code.value = '12a';
  await p.ctx.finishEnroll();
  assert.ok(!p.mfaCalls.some((c) => c[0] === 'challengeAndVerify'), 'a malformed code is never sent');
  code.value = '123 456';
  await p.ctx.finishEnroll();
  const v = p.mfaCalls.find((c) => c[0] === 'challengeAndVerify');
  assert.deepEqual(plain(v[1]), { factorId: 'f1', code: '123456' });
  // The list still shows no verified factor, so the page says so instead of "done".
  assert.match(p.els.status.innerHTML, /no verified factor is listed/);
});

// ── the rules the page owns ─────────────────────────────────────────────────

const P = (o) => Object.assign({ follow_up_reasons: [], build_ids: [] }, o);

test('funnel: counts per stage; % of invited, cumulative; prospects never in the denominator', async () => {
  const { ctx } = loadPage('gunforma-admin-outreach.html', { session: null });
  const fn = ctx.funnel([
    P({ stage: 'prospect' }), P({ stage: 'ready', build_ids: ['b'] }),
    P({ stage: 'invited', channel: 'dm' }),
    P({ stage: 'opened', channel: 'dm', opened_at: 'x' }),
    P({ stage: 'claimed', channel: 'email', opened_at: 'x', claimed_at: 'y' }),
    P({ stage: 'active', channel: 'dm', claimed_at: 'y' }),            // claimed without an open still counts as opened
    P({ stage: 'lost', channel: 'dm', opened_at: 'x' }),               // lost after opening
    P({ stage: 'lost' }),                                              // marked lost, never invited
  ]);
  assert.equal(fn.invited, 5);
  assert.deepEqual({ ...fn.counts }, { prospect: 1, ready: 1, invited: 1, opened: 1, claimed: 1, active: 1, lost: 2 });
  assert.deepEqual({ ...fn.pct }, { opened: 80, claimed: 40, active: 20 });
  assert.deepEqual({ ...ctx.funnel([P({ stage: 'prospect' })]).pct }, { opened: null, claimed: null, active: null });
});

test('filters: channel and source', async () => {
  const { ctx } = loadPage('gunforma-admin-outreach.html', { session: null });
  const rows = [P({ channel: 'dm', source: 'IG' }), P({ channel: 'email', source: 'Reddit' }), P({ source: 'IG' })];
  assert.equal(ctx.filtered(rows, { chan: 'all', source: '' }).length, 3);
  assert.equal(ctx.filtered(rows, { chan: 'dm', source: '' }).length, 1);
  assert.equal(ctx.filtered(rows, { chan: 'all', source: 'IG' }).length, 2);
  assert.equal(ctx.filtered(rows, { chan: 'email', source: 'IG' }).length, 0);
});

test('Follow up today: reasons only, expired before expiring before due before stale', async () => {
  const { ctx } = loadPage('gunforma-admin-outreach.html', { session: null });
  const list = ctx.followUps([
    P({ person: 'none' }),
    P({ person: 'noopen', follow_up_reasons: ['no_open'], last_touch_at: '2026-11-01' }),
    P({ person: 'stale', follow_up_reasons: ['opened_no_claim'] }),
    P({ person: 'due', follow_up_reasons: ['follow_up_due'] }),
    P({ person: 'expiring', follow_up_reasons: ['no_open', 'link_expiring'] }),
    P({ person: 'expired', follow_up_reasons: ['link_expired'] }),
    P({ person: 'noopen-older', follow_up_reasons: ['no_open'], last_touch_at: '2026-10-01' }),
  ]).map((p) => p.person);
  assert.deepEqual(list, ['expired', 'expiring', 'due', 'stale', 'noopen-older', 'noopen']);
});

test('the DM is Alex\'s wording, word for word; an email is never a name', async () => {
  const { ctx } = loadPage('gunforma-admin-outreach.html', { session: null });
  assert.equal(ctx.dmMessage('Sam', ['XMacro Comp build'], 'https://gunforma.com/x'),
    "Hey Sam, I put your XMacro Comp build up on Gunforma. It's under your name, but your name won't show on it until you claim it. Takes about 30 seconds: https://gunforma.com/x");
  assert.equal(ctx.buildPhrase(['A', 'B', 'C']), 'A (and 2 more)');
  assert.equal(ctx.buildPhrase([]), 'build');
  assert.equal(ctx.firstName({ person: '@carry_guy' }), 'carry_guy');
  assert.equal(ctx.firstName({ person: 'someone@example.com' }), 'there');
  assert.equal(ctx.firstName({ person: 'Jordan Lee' }), 'Jordan Lee');
  assert.equal(ctx.firstName(null), 'there');
});

test('sort: blanks last in both directions; stage by pipeline order', async () => {
  const { ctx } = loadPage('gunforma-admin-outreach.html', { session: null });
  const rows = [P({ person: 'b', last_touch_at: '2026-12-01', stage: 'lost' }), P({ person: 'a', stage: 'ready' }), P({ person: 'c', last_touch_at: '2026-12-03', stage: 'invited' })];
  assert.deepEqual(ctx.sortRows(rows, 'last_touch_at', -1).map((p) => p.person), ['c', 'b', 'a']);
  assert.deepEqual(ctx.sortRows(rows, 'last_touch_at', 1).map((p) => p.person), ['b', 'c', 'a']);
  assert.deepEqual(ctx.sortRows(rows, 'stage', 1).map((p) => p.person), ['a', 'c', 'b']);
});

// ── Copy DM ─────────────────────────────────────────────────────────────────

test('Copy DM: the warning first with no request; the link only after "Make the new link"; closing wipes it', async () => {
  const URL = 'https://gunforma.com/gunforma-creator.html?t=FAKEFAKEFAKEFAKEFAKE';
  const p = loadPage('gunforma-admin-outreach.html', {
    answers: {
      pipeline: { people: [P({ person_id: 'p1', person: '@carry_guy', stage: 'opened', channel: 'dm', build_ids: ['b1'] })],
                  builds: { b1: { name: 'XMacro Comp build' } } },
      'copy-dm': { claim_url: URL, expires_at: '2026-12-19T00:00:00Z' },
      person: { person: P({ person_id: 'p1', person: '@carry_guy', stage: 'opened', channel: 'dm' }), prospect: {}, events: [], builds: {} },
    },
  });
  await settle();
  const before = p.invokes.length;
  p.ctx.startCopyDm('p1');
  assert.equal(p.invokes.length, before, 'opening Copy DM must not rotate the link');
  assert.match(p.els['m-body'].innerHTML, /replaces the old one/);
  assert.doesNotMatch(p.els['m-body'].innerHTML, /FAKEFAKE/);
  await p.ctx.mintDm('p1');
  assert.deepEqual(plain(p.invokes[before]), ['outreach-admin', { action: 'copy-dm', id: 'p1' }]);
  assert.match(p.els['m-body'].innerHTML, /Hey carry_guy, I put your XMacro Comp build up on Gunforma\./);
  assert.ok(p.els['m-body'].innerHTML.includes(URL));
  assert.match(p.els['m-body'].innerHTML, /replaced their previous link/);
  p.ctx.closeModal();
  assert.equal(p.els['m-body'].innerHTML, '', 'the link must not linger in the page');
  // A refused rotation shows no link and says why.
  const q = loadPage('gunforma-admin-outreach.html', { answers: { pipeline: { people: [P({ person_id: 'p1', person: 'x', channel: 'dm', stage: 'invited' })] }, 'copy-dm': { error: 'Already claimed' } } });
  await settle();
  await q.ctx.mintDm('p1');
  assert.equal(q.els['m-body'].innerHTML, '');
  assert.match(q.els['toast-msg'].textContent, /Already claimed/);
});

test('the page never logs or stores a claim link and never uses confirm()', () => {
  const html = read('gunforma-admin-outreach.html');
  const script = html.slice(html.indexOf('<script>'));
  assert.doesNotMatch(script, /\bconfirm\(/);
  assert.doesNotMatch(script, /console\.(log|info|warn|error)\([^)]*claim_url/);
  assert.doesNotMatch(script, /localStorage|sessionStorage/);
});

// ── the pages around it ─────────────────────────────────────────────────────

test('every admin page links Outreach and Security; the creators page is gone and 301s', () => {
  const pages = fs.readdirSync(ROOT).filter((f) => /^gunforma-admin-.*\.html$/.test(f));
  assert.ok(pages.length >= 7, pages.join(', '));
  for (const f of pages) {
    const bar = read(f).match(/<div class="nav-right">([\s\S]*?)<\/div>/);
    assert.ok(bar, `${f}: no admin bar`);
    assert.match(bar[1], /href="gunforma-admin-outreach\.html"[^>]*>Outreach</, `${f}: no Outreach link`);
    assert.match(bar[1], /href="gunforma-admin-security\.html"[^>]*>Security</, `${f}: no Security link`);
    assert.doesNotMatch(bar[1], /admin-creators/, `${f}: still links the old creators page`);
  }
  assert.ok(!fs.existsSync(path.join(ROOT, 'gunforma-admin-creators.html')));
  const toml = read('netlify.toml');
  for (const from of ['/gunforma-admin-creators.html', '/gunforma-admin-creators']) {
    const rule = new RegExp(`from = "${from.replace(/\./g, '\\.')}"\\s*\\n\\s*to = "/gunforma-admin-outreach\\.html"\\s*\\n\\s*status = 301\\s*\\n\\s*force = true`);
    assert.match(toml, rule, `${from} must 301 to Outreach`);
  }
  assert.match(toml, /for = "\/gunforma-admin-\*"[\s\S]{0,120}X-Robots-Tag = "noindex, nofollow"/);
});

test('both new pages are noindex and carry no analytics tag', () => {
  for (const f of ['gunforma-admin-outreach.html', 'gunforma-admin-security.html']) {
    const html = read(f);
    assert.match(html, /<meta name="robots" content="noindex, nofollow"/, f);
    assert.doesNotMatch(html, /cloudflareinsights|beacon\.min\.js/, f);
  }
});
