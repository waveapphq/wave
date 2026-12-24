/** V-CONSOLE-MENUS: looks of the console's menus, Runtime Options and the windows that ask before a run's results go (REQ-3.4.2.7, REQ-3.7.2.6, REQ-3.2.1.2, REQ-5.2.1.23). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../helpers/config'
import { elementColor, resolvedColor } from '../../helpers/config-sheet'
import {
  clearSelection,
  consoleHeader,
  consoleRow,
  consoleRows,
  copyLogsButton,
  displaySwitch,
  DISPLAY_OPTIONS,
  downloadLogsButton,
  expectDownloadCounts,
  expectRowMenu,
  logRegion,
  openDisplayOptions,
  openDownloadMenu,
  openRowMenu,
  selectText,
  setShow,
  showSelect,
} from '../../helpers/console-panel'
import {
  createValidTest,
  delayNode,
  logNode,
  openFunctionView,
  openTest,
  publishLibraryFunction,
  startEdge,
  type SeededLibraryFunction,
} from '../../helpers/fn-seed'
import { expectInside, expectNear, rectOf, settled, type Rect } from '../../helpers/list-fields'
import { ensureConsoleOpen } from '../../helpers/log-reader'
import { drawInPictureFont } from '../../helpers/picture-font'
import {
  clickDebug,
  clickRun,
  dontAskAgain,
  expectFileRows,
  expectNoFileRows,
  filesWindow,
  resetChoice,
  resetWindow,
  type ResetChoice,
} from '../../helpers/run-windows'
import {
  closeRuntimeOptions,
  expectOptionsButtonBlue,
  logLevelSelect,
  openRuntimeOptions,
  runtimeOption,
  runtimeOptionsButton,
  setRuntimeOption,
} from '../../helpers/runtime-options'
import { deleteEntities, uniqueName } from '../../helpers/tracked-run'
import { waitForTooltipText } from '../../helpers/tooltip-wait'
import { disableNode, pollRunStatus, selectEnvironment } from '../../helpers/workbench'

const TEST_NAME = uniqueName('Collect logs')
const HOLD_NAME = uniqueName('Hold')
const FUNCTION_NAME = uniqueName('Check order')
// Every level the shared stack's runs write: Run Log Level stays at INFO there.
const WRITTEN = ['INFO', 'WARN', 'ERROR', 'FATAL']
const LEVELS = ['DEBUG', ...WRITTEN]
const OPTIONS = ['Reset State on Run', 'Pause on Errors', 'Pause on First Block'] as const
const FILE_COUNT = 3
const QUESTION_WIDTH = 400

let seeded: { testId: string; holdId: string; fn: SeededLibraryFunction }

const status = (page: Page): Locator => page.getByTestId('workflow-status')
const right = (box: Rect): number => box.x + box.width
const bottom = (box: Rect): number => box.y + box.height

function block(id: string, elementType: string, label: string, y: number, values: Record<string, unknown>): Record<string, unknown> {
  return {
    id,
    type: 'workflowNode',
    position: { x: 400, y },
    data: {
      label,
      elementType,
      nodeType: 'plugin',
      category: elementType === 'sftp' ? 'remote' : 'system',
      version: '1.0.0',
      expressionFields: [],
      templateFields: [],
      config: { values, outputBindings: {}, profileBindings: [] },
    },
    measured: { width: 120, height: 62 },
  }
}

const listFiles = { session_id: 'none', operation: 'list', path: '/var/log/orders', on_error: 'record' }
const writeFile = (at: number): Record<string, unknown> => ({
  operation: 'write',
  path: `artifact://orders-${at}.txt`,
  content: `orders ${at}`,
  if_exists: 'overwrite',
})

/** The Blocks one after another, the first one linked from Start. */
function chain(nodes: Array<Record<string, unknown>>): { nodes: Array<Record<string, unknown>>; edges: Array<Record<string, unknown>> } {
  const ids = nodes.map((node) => String(node.id))
  return {
    nodes,
    edges: [startEdge(ids[0]), ...ids.slice(1).map((id, at) => ({ id: `e-${ids[at]}-${id}`, source: ids[at], target: id }))],
  }
}

/** The family of a color: the hue of a text, icon or button fill, or gray. */
function family(hex: string): 'blue' | 'red' | 'amber' | 'green' | 'gray' | 'other' {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
  const max = Math.max(r, g, b)
  const delta = max - Math.min(r, g, b)
  if (delta < 40) return 'gray'
  let hue = 60 * ((r - g) / delta + 4)
  if (max === r) hue = (60 * ((g - b) / delta) + 360) % 360
  else if (max === g) hue = 60 * ((b - r) / delta + 2)
  if (hue > 200 && hue < 250) return 'blue'
  if (hue < 20 || hue > 340) return 'red'
  if (hue < 60) return 'amber'
  return hue > 90 && hue < 170 ? 'green' : 'other'
}

