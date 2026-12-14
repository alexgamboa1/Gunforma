// Retire / restore / delete on the add-a-variant page (gunforma-admin-part.html
// ?product=<slug>), 2026-12-13. Runs the page's OWN functions, lifted by name,
// never a copy, against a recording supabase stub:
//
// - every action goes through its database function (retire_variant /
//   restore_variant / delete_variant) and the page writes no variant or link
//   table itself;
// - nothing is written until Confirm: opening the dialog runs the function's
//   dry run (p_dry_run => P0DRY) and Confirm is off until that passes;
// - retiring the default asks for the new default in the same dialog (named
//   and preselected when only one other variant is live; otherwise "Choose…"
//   and no dry run until one is picked) and sends it as p_new_default_id;
// - Retire is off, with the reason, on the only live variant; Delete is off
//   with the database's own reasons (variant_references().delete_blockers),
//   and its dialog says how many photos go with it;
// - retired variants are listed greyed with Restore;
// - a refusal reaches the admin as the function's sentence, prefix removed;
// - before the migration (PGRST202) every control is off and says why.
//
// The database half is supabase/tests/variant-retire.sql. The public half —
// that a retired variant leaves the catalog, the product page and the Armory —
// is pinned here too: each of those reads filters retired_at.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');
const SRC = read('gunforma-admin-part.html');

function liftBlock(kind, name) {
  const at = SRC.indexOf('\n' + kind + ' ' + name + (kind.endsWith('function') ? '(' : ' = '));
  assert.ok(at !== -1, kind + ' ' + name + ' not found in gunforma-admin-part.html');
  let i = SRC.indexOf('{', at), depth = 0;
  for (; i < SRC.length; i++) {
    if (SRC[i] === '{') depth++;
    else if (SRC[i] === '}' && --depth === 0) break;
  }
  return SRC.slice(at + 1, i + 1) + (kind === 'const' ? ';' : '');
}

const lifted = [
  liftBlock('const', 'OPTION_COLS'),
  'const IDENTITY_COLS = ' + SRC.match(/\nconst IDENTITY_COLS = (\[[\s\S]*?\]);/)[1] + ';',
  liftBlock('const', 'VM_FN'),
  liftBlock('function', 'blank'),
  liftBlock('function', 'esc'),
  liftBlock('function', 'lookupOptions'),
  liftBlock('function', 'existingOptsHtml'),
  liftBlock('function', 'existingRowHtml'),
  liftBlock('function', 'vmVariant'),
  liftBlock('function', 'vmCutName'),
  liftBlock('function', 'vmStrip'),
  liftBlock('function', 'vmWhyNot'),
  liftBlock('async function', 'vmCall'),
  liftBlock('function', 'vmOpen'),
  liftBlock('async function', 'vmDryRun'),
  liftBlock('async function', 'vmConfirm'),
  liftBlock('function', 'vmClose'),
  liftBlock('function', 'renderVModal'),
  liftBlock('function', 'onClick'),
].join('\n');

// js/optic-cuts.js, which the page loads (a variant's cut set, by name)
const OC_BOX = {}; OC_BOX.window = OC_BOX; vm.createContext(OC_BOX);
vm.runInContext(readFileSync(join(ROOT, 'js/optic-cuts.js'), 'utf8'), OC_BOX);
const OC = OC_BOX.OpticCuts;
const OPTIC_CUTS = [['none', 'No cut (un-milled)'], ['rmr', 'RMR'], ['delta-point', 'DeltaPoint Pro']].map(([optic_cut, display_name]) => ({ optic_cut, display_name }));

// The Reptile C as production held it on 2026-12-13.
const OLD = { id: 'v-old', slug: 'norsso-reptile-c-sub-compact-3-6-slide-p320-black', color: 'Black', variant_label: 'Black',
  sku: 'N320SC-REPCOMP-RMR-BLK', optic_cut: null, is_default: true, msrp: 439, primary_image_url: 'https://x/a.jpg', retired_at: null };
