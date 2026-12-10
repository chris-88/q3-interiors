#!/usr/bin/env bash
# Live check through the public gateway with the anon key: every table read or write must be
# refused, and the submission function must reach validation. Writes nothing.
#   scripts/check-anon-http.sh   (reads VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY from .env.local)
set -euo pipefail
cd "$(dirname "$0")/.."
url="$(grep '^VITE_SUPABASE_URL=' .env.local | cut -d= -f2-)"
key="$(grep '^VITE_SUPABASE_ANON_KEY=' .env.local | cut -d= -f2-)"
rest="$url/rest/v1"
headers=(-H "apikey: $key" -H "Authorization: Bearer $key" -H 'content-type: application/json')
fail=0

# Cloudflare rate-limits the public API (50 requests per 10 seconds per address). This script tests
# the public URL on purpose, so it paces itself: a 3-second pause after every 8 requests keeps it
# under about 27 a window, and two runs in a row pass. (curl runs in subshells, hence the file.)
pace_file="$(mktemp)"
trap 'rm -f "$pace_file"' EXIT
echo 0 >"$pace_file"
curl() {
  local n
  n=$(($(cat "$pace_file") + 1))
  echo "$n" >"$pace_file"
  if ((n % 8 == 0)); then sleep 3; fi
  command curl "$@"
}

expect_code() {
  local what="$1" want="$2" body="$3"
  if [[ "$body" == *"\"code\":\"$want\""* ]]; then
    echo "ok    $what"
  else
    echo "FAIL  $what: $body"
    fail=1
  fi
}

for table in enquiries form_versions staff enquiry_revisions enquiry_attribution enquiry_events \
  bookings appointment_types staff_availability calendar_connections integration_jobs communications \
  booking_settings ads ad_versions ad_variants ad_requests ad_events enquiry_photos landing_sessions estimates estimate_work_items quotes \
  calculations calculator_rate_versions doc_comments; do
  expect_code "anon cannot select $table" 42501 "$(curl -s "$rest/$table?select=*" "${headers[@]}")"
done
expect_code "anon cannot add a doc comment" 42501 \
  "$(curl -s -X POST "$rest/doc_comments" "${headers[@]}" -d '{"project":"q3","doc":"design","target":"x","body":"x"}')"
expect_code "anon cannot update enquiries" 42501 \
  "$(curl -s -X PATCH "$rest/enquiries?id=not.is.null" "${headers[@]}" -d '{"status":"contacted"}')"
expect_code "anon cannot insert enquiries" 42501 \
  "$(curl -s -X POST "$rest/enquiries" "${headers[@]}" -d '{"reference":"Q3-AAAAAA"}')"
expect_code "anon cannot change status" 42501 \
  "$(curl -s -X POST "$rest/rpc/set_enquiry_status" "${headers[@]}" \
    -d '{"p_enquiry_id":"00000000-0000-4000-8000-000000000000","p_status":"contacted"}')"
expect_code "anon cannot call the unlimited submit_enquiry" 42501 \
  "$(curl -s -X POST "$rest/rpc/submit_enquiry" "${headers[@]}" \
    -d '{"p_idempotency_key":"00000000-0000-4000-8000-000000000000","p_form_id":"enquiry","p_form_version":1,"p_answers":{}}')"
# An invalid submission fails validation and rolls back, so it leaves no rate-limit row.
expect_code "submit_enquiry_with_access validates on the server" 22023 \
  "$(curl -s -X POST "$rest/rpc/submit_enquiry_with_access" "${headers[@]}" \
    -d '{"p_idempotency_key":"00000000-0000-4000-8000-000000000000","p_form_id":"enquiry","p_form_version":1,"p_answers":{}}')"
expect_code "anon cannot run the funnel report" 42501 \
  "$(curl -s -X POST "$rest/rpc/funnel_report" "${headers[@]}" -d '{"p_from":"2026-01-01","p_to":"2026-12-31"}')"
