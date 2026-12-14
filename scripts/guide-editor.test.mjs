// The Armory as the guide editor, its My Armory panel, and the Gun Guides
// gallery's Edit / Delete.
//
// WHY: every rule here fails silently in a browser. A save that lands in the
// wrong table, an admin's edit that rewrites a community guide's owner, an
// update refused by RLS that quietly inserts a copy instead, an Edit link
// shown to a reader who cannot use it, a refused delete reported as done —
// each renders a perfectly normal page. The database refuses the writes it
// should (the migration's dry run, in the PR), but which write the page
// SENDS, and what it then tells the person, is only pinned here.
//
// This runs the REAL inline scripts of gunforma-armory.html and
// build-templates.html in node:vm, beside the real shared modules, with
// a stubbed DOM and a stubbed supabase client that records every write.
//
// Run: node --test scripts/guide-editor.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');

const ADMIN = { id: 'aaaaaaaa-0000-4000-8000-000000000001' };
const JOE = { id: 'bbbbbbbb-0000-4000-8000-000000000002' };
const PLAT = 'cccccccc-0000-4000-8000-000000000003';
const GUIDE_ID = 'dddddddd-0000-4000-8000-000000000004';

// A supabase stub. Every query chain records what it would send; `answer`
// decides what it resolves to — undefined means it never settles, which is
// what keeps each page's own loadAll() from rendering under the test.
function makeSb(state) {
  const sb = {
    calls: [],
    answer: () => undefined,
    auth: {
      getSession: () => new Promise(() => {}),
      onAuthStateChange() {},
    },
    // An awaited rpc records like a write and must be answered; the
    // .maybeSingle() probes (get_my_profile) never settle, like any read.
    rpc(fn, args) {
      const call = { table: fn, op: 'rpc', payload: args, filters: [] };
      return {
        maybeSingle: () => new Promise(() => {}),
        then(res, rej) {
          sb.calls.push(call);
          let a = sb.answer(call);
          if (a === undefined) a = { data: null, error: { message: `unexpected rpc ${fn}` } };
          return Promise.resolve(a).then(res, rej);
        },
      };
    },
    from(table) {
      const call = { table, op: 'select', payload: null, filters: [] };
      const q = {
        select(cols) { if (call.op === 'select') call.cols = cols; return q; },
        insert(p) { call.op = 'insert'; call.payload = p; sb.calls.push(call); return q; },
        update(p) { call.op = 'update'; call.payload = p; sb.calls.push(call); return q; },
        delete() { call.op = 'delete'; sb.calls.push(call); return q; },
        eq(c, v) { call.filters.push([c, v]); return q; },
        order() { return q; }, in() { return q; }, is() { return q; }, limit() { return q; },
        maybeSingle() { return q; },
        then(res, rej) {
          let a = sb.answer(call);
          // A read nobody answered never settles (that is how the page's own
          // load stays out of the way); a WRITE nobody answered is one the
          // test did not expect, so it fails loudly instead of hanging.
          if (a === undefined && call.op !== 'select') a = { data: null, error: { message: `unexpected ${call.op} on ${table}` } };
          if (a === undefined) return;
          return Promise.resolve(a).then(res, rej);
        },
      };
      return q;
    },
  };
  return sb;
}

function makeDom() {
  const els = {};
  const el = (id) => els[id] || (els[id] = {
    id, hidden: false, innerHTML: '', textContent: '', value: '', disabled: false, onclick: null,
    dataset: {}, style: {},
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    setAttribute() {}, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null,
  });
  const listeners = {};
  const addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
  return { els, listeners, document: { getElementById: el, querySelector: () => null, querySelectorAll: () => [], addEventListener } };
}

const storage = (store) => ({ getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } });

// store / session: pass the previous page's to load the page again in the
// same browser tab — a reload, or the next visit after a sign-in.
function loadPage(file, marker, { confirm = () => true, store = {}, session = {}, search = '' } = {}) {
  const ctx = { console, setTimeout, clearTimeout, Promise, URLSearchParams };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['js/category-map.js', 'js/build-categories.js', 'js/display-name.js',
    'js/variant-label.js', 'js/live-variant.js', 'js/variant-swatch.js', 'js/option-price.js', 'js/maker-link.js', 'js/affiliate.js',
    'js/frame-fit.js', 'js/slide-fit.js', 'js/armory-fit.js', 'js/guide-url.js',
    'js/build-total.js', 'js/armory-builds.js', 'js/favorites.js', 'js/armory-share.js']) {
    vm.runInContext(read(f), ctx, { filename: f });
  }
  const dom = makeDom();
  ctx.document = dom.document;
  ctx.localStorage = storage(store);
  ctx.sessionStorage = storage(session);
  // window's own listeners (beforeunload, pageshow, hashchange).
  ctx.listeners = {};
  ctx.addEventListener = (type, fn) => { (ctx.listeners[type] = ctx.listeners[type] || []).push(fn); };
  // A browser's location.hash: assigning 'x' reads back '#x'.
  ctx.location = { search, pathname: '/' + file, _hash: '',
    get hash() { return this._hash; }, set hash(v) { this._hash = v ? (v[0] === '#' ? v : '#' + v) : ''; } };
  ctx.replaced = [];
  ctx.history = { replaceState(_s, _t, url) { ctx.replaced.push(url); } };
  ctx.confirm = confirm;
  ctx.sb = makeSb();
  const html = read(file);
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes(marker));
  assert.ok(script, `found the inline script in ${file}`);
  vm.runInContext(script, ctx, { filename: `${file} <script>` });
  return { ctx, els: dom.els, store, session, docListeners: dom.listeners };
}

// ── The Armory ─────────────────────────────────────────────────────────────

function armory(opts) {
  const page = loadPage('gunforma-armory.html', 'THE ARMORY', opts);
  const { ctx } = page;
  // A two-product catalog on one platform, the shape loadAll() builds.
  const product = (id, category, name, variants) => ({
    id, slug: id, name, category, brand: 'Maker', platform_ids: [PLAT],
    variants, defaultVariant: variants[0],
  });
  const slide = product('slide-1', 'slide', 'Slide One', [{ id: 'sv1', msrp: 300, color: 'Black' }, { id: 'sv2', msrp: 320, color: 'FDE' }]);
  const trigger = product('trig-1', 'trigger', 'Trigger One', [{ id: 'tv1', msrp: 150, color: 'Black' }]);
  const trigger2 = product('trig-2', 'trigger', 'Trigger Two', [{ id: 'tv2', msrp: 160, color: 'Black' }]);
  ctx.PRODUCTS = [slide, trigger, trigger2];
  ctx.PRODUCTS.forEach((p) => { ctx.PRODUCTS_BY_ID[p.id] = p; });
  ctx.PLATFORMS = [{ id: PLAT, name: 'SIG P365', slug: 'p365' }];
  ctx.PLATFORMS_BY_ID[PLAT] = ctx.PLATFORMS[0];
  // { blank: true }: the page as loadAll() leaves it before openOnLoad() —
  // no pistol picked yet.
  if (!(opts && opts.blank)) ctx.STATE.platform = ctx.PLATFORMS[0];
  ctx.THEMES = [{ key: 'concealed_carry', label: 'Concealed carry', sort_order: 10 }, { key: 'duty', label: 'Duty', sort_order: 40 }];
  return page;
}
const set = (ctx, code) => vm.runInContext(code, ctx);

test('savePlan: a Gunforma guide goes to guides with its theme and switch, never a user_id', () => {
  const { ctx } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; GUIDE_EDITING_LIVE = true;
    STATE.target = 'curated'; STATE.savedId = null; STATE.title = 'Deep carry';
    STATE.curated = { theme: 'duty', newTheme: '', published: false };`);
  const plan = ctx.savePlan([]);
  assert.equal(plan.table, 'guides');
  assert.equal(plan.op, 'insert');
  assert.equal(plan.payload.category, 'duty');
  assert.equal(plan.payload.is_published, false);
  assert.equal(plan.payload.title, 'Deep carry');
  assert.ok('gun_id' in plan.payload, 'gun_id is sent once the column exists');
  assert.ok(!('user_id' in plan.payload), 'guides has no user_id');

  set(ctx, `STATE.savedId = '${GUIDE_ID}';`);
  assert.equal(ctx.savePlan([]).op, 'update', 'an opened Gunforma guide is updated in place');

  set(ctx, `GUIDE_EDITING_LIVE = false;`);
  assert.ok(!('gun_id' in ctx.savePlan([]).payload), 'no gun_id before the migration adds the column');
});

test('savePlan: a community UPDATE never sends user_id, so an admin edit keeps the owner', () => {
  const { ctx } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; STATE.target = 'community'; STATE.savedId = null; STATE.ownerId = null;`);
  let plan = ctx.savePlan([]);
  assert.equal(plan.table, 'gun_guides');
  assert.equal(plan.op, 'insert');
  assert.equal(plan.payload.user_id, JOE.id, 'an insert names the saver');

  set(ctx, `STATE.savedId = '${GUIDE_ID}'; STATE.ownerId = '${JOE.id}';`);
  plan = ctx.savePlan([]);
  assert.equal(plan.op, 'update');
  assert.ok(!('user_id' in plan.payload));
  assert.equal(plan.reinsertOnMiss, true, 'the owner\'s own deleted guide is saved again, theirs');

  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true;`);
  plan = ctx.savePlan([]);
  assert.equal(plan.op, 'update');
  assert.ok(!('user_id' in plan.payload), 'an admin edit does not take the guide over');
  assert.equal(plan.reinsertOnMiss, false, 'someone else\'s guide is never re-made as a copy');
});

test('saveGuide: an update that matches no row on someone else\'s guide adds no copy and says so', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; GUIDE_EDITING_LIVE = true;
    STATE.target = 'community'; STATE.savedId = '${GUIDE_ID}'; STATE.ownerId = '${JOE.id}';
    STATE.picks = { slide: { productId: 'slide-1', variantId: 'sv2' } };`);
  ctx.sb.answer = (call) => (call.op === 'update' ? { data: [], error: null } : undefined);
  await ctx.saveGuide();
  const writes = ctx.sb.calls.map((c) => `${c.op} ${c.table}`);
  assert.deepEqual(writes, ['update gun_guides'], 'one update, no fallback insert');
  assert.match(els.toast.textContent || els['toast-msg'].textContent, /Couldn’t save/);
  assert.equal(ctx.STATE.savedId, GUIDE_ID, 'still pointed at the guide it was editing');
});

test('saveGuide: the owner\'s own guide deleted elsewhere is saved again, as theirs', async () => {
  const { ctx } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; STATE.target = 'community';
    STATE.savedId = '${GUIDE_ID}'; STATE.ownerId = '${JOE.id}';
    STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } };`);
  ctx.sb.answer = (call) => (call.op === 'update' ? { data: [], error: null }
    : call.op === 'insert' ? { data: [{ id: 'eeeeeeee-0000-4000-8000-000000000005' }], error: null } : undefined);
  await ctx.saveGuide();
  assert.deepEqual(ctx.sb.calls.map((c) => c.op), ['update', 'insert']);
  assert.equal(ctx.sb.calls[1].payload.user_id, JOE.id);
});

test('saveGuide: before the migration, a Gunforma guide save sends nothing and says why', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; GUIDE_EDITING_LIVE = false;
    STATE.target = 'curated'; STATE.curated = { theme: 'duty', newTheme: '', published: true };
    STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } };`);
  ctx.sb.answer = () => ({ data: [{ id: GUIDE_ID }], error: null });
  await ctx.saveGuide();
  assert.equal(ctx.sb.calls.length, 0);
  assert.match(els['toast-msg'].textContent, /isn’t switched on yet/);
});

