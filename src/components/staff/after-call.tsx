import { useState } from 'react'
import { Link } from 'react-router'
import { ChevronDown } from 'lucide-react'
import {
  useBookCall,
  useBookVisit,
  useCallOptions,
  callTimes,
  useRecordVisitLinkShared,
  useSendVisitLink,
  useShareVisitLink,
  useVisitOptions,
  type VisitSlot,
} from '@/api/after-call'
import type { EnquiryDetail } from '@/api/enquiries'
import { Confirm } from '@/components/staff/confirm'
import { TaskBar } from '@/components/staff/task-frame'
import { newEstimateUrl } from '@/lib/estimates-tool'
import { SlotPicker } from '@/components/booking/slot-picker'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { callHeldAt, visitLinkSentAt } from '@/lib/enquiry-stage'
import { formatDayMonth, formatShortWhen } from '@/lib/format'

/** The task screens for this enquiry (review P5). */
export const taskPath = (enquiryId: string, task: 'estimate' | 'quote' | 'visit' | 'call') =>
  `/enquiries/${enquiryId}/${task}`

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
/** An open choice: a heavier edge and the chevron turned, not only a lighter fill. */
const opened = 'aria-expanded:border-action aria-expanded:border-2 aria-expanded:bg-background'
const wide = 'h-12 w-full sm:w-auto sm:px-6'

/**
 * The site visit link, sent from Dad's own phone (call-now brief, slice 3): a fresh link and the
 * message with it, then the phone's share sheet (or copy). Recorded only once it has gone.
 */
function ShareLinkPanel({ enquiry }: { enquiry: EnquiryDetail }) {
  const mint = useShareVisitLink(enquiry.id)
  const record = useRecordVisitLinkShared(enquiry.id)
  const [done, setDone] = useState<'shared' | 'copied' | null>(null)
  const [last, setLast] = useState<'shared' | 'copied' | null>(null)
  const [copyFailed, setCopyFailed] = useState(false)
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  const first = text(enquiry.answers.name).split(/\s+/)[0] || 'them'
  const link = mint.data

  const recorded = (how: 'shared' | 'copied') => {
    setLast(how)
    record.mutate(how, { onSuccess: () => setDone(how) })
  }
  const share = async () => {
    if (!link) return
    try {
      await navigator.share({ text: link.message })
      recorded('shared')
    } catch (error) {
      // Closing the share sheet is not a failure; copying is still there.
      if (!(error instanceof DOMException && error.name === 'AbortError')) setCopyFailed(false)
    }
  }
  const copy = async () => {
    if (!link) return
    try {
      await navigator.clipboard.writeText(link.message)
      setCopyFailed(false)
      recorded('copied')
    } catch {
      setCopyFailed(true)
    }
  }

  if (done)
    return (
      <output className="block text-sm">
        {done === 'shared'
          ? `Visit link shared with ${first}. The enquiry now waits for them to book.`
          : `Message copied. Paste it into a text or WhatsApp to ${first}.`}
      </output>
    )
  if (!link)
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm">
          Send it from your phone. {first} picks a time for the site visit and adds what was not
          asked on the call, like an email address.
        </p>
        {mint.isError && (
          <p role="alert" className="text-destructive text-sm">
            {mint.error.message.includes('site visit booked')
              ? 'A site visit is already booked.'
              : 'Could not get the link. Try again.'}
          </p>
        )}
        <Button className={wide} disabled={mint.isPending} onClick={() => mint.mutate()}>
          {mint.isPending ? 'Getting the link…' : 'Get the link'}
        </Button>
      </div>
    )
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-medium">What {first} gets</p>
      <p className="bg-soft rounded-md p-3 text-sm break-words select-all">{link.message}</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        {canShare && (
          <Button className={wide} disabled={record.isPending} onClick={() => void share()}>
            Share
          </Button>
        )}
        <Button
          variant={canShare ? 'outline' : 'default'}
          className={wide}
          disabled={record.isPending}
          onClick={() => void copy()}
        >
          Copy the message
        </Button>
      </div>
      {copyFailed && (
        <p role="alert" className="text-destructive text-sm">
          Copying did not work here. Press and hold the message to copy it.
        </p>
      )}
      {record.isError && last && (
        <div role="alert" className="flex flex-col gap-2">
          <p className="text-destructive text-sm">
            The link went out but was not noted on the enquiry.
          </p>
          <Button variant="outline" className={wide} onClick={() => recorded(last)}>
            Note it again
          </Button>
        </div>
      )}
    </div>
  )
}

