#!/usr/bin/env bash
# check-all.sh — every build-time guard, run on every deploy.
#
# This is the Netlify build command. publish = "." means there is no compile
# step, so the build's only job is to refuse to ship a broken tree. Anything
# here that exits non-zero fails the deploy.
#
# WHY A RUNNER AND NOT A LONGER BUILD COMMAND
# Three checks existed and one ran. check-embeds.sh was the build command, so
# it was the only guard with any teeth; build-url.test.mjs passed on a laptop
# and nowhere else, and the canonical coupling had no check at all. Chaining
# commands with && in netlify.toml would have made the second failure hide the
# third, and every new guard would mean editing deploy config.
#
# ADDING A CHECK IS ONE LINE. Write scripts/check-<thing>.{sh,mjs} or
# scripts/<thing>.test.mjs, then add one `check` line below. If you forget
# that line, the audit at the bottom fails the build and tells you — a check
# file that exists and does not run is the exact bug this script was written
# to end, and it is not allowed to happen again quietly.
#
# ALL CHECKS RUN, ALWAYS. No early exit: one deploy should surface every
# problem, not the first one.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2

FAILED=()
PASSED=()

# check <label> <file> [args…]
check() {
  local label="$1"; shift
  local file="$1"; shift
  RUN_FILES+=("$file")
  printf '\n\033[1m── %s\033[0m  (%s)\n' "$label" "$file"
  if [ ! -f "$file" ]; then
    echo "error: $file does not exist"
    FAILED+=("$label (missing: $file)")
    return
  fi
  case "$file" in
    # node --test, not `node file`: the runner flag is what makes a failing
    # assertion set a non-zero exit code. Running the file plainly reports
    # failures to stdout and can still exit 0, which would let this script
    # pass a broken check — the exact shape it exists to catch.
    *.test.mjs) node --test "$file" "$@" ;;
    *.sh)       bash "$file" "$@" ;;
    *.mjs)      node "$file" "$@" ;;
    *)          echo "error: don't know how to run $file"; FAILED+=("$label (unrunnable)"); return ;;
  esac
  if [ $? -eq 0 ]; then PASSED+=("$label"); else FAILED+=("$label"); fi
}

RUN_FILES=()

