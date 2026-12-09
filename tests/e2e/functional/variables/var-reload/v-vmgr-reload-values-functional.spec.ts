/** V-VMGR-RELOAD-VALUES: a page reload brings back live values and Current edits (REQ-3.2.1.6). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, E2E_ENV_NAME } from '../../../helpers/config'
import {
  cancelWindow,
  expandVariableManager,
  expectWindowValue,
  openEditWindow,
  saveWindow,
  setWindowValue,
  variableRow,
} from '../../../helpers/variable-create'
import {
  expectPausedAt,
  getActiveSessionId,
  getSessionVariables,
  importValidateOpen,
  setBreakpoint,
  startDebugRun,
  stopImmediate,
  waitForStatus,
  type WorkflowStatus,
} from '../var-current-edit/helpers'

const NOT_EVALUATED = '<not evaluated yet>'

function loadFixture(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture.json'), 'utf-8'))
}

const rowValue = (page: Page, name: string): Locator =>
  variableRow(page, name).locator('[data-testid^="variable-value-"]')

const runtimeEye = (page: Page, name: string): Locator =>
  variableRow(page, name).getByRole('button', {
    name: `Toggle runtime / definition view for ${name}`,
    exact: true,
  })

/** Pick the E2E environment, reopening the picker when a re-render closes it, until the toolbar shows it. */
async function pickE2EEnvironment(page: Page): Promise<void> {
  const selector = page.getByTestId('environment-selector')
  const popover = page.getByTestId('environment-popover')
  await expect(selector).toBeEnabled()
  await expect(async () => {
    if (!(await popover.isVisible())) await selector.click({ timeout: 5000 })
    await popover.getByRole('button', { name: E2E_ENV_NAME, exact: true }).first().click({ timeout: 3000 })
    await expect(selector).toHaveText(E2E_ENV_NAME, { timeout: 2000 })
  }).toPass({ timeout: 30_000 })
  await expect(popover).toBeHidden()
}

interface Seeded {
  testId: string
  sessionId: string
}

/** Pause on the Gate after the Setter ran, then give a a Current literal and b a Current expression. */
async function pauseAndEdit(page: Page): Promise<Seeded> {
  const testId = await importValidateOpen(page, loadFixture())
  await pickE2EEnvironment(page)
  await setBreakpoint(page, 'gate')
  await startDebugRun(page)
  await expectPausedAt(page, 'gate')

  await expect(rowValue(page, 'a'), 'the Setter gave a').toHaveText('run')
  await expect(rowValue(page, 'n'), 'the Setter gave n').toHaveText('42')
  await expect(rowValue(page, 'b'), 'nothing read b yet').toHaveText(NOT_EVALUATED)
  await expect(rowValue(page, 'm')).toHaveText('plain')

  const winA = await openEditWindow(page, 'a', { view: 'Current' })
  await expectWindowValue(winA, 'run')
  await setWindowValue(page, winA, 'x')
  await saveWindow(page, winA)
  const winB = await openEditWindow(page, 'b', { view: 'Current' })
  await expectWindowValue(winB, 'len(a)')
  await setWindowValue(page, winB, 'len(a) * 2')
  await saveWindow(page, winB)

  await expect(rowValue(page, 'a'), 'the Current literal edit shows at once').toHaveText('x')
  await expect(rowValue(page, 'b'), 'a Current expression edit waits for a run').toHaveText(NOT_EVALUATED)
  return { testId, sessionId: await getActiveSessionId(page) }
}

async function reloadWorkbench(page: Page, status: WorkflowStatus): Promise<void> {
  await page.reload()
  await waitForCanvasLoad(page)
  await expandVariableManager(page)
  await waitForStatus(page, status)
}

/** The panel on both eyes and the edit window's Current tab show what they showed before the reload. */
async function expectRestored(page: Page): Promise<void> {
  await expect(rowValue(page, 'a'), 'the Current literal edit comes back').toHaveText('x')
  await expect(rowValue(page, 'n'), 'the value the session gave comes back').toHaveText('42')
  await expect(rowValue(page, 'b'), 'the Current expression edit stays unevaluated').toHaveText(NOT_EVALUATED)
  await expect(rowValue(page, 'm'), 'a variable no Block wrote shows its definition').toHaveText('plain')

  const shown: Array<[string, string, string]> = [
    ['a', 'x', 'def'],
    ['n', '42', '5'],
    ['b', NOT_EVALUATED, 'len(a)'],
  ]
  for (const [name, current, definition] of shown) {
    const eye = runtimeEye(page, name)
    await expect(eye, `the eye of ${name} stays enabled`).not.toHaveAttribute('aria-disabled', 'true')
    await variableRow(page, name).hover()
    await eye.click()
    await expect(rowValue(page, name), `${name} on Definition`).toHaveText(definition)
    await eye.click()
    await expect(rowValue(page, name), `${name} back on Current`).toHaveText(current)
  }

  const winA = await openEditWindow(page, 'a', { view: 'Current' })
  await expect(winA.getByTestId('create-kind-select')).toHaveText('Literal')
  await expectWindowValue(winA, 'x')
  await cancelWindow(page, winA)
  const winB = await openEditWindow(page, 'b', { view: 'Current' })
  await expect(winB.getByTestId('create-kind-select')).toHaveText('Expression')
  await expectWindowValue(winB, 'len(a) * 2')
  await cancelWindow(page, winB)
}

/** The session's variables read marks what it gave and the Current expression edit not yet evaluated. */
async function expectSessionMarks(page: Page, sessionId: string): Promise<void> {
  const session = await page.request.get(`${BACKEND_URL}/workbench/session`)
  expect(session.ok(), `GET /workbench/session: ${session.status()}`).toBeTruthy()
  const body = await session.json()
  expect((body.data ?? body).variable_scopes, 'a Test with no Function holds only the Test scope').toEqual([null])
  const variables = (await getSessionVariables(page, sessionId)) as unknown as Record<string, Record<string, unknown>>
  expect(variables.a).toEqual(expect.objectContaining({ value: 'x', given: true, currentEdit: null }))
  expect(variables.n).toEqual(expect.objectContaining({ value: 42, given: true, currentEdit: null }))
  expect(variables.b).toEqual(
    expect.objectContaining({ given: true, currentEdit: { kind: 'expression', source: 'len(a) * 2' } }),
  )
}

test.describe('V-VMGR-RELOAD-VALUES: a reload keeps live values and Current edits', () => {
  let seeded: Seeded | null = null

  test.afterEach(async ({ page }) => {
    await page.request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    if (seeded) await page.request.delete(`${BACKEND_URL}/tests/${seeded.testId}`).catch(() => undefined)
    seeded = null
  })

  test('a reload while paused brings back the panel values, Current edits and the Current tab', async ({ page }) => {
    seeded = await pauseAndEdit(page)
    await reloadWorkbench(page, 'paused')
    expect(await getActiveSessionId(page), 'the reload finds the same session').toBe(seeded.sessionId)
    await expectRestored(page)
    await expectSessionMarks(page, seeded.sessionId)
  })

  test('a reload after Stop brings back the panel values, Current edits and the Current tab', async ({ page }) => {
    seeded = await pauseAndEdit(page)
    await stopImmediate(page)
    await waitForStatus(page, 'stopped')
    await reloadWorkbench(page, 'stopped')
    expect(await getActiveSessionId(page), 'the stopped session is still held').toBe(seeded.sessionId)
    await expectRestored(page)
    await expectSessionMarks(page, seeded.sessionId)
  })
})
