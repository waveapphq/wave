/** V-CONSOLE-COPY-MENU: exact copy of a selection and the right-click menu of the console rows on its three surfaces (REQ-3.4.2.7). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import {
  allowClipboard,
  clearSelection,
  clipboardText,
  consoleRow,
  consoleRows,
  downloadThrough,
  emptyClipboard,
  ensureConsoleOpen,
  expectRowMenu,
  logRegion,
  menuItem,
  openRowMenu,
  rowText,
  selectText,
  selectedText,
} from '../../../helpers/console-panel'
import { bulkBlock, bulkLine, expectRunStatus, logLine, openReady, seedChain, seedName } from '../../../helpers/console-seed'
import { cleanUp } from '../../../helpers/fn-block'
import { clearSettledWorkbenchSession, openRunHistory, runTrackedTest } from '../../../helpers/k8s-run'
import { deleteEntities, e2eEnvironmentId, seedSuite, startTrackedRun, waitForRunEnd } from '../../../helpers/tracked-run'

const FIRST = 'copy-alpha collected the orders'
const SECOND = 'copy-beta sorted the orders'
const THIRD = 'copy-gamma sent the orders'
const BULK_PREFIX = 'copy-bulk'
const BULK = 80
const ONE_ROW = ['Copy Selection', 'Copy Row', 'Download Row']
const ROWS = ['Copy Selection', 'Copy Rows', 'Download Rows']

const NAME = seedName('copy menu')
const SUITE_NAME = seedName('copy menu suite')
let testId = ''
let suiteId = ''
let testRun = ''
let suiteRun = ''

/** A log file name: the name with spaces as dashes, then the date and the time. */
const fileNameOf = (name: string): RegExp => new RegExp(`^${name.replace(/ /g, '-')}-\\d{4}-\\d{2}-\\d{2}-\\d{6}\\.log$`)

test.beforeAll(async ({ request }) => {
  testId = await seedChain(request, NAME, [
    logLine('copy-first', FIRST),
    logLine('copy-second', SECOND),
    logLine('copy-third', THIRD),
    bulkBlock('copy-lines', BULK_PREFIX, BULK),
  ])
  suiteId = await seedSuite(request, SUITE_NAME, [testId])
  await clearSettledWorkbenchSession(request)
  const run = await runTrackedTest(request, testId)
  expect(run.verdict).toBe('passed')
  testRun = run.executionId
  suiteRun = await startTrackedRun(request, 'suite', suiteId, await e2eEnvironmentId(request))
  expect(await waitForRunEnd(request, suiteRun)).toBe('passed')
  await clearSettledWorkbenchSession(request)
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { suites: [suiteId] })
  await cleanUp(request, [testId])
})

interface Surface {
  title: string
  name: string
  open(page: Page): Promise<void>
}

const SURFACES: Surface[] = [
  {
    title: 'the live Workbench',
    name: NAME,
    open: async (page) => {
      await openReady(page, testId)
      await page.getByTestId('run-button').click()
      await expectRunStatus(page, 'passed')
    },
  },
  { title: 'Workbench history', name: NAME, open: (page) => openRunHistory(page, testRun) },
  {
    title: 'the Execution page',
    name: SUITE_NAME,
    open: async (page) => {
      await page.goto(`/executions/${suiteRun}`)
      await expect(page.getByTestId('execution-detail-page')).toBeVisible()
    },
  },
]

/** Bring the first Log line to the top of the console. */
async function showFirstLines(page: Page): Promise<void> {
  await expect
    .poll(async () => {
      await logRegion(page).evaluate((el) => {
        el.scrollTop = 0
      })
      return consoleRow(page, THIRD).count()
    }, { message: 'the first lines are on screen' })
    .toBe(1)
  for (const text of [FIRST, SECOND, THIRD]) await consoleRow(page, text).scrollIntoViewIfNeeded()
  await expect(consoleRow(page, FIRST)).toBeVisible()
}

async function pick(page: Page, menu: Locator, name: string): Promise<string> {
  await emptyClipboard(page)
  await menuItem(menu, name).click()
  await expect.poll(() => clipboardText(page), { message: `${name} fills the clipboard` }).not.toBe('')
  return clipboardText(page)
}

