// armory-fit — ONE fit verdict per (category, part, build) for the Armory's
// build list and part pages, and for the product page's "Fits your build"
// line (PR 2 of the 2026-11-10 Armory design). Shared so the two surfaces
// can never disagree about the same pairing.
// ─────────────────────────────────────────────────────────────────────────
// This module judges; it never hides. Every verdict is
//   { key, label, color, selectable, reason, ok }
// with key one of:
//   flush        a confirmed fit (green)
//   extended     fits, sits longer than the grip (neutral; magazines use it
//                for "Extends below grip" / "Fits with included baseplate")
//   needs_comp   selectable, but Save is held until a comp resolves it
//   wont_fit     shown disabled with the reason — never hidden silently
//   unconfirmed  the data cannot back a verdict; never a guess
//   na           no fit data exists for the category: no tag at all
// Slide-on-grip verdicts COME FROM window.SlideFit (the 2026-10-29 tier
// rule) and keep its richer keys (comp_flush, extended, …) — this module
// adds no second copy of that rule, it only routes to it. Everything else
// here is the PARTS_BUILDER_COMPATIBILITY_LOGIC rules plus the 2026-11-10
// Armory design's new checks (magazines, magwells on stock grips, recoil
// springs, optics on stock slides), each over anon-readable tables.
//
// "Never show a Fits tag the data can't back": a missing spec row, a maker
// who is silent, an aftermarket slide with no optic cut — each is
// 'unconfirmed' (or na), with the reason in words.
//
// Pure functions over a BUILD CONTEXT object; no globals, no fetches, so
// node:vm can pin every verdict (scripts/armory-fit.test.mjs) and the
// product page can feed it rows it fetched itself. The context:
//
//   ctx = {
//     tierMode:  true on the P365 once the fit-tier columns exist (the
//                caller's tierMode() — P320 and a pre-migration database
//                stay on the old behaviour and most verdicts read na),
//     gun:       the guns row or null — slug, housing_class, barrel_length_in,
//                slide_length_in, integrated_comp, grip_fit_tier,
//                slide_fit_tier, slide_comp_style (numbers as PostgREST
//                returns them: strings; compare with Number()),
//     fcu:       true for "Just the FCU" — nothing is stock,
//     slide:     slideRef (below) for the EFFECTIVE slide: the picked one,
//                else the stock slide, else null,
//     grip:      { fitRow: {fit_tier}, product } for the picked grip, or null,
//     gripHC:    gripHousingClass() below — the magazine question's subject,
//     stockGripProduct: the gun's factory grip as a catalog product
//                (gun_stock_parts), or null — the magwell question's subject
//                when no grip is picked,
//     barrel:    { spec, locks, brand } for the picked barrel, or null,
//     comp:      { spec, fitRow } for the picked add-on comp, or null,
//     optics:    { cutFootprints: { [optic_cut]: { [footprint_id]: 'direct'|'via-plate' } },
//                  footprintName: fn(footprint_id) -> common name or null }
//     platform:  the build's platforms.slug ('p365', 'p320'); the P320 rules
//                below run only for 'p320', and every P365 path is untouched,
//     housing:   { [housing_class]: { min, name } } from housing_classes —
//                the P320 slide-on-grip rule (v_slide_frame_fit's),
//     lights:    lightIndex(light_compatibility rows, gun id) — P320 lights,
//   }
//   A grip's spec ({ housing_class, grip_rail_type }) rides on ctx.grip.spec.
//
// slideRef — one shape for a picked slide and a stock one, built by the
// callers through slideRef()/stockSlideRef() here:
//   { stock, tier, compStyle, includesBarrel, barrelLen, slideLen, ported,
//     integrated, threadedOk, portStyle, productId, brand, cuts }
//   cuts: the gun's gun_optic_cuts rows on a STOCK slide; null on a picked
//   slide (aftermarket slides have no cut in the data yet — the stated gap).
//   variantCut: the picked slide variant's primary cut (product_variants.
//   optic_cut), or null when none is recorded.
//   variantCuts: ALL its cuts (variant_optic_cuts, 2026-12-14; a multi-pattern
//   slide carries several), primary first — [variantCut] when only the
//   column was read, [] when none. Read by the P320 optic rule only; the P365
//   rule keeps the "Data gap" behaviour for every aftermarket slide.
(function (global) {
  'use strict';

  var COLORS = { flush: 'green', extended: 'neutral', needs_comp: 'amber', warning: 'amber', wont_fit: 'red', unconfirmed: 'muted', na: '' };

  function v(key, label, reason, opts) {
    return {
      key: key,
      label: label || ({ flush: 'Fits', extended: 'Extended', needs_comp: 'Needs comp', warning: 'May not fit', wont_fit: 'Won’t fit', unconfirmed: 'Fit not confirmed', na: '' })[key],
      color: (opts && opts.color) || COLORS[key],
      selectable: key !== 'wont_fit',
      reason: reason || '',
      ok: key === 'flush' || key === 'extended',
    };
  }

  var num = function (x) { return x == null ? null : Number(x); };
  // A slide with a loaded chamber indicator lever (the CA/MA P365 slides)
  // needs a barrel with the LCI cut: without it the barrel won't go into
  // battery until the lever is removed. Same wording as v_barrel_slide_fit.
  var LCI_REASON_BARREL = 'This slide has a loaded chamber indicator lever, and this barrel has no LCI cut. It won’t go into battery until the lever is removed.';
  var LCI_REASON_SLIDE = 'This slide has a loaded chamber indicator lever, and your barrel has no LCI cut. It won’t go into battery until the lever is removed.';
  var isThreadedType = function (t) { return t === 'threaded' || t === 'threaded-and-ported'; };

  // A variant's cuts through js/optic-cuts.js when the page loaded it (the
  // ONE reader); its one optic_cut otherwise.
  function variantCutsOf(variant) {
    if (!variant) return [];
    if (global.OpticCuts) return global.OpticCuts.cutsOf(variant);
    return variant.optic_cut ? [String(variant.optic_cut)] : [];
  }
  function cutPhrase(cut, ctx) {
    var names = ctx && ctx.optics ? ctx.optics.cutNames : null;
    if (global.OpticCuts) return global.OpticCuts.cutPhrase(cut, names);
    return ((names && names[cut]) || cut) + ' cut';
  }

  // ── slide references ──────────────────────────────────────────────────────
  function slideRef(product, spec, fitRow, variant) {
    spec = spec || {};
    fitRow = fitRow || {};
    return {
      stock: false,
      tier: fitRow.fit_tier || null,
      compStyle: fitRow.comp_style || null,
      includesBarrel: fitRow.barrel_included === true,
      barrelLen: num(spec.barrel_length_in),
      slideLen: num(spec.slide_length_in),
      ported: spec.port_style != null,
      integrated: spec.integrated_comp === true,
      threadedOk: spec.threaded_barrel_ok === true ? true : spec.threaded_barrel_ok === false ? false : null,
      // The slide's loaded chamber indicator lever (slide_specs.has_lci):
      // true means a barrel without the LCI cut won't go into battery.
      hasLci: spec.has_lci === true ? true : spec.has_lci === false ? false : null,
      portStyle: spec.port_style || null,
      productId: product ? product.id : null,
      brand: product ? product.brand : null,
      cuts: null,
      variantCut: variant && variant.optic_cut ? String(variant.optic_cut) : null,
      variantCuts: variantCutsOf(variant),
    };
  }

  // The model's factory slide, from the guns row (the fit-tier migration's
  // columns). A comp model's slide cannot take an add-on comp and usually
  // wants its maker's barrel; threadedOk mirrors that (a plain factory slide
  // takes a threaded barrel, a comp one doesn't).
  function stockSlideRef(gun, cuts) {
    if (!gun) return null;
    var integrated = gun.integrated_comp === true || (gun.slide_comp_style && gun.slide_comp_style !== 'none');
    return {
      stock: true,
      tier: gun.slide_fit_tier || null,
      compStyle: gun.slide_comp_style || (integrated ? 'short_barrel' : 'none'),
      includesBarrel: false,
      barrelLen: num(gun.barrel_length_in),
      slideLen: num(gun.slide_length_in),
      ported: false,
      integrated: integrated,
      threadedOk: integrated ? false : true,
      // guns.has_lci (2026-12-24): the factory slide's LCI lever. Null means it
      // depends or is unknown, which is never a refusal.
      hasLci: gun.has_lci === true ? true : gun.has_lci === false ? false : null,
      // guns.factory_x_series_slide: true / false; null = depends on the year.
      xSeries: gun.factory_x_series_slide === true ? true : gun.factory_x_series_slide === false ? false : null,
      portStyle: null,
      productId: null,
      brand: 'Sig Sauer',
      cuts: Array.isArray(cuts) ? cuts : null,
    };
  }

  // ── factory X-series slides (P320, 2026-12-22) ───────────────────────────
  // Some makers say their barrel doesn't fit FACTORY X-series slides (X-Carry,
  // X-Compact), whose breech shape changed by production year. Asked of a
  // STOCK slide only; an aftermarket slide is never asked. The answer is a
  // 'warning' (selectable, never `ok`), not a refusal. Null = nothing to say.
  function xSeriesVerdict(ref, spec, brand, ctx) {
    if (!isP320(ctx) || !ref || !ref.stock || ref.xSeries === false) return null;
    var fits = spec ? spec.fits_x_series_factory_slide : null;
    if (fits === true) return null;
    if (fits === false) {
      return v(ref.xSeries === true ? 'warning' : 'unconfirmed', null, (brand || 'The maker') +
        ' says this barrel doesn’t fit factory X-series slides (X-Carry, X-Compact). It fits aftermarket slides. Older factory slides are the usual problem.');
    }
    return ref.xSeries === true
      ? v('unconfirmed', null, 'Maker doesn’t say whether it fits factory X-series slides.') : null;
  }

  // ── slide ↔ grip (the tier rule — delegated to window.SlideFit) ──────────
  // A grip's verdict against the effective slide, or a slide's against the
  // picked grip (else the gun's own grip tier, the prefill).
  // gripSpec (P320 only): the grip's frame_specs row; undefined means the
  // gun's own stock grip (the build list's stock row).
  function gripVerdict(gripFitRow, ctx, gripSpec) {
    if (isP320(ctx)) {
      if (!ctx.slide) return v('na');
      var hc = gripSpec === undefined ? (ctx.gun && !ctx.fcu ? ctx.gun.housing_class : null)
        : (gripSpec ? gripSpec.housing_class : null);
      return p320SlideOnGrip(ctx.slide.slideLen, hc, ctx, true);
    }
    if (!ctx.tierMode) return v('na');
    if (!ctx.slide) return v('unconfirmed', null, 'Pick a slide to check.');
    return global.SlideFit.tag(
      { fit_tier: ctx.slide.tier, comp_style: ctx.slide.compStyle },
      gripFitRow || { fit_tier: null },
      ctx.comp ? (ctx.comp.fitRow || { fit_result: null }) : null);
  }
  function slideVerdict(ref, ctx) {
    // The picked barrel binds first (Rules 1–2 in reverse): a slide that
    // cannot take the barrel on the build is wont_fit whatever its tier.
    if (ctx.barrel) {
      var bs = ctx.barrel.spec || {};
      var bl = num(bs.barrel_length_in);
      if (bl != null && ref.barrelLen != null && bl !== ref.barrelLen) {
        return v('wont_fit', null, 'Your barrel is ' + bl + '", and this slide takes ' + ref.barrelLen + '".');
      }
      var locks = ctx.barrel.locks && ctx.barrel.locks.length ? ctx.barrel.locks : null;
      if (locks && (!ref.productId || !locks.some(function (l) { return l.slide === ref.productId; }))) {
        return v('wont_fit', null, 'Your barrel only fits its maker’s named slides, and this isn’t one of them.');
      }
      if (isThreadedType(bs.barrel_type) && ref.threadedOk === false) {
        return v('wont_fit', null, 'This slide can’t take your threaded barrel.');
      }
      if (ref.hasLci === true && bs.is_lci !== true) {
        return v('wont_fit', null, LCI_REASON_SLIDE);
      }
    }
    if (isP320(ctx)) {
      var onGrip = p320SlideOnGrip(ref.slideLen, p320GripClass(ctx), ctx, false);
      // The picked barrel's X-series note shows on the stock slide too, so the
      // pair never reads "Fits" on one row and "May not fit" on the other.
      var xs = ctx.barrel ? xSeriesVerdict(ref, ctx.barrel.spec, ctx.barrel.brand, ctx) : null;
      return xs && onGrip.key !== 'wont_fit' ? xs : onGrip;
    }
    if (!ctx.tierMode) return v('na');
    var gripTier = ctx.grip && ctx.grip.fitRow ? ctx.grip.fitRow.fit_tier
      : (ctx.gun ? ctx.gun.grip_fit_tier : null);
    if (!gripTier) return v('unconfirmed', null, 'Pick a grip to check.');
    return global.SlideFit.tag(
      { fit_tier: ref.tier, comp_style: ref.compStyle },
      { fit_tier: gripTier },
      ctx.comp ? (ctx.comp.fitRow || { fit_result: null }) : null);
  }

  // ── barrel ↔ slide ───────────────────────────────────────────────────────
  // Rules 1–3: length match; a ported slide takes only its maker's matched
  // barrel (barrel_slide_requirements); a locked barrel fits only its named
  // slides; threaded barrels need threaded_barrel_ok. A factory comp slide
  // with an aftermarket barrel is unconfirmed, never a guess.
  //   b = { spec, locks, brand } — locks: [{ slide }] from barrel_slide_requirements,
  //       or null/[] for an open barrel.
  function barrelVerdict(b, ctx) {
    var s = ctx.slide;
    var spec = b.spec || {};
    if (!s) return v('unconfirmed', null, 'Pick a slide to check.');
    if (s.includesBarrel) return v('na', '', 'Barrel included with this kit.');
    var bl = num(spec.barrel_length_in);
    if (bl != null && s.barrelLen != null && bl !== s.barrelLen) {
      return v('wont_fit', null, (s.stock ? 'Your stock slide' : 'This slide') + ' takes a ' + s.barrelLen + '" barrel, and this barrel is ' + bl + '".');
    }
    if (s.stock && s.integrated) {
      return v('unconfirmed', null, 'Factory comp slides usually need the maker’s matched barrel, so check with the barrel maker.');
    }
    var locks = b.locks && b.locks.length ? b.locks : null;
    if (s.ported || s.compStyle === 'ported_barrel') {
      if (locks && s.productId && locks.some(function (l) { return l.slide === s.productId; })) {
        return v('flush', 'Matched barrel');
      }
      if (isThreadedType(spec.barrel_type) && s.threadedOk !== false) {
        // FDEZ's shape: threaded barrels stay listed on a ported-barrel comp
        // slide, for a suppressor or thread protector — the ports just don't
        // work. The pickers badge the matched barrel instead.
        return v('extended', 'Fits', 'The slide’s comp ports only work with its maker’s ported barrel — pick this for a suppressor or thread protector.');
      }
      return v('wont_fit', null, 'This ported slide needs its maker’s matched barrel.');
    }
    if (spec.barrel_type === 'ported') {
      return v('wont_fit', null, 'A ported barrel only works in its maker’s matching ported slide.');
    }
    if (locks && (!s.productId || !locks.some(function (l) { return l.slide === s.productId; }))) {
      return v('wont_fit', null, 'The maker says this barrel should only be used in specific slides.');
    }
    if (isThreadedType(spec.barrel_type) && s.threadedOk === false) {
      return v('wont_fit', null, 'This slide can’t take a threaded barrel.');
    }
    if (s.hasLci === true && spec.is_lci !== true) {
      return v('wont_fit', null, LCI_REASON_BARREL);
    }
    // Rule 3 in reverse: a picked add-on comp asks the barrel for its thread.
    var c = ctx.comp ? ctx.comp.spec : null;
    if (c && !c.comes_with_barrel) {
      if (c.requires_threaded_barrel && !isThreadedType(spec.barrel_type)) {
        return v('wont_fit', null, 'Your comp needs a threaded barrel, and this barrel isn’t threaded.');
      }
      if (c.thread_pitch && spec.thread_pitch && c.thread_pitch !== spec.thread_pitch) {
        return v('wont_fit', null, 'Your comp is ' + c.thread_pitch + ', and this barrel is ' + spec.thread_pitch + '.');
      }
    }
    // Last: a note on a barrel nothing above refused.
    return xSeriesVerdict(s, spec, b.brand, ctx) || v('flush', 'Fits');
  }

  // The STOCK barrel in the picked slide — the build list's "Must fix" when
  // a ported or wrong-length slide is picked and no barrel is.
  function stockBarrelVerdict(ctx) {
    var s = ctx.slide;
    if (!ctx.gun || ctx.fcu || !s || s.stock) return v('flush', 'Factory');
    var gunBl = num(ctx.gun.barrel_length_in);
    if (s.includesBarrel) return v('na', '', 'Barrel included with this kit.');
    if (s.barrelLen != null && gunBl != null && s.barrelLen !== gunBl) {
      return v('wont_fit', null, 'Your stock barrel is ' + gunBl + '", and this slide takes ' + s.barrelLen + '".');
    }
    if (s.ported || s.compStyle === 'ported_barrel') {
      return v('wont_fit', null, 'This ported slide needs its maker’s matched barrel.');
    }
    if (s.integrated || (s.compStyle && s.compStyle !== 'none')) {
      return v('unconfirmed', null, 'Comp slides often need a specific barrel, so check with the slide maker.');
    }
    return v('flush', 'Fits');
  }

  // ── compensator ──────────────────────────────────────────────────────────
  // Hidden reason when the slide has its comp built in; thread pitch must
  // match; a kit comp (comes_with_barrel) must match the slide's length.
  function compVerdict(c, ctx) {
    var spec = c.spec || {};
    var s = ctx.slide;
    if (s && (s.integrated || (s.compStyle && s.compStyle !== 'none'))) {
      return v('wont_fit', null, s.stock
        ? 'The ' + (ctx.gun ? ctx.gun.name : 'factory') + '’s slide has a comp built in.'
        : 'This slide already has a comp built in.');
    }
    // An internally ported slide runs its maker's ported barrel — no threads
    // for a comp, and the porting already does the comp's job.
    if (s && s.ported) {
      return v('wont_fit', null, 'This ported slide’s barrel isn’t threaded, and its porting already reduces muzzle flip.');
    }
    if (spec.comes_with_barrel) {
      var kitLen = num(spec.barrel_length_in);
      if (kitLen != null && s && s.slideLen != null && kitLen !== s.slideLen) {
        return v('wont_fit', null, 'This kit’s barrel is ' + kitLen + '", and your slide is ' + s.slideLen + '".');
      }
      return v('flush', 'Includes barrel');
    }
    var b = ctx.barrel ? ctx.barrel.spec : null;
    if (!b) {
      if (s && s.stock && s.threadedOk === false) {
        return v('wont_fit', null, 'Needs a threaded barrel, and your stock barrel isn’t threaded.');
      }
      return v('needs_comp', 'Needs threaded barrel', 'Most comps need a threaded barrel with a matching thread — pick one first.');
    }
    if (!isThreadedType(b.barrel_type)) {
      return v('wont_fit', null, 'Your barrel isn’t threaded.');
    }
    if (spec.thread_pitch && b.thread_pitch && spec.thread_pitch !== b.thread_pitch) {
      return v('wont_fit', null, 'Your barrel is ' + b.thread_pitch + ' and this comp is ' + spec.thread_pitch + '.');
    }
    return v('flush', 'Fits');
  }

  // ── magazines ────────────────────────────────────────────────────────────
  // The grip module whose housing class the magazine question is asked of:
  //   a picked SIG grip     → its own frame_specs.housing_class
  //   a picked aftermarket  → { aftermarket } (no per-module claims yet)
  //   no grip, a model      → the gun's class; FUSE models use the 'fuse'
  //                           rows (SIG ships the XMacro-size module on the
  //                           FUSE, so guns.housing_class says 'xmacro', but
  //                           the maker's magazine claims for the FUSE are
  //                           its own rows)
  //   FCU only / nothing    → null
  function gripHousingClass(ctx) {
    if (ctx.grip && ctx.grip.product) {
      var p = ctx.grip.product;
      var hc = ctx.grip.spec ? ctx.grip.spec.housing_class : null;
      if (p.brand === 'Sig Sauer' && hc) return { hc: hc };
      return { aftermarket: true };
    }
    if (ctx.gun && !ctx.fcu) {
      return { hc: /(^|-)fuse(-|$)/.test(ctx.gun.slug || '') ? 'fuse' : ctx.gun.housing_class };
    }
    return null;
  }

  // magRows: { [housing_class]: { fit, note } } from magazine_housing_fit.
  function magazineVerdict(magRows, ctx) {
    var r = ctx.gripHC;
    if (!r) return v('unconfirmed', null, 'Pick a grip to check.');
    if (r.aftermarket) {
      return v('unconfirmed', null, 'Magazine fit depends on the grip module, so check with the grip maker.');
    }
    var m = magRows ? magRows[r.hc] : null;
    if (!m) return v('unconfirmed', null, 'The maker doesn’t say whether it fits this grip.');
    if (m.fit === 'flush') return v('flush', 'Flush', m.note || '');
    if (m.fit === 'extended') return v('extended', 'Extends below grip', m.note || '');
    if (m.fit === 'with_included_baseplate') return v('extended', 'Fits with included baseplate', m.note || '');
    return v('wont_fit', null, m.note || 'The maker says it doesn’t fit this grip.');
  }

  // ── magwells ─────────────────────────────────────────────────────────────
  // magwell_frame_requirements against the picked grip, or the stock grip's
  // OEM product (gun_stock_parts). No rule rows → unconfirmed, never a guess.
  //   fits: [{ frame, note }] or null/[].
  function magwellVerdict(fits, ctx) {
    var gripProduct = ctx.grip && ctx.grip.product ? ctx.grip.product : ctx.stockGripProduct;
    if (!gripProduct) {
      if (!ctx.gun || ctx.fcu) return v('unconfirmed', null, 'Pick a grip to check.');
      return v('unconfirmed', null, 'We don’t have magwell data for this grip yet.');
    }
    if (!fits || !fits.length) {
      return v('unconfirmed', null, 'The maker doesn’t list which grips it fits.');
    }
    var hit = null;
    for (var i = 0; i < fits.length; i++) if (fits[i].frame === gripProduct.id) { hit = fits[i]; break; }
    if (hit) return v('flush', 'Fits', hit.note || '');
    return v('wont_fit', null, 'Made for specific grip modules, and ' +
      (gripProduct.stock ? 'your stock grip' : 'your grip') + ' isn’t one of them.');
  }

  // ── recoil springs ───────────────────────────────────────────────────────
  // recoil_spring_specs.slide_length_in must equal the slide's length; comp
  // slides are unconfirmed (they can need a specific spring).
  function springVerdict(spec, ctx) {
    var s = ctx.slide;
    if (!s) return v('unconfirmed', null, 'Pick a slide to check.');
    var forLen = spec ? num(spec.slide_length_in) : null;
    if (forLen == null) return v('unconfirmed', null, 'The maker doesn’t state a slide length.');
    if (s.integrated || s.ported || (s.compStyle && s.compStyle !== 'none')) {
      return v('unconfirmed', null, 'Comp slides can need a specific spring, so check with the slide maker.');
    }
    if (s.slideLen == null) return v('unconfirmed', null, 'This slide’s length isn’t in the data yet.');
    if (forLen === s.slideLen) return v('flush', 'Fits');
    return v('wont_fit', null, 'Made for ' + forLen + '" slides, and your slide is ' + s.slideLen + '".');
  }

  // ── optics ───────────────────────────────────────────────────────────────
  // Stock slide only: the gun's gun_optic_cuts default row against the
  // optic's footprint, through optic_cut_footprints. Aftermarket slides have
  // no cut in the data yet → na (no tag), and the page says so once.
  //   o = { footprintId }.
  function opticVerdict(o, ctx) {
    if (isP320(ctx)) return p320OpticVerdict(o, ctx);
    var s = ctx.slide;
    if (!ctx.tierMode || !s) return v('na');
    if (!s.stock || !s.cuts || !ctx.optics) return v('na');
    var def = null, alts = [], none = null;
    s.cuts.forEach(function (c) {
      if (c.optic_cut === 'none') { none = c; return; }
      if (c.applies_to === 'default' || c.applies_to === 'all-current-skus') def = c;
      else alts.push(c);
    });
    if (!def) return v('na');
    if (!o.footprintId) return v('unconfirmed', null, 'This optic’s footprint isn’t in the data yet.');
    var map = ctx.optics.cutFootprints[def.optic_cut] || {};
    var fit = map[o.footprintId] || null;
    if (fit === 'direct') return v('flush', 'Fits your slide’s cut');
    if (fit === 'via-plate') return v('flush', 'Fits with adapter plate');
    // Not the default cut — but maybe another SKU's.
    for (var i = 0; i < alts.length; i++) {
      var am = ctx.optics.cutFootprints[alts[i].optic_cut] || {};
      if (am[o.footprintId]) {
        return v('unconfirmed', 'Depends on your SKU', 'Fits the ' + (alts[i].applies_to || 'other') +
          ' SKUs’ ' + alts[i].optic_cut + ' cut, not the default cut — check your slide’s cut.');
      }
    }
    var fpName = ctx.optics.footprintName ? ctx.optics.footprintName(o.footprintId) : null;
    return v('wont_fit', null, 'Your stock slide’s ' + def.optic_cut + ' cut doesn’t take the ' +
      (fpName || 'this optic’s') + ' footprint.');
  }

  // ── P320 (platform 'p320' only; 2026-12-10 prompt rev 5, §3c–3e) ──────────
  // P365 never reaches anything below: every caller branches on isP320().
  var NO_CUT_LINE = 'No optic cut on this slide.';
  var PICK_SLIDE_LINE = 'Pick a slide to see which optics fit.';
  var PICK_GRIP_LINE = 'Pick a grip module to see which lights fit.';
  var NO_RAIL_LINE = 'This grip module has no rail.';
  function isP320(ctx) { return !!ctx && ctx.platform === 'p320'; }

  // The housing class a P320 slide must cover: the picked grip module's,
  // else the gun's stock class; an FCU build with no grip has none.
  function p320GripClass(ctx) {
    if (ctx.grip) return ctx.grip.spec ? ctx.grip.spec.housing_class || null : null;
    if (ctx.gun && !ctx.fcu) return ctx.gun.housing_class || null;
    return null;
  }
  // v_slide_frame_fit's rule, over housing_classes as read (never a copy of
  // its numbers): a slide fits when slide_length_in >= the class's
  // min_slide_length_in. No class → no verdict; a missing number →
  // unconfirmed, never a guess.
  function p320SlideOnGrip(slideLen, hc, ctx, fromGrip) {
    if (!hc) return v('na');
    var h = ctx.housing ? ctx.housing[hc] : null;
    if (!h || h.min == null || slideLen == null) {
      return v('unconfirmed', null, 'The slide length or the grip module’s size isn’t in the data yet.');
    }
    if (Number(slideLen) >= Number(h.min)) return v('flush', 'Fits');
    return v('wont_fit', null, fromGrip
      ? 'This grip module needs a ' + Number(h.min) + '" slide or longer, and your slide is ' + Number(slideLen) + '".'
      : 'Your ' + (h.name || hc) + ' grip module needs a ' + Number(h.min) + '" slide or longer, and this slide is ' + Number(slideLen) + '".');
  }

  // §3e, rev 6 (Alex 12-10): which P320 grip modules the build offers —
  // any the build's slide fits, not only the gun's own size. The slide is
  // the picked one, else the stock one (ctx.slide either way); an FCU build
  // with no slide offers every grip. It IS gripVerdict's rule, asked as a
  // yes/no, so the list and the tags cannot disagree: offered unless the
  // verdict is wont_fit (an unknown class or length is offered, unjudged).
  // Off the P320 it offers everything: the P365's own grip filter decides.
  function gripOffered(gripSpec, ctx) {
    if (!isP320(ctx)) return true;
    return gripVerdict(null, ctx, gripSpec || null).key !== 'wont_fit';
  }

  // Which cut the build's optic sits on, in the rule's order: a picked
  // slide's variant cut; else the gun's gun_optic_cuts rows; else (FCU, no
  // slide) nothing to judge.
  //   { state: 'cut', cuts: [...] } | 'no-cut' | 'data-gap' | 'pick-slide' | 'unknown'
  function p320OpticCut(ctx) {
    var s = ctx.slide;
    if (!s) return { state: ctx.fcu || !ctx.gun ? 'pick-slide' : 'unknown' };
    if (!s.stock) {
      var vc = s.variantCuts && s.variantCuts.length ? s.variantCuts : (s.variantCut ? [s.variantCut] : []);
      if (!vc.length) return { state: 'data-gap' };
      var real = vc.filter(function (c) { return c !== 'none'; });
      if (!real.length) return { state: 'no-cut' };
      return { state: 'cut', cuts: real, picked: true };
    }
    if (!s.cuts) return { state: 'unknown' };
    var real = s.cuts.map(function (c) { return c.optic_cut; }).filter(function (c) { return c && c !== 'none'; });
    if (real.length) return { state: 'cut', cuts: real };
    return { state: s.cuts.length ? 'no-cut' : 'unknown' };
  }
  function p320OpticVerdict(o, ctx) {
    var c = p320OpticCut(ctx);
    if (c.state === 'no-cut') return v('wont_fit', null, NO_CUT_LINE);
    if (c.state !== 'cut' || !ctx.optics) return v('na');
    if (!o.footprintId) return v('unconfirmed', null, 'This optic’s footprint isn’t in the data yet.');
    var best = null, via = null;
    c.cuts.forEach(function (cut) {
      var fit = (ctx.optics.cutFootprints[cut] || {})[o.footprintId] || null;
      if (fit === 'direct' && best !== 'direct') { best = fit; via = cut; }
      else if (fit === 'via-plate' && !best) { best = fit; via = cut; }
    });
    // A picked multi-pattern slide fits when ANY of its cuts does, and says
    // which ("Fits via DeltaPoint Pro cut"); a direct cut beats a plate.
    if (c.picked && c.cuts.length > 1 && best) {
      return v('flush', best === 'direct' ? 'Fits via ' + cutPhrase(via, ctx) : 'Fits with adapter plate via ' + cutPhrase(via, ctx));
    }
    if (best === 'direct') return v('flush', 'Fits your slide’s cut');
    if (best === 'via-plate') return v('flush', 'Fits with adapter plate');
    if (c.picked && c.cuts.length > 1) {
      var fp = ctx.optics.footprintName ? ctx.optics.footprintName(o.footprintId) : null;
      return v('wont_fit', null, 'None of your slide’s cuts (' + c.cuts.map(function (x) { return cutPhrase(x, ctx); }).join(', ') +
        ') takes the ' + (fp || 'this optic’s') + ' footprint.');
    }
    var fpName = ctx.optics.footprintName ? ctx.optics.footprintName(o.footprintId) : null;
    return v('wont_fit', null, 'Your slide’s ' + c.cuts.join(' / ') + ' cut doesn’t take the ' +
      (fpName || 'this optic’s') + ' footprint.');
  }
  // The part page's one line above the optics, or null. 'data-gap' asks the
  // page for its existing "Data gap" line (a picked slide with no cut).
  function opticNote(ctx) {
    if (!isP320(ctx)) return null;
    var st = p320OpticCut(ctx).state;
    if (st === 'pick-slide') return { kind: st, text: PICK_SLIDE_LINE };
    if (st === 'no-cut') return { kind: st, text: NO_CUT_LINE };
    if (st === 'data-gap') return { kind: st, text: null };
    return null;
  }

  // light_compatibility rows → { rails: { [light]: { [rail_type]: 1 } },
  // gunLights: { [light]: 1 } for the build's gun }. One entry per light:
  // a light listed for several guns or rails is still shown once.
  function lightIndex(rows, gunId) {
    var out = { rails: {}, gunLights: {} };
    (rows || []).forEach(function (r) {
      var id = r.light_product_id;
      if (!id) return;
      if (r.rail_type) (out.rails[id] = out.rails[id] || {})[r.rail_type] = 1;
      if (gunId && r.gun_id === gunId) out.gunLights[id] = 1;
    });
    return out;
  }
  // §3d, in order: a picked grip's rail; else the gun's own rows; else (FCU)
  // no verdict. A rail type other than picatinny / none is not judged.
  function lightVerdict(lightId, ctx) {
    if (!isP320(ctx) || !ctx.lights) return v('na');
    if (ctx.grip) {
      var rail = ctx.grip.spec ? ctx.grip.spec.grip_rail_type : null;
      if (rail === 'none') return v('wont_fit', null, NO_RAIL_LINE);
      if (rail !== 'picatinny') return v('na');
      return ctx.lights.rails[lightId] && ctx.lights.rails[lightId]['1913']
        ? v('flush', 'Fits') : v('wont_fit', null, 'The maker doesn’t list it for a 1913 (Picatinny) rail.');
    }
    if (ctx.gun && !ctx.fcu) {
      return ctx.lights.gunLights[lightId] ? v('flush', 'Fits')
        : v('wont_fit', null, 'The maker doesn’t list it for the ' + (ctx.gun.name || 'factory gun') + '.');
    }
    return v('na');
  }
  function lightNote(ctx) {
    if (!isP320(ctx)) return null;
    if (ctx.grip) {
      return ctx.grip.spec && ctx.grip.spec.grip_rail_type === 'none' ? { kind: 'no-rail', text: NO_RAIL_LINE } : null;
    }
    if (!ctx.gun || ctx.fcu) return { kind: 'pick-grip', text: PICK_GRIP_LINE };
    return null;
  }

  global.ArmoryFit = {
    verdict: v,
    slideRef: slideRef,
    stockSlideRef: stockSlideRef,
    gripVerdict: gripVerdict,
    slideVerdict: slideVerdict,
    barrelVerdict: barrelVerdict,
    stockBarrelVerdict: stockBarrelVerdict,
    compVerdict: compVerdict,
    gripHousingClass: gripHousingClass,
    magazineVerdict: magazineVerdict,
    magwellVerdict: magwellVerdict,
    springVerdict: springVerdict,
    opticVerdict: opticVerdict,
    isP320: isP320,
    gripOffered: gripOffered,
    opticNote: opticNote,
    lightIndex: lightIndex,
    lightVerdict: lightVerdict,
    lightNote: lightNote,
    LINES: { NO_CUT: NO_CUT_LINE, PICK_SLIDE: PICK_SLIDE_LINE, PICK_GRIP: PICK_GRIP_LINE, NO_RAIL: NO_RAIL_LINE },
  };
})(typeof window !== 'undefined' ? window : this);
