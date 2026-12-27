/** V-CONSOLE-COPY-INSECURE: the console's copies on a plain HTTP address that is not localhost (REQ-3.4.2.7). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, FRONTEND_PORT } from '../../../helpers/config'
import {
  clearSelection,
  clipboardText,
  consoleRow,
  copyLogsButton,
  ensureConsoleOpen,
  logRegion,
  menuItem,
  openRowMenu,
  rowText,
  selectText,
} from '../../../helpers/console-panel'
import { expectRunStatus, logLine, openReady, seedChain, seedName } from '../../../helpers/console-seed'
import { cleanUp } from '../../../helpers/fn-block'
import { clearSettledWorkbenchSession, openRunHistory, runTrackedTest } from '../../../helpers/k8s-run'
import { deleteEntities, e2eEnvironmentId, seedSuite, startTrackedRun, waitForRunEnd } from '../../../helpers/tracked-run'

// The browser resolves it to the loopback; the API accepts private network origins only (security.cors_origin_regex).
const INSECURE_HOST = '192.168.0.10'

test.use({
  baseURL: `http://${INSECURE_HOST}:${FRONTEND_PORT}`,
  launchOptions: { args: [`--host-resolver-rules=MAP ${INSECURE_HOST} 127.0.0.1`] },
})

const FIRST = 'insecure-alpha collected the orders'
const SECOND = 'insecure-beta sorted the orders'
const THIRD = 'insecure-gamma sent the orders'
const UNTOUCHED = 'nothing was copied'

let testId = ''
let suiteId = ''
let testRun = ''
let suiteRun = ''

test.beforeAll(async ({ request }) => {
  testId = await seedChain(request, seedName('copy insecure'), [
    logLine('insecure-first', FIRST),
    logLine('insecure-second', SECOND),
    logLine('insecure-third', THIRD),
  ])
  suiteId = await seedSuite(request, seedName('copy insecure suite'), [testId])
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

const SURFACES: Array<{ title: string; open(page: Page): Promise<void> }> = [
  {
    title: 'the live Workbench',
    open: async (page) => {
      await openReady(page, testId)
      await page.getByTestId('run-button').click()
      await expectRunStatus(page, 'passed')
    },
  },
  { title: 'Workbench history', open: (page) => openRunHistory(page, testRun) },
  {
    title: 'the Execution page',
    open: async (page) => {
      await page.goto(`/executions/${suiteRun}`)
      await expect(page.getByTestId('execution-detail-page')).toBeVisible()
    },
  },
]

/** A localhost page of the same browser, which may read the clipboard the insecure page writes. */
async function openClipboardReader(page: Page): Promise<Page> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BACKEND_URL })
  const reader = await page.context().newPage()
  await reader.goto(`${BACKEND_URL}/health`)
  await page.bringToFront()
  return reader
}

/** Put a known text on the clipboard, so a copy that does nothing shows. */
async function resetClipboard(reader: Page): Promise<void> {
  await reader.evaluate((text) => navigator.clipboard.writeText(text), UNTOUCHED)
  expect(await clipboardText(reader)).toBe(UNTOUCHED)
}

for (const surface of SURFACES) {
  test(`${surface.title}: every copy reaches the clipboard whole on an insecure address`, async ({ page }) => {
    await surface.open(page)
    expect(new URL(page.url()).hostname).toBe(INSECURE_HOST)
    expect(await page.evaluate(() => window.isSecureContext), 'the address is insecure').toBe(false)
    expect(await page.evaluate(() => 'clipboard' in navigator), 'the page has no clipboard API').toBe(false)
    const reader = await openClipboardReader(page)

    await ensureConsoleOpen(page)
    const first = consoleRow(page, FIRST)
    const second = consoleRow(page, SECOND)
    const third = consoleRow(page, THIRD)
    await expect
      .poll(async () => {
        await logRegion(page).evaluate((el) => {
          el.scrollTop = 0
        })
        return third.count()
      }, { message: 'the three lines are on screen' })
      .toBe(1)
    for (const row of [first, second, third]) await row.scrollIntoViewIfNeeded()
    const rows = [await rowText(first), await rowText(second), await rowText(third)]
    for (const [index, message] of [FIRST, SECOND, THIRD].entries()) expect(rows[index]).toContain(message)

    /** Right-click a row, click a copy item and check what reached the clipboard. */
    const expectCopied = async (row: typeof first, item: string, text: string, label: string): Promise<void> => {
      await resetClipboard(reader)
      await menuItem(await openRowMenu(page, row), item).click()
      await expect.poll(() => clipboardText(reader), { message: `${item}, ${label}` }).toBe(text)
      await expect(page.getByRole('menu')).toHaveCount(0)
    }

    await test.step('Copy logs in the header copies the lines', async () => {
      await resetClipboard(reader)
      await copyLogsButton(page).click()
      await expect.poll(() => clipboardText(reader), { message: 'Copy logs' }).toContain(rows.join('\n'))
    })

    await test.step('no selection: Copy Row gives the row whole', async () => {
      await clearSelection(page)
      await expectCopied(second, 'Copy Row', rows[1], 'no selection')
    })

    await test.step('part of one row: Copy Selection gives exactly it, Copy Row the row whole', async () => {
      const part = { from: { row: first, at: 5 }, to: { row: first, at: 20 } }
      expect(await selectText(page, part.from, part.to)).toBe(FIRST.slice(5, 20))
      await expectCopied(first, 'Copy Selection', FIRST.slice(5, 20), 'part of one row')
      await selectText(page, part.from, part.to)
      await expectCopied(first, 'Copy Row', rows[0], 'part of one row')
    })

    await test.step('several rows: Copy Selection gives exactly them, Copy Rows the rows whole', async () => {
      const selection = [FIRST.slice(5), rows[1], rows[2].slice(0, rows[2].indexOf(THIRD) + 10)].join('\n')
      await selectText(page, { row: first, at: 5 }, { row: third, at: 10 })
      await expectCopied(second, 'Copy Selection', selection, 'several rows')
      await selectText(page, { row: first, at: 5 }, { row: third, at: 10 })
      await expectCopied(second, 'Copy Rows', rows.join('\n'), 'several rows')
    })
  })
}