for (const surface of SURFACES) {
  test(`${surface.title}: the menu follows the selection, and Ctrl+C copies exactly it`, async ({ page }) => {
    await allowClipboard(page)
    await surface.open(page)
    await ensureConsoleOpen(page)
    await showFirstLines(page)
    const first = consoleRow(page, FIRST)
    const second = consoleRow(page, SECOND)
    const third = consoleRow(page, THIRD)

    await test.step('no selection: Copy Selection is disabled, and the row is copied and downloaded whole', async () => {
      await clearSelection(page)
      const menu = await openRowMenu(page, second)
      await expectRowMenu(menu, ONE_ROW, false)
      expect(await pick(page, menu, 'Copy Row')).toBe(await rowText(second))
      const again = await openRowMenu(page, second)
      const file = await downloadThrough(page, () => menuItem(again, 'Download Row').click())
      expect(file.name).toMatch(fileNameOf(surface.name))
      expect(file.lines).toEqual([await rowText(second)])
    })

    await test.step('a selection inside one row: Ctrl+C and Copy Selection give exactly it, Copy Row the row', async () => {
      const selection = await selectText(page, { row: first, at: 5 }, { row: first, at: 20 })
      expect(selection).toBe(FIRST.slice(5, 20))
      await emptyClipboard(page)
      await page.keyboard.press('ControlOrMeta+c')
      await expect.poll(() => clipboardText(page)).toBe(selection)

      const menu = await openRowMenu(page, first)
      await expectRowMenu(menu, ONE_ROW, true)
      expect(await pick(page, menu, 'Copy Selection')).toBe(selection)
      await selectText(page, { row: first, at: 5 }, { row: first, at: 20 })
      expect(await pick(page, await openRowMenu(page, first), 'Copy Row')).toBe(await rowText(first))
    })

    const expectPartialRows = (text: string): void => {
      const lines = text.split('\n')
      expect(lines, 'three rows are touched').toHaveLength(3)
      expect(lines[0], 'the first row from where the selection starts').toBe(FIRST.slice(5))
      expect(lines[1], 'the middle row whole').toContain(SECOND)
      expect(lines[2], 'the last row up to where the selection ends').toMatch(new RegExp(`${THIRD.slice(0, 10)}$`))
    }

    await test.step('a selection over several rows: exactly it, or the rows whole', async () => {
      await selectText(page, { row: first, at: 5 }, { row: third, at: 10 })
      await emptyClipboard(page)
      await page.keyboard.press('ControlOrMeta+c')
      await expect.poll(() => clipboardText(page)).not.toBe('')
      const copied = await clipboardText(page)
      expectPartialRows(copied)

      const rows = [await rowText(first), await rowText(second), await rowText(third)]
      const menu = await openRowMenu(page, second)
      await expectRowMenu(menu, ROWS, true)
      expect(await pick(page, menu, 'Copy Selection'), 'the same text as Ctrl+C').toBe(copied)
      await selectText(page, { row: first, at: 5 }, { row: third, at: 10 })
      expect(await pick(page, await openRowMenu(page, second), 'Copy Rows')).toBe(rows.join('\n'))
      await selectText(page, { row: first, at: 5 }, { row: third, at: 10 })
      const again = await openRowMenu(page, second)
      const file = await downloadThrough(page, () => menuItem(again, 'Download Rows').click())
      expect(file.name).toMatch(fileNameOf(surface.name))
      expect(file.lines).toEqual(rows)
    })

    await test.step('Shift+F10 opens the menu on the selection, and stays closed without one', async () => {
      await selectText(page, { row: first, at: 5 }, { row: first, at: 20 })
      await page.keyboard.press('Shift+F10')
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await expectRowMenu(menu, ONE_ROW, true)
      await expect(menuItem(menu, 'Copy Selection'), 'the first enabled item has the focus').toBeFocused()
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await clearSelection(page)
      await page.keyboard.press('Shift+F10')
      await expect(menu).toHaveCount(0)
    })

    await test.step('a right-click outside the selection drops it and acts on the clicked row', async () => {
      await selectText(page, { row: first, at: 5 }, { row: first, at: 20 })
      const menu = await openRowMenu(page, third)
      await expectRowMenu(menu, ONE_ROW, false)
      expect(await selectedText(page), 'the old selection is gone').toBe('')
      expect(await pick(page, menu, 'Copy Row')).toBe(await rowText(third))
    })

    await test.step('rows no longer on screen are part of a long selection', async () => {
      await showFirstLines(page)
      await selectText(page, { row: first, at: 5 }, { row: first, at: 12 })
      const last = consoleRow(page, bulkLine(BULK_PREFIX, BULK - 1))
      await expect
        .poll(async () => {
          await logRegion(page).evaluate((el) => {
            el.scrollTop = el.scrollHeight
          })
          return last.count()
        })
        .toBe(1)
      await expect(consoleRows(page).filter({ hasText: FIRST }), 'the first row left the page').toHaveCount(0)
      const box = (await last.getByTestId('log-entry-message').boundingBox())!
      await page.keyboard.down('Shift')
      await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2)
      await page.keyboard.up('Shift')
      await emptyClipboard(page)
      await page.keyboard.press('ControlOrMeta+c')
      await expect.poll(() => clipboardText(page)).not.toBe('')
      const lines = (await clipboardText(page)).split('\n')
      expect(lines[0]).toBe(FIRST.slice(5))
      const bulk = lines.filter((line) => line.includes(BULK_PREFIX)).map((line) => line.slice(line.indexOf(BULK_PREFIX)))
      expect(bulk).toEqual(Array.from({ length: BULK }, (_, index) => bulkLine(BULK_PREFIX, index)))
    })
  })
}

test("a run's rows have the menu in history and none in its report", async ({ page }) => {
  await openRunHistory(page, testRun)
  await ensureConsoleOpen(page)
  await showFirstLines(page)
  await expectRowMenu(await openRowMenu(page, consoleRow(page, SECOND)), ONE_ROW, false)
  await page.keyboard.press('Escape')

  await page.goto(`/reports/${testRun}`)
  const logs = page.getByTestId('report-logs')
  await expect(logs).toBeVisible({ timeout: 30_000 })
  await logs.getByTestId('log-entry-message').first().click({ button: 'right' })
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Copy Row', exact: true })).toHaveCount(0)
})
