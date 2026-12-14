/** V-LAYOUT-VARIABLE-WINDOWS: the View of a watcher and of the Edit value window, and the PARAMETERS and VARIABLES groups, come back in the tab; Mode and Format start over (REQ-5.2.1.50, VMGR-28, VMGR-39, SHELL-9). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { localFunctionBlock, logBlock } from '../../../helpers/fn-block'
import { createValidTest, openTest, startEdge } from '../../../helpers/fn-seed'
import { leaveWorkbenchAndReturn, reloadWorkbench } from '../../../helpers/layout-kept'
import { deleteEntities, uniqueName } from '../../../helpers/tracked-run'
import {
  cancelWindow,
  closeValueEditor,
  openEditWindow,
  openValueEditor,
  setValueEditorView,
  setValueView,
  valueSwitch,
  variableRow,
} from '../../../helpers/variable-create'
import { digIn } from '../../../helpers/workbench'

const FUNCTION_ID = 'layout-fn'

let testId = ''

test.beforeAll(async ({ request }) => {
  testId = await createValidTest(request, {
    name: uniqueName('zz-layout-windows'),
    nodes: [
      localFunctionBlock(
        FUNCTION_ID,
        'Layout Function',
        {
          nodes: [logBlock('layout-fn-log', 'Log local', 'local_note')],
          edges: [startEdge('layout-fn-log')],
          inputs: [{ name: 'greeting', type: 'string', required: false, default: 'hello' }],
          variables: [{ name: 'local_note', type: 'string', value: 'inside' }],
        },
        { position: { x: 400, y: 200 } },
      ),
    ],
    edges: [startEdge(FUNCTION_ID)],
    variables: {
      regions: { type: 'array', value: ['north', 'south'] },
      zones: { type: 'array', value: ['a', 'b'] },
      total: { type: 'integer', value: '1 + 2', isExpression: true },
      welcome: { type: 'string', value: 'Hello {{note}}!', isTemplate: true },
      note: { type: 'string', value: '{"id": 1}' },
    },
  })
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { tests: [testId] })
})

const watcherOf = (page: Page, name: string): Locator => page.getByRole('dialog', { name, exact: true })
const viewPill = (win: Locator): Locator => win.getByTestId('view-dropdown')
const modePill = (win: Locator): Locator => win.getByTestId('mode-dropdown')
const formatPill = (win: Locator): Locator => win.getByTestId('format-dropdown')

async function openWatcher(page: Page, name: string): Promise<Locator> {
  const row = variableRow(page, name)
  await row.hover()
  await row.getByRole('button', { name: `Inspect ${name}`, exact: true }).click()
  const watcher = watcherOf(page, name)
  await expect(watcher).toBeVisible()
  return watcher
}

async function closeWatcher(page: Page, name: string): Promise<void> {
  await watcherOf(page, name).getByLabel(`Close inspector for ${name}`).click()
  await expect(watcherOf(page, name)).toHaveCount(0)
}

async function pick(page: Page, pill: Locator, option: string): Promise<void> {
  await pill.click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await expect(pill).toHaveText(option)
}

/** Open a watcher, read its View, and close it. */
async function viewOf(page: Page, name: string): Promise<string> {
  const watcher = await openWatcher(page, name)
  const view = (await viewPill(watcher).innerText()).trim()
  await closeWatcher(page, name)
  return view
}

/** Open the Edit value window of a variable, hand it to `work`, and close both windows with nothing changed. */
async function withValueEditor(page: Page, name: string, work: (sheet: Locator) => Promise<void>): Promise<void> {
  const win = await openEditWindow(page, name)
  const sheet = await openValueEditor(page, win)
  await work(sheet)
  await closeValueEditor(page, sheet)
  await cancelWindow(page, win)
}

