// The creator claim page's one sign-up form, signed out (gunforma-creator.html,
// 2026-12-06): Google, "or", Username, E-mail, Password, one agreement box,
// Turnstile, "Claim my build". The account is created AND the invite claimed
// in one server call (creator-claim's signup_and_claim); the email is
// confirmed afterwards.
//
// Runs the page's real inline script (scripts/_creator-page-harness.mjs) and
// holds it to:
//   - every field error under its own field, never a page banner, and a form
//     with one sends nothing
//   - "At least 8 characters" always shown, green once met
//   - the opt-in, in its original words with the Privacy Policy link
//     (OPT_IN_TEXT in the harness), under the agreement,
//     UNTICKED, sent as marketing_consent (false unless ticked)
//   - the server's answers land where they belong: email_exists under the
//     e-mail with "You already have an account. Sign in to claim",
//     password_short under the password, username_taken at the username,
//     captcha_failed under Turnstile, rate_limited (and anything unknown)
//     right above the button
//   - on ANY error the button resets (enabled, "Claim my build", no spinner)
//     and Turnstile is reset — its token is single-use
//   - success: the completion screen, word for word, with "View your build"
//     to /u/<username>, and ?t= gone from the address bar
//   - "Resend email" and "Wrong email? Fix it" go to account-signup with the
//     completion secret; the server's rate limit reads as words
// Fake people only — the repo is public.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage, settle, fillSignup, optInRe, HANDLE } from './_creator-page-harness.mjs';

const sentClaims = (p) => p.invokes.filter((i) => i[1].action === 'signup_and_claim');
const errText = (p, f) => (p.els['err-' + f] && p.els['err-' + f].innerHTML) || '';
function buttonReset(p, label = 'Claim my build') {
  assert.equal(p.els['su-btn'].disabled, false, 'the button stayed disabled');
  assert.equal(p.els['su-btn-text'].textContent, label);
  assert.equal(p.els['su-spinner'].classList.contains('show'), false, 'the spinner kept spinning');
}

test('field errors sit under their fields, and nothing is sent', async () => {
  const p = loadPage();
  await settle();
  fillSignup(p, { email: 'not-an-email', password: 'short', legal: false, captcha: '' });
  await p.ctx.handleEmailSubmit();
  await settle();
  assert.equal(sentClaims(p).length, 0);
  assert.match(errText(p, 'email'), /valid email/);
  assert.match(errText(p, 'password'), /at least 8 characters/);
  assert.match(errText(p, 'legal'), /Terms of Service and Builder Agreement/);
  assert.match(errText(p, 'captcha'), /verification/i);
  assert.equal(p.els['server-err'].textContent || '', '', 'a field error reached the server line');
  assert.equal((p.els['global-error'] && p.els['global-error'].textContent) || '', '', 'a field error reached the top of the page');
});

test('the opt-in: under the agreement, unticked, sent as marketing_consent', async () => {
  const p = loadPage();
  await settle();
  const card = p.els.card.innerHTML;
  assert.match(card, optInRe('su-marketing'));
  assert.ok(card.indexOf('id="su-legal"') < card.indexOf('id="su-marketing"') && card.indexOf('id="su-marketing"') < card.indexOf('id="ts-creator"'));
  fillSignup(p);
  await p.ctx.handleEmailSubmit();
  await settle();
  assert.equal(sentClaims(p)[0][1].marketing_consent, false, 'an unticked box sent a yes');
  const q = loadPage();
  await settle();
  fillSignup(q);
  q.els['su-marketing'].checked = true;
  await q.ctx.handleEmailSubmit();
  await settle();
  assert.equal(sentClaims(q)[0][1].marketing_consent, true);
});

test('"At least 8 characters" turns green when met', async () => {
  const p = loadPage();
  await settle();
  p.els['su-password'].value = 'seven77';
  p.ctx.onPasswordInput();
  assert.equal(p.els['pw-rule'].classList.contains('met'), false);
  p.els['su-password'].value = 'eight888';
  p.ctx.onPasswordInput();
  assert.equal(p.els['pw-rule'].classList.contains('met'), true);
});

