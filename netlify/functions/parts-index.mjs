// parts-index — server-renders /parts: a plain, always-visible index of
// every product on the site, grouped by category and linking to each one's
// /parts/:category/:slug page.
// -----------------------------------------------------------------------------
// Why this exists: gunforma-parts-catalog.html is client-rendered — it shows
// a "Loading parts…" shell until Supabase resolves in the browser. Google
// and Bing execute JS and eventually see the real catalog, but GPTBot,
// ClaudeBot, and PerplexityBot largely don't wait around, so they only ever
// see the loading shell. The individual product pages are already
// crawlable (product-page.mjs) and already in sitemap.xml, but there was no
// single page enumerating all of them for a crawler that doesn't run JS.
// This is that page — a manifest, not a replacement for the interactive
// catalog. It links back to the real catalog for anyone who actually wants
// to filter/sort.
//
// Same conventions as product-page.mjs and profile-og.mjs on purpose:
// dependency-free PostgREST fetch with the public anon key, no build step,
// no bundler. Unlike those two, there's no per-record slug to extract —
// this route takes no parameters and always renders the same (cached) page.
// -----------------------------------------------------------------------------

import { CATEGORY_META } from './_category-meta.mjs';
import { PART_REDIRECTS } from './_part-redirects.mjs';
// The one shared piece of this page's otherwise-own nav copy: the "Your
// P365" hamburger dropdown, built from GUN_HUBS in _page-chrome.mjs. The
// rest of the nav deliberately stays this file's own — see CLAUDE.md, "The
// nav exists in 16 places".
import { navSubHtml, navScript } from './_page-chrome.mjs';
import { ANALYTICS_SNIPPET } from './_analytics.mjs';
import { CDN_CACHE_PAGE, CDN_CACHE_NO_STORE } from './_cache.mjs';
// What a product is CALLED: "{brand} {name}" unless the name already
// carries the brand. The one rule, shared with every other product row on
// the site; see _display-name.mjs. Every name this page prints goes
// through it, so a magazine or a light reads with its maker like every
// other row — which is why the old trailing "— Brand" span is gone: it
// would now double the brand on 214 of 277 rows.
import { displayProductName } from './_display-name.mjs';

const SB_URL  = 'https://lagjjcpclvzrjlrswojt.supabase.co';
const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxhZ2pqY3BjbHZ6cmpscnN3b2p0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODUzODY1MDAsImV4cCI6MjEwMDk2MjUwMH0.sxOq3pWnK2k60rE-w6in2rcuWyQOT3ngrsAzY0VcVY4';

const SITE = 'https://gunforma.com';
const CANONICAL = SITE + '/parts';

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function displayPartnerName(name) {
  // Mirrors product-page.mjs's own helper of the same name — manufacturer
  // records occasionally carry a parenthetical suffix (e.g. distributor
  // notes) that isn't meant for display.
  if (!name) return name;
  return name.replace(/\s*\([^)]*\)\s*$/, '').trim() || name;
}

// The name a row shows: the stored name with its brand in front when the
// maker left it out. The brand is the manufacturers row, minus the
// parenthetical suffix displayPartnerName() strips.
function shownName(p) {
  return displayProductName({ name: p.name, brand: displayPartnerName(p.manufacturers ? p.manufacturers.name : null) });
}

async function pgGet(path) {
  const res = await fetch(SB_URL + '/rest/v1/' + path, {
    headers: { apikey: SB_ANON, Authorization: 'Bearer ' + SB_ANON },
  });
  if (!res.ok) throw new Error('PostgREST ' + res.status + ' for ' + path);
  return res.json();
}

async function fetchAllProducts() {
  // slug + name + category is all a link needs; manufacturer name is the
  // one extra field worth carrying, since it disambiguates products that
  // share a generic name across brands and gives crawlers a little more
  // text to work with per entry. No pricing or specs here — that's what
  // the product page itself is for; this page's job is being a link
  // manifest, not a second copy of the catalog.
  const cols = [
    'id', 'slug', 'name', 'category', 'is_discontinued',
    'manufacturers!products_brand_id_fkey(name)',
  ].join(',');
  // PostgREST caps a response at its configured max-rows (1000 by default)
  // and does so SILENTLY — you get a short array, not an error. At 231
  // products we are nowhere near it, but "nowhere near it" is a fact about
  // today, and this page's whole purpose is being a COMPLETE manifest. A
  // truncated index would quietly stop linking the tail of the catalog and
  // nothing would fail. So page explicitly rather than relying on the cap
  // staying above the row count.
  const PAGE = 500;
  const all = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await pgGet(
      'products?select=' + encodeURIComponent(cols) +
      // Discontinued parts included: renderPage() lists them apart, after
      // the live catalog, so their pages keep an inbound link (CLAUDE.md,
      // "Discontinued parts").
      '&order=name.asc&limit=' + PAGE + '&offset=' + offset
    );
    all.push(...page);
    if (page.length < PAGE) break;          // short page = last page
    if (offset > 50000) {                   // belt and braces, never expected
      throw new Error('parts-index: product pagination exceeded 50k rows');
    }
  }
  return all;
}

