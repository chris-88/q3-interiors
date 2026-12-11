/*
 * The sales video on the booking confirmation (vault brief q3-qualifying-funnel-brief, "Sales
 * video 1, version 3: shown after booking"). One small config: while `approved` is false nothing
 * is drawn and nothing is fetched. When Chris approves the video, put the MP4 and its poster in
 * `public/video/` (served from book.q3interiors.ie itself) with its captions (WebVTT), set their
 * paths and size here, and set
 * `approved` to true. `showFor` says which appointments show it: `call` and/or `visit`.
 */

export type SalesVideo = {
  approved: boolean
  /** Paths on this site, e.g. `/video/how-we-work.mp4`. */
  src: string
  poster: string
  /** Captions (WebVTT) for what is said, on this site too; required with the video. */
  captions: string
  /** The video's own size: 4:5 (e.g. 1080 x 1350). */
  width: number
  height: number
  showFor: ('call' | 'visit')[]
  heading: string
}

export const SALES_VIDEO: SalesVideo = {
  approved: false,
  src: '/video/how-we-work.mp4',
  poster: '/video/how-we-work-poster.jpg',
  captions: '/video/how-we-work.en.vtt',
  width: 1080,
  height: 1350,
  showFor: ['call'],
  heading: 'Before we talk: how we work (2 minutes)',
}

/** The video to show for this appointment's mode, or null (not approved, or not for this type). */
export function salesVideoFor(mode: string, config: SalesVideo = SALES_VIDEO): SalesVideo | null {
  if (!config.approved) return null
  const kind = mode === 'phone' ? 'call' : mode === 'on_site' ? 'visit' : null
  return kind && config.showFor.includes(kind) ? config : null
}
