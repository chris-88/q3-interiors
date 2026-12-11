import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { CustomerBooking } from '@/api/booking'
import { SALES_VIDEO, salesVideoFor, type SalesVideo } from '@/lib/sales-video'
import { BookingConfirmed } from './booking-outcome'

vi.mock('@/lib/supabase', () => ({
  supabase: { rpc: vi.fn(async () => ({ data: null, error: null })) },
}))

const call: CustomerBooking = {
  id: 'b1',
  state: 'confirmed',
  type: { id: 'phone_consultation', label: 'Phone call', mode: 'phone', durationMinutes: 20 },
  start: '2027-01-12T10:00:00Z',
  end: '2027-01-12T10:20:00Z',
  timezone: 'Europe/Dublin',
  staffFirstName: 'Chris',
  phone: '087 123 4567',
  address: null,
  whatToPrepare: 'Rough sizes and a few photos.',
  canChange: true,
  businessPhone: null,
}
const visit: CustomerBooking = {
  ...call,
  type: { id: 'site_visit', label: 'Site visit', mode: 'on_site', durationMinutes: 60 },
  address: '12 Example Road, Dublin 8',
}

// A test fixture, never a real file.
const approved: SalesVideo = {
  approved: true,
  src: '/video/test-fixture.mp4',
  poster: '/video/test-fixture.jpg',
  captions: '/video/test-fixture.en.vtt',
  width: 1080,
  height: 1350,
  showFor: ['call'],
  heading: 'Before we talk: how we work (2 minutes)',
}

function show(booking: CustomerBooking, video?: SalesVideo) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <BookingConfirmed booking={booking} reference="Q3-ABC234" video={video} />
    </QueryClientProvider>,
  )
}

describe('the sales video on the confirmation', () => {
  it('ships off: no block and no video element, so nothing is fetched', () => {
    expect(SALES_VIDEO.approved).toBe(false)
    expect(salesVideoFor('phone')).toBeNull()
    const { container } = show(call)
    expect(container.querySelector('video')).toBeNull()
    expect(screen.queryByRole('heading', { name: /how we work/ })).toBeNull()
  })

  it('when approved: shown for a call, under the confirmation details', () => {
    const { container } = show(call, approved)
    const heading = screen.getByRole('heading', { level: 2, name: approved.heading })
    const video = container.querySelector('video')!
    expect(video.getAttribute('src')).toBe('/video/test-fixture.mp4')
    expect(video.getAttribute('poster')).toBe('/video/test-fixture.jpg')
    expect(video.hasAttribute('controls')).toBe(true)
    expect(video.hasAttribute('playsinline')).toBe(true)
    expect(video.getAttribute('preload')).toBe('none')
    expect(video.hasAttribute('autoplay')).toBe(false)
    expect(video.getAttribute('width')).toBe('1080')
    expect(video.getAttribute('height')).toBe('1350')
    expect(video.querySelector('track[kind="captions"]')?.getAttribute('src')).toBe(
      '/video/test-fixture.en.vtt',
    )
    // The heading, the date and time, what happens and the reference all come before it.
    const order = (a: Node, b: Node) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING
    const booked = screen.getByRole('heading', { level: 1 })
    const happens = screen.getByText('Chris will ring you on 087 123 4567.')
    const reference = screen.getByText('Q3-ABC234')
    for (const before of [booked, happens, reference]) expect(order(before, heading)).toBeTruthy()
  })

  it('when approved for calls only: nothing for a site visit', () => {
    const { container } = show(visit, approved)
    expect(container.querySelector('video')).toBeNull()
    expect(salesVideoFor('on_site', { ...approved, showFor: ['call', 'visit'] })).not.toBeNull()
    expect(salesVideoFor('video_call', { ...approved, showFor: ['call', 'visit'] })).toBeNull()
  })
})
