// go-gate.test.mjs — the /go/ bot gate (2026-12-16): who is redirected to
// the retailer and who gets the plain page instead, run for real under Node
// (go.js imported with a stubbed Deno and fetch, as go-redirect.test.mjs).
//
// WHY A BUILD GUARD. Both failures render perfectly. A reader wrongly
// gated lands on a page with a link instead of the shop, and nobody says
// so; a bot wrongly redirected is a click Awin counts against us, and the
// only symptom is a click number that is quietly mostly sweeps — which is
// what this gate was built to end.
//
// What it pins:
//   - classifyClick's rules and their order: ua-missing, ua-pattern,
//     no-sec-fetch (Chrome ≥ 80 / Firefox ≥ 90 only — WebKit and old
//     browsers are never judged by it), not-navigate, no-user-activation
//     (not on WebKit), burst-ua, burst-ip; a count that could not be read
//     judges nothing (fails open)
//   - BURST_PER_MINUTE is the number in the link_clicks_classified view
//   - a real browser click is a 302 to the tracked URL, exactly as before
//   - a scripted burst gets a 200 page: no Location, noindex (meta and
//     header), the PLAIN retailer URL on it, never the tracked one — and
//     its row is logged with is_bot true and the reason
//   - the burst read is sent with the service key, for this user agent, the
//     trailing minute, limit BURST_PER_MINUTE; a slow read does not hold the
//     reader (timeout → redirect)
//   - x-go-no-log is never judged or counted (our tooling's curl gets the 302)
//   - bot_reason rides the PGRST204 ladder: before the migration a bot row
//     lands without it (no-reason rung), still is_bot true
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { classifyClick, sendsSecFetch, BURST_PER_MINUTE } =
  await import(pathToFileURL(join(ROOT, 'netlify/edge-functions/_lib/go-bot.mjs')).href);

