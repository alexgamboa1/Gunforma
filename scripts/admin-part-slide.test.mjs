// The add-a-part page's two slide fields that P320 slides depend on (P320
// prompt rev 5, section 2). Runs the page's OWN functions, lifted by name
// from gunforma-admin-part.html, never a copy:
//
// - the variant "Optic cut" is a strict dropdown from optic_cuts, labelled
//   "display_name (value)", 'none' included; the identity mirror still reads
//   'none' as blank, and a variant saved with a cut matches a new row with
//   the same cut in ?product= add-variant mode (the duplicate rule);
// - and it is REQUIRED (2026-12-13): it opens on "Choose…" with nothing
//   pre-selected, a blank row is marked red and named ("Variant 2 (Black):
//   choose an optic cut, or None if the slide is not milled."), and Check and
//   Save do not run while any slide row is blank — in new-part and
//   ?product= add-variant mode alike. 'none' is accepted; every optic_cuts
//   row is selectable; no other category gains a required option. Existing
//   variants in add-variant mode show their saved cut by name, or "not set".
//   The server half (create_variants_for_product) is supabase/tests/slide-optic-cut.sql;
// - the recoil-spring label (slide_specs.required_spring_weight, held to one
//   string per platform + slide length by guard 6 of check-fitment-data.mjs)
//   locks to the existing label, defaults to SIG's part name for a P320
//   length with no slides yet, clears on a platform switch and re-derives on
//   a length switch, and never offers another platform's label.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

const lifted = [
  liftBlock('const', 'OPTION_COLS'),
  liftBlock('const', 'SPRING_DEFAULTS'),
  'const IDENTITY_COLS = ' + SRC.match(/\nconst IDENTITY_COLS = (\[[\s\S]*?\]);/)[1] + ';',
  liftBlock('function', 'blank'),
  liftBlock('function', 'isHttpUrl'),
  liftBlock('function', 'galleryUrls'),
  liftBlock('function', 'linkComplete'),
  liftBlock('function', 'variantsPayload'),
  liftBlock('function', 'requiredOptionMessage'),
  liftBlock('function', 'requiredOptionProblems'),
  liftBlock('function', 'refreshRequiredMarks'),
  liftBlock('function', 'saveReady'),
  liftBlock('function', 'existingOptsHtml'),
  liftBlock('async function', 'runCheck'),
  liftBlock('async function', 'runSave'),
  liftBlock('function', 'esc'),
  liftBlock('function', 'input'),
  liftBlock('function', 'chosenPlatforms'),
  liftBlock('function', 'lookupOptions'),
  liftBlock('function', 'variantHtml'),
  liftBlock('function', 'identityOf'),
  liftBlock('function', 'springLabelFor'),
  liftBlock('function', 'syncSpringLabel'),
  liftBlock('function', 'springFieldHtml'),
].join('\n');

const P365 = 'p365-id', P320 = 'p320-id';
// optic_cuts as production holds it (2026-12-10), sig-pro after the migration
const OPTIC_CUTS = [
  ['acro', 'ACRO'], ['delta-point', 'DeltaPoint Pro'], ['holosun-k', 'Holosun K'],
  ['ki-multi', 'Killer Innovations Multi-Optic'], ['none', 'No cut (un-milled)'], ['rmr', 'RMR'],
  ['rmrcc', 'Trijicon RMRcc'], ['rmsc', 'RMSc'], ['shield', 'Shield RMS'],
  ['sig-loc-compact', 'SIG-LOC Compact'], ['sig-pro', 'SIG PRO cut (P320)'],
].map(([optic_cut, display_name]) => ({ optic_cut, display_name }));
// slide_specs as production holds it: three P365 labels, no P320 slide
const P365_ROWS = [
  { platform_id: P365, slide_length_in: 3.1, required_spring_weight: 'P365 Recoil Spring Assembly' },
  { platform_id: P365, slide_length_in: 3.1, required_spring_weight: 'P365 Recoil Spring Assembly' },
  { platform_id: P365, slide_length_in: 3.7, required_spring_weight: 'P365XL/X-MACRO Recoil Spring Assembly' },
  { platform_id: P365, slide_length_in: 4.3, required_spring_weight: 'P365-FUSE Recoil Spring Assembly' },
];

