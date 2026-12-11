// The add-a-part page's two slide fields that P320 slides depend on (P320
// prompt rev 5, section 2). Runs the page's OWN functions, lifted by name
// from gunforma-admin-part.html, never a copy:
//
// - the variant "Optic cut" is a strict dropdown from optic_cuts, labelled
//   "display_name (value)", 'none' included; the identity mirror still reads
//   'none' as blank, and a variant saved with a cut matches a new row with
//   the same cut in ?product= add-variant mode (the duplicate rule);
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
  const at = SRC.indexOf('\n' + kind + ' ' + name + (kind === 'function' ? '(' : ' = '));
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

function page({ platform = P320, len = '', springRows = P365_ROWS } = {}) {
  const scope = {
    L: {
      platforms: [{ id: P365, slug: 'p365', name: 'SIG P365' }, { id: P320, slug: 'p320', name: 'SIG P320' }],
      optic_cuts: OPTIC_CUTS, springRows,
    },
    S: { platforms: new Set(platform ? [platform] : []), category: 'slide', specs: len === '' ? {} : { slide_length_in: len },
         variants: [], target: null, defaultUid: 1 },
    axisLabel: (cat, k) => k,
    BARREL_TYPES: [], COMP_STYLE_CHOICES: [], SIGHT_CHOICES: {}, MAG_CHOICES: {},
    lengthsFor: () => [],
    colorOptions: () => '',
  };
  const names = Object.keys(scope);
  return new Function(...names, lifted +
    '\nreturn { OPTION_COLS, lookupOptions, variantHtml, identityOf, springLabelFor, syncSpringLabel, springFieldHtml, S, L };')(
    ...names.map((n) => scope[n]));
}

// ---------------------------------------------------------------- optic cut

test('slide optic cut is a lookup over optic_cuts, every row, display_name (value)', () => {
  const p = page();
  assert.deepEqual(p.OPTION_COLS.slide, [{ key: 'optic_cut', label: 'Optic cut', lookup: 'optic_cuts' }]);
  const opts = p.lookupOptions('optic_cuts');
  assert.deepEqual(opts.map((o) => o[0]), OPTIC_CUTS.map((c) => c.optic_cut));
  assert.ok(opts.some((o) => o[0] === 'none' && o[1] === 'No cut (un-milled) (none)'));
  assert.ok(opts.some((o) => o[0] === 'sig-pro' && o[1] === 'SIG PRO cut (P320) (sig-pro)'));
});

test('the variant row draws a select, not a free-text box, and keeps the chosen cut', () => {
  const p = page();
  const html = p.variantHtml({ uid: 7, opts: { optic_cut: 'sig-pro' }, links: [], color: 'Black', finish: '' }, 0, p.OPTION_COLS.slide);
  assert.match(html, /<select class="field-select" data-vo="7\|optic_cut">/);
  assert.match(html, /<option value="sig-pro" selected>SIG PRO cut \(P320\) \(sig-pro\)<\/option>/);
  assert.doesNotMatch(html, /list="dl-v-optic_cut"/, 'no free-text datalist for the cut');
  const none = p.variantHtml({ uid: 8, opts: {}, links: [], color: 'Black', finish: '' }, 0, p.OPTION_COLS.slide);
  assert.match(none, /<option value="">—<\/option>/, 'unset is the blank option');
  assert.doesNotMatch(none, / selected>/);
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
