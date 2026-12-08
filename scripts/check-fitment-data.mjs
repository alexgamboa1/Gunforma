#!/usr/bin/env node
// check-fitment-data — the slide/barrel/platform data invariants, asserted
// against the LIVE database (2026-11-16, the slide comp/porting cleanup).
//
// WHY IT IS NOT A BUILD CHECK: these are facts about production rows, and
// the build cannot see the database — the same reasoning as
// check-routes.mjs. It runs from .github/workflows/check-routes.yml, on the
// schedule and on demand. Guards 1, 2 and 4 are ALSO CHECK constraints on
// slide_specs (20261116200200_slide_port_guards.sql), which catch a bad
// write at write time; this script is the cross-row half (3, 5, 6) plus a
// second witness for the single-row three.
//
// The six:
//   1. slide longer than its barrel  -> comp_style = 'short_barrel'
//   2. equal lengths + port_style    -> comp_style = 'ported_barrel'
//   3. every slide with a port_style has a barrel lock OR barrel_included
//   4. port_count is null  <=>  port_style is null
//      (also the backstop for spec_field_rules' port_count scope, which
//      can only name a value LIST of styles)
//   5. every barrel_slide_requirements row has a non-empty source
//   6. (platform_id, slide_length_in) is 1:1 with slide_class, fit_tier
//      and required_spring_weight
//   7. no (barrel, slide) pair the view calls 'fits' violates the slide's
//      own rules: a threaded barrel on threaded_barrel_ok FALSE, a ported
//      barrel on ported_barrel_ok FALSE, mismatched bore profiles, or (since
//      2026-12-07) a barrel without the LCI cut on a slide with has_lci TRUE
//      (2026-11-17, the fit-rules view change — watched failing against
//      the pre-fix view, which called 3 threaded barrels 'fits' on every
//      thread-refusing slide and 4 standard barrels 'fits' on the bull
//      set). The bore columns are read tolerantly so the run between the
//      code deploy and the migration fails on the DATA, never on a 400.
//   8. P365 and P320 parts never match (2026-12-08, platform isolation):
//      no row of v_slide_frame_fit, v_barrel_slide_fit or
//      v_comp_barrel_fit pairs two products that share no platform in
//      product_platforms. The views drop such pairs by construction
//      (20261209120000_platform_isolation.sql); this is the second witness.
//   9. every spec sheet sits on a platform its product is listed for: a
//      slide's or barrel's platform_id, and a grip module's housing class
//      platform, are in the product's product_platforms. Triggers refuse a
//      bad write; this catches a class or listing changed some other way.
//      housing_classes.platform_id arrives with that migration and is read
//      tolerantly: before it, the grip half is skipped, never a 400.
//
// A NULL slide/barrel length is reported as its own failure here — the
// CHECK constraints deliberately pass it (an unrecorded length is
// unjudged), so this is where one would otherwise hide forever.

const SB_URL  = 'https://lagjjcpclvzrjlrswojt.supabase.co';
const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxhZ2pqY3BjbHZ6cmpscnN3b2p0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODUzODY1MDAsImV4cCI6MjEwMDk2MjUwMH0.sxOq3pWnK2k60rE-w6in2rcuWyQOT3ngrsAzY0VcVY4';

async function rows(path) {
  const res = await fetch(SB_URL + '/rest/v1/' + path, {
    headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON },
  });
  if (!res.ok) throw new Error('PostgREST ' + res.status + ' for ' + path);
  const body = await res.json();
  if (!Array.isArray(body)) throw new Error('non-array body for ' + path);
  return body;
}

const failures = [];
const fail = (msg) => failures.push(msg);

const [slides, locks, products] = await Promise.all([
  rows('slide_specs?select=product_id,slide_length_in,barrel_length_in,comp_style,port_style,port_count,platform_id,slide_class,fit_tier,required_spring_weight,barrel_included'),
  rows('barrel_slide_requirements?select=barrel_product_id,slide_product_id,source'),
  rows('products?select=id,slug&category=in.(slide,barrel)'),
]);

