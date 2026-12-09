// Settings > Price calculator (admins; slice 2, part B). Every number the calculator sums with is an
// input: per room type Q3's percentage, the sizes and each part's fixed and per m² figures (industry
// low and high, and whether it is on to start), the whole-home level rates, the checked month and
// the "Show the industry comparison to customers" switch. Beside each room type a live worked
// example says what a typical job comes to, so a change is understood before it is saved. A save
// adds a new version; prices already worked out keep theirs. Phone first: one fold per room type.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import {
  useCalculatorRates,
  useRateHistory,
  useSaveRates,
  type CurrentRates,
} from '@/api/calculator-rates'
import { ApiError } from '@/api/errors'
import { AdminOnly, BackToSettings } from '@/components/staff/settings-ui'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { rangeText } from '@/lib/calculator-seen'
import {
  figureProblems,
  homeExample,
  monthProblem,
  parseFigure,
  pathKey,
  percentWords,
  readable,
  roomExample,
  setOnToStart,
  withValue,
  type Example,
  type FigurePath,
  type RatesDoc,
} from '@/lib/calculator-settings'
import { formatLongDate } from '@/lib/format'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : [])
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const figureText = (v: unknown) => (typeof v === 'number' ? String(v) : '')

const PART_FIELDS = [
  ['fixed_low_eur', 'Fixed, low (€)'],
  ['fixed_high_eur', 'Fixed, high (€)'],
  ['per_m2_low_eur', 'Per m², low (€)'],
  ['per_m2_high_eur', 'Per m², high (€)'],
] as const

/** A figure typed but not yet a number. */
const NOT_A_NUMBER = 'Enter a number, for example 1200.'

// ---------------------------------------------------------------------------------------------
// Small parts
// ---------------------------------------------------------------------------------------------

