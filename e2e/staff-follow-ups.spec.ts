import { expect, test, type Page } from '@playwright/test'
import { installFakeStaff, signIn, staffWorld } from './fake-staff'

/*
 * Follow-ups ("leave your number" on the calculator's no page): the list, tap to call and email,
 * when to get in touch, the reason and what they saw, mark contacted (folds away), delete.
 * Fake backend only, sample people. SCREENSHOTS_DIR keeps the screenshots.
 */

// Before the real clock, so the fake session (valid from now for an hour) has not expired.
const NOW = '2026-12-10T15:00:00Z'

const shot = async (page: Page, name: string, width: number) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  const dir = process.env.SCREENSHOTS_DIR
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true })
}

function seed() {
  const world = staffWorld()
  world.now = Date.parse(NOW)
  const calc = (reason: string, label: string, low: number, high: number) => ({
    job: 'one_room',
    lines: [{ type: 'x', label }],
    shown_low_eur: low,
    shown_high_eur: high,
    qualify_answers: [],
    qualify_outcome: 'no',
    qualify_reason: reason,
  })
  world.tables.calculation_follow_ups = [
    {
      calculation_id: 'c-aoife',
      name: 'Aoife Example',
      phone: '087 123 4567',
      email: 'aoife@example.com',
      get_in_touch: '6m',
      note: 'Kitchen first, bathroom later.',
      created_at: '2026-12-10T10:00:00Z',
      contacted_at: null,
      contacted_by_name: null,
      calculations: calc('timing', 'Kitchen', 15500, 28000),
    },
    {
      calculation_id: 'c-brian',
      name: 'Brian Example',
      phone: null,
      email: 'brian@example.com',
      get_in_touch: '3m',
      note: null,
      created_at: '2026-12-11T09:00:00Z',
      contacted_at: null,
      contacted_by_name: null,
      calculations: calc('budget', 'Bathroom', 9000, 13000),
    },
  ]
  return world
}

for (const [label, size] of [
  ['390', { width: 390, height: 844 }],
  ['desktop', { width: 1280, height: 900 }],
] as const) {
  test(`follow-ups at ${label}: the list, contact links, mark contacted, delete`, async ({
    page,
  }) => {
    await page.setViewportSize(size)
    const world = seed()
    await page.clock.setFixedTime(new Date(NOW))
    await installFakeStaff(page, world)
    await page.goto('/#/follow-ups')
    await signIn(page, 'staff@example.com', 'another long password')
    await expect(page.getByRole('heading', { level: 1, name: 'Follow-ups' })).toBeVisible()
    const nav = page
      .getByRole('navigation', { name: 'Staff' })
      .getByRole('link', { name: /Follow-ups/ })
    await expect(nav).toContainText('2')

    // Soonest to get in touch first: Brian (3 months) before Aoife (6 months).
    const open = page.getByRole('list', { name: 'To get in touch with' })
    await expect(open.getByRole('heading', { level: 2 })).toHaveText([
      'Brian Example',
      'Aoife Example',
    ])
    const aoife = page.getByRole('region', { name: 'Aoife Example' })
    await expect(aoife).toContainText('Get in touch around June 2027')
    await expect(aoife).toContainText(
      'Did not qualify: they are not planning to start within six months',
    )
    await expect(aoife).toContainText('They saw: Kitchen, €15,500 to €28,000')
    await expect(aoife).toContainText('“Kitchen first, bathroom later.”')
    await expect(aoife.getByRole('link', { name: /087 123 4567/ })).toHaveAttribute(
      'href',
      'tel:0871234567',
    )
    await expect(aoife.getByRole('link', { name: /aoife@example.com/ })).toHaveAttribute(
      'href',
      'mailto:aoife@example.com',
    )
    const brian = page.getByRole('region', { name: 'Brian Example' })
    await expect(brian).toContainText('the range is a lot more than they can spend')
    await expect(brian.getByRole('link', { name: /Ring/ })).toHaveCount(0)
    // No filled button: every card's actions are outlined or quiet.
    await expect(page.locator('main [data-slot="button"].bg-primary')).toHaveCount(0)
    await shot(page, `follow-ups-${label}`, size.width)

    // Mark contacted: it folds away under "Contacted (1)", with who and when.
    await aoife.getByRole('button', { name: 'Mark as contacted' }).click()
    await expect(open.getByRole('heading', { level: 2 })).toHaveText(['Brian Example'])
    await expect(nav).toContainText('1')
    const folded = page.locator('details').filter({ hasText: 'Contacted (1)' })
    await expect(folded).not.toHaveAttribute('open')
    await folded.locator('summary').click()
    await expect(folded).toContainText('Contacted by')
    expect(world.rpcCalls.find((c) => c.name === 'mark_follow_up_contacted')?.body).toEqual({
      p_calculation_id: 'c-aoife',
      p_contacted: true,
    })

    // Delete asks first.
    await brian.getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByRole('alertdialog')).toContainText("Delete Brian Example's details?")
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByText('Everyone has been contacted.')).toBeVisible()
    expect(world.rpcCalls.some((c) => c.name === 'delete_follow_up')).toBe(true)
  })
}

test('none yet', async ({ page }) => {
  const world = staffWorld()
  world.tables.calculation_follow_ups = []
  await installFakeStaff(page, world)
  await page.goto('/#/follow-ups')
  await signIn(page, 'staff@example.com', 'another long password')
  await expect(page.getByText('No one has asked us to get in touch yet.')).toBeVisible()
})
