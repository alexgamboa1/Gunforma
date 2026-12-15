// gtin-norm-browser.test.mjs — js/gtin-norm.js IS the sync's gtinNorm().
//
// The Edit part page suggests an OpticsPlanet link's barcode from the
// variant's UPC, normalised the way the nightly sync compares it. The rule
// lives in scripts/refresh-affiliate-prices.mjs; that file imports csv-parse
// (not installed in the site build), so this test does not import it: it
// LIFTS the function's source text and requires the browser copy's body to
// be the same text, then runs both over the sync's own pinned cases and a
// seeded fuzz. A one-character drift in either fails the deploy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url);
const syncSrc = readFileSync(new URL('scripts/refresh-affiliate-prices.mjs', root), 'utf8');
const browserSrc = readFileSync(new URL('js/gtin-norm.js', root), 'utf8');

function body(src, head) {
  const i = src.indexOf(head);
  assert.ok(i >= 0, 'no "' + head + '" in the source');
  const j = src.indexOf('\n}', i);
  return src.slice(src.indexOf('{', i), j + 2).split('\n').map((l) => l.trim()).join('\n');
}
function bodyIndented(src, head) {
  const i = src.indexOf(head);
  assert.ok(i >= 0, 'no "' + head + '" in the source');
  const j = src.indexOf('\n  }', i);
  return src.slice(src.indexOf('{', i), j + 4).split('\n').map((l) => l.trim()).join('\n');
}

const syncBody = body(syncSrc, 'export function gtinNorm(val)');
const browserBody = bodyIndented(browserSrc, 'function gtinNorm(val)');
const syncFn = new Function('return function gtinNorm(val) ' + syncBody)();
const box = {}; vm.runInNewContext(browserSrc, { window: box });
const browserFn = box.gtinNorm;

test('the browser copy\'s body is the sync\'s gtinNorm, character for character', () => {
  assert.equal(browserBody, syncBody);
});

test('both give the sync\'s pinned answers', () => {
  const cases = [
    ['6978095650162 78', '6978095650162'], ['00612789319039', '612789319039'], ['612789319039', '612789319039'],
    ['0719104541233', '719104541233'], ['  719104541233  ', '719104541233'], ['', null], ['   ', null],
    [null, null], [undefined, null], ['000', null], ['abc', null], ['6-97237-81211-65', '6972378121165'],
  ];
  for (const [v, want] of cases) {
    assert.equal(syncFn(v), want, 'sync ' + JSON.stringify(v));
    assert.equal(browserFn(v), want, 'browser ' + JSON.stringify(v));
  }
});

test('a seeded fuzz agrees', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const alphabet = '0123456789 -\tAx0';
  for (let n = 0; n < 3000; n++) {
    let s = ''; const len = Math.floor(rnd() * 20);
    for (let k = 0; k < len; k++) s += alphabet[Math.floor(rnd() * alphabet.length)];
    assert.equal(browserFn(s), syncFn(s), JSON.stringify(s));
  }
});
