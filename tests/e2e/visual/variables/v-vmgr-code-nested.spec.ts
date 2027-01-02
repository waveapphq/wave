/** V-VMGR-CODE-NESTED: both Code views indent nested maps and lists at their depth (REQ-3.1.3.19, VMGR-29). */

import {
  test,
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from '../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../helpers/canvas'
import { BACKEND_URL } from '../../helpers/config'
import {
  cancelWindow,
  closeValueEditor,
  expandVariableManager,
  openEditWindow,
  openValueEditor,
  replaceValueEditorCode,
  saveValueEditor,
  saveWindow,
  setValueEditorView,
  valueEditorCode,
  valueField,
  variableRow,
  writeValueEditor,
  type WindowValueView,
} from '../../helpers/variable-create'
import { saveTest } from '../../helpers/workbench'

type Rec = Record<string, unknown>

const TRACE: Rec = {
  tls: {},
  timing: { dns_ms: 0, connect_ms: 2, total_ms: 5 },
  hops: [{ kind: 'final', request: { method: 'GET', headers: ['accept', 'host'] } }],
  sizes: { request_body: 0, response: 93 },
}
const TRACE_TYPES = { tls: 'map', timing: 'map', hops: 'array', sizes: 'map' }

const HOP_LIST: unknown[] = [
  { kind: 'final', request: { method: 'GET', ok: true } },
  ['x', 'y'],
  'plain',
]
const HOP_LIST_TYPES = ['map', 'array', 'string']

const TRACE_SAVED: Rec = {
  tls: { version: 'TLSv1.3', alpn: ['h2', 'http/1.1'] },
  timing: { dns_ms: 1, total_ms: 7 },
  hops: [{ kind: 'redirect', response: { status: 301, headers: { location: '/next' } } }],
  sizes: { request_body: 12, response: 40 },
}

const HOP_LIST_CURRENT: unknown[] = [
  { kind: 'edited', request: { method: 'POST', tags: ['a', 'b'] } },
  [['deep', 1], { inner: [] }],
  'changed',
]

/** The Code text a value takes: two-space indent at every depth. */
function prettyLines(value: unknown): string[] {
  return JSON.stringify(value, null, 2).split('\n')
}

/** The one-line field text of a list or map: `, ` between items, `: ` after keys. */
function lineText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => lineText(item)).join(', ')}]`
  if (value !== null && typeof value === 'object') {
    const members = Object.entries(value).map(([key, entry]) => `${JSON.stringify(key)}: ${lineText(entry)}`)
    return `{${members.join(', ')}}`
  }
  return JSON.stringify(value)
}

const nestedElement = (item: unknown): unknown =>
  typeof item === 'string' && /^\s*[[{]/.test(item) ? JSON.parse(item) : item

/** A stored list or map with each nested element kept as JSON text read as its structure. */
function realized(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(nestedElement)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, nestedElement(item)]))
  }
  return value
}

function seedTest(label: string): Rec {
  return {
    name: `V-VMGR-CODE-NESTED ${label} ${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    version: '1.0.0',
    description: 'A map and a list variable that hold nested maps and lists, for the Code views. The spec never runs it.',
    variables: {
      trace: { type: 'map', scope: 'test', value: TRACE, elementTypes: TRACE_TYPES },
      hop_list: { type: 'array', scope: 'test', value: HOP_LIST, elementTypes: HOP_LIST_TYPES },
    },
    workflow: {
      nodes: [
        {
          id: 'log-1',
          type: 'workflowNode',
          position: { x: 320, y: 200 },
          data: {
            label: 'Log',
            elementType: 'log',
            nodeType: 'plugin',
            category: 'system',
            version: '1.0.0',
            description: 'Code Anchor',
            hasNewerVersion: false,
            expressionFields: [],
            templateFields: [],
            config: {
              values: { message: 'v-vmgr-code-nested anchor', level: 'INFO' },
              outputBindings: {},
              profileBindings: [],
            },
          },
          measured: { width: 120, height: 62 },
        },
      ],
      edges: [{ id: 'e1', source: 'start-node', target: 'log-1', type: 'default' }],
    },
  }
}

const createdTests: string[] = []

async function createTest(request: APIRequestContext, label: string): Promise<string> {
  const resp = await request.post(`${BACKEND_URL}/tests`, { data: seedTest(label) })
  const body = await resp.json().catch(() => null)
  expect(resp.ok(), `POST /tests failed: ${resp.status()} - ${JSON.stringify(body)}`).toBeTruthy()
  const id = (body.data?.id ?? body.id) as string
  createdTests.push(id)
  return id
}

