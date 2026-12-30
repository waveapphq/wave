/** The console's header, Display Options, rows, right-click menu, copy and downloads, on the Workbench, history and Execution page (REQ-3.4.2.7, REQ-3.7.2.6). */

import fs from 'node:fs'
import { expect, type Download, type Locator, type Page } from '@playwright/test'
import { ensureConsoleOpen, showSelect } from './log-reader'

export { ensureConsoleOpen, showSelect }

export const consoleHeader = (page: Page): Locator => page.getByTestId('console-panel-header').first()

const headerButton = (page: Page, name: string): Locator =>
  consoleHeader(page).getByRole('button', { name, exact: true })

export const copyLogsButton = (page: Page): Locator => headerButton(page, 'Copy logs')
export const downloadLogsButton = (page: Page): Locator => headerButton(page, 'Download logs')
export const clearConsoleButton = (page: Page): Locator => headerButton(page, 'Clear console')
export const errorBadge = (page: Page): Locator => consoleHeader(page).getByTestId('error-badge')

/** The levels the Show list offers, in order; the list is closed again. */
export async function showLevels(page: Page): Promise<string[]> {
  await showSelect(page).click()
  const options = page.getByRole('listbox').getByRole('option')
  await expect(options.first()).toBeVisible()
  const levels = (await options.allInnerTexts()).map((text) => text.trim())
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox')).toHaveCount(0)
  return levels
}

/** Filter the console to `level` and higher. */
export async function setShow(page: Page, level: string): Promise<void> {
  await showSelect(page).click()
  await page.getByRole('option', { name: level, exact: true }).click()
  await expect(showSelect(page)).toHaveText(level)
}

// Display Options

export type DisplayOption = 'Timestamps' | 'Level' | 'Source' | 'System Logs'
export const DISPLAY_OPTIONS: readonly DisplayOption[] = ['Timestamps', 'Level', 'Source', 'System Logs']

export const displayOptionsMenu = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Display Options', exact: true })

export const displaySwitch = (page: Page, option: DisplayOption): Locator =>
  displayOptionsMenu(page).getByRole('switch', { name: option, exact: true })

export async function openDisplayOptions(page: Page): Promise<Locator> {
  await headerButton(page, 'Console settings').click()
  const menu = displayOptionsMenu(page)
  await expect(menu).toBeVisible()
  return menu
}

export async function closeDisplayOptions(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(displayOptionsMenu(page)).toHaveCount(0)
}

export async function setDisplayOption(page: Page, option: DisplayOption, on: boolean): Promise<void> {
  await openDisplayOptions(page)
  const toggle = displaySwitch(page, option)
  if ((await toggle.isChecked()) !== on) await toggle.click()
  await expect(toggle).toBeChecked({ checked: on })
  await closeDisplayOptions(page)
}

/** Check the switches and the text size of the console on screen. */
export async function expectDisplayOptions(
  page: Page,
  expected: Partial<Record<DisplayOption, boolean>> & { textSize?: number },
): Promise<void> {
  const { textSize, ...options } = expected
  const menu = await openDisplayOptions(page)
  for (const [option, on] of Object.entries(options)) {
    await expect(displaySwitch(page, option as DisplayOption), option).toBeChecked({ checked: on })
  }
  if (textSize !== undefined) await expect(menu.getByText(String(textSize), { exact: true })).toBeVisible()
  await closeDisplayOptions(page)
}

// Rows, selection and the right-click menu

export const logRegion = (page: Page): Locator => page.locator('[role="log"]').first()

/** Every console row on screen. */
export const consoleRows = (page: Page): Locator =>
  logRegion(page).locator('[data-testid^="log-entry-"][data-copy-text]')

/** The row whose message holds or matches `text`. */
export const consoleRow = (page: Page, text: string | RegExp): Locator =>
  consoleRows(page).filter({ has: page.getByTestId('log-entry-message').filter({ hasText: text }) })

export const rowMessage = (row: Locator): Locator => row.getByTestId('log-entry-message')

/** A row as Copy Row gives it. */
export async function rowText(row: Locator): Promise<string> {
  return (await row.getAttribute('data-copy-text')) ?? ''
}

/** The page point before one character of a row's message. */
async function charPoint(row: Locator, index: number): Promise<{ x: number; y: number }> {
  return rowMessage(row).evaluate((el, at) => {
    const node = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode() as Text
    const range = document.createRange()
    range.setStart(node, at)
    range.setEnd(node, at)
    const box = range.getBoundingClientRect()
    return { x: box.left, y: box.top + box.height / 2 }
  }, index)
}