const textFamily = async (target: Locator): Promise<string> => family(await elementColor(target, 'color'))
const fillFamily = async (page: Page, target: Locator): Promise<string> =>
  family(await resolvedColor(page, await target.evaluate((el) => getComputedStyle(el).backgroundColor)))

/** How many horizontal lines `scope` draws between two heights. */
async function linesBetween(scope: Locator, from: number, to: number): Promise<number> {
  return scope.evaluate(
    (element, range) =>
      Array.from(element.querySelectorAll('*')).filter((child) => {
        const rect = child.getBoundingClientRect()
        if (rect.width < 100) return false
        const inRange = (y: number): boolean => y >= range.from - 1 && y <= range.to + 1
        const style = getComputedStyle(child)
        const thin = rect.height > 0 && rect.height <= 2 && inRange(rect.top)
        const top = Number.parseFloat(style.borderTopWidth) > 0 && inRange(rect.top)
        const end = Number.parseFloat(style.borderBottomWidth) > 0 && inRange(rect.bottom)
        return thin || top || end
      }).length,
    { from, to },
  )
}

/** The parts stand one under the other in this order. */
async function expectTopToBottom(parts: ReadonlyArray<readonly [string, Locator]>): Promise<void> {
  let above: { name: string; box: Rect } | null = null
  for (const [name, part] of parts) {
    const box = await rectOf(part, name)
    if (above) expect(box.y, `${name} stands below ${above.name}`).toBeGreaterThanOrEqual(bottom(above.box) - 1)
    above = { name, box }
  }
}

/** The parts stand one after the other in this order. */
async function expectLeftToRight(parts: ReadonlyArray<readonly [string, Locator]>): Promise<void> {
  let before: { name: string; box: Rect } | null = null
  for (const [name, part] of parts) {
    const box = await rectOf(part, name)
    if (before) expect(box.x, `${name} stands right of ${before.name}`).toBeGreaterThanOrEqual(right(before.box) - 1)
    before = { name, box }
  }
}

/** The last row of an options menu: the gear, Manage Defaults and, with an option off its default, the arrow at the right end. */
async function expectFooter(menu: Locator, last: Locator, changed: boolean): Promise<void> {
  const manage = menu.getByRole('button', { name: 'Manage Defaults', exact: true })
  const restore = menu.getByRole('button', { name: 'Restore Defaults', exact: true })
  await expect(manage).toBeVisible()
  await expect(manage.locator('svg'), 'Manage Defaults has the gear').toHaveCount(1)
  const manageBox = await rectOf(manage, 'Manage Defaults')
  const lastBox = await rectOf(last, 'the last option')
  expect(await linesBetween(menu, bottom(lastBox), manageBox.y), 'a line above Manage Defaults').toBeGreaterThan(0)
  if (!changed) {
    await expect(restore, 'no arrow while every option stands at its default').toHaveCount(0)
    return
  }
  const restoreBox = await rectOf(restore, 'Restore Defaults')
  expectNear(restoreBox.y + restoreBox.height / 2, manageBox.y + manageBox.height / 2, 'the arrow is on the row of Manage Defaults', 2)
  const menuBox = await rectOf(menu, 'the menu')
  expect(right(menuBox) - right(restoreBox), 'the arrow stands at the right end').toBeLessThanOrEqual(16)
}

/** A question window: icon, blue centered title, buttons at the right with the last one filled. */
async function expectQuestion(page: Page, win: Locator, title: string, buttons: string[], fill: 'red' | 'blue'): Promise<void> {
  await expect(win).toBeVisible()
  const box = await rectOf(win, title)
  expectNear(box.width, QUESTION_WIDTH, `${title}: the window's width`)
  const heading = win.getByRole('heading', { name: title, exact: true })
  const headingBox = await rectOf(heading, title)
  expectNear(headingBox.x + headingBox.width / 2, box.x + box.width / 2, `${title}: the title is centered`)
  expect(await textFamily(heading), `${title}: a blue title`).toBe('blue')
  const icon = win.locator('svg').first()
  const iconBox = await rectOf(icon, 'the icon')
  expect(bottom(iconBox), 'the icon stands above the title').toBeLessThanOrEqual(headingBox.y)
  expect(await textFamily(icon), 'the icon has the color of the action').toBe(fill)

  await expect(win.getByRole('button')).toHaveText(buttons)
  await expectLeftToRight(buttons.map((name) => [name, win.getByRole('button', { name, exact: true })] as const))
  const last = win.getByRole('button').last()
  expect(await fillFamily(page, last), `${buttons.at(-1)} is filled`).toBe(fill)
  expect(await fillFamily(page, win.getByRole('button').first()), 'Cancel is not').toBe('gray')
  expect(right(box) - right(await rectOf(last, 'the last button')), 'the buttons end at the right').toBeLessThanOrEqual(33)
}

