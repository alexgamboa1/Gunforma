// js/armory-fit.js — the P320 rules (prompt rev 5 §3c–3e), pinned over
// production rows (scripts/fixtures/p320-fit.json, read 2026-12-10).
//
// WHY: a wrong fit verdict looks like a normal tag. An RMR shown as fitting
// a PRO-cut slide, a light shown for a grip module with no rail, or a 3.6"
// slide shown as fitting a Compact grip would all render cleanly and be wrong.
// The P365 half is pinned too: one XMacro build's verdicts are the literals
// the module gave before these rules existed (read off origin/main
// 2026-12-10), so a P320 branch leaking into the P365 fails here.
//
// Run: node --test scripts/armory-fit-p320.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FX = JSON.parse(readFileSync(join(ROOT, 'scripts/fixtures/p320-fit.json'), 'utf8'));
const sandbox = { console };
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const f of ['js/slide-fit.js', 'js/optic-cuts.js', 'js/armory-fit.js']) {
  vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), sandbox, { filename: f });
}
const AF = sandbox.ArmoryFit;
// objects built inside the VM carry its realm's prototypes; compare as data
const plain = (x) => JSON.parse(JSON.stringify(x));
const plainNote = (x) => (x == null ? x : plain(x));

// ── the stubbed catalog, from the fixture ──────────────────────────────────
const GUN = Object.fromEntries(FX.guns.map((g) => [g.slug, g]));
const CUTS = {};
FX.gun_optic_cuts.forEach((c) => { (CUTS[c.gun_id] = CUTS[c.gun_id] || []).push(c); });
const CUT_FP = {};
FX.optic_cut_footprints.forEach((m) => { (CUT_FP[m.optic_cut] = CUT_FP[m.optic_cut] || {})[m.footprint_id] = m.fit; });
const HOUSING = Object.fromEntries(FX.housing_classes.map((h) => [h.housing_class, { min: Number(h.min_slide_length_in), name: h.display_name }]));
const LIGHT_ROWS = [];
FX.lights.filter((l) => l.p320).forEach((l) => FX.guns.forEach((g) => LIGHT_ROWS.push({ light_product_id: l.id, gun_id: g.id, rail_type: '1913' })));
const PRO = new Set(FX.pro_pocket_optics);
const NEGATIVE = FX.optics.filter((o) => !PRO.has(o.slug));
// RMR, RMSc and SIG-LOC footprints are among the negatives the prompt names
const fpOf = (cut) => Object.keys(CUT_FP[cut] || {});
for (const cut of ['rmr', 'rmsc', 'sig-loc-compact']) {
  assert.ok(NEGATIVE.some((o) => fpOf(cut).includes(o.footprint_id)), cut + ' negatives present');
}

// fake P320 parts (no real P320 slide or grip exists yet)
const SLIDE = (len, cut) => AF.slideRef({ id: 'slide-' + len + '-' + cut, brand: 'Test' },
  { slide_length_in: String(len), barrel_length_in: String(len) }, null, cut === undefined ? null : { optic_cut: cut });
const GRIP = (hc, rail) => ({ product: { id: 'grip-' + hc + '-' + rail, brand: 'Test' }, spec: { housing_class: hc, grip_rail_type: rail }, fitRow: { fit_tier: null } });

function ctx({ gun = null, fcu = false, slide, grip = null } = {}) {
  const g = gun ? GUN[gun] : null;
  return {
    tierMode: false, platform: 'p320', gun: g, fcu,
    slide: slide !== undefined ? slide : (g ? AF.stockSlideRef(g, CUTS[g.id] || null) : null),
    grip, gripHC: null, stockGripProduct: null, barrel: null, comp: null,
    optics: { cutFootprints: CUT_FP, footprintName: () => null },
    housing: HOUSING,
    lights: AF.lightIndex(LIGHT_ROWS, g ? g.id : null),
  };
}
const fittingOptics = (c) => FX.optics.filter((o) => AF.opticVerdict({ footprintId: o.footprint_id }, c).key === 'flush').map((o) => o.slug).sort();
const fittingLights = (c, { showDiscontinued = false } = {}) => FX.lights
  .filter((l) => showDiscontinued || !l.discontinued)
  .filter((l) => AF.lightVerdict(l.id, c).key === 'flush').map((l) => l.slug).sort();