/** Select with the mouse from one character of a row's message to one of the same or another row; returns the page's selected text. */
export async function selectText(
  page: Page,
  from: { row: Locator; at: number },
  to: { row: Locator; at: number },
): Promise<string> {
  // A closing menu still blocks the pointer.
  await expect(page.getByRole('menu')).toHaveCount(0)
  // A press on selected text drags that text instead of starting a new selection.
  await clearSelection(page)
  const start = await charPoint(from.row, from.at)
  const end = await charPoint(to.row, to.at)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 5 })
  await page.mouse.move(end.x, end.y, { steps: 5 })
  await page.mouse.up()
  return selectedText(page)
}

export const selectedText = (page: Page): Promise<string> =>
  page.evaluate(() => window.getSelection()?.toString() ?? '')

export async function clearSelection(page: Page): Promise<void> {
  await page.evaluate(() => window.getSelection()?.removeAllRanges())
}

/** A place on the selected text of a row's message, from the message's corner; null when none of it is selected. */
async function selectedPlace(row: Locator): Promise<{ x: number; y: number } | null> {
  return rowMessage(row).evaluate((el) => {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed) return null
    const range = selection.getRangeAt(0).cloneRange()
    if (!range.intersectsNode(el)) return null
    if (!el.contains(range.startContainer)) range.setStart(el, 0)
    if (!el.contains(range.endContainer)) range.setEnd(el, el.childNodes.length)
    const box = range.getClientRects()[0]
    if (!box || box.width === 0) return null
    const corner = el.getBoundingClientRect()
    return { x: box.left + box.width / 2 - corner.left, y: box.top + box.height / 2 - corner.top }
  })
}

/** Right-click a row's message, on its selected text when it has some, and return the menu. */
export async function openRowMenu(page: Page, row: Locator): Promise<Locator> {
  await rowMessage(row).click({ button: 'right', position: (await selectedPlace(row)) ?? { x: 12, y: 6 } })
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

export const menuItem = (menu: Locator, name: string): Locator => menu.getByRole('menuitem', { name, exact: true })

/** Check the menu's items in order, each with its icon, and whether Copy Selection is offered. */
export async function expectRowMenu(menu: Locator, items: readonly string[], selectionEnabled: boolean): Promise<void> {
  await expect(menu.getByRole('menuitem')).toHaveText([...items])
  for (const item of items) await expect(menuItem(menu, item).locator('svg'), `${item} has an icon`).toHaveCount(1)
  if (selectionEnabled) await expect(menuItem(menu, 'Copy Selection')).toBeEnabled()
  else await expect(menuItem(menu, 'Copy Selection')).toBeDisabled()
}

// Clipboard and downloads

export async function allowClipboard(page: Page): Promise<void> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
}

export const clipboardText = (page: Page): Promise<string> => page.evaluate(() => navigator.clipboard.readText())

export async function emptyClipboard(page: Page): Promise<void> {
  await page.evaluate(() => navigator.clipboard.writeText(''))
}

export interface LogDownload {
  name: string
  lines: string[]
  text: string
}

/** The file name and lines of a log download. */
export async function readLogDownload(download: Download): Promise<LogDownload> {
  const text = fs.readFileSync(await download.path(), 'utf-8')
  return { name: download.suggestedFilename(), text, lines: text.replace(/\n$/, '').split('\n') }
}

/** Run `action` and read the log file it downloads. */
export async function downloadThrough(page: Page, action: () => Promise<void>): Promise<LogDownload> {
  const started = page.waitForEvent('download')
  await action()
  return readLogDownload(await started)
}

/** The menu Download logs opens while something is filtered. */
export async function openDownloadMenu(page: Page): Promise<Locator> {
  await downloadLogsButton(page).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}

/** A count as the console words it: thousands separated, one line in the singular. */
export const linesText = (count: number): string => `${count.toLocaleString('en-US')} line${count === 1 ? '' : 's'}`

/** The Download All and Download Visible items name these counts. */
export async function expectDownloadCounts(menu: Locator, all: number, visible: number): Promise<void> {
  const items = menu.getByRole('menuitem')
  await expect(items).toHaveCount(2)
  await expect(items.nth(0)).toContainText('Download All')
  await expect(items.nth(0).getByText(linesText(all), { exact: true })).toBeVisible()
  await expect(items.nth(1)).toContainText('Download Visible')
  await expect(items.nth(1).getByText(linesText(visible), { exact: true })).toBeVisible()
}
