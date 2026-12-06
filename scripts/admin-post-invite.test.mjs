// Post a Build's "Invite the builder" (gunforma-admin-post.html, 2026-12-05),
// run as the browser runs it: the page's inline script in a vm context with
// js/invite-dm.js loaded for real, the other shared modules stubbed, and a
// recording supabase client. Asserts on what the page SENDS.
//
// Pins:
//   - a handle turns the save into a private creator draft: the box is ticked
//     and held, the button reads "Save & create invite", and an Instagram
//     handle with dots becomes the Gunforma username with underscores
//   - ONE save makes all three: the draft build (status draft, no consent),
//     then outreach-admin post-invite with the build, the handle, the
//     Instagram URL, the email, where found and the notes — the person and
//     the invite are the server's half (scripts/outreach-admin.test.mjs)
//   - the handle is checked BEFORE the build is saved: a held handle saves
//     nothing and offers "Add this build to their existing invite" (only when
//     the invite can take one), which saves the draft and asks add-to-invite
//   - the result: the link once, Copy link, Copy DM message in Alex's
//     wording, Send email only with an email (it sends the SHOWN link — no
//     rotation), Open in Outreach on the person
//   - no link is stored: nothing reaches storage or a log, the build row and
//     every request but send-email carry no token, and Post another wipes
//     the note the link was in
//   - a throw after a draft insert looks for the DRAFT to roll back
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const FILE = 'gunforma-admin-post.html';
const URL = 'https://gunforma.com/gunforma-creator.html?t=FAKEFAKEFAKEFAKEFAKE';
const BUILD_ID = '30000000-0000-4000-8000-0000000000aa';

function el(id) {
  const classes = new Set();
  return {
    id, value: '', textContent: '', innerHTML: '', disabled: false, checked: false, className: '',
    style: {}, dataset: {},
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ?? !classes.has(c)) ? classes.add(c) : classes.delete(c),
      contains: (c) => classes.has(c),
    },
    addEventListener() {}, insertAdjacentHTML(_, h) { this.innerHTML += h; }, appendChild() {},
    querySelector: () => el('child'), querySelectorAll: () => [], focus() {}, select() {}, scrollIntoView() {},
    setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
  };
}

// Anything the page reaches on a shared module that this test does not care
// about: callable, and every property is the same thing.
const anything = new Proxy(function () {}, {
  get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : anything),
  apply: () => anything,
});

// A module stub with a few real answers and `anything` for the rest.
const stub = (real) => new Proxy(real, { get: (t, k) => (k in t ? t[k] : anything) });

