// "New phone enquiry" (2026-12-11, vault brief q3-call-now-and-phone-enquiries-brief, slice 2).
// One short screen Dad fills in after a call: name, phone, the type of job (the form's own list
// and follow-ups), where the home is, and his own notes. Saving makes a normal enquiry, marked as
// a phone enquiry with the call held now, and opens it at "Call held". An open enquiry with the
// same number is shown as he types, with a way to open it instead.
import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import {
  DuplicatePhoneError,
  type PhoneMatch,
  useCreatePhoneEnquiry,
  useOpenEnquiriesByPhone,
} from '@/api/phone-enquiries'
import { TaskBar, TaskFrame } from '@/components/staff/task-frame'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { phoneEnquiryV1 } from '@/forms/phone-enquiry/v1'
import { allFields, cleanAnswers, validateFields } from '@/forms/logic'
import type { Answers, FormField, SingleChoiceField } from '@/forms/types'

const fields = allFields(phoneEnquiryV1)
const field = (id: string): FormField => {
  const f = fields.find((x) => x.id === id)
  if (!f) throw new Error(`phone_enquiry@1 has no ${id}`)
  return f
}
/** What Dad fills in on the call; the rest comes from the customer through the visit link. */
const ON_CALL = [
  'name',
  'phone',
  'project_type',
  'kitchen_layout',
  'rooms_involved',
  'project_type_other',
  'location',
].map(field)
const projectType = field('project_type') as SingleChoiceField
const kitchenLayout = field('kitchen_layout') as SingleChoiceField

const NOTES_MAX = 1000

function newKey(): string {
  return crypto.randomUUID()
}

function FieldMessage({ id, error }: { id: string; error: string | undefined }) {
  if (!error) return null
  return (
    <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
      {error}
    </p>
  )
}

