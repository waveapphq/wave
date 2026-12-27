/** V-INSTANCE-CONFIG-FUNCTIONAL: the Logging, Time Zone and Secret Masking pages of Settings > General save this WAVE's settings into its config file (SETTINGS-14, SETTINGS-18, SETTINGS-19, SETTINGS-20, WSRV-11, NET-1, REQ-4.7.15, REQ-4.7.16, REQ-4.7.17, REQ-4.7.18, REQ-3.1.3.17). */

import fs from 'fs'
import path from 'path'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, countApiFetches, failApiRoute, type ApiUrlMatcher } from '../../../helpers/api-route'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { configSection, readConfigText, stackPaths, withMode } from '../../../helpers/config-file'
import {
  chooseSetting,
  expectGeneralLoaded,
  generalButton,
  generalHeading,
  generalNavItem,
  generalPath,
  generalUrl,
  openGeneralFromMenu,
  openGeneralPage,
  settingSelect,
  settingSwitch,
  settingsPage,
  toggleSetting,
  type GeneralPage,
} from '../../../helpers/general-settings'
import { importFixtureTest, importValidateAndNavigate } from '../../../helpers/fixture-import'
import { finishRun, startRun } from '../../../helpers/k8s-run'
import { expectNoSecret, SECRET_MASK } from '../../../helpers/secret-canary'
import { SHIPPED_EXAMPLE_CONFIG_TEXT } from '../../../helpers/spawn-backend'
import { expandVariableManager, variableRow } from '../../../helpers/variable-create'
import { deleteTest } from '../../../integration/block-settings/file-picker/picker'
import { clearRunLog, recordRuns } from '../../../helpers/log-reader'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

// A zone that is never UTC, so a Browser local timestamp and a UTC one read differently.
test.use({ timezoneId: 'America/Los_Angeles' })

// Exact texts and fixed values

const MASKING_LOAD_FAILED_TITLE = 'Could Not Load Masking Settings'
const MASKING_LOAD_REASON = 'Secret masking store unreadable: instance-config E2E 6c1d'
const readOnlyRefusal = (file: string): string =>
  `Settings cannot be saved: the config file ${file} is read-only`

const TIMEZONE_KEY = 'wave.timezone'
const LOCAL_ZONE_DATE = / (PST|PDT)$/
const UTC_DATE = / UTC$/

const MARKER_KEY = 'e2e_marker'
const MARKER_LINE = `${MARKER_KEY}: {note: kept}`
const MARKER_COMMENT = '# instance-config E2E hand edit'

const SECRET_VARIABLE = 'cfg_token'
const SECRET_VALUE = 'wave-cfg-s3cr3t-7731'
const RUN_DONE = 'instance-config-done'

const REVEAL = {
  runOutput: 'Reveal secrets in run output',
  testVariables: 'Reveal test variables',
  sharedVariables: 'Reveal global, regression, and suite variables',
  credentialInputs: 'Unmask plugin credential input fields',
} as const

// API

const LOG_LEVEL_ROUTE = apiPathMatcher('/settings/log-level')
const MASKING_ROUTE = apiPathMatcher('/settings/secret-masking')

interface MaskingFlags {
  run_output: boolean
  test_variables: boolean
  shared_variables: boolean
  credential_inputs: boolean
}

const MASKING_ALL_OFF: MaskingFlags = {
  run_output: false,
  test_variables: false,
  shared_variables: false,
  credential_inputs: false,
}

async function readLevel(request: APIRequestContext): Promise<string> {
  const response = await request.get(`${BACKEND_URL}/settings/log-level`)
  expect(response.status(), 'GET /settings/log-level').toBe(200)
  return ((await response.json()) as { level: string }).level
}

async function readFlags(request: APIRequestContext): Promise<MaskingFlags> {
  const response = await request.get(`${BACKEND_URL}/settings/secret-masking`)
  expect(response.status(), 'GET /settings/secret-masking').toBe(200)
  const body = (await response.json()) as MaskingFlags
  return {
    run_output: body.run_output,
    test_variables: body.test_variables,
    shared_variables: body.shared_variables,
    credential_inputs: body.credential_inputs,
  }
}