function page({ platform = P320, len = '', springRows = P365_ROWS, category = 'slide', target = null } = {}) {
  const rpc = [];
  const marks = {};   // what refreshRequiredMarks() painted, by data-vo key
  const scope = {
    L: {
      platforms: [{ id: P365, slug: 'p365', name: 'SIG P365' }, { id: P320, slug: 'p320', name: 'SIG P320' }],
      optic_cuts: OPTIC_CUTS, springRows,
    },
    S: { platforms: new Set(platform ? [platform] : []), category, specs: len === '' ? {} : { slide_length_in: len },
         variants: [], target, defaultUid: 1, product: { slugTouched: true }, check: null, busy: false },
    axisLabel: (cat, k) => ({ optic_cut: 'Optic cut' }[k] || k),
    bodyBlocker: () => null,
    renderPanel: () => {}, renderResult: () => {},
    window: { confirm: () => true },
    // runCheck/runSave only need what the RPC is asked; the real payload()
    // reads the whole form, so the variants half stands in for it here
    payload: () => ({ p_variants: scope.variantsPayloadRef() }),
    sb: { rpc: async (fn, body) => { rpc.push({ fn, body }); return { data: null, error: { code: 'P0DRY', details: '{"approved":true}' } }; } },
    document: { querySelector: (sel) => {
      const k = (sel.match(/data-vo="([^"]+)"/) || [])[1];
      return { classList: { toggle: (c, on) => { marks[k] = on; } } };
    } },
    $: () => null,
    BARREL_TYPES: [], COMP_STYLE_CHOICES: [], SIGHT_CHOICES: {}, MAG_CHOICES: {},
    lengthsFor: () => [],
    colorOptions: () => '',
  };
  scope.variantsPayloadRef = null;
  const names = Object.keys(scope);
  const api = new Function(...names, lifted +
    '\nreturn { OPTION_COLS, lookupOptions, variantHtml, identityOf, springLabelFor, syncSpringLabel, springFieldHtml,' +
    ' variantsPayload, requiredOptionProblems, refreshRequiredMarks, saveReady, existingOptsHtml, runCheck, runSave, S, L };')(
    ...names.map((n) => scope[n]));
  scope.variantsPayloadRef = api.variantsPayload;
  return Object.assign(api, { rpc, marks });
}
// a variant row as the page builds it (newVariant), with a photo and an MSRP
let uidSeq = 0;
function row(color, cut) {
  return { uid: ++uidSeq, color, finish: '', sku: '', upc: '', msrp: '100', image_url: 'https://example.com/a.jpg', gallery: '',
           opts: cut === undefined ? {} : { optic_cut: cut }, links: [], photo: 'ok', extras: {} };
}
const ALL_OK = { save: [{ ok: true }], approve: [], notes: [] };

// ---------------------------------------------------------------- optic cut

test('slide optic cut is a lookup over optic_cuts, every row, display_name (value)', () => {
  const p = page();
  assert.deepEqual(p.OPTION_COLS.slide, [{ key: 'optic_cut', label: 'Optic cut', lookup: 'optic_cuts', required: true,
    missing: 'choose an optic cut, or None if the slide is not milled' }]);
  const opts = p.lookupOptions('optic_cuts');
  assert.deepEqual(opts.map((o) => o[0]), OPTIC_CUTS.map((c) => c.optic_cut));
  assert.ok(opts.some((o) => o[0] === 'none' && o[1] === 'No cut (un-milled) (none)'));
  assert.ok(opts.some((o) => o[0] === 'sig-pro' && o[1] === 'SIG PRO cut (P320) (sig-pro)'));
});

test('the variant row draws a select, not a free-text box, and keeps the chosen cut', () => {
  const p = page();
  const html = p.variantHtml({ uid: 7, opts: { optic_cut: 'sig-pro' }, links: [], color: 'Black', finish: '' }, 0, p.OPTION_COLS.slide);
  assert.match(html, /<select class="field-select" data-vo="7\|optic_cut">/, 'a chosen cut is not marked missing');
  assert.match(html, /<option value="sig-pro" selected>SIG PRO cut \(P320\) \(sig-pro\)<\/option>/);
  assert.doesNotMatch(html, /list="dl-v-optic_cut"/, 'no free-text datalist for the cut');
  const unset = { uid: 8, opts: {}, links: [], color: 'Black', finish: '' };
  p.S.variants = [unset];
  const none = p.variantHtml(unset, 0, p.OPTION_COLS.slide);
  assert.match(none, /<option value="">Choose…<\/option>/, 'unset is "Choose…", not a value');
  assert.doesNotMatch(none, / selected>/, 'nothing pre-selected — not even none');
  assert.match(none, /<select class="field-select missing" data-vo="8\|optic_cut">/, 'a blank cut is marked red');
  assert.match(none, /Optic cut<span class="req">\*<\/span>/, 'the label says required');
  assert.match(none, /Variant 1 \(Black\): choose an optic cut, or None if the slide is not milled\./);
});

// --------------------------------------------------- optic cut is required

