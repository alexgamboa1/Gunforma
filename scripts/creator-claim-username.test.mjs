// The creator claim's editable username (gunforma-creator.html, 2026-12-05),
// run as the browser runs it: the page's inline script in a vm context with
// a fake DOM that understands the ids in its innerHTML, and a recording
// supabase client. Asserts on what the page SHOWS and what it SENDS. The
// server half — the same refusals in the database, and the handle staying
// reserved — is supabase/tests/creator-claim-username.sql.
//
// Pins:
//   - the Username field sits above the sign-in and the claim, pre-filled
//     with the invite handle, which reads Available without a lookup (it is
//     held FOR them); the name the signed-in account already has does too
//   - the live preview "Your page will be gunforma.com/u/<name>", the hero
//     title, the card's handle, the note box and the button "Claim @<name> →"
//     all follow what they type
//   - the same rules as the other username forms: 3–24 letters, numbers and
//     underscores ("Invalid"); "Taken" for an existing profile (case-
//     insensitive, "_" escaped for ilike) or a name username_is_held() says
//     is held; a free name "Available"
//   - the Claim button needs consent AND an available name
//   - the default claim sends NO username (the old request, byte for byte);
//     a chosen one is sent, and the success state uses the name the SERVER
//     wrote; username_taken / username_invalid show inline, at the field
//   - the chosen name survives the sign-in round trip, for this invite only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const FILE = 'gunforma-creator.html';
const HANDLE = 'test_builder_a';

function el(id, attrs = {}) {
  const classes = new Set();
  let inner = '';
  const e = {
    id, value: attrs.value ?? '', textContent: '', disabled: 'disabled' in attrs, checked: false, className: attrs.class || '',
    style: {}, dataset: {},
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ?? !classes.has(c)) ? classes.add(c) : classes.delete(c),
      contains: (c) => classes.has(c),
    },
    addEventListener() {}, focus() {}, select() {}, scrollIntoView() {}, setAttribute() {}, removeAttribute() {},
    querySelector: () => null, querySelectorAll: () => [],
  };
  Object.defineProperty(e, 'innerHTML', {
    get: () => inner,
    set: (h) => { inner = h; e.__onHtml && e.__onHtml(h); },
  });
  return e;
}

function loadPage({ session = null, ownUsername = null, profiles = [], held = [], claim = null, stored = {} } = {}) {
  const els = {};
  const invokes = [];
  const lookups = [];
  const timers = [];
  const storage = { ...stored };
  // Every innerHTML write re-creates the elements it names, with their
  // value attribute: enough DOM for this page.
  const adopt = (h) => {
    for (const m of h.matchAll(/<(\w+)([^>]*?)\sid="([^"]+)"([^>]*)>/g)) {
      const attrs = {};
      for (const a of (m[2] + m[4]).matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attrs[a[1]] = a[2] ?? '';
      if (attrs.value != null) attrs.value = attrs.value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      const n = el(m[3], attrs);
      n.__onHtml = adopt;
      els[m[3]] = n;
    }
  };
  const get = (id) => { if (!els[id]) { els[id] = el(id); els[id].__onHtml = adopt; } return els[id]; };
  const sb = {
    auth: {
      getSession: () => Promise.resolve({ data: { session } }),
      onAuthStateChange() {},
    },
    rpc: (fn, args) => {
      lookups.push(['rpc', fn, args]);
      return Promise.resolve({ data: fn === 'username_is_held' ? held.some((h) => h.toLowerCase() === String(args.p_username).toLowerCase()) : null });
    },
    from: (table) => {
      const q = { table, filters: [] };
      const api = {
        select() { return api; },
        eq(c, v) { q.filters.push(['eq', c, v]); return api; },
        ilike(c, v) { q.filters.push(['ilike', c, v]); return api; },
        limit() { return api; },
        maybeSingle() { q.single = true; return api; },
        then(res, rej) {
          lookups.push([table, q.filters]);
          if (q.single) return Promise.resolve({ data: ownUsername ? { username: ownUsername } : null }).then(res, rej);
          const f = q.filters.find((x) => x[0] === 'ilike');
          // ilike with "\_" as a literal underscore: unescape and compare.
          const want = f ? f[2].replace(/\\_/g, '_').toLowerCase() : null;
          return Promise.resolve({ data: profiles.filter((p) => p.toLowerCase() === want).map((u) => ({ username: u })) }).then(res, rej);
        },
      };
      return api;
    },
    functions: {
      invoke: (name, opts) => {
        invokes.push([name, JSON.parse(JSON.stringify(opts.body))]);
        if (opts.body.action === 'preview') {
          return Promise.resolve({ data: { handle: HANDLE, display_name: 'Test Builder A', bio: '', builds: [{ id: 'b1', name: 'Test XMacro build', photos: [], parts: [] }] }, error: null });
        }
        if (opts.body.action === 'claim') {
          const r = typeof claim === 'function' ? claim(opts.body) : claim;
          if (r && r.error) return Promise.resolve({ data: null, error: { context: { json: () => Promise.resolve(r) } } });
          return Promise.resolve({ data: r || { handle: HANDLE, username: opts.body.username || HANDLE, build_ids: ['b1'] }, error: null });
        }
        return Promise.resolve({ data: {}, error: null });
      },
    },
  };
  const ls = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; },
  };
  const ctx = {
    console, Promise, Math, Object, Array, String, JSON, Date, URLSearchParams, Number, Boolean, RegExp, Error,
    setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout() {},
    location: { search: '?t=FAKEFAKEFAKEFAKE', pathname: '/gunforma-creator.html', origin: 'https://gunforma.com', href: 'https://gunforma.com/gunforma-creator.html' },
    history: { replaceState() {} },
    localStorage: ls, sessionStorage: ls,
    addEventListener() {},
    document: { getElementById: get, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], head: el('head'), body: el('body'), createElement: () => el('new') },
    displayProductName: ({ brand, name }) => [brand, name].filter(Boolean).join(' '),
    getSiteUrl: () => 'https://gunforma.com',
    turnstile: { render() {}, reset() {}, getResponse: () => '' },
  };
  ctx.window = ctx;
  ctx.sb = sb;
  vm.createContext(ctx);
  const html = read(FILE);
  for (const [, src, body] of html.matchAll(/<script(?: src="([^"]+)")?[^>]*>([\s\S]*?)<\/script>/g)) {
    if (src) continue;
    vm.runInContext(body, ctx, { filename: FILE + ' <script>' });
  }
  return { ctx, els, invokes, lookups, timers, storage };
}

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
async function type(p, value) {
  p.els['un-input'].value = value;
  p.ctx.onUsernameInput();
  const pending = p.timers.splice(0);
  for (const fn of pending) await fn();
  await settle();
}
const status = (p) => p.els['un-status'].textContent;
const SIGNED_IN = { user: { id: 'u-fake-1', email: 'builder.a@example.com' } };

