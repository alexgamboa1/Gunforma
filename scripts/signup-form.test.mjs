// The plain sign-up page (gunforma-signup.html, 2026-12-06): the same simple
// form as the creator claim — Google, "or", Username, E-mail, Password with
// its one rule, one agreement box, Turnstile, the button — with no confirm-
// password field and no second checkbox. The account is made by
// account-signup on the server; email confirmation STAYS required.
//
// Runs the page's real inline scripts (scripts/_creator-page-harness.mjs,
// with js/safe-next.js) and holds it to:
//   - the field order, "At least 8 characters" always shown (green once met),
//     and none of the removed fields (confirm password, the strength meter);
//     the marketing opt-in back as a second box, in its original words with
//     the Privacy Policy link (OPT_IN_TEXT in the harness), UNTICKED, sent as
//     marketing_consent (false unless ticked)
//   - every error under its own field, never a page banner; a form with one
//     sends nothing
//   - the browser never signs up by itself: one account-signup call, with
//     ?next= passed along only when js/safe-next.js accepted it
//   - email_exists under the e-mail: "You already have an account. Sign in"
//   - on any error the button resets and Turnstile resets
//   - success: "Registration complete" word for word, a Home button, and
//     Resend / Fix it through account-signup with the completion secret,
//     their rate limit read as words
// Fake people only — the repo is public.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPage, settle, optInRe, el } from './_creator-page-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = fs.readFileSync(path.join(ROOT, 'gunforma-signup.html'), 'utf8');
const open = (o = {}) => loadPage({ file: 'gunforma-signup.html', search: '', modules: ['js/safe-next.js'], ...o });
const calls = (p) => p.invokes.filter((i) => i[0] === 'account-signup' && i[1].action === 'signup');
const err = (p, f) => (p.els['err-' + f] && p.els['err-' + f].innerHTML) || '';

async function fill(p, { username = 'test_builder_a', email = 'builder.a@example.com', password = 'longenough1', legal = true, captcha = 'captcha-fake' } = {}) {
  p.els.username.value = username;
  p.ctx.onUsernameInput();
  for (const fn of p.timers.splice(0)) await fn();
  await settle();
  p.els.email.value = email;
  p.els.password.value = password;
  p.els.legal.checked = legal;
  p.els['ts-signup'].dataset.widgetId = captcha ? 'w1' : '';
  p.ctx.turnstile.getResponse = () => captcha || '';
}

test('the form, in order, with one password rule and one checkbox', () => {
  const order = ['class="btn-google"', 'Continue with Google', 'class="or-divider"', 'id="username"', 'id="email"', 'id="password"', 'id="pw-rule"', 'id="legal"', 'id="ts-signup"', 'id="server-err"', 'id="submit-btn"'];
  const at = order.map((k) => SRC.indexOf(k));
  assert.ok(at.every((i) => i >= 0), 'missing: ' + order.filter((k, i) => at[i] < 0).join(', '));
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'out of order');
  assert.match(SRC, /id="pw-rule">At least 8 characters</);
  assert.match(SRC, /I'm 18 or older and agree to the <a href="terms-of-service\.html"[^>]*>Terms of Service<\/a> and <a href="builder-agreement\.html"[^>]*>Builder Agreement<\/a>/);
  assert.equal((SRC.match(/type="checkbox"/g) || []).length, 2, 'the agreement and the opt-in');
  assert.match(SRC, optInRe('marketing'), 'the opt-in, word for word with its Privacy Policy link, unticked');
  assert.ok(SRC.indexOf('id="legal"') < SRC.indexOf('id="marketing"') && SRC.indexOf('id="marketing"') < SRC.indexOf('id="ts-signup"'), 'the opt-in sits under the agreement');
  assert.doesNotMatch(SRC, /confirm-password|strength-fill|global-error|gf_pending_confirm|sb\.auth\.signUp/);
});

test('"At least 8 characters" turns green when met', async () => {
  const p = open();
  await settle();
  p.els.password.value = 'seven77'; p.ctx.onPasswordInput();
  assert.equal(p.els['pw-rule'].classList.contains('met'), false);
  p.els.password.value = 'eight888'; p.ctx.onPasswordInput();
  assert.equal(p.els['pw-rule'].classList.contains('met'), true);
});

test('field errors sit under their fields, and nothing is sent', async () => {
  const p = open();
  await settle();
  await fill(p, { username: 'x', email: 'nope', password: 'short', legal: false, captcha: '' });
  await p.ctx.handleSignUp();
  await settle();
  assert.equal(calls(p).length, 0);
  assert.equal(p.els['username-status'].textContent, 'Invalid');
  assert.match(p.els['username-help'].textContent, /3–24 characters/);
  assert.match(err(p, 'email'), /valid email/);
  assert.match(err(p, 'password'), /at least 8 characters/);
  assert.match(err(p, 'legal'), /Terms of Service and Builder Agreement/);
  assert.match(err(p, 'captcha'), /verification/i);
  assert.equal(p.els['server-err'].textContent || '', '');
});

