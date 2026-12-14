/** Reads and moves of the toast pile (REQ-5.2.1.19): the open toasts, the stack the pointer opens, and the X of one toast. */

import { expect, type Locator, type Page } from './playwright-fixtures'

export type ToastKind = 'error' | 'warning' | 'success' | 'info'

export interface ToastCard {
  kind: ToastKind
  text: string
  top: number
  bottom: number
  left: number
  right: number
  /** The X shows: neither it nor anything around it is transparent or hidden. */
  closeShows: boolean
}

/** Every open toast; one that fades out no longer counts. */
export const openToasts = (page: Page): Locator => page.locator('[data-toast]')

/** The open toasts that hold this text. */
export const toastWith = (page: Page, text: string): Locator => openToasts(page).filter({ hasText: text })

/** The open toasts of one kind. */
export const toastsOfKind = (page: Page, kind: ToastKind): Locator =>
  openToasts(page).filter({ has: page.locator(`[data-toast-icon="${kind}"]`) })

/** The X of one toast. */
export const closeButton = (toast: Locator): Locator =>
  toast.getByRole('button', { name: 'Dismiss notification', exact: true })

/** Where every open toast stands, from the top of the screen down. */
export async function readToasts(page: Page): Promise<ToastCard[]> {
  const cards = await openToasts(page).evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect()
      const close = el.querySelector('[aria-label="Dismiss notification"]')
      let shows = close !== null && getComputedStyle(close).visibility === 'visible'
      for (let at: Element | null = close; at; at = at.parentElement) {
        if (Number(getComputedStyle(at).opacity) < 1) shows = false
      }
      return {
        kind: el.querySelector('[data-toast-icon]')?.getAttribute('data-toast-icon') ?? '',
        text: (el as HTMLElement).innerText,
        top: box.top,
        bottom: box.bottom,
        left: box.left,
        right: box.right,
        closeShows: shows,
      }
    }),
  )
  return (cards as ToastCard[]).sort((a, b) => a.top - b.top)
}

/** Move the pointer onto the toasts, which opens a pile of several into the stack. */
export async function pointAtToasts(page: Page): Promise<void> {
  const box = await openToasts(page).first().boundingBox()
  expect(box, 'a toast is on the screen').toBeTruthy()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2, { steps: 3 })
}

/** Move the pointer away from the toasts, which closes the stack. */
export async function pointAwayFromToasts(page: Page): Promise<void> {
  await page.mouse.move(5, 5)
}

/** Close one toast with its X; several toasts lie in a pile, which the pointer opens first. */
export async function dismissToast(page: Page, toast: Locator): Promise<void> {
  if ((await openToasts(page).count()) > 1) await pointAtToasts(page)
  await closeButton(toast).click()
  await expect(toast, 'the X closes the toast').toHaveCount(0)
}
