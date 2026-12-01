// The job plan's arithmetic and search, pure and unit-tested (src/lib/job-plan.test.ts). Money is
// whole cents everywhere; a line's total is its quantity times its price each, rounded to the cent.

export type PlanStage = {
  id: string
  name: string
  position: number
  done_at: string | null
  tradesperson_id: string | null
}

export type PlanLine = {
  id: string
  stage_id: string
  product_id: string | null
  name: string
  quantity: number
  unit: string
  price_cents: number
  got_at: string | null
  position: number
}

export type Product = {
  id: string
  name: string
  unit: string
  price_cents: number
  supplier: string | null
  archived_at: string | null
  /** null = Dad's own product; else the supplier catalogue it came from ("goodwins"). */
  source?: string | null
  supplier_sku?: string | null
  source_url?: string | null
  category?: string | null
  /** The supplier's VAT-inclusive price at the last import. */
  supplier_price_cents?: number | null
  /** Staff changed a catalogue product's price; imports keep it. */
  price_edited_at?: string | null
  /** Lines on jobs that use it. */
  uses?: number
}

/** Supplier catalogues this build knows by name; an unknown source shows its supplier or slug. */
export const SOURCE_NAMES: Record<string, string> = { goodwins: 'Goodwins' }
export const sourceName = (p: Pick<Product, 'source' | 'supplier'>) =>
  p.source ? (SOURCE_NAMES[p.source] ?? p.supplier ?? p.source) : null

/**
 * A product's price as the lists show it: "€12 / bag" for his own; "€12.80 inc VAT · Goodwins"
 * from a catalogue; "€11 / each, your price · Goodwins €13.50 inc VAT" once he changed it.
 */
export function productPriceLine(p: Product): string {
  const own = `${formatCents(p.price_cents)} / ${p.unit}`
  const from = sourceName(p)
  if (!from) return p.supplier ? `${own} · ${p.supplier}` : own
  if (
    p.price_edited_at &&
    p.supplier_price_cents != null &&
    p.supplier_price_cents !== p.price_cents
  )
    return `${own}, your price · ${from} ${formatCents(p.supplier_price_cents)} inc VAT`
  if (p.price_edited_at) return `${own}, your price · ${from}`
  return `${formatCents(p.price_cents)} inc VAT · ${from}`
}

export type Tradesperson = {
  id: string
  name: string
  trade: string | null
  phone: string | null
  archived_at: string | null
}

/** A line's total in cents: quantity × price each, rounded half up to the cent. */
export function lineTotal(line: Pick<PlanLine, 'quantity' | 'price_cents'>): number {
  return Math.round(line.quantity * line.price_cents)
}

export type StageTotals = { items: number; got: number; cents: number }

export function totalsOf(
  lines: Pick<PlanLine, 'quantity' | 'price_cents' | 'got_at'>[],
): StageTotals {
  return lines.reduce(
    (t, l) => ({
      items: t.items + 1,
      got: t.got + (l.got_at ? 1 : 0),
      cents: t.cents + lineTotal(l),
    }),
    { items: 0, got: 0, cents: 0 },
  )
}

/** The stages in order, each with its lines in the order they were added. */
export function planByStage(stages: PlanStage[], lines: PlanLine[]) {
  return [...stages]
    .sort((a, b) => a.position - b.position)
    .map((stage) => {
      const own = lines
        .filter((l) => l.stage_id === stage.id)
        .sort((a, b) => a.position - b.position)
      return { stage, lines: own, totals: totalsOf(own) }
    })
}

