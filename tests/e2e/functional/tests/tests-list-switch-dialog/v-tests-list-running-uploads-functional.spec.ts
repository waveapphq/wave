/** V-TESTS-LIST-RUNNING-UPLOADS: the Tests page running notice names the uploads still going, from the live count (REQ-3.4.3.2, TDATA-14). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { throttleUploads } from '../../../helpers/api-route'
import { BACKEND_URL } from '../../../helpers/config'
import { clearSettledWorkbenchSession } from '../../../helpers/k8s-run'
import { readTestDataUploads } from '../../../helpers/testdata'
import { clearPointerLock, selectEnvironment } from '../../../helpers/workbench'
import { createOwnTest, deleteOwnTest, loadFixture, marker, openSheet, openWorkbench } from '../../testdata/testdata-sheet/helpers'

// 24 KB/s against a 360 KB file: the upload stays in flight for about fifteen seconds.
const SLOW_BYTES_PER_SECOND = 24 * 1024
const SLOW_FILE_BYTES = 360 * 1024
const ONE_UPLOAD = '1 test data upload is still going.'

const ownTestIds: string[] = []

test.afterEach(async ({ request }) => {
  const session = await request.get(`${BACKEND_URL}/workbench/session`).catch(() => null)
  const sessionId = ((await session?.json().catch(() => null))?.data ?? {}).session_id as string | undefined
  if (sessionId) await request.post(`${BACKEND_URL}/workbench/${sessionId}/stop`).catch(() => undefined)
  await clearSettledWorkbenchSession(request)
  for (const id of ownTestIds.splice(0)) await deleteOwnTest(request, id)
})

/** Start one slow upload into the open Test, then start its run, and leave for the Tests page by the sidebar. */
async function uploadThenRunThenLeave(page: Page, testId: string): Promise<void> {
  const sheet = await openSheet(page)
  await throttleUploads(page, SLOW_BYTES_PER_SECOND)
  const body = `slow:${marker('running-notice')}`.padEnd(SLOW_FILE_BYTES, 'x')
  await sheet
    .getByTestId('testdata-upload-input')
    .setInputFiles([{ name: 'slow.txt', mimeType: 'text/plain', buffer: Buffer.from(body, 'utf-8') }])
  await expect(page.locator('[data-upload-row]')).toHaveCount(1)
  await expect
    .poll(async () => (await readTestDataUploads(page.request, testId)).uploads.length, {
      message: 'the server holds the upload in flight',
    })
    .toBe(1)
  await page.keyboard.press('Escape')
  await clearPointerLock(page)

  await selectEnvironment(page)
  await page.getByTestId('run-button').click()
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'running', { timeout: 20_000 })
  // The chip turns running before the run request lands; the Tests page reads the server session.
  await expect
    .poll(async () => {
      const resp = await page.request.get(`${BACKEND_URL}/workbench/session`)
      return (((await resp.json()).data ?? {}).status ?? null) as string | null
    }, { message: 'the server runs the open Test', timeout: 20_000 })
    .toBe('running')

  await page.locator('[data-testid="sidebar"] a[href="/tests"]').click()
  await expect(page.getByTestId('tests-page')).toBeVisible()
  expect((await readTestDataUploads(page.request, testId)).uploads.length, 'the upload is still going').toBe(1)
}

test.describe('V-TESTS-LIST-RUNNING-UPLOADS: the running notice reads the live upload count', () => {
  test('New Test while the open Test runs with an upload going names the upload', async ({ page }) => {
    const own = await createOwnTest(page, loadFixture('running.fixture.json'))
    ownTestIds.push(own.id)
    await openWorkbench(page, own.id)
    await uploadThenRunThenLeave(page, own.id)

    await page.getByRole('button', { name: 'New Test', exact: true }).click()
    const notice = page.getByTestId('switch-test-dialog')
    await expect(notice).toBeVisible()
    await expect(notice.getByRole('heading', { name: 'Test is Running' })).toBeVisible()
    await expect(notice).toContainText(ONE_UPLOAD)
    expect(
      (await readTestDataUploads(page.request, own.id)).uploads.length,
      'the server still counts the upload the notice names',
    ).toBe(1)
  })

  test('opening another Test while the open Test runs with an upload going names the upload', async ({ page }) => {
    const own = await createOwnTest(page, loadFixture('running.fixture.json'))
    const other = await createOwnTest(page, loadFixture())
    ownTestIds.push(own.id, other.id)
    await openWorkbench(page, own.id)
    await uploadThenRunThenLeave(page, own.id)

    // The page stays loaded: the upload's bytes live only in this tab.
    await page.locator('[data-testid="search-input"] input').fill(other.name)
    const row = page.getByTestId('test-row').filter({ hasText: other.name }).first()
    await expect(row).toBeVisible({ timeout: 10_000 })
    await row.getByTestId('test-name').click()

    const notice = page.getByTestId('switch-test-dialog')
    await expect(notice).toBeVisible()
    await expect(notice.getByRole('heading', { name: 'Test is Running' })).toBeVisible()
    await expect(notice).toContainText(ONE_UPLOAD)
  })
})
