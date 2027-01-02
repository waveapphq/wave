/** Opens the Environment window the way a person does, from the Workbench and from the lists, and reads its one list. */

import { expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { pollFor } from '../../../helpers/poll'
import { executionsOf, waitForRunEnd } from '../../../helpers/tracked-run'
import { openEnvironmentWindow } from '../../../helpers/workbench'

export const MANAGE = 'Manage Environments'

/** What an Environment window lists, from top to bottom. */
export interface EnvironmentList {
  /** The plain-text labels that show. */
  labels: string[]
  /** The rows above the first label: the chosen Environment, or every row of a list with no labels. */
  top: string[]
  recent: string[]
  others: string[]
  /** The rows drawn as the choice. */
  filled: string[]
}

/** Every row of the window's list, from top to bottom. */
export const allRows = (list: EnvironmentList): string[] => [...list.top, ...list.recent, ...list.others]

/** The search box of the window's Environment list. */
export const environmentSearch = (win: Locator): Locator =>
  win.getByRole('searchbox', { name: 'Search environments' })

/** One row of the window's list, by the Environment's exact name. */
export const environmentRow = (win: Locator, name: string): Locator =>
  win.getByRole('button', { name, exact: true })

/** Read the window's list as a person sees it: labels, rows under each, and the filled row. */
export async function readEnvironmentList(win: Locator): Promise<EnvironmentList> {
  return win.evaluate((root, notRows) => {
    const list = { labels: [] as string[], top: [] as string[], recent: [] as string[], others: [] as string[], filled: [] as string[] }
    let group = list.top
    for (const el of root.querySelectorAll('*')) {
      const text = (el.textContent ?? '').trim()
      if (el.tagName === 'BUTTON') {
        if (text === '' || notRows.includes(text)) continue
        group.push(text)
        if (el.getAttribute('aria-current') === 'true') list.filled.push(text)
      } else if (el.childElementCount === 0 && !el.closest('button') && (text === 'Recent' || text === 'Others')) {
        list.labels.push(text)
        group = text === 'Recent' ? list.recent : list.others
      }
    }
    return list
  }, [MANAGE, 'Cancel', 'Run', 'Debug'])
}

/** Open the window from the toolbar button, read its list, and close it with the X. */
export async function readWorkbenchList(page: Page): Promise<EnvironmentList> {
  const win = await openEnvironmentWindow(page)
  const list = await readEnvironmentList(win)
  await win.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(win).toBeHidden()
  return list
}

/** Click a row in a window that starts something: the click only picks. */
export async function pickEnvironmentRow(win: Locator, name: string): Promise<void> {
  const row = environmentRow(win, name)
  await row.click()
  await expect(row, `${name} is the picked Environment`).toHaveAttribute('aria-current', 'true')
  await expect(win, 'the window stays open').toBeVisible()
}

/** Pick an Environment in a Run dialog, press Run and wait until the run it starts has passed. */
export async function runFromDialog(
  request: APIRequestContext,
  dialog: Locator,
  environment: string,
  entityId: string,
): Promise<void> {
  const before = (await executionsOf(request, entityId)).map((run) => String(run.id))
  await pickEnvironmentRow(dialog, environment)
  await dialog.getByTestId('run-dialog-run').click()
  const started = await pollFor(
    async () => (await executionsOf(request, entityId)).map((run) => String(run.id)).find((id) => !before.includes(id)),
    { timeout: 15_000, intervals: [250], message: `Run with ${environment} starts a run` },
  )
  expect(await waitForRunEnd(request, started), `the run with ${environment} passes`).toBe('passed')
}

/** Press a button that starts a Workbench run, Run or Debug, and wait until that run has passed. */
export async function runInWorkbench(page: Page, button: Locator): Promise<void> {
  const answer = page.waitForResponse(
    (resp) => resp.request().method() === 'POST' && new URL(resp.url()).pathname.endsWith('/workbench/run'),
  )
  await button.click()
  const started = await answer
  expect(started.ok(), `the start is accepted: ${started.status()}`).toBeTruthy()
  await expect
    .poll(async () => ((await (await page.request.get(`${BACKEND_URL}/workbench/session`)).json()).data ?? {}).status, {
      timeout: 30_000,
      message: 'the Workbench run passes',
    })
    .toBe('passed')
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'passed', { timeout: 15_000 })
}

