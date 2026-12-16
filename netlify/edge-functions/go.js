// go.js — /go/<affiliate_link_id> → 302 to the retailer, click logged behind it.
//         /go/part/<product_id>  → 302 to the part's own products.url, same.
// -----------------------------------------------------------------------------
// Every buy button on the site now points here instead of straight at the
// retailer. Nothing recorded a click before this; Awin's own report is the only
// number we have, and there is no way to hold it against anything.
//
// TWO SHAPES, ONE CONTRACT. The second shape exists because a part with no
// partner listing used to be a dead end ("No listing yet"), and 89 of 250
// live parts were one. It now links to the part's own products.url — usually
// the maker's store, sometimes a reseller — and the click is counted against
// the PRODUCT, because counted clicks to a maker are what we take to that
// maker when we ask for a partnership. Everything below the lookup is shared:
// the redirect is never delayed by logging, the two opt-in headers behave the
// same, and the 404 is the same real 404. The affiliate shape is the money
// path and its behaviour is unchanged by a byte.
//
// THE DESTINATION COMES FROM THE DATABASE, NEVER THE REQUEST. Both shapes
// resolve an id to a stored URL; nothing in the path or query is ever
// redirected to. The maker shape additionally refuses anything that is not
// http(s), since products.url is hand-entered.
//
// BEFORE THE link_clicks.product_id COLUMN EXISTS (supabase/
// link_clicks_product_id.sql), a maker click's insert fails with PGRST204 and
// the click goes uncounted — which is exactly how every other logging failure
// is treated here. x-go-debug: 1 reports it rather than guessing.
//
// AN EDGE FUNCTION, NOT A SERVERLESS ONE, AND THE REASON IS THE MONEY PATH.
// This sits between a reader and a purchase. A Netlify serverless function
// cannot respond-then-work, so the insert would sit in FRONT of the 302 and
// every buy click would pay for it. An edge function has context.waitUntil():
// the redirect goes out immediately and the insert finishes afterwards, on
// Netlify's clock rather than the reader's.
//
// THE INSERT MUST NEVER BLOCK OR DELAY THE REDIRECT. Not when Supabase is
// slow, not when the table is missing, not when the service key is unset.
// Everything about logging is wrapped so that the worst case is a click that
// goes through unlogged. An analytics table is not allowed to break buying —
// which is also why the lookup happens first and the log second.
//
// BOTS GET A PAGE, NOT A REDIRECT (since 2026-12-16). Before the 302 goes
// out, _lib/go-bot.mjs's classifyClick() judges the request: a crawler's or
// tool's user agent, a Chrome or Firefox that sends no Sec-Fetch headers, a
// navigation no click started, or a burst — more than BURST_PER_MINUTE
// clicks a minute from one user agent (counted in link_clicks, in parallel
// with the lookup) or one IP (counted in memory, never stored). A bot gets
// a plain 200 page with the retailer's untracked link, noindex, so the
// affiliate network never sees its click; a reader is redirected exactly as
// before. Every request is still logged, is_bot set by that verdict and
// bot_reason saying which rule; x-go-bot reports it on the wire. Our own
// tooling (x-go-no-log) is never judged.
//
// WHAT IT RECORDS: link id, timestamp, the on-site path the click came from,
// and — since 2026-10 — the client's user agent, its Sec-Fetch-Mode/User
// pair, whether the click was a bot's and why (_lib/go-bot.mjs decides).
// No cookie, no user id, no IP, no full referrer — a path only, so it cannot
// carry a search term or a token. privacy-policy.html says so.
//
// SECTION TRACKING (since 2026-10-25): the Field Notes guide blocks append
// ?s=<article slug>&loc=<picks|rank|compare|price> to their /go/ URLs, and
// the logged path stores them as `source` and `section` — which page and
// which block earned the click, the number a maker-deal conversation runs
// on. Only OUR pages put these params on a link; they are read on the
// logged path only, `s` is cut to 128 characters, `loc` is whitelisted (and
// null otherwise), and NEITHER ever reaches the outbound retailer URL — the
// destination comes from the database, never the request, unchanged.
// Until the …_link_clicks_section.sql migration is applied the columns do
// not exist, and the PGRST204 ladder below retries without them.
//
// WHY THE CLIENT IS RECORDED. On 2026-10-12, 1,047 rows landed over several
// hours, 20–40 a minute, every one with referrer "/" — a page that has no
// /go/ links on it — across 599 different targets. On 10-09 and 10-10 a
// slower sweep took every link once. Partnership decisions get made off this
// table, and with only an id, a timestamp and a path those rows could not
// be told from readers. Now they can, going forward: is_bot is set from the
// user agent, and the migration's link_clicks_real view is the number to
// read. The rows before it stay as they are, is_bot NULL — "unknown", which
// is the truth about them.
//
// BEFORE THE THREE COLUMNS EXIST (supabase/migrations/…_link_clicks_bot_
// columns.sql, applied after this is live, as the house order says) the full
// insert is refused with PGRST204 and is retried once in the old shape, so
// no click is lost to the gap. x-go-debug reports which shape landed.
//
// UNKNOWN id AND RETIRED id ARE THE SAME BRANCH. The lookup carries
// retired_at=is.null, so a retired link returns zero rows exactly as an
// unknown id does, and both fall through to the 404 below. Neither redirects
// to the homepage: a buy link that quietly lands on the front page looks like
// the site working, and nobody would ever report it.
//
// The 404 is a real one — not a soft 404 — for the same reason build-og.mjs
// hard-404s an unresolvable build id.
//
// Diagnostics: x-go-log reports what happened to the LOGGING, never to the
// redirect. Netlify's plumbing has surprised this repo twice (see CLAUDE.md,
// "Netlify redirects"), so the parts that cannot be observed locally report
// themselves on the wire instead of being assumed. Its values: queued,
// skipped, debug, no-service-key, not-found.
//
// TWO OPT-IN REQUEST HEADERS, NEITHER REACHABLE BY A READER — a browser
// cannot attach a custom header to a top-level navigation:
//
//   x-go-no-log: 1   follow the link, write nothing  (our scripts use this).
//                    Answers x-go-key: ok | missing, because a request that
//                    writes nothing would otherwise never notice the service
//                    key had gone.
//   x-go-debug:  1   await the insert and report its status instead of
//                    guessing at it
//
// x-go-no-log wins when both are set.
const SB_URL  = "https://lagjjcpclvzrjlrswojt.supabase.co";
const SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxhZ2pqY3BjbHZ6cmpscnN3b2p0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODUzODY1MDAsImV4cCI6MjEwMDk2MjUwMH0.sxOq3pWnK2k60rE-w6in2rcuWyQOT3ngrsAzY0VcVY4";

