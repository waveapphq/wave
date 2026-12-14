/** V-ENV-MANAGE-BUTTON: every Environment window keeps Manage Environments in view below its scrolling list, and it opens Settings, Environments (REQ-5.2.1.42). */

import { test, expect, type APIRequestContext, type Locator } from '../../../helpers/playwright-fixtures'
import { dragPaletteItemToCanvas, waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { openTest } from '../../../helpers/fn-seed'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import { deleteEntities, seedQuickTest, seedRegression, seedSuite, uniqueName } from '../../../helpers/tracked-run'
import { openEnvironmentWindow } from '../../../helpers/workbench'
import {
  environmentRow,
  environmentSearch,
  expectManageInView,
  expectOpensEnvironments,
  openExecutionRerunDialog,
  openListRunDialog,
  seedEnvironment,
} from './picker-helpers'

const PREFIX = 'zz-env-manage'
const NO_MATCH = 'zz-env-manage-no-such-environment'
// More rows than the tallest window shows, so the list scrolls.
const ENVIRONMENTS = 20

interface Seeded {
  envIds: string[]
  lastEnvName: string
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
  const envNames = Array.from({ length: ENVIRONMENTS }, (_, n) => uniqueName(`${PREFIX} ${String(n + 1).padStart(2, '0')}`))
  const envIds: string[] = []
  for (const name of envNames) envIds.push(await seedEnvironment(request, name))
  const testName = uniqueName(`${PREFIX} test`)
  const testId = await seedQuickTest(request, testName)
  const suiteName = uniqueName(`${PREFIX} suite`)
  const suiteId = await seedSuite(request, suiteName, [testId])
  const regressionName = uniqueName(`${PREFIX} regression`)
  const regressionId = await seedRegression(request, regressionName, [suiteId])
  const run = await seedFinishedRun(request, { entityType: 'test', entityId: testId, name: testName, startedHoursAgo: 2, endedHoursAgo: 1 })
  return { envIds, lastEnvName: envNames[ENVIRONMENTS - 1], testId, testName, suiteId, suiteName, regressionId, regressionName, runId: run.id }
}

test.beforeAll(async ({ request }) => {
  seeded = await seed(request)
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/executions/${seeded.runId}`).catch(() => undefined)
  await deleteEntities(request, { regressions: [seeded.regressionId], suites: [seeded.suiteId], tests: [seeded.testId] })
  for (const id of seeded.envIds) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
})

/** Manage Environments is in view at opening, with the list scrolled down, and for a search with no match. */
async function expectManageAlwaysInView(win: Locator, what: string): Promise<Locator> {
  await expectManageInView(win, what)
  await environmentRow(win, seeded.lastEnvName).scrollIntoViewIfNeeded()
  await expectManageInView(win, `${what}, the list scrolled down`)
  await environmentSearch(win).fill(NO_MATCH)
  await expect(win.getByText('No environments found', { exact: true }), `${what}: the search matches nothing`).toBeVisible()
  return expectManageInView(win, `${what} with no match`)
}

test.describe('V-ENV-MANAGE-BUTTON: Manage Environments in every window', () => {
  test('the window of the Workbench button keeps Manage Environments in view, also for a search with no match, and it opens Settings, Environments', async ({
    page,
  }) => {
    await openTest(page, seeded.testId)
    const win = await openEnvironmentWindow(page)
    const manage = await expectManageAlwaysInView(win, 'the Workbench window')
    await expectOpensEnvironments(page, manage, win, 'Manage Environments in the Workbench window')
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

    const win = await openEnvironmentWindow(page)
    const manage = await expectManageInView(win, 'the Workbench window with an unsaved draft')
    await expectOpensEnvironments(page, manage, win, 'Manage Environments with an unsaved draft')
    await expect(page.getByRole('alertdialog'), 'no leave prompt shows').toHaveCount(0)
    await expect(page.getByRole('dialog'), 'no leave prompt shows').toHaveCount(0)

    await page.getByRole('link', { name: 'Workbench', exact: true }).click()
    await waitForCanvasLoad(page)
    await expect(page.getByTestId(dropped[0]), 'the dropped Block is back on the canvas').toBeVisible()
    expect((await blockIds()).sort(), 'the canvas holds the draft as it was left').toEqual([...before, ...dropped].sort())
    await expect(page.getByTestId('toolbar-save-button'), 'the draft is still unsaved').toBeEnabled()
  })

  test('the window of a Run with no Environment keeps Manage Environments in view, and it opens Settings, Environments', async ({
    page,
  }) => {
    await openTest(page, seeded.testId)
    await page.getByTestId('run-button').click()
    const win = page.getByTestId('run-dialog-content')
    await expect(win, 'Run with no Environment asks for one').toBeVisible()
    const manage = await expectManageAlwaysInView(win, 'the Run Test window')
    await expectOpensEnvironments(page, manage, win, 'Manage Environments in the Run Test window')
  })

  const lists = [
    { list: 'tests' as const, id: () => seeded.testId, name: () => seeded.testName },
    { list: 'suites' as const, id: () => seeded.suiteId, name: () => seeded.suiteName },
    { list: 'regressions' as const, id: () => seeded.regressionId, name: () => seeded.regressionName },
  ]
  for (const entry of lists) {
    test(`the ${entry.list} Run dialog keeps Manage Environments in view, also for a search with no match, and it opens Settings, Environments`, async ({
      page,
    }) => {
      const dialog = await openListRunDialog(page, entry.list, entry.id(), entry.name())
      const manage = await expectManageAlwaysInView(dialog, `the ${entry.list} Run dialog`)
      await expectOpensEnvironments(page, manage, dialog, `Manage Environments in the ${entry.list} Run dialog`)
    })
  }

  test('the Executions re-run dialog keeps Manage Environments in view, and it opens Settings, Environments', async ({ page }) => {
    const dialog = await openExecutionRerunDialog(page, seeded.runId, seeded.testName)
    const manage = await expectManageAlwaysInView(dialog, 'the Executions re-run dialog')
    await expectOpensEnvironments(page, manage, dialog, 'Manage Environments in the Executions re-run dialog')
  })
})