test('saveGuide: a new theme is added first, then the guide carries its key', async () => {
  const { ctx } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; GUIDE_EDITING_LIVE = true;
    STATE.target = 'curated'; STATE.savedId = null; STATE.curated = { theme: NEW_THEME, newTheme: '  Competition   carry ', published: true };
    STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } };`);
  ctx.sb.answer = (call) => {
    if (call.table === 'guide_themes') return { data: [{ key: call.payload.key, label: call.payload.label, sort_order: call.payload.sort_order }], error: null };
    if (call.op === 'insert') return { data: [{ id: GUIDE_ID }], error: null };
  };
  await ctx.saveGuide();
  const [theme, guide] = ctx.sb.calls;
  assert.equal(theme.table, 'guide_themes');
  assert.deepEqual({ key: theme.payload.key, label: theme.payload.label, sort_order: theme.payload.sort_order },
    { key: 'competition_carry', label: 'Competition carry', sort_order: 50 });
  assert.equal(guide.table, 'guides');
  assert.equal(guide.payload.category, 'competition_carry');

  // The same name again reuses the theme instead of inserting a duplicate.
  ctx.sb.calls.length = 0;
  // (Publishing let go of the whole build — pistol included — so the second
  // guide starts from step 1.)
  set(ctx, `STATE.platform = PLATFORMS[0]; STATE.target = 'curated'; STATE.savedId = null;
    STATE.curated = { theme: NEW_THEME, newTheme: 'competition carry', published: true };
    STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } };`);
  await ctx.saveGuide();
  assert.deepEqual(ctx.sb.calls.map((c) => c.table), ['guides']);
});

test('picksFromSnapshot: lists what cannot come back instead of dropping it silently', () => {
  const { ctx } = armory();
  const got = ctx.picksFromSnapshot([
    { refId: 'slide-1', category: 'slides', brand: 'Maker', name: 'Slide One', variantId: 'sv2' },
    { refId: 'trig-1', category: 'trigger', brand: 'Maker', name: 'Trigger One', variantId: 'retired-id' },
    { refId: 'trig-2', category: 'trigger', brand: 'Maker', name: 'Trigger Two' },
    { refId: 'gone', category: 'optic', brand: 'Gone Co', name: 'Old Optic' },
  ], PLAT);
  assert.deepEqual(JSON.parse(JSON.stringify(got.picks)), {
    slide: { productId: 'slide-1', variantId: 'sv2' },        // keyed by the product's category, saved option kept
    trigger: { productId: 'trig-1', variantId: 'tv1' },       // a retired option falls back to the default
  });
  assert.deepEqual(JSON.parse(JSON.stringify(got.dropped)), [
    { name: 'Maker Trigger Two', why: 'one trigger per build' },
    { name: 'Gone Co Old Optic', why: 'not in the catalog for this pistol' },
  ]);
});

// ── Start from a guide (?from=) ────────────────────────────────────────────
// A guide loaded as the START of the reader's own build: parts in, identity
// out. The stub emulates the database's side of the published filter, so a
// passing test also proves the page SENT .eq('is_published', true).
const publishedOnly = (rows) => (call) => {
  if (call.table === 'guides') {
    const asked = call.filters.some(([c, v]) => c === 'is_published' && v === true);
    return { data: asked ? rows.filter((r) => r.is_published === true && call.filters.some(([c, v]) => c === 'id' && v === r.id)) : [], error: null };
  }
  if (call.table === 'gun_guides') return { data: [], error: null };
};

test('openFromGuide: a published guide starts a NEW build — parts in, identity out', async () => {
  const { ctx } = armory();
  // A slide without a spec row is reconciled away (availableFor), so the
  // fixture carries one, as every catalog slide does.
  set(ctx, `SPEC.slide['slide-1'] = { product_id: 'slide-1', barrel_length_in: 3.7 };`);
  const row = { id: GUIDE_ID, title: 'Sig P365 Concealed Carry', category: 'concealed_carry', is_published: true,
    platform_id: PLAT, parts_snapshot: [
      { refId: 'slide-1', category: 'slide', brand: 'Maker', name: 'Slide One', variantId: 'sv2' },
      { refId: 'gone', category: 'optic', brand: 'Gone Co', name: 'Old Optic' },
    ] };
  ctx.sb.answer = publishedOnly([row]);
  await ctx.openFromGuide(GUIDE_ID);
  assert.equal(ctx.STATE.savedId, null, 'never adopts the guide as the save target');
  assert.equal(ctx.STATE.draftOf, null);
  assert.equal(ctx.STATE.ownerId, null);
  assert.equal(ctx.STATE.target, 'community', 'never curated — the save can’t reach guides');
  assert.equal(ctx.STATE.title, '', 'the title is the reader’s to type');
  assert.equal(ctx.STATE.startedFrom, 'Sig P365 Concealed Carry', 'the guide’s name is only the placeholder');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.STATE.picks)),
    { slide: { productId: 'slide-1', variantId: 'sv2' } }, 'the saved option comes over');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.STATE.dropped)),
    [{ name: 'Gone Co Old Optic', why: 'not in the catalog for this pistol' }],
    'what cannot come back is listed, never silently dropped');

  // The save after loading a guide is an INSERT to gun_guides, the reader's own.
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)};`);
  const plan = ctx.savePlan([]);
  assert.equal(plan.table, 'gun_guides');
  assert.equal(plan.op, 'insert');
  assert.equal(plan.payload.user_id, JOE.id);
});

test('openFromGuide: an unpublished guide is refused — a draft is never a template', async () => {
  const { ctx, els } = armory();
  const row = { id: GUIDE_ID, title: 'WIP draft', category: 'duty', is_published: false, platform_id: PLAT,
    parts_snapshot: [{ refId: 'trig-1', category: 'trigger', brand: 'Maker', name: 'Trigger One' }] };
  ctx.sb.answer = publishedOnly([row]);
  await ctx.openFromGuide(GUIDE_ID);
  assert.equal(Object.keys(ctx.STATE.picks).length, 0, 'the builder stays empty');
  assert.equal(ctx.STATE.savedId, null);
  assert.equal(ctx.STATE.startedFrom, '');
  assert.match(els['toast-msg'].textContent, /isn’t available/);
});

test('openFromGuide: declining the replace prompt leaves the build and an open guide\'s stored changes untouched', async () => {
  const { ctx, store } = armory({ confirm: () => false });
  // An open saved build's unsaved changes — the one kind of draft still kept.
  set(ctx, `STATE.gun = null; STATE.title = 'Mine'; STATE.savedId = '${DRAFT_ID}'; STATE.ownerId = '${JOE.id}';
    STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } }; persistDraft();`);
  const stored = store['gf-armory-picks-v1'];
  assert.ok(stored, 'an open saved build\'s draft is stored');
  const row = { id: GUIDE_ID, title: 'Sig P365 Concealed Carry', category: 'concealed_carry', is_published: true,
    platform_id: PLAT, parts_snapshot: [{ refId: 'slide-1', category: 'slide', brand: 'Maker', name: 'Slide One' }] };
  ctx.sb.answer = publishedOnly([row]);
  await ctx.openFromGuide(GUIDE_ID);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.STATE.picks)),
    { trigger: { productId: 'trig-1', variantId: 'tv1' } }, 'the picks are byte-identical');
  assert.equal(ctx.STATE.title, 'Mine');
  assert.equal(ctx.STATE.savedId, DRAFT_ID);
  assert.equal(ctx.STATE.startedFrom, '');
  assert.equal(store['gf-armory-picks-v1'], stored);
});

test('startFromGuide: the card does what ?from= does, and never adopts an identity', () => {
  const { ctx } = armory();
  set(ctx, `START_GUIDES = [{ id: '${GUIDE_ID}', title: 'Sig P365 Duty', category: 'duty', is_published: true,
    platform_id: '${PLAT}', parts_snapshot: [{ refId: 'trig-1', category: 'trigger', brand: 'Maker', name: 'Trigger One' }] }];`);
  ctx.startFromGuide(GUIDE_ID);
  assert.equal(ctx.STATE.savedId, null);
  assert.equal(ctx.STATE.draftOf, null);
  assert.equal(ctx.STATE.target, 'community');
  assert.equal(ctx.STATE.title, '');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.STATE.picks)), { trigger: { productId: 'trig-1', variantId: 'tv1' } });
});

test('openForEdit: a Gunforma guide opens only for an admin, and adopts its identity', async () => {
  const row = { id: GUIDE_ID, title: 'Sig P365 Duty', category: 'duty', is_published: false, platform_id: PLAT,
    parts_snapshot: [{ refId: 'trig-1', category: 'trigger', brand: 'Maker', name: 'Trigger One' }] };

  const reader = armory();
  set(reader.ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; IS_ADMIN = false;`);
  reader.ctx.sb.answer = (call) => (call.table === 'guides' ? { data: [row], error: null } : undefined);
  await reader.ctx.openForEdit('curated', GUIDE_ID);
  assert.equal(reader.ctx.STATE.savedId, null, 'a reader is not put into edit mode');
  assert.match(reader.els['toast-msg'].textContent, /Only admins/);

  const admin = armory();
  set(admin.ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; GUIDE_EDITING_LIVE = true;`);
  admin.ctx.sb.answer = (call) => (call.table === 'guides' ? { data: [row], error: null } : undefined);
  await admin.ctx.openForEdit('curated', GUIDE_ID);
  const s = admin.ctx.STATE;
  assert.equal(s.target, 'curated');
  assert.equal(s.savedId, GUIDE_ID);
  assert.equal(s.title, 'Sig P365 Duty');
  assert.deepEqual(JSON.parse(JSON.stringify(s.curated)), { theme: 'duty', newTheme: '', published: false });
  assert.deepEqual(Object.keys(s.picks), ['trigger']);
  assert.equal(admin.ctx.savePlan([]).op, 'update');
});

