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
export const SIGNED_IN = { user: { id: 'u-fake-1', email: 'builder.a@example.com' } };

// Both boxes the Claim button waits on besides the username.
export function confirmBoth(p) {
  p.els.consent.checked = true;
  if (p.els['ig-confirm']) p.els['ig-confirm'].checked = true;
  p.ctx.refreshClaimState();
}

export function el(id, attrs = {}) {
  const classes = new Set();
  let inner = '';
  const e = {
    id, value: attrs.value ?? '', textContent: '', disabled: 'disabled' in attrs, checked: false, className: attrs.class || '',
    style: {}, dataset: {},
    classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ?? !classes.has(c)) ? classes.add(c) : classes.delete(c),
      contains: (c) => classes.has(c),
    },
    addEventListener() {}, focus() {}, select() {}, scrollIntoView() {}, setAttribute() {}, removeAttribute() {},
    querySelector: () => null, querySelectorAll: () => [],
  };
  Object.defineProperty(e, 'innerHTML', {
    get: () => inner,
    set: (h) => { inner = h; e.__onHtml && e.__onHtml(h); },
  });
  return e;
}

export function loadPage({ session = null, ownUsername = null, profiles = [], held = [], claim = null, stored = {}, sessionStored = {}, search = '?t=FAKEFAKEFAKEFAKE', preview = null, file = FILE } = {}) {
  const els = {};
  const invokes = [];
  const lookups = [];
  const timers = [];
  const storage = { ...stored };
  const sstorage = { ...sessionStored };
  const auth = [];
  const replaced = [];
  const reloads = [];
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
    turnstile: { render() {}, reset() {}, getResponse: () => '' },
  };
  ctx.window = ctx;
  ctx.sb = sb;
  vm.createContext(ctx);
  const html = read(file);
  for (const [, src, body] of html.matchAll(/<script(?: src="([^"]+)")?[^>]*>([\s\S]*?)<\/script>/g)) {
    if (src) continue;
    vm.runInContext(body, ctx, { filename: file + ' <script>' });
  }
  return { ctx, els, invokes, lookups, timers, storage, sstorage, auth, replaced, reloads };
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
