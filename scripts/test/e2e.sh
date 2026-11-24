#!/usr/bin/env bash
# HTTP test of the real app against a seeded in-process Postgres (PGlite):
# public pages for both clubs, sign-in redirects, per-club admin access, cross-club 404s, CSV export.
# Uses the local-only dev login (DEV_LOGIN=true) so no Google account is involved.
#   bash scripts/test/e2e.sh
set -u
cd "$(dirname "$0")/../.."
PORT=${PORT:-3123}
BASE="http://localhost:$PORT"
DIR=".data/e2e-pglite"
JAR=$(mktemp)
FAIL=0
LOG=.data/e2e-server.log

ok()   { echo "  ok    $1"; }
fail() { echo "  FAIL  $1"; FAIL=$((FAIL+1)); }
# assert_has NAME URL PATTERN... : page body contains every pattern (grep -E, fixed strings via -F when prefixed with F:)
assert_has() { local name=$1 url=$2; shift 2; local body; body=$(curl -s -b "$JAR" -L "$BASE$url" | sed "s/<!-- -->//g"); for p in "$@"; do if ! grep -q -- "$p" <<<"$body"; then fail "$name: missing '$p' at $url"; return; fi; done; ok "$name"; }
assert_lacks() { local name=$1 url=$2; shift 2; local body; body=$(curl -s -b "$JAR" -L "$BASE$url" | sed "s/<!-- -->//g"); for p in "$@"; do if grep -q -- "$p" <<<"$body"; then fail "$name: unexpectedly found '$p' at $url"; return; fi; done; ok "$name"; }
assert_status() { local name=$1 url=$2 want=$3; local got; got=$(curl -s -b "$JAR" -o /dev/null -w '%{http_code}' "$BASE$url"); [ "$got" = "$want" ] && ok "$name ($got)" || fail "$name: want $want got $got at $url"; }
assert_redirect() { local name=$1 url=$2 want=$3; local loc; loc=$(curl -s -b "$JAR" -o /dev/null -w '%{redirect_url}' "$BASE$url"); [[ "$loc" == *"$want"* ]] && ok "$name -> $want" || fail "$name: want redirect to $want got '$loc' at $url"; }
assert_final_url() { local name=$1 url=$2 want=$3; local fin; fin=$(curl -s -b "$JAR" -L -o /dev/null -w '%{url_effective}' "$BASE$url"); [[ "$fin" == *"$want"* ]] && ok "$name ends at $want" || fail "$name: want final url $want got '$fin'"; }
login() { # dev login as $1; cookie jar is reset
  : > "$JAR"
  local csrf; csrf=$(curl -s -c "$JAR" -b "$JAR" "$BASE/api/auth/csrf" | sed -E 's/.*"csrfToken":"([^"]+)".*/\1/')
  curl -s -c "$JAR" -b "$JAR" -o /dev/null -X POST "$BASE/api/auth/callback/dev-login" \
    --data-urlencode "csrfToken=$csrf" --data-urlencode "email=$1" --data-urlencode "callbackUrl=$BASE/"
  grep -q "session-token" "$JAR" && ok "signed in as $1" || fail "sign-in as $1 produced no session cookie"
}
logout() { : > "$JAR"; }

echo "1. seed"
rm -rf "$DIR" "$DIR.seed.json" .next/dev 2>/dev/null
PGLITE_DIR="$DIR" ADMIN_EMAIL=ethan@example.edu npx tsx scripts/test/seed.mts || { echo "seed failed"; exit 1; }
ALI_BOOKING=$(sed -E 's/.*"aliBooking": *"([^"]+)".*/\1/' <<<"$(tr -d '\n' < "$DIR.seed.json")")
FS_BOOKING=$(sed -E 's/.*"fsBooking": *"([^"]+)".*/\1/' <<<"$(tr -d '\n' < "$DIR.seed.json")")

echo "2. start dev server on :$PORT"
PGLITE_DIR="$DIR" DEV_LOGIN=true AUTH_SECRET=e2e-test-secret-not-for-production AUTH_URL="$BASE" ADMIN_EMAIL=ethan@example.edu \
  npx next dev -p "$PORT" > "$LOG" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; wait $SERVER 2>/dev/null; rm -f "$JAR"' EXIT
for i in $(seq 1 60); do curl -s -o /dev/null "$BASE/" && break; sleep 1; done
curl -s -o /dev/null "$BASE/" || { echo "server did not start"; tail -20 "$LOG"; exit 1; }

