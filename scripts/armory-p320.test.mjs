// The P320 Armory (prompt rev 5 §3a, §3b, the ~:1280 exemption, and the
// /l/ and "Fits your build" halves of §3f), run through the pages' OWN
// scripts in a VM — gunforma-armory.html's inline script, js/armory-share.js
// and js/build-fit-line.js — over production rows (scripts/fixtures/
// p320-fit.json).
//
// WHY: every one of these renders fine and is wrong. A P320 tile that
// opens on gunforma.com before the catalog has grips, a model step listing
// P320s nobody has checked yet, a P320 build drawing optics and lights
// tagged for the P365 without judging them, a /l/ page that judges a build
// differently from the Armory that built it, or a P365-style "Fits your
// build" line under a P320 build would each look normal.
//
// Run: node --test scripts/armory-p320.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');
const FX = JSON.parse(read('scripts/fixtures/p320-fit.json'));
const plain = (x) => JSON.parse(JSON.stringify(x));

const P365 = 'cccccccc-0000-4000-8000-000000000365';
const P320 = 'cccccccc-0000-4000-8000-000000000320';
const GUN = Object.fromEntries(FX.guns.map((g) => [g.slug, Object.assign({}, g, { platform_id: P320 })]));
// The seeded P320s that are not worked yet: they must stay out of the step.
const UNWORKED = ['p320-full-size', 'p320-xfull', 'p320-m17', 'p320-xfive-legion', 'p320-xfive-legion-dh3']
  .map((slug, i) => ({ id: 'unworked-' + i, slug, name: slug, housing_class: 'p320-full', platform_id: P320 }));
const P365_GUNS = ['p365', 'p365-x', 'p365-xl', 'p365-xmacro', 'p365-fuse']
  .map((slug, i) => ({ id: 'p365gun-' + i, slug, name: slug.toUpperCase(), housing_class: 'p365', platform_id: P365 }));

// ── the Armory page, run for real ──────────────────────────────────────────
function armory({ hostname = 'deploy-preview-1--velvety-stardust-4de48f.netlify.app' } = {}) {
  const ctx = { console, setTimeout, clearTimeout, Promise, URLSearchParams };
  ctx.window = ctx;
  vm.createContext(ctx);
  ctx.location = { hostname, search: '', pathname: '/gunforma-armory.html', _hash: '',
    get hash() { return this._hash; }, set hash(v) { this._hash = v ? (v[0] === '#' ? v : '#' + v) : ''; } };
  for (const f of ['js/site-url.js', 'js/category-map.js', 'js/build-categories.js', 'js/display-name.js',
    'js/variant-label.js', 'js/variant-swatch.js', 'js/option-price.js', 'js/maker-link.js', 'js/affiliate.js',
    'js/frame-fit.js', 'js/slide-fit.js', 'js/armory-fit.js', 'js/guide-url.js',
    'js/build-total.js', 'js/armory-builds.js', 'js/favorites.js', 'js/armory-share.js']) {
    vm.runInContext(read(f), ctx, { filename: f });
  }
  const els = {};
  ctx.document = {
    getElementById: (id) => els[id] || (els[id] = { id, hidden: false, innerHTML: '', textContent: '', dataset: {}, style: {},
      classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
      setAttribute() {}, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null }),
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
  };
  const store = {};
  ctx.localStorage = ctx.sessionStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
  ctx.addEventListener = () => {};
  ctx.history = { replaceState() {} };
  ctx.confirm = () => true;
  // reads that never settle keep the page's own loadAll() out of the way
  const never = { then() {} };
  const q = new Proxy({}, { get: (_t, k) => (k === 'then' ? undefined : () => q) });
  ctx.sb = { from: () => q, rpc: () => never, auth: { getSession: () => new Promise(() => {}), onAuthStateChange() {} } };
  const html = read('gunforma-armory.html');
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('THE ARMORY'));
  vm.runInContext(script, ctx, { filename: 'gunforma-armory.html <script>' });
  const set = (code) => vm.runInContext(code, ctx);
  ctx.PLATFORMS = [{ id: P365, name: 'SIG P365', slug: 'p365' }, { id: P320, name: 'SIG P320', slug: 'p320' }];
  ctx.PLATFORMS.forEach((p) => { ctx.PLATFORMS_BY_ID[p.id] = p; });
  set('LOADED = true;');
  ctx.GUNS_IN = P365_GUNS.concat(Object.values(GUN), UNWORKED);
  set('GUNS = GUNS_IN;');
  return { ctx, els, set };
}