function MatchNotice({
  matches,
  onAnyway,
  pending,
}: {
  matches: PhoneMatch[]
  onAnyway?: () => void
  pending?: boolean
}) {
  const [first] = matches
  if (!first) return null
  return (
    <Alert>
      <AlertTitle>
        {matches.length === 1
          ? 'An open enquiry already has this number'
          : `${matches.length} open enquiries already have this number`}
      </AlertTitle>
      <AlertDescription>
        <ul className="flex flex-col gap-1">
          {matches.map((m) => (
            <li key={m.id}>
              <Link
                to={`/enquiries/${m.id}`}
                className="inline-flex min-h-12 items-center underline underline-offset-4"
              >
                Open {m.name ?? 'the enquiry'} ({m.reference})
              </Link>
            </li>
          ))}
        </ul>
        {onAnyway && (
          <Button
            type="button"
            variant="outline"
            className="mt-2 h-12"
            disabled={pending}
            onClick={onAnyway}
          >
            Save as a new enquiry anyway
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}

export function PhoneEnquiryPage() {
  const navigate = useNavigate()
  const create = useCreatePhoneEnquiry()
  // One key per enquiry being added: a retry after a failure is the same enquiry.
  const key = useRef(newKey())
  const [answers, setAnswers] = useState<Answers>({})
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [refused, setRefused] = useState<PhoneMatch[] | null>(null)
  const phone = typeof answers.phone === 'string' ? answers.phone : ''
  const matches = useOpenEnquiriesByPhone(phone)
  const found = refused ?? matches.data ?? []
  const set = (id: string, value: string) => {
    setAnswers((a) => ({ ...a, [id]: value }))
    if (errors[id]) setErrors(({ [id]: _gone, ...rest }) => rest)
    if (id === 'phone') setRefused(null)
  }
  const visible = useMemo(() => validateFields(ON_CALL, answers), [answers])

  const save = (allowDuplicate: boolean) => {
    const problems = { ...visible }
    if (notes.trim().length > NOTES_MAX)
      problems.notes = `Keep the notes under ${NOTES_MAX} characters.`
    setErrors(problems)
    const firstProblem = Object.keys(problems)[0]
    if (firstProblem) {
      document.getElementById(`pe-${firstProblem}`)?.focus()
      return
    }
    const clean = cleanAnswers(phoneEnquiryV1, answers)
    create.mutate(
      {
        key: key.current,
        answers: Object.fromEntries(
          Object.entries(clean).filter(
            (e): e is [string, string] =>
              typeof e[1] === 'string' && ON_CALL.some((f) => f.id === e[0]),
          ),
        ),
        notes,
        allowDuplicate,
      },
      {
        onSuccess: ({ id }) => {
          const first =
            String(answers.name ?? '')
              .trim()
              .split(/\s+/)[0] ?? ''
          navigate(`/enquiries/${id}`, {
            state: {
              notice: `Phone enquiry added for ${first}. The call is recorded as held: choose the next step.`,
            },
          })
        },
        onError: (error) => {
          if (error instanceof DuplicatePhoneError) setRefused(error.matches)
        },
      },
    )
  }
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    save(false)
  }

  const textInput = (
    f: FormField,
    label: string,
    extra: Partial<Parameters<typeof Input>[0]> = {},
  ) => (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`pe-${f.id}`} className="font-medium">
        {label}
        {!f.required && <span className="text-muted-foreground font-normal"> (optional)</span>}
      </label>
      <Input
        id={`pe-${f.id}`}
        className="h-12 text-base md:text-base"
        value={typeof answers[f.id] === 'string' ? (answers[f.id] as string) : ''}
        maxLength={'maxLength' in f ? f.maxLength : undefined}
        aria-invalid={errors[f.id] ? true : undefined}
        aria-describedby={errors[f.id] ? `pe-${f.id}-error` : undefined}
        onChange={(e) => set(f.id, e.target.value)}
        {...extra}
      />
      <FieldMessage id={`pe-${f.id}`} error={errors[f.id]} />
    </div>
  )

  const radios = (f: SingleChoiceField, legend: string, optional = false) => (
    <fieldset
      className="flex flex-col gap-1.5"
      aria-describedby={errors[f.id] ? `pe-${f.id}-error` : undefined}
    >
      <legend className="mb-1.5 font-medium">
        {legend}
        {optional && <span className="text-muted-foreground font-normal"> (optional)</span>}
      </legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {f.options.map((o, i) => (
          <label
            key={o.value}
            className="border-edge has-[:checked]:border-action has-[:checked]:bg-soft flex min-h-12 items-center gap-3 rounded-md border px-3"
          >
            <input
              type="radio"
              id={i === 0 ? `pe-${f.id}` : undefined}
              name={f.id}
              value={o.value}
              checked={answers[f.id] === o.value}
              onChange={() => set(f.id, o.value)}
              className="size-5"
            />
            {o.label}
          </label>
        ))}
      </div>
      <FieldMessage id={`pe-${f.id}`} error={errors[f.id]} />
    </fieldset>
  )

  const type = answers.project_type
  return (
    <TaskFrame
      enquiryId=""
      name=""
      back={{ to: '/', label: 'Back to enquiries' }}
      title="New phone enquiry"
      about="After a call: who it was and what the job is. Saving records the call as held."
      padded
    >
      <form id="phone-enquiry" noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
        {textInput(field('name'), 'Name', { autoComplete: 'off', autoFocus: true })}
        <div className="flex flex-col gap-3">
          {textInput(field('phone'), 'Phone', {
            type: 'tel',
            inputMode: 'tel',
            autoComplete: 'off',
          })}
          <MatchNotice
            matches={found}
            pending={create.isPending}
            onAnyway={refused ? () => save(true) : undefined}
          />
        </div>
        {radios(projectType, 'Type of job')}
        {type === 'kitchen' && radios(kitchenLayout, 'Keeping the layout or changing it?', true)}
        {type === 'several_rooms' && textInput(field('rooms_involved'), 'Which rooms?')}
        {type === 'other' && textInput(field('project_type_other'), 'What is the job?')}
        {textInput(field('location'), 'Where the home is', {
          placeholder: 'Town or Eircode',
          autoComplete: 'off',
        })}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="pe-notes" className="font-medium">
            Notes <span className="text-muted-foreground font-normal">(optional)</span>
          </label>
          <p id="pe-notes-hint" className="text-muted-foreground text-sm">
            Only staff see these. They are never shown to the customer.
          </p>
          <Textarea
            id="pe-notes"
            className="min-h-28 text-base md:text-base"
            value={notes}
            aria-invalid={errors.notes ? true : undefined}
            aria-describedby={`pe-notes-hint${errors.notes ? ' pe-notes-error' : ''}`}
            onChange={(e) => {
              setNotes(e.target.value)
              if (errors.notes) setErrors(({ notes: _n, ...rest }) => rest)
            }}
          />
          <FieldMessage id="pe-notes" error={errors.notes} />
        </div>
        {create.isError && !(create.error instanceof DuplicatePhoneError) && (
          <Alert variant="destructive" role="alert">
            <AlertTitle>Could not save the enquiry</AlertTitle>
            <AlertDescription>
              Nothing was lost: check the connection and save again.
            </AlertDescription>
          </Alert>
        )}
      </form>
      <TaskBar>
        <Button
          type="submit"
          form="phone-enquiry"
          className="h-12 flex-1 text-base"
          disabled={create.isPending}
        >
          {create.isPending ? 'Saving…' : 'Save enquiry'}
        </Button>
      </TaskBar>
    </TaskFrame>
  )
}