const NEW = { id: 'v-rmr', slug: 'norsso-reptile-c-sub-compact-3-6-slide-p320-rmr-black', color: 'Black', variant_label: 'Black',
  sku: 'N320SC-REPCOMP-RMR-BLK', optic_cut: 'rmr', is_default: false, msrp: 439, primary_image_url: 'https://x/b.jpg', retired_at: null };

function page({ variants = [OLD, NEW], retired = [], refs, refsError = null, rpc } = {}) {
  const calls = [];
  const els = {};
  const mk = (id) => (els[id] = els[id] || { id, innerHTML: '', remove() { delete els[id]; }, onchange: null, value: '' });
  const app = { appendChild(el) { els[el.id] = el; } };
  const document = { createElement() { return { id: '', innerHTML: '', remove() { delete els[this.id]; } }; } };
  const sb = { rpc: async (fn, args) => { calls.push({ fn, args }); if (rpc) return rpc(fn, args);
    return args.p_dry_run ? { data: null, error: { code: 'P0DRY', details: JSON.stringify({ message: 'would ' + fn }) } }
                          : { data: { message: 'Done.' }, error: null }; } };
  const tables = [];
  sb.from = (t) => { tables.push(t); throw new Error('the page touched table ' + t); };
  const env = {
    S: { category: 'slide', target: { name: 'Norsso P320 Reptile C Sub Compact 3.6" Slide', slug: 'norsso-reptile-c-sub-compact-3-6-slide-p320',
      variants, retired, refs: refs === undefined ? Object.fromEntries(variants.concat(retired).map((x) => [x.id, { id: x.id, photos: 2, delete_blockers: [] }])) : refs, refsError } },
    L: { optic_cuts: OPTIC_CUTS }, sb, calls, els, reloads: 0, renders: [],
  };
  const window = { variantLabel: (x) => x.variant_label || x.color, variantSpecs: () => '', OpticCuts: OC };
  const fn = new Function('env', 'window', 'document', 'sb', `
    let S = env.S; const L = env.L;
    function $(id) { return id === 'app' ? env.app : env.els[id] || null; }
    function axisLabel(c, k) { return k === 'optic_cut' ? 'Optic cut' : k; }
    async function loadTargetParam() { env.reloads++; }
    function renderTarget() { env.renders.push('target'); }
    function renderTargetMode() { env.renders.push('mode'); }
    function runCheck() {} function runSave() {} function addColour() {}
    const BARREL_TYPES = [], COMP_STYLE_CHOICES = [], SIGHT_CHOICES = {}, MAG_CHOICES = {};
    function lengthsFor() { return []; }
    ${lifted}
    return { vmWhyNot, existingRowHtml, vmOpen, vmDryRun, vmConfirm, vmClose, onClick, get S() { return S; } };`);
  env.app = app;
  return Object.assign(env, fn(env, window, document, sb));
}
const settle = () => new Promise((r) => setTimeout(r, 5));
const html = (p) => (p.els.vmodal ? p.els.vmodal.innerHTML : '');
const click = (p, act, id, extra = {}) => {
  const b = Object.assign({ dataset: { act, id }, disabled: false }, extra);
  p.onClick({ target: { closest: () => b } });
};

test('the page writes no variant or link table itself: every action is one of the three functions', () => {
  assert.doesNotMatch(SRC, /from\('product_variants'\)\s*\.(update|delete|insert|upsert)/);
  assert.doesNotMatch(SRC, /from\('affiliate_links'\)\s*\.(update|delete|insert|upsert)/);
  assert.match(SRC, /const VM_FN = \{ retire: 'retire_variant', restore: 'restore_variant', del: 'delete_variant' \};/);
});