const slug = (() => {
  const by = new Map(products.map((p) => [p.id, p.slug]));
  return (id) => by.get(id) || id;
})();

if (slides.length === 0) fail('slide_specs returned zero rows — the read itself is wrong');

const lockedSlides = new Set(locks.map((l) => l.slide_product_id));

for (const s of slides) {
  const name = slug(s.product_id);
  const sl = s.slide_length_in == null ? null : Number(s.slide_length_in);
  const bl = s.barrel_length_in == null ? null : Number(s.barrel_length_in);

  // The DB CHECKs pass a null length on purpose; here it is a finding.
  if (sl == null || bl == null) {
    fail(name + ': slide_length_in or barrel_length_in is null — unjudgeable row');
    continue;
  }
  // Guard 1
  if (sl > bl && s.comp_style !== 'short_barrel') {
    fail(name + ': slide ' + sl + '" over barrel ' + bl + '" but comp_style is ' + s.comp_style + ', not short_barrel');
  }
  // Guard 2
  if (sl === bl && s.port_style != null && s.comp_style !== 'ported_barrel') {
    fail(name + ': equal lengths with port_style ' + s.port_style + ' but comp_style is ' + s.comp_style + ', not ported_barrel');
  }
  // Guard 3
  if (s.port_style != null && !lockedSlides.has(s.product_id) && s.barrel_included !== true) {
    fail(name + ': ported (' + s.port_style + ') with no barrel lock and no included barrel — nothing feeds its ports');
  }
  // Guard 4
  if ((s.port_count == null) !== (s.port_style == null)) {
    fail(name + ': port_count ' + s.port_count + ' with port_style ' + s.port_style + ' — the pair must be set or null together');
  }
}

// Guard 5
for (const l of locks) {
  if (l.source == null || String(l.source).trim() === '') {
    fail('barrel_slide_requirements ' + slug(l.barrel_product_id) + ' -> ' + slug(l.slide_product_id) + ': no source');
  }
}

// Guard 6
// A NULL fit_tier is its own failure (2026-11-18): add-part saved four
// Norsso bull sets with slide_class derived and fit_tier NULL — their
// "Fits on" grids read "Fit not confirmed" — and the 1:1 sets below only
// catch a NULL while a non-NULL sibling shares the length. A NULL length
// already fails on its own above, so only measured slides are judged
// here. Scoped by platform_part_lengths.fit_tier (2026-12-08): the P320
// registers 3.6 and 3.9 with NO tier (it keeps FrameFit), so a P320
// slide's NULL fit_tier is correct, not a finding.
const tieredLengths = new Set(
  (await rows('platform_part_lengths?part_kind=eq.slide&fit_tier=not.is.null&select=platform_id,length_in'))
    .map((r) => r.platform_id + '|' + Number(r.length_in)));
if (tieredLengths.size === 0) fail('platform_part_lengths returned no tiered slide lengths — the read itself is wrong');
for (const s of slides) {
  if (s.slide_length_in != null && s.fit_tier == null && tieredLengths.has(s.platform_id + '|' + Number(s.slide_length_in))) {
    fail('slide ' + slug(s.product_id) + ' (' + s.slide_length_in + 'in, class ' + s.slide_class + '): fit_tier is NULL — set_part_class() derives it from platform_part_lengths since the derive-fit-tier migration');
  }
}
const groups = new Map();
for (const s of slides) {
  const key = s.platform_id + '|' + s.slide_length_in;
  if (!groups.has(key)) groups.set(key, { classes: new Set(), tiers: new Set(), weights: new Set(), n: 0 });
  const g = groups.get(key);
  g.classes.add(String(s.slide_class));
  g.tiers.add(String(s.fit_tier));
  g.weights.add(String(s.required_spring_weight));
  g.n++;
}
for (const [key, g] of groups) {
  for (const [label, set] of [['slide_class', g.classes], ['fit_tier', g.tiers], ['required_spring_weight', g.weights]]) {
    if (set.size !== 1) {
      fail('platform+length ' + key + ' (' + g.n + ' slides) carries ' + set.size + ' distinct ' + label + ' values: ' + [...set].join(' / '));
    }
  }
}

