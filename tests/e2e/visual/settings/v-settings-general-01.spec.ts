/** V-SET-GENERAL-01: the four pages of Settings > General, clean and with a change waiting for Save (REQ-5.2.1.42, REQ-4.7.16 to REQ-4.7.18). */

import {
  test,
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
} from '../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute } from '../../helpers/api-route'
import { BACKEND_URL } from '../../helpers/config'
import { expectNear, rectOf } from '../../helpers/list-fields'
import { toggleTheme } from '../../helpers/theme'

const CENTER_TOLERANCE_PX = 2
const TIMEZONE_KEY = 'wave.timezone'
const NAV_ACTIVE = 'rgb(37, 99, 235)'

const PAGES = ['Logging', 'Workbench', 'Time Zone', 'Secret Masking'] as const
type PageName = (typeof PAGES)[number]

const SUBTITLES: Record<PageName, string | null> = {
  Logging: null,
  Workbench: 'What each Test or Function starts with. Changes made in the Workbench last until it is closed.',
  'Time Zone': 'How timestamps are shown in this browser.',
  'Secret Masking': 'Secrets are masked everywhere by default. Reveal them system-wide per surface:',
}

/** Each page's rows from top to bottom: the label and its help line. */
const ROWS: Record<PageName, ReadonlyArray<readonly [label: string, help: string | null]>> = {
  Logging: [
    ['WAVE Log Level', 'What the WAVE server writes to its own log.'],
    ['Run Log Level', 'What Tests, Suites, Regressions and Functions write when they run.'],
  ],
  Workbench: [
    ['Log Level', 'Follows Run Log Level, which all runs share.'],
    ['Reset State on Run', 'Clears what the last run left before each Run or Debug from the toolbar.'],
    ['Pause on Errors', 'Stops at the failed Block until the run is continued.'],
    ['Pause on First Block', 'Stops before the first Block runs. Applies to Debug only.'],
    ['Timestamps', 'Column with the time of each line.'],
    ['Level', 'Column with the log level of each line.'],
    ['Source', 'Column with the Block that wrote each line.'],
    ['System Logs', 'Lines WAVE writes itself, such as the start and end of a run.'],
    ['Text Size', 'Size of the console text in pixels, 10 to 18.'],
  ],
  'Time Zone': [['Time Zone', null]],
  'Secret Masking': [
    [
      'Reveal secrets in run output',
      'Show secret values in run logs, console, and reports. Individual blocks can override this (Always reveal / Always mask).',
    ],
    ['Reveal test variables', "Show a test's secret variable values in the workbench Variable Manager panel and its watchers."],
    [
      'Reveal global, regression, and suite variables',
      'Show secret values in the global, regression, and suite variable editors.',
    ],
    [
      'Unmask plugin credential input fields',
      'Show the stored value of a plugin credential input field (e.g. an SSH password or private key) in the block config, instead of masking it write-only.',
    ],
  ],
}

const MASKING_FOOTNOTE =
  'Exports (per-export choice) and encryption at rest are governed separately and are unaffected.'
const MASKING_LABELS = ROWS['Secret Masking'].map(([label]) => label)
const MASKING_ALL_OFF = {
  run_output: false,
  test_variables: false,
  shared_variables: false,
  credential_inputs: false,
}

const READ_REASON = 'Log level unreadable: settings-general E2E 7c1d'
const LOG_LEVEL_ROUTE = apiPathMatcher('/settings/log-level')
const MASKING_ROUTE = apiPathMatcher('/settings/secret-masking')
const DEFAULTS_ROUTE = apiPathMatcher('/settings/workbench-defaults')
const GENERAL_ROUTES = (url: URL): boolean => LOG_LEVEL_ROUTE(url) || MASKING_ROUTE(url) || DEFAULTS_ROUTE(url)

interface Levels {
  level: string
  run_level: string
}

