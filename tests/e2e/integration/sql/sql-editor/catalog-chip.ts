/** The editor footer's catalog chip (Get Tables, Get fields), its popover, its tooltip and the toasts a pull raises (SQL-12, OS-12). */

import { expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'

/** The chip in an editor footer. */
export function catalogChip(sheet: Locator): Locator {
  return sheet.getByTestId('catalog-chip')
}

/** The label the chip shows in its current state. */
export function catalogChipStatus(sheet: Locator): Locator {
  return catalogChip(sheet).getByTestId('catalog-chip-status')
}

/** The popover the loaded chip opens. */
export function catalogPopover(page: Page): Locator {
  return page.getByTestId('catalog-popover')
}

/** The rendered rows of the popover. */
export function catalogPopoverItems(page: Page): Locator {
  return catalogPopover(page).locator('[data-testid^="catalog-popover-item-"]')
}

/** The chip button whose accessible name is exactly `name`. */
export function chipButtonNamed(sheet: Locator, name: string): Locator {
  return catalogChip(sheet).getByRole('button', { name, exact: true })
}

/** The chip's start or retry button, found by its name alone, so a pull starts whatever ids the chip carries. */
export function startButton(sheet: Locator, words: { idle: string; retry: string }): Locator {
  const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return sheet.getByRole('button', { name: new RegExp(`^(${escape(words.idle)}|${escape(words.retry)})$`) })
}

/** The open tooltip's text. */
export function openTooltip(page: Page): Locator {
  return page.locator('[data-slot="tooltip-content"]:not([data-state="closed"]) [role="tooltip"]')
}

/** Hover the failed chip and answer its tooltip text, then move the pointer away. */
export async function failedChipTooltip(page: Page, sheet: Locator, name: string): Promise<string> {
  const button = chipButtonNamed(sheet, name)
  await button.hover()
  await expect(openTooltip(page)).toBeVisible({ timeout: 10_000 })
  const text = ((await openTooltip(page).first().textContent()) ?? '').trim()
  await page.mouse.move(4, 4)
  await expect(openTooltip(page)).toHaveCount(0, { timeout: 10_000 })
  return text
}

export interface ToastRecord {
  error: boolean
  title: string
  message: string
}

/** Record every toast raised from now on, with its title and message, even once it has faded. */
export async function recordToasts(page: Page): Promise<void> {
  await page.evaluate(() => {
    const store = window as unknown as {
      __toastLog: Array<{ error: boolean; title: string; message: string }>
      __toastObserver?: MutationObserver
    }
    store.__toastObserver?.disconnect()
    store.__toastLog = []
    const seen = new WeakSet<Element>(Array.from(document.querySelectorAll('[data-toast]')))
    const observer = new MutationObserver(() => {
      for (const toast of Array.from(document.querySelectorAll('[data-toast]'))) {
        if (seen.has(toast)) continue
        seen.add(toast)
        store.__toastLog.push({
          error: toast.classList.contains('toast-error'),
          title: toast.querySelector('.font-semibold')?.textContent ?? '',
          message: toast.querySelector('.text-sm.text-muted')?.textContent ?? '',
        })
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    store.__toastObserver = observer
  })
}

export async function toastLog(page: Page): Promise<ToastRecord[]> {
  return page.evaluate(() => (window as unknown as { __toastLog: ToastRecord[] }).__toastLog)
}

/** A pull failed: the chip is failed under its retry name, its tooltip is the reason, and one error toast carries it. */
export async function expectFailedPull(
  page: Page,
  sheet: Locator,
  words: { retry: string; toastTitle: string },
  reason: string,
  earlierToasts: readonly ToastRecord[] = [],
): Promise<void> {
  await expect(catalogChip(sheet)).toHaveAttribute('data-state', 'failed', { timeout: 60_000 })
  await expect(chipButtonNamed(sheet, words.retry), 'the failed text is the button accessible name').toHaveCount(1)
  // A label cut short puts itself whole above the reason.
  expect([reason, `${words.retry}${reason}`], 'the failed chip tooltip carries the reason').toContain(
    await failedChipTooltip(page, sheet, words.retry),
  )
  await expect
    .poll(() => toastLog(page), { message: 'one error toast carries the reason' })
    .toEqual([...earlierToasts, { error: true, title: words.toastTitle, message: reason }])
}

/** The SQL chip's words. */
export const SQL_CHIP = {
  idle: 'Get Tables',
  retry: 'Could not get tables. Try again',
  toastTitle: 'Could not get tables',
  stop: 'Stop getting tables',
  loaded: /^(Got \d+ tables?|Tables · \d+)$/,
} as const

/** The OpenSearch chip's words. */
export const OPENSEARCH_CHIP = {
  idle: 'Get fields',
  retry: 'Could not get fields. Try again',
  toastTitle: 'Could not get fields',
  stop: 'Stop getting fields',
  loaded: /^(Got \d+ fields?|Fields · \d+)$/,
} as const

/** The texts a pull gives when the SSH Blocks it needs have not run (REQ-3.4.1.6, REQ-3.4.1.15). */
export const RUN_BOTH_FIRST = 'Run SSH Session Open and SSH Tunnel Open first, then try again'
export const RUN_TUNNEL_FIRST = 'Run SSH Tunnel Open first, then try again'
export const RUN_SESSION_FIRST = 'Run SSH Session Open first, then try again'

/** The text a pull gives when the remote host's SSH server refuses port forwarding. */
export function forwardingRefused(sshHost: string, host: string, port: string | number): string {
  return `${sshHost} refused port forwarding, so WAVE cannot reach ${host}:${port} from it`
}