const PRO_SORTED = [...PRO].sort();
const LIVE_1913 = FX.lights.filter((l) => l.p320 && !l.discontinued).map((l) => l.slug).sort();
const ALL_1913 = FX.lights.filter((l) => l.p320).map((l) => l.slug).sort();
const GUNS = ['p320-compact', 'p320-xcompact', 'p320-m18', 'p320-xcarry', 'p320-xcarry-legion'];

// ── 3e: slide on grip ──────────────────────────────────────────────────────
test('3e: slide fits when slide_length_in >= the grip class minimum (stock grip, then a picked grip)', () => {
  // stock grip: 3.6 fits the XCompact only; 3.9 fits all five
  const want36 = { 'p320-compact': 'wont_fit', 'p320-xcompact': 'flush', 'p320-m18': 'wont_fit', 'p320-xcarry': 'wont_fit', 'p320-xcarry-legion': 'wont_fit' };
  for (const g of GUNS) {
    assert.equal(AF.slideVerdict(SLIDE(3.6, 'sig-pro'), ctx({ gun: g })).key, want36[g], '3.6 on ' + g);
    assert.equal(AF.slideVerdict(SLIDE(3.9, 'sig-pro'), ctx({ gun: g })).key, 'flush', '3.9 on ' + g);
  }
  // a picked grip wins over the stock class, on a gun build and on FCU
  for (const base of [{ gun: 'p320-xcarry' }, { fcu: true }]) {
    assert.equal(AF.slideVerdict(SLIDE(3.6), ctx({ ...base, grip: GRIP('p320-xcompact', 'picatinny') })).key, 'flush');
    assert.equal(AF.slideVerdict(SLIDE(3.6), ctx({ ...base, grip: GRIP('p320-compact', 'picatinny') })).key, 'wont_fit');
    assert.equal(AF.slideVerdict(SLIDE(3.9), ctx({ ...base, grip: GRIP('p320-xcompact', 'picatinny') })).key, 'flush');
    assert.equal(AF.slideVerdict(SLIDE(3.9), ctx({ ...base, grip: GRIP('p320-compact', 'picatinny') })).key, 'flush');
  }
  const why = AF.slideVerdict(SLIDE(3.6), ctx({ gun: 'p320-compact' })).reason;
  assert.match(why, /P320 Compact grip module needs a 3\.9" slide or longer, and this slide is 3\.6"/);
  // FCU, no grip: no verdict
  assert.equal(AF.slideVerdict(SLIDE(3.6), ctx({ fcu: true })).key, 'na');
});

test('3e: picking a grip after a slide re-checks the slide (the grip list reads the same rule)', () => {
  const c = ctx({ fcu: true, slide: SLIDE(3.6) });
  assert.equal(AF.gripVerdict({ fit_tier: null }, c, { housing_class: 'p320-compact' }).key, 'wont_fit');
  assert.equal(AF.gripVerdict({ fit_tier: null }, c, { housing_class: 'p320-xcompact' }).key, 'flush');
  assert.match(AF.gripVerdict({ fit_tier: null }, c, { housing_class: 'p320-carry' }).reason, /needs a 3\.9" slide or longer, and your slide is 3\.6"/);
  // stock grip row (gripSpec undefined) against a picked slide
  assert.equal(AF.gripVerdict({ fit_tier: null }, ctx({ gun: 'p320-m18', slide: SLIDE(3.6) })).key, 'wont_fit');
  // FCU with no slide: nothing to check
  assert.equal(AF.gripVerdict({ fit_tier: null }, ctx({ fcu: true }), { housing_class: 'p320-compact' }).key, 'na');
});

// ── 3e (rev 6): grip modules offered ──────────────────────────────────────
const CLASSES = ['p320-xcompact', 'p320-compact', 'p320-carry', 'p320-xcarry'];
const offered = (c) => CLASSES.filter((hc) => AF.gripOffered({ housing_class: hc, grip_rail_type: 'picatinny' }, c));

