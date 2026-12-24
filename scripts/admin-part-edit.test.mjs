// Edit part (gunforma-admin-part.html ?edit, ?edit=<slug>), 2026-12-14.
// Runs the page's OWN functions, lifted by name, never a copy, against a
// recording supabase stub and a small fake DOM:
//
// - ?edit alone is a search: brand, name, address and variant SKU match,
//   every word typed must appear; a result shows brand + name, category,
//   platform, active variant count and a discontinued badge, and opens
//   ?edit=<slug>;
// - ?edit=<slug> (or the part's id) opens the part prefilled in the add-a-part
//   sections — Product, Fitment notes, Spec sheet, Fits with, Variants,
//   Retailers, History — the variants through the add-a-variant rows
//   themselves (Change / Retire / Delete, #328–#330), not a copy;
// - the slug, the category and the id are shown locked, each with its
//   reason; prices and stock with the sync's;
// - only the fields that differ are sent, with the part's updated_at as it
//   was loaded; each changed field is marked and counted per section;
// - Check is update_product()'s dry run; its before -> after list, the
//   impact of a platform change and the warnings are shown in the
//   database's words; Save changes is off until a Check passed on exactly
//   what is on screen, and off again when the form moves; Save sends the
//   same changes and re-reads the part;
// - a blank required field never reaches the database; a refusal is shown
//   without the function prefix; "changed since you opened it" offers a
//   reload; before the migration Check says so;
// - Cancel puts the saved values back and sends nothing;
// - in edit mode the Admin bar marks "Edit part", not "Add a part".
//
// The database half is supabase/tests/product-edit.sql.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = readFileSync(join(ROOT, 'gunforma-admin-part.html'), 'utf8');

function liftBlock(kind, name) {
  const at = SRC.indexOf('\n' + kind + ' ' + name + (kind.endsWith('function') ? '(' : ' = '));
  assert.ok(at !== -1, kind + ' ' + name + ' not found in gunforma-admin-part.html');
  let i = SRC.indexOf(kind === 'const' && SRC[SRC.indexOf(' = ', at) + 3] === '[' ? '[' : '{', at), depth = 0;
  const open = SRC[i], close = open === '[' ? ']' : '}';
  for (; i < SRC.length; i++) {
    if (SRC[i] === open) depth++;
    else if (SRC[i] === close && --depth === 0) break;
  }
  return SRC.slice(at + 1, i + 1) + (kind === 'const' ? ';' : '');
}
const F = (n) => liftBlock('function', n);
const AF = (n) => liftBlock('async function', n);
const C = (n) => liftBlock('const', n);
const line = (re) => { const m = SRC.match(re); assert.ok(m, 'not found: ' + re); return m[0]; };
const lifted = [
  C('OPTION_COLS'), C('VM_FN'), C('CROSS_PLATFORM'),
  'const IDENTITY_COLS = ' + SRC.match(/\nconst IDENTITY_COLS = (\[[\s\S]*?\]);/)[1] + ';',
  C('PE_FIELDS'), C('PE_LOCKED'), line(/const PE_SYNC_WHY = .*;/), C('PE_SECTIONS'), line(/const PE_PHASE2 = .*;/), C('PE_FITS'),
  line(/const PE_PRODUCT_COLS = [^;]*;/), line(/const PE_UUID = .*;/),
  F('blank'), F('esc'), F('isHttpUrl'), F('crossesPlatforms'), F('platformById'), F('brandName'), F('datalist'), F('rulesFor'), F('lookupOptions'),
  F('chosenPlatforms'), F('existingOptsHtml'), F('existingRowHtml'), F('vmVariant'), F('vmCutName'), F('vmWhyNot'), F('renderTarget'),
  F('peKey'), F('peStrip'), F('peList'), F('peField'), F('peShown'), F('peSearchKey'), F('peSearch'), AF('peLoadSearch'), F('peResultsHtml'),
  F('renderEditSearch'), F('peFormOf'), F('peValues'), F('peChanges'), F('peSig'), F('peProblems'), AF('peLoadPart'), AF('peLoadReadonly'),
  AF('peLoadHistory'), F('peMarkNav'), F('peSecHtml'), F('peFieldHtml'), F('peLockedHtml'), F('peSpecHtml'), F('peFitsHtml'),
  C('PE_SPEC_LOCKED'), F('peSpCol'), F('peSpMirror'), F('peSpFormOf'), F('peSpValue'), F('peSpPlatforms'), F('peSpInit'), F('peSpSpringKey'),
  F('peSpChanges'), F('peSpDirty'), F('peSpSig'), F('peSpFieldHtml'), F('peSpRefreshBody'), F('peSpInput'), F('peSpPanelHtml'), AF('peSpRpc'),
  AF('peSpCheck'), AF('peSpSave'), F('peSpCancel'),
  C('BOOL_FIELDS'), C('NOT_STATED_FIELDS'), C('NUMBER_FIELDS'), C('LOOKUP_FIELDS'), C('DERIVED_FIELDS'), C('SPRING_DEFAULTS'), F('allowsNotStated'),
  C('BARREL_TYPES'), C('COMP_STYLE_CHOICES'), C('BORE_PROFILE_CHOICES'), C('SIGHT_CHOICES'), C('MAG_CHOICES'), F('fieldKind'), C('PLATFORM_FIELDS'), F('ruleApplies'), F('ruleLabel'), F('lengthsFor'), F('input'), F('springLabelFor'), F('syncSpringLabel'), F('springFieldHtml'), F('specFieldHtml'),
  line(/const LK_COLS = .*;/), line(/const LK_PIN_NOTE = .*;/), C('LK_FIELDS'), F('lkSync'), F('lkSyncWarnings'), F('lkVariantPins'), F('lkSuggest'), F('lkPinNote'), F('lkUse'), C('LK_AFF_NOTE'), C('LK_SAVE'), C('PE_ACTION_WORDS'),
  F('lkLinks'), F('lkLink'), F('lkVariantLive'), F('lkVariantName'), F('lkFormOf'), F('lkUrlBad'), F('lkWhyNot'), F('lkChanges'), F('lkPayload'),
  F('lkSig'), F('lkProblems'), F('lkBtn'), F('lkFormHtml'), F('lkRowHtml'), F('peRetailersHtml'), F('peRefreshLinks'), F('lkStart'), F('lkRedraw'),
  F('lkInput'), AF('lkCall'), AF('lkCheck'), AF('lkSave'), F('lkCancel'), F('lkPanelHtml'), F('peIsEdit'),
  F('peWhen'), F('peSameSubject'), F('peNorm'), F('peRvText'), F('peRevertWhy'), F('peEntryWhy'), F('peRvButton'), F('peHistoryHtml'),
  F('peRefreshHistory'), F('peRvStart'), AF('peRvCall'), F('peRvMoved'), AF('peRvCheck'), AF('peRvSave'), F('peRvCancel'), F('peRvPanelHtml'), F('renderEditMode'), F('peRefresh'), F('pePanel'), AF('peCall'), AF('peCheck'), AF('peSave'),
  F('peCancel'), AF('peReload'), F('peInput'), F('peClick'), AF('initEditMode'), F('onInput'), F('onClick'), F('renderPanel'), F('afterChange'),
].join('\n');

const OC_BOX = {}; OC_BOX.window = OC_BOX; vm.createContext(OC_BOX);
vm.runInContext(readFileSync(join(ROOT, 'js/optic-cuts.js'), 'utf8'), OC_BOX);
const DN_BOX = {}; DN_BOX.window = DN_BOX; vm.createContext(DN_BOX);
vm.runInContext(readFileSync(join(ROOT, 'js/display-name.js'), 'utf8'), DN_BOX);
const GN_BOX = {}; GN_BOX.window = GN_BOX; vm.createContext(GN_BOX);
vm.runInContext(readFileSync(join(ROOT, 'js/gtin-norm.js'), 'utf8'), GN_BOX);
const SP_BOX = {}; SP_BOX.window = SP_BOX; vm.createContext(SP_BOX);
vm.runInContext(readFileSync(join(ROOT, 'js/sync-pins.js'), 'utf8'), SP_BOX);

// Today's shape of a part, with obviously fake values.
const PART = {
  id: '11111111-2222-4333-8444-555555555555', slug: 'edittest-p365-ledge', name: 'P365 Ledge', category: 'other', brand_id: 'm-edit',
  family: null, url: 'https://example.com/ledge', description: 'Old description.', material: '6061 Aluminum', material_family: 'Aluminum',
  part_type: 'thumb ledge', weight_oz: 0.4, restricted_states: null, is_discontinued: false, fitment_confidence: 'unverified',
  installation_difficulty: null, best_for: ['carry'], fitment_notes: null, build_warning: 'Old warning.', build_notes: null,
  replaced_by_id: null, updated_at: '2026-12-14T10:00:00.123456+00:00',
};
const BLACK = { id: 'v-black', slug: 'edittest-p365-ledge-black', color: 'Black', finish: null, variant_label: 'Black', sku: 'ETL-BLK', upc: '0719104541233',
  msrp: 40, is_default: true, primary_image_url: 'https://example.com/l1.jpg', retired_at: null };
const OLD = Object.assign({}, BLACK, { id: 'v-old', slug: 'edittest-p365-ledge-red', color: 'Red', variant_label: 'Red', is_default: false, retired_at: '2026-12-01T00:00:00Z' });
const SEARCH_ROWS = [
  { id: PART.id, slug: PART.slug, name: PART.name, category: 'other', brand_id: 'm-edit', is_discontinued: false },
  { id: 'p-2', slug: 'norsso-reptile-c-p365xl', name: 'Reptile C', category: 'slide', brand_id: 'm-norsso', is_discontinued: false },
  { id: 'p-3', slug: 'norsso-old-slide', name: 'Old Slide 3.1', category: 'slide', brand_id: 'm-norsso', is_discontinued: true },
];
// Retailer links, as the section reads them (LK_COLS). Obviously fake shops.
const AWIN_A = 'https://www.awin1.com/cread.php?awinmid=99001&awinaffid=2959345&clickref=build-detail_edittest-p365-ledge&ued=https%3A%2F%2Fshop.example.com%2Fledge';
const LINK_A = { id: 'l-a', variant_id: 'v-black', url: 'https://shop.example.com/ledge', affiliate_url: AWIN_A, notes: null, op_mpn: 'ETL-MPN', op_gtin: null,
  op_merchant_product_id: null, op_last_matched_by: 'stored_op_mpn', retired_at: null, street_price: 37.5, in_stock: true, last_checked: '2026-12-13',
  created_at: '2026-12-01T00:00:00Z', partners: { slug: 'example-shop', name: 'Example Shop' } };
const LINK_R = { id: 'l-r', variant_id: 'v-black', url: 'https://plain.example.com/ledge', affiliate_url: null, notes: 'old listing', op_mpn: null, op_gtin: null,
  op_merchant_product_id: null, op_last_matched_by: null, retired_at: '2026-12-10T00:00:00Z', street_price: null, in_stock: null, last_checked: null,
  created_at: '2026-11-01T00:00:00Z', partners: { slug: 'plain-shop', name: 'Plain Shop' } };
const LINK_OLD = Object.assign({}, LINK_A, { id: 'l-old', variant_id: 'v-old', retired_at: '2026-12-01T00:00:00Z' });
const LINKS = [LINK_R, LINK_A, LINK_OLD];
const VARIANT_ROWS = [
  { product_id: PART.id, sku: 'ETL-BLK', retired_at: null }, { product_id: PART.id, sku: 'ETL-RED', retired_at: '2026-12-01' },
  { product_id: 'p-2', sku: 'NRC-RMR-BLK', retired_at: null }, { product_id: 'p-2', sku: 'NRC-2', retired_at: null },
];

