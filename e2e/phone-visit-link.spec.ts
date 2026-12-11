import { expect, test, type Page } from '@playwright/test'
import { installFakeBackend } from './fake-backend'

/*
 * The visit link Dad shares after a phone call (slice 3 of the call-now brief): the customer
 * sees their first name and what was noted, corrects it, picks a site visit time and adds what
 * was not asked (email, address, anything else). Never the number taken on the call. Fake
 * backend (the real public-booking logic over in-memory stores). SCREENSHOTS_DIR keeps
 * screenshots.
 */

const shot = async (page: Page, name: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 390,
  )
  const dir = process.env.SCREENSHOTS_DIR
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
}

const TOKEN = 'phone-visit-token-0123456789abcdef'
const NUMBER = '089 900 0411'

async function open(page: Page) {
  const backend = await installFakeBackend(page)
  const id = backend.db.addEnquiry(
    {
      name: 'Aoife Sample',
      phone: NUMBER,
      project_type: 'several_rooms',
      rooms_involved: 'Kitchen and hall',
      location: 'Dublin 7',
      appointment_preference: 'on_site',
    },
    TOKEN,
    { origin: 'phone' },
  )
  await page.goto(`/#/book/${TOKEN}?visit=1`)
  return { ...backend, id }
}

test('the customer checks what was noted, picks a time and adds what was missing', async ({
  page,
}) => {
  const { db, id } = await open(page)
  await expect(page.getByRole('heading', { name: 'Hi Aoife' })).toBeVisible()
  await expect(page.getByText('Several rooms (Kitchen and hall) in Dublin 7')).toBeVisible()
  // The number Dad took is never on the page.
  await expect(page.getByText(NUMBER)).toHaveCount(0)
  expect(await page.content()).not.toContain(NUMBER)
  await expect(page.getByLabel('Email (optional)')).toBeVisible()
  await expect(page.getByText('So we can send your confirmation.')).toBeVisible()
  await shot(page, 'phone-visit-customer')

  // Booking without a time or a street is refused beside the fields.
  await page.getByRole('button', { name: /^Book site visit/ }).click()
  await expect(page.getByText('Choose a time.')).toBeVisible()

  // Correct what was noted: it is a bathroom.
  await page.getByRole('button', { name: 'Not right? Change it' }).click()
  await page.getByRole('radio', { name: 'Bathroom' }).check()
  await page.getByLabel('Town or Eircode (optional)').fill('D07 X123')

  await page.getByRole('group', { name: 'Suggested times' }).getByRole('button').first().click()
  await page.getByLabel('Email (optional)').fill('aoife@example.com')
  await page.getByLabel('House name or number and street').fill('12 Sample Road')
  await page.getByLabel('Anything else about the job? (optional)').fill('Leak under the bath.')
  await shot(page, 'phone-visit-customer-filled')
  await page.getByRole('button', { name: /^Book site visit · / }).click()

  await expect(page.getByRole('heading', { name: 'Your site visit is booked' })).toBeVisible()
  await shot(page, 'phone-visit-customer-booked')
  expect(db.enquiries.get(id)?.answers).toMatchObject({
    email: 'aoife@example.com',
    project_type: 'bathroom',
    location: 'D07 X123',
    site_street: '12 Sample Road',
    description: 'Leak under the bath.',
  })
  expect(db.enquiries.get(id)?.answers.rooms_involved).toBeUndefined()
  // The visit is booked and the confirmation email is queued to the address just given.
  expect(db.bookings.find((b) => b.enquiry_id === id)?.appointment_type_id).toBe('site_visit')
  expect(db.comms.find((c) => c.template === 'booking_confirmation')?.recipient).toBe(
    'aoife@example.com',
  )
})

test('with no email the visit is still booked, and no email is queued', async ({ page }) => {
  const { db, id } = await open(page)
  await page.getByRole('group', { name: 'Suggested times' }).getByRole('button').first().click()
  await page.getByLabel('House name or number and street').fill('12 Sample Road')
  await page.getByRole('button', { name: /^Book site visit · / }).click()
  await expect(page.getByRole('heading', { name: 'Your site visit is booked' })).toBeVisible()
  expect(db.bookings.some((b) => b.enquiry_id === id)).toBe(true)
  expect(db.comms.some((c) => c.template === 'booking_confirmation')).toBe(false)
})

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 900 } })
  test('the same page on a wide screen', async ({ page }) => {
    await open(page)
    await expect(page.getByRole('heading', { name: 'Hi Aoife' })).toBeVisible()
    await expect(page.getByText('Several rooms (Kitchen and hall) in Dublin 7')).toBeVisible()
    await shot(page, 'phone-visit-customer-desktop')
  })
})