test('3e: a P320 build offers any grip its slide fits — 3.9 → all four classes, 3.6 → XCompact only, FCU no slide → all', () => {
  const want = { 'p320-compact': CLASSES, 'p320-xcompact': ['p320-xcompact'], 'p320-m18': CLASSES, 'p320-xcarry': CLASSES, 'p320-xcarry-legion': CLASSES };
  for (const g of GUNS) assert.deepEqual(offered(ctx({ gun: g })), want[g], g + ' (stock slide)');
  // a picked slide's length wins over the stock one, both ways
  assert.deepEqual(offered(ctx({ gun: 'p320-xcarry', slide: SLIDE(3.6, 'sig-pro') })), ['p320-xcompact']);
  assert.deepEqual(offered(ctx({ gun: 'p320-xcompact', slide: SLIDE(3.9, 'sig-pro') })), CLASSES);
  assert.deepEqual(offered(ctx({ fcu: true, slide: SLIDE(3.6) })), ['p320-xcompact']);
  assert.deepEqual(offered(ctx({ fcu: true })), CLASSES, 'FCU with no slide: every grip');
  // a grip whose class or spec is unknown is offered, unjudged
  assert.equal(AF.gripOffered(null, ctx({ gun: 'p320-xcompact' })), true);
  assert.equal(AF.gripOffered({ housing_class: 'not-a-class' }, ctx({ gun: 'p320-xcompact' })), true);
  // the list and the tags agree: offered ⇔ not wont_fit
  for (const g of GUNS) for (const hc of CLASSES) {
    const c = ctx({ gun: g });
    assert.equal(AF.gripOffered({ housing_class: hc }, c), AF.gripVerdict(null, c, { housing_class: hc }).key !== 'wont_fit', g + ' / ' + hc);
  }
});

// ── 3c: optics ─────────────────────────────────────────────────────────────
test('3c: every gun build (stock sig-pro cut) fits exactly the 15 PRO-pocket optics, none of the negatives', () => {
  for (const g of GUNS) {
    assert.deepEqual(fittingOptics(ctx({ gun: g })), PRO_SORTED, g);
    assert.equal(AF.opticNote(ctx({ gun: g })), null, g + ': no line');
  }
  // by product id too
  const ids = FX.optics.filter((o) => AF.opticVerdict({ footprintId: o.footprint_id }, ctx({ gun: 'p320-xcarry' })).key === 'flush').map((o) => o.id).sort();
  assert.deepEqual(ids, FX.optics.filter((o) => PRO.has(o.slug)).map((o) => o.id).sort());
  assert.equal(ids.length, 15);
});

test('3c: a picked slide is judged by its variant cut: sig-pro, none, or no cut recorded', () => {
  for (const base of [{ gun: 'p320-compact' }, { fcu: true }]) {
    assert.deepEqual(fittingOptics(ctx({ ...base, slide: SLIDE(3.9, 'sig-pro') })), PRO_SORTED);
    const none = ctx({ ...base, slide: SLIDE(3.9, 'none') });
    assert.deepEqual(fittingOptics(none), []);
    assert.deepEqual(plainNote(AF.opticNote(none)), { kind: 'no-cut', text: 'No optic cut on this slide.' });
    const gap = ctx({ ...base, slide: SLIDE(3.9) });
    assert.deepEqual(fittingOptics(gap), []);
    assert.equal(AF.opticVerdict({ footprintId: FX.optics[0].footprint_id }, gap).key, 'na', 'no cut recorded: no tag');
    assert.deepEqual(plainNote(AF.opticNote(gap)), { kind: 'data-gap', text: null }, 'the page keeps its Data gap line');
  }
});

test('3c: FCU with no slide: no verdict, "Pick a slide…"; the Compact before the migration: no optics', () => {
  const fcu = ctx({ fcu: true });
  assert.ok(FX.optics.every((o) => AF.opticVerdict({ footprintId: o.footprint_id }, fcu).key === 'na'));
  assert.deepEqual(plainNote(AF.opticNote(fcu)), { kind: 'pick-slide', text: 'Pick a slide to see which optics fit.' });
  // today's production row for the Compact, before 20261210200000 is pushed
  const g = GUN['p320-compact'];
  const pre = Object.assign(ctx({ gun: 'p320-compact' }), { slide: AF.stockSlideRef(g, [{ gun_id: g.id, optic_cut: 'none', applies_to: 'default' }]) });
  assert.deepEqual(fittingOptics(pre), []);
  assert.equal(AF.opticNote(pre).text, 'No optic cut on this slide.');
});

