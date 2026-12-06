# Gunforma — operations reference

Written 2026-09-30. Everything here was verified against the live service on that
date, by query or by DNS lookup, not from memory. Where something is unverified it
says so.

**What this file is.** The configuration that lives *outside* the repo — Supabase
dashboard settings, Resend, Cloudflare DNS and Email Routing, GitHub secrets — and
which advisor findings are deliberately accepted. None of it is discoverable by
reading the code, and all of it can fail silently.

**What it is not.** `CLAUDE.md` is how the code works. The ops tracker (Claude
project artifact) is business judgment and weekly state. This file is the third
thing: where the switches are and what they are set to.

**Blocked from the web** by netlify.toml's `/claude/*` → 404 rule. Do not move it
to the repo root without adding a rule; root-level `.md` files are served.

---

## 1. The map — what owns what

| Concern | Owner | Where it is configured |
|---|---|---|
| Site hosting, deploys | Netlify | `netlify.toml`, deploys `main`, no staging |
| Database, auth, storage | Supabase `lagjjcpclvzrjlrswojt` | dashboard + `supabase/*.sql` |
| Outbound email | Resend, via Supabase custom SMTP | Supabase Auth → SMTP Settings |
| Auth email content | Supabase dashboard | Auth → Email Templates (mirrors in `scripts/`) |
| Inbound email | Cloudflare Email Routing | Cloudflare → Email |
| DNS | Cloudflare | nameservers `summer` / `mustafa`.ns.cloudflare.com |
| Scheduled jobs | GitHub Actions | `.github/workflows/` |

---

## 2. Email — outbound

Custom SMTP is **on**, through **Resend**, sending as **`build@gunforma.com`**.

**Rate limit: 30 new users per hour** (Supabase's default once custom SMTP is
configured). Fine for hand-sent invites; not fine for a public announcement. It is
raised under Auth → Rate Limits, not in Resend.

Three templates are live, and all three are configured **in the Supabase dashboard**.
The files in `scripts/` are versioned mirrors — editing them sends nothing. See
CLAUDE.md, "Auth emails live in the dashboard, not in this repo," for the full rule.

| Template | Fired by |
|---|---|
| Confirm signup | Supabase's sign-up / `resend({type:'signup'})` with the anon key, from the `account-signup` and `creator-claim` functions (since 2026-12-06 — both sign-up forms post to them) and `outreach-admin`'s Resend confirmation |
| Reset Password | `resetPasswordForEmail()` in `gunforma-signin.html` |
| Invite user | `admin.inviteUserByEmail()` in `launch-invite` AND `invite-builder` |

Magic Link, Change Email Address and Reauthentication are **unreachable** — nothing
in the codebase calls `signInWithOtp` or `verifyOtp`, and the only `updateUser` calls
set a password (`gunforma-claim.html`, and the reset form on `gunforma-signin.html`),
which sends no email. If an
email-change feature is ever added to the profile page, that template goes live as
Supabase's stock default: no logo, no brand, no warning.

There is **no build-approved notification email.** `notifications` is an in-app
inbox only — `kind in ('comment','reply','like')`, written by triggers on
`build_comments` and `build_fires`, rendered by `gunforma-notifications.html` and
the nav bell. Nothing in the system emails a user about anything except auth.

### The invite trap

An invite creates the auth user the moment it is sent, and `launch-invite` links the
build and its photo rows to that user in the same call — before the builder has
clicked anything.

**Never delete an invited user in the Supabase dashboard.** Three foreign keys cascade
from that delete, read from the live schema on 2026-10-05:

| | |
|---|---|
| `profiles.id → auth.users` | `ON DELETE CASCADE` |
| `builds.user_id → profiles` | `ON DELETE CASCADE` |
| `build_photos.user_id → auth.users` | `ON DELETE CASCADE` |

