/** V-RUNM-NEXT-TEST-FUNCTIONAL: a run's Block states, status and Console lines belong to its Test and go when another Test opens or a tab is Reset (REQ-5.2.7.15, REQ-5.2.1.23). */

import type { BrowserContext } from '@playwright/test'
import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { consoleRows } from '../../../helpers/console-panel'
import { seedName, writeFileBlock } from '../../../helpers/console-seed'
import { cleanUp } from '../../../helpers/fn-block'
import { resetMcpSettings } from '../../../helpers/mcp'
import { SEL, waitUntilHeld } from '../../../helpers/ownership'
import { dontAskAgain, resetWindow, sessionFiles } from '../../../helpers/run-windows'
import {
  block,
  expectBlock,
  expectHolderOfRun,
  expectNoRunShown,
  expectStatus,
  expectWatcherOfRun,
  expectWholeResult,
  freeWorkbench,
  openNextFromList,
  openTab,
  paintedBlocks,
  pressRun,
  seedFollowed,
  startAssistantRun,
  startRunHere,
  takeOverFromAssistant,
  testNameOnCanvas,
} from '../../../helpers/run-tabs'
import { stopRunsOf } from '../../../helpers/tracked-run'

// Both Tests hold Blocks of the same ids, so one Test's states would show on the other.
const TAG = 'nexttest'

const open: BrowserContext[] = []
const track = (context: BrowserContext) => open.push(context)
const testIds: string[] = []

async function seed(request: APIRequestContext, what: string, holds: number[], tag = TAG, withFile = false) {
  const extra = withFile ? [writeFileBlock(`${tag}-file`, 'kept.txt')] : []
  const seeded = await seedFollowed(request, seedName(what), tag, holds, extra)
  testIds.push(seeded.id)
  return seeded
}

const resetLink = (page: Page) => page.getByTestId('breadcrumb-reset-link')

/** The next Test is open and clean in the tab that opened it and in the one that watches it. */
async function expectNextIsClean(holder: Page, watcher: Page, name: string): Promise<void> {
  for (const [page, what] of [[holder, 'the holder'], [watcher, 'the watcher']] as const) {
    await expect(testNameOnCanvas(page), what).toContainText(name, { timeout: 15_000 })
    await expect(block(page, `${TAG}-log-0`), `${what} shows the next Test's Blocks`).toBeVisible()
    await expectNoRunShown(page, what)
    await expect(resetLink(page), `${what} has nothing to reset`).toBeDisabled()
  }
}

test.beforeEach(async ({ request }) => {
  await freeWorkbench(request)
})

test.afterEach(async ({ page, request }) => {
  for (const context of open.splice(0)) await context.close().catch(() => {})
  await stopRunsOf(request, testIds)
  await freeWorkbench(request)
  await resetMcpSettings(page)
  await cleanUp(request, testIds.splice(0))
})

test("after a person's own run the next Test opens clean, in the holder's tab and in the watching one", async ({ browser, request }) => {
  const run = await seed(request, 'next own', [500])
  const next = await seed(request, 'next after own', [500])
  const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`)
  const watcher = await openTab(browser, track)
  await expect(watcher.locator(SEL.bannerPerson)).toBeVisible()
  await startRunHere(holder)
  await expectWholeResult(holder, run, 'the holder')
  await expectWholeResult(watcher, run, 'the watcher')

  await openNextFromList(holder, next)
  await expectNextIsClean(holder, watcher, next.name)
})

for (const takenOver of [false, true]) {
  const how = takenOver ? 'taken over' : 'watched'
  test(`after an assistant's run that was ${how} the next Test opens clean, in the holder's tab and in the watching one`, async ({
    browser,
    page,
    request,
  }) => {
    const run = await seed(request, `next ${how}`, takenOver ? [9_000] : [1_500])
    const next = await seed(request, `next after ${how}`, [500])
    const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`)
    await waitUntilHeld(request)
    const watcher = await openTab(browser, track)
    await expect(watcher.locator(SEL.bannerPerson)).toBeVisible()
    const { mirrored } = await startAssistantRun(page, run.id)
    expect(mirrored).toBe(true)
    if (takenOver) {
      await takeOverFromAssistant(holder)
      await expectHolderOfRun(holder, 'the taker')
    }
    await expectWholeResult(holder, run, 'the holder')
    await expectWholeResult(watcher, run, 'the watcher')
    await expect(holder.locator(SEL.banner)).toHaveCount(0)

    await openNextFromList(holder, next)
    await expectNextIsClean(holder, watcher, next.name)
  })
}

