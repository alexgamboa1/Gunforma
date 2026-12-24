// product-page — server-renders /parts/:category/:slug so crawlers (and
// anyone whose JS hasn't run yet) see real product content instead of the
// "Loading parts…" shell gunforma-parts-catalog.html shows before Supabase
// resolves client-side.
// -----------------------------------------------------------------------------
// Unlike profile-og, this does not inject meta into an existing client page —
// there's no per-product HTML file to inject into, and the catalog page's
// shell is built for browsing 231 products at once, not for being one
// product's canonical document. This renders a small, self-contained page:
// real body content in the initial response, not just <head> meta.
//
// Same conventions as profile-og.mjs on purpose (dependency-free PostgREST
// fetch with the public anon key, path-then-header slug extraction, genuine
// 404 for a bad slug so soft-404s don't get indexed) — that function is this
// repo's one working server-render precedent, so this one follows its shape
// rather than inventing a second pattern.
//
// The variant label is NOT computed here any more. It comes from
// _variant-label.mjs, imported below. Its browser mirror is js/variant-label.js
// and scripts/variant-label.test.mjs fails the deploy if the two disagree.
// This file used to carry its own near-copy of js/affiliate.js's axis logic,
// justified as "a small subset" — and it drifted: `finish` was an axis here
// and in neither of the other two copies, so True Precision P365-FUSE read
// "Black / DLC" on this page and "Black" twice, $56 apart, in the catalog buy
// row and on every build page. Importing costs nothing (the module is pure,
// dependency-free ESM) and removes the only way those can disagree.

// category -> [URL segment, display label]. Shared with parts-index.mjs via
// _category-meta.mjs rather than hand-copied — see that file's header for
// why this pair of functions doesn't need the browser-vs-ESM duplication
// that js/category-map.js still requires.
import { CATEGORY_META } from './_category-meta.mjs';
import { compLabel } from './_comp-label.mjs';
import { variantLabel } from './_variant-label.mjs';
// Fit-guide links. An optic that fits a pistol we have a guide for should
// say so: before this, the /fit/ cluster had no inbound link from anywhere
// on the site and the sitemap was its only discovery path.
import { GUIDE_PAGES, GUIDE_FAMILIES, guidePath, hubPath, GUN_META, GUN_HUBS, isLiveGunHub, HUB_MAGAZINE_COPY } from './_guide-meta.mjs';
// The one shared piece of this page's otherwise-own nav copy: the "Your
// P365" hamburger dropdown, built from GUN_HUBS in _page-chrome.mjs. The
// rest of the nav deliberately stays this file's own — see CLAUDE.md, "The
// nav exists in 16 places".
import { navSubHtml, navScript } from './_page-chrome.mjs';
// Stale-price rule and listing sort. These moved to _listing-rules.mjs when
// guide-page.mjs arrived needing the same rules — two server renderers, one
// copy, same reasoning as _variant-label.mjs. The browser copies
// (js/affiliate.js, gunforma-build-detail.html) remain hand-synced; see
// CLAUDE.md "Duplicated logic to keep in sync".
import { isStalePrice, compareListingRows, displayPartnerName } from './_listing-rules.mjs';
// A variant with no partner listing links to the part's own products.url
// through /go/part/<id>. The label ("Buy from <maker>" vs "Buy at <host>")
// and the disclosure wording are decided in _maker-link.mjs, mirrored by
// js/maker-link.js and parity-tested on every deploy.
import { makerLink, buyDisclosure, MAKER_REL } from './_maker-link.mjs';
import { swatchFor } from './_variant-swatch.mjs';
// What the product is CALLED in the <title>, the meta, the breadcrumb, the
// hero alt, the H1 and the JSON-LD: "{brand} {name}" unless the name
// already carries the brand (_display-name.mjs, the one rule). The H1 used
// to print the stored name over a linked "by <maker>" line; decided
// 2026-10-21: the H1 is the display name and the line is gone — with the
// brand in the H1 it said the same maker twice. The maker's site is still
// linked from the buy row (makerLink) when the part has no partner listing.
import { displayProductName } from './_display-name.mjs';
// For the "Used in these builds" row: /b/ links are built with the shared
// builder, never by hand — see CLAUDE.md, "A build's URL is built in two
// places, on purpose".
import { buildPath } from './_build-url.mjs';
import { ANALYTICS_SNIPPET } from './_analytics.mjs';
import { BUY_BTN_CSS } from './_buy-button.mjs';
import { pgRows as pgGet, unavailable } from './_pg.mjs';
// The P365 slide-on-grip rule — js/slide-fit.js itself, read and evaluated,
// never copied. See _slide-fit.mjs.
import { loadSlideFit } from './_slide-fit.mjs';
// A slide variant's optic cuts and their names — js/optic-cuts.js evaluated
// on the server, the same file the catalog, the Armory and the admin form
// load. See _optic-cuts.mjs.
import { loadOpticCuts } from './_optic-cuts.mjs';
// "Featured in Field Notes": derived from the article files themselves
// (included_files), never a hand-kept list. See _field-note-features.mjs.
import { featuredNotesFor } from './_field-note-features.mjs';
import { CDN_CACHE_PAGE, CDN_CACHE_NO_STORE } from './_cache.mjs';

const SB_URL  = 'https://lagjjcpclvzrjlrswojt.supabase.co';

const SITE = 'https://gunforma.com';
const PHOTO_BASE = SB_URL + '/storage/v1/object/public/build-photos/';

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// category -> [spec table, [ [column, label, formatter?], ... ] ]
// Columns/tables taken from the live schema (see `products`' FK list) — not
// guessed. slide_plate has no dedicated spec table in the schema, so it gets
// no extra spec rows beyond the common product fields.
const YESNO = (v) => (v === true ? 'Yes' : v === false ? 'No' : null);
// Port style is a key into port_styles ('c-port', 'chunk-port'); the reader
// sees its display_name ("C-Port", "Chunk Port"), read through the one FK
// each spec table has to port_styles (barrel_specs_port_style_fk,
// slide_specs_port_style_fk), so a new style needs a row, not a code change.
// Rendered "{display_name} ({geometry})" — the maker's own word, then
// Gunforma's plain-words classification (several maker names share one:
// e-port and geo-port are both a straight port).
const PORT_STYLE = ['port_styles(display_name,geometry)', 'Port Style',
  (v) => (v && v.display_name) ? (v.geometry ? v.display_name + ' (' + v.geometry + ')' : v.display_name) : null];
const SPEC_TABLES = {
  barrel: ['barrel_specs', [
    ['barrel_length_in', 'Barrel Length', (v) => v + '"'],
    ['caliber', 'Caliber'],
    ['barrel_type', 'Type'],
    ['thread_pitch', 'Thread Pitch'],
    PORT_STYLE,
    ['is_lci', 'Loaded Chamber Indicator', YESNO],
  ]],
  slide: ['slide_specs', [
    ['slide_length_in', 'Slide Length', (v) => v + '"'],
    ['barrel_length_in', 'Barrel Length', (v) => v + '"'],
    ['comes_with_sights', 'Comes With Sights', YESNO],
    ['barrel_included', 'Barrel Included', YESNO],
    // Openings milled to reduce mass, not gas-venting — the Port Style row
    // below carries the venting. internally_ported was dropped with the
    // 2026-11-16 migration: it equalled (port_style IS NOT NULL) on every
    // row, so the Port Style row already says it.
    ['lightening_cuts', 'Lightening Cuts', YESNO],
    PORT_STYLE,
    ['integrated_comp', 'Integrated Compensator', YESNO],
    ['threaded_barrel_ok', 'Fits Threaded Barrel', YESNO],
    // Filled by fetchSpecs' tolerant side read, not the main select (the
    // column comes with *_slide_has_lci.sql). The LCI lever, not the
    // barrel's witness cut: a slide with one needs a barrel with the cut.
    ['has_lci', 'Loaded Chamber Indicator', YESNO, { sideRead: true }],
    // required_spring_weight is no longer a spec row: the Recoil spring
    // section states the requirement in words and lists the catalog's
    // springs under it (Alex, 2026-11-17). The COLUMN stays — guard 6 in
    // check-fitment-data still holds it 1:1 with (platform, slide length).
  ]],
  frame: ['frame_specs', [
    ['housing_classes(display_name,grip_length,magazine_families(display_name,capacity_note))', 'Housing Class',
      (v) => (v && v.display_name) || null],
    ['housing_classes(display_name,grip_length,magazine_families(display_name,capacity_note))', 'Magazines',
      (v) => (v && v.magazine_families)
        ? v.magazine_families.display_name + (v.magazine_families.capacity_note ? ' — ' + v.magazine_families.capacity_note : '')
        : null],
    ['has_rail', 'Accessory Rail', YESNO],
    ['grip_rail_type', 'Rail Type'],
    ['has_beaver_tail', 'Beavertail', YESNO],
    ['undercut_trigger_guard', 'Undercut Trigger Guard', YESNO],
    ['palm_swell', 'Palm Swell', YESNO],
    ['magwell_type', 'Magwell Type'],
    ['grip_texture', 'Grip Texture'],
    ['finger_grooves', 'Finger Grooves', YESNO],
    ['thumb_rest', 'Thumb Rest', YESNO],
  ]],
  trigger: ['trigger_specs', [
    ['profile', 'Profile'],
    ['pull_weight_text', 'Pull Weight'],
    ['pull_weight_lb', 'Pull Weight (lb)'],
    ['adjustable', 'Adjustable', YESNO],
    ['adjustment_type', 'Adjustment Type'],
    ['safety_type', 'Safety Type'],
    ['drop_in', 'Drop-In', YESNO],
  ]],
  compensator: ['compensator_specs', [
    ['caliber', 'Caliber'],
    ['mounting_type', 'Mounting Type'],
    ['requires_threaded_barrel', 'Requires Threaded Barrel', YESNO],
    ['thread_pitch', 'Thread Pitch'],
    ['comes_with_barrel', 'Comes With Barrel', YESNO],
    ['included_barrel', 'Included Barrel'],
    ['port_design', 'Port Design'],
    ['muzzle_flip_reduction', 'Muzzle Flip Reduction'],
    ['length_in', 'Length', (v) => v + '"'],
  ]],
  light: ['light_specs', [
    ['series', 'Series'],
    ['mount_system', 'Mount System'],
    ['lumens_max', 'Max Lumens'],
    ['candela_max', 'Max Candela'],
    ['beam_type', 'Beam Type'],
    ['has_laser', 'Laser', YESNO],
    ['laser_color', 'Laser Color'],
    ['rechargeable', 'Rechargeable', YESNO],
    ['ipx_rating', 'IPX Rating'],
    ['has_strobe', 'Strobe', YESNO],
    ['has_infrared', 'Infrared', YESNO],
    ['battery_type', 'Battery Type'],
  ]],
  optic: ['optic_specs', [
    ['optic_type', 'Optic Type'],
    ['mount_height', 'Mount Height'],
    ['reticle', 'Reticle'],
    ['dot_size_moa', 'Dot Size', (v) => v + ' MOA'],
    ['magnification', 'Magnification'],
    ['window_size', 'Window Size'],
    ['emitter', 'Emitter'],
    ['enclosed_emitter', 'Enclosed Emitter', YESNO],
    ['battery_type', 'Battery Type'],
    ['battery_life', 'Battery Life'],
    ['solar_power', 'Solar Power', YESNO],
    ['housing_material', 'Housing Material'],
  ]],
  mag_release: ['mag_release_specs', [
    ['caliber', 'Caliber'],
    ['style', 'Style'],
    ['texture', 'Texture'],
    ['material', 'Material'],
    ['length_added_in', 'Length Added', (v) => v + '"'],
  ]],
  magwell: ['magwell_specs', [
    ['attachment_method', 'Attachment Method'],
    ['is_combo', 'Combo (Magwell + Basepad)', YESNO],
    ['includes_hardware', 'Includes Hardware', YESNO],
  ]],
  magazine: ['magazine_specs', [
    ['capacity', 'Capacity', (v) => v + ' rounds'],
    ['caliber', 'Caliber'],
    ['mag_style', 'Style'],
    ['fits_models', 'Fits'],
    ['not_compatible_with', 'Not Compatible With'],
    ['body_material', 'Body Material'],
    ['witness_holes', 'Witness Holes'],
    ['included_extras', 'Included'],
  ]],
  basepad: ['basepad_specs', [
    ['basepad_type', 'Basepad Type'],
    ['fits_mag_type', 'Fits Magazine Type'],
    ['capacity_change', 'Capacity Change', (v) => (v > 0 ? '+' + v : String(v))],
  ]],
  slide_release: ['slide_release_specs', [
    ['texture', 'Texture'],
    ['uses_oem_spring', 'Uses OEM Spring', YESNO],
  ]],
  safety_selector: ['safety_selector_specs', [
    ['is_ambidextrous', 'Ambidextrous', YESNO],
    ['includes_detent_spring', 'Includes Detent Spring', YESNO],
    ['kit_contents', 'Kit Contents'],
  ]],
  takedown_lever: ['takedown_lever_specs', [
    ['takedown_type', 'Type'],
    ['has_thumb_rest', 'Thumb Rest', YESNO],
    ['optic_compatibility_notes', 'Optic Compatibility'],
  ]],
  recoil_spring: ['recoil_spring_specs', [
    ['slide_length_in', 'Slide Length', (v) => v + '"'],
    ['spring_weight', 'Spring Weight'],
    ['captured', 'Captured', YESNO],
    ['spring_type', 'Spring Type'],
    ['guide_rod_material', 'Guide Rod Material'],
  ]],
  sight: ['sight_specs', [
    ['sight_position', 'Front, Rear or Set', (v) => ({ front: 'Front', rear: 'Rear', set: 'Set (front and rear)' }[v] || v)],
    ['height', 'Height', (v) => ({ standard: 'Standard', suppressor: 'Suppressor / co-witness' }[v] || v)],
    ['sight_type', 'Type', (v) => ({ night: 'Night (tritium)', fiber: 'Fiber optic', 'night-fiber': 'Night + fiber', plain: 'Plain' }[v] || v)],
    ['dovetail', 'Dovetail / Slide Cut'],
    ['rear_notch', 'Rear Notch'],
  ]],
};
// slide_plate and other have no spec table (CATEGORIES_WITHOUT_SPEC_SHEET in
// _category-meta.mjs); check-categories.mjs asserts every other category is here.

// VARIANT_AXES, extractAxes, computeActiveAxes and variantLabel used to
// live here. They are gone: the label comes from _variant-label.mjs and
// no longer depends on what a variant's SIBLINGS look like, so there is
// nothing per-product to compute. esc() moved up, it is still needed.
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// isStalePrice, compareListingRows and displayPartnerName come from
// _listing-rules.mjs — see the import at the top and that file's header.

// pgGet is _pg.mjs's pgRows: one retry, a per-attempt timeout, and a body
// that is guaranteed to be the array PostgREST returns — so `rows.length`
// below is a fact about the table, never about the connection. On any
// failure it throws, and the handler answers unavailable(): 503 with
// Retry-After, never a 404. See _pg.mjs.