/** Create an Environment and return its id. */
export async function seedEnvironment(request: APIRequestContext, name: string): Promise<string> {
  const resp = await request.post(`${BACKEND_URL}/environments/`, { data: { name, description: '' } })
  expect(resp.ok(), `POST /environments failed: ${resp.status()} ${await resp.text()}`).toBeTruthy()
  return String((await resp.json()).data.id)
}

/** Open the Workbench on a Test, with no Environment picked yet and no session left by an earlier spec. */
export async function openWorkbenchOn(page: Page, testId: string): Promise<void> {
  await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await page.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(page)
}

/** The Run dialog of one row of the Tests, Suites or Regressions list, open. */
export async function openListRunDialog(
  page: Page,
  list: 'tests' | 'suites' | 'regressions',
  entityId: string,
  name: string,
): Promise<Locator> {
  const rowTestId = { tests: 'test-row', suites: 'suite-row', regressions: 'regression-row' }[list]
  const runTestId = list === 'tests' ? 'action-run' : 'row-action-run'
  await page.goto(`/${list}?search=${encodeURIComponent(name)}`)
  const row = page.locator(`[data-testid="${rowTestId}"][data-row-id="${entityId}"]`)
  await expect(row, `the ${list} list shows ${name}`).toBeVisible({ timeout: 15_000 })
  await row.getByTestId(runTestId).click()
  const dialog = page.getByTestId('run-dialog-content')
  await expect(dialog).toBeVisible()
  return dialog
}

/** The re-run dialog of one Executions row, open. */
export async function openExecutionRerunDialog(page: Page, executionId: string, name: string): Promise<Locator> {
  await page.goto(`/executions?search=${encodeURIComponent(name)}`)
  const row = page.locator(`[data-testid="execution-row"][data-row-id="${executionId}"]`)
  await expect(row, 'the Executions list shows the seeded run').toBeVisible({ timeout: 15_000 })
  await row.getByTestId('row-action-rerun').click()
  const dialog = page.getByTestId('run-dialog-content')
  await expect(dialog).toBeVisible()
  return dialog
}

/** Expect Manage Environments in view below the scrolling list, whatever the list is scrolled to. */
export async function expectManageInView(win: Locator, what: string): Promise<Locator> {
  const manage = win.getByRole('button', { name: MANAGE, exact: true })
  await expect(manage, `${what} shows ${MANAGE}`).toBeInViewport({ ratio: 1 })
  const list = win.getByTestId('environments-scroll-area')
  const bottomOf = async (target: Locator) => {
    const box = await target.boundingBox()
    expect(box, `${what}: the part has a box`).toBeTruthy()
    return box!.y + box!.height
  }
  const top = (await manage.boundingBox())!.y
  expect(top, `${what}: ${MANAGE} stands below the list`).toBeGreaterThanOrEqual((await bottomOf(list)) - 1)
  return manage
}

/** Click Manage Environments and expect Settings, Environments in the same tab, the picker closed. */
export async function expectOpensEnvironments(page: Page, manage: Locator, picker: Locator, what: string): Promise<void> {
  const pagesBefore = page.context().pages().length
  await manage.click()
  await expect(page, `${what} opens Settings, Environments`).toHaveURL(/\/settings\/environments(\?|$)/)
  await expect(page.getByTestId('environments-table')).toBeVisible({ timeout: 15_000 })
  await expect(picker, `${what} closes`).toBeHidden()
  expect(page.context().pages().length, `${what} opens no new tab`).toBe(pagesBefore)
}
