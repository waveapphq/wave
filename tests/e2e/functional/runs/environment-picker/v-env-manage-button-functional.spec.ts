/** V-ENV-MANAGE-BUTTON: every Environment picker ends with Manage Environments, which opens Settings, Environments (REQ-5.2.1.42). */

import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { dragPaletteItemToCanvas, waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { openTest } from '../../../helpers/fn-seed'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import { deleteEntities, seedQuickTest, seedRegression, seedSuite, uniqueName } from '../../../helpers/tracked-run'
import {
  expectManageLast,
  expectOpensEnvironments,
  openExecutionRerunDialog,
  openListRunDialog,
  openWorkbenchPicker,
} from './picker-helpers'

const PREFIX = 'zz-env-manage'
const NO_MATCH = 'zz-env-manage-no-such-environment'

interface Seeded {
  testId: string
  testName: string
  suiteId: string
  suiteName: string
  regressionId: string
  regressionName: string
  runId: string
}

let seeded: Seeded

async function seed(request: APIRequestContext): Promise<Seeded> {
  await ensureEnvironment(request)
  const testName = uniqueName(`${PREFIX} test`)
  const testId = await seedQuickTest(request, testName)
  const suiteName = uniqueName(`${PREFIX} suite`)
  const suiteId = await seedSuite(request, suiteName, [testId])
  const regressionName = uniqueName(`${PREFIX} regression`)
  const regressionId = await seedRegression(request, regressionName, [suiteId])
  const run = await seedFinishedRun(request, { entityType: 'test', entityId: testId, name: testName, startedHoursAgo: 2, endedHoursAgo: 1 })
  return { testId, testName, suiteId, suiteName, regressionId, regressionName, runId: run.id }
}

test.beforeAll(async ({ request }) => {
  seeded = await seed(request)
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/executions/${seeded.runId}`).catch(() => undefined)
  await deleteEntities(request, { regressions: [seeded.regressionId], suites: [seeded.suiteId], tests: [seeded.testId] })
})

test.describe('V-ENV-MANAGE-BUTTON: Manage Environments in every picker', () => {
  test('the Workbench picker ends with Manage Environments, also for a search with no match, and it opens Settings, Environments', async ({
    page,
  }) => {
    await openTest(page, seeded.testId)
    const popover = await openWorkbenchPicker(page)
    await expectManageLast(popover, popover.locator('[data-testid^="env-"]'), 'the Workbench picker')

    await popover.getByTestId('environment-search').fill(NO_MATCH)
    const manage = await expectManageLast(popover, popover.locator('[data-testid^="env-"]'), 'the Workbench picker with no match')
    await expectOpensEnvironments(page, manage, popover, 'Manage Environments in the Workbench picker')
  })

  test('from the Workbench with an unsaved draft, Manage Environments opens Settings, Environments with no prompt and the draft is back on return', async ({
    page,
  }) => {
    await openTest(page, seeded.testId)
    const canvas = page.getByTestId('workflow-canvas')
    const box = await canvas.boundingBox()
    expect(box, 'the canvas has a box').toBeTruthy()
    const blockIds = () =>
      page
        .locator('[data-testid^="workflow-node-"][data-nodetype]')
        .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid') ?? ''))
    const before = await blockIds()
    await dragPaletteItemToCanvas(page, 'log', { x: box!.width * 0.5, y: box!.height * 0.75 })
    const dropped = (await blockIds()).filter((id) => !before.includes(id))
    expect(dropped, 'the drop adds one Block').toHaveLength(1)
    await expect(page.getByTestId('toolbar-save-button'), 'the draft is unsaved').toBeEnabled()

    const popover = await openWorkbenchPicker(page)
    const manage = await expectManageLast(popover, popover.locator('[data-testid^="env-"]'), 'the Workbench picker with an unsaved draft')
    await expectOpensEnvironments(page, manage, popover, 'Manage Environments with an unsaved draft')
    await expect(page.getByRole('alertdialog'), 'no leave prompt shows').toHaveCount(0)
    await expect(page.getByRole('dialog'), 'no leave prompt shows').toHaveCount(0)

    await page.getByRole('link', { name: 'Workbench', exact: true }).click()
    await waitForCanvasLoad(page)
    await expect(page.getByTestId(dropped[0]), 'the dropped Block is back on the canvas').toBeVisible()
    expect((await blockIds()).sort(), 'the canvas holds the draft as it was left').toEqual([...before, ...dropped].sort())
    await expect(page.getByTestId('toolbar-save-button'), 'the draft is still unsaved').toBeEnabled()
  })

  test('the selection dialog of a Run with no Environment ends with Manage Environments, and it opens Settings, Environments', async ({
    page,
  }) => {
    await openTest(page, seeded.testId)
    await page.getByTestId('run-button').click()
    const dialog = page.getByTestId('env-selection-dialog')
    await expect(dialog, 'Run with no Environment asks for one').toBeVisible()
    const manage = await expectManageLast(dialog, dialog.locator('[data-testid^="env-dialog-"]:not([data-testid="env-dialog-cancel"]):not([data-testid="env-dialog-confirm"])'), 'the selection dialog')
    await expectOpensEnvironments(page, manage, dialog, 'Manage Environments in the selection dialog')
  })

  const lists = [
    { list: 'tests' as const, id: () => seeded.testId, name: () => seeded.testName },
    { list: 'suites' as const, id: () => seeded.suiteId, name: () => seeded.suiteName },
    { list: 'regressions' as const, id: () => seeded.regressionId, name: () => seeded.regressionName },
  ]
  for (const entry of lists) {
    test(`the ${entry.list} Run dialog ends with Manage Environments, also for a search with no match, and it opens Settings, Environments`, async ({
      page,
    }) => {
      const dialog = await openListRunDialog(page, entry.list, entry.id(), entry.name())
      const envRows = dialog.locator('[data-env-id]')
      await expectManageLast(dialog, envRows, `the ${entry.list} Run dialog`)
      await dialog.getByTestId('run-dialog-env-search').fill(NO_MATCH)
      await expect(envRows, 'the search matches no Environment').toHaveCount(0)
      const manage = await expectManageLast(dialog, envRows, `the ${entry.list} Run dialog with no match`)
      await expectOpensEnvironments(page, manage, dialog, `Manage Environments in the ${entry.list} Run dialog`)
    })
  }

  test('the Executions re-run dialog ends with Manage Environments, and it opens Settings, Environments', async ({ page }) => {
    const dialog = await openExecutionRerunDialog(page, seeded.runId)
    const manage = await expectManageLast(dialog, dialog.locator('[data-env-id]'), 'the Executions re-run dialog')
    await expectOpensEnvironments(page, manage, dialog, 'Manage Environments in the Executions re-run dialog')
  })
})
