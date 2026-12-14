// Change on the add-a-variant page (gunforma-admin-part.html ?product=<slug>),
// 2026-12-14. Runs the page's OWN functions, lifted by name, never a copy,
// against a recording supabase stub and a small fake DOM:
//
// - every active variant row has Change beside Retire; a retired row has
//   none (Restore first), and nothing else acts while a form is open;
// - Change opens the row as a form prefilled with the saved values — label,
//   colour, finish, SKU, UPC, MSRP, notes, the cut chips, both photo fields
//   — through the same field renderer as a new variant (variantHtml);
// - only the fields that differ from the saved values are sent, each one
//   highlighted; nothing changed means no Check;
// - Check is update_variant()'s dry run; its before -> after list is shown
//   in the database's words; Save changes stays off until a Check passed on
//   exactly what is on screen, and goes off again when the form moves;
// - Save changes sends the same changes, re-reads the part and shows the
//   database's message; a refusal is shown without the function prefix;
// - Cancel discards and sends nothing; before the migration Check says so.
//
// The database half is supabase/tests/variant-edit.sql.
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
  let i = SRC.indexOf('{', at), depth = 0;
  for (; i < SRC.length; i++) {
    if (SRC[i] === '{') depth++;
    else if (SRC[i] === '}' && --depth === 0) break;
  }
  return SRC.slice(at + 1, i + 1) + (kind === 'const' ? ';' : '');
}
const F = (n) => liftBlock('function', n);
const AF = (n) => liftBlock('async function', n);
const lifted = [
  liftBlock('const', 'OPTION_COLS'),
  'const IDENTITY_COLS = ' + SRC.match(/\nconst IDENTITY_COLS = (\[[\s\S]*?\]);/)[1] + ';',
  liftBlock('const', 'VE_LABELS'), liftBlock('const', 'VM_FN'),
  F('blank'), F('esc'), F('input'), F('newVariant'), F('galleryUrls'), F('colorOptions'), F('lookupOptions'),
  F('cutFootprintsHtml'), F('requiredOptionMessage'), F('toggleCut'), F('variantByUid'), F('variantHtml'),
  F('existingOptsHtml'), F('existingRowHtml'), F('vmVariant'), F('vmCutName'), F('vmWhyNot'),
  F('veLabel'), F('veCols'), F('veFormOf'), F('veValues'), F('veChanges'), F('veSig'), F('veProblems'),
  AF('veOpen'), F('veCancel'), F('veStrip'), AF('veCall'), AF('veCheck'), AF('veSave'), F('veHtml'), F('veStatusHtml'),
  F('refreshEdit'), F('veMounted'), F('afterChange'), F('onInput'), F('onClick'),
].join('\n');

const OC_BOX = {}; OC_BOX.window = OC_BOX; vm.createContext(OC_BOX);
vm.runInContext(readFileSync(join(ROOT, 'js/optic-cuts.js'), 'utf8'), OC_BOX);
const OPTIC_CUTS = [['none', 'No cut (un-milled)'], ['rmr', 'RMR'], ['delta-point', 'DeltaPoint Pro']].map(([optic_cut, display_name]) => ({ optic_cut, display_name }));

// The Killer Innovations V1 P320C as the 12-14 report describes it (one
// variant, two cuts) beside a second, and one retired.
const GRAY = { id: 'v-gray', slug: 'killer-innovations-v1-p320c-3-9-slide-p320-rmr-delta-point-gray', color: 'Gray', finish: null,
  variant_label: 'Gray', sku: 'KI-V1-GRY', upc: null, msrp: 454, notes: null, is_default: true, primary_image_url: 'https://x/gray.jpg',
  optic_cut: 'rmr', optic_cuts: ['rmr', 'delta-point'], retired_at: null, handedness: 'ambidextrous' };
const BLACK = { id: 'v-black', slug: 'killer-innovations-v1-p320c-3-9-slide-p320-rmr-black', color: 'Black', finish: null,
  variant_label: 'Black', sku: 'KI-V1-BLK', upc: null, msrp: 477, notes: null, is_default: false, primary_image_url: 'https://x/black.jpg',
  optic_cut: 'rmr', optic_cuts: ['rmr'], retired_at: null };
const OLDGRAY = Object.assign({}, GRAY, { id: 'v-old', is_default: false, retired_at: '2026-12-14T10:00:00Z', slug: 'ki-old-gray' });

