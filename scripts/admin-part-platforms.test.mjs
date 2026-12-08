// The add-a-part page's platform choice follows the database's one-platform
// rule (20261209180000_one_platform_guard.sql): every part but an optic or a
// light belongs to exactly one platform. create_product() refuses two anyway,
// so a page that let an admin tick two for a magwell would only ever earn a
// refusal at Check. This runs the page's OWN functions (lifted by name, never
// a copy): the toggle, the chip markup, and the gate below section 1.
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
  liftBlock('const', 'CROSS_PLATFORM'),
  liftBlock('const', 'HAS_LENGTH'),
  liftBlock('function', 'crossesPlatforms'),
  liftBlock('function', 'togglePlatform'),
  liftBlock('function', 'chosenPlatforms'),
  liftBlock('function', 'renderWhat'),
  liftBlock('function', 'bodyBlocker'),
].join('\n');

const P365 = 'p365-id', P320 = 'p320-id';

function page(category, ticked) {
  const out = {};
  const scope = {
    L: { platforms: [
      { id: P365, slug: 'p365', name: 'SIG P365', is_live: true },
      { id: P320, slug: 'p320', name: 'SIG P320', is_live: false },
    ] },
    S: { platforms: new Set(ticked), category, build: null, target: null, targetError: null },
    CATEGORIES: [['slide', 'Slides'], ['magwell', 'Magwells'], ['optic', 'Optics'], ['light', 'Lights']],
    CATEGORY_SINGULAR: { slide: 'Slide', magwell: 'Magwell', optic: 'Optic', light: 'Light', compensator: 'Compensator' },
    esc: (s) => String(s),
    lengthsFor: () => [3.1],
    $: (id) => (out[id] = out[id] || { innerHTML: '' }),
  };
  const names = Object.keys(scope);
  const api = new Function(...names, lifted +
    '\nreturn { crossesPlatforms, togglePlatform, renderWhat, bodyBlocker, S };')(...names.map((n) => scope[n]));
  return { ...api, html: () => (api.renderWhat(), out['sec-what'].innerHTML) };
}

test('only optic and light cross platforms', () => {
  const { crossesPlatforms } = page('', []);
  for (const c of ['optic', 'light']) assert.equal(crossesPlatforms(c), true, c);
  for (const c of ['', 'slide', 'barrel', 'compensator', 'frame', 'magwell', 'trigger', 'recoil_spring', 'sight', 'magazine', 'other']) {
    assert.equal(crossesPlatforms(c), false, c || '(no category yet)');
  }
});

test('ticking a second platform replaces the first unless the part is an optic or a light', () => {
  const { togglePlatform } = page('', []);
  for (const cat of ['', 'magwell', 'compensator', 'slide']) {
    assert.deepEqual([...togglePlatform(new Set([P365]), P320, true, cat)], [P320], cat || '(no category yet)');
  }
  for (const cat of ['optic', 'light']) {
    assert.deepEqual([...togglePlatform(new Set([P365]), P320, true, cat)].sort(), [P320, P365], cat);
  }
  // unticking only ever removes, in either mode
  assert.deepEqual([...togglePlatform(new Set([P365, P320]), P320, false, 'magwell')], [P365]);
  assert.deepEqual([...togglePlatform(new Set([P365, P320]), P320, false, 'optic')], [P365]);
});

test('the chips are radios for a one-platform part, checkboxes for an optic or light', () => {
  const radios = (h) => (h.match(/type="radio" name="platform"/g) || []).length;
  const boxes = (h) => (h.match(/type="checkbox"/g) || []).length;
  for (const cat of ['', 'magwell', 'slide']) {
    const h = page(cat, [P365]).html();
    assert.equal(radios(h), 2, cat); assert.equal(boxes(h), 0, cat);
    assert.match(h, /Choose Optic or Light below to tick more than one/);
  }
  for (const cat of ['optic', 'light']) {
    const h = page(cat, [P365, P320]).html();
    assert.equal(boxes(h), 2, cat); assert.equal(radios(h), 0, cat);
    assert.match(h, /tick each one it fits/);
  }
});

test('switching an optic on two platforms to another category drops nothing, keeps checkboxes and blocks', () => {
  const pg = page('magwell', [P365, P320]);
  const h = pg.html();
  assert.equal((h.match(/type="checkbox"/g) || []).length, 2, 'checkboxes so the admin can untick');
  assert.equal(pg.S.platforms.size, 2, 'nothing silently dropped');
  const b = pg.bodyBlocker();
  assert.ok(b && /belongs to exactly one platform; only optics and lights cross\. 2 are chosen/.test(b.msg), b && b.msg);
});

test('one platform passes the gate for every category; two pass only for an optic or light', () => {
  for (const cat of ['magwell', 'slide', 'optic', 'light']) assert.equal(page(cat, [P365]).bodyBlocker(), null, cat);
  for (const cat of ['optic', 'light']) assert.equal(page(cat, [P365, P320]).bodyBlocker(), null, cat);
  assert.ok(page('compensator', [P365, P320]).bodyBlocker(), 'compensator on two platforms');
});

test('the input handler goes through togglePlatform, not a bare Set add', () => {
  const onInput = liftBlock('function', 'onInput');
  assert.match(onInput, /S\.platforms = togglePlatform\(S\.platforms, t\.dataset\.platform, t\.checked, S\.category\)/);
  assert.doesNotMatch(onInput, /S\.platforms\.add\(t\.dataset\.platform\)/);
  assert.doesNotMatch(SRC, /ONE_PLATFORM/, 'the old slide/barrel-only list is gone');
});