test('?edit= on load: an old new-build draft is dropped, never asked about — the guide opens', async () => {
  const store = { 'gf-armory-picks-v1': JSON.stringify({ platformId: PLAT, gunId: null, title: 'My WIP',
    picks: { trigger: { productId: 'trig-1', variantId: 'tv1' } }, target: 'community', savedId: null }) };
  let asked = 0;
  const { ctx } = armory({ blank: true, store, search: `?edit=curated:${GUIDE_ID}`, confirm: () => { asked++; return false; } });
  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true;`);
  ctx.sb.answer = (call) => (call.table === 'guides'
    ? { data: [{ id: GUIDE_ID, title: 'Duty', category: 'duty', is_published: false, platform_id: PLAT,
      parts_snapshot: [{ refId: 'slide-1', category: 'slide', brand: 'Maker', name: 'Slide One' }] }], error: null } : undefined);
  await ctx.openOnLoad();
  assert.equal(asked, 0, 'nothing on screen, nothing to replace');
  assert.equal(ctx.STATE.title, 'Duty');
  assert.equal(ctx.STATE.savedId, GUIDE_ID);
});

test('startNewBuild clears every part of the identity', () => {
  const { ctx } = armory();
  set(ctx, `STATE.target = 'curated'; STATE.savedId = '${GUIDE_ID}'; STATE.ownerId = 'x'; STATE.title = 'T';
    STATE.dropped = [{ name: 'a', why: 'b' }]; STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } };`);
  ctx.startNewBuild();
  const s = ctx.STATE;
  assert.deepEqual([s.target, s.savedId, s.ownerId, s.title, s.dropped.length, Object.keys(s.picks).length],
    ['community', null, null, '', 0, 0]);
});

// ── Drafts and published (Alex, 2026-11-01) ──────────────────────────────

const LIVE_ROW = { id: GUIDE_ID, title: 'Sig P365 Concealed Carry', category: 'concealed_carry', is_published: true, platform_id: PLAT,
  parts_snapshot: [{ refId: 'trig-1', category: 'trigger', brand: 'Maker', name: 'Trigger One' }] };
const DRAFT_ID = '99999999-0000-4000-8000-000000000009';

// ── The build in progress carries over; edit mode never does (2026-11-10) ──

const WIP = { platformId: PLAT, gunId: null, title: 'My WIP',
  picks: { trigger: { productId: 'trig-1', variantId: 'tv1' } }, target: 'community', savedId: null };
const isBlank = (ctx) => {
  const s = ctx.STATE;
  assert.equal(s.platform, null, 'no pistol picked');
  assert.deepEqual(Object.keys(s.picks), [], 'no parts');
  assert.equal(s.title, '', 'no title');
  assert.equal(s.savedId, null, 'not in edit mode');
  assert.equal(s.target, 'community');
};

test('a plain visit restores the build in progress (BUILD_KEY) — and never an identity, whatever wrote the store', async () => {
  // The build in progress, the new key: restored on every plain visit.
  const wip = armory({ blank: true, store: { 'gf-armory-build-v2': JSON.stringify({ ...WIP, gunMode: 'fcu' }) } });
  set(wip.ctx, `CURRENT_USER = ${JSON.stringify(JOE)};`);
  await wip.ctx.openOnLoad();
  assert.equal(wip.ctx.STATE.title, 'My WIP', 'the ship doc: it carries over between visits');
  assert.deepEqual(JSON.parse(JSON.stringify(wip.ctx.STATE.picks)), { trigger: { productId: 'trig-1', variantId: 'tv1' } });
  assert.equal(wip.ctx.STATE.gunMode, 'fcu');
  assert.equal(wip.ctx.STATE.savedId, null, 'still a new build');

  // A v2 blob that somehow carries an identity is never restored from here:
  // the identity is adopted only through ?edit=.
  const forged = armory({ blank: true, store: { 'gf-armory-build-v2': JSON.stringify({ ...WIP, savedId: GUIDE_ID }) } });
  set(forged.ctx, `CURRENT_USER = ${JSON.stringify(JOE)};`);
  await forged.ctx.openOnLoad();
  isBlank(forged.ctx);

  // An OLD v1 new-build blob (pre-rebuild) is dropped, never restored.
  const old = armory({ blank: true, store: { 'gf-armory-picks-v1': JSON.stringify(WIP) } });
  set(old.ctx, `CURRENT_USER = ${JSON.stringify(JOE)};`);
  await old.ctx.openOnLoad();
  isBlank(old.ctx);
  assert.equal(old.store['gf-armory-picks-v1'], undefined, 'and dropped, so nobody sees it once');

  // What an admin's browser held after editing Concealed Carry: a plain
  // visit never lands in edit mode (the "Build yours" bug stays fixed).
  const edit = JSON.stringify({ platformId: PLAT, title: 'Sig P365 Concealed Carry',
    picks: { trigger: { productId: 'trig-1', variantId: 'tv1' } }, target: 'curated', savedId: GUIDE_ID,
    curated: { theme: 'concealed_carry', newTheme: '', published: false } });
  const admin = armory({ blank: true, store: { 'gf-armory-picks-v1': edit } });
  set(admin.ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true;`);
  await admin.ctx.openOnLoad();
  isBlank(admin.ctx);
  assert.equal(admin.store['gf-armory-picks-v1'], edit, 'kept for that guide\'s ?edit=, and only there');
  assert.equal(admin.ctx.sb.calls.length, 0);
});

test('the build in progress is written to BUILD_KEY as it changes, and the sign-in round trip loses nothing', async () => {
  // Signed out, picks made, Save → "kept for when you're back" + Sign in link.
  const before = armory();
  set(before.ctx, `CURRENT_USER = null; STATE.gunMode = 'fcu'; STATE.title = 'My WIP';
    STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } }; renderAll();`);
  assert.ok(before.store['gf-armory-build-v2'], 'every change persists the build');
  assert.equal(before.store['gf-armory-picks-v1'], undefined, 'and never the edit-draft key');
  await before.ctx.saveGuide();
  assert.match(before.els['toast-link-wrap'].innerHTML, /href="gunforma-signin\.html[^"]*">Sign in</);
  assert.equal(before.ctx.sb.calls.length, 0);

  // The next load — back from sign-in, or any other visit: the build is there.
  const back = armory({ blank: true, store: before.store });
  set(back.ctx, `CURRENT_USER = ${JSON.stringify(JOE)};`);
  await back.ctx.openOnLoad();
  assert.equal(back.ctx.STATE.title, 'My WIP');
  assert.deepEqual(JSON.parse(JSON.stringify(back.ctx.STATE.picks)), { trigger: { productId: 'trig-1', variantId: 'tv1' } });
  assert.equal(back.ctx.STATE.savedId, null, 'still a new build: no identity comes with it');

  // Opening a saved guide replaces it — and moves the store to the edit key.
  back.ctx.sb.answer = (call) => (call.table === 'gun_guides' ? { data: [{ id: DRAFT_ID, title: 'Joe carry', user_id: JOE.id, platform_id: PLAT,
    parts_snapshot: [{ refId: 'trig-2', category: 'trigger', brand: 'Maker', name: 'Trigger Two' }] }], error: null } : undefined);
  await back.ctx.openForEdit('community', DRAFT_ID);
  assert.equal(back.ctx.STATE.savedId, DRAFT_ID);
  assert.ok(back.store['gf-armory-picks-v1'], 'the open guide\'s changes live under the edit key');
  assert.equal(back.store['gf-armory-build-v2'], undefined, 'the replaced build does not linger to resurrect');
});

test('?from= loads the guide as a new build, and it carries over to the next visit like any build in progress', async () => {
  const row = { id: GUIDE_ID, title: 'Sig P365 Duty', category: 'duty', is_published: true, platform_id: PLAT,
    parts_snapshot: [{ refId: 'trig-1', category: 'trigger', brand: 'Maker', name: 'Trigger One' }] };
  const first = armory({ blank: true, search: `?from=${GUIDE_ID}` });
  first.ctx.sb.answer = publishedOnly([row]);
  await first.ctx.openOnLoad();
  assert.deepEqual(Object.keys(first.ctx.STATE.picks), ['trigger'], '?from= loads the guide');
  assert.equal(first.ctx.STATE.savedId, null);
  assert.equal(first.ctx.replaced.at(-1), '/gunforma-armory.html', 'and clears the param');

  const second = armory({ blank: true, store: first.store, session: first.session });
  await second.ctx.openOnLoad();
  assert.deepEqual(Object.keys(second.ctx.STATE.picks), ['trigger'], 'the reader\'s build in progress persists');
  assert.equal(second.ctx.STATE.savedId, null, 'and still has no identity');
});

test('?add= goes into the build in progress; without one it waits for the model step', async () => {
  const ADDED = { id: '11111111-0000-4000-8000-000000000011', slug: 's2', name: 'Slide Two', category: 'slide', brand: 'Maker',
    platform_ids: [PLAT], variants: [{ id: 'sv9', msrp: 300 }], defaultVariant: { id: 'sv9', msrp: 300 } };
  // A build in progress: the part goes straight in.
  const going = armory({ blank: true, search: '?add=11111111-0000-4000-8000-000000000011',
    store: { 'gf-armory-build-v2': JSON.stringify({ ...WIP, gunMode: 'fcu' }) } });
  going.ctx.PRODUCTS.push(ADDED);
  going.ctx.PRODUCTS_BY_ID[ADDED.id] = ADDED;
  set(going.ctx, `SPEC.slide['11111111-0000-4000-8000-000000000011'] = { barrel_length_in: 3.7 };`);
  await going.ctx.openOnLoad();
  assert.equal(going.ctx.STATE.picks.slide.productId, '11111111-0000-4000-8000-000000000011');
  assert.deepEqual(Object.keys(going.ctx.STATE.picks).sort(), ['slide', 'trigger'], 'added beside what was there');
  assert.equal(going.ctx.replaced.at(-1), '/gunforma-armory.html', 'the param is cleared: a reload adds nothing twice');

  // No build yet: held as pending, the model step asked first.
  const fresh = armory({ blank: true, search: '?add=11111111-0000-4000-8000-000000000011' });
  fresh.ctx.PRODUCTS.push(ADDED);
  fresh.ctx.PRODUCTS_BY_ID[ADDED.id] = ADDED;
  await fresh.ctx.openOnLoad();
  assert.equal(fresh.ctx.STATE.pending.productId, '11111111-0000-4000-8000-000000000011');
  assert.deepEqual(Object.keys(fresh.ctx.STATE.picks), [], 'nothing added before the question is answered');
  assert.equal(fresh.ctx.STATE.platform.id, PLAT, 'the pistol it fits is picked for the model step');
});

test('?edit= still opens its guide, and a reload of it keeps the unsaved changes', async () => {
  const row = { id: DRAFT_ID, title: 'Joe carry', user_id: JOE.id, platform_id: PLAT,
    parts_snapshot: [{ refId: 'trig-1', category: 'trigger', brand: 'Maker', name: 'Trigger One' }] };
  const answer = (call) => (call.table === 'gun_guides' ? { data: [row], error: null } : undefined);
  const first = armory({ blank: true, search: `?edit=community:${DRAFT_ID}` });
  set(first.ctx, `CURRENT_USER = ${JSON.stringify(JOE)};`);
  first.ctx.sb.answer = answer;
  await first.ctx.openOnLoad();
  assert.equal(first.ctx.STATE.savedId, DRAFT_ID);
  assert.equal(first.ctx.STATE.title, 'Joe carry');
  assert.equal(first.ctx.hasUnsavedPicks(), false, 'opened as saved');
  set(first.ctx, `STATE.title = 'Joe carry v2'; persistDraft();`);
  assert.equal(first.ctx.hasUnsavedPicks(), true);

  const reload = armory({ blank: true, store: first.store, search: `?edit=community:${DRAFT_ID}`, confirm: () => assert.fail('no prompt for its own changes') });
  set(reload.ctx, `CURRENT_USER = ${JSON.stringify(JOE)};`);
  reload.ctx.sb.answer = answer;
  await reload.ctx.openOnLoad();
  assert.equal(reload.ctx.STATE.title, 'Joe carry v2', 'the unsaved change survived');
  assert.equal(reload.ctx.STATE.savedId, DRAFT_ID);
  assert.equal(reload.ctx.hasUnsavedPicks(), true, 'and is still unsaved');
});

test('no "Leave site?" prompt, because nothing is lost: the build persists through every reload', async () => {
  const { ctx } = armory();
  assert.equal((ctx.listeners.beforeunload || []).length, 0, 'the beforeunload prompt is gone with the resume stash');
  set(ctx, `STATE.gunMode = 'fcu'; STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } }; persistDraft();`);
  // (The persistence itself is pinned in the BUILD_KEY tests above.)
  assert.equal(ctx.hasUnsavedPicks(), true, 'hasUnsavedPicks still tracks the saved signature');
});

