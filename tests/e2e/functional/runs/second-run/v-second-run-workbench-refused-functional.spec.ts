/** V-SECOND-RUN-WORKBENCH-REFUSED: a Workbench start refused because another run is in progress says so, and nothing starts (REQ-5.2.7.10, LISTRUN-15). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute, type ApiFailure } from '../../../helpers/api-route'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { openTest } from '../../../helpers/fn-seed'
import { dismissToast, openToasts, toastWith } from '../../../helpers/toasts'
import { RUN_IN_PROGRESS, RUN_NOT_STARTED, deleteEntities, seedQuickTest, uniqueName } from '../../../helpers/tracked-run'
import { chooseEnvironmentForSetup, clickNodeContextMenuItem } from '../../../helpers/workbench'

const OTHER_FAILURE = 'The storage folder cannot be written'

let testId = ''

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  testId = await seedQuickTest(request, uniqueName('zz-second-run-workbench'))
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await deleteEntities(request, { tests: [testId] })
})

/** Answer every run start of the Workbench the way the backend answers the refusal or a failure. */
async function refuseStarts(page: Page, failure: ApiFailure): Promise<void> {
  await failApiRoute(page, apiPathMatcher('/workbench/run'), failure, 'POST')
}

async function expectNothingStarted(page: Page): Promise<void> {
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'idle')
  const session = await (await page.request.get(`${BACKEND_URL}/workbench/session`)).json()
  expect(session.data ?? null, 'no run started').toBeNull()
}

/** The one open toast is an error with this title and text. */
async function expectErrorToast(page: Page, title: string, text: string, what: string): Promise<Locator> {
  const toast = toastWith(page, text)
  await expect(toast, `${what}: the toast says why`).toHaveCount(1, { timeout: 10_000 })
  await expect(toast.getByText(title, { exact: true }), `${what}: its title`).toBeVisible()
  await expect(toast.getByText(text, { exact: true }), `${what}: its exact sentence`).toBeVisible()
  await expect(toast.locator('[data-toast-icon="error"]'), `${what}: an error toast`).toHaveCount(1)
  await expect(openToasts(page), `${what}: one toast`).toHaveCount(1)
  return toast
}

test.describe('V-SECOND-RUN-WORKBENCH-REFUSED: one run at a time in the Workbench', () => {
  test('Run, Debug and Run Current refused for another run in progress show Run not started with that one short sentence, and nothing starts', async ({
    page,
  }) => {
    await openTest(page, testId)
    await chooseEnvironmentForSetup(page)
    await refuseStarts(page, { status: 409, detail: RUN_IN_PROGRESS })

    const starts: Array<{ what: string; press: () => Promise<void> }> = [
      { what: 'Run', press: () => page.getByTestId('run-button').click() },
      { what: 'Debug', press: () => page.getByTestId('debug-button').click() },
      { what: 'Run Current', press: () => clickNodeContextMenuItem(page, 'quick-log', 'Run Current') },
    ]
    for (const start of starts) {
      await test.step(start.what, async () => {
        await start.press()
        const toast = await expectErrorToast(page, RUN_NOT_STARTED, RUN_IN_PROGRESS, start.what)
        await expectNothingStarted(page)
        await dismissToast(page, toast)
      })
    }
  })

  test('a start that fails for another reason keeps the title Run Error', async ({ page }) => {
    await openTest(page, testId)
    await chooseEnvironmentForSetup(page)
    await refuseStarts(page, { status: 500, detail: OTHER_FAILURE })
    await page.getByTestId('run-button').click()
    await expectErrorToast(page, 'Run Error', OTHER_FAILURE, 'Run')
    await expectNothingStarted(page)
  })
})
