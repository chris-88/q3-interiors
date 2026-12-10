// "What they saw on the calculator": on the enquiry page under the now card (so it is read before
// ringing), short on a phone. Nothing when the enquiry has no calculation.
import { Calculator } from 'lucide-react'
import { calculatorSeen } from '@/lib/calculator-seen'

export function CalculatorSeenBlock({ calculation }: { calculation: unknown }) {
  const seen = calculatorSeen(calculation)
  if (!seen) return null
  return (
    <section
      aria-labelledby="calculator-seen"
      className="bg-background flex flex-col gap-1 rounded-md border p-3 text-sm"
    >
      <h2 id="calculator-seen" className="flex items-center gap-2 text-base font-medium">
        <Calculator className="size-4 shrink-0" aria-hidden="true" />
        What they saw on the calculator
      </h2>
      {seen.chose.length > 0 && (
        <ul className="flex flex-col">
          {seen.chose.map((line, n) => (
            <li key={n} className="break-words">
              {line}
            </li>
          ))}
        </ul>
      )}
      {seen.shown && <p className="font-medium">{seen.shown}</p>}
      {seen.compare && <p className="text-muted-foreground">{seen.compare}</p>}
      {seen.qualify && (
        <div className="mt-1 flex flex-col gap-1 border-t pt-2">
          {seen.qualify.answers.length > 0 && (
            <dl className="flex flex-col gap-1" aria-label="Their answers after the result">
              {seen.qualify.answers.map((a) => (
                <div key={a.question}>
                  <dt className="text-muted-foreground">{a.question}</dt>
                  <dd className="break-words">{a.answer}</dd>
                </div>
              ))}
            </dl>
          )}
          {seen.qualify.outcome && <p className="font-medium">{seen.qualify.outcome}</p>}
          {seen.qualify.bookedAnyway && (
            <p>
              <span className="border-ink rounded-sm border px-1.5 py-0.5 text-xs font-medium">
                Booked anyway
              </span>
            </p>
          )}
        </div>
      )}
      {seen.partial && (
        <p className="text-muted-foreground">Some of this calculation could not be read.</p>
      )}
      <p className="border-action mt-1 border-l-4 pl-2">{seen.prompt}</p>
    </section>
  )
}

/** One line for the next-step sheet: "On the calculator: Bathroom, shown €9,000 to €13,000". */
export function calculatorLine(calculation: unknown): string | null {
  const seen = calculatorSeen(calculation)
  return seen ? `On the calculator: ${seen.short}` : null
}
