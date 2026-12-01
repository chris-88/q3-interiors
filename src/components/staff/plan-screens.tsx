// The job plan's screens (UX review 5, release 1). The plan lands on a summary: Stages (the Next
// up card and one row per stage, nothing editable) or To get (what is still to buy, one tap to
// tick, with Undo). Each stage has its own screen at `#/enquiries/:id/plan/:stage`: Done, Who,
// Materials, previous and next; rename, move and remove sit in a sheet. From 1024px the stage
// list and the open stage are side by side, and the whole plan is also a Table tab. Release 2:
// each stage holds Steps (a tick-list of what has to be done), with the usual steps offered.
import { useEffect, useId, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Check, ChevronLeft, ChevronRight, MoreHorizontal, Pencil } from 'lucide-react'
import {
  useAddSteps,
  useAddTradesperson,
  useStageTradesperson,
  useLineGot,
  useMoveStep,
  useRemoveStep,
  useRenameStep,
  useStageDone,
  useStepDone,
  useTemplateSteps,
  type JobPlan,
} from '@/api/job-plan'
import {
  AddItem,
  AddStage,
  Err,
  LineRow,
  PlanLists,
  PlanTable,
  StageChanges,
  StageDone,
  useWide,
  type Opened,
} from '@/components/staff/job-plan'
import { Confirm } from '@/components/staff/confirm'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { formatDayMonth } from '@/lib/format'
import {
  firstNameOf,
  formatCents,
  lineTotal,
  planFootLine,
  quantityText,
  stageHoldsLine,
  stageSummaries,
  stepsLong,
  stepsShort,
  suggestedSteps,
  toGetGroups,
  whoText,
  type PlanStep,
  type StageSummary,
  type Tradesperson,
} from '@/lib/job-plan'

type Props = {
  enquiryId: string
  plan: JobPlan
  people: Tradesperson[]
  /** The enquiry's job type, for the usual steps. */
  projectType?: string | null
}

export const planPath = (enquiryId: string) => `/enquiries/${enquiryId}/plan`
export const stagePath = (enquiryId: string, stageId: string) =>
  `/enquiries/${enquiryId}/plan/${stageId}`

type Tab = 'stages' | 'toget' | 'table'

// ---------------------------------------------------------------------------------------------
// The summary: Next up, one row per stage, the job's totals
// ---------------------------------------------------------------------------------------------

function StatusMark({ status }: { status: StageSummary['status'] }) {
  if (status === 'done')
    return (
      <span
        aria-hidden="true"
        className="bg-action flex size-7 shrink-0 items-center justify-center rounded-full text-white"
      >
        <Check className="size-4" strokeWidth={3} />
      </span>
    )
  return (
    <span
      aria-hidden="true"
      className={`border-ink size-7 shrink-0 rounded-full ${status === 'now' ? 'border-[3px]' : 'border-edge border'}`}
    />
  )
}

const statusWords = { done: 'done', now: 'now', later: 'to come' } as const

/** Line 2 of a stage row: "Pat · 3 to get · €141", "No one yet · …", or "Done 27 Nov · Mick Example". */
function StageLine({ s }: { s: StageSummary }) {
  if (s.status === 'done')
    return (
      <>
        Done {s.stage.done_at ? formatDayMonth(s.stage.done_at) : ''}
        {s.who ? ` · ${s.who.name}` : ''}
      </>
    )
  return (
    <>
      {s.who ? firstNameOf(s.who.name) : <span className="text-destructive">No one yet</span>}
      {` · ${stepsShort(s)} · ${stageHoldsLine(s)}`}
    </>
  )
}

