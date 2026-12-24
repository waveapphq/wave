/** V-CONSOLE-DOWNLOAD: what Copy logs says it copied, and what Download logs saves with and without a filter (REQ-3.4.2.7). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import {
  allowClipboard,
  clipboardText,
  consoleRow,
  copyLogsButton,
  downloadLogsButton,
  downloadThrough,
  emptyClipboard,
  ensureConsoleOpen,
  errorBadge,
  expectDownloadCounts,
  linesText,
  openDownloadMenu,
  setDisplayOption,
  setShow,
} from '../../../helpers/console-panel'
import {
  bulkBlock,
  bulkLine,
  expectRunStatus,
  logLine,
  openReady,
  seedChain,
  seedName,
} from '../../../helpers/console-seed'
import { cleanUp } from '../../../helpers/fn-block'
import { clearSettledWorkbenchSession, openRunHistory, runTrackedTest } from '../../../helpers/k8s-run'
import { getLogCopyTexts } from '../../../helpers/log-reader'
import { deleteEntities, e2eEnvironmentId, seedSuite, startTrackedRun, waitForRunEnd } from '../../../helpers/tracked-run'
import { waitForCanvasLoad } from '../../../helpers/canvas'

// A zone that is never UTC, so the file's time and the lines are seen to follow the console's time zone.
test.use({ timezoneId: 'America/Los_Angeles' })

const INFO_LINE = 'download-info'
const WARN_LINE = 'download-warn'
const ERROR_LINE = 'download-error'
const NAME = seedName('download logs')
const SUITE_NAME = seedName('download suite')
const tests: string[] = []
let testId = ''
let suiteId = ''

test.beforeAll(async ({ request }) => {
  testId = await seedChain(request, NAME, [
    logLine('dl-info', INFO_LINE),
    logLine('dl-warn', WARN_LINE, 'WARN'),
    logLine('dl-error', ERROR_LINE, 'ERROR'),
  ])
  tests.push(testId)
  suiteId = await seedSuite(request, SUITE_NAME, [testId])
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { suites: [suiteId] })
  await cleanUp(request, tests)
})

/** The date and time a file name carries, as milliseconds of that wall clock. */
function fileClock(fileName: string, name: string): number {
  const match = new RegExp(`^${name.replace(/ /g, '-')}-(\\d{4}-\\d{2}-\\d{2})-(\\d{2})(\\d{2})(\\d{2})\\.log$`).exec(fileName)
  expect(match, `${fileName} is named after ${name} and the time`).not.toBeNull()
  const [, day, hours, minutes, seconds] = match!
  return Date.parse(`${day}T${hours}:${minutes}:${seconds}Z`)
}

/** The page's own wall clock, on the same scale as fileClock. */
const pageClock = (page: Page): Promise<number> =>
  page.evaluate(() => Date.now() - new Date().getTimezoneOffset() * 60_000)

/** Every filter against the menu and its two files; `lines` is the console unfiltered, first to last. */
async function checkFilters(page: Page, lines: string[]): Promise<void> {
  const all = async (menu: Locator) => downloadThrough(page, () => menuItemOf(menu, 'Download All').click())
  const visible = async (menu: Locator) => downloadThrough(page, () => menuItemOf(menu, 'Download Visible').click())
  const only = (test: (line: string) => boolean) => lines.filter(test)
  const cases = [
    {
      title: 'Show at WARN',
      on: () => setShow(page, 'WARN'),
      off: () => setShow(page, 'INFO'),
      kept: only((line) => / (WARN|ERROR|FATAL) /.test(line)),
    },
    {
      title: 'Errors only',
      on: () => errorBadge(page).click(),
      off: () => page.getByRole('button', { name: 'Dismiss error filter', exact: true }).click(),
      kept: only((line) => / (ERROR|FATAL) /.test(line)),
    },
    {
      title: 'System Logs off',
      on: () => setDisplayOption(page, 'System Logs', false),
      off: () => setDisplayOption(page, 'System Logs', true),
      kept: only((line) => !line.includes('[SYSTEM]')),
    },
  ]
  for (const { title, on, off, kept } of cases) {
    await test.step(`${title}: Download All has every line, Download Visible the ${kept.length} shown`, async () => {
      expect(kept.length, 'the filter hides some lines and keeps some').toBeGreaterThan(0)
      expect(kept.length).toBeLessThan(lines.length)
      await on()
      const menu = await openDownloadMenu(page)
      await expectDownloadCounts(menu, lines.length, kept.length)
      expect((await all(menu)).lines).toEqual(lines)
      expect((await visible(await openDownloadMenu(page))).lines).toEqual(kept)
      await off()
    })
  }
}