const euro = new Intl.NumberFormat('en-IE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})
const euroCents = new Intl.NumberFormat('en-IE', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

/** "€3,420" for whole euro, "€24.50" otherwise. */
export function formatCents(cents: number): string {
  return cents % 100 === 0 ? euro.format(cents / 100) : euroCents.format(cents / 100)
}

/** Euro as people type it ("24.50", "€1,200", "1200") in cents; null when it is not a price. */
export function parseEuroToCents(text: string): number | null {
  const t = text.replace(/[€\s,]/g, '')
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null
  const [whole = '0', frac = ''] = t.split('.')
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'))
}

/** A quantity: positive, at most three decimals and 100,000. */
export function parseQuantity(text: string): number | null {
  const t = text.replace(/[\s,]/g, '')
  if (!/^\d{1,6}(\.\d{1,3})?$/.test(t)) return null
  const n = Number(t)
  return n > 0 && n <= 100000 ? n : null
}

/** "12.5", "1" (no trailing zeros) for an input's starting value. */
export const quantityText = (n: number) => String(Number(n.toFixed(3)))
/** "24.50", "1200" for an input's starting value. */
export const priceText = (cents: number) =>
  cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2)

/** Whether the typed name is already a product (any case): then there is no "Add as new". */
export function exactProduct(products: Product[], query: string): Product | null {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ')
  return products.find((p) => p.name.toLowerCase() === q) ?? null
}

/** What is still to get: the items not ticked and what they cost. */
export function toGet(lines: Pick<PlanLine, 'quantity' | 'price_cents' | 'got_at'>[]) {
  const left = lines.filter((l) => !l.got_at)
  return { items: left.length, cents: left.reduce((c, l) => c + lineTotal(l), 0) }
}

/** "To get: 3 items · €179", "Everything got", or "Nothing to get yet". */
export function toGetLine(lines: Pick<PlanLine, 'quantity' | 'price_cents' | 'got_at'>[]) {
  if (lines.length === 0) return 'Nothing to get yet'
  const t = toGet(lines)
  if (t.items === 0) return 'Everything got'
  return `To get: ${t.items} ${t.items === 1 ? 'item' : 'items'} · ${formatCents(t.cents)}`
}

/** "Next: First fix plumbing · Pat Example (Plumber)", or "Every stage done". */
export function nextStageLine(stages: PlanStage[], people: Tradesperson[]) {
  const next = [...stages].sort((a, b) => a.position - b.position).find((s) => !s.done_at)
  if (!next) return 'Every stage done'
  const who = people.find((p) => p.id === next.tradesperson_id)
  const name = who ? ` · ${who.name}${who.trade ? ` (${who.trade})` : ''}` : ''
  return `Next: ${next.name}${name}`
}

// ---------------------------------------------------------------------------------------------
// The plan's summary (UX review 5): one row per stage, the next stage up, what is left to get.
// ---------------------------------------------------------------------------------------------

/** done (ticked), now (the first stage not done), later (the rest still to come). */
export type StageStatus = 'done' | 'now' | 'later'

/** A step within a stage: a line of work and a tick (release 2). */
export type PlanStep = {
  id: string
  stage_id: string
  text: string
  position: number
  done_at: string | null
  done_by_name: string | null
}

export type StageSummary = {
  stage: PlanStage
  /** 1-based place in the job ("2 of 6"). */
  place: number
  status: StageStatus
  who: Tradesperson | null
  lines: PlanLine[]
  totals: StageTotals
  left: { items: number; cents: number }
  /** Open steps first, then the ticked ones, each in their own order. */
  steps: PlanStep[]
  stepsDone: number
}

/** A stage's steps as shown: the open ones in order, then the ticked ones below them. */
export function orderSteps(steps: PlanStep[]): PlanStep[] {
  const byPos = [...steps].sort((a, b) => a.position - b.position)
  return [...byPos.filter((s) => !s.done_at), ...byPos.filter((s) => s.done_at)]
}

/** "1/4 steps" on a stage row, or "no steps yet". */
export const stepsShort = (s: Pick<StageSummary, 'steps' | 'stepsDone'>) =>
  s.steps.length ? `${s.stepsDone}/${s.steps.length} steps` : 'no steps yet'

/** "1 of 4 steps" on the Next up card, or nothing when there are none. */
export const stepsLong = (s: Pick<StageSummary, 'steps' | 'stepsDone'>) =>
  s.steps.length ? `${s.stepsDone} of ${s.steps.length} steps` : null

export type StageTemplate = { project_type: string | null; name: string; steps: string[] }

/**
 * The usual steps for a stage, by its name (any case) from the job type's templates first, else
 * any template with that name; none for a stage he named himself. Steps already on the stage are
 * left out.
 */
export function suggestedSteps(
  templates: StageTemplate[],
  stageName: string,
  projectType: string | null,
  have: Pick<PlanStep, 'text'>[] = [],
): string[] {
  const name = stageName.trim().toLowerCase()
  const same = templates.filter((t) => t.name.trim().toLowerCase() === name && t.steps.length)
  const pick = same.find((t) => t.project_type === projectType) ?? same[0]
  const taken = new Set(have.map((h) => h.text.trim().toLowerCase()))
  return (pick?.steps ?? []).filter((s) => !taken.has(s.trim().toLowerCase()))
}

/** Every stage in job order with its status, its tradesperson, its lines and what is left. */
export function stageSummaries(
  stages: PlanStage[],
  lines: PlanLine[],
  people: Tradesperson[],
  steps: PlanStep[] = [],
): StageSummary[] {
  let nowFound = false
  return planByStage(stages, lines).map(({ stage, lines: own, totals }, n) => {
    let status: StageStatus = 'done'
    if (!stage.done_at) {
      status = nowFound ? 'later' : 'now'
      nowFound = true
    }
    return {
      stage,
      place: n + 1,
      status,
      who: people.find((p) => p.id === stage.tradesperson_id) ?? null,
      lines: own,
      totals,
      left: toGet(own),
      steps: orderSteps(steps.filter((x) => x.stage_id === stage.id)),
      stepsDone: steps.filter((x) => x.stage_id === stage.id && x.done_at).length,
    }
  })
}

/** "Pat Example, Plumber", or the name alone. */
export const whoText = (p: Pick<Tradesperson, 'name' | 'trade'>) =>
  p.trade ? `${p.name}, ${p.trade}` : p.name

/** "Pat" from "Pat Example". */
export const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] ?? name

/**
 * What a stage still needs bought, after the person: "3 to get · €57" (the value still to get, as
 * the stage's Materials header and the To get tab say), "All got" or "No materials yet". The
 * stage's total is in the plan's foot, never beside "to get".
 */
export function stageHoldsLine(s: Pick<StageSummary, 'totals' | 'left'>): string {
  if (s.totals.items === 0) return 'No materials yet'
  return s.left.items > 0 ? `${s.left.items} to get · ${formatCents(s.left.cents)}` : 'All got'
}

/** The foot of the summary: "€1,986 in all · 6 of 18 got · 1 of 6 stages done". */
export function planFootLine(stages: PlanStage[], lines: PlanLine[]): string {
  const all = totalsOf(lines)
  const done = stages.filter((s) => s.done_at).length
  return `${formatCents(all.cents)} in all · ${all.got} of ${all.items} got · ${done} of ${stages.length} stages done`
}

/** The To get list: stages in job order with only their lines not yet got; empty stages left out. */
export function toGetGroups(summaries: StageSummary[], hidden: ReadonlySet<string> = new Set()) {
  return summaries
    .map((s) => ({ ...s, lines: s.lines.filter((l) => !l.got_at && !hidden.has(l.id)) }))
    .filter((s) => s.lines.length > 0)
}

/** The units offered as chips (so "m2" and "sqm" do not split); anything else is typed. */
export const UNITS = ['each', 'm2', 'm', 'bag', 'box', 'length', 'tin'] as const
