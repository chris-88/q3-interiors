import { expect, test, type Page } from '@playwright/test'
import { publishedForms } from '../src/forms/published.ts'
import { installFakeStaff, nowCard, signIn, staffWorld, type StaffWorld } from './fake-staff'

/*
 * "New phone enquiry" (slice 2 of the call-now brief): one tap from the list, a short screen,
 * a duplicate check on the number, and the saved enquiry opening at "Call held" with no email.
 * Fake backend only (sample people). SCREENSHOTS_DIR keeps 390px screenshots.
 */

const shot = async (page: Page, name: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 390,
  )
  const dir = process.env.SCREENSHOTS_DIR
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
}

function existing() {
  return {
    id: 'e-exist1',
    reference: 'Q3-EXIST1',
    status: 'new',
    status_reason: null,
    form_id: 'enquiry',
    form_version: 3,
    submitted_at: '2026-12-09T10:00:00Z',
    updated_at: '2026-12-09T10:00:00Z',
    answers: {
      appointment_preference: 'phone',
      project_type: 'kitchen',
      location: 'Dublin 8',
      name: 'Brian Example',
      email: 'brian@example.com',
      phone: '087 765 4321',
    },
    marketing_opt_in: false,
    marketing_opt_in_at: null,
    site_details: null,
    site_details_form_version: null,
    contact_requested_at: null,
    contact_request_reason: null,
    added_after_booking_at: null,
    prepare_details: null,
    prepare_form_version: null,
    outcome: null,
    outcome_value: null,
    outcome_reason: null,
    outcome_note: null,
    quote_amount: null,
    quote_date: null,
    won_date: null,
    chase_flagged_at: null,
    chase_note: null,
    chase_flagged_by_name: null,
    call_held_at: null,
    visit_link_sent_at: null,
    enquiry_attribution: null,
    enquiry_events: [],
    bookings: [],
    estimates: [],
  }
}

function seed(world: StaffWorld) {
  world.tables.enquiries = [existing()]
  world.tables.form_versions = publishedForms.map((f) => ({
    form_id: f.formId,
    version: f.version,
    schema: f,
  }))
}

async function start(page: Page) {
  const world = staffWorld()
  seed(world)
  await installFakeStaff(page, world)
  await page.goto('/#/')
  await signIn(page, 'staff@example.com', 'another long password')
  return world
}

test('adds a phone enquiry in one tap from the list and opens it at Call held, your move', async ({
  page,
}) => {
  const world = await start(page)
  await page.getByRole('link', { name: 'New phone enquiry' }).click()
  await expect(page.getByRole('heading', { name: 'New phone enquiry' })).toBeVisible()
  await expect(page.getByLabel('Name')).toBeFocused()

  // Required fields are said beside them, and nothing is sent.
  await page.getByRole('button', { name: 'Save enquiry' }).click()
  await expect(page.getByText('This is required.').first()).toBeVisible()
  await expect(page.getByLabel('Name')).toBeFocused()
  expect(world.rpcCalls.some((c) => c.name === 'create_phone_enquiry')).toBe(false)

  await page.getByLabel('Name').fill('Aoife Sample')
  await page.getByLabel('Phone').fill('089 900 0411')
  await page.getByRole('radio', { name: 'Bathroom' }).check()
  await page.getByLabel('Where the home is (optional)').fill('Dublin 7')
  await page.getByLabel('Notes (optional)').fill('Wants it done before Easter.')
  await shot(page, 'phone-enquiry-new')
  await page.getByRole('button', { name: 'Save enquiry' }).click()

  await expect(page).toHaveURL(/#\/enquiries\/e-ph/)
  await expect(page.getByRole('heading', { name: 'Aoife Sample' })).toBeVisible()
  await expect(page.getByText(/Phone enquiry added for Aoife/)).toBeVisible()
  await expect(page.getByText('Phone enquiry, added after a call')).toBeVisible()
  await expect(
    page.getByText('No email yet. Nothing is emailed to them until they give one.'),
  ).toBeVisible()
  await expect(nowCard(page)).toContainText('Your move')
  await expect(nowCard(page)).toContainText(/Choose the next step/)
  const call = world.rpcCalls.find((c) => c.name === 'create_phone_enquiry')
  expect(call?.body).toMatchObject({
    p_answers: {
      name: 'Aoife Sample',
      phone: '089 900 0411',
      project_type: 'bathroom',
      location: 'Dublin 7',
    },
    p_notes: 'Wants it done before Easter.',
    p_allow_duplicate: false,
  })
  await shot(page, 'phone-enquiry-saved')

  // On the list, at Call held under Your move.
  await page.goto('/#/')
  const yourMove = page.getByRole('region', { name: /Your move/ })
  const row = yourMove.getByRole('link', { name: /Aoife Sample/ })
  await expect(row).toContainText('Choose next step')
  await expect(row).toContainText(/Spoke/)
})

test('an open enquiry with the same number is shown, opened, or saved anyway', async ({ page }) => {
  const world = await start(page)
  await page.goto('/#/enquiries/new')
  await page.getByLabel('Name').fill('Brian Example')
  await page.getByLabel('Phone').fill('+353 87 765 4321')
  const notice = page.getByText('An open enquiry already has this number')
  await expect(notice).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open Brian Example (Q3-EXIST1)' })).toBeVisible()
  await page.getByRole('radio', { name: 'Kitchen' }).check()
  await expect(page.getByText('Keeping the layout or changing it?')).toBeVisible()
  await shot(page, 'phone-enquiry-duplicate')

  // Saving is refused by the server; then it can be saved anyway.
  await page.getByRole('button', { name: 'Save enquiry' }).click()
  await page.getByRole('button', { name: 'Save as a new enquiry anyway' }).click()
  await expect(page).toHaveURL(/#\/enquiries\/e-ph/)
  const calls = world.rpcCalls.filter((c) => c.name === 'create_phone_enquiry')
  expect(calls.map((c) => (c.body as { p_allow_duplicate: boolean }).p_allow_duplicate)).toEqual([
    false,
    true,
  ])
  // The same key both times: one enquiry, never two.
  const keys = calls.map((c) => (c.body as { p_idempotency_key: string }).p_idempotency_key)
  expect(new Set(keys).size).toBe(1)

  // Or open the one already there.
  await page.goto('/#/enquiries/new')
  await page.getByLabel('Phone').fill('087 765 4321')
  await page.getByRole('link', { name: 'Open Brian Example (Q3-EXIST1)' }).click()
  await expect(page.getByRole('heading', { name: 'Brian Example' })).toBeVisible()
})

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 900 } })
  test('the form and its save button fit side by side', async ({ page }) => {
    await start(page)
    await page.goto('/#/enquiries/new')
    await expect(page.getByRole('button', { name: 'Save enquiry' })).toBeInViewport()
    await expect(page.getByLabel('Name')).toBeInViewport()
    await shot(page, 'phone-enquiry-desktop')
  })
})

