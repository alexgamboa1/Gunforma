// admin-data.test.mjs — the Needs data page (gunforma-admin-data.html).
//
// Runs the page's own inline script against a stubbed supabase client that
// APPLIES the filters the page sends (is / in / eq, nested "partners.slug"
// included), so a row that shows up or not is the page's query deciding,
// not the fixture. One card per pin a retailer's price sync needs, from
// js/sync-pins.js: OpticsPlanet links with no part number (MPN), Olight
// links with no barcode (2026-12-15). A link is listed only when it lacks
// ITS retailer's pin — never for another retailer, never retired — linked
// to the part's Edit page, moving none of the page's other counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const PAGE = read('gunforma-admin-data.html');
const INLINE = PAGE.slice(PAGE.lastIndexOf('<script>') + 8, PAGE.lastIndexOf('</script>'));

const PRODUCTS = [
  { id: 'p-1', slug: 'linktest-ledge', name: 'Test Ledge', category: 'other', brand_id: 'm-1', material_family: 'Aluminum' },
  { id: 'p-2', slug: 'linktest-plate', name: 'Test Plate', category: 'other', brand_id: 'm-1', material_family: 'Unspecified' },
];
const VARIANTS = [
  { id: 'v-1', product_id: 'p-1', slug: 'linktest-ledge-black', variant_label: 'Black', color: 'Black', finish: null, sku: 'TL-BLK', upc: null, retired_at: null },
  { id: 'v-2', product_id: 'p-2', slug: 'linktest-plate-gray', variant_label: null, color: 'Gray', finish: 'Anodized', sku: null, upc: '0719104541233', retired_at: null },
];
const OP = { slug: 'awin-optics-planet', name: 'OpticsPlanet (Awin)' };
const OL = { slug: 'awin-olight', name: 'Olight (Awin)' };
const LINKS = [
  { id: 'l-op-nompn', variant_id: 'v-1', url: 'https://www.opticsplanet.com/test-ledge.html', op_mpn: null, op_gtin: null, retired_at: null, partners: OP },
  { id: 'l-op-mpn', variant_id: 'v-1', url: 'https://www.opticsplanet.com/test-ledge-2.html', op_mpn: 'TL-BLK', op_gtin: null, retired_at: null, partners: OP },
  { id: 'l-ol-nompn', variant_id: 'v-1', url: 'https://www.olight.com/store/test-ledge', op_mpn: null, op_gtin: '6972378121165', retired_at: null, partners: OL },
  { id: 'l-op-retired', variant_id: 'v-2', url: 'https://www.opticsplanet.com/test-plate.html', op_mpn: null, op_gtin: null, retired_at: '2026-12-01T00:00:00Z', partners: OP },
  { id: 'l-op-gray', variant_id: 'v-2', url: 'https://www.opticsplanet.com/test-plate-gray.html', op_mpn: null, op_gtin: '719104541233', retired_at: null, partners: OP },
  { id: 'l-ol-nogtin', variant_id: 'v-1', url: 'https://www.olight.com/store/test-ledge-2', op_mpn: null, op_gtin: null, retired_at: null, partners: OL },
  { id: 'l-ol-nogtin-gray', variant_id: 'v-2', url: 'https://www.olight.com/store/test-plate', op_mpn: 'NOT-READ', op_gtin: null, retired_at: null, partners: OL },
  { id: 'l-ol-retired', variant_id: 'v-2', url: 'https://www.olight.com/store/test-plate-2', op_mpn: null, op_gtin: null, retired_at: '2026-12-01T00:00:00Z', partners: OL },
  { id: 'l-shop-none', variant_id: 'v-1', url: 'https://shop.example.com/ledge', op_mpn: null, op_gtin: null, retired_at: null, partners: { slug: 'example-shop', name: 'Example Shop' } },
];

