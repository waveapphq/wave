/** V-SESS-ASSISTANT-CLAIMS-FUNCTIONAL: an assistant never gives the session to a tab that left, and never writes over unsaved work of a tab that was pushed out (SESS-11, REQ-5.2.7.16). */

import type { BrowserContext, Page } from '@playwright/test'
import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { dragPaletteItemToCanvas } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { seedName } from '../../../helpers/console-seed'
import { cleanUp, storedTest, testIdsNamed } from '../../../helpers/fn-block'
import { callTool, enableMcpUntilRestart, resetMcpSettings } from '../../../helpers/mcp'
import { SEL, nodeIds, ownershipState, waitUntilHeld } from '../../../helpers/ownership'
import {
  CLAUDE_CODE,
  MCP_PORT,
  expectWholeResult,
  freeWorkbench,
  openTab,
  seedFollowed,
  startAssistantRun,
} from '../../../helpers/run-tabs'
import { stopRunsOf, waitForRunEnd } from '../../../helpers/tracked-run'

const HELD_PROBLEM = 'The workbench session is already held'
const SCRIPT = { requester_id: 'e2e-script-with-no-tab', requester_label: 'Script' }

const open: BrowserContext[] = []
const track = (context: BrowserContext) => open.push(context)
const testIds: string[] = []

interface PageIdentity {
  holder_id: string
  page_id: string
}

/** Open a tab and keep how it names itself to the server. */
async function openNamedTab(
  browser: Parameters<typeof openTab>[0],
  path: string,
  onFrame: (frame: Record<string, unknown>) => void = () => undefined,
): Promise<{ page: Page; identity: () => PageIdentity }> {
  let named: PageIdentity | null = null
  const page = await openTab(browser, track, path, (opened) => {
    opened.on('websocket', (socket) => {
      socket.on('framesent', ({ payload }) => {
        const frame = JSON.parse(String(payload)) as Record<string, unknown>
        if (frame.type === 'identify') named = { holder_id: String(frame.holderId), page_id: String(frame.pageId) }
        onFrame(frame)
      })
    })
  })
  await expect.poll(() => named, { message: 'the tab names itself' }).not.toBeNull()
  return { page, identity: () => named! }
}

const recipe = (name: string, labels: string[]): string =>
  JSON.stringify({ test: { name }, flow: labels.map((label) => ({ block: 'log', label, settings: { message: label } })) })

test.beforeEach(async ({ page, request }) => {
  await freeWorkbench(request)
  await enableMcpUntilRestart(page, MCP_PORT)
})

test.afterEach(async ({ page, request }) => {
  for (const context of open.splice(0)) await context.close().catch(() => {})
  await stopRunsOf(request, testIds)
  await freeWorkbench(request)
  await resetMcpSettings(page)
  await cleanUp(request, testIds.splice(0))
})

test("a tab that said it was leaving during an assistant's run gets nothing back, though its connection is still open", async ({
  browser,
  page,
  request,
}) => {
  const run = await seedFollowed(request, seedName('left during run'), 'left', [5_000])
  testIds.push(run.id)
  const { page: tab, identity } = await openNamedTab(browser, `/workbench?editTest=${run.id}`)
  expect((await waitUntilHeld(request)).id, 'the tab holds the session').toBe(identity().holder_id)
  const { executionId, mirrored } = await startAssistantRun(page, run.id)
  expect(mirrored).toBe(true)
  await expect(tab.locator(SEL.bannerMcp)).toBeVisible({ timeout: 15_000 })

  // The beacon a closing tab sends reaches the server before its connection ends.
  const beacon = await request.post(`${BACKEND_URL}/workbench/ownership/leaving`, {
    data: JSON.stringify(identity()),
    headers: { 'Content-Type': 'text/plain' },
  })
  expect(beacon.ok()).toBeTruthy()
  expect(await waitForRunEnd(request, executionId)).toBe('passed')
  await expect.poll(async () => (await ownershipState(request)).holder?.kind ?? 'nobody', { message: 'the assistant lets go' }).not.toBe('mcp')
  expect((await ownershipState(request)).holder, 'the session is free, not handed to the tab that left').toBeNull()
})