test('one account-signup call; ?next= only when the rule accepts it', async () => {
  const p = open({ search: '?next=%2Fgunforma-armory.html' });
  await settle();
  await fill(p);
  await p.ctx.handleSignUp();
  await settle();
  const c = calls(p);
  assert.equal(c.length, 1);
  assert.deepEqual(c[0][1], { action: 'signup', username: 'test_builder_a', email: 'builder.a@example.com', password: 'longenough1', terms: true, captcha_token: 'captcha-fake', marketing_consent: false, next: '/gunforma-armory.html' });
  assert.equal(p.auth.filter((a) => a[0] === 'signUp').length, 0, 'the browser signed up by itself');

  const q = open({ search: '?next=' + encodeURIComponent('//evil.example') });
  await settle();
  await fill(q);
  await q.ctx.handleSignUp();
  await settle();
  assert.equal('next' in calls(q)[0][1], false, 'a refused next was forwarded');
});

test('the opt-in: unticked sends marketing_consent false; ticked sends true', async () => {
  const p = open();
  await settle();
  assert.equal(p.els.marketing.checked, false, 'ticked for them');
  await fill(p);
  p.els.marketing.checked = true;
  await p.ctx.handleSignUp();
  await settle();
  assert.equal(calls(p)[0][1].marketing_consent, true);
});

test('server answers land under their fields; the button and Turnstile reset', async () => {
  const cases = [
    ['email_exists', (p) => assert.match(err(p, 'email'), /You already have an account\. <a href="gunforma-signin\.html">Sign in<\/a>/)],
    ['password_short', (p) => assert.match(err(p, 'password'), /at least 8 characters/)],
    ['username_taken', (p) => assert.equal(p.els['username-status'].textContent, 'Taken')],
    ['captcha_failed', (p) => assert.match(err(p, 'captcha'), /Verification failed/)],
    ['rate_limited', (p) => assert.match(p.els['server-err'].textContent, /Too many tries/)],
    ['signup_failed', (p) => assert.match(p.els['server-err'].textContent, /nothing was created/)],
  ];
  for (const [code, check] of cases) {
    const p = open({ signup: { error: code } });
    await settle();
    await fill(p);
    await p.ctx.handleSignUp();
    await settle();
    check(p);
    assert.equal(p.els['submit-btn'].disabled, false, code);
    assert.equal(p.els['btn-text'].textContent, 'Create account', code);
    assert.equal(p.els.spinner.classList.contains('show'), false, code);
    assert.ok(p.resets.length >= 1, code + ': Turnstile was not reset');
    assert.equal(p.els['success-state'].classList.contains('show'), false, code);
  }
});

test('success: "Registration complete", Home, and Resend / Fix it with the secret', async () => {
  let limited = false;
  const p = open({ completion: (body) => (limited ? { error: 'rate_limited' } : { sent: true, email: body.email || 'builder.a@example.com' }) });
  await settle();
  await fill(p);
  await p.ctx.handleSignUp();
  await settle();
  assert.equal(p.els['success-state'].classList.contains('show'), true);
  assert.equal(p.els['success-email'].textContent, 'builder.a@example.com');
  assert.match(SRC, /<div class="success-title">Registration complete<\/div>\s*<div class="success-sub">We sent a confirmation email to <span class="success-email" id="success-email"><\/span>\.<\/div>\s*<div class="done-spam">Don't see it\? Check your spam or junk folder\.<\/div>\s*<a class="btn-submit done-home" href="\/">Home<\/a>/);
  assert.match(SRC, />Resend email<\/button> · <button[^>]*>Wrong email\? Fix it<\/button>/);

  await p.ctx.resendEmail();
  const r = p.invokes.find((i) => i[1].action === 'resend');
  assert.deepEqual([r[0], r[1].secret], ['account-signup', 'fake-completion-secret-0000000000']);
  p.ctx.showFixEmail();
  p.els['fix-email'].value = 'builder.b@example.com';
  await p.ctx.submitFixEmail();
  const f = p.invokes.find((i) => i[1].action === 'fix_email');
  assert.deepEqual([f[1].secret, f[1].email], ['fake-completion-secret-0000000000', 'builder.b@example.com']);
  assert.equal(p.els['success-email'].textContent, 'builder.b@example.com');

  limited = true;
  await p.ctx.resendEmail();
  assert.match(p.els['done-status'].textContent, /asked a few times already/);
  assert.equal(JSON.stringify(p.storage).includes('fake-completion-secret'), false, 'the secret was stored');
});

test('show password: the eye toggle switches the field between hidden and shown', async () => {
  assert.match(SRC, /<input class="field-input" type="password" id="password"[^>]*\/>\s*<button type="button" class="field-toggle-visibility" onclick="togglePasswordVisibility\('password', this\)" aria-label="Show password">/);
  const p = open({ modules: ['js/safe-next.js', 'js/password-toggle.js'] });
  await settle();
  p.els.password.type = 'password';   // as the markup above declares it
  const btn = el('pw-toggle', { 'aria-label': 'Show password' });
  p.ctx.togglePasswordVisibility('password', btn);
  assert.equal(p.els.password.type, 'text');
  assert.equal(btn.getAttribute('aria-label'), 'Hide password');
  p.ctx.togglePasswordVisibility('password', btn);
  assert.equal(p.els.password.type, 'password');
  assert.equal(btn.getAttribute('aria-label'), 'Show password');
});
