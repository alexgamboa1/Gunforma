# Creator invites — claimable pages (2026-10-27)

How Gunforma recruits creators: build their page first, keep it invisible,
DM one private link. They claim it or they delete it. Until they choose,
nothing about them is public anywhere — their handle 404s, their builds are
unowned drafts RLS hides, and the invite table is deny-all.

This is the creator-side sibling of the launch invite flow
(`claude/launch-handoff.md`). Different credential, different lifecycle: a
launch invite starts from an email the builder gave us and creates their
account up front; a creator invite starts from a cold DM and creates
NOTHING until the creator signs in themselves.

## The flow, end to end

1. **Post their builds** in `/gunforma-admin-post` with **Private creator
   draft** checked. Each publishes as `status='draft'`, no owner, consent
   flags FALSE (the consent is theirs to give, at claim). Copy each Build
   UUID. Edit a draft later via the queue's "Edit build →" link — the
   editor already admits an admin to any unowned build.

2. **Hold the handle and mint the link:**

   ```bash
   SUPABASE_SERVICE_ROLE_KEY='...' node scripts/creator-invites.js \
     --invite test_builder_b \
     --builds <uuid>,<uuid> \
     --name "Test Builder B" \
     --bio "P365 carry setups, tested hard." \
     --ig https://instagram.com/test_builder_b \
     --via "IG DM"
   ```

   It prints the claim URL once — the database stores only a hash, exactly
   like launch claim tokens. Lose it: `--new-link <handle>` mints another
   (and kills the old one). Links last 30 days.

3. **DM the link from the Gunforma Instagram account.** No email is sent and
   none is asked for — the DM from the account they already know IS the
   trust signal. Suggested message:

   > Hey — I run gunforma.com, a site where every pistol build is listed
   > part by part with links. I put together a page of your builds so people
   > stop asking "what light is that" — it's private, only you can see it:
   > [link]
   >
   > If you want it, it's yours in two clicks, under your @. If not, there's
   > a delete button on the page and everything I drafted is gone, no hard
   > feelings. Nothing goes live either way unless you say so.

4. **They open `gunforma-creator.html?t=…`** and see their page: handle,
   bio, links, builds with photos and parts. Three ways out:
   - **Claim** — they sign in on the page itself (Google one-click, or the
     inline email form: create an account or sign in, Turnstile-gated; the
     confirmation link lands back on the invite page, signed in) and accept
     the terms. One database transaction
     (`claim_creator_invite`) gives their profile the username they chose
     (pre-filled with the handle, editable on the page since 2026-12-05) +
     bio + links (never overwriting anything they already set), stamps their
     consent on the builds, and flips the builds to `approved` under their
     account. They land on `/u/<username>`, live.
   - **Not interested** — deletes the draft builds AND their storage files,
     wipes the drafted bio/links. No account needed to say no. The handle
     stays held so nobody can pose as them; `--revoke` releases it.
   - **Nothing** — the link expires in 30 days. Nothing was ever public.

5. **`node scripts/creator-invites.js`** with no flags is the status report:
   who opened, who claimed, who declined, whose link expired.

## What keeps it honest

- **Hidden means RLS-hidden, not UI-hidden.** The drafts are invisible
  because "Public can view approved builds" / photo policies already exclude
  them — no new read policy was added anywhere. Verified against production
  in a rolled-back transaction (see the PR), along with: anon cannot read or
  run anything in this feature, a stranger cannot take a held handle (the
  profiles trigger answers the same 23505 as a duplicate), claim is
  all-or-nothing, decline deletes.
- **A held handle reads as "Taken"** in every username checker (signup,
  complete-profile, claim) via `username_is_held()` — one exact name in,
  one boolean out, so it cannot enumerate who is being invited.
- **`/u/<handle>` stays a genuine 404 until claimed** and never says
  "reserved" — announcing reservations would reveal who we're courting.
- **The consent trail is real**: builds drafted by the admin carry NO
  consent flags; `claim_creator_invite` writes `legal_confirmed`,
  `content_license_confirmed`, `confirmed_at` and the agreement version in
  the same transaction as the ownership transfer. The guard change that
  allows this (`prevent_build_consent_tampering` now also admits
  `is_trusted_backend()`) widens nothing for browsers.

## Known behaviors, chosen on purpose

