// A saved part shows its LIVE variant — label, colour, photo, MSRP — while
// that variant is active, and the copy the build or guide saved when it is
// retired or gone (js/live-variant.js). Since update_variant() (#330) an
// admin can change a variant after a build, a Gunforma guide or an Armory
// build saved a copy of it in parts_snapshot; every surface that printed
// the copy kept printing the old value, and nothing failed.
//
// One fixture, one edit: the variant was saved as "Black" at $454.00 with
// the old photo, and has since been changed to "Stealth Black" at $477.00
// with a new photo. Every surface must show the edit; retire the variant and
// every surface must fall back to what was saved, never blank.
//
//   1. the /b/ page as served (build-og.mjs: the parts list and the JSON-LD)
//   2. the /b/ page as hydrated (gunforma-build-detail.html, resolveVariant)
//   3. an opened Build Template (build-templates.html: label, photo, "MSRP",
//      the card total)
//   4. the Reddit / plain-text export (js/armory-share.js, through
//      js/affiliate.js's real loadFor — the /l/ page and the Armory)
//
// Runs the real code against stubs. Run: node --test scripts/live-variant.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');

const VID = '11111111-2222-4333-8444-555555555555';   // the saved option
const PID = '99999999-8888-4777-8666-555555555555';   // its product
const BUILD = '2e980fc8-3a9f-42c9-af15-efcf99584536';

// What the build / guide saved, before the edit.
const SAVED = {
  refId: PID, category: 'slide', brand: 'Edittest', name: 'Edit Test Slide', slug: 'edit-test-slide',
  variantId: VID, variantLabel: 'Black', variantColor: 'Black', variantFinish: 'Nitride',
  imageUrl: 'https://img.test/old.jpg', msrp: 454,
};
// The variant as it is now, after update_variant changed its label, photo and MSRP.
const LIVE = {
  id: VID, product_id: PID, variant_label: 'Stealth Black', color: 'Black', finish: 'DLC',
  primary_image_url: 'https://img.test/new.jpg', msrp: 477, is_default: true,
};

// ── the rule itself ──────────────────────────────────────────────────────
function ruleCtx() {
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('js/variant-label.js'), ctx);
  vm.runInContext(read('js/live-variant.js'), ctx);
  return ctx;
}

test('the rule: an active variant wins; retired, gone or unnamed falls back to the saved copy', () => {
  const { LiveVariant } = ruleCtx();
  const live = LiveVariant.resolve(SAVED, { [VID]: LIVE });
  assert.equal(live.live, true);
  assert.equal(live.label, 'Stealth Black');
  assert.equal(live.finish, 'DLC');
  assert.equal(live.imageUrl, 'https://img.test/new.jpg');
  assert.equal(live.msrp, 477);

  for (const [why, map] of [['retired', { [VID]: { ...LIVE, retired_at: '2026-12-14T00:00:00Z' } }],
                            ['gone', {}], ['not read', null]]) {
    const r = LiveVariant.resolve(SAVED, map);
    assert.equal(r.live, false, why);
    assert.equal(r.label, 'Black', why + ': the saved label');
    assert.equal(r.imageUrl, 'https://img.test/old.jpg', why + ': the saved photo');
    assert.equal(r.msrp, 454, why + ': the saved MSRP');
  }

  // A live row with no MSRP or no photo has none — the saved one is not a stand-in.
  const bare = LiveVariant.resolve(SAVED, { [VID]: { ...LIVE, msrp: null, primary_image_url: null } });
  assert.equal(bare.msrp, null);
  assert.equal(bare.imageUrl, null);

  // A saved label with no colour/finish still reads; nothing at all reads blank.
  assert.equal(LiveVariant.resolve({ variantLabel: 'Gold' }, {}).label, 'Gold');
  assert.equal(LiveVariant.resolve({}, {}).label, '');
  // Only uuids are ever asked for.
  assert.deepEqual([...LiveVariant.variantIds([SAVED, { variantId: 'x),or(' }, SAVED, null])], [VID]);
});

// ── 1. the /b/ page as served ────────────────────────────────────────────
const handler = (await import(pathToFileURL(join(ROOT, 'netlify/functions/build-og.mjs')).href)).default;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const realFetch = globalThis.fetch;
const realError = console.error;
test.afterEach(() => { globalThis.fetch = realFetch; console.error = realError; });

