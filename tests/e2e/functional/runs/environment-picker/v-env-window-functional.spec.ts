/** V-ENV-WINDOW: choosing an Environment in the Workbench goes through the one Environment window (REQ-5.2.1.28, ENV-14). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { createValidTest, logNode, openTest, releaseWorkbenchOwnership, startEdge } from '../../../helpers/fn-seed'
import { pluginBlock } from '../../../helpers/fn-block'
import { leaveWorkbenchAndReturn, reloadWorkbench } from '../../../helpers/layout-kept'
import { uniqueName } from '../../../helpers/tracked-run'
import { openBlockSheet, openEnvironmentWindow, selectEnvironment } from '../../../helpers/workbench'
import { openScriptSheet, runButton } from '../../script-blocks/python-block/editor-helpers'
import {
  MANAGE,
  allRows,
  environmentRow,
  environmentSearch,
  openWorkbenchOn,
  pickEnvironmentRow,
  readEnvironmentList,
  runInWorkbench,
  seedEnvironment,
} from './picker-helpers'

const PREFIX = `zz-env-window-${randomUUID().slice(0, 4)}`
const PYTHON_ID = 'env-window-python'
const NONE_CHOSEN = 'Select Environment'

let testId = ''
let testName = ''
let alpha = ''
let beta = ''
let gamma = ''
const envIds: string[] = []

const opener = (page: Page): Locator => page.getByTestId('environment-selector')
const windowOf = (page: Page): Locator => page.getByTestId('run-dialog-content')

/** No run of the Workbench exists: the session is empty. */
async function expectNothingStarted(page: Page): Promise<void> {
  const body = await (await page.request.get(`${BACKEND_URL}/workbench/session`)).json()
  expect(body.data ?? null, 'no run started').toBeNull()
  await expect(page.getByTestId('workflow-status')).toHaveAttribute('data-status', 'idle')
}

/** The row is not cut at the top or bottom of the list, and its left end shows; a row is as wide as the longest name. */
async function expectRowInView(win: Locator, name: string, message: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const row = await environmentRow(win, name).boundingBox()
        const list = await win.getByTestId('environments-scroll-area').boundingBox()
        if (!row || !list) return false
        const wholeHeight = row.y >= list.y - 1 && row.y + row.height <= list.y + list.height + 1
        return wholeHeight && row.x >= list.x - 1 && row.x < list.x + list.width
      },
      { message },
    )
    .toBe(true)
}

test.beforeAll(async ({ request }) => {
  await ensureEnvironment(request)
  alpha = uniqueName(`${PREFIX} alpha`)
  beta = uniqueName(`${PREFIX} beta`)
  gamma = uniqueName(`${PREFIX} gamma`)
  for (const name of [gamma, alpha, beta]) envIds.push(await seedEnvironment(request, name))
  testName = uniqueName(`${PREFIX} test`)
  testId = await createValidTest(request, {
    name: testName,
    nodes: [
      logNode('env-window-log', 'Say hello', "'env window'", { x: 400, y: 120 }),
      pluginBlock(PYTHON_ID, 'Python', 'python', 'system', { values: { script_type: 'source', script: "print('env window')" }, position: { x: 400, y: 260 } }),
    ],
    edges: [startEdge('env-window-log'), { id: 'e-log-python', source: 'env-window-log', target: PYTHON_ID, type: 'default' }],
  })
})

test.beforeEach(async ({ request }) => {
  await releaseWorkbenchOwnership(request)
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  for (const id of envIds) await request.delete(`${BACKEND_URL}/environments/${id}`).catch(() => undefined)
})