expect_code "anon cannot run the pilot report" 42501 \
  "$(curl -s -X POST "$rest/rpc/pilot_report" "${headers[@]}" -d '{"p_from":"2026-01-01","p_to":"2026-12-31"}')"
expect_code "anon cannot run the pilot report by ad" 42501 \
  "$(curl -s -X POST "$rest/rpc/pilot_report_by_content" "${headers[@]}" -d '{"p_from":"2026-01-01","p_to":"2026-12-31","p_campaign":"x"}')"
expect_code "anon cannot record an outcome" 42501 \
  "$(curl -s -X POST "$rest/rpc/record_enquiry_outcome" "${headers[@]}" \
    -d '{"p_enquiry_id":"00000000-0000-4000-8000-000000000000","p_stage":"won","p_amount":1,"p_on":"2026-11-26"}')"
expect_code "anon cannot flag an enquiry" 42501 \
  "$(curl -s -X POST "$rest/rpc/set_chase_details" "${headers[@]}" \
    -d '{"p_enquiry_id":"00000000-0000-4000-8000-000000000000","p_flagged":true,"p_note":"test"}')"
# Visit counting: junk is refused; this script's own (non-browser) visit is not counted.
expect_code "record_visit refuses junk" 22023 \
  "$(curl -s -X POST "$rest/rpc/record_visit" "${headers[@]}" \
    -d '{"p_session_id":"00000000-0000-4000-8000-000000000000","p_surface":"admin","p_form_version":2}')"
visit_code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$rest/rpc/record_visit" "${headers[@]}" \
  -d '{"p_session_id":"00000000-0000-4000-8000-0000000000c5","p_surface":"landing","p_form_version":2}')"
if [[ "$visit_code" == 204 || "$visit_code" == 200 ]]; then echo "ok    record_visit answers a non-browser without error ($visit_code)"; else echo "FAIL  record_visit answered $visit_code"; fail=1; fi
expect_code "anon cannot send an estimate" 42501 \
  "$(curl -s -X POST "$rest/rpc/send_estimate" "${headers[@]}" \
    -d '{"p_booking_id":"00000000-0000-4000-8000-000000000000","p_price":1000,"p_percent":10,"p_work":"test"}')"
expect_code "anon cannot add an estimate work item" 42501 \
  "$(curl -s -X POST "$rest/rpc/add_estimate_work_item" "${headers[@]}" -d '{"p_project_type":"kitchen","p_label":"test"}')"
expect_code "anon cannot remove an estimate work item" 42501 \
  "$(curl -s -X POST "$rest/rpc/archive_estimate_work_item" "${headers[@]}" -d '{"p_id":"00000000-0000-4000-8000-000000000000"}')"
expect_code "anon cannot record a call held" 42501 \
  "$(curl -s -X POST "$rest/rpc/record_call_held_early" "${headers[@]}" -d '{"p_enquiry_id":"00000000-0000-4000-8000-000000000000"}')"
expect_code "anon cannot send a site visit link" 42501 \
  "$(curl -s -X POST "$rest/rpc/send_visit_link" "${headers[@]}" -d '{"p_enquiry_id":"00000000-0000-4000-8000-000000000000"}')"
expect_code "anon cannot send a quote" 42501 \
  "$(curl -s -X POST "$rest/rpc/send_quote" "${headers[@]}" -d '{"p_enquiry_id":"00000000-0000-4000-8000-000000000000","p_price":1000,"p_included":["x y"]}')"
expect_code "anon cannot resolve tokens directly" 42501 \
  "$(curl -s -X POST "$rest/rpc/resolve_enquiry_token" "${headers[@]}" -d '{"p_token":"x"}')"