test.describe('V-LAYOUT-VARIABLE-WINDOWS: the variable windows come back as they were left', () => {
  test('a watcher opens in the View picked last for its variable, after a leave and a reload too; another variable keeps its own', async ({
    page,
  }) => {
    await openTest(page, testId)
    const picks = [
      { name: 'regions', first: 'Visual', picked: 'Code' },
      { name: 'total', first: 'Last Evaluated', picked: 'Expression' },
      { name: 'welcome', first: 'Rendered', picked: 'Template' },
    ]
    for (const { name, first, picked } of picks) {
      await test.step(`${name}: ${picked} comes back`, async () => {
        const watcher = await openWatcher(page, name)
        await expect(viewPill(watcher), 'the first opening').toHaveText(first)
        await pick(page, viewPill(watcher), picked)
        await closeWatcher(page, name)
        expect(await viewOf(page, name), `${name} opened again`).toBe(picked)
      })
    }
    expect(await viewOf(page, 'zones'), 'a variable whose View was never picked').toBe('Visual')

    await leaveWorkbenchAndReturn(page)
    for (const { name, picked } of picks) expect(await viewOf(page, name), `${name} after leaving`).toBe(picked)
    await reloadWorkbench(page)
    for (const { name, picked } of picks) expect(await viewOf(page, name), `${name} after a reload`).toBe(picked)
    expect(await viewOf(page, 'zones'), 'the other variable after a reload').toBe('Visual')
  })

  test('the Edit value window opens in the view picked last, for every variable and after a reload', async ({ page }) => {
    await openTest(page, testId)
    await withValueEditor(page, 'regions', async (sheet) => {
      await expect(viewPill(sheet), 'the first opening').toHaveText('Visual')
      await setValueEditorView(page, sheet, 'Code')
    })
    await withValueEditor(page, 'regions', async (sheet) => {
      await expect(viewPill(sheet), 'opened again').toHaveText('Code')
    })
    await withValueEditor(page, 'zones', async (sheet) => {
      await expect(viewPill(sheet), 'one choice for every variable').toHaveText('Code')
    })
    await reloadWorkbench(page)
    await withValueEditor(page, 'regions', async (sheet) => {
      await expect(viewPill(sheet), 'after a reload').toHaveText('Code')
      await setValueEditorView(page, sheet, 'Visual')
    })
    await withValueEditor(page, 'zones', async (sheet) => {
      await expect(viewPill(sheet), 'Visual picked again').toHaveText('Visual')
    })
  })

  test('PARAMETERS and VARIABLES inside a Function come back open or closed, after a leave and a reload too', async ({ page }) => {
    await openTest(page, testId)
    const group = (name: 'parameters' | 'variables') => page.getByTestId(`var-group-${name}-trigger`)
    await digIn(page, FUNCTION_ID)
    await expect(group('parameters')).toHaveAttribute('aria-expanded', 'true')
    await expect(group('variables')).toHaveAttribute('aria-expanded', 'true')
    await group('parameters').click()
    await expect(variableRow(page, 'greeting'), 'the closed group hides its rows').toBeHidden()

    for (const way of [
      { what: 'after leaving', go: () => leaveWorkbenchAndReturn(page) },
      { what: 'after a reload', go: () => reloadWorkbench(page) },
    ]) {
      await test.step(way.what, async () => {
        await way.go()
        const inside = group('variables')
        const block = page.getByTestId(`workflow-node-${FUNCTION_ID}`)
        await expect(inside.or(block).first(), 'the canvas shows the Function or its body').toBeVisible()
        if (await block.isVisible()) await digIn(page, FUNCTION_ID)
        await expect(inside, `${way.what}: VARIABLES`).toHaveAttribute('aria-expanded', 'true')
        await expect(group('parameters'), `${way.what}: PARAMETERS`).toHaveAttribute('aria-expanded', 'false')
      })
    }
  })

  test('Compare and Format of a watcher, and Current of the Edit variable window, start over at each opening', async ({ page }) => {
    await openTest(page, testId)

    const compared = await openWatcher(page, 'regions')
    await expect(modePill(compared)).toHaveText('Current')
    await pick(page, modePill(compared), 'Compare')
    await closeWatcher(page, 'regions')
    await expect(modePill(await openWatcher(page, 'regions')), 'the watcher is back on Current').toHaveText('Current')
    await closeWatcher(page, 'regions')

    const formatted = await openWatcher(page, 'note')
    const auto = (await formatPill(formatted).innerText()).trim()
    await pick(page, formatPill(formatted), 'YAML')
    await closeWatcher(page, 'note')
    await expect(formatPill(await openWatcher(page, 'note')), 'Format is back on the detected one').toHaveText(auto)
    await closeWatcher(page, 'note')

    const win = await openEditWindow(page, 'regions')
    await expect(valueSwitch(win)).toHaveText('Initial')
    await setValueView(page, win, 'Current')
    await cancelWindow(page, win)
    const again = await openEditWindow(page, 'regions')
    await expect(valueSwitch(again), 'the Edit variable window is back on Initial').toHaveText('Initial')
  })
})
