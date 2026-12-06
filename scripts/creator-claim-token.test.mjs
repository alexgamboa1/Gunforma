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
//   - Google's redirectTo and the email sign-up's emailRedirectTo are this
//     page with ?t=X (and &u=<name> when the name was changed), so the
//     confirmation lands on THIS invite in whatever browser opens it
//   - a password sign-in and "not you?" keep ?t= in the address bar before
//     they reload
//   - "These builds were drafted for @<handle>. Is this your Instagram?" sits
//     above the Claim button and Claim waits for it as well as consent
//   - after a claim or a decline ?t= leaves the address bar
// Fake people and fake tokens only — the repo is public.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPage, settle, type, confirmBoth, HANDLE, SIGNED_IN } from './_creator-page-harness.mjs';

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

test('Google and the email confirmation come back to THIS invite through the URL', async () => {
  const p = loadPage({ search: '?t=' + MINE });
  await settle();
  await p.ctx.signInWithGoogle();
  const oauth = p.auth.find((a) => a[0] === 'oauth')[1];
  assert.equal(oauth.options.redirectTo, 'https://gunforma.com/gunforma-creator.html?t=' + MINE);

  await p.ctx.emailSignUp('builder.a@example.com', 'longenough1', 'captcha-fake');
  const su = p.auth.find((a) => a[0] === 'signUp')[1];
  assert.equal(su.options.emailRedirectTo, 'https://gunforma.com/gunforma-creator.html?t=' + MINE);

  // A changed username rides along as &u=.
  const q = loadPage({ search: '?t=' + MINE });
  await settle();
  await type(q, 'test_builder_c');
  await q.ctx.signInWithGoogle();
  await q.ctx.emailSignUp('builder.a@example.com', 'longenough1', 'captcha-fake');
  const want = 'https://gunforma.com/gunforma-creator.html?t=' + MINE + '&u=test_builder_c';
  assert.equal(q.auth.find((a) => a[0] === 'oauth')[1].options.redirectTo, want);
  assert.equal(q.auth.find((a) => a[0] === 'signUp')[1].options.emailRedirectTo, want);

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

test('"Is this your Instagram?" sits above Claim, names the invite handle, and Claim waits for it', async () => {
  const p = loadPage({ session: SIGNED_IN });
  await settle();
  const html = p.els.card.innerHTML;
  assert.match(html, new RegExp('These builds were drafted for @' + HANDLE + '\\. Is this your Instagram\\?'));
  assert.ok(html.indexOf('id="ig-confirm"') < html.indexOf('id="claim-btn"'), 'the confirmation is not above the button');

  p.els.consent.checked = true; p.ctx.refreshClaimState();
  assert.equal(p.els['claim-btn'].disabled, true, 'consent alone enabled Claim');
  p.els.consent.checked = false; p.els['ig-confirm'].checked = true; p.ctx.refreshClaimState();
  assert.equal(p.els['claim-btn'].disabled, true, 'the Instagram box alone enabled Claim');
  confirmBoth(p);
  assert.equal(p.els['claim-btn'].disabled, false);

  // The handle stays the INVITE's even when they choose another username.
  await type(p, 'test_builder_c');
  assert.match(p.els.card.innerHTML, new RegExp('drafted for @' + HANDLE + '\\.'));
  assert.doesNotMatch(p.els.card.innerHTML, /drafted for @test_builder_c/);

  // A forced call with the box unticked sends nothing.
  const q = loadPage({ session: SIGNED_IN });
  await settle();
  q.els.consent.checked = true;
  await q.ctx.handleClaim();
  assert.equal(q.invokes.filter((i) => i[1].action === 'claim').length, 0, 'claimed without the Instagram confirmation');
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