// A small catalog in loadAll()'s shape.
const product = (id, category, platformIds, variants = [{ id: id + '-v', msrp: 100 }]) =>
  ({ id, slug: id, name: id, category, brand: 'Maker', platform_ids: platformIds, variants, defaultVariant: variants[0], discontinued: false });

function catalog(page) {
  const { ctx, set } = page;
  const pro = FX.optics.find((o) => o.slug === 'sig-sauer-romeo2');
  const rmr = FX.optics.find((o) => o.slug === 'holosun-507c-x2');
  const light1913 = FX.lights.find((l) => l.slug === 'streamlight-tlr-1-hl');
  const lightNoRow = FX.lights.find((l) => l.slug === 'streamlight-tlr-7-x');
  ctx.PRODUCTS_IN = [
    product(pro.id, 'optic', [P365]), product(rmr.id, 'optic', [P365]),
    product(light1913.id, 'light', [P365]), product(lightNoRow.id, 'light', [P365]),
    product('p365-slide', 'slide', [P365]), product('p365-grip', 'frame', [P365]),
    product('p320-slide-39', 'slide', [P320], [{ id: 'v-sigpro', optic_cut: 'sig-pro', msrp: 400 }, { id: 'v-none', optic_cut: 'none', msrp: 380 }]),
    product('p320-grip-compact', 'frame', [P320]),
    product('p320-grip-xcompact', 'frame', [P320]),
    product('p320-grip-carry', 'frame', [P320]),
    product('p320-grip-xcarry', 'frame', [P320]),
    product('p320-slide-36', 'slide', [P320], [{ id: 'v36', optic_cut: 'sig-pro', msrp: 400 }]),
    product('p365-grip-fuse', 'frame', [P365]),
  ];
  set(`PRODUCTS = PRODUCTS_IN; PRODUCTS_BY_ID = {}; PRODUCTS.forEach(function (p) { PRODUCTS_BY_ID[p.id] = p; });`);
  set(`SPEC.slide['p320-slide-39'] = { product_id: 'p320-slide-39', slide_length_in: 3.9, barrel_length_in: 3.9 };
       SPEC.frame['p320-grip-compact'] = { product_id: 'p320-grip-compact', housing_class: 'p320-compact', grip_rail_type: 'picatinny' };
       SPEC.frame['p320-grip-xcompact'] = { product_id: 'p320-grip-xcompact', housing_class: 'p320-xcompact', grip_rail_type: 'picatinny' };
       SPEC.frame['p320-grip-carry'] = { product_id: 'p320-grip-carry', housing_class: 'p320-carry', grip_rail_type: 'picatinny' };
       SPEC.frame['p320-grip-xcarry'] = { product_id: 'p320-grip-xcarry', housing_class: 'p320-xcarry', grip_rail_type: 'none' };
       SPEC.slide['p320-slide-36'] = { product_id: 'p320-slide-36', slide_length_in: 3.6, barrel_length_in: 3.6 };
       SPEC.frame['p365-grip'] = { product_id: 'p365-grip', housing_class: 'xmacro' };
       SPEC.frame['p365-grip-fuse'] = { product_id: 'p365-grip-fuse', housing_class: 'fuse' };`);
  ctx.FX_IN = FX;
  set(`FX_IN.optics.forEach(function (o) { XSPEC.optic[o.id] = { product_id: o.id, footprint_id: o.footprint_id }; });
       FX_IN.optic_cut_footprints.forEach(function (m) { (OPTIC_CUT_FOOTPRINTS[m.optic_cut] = OPTIC_CUT_FOOTPRINTS[m.optic_cut] || {})[m.footprint_id] = m.fit; });
       FX_IN.gun_optic_cuts.forEach(function (c) { (GUN_CUTS[c.gun_id] = GUN_CUTS[c.gun_id] || []).push(c); });
       FX_IN.housing_classes.forEach(function (h) { HOUSING[h.housing_class] = { min: Number(h.min_slide_length_in), name: h.display_name }; });
       LIGHT_ROWS = [];
       FX_IN.lights.filter(function (l) { return l.p320; }).forEach(function (l) {
         FX_IN.guns.forEach(function (g) { LIGHT_ROWS.push({ light_product_id: l.id, gun_id: g.id, rail_type: '1913' }); });
       });`);
  return { pro, rmr, light1913, lightNoRow };
}

