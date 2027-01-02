/** V-FN-VIEW-CLOSE: a Function opened on its own closes and switches with the same windows as a Test, and has no Test Data button (REQ-5.2.1.23, REQ-3.1.2.4). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { pickChoice } from '../../../helpers/choice-tls'
import { BACKEND_URL } from '../../../helpers/config'
import { logLine, openReady, runEnds, seedChain, seedName, writeFileBlock } from '../../../helpers/console-seed'
import { cleanUp, createFunction, createTest, libraryFunction, type PinnedFunction } from '../../../helpers/fn-block'
import { localFunctionNode, openFunctionView, openTest, startEdge } from '../../../helpers/fn-seed'
import { expectFileRows, expectNoFileRows } from '../../../helpers/run-windows'
import { chooseEnvironmentForSetup, digIn, disableNode, dropBelowStart, openBlockSheet } from '../../../helpers/workbench'

const LOG = 'close-log'
const CHANGED = 'data-disabled'

const tests: string[] = []
const functions: string[] = []
const targetName = seedName('close target')
let target = ''

test.beforeAll(async ({ request }) => {
  target = await seedChain(request, targetName, [logLine('close-target-log', 'close-target')])
  tests.push(target)
})

test.afterAll(async ({ request }) => {
  await cleanUp(request, tests, functions)
})

const block = (page: Page, id = LOG): Locator => page.getByTestId(`workflow-node-${id}`)
const close = (page: Page): Promise<void> => page.getByTestId('toolbar-close-button').click()
const windowNamed = (page: Page, name: string): Locator => page.getByRole('dialog', { name, exact: true })
const button = (win: Locator, name: string): Locator => win.getByRole('button', { name, exact: true })
const publishWindow = (page: Page): Locator => page.getByRole('dialog', { name: 'Publish edit-mode draft', exact: true })

/** Publish a Function that writes one line, and one file when `withFile`; its Blocks stand below Start, none over another. */
async function seedFunction(request: APIRequestContext, withFile = false): Promise<PinnedFunction> {
  const nodes = [logLine(LOG, 'close-line'), ...(withFile ? [writeFileBlock('close-file', 'close.txt')] : [])]
  const placed = nodes.map((node, index) => ({ ...node, position: { x: -80, y: 110 + index * 130 } }))
  const fn = await createFunction(
    request,
    libraryFunction(seedName('close-fn'), { nodes: placed }),
  )
  functions.push(fn.functionId)
  return fn
}

async function openToEdit(page: Page, fn: PinnedFunction): Promise<void> {
  await openFunctionView(page, fn.functionId, fn.version)
  await page.getByTestId('action-bar-edit-function-button').click()
  await expect(page.getByTestId('action-bar-publish-button')).toBeVisible({ timeout: 15_000 })
}

async function runOpenCanvas(page: Page): Promise<void> {
  await chooseEnvironmentForSetup(page)
  await runEnds(page, () => page.getByTestId('run-button').click())
}

/** The canvas is empty, with no question on the way. */
async function expectClosed(page: Page): Promise<void> {
  await expect(page.getByTestId('onboarding-placeholder')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'idle')
}

async function expectButtons(win: Locator, names: string[]): Promise<void> {
  await expect(win.getByRole('button')).toHaveText(names)
}

/** Fill the publish window and confirm the new version. */
async function publish(page: Page): Promise<void> {
  const win = publishWindow(page)
  await win.getByTestId('publish-edit-mode-changelog-input').fill('closed after a change')
  await win.getByTestId('publish-edit-mode-details-input').fill('closed after a change')
  await button(win, 'Publish').click()
  await page.getByTestId('publish-outcome-single-confirm').click()
  await expect(win).toHaveCount(0)
}

async function versionsOf(request: APIRequestContext, fn: PinnedFunction): Promise<string[]> {
  const response = await request.get(`${BACKEND_URL}/functions/${fn.functionId}/versions`)
  return ((await response.json()).data.versions as Array<{ version: string }>).map((entry) => entry.version).sort()
}

const FUNCTION_CHANGES = ['Cancel', 'Discard and Stay', 'Discard and Close', 'Publish and Close']
const TEST_CHANGES = ['Cancel', 'Discard and Stay', 'Discard and Close', 'Save and Close']

