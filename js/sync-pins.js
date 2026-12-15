// Which identifier each retailer's nightly price sync can pin a link by —
// the ONE copy. Read by gunforma-admin-part.html (Edit part → Retailers:
// asterisks, help, suggestions, the Check's warning) and
// gunforma-admin-data.html (Needs data: one card per pin). Neither page
// keeps a list of its own.
//
// scripts/refresh-affiliate-prices.mjs runs the same six-tier match for
// every merchant, but what a merchant's FEED carries decides which tier can
// ever fire (measured 2026-12-15, live links):
//   - OpticsPlanet's rows carry an MPN; 459 of its 498 links are re-found
//     nightly by the stored MPN. The barcode tells two listings that share
//     an MPN apart (an item and a bundle of it).
//   - Olight's rows carry NO MPN, and their page URLs differ from ours, so
//     only the barcode can pin one: 18 of its 24 links match by stored
//     barcode, and none has an MPN.
//
// Keyed by partners.slug, because partners.awin_merchant_id is not readable
// from the browser. merchantId and host are the sync's own PARTNER_CONFIG
// keys; scripts/sync-pins.test.mjs fails when the sync gains or loses a
// merchant this file does not declare, or the two disagree. The non-Awin
// "optics-planet" row is never synced and is deliberately absent.
//
// A plain <script> global (window.SyncPins), like js/gtin-norm.js.
(function (g) {
  const PARTNERS = {
    'awin-optics-planet': {
      merchantId: '46059', host: 'opticsplanet.com', name: 'OpticsPlanet',
      pin: 'op_mpn',                     // the field the sync cannot work without
      starred: ['op_mpn', 'op_gtin'],    // asterisks on the form
      suggest: ['op_mpn', 'op_gtin'],    // filled from the option's SKU / UPC on an add
      help: {
        op_mpn: 'OpticsPlanet\'s nightly price sync matches on this. Without it this listing will usually never show a price. It is on the OpticsPlanet product page, not always on the maker\'s site.',
        op_gtin: 'Tells two OpticsPlanet listings apart when they share a part number. Add it if you have it.',
        op_merchant_product_id: 'Optional. When two OpticsPlanet listings share a part number and barcode (an item and a bundle of it), the price sync picks the one with this number. The sync fills it on its first match.',
      },
      warn: 'No manufacturer part number (MPN). OpticsPlanet\'s nightly price sync matches on it, so this listing will probably not get a price. It is on the OpticsPlanet product page.',
      // a lighter note when the pin is there but this one is not
      note: { field: 'op_gtin', text: 'No barcode (UPC / GTIN). If another OpticsPlanet listing shares this part number, the price sync will refuse to guess between them and this listing gets no price.' },
    },
    'awin-olight': {
      merchantId: '90861', host: 'olight.com', name: 'Olight',
      pin: 'op_gtin',
      starred: ['op_gtin'],
      suggest: ['op_gtin'],
      help: {
        op_gtin: 'Olight\'s feed carries no part number, so the barcode is the only way the nightly price sync can match this listing.',
      },
      warn: 'No barcode (UPC / GTIN). Olight\'s feed carries no part number, so the barcode is the only way the nightly price sync can match this listing; without it this listing will probably not get a price.',
      note: null,
    },
  };
  // What each pin is called, for Needs data's card titles.
  const PIN_NOUN = { op_mpn: 'part number', op_gtin: 'barcode' };
  function forPartner(slug) { return Object.prototype.hasOwnProperty.call(PARTNERS, String(slug || '')) ? PARTNERS[slug] : null; }
  // Every pin some retailer needs, in a fixed order, with its retailers.
  function pins() {
    return ['op_mpn', 'op_gtin'].map(function (pin) {
      const slugs = Object.keys(PARTNERS).filter(function (s) { return PARTNERS[s].pin === pin; });
      return { pin: pin, noun: PIN_NOUN[pin], slugs: slugs, names: slugs.map(function (s) { return PARTNERS[s].name; }) };
    }).filter(function (x) { return x.slugs.length; });
  }
  g.SyncPins = { PARTNERS: PARTNERS, PIN_NOUN: PIN_NOUN, forPartner: forPartner, pins: pins };
})(typeof window !== 'undefined' ? window : globalThis);