# ── the registry ───────────────────────────────────────────────────────────
check "PostgREST embed ambiguity"  scripts/check-embeds.sh
check "build URL copies agree"     scripts/build-url.test.mjs
check "build total copies agree"   scripts/build-total.test.mjs
check "variant label copies agree" scripts/variant-label.test.mjs
check "shared globals loaded"      scripts/check-script-order.mjs
check "snapshot whitelists agree" scripts/check-snapshot-fields.mjs
check "snapshot round-trips"    scripts/snapshot-roundtrip.test.mjs
check "affiliate module runs"      scripts/affiliate-render.test.mjs
check "variant picker runs"        scripts/variant-picker.test.mjs
check "catalog match judgement"    scripts/part-match.test.mjs
check "corrections follow parts"    scripts/part-ids.test.mjs
check "buy links go through /go/"  scripts/check-buy-links.mjs
check "analytics on public pages" scripts/check-analytics-snippet.mjs
check "category labels cover keys" scripts/check-category-labels.mjs
check "one category list"          scripts/check-categories.mjs
check "build-og page literals"     scripts/check-canonical-coupling.mjs
check "listing rules pinned"       scripts/listing-rules.test.mjs
check "maker-link copies agree"    scripts/maker-link.test.mjs
check "variant swatch copies agree" scripts/variant-swatch.test.mjs
check "grip-module fit verdicts"    scripts/frame-fit.test.mjs
check "slide-on-grip fit matrix"    scripts/slide-fit.test.mjs
check "product display names"      scripts/display-name.test.mjs
check "names go through the helper" scripts/check-display-name.mjs
check "guide registry + content"   scripts/check-guide-content.mjs
check "homepage picker = hubs"     scripts/check-home-picker.mjs
check "nav copies carry one shape" scripts/check-nav.mjs
check "builds switch, one copy"     scripts/check-builds-switch.mjs
check "DB failure is 503, not 404"  scripts/upstream-failure.test.mjs
check "click bot classifier"       scripts/go-bot.test.mjs
check "field notes registry+files" scripts/check-field-notes.mjs
check "field note renderer"        scripts/field-notes.test.mjs
check "field note guide blocks"    scripts/guide-blocks.test.mjs
check "field note v2 blocks"       scripts/field-notes-v2.test.mjs
check "field note page furniture"  scripts/field-note-furniture.test.mjs
check "field note voice lint"      scripts/field-notes-voice.test.mjs
check "admin field-notes editor"   scripts/admin-field-notes.test.mjs
check "admin outreach page"       scripts/admin-outreach.test.mjs
check "post a build invite"       scripts/admin-post-invite.test.mjs
check "creator claim username"   scripts/creator-claim-username.test.mjs
check "creator claim signed in"  scripts/creator-claim-signed-in.test.mjs
check "creator claim token from URL" scripts/creator-claim-token.test.mjs
check "creator claim sign-up form" scripts/creator-signup-form.test.mjs
check "sign-up page form"        scripts/signup-form.test.mjs
check "go section tracking"        scripts/go-redirect.test.mjs
check "go bot gate"                scripts/go-gate.test.mjs
check "click report counts humans" scripts/click-report.test.mjs
check "barrel/slide fit sections"  scripts/fit-sections.test.mjs
check "fits on grids"              scripts/fits-on.test.mjs
check "discontinued parts stay"   scripts/discontinued.test.mjs
check "gun guide parts build order" scripts/guide-part-order.test.mjs
check "gun guide buy rows"        scripts/gun-guide-buy.test.mjs
check "guide-url copies agree"    scripts/guide-url.test.mjs
check "gun guide share pages"     scripts/guide-share.test.mjs
check "gun guide share image"     scripts/guide-og.test.mjs
check "headline price follows option" scripts/option-price.test.mjs
check "build page buy row follows its option" scripts/build-buy-row.test.mjs
check "guide editor writes"       scripts/guide-editor.test.mjs
check "armory fit verdicts"       scripts/armory-fit.test.mjs
check "product-page fit line"     scripts/build-fit-line.test.mjs
check "armory share pages"        scripts/armory-share.test.mjs
check "the ♥ is one module"       scripts/favorites.test.mjs
check "sign-in ?next= is safe"     scripts/safe-next.test.mjs
check "invite claim keeps the builder" scripts/claim-flow.test.mjs
check "comp label copies agree"    scripts/comp-label.test.mjs
check "catalog spec filter wiring" scripts/spec-filter.test.mjs
check "hero photo follows default"  scripts/hero-image.test.mjs
check "/parts jump links stay on /parts" scripts/parts-index-anchors.test.mjs
check "::fit barrel= block"     scripts/fit-barrel-block.test.mjs
check "::fit slide= block"      scripts/fit-slide-block.test.mjs
check "Gunforma is capitalized"  scripts/check-brand-case.mjs
check "Featured in Field Notes"  scripts/featured-field-notes.test.mjs
# Warns and passes here: no SUPABASE_URL / SUPABASE_ANON_KEY in the Netlify
# build, on purpose (a data change must not fail a deploy). It compares for
# real in check-routes.yml, which sets both.
check "barrel fit fixture is current" scripts/check-barrel-fit-fixture.mjs
check "slide fit fixture is current" scripts/check-slide-fit-fixture.mjs
check "barrel fit fixture auto-refresh" scripts/refresh-barrel-fit-fixture.test.mjs
check "slide fit fixture auto-refresh" scripts/refresh-slide-fit-fixture.test.mjs
check "photo-change alarm"       scripts/check-photo-changes.test.mjs
check "buy button contrast (AA)" scripts/check-buy-button-contrast.mjs
check "brand blue off light backgrounds" scripts/check-brand-blue-text.mjs
check "no real builder in the repo" scripts/check-real-builders.mjs
check "add-a-part: one platform"   scripts/admin-part-platforms.test.mjs
check "add-a-part: slide cut + spring" scripts/admin-part-slide.test.mjs
check "add-a-part: optic label preview from the database" scripts/admin-part-optic-label.test.mjs
check "add-a-variant: retire/restore/delete" scripts/admin-part-variant-retire.test.mjs
check "add-a-variant: change an existing variant" scripts/admin-part-variant-edit.test.mjs
check "edit part: search, prefill, only changed fields, Check before Save" scripts/admin-part-edit.test.mjs
check "needs data: OpticsPlanet links with no part number, other counts unmoved" scripts/admin-data.test.mjs
check "browser GTIN rule is the price sync's gtinNorm" scripts/gtin-norm-browser.test.mjs
check "one retailer → price-sync pin mapping (js/sync-pins.js)" scripts/sync-pins.test.mjs
check "optic cuts: slide + optic pages" scripts/optic-cuts.test.mjs
check "saved parts show the live variant" scripts/live-variant.test.mjs
check "P320 fit rules"             scripts/armory-fit-p320.test.mjs
check "P320 Armory pages"           scripts/armory-p320.test.mjs
check "feed lookup: matching, no URL leak" scripts/feed-lookup.test.mjs

