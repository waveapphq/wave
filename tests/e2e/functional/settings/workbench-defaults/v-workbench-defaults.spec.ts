/** V-WORKBENCH-DEFAULTS: the four pages of Settings > General, the defaults a canvas starts with, and what a save does to the open one (REQ-5.2.1.42, REQ-4.7.17, REQ-4.7.18). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import {
  consoleRow,
  displayOptionsMenu,
  ensureConsoleOpen,
  expectDisplayOptions,
  openDisplayOptions,
  setDisplayOption,
  showLevels,
} from '../../../helpers/console-panel'
import { logLine } from '../../../helpers/console-seed'
import { libraryFunction } from '../../../helpers/fn-block'
import {
  GENERAL_PAGES,
  chooseSetting,
  expectGeneralLoaded,
  generalButton,
  generalGroup,
  generalHeading,
  generalNavItem,
  generalUrl,
  openGeneralFromMenu,
  openGeneralPage,
  settingSelect,
  settingSwitch,
  settingsPage,
  toggleSetting,
} from '../../../helpers/general-settings'
import {
  callBackend,
  leaveBackend,
  pointPageAt,
  seedSuiteOn,
  seedTestOn,
  startRunOn,
  waitForRunOn,
} from '../../../helpers/page-backend'
import {
  expectRuntimeOptions,
  openRuntimeOptions,
  runtimeOptionsMenu,
  setLogLevel,
  setRuntimeOption,
} from '../../../helpers/runtime-options'
import { removeSpawnedBackends, spawnBackend, type SpawnedBackend } from '../../../helpers/spawn-backend'
import { dropBelowStart } from '../../../helpers/workbench'

const TEST_NAME = 'Defaults Test'
const SHIPPED = {
  runtime_options: { reset_state_on_run: false, pause_on_errors: false, pause_on_first_block: false },
  console: { timestamps: true, level: true, source: true, system_logs: true, text_size: 12 },
}

let backend: SpawnedBackend

test.describe.configure({ timeout: 180_000 })

// Every test saves settings, so each has a WAVE of its own and the shared stack keeps its settings.
test.beforeEach(async ({ page }) => {
  backend = await spawnBackend()
  await pointPageAt(page, backend)
})

test.afterEach(async ({ page }) => {
  await leaveBackend(page)
  await removeSpawnedBackends()
})

const defaults = (request: APIRequestContext) => callBackend(request, backend, 'GET', '/settings/workbench-defaults')
const levels = (request: APIRequestContext) => callBackend(request, backend, 'GET', '/settings/log-level')
const save = (page: Page, name: 'Logging' | 'Workbench'): Promise<void> => generalButton(page, name, 'Save').click()
const applyWindow = (page: Page, kind: 'Test' | 'Function' = 'Test'): Locator =>
  page.getByRole('alertdialog', { name: `Apply to the Open ${kind}?`, exact: true })
const press = (win: Locator, name: string): Promise<void> => win.getByRole('button', { name, exact: true }).click()

const seedTest = (request: APIRequestContext): Promise<string> =>
  seedTestOn(request, backend, TEST_NAME, [logLine('defaults-log', 'defaults-line')])

async function openSaved(page: Page, testId: string): Promise<void> {
  await page.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(page)
}

async function toWorkbench(page: Page): Promise<void> {
  await page.getByTestId('sidebar').getByRole('link', { name: 'Workbench', exact: true }).click()
  await waitForCanvasLoad(page)
}

/** Open a General page without leaving the app, so the canvas stays open behind it. */
async function toGeneral(page: Page, name: 'Logging' | 'Workbench'): Promise<void> {
  await page.getByTestId('sidebar').getByRole('link', { name: 'Settings', exact: true }).click()
  await expectGeneralLoaded(page, 'Logging')
  await openGeneralFromMenu(page, name)
}