function FigureInput({
  path,
  label,
  hint,
  value,
  error,
  onChange,
}: {
  path: FigurePath
  label: string
  hint?: string
  value: string
  error: string | null
  onChange: (path: FigurePath, text: string) => void
}) {
  const base = useId()
  const id = `${base}-${pathKey(path)}`
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        className="h-12 text-base tabular-nums"
        placeholder="0"
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint || error ? `${id}-note` : undefined}
        onChange={(e) => onChange(path, e.target.value)}
      />
      {(hint || error) && (
        <p
          id={`${id}-note`}
          className={`text-sm ${error ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {error ?? hint}
        </p>
      )}
    </div>
  )
}

/** A disclosure with the Fold look: a title, a short summary on the right, a chevron. */
function Folded({
  title,
  summary,
  children,
}: {
  title: string
  summary: ReactNode
  children: ReactNode
}) {
  return (
    <details className="group bg-background rounded-md border">
      <summary className="hover:bg-soft flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
        <span className="font-medium">{title}</span>
        <span className="text-muted-foreground flex min-w-0 items-center gap-1 text-right text-sm">
          {summary}
          <ChevronRight
            className="size-4 shrink-0 transition-transform group-open:rotate-90"
            aria-hidden="true"
          />
        </span>
      </summary>
      <div className="flex flex-col gap-4 border-t px-4 pt-3 pb-4">{children}</div>
    </details>
  )
}

function ExampleBox({
  title,
  example,
  percent,
  showIndustry,
}: {
  title: string
  example: Example | null
  percent: number | null
  showIndustry: boolean
}) {
  return (
    <div className="bg-soft flex flex-col gap-0.5 rounded-md p-3 text-sm" aria-live="polite">
      <p className="font-medium">{title}</p>
      {example ? (
        <>
          <p>{example.what}</p>
          <p>Industry: {rangeText(example.industry.low, example.industry.high)}</p>
          <p>
            Q3{percent !== null ? ` (${percentWords(percent)})` : ''}:{' '}
            {rangeText(example.q3.low, example.q3.high)}
          </p>
          <p className="font-medium">
            The customer is shown {rangeText(example.shown.low, example.shown.high)}
            {showIndustry
              ? `, and the industry ${rangeText(example.industry.low, example.industry.high)}`
              : ''}
          </p>
        </>
      ) : (
        <p className="text-muted-foreground">Correct the figures to see the example.</p>
      )}
    </div>
  )
}

function Problems({ items }: { items: string[] }) {
  if (items.length === 0) return null
  return (
    <ul role="alert" className="text-destructive flex list-disc flex-col gap-1 pl-5 text-sm">
      {items.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  )
}

// ---------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------

type Typed = Record<string, { path: FigurePath; text: string }>

function errorWords(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === '42501') return 'Only an admin can change the rates.'
    if (e.code === '40001' || e.code === '22023') return e.message
  }
  return 'Not saved. Try again.'
}

function RatesEditor({
  current,
  onSaved,
  onReload,
}: {
  current: CurrentRates
  onSaved: (version: number) => void
  /** Read the newest rates again; what was typed here is kept and laid over them. */
  onReload: () => void
}) {
  const save = useSaveRates()
  const [typed, setTyped] = useState<Typed>({})
  // "On to start" ticks changed here, by room type and part, laid over the rates as loaded.
  const [ticks, setTicks] = useState<Record<string, { type: number; part: number; on: boolean }>>(
    {},
  )
  const [month, setMonth] = useState(current.checked_month.slice(0, 7))
  const [showIndustry, setShowIndustry] = useState(current.show_industry)
  const [note, setNote] = useState('')
  const [tried, setTried] = useState(false)
  const summary = useRef<HTMLDivElement>(null)
  const ids = useId()

  // The document with every typed figure applied; a figure that is not a number stays as it was
  // and is named beside its field.
  const { doc, fieldErrors } = useMemo(() => {
    let d: RatesDoc = current.rates
    for (const t of Object.values(ticks)) d = setOnToStart(d, t.type, t.part, t.on)
    const errors: Record<string, string> = {}
    for (const [key, { path, text }] of Object.entries(typed)) {
      const n = parseFigure(text)
      if (Number.isNaN(n)) errors[key] = NOT_A_NUMBER
      else d = withValue(d, path, n)
    }
    return { doc: d, fieldErrors: errors }
  }, [typed, ticks, current.rates])
  // A rule the server refused (22023) names its place, so it is shown in that fold too.
  const refused =
    save.error instanceof ApiError && save.error.code === '22023' ? save.error.message : null
  const conflict = save.error instanceof ApiError && save.error.code === '40001'
  const problems = [
    ...figureProblems(doc),
    ...[monthProblem(month, new Date())].filter((p): p is string => p !== null),
    ...(Object.keys(fieldErrors).length
      ? ['Some figures are not numbers yet (marked in red).']
      : []),
  ]
  const rates = readable(doc)
  const dirty =
    Object.keys(typed).length > 0 ||
    Object.keys(ticks).length > 0 ||
    month !== current.checked_month.slice(0, 7) ||
    showIndustry !== current.show_industry ||
    note.trim() !== ''

  const textOf = (path: FigurePath, stored: unknown) =>
    typed[pathKey(path)]?.text ?? figureText(stored)
  const change = (path: FigurePath, text: string) => {
    setTyped((t) => ({ ...t, [pathKey(path)]: { path, text } }))
  }
  const fieldError = (path: FigurePath) => fieldErrors[pathKey(path)] ?? null

  useEffect(() => {
    if (tried && problems.length) summary.current?.focus()
    // Only when a save was tried, not on every keystroke after.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tried])

  const types = list(doc.room_types)
  const home = isObj(doc.whole_home) ? doc.whole_home : {}
  const homeLabel = str(home.label) || 'Whole home renovation'
  const typical = rates ? roomExample(rates, str(types[0]?.key)) : null

  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        setTried(true)
        if (problems.length) {
          summary.current?.focus()
          return
        }
        save.mutate(
          {
            baseVersion: current.version,
            rates: doc,
            checkedMonth: month,
            showIndustry,
            note,
          },
          { onSuccess: onSaved },
        )
      }}
    >
      {types.map((t, ti) => {
        const label = str(t.label)
        const pct = typeof t.q3_percent === 'number' ? t.q3_percent : null
        const example = rates ? roomExample(rates, str(t.key)) : null
        const mine = [...problems, ...(refused ? [refused] : [])].filter(
          (p) => p.startsWith(`${label},`) || p.startsWith(`${label}:`),
        )
        return (
          <Folded
            key={str(t.key) || ti}
            title={label}
            summary={
              mine.length ? (
                <span className="text-destructive">
                  {mine.length === 1 ? '1 problem' : `${mine.length} problems`}
                </span>
              ) : (
                [
                  pct !== null ? percentWords(pct) : null,
                  example ? rangeText(example.shown.low, example.shown.high) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
              )
            }
          >
            <ExampleBox
              title="Worked example"
              example={example}
              percent={pct}
              showIndustry={showIndustry}
            />
            <Problems items={mine} />
            <FigureInput
              path={{ at: 'type_percent', type: ti }}
              label="Q3's percentage against the industry figure"
              hint="-5 is 5% under. A whole or half percent from -30 to +30."
              value={textOf({ at: 'type_percent', type: ti }, t.q3_percent)}
              error={fieldError({ at: 'type_percent', type: ti })}
              onChange={change}
            />
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-medium">Sizes (m²)</legend>
              <p className="text-muted-foreground text-sm">
                From {String(t.min_m2)} to {String(t.max_m2)} m², to one decimal place.
              </p>
              <div className="grid grid-cols-3 gap-2">
                {list(t.sizes).map((s, si) => {
                  const path: FigurePath = { at: 'size_m2', type: ti, size: si }
                  return (
                    <FigureInput
                      key={str(s.key) || si}
                      path={path}
                      label={str(s.label)}
                      value={textOf(path, s.m2)}
                      error={fieldError(path)}
                      onChange={change}
                    />
                  )
                })}
              </div>
            </fieldset>
            {list(t.parts).map((p, pi) => (
              <fieldset key={str(p.key) || pi} className="flex flex-col gap-2 border-t pt-3">
                <legend className="sr-only">
                  {label}: {str(p.label)}
                </legend>
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <p aria-hidden="true" className="font-medium">
                    {str(p.label)}
                  </p>
                  <label className="flex min-h-12 cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-5"
                      checked={p.default_on === true}
                      onChange={(e) => {
                        setTicks((x) => ({
                          ...x,
                          [`${ti}.${pi}`]: { type: ti, part: pi, on: e.target.checked },
                        }))
                      }}
                    />
                    On to start<span className="sr-only">: {str(p.label)}</span>
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {PART_FIELDS.map(([field, text]) => {
                    const path: FigurePath = { at: 'part', type: ti, part: pi, field }
                    return (
                      <FigureInput
                        key={field}
                        path={path}
                        label={text}
                        value={textOf(path, p[field])}
                        error={fieldError(path)}
                        onChange={change}
                      />
                    )
                  })}
                </div>
              </fieldset>
            ))}
          </Folded>
        )
      })}

      {(() => {
        const pct = typeof home.q3_percent === 'number' ? home.q3_percent : null
        const mine = [...problems, ...(refused ? [refused] : [])].filter(
          (p) => p.startsWith(`${homeLabel},`) || p.startsWith(`${homeLabel}:`),
        )
        const levels = list(home.levels)
        const mid = rates
          ? homeExample(rates, str(levels[Math.floor(levels.length / 2)]?.key))
          : null
        return (
          <Folded
            title={homeLabel}
            summary={
              mine.length ? (
                <span className="text-destructive">
                  {mine.length === 1 ? '1 problem' : `${mine.length} problems`}
                </span>
              ) : (
                [pct !== null ? percentWords(pct) : null, 'by level, per m²']
                  .filter(Boolean)
                  .join(' · ')
              )
            }
          >
            <ExampleBox
              title="Worked example"
              example={mid}
              percent={pct}
              showIndustry={showIndustry}
            />
            <Problems items={mine} />
            <FigureInput
              path={{ at: 'home_percent' }}
              label="Q3's percentage against the industry figure"
              hint="-5 is 5% under. A whole or half percent from -30 to +30."
              value={textOf({ at: 'home_percent' }, home.q3_percent)}
              error={fieldError({ at: 'home_percent' })}
              onChange={change}
            />
            {levels.map((l, li) => {
              const ex = rates ? homeExample(rates, str(l.key)) : null
              return (
                <fieldset key={str(l.key) || li} className="flex flex-col gap-2 border-t pt-3">
                  <legend className="font-medium">{str(l.label)}</legend>
                  {str(l.hint) && <p className="text-muted-foreground text-sm">{str(l.hint)}</p>}
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ['per_m2_low_eur', 'Per m², low (€)'],
                        ['per_m2_high_eur', 'Per m², high (€)'],
                      ] as const
                    ).map(([field, text]) => {
                      const path: FigurePath = { at: 'level', level: li, field }
                      return (
                        <FigureInput
                          key={field}
                          path={path}
                          label={text}
                          value={textOf(path, l[field])}
                          error={fieldError(path)}
                          onChange={change}
                        />
                      )
                    })}
                  </div>
                  {ex && (
                    <p className="text-muted-foreground text-sm">
                      At {ex.what.split(', ')[1]}: industry{' '}
                      {rangeText(ex.industry.low, ex.industry.high)} · Q3{' '}
                      {rangeText(ex.q3.low, ex.q3.high)}
                    </p>
                  )}
                </fieldset>
              )
            })}
          </Folded>
        )
      })()}

      <section
        aria-labelledby={`${ids}-shown`}
        className="bg-background flex flex-col gap-3 rounded-md border p-4"
      >
        <h2 id={`${ids}-shown`} className="font-medium">
          What customers see
        </h2>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-month`} className="text-sm">
            Rates checked in
          </label>
          <Input
            id={`${ids}-month`}
            type="month"
            min="2026-01"
            className="h-12 text-base"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            aria-describedby={`${ids}-month-hint`}
          />
          <p id={`${ids}-month-hint`} className="text-muted-foreground text-sm">
            Customers read “A guide price, checked {month ? monthName(month) : '…'}.”
          </p>
        </div>
        <label className="flex min-h-12 cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            role="switch"
            aria-checked={showIndustry}
            className="mt-1 size-5 shrink-0"
            checked={showIndustry}
            aria-describedby={`${ids}-switch-hint`}
            onChange={(e) => setShowIndustry(e.target.checked)}
          />
          <span className="font-medium">Show the industry comparison to customers</span>
        </label>
        <p id={`${ids}-switch-hint`} className="text-muted-foreground -mt-2 text-sm">
          {showIndustry ? 'On: ' : 'Off: '}
          {showIndustry
            ? 'customers see the industry range beside Q3’s'
            : 'customers see Q3’s range only. When on, they also see the industry range beside it'}
          {typical
            ? ` (for a typical ${str(types[0]?.label).toLowerCase()}: Q3 ${rangeText(typical.shown.low, typical.shown.high)}, industry ${rangeText(typical.industry.low, typical.industry.high)}).`
            : '.'}
        </p>
      </section>

      <div className="flex flex-col gap-1">
        <label htmlFor={`${ids}-note`} className="text-sm">
          Why the change (optional, kept in the history)
        </label>
        <Textarea
          id={`${ids}-note`}
          maxLength={1000}
          className="text-base"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <div
        ref={summary}
        tabIndex={-1}
        className="bg-background sticky bottom-0 z-10 flex flex-col gap-2 border-t pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] outline-none"
      >
        {tried && problems.length > 0 && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>
              <p className="font-medium">Not saved. Correct these first:</p>
              <ul className="list-disc pl-5">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        {save.isError && (
          <div role="alert" className="text-destructive flex flex-col gap-2 text-sm">
            <p>{errorWords(save.error)}</p>
            {conflict && (
              <Button
                type="button"
                variant="outline"
                className="h-12 self-start"
                onClick={() => {
                  save.reset()
                  onReload()
                }}
              >
                Load the newest rates and keep my changes
              </Button>
            )}
          </div>
        )}
        <Button type="submit" className="h-12" disabled={save.isPending || !dirty}>
          {save.isPending ? 'Saving…' : `Save as version ${current.version + 1}`}
        </Button>
      </div>
    </form>
  )
}

const MONTHS = new Intl.DateTimeFormat('en-IE', { month: 'long', timeZone: 'UTC' })
function monthName(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym)
  return m ? `${MONTHS.format(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1)))} ${m[1]}` : ym
}

