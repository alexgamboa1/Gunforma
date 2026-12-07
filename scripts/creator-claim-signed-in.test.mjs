// A creator claim link opened by someone who is ALREADY signed in
// (gunforma-creator.html, 2026-12-06). It exists because an admin opened a
// creator's link signed in, claimed it, and the claim renamed the admin
// account to the creator's handle. Three cases, and the page must tell them
// apart before it offers anything:
//
//   - an account that already has a username: "You're signed in as @<name>.
//     Claim these builds with this account?", "Claim with @<name>" (the
//     claim sends NO username, so it is never renamed) and "Use a different
//     account" (signs out, back to the same ?t= link and nothing else);
//   - an admin: "You're signed in as an admin. Open this link in a private
//     window to test.", no claim button and no "Not interested" (it would
//     delete the creator's drafts), and the note box's "Not interested? One
//     click below deletes everything we drafted." reads "Admin preview: this
//     is what @<handle> sees. Claiming and deleting are turned off for admin
//     accounts." — creators keep the original; a server refusal
//     (admin_cannot_claim) lands on the same words;
//   - an account with no username yet (a new Google account): the username
//     field, as before.
// And when the account cannot be read, the page says so instead of guessing.
//
// The server holds the same three rules (creator-claim's claim action), and
// scripts/signup-functions.test.mjs pins those. This file runs the page's
// real inline script (scripts/_creator-page-harness.mjs). Fake people only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, settle, optInRe, HANDLE, SIGNED_IN } from './_creator-page-harness.mjs';

const claims = (p) => p.invokes.filter((i) => i[0] === 'creator-claim' && i[1].action === 'claim');
const card = (p) => p.els.card.innerHTML;

test('an account with a username: asked, never offered a new name, and the claim keeps the name', async () => {
  const p = loadPage({ session: SIGNED_IN, ownUsername: 'test_builder_b' });
  await settle();
  const html = card(p);
  assert.match(html, /You're signed in as <strong>@test_builder_b<\/strong>\. Claim these builds with this account\?/);
  assert.match(html, /id="claim-btn-text">Claim with @test_builder_b</);
  assert.match(html, /<button class="btn-secondary" id="switch-btn" onclick="switchAccount\(\)">Use a different account<\/button>/);
  assert.doesNotMatch(html, /id="un-input"/, 'a username field was offered to an account that has one');
  assert.ok(html.indexOf('id="claim-btn"') < html.indexOf('id="switch-btn"'), 'the two buttons are out of order');
  assert.match(html, optInRe('marketing'), 'the opt-in lost its original words, its link, or is ticked');
  // Their page is under their own name, not the handle.
  assert.equal(html.match(/id="note-username">([^<]*)/)[1], 'test_builder_b');
  assert.match(p.els['hero-title'].textContent, /^@test_builder_b — /);

  // The agreement still comes first.
  assert.equal(p.els['claim-btn'].disabled, true);
  p.els.consent.checked = true;
  p.ctx.refreshClaimState();
  assert.equal(p.els['claim-btn'].disabled, false);
  await p.ctx.handleClaim();
  await settle();
  assert.equal(claims(p).length, 1);
  assert.equal('username' in claims(p)[0][1], false, 'the claim asked to write a name over theirs');
});

test('a name from the URL (&u=) never reaches an account that has one', async () => {
  const p = loadPage({ session: SIGNED_IN, ownUsername: 'test_builder_b', search: '?t=FAKEFAKEFAKEFAKE&u=test_builder_c' });
  await settle();
  assert.match(card(p), /Claim with @test_builder_b/);
  p.els.consent.checked = true;
  await p.ctx.handleClaim();
  await settle();
  assert.equal('username' in claims(p)[0][1], false);
});

test('"Use a different account" signs out and returns to the same ?t= link, token only', async () => {
  const p = loadPage({ session: SIGNED_IN, ownUsername: 'test_builder_b', search: '?t=FAKEFAKEFAKEFAKE&u=test_builder_c' });
  await settle();
  await p.ctx.switchAccount();
  assert.deepEqual(p.auth.filter((a) => a[0] === 'signOut').length, 1, 'not signed out');
  assert.equal(p.replaced.at(-1), '/gunforma-creator.html?t=FAKEFAKEFAKEFAKE');
  assert.equal(p.reloads.length, 1);
  assert.equal(claims(p).length, 0);
});

test('an admin: the private-window message, and no way to claim', async () => {
  const p = loadPage({ session: SIGNED_IN, ownUsername: 'test_admin', ownRole: 'admin' });
  await settle();
  const html = card(p);
  assert.match(html, /You're signed in as an admin\. Open this link in a private window to test\./);
  for (const id of ['claim-btn', 'un-input', 'consent', 'switch-btn']) {
    assert.doesNotMatch(html, new RegExp('id="' + id + '"'), 'an admin was shown #' + id);
  }
  assert.doesNotMatch(html, /Claim with @/);
  assert.doesNotMatch(html, /askDecline|delete this page/, 'an admin can delete the creator\'s drafts');
  // The note box says what the admin is looking at, never "one click below deletes".
  assert.match(html, new RegExp('Admin preview: this is what @' + HANDLE + ' sees\\. Claiming and deleting are turned off for admin accounts\\.</div>'));
  assert.doesNotMatch(html, /One click below deletes/);
  assert.equal(claims(p).length, 0);
});

test('the server refusing an admin (admin_cannot_claim) lands on the same words', async () => {
  // The page thought it was a plain account (say the role changed meanwhile).
  const p = loadPage({ session: SIGNED_IN, ownUsername: 'test_builder_b', claim: { error: 'admin_cannot_claim' } });
  await settle();
  p.els.consent.checked = true;
  await p.ctx.handleClaim();
  await settle();
  assert.match(card(p), /You're signed in as an admin\. Open this link in a private window to test\./);
  assert.doesNotMatch(card(p), /id="claim-btn"|id="consent"|askDecline/, 'the claim button stayed');
});

test('an account with no username yet gets the username field, as before', async () => {
  const p = loadPage({ session: SIGNED_IN, ownUsername: null });
  await settle();
  const html = card(p);
  assert.match(html, /id="un-input"/);
  assert.equal(p.els['un-input'].value, HANDLE);
  assert.match(html, /id="claim-btn-text">Claim my build</);
  assert.doesNotMatch(html, /signed in as an admin|Claim with @/);
  assert.match(html, /askDecline\(\)">Not interested — delete this page/, 'a creator lost the way to say no');
  assert.match(html, /Not interested\? One click below deletes everything we drafted\.<\/div>/);
  assert.doesNotMatch(html, /Admin preview/);
  assert.ok(html.indexOf('id="un-input"') < html.indexOf('id="claim-btn"'));
});

test('an account that cannot be read: said plainly, nothing to claim with', async () => {
  const p = loadPage({ session: SIGNED_IN, profileFails: true });
  await settle();
  const html = card(p);
  assert.match(html, /couldn't check your account/);
  assert.match(html, /Use a different account/);
  assert.doesNotMatch(html, /id="claim-btn"|id="un-input"/);
});

test('signed out: none of the signed-in screens', async () => {
  const p = loadPage();
  await settle();
  assert.doesNotMatch(card(p), /signed in as|Use a different account|Admin preview/i);
  assert.match(card(p), /Not interested\? One click below deletes everything we drafted\.<\/div>/);
  assert.equal(p.lookups.filter((l) => l[1] === 'get_my_profile').length, 0, 'asked who is signed in with nobody signed in');
});
