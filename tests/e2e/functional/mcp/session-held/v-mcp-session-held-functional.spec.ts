/** V-MCP-SESSION-HELD-FUNCTIONAL: what an assistant reads when a run or unsaved work blocks its change, and what its own change, run and fast writes do to each other (REQ-5.2.7.16, REQ-5.2.7.17, REQ-5.2.7.18). */

import type { BrowserContext } from '@playwright/test'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { dragPaletteItemToCanvas } from '../../../helpers/canvas'
import { E2E_ENV_NAME, ensureEnvironment } from '../../../helpers/config'
import { seedName } from '../../../helpers/console-seed'
import { cleanUp, storedTest, testIdsNamed } from '../../../helpers/fn-block'
import {
  callTool,
  enableMcpUntilRestart,
  openToolSession,
  resetMcpSettings,
  type ToolSession,
} from '../../../helpers/mcp'
import { SEL, ownershipState, waitUntilHeld } from '../../../helpers/ownership'
import {
  CLAUDE_CODE,
  MCP_PORT,
  expectStatus,
  freeWorkbench,
  openTab,
  pressRun,
  runStatus,
  testNameOnCanvas,
} from '../../../helpers/run-tabs'
import { setRuntimeOption } from '../../../helpers/runtime-options'
import { stopRunsOf, waitForRunEnd } from '../../../helpers/tracked-run'

const HELD = { step: 'test', code: 'SESSION_HELD', severity: 'error' }
const RUN_HELD = {
  ...HELD,
  problem: 'Another run is in progress',
  fix: 'Wait for it to end or ask the person to stop it, then retry.',
}
const EDITOR_HELD = {
  ...HELD,
  problem: 'The workbench session is already held',
  fix: 'Another editor currently holds the workbench session. Ask them to release it or hand it over, then retry.',
}

type Step = Record<string, unknown>

const open: BrowserContext[] = []
const track = (context: BrowserContext) => open.push(context)
const testIds: string[] = []
const sessions: ToolSession[] = []

const log = (label: string): Step => ({ block: 'log', label, settings: { message: label } })
const recipe = (name: string, flow: Step[]): string => JSON.stringify({ test: { name }, flow })
const nodes = (page: Page) => page.locator('[data-testid^="workflow-node-"][data-nodetype]')

async function createByRecipe(name: string, flow: Step[]): Promise<string> {
  const created = callTool(MCP_PORT, 'create_test_from_recipe', { recipe: recipe(name, flow) }, CLAUDE_CODE)
  expect(created.payload.created, JSON.stringify(created.payload)).toBe(true)
  const id = String(created.payload.test_id)
  testIds.push(id)
  return id
}

async function labelsOf(request: APIRequestContext, testId: string): Promise<string[]> {
  const stored = (await storedTest(request, testId)) as { workflow: { nodes: Array<{ data: { label: string } }> } }
  return stored.workflow.nodes.map((node) => node.data.label)
}

/** Every authoring tool is refused with exactly this finding, and nothing is saved. */
async function expectAllRefused(request: APIRequestContext, testId: string, name: string, finding: typeof RUN_HELD): Promise<void> {
  const before = await labelsOf(request, testId)
  const other = seedName('held new')
  const changed = recipe(name, [log('Changed')])
  const fresh = recipe(other, [log('Fresh')])
  for (const [tool, args, key] of [
    ['create_test_from_recipe', { recipe: fresh }, 'created'],
    ['amend_test_from_recipe', { test_ref: testId, recipe: changed }, 'amended'],
    ['build_test_from_recipe', { recipe: fresh }, 'built'],
    ['amend_test_live_from_recipe', { test_ref: testId, recipe: changed }, 'amended'],
  ] as const) {
    const answer = callTool(MCP_PORT, tool, args, CLAUDE_CODE)
    expect(answer.isError, `${tool}: ${JSON.stringify(answer.payload)}`).toBe(false)
    expect(answer.payload[key], `${tool} changes nothing`).toBe(false)
    const held = (answer.payload.findings as Array<{ code: string }>).filter((item) => item.code === HELD.code)
    expect(held, tool).toEqual([finding])
  }
  expect(await labelsOf(request, testId), 'the stored Test is as it was').toEqual(before)
  expect(await testIdsNamed(request, other), 'no Test was made').toEqual([])
}