// variants: the rows the live read returns, or 'fail' for a read that fails.
async function serveBuild(variants) {
  const asked = [];
  console.error = () => {};
  globalThis.fetch = async (url) => {
    const u = decodeURIComponent(String(url));
    asked.push(u);
    if (u.includes('/builds?')) {
      return json([{ id: BUILD, name: 'Fixture build', description: 'x', parts_snapshot: [SAVED],
        platforms: { name: 'SIG P365' }, profiles: { username: 'test_builder_a' }, build_photos: [] }]);
    }
    if (u.includes('/products?')) return json([{ id: PID, slug: 'edit-test-slide', category: 'slide', is_discontinued: false }]);
    if (u.includes('/product_variants?id=in.')) {
      return variants === 'fail' ? json({ message: 'down' }, 500) : json(variants);
    }
    return json([]);
  };
  const res = await handler(new Request('https://gunforma.com/b/fixture-build-' + BUILD));
  const html = await res.text();
  const parts = html.slice(html.indexOf('<div id="parts-container">'), html.indexOf('</div></div></div>', html.indexOf('<div id="parts-container">')) + 18);
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const graph = Array.isArray(ld) ? ld : (ld['@graph'] || [ld]);
  const list = graph.find((n) => n['@type'] === 'ItemList');
  return { res, parts, itemName: list.itemListElement[0].name, asked };
}

test('1. /b/ as served: the parts list and the JSON-LD name the live option', async () => {
  const s = await serveBuild([LIVE]);
  assert.equal(s.res.status, 200);
  assert.match(s.parts, /Edit Test Slide<\/a> — Stealth Black/);
  assert.doesNotMatch(s.parts, /— Black</);
  assert.match(s.itemName, /\(Stealth Black\)$/);
  assert.equal(s.res.headers.get('x-build-og-variants'), 'live:1/1');
  const read = s.asked.find((u) => u.includes('/product_variants?id=in.'));
  assert.ok(read && read.includes('retired_at=is.null'), 'active variants only');
});

test('1. /b/ as served: a retired variant, or a failed read, serves the saved copy — never blank, never a 503', async () => {
  const retired = await serveBuild([]);           // retired rows are filtered out of the read
  assert.equal(retired.res.status, 200);
  assert.match(retired.parts, /Edit Test Slide<\/a> — Black</);
  assert.match(retired.itemName, /\(Black\)$/);
  assert.equal(retired.res.headers.get('x-build-og-variants'), 'live:0/1');

  const failed = await serveBuild('fail');
  assert.equal(failed.res.status, 200);
  assert.match(failed.parts, /— Black</);
  assert.equal(failed.res.headers.get('x-build-og-variants'), 'failed');
});

// ── 2. the /b/ page as hydrated ──────────────────────────────────────────
test('2. /b/ hydrated: the page resolves through the same rule, live then saved', () => {
  const page = read('gunforma-build-detail.html');
  assert.match(page, /<script src="js\/live-variant\.js"><\/script>/);
  const fnSrc = page.match(/function resolveVariant\(part\) \{[\s\S]*?\n\}/)[0];
  const ctx = ruleCtx();
  ctx.VARIANT_BY_ID = { [VID]: LIVE };
  vm.runInContext(fnSrc, ctx);
  const live = ctx.resolveVariant(SAVED);
  assert.equal(live.label, 'Stealth Black');
  assert.equal(live.imageUrl, 'https://img.test/new.jpg');
  assert.equal(live.msrp, 477);
  ctx.VARIANT_BY_ID = {};
  const saved = ctx.resolveVariant(SAVED);
  assert.equal(saved.label, 'Black');
  assert.equal(saved.imageUrl, 'https://img.test/old.jpg');
});

// ── 3. an opened Build Template ──────────────────────────────────────────
function templatesCtx() {
  const pending = () => { const q = { then() {} }; for (const m of ['select', 'order', 'eq', 'in', 'is', 'limit']) q[m] = () => q; return q; };
  const element = () => ({ hidden: false, innerHTML: '', dataset: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    setAttribute() {}, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null });
  const ctx = { console, URL };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['js/category-map.js', 'js/build-categories.js', 'js/display-name.js', 'js/variant-label.js',
    'js/live-variant.js', 'js/variant-swatch.js', 'js/maker-link.js', 'js/option-price.js', 'js/affiliate.js',
    'js/build-total.js', 'js/guide-url.js']) vm.runInContext(read(f), ctx, { filename: f });
  const html = read('build-templates.html');
  const page = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('GUN GUIDES'));
  ctx.sb = { from: pending };
  ctx.document = { getElementById: element, querySelector: () => null, querySelectorAll: () => [] };
  vm.runInContext(page, ctx);
  return ctx;
}
const GUIDE = { id: 'g1', title: 'Fixture guide', parts_snapshot: [SAVED] };