function get(row, path) { return path.split('.').reduce((o, k) => (o == null ? o : o[k]), row); }
function stub({ links = LINKS, failLinks = false, failPin = null } = {}) {
  const reads = [];
  const tables = {
    products_needing_data: [{ product_id: 'p-2', slug: 'linktest-plate', name: 'Test Plate', brand: 'Test Brand', category: 'other', platforms: ['p365'], missing: ['description'] }],
    builds: [{ id: 'b-1', parts_snapshot: [{ refId: 'p-1' }] }],
    products: PRODUCTS, manufacturers: [{ id: 'm-1', name: 'Test Brand' }],
    product_platforms: [{ product_id: 'p-1', platform_id: 'p365' }, { product_id: 'p-2', platform_id: 'p365' }],
    platforms: [{ id: 'p365', slug: 'p365', name: 'P365', is_live: true }],
    product_variants: VARIANTS, affiliate_links: links, spec_field_rules: [],
  };
  const sb = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'u-admin' } } } }), onAuthStateChange: () => {} },
    rpc: () => ({ maybeSingle: async () => ({ data: { role: 'admin' }, error: null }) }),
    from(t) {
      const q = { t, cols: '', f: [] };
      reads.push(q);
      const b = {
        select(c) { q.cols = c; return b; }, order() { return b; },
        is(c, v) { q.f.push(['is', c, v]); return b; }, eq(c, v) { q.f.push(['eq', c, v]); return b; },
        in(c, v) { q.f.push(['in', c, v]); return b; },
        then(res, rej) {
          const pinRead = t === 'affiliate_links' && /op_gtin/.test(q.cols);
          if (pinRead && (failLinks || q.f.some(([op, c]) => op === 'is' && c === failPin))) return Promise.resolve({ data: null, error: { message: 'boom' } }).then(res, rej);
          const rows = (tables[t] || []).filter((r) => q.f.every(([op, c, v]) =>
            op === 'is' ? get(r, c) === v : op === 'eq' ? get(r, c) === v : v.includes(get(r, c))));
          return Promise.resolve({ data: rows, error: null }).then(res, rej);
        },
      };
      return b;
    },
  };
  return { sb, reads };
}

async function run(opts) {
  const { sb, reads } = stub(opts);
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, innerHTML: '', style: {}, onchange: null });
  const window = { sb, location: { href: '' } };
  const ctx = { window, document: { getElementById: el }, console, Promise, Object, JSON, setTimeout };
  window.window = window;
  vm.createContext(ctx);
  vm.runInContext(read('js/category-map.js'), Object.assign(ctx, { window }));
  vm.runInContext(read('js/sync-pins.js'), ctx);
  Object.assign(ctx, { productPath: window.productPath, categorySingular: window.categorySingular });
  vm.runInContext(INLINE, ctx);
  for (let i = 0; i < 50 && !els.app?.innerHTML; i++) await new Promise((r) => setTimeout(r, 5));
  return { app: () => els.app.innerHTML, els, reads, ctx };
}
const count = (html, id) => (html.match(new RegExp('id="' + id + '">([^<]*)<')) || [])[1];

test('an OpticsPlanet link with no MPN is its own row, linked to the part\'s Edit page', async () => {
  const p = await run();
  const h = p.app();
  assert.match(h, /OpticsPlanet links with no part number <span class="count" id="count-no-mpn">2</);
  assert.match(h, /<tr data-no-mpn="l-op-nompn"><td><strong>Test Brand<\/strong> — Test Ledge <a class="slug" href="gunforma-admin-part\.html\?edit=linktest-ledge">Edit<\/a>/);
  assert.match(h, /data-no-mpn="l-op-nompn">[\s\S]*?Black<br><span class="slug">linktest-ledge-black<\/span><br><span class="slug">its SKU TL-BLK may be the MPN<\/span>/);
  assert.match(h, /data-no-mpn="l-op-nompn">[\s\S]*?no barcode either/);
  assert.match(h, /data-no-mpn="l-op-gray">[\s\S]*?Gray · Anodized/);
  // the read the page sends: live, no MPN, OpticsPlanet only
  const r = p.reads.find((q) => q.t === 'affiliate_links' && /op_gtin/.test(q.cols) && q.f.some(([, c]) => c === 'op_mpn'));
  assert.equal(JSON.stringify(r.f), JSON.stringify([['is', 'retired_at', null], ['is', 'op_mpn', null], ['in', 'partners.slug', ['awin-optics-planet']]]));
  assert.match(r.cols, /partners!inner\(slug,name\)/);
});

