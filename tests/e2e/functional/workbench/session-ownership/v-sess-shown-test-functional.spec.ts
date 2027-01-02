/** V-SESS-SHOWN-TEST-FUNCTIONAL: the Test a tab shows is the true one when answers arrive late and when it takes, loses or watches the session (SESS-7, REQ-5.2.7.15, REQ-5.2.7.16, REQ-3.1.1.12). */

import type { BrowserContext, Page, Response } from '@playwright/test'
import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, holdApiRoute } from '../../../helpers/api-route'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, FRONTEND_URL } from '../../../helpers/config'
import { logLine, seedChain, seedName } from '../../../helpers/console-seed'
import { cleanUp, storedTest } from '../../../helpers/fn-block'
import { callTool, enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { SEL, ownershipState, waitUntilHeld } from '../../../helpers/ownership'
import {
  CLAUDE_CODE,
  MCP_PORT,
  block,
  expectBlock,
  expectWholeResult,
  freeWorkbench,
  openTab,
  seedFollowed,
  startAssistantRun,
  takeOverByApproval,
  testNameOnCanvas,
} from '../../../helpers/run-tabs'
import { deleteEntities, seedSuite, stopRunsOf, waitForRunEnd } from '../../../helpers/tracked-run'
import { holdsFor, saveTest } from '../../../helpers/workbench'
import { createSimpleVariable } from '../../../helpers/variable-create'

const open: BrowserContext[] = []
const track = (context: BrowserContext) => open.push(context)
const testIds: string[] = []
const suiteIds: string[] = []

const nodes = (page: Page) => page.locator('[data-testid^="workflow-node-"][data-nodetype]')

async function seedOne(request: APIRequestContext, what: string, blockId: string): Promise<{ id: string; name: string }> {
  const name = seedName(what)
  const id = await seedChain(request, name, [logLine(blockId, blockId)])
  testIds.push(id)
  return { id, name }
}

test.beforeEach(async ({ request }) => {
  await freeWorkbench(request)
})

test.afterEach(async ({ page, request }) => {
  for (const context of open.splice(0)) await context.close().catch(() => {})
  await stopRunsOf(request, testIds)
  await freeWorkbench(request)
  await resetMcpSettings(page)
  await deleteEntities(request, { suites: suiteIds.splice(0) })
  await cleanUp(request, testIds.splice(0))
})

test('an answer about who holds the session that arrives after a take-over does not undo it', async ({ browser, request }) => {
  const held = await seedOne(request, 'shown held', 'held-log')
  await openTab(browser, track, `/workbench?editTest=${held.id}`)
  await waitUntilHeld(request)

  const context = await browser.newContext({ baseURL: FRONTEND_URL })
  track(context)
  const taker = await context.newPage()
  let deliver: () => void = () => undefined
  const delivered = new Promise<void>((resolve) => (deliver = resolve))
  let tabId = ''
  await taker.route(apiPathMatcher('/workbench/ownership'), async (route) => {
    if (route.request().method() !== 'GET' || tabId !== '') return route.fallback()
    // Answered before the take-over, delivered after it.
    const response = await route.fetch()
    tabId = new URL(route.request().url()).searchParams.get('holder_id') ?? ''
    await delivered
    return route.fulfill({ response })
  })
  await taker.goto('/workbench')
  await expect.poll(() => tabId, { timeout: 15_000, message: 'the tab asks who holds the session' }).not.toBe('')
  const took = await request.post(`${BACKEND_URL}/workbench/ownership/takeover/force`, {
    data: { requester_id: tabId, requester_label: 'E2E taker' },
  })
  expect(took.ok()).toBeTruthy()
  expect((await ownershipState(request)).holder?.id).toBe(tabId)
  deliver()

  await waitForCanvasLoad(taker)
  await expect(taker.locator(SEL.runButton), 'the tab that holds the session has Run').toBeVisible()
  await holdsFor(taker, 1_500, () => expect(taker.locator(SEL.banner), 'and no banner of a watcher').toHaveCount(0, { timeout: 10_000 }))
  await expect(taker.locator(SEL.runButton)).toBeEnabled()
  await expect(taker.locator(SEL.canvasReadOnly)).toHaveCount(0)
})

test("a slow restore of the tab's last Test does not replace the Test it watches", async ({ browser, request }) => {
  const own = await seedOne(request, 'shown own', 'own-log')
  const held = await seedOne(request, 'shown watched', 'watched-log')
  const tab = await openTab(browser, track, `/workbench?editTest=${own.id}`)
  await expect(block(tab, 'own-log')).toBeVisible()
  await tab.goto('/tests')
  await expect(tab.getByTestId('tests-page')).toBeVisible()
  await freeWorkbench(request)
  const holder = await openTab(browser, track, `/workbench?editTest=${held.id}`)
  await expect(block(holder, 'watched-log')).toBeVisible()

  const restorePath = apiPathMatcher(`/tests/${own.id}/workflow`)
  let asked = 0
  tab.on('request', (sent) => {
    if (restorePath(new URL(sent.url()))) asked += 1
  })
  const release = await holdApiRoute(tab, restorePath)
  await tab.goto('/workbench')
  await expect(tab.locator(SEL.bannerPerson)).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => asked, { message: 'the tab asks for its own last Test' }).toBeGreaterThan(0)
  await expect(block(tab, 'watched-log')).toBeVisible()
  release()

  await holdsFor(tab, 2_500, async () => {
    expect(await block(tab, 'watched-log').count(), "the holder's Block stays").toBe(1)
    expect(await block(tab, 'own-log').count(), "the tab's own Test does not come back").toBe(0)
  })
  await expect(testNameOnCanvas(tab)).toContainText(held.name)
  await expect(tab.locator(SEL.bannerPerson)).toBeVisible()
})