function page({ key = PART.slug, rpc, part = PART, history, links = LINKS, rules = [], specs = {} } = {}) {
  const calls = [], reads = [], els = {}, changed = {};
  const nav = ['gunforma-admin-queue.html', 'gunforma-admin-part.html', 'gunforma-admin-part.html?edit', 'gunforma-admin-data.html'].map((href) => {
    const cls = new Set(href === 'gunforma-admin-part.html' ? ['nav-right-link', 'here'] : ['nav-right-link']);
    const attrs = { href, ...(href === 'gunforma-admin-part.html' ? { 'aria-current': 'page' } : {}) };
    return { cls, attrs, getAttribute: (n) => attrs[n] ?? null, setAttribute: (n, v) => { attrs[n] = v; }, removeAttribute: (n) => { delete attrs[n]; },
      classList: { toggle: (c, on) => { if (on) cls.add(c); else cls.delete(c); } } };
  });
  const el = (id) => (els[id] = els[id] || { innerHTML: '', textContent: '', id });
  const document = {
    querySelectorAll(sel) {
      if (sel === '[data-pef]') return Array.from((els.app ? els.app.innerHTML : '').matchAll(/data-pef="([a-z_]+)"/g)).map((m) => ({
        dataset: { pef: m[1] }, classList: { toggle: (c, on) => { changed[m[1]] = on; } } }));
      if (sel === '.nav-right .nav-right-link') return nav;
      if (sel === '[data-lkf]') return Array.from(((els['pe-links-body'] || {}).innerHTML || '').matchAll(/data-lkf="([a-z_]+)"/g)).map((m) => ({
        dataset: { lkf: m[1] }, classList: { toggle: (c, on) => { changed['lk.' + m[1]] = on; } } }));
      return [];
    },
    querySelector: (sel) => (sel === '[data-pe-search]' ? { focus() {} } : /^\[data-pin-note=/.test(sel) ? el('pin-note:' + sel.slice(16, -2)) : null),
  };
  const table = (t) => {
    if (t === 'products') return reads.filter((r) => r.t === 'products').length === 1 && key === '' ? SEARCH_ROWS : [part];
    return ({ product_internal: { internal_notes: 'Staff only.' }, product_platforms: [{ platform_id: 'pl-365' }], product_variants: VARIANT_ROWS,
      affiliate_links: links, ...specs })[t] ?? [];
  };
  const sb = {
    rpc: async (fn, args) => {
      calls.push({ fn, args: JSON.parse(JSON.stringify(args)) });
      if (rpc) { const r = await rpc(fn, args); if (r) return r; }
      if (fn === 'part_history') return { data: history || [{ at: '2026-12-14T09:00:00Z', kind: 'part', action: 'edit', who: 'test_admin', changes: [{ text: 'Name "A" → "B"' }] }], error: null };
      if (fn !== 'update_product' && fn !== 'update_variant' && fn !== 'update_variant_links' && fn !== 'update_product_specs') throw new Error('unexpected rpc ' + fn);
      const changes = Object.keys(args.p_changes).map((k) => ({ field: k, text: k + ' old → new' }));
      return args.p_dry_run
        ? { data: null, error: { code: 'P0DRY', details: JSON.stringify({ changes, warnings: [], impact: [], approved: true, missing: [] }) } }
        : { data: { message: 'Changed "P365 Ledge": ' + changes.map((c) => c.text).join('; ') + '.' }, error: null };
    },
    from(t) {
      const r = { t, filters: [] }; reads.push(r);
      const q = {
        select: (c) => { r.select = c; return q; }, eq: (a, b) => { r.filters.push([a, b]); return q; }, in: (a, b) => { r.filters.push([a, b]); return q; },
        order: () => q, gt: () => q, limit: () => q,
        maybeSingle: async () => { const d = table(t); return { data: Array.isArray(d) ? d[0] || null : d, error: null }; },
        then: (ok, bad) => Promise.resolve({ data: table(t), error: null }).then(ok, bad),
      };
      return q;
    },
  };
  const env = {
    S: { category: '', product: {}, specs: {}, variants: [], saved: null, defaultUid: 0, platforms: new Set(), target: null, edit: null, vm: null, vmFlash: null },
    L: { platforms: [{ id: 'pl-365', slug: 'p365', name: 'P365' }, { id: 'pl-320', slug: 'p320', name: 'P320' }],
         manufacturers: [{ id: 'm-edit', name: 'Edittest' }, { id: 'm-norsso', name: 'Norsso' }],
         materials: [{ material_family: 'Aluminum' }, { material_family: 'Steel' }], rules, footprints: [{ id: 'fp-1', slug: 'rmsc' }], port_styles: [{ port_style: 'e-port', display_name: 'E Port' }], guns: [], housing: [], lengths: [{ platform_id: 'pl-365', part_kind: 'slide', length_in: 3.1 }, { platform_id: 'pl-365', part_kind: 'slide', length_in: 3.7 }], optic_cuts: [], products: SEARCH_ROWS,
         partners: [{ id: 'pa-1', slug: 'example-shop', name: 'Example Shop' }, { id: 'pa-2', slug: 'plain-shop', name: 'Plain Shop' },
           { id: 'pa-op', slug: 'awin-optics-planet', name: 'OpticsPlanet (Awin)' }, { id: 'pa-ol', slug: 'awin-olight', name: 'Olight (Awin)' }],
         productPlatforms: [{ product_id: PART.id, platform_id: 'pl-365' }, { product_id: 'p-2', platform_id: 'pl-365' }, { product_id: 'p-3', platform_id: 'pl-365' }] },
    sb, calls, reads, changed, nav, els, panel: () => el('panel').innerHTML, app: () => el('app').innerHTML,
  };
  const window = { variantLabel: (x) => x.variant_label || x.color, variantSpecs: () => '', OpticCuts: OC_BOX.OpticCuts,
    productPath: (c, s) => '/parts/' + c + '/' + s,
    displayProductName: DN_BOX.displayProductName, gtinNorm: GN_BOX.gtinNorm, SyncPins: SP_BOX.SyncPins };
  const location = { search: key === null ? '' : '?edit' + (key ? '=' + encodeURIComponent(key) : '') };
  const fn = new Function('env', 'window', 'document', 'sb', 'location', `
    let S = env.S; const L = env.L; let uidSeq = 0;
    function $(id) {
      if (['sec-target'].includes(id) && !(env.els.app && env.els.app.innerHTML.includes('id="' + id + '"'))) return null;
      return env.els[id] = env.els[id] || { innerHTML: '', textContent: '', id };
    }
    function axisLabel(c, k) { return k; }
    const SUGGEST = {}, loadedSuggest = {};
    async function loadSuggestions() { L.springRows = env.springRows || []; }
    const CATEGORY_SINGULAR = { other: 'Other Part', slide: 'Slide', optic: 'Optic' };
    async function loadTargetParam() {
      S.category = S.pe.part.category;
      S.target = { id: S.pe.part.id, slug: S.pe.part.slug, name: S.pe.part.name, category: S.pe.part.category, is_discontinued: S.pe.part.is_discontinued,
        variants: [${JSON.stringify(BLACK)}], retired: [${JSON.stringify(OLD)}], inherit: {}, varies: [],
        refs: { 'v-black': { id: 'v-black', delete_blockers: [] }, 'v-old': { id: 'v-old', delete_blockers: [] } }, refsError: null };
      env.targetLoads = (env.targetLoads || 0) + 1;
    }
    function veMounted() {} function refreshEdit() {} function veOpen(id) { env.veOpened = id; } function veCancel() {} function veCheck() {} function veSave() {}
    function vmOpen() {} function vmClose() {} function vmConfirm() {} function runCheck() { env.addCheck = true; } function runSave() {} function addColour() {}
    function annotateLinks() {} function refreshRequiredMarks() {} function currentSig() { return null; } function renderVModal() {}
    ${lifted}
    return { peSpChanges, peSearch, peResultsHtml, renderEditMode, peRefreshHistory, initEditMode, onInput, onClick, peChanges, peProblems, peValues,
      get LK_FIELDS() { return LK_FIELDS; }, get S() { return S; } };`);
  const api = fn(env, window, document, sb, location);
  return Object.assign(env, api);
}
const settle = () => new Promise((r) => setTimeout(r, 5));
async function opened(opts) { const p = page(opts); await p.initEditMode(); p.renderEditMode(); return p; }
const type = (p, k, value) => p.onInput({ target: { dataset: { pe: k }, value, closest: () => null, hasAttribute: () => false } });
const tickPlat = (p, slug, checked, type_ = 'radio') => p.onInput({ target: { dataset: { pePlat: slug }, checked, type: type_, closest: () => null, hasAttribute: () => false } });
const click = (p, act) => p.onClick({ target: { closest: () => ({ dataset: { act }, disabled: false }) } });
const saveOn = (p) => /data-act="pe-save">Save changes</.test(p.panel());
const checkOn = (p) => /data-act="pe-check">Check</.test(p.panel());
const cancelOn = (p) => /data-act="pe-cancel">Cancel</.test(p.panel());

test('?edit alone is a search over brand, name, address and variant SKU', async () => {
  const p = page({ key: '' });
  await p.initEditMode();
  p.renderEditMode();
  assert.match(p.app(), /data-pe-search="1"/);
  assert.match(p.app(), /3 parts\. Type a brand, a name, an address or a variant SKU\./);
  p.onInput({ target: { dataset: { peSearch: '1' }, value: 'norsso reptile' } });
  const h = p.els['pe-results'].innerHTML;
  assert.match(h, /1 match\./);
  assert.match(h, /href="gunforma-admin-part\.html\?edit=norsso-reptile-c-p365xl"><span class="pe-hit-name"><strong>Norsso<\/strong> Reptile C<\/span>/);
  assert.match(h, /Slide · P365 · 2 active variants · norsso-reptile-c-p365xl/);
  // by SKU (a retired variant's too), by address, and the discontinued badge
  const rows = p.S.pe.search.rows;
  assert.deepEqual(p.peSearch('nrc-rmr', rows).map((r) => r.slug), ['norsso-reptile-c-p365xl']);
  assert.deepEqual(p.peSearch('ETL-RED', rows).map((r) => r.slug), ['edittest-p365-ledge']);
  assert.deepEqual(p.peSearch('ledge edittest', rows).map((r) => r.slug), ['edittest-p365-ledge']);
  assert.deepEqual(p.peSearch('31', rows).map((r) => r.slug), ['norsso-old-slide']);   // "3.1" without the dot, as the catalog does
  assert.deepEqual(p.peSearch('reptile nothing', rows), []);
  p.onInput({ target: { dataset: { peSearch: '1' }, value: 'old slide' } });
  assert.match(p.els['pe-results'].innerHTML, /Old Slide 3\.1 <span class="tag">discontinued<\/span>/);
  assert.match(p.els['pe-results'].innerHTML, /1 active variant|0 active variants/);
  assert.equal(p.calls.length, 0, 'the search writes nothing');
});

test('?edit=<slug> opens the part prefilled in the add-a-part sections, variants through the add-a-variant rows', async () => {
  const p = await opened();
  const h = p.app();
  for (const sec of ['Product', 'Fitment notes', 'Spec sheet', 'Fits with', 'Variants', 'Retailers', 'History']) {
    assert.match(h, new RegExp('<span class="card-title">' + sec), 'section missing: ' + sec);
  }
  assert.match(h, /<details class="card pe-sec" id="pe-sec-product" open>/);
  for (const bit of [
    'data-pe="brand" list="dl-brands" autocomplete="off" value="Edittest"', 'data-pe="name" autocomplete="off" value="P365 Ledge"',
    'data-pe="part_type" autocomplete="off" value="thumb ledge"', 'data-pe="url" autocomplete="off" value="https://example.com/ledge"',
    '<textarea class="field-textarea" data-pe="description">Old description.</textarea>', 'data-pe="weight_oz" inputmode="decimal" autocomplete="off" value="0.4"',
    '<option selected>Aluminum</option>', 'data-pe="best_for" autocomplete="off" value="carry"', '<textarea class="field-textarea" data-pe="internal_notes">Staff only.</textarea>',
    '<textarea class="field-textarea" data-pe="build_warning">Old warning.</textarea>', 'data-pe-plat="p365" checked> P365', 'data-pe-plat="p320"> P320',
    '<option value="unverified" selected>unverified</option>',
  ]) assert.ok(h.includes(bit), 'form lacks: ' + bit);
  // the variants are the add-a-variant rows: Change, Retire, Restore, Delete
  assert.match(h, /<details class="pe-sec card" id="pe-sec-variants" open>[\s\S]*?<div id="sec-target"><\/div>/);
  const vh = p.els['sec-target'].innerHTML;
  assert.match(vh, /data-act="ve-open" data-id="v-black">Change<\/button>/);
  assert.match(vh, /data-act="vm-retire" data-id="v-black"/);
  assert.match(vh, /data-act="vm-restore" data-id="v-old"/);
  assert.match(vh, /href="gunforma-admin-part\.html\?product=edittest-p365-ledge">Add a variant to this part/);
  // read-only sections say so; the retailer row is shown; history is listed
  assert.equal((h.match(/Read-only until Phase 2b: fits-with rules are edited/g) || []).length, 1);
  assert.match(h, /Example Shop<\/strong> · <a href="https:\/\/shop\.example\.com\/ledge"/);
  assert.match(h, /2026-12-14 09:00 UTC<\/strong> · test_admin · Part · edit<\/div><ul><li>Name &quot;A&quot; → &quot;B&quot;/);
  // the product row is read with its updated_at; nothing is written by opening
  assert.ok(p.reads.find((r) => r.t === 'products').select.split(',').includes('updated_at'));
  assert.deepEqual(p.calls.map((c) => c.fn), ['part_history']);
  // opened by id as well
  const byId = await opened({ key: PART.id });
  assert.deepEqual(byId.reads.find((r) => r.t === 'products').filters, [['id', PART.id]]);
  assert.equal(byId.S.pe.part.slug, PART.slug);
});

test('the slug, the category and the id are locked with their reason; prices and stock with the sync\'s', async () => {
  const p = await opened();
  const h = p.app();
  assert.match(h, /data-locked="slug"><div class="field-label">Address \(slug\)<\/div><div class="pe-lock-val">edittest-p365-ledge<\/div><div class="field-note">Locked: the URL is permanent\./);
  assert.match(h, /data-locked="category"><div class="field-label">Category<\/div><div class="pe-lock-val">Other Part<\/div><div class="field-note">Locked: it decides which spec sheet exists\. To change it, retire the part and add a new one\./);
  assert.match(h, /data-locked="id">[\s\S]*?Locked: the id is the part\./);
  // the title is the display name: a name that carries its brand is not prefixed twice
  assert.match(h, /<div class="card-title">Edittest P365 Ledge<\/div>/);
  const branded = await opened({ part: Object.assign({}, PART, { name: 'Edittest P365 Ledge' }) });
  assert.match(branded.app(), /<div class="card-title">Edittest P365 Ledge<\/div>/);
  assert.match(h, /data-locked="sync">[\s\S]*?Locked: the nightly price sync owns prices, stock and the last-checked date\./);
  for (const k of ['slug', 'category']) assert.ok(!h.includes('data-pe="' + k + '"'), k + ' has an input');
});

test('only the changed fields are sent, with updated_at; Save is off until a Check passed on exactly this', async () => {
  const p = await opened();
  assert.ok(!checkOn(p) && !saveOn(p) && !cancelOn(p), 'buttons on with nothing changed');
  type(p, 'description', 'New description.');
  type(p, 'build_warning', 'Needs the long pin.');
  assert.deepEqual(p.peChanges(), { description: 'New description.', build_warning: 'Needs the long pin.' });
  assert.equal(p.changed.description, true); assert.equal(p.changed.build_warning, true); assert.equal(p.changed.name, false);
  assert.equal(p.els['pe-count-product'].textContent, '· 1 changed');
  assert.equal(p.els['pe-count-notes'].textContent, '· 1 changed');
  assert.match(p.panel(), /Changed, not checked yet: Description, Build warning\./);
  assert.ok(checkOn(p) && !saveOn(p) && cancelOn(p));
  click(p, 'pe-save'); await settle();
  assert.equal(p.calls.filter((c) => c.fn === 'update_product').length, 0, 'Save before a Check sent something');

  click(p, 'pe-check'); await settle();
  const chk = p.calls.find((c) => c.fn === 'update_product');
  assert.deepEqual(chk.args, { p_product_id: PART.id, p_changes: { description: 'New description.', build_warning: 'Needs the long pin.' },
    p_expected_updated_at: PART.updated_at, p_dry_run: true });
  assert.match(p.panel(), /Check passed — dry run, nothing written\.<\/strong> Save changes writes exactly this:/);
  assert.match(p.panel(), /<li>description old → new<\/li><li>build_warning old → new<\/li>/);
  assert.ok(saveOn(p), 'Save off after a passing Check');
  // the form moves: Save goes off again
  type(p, 'build_warning', 'Needs the long pin!');
  assert.ok(!saveOn(p), 'Save on after the form moved');
  assert.match(p.panel(), /The form has changed since the last Check\./);
  type(p, 'build_warning', 'Needs the long pin.');
  assert.ok(saveOn(p), 'back to exactly what was checked');

  click(p, 'pe-save'); await settle();
  const saves = p.calls.filter((c) => c.fn === 'update_product' && !c.args.p_dry_run);
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0].args.p_changes, chk.args.p_changes);
  assert.equal(saves[0].args.p_expected_updated_at, PART.updated_at);
  assert.match(p.app(), /banner good" style="margin-top:12px">Changed &quot;P365 Ledge&quot;: description old → new; build_warning old → new\./);
  assert.ok(p.reads.filter((r) => r.t === 'products').length >= 2, 'the part was not re-read after Save');
});