/** The emailed booking link, for an enquiry that has an email. */
function EmailLinkPanel({
  enquiry,
  email,
  onClose,
}: {
  enquiry: EnquiryDetail
  email: string
  onClose: () => void
}) {
  const send = useSendVisitLink(enquiry.id)
  const [sent, setSent] = useState(false)
  if (sent)
    return (
      <output className="block text-sm">
        Link sent to {email}. The email goes within a minute.
      </output>
    )
  return (
    <Confirm
      question={`Email ${email} a link to book their site visit?`}
      detail="They pick a time from the same free times you see. Their details are kept."
      confirm="Yes, send it"
      pending={send.isPending}
      pendingLabel="Sending…"
      onConfirm={() => send.mutate(undefined, { onSuccess: () => setSent(true) })}
      onCancel={onClose}
      error={
        send.isError
          ? send.error.message.includes('site visit booked')
            ? 'A site visit is already booked.'
            : 'The link was not sent. Try again.'
          : null
      }
    />
  )
}

/** The visit link: shared from the phone first; by email too when there is an address. */
export function SendLinkPanel({
  enquiry,
}: {
  enquiry: EnquiryDetail
  /** Kept for the sheet's call; the panel closes its own email confirm. */
  onClose?: () => void
}) {
  const email = text(enquiry.answers.email)
  const [byEmail, setByEmail] = useState(false)
  return (
    <div className="flex flex-col gap-4">
      <ShareLinkPanel enquiry={enquiry} />
      {email ? (
        byEmail ? (
          <EmailLinkPanel enquiry={enquiry} email={email} onClose={() => setByEmail(false)} />
        ) : (
          <Button variant="outline" className={wide} onClick={() => setByEmail(true)}>
            Email it to {email} instead
          </Button>
        )
      ) : (
        <p className="text-muted-foreground text-sm">
          No email yet, so it cannot be emailed. They can add one when they book.
        </p>
      )}
    </div>
  )
}