const recipe = (name: string, labels: string[]): string =>
  JSON.stringify({ test: { name }, flow: labels.map((label) => ({ block: 'log', label, settings: { message: label } })) })

test('a Test amended while a tab browsed it is read again at the take-over, and Save keeps the amendment', async ({ browser, page, request }) => {
  await enableMcpUntilRestart(page, MCP_PORT)
  const name = seedName('shown browsed')
  const created = callTool(MCP_PORT, 'create_test_from_recipe', { recipe: recipe(name, ['Old step']) }, CLAUDE_CODE)
  expect(created.payload.created, JSON.stringify(created.payload)).toBe(true)
  const browsedId = String(created.payload.test_id)
  testIds.push(browsedId)
  const held = await seedOne(request, 'shown held by other', 'held-log')
  const holder = await openTab(browser, track, `/workbench?editTest=${held.id}`)
  await waitUntilHeld(request)
  const tab = await openTab(browser, track, `/workbench?editTest=${browsedId}`)
  await expect(tab.locator(SEL.banner)).toContainText('holds the workbench')
  await expect(nodes(tab)).toHaveCount(1)

  const amended = callTool(
    MCP_PORT,
    'amend_test_from_recipe',
    { test_ref: browsedId, recipe: recipe(name, ['Old step', 'Amended step']) },
    CLAUDE_CODE,
  )
  expect(amended.payload.amended, JSON.stringify(amended.payload)).toBe(true)
  await expect.poll(async () => (await ownershipState(request)).holder?.kind).toBe('person')
  await takeOverByApproval(tab, holder)

  await expect(nodes(tab), 'the taker shows the Test as stored').toHaveCount(2)
  await expect(nodes(tab).filter({ hasText: 'Amended step' })).toHaveCount(1)
  await expect(tab.getByTestId('toolbar-save-button')).toBeDisabled()
  await createSimpleVariable(tab, 'typed_after', { value: 'kept too' })
  await saveTest(tab)
  const stored = (await storedTest(request, browsedId)) as {
    workflow: { nodes: Array<{ data: { label: string } }> }
    variables: Record<string, unknown>
  }
  expect(stored.workflow.nodes.map((node) => node.data.label)).toEqual(['Old step', 'Amended step'])
  expect(Object.keys(stored.variables)).toContain('typed_after')
})