function loadPage({ answers = {}, insertError = null, throwOnPhotos = false } = {}) {
  const els = {};
  const invokes = [];
  const inserts = [];
  const queries = [];
  const logs = [];
  const sb = {
    auth: { getSession: () => Promise.resolve({ data: { session: null } }), onAuthStateChange() {} },
    rpc: () => ({ maybeSingle: () => Promise.resolve({ data: null }) }),
    functions: {
      invoke: (name, opts) => {
        invokes.push([name, JSON.parse(JSON.stringify(opts.body))]);
        const a = answers[opts.body.action];
        return Promise.resolve({ data: typeof a === 'function' ? a(opts.body) : (a || {}), error: null });
      },
    },
    from: (table) => {
      const q = { table, filters: [] };
      queries.push(q);
      const api = {
        insert(row) { inserts.push([table, row]); q.op = 'insert'; return api; },
        select() { return api; }, single() { return api; }, maybeSingle() { return api; },
        eq(c, v) { q.filters.push(['eq', c, v]); return api; },
        is(c, v) { q.filters.push(['is', c, v]); return api; },
        order() { return api; }, limit() { return api; }, delete() { q.op = 'delete'; return api; },
        then(res, rej) {
          if (table === 'build_photos' && throwOnPhotos) return Promise.reject(new TypeError('Failed to fetch')).then(res, rej);
          if (q.op === 'insert' && table === 'builds') return Promise.resolve(insertError ? { data: null, error: insertError } : { data: { id: BUILD_ID }, error: null }).then(res, rej);
          return Promise.resolve({ data: [], error: null }).then(res, rej);
        },
      };
      return api;
    },
    storage: anything,
  };
  const store = { getItem() { throw new Error('the page touched storage'); }, setItem() { throw new Error('the page touched storage'); } };
  const ctx = {
    console: { log: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), info() {} },
    Promise, Math, Object, Array, String, Set, Map, JSON, Date, URLSearchParams, Number, Boolean, RegExp, Error, TypeError, encodeURIComponent,
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0,
    crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000000' },
    navigator: { clipboard: { writeText: (t) => { ctx.__copied = t; return Promise.resolve(); } } },
    location: { href: 'https://gunforma.com/' + FILE, search: '' },
    localStorage: store, sessionStorage: store,
    scrollTo() {}, addEventListener() {}, removeEventListener() {},
    document: {
      getElementById: (id) => els[id] || (els[id] = el(id)),
      addEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
      createElement: () => el('new'), head: el('head'), body: el('body'),
    },
    PartPicker: anything, GunModel: stub({ payload: () => ({}), answered: () => true, sectionNoteHtml: () => '', summary: () => '' }),
    PhotoUploader: anything, PartIds: { ensure() {} }, BuildCategories: anything,
    buildPath: (id) => '/b/' + id, displayProductName: () => '', openRedactModal: anything,
  };
  ctx.window = ctx;
  ctx.sb = sb;
  vm.createContext(ctx);
  const html = read(FILE);
  for (const [, src, body] of html.matchAll(/<script(?: src="([^"]+)")?>([\s\S]*?)<\/script>/g)) {
    if (src) { if (src === 'js/invite-dm.js') vm.runInContext(read(src), ctx, { filename: src }); continue; }
    vm.runInContext(body, ctx, { filename: FILE + ' <script>' });
  }
  // The admin gate and a filled-in form, as an admin would have them.
  vm.runInContext(`currentAdmin = { id: 'admin-1' };
    state.platform = { id: 'plat-1', name: 'SIG P365' };
    state.name = 'Test XMacro build';
    state.photos = { hero: null, g1: null, g2: null, g3: null };`, ctx);
  ctx.renderSidebar = () => {};
  ctx.renderParts = () => {};
  ctx.renderPlatformGrid = () => {};
  ctx.buildPartsSnapshot = () => [];
  els['publish-btn'] = els['publish-btn'] || el('publish-btn');
  els['publish-btn'].disabled = false;
  return { ctx, els, invokes, inserts, queries, logs };
}
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
function fill(p, { handle = '', email = '', where = '', notes = '' } = {}) {
  p.els['inv-handle'] = p.els['inv-handle'] || el('inv-handle');
  p.ctx.document.getElementById('inv-handle').value = handle;
  p.ctx.document.getElementById('inv-email').value = email;
  p.ctx.document.getElementById('inv-where').value = where;
  p.ctx.document.getElementById('inv-notes').value = notes;
  p.ctx.onInviteInput();
}
const actions = (p) => p.invokes.map(([, b]) => b.action);

test('a handle makes it a private creator draft and the button "Save & create invite"; dots become underscores', async () => {
  const p = loadPage();
  await settle();
  fill(p, { handle: '@Test.Builder.A' });
  assert.equal(p.els['creator-draft'].checked, true);
  assert.equal(p.els['creator-draft'].disabled, true, 'the box is held while a handle is in');
  assert.equal(p.els['publish-btn'].textContent, 'Save & create invite');
  assert.match(p.els['inv-handle-note'].textContent, /@test_builder_a \(Instagram’s dots become underscores\)/);
  fill(p, { handle: '' });
  assert.equal(p.els['creator-draft'].disabled, false);
  assert.equal(p.els['publish-btn'].textContent, 'Save private creator draft');
  fill(p, { handle: 'https://www.instagram.com/some.builder/?hl=en' });
  assert.match(p.els['inv-handle-note'].textContent, /@some_builder/);
  fill(p, { handle: 'ab' });
  assert.match(p.els['inv-handle-note'].textContent, /Too short/);
  const tooLong = p.ctx.InviteDm.fromInstagram('a.very.long.instagram.handle.x');
  assert.equal(tooLong.ok, false);
});

