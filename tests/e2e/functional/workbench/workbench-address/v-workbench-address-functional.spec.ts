/** V-WORKBENCH-ADDRESS: the Workbench address keeps the open Test and the Function a person is inside, and Back undoes one step (REQ-5.2.1.5, REQ-3.1.1.4). */

import type { Browser, BrowserContext } from '@playwright/test'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { closeApiSockets, startApiRun } from '../../../helpers/api-run'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, FRONTEND_URL, ensureEnvironment } from '../../../helpers/config'
import {
  createValidTest,
  localFunctionNode,
  logNode,
  openTest,
  publishLibraryFunction,
  sharedNode,
  startEdge,
  type SeededLibraryFunction,
} from '../../../helpers/fn-seed'
import { addressOf, pathOf, rowOf } from '../../../helpers/list-page'
import { resetOwnership, waitUntilHeld } from '../../../helpers/ownership'
import {
  deleteEntities,
  e2eEnvironmentId,
  executionsOf,
  seedHoldTest,
  seedQuickTest,
  seedSuite,
  startTrackedRun,
  stopRunsOf,
  uniqueName,
  waitForRunEnd,
} from '../../../helpers/tracked-run'
import {
  breadcrumbFunctionSegments,
  chooseEnvironmentForSetup,
  digIn,
  dragNodeBy,
  dropBelowStart,
  holdsFor,
  openBlockSheet,
  popToBreadcrumbSegment,
  readNodeTransform,
  saveBlockSheet,
  saveBtn,
} from '../../../helpers/workbench'
import { clickStepInto, expectPausedAt, startDebugRun, toggleBreakpoint } from '../../runs/debug-step/helpers'
import { openHolderWithTest, openWatcher } from '../../runs/run-mirror/helpers'

const PREFIX = 'zz-wb-address'
/** A Function name holds at most 32 characters. */
const FN_PREFIX = 'zz-wba'
const OUTER = 'wba-outer'
const INNER = 'wba-inner'
const DEEP = 'wba-deep-log'
const ROOT_LOG = 'wba-root-log'
const INSIDE = `${OUTER}/${INNER}`

interface Named {
  id: string
  name: string
}

const created = { tests: [] as string[], suites: [] as string[], functions: [] as string[] }
const open: BrowserContext[] = []

let nested: Named
let other: Named

/** A Test with a Log, and a Function that holds a Function that holds a Log. */
async function seedNested(request: APIRequestContext, label: string): Promise<Named> {
  const inner = localFunctionNode(INNER, 'Inner Function', {
    nodes: [logNode(DEEP, 'Deep Log', "'deep'")],
    edges: [startEdge(DEEP)],
  })
  const name = uniqueName(`${PREFIX} ${label}`)
  const id = await createValidTest(request, {
    name,
    nodes: [
      localFunctionNode(OUTER, 'Outer Function', { nodes: [inner], edges: [startEdge(INNER)] }, { x: 300, y: 160 }),
      logNode(ROOT_LOG, 'Root Log', "'root'", { x: 300, y: 320 }),
    ],
    edges: [startEdge(OUTER), { id: 'e-outer-log', source: OUTER, target: ROOT_LOG }],
  })
  created.tests.push(id)
  return { id, name }
}

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  nested = await seedNested(request, 'nested')
  other = await seedNested(request, 'other')
})

test.beforeEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
})

test.afterEach(async ({ request }) => {
  closeApiSockets()
  for (const context of open.splice(0)) await context.close().catch(() => undefined)
  const session = await (await request.get(`${BACKEND_URL}/workbench/session`)).json().catch(() => null)
  const sessionId = session?.data?.session_id
  if (sessionId) await request.post(`${BACKEND_URL}/workbench/${sessionId}/stop`).catch(() => undefined)
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await resetOwnership(request)
})

