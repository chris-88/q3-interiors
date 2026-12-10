// Design-document screens of the booking site (journeys book-a-call and book-a-visit). Runs only
// with CAPTURE_DIR set: fixture people, the fake backend, nothing leaves the machine.
//   npm run build && CAPTURE_DIR=<dir> npx playwright test --workers=1 capture-
import { expect, test, type Page } from '@playwright/test'
import { handlePublic } from '../supabase/functions/_shared/public-booking.ts'
import { CAPTURE_DIR, CAPTURE_USE, Journey } from './capture-lib'
import { installFakeBackend } from './fake-backend'

test.use(CAPTURE_USE)
test.skip(!CAPTURE_DIR, 'Set CAPTURE_DIR to capture the design-document screens.')

/** A calculation id as the price calculator puts on its booking links (fixture). */
const CALC = '6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b'
const fromCalculator = (route: 'call' | 'visit') =>
  `/?appointment=${route}&project_type=Bathroom&calc=${CALC}&utm_source=q3website&utm_medium=referral&utm_content=calculator`

const suggestions = (page: Page) =>
  page.getByRole('group', { name: 'Suggested times' }).getByRole('button')

async function details(page: Page, route: 'call' | 'visit') {
  await page.getByLabel('Your name').fill('Aoife Sample')
  await page.getByLabel('Email').fill('aoife@example.com')
  await page
    .getByLabel(route === 'call' ? 'Number we should ring' : 'Number we can ring on arrival')
    .fill('087 000 0000')
  if (route === 'visit') {
    await page.getByLabel('House name or number and street').fill('12 Example Road')
  }
}