// The one import. A relative module in a subdirectory, so Netlify bundles it
// into this function instead of deploying it as one (see its header).
import { classifyClick, BURST_PER_MINUTE } from "./_lib/go-bot.mjs";

// 8-4-4-4-12, anchored. Anything else 404s without a database round trip,
// which is also what keeps arbitrary path input out of the PostgREST query.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Mirrors isHttpUrl in netlify/functions/_maker-link.mjs. Not imported: an
// edge function runs on Deno and must stay self-contained, the same reason it
// carries its own SB_URL.
function isHttpUrl(u) {
  try {
    const p = new URL(String(u)).protocol;
    return p === "http:" || p === "https:";
  } catch {
    return false;
  }
}

function notFound() {
  return new Response(
    '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/>' +
    '<meta name="viewport" content="width=device-width, initial-scale=1.0"/>' +
    '<meta name="robots" content="noindex"/>' +
    '<title>Link not found — Gunforma</title></head>' +
    '<body style="font-family:system-ui,-apple-system,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#1a1a1a;">' +
    '<h1 style="font-size:1.25rem;margin:0 0 .5rem;">That retailer link is no longer available</h1>' +
    '<p style="color:#6b6b6b;line-height:1.6;margin:0 0 1.5rem;">It may have been retired since the page you came from was published.</p>' +
    '<p><a href="/parts" style="color:#1d6fb8;">Browse parts</a></p>' +
    "</body></html>",
    { status: 404, headers: { "content-type": "text/html; charset=UTF-8", "x-go-log": "not-found" } },
  );
}