// ── Share / Save: the two buttons (2026-11-11) ─────────────────────────────
// Share gets a link with no account and opens the panel HERE; Save puts the
// build in the account. Every rule below renders fine broken: a Share that
// quietly redirects, a Save that writes an anonymous row, a claim skipped so
// the update matches nothing and copies the build, a rate-limit error shown
// raw, a panel whose export is a second copy of the Reddit format.

const ONE_PICK = `STATE.gunMode = 'fcu'; STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } };`;

test('Share, signed out: the anonymous RPC, then the panel — link, export tabs, "Don\'t lose it" — and no redirect', async () => {
  const { ctx, els, store } = armory();
  set(ctx, `CURRENT_USER = null; SHARE_LIVE = true; STATE.title = 'My WIP'; ${ONE_PICK}`);
  ctx.sb.answer = (call) => (call.op === 'rpc' && call.table === 'create_armory_build'
    ? { data: { id: DRAFT_ID, share_id: 'abc123', edit_token: 'tok-1' }, error: null } : undefined);
  await ctx.shareFlow();
  assert.deepEqual(ctx.sb.calls.map((c) => `${c.op} ${c.table}`), ['rpc create_armory_build']);
  assert.equal(ctx.location.href, undefined, 'the panel is the landing — no redirect to /l/');
  const panel = els['share-modal'].innerHTML;
  assert.match(panel, /value="https:\/\/gunforma\.com\/l\/abc123"/, 'the link, ready to copy');
  assert.match(panel, /Copy for Reddit/);
  assert.match(panel, /Plain text/);
  assert.match(panel, /Don’t lose it\. <\/b>|Don’t lose it\./, 'the unsaved box');
  assert.match(panel, /id="share-save"/, 'with its Save button');
  assert.match(panel, /href="https:\/\/gunforma\.com\/l\/abc123">Open the share page ›/);
  assert.equal(JSON.parse(store['gf-armory-edit-tokens'])[DRAFT_ID], 'tok-1', 'the token came back once and was kept');
  assert.equal(ctx.STATE.savedId, DRAFT_ID);
  assert.match(ctx.replaced.at(-1) || '', /edit=community%3A|edit=community:/, 'a reload keeps the build through ?edit=');
});

test('Share, rate-limited: the friendly hold pointing at sign-in, never the raw error, never a panel', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = null; SHARE_LIVE = true; ${ONE_PICK}`);
  ctx.sb.answer = (call) => (call.op === 'rpc'
    ? { data: null, error: { message: 'too many builds saved from this connection today — sign in to keep saving' } } : undefined);
  await ctx.shareFlow();
  assert.equal(els['toast-msg'].textContent, 'Sharing is busy right now. Sign in to save your build.');
  assert.match(els['toast-link-wrap'].innerHTML, /gunforma-signin\.html\?next=gunforma-armory\.html/);
  assert.equal((els['share-modal'] || { innerHTML: '' }).innerHTML, '', 'no panel over a failed save');
  // The daily cap reads the same way.
  set(ctx, `STATE.savedId = null;`);
  ctx.sb.answer = (call) => (call.op === 'rpc'
    ? { data: null, error: { message: 'anonymous saving is briefly paused — sign in to save your build' } } : undefined);
  await ctx.shareFlow();
  assert.equal(els['toast-msg'].textContent, 'Sharing is busy right now. Sign in to save your build.');
});

test('Share before the migration falls back to the sign-in prompt, and sends nothing', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = null; ${ONE_PICK}`);
  await ctx.shareFlow();
  assert.equal(ctx.sb.calls.length, 0, 'no RPC that does not exist yet');
  assert.match(els['toast-link-wrap'].innerHTML, /gunforma-signin\.html/);
  assert.equal((els['share-modal'] || { innerHTML: '' }).innerHTML, '');
});

test('Save, signed out: the sign-in modal — nothing written, the picks held, the round trip finishing the save', () => {
  const { ctx, els, store, session } = armory();
  set(ctx, `CURRENT_USER = null; SHARE_LIVE = true; ${ONE_PICK}`);
  ctx.saveFlow();
  assert.equal(ctx.sb.calls.length, 0, 'Save signed out writes nothing — not even an anonymous row');
  const modal = els['auth-modal'].innerHTML;
  assert.match(modal, /Save your build/);
  assert.match(modal, /My builds on any device, and your picks stay right here while you sign in/);
  assert.match(modal, /gunforma-signup\.html\?next=gunforma-armory\.html/);
  assert.match(modal, /gunforma-signin\.html\?next=gunforma-armory\.html/);
  assert.ok(store['gf-armory-build-v2'], 'the build is held for the round trip');
  els['auth-new'].onclick();
  assert.equal(session['gf-armory-save-v1'], '1', 'the next signed-in load finishes the save');
});

test('Save, signed in, on an anonymous build this browser created: claim first, then the owner update — same link', async () => {
  const { ctx, els, store } = armory({ store: { 'gf-armory-edit-tokens': JSON.stringify({ [DRAFT_ID]: 'tok-1' }) } });
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; SHARE_LIVE = true; STATE.target = 'community';
    STATE.savedId = '${DRAFT_ID}'; STATE.ownerId = null; STATE.shareId = 'abc123'; ${ONE_PICK}`);
  ctx.sb.answer = (call) => {
    if (call.op === 'rpc' && call.table === 'claim_armory_build') return { data: { id: DRAFT_ID, share_id: 'abc123' }, error: null };
    if (call.op === 'update' && call.table === 'gun_guides') return { data: [{ id: DRAFT_ID }], error: null };
    return undefined;
  };
  await ctx.saveFlow();
  assert.deepEqual(ctx.sb.calls.map((c) => `${c.op} ${c.table}`), ['rpc claim_armory_build', 'update gun_guides'],
    'never a direct UPDATE on the unowned row, never update_armory_build for an account');
  assert.equal(ctx.sb.calls[0].payload.p_edit_token, 'tok-1');
  assert.ok(!('user_id' in ctx.sb.calls[1].payload), 'the claim moved ownership; the update never writes it');
  assert.equal(ctx.STATE.ownerId, JOE.id);
  assert.equal(JSON.parse(store['gf-armory-edit-tokens'])[DRAFT_ID], undefined, 'the token is spent');
  assert.equal(els['toast-msg'].textContent, 'Saved to your account. Find it under My builds.');
  assert.equal(els['btn-save'].textContent, 'Saved to My builds ✓', 'saved and clean');
});

test('Share, signed in: saves to the account too — never a link that isn\'t in My builds — then the panel', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; SHARE_LIVE = true; STATE.target = 'community';
    STATE.savedId = null; STATE.ownerId = null; ${ONE_PICK}`);
  ctx.sb.answer = (call) => (call.op === 'insert' && call.table === 'gun_guides'
    ? { data: [{ id: DRAFT_ID, share_id: 'abc123' }], error: null } : undefined);
  await ctx.shareFlow();
  assert.deepEqual(ctx.sb.calls.map((c) => `${c.op} ${c.table}`), ['insert gun_guides'], 'an account save, not the anonymous RPC');
  assert.equal(ctx.sb.calls[0].payload.user_id, JOE.id, 'the row is the account\'s');
  const panel = els['share-modal'].innerHTML;
  assert.match(panel, /\/l\/abc123/);
  assert.match(panel, /Saved to your account under My builds\./);
  assert.doesNotMatch(panel, /Don’t lose it/, 'no nudge for a build already in the account');
});

test('the panel\'s export rides ArmoryShare — the one copy of the Reddit format — lowest price by default', async () => {
  const { ctx } = armory();
  set(ctx, `CURRENT_USER = null; SHARE_LIVE = true; STATE.shareId = 'abc123'; STATE.title = 'My WIP';
    affiliate = { getFor: function () { return null; }, loadFor: function () { return Promise.resolve(); } }; ${ONE_PICK}`);
  const info = await ctx.shareExportInfo();
  assert.equal(info.shareId, 'abc123');
  assert.equal(info.gunName, 'SIG P365 FCU');
  assert.equal(info.rows.length, 1);
  assert.equal(info.rows[0].catLabel, 'Trigger');
  assert.equal(info.rows[0].price, 150, 'no retailer data loaded: MSRP, labelled MSRP');
  assert.equal(info.rows[0].shop, null);
  const text = ctx.ArmoryShare.exportText('reddit', info);
  assert.match(text, /\[Gunforma Part List\]\(https:\/\/gunforma\.com\/l\/abc123\)/);
  assert.match(text, /\$150 MSRP/);
});

test('the split: a Gunforma guide draft keeps the one-button save — Share and its note are hidden', () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; STATE.target = 'curated';
    STATE.curated = { theme: 'duty', newTheme: '', published: false }; ${ONE_PICK}`);
  ctx.renderSidebar();
  assert.equal(els['btn-share'].hidden, true);
  assert.equal(els['save-note'].hidden, true);
  assert.equal(els['btn-save'].textContent, 'Save as a draft →');
  assert.equal(els['btn-save'].className, 'btn-block primary', 'the one button keeps the primary style');
});

// The edit token is the ownership and it lives in localStorage only. The
// address bar reads ?edit=community:<id> right after a Share, so that URL
// is what gets pasted by mistake — whoever opens it without the token
// lands on the /l/ page, never in the editor and never near a write.
test('the edit token lives in localStorage only — never in ?edit=, a toast link, or the panel', async () => {
  const { ctx, els, store } = armory();
  set(ctx, `CURRENT_USER = null; SHARE_LIVE = true; STATE.title = 'My WIP'; ${ONE_PICK}`);
  ctx.sb.answer = (call) => (call.op === 'rpc' && call.table === 'create_armory_build'
    ? { data: { id: DRAFT_ID, share_id: 'abc123', edit_token: 'tok5ecre7' }, error: null } : undefined);
  await ctx.shareFlow();
  assert.equal(JSON.parse(store['gf-armory-edit-tokens'])[DRAFT_ID], 'tok5ecre7', 'kept, in this browser\'s store');
  const everywhereElse = ctx.replaced
    .concat([ctx.location.href || ''], Object.values(els).map((e) => e.innerHTML + ' ' + e.textContent))
    .join(' ');
  assert.match(everywhereElse, /edit=community:/, 'the URL names the row');
  assert.doesNotMatch(everywhereElse, /tok5ecre7/, 'and nothing but the store carries the token');
});

test('?edit= of an anonymous build without its token: the /l/ page, never the editor — signed out or in', async () => {
  const anonRow = { id: DRAFT_ID, user_id: null, share_id: 'abc123', title: 'Joe carry',
    platform_id: PLAT, parts_snapshot: [] };
  for (const user of [null, JOE]) {
    const { ctx } = armory({ blank: true });
    set(ctx, `CURRENT_USER = ${JSON.stringify(user)}; SHARE_LIVE = true;`);
    ctx.sb.answer = (call) => (call.table === 'gun_guides' && call.op === 'select'
      ? { data: [anonRow], error: null } : undefined);
    await ctx.openForEdit('community', DRAFT_ID);
    assert.equal(ctx.location.href, '/l/abc123', 'the share page is the landing');
    assert.equal(ctx.STATE.savedId, null, 'the identity is never adopted');
    assert.deepEqual(ctx.sb.calls, [], 'and nothing is written');
  }
});

test('?edit= of someone else\'s account build, signed in: the /l/ page, not a dead toast', async () => {
  const { ctx } = armory({ blank: true });
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; SHARE_LIVE = true;`);
  ctx.sb.answer = (call) => (call.table === 'gun_guides' && call.op === 'select'
    ? { data: [{ id: DRAFT_ID, user_id: 'somebody-else', share_id: 'abc123', title: 'Carry',
        platform_id: PLAT, parts_snapshot: [] }], error: null } : undefined);
  await ctx.openForEdit('community', DRAFT_ID);
  assert.equal(ctx.location.href, '/l/abc123');
  assert.equal(ctx.STATE.savedId, null);
  assert.deepEqual(ctx.sb.calls, []);
});