const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat('en-IE', {
    timeZone: 'Europe/Dublin',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(iso))

test('book-a-call', async ({ page }) => {
  const j = new Journey({
    id: 'book-a-call',
    title: 'Booking a call from the price calculator',
    description:
      'A homeowner who has just seen a guide price on q3interiors.ie taps "Book a call": the booking site opens on the project step with the job already chosen, takes their details, offers call times, confirms the booking, and lets them move or cancel it later.',
    surface: 'booking site',
    order: 2,
  })
  await installFakeBackend(page)
  await page.goto(fromCalculator('call'))
  await expect(page.getByRole('heading', { name: 'What work are you planning?' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Bathroom' })).toBeChecked()
  await page.getByLabel('Town or Eircode').fill('Dublin 7')
  await j.shot(
    page,
    'project',
    'Project',
    'They arrive from the price calculator with Bathroom already chosen and add their town.',
  )
  await page.getByRole('button', { name: 'Continue to your details' }).click()
  await expect(page.getByRole('heading', { name: 'How can we reach you?' })).toBeVisible()
  await details(page, 'call')
  await j.shot(page, 'details', 'Details', 'They give their name, email and the number to ring.')
  await page.getByRole('button', { name: 'Send enquiry & see times' }).click()
  await expect(page.getByRole('heading', { name: 'Choose a time for your call' })).toBeVisible()
  await j.shot(
    page,
    'choose-time',
    'Choose a time',
    'The enquiry is saved and three call times on different days are suggested.',
  )
  await page.getByRole('button', { name: 'See more times' }).click()
  await suggestions(page).first().click()
  await j.shot(
    page,
    'all-times',
    'More times',
    'They open every free time and pick one; the button names the time it will book.',
  )
  await page.getByRole('button', { name: /^Book call · / }).click()
  await expect(page.getByRole('heading', { name: 'Your call is booked' })).toBeVisible()
  await j.shot(
    page,
    'booked',
    'Call booked',
    'The confirmation: when, how long, who rings which number, and the reference.',
  )

  await page.getByRole('button', { name: 'Change time' }).click()
  await expect(page.getByRole('heading', { name: 'Choose a new time' })).toBeVisible()
  await page.getByRole('group', { name: 'Day' }).getByRole('button').nth(1).click()
  await page
    .getByRole('group', { name: /^Time on/ })
    .getByRole('button')
    .nth(2)
    .click()
  await j.shot(page, 'change-time', 'Change time', 'They choose a new day and time for the call.')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: 'Move your appointment?' })).toBeVisible()
  await j.shot(
    page,
    'change-confirm',
    'Confirm the move',
    'They check the old and new times before moving.',
  )
  await page.getByRole('button', { name: 'Move to this time' }).click()
  await expect(page.getByText('Your appointment has moved')).toBeVisible()
  await j.shot(page, 'moved', 'Moved', 'The booking now shows the new time.')

  await page.getByRole('button', { name: 'Cancel appointment' }).click()
  await expect(page.getByRole('heading', { name: 'Cancel your appointment?' })).toBeVisible()
  await page.getByLabel('Reason (optional)').fill('Plans changed')
  await j.shot(page, 'cancel-confirm', 'Cancel', 'They say why, if they like, before cancelling.')
  await page.getByRole('button', { name: 'Yes, cancel it' }).click()
  await expect(page.getByText('Your appointment is cancelled')).toBeVisible()
  await j.shot(
    page,
    'cancelled',
    'Cancelled',
    'The call is cancelled and they can book another time straight away.',
  )
  j.write()
})

test('book-a-visit', async ({ page, context }) => {
  const j = new Journey({
    id: 'book-a-visit',
    title: 'Booking a site visit',
    description:
      'The same journey for a site visit, showing only what differs from a call: the address, visit times (a full day is not offered), the confirmation with where they will be met, and what happens when no times are left.',
    surface: 'booking site',
    order: 3,
  })
  const { db, calendar } = await installFakeBackend(page)
  // Fill the first bookable day with site visits for other (fixture) customers, so that day is
  // full: the daily capacity takes no more visits and it is not offered.
  const deps = {
    db,
    calendar,
    accessToken: async () => 't',
    mailer: null,
    appUrl: 'x',
    now: () => Date.now(),
  }
  db.addEnquiry({ name: 'Fixture One', email: 'one@example.com' }, 'tok-capture-probe-00000000000')
  const res = await handlePublic(
    { action: 'availability', token: 'tok-capture-probe-00000000000', typeId: 'site_visit' },
    deps,
  )
  const slots = (res.body as { slots: { start: string }[] }).slots
  const fullDay = dayLabel(slots[0]?.start ?? new Date().toISOString())
  let booked = 0
  for (const [n, s] of slots.entries()) {
    if (booked === 3 || dayLabel(s.start) !== fullDay) continue
    const other = db.addEnquiry(
      { name: `Fixture ${n}`, email: `fixture${n}@example.com`, phone: '087 000 0000' },
      `tok-capture-full-${String(n).padStart(12, '0')}`,
      { siteDetails: { site_address: '1 Fixture Street, Dublin 7' } },
    )
    const key = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    if ((await db.reserve(other, 'site_visit', s.start, key)).status === 'reserved') booked += 1
  }
  expect(booked).toBe(3)

  await page.goto(fromCalculator('visit'))
  await expect(page.getByRole('heading', { name: 'What work are you planning?' })).toBeVisible()
  await page.getByLabel('Town or Eircode').fill('Dublin 7')
  await page.getByRole('button', { name: 'Continue to your details' }).click()
  await expect(page.getByRole('heading', { name: 'How can we reach you?' })).toBeVisible()
  await details(page, 'visit')
  await j.shot(
    page,
    'details-visit',
    'Details for a visit',
    'For a visit they also give the address, and the number is the one to ring on arrival.',
  )
  await page.getByRole('button', { name: 'Send enquiry & see times' }).click()
  await expect(
    page.getByRole('heading', { name: /Choose a time for your (site )?visit/ }),
  ).toBeVisible()
  await j.shot(
    page,
    'choose-time-visit',
    'Choose a visit time',
    `Visit times are suggested; ${fullDay} already has its visits, so it is not offered.`,
  )
  await page.getByRole('button', { name: 'See more times' }).click()
  await j.shot(
    page,
    'full-day-left-out',
    'A day with no times left',
    `Every free visit time by day: ${fullDay} is full, so it is left out of the days rather than shown empty.`,
  )
  await suggestions(page).first().click()
  await page.getByRole('button', { name: /^Book (site )?visit · / }).click()
  await expect(page.getByRole('heading', { name: 'Your site visit is booked' })).toBeVisible()
  await j.shot(
    page,
    'booked-visit',
    'Site visit booked',
    'The confirmation says where they will be met and what a site visit is for.',
  )

  // No times at all: the enquiry is kept and they ask Q3 to contact them.
  const none = await context.newPage()
  const empty = await installFakeBackend(none)
  empty.db.availabilityRow = { ...empty.db.availabilityRow, working_hours: {} }
  await none.goto(fromCalculator('visit'))
  await none.getByLabel('Town or Eircode').fill('Dublin 7')
  await none.getByRole('button', { name: 'Continue to your details' }).click()
  await details(none, 'visit')
  await none.getByRole('button', { name: 'Send enquiry & see times' }).click()
  await expect(none.getByRole('heading', { name: 'Your enquiry is saved' })).toBeVisible()
  await j.shot(
    none,
    'no-times',
    'No times left',
    'With no visit times free, the enquiry is still saved and they can ask Q3 to contact them.',
  )
  await none.getByRole('button', { name: 'Ask Q3 to contact me' }).click()
  await expect(none.getByRole('heading', { name: 'We’ll be in touch' })).toBeVisible()
  await j.shot(none, 'contact-asked', 'Contact asked for', 'Q3 is told to get in touch instead.')
  j.write()
})