# Ad review: every write path refuses anon (each with its exact arguments).
ad_rpc() {
  expect_code "anon cannot call $1" 42501 "$(curl -s -X POST "$rest/rpc/$1" "${headers[@]}" -d "$2")"
}
ad_rpc request_ad_change '{"p_ad_id":"00000000-0000-4000-8000-000000000000","p_body":"Make it bigger","p_size":"both"}'
ad_rpc withdraw_ad_request '{"p_request_id":"00000000-0000-4000-8000-000000000000"}'
ad_rpc approve_ad '{"p_ad_id":"00000000-0000-4000-8000-000000000000","p_version":1,"p_despite_open":true}'
ad_rpc archive_ad '{"p_ad_id":"00000000-0000-4000-8000-000000000000","p_archived":true}'
ad_rpc record_ad_version '{"p_version_id":"00000000-0000-4000-8000-000000000000","p_request_ids":[],"p_actor":"anon"}'
# Ad files: the bucket is private (no public URL) and anon lists nothing.
ad_public="$(curl -s -o /dev/null -w '%{http_code}' "$url/storage/v1/object/public/ads/x.png")"
if [[ "$ad_public" == 400 || "$ad_public" == 404 ]]; then echo "ok    the ads bucket has no public URLs ($ad_public)"; else echo "FAIL  public ad URL answered $ad_public"; fail=1; fi
ad_list="$(curl -s -X POST "$url/storage/v1/object/list/ads" "${headers[@]}" -d '{"prefix":""}')"
if [[ "$ad_list" == "[]" || "$ad_list" == *'"statusCode"'* || "$ad_list" == *'"error"'* ]]; then echo "ok    anon lists no ad files"; else echo "FAIL  anon listed ad files: ${ad_list:0:120}"; fail=1; fi
ad_get="$(curl -s -o /dev/null -w '%{http_code}' "$url/storage/v1/object/ads/x.png" "${headers[@]}")"
if [[ "$ad_get" != 200 ]]; then echo "ok    anon cannot read an ad file ($ad_get)"; else echo "FAIL  anon read an ad file"; fail=1; fi

# Customer photos: the bucket is private and anon sees nothing in it.
photo_public="$(curl -s -o /dev/null -w '%{http_code}' "$url/storage/v1/object/public/enquiry-photos/x.jpg")"
if [[ "$photo_public" == 400 || "$photo_public" == 404 ]]; then echo "ok    the photo bucket has no public URLs ($photo_public)"; else echo "FAIL  public photo URL answered $photo_public"; fail=1; fi
photo_list="$(curl -s -X POST "$url/storage/v1/object/list/enquiry-photos" "${headers[@]}" -d '{"prefix":"enquiries/"}')"
if [[ "$photo_list" == "[]" || "$photo_list" == *'"statusCode"'* || "$photo_list" == *'"error"'* ]]; then echo "ok    anon lists no photo files"; else echo "FAIL  anon listed photo files: ${photo_list:0:120}"; fail=1; fi
photo_put="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$url/storage/v1/object/enquiry-photos/enquiries/anon-test.jpg" \
  -H "apikey: $key" -H "Authorization: Bearer $key" -H 'content-type: image/jpeg' --data-binary 'not a photo')"
if [[ "$photo_put" != 200 ]]; then echo "ok    anon cannot upload a photo file ($photo_put)"; else echo "FAIL  anon uploaded a photo file"; fail=1; fi

# Edge Functions (slice 2).
functions="$url/functions/v1"
check() { # what, expected, actual
  if [[ "$3" == "$2" ]]; then echo "ok    $1"; else echo "FAIL  $1: got $3"; fail=1; fi
}
check "public-booking refuses an unknown token" '{"error":"invalid_token"}' \
  "$(curl -s -X POST "$functions/public-booking" "${headers[@]}" \
    -d '{"action":"context","token":"not-a-real-token-0000000000"}')"
check "public-booking refuses a details change without a valid token" '{"error":"invalid_token"}' \
  "$(curl -s -X POST "$functions/public-booking" "${headers[@]}" \
    -d '{"action":"update_details","token":"not-a-real-token-0000000000","details":{"phone":"0871234567"}}')"
check "public-booking refuses a photo without a valid token" '{"error":"invalid_token"}' \
  "$(curl -s -X POST "$functions/public-booking" "${headers[@]}" \
    -d '{"action":"add_photo","token":"not-a-real-token-0000000000","key":"00000000-0000-4000-8000-000000000000","photo":"","thumb":""}')"
