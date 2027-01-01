/** Several Workbench tabs on one run: seed it, start it, hand the session over, and read what each tab shows of it (REQ-5.2.7.15, REQ-5.2.7.16). */

import type { Browser, BrowserContext, Locator } from '@playwright/test'
import { expect, type APIRequestContext, type Page } from './playwright-fixtures'
import { waitForCanvasLoad } from './canvas'
import { BACKEND_PORT, BACKEND_URL, E2E_ENV_NAME, FRONTEND_URL } from './config'
import { holdBlock, logLine, seedChain } from './console-seed'
import { consoleRows, ensureConsoleOpen } from './console-panel'
import { setterBlock, type Rec } from './fn-block'
import { getLogTexts } from './log-reader'
import { callTool, enableMcpUntilRestart, type McpClientInfo } from './mcp'
import { SEL, resetOwnership } from './ownership'
import { expandVariableManager, variableRow } from './variable-create'
import { chooseEnvironmentForSetup } from './workbench'

export const MCP_PORT = Number(BACKEND_PORT) + 765
export const CLAUDE_CODE: McpClientInfo = { name: 'claude-code', title: 'Claude Code' }
export const STOP_BUTTON = '[data-testid="action-stop-button"]'

/** The one Console line of a run that a restart of WAVE cut off (REQ-3.2.1.1). */
export const RESTART_LINE = 'WAVE run was interrupted (backend restart). Workflow is stopped'

/** The variable the followed Test changes in its second Block. */
export const PROGRESS = 'follow_progress'

export type Track = (context: BrowserContext) => void

/** The Blocks of a followed Test: a line, a variable, then `holds` times a pause and a line. */
export function followedNodes(tag: string, holds: number[]): Rec[] {
  return [
    logLine(`${tag}-log-0`, `${tag}-line-0`),
    setterBlock(`${tag}-set`, `${tag}-set`, { [PROGRESS]: "'halfway'" }, { expressionRows: [PROGRESS] }),
    ...holds.flatMap((ms, index) => [
      holdBlock(`${tag}-hold-${index + 1}`, ms),
      logLine(`${tag}-log-${index + 1}`, `${tag}-line-${index + 1}`),
    ]),
  ]
}

export const FOLLOWED_VARIABLES: Rec = { [PROGRESS]: { value: 'before', type: 'string', scope: 'test' } }

export interface FollowedTest {
  id: string
  name: string
  tag: string
  blocks: string[]
  lines: string[]
}

/** Save a followed Test and prove it validates clean. */
export async function seedFollowed(
  request: APIRequestContext,
  name: string,
  tag: string,
  holds: number[],
  extra: Rec[] = [],
): Promise<FollowedTest> {
  const nodes = [...followedNodes(tag, holds), ...extra]
  return {
    id: await seedChain(request, name, nodes, FOLLOWED_VARIABLES),
    name,
    tag,
    blocks: nodes.map((node) => String(node.id)),
    lines: [0, ...holds.map((_, index) => index + 1)].map((index) => `${tag}-line-${index}`),
  }
}

/** Free the Workbench: no holder, and no session of an earlier run. */
export async function freeWorkbench(request: APIRequestContext): Promise<void> {
  await resetOwnership(request)
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
}

/** Open a tab of its own person at `path`; `prepare` sees the page before it loads. */
export async function openTab(
  browser: Browser,
  track: Track,
  path = '/workbench',
  prepare?: (page: Page) => Promise<void> | void,
): Promise<Page> {
  const context = await browser.newContext({ baseURL: FRONTEND_URL })
  track(context)
  const page = await context.newPage()
  await prepare?.(page)
  await page.goto(path)
  await waitForCanvasLoad(page)
  return page
}

export const runStatus = (page: Page): Locator => page.getByTestId('workflow-status')
export const block = (page: Page, id: string): Locator => page.getByTestId(`workflow-node-${id}`)
export const stopButton = (page: Page): Locator => page.locator(STOP_BUTTON)
export const testNameOnCanvas = (page: Page): Locator => page.getByTestId('breadcrumb-path')
/** Every Block on the canvas that shows a run state. */
export const paintedBlocks = (page: Page): Locator =>
  page.locator('[data-testid^="workflow-node-"][data-nodetype][data-execution-status]')

export async function expectStatus(page: Page, status: string, what: string, timeout = 15_000): Promise<void> {
  await expect(runStatus(page), what).toHaveAttribute('data-status', status, { timeout })
}

export async function expectBlock(page: Page, id: string, status: string, what: string, timeout = 15_000): Promise<void> {
  await expect(block(page, id), `${what}: ${id}`).toHaveAttribute('data-execution-status', status, { timeout })
}

/** The tab shows the run live and has its controls. */
export async function expectHolderOfRun(page: Page, what: string): Promise<void> {
  await expectStatus(page, 'running', `${what} shows the run`)
  await expect(stopButton(page), `${what} has Stop`).toBeVisible()
  await expect(page.locator(SEL.banner), `${what} has no banner`).toHaveCount(0)
}

