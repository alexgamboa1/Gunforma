// scripts/optic-cuts.test.mjs — several optic cuts per slide variant
// (2026-12-14): js/optic-cuts.js (the ONE reader of a variant's cuts and the
// one wording of a cut), and the product page's two sections built on it —
// a slide's "Optic cut(s)" + "Red dots that fit this slide", grouped by cut,
// and an optic's "Slides with a cut this optic fits".
//
// Pins:
//   - a variant's cuts are its variant_optic_cuts rows in position order,
//     else its one optic_cut (the page before the migration), else none;
//   - 'none' reads "No optic cut"; "RMR cut" but never "SIG PRO cut (P320)
//     cut"; the admin label is "display_name (value)";
//   - per cut, a product that fits directly is direct even when another row
//     says plate; cuts keep the slide's own order;
//   - the slide page lists every cut and, under each, the optics that fit
//     through it — an RMR + DeltaPoint Pro slide lists the RMR optic under
//     RMR and the DeltaPoint Pro optic under DeltaPoint Pro, and nothing it
//     does not take; unapproved and discontinued optics are dropped;
//   - options with different cuts are listed per option;
//   - a failed variant_optic_cuts read (the table not there yet) is the one
//     optic_cut per variant, reported as ;column;
//   - the optic page lists each slide under the cut it fits through,
//     direct before plate;
//   - x-optic-cuts says what rendered; product-page ships js/optic-cuts.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const box = {}; box.window = box; vm.createContext(box);
vm.runInContext(readFileSync(join(ROOT, 'js/optic-cuts.js'), 'utf8'), box);
const OC = box.OpticCuts;
const plain = (x) => JSON.parse(JSON.stringify(x));
const NAMES = { rmr: 'RMR', 'delta-point': 'DeltaPoint Pro', 'sig-pro': 'SIG PRO cut (P320)', none: 'No cut (un-milled)', acro: 'ACRO', 'ki-multi': 'Killer Innovations Multi-Optic' };

test('cutsOf: the set in position order, else the column, else none', () => {
  const idx = OC.indexRows([
    { variant_id: 'a', optic_cut: 'delta-point', position: 2 },
    { variant_id: 'a', optic_cut: 'rmr', position: 1 },
    { variant_id: 'b', optic_cut: 'none', position: 1 },
  ]);
  assert.deepEqual(plain(OC.cutsOf({ id: 'a', optic_cut: 'rmr' }, idx)), ['rmr', 'delta-point']);
  assert.deepEqual(plain(OC.cutsOf({ id: 'b', optic_cut: 'none' }, idx)), ['none']);
  assert.deepEqual(plain(OC.cutsOf({ id: 'c', optic_cut: 'rmsc' }, idx)), ['rmsc'], 'no set rows: the column');
  assert.deepEqual(plain(OC.cutsOf({ id: 'c', optic_cut: 'rmsc' }, null)), ['rmsc'], 'no set read at all: the column');
  assert.deepEqual(plain(OC.cutsOf({ id: 'd', optic_cut: null }, idx)), []);
  assert.deepEqual(plain(OC.cutsOf({ id: 'e', optic_cuts: ['acro', 'rmr'] })), ['acro', 'rmr'], 'a variant carrying its own list');
});

test('labels: names, "No optic cut", "X cut" once, the admin form\'s "name (value)"', () => {
  assert.equal(OC.label('none', NAMES), 'No optic cut');
  assert.equal(OC.label('rmr', NAMES), 'RMR');
  assert.equal(OC.label('zzz', NAMES), 'zzz', 'an unnamed cut reads as its key, never blank');
  assert.equal(OC.cutPhrase('delta-point', NAMES), 'DeltaPoint Pro cut');
  assert.equal(OC.cutPhrase('sig-pro', NAMES), 'SIG PRO cut (P320)');
  assert.equal(OC.listLabel(['rmr', 'delta-point'], NAMES), 'RMR, DeltaPoint Pro');
  assert.equal(OC.adminLabel('delta-point', NAMES), 'DeltaPoint Pro (delta-point)');
  assert.equal(OC.adminLabel('acro', { acro: 'acro' }), 'acro', 'no "(acro)" when the name is the value');
});

