#!/usr/bin/env node
// feed-lookup.mjs — search the Awin product feed for MPNs, SKUs, barcodes or
// words, to find a retailer listing for an option we have not linked yet.
//
// Run by .github/workflows/feed-lookup.yml (workflow_dispatch only).
// READ-ONLY: no database, no write anywhere, no file saved. It prints.
//
//   AWIN_FEED_URL_V2   the combined Create-a-Feed URL the nightly sync reads
//                      (OpticsPlanet 46059 + Olight 90861 today). The API key
//                      is in its PATH — the URL is never printed, and nor is
//                      any part of it but the names of its filter segments.
//   TERMS              comma-separated terms.
//
// A term matches a row when, case-insensitively:
//   - a part number (mpn, model_number, merchant_product_id) contains it,
//     compared with every non-alphanumeric character removed (OP respells
//     Holosun MPNs without hyphens); or
//   - it IS a barcode (ean, upc, product_GTIN), whole, leading zeros and
//     Olight's trailing suffix ignored — never a piece of one; or
//   - the product name contains it as typed; or
//   - for a term of several words, the product name contains every word.
// Each hit says which rule it came from.
//
// The matching and the URL report are pure functions, exported for
// scripts/feed-lookup.test.mjs (run on every deploy). csv-parse is imported
// only inside main(), because the site build does not install it.

import { createGunzip } from 'node:zlib';
import { Readable }     from 'node:stream';
import { pathToFileURL } from 'node:url';

// Part numbers match as a substring ("MAG-365-9-12-COY" finds
// "MAG-365-9-12-COY-12RD"). Barcodes match only WHOLE: a digit run inside
// someone else's barcode identifies nothing (the first live run found
// "200988" inside four unrelated GTINs).
export const PART_NO_FIELDS = ['mpn', 'model_number', 'merchant_product_id'];
export const GTIN_FIELDS = ['ean', 'upc', 'product_GTIN'];
export const ID_FIELDS = [...PART_NO_FIELDS, ...GTIN_FIELDS];

// The sync's gtinNorm(): first whitespace token (Olight ships
// "<EAN-13> <digits>"), digits only, leading zeros dropped.
export const gtinNorm = s => (String(s ?? '').trim().split(/\s+/)[0] || '').replace(/\D/g, '').replace(/^0+/, '');
export const MAX_HITS_PER_TERM = 40;

const alnum = s => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const loose = s => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();

