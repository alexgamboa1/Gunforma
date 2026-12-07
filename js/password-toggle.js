// js/password-toggle.js — the eye button on a password field (2026-12-07).
// One copy for every page that has one: gunforma-signin.html,
// gunforma-signup.html and gunforma-creator.html. Before this file the
// sign-in and sign-up pages each held an identical inline copy; the creator
// claim page needed a third, so the function moved here instead.
//
// Markup it expects (the button's onclick names the input):
//   <div class="field-input-wrap">
//     <input class="field-input" type="password" id="password" …/>
//     <button type="button" class="field-toggle-visibility"
//       onclick="togglePasswordVisibility('password', this)" aria-label="Show password">…eye svg…</button>
//   </div>
// scripts/check-script-order.mjs holds every page that calls it to loading it.

// Toggle a password input between masked and visible. Swaps the eye icon and
// the aria-label so screen readers stay in sync with what's on screen.
function togglePasswordVisibility(inputId, btn) {
  var input = document.getElementById(inputId);
  var isHidden = input.type === 'password';
  input.type = isHidden ? 'text' : 'password';
  btn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
  btn.innerHTML = isHidden
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-11-8-11-8a18.5 18.5 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z"/><circle cx="12" cy="12" r="3"/></svg>';
}