export function BookVisitPanel({
  enquiry,
  onUseLink,
  onBooked,
}: {
  enquiry: EnquiryDetail
  onUseLink: () => void
  /** Called once the visit is booked, with its start. */
  onBooked?: (start: string) => void
}) {
  const options = useVisitOptions(enquiry.id, true)
  const book = useBookVisit(enquiry.id)
  const [slot, setSlot] = useState<VisitSlot | null>(null)
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [street, setStreet] = useState(text(enquiry.answers.site_street))
  const [unit, setUnit] = useState(text(enquiry.answers.site_unit))
  const [problem, setProblem] = useState<string | null>(null)
  const [booked, setBooked] = useState<string | null>(null)
  const data = options.data
  const linkInstead = (
    <Button variant="outline" className={wide} onClick={onUseLink}>
      Send the visit link instead
    </Button>
  )

  if (booked)
    return (
      <output className="block text-sm">
        Site visit booked for {formatShortWhen(booked)}. The customer is emailed the confirmation
        with a link to manage it.
      </output>
    )
  if (options.isPending) return <Skeleton className="h-40 w-full" />
  if (options.isError || !data)
    return (
      <Alert variant="destructive">
        <AlertDescription>Could not load free times.</AlertDescription>
      </Alert>
    )
  if (data.status !== 'ok')
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">The calendar is not available, so times cannot be checked.</p>
        {linkInstead}
      </div>
    )
  if (data.eligibility === 'phone_required')
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">
          There is no phone number on this enquiry, so a visit cannot be booked here.
        </p>
        {linkInstead}
      </div>
    )
  const needsAddress = !data.siteAddress
  const field = 'flex flex-col gap-1'

  const submit = () => {
    if (!slot) return setProblem('Choose a time.')
    if (needsAddress && street.trim().length < 3)
      return setProblem('Add the house name or number and street.')
    setProblem(null)
    book.mutate(
      {
        start: slot.start,
        idempotencyKey: key,
        ...(needsAddress ? { siteStreet: street.trim(), siteUnit: unit.trim() } : {}),
      },
      {
        onSuccess: (r) => {
          if (r.status === 'booked') {
            setBooked(slot.start)
            return onBooked?.(slot.start)
          }
          setKey(crypto.randomUUID())
          if (r.status === 'slot_unavailable') {
            setSlot(null)
            setProblem('That time has just gone. Choose another.')
          } else if (r.status === 'invalid_address' || r.reason === 'site_address_required')
            setProblem('Check the address: the house name or number and street.')
          else if (r.status === 'already_booked') setProblem('An appointment is already booked.')
          else setProblem('The visit was not booked. Try again, or send a booking link.')
        },
      },
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground text-sm">
        The same free times the customer sees (Irish time). They get the normal confirmation email.
      </p>
      {needsAddress ? (
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="text-sm font-medium">Address of the property</legend>
          <p className="text-muted-foreground text-xs">
            A site visit needs the address. If you do not have it, send a booking link instead.
          </p>
          <div className={field}>
            <label htmlFor="visit-street" className="text-sm">
              House name or number and street
            </label>
            <Input
              id="visit-street"
              autoComplete="off"
              className="h-12 text-base"
              value={street}
              onChange={(e) => setStreet(e.target.value)}
            />
          </div>
          <div className={field}>
            <label htmlFor="visit-unit" className="text-sm">
              Apartment or unit (optional)
            </label>
            <Input
              id="visit-unit"
              autoComplete="off"
              className="h-12 text-base"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
            />
          </div>
          {text(enquiry.answers.location) && (
            <p className="text-muted-foreground text-xs">Area: {text(enquiry.answers.location)}</p>
          )}
        </fieldset>
      ) : (
        <p className="text-sm">At {data.siteAddress}</p>
      )}
      {data.slots.length === 0 ? (
        <p className="text-sm">No free site visit times in the booking window.</p>
      ) : (
        <SlotPicker
          slots={data.slots}
          selected={slot}
          onSelect={(s) => {
            setSlot(s)
            setProblem(null)
          }}
        />
      )}
      {problem && (
        <p role="alert" className="text-destructive text-sm">
          {problem}
        </p>
      )}
      {needsAddress && linkInstead}
      <TaskBar>
        <Button className="h-12 flex-1" disabled={book.isPending} onClick={submit}>
          {book.isPending
            ? 'Booking…'
            : slot
              ? `Book ${formatShortWhen(slot.start)}`
              : 'Book the visit'}
        </Button>
      </TaskBar>
      {book.isError && (
        <p role="alert" className="text-destructive text-sm">
          The visit was not booked: {book.error.message}
        </p>
      )}
    </div>
  )
}

type Choice = 'none' | 'link'