// ── 3d: lights ─────────────────────────────────────────────────────────────
test('3d: a gun build, no grip: the gun’s own rows, each light once; no-row lights excluded', () => {
  for (const g of GUNS) {
    assert.deepEqual(fittingLights(ctx({ gun: g })), LIVE_1913, g);
    assert.equal(fittingLights(ctx({ gun: g })).length, 25);
    assert.equal(fittingLights(ctx({ gun: g }), { showDiscontinued: true }).length, 28);
  }
  const noRow = FX.lights.find((l) => !l.p320 && !l.discontinued);
  assert.equal(AF.lightVerdict(noRow.id, ctx({ gun: 'p320-m18' })).key, 'wont_fit');
});

test('3d: a picked grip decides: picatinny → the distinct 1913 lights; none → no lights + its line', () => {
  for (const base of [{ gun: 'p320-compact' }, { fcu: true }]) {
    const pic = ctx({ ...base, grip: GRIP('p320-compact', 'picatinny') });
    assert.deepEqual(fittingLights(pic, { showDiscontinued: true }), ALL_1913);
    assert.equal(AF.lightNote(pic), null);
    const bare = ctx({ ...base, grip: GRIP('p320-compact', 'none') });
    assert.deepEqual(fittingLights(bare, { showDiscontinued: true }), []);
    assert.deepEqual(plainNote(AF.lightNote(bare)), { kind: 'no-rail', text: 'This grip module has no rail.' });
    assert.equal(AF.lightVerdict(FX.lights[0].id, bare).reason, 'This grip module has no rail.');
    // any other rail type: no verdict at all
    const prop = ctx({ ...base, grip: GRIP('p320-compact', 'proprietary') });
    assert.ok(FX.lights.every((l) => AF.lightVerdict(l.id, prop).key === 'na'));
  }
});

test('3d: FCU, no grip: no verdict, "Pick a grip module…"', () => {
  const fcu = ctx({ fcu: true });
  assert.ok(FX.lights.every((l) => AF.lightVerdict(l.id, fcu).key === 'na'));
  assert.deepEqual(plainNote(AF.lightNote(fcu)), { kind: 'pick-grip', text: 'Pick a grip module to see which lights fit.' });
});

// ── the P365 is untouched ──────────────────────────────────────────────────
test('P365: an XMacro build reads exactly as before the P320 rules (literals from origin/main)', () => {
  const XMACRO = { id: 'g-xm', slug: 'p365-xmacro', name: 'P365 XMacro', housing_class: 'xmacro', barrel_length_in: '3.7',
    slide_length_in: '3.7', integrated_comp: false, grip_fit_tier: 'xmacro', slide_fit_tier: 'xmacro', slide_comp_style: 'none' };
  const cuts = [{ optic_cut: 'rmsc', applies_to: 'default' }];
  const c = {
    tierMode: true, platform: 'p365', gun: XMACRO, fcu: false,
    slide: AF.stockSlideRef(XMACRO, cuts), grip: null, gripHC: null, stockGripProduct: null, barrel: null, comp: null,
    optics: { cutFootprints: CUT_FP, footprintName: () => 'RMR' },
    housing: HOUSING, lights: AF.lightIndex(LIGHT_ROWS, null),
  };
  const pick = (v) => [v.key, v.label, v.reason];
  assert.deepEqual(pick(AF.opticVerdict({ footprintId: '9755f5fd-6201-407d-9f76-eb57495e1fd3' }, c)), ['flush', 'Fits your slide’s cut', '']);
  assert.deepEqual(pick(AF.opticVerdict({ footprintId: '7f029c2e-9551-4a2f-b9c3-81ce51e10a97' }, c)),
    ['wont_fit', 'Won’t fit', 'Your stock slide’s rmsc cut doesn’t take the RMR footprint.']);
  // an aftermarket slide: no tag, and the page's "Data gap" line (opticNote is P320-only)
  const after = Object.assign({}, c, { slide: AF.slideRef({ id: 's', brand: 'X' }, { slide_length_in: '3.7', barrel_length_in: '3.7' }, { fit_tier: 'xmacro', comp_style: 'none' }, { optic_cut: 'rmsc' }) });
  assert.equal(AF.opticVerdict({ footprintId: '9755f5fd-6201-407d-9f76-eb57495e1fd3' }, after).key, 'na');
  assert.equal(AF.opticNote(after), null);
  // lights: no verdict on the P365 (platform-tagged list, unchanged)
  assert.ok(FX.lights.every((l) => AF.lightVerdict(l.id, c).key === 'na'));
  assert.equal(AF.lightNote(c), null);
  // slide fit goes through SlideFit, as before
  assert.deepEqual(pick(AF.slideVerdict(AF.slideRef({ id: 's', brand: 'X' }, { slide_length_in: '3.7', barrel_length_in: '3.7' }, { fit_tier: 'xmacro', comp_style: 'none' }), c)),
    ['flush', 'Flush', '']);
  assert.deepEqual(pick(AF.gripVerdict({ fit_tier: 'fuse' }, c)).slice(0, 2), ['needs_comp', 'Needs comp']);
  // grips offered: the P320 rule never touches the P365 (its own filter decides)
  assert.equal(AF.gripOffered({ housing_class: 'fuse' }, c), true);
  assert.equal(AF.gripOffered({ housing_class: 'p365' }, Object.assign({}, c, { slide: AF.stockSlideRef(Object.assign({}, XMACRO, { slide_length_in: '3.1' })) })), true);
});