test('an Olight link with no MPN, a link with one, and a retired link are not on the MPN card', async () => {
  const h = (await run()).app();
  const mpnCard = h.slice(h.indexOf('id="card-no-mpn"'), h.indexOf('id="card-no-gtin"'));
  assert.doesNotMatch(mpnCard, /l-ol-/, 'Olight on the MPN card');
  assert.doesNotMatch(mpnCard, /data-no-mpn="l-op-mpn"/, 'a link with an MPN listed');
  assert.doesNotMatch(mpnCard, /data-no-mpn="l-op-retired"/, 'a retired link listed');
  assert.doesNotMatch(h, /l-shop-none/, 'a retailer the sync does not pin listed');
});

test('an Olight link with no barcode is its own row beside them; with a barcode it is not', async () => {
  const p = await run();
  const h = p.app();
  assert.match(h, /Olight links with no barcode <span class="count" id="count-no-gtin">2</);
  assert.ok(h.indexOf('id="card-no-mpn"') < h.indexOf('id="card-no-gtin"'), 'the barcode card is not after the MPN card');
  assert.match(h, /Olight(&#39;|')s feed carries no part number, so the barcode \(UPC \/ GTIN\) is the only way the nightly price sync can match these listings\./);
  assert.match(h, /<tr data-no-gtin="l-ol-nogtin"><td><strong>Test Brand<\/strong> — Test Ledge <a class="slug" href="gunforma-admin-part\.html\?edit=linktest-ledge">Edit<\/a>/);
  assert.match(h, /data-no-gtin="l-ol-nogtin">[\s\S]*?the option has no UPC/);
  assert.match(h, /data-no-gtin="l-ol-nogtin-gray">[\s\S]*?its UPC 0719104541233 may be the barcode/);
  assert.doesNotMatch(h, /data-no-gtin="l-ol-nompn"/, 'an Olight link WITH a barcode listed');
  assert.doesNotMatch(h, /data-no-gtin="l-ol-retired"/, 'a retired Olight link listed');
  assert.doesNotMatch(h, /data-no-gtin="l-op-/, 'an OpticsPlanet link on the barcode card');
  const r = p.reads.find((q) => q.t === 'affiliate_links' && q.f.some(([, c]) => c === 'op_gtin'));
  assert.equal(JSON.stringify(r.f), JSON.stringify([['is', 'retired_at', null], ['is', 'op_gtin', null], ['in', 'partners.slug', ['awin-olight']]]));
});

test('the other counts are unchanged by the new rows', async () => {
  const withRows = (await run()).app();
  const without = (await run({ links: LINKS.filter((l) => !['awin-optics-planet', 'awin-olight'].includes(l.partners.slug)) })).app();
  for (const id of ['count-needing', 'count-nolink', 'count-unspec']) assert.equal(count(withRows, id), count(without, id), id);
  assert.equal(count(withRows, 'count-needing'), '1');
  assert.equal(count(without, 'count-no-mpn'), '0');
  assert.equal(count(without, 'count-no-gtin'), '0');
});

test('a failed read of the links says so in its card and takes nothing else down', async () => {
  const h = (await run({ failLinks: true })).app();
  assert.match(h, /id="count-no-mpn">\?</);
  assert.match(h, /Could not read the retailer links just now\. The rest of this page is unaffected\./);
  assert.match(h, /id="count-needing">1</);
  // one card's read failing leaves the other card whole
  const g = (await run({ failPin: 'op_gtin' })).app();
  assert.match(g, /id="count-no-gtin">\?</);
  assert.match(g, /id="count-no-mpn">2</);
});

test('Needs data names no retailer itself: its cards come from js/sync-pins.js', () => {
  assert.match(PAGE, /<script src="js\/sync-pins\.js"><\/script>/);
  assert.doesNotMatch(INLINE, /awin-optics-planet|awin-olight/, 'a retailer slug in the page');
});