function page({ rpc, gallery = ['https://x/gray-2.jpg'] } = {}) {
  const calls = [], tables = [], els = {}, changed = {};
  const flagged = (html) => Array.from(html.matchAll(/data-ef="([a-z_]+)"/g)).map((m) => m[1]);
  const statusEl = { set innerHTML(h) { env.status = h; }, get innerHTML() { return env.status; } };
  const document = {
    querySelectorAll(sel) {
      if (sel !== '#vedit [data-ef]') return [];
      return flagged(env.target).map((k) => ({ dataset: { ef: k }, classList: { toggle: (c, on) => { changed[k] = on; } } }));
    },
    querySelector(sel) { return sel === '#vedit [data-efd]' ? { classList: { toggle: (c, on) => { changed.is_default = on; } } } : null; },
  };
  const sb = {
    rpc: async (fn, args) => { calls.push({ fn, args: JSON.parse(JSON.stringify(args)) }); if (rpc) return rpc(fn, args);
      return args.p_dry_run
        ? { data: null, error: { code: 'P0DRY', details: JSON.stringify({ changes: Object.keys(args.p_changes).map((k) => ({ field: k, text: k + ' old → new' })), warnings: [] }) } }
        : { data: { message: 'Changed "Gray": MSRP $454.00 → $477.00.' }, error: null }; },
    from(t) {
      tables.push(t);
      if (t !== 'variant_images') throw new Error('the page touched table ' + t);
      const q = { select: () => q, eq: () => q, gt: () => q, order: async () => ({ data: gallery.map((url, i) => ({ url, position: i + 2 })), error: null }) };
      return q;
    },
  };
  const env = {
    S: { category: 'slide', variants: [], saved: null, defaultUid: 0,
         target: { name: 'Killer Innovations V1 P320C', slug: 'killer-innovations-v1-p320c-3-9-slide-p320', variants: [GRAY, BLACK], retired: [OLDGRAY],
                   refs: Object.fromEntries([GRAY, BLACK, OLDGRAY].map((x) => [x.id, { id: x.id, photos: 1, delete_blockers: [] }])), refsError: null } },
    L: { optic_cuts: OPTIC_CUTS, colors: [{ color: 'Gray', color_family: 'Gray' }, { color: 'Black', color_family: 'Black' }], footprints: [], cutFootprints: [] },
    sb, calls, tables, changed, reloads: 0, target: '', status: '', photos: [],
  };
  const window = { variantLabel: (x) => x.variant_label || x.color, variantSpecs: () => '', OpticCuts: OC_BOX.OpticCuts };
  const fn = new Function('env', 'window', 'document', 'sb', `
    let S = env.S; const L = env.L; let uidSeq = 0;
    function $(id) {
      if (id === 'vedit') return env.target.includes('id="vedit"') ? {} : null;
      if (id === 've-status') return env.target.includes('id="ve-status"') ? env.statusEl : null;
      return null;
    }
    function axisLabel(c, k) { return ({ optic_cut: 'Optic cut', handedness: 'Handedness' })[k] || k; }
    function renderTarget() {
      const t = S.target;
      env.target = t.variants.map((x) => existingRowHtml(x, false)).join('') + t.retired.map((x) => existingRowHtml(x, true)).join('');
      if (S.edit) veMounted();
    }
    function renderTargetMode() { renderTarget(); }
    async function loadTargetParam() { env.reloads++; }
    function refreshPhoto(v) { env.photos.push(v.uid); } function refreshExtras() {}
    function photoChanged(v) { v.photo = v.image_url ? 'ok' : 'empty'; afterChange(); }
    function extrasChanged(v) { galleryUrls(v).forEach((u) => { v.extras[u] = 'ok'; }); afterChange(); }
    function refreshLabels() {} function refreshRequiredMarks() {} function renderPanel() {} function annotateLinks() {}
    function currentSig() { return null; } function cutNames() { return window.OpticCuts.vocab(L.optic_cuts); }
    function vmOpen() { env.vmOpened = true; } function vmClose() {} function vmConfirm() {}
    function runCheck() {} function runSave() {} function addColour() {} function renderVariants() {} function renderFits() {}
    function renderWhat() {} function renderBody() {} function renderProductNotes() {} function renderSpec() {} function togglePlatform() {}
    const BARREL_TYPES = [], COMP_STYLE_CHOICES = [], SIGHT_CHOICES = {}, MAG_CHOICES = {};
    function lengthsFor() { return []; }
    ${lifted}
    return { existingRowHtml, veOpen, veChanges, veProblems, onClick, onInput, get S() { return S; } };`);
  env.statusEl = statusEl;
  const api = fn(env, window, document, sb);
  env.statusEl = statusEl;
  return Object.assign(env, api);
}
const settle = () => new Promise((r) => setTimeout(r, 5));
const click = (p, act, id) => p.onClick({ target: { closest: () => ({ dataset: { act, id }, disabled: false }) } });
const type = (p, key, value) => p.onInput({ target: { dataset: { v: p.S.edit.v.uid + '|' + key }, value, closest: () => ({}), hasAttribute: () => false } });
const tick = (p, cut, checked) => p.onInput({ target: { dataset: { vom: p.S.edit.v.uid + '|optic_cut' }, value: cut, checked, closest: () => ({}), hasAttribute: () => false } });
const saveOn = (p) => /data-act="ve-save">Save changes</.test(p.status);
const checkOn = (p) => /data-act="ve-check">Check</.test(p.status);