# ── files that look like checks but deliberately are not build checks ──────
# Each needs a reason. Anything discovered below that is in neither this list
# nor the registry above fails the build.
NOT_BUILD_CHECKS=(
  # This runner. It is what does the running.
  scripts/check-all.sh

  # Needs a live origin to fetch. The site is not serving during its own
  # build, and fetching the previous deploy would grade the wrong artifact.
  # It runs from .github/workflows/check-routes.yml — on a schedule against
  # production, and on demand against a deploy-preview URL before merging.
  scripts/check-routes.mjs
  # The seven slide/barrel data invariants are facts about production rows,
  # and the build cannot see the database. Runs beside check-routes in the
  # same workflow; guards 1/2/4 are also CHECK constraints on slide_specs.
  scripts/check-fitment-data.mjs
  # The finish-family invariants (every finish listed in finishes, every
  # family in finish_families, the derived product_variants.finish_family
  # current) are facts about production rows — same reason, same workflow.
  # The database enforces the first two at write time (FK + trigger).
  scripts/check-finish-data.mjs
  # photo_changes is private production data, read with the service key; a
  # photo changed outside Alex's flow is a data event, not a broken tree, and
  # must not fail a deploy. Runs from check-routes.yml twice a day.
  scripts/check-photo-changes.mjs
  # Imports refresh-affiliate-prices.mjs, which needs csv-parse from
  # scripts/package.json. Nothing installs that during the site build, so it
  # would fail for the wrong reason. It runs in
  # .github/workflows/refresh-affiliate-prices.yml before the nightly sync,
  # which is where its dependency actually exists.
  scripts/gtin-norm.test.mjs

  # Same dependency, same reason. It imports resolveProposals from
  # refresh-affiliate-prices.mjs, which imports csv-parse at the top level, so
  # importing it at all needs scripts/node_modules — which nothing installs
  # during the site build. It is named EXPLICITLY beside gtin-norm.test.mjs in
  # .github/workflows/refresh-affiliate-prices.yml's test step, which runs
  # BEFORE the nightly sync and does have the dependency. (It used to be
  # picked up by a glob there; #253 narrowed the step to one named file and
  # silently dropped this one, so the workflow now names both.)
  scripts/sync-gtin-tiebreak.test.mjs

  # Fetches /sitemap.xml from a live origin and cross-checks every /b/ URL
  # against the canonical that URL actually serves. Cannot run at build time:
  # the site is not serving during its own build, and fetching the previous
  # deploy would grade the wrong artifact. Runs from
  # .github/workflows/check-sitemap.yml.
  scripts/check-sitemap.mjs

  # Fetches the share-card images from a live origin — two builds' and one
  # Gun Guide's collage — and decodes the bytes to confirm the size the tags
  # declare. Needs a deployed Image CDN transform and guide-og function,
  # which do not exist at build time. Runs from
  # .github/workflows/check-routes.yml.
  scripts/check-og-image.mjs

  # Reads live affiliate_links to ask what share of the catalogue is carrying
  # stale prices. Not a build guard: it is time-dependent, not tree-dependent,
  # so a deploy that changed nothing could fail it and a deploy that broke the
  # sync would pass. Refusing a deploy because last night's prices are old is
  # the wrong lever. Runs from .github/workflows/check-price-freshness.yml on
  # the smoke-test cadence, and raises a GitHub issue when it trips.
  scripts/check-price-freshness.mjs

  # Reads live product_variants to ask whether any variant is illustrated with
  # a sibling variant's photo. Same reason as the line above: time-dependent,
  # not tree-dependent. The thing that breaks it is a CSV import, not a commit,
  # so failing an unrelated deploy would put the alert in front of whoever is
  # deploying rather than whoever maintains the catalogue. Runs daily from
  # .github/workflows/check-variant-images.yml and raises an issue.
  scripts/check-variant-image-sku.mjs

  # Runs every branch of supabase/functions/launch-invite against a fake
  # Supabase. The function is TypeScript, and the test strips its types with
  # node:module's stripTypeScriptTypes, which needs Node 22.13 — the site
  # build is pinned to Node 20 in netlify.toml, so here it would fail for the
  # wrong reason. It also guards nothing a site deploy ships: an Edge Function
  # is deployed separately, by hand. Run it before
  # `supabase functions deploy launch-invite`.
  scripts/launch-invite.test.mjs

  # Runs supabase/functions/outreach-admin against a fake Supabase and a
  # stubbed fetch: admin-only (403 with nothing read or fetched), Copy link
  # rotating through creator-invite / launch-invite and storing no link,
  # post-invite (draft + invite + prospect, a held handle refused),
  # add-to-invite, send-email (creator email from the prospect's address,
  # launch-invite resend for email invites), and token-shaped notes refused, and a claimed person's account username. Node 22.13 for the same reason as
  # launch-invite above. Run it before
  # `supabase functions deploy outreach-admin`.
  scripts/outreach-admin.test.mjs

  # Runs supabase/functions/creator-claim and redeem-claim against a fake
  # Supabase: an admin's preview or redemption never stamps opened_at (the
  # PGRST202 fallback before the migration included), everyone else's
  # request is unchanged, and redeem-claim's magic link returns with the
  # same ?t=. Node 22.13 for the same reason as launch-invite above. Run it
  # before `supabase functions deploy creator-claim` / `redeem-claim`.
  scripts/claim-admin-open.test.mjs
  # Runs creator-claim's signup_and_claim and account-signup against a fake
  # Supabase (auth users, profiles, the invite, the rate counters). Needs
  # Node 22.13 (stripTypeScriptTypes) for the same reason as the two above.
  # Run it before deploying creator-claim / account-signup.
  scripts/signup-functions.test.mjs

  # NOT a unit test, despite the name. It signs in as a real user and writes
  # to live Storage, so it needs SMOKE_TEST_EMAIL / SMOKE_TEST_PASSWORD and a
  # serving origin. Runs from .github/workflows/smoke-test.yml, 4x daily.
  #
  # It is listed here because `node --test` DISCOVERS it. Node's own globs
  # match `*-test.mjs` as well as `*.test.mjs`, so any command that lets Node
  # pick its own files will run this one and fail on the missing secrets.
  # That is exactly what killed the nightly price refresh for four runs
  # (2026-09-25 to 2026-09-29): refresh-affiliate-prices.yml ran a bare
  # `node --test`, swept this file up, and exited 1 before the sync. Always
  # pass an explicit `*.test.mjs` glob.
  scripts/smoke-test.mjs
)