test('groupFits: per cut, direct beats plate; the slide\'s own cut order first', () => {
  const g = plain(OC.groupFits([
    { optic_product_id: 'o1', optic_cut: 'ki-multi', mount_method: 'adapter', uses_optic_adapter: true },
    { optic_product_id: 'o1', optic_cut: 'rmr', mount_method: 'direct', uses_optic_adapter: false },
    { optic_product_id: 'o2', optic_cut: 'rmr', mount_method: 'adapter', uses_optic_adapter: true },
    { optic_product_id: 'o2', optic_cut: 'rmr', mount_method: 'direct', uses_optic_adapter: false },
    // a plate row after a direct one does not undo it
    { optic_product_id: 'o1', optic_cut: 'rmr', mount_method: 'adapter', uses_optic_adapter: true },
  ], 'optic_product_id', ['rmr', 'ki-multi']));
  assert.deepEqual(g, [
    { cut: 'rmr', items: [{ id: 'o1', how: 'direct' }, { id: 'o2', how: 'direct' }] },
    { cut: 'ki-multi', items: [{ id: 'o1', how: 'plate' }] },
  ]);
});

// ── the product page, against a stubbed PostgREST ──────────────────────────
const mod = await import(pathToFileURL(join(ROOT, 'netlify/functions/product-page.mjs')).href);
const SLIDE = '00000000-0000-4000-8000-0000000000a1', OPTIC = '00000000-0000-4000-8000-0000000000b1';
const V1 = '00000000-0000-4000-8000-0000000000c1', V2 = '00000000-0000-4000-8000-0000000000c2';
const O_RMR = '00000000-0000-4000-8000-0000000000d1', O_DPP = '00000000-0000-4000-8000-0000000000d2';
const O_UNAPPROVED = '00000000-0000-4000-8000-0000000000d3', O_GONE = '00000000-0000-4000-8000-0000000000d4';
const S_OTHER = '00000000-0000-4000-8000-0000000000a2';

function product(category, variants) {
  return {
    id: category === 'slide' ? SLIDE : OPTIC, slug: 'test-' + category, name: 'Test ' + category, category,
    description: 'A test part.', best_for: [], material: null, material_family: null, weight_oz: null,
    installation_difficulty: null, fitment_confidence: 'verified', build_warning: null, fitment_notes: null,
    lowest_price: null, url: 'https://acme.example/part', is_discontinued: false,
    manufacturers: { name: 'Acme', slug: 'acme', website_url: 'https://acme.example' },
    product_variants: variants,
  };
}
const part = (id, slug, category, name, extra) => Object.assign({ id, slug, category, name, is_discontinued: false, is_approved: true, manufacturers: { name: 'Optico' } }, extra || {});
const PARTS = {
  [O_RMR]: part(O_RMR, 'rmr-optic', 'optic', 'RMR Red Dot'),
  [O_DPP]: part(O_DPP, 'dpp-optic', 'optic', 'DPP Red Dot'),
  [O_UNAPPROVED]: part(O_UNAPPROVED, 'pending-optic', 'optic', 'Pending Dot', { is_approved: false }),
  [O_GONE]: part(O_GONE, 'gone-optic', 'optic', 'Gone Dot', { is_discontinued: true }),
  [SLIDE]: part(SLIDE, 'test-slide', 'slide', 'Test Slide', { manufacturers: { name: 'Acme' } }),
  [S_OTHER]: part(S_OTHER, 'other-slide', 'slide', 'Other Slide', { manufacturers: { name: 'Acme' } }),
};
const FIT_ROWS = [
  { optic_product_id: O_RMR, slide_product_id: SLIDE, optic_cut: 'rmr', mount_method: 'direct', uses_optic_adapter: false },
  { optic_product_id: O_DPP, slide_product_id: SLIDE, optic_cut: 'delta-point', mount_method: 'direct', uses_optic_adapter: false },
  { optic_product_id: O_UNAPPROVED, slide_product_id: SLIDE, optic_cut: 'rmr', mount_method: 'direct', uses_optic_adapter: false },
  { optic_product_id: O_GONE, slide_product_id: SLIDE, optic_cut: 'rmr', mount_method: 'direct', uses_optic_adapter: false },
];