/** The Reset window's choices in order, each a box with its label over its help line. */
async function expectChoices(page: Page, choices: ReadonlyArray<readonly [ResetChoice, boolean, string]>): Promise<void> {
  const win = resetWindow(page)
  const boxes = choices.map(([name]) => [name, resetChoice(page, name)] as const)
  await expectTopToBottom(boxes)
  const left = (await rectOf(boxes[0][1], 'the first box')).x
  for (const [name, on, help] of choices) {
    await expect(resetChoice(page, name), name).toBeChecked({ checked: on })
    expectNear((await rectOf(resetChoice(page, name), name)).x, left, `${name}: the boxes share a left edge`)
    const label = win.getByText(name, { exact: true })
    if (help === '') continue
    const helpLine = win.getByText(help, { exact: true })
    await expectTopToBottom([[name, label], [`the help line of ${name}`, helpLine]])
    expectNear((await rectOf(helpLine, help)).x, (await rectOf(label, name)).x, `${name}: the help line starts at the label`)
  }
  await expect(resetChoice(page, 'Run State'), 'Run State is locked').toBeDisabled()
}

const CHOICES = {
  state: ['Run State', true, 'Block results, statuses and runtime values.'],
  logs: ['Console Logs', true, 'All lines in the console.'],
  variables: ['Variable Values', true, 'Values set in the Variable Manager go back to Initial.'],
  inputs: ['Input Values', false, "Values typed for this Function's inputs."],
  files: ['Files', true, ''],
} as const satisfies Record<string, readonly [ResetChoice, boolean, string]>

async function expectFilesHelp(page: Page): Promise<void> {
  await expect(resetWindow(page)).toContainText(
    /3 files in artifact:\/\/ will be permanently deleted\.\s*testdata:\/\/ remains intact\./,
  )
}

/** Runs what is open and waits until the page counts the files the run left. */
async function runToEnd(page: Page): Promise<void> {
  await clickRun(page)
  await expect(status(page)).toHaveAttribute('data-status', 'passed', { timeout: 30_000 })
  await expect(page.getByTestId('breadcrumb-artifacts-chip')).toContainText(String(FILE_COUNT))
}

/** Opens the seeded Test, runs it once and opens the console. */
async function openAndRun(page: Page): Promise<void> {
  await openTest(page, seeded.testId)
  await selectEnvironment(page)
  await runToEnd(page)
  await ensureConsoleOpen(page)
  await expect(consoleRow(page, 'Orders collected')).toBeVisible()
}

/** Scrolls the console from its first line until a row whose Source reads exactly `text` shows. */
async function sourceReading(page: Page, text: string): Promise<Locator> {
  const source = consoleRows(page)
    .getByTestId('log-entry-source')
    .filter({ hasText: new RegExp(`^\\s*${text}$`) })
    .first()
  await logRegion(page).evaluate((el) => el.scrollTo({ top: 0 }))
  await expect(async () => {
    if (!(await source.isVisible())) await logRegion(page).evaluate((el) => el.scrollBy({ top: el.clientHeight / 2 }))
    await expect(source, `a Source that reads ${text}`).toBeVisible({ timeout: 500 })
  }).toPass({ timeout: 10_000 })
  return source
}

const cancel = async (win: Locator): Promise<void> => {
  await win.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(win).toHaveCount(0)
}

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  const files = [1, 2, 3].map((at) => block(`write-${at}`, 'file-io', 'File I/O', 520 + at * 100, writeFile(at)))
  const testId = await createValidTest(request, {
    name: TEST_NAME,
    ...chain([
      block('script', 'shell-script', 'Shell Script', 120, { script_type: 'source', script: 'echo rotated', shell: '/bin/bash' }),
      block('exec', 'shell-exec', 'Shell Exec', 220, { command: 'echo listed' }),
      block('sftp', 'sftp', 'SFTP', 320, listFiles),
      block('fetch', 'sftp', 'Fetch the logs', 420, listFiles),
      ...files,
      logNode('done', 'Log', "'Orders collected'", { x: 400, y: 920 }),
    ]),
  })
  const holdId = await createValidTest(request, {
    name: HOLD_NAME,
    ...chain([logNode('first', 'Log', "'first'", { x: 400, y: 150 }), delayNode('hold', 'Hold', 60_000, { x: 400, y: 280 })]),
  })
  const fn = await publishLibraryFunction(request, {
    name: FUNCTION_NAME,
    inputs: [{ name: 'order_id', type: 'string', required: false, description: '', default: 'A-1' }],
    workflow: chain([
      ...[1, 2, 3].map((at) => block(`fn-write-${at}`, 'file-io', 'File I/O', 50 + at * 100, writeFile(at))),
      logNode('fn-log', 'Log', 'order_id', { x: 400, y: 450 }),
    ]),
  })
  seeded = { testId, holdId, fn }
  for (const [id, name] of [[testId, TEST_NAME], [holdId, HOLD_NAME]]) {
    const validated = await (await request.post(`${BACKEND_URL}/tests/${id}/validate`)).json()
    expect(validated.data.errors, `${name} validates clean`).toEqual([])
  }
})