test("a tab that was reloaded during an assistant's run gets the session back", async ({ browser, page, request }) => {
  const run = await seedFollowed(request, seedName('reloaded during run'), 'back', [6_000])
  testIds.push(run.id)
  const { page: tab, identity } = await openNamedTab(browser, `/workbench?editTest=${run.id}`)
  const holderId = (await waitUntilHeld(request)).id
  const { executionId } = await startAssistantRun(page, run.id)
  await expect(tab.locator(SEL.bannerMcp)).toBeVisible({ timeout: 15_000 })
  const firstPage = identity().page_id
  await tab.reload()
  await expect(tab.locator(SEL.bannerMcp)).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => identity().page_id, { message: 'a new page of the same tab' }).not.toBe(firstPage)

  expect(await waitForRunEnd(request, executionId)).toBe('passed')
  await expect.poll(async () => (await ownershipState(request)).holder?.id, { timeout: 15_000 }).toBe(holderId)
  await expect(tab.locator(SEL.banner)).toHaveCount(0)
  await expectWholeResult(tab, run, 'the reloaded tab')
})

/** An assistant's create, amend and watched build are refused, and nothing is stored. */
async function expectRefused(request: APIRequestContext, testId: string, name: string, when: string): Promise<void> {
  const fresh = seedName('pushed out new')
  for (const [tool, args, key] of [
    ['create_test_from_recipe', { recipe: recipe(fresh, ['Fresh']) }, 'created'],
    ['amend_test_from_recipe', { test_ref: testId, recipe: recipe(name, ['Changed']) }, 'amended'],
    ['build_test_from_recipe', { recipe: recipe(fresh, ['Fresh']) }, 'built'],
  ] as const) {
    const answer = callTool(MCP_PORT, tool, args, CLAUDE_CODE)
    expect(answer.payload[key], `${tool} ${when}: ${JSON.stringify(answer.payload)}`).toBe(false)
    const findings = answer.payload.findings as Array<{ code: string; problem: string }>
    expect(findings.find((item) => item.code === 'SESSION_HELD')?.problem, `${tool} ${when}`).toBe(HELD_PROBLEM)
  }
  expect(await testIdsNamed(request, fresh), when).toEqual([])
  const stored = (await storedTest(request, testId)) as { workflow: { nodes: unknown[] } }
  expect(stored.workflow.nodes, `the stored Test ${when}`).toHaveLength(1)
}

test('unsaved edits of a tab a script pushed out refuse an assistant, also after the script let go, until the tab is gone', async ({
  browser,
  request,
}) => {
  const name = seedName('pushed out')
  const created = callTool(MCP_PORT, 'create_test_from_recipe', { recipe: recipe(name, ['Only']) }, CLAUDE_CODE)
  expect(created.payload.created, JSON.stringify(created.payload)).toBe(true)
  const testId = String(created.payload.test_id)
  testIds.push(testId)
  const dirty: boolean[] = []
  const { page: tab } = await openNamedTab(browser, `/workbench?editTest=${testId}`, (frame) => {
    if (frame.type === 'draft_state') dirty.push(frame.dirty === true)
  })
  await waitUntilHeld(request)
  await dragPaletteItemToCanvas(tab, 'delay', { x: 400, y: 400 })
  await expect.poll(() => dirty.at(-1), { message: 'the tab reports its unsaved work' }).toBe(true)
  const edited = await nodeIds(tab)
  expect(edited).toHaveLength(2)

  const forced = await request.post(`${BACKEND_URL}/workbench/ownership/takeover/force`, { data: SCRIPT })
  expect(forced.ok()).toBeTruthy()
  await expect(tab.locator(SEL.bannerPerson)).toBeVisible()
  await expectRefused(request, testId, name, 'while the script holds the session')

  const released = await request.post(`${BACKEND_URL}/workbench/ownership/release`, { data: { holder_id: SCRIPT.requester_id } })
  expect(released.ok()).toBeTruthy()
  await expect.poll(async () => (await ownershipState(request)).holder).toBeNull()
  await expectRefused(request, testId, name, 'after the script let go')
  expect(await nodeIds(tab), 'the edits are still on the canvas').toEqual(edited)

  for (const context of open.splice(0)) await context.close()
  const afterwards = seedName('after the tab')
  await expect
    .poll(
      () => callTool(MCP_PORT, 'create_test_from_recipe', { recipe: recipe(afterwards, ['Late']) }, CLAUDE_CODE).payload.created,
      { timeout: 30_000, intervals: [1_000], message: 'once the tab is gone the assistant may write' },
    )
    .toBe(true)
  testIds.push(...(await testIdsNamed(request, afterwards)))
})