function NextUp({ enquiryId, summaries }: { enquiryId: string; summaries: StageSummary[] }) {
  const next = summaries.find((s) => s.status === 'now')
  if (!next)
    return <p className="bg-background rounded-md border-2 p-4 font-medium">Every stage is done.</p>
  return (
    <Link
      to={stagePath(enquiryId, next.stage.id)}
      className="bg-background hover:bg-soft border-ink flex min-h-16 items-center gap-3 rounded-md border-2 py-2.5 pr-3 pl-4"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-lg font-medium break-words">
          <span className="text-muted-foreground mr-2 text-xs font-medium tracking-wide uppercase">
            Next up
          </span>{' '}
          {next.stage.name}
        </span>
        <span className="text-muted-foreground text-sm">
          {/* The name without the trade, so the line stays on one line at 390px with the chevron. */}
          {next.who ? next.who.name : <span className="text-destructive">No one yet</span>}
          {` · ${[stepsLong(next), stageHoldsLine(next)].filter(Boolean).join(' · ')}`}
        </span>
      </span>
      <ChevronRight className="size-5 shrink-0" aria-hidden="true" />
    </Link>
  )
}

function StageList({
  enquiryId,
  plan,
  summaries,
  selected,
}: {
  enquiryId: string
  plan: JobPlan
  summaries: StageSummary[]
  selected?: string
}) {
  const [adding, setAdding] = useState(false)
  return (
    <div className="flex flex-col gap-3">
      <NextUp enquiryId={enquiryId} summaries={summaries} />
      <ol aria-label="Stages" className="bg-background flex flex-col rounded-md border">
        {summaries.map((s) => {
          const current = s.stage.id === selected
          return (
            <li key={s.stage.id} className="border-t first:border-t-0">
              <Link
                to={stagePath(enquiryId, s.stage.id)}
                aria-current={current ? 'page' : undefined}
                className={`hover:bg-soft flex min-h-[72px] items-center gap-3 px-3 py-2 ${current ? 'bg-soft' : ''}`}
              >
                <StatusMark status={s.status} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span
                    className={`font-medium break-words ${s.status === 'done' ? 'text-muted-foreground' : ''}`}
                  >
                    {s.stage.name}
                    <span className="sr-only">, {statusWords[s.status]}:</span>
                  </span>
                  <span className="text-muted-foreground text-sm">
                    <StageLine s={s} />
                  </span>
                </span>
                <ChevronRight
                  className="text-muted-foreground size-5 shrink-0"
                  aria-hidden="true"
                />
              </Link>
            </li>
          )
        })}
      </ol>
      <p className="text-muted-foreground text-sm">{planFootLine(plan.stages, plan.lines)}</p>
      {adding ? (
        <AddStage enquiryId={enquiryId} />
      ) : (
        <Button variant="outline" className="h-12 self-start px-5" onClick={() => setAdding(true)}>
          Add a stage
        </Button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// To get: only what is not yet got, by stage; one tap ticks, with Undo
// ---------------------------------------------------------------------------------------------

function ToGetList({ enquiryId, summaries }: { enquiryId: string; summaries: StageSummary[] }) {
  const got = useLineGot(enquiryId)
  // Ticked here: gone from the list at once, before the plan is read again.
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set())
  const [undo, setUndo] = useState<{ id: string; name: string } | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!undo) return
    const t = window.setTimeout(() => setUndo(null), 8000)
    return () => window.clearTimeout(t)
  }, [undo])
  const show = (id: string, on: boolean) =>
    setHidden((h) => {
      const next = new Set(h)
      if (on) next.delete(id)
      else next.add(id)
      return next
    })
  const groups = toGetGroups(summaries, hidden)
  const lines = groups.flatMap((g) => g.lines)
  const cents = lines.reduce((c, l) => c + lineTotal(l), 0)
  const any = summaries.some((s) => s.totals.items > 0)
  return (
    <div className="flex flex-col gap-4">
      {lines.length === 0 ? (
        <p className="text-muted-foreground">
          {any ? 'Everything is got.' : 'Nothing to get yet. Add materials on each stage.'}
        </p>
      ) : (
        <p className="font-medium">
          {lines.length} {lines.length === 1 ? 'item' : 'items'} · {formatCents(cents)}
          <span className="text-muted-foreground font-normal"> · tick as you get them</span>
        </p>
      )}
      <Err show={failed} />
      {/* Plain labels over full-width rows (no card per stage), so the list stays short. */}
      <div className="flex flex-col">
        {groups.map((g) => (
          <section
            key={g.stage.id}
            aria-labelledby={`toget-${g.stage.id}`}
            className="flex flex-col"
          >
            <h2
              id={`toget-${g.stage.id}`}
              className="bg-background text-muted-foreground sticky top-0 z-10 border-b pt-3 pb-1 text-sm font-medium"
            >
              {g.stage.name}
              {g.who ? ` · ${firstNameOf(g.who.name)}` : ''}
            </h2>
            <ul className="flex flex-col">
              {g.lines.map((l) => (
                <li key={l.id} className="border-b">
                  <label className="hover:bg-soft flex min-h-14 cursor-pointer items-center gap-3 py-1.5 pr-1">
                    <input
                      type="checkbox"
                      className="size-5 shrink-0"
                      checked={false}
                      aria-label={`Got it: ${l.name}`}
                      onChange={() => {
                        setFailed(false)
                        show(l.id, false)
                        setUndo({ id: l.id, name: l.name })
                        got.mutate(
                          { lineId: l.id, got: true },
                          {
                            onError: () => {
                              show(l.id, true)
                              setUndo(null)
                              setFailed(true)
                            },
                          },
                        )
                      }}
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="break-words">{l.name}</span>
                      <span className="text-muted-foreground text-sm">
                        {quantityText(l.quantity)} {l.unit}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums">{formatCents(lineTotal(l))}</span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <output
        aria-live="polite"
        className="pointer-events-none fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex justify-center lg:bottom-6"
      >
        {undo && (
          <div className="bg-ink pointer-events-auto flex min-h-12 w-full max-w-md items-center justify-between gap-3 rounded-md py-1 pr-1 pl-4 text-white shadow-lg">
            <span className="min-w-0 break-words">Got: {undo.name}</span>
            <Button
              variant="ghost"
              className="h-12 shrink-0 text-white underline hover:bg-white/10 hover:text-white"
              onClick={() => {
                const { id } = undo
                setUndo(null)
                got.mutate(
                  { lineId: id, got: false },
                  { onSuccess: () => show(id, true), onError: () => setFailed(true) },
                )
              }}
            >
              Undo
            </Button>
          </div>
        )}
      </output>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Steps: what has to be done in a stage. One tap ticks; ticked steps drop below the open ones.
// ---------------------------------------------------------------------------------------------

/** A step's text as the server takes it: tidied, 2 to 120 characters. */
const tidyStep = (t: string) => t.trim().replace(/\s+/g, ' ')
const stepProblem = (t: string) =>
  t.length < 2
    ? 'Write the step, for example "Water off and drained down".'
    : t.length > 120
      ? 'Keep a step to 120 characters.'
      : null

function StepRow({
  enquiryId,
  step,
  first,
  last,
}: {
  enquiryId: string
  step: PlanStep
  first: boolean
  last: boolean
}) {
  const id = useId()
  const done = useStepDone(enquiryId)
  const rename = useRenameStep(enquiryId)
  const move = useMoveStep(enquiryId)
  const remove = useRemoveStep(enquiryId)
  // Shown at once; the saved value takes over once the plan is read again.
  const [want, setWant] = useState<boolean | null>(null)
  const checked = want ?? !!step.done_at
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(step.text)
  const [problem, setProblem] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  useEffect(() => {
    if (editing) document.getElementById(`${id}-text`)?.focus()
  }, [editing, id])
  if (removing)
    return (
      <li className="border-t py-2">
        <Confirm
          question={`Remove the step "${step.text}"?`}
          confirm="Remove it"
          danger
          pending={remove.isPending}
          pendingLabel="Removing…"
          error={remove.isError ? 'Not saved. Try again.' : null}
          onConfirm={() =>
            remove.mutateAsync(step.id).then(
              () => undefined,
              () => undefined,
            )
          }
          onCancel={() => setRemoving(false)}
        />
      </li>
    )
  if (editing)
    return (
      <li className="border-t py-2">
        <form
          noValidate
          className="flex flex-col gap-2 rounded-md border p-3"
          onSubmit={(e) => {
            e.preventDefault()
            const t = tidyStep(text)
            const p = stepProblem(t)
            if (p) return setProblem(p)
            setProblem(null)
            rename.mutate({ stepId: step.id, text: t }, { onSuccess: () => setEditing(false) })
          }}
        >
          <label htmlFor={`${id}-text`} className="text-sm">
            Step
          </label>
          <Input
            id={`${id}-text`}
            className="h-12 text-base"
            maxLength={120}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {problem && (
            <p role="alert" className="text-destructive text-sm">
              {problem}
            </p>
          )}
          <Err show={rename.isError || move.isError} />
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="outline"
              className="h-12 px-5"
              disabled={rename.isPending}
            >
              {rename.isPending ? 'Saving…' : 'Save'}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-12"
              disabled={first || move.isPending}
              onClick={() => move.mutate({ stepId: step.id, by: -1 })}
            >
              Move up
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-12"
              disabled={last || move.isPending}
              onClick={() => move.mutate({ stepId: step.id, by: 1 })}
            >
              Move down
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="h-12"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="text-destructive h-12"
              onClick={() => setRemoving(true)}
            >
              Remove
            </Button>
          </div>
        </form>
      </li>
    )
  return (
    <li className="flex items-center gap-1 border-t">
      <label className="hover:bg-soft flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md py-1 pr-1">
        <input
          type="checkbox"
          className="size-5 shrink-0"
          checked={checked}
          onChange={(e) => {
            setWant(e.target.checked)
            done.mutate(
              { stepId: step.id, done: e.target.checked },
              { onSettled: () => setWant(null) },
            )
          }}
        />
        <span className={`break-words ${checked ? 'text-muted-foreground line-through' : ''}`}>
          {step.text}
        </span>
        {done.isError && (
          <span role="alert" className="text-destructive shrink-0 text-xs">
            Not saved
          </span>
        )}
      </label>
      <Button
        variant="ghost"
        className="text-muted-foreground size-12 shrink-0 px-0"
        aria-label={`Change step: ${step.text}`}
        onClick={() => {
          setText(step.text)
          setEditing(true)
        }}
      >
        <Pencil className="size-4" aria-hidden="true" />
      </Button>
    </li>
  )
}

function StageSteps({
  enquiryId,
  s,
  projectType,
  H,
}: {
  enquiryId: string
  s: StageSummary
  projectType: string | null
  H: 'h2' | 'h3'
}) {
  const id = useId()
  const { stage, steps, stepsDone } = s
  const templates = useTemplateSteps()
  const add = useAddSteps(enquiryId)
  const markDone = useStageDone(enquiryId)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  // The usual steps not yet on the stage, offered while every step on it came from them (so he can
  // tap them one by one); once he writes his own, the stage is his and they go.
  const allUsual = templates.data ? suggestedSteps(templates.data, stage.name, projectType) : []
  const known = new Set(allUsual.map((u) => u.toLowerCase()))
  const usual =
    templates.data && steps.every((x) => known.has(x.text.trim().toLowerCase()))
      ? suggestedSteps(templates.data, stage.name, projectType, steps)
      : []
  const open = steps.filter((x) => !x.done_at)
  const ticked = steps.filter((x) => x.done_at)
  const allDone = steps.length > 0 && stepsDone === steps.length
  const rows = (list: PlanStep[]) =>
    list.map((x, n) => (
      <StepRow
        key={x.id}
        enquiryId={enquiryId}
        step={x}
        first={n === 0}
        last={n === list.length - 1}
      />
    ))
  return (
    <section aria-labelledby={`steps-${stage.id}`} className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <H id={`steps-${stage.id}`} className="text-lg font-medium">
          Steps
        </H>
        {steps.length > 0 && (
          <span className="text-muted-foreground text-sm">
            {stepsDone} of {steps.length} done
          </span>
        )}
      </div>
      {open.length > 0 && (
        <ul aria-label={`Steps for ${stage.name}`} className="flex flex-col">
          {rows(open)}
        </ul>
      )}
      {/* Ticked steps fold away, as got materials do, so Materials stays near the top. */}
      {ticked.length > 0 && (
        <details className="group">
          <summary className="text-muted-foreground flex min-h-12 cursor-pointer list-none items-center gap-1 text-sm [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="size-4 transition-transform group-open:rotate-90"
              aria-hidden="true"
            />
            Done ({ticked.length})
          </summary>
          <ul aria-label={`Done steps for ${stage.name}`} className="flex flex-col">
            {rows(ticked)}
          </ul>
        </details>
      )}
      {allDone && !stage.done_at && (
        <div className="bg-soft flex flex-col gap-2 rounded-md p-3">
          <p>All steps done. Mark the stage done?</p>
          <Button
            variant="outline"
            className="h-12 self-start px-5"
            disabled={markDone.isPending}
            onClick={() => markDone.mutate({ stageId: stage.id, done: true })}
          >
            Mark {stage.name} done
          </Button>
          <Err show={markDone.isError} />
        </div>
      )}
      {usual.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-muted-foreground text-sm">
            Usual steps for {stage.name}. Nothing is added until you tap.
          </p>
          <ul aria-label={`Usual steps for ${stage.name}`} className="flex flex-wrap gap-2">
            {usual.map((u) => (
              <li key={u}>
                <button
                  type="button"
                  className="border-edge hover:bg-soft min-h-12 rounded-full border border-dashed px-4 text-left"
                  disabled={add.isPending}
                  onClick={() => add.mutate({ stageId: stage.id, texts: [u] })}
                >
                  <span aria-hidden="true">+ </span>
                  {u}
                  <span className="sr-only"> (add this step)</span>
                </button>
              </li>
            ))}
          </ul>
          <Button
            className="h-12 self-stretch"
            disabled={add.isPending}
            onClick={() => add.mutate({ stageId: stage.id, texts: usual })}
          >
            Add all {usual.length}
          </Button>
        </div>
      )}
      {templates.isError && steps.length === 0 && (
        <p className="text-muted-foreground text-sm">Could not load the usual steps.</p>
      )}
      <form
        noValidate
        className="flex flex-col gap-1"
        onSubmit={(e) => {
          e.preventDefault()
          const t = tidyStep(text)
          const p = stepProblem(t)
          if (p) return setProblem(p)
          setProblem(null)
          // Enter adds it and keeps the box open for the next one.
          add.mutate({ stageId: stage.id, texts: [t] }, { onSuccess: () => setText('') })
        }}
      >
        <label htmlFor={`${id}-new`} className="sr-only">
          Add a step to {stage.name}
        </label>
        <Input
          id={`${id}-new`}
          className="h-12 text-base"
          autoComplete="off"
          enterKeyHint="enter"
          maxLength={120}
          placeholder="+ Add a step"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {problem && (
          <p role="alert" className="text-destructive text-sm">
            {problem}
          </p>
        )}
        <Err show={add.isError} />
      </form>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------
// Who does a stage: one tap on a row assigns (stage row, Who, the person: three taps)
// ---------------------------------------------------------------------------------------------

function WhoChoices({
  enquiryId,
  stage,
  people,
  onDone,
}: {
  enquiryId: string
  stage: StageSummary['stage']
  people: Tradesperson[]
  onDone: () => void
}) {
  const id = useId()
  const set = useStageTradesperson(enquiryId)
  const add = useAddTradesperson(enquiryId)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [trade, setTrade] = useState('')
  const [phone, setPhone] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    if (adding) document.getElementById(`${id}-name`)?.focus()
  }, [adding, id])
  const shown = people.filter((p) => !p.archived_at || p.id === stage.tradesperson_id)
  const choose = (personId: string | null) =>
    set.mutate({ stageId: stage.id, tradespersonId: personId }, { onSuccess: onDone })
  const row =
    'border-edge hover:bg-soft flex min-h-14 w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left'
  const choice = (key: string, personId: string | null, title: string, line: string | null) => {
    const current = (stage.tradesperson_id ?? null) === personId
    return (
      <li key={key}>
        <button
          type="button"
          className={`${row} ${current ? 'border-ink border-2' : ''}`}
          aria-pressed={current}
          disabled={set.isPending}
          onClick={() => choose(personId)}
        >
          <span className="flex min-w-0 flex-col">
            <span className="font-medium break-words">{title}</span>
            {line && <span className="text-muted-foreground text-sm">{line}</span>}
          </span>
          {current && <Check className="size-5 shrink-0" aria-hidden="true" />}
        </button>
      </li>
    )
  }
  if (adding)
    return (
      <form
        noValidate
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return setProblem('Enter their name.')
          setProblem(null)
          add.mutate(
            { name: name.trim(), trade: trade.trim(), phone: phone.trim() },
            { onSuccess: (personId) => choose(personId) },
          )
        }}
      >
        {(
          [
            ['name', 'Name', name, setName],
            ['trade', 'Trade (optional)', trade, setTrade],
            ['phone', 'Phone (optional)', phone, setPhone],
          ] as const
        ).map(([key, text, value, change]) => (
          <div key={key} className="flex flex-col gap-1">
            <label htmlFor={`${id}-${key}`} className="text-sm">
              {text}
            </label>
            <Input
              id={`${id}-${key}`}
              inputMode={key === 'phone' ? 'tel' : undefined}
              className="h-12 text-base"
              value={value}
              onChange={(e) => change(e.target.value)}
            />
          </div>
        ))}
        {problem && (
          <p role="alert" className="text-destructive text-sm">
            {problem}
          </p>
        )}
        <Err show={add.isError || set.isError} />
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            variant="outline"
            className="h-12 px-5"
            disabled={add.isPending || set.isPending}
          >
            {add.isPending || set.isPending ? 'Saving…' : 'Save and assign'}
          </Button>
          <Button type="button" variant="ghost" className="h-12" onClick={() => setAdding(false)}>
            Back to the list
          </Button>
        </div>
      </form>
    )
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label={`Who does ${stage.name}`} className="flex flex-col gap-2">
        {shown.map((p) =>
          choice(p.id, p.id, p.archived_at ? `${p.name} (archived)` : p.name, p.trade),
        )}
        {choice('none', null, 'No one yet', null)}
        <li>
          <button type="button" className={`${row} border-dashed`} onClick={() => setAdding(true)}>
            <span className="font-medium">Add someone new…</span>
            <ChevronRight className="text-muted-foreground size-5 shrink-0" aria-hidden="true" />
          </button>
        </li>
      </ul>
      <Err show={set.isError} />
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// One stage: Done, Who, Materials, previous and next; rename, move and remove in a sheet
// ---------------------------------------------------------------------------------------------

export function StageDetail({
  enquiryId,
  plan,
  people,
  projectType = null,
  stageId,
  headed = false,
}: Props & {
  stageId: string
  /** In the wide layout's right pane: its own "2 of 6" and title (h2), sections h3. */
  headed?: boolean
}) {
  const navigate = useNavigate()
  const [opened, setOpened] = useState<Opened>(null)
  const [who, setWho] = useState(false)
  const [menu, setMenu] = useState(false)
  const summaries = stageSummaries(plan.stages, plan.lines, people, plan.steps)
  const s = summaries.find((x) => x.stage.id === stageId)
  if (!s)
    return (
      <div className="flex flex-col gap-2">
        <p>This stage is no longer in the plan.</p>
        <Link to={planPath(enquiryId)} className="text-primary min-h-12 self-start underline">
          Back to the job plan
        </Link>
      </div>
    )
  const { stage } = s
  const prev = summaries[s.place - 2]
  const next = summaries[s.place]
  const open = s.lines.filter((l) => !l.got_at)
  const gotLines = s.lines.filter((l) => l.got_at)
  const H = headed ? 'h3' : 'h2'
  const row = (l: (typeof s.lines)[number]) => (
    <LineRow
      key={l.id}
      enquiryId={enquiryId}
      line={l}
      opened={opened}
      onClosed={() => setOpened(null)}
    />
  )
  return (
    <div className="flex flex-col gap-5">
      {headed && (
        <div className="flex flex-col gap-0.5">
          <p className="text-muted-foreground text-sm">
            Stage {s.place} of {summaries.length}
          </p>
          <h2 className="text-title font-medium break-words">{stage.name}</h2>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StageDone enquiryId={enquiryId} stage={stage} />
        <Button
          variant="outline"
          className="size-12 px-0"
          aria-haspopup="dialog"
          aria-label={`Rename, move or remove ${stage.name}`}
          onClick={() => setMenu(true)}
        >
          <MoreHorizontal className="size-5" aria-hidden="true" />
        </Button>
      </div>

      <button
        type="button"
        aria-haspopup="dialog"
        className="border-edge hover:bg-soft flex min-h-14 w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left"
        onClick={() => setWho(true)}
      >
        <span className="flex min-w-0 flex-col">
          <span className="text-muted-foreground text-sm">Who</span>
          <span className="break-words">
            {s.who ? whoText(s.who) : <span className="text-destructive">No one yet</span>}
          </span>
        </span>
        <span className="text-muted-foreground flex shrink-0 items-center text-sm">
          Change<span className="sr-only"> who does {stage.name}</span>
          <ChevronRight className="size-4" aria-hidden="true" />
        </span>
      </button>

      <StageSteps enquiryId={enquiryId} s={s} projectType={projectType} H={H} />

      <section aria-labelledby={`materials-${stage.id}`} className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <H id={`materials-${stage.id}`} className="text-lg font-medium">
            Materials
          </H>
          <span className="text-muted-foreground text-sm">
            {s.totals.items === 0
              ? 'None yet'
              : s.left.items > 0
                ? `${s.left.items} to get · ${formatCents(s.left.cents)}`
                : 'All got'}
          </span>
        </div>
        <AddItem
          enquiryId={enquiryId}
          stage={stage}
          onAdded={(lineId, focus) => setOpened({ lineId, focus })}
        />
        {open.length > 0 && (
          <ul aria-label={`Materials for ${stage.name}`} className="flex flex-col">
            {open.map(row)}
          </ul>
        )}
        {gotLines.length > 0 && (
          <details className="group">
            <summary className="text-muted-foreground flex min-h-12 cursor-pointer list-none items-center gap-1 text-sm [&::-webkit-details-marker]:hidden">
              <ChevronRight
                className="size-4 transition-transform group-open:rotate-90"
                aria-hidden="true"
              />
              Got ({gotLines.length})
            </summary>
            <ul aria-label={`Got for ${stage.name}`} className="flex flex-col">
              {gotLines.map(row)}
            </ul>
          </details>
        )}
      </section>

      <nav
        aria-label="Other stages"
        className="flex items-start justify-between gap-3 border-t pt-2"
      >
        {prev ? (
          <Link
            to={stagePath(enquiryId, prev.stage.id)}
            className="hover:bg-soft inline-flex min-h-12 min-w-0 items-center gap-1 rounded-md pr-2 text-sm"
          >
            <ChevronLeft className="size-4 shrink-0" aria-hidden="true" />
            <span className="sr-only">Previous stage: </span>
            <span className="break-words">{prev.stage.name}</span>
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link
            to={stagePath(enquiryId, next.stage.id)}
            className="hover:bg-soft inline-flex min-h-12 min-w-0 items-center gap-1 rounded-md pl-2 text-right text-sm"
          >
            <span className="sr-only">Next stage: </span>
            <span className="break-words">{next.stage.name}</span>
            <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
          </Link>
        )}
      </nav>

      <Sheet open={who} onOpenChange={setWho}>
        <SheetContent
          side="bottom"
          className="bg-background max-h-[85dvh] gap-3 overflow-y-auto rounded-t-xl px-4 pt-4 pb-6 lg:mx-auto lg:max-w-xl"
        >
          <SheetTitle className="flex min-h-12 items-center pr-12 text-lg">
            Who does {stage.name}?
          </SheetTitle>
          <SheetDescription className="sr-only">
            Pick from your tradespeople, or add someone new.
          </SheetDescription>
          <WhoChoices
            enquiryId={enquiryId}
            stage={stage}
            people={people}
            onDone={() => setWho(false)}
          />
        </SheetContent>
      </Sheet>
      <Sheet open={menu} onOpenChange={setMenu}>
        <SheetContent
          side="bottom"
          className="bg-background max-h-[85dvh] gap-3 overflow-y-auto rounded-t-xl px-4 pt-4 pb-6 lg:mx-auto lg:max-w-xl"
        >
          <SheetTitle className="flex min-h-12 items-center pr-12 text-lg">
            Change {stage.name}
          </SheetTitle>
          <SheetDescription className="sr-only">
            Rename the stage, move it up or down, or remove it with its materials.
          </SheetDescription>
          <StageChanges
            key={stage.name}
            enquiryId={enquiryId}
            stage={stage}
            first={s.place === 1}
            last={s.place === summaries.length}
            onRemoved={() => {
              setMenu(false)
              navigate(planPath(enquiryId), { replace: true })
            }}
          />
        </SheetContent>
      </Sheet>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// The plan screen
// ---------------------------------------------------------------------------------------------

function Tabs({ tab, wide, toGetCount }: { tab: Tab; wide: boolean; toGetCount: number }) {
  const items: [Tab, string][] = [
    ['stages', 'Stages'],
    ['toget', `To get · ${toGetCount}`],
    ...(wide ? ([['table', 'Table']] as [Tab, string][]) : []),
  ]
  return (
    <nav aria-label="Plan views">
      <ul
        className={`grid gap-0 rounded-md border ${wide ? 'grid-cols-3 lg:max-w-xl' : 'grid-cols-2'}`}
      >
        {items.map(([key, label]) => (
          <li key={key} className="flex">
            <Link
              to={key === 'stages' ? '?' : `?tab=${key}`}
              replace
              aria-current={tab === key ? 'page' : undefined}
              className={`flex min-h-12 flex-1 items-center justify-center px-3 text-base ${tab === key ? 'bg-action text-white' : 'hover:bg-soft'}`}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

/** The started plan: Stages or To get (and Table from 1024px); from 1024px the open stage beside. */
export function PlanView({
  enquiryId,
  plan,
  people,
  projectType = null,
  stageId,
}: Props & { stageId?: string }) {
  const wide = useWide()
  const [params] = useSearchParams()
  const asked = params.get('tab')
  const tab: Tab = asked === 'toget' ? 'toget' : asked === 'table' && wide ? 'table' : 'stages'
  const summaries = stageSummaries(plan.stages, plan.lines, people, plan.steps)
  const toGetCount = plan.lines.filter((l) => !l.got_at).length
  const selected =
    stageId ??
    summaries.find((s) => s.status === 'now')?.stage.id ??
    summaries[0]?.stage.id ??
    undefined
  return (
    <div className="flex flex-col gap-3">
      <Tabs tab={tab} wide={wide} toGetCount={toGetCount} />
      {tab === 'toget' ? (
        <ToGetList enquiryId={enquiryId} summaries={summaries} />
      ) : tab === 'table' ? (
        <PlanTable enquiryId={enquiryId} plan={plan} people={people} />
      ) : wide ? (
        <div className="grid grid-cols-[minmax(0,24rem)_minmax(0,1fr)] items-start gap-8">
          <StageList enquiryId={enquiryId} plan={plan} summaries={summaries} selected={selected} />
          {selected && (
            <section aria-label="The open stage" className="bg-background rounded-md border p-4">
              <StageDetail
                key={selected}
                enquiryId={enquiryId}
                plan={plan}
                people={people}
                projectType={projectType}
                stageId={selected}
                headed
              />
            </section>
          )}
        </div>
      ) : (
        <StageList enquiryId={enquiryId} plan={plan} summaries={summaries} />
      )}
      <PlanLists />
    </div>
  )
}
