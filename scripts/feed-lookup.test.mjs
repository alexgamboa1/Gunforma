// scripts/feed-lookup.mjs (the manual "Feed lookup" workflow) — its pure
// parts: how a term matches a feed row, and what it may say about the feed
// URL. The URL carries the Awin API key in its path, so the report must hold
// segment names and counts only, never a value. Runs on every deploy;
// csv-parse is not needed here (main() imports it, and main() is not run).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTerms, matchReason, describeFeedUrl, formatHit } from './feed-lookup.mjs';

test('terms: comma-split, trimmed, blanks and repeats dropped', () => {
  assert.deepEqual(parseTerms(' SORX1408, ,sorx1408,Romeo  RS Pro Green ,'), ['SORX1408', 'Romeo RS Pro Green']);
  assert.deepEqual(parseTerms(''), []);
  assert.deepEqual(parseTerms(undefined), []);
});

const row = {
  product_name: 'Holosun HS507C X3 Pistol Red Dot Sight, Gold, 2 MOA Dot & 32 MOA Circle',
  mpn: 'HS507CX3GD', merchant_product_id: '12345-678', ean: '0810047074571 78',
  merchant_deep_link: 'https://www.opticsplanet.com/x.html',
};

test('identifiers match with punctuation ignored, either way round', () => {
  assert.equal(matchReason(row, 'HS507C-X3-GD'), 'mpn');
  assert.equal(matchReason(row, 'hs507c x3'), 'mpn');
  assert.equal(matchReason(row, '12345678'), 'merchant_product_id');
  assert.equal(matchReason(row, '810047074571'), 'ean');
  assert.equal(matchReason(row, '00810047074571'), 'ean');
});

test('a barcode matches whole, never a digit run inside one', () => {
  // the first live run: "200988" was found inside four unrelated GTINs
  assert.equal(matchReason({ product_name: 'Wheeler Trigger Pull Scale', ean: '00661120098881' }, '200988'), null);
  assert.equal(matchReason({ product_name: 'x', ean: '0810047074571 78' }, '81004707457'), null);
  // a part number still matches as a substring
  assert.equal(matchReason({ product_name: 'x', mpn: 'MAG-365-9-12-COY-12RD' }, 'MAG-365-9-12-COY'), 'mpn');
});

test('names: as typed, or every word of a multi-word term', () => {
  assert.equal(matchReason({ product_name: 'Sig Sauer Romeo RS Pro Green Dot' }, 'Romeo RS Pro'), 'product_name');
  assert.equal(matchReason({ product_name: 'Sig Romeo RS Pro Reflex Sight, Green' }, 'Romeo RS Pro Green'), 'product_name (all words)');
  assert.equal(matchReason({ product_name: 'Sig Romeo RS Pro Reflex Sight, Red' }, 'Romeo RS Pro Green'), null);
});

test('a short term never matches identifiers by accident', () => {
  assert.equal(matchReason({ mpn: 'AB12', product_name: 'x' }, 'AB'), null);
});

test('the URL report never contains a URL value — the API key above all', () => {
  const key = 'SECRETKEY0123456789abcdef';
  const url = `https://productdata.awin.com/datafeed/download/apikey/${key}/language/en/fid/111,222/columns/aw_deep_link,product_name/format/csv/delimiter/%2C/compression/gzip/adultcontent/1/`;
  const d = describeFeedUrl(url);
  const text = JSON.stringify(d);
  for (const v of [key, '111', '222', 'aw_deep_link', 'productdata']) assert.ok(!text.includes(v), `leaked ${v}`);
  assert.equal(d.filtered, false);
  assert.deepEqual(d.filters, ['feeds (fid): 2']);
  assert.ok(d.otherSegments.includes('columns') && !d.otherSegments.includes('apikey'));
});

test('a category, brand or merchant segment is reported as a filter', () => {
  const base = 'https://productdata.awin.com/datafeed/download/apikey/K/fid/1/';
  assert.equal(describeFeedUrl(base + 'cid/97,98,99/format/csv/').filtered, true);
  assert.match(describeFeedUrl(base + 'cid/97,98,99/').filters.join(), /categories \(cid\): 3 — FILTERED/);
  assert.equal(describeFeedUrl(base + 'bid/5/').filtered, true);
  assert.equal(describeFeedUrl('not a url').ok, false);
});

test('a hit prints name, mpn, gtin, price, stock and the merchant link', () => {
  const h = formatHit({ ...row, merchant_name: 'OpticsPlanet', merchant_id: '46059', search_price: '299.99', in_stock: '1' }, 'mpn');
  for (const s of ['HS507C X3', 'HS507CX3GD', '0810047074571', 'search_price=299.99', 'in_stock=1', 'opticsplanet.com/x.html', 'matched on: mpn']) {
    assert.ok(h.includes(s), s);
  }
});