test('General is an open group of four pages, bare Settings opens Logging, and every page has its rows', async ({ page }) => {
  for (const address of ['/settings', '/settings/general']) {
    await page.goto(address)
    await expectGeneralLoaded(page, 'Logging')
    await expect(generalNavItem(page, 'Logging')).toHaveAttribute('aria-current', 'page')
  }
  await expect(generalGroup(page)).toHaveAttribute('aria-expanded', 'true')
  await expect(
    page.getByTestId('settings-sections').getByRole('group', { name: 'General', exact: true }).getByRole('link'),
  ).toHaveText([...GENERAL_PAGES])

  const texts: Record<(typeof GENERAL_PAGES)[number], string[]> = {
    Logging: [
      'WAVE Log Level',
      'What the WAVE server writes to its own log.',
      'Run Log Level',
      'What Tests, Suites, Regressions and Functions write when they run.',
    ],
    Workbench: [
      'What each Test or Function starts with. Changes made in the Workbench last until it is closed.',
      'Runtime Options',
      'Log Level',
      'Follows Run Log Level, which all runs share.',
      'Reset State on Run',
      'Clears what the last run left before each Run or Debug from the toolbar.',
      'Pause on Errors',
      'Stops at the failed Block until the run is continued.',
      'Pause on First Block',
      'Stops before the first Block runs. Applies to Debug only.',
      'Console',
      'Timestamps',
      'Column with the time of each line.',
      'Level',
      'Column with the log level of each line.',
      'Source',
      'Column with the Block that wrote each line.',
      'System Logs',
      'Lines WAVE writes itself, such as the start and end of a run.',
      'Text Size',
      'Size of the console text in pixels, 10 to 18.',
    ],
    'Time Zone': ['How timestamps are shown in this browser.'],
    'Secret Masking': [
      'Secrets are masked everywhere by default. Reveal them system-wide per surface:',
      'Exports (per-export choice) and encryption at rest are governed separately and are unaffected.',
    ],
  }
  for (const name of GENERAL_PAGES) {
    await test.step(name, async () => {
      await openGeneralFromMenu(page, name)
      await expect(generalNavItem(page, name)).toHaveAttribute('aria-current', 'page')
      for (const text of texts[name]) {
        await expect(settingsPage(page).getByText(text, { exact: true }).first(), text).toBeVisible()
      }
    })
  }

  await test.step('the Log Level row shows the Run Log Level and leads to Logging', async () => {
    await openGeneralFromMenu(page, 'Workbench')
    await settingsPage(page).getByText('Change in Logging', { exact: true }).click()
    await expect(page).toHaveURL(generalUrl('Logging'))
    await expect(settingSelect(page, 'Run Log Level')).toHaveText('INFO')
  })
})

test('Workbench asks before unsaved changes are left: Cancel keeps, Discard drops, Save stores', async ({ page, request }) => {
  await openGeneralPage(page, 'Workbench')
  await toggleSetting(page, 'Pause on Errors', true)
  const question = page.getByTestId('leave-unsaved-dialog')
  await generalNavItem(page, 'Time Zone').click()
  await expect(question).toBeVisible()
  await press(question, 'Cancel')
  await expect(page).toHaveURL(generalUrl('Workbench'))
  await expect(settingSwitch(page, 'Pause on Errors')).toBeChecked()

  await generalNavItem(page, 'Time Zone').click()
  await press(question, 'Discard')
  await expect(generalHeading(page, 'Time Zone')).toBeVisible()
  expect(await defaults(request)).toMatchObject(SHIPPED)

  await openGeneralFromMenu(page, 'Workbench')
  await toggleSetting(page, 'Pause on Errors', true)
  await generalNavItem(page, 'Time Zone').click()
  await press(question, 'Save')
  await expect(generalHeading(page, 'Time Zone')).toBeVisible()
  expect(await defaults(request)).toMatchObject({
    ...SHIPPED,
    runtime_options: { ...SHIPPED.runtime_options, pause_on_errors: true },
  })
})

