#!/usr/bin/env node
// check-script-order — a page that uses a shared global must load the file
// that defines it, FIRST.
//
// js/affiliate.js and gunforma-build-detail.html call window.variantLabel at
// render time. A page that loads affiliate.js without js/variant-label.js
// throws "variantLabel is not a function" deep inside a render, which on
// these pages means the buy row silently renders empty — the same shape as
// every other failure in this repo's notes: the page looks fine and the
// thing you wanted is just absent.
//
// It cannot be caught by loading the module in isolation (it parses and
// exports correctly) and it cannot be caught by a unit test (there is no
// page in one). It is a property of the HTML, so it is checked in the HTML.
//
// Ordering matters as well as presence: these are classic <script> tags, so
// a definition that comes after the file that uses it at load time is not
// there yet. affiliate.js reads the global at CALL time so it would survive
// a wrong order today — the check still enforces it, because "it happens to
// work because of when we call it" is not a thing to leave to memory.
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// global -> [file that defines it, files that consume it]
const RULES = [
  { global: 'variantLabel', defines: 'js/variant-label.js',
    consumers: ['js/affiliate.js', 'js/variant-swatch.js', 'js/part-picker.js'] },
  // variant-swatch.js calls window.variantLabel for its alt text, and
  // part-picker.js calls window.variantMediaHtml for the color step. Both are
  // call-time reads, so a wrong ORDER survives today — the check enforces it
  // anyway, because "it happens to work because of when we call it" is not a
  // thing to leave to memory.
  { global: 'variantMediaHtml', defines: 'js/variant-swatch.js', consumers: ['js/part-picker.js', 'js/armory-builds.js'] },
  // The spec line beside a variant's label. part-picker.js reads it at render
  // time; the two builder pages call it inline in loadCatalog() and
  // addPartWithVariant(), and the build page in resolveVariant().
  { global: 'variantSpecs', defines: 'js/variant-label.js', consumers: ['js/part-picker.js'] },
  { global: 'buildPath',    defines: 'js/build-url.js',     consumers: [] },
  // A Gun Guide's /gg/ URL: Gun Guides' card title links and Share button,
  // and the Armory's Share button after a save, call it inline. A missing
  // tag throws inside the card render and the gallery stays empty.
  // js/armory-builds.js (an Armory build's card title and Share) reads both
  // at call time.
  { global: 'gunGuideUrl',  defines: 'js/guide-url.js',     consumers: ['js/armory-builds.js'] },
  { global: 'gunGuidePath', defines: 'js/guide-url.js',     consumers: ['js/armory-builds.js'] },
  // The /parts/ addresses that 301. The catalog, the Armory, both builder
  // pages and the review queue call window.isRedirectedPart inline when they
  // load the catalog; a missing tag throws there and the picker stays empty.
  { global: 'isRedirectedPart', defines: 'js/part-redirects.js', consumers: [] },
  // The eye button on a password field (sign-in, sign-up, the creator claim).
  // It is called from an onclick, so a missing tag is a button that does
  // nothing — the password stays hidden and nothing reports it.
  { global: 'togglePasswordVisibility', defines: 'js/password-toggle.js', consumers: [] },
  // What a build costs: the homepage and the gallery call
  // window.buildPriceTotal / window.priceTotalText inline from their card
  // renderers (the server copy is in _build-cards.mjs). A missing tag
  // throws inside the render and the grid stays empty.
  { global: 'buildPriceTotal', defines: 'js/build-total.js', consumers: ['js/armory-builds.js'] },
  // The maker-link label and the disclosure wording. affiliate.js reads
  // window.makerLink / window.buyDisclosure / window.MAKER_REL at call time;
  // gunforma-build-detail.html calls window.makerLink inline from
  // loadAffiliates(). A page that loads affiliate.js without this throws
  // inside loadFor() and the buy rows silently render empty — the exact
  // shape the rule above describes.
  { global: 'makerLink',    defines: 'js/maker-link.js',    consumers: ['js/affiliate.js'] },
  // The option-price headline rule. affiliate.js and part-picker.js read
  // window.optionHeadline at call time (a maker-only buy box; the builder's
  // picker cards and selected rows); the catalog, the Armory, the profile and
  // the build page call it inline. A page missing the tag throws inside the render
  // and the buy box or price silently stays empty.
  { global: 'optionHeadline', defines: 'js/option-price.js', consumers: ['js/affiliate.js', 'js/part-picker.js'] },
  // What a product is called. part-picker.js reads window.displayProductName
  // at render time for alt text and aria-labels; the build page and the
  // catalog call it inline from their card renderers. A page that misses
  // the tag throws inside a render and the card list stays empty — the
  // same silent shape as makerLink above.
  { global: 'displayProductName', defines: 'js/display-name.js', consumers: ['js/part-picker.js'] },
  // BuildCategories is an OBJECT, not a function, so the inline-call regex
  // below cannot see it — `BuildCategories.CATEGORIES` is a member read. It
  // gets an explicit `pattern` instead.
  //
  // And unlike the rules above, this one is a PARSE-TIME read on all three
  // pages: each does `const CATEGORIES = window.BuildCategories.CATEGORIES`
  // at the top of its inline script. A wrong order here does not survive —
  // it throws "Cannot read properties of undefined" before any render, and
  // the whole page is blank.
  { global: 'BuildCategories', defines: 'js/build-categories.js', consumers: ['js/armory-builds.js'],
    pattern: /\bBuildCategories\s*\./ },
  // build-categories.js names its sections from category-map.js AT PARSE
  // TIME (label: name('frame')), and throws if it is missing — so on the
  // pages that load it, a wrong order blanks the page, exactly as above.
  { global: 'categoryPlural', defines: 'js/category-map.js', consumers: ['js/build-categories.js'] },
  // PartIds is an object read as a member (PartIds.entriesFor), so it needs
  // a pattern like BuildCategories. Every read is at call time, inside a
  // render or a save, so a wrong ORDER survives today — a missing tag does
  // not: the queue and the build page would throw while rendering a part
  // list, and a builder page would throw on Save.
  // FrameFit is an object read as a member (FrameFit.verdict), so a pattern
  // like BuildCategories. The catalog reads it at call time inside
  // frameOk(), subModelCompat() and the badge, so a missing tag throws the
  // first time a sub-model is chosen and the grip list goes empty.
  { global: 'FrameFit', defines: 'js/frame-fit.js', consumers: [],
    pattern: /\bFrameFit\s*\./ },
  // SlideFit is the same shape: an object read as a member (SlideFit.tag)
  // at call time, from the Armory's card renderers and the catalog's
  // frameOk()/badge. A missing tag throws mid-render and the grid or badge
  // silently stays empty.
  { global: 'SlideFit', defines: 'js/slide-fit.js', consumers: [],
    pattern: /\bSlideFit\s*\./ },
  { global: 'PartIds', defines: 'js/part-ids.js', consumers: [],
    pattern: /\bPartIds\s*\./ },
  // GunModel is an object read as a member, so it needs a pattern too. The
  // two builder pages call it from renderParts() and renderSidebar(), which
  // run at the top of init() — so unlike PartIds a MISSING tag does not wait
  // for a save: the page throws on its first render and stays blank.
  { global: 'GunModel', defines: 'js/gun-model.js', consumers: [],
    pattern: /\bGunModel\s*\./ },
  // A reader's Armory builds, read and drawn once for the Armory's My Armory
  // panel and the profile's Armory builds tab. An object read as a member
  // (ArmoryBuilds.load), called once the page has a session; a missing tag
  // throws there and the list stays on "Loading…".
  { global: 'ArmoryBuilds', defines: 'js/armory-builds.js', consumers: [],
    pattern: /\bArmoryBuilds\s*\./ },
  // The ♥ on a part — the Parts Catalog and the Armory both read, write and
  // draw it through js/favorites.js. An object read as a member
  // (Favorites.init, Favorites.has) while the page's script first runs; a
  // missing tag throws there and the page renders no parts at all.
  { global: 'Favorites', defines: 'js/favorites.js', consumers: [],
    pattern: /\bFavorites\s*\.(?:init|load|has|set|clear|size|ids|toggle|paint|repaint|buttonHtml)\b/ },
  // Where a sign-in may send the reader (?next=) — the one allowlist the
  // auth pages share. A missing tag throws on SafeNext.fromLocation() and
  // the sign-in page's script dies before it can route anyone anywhere.
  { global: 'SafeNext', defines: 'js/safe-next.js', consumers: [],
    pattern: /\bSafeNext\s*\.(?:check|fromLocation|withNext|ALLOWED_NEXT)\b/ },
  // A slide variant's optic cuts and their names (2026-12-14): the admin
  // form, the catalog's detail panel and the Armory read them through
  // window.OpticCuts while loading; js/armory-fit.js names a multi-pattern
  // slide's cut with it. A missing tag throws in the load (the catalog and
  // the Armory stay empty) or, in armory-fit, words a cut by its raw key.
  { global: 'OpticCuts', defines: 'js/optic-cuts.js', consumers: ['js/armory-fit.js'],
    pattern: /\bOpticCuts\s*\./ },
  // What a saved part shows for its option (2026-12-14): the live variant
  // while it is active, else the saved copy. The build page, Gun Guides and
  // the Armory's export (js/armory-share.js) read it at render time; a
  // missing tag throws there and the parts list or the export never draws.
  { global: 'LiveVariant', defines: 'js/live-variant.js', consumers: ['js/armory-share.js'],
    pattern: /\bLiveVariant\s*\./ },
  // The price sync's barcode shape (2026-12-15): Edit part suggests an
  // OpticsPlanet link's barcode from the variant's UPC through
  // window.gtinNorm. A missing tag throws when the retailer is chosen.
  { global: 'SyncPins', defines: 'js/sync-pins.js', consumers: [],
    pattern: /\bSyncPins\s*\./ },
  { global: 'gtinNorm', defines: 'js/gtin-norm.js', consumers: [],
    pattern: /\bgtinNorm\s*\(/ },
];

const html = (await readdir(ROOT)).filter((f) => f.endsWith('.html'));
let failures = 0;
const fail = (m) => { console.log('FAIL  ' + m); failures++; };

for (const rule of RULES) {
  const defTag = `src="${rule.defines}"`;
  for (const file of html) {
    const src = await readFile(join(ROOT, file), 'utf8');

    // Does this page pull in a consumer, or call the global inline itself?
    const consumerTags = rule.consumers.filter((c) => src.includes(`src="${c}"`));
    const inlineSrc = src.replace(/<script src=[^>]*><\/script>/g, '');
    const callsInline = rule.pattern
      ? rule.pattern.test(inlineSrc)
      : new RegExp(`(?<!function\\s)\\b${rule.global}\\s*\\(`).test(inlineSrc);
    if (!consumerTags.length && !callsInline) continue;

    const defAt = src.indexOf(defTag);
    if (defAt === -1) {
      fail(`${file} uses window.${rule.global} but never loads ${rule.defines}` +
           (consumerTags.length ? `  [via ${consumerTags.join(', ')}]` : '  [inline call]'));
      continue;
    }
    for (const c of consumerTags) {
      const conAt = src.indexOf(`src="${c}"`);
      if (conAt < defAt) {
        fail(`${file} loads ${c} BEFORE ${rule.defines} — the global is not defined yet`);
      }
    }
    console.log(`PASS  ${file} loads ${rule.defines} before it needs window.${rule.global}`);
  }
}

console.log(failures === 0 ? 'ok: every page that uses a shared global loads its definition first'
                           : `${failures} FAILURE(S)`);
process.exit(failures ? 1 : 0);