async function open(p, id = 'v-gray') {
  click(p, 've-open', id);
  await settle();
}

test('active rows have Change beside Retire; a retired row has no Change', () => {
  const p = page();
  assert.match(p.existingRowHtml(GRAY, false), /data-act="ve-open" data-id="v-gray">Change<\/button><button class="btn small" data-act="vm-retire"/);
  const ret = p.existingRowHtml(OLDGRAY, true);
  assert.doesNotMatch(ret, /ve-open/);
  assert.match(ret, /data-act="vm-restore" data-id="v-old">Restore</);
});

test('Change prefills the saved values through the add form\'s own fields', async () => {
  const p = page();
  await open(p);
  assert.equal(p.S.edit.id, 'v-gray');
  const h = p.target;
  for (const bit of [
    'id="vedit"', 'Change "Gray"', 'the address stays the same',
    'value="454.00"', 'value="KI-V1-GRY"', '|variant_label" autocomplete="off" value="Gray"', '<option selected>Gray</option>',
    'value="rmr" checked> RMR (rmr)', 'value="delta-point" checked> DeltaPoint Pro (delta-point)', 'value="none"> No cut',
    'https://x/gray-2.jpg</textarea>', '|notes" placeholder="Not shown to visitors"', 'data-ef="handedness"', 'value="ambidextrous"',
    'This is the default. To move it', 'type="checkbox" data-vd="1" checked disabled',
  ]) assert.ok(h.includes(bit), 'form lacks: ' + bit);
  // the add form's row furniture is not there
  for (const bit of ['data-act="v-dup"', 'data-act="v-del"', 'data-act="l-add"', 'Retailers (optional)']) assert.ok(!h.includes(bit), 'form has: ' + bit);
  // nothing else acts while it is open
  assert.match(p.existingRowHtml(BLACK, false), /data-act="ve-open" data-id="v-black" disabled/);
  assert.match(p.existingRowHtml(BLACK, false), /data-act="vm-retire" data-id="v-black" disabled/);
  assert.match(p.existingRowHtml(OLDGRAY, true), /data-act="vm-restore" data-id="v-old" disabled/);
  click(p, 'vm-retire', 'v-black');
  assert.equal(p.vmOpened, undefined);
  // nothing changed: no Check, no Save, no call
  assert.deepEqual(p.veChanges(), {});
  assert.ok(!checkOn(p) && !saveOn(p));
  click(p, 've-check');
  await settle();
  assert.equal(p.calls.length, 0);
});

test('only the changed field is sent and highlighted; Save waits for a Check of exactly this', async () => {
  const p = page({ rpc: (fn, a) => a.p_dry_run
    ? { error: { code: 'P0DRY', details: JSON.stringify({ changes: [{ field: 'msrp', text: 'MSRP $454.00 → $477.00' }], warnings: [] }) } }
    : { data: { message: 'Changed "Gray" (colour Gray, optic cut rmr + delta-point, SKU KI-V1-GRY) of Killer Innovations V1 P320C: MSRP $454.00 → $477.00.' }, error: null } });
  await open(p);
  type(p, 'msrp', '477');
  assert.deepEqual(p.veChanges(), { msrp: 477 });
  assert.equal(p.changed.msrp, true);
  assert.ok(['color', 'sku', 'variant_label', 'optic_cuts', 'image_url', 'gallery', 'notes'].every((k) => p.changed[k] === false));
  assert.match(p.status, /Changed, not checked yet: MSRP\./);
  assert.ok(checkOn(p) && !saveOn(p), 'Check on, Save off before a Check');
  click(p, 've-save');
  await settle();
  assert.equal(p.calls.length, 0, 'Save before Check sends nothing');

  click(p, 've-check');
  await settle();
  assert.deepEqual(p.calls, [{ fn: 'update_variant', args: { p_variant_id: 'v-gray', p_changes: { msrp: 477 }, p_dry_run: true } }]);
  assert.match(p.status, /Check passed — dry run, nothing written\./);
  assert.match(p.status, /<li>MSRP \$454\.00 → \$477\.00<\/li>/);
  assert.ok(saveOn(p));

  // the form moves: the Check no longer describes it
  type(p, 'sku', 'KI-V1-GRY-2');
  assert.ok(!saveOn(p));
  click(p, 've-save');   // even if the button were reached, Save refuses a stale Check
  await settle();
  assert.equal(p.calls.length, 1, 'Save after the form moved sends nothing');
  assert.match(p.status, /Changed, not checked yet: SKU, MSRP\. The form has changed since the last Check\./);
  type(p, 'sku', 'KI-V1-GRY');
  assert.ok(saveOn(p), 'back to what was checked');

  click(p, 've-save');
  await settle(); await settle();
  assert.deepEqual(p.calls[1], { fn: 'update_variant', args: { p_variant_id: 'v-gray', p_changes: { msrp: 477 }, p_dry_run: false } });
  assert.equal(p.reloads, 1, 'the part is re-read after a save');
  assert.equal(p.S.edit, null);
  assert.match(p.S.vmFlash, /MSRP \$454\.00 → \$477\.00/);
  assert.deepEqual(p.tables, ['variant_images'], 'the page reads the extra photos and writes no table');
});