test('a blank slide row blocks Check and Save, and names the row', async () => {
  const p = page();
  p.S.variants = [row('Black', 'rmr'), row('Gold')];
  assert.deepEqual(p.requiredOptionProblems(), ['Variant 2 (Gold): choose an optic cut, or None if the slide is not milled.']);
  assert.equal(p.saveReady(ALL_OK), false, 'Check (and so Save) stays disabled');
  await p.runCheck();
  await p.runSave();
  assert.equal(p.rpc.length, 0, 'neither Check nor Save reaches the database');
  p.refreshRequiredMarks();
  assert.equal(p.marks[p.S.variants[1].uid + '|optic_cut'], true, 'row 2 is painted red');
  assert.equal(p.marks[p.S.variants[0].uid + '|optic_cut'], false, 'row 1 is not');
  // a row with no colour yet is still named
  p.S.variants = [row('', '')];
  assert.deepEqual(p.requiredOptionProblems(), ['Variant 1 (no colour yet): choose an optic cut, or None if the slide is not milled.']);
});

test("'none' is accepted, chosen on purpose, and goes to the dry run as 'none'", async () => {
  const p = page();
  p.S.variants = [row('Black', 'none')];
  assert.deepEqual(p.requiredOptionProblems(), []);
  assert.equal(p.saveReady(ALL_OK), true);
  await p.runCheck();
  assert.equal(p.rpc.length, 1);
  assert.equal(p.rpc[0].fn, 'create_product');
  assert.equal(p.rpc[0].body.p_dry_run, true);
  assert.equal(p.rpc[0].body.p_variants[0].optic_cut, 'none');
  p.refreshRequiredMarks();
  assert.equal(p.marks[p.S.variants[0].uid + '|optic_cut'], false);
});

test('every optic_cuts row is selectable and satisfies the rule', () => {
  const p = page();
  for (const { optic_cut, display_name } of OPTIC_CUTS) {
    const v = row('Black', optic_cut);
    p.S.variants = [v];
    const html = p.variantHtml(v, 0, p.OPTION_COLS.slide);
    assert.ok(html.includes('<option value="' + optic_cut + '" selected>' + display_name + ' (' + optic_cut + ')</option>'), optic_cut);
    assert.doesNotMatch(html, /field-select missing/, optic_cut);
    assert.deepEqual(p.requiredOptionProblems(), [], optic_cut);
    assert.equal(p.variantsPayload()[0].optic_cut, optic_cut);
  }
});

test('add-variant mode (?product=) holds new rows to the same rule; existing rows show their saved cut', async () => {
  const target = { slug: 'norsso-reptile-ported-sub-compact-3-6-slide-p320', inherit: {}, variants: [] };
  const p = page({ target });
  p.S.variants = [row('FDE')];
  assert.deepEqual(p.requiredOptionProblems(), ['New variant 1 (FDE): choose an optic cut, or None if the slide is not milled.']);
  await p.runCheck();
  assert.equal(p.rpc.length, 0);
  p.S.variants[0].opts.optic_cut = 'rmr';
  await p.runCheck();
  assert.equal(p.rpc[0].fn, 'add_variants');
  assert.equal(p.rpc[0].body.p_variants[0].optic_cut, 'rmr');
  // the existing variants list: the saved cut by name, a blank one said plainly
  assert.match(p.existingOptsHtml({ color: 'Black', optic_cut: 'rmr' }), /<b>Optic cut:<\/b> RMR \(rmr\)/);
  assert.match(p.existingOptsHtml({ color: 'Black', optic_cut: null }), /<b>Optic cut:<\/b> <span class="bad-text">not set<\/span>/);
});

test('no other category gains a required option; a barrel with no cut is not blocked', async () => {
  const p = page({ category: 'barrel' });
  for (const [cat, cols] of Object.entries(p.OPTION_COLS)) {
    if (cat === 'slide') continue;
    assert.ok(cols.every((c) => !c.required), cat + ' has no required option');
    assert.ok(cols.every((c) => c.key !== 'optic_cut'), cat + ' has no optic cut field');
  }
  p.S.variants = [row('Black')];
  assert.deepEqual(p.requiredOptionProblems(), []);
  assert.equal(p.saveReady(ALL_OK), true);
  await p.runCheck();
  assert.equal(p.rpc.length, 1);
  assert.equal('optic_cut' in p.rpc[0].body.p_variants[0], false);
});

test("identity: 'none' still equals blank; a saved cut matches a new row with the same cut (add-variant duplicate rule)", () => {
  const p = page();
  const base = { color: 'Black', finish: 'Nitride' };
  assert.equal(p.identityOf({ ...base, optic_cut: 'none' }), p.identityOf({ ...base }));
  // the live variant as add-variant mode reads it back, and a new row picked from the dropdown
  const saved = { ...base, optic_cut: 'sig-pro', handedness: null };
  const fresh = { ...base, optic_cut: 'sig-pro' };
  assert.equal(p.identityOf(saved), p.identityOf(fresh));
  assert.notEqual(p.identityOf(saved), p.identityOf({ ...base, optic_cut: 'none' }));
});