test('?edit= without rights, pre-migration (no share_id): today\'s toasts stand, and nothing opens', async () => {
  // Signed out on an OWNED build: its owner may just be signed out here.
  const out = armory({ blank: true });
  set(out.ctx, `CURRENT_USER = null;`);
  out.ctx.sb.answer = (call) => (call.table === 'gun_guides' && call.op === 'select'
    ? { data: [{ id: DRAFT_ID, user_id: JOE.id, title: 'Carry', platform_id: PLAT, parts_snapshot: [] }], error: null } : undefined);
  await out.ctx.openForEdit('community', DRAFT_ID);
  assert.equal(out.ctx.location.href, undefined, 'no /l/ to go to');
  assert.match(out.els['toast-link-wrap'].innerHTML, /gunforma-signin\.html\?next=/);
  assert.equal(out.ctx.STATE.savedId, null);
  // Signed in on someone else's build.
  const inn = armory({ blank: true });
  set(inn.ctx, `CURRENT_USER = ${JSON.stringify(JOE)};`);
  inn.ctx.sb.answer = (call) => (call.table === 'gun_guides' && call.op === 'select'
    ? { data: [{ id: DRAFT_ID, user_id: 'somebody-else', title: 'Carry', platform_id: PLAT, parts_snapshot: [] }], error: null } : undefined);
  await inn.ctx.openForEdit('community', DRAFT_ID);
  assert.equal(inn.ctx.location.href, undefined);
  assert.equal(inn.els['toast-msg'].textContent, 'Only this build’s owner can edit it.');
  assert.deepEqual(inn.ctx.sb.calls, []);
});

test('Edit on a PUBLISHED Gunforma guide opens a new draft of it, never the live row', async () => {
  const { ctx } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; GUIDE_EDITING_LIVE = true; DRAFT_OF_LIVE = true;`);
  ctx.sb.answer = (call) => {
    if (call.table !== 'guides') return undefined;
    if (call.filters.some(([c]) => c === 'draft_of')) return { data: [], error: null };   // no draft yet
    return { data: [LIVE_ROW], error: null };
  };
  await ctx.openForEdit('curated', GUIDE_ID);
  const s = ctx.STATE;
  assert.equal(s.savedId, null, 'nothing saved yet — the save will INSERT a draft');
  assert.equal(s.draftOf, GUIDE_ID);
  assert.equal(s.curated.published, false, 'a draft starts unpublished');
  assert.deepEqual(Object.keys(s.picks), ['trigger'], 'with the live guide\'s parts');
  const plan = ctx.savePlan([]);
  assert.equal(plan.op, 'insert');
  assert.equal(plan.payload.is_published, false);
  assert.equal(plan.payload.draft_of, GUIDE_ID);

  set(ctx, `DRAFT_OF_LIVE = false;`);
  assert.ok(!('draft_of' in ctx.savePlan([]).payload), 'no draft_of before the migration adds the column');
});

test('Edit on a published guide reopens the draft already saved for it', async () => {
  const { ctx } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; GUIDE_EDITING_LIVE = true; DRAFT_OF_LIVE = true;`);
  const draftRow = { ...LIVE_ROW, id: DRAFT_ID, is_published: false, draft_of: GUIDE_ID, title: 'CC v2' };
  ctx.sb.answer = (call) => {
    if (call.table !== 'guides') return undefined;
    if (call.filters.some(([c]) => c === 'draft_of')) return { data: [draftRow], error: null };
    return { data: [LIVE_ROW], error: null };
  };
  await ctx.openForEdit('curated', GUIDE_ID);
  assert.equal(ctx.STATE.savedId, DRAFT_ID);
  assert.equal(ctx.STATE.draftOf, GUIDE_ID);
  assert.equal(ctx.STATE.title, 'CC v2');
});

test('saving a draft only ever updates an unpublished row', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; GUIDE_EDITING_LIVE = true;
    STATE.target = 'curated'; STATE.savedId = '${GUIDE_ID}';
    STATE.curated = { theme: 'duty', newTheme: '', published: false };
    STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } };`);
  // The row turned out to be live (stale identity): the filter matches nothing.
  ctx.sb.answer = (call) => (call.op === 'update' ? { data: [], error: null } : undefined);
  await ctx.saveGuide();
  const [upd] = ctx.sb.calls;
  assert.deepEqual(upd.filters, [['id', GUIDE_ID], ['is_published', false]]);
  assert.equal(ctx.sb.calls.length, 1, 'no fallback insert');
  assert.match(els['toast-msg'].textContent, /published or deleted/);
});

test('publishing a draft of a live guide updates the live row, deletes the draft, and lets go', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; GUIDE_EDITING_LIVE = true; DRAFT_OF_LIVE = true;
    STATE.target = 'curated'; STATE.savedId = '${DRAFT_ID}'; STATE.draftOf = '${GUIDE_ID}'; STATE.title = 'CC v2';
    STATE.curated = { theme: 'concealed_carry', newTheme: '', published: true };
    STATE.picks = { trigger: { productId: 'trig-2', variantId: 'tv2' } };`);
  ctx.sb.answer = (call) => (call.op === 'update' ? { data: [{ id: GUIDE_ID }], error: null }
    : call.op === 'delete' ? { data: [{ id: DRAFT_ID }], error: null } : undefined);
  await ctx.saveGuide();
  const [upd, del] = ctx.sb.calls;
  assert.equal(upd.op, 'update');
  assert.deepEqual(upd.filters, [['id', GUIDE_ID]], 'the LIVE row takes the draft\'s contents');
  assert.equal(upd.payload.is_published, true);
  assert.equal(upd.payload.title, 'CC v2');
  assert.ok(!('draft_of' in upd.payload));
  assert.equal(del.op, 'delete');
  assert.deepEqual(del.filters, [['id', DRAFT_ID], ['is_published', false]]);
  const s = ctx.STATE;
  assert.deepEqual([s.savedId, s.draftOf, s.target, Object.keys(s.picks).length], [null, null, 'community', 0],
    'published is locked: the builder starts fresh');
  assert.match(els['toast-msg'].textContent, /Published/);
});

// ── My builds and Saved parts (2026-11-02) ────────────────────────────────
// The reader's own Armory builds and saved parts, as the Armory's second and
// third tabs. Every rule here renders a perfectly normal tab when broken: another reader's
// rows listed as yours, Open landing in a Gunforma guide, a part that does
// not fit added anyway, a saved build quietly re-pointed, a write to
// part_favorites from a page that only reads it, a refused delete reported
// as done.

const JOES_BUILD = { id: 'abcdabcd-0000-4000-8000-00000000000b', user_id: JOE.id, title: 'Joe carry', platform_id: PLAT,
  gun_id: null, is_removed: false, created_at: '2026-11-01T00:00:00Z', platforms: { name: 'SIG P365' },
  parts_snapshot: [{ refId: 'trig-1', category: 'trigger', brand: 'Maker', name: 'Trigger One', variantId: 'tv1', msrp: 150 }] };

// Records every read (table + filters) the panel sends; answers the two.
function myArmoryReads(ctx, { builds = [JOES_BUILD], favs = [] } = {}) {
  const reads = [];
  ctx.sb.answer = (call) => {
    if (call.op !== 'select') return undefined;
    reads.push({ table: call.table, filters: call.filters });
    if (call.table === 'gun_guides') return { data: builds, error: null };
    if (call.table === 'part_favorites') return { data: favs, error: null };
    if (call.table === 'product_variants') return { data: [], error: null };
  };
  return reads;
}

test('My builds / Saved parts reads only the signed-in reader\'s own rows; Add to build never writes part_favorites', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; showTab('my-builds');`);
  const reads = myArmoryReads(ctx, { favs: [{ product_id: 'trig-2', created_at: '2026-11-01T00:00:00Z', products: { id: 'trig-2', name: 'Trigger Two' } }] });
  await ctx.loadMyArmory();
  const of = (t) => reads.filter((r) => r.table === t);
  assert.equal(of('gun_guides').length, 2, 'the rows, and the /l/ slugs in their own tolerant read');
  for (const read_ of of('gun_guides')) {
    assert.deepEqual(read_.filters, [['user_id', JOE.id]], 'builds: user_id = the reader, nothing wider');
  }
  assert.equal(of('part_favorites').length, 1);
  assert.deepEqual(of('part_favorites')[0].filters, [['user_id', JOE.id]], 'parts: user_id = the reader');
  assert.equal(els['tab-my-builds'].textContent, 'My builds (1)');
  assert.equal(els['tab-saved-parts'].textContent, 'Saved parts (1)');
  assert.match(els['panel-my-builds'].innerHTML, /class="ab-grid".*Joe carry/);

  // Adding a saved part, deleting nothing: the tabs' only writes are the
  // ones the reader asks for, and none of them is to part_favorites.
  set(ctx, `showTab('saved-parts');`);
  assert.match(els['panel-saved-parts'].innerHTML, /class="ab-grid".*data-ma-part="trig-2"/);
  ctx.addSavedPart('trig-2');
  assert.deepEqual(ctx.sb.calls.filter((c) => c.table === 'part_favorites'), [], 'no write to part_favorites');
  const html = read('gunforma-armory.html');
  assert.doesNotMatch(html, /from\('part_favorites'\)\s*\.(insert|update|delete|upsert)/,
    'the page writes it only through the ♥ (js/favorites.js, favorites.test.mjs)');
  assert.deepEqual([...ctx.Favorites.ids()], ['trig-2'], 'the hearts are seeded from the same read');
});

test('My builds / Saved parts signed out: the tabs show, say to sign in with a button, and read nothing', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = null; showTab('my-builds');`);
  assert.match(els['panel-my-builds'].innerHTML, /Loading…/, 'before the session is known: loading, never a sign-in flash');
  const reads = myArmoryReads(ctx);
  await ctx.loadMyArmory();
  assert.deepEqual(reads.filter((r) => r.table === 'gun_guides' || r.table === 'part_favorites'), [], 'nothing is read for nobody');
  assert.match(els['panel-my-builds'].innerHTML, /Sign in to see your saved builds<\/div><a class="tab-empty-btn" href="gunforma-signin\.html\?next=gunforma-armory\.html">Sign in<\/a>/);
  assert.doesNotMatch(els['panel-my-builds'].innerHTML, /ab-card/, 'no list');
  set(ctx, `showTab('saved-parts');`);
  assert.match(els['panel-saved-parts'].innerHTML, /Sign in to see your saved parts<\/div><a class="tab-empty-btn"/);
  assert.equal(els['tab-my-builds'].textContent, 'My builds', 'no counts signed out');
  assert.equal(els['tab-saved-parts'].textContent, 'Saved parts');
});