// Guard 7 — the view's own word, cross-checked against the slides' rules.
// bore_profile is read tolerantly: before the fit-rules migration the
// column does not exist, and this guard must then fail on the thread and
// ported violations the old view ships, never on a 400.
async function rowsTolerant(withBore, withoutBore) {
  try { return { rows: await rows(withBore), bore: true }; }
  catch { return { rows: await rows(withoutBore), bore: false }; }
}
const [fitsPairs, b7, s7] = await Promise.all([
  rows('v_barrel_slide_fit?fit_status=eq.fits&select=barrel_product_id,slide_product_id&limit=10000'),
  rowsTolerant('barrel_specs?select=product_id,barrel_type,bore_profile',
               'barrel_specs?select=product_id,barrel_type'),
  rowsTolerant('slide_specs?select=product_id,threaded_barrel_ok,ported_barrel_ok,bore_profile',
               'slide_specs?select=product_id,threaded_barrel_ok,ported_barrel_ok'),
]);
if (!b7.bore || !s7.bore) {
  console.log('check-fitment-data: bore_profile not readable yet — guard 7 treats every profile as standard');
}
const barrelBy = new Map(b7.rows.map((b) => [b.product_id, b]));
const slideBy  = new Map(s7.rows.map((s) => [s.product_id, s]));
// The LCI lever (slide_specs.has_lci, 2026-12-07) against the barrel's
// LCI cut (barrel_specs.is_lci). has_lci arrives with *_slide_has_lci.sql,
// so it is read on its own and tolerantly: before that migration the LCI
// check is skipped, never a 400.
const lci7 = await (async () => {
  try {
    const [sl, bl] = await Promise.all([
      rows('slide_specs?select=product_id,has_lci'),
      rows('barrel_specs?select=product_id,is_lci'),
    ]);
    return { slide: new Map(sl.map((r) => [r.product_id, r.has_lci])), barrel: new Map(bl.map((r) => [r.product_id, r.is_lci])) };
  } catch { console.log('check-fitment-data: slide has_lci not readable yet — guard 7 skips the LCI check'); return null; }
})();
const THREADED = new Set(['threaded', 'threaded-and-ported']);
const PORTED   = new Set(['ported', 'threaded-and-ported']);
let fits7 = 0;
for (const p of fitsPairs) {
  const b = barrelBy.get(p.barrel_product_id);
  const s = slideBy.get(p.slide_product_id);
  if (!b || !s) continue;
  fits7++;
  const pair = slug(p.barrel_product_id) + ' -> ' + slug(p.slide_product_id);
  if (THREADED.has(b.barrel_type) && s.threaded_barrel_ok === false) {
    fail(pair + ": 'fits' but the slide's maker says threaded barrels don't fit");
  }
  if (PORTED.has(b.barrel_type) && s.ported_barrel_ok === false) {
    fail(pair + ": 'fits' but the slide's maker says ported barrels must not be used");
  }
  if (lci7 && lci7.slide.get(p.slide_product_id) === true && lci7.barrel.get(p.barrel_product_id) !== true) {
    fail(pair + ": 'fits' but the slide has a loaded chamber indicator lever and the barrel has no LCI cut");
  }
  if ((b.bore_profile || 'standard') !== (s.bore_profile || 'standard')) {
    fail(pair + ": 'fits' across mismatched bore profiles (" +
      (b.bore_profile || 'standard') + ' barrel on ' + (s.bore_profile || 'standard') + ' slide)');
  }
}

