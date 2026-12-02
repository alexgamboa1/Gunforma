// _buy-button.mjs — the ONE style for the blue buy button (`.buy-btn`) on the
// server-rendered pages that draw it: product pages, fit guides and Field
// Notes. Before this each page carried its own copy, and all three failed
// WCAG AA: white on #4a9edd is 2.9:1, and on a field note `.article a
// { color: #1d6fb8 }` outranked `.buy-btn { color: #fff }`, so "Buy at
// OpticsPlanet" read #1d6fb8 on #4a9edd — 1.8:1.
//
// The numbers (sRGB relative luminance, WCAG 2.x):
//   white on #1d6fb8 (rest)            5.2:1
//   white on #175a96 (hover / active)  7.1:1
//   #5c5c5c on #e4e4e4 ("No listing")  5.3:1
//   #1d6fb8 focus ring on white        5.2:1  (3:1 needed for a non-text indicator)
// #1d6fb8 is already the site's link blue on these pages.
//
// The anchor rules are `a.buy-btn:<state>` — specificity 0,2,1 — so no
// `.article a` / `.x a` colour rule (0,1,1) can repaint the label again.
export const BUY_BTN_CSS =
  '.buy-btn { font-size: 12px; font-weight: 700; color: #fff; background: #1d6fb8; padding: 8px 14px; border-radius: 6px; text-decoration: none; white-space: nowrap; }' +
  'a.buy-btn:link, a.buy-btn:visited, a.buy-btn:hover, a.buy-btn:active, a.buy-btn:focus { color: #fff; text-decoration: none; }' +
  'a.buy-btn:hover, a.buy-btn:active { background: #175a96; }' +
  'a.buy-btn:focus-visible { outline: 2px solid #1d6fb8; outline-offset: 2px; }' +
  '.buy-btn.disabled { background: #e4e4e4; color: #5c5c5c; }';