/** A write of a General page never reaches the backend; the reads pass through untouched. */
async function refuseWrites(page: Page): Promise<{ count: number }> {
  const writes = { count: 0 }
  await page.route(GENERAL_ROUTES, async (route) => {
    if (route.request().method() !== 'PUT') {
      await route.fallback()
      return
    }
    writes.count += 1
    await route.abort()
  })
  return writes
}

async function readJson<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(`${BACKEND_URL}${path}`)
  expect(response.status(), `GET ${path}`).toBe(200)
  return (await response.json()) as T
}

const nav = (page: Page): Locator => page.getByTestId('settings-nav')
const navGroup = (page: Page): Locator => nav(page).getByRole('group', { name: 'General', exact: true })
const navItem = (page: Page, name: PageName): Locator => navGroup(page).getByRole('link', { name, exact: true })
const content = (page: Page): Locator => page.getByTestId('settings-content')
const heading = (page: Page, name: PageName): Locator =>
  content(page).getByRole('heading', { level: 2, name, exact: true })
const headerButton = (page: Page, name: 'Cancel' | 'Save'): Locator =>
  content(page).getByRole('button', { name, exact: true })
const labelOf = (page: Page, label: string): Locator =>
  content(page).locator('label').filter({ hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}$`) })
const select = (page: Page, name: string): Locator => content(page).getByRole('combobox', { name, exact: true })
const toggle = (page: Page, name: string): Locator => content(page).getByRole('switch', { name, exact: true })
const step = (page: Page, name: 'Decrease' | 'Increase'): Locator =>
  content(page).getByRole('button', { name: `${name} text size`, exact: true })

/** Opens Settings and picks a page of the General group; Save shows once the page's read has answered. */
async function openPage(page: Page, name: PageName): Promise<void> {
  await page.goto('/settings')
  await navItem(page, name).click()
  await expect(heading(page, name)).toBeVisible()
  await expect(headerButton(page, 'Save')).toBeVisible()
}

async function expectClean(page: Page): Promise<void> {
  for (const name of ['Cancel', 'Save'] as const) {
    const button = headerButton(page, name)
    await expect(button, `${name} is disabled while clean`).toBeDisabled()
    await expect(button, `${name} is faded while clean`).toHaveCSS('opacity', '0.5')
    await expect(button, `${name} shows the not-allowed cursor while clean`).toHaveCSS('cursor', 'not-allowed')
  }
}

async function expectDirty(page: Page): Promise<void> {
  for (const name of ['Cancel', 'Save'] as const) {
    const button = headerButton(page, name)
    await expect(button, `${name} is enabled with a change waiting`).toBeEnabled()
    await expect(button, `${name} is not faded with a change waiting`).toHaveCSS('opacity', '1')
  }
}

/** SETTINGS-18: the page's one title starts the line that Cancel, then Save, end. */
async function expectHeaderLine(page: Page, name: PageName): Promise<void> {
  await expect(content(page).getByRole('heading', { level: 2 }), 'the page has one title').toHaveText([name])
  const title = await rectOf(heading(page, name), `the ${name} title`)
  const cancel = await rectOf(headerButton(page, 'Cancel'), 'Cancel')
  const save = await rectOf(headerButton(page, 'Save'), 'Save')
  for (const [what, box] of [['Cancel', cancel], ['Save', save]] as const) {
    expectNear(box.y + box.height / 2, title.y + title.height / 2, `${what} sits on the title's line`, CENTER_TOLERANCE_PX)
  }
  expect(title.x + title.width, 'the title comes before Cancel').toBeLessThan(cancel.x)
  expect(cancel.x + cancel.width, 'Cancel comes before Save').toBeLessThanOrEqual(save.x)
  await expect(headerButton(page, 'Save').locator('svg'), 'Save has the save icon').toHaveCount(1)
  await expect(headerButton(page, 'Cancel').locator('svg'), 'Cancel has no icon').toHaveCount(0)
}

