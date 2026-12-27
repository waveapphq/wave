/** V-REPORT-SAVED-FILE-SCRIPT-FUNCTIONAL: a report shows printed HTML as text, and a saved one runs only WAVE's own script (REQ-3.7.2.1). */

import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { importFixtureTest } from '../../../helpers/fixture-import'
import { fetchExecutionReport, runTrackedTest } from '../../../helpers/k8s-run'

const FIXTURE = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-script-text.json'), 'utf-8'))
/** The HTML the Log prints: its message without the quotes of the expression. */
const PRINTED = String(FIXTURE.workflow.nodes[0].data.config.values.message).slice(1, -1)
/** What a person who changes a saved file could add to it. */
const FOREIGN = [
  "<script>document.documentElement.dataset.added = 'script'</script>",
  `<img src="missing.png" onerror="document.documentElement.dataset.added = 'handler'">`,
].join('\n')

const root = (page: Page) => page.locator('html')

/** The run's own text is on the page, and nothing in it ran. */
async function expectPrintedAsText(page: Page): Promise<void> {
  await expect(page.locator('.rpt-title')).toBeVisible()
  await expect(page.locator('#rpt-logbody td.rpt-col-msg').filter({ hasText: PRINTED }).first()).toBeVisible()
  await expect(root(page)).not.toHaveAttribute('data-printed')
}

async function expectThemeSwitchWorks(page: Page): Promise<void> {
  await expect(root(page)).not.toHaveClass(/dark/)
  await page.locator('#rpt-theme').click()
  await expect(root(page)).toHaveClass(/dark/)
  await page.locator('#rpt-theme').click()
  await expect(root(page)).not.toHaveClass(/dark/)
}

let testId = ''
let executionId = ''
let artifactId = ''

test.describe('V-REPORT-SAVED-FILE-SCRIPT-FUNCTIONAL: scripts in a report', () => {
  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage()
    testId = await importFixtureTest(page, FIXTURE, { rejectRepairs: true })
    const run = await runTrackedTest(page.request, testId)
    expect(run.verdict).toBe('passed')
    executionId = run.executionId
    await fetchExecutionReport(page.request, executionId)
    const job = await (await page.request.get(`${BACKEND_URL}/executions/${executionId}/report`)).json()
    artifactId = (job.data ?? job).artifact_id
    await page.close()
  })

  test.afterAll(async ({ request }) => {
    if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  })

  /** Export the report from its page in WAVE, as a person does, and return the file's text. */
  async function exportReport(page: Page): Promise<string> {
    await page.goto(`/reports/${executionId}`)
    const downloaded = page.waitForEvent('download')
    await page.getByTestId('export-html-btn').click()
    const file = await downloaded
    expect(file.suggestedFilename()).toBe('report.html')
    return fs.readFileSync(await file.path(), 'utf-8')
  }

  async function openSaved(page: Page, html: string, file: string): Promise<void> {
    fs.writeFileSync(file, html)
    await page.goto(pathToFileURL(file).href)
  }

  test('guard: printed HTML shows as text and the theme switch works, in WAVE and in the saved file', async ({
    page,
  }, testInfo) => {
    await page.goto(`${BACKEND_URL}/artifacts/content/${artifactId}?disposition=inline`)
    await expectPrintedAsText(page)
    await expectThemeSwitchWorks(page)

    await openSaved(page, await exportReport(page), testInfo.outputPath('saved-report.html'))
    await expectPrintedAsText(page)
    await expectThemeSwitchWorks(page)
  })

  test('a script added to the saved file does not run, and the theme switch still works', async ({ page }, testInfo) => {
    const html = await exportReport(page)
    const changed = html.replace('</body>', () => `${FOREIGN}\n</body>`)
    expect(changed, 'the file took the added script').toContain(FOREIGN)

    await openSaved(page, changed, testInfo.outputPath('changed-report.html'))
    await expect(page.locator('.rpt-title')).toBeVisible()
    // The page has loaded, so the added script and the failed image had their turn.
    await expect(root(page), 'neither the added script nor the added handler ran').not.toHaveAttribute('data-added')
    await expectPrintedAsText(page)
    await expectThemeSwitchWorks(page)
  })
})
