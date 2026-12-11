// Postgres access for the Edge Functions (Deno only; not part of the Node typecheck).
// Connects directly with SUPABASE_DB_URL, which the stack provides to the functions container,
// so the functions can call the `private` schema that PostgREST does not expose.
import postgres from 'postgres'
import type { Interval, Reservation } from './slots.ts'
import type {
  EstimateRow,
  BusinessDetails,
  QuoteRow,
  AppointmentType,
  Answers,
  BookingContext,
  BookingRow,
  BookingSettings,
  EnquirySummary,
  PendingEventDeletion,
  ChangeResult,
  SyncJob,
  CalendarConnection,
  CalendarJob,
  Communication,
  Db,
  EnquiryRow,
  PhotoReservation,
  PrepareState,
  ReserveResult,
  StaffAvailability,
} from './types.ts'
import type { AccountStore, StaffAccount } from './staff-accounts.ts'
import type { BridgeDb, EventStatus, PrefillRaw } from './estimates-bridge.ts'
import type { CalculatorDb } from './calculator.ts'
import type { CallNowDeps } from './call-now.ts'

let shared: ReturnType<typeof postgres> | null = null

export function sql() {
  if (!shared) {
    const url = Deno.env.get('SUPABASE_DB_URL')
    if (!url) throw new Error('SUPABASE_DB_URL is not set')
    shared = postgres(url, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 10 })
  }
  return shared
}

const iso = (t: Date | string) => new Date(t).toISOString()

