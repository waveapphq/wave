/** The windows that ask before a run's results or files go: Reset, the last run's files, close and switch (REQ-5.2.1.23). */

import { expect, type Locator, type Page } from '@playwright/test'
import { BACKEND_URL, E2E_ENV_NAME } from './config'

export type ResetChoice = 'Run State' | 'Console Logs' | 'Variable Values' | 'Input Values' | 'Files'

export const resetWindow = (page: Page): Locator =>
  page.getByRole('alertdialog', { name: 'Reset Session?', exact: true })

export const resetChoice = (page: Page, choice: ResetChoice): Locator =>
  resetWindow(page).getByRole('checkbox', { name: new RegExp(`^${choice}`) })

export const filesWindow = (page: Page): Locator =>
  page.getByRole('alertdialog', { name: "Delete the Last Run's Files?", exact: true })

export const dontAskAgain = (win: Locator, entity: 'Test' | 'Function' = 'Test'): Locator =>
  win.getByRole('checkbox', { name: `Don't ask again until this ${entity} is closed`, exact: true })

export const fileCountText = (count: number): string => `${count} file${count === 1 ? '' : 's'}`

/** Paths of the files the open canvas's last run left. */
export async function sessionFiles(page: Page, baseUrl = BACKEND_URL): Promise<string[]> {
  const response = await page.request.get(`${baseUrl}/workbench/session/artifacts`)
  expect(response.ok(), `GET /workbench/session/artifacts: ${response.status()}`).toBeTruthy()
  return ((await response.json()).items as Array<{ path: string }>).map((item) => item.path).sort()
}

/** Check the artifact:// and testdata:// rows of the file, close and switch windows. */
export async function expectFileRows(win: Locator, count: number): Promise<void> {
  await expect(win.getByText('artifact://', { exact: true })).toBeVisible()
  await expect(win.getByText(`${fileCountText(count)} will be permanently deleted`, { exact: true })).toBeVisible()
  await expect(win.getByText('testdata://', { exact: true })).toBeVisible()
  await expect(win.getByText('Remains intact', { exact: true })).toBeVisible()
}

export async function expectNoFileRows(win: Locator): Promise<void> {
  await expect(win.getByText('artifact://', { exact: true })).toHaveCount(0)
  await expect(win.getByText('testdata://', { exact: true })).toHaveCount(0)
}

/** Set each named choice of the open Reset window. */
export async function setResetChoices(page: Page, choices: Partial<Record<ResetChoice, boolean>>): Promise<void> {
  for (const [name, on] of Object.entries(choices)) {
    const box = resetChoice(page, name as ResetChoice)
    await expect(box, name).toBeVisible()
    if ((await box.isChecked()) !== on) await box.click()
    await expect(box, name).toBeChecked({ checked: on })
  }
}

const RUN_REQUEST = /\/(workbench|functions\/[^/]+)\/run(\?.*)?$/

/** Click a control that starts a run, and answer the file window when that run deletes the last run's files. */
export async function startAnsweringFiles(page: Page, start: Locator, answer: 'Run' | 'Debug' = 'Run'): Promise<void> {
  const files = await sessionFiles(page).catch(() => [] as string[])
  if (files.length === 0) {
    await start.click()
    return
  }
  const win = filesWindow(page)
  const started = page.waitForRequest((request) => request.method() === 'POST' && RUN_REQUEST.test(request.url()))
  await start.click()
  // A run of one scope keeps the files and asks nothing.
  const asked = await Promise.race([
    win.waitFor({ state: 'visible' }).then(() => true),
    started.then(() => false),
  ])
  if (asked) await win.getByRole('button', { name: answer, exact: true }).click()
  await started
}

/** Click Run in the toolbar; see startAnsweringFiles. */
export async function clickRun(page: Page): Promise<void> {
  await startAnsweringFiles(page, page.getByTestId('run-button'))
}

/** Click Debug in the toolbar; see startAnsweringFiles. */
export async function clickDebug(page: Page): Promise<void> {
  await startAnsweringFiles(page, page.getByTestId('debug-button'), 'Debug')
}

/** Pick the E2E Environment in the open Run window of a list or detail page and press Run. */
export async function runInRunWindow(page: Page, environment = E2E_ENV_NAME): Promise<void> {
  const win = page.getByTestId('run-dialog-content')
  await expect(win).toBeVisible()
  await win.getByRole('searchbox', { name: 'Search environments' }).fill(environment)
  await win.getByRole('button', { name: environment, exact: true }).first().click()
  await win.getByRole('button', { name: 'Run', exact: true }).click()
}