// ── several cuts per slide variant (2026-12-14) ────────────────────────────
// A picked slide fits an optic when ANY of its cuts does, and the line names
// the cut. The cut set comes from variant_optic_cuts (the variant's
// optic_cuts array); before that table is read, [optic_cut].
const CUT_NAMES = Object.fromEntries(FX.optic_cuts.map((c) => [c.optic_cut, c.display_name]));
const FP_RMR = '7f029c2e-9551-4a2f-b9c3-81ce51e10a97', FP_DPP = '5557248a-ef8b-41c5-909c-a68798edcb61', FP_ACRO = 'b9fa0fd7-9b80-4e0c-9365-dd33313f3437';
const MULTI = (cuts) => AF.slideRef({ id: 'ki-v1', brand: 'Killer Innovations' }, { slide_length_in: '3.9', barrel_length_in: '3.9' }, null,
  { id: 'v1', optic_cut: cuts[0], optic_cuts: cuts });
function multiCtx(slide) {
  return Object.assign(ctx({ gun: 'p320-compact' }), { slide,
    optics: { cutFootprints: CUT_FP, cutNames: CUT_NAMES, footprintName: (id) => ({ [FP_ACRO]: 'Aimpoint ACRO' })[id] || null } });
}
const verdict = (fp, c) => plain(AF.opticVerdict({ footprintId: fp }, c));

test('several cuts: an RMR + DeltaPoint Pro slide fits an RMR optic and a DeltaPoint Pro optic, each naming its cut', () => {
  const c = multiCtx(MULTI(['rmr', 'delta-point']));
  assert.equal(FX.optics.filter((o) => o.footprint_id === FP_RMR).length > 0, true, 'the fixture has RMR-footprint optics');
  assert.equal(FX.optics.filter((o) => o.footprint_id === FP_DPP).length > 0, true, 'and DeltaPoint Pro ones');
  const rmr = verdict(FP_RMR, c), dpp = verdict(FP_DPP, c);
  assert.deepEqual([rmr.key, rmr.label], ['flush', 'Fits via RMR cut']);
  assert.deepEqual([dpp.key, dpp.label], ['flush', 'Fits via DeltaPoint Pro cut']);
  // the order of the set does not change the answer
  const c2 = multiCtx(MULTI(['delta-point', 'rmr']));
  assert.equal(verdict(FP_RMR, c2).label, 'Fits via RMR cut');
  assert.equal(verdict(FP_DPP, c2).label, 'Fits via DeltaPoint Pro cut');
  // every fixture optic on either footprint fits; nothing else does
  const fits = FX.optics.filter((o) => AF.opticVerdict({ footprintId: o.footprint_id }, c).key === 'flush');
  assert.ok(fits.length > 0);
  assert.ok(fits.every((o) => o.footprint_id === FP_RMR || o.footprint_id === FP_DPP));
});

test('several cuts: an optic matching neither cut is a clear no, naming both cuts', () => {
  const c = multiCtx(MULTI(['rmr', 'delta-point']));
  const no = verdict(FP_ACRO, c);
  assert.equal(no.key, 'wont_fit');
  assert.equal(no.reason, 'None of your slide’s cuts (RMR cut, DeltaPoint Pro cut) takes the Aimpoint ACRO footprint.');
});