export function createDb(): Db {
  const q = sql()
  return {
    async resolveToken(token) {
      const [row] = await q`select public.resolve_enquiry_token(${token}) as id`
      return (row?.id as string | null) ?? null
    },
    async getEnquiry(id) {
      const [row] =
        await q`select id, reference, answers, site_details, contact_requested_at, origin from public.enquiries where id = ${id}`
      if (!row) return null
      return {
        id: row.id,
        reference: row.reference,
        answers: row.answers as Answers,
        site_details: (row.site_details as Answers | null) ?? null,
        contact_requested_at: row.contact_requested_at ? iso(row.contact_requested_at) : null,
      } satisfies EnquiryRow
    },
    async listTypes() {
      return (await q`select id, label, description, what_to_prepare, mode, duration_minutes, buffer_before_minutes,
        buffer_after_minutes, requires_site_address, requires_phone, active, sort_order
        from public.appointment_types order by sort_order, id`) as unknown as AppointmentType[]
    },
    async eligibility(enquiryId, typeId) {
      const [row] = await q`select public.enquiry_booking_eligibility(${enquiryId}, ${typeId}) as e`
      return String(row?.e)
    },
    async bookableStaff() {
      const [row] = await q`select public.bookable_staff() as id`
      return (row?.id as string | null) ?? null
    },
    async getAvailability(staffId) {
      const [row] =
        await q`select staff_user_id, working_hours, min_notice_minutes, horizon_days, daily_visit_limit,
        calls_per_visit, slot_step_minutes from public.staff_availability where staff_user_id = ${staffId}`
      return (row as unknown as StaffAvailability) ?? null
    },
    async getConnection(staffId) {
      const [row] = await q`select staff_user_id, status, google_email, calendar_id
        from public.calendar_connections where staff_user_id = ${staffId}`
      return (row as unknown as CalendarConnection) ?? null
    },
    async getTokenCiphertext(staffId) {
      const [row] =
        await q`select refresh_token_ciphertext from private.calendar_tokens where staff_user_id = ${staffId}`
      return (row?.refresh_token_ciphertext as string | undefined) ?? null
    },
    async liveReservations(staffId, window: Interval, excludeBookingId): Promise<Reservation[]> {
      const rows = await q`
        select extract(epoch from lower(b.blocked)) * 1000 as bs, extract(epoch from upper(b.blocked)) * 1000 as be,
               extract(epoch from b.starts_at) * 1000 as st, t.mode
        from public.bookings b join public.appointment_types t on t.id = b.appointment_type_id
        where b.staff_user_id = ${staffId}
          and b.state in ('reserved', 'calendar_pending', 'confirmed')
          and b.id <> coalesce(${excludeBookingId ?? null}::uuid, '00000000-0000-0000-0000-000000000000'::uuid)
          and b.blocked && tstzrange(${iso(new Date(window.start))}::timestamptz, ${iso(new Date(window.end))}::timestamptz)`
      return rows.map((r) => ({
        blocked: { start: Number(r.bs), end: Number(r.be) },
        start: Number(r.st),
        mode: r.mode as 'phone' | 'on_site',
      }))
    },
    async latestBooking(enquiryId) {
      const [row] =
        await q`select to_jsonb(b) as b from public.bookings b where enquiry_id = ${enquiryId}
        order by created_at desc limit 1`
      return (row?.b as BookingRow | undefined) ?? null
    },
    async bookingByKey(key) {
      const [row] =
        await q`select to_jsonb(b) as b from public.bookings b where idempotency_key = ${key}`
      return (row?.b as BookingRow | undefined) ?? null
    },
    async reserve(enquiryId, typeId, startIso, key) {
      const [row] =
        await q`select private.reserve_booking(${enquiryId}, ${typeId}, ${startIso}::timestamptz, ${key}) as r`
      return row?.r as ReserveResult
    },
    async saveSiteDetails(enquiryId, answers) {
      await q`select private.save_site_details(${enquiryId}, ${q.json(answers)})`
    },
    async updateDetails(enquiryId, details) {
      await q`select private.update_enquiry_details(${enquiryId}, ${q.json(details)})`
    },
    async requestContact(enquiryId, reason) {
      await q`select private.request_contact(${enquiryId}, ${reason})`
    },
    async bookingContext(bookingId) {
      const [row] = await q`select private.booking_context(${bookingId}) as c`
      return (row?.c as BookingContext | null) ?? null
    },
    async claimCalendarJobs(limit, bookingId) {
      return (
        await q`select id, booking_id, attempts, max_attempts, outcome_unknown
        from private.claim_calendar_jobs(${limit}, ${bookingId ?? null})`
      ).map((r) => ({
        ...(r as unknown as CalendarJob),
        id: Number(r.id),
      }))
    },
    async calendarJobStarted(jobId) {
      await q`select private.calendar_job_started(${jobId})`
    },
    async completeCalendarJob(jobId, link) {
      await q`select private.complete_calendar_job(${jobId}, ${link})`
    },
    async retryCalendarJob(jobId, error, outcomeUnknown, delaySeconds) {
      await q`select private.retry_calendar_job(${jobId}, ${error}, ${outcomeUnknown}, ${delaySeconds})`
    },
    async failCalendarJob(jobId, error, outcomeUnknown) {
      await q`select private.fail_calendar_job(${jobId}, ${error}, ${outcomeUnknown})`
    },
    async claimCommunications(limit, bookingId) {
      return (await q`select id, enquiry_id, staff_user_id, booking_id, estimate_id, quote_id, template, recipient, dedupe_key, attempts, max_attempts,
        to_jsonb(about_start) #>> '{}' as about_start
        from private.claim_communications(${limit}, ${bookingId ?? null})`) as unknown as Communication[]
    },
    async communicationSent(id, providerId) {
      await q`select private.communication_sent(${id}, ${providerId})`
    },
    async communicationRetry(id, error, delaySeconds, final) {
      await q`select private.communication_retry(${id}, ${error}, ${delaySeconds}, ${final})`
    },
    async markDisconnected(staffId, error) {
      await q`select private.mark_calendar_disconnected(${staffId}, ${error})`
    },
    async recordCalendarError(staffId, error) {
      await q`select private.record_calendar_error(${staffId}, ${error})`
    },
    async prepareState(enquiryId) {
      const [row] = await q`select private.prepare_state(${enquiryId}) as s`
      return row?.s as PrepareState
    },
    async savePrepare(enquiryId, patch) {
      const [row] = await q`select private.save_prepare(${enquiryId}, ${q.json(patch)}) as r`
      return row?.r as { status: 'saved' | 'closed'; reason?: string }
    },
    async reservePhoto(enquiryId, key, photo) {
      // bytea goes over as hex: the driver's binary handling differs between runtimes.
      const thumb = Array.from(photo.thumb, (b) => b.toString(16).padStart(2, '0')).join('')
      const [row] = await q`select private.reserve_photo(${enquiryId}, ${key}, ${photo.bytes},
        ${photo.width}, ${photo.height}, decode(${thumb}, 'hex')) as r`
      return row?.r as PhotoReservation
    },
    async photoStored(enquiryId, photoId) {
      await q`select private.photo_stored(${enquiryId}, ${photoId})`
    },
    async removePhoto(enquiryId, photoId) {
      const [row] = await q`select private.remove_photo(${enquiryId}, ${photoId}) as r`
      return row?.r as { status: 'removed' | 'not_found' | 'closed'; path?: string }
    },
    async claimPhotoDeletions(limit) {
      const rows = await q`select private.claim_photo_deletions(${limit}) as p`
      return rows.map((r) => String(r.p))
    },
    async photoDeletionDone(paths) {
      await q`select private.photo_deletion_done(${paths}::text[])`
    },
    async photoDeletionFailed(path, error) {
      await q`select private.photo_deletion_failed(${path}, ${error})`
    },
    async estimateById(estimateId) {
      const [row] =
        await q`select id, enquiry_id, low_eur, high_eur, work_items, work_looked_at, caveats, after,
        to_jsonb(sent_at) #>> '{}' as sent_at, to_jsonb(valid_until) #>> '{}' as valid_until,
        to_jsonb(quote_requested_at) #>> '{}' as quote_requested_at
        from public.estimates where id = ${estimateId}`
      return (row as unknown as EstimateRow | undefined) ?? null
    },
    async requestQuote(enquiryId, estimateId) {
      const [row] = await q`select private.request_quote(${enquiryId}, ${estimateId}) as r`
      return row?.r as 'requested' | 'already' | 'not_found'
    },
    async getWording() {
      const rows = await q`select key, body from public.message_blocks`
      return Object.fromEntries(rows.map((r) => [r.key as string, r.body as string]))
    },
    async getSettings() {
      // The phone customers are asked to ring is the business contact phone (Business details).
      const [row] = await q`select change_cutoff_minutes, reminder_lead_minutes,
        (select contact_phone from public.business_details limit 1) as business_phone,
        booking_write_limit_per_hour, booking_read_limit_per_hour
        from public.booking_settings limit 1`
      return (
        (row as unknown as BookingSettings) ?? {
          change_cutoff_minutes: 120,
          reminder_lead_minutes: 1440,
          business_phone: null,
        }
      )
    },
    async bookingById(id) {
      const [row] = await q`select to_jsonb(b) as b from public.bookings b where id = ${id}`
      return (row?.b as BookingRow | undefined) ?? null
    },
    async liveBookingFor(enquiryId) {
      const [row] =
        await q`select to_jsonb(b) as b from public.bookings b where enquiry_id = ${enquiryId}
        and state in ('reserved', 'calendar_pending', 'confirmed') and attendance is null limit 1`
      return (row?.b as BookingRow | undefined) ?? null
    },
    async quoteById(quoteId) {
      const [row] =
        await q`select q.id, q.enquiry_id, q.number, q.version, q.price_eur, q.included, q.excluded,
        q.note, q.deposit_percent::float8 as deposit_percent, q.deposit_eur,
        to_char(q.valid_until, 'YYYY-MM-DD') as valid_until, q.terms,
        to_jsonb(q.sent_at) #>> '{}' as sent_at, q.pdf_path,
        to_jsonb(q.change_requested_at) #>> '{}' as change_requested_at,
        not exists (select 1 from public.quotes n where n.enquiry_id = q.enquiry_id and n.version > q.version) as current
        from public.quotes q where q.id = ${quoteId}`
      return (row as unknown as QuoteRow | undefined) ?? null
    },
    async quotePdfStored(quoteId, path) {
      await q`update public.quotes set pdf_path = ${path} where id = ${quoteId}`
    },
    async requestQuoteChange(enquiryId, quoteId, text) {
      const [row] =
        await q`select private.request_quote_change(${enquiryId}, ${quoteId}, ${text}) as r`
      return row?.r as 'requested' | 'not_found'
    },
    async businessDetails() {
      const [row] =
        await q`select legal_name, trading_name, contact_phone, contact_email from public.business_details limit 1`
      return (row as unknown as BusinessDetails | undefined) ?? null
    },
    async visitBookedByStaff(bookingId, actorUserId, addressAdded) {
      await q`select private.visit_booked_by_staff(${bookingId}, ${actorUserId}, ${addressAdded})`
    },
    async callBookedByStaff(bookingId, actorUserId) {
      await q`select private.call_booked_by_staff(${bookingId}, ${actorUserId})`
    },
    async cancelBooking(id, actor, reason, actorUserId) {
      const [row] =
        await q`select private.cancel_booking(${id}, ${actor}, ${reason}, ${actorUserId ?? null}) as r`
      return row?.r as ChangeResult
    },
    async rescheduleBooking(id, startIso, actor, actorUserId) {
      const [row] =
        await q`select private.reschedule_booking(${id}, ${startIso}::timestamptz, ${actor}, ${actorUserId ?? null}) as r`
      return row?.r as ChangeResult
    },
    async claimSyncJobs(limit, bookingId) {
      return (
        await q`select id, booking_id, kind, attempts, max_attempts
        from private.claim_sync_jobs(${limit}, ${bookingId ?? null})`
      ).map((r) => ({
        ...(r as unknown as SyncJob),
        id: Number(r.id),
      }))
    },
    async completeSyncJob(jobId, syncedStartIso, detail) {
      await q`select private.complete_sync_job(${jobId}, ${syncedStartIso}::timestamptz, ${detail})`
    },
    async retrySyncJob(jobId, error, delaySeconds) {
      await q`select private.retry_sync_job(${jobId}, ${error}, ${delaySeconds})`
    },
    async failSyncJob(jobId, error) {
      await q`select private.fail_sync_job(${jobId}, ${error})`
    },
    async bookingsToReconcile(limit) {
      return (await q`select to_jsonb(b) as b from private.bookings_to_reconcile(${limit}) b`).map(
        (r) => r.b as BookingRow,
      )
    },
    async recordReconcile(bookingId, mismatch) {
      await q`select private.record_reconcile(${bookingId}, ${mismatch})`
    },
    async scheduleReminder(bookingId, plannedAtIso) {
      await q`select private.schedule_reminder(${bookingId}, ${plannedAtIso}::timestamptz)`
    },
    async communicationSkipped(id, reason) {
      await q`select private.communication_skipped(${id}, ${reason})`
    },
    async rateLimitTake(bucket, addrHash, idemKey, limit) {
      const [row] =
        await q`select private.rate_limit_take(${bucket}, ${addrHash}, ${idemKey}, ${limit}) as ok`
      return Boolean(row?.ok)
    },
    async enquirySummary(enquiryId) {
      const [row] = await q`select e.id, e.reference, e.answers, e.contact_request_reason, f.schema
        from public.enquiries e
        left join public.form_versions f on f.form_id = e.form_id and f.version = e.form_version
        where e.id = ${enquiryId}`
      return (row as unknown as EnquirySummary) ?? null
    },
    async claimEventDeletions(limit) {
      return (await q`select calendar_event_id, staff_user_id, attempts
        from private.claim_event_deletions(${limit})`) as unknown as PendingEventDeletion[]
    },
    async eventDeletionDone(eventId) {
      await q`select private.event_deletion_done(${eventId})`
    },
    async eventDeletionFailed(eventId, error) {
      await q`select private.event_deletion_failed(${eventId}, ${error})`
    },
    async mintAccessToken(enquiryId) {
      const [row] = await q`select private.mint_enquiry_token(${enquiryId}) ->> 'access_token' as t`
      return String(row?.t)
    },
  }
}

