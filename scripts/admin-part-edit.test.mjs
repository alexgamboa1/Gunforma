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
  F('peRetailersHtml'), F('peWhen'), F('peSameSubject'), F('peNorm'), F('peRvText'), F('peRevertWhy'), F('peEntryWhy'), F('peRvButton'), F('peHistoryHtml'),
  F('peRefreshHistory'), F('peRvStart'), AF('peRvCall'), F('peRvMoved'), AF('peRvCheck'), AF('peRvSave'), F('peRvCancel'), F('peRvPanelHtml'), F('renderEditMode'), F('peRefresh'), F('pePanel'), AF('peCall'), AF('peCheck'), AF('peSave'),
  F('peCancel'), AF('peReload'), F('peInput'), F('peClick'), AF('initEditMode'), F('onInput'), F('onClick'), F('renderPanel'), F('afterChange'),
].join('\n');

const OC_BOX = {}; OC_BOX.window = OC_BOX; vm.createContext(OC_BOX);
vm.runInContext(readFileSync(join(ROOT, 'js/optic-cuts.js'), 'utf8'), OC_BOX);
const DN_BOX = {}; DN_BOX.window = DN_BOX; vm.createContext(DN_BOX);
vm.runInContext(readFileSync(join(ROOT, 'js/display-name.js'), 'utf8'), DN_BOX);

// Today's shape of a part, with obviously fake values.
const PART = {
  id: '11111111-2222-4333-8444-555555555555', slug: 'edittest-p365-ledge', name: 'P365 Ledge', category: 'other', brand_id: 'm-edit',
  family: null, url: 'https://example.com/ledge', description: 'Old description.', material: '6061 Aluminum', material_family: 'Aluminum',
  part_type: 'thumb ledge', weight_oz: 0.4, restricted_states: null, is_discontinued: false, fitment_confidence: 'unverified',
  installation_difficulty: null, best_for: ['carry'], fitment_notes: null, build_warning: 'Old warning.', build_notes: null,
  replaced_by_id: null, updated_at: '2026-12-14T10:00:00.123456+00:00',
};
const BLACK = { id: 'v-black', slug: 'edittest-p365-ledge-black', color: 'Black', finish: null, variant_label: 'Black', sku: 'ETL-BLK',
  msrp: 40, is_default: true, primary_image_url: 'https://example.com/l1.jpg', retired_at: null };
const OLD = Object.assign({}, BLACK, { id: 'v-old', slug: 'edittest-p365-ledge-red', color: 'Red', variant_label: 'Red', is_default: false, retired_at: '2026-12-01T00:00:00Z' });
const SEARCH_ROWS = [
  { id: PART.id, slug: PART.slug, name: PART.name, category: 'other', brand_id: 'm-edit', is_discontinued: false },
  { id: 'p-2', slug: 'norsso-reptile-c-p365xl', name: 'Reptile C', category: 'slide', brand_id: 'm-norsso', is_discontinued: false },
  { id: 'p-3', slug: 'norsso-old-slide', name: 'Old Slide 3.1', category: 'slide', brand_id: 'm-norsso', is_discontinued: true },
];
const VARIANT_ROWS = [
  { product_id: PART.id, sku: 'ETL-BLK', retired_at: null }, { product_id: PART.id, sku: 'ETL-RED', retired_at: '2026-12-01' },
  { product_id: 'p-2', sku: 'NRC-RMR-BLK', retired_at: null }, { product_id: 'p-2', sku: 'NRC-2', retired_at: null },
];

function page({ key = PART.slug, rpc, part = PART, history } = {}) {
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
      return [];
    },
    querySelector: (sel) => (sel === '[data-pe-search]' ? { focus() {} } : null),
  };
  const table = (t) => {
    if (t === 'products') return reads.filter((r) => r.t === 'products').length === 1 && key === '' ? SEARCH_ROWS : [part];
    return ({ product_internal: { internal_notes: 'Staff only.' }, product_platforms: [{ platform_id: 'pl-365' }], product_variants: VARIANT_ROWS,
      affiliate_links: [{ variant_id: 'v-black', url: 'https://shop.example.com/ledge', partners: { name: 'Example Shop' }, retired_at: null }] })[t] ?? [];
  };
  const sb = {
    rpc: async (fn, args) => {
      calls.push({ fn, args: JSON.parse(JSON.stringify(args)) });
      if (rpc) { const r = await rpc(fn, args); if (r) return r; }
      if (fn === 'part_history') return { data: history || [{ at: '2026-12-14T09:00:00Z', kind: 'part', action: 'edit', who: 'test_admin', changes: [{ text: 'Name "A" → "B"' }] }], error: null };
      if (fn !== 'update_product' && fn !== 'update_variant') throw new Error('unexpected rpc ' + fn);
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
    S: { category: '', variants: [], saved: null, defaultUid: 0, platforms: new Set(), target: null, edit: null, vm: null, vmFlash: null },
    L: { platforms: [{ id: 'pl-365', slug: 'p365', name: 'P365' }, { id: 'pl-320', slug: 'p320', name: 'P320' }],
         manufacturers: [{ id: 'm-edit', name: 'Edittest' }, { id: 'm-norsso', name: 'Norsso' }],
         materials: [{ material_family: 'Aluminum' }, { material_family: 'Steel' }], rules: [], optic_cuts: [], products: SEARCH_ROWS,
         productPlatforms: [{ product_id: PART.id, platform_id: 'pl-365' }, { product_id: 'p-2', platform_id: 'pl-365' }, { product_id: 'p-3', platform_id: 'pl-365' }] },
    sb, calls, reads, changed, nav, els, panel: () => el('panel').innerHTML, app: () => el('app').innerHTML,
  };
  const window = { variantLabel: (x) => x.variant_label || x.color, variantSpecs: () => '', OpticCuts: OC_BOX.OpticCuts,
    productPath: (c, s) => '/parts/' + c + '/' + s,
    displayProductName: DN_BOX.displayProductName };
  const location = { search: key === null ? '' : '?edit' + (key ? '=' + encodeURIComponent(key) : '') };
  const fn = new Function('env', 'window', 'document', 'sb', 'location', `
    let S = env.S; const L = env.L; let uidSeq = 0;
    function $(id) {
      if (['sec-target'].includes(id) && !(env.els.app && env.els.app.innerHTML.includes('id="' + id + '"'))) return null;
      return env.els[id] = env.els[id] || { innerHTML: '', textContent: '', id };
    }
    function axisLabel(c, k) { return k; }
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
    return { peSearch, peResultsHtml, renderEditMode, peRefreshHistory, initEditMode, onInput, onClick, peChanges, peProblems, peValues, get S() { return S; } };`);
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
  assert.equal((h.match(/Read-only until Phase 2/g) || []).length, 3);
  assert.match(h, /Example Shop<\/strong> · https:\/\/shop\.example\.com\/ledge/);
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