const menuItemOf = (menu: Locator, name: string): Locator => menu.getByRole('menuitem').filter({ hasText: name })

test('the live Workbench: a click downloads the whole log, a filter offers All and Visible, and Copy logs counts', async ({
  page,
}) => {
  await allowClipboard(page)
  await openReady(page, testId)
  await ensureConsoleOpen(page)
  await expect(downloadLogsButton(page)).toBeVisible()
  await page.getByTestId('run-button').click()
  await expectRunStatus(page, 'passed')
  const lines = await getLogCopyTexts(page)
  expect(lines.filter((line) => line.includes(INFO_LINE)), 'the run wrote its lines').toHaveLength(1)

  await test.step('nothing filtered: the file downloads at once, named after the Test and the local time', async () => {
    const before = await pageClock(page)
    const file = await downloadThrough(page, () => downloadLogsButton(page).click())
    await expect(page.getByRole('menu')).toHaveCount(0)
    expect(file.lines).toEqual(lines)
    const written = fileClock(file.name, NAME)
    expect(written, 'the time of the click').toBeGreaterThanOrEqual(before - 1_000)
    expect(written).toBeLessThanOrEqual((await pageClock(page)) + 1_000)
  })

  await checkFilters(page, lines)

  await test.step('Copy logs: a check for two seconds, the count in the tooltip and no toast', async () => {
    const button = copyLogsButton(page)
    const toasts = await page.locator('[data-toast]').count()
    await emptyClipboard(page)
    await button.click()
    await expect(page.getByText(`Copied ${linesText(lines.length)}`, { exact: true }).first()).toBeVisible()
    await expect(button.locator('svg.lucide-check')).toBeVisible()
    expect((await clipboardText(page)).split('\n')).toEqual(lines)
    expect(await page.locator('[data-toast]').count()).toBe(toasts)
    await page.mouse.move(0, 0)
    await expect(button.locator('svg.lucide-copy')).toBeVisible({ timeout: 4_000 })
    await expect(page.getByText(`Copied ${linesText(lines.length)}`, { exact: true })).toHaveCount(0)
  })

  await test.step('a filtered copy counts the lines it shows; one line reads "1 line"', async () => {
    await setShow(page, 'ERROR')
    await copyLogsButton(page).click()
    await expect(page.getByText('Copied 1 line', { exact: true }).first()).toBeVisible()
    expect(await clipboardText(page)).toContain(ERROR_LINE)
  })

  await test.step('a hidden column is missing from the file, as from Copy Row', async () => {
    await setShow(page, 'INFO')
    await setDisplayOption(page, 'Timestamps', false)
    const file = await downloadThrough(page, () => downloadLogsButton(page).click())
    expect(file.lines.find((line) => line.includes(INFO_LINE))).toMatch(/^INFO /)
  })
})