async function render(category, { variants = [], setRows = [], setFails = false, fitRows = FIT_ROWS } = {}) {
  const realFetch = globalThis.fetch, realErr = console.error;
  console.error = () => {};
  const seen = [];
  globalThis.fetch = async (url) => {
    const u = decodeURIComponent(String(url));
    seen.push(u);
    const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (u.includes('/products?slug=eq.')) return json([product(category, variants)]);
    if (u.includes('/variant_optic_cuts?')) return setFails ? json({ code: '42P01', message: 'relation does not exist' }, 404) : json(setRows);
    if (u.includes('/optic_cuts?')) return json(Object.entries(NAMES).map(([optic_cut, display_name]) => ({ optic_cut, display_name })));
    if (u.includes('/v_optic_slide_variant_fit?')) {
      const m = u.match(/(slide|optic)_product_id=eq\.([0-9a-f-]+)/);
      return json(fitRows.filter((r) => r[m[1] + '_product_id'] === m[2]));
    }
    if (u.includes('/products?id=in.(')) {
      const ids = u.match(/id=in\.\(([^)]*)\)/)[1].split(',');
      return json(ids.map((id) => PARTS[id]).filter((p) => p && !p.is_discontinued));
    }
    if (u.includes('/products?id=eq.')) return json([{ restricted_states: null }]);
    return json([]);
  };
  try {
    const seg = { slide: 'slides', optic: 'optics' }[category];
    const res = await mod.default(new Request('https://gunforma.com/parts/' + seg + '/test-' + category));
    return { res, html: await res.text(), header: res.headers.get('x-optic-cuts'), seen };
  } finally {
    globalThis.fetch = realFetch;
    console.error = realErr;
  }
}
const section = (html, title) => {
  const i = html.indexOf('<div class="section-title">' + title + '</div>');
  if (i === -1) return null;
  const end = html.indexOf('<div class="section-title">', i + 10);
  return html.slice(i, end === -1 ? undefined : end);
};
const groups = (sec) => [...sec.matchAll(/<div class="fit-group">([^<]+)<\/div><ul class="fit-list">([\s\S]*?)<\/ul>/g)]
  .map((m) => ({ cut: m[1], items: [...m[2].matchAll(/<a href="([^"]+)">([^<]+)<\/a>(?:<span class="fit-note">([^<]+)<\/span>)?/g)].map((x) => [x[1], x[3] || 'direct']) }));
const V = (id, color, optic_cut) => ({ id, slug: 'v-' + color.toLowerCase(), color, optic_cut, is_default: id === V1, msrp: 100, primary_image_url: null, variant_images: [], affiliate_links: [] });

test('slide page: an RMR + DeltaPoint Pro slide lists both cuts and the optics under each', async () => {
  const r = await render('slide', {
    variants: [V(V1, 'Black', 'rmr')],
    setRows: [{ variant_id: V1, optic_cut: 'rmr', position: 1 }, { variant_id: V1, optic_cut: 'delta-point', position: 2 }],
  });
  assert.equal(r.res.status, 200);
  assert.equal(r.header, 'slide:rmr+delta-point;fits:2');
  const head = section(r.html, 'Optic cuts');
  assert.ok(head, 'the heading is plural for two cuts');
  assert.match(head, /<div class="cut-line">RMR, DeltaPoint Pro<\/div>/);
  const fits = section(r.html, 'Red dots that fit this slide');
  assert.deepEqual(groups(fits), [
    { cut: 'RMR cut', items: [['/parts/optics/rmr-optic', 'direct']] },
    { cut: 'DeltaPoint Pro cut', items: [['/parts/optics/dpp-optic', 'direct']] },
  ], 'each optic under the cut it fits through; the unapproved and discontinued ones dropped');
  assert.ok(r.seen.some((u) => u.includes('/variant_optic_cuts?variant_id=in.(' + V1 + ')')), 'the set is read for the page\'s own variants');
});

test('slide page: options with different cuts are listed per option', async () => {
  const r = await render('slide', {
    variants: [V(V1, 'Black', 'rmr'), V(V2, 'Gray', 'rmr')],
    setRows: [{ variant_id: V1, optic_cut: 'rmr', position: 1 }, { variant_id: V1, optic_cut: 'delta-point', position: 2 },
              { variant_id: V2, optic_cut: 'rmr', position: 1 }],
  });
  const head = section(r.html, 'Optic cuts');
  assert.match(head, /<span class="cut-variant">Black<\/span> RMR, DeltaPoint Pro/);
  assert.match(head, /<span class="cut-variant">Gray<\/span> RMR/);
});

test('slide page before the migration: the one optic_cut per variant, reported ;column', async () => {
  // before the migration the view itself has only the column's cut
  const r = await render('slide', { variants: [V(V1, 'Black', 'rmr')], setFails: true, fitRows: FIT_ROWS.filter((x) => x.optic_cut === 'rmr') });
  assert.equal(r.res.status, 200);
  assert.equal(r.header, 'slide:rmr;fits:1;column');
  assert.match(section(r.html, 'Optic cut'), /<div class="cut-line">RMR<\/div>/);
  assert.deepEqual(groups(section(r.html, 'Red dots that fit this slide')), [{ cut: 'RMR cut', items: [['/parts/optics/rmr-optic', 'direct']] }]);
});

test('slide page: a none slide says so and lists no optics; a slide with no cut recorded renders nothing', async () => {
  const none = await render('slide', { variants: [V(V1, 'Black', 'none')], setRows: [{ variant_id: V1, optic_cut: 'none', position: 1 }], fitRows: [] });
  assert.match(section(none.html, 'Optic cut'), /<div class="cut-line">No optic cut<\/div>/);
  assert.equal(section(none.html, 'Red dots that fit this slide'), null);
  const blank = await render('slide', { variants: [V(V1, 'Black', null)], fitRows: [] });
  assert.equal(blank.header, 'none');
  assert.equal(section(blank.html, 'Optic cut'), null);
});

test('optic page: each slide under the cut it fits through, a direct cut before a plate-only one', async () => {
  const rows = [
    { optic_product_id: OPTIC, slide_product_id: S_OTHER, optic_cut: 'ki-multi', mount_method: 'adapter', uses_optic_adapter: true },
    { optic_product_id: OPTIC, slide_product_id: SLIDE, optic_cut: 'rmr', mount_method: 'direct', uses_optic_adapter: false },
    { optic_product_id: OPTIC, slide_product_id: SLIDE, optic_cut: 'delta-point', mount_method: 'direct', uses_optic_adapter: false },
  ];
  const r = await render('optic', { fitRows: rows });
  assert.equal(r.header, 'optic:slides:2');
  assert.deepEqual(groups(section(r.html, 'Slides with a cut this optic fits')), [
    { cut: 'DeltaPoint Pro cut', items: [['/parts/slides/test-slide', 'direct']] },
    { cut: 'RMR cut', items: [['/parts/slides/test-slide', 'direct']] },
    { cut: 'Killer Innovations Multi-Optic cut', items: [['/parts/slides/other-slide', 'With adapter plate']] },
  ]);
  const empty = await render('optic', { fitRows: [] });
  assert.equal(empty.header, 'optic:slides:0');
  assert.equal(section(empty.html, 'Slides with a cut this optic fits'), null, 'no heading over nothing');
});

test('product-page ships js/optic-cuts.js', () => {
  const toml = readFileSync(join(ROOT, 'netlify.toml'), 'utf8');
  const block = toml.slice(toml.indexOf('[functions."product-page"]'));
  assert.match(block.split('\n')[1], /"js\/optic-cuts\.js"/);
});