function groupByCategory(products) {
  const byCategory = new Map();
  for (const p of products) {
    if (!byCategory.has(p.category)) byCategory.set(p.category, []);
    byCategory.get(p.category).push(p);
  }
  return byCategory;
}

function renderPage(allProducts) {
  // Live parts are the index; discontinued ones follow in a collapsed list of
  // their own ("hidden by default") — their pages stay live and still need an
  // inbound link. A row whose address 301s (PART_REDIRECTS) is in neither.
  const pathOf = (p) => '/parts/' + (CATEGORY_META[p.category] || [p.category])[0] + '/' + p.slug;
  const products = allProducts.filter((p) => p.is_discontinued !== true);
  const discontinued = allProducts
    .filter((p) => p.is_discontinued === true && p.slug && CATEGORY_META[p.category] && !PART_REDIRECTS.has(pathOf(p)));
  const discontinuedHtml = discontinued.length
    ? '<details class="category discontinued" id="discontinued"><summary><h2>Discontinued parts <span class="count">(' + discontinued.length + ')</span></h2></summary>' +
        '<p class="disc-note">No longer sold. Each page names the maker&rsquo;s replacement or similar parts.</p>' +
        '<ul>' + discontinued.map((p) => '<li><a href="' + esc(pathOf(p)) + '">' + esc(shownName(p)) + '</a></li>').join('') + '</ul>' +
      '</details>'
    : '';
  const byCategory = groupByCategory(products);

  // Iterate CATEGORY_META's own key order (matches the products.category
  // enum) rather than alphabetical or discovery order, so the page layout
  // is stable across requests regardless of query result ordering and
  // matches the category ordering used elsewhere in the codebase.
  const categoryEntries = Object.entries(CATEGORY_META)
    .map(([category, [segment, label]]) => ({ category, segment, label, items: byCategory.get(category) || [] }))
    .filter((c) => c.items.length);

  // "/parts#<segment>", never a bare "#<segment>": the head carries
  // <base href="/"/> (the nav's relative links depend on it), and a bare
  // fragment resolves against the base — "#barrels" becomes "/#barrels",
  // the homepage. scripts/parts-index-anchors.test.mjs and check-routes.mjs
  // refuse a bare "#" href on this page.
  const jumpNavHtml = categoryEntries
    .map((c) => '<a class="jump-link" href="/parts#' + esc(c.segment) + '">' + esc(c.label) + ' (' + c.items.length + ')</a>')
    .join('');

  const sectionsHtml = categoryEntries.map((c) => {
    const itemsHtml = c.items.map((p) => {
      const href = '/parts/' + c.segment + '/' + p.slug;
      return '<li><a href="' + esc(href) + '">' + esc(shownName(p)) + '</a></li>';
    }).join('');
    return '<section id="' + esc(c.segment) + '" class="category">' +
      '<h2>' + esc(c.label) + ' <span class="count">(' + c.items.length + ')</span></h2>' +
      '<ul>' + itemsHtml + '</ul>' +
    '</section>';
  }).join('');

  const totalCount = products.length;

  const jsonLd = {
    '@context': 'https://schema.org/',
    '@type': 'CollectionPage',
    name: 'Gunforma Parts Index',
    description: 'Every P365 part listed on Gunforma, grouped by category.',
    url: CANONICAL,
    mainEntity: {
      '@type': 'ItemList',
      numberOfItems: totalCount,
      itemListElement: products.map((p, i) => {
        const [segment] = CATEGORY_META[p.category] || [p.category];
        return {
          '@type': 'ListItem',
          position: i + 1,
          url: SITE + '/parts/' + segment + '/' + p.slug,
          name: shownName(p),
        };
      }),
    },
  };

  const title = 'Every P365 Part — Gunforma Parts Index';
  const metaDescription = 'A complete index of all ' + totalCount +
    ' P365 parts on Gunforma — slides, barrels, frames, triggers, optics, and more — grouped by category.';

  return '<!DOCTYPE html><html lang="en"><head>' +
'<meta charset="UTF-8"/>' +
'<base href="/"/>' +
'<meta name="viewport" content="width=device-width, initial-scale=1.0"/>' +
'<link rel="icon" type="image/png" href="/assets/gunforma-mark.png" />' +
'<link rel="icon" type="image/png" href="/favicon-96x96.png?v=12026" sizes="96x96" />' +
'<link rel="icon" type="image/svg+xml" href="/favicon.svg?v=12026" />' +
'<link rel="shortcut icon" href="/favicon.ico?v=12026" />' +
'<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=12026" />' +
'<link rel="manifest" href="/site.webmanifest?v=12026" />' +
'<title>' + esc(title) + '</title>' +
'<link rel="canonical" href="' + esc(CANONICAL) + '" />' +
'<meta name="description" content="' + esc(metaDescription) + '"/>' +
'<meta property="og:type" content="website"/>' +
'<meta property="og:title" content="' + esc(title) + '"/>' +
'<meta property="og:description" content="' + esc(metaDescription) + '"/>' +
'<meta property="og:url" content="' + esc(CANONICAL) + '"/>' +
'<meta name="twitter:card" content="summary"/>' +
'<meta name="twitter:title" content="' + esc(title) + '"/>' +
'<meta name="twitter:description" content="' + esc(metaDescription) + '"/>' +
'<script type="application/ld+json">' + JSON.stringify(jsonLd).replace(/</g, '\\u003c') + '</script>' +
'<style>' +
'* { box-sizing: border-box; margin: 0; padding: 0; }' +
'body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #fafaf8; color: #1a1a1a; min-height: 100vh; }' +
'.nav { position: sticky; top: 0; z-index: 100; display: flex; align-items: center; justify-content: space-between; padding: 0 28px; height: 52px; border-bottom: 0.5px solid #2a2b2e; background: #0e0f11; }' +
'.nav-logo { display: flex; align-items: center; text-decoration: none; }' +
'.nav-logo img { height: 22px; width: auto; display: block; }' +
'.nav-logo img.nav-logo-mark { display: none; }' +
'@media (max-width: 600px) { .nav-logo img.nav-logo-full { display: none; } .nav-logo img.nav-logo-mark { display: block; } }' +
'.nav-links { display: flex; gap: 28px; }' +
'.nav-link { font-size: 12px; color: #ffffff; letter-spacing: 0.06em; text-transform: uppercase; text-decoration: none; }' +
'.nav-link:hover, .nav-link.active { color: #ffffff; }' +
'.nav-link.active { border-bottom: 2px solid #4a9edd; padding-bottom: 2px; }' +
'.nav-right { display: flex; align-items: center; gap: 14px; }' +
'.nav-btn { font-size: 11px; color: #ffffff; border: 0.5px solid #2a2b2e; padding: 5px 12px; border-radius: 4px; cursor: pointer; text-decoration: none; }' +
'.nav-btn.cta { color: #4a9edd; border-color: #4a9edd; }' +
'.page { max-width: 900px; margin: 0 auto; padding: 28px 24px 64px; }' +
'.intro { margin-bottom: 22px; }' +
'.eyebrow { font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #1d6fb8; font-weight: 700; margin-bottom: 6px; }' +
'h1 { font-size: 26px; line-height: 1.25; margin-bottom: 8px; }' +
'.sub { font-size: 13px; color: #666; line-height: 1.5; }' +
'.sub a { color: #1d6fb8; }' +
'.jump-nav { display: flex; flex-wrap: wrap; gap: 6px 10px; margin: 20px 0 28px; padding: 14px; background: #fff; border: 0.5px solid #e5e5e5; border-radius: 8px; }' +
'.jump-link { font-size: 12px; color: #345; text-decoration: none; background: #eef2f6; padding: 4px 10px; border-radius: 20px; }' +
// scroll-margin-top = the sticky .nav's height (52px, the same at every
// breakpoint — no media query changes it) + 16px, so a jump-nav click lands
// with the section's h2 below the nav instead of under it. Change both together.
'.category { margin-bottom: 26px; scroll-margin-top: 68px; }' +
'.category h2 { font-size: 15px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #1a1a1a; margin-bottom: 10px; padding-top: 8px; border-top: 0.5px solid #ececec; }' +
'.category h2 .count { color: #999; font-weight: 400; text-transform: none; letter-spacing: 0; }' +
'.discontinued summary { cursor: pointer; list-style: none; } .discontinued summary::-webkit-details-marker { display: none; }' +
'.discontinued summary h2 { display: inline-block; width: 100%; } .discontinued summary h2::after { content: " ▾"; color: #999; } .discontinued[open] summary h2::after { content: " ▴"; }' +
'.disc-note { font-size: 12.5px; color: #777; margin: 0 0 8px; }' +
'.category ul { list-style: none; }' +
'.category li { font-size: 13px; padding: 6px 0; border-bottom: 0.5px solid #f2f2f2; }' +
'.category a { color: #1a1a1a; text-decoration: none; }' +
'.category a:hover { color: #1d6fb8; }' +
'.footer-bar { max-width: 900px; margin: 0 auto; padding: 24px; display: flex; flex-wrap: wrap; gap: 6px 16px; justify-content: space-between; border-top: 0.5px solid #e5e5e5; font-size: 11px; color: #999; }' +
'.footer-bar a { color: #999; }' +
'.nav-toggle { display: block; background: none; border: 0; padding: 8px; margin: 0 -8px 0 0; cursor: pointer; }' +
'.nav-toggle span { display: block; width: 20px; height: 2px; background: #e8e6e1; border-radius: 2px; }' +
'.nav-toggle span + span { margin-top: 4px; }' +
'.nav-profile { display: none; align-items: center; justify-content: center; width: 34px; height: 34px; border: 0.5px solid #2a2b2e; border-radius: 50%; color: #ffffff; text-decoration: none; }' +
'.nav-profile svg { width: 19px; height: 19px; }' +
'.nav-menu { display: none; }' +
'.nav-menu .nav-sub { border-top: 2px solid #4a9edd; border-bottom: 2px solid #4a9edd; }' +
'.nav-menu .nav-sub summary { padding: 13px 28px; font-size: 13px; letter-spacing: 0.06em; text-transform: uppercase; color: #ffffff; cursor: pointer; list-style: none; border-bottom: 0.5px solid #1a1b1e; }' +
'.nav-menu .nav-sub summary::-webkit-details-marker { display: none; }' +
'.nav-menu .nav-sub summary::after { content: " ▾"; color: #6a6b6e; }' +
'.nav-menu .nav-sub[open] summary::after { content: " ▴"; }' +
'.nav-menu .nav-sub a { display: block; padding-left: 44px; }' +
'.nav-drop { position: relative; display: flex; align-items: center; padding: 16px 0; margin: -16px 0; }' +
'.nav-drop > .nav-link::after { content: " ▾"; color: #6a6b6e; }' +
'.nav-drop-menu { display: none; position: absolute; top: 100%; left: -18px; min-width: 200px; padding: 6px 0; background: #0e0f11; border: 0.5px solid #2a2b2e; border-top: 0; border-radius: 0 0 6px 6px; box-shadow: 0 10px 24px rgba(0,0,0,0.35); z-index: 101; }' +
'.nav-drop:hover .nav-drop-menu, .nav-drop:focus-within .nav-drop-menu { display: block; }' +
'.nav-drop-menu a { display: block; padding: 11px 18px; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: #ffffff; text-decoration: none; white-space: nowrap; }' +
'.nav-drop-menu a:hover, .nav-drop-menu a:focus { background: #17181b; color: #4a9edd; }' +
'@media (min-width: 821px) {' +
'  .nav-menu { position: absolute; top: 52px; right: 28px; min-width: 190px; background: #0e0f11; border: 0.5px solid #2a2b2e; border-top: 0; border-radius: 0 0 6px 6px; flex-direction: column; padding: 6px 0; z-index: 99; box-shadow: 0 10px 24px rgba(0,0,0,0.35); }' +
'  .nav-menu.open { display: flex; }' +
'  .nav-menu a { padding: 11px 18px; font-size: 12px; letter-spacing: 0.06em; text-transform: uppercase; color: #ffffff; text-decoration: none; white-space: nowrap; }' +
'  .nav-menu a:hover { background: #17181b; color: #4a9edd; }' +
'  .nav-menu .nav-sub summary { padding: 11px 18px; font-size: 12px; }' +
'  .nav-menu .nav-sub a { padding-left: 34px; }' +
'}' +
'@media (max-width: 820px) {' +
'  .nav-links { display: none; }' +
'  .nav-signin-inline { display: none; }' +
'  .nav-profile { display: flex; }' +
'  .nav-menu { position: absolute; top: 52px; left: 0; right: 0; background: #0e0f11; border-bottom: 0.5px solid #2a2b2e; flex-direction: column; padding: 8px 0; z-index: 99; }' +
'  .nav-menu.open { display: flex; }' +
'  .nav-menu a { padding: 13px 28px; font-size: 13px; letter-spacing: 0.06em; text-transform: uppercase; color: #ffffff; text-decoration: none; border-bottom: 0.5px solid #1a1b1e; }' +
'  .nav-menu a.signout { color: #ffffff; }' +
'}' +
'</style>' +
'</head><body>' +
'<nav class="nav">' +
  '<a class="nav-logo" href="/"><img class="nav-logo-full" src="assets/gunforma-logo.png" alt="Gunforma"><img class="nav-logo-mark" src="assets/gunforma-mark.png" alt="Gunforma"></a>' +
  '<div class="nav-links">' +
    '<div class="nav-drop"><a class="nav-link" href="gunforma-builds.html">Builds</a><div class="nav-drop-menu"><a href="gunforma-builds.html">Community Builds</a><a href="gunforma-gun-guides.html">Build Guides</a></div></div>' +
    '<a class="nav-link active" href="gunforma-parts-catalog.html">Parts Catalog</a>' +
    '<a class="nav-link" href="gunforma-armory.html">Armory</a>' +
    '<a class="nav-link" href="field-notes.html">Guides</a>' +
  '</div>' +
  '<div class="nav-right">' +
    '<a class="nav-btn nav-signin-inline" href="gunforma-signin.html" id="nav-signin">Sign in</a>' +
    '<a class="nav-btn cta" href="gunforma-post-build.html">+ Post your build</a>' +
    '<a class="nav-profile" href="gunforma-signin.html" aria-label="Account"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 4-6 8-6s8 2 8 6" stroke-linecap="round"/></svg></a>' +
    '<button class="nav-toggle" type="button" aria-label="Menu" aria-expanded="false" aria-controls="nav-menu"><span></span><span></span><span></span></button>' +
  '</div>' +
'<div class="nav-menu" id="nav-menu">' +
  '<a href="gunforma-builds.html">Community Builds</a>' +
  '<a href="gunforma-gun-guides.html">Build Guides</a>' +
  '<a href="gunforma-parts-catalog.html">Parts Catalog</a>' +
  '<a href="gunforma-armory.html">Armory</a>' +
  '<a href="field-notes.html">Guides</a>' +
  navSubHtml() +
  '<a class="anon" href="gunforma-signin.html">Sign in</a>' +
  '<a class="anon" href="gunforma-signup.html">Create account</a>' +
'</div>' +
'</nav>' +
'<div class="page">' +
  '<div class="intro">' +
    '<div class="eyebrow">Full Catalog Index</div>' +
    '<h1>Every P365 Part on Gunforma</h1>' +
    '<div class="sub">' + totalCount + ' parts across ' + categoryEntries.length +
      ' categories. Want to filter by fit, price, or brand instead? Use the ' +
      '<a href="gunforma-parts-catalog.html">interactive Parts Catalog</a>.</div>' +
  '</div>' +
  '<div class="jump-nav">' + jumpNavHtml + '</div>' +
  sectionsHtml +
  discontinuedHtml +
'</div>' +
'<div class="footer-bar">' +
  '<span>&copy; 2026 Gunforma &middot; All rights reserved</span>' +
  '<span><a href="gunforma-legal.html#legal">Legal</a> &middot; <a href="gunforma-legal.html#affiliate">Affiliate disclosure</a> &middot; <a href="gunforma-legal.html#contact">Contact</a></span>' +
'</div>' +
'<!-- The nav ships fully rendered above, so crawlers see the links with no\n' +
'     JS at all. These scripts only fill in the signed-in state for humans;\n' +
'     they do not affect the server-rendered content. -->' +
navScript() +
ANALYTICS_SNIPPET + '</body></html>';
}

export default async () => {
  let products;
  try {
    products = await fetchAllProducts();
  } catch (err) {
    console.error('[parts-index] product list fetch failed', err);
    return new Response('Temporarily unavailable — try again shortly.', {
      status: 502,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
                 'Netlify-CDN-Cache-Control': CDN_CACHE_NO_STORE },
    });
  }

  const html = renderPage(Array.isArray(products) ? products : []);
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=1800',
      'Netlify-CDN-Cache-Control': CDN_CACHE_PAGE,   // durable — see _cache.mjs
    },
  });
};
