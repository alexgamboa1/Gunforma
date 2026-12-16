// go-bot.mjs — what go.js records about the CLIENT of a /go/ click, so that
// link_clicks can tell a reader from a crawler.
// -----------------------------------------------------------------------------
// Pure: strings in, a plain object out. No fetch, no Deno, no Netlify. It is
// imported by netlify/edge-functions/go.js (Deno) and run under Node by
// scripts/go-bot.test.mjs, which is why it is an .mjs with no runtime calls.
//
// WHY IT LIVES IN A SUBDIRECTORY. Netlify treats every top-level file in
// netlify/edge-functions/ as an edge function and bundles it as one; a
// helper beside go.js would be deployed as a function with no handler. The
// bundler only looks inside a subdirectory for an index file or one named
// after the directory, so _lib/go-bot.mjs is a module and nothing else.
// (The serverless side, netlify/functions/_pg.mjs, has no such problem.)
//
// WHAT THE THREE FIELDS MEAN, and the one thing they must never mean:
//
//   user_agent  the User-Agent header, trimmed, at most 256 characters, null
//               when absent. Stored so the classification below can be
//               re-run later with a better pattern — a row's is_bot is what
//               the pattern said on the day, the user agent is the evidence.
//   sec_fetch   "<sec-fetch-mode>/<sec-fetch-user>", e.g. navigate/?1, null
//               when both are absent. A real click in a modern browser is a
//               user-initiated top-level navigation and says navigate/?1; a
//               script following the link says nothing, or something else.
//               Recorded, not judged: a reader on an older browser sends
//               neither header, so its absence sets nothing.
//   is_bot      true when the user agent is MISSING or matches BOT_RE. Both
//               the sweeps this exists for were missing one or wearing a
//               tool's. Otherwise false. NOTHING ELSE SETS IT — in particular
//               a missing referrer never does. 24 of the 36 real clicks on
//               2026-09-30 had no referrer_path, and go.js's comment on
//               x-go-no-log says why that must stay a non-signal.
//
// The pattern is a list of substrings, not a heuristic. Every one is the
// self-declared name of a crawler, an HTTP client or a link-preview fetcher.
// A browser that matched one by accident would have to carry a word no
// browser carries in its user agent; the human cases in the test are the
// real strings of the five browsers nearly every reader uses.
export const BOT_PATTERNS = [
  'bot', 'crawl', 'spider', 'slurp', 'headless', 'lighthouse', 'preview',
  'python', 'curl', 'wget', 'node-fetch', 'undici', 'axios', 'go-http',
  'java/', 'okhttp', 'libwww', 'screaming frog', 'ahrefs', 'semrush',
  'mj12', 'dotbot', 'petalbot', 'bytespider', 'gptbot', 'claudebot', 'ccbot',
  'facebookexternalhit', 'slackbot', 'discordbot', 'whatsapp', 'telegrambot',
  'twitterbot', 'linkedinbot', 'applebot', 'googlebot', 'bingbot', 'yandex',
  'duckduckbot', 'baiduspider',
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&');
export const BOT_RE = new RegExp(BOT_PATTERNS.map(escapeRe).join('|'), 'i');

export const USER_AGENT_MAX = 256;

// A header value as stored: trimmed, bounded, null for absent or blank.
function clean(value, max) {
  if (value == null) return null;
  const s = String(value).trim();
  if (!s) return null;
  return max ? s.slice(0, max) : s;
}

// userAgent: the raw header value or null. Missing counts as a bot: no
// browser omits it, and the clients that do are scripts.
export function isBot(userAgent) {
  const ua = clean(userAgent, 0);
  if (!ua) return true;
  return BOT_RE.test(ua);
}

export function secFetch(mode, user) {
  const m = clean(mode, 32);
  const u = clean(user, 32);
  if (!m && !u) return null;
  return `${m || ''}/${u || ''}`;
}

// headers: anything with .get(name) → string | null (a Headers object in
// Deno and in Node 18+). Returns exactly the three columns the insert sends.
export function clickMeta(headers) {
  const get = (n) => (headers && typeof headers.get === 'function' ? headers.get(n) : null);
  const ua = get('user-agent');
  return {
    user_agent: clean(ua, USER_AGENT_MAX),
    sec_fetch:  secFetch(get('sec-fetch-mode'), get('sec-fetch-user')),
    is_bot:     isBot(ua),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// classifyClick — the GATE (2026-12-16). Above is the user-agent half, which
// only labelled rows; this decides whether /go/ redirects at all. A click it
// calls a bot gets a plain 200 page with the retailer link instead of the
// 302, so the affiliate network never sees it; a reader is redirected
// exactly as before.
//
// WHY. link_clicks for the 30 days to 2026-12-16 held 5,158 rows with
// is_bot = false, and most of them were not people: one "Chrome/152 on
// Windows" made 858 clicks on 675 different links over 10 days, up to 83 a
// minute; one "Chrome/131" made 613 with no Sec-Fetch headers at all. Every
// one of those went on to Awin as a click, from us.
//
// FOUR RULES, each a reason stored in link_clicks.bot_reason, checked in
// this order. The first two are the user-agent half above.
//
//   ua-missing          no User-Agent at all
//   ua-pattern          a crawler, HTTP client or preview fetcher by name
//   no-sec-fetch        a Chrome-family (≥ 80) or Firefox (≥ 90) user agent
//                       with no Sec-Fetch-Mode. Those browsers have sent it
//                       on every navigation for years; a script wearing
//                       their name does not. ONLY those two: WebKit (Safari,
//                       every iOS browser) and anything older are never
//                       judged by this rule — in the data, iPhones running
//                       Safari 26 arrive with no Sec-Fetch now and then, and
//                       an old browser's silence says nothing.
//   not-navigate        Sec-Fetch-Mode present and not "navigate": a
//                       prefetch, a fetch() or a subresource, never a click.
//   no-user-activation  navigate with no Sec-Fetch-User on a non-WebKit
//                       user agent — Puppeteer/Playwright navigating without
//                       a click. (WebKit never sends Sec-Fetch-User; the
//                       link_clicks_real view has excluded this since
//                       2026-10-15, now /go/ acts on it.)
//   burst-ua            more than BURST_PER_MINUTE clicks in the trailing
//                       60 seconds from this exact user agent, this one
//                       counted. Counted from link_clicks by go.js.
//   burst-ip            the same, from one IP, counted in the edge
//                       instance's memory only — the IP is never stored.
//
// BURST_PER_MINUTE = 5, from the data: of the 2,945 (user agent, minute)
// pairs among the 30 days' is_bot = false rows, 2,854 held one to three, 32 held four or five (a
// shopper opening a barrel family in tabs: four barrels from three product
// pages in one minute is in there), and the 59 above five were the sweeps
// above. Raising it to 8 or 10 moves almost nothing; lowering it to 3 starts
// taking real comparison shopping. The same number is in the
// link_clicks_classified view (supabase/migrations/…_go_bot_gate.sql) and
// scripts/go-bot.test.mjs holds the two to each other.
//
// A count that could not be read is null and judges nothing: the gate
// fails OPEN, to the redirect. A reader must never be stopped because a
// database was slow.
//
// STILL NOT A SIGNAL: a missing referrer (see go.js on x-go-no-log).
export const BURST_PER_MINUTE = 5;

// The major version of a token like "Chrome/131.0" in ua, or null.
function major(ua, token) {
  const m = new RegExp(token + '/(\\d+)').exec(ua);
  return m ? Number(m[1]) : null;
}

// True only for the user agents whose real browsers always send
// Sec-Fetch-Mode on a navigation. CriOS (Chrome on iOS) has no "Chrome/"
// token, so it is WebKit here, which is right — it is WebKit.
export function sendsSecFetch(userAgent) {
  const ua = clean(userAgent, 0);
  if (!ua) return false;
  const chrome = major(ua, 'Chrome');
  if (chrome != null && chrome >= 80) return true;
  const firefox = major(ua, 'Firefox');
  if (firefox != null && firefox >= 90) return true;
  return false;
}

// A WebKit user agent with no Chrome token: Safari, and every browser on
// iOS. The link_clicks_real view's own definition of it.
export function isWebKit(userAgent) {
  const ua = clean(userAgent, 0) || '';
  return ua.includes('AppleWebKit') && !ua.includes('Chrome/');
}

// headers: as clickMeta. counts: { uaLastMinute, ipLastMinute } — the
// clicks ALREADY on record in the trailing 60 seconds (this one not
// included), each a number or null when it could not be read.
// Returns clickMeta's three columns plus bot_reason (null for a reader).
export function classifyClick(headers, counts = {}) {
  const meta = clickMeta(headers);
  const get = (n) => (headers && typeof headers.get === 'function' ? headers.get(n) : null);
  const mode = clean(get('sec-fetch-mode'), 32);
  const user = clean(get('sec-fetch-user'), 32);
  const ua = meta.user_agent;
  const over = (n) => typeof n === 'number' && Number.isFinite(n) && n + 1 > BURST_PER_MINUTE;

  let reason = null;
  if (!ua) reason = 'ua-missing';
  else if (meta.is_bot) reason = 'ua-pattern';
  else if (!mode && sendsSecFetch(ua)) reason = 'no-sec-fetch';
  else if (mode && mode.toLowerCase() !== 'navigate') reason = 'not-navigate';
  else if (mode && !user && !isWebKit(ua)) reason = 'no-user-activation';
  else if (over(counts.uaLastMinute)) reason = 'burst-ua';
  else if (over(counts.ipLastMinute)) reason = 'burst-ip';

  return { ...meta, is_bot: reason !== null, bot_reason: reason };
}
