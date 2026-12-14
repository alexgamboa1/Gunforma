// js/live-variant.js — what a SAVED part shows for its option: the live
// variant when it is still active, the saved copy when it is not.
//
// A build, a Gunforma guide and an Armory build each store a copy of the
// option they picked in parts_snapshot (variantLabel, variantColor,
// variantFinish, imageUrl, and on guides msrp) beside its variantId. Since
// update_variant() (#330) an admin can change a variant after it was saved,
// so the copy goes stale. The rule, in one place:
//
//   - the snapshot names a variantId that resolves to an ACTIVE variant
//     (in `liveById`, retired_at null) → label, colour, finish, specs,
//     photo and MSRP come from the live row. A live row with no MSRP or no
//     photo has none: the saved number or photo is never a stand-in for
//     what the live row says.
//   - the variant is retired, deleted, not read, or the part never named
//     one → the saved copy, so a build never goes blank. The label is
//     recomputed from the saved colour/finish through variantLabel(), which
//     returns a saved hand-typed label verbatim.
//
// Readers never write: the snapshot itself is left exactly as saved (the
// whitelists in check-snapshot-fields.mjs are untouched).
//
// ONE copy. The browser pages load this file (gunforma-build-detail.html,
// build-templates.html, gunforma-armory.html, /l/ via js/armory-share.js);
// netlify/functions/_live-variant.mjs evaluates this same file for
// build-og.mjs — the _optic-cuts.mjs shape, so the server-rendered /b/ page
// and the page's own hydration cannot disagree. It touches only the
// `global` it is handed, and reads global.variantLabel / variantSpecs at
// call time (js/variant-label.js in the browser, _variant-label.mjs on the
// server). scripts/live-variant.test.mjs pins it.
(function (global) {
  function num(x) {
    if (x == null || x === '') return null;
    var n = Number(x);
    return isFinite(n) ? n : null;
  }
  function text(x) { return x == null ? '' : String(x); }

  function liveRow(part, liveById) {
    if (!part || !part.variantId || !liveById) return null;
    var v = liveById[part.variantId];
    // Callers read active rows only (retired_at=is.null); the check here
    // keeps a map that holds a retired row from reviving it.
    return v && !v.retired_at ? v : null;
  }

  function resolve(part, liveById) {
    var p = part || {};
    var label = global.variantLabel || function () { return ''; };
    var specs = global.variantSpecs || function () { return ''; };
    var v = liveRow(p, liveById);
    if (v) {
      return {
        live: true,
        id: v.id,
        label: label(v) || '',
        color: v.color || null,
        finish: v.finish || null,
        specs: specs(v) || '',
        imageUrl: v.primary_image_url || null,
        msrp: num(v.msrp),
      };
    }
    return {
      live: false,
      id: p.variantId || null,
      label: label({ variant_label: p.variantLabel, color: p.variantColor, finish: p.variantFinish }) || '',
      color: p.variantColor || null,
      finish: p.variantFinish || null,
      specs: text(p.variantSpecs),
      imageUrl: p.imageUrl || null,
      msrp: num(p.msrp),
    };
  }

  // The variantIds a list of saved parts names, uuids only — what a reader
  // asks the database for. The regex keeps snapshot content out of a URL.
  var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function variantIds(parts) {
    var seen = {}, out = [];
    (Array.isArray(parts) ? parts : []).forEach(function (p) {
      var id = p && p.variantId;
      if (typeof id === 'string' && UUID.test(id) && !seen[id]) { seen[id] = 1; out.push(id); }
    });
    return out;
  }

  global.LiveVariant = { resolve: resolve, variantIds: variantIds };
})(typeof window !== 'undefined' ? window : globalThis);