# ── the audit: a check file that is not registered fails the build ─────────
UNREGISTERED=()
while IFS= read -r f; do
  [ -n "$f" ] || continue
  for known in "${RUN_FILES[@]}" "${NOT_BUILD_CHECKS[@]}"; do
    [ "$f" = "$known" ] && continue 2
  done
  UNREGISTERED+=("$f")
#
# The -name set deliberately MATCHES NODE'S OWN test-file discovery globs, not
# just this repo's `*.test.mjs` convention. Node also treats `*-test.mjs`,
# `*_test.mjs` and `test-*.mjs` as test files, and a file in that wider set
# gets run by any bare `node --test` whether or not anyone intended it to be.
# scripts/smoke-test.mjs sat in exactly that gap: it matched Node's globs and
# not this audit's, so nothing here noticed when it was added, and it silently
# broke the nightly price refresh for four runs. Keeping the two sets aligned
# is what forces such a file to declare itself here at the moment it lands.
done < <(find scripts -maxdepth 1 \( -name 'check-*.sh' -o -name 'check-*.mjs' \
                                   -o -name '*.test.mjs' -o -name '*-test.mjs' \
                                   -o -name '*_test.mjs' -o -name 'test-*.mjs' \
                                   -o -name 'test.mjs' \) | sort)

printf '\n\033[1m── registry audit\033[0m\n'
if [ ${#UNREGISTERED[@]} -gt 0 ]; then
  echo "error: these look like checks but nothing runs them:"
  printf '         %s\n' "${UNREGISTERED[@]}"
  echo
  echo "       Add a \`check\` line for each in scripts/check-all.sh, or list it"
  echo "       under NOT_BUILD_CHECKS with the reason it is excluded."
  FAILED+=("registry audit")
else
  echo "ok: every check-*.{sh,mjs} and every file Node would discover as a test in scripts/ is either registered or explicitly excluded"
fi

# ── summary ────────────────────────────────────────────────────────────────
printf '\n\033[1m── summary\033[0m\n'
for p in ${PASSED+"${PASSED[@]}"}; do echo "  pass  $p"; done
for f in ${FAILED+"${FAILED[@]}"}; do echo "  FAIL  $f"; done

if [ ${#FAILED[@]} -gt 0 ]; then
  printf '\n%s check(s) failed — deploy refused.\n' "${#FAILED[@]}"
  exit 1
fi
printf '\nall %s checks passed.\n' "${#PASSED[@]}"
