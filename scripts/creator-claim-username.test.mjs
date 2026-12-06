// The creator claim's editable username (gunforma-creator.html, 2026-12-05),
// run as the browser runs it: the page's inline script in a vm context with
// a fake DOM that understands the ids in its innerHTML, and a recording
// supabase client. Asserts on what the page SHOWS and what it SENDS. The
// server half — the same refusals in the database, and the handle staying
// reserved — is supabase/tests/creator-claim-username.sql.
//
// Pins:
//   - the Username field sits above the sign-in and the claim, pre-filled
//     with the invite handle, which reads Available without a lookup (it is
//     held FOR them); the name the signed-in account already has does too
//   - the live preview "Your page will be gunforma.com/u/<name>", the hero
//     title, the card's handle and the note box follow what they type; the
//     button says "Claim my build" whatever the name
//   - the same rules as the other username forms: 3–24 letters, numbers and
//     underscores ("Invalid"); "Taken" for an existing profile (case-
//     insensitive, "_" escaped for ilike) or a name username_is_held() says
//     is held; a free name "Available"
//   - the Claim button needs consent AND an available name
//   - the default claim sends NO username (the old request, byte for byte);
//     a chosen one is sent, and the success state uses the name the SERVER
//     wrote; username_taken / username_invalid show inline, at the field
//   - the chosen name survives the sign-in round trip as &u= in the return
//     address (nothing stored), for this invite only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, settle, type, status, confirmBoth, HANDLE, SIGNED_IN } from './_creator-page-harness.mjs';


test('pre-filled with the invite handle, available without a lookup, everything names it', async () => {
  const p = loadPage();
  await settle();
  assert.equal(p.els['un-input'].value, HANDLE);
  assert.equal(status(p), 'Available ✓');
  assert.equal(p.lookups.filter((l) => l[0] === 'profiles' || l[0] === 'rpc').length, 0, 'their own handle needs no lookup');
  assert.match(p.els['un-preview'].innerHTML, /gunforma\.com\/u\/<strong>test_builder_a<\/strong>/);
  assert.match(p.els['hero-title'].textContent, /^@test_builder_a — /);
  // Signed out, in the order Alex set: Google, "or", Username, E-mail,
  // Password, the agreement box, Turnstile, the button.
  const card = p.els.card.innerHTML;
  const order = ['btn-google', 'or-rule', 'id="un-input"', 'id="su-email"', 'id="su-password"', 'id="pw-rule"', 'id="su-legal"', 'id="ts-creator"', 'id="server-err"', 'id="su-btn"'];
  const at = order.map((k) => card.indexOf(k));
  assert.ok(at.every((i) => i >= 0), 'missing: ' + order.filter((k, i) => at[i] < 0).join(', '));
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'out of order: ' + order.join(' < '));
  assert.match(card, /id="pw-rule"[^>]*>At least 8 characters</);
  assert.doesNotMatch(card, /confirm-password|Confirm password/i);
});

test('signed in: the field is above the claim, and the button follows the name', async () => {
  const p = loadPage({ session: SIGNED_IN });
  await settle();
  const card = p.els.card.innerHTML;
  assert.ok(card.indexOf('id="un-input"') < card.indexOf('id="claim-btn"'));
  assert.match(card, /id="claim-btn-text">Claim my build</);
  await type(p, 'test_builder_c');
  assert.match(p.els.card.innerHTML, /id="claim-btn-text">Claim my build</);
  assert.equal(p.els['hero-title'].textContent, '@test_builder_c — this page is yours if you want it');
  assert.equal(p.els['cr-handle'].textContent, '@test_builder_c');
  assert.equal(p.els['note-username'].textContent, 'test_builder_c');
  assert.match(p.els['un-preview'].innerHTML, /gunforma\.com\/u\/<strong>test_builder_c<\/strong>/);
});

test('the rules: invalid, taken by a profile (any case), held by an invite, free', async () => {
  const p = loadPage({ profiles: ['Someone_Else'], held: ['other_creator'] });
  await settle();
  for (const bad of ['ab', 'bad-name', 'has space', 'a'.repeat(25)]) {
    await type(p, bad);
    assert.equal(status(p), 'Invalid', bad);
    assert.equal(p.ctx.USERNAME_OK, false);
  }
  await type(p, 'someone_else');
  assert.equal(status(p), 'Taken');
  const ilike = p.lookups.filter((l) => l[0] === 'profiles').pop()[1].find((f) => f[0] === 'ilike');
  assert.equal(ilike[2], 'someone\\_else', '"_" escaped for ilike');
  await type(p, 'other_creator');
  assert.equal(status(p), 'Taken');
  assert.ok(p.lookups.some((l) => l[0] === 'rpc' && l[1] === 'username_is_held' && l[2].p_username === 'other_creator'));
  await type(p, 'fresh_name');
  assert.equal(status(p), 'Available ✓');
  assert.equal(p.ctx.USERNAME_OK, true);
  await type(p, 'Test_Builder_A');
  assert.equal(status(p), 'Available ✓', 'their own handle in another case');
});