test('Delete is off with the database\'s reasons; on only for a variant nothing uses', () => {
  const p = page({ refs: { 'v-old': { photos: 1, delete_blockers: ['is the default (retire it and choose a new default first)'] },
                           'v-rmr': { photos: 2, delete_blockers: ['has 1 retailer link', 'is used by 2 builds'] } } });
  const oldRow = p.existingRowHtml(OLD, false), newRow = p.existingRowHtml(NEW, false);
  assert.match(oldRow, /data-act="vm-del" data-id="v-old" disabled title="Can&#39;t delete: is the default \(retire it and choose a new default first\)\."/);
  assert.match(newRow, /Can&#39;t delete: has 1 retailer link, is used by 2 builds\./);
  assert.match(newRow, /data-act="vm-retire" data-id="v-rmr">Retire variant</);
  const clean = page();
  assert.match(clean.existingRowHtml(NEW, false), /data-act="vm-del" data-id="v-rmr">Delete permanently</);
});

test('Retire is off, with the reason, on the only live variant', () => {
  const p = page({ variants: [NEW] });
  const row = p.existingRowHtml(NEW, false);
  assert.match(row, /data-act="vm-retire" data-id="v-rmr" disabled/);
  assert.match(row, /The only active variant\. A part needs at least one; add its replacement first\./);
});

test('retired variants are greyed with Restore, not Retire', () => {
  const gone = Object.assign({}, OLD, { is_default: false, retired_at: '2026-12-13T17:00:00Z' });
  const p = page({ variants: [NEW], retired: [gone] });
  const row = p.existingRowHtml(gone, true);
  assert.match(row, /class="existing-row retired"/);
  assert.match(row, /retired 2026-12-13/);
  assert.match(row, /data-act="vm-restore" data-id="v-old">Restore</);
  assert.doesNotMatch(row, /vm-retire/);
});

test('before the migration every control is off and says why', () => {
  const p = page({ refs: null, refsError: 'Retire, restore and delete are not switched on yet (the variant retire migration is not applied).' });
  const row = p.existingRowHtml(NEW, false);
  assert.match(row, /data-act="vm-retire" data-id="v-rmr" disabled/);
  assert.match(row, /not switched on yet/);
});

test('retiring the default: the only other variant is named and preselected, dry run first, nothing written until Confirm', async () => {
  const p = page();
  click(p, 'vm-retire', 'v-old');
  await settle();
  assert.deepEqual(p.calls, [{ fn: 'retire_variant', args: { p_variant_id: 'v-old', p_dry_run: true, p_new_default_id: 'v-rmr' } }]);
  const h = html(p);
  for (const bit of ['Retire this variant?', 'Norsso P320 Reptile C Sub Compact 3.6&quot; Slide', '<dt>Colour</dt><dd>Black</dd>',
    '<dt>Optic cut</dt><dd>not set</dd>', '<dt>SKU</dt><dd>N320SC-REPCOMP-RMR-BLK</dd>', 'New default<span class="req">*</span>',
    '<option value="v-rmr" selected>Black · cut RMR (rmr) · SKU N320SC-REPCOMP-RMR-BLK</option>', 'It is the only other active variant.',
    'Dry run (nothing written yet): would retire_variant']) assert.ok(h.includes(bit), 'dialog lacks: ' + bit);
  assert.match(h, /data-act="vm-confirm">Retire variant</);
  click(p, 'vm-confirm');
  await settle(); await settle();
  assert.deepEqual(p.calls[1], { fn: 'retire_variant', args: { p_variant_id: 'v-old', p_dry_run: false, p_new_default_id: 'v-rmr' } });
  assert.equal(p.reloads, 1, 'the part is re-read after the action');
  assert.equal(p.S.vmFlash, 'Done.');
  assert.equal(p.S.vm, null);
});

test('retiring the default with two others: Choose…, no dry run, Confirm off until one is picked', async () => {
  const third = Object.assign({}, NEW, { id: 'v-fde', color: 'FDE', variant_label: 'FDE', sku: 'X-FDE' });
  const p = page({ variants: [OLD, NEW, third] });
  click(p, 'vm-retire', 'v-old');
  await settle();
  assert.equal(p.calls.length, 0, 'no dry run before a new default is chosen');
  const h = html(p);
  assert.match(h, /<option value="">Choose the new default…<\/option>/);
  assert.match(h, /Choose the new default first\./);
  assert.match(h, /data-act="vm-confirm" disabled/);
  p.S.vm.newDefault = 'v-fde';
  await p.vmDryRun();
  assert.deepEqual(p.calls[0].args, { p_variant_id: 'v-old', p_dry_run: true, p_new_default_id: 'v-fde' });
});

test('a non-default retire sends no new default', async () => {
  const p = page();
  click(p, 'vm-retire', 'v-rmr');
  await settle();
  assert.deepEqual(p.calls[0], { fn: 'retire_variant', args: { p_variant_id: 'v-rmr', p_dry_run: true, p_new_default_id: null } });
  assert.doesNotMatch(html(p), /New default/);
});

test('a refusal reaches the admin as the function\'s sentence, and Confirm stays off', async () => {
  const p = page({ rpc: () => ({ data: null, error: { code: '23505', message: 'restore_variant: "Black" (colour Black, optic cut rmr, SKU A) of P is identical on every option to the active "Black". Restoring it would make a duplicate; retire that one first if this is the one to keep.' } }) });
  p.S.target.retired = [Object.assign({}, NEW, { id: 'v-r', retired_at: '2026-12-01T00:00:00Z' })];
  click(p, 'vm-restore', 'v-r');
  await settle();
  const h = html(p);
  assert.match(h, /class="vm-msg bad-text">&quot;Black&quot; \(colour Black, optic cut rmr, SKU A\) of P is identical on every option/);
  assert.doesNotMatch(h, /restore_variant:/);
  assert.match(h, /data-act="vm-confirm" disabled/);
});

test('the delete dialog says how many photos go, and uses the danger button', async () => {
  const p = page({ refs: { 'v-old': { photos: 1, delete_blockers: ['is the default (retire it and choose a new default first)'] }, 'v-rmr': { photos: 2, delete_blockers: [] } } });
  click(p, 'vm-del', 'v-rmr');
  await settle();
  const h = html(p);
  assert.match(h, /Delete this variant permanently\?/);
  assert.match(h, /This cannot be undone\. 2 photos are deleted with it\./);
  assert.match(h, /class="btn danger" data-act="vm-confirm">Delete permanently</);
  assert.deepEqual(p.calls[0], { fn: 'delete_variant', args: { p_variant_id: 'v-rmr', p_dry_run: true } });
});

test('before the migration a dry run says so instead of failing silently', async () => {
  const p = page({ rpc: () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }) });
  click(p, 'vm-retire', 'v-rmr');
  await settle();
  assert.match(html(p), /Not switched on yet: the variant retire migration is not applied\./);
});