// ------------------------------------------------------------- spring label

test('existing slides of the platform + length lock the label (P365 from its rows, never hardcoded)', () => {
  const p = page({ platform: P365, len: '3.7' });
  const d = p.syncSpringLabel();
  assert.equal(d.mode, 'locked');
  assert.equal(p.S.specs.required_spring_weight, 'P365XL/X-MACRO Recoil Spring Assembly');
  const html = p.springFieldHtml();
  assert.match(html, /readonly/);
  assert.match(html, /From the 1 SIG P365 3\.7in slides already in the catalog/);
  assert.doesNotMatch(html, /data-spec="required_spring_weight"/, 'a locked label is not an input the admin can change');
  // the admin typing over it cannot stick: the next sync puts it back
  p.S.specs.required_spring_weight = 'typo';
  p.syncSpringLabel();
  assert.equal(p.S.specs.required_spring_weight, 'P365XL/X-MACRO Recoil Spring Assembly');
});

test('no slides yet -> the P320 default, editable, with the lock note', () => {
  for (const [len, label] of [['3.9', 'P320C/CA/M18 Recoil Spring Assembly'], ['3.6', 'P320 XCompact/Subcompact Recoil Spring Assembly']]) {
    const p = page({ platform: P320, len });
    assert.equal(p.syncSpringLabel().mode, 'default');
    assert.equal(p.S.specs.required_spring_weight, label);
    const html = p.springFieldHtml();
    assert.match(html, /data-spec="required_spring_weight"/);
    assert.doesNotMatch(html, /readonly/);
    assert.match(html, /every later one will be locked/);
    assert.doesNotMatch(html, /P365/, 'no P365 label offered on a P320 slide');
    assert.doesNotMatch(html, /<datalist/, 'no suggestions list at all');
    // an edit stands until the platform or length changes
    p.S.specs.required_spring_weight = 'P320C/CA/M18 Recoil Spring Assembly (edited)';
    p.syncSpringLabel();
    assert.equal(p.S.specs.required_spring_weight, 'P320C/CA/M18 Recoil Spring Assembly (edited)');
  }
});

test('once a P320 slide exists, the next one of that length is locked to it', () => {
  const rows = P365_ROWS.concat([{ platform_id: P320, slide_length_in: 3.9, required_spring_weight: 'P320C/CA/M18 Recoil Spring Assembly' }]);
  const p = page({ platform: P320, len: '3.9', springRows: rows });
  assert.equal(p.syncSpringLabel().mode, 'locked');
  assert.match(p.springFieldHtml(), /readonly/);
  // and the 3.6 length is still a default: the lock is per length
  const q = page({ platform: P320, len: '3.6', springRows: rows });
  assert.equal(q.syncSpringLabel().mode, 'default');
});

test('a platform switch clears the old value; a length switch re-derives it', () => {
  const p = page({ platform: P365, len: '3.7' });
  p.syncSpringLabel();
  assert.equal(p.S.specs.required_spring_weight, 'P365XL/X-MACRO Recoil Spring Assembly');
  // the page deletes the length on a platform switch (onInput), then renders
  p.S.platforms = new Set([P320]);
  delete p.S.specs.slide_length_in;
  assert.equal(p.syncSpringLabel().mode, 'none');
  assert.equal(p.S.specs.required_spring_weight, undefined, 'the P365 label does not survive onto a P320 slide');
  p.S.specs.slide_length_in = '3.9';
  p.syncSpringLabel();
  assert.equal(p.S.specs.required_spring_weight, 'P320C/CA/M18 Recoil Spring Assembly');
  p.S.specs.slide_length_in = '3.6';
  p.syncSpringLabel();
  assert.equal(p.S.specs.required_spring_weight, 'P320 XCompact/Subcompact Recoil Spring Assembly');
});

test('labels that already disagree are named, not picked; a failed read is not a default', () => {
  const rows = [
    { platform_id: P320, slide_length_in: 3.9, required_spring_weight: 'A' },
    { platform_id: P320, slide_length_in: 3.9, required_spring_weight: 'B' },
  ];
  const p = page({ platform: P320, len: '3.9', springRows: rows });
  assert.equal(p.syncSpringLabel().mode, 'conflict');
  assert.match(p.springFieldHtml(), /disagree \(A \/ B\)/);
  const q = page({ platform: P320, len: '3.9', springRows: null });
  assert.equal(q.syncSpringLabel().mode, 'loading');
  assert.equal(q.S.specs.required_spring_weight, undefined, 'nothing is filled before the rows are read');
});