test('one save: the check, the draft (hidden, no consent), then post-invite with every field — and the link shown once', async () => {
  const p = loadPage({ answers: {
    'check-handle': { handle: 'test_builder_a', held: null },
    'post-invite': { success: true, handle: 'test_builder_a', claim_url: URL, person_id: 'person-1', has_email: true },
    'send-email': { success: true, rotated: false },
  } });
  await settle();
  fill(p, { handle: '@test.builder.a', email: 'Builder.A@Example.invalid', where: 'IG #p365xmacro', notes: 'Runs the 3.7 slide' });
  await p.ctx.publishBuild();
  await settle();
  assert.deepEqual(actions(p), ['check-handle', 'post-invite']);
  const builds = p.inserts.filter(([t]) => t === 'builds');
  assert.equal(builds.length, 1);
  const row = builds[0][1];
  assert.equal(row.status, 'draft');
  assert.equal(row.user_id, null);
  assert.equal(row.legal_confirmed, false);
  assert.equal(row.content_license_confirmed, false);
  // The check came before the insert: its invoke is first, and no build was
  // written by then (the stub records order).
  const post = p.invokes[1][1];
  assert.deepEqual(post, {
    action: 'post-invite', build_id: BUILD_ID, handle: 'test_builder_a', instagram_url: 'https://instagram.com/test.builder.a',
    email: 'Builder.A@Example.invalid', where_found: 'IG #p365xmacro', notes: 'Runs the 3.7 slide',
  });
  const body = p.els['inv-result'].innerHTML;
  assert.equal(p.els['inv-result'].className, 'inv-result show');
  assert.match(p.els['post-result-title'].textContent, /Invite ready for @test_builder_a/);
  assert.ok(!p.els['post-result-body'].innerHTML.includes('FAKEFAKE'), 'the sidebar note does not repeat the link');
  assert.equal(body.split(URL).length - 1, 2, 'the link appears in the link box and the DM, nowhere else');
  assert.match(body, /shown once, nothing stores it/);
  assert.match(body, /Hey @test\.builder\.a, I put your Test XMacro build up on Gunforma\. It&#39;s private until you claim it: pick a password and it goes live under @test_builder_a\. Takes about 30 seconds: /);
  assert.match(body, />Copy link</);
  assert.match(body, />Copy DM message</);
  assert.match(body, /id="inv-send" onclick="sendShownEmail\(\)">Send email</);
  assert.match(body, /href="gunforma-admin-outreach\.html\?person=person-1"[^>]*>Open in Outreach</);
  // Copy DM copies the message; Send email sends the SHOWN link, no rotation.
  p.ctx.document.getElementById('inv-dm').value = 'the dm';
  await p.ctx.copyShown('dm');
  assert.equal(p.ctx.__copied, 'the dm');
  await p.ctx.sendShownEmail();
  assert.deepEqual(p.invokes[2][1], { action: 'send-email', id: 'person-1', claim_url: URL });
  // Nothing logged the link; Post another wipes the note it was in.
  assert.ok(!p.logs.some((l) => l.includes('FAKEFAKE')));
  p.ctx.postAnother();
  assert.equal(p.els['post-result-body'].innerHTML, '');
  assert.equal(p.els['inv-result'].innerHTML, '', 'Post another must wipe the link');
  assert.equal(p.els['inv-handle'].value, '');
  assert.equal(p.els['creator-draft'].checked, false);
  assert.equal(p.els['publish-btn'].textContent, 'Publish build (approved)');
});

test('without an email, Send email is off and says why; no request carries the link but send-email', async () => {
  const p = loadPage({ answers: {
    'check-handle': { held: null },
    'post-invite': { success: true, handle: 'test_builder_a', claim_url: URL, person_id: 'person-1', has_email: false },
  } });
  await settle();
  fill(p, { handle: 'test_builder_a' });
  await p.ctx.publishBuild();
  await settle();
  const body = p.els['inv-result'].innerHTML;
  assert.match(body, /<button type="button" class="inv-btn" disabled title="No email for @test_builder_a — add one in Outreach">Send email<\/button>/);
  for (const [, b] of p.invokes) assert.ok(!JSON.stringify(b).includes('FAKEFAKE'), b.action + ' carried the link');
  for (const [, r] of p.inserts) assert.ok(!JSON.stringify(r).includes('FAKEFAKE'));
});

test('a held handle saves nothing and offers "Add this build to their existing invite", which saves the draft and adds it', async () => {
  const held = { kind: 'invite', handle: 'carry_guy', status: 'opened', person_id: 'person-9', builds: 1, can_add: true, message: '@carry_guy already has an invite (opened)' };
  const p = loadPage({ answers: {
    'check-handle': { handle: 'carry_guy', held },
    'add-to-invite': { success: true, handle: 'carry_guy', person_id: 'person-9', builds: 2 },
  } });
  await settle();
  fill(p, { handle: 'carry_guy', email: 'c@example.invalid' });
  await p.ctx.publishBuild();
  await settle();
  assert.deepEqual(actions(p), ['check-handle']);
  assert.equal(p.inserts.length, 0, 'a held handle must not leave a stray draft');
  const box = p.els['inv-held'];
  assert.equal(box.className, 'inv-held show');
  assert.match(box.innerHTML, /@carry_guy already has an invite \(opened\)/);
  assert.match(box.innerHTML, /onclick="addToExisting\(\)">Add this build to their existing invite</);
  assert.match(box.innerHTML, /\?person=person-9/);
  assert.equal(p.els['publish-btn'].disabled, false);

  await p.ctx.addToExisting();
  await settle();
  assert.deepEqual(actions(p), ['check-handle', 'check-handle', 'add-to-invite']);
  assert.equal(p.inserts.filter(([t]) => t === 'builds').length, 1);
  assert.equal(p.inserts[0][1].status, 'draft');
  assert.deepEqual(p.invokes[2][1], { action: 'add-to-invite', handle: 'carry_guy', build_id: BUILD_ID });
  assert.ok(!p.invokes.some(([, b]) => b.action === 'post-invite'), 'a second invite must not be made');
  assert.match(p.els['post-result-title'].textContent, /Added to @carry_guy’s invite/);
  assert.match(p.els['post-result-body'].innerHTML, /keeps working/);
  // Saved once: the held box no longer offers to save it again.
  assert.equal(p.els['inv-held'].className, 'inv-held');
  await p.ctx.addToExisting();
  assert.equal(p.inserts.filter(([t]) => t === 'builds').length, 1);
});

test('a handle no invite can take (a profile, a claimed invite) saves nothing and offers no add', async () => {
  const p = loadPage({ answers: { 'check-handle': { held: { kind: 'profile', handle: 'taken', can_add: false, message: 'a Gunforma account already uses @taken' } } } });
  await settle();
  fill(p, { handle: 'taken' });
  await p.ctx.publishBuild();
  await settle();
  assert.equal(p.inserts.length, 0);
  assert.doesNotMatch(p.els['inv-held'].innerHTML, /Add this build/);
  assert.match(p.els['inv-held'].innerHTML, /No invite can be made/);
  await p.ctx.addToExisting();
  assert.equal(p.inserts.length, 0);
});

test('a bad email or handle is refused before anything is asked or saved', async () => {
  const p = loadPage();
  await settle();
  fill(p, { handle: 'test_builder_a', email: 'not an email' });
  await p.ctx.publishBuild();
  fill(p, { handle: 'x' });
  await p.ctx.publishBuild();
  assert.equal(p.invokes.length, 0);
  assert.equal(p.inserts.length, 0);
});

test('the race: free at the check, held at the save — the saved draft is offered to the existing invite', async () => {
  const held = { kind: 'invite', handle: 'test_builder_a', status: 'invited', person_id: 'person-2', builds: 1, can_add: true, message: '@test_builder_a already has an invite (invited)' };
  const p = loadPage({ answers: {
    'check-handle': { held: null },
    'post-invite': { error: '@test_builder_a already has an invite (invited)', held },
    'add-to-invite': { success: true, handle: 'test_builder_a', person_id: 'person-2', builds: 2 },
  } });
  await settle();
  fill(p, { handle: 'test_builder_a' });
  await p.ctx.publishBuild();
  await settle();
  assert.match(p.els['post-result-title'].textContent, /Saved, but no invite/);
  assert.match(p.els['post-result-body'].innerHTML, /addSavedToExisting\('30000000-0000-4000-8000-0000000000aa', this\)/);
  await p.ctx.addSavedToExisting(BUILD_ID, null);
  assert.deepEqual(p.invokes.at(-1)[1], { action: 'add-to-invite', handle: 'test_builder_a', build_id: BUILD_ID });
  assert.equal(p.inserts.filter(([t]) => t === 'builds').length, 1);
});

test('a throw after a draft insert looks for the draft to roll back, not an approved build', async () => {
  const p = loadPage({ answers: { 'check-handle': { held: null } }, throwOnPhotos: true });
  await settle();
  vm.runInContext(`state.photos = { hero: { path: 'a/b.jpg', thumbPath: 'a/b_t.jpg' }, g1: null, g2: null, g3: null };`, p.ctx);
  fill(p, { handle: 'test_builder_a' });
  await p.ctx.publishBuild();
  await settle();
  const lookup = p.queries.find((q) => q.table === 'builds' && q.filters.some(([, c]) => c === 'status'));
  assert.ok(lookup, 'no orphan lookup');
  assert.deepEqual(lookup.filters.find(([, c]) => c === 'status'), ['eq', 'status', 'draft']);
  assert.ok(!p.invokes.some(([, b]) => b.action === 'post-invite'), 'no invite for a failed save');
});

test('the page never creates an email-style invite and never stores a link', () => {
  const html = read(FILE);
  const script = html.slice(html.indexOf('<script>'));
  assert.doesNotMatch(script, /invoke\('(launch-invite|invite-builder)'/);
  assert.doesNotMatch(script, /localStorage|sessionStorage/);
  assert.doesNotMatch(script, /console\.(log|info|warn|error)\([^)]*(claim_url|SHOWN|\.url)/);
  for (const f of fs.readdirSync(ROOT).filter((x) => /^gunforma-admin-.*\.html$/.test(x))) {
    assert.doesNotMatch(read(f), /invoke\('(launch-invite|invite-builder)'/, f + ' creates an email-style invite');
  }
});