test('My builds / Saved parts empty states', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; showTab('my-builds');`);
  myArmoryReads(ctx, { builds: [], favs: [] });
  await ctx.loadMyArmory();
  assert.match(els['panel-my-builds'].innerHTML, /No saved builds yet\.<\/div><a href="#build">Build one →<\/a>/);
  set(ctx, `showTab('saved-parts');`);
  assert.match(els['panel-saved-parts'].innerHTML, /<a href="gunforma-parts-catalog\.html">Heart parts in the Parts Catalog to save them here →<\/a>/);
  assert.equal(els['tab-my-builds'].textContent, 'My builds (0)');
});

test('My builds / Saved parts: Open is ?edit=community, never curated — and a "no" leaves the open build alone', async () => {
  const { ctx } = armory({ confirm: () => false });
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)};`);
  const actions = ctx.savedBuildActionsHtml(JOES_BUILD);
  assert.match(actions, new RegExp(`href="gunforma-armory\\.html\\?edit=community:${JOES_BUILD.id}#build"`));
  assert.doesNotMatch(actions, /curated/);
  assert.match(read('gunforma-armory.html'), /openForEdit\('community', id, \{ inPage: true \}\)/,
    'the in-page Open is the community path too');

  // Another Armory build of Joe's is open, with unsaved changes; he declines.
  set(ctx, `STATE.target = 'community'; STATE.savedId = '${GUIDE_ID}'; STATE.ownerId = '${JOE.id}'; STATE.title = 'Open one';
    STATE.picks = { trigger: { productId: 'trig-2', variantId: 'tv2' } };`);
  ctx.sb.answer = (call) => (call.table === 'gun_guides' ? { data: [JOES_BUILD], error: null } : undefined);
  ctx.replaced.length = 0;
  await ctx.openForEdit('community', JOES_BUILD.id, { inPage: true });
  assert.deepEqual([ctx.STATE.savedId, ctx.STATE.target, ctx.STATE.title, Object.keys(ctx.STATE.picks)],
    [GUIDE_ID, 'community', 'Open one', ['trigger']], 'the build on screen is untouched');
  assert.deepEqual(ctx.replaced, [], 'and its ?edit= is not cleared');

  // He accepts: the row is adopted as the build's identity.
  const yes = armory({ confirm: () => true });
  set(yes.ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; STATE.picks = { trigger: { productId: 'trig-2', variantId: 'tv2' } };`);
  yes.ctx.sb.answer = (call) => (call.table === 'gun_guides' ? { data: [JOES_BUILD], error: null } : undefined);
  await yes.ctx.openForEdit('community', JOES_BUILD.id, { inPage: true });
  assert.deepEqual([yes.ctx.STATE.savedId, yes.ctx.STATE.target, yes.ctx.STATE.ownerId, yes.ctx.STATE.title],
    [JOES_BUILD.id, 'community', JOE.id, 'Joe carry']);
});

test('My builds / Saved parts: "Add to build" is refused for a part that doesn\'t fit, and never changes the build\'s identity', () => {
  const { ctx } = armory();
  const product = (id, category, platform) => ({ id, slug: id, name: id, category, brand: 'Maker', platform_ids: [platform],
    variants: [{ id: id + '-v', msrp: 100, color: 'Black' }], defaultVariant: { id: id + '-v', msrp: 100, color: 'Black' } });
  const b37 = product('barrel-37', 'barrel', PLAT), b31 = product('barrel-31', 'barrel', PLAT), other = product('p320-trig', 'trigger', 'p320');
  for (const p of [b37, b31, other]) { ctx.PRODUCTS.push(p); ctx.PRODUCTS_BY_ID[p.id] = p; }
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)};
    SPEC.slide['slide-1'] = { product_id: 'slide-1', barrel_length_in: 3.7 };
    SPEC.barrel['barrel-37'] = { product_id: 'barrel-37', barrel_length_in: 3.7, barrel_type: 'standard' };
    SPEC.barrel['barrel-31'] = { product_id: 'barrel-31', barrel_length_in: 3.1, barrel_type: 'standard' };
    STATE.target = 'community'; STATE.savedId = '${GUIDE_ID}'; STATE.ownerId = '${JOE.id}'; STATE.title = 'Joe carry';
    STATE.picks = { slide: { productId: 'slide-1', variantId: 'sv1' } };`);
  const identity = () => [ctx.STATE.target, ctx.STATE.savedId, ctx.STATE.ownerId, ctx.STATE.draftOf, ctx.STATE.title];
  const before = identity();

  const no = ctx.savedPartVerdict(b31);
  assert.equal(no.ok, false);
  assert.equal(no.reason, 'Doesn’t fit with Maker Slide One.', 'the reason names the pick it clashes with');
  assert.match(ctx.savedPartHtml({ product_id: 'barrel-31' }), /data-ma-add="barrel-31" disabled>Can’t add</);
  assert.match(ctx.savedPartHtml({ product_id: 'barrel-31' }), /sp-reason">Doesn’t fit with Maker Slide One\./);
  assert.equal(ctx.addSavedPart('barrel-31'), false);
  assert.equal(ctx.STATE.picks.barrel, undefined, 'refused: not added');
  assert.equal(ctx.savedPartVerdict(other).reason, 'Not a SIG P365 part.');
  assert.equal(ctx.addSavedPart('p320-trig'), false);

  assert.equal(ctx.addSavedPart('barrel-37'), true, 'a part that fits is added');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.STATE.picks.barrel)), { productId: 'barrel-37', variantId: 'barrel-37-v' });
  assert.deepEqual(identity(), before, 'target, savedId, ownerId and title unchanged — the next save updates the same row');
  assert.equal(ctx.savedPartVerdict(b37).inBuild, true);
  assert.equal(ctx.sb.calls.length, 0, 'adding a part writes nothing');

  set(ctx, `STATE.platform = null;`);
  assert.equal(ctx.savedPartVerdict(b37).reason, 'Pick a pistol on the Build tab first.');
});

test('My builds / Saved parts: a delete is done only when a row comes back; deleting the open build keeps its parts, drops its identity', async () => {
  const run = async (answer, open) => {
    const page = armory({ confirm: () => true });
    const { ctx } = page;
    set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; MY.builds = { rows: [${JSON.stringify(JOES_BUILD)}], variants: [], byId: {}, defaults: {}, error: null };
      STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } }; STATE.title = 'Joe carry';`);
    if (open) set(ctx, `STATE.target = 'community'; STATE.savedId = '${JOES_BUILD.id}'; STATE.ownerId = '${JOE.id}';`);
    ctx.sb.answer = (call) => (call.op === 'delete' ? answer : undefined);
    const btn = { disabled: false };
    await ctx.deleteArmoryBuild(JOES_BUILD.id, btn);
    return { ...page, btn };
  };
  const refused = await run({ data: [], error: null }, false);
  assert.equal(refused.ctx.MY.builds.rows.length, 1, 'RLS matched nothing: still listed');
  assert.equal(refused.btn.disabled, false);
  assert.match(refused.els['toast-msg'].textContent, /Couldn’t delete/);
  assert.deepEqual(JSON.parse(JSON.stringify(refused.ctx.sb.calls.map((c) => [c.op, c.table, c.filters]))),
    [['delete', 'gun_guides', [['id', JOES_BUILD.id], ['user_id', JOE.id]]]], 'only the reader\'s own row is ever asked for');

  const done = await run({ data: [{ id: JOES_BUILD.id }], error: null }, false);
  assert.equal(done.ctx.MY.builds.rows.length, 0);
  assert.match(done.els['toast-msg'].textContent, /^Deleted “Joe carry”\.$/);

  const openOne = await run({ data: [{ id: JOES_BUILD.id }], error: null }, true);
  const s = openOne.ctx.STATE;
  assert.deepEqual([s.savedId, s.ownerId, s.target], [null, null, 'community'], 'no longer points at the deleted row');
  assert.deepEqual(Object.keys(s.picks), ['trigger'], 'the parts on screen stay');
  assert.equal(openOne.ctx.savePlan([]).op, 'insert', 'the next save is a new row, not a re-made deleted one');
  assert.match(openOne.els['toast-msg'].textContent, /still on the Build tab as a new, unsaved build/);
});

test('ArmoryBuilds card: today\'s total, the saved option\'s photo, and no link or Share on a taken-down build', () => {
  const { ctx } = armory();
  const data = { byId: { tv1: { id: 'tv1', product_id: 'trig-1', primary_image_url: 'https://x.test/t1.jpg', color: 'Black' } },
    defaults: {}, error: null,
    variants: [{ id: 'tv1', product_id: 'trig-1', msrp: 150, is_default: true, color: 'Black', primary_image_url: 'https://x.test/t1.jpg',
      affiliate_links: [] }] };
  const card = ctx.ArmoryBuilds.cardHtml(JOES_BUILD, data, '');
  assert.match(card, /src="https:\/\/x\.test\/t1\.jpg"/, 'the saved option\'s own photo');
  assert.match(card, /class="ab-total">\$150 today</, 'priced by js/build-total.js');
  assert.match(card, /class="ab-count">1 part</);
  assert.match(card, new RegExp(`href="/gg/joe-carry-${JOES_BUILD.id}"`), 'the title links its /gg/ page');
  assert.match(card, /class="ab-kicker">SIG P365</, 'the model, or the platform when there is none');
  const down = { ...JOES_BUILD, is_removed: true };
  assert.equal(ctx.ArmoryBuilds.shareable(down), false);
  assert.doesNotMatch(ctx.ArmoryBuilds.cardHtml(down, data, ''), /href="\/gg\//, 'a taken-down build links nowhere');
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)};`);
  assert.doesNotMatch(ctx.savedBuildActionsHtml(down), /data-ma-share/, 'and offers no Share');
});

