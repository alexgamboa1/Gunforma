// Shared harness for gunforma-creator.html's tests: the page's inline
// script in a vm context with a fake DOM that understands the ids in its
// innerHTML, a recording supabase client, recording storage, history and
// auth. Not a check itself (check-all's audit matches check-* and *.test.mjs).
// Fake people only — the repo is public.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const FILE = 'gunforma-creator.html';
export const HANDLE = 'test_builder_a';
// The marketing opt-in, word for word as it was before #314 (restored
// 2026-12-07, Alex): the sign-up page and every variant on the creator page.
export const OPT_IN_TEXT = "I'd like to receive emails from Gunforma about new builds, parts releases, community highlights, and product recommendations. You can unsubscribe at any time. <a href=\"privacy-policy.html\">Privacy Policy</a>";
const reEsc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The box and its label, UNTICKED: no `checked` attribute on the input.
export function optInRe(id) {
  return new RegExp('<input type="checkbox" id="' + id + '"\\s*/>\\s*<label for="' + id + '">' + reEsc(OPT_IN_TEXT) + '</label>');
}

export const SIGNED_IN = { user: { id: 'u-fake-1', email: 'builder.a@example.com' } };

// The one box the signed-in Claim button waits on besides the username.
export function confirmBoth(p) {
  p.els.consent.checked = true;
  p.ctx.refreshClaimState();
}

// Fill the signed-out form: e-mail, password, the agreement box and a
// rendered, answered Turnstile. Fake values only.
export function fillSignup(p, { email = 'builder.a@example.com', password = 'longenough1', legal = true, captcha = 'captcha-fake' } = {}) {
  p.els['su-email'].value = email;
  p.els['su-password'].value = password;
  p.els['su-legal'].checked = legal;
  const ts = p.els['ts-creator'] || p.els['ts-signup'];
  if (ts) ts.dataset.widgetId = captcha ? 'w1' : '';
  p.ctx.TURNSTILE_READY = true;
  p.ctx.turnstile.getResponse = () => captcha || '';
}

export function el(id, attrs = {}) {
  const classes = new Set();
  let inner = '';
  const e = {
    id, value: attrs.value ?? '', type: attrs.type ?? '', textContent: '', disabled: 'disabled' in attrs, checked: false, className: attrs.class || '',
    style: {}, dataset: {},
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ?? !classes.has(c)) ? classes.add(c) : classes.delete(c),
      contains: (c) => classes.has(c),
    },
    addEventListener() {}, focus() {}, select() {}, scrollIntoView() {},
    // Attributes as written in the markup, and as set later (aria-label).
    attrs: { ...attrs },
    setAttribute(k, v) { e.attrs[k] = String(v); }, removeAttribute(k) { delete e.attrs[k]; },
    getAttribute(k) { return k in e.attrs ? e.attrs[k] : null; },
    querySelector: () => null, querySelectorAll: () => [],
  };
  Object.defineProperty(e, 'innerHTML', {
    get: () => inner,
    set: (h) => { inner = h; e.__onHtml && e.__onHtml(h); },
  });
  return e;
}