export function parseTerms(raw) {
  const seen = new Set();
  const out = [];
  for (const t of String(raw ?? '').split(',')) {
    const term = t.replace(/\s+/g, ' ').trim();
    if (!term || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    out.push(term);
  }
  return out;
}

// Why a row matches a term, or null. Identifiers first: they are the claim
// that the row IS that part; a name match is only a lead.
export function matchReason(row, term) {
  const tId = alnum(term);
  if (tId.length >= 3) {
    for (const f of PART_NO_FIELDS) {
      if (row[f] && alnum(row[f]).includes(tId)) return `${f}`;
    }
  }
  const tGtin = /^[\d\s-]+$/.test(String(term)) ? gtinNorm(term) : '';
  if (tGtin.length >= 8) {
    for (const f of GTIN_FIELDS) {
      if (row[f] && gtinNorm(row[f]) === tGtin) return `${f}`;
    }
  }
  const name = loose(row.product_name);
  const t = loose(term);
  if (!name || !t) return null;
  if (name.includes(t)) return 'product_name';
  const words = t.split(' ');
  if (words.length > 1 && words.every(w => name.includes(w))) return 'product_name (all words)';
  return null;
}

// What the Create-a-Feed URL itself says about filtering — segment NAMES and
// value COUNTS only, never a value (the apikey segment is skipped outright).
// Awin's download URL is /datafeed/download/apikey/<key>/<name>/<value>/…;
// fid is the feed (merchant) list, cid a category filter, bid a brand filter.
export function describeFeedUrl(url) {
  let u;
  try { u = new URL(url); } catch { return { ok: false, note: 'feed URL did not parse (not shown)' }; }
  const parts = u.pathname.split('/').filter(Boolean);
  const i = parts.indexOf('download');
  const seg = {};
  for (let k = i + 1; k + 1 < parts.length; k += 2) seg[parts[k].toLowerCase()] = parts[k + 1];
  delete seg.apikey;
  const count = v => decodeURIComponent(v).split(',').filter(Boolean).length;
  const filters = [];
  if (seg.fid) filters.push(`feeds (fid): ${count(seg.fid)}`);
  for (const [k, label] of [['cid', 'categories (cid)'], ['bid', 'brands (bid)'], ['mid', 'merchants (mid)']]) {
    if (seg[k]) filters.push(`${label}: ${count(seg[k])} — FILTERED`);
  }
  const other = Object.keys(seg).filter(k => !['fid', 'cid', 'bid', 'mid'].includes(k));
  return {
    ok: true,
    filtered: ['cid', 'bid', 'mid'].some(k => seg[k]),
    filters,
    otherSegments: other,
    query: [...u.searchParams.keys()],
  };
}

export const PRICE_COLS = ['search_price', 'store_price', 'display_price', 'rrp_price'];
export const STOCK_COLS = ['in_stock', 'stock_status', 'stock_quantity', 'is_for_sale'];

export function formatHit(row, reason) {
  const pick = cols => cols.filter(c => row[c] != null && row[c] !== '').map(c => `${c}=${row[c]}`).join('  ') || '—';
  const gtin = row.ean || row.upc || row.product_GTIN || '—';
  return [
    `  ${row.product_name || '(no name)'}`,
    `      merchant:   ${row.merchant_name || '?'} (${row.merchant_id || '?'})   brand: ${row.brand_name || '—'}`,
    `      mpn:        ${row.mpn || row.model_number || '—'}   merchant_product_id: ${row.merchant_product_id || '—'}   gtin: ${gtin}`,
    `      price:      ${pick(PRICE_COLS)}`,
    `      stock:      ${pick(STOCK_COLS)}`,
    `      link:       ${row.merchant_deep_link || '—'}`,
    `      matched on: ${reason}`,
  ].join('\n');
}

async function main() {
  const url = process.env.AWIN_FEED_URL_V2 || '';
  const terms = parseTerms(process.env.TERMS);
  if (!url)          { console.error('AWIN_FEED_URL_V2 is not set'); process.exit(1); }
  if (!terms.length) { console.error('No terms given'); process.exit(1); }

  const { parse } = await import('csv-parse');   // installed by scripts/ npm ci in the workflow
  const scrub = s => String(s).split(url).join('[feed URL]');

  const d = describeFeedUrl(url);
  console.log('── Feed URL (values never shown) ──');
  if (!d.ok) console.log(`  ${d.note}`);
  else {
    console.log(`  ${d.filters.join('\n  ') || 'no fid/cid/bid/mid segment'}`);
    console.log(`  other path segments: ${d.otherSegments.join(', ') || 'none'}`);
    if (d.query.length) console.log(`  query parameters: ${d.query.join(', ')}`);
    console.log(d.filtered
      ? '  The URL FILTERS the feed (categories / brands / merchants above): "not in the feed" may not mean "not sold".'
      : '  No category, brand or merchant filter in the URL. Each merchant\'s file is still only what that merchant puts in its Awin feed, which can be less than its website.');
  }
  console.log(`\n── Terms (${terms.length}) ──\n  ${terms.join('\n  ')}`);

  let res;
  try { res = await fetch(url, { signal: AbortSignal.timeout(120_000) }); }
  catch (e) { console.error(`feed fetch failed: ${scrub(e.message)}`); process.exit(1); }
  if (!res.ok || !res.body) { console.error(`feed responded ${res.status}`); process.exit(1); }

  const parser = parse({ columns: true, skip_empty_lines: true, relax_column_count: true, bom: true, trim: true });
  const body = Readable.fromWeb(res.body);
  const gz = createGunzip();
  body.on('error', e => parser.destroy(e));
  gz.on('error', e => parser.destroy(e));
  body.pipe(gz).pipe(parser);

  const hits = new Map(terms.map(t => [t, []]));
  const perMerchant = new Map();
  let total = 0, columns = null;
  for await (const row of parser) {
    total++;
    if (!columns) columns = Object.keys(row);
    const m = `${row.merchant_name || '?'} (${row.merchant_id || '?'})`;
    const pm = perMerchant.get(m) || { rows: 0, brands: new Set() };
    pm.rows++; if (row.brand_name) pm.brands.add(row.brand_name.toLowerCase());
    perMerchant.set(m, pm);
    for (const t of terms) {
      const why = matchReason(row, t);
      if (why) hits.get(t).push(formatHit(row, why));
    }
  }

  console.log(`\n── Feed contents ──\n  ${total} rows`);
  for (const [m, pm] of perMerchant) console.log(`  ${m}: ${pm.rows} rows, ${pm.brands.size} brands`);
  console.log(`  columns: ${(columns || []).join(', ')}`);

  let found = 0;
  for (const [t, list] of hits) {
    console.log(`\n══ ${t} — ${list.length ? `${list.length} row${list.length === 1 ? '' : 's'}` : 'NOT IN THE FEED'} ══`);
    if (list.length) found++;
    for (const h of list.slice(0, MAX_HITS_PER_TERM)) console.log(h);
    if (list.length > MAX_HITS_PER_TERM) console.log(`  … ${list.length - MAX_HITS_PER_TERM} more not shown; use a narrower term`);
  }
  console.log(`\n── ${found} of ${terms.length} terms found ──`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch(e => { console.error(String(e && e.message || e).split(process.env.AWIN_FEED_URL_V2 || '\u0000').join('[feed URL]')); process.exit(1); });
}
