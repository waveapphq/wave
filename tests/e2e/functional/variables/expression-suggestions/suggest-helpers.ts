/** The expression suggestion list as a person types: open or not, its sections, its labels. */

import fs from 'fs'
import path from 'path'
import { randomUUID } from 'node:crypto'
import { expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { validateTest } from '../../../helpers/fn-seed'
import { holdsFor } from '../../../helpers/workbench'

/** The one Log of `fixture.json`; its message is an expression. */
export const LOG_ID = '803c63f2-c8d6-4a8e-8476-23ab6c827249'

/** The list is parented on the body, not in the editor. */
export const LIST = '.cm-tooltip-autocomplete:visible'

// The list opens about 100 ms after the last keystroke; this covers it with room.
const NO_LIST_HOLD_MS = 1_500

// Per-key delay, so each keystroke is its own input the way a person types.
const KEY_DELAY_MS = 60

export function loadFixture(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture.json'), 'utf-8')) as Record<string, unknown>
}

/** Save `fixture.json` under a unique name through `POST /tests` and check it validates with zero errors. */
export async function seedFixture(request: APIRequestContext, what: string): Promise<string> {
  const fixture = loadFixture()
  const resp = await request.post(`${BACKEND_URL}/tests`, {
    data: { ...fixture, name: `${String(fixture.name)} ${what} ${Date.now()}-${randomUUID().slice(0, 6)}` },
  })
  const body = await resp.json().catch(() => null)
  expect(resp.ok(), `POST /tests failed: ${resp.status()} - ${JSON.stringify(body)}`).toBeTruthy()
  const testId = String(body.data.id)
  const validation = await validateTest(request, testId)
  expect(validation.status, `validate answered ${validation.status}`).toBe(200)
  expect(validation.errors, `the fixture validates clean: ${JSON.stringify(validation.errors)}`).toEqual([])
  return testId
}

/** Delete a Test a spec made, with the Workbench session that may hold it. */
export async function deleteSeeded(request: APIRequestContext, testId: string): Promise<void> {
  await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
}

export const suggestionList = (page: Page): Locator => page.locator(LIST)

/** The Log message expression editor of an open Block window. */
export const messageEditor = (sheet: Locator): Locator => sheet.locator('[data-testid="param-input-message"] .cm-content')

/** Empty the editor, then type `text` key by key. */
export async function retype(page: Page, editor: Locator, text: string): Promise<void> {
  await closeList(page)
  await editor.click()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Delete')
  await closeList(page)
  await page.keyboard.type(text, { delay: KEY_DELAY_MS })
}

/** Type `text` key by key at the cursor. */
export async function typeKeys(page: Page, text: string): Promise<void> {
  await page.keyboard.type(text, { delay: KEY_DELAY_MS })
}

/** No list opens, and none shows for the time a list takes to open. */
export async function expectNoList(page: Page, what: string): Promise<void> {
  await holdsFor(page, NO_LIST_HOLD_MS, async () => {
    await expect(suggestionList(page), `${what}: no suggestion list`).toHaveCount(0)
  })
}

/** One list is open. */
export async function expectList(page: Page, what: string): Promise<void> {
  await expect(suggestionList(page), `${what}: the suggestion list opens`).toHaveCount(1, { timeout: 5_000 })
}

/** Escape closes an open list; with no list open nothing is pressed, so no window behind it closes. */
export async function closeList(page: Page): Promise<void> {
  if ((await suggestionList(page).count()) === 0) return
  await page.keyboard.press('Escape')
  await expect(suggestionList(page)).toHaveCount(0)
}

/** The section headers of the open list, top to bottom. */
export function listSections(page: Page): Promise<string[]> {
  return suggestionList(page).locator('.cm-completionSection').allTextContents()
}

/** The labels of the open list, top to bottom. */
export function listLabels(page: Page): Promise<string[]> {
  return suggestionList(page).locator('.cm-completionLabel').allTextContents()
}

/** The detail an open list shows beside `label`. */
export function listDetail(page: Page, label: string): Locator {
  return suggestionList(page)
    .getByRole('option')
    .filter({ has: page.locator('.cm-completionLabel', { hasText: new RegExp(`^${label}$`) }) })
    .locator('.cm-completionDetail')
}