test('several cuts: direct beats a plate, and a plate-only fit names its cut', () => {
  // ki-multi takes the DeltaPoint Pro footprint by plate; delta-point directly
  const both = multiCtx(MULTI(['ki-multi', 'delta-point']));
  assert.equal(verdict(FP_DPP, both).label, 'Fits via DeltaPoint Pro cut');
  const plate = multiCtx(MULTI(['ki-multi', 'rmrcc']));
  assert.equal(verdict(FP_RMR, plate).label, 'Fits with adapter plate via Killer Innovations Multi-Optic cut');
});

test('one cut: unchanged wording; a SIG PRO name is never "cut cut"; the picked slide never borrows the gun\'s cuts', () => {
  const one = multiCtx(MULTI(['rmr']));
  assert.deepEqual([verdict(FP_RMR, one).key, verdict(FP_RMR, one).label], ['flush', 'Fits your slide’s cut']);
  // the Compact's own sig-pro cut takes the DeltaPoint Pro; an RMR-only
  // aftermarket slide on it does not (#327: the slide's own cut decides)
  assert.equal(verdict(FP_DPP, one).key, 'wont_fit');
  const pro = multiCtx(MULTI(['sig-pro', 'rmr']));
  assert.equal(verdict(FP_DPP, pro).label, 'Fits via SIG PRO cut (P320)');
  // the old shape — a variant read with optic_cut only — is one cut
  const old = Object.assign(multiCtx(null), { slide: AF.slideRef({ id: 's' }, { slide_length_in: '3.9', barrel_length_in: '3.9' }, null, { optic_cut: 'rmr' }) });
  assert.deepEqual(plain(old.slide.variantCuts), ['rmr']);
});

test('the live P320 slide variants read as their one cut after the backfill (fixture)', () => {
  for (const v of FX.p320_slide_variants) {
    const s = AF.slideRef({ id: v.product }, { slide_length_in: '3.9', barrel_length_in: '3.9' }, null, v);
    assert.deepEqual(plain(s.variantCuts), [v.optic_cut], v.product);
    assert.deepEqual(plain(s.variantCuts), v.optic_cuts, v.product);
  }
});

// ── factory X-series slides + the gun-level LCI lever (2026-12-22) ─────────
// Real barrel and slide rows; the three new facts are set per case, because
// the columns hold no data when they land.
const XF = JSON.parse(readFileSync(join(ROOT, 'scripts/fixtures/p320-x-series.json'), 'utf8'));
const xb = (slug, fitsX, over) => {
  const r = XF.barrels.find((b) => b.slug === slug);
  return { spec: { ...r.spec, fits_x_series_factory_slide: fitsX, ...over }, locks: r.locks && r.locks.map((slide) => ({ slide })), brand: r.brand };
};
const FAXON = 'faxon-match-flame-fluted-p320c-3-9-barrel';
const AXIOM = XF.slides[0];
const axiomRef = () => AF.slideRef({ id: AXIOM.id, brand: AXIOM.brand }, AXIOM.spec, AXIOM.spec);
const stockCtx = (slug, facts) => {
  const g = Object.assign({}, GUN[slug], facts);
  return Object.assign(ctx({ gun: slug }), { gun: g, slide: AF.stockSlideRef(g, null) });
};
const X_NO = 'Faxon Firearms says this barrel doesn’t fit factory X-series slides (X-Carry, X-Compact). It fits aftermarket slides. Older factory slides are the usual problem.';
const X_UNSTATED = 'Maker doesn’t say whether it fits factory X-series slides.';

test('X-series: every gun value × barrel value on a stock slide', () => {
  const want = {
    'true/false': ['warning', X_NO], 'true/null': ['unconfirmed', X_UNSTATED], 'true/true': ['flush', ''],
    'null/false': ['unconfirmed', X_NO], 'null/null': ['flush', ''], 'null/true': ['flush', ''],
    'false/false': ['flush', ''], 'false/null': ['flush', ''], 'false/true': ['flush', ''],
  };
  for (const g of [true, null, false]) for (const b of [false, null, true]) {
    const got = AF.barrelVerdict(xb(FAXON, b), stockCtx('p320-xcarry', { factory_x_series_slide: g }));
    assert.deepEqual([got.key, got.reason], want[g + '/' + b], 'gun ' + g + ' / barrel ' + b);
  }
  // before the migration neither field exists: exactly a plain "Fits"
  assert.equal(AF.barrelVerdict(xb(FAXON, undefined), stockCtx('p320-xcarry', {})).key, 'flush');
});