// Guards 8 and 9 — platform isolation.
// PostgREST pages at 1000 rows and v_slide_frame_fit alone has ~2,900, so
// the views are read in ordered pages until a short one comes back.
async function allRows(path, order) {
  const out = [];
  for (let off = 0; ; off += 1000) {
    const page = await rows(path + '&order=' + order + '&limit=1000&offset=' + off);
    out.push(...page);
    if (page.length < 1000) return out;
  }
}
const [pp, sff, bsf, cbf, frames9, barrels9] = await Promise.all([
  allRows('product_platforms?select=product_id,platform_id', 'product_id,platform_id'),
  allRows('v_slide_frame_fit?select=slide_product_id,frame_product_id', 'slide_product_id,frame_product_id'),
  allRows('v_barrel_slide_fit?select=barrel_product_id,slide_product_id', 'barrel_product_id,slide_product_id'),
  allRows('v_comp_barrel_fit?select=comp_product_id,barrel_product_id', 'comp_product_id,barrel_product_id'),
  rows('frame_specs?select=product_id,housing_class'),
  rows('barrel_specs?select=product_id,platform_id'),
]);
const platformsOf = new Map();
for (const r of pp) {
  if (!platformsOf.has(r.product_id)) platformsOf.set(r.product_id, new Set());
  platformsOf.get(r.product_id).add(r.platform_id);
}
const sharePlatform = (a, b) => {
  const pa = platformsOf.get(a), pb = platformsOf.get(b);
  return !!(pa && pb && [...pa].some((x) => pb.has(x)));
};
if (pp.length === 0) fail('product_platforms returned zero rows — the read itself is wrong');
if (sff.length === 0 || bsf.length === 0 || cbf.length === 0) fail('a fit view returned zero rows — the read itself is wrong');
let pairs8 = 0;
for (const [view, list, a, b] of [
  ['v_slide_frame_fit',  sff, 'slide_product_id',  'frame_product_id'],
  ['v_barrel_slide_fit', bsf, 'barrel_product_id', 'slide_product_id'],
  ['v_comp_barrel_fit',  cbf, 'comp_product_id',   'barrel_product_id'],
]) {
  for (const r of list) {
    pairs8++;
    if (!sharePlatform(r[a], r[b])) {
      fail(view + ': ' + slug(r[a]) + ' -> ' + slug(r[b]) + ' share no platform — P365 and P320 parts never match');
    }
  }
}
const listedOn = (id, platform) => !!(platformsOf.get(id) && platformsOf.get(id).has(platform));
for (const s of slides) {
  if (!listedOn(s.product_id, s.platform_id)) fail('slide ' + slug(s.product_id) + ': its platform_id is not among its product_platforms');
}
for (const b of barrels9) {
  if (!listedOn(b.product_id, b.platform_id)) fail('barrel ' + slug(b.product_id) + ': its platform_id is not among its product_platforms');
}
const classPlatform = await (async () => {
  try { return new Map((await rows('housing_classes?select=housing_class,platform_id')).map((h) => [h.housing_class, h.platform_id])); }
  catch { console.log('check-fitment-data: housing_classes.platform_id not readable yet — guard 9 skips grip modules'); return null; }
})();
if (classPlatform) {
  for (const f of frames9) {
    const plat = classPlatform.get(f.housing_class);
    if (!plat) fail('grip module ' + f.product_id + ': housing class ' + f.housing_class + ' has no platform');
    else if (!listedOn(f.product_id, plat)) fail('grip module ' + f.product_id + ' (class ' + f.housing_class + '): not listed on its class\'s platform');
  }
}

console.log('check-fitment-data: ' + slides.length + ' slides, ' + locks.length + ' barrel locks, ' + groups.size + ' platform+length groups, ' + fits7 + " 'fits' pairs checked, " + pairs8 + ' fit-view pairs platform-checked');
if (failures.length) {
  console.error('\ncheck-fitment-data: ' + failures.length + ' failure(s):');
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log('check-fitment-data: all nine invariants hold');