type Write = 'level' | 'masking'

const WRITE_ROUTES: Record<Write, ApiUrlMatcher> = { level: LOG_LEVEL_ROUTE, masking: MASKING_ROUTE }

function waitForWrite(page: Page, write: Write) {
  return page.waitForResponse(
    (response) => response.request().method() === 'PUT' && WRITE_ROUTES[write](new URL(response.url())),
  )
}

// The config file

interface LineChange {
  before: string
  after: string
}

/** The lines that differ between two texts of the same length. */
function changedLines(before: string, after: string): LineChange[] {
  const beforeLines = before.split('\n')
  const afterLines = after.split('\n')
  expect(afterLines.length, 'the file keeps its line count').toBe(beforeLines.length)
  return beforeLines.flatMap((line, index) =>
    line === afterLines[index] ? [] : [{ before: line, after: afterLines[index] }],
  )
}

function commentLines(text: string): string[] {
  return text.split('\n').filter((line) => line.trimStart().startsWith('#'))
}

function fileMode(file: string): number {
  return fs.statSync(file).mode & 0o777
}

/** The text without the hand-edited comment and marker section. */
function withoutMarker(text: string): string {
  const kept: string[] = []
  let insideMarker = false
  for (const line of text.split('\n')) {
    if (line.startsWith(`${MARKER_KEY}:`)) {
      insideMarker = true
      continue
    }
    if (insideMarker && /^\s+\S/.test(line)) continue
    insideMarker = false
    if (line !== MARKER_COMMENT) kept.push(line)
  }
  return kept.join('\n')
}

function removeMarker(file: string): void {
  const text = readConfigText(file)
  const clean = withoutMarker(text)
  if (clean !== text) fs.writeFileSync(file, clean)
}

// The General pages

const LOGGING_URL = generalUrl('Logging')
const ABOUT_URL = /\/settings\/about$/

const headerButton = (page: Page, name: 'Cancel' | 'Save', on: GeneralPage = 'Logging'): Locator =>
  generalButton(page, on, name)
const levelSelect = (page: Page): Locator => settingSelect(page, 'WAVE Log Level')
const zoneSelect = (page: Page): Locator => settingSelect(page, 'Time Zone')
const revealSwitch = settingSwitch
const sidebarLink = (page: Page, name: string): Locator =>
  page.getByTestId('sidebar').getByRole('link', { name, exact: true })
const leaveDialog = (page: Page): Locator => page.getByTestId('leave-unsaved-dialog')
const secretValueCell = (page: Page): Locator =>
  variableRow(page, SECRET_VARIABLE).locator('[data-testid^="variable-value-"]')

/** Lands on About by URL, then opens Logging in-app, so browser Back has About behind it. */
async function openLoggingFromAbout(page: Page): Promise<void> {
  await page.goto('/settings/about')
  await expect(page.getByTestId('settings-nav-about')).toHaveAttribute('aria-current', 'page')
  await openGeneralFromMenu(page, 'Logging')
}

async function expectClean(page: Page, on: GeneralPage = 'Logging'): Promise<void> {
  await expect(headerButton(page, 'Cancel', on)).toBeDisabled()
  await expect(headerButton(page, 'Save', on)).toBeDisabled()
}

async function expectDirty(page: Page, on: GeneralPage = 'Logging'): Promise<void> {
  await expect(headerButton(page, 'Cancel', on)).toBeEnabled()
  await expect(headerButton(page, 'Save', on)).toBeEnabled()
}

const chooseLevel = (page: Page, level: string): Promise<void> => chooseSetting(page, 'WAVE Log Level', level)
const setReveal = toggleSetting

/** Click `button` and wait until every named write answered 200. */
async function saveThrough(page: Page, button: Locator, writes: Write[]): Promise<void> {
  const answers = writes.map((write) => waitForWrite(page, write))
  await button.click()
  for (const answer of answers) {
    const response = await answer
    expect(response.status(), `${response.url()} answered ${await response.text()}`).toBe(200)
  }
}

async function savePage(page: Page, on: GeneralPage, writes: Write[]): Promise<void> {
  await expect(headerButton(page, 'Save', on)).toBeEnabled()
  await saveThrough(page, headerButton(page, 'Save', on), writes)
  await expectClean(page, on)
}

