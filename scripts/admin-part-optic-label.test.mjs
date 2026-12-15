// The add-a-part page's label preview for OPTICS (2026-12-15,
// 20261215150000_optic_variant_labels.sql). Runs the page's OWN functions,
// lifted by name from gunforma-admin-part.html, never a copy, with the real
// js/variant-label.js:
//
// - an optic's preview is the label public.optic_variant_label() returns,
//   asked through sb.rpc — one request per distinct colour / dot / reticle /
//   bundle — and the page holds no JS copy of the rule;
// - until it answers, or when the function is not there yet (PGRST202, the
//   page shipped before the migration), the preview is storedLabel()'s
//   colour · finish, with no banner and no error; a passing failure is asked
//   again;
// - the Check's "labels differ" banner compares the server's labels with
//   THAT preview, and says nothing while an optic label is still being asked;
// - every other category (a slide, a sight with a dot colour) is
//   storedLabel() exactly, and asks nothing;
// - the Change form's label note describes the optic rule on an optic and
//   colour · finish everywhere else.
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

const lifted = [
  'const OPTIC_LABELS = {};',
  'let opticLabelRpc = ' + SRC.match(/\nlet opticLabelRpc = ('[a-z]+');/)[1] + ';',
  liftBlock('function', 'blank'),
  liftBlock('function', 'storedLabel'),
  liftBlock('function', 'opticLabelKey'),
  liftBlock('function', 'opticLabelPending'),
  liftBlock('function', 'previewLabel'),
  liftBlock('async function', 'requestOpticLabel'),
  liftBlock('function', 'visitorLabel'),
  liftBlock('function', 'labelCheckHtml'),
  liftBlock('function', 'esc'),
].join('\n');

const VL = {}; VL.window = VL; vm.createContext(VL);
vm.runInContext(readFileSync(join(ROOT, 'js/variant-label.js'), 'utf8'), VL);

// the database's answer, for the stub only — the page never sees this
const RULE = {
  '["Black","Red","MRS",""]': 'Black · Red MRS',
  '["Black","Green","MRS",""]': 'Black · Green MRS',
  '["FDE","Red","2.5 MOA","NV"]': 'FDE · Red 2.5 MOA · Night Vision',
};

function page({ category = 'optic', rpcAnswer = 'ok' } = {}) {
  const calls = []; let refreshes = 0;
  const S = { category, variants: [] };
  const sb = { rpc: async (fn, body) => {
    calls.push({ fn, body });
    if (typeof rpcAnswer === 'function') return rpcAnswer(fn, body, calls.length);
    if (rpcAnswer === 'missing') return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.optic_variant_label' } };
    const k = JSON.stringify([body.p_color || '', body.p_reticle_color || '', body.p_reticle || '', body.p_bundle || '']);
    return { data: RULE[k], error: null };
  } };
  const scope = { S, sb, window: { variantLabel: VL.variantLabel, variantSpecs: VL.variantSpecs }, refreshLabels: () => { refreshes++; } };
  const names = Object.keys(scope);
  const api = new Function(...names, lifted +
    '\nreturn { previewLabel, visitorLabel, labelCheckHtml, opticLabelPending, state: () => opticLabelRpc };')(
    ...names.map((n) => scope[n]));
  return Object.assign(api, { S, calls, refreshes: () => refreshes });
}
const optic = (color, rc, ret, bundle, finish = 'Anodized') => ({ color, finish, opts: { reticle_color: rc, reticle: ret, bundle } });
const settle = () => new Promise((r) => setImmediate(r));

