-- private.day_has_room runs inside private.reserve_booking and private.reschedule_booking, which
-- service_role may run (as the booking functions do); it needs the same grant. Anon and
-- authenticated still may not run it.
grant execute on function private.day_has_room(uuid, date, text, uuid) to service_role;