export function loadPage({ session = null, ownUsername = null, ownRole = 'user', profileFails = false, profiles = [], held = [], claim = null, signup = null, completion = null, stored = {}, sessionStored = {}, search = '?t=FAKEFAKEFAKEFAKE', preview = null, file = FILE, modules = [] } = {}) {
  const els = {};
  const invokes = [];
  const lookups = [];
  const timers = [];
  const storage = { ...stored };
  const sstorage = { ...sessionStored };
  const auth = [];
  const replaced = [];
  const reloads = [];
  const resets = [];
  // Every innerHTML write re-creates the elements it names, with their
  // value attribute: enough DOM for this page.
  const adopt = (h) => {
    for (const m of h.matchAll(/<(\w+)([^>]*?)\sid="([^"]+)"([^>]*)>/g)) {
      const attrs = {};
      for (const a of (m[2] + m[4]).matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attrs[a[1]] = a[2] ?? '';
      if (attrs.value != null) attrs.value = attrs.value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      const n = el(m[3], attrs);
      n.__onHtml = adopt;
      els[m[3]] = n;
    }
  };
  const get = (id) => { if (!els[id]) { els[id] = el(id); els[id].__onHtml = adopt; } return els[id]; };
  const sb = {
    auth: {
      getSession: () => Promise.resolve({ data: { session } }),
      onAuthStateChange() {},
      signInWithOAuth: (o) => { auth.push(['oauth', JSON.parse(JSON.stringify(o))]); return Promise.resolve({ data: {}, error: null }); },
      signUp: (o) => { auth.push(['signUp', JSON.parse(JSON.stringify(o))]); return Promise.resolve({ data: { user: { identities: [{}] } }, error: null }); },
      signInWithPassword: (o) => { auth.push(['password', { email: o.email }]); return Promise.resolve({ data: { session: {} }, error: null }); },
      signOut: () => { auth.push(['signOut']); return Promise.resolve({ error: null }); },
      resend: (o) => { auth.push(['resend', o]); return Promise.resolve({ error: null }); },
    },
    rpc: (fn, args) => {
      lookups.push(['rpc', fn, args]);
      // get_my_profile(): the signed-in account's own row (username, role),
      // read with .maybeSingle(). profileFails answers it with an error.
      if (fn === 'get_my_profile') {
        const r = profileFails ? { data: null, error: { message: 'fake failure' } }
          : { data: session ? { id: session.user && session.user.id, username: ownUsername, role: ownRole } : null, error: null };
        return { maybeSingle: () => Promise.resolve(r) };
      }
      return Promise.resolve({ data: fn === 'username_is_held' ? held.some((h) => h.toLowerCase() === String(args.p_username).toLowerCase()) : null });
    },
    from: (table) => {
      const q = { table, filters: [] };
      const api = {
        select() { return api; },
        eq(c, v) { q.filters.push(['eq', c, v]); return api; },
        ilike(c, v) { q.filters.push(['ilike', c, v]); return api; },
        limit() { return api; },
        maybeSingle() { q.single = true; return api; },
        then(res, rej) {
          lookups.push([table, q.filters]);
          if (q.single) return Promise.resolve({ data: ownUsername ? { username: ownUsername } : null }).then(res, rej);
          const f = q.filters.find((x) => x[0] === 'ilike');
          // ilike with "\_" as a literal underscore: unescape and compare.
          const want = f ? f[2].replace(/\\_/g, '_').toLowerCase() : null;
          return Promise.resolve({ data: profiles.filter((p) => p.toLowerCase() === want).map((u) => ({ username: u })) }).then(res, rej);
        },
      };
      return api;
    },
    functions: {
      invoke: (name, opts) => {
        invokes.push([name, JSON.parse(JSON.stringify(opts.body))]);
        if (opts.body.action === 'preview') {
          const tok = opts.body.token;
          const pv = typeof preview === 'function' ? preview(tok) : (preview || { handle: HANDLE, display_name: 'Test Builder A', bio: '', builds: [{ id: 'b1', name: 'Test XMacro build', photos: [], parts: [] }] });
          return Promise.resolve({ data: pv, error: null });
        }
        if (opts.body.action === 'claim') {
          const r = typeof claim === 'function' ? claim(opts.body) : claim;
          if (r && r.error) return Promise.resolve({ data: null, error: { context: { json: () => Promise.resolve(r) } } });
          return Promise.resolve({ data: r || { handle: HANDLE, username: opts.body.username || HANDLE, build_ids: ['b1'] }, error: null });
        }
        // signup_and_claim (creator-claim), signup / resend / fix_email
        // (account-signup): a function or an object; { error } is a non-2xx.
        const answer = (fn, dflt) => {
          const r = typeof fn === 'function' ? fn(opts.body, name) : fn;
          if (r && r.error) return Promise.resolve({ data: null, error: { context: { json: () => Promise.resolve(r) } } });
          return Promise.resolve({ data: r || dflt, error: null });
        };
        if (opts.body.action === 'signup_and_claim' || opts.body.action === 'signup') {
          return answer(signup, { handle: HANDLE, username: opts.body.username || HANDLE, build_ids: ['b1'], email: opts.body.email, secret: 'fake-completion-secret-0000000000', email_confirmed: false });
        }
        if (opts.body.action === 'resend' || opts.body.action === 'fix_email') {
          return answer(completion, { sent: true, email: opts.body.email || 'builder.a@example.com' });
        }
        return Promise.resolve({ data: {}, error: null });
      },
    },
  };
  const mk = (store) => ({
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  });
  const ctx = {
    console, Promise, Math, Object, Array, String, JSON, Date, URLSearchParams, Number, Boolean, RegExp, Error,
    setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout() {},
    location: { search, hash: '', hostname: 'gunforma.com', pathname: '/' + file, origin: 'https://gunforma.com', href: 'https://gunforma.com/' + file + search, reload: () => reloads.push(1) },
    history: { replaceState: (a, b, url) => replaced.push(url) },
    localStorage: mk(storage), sessionStorage: mk(sstorage),
    addEventListener() {},
    document: { getElementById: get, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], head: el('head'), body: el('body'), createElement: () => el('new') },
    displayProductName: ({ brand, name }) => [brand, name].filter(Boolean).join(' '),
    getSiteUrl: () => 'https://gunforma.com',
    siteBaseUrl: () => 'https://gunforma.com',
    turnstile: { render() { return 'w1'; }, reset() { resets.push(1); }, getResponse: () => '' },
  };
  ctx.window = ctx;
  ctx.sb = sb;
  vm.createContext(ctx);
  for (const m of modules) vm.runInContext(read(m), ctx, { filename: m });
  const html = read(file);
  // A page whose form is static HTML (gunforma-signup.html) gets its
  // elements up front; the creator page draws its own.
  if (file !== FILE) adopt(html.slice(html.indexOf('<body')));
  for (const [, src, body] of html.matchAll(/<script(?: src="([^"]+)")?[^>]*>([\s\S]*?)<\/script>/g)) {
    if (src) continue;
    vm.runInContext(body, ctx, { filename: file + ' <script>' });
  }
  return { ctx, els, invokes, lookups, timers, storage, sstorage, auth, replaced, reloads, resets };
}

export const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
export async function type(p, value) {
  p.els['un-input'].value = value;
  p.ctx.onUsernameInput();
  const pending = p.timers.splice(0);
  for (const fn of pending) await fn();
  await settle();
}
export const status = (p) => p.els['un-status'].textContent;