So deleting the user deletes their build and its photo rows. This section used to give
exactly that as the recovery for an expired invite ("delete the unconfirmed user,
re-run the invite"). It was written when an invite carried no build, and nobody came
back for it when `launch-invite` started linking one.

What to do instead, by case. Every command looks the build up in
`scripts/builders.json`, so the email must be in that file:

| What happened | Do this |
|---|---|
| The link expired, or they lost the email, and they have **not** claimed | `node scripts/launch-invites.js --resend <email>` — a fresh link to the same account. Nothing else changes. |
| The email is not reaching them (never opened), or you would rather DM them | `node scripts/launch-invites.js --link <email>` — the same fresh 7-day link as `--resend` (any earlier link dies), printed alone on stdout instead of emailed. Send it to that builder only: until they claim, it signs whoever opens it into their account. |
| The address was typed wrong, or the invite should not have gone out | `node scripts/launch-invites.js --release <email>` — the build goes back to having no owner, its photo rows go back to the admin, the unclaimed account is deleted. Then correct `builders.json` and run normally. |
| They clicked the link but never finished, or cannot get back in | Usually nothing to run. While they are still signed in, every page that loads `js/nav.js` shows "Finish claiming your build: pick a username →" (to `gunforma-complete-profile.html`, which marks the claim done), and a return to the claim page shows the form again. Signed out: re-clicking the link works for 7 days, `--link` gives them a fresh one, and **Forgot password?** works too. |
| Who has not claimed yet? | Run `node scripts/launch-invites.js` again. A plain run never emails anyone already invited; it prints each builder as claimed or not. |

`--resend`, `--link` and `--release` refuse a builder who has already claimed, with a
409 that says why; `--resend` and `--link` also refuse when the invite's build is not
the one `builders.json` pairs with that email. **`--release` also refuses any account
that has ever signed in** — it is for an invite nobody opened — so an invite that was
opened and then abandoned cannot be released by the script. `--release` moves everything off the account and reads it back before it
deletes the account, so a step that silently did nothing stops the delete.

`--resend` rests on one fact about Supabase that the tests cannot prove:
`inviteUserByEmail` re-sends to an existing **unconfirmed** address instead of refusing
it. That is how `supabase/auth` reads (`internal/api/invite.go`: an existing user is
refused only `if isConfirmed`). Until it has been watched once on a real address, treat
it as read, not verified.

**A failed send is a 502, not a warning** (since the DM-links PR): `launch-invite`
answers 502 with Resend's own error and the `--resend` / `--link` command when Resend
refuses the email or returns no message id; the row and the account are in place, so
either command repairs it. Every send logs one line to the function's logs — Resend's
message id or its error, never the address or the claim URL — and that id is what to
look up in Resend's dashboard to see delivered / bounced / spam. Invite and reminder
emails carry a plain-text part beside the HTML (`renderText()` in `_shared/email.ts`).

**The invite comes from Alex** (since 2026-12-04, after a test invite landed in Yahoo
Spam with its links disabled while Gmail filed it in Primary). From is
`Alex at Gunforma <alex@gunforma.com>`, Reply-To `alex@gunforma.com` — Cloudflare
Email Routing forwards it, so a builder's reply reaches a person. The subject is the
build's name ("Test P365 build is up on Gunforma"), the body is a short note with
the build's hero photo (through the Netlify Image CDN on gunforma.com), and the claim
URL is never printed. Auth email still goes as `build@gunforma.com` through Supabase's
SMTP; only `launch-invite` and `resend-claim` send through `_shared/email.ts`.

**One-click unsubscribe.** Every invite and reminder carries
`List-Unsubscribe: <https://…/functions/v1/invite-unsubscribe?i=<invite id>&s=<sig>>, <mailto:alex@gunforma.com?subject=unsubscribe>`
and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058). The signature is
an HMAC of the invite id keyed by the service-role key; the URL never carries the
claim token. A POST stamps `claim_invites.unsubscribed_at`; a GET never does (mail
scanners fetch every URL). After an opt-out, the reminder (`claim-status.js`, via
`resend-claim`'s service path) and an admin resend (`--resend`, or `resend-claim` by
email) are refused or skipped, saying why. `--link` still works — a DM is not an email
— and so does the claim page's own "send me a fresh link", which the builder asked for.
`invite-unsubscribe` is deployed with **`verify_jwt = false`** (`supabase/config.toml`),
because a mailbox provider POSTs with no apikey; the signature is the credential.
Rotating the service-role key invalidates every unsubscribe link already sent (the
mailto beside it still works).