test('server answers land under the field they are about; the button and Turnstile reset', async () => {
  const cases = [
    ['email_exists', (p) => assert.match(errText(p, 'email'), /You already have an account\. .*Sign in to claim/)],
    ['email_invalid', (p) => assert.match(errText(p, 'email'), /valid email/)],
    ['password_short', (p) => assert.match(errText(p, 'password'), /at least 8 characters/)],
    ['username_taken', (p) => { assert.equal(p.els['un-status'].textContent, 'Taken'); assert.equal(p.els['un-input'].className, 'field-input error'); }],
    ['captcha_failed', (p) => assert.match(errText(p, 'captcha'), /Verification failed/)],
    ['rate_limited', (p) => assert.match(p.els['server-err'].textContent, /Too many tries/)],
    ['signup_failed', (p) => assert.match(p.els['server-err'].textContent, /nothing was created/)],
  ];
  for (const [code, check] of cases) {
    const p = loadPage({ signup: { error: code } });
    await settle();
    fillSignup(p);
    await p.ctx.handleEmailSubmit();
    await settle();
    assert.equal(sentClaims(p).length, 1, code);
    check(p);
    buttonReset(p);
    assert.ok(p.resets.length >= 1, code + ': Turnstile was not reset');
    assert.equal((p.els['global-error'] && p.els['global-error'].textContent) || '', '', code + ' reached the top of the page');
    assert.notEqual(p.replaced.at(-1), '/gunforma-creator.html', code + ': the token left the address bar on a failure');
  }
});

test('"Sign in to claim" from the email_exists message switches the form to sign-in', async () => {
  const p = loadPage({ signup: { error: 'email_exists' } });
  await settle();
  fillSignup(p);
  await p.ctx.handleEmailSubmit();
  await settle();
  assert.match(errText(p, 'email'), /onclick="setEmailMode\('signin'\)"/);
  p.ctx.setEmailMode('signin');
  assert.equal(p.els['su-btn-text'].textContent, 'Sign in to claim');
  assert.equal(p.els['su-terms-field'].style.display, 'none');
});

