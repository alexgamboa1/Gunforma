// sync-pins.test.mjs — js/sync-pins.js is the ONE retailer → price-sync pin
// mapping (2026-12-15). Holds:
//   - it declares exactly the merchants the nightly sync routes
//     (PARTNER_CONFIG in scripts/refresh-affiliate-prices.mjs, read as TEXT:
//     the sync imports csv-parse, which the site build does not install),
//     with the same merchant id and host — a merchant added to the sync
//     fails here until its pin is declared;
//   - OpticsPlanet pins on the MPN, Olight on the barcode, each pin field
//     starred and its help text present, Olight never asking for an MPN;
//   - no other file carries its own copy: no page, script or function names
//     a sync partner's slug beside a pin rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url);
const read = (f) => readFileSync(new URL(f, root), 'utf8');
const box = {}; box.window = box; vm.createContext(box);
vm.runInContext(read('js/sync-pins.js'), box);
const SP = box.SyncPins;

test('it declares exactly the merchants the nightly sync routes, with the sync\'s ids and hosts', () => {
  const src = read('scripts/refresh-affiliate-prices.mjs');
  const block = src.match(/\nconst PARTNER_CONFIG = \{([\s\S]*?)\n\};/);
  assert.ok(block, 'PARTNER_CONFIG not found in the sync');
  const sync = [...block[1].matchAll(/'(\d+)':\s*\{\s*host:\s*'([^']+)'/g)].map((m) => m[1] + ' ' + m[2]).sort();
  assert.ok(sync.length >= 2, 'read no merchants from PARTNER_CONFIG');
  const here = Object.values(SP.PARTNERS).map((p) => p.merchantId + ' ' + p.host).sort();
  assert.equal(JSON.stringify(here), JSON.stringify(sync));
});

test('OpticsPlanet pins on the part number, Olight on the barcode', () => {
  const op = SP.forPartner('awin-optics-planet'), ol = SP.forPartner('awin-olight');
  assert.equal(op.pin, 'op_mpn');
  assert.deepEqual([...op.starred], ['op_mpn', 'op_gtin']);
  assert.deepEqual([...op.suggest], ['op_mpn', 'op_gtin']);
  assert.equal(op.note.field, 'op_gtin');
  assert.equal(ol.pin, 'op_gtin');
  assert.deepEqual([...ol.starred], ['op_gtin']);
  assert.deepEqual([...ol.suggest], ['op_gtin']);
  assert.equal(ol.note, null);
  assert.equal(ol.help.op_gtin, 'Olight\'s feed carries no part number, so the barcode is the only way the nightly price sync can match this listing.');
  assert.equal(ol.help.op_mpn, undefined, 'Olight asks for an MPN its feed never carries');
  for (const s of Object.keys(SP.PARTNERS)) {
    const p = SP.PARTNERS[s];
    assert.ok(p.starred.includes(p.pin), s + ': its pin is not starred');
    assert.ok(p.help[p.pin], s + ': no help on its pin');
    assert.ok(p.warn, s + ': no warning');
  }
  assert.equal(SP.forPartner('optics-planet'), null, 'the non-Awin OpticsPlanet row is never synced');
  assert.equal(SP.forPartner('toString'), null);
  assert.deepEqual(JSON.parse(JSON.stringify(SP.pins())), [
    { pin: 'op_mpn', noun: 'part number', slugs: ['awin-optics-planet'], names: ['OpticsPlanet'] },
    { pin: 'op_gtin', noun: 'barcode', slugs: ['awin-olight'], names: ['Olight'] },
  ]);
});

test('no other file keeps its own copy of the mapping', () => {
  const files = [
    ...readdirSync(new URL('.', root)).filter((f) => f.endsWith('.html')),
    ...readdirSync(new URL('js/', root)).filter((f) => f.endsWith('.js') && f !== 'sync-pins.js').map((f) => 'js/' + f),
    ...readdirSync(new URL('netlify/functions/', root)).filter((f) => f.endsWith('.mjs')).map((f) => 'netlify/functions/' + f),
  ];
  const offenders = files.filter((f) => {
    const src = read(f);
    return /['"]awin-(optics-planet|olight)['"]/.test(src) && /op_mpn|op_gtin/.test(src);
  });
  assert.deepEqual(offenders, []);
  for (const page of ['gunforma-admin-part.html', 'gunforma-admin-data.html']) {
    assert.match(read(page), /<script src="js\/sync-pins\.js"><\/script>/, page + ' does not load js/sync-pins.js');
  }
});
