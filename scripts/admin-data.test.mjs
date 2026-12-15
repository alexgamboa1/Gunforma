// admin-data.test.mjs — the Needs data page (gunforma-admin-data.html).
//
// Runs the page's own inline script against a stubbed supabase client that
// APPLIES the filters the page sends (is / in / eq, nested "partners.slug"
// included), so a row that shows up or not is the page's query deciding,
// not the fixture. Pins the OpticsPlanet "no part number" rows (2026-12-15):
// listed for an OpticsPlanet link with no MPN, never for Olight or another
// retailer, never for a retired link, linked to the part's Edit page, and
// moving none of the page's other counts. Also holds MPN_SYNC_PARTNERS to
// gunforma-admin-part.html's LK_MPN_SYNC_PARTNERS.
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
  { id: 'v-1', product_id: 'p-1', slug: 'linktest-ledge-black', variant_label: 'Black', color: 'Black', finish: null, sku: 'TL-BLK', retired_at: null },
  { id: 'v-2', product_id: 'p-2', slug: 'linktest-plate-gray', variant_label: null, color: 'Gray', finish: 'Anodized', sku: null, retired_at: null },
];
const OP = { slug: 'awin-optics-planet', name: 'OpticsPlanet (Awin)' };
const OL = { slug: 'awin-olight', name: 'Olight (Awin)' };
const LINKS = [
  { id: 'l-op-nompn', variant_id: 'v-1', url: 'https://www.opticsplanet.com/test-ledge.html', op_mpn: null, op_gtin: null, retired_at: null, partners: OP },
  { id: 'l-op-mpn', variant_id: 'v-1', url: 'https://www.opticsplanet.com/test-ledge-2.html', op_mpn: 'TL-BLK', op_gtin: null, retired_at: null, partners: OP },
  { id: 'l-ol-nompn', variant_id: 'v-1', url: 'https://www.olight.com/store/test-ledge', op_mpn: null, op_gtin: '6972378121165', retired_at: null, partners: OL },
  { id: 'l-op-retired', variant_id: 'v-2', url: 'https://www.opticsplanet.com/test-plate.html', op_mpn: null, op_gtin: null, retired_at: '2026-12-01T00:00:00Z', partners: OP },
  { id: 'l-op-gray', variant_id: 'v-2', url: 'https://www.opticsplanet.com/test-plate-gray.html', op_mpn: null, op_gtin: '719104541233', retired_at: null, partners: OP },
];

function get(row, path) { return path.split('.').reduce((o, k) => (o == null ? o : o[k]), row); }
function stub({ links = LINKS, failLinks = false } = {}) {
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
          if (t === 'affiliate_links' && failLinks && /op_gtin/.test(q.cols)) return Promise.resolve({ data: null, error: { message: 'boom' } }).then(res, rej);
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
  const r = p.reads.find((q) => q.t === 'affiliate_links' && /op_gtin/.test(q.cols));
  assert.equal(JSON.stringify(r.f), JSON.stringify([['is', 'retired_at', null], ['is', 'op_mpn', null], ['in', 'partners.slug', ['awin-optics-planet']]]));
  assert.match(r.cols, /partners!inner\(slug,name\)/);
});

test('an Olight link with no MPN, a link with one, and a retired link are not listed', async () => {
  const h = (await run()).app();
  assert.doesNotMatch(h, /data-no-mpn="l-ol-nompn"/, 'Olight listed');
  assert.doesNotMatch(h, /data-no-mpn="l-op-mpn"/, 'a link with an MPN listed');
  assert.doesNotMatch(h, /data-no-mpn="l-op-retired"/, 'a retired link listed');
});

test('the other counts are unchanged by the new rows', async () => {
  const withRows = (await run()).app();
  const without = (await run({ links: LINKS.filter((l) => l.op_mpn || l.partners !== OP) })).app();
  for (const id of ['count-needing', 'count-nolink', 'count-unspec']) assert.equal(count(withRows, id), count(without, id), id);
  assert.equal(count(withRows, 'count-needing'), '1');
  assert.equal(count(without, 'count-no-mpn'), '0');
});

test('a failed read of the links says so in its card and takes nothing else down', async () => {
  const h = (await run({ failLinks: true })).app();
  assert.match(h, /id="count-no-mpn">\?</);
  assert.match(h, /Could not read the retailer links just now\. The rest of this page is unaffected\./);
  assert.match(h, /id="count-needing">1</);
});

test('the MPN-sync retailer list is the same on Needs data and Edit part', () => {
  const list = (src, name) => (src.match(new RegExp('const ' + name + " = (\\[[^\\]]*\\]);")) || [])[1];
  const here = list(PAGE, 'MPN_SYNC_PARTNERS'), there = list(read('gunforma-admin-part.html'), 'LK_MPN_SYNC_PARTNERS');
  assert.ok(here && there, 'a list is missing');
  assert.equal(here, there);
  assert.equal(here, "['awin-optics-planet']");
});
