// js/invite-dm.js — the invite DM and the Instagram → Gunforma handle rule,
// once, for the two admin pages that hand Alex a claim link:
// gunforma-admin-post.html (Post a Build's "Invite the builder") and
// gunforma-admin-outreach.html (Copy link on every unclaimed person).
//
// A plain <script> global (window.InviteDm). It holds words and string
// rules only: it never sees a token except inside the url it is handed, and
// it stores nothing.
//
// The creator wording is Alex's (2026-12-05), and it matches the creator
// invite email in supabase/functions/_shared/email.ts (creatorNote) — change
// both together. The email-invite wording is the older one, for the people
// who already have an email-style invite (their build is public under a
// pre-made account, so "private until you claim it" would not be true).
(function (global) {
  'use strict';

  var HANDLE_RE = /^[a-zA-Z0-9_]{3,24}$/;   // profiles_username_check, creator-invite's

  // "@test.builder.a", "test.builder.a", "https://www.instagram.com/test.builder.a/?hl=en"
  // → { ig: 'test.builder.a', handle: 'test_builder_a', url: 'https://instagram.com/test.builder.a' }.
  // Instagram allows dots; a Gunforma username does not, so a dot becomes an
  // underscore — and the page shows the result, so nothing is changed unseen.
  function fromInstagram(raw) {
    var s = String(raw == null ? '' : raw).trim();
    var m = s.match(/instagram\.com\/([^/?#\s]+)/i);
    if (m) s = m[1];
    s = s.replace(/^@+/, '').trim().toLowerCase();
    if (!s) return { ig: '', handle: '', url: '', ok: false, error: '' };
    if (!/^[a-z0-9._]{1,30}$/.test(s)) {
      return { ig: s, handle: '', url: '', ok: false, error: 'An Instagram handle is letters, numbers, dots and underscores.' };
    }
    var handle = s.replace(/\./g, '_');
    var out = { ig: s, handle: handle, url: 'https://instagram.com/' + s, ok: HANDLE_RE.test(handle), error: '' };
    if (!out.ok) {
      out.error = handle.length < 3 ? 'Too short for a Gunforma username (3 at least).'
                : handle.length > 24 ? 'Too long for a Gunforma username (24 at most).'
                : 'Not a valid Gunforma username.';
    }
    return out;
  }

  function buildPhrase(names) {
    var list = (names || []).filter(Boolean);
    if (!list.length) return 'build';
    if (list.length === 1) return list[0];
    return list[0] + ' (and ' + (list.length - 1) + ' more)';
  }

  // The creator invite: private draft, a password, live under @handle.
  // greet is who the DM is to (their Instagram handle when known); handle is
  // the Gunforma username the account will carry.
  function creatorMessage(greet, handle, buildNames, url) {
    var g = String(greet || handle || '').replace(/^@/, '');
    return 'Hey ' + (g ? '@' + g : 'there') + ', I put your ' + buildPhrase(buildNames) + ' up on Gunforma. ' +
      'It\'s private until you claim it: pick a password and it goes live under @' + String(handle || g).replace(/^@/, '') + '. ' +
      'Takes about 30 seconds: ' + url;
  }

  // The email-style invite (the four people who already have one).
  function emailInviteMessage(name, buildNames, url) {
    return 'Hey ' + (name || 'there') + ', I put your ' + buildPhrase(buildNames) + ' up on Gunforma. ' +
      'It\'s under your name, but your name won\'t show on it until you claim it. ' +
      'Takes about 30 seconds: ' + url;
  }

  global.InviteDm = {
    HANDLE_RE: HANDLE_RE,
    fromInstagram: fromInstagram,
    buildPhrase: buildPhrase,
    creatorMessage: creatorMessage,
    emailInviteMessage: emailInviteMessage,
  };
})(typeof window !== 'undefined' ? window : globalThis);
