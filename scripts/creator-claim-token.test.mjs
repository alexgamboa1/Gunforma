// The creator claim page shows and claims the invite in its URL, and only
// that one (gunforma-creator.html, 2026-12-06).
//
// WHY: the page used to keep the invite token in localStorage with no
// expiry, both sign-in round trips returned to the bare page, and a load
// with no ?t= fell back to the stored token. An email confirmation opened in
// a phone's own browser therefore showed — and claimed — a different
// creator's invite that an earlier visit had left in that browser's storage.
// Nothing failed: the page rendered a real invite, the claim succeeded.
//
// Runs the page's real inline script (scripts/_creator-page-harness.mjs) and
// holds it to:
//   - no ?t= → "Open the link from your message again", and NO preview call,
//     whatever storage holds; the stored token of another invite is deleted
//   - ?t=X with another invite's token stored → X is previewed and claimed
//   - the page never writes the token to storage
//   - Google's redirectTo is this page with ?t=X (and &u=<name> when the
//     name was changed); the email sign-up is ONE server call
//     (signup_and_claim) carrying this invite's token, never a browser
//     signUp, so the confirmation can only ever finish THIS invite
//   - a password sign-in and "not you?" keep ?t= in the address bar before
//     they reload
//   - no "Is this your Instagram?" step (2026-12-06): the invite comes only
//     from the link, and Claim waits on the one agreement box
//   - after a claim or a decline ?t= leaves the address bar
// Fake people and fake tokens only — the repo is public.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPage, settle, type, confirmBoth, fillSignup, HANDLE, SIGNED_IN } from './_creator-page-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = fs.readFileSync(path.join(ROOT, 'gunforma-creator.html'), 'utf8');
const OTHER = 'OtherInviteTokenOtherInvite';
const MINE = 'ThisInviteTokenThisInvite1';
const previews = (p) => p.invokes.filter((i) => i[1].action === 'preview').map((i) => i[1].token);

test('no ?t=: "Open the link from your message again", never a stored invite', async () => {
  for (const sessionOnly of [false, true]) {
    const stored = { gf_creator_token: OTHER, gf_creator_username: JSON.stringify({ handle: 'test_builder_z', username: 'test_builder_q' }) };
    const p = loadPage({ search: '', ...(sessionOnly ? { sessionStored: stored } : { stored }), session: SIGNED_IN });
    await settle();
    assert.deepEqual(previews(p), [], 'a stored token was previewed');
    assert.equal(p.els['hero-title'].textContent, 'Open your invite link');
    assert.match(p.els.card.innerHTML, /Open the link from your message again/);
    assert.doesNotMatch(p.els.card.innerHTML, /claim-btn|Claim @/);
    const store = sessionOnly ? p.sstorage : p.storage;
    assert.equal(store.gf_creator_token, undefined, 'the old stored token was left in place');
    assert.equal(store.gf_creator_username, undefined);
  }
});

test('?t= wins over a stored token from another invite, for the preview and the claim', async () => {
  const p = loadPage({ search: '?t=' + MINE, stored: { gf_creator_token: OTHER }, session: SIGNED_IN });
  await settle();
  assert.deepEqual(previews(p), [MINE]);
  confirmBoth(p);
  await p.ctx.handleClaim();
  await settle();
  const claims = p.invokes.filter((i) => i[1].action === 'claim').map((i) => i[1].token);
  assert.deepEqual(claims, [MINE]);
  assert.equal(p.storage.gf_creator_token, undefined);
});

test('the page never writes the token to storage', async () => {
  const p = loadPage({ search: '?t=' + MINE });
  await settle();
  await type(p, 'test_builder_c');
  assert.equal(JSON.stringify(p.storage).includes(MINE), false);
  assert.equal(JSON.stringify(p.sstorage).includes(MINE), false);
  // And no code path left that could: the old key names appear only in the
  // list of keys deleted on load.
  const uses = SRC.match(/gf_creator_token/g) || [];
  assert.equal(uses.length, 1, 'gf_creator_token is used for more than deleting it');
  assert.doesNotMatch(SRC, /setItem\([^)]*TOKEN/);
});