test('success: the completion screen, word for word', async () => {
  const p = loadPage({ search: '?t=FAKEFAKEFAKEFAKE' });
  await settle();
  fillSignup(p, { email: 'builder.a@example.com' });
  await p.ctx.handleEmailSubmit();
  await settle();
  const html = p.els.card.innerHTML;
  assert.match(html, /<div class="state-title">Your build is live<\/div>/);
  assert.match(html, new RegExp('Thanks for joining Gunforma, @' + HANDLE + '!'));
  assert.match(html, /We sent a confirmation email to <strong id="done-email">builder\.a@example\.com<\/strong> to finish your registration\./);
  assert.match(html, /<div class="done-spam">Don't see it\? Check your spam or junk folder\.<\/div>/);
  assert.match(html, new RegExp('<a class="btn-submit" href="/u/' + HANDLE + '">View your build</a>'));
  assert.match(html, /Resend email<\/button> · <button[^>]*>Wrong email\? Fix it<\/button>/);
  assert.equal(p.replaced.at(-1), '/gunforma-creator.html', '?t= stayed in the address bar');
  // The page holds the secret in memory only.
  assert.equal(JSON.stringify(p.storage).includes('fake-completion-secret'), false);
  assert.equal(JSON.stringify(p.sstorage).includes('fake-completion-secret'), false);
});

test('Resend and Fix it carry the completion secret; the rate limit reads as words', async () => {
  let limited = false;
  const p = loadPage({ completion: (body) => (limited ? { error: 'rate_limited' } : { sent: true, email: body.email || 'builder.a@example.com' }) });
  await settle();
  fillSignup(p);
  await p.ctx.handleEmailSubmit();
  await settle();

  await p.ctx.resendEmail();
  const r = p.invokes.find((i) => i[1].action === 'resend');
  assert.equal(r[0], 'account-signup');
  assert.equal(r[1].secret, 'fake-completion-secret-0000000000');
  assert.match(p.els['done-status'].textContent, /Sent again to builder\.a@example\.com/);

  p.ctx.showFixEmail();
  p.els['fix-email'].value = 'builder.b@example.com';
  await p.ctx.submitFixEmail();
  const f = p.invokes.find((i) => i[1].action === 'fix_email');
  assert.deepEqual([f[0], f[1].secret, f[1].email], ['account-signup', 'fake-completion-secret-0000000000', 'builder.b@example.com']);
  assert.equal(p.els['done-email'].textContent, 'builder.b@example.com');

  limited = true;
  await p.ctx.resendEmail();
  assert.match(p.els['done-status'].textContent, /asked a few times already/);
  p.ctx.showFixEmail();
  p.els['fix-email'].value = 'builder.c@example.com';
  await p.ctx.submitFixEmail();
  assert.match(p.els['err-fix'].innerHTML, /asked a few times already/);

  // The same address, or not an address: refused here, nothing sent.
  const before = p.invokes.length;
  p.els['fix-email'].value = 'builder.b@example.com';
  await p.ctx.submitFixEmail();
  p.els['fix-email'].value = 'nope';
  await p.ctx.submitFixEmail();
  assert.equal(p.invokes.length, before);
});

test('show password: the shared eye toggle switches the field between hidden and shown', async () => {
  // js/password-toggle.js is the one copy, shared with sign-in and sign-up.
  const p = loadPage({ modules: ['js/password-toggle.js'] });
  await settle();
  const card = p.els.card.innerHTML;
  assert.match(card, /<div class="field-input-wrap"><input class="field-input" id="su-password" type="password"[^>]*\/><button type="button" class="field-toggle-visibility" id="su-password-toggle" onclick="togglePasswordVisibility\('su-password', this\)" aria-label="Show password"><svg /);
  // The hint sits below the field, outside the wrapper the button is placed in.
  assert.ok(card.indexOf('id="su-password-toggle"') < card.indexOf('</div><div class="pw-rule" id="pw-rule">'), 'the eye is not inside the field wrapper, above the hint');
  const input = p.els['su-password'];
  const btn = p.els['su-password-toggle'];
  assert.equal(input.type, 'password');
  p.ctx.togglePasswordVisibility('su-password', btn);
  assert.equal(input.type, 'text');
  assert.equal(btn.getAttribute('aria-label'), 'Hide password');
  p.ctx.togglePasswordVisibility('su-password', btn);
  assert.equal(input.type, 'password');
  assert.equal(btn.getAttribute('aria-label'), 'Show password');
  // No page carries its own copy any more.
  const fs = await import('node:fs');
  for (const f of ['gunforma-creator.html', 'gunforma-signin.html', 'gunforma-signup.html']) {
    const src = fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /function togglePasswordVisibility/, f + ' holds its own copy of the toggle');
    assert.match(src, /<script src="js\/password-toggle\.js"><\/script>/, f + ' does not load js/password-toggle.js');
    // One tap target everywhere: 44x44, flush right, centred on the field,
    // and the input padded clear of it.
    const rule = (src.match(/\.field-toggle-visibility \{[^}]*\}/) || [''])[0];
    for (const decl of ['top: 50%', 'right: 0', 'transform: translateY(-50%)', 'width: 44px', 'height: 44px', 'padding: 0']) {
      assert.ok(rule.includes(decl + ';'), f + ': the eye button is missing "' + decl + '"');
    }
    assert.match(src, /\.field-input-wrap \.field-input \{ padding-right: 48px;/, f + ': the password input is not padded clear of the 44px button');
  }
});