test('3. Build Template: the open guide shows the live option, photo and MSRP, and the card total moves with it', () => {
  const ctx = templatesCtx();
  ctx.VARIANTS_BY_ID[VID] = LIVE;
  const html = ctx.detailHtml(GUIDE);
  assert.match(html, /· Stealth Black</);
  assert.match(html, /\$477 MSRP/);
  assert.doesNotMatch(html, /\$454/);
  assert.match(html, /img\.test\/new\.jpg/);
  assert.equal(ctx.rowTotal(GUIDE).total, 477);
});

test('3. Build Template: a retired variant shows what the guide saved', () => {
  const ctx = templatesCtx();                      // retired → not in the active read
  const html = ctx.detailHtml(GUIDE);
  assert.match(html, /· Black</);
  assert.match(html, /\$454 MSRP/);
  assert.match(html, /img\.test\/old\.jpg/);
  assert.equal(ctx.rowTotal(GUIDE).total, 454);
});

// ── 4. the Reddit / plain-text export ────────────────────────────────────
function exportCtx() {
  const ctx = { console, Promise, setTimeout, URL };
  ctx.window = ctx;
  ctx.localStorage = { getItem: () => null };
  vm.createContext(ctx);
  for (const f of ['js/category-map.js', 'js/display-name.js', 'js/variant-label.js', 'js/live-variant.js',
    'js/maker-link.js', 'js/option-price.js', 'js/affiliate.js', 'js/slide-fit.js', 'js/armory-fit.js',
    'js/armory-share.js']) vm.runInContext(read(f), ctx, { filename: f });
  return ctx;
}
const sbRows = (data) => {
  const q = { then(resolve) { resolve({ data, error: null }); } };
  for (const m of ['select', 'order', 'eq', 'in', 'is', 'limit']) q[m] = () => q;
  return { from: () => q };
};
// A maker-only part (no listing), so the export prices it by MSRP.
const MAKER = { products: { category: 'slide', url: 'https://edittest.test/slide', is_discontinued: false,
  manufacturers: { name: 'Edittest', website_url: 'https://edittest.test' } }, affiliate_links: [] };

test('4. Export: the option and its MSRP come from the live variant', async () => {
  const ctx = exportCtx();
  await ctx.affiliate.loadFor(sbRows([{ ...LIVE, ...MAKER }]), [PID]);
  for (const src of ['low', 'msrp']) {
    const r = ctx.ArmoryShare.exportRows({ parts_snapshot: [SAVED] }, null, src)[0];
    assert.equal(r.option, 'Stealth Black', src);
    assert.equal(r.price, 477, src);
  }
  const text = ctx.ArmoryShare.exportText('plain', { shareId: 'abc', title: 'T', gunName: 'SIG P365',
    rows: ctx.ArmoryShare.exportRows({ parts_snapshot: [SAVED] }, null, 'low') });
  assert.match(text, /Stealth Black/);
  assert.doesNotMatch(text, /\(Black\)/);
});

test('4. Export: a retired variant exports what was saved', async () => {
  const ctx = exportCtx();
  await ctx.affiliate.loadFor(sbRows([]), [PID]);  // retired → not in the active read
  const r = ctx.ArmoryShare.exportRows({ parts_snapshot: [SAVED] }, null, 'low')[0];
  assert.equal(r.option, 'Black');
  assert.equal(r.price, 454);
});

// ── what is stored is untouched ──────────────────────────────────────────
test('readers never write: the saved part is the same object, byte for byte, after every surface read it', async () => {
  const before = JSON.stringify(SAVED);
  ruleCtx().LiveVariant.resolve(SAVED, { [VID]: LIVE });
  await serveBuild([LIVE]);
  templatesCtx().detailHtml(GUIDE);
  assert.equal(JSON.stringify(SAVED), before);
});