async function storedVariables(request: APIRequestContext, testId: string): Promise<Record<string, Rec>> {
  const resp = await request.get(`${BACKEND_URL}/tests/${testId}`)
  expect(resp.ok(), `GET /tests/${testId} failed: ${resp.status()}`).toBeTruthy()
  return ((await resp.json()).data as { variables: Record<string, Rec> }).variables
}

async function openSeeded(page: Page, testId: string): Promise<void> {
  await page.request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => {})
  await page.goto(`/workbench?editTest=${testId}`)
  await page.evaluate(() => localStorage.clear())
  await page.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(page)
  await expandVariableManager(page)
}

const watcherFor = (page: Page, name: string): Locator =>
  page.getByRole('dialog', { name, exact: true, includeHidden: true })

/** Open a row's watcher in `mode` and switch it to the Code view; returns the watcher. */
async function openWatcherCode(page: Page, name: string, mode?: 'Initial' | 'Current'): Promise<Locator> {
  const row = variableRow(page, name)
  await row.hover()
  await row.locator('[data-testid^="expand-button-"]').click()
  const watcher = watcherFor(page, name)
  await expect(watcher).toBeVisible()
  if (mode) {
    const pill = watcher.locator('[data-testid="mode-dropdown"]')
    await pill.click()
    await page.getByRole('option', { name: mode, exact: true }).click()
    await expect(pill).toContainText(mode)
  }
  const view = watcher.locator('[data-testid="view-dropdown"]')
  await view.click()
  await page.getByRole('option', { name: 'Code', exact: true }).click()
  await expect(view).toContainText('Code')
  await expect(watcher.locator('[data-testid="code-body"]')).toBeVisible()
  return watcher
}

async function closeWatcher(page: Page, name: string): Promise<void> {
  await page.locator(`button[aria-label="Close inspector for ${name}"]`).click()
  await expect(watcherFor(page, name)).toHaveCount(0)
}

const watcherCode = (watcher: Locator): Locator => watcher.locator('[data-testid="code-body"] .cm-content')

/** The editor's lines as written, leading spaces kept. */
async function codeLines(code: Locator): Promise<string[]> {
  return code.locator('.cm-line').allTextContents()
}

/** Open the Edit window's value in the "Edit value" sheet, Code view; returns the window and the sheet. */
async function openSheetCode(
  page: Page,
  name: string,
  view: WindowValueView,
): Promise<{ win: Locator; sheet: Locator }> {
  const win = await openEditWindow(page, name, { view })
  const sheet = await openValueEditor(page, win)
  await setValueEditorView(page, sheet, 'Code')
  return { win, sheet }
}

const oneLineField = (win: Locator): Locator => valueField(win).locator('input:not([data-testid])')

