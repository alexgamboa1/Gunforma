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
//   - the DM: Alex's wording, word for word — the creator wording for a DM
//     invite, the older wording for an email invite; an email is never a name
//   - Copy link: the warning comes FIRST and makes no request; only "Make the
//     new link" calls copy-dm; the link and a copy-ready DM show once; closing
//     the modal wipes them off the page
//   - every unclaimed person (Invited / Opened, either channel) carries Copy
//     link and Send email in its row, its Follow up line and its card; Send
//     email with no address is off, says why, and sends nothing; Send email
//     warns first, then asks send-email and nothing else
//   - the label: the name or @handle, then the email and the build name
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

function loadPage(file, { session = { user: { id: 'u1' } }, profile = { role: 'admin' }, answers = {}, mfa = null, search = '' } = {}) {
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
    console, Promise, Math, Object, Array, String, Set, URLSearchParams,
    setTimeout: () => 0, clearTimeout() {},
    navigator: { clipboard: { writeText: () => Promise.resolve() } },
    location: { set href(v) { nav.push(v); }, get href() { return 'https://gunforma.com/' + file + search; }, search },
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
    // supabase-js and the client are the stub; the repo's own js/ helpers
    // run for real.
    if (src) { if (src.startsWith('js/') && src !== 'js/supabase-client.js') vm.runInContext(read(src), ctx, { filename: src }); continue; }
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
  // A creator invite (DM channel): private until claimed, live under @handle.
  assert.equal(ctx.dmMessage({ channel: 'dm', handle: 'test_builder_a', person: '@test_builder_a' }, ['Test XMacro build'], 'https://gunforma.com/x'),
    "Hey @test_builder_a, I put your Test XMacro build up on Gunforma. It's private until you claim it: pick a password and it goes live under @test_builder_a. Takes about 30 seconds: https://gunforma.com/x");
  // An email-style invite keeps the older wording: its build is already public.
  assert.equal(ctx.dmMessage({ channel: 'email', person: 'Sam' }, ['XMacro Comp build'], 'https://gunforma.com/x'),
    "Hey Sam, I put your XMacro Comp build up on Gunforma. It's under your name, but your name won't show on it until you claim it. Takes about 30 seconds: https://gunforma.com/x");
  assert.equal(ctx.InviteDm.buildPhrase(['A', 'B', 'C']), 'A (and 2 more)');
  assert.equal(ctx.InviteDm.buildPhrase([]), 'build');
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

// ── Copy link ───────────────────────────────────────────────────────────────

test('Copy link: the warning first with no request; the link and the DM only after "Make the new link"; closing wipes them', async () => {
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
  p.ctx.startCopyLink('p1');
  assert.equal(p.invokes.length, before, 'opening Copy link must not rotate the link');
  assert.match(p.els['m-body'].innerHTML, /replaces the old one/);
  assert.doesNotMatch(p.els['m-body'].innerHTML, /FAKEFAKE/);
  await p.ctx.mintDm('p1');
  assert.deepEqual(plain(p.invokes[before]), ['outreach-admin', { action: 'copy-dm', id: 'p1' }]);
  assert.match(p.els['m-body'].innerHTML, /Hey @carry_guy, I put your XMacro Comp build up on Gunforma\. It&#39;s private until you claim it/);
  assert.ok(p.els['m-body'].innerHTML.includes('id="link-text"') && p.els['m-body'].innerHTML.includes('value="' + URL + '"'), 'the link is shown on its own to copy');
  assert.match(p.els['m-body'].innerHTML, /Copy link<\/button>[\s\S]*Copy DM message<\/button>/);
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

// ── link and email actions on every unclaimed person ────────────────────────

const PEOPLE = [
  P({ person_id: 'dm-mail',  person: '@test_builder_a', handle: 'test_builder_a', email: 'builder.a@example.invalid', stage: 'invited', channel: 'dm', build_ids: ['b1'] }),
  P({ person_id: 'dm-none',  person: '@no_mail',   handle: 'no_mail',   stage: 'opened',  channel: 'dm', follow_up_reasons: ['opened_no_claim'] }),
  P({ person_id: 'em',       person: 'builder@example.invalid', email: 'builder@example.invalid', stage: 'opened', channel: 'email', follow_up_reasons: ['opened_no_claim'] }),
  P({ person_id: 'claimed',  person: '@done',     handle: 'done', email: 'd@example.invalid', stage: 'claimed', channel: 'dm', claimed_at: 'x' }),
  P({ person_id: 'lost',     person: '@gone',     handle: 'gone', stage: 'lost', channel: 'dm', follow_up_reasons: ['link_expired'] }),
  P({ person_id: 'ready',    person: '@waiting',  handle: 'waiting', stage: 'ready', build_ids: ['b1'] }),
];
const rowOf = (html, id) => {
  const i = html.indexOf("openPerson('" + id + "')");
  const j = html.indexOf('</tr>', i);
  return html.slice(i, j);
};

test('every unclaimed person has Copy link and Send email; nobody else does; no email means Send email is off and says why', async () => {
  const p = loadPage('gunforma-admin-outreach.html', { answers: { pipeline: { people: PEOPLE, builds: { b1: { name: 'Test XMacro build' } } } } });
  await settle();
  const body = p.els.tbody.innerHTML;
  for (const id of ['dm-mail', 'dm-none', 'em']) {
    assert.match(rowOf(body, id), /startCopyLink\('[\w-]+'\)">Copy link</, id + ' has no Copy link');
    assert.match(rowOf(body, id), />Send email</, id + ' has no Send email');
  }
  for (const id of ['claimed', 'lost', 'ready']) {
    assert.doesNotMatch(rowOf(body, id), /Copy link|Send email/, id + ' should have no link actions');
  }
  assert.doesNotMatch(body + p.els['fu-list'].innerHTML, /Copy DM/, 'Copy DM is replaced by Copy link');
  // With an email: a real action. Without: off, with the reason as its tooltip.
  assert.match(rowOf(body, 'dm-mail'), /onclick="event\.stopPropagation\(\);startSendEmail\('dm-mail'\)">Send email/);
  assert.match(rowOf(body, 'dm-none'), /aria-disabled="true" title="No email for this person — add one in their card"[^>]*>Send email/);
  assert.doesNotMatch(rowOf(body, 'dm-none'), /startSendEmail/);
  // The Follow up list carries the same two.
  const fu = p.els['fu-list'].innerHTML;
  assert.match(fu, /startCopyLink\('dm-none'\)/);
  assert.match(fu, /startCopyLink\('em'\)/);
  assert.match(fu, /startSendEmail\('em'\)/);
  assert.doesNotMatch(fu, /startCopyLink\('lost'\)/);
  // A direct call for someone without an email sends nothing.
  const before = p.invokes.length;
  p.ctx.startSendEmail('dm-none');
  assert.equal(p.invokes.length, before);
  assert.match(p.els['toast-msg'].textContent, /No email/);
});

test('Send email: the warning first with no request; then send-email for that person and nothing else', async () => {
  const p = loadPage('gunforma-admin-outreach.html', { answers: { pipeline: { people: PEOPLE, builds: {} }, 'send-email': { success: true, rotated: true } } });
  await settle();
  const before = p.invokes.length;
  p.ctx.startSendEmail('dm-mail');
  assert.equal(p.invokes.length, before, 'opening Send email must not send or rotate');
  assert.match(p.els['m-body'].innerHTML, /makes a new link and emails it to builder\.a@example\.invalid/);
  assert.match(p.els['m-body'].innerHTML, /stops working/);
  await p.ctx.sendEmailNow('dm-mail');
  assert.deepEqual(plain(p.invokes[before]), ['outreach-admin', { action: 'send-email', id: 'dm-mail' }]);
  assert.equal(p.els['m-body'].innerHTML, '');
  assert.match(p.els['toast-msg'].textContent, /emailed/);
  // Resend refused after the rotation: the new link is handed over to DM.
  const URL = 'https://gunforma.com/gunforma-creator.html?t=FAKEFAKEFAKEFAKEFAKE';
  const q = loadPage('gunforma-admin-outreach.html', { answers: { pipeline: { people: PEOPLE, builds: {} }, 'send-email': { error: 'Resend did not accept the email (422)', claim_url: URL } } });
  await settle();
  await q.ctx.sendEmailNow('dm-mail');
  assert.ok(q.els['m-body'].innerHTML.includes(URL));
  assert.match(q.els['toast-msg'].textContent, /DM it instead/);
});

test('the label: name or @handle first, then the email and the build name', async () => {
  const p = loadPage('gunforma-admin-outreach.html', { answers: { pipeline: { people: PEOPLE, builds: { b1: { name: 'Test XMacro build' } } } } });
  await settle();
  assert.equal(p.ctx.personSub(PEOPLE[0]), 'builder.a@example.invalid · Test XMacro build');
  assert.equal(p.ctx.personSub(PEOPLE[2]), '', 'an email that IS the main line is not repeated');
  assert.match(rowOf(p.els.tbody.innerHTML, 'dm-mail'), /<div class="p-name">@test_builder_a<\/div><div class="p-label">builder\.a@example\.invalid · Test XMacro build<\/div>/);
});

test('the card: Copy email beside the email; a DM person\'s email is editable and saved; ?person= opens a card', async () => {
  const card = { person: PEOPLE[0], prospect: { email: 'builder.a@example.invalid', handle: 'test_builder_a' }, events: [], builds: {} };
  const p = loadPage('gunforma-admin-outreach.html', {
    search: '?person=11111111-2222-4333-8444-555555555555',
    answers: { pipeline: { people: PEOPLE, builds: {} }, person: card, update: { success: true } },
  });
  await settle();
  assert.ok(p.invokes.some(([, b]) => b.action === 'person' && b.id === '11111111-2222-4333-8444-555555555555'), 'the deep link did not open the card');
  await p.ctx.openPerson('dm-mail');
  const html = p.els['d-body'].innerHTML;
  assert.match(html, /id="e-email" type="email"[^>]*value="builder\.a@example\.invalid"/);
  assert.match(html, /onclick="copyEmail\(\)">Copy email</);
  assert.match(html, /startCopyLink\('dm-mail'\)">Copy link<[\s\S]*startSendEmail\('dm-mail'\)">Send email</);
  assert.equal(p.els['d-label'].textContent, 'builder.a@example.invalid');
  let copied = null;
  p.ctx.navigator.clipboard.writeText = (t) => { copied = t; return Promise.resolve(); };
  await p.ctx.copyEmail();
  assert.equal(copied, 'builder.a@example.invalid');
  p.ctx.document.getElementById('e-email').value = 'new@example.invalid';
  p.ctx.document.getElementById('e-handle').disabled = true;
  await p.ctx.saveDetails();
  const up = p.invokes.find(([, b]) => b.action === 'update');
  assert.equal(up[1].email, 'new@example.invalid');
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

// ── a creator who claimed under a name of their own ────────────────────────

test('the card shows IG handle and Gunforma username once claimed, only when they differ', async () => {
  const card = (username, extra = {}) => ({
    person: P({ person_id: 'p1', person: '@test_builder_a', stage: 'claimed', channel: 'dm', claimed_at: '2026-12-05T10:00:00Z', handle: 'test_builder_a', ...extra }),
    prospect: { handle: 'test_builder_a', instagram_url: 'https://instagram.com/test.builder.a' },
    invite: { handle: 'test_builder_a', status: 'claimed' }, username, events: [], builds: {},
  });
  const open = async (person) => {
    const p = loadPage('gunforma-admin-outreach.html', {
      answers: { pipeline: { people: [person.person], builds: {} }, person },
    });
    await settle();
    await p.ctx.openPerson('p1');
    await settle();
    return p.els['d-body'].innerHTML;
  };
  let html = await open(card('test_builder_c'));
  assert.match(html, />IG handle<\/div><div[^>]*>@test\.builder\.a</);
  assert.match(html, />Gunforma username<\/div><div[^>]*>@test_builder_c</);
  assert.match(html, /href="[^"]*\/u\/test_builder_c"/, 'the page link follows the account');
  assert.doesNotMatch(html, /\/u\/test_builder_a/);
  // Kept the handle (any case): one name, no extra rows, even though
  // Instagram spells it test.builder.a.
  html = await open(card('Test_Builder_A'));
  assert.doesNotMatch(html, /Gunforma username/);
  // Not claimed yet: no username rows even if one came back.
  html = await open({ ...card('test_builder_c'), person: P({ person_id: 'p1', person: '@test_builder_a', stage: 'opened', channel: 'dm', handle: 'test_builder_a' }) });
  assert.doesNotMatch(html, /Gunforma username/);
});

test('a claimed person whose email is unconfirmed: the badge on the row and the card, and Resend confirmation', async () => {
  const unconfirmed = P({ person_id: 'p1', person: '@test_builder_a', stage: 'claimed', channel: 'dm', claimed_at: '2026-12-06T10:00:00Z', handle: 'test_builder_a', user_id: 'u-fake-9', email_confirmed: false });
  const person = { person: unconfirmed, prospect: { handle: 'test_builder_a' }, invite: { handle: 'test_builder_a', status: 'claimed' }, username: 'test_builder_a', events: [], builds: {} };
  const p = loadPage('gunforma-admin-outreach.html', {
    answers: { pipeline: { people: [unconfirmed], builds: {} }, person, 'resend-confirmation': { success: true, person: unconfirmed } },
  });
  await settle();
  assert.match(p.els.tbody.innerHTML, /<span class="pill pill-unconfirmed">Email unconfirmed<\/span>/, 'no badge on the row');
  await p.ctx.openPerson('p1');
  await settle();
  assert.match(p.els['d-sub'].innerHTML, /Email unconfirmed/, 'no badge on the card');
  assert.match(p.els['d-body'].innerHTML, /onclick="resendConfirmation\(\)">Resend confirmation</);
  await p.ctx.resendConfirmation();
  await settle();
  assert.deepEqual(plain(p.invokes.filter((i) => i[1].action === 'resend-confirmation').map((i) => i[1])), [{ action: 'resend-confirmation', id: 'p1' }]);

  // Confirmed, unknown (null: before the migration), or not claimed: neither.
  for (const extra of [{ email_confirmed: true }, { email_confirmed: null }, { claimed_at: null, stage: 'opened', email_confirmed: false }]) {
    const row = { ...unconfirmed, ...extra };
    const q = loadPage('gunforma-admin-outreach.html', { answers: { pipeline: { people: [row], builds: {} }, person: { ...person, person: row } } });
    await settle();
    await q.ctx.openPerson('p1');
    await settle();
    assert.doesNotMatch(q.els.tbody.innerHTML + q.els['d-sub'].innerHTML + q.els['d-body'].innerHTML, /Email unconfirmed|Resend confirmation/, JSON.stringify(extra));
  }
});
