import { describe, expect, it } from 'vitest'
import {
  composePrefill,
  handleBridge,
  sameSecret,
  SUMMARY_MAX,
  type BridgeDb,
  type EventStatus,
  type PrefillRaw,
} from './estimates-bridge.ts'

const SECRET = 'bridge-secret-for-tests'
const ENQUIRY = '00000000-0000-4000-8000-000000000001'
const STAFF = 'staff@example.invalid'
const ADMIN = 'admin@example.invalid'

const schema = {
  steps: [
    {
      fields: [
        {
          id: 'project_type',
          label: 'Project',
          type: 'single',
          options: [{ value: 'kitchen', label: 'Kitchen' }],
        },
        {
          id: 'kitchen_layout',
          label: 'Kitchen layout',
          type: 'single',
          options: [{ value: 'changing', label: 'Changing it' }],
        },
        { id: 'location', label: 'Town or Eircode', type: 'text' },
        { id: 'name', label: 'Name', type: 'text' },
        { id: 'email', label: 'Email', type: 'email' },
        { id: 'phone', label: 'Phone', type: 'tel' },
      ],
    },
  ],
}
const prefillRaw: PrefillRaw = {
  answers: {
    project_type: 'kitchen',
    kitchen_layout: 'changing',
    location: 'Dublin 8',
    name: 'Sample Person',
    email: 'customer@example.invalid',
    phone: '087 000 0000',
    newer_field: 'From a newer form',
  },
  site_address: '1 Test Street, Dublin 8',
  access_notes: 'Side gate',
  prepare_details: { budget: 'b20_40' },
  form_schema: schema,
  prepare_schema: {
    steps: [
      {
        fields: [
          {
            id: 'budget',
            label: 'Rough budget',
            type: 'single',
            options: [{ value: 'b20_40', label: '€20,000 to €40,000' }],
          },
        ],
      },
    ],
  },
}

/** A fake store with the SQL's rules in short: staff by email, events keyed by id+version+kind. */
function fakeDb(over: Partial<BridgeDb> = {}) {
  const seen = new Set<string>()
  const versions = new Map<string, number>()
  const calls: string[] = []
  let allowed = 1000
  const db: BridgeDb = {
    staff: async (e) =>
      e.toLowerCase() === STAFF
        ? { name: 'Staff Person', admin: false }
        : e.toLowerCase() === ADMIN
          ? { name: 'Admin Person', admin: true }
          : null,
    house: async () => ({ name: 'Q3 Interiors', phone: '01 555 0100', email: 'hello@q3.example' }),
    prefill: async (id, e) => (id === ENQUIRY && e === STAFF ? prefillRaw : null),
    event: async (e) => {
      calls.push(`${e.kind}:${e.version}`)
      if (e.enquiryId !== ENQUIRY || e.staffEmail !== STAFF)
        return { status: 'not_found', estimateRowId: null }
      const key = `${e.estimateId}:${e.version}:${e.kind}`
      if (seen.has(key)) return { status: 'duplicate', estimateRowId: 'row-1' }
      if (e.kind !== 'sent' && !versions.has(e.estimateId))
        return { status: 'not_found', estimateRowId: null }
      seen.add(key)
      let status: EventStatus = 'accepted'
      if (e.kind === 'sent') {
        if ((versions.get(e.estimateId) ?? 0) >= e.version) status = 'stale'
        else versions.set(e.estimateId, e.version)
      }
      return { status, estimateRowId: 'row-1' }
    },
    mintAccessToken: async () => 'tok',
    rateLimit: async () => allowed-- > 0,
    ...over,
  }
  return { db, calls, limit: (n: number) => (allowed = n) }
}

const call = (
  body: unknown,
  db: BridgeDb,
  headers: Record<string, string> = { 'x-q3-bridge-secret': SECRET },
) =>
  handleBridge(
    { method: 'POST', headers: new Headers(headers), body: async () => body },
    { secret: SECRET, db, appUrl: 'https://book.q3.example' },
  )

const sent = (version: number, over: Record<string, unknown> = {}) => ({
  action: 'estimate_event',
  enquiry_id: ENQUIRY,
  staff_email: STAFF,
  kind: 'sent',
  estimate_id: 'est_abc',
  version,
  low_cents: 950000,
  high_cents: 1050000,
  vat_label: 'VAT included',
  at: '2026-11-30T10:00:00Z',
  ...over,
})