// ── THE BOT PAGE (2026-12-16) ────────────────────────────────────────────
// What a click classifyClick() calls a bot gets instead of the 302: a plain
// 200 with the retailer's own link on it. No redirect means the affiliate
// network never records the click, which is the point — partners judge us
// by the clicks we send, and on 2026-12-16 most of ours were sweeps.
//
// The link is the PLAIN retailer URL (affiliate_links.url), never the
// tracked one: a crawler that follows every link on a page would otherwise
// hand Awin the click one hop later. A real reader caught by mistake (a
// burst from a user agent they share) loses nothing but one more click and
// that click's commission; they still get to the part.
//
// noindex twice (meta and X-Robots-Tag), nofollow on the link, no-store,
// and no referrer: this page is not content and must never become an entry.
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "the retailer"; }
}
function botPageHtml(href) {
  const h = escapeHtml(href);
  return '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/>' +
    '<meta name="viewport" content="width=device-width, initial-scale=1.0"/>' +
    '<meta name="robots" content="noindex, nofollow"/>' +
    '<meta name="referrer" content="no-referrer"/>' +
    '<title>Continue to ' + escapeHtml(hostOf(href)) + ' — Gunforma</title></head>' +
    '<body style="font-family:system-ui,-apple-system,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#1a1a1a;">' +
    '<h1 style="font-size:1.25rem;margin:0 0 .5rem;">Continue to ' + escapeHtml(hostOf(href)) + '</h1>' +
    '<p style="color:#6b6b6b;line-height:1.6;margin:0 0 1.5rem;">This link opens the retailer\'s page for the part.</p>' +
    '<p><a href="' + h + '" rel="nofollow noopener noreferrer" style="color:#1d6fb8;">' + h + '</a></p>' +
    "</body></html>";
}