function History() {
  const history = useRateHistory()
  return (
    <Folded
      title="History"
      summary={
        history.data
          ? `${history.data.length} ${history.data.length === 1 ? 'version' : 'versions'}`
          : null
      }
    >
      {history.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : history.isError ? (
        <p role="alert" className="text-destructive text-sm">
          Could not load the history.
        </p>
      ) : (
        <ol className="flex flex-col" aria-label="Versions, newest first">
          {history.data.map((v) => (
            <li key={v.version} className="border-t py-2 text-sm first:border-t-0">
              <p className="font-medium">
                Version {v.version} · {formatLongDate(v.created_at)}
                {v.created_by_name ? ` · ${v.created_by_name}` : ''}
              </p>
              <p className="text-muted-foreground">
                Checked {monthName(v.checked_month.slice(0, 7))} · comparison{' '}
                {v.show_industry ? 'shown' : 'not shown'}
              </p>
              {v.note && <p className="break-words">{v.note}</p>}
            </li>
          ))}
        </ol>
      )}
      <p className="text-muted-foreground text-sm">
        To go back to an older version, enter its figures again and save them as a new version.
      </p>
    </Folded>
  )
}

export function CalculatorSettingsPage() {
  const current = useCalculatorRates()
  const [saved, setSaved] = useState<number | null>(null)
  return (
    <AdminOnly>
      <div className="flex flex-col gap-4">
        <BackToSettings />
        <div className="flex flex-col gap-1">
          <h1 className="text-section text-ink font-medium">Price calculator</h1>
          <p className="text-muted-foreground text-sm">
            The figures behind the price calculator on q3interiors.ie, VAT included. Customers see
            Q3’s range: the industry figure adjusted by Q3’s percentage, rounded outward.
          </p>
        </div>
        {current.isPending ? (
          <Skeleton className="h-64 w-full" />
        ) : current.isError ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>
              Could not load the rates.
              <Button
                variant="outline"
                className="mt-2 h-12"
                onClick={() => void current.refetch()}
              >
                Try again
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <>
            <p className="text-sm">
              Version {current.data.version}
              {current.data.created_at
                ? `, last changed ${formatLongDate(current.data.created_at)}`
                : ''}
              {current.data.created_by_name ? ` by ${current.data.created_by_name}` : ''}. Saving
              makes a new version; prices already worked out keep the version they were made with.
            </p>
            {saved !== null && (
              <output className="border-action bg-soft block rounded-md border-l-4 p-3 text-sm">
                Saved as version {saved}. The calculator uses it from the next price worked out.
              </output>
            )}
            <RatesEditor
              key={saved ?? 'loaded'}
              current={current.data}
              onSaved={setSaved}
              onReload={() => void current.refetch()}
            />
            <History />
          </>
        )}
      </div>
    </AdminOnly>
  )
}
