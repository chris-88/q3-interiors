import { addDays, BUSINESS_TZ, fromLocal, parseClock, toLocal } from './time.ts'

/** Half-open interval [start, end) in epoch milliseconds. */
export type Interval = { start: number; end: number }

export type WeeklyHours = Record<string, [string, string][]>

export type AvailabilityRules = {
  weeklyHours: WeeklyHours
  minNoticeMinutes: number
  horizonDays: number
  dailyVisitLimit: number
  /** Each unused visit is worth this many calls: a visit uses this many units, a call 1. */
  callsPerVisit: number
  slotStepMinutes: number
}

export type SlotType = {
  mode: 'phone' | 'on_site'
  durationMinutes: number
  bufferBeforeMinutes: number
  bufferAfterMinutes: number
}

/** A live booking: its buffered range, its start, and whether it is a call or a site visit. */
export type Reservation = { blocked: Interval; start: number; mode: 'phone' | 'on_site' }

export type Slot = {
  start: string
  end: string
  /** Local date (YYYY-MM-DD) and time (HH:MM) in the business time zone. */
  date: string
  time: string
}

export type SlotInput = {
  now: number
  type: SlotType
  rules: AvailabilityRules
  /** Busy periods from the calendar (free/busy already expands recurring and all-day events). */
  busy: Interval[]
  reservations: Reservation[]
  tz?: string
}

const MINUTE = 60_000

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end

const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/**
 * The shared daily capacity: a day holds `dailyVisitLimit * callsPerVisit` units (3 x 2 = 6); a
 * visit uses `callsPerVisit`, a call 1. True when one more of this mode fits a day that already
 * has these live bookings. The database applies the same rule (private.day_has_room).
 */
export function dayHasRoom(
  mode: 'phone' | 'on_site',
  booked: { visits: number; calls: number },
  rules: Pick<AvailabilityRules, 'dailyVisitLimit' | 'callsPerVisit'>,
): boolean {
  const per = rules.callsPerVisit
  const used = booked.visits * per + booked.calls
  const cap = rules.dailyVisitLimit * per
  return mode === 'on_site'
    ? booked.visits < rules.dailyVisitLimit && used + per <= cap
    : used + 1 <= cap
}

/**
 * Candidate appointment starts: inside working hours (the appointment itself; buffers may fall
 * outside them), at least the minimum notice from now, within the horizon (counted in local
 * days, today included), with the buffered range clear of every busy period and live booking,
 * and only on days with room for one more of this type under the shared daily capacity.
 */
export function generateSlots({
  now,
  type,
  rules,
  busy,
  reservations,
  tz = BUSINESS_TZ,
}: SlotInput): Slot[] {
  const slots: Slot[] = []
  const earliest = now + rules.minNoticeMinutes * MINUTE
  const duration = type.durationMinutes * MINUTE
  const obstacles = [...busy, ...reservations.map((r) => r.blocked)]
  const today = toLocal(now, tz).date

  for (let day = 0; day < rules.horizonDays; day += 1) {
    const date = addDays(today, day)
    const weekday = toLocal(fromLocal(date, 12 * 60, tz) ?? now, tz).weekday
    const windows = rules.weeklyHours[String(weekday)] ?? []
    if (windows.length === 0) continue

    const sameDay = reservations.filter((r) => toLocal(r.start, tz).date === date)
    const visits = sameDay.filter((r) => r.mode === 'on_site').length
    if (!dayHasRoom(type.mode, { visits, calls: sameDay.length - visits }, rules)) continue

    for (const [from, to] of windows) {
      const open = parseClock(from)
      const close = parseClock(to)
      if (open === null || close === null || close <= open) continue
      const closeAt = fromLocal(date, close, tz) ?? fromLocal(date, close + 60, tz)
      if (closeAt === null) continue

      for (let m = open; m + type.durationMinutes <= close; m += rules.slotStepMinutes) {
        const start = fromLocal(date, m, tz)
        if (start === null) continue
        const end = start + duration
        if (end > closeAt || start < earliest) continue
        const blocked = {
          start: start - type.bufferBeforeMinutes * MINUTE,
          end: end + type.bufferAfterMinutes * MINUTE,
        }
        if (obstacles.some((o) => overlaps(o, blocked))) continue
        slots.push({
          start: new Date(start).toISOString(),
          end: new Date(end).toISOString(),
          date,
          time: clock(toLocal(start, tz).minutes),
        })
      }
    }
  }
  return slots
}

/** The window free/busy must cover to evaluate every slot `generateSlots` could return. */
export function availabilityWindow(
  now: number,
  rules: AvailabilityRules,
  type: SlotType,
): Interval {
  return {
    start: now - type.bufferBeforeMinutes * MINUTE,
    end: now + (rules.horizonDays + 1) * 24 * 60 * MINUTE + type.bufferAfterMinutes * MINUTE,
  }
}