test.afterAll(async ({ request }) => {
  const ran = [...created.tests, ...created.suites]
  await stopRunsOf(request, ran)
  for (const id of ran) {
    for (const run of await executionsOf(request, id).catch(() => [])) {
      await request.delete(`${BACKEND_URL}/executions/${run.id}`).catch(() => undefined)
    }
  }
  await deleteEntities(request, { suites: created.suites, tests: created.tests })
  for (const id of created.functions) await request.delete(`${BACKEND_URL}/functions/${id}?cascade=true`).catch(() => undefined)
})

const block = (page: Page, id: string): Locator => page.getByTestId(`workflow-node-${id}`)
const breadcrumb = (page: Page): Locator => page.getByTestId('canvas-breadcrumb')
const switchWindow = (page: Page): Locator => page.getByTestId('switch-test-dialog')
const sidebarLink = (page: Page, name: string): Locator => page.getByTestId('sidebar').getByRole('link', { name, exact: true })
const place = (page: Page): Record<string, string | null> => addressOf(page, ['editTest', 'function'])

/** Open a Test from the Tests list by its name, as a person does. */
async function openFromList(page: Page, target: Named): Promise<void> {
  await page.getByTestId('search-input').locator('input').fill(target.name)
  await rowOf(page, target.id).getByTestId('test-name').click()
  await waitForCanvasLoad(page)
  await expect(breadcrumb(page)).toContainText(target.name)
}

/** The canvas stands at a depth: 0 the Test, 1 the outer Function, 2 the inner one. */
async function expectDepth(page: Page, depth: 0 | 1 | 2, message: string): Promise<void> {
  await expect(block(page, [ROOT_LOG, INNER, DEEP][depth]), message).toBeVisible({ timeout: 15_000 })
  await expect(breadcrumbFunctionSegments(page), message).toHaveCount(depth)
}

/** The breadcrumb names the Test above the Functions, in its row or, when a long path is folded, in the list of its parents. */
async function expectTestAbove(page: Page, name: string): Promise<void> {
  const folded = breadcrumb(page).getByTestId('breadcrumb-collapse-button')
  const parents = page.getByTestId('breadcrumb-parents-list')
  await expect(async () => {
    if ((await folded.isVisible()) && !(await parents.isVisible())) await folded.click({ timeout: 2_000 })
    await expect((await parents.isVisible()) ? parents : breadcrumb(page)).toContainText(name, { timeout: 1_000 })
  }).toPass({ timeout: 10_000 })
}

/** The browser keeps the unsaved edits of a Test, written shortly after the last change, so a page load can bring them back. */
async function expectDraftHeld(page: Page, testId: string): Promise<void> {
  const held = () =>
    page.evaluate((id) => Object.values(localStorage).some((raw) => String(raw).includes(id) && String(raw).includes('"isDirty":true')), testId)
  await expect.poll(held, { message: 'the edits are kept as a draft' }).toBe(true)
}

/** Another person opens the address in a browser of their own. */
async function openElsewhere(browser: Browser, address: string): Promise<Page> {
  const context = await browser.newContext({ baseURL: FRONTEND_URL })
  open.push(context)
  const page = await context.newPage()
  await page.goto(address)
  await waitForCanvasLoad(page)
  return page
}