// Reads slug the same defensive way profile-og reads username: query param
// first (works under netlify dev), then the rewritten pathname, then
// x-nf-original-path (what production actually carries — see profile-og's
// comment on why a single mechanism isn't trustworthy).
function extractSlug(req) {
  const url = new URL(req.url);
  const fromSplat = url.searchParams.get('splat');
  if (fromSplat) return fromSplat.split('/').filter(Boolean).pop();

  const fromPath = url.pathname.match(/^\/parts\/[^/]+\/([^/]+)\/?$/);
  if (fromPath) return decodeURIComponent(fromPath[1]);

  const original = req.headers.get('x-nf-original-path') || '';
  const fromHeader = original.match(/^\/parts\/[^/]+\/([^/?#]+)/);
  if (fromHeader) return decodeURIComponent(fromHeader[1]);

  return '';
}

function notFound(slug) {
  const s = esc(slug || '');
  return new Response(
    '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/>' +
    '<meta name="viewport" content="width=device-width, initial-scale=1.0"/>' +
    '<title>Part not found — Gunforma</title>' +
    '<meta name="robots" content="noindex"/>' +
    '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;' +
    'background:#0e0f11;color:#e8e6e1;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;text-align:center}' +
    'a{color:#4a9edd;text-decoration:none}.s{font-size:13px;color:#888780;margin:10px 0 22px}</style>' +
    '</head><body><div><div style="font-size:20px;font-weight:700">Part not found</div>' +
    '<div class="s">' + (s ? 'No listing at &ldquo;' + s + '&rdquo;.' : 'That part link is not valid.') + '</div>' +
    '<a href="' + SITE + '/gunforma-parts-catalog.html">Browse the catalog &rarr;</a></div>' + ANALYTICS_SNIPPET + '</body></html>',
    { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=60',
                              'Netlify-CDN-Cache-Control': CDN_CACHE_NO_STORE } },
  );
}

async function fetchProduct(slug) {
  return fetchProductWhere('slug=eq.' + encodeURIComponent(slug));
}

// The same read by any one-row filter — the page's own part by slug, a
// discontinued part's successor by id (fetchSuccessor).
async function fetchProductWhere(filter) {
  const cols = [
    'id', 'slug', 'name', 'category', 'description', 'best_for',
    'material', 'material_family', 'weight_oz', 'installation_difficulty', 'fitment_confidence',
    'build_warning', 'fitment_notes', 'lowest_price', 'url', 'is_discontinued',
    'manufacturers!products_brand_id_fkey(name,slug,website_url)',
    // Must name the FK: products has two relationships to product_variants
    // (product_variants.product_id -> products.id, and
    // products.lowest_price_variant_id -> product_variants.id), so a bare
    // product_variants(...) embed is ambiguous and PostgREST rejects the whole
    // query with PGRST201.
    'product_variants!product_variants_product_id_fkey(id,slug,sku,upc,msrp,is_default,primary_image_url,color,finish,' +
      'optic_cut,bundle,clamp_style,manual_safety_variant,reticle,reticle_color,variant_label,' +
      'variant_images(url,position,alt_text),' +
      'affiliate_links(id,url,affiliate_url,street_price,in_stock,last_checked,op_last_matched_by,partners(name)))',
  ].join(',');
  // Embed filters, one per level: a retired variant drops out of the page, and
  // a retired listing drops out of its (live) variant's buy rows. Both are
  // embed filters, so the product itself always survives — a product whose
  // every listing is retired still renders, just with no buy row.
  const retiredFilters =
    '&product_variants.retired_at=is.null' +
    '&product_variants.affiliate_links.retired_at=is.null';
  const rows = await pgGet('products?' + filter + '&select=' + encodeURIComponent(cols) + retiredFilters + '&limit=1');
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

// Returns { rows, raw }: the formatted spec rows the page prints, and the raw
// spec row they came from (null for a category without a spec table, or a
// part without a row). The fit section reads two raw facts from it —
// slide_specs.threaded_barrel_ok and barrel_specs.barrel_type — so it costs
// no query of its own.
async function fetchSpecs(category, productId) {
  // An Other Part's one extra fact is products.part_type. Asked for here,
  // for that category only, never in fetchProduct's select: a column named
  // there that the database does not have yet fails every product page.
  if (category === 'other') {
    const rows = await pgGet('products?id=eq.' + productId + '&select=part_type&limit=1');
    const t = Array.isArray(rows) && rows.length ? rows[0].part_type : null;
    return { rows: t ? [{ label: 'Part Type', value: t, partType: t }] : [], raw: null };
  }
  const table = SPEC_TABLES[category];
  if (!table) return { rows: [], raw: null };
  const [tableName, fields] = table;
  const cols = Array.from(new Set(fields.filter((f) => !(f[3] && f[3].sideRead)).map((f) => f[0]))).join(',') +
    (category === 'barrel' ? ',' + BARREL_LOCKS_EMBED : '');
  const rows = await pgGet(tableName + '?product_id=eq.' + productId + '&select=' + encodeURIComponent(cols) + '&limit=1');
  const row = Array.isArray(rows) && rows.length ? rows[0] : null;
  if (!row) return { rows: [], raw: null };
  // A slide's loaded chamber indicator (slide_specs.has_lci, Alex
  // 2026-12-07) rides its own tolerant read, never the main select: the
  // column arrives with *_slide_has_lci.sql, and a named missing column
  // fails the whole query. Before that migration (or on any failure) the
  // row is simply absent.
  if (category === 'slide') {
    try {
      const x = await pgGet('slide_specs?product_id=eq.' + productId + '&select=has_lci&limit=1');
      const h = Array.isArray(x) && x.length ? x[0].has_lci : null;
      if (h === true || h === false) row.has_lci = h;
    } catch (_) { /* row stays without has_lci */ }
  }
  return {
    raw: row,
    rows: fields
      .map(([col, label, fmt]) => {
        const raw = row[col.split('(')[0]];
        if (raw === null || raw === undefined || raw === '') return null;
        const val = fmt ? fmt(raw) : String(raw);
        return val === null ? null : { label, value: val };
      })
      .filter(Boolean),
  };
}

// ---- Barrel <-> slide fit ---------------------------------------------------
//
// "Will this barrel fit my slide?" answered on both product pages, from
// v_barrel_slide_fit: a barrel fits a slide when their barrel lengths match
// and, if the barrel's maker locks it to named slides
// (barrel_slide_requirements), the slide is one of them. Only 'fits' pairs
// are listed; 'blocked' (locked to other slides), 'length-mismatch' and
// 'unknown' never are.
//
// One query per page: the view, filtered to this part and to 'fits', with
// the OTHER side's product embedded (name, brand, live listings for the
// price, approval) — and on a barrel page the count of its lock rows, so the
// "only these slides" line needs no second read. The view and the products
// both reference products through their spec tables, so each embed NAMES its
// FK (CLAUDE.md, PGRST201).
//
// Threads, applied in this query rather than in the view:
//   - a slide whose threaded_barrel_ok is false lists no threaded barrel, and
//     a threaded barrel lists no slide whose threaded_barrel_ok is false;
//   - NULL means the maker does not say, so the pair is listed with a note.
//
// Listed parts are approved (products.is_approved, the computed field over
// product_data_status() — supabase/migrations/*_products_is_approved.sql)
// and not discontinued. The page's own part may be either: a discontinued
// slide still answers what fits it.
const THREADED_TYPES = ['threaded', 'threaded-and-ported'];
const isThreadedType = (t) => THREADED_TYPES.includes(t);
// barrel_type -> the group a slide page lists it under, in this order.
// 'standard' is the catalog's word for a plain crown; readers say "flush".
const BARREL_GROUPS = [
  { key: 'ported',   label: 'Ported',   types: ['ported'] },
  { key: 'threaded', label: 'Threaded', types: THREADED_TYPES },
  { key: 'flush',    label: 'Flush',    types: ['standard'] },
];
// The other side's product, as both pages need it. Live variants and live
// listings only (the same embed filters fetchProduct uses), for the price.
const FIT_PART_COLS = 'id,slug,name,category,is_discontinued,is_approved,' +
  'manufacturers!products_brand_id_fkey(name),' +
  'product_variants!product_variants_product_id_fkey(affiliate_links(street_price,in_stock,last_checked,op_last_matched_by))';
const FIT_PART_FILTERS = '&part.is_discontinued=is.false' +
  '&part.product_variants.retired_at=is.null' +
  '&part.product_variants.affiliate_links.retired_at=is.null';

// A barrel's lock rows, with each locked slide's brand, read IN THE SPEC
// QUERY the page already makes (barrel_slide_requirements hangs off
// barrel_specs), never off the fit rows. The fit rows can be empty — every
// locked slide unapproved, discontinued or of another length — or the fit
// read can fail, and the warning must not go with them: a locked barrel
// always says so. No extra query.
const BARREL_LOCKS_EMBED = 'locks:barrel_slide_requirements!barrel_slide_requirements_barrel_product_id_fkey(' +
  'slide_specs!barrel_slide_requirements_slide_product_id_fkey(products!slide_specs_product_id_fkey(manufacturers!products_brand_id_fkey(name))))';

// What the spec row says about locks: null when the row carries no lock
// list (not a barrel), else { locked, brands } — brands of the locked
// slides, distinct, sorted.
function lockInfo(raw) {
  if (!raw || !Array.isArray(raw.locks)) return null;
  const brands = [...new Set(raw.locks
    .map((l) => (((l.slide_specs || {}).products || {}).manufacturers || {}).name)
    .filter(Boolean))].sort();
  return { locked: raw.locks.length > 0, brands };
}

// The query path, exported for the test. `raw` is this part's own spec row.
export function fitQueryPath(category, productId, raw) {
  if (category === 'slide') {
    const sel = 'barrel_type,part:products!barrel_specs_product_id_fkey!inner(' + FIT_PART_COLS + ')';
    return 'v_barrel_slide_fit?slide_product_id=eq.' + productId + '&fit_status=eq.fits' +
      '&select=' + encodeURIComponent(sel) + FIT_PART_FILTERS +
      (raw.threaded_barrel_ok === false ? '&barrel_type=not.in.(' + THREADED_TYPES.join(',') + ')' : '');
  }
  if (category === 'barrel') {
    const sel = 'part:products!slide_specs_product_id_fkey!inner(' + FIT_PART_COLS +
        ',slide_specs!slide_specs_product_id_fkey!inner(threaded_barrel_ok))';
    return 'v_barrel_slide_fit?barrel_product_id=eq.' + productId + '&fit_status=eq.fits' +
      '&select=' + encodeURIComponent(sel) + FIT_PART_FILTERS +
      (isThreadedType(raw.barrel_type) ? '&part.slide_specs.threaded_barrel_ok=not.is.false' : '');
  }
  return null;
}

// null = this page has no fit section to ask about (not a slide or barrel,
// or no spec row, so the thread rule cannot be applied). Otherwise
// { kind, items, locked, threadedNotStated }, items possibly empty.
async function fetchFitSection(category, productId, raw) {
  if (!raw) return null;
  const path = fitQueryPath(category, productId, raw);
  if (!path) return null;
  const rows = await pgGet(path);
  const otherSegment = (CATEGORY_META[category === 'slide' ? 'barrel' : 'slide'] || [])[0];
  const items = [];
  const seen = new Set();
  for (const r of rows) {
    const p = r.part;
    // is_approved === true, never truthy-ish: a missing field is not approval.
    if (!p || p.is_approved !== true || p.is_discontinued || seen.has(p.id)) continue;
    seen.add(p.id);
    const listings = [];
    for (const v of p.product_variants || []) {
      for (const l of v.affiliate_links || []) {
        listings.push({ price: l.street_price != null ? Number(l.street_price) : null, stale: isStalePrice(l), in_stock: l.in_stock });
      }
    }
    const set = freshPriceSet(listings);
    const brandName = (p.manufacturers || {}).name;
    items.push({
      href: '/parts/' + otherSegment + '/' + p.slug,
      name: displayProductName({ name: p.name, brand: brandName }),
      priceFrom: set.length ? Math.min(...set) : null,
      barrelType: r.barrel_type || null,
      // barrel page, threaded barrel: the slide's maker does not say
      threadNotStated: category === 'barrel' && isThreadedType(raw.barrel_type) &&
        !!p.slide_specs && p.slide_specs.threaded_barrel_ok == null,
    });
  }
  items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const lock = category === 'barrel' ? lockInfo(raw) : null;
  return {
    kind: category,
    items,
    locked: !!(lock && lock.locked),
    lockBrands: lock ? lock.brands : [],
    threadedNotStated: category === 'slide' && raw.threaded_barrel_ok == null,
    // The slide heading names the BARREL length it takes, which on the 8
    // internal-comp slides differs from the slide's own length — and names
    // no gun: "3.1in (P365, P365 X)" on a 3.7in XL slide would tell an XL
    // owner the barrels are for another gun (Alex, 2026-11-17).
    barrelLen: category === 'slide' && raw.barrel_length_in != null
      ? String(parseFloat(raw.barrel_length_in)) : null,
  };
}

// ---- Compensation + recoil springs (slides only) ----------------------------
//
// The generated Compensation block (Alex, 2026-11-17): one rule,
// _comp-label.mjs ↔ js/comp-label.js, never hand-written per slide. Its
// inputs ride TWO tolerant side reads, never the main spec query — the
// first names bore_profile and port_style_is_makers_name, which do not
// exist until the fit-rules migration applies, and a named missing column
// fails the whole query (the house rule the restricted-states read
// documents). Until then the page simply renders no block.
//
// The springs read joins recoil_spring_specs on SLIDE length — the spring
// follows the slide, not the barrel — and renders every catalog spring for
// that length as a buyable row: the requirement is stated in words above
// them, the springs are "Compatible springs", never "the required spring".
// No brand is hard-coded anywhere: factory/OEM-first is derived from the
// brand itself, so the SIG factory RSAs appear with zero code change when
// they are added. Zero springs renders the requirement line alone.
async function fetchCompSection(product, raw) {
  if (product.category !== 'slide' || !raw) return { state: 'n/a', comp: [], springs: null };
  const out = { state: 'none', comp: [], springs: null };

  // (a) the comp facts the main spec query cannot carry yet
  try {
    const rows = await pgGet('slide_specs?product_id=eq.' + product.id + '&select=' + encodeURIComponent(
      'comp_style,port_style,port_count,ported_barrel_ok,bore_profile,port_style_is_makers_name,' +
      'port_styles(display_name,geometry),part_classes(display_name),' +
      // The lock FKs reference the SPEC tables, not products (the same
      // chain BARREL_LOCKS_EMBED walks), so the barrel's name comes
      // through barrel_specs.
      'locks:barrel_slide_requirements!barrel_slide_requirements_slide_product_id_fkey(' +
        'barrel_specs!barrel_slide_requirements_barrel_product_id_fkey(' +
          'products!barrel_specs_product_id_fkey(name,manufacturers!products_brand_id_fkey(name))))'
    ) + '&limit=1');
    const x = Array.isArray(rows) && rows.length ? rows[0] : null;
    if (x) {
      const lockedNames = (x.locks || [])
        .map((l) => ((l.barrel_specs || {}).products || null))
        .map((p) => p ? displayProductName({ name: p.name, brand: (p.manufacturers || {}).name }) : null)
        .filter(Boolean).sort();
      out.comp = compLabel({
        comp_style: x.comp_style,
        port_style: x.port_style,
        port_display_name: x.port_styles ? x.port_styles.display_name : null,
        port_geometry: x.port_styles ? x.port_styles.geometry : null,
        port_style_is_makers_name: x.port_style_is_makers_name,
        port_count: x.port_count,
        slide_length_in: raw.slide_length_in,
        barrel_length_in: raw.barrel_length_in,
        threaded_barrel_ok: raw.threaded_barrel_ok,
        ported_barrel_ok: x.ported_barrel_ok,
        barrel_included: raw.barrel_included,
        bore_profile: x.bore_profile,
        maker: (product.manufacturers || {}).name,
        locked_barrel_names: lockedNames,
      });
      out.className = x.part_classes ? x.part_classes.display_name : null;
      if (out.comp.length) out.state = 'rendered';
    }
  } catch (err) {
    out.state = 'failed';
    console.error('[product-page] comp-label lookup failed', err);
  }

  // (b) the springs for this slide length — independent of (a), so the
  // block degrades to "requirement line + springs" or "comp only" alone.
  // Scoped to the SLIDE'S PLATFORM (2026-12-08, platform isolation):
  // recoil_spring_specs has no platform column, so a length alone would
  // offer a P365 spring on a P320 slide the day the two platforms share a
  // length. The spring must be listed on the slide's platform
  // (product_platforms, through two !inner embeds). No platform read, no
  // springs: an unscoped list is the leak, an empty one is not.
  try {
    const sl = raw.slide_length_in != null ? String(parseFloat(raw.slide_length_in)) : null;
    const platRows = sl ? await pgGet('slide_specs?product_id=eq.' + product.id + '&select=platform_id&limit=1') : [];
    const platformId = Array.isArray(platRows) && platRows.length ? platRows[0].platform_id : null;
    if (sl && platformId) {
      const rows = await pgGet('recoil_spring_specs?slide_length_in=eq.' + sl + '&select=' + encodeURIComponent(
        'spring_weight,spring_type,captured,' +
        'products!inner(id,slug,name,is_discontinued,is_approved,' +
          'product_platforms!inner(platform_id),' +
          'manufacturers!products_brand_id_fkey(name),' +
          'product_variants!product_variants_product_id_fkey(affiliate_links(street_price,in_stock,last_checked,op_last_matched_by)))'
      ) + '&products.product_platforms.platform_id=eq.' + platformId +
        '&products.product_variants.retired_at=is.null&products.product_variants.affiliate_links.retired_at=is.null');
      const items = [];
      for (const r of (Array.isArray(rows) ? rows : [])) {
        const p = r.products;
        if (!p || p.is_approved !== true || p.is_discontinued) continue;
        const brandName = (p.manufacturers || {}).name;
        const listings = [];
        for (const v of p.product_variants || []) {
          for (const l of v.affiliate_links || []) {
            listings.push({ price: l.street_price != null ? Number(l.street_price) : null, stale: isStalePrice(l), in_stock: l.in_stock });
          }
        }
        const set = freshPriceSet(listings);
        items.push({
          href: '/parts/' + (CATEGORY_META.recoil_spring || [])[0] + '/' + p.slug,
          name: displayProductName({ name: p.name, brand: brandName }),
          // the "what it's for" line, from the spring's own data — never a
          // per-product string in code
          note: [r.spring_type, r.spring_weight, r.captured === true ? 'captured assembly' : null]
            .filter(Boolean).join(' · '),
          priceFrom: set.length ? Math.min(...set) : null,
          // factory first when present, derived from the data: the maker of
          // the pistol, not a slug list
          oem: /^sig sauer$/i.test(brandName || ''),
        });
      }
      items.sort((a, b) => (b.oem - a.oem) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      out.springs = { len: sl, items };
    }
  } catch (err) {
    console.error('[product-page] springs lookup failed', err);
    if (out.state === 'none') out.state = 'failed';
  }
  return out;
}

// ---- "Fits on": where a P365 slide ends on a grip ---------------------------
//
// Every P365 slide goes on every P365 grip (fire control unit permitting);
// what changes is where the front of the slide ends. A slide page shows that
// against each grip TIER, a grip page shows it for each kind of slide — the
// question people search as "will X sit flush on Y". Every verdict is
// SlideFit.tag() from js/slide-fit.js (loaded by _slide-fit.mjs, not
// copied), so a cell here can never disagree with the Armory's tag.
//
// GRIP tiers are names, never inches (Alex, 2026-10-29). SLIDES lead with
// their size (Alex, 2026-10-30): the ten setups a grip page lists are the
// rows of the signed-off matrix (fitment ship prompt §2), each label opening
// with the slide size — rendered as the row's most visible part — and the
// rest of Alex's label verbatim after it. A slide page names its own slide
// the same way (SLIDE_SIZE). The needs_comp sentence is the page wording of
// the shared rule (SlideFit.tag's context option), not the builders'.
//
// P365 only: P320 parts keep js/frame-fit.js and carry no tier, so the grid
// is not drawn for them rather than reading "Fit not confirmed". A P365 part
// with no tier reads "Fit not confirmed" — never a guess, never an empty grid.
const GRIP_TIERS = [
  { tier: 'short',  grips: 'P365, P365 X and P365 XL grips' },
  { tier: 'xmacro', grips: 'XMacro, AXG and factory FUSE grips' },
  { tier: 'fuse',   grips: 'Full-length aftermarket FUSE grips' },
];
const ADD_ON_COMP = {};   // a comp with no fit_result: no maker publishes one
const ON_PAGE = { context: 'page' };
// What a slide of each tier is called, size first. A comp slide is named by
// where it ENDS (an XMacro Comp is an XL slide 3.7" over a 3.1" barrel).
const SLIDE_SIZE = { short: 'Short slide 3.1"', xmacro: 'XL slide 3.7"', fuse: 'FUSE slide 4.3"' };
const SLIDE_SETUPS = [
  { size: SLIDE_SIZE.short,  rest: '',                                                           slide: { fit_tier: 'short',  comp_style: 'none' } },
  { size: SLIDE_SIZE.short,  rest: ' + add-on comp',                                             slide: { fit_tier: 'short',  comp_style: 'none' }, comp: true },
  { size: SLIDE_SIZE.xmacro, rest: ', internally ported short barrel (3.1" barrel: XMacro Comp, Spectre)', slide: { fit_tier: 'xmacro', comp_style: 'short_barrel' } },
  { size: SLIDE_SIZE.xmacro, rest: '',                                                           slide: { fit_tier: 'xmacro', comp_style: 'none' } },
  { size: SLIDE_SIZE.xmacro, rest: ' + add-on comp',                                             slide: { fit_tier: 'xmacro', comp_style: 'none' }, comp: true },
  { size: SLIDE_SIZE.xmacro, rest: ', ported barrel comp (3.7" barrel)',                         slide: { fit_tier: 'xmacro', comp_style: 'ported_barrel' } },
  { size: SLIDE_SIZE.fuse,   rest: ', internally ported short barrel (3.7" barrel: FUSE Comp)',  slide: { fit_tier: 'fuse',   comp_style: 'short_barrel' } },
  { size: SLIDE_SIZE.fuse,   rest: '',                                                           slide: { fit_tier: 'fuse',   comp_style: 'none' } },
  { size: SLIDE_SIZE.fuse,   rest: ' + add-on comp',                                             slide: { fit_tier: 'fuse',   comp_style: 'none' }, comp: true },
  { size: SLIDE_SIZE.fuse,   rest: ', ported barrel comp (4.3" barrel)',                         slide: { fit_tier: 'fuse',   comp_style: 'ported_barrel' } },
];
export const FITS_ON_SETUPS = SLIDE_SETUPS;   // for the test
export const FITS_ON_GRIP_TIERS = GRIP_TIERS;
export const FITS_ON_SLIDE_SIZE = SLIDE_SIZE;

// { state, grid }. state is what x-fits-on reports: n/a (not a slide or a
// grip) | no-spec | not-p365 | no-rule | unconfirmed | tier:<tier>[/<comp
// style>]. grid is null unless something renders.
async function fetchFitsOn(category, productId) {
  if (category !== 'slide' && category !== 'frame') return { state: 'n/a', grid: null };
  const table = category === 'slide' ? 'slide_specs' : 'frame_specs';
  const cols = category === 'slide' ? 'fit_tier,comp_style' : 'fit_tier';
  const [specRows, platRows, SlideFit] = await Promise.all([
    pgGet(table + '?product_id=eq.' + productId + '&select=' + cols + '&limit=1'),
    pgGet('product_platforms?product_id=eq.' + productId + '&select=' + encodeURIComponent('platforms(slug)')),
    loadSlideFit(),
  ]);
  const spec = specRows.length ? specRows[0] : null;
  if (!spec) return { state: 'no-spec', grid: null };
  if (!platRows.some((r) => r.platforms && r.platforms.slug === 'p365')) return { state: 'not-p365', grid: null };
  if (!SlideFit) return { state: 'no-rule', grid: null };
  const unconfirmed = SlideFit.TAGS.unconfirmed.label;
  const known = Object.prototype.hasOwnProperty.call(SlideFit.TIER_INDEX, spec.fit_tier);
  if (!known) return { state: 'unconfirmed', grid: { kind: category, unconfirmed } };

  if (category === 'slide') {
    const slide = { fit_tier: spec.fit_tier, comp_style: spec.comp_style || null };
    // Only a plain slide takes an add-on comp; a comp slide's comp is inside.
    const takesComp = slide.comp_style === 'none';
    return {
      state: 'tier:' + slide.fit_tier + '/' + (slide.comp_style || 'unstated'),
      grid: {
        kind: 'slide', unconfirmed, takesComp, size: SLIDE_SIZE[slide.fit_tier],
        compSlide: slide.comp_style === 'short_barrel' || slide.comp_style === 'ported_barrel',
        rows: GRIP_TIERS.map((g) => ({
          tier: SlideFit.TIER_LABEL[g.tier], grips: g.grips,
          tag: SlideFit.tag(slide, { fit_tier: g.tier }, null, ON_PAGE),
          comp: takesComp ? SlideFit.tag(slide, { fit_tier: g.tier }, ADD_ON_COMP, ON_PAGE) : null,
        })),
      },
    };
  }
  const grip = { fit_tier: spec.fit_tier };
  return {
    state: 'tier:' + grip.fit_tier,
    grid: {
      kind: 'frame', unconfirmed, tier: SlideFit.TIER_LABEL[grip.fit_tier],
      rows: SLIDE_SETUPS.map((s) => ({
        size: s.size, rest: s.rest, tag: SlideFit.tag(s.slide, grip, s.comp ? ADD_ON_COMP : null, ON_PAGE),
      })),
    },
  };
}

// `sameAs` is the neighbouring cell's tag: its reason is not said twice in
// one row (a Short slide on a FUSE grip won't fit with or without a comp,
// for the same reason).
function fitTagHtml(tag, sameAs) {
  const reason = tag.reason && !(sameAs && sameAs.reason === tag.reason) ? tag.reason : '';
  return '<span class="fit-tag fit-tag-' + esc(tag.color) + '">' + esc(tag.label) + '</span>' +
    (reason ? '<span class="fit-reason">' + esc(reason) + '</span>' : '');
}

const FITS_ON_COMP_NOTE = 'No comp maker publishes exactly how its comp lines up with a grip, so a comp that fills the gap reads “Comp flush / partially flush”.';

function fitsOnHtml(grid) {
  if (!grid) return '';
  const title = grid.kind === 'slide' ? 'Fits on' : 'Slides on this grip';
  if (grid.unconfirmed && !grid.rows) {
    return '<div class="section-title">' + title + '</div>' +
      '<div class="fiton-none"><span class="fit-tag fit-tag-muted">' + esc(grid.unconfirmed) + '</span>' +
      '<span class="fit-reason">Where ' + (grid.kind === 'slide' ? 'this slide ends on each grip' : 'each slide ends on this grip') +
      ' isn’t confirmed yet.</span></div>';
  }
  const intro = '<div class="fiton-intro">Every P365 slide goes on every P365 grip, fire control unit permitting. ' +
    (grid.kind === 'slide' ? 'This <strong>' + esc(grid.size) + '</strong> on each length of grip — where its front ends.'
                           : 'This grip is <strong>' + esc(grid.tier) + '</strong> length; this is where each kind of slide ends on it.') +
    '</div>';
  if (grid.kind === 'slide') {
    return '<div class="section-title">' + title + '</div>' + intro +
      '<table class="fiton"><thead><tr><th scope="col">Grip</th><th scope="col">This slide</th>' +
        (grid.takesComp ? '<th scope="col">With an add-on comp</th>' : '') + '</tr></thead><tbody>' +
        grid.rows.map((r) => '<tr><th scope="row"><span class="fiton-tier">' + esc(r.tier) + '</span>' +
          '<span class="fiton-sub">' + esc(r.grips) + '</span></th>' +
          '<td>' + fitTagHtml(r.tag) + '</td>' +
          (grid.takesComp ? '<td>' + fitTagHtml(r.comp, r.tag) + '</td>' : '') + '</tr>').join('') +
      '</tbody></table>' +
      '<div class="fitguide-note">' +
        (grid.compSlide ? 'A comp slide carries its comp inside and takes no add-on comp. ' : '') +
        (grid.takesComp ? esc(FITS_ON_COMP_NOTE) : '') + '</div>';
  }
  return '<div class="section-title">' + title + '</div>' + intro +
    '<table class="fiton"><thead><tr><th scope="col">Slide</th><th scope="col">On this grip</th></tr></thead><tbody>' +
      grid.rows.map((r) => '<tr><th scope="row"><span class="fiton-size">' + esc(r.size) + '</span>' +
        (r.rest ? '<span class="fiton-rest">' + esc(r.rest) + '</span>' : '') +
        '</th><td>' + fitTagHtml(r.tag) + '</td></tr>').join('') +
    '</tbody></table>' +
    '<div class="fitguide-note">' + esc(FITS_ON_COMP_NOTE) + '</div>';
}

// ── Optic cuts (2026-12-14, several cuts per slide variant) ────────────────
// A slide page lists its cut(s) and the red dots that fit under each cut; an
// optic page lists the slides that carry a cut it fits. Both read
// v_optic_slide_variant_fit, which since 20261214120000_variant_optic_cuts
// has one row per (optic, slide variant, CUT) — before that migration it is
// one row per variant's one cut, and everything below reads the same. The
// variant's cut set is a tolerant side read of variant_optic_cuts; when it
// fails (the table not there yet) each variant is its one optic_cut.
// Listed parts are approved and not discontinued; per cut, direct beats a
// plate. state is x-optic-cuts: n/a | no-rule | none | slide:<cuts>;fits:<n>
// | optic:slides:<n>, with ;column when the set read fell back.
const OPTIC_PART_COLS = 'id,slug,name,category,is_discontinued,is_approved,manufacturers!products_brand_id_fkey(name)';
async function opticCutPartsById(ids) {
  if (!ids.length) return {};
  const rows = await pgGet('products?id=in.(' + ids.join(',') + ')&is_discontinued=is.false&select=' + encodeURIComponent(OPTIC_PART_COLS));
  const out = {};
  for (const p of rows) {
    if (p.is_approved !== true || p.is_discontinued) continue;   // a missing field is not approval
    out[p.id] = { href: '/parts/' + ((CATEGORY_META[p.category] || [])[0] || p.category) + '/' + p.slug,
                  name: displayProductName({ name: p.name, brand: (p.manufacturers || {}).name }) };
  }
  return out;
}
async function fetchOpticCutSection(product) {
  if (product.category !== 'slide' && product.category !== 'optic') return { state: 'n/a', sec: null };
  const OC = await loadOpticCuts();
  if (!OC) return { state: 'no-rule', sec: null };
  let names = {};
  try { names = OC.vocab(await pgGet('optic_cuts?select=optic_cut,display_name')); } catch (e) { /* raw keys */ }

  if (product.category === 'slide') {
    const variants = product.product_variants || [];
    let index = null, source = 'set';
    try {
      index = variants.length
        ? OC.indexRows(await pgGet('variant_optic_cuts?variant_id=in.(' + variants.map((v) => v.id).join(',') + ')&select=variant_id,optic_cut,position'))
        : {};
    } catch (e) { index = null; source = 'column'; }
    const perVariant = variants.map((v) => ({ label: variantLabel(v) || v.color || '', cuts: OC.cutsOf(v, index) }))
      .filter((x) => x.cuts.length);
    if (!perVariant.length) return { state: 'none', sec: null };
    const order = [];
    perVariant.forEach((x) => x.cuts.forEach((c) => { if (order.indexOf(c) === -1) order.push(c); }));
    const fits = await pgGet('v_optic_slide_variant_fit?slide_product_id=eq.' + product.id +
      '&select=optic_product_id,optic_cut,mount_method,uses_optic_adapter');
    const groups = OC.groupFits(fits, 'optic_product_id', order);
    const parts = await opticCutPartsById([...new Set(fits.map((r) => r.optic_product_id))]);
    const shown = groups.map((g) => ({ cut: g.cut, items: g.items.filter((i) => parts[i.id]).map((i) => Object.assign({ how: i.how }, parts[i.id])) }));
    const sets = new Set(perVariant.map((x) => x.cuts.slice().sort().join('+')));
    const n = new Set(shown.flatMap((g) => g.items.map((i) => i.href))).size;
    return {
      state: 'slide:' + order.join('+') + ';fits:' + n + (source === 'column' ? ';column' : ''),
      sec: { kind: 'slide', OC, names, order, variants: sets.size > 1 ? perVariant : null, groups: shown },
    };
  }

  const fits = await pgGet('v_optic_slide_variant_fit?optic_product_id=eq.' + product.id +
    '&select=slide_product_id,optic_cut,mount_method,uses_optic_adapter');
  const groups = OC.groupFits(fits, 'slide_product_id', null);
  const parts = await opticCutPartsById([...new Set(fits.map((r) => r.slide_product_id))]);
  const shown = groups.map((g) => ({ cut: g.cut, items: g.items.filter((i) => parts[i.id]).map((i) => Object.assign({ how: i.how }, parts[i.id])) }))
    .filter((g) => g.items.length)
    // a cut the optic mounts on directly before one that needs a plate
    .sort((a, b) => (a.items.some((i) => i.how === 'direct') ? 0 : 1) - (b.items.some((i) => i.how === 'direct') ? 0 : 1));
  const n = new Set(shown.flatMap((g) => g.items.map((i) => i.href))).size;
  return { state: 'optic:slides:' + n, sec: n ? { kind: 'optic', OC, names, groups: shown } : null };
}

function opticCutItemsHtml(items) {
  const byName = (a, b) => a.name.localeCompare(b.name);
  const direct = items.filter((i) => i.how === 'direct').sort(byName);
  const plate = items.filter((i) => i.how !== 'direct').sort(byName);
  const li = (i, note) => '<li class="fit-row"><span><a href="' + esc(i.href) + '">' + esc(i.name) + '</a>' +
    (note ? '<span class="fit-note">' + note + '</span>' : '') + '</span></li>';
  return '<ul class="fit-list">' + direct.map((i) => li(i, null)).join('') +
    plate.map((i) => li(i, 'With adapter plate')).join('') + '</ul>';
}

function opticCutsHtml(sec) {
  if (!sec) return '';
  const OC = sec.OC, names = sec.names;
  if (sec.kind === 'slide') {
    const real = sec.order.filter((c) => c !== 'none');
    const head = '<div class="section-title">' + (real.length > 1 ? 'Optic cuts' : 'Optic cut') + '</div>' +
      (sec.variants
        ? '<ul class="cut-list">' + sec.variants.map((v) => '<li><span class="cut-variant">' + esc(v.label) + '</span> ' +
            esc(OC.listLabel(v.cuts, names)) + '</li>').join('') + '</ul>'
        : '<div class="cut-line">' + esc(real.length ? OC.listLabel(sec.order, names) : OC.label('none', names)) + '</div>');
    const withItems = sec.groups.filter((g) => g.items.length);
    if (!withItems.length) return head;
    return head + '<div class="section-title">Red dots that fit this slide</div>' +
      withItems.map((g) => '<div class="fit-group">' + esc(OC.cutPhrase(g.cut, names)) + '</div>' + opticCutItemsHtml(g.items)).join('') +
      '<div class="fitguide-note">Matched on each cut&rsquo;s footprints; a slide with several cuts takes an optic that fits any of them.</div>';
  }
  return '<div class="section-title">Slides with a cut this optic fits</div>' +
    sec.groups.map((g) => '<div class="fit-group">' + esc(OC.cutPhrase(g.cut, names)) + '</div>' + opticCutItemsHtml(g.items)).join('') +
    '<div class="fitguide-note">Aftermarket slides, by the cut the maker mills. A factory slide&rsquo;s cut is on its model&rsquo;s page.</div>';
}

// Stale prices are excluded from a "from" price, and in-stock listings win
// when there are any — the rule the headline price line uses, shared so a
// row on another page can never quote a number this page would not.
function freshPriceSet(rows) {
  const pricedInStock = rows.filter((r) => r.price != null && !r.stale && r.in_stock === true);
  const priced = rows.filter((r) => r.price != null && !r.stale);
  return (pricedInStock.length ? pricedInStock : priced).map((r) => r.price);
}

// Capacity-restricted states: products.restricted_states, the two-letter
// codes a part cannot ship to (supabase/migrations_archive/magazine_category.sql; a product
// field, not a magazine one). Read in a query of its own, never in
// fetchProduct's select, for the same reason as part_type above: a column
// named there that the database does not have yet fails every product
// page, and the house order is code first, migration after.
async function fetchRestrictedStates(productId) {
  const rows = await pgGet('products?id=eq.' + productId + '&select=restricted_states&limit=1');
  const v = rows.length ? rows[0].restricted_states : null;
  return Array.isArray(v) ? v.map(String).filter(Boolean) : [];
}

// ── A discontinued part: where the reader goes instead ─────────────────────
// Alex's policy (2026-10-30): a discontinued part's page stays live — owners
// have the part, builds link to it — but it sells nothing. It says
// "Discontinued", shows no buy button, and sends the reader on:
//
//   Replaced by   products.replaced_by_id, the successor THE MAKER NAMES.
//                 Only then: a successor we picked ourselves is a claim the
//                 maker never made, so without one the page shows
//   Similar parts same category, same platform, the same fit key (below),
//                 approved and not discontinued — what the reader can buy
//                 that does the same job on the same gun.
//
// replaced_by_id is read in a query of its own, never in fetchProduct's
// select, for the restricted_states reason: a column the database does not
// have yet fails every product page, and the house order is code first
// (supabase/migrations/*_discontinued_replaced_by.sql). Until it is applied
// that read answers 400, and every discontinued page shows Similar parts.
async function fetchReplacedById(productId) {
  const rows = await pgGet('products?id=eq.' + productId + '&select=replaced_by_id&limit=1');
  return rows.length && rows[0].replaced_by_id ? String(rows[0].replaced_by_id) : null;
}

// The successor, read like the page's own part so its buy row follows the
// same listing rules. Null — and the page falls back to similar parts — when
// the successor is itself discontinued or not approved: "Replaced by" must
// point at something the reader can buy.
async function fetchSuccessor(id) {
  const p = await fetchProductWhere('id=eq.' + encodeURIComponent(id) + '&is_discontinued=is.false');
  if (!p) return null;
  const ok = await pgGet('products?id=eq.' + encodeURIComponent(id) + '&select=is_approved&limit=1');
  return ok.length && ok[0].is_approved === true ? p : null;
}

// What "fits the same way" means per category, as the set of product ids
// sharing this part's fit key — or null where the category has no key and
// category + platform is the whole match. A part whose own key is unknown
// (a null tier, no spec row) gets no narrowing rather than a guess.
//   slide, frame  same fit_tier (where the slide ends / which grip length)
//   barrel        same barrel_length_in
//   optic         same footprint
//   light         a light_compatibility row on one of the same guns
const SIMILAR_KEYS = {
  slide:  { table: 'slide_specs',  col: 'fit_tier' },
  frame:  { table: 'frame_specs',  col: 'fit_tier' },
  barrel: { table: 'barrel_specs', col: 'barrel_length_in' },
  optic:  { table: 'optic_specs',  col: 'footprint_id' },
};
async function similarCandidateIds(category, productId) {
  if (category === 'light') {
    const mine = await pgGet('light_compatibility?light_product_id=eq.' + productId + '&gun_id=not.is.null&select=gun_id');
    const guns = [...new Set(mine.map((r) => r.gun_id))];
    if (!guns.length) return null;
    const rows = await pgGet('light_compatibility?gun_id=in.(' + guns.join(',') + ')&select=light_product_id');
    return new Set(rows.map((r) => r.light_product_id));
  }
  const key = SIMILAR_KEYS[category];
  if (!key) return null;
  const mine = await pgGet(key.table + '?product_id=eq.' + productId + '&select=' + key.col + '&limit=1');
  const v = mine.length ? mine[0][key.col] : null;
  if (v == null) return null;
  const rows = await pgGet(key.table + '?' + key.col + '=eq.' + encodeURIComponent(v) + '&select=product_id');
  return new Set(rows.map((r) => r.product_id));
}

const SIMILAR_LIMIT = 4;
async function fetchSimilar(product) {
  const plats = await pgGet('product_platforms?product_id=eq.' + product.id + '&select=platform_id');
  const platformIds = [...new Set(plats.map((r) => r.platform_id))];
  if (!platformIds.length) return [];
  const ids = await similarCandidateIds(product.category, product.id);
  if (ids) ids.delete(product.id);
  if (ids && !ids.size) return [];
  const cols = 'id,slug,name,category,is_approved,' +
    'manufacturers!products_brand_id_fkey(name),' +
    'product_platforms!inner(platform_id),' +
    'product_variants!product_variants_product_id_fkey(is_default,primary_image_url,' +
      'affiliate_links(street_price,in_stock,last_checked,op_last_matched_by))';
  const rows = await pgGet('products?category=eq.' + encodeURIComponent(product.category) +
    '&is_discontinued=is.false&id=neq.' + product.id +
    (ids ? '&id=in.(' + [...ids].join(',') + ')' : '') +
    '&product_platforms.platform_id=in.(' + platformIds.join(',') + ')' +
    '&product_variants.retired_at=is.null&product_variants.affiliate_links.retired_at=is.null' +
    '&select=' + encodeURIComponent(cols) + '&order=slug.asc&limit=200');
  const out = [];
  for (const p of rows) {
    if (!p || p.is_approved !== true) continue;    // a missing field never reads as approval
    const variants = p.product_variants || [];
    const listings = variants.flatMap((v) => (v.affiliate_links || []).map((l) => ({
      price: l.street_price != null ? Number(l.street_price) : null, stale: isStalePrice(l), in_stock: l.in_stock })));
    const prices = freshPriceSet(listings);
    const dv = variants.find((v) => v.is_default && v.primary_image_url) || variants.find((v) => v.primary_image_url);
    out.push({
      slug: p.slug,
      name: displayProductName({ name: p.name, brand: (p.manufacturers || {}).name }),
      href: '/parts/' + (CATEGORY_META[p.category] || [p.category])[0] + '/' + p.slug,
      photo: dv ? dv.primary_image_url : null,
      priceFrom: prices.length ? Math.min(...prices) : null,
    });
  }
  // A part with a price we can state first (the reader came here to buy
  // something), then by name — deterministic, so the cached page and the
  // next one agree.
  out.sort((a, b) => ((a.priceFrom == null) - (b.priceFrom == null)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return out.slice(0, SIMILAR_LIMIT);
}

// { state, successor, similar } for x-discontinued: n/a (a live part) |
// replaced:<slug> | similar:<n> | failed. Non-fatal: a failed read leaves
// the page saying "Discontinued" with nothing to send the reader to.
async function fetchDiscontinued(product) {
  if (!product.is_discontinued) return { state: 'n/a', successor: null, similar: [] };
  let successorId = null;
  try { successorId = await fetchReplacedById(product.id); }
  catch (err) { console.error('[product-page] replaced_by read failed (column not there yet?)', err); }
  const successor = successorId ? await fetchSuccessor(successorId) : null;
  if (successor) return { state: 'replaced:' + successor.slug, successor, similar: [] };
  const similar = await fetchSimilar(product);
  return { state: 'similar:' + similar.length, successor: null, similar };
}

// Which DECLARED fit pages cover this optic, by walking the same chain
// guide-page.mjs walks, in reverse: the product's footprint, the cuts that
// footprint mounts on, the guns carrying those cuts, then the registry.
//
// Registry-filtered on purpose. The chain finds every gun whose cut this
// optic mounts on, and most of those have no page — linking to one would be
// a 404. Only guns in GUIDE_PAGES are linked, so this can never emit a dead
// URL even as the registry grows or shrinks.
//
// Optics only: a frame or a trigger has no footprint, so there is nothing to
// resolve and no link to add. Fewer, well-placed links.
async function fetchFitGuides(category, productId) {
  if (category !== 'optic') return [];
  const specs = await pgGet('optic_specs?product_id=eq.' + productId +
    '&select=footprint_id&limit=1');
  const fpId = Array.isArray(specs) && specs.length ? specs[0].footprint_id : null;
  if (!fpId) return [];

  const maps = await pgGet('optic_cut_footprints?footprint_id=eq.' + fpId +
    '&select=' + encodeURIComponent('optic_cut,fit'));
  // Direct mounts only. A via-plate fit is a different claim and the guides
  // are about what mounts on the factory slide without one.
  const cuts = [...new Set(maps.filter((m) => m.fit === 'direct').map((m) => m.optic_cut))]
    .filter((c) => c && c !== 'none');
  if (!cuts.length) return [];

  // gun_optic_cuts has exactly one FK to guns, so this bare embed is correct
  // — see CLAUDE.md's PGRST201 rule for when it would not be.
  const rows = await pgGet('gun_optic_cuts?optic_cut=in.(' +
    cuts.map(encodeURIComponent).join(',') + ')&select=' +
    encodeURIComponent('guns(slug,name)'));
  const gunSlugs = new Set(rows.map((r) => (r.guns || {}).slug).filter(Boolean));

  return GUIDE_PAGES
    .filter((g) => gunSlugs.has(g.gun))
    .map((g) => ({
      family: g.family,
      gun: g.gun,
      gunName: GUN_META[g.gun] || g.gun,
      familyLabel: (GUIDE_FAMILIES[g.family] || {}).label || g.family,
      href: guidePath(g.family, g.gun),
      // Only a live hub is linked — the registry says which (same rule as
      // the magazine cards below and the guide page's breadcrumb).
      hubHref: isLiveGunHub(g.gun) ? hubPath(g.gun) : null,
    }));
}

// Which model hubs a MAGAZINE links up to, from magazine_housing_fit: the
// maker's own fit claim per housing class, mapped to the guns in that class
// that have a live hub. The mirror of the hub's "Magazines that fit your
// <model>" section, so magazines and hubs link both ways in served HTML —
// the same rule as optics and fit guides. Registry-filtered, so it can never
// emit a dead /p365/ URL. Magazines only; tolerated when the table is not
// there yet (the handler catches and renders nothing).
async function fetchMagazineHubs(category, productId) {
  if (category !== 'magazine') return [];
  const rows = await pgGet('magazine_housing_fit?magazine_product_id=eq.' + productId +
    '&select=' + encodeURIComponent('housing_class,fit,note'));
  const byClass = new Map(rows.map((r) => [r.housing_class, r]));
  if (!byClass.size) return [];
  const guns = await pgGet('guns?housing_class=in.(' +
    [...byClass.keys()].map(encodeURIComponent).join(',') + ')&select=' +
    encodeURIComponent('slug,name,housing_class'));
  const bySlug = new Map(guns.map((g) => [g.slug, g]));
  // GUN_HUBS order, live hubs only, fitting classes only.
  return GUN_HUBS
    .filter((h) => isLiveGunHub(h.gun) && bySlug.has(h.gun))
    .map((h) => ({ gun: h.gun, gunName: GUN_META[h.gun] || bySlug.get(h.gun).name,
                   row: byClass.get(bySlug.get(h.gun).housing_class), href: hubPath(h.gun) }))
    .filter((x) => x.row && x.row.fit !== 'not_compatible');
}

// Approved builds that run this product, newest first, with a hero photo for
// the card. Same fetch-and-filter shape as guide-page.mjs's
// fetchBuildsUsing(): builds fit in one page today (5 approved), so one query
// and a local filter beats a cs.[] contains-query per product — revisit if
// approved builds outgrow the limit.
//
// This section is what makes a product page more than a copy of the
// retailer's listing: Search Console judged 63% of /parts/ to be thin
// duplicates, and real builds using the part are the one thing a retailer
// page cannot have. It also gives every build inbound links from pages
// Google already crawls, instead of the sitemap being a build's only door.
async function fetchBuildsUsing(productId) {
  const rows = await pgGet('builds?status=eq.approved' +
    '&select=' + encodeURIComponent('id,name,parts_snapshot,profiles!builds_user_id_fkey(username),build_photos(storage_path,is_hero,position)') +
    '&order=updated_at.desc&limit=100');
  const out = [];
  for (const b of (Array.isArray(rows) ? rows : [])) {
    const snap = Array.isArray(b.parts_snapshot) ? b.parts_snapshot : [];
    if (!snap.some((p) => p && p.refId === productId)) continue;
    const photos = (b.build_photos || []).slice().sort((x, y) =>
      (y.is_hero === true) - (x.is_hero === true) || (x.position ?? 9) - (y.position ?? 9));
    out.push({
      id: b.id, name: b.name,
      owner: b.profiles ? b.profiles.username : null,
      photo: photos.length && photos[0].storage_path ? PHOTO_BASE + photos[0].storage_path : null,
    });
    if (out.length === 4) break;
  }
  return out;
}

// The fit section. `fit` is fetchFitSection()'s answer, or null when it was
// not asked or failed. Nothing renders unless at least one part is listed —
// an empty heading is the thin-content problem restated, and for a locked
// barrel whose slides are all unlisted the lock line alone would be a claim
// with nothing under it.
function fitSectionHtml(fit) {
  if (!fit) return '';
  // A locked barrel ALWAYS warns, listed slides or not. With none listed
  // (unapproved, discontinued, or the fit read failed) the line names the
  // locked slides' maker instead of pointing at a list.
  if (fit.kind === 'barrel' && fit.locked && !fit.items.length) {
    const who = fit.lockBrands.length ? esc(fit.lockBrands.join(' or ')) + ' ' : '';
    return '<div class="section-title">Slides this barrel fits</div>' +
      '<div class="fit-lock">Only for specific ' + who + 'slides &mdash; the maker says this barrel should not be used in any other slide.</div>';
  }
  if (!fit.items.length) return '';
  const row = (it, note) => '<li class="fit-row"><span><a href="' + esc(it.href) + '">' + esc(it.name) + '</a>' +
      (note ? '<span class="fit-note">' + note + '</span>' : '') + '</span>' +
    (it.priceFrom != null ? '<span class="fit-price">From $' + it.priceFrom.toFixed(2) + '</span>' : '') + '</li>';
  const NOT_STATED = 'Maker doesn&rsquo;t state threaded fit';
  const foot = '<div class="fitguide-note">Matched on barrel length and each maker&rsquo;s own slide pairings.</div>';
  if (fit.kind === 'slide') {
    const groups = BARREL_GROUPS
      .map((g) => ({ g, items: fit.items.filter((it) => g.types.includes(it.barrelType)) }))
      .filter((x) => x.items.length);
    return '<div class="section-title">Barrels that fit this slide' +
      (fit.barrelLen ? ' (' + esc(fit.barrelLen) + 'in)' : '') + '</div>' +
      groups.map((x) => '<div class="fit-group">' + esc(x.g.label) + '</div>' +
        (x.g.key === 'threaded' && fit.threadedNotStated
          ? '<div class="fitguide-note">' + NOT_STATED + ' for this slide.</div>' : '') +
        '<ul class="fit-list">' + x.items.map((it) => row(it, null)).join('') + '</ul>').join('') +
      foot;
  }
  return '<div class="section-title">Slides this barrel fits</div>' +
    (fit.locked ? '<div class="fit-lock">Only these slides &mdash; the maker says this barrel should not be used in any other slide.</div>' : '') +
    '<ul class="fit-list">' + fit.items.map((it) => row(it, it.threadNotStated ? NOT_STATED : null)).join('') + '</ul>' +
    foot;
}

// barrel_specs.fits_x_series_factory_slide, P320 barrels only (2026-12-22).
// One line, and only when the maker says NO: not stated and yes print nothing.
// Its own read, never fetchSpecs' select: the column arrives with
// *_x_series_barrel_and_gun_lci.sql. Returns 'n/a' | 'not-stated' | 'yes' | 'no'.
async function fetchXSeries(product) {
  if (product.category !== 'barrel') return 'n/a';
  const rows = await pgGet('barrel_specs?product_id=eq.' + product.id +
    '&select=' + encodeURIComponent('fits_x_series_factory_slide,platforms(slug)') + '&limit=1');
  const row = Array.isArray(rows) && rows.length ? rows[0] : null;
  if (!row || !row.platforms || row.platforms.slug !== 'p320') return 'n/a';
  const f = row.fits_x_series_factory_slide;
  return f === false ? 'no' : f === true ? 'yes' : 'not-stated';
}

// A locked barrel fits only its named slides, so its line stops at the maker's no.
function xSeriesHtml(state, maker, locked) {
  if (state !== 'no') return '';
  return '<div class="fit-lock">Not for factory X-series slides (X-Carry, X-Compact), per ' + esc(maker || 'the maker') + '.' +
    (locked ? '' : ' Fits aftermarket slides.') + '</div>';
}

// A product's buy rows, sorted: partner listings first under the shared
// listing rules, then one row per unlisted variant. rows[0] is the hero —
// the listing whose price a headline quotes. Used for the page's own part
// and for a discontinued part's successor card, so both follow one rule.
function buyRowsFor(product) {
  const brand = product.manufacturers || {};
  const variants = product.product_variants || [];

  // A variant with no partner listing gets a MAKER row instead of a dead
  // "No listing yet": a button to the part's own products.url through
  // /go/part/<id>, so the click is counted. Null when there is no usable url
  // (one live part today, streamlight-tlr-7-sub) — that row keeps the
  // non-link state. A discontinued part gets none: /go/part/ 404s it.
  const maker = product.is_discontinued ? null
    : makerLink(product.url, brand.name, brand.website_url);

  // Flatten to (variant, link) rows, same shape/ordering rule as affiliate.js.
  // partnerRows and otherRows are kept apart so partner rows ALWAYS sort
  // first: the shared comparator's tiebreak would otherwise put an unnamed
  // maker row ahead of a stale partner listing.
  const partnerRows = [];
  const otherRows = [];
  variants.forEach((v) => {
    const links = v.affiliate_links || [];
    if (!links.length) {
      otherRows.push(maker
        ? { v, price: null, stale: true, url: null, in_stock: null, partnerName: null,
            maker, goUrl: '/go/part/' + product.id }
        : { v, price: null, stale: true, url: null, in_stock: null, partnerName: null });
      return;
    }
    links.forEach((l) => {
      partnerRows.push({
        v,
        price: l.street_price != null ? Number(l.street_price) : null,
        stale: isStalePrice(l),
        url: l.affiliate_url || l.url,
        goUrl: '/go/' + l.id,
        in_stock: l.in_stock,
        partnerName: displayPartnerName(l.partners ? l.partners.name : null),
      });
    });
  });
  // No active-axis pass any more: the label is a property of the variant
  // alone, so it no longer changes when a sibling variant is added or
  // retired. That instability was fine for a comparison table and wrong for
  // a build page, where the same label gets written into parts_snapshot.
  partnerRows.forEach((r) => { r.label = variantLabel(r.v); });
  otherRows.forEach((r) => { r.label = variantLabel(r.v); });
  // Fresh-and-priced first, so the top buy row is the one the headline
  // price quotes; the shared comparator keeps equal listings in a stable
  // order. Full ordering documented in _listing-rules.mjs. The unlisted
  // variants follow, by label — PostgREST returns them in arbitrary order.
  partnerRows.sort(compareListingRows);
  otherRows.sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  const rows = partnerRows.concat(otherRows);
  return { rows, hasPartner: partnerRows.some((r) => r.url), hasMaker: otherRows.some((r) => r.maker) };
}

// A buy row's price text. Three cases, and the order matters:
//   fresh price        → the number
//   stale price        → "Check price". NOT the MSRP fallback: a listing
//                        we last saw at $233 would otherwise advertise its
//                        $365 list price, which is a worse lie than saying
//                        nothing.
//   no listing at all  → MSRP, which is all we have and is still true.
function rowPriceText(r) {
  return r.price != null
    ? (r.stale ? 'Check price' : '$' + r.price.toFixed(2))
    : (r.v.msrp ? 'MSRP $' + Number(r.v.msrp).toFixed(2) : 'Check price');
}

// A buy row's button. Three kinds: a partner listing (sponsored, through
// /go/<link>), the part's own store (NOT sponsored — nobody pays for it —
// through /go/part/<product>), or no link at all when products.url is empty.
function rowButtonHtml(r) {
  return r.url
    ? '<a class="buy-btn" href="' + esc(r.goUrl) + '" target="_blank" rel="noopener sponsored nofollow">' +
        (r.partnerName ? 'Buy at ' + esc(r.partnerName) + ' ↗' : 'View listing ↗') + '</a>'
    : r.maker
      ? '<a class="buy-btn" href="' + esc(r.goUrl) + '" target="_blank" rel="' + MAKER_REL + '">' +
          esc(r.maker.label) + ' ↗</a>'
      : '<span class="buy-btn disabled">No listing yet</span>';
}

// What a discontinued page shows where the Buy section was. The successor
// card carries the successor's hero buy row — its price under the same rules
// and its own button — and a link to its page; similar parts are links with
// a "From $X" only when a fresh price exists (the fit-list rule).
function discontinuedHtml(disc) {
  if (disc && disc.successor) {
    const s = disc.successor;
    const sBrand = s.manufacturers || {};
    const name = displayProductName({ name: s.name, brand: sBrand.name });
    const href = '/parts/' + (CATEGORY_META[s.category] || [s.category])[0] + '/' + s.slug;
    const { rows, hasPartner, hasMaker } = buyRowsFor(s);
    const hero = rows[0] || null;
    const sv = (s.product_variants || []);
    const photoV = (hero && hero.v && hero.v.primary_image_url) ? hero.v
      : sv.find((v) => v.is_default && v.primary_image_url) || sv.find((v) => v.primary_image_url);
    const discl = hero ? buyDisclosure(!!hero.url, !!hero.maker) : null;
    return '<div class="section-title">Replaced by</div>' +
      '<div class="successor">' +
        (photoV ? '<a class="successor-media" href="' + esc(href) + '"><img src="' + esc(photoV.primary_image_url) + '" alt="' + esc(name) + '" loading="lazy"/></a>' : '') +
        '<div class="successor-body">' +
          '<a class="successor-name" href="' + esc(href) + '">' + esc(name) + '</a>' +
          '<span class="successor-note">The maker&rsquo;s replacement for this part.</span>' +
          (hero ? '<span class="variant-sub">' + rowPriceText(hero) + (hero.partnerName ? ' at <strong>' + esc(hero.partnerName) + '</strong>' : '') + '</span>' : '') +
          '<div class="successor-actions">' + (hero ? rowButtonHtml(hero) : '') +
            '<a class="successor-link" href="' + esc(href) + '">See the part &rarr;</a></div>' +
        '</div>' +
      '</div>' +
      (discl && (hasPartner || hasMaker) ? '<div class="disclosure">' + esc(discl) + '</div>' : '');
  }
  if (disc && disc.similar && disc.similar.length) {
    return '<div class="section-title">Similar parts</div>' +
      '<ul class="fit-list">' + disc.similar.map((it) => '<li class="fit-row"><span><a href="' + esc(it.href) + '">' + esc(it.name) + '</a></span>' +
        (it.priceFrom != null ? '<span class="fit-price">From $' + it.priceFrom.toFixed(2) + '</span>' : '') + '</li>').join('') + '</ul>' +
      '<div class="fitguide-note">Same kind of part, on the same pistol, matched the same way it fits.</div>';
  }
  return '';
}

function renderPage({ product, specs, categorySegment, categoryPlural, categorySingular, builds, fitGuides, restrictedStates, magazineHubs, fit, fitsOn, disc, compSec, fieldNotes, opticCuts, xSeries }) {
  const brand = product.manufacturers || {};
  const variants = product.product_variants || [];
  const discontinued = product.is_discontinued === true;
  // A discontinued part sells nothing: no buy rows, no price, no offers.
  const built = discontinued ? { rows: [], hasPartner: false, hasMaker: false } : buyRowsFor(product);
  const rows = built.rows;
  const hasPartner = built.hasPartner;
  const hasMaker = built.hasMaker;

  // Stale prices are excluded from the range — the headline "$X–$Y" must not
  // be anchored on a number no feed has confirmed.
  const priceSet = freshPriceSet(rows);
  const minPrice = priceSet.length ? Math.min(...priceSet) : null;
  const maxPrice = priceSet.length ? Math.max(...priceSet) : null;
  const anyInStock = rows.some((r) => r.in_stock === true);

  const heroImage = (() => {
    // The DEFAULT variant's photo first — the same one the parts catalog
    // card shows — never whichever variant PostgREST happened to return
    // first (embedded rows arrive in arbitrary order). Another variant's
    // image is only the fallback for a default with none.
    const firstImage = (v) => {
      if (!v) return null;
      if (v.primary_image_url) return v.primary_image_url;
      const imgs = (v.variant_images || []).slice().sort((a, b) => a.position - b.position);
      return imgs.length ? imgs[0].url : null;
    };
    const fromDefault = firstImage(variants.find((v) => v.is_default));
    if (fromDefault) return fromDefault;
    const withImg = variants.find((v) => v.primary_image_url) ||
      variants.find((v) => (v.variant_images || []).length);
    return firstImage(withImg);
  })();
  // A part with no photo of any variant — or a dead image URL — shows the
  // default variant's colour swatch (_variant-swatch.mjs), never an empty
  // "No photo yet" box. Same colour the buy rows below draw for it.
  const heroVariant = variants.find((v) => v.is_default) || variants[0] || null;
  const heroSwatchHtml = '<div class="hero-placeholder"><span class="hero-swatch" style="' +
    swatchFor(heroVariant && heroVariant.color, brand.name).css + '" role="img" aria-label="' +
    esc((heroVariant && heroVariant.color) || 'Colour') + '"></span></div>';

  // "Magpul AMAG 15 SG9 P365 9mm 15rd Magazine | Gunforma", and "Holosun
  // 507K X2 | Gunforma" — not "… by Holosun", which named the brand twice
  // on the 214 products whose name already carries it.
  const shownName = displayProductName({ name: product.name, brand: brand.name });
  const title = shownName + ' | Gunforma';
  const priceText = minPrice != null
    ? (maxPrice != null && maxPrice !== minPrice ? '$' + minPrice.toFixed(2) + '–$' + maxPrice.toFixed(2) : '$' + minPrice.toFixed(2))
    : null;
  const descBase = product.description
    ? product.description.replace(/\s+/g, ' ').trim().slice(0, 220)
    : (categorySingular + ' for the Sig Sauer P365' + (brand.name ? ' from ' + brand.name : '') + '.');
  // A discontinued part's snippet says so — and names the maker's successor —
  // instead of a price it no longer has.
  const successorName = discontinued && disc && disc.successor
    ? displayProductName({ name: disc.successor.name, brand: (disc.successor.manufacturers || {}).name }) : null;
  // First, not appended: descBase is cut at 220 characters, often mid-sentence.
  const metaDescription = discontinued
    ? 'Discontinued' + (successorName ? ' — replaced by the ' + successorName : '') + '. ' + descBase
    : descBase + (priceText ? ' Priced ' + priceText + '.' : '');
  const canonical = SITE + '/parts/' + categorySegment + '/' + product.slug;

  const jsonLd = {
    '@context': 'https://schema.org/',
    '@type': 'Product',
    name: shownName,
    description: product.description || metaDescription,
    sku: (variants.find((v) => v.is_default) || variants[0] || {}).sku || undefined,
    brand: brand.name ? { '@type': 'Brand', name: brand.name } : undefined,
    image: heroImage || undefined,
    category: categorySingular,
    // A stale-priced listing still ships as an Offer — the URL and stock are
    // true — but WITHOUT price/priceCurrency. Same principle as the
    // availability omission below: absent means "not stated", which is honest,
    // where a stale number positively asserts something we can't stand behind.
    //
    // MAKER ROWS ARE NOT OFFERS. A link to the maker's store with a hand-typed
    // MSRP is not a price we can stand behind in rich results, so the
    // structured data is exactly what it was before those rows existed.
    // A discontinued part makes no offer at all (it has no buy rows).
    offers: discontinued ? undefined : rows.filter((r) => !r.maker && r.url).map((r) => ({
      '@type': 'Offer',
      ...(r.price != null && !r.stale
            ? { price: r.price.toFixed(2), priceCurrency: 'USD' }
            : {}),
      // Omit availability entirely when stock is unknown. schema.org reads an
      // absent property as "not stated", which is the truth. The previous
      // fallback emitted InStoreOnly, which positively asserts the item can
      // only be bought in a physical shop — false for an affiliate link, and
      // exactly the kind of wrong structured data that surfaces in rich
      // results. No link has a null in_stock today, so this has never fired;
      // it is about to, once Olight's unverified stock flags are cleared.
      ...(r.in_stock === true
            ? { availability: 'https://schema.org/InStock' }
            : r.in_stock === false
              ? { availability: 'https://schema.org/OutOfStock' }
              : {}),
      url: r.url,
      itemCondition: 'https://schema.org/NewCondition',
    })),
  };

  // Fit-guide links. Placed directly under Specs and above Buy: the reader
  // has just checked whether this optic suits them and has not yet clicked
  // out, which is the one moment "does it fit my gun?" is the live question.
  // Nothing renders for a non-optic or for an optic with no declared guide.
  //
  // Each card carries TWO links since 2026-10-20: the model name goes to the
  // gun's hub (/p365/<gun>) and the second line to the fit guide. Before,
  // the card was one anchor to the guide and an optic page linked to no hub
  // at all — the hubs were reachable from the homepage picker and the nav
  // index only. hubHref is null for a gun with no live hub, and the name
  // then renders as text rather than a dead link.
  const fitGuidesHtml = (fitGuides && fitGuides.length)
    ? '<div class="section-title">Fits these pistols</div>' +
      '<div class="fitguides">' +
        fitGuides.map((g) => '<div class="fitguide">' +
          (g.hubHref
            ? '<a class="fg-gun" href="' + esc(g.hubHref) + '">' + esc(g.gunName) + '</a>'
            : '<span class="fg-gun">' + esc(g.gunName) + '</span>') +
          '<a class="fg-go" href="' + esc(g.href) + '">' + esc(g.familyLabel) + ' fit guide &rarr;</a></div>').join('') +
      '</div>' +
      '<div class="fitguide-note">Verified against each model&rsquo;s factory optic cut. ' +
        'Cut varies by SKU &mdash; each guide decodes it.</div>'
    : '';

  // A magazine's "Fits:" — the hubs of the models the maker says it fits,
  // each with the fit verdict, in the same card style as the optic links
  // above. Nothing renders for any other category or when no row exists.
  const magazineHubsHtml = (magazineHubs && magazineHubs.length)
    ? '<div class="section-title">Fits</div>' +
      '<div class="fitguides mag-fits">' +
        magazineHubs.map((g) => '<a class="fitguide" href="' + esc(g.href) + '">' +
          '<span class="fg-gun">' + esc(g.gunName) + '</span>' +
          '<span class="fg-go">' + esc(HUB_MAGAZINE_COPY.verdict[g.row.fit] || g.row.fit) + ' &middot; model page &rarr;</span></a>').join('') +
      '</div>' +
      '<div class="fitguide-note">As the maker states it. &ldquo;Extends&rdquo; describes how the magazine sits in the grip, never its capacity.</div>'
    : '';

  const specRowsHtml = (specs || [])
    .map((s) => '<div class="spec-row"><span class="spec-label">' + esc(s.label) + '</span><span class="spec-value">' + esc(s.value) + '</span></div>')
    .join('');

  const commonSpecs = [
    (product.material_family || product.material)
      ? { label: 'Material',
          value: product.material_family
            ? product.material_family + (product.material && product.material !== product.material_family ? ' (' + product.material + ')' : '')
            : product.material }
      : null,
    product.weight_oz ? { label: 'Weight', value: product.weight_oz + ' oz' } : null,
    product.installation_difficulty ? { label: 'Install Difficulty', value: product.installation_difficulty } : null,
    product.fitment_confidence ? { label: 'Fitment', value: product.fitment_confidence } : null,
  ].filter(Boolean)
    .map((s) => '<div class="spec-row"><span class="spec-label">' + esc(s.label) + '</span><span class="spec-value">' + esc(s.value) + '</span></div>')
    .join('');

  // The thumbnail left of each buy row: the variant's OWN photo, else its
  // colour swatch. Never the hero, which is the first variant that has a
  // photo and is usually a different colour — a black barrel's photo over
  // the words "Gold / TiN" reads as an answer. Same rule, same colours as
  // the catalog's chips and the builder's colour step (js/variant-swatch.js;
  // scripts/variant-swatch.test.mjs holds the two copies equal). A dead
  // image URL degrades to the swatch, not to a blank box.
  const variantMediaHtml = (v, label) => {
    const sw = swatchFor(v && v.color, brand.name);
    const swatch = '<span class="variant-media-swatch" style="' + sw.css + '"></span>';
    if (v && v.primary_image_url) {
      return '<div class="variant-media">' +
          '<img src="' + esc(v.primary_image_url) + '" alt="' + esc(label) + '" loading="lazy"' +
            ' onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'block\'"/>' +
          swatch.replace('style="', 'style="display:none;') +
        '</div>';
    }
    return '<div class="variant-media">' + swatch + '</div>';
  };
  const variantRowsHtml = rows.map((r) => {
    const price = rowPriceText(r);
    const stock = r.in_stock === true ? '<span class="stock in">In stock</span>'
      : r.in_stock === false ? '<span class="stock out">Out of stock</span>' : '';
    const partner = r.partnerName ? ' at <strong>' + esc(r.partnerName) + '</strong>' : '';
    const btn = rowButtonHtml(r);
    return '<div class="variant-row">' +
        '<div class="variant-left">' +
          variantMediaHtml(r.v, r.label) +
          '<div class="variant-info"><span class="variant-label">' + esc(r.label) + '</span>' +
          '<span class="variant-sub">' + price + partner + ' ' + stock + '</span></div>' +
        '</div>' +
        btn +
      '</div>';
  }).join('') || '<div class="variant-row"><div class="variant-info"><span class="variant-sub">No retailer listings available yet.</span></div></div>';

  const disclosure = buyDisclosure(hasPartner, hasMaker);

  const bestForHtml = (product.best_for || []).length
    ? '<div class="chips">' + product.best_for.map((b) => '<span class="chip">' + esc(String(b).replace(/-/g, ' ')) + '</span>').join('') + '</div>'
    : '';

  const fitHtml = xSeriesHtml(xSeries, brand.name, !!(fit && fit.locked)) + fitSectionHtml(fit);

  // Same card guide-page.mjs draws for its "Used in these builds" row.
  // Nothing renders for a product no approved build runs — an empty heading
  // would be the thin-content problem restated.
  const buildsHtml = (builds && builds.length)
    ? '<div class="section-title">Used in these builds</div>' +
      '<div class="builds-row">' +
        builds.map((b) =>
          '<a class="build-card" href="' + esc(buildPath(b.id, b.name)) + '">' +
            (b.photo ? '<img src="' + esc(b.photo) + '" alt="' + esc(b.name) + '" loading="lazy"/>' : '') +
            '<span class="build-name">' + esc(b.name) + '</span>' +
            (b.owner ? '<span class="build-owner">by ' + esc(b.owner) + '</span>' : '') +
          '</a>').join('') +
      '</div>'
    : '';

  // The live Field Notes that put this part in a picks, rank, compare,
  // barrel-fit or build block — up to three, newest reviewed first, in the
  // fit-guide card style above. Drafts never reach here
  // (_field-note-features.mjs), and none renders nothing.
  const fieldNotesHtml = (fieldNotes && fieldNotes.length)
    ? '<div class="section-title">Featured in Guides</div>' +
      '<div class="fitguides fn-features">' +
        fieldNotes.map((n) => '<a class="fitguide" href="' + esc(n.href) + '">' +
          '<span class="fg-gun">' + esc(n.title) + '</span>' +
          '<span class="fg-go">Read the guide &rarr;</span></a>').join('') +
      '</div>'
    : '';

  return '<!DOCTYPE html><html lang="en"><head>' +
'<meta charset="UTF-8"/>' +
'<base href="/"/>' +
'<meta name="viewport" content="width=device-width, initial-scale=1.0"/>' +
'<link rel="icon" type="image/png" href="/assets/gunforma-mark.png" />' +
'<link rel="icon" type="image/png" href="/favicon-96x96.png?v=12026" sizes="96x96" />' +
'<link rel="icon" type="image/svg+xml" href="/favicon.svg?v=12026" />' +
'<link rel="shortcut icon" href="/favicon.ico?v=12026" />' +
'<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=12026" />' +
'<link rel="manifest" href="/site.webmanifest?v=12026" />' +
'<title>' + esc(title) + '</title>' +
'<link rel="canonical" href="' + esc(canonical) + '" />' +
'<meta name="description" content="' + esc(metaDescription) + '"/>' +
'<meta property="og:type" content="product"/>' +
'<meta property="og:title" content="' + esc(title) + '"/>' +
'<meta property="og:description" content="' + esc(metaDescription) + '"/>' +
'<meta property="og:image" content="' + esc(heroImage || SITE + '/og-default.png') + '"/>' +
'<meta property="og:url" content="' + esc(canonical) + '"/>' +
'<meta name="twitter:card" content="summary_large_image"/>' +
'<meta name="twitter:title" content="' + esc(title) + '"/>' +
'<meta name="twitter:description" content="' + esc(metaDescription) + '"/>' +
'<meta name="twitter:image" content="' + esc(heroImage || SITE + '/og-default.png') + '"/>' +
'<script type="application/ld+json">' + JSON.stringify(jsonLd).replace(/</g, '\\u003c') + '</script>' +
'<style>' +
'* { box-sizing: border-box; margin: 0; padding: 0; }' +
'body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #fafaf8; color: #1a1a1a; min-height: 100vh; }' +
'.nav { position: sticky; top: 0; z-index: 100; display: flex; align-items: center; justify-content: space-between; padding: 0 28px; height: 52px; border-bottom: 0.5px solid #2a2b2e; background: #0e0f11; }' +
'.nav-logo { display: flex; align-items: center; text-decoration: none; }' +
'.nav-logo img { height: 22px; width: auto; display: block; }' +
'.nav-logo img.nav-logo-mark { display: none; }' +
'@media (max-width: 600px) { .nav-logo img.nav-logo-full { display: none; } .nav-logo img.nav-logo-mark { display: block; } }' +
'.nav-links { display: flex; gap: 28px; }' +
'.nav-link { font-size: 12px; color: #ffffff; letter-spacing: 0.06em; text-transform: uppercase; text-decoration: none; }' +
'.nav-link:hover, .nav-link.active { color: #ffffff; }' +
'.nav-link.active { border-bottom: 2px solid #4a9edd; padding-bottom: 2px; }' +
'.nav-right { display: flex; align-items: center; gap: 14px; }' +
'.nav-btn { font-size: 11px; color: #ffffff; border: 0.5px solid #2a2b2e; padding: 5px 12px; border-radius: 4px; cursor: pointer; text-decoration: none; }' +
'.nav-btn.cta { color: #4a9edd; border-color: #4a9edd; }' +
'.breadcrumb { max-width: 900px; margin: 18px auto 0; padding: 0 24px; font-size: 12px; color: #888; }' +
'.breadcrumb a { color: #888; text-decoration: none; } .breadcrumb a:hover { color: #1a1a1a; }' +
'.page { max-width: 900px; margin: 0 auto; padding: 14px 24px 64px; display: grid; grid-template-columns: 280px 1fr; gap: 32px; }' +
'@media (max-width: 640px) { .page { grid-template-columns: 1fr; } }' +
'.hero-img { width: 100%; border-radius: 8px; border: 0.5px solid #e5e5e5; background: #fff; object-fit: contain; aspect-ratio: 1; }' +
'.hero-placeholder { width: 100%; aspect-ratio: 1; border-radius: 8px; border: 0.5px dashed #d9d6cc; background: #fff; display: flex; align-items: center; justify-content: center; color: #bbb; font-size: 12px; }' +
'.hero-swatch { display: block; width: 40%; aspect-ratio: 1; border-radius: 50%; }' +
'.eyebrow { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #1d6fb8; font-weight: 700; margin-bottom: 6px; }' +
'h1 { font-size: 26px; line-height: 1.25; margin-bottom: 14px; }' +
'.price-line { font-size: 20px; font-weight: 700; margin-bottom: 16px; }' +
'.desc { font-size: 14px; line-height: 1.6; color: #333; margin-bottom: 18px; }' +
'.chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 20px; }' +
'.chip { font-size: 11px; text-transform: capitalize; background: #eef2f6; color: #345; padding: 4px 10px; border-radius: 20px; }' +
'.section-title { font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #555; margin: 22px 0 10px; }' +
'.spec-row { display: flex; justify-content: space-between; font-size: 13px; padding: 8px 0; border-bottom: 0.5px solid #ececec; }' +
'.comp-block { font-size: 14px; line-height: 1.55; background: #f7f6f3; border-left: 3px solid #1a1a1a; padding: 12px 14px; border-radius: 4px; }' +
'.spring-req { font-size: 13px; margin-bottom: 6px; }' +
'.spec-label { color: #777; } .spec-value { font-weight: 600; }' +
'.variant-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px; border: 0.5px solid #e5e5e5; border-radius: 6px; background: #fff; margin-bottom: 8px; }' +
'.variant-left { display: flex; align-items: center; gap: 10px; min-width: 0; }' +
'.variant-media { flex: 0 0 44px; width: 44px; height: 44px; border-radius: 4px; overflow: hidden; background: #f4f3ee; display: flex; align-items: center; justify-content: center; }' +
'.variant-media img { width: 100%; height: 100%; object-fit: contain; display: block; background: #fff; }' +
'.variant-media-swatch { width: 24px; height: 24px; border-radius: 50%; display: block; }' +
'@media (max-width: 480px) { .variant-media { flex-basis: 36px; width: 36px; height: 36px; } .variant-media-swatch { width: 20px; height: 20px; } }' +
'.variant-info { display: flex; flex-direction: column; gap: 3px; }' +
'.variant-label { font-size: 13px; font-weight: 700; }' +
'.variant-sub { font-size: 12px; color: #666; }' +
'.stock.in { color: #1e7d32; margin-left: 6px; } .stock.out { color: #b23; margin-left: 6px; }' +
BUY_BTN_CSS +
'.disc-badge { display: inline-block; font-size: 11px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #8a3b12; background: #fff4ec; border: 0.5px solid #f0c9ad; border-radius: 4px; padding: 4px 9px; margin: -6px 0 14px; }' +
'.successor { display: flex; gap: 14px; align-items: flex-start; padding: 12px; border: 0.5px solid #e5e5e5; border-radius: 8px; background: #fff; }' +
'.successor-media { flex: 0 0 88px; width: 88px; height: 88px; border-radius: 6px; overflow: hidden; background: #fff; border: 0.5px solid #ececec; }' +
'.successor-media img { width: 100%; height: 100%; object-fit: contain; display: block; }' +
'.successor-body { display: flex; flex-direction: column; gap: 4px; min-width: 0; }' +
'.successor-name { font-size: 15px; font-weight: 700; color: #1a1a1a; text-decoration: none; } .successor-name:hover { color: #1d6fb8; }' +
'.successor-note { font-size: 12px; color: #777; }' +
'.successor-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 6px; }' +
'.build-fit-line { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin: 10px 0 2px; font-size: 12.5px; }' +
'.build-fit-line[hidden] { display: none; }' +
'.bfl-tag { display: inline-block; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; padding: 2px 8px; border-radius: 10px; white-space: nowrap; }' +
'.bfl-tag.green { background: #e7f6ee; color: #1e7a4d; border: 0.5px solid #9edbbb; }' +
'.bfl-tag.neutral { background: #f0f1f3; color: #555; border: 0.5px solid #d9dbdf; }' +
'.bfl-tag.amber { background: #fdf3e2; color: #8a6d3b; border: 0.5px solid #f3d9a8; }' +
'.bfl-tag.red { background: #fdeae4; color: #b24a2a; border: 0.5px solid #f3bfae; }' +
'.bfl-tag.muted { background: #f4f3ee; color: #888; border: 0.5px solid #e5e2d8; }' +
'.bfl-why { color: #777; }' +
'.bfl-link { color: #1d6fb8; font-weight: 700; text-decoration: none; white-space: nowrap; }' +
'.add-to-build { display: inline-block; margin-top: 12px; font-size: 12px; font-weight: 700; color: #1d6fb8; background: #fff; border: 0.5px solid #a7cdec; border-radius: 4px; padding: 8px 14px; text-decoration: none; }' +
'.add-to-build:hover { background: #eaf4fc; }' +
'.successor-link { font-size: 12px; color: #1d6fb8; text-decoration: none; } .successor-link:hover { text-decoration: underline; }' +
'@media (max-width: 480px) { .successor-media { flex-basis: 64px; width: 64px; height: 64px; } }' +
'.restricted { font-size: 13px; font-weight: 600; line-height: 1.45; color: #8a3b12; background: #fff4ec; border: 0.5px solid #f0c9ad; border-radius: 6px; padding: 9px 12px; margin-bottom: 10px; }' +
'.fitguides { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 2px; }' +
'.fitguide { display: flex; flex-direction: column; gap: 2px; padding: 9px 13px; border: 0.5px solid #e5e5e5; border-radius: 7px; background: #fff; text-decoration: none; }' +
'.fitguide:hover { border-color: #1d6fb8; }' +
'.fg-gun { font-size: 13px; font-weight: 700; color: #1a1a1a; text-decoration: none; }' +
'.fg-go { font-size: 11px; color: #1d6fb8; text-decoration: none; }' +
'a.fg-gun:hover { color: #1d6fb8; } a.fg-go:hover { text-decoration: underline; }' +
'.fitguide-note { font-size: 11.5px; color: #888; margin: 6px 0 2px; }' +
'.fn-features { flex-direction: column; flex-wrap: nowrap; }' +
'.fn-features .fitguide { max-width: 100%; }' +
'.fn-features .fg-gun { overflow-wrap: anywhere; }' +
'.fit-lock { font-size: 13px; color: #8a4b00; background: #fff6e8; border: 0.5px solid #f0d3a6; border-radius: 6px; padding: 8px 11px; margin: 0 0 8px; }' +
'.fit-group { font-size: 12px; font-weight: 700; color: #333; margin: 12px 0 4px; }' +
'.fit-list { list-style: none; margin: 0; padding: 0; }' +
'.cut-line { font-size: 14px; margin: 2px 0 8px; }' +
'.cut-list { list-style: none; margin: 2px 0 8px; padding: 0; font-size: 14px; }' +
'.cut-list li { padding: 2px 0; }' +
'.cut-variant { font-weight: 600; }' +
'.fit-row { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 7px 0; border-bottom: 0.5px solid #ececec; font-size: 13px; }' +
'.fit-row a { color: #1a1a1a; text-decoration: none; font-weight: 600; } .fit-row a:hover { color: #1d6fb8; }' +
'.fit-price { color: #555; white-space: nowrap; }' +
'.fit-note { display: block; font-size: 11.5px; font-weight: 400; color: #888; margin-top: 2px; }' +
'.fiton-intro { font-size: 13px; line-height: 1.5; color: #555; margin: 0 0 8px; }' +
'.fiton { width: 100%; border-collapse: collapse; font-size: 13px; }' +
'.fiton th, .fiton td { text-align: left; vertical-align: top; padding: 8px 8px 8px 0; border-bottom: 0.5px solid #ececec; }' +
'.fiton thead th { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #888; }' +
'.fiton tbody th { font-weight: 600; color: #1a1a1a; width: 38%; }' +
'.fiton-tier { display: block; }' +
'.fiton-sub { display: block; font-size: 11.5px; font-weight: 400; color: #888; margin-top: 2px; }' +
'.fiton-size { font-weight: 700; color: #1a1a1a; white-space: nowrap; }' +
'.fiton-rest { font-weight: 400; color: #666; }' +
'.fit-tag { display: inline-block; font-size: 11.5px; font-weight: 700; padding: 3px 9px; border-radius: 20px; white-space: nowrap; }' +
'.fit-tag-green { background: #e3f3e8; color: #1d6b37; }' +
'.fit-tag-neutral { background: #eef0f2; color: #3d4650; }' +
'.fit-tag-amber { background: #fff1d6; color: #8a5a00; }' +
'.fit-tag-red { background: #fde8e7; color: #a8261c; }' +
'.fit-tag-muted { background: #f3f3f1; color: #7a7a7a; border: 0.5px dashed #cfcfc9; }' +
'.fit-reason { display: block; font-size: 11.5px; color: #777; margin-top: 4px; line-height: 1.4; }' +
'.fiton-none { font-size: 13px; }' +
'.fiton-none .fit-reason { display: inline; margin-left: 8px; }' +
'.builds-row { display: flex; gap: 12px; flex-wrap: wrap; }' +
'.build-card { display: flex; flex-direction: column; gap: 4px; width: 160px; text-decoration: none; color: #1a1a1a; }' +
'.build-card img { width: 100%; aspect-ratio: 4/3; object-fit: cover; border-radius: 6px; border: 0.5px solid #e5e5e5; }' +
'.build-name { font-size: 13px; font-weight: 600; } .build-owner { font-size: 11px; color: #888; }' +
'.disclosure { font-size: 11px; color: #999; margin-top: 10px; font-style: italic; }' +
'.footer-bar { max-width: 900px; margin: 0 auto; padding: 24px; display: flex; flex-wrap: wrap; gap: 6px 16px; justify-content: space-between; border-top: 0.5px solid #e5e5e5; font-size: 11px; color: #999; }' +
'.footer-bar a { color: #999; }' +
'.nav-toggle { display: block; background: none; border: 0; padding: 8px; margin: 0 -8px 0 0; cursor: pointer; }' +
'.nav-toggle span { display: block; width: 20px; height: 2px; background: #e8e6e1; border-radius: 2px; }' +
'.nav-toggle span + span { margin-top: 4px; }' +
'.nav-profile { display: none; align-items: center; justify-content: center; width: 34px; height: 34px; border: 0.5px solid #2a2b2e; border-radius: 50%; color: #ffffff; text-decoration: none; }' +
'.nav-profile svg { width: 19px; height: 19px; }' +
'.nav-menu { display: none; }' +
'.nav-menu .nav-sub { border-top: 2px solid #4a9edd; border-bottom: 2px solid #4a9edd; }' +
'.nav-menu .nav-sub summary { padding: 13px 28px; font-size: 13px; letter-spacing: 0.06em; text-transform: uppercase; color: #ffffff; cursor: pointer; list-style: none; border-bottom: 0.5px solid #1a1b1e; }' +
'.nav-menu .nav-sub summary::-webkit-details-marker { display: none; }' +
'.nav-menu .nav-sub summary::after { content: " ▾"; color: #6a6b6e; }' +
'.nav-menu .nav-sub[open] summary::after { content: " ▴"; }' +
'.nav-menu .nav-sub a { display: block; padding-left: 44px; }' +
'.nav-drop { position: relative; display: flex; align-items: center; padding: 16px 0; margin: -16px 0; }' +
'.nav-drop > .nav-link::after { content: " ▾"; color: #6a6b6e; }' +
'.nav-drop-menu { display: none; position: absolute; top: 100%; left: -18px; min-width: 200px; padding: 6px 0; background: #0e0f11; border: 0.5px solid #2a2b2e; border-top: 0; border-radius: 0 0 6px 6px; box-shadow: 0 10px 24px rgba(0,0,0,0.35); z-index: 101; }' +
'.nav-drop:hover .nav-drop-menu, .nav-drop:focus-within .nav-drop-menu { display: block; }' +
'.nav-drop-menu a { display: block; padding: 11px 18px; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: #ffffff; text-decoration: none; white-space: nowrap; }' +
'.nav-drop-menu a:hover, .nav-drop-menu a:focus { background: #17181b; color: #4a9edd; }' +
'@media (min-width: 821px) {' +
'  .nav-menu { position: absolute; top: 52px; right: 28px; min-width: 190px; background: #0e0f11; border: 0.5px solid #2a2b2e; border-top: 0; border-radius: 0 0 6px 6px; flex-direction: column; padding: 6px 0; z-index: 99; box-shadow: 0 10px 24px rgba(0,0,0,0.35); }' +
'  .nav-menu.open { display: flex; }' +
'  .nav-menu a { padding: 11px 18px; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: #ffffff; text-decoration: none; white-space: nowrap; }' +
'  .nav-menu a:hover { background: #17181b; color: #4a9edd; }' +
'  .nav-menu .nav-sub summary { padding: 11px 18px; font-size: 12px; }' +
'  .nav-menu .nav-sub a { padding-left: 34px; }' +
'}' +
'@media (max-width: 820px) {' +
'  .nav-links { display: none; }' +
'  .nav-signin-inline { display: none; }' +
'  .nav-profile { display: flex; }' +
'  .nav-menu { position: absolute; top: 52px; left: 0; right: 0; background: #0e0f11; border-bottom: 0.5px solid #2a2b2e; flex-direction: column; padding: 8px 0; z-index: 99; }' +
'  .nav-menu.open { display: flex; }' +
'  .nav-menu a { padding: 13px 28px; font-size: 13px; letter-spacing: 0.06em; text-transform: uppercase; color: #ffffff; text-decoration: none; border-bottom: 0.5px solid #1a1b1e; }' +
'  .nav-menu a.signout { color: #ffffff; }' +
'}' +
'</style>' +
'</head><body>' +
'<nav class="nav">' +
  '<a class="nav-logo" href="/"><img class="nav-logo-full" src="assets/gunforma-logo.png" alt="Gunforma"><img class="nav-logo-mark" src="assets/gunforma-mark.png" alt="Gunforma"></a>' +
  '<div class="nav-links">' +
    '<div class="nav-drop"><a class="nav-link" href="gunforma-builds.html">Builds</a><div class="nav-drop-menu"><a href="gunforma-builds.html">Community Builds</a><a href="build-templates.html">Build Templates</a></div></div>' +
    '<a class="nav-link active" href="gunforma-parts-catalog.html">Parts Catalog</a>' +
    '<a class="nav-link" href="gunforma-armory.html">Armory</a>' +
    '<a class="nav-link" href="guides.html">Guides</a>' +
  '</div>' +
  '<div class="nav-right">' +
    '<a class="nav-btn nav-signin-inline" href="gunforma-signin.html" id="nav-signin">Sign in</a>' +
    '<a class="nav-btn cta" href="gunforma-post-build.html">+ Post your build</a>' +
    '<a class="nav-profile" href="gunforma-signin.html" aria-label="Account"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 4-6 8-6s8 2 8 6" stroke-linecap="round"/></svg></a>' +
    '<button class="nav-toggle" type="button" aria-label="Menu" aria-expanded="false" aria-controls="nav-menu"><span></span><span></span><span></span></button>' +
  '</div>' +
'<div class="nav-menu" id="nav-menu">' +
  '<a href="gunforma-builds.html">Community Builds</a>' +
  '<a href="build-templates.html">Build Templates</a>' +
  '<a href="gunforma-parts-catalog.html">Parts Catalog</a>' +
  '<a href="gunforma-armory.html">Armory</a>' +
  '<a href="guides.html">Guides</a>' +
  navSubHtml() +
  '<a class="anon" href="gunforma-signin.html">Sign in</a>' +
  '<a class="anon" href="gunforma-signup.html">Create account</a>' +
'</div>' +
'</nav>' +
'<div class="breadcrumb">' +
  '<a href="gunforma-parts-catalog.html">Parts Catalog</a> / ' +
  '<a href="gunforma-parts-catalog.html?category=' + encodeURIComponent(product.category) + '">' + esc(categoryPlural) + '</a> / ' +
  esc(shownName) +
'</div>' +
'<div class="page">' +
  '<div>' + (heroImage
    ? '<img class="hero-img" src="' + esc(heroImage) + '" alt="' + esc(shownName) + '" loading="eager"' +
        ' onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'flex\'" />' +
      heroSwatchHtml.replace('class="hero-placeholder"', 'class="hero-placeholder" style="display:none"')
    : heroSwatchHtml) + '</div>' +
  '<div>' +
    '<div class="eyebrow">' + esc(categorySingular) + ' &middot; Sig Sauer P365</div>' +
    '<h1>' + esc(shownName) + '</h1>' +
    (discontinued ? '<div class="disc-badge">Discontinued</div>' : '') +
    (priceText ? '<div class="price-line">' + esc(priceText) + '</div>' : '') +
    // "Fits your build": an empty placeholder in the served document — one
    // page for everyone, cacheable, nothing a crawler sees — filled by
    // js/build-fit-line.js only when a build in progress exists in this
    // browser (the Armory's localStorage draft), judged by the SAME module
    // as the Armory (js/armory-fit.js).
    (discontinued ? '' :
      '<div id="build-fit-line" class="build-fit-line" data-product-id="' + esc(product.id) + '" data-category="' + esc(product.category) + '" hidden></div>') +
    (product.description ? '<div class="desc">' + esc(product.description) + '</div>' : '') +
    bestForHtml +
    (product.fitment_notes ? '<div class="desc"><strong>Fitment notes:</strong> ' + esc(product.fitment_notes) + '</div>' : '') +
    (product.build_warning ? '<div class="desc" style="color:#b23"><strong>Heads up:</strong> ' + esc(product.build_warning) + '</div>' : '') +
    // The generated Compensation block, prominent and ABOVE the spec table
    // — a buyer's sentence, not a spec row — then the recoil spring: the
    // requirement in words, the catalog's compatible springs under it.
    (compSec && compSec.comp && compSec.comp.length
      ? '<div class="section-title">Compensation</div>' +
        '<div class="comp-block">' + compSec.comp.map((s) => esc(s)).join(' ') + '</div>'
      : '') +
    (compSec && compSec.springs
      ? '<div class="section-title">Recoil spring</div>' +
        '<div class="spring-req">Requires the ' +
          esc(compSec.className || (compSec.springs.len + 'in')) + ' recoil spring assembly.</div>' +
        (compSec.springs.items.length
          ? '<div class="fit-group">Compatible springs</div>' +
            '<ul class="fit-list">' + compSec.springs.items.map((it) =>
              '<li class="fit-row"><span><a href="' + esc(it.href) + '">' + esc(it.name) + '</a>' +
                (it.note ? '<span class="fit-note">' + esc(it.note) + '</span>' : '') + '</span>' +
              (it.priceFrom != null ? '<span class="fit-price">From $' + it.priceFrom.toFixed(2) + '</span>' : '') +
              '</li>').join('') + '</ul>'
          : '')
      : '') +
    '<div class="section-title">Specs</div>' +
    commonSpecs + specRowsHtml +
    fitGuidesHtml +
    magazineHubsHtml +
    (discontinued
      // No Buy section: where the reader goes instead, then the options the
      // part came in — photo or swatch and label, no price, no button — so an
      // owner can still find theirs.
      ? discontinuedHtml(disc) +
        (variants.length
          ? '<div class="section-title">Options</div>' +
            variants.map((v) => ({ v, label: variantLabel(v) }))
              .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))
              .map((o) => '<div class="variant-row"><div class="variant-left">' + variantMediaHtml(o.v, o.label) +
                '<div class="variant-info"><span class="variant-label">' + esc(o.label) + '</span></div></div></div>').join('')
          : '')
      : '<div class="section-title">Buy</div>' +
        // Capacity-restricted states, directly above the buttons they are
        // about. One line that wraps on a phone; the codes are the maker's.
        (restrictedStates && restrictedStates.length
          ? '<div class="restricted">Not available in: ' + esc(restrictedStates.join(', ')) + '</div>'
          : '') +
        variantRowsHtml +
        // Says what is true of the links above it: partner-only, maker-only,
        // both — or nothing at all when there is no link to disclose.
        (disclosure ? '<div class="disclosure">' + esc(disclosure) + '</div>' : '') +
        // Into the Armory: with a build in progress the part goes straight
        // in; without one the Armory asks what you're starting with first
        // (?add= — the 2026-11-10 flow). An internal link, never a buy link.
        '<a class="add-to-build" href="gunforma-armory.html?add=' + esc(product.id) + '">+ Add to Armory build</a>') +
    // What fits this part, after the buy rows so a long list never pushes
    // them down. Nothing renders when nothing is listed.
    fitsOnHtml(fitsOn) +
    opticCutsHtml(opticCuts) +
    fitHtml +
    fieldNotesHtml +
    buildsHtml +
  '</div>' +
'</div>' +
'<div class="footer-bar">' +
  '<span>&copy; 2026 Gunforma &middot; All rights reserved</span>' +
  '<span><a href="gunforma-legal.html#legal">Legal</a> &middot; <a href="gunforma-legal.html#affiliate">Affiliate disclosure</a> &middot; <a href="gunforma-legal.html#contact">Contact</a></span>' +
'</div>' +
// The nav above is the signed-out one for everyone (cacheable, what a
// crawler sees); navScript() loads nav.js, which repaints it for a
// signed-in visitor and wires the hamburger. See _page-chrome.mjs.
navScript() +
// The fit line's modules, after navScript() so window.sb exists when
// build-fit-line.js initialises. slide-fit stays the ONE copy of the tier
// rule — the browser file, which this function also evaluates server-side
// for the "Fits on" grids (_slide-fit.mjs).
'<script src="js/slide-fit.js"></script>' +
'<script src="js/armory-fit.js"></script>' +
'<script src="js/build-fit-line.js"></script>' +
ANALYTICS_SNIPPET + '</body></html>';
}

export default async (req) => {
  const slug = extractSlug(req);
  if (!slug || !SLUG_RE.test(slug)) return notFound(slug);

  let product;
  try {
    product = await fetchProduct(slug);
  } catch (err) {
    // Not a 404: PostgREST did not say the part is absent, it failed to say
    // anything. 503 + Retry-After keeps the page in the index (_pg.mjs).
    console.error('[product-page] product lookup failed', err);
    return unavailable();
  }
  // PostgREST answered, with zero rows — the one real not-found.
  if (!product) return notFound(slug);

  const meta = CATEGORY_META[product.category] || [product.category, product.category, product.category];
  const [categorySegment, categoryPlural] = meta;
  let categorySingular = meta[2];

  let specs = [];
  let specRaw = null;
  let specFailed = false;
  try {
    const got = await fetchSpecs(product.category, product.id);
    specs = got.rows;
    specRaw = got.raw;
  } catch (err) {
    specFailed = true;
    console.error('[product-page] spec lookup failed for ' + product.category, err);
    // Non-fatal — page still renders with common specs only.
  }

  // An Other Part reads as what it is ("Thumb ledge for the Sig Sauer P365"),
  // not "Other Part for …": its part type is the singular name.
  const partType = (specs.find((s) => s.partType) || {}).partType;
  if (partType) categorySingular = partType.charAt(0).toUpperCase() + partType.slice(1);

  let builds = [];
  try {
    builds = await fetchBuildsUsing(product.id);
  } catch (err) {
    // Non-fatal: the product page is the product page with or without the
    // builds row, and a builds hiccup must not take down a buy page.
    console.error('[product-page] builds lookup failed', err);
  }

  let fitGuides = [];
  try {
    fitGuides = await fetchFitGuides(product.category, product.id);
  } catch (err) {
    // Non-fatal: the product page is the product page with or without
    // these links, and a fit-chain hiccup must not 502 a buy page.
    console.error('[product-page] fit-guide lookup failed', err);
  }

  let restrictedStates = [];
  try {
    restrictedStates = await fetchRestrictedStates(product.id);
  } catch (err) {
    // Non-fatal, like the two above — and expected for the minutes between
    // this deploy and supabase/migrations_archive/magazine_category.sql being applied, when the
    // column does not exist and PostgREST answers 400 here.
    console.error('[product-page] restricted-states lookup failed', err);
  }

  let magazineHubs = [];
  try {
    magazineHubs = await fetchMagazineHubs(product.category, product.id);
  } catch (err) {
    // Non-fatal, same as the three above — and expected until the
    // magazine_housing_fit migration is applied, when the table is absent.
    console.error('[product-page] magazine-hub lookup failed', err);
  }

  // Barrel <-> slide fit. Non-fatal like the reads above: the page is the
  // page with or without it. It needs this part's own spec row for the
  // thread rule, so a failed spec read skips it rather than guess.
  // x-fit-section says which happened, so it is observable from outside:
  // n/a (not a slide or barrel) | no-spec | failed | listed:<n> (n may be 0),
  // either of the last two with ;locked for a barrel the maker locks.
  let fit = null;
  let fitState = 'n/a';
  if (product.category === 'slide' || product.category === 'barrel') {
    if (specFailed || !specRaw) {
      fitState = 'no-spec';
    } else {
      try {
        fit = await fetchFitSection(product.category, product.id, specRaw);
        fitState = 'listed:' + (fit ? fit.items.length : 0) + (fit && fit.locked ? ';locked' : '');
      } catch (err) {
        console.error('[product-page] barrel/slide fit lookup failed', err);
        // The list is unknown, but a lock is known from the spec row, and a
        // locked barrel's warning never depends on the fit read.
        const lock = product.category === 'barrel' ? lockInfo(specRaw) : null;
        if (lock && lock.locked) fit = { kind: 'barrel', items: [], locked: true, lockBrands: lock.brands, threadedNotStated: false };
        fitState = 'failed' + (fit ? ';locked' : '');
      }
    }
  }

  // Factory X-series note (P320 barrels). Non-fatal; x-x-series reports it,
  // `failed` on every barrel page until the migration adds the column.
  let xSeries = 'n/a';
  try {
    xSeries = await fetchXSeries(product);
  } catch (err) {
    console.error('[product-page] X-series lookup failed', err);
    xSeries = 'failed';
  }

  // Slide-on-grip fit by tier. Non-fatal like the reads above; x-fits-on
  // says what happened (see fetchFitsOn), and failed when a read threw.
  let fitsOn = { state: 'n/a', grid: null };
  try {
    fitsOn = await fetchFitsOn(product.category, product.id);
  } catch (err) {
    console.error('[product-page] fits-on lookup failed', err);
    fitsOn = { state: 'failed', grid: null };
  }

  // Compensation block + recoil springs (slides only). Non-fatal, two
  // tolerant reads — the first names columns the fit-rules migration adds,
  // so until it applies the page renders no block. x-comp-label:
  // n/a | none | rendered | failed; x-springs: n/a | listed:<n>.
  let compSec = { state: 'n/a', comp: [], springs: null };
  try {
    compSec = await fetchCompSection(product, specRaw);
  } catch (err) {
    console.error('[product-page] comp section failed', err);
    compSec = { state: 'failed', comp: [], springs: null };
  }

  // A discontinued part's successor or similar parts. Non-fatal like the
  // reads above; x-discontinued says which: n/a | replaced:<slug> |
  // similar:<n> | failed.
  let disc = { state: 'n/a', successor: null, similar: [] };
  try {
    disc = await fetchDiscontinued(product);
  } catch (err) {
    console.error('[product-page] discontinued lookup failed', err);
    disc = { state: 'failed', successor: null, similar: [] };
  }

  // Featured in Field Notes. Non-fatal like the reads above — it reads the
  // bundled article files, not the database. x-field-notes: listed:<n>
  // (0 renders nothing) | failed.
  let fieldNotes = [];
  let fieldNotesState;
  try {
    fieldNotes = await featuredNotesFor(product.slug);
    fieldNotesState = 'listed:' + fieldNotes.length;
  } catch (err) {
    console.error('[product-page] field-notes lookup failed', err);
    fieldNotesState = 'failed';
  }

  // A slide's optic cuts and the red dots under each; an optic's slides.
  // Non-fatal like the reads above; x-optic-cuts says what rendered.
  let opticCuts = { state: 'n/a', sec: null };
  if (!product.is_discontinued) {
    try {
      opticCuts = await fetchOpticCutSection(product);
    } catch (err) {
      console.error('[product-page] optic-cut section failed', err);
      opticCuts = { state: 'failed', sec: null };
    }
  }

  const html = renderPage({ product, specs, categorySegment, categoryPlural, categorySingular, builds, fitGuides, restrictedStates, magazineHubs, fit, fitsOn: fitsOn.grid, disc, compSec, fieldNotes, opticCuts: opticCuts.sec, xSeries });
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=1800',
      'x-fit-section': fitState,
      'x-x-series': xSeries,
      'x-comp-label': compSec.state,
      'x-springs': compSec.springs ? 'listed:' + compSec.springs.items.length : 'n/a',
      'x-fits-on': fitsOn.state,
      'x-optic-cuts': opticCuts.state,
      'x-discontinued': disc.state,
      'x-field-notes': fieldNotesState,
      // Durable, shared across every edge node — see _cache.mjs for the
      // measurement that put it here.
      'Netlify-CDN-Cache-Control': CDN_CACHE_PAGE,
    },
  });
};