Order, as always: deploy `launch-invite`, `resend-claim` and `invite-unsubscribe`
first, then `supabase db push --linked` for `*_claim_invites_unsubscribed.sql`. Until
the column exists every send still goes out (the opt-out read fails as "not
unsubscribed") and a one-click POST answers 500, because nothing was recorded.

`invite-builder` (the one-off function behind `batch-invite.js`) has none of these actions and
still refuses any address that exists.

### Invited builders set a password when they claim

`gunforma-claim.html` asks for a username **and a password**. Until the change that
added this section (written 2026-10-05) it asked for a username only, and nothing on
the site could set a password at all — the
reset email's link signed the person in and redirected, with no form. An invited
builder therefore had one session, in one browser, and no way back in from anywhere
else.

Both halves are fixed: the claim page saves a password before it marks the claim
complete, and the reset link now lands on a "choose a new password" form on
`gunforma-signin.html`. A builder who claimed before this has no password; **Forgot
password?** gives them one.

---

## 3. Email — inbound

Cloudflare Email Routing. MX records point at
`route1/2/3.mx.cloudflare.net`.

**Routing is per address.** Mail to an address with no rule is rejected, and nothing
anywhere reports it. Rules existed for neither `build@` nor `contact@` until
2026-09-30 — meaning every message ever sent to `contact@gunforma.com`, the address
published six times across `privacy-policy.html`, `terms-of-service.html` and
`gunforma-legal.html`, was silently discarded.

| Address | Purpose |
|---|---|
| `contact@gunforma.com` | published in the legal pages; data requests, disputes |
| `build@gunforma.com` | the From on every auth email; builder replies |
| `alex@gunforma.com` | the From and Reply-To on the claim invite and its reminder |
| catch-all | **status unverified — confirm this is enabled** |

Destination is a single external mailbox, verified by Cloudflare. A destination
cannot be at `gunforma.com` — that is a mail loop and Cloudflare blocks it.

**Sending and receiving are separate systems and fail independently.** Resend will
send as `build@gunforma.com` whether or not anything receives there. There is no
dashboard that reads "0 emails received." The only symptom is someone asking why you
never replied.

---

## 4. DNS — verified 2026-09-30

Queried through public resolvers and, for DMARC, against Cloudflare's own
nameserver.

| Record | Value | For |
|---|---|---|
| MX | `route1/2/3.mx.cloudflare.net` | inbound via Cloudflare |
| TXT `@` | `v=spf1 include:_spf.mx.cloudflare.net ~all` | Cloudflare's, for **receiving** |
| TXT `send` | `v=spf1 include:amazonses.com ~all` | Resend's return path (Resend runs on SES) |
| TXT `resend._domainkey` | DKIM public key | signs as `gunforma.com` — this is what carries deliverability |
| TXT `_dmarc` | `v=DMARC1; p=none;` | monitor-only; added 2026-09-30 |

The root SPF record does **not** list Resend, and that is correct. Resend's envelope
sender is on `send.gunforma.com`, so SPF is evaluated there. DKIM is what aligns on
the root domain.

Google's public resolver caches negative answers for up to an hour. To check a
just-added record, ask the authoritative nameserver:

    dig TXT _dmarc.gunforma.com @summer.ns.cloudflare.com +short

---

## 5. Supabase auth settings

| Setting | Value | Note |
|---|---|---|
| Email OTP Expiration | **86400** (24h) | was 3600; raised 2026-09-30 |
| Custom SMTP | on, Resend | |
| Auth email rate limit | 30/hour | |
| Leaked Password Protection | **off** | see below |
| CAPTCHA | Turnstile | required by signup/signin; without the secret set, every signup fails |

**Sign-up reaches Auth from a function since 2026-12-06** (`account-signup`,
`creator-claim`'s `signup_and_claim`). The browser's Turnstile token is passed
through and Supabase checks it as before, but every sign-up now comes from the
function's egress address — so Auth's own **per-IP** sign-up and email limits
count all sign-ups together, not per visitor. The functions keep their own
per-visitor limits (`signup_rate_hit()`, keyed on `x-forwarded-for`). If
sign-ups start failing with `rate_limited` while traffic is ordinary, this is
the first place to look (Auth → Rate Limits). The 30 emails/hour above covers
confirmations, Resends and Fix-its together.

**Why 86400.** At 3600 every invite link died within an hour. Hand-sent invites get
opened the next morning, so all five would have been dead on arrival. The cost is
that password-reset links now also live 24 hours, because it appears to be a single
setting — whether Supabase exposes a separate recovery expiry was **not** confirmed.
Revisit after launch; if it is separable, put recovery back to 3600.

All three templates state the expiry in their copy. **Change the setting, change the
copy** — and the copy is in one more place than the templates: the "Reset link sent"
note on `gunforma-signin.html` (it read "1 hour" for five days after the setting was
raised).

**The launch invite does not follow this setting.** Since #180, `launch-invite` mints
its own claim token and writes `claim_invites.expires_at = now + 7 days`
(`SEVEN_DAYS_MS`, in `launch-invite` and `resend-claim`); `redeem-claim` trades it for
a fresh magic link on each click, so the 24h OTP only has to survive the redirect. The
token is reusable until claimed or expired. Everything that states the invite's
lifetime says 7 days and follows `SEVEN_DAYS_MS`, not this setting: the expired screen
on `gunforma-claim.html`, the invite email's fine print (`_shared/email.ts`), and
`scripts/launch-invites.js`. Read back from `claim_invites` on 2026-12-02: every row's
`expires_at - last_sent_at` is exactly 7 days. `scripts/invite-email-template.html`
is `invite-builder`'s mailer template and really is 24 hours.

### Redirect URLs (Authentication → URL Configuration)

The allowlist lives only in the dashboard — it is not readable from a CLI
session or SQL, so this list records what was added and why, not a dump:

| URL | Added | Why |
|---|---|---|
| `https://gunforma.com/gunforma-creator.html` | 2026-10-27 (Alex) | Google sign-in on a creator invite returns to the invite page; without it the OAuth round trip falls back to the site URL and the creator has to reopen their link. See `claude/creator-invites.md`. |

**The creator page and the claim page return with their `?t=`** (2026-12-06): the failed-verify probe returned `https://gunforma.com/gunforma-creator.html?t=…` and `/gunforma-claim.html?t=…` to themselves, with a bad host falling back to the site URL — the existing entries accept the query string, so nothing changed here. Both pages depend on that: the token rides in the return address, never in storage.

When auditing the dashboard, anything else on the list predates this table.

**Sign-in with `?next=` needed nothing here** (2026-11-02): the failed-verify
probe returned `https://gunforma.com/gunforma-signin.html?next=%2Fgunforma-armory.html`
and the same on a deploy preview to themselves, with a non-listed control
falling back to the site URL — so the existing entries already accept the
sign-in page with a query string. If Google sign-in from the Armory ever
lands on the homepage instead, re-run that probe first.

---

## 6. Advisor findings — accepted, with reasons

Run `get_advisors` (security) periodically. These are the current findings and the
standing decision on each. A finding listed here as accepted should not be "fixed"
by a later session without reading the reason.

**`security_definer_view` on `build_comments_public` — ERROR, accepted.**
This is the intended design, not a defect. Verified 2026-09-30:

- `build_comments` has RLS on, **no grant to `anon` at all**, and an authenticated
  SELECT policy of `user_id = auth.uid() OR is_admin()`.
- `build_comments_public` is granted `r` to both `anon` and `authenticated` and has
  no `security_invoker`, so it reads as definer.
- The view does the access control itself: `WHERE EXISTS (... b.status='approved')`,
  body nulled when `deleted_at` is set, only `username` and `avatar_url` taken from
  `profiles`, and `my_vote` keyed to `auth.uid()` so it stays per-caller.

Setting `security_invoker = true` **would break comments for every logged-out
visitor**, because anon has no grant on the base table.

The real risk is different from the one the linter names: **that view is the entire
access-control boundary for comments, with no RLS policy behind it to catch a
mistake.** Add a column to its SELECT and it is public immediately, with nothing
failing. Treat any edit to that view as a security change.

**`auth_otp_long_expiry` — WARN, accepted for now.** Direct consequence of the
86400 decision above. Revisit after launch.

**`auth_leaked_password_protection` — WARN, declined 2026-09-30.** One toggle under
Auth → Passwords; checks new passwords against HaveIBeenPwned. AG's call is that it
is not needed at current scale. Recorded as a decision, not an oversight — do not
re-raise it as a finding. Revisit if signups open beyond hand-invited builders, or
if any account is ever compromised.

**`rls_enabled_no_policy` ×4** — `price_history`, `link_clicks`, `sync_drift_review`,
`affiliate_links_is_primary_archive`. RLS on with no policy is deny-all, which is
the intent for internal tables. `price_history` also carries an explicit revoke; see
CLAUDE.md. Accepted.

**SECURITY DEFINER functions callable by `anon` / `authenticated`** — `is_admin()`,
`get_my_profile()`, `contest_build_part()`, `restrict_owner_edits_on_approved_build()`.
Not reviewed in depth as of 2026-09-30. `restrict_owner_edits_on_approved_build` is
a trigger function and probably should not be callable over RPC at all. **Open.**

---

## 6b. Scheduled workflows — the cron is not when they run

Measured 2026-09-30 from `gh run list`. GitHub's scheduler both **delays and
drops** firings, consistently and by a lot. Do not reason about freshness from
the cron expression.

| Workflow | Cron (UTC) | Observed |
|---|---|---|
| Refresh affiliate prices | `23 7 * * *` | 12:15–15:34 every day — **5 to 8 hours late**, never once near 07:23 |
| Price freshness | `41 2,8,14,20 * * *` (4/day) | 2–3 runs/day, delays from 17 minutes to 5 hours |

Both succeed. Nothing is broken. But an alert threshold tuned to "four freshness
checks a day" is tuned to a cadence that does not happen, and anything that
assumes prices refresh at 07:23 is about six hours wrong.

The corollary: a workflow that has not run *yet today* is not evidence it is
broken. On 2026-09-30 an incomplete `gh run list` paste was read as proof the
sync had never run on a schedule; the full history showed it running daily, and
succeeding on schedule the two days after its fix landed. Pull the full history
for the specific workflow before concluding anything:

    gh run list --workflow="<name>" --limit 50 --json event,conclusion,createdAt \
      --jq '.[] | "\(.createdAt[0:16])  \(.event)  \(.conclusion)"'

---

## 7. Secrets — where each one lives

There is no single store. Each of these is a separate hand-typed copy, and a
workflow that passes locally proves nothing about the scheduled run.

| Secret | Lives in | Used by |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | GitHub Actions secrets | scheduled workflows |
| `SUPABASE_SERVICE_ROLE_KEY` | Netlify env (Functions + Builds, all contexts) | `/go/` click logging |
| Resend SMTP credentials | Supabase Auth → SMTP Settings | all auth email |
| Turnstile secret | Supabase Auth → Attack Protection | signup/signin CAPTCHA |
| Awin feed credentials | as configured for the price sync | `refresh-affiliate-prices.mjs` |

**Netlify env changes do not reach an existing deploy.** Trigger a new one. This has
already cost an hour once.

**A Supabase Edge Function is deployed separately from the site.** Merging a PR does
not deploy it. `supabase functions deploy <name> --project-ref lagjjcpclvzrjlrswojt`.

---

## 7b. Admin two-factor sign-in (enrollment only, since 2026-12-05)

`gunforma-admin-security.html` (Admin bar → Security) enrolls an authenticator
app (TOTP) on the signed-in admin's account: `sb.auth.mfa.enroll()`, then
`challengeAndVerify()`, then it re-reads `listFactors()` and believes the list,
not the call. **Nothing enforces it yet.** Enforcement — every admin page and
admin function requiring `aal2` — is a separate PR, opened only after Alex has
enrolled (the page says so once the factor is verified and the session is
`aal2`).

- TOTP is on by default in Supabase Auth (Authentication → Multi-Factor). If the
  page says TOTP is disabled, that is the switch.
- The QR code and secret are drawn on the page only — never logged or stored by
  our code.

**Recovery — a lost phone.** Remove the factor as the service role, then sign
in with the password and enroll again on the Security page. Through the CLI (no
key is printed; the session is the linked project's):

```bash
supabase db query --linked "delete from auth.mfa_factors where user_id = (select id from auth.users where email = '<admin email>') returning id, factor_type, status"
```

Expect one row back per factor removed — zero rows means the email did not
match, not that it worked. `auth.mfa_challenges` goes with it by cascade. The
Admin API does the same (`DELETE /auth/v1/admin/users/<user id>/factors/<factor
id>` with the service-role key) if the CLI is unavailable. **Once enforcement
ships this is the only way back in**, so prove it on a throwaway account before
relying on it.

## 7c. Outreach (the admin CRM, since 2026-12-05)

`gunforma-admin-outreach.html` over the Edge Function `outreach-admin` and three
service-role-only tables (`prospects`, `prospect_builds`, `outreach_events`) plus
the `outreach_pipeline` view (`supabase/migrations/20261205120000_outreach.sql`).
It replaced `gunforma-admin-creators.html`, which 301s to it.

- **Deploy order:** `supabase functions deploy outreach-admin --project-ref
  lagjjcpclvzrjlrswojt` first, then `supabase db push --linked`. Between the
  site deploy and the push the page loads and says it cannot read the pipeline;
  do both in one sitting.
- **Copy link rotates the link** (it was "Copy DM" until 2026-12-05). It calls
  `creator-invite` (new-link) or `launch-invite` (link), and the old link stops
  working. The URL is shown once and never stored: the event is `link_copied`
  with no URL, and a note holding a token-shaped `t=` value is refused by a
  CHECK. Every unclaimed person (Invited / Opened, either channel) carries it
  in their row, their Follow up line and their card.
- **Send email rotates too, then emails.** A creator invite gets the creator
  invite email (`creatorInviteEmail()` in `_shared/email.ts`, from Alex at
  Gunforma, 30-day wording) at `prospects.email`, sent by `outreach-admin`
  itself with `RESEND_API_KEY` (project-wide, already set). An email invite
  goes through `launch-invite` resend, which refuses an unsubscribed address.
  The event is `email_sent`. Without an email the button is off and says so.
  A creator invite has no one-click unsubscribe (`invite-unsubscribe` signs
  `claim_invites` ids only), so its List-Unsubscribe is the mailto alone.
- **Post a Build is the front door (2026-12-05).** An Instagram handle in
  "Invite the builder" saves a private creator draft, then `post-invite` makes
  or finds the person (handle, Instagram URL, email, where found, notes) and
  the creator invite for that draft, and the page shows the link ONCE. Its
  Send email sends that same link (the server checks its token hashes to the
  stored one), so nothing rotates. A handle already held is caught before the
  build is saved; a live invite offers "Add this build to their existing
  invite" (`add-to-invite`), which keeps their link working.
- **New invites are creator invites only.** Nothing in the admin UI creates an
  email-style invite (`launch-invite` invite: account pre-created, build
  public). Those stay for the people who already have one; the CLI
  (`scripts/launch-invites.js`) still exists for them.
- **Deploy order for the invite-email change** (`*_outreach_invite_email.sql`,
  `outreach-admin`): merge (the site deploys; until the function is deployed,
  Post a Build's handle check answers "unknown action" and saves nothing), then
  `supabase db push --linked` (additive: `prospects.email`, `email_sent`, the
  view's email — the deployed function ignores all three), then
  `supabase functions deploy outreach-admin --project-ref lagjjcpclvzrjlrswojt`.
  `creator-invite` and `launch-invite` are unchanged and need no deploy.
- Opened / claimed / declined / revoked events are written by triggers on
  `creator_invites` and `claim_invites`, so the claim pages need no change.
  Releasing an email invite (`launch-invites.js --release`) deletes the claim
  invite; a BEFORE DELETE trigger marks the person lost ("Invite released").
- Lost = declined, revoked or marked lost by hand. An expired link is NOT lost:
  the row keeps its stage with a "link expired" badge and shows in Follow up
  today.

---

## 8. Things that fail silently, specific to this layer

The repo's doctrine — a green result is not evidence the work happened — applies
here with its own list:

- An email template edited in the repo and never pasted into the dashboard.
- An inbound address with no routing rule: rejected, no report, no bounce you'll see.
- An unverified Cloudflare destination: every rule pointing at it drops mail.
- A DNS record that resolves from the authoritative server but not yet from a cache.
- A Netlify env var set but not deployed.
- An Edge Function fixed in a merged PR but never deployed.
- A GitHub Actions secret that exists locally and not in the repo settings.
- A scheduled workflow that has only ever been run by hand, so its
  `github.event_name == 'schedule'` branch has never executed.

Each of these produces a success message somewhere.

---

## 9. Catalog data with a known gap — verified 2026-10-06

**Magwell frame lists (`magwell_frame_requirements`).** The magwell frame
lists hold only the 2 SIG factory frames out of 31 xmacro/fuse frames. Do not
switch the catalog magwell check back on until a frame missing from a list
counts as unknown, not as no.

Nothing reads the lists today: the catalog's `frameOk()`/`magwellOk()` only
run against `EMPTY_SELECTION` since "Set as mine" was retired. Left as-is on
purpose (2026-10-06) — the one candidate addition, the Armory Craft XMACRO/FUSE
grip on the SIG XMACRO funnel, has the grip maker saying yes and the magwell's
own listing saying factory grips only.

`create_product()`'s warning for a new frame — "These magwells only fit the
frames listed for them, so they will show as NOT fitting this frame" —
overstates this: nothing shows it. Reword it to "not verified" the next time
that function is changed.

**P320 guns have no slide length (`guns.slide_length_in`).** All 11 P320
models have it blank, so the catalog's fit badge would skip the slide-length
check for P320 slides and judge them on barrel length alone. No P320 slide is
in the catalog yet (all 40 are P365). Fill it before the first P320 slide is
added.