test("an assistant's run takes the place of a tab's own Test, under its own name, and stays after the end", async ({ browser, page, request }) => {
  const own = await seed(request, 'own open', [500], 'owntest')
  const run = await seed(request, 'takes the place', [8_000])
  const tab = await openTab(browser, track, `/workbench?editTest=${own.id}`)
  await waitUntilHeld(request)
  await expect(block(tab, 'owntest-log-0')).toBeVisible()
  const { mirrored } = await startAssistantRun(page, run.id)
  expect(mirrored).toBe(true)

  await test.step("during the run the tab shows the run's Test", async () => {
    await expect(tab.locator(SEL.bannerMcp)).toBeVisible({ timeout: 15_000 })
    await expect(testNameOnCanvas(tab)).toContainText(run.name)
    await expect(testNameOnCanvas(tab)).not.toContainText(own.name)
    await expect(block(tab, 'owntest-log-0')).toHaveCount(0)
    await expectBlock(tab, `${TAG}-log-0`, 'success', 'the watching tab')
    await expect(tab, 'a watching tab has a plain address').toHaveURL(/\/workbench$/)
  })
  await test.step('after the end it stays on that Test with its result', async () => {
    await expectWholeResult(tab, run, 'the tab')
    await expect(tab.locator(SEL.banner)).toHaveCount(0)
    await expect(testNameOnCanvas(tab)).toContainText(run.name)
    await expect(tab, "the address names the run's Test").toHaveURL(new RegExp(`editTest=${run.id}`))
    await expect(tab.getByTestId('toolbar-save-button'), 'nothing is marked unsaved').toBeDisabled()
  })
})

test('Reset in a watching tab asks with two choices and clears that tab only', async ({ browser, request }) => {
  const run = await seed(request, 'watcher reset', [3_000], TAG, true)
  const holder = await openTab(browser, track, `/workbench?editTest=${run.id}`)
  const watcher = await openTab(browser, track)
  await expect(watcher.locator(SEL.bannerPerson)).toBeVisible()
  await pressRun(holder)
  await expectWatcherOfRun(watcher, 'the watcher')
  await expect(resetLink(watcher), 'no Reset while the run goes').toBeDisabled()
  await expectWholeResult(holder, run, 'the holder')
  await expectWholeResult(watcher, run, 'the watcher')
  const files = await sessionFiles(holder)
  expect(files).toEqual(['kept.txt'])

  const win = resetWindow(watcher)
  const pressReset = () => win.getByRole('button', { name: 'Reset', exact: true }).click()
  await test.step('the window has Run State, locked on, and Console Logs, and nothing else', async () => {
    await resetLink(watcher).click()
    await expect(win).toBeVisible()
    await expect(win.getByRole('checkbox')).toHaveCount(2)
    const runState = win.getByRole('checkbox', { name: /^Run State/ })
    await expect(runState).toBeChecked()
    await expect(runState).toBeDisabled()
    await expect(win.getByRole('checkbox', { name: /^Console Logs/ })).toBeChecked()
    await expect(dontAskAgain(win)).toHaveCount(0)
    await expect(win.getByRole('button')).toHaveText(['Cancel', 'Reset'])
    await win.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(win).toHaveCount(0)
    await expectStatus(watcher, 'passed', 'Cancel changes nothing')
  })
  await test.step('with Console Logs off the states go and the lines stay', async () => {
    await resetLink(watcher).click()
    await win.getByRole('checkbox', { name: /^Console Logs/ }).click()
    await pressReset()
    await expectStatus(watcher, 'idle', 'the watcher')
    await expect(paintedBlocks(watcher)).toHaveCount(0)
    await expect(consoleRows(watcher).first()).toBeVisible()
  })
  await test.step('with Console Logs on the lines go too, and then there is nothing left to reset', async () => {
    await expect(resetLink(watcher), 'the lines can still be cleared').toBeEnabled()
    await resetLink(watcher).click()
    await pressReset()
    await expectNoRunShown(watcher, 'the watcher')
    await expect(resetLink(watcher)).toBeDisabled()
    await expect(watcher.locator(SEL.bannerPerson), 'it still watches').toBeVisible()
  })
  await test.step("the holder's tab, the files and the session stay", async () => {
    await expectWholeResult(holder, run, 'the holder')
    expect(await sessionFiles(holder)).toEqual(files)
    const session = await (await request.get(`${BACKEND_URL}/workbench/session`)).json()
    expect(session.data?.status).toBe('passed')
  })
})