test.describe('V-ENV-WINDOW: the Environment window of the Workbench', () => {
  test('a click on a row picks it, closes the window and starts nothing; the next opening has it on top and filled', async ({ page }) => {
    await openWorkbenchOn(page, testId)
    await expect(opener(page)).toHaveText(NONE_CHOSEN)

    const win = await openEnvironmentWindow(page)
    await expect(win).toHaveAccessibleName(NONE_CHOSEN)
    await expect(win, "the Test's name stands under the title").toHaveAccessibleDescription(testName)
    for (const name of ['Cancel', 'Run', 'Debug', 'Select']) {
      await expect(win.getByRole('button', { name, exact: true }), `the window has no ${name}`).toHaveCount(0)
    }
    const first = await readEnvironmentList(win)
    expect(first.labels, 'no Environment was used: no labels').toEqual([])
    expect(first.filled, 'nothing is chosen yet').toEqual([])
    expect(first.top.filter((name) => [alpha, beta, gamma].includes(name)), 'from A to Z').toEqual([alpha, beta, gamma])

    await environmentRow(win, beta).click()
    await expect(win).toBeHidden()
    await expect(opener(page)).toHaveText(beta)
    await expect(opener(page), 'focus is back on the button').toBeFocused()
    await expectNothingStarted(page)

    const again = await readEnvironmentList(await openEnvironmentWindow(page))
    expect(again.top[0], 'the chosen one is the first row').toBe(beta)
    expect(again.filled).toEqual([beta])
    expect(allRows(again).filter((name) => name === beta), 'it shows once').toHaveLength(1)
    expect(again.labels, 'a choice with nothing run is not recent').not.toContain('Recent')
  })

  test('Escape, the X and a click outside change nothing and give focus back; Escape with text in the search box only clears it', async ({
    page,
  }) => {
    await openWorkbenchOn(page, testId)
    await selectEnvironment(page, beta)

    const ways: Array<{ what: string; close: (win: Locator) => Promise<void> }> = [
      { what: 'Escape', close: () => page.keyboard.press('Escape') },
      { what: 'the X', close: (win) => win.getByRole('button', { name: 'Close', exact: true }).click() },
      { what: 'a click outside', close: () => page.mouse.click(5, 5) },
    ]
    for (const way of ways) {
      await test.step(way.what, async () => {
        const win = await openEnvironmentWindow(page)
        await expect(environmentSearch(win), 'the cursor stands in the search box').toBeFocused()
        await way.close(win)
        await expect(win).toBeHidden()
        await expect(opener(page), 'the choice is as before').toHaveText(beta)
        await expect(opener(page), 'focus is back on the button').toBeFocused()
      })
    }

    await test.step('Escape with text, then Escape with an empty box', async () => {
      const win = await openEnvironmentWindow(page)
      await environmentSearch(win).fill('alpha')
      await page.keyboard.press('Escape')
      await expect(environmentSearch(win), 'the first Escape clears the box').toHaveValue('')
      await expect(win, 'and leaves the window open').toBeVisible()
      await page.keyboard.press('Escape')
      await expect(win).toBeHidden()
      await expect(opener(page)).toHaveText(beta)
    })
  })

  test('a search shows its matches as one list, clearing it brings the list back, and Enter picks when one row is left', async ({ page }) => {
    await openWorkbenchOn(page, testId)
    await selectEnvironment(page, gamma)
    const win = await openEnvironmentWindow(page)
    const before = await readEnvironmentList(win)
    const search = environmentSearch(win)
    const tokenOf = (name: string) => name.slice(`${PREFIX} `.length)

    await test.step('several matches: one list from A to Z with no labels, and Enter picks nothing', async () => {
      await search.fill(PREFIX.toUpperCase())
      await expect.poll(async () => allRows(await readEnvironmentList(win))).toEqual([alpha, beta, gamma])
      expect((await readEnvironmentList(win)).labels).toEqual([])
      await search.press('Enter')
      await expect(win, 'Enter with three rows left picks nothing').toBeVisible()
      await expect(opener(page)).toHaveText(gamma)
    })

    await test.step('no match', async () => {
      await search.fill('zz-no-such-environment')
      await expect(win.getByText('No environments found', { exact: true })).toBeVisible()
      expect(allRows(await readEnvironmentList(win))).toEqual([])
    })

    await test.step('the clear button empties the box, keeps the cursor there and brings the list back', async () => {
      await win.getByRole('button', { name: 'Clear search', exact: true }).click()
      await expect(search).toHaveValue('')
      await expect(search).toBeFocused()
      expect(await readEnvironmentList(win), 'the list is as it was').toEqual(before)
      await expectRowInView(win, gamma, 'the filled row is in view')
    })

    await test.step('one match: Enter picks it', async () => {
      await search.fill(tokenOf(alpha))
      await expect.poll(async () => allRows(await readEnvironmentList(win))).toEqual([alpha])
      await search.press('Enter')
      await expect(win).toBeHidden()
      await expect(opener(page)).toHaveText(alpha)
    })

    await test.step('the pick found by a search is the first row of the next opening', async () => {
      const again = await readEnvironmentList(await openEnvironmentWindow(page))
      expect(again.top[0]).toBe(alpha)
      expect(again.filled).toEqual([alpha])
    })
  })

  test('the choice is kept after leaving the Workbench and after a reload; a new tab starts with none chosen', async ({ page }) => {
    await openWorkbenchOn(page, testId)
    await selectEnvironment(page, beta)

    await leaveWorkbenchAndReturn(page)
    await expect(opener(page), 'after leaving and coming back').toHaveText(beta)

    await reloadWorkbench(page)
    await expect(opener(page), 'after a reload').toHaveText(beta)
    const win = await openEnvironmentWindow(page)
    expect((await readEnvironmentList(win)).filled, 'the window opens on the kept choice').toEqual([beta])
    await expect(win.getByRole('checkbox'), 'no Remember selection checkbox').toHaveCount(0)

    await releaseWorkbenchOwnership(page.request)
    const tab = await page.context().newPage()
    await tab.goto(`/workbench?editTest=${testId}`)
    await waitForCanvasLoad(tab)
    await expect(opener(tab), 'a new tab starts with none').toHaveText(NONE_CHOSEN)
    await tab.close()
  })

  test('a choice remembered by the old checkbox is not used and leaves the browser', async ({ page }) => {
    await page.goto('/dashboard')
    await page.evaluate((id) => {
      localStorage.setItem('wave_remember_env_selection', 'true')
      localStorage.setItem('wave_selected_environment', id)
    }, envIds[0])
    await openWorkbenchOn(page, testId)
    await expect(opener(page)).toHaveText(NONE_CHOSEN)
    const left = await page.evaluate(() =>
      ['wave_remember_env_selection', 'wave_selected_environment'].filter((key) => localStorage.getItem(key) !== null),
    )
    expect(left, 'both old entries are gone').toEqual([])
  })

  test('the keyboard walks from the search box over the rows to Manage Environments and back, and Enter picks a row', async ({ page }) => {
    await openWorkbenchOn(page, testId)
    const win = await openEnvironmentWindow(page)
    const search = environmentSearch(win)
    await search.fill(PREFIX)
    await expect.poll(async () => allRows(await readEnvironmentList(win))).toEqual([alpha, beta, gamma])

    for (const name of [alpha, beta, gamma, MANAGE]) {
      await page.keyboard.press('ArrowDown')
      await expect(win.getByRole('button', { name, exact: true }), `arrow down reaches ${name}`).toBeFocused()
    }
    for (const name of [gamma, beta, alpha]) {
      await page.keyboard.press('ArrowUp')
      await expect(environmentRow(win, name), `arrow up reaches ${name}`).toBeFocused()
    }
    await page.keyboard.press('ArrowUp')
    await expect(search, 'arrow up on the first row goes back to the box').toBeFocused()

    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(win).toBeHidden()
    await expect(opener(page)).toHaveText(beta)
    await expect(opener(page)).toBeFocused()
  })

  for (const start of [
    { word: 'Run', title: 'Run Test', buttonId: 'run-button' },
    { word: 'Debug', title: 'Debug Test', buttonId: 'debug-button' },
  ]) {
    test(`${start.word} with none chosen opens the window with a footer; a click only picks, and ${start.word} sets the Environment and starts`, async ({
      page,
    }) => {
      await openWorkbenchOn(page, testId)
      const button = page.getByTestId(start.buttonId)
      await button.click()
      const win = windowOf(page)
      await expect(win).toBeVisible()
      await expect(win).toHaveAccessibleName(start.title)
      await expect(win).toHaveAccessibleDescription(testName)
      await expect(environmentSearch(win), 'the cursor stands in the search box').toBeFocused()
      const go = win.getByRole('button', { name: start.word, exact: true })
      await expect(go, `${start.word} waits for a pick`).toBeDisabled()

      await test.step('Cancel after a pick changes nothing', async () => {
        await pickEnvironmentRow(win, alpha)
        await expect(go).toBeEnabled()
        await win.getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(win).toBeHidden()
        await expect(opener(page), 'still none chosen').toHaveText(NONE_CHOSEN)
        await expect(button, 'focus is back on what opened the window').toBeFocused()
        await expectNothingStarted(page)
      })

      await test.step(`${start.word} starts with the picked Environment`, async () => {
        await button.click()
        await pickEnvironmentRow(win, alpha)
        await pickEnvironmentRow(win, gamma)
        await runInWorkbench(page, go)
        await expect(win).toBeHidden()
        await expect(opener(page)).toHaveText(gamma)
      })

      await test.step('the run put it under Recent', async () => {
        await selectEnvironment(page, beta)
        expect((await readEnvironmentList(await openEnvironmentWindow(page))).recent).toEqual([gamma])
      })
    })
  }

  test('Run in the Python editor with none chosen opens the window with Run; Cancel gives focus back to the editor', async ({ page }) => {
    await openTest(page, testId)
    const sheet = await openScriptSheet(page, await openBlockSheet(page, PYTHON_ID))
    await runButton(sheet).click()
    const win = windowOf(page)
    await expect(win).toBeVisible()
    await expect(win).toHaveAccessibleName('Run Test')
    await expect(win, 'the name of the open Test').toHaveAccessibleDescription(testName)
    await pickEnvironmentRow(win, alpha)
    await win.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(win).toBeHidden()
    await expect(sheet, 'the editor stays open').toBeVisible()
    await expect(runButton(sheet), "focus is back on the editor's Run").toBeFocused()
    await expect(opener(page)).toHaveText(NONE_CHOSEN)

    await runButton(sheet).click()
    await pickEnvironmentRow(win, beta)
    await runInWorkbench(page, win.getByRole('button', { name: 'Run', exact: true }))
    await expect(win).toBeHidden()
    await expect(opener(page), 'the pick is the chosen Environment').toHaveText(beta)
  })
})