test.afterEach(async ({ page }) => {
  await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { tests: [seeded.testId, seeded.holdId] })
  await request.delete(`${BACKEND_URL}/functions/${seeded.fn.functionId}?cascade=true`)
})

test.describe('V-CONSOLE-MENUS: the console', () => {
  test('source names of up to 20 characters stand whole at every window size, SFTP included', async ({ page }) => {
    test.setTimeout(60_000)
    await openAndRun(page)
    for (const width of [1280, 1440, 1920]) {
      await test.step(`${width} px`, async () => {
        await page.setViewportSize({ width, height: 900 })
        for (const name of ['SYSTEM', 'Shell Script', 'Shell Exec', 'SFTP', 'Log']) {
          const source = await sourceReading(page, name)
          const fit = await source.evaluate((el) => {
            const probe = document.createElement('span')
            probe.style.cssText = 'position:absolute;visibility:hidden;width:20ch'
            el.append(probe)
            const column = probe.getBoundingClientRect().width
            probe.remove()
            return { cut: el.scrollWidth > el.clientWidth + 1, columns: el.getBoundingClientRect().width / column }
          })
          expect(fit.cut, `${name} is not cut`).toBe(false)
          expect(fit.columns, `${name}: a column of 20 characters`).toBeCloseTo(1, 1)
        }
        await sourceReading(page, 'SFTP : Fetch the lo…')
      })
    }
  })

  test('the header holds Show, Copy logs, Download logs, the gear and Clear, in this order', async ({ page }) => {
    await openAndRun(page)
    const header = consoleHeader(page)
    const label = header.getByText('Show:', { exact: true })
    await expect(label).toBeVisible()
    await expect(header.getByText('Level:', { exact: true })).toHaveCount(0)
    await expectLeftToRight([
      ['Show:', label],
      ['the Show list', showSelect(page)],
      ['Copy logs', copyLogsButton(page)],
      ['Download logs', downloadLogsButton(page)],
      ['the gear', header.getByRole('button', { name: 'Console settings', exact: true })],
      ['Clear console', header.getByRole('button', { name: 'Clear console', exact: true })],
    ])
    await expect(downloadLogsButton(page).locator('svg')).toHaveCount(1)
    await downloadLogsButton(page).hover()
    await waitForTooltipText(page, 'Download logs', 'the tooltip of Download logs', 5_000)
  })

  test('Show lists the written levels with the current one checked', async ({ page }) => {
    await openAndRun(page)
    await expect(showSelect(page)).toHaveText('INFO')
    await showSelect(page).click()
    const options = page.getByRole('listbox').getByRole('option')
    await expect(options).toHaveText(WRITTEN)
    await expect(options.locator('svg'), 'one check').toHaveCount(1)
    await expect(page.getByRole('option', { name: 'INFO', exact: true }).locator('svg')).toBeVisible()
    await page.getByRole('option', { name: 'WARN', exact: true }).click()
    await expect(showSelect(page)).toHaveText('WARN')
    await expect(consoleRow(page, 'Orders collected')).toHaveCount(0)
    await expect(consoleRow(page, 'List failed')).toHaveCount(2)
  })

  test('the right-click menu follows the selection, an icon before each item', async ({ page }) => {
    await openAndRun(page)
    await logRegion(page).evaluate((el) => el.scrollTo({ top: 0 }))
    await expect(consoleRows(page).first(), 'the run\'s first line').toHaveAttribute('aria-posinset', '1')
    const first = consoleRows(page).nth(0)
    const second = consoleRows(page).nth(1)
    const third = consoleRows(page).nth(2)

    await test.step('nothing selected: Copy Selection is gray with its icon', async () => {
      const menu = await openRowMenu(page, second)
      await expectRowMenu(menu, ['Copy Selection', 'Copy Row', 'Download Row'], false)
      for (const item of await menu.getByRole('menuitem').all()) {
        const icon = await rectOf(item.locator('svg'), 'the icon')
        const row = await rectOf(item, 'the item')
        expect(icon.x - row.x, 'the icon stands at the left').toBeLessThan(16)
      }
      const dimmed = (item: Locator): Promise<string> =>
        item.evaluate((el) => `${getComputedStyle(el).opacity} ${getComputedStyle(el).color}`)
      const [selection, row] = await Promise.all([0, 1].map((at) => dimmed(menu.getByRole('menuitem').nth(at))))
      expect(selection, 'the disabled item is drawn dimmer').not.toBe(row)
      await page.keyboard.press('Escape')
    })

    await test.step('a part of one row', async () => {
      await selectText(page, { row: second, at: 0 }, { row: second, at: 12 })
      await expectRowMenu(await openRowMenu(page, second), ['Copy Selection', 'Copy Row', 'Download Row'], true)
      await page.keyboard.press('Escape')
      await clearSelection(page)
    })

    await test.step('several rows', async () => {
      await selectText(page, { row: first, at: 5 }, { row: third, at: 5 })
      await expectRowMenu(await openRowMenu(page, second), ['Copy Selection', 'Copy Rows', 'Download Rows'], true)
      await page.keyboard.press('Escape')
    })
  })

  test('Download logs opens a menu with both counts while something is filtered', async ({ page }) => {
    await openAndRun(page)
    await expect(downloadLogsButton(page)).toBeVisible()
    const listed = async (): Promise<number> => Number(await consoleRows(page).first().getAttribute('aria-setsize'))
    const all = await listed()
    await setShow(page, 'WARN')
    await expect(consoleRow(page, 'Orders collected')).toHaveCount(0)
    const visible = await listed()
    expect(visible, 'the filter hides lines').toBeLessThan(all)

    const menu = await openDownloadMenu(page)
    await expectDownloadCounts(menu, all, visible)
    await settled(menu)
    const counts = menu.getByText(/^[\d,]+ lines?$/)
    const [upper, lower] = [await rectOf(counts.nth(0), 'the first count'), await rectOf(counts.nth(1), 'the second count')]
    expectNear(right(upper), right(lower), 'the counts end at one edge')
    const name = menu.getByRole('menuitem').filter({ hasText: 'Download Visible' })
    const nameEnd = await name.evaluate((el) => {
      const label = [...el.childNodes].find((node) => node.textContent?.trim() === 'Download Visible')
      if (!label) return null
      const range = document.createRange()
      range.selectNodeContents(label)
      return range.getBoundingClientRect().right
    })
    expect(nameEnd, 'the item is named Download Visible').not.toBeNull()
    expect(nameEnd!, 'the count stands after the name').toBeLessThan(lower.x)
    expect(await elementColor(counts.nth(0), 'color'), 'the counts are muted').not.toBe(await elementColor(name, 'color'))
  })

  test('Display Options: two groups of small switches, a joined stepper and the defaults row', async ({ page }) => {
    await openAndRun(page)
    const menu = await openDisplayOptions(page)
    const columns = menu.getByText('Columns', { exact: true })
    const lines = menu.getByText('Lines', { exact: true })
    const size = menu.getByText('Text Size', { exact: true })
    const more = menu.getByRole('button', { name: 'Increase text size', exact: true })
    const less = menu.getByRole('button', { name: 'Decrease text size', exact: true })
    expect((await rectOf(columns, 'Columns')).y - (await rectOf(menu, 'the menu')).y, 'Columns comes first, with no title above').toBeLessThan(24)
    await expectTopToBottom([
      ['Columns', columns],
      ...DISPLAY_OPTIONS.slice(0, 3).map((name) => [name, displaySwitch(page, name)] as const),
      ['Lines', lines],
      ['System Logs', displaySwitch(page, 'System Logs')],
      ['Text Size', size],
      ['Manage Defaults', menu.getByRole('button', { name: 'Manage Defaults', exact: true })],
    ])
    for (const name of DISPLAY_OPTIONS) {
      const toggle = displaySwitch(page, name)
      await expect(toggle, name).toBeChecked()
      const box = await rectOf(toggle, name)
      expectNear(box.width, 28, `${name}: the small switch's width`)
      expectNear(box.height, 16, `${name}: the small switch's height`)
      await expect(menu.getByText(name, { exact: true }), `${name} has its short label`).toBeVisible()
    }
    for (const [name, above, below] of [
      ['Lines', displaySwitch(page, 'Source'), lines],
      ['Text Size', displaySwitch(page, 'System Logs'), size],
    ] as const) {
      const from = bottom(await rectOf(above, 'the row above'))
      expect(await linesBetween(menu, from, (await rectOf(below, name)).y), `a line above ${name}`).toBeGreaterThan(0)
    }
    const value = menu.getByText('12', { exact: true })
    await expectLeftToRight([['minus', less], ['the size', value], ['plus', more]])
    expect((await rectOf(more, 'plus')).x - right(await rectOf(less, 'minus')), 'the stepper is one joined control').toBeLessThan(48)
    await expectFooter(menu, size, false)

    await test.step('changed: the arrow shows, and puts both options back', async () => {
      await displaySwitch(page, 'Timestamps').click()
      await more.click()
      await more.click()
      await expect(menu.getByText('14', { exact: true })).toBeVisible()
      await expect(consoleRows(page).first()).toHaveCSS('font-size', '14px')
      await expect(consoleRows(page).first().locator('.log-timestamp')).toHaveCount(0)
      await expectFooter(menu, size, true)
      const restore = menu.getByRole('button', { name: 'Restore Defaults', exact: true })
      await restore.hover()
      await waitForTooltipText(page, 'Restore Defaults', 'the tooltip of the arrow', 5_000)
      await restore.click()
      await expect(displaySwitch(page, 'Timestamps')).toBeChecked()
      await expect(value).toBeVisible()
      await expect(restore).toHaveCount(0)
      await expect(consoleRows(page).first()).toHaveCSS('font-size', '12px')
    })
  })
})

