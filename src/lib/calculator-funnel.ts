import { z } from 'zod'

/*
 * The Report's Funnel section (vault brief q3-funnel-report-brief; docs/funnel.md): from the price
 * calculator to a won job, by campaign, from public.calculator_funnel. Pure, so it is tested
 * without a browser.
 */

const n = z.coerce.number().int().nonnegative().catch(0)

export const funnelRowSchema = z.object({
  campaign: z.string(),
  name: z.string().nullable().default(null),
  saw_price: n,
  answered: n,
  qualified: n,
  not_area: n,
  not_rent: n,
  not_timing: n,
  not_budget: n,
  left_details: n.default(0),
  booked: n,
  booked_call: n,
  booked_visit: n,
  booked_qualified: n,
  booked_anyway: n,
  booked_unanswered: n,
  call_held: n,
  estimate_sent: n,
  quote_sent: n,
  won: n,
  booked_other: n,
  booked_after: n,
  /** How many of booked_other were phone enquiries (absent before 2026-12-12). */
  booked_other_phone: n.default(0),
})
export type CalculatorFunnelRow = z.infer<typeof funnelRowSchema>

const KEYS = Object.keys(funnelRowSchema.shape).filter(
  (k) => k !== 'campaign' && k !== 'name',
) as (keyof Omit<CalculatorFunnelRow, 'campaign' | 'name'>)[]

/** The total of every campaign (the rows are additive). */
export function totalOf(rows: CalculatorFunnelRow[]): CalculatorFunnelRow {
  const t = { campaign: '(all)', name: 'All campaigns' } as CalculatorFunnelRow
  for (const k of KEYS) t[k] = rows.reduce((sum, r) => sum + r[k], 0)
  return t
}

/** Under this many at the step before, a percentage says nothing. */
export const TOO_FEW = 20

/**
 * "62 of 140, 44%", "6 of 12, too few to say", or null when there is nothing to compare with
 * (or more came through than the step before, which a percentage would only confuse).
 */
export function ofText(count: number, before: number, what = ''): string | null {
  if (before === 0 || count > before) return null
  const tail = what ? ` ${what}` : ''
  if (before < TOO_FEW) return `${count} of ${before}${tail}, too few to say`
  return `${count} of ${before}${tail}, ${Math.round((count / before) * 100)}%`
}

export type Step = {
  key: string
  label: string
  count: number
  /** "x of y, z%" from the step before. */
  of: string | null
  /** Small figures beside the step: "Calls 3 · Site visits 1". */
  extra: { label: string; count: number }[]
}

/** The steps, in order, with each one's share of the step before. */
export function stepsOf(r: CalculatorFunnelRow): Step[] {
  const notQualified = r.not_area + r.not_rent + r.not_timing + r.not_budget
  return [
    { key: 'saw_price', label: 'Saw a price', count: r.saw_price, of: null, extra: [] },
    {
      key: 'answered',
      label: 'Answered the questions',
      count: r.answered,
      of: ofText(r.answered, r.saw_price),
      extra: [],
    },
    {
      key: 'qualified',
      label: 'Qualified',
      count: r.qualified,
      of: ofText(r.qualified, r.answered),
      extra: [
        { label: 'Did not qualify', count: notQualified },
        { label: 'Outside the area', count: r.not_area },
        { label: 'Renting', count: r.not_rent },
        { label: 'Timing', count: r.not_timing },
        { label: 'Budget', count: r.not_budget },
        { label: 'Left their details', count: r.left_details },
      ],
    },
    {
      key: 'booked',
      label: 'Booked',
      count: r.booked,
      of: ofText(r.booked_qualified, r.qualified, 'who qualified'),
      extra: [
        { label: 'Calls', count: r.booked_call },
        { label: 'Site visits', count: r.booked_visit },
        { label: 'Booked anyway', count: r.booked_anyway },
        { label: 'Booked without the questions', count: r.booked_unanswered },
      ],
    },
    {
      key: 'call_held',
      label: 'Call held',
      count: r.call_held,
      of: ofText(r.call_held, r.booked),
      extra: [],
    },
    {
      key: 'estimate_sent',
      label: 'Estimate sent',
      count: r.estimate_sent,
      of: ofText(r.estimate_sent, r.call_held),
      extra: [],
    },
    {
      key: 'quote_sent',
      label: 'Quote sent',
      count: r.quote_sent,
      of: ofText(r.quote_sent, r.estimate_sent),
      extra: [],
    },
    { key: 'won', label: 'Won', count: r.won, of: ofText(r.won, r.quote_sent), extra: [] },
  ]
}