/** Staff-side calendar connection writes (OAuth). */
export const oauthStore = {
  async createState(stateHash: string, staffId: string, verifier: string) {
    const q = sql()
    await q`delete from private.oauth_states where expires_at < now()`
    await q`insert into private.oauth_states (state_hash, staff_user_id, code_verifier, expires_at)
      values (${stateHash}, ${staffId}, ${verifier}, now() + interval '10 minutes')`
  },
  /** Single use: the state row is deleted as it is read. */
  async takeState(stateHash: string): Promise<{ staffId: string; verifier: string } | null> {
    const [row] =
      await sql()`delete from private.oauth_states where state_hash = ${stateHash} and expires_at > now()
      returning staff_user_id, code_verifier`
    return row
      ? { staffId: row.staff_user_id as string, verifier: row.code_verifier as string }
      : null
  },
  async store(staffId: string, email: string | null, scopes: string, ciphertext: string) {
    await sql()`select private.store_calendar_connection(${staffId}, ${email}, ${scopes}, ${ciphertext})`
  },
  async remove(staffId: string) {
    await sql()`select private.remove_calendar_connection(${staffId})`
  },
  /** Active staff only: a deactivated person is refused at their next request. */
  async isStaff(userId: string): Promise<boolean> {
    const [row] = await sql()`select 1 as ok from public.staff where user_id = ${userId} and active`
    return Boolean(row)
  },
}

