/** V-RUNM-HOLDER-FOREIGN-RUN-FUNCTIONAL: a tab that holds the session with one Test open shows nothing of a run of another Test (RUNM-1, RUNM-10, REQ-5.2.7.15). */

import type { BrowserContext } from '@playwright/test'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { SEL, ownershipState, resetOwnership, waitUntilHeld } from '../../../helpers/ownership'
import { expectNoRunShown, testNameOnCanvas } from '../../../helpers/run-tabs'
import { toastWith } from '../../../helpers/toasts'
import { RUN_IN_PROGRESS } from '../../../helpers/tracked-run'
import { chooseEnvironmentForSetup, holdsFor } from '../../../helpers/workbench'
import {
  loadFixture,
  importFixture,
  environmentId,
  openHolderWithTest,
  allowRunAttach,
  startTrackedRun,
  pollExecutionTerminal,
} from './helpers'

const open: BrowserContext[] = []

test.describe('V-RUNM-HOLDER-FOREIGN-RUN-FUNCTIONAL: a run of another Test and the holder tab', () => {
  test.beforeEach(async ({ request }) => {
    await resetOwnership(request)
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  })

  test.afterEach(async ({ request }) => {
    for (const context of open.splice(0)) await context.close().catch(() => {})
    await resetOwnership(request)
    // The finished tracked run stays the server's session until it is cleared.
    await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  })

  test('the holder tab stays Idle on its own Test through the run, and Run is refused', async ({ browser, request }) => {
    const ownFixture = loadFixture()
    const openId = await importFixture(request, ownFixture)
    const runId = await importFixture(request, loadFixture())
    const envId = await environmentId(request)

    const holder = await openHolderWithTest(browser, openId, (c) => open.push(c))
    await waitUntilHeld(request)
    await allowRunAttach(holder)
    await chooseEnvironmentForSetup(holder)

    const executionId = await startTrackedRun(request, runId, envId)

    await expect
      .poll(async () => (await ownershipState(request)).run?.test_id, { message: 'the run of the other Test is announced' })
      .toBe(runId)

    await test.step('the holder tab shows its own Test, Idle, with nothing of the run', async () => {
      await holdsFor(holder, 2_000, async () => {
        await expect(testNameOnCanvas(holder)).toContainText(String(ownFixture.name))
        await expectNoRunShown(holder, 'the holder tab')
      })
      await expect(holder.locator('[data-testid="action-stop-button"]')).toHaveCount(0)
    })
    await test.step('pressing Run is refused', async () => {
      await holder.locator(SEL.runButton).click()
      await expect(toastWith(holder, RUN_IN_PROGRESS)).toBeVisible()
      await expectNoRunShown(holder, 'the holder tab')
    })

    expect(await pollExecutionTerminal(request, executionId)).toBe('passed')

    await test.step('the end of the run changes nothing either', async () => {
      await expect.poll(async () => (await ownershipState(request)).run ?? null).toBeNull()
      await holdsFor(holder, 1_000, () => expectNoRunShown(holder, 'the holder tab'))
      await expect(holder).toHaveURL(new RegExp(`/workbench\\?.*editTest=${openId}`))
      await expect(holder.locator(SEL.runButton)).toBeEnabled()
    })
  })
})