test.describe('closing a Function', () => {
  test('with nothing changed it closes at once, in edit mode too, and has no Test Data button', async ({ page, request }) => {
    const fn = await seedFunction(request)
    await openFunctionView(page, fn.functionId, fn.version)
    await expect(page.getByTestId('breadcrumb-artifacts-chip')).toBeVisible()
    await expect(page.getByTestId('breadcrumb-reset-link')).toBeVisible()
    await expect(page.getByTestId('breadcrumb-testdata-chip'), 'to read').toHaveCount(0)
    await close(page)
    await expectClosed(page)

    await openToEdit(page, fn)
    await expect(page.getByTestId('breadcrumb-testdata-chip'), 'to edit').toHaveCount(0)
    await close(page)
    await expectClosed(page)
  })

  test('with a change: Cancel and Escape stay, a click outside does nothing, Discard and Stay reverts, Discard and Close closes', async ({
    page,
    request,
  }) => {
    const fn = await seedFunction(request)
    await openToEdit(page, fn)
    await disableNode(page, LOG)
    await close(page)
    const win = windowNamed(page, 'Unpublished Changes')
    await expect(win).toBeVisible()
    await expect(win).toContainText(`"${fn.name}" has unpublished changes.`)
    await expect(win).not.toContainText('Closing also clears')
    await expectButtons(win, FUNCTION_CHANGES)
    await expectNoFileRows(win)

    await page.mouse.click(5, 5)
    await expect(win, 'a click outside does nothing').toBeVisible()
    await page.keyboard.press('Escape')
    await expect(win).toHaveCount(0)
    await expect(block(page)).toHaveAttribute(CHANGED, 'true')
    await close(page)
    await button(win, 'Cancel').click()
    await expect(block(page)).toHaveAttribute(CHANGED, 'true')

    await close(page)
    await button(win, 'Discard and Stay').click()
    await expect(win).toHaveCount(0)
    await expect(block(page), 'the change is gone, the Function open').not.toHaveAttribute(CHANGED, 'true')

    await openToEdit(page, fn)
    await disableNode(page, LOG)
    await close(page)
    await button(win, 'Discard and Close').click()
    await expectClosed(page)
    expect(await versionsOf(request, fn), 'nothing was published').toEqual(['1.0.0'])
  })

  test('a change held only in an open settings window counts', async ({ page, request }) => {
    const fn = await seedFunction(request)
    await openToEdit(page, fn)
    const sheet = await openBlockSheet(page, LOG)
    await pickChoice(page, sheet, 'level', 'WARN')
    await close(page)
    const win = windowNamed(page, 'Unpublished Changes')
    await expect(win).toBeVisible()
    await button(win, 'Cancel').click()
    await expect(sheet, 'the settings window is still open').toBeVisible()
    await expect(sheet.getByTestId('param-row-level')).toContainText('WARN')
  })

  test('after a run alone: the results and the files go with Reset and Close', async ({ page, request }) => {
    const fn = await seedFunction(request, true)
    await openFunctionView(page, fn.functionId, fn.version)
    await runOpenCanvas(page)
    await close(page)
    const win = windowNamed(page, 'Active Execution State')
    await expect(win).toBeVisible()
    await expect(win).toContainText(`Closing clears the results of the last run of "${fn.name}".`)
    await expectFileRows(win, 1)
    await expectButtons(win, ['Cancel', 'Reset and Close'])
    await button(win, 'Cancel').click()
    await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'passed')
    await close(page)
    await button(win, 'Reset and Close').click()
    await expectClosed(page)
  })

  test('with a change and a run: Publish and Close opens the publish window, Cancel there returns, Publish closes', async ({
    page,
    request,
  }) => {
    const fn = await seedFunction(request, true)
    await openToEdit(page, fn)
    await runOpenCanvas(page)
    await disableNode(page, LOG)
    await close(page)
    const win = windowNamed(page, 'Unpublished Changes & Execution State')
    await expect(win).toBeVisible()
    await expect(win).toContainText(`"${fn.name}" has unpublished changes. Closing also clears the results of its last run.`)
    await expectFileRows(win, 1)
    await expectButtons(win, FUNCTION_CHANGES)

    await button(win, 'Publish and Close').click()
    await expect(publishWindow(page)).toBeVisible()
    await button(publishWindow(page), 'Cancel').click()
    await expect(publishWindow(page)).toHaveCount(0)
    await expect(block(page), 'back in the Function with its change').toHaveAttribute(CHANGED, 'true')
    await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'passed')

    await close(page)
    await button(win, 'Publish and Close').click()
    await publish(page)
    await expectClosed(page)
    expect(await versionsOf(request, fn)).toEqual(['1.0.0', '1.0.1'])
  })
})