/** The ways a tab comes to another Test during a run it watches. */
const WAYS = {
  // The address changes in the same page, as Back does.
  'the same page': (tab: Page, testId: string): Promise<unknown> =>
    tab.evaluate((id) => {
      window.history.pushState({}, '', `/workbench?editTest=${id}`)
      window.dispatchEvent(new PopStateEvent('popstate', { state: {} }))
    }, testId),
  'a new page load': (tab: Page, testId: string): Promise<unknown> => tab.goto(`/workbench?editTest=${testId}`),
}

for (const [way, browse] of Object.entries(WAYS)) {
  test(`Watch Session during a run shows the run's Test, after browsing away by ${way}`, async ({ browser, page, request }) => {
    const kept = await seedOne(request, 'shown kept frame', 'kept-log')
    const other = await seedOne(request, 'shown other', 'other-log')
    const run = await seedFollowed(request, seedName('shown run'), 'watched', [16_000])
    testIds.push(run.id)
    const first = await openTab(browser, track, `/workbench?editTest=${kept.id}`)
    const tab = await openTab(browser, track)
    await expect(block(tab, 'kept-log'), 'the tab mirrored the first Test once').toBeVisible({ timeout: 10_000 })
    await takeOverByApproval(tab, first)
    await first.context().close()
    const { executionId, mirrored } = await startAssistantRun(page, run.id)
    expect(mirrored).toBe(true)
    await expect(tab.locator(SEL.bannerMcp)).toBeVisible({ timeout: 15_000 })

    await browse(tab, other.id)
    await expect(block(tab, 'other-log')).toBeVisible({ timeout: 15_000 })
    await expect(tab.locator(SEL.banner)).toContainText('is running a test in the workbench')
    await tab.locator(SEL.watchSession).click()

    await expect(testNameOnCanvas(tab)).toContainText(run.name)
    await expect(block(tab, 'kept-log')).toHaveCount(0)
    await expect(block(tab, 'other-log')).toHaveCount(0)
    await expectBlock(tab, 'watched-log-0', 'success', 'the tab that watches again')
    await expect(tab.locator(SEL.bannerMcp)).toContainText('read-only, running live')
    expect(await waitForRunEnd(request, executionId)).toBe('passed')
    await expect(tab.locator(SEL.banner)).toHaveCount(0, { timeout: 15_000 })
    await expectWholeResult(tab, run, 'the tab that got the session back')
    await expect(tab.getByTestId('toolbar-save-button')).toBeDisabled()
  })
}

test('a watching tab that comes back from another page reads the suites of its Test again', async ({ browser, request }) => {
  const watched = await seedOne(request, 'shown suites', 'suites-log')
  await openTab(browser, track, `/workbench?editTest=${watched.id}`)
  await waitUntilHeld(request)
  const tab = await openTab(browser, track)
  await expect(tab.locator(SEL.bannerPerson)).toBeVisible()
  await expect(testNameOnCanvas(tab)).toContainText(watched.name)

  await tab.getByTestId('sidebar').getByRole('link', { name: 'Suites', exact: true }).click()
  await expect(tab.getByTestId('suites-page')).toBeVisible()
  const suiteId = await seedSuite(request, seedName('shown new suite'), [watched.id])
  suiteIds.push(suiteId)
  const testRead = apiPathMatcher(`/tests/${watched.id}`)
  const reads: Response[] = []
  tab.on('response', (response) => {
    if (response.request().method() === 'GET' && testRead(new URL(response.url()))) reads.push(response)
  })
  await tab.getByTestId('sidebar').getByRole('link', { name: 'Workbench', exact: true }).click()
  const suitesRead = async (): Promise<string[]> =>
    (await Promise.all(reads.map(async (response) => (await response.json()).data.suite_ids as string[]))).flat()
  await expect.poll(suitesRead, { timeout: 15_000, message: 'a read brings the Suite made meanwhile' }).toContain(suiteId)
  await expect(tab.locator(SEL.bannerPerson)).toBeVisible()
  await expect(testNameOnCanvas(tab)).toContainText(watched.name)
})