test.describe('V-CONSOLE-MENUS: Runtime Options', () => {
  test('idle: between Debug and Run, with its level, its options and the defaults row', async ({ page }) => {
    await openTest(page, seeded.testId)
    await expectOptionsButtonBlue(page, false)
    await expectLeftToRight([
      ['Debug', page.getByTestId('debug-button-dropdown')],
      ['Runtime Options', runtimeOptionsButton(page)],
      ['Run', page.getByTestId('run-button')],
    ])
    const menu = await openRuntimeOptions(page)
    const level = logLevelSelect(page)
    const group = menu.getByText('Debug', { exact: true })
    await expectTopToBottom([
      ['the title', menu.getByText('Runtime Options', { exact: true }).filter({ visible: true })],
      ['Log Level', level],
      ['Reset State on Run', runtimeOption(page, 'Reset State on Run')],
      ['Pause on Errors', runtimeOption(page, 'Pause on Errors')],
      ['the Debug group', group],
      ['Pause on First Block', runtimeOption(page, 'Pause on First Block')],
    ])
    await expect(level).toHaveText('INFO')
    for (const name of OPTIONS) await expect(runtimeOption(page, name), name).not.toBeChecked()
    await expectFooter(menu, runtimeOption(page, 'Pause on First Block'), false)

    await test.step('Log Level offers every level, the current one checked', async () => {
      await level.click()
      const options = page.getByRole('listbox').getByRole('option')
      await expect(options).toHaveText(LEVELS)
      await expect(page.getByRole('option', { name: 'INFO', exact: true }).locator('svg')).toBeVisible()
      await page.getByRole('option', { name: 'DEBUG', exact: true }).click()
      await expect(level).toHaveText('DEBUG')
    })

    await test.step('a changed level makes the button blue and shows the arrow', async () => {
      await expectFooter(menu, runtimeOption(page, 'Pause on First Block'), true)
      await expectOptionsButtonBlue(page, true)
      await menu.getByRole('button', { name: 'Restore Defaults', exact: true }).click()
      await expect(level).toHaveText('INFO')
      await expectFooter(menu, runtimeOption(page, 'Pause on First Block'), false)
      await expectOptionsButtonBlue(page, false)
    })
  })

  test('while a run goes and while it is paused: right before Stop, every option usable, on one row at 1440 px', async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    await openTest(page, seeded.holdId)
    await drawInPictureFont(page)
    await setRuntimeOption(page, 'Pause on First Block', true)
    await selectEnvironment(page)
    const stop = page.getByTestId('action-stop-button')
    const focusCurrent = page.getByRole('button', { name: 'Focus Current', exact: true })

    const expectLiveToolbar = async (before: Locator | null): Promise<void> => {
      await expect(stop).toBeVisible()
      const parts: Array<readonly [string, Locator]> = [
        ['Runtime Options', runtimeOptionsButton(page)],
        ['Stop', stop],
        ['Focus Current', focusCurrent],
      ]
      await expectLeftToRight(before ? [['Skip Block', before], ...parts] : parts)
      const gap = (await rectOf(stop, 'Stop')).x - right(await rectOf(runtimeOptionsButton(page), 'Runtime Options'))
      expect(gap, 'nothing stands between the options and Stop').toBeLessThanOrEqual(16)
      expectNear((await rectOf(page.getByTestId('canvas-toolbar'), 'the toolbar')).height, 48, 'the toolbar is one row high')
      for (const [name, id] of [['Save', 'toolbar-save-button'], ['Edit', 'toolbar-edit-button']]) {
        const button = page.getByTestId(id)
        await expect(button).toHaveAccessibleName(name)
        expect((await rectOf(button, name)).width, `${name} shows its icon only`).toBeLessThanOrEqual(36)
        await button.hover({ force: true })
        await waitForTooltipText(page, name, `the tooltip of ${name}`, 5_000)
      }
      await openRuntimeOptions(page)
      await expect(logLevelSelect(page)).toBeEnabled()
      for (const name of OPTIONS) await expect(runtimeOption(page, name), name).toBeEnabled()
      await closeRuntimeOptions(page)
    }

    await test.step('paused: the seven buttons keep their labels', async () => {
      await clickDebug(page)
      await pollRunStatus(status(page), (now) => now === 'paused', 30_000, 'the run pauses at the first Block')
      const names = ['Step Over', 'Step Into', 'Repeat Step', 'Continue', 'Skip Block', 'Stop', 'Focus Current']
      for (const name of names) {
        await expect(page.getByTestId('toolbar-right-group').getByText(name, { exact: true }), `${name} shows its label`).toBeVisible()
      }
      await expectLiveToolbar(page.getByTestId('action-skip-block-button'))
      await expectInside(focusCurrent, page.getByTestId('canvas-toolbar'), 'Focus Current')
      await expectOptionsButtonBlue(page, true)
    })

    await test.step('running', async () => {
      await page.getByTestId('action-continue-button').click()
      await expect(status(page)).toHaveAttribute('data-status', 'running')
      await expectLiveToolbar(null)
      await stop.click()
      await expect(page.getByTestId('stop-confirmation-dialog')).toBeVisible()
      await page.getByTestId('stop-confirm-immediate').click()
      await expect(status(page)).toHaveAttribute('data-status', 'stopped', { timeout: 30_000 })
      await expect(page.getByTestId('toolbar-save-button'), 'Save shows its label again').toHaveText('Save')
    })
  })
})