test('pre-filled with the invite handle, available without a lookup, everything names it', async () => {
  const p = loadPage();
  await settle();
  assert.equal(p.els['un-input'].value, HANDLE);
  assert.equal(status(p), 'Available ✓');
  assert.equal(p.lookups.filter((l) => l[0] === 'profiles' || l[0] === 'rpc').length, 0, 'their own handle needs no lookup');
  assert.match(p.els['un-preview'].innerHTML, /gunforma\.com\/u\/<strong>test_builder_a<\/strong>/);
  assert.match(p.els['hero-title'].textContent, /^@test_builder_a — /);
  // The field is above the sign-in, signed out.
  const card = p.els.card.innerHTML;
  assert.ok(card.indexOf('id="un-input"') < card.indexOf('btn-google'), 'username above Google');
  assert.ok(card.indexOf('id="un-input"') < card.indexOf('id="su-email"'), 'username above email/password');
});

test('signed in: the field is above the claim, and the button follows the name', async () => {
  const p = loadPage({ session: SIGNED_IN });
  await settle();
  const card = p.els.card.innerHTML;
  assert.ok(card.indexOf('id="un-input"') < card.indexOf('id="claim-btn"'));
  assert.equal(p.els['claim-btn-text'].textContent, 'Claim @test_builder_a →');
  await type(p, 'test_builder_c');
  assert.equal(p.els['claim-btn-text'].textContent, 'Claim @test_builder_c →');
  assert.equal(p.els['hero-title'].textContent, '@test_builder_c — this page is yours if you want it');
  assert.equal(p.els['cr-handle'].textContent, '@test_builder_c');
  assert.equal(p.els['note-username'].textContent, 'test_builder_c');
  assert.match(p.els['un-preview'].innerHTML, /gunforma\.com\/u\/<strong>test_builder_c<\/strong>/);
});

test('the rules: invalid, taken by a profile (any case), held by an invite, free', async () => {
  const p = loadPage({ profiles: ['Someone_Else'], held: ['other_creator'] });
  await settle();
  for (const bad of ['ab', 'bad-name', 'has space', 'a'.repeat(25)]) {
    await type(p, bad);
    assert.equal(status(p), 'Invalid', bad);
    assert.equal(p.ctx.USERNAME_OK, false);
  }
  await type(p, 'someone_else');
  assert.equal(status(p), 'Taken');
  const ilike = p.lookups.filter((l) => l[0] === 'profiles').pop()[1].find((f) => f[0] === 'ilike');
  assert.equal(ilike[2], 'someone\\_else', '"_" escaped for ilike');
  await type(p, 'other_creator');
  assert.equal(status(p), 'Taken');
  assert.ok(p.lookups.some((l) => l[0] === 'rpc' && l[1] === 'username_is_held' && l[2].p_username === 'other_creator'));
  await type(p, 'fresh_name');
  assert.equal(status(p), 'Available ✓');
  assert.equal(p.ctx.USERNAME_OK, true);
  await type(p, 'Test_Builder_A');
  assert.equal(status(p), 'Available ✓', 'their own handle in another case');
});