/** The whole run: booked and won as a share of "Saw a price". */
export function wholeRun(r: CalculatorFunnelRow): { booked: string | null; won: string | null } {
  return {
    booked: ofText(r.booked, r.saw_price, 'who saw a price'),
    won: ofText(r.won, r.saw_price, 'who saw a price'),
  }
}

/** "No campaign", the campaign's name with its tag, or the tag alone. */
export function campaignTitle(r: Pick<CalculatorFunnelRow, 'campaign' | 'name'>): string {
  if (r.campaign === '(unknown)') return 'No campaign'
  return r.name ? `${r.name} (${r.campaign})` : r.campaign
}

// ---------------------------------------------------------------------------------------------
// The phone line (public.phone_funnel)
// ---------------------------------------------------------------------------------------------

const count = z.object({ count: n })
export const phoneFunnelSchema = z.object({
  taps: n,
  taps_by_page: z
    .array(z.unknown())
    .default([])
    .transform((rows) =>
      rows.flatMap((r) => {
        const p = count.extend({ path: z.string() }).safeParse(r)
        return p.success ? [p.data] : []
      }),
    ),
  taps_by_campaign: z
    .array(z.unknown())
    .default([])
    .transform((rows) =>
      rows.flatMap((r) => {
        const p = count.extend({ campaign: z.string() }).safeParse(r)
        return p.success ? [p.data] : []
      }),
    ),
  enquiries: n,
  call_held: n,
  /** Null until visit links are recorded (slice C). */
  visit_links_shared: z.coerce.number().int().nonnegative().nullable().catch(null).default(null),
  visits_booked: n,
  estimate_sent: n,
  quote_sent: n,
  won: n,
})
export type PhoneFunnel = z.infer<typeof phoneFunnelSchema>

/** The phone enquiries' steps, each as a share of the step before (as the main list). */
export function phoneStepsOf(p: PhoneFunnel): Step[] {
  const steps: Step[] = [
    { key: 'enquiries', label: 'Phone enquiries added', count: p.enquiries, of: null, extra: [] },
    {
      key: 'call_held',
      label: 'Call held',
      count: p.call_held,
      of: ofText(p.call_held, p.enquiries),
      extra: [],
    },
  ]
  let before = p.call_held
  if (p.visit_links_shared !== null) {
    steps.push({
      key: 'visit_links_shared',
      label: 'Visit link shared',
      count: p.visit_links_shared,
      of: ofText(p.visit_links_shared, p.call_held),
      extra: [],
    })
  }
  steps.push({
    key: 'visits_booked',
    label: 'Site visit booked',
    count: p.visits_booked,
    of: ofText(p.visits_booked, p.visit_links_shared ?? before),
    extra: [],
  })
  before = p.visits_booked
  steps.push(
    {
      key: 'estimate_sent',
      label: 'Estimate sent',
      count: p.estimate_sent,
      of: ofText(p.estimate_sent, before),
      extra: [],
    },
    {
      key: 'quote_sent',
      label: 'Quote sent',
      count: p.quote_sent,
      of: ofText(p.quote_sent, p.estimate_sent),
      extra: [],
    },
    { key: 'won', label: 'Won', count: p.won, of: ofText(p.won, p.quote_sent), extra: [] },
  )
  return steps
}

/** Cost per qualified lead and per booking, only where spend was entered and there is someone. */
export function costs(
  spendCents: number | null,
  r: CalculatorFunnelRow,
): { perQualified: number | null; perBooking: number | null } | null {
  if (spendCents === null || spendCents <= 0) return null
  return {
    perQualified: r.qualified > 0 ? Math.round(spendCents / r.qualified) : null,
    perBooking: r.booked > 0 ? Math.round(spendCents / r.booked) : null,
  }
}