test('saved with nothing open, the defaults are what a Test, history and the Execution page start with', async ({
  page,
  request,
}) => {
  const testId = await seedTest(request)
  await openGeneralPage(page, 'Workbench')
  for (const label of ['Reset State on Run', 'Pause on Errors', 'Pause on First Block']) await toggleSetting(page, label, true)
  for (const label of ['Timestamps', 'Source']) await toggleSetting(page, label, false)
  const larger = settingsPage(page).getByRole('button', { name: 'Increase text size', exact: true })
  await larger.click()
  await larger.click()
  await save(page, 'Workbench')
  await expect(page.getByRole('alertdialog'), 'no canvas is open, so nothing asks').toHaveCount(0)
  await expect(generalButton(page, 'Workbench', 'Save')).toBeDisabled()
  expect(await defaults(request)).toMatchObject({
    runtime_options: { reset_state_on_run: true, pause_on_errors: true, pause_on_first_block: true },
    console: { timestamps: false, level: true, source: false, system_logs: true, text_size: 14 },
  })
  await openGeneralFromMenu(page, 'Logging')
  await chooseSetting(page, 'Run Log Level', 'DEBUG')
  await save(page, 'Logging')
  await expect(generalButton(page, 'Logging', 'Save')).toBeDisabled()
  expect(await levels(request)).toMatchObject({ level: 'INFO', run_level: 'DEBUG' })

  const looks = { Timestamps: false, Level: true, Source: false, 'System Logs': true, textSize: 14 }
  await test.step('the open Test', async () => {
    await openSaved(page, testId)
    await expectRuntimeOptions(page, {
      level: 'DEBUG',
      'Reset State on Run': true,
      'Pause on Errors': true,
      'Pause on First Block': true,
    })
    await ensureConsoleOpen(page)
    await expectDisplayOptions(page, looks)
    expect(await showLevels(page)).toEqual(['DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL'])
  })

  const testRun = await startRunOn(request, backend, 'test', testId)
  expect(await waitForRunOn(request, backend, testRun)).toBe('passed')
  await callBackend(request, backend, 'DELETE', '/workbench/session')
  await test.step('Workbench history', async () => {
    await page.goto(`/executions/history/${testRun}`)
    await ensureConsoleOpen(page)
    await expectDisplayOptions(page, looks)
    // At DEBUG the Block's Inputs line holds the text too.
    await expect(consoleRow(page, /^\s*defaults-line\s*$/)).toHaveCSS('font-size', '14px')
    await expect(page.locator('.log-timestamp')).toHaveCount(0)
  })
  await test.step('the Execution page', async () => {
    const suite = await seedSuiteOn(request, backend, 'Defaults Suite', [testId])
    const suiteRun = await startRunOn(request, backend, 'suite', suite)
    expect(await waitForRunOn(request, backend, suiteRun)).toBe('passed')
    await page.goto(`/executions/${suiteRun}`)
    await ensureConsoleOpen(page)
    await expectDisplayOptions(page, looks)
    await setDisplayOption(page, 'Source', true)
    await page.reload()
    await ensureConsoleOpen(page)
    await expectDisplayOptions(page, looks)
  })
})

test('Manage Defaults in both menus opens the Workbench page, and Restore Defaults goes back to the saved values', async ({
  page,
  request,
}) => {
  await callBackend(request, backend, 'PUT', '/settings/workbench-defaults', {
    runtime_options: { pause_on_errors: true },
    console: { text_size: 15 },
  })
  await openSaved(page, await seedTest(request))
  await openRuntimeOptions(page)
  await runtimeOptionsMenu(page).getByRole('button', { name: 'Manage Defaults', exact: true }).click()
  await expect(page).toHaveURL(generalUrl('Workbench'))
  await expect(runtimeOptionsMenu(page)).toHaveCount(0)
  await toWorkbench(page)

  await setRuntimeOption(page, 'Pause on Errors', false)
  await openRuntimeOptions(page)
  await runtimeOptionsMenu(page).getByRole('button', { name: 'Restore Defaults', exact: true }).click()
  await page.keyboard.press('Escape')
  await expectRuntimeOptions(page, { 'Pause on Errors': true })

  await setDisplayOption(page, 'Timestamps', false)
  await openDisplayOptions(page)
  await displayOptionsMenu(page).getByRole('button', { name: 'Restore Defaults', exact: true }).click()
  await page.keyboard.press('Escape')
  await expectDisplayOptions(page, { Timestamps: true, textSize: 15 })
  await openDisplayOptions(page)
  await displayOptionsMenu(page).getByRole('button', { name: 'Manage Defaults', exact: true }).click()
  await expect(page).toHaveURL(generalUrl('Workbench'))
})