// ── The tabs ──────────────────────────────────────────────────────────────
// The hash is the tab: #build (or none), #my-builds, #saved-parts. Open and
// Add to build land on the Build tab, and neither moves the build's identity
// anywhere it was not asked to go.
test('tabs: the hash selects the tab; Open and Add to build land on Build without changing which build is saved', async () => {
  const shown = (ctx, els) => ['build', 'my-builds', 'saved-parts'].filter((t) => !els['panel-' + t].hidden);
  const { ctx, els } = armory({ confirm: () => true });
  for (const [hash, tab] of [['', 'build'], ['#build', 'build'], ['#my-builds', 'my-builds'], ['#saved-parts', 'saved-parts'], ['#nope', 'build']]) {
    ctx.location.hash = hash;
    ctx.showTab(ctx.tabFromHash());
    assert.deepEqual(shown(ctx, els), [tab], hash + ' shows ' + tab + ' alone');
    assert.equal(ctx.CURRENT_TAB, tab);
  }
  // goTab moves the hash (a history entry: Back returns to the tab you came from).
  ctx.goTab('saved-parts');
  assert.equal(ctx.location.hash, '#saved-parts');
  assert.deepEqual(shown(ctx, els), ['saved-parts']);

  // Add to build: a saved build is open; the part goes into it, the Build tab
  // shows, and the build is still the same saved row.
  const b37 = { id: 'barrel-37', slug: 'barrel-37', name: 'Barrel 37', category: 'barrel', brand: 'Maker', platform_ids: [PLAT],
    variants: [{ id: 'b37v', msrp: 100 }], defaultVariant: { id: 'b37v', msrp: 100 } };
  ctx.PRODUCTS.push(b37); ctx.PRODUCTS_BY_ID[b37.id] = b37;
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)};
    SPEC.slide['slide-1'] = { product_id: 'slide-1', barrel_length_in: 3.7 };
    SPEC.barrel['barrel-37'] = { product_id: 'barrel-37', barrel_length_in: 3.7, barrel_type: 'standard' };
    STATE.target = 'community'; STATE.savedId = '${GUIDE_ID}'; STATE.ownerId = '${JOE.id}'; STATE.title = 'Joe carry';
    STATE.picks = { slide: { productId: 'slide-1', variantId: 'sv1' } };`);
  const identity = () => [ctx.STATE.target, ctx.STATE.savedId, ctx.STATE.ownerId, ctx.STATE.title];
  const before = identity();
  assert.equal(ctx.addSavedPart('barrel-37'), true);
  assert.equal(ctx.CURRENT_TAB, 'build', 'Add to build lands on the Build tab');
  assert.deepEqual(shown(ctx, els), ['build']);
  assert.deepEqual(identity(), before, 'still the same saved build');
  assert.match(els['toast-msg'].textContent, /^Added Maker Barrel 37 to your build\.$/);

  // A refused add stays where it is.
  ctx.goTab('saved-parts');
  assert.equal(ctx.addSavedPart('nonexistent'), false);
  assert.equal(ctx.CURRENT_TAB, 'saved-parts');

  // Open, declined: stays on My builds, nothing about the build moves.
  const no = armory({ confirm: () => false });
  set(no.ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; STATE.target = 'community'; STATE.savedId = '${GUIDE_ID}'; STATE.ownerId = '${JOE.id}';
    STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } };`);
  no.ctx.goTab('my-builds');
  no.ctx.sb.answer = (call) => (call.table === 'gun_guides' ? { data: [JOES_BUILD], error: null } : undefined);
  assert.equal(await no.ctx.openSavedBuild(JOES_BUILD.id), false);
  assert.equal(no.ctx.CURRENT_TAB, 'my-builds', 'a "no" stays on My builds');
  assert.equal(no.ctx.STATE.savedId, GUIDE_ID, 'and the open build is still the saved one');

  // Open, accepted: the Build tab, with that build as the one saves go to.
  const yes = armory({ confirm: () => true });
  set(yes.ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; STATE.picks = { trigger: { productId: 'trig-2', variantId: 'tv2' } };`);
  yes.ctx.goTab('my-builds');
  yes.ctx.sb.answer = (call) => (call.table === 'gun_guides' ? { data: [JOES_BUILD], error: null } : undefined);
  assert.equal(await yes.ctx.openSavedBuild(JOES_BUILD.id), true);
  assert.equal(yes.ctx.CURRENT_TAB, 'build', 'Open lands on the Build tab');
  assert.deepEqual([yes.ctx.STATE.savedId, yes.ctx.STATE.target], [JOES_BUILD.id, 'community']);
  assert.equal(yes.ctx.savePlan([]).op, 'update', 'the next save updates the opened build');
  assert.equal(yes.ctx.replaced.at(-1), `/gunforma-armory.html?edit=community:${JOES_BUILD.id}#my-builds`,
    '?edit= names the build and keeps the tab\'s hash (the Build tab is then its own history entry)');
});

test('tabs: the Armory carries the Gun Guides tab bar, and no My Armory button or panel', () => {
  const html = read('gunforma-armory.html');
  assert.match(html, /<a class="tab-btn active" id="tab-build" href="#build"[^>]*>Build<\/a>/);
  assert.match(html, /<a class="tab-btn" id="tab-my-builds" href="#my-builds"[^>]*>My builds<\/a>/);
  assert.match(html, /<a class="tab-btn" id="tab-saved-parts" href="#saved-parts"[^>]*>Saved parts<\/a>/);
  assert.doesNotMatch(html, /my-armory-btn|id="my-armory"/, 'the old button and panel are gone');
  // The same tab bar as Gun Guides had: the values that make it look the same.
  assert.match(html, /\.tab-btn \{[^}]*font-size: 12px; font-weight: 700; letter-spacing: 0\.06em; text-transform: uppercase;/);
  assert.match(html, /\.tab-btn\.active \{ color: #1a1a1a; border-bottom-color: #1d6fb8; \}/);
  const profile = read('gunforma-profile.html');
  assert.match(profile, /href="gunforma-armory\.html#my-builds">Open in the Armory →/);
  assert.match(profile, /href="gunforma-armory\.html#saved-parts">Open in the Armory →/);
});

// ── The ♥ in the Armory (Alex, 2026-11-02) ────────────────────────────────
// The Parts Catalog's heart (js/favorites.js) on every picker card, each
// picked card and each saved part. It writes part_favorites and nothing else:
// never a pick, never the build's identity. Saved parts and the pickers move
// together, and a write is done only when a row comes back.
const heartBtn = () => ({ textContent: '', classList: { toggle() {} }, setAttribute() {} });
const FAV_ROW = (id) => ({ product_id: id, created_at: '2026-11-01T00:00:00Z', products: { id, name: id } });

test('heart: on every picker card, each picked card and each saved part — and its click is the heart\'s alone', () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; Favorites.set(['trig-2']);
    STATE.picks = { trigger: { productId: 'trig-2', variantId: 'tv2' } };`);
  const card = ctx.partCardHtml('trigger', ctx.PRODUCTS_BY_ID['trig-1'], null);
  assert.match(card, /<button type="button" class="fav-btn" data-fav-id="trig-1"[^>]*aria-pressed="false">♡<\/button>/, 'outline: not saved');
  assert.match(ctx.partCardHtml('trigger', ctx.PRODUCTS_BY_ID['trig-2'], null), /class="fav-btn active" data-fav-id="trig-2"[^>]*>♥</, 'filled: saved');
  assert.match(card, /onclick="event\.stopPropagation\(\);event\.preventDefault\(\);Favorites\.toggle/);
  const picked = ctx.pickedHtml('trigger', ctx.PRODUCTS_BY_ID['trig-2']);
  assert.match(picked, /class="fav-btn fav-inline active" data-fav-id="trig-2"/, 'the picked card');
  assert.match(picked, /♥<\/button><button type="button" class="picked-remove"/);
  set(ctx, `MY.started = true; MY.parts = [${JSON.stringify(FAV_ROW('trig-2'))}]; showTab('saved-parts');`);
  assert.match(els['panel-saved-parts'].innerHTML, /data-ma-part="trig-2"><button type="button" class="fav-btn active" data-fav-id="trig-2"/, 'each saved part');
  // Signed out the heart still shows, outline.
  set(ctx, `CURRENT_USER = null; Favorites.clear();`);
  assert.match(ctx.partCardHtml('trigger', ctx.PRODUCTS_BY_ID['trig-2'], null), /class="fav-btn" data-fav-id="trig-2"[^>]*>♡</);
});

test('heart: hearting in Build never changes the build or its saved identity, and moves the Saved parts count and grid', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)};
    STATE.target = 'community'; STATE.savedId = '${GUIDE_ID}'; STATE.ownerId = '${JOE.id}'; STATE.title = 'Joe carry';
    STATE.picks = { slide: { productId: 'slide-1', variantId: 'sv2' } };`);
  myArmoryReads(ctx, { favs: [FAV_ROW('slide-1')] });
  await ctx.loadMyArmory();
  set(ctx, `showTab('saved-parts');`);
  assert.equal(els['tab-saved-parts'].textContent, 'Saved parts (1)');
  const snap = () => JSON.stringify([ctx.STATE.picks, ctx.STATE.target, ctx.STATE.savedId, ctx.STATE.ownerId, ctx.STATE.title, ctx.STATE.draftOf]);
  const before = snap();
  const draftBefore = ctx.localStorage.getItem('gf-armory-picks-v1');

  ctx.sb.answer = (call) => (call.op === 'insert' ? { data: [{ product_id: call.payload.product_id }], error: null } : undefined);
  assert.equal(await ctx.Favorites.toggle('trig-1', heartBtn()), true);
  assert.deepEqual(ctx.sb.calls.map((c) => [c.op, c.table, JSON.stringify(c.payload)]),
    [['insert', 'part_favorites', JSON.stringify({ user_id: JOE.id, product_id: 'trig-1' })]], 'one write, to part_favorites, and nothing else');
  assert.equal(snap(), before, 'picks, the open picker, target, savedId, ownerId, title: untouched');
  assert.equal(ctx.localStorage.getItem('gf-armory-picks-v1'), draftBefore, 'the stored draft too');
  assert.equal(els['tab-saved-parts'].textContent, 'Saved parts (2)', 'the tab count moved without a reload');
  assert.match(els['panel-saved-parts'].innerHTML, /data-ma-part="trig-1".*data-ma-part="slide-1"/, 'and the grid, newest first');

  // Un-heart from the Saved parts grid: the card leaves, the count drops, the build stays.
  ctx.sb.calls.length = 0;
  ctx.sb.answer = (call) => (call.op === 'delete' ? { data: [{ product_id: 'slide-1' }], error: null } : undefined);
  assert.equal(await ctx.Favorites.toggle('slide-1', heartBtn()), true);
  assert.deepEqual(ctx.sb.calls.map((c) => [c.op, c.table, c.filters]), [['delete', 'part_favorites', [['user_id', JOE.id], ['product_id', 'slide-1']]]]);
  assert.equal(ctx.Favorites.has('slide-1'), false, 'the pickers read the same set');
  assert.doesNotMatch(els['panel-saved-parts'].innerHTML, /data-ma-part="slide-1"/);
  assert.equal(els['tab-saved-parts'].textContent, 'Saved parts (1)');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.STATE.picks)), { slide: { productId: 'slide-1', variantId: 'sv2' } }, 'un-hearting a picked part does not remove it');
  assert.equal(ctx.STATE.savedId, GUIDE_ID);
});

test('heart: a write with no row back is reported as failed and everything flips back', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)};`);
  myArmoryReads(ctx, { favs: [FAV_ROW('trig-2'), FAV_ROW('slide-1')] });
  await ctx.loadMyArmory();
  set(ctx, `showTab('saved-parts');`);
  const order = () => ctx.MY.parts.map((r) => r.product_id).join(',');

  ctx.sb.answer = (call) => (call.op === 'insert' || call.op === 'delete' ? { data: [], error: null } : undefined);
  assert.equal(await ctx.Favorites.toggle('trig-1', heartBtn()), false, 'insert matched nothing');
  assert.equal(ctx.Favorites.has('trig-1'), false);
  assert.equal(order(), 'trig-2,slide-1');
  assert.equal(els['tab-saved-parts'].textContent, 'Saved parts (2)');
  assert.equal(els['toast-msg'].textContent, 'Couldn\'t save — try again');

  els['toast-msg'].textContent = '';
  assert.equal(await ctx.Favorites.toggle('slide-1', heartBtn()), false, 'delete matched nothing');
  assert.equal(ctx.Favorites.has('slide-1'), true);
  assert.equal(order(), 'trig-2,slide-1', 'back in its place, not moved to the top');
  assert.match(els['panel-saved-parts'].innerHTML, /data-ma-part="slide-1"/);
  assert.equal(els['toast-msg'].textContent, 'Couldn\'t save — try again');
});

test('heart: signed out, a click writes nothing and says to sign in, back to the Armory', async () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = null; STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } }; renderAll();`);
  const before = JSON.stringify(ctx.STATE.picks);
  ctx.sb.answer = () => ({ data: [{ product_id: 'trig-2' }], error: null });
  assert.equal(await ctx.Favorites.toggle('trig-2', heartBtn()), false);
  assert.deepEqual(ctx.sb.calls, [], 'no write');
  assert.equal(els['toast-msg'].textContent, 'Sign in to save parts');
  assert.match(els['toast-link-wrap'].innerHTML, /href="gunforma-signin\.html\?next=gunforma-armory\.html">Sign in</);
  assert.equal(JSON.stringify(ctx.STATE.picks), before, 'the build is untouched');
  // Its Sign in link holds the build for the round trip — see "back from sign-in".
});

