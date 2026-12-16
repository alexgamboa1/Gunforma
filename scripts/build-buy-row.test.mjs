// The build page's buy row follows the option the build runs (Alex,
// 2026-12-15) — the rule the catalog panel's picked option follows
// (js/affiliate.js selectedHeroHtml, pinned in option-price.test.mjs):
//
//   1. the saved option has its own listing(s): Buy goes to the cheapest
//      fresh one, with that listing's price ("Check price" when stale);
//   2. it has none: Buy goes to the part's own store (/go/part/<id>) with
//      the option's MSRP, and no line explaining why;
//   3. never another option's price or link;
//   a part saved with no option: the product's range, as before.
//
// Before this, a listing-less option showed its MSRP beside a sibling's
// "from $X at OpticsPlanet" and sent Buy to the sibling's listing.
//
// Runs the page's own renderAffiliateRow / otherOptionsHtml / helpers,
// lifted out of gunforma-build-detail.html, over a stub catalog.
// Run: node --test scripts/build-buy-row.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(ROOT, f), 'utf8');
const page = read('gunforma-build-detail.html');

// A top-level `function name(` to its closing brace at column 0.
function lift(name) {
  const m = page.match(new RegExp('\\nfunction ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}'));
  assert.ok(m, 'gunforma-build-detail.html has no function ' + name);
  return m[0];
}

const win = {};
for (const f of ['js/variant-label.js', 'js/option-price.js']) new Function('window', read(f))(win);
win.variantSpecs = () => '';
win.variantMediaHtml = () => '<span class="variant-media"></span>';
win.MAKER_REL = 'noopener nofollow';

const src = ['escH', 'clickablePhoto', 'listingsForVariant', 'makerBtnHtml', 'renderAffiliateRow', 'otherOptionsHtml'].map(lift).join('\n');
const ctx = new Function('window', 'AFFILIATE_BY_PRODUCT_ID', 'VARIANTS_BY_PRODUCT_ID', 'MAKER_BY_PRODUCT_ID',
  src + '\nreturn { renderAffiliateRow };');

const P = 'prod-1';
const row = (variantId, price, partnerName, extra) => ({
  variantId, price, stale: false, in_stock: true, partnerName, goUrl: '/go/' + variantId + '-' + price, ...extra,
});
// Sorted the way loadAffiliates sorts: fresh-and-priced first, then cheapest.
const listings = [
  row('v-red', 299.99, 'OpticsPlanet'),
  row('v-gold', 309.99, 'OpticsPlanet'),
  row('v-green', 329.99, 'OpticsPlanet'),
  row('v-gray', 289.99, 'Brownells', { stale: true }),
];
const AFF = { [P]: { hero: listings[0], listings, minPrice: 299.99, maxPrice: 329.99, anyInStock: true } };
const VARIANTS = { [P]: [
  { id: 'v-red', msrp: 353, is_default: true, color: 'Black' },
  { id: 'v-gold', msrp: 435, color: 'Black' },
  { id: 'v-green', msrp: 388, color: 'Black' },
  { id: 'v-gray', msrp: 360, color: 'Gray' },
  { id: 'v-odg', msrp: 399, color: 'ODG' },
] };
const MAKER = { [P]: { label: 'Buy from Holosun', host: 'holosun.com', ownStore: true } };
const { renderAffiliateRow } = ctx(win, AFF, VARIANTS, MAKER);
const part = { refId: P };
const main = (html) => html.split('<details')[0];
const href = (html) => (main(html).match(/class="part-affiliate-btn" href="([^"]*)"/) || [])[1] || null;

test('saved option with its own listing: that listing\'s price and Buy', () => {
  const html = renderAffiliateRow(part, { id: 'v-gold', msrp: 435 });
  assert.match(main(html), /\$309\.99/);
  assert.equal(href(html), '/go/v-gold-309.99');
  assert.doesNotMatch(main(html), /299\.99|329\.99|From|MSRP/, 'no other option, no range, no MSRP');
  assert.match(html, /See all 5 colors/, 'every option is still listed');
});

test('saved option whose own listing is stale: "Check price", its own link — never MSRP or a sibling', () => {
  const html = renderAffiliateRow(part, { id: 'v-gray', msrp: 360 });
  assert.match(main(html), /Check price/);
  assert.equal(href(html), '/go/v-gray-289.99');
  assert.doesNotMatch(main(html), /\$/);
});

test('saved option with NO listing: its MSRP and the maker link, no explanation, no sibling', () => {
  const html = renderAffiliateRow(part, { id: 'v-odg', msrp: 399 });
  assert.match(main(html), /\$399\.00<\/span><span class="part-affiliate-msrp-tag">MSRP/);
  assert.equal(href(html), '/go/part/' + P);
  assert.match(main(html), /rel="noopener nofollow"/, 'a maker link is not sponsored');
  assert.doesNotMatch(main(html), /299\.99|309\.99|329\.99|\/go\/v-|OpticsPlanet|partner|retailer|from \$/i);
  assert.match(html, /See all 5 colors/);
  // No maker url: the MSRP alone, no button.
  const bare = ctx(win, AFF, VARIANTS, { [P]: null }).renderAffiliateRow(part, { id: 'v-odg', msrp: 399 });
  assert.equal(href(bare), null);
  assert.doesNotMatch(main(bare), /\/go\//);
  assert.match(main(bare), /\$399\.00/);
});

test('a part saved with no option: the product range and its cheapest listing, as before', () => {
  const html = renderAffiliateRow(part, null);
  assert.match(main(html), /From \$299\.99<\/span><span class="part-affiliate-range">up to \$329\.99/);
  assert.equal(href(html), '/go/v-red-299.99');
});