test('a blank required field never reaches the database; refusals in the database\'s words', async () => {
  const p = await opened();
  type(p, 'name', '   ');
  assert.ok(p.peProblems().includes('Name is required. Change it instead of clearing it.'));
  assert.ok(!checkOn(p));
  click(p, 'pe-check'); await settle();
  assert.equal(p.calls.filter((c) => c.fn === 'update_product').length, 0);
  type(p, 'name', 'P365 Ledge');
  type(p, 'url', 'example.com/ledge');
  assert.ok(p.peProblems().includes('Source URL must be a web address starting with https://.'));
  type(p, 'url', PART.url);
  type(p, 'weight_oz', 'heavy');
  assert.ok(p.peProblems().includes('Weight must be a number of ounces above 0, or blank.'));

  const stale = await opened({ rpc: (fn) => fn === 'update_product' && { data: null, error: { code: '40001',
    message: 'update_product: "P365 Ledge" changed since you opened it (saved again at 2026-12-14 10:05:00 UTC). Reload the page to see the change, then make your edit again.' } } });
  type(stale, 'description', 'x');
  click(stale, 'pe-check'); await settle();
  assert.match(stale.panel(), /<strong>Refused\.<\/strong> &quot;P365 Ledge&quot; changed since you opened it/);
  assert.ok(!stale.panel().includes('update_product:'));
  assert.match(stale.panel(), /data-act="pe-reload">Reload this part</);
  assert.ok(!saveOn(stale));

  const pre = await opened({ rpc: (fn) => fn === 'update_product' && { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } });
  type(pre, 'description', 'x');
  click(pre, 'pe-check'); await settle();
  assert.match(pre.panel(), /Not switched on yet: the part edit migration \(update_product\) is not applied\./);
});

test('a platform change lists what it reaches in the Check, and Save still works', async () => {
  const impact = ['Leaves p365: 7 gun models there stop listing it…', 'Joins p320: offered for 5 gun models there.'];
  const p = await opened({ rpc: (fn, a) => fn === 'update_product' && a.p_dry_run && { data: null, error: { code: 'P0DRY',
    details: JSON.stringify({ changes: [{ text: 'Platforms p365 → p320' }], warnings: [], impact, approved: true, missing: [] }) } } });
  tickPlat(p, 'p320', true);
  assert.deepEqual(p.peChanges(), { platforms: ['p320'] });
  assert.equal(p.changed.platforms, true);
  click(p, 'pe-check'); await settle();
  assert.match(p.panel(), /<div class="pe-impact"><strong>What this reaches<\/strong><ul><li>Leaves p365: 7 gun models there stop listing it…<\/li><li>Joins p320: offered for 5 gun models there\.<\/li><\/ul><\/div>/);
  assert.ok(saveOn(p));
  click(p, 'pe-save'); await settle();
  const save = p.calls.find((c) => c.fn === 'update_product' && !c.args.p_dry_run);
  assert.deepEqual(save.args.p_changes, { platforms: ['p320'] });
  // two platforms on a part that is not an optic or a light never reach the database
  const q = await opened();
  tickPlat(q, 'p320', true, 'checkbox');
  assert.ok(q.peProblems().some((m) => /belongs to one platform; only optics and lights cross/.test(m)));
  assert.ok(!checkOn(q));
});

test('Cancel puts the saved values back and sends nothing', async () => {
  const p = await opened();
  type(p, 'description', 'Something else');
  type(p, 'build_warning', '');
  click(p, 'pe-cancel'); await settle();
  assert.deepEqual(p.peChanges(), {});
  assert.equal(p.S.pe.form.description, 'Old description.');
  assert.match(p.app(), /<textarea class="field-textarea" data-pe="description">Old description\.<\/textarea>/);
  assert.equal(p.calls.filter((c) => c.fn === 'update_product').length, 0);
  assert.ok(!checkOn(p) && !saveOn(p));
});

test('edit mode marks "Edit part" in the Admin bar, not "Add a part"', async () => {
  const p = await opened();
  const add = p.nav.find((a) => a.attrs.href === 'gunforma-admin-part.html');
  const edit = p.nav.find((a) => a.attrs.href === 'gunforma-admin-part.html?edit');
  assert.ok(edit.cls.has('here') && edit.attrs['aria-current'] === 'page');
  assert.ok(!add.cls.has('here') && !('aria-current' in add.attrs));
  assert.ok(!p.nav[0].cls.has('here'));
  // and the static bar marks Add a part on the add page itself
  assert.match(SRC, /<a href="gunforma-admin-part\.html" class="nav-right-link here" aria-current="page">Add a part<\/a>\n\s*<a href="gunforma-admin-part\.html\?edit" class="nav-right-link">Edit part<\/a>/);
});