test('heart: "Saved" narrows a part page to hearted parts, and a saved part that doesn\'t fit stays disabled with its reason', () => {
  const { ctx, els } = armory();
  const product = (id) => ({ id, slug: null, name: id, category: 'barrel', brand: 'Maker', platform_ids: [PLAT],
    variants: [{ id: id + '-v', msrp: 100 }], defaultVariant: { id: id + '-v', msrp: 100 } });
  for (const p of [product('barrel-37a'), product('barrel-37b'), product('barrel-31')]) { ctx.PRODUCTS.push(p); ctx.PRODUCTS_BY_ID[p.id] = p; }
  set(ctx, `LOADED = true; CURRENT_USER = ${JSON.stringify(JOE)};
    SPEC.slide['slide-1'] = { product_id: 'slide-1', barrel_length_in: 3.7 };
    SPEC.barrel['barrel-37a'] = { product_id: 'barrel-37a', barrel_length_in: 3.7, barrel_type: 'standard' };
    SPEC.barrel['barrel-37b'] = { product_id: 'barrel-37b', barrel_length_in: 3.7, barrel_type: 'standard' };
    SPEC.barrel['barrel-31'] = { product_id: 'barrel-31', barrel_length_in: 3.1, barrel_type: 'standard' };
    STATE.gunMode = 'fcu'; STATE.picks = { slide: { productId: 'slide-1', variantId: 'sv1' } };
    Favorites.set(['barrel-37b', 'barrel-31']);`);
  const html = () => els['view-part'].innerHTML;
  ctx.renderCatPage('barrel');
  assert.match(html(), /class="picker-saved" data-saved-only aria-pressed="false">♡ Saved</);
  assert.match(html(), /data-fav-id="barrel-37a"/, 'off: every part that fits');
  assert.doesNotMatch(html(), /data-fav-id="barrel-31"/, 'and none that doesn\'t — hidden behind the reveal');
  assert.match(html(), /1 barrels don’t fit this build\. <button type="button" id="reveal-nofit">Show them with the reason</,
    'what is hidden says so, with a way to see why');

  set(ctx, `SAVED_ONLY = true;`);
  ctx.renderCatPage('barrel');
  assert.match(html(), /aria-pressed="true">♥ Saved</);
  assert.doesNotMatch(html(), /data-fav-id="barrel-37a"/, 'on: an unsaved part is not listed');
  assert.match(html(), /data-fav-id="barrel-37b"[\s\S]*data-add="barrel" data-id="barrel-37b">Add to build</, 'a saved part that fits is pickable');
  assert.match(html(), /data-fav-id="barrel-31"[\s\S]*data-id="barrel-31" disabled>Won’t fit</,
    'a saved part that doesn\'t fit is shown disabled');
  assert.match(html(), /part-card-reason">[^<]*3\.7&quot; barrel[^<]*</, 'with why, in words');

  set(ctx, `Favorites.clear();`);
  ctx.renderCatPage('barrel');
  assert.match(html(), /No saved parts here yet/);
  // Signed out: no filter (nothing is saved for nobody).
  set(ctx, `CURRENT_USER = null;`);
  ctx.renderCatPage('barrel');
  assert.doesNotMatch(html(), /picker-saved/);
});

// ── The names (Alex, 2026-11-02) ──────────────────────────────────────────
// A reader's saved build is an "Armory build" wherever a reader can see it.
test('names: a reader\'s build reads "Armory build" in the Armory, never "community guide" or "Gun Guide"', () => {
  const { ctx, els } = armory();
  set(ctx, `CURRENT_USER = ${JSON.stringify(JOE)}; STATE.target = 'community'; STATE.savedId = null;
    STATE.picks = { trigger: { productId: 'trig-1', variantId: 'tv1' } };`);
  ctx.renderSidebar();
  assert.equal(els['btn-save'].textContent, 'Save');
  assert.equal(els['btn-share'].textContent, 'Share');
  assert.equal(els['save-note'].textContent, 'Share gets you a link, no account needed. Save keeps it in your account.');
  set(ctx, `STATE.savedId = '${GUIDE_ID}'; STATE.ownerId = '${JOE.id}';`);
  ctx.renderSidebar();
  assert.equal(els['btn-save'].textContent, 'Update your Armory build →', 'unsaved changes: the save is an update');
  assert.equal(els['save-note'].textContent, 'It’s in My builds on any device.');
  assert.match(els['edit-banner'].innerHTML, /Editing · Armory build/);
  set(ctx, `CURRENT_USER = ${JSON.stringify(ADMIN)}; IS_ADMIN = true;`);
  ctx.renderSidebar();
  assert.equal(els['btn-save'].textContent, 'Update this Armory build →');
  assert.match(els['save-opts'].innerHTML, /Saves to Armory builds/);
  const visible = [els['btn-save'].textContent, els['edit-banner'].innerHTML, els['save-opts'].innerHTML].join(' ');
  assert.doesNotMatch(visible, /community|Gun Guide/i);
  set(ctx, `STATE.savedId = null; STATE.ownerId = null;`);
  ctx.renderSidebar();
  assert.match(els['save-opts'].innerHTML, /> Armory build<\/label>.*> Gunforma guide<\/label>/, 'an admin still gets the Gunforma guide option');
  const src = read('gunforma-armory.html').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(src, /['>][^'<\n]*(Community (Gun )?Guide|community guide|Community builds)[^'<\n]*['<]/,
    'no reader-facing string calls it a community guide');
});

// ── The gallery ────────────────────────────────────────────────────────────

function gallery() {
  const page = loadPage('build-templates.html', 'GUN GUIDES');
  return page;
}
const CURATED_ROW = { id: GUIDE_ID, title: 'Sig P365 Duty', category: 'duty', is_published: true, platform_id: PLAT, parts_snapshot: [] };
const JOES_ROW = { id: 'ffffffff-0000-4000-8000-000000000006', user_id: JOE.id, title: 'Joe carry', platform_id: PLAT, parts_snapshot: [] };

test('gallery: Edit and Delete show to admins only', () => {
  const { ctx } = gallery();
  const actions = (viewer, admin) => {
    set(ctx, `ME = ${JSON.stringify(viewer)}; IS_ADMIN = ${admin};`);
    return /class="gcard-actions"/.test(ctx.cardHtml(CURATED_ROW, 'curated'));
  };
  assert.equal(actions(null, false), false, 'signed out: none');
  assert.equal(actions(JOE, false), false, 'a reader: none');
  assert.equal(actions(ADMIN, true), true, 'an admin: every card');
  set(ctx, `ME = ${JSON.stringify(ADMIN)}; IS_ADMIN = true;`);
  assert.match(ctx.cardHtml(CURATED_ROW, 'curated'), new RegExp(`href="gunforma-armory\\.html\\?edit=curated:${GUIDE_ID}"`));
});

// Alex, 2026-11-02: Gun Guides is Gunforma's guides only. A reader's saved
// build is an Armory build, listed in their My Armory and profile.
test('gallery: Gun Guides shows Gunforma guides only — no Community tab, no gun_guides read', () => {
  const html = read('build-templates.html');
  assert.doesNotMatch(html, /id="tab-community"|>Community builds</, 'the Community builds tab is gone');
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((x) => x.includes('GUN GUIDES'));
  assert.doesNotMatch(script, /from\('gun_guides'\)/, 'the gallery never reads Armory builds');
});

test('gallery: a Gunforma guide names its theme; an unpublished one says so', () => {
  const { ctx } = gallery();
  set(ctx, `THEME_LABELS = { duty: 'Duty' };`);
  assert.match(ctx.kickerHtml(CURATED_ROW, 'curated'), /^Build template · Duty$/);
  assert.match(ctx.kickerHtml({ ...CURATED_ROW, is_published: false }, 'curated'), /Draft/);
  assert.match(ctx.kickerHtml({ ...CURATED_ROW, category: 'competition_carry' }, 'curated'), /Competition carry/);
});

test('gallery: a delete is done only when a row comes back', async () => {
  const run = async (answer) => {
    const { ctx, els } = gallery();
    set(ctx, `ME = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; EDITING_LIVE = true; CURATED = [${JSON.stringify(CURATED_ROW)}];`);
    ctx.sb.answer = (call) => (call.op === 'delete' ? answer : undefined);
    const btn = { disabled: false };
    await ctx.deleteGuide('curated', GUIDE_ID, btn);
    return { ctx, els, btn };
  };
  const refused = await run({ data: [], error: null });
  assert.equal(refused.ctx.CURATED.length, 1, 'RLS matched nothing: the card stays');
  assert.equal(refused.btn.disabled, false);
  assert.match(refused.els.toast.textContent, /Couldn’t delete/);
  assert.deepEqual(refused.ctx.sb.calls.map((c) => [c.op, c.table, c.filters]), [['delete', 'guides', [['id', GUIDE_ID]]]]);

  const done = await run({ data: [{ id: GUIDE_ID }], error: null });
  assert.equal(done.ctx.CURATED.length, 0);
  assert.match(done.els.toast.textContent, /Deleted/);
});

test('gallery: before the migration an admin delete of a Gunforma guide sends nothing', async () => {
  const { ctx, els } = gallery();
  set(ctx, `ME = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; EDITING_LIVE = false; CURATED = [${JSON.stringify(CURATED_ROW)}];`);
  await ctx.deleteGuide('curated', GUIDE_ID, { disabled: false });
  assert.equal(ctx.sb.calls.length, 0);
  assert.match(els.toast.textContent, /isn’t switched on yet/);
});

test('gallery: an admin sees Drafts and Published; a live guide edits as a draft and can be unpublished', async () => {
  const { ctx, els } = gallery();
  const draft = { ...CURATED_ROW, id: 'abababab-0000-4000-8000-00000000000a', is_published: false, title: 'New duty' };
  set(ctx, `ME = ${JSON.stringify(ADMIN)}; IS_ADMIN = true; EDITING_LIVE = true;
    CURATED = [${JSON.stringify(CURATED_ROW)}, ${JSON.stringify(draft)}];`);
  ctx.renderAll();
  const html = els['curated-grid'].innerHTML;
  assert.ok(html.indexOf('>Drafts ') < html.indexOf('New duty') && html.indexOf('New duty') < html.indexOf('>Published '),
    'Drafts section holds the draft, then Published');
  const live = ctx.cardHtml(CURATED_ROW, 'curated');
  assert.match(live, />Edit as draft</);
  assert.match(live, /data-unpublish/);
  assert.doesNotMatch(ctx.cardHtml(draft, 'curated'), /data-unpublish/);

  ctx.sb.answer = (call) => (call.op === 'update' ? { data: [{ id: GUIDE_ID }], error: null } : undefined);
  await ctx.unpublishGuide(GUIDE_ID, { disabled: false });
  const [upd] = ctx.sb.calls;
  assert.deepEqual(JSON.parse(JSON.stringify([upd.table, upd.payload, upd.filters])), ['guides', { is_published: false }, [['id', GUIDE_ID], ['is_published', true]]]);
  assert.equal(ctx.CURATED[0].is_published, false);
  assert.match(els.toast.textContent, /under Drafts/);
});
