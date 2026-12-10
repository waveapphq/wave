/** V-RUN-DIALOG-RECENT: one Recent environments list shared by the Workbench and every Run dialog, last 5, most recent first (REQ-5.2.1.37). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { openTest } from '../../../helpers/fn-seed'
import { resolveEnvironmentId } from '../../../helpers/k8s-run'
import { pollFor } from '../../../helpers/poll'
import {
  cleanUpListSeeds,
  newListSeeds,
  openListFiltered,
  seedListEnvironment,
  seedListRegression,
  seedListSuite,
  seedListTest,
  seedToken,
} from '../../../helpers/list-seed'

const seeds = newListSeeds()
const TOKEN = seedToken('zz-recent')
const ENV_NAMES = [1, 2, 3, 4, 5, 6].map((n) => `${TOKEN} env ${n}`)
const TEST_NAME = `${TOKEN} test`
const SUITE_NAME = `${TOKEN} suite`
const REGRESSION_NAME = `${TOKEN} regression`

let testId = ''

const dialogOf = (page: Page) => page.getByTestId('run-dialog-content')

/** The Recent section of a Run dialog, in its order. */
async function dialogRecent(dialog: Locator): Promise<string[]> {
  const items = dialog.getByTestId('recent-environments').getByTestId('run-dialog-recent-env')
  return (await items.allInnerTexts()).map((name) => name.trim())
}

/** Pick an environment in the dialog's All Environments list, then leave without running. */
async function pickInDialogAndCancel(dialog: Locator, name: string): Promise<void> {
  const item = dialog.getByTestId('all-environments').getByTestId('run-dialog-all-env').filter({ hasText: name })
  await item.click()
  await expect(item).toHaveAttribute('aria-current', 'true')
  await dialog.getByTestId('run-dialog-cancel').click()
  await expect(dialog).toHaveCount(0)
}

async function openRowRunDialog(page: Page, route: '/tests' | '/suites' | '/regressions', row: string, name: string): Promise<Locator> {
  await openListFiltered(page, route, TOKEN)
  await page.getByTestId(row).filter({ hasText: name }).first().getByRole('button', { name: `Run ${name}`, exact: true }).click()
  const dialog = dialogOf(page)
  await expect(dialog).toBeVisible()
  return dialog
}

/** Pick an environment in the Workbench environment picker. */
async function pickInWorkbench(page: Page, name: string): Promise<void> {
  await page.getByTestId('environment-selector').click()
  const popover = page.getByTestId('environment-popover')
  await expect(popover).toBeVisible()
  await popover.locator('[data-testid^="env-"]:not([data-testid^="env-recent-"])').filter({ hasText: name }).first().click()
  await expect(popover).toBeHidden()
}

/** The Workbench picker's Recent section, in its order. */
async function workbenchRecent(page: Page): Promise<string[]> {
  await page.getByTestId('environment-selector').click()
  const popover = page.getByTestId('environment-popover')
  await expect(popover).toBeVisible()
  const names = (await popover.locator('[data-testid^="env-recent-"]').allInnerTexts()).map((name) => name.trim())
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()
  return names
}

test.beforeAll(async ({ request }) => {
  for (const name of ENV_NAMES) await seedListEnvironment(request, seeds, name)
  testId = await seedListTest(request, seeds, TEST_NAME)
  const suiteId = await seedListSuite(request, seeds, SUITE_NAME, [testId])
  await seedListRegression(request, seeds, REGRESSION_NAME, [suiteId])

  // One finished run of the Test, for the Executions re-run dialog.
  const started = await request.post(`${BACKEND_URL}/executions`, {
    data: { type: 'test', id: testId, environment_id: await resolveEnvironmentId(request) },
  })
  expect(started.ok(), `POST /executions: ${started.status()}`).toBeTruthy()
  const executionId = ((await started.json()).data ?? {}).id as string
  await pollFor(async () => {
    const status = (((await (await request.get(`${BACKEND_URL}/executions/${executionId}`)).json()).data ?? {}).status ?? '') as string
    return ['passed', 'failed', 'stopped'].includes(status) ? status : undefined
  }, { timeout: 30_000, intervals: [250], message: 'the seeded run did not finish' })
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await cleanUpListSeeds(request, seeds)
})

test.describe('V-RUN-DIALOG-RECENT: Recent environments are one list', () => {
  test('a pick in any place shows first in Recent everywhere else, and Recent keeps the last 5', async ({ page }) => {
    const [e1, e2, e3, e4, e5, e6] = ENV_NAMES

    await test.step('the Workbench picker records its pick', async () => {
      await openTest(page, testId)
      await pickInWorkbench(page, e1)
    })

    await test.step('the Tests Run dialog shows it, and its own pick counts', async () => {
      const dialog = await openRowRunDialog(page, '/tests', 'test-row', TEST_NAME)
      expect(await dialogRecent(dialog), 'the Workbench pick shows in Recent').toEqual([e1])
      await expect(dialog.getByTestId('run-dialog-recent-header')).toHaveText('Recent')
      await pickInDialogAndCancel(dialog, e2)
    })

    await test.step('the Suites Run dialog shows both, most recent first', async () => {
      const dialog = await openRowRunDialog(page, '/suites', 'suite-row', SUITE_NAME)
      expect(await dialogRecent(dialog)).toEqual([e2, e1])
      await pickInDialogAndCancel(dialog, e3)
    })

    await test.step('the Regressions Run dialog shows all three', async () => {
      const dialog = await openRowRunDialog(page, '/regressions', 'regression-row', REGRESSION_NAME)
      expect(await dialogRecent(dialog)).toEqual([e3, e2, e1])
      await pickInDialogAndCancel(dialog, e4)
    })

    await test.step('the Executions re-run dialog shows all four', async () => {
      await page.goto(`/executions?search=${encodeURIComponent(TEST_NAME)}`)
      const rerun = page.getByRole('button', { name: `Re-run ${TEST_NAME}`, exact: true }).first()
      await expect(rerun).toBeVisible({ timeout: 10_000 })
      await rerun.click()
      const dialog = dialogOf(page)
      await expect(dialog).toBeVisible()
      expect(await dialogRecent(dialog)).toEqual([e4, e3, e2, e1])
      await pickInDialogAndCancel(dialog, e5)
    })

    await test.step('the Workbench picker shows all five', async () => {
      // A plain return to the Test: openTest clears the browser storage the Recent list lives in.
      await page.goto(`/workbench?editTest=${testId}`)
      await waitForCanvasLoad(page)
      expect(await workbenchRecent(page)).toEqual([e5, e4, e3, e2, e1])
      await pickInWorkbench(page, e6)
    })

    await test.step('a sixth pick drops the oldest: Recent keeps the last 5', async () => {
      const dialog = await openRowRunDialog(page, '/tests', 'test-row', TEST_NAME)
      expect(await dialogRecent(dialog)).toEqual([e6, e5, e4, e3, e2])
      await dialog.getByTestId('run-dialog-cancel').click()
    })
  })

  test('the picked environment is highlighted in Recent', async ({ page }) => {
    const [e1] = ENV_NAMES
    await openTest(page, testId)
    await pickInWorkbench(page, e1)

    const dialog = await openRowRunDialog(page, '/suites', 'suite-row', SUITE_NAME)
    await dialog.getByTestId('all-environments').getByTestId('run-dialog-all-env').filter({ hasText: e1 }).click()
    const recent = dialog.getByTestId('recent-environments').getByTestId('run-dialog-recent-env').filter({ hasText: e1 })
    await expect(recent).toHaveAttribute('aria-current', 'true')
  })
})