/** The page's subtitle and rows, word for word, each help line right under its label. */
async function expectTexts(page: Page, name: PageName): Promise<void> {
  const rows = ROWS[name]
  await expect(content(page).locator('label'), `the rows of ${name}`).toHaveText(rows.map(([label]) => label))
  const title = await rectOf(heading(page, name), `the ${name} title`)
  const firstLabel = await rectOf(content(page).locator('label').first(), 'the first row')
  const subtitle = SUBTITLES[name]
  if (subtitle !== null) {
    const line = content(page).getByText(subtitle, { exact: true })
    await expect(line).toHaveCSS('font-size', '14px')
    const box = await rectOf(line, `the ${name} subtitle`)
    expect(box.y, 'the subtitle is under the title').toBeGreaterThanOrEqual(title.y + title.height)
    expect(box.y + box.height, 'the subtitle is above the rows').toBeLessThanOrEqual(firstLabel.y)
  }
  for (const [label, help] of rows) {
    const labelText = labelOf(page, label)
    await expect(labelText).toHaveCSS('font-size', '14px')
    await expect(labelText).toHaveCSS('font-weight', '400')
    if (help === null) continue
    const helpLine = content(page).getByText(help, { exact: true })
    await expect(helpLine).toHaveCSS('font-size', '12px')
    const above = await rectOf(labelText, label)
    const box = await rectOf(helpLine, `the help line of ${label}`)
    expectNear(box.x, above.x, `${label}: the help line starts at the label`)
    expect(box.y, `${label}: the help line is under the label`).toBeGreaterThanOrEqual(above.y + above.height - 1)
  }
}

/** Every control ends at the same right edge. */
async function expectSharedRightEdge(controls: Locator[]): Promise<void> {
  const boxes = await Promise.all(controls.map((control) => rectOf(control, 'a control')))
  for (const box of boxes) expectNear(box.x + box.width, boxes[0].x + boxes[0].width, 'the controls share a right edge')
}

async function pick(page: Page, name: string, option: string): Promise<void> {
  await select(page, name).click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await expect(select(page, name)).toHaveText(option)
}

/** A level that differs from the one in force, so selecting it is a change. */
const otherLevel = (level: string): string => (level === 'DEBUG' ? 'INFO' : 'DEBUG')

let writes: { count: number }

