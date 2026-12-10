#!/usr/bin/env bash
# A real two-session race for one slot against the live database. Two enquiries (reserved test
# addresses) try to reserve the same time from two concurrent transactions: exactly one must
# win. Everything it creates is deleted at the end, pass or fail.
set -euo pipefail
DB_URL="${DATABASE_URL:-$(pass show env/q3-interiors/DATABASE_URL)}"
PSQL=(psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1)
tag="race-$(date +%s)-$$"
answers() {
  printf '{"project_type":"kitchen","description":"Race test, delete me.","location":"D07","timing":"flexible","name":"Race Test","email":"%s@example.invalid","phone":"087 000 0000"}' "$1"
}

# Each submission comes from this test's own pretend address, so the race never uses up a real
# or shared rate-limit bucket; its limiter rows are removed at the end.
submit() {
  "${PSQL[@]}" -c "select (public.submit_enquiry_with_access(gen_random_uuid(), 'enquiry', 1, '$(answers "$1")'::jsonb))->>'reference'
    from (select set_config('request.headers', '{\"cf-connecting-ip\": \"$tag\"}', false)) s"
}
a=$(submit "$tag-a")
b=$(submit "$tag-b")
cleanup() {
  "${PSQL[@]}" -c "delete from public.enquiries where reference in ('$a', '$b')" >/dev/null
  "${PSQL[@]}" -c "delete from private.rate_limit_hits where addr_hash = private.address_hash('$tag')" >/dev/null
}
trap cleanup EXIT

slot="((current_date + 12)::timestamp + interval '10 hours') at time zone 'Europe/Dublin'"
reserve() { # $1 reference, $2 delay before commit
  "${PSQL[@]}" <<SQL
begin;
select private.reserve_booking((select id from public.enquiries where reference = '$1'),
  'phone_consultation', $slot, gen_random_uuid()) ->> 'status';
select pg_sleep($2);
commit;
SQL
}

out_a=$(mktemp); out_b=$(mktemp)
reserve "$a" 2 >"$out_a" &
sleep 0.5
reserve "$b" 0 >"$out_b" &
wait

ra=$(head -1 "$out_a"); rb=$(head -1 "$out_b"); rm -f "$out_a" "$out_b"
live=$("${PSQL[@]}" -c "select count(*) from public.bookings b join public.enquiries e on e.id = b.enquiry_id
  where e.reference in ('$a', '$b') and b.state in ('reserved', 'calendar_pending', 'confirmed')")
echo "first: $ra, second: $rb, live bookings: $live"
[[ "$ra" == reserved && "$rb" == slot_unavailable && "$live" == 1 ]] || { echo "race check FAILED"; exit 1; }
echo "race check passed"

# The shared daily capacity: a far day holds 2 visits and 1 call (5 of 6 units); two sessions
# ask for the last unit at different times. Exactly one may commit. The enquiries go straight
# into the table (no staff alerts) and their calendar jobs are put off a day inside the same
# transactions, so no calendar event is made; everything is deleted at the end.
cap_refs=()
cap_enquiry() {
  "${PSQL[@]}" -c "insert into public.enquiries (reference, idempotency_key, form_id, form_version, answers, site_details)
    values ('Q3-' || upper(substr(md5(random()::text), 1, 6)), gen_random_uuid(), 'enquiry', 3,
      '{\"name\":\"Capacity Race\",\"email\":\"$tag@example.invalid\",\"phone\":\"087 000 0000\"}',
      '{\"site_address\":\"1 Test Road\"}') returning reference"
}
for _ in 1 2 3 4 5; do cap_refs+=("$(cap_enquiry)"); done
cap_list=$(printf "'%s'," "${cap_refs[@]}"); cap_list="${cap_list%,}"
cleanup() {
  "${PSQL[@]}" -c "delete from public.enquiries where reference in ('$a', '$b')" >/dev/null
  "${PSQL[@]}" -c "delete from public.enquiries where reference in ($cap_list)" >/dev/null
  "${PSQL[@]}" -c "delete from private.rate_limit_hits where addr_hash = private.address_hash('$tag')" >/dev/null
}
at() { echo "((current_date + 290)::timestamp + interval '$1 minutes') at time zone 'Europe/Dublin'"; }
defer="update public.integration_jobs set next_attempt_at = now() + interval '1 day'
  where booking_id in (select b.id from public.bookings b join public.enquiries e on e.id = b.enquiry_id
                       where e.reference in ($cap_list));"
"${PSQL[@]}" >/dev/null <<SQL
begin;
select private.reserve_booking((select id from public.enquiries where reference = '${cap_refs[0]}'), 'site_visit', $(at 300), gen_random_uuid());
select private.reserve_booking((select id from public.enquiries where reference = '${cap_refs[1]}'), 'site_visit', $(at 420), gen_random_uuid());
select private.reserve_booking((select id from public.enquiries where reference = '${cap_refs[2]}'), 'phone_consultation', $(at 540), gen_random_uuid());
$defer
commit;
SQL
last() { # $1 reference, $2 minutes after midnight, $3 delay before commit
  "${PSQL[@]}" <<SQL
begin;
select private.reserve_booking((select id from public.enquiries where reference = '$1'),
  'phone_consultation', $(at "$2"), gen_random_uuid()) ->> 'status';
$defer
select pg_sleep($3);
commit;
SQL
}
out_a=$(mktemp); out_b=$(mktemp)
last "${cap_refs[3]}" 660 2 >"$out_a" &
sleep 0.5
last "${cap_refs[4]}" 720 0 >"$out_b" &
wait
ca=$(head -1 "$out_a"); cb=$(head -1 "$out_b"); rm -f "$out_a" "$out_b"
cap_live=$("${PSQL[@]}" -c "select count(*) from public.bookings b join public.enquiries e on e.id = b.enquiry_id
  where e.reference in ($cap_list) and b.state in ('reserved', 'calendar_pending', 'confirmed')")
echo "capacity race: first $ca, second $cb, live bookings $cap_live"
[[ "$ca" == reserved && "$cb" == slot_unavailable && "$cap_live" == 4 ]] || { echo "capacity race FAILED"; exit 1; }
echo "capacity race passed"