// ── 3a: the tile ───────────────────────────────────────────────────────────
test('3a: the P320 tile opens off the apex (previews, localhost) and stays "Coming soon" on gunforma.com', () => {
  for (const host of ['deploy-preview-326--velvety-stardust-4de48f.netlify.app', 'localhost', 'p320-optic-db-and-armory--velvety-stardust-4de48f.netlify.app']) {
    const page = armory({ hostname: host });
    page.ctx.renderStart();
    const html = page.els['view-start'].innerHTML;
    assert.match(html, new RegExp('data-plat="' + P320 + '"'), host + ': P320 tile is a live button');
    assert.match(html, /<span class="t">P320<\/span><span class="meta">5 factory models, or start from just the FCU/);
    assert.doesNotMatch(html, /Coming soon/, host);
  }
  const apex = armory({ hostname: 'gunforma.com' });
  apex.ctx.renderStart();
  const html = apex.els['view-start'].innerHTML;
  assert.doesNotMatch(html, new RegExp('data-plat="' + P320 + '"'));
  assert.match(html, /<button type="button" class="tile" disabled>[\s\S]*?P320[\s\S]*?Coming soon/);
  assert.match(html, new RegExp('data-plat="' + P365 + '"'), 'the P365 tile is unchanged on the apex');
  // the browser rule is the server rule (field-note.mjs isApex: hostname === 'gunforma.com')
  assert.match(read('netlify/functions/field-note.mjs'), /const APEX_HOST = 'gunforma\.com';/);
});