test('a save with a Test open asks first: Cancel saves nothing, Save Only leaves the Test, Save and Apply changes it', async ({
  page,
  request,
}) => {
  await openSaved(page, await seedTest(request))
  await setRuntimeOption(page, 'Pause on First Block', true)
  await setLogLevel(page, 'WARN')
  await setDisplayOption(page, 'Timestamps', false)

  const win = applyWindow(page)
  await toGeneral(page, 'Workbench')
  await toggleSetting(page, 'Pause on Errors', true)

  await test.step('Cancel and Escape: nothing is saved and the change is still staged', async () => {
    await save(page, 'Workbench')
    await expect(win).toBeVisible()
    await expect(win).toContainText(
      `"${TEST_NAME}" is open in the Workbench. Applying replaces its current runtime and console options with the new defaults.`,
    )
    await expect(win.getByRole('button')).toHaveText(['Cancel', 'Save Only', 'Save and Apply'])
    await press(win, 'Cancel')
    await expect(win).toHaveCount(0)
    await save(page, 'Workbench')
    await page.keyboard.press('Escape')
    await expect(win).toHaveCount(0)
    expect(await defaults(request)).toMatchObject(SHIPPED)
    await expect(settingSwitch(page, 'Pause on Errors')).toBeChecked()
    await expect(generalButton(page, 'Workbench', 'Save')).toBeEnabled()
  })

  await test.step('Save Only: saved, and what was changed on the Test stays', async () => {
    await save(page, 'Workbench')
    await press(win, 'Save Only')
    await expect(generalButton(page, 'Workbench', 'Save')).toBeDisabled()
    expect(await defaults(request)).toMatchObject({ runtime_options: { pause_on_errors: true } })
    await toWorkbench(page)
    await expectRuntimeOptions(page, { 'Pause on First Block': true, level: 'WARN' })
    await expectDisplayOptions(page, { Timestamps: false })
  })

  await test.step('Save and Apply: every option of the Test is on the defaults, Log Level included', async () => {
    await toGeneral(page, 'Workbench')
    await toggleSetting(page, 'Reset State on Run', true)
    await save(page, 'Workbench')
    await press(win, 'Save and Apply')
    await expect(generalButton(page, 'Workbench', 'Save')).toBeDisabled()
    await toWorkbench(page)
    await expectRuntimeOptions(page, {
      level: 'INFO',
      'Reset State on Run': true,
      'Pause on Errors': true,
      'Pause on First Block': false,
    })
    await expectDisplayOptions(page, { Timestamps: true })
  })

  await test.step('Logging asks for a changed Run Log Level only', async () => {
    await toGeneral(page, 'Logging')
    await chooseSetting(page, 'WAVE Log Level', 'WARN')
    await save(page, 'Logging')
    await expect(generalButton(page, 'Logging', 'Save')).toBeDisabled()
    await expect(win).toHaveCount(0)
    await chooseSetting(page, 'Run Log Level', 'ERROR')
    await save(page, 'Logging')
    await press(win, 'Save and Apply')
    await expect(generalButton(page, 'Logging', 'Save')).toBeDisabled()
    expect(await levels(request)).toMatchObject({ level: 'WARN', run_level: 'ERROR' })
    await toWorkbench(page)
    await expectRuntimeOptions(page, { level: 'ERROR' })
  })
})

test('a Function opened on its own is asked about by name, a Test never saved as This Test, an empty canvas not at all', async ({
  page,
  request,
}) => {
  const fn = await callBackend(request, backend, 'POST', '/functions', libraryFunction('Defaults Function', { nodes: [logLine('fn-log', 'fn-line')] }))
  await page.goto(`/workbench?viewFunction=${String(fn.id)}&version=1.0.0`)
  await expect(page.getByTestId('action-bar-edit-function-button')).toBeVisible({ timeout: 20_000 })
  await toGeneral(page, 'Workbench')
  await toggleSetting(page, 'Pause on Errors', true)
  await save(page, 'Workbench')
  await expect(applyWindow(page, 'Function')).toContainText('"Defaults Function" is open in the Workbench.')
  await press(applyWindow(page, 'Function'), 'Save Only')
  await toWorkbench(page)
  await page.getByTestId('toolbar-close-button').click()
  await expect(page.getByTestId('onboarding-placeholder')).toBeVisible()

  await test.step('an empty canvas is no open Test', async () => {
    await toGeneral(page, 'Workbench')
    await toggleSetting(page, 'Pause on Errors', false)
    await save(page, 'Workbench')
    await expect(generalButton(page, 'Workbench', 'Save')).toBeDisabled()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })

  await test.step('a Test never saved', async () => {
    await toWorkbench(page)
    await dropBelowStart(page, 'log')
    await toGeneral(page, 'Workbench')
    await toggleSetting(page, 'Pause on Errors', true)
    await save(page, 'Workbench')
    await expect(applyWindow(page)).toContainText(
      'This Test is open in the Workbench. Applying replaces its current runtime and console options with the new defaults.',
    )
    await press(applyWindow(page), 'Cancel')
  })
})