echo "3. public pages (signed out)"
logout
assert_has "ALI home at /" "/" "ALI Coffee Chats" "Grab a coffee chat with the ALI eboard" "Freshman" "Senior"
assert_lacks "ALI home does not mention other clubs" "/" "Finance Society"
assert_has "ALI slots for freshmen" "/?year=freshman" "Booking as a Freshman" "10 AM" "11:30 AM"
assert_has "second club at /c/finance-society" "/c/finance-society" "Finance Society Coffee Chats" "Coffee with the Finance Society board" "Grad student"
assert_has "second club slots at its own hours (Chicago)" "/c/finance-society?year=grad" "Booking as a Grad student" "2 PM" "3:30 PM"
assert_lacks "second club page has no ALI branding" "/c/finance-society" "ALI"
assert_status "unknown club is 404" "/c/does-not-exist" 404
assert_status "unknown club subpage is 404" "/c/does-not-exist/member" 404
assert_has "ALI confirmation page" "/book/confirmed/$ALI_BOOKING" "booked" "Campus caf"
assert_status "ALI booking is 404 under the other club" "/c/finance-society/book/confirmed/$ALI_BOOKING" 404
assert_has "second club confirmation page" "/c/finance-society/book/confirmed/$FS_BOOKING" "booked"
assert_status "second club booking is 404 under ALI" "/book/confirmed/$FS_BOOKING" 404
assert_redirect "/member requires login" "/member" "/member/login"
assert_redirect "/c/finance-society/member requires login" "/c/finance-society/member" "/c/finance-society/member/login"
assert_redirect "/admin requires login" "/admin" "/member/login"
assert_redirect "/super requires login" "/super" "/member/login"
assert_status "CSV requires login" "/api/admin/feedback" 403
assert_has "ALI login page" "/member/login" "ALI eboard sign in" "Dev login"
assert_has "second club login page" "/c/finance-society/member/login" "Finance Society eboard sign in"
assert_has "privacy page" "/privacy" "Privacy Policy" "never shared between clubs"

echo "4. ALI admin + site super-admin (ethan)"
login ethan@example.edu
assert_has "ALI dashboard" "/member" "Ethan" "Weekly availability" "Past chats"
assert_has "ALI admin page with stats and settings" "/admin" "ALI admin" "Club settings" "Booked on site" "Logged by hosts" "Cancelled" "No-shows" "Students reached" "host2@example.edu" "s1@school.edu"
assert_lacks "ALI admin shows no Finance Society data" "/admin" "fs-admin@example.edu" "f1@school.edu"
assert_has "super-admin can open another club's admin" "/c/finance-society/admin" "Finance Society admin" "Viewing as site super-admin" "fs-admin@example.edu"
assert_has "super-admin club list" "/super" "All clubs" "Create a club" "ALI" "Finance Society" "finance-society"
assert_has "ALI CSV" "/api/admin/feedback" "Chat date" "s1@school.edu"
assert_lacks "ALI CSV has no other club rows" "/api/admin/feedback" "f1@school.edu"
assert_has "CSV for another club via ?club=" "/api/admin/feedback?club=finance-society" "f1@school.edu"
assert_final_url "not a member of second club -> its admin (super-admin)" "/c/finance-society/member" "/c/finance-society/admin"

echo "5. Finance Society admin (not an ALI member, not super-admin)"
login fs-admin@example.edu
assert_has "own club admin page" "/c/finance-society/admin" "Finance Society admin" "fs-host@example.edu" "f1@school.edu"
assert_lacks "own club admin shows no ALI data" "/c/finance-society/admin" "s1@school.edu" "host3@example.edu" "Viewing as site super-admin"
assert_has "own club dashboard" "/c/finance-society/member" "Fin Admin" "Weekly availability"
assert_has "ALI dashboard refuses, offers own clubs" "/member" "isn&#x27;t on the ALI eboard list" "Finance Society dashboard"
assert_final_url "ALI admin is not reachable" "/admin" "/member/login"
assert_final_url "/super is not reachable" "/super" "/member/login"
assert_status "ALI CSV forbidden" "/api/admin/feedback" 403
assert_has "own CSV allowed" "/api/admin/feedback?club=finance-society" "f1@school.edu"
assert_lacks "own CSV has no ALI rows" "/api/admin/feedback?club=finance-society" "s1@school.edu"

echo "6. person on both boards (host2)"
login host2@example.edu
assert_has "ALI dashboard as VP Events" "/member" "Host Two" "VP Events"
assert_has "Finance Society dashboard as Treasurer" "/c/finance-society/member" "Host Two" "Treasurer"
assert_final_url "not an admin anywhere: /admin bounces" "/admin" "/member"
assert_final_url "not an admin anywhere: other club admin bounces" "/c/finance-society/admin" "/c/finance-society/member"

echo "7. nobody"
: > "$JAR"
CSRF=$(curl -s -c "$JAR" -b "$JAR" "$BASE/api/auth/csrf" | sed -E 's/.*"csrfToken":"([^"]+)".*/\1/')
curl -s -c "$JAR" -b "$JAR" -o /dev/null -X POST "$BASE/api/auth/callback/dev-login" --data-urlencode "csrfToken=$CSRF" --data-urlencode "email=nobody@example.edu" --data-urlencode "callbackUrl=$BASE/"
grep -q "session-token" "$JAR" && fail "unknown email got a session" || ok "unknown email cannot sign in"

if grep -qiE "unhandled|TypeError|ReferenceError" "$LOG"; then fail "server log has errors:"; grep -iE "unhandled|TypeError|ReferenceError" "$LOG" | head; fi

echo
if [ "$FAIL" -gt 0 ]; then echo "$FAIL check(s) failed (server log: $LOG)"; exit 1; fi
echo "e2e test passed"
