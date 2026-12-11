import { Fragment } from 'react'
import { useQuery } from '@tanstack/react-query'
import { toApiError } from '@/api/errors'
import { useCampaignCosts } from '@/api/campaigns'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  campaignTitle,
  costs,
  funnelRowSchema,
  stepsOf,
  totalOf,
  wholeRun,
  type CalculatorFunnelRow,
} from '@/lib/calculator-funnel'
import { formatEuroCents } from '@/lib/campaigns'
import { supabase } from '@/lib/supabase'
import { parseRows } from '@/lib/tolerant'

/*
 * The Report's Funnel section (vault brief q3-funnel-report-brief; docs/funnel.md): from the
 * price calculator to a won job, for people who saw a price in the range, followed through
 * wherever their later steps happened. Counts only; nothing new is tracked.
 */

function useCalculatorFunnel(from: string, to: string) {
  return useQuery({
    queryKey: ['calculator-funnel', from, to],
    enabled: from !== '' && to !== '' && from <= to,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('calculator_funnel', { p_from: from, p_to: to })
      if (error) throw toApiError(error)
      return parseRows(funnelRowSchema, data, 'the funnel')
    },
  })
}

type Cost = ReturnType<typeof costs>

/** The steps as a list, for a phone: each with its count and its share of the step before. */
function Steps({ row, cost }: { row: CalculatorFunnelRow; cost: Cost }) {
  const run = wholeRun(row)
  return (
    <>
      <ol className="mt-2 flex flex-col">
        {stepsOf(row).map((s) => {
          const extra = s.extra.filter((e) => e.count > 0)
          return (
            <li key={s.key} className="border-t py-2 first:border-t-0">
              <div className="flex items-baseline justify-between gap-3">
                <span>{s.label}</span>
                <span className="text-base font-medium tabular-nums">{s.count}</span>
              </div>
              {s.of && <p className="text-muted-foreground text-sm">{s.of}</p>}
              {extra.length > 0 && (
                <ul className="text-muted-foreground mt-1 flex flex-col gap-0.5 text-sm">
                  {extra.map((e) => (
                    <li key={e.label} className="flex justify-between gap-3 pl-3">
                      <span>{e.label}</span>
                      <span className="tabular-nums">{e.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ol>
      <dl className="mt-2 flex flex-col gap-1 border-t pt-2 text-sm">
        {run.booked && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Booked, the whole run</dt>
            <dd className="text-right tabular-nums">{run.booked}</dd>
          </div>
        )}
        {run.won && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Won, the whole run</dt>
            <dd className="text-right tabular-nums">{run.won}</dd>
          </div>
        )}
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Booked, not through the calculator</dt>
          <dd className="tabular-nums">{row.booked_other}</dd>
        </div>
        {cost?.perQualified != null && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Cost per qualified lead</dt>
            <dd className="tabular-nums">{formatEuroCents(cost.perQualified)}</dd>
          </div>
        )}
        {cost?.perBooking != null && (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Cost per booking</dt>
            <dd className="tabular-nums">{formatEuroCents(cost.perBooking)}</dd>
          </div>
        )}
      </dl>
    </>
  )
}

/**
 * From 1024px: one table, the steps as rows and the campaigns as columns (the Report is narrow;
 * there are few campaigns), with each step's share of the step before under its count.
 */
function FunnelTable({
  rows,
  total,
  costFor,
}: {
  rows: CalculatorFunnelRow[]
  total: CalculatorFunnelRow
  costFor: (r: CalculatorFunnelRow) => Cost
}) {
  const columns = [
    { row: total, head: 'All campaigns' },
    ...rows.map((r) => ({ row: r, head: campaignTitle(r) })),
  ]
  const steps = columns.map((c) => stepsOf(c.row))
  const labels = stepsOf(total).map((s) => s.label)
  // Small figures under a step: the extras of stepsOf(), by label, under the step they belong to.
  const extras = (li: number) => stepsOf(total)[li]?.extra.map((e) => e.label) ?? []
  const costCols = columns.map((c) => costFor(c.row))
  const showCosts = costCols.some((c) => c !== null)
  const cell = 'py-2 pl-3 text-right align-top tabular-nums'
  return (
    <div className="hidden overflow-x-auto lg:block">
      <table className="w-full text-sm">
        <caption className="sr-only">
          The funnel: counts at each step, from seeing a price to a won job, for all campaigns and
          each campaign
        </caption>
        <thead>
          <tr className="text-muted-foreground align-bottom">
            <th scope="col" className="py-1 text-left font-normal">
              Step
            </th>
            {columns.map((c) => (
              <th key={c.head} scope="col" className="py-1 pl-3 text-right font-normal">
                {c.head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {labels.map((label, li) => (
            <Fragment key={label}>
              <tr className="border-t">
                <th scope="row" className="py-2 text-left align-top font-normal">
                  {label}
                </th>
                {steps.map((st, ci) => (
                  <td key={ci} className={cell}>
                    <span className="font-medium">{st[li]?.count}</span>
                    {st[li]?.of && (
                      <span className="text-muted-foreground block text-xs">{st[li]?.of}</span>
                    )}
                  </td>
                ))}
              </tr>
              {extras(li)
                .filter((extraLabel) => li === 2 || ['Booked anyway'].includes(extraLabel))
                .map((extraLabel) => (
                  <tr key={extraLabel}>
                    <th
                      scope="row"
                      className="text-muted-foreground py-1 pl-3 text-left font-normal"
                    >
                      {extraLabel}
                    </th>
                    {columns.map((c) => (
                      <td
                        key={c.head}
                        className="text-muted-foreground py-1 pl-3 text-right tabular-nums"
                      >
                        {stepsOf(c.row)[li]?.extra.find((e) => e.label === extraLabel)?.count ?? 0}
                      </td>
                    ))}
                  </tr>
                ))}
            </Fragment>
          ))}
          <tr className="border-t">
            <th scope="row" className="py-2 text-left font-normal">
              Booked, not through the calculator
            </th>
            {columns.map((c) => (
              <td key={c.head} className={cell}>
                {c.row.booked_other}
              </td>
            ))}
          </tr>
          {showCosts && (
            <>
              <tr className="border-t">
                <th scope="row" className="py-2 text-left font-normal">
                  Cost per qualified lead
                </th>
                {costCols.map((c, ci) => (
                  <td key={ci} className={cell}>
                    {c?.perQualified != null ? formatEuroCents(c.perQualified) : ''}
                  </td>
                ))}
              </tr>
              <tr>
                <th scope="row" className="py-2 text-left font-normal">
                  Cost per booking
                </th>
                {costCols.map((c, ci) => (
                  <td key={ci} className={cell}>
                    {c?.perBooking != null ? formatEuroCents(c.perBooking) : ''}
                  </td>
                ))}
              </tr>
            </>
          )}
        </tbody>
      </table>
    </div>
  )
}

export function CalculatorFunnel({
  from,
  to,
  isAdmin,
}: {
  from: string
  to: string
  isAdmin: boolean
}) {
  const funnel = useCalculatorFunnel(from, to)
  // Spend is admin-only; others see the counts without costs.
  const spend = useCampaignCosts(from, to, isAdmin)
  const rows = funnel.data ?? []
  const total = totalOf(rows)
  const spendBy = new Map((spend.data ?? []).map((s) => [s.campaign, s.spend_cents]))
  const costFor = (r: CalculatorFunnelRow): Cost => {
    if (!isAdmin) return null
    if (r.campaign === '(all)') {
      const sum = rows.reduce((t, x) => t + (spendBy.get(x.campaign) ?? 0), 0)
      return costs(sum > 0 ? sum : null, r)
    }
    return costs(spendBy.get(r.campaign) ?? null, r)
  }
  return (
    <section aria-labelledby="funnel-heading" className="flex flex-col gap-3">
      <h2 id="funnel-heading" className="text-title text-ink mt-4 font-medium">
        Funnel
      </h2>
      <p className="text-muted-foreground -mt-2 text-sm">
        People who saw a price on the price calculator in the date range, followed through to a won
        job. Each run of the calculator counts once.
      </p>
      {funnel.isPending ? (
        <Skeleton className="h-64 w-full" aria-label="Loading the funnel" />
      ) : funnel.isError ? (
        <Alert variant="destructive">
          <AlertTitle>Could not load the funnel</AlertTitle>
          <AlertDescription>
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => void funnel.refetch()}
            >
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : rows.length === 0 ? (
        <p className="bg-background text-muted-foreground rounded-xl border p-6 text-center">
          Nobody saw a price in this range.
        </p>
      ) : (
        <>
          <div className="lg:hidden">
            <section aria-labelledby="funnel-all" className="bg-background rounded-xl border p-4">
              <h3 id="funnel-all" className="font-medium">
                All campaigns
              </h3>
              <Steps row={total} cost={costFor(total)} />
            </section>
            <h3 className="text-muted-foreground mt-4 mb-2 text-sm font-medium">By campaign</h3>
            <div className="flex flex-col gap-2">
              {rows.map((r) => (
                <details key={r.campaign} className="bg-background group rounded-xl border">
                  <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 py-2">
                    <span className="font-medium">{campaignTitle(r)}</span>
                    <span className="text-muted-foreground text-sm tabular-nums">
                      {r.saw_price} saw a price · {r.booked} booked
                    </span>
                  </summary>
                  <div className="border-t px-4 pb-3">
                    <Steps row={r} cost={costFor(r)} />
                  </div>
                </details>
              ))}
            </div>
          </div>
          <FunnelTable rows={rows} total={total} costFor={costFor} />
          {total.booked_after > 0 && (
            <p className="text-muted-foreground text-sm">
              {total.booked_after} of the bookings above came in after this range, so the Report
              above counts them in a later range.
            </p>
          )}
        </>
      )}
      <ul className="text-muted-foreground flex list-disc flex-col gap-1 pl-5 text-sm">
        <li>
          Visits to the website are not counted here: the website records no visits, so the funnel
          starts at "Saw a price".
        </li>
        <li>Clicks on the ad itself are in Meta, not here.</li>
        <li>
          When the Meta pixel is on, Meta's count of people reaching the yes page will be lower than
          ours: it only counts people who agreed to it.
        </li>
      </ul>
    </section>
  )
}