// ── BURST COUNTS ─────────────────────────────────────────────────────────
// By user agent: the clicks link_clicks already holds from this exact user
// agent in the trailing minute, read with the service key IN PARALLEL with
// the link lookup, so a reader's redirect waits for whichever is slower,
// not for both. limit=BURST_PER_MINUTE: the rule only needs to know whether
// there are that many. A timeout, an error or no key is null — judges
// nothing, and the click goes through (classifyClick fails open).
const BURST_READ_TIMEOUT_MS = 700;
async function uaClicksLastMinute(ua, serviceKey) {
  if (!ua || !serviceKey) return null;
  try {
    const since = new Date(Date.now() - 60_000).toISOString();
    const res = await fetch(
      `${SB_URL}/rest/v1/link_clicks?select=id&user_agent=eq.${encodeURIComponent(ua)}` +
      `&ts=gte.${encodeURIComponent(since)}&limit=${BURST_PER_MINUTE}`,
      {
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
        signal: AbortSignal.timeout(BURST_READ_TIMEOUT_MS),
      },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? rows.length : null;
  } catch {
    return null;
  }
}

// By IP: in this edge instance's memory ONLY. The IP is never written
// anywhere (privacy-policy.html says we store none), so this sees only the
// bursts that land on one instance — which a scripted burst from one
// machine mostly does. Bounded: the map is cleared when it grows past
// IP_MAP_MAX, losing at most a minute of memory.
const IP_MAP_MAX = 5000;
const ipClicks = new Map();
function ipClicksLastMinute(ip, now = Date.now()) {
  if (!ip) return null;
  if (ipClicks.size > IP_MAP_MAX) ipClicks.clear();
  const recent = (ipClicks.get(ip) || []).filter((t) => now - t < 60_000);
  const before = recent.length;
  recent.push(now);
  ipClicks.set(ip, recent);
  return before;
}

export default async (request, context) => {
  const url = new URL(request.url);

  // The id is the LAST path segment on both shapes; the segment before it is
  // what tells them apart. /go/<id> has "go" there, /go/part/<id> has "part".
  // Anything else — /go/part, /go/x/y/<id> — is not a shape and 404s.
  const segs = url.pathname.replace(/\/+$/, "").split("/");
  const id = segs[segs.length - 1] || "";
  const kind = segs[segs.length - 2] || "";
  if (!UUID_RE.test(id)) return notFound();
  if (kind !== "go" && kind !== "part") return notFound();
  const isPart = kind === "part";

  // Read before the lookup now: the burst count needs it and runs beside it.
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const noLog = request.headers.get("x-go-no-log") === "1";
  // Our own tooling (x-go-no-log) is never classified or counted: it gets
  // the reader's redirect, byte for byte, as before.
  let uaCount = Promise.resolve(null);
  if (!noLog) {
    const ua = (request.headers.get("user-agent") || "").trim().slice(0, 256);
    uaCount = uaClicksLastMinute(ua, serviceKey);
  }

  let dest = null;
  // The bot page's link: the plain retailer URL, never the tracked one.
  let plainDest = null;
  try {
    if (isPart) {
      // is_discontinued=eq.false is this shape's retired_at: a discontinued
      // part returns zero rows exactly as an unknown id does. The product page
      // still renders one (so old builds keep their links), but a buy button
      // to a part that is no longer made is not a buy button.
      const res = await fetch(
        `${SB_URL}/rest/v1/products?select=url&is_discontinued=eq.false&id=eq.${encodeURIComponent(id)}&limit=1`,
        { headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}` } },
      );
      if (res.ok) {
        const rows = await res.json();
        const row = Array.isArray(rows) ? rows[0] : null;
        // Hand-entered column, so the scheme is checked: a value that is not
        // http(s) is a data error and 404s rather than being redirected to.
        // Same rule _maker-link.mjs applies before it draws the button.
        if (row && row.url && isHttpUrl(row.url)) dest = plainDest = row.url;
      }
    } else {
      // retired_at=is.null is load-bearing: it is what makes a retired link
      // behave as an unknown one instead of still sending traffic to a
      // listing we have deliberately taken down.
      const res = await fetch(
        `${SB_URL}/rest/v1/affiliate_links?select=url,affiliate_url&retired_at=is.null&id=eq.${encodeURIComponent(id)}&limit=1`,
        { headers: { apikey: SB_ANON, Authorization: `Bearer ${SB_ANON}` } },
      );
      if (res.ok) {
        const rows = await res.json();
        const row = Array.isArray(rows) ? rows[0] : null;
        // Same preference the buy rows used before this existed: the tracked
        // URL when there is one, the plain retailer URL otherwise.
        if (row) dest = row.affiliate_url || row.url || null;
        if (row) plainDest = (row.url && isHttpUrl(row.url)) ? row.url : null;
      }
    }
  } catch {
    // Lookup failed at the network level. Fall through to 404 rather than
    // guessing a destination — sending a reader somewhere we did not resolve
    // is worse than telling them the link is gone.
  }
  if (!dest) return notFound();

  // ── The redirect is built and returned before anything is logged ──────────
  const out = Response.redirect(dest, 302);
  const headers = new Headers(out.headers);
  // Never cache: the destination can change under the same id when the sync
  // re-points a link, and a cached 302 would outlive that.
  headers.set("cache-control", "no-store, private");
  headers.set("referrer-policy", "no-referrer");

  // ── OUR OWN TOOLING FOLLOWS THE LINK WITHOUT LOGGING A CLICK ─────────────
  // x-go-no-log: 1 skips the insert. The redirect is byte-for-byte the one a
  // reader gets — same destination, same cache-control, same referrer-policy;
  // only x-go-log differs, and that header has never described the redirect.
  //
  // WHY IT HAS TO BE A HEADER THE CALLER SETS, AND NOT A FILTER WE APPLY.
  // On 2026-10-01, 493 rows landed between 23:25:13 and 23:25:22 — one per
  // live affiliate link, 54 a second, none with a referrer. That is a link
  // sweep, and it put 493 of the table's 537 rows beyond use for the Awin
  // attribution check. Nothing in this repo walks every link, so it was an
  // ad-hoc run from one of our own sessions.
  //
  // The obvious cleanup — drop rows with no referrer — is WRONG, and this is
  // the trap worth writing down. 24 of the 36 real clicks on 2026-09-30 also
  // have no referrer_path: a click from an app, from a client that strips the
  // header, or across an origin we do not match looks exactly like the sweep.
  // A missing referrer is not a bot signal. So the caller declares itself
  // rather than being inferred, which is the only version that cannot be
  // wrong about a real reader.
  //
  // NO READER CAN REACH THIS. A browser cannot attach a custom header to a
  // top-level navigation, so a click, a crawl and a prefetch all log exactly
  // as before. Someone could of course curl it themselves and suppress their
  // own row — the cost of that is one analytics row, which is not worth
  // defending against.
  //
  // It wins over x-go-debug on purpose: one says "tell me what the insert
  // did", the other says "do not insert", and the refusal is the stronger
  // instruction.
  // serviceKey is read at the top of the handler, so this branch can report it.
  if (noLog) {
    headers.set("x-go-log", "skipped");
    // x-go-key: the ONE thing a no-log request would otherwise stop telling
    // us. A normal click reports a missing key as x-go-log: no-service-key —
    // but the scheduled production check no longer makes a normal request, so
    // without this the key could be unset for weeks and the only symptom
    // would be a click table that quietly stopped growing. Nobody watches a
    // number for not going up.
    //
    // ok/missing, never the key or its length: this header is on a response
    // any caller can ask for, and "is it configured" is the whole question.
    // x-go-debug already reports the length to a caller that has opted into
    // the round trip.
    headers.set("x-go-key", serviceKey ? "ok" : "missing");
    return new Response(null, { status: 302, headers });
  }

  // ── CLASSIFY: a reader is redirected, a bot gets the bot page ────────────
  // After the no-log branch, so our own tooling never reaches it. Never
  // throws: classifyClick is pure, and the fallback is the old verdict (the
  // user agent's), never no verdict.
  let ipCount = null;
  try { ipCount = ipClicksLastMinute(context && context.ip); } catch { /* not counted */ }
  let meta;
  try {
    meta = classifyClick(request.headers, { uaLastMinute: await uaCount, ipLastMinute: ipCount });
  } catch {
    meta = { user_agent: null, sec_fetch: null, is_bot: false, bot_reason: null };
  }
  // A bot whose destination has no plain URL to show (a link whose url is
  // not http(s)) still gets the page, linking the tracked URL — never a 302.
  const botHref = plainDest || dest;
  if (meta.is_bot) {
    headers.delete("location");
    headers.set("content-type", "text/html; charset=UTF-8");
    headers.set("x-robots-tag", "noindex, nofollow");
    headers.set("x-go-bot", meta.bot_reason || "bot");
  } else {
    headers.set("x-go-bot", "no");
  }
  const respond = () => meta.is_bot
    ? new Response(botPageHtml(botHref), { status: 200, headers })
    : new Response(null, { status: 302, headers });

  if (!serviceKey) {
    // The click is not logged, and that is a configuration problem, not a
    // reader-facing one. It is reported on the wire so it cannot be silent —
    // a logging layer that quietly records nothing is worse than none.
    headers.set("x-go-log", "no-service-key");
    return respond();
  }

  // referrer_path: the ON-SITE path only. Never the full referrer — that would
  // carry query strings, and a query string can carry a search term.
  let referrerPath = null;
  try {
    const ref = request.headers.get("referer");
    if (ref) {
      const r = new URL(ref);
      if (r.hostname === url.hostname) referrerPath = r.pathname.slice(0, 512);
    }
  } catch { /* unparseable referrer is simply not recorded */ }

  // One target per row — link_id OR product_id, never both; the table's
  // check constraint refuses anything else.
  const legacyRow = isPart
    ? { product_id: id, referrer_path: referrerPath }
    : { link_id: id, referrer_path: referrerPath };
  // The client, on the LOGGED path only: a no-log request returned above and
  // never reaches this, so nothing about our own tooling is ever recorded.
  // meta comes from classifyClick above (pure, already guarded), and is
  // guarded again here — the rule is that nothing about logging may break the
  // redirect, and a rule with one exception is not one. The fallback is the
  // old shape: a click with no client fields, never no click.
  // bot_reason is sent only on a bot's row, so a reader's row is exactly the
  // shape it was before the column existed.
  let botRow = legacyRow;
  let reasonRow = legacyRow;
  try {
    botRow = { ...legacyRow, user_agent: meta.user_agent, sec_fetch: meta.sec_fetch, is_bot: meta.is_bot };
    reasonRow = meta.bot_reason ? { ...botRow, bot_reason: meta.bot_reason } : botRow;
  } catch { /* legacy shape */ }
  // Section tracking, logged path only. `s` says which page built the link
  // (a field note's slug), `loc` which block; anything outside the
  // whitelist is null, not stored as sent. Neither touches the redirect.
  const GO_LOCATIONS = ["picks", "rank", "compare", "price"];
  let source = null, section = null;
  try {
    const s = url.searchParams.get("s");
    if (s) source = s.slice(0, 128);
    const loc = url.searchParams.get("loc");
    if (loc && GO_LOCATIONS.includes(loc)) section = loc;
  } catch { /* never block the redirect over a query string */ }
  const sectionCols = { ...(source ? { source } : {}), ...(section ? { section } : {}) };
  const fullRow = (source || section) ? { ...reasonRow, ...sectionCols } : reasonRow;
  // fullRow without bot_reason: the rung for before …_go_bot_gate.sql.
  const sectionRow = reasonRow === botRow ? fullRow
    : ((source || section) ? { ...botRow, ...sectionCols } : botRow);

  const post = (row) => fetch(`${SB_URL}/rest/v1/link_clicks`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(row),
  });

  // Resolves to { status, ok, body, shape } and never rejects on a PostgREST
  // answer — only on a network failure, which the callers catch.
  //
  // THE FALLBACK IS A LADDER. PGRST204 ("could not find the column … in the
  // schema cache") means the row named a column the table (or PostgREST's
  // cache) does not have, and each rung retries with the newest columns
  // dropped: full (everything, source/section included) → bot (the #176
  // client columns, no source/section — the shape every non-field-note
  // click sends, since fullRow only differs when s/loc arrived) → legacy
  // (target + referrer, the shape the table has always taken). A rung is
  // skipped when its row would be identical to the one that just failed, so
  // an ordinary click still makes at most two attempts, exactly as before.
  // Only PGRST204 descends: any other refusal (a bad id, a constraint)
  // would fail every shape identically and is reported as what it is.
  const insert = async () => {
    const attempts = [["full", fullRow]];
    if (sectionRow !== fullRow) attempts.push(["no-reason", sectionRow]);
    if (sectionRow !== botRow) attempts.push(["bot", botRow]);
    if (botRow !== legacyRow) attempts.push(["legacy", legacyRow]);
    let last = { status: 0, ok: false, body: "no attempt", shape: "none" };
    for (const [shape, row] of attempts) {
      const res = await post(row);
      if (res.ok) return { status: res.status, ok: true, body: "", shape };
      const body = (await res.text()).slice(0, 220);
      last = { status: res.status, ok: false, body, shape };
      if (!body.includes("PGRST204")) return last;
    }
    return last;
  };

  // DEBUG PATH, request-header gated so no normal click can reach it.
  // "queued" says the insert was HANDED to waitUntil. It does not say the
  // insert worked, and the first real run proved the difference: the header
  // read queued and the table stayed empty, because the failure was swallowed.
  // That is this repo's own "a green result is not evidence" rule, reproduced
  // in the thing built to measure it.
  //
  // So there is a way to ask. x-go-debug: 1 AWAITS the insert and reports its
  // status and body instead of guessing. It costs the caller the round trip —
  // which is exactly why it is opt-in and why normal traffic never takes it.
  if (request.headers.get("x-go-debug") === "1") {
    let status = "no-response", body = "", shape = "none";
    try {
      const r = await insert();
      status = String(r.status);
      shape = r.shape;
      if (!r.ok) body = r.body;
    } catch (e) {
      status = "threw";
      body = String((e && e.message) || e).slice(0, 220);
    }
    headers.set("x-go-log", "debug");
    headers.set("x-go-insert-status", status);
    // full = every column was written, source/section included when sent;
    // bot = the section columns do not exist yet (or PostgREST's cache does
    // not know them) and the click was written with the client columns
    // only; legacy = the client columns are missing too; none = no insert
    // got as far as an answer.
    headers.set("x-go-insert-shape", shape);
    if (body) headers.set("x-go-insert-body", body.replace(/[\r\n]+/g, " "));
    headers.set("x-go-key-len", String(serviceKey.length));
    return respond();
  }

  // waitUntil, not await: the response is already on its way out.
  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(insert().catch(() => {}));
  }
  headers.set("x-go-log", "queued");
  return respond();
};

export const config = { path: "/go/*" };