globalThis.Deno = { env: { get: (k) => (k === 'SUPABASE_SERVICE_ROLE_KEY' ? 'test-service-key' : '') } };
const handler = (await import(pathToFileURL(join(ROOT, 'netlify/edge-functions/go.js')).href)).default;

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:155.0) Gecko/20100101 Firefox/155.0';
const SAFARI_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Mobile/15E148 Safari/604.1';
const CRIOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.7339.122 Mobile/15E148 Safari/604.1';
const OLD_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1';
const CLICK = { 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1', 'sec-fetch-dest': 'document' };
const H = (o) => new Headers(o);

// ── the classifier ──────────────────────────────────────────────────────
test('a real click in each browser family is a reader', () => {
  for (const [ua, extra] of [[CHROME, CLICK], [FIREFOX, CLICK],
    [SAFARI_IOS, { 'sec-fetch-mode': 'navigate' }],   // WebKit never sends Sec-Fetch-User
    [CRIOS, { 'sec-fetch-mode': 'navigate' }],
    [OLD_SAFARI, {}],                                 // too old to send Sec-Fetch at all
    [SAFARI_IOS, {}]]) {                              // WebKit is never judged by no-sec-fetch
    const m = classifyClick(H({ 'user-agent': ua, ...extra }), { uaLastMinute: 0, ipLastMinute: 0 });
    assert.equal(m.is_bot, false, `${ua} ${JSON.stringify(extra)} → ${m.bot_reason}`);
    assert.equal(m.bot_reason, null);
  }
});

test('each rule, in order, names itself', () => {
  const c = (h, counts = {}) => classifyClick(H(h), counts).bot_reason;
  assert.equal(c({}), 'ua-missing');
  assert.equal(c({ 'user-agent': 'curl/8.7.1', ...CLICK }), 'ua-pattern');
  assert.equal(c({ 'user-agent': CHROME }), 'no-sec-fetch');
  assert.equal(c({ 'user-agent': FIREFOX }), 'no-sec-fetch');
  assert.equal(c({ 'user-agent': CHROME, 'sec-fetch-mode': 'no-cors' }), 'not-navigate');
  assert.equal(c({ 'user-agent': SAFARI_IOS, 'sec-fetch-mode': 'cors' }), 'not-navigate');
  assert.equal(c({ 'user-agent': CHROME, 'sec-fetch-mode': 'navigate' }), 'no-user-activation');
  assert.equal(c({ 'user-agent': CHROME, ...CLICK }, { uaLastMinute: BURST_PER_MINUTE }), 'burst-ua');
  assert.equal(c({ 'user-agent': CHROME, ...CLICK }, { uaLastMinute: 0, ipLastMinute: BURST_PER_MINUTE }), 'burst-ip');
  // order: a tool's user agent is ua-pattern even when it bursts
  assert.equal(c({ 'user-agent': 'python-requests/2' }, { uaLastMinute: 99 }), 'ua-pattern');
});

test('burst threshold: the 5th click in a minute passes, the 6th does not', () => {
  const at = (n) => classifyClick(H({ 'user-agent': CHROME, ...CLICK }), { uaLastMinute: n }).is_bot;
  assert.equal(BURST_PER_MINUTE, 5);
  assert.equal(at(4), false, 'four on record + this one = 5: a shopper opening tabs');
  assert.equal(at(5), true, 'five on record + this one = 6');
});

test('a count that could not be read judges nothing — the gate fails open', () => {
  for (const n of [null, undefined, NaN, 'x']) {
    assert.equal(classifyClick(H({ 'user-agent': CHROME, ...CLICK }), { uaLastMinute: n, ipLastMinute: n }).is_bot, false);
  }
});

test('only Chrome ≥ 80 and Firefox ≥ 90 are expected to send Sec-Fetch', () => {
  assert.equal(sendsSecFetch(CHROME), true);
  assert.equal(sendsSecFetch(FIREFOX), true);
  assert.equal(sendsSecFetch('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/79.0.3945.0 Safari/537.36'), false);
  assert.equal(sendsSecFetch('Mozilla/5.0 (Windows NT 10.0; rv:89.0) Gecko/20100101 Firefox/89.0'), false);
  assert.equal(sendsSecFetch(SAFARI_IOS), false);
  assert.equal(sendsSecFetch(CRIOS), false);
});

test('BURST_PER_MINUTE is the number the link_clicks_classified view uses', () => {
  const dir = join(ROOT, 'supabase/migrations');
  // The view's LIVE definition is the last migration that writes it: the
  // gate created it, and later files (the slow-sweep rule) replace it whole.
  const file = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
    .filter((f) => /create or replace view public\.link_clicks_classified\b/
      .test(readFileSync(join(dir, f), 'utf8'))).pop();
  assert.ok(file, 'a migration defines link_clicks_classified');
  const sql = readFileSync(join(dir, file), 'utf8');
  const m = /when w\.ua_last_minute > (\d+) then 'burst-ua'/.exec(sql);
  assert.ok(m, 'the view states its burst rule');
  assert.equal(Number(m[1]), BURST_PER_MINUTE, 'go.js and the view must call the same click a burst');
});

// ── the handler ─────────────────────────────────────────────────────────
const LINK = '11111111-2222-3333-4444-555555555555';
const PART = '66666666-7777-8888-9999-aaaaaaaaaaaa';
const TRACKED = 'https://www.awin1.com/cread.php?awinmid=1&p=x';
const PLAIN = 'https://www.opticsplanet.com/the-part.html';
const MAKER = 'https://maker.example/the-part';
const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

// countImpl(url, init) answers the burst read (a GET on link_clicks).
function stub({ count = () => new Response('[]', { status: 200 }), post = () => new Response('', { status: 201 }) } = {}) {
  const seen = { posts: [], countReads: [] };
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = init.method || 'GET';
    if (method === 'GET' && u.includes('/rest/v1/affiliate_links')) {
      return new Response(JSON.stringify([{ url: PLAIN, affiliate_url: TRACKED }]), { status: 200 });
    }
    if (method === 'GET' && u.includes('/rest/v1/products')) {
      return new Response(JSON.stringify([{ url: MAKER }]), { status: 200 });
    }
    if (method === 'GET' && u.includes('/rest/v1/link_clicks')) {
      seen.countReads.push({ url: u, headers: init.headers || {} });
      return count(u, init);
    }
    if (method === 'POST' && u.includes('/rest/v1/link_clicks')) {
      const row = JSON.parse(init.body);
      seen.posts.push(row);
      return post(seen.posts.length, row);
    }
    throw new Error('unexpected request: ' + method + ' ' + u);
  };
  return seen;
}
const rows = (n) => () => new Response(JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: i }))), { status: 200 });
let ipSeq = 0;
const ctx = (ip = `198.51.100.${++ipSeq}`) => ({ ip, waitUntil: () => {} });
const req = (path, headers) => new Request('https://gunforma.com' + path, {
  headers: { referer: 'https://gunforma.com/parts/optics/x', 'x-go-debug': '1', ...headers },
});

test('a real browser click is redirected to the tracked URL, exactly as before', async () => {
  const seen = stub();
  const res = await handler(req('/go/' + LINK, { 'user-agent': CHROME, ...CLICK }), ctx());
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), TRACKED);
  assert.equal(res.headers.get('x-go-bot'), 'no');
  assert.equal(seen.posts.length, 1);
  assert.equal(seen.posts[0].is_bot, false);
  assert.ok(!('bot_reason' in seen.posts[0]), "a reader's row carries no bot_reason — its shape is unchanged");
  // the burst read: service key, this user agent, the trailing minute, the limit
  assert.equal(seen.countReads.length, 1);
  const r = seen.countReads[0];
  assert.ok(r.url.includes('user_agent=eq.' + encodeURIComponent(CHROME)));
  assert.ok(/ts=gte\./.test(r.url) && r.url.includes('limit=' + BURST_PER_MINUTE));
  assert.equal(r.headers.apikey, 'test-service-key');
});