check "public-booking refuses Get my quote without a valid token" '{"error":"invalid_token"}' \
  "$(curl -s -X POST "$functions/public-booking" "${headers[@]}" \
    -d '{"action":"request_quote","token":"not-a-real-token-0000000000","estimateId":"00000000-0000-4000-8000-000000000000"}')"
check "public-booking refuses a body over its size limit" '{"error":"too_large"}' \
  "$(head -c 3100000 /dev/zero | tr '\0' 'A' | curl -s -X POST "$functions/public-booking" "${headers[@]}" --data-binary @-)"
types="$(curl -s -X POST "$rest/rpc/public_appointment_types" "${headers[@]}" -d '{}')"
if [[ "$types" == "["*"duration_minutes"* && "$types" != *what_to_prepare* && "$types" != *buffer* ]]; then
  echo "ok    anon reads only the appointment lengths"
else
  echo "FAIL  public_appointment_types: ${types:0:160}"
  fail=1
fi
check "booking-worker refuses a call without the worker secret" '{"error":"forbidden"}' \
  "$(curl -s -X POST "$functions/booking-worker" "${headers[@]}" -d '{}')"
check "calendar-admin refuses a caller who is not staff" '{"error":"forbidden"}' \
  "$(curl -s -X POST "$functions/calendar-admin" "${headers[@]}" -d '{"action":"start"}')"
check "staff-booking refuses a caller who is not staff" '{"error":"forbidden"}' \
  "$(curl -s -X POST "$functions/staff-booking" "${headers[@]}" \
    -d '{"action":"cancel","bookingId":"00000000-0000-4000-8000-000000000000"}')"
check "staff-accounts refuses admin actions from anon" '{"error":"forbidden"}' \
  "$(curl -s -X POST "$functions/staff-accounts" "${headers[@]}" \
    -d '{"action":"add","name":"X","email":"x@example.invalid","role":"admin"}')"
check "staff-accounts refuses a password change from anon" '{"error":"forbidden"}' \
  "$(curl -s -X POST "$functions/staff-accounts" "${headers[@]}" \
    -d '{"action":"set_password","password":"aaaaaaaaaaaaaaaa"}')"
check "forgot password validates the address" '{"error":"invalid_email"}' \
  "$(curl -s -X POST "$functions/staff-accounts" "${headers[@]}" -d '{"action":"forgot","email":"nope"}')"
# The price calculator: refuses another site and a bad request; config carries no rates. None of
# these stores a calculation.
check "calculator refuses another site's origin" '{"error":"origin_not_allowed"}' \
  "$(curl -s -X POST "$functions/calculator" "${headers[@]}" -H 'Origin: https://evil.example' \
    -d '{"action":"config"}')"
check "calculator refuses an unknown action" '{"error":"bad_request"}' \
  "$(curl -s -X POST "$functions/calculator" "${headers[@]}" -H 'Origin: https://q3interiors.ie' \
    -d '{"action":"rates"}')"
check "calculator refuses a job it does not know" '{"error":"invalid","field":"job"}' \
  "$(curl -s -X POST "$functions/calculator" "${headers[@]}" -H 'Origin: https://q3interiors.ie' \
    -d '{"action":"calculate","job":"castle"}')"
calc_config="$(curl -s -X POST "$functions/calculator" "${headers[@]}" -H 'Origin: https://q3interiors.ie' \
  -d '{"action":"config"}')"
if [[ "$calc_config" == *'"room_types"'* && "$calc_config" != *_eur* && "$calc_config" != *percent* && "$calc_config" != *industry* ]]; then
  echo "ok    calculator config has no rates"
else
  echo "FAIL  calculator config: ${calc_config:0:160}"
  fail=1
fi
check "the OAuth callback is reachable without a JWT and refuses a bad state" \
  "https://staff.q3interiors.ie/#/settings?calendar=error&reason=expired" \
  "$(curl -s -o /dev/null -w '%{redirect_url}' "$functions/google-oauth-callback?state=bad&code=x")"
exit "$fail"