test.describe('V-SET-GENERAL-01: Settings > General', () => {
  // The frames are drawn at this scale.
  test.use({ viewport: { width: 1440, height: 900 } })

  test.beforeEach(async ({ page, request }) => {
    const reset = await request.put(`${BACKEND_URL}/settings/secret-masking`, { data: MASKING_ALL_OFF })
    expect(reset.status(), 'PUT /settings/secret-masking').toBe(200)
    writes = await refuseWrites(page)
  })

  test.afterEach(() => {
    expect(writes.count, 'a visual spec never saves the General settings').toBe(0)
  })

  test('General is an open group of four pages and Settings opens Logging', async ({ page }) => {
    await page.goto('/settings')
    await expect(nav(page).getByRole('button', { name: 'General', exact: true })).toHaveAttribute('aria-expanded', 'true')
    await expect(navGroup(page).getByRole('link')).toHaveText([...PAGES])
    await expect(navGroup(page), 'the pages hang off their own left rule').toHaveCSS('border-left-width', '1px')
    for (const name of PAGES) {
      if (name !== 'Logging') await navItem(page, name).click()
      await expect(heading(page, name)).toBeVisible()
      await expect(nav(page).locator('[aria-current="page"]'), 'one entry is active').toHaveText([name])
      await expect(navItem(page, name)).toHaveCSS('background-color', NAV_ACTIVE)
    }
  })

  test('Logging: two levels in force, staged and canceled', async ({ page, request }) => {
    await openPage(page, 'Logging')
    await expectTexts(page, 'Logging')
    await expectHeaderLine(page, 'Logging')
    await expectClean(page)
    const levels = await readJson<Levels>(request, '/settings/log-level')
    const wave = select(page, 'WAVE Log Level')
    const run = select(page, 'Run Log Level')
    await expect(wave, 'the select shows the level in force').toHaveText(levels.level)
    await expect(run, 'the select shows the level in force').toHaveText(levels.run_level)
    for (const control of [wave, run]) await expect(control).toHaveCSS('width', '128px')
    await expectSharedRightEdge([wave, run])

    for (const [name, level] of [['WAVE Log Level', levels.level], ['Run Log Level', levels.run_level]] as const) {
      await pick(page, name, otherLevel(level))
      await expectDirty(page)
      await headerButton(page, 'Cancel').click()
      await expect(select(page, name)).toHaveText(level)
      await expectClean(page)
    }
    expect(await readJson<Levels>(request, '/settings/log-level'), 'nothing is saved').toMatchObject({
      level: levels.level,
      run_level: levels.run_level,
    })
  })

  test('Workbench: runtime and console defaults, staged and canceled', async ({ page, request }) => {
    await openPage(page, 'Workbench')
    await expectTexts(page, 'Workbench')
    await expectHeaderLine(page, 'Workbench')
    await expectClean(page)
    for (const [group, first] of [['Runtime Options', 'Log Level'], ['Console', 'Timestamps']] as const) {
      const title = await rectOf(content(page).getByText(group, { exact: true }), group)
      const row = await rectOf(labelOf(page, first), first)
      expect(title.y + title.height, `${group} stands above ${first}`).toBeLessThanOrEqual(row.y)
    }
    const switches = ROWS.Workbench.map(([label]) => label).filter((label) => !['Log Level', 'Text Size'].includes(label))
    await expect(content(page).getByRole('switch')).toHaveCount(switches.length)
    for (const name of switches) {
      const on = ['Timestamps', 'Level', 'Source', 'System Logs'].includes(name)
      await expect(toggle(page, name), `${name} at its first value`).toHaveAttribute('aria-checked', String(on))
    }
    await expectSharedRightEdge([...switches.map((name) => toggle(page, name)), step(page, 'Increase')])

    await test.step('Text Size is one joined stepper', async () => {
      const minus = await rectOf(step(page, 'Decrease'), 'the minus')
      const size = await rectOf(content(page).getByText('12', { exact: true }), 'the size')
      const plus = await rectOf(step(page, 'Increase'), 'the plus')
      expect(minus.x + minus.width, 'the minus comes first').toBeLessThanOrEqual(size.x + 1)
      expect(size.x + size.width, 'the plus comes last').toBeLessThanOrEqual(plus.x + 1)
    })

    await test.step('a switch and the size wait for Save; Cancel drops both', async () => {
      await toggle(page, 'Pause on Errors').click()
      await step(page, 'Increase').click()
      await expect(content(page).getByText('13', { exact: true })).toBeVisible()
      await expectDirty(page)
      await headerButton(page, 'Cancel').click()
      await expect(toggle(page, 'Pause on Errors')).toHaveAttribute('aria-checked', 'false')
      await expect(content(page).getByText('12', { exact: true })).toBeVisible()
      await expectClean(page)
    })

    await test.step('the Log Level row shows Run Log Level and leads to Logging', async () => {
      const { run_level: runLevel } = await readJson<Levels>(request, '/settings/log-level')
      await expect(content(page).getByText(runLevel, { exact: true })).toBeVisible()
      await content(page).getByText('Change in Logging', { exact: true }).click()
      await expect(heading(page, 'Logging')).toBeVisible()
    })
  })

  test('Time Zone: one label-only row, staged and canceled', async ({ page }) => {
    await openPage(page, 'Time Zone')
    await expectTexts(page, 'Time Zone')
    await expectHeaderLine(page, 'Time Zone')
    await expectClean(page)
    await expect(content(page).locator('p'), 'the subtitle is the only text line').toHaveText([SUBTITLES['Time Zone']!])
    const zone = select(page, 'Time Zone')
    await expect(zone).toHaveText('Browser local')
    await expect(zone).toHaveCSS('width', '176px')
    await expect(zone, 'no help line describes the row').not.toHaveAttribute('aria-describedby')

    await pick(page, 'Time Zone', 'UTC')
    await expectDirty(page)
    await headerButton(page, 'Cancel').click()
    await expect(zone).toHaveText('Browser local')
    await expectClean(page)
    expect(await page.evaluate((key) => window.localStorage.getItem(key), TIMEZONE_KEY), 'nothing is saved').toBeNull()
  })

  test('Secret Masking: four switches off, staged with the Revealing cue and canceled', async ({ page, request }) => {
    await openPage(page, 'Secret Masking')
    await expectTexts(page, 'Secret Masking')
    await expectHeaderLine(page, 'Secret Masking')
    await expectClean(page)
    await expect(content(page).getByText(MASKING_FOOTNOTE, { exact: true })).toBeVisible()
    await expect(content(page).getByRole('switch')).toHaveCount(MASKING_LABELS.length)
    for (const name of MASKING_LABELS) await expect(toggle(page, name)).toHaveAttribute('aria-checked', 'false')
    await expectSharedRightEdge(MASKING_LABELS.map((name) => toggle(page, name)))
    const cue = content(page).getByText('Revealing', { exact: true })
    await expect(cue).toHaveCount(0)

    await toggle(page, MASKING_LABELS[0]).click()
    await expect(cue, 'one row reveals').toHaveCount(1)
    const cueBox = await rectOf(cue, 'the cue')
    const labelBox = await rectOf(labelOf(page, MASKING_LABELS[0]), MASKING_LABELS[0])
    expectNear(cueBox.y + cueBox.height / 2, labelBox.y + labelBox.height / 2, 'the cue sits on the label line', CENTER_TOLERANCE_PX)
    expect(cueBox.x, 'the cue follows the label').toBeGreaterThanOrEqual(labelBox.x + labelBox.width)
    await expectDirty(page)
    expect(await readJson(request, '/settings/secret-masking'), 'nothing is saved').toMatchObject(MASKING_ALL_OFF)

    await headerButton(page, 'Cancel').click()
    await expect(cue).toHaveCount(0)
    await expectClean(page)
  })

  test('the four pages hold in the other theme', async ({ page }) => {
    await openPage(page, 'Logging')
    const theme = await toggleTheme(page)
    for (const name of PAGES) {
      await test.step(`${theme}: ${name}`, async () => {
        await navItem(page, name).click()
        await expect(headerButton(page, 'Save')).toBeVisible()
        await expectTexts(page, name)
        await expectHeaderLine(page, name)
        await expectClean(page)
      })
    }
  })

  test('a failed first read of the levels shows the section error and Try Again loads the page', async ({ page }) => {
    await failApiRoute(page, LOG_LEVEL_ROUTE, { detail: READ_REASON })
    await page.goto('/settings')
    await expect(navItem(page, 'Logging')).toHaveAttribute('aria-current', 'page')
    const error = content(page).getByRole('alert')

    await test.step('the title stands alone over the section error', async () => {
      await expect(error.locator('p'), 'the error states exactly the API reason').toHaveText(READ_REASON)
      await expect(error.locator('svg.text-error'), 'the alert icon').toBeVisible()
      await expect(content(page).getByRole('heading', { level: 2 })).toHaveText(['Logging'])
      await expect(content(page).getByRole('button'), 'Try Again is the only button').toHaveText(['Try Again'])
      await expect(content(page).locator('p'), 'the reason is the only text line').toHaveText([READ_REASON])
      await expect(content(page).getByRole('combobox')).toHaveCount(0)
      const title = await rectOf(heading(page, 'Logging'), 'the title')
      const errorBox = await rectOf(error, 'the section error')
      expect(errorBox.y, 'the section error is under the title').toBeGreaterThanOrEqual(title.y + title.height)
    })

    await test.step('with the read let through, Try Again loads the clean page', async () => {
      await page.unroute(LOG_LEVEL_ROUTE)
      await error.getByRole('button', { name: 'Try Again', exact: true }).click()
      await expect(error).toHaveCount(0)
      await expectTexts(page, 'Logging')
      await expectClean(page)
    })
  })
})