test('X-series: the warning can be picked, is never "ok" and never reads "Fits"', () => {
  const w = AF.barrelVerdict(xb(FAXON, false), stockCtx('p320-xcarry', { factory_x_series_slide: true }));
  assert.deepEqual([w.label, w.color, w.selectable, w.ok], ['May not fit', 'amber', true, false]);
});

test('X-series: an aftermarket slide is never asked, on the same gun or an FCU build', () => {
  for (const fits of [false, null, true]) {
    const c = Object.assign(stockCtx('p320-xcarry', { factory_x_series_slide: true }), { slide: axiomRef() });
    assert.equal(AF.barrelVerdict(xb(FAXON, fits), c).key, 'flush');
    assert.equal(AF.barrelVerdict(xb(FAXON, fits), ctx({ fcu: true, slide: axiomRef() })).key, 'flush');
    assert.equal(AF.slideVerdict(axiomRef(), Object.assign({}, c, { barrel: xb(FAXON, fits) })).key, 'flush');
  }
});

test('X-series: a refusal outranks the warning (length, a maker lock, the slide on the grip)', () => {
  const c = stockCtx('p320-xcarry', { factory_x_series_slide: true });
  assert.equal(AF.barrelVerdict(xb(FAXON, false, { barrel_length_in: '3.6' }), c).key, 'wont_fit');
  assert.equal(AF.barrelVerdict(xb('norsso-n320c-3-9-c-port-barrel-p320', false), c).key, 'wont_fit');
  const xc = stockCtx('p320-xcompact', { factory_x_series_slide: true });
  const b36 = xb(FAXON, false, { barrel_length_in: '3.6' });
  assert.equal(AF.slideVerdict(xc.slide, Object.assign({}, xc, { barrel: b36 })).key, 'warning', 'the stock slide row carries the same note');
  assert.equal(AF.slideVerdict(xc.slide, Object.assign({}, xc, { barrel: b36, grip: GRIP('p320-carry', 'picatinny') })).key, 'wont_fit');
});

test('gun has_lci: a stock M18 slide with the lever refuses a barrel without the cut; null and false check nothing', () => {
  const lever = stockCtx('p320-m18', { has_lci: true });
  const no = AF.barrelVerdict(xb(FAXON, null), lever);
  assert.equal(no.key, 'wont_fit');
  assert.match(no.reason, /loaded chamber indicator lever, and this barrel has no LCI cut/);
  assert.equal(AF.barrelVerdict(xb('l2d-combat-p320c-3-9-fluted-threaded-barrel', null), lever).key, 'flush', 'a barrel with the cut fits');
  for (const h of [null, false, undefined]) assert.deepEqual(plain(AF.barrelVerdict(xb(FAXON, null), stockCtx('p320-m18', { has_lci: h }))),
    plain(AF.barrelVerdict(xb(FAXON, null), stockCtx('p320-m18', {}))));
});

test('X-series: a P365 build never asks, even with the fields set', () => {
  const g = { slug: 'p365-xmacro', name: 'P365 XMacro', housing_class: 'xmacro', barrel_length_in: '3.7', slide_length_in: '3.7', integrated_comp: false,
    grip_fit_tier: 'xmacro', slide_fit_tier: 'xmacro', slide_comp_style: 'none' };
  const c = (facts) => { const gg = { ...g, ...facts }; return { tierMode: true, platform: 'p365', gun: gg, fcu: false, slide: AF.stockSlideRef(gg), grip: null, barrel: null, comp: null }; };
  const b = (f) => xb(FAXON, f, { barrel_length_in: '3.7' });
  for (const f of [false, null, true]) {
    assert.deepEqual(plain(AF.barrelVerdict(b(f), c({ factory_x_series_slide: true }))), plain(AF.barrelVerdict(b(undefined), c({}))));
    assert.deepEqual(plain(AF.slideVerdict(c({}).slide, { ...c({ factory_x_series_slide: true }), barrel: b(f) })), plain(AF.slideVerdict(c({}).slide, { ...c({}), barrel: b(undefined) })));
  }
});
