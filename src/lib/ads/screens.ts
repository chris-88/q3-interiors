// What the staff Ads screens show and in what order: the filter chips, grouping by set, walking
// the filtered list from an ad page, and the preview choices for an ad. Pure, so it is tested
// without a browser.
import { exportFilename, formatDuration, PLACEMENTS, type AdSize } from './spec'

export const AD_FILTERS = [
  ['live', 'Live'],
  ['review', 'To review'],
  ['approved', 'Approved'],
  ['archived', 'Archived'],
] as const

export type AdFilter = (typeof AD_FILTERS)[number][0]

/**
 * The filter in a list or ad page address (?show=...): "Live" (every ad not archived) when absent
 * or unknown, so the default view shows each campaign's ads (UX review 3; the old "all" is Live).
 */
export function readAdFilter(search: string): AdFilter {
  const value = new URLSearchParams(search).get('show')
  return AD_FILTERS.some(([key]) => key === value) ? (value as AdFilter) : 'live'
}

/** The list address for a filter: Live is the bare `/ads`. */
export const adListPath = (filter: AdFilter) => (filter === 'live' ? '/ads' : `/ads?show=${filter}`)

/**
 * Live is everything not archived. "To review" is everything not approved and not archived: new,
 * changes requested, and any status a newer release adds (so nothing silently disappears).
 */
export function matchesAdFilter(status: string, filter: AdFilter): boolean {
  if (filter === 'live') return status !== 'archived'
  if (filter === 'approved') return status === 'approved'
  if (filter === 'archived') return status === 'archived'
  return status !== 'approved' && status !== 'archived'
}

export type Groupable = {
  id: string
  created_at: string
  set_name: string | null
  set_position: number | null
}

export const NO_SET = 'Other ads'

/**
 * Ads grouped by set: the set with the newest ad first; within a set by position (ads without
 * one after, newest first). Ads with no set gather under "Other ads".
 */
export function groupAds<T extends Groupable>(ads: T[]): { set: string; ads: T[] }[] {
  const groups = new Map<string, T[]>()
  for (const ad of ads) {
    const key = ad.set_name?.trim() || NO_SET
    groups.set(key, [...(groups.get(key) ?? []), ad])
  }
  const newest = (list: T[]) => list.reduce((m, a) => (a.created_at > m ? a.created_at : m), '')
  return [...groups.entries()]
    .map(([set, list]) => ({
      set,
      ads: [...list].sort((a, b) => {
        const pa = a.set_position ?? Number.POSITIVE_INFINITY
        const pb = b.set_position ?? Number.POSITIVE_INFINITY
        return pa !== pb ? pa - pb : b.created_at.localeCompare(a.created_at)
      }),
    }))
    .sort((a, b) => newest(b.ads).localeCompare(newest(a.ads)))
}

/** The ids in the order the list shows them for a filter. */
export function adOrder<T extends Groupable & { status: string }>(
  ads: T[],
  filter: AdFilter,
): string[] {
  return groupAds(ads.filter((a) => matchesAdFilter(a.status, filter))).flatMap((g) =>
    g.ads.map((a) => a.id),
  )
}

export { neighbours } from '../walk'

/**
 * A version counts as approved when it carries an approval, or when it is the current version of
 * an ad whose status is approved (approval carried over in the database). Approve is never offered
 * on an approved version.
 */
export function versionApproved(
  version: { approved_at: string | null },
  adStatus: string,
  isCurrent: boolean,
): boolean {
  return version.approved_at !== null || (isCurrent && adStatus === 'approved')
}

/** Whether this person may approve this version now (admins, the current one, not archived). */
export function canApproveVersion(input: {
  role: string
  isCurrent: boolean
  adStatus: string
  approvedAt: string | null
}): boolean {
  return (
    input.role === 'admin' &&
    input.isCurrent &&
    input.adStatus !== 'archived' &&
    !versionApproved({ approved_at: input.approvedAt }, input.adStatus, input.isCurrent)
  )
}

export type PreviewVariant = {
  size: AdSize
  width: number
  height: number
  html_path: string
  export_path: string
  export_type: string
  duration_ms: number | null
  poster_path: string | null
  /** Video only: "loop" (default) or "once" (plays through once and holds its last frame). */
  playback?: string | null
  /** Video only: the MP4 carries a recorded voice. */
  has_audio?: boolean | null
}

export type PreviewOption = {
  key: 'reel' | 'feed' | 'still' | 'feed-image' | 'stories-image'
  label: string
  /** What the preview shows: the MP4, an image file, or the ad's HTML in the sandboxed frame. */
  kind: 'video' | 'image' | 'frame'
  /** The file to show (video or image), or the HTML for the frame. */
  path: string
  poster: string | null
  width: number
  height: number
  caption: string
  download: { label: string; path: string; filename: string }
  /** Still only: the 9:16 still as a secondary download. */
  extra: { label: string; path: string; filename: string } | null
  /** A video that plays once (a sales video): no loop, and a position bar to move through it. */
  once: boolean
  /** A video with a recorded voice: played with sound and the browser's own controls. */
  sound: boolean
}

