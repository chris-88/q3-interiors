// Screens for the design document (chrisquinn.ie/projects/q3): full-page shots at 390px, device
// scale 2, encoded as WebP by the browser (no image tool needed), under about 350 KB each, with a
// <journey>.json manifest beside each journey's folder. Run by e2e/capture-public.spec.ts and
// e2e/capture-staff.spec.ts only when CAPTURE_DIR is set; fixture data and fake backends only.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'

export const CAPTURE_DIR = process.env.CAPTURE_DIR ?? ''
const MAX_BYTES = 350_000

/** The browser options for every capture: a phone at 390 x 844, two device pixels per CSS pixel. */
export const CAPTURE_USE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
}

type Screen = {
  id: string
  file: string
  title: string
  note: string
  width: number
  height: number
}

export class Journey {
  private screens: Screen[] = []
  private readonly meta: {
    id: string
    title: string
    description: string
    surface: 'booking site' | 'staff console'
    order: number
  }
  constructor(meta: Journey['meta']) {
    this.meta = meta
    mkdirSync(join(CAPTURE_DIR, meta.id), { recursive: true })
  }

  /** A full-page shot of what is on screen now, as NN-id.webp. */
  async shot(page: Page, id: string, title: string, note: string) {
    // Let fonts and transitions settle; the caret would blink into the image.
    // No field left selected or focus-ringed in the picture.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(250)
    const png = await page.screenshot({ fullPage: true, caret: 'hide', animations: 'disabled' })
    const encoder = await page.context().newPage()
    const out = await encoder.evaluate(
      async ({ b64, max }) => {
        const img = new Image()
        img.src = `data:image/png;base64,${b64}`
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        canvas.getContext('2d')?.drawImage(img, 0, 0)
        let quality = 0.9
        let url = canvas.toDataURL('image/webp', quality)
        while (url.length * 0.75 > max && quality > 0.3) {
          quality -= 0.1
          url = canvas.toDataURL('image/webp', quality)
        }
        return { url, width: img.naturalWidth, height: img.naturalHeight, quality }
      },
      { b64: png.toString('base64'), max: MAX_BYTES },
    )
    await encoder.close()
    const nn = String(this.screens.length + 1).padStart(2, '0')
    const file = `${nn}-${id}.webp`
    const bytes = Buffer.from(out.url.split(',')[1] ?? '', 'base64')
    writeFileSync(join(CAPTURE_DIR, this.meta.id, file), bytes)
    // CSS pixels (the file is twice this): what an <img width height> needs.
    this.screens.push({
      id,
      file: `${this.meta.id}/${file}`,
      title,
      note,
      width: Math.round(out.width / 2),
      height: Math.round(out.height / 2),
    })
  }

  write() {
    writeFileSync(
      join(CAPTURE_DIR, `${this.meta.id}.json`),
      `${JSON.stringify({ ...this.meta, screens: this.screens }, null, 2)}\n`,
    )
  }
}