test.describe('closing a Test', () => {
  test('its windows name the Test and show the file rows', async ({ page, request }) => {
    const name = seedName('close test')
    const testId = await seedChain(request, name, [logLine(LOG, 'close-line'), writeFileBlock('close-file', 'close.txt')])
    tests.push(testId)
    await openReady(page, testId)

    await test.step('a change alone', async () => {
      await disableNode(page, LOG)
      await close(page)
      const win = windowNamed(page, 'Unsaved Changes')
      await expect(win).toContainText(`"${name}" has unsaved changes.`)
      await expect(win).not.toContainText(/\byou/i)
      await expectButtons(win, TEST_CHANGES)
      await expectNoFileRows(win)
      await button(win, 'Discard and Stay').click()
      await expect(block(page)).not.toHaveAttribute(CHANGED, 'true')
    })

    await test.step('a run alone', async () => {
      await runOpenCanvas(page)
      await close(page)
      const win = windowNamed(page, 'Active Execution State')
      await expect(win).toContainText(`Closing clears the results of the last run of "${name}".`)
      await expectFileRows(win, 1)
      await expectButtons(win, ['Cancel', 'Reset and Close'])
      await button(win, 'Cancel').click()
    })

    await test.step('both', async () => {
      await disableNode(page, LOG)
      await close(page)
      const win = windowNamed(page, 'Unsaved Changes & Execution State')
      await expect(win).toContainText(`"${name}" has unsaved changes. Closing also clears the results of its last run.`)
      await expectFileRows(win, 1)
      await expectButtons(win, TEST_CHANGES)
      await button(win, 'Discard and Close').click()
      await expectClosed(page)
    })
  })

  test('a Test never saved is called This Test', async ({ page, request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session`)
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await dropBelowStart(page, 'log')
    await close(page)
    const win = windowNamed(page, 'Unsaved Changes')
    await expect(win).toContainText('This Test has unsaved changes.')
    await button(win, 'Discard and Close').click()
    await expectClosed(page)
  })
})

test.describe('opening something else over a Function', () => {
  async function toTestsPage(page: Page): Promise<void> {
    await page.getByTestId('sidebar').getByRole('link', { name: 'Tests', exact: true }).click()
    await expect(page.getByTestId('tests-page')).toBeVisible()
  }

  async function openTarget(page: Page): Promise<Locator> {
    await toTestsPage(page)
    await page.locator('[data-testid="search-input"] input').fill(targetName)
    await page.locator(`[data-testid="test-row"][data-row-id="${target}"] [data-testid="test-name"]`).click()
    return page.getByTestId('switch-test-dialog')
  }

  test('after a run: the file rows, and Reset & Open New', async ({ page, request }) => {
    const fn = await seedFunction(request, true)
    await openFunctionView(page, fn.functionId, fn.version)
    await runOpenCanvas(page)
    const win = await openTarget(page)
    await expect(win.getByRole('heading', { name: 'Active Execution State', exact: true })).toBeVisible()
    await expectFileRows(win, 1)
    await button(win, 'Reset & Open New').click()
    await waitForCanvasLoad(page)
    await expect(block(page, 'close-target-log')).toBeVisible()
    await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'idle')
  })

  test('with a change and a run: Publish & Open New publishes, then opens the Test', async ({ page, request }) => {
    const fn = await seedFunction(request, true)
    await openToEdit(page, fn)
    await runOpenCanvas(page)
    await disableNode(page, LOG)
    const win = await openTarget(page)
    await expect(win.getByRole('heading', { name: 'Unpublished Changes & Execution State', exact: true })).toBeVisible()
    await expect(win).toContainText(`The function "${fn.name}" is currently open in the Workbench with unpublished changes`)
    await expect(win).toContainText(
      'To open a different workflow, publish or discard the pending changes. The execution results will be reset.',
    )
    await expectFileRows(win, 1)
    await button(win, 'Publish & Open New').click()
    await expect(publishWindow(page)).toBeVisible()
    await publish(page)
    await waitForCanvasLoad(page)
    await expect(block(page, 'close-target-log')).toBeVisible()
    expect(await versionsOf(request, fn)).toEqual(['1.0.0', '1.0.1'])
  })

  test('New Test with a change: Publish & Create Test and Discard & Create Test', async ({ page, request }) => {
    const fn = await seedFunction(request)
    await openToEdit(page, fn)
    await disableNode(page, LOG)
    await toTestsPage(page)
    await page.getByRole('button', { name: 'New Test' }).click()
    const win = page.getByTestId('switch-test-dialog')
    await expect(win.getByRole('heading', { name: 'Unpublished Changes in Workbench', exact: true })).toBeVisible()
    await expect(win).toContainText('To create a new test, publish or discard the pending changes.')
    await expect(win).not.toContainText('The execution results will be reset.')
    await expectNoFileRows(win)
    await expect(button(win, 'Publish & Create Test')).toBeVisible()
    await button(win, 'Discard & Create Test').click()
    await expect(windowNamed(page, 'New Test')).toBeVisible()
    expect(await versionsOf(request, fn)).toEqual(['1.0.0'])
  })
})

test('a Function opened from inside a Test keeps the Test Data button', async ({ page, request }) => {
  const fn = await seedFunction(request)
  await openFunctionView(page, fn.functionId, fn.version)
  await expect(page.getByTestId('breadcrumb-testdata-chip'), 'on its own it has none').toHaveCount(0)

  tests.push(
    await createTest(request, {
      name: seedName('close drilled'),
      nodes: [localFunctionNode('close-inner', 'Inner', { nodes: [logLine(LOG, 'inner')], edges: [startEdge(LOG)] })],
    }),
  )
  await openTest(page, tests.at(-1)!)
  await expect(page.getByTestId('breadcrumb-testdata-chip')).toBeVisible()
  await digIn(page, 'close-inner')
  await expect(block(page)).toBeVisible()
  await expect(page.getByTestId('breadcrumb-testdata-chip')).toBeVisible()
})
