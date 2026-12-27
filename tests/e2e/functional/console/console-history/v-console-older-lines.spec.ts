/** V-CONSOLE-OLDER-LINES: scrolling back loads every line of every run of the open Test, and Clear console ends that (REQ-3.4.2.7). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import {
  clearConsoleButton,
  consoleRow,
  consoleRows,
  downloadLogsButton,
  downloadThrough,
  ensureConsoleOpen,
  errorBadge,
  logRegion,
} from '../../../helpers/console-panel'
import { bulkBlock, bulkLine, expectRunStatus, logLine, openReady, seedChain, seedName } from '../../../helpers/console-seed'
import { cleanUp } from '../../../helpers/fn-block'
import { chooseEnvironmentForSetup, clickNodeContextMenuItem } from '../../../helpers/workbench'

const COUNT = 12_000
const PREFIX = 'older-bulk'
const ERROR_LINE = 'older-first-error'
const SECOND_RUN = 'older-second-run'

const tests: string[] = []

test.afterAll(async ({ request }) => {
  await cleanUp(request, tests)
})

/** Load the page again: the open Test, its run and its console come back. */
async function reloadCanvas(page: Page): Promise<void> {
  await page.reload()
  await waitForCanvasLoad(page)
  await chooseEnvironmentForSetup(page)
  await ensureConsoleOpen(page)
}

/** Hold the console at its top until `text` is on screen, loading older lines on the way. */
async function scrollToFirst(page: Page, text: string): Promise<void> {
  await expect
    .poll(
      async () => {
        await logRegion(page).evaluate((el) => {
          el.scrollTop = 0
        })
        return consoleRow(page, text).count()
      },
      { timeout: 120_000, intervals: [50], message: `scrolling up reaches "${text}"` },
    )
    .toBeGreaterThan(0)
}

/** Scroll down screen by screen until `last` shows; returns the numbers of the bulk lines that never showed. */
async function missingOnTheWayDown(page: Page, last: string): Promise<number[]> {
  return logRegion(page).evaluate(
    async (el, { prefix, count, last, limitMs }) => {
      const deadline = performance.now() + limitMs
      const seen = new Set<number>()
      const paint = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      const read = () => {
        const messages = Array.from(el.querySelectorAll('[data-testid="log-entry-message"]')).map((row) =>
          (row.textContent ?? '').trim(),
        )
        const numbers = messages
          .filter((message) => message.startsWith(`${prefix} `))
          .map((message) => Number(message.slice(prefix.length + 1)))
        return { numbers, ended: messages.includes(last) }
      }
      let highest = -1
      while (performance.now() < deadline) {
        const { numbers, ended } = read()
        const lowest = numbers.length > 0 ? Math.min(...numbers) : highest + 1
        if (lowest > highest + 1) {
          // The step went past lines not shown yet.
          el.scrollTop -= Math.floor(el.clientHeight * 0.5)
          await paint()
          continue
        }
        for (const value of numbers) seen.add(value)
        highest = Math.max(highest, ...numbers)
        if (ended) break
        el.scrollTop += Math.floor(el.clientHeight * 0.7)
        await paint()
      }
      return Array.from({ length: count }, (_, index) => index).filter((index) => !seen.has(index))
    },
    { prefix: PREFIX, count: COUNT, last, limitMs: 180_000 },
  )
}

test('12,000 lines and a second run: up to the first line, down through every line, and Clear console empties all of it', async ({
  page,
  request,
}) => {
  test.setTimeout(600_000)
  const name = seedName('older')
  const testId = await seedChain(request, name, [
    logLine('older-error', ERROR_LINE, 'ERROR'),
    bulkBlock('older-lines', PREFIX, COUNT),
    logLine('older-again', SECOND_RUN),
  ])
  tests.push(testId)
  await openReady(page, testId)
  await ensureConsoleOpen(page)
  await expect(downloadLogsButton(page), 'the console offers its log').toBeVisible()

  await page.getByTestId('run-button').click()
  await expectRunStatus(page, 'passed', 180_000)
  await expect(consoleRow(page, `Test '${name}' completed successfully`)).toBeVisible({ timeout: 60_000 })

  await test.step('one page of older lines loads and the view stays on the same line', async () => {
    // A reload leaves the newest page alone in the tab.
    await reloadCanvas(page)
    await expect(consoleRow(page, `Test '${name}' completed successfully`)).toBeVisible({ timeout: 30_000 })
    const sizeOf = async () => Number(await consoleRows(page).first().getAttribute('aria-setsize'))
    const held = await sizeOf()
    expect(held, 'only a part of the lines is loaded').toBeLessThan(COUNT)
    const anchor = await logRegion(page).evaluate((el) => {
      el.scrollTop = 60
      return new Promise<string>((resolve) =>
        requestAnimationFrame(() => {
          const top = el.getBoundingClientRect().top
          const row = Array.from(el.querySelectorAll('[data-testid="log-entry-message"]')).find(
            (candidate) => candidate.getBoundingClientRect().top >= top,
          )
          resolve((row?.textContent ?? '').trim())
        }),
      )
    })
    await expect.poll(sizeOf, { message: 'older lines loaded' }).toBeGreaterThan(held)
    await expect(consoleRow(page, anchor), `the view stays on "${anchor}"`).toBeInViewport()
  })

  await test.step('scrolling up reaches the first line of the first run', async () => {
    await scrollToFirst(page, `Test '${name}' execution started`)
    await expect(consoleRow(page, ERROR_LINE)).toBeVisible()
    await expect(consoleRow(page, bulkLine(PREFIX, 0))).toBeVisible()
  })

  await test.step('a second run while the view is at the top: its lines are there at once at the bottom', async () => {
    await clickNodeContextMenuItem(page, 'older-again', 'Run Current')
    await expectRunStatus(page, 'passed')
    await page.getByRole('button', { name: 'Jump to bottom', exact: true }).click()
    await expect(consoleRow(page, SECOND_RUN).last()).toBeInViewport()
  })

  await test.step('from the top down again every line of the first run shows, then the second run', async () => {
    await scrollToFirst(page, `Test '${name}' execution started`)
    expect(await missingOnTheWayDown(page, SECOND_RUN), 'bulk lines that never showed').toEqual([])
  })

  await test.step('Clear console empties the lines, the error count and what scrolling back finds', async () => {
    await expect(errorBadge(page)).toHaveText('1')
    await clearConsoleButton(page).click()
    await expect(page.getByText('No logs to display', { exact: true })).toBeVisible()
    await expect(errorBadge(page)).toHaveCount(0)

    await clickNodeContextMenuItem(page, 'older-again', 'Run Current')
    await expect(consoleRow(page, SECOND_RUN)).toHaveCount(1)
    await expectRunStatus(page, 'passed')
    await reloadCanvas(page)
    await expect(consoleRow(page, SECOND_RUN), 'after a page load too, only the lines since Clear console').toHaveCount(1)
    await expect(errorBadge(page)).toHaveCount(0)
    const file = await downloadThrough(page, () => downloadLogsButton(page).click())
    expect(file.text, 'Download logs has nothing from before').not.toContain(PREFIX)
    expect(file.text).not.toContain(ERROR_LINE)
    expect(file.text).toContain(SECOND_RUN)
  })
})
