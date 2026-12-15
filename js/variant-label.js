// variant-label — the one source of truth for a variant's display label on
// the browser side. Used by the buy row, the part picker and the build page.
// ─────────────────────────────────────────────────────────────────────────
// netlify/functions/_variant-label.mjs holds a mirror of this. Duplicated on
// purpose, for the same reason js/build-url.js ↔ _build-url.mjs and
// js/category-map.js ↔ _category-meta.mjs are: the functions are ESM on
// Netlify, the pages load plain <script> globals with no module loader.
// A shared import would mean introducing `type="module"` on pages that have
// never had one — a change to how this site loads scripts, which is not
// something a label formula should drag in behind it.
//
// KEEP THE TWO IN SYNC. scripts/variant-label.test.mjs runs both over the
// same inputs and fails the deploy if they disagree on any of them.
//
// WHAT THIS REPLACED, and why the old shape was wrong.
// Three copies — here, product-page.mjs and gunforma-build-detail.html —
// each carried a *differential* formula: show only the axes on which a
// product's listings disagreed. Two problems, both live when this was
// written:
//
//   1. The copies had drifted. `finish` was an axis in product-page.mjs and
//      in neither of the other two, so True Precision P365-FUSE read
//      "Black / DLC" at /parts/slides/true-precision-p365-fuse and "Black"
//      twice — $375.25 and $318.99, indistinguishable — in the catalog buy
//      row and on every build page. Same listing, same day, two answers.
//   2. A differential label is unstable by design: its meaning changes when
//      a SIBLING variant is added or retired. Survivable in a table someone
//      is comparing rows in; wrong for a build page, where the label names
//      the one part a person owns and is written into parts_snapshot.
//
// So the formula is absolute. The same variant always produces the same
// label, whatever its siblings do:
//
//   variant_label, verbatim, when non-empty   (hand-set override)
//   else  color + " / " + finish
//   else  whichever of the two is present
//   else  "" — the caller decides what an unlabelled variant reads as
//
// No "Standard" fallback: it said nothing and read as a product tier. The
// "Stainless Steel / —" placeholder went with it.
//
// Worked examples, all real rows:
//   {color:'Black',  finish:'DLC'}        -> "Black / DLC"
//   {color:'FDE',    finish:'Cerakote'}   -> "FDE / Cerakote"
//   {color:'Satin Stainless Steel'}       -> "Satin Stainless Steel"
//   {color:'Black'}                       -> "Black"
//   {variant_label:'2 MOA Red Dot', …}    -> "2 MOA Red Dot"
//
// THE FINISH IS OMITTED WHEN IT SAYS NOTHING NEW. Norsso ships
// {color:'Satin Stainless Steel', finish:'Satin'}, which read as
// "Satin Stainless Steel / Satin" — the reader is told "Satin" twice and the
// second one adds no information. So a finish whose every word already
// appears in the colour is dropped.
//
// WORD-LEVEL, AND EVERY WORD, both deliberately:
//   - Word-level, not substring: a substring test would eat the "Tin" in
//     "Nitride" and turn {color:'Nitride', finish:'TiN'} into "Nitride",
//     losing a real second axis.
//   - EVERY word, not any word: {color:'Black/Cherry', finish:'Cherry
//     Anodized'} shares "Cherry" but still carries "Anodized", and dropping
//     the whole finish would lose it. A partial overlap keeps both halves and
//     reads slightly redundantly, which is the safe direction to be wrong in.
//
// This subsumes the old rule, which only collapsed an exact case-insensitive
// match ("Satin" / "Satin"). That case is now just the one where the finish
// has exactly one word and the colour is it.
(function (global) {
  function clean(s) { return typeof s === 'string' ? s.trim() : ''; }

  // Lowercased word list. Splitting on non-alphanumerics is what makes
  // "Black/Cherry" two words rather than one, so a two-tone colour is
  // compared a word at a time like any other.
  function words(s) {
    return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  }

  // Does `finish` tell the reader anything `color` has not already said?
  function finishAddsNothing(color, finish) {
    var fw = words(finish);
    // A finish with no words at all — "—", "-", "/" are all real rows — has
    // nothing to add by definition. Without this it would fall through as a
    // vacuous subset anyway; stating it makes the intent legible.
    if (!fw.length) return true;
    var cw = words(color);
    for (var i = 0; i < fw.length; i++) {
      if (cw.indexOf(fw[i]) === -1) return false;
    }
    return true;
  }

  global.variantLabel = function (v) {
    if (!v) return '';
    var override = clean(v.variant_label);
    if (override) return override;

    var color  = clean(v.color);
    var finish = clean(v.finish);

    if (color && finish) {
      if (finishAddsNothing(color, finish)) return color;
      return color + ' / ' + finish;
    }
    return color || finish || '';
  };

  // variantSpecs — the variant's spec columns, as one quiet line.
  //
  // ADDITIVE to variantLabel, never part of it. The label is colour and
  // finish; these are what tells two variants with the SAME label apart —
  // the Holosun 407C X3 has three "Black · Anodized" variants that differ
  // only in dot colour. Category-agnostic on purpose: it shows whichever
  // columns are populated, so optics come out as "2 MOA · Red dot" and
  // lights as "CR123A · Swappable keys (1913 + Glock)" with no branch on
  // category. A part with none of them gets '' and the caller renders
  // nothing.
  //
  // Fixed order: reticle, reticle_color, battery_type, mount_system.
  // reticle_color is a bare colour in the data ("Red", "Green", "Gold") and
  // would read as the part's colour beside a colour label, so it says what
  // it is the colour of. A value that already says "dot" or "reticle" is
  // left alone rather than doubled.
  //
  // Values are shown verbatim otherwise — a typo in the data is a typo on
  // the page, and the fix belongs in the data.
  var SPEC_KEYS = ['reticle', 'reticle_color', 'battery_type', 'mount_system'];
  function specPart(key, value) {
    if (key === 'reticle_color' && !/\b(dot|reticle)\b/i.test(value)) return value + ' dot';
    return value;
  }
  global.variantSpecs = function (v) {
    if (!v) return '';
    var out = [];
    for (var i = 0; i < SPEC_KEYS.length; i++) {
      var val = clean(v[SPEC_KEYS[i]]);
      if (val) out.push(specPart(SPEC_KEYS[i], val));
    }
    return out.join(' · ');
  };

  // variantOptionLabels — labels for a product's options when they are shown
  // SIDE BY SIDE, as a list someone is choosing from.
  //
  // Optics only. Every optic option reads "Black · Anodized" in the data, so a
  // Holosun 507C X3's three rows (Red, Green and Gold MRS) were
  // indistinguishable on the page. The rule: drop what every option shares,
  // lead with what differs.
  //   - body (colour, plus finish when finish differs) shown only if the
  //     options disagree on colour or finish
  //   - reticle unit ("Red MRS", "Green 3 MOA") shown if they disagree on
  //     reticle OR dot colour — shown whole, so it always reads as one fact
  // This is DIFFERENTIAL, which variantLabel's header warns against for a
  // build page — so it is used only where options sit in one list (catalog
  // panel, buy rows, product page). Build pages and parts_snapshot keep the
  // absolute variantLabel.
  // Returns one label per input, same order. Any other category, a single
  // option, an empty result or two options that come out identical all fall
  // back to variantLabel, so a row is never blank or ambiguous.
  function distinctCount(list, key) {
    var seen = {}, n = 0;
    for (var i = 0; i < list.length; i++) {
      var k = clean(list[i] && list[i][key]).toLowerCase();
      if (!seen[k]) { seen[k] = 1; n++; }
    }
    return n;
  }
  global.variantOptionLabels = function (variants, category) {
    var list = variants || [];
    var absolute = list.map(function (v) { return global.variantLabel(v); });
    if (category !== 'optic' || list.length < 2) return absolute;
    var bodyVaries = distinctCount(list, 'color') > 1 || distinctCount(list, 'finish') > 1;
    var finishVaries = distinctCount(list, 'finish') > 1;
    var dotVaries = distinctCount(list, 'reticle') > 1 || distinctCount(list, 'reticle_color') > 1;
    if (!bodyVaries && !dotVaries) return absolute;
    var out = list.map(function (v, i) {
      var parts = [];
      if (bodyVaries) {
        var color = clean(v.color), finish = clean(v.finish);
        var body = (finishVaries && finish && !(color && finishAddsNothing(color, finish)))
          ? [color, finish].filter(Boolean).join(' · ') : color;
        if (body) parts.push(body);
      }
      if (dotVaries) {
        var dot = [clean(v.reticle_color), clean(v.reticle)].filter(Boolean).join(' ');
        if (dot) parts.push(dot);
      }
      return parts.join(' · ') || absolute[i];
    });
    var seenLabels = {};
    for (var j = 0; j < out.length; j++) {
      if (seenLabels[out[j]]) return absolute;
      seenLabels[out[j]] = 1;
    }
    return out;
  };

  // What a row reads as when variantLabel() returns ''. Separate from the
  // formula so a caller that would rather render nothing can tell the two
  // apart, instead of every caller inventing its own placeholder.
  global.variantLabelOr = function (v, fallback) {
    return global.variantLabel(v) || (fallback || '');
  };
})(window);