test('the cut chips: one cut taken off is sent as the new list; none left blocks the Check', async () => {
  const p = page();
  await open(p);
  tick(p, 'delta-point', false);
  assert.deepEqual(p.veChanges(), { optic_cuts: ['rmr'] });
  assert.equal(p.changed.optic_cuts, true);
  tick(p, 'rmr', false);
  assert.deepEqual(p.veChanges(), { optic_cuts: [] });
  assert.ok(!checkOn(p));
  assert.match(p.status, /Choose an optic cut, or None if the slide is not milled\. A slide variant keeps at least one\./);
  tick(p, 'none', true);
  assert.deepEqual(p.veChanges(), { optic_cuts: ['none'] });
  tick(p, 'rmr', true);
  assert.deepEqual(p.veChanges(), { optic_cuts: ['rmr'] }, "ticking a cut clears 'none'");
});

test('a refusal reads as the database\'s sentence, prefix removed; before the migration Check says so', async () => {
  const p = page({ rpc: () => ({ error: { code: 'P0001', message: 'update_variant: after this change "Black" (…) would be identical on every option to the active "Gray" (…).' } }) });
  await open(p, 'v-black');
  type(p, 'color', 'Gray');
  click(p, 've-check');
  await settle();
  assert.match(p.status, /<strong>Refused\.<\/strong> after this change &quot;Black&quot;/);
  assert.ok(!saveOn(p));

  const q = page({ rpc: () => ({ error: { code: 'PGRST202', message: 'Could not find the function' } }) });
  await open(q);
  type(q, 'notes', 'checked 12-14');
  click(q, 've-check');
  await settle();
  assert.match(q.status, /Not switched on yet: the variant edit migration \(update_variant\) is not applied\./);
});

test('clearing a text field sends null, a photo change is sent, a default promotion is sent as true', async () => {
  const p = page();
  await open(p, 'v-black');
  type(p, 'sku', '   ');
  type(p, 'image_url', 'https://x/black-new.jpg');
  type(p, 'gallery', 'https://x/b2.jpg\nhttps://x/b3.jpg');
  p.onInput({ target: { dataset: { vd: '1' }, checked: true, closest: () => ({}), hasAttribute: () => false } });
  assert.deepEqual(p.veChanges(), { sku: null, is_default: true, image_url: 'https://x/black-new.jpg', gallery: ['https://x/b2.jpg', 'https://x/b3.jpg'] });
  assert.equal(p.changed.is_default, true);
  assert.match(p.target, /Make this the default \(instead of "Gray"\)/);
});

test('Cancel discards and sends nothing', async () => {
  const p = page();
  await open(p);
  type(p, 'msrp', '1');
  click(p, 've-cancel');
  assert.equal(p.S.edit, null);
  assert.equal(p.calls.length, 0);
  assert.doesNotMatch(p.target, /id="vedit"/);
  assert.match(p.target, /data-act="ve-open" data-id="v-gray">Change</);
});

test('the page sends edits only through update_variant()', () => {
  assert.match(SRC, /sb\.rpc\('update_variant', \{ p_variant_id: e\.id, p_changes: veChanges\(\), p_dry_run: !!dry \}\)/);
  assert.doesNotMatch(SRC, /from\('(product_variants|variant_images|variant_optic_cuts)'\)\s*\.(update|delete|insert|upsert)/);
});