/** Staff account administration (the staff-accounts function and the worker). */
export const accountStore: AccountStore = {
  async staffMember(userId) {
    const [row] = await sql()`select user_id, email, display_name, role, active
      from public.staff where user_id = ${userId}`
    return (row as unknown as StaffAccount | undefined) ?? null
  },
  async authUserIdByEmail(email) {
    const [row] = await sql()`select id from auth.users where lower(email) = ${email.toLowerCase()}`
    return (row?.id as string | undefined) ?? null
  },
  async addStaff(userId, email, name, role) {
    await sql()`select private.add_staff(${userId}, ${email}, ${name}, ${role})`
  },
  async setActive(userId, active) {
    await sql()`select private.set_staff_active(${userId}, ${active})`
  },
  async setRole(userId, role) {
    await sql()`select private.set_staff_role(${userId}, ${role})`
  },
  async queueAccountEmail(userId, template, requestId) {
    await sql()`select private.queue_staff_account_email(${userId}, ${template}, ${requestId})`
  },
  async activeStaffByEmail(email) {
    const [row] = await sql()`select private.active_staff_by_email(${email}) as id`
    return (row?.id as string | null | undefined) ?? null
  },
  async rateLimitTake(addrHash, limit) {
    const [row] =
      await sql()`select private.rate_limit_take('password_reset', ${addrHash}, ${null}, ${limit}) as ok`
    return Boolean(row?.ok)
  },
  async kickWorker() {
    await sql()`select private.kick_worker()`
  },
}