test.describe('V-WORKBENCH-ADDRESS: the Test and the Function in the address', () => {
  test('entering two Functions is two steps, and Back goes out one at a time, then to the Tests list', async ({ page }) => {
    await page.goto('/tests')
    await openFromList(page, nested)
    await expect.poll(() => place(page), { message: 'the address names the open Test' }).toEqual({ editTest: nested.id, function: null })

    await digIn(page, OUTER)
    await expectDepth(page, 1, 'inside the outer Function')
    await expect.poll(() => place(page)).toEqual({ editTest: nested.id, function: OUTER })
    await digIn(page, INNER)
    await expectDepth(page, 2, 'inside the inner Function')
    await expect.poll(() => place(page)).toEqual({ editTest: nested.id, function: INSIDE })

    await page.goBack()
    await expectDepth(page, 1, 'Back goes out of the inner Function')
    expect(place(page)).toEqual({ editTest: nested.id, function: OUTER })
    await page.goBack()
    await expectDepth(page, 0, 'Back goes out of the outer Function')
    expect(place(page)).toEqual({ editTest: nested.id, function: null })
    await page.goForward()
    await expectDepth(page, 1, 'Forward goes in again')
    await page.goBack()
    await page.goBack()
    await expect(page.getByTestId('tests-page'), 'the next Back leaves for the page before').toBeVisible()
  })

  test('the breadcrumb and the Go back arrow of a Function are steps too', async ({ page }) => {
    await openTest(page, nested.id)
    await digIn(page, OUTER)
    await digIn(page, INNER)
    await expect.poll(() => place(page), { message: 'the address names both Functions' }).toEqual({ editTest: nested.id, function: INSIDE })

    await popToBreadcrumbSegment(page, nested.name)
    await expectDepth(page, 0, 'the Test in the breadcrumb leaves both Functions')
    await expect.poll(() => place(page)).toEqual({ editTest: nested.id, function: null })
    await page.goBack()
    await expectDepth(page, 2, 'one Back goes in again, both levels')

    await breadcrumb(page).getByRole('button', { name: 'Go back', exact: true }).click()
    await expectDepth(page, 1, 'the arrow goes out one level')
    await expect.poll(() => place(page)).toEqual({ editTest: nested.id, function: OUTER })
    await page.goBack()
    await expectDepth(page, 2, 'and Back undoes it')
  })

  test('a reload and a second browser open the same Test at the same depth', async ({ page, browser, request }) => {
    await openTest(page, nested.id)
    await digIn(page, OUTER)
    await digIn(page, INNER)
    await expect.poll(() => place(page), { message: 'the address names both Functions' }).toEqual({ editTest: nested.id, function: INSIDE })
    await page.reload()
    await waitForCanvasLoad(page)
    await expectDepth(page, 2, 'a reload stays inside')
    await expectTestAbove(page, nested.name)

    const address = pathOf(page)
    await page.goto('/dashboard')
    await resetOwnership(request)
    const elsewhere = await openElsewhere(browser, address)
    await expectDepth(elsewhere, 2, 'the shared address opens the same place')
    await expectTestAbove(elsewhere, nested.name)
    expect(place(elsewhere)).toEqual({ editTest: nested.id, function: INSIDE })
  })

  test('a Function that is gone opens the deepest level that is left, with no message', async ({ page }) => {
    await page.goto(`/workbench?editTest=${nested.id}&function=${OUTER}/gone-block`)
    await waitForCanvasLoad(page)
    await expectDepth(page, 1, 'the outer Function is the deepest one left')
    await expect.poll(() => place(page)).toEqual({ editTest: nested.id, function: OUTER })
    await expect(page.locator('[data-toast]')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.goto(`/workbench?editTest=${nested.id}&function=gone-block/${INNER}`)
    await waitForCanvasLoad(page)
    await expectDepth(page, 0, 'nothing of the path is left')
    await expect.poll(() => place(page)).toEqual({ editTest: nested.id, function: null })
  })

  test('Focus Current over two Functions is one step', async ({ page }) => {
    await openTest(page, nested.id)
    await toggleBreakpoint(page, OUTER)
    await chooseEnvironmentForSetup(page)
    await startDebugRun(page)
    await expectPausedAt(page, OUTER)
    await clickStepInto(page)
    await expectPausedAt(page, INNER)
    await clickStepInto(page)
    await expectPausedAt(page, DEEP)
    await popToBreadcrumbSegment(page, nested.name)
    await expectDepth(page, 0, 'back at the Test while the run is paused inside')
    const entries = await page.evaluate(() => history.length)

    await page.getByTestId('action-focus-current-button').click()
    await expectDepth(page, 2, 'Focus Current goes in to the paused Block')
    await expect.poll(() => place(page), { message: 'the address names where Focus Current went' }).toEqual({ editTest: nested.id, function: INSIDE })
    expect(await page.evaluate(() => history.length), 'both levels are one step').toBe(entries + 1)
    await page.goBack()
    await expectDepth(page, 0, 'one Back undoes the whole jump')
  })
})

test.describe('V-WORKBENCH-ADDRESS: the library View', () => {
  let outer: SeededLibraryFunction

  test.beforeAll(async ({ request }) => {
    const inner = await publishLibraryFunction(request, {
      name: uniqueName(`${FN_PREFIX} in`),
      workflow: { nodes: [logNode('view-inner-log', 'Inner Log', "'inner'")], edges: [startEdge('view-inner-log')] },
    })
    outer = await publishLibraryFunction(request, {
      name: uniqueName(`${FN_PREFIX} out`),
      workflow: {
        nodes: [sharedNode('view-call', { functionId: inner.functionId, functionVersion: inner.version, label: inner.name })],
        edges: [startEdge('view-call')],
      },
    })
    created.functions.push(outer.functionId, inner.functionId)
  })

  const viewPlace = (page: Page) => addressOf(page, ['viewFunction', 'version', 'function'])
  const viewUrl = () => `/workbench?viewFunction=${outer.functionId}&version=${outer.version}`

  test('a Function inside the View stands beside viewFunction; a reload stays there and Back goes out', async ({ page }) => {
    const root = { viewFunction: outer.functionId, version: outer.version, function: null }
    await page.goto(viewUrl())
    await expect(block(page, 'view-call')).toBeVisible({ timeout: 20_000 })
    expect(viewPlace(page), "the View's own Function is no part of the path").toEqual(root)

    await digIn(page, 'view-call')
    await expect(block(page, 'view-inner-log')).toBeVisible()
    await expect.poll(() => viewPlace(page), { message: 'the address names the Function inside the View' }).toEqual({ ...root, function: 'view-call' })
    await page.reload()
    await expect(block(page, 'view-inner-log'), 'a reload stays inside').toBeVisible({ timeout: 20_000 })
    await page.goBack()
    await expect(block(page, 'view-call'), 'Back goes out one level').toBeVisible()
    expect(viewPlace(page)).toEqual(root)
  })

  test('Back to a Test over an edited Function asks, and Keep Editing puts the address of the View back', async ({ page }) => {
    await page.goto('/tests')
    await openFromList(page, nested)
    await expect.poll(() => place(page), { message: 'the address names the open Test' }).toEqual({ editTest: nested.id, function: null })
    await sidebarLink(page, 'Functions').click()
    await page.getByTestId('search-input').locator('input').fill(outer.name)
    await rowOf(page, outer.functionId).getByTestId('function-name').click()
    await page.getByTestId('view-workflow').click()
    await expect(block(page, 'view-call')).toBeVisible({ timeout: 20_000 })
    await page.getByTestId('action-bar-edit-function-button').click()
    await expect(page.getByTestId('action-bar-publish-button')).toBeVisible({ timeout: 15_000 })
    const { after } = await dragNodeBy(page, 'view-call')

    // Each Back outside the Workbench asks nothing; the one that would replace the Function does.
    while (addressOf(page, ['editTest']).editTest === null) await page.goBack()
    await expect(switchWindow(page)).toBeVisible({ timeout: 15_000 })
    await switchWindow(page).getByRole('button', { name: /^(Keep Editing|Cancel)$/ }).click()
    await expect(switchWindow(page)).toHaveCount(0)
    await expect.poll(() => addressOf(page, ['viewFunction', 'editTest'])).toEqual({ viewFunction: outer.functionId, editTest: null })
    expect(await readNodeTransform(page, 'view-call'), 'the edit is kept').toBe(after)
  })
})

test.describe('V-WORKBENCH-ADDRESS: unsaved edits', () => {
  test('Back and an address to another Test ask first; Cancel puts the address back and Discard opens it', async ({ page }) => {
    await page.goto('/tests')
    await openFromList(page, other)
    await sidebarLink(page, 'Tests').click()
    await openFromList(page, nested)
    await expect.poll(() => place(page), { message: 'the address names the open Test' }).toEqual({ editTest: nested.id, function: null })
    const { after } = await dragNodeBy(page, ROOT_LOG, { confirmTestId: 'toolbar-save-button' })

    await page.goBack()
    await expect(page.getByTestId('tests-page'), 'leaving the Workbench asks nothing').toBeVisible()
    // A finished search on the list is a step of its own, so the other Test can be more than one Back away.
    while (addressOf(page, ['editTest']).editTest === null) await page.goBack()
    await expect(switchWindow(page), 'Back to the other Test asks').toBeVisible({ timeout: 15_000 })
    const cancel = switchWindow(page).getByRole('button', { name: /^(View Pending Workflow|Cancel)$/ })
    await cancel.click()
    await expect(switchWindow(page)).toHaveCount(0)
    await expect.poll(() => place(page), { message: 'Cancel puts the address back' }).toEqual({ editTest: nested.id, function: null })
    await expect(breadcrumb(page)).toContainText(nested.name)
    expect(await readNodeTransform(page, ROOT_LOG), 'the edit is kept').toBe(after)

    await expectDraftHeld(page, nested.id)
    await page.goto(`/workbench?editTest=${other.id}`)
    await expect(switchWindow(page), 'a typed address asks').toBeVisible({ timeout: 20_000 })
    await cancel.click()
    await expect.poll(() => place(page), { message: 'Cancel puts the address back' }).toEqual({ editTest: nested.id, function: null })
    await expect(breadcrumb(page)).toContainText(nested.name)

    await page.goto(`/workbench?editTest=${other.id}`)
    await switchWindow(page).getByRole('button', { name: /^Discard/ }).click()
    await expect(breadcrumb(page)).toContainText(other.name, { timeout: 15_000 })
    await expect.poll(() => place(page)).toEqual({ editTest: other.id, function: null })
  })

  test('a reload inside a Function brings the edits back with no question; a newer saved version still asks', async ({ page, request }) => {
    const mine = await seedNested(request, 'reload')
    await openTest(page, mine.id)
    await digIn(page, OUTER)
    await digIn(page, INNER)
    await expect.poll(() => place(page), { message: 'the address names both Functions' }).toEqual({ editTest: mine.id, function: INSIDE })
    const { after } = await dragNodeBy(page, DEEP, { confirmTestId: 'toolbar-save-button' })
    await expectDraftHeld(page, mine.id)

    await page.reload()
    await waitForCanvasLoad(page)
    await expectDepth(page, 2, 'a reload stays inside')
    expect(await readNodeTransform(page, DEEP), 'the edit is back').toBe(after)
    await expect(saveBtn(page)).toBeEnabled()
    await expect(page.getByRole('dialog'), 'and nothing asks').toHaveCount(0)

    const stored = (await (await request.get(`${BACKEND_URL}/tests/${mine.id}`)).json()).data
    const saved = await request.put(`${BACKEND_URL}/tests/${mine.id}`, { data: { workflow: stored.workflow, description: 'saved elsewhere' } })
    expect(saved.ok(), `PUT /tests: ${saved.status()}`).toBeTruthy()
    await page.reload()
    const newer = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Saved version is newer' }) })
    await expect(newer).toBeVisible({ timeout: 15_000 })
    await newer.getByRole('button', { name: 'Restore my edits', exact: true }).click()
    await expect(newer).toHaveCount(0)
    expect(addressOf(page, ['editTest'])).toEqual({ editTest: mine.id })
  })
})

test.describe('V-WORKBENCH-ADDRESS: the plain address', () => {
  test('the menu opens the open Test and fills in its address in place, and Back leaves', async ({ page }) => {
    await openTest(page, nested.id)
    await sidebarLink(page, 'Dashboard').click()
    await expect(page.getByTestId('dashboard-page')).toBeVisible()
    const entries = await page.evaluate(() => history.length)
    await sidebarLink(page, 'Workbench').click()
    await waitForCanvasLoad(page)
    await expect(breadcrumb(page)).toContainText(nested.name)
    await expect.poll(() => place(page), { message: 'the address names the Test that is open' }).toEqual({ editTest: nested.id, function: null })
    expect(await page.evaluate(() => history.length), 'only the click is a step').toBe(entries + 1)
    await page.goBack()
    await expect(page.getByTestId('dashboard-page'), 'one Back leaves').toBeVisible()
    await page.goForward()
    await waitForCanvasLoad(page)
    await expect(breadcrumb(page)).toContainText(nested.name)
  })

  test('the first save of a new Test names it in the address', async ({ page, request }) => {
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    const delay = await dropBelowStart(page, 'delay')
    const sheet = await openBlockSheet(page, delay)
    await sheet.getByTestId('param-input-duration').fill('5')
    await saveBlockSheet(sheet)
    const entries = await page.evaluate(() => history.length)
    await saveBtn(page).click()
    const name = uniqueName(`${PREFIX} new`)
    const window = page.getByRole('dialog', { name: 'New Test' })
    await window.locator('#test-name').fill(name)
    await window.getByRole('button', { name: /^(Create Test|Save)$/ }).click()
    await expect(breadcrumb(page)).toContainText(name)
    const rows = (await (await request.get(`${BACKEND_URL}/tests?search=${encodeURIComponent(name)}`)).json()).data as Array<{ id: string }>
    expect(rows, 'the new Test is stored').toHaveLength(1)
    created.tests.push(rows[0].id)
    await expect.poll(() => place(page), { message: 'the address names the new Test' }).toEqual({ editTest: rows[0].id, function: null })
    expect(await page.evaluate(() => history.length), 'the save is no step').toBe(entries)
  })

  test('a Test that session recovery opens is named in the address', async ({ page, request }) => {
    const name = uniqueName(`${PREFIX} recovered`)
    const id = await seedHoldTest(request, name, 30_000)
    created.tests.push(id)
    await startApiRun(page, 'workbench-address', id)
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await expect(breadcrumb(page)).toContainText(name, { timeout: 15_000 })
    await expect.poll(() => place(page), { message: 'the address names the running Test' }).toEqual({ editTest: id, function: null })
  })

  test('with nothing open the plain address is a blank canvas and stays plain', async ({ page }) => {
    await page.goto('/workbench')
    await waitForCanvasLoad(page)
    await expect(breadcrumb(page)).toContainText('Draft Workflow')
    await expect(page.getByTestId('onboarding-placeholder')).toBeVisible()
    expect(pathOf(page)).toBe('/workbench')
  })
})

test.describe('V-WORKBENCH-ADDRESS: tabs that watch', () => {
  test('a watching tab stays plain while the holder opens a Test and enters its Functions', async ({ browser, request }) => {
    await resetOwnership(request)
    const holder = await openHolderWithTest(browser, nested.id, (context) => open.push(context))
    await waitUntilHeld(request)
    const watcher = await openWatcher(browser, (context) => open.push(context))
    await expect(block(watcher, ROOT_LOG)).toBeVisible({ timeout: 15_000 })
    await digIn(holder, OUTER)
    await expectDepth(holder, 1, 'the holder is inside')
    await holdsFor(watcher, 1_500, () => {
      expect(pathOf(watcher), 'the watching tab keeps its plain address').toBe('/workbench')
    })
  })

  test('a tab that browses on its own keeps the address of what it opened', async ({ browser, request }) => {
    await resetOwnership(request)
    await openHolderWithTest(browser, nested.id, (context) => open.push(context))
    await waitUntilHeld(request)
    const watcher = await openWatcher(browser, (context) => open.push(context))
    await expect(watcher.getByTestId('mirror-banner')).toBeVisible()
    await watcher.goto(`/workbench?editTest=${other.id}`)
    await waitForCanvasLoad(watcher)
    await expect(breadcrumb(watcher)).toContainText(other.name)
    await expect(watcher.getByTestId('mirror-watch-session-button'), 'the tab browses on its own').toBeVisible()
    await holdsFor(watcher, 1_000, () => {
      expect(place(watcher), 'its address names what it opened').toEqual({ editTest: other.id, function: null })
    })
    await digIn(watcher, OUTER)
    await expect.poll(() => place(watcher)).toEqual({ editTest: other.id, function: OUTER })
  })
})

test.describe('V-WORKBENCH-ADDRESS: runs', () => {
  test('during a Suite run the address names the Test on screen, with no step at the next one, and a reload loads the running Test', async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000)
    const names = ['first', 'second'].map((label) => uniqueName(`${PREFIX} ${label}`))
    const first = await seedHoldTest(request, names[0], 8_000)
    const second = await seedHoldTest(request, names[1], 25_000)
    const suite = await seedSuite(request, uniqueName(`${PREFIX} suite`), [first, second])
    created.tests.push(first, second)
    created.suites.push(suite)

    await page.goto('/suites')
    await expect(page.getByTestId('suites-page')).toBeVisible()
    await startTrackedRun(request, 'suite', suite, await e2eEnvironmentId(request))
    await sidebarLink(page, 'Workbench').click()
    await expect(breadcrumb(page)).toContainText(names[0], { timeout: 15_000 })
    await expect.poll(() => place(page), { message: 'the address names the running Test' }).toEqual({ editTest: first, function: null })
    const entries = await page.evaluate(() => history.length)

    await expect(breadcrumb(page)).toContainText(names[1], { timeout: 30_000 })
    await expect.poll(() => place(page), { message: 'then the next one' }).toEqual({ editTest: second, function: null })
    expect(await page.evaluate(() => history.length), 'the run moving on is no step').toBe(entries)

    await page.reload()
    await expect(breadcrumb(page), 'a reload loads the running Test').toContainText(names[1], { timeout: 20_000 })
    await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'running')
    await expect(switchWindow(page)).toHaveCount(0)
    expect(place(page)).toEqual({ editTest: second, function: null })
    await page.goBack()
    await expect(page.getByTestId('suites-page'), 'Back leaves for the page before').toBeVisible()
    await stopRunsOf(request, [suite])
  })

  for (const what of ['Test', 'Function'] as const) {
    test(`a link to a ${what} opens it while a finished run still holds the session`, async ({ page, request }) => {
      const ran = await seedQuickTest(request, uniqueName(`${PREFIX} finished`))
      created.tests.push(ran)
      const run = await startTrackedRun(request, 'test', ran, await e2eEnvironmentId(request))
      expect(await waitForRunEnd(request, run)).toBe('passed')
      const fn = await publishLibraryFunction(request, {
        name: uniqueName(`${FN_PREFIX} link`),
        workflow: { nodes: [logNode('linked-log', 'Linked', "'linked'")], edges: [startEdge('linked-log')] },
      })
      created.functions.push(fn.functionId)
      const link =
        what === 'Test'
          ? `/workbench?editTest=${nested.id}&function=${OUTER}`
          : `/workbench?viewFunction=${fn.functionId}&version=${fn.version}`

      const sessionRead = page.waitForResponse(
        (response) => response.request().method() === 'GET' && new URL(response.url()).pathname.endsWith('/workbench/session'),
      )
      await page.goto(link)
      await (await sessionRead).finished()
      await holdsFor(page, 2_000, () => {
        expect(new URL(page.url()).pathname, 'the link stays in the Workbench').toBe('/workbench')
      })
      await expect(block(page, what === 'Test' ? INNER : 'linked-log'), 'the link opens what it names').toBeVisible({ timeout: 20_000 })
      const parts = Object.fromEntries(new URL(link, FRONTEND_URL).searchParams)
      await holdsFor(page, 1_500, () => {
        expect(new URL(page.url()).pathname, 'and stays there').toBe('/workbench')
        expect(addressOf(page, Object.keys(parts))).toEqual(parts)
      })
    })
  }
})