for (const surface of [
  {
    title: 'Workbench history',
    name: NAME,
    open: async (page: Page) => {
      await openRunHistory(page, (await runTrackedTest(page.request, testId)).executionId)
    },
  },
  {
    title: 'the Execution page',
    name: SUITE_NAME,
    open: async (page: Page) => {
      const run = await startTrackedRun(page.request, 'suite', suiteId, await e2eEnvironmentId(page.request))
      expect(await waitForRunEnd(page.request, run)).toBe('passed')
      await page.goto(`/executions/${run}`)
      await expect(page.getByTestId('execution-detail-page')).toBeVisible()
    },
  },
]) {
  test(`${surface.title}: the whole log, and All against Visible with each filter`, async ({ page, request }) => {
    await clearSettledWorkbenchSession(request)
    await surface.open(page)
    await ensureConsoleOpen(page)
    await expect(consoleRow(page, ERROR_LINE)).toBeVisible()
    await expect(downloadLogsButton(page)).toBeVisible()
    const file = await downloadThrough(page, () => downloadLogsButton(page).click())
    fileClock(file.name, surface.name)
    const lines = await getLogCopyTexts(page)
    expect(file.lines).toEqual(lines)
    await checkFilters(page, lines)
  })
}

test('12,000 lines: the copy names its part and offers Download All, and the error count covers lines the tab does not hold', async ({
  page,
  request,
}) => {
  test.setTimeout(420_000)
  const count = 12_000
  const prefix = 'partial-bulk'
  const name = seedName('partial copy')
  tests.push(
    await seedChain(request, name, [logLine('partial-error', ERROR_LINE, 'ERROR'), bulkBlock('partial-lines', prefix, count)]),
  )
  await allowClipboard(page)
  await openReady(page, tests.at(-1)!)
  await ensureConsoleOpen(page)
  await expect(downloadLogsButton(page)).toBeVisible()
  await page.getByTestId('run-button').click()
  await expectRunStatus(page, 'passed', 180_000)
  await expect(consoleRow(page, `Test '${name}' completed successfully`)).toBeVisible({ timeout: 60_000 })

  // Start line, error line, the Python Block's interpreter line, the bulk and the closing line.
  const total = count + 4
  await test.step('Copy logs says which part it copied, and the clipboard holds exactly that part', async () => {
    await copyLogsButton(page).click()
    const note = page.getByText(new RegExp(`Copied the last [\\d,]+ of ${linesText(total)}`)).first()
    await expect(note).toBeVisible()
    const copied = Number(/last ([\d,]+) of/.exec((await note.textContent())!)![1].replace(/,/g, ''))
    expect(copied).toBeLessThanOrEqual(10_000)
    expect(copied, 'at least the newest 5,000').toBeGreaterThanOrEqual(5_000)
    const lines = (await clipboardText(page)).split('\n')
    expect(lines).toHaveLength(copied)
    expect(lines.at(-2)).toContain(bulkLine(prefix, count - 1))
    expect(lines[0]).toContain(bulkLine(prefix, count - copied + 1))
  })

  await test.step('the tooltip stays while the pointer is on it, and its Download All saves every line', async () => {
    const link = page.locator('[data-slot="tooltip-content"]').getByText('Download All', { exact: true }).first()
    await copyLogsButton(page).click()
    await link.hover()
    // The check is gone after two seconds; the tooltip under the pointer is not.
    await expect(copyLogsButton(page).locator('svg.lucide-copy')).toBeVisible({ timeout: 5_000 })
    await expect(link).toBeVisible()
    const file = await downloadThrough(page, () => link.click())
    expect(file.lines).toHaveLength(total)
    expect(file.lines[1]).toContain(ERROR_LINE)
    expect(file.lines[3]).toContain(bulkLine(prefix, 0))
  })

  await test.step('after a page load the tab holds the newest lines only, and the error is still counted and shown', async () => {
    await page.reload()
    await waitForCanvasLoad(page)
    await ensureConsoleOpen(page)
    await expect(consoleRow(page, `Test '${name}' completed successfully`)).toBeVisible({ timeout: 30_000 })
    await expect(errorBadge(page)).toHaveText('1')
    await errorBadge(page).click()
    await expect(consoleRow(page, ERROR_LINE)).toBeVisible()
    await expectDownloadCounts(await openDownloadMenu(page), total, 1)
    await page.keyboard.press('Escape')
  })
})