test.describe('V-VMGR-CODE-NESTED: nested values in the Code views', () => {
  let readTestId = ''

  test.beforeAll(async ({ request }) => {
    readTestId = await createTest(request, 'read')
  })

  test.afterAll(async ({ request }) => {
    for (const id of createdTests) {
      const resp = await request.delete(`${BACKEND_URL}/tests/${id}`)
      expect([200, 204, 404], `DELETE /tests/${id}`).toContain(resp.status())
    }
  })

  test('watcher and edit window Code views indent nested maps and lists of the seeded values', async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000)
    const stored = await storedVariables(request, readTestId)
    expect(stored.trace.value, 'the seeded map reads back').toEqual(TRACE)
    expect(stored.trace.elementTypes, 'the seeded map keeps its element types').toEqual(TRACE_TYPES)
    expect(stored.hop_list.value, 'the seeded list reads back').toEqual(HOP_LIST)
    expect(stored.hop_list.elementTypes, 'the seeded list keeps its element types').toEqual(HOP_LIST_TYPES)

    await openSeeded(page, readTestId)

    const traceWatcher = await openWatcherCode(page, 'trace')
    await expect(traceWatcher.locator('[data-testid="inspect-metric"]')).toHaveText('4 keys')
    const traceLines = () => codeLines(watcherCode(traceWatcher))
    await expect.poll(traceLines, { message: 'the map watcher indents nested values' }).toEqual(prettyLines(TRACE))
    await closeWatcher(page, 'trace')

    const listWatcher = await openWatcherCode(page, 'hop_list')
    await expect(listWatcher.locator('[data-testid="inspect-metric"]')).toHaveText('3 items')
    const listLines = () => codeLines(watcherCode(listWatcher))
    await expect.poll(listLines, { message: 'the list watcher indents nested values' }).toEqual(prettyLines(HOP_LIST))
    await closeWatcher(page, 'hop_list')

    for (const [name, value] of [
      ['trace', TRACE],
      ['hop_list', HOP_LIST],
    ] as const) {
      const { win, sheet } = await openSheetCode(page, name, 'Initial')
      const sheetLines = () => codeLines(valueEditorCode(sheet))
      const message = `the edit Code view of ${name} indents nested values`
      await expect.poll(sheetLines, { message }).toEqual(prettyLines(value))
      await closeValueEditor(page, sheet)
      await expect(oneLineField(win), `the field of ${name} stays one line`).toHaveValue(lineText(value))
      await cancelWindow(page, win)
    }
  })

  test('nested values stay indented after a save, a Current edit and a reload', async ({ page, request }) => {
    test.setTimeout(120_000)
    const testId = await createTest(request, 'save')
    await openSeeded(page, testId)

    const edit = await openSheetCode(page, 'trace', 'Initial')
    await replaceValueEditorCode(page, edit.sheet, JSON.stringify(TRACE_SAVED, null, 2))
    await saveValueEditor(edit.sheet)
    await closeValueEditor(page, edit.sheet)
    await expect(oneLineField(edit.win), 'the field stays one line').toHaveValue(lineText(TRACE_SAVED))
    await saveWindow(page, edit.win)
    await saveTest(page)
    const stored = await storedVariables(request, testId)
    expect(realized(stored.trace.value), 'the saved map reads back').toEqual(TRACE_SAVED)

    const savedWatcher = await openWatcherCode(page, 'trace', 'Initial')
    const savedLines = () => codeLines(watcherCode(savedWatcher))
    await expect.poll(savedLines, { message: 'the watcher indents the saved value' }).toEqual(prettyLines(TRACE_SAVED))
    await closeWatcher(page, 'trace')

    const reopened = await openSheetCode(page, 'trace', 'Initial')
    await expect
      .poll(() => codeLines(valueEditorCode(reopened.sheet)), { message: 'the edit Code view indents the saved value' })
      .toEqual(prettyLines(TRACE_SAVED))
    await closeValueEditor(page, reopened.sheet)
    await cancelWindow(page, reopened.win)

    const current = await openEditWindow(page, 'hop_list', { view: 'Current' })
    await writeValueEditor(page, current, JSON.stringify(HOP_LIST_CURRENT, null, 2))
    await expect(oneLineField(current), 'the Current field stays one line').toHaveValue(lineText(HOP_LIST_CURRENT))
    await saveWindow(page, current)

    const currentWatcher = await openWatcherCode(page, 'hop_list', 'Current')
    await expect
      .poll(() => codeLines(watcherCode(currentWatcher)), { message: 'the watcher indents the Current edit' })
      .toEqual(prettyLines(HOP_LIST_CURRENT))
    await closeWatcher(page, 'hop_list')

    const currentSheet = await openSheetCode(page, 'hop_list', 'Current')
    await expect
      .poll(() => codeLines(valueEditorCode(currentSheet.sheet)), {
        message: 'the Current tab Code view indents the Current edit',
      })
      .toEqual(prettyLines(HOP_LIST_CURRENT))
    await closeValueEditor(page, currentSheet.sheet)
    await cancelWindow(page, currentSheet.win)

    await page.reload()
    await waitForCanvasLoad(page)
    await expandVariableManager(page)

    const reloadedWatcher = await openWatcherCode(page, 'trace', 'Initial')
    await expect
      .poll(() => codeLines(watcherCode(reloadedWatcher)), { message: 'the watcher indents the saved value after a reload' })
      .toEqual(prettyLines(TRACE_SAVED))
    await closeWatcher(page, 'trace')

    const reloadedSheet = await openSheetCode(page, 'trace', 'Initial')
    await expect
      .poll(() => codeLines(valueEditorCode(reloadedSheet.sheet)), {
        message: 'the edit Code view indents the saved value after a reload',
      })
      .toEqual(prettyLines(TRACE_SAVED))
    await closeValueEditor(page, reloadedSheet.sheet)
    await expect(oneLineField(reloadedSheet.win), 'the field stays one line after a reload').toHaveValue(
      lineText(TRACE_SAVED),
    )
    await cancelWindow(page, reloadedSheet.win)
  })
})