/** The estimates bridge's store: private.bridge_* as postgres (never granted to the API roles). */
export const bridgeStore: BridgeDb = {
  async staff(email) {
    const [row] = await sql()`select b.display_name, s.role
      from private.bridge_staff(${email}) b join public.staff s on s.user_id = b.user_id`
    return row
      ? { name: (row.display_name as string | null) ?? null, admin: row.role === 'admin' }
      : null
  },
  async house() {
    const [row] =
      await sql()`select trading_name, legal_name, contact_phone, contact_email from public.business_details limit 1`
    return {
      name:
        (row?.trading_name as string | null) ||
        (row?.legal_name as string | null) ||
        'Q3 Interiors',
      phone: (row?.contact_phone as string | null) ?? null,
      email: (row?.contact_email as string | null) ?? null,
    }
  },
  async prefill(enquiryId, staffEmail) {
    const [row] = await sql()`select private.bridge_prefill(${enquiryId}, ${staffEmail}) as v`
    return (row?.v as PrefillRaw | null | undefined) ?? null
  },
  async event(e) {
    const [row] = await sql()`select private.bridge_estimate_event(
      ${e.enquiryId}, ${e.staffEmail}, ${e.kind}, ${e.estimateId}, ${e.version},
      ${e.lowCents}, ${e.highCents}, ${e.vatLabel}, ${e.at}) as v`
    const v = (row?.v ?? {}) as { status?: EventStatus; estimate_row_id?: string | null }
    return { status: v.status ?? 'not_found', estimateRowId: v.estimate_row_id ?? null }
  },
  async mintAccessToken(enquiryId) {
    const [row] =
      await sql()`select private.mint_enquiry_token(${enquiryId}) ->> 'access_token' as t`
    return String(row?.t ?? '')
  },
  async rateLimit() {
    const [row] =
      await sql()`select private.rate_limit_take('bridge', 'q3-estimates', ${null}, ${BRIDGE_LIMIT}) as ok`
    return Boolean(row?.ok)
  },
}
const BRIDGE_LIMIT = 600