test('the account\'s current username is theirs', async () => {
  const p = loadPage({ session: SIGNED_IN, ownUsername: 'test_builder_x', profiles: ['test_builder_x'] });
  await settle();
  await type(p, 'test_builder_x');
  assert.equal(status(p), 'Available ✓');
});

test('Claim needs consent AND an available name', async () => {
  const p = loadPage({ session: SIGNED_IN, profiles: ['taken_one'] });
  await settle();
  assert.equal(p.els['claim-btn'].disabled, true, 'no consent yet');
  confirmBoth(p);
  assert.equal(p.els['claim-btn'].disabled, false);
  await type(p, 'taken_one');
  assert.equal(p.els['claim-btn'].disabled, true, 'a taken name');
  await type(p, 'x');
  assert.equal(p.els['claim-btn'].disabled, true, 'an invalid name');
  await type(p, 'free_one');
  assert.equal(p.els['claim-btn'].disabled, false);
});

test('the default claim sends no username; success names the handle', async () => {
  const p = loadPage({ session: SIGNED_IN });
  await settle();
  confirmBoth(p);
  await p.ctx.handleClaim();
  await settle();
  const sent = p.invokes.find((i) => i[1].action === 'claim')[1];
  assert.deepEqual(Object.keys(sent).sort(), ['action', 'agreement_version', 'token'], 'an unticked opt-in must send nothing');
  assert.equal(p.els['hero-title'].textContent, 'Welcome to Gunforma, @test_builder_a');
  assert.match(p.els.card.innerHTML, /href="\/u\/test_builder_a"/);
});

test('a chosen name is sent; success uses the name the server wrote', async () => {
  const p = loadPage({ session: SIGNED_IN });
  await settle();
  await type(p, 'test_builder_c');
  confirmBoth(p);
  await p.ctx.handleClaim();
  await settle();
  const sent = p.invokes.find((i) => i[1].action === 'claim')[1];
  assert.equal(sent.username, 'test_builder_c');
  assert.equal(p.els['hero-title'].textContent, 'Welcome to Gunforma, @test_builder_c');
  assert.match(p.els.card.innerHTML, /href="\/u\/test_builder_c"/);
});

test('an older creator-claim that wrote the handle: the page says the handle', async () => {
  const p = loadPage({ session: SIGNED_IN, claim: { handle: HANDLE, build_ids: ['b1'] } });
  await settle();
  await type(p, 'test_builder_c');
  confirmBoth(p);
  await p.ctx.handleClaim();
  await settle();
  assert.equal(p.els['hero-title'].textContent, 'Welcome to Gunforma, @test_builder_a');
});

test('username_taken and username_invalid from the server show at the field', async () => {
  for (const [code, word] of [['username_taken', 'Taken'], ['username_invalid', 'Invalid']]) {
    const p = loadPage({ session: SIGNED_IN, claim: { error: code } });
    await settle();
    await type(p, 'test_builder_c');
    confirmBoth(p);
    await p.ctx.handleClaim();
    await settle();
    assert.equal(status(p), word, code);
    assert.equal(p.els['un-input'].className, 'field-input error');
    assert.equal(p.els['claim-btn'].disabled, true, code + ': cannot re-send the same name');
    assert.equal(p.els['claim-btn-text'].textContent, 'Claim my build');
    assert.equal(p.els['server-err'].textContent || '', '', code + ' is not a page-level error');
    assert.equal((p.els['global-error'] && p.els['global-error'].textContent) || '', '');
  }
});

test('the choice survives the sign-in round trip in the return address, for this invite only', async () => {
  const p = loadPage();
  await settle();
  await type(p, 'test_builder_c');
  assert.equal(p.replaced.at(-1), '/gunforma-creator.html?t=FAKEFAKEFAKEFAKE&u=test_builder_c', 'the address bar carries the choice');
  assert.equal(p.storage.gf_creator_username, undefined, 'nothing stored');
  // Back from Google, signed in, at the return address: the field still says what they chose.
  const back = loadPage({ session: SIGNED_IN, search: '?t=FAKEFAKEFAKEFAKE&u=test_builder_c' });
  await settle();
  assert.equal(back.els['un-input'].value, 'test_builder_c');
  // A stored choice from the old page is never read, and is deleted.
  const old = loadPage({ stored: { gf_creator_username: JSON.stringify({ handle: HANDLE, username: 'nope_name' }) } });
  await settle();
  assert.equal(old.els['un-input'].value, HANDLE);
  assert.equal(old.storage.gf_creator_username, undefined);
  // A malformed &u= is ignored.
  const bad = loadPage({ search: '?t=FAKEFAKEFAKEFAKE&u=no%20way!' });
  await settle();
  assert.equal(bad.els['un-input'].value, HANDLE);
});

test('signed in: the opt-in is unticked and sent only when ticked', async () => {
  const p = loadPage({ session: SIGNED_IN });
  await settle();
  assert.match(p.els.card.innerHTML, /<input type="checkbox" id="marketing"\/><label for="marketing">Email me new builds and part deals\.<\/label>/);
  assert.equal(p.els.marketing.checked, false);
  confirmBoth(p);
  p.els.marketing.checked = true;
  await p.ctx.handleClaim();
  await settle();
  assert.equal(p.invokes.find((i) => i[1].action === 'claim')[1].marketing_consent, true);
});