test('Google comes back to THIS invite; the email sign-up claims THIS invite in one server call', async () => {
  const p = loadPage({ search: '?t=' + MINE });
  await settle();
  await p.ctx.signInWithGoogle();
  const oauth = p.auth.find((a) => a[0] === 'oauth')[1];
  assert.equal(oauth.options.redirectTo, 'https://gunforma.com/gunforma-creator.html?t=' + MINE);

  fillSignup(p);
  await p.ctx.handleEmailSubmit();
  await settle();
  assert.equal(p.auth.filter((a) => a[0] === 'signUp').length, 0, 'the browser signed up by itself');
  const sent = p.invokes.find((i) => i[1].action === 'signup_and_claim');
  assert.equal(sent[0], 'creator-claim');
  assert.equal(sent[1].token, MINE);
  assert.equal(sent[1].email, 'builder.a@example.com');
  assert.equal(sent[1].captcha_token, 'captcha-fake');
  assert.ok(sent[1].agreement_version);
  assert.equal('username' in sent[1], false, 'the handle as given is the default');

  // A changed username rides along as &u= on Google, and as username on the claim.
  const q = loadPage({ search: '?t=' + MINE });
  await settle();
  await type(q, 'test_builder_c');
  await q.ctx.signInWithGoogle();
  assert.equal(q.auth.find((a) => a[0] === 'oauth')[1].options.redirectTo, 'https://gunforma.com/gunforma-creator.html?t=' + MINE + '&u=test_builder_c');
  fillSignup(q);
  await q.ctx.handleEmailSubmit();
  await settle();
  assert.equal(q.invokes.find((i) => i[1].action === 'signup_and_claim')[1].username, 'test_builder_c');

  // A token needing escapes is escaped, not spliced raw.
  const r = loadPage({ search: '?t=' + encodeURIComponent('a+b/c=') });
  await settle();
  await r.ctx.signInWithGoogle();
  assert.equal(r.auth.find((a) => a[0] === 'oauth')[1].options.redirectTo, 'https://gunforma.com/gunforma-creator.html?t=a%2Bb%2Fc%3D');
});

test('a password sign-in and "not you?" keep ?t= in the address bar before reloading', async () => {
  const p = loadPage({ search: '?t=' + MINE });
  await settle();
  await p.ctx.emailSignIn('builder.a@example.com', 'longenough1', 'captcha-fake');
  assert.equal(p.reloads.length, 1);
  assert.equal(p.replaced.at(-1), '/gunforma-creator.html?t=' + MINE);

  const q = loadPage({ search: '?t=' + MINE, session: SIGNED_IN });
  await settle();
  await q.ctx.switchAccount();
  assert.equal(q.replaced.at(-1), '/gunforma-creator.html?t=' + MINE);
  assert.equal(q.storage.gf_creator_token, undefined);
});

test('no "Is this your Instagram?" step: Claim waits on the one agreement box', async () => {
  for (const session of [SIGNED_IN, null]) {
    const p = loadPage({ session });
    await settle();
    assert.doesNotMatch(p.els.card.innerHTML, /Instagram\?|ig-confirm/);
  }
  const p = loadPage({ session: SIGNED_IN });
  await settle();
  assert.equal(p.els['claim-btn'].disabled, true, 'no agreement yet');
  confirmBoth(p);
  assert.equal(p.els['claim-btn'].disabled, false);
  assert.match(p.els.card.innerHTML, /I'm 18 or older and agree to the <a href="terms-of-service\.html"[^>]*>Terms of Service<\/a> and <a href="builder-agreement\.html"[^>]*>Builder Agreement<\/a>/);
});

test('after a claim or a decline, ?t= leaves the address bar', async () => {
  const p = loadPage({ search: '?t=' + MINE, session: SIGNED_IN });
  await settle();
  confirmBoth(p);
  await p.ctx.handleClaim();
  await settle();
  assert.equal(p.replaced.at(-1), '/gunforma-creator.html');

  const d = loadPage({ search: '?t=' + MINE });
  await settle();
  d.ctx.confirm = () => true;
  await d.ctx.handleDecline();
  await settle();
  assert.equal(d.replaced.at(-1), '/gunforma-creator.html');
});