// ── 3b: the model step ─────────────────────────────────────────────────────
test('3b: picking the P320 asks the model question: the five worked guns in order, then FCU', () => {
  const page = armory();
  catalog(page);   // housing_classes, as loadFitData() leaves them
  page.set(`choosePlatform('${P320}');`);
  assert.equal(page.ctx.location.hash, '#model');
  assert.equal(page.ctx.gunChosen(), false, 'no model yet: the build list waits');
  page.ctx.renderModel();
  const html = page.els['view-model'].innerHTML;
  const shown = [...html.matchAll(/data-m="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(shown, ['p320-compact', 'p320-xcompact', 'p320-m18', 'p320-xcarry', 'p320-xcarry-legion'].map((s) => GUN[s].id).concat('fcu'));
  for (const u of UNWORKED) assert.ok(!html.includes(u.id), u.slug + ' stays out');
  assert.match(html, /<span class="t">P320 Compact<\/span><span class="facts">3\.9&quot; slide · 3\.9&quot; barrel · P320 Compact grip<\/span>/);
  page.set(`STATE.gunDraft = 'fcu';`);
  page.ctx.document.getElementById('model-next').onclick();
  assert.equal(page.ctx.STATE.gunMode, 'fcu');
  assert.equal(page.ctx.gunChosen(), true);
  assert.equal(page.ctx.fcuName(), 'P320 FCU');
});

test('3b: the P365 model step is unchanged — every P365 gun, no P320', () => {
  const page = armory();
  page.set(`choosePlatform('${P365}');`);
  page.ctx.renderModel();
  const shown = [...page.els['view-model'].innerHTML.matchAll(/data-m="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(shown, P365_GUNS.map((g) => g.id).concat('fcu'));
  assert.equal(page.ctx.fcuName(), 'P365 FCU');
});

// ── the ~:1280 exemption ───────────────────────────────────────────────────
test('the platform filter: P320 builds take any optic and light (judged); every other category and the P365 keep it', () => {
  const page = armory();
  const { pro, rmr, light1913, lightNoRow } = catalog(page);
  page.set(`STATE.platform = PLATFORMS_BY_ID['${P320}'];`);
  const p320 = page.ctx.productsForPlatform().map((p) => p.id).sort();
  assert.deepEqual(p320, [pro.id, rmr.id, light1913.id, lightNoRow.id, 'p320-slide-39', 'p320-slide-36',
    'p320-grip-compact', 'p320-grip-xcompact', 'p320-grip-carry', 'p320-grip-xcarry'].sort());
  page.set(`STATE.platform = PLATFORMS_BY_ID['${P365}'];`);
  const p365 = page.ctx.productsForPlatform().map((p) => p.id).sort();
  assert.deepEqual(p365, [pro.id, rmr.id, light1913.id, lightNoRow.id, 'p365-slide', 'p365-grip', 'p365-grip-fuse'].sort());
  // lights are judged (not a no-fit category) on the P320 only
  page.set(`STATE.platform = PLATFORMS_BY_ID['${P320}'];`);
  assert.equal(page.ctx.noFitCat('light'), false);
  page.set(`STATE.platform = PLATFORMS_BY_ID['${P365}'];`);
  assert.equal(page.ctx.noFitCat('light'), true);
  // a saved P320 build reopens with its optic and light
  const out = page.ctx.picksFromSnapshot([{ refId: pro.id, brand: 'SIG', name: 'Romeo2' }, { refId: light1913.id, brand: 'SL', name: 'TLR-1' }, { refId: 'p365-slide', brand: 'X', name: 'Slide' }], P320);
  assert.deepEqual(Object.keys(out.picks).sort(), ['light', 'optic']);
  assert.equal(out.dropped.length, 1, 'the P365 slide does not cross');
});

// ── 3e (rev 6): the grip list, through the page ───────────────────────────
test('3e: the Armory lists any P320 grip the build’s slide fits; the P365 grip list is unchanged', () => {
  const page = armory();
  catalog(page);
  const grips = () => page.ctx.availableFor('frame').map((p) => p.id).sort();
  const ALL4 = ['p320-grip-carry', 'p320-grip-compact', 'p320-grip-xcarry', 'p320-grip-xcompact'];
  const use = (gun, picks) => {
    page.ctx.GUN_IN = gun ? Object.assign({ platform_id: P320 }, GUN[gun]) : null;
    page.ctx.PICKS_IN = picks || {};
    page.set(`STATE.platform = PLATFORMS_BY_ID['${P320}']; STATE.gun = GUN_IN; STATE.gunMode = GUN_IN ? 'model' : 'fcu'; STATE.picks = PICKS_IN;`);
  };
  use('p320-xcarry'); assert.deepEqual(grips(), ALL4, '3.9 XCarry: all four classes, not only XCarry');
  use('p320-compact'); assert.deepEqual(grips(), ALL4, '3.9 Compact');
  use('p320-xcompact'); assert.deepEqual(grips(), ['p320-grip-xcompact'], '3.6 XCompact: XCompact only');
  use('p320-xcarry', { slide: { productId: 'p320-slide-36', variantId: 'v36' } });
  assert.deepEqual(grips(), ['p320-grip-xcompact'], 'a picked 3.6 slide narrows a 3.9 gun');
  use('p320-xcompact', { slide: { productId: 'p320-slide-39', variantId: 'v-sigpro' } });
  assert.deepEqual(grips(), ALL4, 'a picked 3.9 slide widens a 3.6 gun');
  use(null); assert.deepEqual(grips(), ALL4, 'FCU, no slide: every P320 grip');
  // the P365: its own rule (tier mode lists every grip), never the P320's
  page.ctx.GUN_IN = P365_GUNS[3];
  page.set(`STATE.platform = PLATFORMS_BY_ID['${P365}']; STATE.gun = GUN_IN; STATE.gunMode = 'model'; STATE.picks = {}; FIT.supported = true;`);
  assert.deepEqual(grips(), ['p365-grip', 'p365-grip-fuse'], 'P365 tier mode: every grip listed, tagged');
});

// ── Armory ↔ /l/ parity, through the real pages ────────────────────────────
function shareSb(tables) {
  return {
    from(table) {
      const filters = [];
      const q = {
        select() { return q; }, order() { return q; }, is() { return q; }, limit() { return q; },
        eq(c, v) { filters.push((r) => r[c] === v); return q; },
        in(c, vs) { filters.push((r) => vs.includes(r[c])); return q; },
        then(res) { return Promise.resolve({ data: (tables[table] || []).filter((r) => filters.every((f) => f(r))), error: null }).then(res); },
      };
      return q;
    },
  };
}
function shareModule(tables) {
  const ctx = { console, Promise };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['js/category-map.js', 'js/build-categories.js', 'js/display-name.js', 'js/variant-label.js', 'js/variant-swatch.js',
    'js/option-price.js', 'js/maker-link.js', 'js/affiliate.js', 'js/build-total.js', 'js/slide-fit.js', 'js/armory-fit.js', 'js/armory-share.js']) {
    vm.runInContext(read(f), ctx, { filename: f });
  }
  ctx.sb = shareSb(tables);
  return ctx;
}

test('/l/: a P320 gun build and a P320 FCU build get the same verdicts as the Armory', async () => {
  const page = armory();
  const { pro, rmr, light1913, lightNoRow } = catalog(page);
  const xcarry = GUN['p320-xcarry'];
  const tables = {
    platforms: [{ id: P320, slug: 'p320' }, { id: P365, slug: 'p365' }],
    guns: [Object.assign({ integrated_comp: false, grip_fit_tier: null, slide_fit_tier: null, slide_comp_style: null }, xcarry)],
    slide_specs: [{ product_id: 'p320-slide-39', slide_length_in: 3.9, barrel_length_in: 3.9 }],
    frame_specs: [{ product_id: 'p320-grip-compact', housing_class: 'p320-compact', grip_rail_type: 'picatinny', fit_tier: null }],
    products: [{ id: 'p320-grip-compact', brands: { name: 'Maker' } }],
    product_variants: [{ id: 'v-sigpro', optic_cut: 'sig-pro' }, { id: 'v-none', optic_cut: 'none' }],
    housing_classes: FX.housing_classes,
    light_compatibility: FX.lights.filter((l) => l.p320).flatMap((l) => FX.guns.map((g) => ({ light_product_id: l.id, gun_id: g.id, rail_type: '1913' }))),
    optic_specs: FX.optics.map((o) => ({ product_id: o.id, footprint_id: o.footprint_id })),
    gun_optic_cuts: FX.gun_optic_cuts,
    optic_cut_footprints: FX.optic_cut_footprints,
    footprints: [],
  };
  const builds = [
    { label: 'gun build (XCarry), stock slide', gunMode: 'model', gun: xcarry, picks: { optic: pro.id, light: light1913.id }, alt: { optic: rmr.id, light: lightNoRow.id } },
    { label: 'FCU, 3.9 sig-pro slide on a Compact grip', gunMode: 'fcu', gun: null,
      picks: { slide: 'p320-slide-39', frame: 'p320-grip-compact', optic: pro.id, light: light1913.id }, alt: { optic: rmr.id, light: lightNoRow.id } },
    { label: 'FCU, 3.9 slide cut "none"', gunMode: 'fcu', gun: null, slideVariant: 'v-none',
      picks: { slide: 'p320-slide-39', optic: pro.id }, alt: { optic: rmr.id } },
  ];
  for (const b of builds) {
    for (const optic of [b.picks.optic, b.alt.optic]) {
      for (const light of [b.picks.light, b.alt.light].filter(Boolean)) {
        const picks = Object.assign({}, b.picks, { optic, light });
        if (!b.picks.light) delete picks.light;
        // the Armory
        page.ctx.PICKS_IN = Object.fromEntries(Object.entries(picks).map(([cat, id]) => [cat, { productId: id,
          variantId: cat === 'slide' ? (b.slideVariant || 'v-sigpro') : id + '-v' }]));
        page.ctx.GUN_IN = b.gun ? Object.assign({ platform_id: P320 }, b.gun) : null;
        page.set(`STATE.platform = PLATFORMS_BY_ID['${P320}']; STATE.gunMode = '${b.gunMode}'; STATE.gun = GUN_IN; STATE.picks = PICKS_IN;`);
        const armoryV = Object.fromEntries(Object.keys(picks).map((cat) => [cat, plain(page.ctx.verdictFor(cat, page.ctx.PRODUCTS_BY_ID[picks[cat]]))]));
        // the /l/ page, over the saved row
        const share = shareModule(tables);
        const row = { platform_id: P320, gun_id: b.gun ? b.gun.id : null, parts_snapshot: Object.entries(picks).map(([cat, id]) => ({
          refId: id, category: cat, brand: 'Maker', variantId: cat === 'slide' ? (b.slideVariant || 'v-sigpro') : null })) };
        const data = await share.ArmoryShare.fitData(row);
        assert.ok(data, b.label + ': every read answered');
        const sctx = share.ArmoryShare.fitContext(row, data);
        const shareV = Object.fromEntries(row.parts_snapshot.map((p) => [p.category, plain(share.ArmoryShare.verdictForPart(p, sctx, data))]));
        for (const cat of ['optic', 'light', 'slide', 'frame']) {
          if (!(cat in picks)) continue;
          assert.deepEqual(shareV[cat], armoryV[cat], `${b.label} · ${cat} ${picks[cat]}`);
        }
      }
    }
  }
  // and the verdicts themselves, so parity is not two wrongs agreeing
  page.ctx.PICKS_IN = { optic: { productId: pro.id }, light: { productId: light1913.id } };
  page.ctx.GUN_IN = Object.assign({ platform_id: P320 }, xcarry);
  page.set(`STATE.gunMode = 'model'; STATE.gun = GUN_IN; STATE.picks = PICKS_IN;`);
  assert.equal(page.ctx.verdictFor('optic', page.ctx.PRODUCTS_BY_ID[pro.id]).key, 'flush');
  assert.equal(page.ctx.verdictFor('optic', page.ctx.PRODUCTS_BY_ID[rmr.id]).key, 'wont_fit');
  assert.equal(page.ctx.verdictFor('light', page.ctx.PRODUCTS_BY_ID[light1913.id]).key, 'flush');
  assert.equal(page.ctx.verdictFor('light', page.ctx.PRODUCTS_BY_ID[lightNoRow.id]).key, 'wont_fit');
});

test('/l/: a P365 build sends no P320 read (no housing_classes, light_compatibility or variant read)', async () => {
  const reads = [];
  const share = shareModule({});
  const inner = share.sb;
  share.sb = { from(t) { reads.push(t); return inner.from(t); } };
  await share.ArmoryShare.fitData({ platform_id: P365, gun_id: null, parts_snapshot: [{ refId: 'x', category: 'light', brand: 'M' }] });
  assert.deepEqual(reads.filter((t) => ['housing_classes', 'light_compatibility', 'product_variants'].includes(t)), []);
});

// ── "Fits your build": nothing for a P320 build ────────────────────────────
function fitLine(draft) {
  const ctx = { console, Promise };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['js/slide-fit.js', 'js/armory-fit.js']) vm.runInContext(read(f), ctx, { filename: f });
  const reads = [];
  ctx.sb = { from(t) { reads.push(t); const q = new Proxy({}, { get: (_x, k) => (k === 'then' ? undefined : () => q) }); return q; } };
  const line = { hidden: true, innerHTML: '', getAttribute: (k) => ({ 'data-product-id': 'some-optic', 'data-category': 'optic' })[k] };
  ctx.document = { getElementById: (id) => (id === 'build-fit-line' ? line : null) };
  ctx.localStorage = { getItem: (k) => (k === 'gf-armory-build-v2' ? JSON.stringify(draft) : null) };
  vm.runInContext(read('js/build-fit-line.js'), ctx, { filename: 'js/build-fit-line.js' });
  return { line, reads };
}

test('"Fits your build" renders nothing for a P320 build, and reads nothing', async () => {
  const p320 = fitLine({ platformId: P320, platformSlug: 'p320', gunId: GUN['p320-xcarry'].id, gunMode: 'model', picks: {} });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(p320.line.hidden, true);
  assert.equal(p320.line.innerHTML, '');
  assert.deepEqual(p320.reads, []);
  // a P365 draft (with or without the new slug) still asks for its rows
  for (const d of [{ platformId: P365, platformSlug: 'p365' }, { platformId: P365 }]) {
    const p365 = fitLine(Object.assign({ gunId: 'g', gunMode: 'model', picks: {} }, d));
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(p365.reads.includes('guns'), 'the P365 line still reads');
  }
});

// ── factory X-series + gun-level LCI, through the pages (2026-12-22) ───────
const XF = JSON.parse(read('scripts/fixtures/p320-x-series.json'));
const NO_COL = { error: { code: '42703', message: 'column does not exist' } };
// The Armory with the fixture's barrels and its aftermarket slide; the new facts
// arrive through the page's own loadXSeries().
async function xArmory({ gun = 'p320-xcarry', facts = {}, fits = {}, fail = null } = {}) {
  const page = armory();
  const { ctx, set } = page;
  catalog(page);
  ctx.XP = XF.barrels.map((b) => Object.assign(product(b.id, 'barrel', [P320]), { brand: b.brand, slug: b.slug, name: b.slug }))
    .concat(XF.slides.map((s) => Object.assign(product(s.id, 'slide', [P320]), { brand: s.brand })));
  ctx.XFX = plain(XF);
  set(`PRODUCTS = PRODUCTS.concat(XP); XP.forEach(function (p) { PRODUCTS_BY_ID[p.id] = p; });
       XFX.barrels.forEach(function (b) { SPEC.barrel[b.id] = Object.assign({ product_id: b.id }, b.spec); if (b.locks) BARREL_LOCKS[b.id] = b.locks.map(function (s) { return { slide: s }; }); });
       XFX.slides.forEach(function (s) { SPEC.slide[s.id] = Object.assign({ product_id: s.id }, s.spec); });`);
  ctx.GUNS_X = [Object.assign({ slide_comp_style: 'none', integrated_comp: false }, GUN[gun])];
  set('GUNS = GUNS_X;');
  const answer = { guns: [Object.assign({ id: GUN[gun].id }, facts)], barrel_specs: XF.barrels.map((b) => ({ product_id: b.id, fits_x_series_factory_slide: fits[b.slug] ?? null })) };
  ctx.sb.from = (t) => ({ select: () => Promise.resolve(fail || { data: answer[t] || [], error: null }) });
  await ctx.loadXSeries();
  set(`STATE.platform = PLATFORMS_BY_ID['${P320}']; STATE.gunMode = 'model'; STATE.gun = GUNS[0]; STATE.picks = {};`);
  return page;
}
const FAXON = XF.barrels[0], GGP = XF.barrels[1], L2D = XF.barrels[2];
const pick = (page, picks) => { page.ctx.PICKS_IN = Object.fromEntries(Object.entries(picks).map(([c, id]) => [c, { productId: id, variantId: id + '-v' }])); page.set('STATE.picks = PICKS_IN;'); };

test('Armory: a warned barrel stays pickable, reads "May not fit", and the bar says "Works, with a catch"', async () => {
  const page = await xArmory({ facts: { factory_x_series_slide: true }, fits: { [FAXON.slug]: false, [L2D.slug]: true } });
  const { ctx } = page;
  assert.ok(ctx.fittingOptions('barrel', ctx.buildCtx()).some((p) => p.id === FAXON.id), 'still offered');
  const card = ctx.partCardHtml('barrel', ctx.PRODUCTS_BY_ID[FAXON.id], ctx.cardMetaFor('barrel', ctx.PRODUCTS_BY_ID[FAXON.id], ctx.buildCtx()));
  assert.match(card, /<span class="fit-tag amber">May not fit<\/span>/);
  assert.match(card, /Faxon Firearms says this barrel doesn’t fit factory X-series slides/);
  assert.match(card, />Add to build<\/button>/);
  assert.doesNotMatch(card, />Fits</);
  pick(page, { barrel: FAXON.id });
  const issues = plain(ctx.fitIssues(ctx.buildCtx()));
  assert.equal(issues.length, 1);
  assert.equal(issues[0].lvl, 'warn');
  assert.match(issues[0].msg, /may not fit\. Faxon Firearms says/);
  // the maker that says nothing: a heads up
  pick(page, { barrel: GGP.id });
  assert.deepEqual(plain(ctx.fitIssues(ctx.buildCtx())).map((i) => i.lvl), ['info']);
  // an aftermarket slide clears it
  pick(page, { barrel: FAXON.id, slide: XF.slides[0].id });
  assert.deepEqual(plain(ctx.fitIssues(ctx.buildCtx())), []);
});

test('Armory: the count under an empty row never counts a warned barrel as a fit', async () => {
  const page = await xArmory({ facts: { factory_x_series_slide: true }, fits: { [FAXON.slug]: false } });
  page.set('stockRowFor = function () { return null; };');   // the count is drawn on a row with no stock part
  assert.match(page.ctx.slotRowHtml('barrel', page.ctx.buildCtx()), /2 fit, 1 may not/);
  const none = await xArmory({ facts: { factory_x_series_slide: false }, fits: { [FAXON.slug]: false } });
  none.set('stockRowFor = function () { return null; };');
  assert.match(none.ctx.slotRowHtml('barrel', none.ctx.buildCtx()), /3 fit(?!,)/);
});

test('Armory: before the migration (the reads fail) every barrel reads as it did', async () => {
  const page = await xArmory({ fail: NO_COL });
  for (const b of [FAXON, GGP, L2D]) assert.equal(page.ctx.verdictFor('barrel', page.ctx.PRODUCTS_BY_ID[b.id]).key, 'flush', b.slug);
});

test('/l/: the same X-series and LCI verdicts as the Armory; an outage gives no verdicts, a missing column says nothing', async () => {
  const cases = [
    { gun: 'p320-xcarry', facts: { factory_x_series_slide: true, has_lci: null }, b: FAXON, fits: false, key: 'warning' },
    { gun: 'p320-xcarry', facts: { factory_x_series_slide: true, has_lci: null }, b: GGP, fits: null, key: 'unconfirmed' },
    { gun: 'p320-m18', facts: { factory_x_series_slide: false, has_lci: true }, b: FAXON, fits: null, key: 'wont_fit' },
    // /l/ must read is_lci, or every barrel is refused once a stock slide has the lever
    { gun: 'p320-m18', facts: { factory_x_series_slide: false, has_lci: true }, b: L2D, fits: null, key: 'flush' },
  ];
  // a stub that, like PostgREST, answers only the columns asked for
  const strictSb = (tables, xErr) => ({ from(table) {
    const fl = []; let cols = '';
    const q = { select(c) { cols = c; return q; }, eq(c, v) { fl.push((r) => r[c] === v); return q; }, in(c, vs) { fl.push((r) => vs.includes(r[c])); return q; },
      then(res) {
        if (xErr && /x_series/.test(cols)) return Promise.resolve({ data: null, error: xErr }).then(res);
        const names = /[(:]/.test(cols) ? null : cols.split(',').map((s) => s.trim());
        const rows = (tables[table] || []).filter((r) => fl.every((f) => f(r))).map((r) => (names ? Object.fromEntries(names.map((n) => [n, r[n] ?? null])) : r));
        return Promise.resolve({ data: rows, error: null }).then(res);
      } };
    return q;
  } });
  for (const c of cases) {
    const page = await xArmory({ gun: c.gun, facts: c.facts, fits: { [c.b.slug]: c.fits } });
    const want = plain(page.ctx.verdictFor('barrel', page.ctx.PRODUCTS_BY_ID[c.b.id]));
    assert.equal(want.key, c.key, c.b.slug + ' in the Armory');
    const tables = { platforms: [{ id: P320, slug: 'p320' }], housing_classes: FX.housing_classes,
      guns: [{ ...GUN[c.gun], slide_comp_style: 'none', integrated_comp: false, ...c.facts }],
      barrel_specs: [{ product_id: c.b.id, ...c.b.spec, fits_x_series_factory_slide: c.fits }] };
    const row = { platform_id: P320, gun_id: GUN[c.gun].id, parts_snapshot: [{ refId: c.b.id, category: 'barrel', brand: c.b.brand, name: c.b.slug }] };
    const share = shareModule({});
    share.sb = strictSb(tables);
    const data = await share.ArmoryShare.fitData(row);
    assert.deepEqual(plain(share.ArmoryShare.verdictForPart(row.parts_snapshot[0], share.ArmoryShare.fitContext(row, data), data)), want, c.b.slug + ' on /l/');
    if (c.key === 'warning') {
      const bar = { innerHTML: '' }, slot = { innerHTML: '' };
      share.ArmoryShare.renderFit(row, data, { querySelector: () => slot, getElementById: () => bar });
      assert.match(slot.innerHTML, /fit-tag amber">May not fit/);
      assert.match(bar.innerHTML, /Needs attention[\s\S]*Works, with a catch[\s\S]*may not fit\. Faxon Firearms says/);
    }
    share.sb = strictSb(tables, { code: '42703' });
    assert.ok(await share.ArmoryShare.fitData(row), 'a missing column still answers');
    share.sb = strictSb(tables, { code: '57014' });
    assert.equal(await share.ArmoryShare.fitData(row), null, 'any other failure gives no verdicts');
  }
});
