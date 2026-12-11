import { useState } from 'react'
import { Mail, Phone } from 'lucide-react'
import { useDeleteFollowUp, useFollowUps, useMarkContacted } from '@/api/follow-ups'
import { Confirm } from '@/components/staff/confirm'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { qualifyOf, rangeText } from '@/lib/calculator-seen'
import { getInTouchText, jobText, sortFollowUps, telHref, type FollowUp } from '@/lib/follow-ups'
import { formatDayMonth } from '@/lib/format'

/*
 * Follow-ups: people who did not qualify on the price calculator and left their details on the
 * no page, asking Q3 to get in touch later (docs/calculator.md, "follow_up"). The system sends
 * them nothing: someone rings or emails, then marks it contacted. Contacted ones fold away.
 */

function FollowUpCard({ f }: { f: FollowUp }) {
  const mark = useMarkContacted()
  const remove = useDeleteFollowUp()
  const [deleting, setDeleting] = useState(false)
  const c = f.calculations
  const reason = c ? qualifyOf(c)?.outcome : null
  const job = jobText(f)
  const range = c ? rangeText(c.shown_low_eur ?? undefined, c.shown_high_eur ?? undefined) : null
  const id = `fu-${f.calculation_id.slice(0, 8)}`
  const contacted = f.contacted_at !== null
  return (
    <li>
      <section
        aria-labelledby={id}
        className="bg-background flex flex-col gap-2 rounded-md border p-4"
      >
        <div className="flex flex-col">
          <h2 id={id} className="text-base font-medium break-words">
            {f.name}
          </h2>
          <p className="text-sm">{getInTouchText(f.created_at, f.get_in_touch)}</p>
          <p className="text-muted-foreground text-sm">Sent {formatDayMonth(f.created_at)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {f.phone && (
            <a
              href={telHref(f.phone)}
              className="hover:bg-soft inline-flex min-h-12 items-center gap-2 rounded-md border px-3 text-sm"
            >
              <Phone className="size-4" aria-hidden="true" />
              <span>
                <span className="sr-only">Ring </span>
                {f.phone}
              </span>
            </a>
          )}
          {f.email && (
            <a
              href={`mailto:${f.email}`}
              className="hover:bg-soft inline-flex min-h-12 min-w-0 items-center gap-2 rounded-md border px-3 text-sm break-all"
            >
              <Mail className="size-4 shrink-0" aria-hidden="true" />
              <span>
                <span className="sr-only">Email </span>
                {f.email}
              </span>
            </a>
          )}
        </div>
        <dl className="flex flex-col gap-1 text-sm">
          {reason && (
            <div>
              <dt className="sr-only">Why not now</dt>
              <dd>{reason}</dd>
            </div>
          )}
          {(job || range) && (
            <div>
              <dt className="text-muted-foreground inline">They saw: </dt>
              <dd className="inline">{[job, range].filter(Boolean).join(', ')}</dd>
            </div>
          )}
          {f.note && (
            <div>
              <dt className="text-muted-foreground inline">Their note: </dt>
              <dd className="inline break-words">“{f.note}”</dd>
            </div>
          )}
          {contacted && (
            <div>
              <dt className="sr-only">Contacted</dt>
              <dd className="text-muted-foreground">
                Contacted{f.contacted_by_name ? ` by ${f.contacted_by_name}` : ''} on{' '}
                {formatDayMonth(f.contacted_at ?? '')}
              </dd>
            </div>
          )}
        </dl>
        {deleting ? (
          <Confirm
            question={`Delete ${f.name}'s details?`}
            detail="Their name, number, email and note are removed. The price they saw stays in the report."
            confirm="Delete"
            danger
            pending={remove.isPending}
            pendingLabel="Deleting…"
            error={remove.isError ? 'Not deleted. Please try again.' : null}
            onConfirm={() => remove.mutate(f.calculation_id)}
            onCancel={() => setDeleting(false)}
          />
        ) : (
          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button
              variant="outline"
              className="h-12"
              disabled={mark.isPending}
              onClick={() =>
                mark.mutate({ calculationId: f.calculation_id, contacted: !contacted })
              }
            >
              {contacted ? 'Not contacted after all' : 'Mark as contacted'}
            </Button>
            <Button variant="ghost" className="h-12" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          </div>
        )}
        {mark.isError && (
          <p role="alert" className="text-destructive text-sm">
            Not saved. Please try again.
          </p>
        )}
      </section>
    </li>
  )
}

export function FollowUpsPage() {
  const list = useFollowUps()
  const { open, contacted } = sortFollowUps(list.data ?? [])
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-section text-ink font-medium">Follow-ups</h1>
      <p className="text-muted-foreground -mt-2 text-sm">
        People who did not qualify on the price calculator and asked us to get in touch later.
        Nothing is sent to them automatically: ring or email them around the month they asked for.
      </p>
      {list.isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading follow-ups">
          <Skeleton className="h-40 w-full" />
        </div>
      ) : list.isError ? (
        <Alert variant="destructive">
          <AlertTitle>Could not load the follow-ups</AlertTitle>
          <AlertDescription>
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => void list.refetch()}
            >
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : open.length === 0 && contacted.length === 0 ? (
        <p className="bg-background text-muted-foreground rounded-md border p-6 text-center">
          No one has asked us to get in touch yet.
        </p>
      ) : (
        <>
          {open.length === 0 ? (
            <p className="bg-background text-muted-foreground rounded-md border p-6 text-center">
              Everyone has been contacted.
            </p>
          ) : (
            <ul className="flex flex-col gap-3" aria-label="To get in touch with">
              {open.map((f) => (
                <FollowUpCard key={f.calculation_id} f={f} />
              ))}
            </ul>
          )}
          {contacted.length > 0 && (
            <details className="bg-background group rounded-md border">
              <summary className="flex min-h-12 cursor-pointer items-center px-4 font-medium">
                Contacted ({contacted.length})
              </summary>
              <ul className="flex flex-col gap-3 border-t p-3" aria-label="Contacted">
                {contacted.map((f) => (
                  <FollowUpCard key={f.calculation_id} f={f} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  )
}
