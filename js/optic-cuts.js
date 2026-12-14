// js/optic-cuts.js — a slide variant's optic cuts, and how every page names
// them (2026-12-14, the several-cuts-per-variant PR).
//
// ONE copy. The browser loads it as a plain script (window.OpticCuts): the
// admin form, the parts catalog's detail panel, the Armory and the /l/ page.
// The server evaluates this same file (netlify/functions/_optic-cuts.mjs,
// shipped by included_files) for the product page — the js/slide-fit.js
// shape, so a slide page, an optic page, the catalog and the Armory cannot
// word a cut differently.
//
// A variant's cuts are variant_optic_cuts rows (first by position is the
// primary, mirrored in product_variants.optic_cut). Before that table
// exists, or when its read fails, a variant's cuts are [optic_cut] — exactly
// what every reader saw before.
//
// Plain script: `(function (global) { … })(window)`; it touches nothing but
// the global it is handed.
(function (global) {
  'use strict';

  // variant_optic_cuts rows -> { variant_id: [cut, …] } in position order.
  function indexRows(rows) {
    var by = {};
    (rows || []).slice().sort(function (a, b) {
      return (a.position || 1) - (b.position || 1) || String(a.optic_cut).localeCompare(String(b.optic_cut));
    }).forEach(function (r) {
      if (!r || !r.variant_id || !r.optic_cut) return;
      (by[r.variant_id] = by[r.variant_id] || []).push(String(r.optic_cut));
    });
    return by;
  }

  // A variant's cuts: its set when one was read (index from indexRows, or
  // the variant's own optic_cuts array), else its one optic_cut, else none.
  function cutsOf(variant, index) {
    if (!variant) return [];
    var set = (index && index[variant.id]) || variant.optic_cuts;
    if (Array.isArray(set) && set.length) return set.slice();
    return variant.optic_cut ? [String(variant.optic_cut)] : [];
  }

  // optic_cuts rows -> { cut: display_name }.
  function vocab(rows) {
    var out = {};
    (rows || []).forEach(function (r) { if (r && r.optic_cut) out[r.optic_cut] = r.display_name || r.optic_cut; });
    return out;
  }

  // The name a reader sees. 'none' reads "No optic cut", the wording the gun
  // hubs and fit guides already use.
  function label(cut, names) {
    if (!cut) return '';
    if (cut === 'none') return 'No optic cut';
    return (names && names[cut]) || cut;
  }
  // The admin form's label: "RMR (rmr)" — display name with the stored value.
  function adminLabel(cut, names) {
    var n = (names && names[cut]) || cut;
    return n === cut ? cut : n + ' (' + cut + ')';
  }
  // "RMR cut", but never "SIG PRO cut (P320) cut".
  function cutPhrase(cut, names) {
    var n = label(cut, names);
    if (cut === 'none') return n;
    return /\bcut\b/i.test(n) ? n : n + ' cut';
  }
  // "RMR, DeltaPoint Pro" (the order given: the primary first).
  function listLabel(cuts, names) {
    return (cuts || []).map(function (c) { return label(c, names); }).join(', ');
  }

  // v_optic_slide_variant_fit rows -> per cut, per product: 'direct' beats
  // 'plate'. key picks which side is the product ('optic_product_id' on a
  // slide page, 'slide_product_id' on an optic page). Cuts keep the order
  // given in cutOrder (the slide's own order), then any others A–Z.
  function groupFits(rows, key, cutOrder) {
    var by = {};
    (rows || []).forEach(function (r) {
      var cut = r.optic_cut, id = r[key];
      if (!cut || !id) return;
      var g = by[cut] = by[cut] || {};
      var how = r.mount_method === 'direct' && r.uses_optic_adapter !== true ? 'direct' : 'plate';
      if (g[id] !== 'direct') g[id] = how;
    });
    var order = (cutOrder || []).filter(function (c) { return by[c]; });
    Object.keys(by).sort().forEach(function (c) { if (order.indexOf(c) === -1) order.push(c); });
    return order.map(function (c) {
      return { cut: c, items: Object.keys(by[c]).map(function (id) { return { id: id, how: by[c][id] }; }) };
    });
  }
  function howLabel(how) { return how === 'direct' ? 'Direct mount' : 'With adapter plate'; }

  global.OpticCuts = {
    indexRows: indexRows, cutsOf: cutsOf, vocab: vocab, label: label, adminLabel: adminLabel,
    cutPhrase: cutPhrase, listLabel: listLabel, groupFits: groupFits, howLabel: howLabel,
  };
})(typeof window !== 'undefined' ? window : globalThis);