test('the account\'s current username is theirs', async () => {
  const p = loadPage({ session: SIGNED_IN, ownUsername: 'test_builder_x', profiles: ['test_builder_x'] });
  await settle();
  await type(p, 'test_builder_x');
  assert.equal(status(p), 'Available ✓');
});

test('Claim needs consent AND an available name', async () => {
  const p = loadPage({ session: SIGNED_IN, profiles: ['taken_one'] });
  await settle();
  assert.equal(p.els['claim-btn'].disabled, true, 'no consent yet');
  p.els.consent.checked = true; p.ctx.refreshClaimState();
  assert.equal(p.els['claim-btn'].disabled, false);
  await type(p, 'taken_one');
  assert.equal(p.els['claim-btn'].disabled, true, 'a taken name');
  await type(p, 'x');
  assert.equal(p.els['claim-btn'].disabled, true, 'an invalid name');
  await type(p, 'free_one');
  assert.equal(p.els['claim-btn'].disabled, false);
});

test('the default claim sends no username; success names the handle', async () => {
  const p = loadPage({ session: SIGNED_IN });
  await settle();
  p.els.consent.checked = true; p.ctx.refreshClaimState();
  await p.ctx.handleClaim();
  await settle();
  const sent = p.invokes.find((i) => i[1].action === 'claim')[1];
  assert.deepEqual(Object.keys(sent).sort(), ['action', 'agreement_version', 'token']);
  assert.equal(p.els['hero-title'].textContent, 'Welcome to Gunforma, @test_builder_a');
  assert.match(p.els.card.innerHTML, /href="\/u\/test_builder_a"/);
});

test('a chosen name is sent; success uses the name the server wrote', async () => {
  const p = loadPage({ session: SIGNED_IN });
  await settle();
  await type(p, 'test_builder_c');
  p.els.consent.checked = true; p.ctx.refreshClaimState();
  await p.ctx.handleClaim();
  await settle();
  const sent = p.invokes.find((i) => i[1].action === 'claim')[1];
  assert.equal(sent.username, 'test_builder_c');
  assert.equal(p.els['hero-title'].textContent, 'Welcome to Gunforma, @test_builder_c');
  assert.match(p.els.card.innerHTML, /href="\/u\/test_builder_c"/);
  assert.equal(p.storage.gf_creator_username, undefined, 'the stored choice is cleared');
});

test('an older creator-claim that wrote the handle: the page says the handle', async () => {
  const p = loadPage({ session: SIGNED_IN, claim: { handle: HANDLE, build_ids: ['b1'] } });
  await settle();
  await type(p, 'test_builder_c');
  p.els.consent.checked = true; p.ctx.refreshClaimState();
  await p.ctx.handleClaim();
  await settle();
  assert.equal(p.els['hero-title'].textContent, 'Welcome to Gunforma, @test_builder_a');
});

test('username_taken and username_invalid from the server show at the field', async () => {
  for (const [code, word] of [['username_taken', 'Taken'], ['username_invalid', 'Invalid']]) {
    const p = loadPage({ session: SIGNED_IN, claim: { error: code } });
    await settle();
    await type(p, 'test_builder_c');
    p.els.consent.checked = true; p.ctx.refreshClaimState();
    await p.ctx.handleClaim();
    await settle();
    assert.equal(status(p), word, code);
    assert.equal(p.els['un-input'].className, 'field-input error');
    assert.equal(p.els['claim-btn'].disabled, true, code + ': cannot re-send the same name');
    assert.equal(p.els['claim-btn-text'].textContent, 'Claim @test_builder_c →');
    assert.equal(p.els['global-error'].textContent || '', '', code + ' is not a page-level error');
  }
});

test('the choice survives the sign-in round trip, for this invite only', async () => {
  const p = loadPage();
  await settle();
  await type(p, 'test_builder_c');
  assert.deepEqual(JSON.parse(p.storage.gf_creator_username), { handle: HANDLE, username: 'test_builder_c' });
  // Back from Google, signed in: the field still says what they chose.
  const back = loadPage({ session: SIGNED_IN, stored: { gf_creator_username: p.storage.gf_creator_username } });
  await settle();
  assert.equal(back.els['un-input'].value, 'test_builder_c');
  // A stored choice for another invite is ignored.
  const other = loadPage({ stored: { gf_creator_username: JSON.stringify({ handle: 'someone_else', username: 'nope_name' }) } });
  await settle();
  assert.equal(other.els['un-input'].value, HANDLE);
});