test.describe('V-CONSOLE-MENUS: the windows', () => {
  test('the Reset window, from Reset, Run and Debug', async ({ page }) => {
    test.setTimeout(60_000)
    await openAndRun(page)
    const choices = [CHOICES.state, CHOICES.logs, CHOICES.variables, CHOICES.files]
    const win = resetWindow(page)

    await test.step('Reset: four choices, no box about asking again', async () => {
      await page.getByTestId('breadcrumb-reset-link').click()
      await expectQuestion(page, win, 'Reset Session?', ['Cancel', 'Reset'], 'red')
      await expect(win.getByRole('checkbox')).toHaveCount(4)
      await expectChoices(page, choices)
      await expectFilesHelp(page)
      await cancel(win)
    })

    await setRuntimeOption(page, 'Reset State on Run', true)
    for (const [button, confirm] of [['run-button', 'Reset and Run'], ['debug-button', 'Reset and Debug']] as const) {
      await test.step(confirm, async () => {
        await page.getByTestId(button).click()
        await expectQuestion(page, win, 'Reset Session?', ['Cancel', confirm], 'red')
        await expect(win.getByRole('checkbox')).toHaveCount(5)
        await expectChoices(page, choices)
        await expect(dontAskAgain(win)).not.toBeChecked()
        await expectTopToBottom([['Files', resetChoice(page, 'Files')], ["Don't ask again", dontAskAgain(win)]])
        await cancel(win)
        await expect(status(page), 'Cancel starts nothing').toHaveAttribute('data-status', 'passed')
      })
    }
  })

  test('the Reset window of a Function opened on its own offers its input values', async ({ page }) => {
    test.setTimeout(60_000)
    await openFunctionView(page, seeded.fn.functionId, seeded.fn.version)
    await selectEnvironment(page)
    await runToEnd(page)
    await setRuntimeOption(page, 'Reset State on Run', true)
    await page.getByTestId('run-button').click()
    const win = resetWindow(page)
    await expectQuestion(page, win, 'Reset Session?', ['Cancel', 'Reset and Run'], 'red')
    await expect(win.getByRole('checkbox')).toHaveCount(6)
    await expectChoices(page, [CHOICES.state, CHOICES.logs, CHOICES.variables, CHOICES.inputs, CHOICES.files])
    await expectFilesHelp(page)
    await expect(dontAskAgain(win, 'Function')).not.toBeChecked()
    await cancel(win)
  })

  test('the file window, from Run and Debug', async ({ page }) => {
    test.setTimeout(60_000)
    await openAndRun(page)
    const win = filesWindow(page)
    for (const [button, confirm] of [['run-button', 'Run'], ['debug-button', 'Debug']] as const) {
      await test.step(confirm, async () => {
        await page.getByTestId(button).click()
        await expectQuestion(page, win, "Delete the Last Run's Files?", ['Cancel', confirm], 'red')
        await expectFileRows(win, FILE_COUNT)
        const lost = win.getByText(`${FILE_COUNT} files will be permanently deleted`, { exact: true })
        const kept = win.getByText('Remains intact', { exact: true })
        await expectTopToBottom([['artifact://', lost], ['testdata://', kept], ["Don't ask again", dontAskAgain(win)]])
        expect(await textFamily(lost), 'the loss is amber').toBe('amber')
        expect(await textFamily(kept), 'what stays is gray').toBe('gray')
        expect(await linesBetween(win, bottom(await rectOf(lost, 'the loss')), (await rectOf(kept, 'what stays')).y), 'a line between the rows').toBeGreaterThan(0)
        await expect(win.getByRole('checkbox')).toHaveCount(1)
        await expect(dontAskAgain(win)).not.toBeChecked()
        await cancel(win)
        await expect(status(page), 'Cancel starts nothing').toHaveAttribute('data-status', 'passed')
      })
    }
  })

  /** The close window: an amber sign beside the title, the sentence, the file rows and the buttons. */
  async function expectCloseWindow(
    page: Page,
    title: string,
    sentence: string,
    files: boolean,
    buttons: string[],
  ): Promise<Locator> {
    const win = page.getByRole('dialog', { name: title, exact: true })
    await expect(win).toBeVisible()
    await expect(win.getByText(sentence, { exact: true })).toBeVisible()
    const heading = win.getByRole('heading', { name: title, exact: true })
    await expectLeftToRight([['the sign', win.locator('svg').first()], ['the title', heading]])
    expect(await textFamily(win.locator('svg').first()), 'an amber sign').toBe('amber')
    if (files) await expectFileRows(win, FILE_COUNT)
    else await expectNoFileRows(win)
    await expect(win.getByRole('button')).toHaveText(buttons)
    expect(await fillFamily(page, win.getByRole('button').last()), `${buttons.at(-1)} is the main button`).toBe('blue')
    if (buttons.includes('Discard and Close')) {
      const discard = win.getByRole('button', { name: 'Discard and Close', exact: true })
      expect(await fillFamily(page, discard), 'Discard and Close is red').toBe('red')
    }
    await expectLeftToRight(buttons.map((name) => [name, win.getByRole('button', { name, exact: true })] as const))
    await expectInside(win.getByRole('button').first(), win, 'Cancel')
    return win
  }

  test('the close window of a Function in its three states', async ({ page }) => {
    test.setTimeout(90_000)
    const close = page.getByTestId('toolbar-close-button')
    const changed = ['Cancel', 'Discard and Stay', 'Discard and Close', 'Publish and Close']
    await openFunctionView(page, seeded.fn.functionId, seeded.fn.version)
    await selectEnvironment(page)

    await test.step('changes, no run', async () => {
      await page.getByTestId('action-bar-edit-function-button').click()
      await expect(page.getByTestId('action-bar-publish-button')).toBeVisible()
      await disableNode(page, 'fn-log')
      await close.click()
      const win = await expectCloseWindow(
        page,
        'Unpublished Changes',
        `"${FUNCTION_NAME}" has unpublished changes.`,
        false,
        changed,
      )
      await cancel(win)
    })

    await test.step('changes and a finished run with files', async () => {
      await runToEnd(page)
      await close.click()
      const win = await expectCloseWindow(
        page,
        'Unpublished Changes & Execution State',
        `"${FUNCTION_NAME}" has unpublished changes. Closing also clears the results of its last run.`,
        true,
        changed,
      )
      await win.getByRole('button', { name: 'Discard and Close', exact: true }).click()
      await expect(win).toHaveCount(0)
      await expect(status(page)).toHaveAttribute('data-status', 'idle')
    })

    await test.step('a finished run alone', async () => {
      await openFunctionView(page, seeded.fn.functionId, seeded.fn.version)
      await selectEnvironment(page)
      await runToEnd(page)
      await close.click()
      const win = await expectCloseWindow(
        page,
        'Active Execution State',
        `Closing clears the results of the last run of "${FUNCTION_NAME}".`,
        true,
        ['Cancel', 'Reset and Close'],
      )
      await cancel(win)
    })
  })

  test('the close window of a Test names the Test and shows the file rows', async ({ page }) => {
    test.setTimeout(60_000)
    await openAndRun(page)
    await page.getByTestId('toolbar-close-button').click()
    const finished = await expectCloseWindow(
      page,
      'Active Execution State',
      `Closing clears the results of the last run of "${TEST_NAME}".`,
      true,
      ['Cancel', 'Reset and Close'],
    )
    await cancel(finished)

    await disableNode(page, 'done')
    await page.getByTestId('toolbar-close-button').click()
    const both = await expectCloseWindow(
      page,
      'Unsaved Changes & Execution State',
      `"${TEST_NAME}" has unsaved changes. Closing also clears the results of its last run.`,
      true,
      ['Cancel', 'Discard and Stay', 'Discard and Close', 'Save and Close'],
    )
    await cancel(both)
  })

  test('the window that applies saved defaults to the open Test', async ({ page }) => {
    await openTest(page, seeded.testId)
    const menu = await openRuntimeOptions(page)
    await menu.getByRole('button', { name: 'Manage Defaults', exact: true }).click()
    const settings = page.getByTestId('settings-content')
    await expect(settings.getByRole('heading', { level: 2, name: 'Workbench', exact: true })).toBeVisible()
    const writes: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'PUT') writes.push(request.url())
    })

    await settings.getByRole('switch', { name: 'Pause on Errors', exact: true }).click()
    await settings.getByRole('button', { name: 'Save', exact: true }).click()
    const win = page.getByRole('alertdialog', { name: 'Apply to the Open Test?', exact: true })
    await expectQuestion(page, win, 'Apply to the Open Test?', ['Cancel', 'Save Only', 'Save and Apply'], 'blue')
    await expect(
      win.getByText(
        `"${TEST_NAME}" is open in the Workbench. Applying replaces its current runtime and console options with the new defaults.`,
        { exact: true },
      ),
    ).toBeVisible()
    await expect(win.getByRole('button', { name: 'Cancel', exact: true }), 'Cancel has the focus').toBeFocused()
    await page.keyboard.press('Escape')
    await expect(win, 'Escape is Cancel').toHaveCount(0)
    await expect(settings.getByRole('button', { name: 'Save', exact: true }), 'the change still waits').toBeEnabled()
    expect(writes, 'nothing is saved before an answer').toEqual([])
    await settings.getByRole('button', { name: 'Cancel', exact: true }).click()
  })
})