test('a scripted burst gets the plain page: 200, no redirect, noindex, untracked link, logged as a bot', async () => {
  const seen = stub({ count: rows(BURST_PER_MINUTE) });
  const res = await handler(req('/go/' + LINK, { 'user-agent': CHROME, ...CLICK }), ctx());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('location'), null, 'no Location: the retailer (and Awin) never see it');
  assert.equal(res.headers.get('x-go-bot'), 'burst-ua');
  assert.match(res.headers.get('x-robots-tag'), /noindex/);
  assert.match(res.headers.get('cache-control'), /no-store/);
  const html = await res.text();
  assert.match(html, /<meta name="robots" content="noindex, nofollow"\/>/);
  assert.ok(html.includes('href="' + PLAIN + '"'), 'the page links the plain retailer URL');
  assert.ok(!html.includes('awin1.com'), 'never the tracked one');
  assert.match(html, /rel="nofollow noopener noreferrer"/);
  assert.equal(seen.posts.length, 1, 'never drop a row');
  assert.equal(seen.posts[0].is_bot, true);
  assert.equal(seen.posts[0].bot_reason, 'burst-ua');
});

test('a burst of scripted requests from one IP: the first five redirect, the rest do not', async () => {
  stub();  // the user-agent count reads 0 every time: only the IP sees the burst
  const c = ctx('203.0.113.7');
  const statuses = [];
  for (let i = 0; i < 8; i++) {
    const res = await handler(req('/go/' + LINK, { 'user-agent': CHROME, ...CLICK }), c);
    statuses.push(res.status + ':' + res.headers.get('x-go-bot'));
  }
  assert.deepEqual(statuses, [
    '302:no', '302:no', '302:no', '302:no', '302:no',
    '200:burst-ip', '200:burst-ip', '200:burst-ip',
  ]);
});

test('scripted clients get the page however slowly they come', async () => {
  for (const [h, why] of [
    [{ 'user-agent': 'python-requests/2.32.3' }, 'ua-pattern'],
    [{}, 'ua-missing'],
    [{ 'user-agent': CHROME }, 'no-sec-fetch'],
    [{ 'user-agent': CHROME, 'sec-fetch-mode': 'navigate' }, 'no-user-activation'],
  ]) {
    stub();
    const res = await handler(req('/go/' + LINK, h), ctx());
    assert.equal(res.status, 200, why);
    assert.equal(res.headers.get('x-go-bot'), why);
  }
});

test('the /go/part/ shape gates the same way, linking the part\'s own page', async () => {
  stub({ count: rows(9) });
  const res = await handler(req('/go/part/' + PART, { 'user-agent': CHROME, ...CLICK }), ctx());
  assert.equal(res.status, 200);
  assert.ok((await res.text()).includes('href="' + MAKER + '"'));
});

test('a slow or failing burst read never holds a reader: it redirects', async () => {
  for (const count of [
    () => new Response('boom', { status: 500 }),
    () => { throw new TypeError('network'); },
    // A read that never answers. The keep-alive timer is the test's, not
    // go.js's: AbortSignal.timeout's timer is unref'd, so under Node 20 an
    // otherwise idle loop would end the test before the abort fires.
    (u, init) => new Promise((_, rej) => {
      const keep = setTimeout(() => rej(new Error('never aborted')), 5000);
      init.signal.addEventListener('abort', () => { clearTimeout(keep); rej(new Error('aborted')); });
    }),
  ]) {
    stub({ count });
    const t = Date.now();
    const res = await handler(req('/go/' + LINK, { 'user-agent': CHROME, ...CLICK }), ctx());
    assert.equal(res.status, 302);
    assert.ok(Date.now() - t < 2000, 'the read times out well inside the click');
  }
});

test('x-go-no-log is never judged or counted: our tooling gets the reader\'s 302', async () => {
  const seen = stub({ count: rows(99) });
  const res = await handler(req('/go/' + LINK, { 'user-agent': 'node', 'x-go-no-log': '1' }), ctx());
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), TRACKED);
  assert.equal(seen.countReads.length, 0);
  assert.equal(seen.posts.length, 0);
});

test('before the migration a bot row lands without bot_reason, still is_bot true', async () => {
  const pgrst204 = () => new Response(JSON.stringify({ code: 'PGRST204', message: "could not find the 'bot_reason' column" }), { status: 400 });
  const seen = stub({ count: rows(9), post: (n) => (n === 1 ? pgrst204() : new Response('', { status: 201 })) });
  const res = await handler(req('/go/' + LINK + '?s=renderer-check&loc=picks', { 'user-agent': CHROME, ...CLICK }), ctx());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-go-insert-shape'), 'no-reason');
  assert.equal(seen.posts.length, 2);
  assert.equal(seen.posts[0].bot_reason, 'burst-ua');
  assert.ok(!('bot_reason' in seen.posts[1]));
  assert.equal(seen.posts[1].is_bot, true);
  assert.equal(seen.posts[1].source, 'renderer-check', 'only bot_reason is dropped on that rung');
});