/** The tab shows the run live, read-only. */
export async function expectWatcherOfRun(page: Page, what: string): Promise<void> {
  await expect(page.locator(SEL.banner), `${what} watches`).toContainText('read-only, running live', { timeout: 15_000 })
  await expect(stopButton(page), `${what} has no Stop`).toHaveCount(0)
  await expect(page.locator(SEL.envSelector), `${what} reads the run's Environment`).toContainText('Env:')
  await expect(page.locator(SEL.envSelector), `${what} names the run's Environment`).toContainText(E2E_ENV_NAME)
}

/** The tab shows a passed run whole: verdict, every Block, the variable and every line. */
export async function expectWholeResult(page: Page, test: FollowedTest, what: string, timeout = 30_000): Promise<void> {
  await expectStatus(page, 'passed', `${what} reads the run's end`, timeout)
  for (const id of test.blocks) await expectBlock(page, id, 'success', what)
  await expect
    .poll(async () => (await getLogTexts(page)).filter((text) => test.lines.includes(text)), {
      timeout: 15_000,
      message: `${what} has every line of the run once, in order`,
    })
    .toEqual(test.lines)
  await expandVariableManager(page)
  await expect(
    variableRow(page, PROGRESS).locator('[data-testid^="variable-value-"]'),
    `${what} shows the value the run gave`,
  ).toContainText('halfway')
}

/** The tab shows nothing of any run. */
export async function expectNoRunShown(page: Page, what: string): Promise<void> {
  await expectStatus(page, 'idle', `${what} is Idle`)
  await expect(paintedBlocks(page), `${what}: no Block has a run state`).toHaveCount(0)
  await expect(page.getByTestId('node-run-state-badge'), `${what}: no badge`).toHaveCount(0)
  await ensureConsoleOpen(page)
  await expect(consoleRows(page), `${what}: the Console is empty`).toHaveCount(0)
}

/** Choose the E2E Environment and press Run in the toolbar; the run may end at any time after. */
export async function startRunHere(page: Page): Promise<void> {
  await chooseEnvironmentForSetup(page)
  await page.getByTestId('run-button').click()
}

/** startRunHere for a run that lasts long enough to be seen running. */
export async function pressRun(page: Page): Promise<void> {
  await startRunHere(page)
  await expectStatus(page, 'running', 'the run began')
}

/** Start a tracked run of a Test as an assistant; returns the tool's answer. */
export async function startAssistantRun(
  page: Page,
  testId: string,
  environment = E2E_ENV_NAME,
): Promise<{ executionId: string; mirrored: boolean }> {
  await enableMcpUntilRestart(page, MCP_PORT)
  const result = callTool(MCP_PORT, 'start_execution', { entity_type: 'test', ref: testId, environment }, CLAUDE_CODE)
  expect(result.isError, JSON.stringify(result.payload)).toBe(false)
  return { executionId: String(result.payload.execution_id), mirrored: result.payload.mirrored === true }
}

/** A person takes the session over from another person, who hands it over. */
export async function takeOverByApproval(taker: Page, holder: Page): Promise<void> {
  await taker.locator(SEL.takeOver).click()
  await holder
    .getByRole('alertdialog', { name: 'Another session wants to take over' })
    .getByRole('button', { name: 'Hand over' })
    .click()
  await taker
    .getByRole('alertdialog', { name: 'You now hold the session' })
    .getByRole('button', { name: 'Start editing' })
    .click()
  await expect(taker.locator(SEL.banner)).toHaveCount(0)
  await expect(holder.locator(SEL.bannerPerson)).toBeVisible()
}

/** A person takes the session over from an assistant, which is granted at once. */
export async function takeOverFromAssistant(taker: Page): Promise<void> {
  await expect(taker.locator(SEL.bannerMcp)).toBeVisible({ timeout: 15_000 })
  await taker.locator(SEL.takeOver).click()
  await expect(taker.locator(SEL.banner)).toHaveCount(0, { timeout: 10_000 })
}

/** Open a Test by its name on the Tests list, reached by the menu, and answer the question about the finished run when it comes. */
export async function openNextFromList(page: Page, test: { id: string; name: string }): Promise<void> {
  await page.getByTestId('sidebar').getByRole('link', { name: 'Tests', exact: true }).click()
  await page.locator('[data-testid="search-input"] input').fill(test.name)
  await page.locator(`[data-testid="test-row"][data-row-id="${test.id}"] [data-testid="test-name"]`).click()
  const question = page.getByTestId('switch-test-dialog')
  await expect(question.or(testNameOnCanvas(page))).toBeVisible()
  if (await question.isVisible()) await question.getByRole('button', { name: 'Reset & Open New', exact: true }).click()
  await waitForCanvasLoad(page)
  await expect(testNameOnCanvas(page)).toContainText(test.name)
}

/** Press Stop and answer its question with an immediate stop. */
export async function stopRun(page: Page): Promise<void> {
  await stopButton(page).click()
  await expect(page.getByTestId('stop-confirmation-dialog')).toBeVisible()
  await page.getByTestId('stop-confirm-immediate').click()
}