test('the add page links to Edit part; add-a-variant mode and the catalog hits link to the part\'s edit', () => {
  assert.match(SRC, /Already in the catalog\? <a href="gunforma-admin-part\.html\?edit">Edit an existing part<\/a>/);
  assert.match(SRC, /href="gunforma-admin-part\.html\?edit=' \+ encodeURIComponent\(t\.slug\) \+ '">Edit this part\\'s details<\/a>/);
  assert.match(SRC, /href="gunforma-admin-part\.html\?edit=' \+ encodeURIComponent\(p\.slug\) \+ '">Edit<\/a>/);
  const queue = readFileSync(join(ROOT, 'gunforma-admin-queue.html'), 'utf8');
  assert.match(queue, /href="gunforma-admin-part\.html\?edit='\+encodeURIComponent\(p\.refId\)\+'" target="_blank" rel="noopener">edit the part<\/a>/);
  const data = readFileSync(join(ROOT, 'gunforma-admin-data.html'), 'utf8');
  assert.match(data, /href="gunforma-admin-part\.html\?edit=' \+ encodeURIComponent\(p\.slug\) \+ '">Edit<\/a>/);
});

// ---------------------------------------------------------------- Revert
// History as part_history() returns it, newest first.
const H_WARN = { id: 7, at: '2026-12-14T20:47:16Z', kind: 'part', action: 'edit', who: 'test_admin',
  changes: [{ field: 'build_warning', label: 'Build warning', from: 'Even older.', to: 'Old warning.', text: 'Build warning "Even older." → "Old warning."' }] };
const H_TWO = { id: 6, at: '2026-12-13T10:00:00Z', kind: 'part', action: 'edit', who: 'test_admin',
  changes: [{ field: 'description', label: 'Description', from: 'First.', to: 'Old description.', text: 'Description "First." → "Old description."' },
            { field: 'weight_oz', label: 'Weight', from: 0.5, to: 0.4, text: 'Weight 0.5 oz → 0.4 oz' }] };
const H_OLD_WARN = { id: 5, at: '2026-12-12T08:00:00Z', kind: 'part', action: 'edit', who: 'test_builder_a',
  changes: [{ field: 'build_warning', label: 'Build warning', from: null, to: 'Even older.', text: 'Build warning (none) → "Even older."' }] };
const H_VAR = { id: 3, at: '2026-12-11T08:00:00Z', kind: 'variant', action: 'edit', who: 'test_admin', subject: 'Black', variant_id: 'v-black', variant_slug: BLACK.slug,
  changes: [{ field: 'msrp', label: 'MSRP', from: 38, to: 40, text: 'MSRP $38.00 → $40.00' }] };
const HISTORY = [H_WARN, H_TWO, H_OLD_WARN, H_VAR];
const hist = (p) => p.els['pe-hist-body'] ? p.els['pe-hist-body'].innerHTML : p.app();
const rvClick = (p, i, field) => p.onClick({ target: { closest: () => ({ dataset: { act: 'pe-rv', rv: i + '|' + field }, disabled: false }) } });
const rvCalls = (p) => p.calls.filter((c) => c.fn === 'update_product' || c.fn === 'update_variant');

test('History: a Revert per field, "Revert this edit" for an entry of several, and the reason where it cannot', async () => {
  const p = await opened({ history: HISTORY });
  const h = hist(p);
  assert.match(h, /Build warning &quot;Even older\.&quot; → &quot;Old warning\.&quot; <button class="btn small" data-act="pe-rv" data-rv="0\|build_warning">Revert<\/button>/);
  assert.match(h, /data-act="pe-rv" data-rv="1\|description">Revert Description<\/button>/);
  assert.match(h, /data-act="pe-rv" data-rv="1\|weight_oz">Revert Weight<\/button>/);
  assert.match(h, /data-act="pe-rv" data-rv="1\|\*">Revert this edit<\/button>/);
  // the older warning edit was overwritten by the newer one: its button is off and says why
  assert.match(h, /<button class="btn small" disabled title="Changed again on 2026-12-14 20:47 UTC by test_admin; revert that edit first\.">Revert<\/button> <span class="pe-rv-why">Changed again on 2026-12-14 20:47 UTC by test_admin; revert that edit first\.<\/span>/);
  assert.match(h, /data-act="pe-rv" data-rv="3\|msrp">Revert<\/button>/);
  assert.equal(rvCalls(p).length, 0, 'drawing History sent something');
});

test('Revert runs a Check first: the old value through update_product, the before → after list, then Save revert', async () => {
  const p = await opened({ history: HISTORY, rpc: (fn, a) => fn === 'update_product' && a.p_dry_run && { data: null, error: { code: 'P0DRY',
    details: JSON.stringify({ changes: [{ field: 'build_warning', from: 'Old warning.', to: 'Even older.', text: 'Build warning "Old warning." → "Even older."' }], warnings: [], impact: [] }) } } });
  rvClick(p, 0, 'build_warning'); await settle();
  assert.deepEqual(rvCalls(p).map((c) => c.args), [{ p_product_id: PART.id, p_changes: { build_warning: 'Even older.' }, p_expected_updated_at: PART.updated_at, p_dry_run: true }]);
  assert.match(p.panel(), /<h3>Revert an edit<\/h3>/);
  assert.match(p.panel(), /put back Build warning &quot;Even older\.&quot;/);
  assert.match(p.panel(), /Check passed — dry run, nothing written\.<\/strong> Save revert writes exactly this, as a new edit:<\/div><ul class="vedit-list"><li>Build warning &quot;Old warning\.&quot; → &quot;Even older\.&quot;<\/li>/);
  assert.match(p.panel(), /data-act="pe-rv-save">Save revert</);
  p.onClick({ target: { closest: () => ({ dataset: { act: 'pe-rv-save' }, disabled: false }) } }); await settle();
  const save = rvCalls(p).filter((c) => !c.args.p_dry_run);
  assert.equal(save.length, 1);
  assert.deepEqual(save[0].args.p_changes, { build_warning: 'Even older.' });
  assert.match(p.app(), /banner good" style="margin-top:12px">Reverted\. /);
  assert.equal(p.S.pe.rv, null);
});

test('"Revert this edit" sends every field of the entry at once', async () => {
  const p = await opened({ history: HISTORY });
  rvClick(p, 1, '*'); await settle();
  assert.deepEqual(rvCalls(p)[0].args.p_changes, { description: 'First.', weight_oz: 0.5 });
});

test('a variant entry reverts through update_variant on ITS variant', async () => {
  const p = await opened({ history: HISTORY });
  rvClick(p, 3, 'msrp'); await settle();
  assert.deepEqual(rvCalls(p).map((c) => [c.fn, c.args]), [['update_variant', { p_variant_id: 'v-black', p_changes: { msrp: 38 }, p_dry_run: true }]]);
});

test('refused when the field changed again: a newer entry, the value now, or the database\'s current value', async () => {
  // the value now (the form as loaded) is not what the entry set
  const moved = await opened({ history: [Object.assign({}, H_WARN, { changes: [Object.assign({}, H_WARN.changes[0], { to: 'Something else.' })] })] });
  assert.match(hist(moved), /disabled title="It is now &quot;Old warning\.&quot;, not what this edit set; it was changed outside this page\."/);
  rvClick(moved, 0, 'build_warning'); await settle();
  assert.equal(rvCalls(moved).length, 0, 'a blocked revert was sent');
  // the database's "from" (the value now) differs from the entry's "to": the Check refuses, Save stays off
  const p = await opened({ history: [H_VAR], rpc: (fn, a) => fn === 'update_variant' && a.p_dry_run && { data: null, error: { code: 'P0DRY',
    details: JSON.stringify({ changes: [{ field: 'msrp', from: 45, to: 38, text: 'MSRP $45.00 → $38.00' }], warnings: [] }) } } });
  rvClick(p, 0, 'msrp'); await settle();
  assert.match(p.panel(), /<strong>Refused\.<\/strong> MSRP is now 45, not what this edit set \(40\); it was changed again\. Revert that edit first\./);
  assert.match(p.panel(), /data-act="pe-rv-save" disabled>Save revert</);
});

test('the database\'s refusals come back in its words; a stale part offers Reload', async () => {
  for (const [msg, code, want] of [
    ['update_product: Name is required and cannot be blank. Change it instead of clearing it.', '23502', /Refused\.<\/strong> Name is required and cannot be blank\./],
    ['update_product: these fields cannot be changed here: slug (a part\'s address and identity are permanent: the URL never changes).', 'P0001', /Refused\.<\/strong> these fields cannot be changed here: slug/],
    ['update_product: "P365 Ledge" changed since you opened it (saved again at 2026-12-14 10:05:00 UTC). Reload the page to see the change, then make your edit again.', '40001', /changed since you opened it[\s\S]*data-act="pe-reload">Reload this part</],
  ]) {
    const p = await opened({ history: HISTORY, rpc: (fn) => fn === 'update_product' && { data: null, error: { code, message: msg } } });
    rvClick(p, 0, 'build_warning'); await settle();
    assert.match(p.panel(), want);
    assert.ok(!p.panel().includes('update_product:'));
    assert.match(p.panel(), /data-act="pe-rv-save" disabled>/);
  }
});

test('Revert is off, with the reason, while a form is open; entries that cannot be reverted say why', async () => {
  const p = await opened({ history: HISTORY });
  type(p, 'name', 'Something else');
  assert.match(hist(p), /disabled title="Save or cancel the changes in the form first\."/);
  assert.match(hist(p), /data-act="pe-rv" data-rv="3\|msrp">Revert</, 'a variant revert does not wait on the part form');
  p.S.edit = { id: 'v-black' };
  p.peRefreshHistory();
  assert.match(hist(p), /disabled title="Close the open Change form first\."/);
  const q = await opened({ history: [
    { id: 9, at: '2026-12-14T00:00:00Z', kind: 'variant', action: 'retire', subject: 'Red', variant_id: 'v-old', changes: [] },
    { id: 8, at: '2026-12-13T00:00:00Z', kind: 'variant', action: 'delete', subject: 'Blue', variant_id: 'v-gone', changes: [] },
    { id: 4, at: '2026-12-12T00:00:00Z', kind: 'variant', action: 'edit', subject: 'Red', variant_id: 'v-old', changes: [{ field: 'msrp', label: 'MSRP', from: 30, to: 40, text: 'MSRP' }] },
    { id: 2, at: '2026-12-11T00:00:00Z', kind: 'variant', action: 'edit', subject: 'Blue', variant_id: 'v-gone', changes: [{ field: 'sku', label: 'SKU', from: 'A', to: 'B', text: 'SKU' }] },
    { id: 1, at: '2026-12-10T00:00:00Z', kind: 'variant', action: 'edit', subject: 'Black', variant_id: 'v-black', changes: [{ field: 'is_default', label: 'Default', from: false, to: true, text: 'Default no → yes' }] },
    { at: '2026-12-09T00:00:00Z', kind: 'variant', action: 'edit', subject: 'Black', changes: [{ field: 'sku', label: 'SKU', from: 'X', to: 'Y', text: 'SKU' }] },
    { id: 0, at: '2026-12-08T00:00:00Z', kind: 'part', action: 'edit', changes: [{ field: 'spec.housing_material', label: 'Spec sheet housing material', from: 'A', to: 'B', text: 'Spec' }] },
  ] });
  const h = hist(q);
  for (const why of ['Undo with Restore on the variant row.', 'A deleted variant cannot be brought back.', 'This variant is retired: Restore it first.',
    'This variant no longer exists.', 'To move the default, use Change on the variant that should have it.',
    'Which variant this was is not recorded in History yet (the history update is not applied).', 'Follows Material: revert the Material change instead.']) {
    assert.ok(h.includes(esc(why)), 'reason missing: ' + why);
  }
  assert.doesNotMatch(h, /data-act="pe-rv"/, 'a button that cannot work was offered');
});

test('Cancel drops the revert and sends nothing more', async () => {
  const p = await opened({ history: HISTORY });
  rvClick(p, 0, 'build_warning'); await settle();
  const n = rvCalls(p).length;
  p.onClick({ target: { closest: () => ({ dataset: { act: 'pe-rv-cancel' }, disabled: false }) } });
  assert.equal(p.S.pe.rv, null);
  assert.doesNotMatch(p.panel(), /Revert an edit/);
  assert.equal(rvCalls(p).length, n);
});
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

// ------------------------------------------------- retailer links (Phase 2a)
const links = (p) => (p.els['pe-links-body'] && p.els['pe-links-body'].innerHTML) || p.app();
const act = (p, a, id) => p.onClick({ target: { closest: () => ({ dataset: { act: a, id }, disabled: false }) } });
const lkType = (p, k, value) => p.onInput({ target: { dataset: { lk: k }, value, closest: () => null, hasAttribute: () => false } });
const lkCalls = (p) => p.calls.filter((c) => c.fn === 'update_variant_links');
const lkDry = (changes, warnings = []) => (fn, a) => fn === 'update_variant_links' && a.p_dry_run && { data: null, error: { code: 'P0DRY', details: JSON.stringify({ changes, warnings }) } };

test('Retailers: every link per variant, editable, with the sync\'s columns shown and never an input', async () => {
  const p = await opened();
  const h = links(p);
  assert.match(p.app(), /<span class="card-title">Retailers <span class="pe-count" id="pe-count-retailers"><\/span><\/span><span class="card-hint">Add, Change, Retire link, Restore link<\/span>/);
  assert.doesNotMatch(p.app(), /Read-only until Phase 2[^b]/, 'Retailers still says read-only');
  assert.match(h, /data-locked="sync"><div class="field-label">Price · stock · last checked · matched by<\/div><div class="field-note">Locked: the nightly price sync owns prices, stock and the last-checked date\. Shown on each link, never sent from here\./);
  // the live link: retailer, URL, tracked link, pins, the sync's values, Change + Retire link
  assert.match(h, /<strong>Example Shop<\/strong> · <a href="https:\/\/shop\.example\.com\/ledge" target="_blank" rel="noopener nofollow">/);
  assert.ok(h.includes('Tracked link: <code class="pe-code">' + esc(AWIN_A) + '</code>'));
  assert.match(h, /Found by the price sync with: Part number \(MPN\) ETL-MPN · Barcode — · Retailer item number —/);
  assert.match(h, /\$37\.50 · in stock · last checked 2026-12-13 · matched by stored_op_mpn · <em>the nightly sync's<\/em>/);
  assert.match(h, /data-act="lk-change" data-id="l-a">Change<\/button><button class="btn small" data-act="lk-retire" data-id="l-a">Retire link<\/button>/);
  // a retired link offers Restore link and says it earns nothing; the live one is listed first
  assert.ok(h.indexOf('data-link="l-a"') < h.indexOf('data-link="l-r"'));
  assert.match(h, /<div class="pe-link retired" data-link="l-r">[\s\S]*?retired 2026-12-10[\s\S]*?<strong>none<\/strong>: this link earns no commission\.[\s\S]*?data-act="lk-restore" data-id="l-r">Restore link</);
  // a retired variant's link stays retired, with the reason, and no Add
  assert.match(h, /<div class="pe-lv" data-lv="v-old">[\s\S]*?retired variant[\s\S]*?The variant is retired, and its links stay retired with it: Restore the variant first\.<\/span>/);
  assert.doesNotMatch(h, /data-act="lk-restore" data-id="l-old"/);
  assert.match(h, /data-act="lk-add" data-id="v-black">\+ Add a link</);
  assert.doesNotMatch(h, /data-act="lk-add" data-id="v-old"/);
  // only the seven link fields are ever sent; the sync's four are not among them
  assert.deepEqual(p.LK_FIELDS.map((f) => f.k), ['partner_slug', 'url', 'affiliate_url', 'notes', 'op_mpn', 'op_gtin', 'op_merchant_product_id']);
  act(p, 'lk-change', 'l-a');
  for (const k of ['street_price', 'in_stock', 'last_checked', 'op_last_matched_by', 'retired_at']) assert.ok(!links(p).includes('data-lk="' + k + '"'), k + ' has an input');
  assert.equal(lkCalls(p).length, 0, 'opening a form sent something');
});

test('two options with one stored label are told apart by their address, in the heading and the form', async () => {
  const p = await opened();
  assert.match(links(p), /<div class="pe-lv-head"><strong>Black<\/strong>/, 'a unique label stays as it is');
  const twin = p.S.target.variants.find((v) => v.id !== 'v-black') || p.S.target.retired.find((v) => v.id !== 'v-black');
  twin.variant_label = 'Black';
  p.renderEditMode();
  const h = links(p);
  assert.ok(h.includes('<strong>Black (edittest-p365-ledge-black)</strong>'), 'twin heading without its address');
  assert.ok(h.includes('<strong>Black (' + twin.slug + ')</strong>'));
  act(p, 'lk-add', 'v-black');
  assert.ok(links(p).includes('New link for Black (edittest-p365-ledge-black)'));
});

test('Add a link: Check first, the tracked link is the database\'s (built, shown), then Save link sends the same', async () => {
  const built = 'https://www.awin1.com/cread.php?awinmid=99001&awinaffid=2959345&clickref=build-detail_edittest-p365-ledge&ued=https%3A%2F%2Fshop.example.com%2Fnew';
  const p = await opened({ rpc: lkDry([
    { field: 'partner_slug', text: 'New link · Retailer: Example Shop' }, { field: 'url', text: 'New link · Retailer URL: https://shop.example.com/new' },
    { field: 'affiliate_url', to: built, text: 'New link · Tracked link: ' + built + ' (built)' }]) });
  act(p, 'lk-add', 'v-black');
  assert.match(links(p), /<div class="pe-link-form" id="lk-form"><div class="field-label">New link for Black<\/div>/);
  assert.match(links(p), /Leave it blank: the database builds it for an Awin retailer/);
  assert.match(p.panel(), /<h3>Retailer link<\/h3>/);
  assert.match(p.panel(), /Choose the retailer\.[\s\S]*Paste the retailer URL\./);
  assert.match(p.panel(), /data-act="lk-check" disabled>Check</);
  lkType(p, 'partner_slug', 'example-shop');
  lkType(p, 'url', 'https://shop.example.com/new');
  assert.match(p.panel(), /data-act="lk-check">Check</);
  assert.match(p.panel(), /data-act="lk-save" disabled>Save link</);
  act(p, 'lk-check'); await settle();
  // the page never builds a tracked link: it sends none, and shows the one the database built
  assert.deepEqual(lkCalls(p).map((c) => c.args), [{ p_variant_id: 'v-black', p_changes: { add: [{ partner_slug: 'example-shop', url: 'https://shop.example.com/new' }] }, p_dry_run: true }]);
  assert.ok(p.panel().includes('<li>New link · Tracked link: ' + esc(built) + ' (built)</li>'));
  assert.match(p.panel(), /Check passed — dry run, nothing written\.<\/strong> Save link writes exactly this:/);
  assert.match(p.panel(), /data-act="lk-save">Save link</);
  act(p, 'lk-save'); await settle();
  const save = lkCalls(p).filter((c) => !c.args.p_dry_run);
  assert.equal(save.length, 1);
  assert.deepEqual(save[0].args.p_changes, { add: [{ partner_slug: 'example-shop', url: 'https://shop.example.com/new' }] });
  assert.equal(p.S.pe.lk, null);
});

test('a refused link shows the database\'s words, both merchant ids, and keeps Save off', async () => {
  for (const [err, want] of [
    [{ code: 'P0001', message: 'update_variant_links: new Example Shop link: the tracked link carries Awin merchant 46059 but partner "example-shop" is merchant 99001.' },
      /Refused\.<\/strong> new Example Shop link: the tracked link carries Awin merchant 46059 but partner &quot;example-shop&quot; is merchant 99001\./],
    [{ code: 'P0001', message: 'update_variant_links: The retailer URL must be a web address starting with http:// or https://, with no spaces (got "ftp://x").' },
      /Refused\.<\/strong> The retailer URL must be a web address/],
    [{ code: 'PGRST202', message: 'Could not find the function' }, /Refused\.<\/strong> Not switched on yet: the retailer links migration \(update_variant_links\) is not applied\./],
  ]) {
    const p = await opened({ rpc: (fn) => fn === 'update_variant_links' && { data: null, error: err } });
    act(p, 'lk-add', 'v-black');
    lkType(p, 'partner_slug', 'example-shop'); lkType(p, 'url', 'https://shop.example.com/new');
    lkType(p, 'affiliate_url', 'https://www.awin1.com/cread.php?awinmid=46059');
    act(p, 'lk-check'); await settle();
    assert.match(p.panel(), want);
    assert.ok(!p.panel().includes('update_variant_links:'), 'function prefix shown');
    assert.match(p.panel(), /data-act="lk-save" disabled>Save link</);
  }
});

test('only http(s) addresses leave the page; a typo is named and nothing is sent', async () => {
  const p = await opened();
  act(p, 'lk-add', 'v-black');
  lkType(p, 'partner_slug', 'plain-shop');
  for (const bad of ['ftp://plain.example.com/x', 'www.example.com/x', 'javascript:alert(1)', 'https://plain example.com']) {
    lkType(p, 'url', bad);
    assert.match(p.panel(), /The retailer URL must start with http:\/\/ or https:\/\/ and have no spaces\./, bad);
    assert.match(p.panel(), /data-act="lk-check" disabled>/);
    act(p, 'lk-check'); await settle();
  }
  lkType(p, 'url', 'https://plain.example.com/x'); lkType(p, 'affiliate_url', 'data:text/html,x');
  assert.match(p.panel(), /The tracked link must start with http:\/\/ or https:\/\/ and have no spaces\./);
  assert.equal(lkCalls(p).length, 0);
});

test('Change: only what differs is sent; a new URL or retailer leaves the tracked link to the database to rebuild; emptied, it is rebuilt', async () => {
  const rebuilt = 'https://www.awin1.com/cread.php?awinmid=99001&awinaffid=2959345&clickref=build-detail_edittest-p365-ledge&ued=https%3A%2F%2Fshop.example.com%2Fledge-v2';
  const p = await opened({ rpc: lkDry([
    { field: 'url', text: 'Example Shop link · Retailer URL: https://shop.example.com/ledge → https://shop.example.com/ledge-v2' },
    { field: 'affiliate_url', text: 'Example Shop link · Tracked link: ' + AWIN_A + ' → ' + rebuilt + ' (rebuilt)' }],
    ['Example Shop link: the sync pins stay (Sync pin: MPN ETL-MPN). …']) });
  act(p, 'lk-change', 'l-a');
  const f = links(p);
  assert.match(f, /<div class="field-label">Change this link<\/div>/);
  assert.match(f, /<option value="example-shop" selected>Example Shop<\/option>/);
  assert.ok(f.includes('data-lk="affiliate_url" autocomplete="off" inputmode="url" placeholder="https://" value="' + esc(AWIN_A) + '"'));
  assert.match(f, /A new retailer or URL rebuilds it; empty it to rebuild it\./);
  assert.match(f, /data-lk="op_mpn" autocomplete="off" value="ETL-MPN"/);
  assert.match(p.panel(), /Nothing differs from the saved link yet\./);
  lkType(p, 'url', 'https://shop.example.com/ledge-v2');
  assert.equal(p.changed['lk.url'], true);
  assert.equal(p.changed['lk.affiliate_url'], false);
  act(p, 'lk-check'); await settle();
  assert.deepEqual(lkCalls(p)[0].args, { p_variant_id: 'v-black', p_changes: { change: [{ id: 'l-a', url: 'https://shop.example.com/ledge-v2' }] }, p_dry_run: true });
  assert.ok(p.panel().includes(esc(AWIN_A) + ' → ' + esc(rebuilt) + ' (rebuilt)'), 'the rebuilt tracked link is not in the before → after');
  assert.match(p.panel(), /outcome-tag">Warning<\/span>Example Shop link: the sync pins stay/);
  assert.match(p.panel(), /data-act="lk-save">Save changes</);
  // the form moves after the Check: Save goes off until a new one
  lkType(p, 'notes', 'moved');
  assert.match(p.panel(), /The form has changed since the last Check\./);
  assert.match(p.panel(), /data-act="lk-save" disabled>/);
  // emptied, the tracked link goes as null: the database rebuilds it
  lkType(p, 'notes', ''); lkType(p, 'url', LINK_A.url); lkType(p, 'affiliate_url', '');
  act(p, 'lk-check'); await settle();
  assert.deepEqual(lkCalls(p).at(-1).args.p_changes, { change: [{ id: 'l-a', affiliate_url: null }] });
  // a retailer change alone sends only the retailer
  lkType(p, 'affiliate_url', AWIN_A); lkType(p, 'partner_slug', 'plain-shop');
  act(p, 'lk-check'); await settle();
  assert.deepEqual(lkCalls(p).at(-1).args.p_changes, { change: [{ id: 'l-a', partner_slug: 'plain-shop' }] });
});

test('Retire link and Restore link: Check runs at once, the panel says what /go/ does, then one call', async () => {
  const p = await opened({ rpc: lkDry([{ text: 'Retire the Example Shop · https://shop.example.com/ledge link: it leaves every buy box, and /go/ answers "no longer available".' }]) });
  act(p, 'lk-retire', 'l-a'); await settle();
  assert.deepEqual(lkCalls(p)[0].args, { p_variant_id: 'v-black', p_changes: { retire: ['l-a'] }, p_dry_run: true });
  assert.match(p.panel(), /Retire the Example Shop link to https:\/\/shop\.example\.com\/ledge: it leaves every buy box, and its \/go\/ link answers &quot;no longer available&quot;\. Its clicks and price history are kept/);
  assert.doesNotMatch(p.panel(), /data-act="lk-check"/, 'a retire has no form to check');
  assert.match(p.panel(), /data-act="lk-save">Retire link</);
  assert.match(links(p), /<div class="pe-link on" data-link="l-a">/);
  act(p, 'lk-save'); await settle();
  assert.deepEqual(lkCalls(p).filter((c) => !c.args.p_dry_run).map((c) => c.args.p_changes), [{ retire: ['l-a'] }]);
  const q = await opened();
  act(q, 'lk-restore', 'l-r'); await settle();
  assert.deepEqual(lkCalls(q)[0].args, { p_variant_id: 'v-black', p_changes: { restore: ['l-r'] }, p_dry_run: true });
  // a link of a retired variant cannot be restored from here
  const r = await opened();
  act(r, 'lk-restore', 'l-old'); await settle();
  assert.equal(lkCalls(r).length, 0);
});

test('one thing at a time: an open link turns the variant controls, Revert and the other links off, and a part edit turns links off', async () => {
  const p = await opened({ history: [{ id: 3, at: '2026-12-11T08:00:00Z', kind: 'variant', action: 'edit', who: 'test_admin', subject: 'Black', variant_id: 'v-black',
    changes: [{ field: 'msrp', label: 'MSRP', from: 38, to: 40, text: 'MSRP' }] }] });
  act(p, 'lk-change', 'l-a');
  const vh = p.els['sec-target'].innerHTML;
  assert.match(vh, /data-act="ve-open" data-id="v-black" disabled>Change</);
  assert.match(vh, /data-act="vm-retire" data-id="v-black" disabled/);
  assert.match(vh, /data-act="vm-restore" data-id="v-old" disabled>Restore</, 'Restore stays on beside an open link form');
  act(p, 've-open', 'v-black');
  assert.equal(p.veOpened, undefined, 'a variant Change opened beside a link form');
  assert.match(hist(p), /disabled title="Close the open link form first\."/);
  assert.match(links(p), /data-act="lk-add" data-id="v-black" disabled title="Finish or cancel the open link first\."/);
  act(p, 'lk-cancel');
  assert.equal(p.S.pe.lk, null);
  assert.equal(lkCalls(p).length, 0, 'Cancel sent something');
  assert.match(p.els['sec-target'].innerHTML, /data-act="ve-open" data-id="v-black">Change</);
  // the part form has changes: link controls are off and say why
  type(p, 'name', 'Something else');
  assert.match(links(p), /Link controls are off: Save or cancel the part changes first\./);
  assert.match(links(p), /data-act="lk-change" data-id="l-a" disabled/);
  act(p, 'lk-change', 'l-a');
  assert.equal(p.S.pe.lk, null);
});

test('History: link changes revert through update_variant_links on THAT link; adds, retires and restores say how to undo', async () => {
  const H_LINK = { id: 12, at: '2026-12-15T09:00:00Z', kind: 'link', action: 'link_edit', who: 'test_admin', subject: 'Example Shop · https://shop.example.com/ledge',
    variant_subject: 'Black', variant_id: 'v-black', link_id: 'l-a',
    changes: [{ field: 'url', label: 'Retailer URL', from: 'https://shop.example.com/old', to: 'https://shop.example.com/ledge', text: 'Example Shop link · Retailer URL: old → new' },
              { field: 'affiliate_url', label: 'Tracked link', from: 'https://www.awin1.com/cread.php?awinmid=99001&old', to: AWIN_A, text: 'Example Shop link · Tracked link: … (rebuilt)' }] };
  const p = await opened({ history: [H_LINK,
    { id: 11, at: '2026-12-14T09:00:00Z', kind: 'link', action: 'link_retire', who: 'test_admin', subject: 'Plain Shop · https://plain.example.com/ledge', variant_subject: 'Black', variant_id: 'v-black', link_id: 'l-r', changes: [] },
    { id: 10, at: '2026-12-13T09:00:00Z', kind: 'link', action: 'link_add', who: 'test_admin', subject: 'Example Shop · https://shop.example.com/ledge', variant_subject: 'Black', variant_id: 'v-black', link_id: 'l-a',
      changes: [{ field: 'url', label: 'Retailer URL', from: null, to: 'https://shop.example.com/ledge', text: 'New link · Retailer URL: https://shop.example.com/ledge' }] },
    { id: 9, at: '2026-12-12T09:00:00Z', kind: 'link', action: 'link_edit', who: 'test_admin', subject: 'Plain Shop · https://plain.example.com/ledge', variant_subject: 'Black', variant_id: 'v-black', link_id: 'l-r',
      changes: [{ field: 'notes', label: 'Notes', from: null, to: 'old listing', text: 'Plain Shop link · Notes' }] },
    { id: 8, at: '2026-12-11T09:00:00Z', kind: 'link', action: 'link_edit', who: 'test_admin', subject: 'Example Shop', variant_subject: 'Black', variant_id: 'v-black', link_id: 'l-a',
      changes: [{ field: 'notes', label: 'Notes', from: null, to: 'sale', text: 'Example Shop link · Notes' }] },
  ] });
  const h = hist(p);
  assert.match(h, /test_admin · Link &quot;Example Shop · https:\/\/shop\.example\.com\/ledge&quot; of variant &quot;Black&quot; · link changed/);
  assert.match(h, /data-act="pe-rv" data-rv="0\|url">Revert Retailer URL<\/button>/);
  assert.match(h, /data-act="pe-rv" data-rv="0\|\*">Revert this edit<\/button>/);
  for (const why of ['Undo with Restore link on the link row.', 'Undo with Retire link on the link row.', 'This link is retired: Restore link first.',
    'It is now (none), not what this edit set; it was changed outside this page.']) assert.ok(h.includes(esc(why)), 'reason missing: ' + why);
  rvClick(p, 0, '*'); await settle();
  assert.deepEqual(lkCalls(p).map((c) => c.args), [{ p_variant_id: 'v-black', p_dry_run: true,
    p_changes: { change: [{ id: 'l-a', url: 'https://shop.example.com/old', affiliate_url: 'https://www.awin1.com/cread.php?awinmid=99001&old' }] } }]);
  assert.match(p.panel(), /Revert the 2026-12-15 09:00 UTC edit of link &quot;Example Shop · https:\/\/shop\.example\.com\/ledge&quot;/);
});

// ------------------------------------- OpticsPlanet sync pins (2026-12-15)
const OPS = 'awin-optics-planet';
const LINK_OP = Object.assign({}, LINK_A, { id: 'l-op', url: 'https://www.opticsplanet.com/ledge.html', op_mpn: null, op_gtin: null, op_merchant_product_id: null,
  op_last_matched_by: null, street_price: null, in_stock: null, last_checked: null, partners: { slug: OPS, name: 'OpticsPlanet (Awin)' } });
const field = (h, k) => (h.match(new RegExp('<div class="field[^"]*" data-lkf="' + k + '"[^>]*>[\\s\\S]*?(?=<div class="field[^"]*" data-lkf=|<div class="field-note" style="grid-column: 1 / -1">)')) || [''])[0];
const label = (h, k) => (field(h, k).match(/<div class="field-label">([\s\S]*?)<\/div>/) || [])[1];
const OP_MPN_HELP = 'OpticsPlanet&#39;s nightly price sync matches on this. Without it this listing will usually never show a price. It is on the OpticsPlanet product page, not always on the maker&#39;s site.';
const OP_MPN_HELP_RX = /OpticsPlanet(&#39;|')s nightly price sync matches on this\. Without it this listing will usually never show a price\. It is on the OpticsPlanet product page, not always on the maker(&#39;|')s site\./;
const OP_GTIN_HELP = 'Tells two OpticsPlanet listings apart when they share a part number. Add it if you have it.';
const lkDryOk = lkDry([{ field: 'url', text: 'New link · Retailer URL' }]);

test('the pins read in plain English; OpticsPlanet marks MPN and barcode with an asterisk and says why; no other retailer does', async () => {
  const p = await opened();
  act(p, 'lk-add', 'v-black');
  let h = links(p);
  assert.equal(label(h, 'op_mpn'), 'Manufacturer part number (MPN)');
  assert.equal(label(h, 'op_gtin'), 'Barcode (UPC / GTIN)');
  assert.equal(label(h, 'op_merchant_product_id'), 'Retailer item number (optional)');
  assert.doesNotMatch(h, /Sync pin|merchant product id|op_mpn<|op_gtin</, 'a raw name is still shown');
  const OP_WORDS = /OpticsPlanet(&#39;|')s nightly|OpticsPlanet listings|OpticsPlanet product page/;
  assert.doesNotMatch(h, OP_WORDS, 'OpticsPlanet wording before a retailer is chosen');
  lkType(p, 'partner_slug', OPS);
  h = links(p);
  assert.equal(label(h, 'op_mpn'), 'Manufacturer part number (MPN)<span class="req">*</span>');
  assert.equal(label(h, 'op_gtin'), 'Barcode (UPC / GTIN)<span class="req">*</span>');
  assert.equal(label(h, 'op_merchant_product_id'), 'Retailer item number (optional)', 'the item number gained an asterisk');
  assert.match(field(h, 'op_mpn'), OP_MPN_HELP_RX);
  assert.ok(field(h, 'op_gtin').includes(OP_GTIN_HELP));
  assert.match(field(h, 'op_merchant_product_id'), /the price sync picks the one with this number/);
  for (const other of ['example-shop', 'plain-shop']) {
    lkType(p, 'partner_slug', other);
    h = links(p);
    assert.equal(label(h, 'op_mpn'), 'Manufacturer part number (MPN)', other + ' got an asterisk');
    assert.equal(label(h, 'op_gtin'), 'Barcode (UPC / GTIN)', other + ' got an asterisk');
    assert.doesNotMatch(h, OP_WORDS, other + ' shows OpticsPlanet wording');
  }
  // the same on a Change of an OpticsPlanet link, and nothing for Change of another retailer's
  const q = await opened({ links: [LINK_OP, LINK_A] });
  act(q, 'lk-change', 'l-op');
  assert.equal(label(links(q), 'op_mpn'), 'Manufacturer part number (MPN)<span class="req">*</span>');
  act(q, 'lk-cancel'); act(q, 'lk-change', 'l-a');
  assert.equal(label(links(q), 'op_mpn'), 'Manufacturer part number (MPN)');
  assert.doesNotMatch(links(q), OP_WORDS);
});

test('adding an OpticsPlanet link suggests the MPN from the SKU and the barcode from the UPC in the sync\'s shape; a typed value is never replaced', async () => {
  const p = await opened();
  act(p, 'lk-add', 'v-black');
  lkType(p, 'partner_slug', OPS);
  assert.equal(p.S.pe.lk.form.op_mpn, 'ETL-BLK');
  assert.equal(p.S.pe.lk.form.op_gtin, '719104541233', 'the UPC 0719104541233 not normalised the sync\'s way');
  assert.match(field(links(p), 'op_mpn'), /<span class="pe-suggest">Suggested from this option(&#39;|')s SKU \(ETL-BLK\)\. Keep it, change it or clear it\.<\/span>/);
  assert.match(field(links(p), 'op_gtin'), /Suggested from this option(&#39;|')s UPC \(0719104541233\)/);
  // a retailer the sync does not pin takes the untouched suggestions back
  lkType(p, 'partner_slug', 'example-shop');
  assert.equal(p.S.pe.lk.form.op_mpn, ''); assert.equal(p.S.pe.lk.form.op_gtin, '');
  // typed first: kept through choosing OpticsPlanet
  lkType(p, 'op_mpn', 'MY-OWN');
  lkType(p, 'partner_slug', OPS);
  assert.equal(p.S.pe.lk.form.op_mpn, 'MY-OWN');
  assert.equal(p.S.pe.lk.form.op_gtin, '719104541233');
  assert.doesNotMatch(field(links(p), 'op_mpn'), /Suggested/);
  // a suggestion cleared stays cleared, and its note stops saying "Suggested" at once
  lkType(p, 'op_gtin', '');
  assert.ok(p.els['pin-note:op_gtin'], 'the barcode note was not redrawn as it was typed');
  assert.doesNotMatch(p.els['pin-note:op_gtin'].innerHTML, /Suggested/);
  assert.ok(p.els['pin-note:op_gtin'].innerHTML.includes(OP_GTIN_HELP));
  lkType(p, 'partner_slug', 'example-shop'); lkType(p, 'partner_slug', OPS);
  assert.equal(p.S.pe.lk.form.op_gtin, '', 'a cleared suggestion came back');
  assert.equal(p.S.pe.lk.form.op_mpn, 'MY-OWN', 'a typed value was taken back with the retailer');
  // nothing is written: the values ride only in the Check and Save the admin runs
  assert.equal(lkCalls(p).length, 0);
});

test('a Change never fills a pin: it offers "Use …", and the saved link is not edited by opening it', async () => {
  const p = await opened({ links: [LINK_OP], rpc: lkDryOk });
  act(p, 'lk-change', 'l-op');
  assert.equal(p.S.pe.lk.form.op_mpn, '');
  assert.match(p.panel(), /Nothing differs from the saved link yet\./, 'opening a Change filled something');
  assert.match(field(links(p), 'op_mpn'), /<button class="btn small" data-act="lk-use" data-id="op_mpn">Use ETL-BLK<\/button> from this option(&#39;|')s SKU \(ETL-BLK\)/);
  assert.match(field(links(p), 'op_gtin'), /data-act="lk-use" data-id="op_gtin">Use 719104541233</);
  act(p, 'lk-use', 'op_mpn');
  assert.equal(p.S.pe.lk.form.op_mpn, 'ETL-BLK');
  assert.doesNotMatch(p.panel(), /Nothing differs/);
  assert.equal(lkCalls(p).length, 0);
  // an existing row is never rewritten by the page: only what the admin changed is sent
  act(p, 'lk-check'); await settle();
  assert.deepEqual(lkCalls(p)[0].args.p_changes, { change: [{ id: 'l-op', op_mpn: 'ETL-BLK' }] });
  // a Change that moves a link TO OpticsPlanet still only offers: nothing is filled in
  const q = await opened({ links: [LINK_R, LINK_OP] });
  act(q, 'lk-change', 'l-op'); act(q, 'lk-cancel');
  const r = await opened({ links: [Object.assign({}, LINK_R, { retired_at: null })] });
  act(r, 'lk-change', 'l-r');
  lkType(r, 'partner_slug', OPS);
  assert.equal(r.S.pe.lk.form.op_mpn, '', 'a Change filled the MPN');
  assert.equal(r.S.pe.lk.form.op_gtin, '', 'a Change filled the barcode');
  assert.match(field(links(r), 'op_mpn'), /data-act="lk-use" data-id="op_mpn">Use ETL-BLK</);
});

test('an OpticsPlanet link with no MPN saves, with a warning naming the field', async () => {
  const p = await opened({ rpc: lkDryOk });
  act(p, 'lk-add', 'v-black');
  lkType(p, 'partner_slug', OPS);
  lkType(p, 'op_mpn', ''); lkType(p, 'op_gtin', '');
  lkType(p, 'url', 'https://www.opticsplanet.com/ledge.html');
  assert.match(p.panel(), /data-act="lk-check">Check</, 'a missing MPN blocked Check');
  act(p, 'lk-check'); await settle();
  assert.match(p.panel(), /<div class="outcome warning" data-sync-warn="op_mpn"><span class="outcome-tag">Warning<\/span>No manufacturer part number \(MPN\)\. OpticsPlanet(&#39;|')s nightly price sync matches on it, so this listing will probably not get a price\./);
  assert.doesNotMatch(p.panel(), /data-sync-note="op_gtin"/, 'both warnings at once');
  assert.match(p.panel(), /data-act="lk-save">Save link</, 'the warning blocked Save');
  act(p, 'lk-save'); await settle();
  assert.deepEqual(lkCalls(p).filter((c) => !c.args.p_dry_run)[0].args.p_changes, { add: [{ partner_slug: OPS, url: 'https://www.opticsplanet.com/ledge.html' }] });
});

test('an MPN with no barcode gets the lighter note and saves; Olight with no MPN gets nothing', async () => {
  const p = await opened({ rpc: lkDryOk });
  act(p, 'lk-add', 'v-black');
  lkType(p, 'partner_slug', OPS); lkType(p, 'op_gtin', '');
  lkType(p, 'url', 'https://www.opticsplanet.com/ledge.html');
  act(p, 'lk-check'); await settle();
  assert.match(p.panel(), /<div class="outcome warn" data-sync-note="op_gtin"><span class="outcome-tag">Note<\/span>No barcode \(UPC \/ GTIN\)\. If another OpticsPlanet listing shares this part number, the price sync will refuse to guess between them/);
  assert.doesNotMatch(p.panel(), /data-sync-warn="op_mpn"/);
  assert.match(p.panel(), /data-act="lk-save">Save link</);
  // both pins: no warning
  lkType(p, 'op_gtin', '719104541233'); act(p, 'lk-check'); await settle();
  assert.doesNotMatch(p.panel(), /data-sync-warn/);
  // Olight with a barcode and no MPN: no warning, no note (its feed has no MPN)
  const q = await opened({ rpc: lkDryOk });
  act(q, 'lk-add', 'v-black');
  lkType(q, 'partner_slug', 'awin-olight');
  lkType(q, 'url', 'https://www.olight.com/store/ledge');
  act(q, 'lk-check'); await settle();
  assert.match(q.panel(), /Check passed/);
  assert.equal(q.S.pe.lk.form.op_mpn, '');
  assert.equal(q.S.pe.lk.form.op_gtin, '719104541233');
  assert.doesNotMatch(q.panel(), /data-sync-warn|data-sync-note|part number/);
  act(q, 'lk-save'); await settle();
  assert.equal(lkCalls(q).filter((c) => !c.args.p_dry_run).length, 1);
});

const OL = 'awin-olight';
const OL_GTIN_HELP = /Olight(&#39;|')s feed carries no part number, so the barcode is the only way the nightly price sync can match this listing\./;

test('Olight marks the BARCODE with an asterisk and says why; its MPN and item number stay plain', async () => {
  const p = await opened();
  act(p, 'lk-add', 'v-black');
  lkType(p, 'partner_slug', OL);
  const h = links(p);
  assert.equal(label(h, 'op_gtin'), 'Barcode (UPC / GTIN)<span class="req">*</span>');
  assert.equal(label(h, 'op_mpn'), 'Manufacturer part number (MPN)', 'Olight starred the MPN');
  assert.equal(label(h, 'op_merchant_product_id'), 'Retailer item number (optional)');
  assert.match(field(h, 'op_gtin'), OL_GTIN_HELP);
  assert.doesNotMatch(field(h, 'op_mpn'), /field-note/, 'help text on the Olight MPN');
  assert.doesNotMatch(field(h, 'op_merchant_product_id'), /field-note/);
  assert.doesNotMatch(h, /OpticsPlanet(&#39;|')s nightly|OpticsPlanet listings|OpticsPlanet product page/);
  // the OpticsPlanet form carries no Olight wording
  lkType(p, 'partner_slug', OPS);
  assert.doesNotMatch(links(p), OL_GTIN_HELP);
});

test('adding an Olight link suggests only the barcode, from the UPC in the sync\'s shape; a typed barcode is never replaced', async () => {
  const p = await opened();
  act(p, 'lk-add', 'v-black');
  lkType(p, 'partner_slug', OL);
  assert.equal(p.S.pe.lk.form.op_gtin, '719104541233', 'the UPC 0719104541233 not normalised the sync\'s way');
  assert.equal(p.S.pe.lk.form.op_mpn, '', 'the SKU was suggested as an Olight MPN');
  assert.match(field(links(p), 'op_gtin'), /Suggested from this option(&#39;|')s UPC \(0719104541233\)/);
  const q = await opened();
  act(q, 'lk-add', 'v-black');
  lkType(q, 'op_gtin', '6972378121165');
  lkType(q, 'partner_slug', OL);
  assert.equal(q.S.pe.lk.form.op_gtin, '6972378121165', 'a typed barcode was replaced');
  // a Change offers, never fills
  const r = await opened({ links: [Object.assign({}, LINK_A, { id: 'l-ol', url: 'https://www.olight.com/store/ledge', op_mpn: null, op_gtin: null, partners: { slug: OL, name: 'Olight (Awin)' } })] });
  act(r, 'lk-change', 'l-ol');
  assert.equal(r.S.pe.lk.form.op_gtin, '');
  assert.match(field(links(r), 'op_gtin'), /data-act="lk-use" data-id="op_gtin">Use 719104541233</);
  assert.doesNotMatch(field(links(r), 'op_mpn'), /lk-use/, 'a Change offered the SKU as an Olight MPN');
  assert.equal(lkCalls(p).length + lkCalls(q).length + lkCalls(r).length, 0);
});

test('an Olight link with no barcode saves, with a warning naming the barcode', async () => {
  const p = await opened({ rpc: lkDryOk });
  act(p, 'lk-add', 'v-black');
  lkType(p, 'partner_slug', OL); lkType(p, 'op_gtin', '');
  lkType(p, 'url', 'https://www.olight.com/store/ledge');
  act(p, 'lk-check'); await settle();
  assert.match(p.panel(), /<div class="outcome warning" data-sync-warn="op_gtin"><span class="outcome-tag">Warning<\/span>No barcode \(UPC \/ GTIN\)\. Olight(&#39;|')s feed carries no part number, so the barcode is the only way the nightly price sync can match this listing/);
  assert.doesNotMatch(p.panel(), /data-sync-warn="op_mpn"|data-sync-note/, 'Olight warned about the MPN');
  assert.match(p.panel(), /data-act="lk-save">Save link</, 'the warning blocked Save');
  act(p, 'lk-save'); await settle();
  assert.deepEqual(lkCalls(p).filter((c) => !c.args.p_dry_run)[0].args.p_changes, { add: [{ partner_slug: OL, url: 'https://www.olight.com/store/ledge' }] });
});

test('Edit part names no retailer itself: the mapping is js/sync-pins.js', () => {
  assert.match(SRC, /<script src="js\/sync-pins\.js"><\/script>/);
  const script = SRC.slice(SRC.indexOf('<script>'));
  assert.doesNotMatch(script, /'awin-optics-planet'|'awin-olight'|nightly price sync matches on this|feed carries no part number/, 'a retailer or its wording in the page');
});


// ------------------------------------------------- spec sheet (Phase 2a)
const rule = (category, field, label, requirement = 'required', only_when_field = null, only_when_values = null, sort_order = 0) =>
  ({ category, field, label, requirement, only_when_field, only_when_values, sort_order });
const SLIDE_RULES = [
  rule('slide', 'platform', 'Platform'), rule('slide', 'slide_length_in', 'Slide length'), rule('slide', 'comp_style', 'Comp style'),
  rule('slide', 'port_style', 'Port style', 'optional'), rule('slide', 'port_count', 'Port count', 'required', 'port_style', ['e-port']),
  rule('slide', 'threaded_barrel_ok', 'Fits threaded barrel', 'optional'), rule('slide', 'has_lci', 'Loaded chamber indicator'),
  rule('slide', 'required_spring_weight', 'Recoil spring label'),
].map((r, i) => Object.assign(r, { sort_order: i }));
const SLIDE_ROW = { product_id: PART.id, category: 'slide', platform_id: 'pl-365', slide_length_in: 3.7, barrel_length_in: 3.7, comp_style: 'none',
  port_style: null, port_count: null, threaded_barrel_ok: null, has_lci: false, required_spring_weight: 'XL spring', slide_class: 'xl', fit_tier: 'xmacro', is_comped_or_ported: false };
const SLIDE = Object.assign({}, PART, { category: 'slide', part_type: null });
const slidePage = (opts = {}) => opened(Object.assign({ part: SLIDE, rules: SLIDE_RULES, specs: { slide_specs: [SLIDE_ROW] }, history: [] }, opts));
const spec = (p, k, value) => p.onInput({ target: { dataset: { spec: k }, value, closest: () => null, hasAttribute: () => false } });
const specBody = (p) => p.els['pe-spec-body'] && p.els['pe-spec-body'].innerHTML || p.app();
const specCalls = (p) => p.calls.filter((c) => c.fn === 'update_product_specs');
const specSaveOn = (p) => /data-act="pe-sp-save">Save spec sheet</.test(p.panel());

test('the spec sheet draws the category\'s rule fields, editable, with derived columns locked and why', async () => {
  const p = await slidePage();
  const h = p.app();
  for (const f of ['platform', 'slide_length_in', 'comp_style', 'port_style', 'threaded_barrel_ok', 'has_lci', 'required_spring_weight']) {
    assert.ok(h.includes('data-pesf="' + f + '"'), 'field missing: ' + f);
  }
  assert.ok(!h.includes('data-pesf="port_count"'), 'a field that does not apply was drawn');
  assert.ok(!h.includes('data-pesf="barrel_type"'), 'another category\'s field was drawn');
  assert.match(h, /data-spec="threaded_barrel_ok" value="not_stated" checked/);
  assert.match(h, /data-locked="spec\.slide_class">[\s\S]*?>xl<\/div><div class="field-note">Set automatically from the platform and slide length\./);
  assert.match(h, /data-locked="spec\.is_comped_or_ported">[\s\S]*?Computed from comp style and port style\./);
  assert.doesNotMatch(h, /data-spec="(slide_class|fit_tier|is_comped_or_ported)"/);
  assert.deepEqual(specCalls(p), []);
});

test('the port-style name flag is a yes/no and bore profile a two-value dropdown, sent typed', async () => {
  const p = await slidePage({
    rules: SLIDE_RULES.concat([rule('slide', 'port_style_is_makers_name', 'Port style is the maker\'s own name', 'optional'), rule('slide', 'bore_profile', 'Bore profile', 'optional')]),
    specs: { slide_specs: [Object.assign({}, SLIDE_ROW, { port_style_is_makers_name: true, bore_profile: 'standard' })] },
  });
  const h = p.app();
  assert.match(h, /type="radio"[^>]*data-spec="port_style_is_makers_name" value="true" checked/);
  assert.match(h, /<select class="field-select" data-spec="bore_profile"><option value="">Choose…<\/option><option value="standard" selected>Standard<\/option><option value="bull">Bull<\/option><\/select>/);
  spec(p, 'port_style_is_makers_name', 'false');
  spec(p, 'bore_profile', 'bull');
  assert.deepEqual(JSON.parse(JSON.stringify(p.peSpChanges())), { port_style_is_makers_name: false, bore_profile: 'bull' });
});

test('only changed spec fields are sent; Save waits for a Check of exactly the form', async () => {
  const p = await slidePage();
  spec(p, 'port_style', 'e-port');
  assert.ok(specBody(p).includes('data-pesf="port_count"'), 'the conditional field did not appear');
  spec(p, 'port_count', '1');
  assert.match(p.panel(), /<h3>Spec sheet<\/h3>/);
  assert.ok(!specSaveOn(p), 'Save on before a Check');
  click(p, 'pe-sp-check'); await settle();
  assert.deepEqual(specCalls(p)[0].args, { p_product_id: PART.id, p_changes: { port_style: 'e-port', port_count: 1 }, p_expected_updated_at: PART.updated_at, p_dry_run: true });
  assert.ok(specSaveOn(p));
  spec(p, 'has_lci', 'true');
  assert.ok(!specSaveOn(p), 'Save stayed on after the form moved');
  click(p, 'pe-sp-check'); await settle();
  click(p, 'pe-sp-save'); await settle();
  const saved = specCalls(p).filter((c) => !c.args.p_dry_run);
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].args.p_changes, { port_style: 'e-port', port_count: 1, has_lci: true });
});

test('a blanked required field is sent as null and the database\'s refusal is shown without its prefix', async () => {
  const p = await slidePage({ rpc: async (fn) => fn === 'update_product_specs'
    ? { data: null, error: { code: '23502', message: 'update_product_specs: Slide length is required on a slide spec sheet and cannot be blank.' } } : null });
  spec(p, 'slide_length_in', '');
  click(p, 'pe-sp-check'); await settle();
  assert.equal(specCalls(p)[0].args.p_changes.slide_length_in, null);
  assert.match(p.panel(), /<strong>Refused\.<\/strong> Slide length is required on a slide spec sheet and cannot be blank\./);
  assert.ok(!specSaveOn(p));
});

test('the impact list is shown, and a pre-migration Check says so', async () => {
  const p = await slidePage({ rpc: async (fn) => fn === 'update_product_specs'
    ? { data: null, error: { code: 'P0DRY', details: JSON.stringify({ changes: [{ text: 'Slide length 3.7 → 3.1' }], impact: ['Barrel and slide fit: 7 → 7 pairs with this part (1 in, 1 out). Now fits: B. No longer fits: A.'], warnings: [], approved: true, missing: [] }) } } : null });
  spec(p, 'slide_length_in', '3.1');
  click(p, 'pe-sp-check'); await settle();
  assert.match(p.panel(), /What this reaches<\/strong><ul><li>Barrel and slide fit: 7 → 7 pairs with this part \(1 in, 1 out\)\. Now fits: B\. No longer fits: A\./);
  const q = await slidePage({ rpc: async (fn) => fn === 'update_product_specs' ? { data: null, error: { code: 'PGRST202', message: 'no function' } } : null });
  spec(q, 'has_lci', 'true');
  click(q, 'pe-sp-check'); await settle();
  assert.match(q.panel(), /Not switched on yet/);
});

test('Cancel puts the saved sheet back and sends nothing', async () => {
  const p = await slidePage();
  spec(p, 'has_lci', 'true');
  click(p, 'pe-sp-cancel');
  assert.deepEqual(p.peSpChanges(), {});
  assert.doesNotMatch(p.panel(), /<h3>Spec sheet<\/h3>/);
  assert.match(specBody(p), /data-spec="has_lci" value="false" checked/);
  assert.deepEqual(specCalls(p), []);
});

test('one thing at a time: a changed sheet holds the variant buttons, and a changed form holds the sheet', async () => {
  const p = await slidePage();
  spec(p, 'has_lci', 'true');
  assert.equal(p.els['pe-set-product'].disabled, true);
  click(p, 'vm-retire');
  assert.match(p.panel(), /Save or cancel the spec sheet changes before changing a variant\./);
  click(p, 'pe-sp-cancel');
  assert.equal(p.els['pe-set-product'].disabled, false);
  type(p, 'description', 'Changed.');
  assert.equal(p.els['pe-spec-set'].disabled, true);
});

test('a History revert of a spec edit goes back through update_product_specs', async () => {
  const entry = { id: 9, at: '2026-12-20T00:00:00Z', kind: 'part', action: 'spec_edit', who: 'test_admin',
    changes: [{ field: 'spec.slide_length_in', label: 'Slide length', from: 3.1, to: 3.7, text: 'Slide length 3.1 → 3.7' }] };
  const p = await slidePage({ history: [entry] });
  p.onClick({ target: { closest: () => ({ dataset: { act: 'pe-rv', rv: '0|spec.slide_length_in' }, disabled: false }) } }); await settle();
  assert.deepEqual(specCalls(p)[0].args.p_changes, { slide_length_in: 3.1 });
  assert.equal(specCalls(p)[0].args.p_dry_run, true);
  assert.equal(p.calls.filter((c) => c.fn === 'update_product').length, 0);
});

test('a P320 barrel asks "Fits factory X-series slides" as Yes / No / Not stated; a P365 barrel is never asked', async () => {
  const rules = [rule('barrel', 'platform', 'Platform'), rule('barrel', 'is_lci', 'Loaded-chamber indicator'),
    rule('barrel', 'fits_x_series_factory_slide', 'Fits factory X-series slides', 'optional')].map((r, i) => Object.assign(r, { sort_order: i }));
  const open = (platform_id, platforms) => opened({ part: Object.assign({}, PART, { category: 'barrel', part_type: null }), rules, history: [], platforms,
    specs: { barrel_specs: [{ product_id: PART.id, category: 'barrel', platform_id, is_lci: false, fits_x_series_factory_slide: null }] } });
  const p = await open('pl-320');
  assert.match(p.app(), /data-spec="fits_x_series_factory_slide" value="not_stated" checked/);
  spec(p, 'fits_x_series_factory_slide', 'false');
  click(p, 'pe-sp-check'); await settle();
  assert.deepEqual(specCalls(p)[0].args.p_changes, { fits_x_series_factory_slide: false });
  assert.doesNotMatch((await open('pl-365')).app(), /fits_x_series_factory_slide/);
});
