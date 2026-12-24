/** V-FN-EDIT-ALERT: a Block that misses a required setting shows the alert in an edited library or Shared Function as on a Test, and such a Function does not run (REQ-3.1.2.4). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { dragPaletteItemToCanvas, clickNodeKebabItem } from '../../../helpers/canvas'
import { ensureEnvironment } from '../../../helpers/config'
import { logLine, runEnds, seedName } from '../../../helpers/console-seed'
import { handleCenter, waitForConnectionEndAt } from '../../../helpers/edge-drag'
import {
  alertBadge,
  badgeMessages,
  cleanUp,
  createFunction,
  createTest,
  libraryFunction,
  sharedFunctionBlock,
  type PinnedFunction,
} from '../../../helpers/fn-block'
import { openFunctionView, openTest, VALIDATION } from '../../../helpers/fn-seed'
import { canvasBlockIds, chooseEnvironmentForSetup, digIn, openBlockSheet, popToBreadcrumbSegment, saveBlockSheet } from '../../../helpers/workbench'

const LOG = 'alert-log'
const SHARED = 'alert-shared'

const tests: string[] = []
const functions: string[] = []

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
})

test.afterAll(async ({ request }) => {
  await cleanUp(request, tests, functions)
})

async function seedFunction(request: APIRequestContext): Promise<PinnedFunction> {
  const fn = await createFunction(request, libraryFunction(seedName('alert-fn'), { nodes: [logLine(LOG, 'alert-line')] }))
  functions.push(fn.functionId)
  return fn
}

/** Drop a Delay, which needs a duration, on free canvas; returns its id. */
async function dropDelay(page: Page): Promise<string> {
  const before = await canvasBlockIds(page)
  const box = (await page.getByTestId('workflow-canvas').boundingBox())!
  await dragPaletteItemToCanvas(page, 'delay', { x: box.width * 0.5, y: box.height * 0.6 })
  const added = (await canvasBlockIds(page)).filter((id) => !before.includes(id))
  expect(added, 'one Block was added').toHaveLength(1)
  return added[0]
}

/** Drag a link from one Block's output to the input of another. */
async function linkBlocks(page: Page, source: string, target: string): Promise<void> {
  const from = await handleCenter(page.getByTestId(`workflow-node-${source}`).getByTestId('handle-output'))
  const to = await handleCenter(page.getByTestId(`workflow-node-${target}`).getByTestId('handle-input'))
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 15 })
  await waitForConnectionEndAt(page, to)
  await page.mouse.up()
  await expect(page.locator(`.react-flow__edge[aria-label="Edge from ${source} to ${target}"]`)).toHaveCount(1)
}

async function giveDuration(page: Page, blockId: string): Promise<void> {
  const sheet = await openBlockSheet(page, blockId)
  await sheet.getByTestId('param-input-duration').fill('100')
  await saveBlockSheet(sheet)
}

/** The alert's own list for a Delay with no duration on a Test, which every other place must repeat. */
async function messagesOnATest(page: Page, request: APIRequestContext): Promise<string[]> {
  const testId = await createTest(request, { name: seedName('alert plain'), nodes: [logLine(LOG, 'alert-line')] })
  tests.push(testId)
  await openTest(page, testId)
  const messages = await badgeMessages(page, await dropDelay(page))
  expect(messages.length, 'the alert on a Test names what is missing').toBeGreaterThan(0)
  return messages
}

const blockedWindow = (page: Page): Locator => page.locator(VALIDATION.dialog)

test('a library Function in edit mode: the alert as on a Test, and Run and Debug refuse it until the setting is there', async ({
  page,
  request,
}) => {
  const expected = await messagesOnATest(page, request)
  const fn = await seedFunction(request)
  await openFunctionView(page, fn.functionId, fn.version)
  await page.getByTestId('action-bar-edit-function-button').click()
  await expect(page.getByTestId('action-bar-publish-button')).toBeVisible({ timeout: 15_000 })
  const delay = await dropDelay(page)
  await expect(page.getByTestId(`workflow-node-${delay}`).getByRole('button', { name: 'Configuration incomplete', exact: true })).toBeVisible()
  expect(await badgeMessages(page, delay)).toEqual(expected)
  await expect(alertBadge(page, LOG), 'the complete Block shows none').toHaveCount(0)

  await chooseEnvironmentForSetup(page)
  const starts: string[] = []
  page.on('request', (sent) => {
    if (sent.method() === 'POST' && sent.url().endsWith(`/functions/${fn.functionId}/run`)) starts.push(sent.url())
  })
  for (const { button, title } of [
    { button: 'run-button', title: 'Cannot Run Function' },
    { button: 'debug-button', title: 'Cannot Debug Function' },
  ]) {
    await test.step(`${title}: the window names the Block and the setting, and nothing starts`, async () => {
      await page.getByTestId(button).click()
      const win = blockedWindow(page)
      await expect(win).toContainText(title)
      for (const message of expected) await expect(win).toContainText(message)
      await expect(win).toContainText('Delay')
      await win.locator(VALIDATION.closeBtn).click()
      await expect(win).toHaveCount(0)
      await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'idle')
    })
  }
  expect(starts, 'no run was asked for').toEqual([])

  await test.step('with the duration set the alert is gone and the Function runs', async () => {
    await giveDuration(page, delay)
    await expect(alertBadge(page, delay)).toHaveCount(0)
    await linkBlocks(page, LOG, delay)
    await runEnds(page, () => page.getByTestId('run-button').click())
  })
})

test('a Shared Function edited in a Test: the alert on the Block inside and on the Function Block around it', async ({
  page,
  request,
}) => {
  const expected = await messagesOnATest(page, request)
  const fn = await seedFunction(request)
  const name = seedName('alert shared')
  const testId = await createTest(request, { name, nodes: [sharedFunctionBlock(SHARED, 'Alert Shared', fn)] })
  tests.push(testId)
  await openTest(page, testId)
  await clickNodeKebabItem(page, SHARED, 'Edit')
  await expect(page.locator(`[data-testid="workflow-node-${SHARED}"] [data-testid="edit-mode-mark-wrapper"]`)).toBeVisible()
  await expect(alertBadge(page, SHARED), 'nothing is missing yet').toHaveCount(0)
  await digIn(page, SHARED)
  await expect(page.getByTestId(`workflow-node-${LOG}`)).toBeVisible()
  const delay = await dropDelay(page)
  await expect(alertBadge(page, delay)).toBeVisible()
  expect(await badgeMessages(page, delay)).toEqual(expected)

  await test.step('back on the Test the Function Block shows it', async () => {
    await popToBreadcrumbSegment(page, name)
    await expect(alertBadge(page, SHARED)).toBeVisible()
  })

  await test.step('with the duration set both alerts are gone', async () => {
    await digIn(page, SHARED)
    await giveDuration(page, delay)
    await expect(alertBadge(page, delay)).toHaveCount(0)
    await popToBreadcrumbSegment(page, name)
    await expect(alertBadge(page, SHARED)).toHaveCount(0)
  })
})