describe('the estimates bridge', () => {
  it('refuses a wrong or missing secret, a browser (Origin), and other methods', async () => {
    const { db } = fakeDb()
    expect(
      (await call({ action: 'staff_check', email: STAFF }, db, { 'x-q3-bridge-secret': 'nope' }))
        .status,
    ).toBe(403)
    expect((await call({ action: 'staff_check', email: STAFF }, db, {})).status).toBe(403)
    expect(
      (
        await call({ action: 'staff_check', email: STAFF }, db, {
          'x-q3-bridge-secret': SECRET,
          origin: 'https://evil.example',
        })
      ).status,
    ).toBe(403)
    const get = await handleBridge(
      {
        method: 'GET',
        headers: new Headers({ 'x-q3-bridge-secret': SECRET }),
        body: async () => ({}),
      },
      { secret: SECRET, db, appUrl: '' },
    )
    expect(get.status).toBe(405)
    const unset = await handleBridge(
      {
        method: 'POST',
        headers: new Headers({ 'x-q3-bridge-secret': '' }),
        body: async () => ({}),
      },
      { secret: null, db, appUrl: '' },
    )
    expect(unset.status).toBe(403)
  })

  it('compares secrets whole', () => {
    expect(sameSecret('abc', 'abc')).toBe(true)
    expect(sameSecret('abc', 'abd')).toBe(false)
    expect(sameSecret('abc', 'abcd')).toBe(false)
  })

  it('limits the rate and refuses a malformed body', async () => {
    const f = fakeDb()
    expect((await call({ action: 'nope' }, f.db)).status).toBe(400)
    f.limit(0)
    expect((await call({ action: 'staff_check', email: STAFF }, f.db)).status).toBe(429)
  })

  it('staff_check: staff get their name and the house details; anyone else just false', async () => {
    const { db } = fakeDb()
    expect(await call({ action: 'staff_check', email: 'STAFF@example.invalid' }, db)).toEqual({
      status: 200,
      body: {
        staff: true,
        name: 'Staff Person',
        admin: false,
        house: { name: 'Q3 Interiors', phone: '01 555 0100', email: 'hello@q3.example' },
      },
    })
    expect(
      ((await call({ action: 'staff_check', email: ADMIN }, db)).body as { admin?: boolean }).admin,
    ).toBe(true)
    expect(await call({ action: 'staff_check', email: 'someone@example.invalid' }, db)).toEqual({
      status: 200,
      body: { staff: false },
    })
  })

  it('enquiry_prefill: not_found for a non-staff email or an unknown enquiry; else the prefill', async () => {
    const { db } = fakeDb()
    const ask = (enquiry_id: string, staff_email: string) =>
      call({ action: 'enquiry_prefill', enquiry_id, staff_email }, db)
    expect(await ask(ENQUIRY, 'someone@example.invalid')).toEqual({
      status: 404,
      body: { error: 'not_found' },
    })
    expect(await ask('00000000-0000-4000-8000-00000000dead', STAFF)).toEqual({
      status: 404,
      body: { error: 'not_found' },
    })
    const ok = await ask(ENQUIRY, STAFF)
    expect(ok.status).toBe(200)
    expect(ok.body).toEqual({
      customer_name: 'Sample Person',
      where: '1 Test Street, Dublin 8',
      project_type: 'Kitchen',
      summary:
        'Kitchen layout: Changing it\nnewer_field: From a newer form\nRough budget: €20,000 to €40,000\nAccess: Side gate',
      phone: '087 000 0000',
      email: 'customer@example.invalid',
      quote_request_url: null,
    })
  })

  it('the summary is plain text and capped; the area stands in for a missing address', () => {
    const long = composePrefill({
      ...prefillRaw,
      site_address: null,
      access_notes: 'x'.repeat(5000),
    })
    expect(long.where).toBe('Dublin 8')
    expect(long.summary.length).toBe(SUMMARY_MAX)
    expect(long.summary.endsWith('…')).toBe(true)
  })

  it('estimate_event sent: accepted with the Get my quote link; a repeat changes nothing', async () => {
    const f = fakeDb()
    const first = await call(sent(1), f.db)
    expect(first).toEqual({
      status: 200,
      body: {
        accepted: true,
        duplicate: false,
        stale: false,
        quote_request_url: 'https://book.q3.example/#/estimate/tok/row-1',
      },
    })
    const again = await call(sent(1), f.db)
    expect(again.body).toMatchObject({ accepted: true, duplicate: true })
  })

  it('a revision (higher version) is accepted; an older one is stale', async () => {
    const f = fakeDb()
    await call(sent(2), f.db)
    expect(
      (await call(sent(3, { low_cents: 1100000, high_cents: 1300000 }), f.db)).body,
    ).toMatchObject({
      accepted: true,
      duplicate: false,
      stale: false,
    })
    expect((await call(sent(1), f.db)).body).toMatchObject({ accepted: true, stale: true })
  })

  it('viewed and withdrawn: accepted once sent, not_found before; no range needed', async () => {
    const f = fakeDb()
    const ev = (kind: string) => sent(1, { kind, low_cents: undefined, high_cents: undefined })
    expect((await call(ev('viewed'), f.db)).status).toBe(404)
    await call(sent(1), f.db)
    expect((await call(ev('viewed'), f.db)).body).toEqual({
      accepted: true,
      duplicate: false,
      stale: false,
    })
    expect((await call(ev('viewed'), f.db)).body).toMatchObject({ duplicate: true })
    expect((await call(ev('withdrawn'), f.db)).body).toEqual({
      accepted: true,
      duplicate: false,
      stale: false,
    })
  })

  it('estimate_event: not_found for a non-staff email or another enquiry; sent needs the range', async () => {
    const f = fakeDb()
    expect((await call(sent(1, { staff_email: 'someone@example.invalid' }), f.db)).status).toBe(404)
    expect(
      (await call(sent(1, { enquiry_id: '00000000-0000-4000-8000-00000000dead' }), f.db)).status,
    ).toBe(404)
    expect((await call(sent(1, { high_cents: undefined }), f.db)).status).toBe(400)
    expect((await call(sent(1, { estimate_id: 'bad id!' }), f.db)).status).toBe(400)
    const bad = fakeDb({ event: async () => ({ status: 'bad_range', estimateRowId: null }) })
    expect(await call(sent(1), bad.db)).toEqual({ status: 400, body: { error: 'bad_range' } })
  })
})