/** Next step once the call is held: the estimate, the site visit, or a booking link. */
export function AfterCallChoices({ enquiry, now }: { enquiry: EnquiryDetail; now: number }) {
  const [choice, setChoice] = useState<Choice>('none')
  const held = callHeldAt(enquiry, now)
  const linkSent = visitLinkSentAt(enquiry, now)
  return (
    <>
      <div className="flex flex-col gap-0.5">
        <p className="font-medium">{held ? `Call held ${formatDayMonth(held)}` : 'Call held'}</p>
        {linkSent && (
          <p className="text-sm">
            Site visit link sent {formatDayMonth(linkSent)}. Waiting for them to book.
          </p>
        )}
      </div>
      {/* Chris: an estimate normally needs the space seen, so the site visit comes first. */}
      <div className="flex flex-col gap-2">
        <Link
          to={taskPath(enquiry.id, 'visit')}
          // One filled action at a time: while the link panel is open, its own button leads.
          className={buttonVariants({
            variant: choice === 'none' ? 'default' : 'outline',
            className: wide,
          })}
        >
          Book the site visit
        </Link>
        <Button
          variant="outline"
          aria-expanded={choice === 'link'}
          className={`${wide} ${opened}`}
          onClick={() => setChoice((c) => (c === 'link' ? 'none' : 'link'))}
        >
          {linkSent ? 'Send the visit link again' : 'Send the visit link'}
          <ChevronDown
            className={`size-4 transition-transform ${choice === 'link' ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </Button>
        {/* The estimate is written in Q3 Estimates (same tab: the same person carrying on). */}
        <a
          href={newEstimateUrl(enquiry.id)}
          className={buttonVariants({ variant: 'outline', className: wide })}
        >
          Write the estimate
        </a>
      </div>
      {choice === 'link' && <SendLinkPanel enquiry={enquiry} onClose={() => setChoice('none')} />}
    </>
  )
}

export function BookCallPanel({
  enquiry,
  onBooked,
}: {
  enquiry: EnquiryDetail
  /** Called once the call is booked, with its start. */
  onBooked: (start: string) => void
}) {
  const options = useCallOptions(enquiry.id, true)
  const book = useBookCall(enquiry.id)
  const [slot, setSlot] = useState<VisitSlot | null>(null)
  const [key, setKey] = useState(() => crypto.randomUUID())
  const [problem, setProblem] = useState<string | null>(null)
  const [booked, setBooked] = useState<string | null>(null)
  const first = text(enquiry.answers.name).split(/\s+/)[0] || 'The customer'
  const data = options.data

  if (booked)
    return (
      <output className="block text-sm">
        Call booked for {formatShortWhen(booked)}. {first} gets the usual confirmation email.
      </output>
    )
  if (options.isPending) return <Skeleton className="h-40 w-full" />
  if (options.isError || !data)
    return (
      <Alert variant="destructive">
        <AlertDescription>Could not load free times.</AlertDescription>
      </Alert>
    )
  if (data.status === 'already_booked')
    return <p className="text-sm">An appointment is already booked. Move it instead.</p>
  const times = callTimes(data)
  if (!times)
    return <p className="text-sm">The calendar is not available, so times cannot be checked.</p>
  if (times.eligibility === 'phone_required')
    return (
      <p className="text-sm">
        There is no phone number on this enquiry, so a call cannot be booked.
      </p>
    )

  const submit = () => {
    if (!slot) return setProblem('Choose a time.')
    setProblem(null)
    book.mutate(
      { start: slot.start, idempotencyKey: key },
      {
        onSuccess: (r) => {
          if (r.status === 'booked') {
            setBooked(slot.start)
            return onBooked(slot.start)
          }
          setKey(crypto.randomUUID())
          if (r.status === 'slot_unavailable') {
            setSlot(null)
            setProblem('That time has just gone. Choose another.')
          } else if (r.status === 'already_booked') setProblem('An appointment is already booked.')
          else setProblem('The call was not booked. Try again.')
        },
      },
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">
        Pick a time for the call. {first} gets the usual confirmation email.
      </p>
      {times.slots.length === 0 ? (
        <p className="text-sm">No free call times in the booking window.</p>
      ) : (
        <SlotPicker
          slots={times.slots}
          selected={slot}
          onSelect={(s) => {
            setSlot(s)
            setProblem(null)
          }}
        />
      )}
      {problem && (
        <p role="alert" className="text-destructive text-sm">
          {problem}
        </p>
      )}
      <TaskBar>
        <Button className="h-12 flex-1" disabled={book.isPending} onClick={submit}>
          {book.isPending
            ? 'Booking…'
            : slot
              ? `Book ${formatShortWhen(slot.start)}`
              : 'Book the call'}
        </Button>
      </TaskBar>
      {book.isError && (
        <p role="alert" className="text-destructive text-sm">
          The call was not booked: {book.error.message}
        </p>
      )}
    </div>
  )
}
