// The four questions after a price calculation, and the rule that decides whether a call is worth
// booking (vault brief q3-qualifying-funnel-brief, "The four questions"; contract
// docs/calculator.md, "qualify"). The rule lives here, on the backend, so it can change without a
// website release. The first failing question, in this order, gives the reason.

export type Question = {
  id: string
  label: string
  answers: { id: string; label: string }[]
  /** Answer ids that mean no. */
  fails: string[]
  /** The reason a failing answer gives. */
  reason: Reason
}

export type Reason = 'area' | 'rent' | 'timing' | 'budget'

export const QUESTIONS: Question[] = [
  {
    id: 'where',
    label: 'Where is the home?',
    answers: [
      { id: 'dublin', label: 'Dublin' },
      { id: 'meath', label: 'Meath' },
      { id: 'kildare', label: 'Kildare' },
      { id: 'wicklow', label: 'Wicklow' },
      { id: 'elsewhere', label: 'Somewhere else' },
    ],
    fails: ['elsewhere'],
    reason: 'area',
  },
  {
    id: 'home',
    label: 'Whose home is it?',
    answers: [
      { id: 'own', label: 'I own it' },
      { id: 'buying', label: "I'm buying it" },
      { id: 'family', label: "It's a family member's" },
      { id: 'rent', label: 'I rent it' },
    ],
    fails: ['rent'],
    reason: 'rent',
  },
  {
    id: 'start',
    label: 'When would you like the work to start?',
    answers: [
      { id: 'asap', label: 'As soon as possible' },
      { id: '3m', label: 'In the next 3 months' },
      { id: '6m', label: 'In 3 to 6 months' },
      { id: 'later', label: 'More than 6 months away' },
      { id: 'looking', label: "I'm only looking at prices for now" },
    ],
    fails: ['later', 'looking'],
    reason: 'timing',
  },
  {
    id: 'budget',
    label: 'Is the range you saw about what you planned to spend?',
    answers: [
      { id: 'yes', label: 'Yes, about that' },
      { id: 'stretch', label: "It's more than I planned, but I could get there" },
      { id: 'unset', label: "I haven't set a budget yet" },
      { id: 'no', label: "It's a lot more than I can spend" },
    ],
    fails: ['no'],
    reason: 'budget',
  },
]

/** What `config` returns: the questions and their answers, in order; not which ones fail. */
export function questionsForConfig() {
  return QUESTIONS.map((q) => ({
    id: q.id,
    label: q.label,
    answers: q.answers.map((a) => ({ id: a.id, label: a.label })),
  }))
}

export type StoredAnswer = {
  question: string
  question_label: string
  answer: string
  answer_label: string
}

export type Qualified = {
  outcome: 'yes' | 'no'
  reason: Reason | null
  /** In question order, with the labels as shown now. */
  answers: StoredAnswer[]
}

/**
 * Checks the answers and applies the rule. Returns the question id of the first missing or
 * unknown answer instead when the answers are not usable.
 */
export function qualify(answers: unknown): Qualified | { invalid: string } {
  if (typeof answers !== 'object' || answers === null || Array.isArray(answers))
    return { invalid: 'answers' }
  const given = answers as Record<string, unknown>
  const stored: StoredAnswer[] = []
  let reason: Reason | null = null
  for (const q of QUESTIONS) {
    const value = given[q.id]
    const answer = q.answers.find((a) => a.id === value)
    if (!answer) return { invalid: `answers.${q.id}` }
    stored.push({
      question: q.id,
      question_label: q.label,
      answer: answer.id,
      answer_label: answer.label,
    })
    if (reason === null && q.fails.includes(answer.id)) reason = q.reason
  }
  return { outcome: reason === null ? 'yes' : 'no', reason, answers: stored }
}