test.beforeEach(async ({ page, request }) => {
  await ensureEnvironment(request)
  await freeWorkbench(request)
  await enableMcpUntilRestart(page, MCP_PORT)
})

test.afterEach(async ({ page, request }) => {
  for (const session of sessions.splice(0)) await session.close()
  for (const context of open.splice(0)) await context.close().catch(() => {})
  await stopRunsOf(request, testIds)
  await freeWorkbench(request)
  await resetMcpSettings(page)
  await cleanUp(request, testIds.splice(0))
})

test("a person's run, going or paused, refuses all four authoring tools and names the run", async ({ browser, request }) => {
  const name = seedName('held by run')
  const testId = await createByRecipe(name, [log('First'), { delay: 90_000 }, log('Last')])
  const tab = await openTab(browser, track, `/workbench?editTest=${testId}`)
  await waitUntilHeld(request)

  await test.step('a run that is going', async () => {
    await pressRun(tab)
    await expectAllRefused(request, testId, name, RUN_HELD)
    await expectStatus(tab, 'running', 'the run was not touched')
  })
  await tab.getByTestId('action-stop-button').click()
  await tab.getByTestId('stop-confirm-immediate').click()
  await expectStatus(tab, 'stopped', 'the run')
  await test.step('a debug run that is paused', async () => {
    await setRuntimeOption(tab, 'Pause on First Block', true)
    await tab.locator(SEL.debugButton).click()
    await expectStatus(tab, 'paused', 'the debug run')
    await expectAllRefused(request, testId, name, RUN_HELD)
    await expectStatus(tab, 'paused', 'the pause was not touched')
  })
})

test('unsaved work refuses all four authoring tools with the words for another editor', async ({ browser, request }) => {
  const name = seedName('held by edits')
  const testId = await createByRecipe(name, [log('Only')])
  const dirty: boolean[] = []
  const tab = await openTab(browser, track, `/workbench?editTest=${testId}`, (page) => {
    page.on('websocket', (socket) => {
      socket.on('framesent', ({ payload }) => {
        if (String(payload).includes('"draft_state"')) dirty.push(String(payload).includes('"dirty":true'))
      })
    })
  })
  await waitUntilHeld(request)
  await dragPaletteItemToCanvas(tab, 'delay', { x: 400, y: 400 })
  await expect(nodes(tab)).toHaveCount(2)
  await expect.poll(() => dirty.at(-1), { message: 'the tab reports its unsaved work' }).toBe(true)
  await expectAllRefused(request, testId, name, EDITOR_HELD)
  await expect(nodes(tab), 'the unsaved Block is still there').toHaveCount(2)
})

/** What the assistant does beside its own watched build. */
const BESIDE = {
  'a fast create': async (_tab: Page, _request: APIRequestContext, session: ToolSession): Promise<void> => {
    const created = await session.call('create_test_from_recipe', { recipe: recipe(seedName('created beside build'), [log('Quick')]) })
    expect(created.payload.created, JSON.stringify(created.payload)).toBe(true)
    testIds.push(String(created.payload.test_id))
  },
  'a run': async (tab: Page, request: APIRequestContext, session: ToolSession, runId: string): Promise<void> => {
    const run = await session.call('start_execution', { entity_type: 'test', ref: runId, environment: E2E_ENV_NAME })
    expect(run.isError, JSON.stringify(run.payload)).toBe(false)
    expect(run.payload.mirrored, 'the run shows nowhere in the Workbench').toBe(false)
    await expect(tab.locator(SEL.bannerMcp)).toContainText('building live')
    expect((await ownershipState(request)).run ?? null, 'it is not announced').toBeNull()
    expect(await waitForRunEnd(request, String(run.payload.execution_id))).toBe('passed')
  },
}

