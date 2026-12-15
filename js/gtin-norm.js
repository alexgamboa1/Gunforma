// js/gtin-norm.js — the browser copy of the nightly price sync's GTIN rule.
//
// THE rule is gtinNorm() in scripts/refresh-affiliate-prices.mjs: take the
// first whitespace-separated token, strip non-digits, strip leading zeros.
// It is what the sync compares a stored op_gtin against the feed with, so a
// barcode the Edit part page suggests must be written in exactly that shape.
//
// Not imported from the sync on purpose: the sync's module loading has
// killed the nightly refresh twice (see refresh-affiliate-prices.yml), and
// it imports csv-parse, which no page has. scripts/gtin-norm-browser.test.mjs
// lifts the sync's own function text and holds the body below to it
// character for character, on every deploy. Edit the sync's, then this.
(function (g) {
  function gtinNorm(val) {
    if (val == null) return null;
    const first = String(val).trim().split(/\s+/)[0];
    const digits = first.replace(/[^0-9]/g, '').replace(/^0+/, '');
    return digits || null;
  }
  g.gtinNorm = gtinNorm;
})(typeof window !== 'undefined' ? window : globalThis);