/** "Call now" taps and limits, bound to one caller's address hash (never stored with a tap). */
export function callNowDb(addrHash: string): Pick<CallNowDeps, 'saveTap' | 'limit'> {
  const q = sql()
  return {
    async saveTap(t) {
      await q`insert into public.call_now_taps (path, utm_source, utm_medium, utm_campaign,
          utm_content, utm_term)
        values (${t.path}, ${t.utm.source}, ${t.utm.medium}, ${t.utm.campaign}, ${t.utm.content},
          ${t.utm.term})`
    },
    async limit(bucket) {
      const tap = bucket === 'tap'
      const [row] = await q`select call_now_tap_limit_per_hour as t,
        booking_read_limit_per_hour as r from public.booking_settings limit 1`
      const n = Number((tap ? row?.t : row?.r) ?? (tap ? 30 : 300))
      const [ok] = await q`select private.rate_limit_take(${tap ? 'call_now' : 'booking_read'},
        ${addrHash}, ${null}, ${n}) as ok`
      return Boolean(ok?.ok)
    },
  }
}

/** The price calculator's store, bound to one caller's address hash (never the address). */
export function calculatorDb(addrHash: string): CalculatorDb {
  const q = sql()
  return {
    async currentRates() {
      const [row] = await q`select version, to_char(checked_month, 'YYYY-MM') as month,
        show_industry, rates from public.calculator_rate_versions order by version desc limit 1`
      if (!row) return null
      return {
        version: Number(row.version),
        checkedMonth: String(row.month),
        showIndustry: Boolean(row.show_industry),
        rates: row.rates,
      }
    },
    async save(c) {
      await q`insert into public.calculations (id, rate_version, job, answers, lines,
        industry_low_eur, industry_high_eur, q3_low_eur, q3_high_eur, shown_low_eur, shown_high_eur,
        source, utm_source, utm_medium, utm_campaign, utm_content, utm_term)
        values (${c.id}, ${c.rateVersion}, ${c.job}, ${q.json(c.answers as never)},
          ${q.json(c.lines as never)}, ${c.industry.low}, ${c.industry.high}, ${c.q3.low},
          ${c.q3.high}, ${c.shown.low}, ${c.shown.high}, ${c.source}, ${c.utm.source},
          ${c.utm.medium}, ${c.utm.campaign}, ${c.utm.content}, ${c.utm.term})`
    },
    async saveQualify(id, result) {
      const rows = await q`update public.calculations
        set qualify_answers = ${q.json(result.answers as never)}, qualify_outcome = ${result.outcome},
            qualify_reason = ${result.reason}, qualified_at = now()
        where id = ${id} returning id`
      return rows.length > 0
    },
    async saveFollowUp(id, f) {
      const [row] = await q`select qualify_outcome from public.calculations where id = ${id}`
      if (!row) return 'unknown'
      if (row.qualify_outcome !== 'no') return 'not_eligible'
      // Sending again replaces the earlier one (and clears any "contacted").
      await q`insert into public.calculation_follow_ups
          (calculation_id, name, phone, email, get_in_touch, note)
        values (${id}, ${f.name}, ${f.phone}, ${f.email}, ${f.when}, ${f.note})
        on conflict (calculation_id) do update set
          name = excluded.name, phone = excluded.phone, email = excluded.email,
          get_in_touch = excluded.get_in_touch, note = excluded.note, created_at = now(),
          contacted_at = null, contacted_by = null, contacted_by_name = null`
      return 'ok'
    },
    async limit(bucket) {
      const write = bucket === 'write'
      const [row] = await q`select calculator_limit_per_hour as w, booking_read_limit_per_hour as r
        from public.booking_settings limit 1`
      const n = Number((write ? row?.w : row?.r) ?? (write ? 60 : 300))
      const [ok] = await q`select private.rate_limit_take(${write ? 'calculator' : 'booking_read'},
        ${addrHash}, ${null}, ${n}) as ok`
      return Boolean(ok?.ok)
    },
  }
}
