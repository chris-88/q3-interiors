import { z } from 'zod'
import { parseRows } from './tolerant'

/*
 * "Leave your number" follow-ups (docs/calculator.md, "follow_up"): people who did not qualify on
 * the price calculator and asked Q3 to get in touch later. Nothing is sent to them by the system;
 * a person rings or emails. Pure, so it is tested without a browser.
 */

const line = z.object({ label: z.string().optional() }).passthrough()

export const followUpSchema = z.object({
  calculation_id: z.string(),
  name: z.string(),
  phone: z.string().nullable().default(null),
  email: z.string().nullable().default(null),
  get_in_touch: z.string(),
  note: z.string().nullable().default(null),
  created_at: z.string(),
  contacted_at: z.string().nullable().default(null),
  contacted_by_name: z.string().nullable().default(null),
  calculations: z
    .object({
      job: z.string().nullable().default(null),
      lines: z
        .array(z.unknown())
        .nullable()
        .default(null)
        .transform((rows) => parseRows(line, rows ?? [], 'calculator rooms')),
      shown_low_eur: z.number().nullable().default(null),
      shown_high_eur: z.number().nullable().default(null),
      qualify_answers: z.array(z.unknown()).nullable().default(null),
      qualify_outcome: z.string().nullable().default(null),
      qualify_reason: z.string().nullable().default(null),
    })
    .nullable()
    .catch(null),
})
export type FollowUp = z.infer<typeof followUpSchema>

const MONTHS: Record<string, number> = { '3m': 3, '6m': 6, '12m': 12 }
const monthYear = new Intl.DateTimeFormat('en-IE', {
  month: 'long',
  year: 'numeric',
  timeZone: 'Europe/Dublin',
})

/**
 * "Get in touch around March 2027": the month they asked for, counted from when they sent it. A
 * `when` this build does not know reads as stored.
 */
export function getInTouchText(createdAt: string, when: string): string {
  const months = MONTHS[when]
  const sent = new Date(createdAt)
  if (months === undefined || Number.isNaN(sent.getTime())) return `Get in touch: ${when}`
  const at = new Date(Date.UTC(sent.getUTCFullYear(), sent.getUTCMonth() + months, 15))
  return `Get in touch around ${monthYear.format(at)}`
}

/** The job they priced, from the stored room labels: "Bathroom", "Kitchen and Bathroom". */
export function jobText(f: FollowUp): string | null {
  const labels = (f.calculations?.lines ?? []).flatMap((l) => (l.label ? [l.label] : []))
  if (labels.length === 0) return null
  if (labels.length === 1) return labels[0] ?? null
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
}

/** Open ones first, the soonest to get in touch first; contacted ones after, newest first. */
export function sortFollowUps(list: FollowUp[]): { open: FollowUp[]; contacted: FollowUp[] } {
  const due = (f: FollowUp) => {
    const sent = Date.parse(f.created_at)
    return sent + (MONTHS[f.get_in_touch] ?? 0) * 30 * 86_400_000
  }
  return {
    open: list.filter((f) => !f.contacted_at).sort((a, b) => due(a) - due(b)),
    contacted: list
      .filter((f) => f.contacted_at)
      .sort((a, b) => (b.contacted_at ?? '').localeCompare(a.contacted_at ?? '')),
  }
}

/** tel: link from a typed number (digits and a leading +). */
export function telHref(phone: string): string {
  const plus = phone.trim().startsWith('+') ? '+' : ''
  return `tel:${plus}${phone.replace(/[^0-9]/g, '')}`
}