async function expectSaveRefused(page: Page, reason: string): Promise<void> {
  const toast = page.locator('[data-toast]').filter({ hasText: reason })
  await expect(toast).toBeVisible()
  await expect(toast.locator('div.text-sm').first()).toHaveText(reason)
}

/** The leave prompt is up with exactly Cancel, Discard and Save, and Logging stayed. */
async function expectLeavePrompt(page: Page): Promise<Locator> {
  await expect(page.getByRole('dialog', { name: 'Unsaved changes', exact: true })).toBeVisible()
  const dialog = leaveDialog(page)
  await expect(dialog.getByTestId('leave-unsaved-cancel')).toHaveText('Cancel')
  await expect(dialog.getByTestId('leave-unsaved-discard')).toHaveText('Discard')
  await expect(dialog.getByTestId('leave-unsaved-save')).toHaveText('Save')
  await expect(page).toHaveURL(LOGGING_URL)
  // The open window hides the page behind it from plain role lookups.
  await expect(
    settingsPage(page).getByRole('heading', { level: 2, name: 'Logging', exact: true, includeHidden: true }),
  ).toBeVisible()
  return dialog
}

function storedTimezone(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), TIMEZONE_KEY)
}

// Ways of leaving Logging

interface Exit {
  title: string
  target: RegExp
  leave(page: Page): Promise<void>
  comeBack(page: Page): Promise<void>
}

const EXITS: Exit[] = [
  {
    title: 'another Settings section',
    target: ABOUT_URL,
    leave: (page) => page.getByTestId('settings-nav-about').click(),
    comeBack: (page) => generalNavItem(page, 'Logging').click(),
  },
  {
    title: 'the app sidebar',
    target: /\/dashboard$/,
    leave: (page) => sidebarLink(page, 'Dashboard').click(),
    comeBack: async (page) => {
      await sidebarLink(page, 'Settings').click()
      await generalNavItem(page, 'Logging').click()
    },
  },
  {
    title: 'browser Back',
    target: ABOUT_URL,
    leave: (page) => page.evaluate(() => window.history.back()),
    comeBack: (page) => generalNavItem(page, 'Logging').click(),
  },
]

// The secret fixture

function loadFixture(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-secret-run.json'), 'utf-8'))
}

const created: string[] = []

/** Import the fixture (zero validation errors), open it on the canvas and run it to the marker. */
async function runSecretFixture(page: Page): Promise<string[]> {
  const testId = await importValidateAndNavigate(page, loadFixture())
  created.push(testId)
  // The newly opened Test starts with an empty console, so the feed forgets the earlier run too.
  await clearRunLog(page)
  const status = await startRun(page)
  return finishRun(page, status, RUN_DONE)
}

/** The workbench through the sidebar, with the Variable Manager open. */
async function workbenchThroughSidebar(page: Page): Promise<void> {
  await sidebarLink(page, 'Workbench').click()
  await expect(page).toHaveURL(/\/workbench(\?.*)?$/)
  await waitForCanvasLoad(page)
  await expandVariableManager(page)
}

async function maskingThroughSidebar(page: Page): Promise<void> {
  await sidebarLink(page, 'Settings').click()
  await expect(page).toHaveURL(/\/settings$/)
  await expectGeneralLoaded(page, 'Logging')
  await openGeneralFromMenu(page, 'Secret Masking')
}

// Suite