test('Cancel closes without a write; the existing-variant controls work after a Save', async () => {
  const p = page();
  p.S.saved = true;
  click(p, 'vm-retire', 'v-rmr');
  await settle();
  assert.equal(p.calls.length, 1);
  click(p, 'vm-close');
  assert.equal(p.S.vm, null);
  assert.equal(p.calls.filter((c) => c.args.p_dry_run === false).length, 0);
});

test('a retired variant leaves the catalog, the product page and the Armory (each read filters retired_at)', () => {
  const catalog = read('gunforma-parts-catalog.html');
  assert.match(catalog, /\.is\('product_variants\.retired_at', null\)/);
  const armory = read('gunforma-armory.html');
  assert.match(armory, /\.is\('product_variants\.retired_at', null\)/);
  const productPage = read('netlify/functions/product-page.mjs');
  assert.match(productPage, /'&product_variants\.retired_at=is\.null' \+/);
  const fieldNoteView = read('supabase/migrations/20261213140000_variant_retire_restore_delete.sql');
  assert.match(fieldNoteView, /JOIN public\.product_variants v ON \(\(\(v\.optic_cut IS NOT NULL\) AND \(v\.retired_at IS NULL\)\)\)/);
  // 20261214120000 rebuilds the view over the cut SET; it keeps the filter
  const multiView = read('supabase/migrations/20261214120000_variant_optic_cuts.sql');
  assert.match(multiView, /JOIN public\.product_variants v ON \(\(\(v\.id = vc\.variant_id\) AND \(v\.retired_at IS NULL\)\)\)/);
});