test('the page holds no JS copy of the optic rule', () => {
  assert.equal(/Night Vision/.test(SRC.replace(/<div class="field-note">[^\n]*/g, '')), false, 'the NV → Night Vision mapping belongs to SQL only');
  assert.match(SRC, /sb\.rpc\('optic_variant_label', \{ p_color: /);
});

test('an optic previews the label the database returns, once per key', async () => {
  const p = page();
  const a = optic('Black', 'Red', 'MRS'), b = optic('Black', 'Red', 'MRS'), c = optic('FDE', 'Red', '2.5 MOA', 'NV');
  p.S.variants.push(a, b, c);
  assert.equal(p.previewLabel(a), 'Black · Anodized', 'colour · finish until the answer arrives');
  assert.equal(p.labelCheckHtml({ variants: [{ label: 'Black · Red MRS' }] }), '', 'no banner while a label is being asked');
  p.previewLabel(b); p.previewLabel(c);
  await settle();
  assert.equal(p.calls.length, 2, 'one rpc per distinct colour / dot / reticle / bundle');
  assert.deepEqual(p.calls[1].body, { p_color: 'FDE', p_reticle_color: 'Red', p_reticle: '2.5 MOA', p_bundle: 'NV' });
  assert.ok(p.refreshes() >= 1, 'the labels are redrawn when the answer arrives');
  assert.equal(p.previewLabel(a), 'Black · Red MRS');
  assert.equal(p.visitorLabel(c).label, 'FDE · Red 2.5 MOA · Night Vision');
  // the Check: the server stored the rule's labels → no banner
  const server = { variants: [{ label: 'Black · Red MRS' }, { label: 'Black · Red MRS' }, { label: 'FDE · Red 2.5 MOA · Night Vision' }] };
  assert.equal(p.labelCheckHtml(server), '');
  // a real disagreement still shows
  assert.match(p.labelCheckHtml({ variants: [{ label: 'Black · Anodized' }, { label: 'Black · Anodized' }, { label: 'FDE · Anodized' }] }), /differ from this page's preview/);
  // a dot change is a new key, asked again
  a.opts.reticle_color = 'Green';
  p.previewLabel(a); await settle();
  assert.equal(p.calls.length, 3);
  assert.equal(p.previewLabel(a), 'Black · Green MRS');
});

test('before the migration: the function is missing → today\'s preview, no banner, no error', async () => {
  const p = page({ rpcAnswer: 'missing' });
  const a = optic('Black', 'Red', 'MRS');
  p.S.variants.push(a);
  p.previewLabel(a); await settle();
  assert.equal(p.state(), 'missing');
  assert.equal(p.previewLabel(a), 'Black · Anodized');
  assert.equal(p.opticLabelPending(a), false);
  // without the migration the server stores colour · finish too: they agree
  assert.equal(p.labelCheckHtml({ variants: [{ label: 'Black · Anodized' }] }), '');
  p.previewLabel(optic('FDE', 'Red', '3 MOA')); await settle();
  assert.equal(p.calls.length, 1, 'never asked again once known missing');
});

test('a passing failure is asked again, and shows the old preview meanwhile', async () => {
  const p = page({ rpcAnswer: (fn, body, n) => n === 1 ? { data: null, error: { message: 'Failed to fetch' } } : { data: 'Black · Red MRS', error: null } });
  const a = optic('Black', 'Red', 'MRS');
  p.S.variants.push(a);
  p.previewLabel(a); await settle();
  assert.equal(p.state(), 'unknown');
  assert.equal(p.previewLabel(a), 'Black · Anodized');
  await settle();
  assert.equal(p.previewLabel(a), 'Black · Red MRS');
  assert.equal(p.calls.length, 2);
});

test('a slide and a sight keep storedLabel() exactly and ask nothing', async () => {
  for (const category of ['slide', 'sight']) {
    const p = page({ category });
    const v = { color: 'Black', finish: 'Nitride', opts: { reticle_color: 'Yellow' } };
    p.S.variants.push(v);
    assert.equal(p.previewLabel(v), 'Black · Nitride');
    assert.equal(p.visitorLabel(v).label, 'Black · Nitride');
    await settle();
    assert.equal(p.calls.length, 0, category + ' asked the optic rule');
    assert.equal(p.labelCheckHtml({ variants: [{ label: 'Black · Nitride' }] }), '');
  }
});

test('the Change form\'s label note is the optic rule on an optic, colour · finish elsewhere', () => {
  const at = SRC.indexOf('\nfunction variantHtml(');
  const body = SRC.slice(at, SRC.indexOf('\nfunction ', at + 10));
  assert.match(body, /S\.category === 'optic'\s*\? 'What visitors read\. A label that is still "body colour · dot colour \+ reticle · bundle" is rebuilt when the colour, dot colour, reticle or bundle changes; one typed by hand stays\.'/);
  assert.match(body, /: 'What visitors read\. A label that is still "colour · finish" follows a colour or finish change; one typed by hand stays\.'/);
});