for (const [during, act] of Object.entries(BESIDE)) {
  test(`an assistant's watched build goes on to its save through ${during} of its own`, async ({ browser, request }) => {
    const runId = await createByRecipe(seedName('run beside build'), [log('Beside'), { delay: 1_000 }])
    const builtName = seedName('own watched build')
    const steps = Array.from({ length: 24 }, (_, index) => log(`Built ${index + 1}`))
    const tab = await openTab(browser, track)
    await waitUntilHeld(request)
    const session = openToolSession(MCP_PORT, CLAUDE_CODE)
    sessions.push(session)
    const build = session.call('build_test_from_recipe', { recipe: recipe(builtName, steps) })
    await expect(tab.locator(SEL.bannerMcp)).toContainText('building live', { timeout: 20_000 })
    await expect.poll(() => nodes(tab).count()).toBeGreaterThan(1)

    await act(tab, request, session, runId)
    expect((await ownershipState(request)).holder?.kind, 'the assistant still holds the session').toBe('mcp')
    await expect(tab.locator(SEL.bannerMcp)).toContainText('building live')
    const built = await build
    expect(built.payload.built, JSON.stringify(built.payload)).toBe(true)
    const builtId = String(built.payload.test_id)
    testIds.push(builtId)
    expect(await labelsOf(request, builtId)).toHaveLength(steps.length)
    await test.step('the session goes back to the tab, bound to the built Test', async () => {
      await expect(tab.locator(SEL.banner)).toHaveCount(0, { timeout: 15_000 })
      await expect(testNameOnCanvas(tab)).toContainText(builtName)
      await expect(nodes(tab)).toHaveCount(steps.length)
      await expect(runStatus(tab)).toHaveAttribute('data-status', 'idle')
    })
  })
}

test("a fast amend during the assistant's own run leaves the run on screen, and the tab then reads the open Test again", async ({ browser, request }) => {
  const name = seedName('amended in own run')
  const flow = [log('Before'), { delay: 9_000 }, log('After')]
  const testId = await createByRecipe(name, flow)
  const tab = await openTab(browser, track, `/workbench?editTest=${testId}`)
  await waitUntilHeld(request)
  await expect(nodes(tab)).toHaveCount(3)
  const session = openToolSession(MCP_PORT, CLAUDE_CODE)
  sessions.push(session)
  const run = await session.call('start_execution', { entity_type: 'test', ref: testId, environment: E2E_ENV_NAME })
  expect(run.payload.mirrored, JSON.stringify(run.payload)).toBe(true)
  await expect(tab.locator(SEL.bannerMcp)).toContainText('read-only, running live', { timeout: 15_000 })

  const amended = await session.call('amend_test_from_recipe', { test_ref: testId, recipe: recipe(name, [...flow, log('Added')]) })
  expect(amended.payload.amended, JSON.stringify(amended.payload)).toBe(true)
  await test.step('the run stays on screen under the assistant', async () => {
    expect((await ownershipState(request)).holder?.kind, 'the assistant still holds the session').toBe('mcp')
    await expect(tab.locator(SEL.bannerMcp)).toContainText('read-only, running live')
    await expectStatus(tab, 'running', 'the tab')
    expect((await ownershipState(request)).run?.test_id).toBe(testId)
  })
  expect(await waitForRunEnd(request, String(run.payload.execution_id))).toBe('passed')
  await test.step('back in the session, the tab holds the Test as amended, saved', async () => {
    await expect(tab.locator(SEL.banner)).toHaveCount(0, { timeout: 15_000 })
    await expect(nodes(tab)).toHaveCount(4)
    await expect(nodes(tab).filter({ hasText: 'Added' })).toHaveCount(1)
    await expect(tab.getByTestId('toolbar-save-button')).toBeDisabled()
    expect(await labelsOf(request, testId)).toHaveLength(4)
  })
})