async function savedPhoneEnquiry(page: Page) {
  const world = await start(page)
  await page.getByRole('link', { name: 'New phone enquiry' }).click()
  await page.getByLabel('Name').fill('Aoife Sample')
  await page.getByLabel('Phone').fill('089 900 0411')
  await page.getByRole('radio', { name: 'Bathroom' }).check()
  await page.getByLabel('Where the home is (optional)').fill('Dublin 7')
  await page.getByRole('button', { name: 'Save enquiry' }).click()
  await expect(page.getByRole('heading', { name: 'Aoife Sample' })).toBeVisible()
  return world
}

test('the visit link is shared from the phone with the message, and the enquiry says so', async ({
  page,
}) => {
  // The phone's share sheet: what it was given is kept for the test.
  await page.addInitScript(() => {
    const w = window as unknown as { shared: unknown[] }
    w.shared = []
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: unknown) => {
        w.shared.push(data)
      },
    })
  })
  const world = await savedPhoneEnquiry(page)
  await page.getByRole('button', { name: 'Choose the next step' }).click()
  await page.getByRole('button', { name: 'Send the visit link' }).click()
  // No email: only sharing from the phone, and the panel says why.
  await expect(page.getByText('No email yet, so it cannot be emailed.')).toBeVisible()
  await page.getByRole('button', { name: 'Get the link' }).click()
  const message =
    'Hi Aoife, Sam from Q3 Interiors here. Pick a time for the site visit: https://book.q3interiors.ie/#/book/tok-e-ph0002?visit=1'
  await expect(page.getByText(message)).toBeVisible()
  await shot(page, 'phone-visit-share')
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await expect(page.getByText('Visit link shared with Aoife.')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { shared: unknown[] }).shared)).toEqual([
    { text: message },
  ])
  expect(world.rpcCalls.find((c) => c.name === 'record_visit_link_shared')?.body).toMatchObject({
    p_how: 'shared',
  })
  await page.keyboard.press('Escape')
  // The enquiry now waits on them.
  await expect(nowCard(page)).toContainText(/Waiting on Aoife/)
})

test('without a share sheet, the message is copied and the enquiry says so', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { copied: string[] }
    w.copied = []
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined })
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (t: string) => {
          w.copied.push(t)
        },
      },
    })
  })
  const world = await savedPhoneEnquiry(page)
  await page.getByRole('button', { name: 'Choose the next step' }).click()
  await page.getByRole('button', { name: 'Send the visit link' }).click()
  await page.getByRole('button', { name: 'Get the link' }).click()
  await expect(page.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Copy the message' }).click()
  await expect(
    page.getByText('Message copied. Paste it into a text or WhatsApp to Aoife.'),
  ).toBeVisible()
  const copied = await page.evaluate(() => (window as unknown as { copied: string[] }).copied)
  expect(copied[0]).toMatch(
    /^Hi Aoife, Sam from Q3 Interiors here\. Pick a time for the site visit: https:\/\/book\.q3interiors\.ie\/#\/book\/.+\?visit=1$/,
  )
  expect(world.rpcCalls.find((c) => c.name === 'record_visit_link_shared')?.body).toMatchObject({
    p_how: 'copied',
  })
})