test.describe('V-INSTANCE-CONFIG-FUNCTIONAL: Settings > General and the config file', () => {
  let configFile = ''
  let dataFolder = ''
  let levelAtStart = ''
  // A level Logging can stage that differs from the one in force at the start.
  const STAGED_LEVEL = 'ERROR'

  test.beforeAll(async ({ request }) => {
    ;({ configFile, dataFolder } = await stackPaths(request))
    levelAtStart = await readLevel(request)
    expect(levelAtStart, 'the stack starts at INFO or WARN').toMatch(/^(INFO|WARN)$/)
  })

  test.afterEach(async ({ request }) => {
    const flags = await request.put(`${BACKEND_URL}/settings/secret-masking`, { data: MASKING_ALL_OFF })
    const level = await request.put(`${BACKEND_URL}/settings/log-level`, { data: { level: levelAtStart } })
    removeMarker(configFile)
    expect(flags.status(), 'PUT /settings/secret-masking puts the four flags back').toBe(200)
    expect(level.status(), 'PUT /settings/log-level puts the level back').toBe(200)
    expect(readConfigText(configFile), 'the marker is out of the file').not.toContain(MARKER_KEY)
  })

  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    for (const testId of created.splice(0)) await deleteTest(request, testId)
  })

  test("(1) WAVE Server shows the stack's own config file and its copy button copies the path", async ({
    page,
  }) => {
    await test.step("the path is the stack's own file, beside its data folder", async () => {
      expect(path.isAbsolute(configFile), configFile).toBe(true)
      expect(configFile).not.toMatch(/backend\/config\/config\.yaml$/)
      expect(configFile).toBe(`${dataFolder}.config.yaml`)
      expect(fs.existsSync(configFile), `${configFile} exists`).toBe(true)
    })

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/settings/server')
    const row = page.getByTestId('server-card-backend').getByTestId('server-config-file')

    await test.step('the Config file row shows exactly that path, lock-marked (WSRV-11)', async () => {
      await expect(page.getByTestId('server-config-file')).toHaveCount(1)
      await expect(row).toContainText('Config file')
      await expect(row.locator('svg.lucide-lock')).toBeVisible()
      await expect(row.getByText(configFile, { exact: true })).toBeVisible()
    })

    await test.step('the copy button copies exactly that path', async () => {
      await page.evaluate(() => navigator.clipboard.writeText(''))
      const copy = row.getByRole('button', { name: 'Copy Config file', exact: true })
      await copy.click()
      await expect(copy).toHaveAttribute('data-copied', 'true')
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(configFile)
    })
  })

  test('(2) each General page stages its own change; nothing is saved until Save and Cancel drops it', async ({
    page,
  }) => {
    const about = await page.context().newPage()
    await about.goto('/settings/about')
    const released = about.getByTestId('build-date')
    await expect(released).toHaveText(LOCAL_ZONE_DATE)
    const releasedBefore = await released.innerText()

    await page.bringToFront()
    const levelWrites = countApiFetches(page, LOG_LEVEL_ROUTE, 'PUT')
    const maskingWrites = countApiFetches(page, MASKING_ROUTE, 'PUT')
    const fileBefore = readConfigText(configFile)

    const expectNothingSaved = async (): Promise<void> => {
      expect(levelWrites() + maskingWrites(), 'no write request left the page').toBe(0)
      expect(await readLevel(page.request)).toBe(levelAtStart)
      expect(await readFlags(page.request)).toEqual(MASKING_ALL_OFF)
      expect(readConfigText(configFile), 'the config file is unchanged').toBe(fileBefore)
      expect(await storedTimezone(page)).toBeNull()
    }

    const cases: Array<{ name: GeneralPage; shown: () => Promise<void>; stage: () => Promise<void> }> = [
      {
        name: 'Logging',
        shown: () => expect(levelSelect(page)).toHaveText(levelAtStart),
        stage: () => chooseLevel(page, 'DEBUG'),
      },
      {
        name: 'Time Zone',
        shown: () => expect(zoneSelect(page)).toHaveText('Browser local'),
        stage: () => chooseSetting(page, 'Time Zone', 'UTC'),
      },
      {
        name: 'Secret Masking',
        shown: () => expect(revealSwitch(page, REVEAL.runOutput)).not.toBeChecked(),
        stage: () => setReveal(page, REVEAL.runOutput, true),
      },
    ]
    for (const { name, shown, stage } of cases) {
      await test.step(`${name}: clean, staged, nothing saved, and Cancel restores it`, async () => {
        await openGeneralPage(page, name)
        await expectClean(page, name)
        await shown()
        await stage()
        await expectDirty(page, name)
        await expectNothingSaved()
        await headerButton(page, 'Cancel', name).click()
        await shown()
        await expectClean(page, name)
        await expectNothingSaved()
      })
    }

    await test.step('a timestamp in another tab still reads the browser zone', async () => {
      await about.reload()
      await expect(released).toHaveText(releasedBefore)
      await about.close()
    })
  })

  test('(3) each page saves its own value: the level and the flag go into the config file, every other line and the file mode stay, and the Time Zone applies', async ({
    page,
  }) => {
    const fileBefore = readConfigText(configFile)
    const modeBefore = fileMode(configFile)

    await test.step('Logging: WAVE Log Level DEBUG', async () => {
      await openGeneralPage(page, 'Logging')
      await chooseLevel(page, 'DEBUG')
      await savePage(page, 'Logging', ['level'])
      expect(await readLevel(page.request)).toBe('DEBUG')
      await expect(levelSelect(page)).toHaveText('DEBUG')
      expect(await readFlags(page.request), 'the other pages saved nothing').toEqual(MASKING_ALL_OFF)
    })

    await test.step('Secret Masking: the run output reveal', async () => {
      await openGeneralPage(page, 'Secret Masking')
      await setReveal(page, REVEAL.runOutput, true)
      await savePage(page, 'Secret Masking', ['masking'])
      expect(await readFlags(page.request)).toEqual({ ...MASKING_ALL_OFF, run_output: true })
      await expect(revealSwitch(page, REVEAL.runOutput)).toBeChecked()
    })

    await test.step('Time Zone: UTC', async () => {
      await openGeneralPage(page, 'Time Zone')
      await chooseSetting(page, 'Time Zone', 'UTC')
      await savePage(page, 'Time Zone', [])
      await expect(zoneSelect(page)).toHaveText('UTC')
    })

    await test.step('the file holds the two values; only those two lines differ', async () => {
      expect(configSection(configFile, 'logging')).toMatch(/^  level: DEBUG$/m)
      expect(configSection(configFile, 'secret_masking')).toMatch(/^  run_output: true$/m)
      const changed = changedLines(fileBefore, readConfigText(configFile))
      expect(changed.map((line) => line.after)).toEqual(['  level: DEBUG', '  run_output: true'])
      expect(changed.map((line) => line.before)).toEqual([
        expect.stringMatching(/^  level: (INFO|WARN)$/),
        '  run_output: false',
      ])
    })

    await test.step('every comment line of the example file is still there and the mode is the same', async () => {
      const lines = readConfigText(configFile).split('\n')
      const comments = commentLines(SHIPPED_EXAMPLE_CONFIG_TEXT)
      expect(comments.length, 'the example file carries comments').toBeGreaterThan(0)
      for (const comment of comments) expect(lines, `comment kept: ${comment}`).toContain(comment)
      expect(fileMode(configFile)).toBe(modeBefore)
    })

    await test.step('the browser holds the Time Zone and a timestamp ends in UTC', async () => {
      expect(await storedTimezone(page)).toBe('utc')
      await page.getByTestId('settings-nav-about').click()
      await expect(page).toHaveURL(ABOUT_URL)
      await expect(page.getByTestId('build-date')).toHaveText(UTC_DATE)
      await page.evaluate((key) => window.localStorage.removeItem(key), TIMEZONE_KEY)
    })
  })

  test('(4) a hand edit in the config file survives a later Save', async ({ page }) => {
    const original = readConfigText(configFile)
    const edited = `${original}${original.endsWith('\n') ? '' : '\n'}${MARKER_COMMENT}\n${MARKER_LINE}\n`
    fs.writeFileSync(configFile, edited)

    await openGeneralPage(page, 'Secret Masking')
    await setReveal(page, REVEAL.sharedVariables, true)
    await savePage(page, 'Secret Masking', ['masking'])
    expect(await readFlags(page.request)).toEqual({ ...MASKING_ALL_OFF, shared_variables: true })

    const after = readConfigText(configFile)
    expect(changedLines(edited, after), 'only the saved line differs from the hand-edited file').toEqual([
      { before: '  shared_variables: false', after: '  shared_variables: true' },
    ])
    expect(after.split('\n')).toContain(MARKER_COMMENT)
    expect(configSection(configFile, MARKER_KEY)).toMatch(/^e2e_marker: \{note: kept\}$/m)
  })

  test('(5) a read-only config file refuses Save with the exact reason and keeps the staged values', async ({
    page,
  }) => {
    const fileBefore = readConfigText(configFile)
    const modeBefore = fileMode(configFile)
    const cases: Array<{ name: GeneralPage; write: Write; stage: () => Promise<void>; staged: () => Promise<void> }> = [
      {
        name: 'Logging',
        write: 'level',
        stage: () => chooseLevel(page, 'DEBUG'),
        staged: () => expect(levelSelect(page)).toHaveText('DEBUG'),
      },
      {
        name: 'Secret Masking',
        write: 'masking',
        stage: () => setReveal(page, REVEAL.runOutput, true),
        staged: () => expect(revealSwitch(page, REVEAL.runOutput)).toBeChecked(),
      },
    ]
    for (const { name, write, stage, staged } of cases) {
      await test.step(`${name}: Save answers 500 with the exact reason, the staged value stays, and saves once the mode is back`, async () => {
        const before = readConfigText(configFile)
        await openGeneralPage(page, name)
        await stage()
        await withMode(configFile, 0o444, async () => {
          const refused = waitForWrite(page, write)
          await headerButton(page, 'Save', name).click()
          expect((await refused).status()).toBe(500)
          await expectSaveRefused(page, readOnlyRefusal(configFile))
          await staged()
          await expectDirty(page, name)
          expect(readConfigText(configFile), 'the config file is unchanged').toBe(before)
        })
        await savePage(page, name, [write])
      })
    }
    expect(fileMode(configFile)).toBe(modeBefore)
    expect(await readLevel(page.request)).toBe('DEBUG')
    expect(await readFlags(page.request)).toEqual({ ...MASKING_ALL_OFF, run_output: true })
    expect(readConfigText(configFile)).not.toBe(fileBefore)
  })

  test('(6) a saved run output reveal shows a secret in the run console, and masking it again hides it', async ({
    page,
  }) => {
    await test.step('reveal saved: the run prints the secret', async () => {
      await openGeneralPage(page, 'Secret Masking')
      await setReveal(page, REVEAL.runOutput, true)
      await savePage(page, 'Secret Masking', ['masking'])
      expect(configSection(configFile, 'secret_masking')).toMatch(/^  run_output: true$/m)

      const logs = await runSecretFixture(page)
      expect(logs, logs.join('\n')).toContain(`CFG:${SECRET_VALUE}`)
    })

    await test.step('masked saved again: the same run prints the mask and never the secret', async () => {
      await openGeneralPage(page, 'Secret Masking')
      await setReveal(page, REVEAL.runOutput, false)
      await savePage(page, 'Secret Masking', ['masking'])
      expect(configSection(configFile, 'secret_masking')).toMatch(/^  run_output: false$/m)

      const logs = await runSecretFixture(page)
      expect(logs, logs.join('\n')).toContain(`CFG:${SECRET_MASK}`)
      expectNoSecret(logs.join('\n'), 'the run console', [SECRET_VALUE])
    })
  })

  test('(7) a saved log level is in force at once, without a restart', async ({ page }) => {
    await openGeneralPage(page, 'Logging')
    await expect(levelSelect(page)).toHaveText(levelAtStart)

    for (const level of ['DEBUG', STAGED_LEVEL]) {
      await test.step(`Save ${level}: GET /settings/log-level reads it and a reloaded page shows it`, async () => {
        await chooseLevel(page, level)
        await savePage(page, 'Logging', ['level'])
        expect(await readLevel(page.request)).toBe(level)
        await page.reload()
        await expectGeneralLoaded(page, 'Logging')
        await expect(levelSelect(page)).toHaveText(level)
      })
    }
  })

  for (const exit of EXITS) {
    test(`(8) leaving by ${exit.title} with a staged level asks first: Cancel stays, Discard drops it, Save writes the file`, async ({
      page,
    }) => {
      await openLoggingFromAbout(page)
      await expect(levelSelect(page)).toHaveText(levelAtStart)
      await chooseLevel(page, STAGED_LEVEL)

      await test.step('Cancel stays on Logging with the staged value', async () => {
        await exit.leave(page)
        const dialog = await expectLeavePrompt(page)
        await dialog.getByTestId('leave-unsaved-cancel').click()
        await expect(leaveDialog(page)).toHaveCount(0)
        await expect(page).toHaveURL(LOGGING_URL)
        await expect(levelSelect(page)).toHaveText(STAGED_LEVEL)
        await expectDirty(page)
        expect(await readLevel(page.request)).toBe(levelAtStart)
      })

      await test.step('Discard leaves, and coming back shows the saved value', async () => {
        await exit.leave(page)
        const dialog = await expectLeavePrompt(page)
        await dialog.getByTestId('leave-unsaved-discard').click()
        await expect(page).toHaveURL(exit.target)
        await expect(leaveDialog(page)).toHaveCount(0)
        expect(await readLevel(page.request)).toBe(levelAtStart)
        await exit.comeBack(page)
        await expect(page).toHaveURL(LOGGING_URL)
        await expectGeneralLoaded(page, 'Logging')
        await expect(levelSelect(page)).toHaveText(levelAtStart)
        await expectClean(page)
      })

      await test.step('Save writes the file and leaves', async () => {
        await chooseLevel(page, STAGED_LEVEL)
        await exit.leave(page)
        const dialog = await expectLeavePrompt(page)
        await saveThrough(page, dialog.getByTestId('leave-unsaved-save'), ['level'])
        await expect(page).toHaveURL(exit.target)
        await expect(leaveDialog(page)).toHaveCount(0)
        expect(await readLevel(page.request)).toBe(STAGED_LEVEL)
        expect(configSection(configFile, 'logging')).toMatch(new RegExp(`^  level: ${STAGED_LEVEL}$`, 'm'))
        await exit.comeBack(page)
        await expect(page).toHaveURL(LOGGING_URL)
        await expectGeneralLoaded(page, 'Logging')
        await expect(levelSelect(page)).toHaveText(STAGED_LEVEL)
        await expectClean(page)
      })
    })
  }

  test("(8) the leave dialog's Save on a read-only config file shows the refusal and stays on Logging", async ({
    page,
  }) => {
    await openLoggingFromAbout(page)
    await chooseLevel(page, STAGED_LEVEL)
    const fileBefore = readConfigText(configFile)

    await page.getByTestId('settings-nav-about').click()
    const dialog = await expectLeavePrompt(page)

    await withMode(configFile, 0o444, async () => {
      const refused = waitForWrite(page, 'level')
      await dialog.getByTestId('leave-unsaved-save').click()
      expect((await refused).status()).toBe(500)
      await expectSaveRefused(page, readOnlyRefusal(configFile))
      await expect(leaveDialog(page)).toHaveCount(0)
      await expect(page).toHaveURL(LOGGING_URL)
      await expect(levelSelect(page)).toHaveText(STAGED_LEVEL)
      await expectDirty(page)
      expect(await readLevel(page.request)).toBe(levelAtStart)
      expect(readConfigText(configFile), 'the config file is unchanged').toBe(fileBefore)
    })
  })

  for (const { name, route, rows, controls } of [
    { name: 'Logging', route: LOG_LEVEL_ROUTE, rows: 2, controls: 'combobox' },
    { name: 'Secret Masking', route: MASKING_ROUTE, rows: 4, controls: 'switch' },
  ] as const) {
    test(`(10) while its first read is open ${name} shows skeleton rows and no Cancel or Save`, async ({ page }) => {
      const area = settingsPage(page)
      let release = (): void => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route(route, async (request) => {
        if (request.request().method() === 'GET') await held
        await request.fallback()
      })

      try {
        await test.step(`held open: ${rows} skeleton rows, no control, no button`, async () => {
          await page.goto(generalPath(name))
          await expect(generalHeading(page, name)).toBeVisible()
          await expect(area.locator('[aria-busy="true"] > div')).toHaveCount(rows)
          await expect(area.getByRole(controls)).toHaveCount(0)
          await expect(generalHeading(page, name).locator('xpath=..').getByRole('button')).toHaveCount(0)
        })
      } finally {
        release()
      }

      await test.step('answered: the controls and the two buttons appear', async () => {
        await expect(area.getByRole(controls)).toHaveCount(rows)
        await expect(area.locator('[aria-busy="true"]')).toHaveCount(0)
        await expectClean(page, name)
      })
    })
  }

  test('(11) the labels name the selects, and a value chosen through each one is staged', async ({ page }) => {
    for (const { name, label, option } of [
      { name: 'Logging', label: 'WAVE Log Level', option: STAGED_LEVEL },
      { name: 'Logging', label: 'Run Log Level', option: STAGED_LEVEL },
      { name: 'Time Zone', label: 'Time Zone', option: 'UTC' },
    ] as const) {
      await openGeneralPage(page, name)
      await expect(settingsPage(page).getByLabel(label, { exact: true })).toHaveCount(1)
      await chooseSetting(page, label, option)
      await expectDirty(page, name)
      await headerButton(page, 'Cancel', name).click()
      await expectClean(page, name)
    }
  })

  test('(12) a saved reveal flag reaches the open workbench without a reload', async ({ page }) => {
    const testId = await importValidateAndNavigate(page, loadFixture())
    created.push(testId)
    await expandVariableManager(page)
    await expect(secretValueCell(page), 'masked while the flag is off').toHaveText(SECRET_MASK)

    // A value on the window object lives only as long as the document.
    await page.evaluate(() => {
      ;(window as unknown as Record<string, unknown>).instanceConfigSameDocument = true
    })
    const sameDocument = (): Promise<unknown> =>
      page.evaluate(() => (window as unknown as Record<string, unknown>).instanceConfigSameDocument)

    await test.step('"Reveal test variables" saved on: the Variable Manager shows the value', async () => {
      await maskingThroughSidebar(page)
      await setReveal(page, REVEAL.testVariables, true)
      await savePage(page, 'Secret Masking', ['masking'])
      await workbenchThroughSidebar(page)
      await expect(secretValueCell(page)).toContainText(SECRET_VALUE)
      expect(await sameDocument(), 'the same document: no reload happened').toBe(true)
    })

    await test.step('saved off again: the Variable Manager masks the value', async () => {
      await maskingThroughSidebar(page)
      await setReveal(page, REVEAL.testVariables, false)
      await savePage(page, 'Secret Masking', ['masking'])
      await workbenchThroughSidebar(page)
      await expect(secretValueCell(page)).toHaveText(SECRET_MASK)
      expect(await sameDocument(), 'the same document: no reload happened').toBe(true)
    })
  })

  test("(13) opening Secret Masking brings the app's reveal flags in line with the server", async ({ page }) => {
    const seeded = await page.request.put(`${BACKEND_URL}/settings/secret-masking`, {
      data: { test_variables: true },
    })
    expect(seeded.status(), 'PUT /settings/secret-masking').toBe(200)
    await page.request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    const testId = await importFixtureTest(page, loadFixture())
    created.push(testId)

    await test.step("the app's first read of the flags fails: the toast says why and the secret is masked", async () => {
      await failApiRoute(page, MASKING_ROUTE, { detail: MASKING_LOAD_REASON })
      await page.goto(`/workbench?editTest=${testId}`)
      const toast = page.locator('[data-toast]').filter({ hasText: MASKING_LOAD_FAILED_TITLE })
      await expect(toast).toBeVisible()
      await expect(toast.locator('div.font-semibold')).toHaveText(MASKING_LOAD_FAILED_TITLE)
      await expect(toast.locator('div.text-sm').first()).toHaveText(MASKING_LOAD_REASON)
      await waitForCanvasLoad(page)
      await expandVariableManager(page)
      await expect(secretValueCell(page)).toHaveText(SECRET_MASK)
    })

    await test.step('Secret Masking, opened through the sidebar, reads the flags; the Variable Manager shows the value', async () => {
      await page.unroute(MASKING_ROUTE)
      await maskingThroughSidebar(page)
      await expect(revealSwitch(page, REVEAL.testVariables)).toBeChecked()
      await workbenchThroughSidebar(page)
      await expect(secretValueCell(page)).toContainText(SECRET_VALUE)
    })
  })
})