- **The creator picks the username at claim** (2026-12-05,
  `20261205180000_creator_claim_username.sql`). The page pre-fills the
  handle and checks a change live, the same as the other username forms;
  `claim_creator_invite(…, p_username)` re-checks it (`username_invalid`,
  `username_taken` for another profile or another invite's handle). **A
  claimed invite keeps its handle reserved for the claimer** — no new table:
  `username_held_for(name, user)` counts a claimed invite against everyone
  but `claimed_by`, so the owner can switch to it on their profile and no
  one else can register it; a deleted account (`claimed_by` → NULL)
  releases it. Builds, `/u/` and the outreach records follow the account.
- Claiming **renames an existing account** to the chosen username (the page
  says which account it is claiming as). For a creator with an existing
  Gunforma account under another name, that is the point; `/u/<old name>`
  links stop resolving, same as any rename.
- A **declined** invite keeps the handle held forever (anti-impersonation).
  Releasing it is a deliberate act: `--revoke <handle>`.
- `--new-link` **refuses a declined invite.** They said no.
- The email-and-password path lives on the invite page itself, and since
  2026-12-06 it is **one server call**: `creator-claim`'s
  `signup_and_claim` checks the invite, the username and the password (8+),
  creates the account UNCONFIRMED through Supabase's own sign-up (which
  checks Turnstile and sends the Confirm signup email back to
  `gunforma-creator.html?t=<token>`), and claims — **the page is live before
  the email is confirmed** (Alex's call). Any failure after the account
  exists deletes it. An address that already has an account is "You
  already have an account. Sign in to claim", never a second account and
  never a claim onto the pending one. The completion screen ("Your build
  is live") offers Resend and "Wrong email? Fix it", both through
  `account-signup` with the completion secret, rate-limited. Sign-in for an
  existing account stays on the page and claims signed in. **The invite is
  the one in the URL and nothing else**: Google's `redirectTo` is
  `gunforma-creator.html?t=<token>[&u=<name>]`; with no `?t=` the page says
  "Open the link from your message again" (it once fell back to a stored
  token and claimed another creator's invite). The "Is this your
  Instagram?" tick is gone (2026-12-06): the invite comes only from the
  link. An admin's own preview does not stamp "Opened"
  (`creator_invite_preview(…, p_stamp_open)`). Outreach marks a claimed
  person "Email unconfirmed" until they confirm, with Resend confirmation.
  Google remains the one-click path. See CLAUDE.md, "Sign-up runs on the
  server".

## The admin portal page (2026-11-12)

**Since 2026-12-05 this page is `gunforma-admin-outreach.html`** (Outreach;
the old address 301s there) — invites are one stage of a pipeline of
people, and the page calls `outreach-admin`, which calls this function with
the service key. See `claude/operations.md` §7c. What follows describes the
function, which is unchanged.

`gunforma-admin-creators.html` managed invites from the portal — everything
AFTER drafting the builds (which stays in `/gunforma-admin-post`): pick
drafts, record where the creator was found, mint, copy the link, track,
new-link, revoke. What changed around it:

- **The creator-invite Edge Function accepts a signed-in ADMIN's session**
  beside the unchanged service-role path: `auth.getUser(jwt)` then
  `profiles.role = 'admin'` read with the service client (NOT `is_admin()`
  — no request context in a service-client query). It grew CORS (same
  `ALLOWED_ORIGINS` as creator-claim) and an **`update`** action:
  `source` / `notes` / `sent_via` editable in every state; display name,
  bio and socials refused once claimed. The raw claim link going back to
  an admin's browser is deliberate — it is the only copy, and the admin is
  the person who DMs it.
- **Two new `creator_invites` columns**
  (`supabase/migrations/20261112090000_creator_invite_source_notes.sql`):
  `source` is where the creator was FOUND; `sent_via` stays how the link
  was delivered. `notes` is the admin trail (≤ 4000). The table stays
  deny-all; the function tolerates the columns' absence until the push.
- **The CLI is unchanged in behavior**, plus `--source` on `--invite` and
  source in the status report.

After a merge that touches the function: redeploy `creator-invite`, then
`supabase db push --linked` — code first, as below.

**The editable username (2026-12-05), in order:** merge (the page sends a
`username` only when it differs from the handle, and reports the name the
server wrote, so an old creator-claim degrades to the handle) →
`supabase db push --linked` (the new `claim_creator_invite` keeps the old
three-argument call working) → `supabase functions deploy creator-claim
--project-ref lagjjcpclvzrjlrswojt` and `… outreach-admin …`.

## Deploy / config (one-time)

In order (CLAUDE.md: code first, then migration):

1. Merge the PR (pages + script ship; everything sits idle).
2. `supabase functions deploy creator-claim --project-ref lagjjcpclvzrjlrswojt`
   and the same for `creator-invite`.
3. `supabase db push --linked` (migration `20261027040000_creator_invites`).
4. Supabase dashboard → Authentication → URL Configuration → Redirect URLs:
   add `https://gunforma.com/gunforma-creator.html` (Google sign-in returns
   to the invite page; without this the OAuth round trip falls back to the
   site URL and the creator has to reopen their link). Note it in
   `claude/operations.md` alongside the other allowlisted redirect URLs.

## Opening a claim link while signed in (2026-12-06)

An admin opened a creator's claim link while signed in, claimed it, and the
claim renamed the admin account to the creator's handle and handed it the
test build. Since then, three rules hold on the page AND in creator-claim's
`claim` action (the server is the guard; the page only words it):

- **An account that already has a username keeps it.** The page asks "You're
  signed in as @<name>. Claim these builds with this account?" with "Claim
  with @<name>" and "Use a different account" (signs out, back to the same
  `?t=` link alone). The claim sends no username, and the function sends the
  account's own name to `claim_creator_invite`, which writes it back
  unchanged — a username in the body is ignored. The invite's handle stays
  reserved for that account, as for any claimer who chose another name.
- **An admin never claims.** "You're signed in as an admin. Open this link in
  a private window to test.", no claim button and no "Not interested —
  delete this page" (it deletes the creator's drafts), and the note box's
  last sentence reads "Admin preview: this is what @<handle> sees. Claiming
  and deleting are turned off for admin accounts." (creators keep "Not
  interested? One click below deletes everything we drafted."); the function answers
  `admin_cannot_claim` (403) before any write. Test as a creator in a
  private window.
- **Only an account with no username yet** (a new Google account) gets the
  username field.

The page reads who is signed in through `get_my_profile()` (role is not
readable from `profiles`); if that read fails it says so rather than guess,
and the function refuses a claim whose profile it cannot read. Pinned by
`scripts/creator-claim-signed-in.test.mjs` and
`scripts/signup-functions.test.mjs`.