const size = (w: number, h: number) => `${w} × ${h}`

/**
 * The preview choices for one version. With video: Reel (9:16, the default), Feed (4:5) and
 * Still (the last frame). Without (ads published as images): Feed and Stories, previewed through
 * the sandboxed frame as before.
 */
export function previewOptions(
  variants: PreviewVariant[],
  adName: string,
  version: number,
): PreviewOption[] {
  const find = (s: AdSize) => variants.find((v) => v.size === s)
  const portrait = find('portrait')
  const vertical = find('vertical')
  const isVideo = (v: PreviewVariant | undefined): boolean => v?.export_type === 'video'
  const once = (v: PreviewVariant) => v.playback === 'once'
  const length = (v: PreviewVariant) =>
    !v.duration_ms
      ? ''
      : once(v)
        ? ` · ${formatDuration(v.duration_ms)}, plays once${v.has_audio ? ', with sound' : ''}`
        : ` · ${Math.round(v.duration_ms / 100) / 10} s`
  const options: PreviewOption[] = []
  if (isVideo(portrait) || isVideo(vertical)) {
    if (vertical && isVideo(vertical))
      options.push({
        key: 'reel',
        label: 'Reel',
        kind: 'video',
        path: vertical.export_path,
        poster: vertical.poster_path,
        width: vertical.width,
        height: vertical.height,
        caption: size(vertical.width, vertical.height) + length(vertical),
        once: once(vertical),
        sound: once(vertical) && vertical.has_audio === true,
        download: {
          label: 'Download reel video',
          path: vertical.export_path,
          filename: exportFilename(adName, version, PLACEMENTS.vertical, 'mp4'),
        },
        extra: null,
      })
    if (portrait && isVideo(portrait))
      options.push({
        key: 'feed',
        label: 'Feed',
        kind: 'video',
        path: portrait.export_path,
        poster: portrait.poster_path,
        width: portrait.width,
        height: portrait.height,
        caption: size(portrait.width, portrait.height) + length(portrait),
        once: once(portrait),
        sound: once(portrait) && portrait.has_audio === true,
        download: {
          label: 'Download feed video',
          path: portrait.export_path,
          filename: exportFilename(adName, version, PLACEMENTS.portrait, 'mp4'),
        },
        extra: null,
      })
    const stillFrom = portrait && isVideo(portrait) && portrait.poster_path ? portrait : vertical
    if (stillFrom?.poster_path) {
      const other =
        stillFrom === portrait && vertical?.poster_path && isVideo(vertical) ? vertical : null
      options.push({
        key: 'still',
        label: 'Still',
        kind: 'image',
        path: stillFrom.poster_path,
        poster: null,
        width: stillFrom.width,
        height: stillFrom.height,
        caption: size(stillFrom.width, stillFrom.height),
        download: {
          label: 'Download still',
          path: stillFrom.poster_path,
          filename: exportFilename(adName, version, PLACEMENTS[stillFrom.size]).replace(
            /\.png$/,
            '-still.png',
          ),
        },
        extra: other?.poster_path
          ? {
              label: 'Download the 9:16 still',
              path: other.poster_path,
              filename: exportFilename(adName, version, PLACEMENTS.vertical).replace(
                /\.png$/,
                '-still.png',
              ),
            }
          : null,
        once: false,
        sound: false,
      })
    }
    return options
  }
  for (const [v, key, label, what] of [
    [portrait, 'feed-image', 'Feed', 'feed'],
    [vertical, 'stories-image', 'Stories', 'stories'],
  ] as const) {
    if (!v) continue
    options.push({
      key,
      label,
      kind: 'frame',
      path: v.html_path,
      poster: null,
      width: v.width,
      height: v.height,
      caption: size(v.width, v.height),
      download: {
        label: `Download ${what} image`,
        path: v.export_path,
        filename: exportFilename(adName, version, PLACEMENTS[v.size]),
      },
      extra: null,
      once: false,
      sound: false,
    })
  }
  return options
}

/** The image the list shows for an ad: its feed poster, else its feed image. */
export function thumbnailPath(
  variants: {
    size: string
    export_type: string
    export_path: string
    poster_path: string | null
  }[],
): string | null {
  const portrait = variants.find((v) => v.size === 'portrait') ?? variants[0]
  if (!portrait) return null
  if (portrait.poster_path) return portrait.poster_path
  return portrait.export_type === 'image' ? portrait.export_path : null
}
