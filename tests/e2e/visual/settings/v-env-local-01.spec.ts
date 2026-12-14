// V-ENV-LOCAL-01: the built-in Local Environment and the Manage Environments row (REQ-4.7.10, REQ-5.2.1.42)

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { exec } from '../../helpers/exec'
import { createValidTest, logNode, openTest, startEdge } from '../../helpers/fn-seed'
import { lineCount } from '../../helpers/list-fields'
import { seedRegression, seedSuite } from '../../helpers/tracked-run'
import { openEnvironmentWindow } from '../../helpers/workbench'

const BUILT_IN_TIP = 'Local is built in and cannot be deleted'
const MANAGE = 'Manage Environments'
const NO_MATCH = 'zz-no-environment-matches'
const ENVIRONMENTS = ['Local', 'Production', 'Staging']
const OPEN_TOOLTIP = '[data-slot="tooltip-content"]:not([data-state="closed"])'

const TEST_NAME = `zz-v-env-local-01-${randomUUID().slice(0, 8)}`
const SUITE_NAME = `${TEST_NAME} suite`
const REGRESSION_NAME = `${TEST_NAME} regression`
const seeded: {
  stagingId: string
  productionId: string
  testId: string
  suiteId: string
  regressionId: string
} = {
  stagingId: '',
  productionId: '',
  testId: '',
  suiteId: '',
  regressionId: '',
}

type Box = { x: number; y: number; width: number; height: number }

async function boxOf(locator: Locator, what: string): Promise<Box> {
  const box = await locator.boundingBox()
  expect(box, `${what} has a box on screen`).not.toBeNull()
  return box!
}

/** The Environment rows of a window, without Manage Environments. */
function environmentRows(dialog: Locator): Locator {
  return dialog.locator('[data-env-option]:not([data-testid="manage-environments"])')
}

/** The window lists Local with the seeded Environments, each once, and no All Environments label. */
async function expectOneList(dialog: Locator): Promise<void> {
  await expect(environmentRows(dialog).filter({ hasText: 'Staging' })).toHaveCount(1)
  await expect(dialog.getByText(/^all environments$/i), 'the window shows one list').toHaveCount(0)
  await expect(environmentRows(dialog)).toHaveText(ENVIRONMENTS)
}

/** Manage Environments stands below every Environment row. */
async function expectBelowList(dialog: Locator, manage: Locator): Promise<Box> {
  const manageBox = await boxOf(manage, MANAGE)
  for (const row of await environmentRows(dialog).all()) {
    const box = await boxOf(row, 'an Environment row')
    expect(manageBox.y, 'Manage Environments sits under the list').toBeGreaterThanOrEqual(box.y + box.height)
  }
  return manageBox
}

/** A search with no match says so and keeps Manage Environments. */
async function expectStaysWithNoMatch(dialog: Locator, manage: Locator): Promise<void> {
  await dialog.getByRole('searchbox', { name: 'Search environments' }).fill(NO_MATCH)
  await expect(environmentRows(dialog)).toHaveCount(0)
  await expect(dialog.getByText('No environments found', { exact: true })).toBeVisible()
  await expect(manage, 'Manage Environments stays with a search that matches nothing').toBeVisible()
}

/** The row holds one icon, at its start, before the label. */
async function expectGearAtStart(manage: Locator): Promise<void> {
  const icon = manage.locator('svg')
  await expect(icon, 'Manage Environments carries one icon').toHaveCount(1)
  const rowBox = await boxOf(manage, 'Manage Environments row')
  const iconBox = await boxOf(icon, 'Manage Environments icon')
  expect(iconBox.x - rowBox.x, 'the icon sits at the start of the row').toBeLessThan(24)
}

/** The label reads on one line, uncut, and the row is one text row high. */
async function expectOneLine(manage: Locator): Promise<void> {
  const label = manage.getByText(MANAGE, { exact: true })
  expect(await lineCount(label), 'Manage Environments reads on one line').toBe(1)
  const rowBox = await boxOf(manage, 'Manage Environments row')
  const labelBox = await boxOf(label, 'Manage Environments label')
  expect(labelBox.x + labelBox.width, 'the label ends inside the row').toBeLessThanOrEqual(rowBox.x + rowBox.width + 1)
  const textRow = await manage.evaluate((el, text) => {
    const style = getComputedStyle(el)
    const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom)
    const span = Array.from(el.querySelectorAll('span')).find((one) => one.textContent === text)
    return padding + Number.parseFloat(getComputedStyle(span ?? el).lineHeight)
  }, MANAGE)
  expect(Math.abs(rowBox.height - textRow), `the row is one text row high: ${rowBox.height} vs ${textRow}`).toBeLessThanOrEqual(1)
}

async function openEnvironmentsPage(page: Page): Promise<void> {
  await page.goto('/settings/environments')
  await page.waitForSelector('[data-testid="settings-page"][aria-busy="false"]', {
    state: 'attached',
  })
  await expect(page.getByTestId('environments-tab')).toBeVisible()
  await expect(rowNamed(page, 'Staging'), 'seeded Staging row').toBeVisible()
  await expect(rowNamed(page, 'Production'), 'seeded Production row').toBeVisible()
}

function rowNamed(page: Page, name: string): Locator {
  return page.getByTestId('environment-row').filter({
    has: page.getByTestId('environment-name').getByText(name, { exact: true }),
  })
}

async function createEnvironment(
  request: APIRequestContext,
  name: string,
  description: string
): Promise<string> {
  const resp = await request.post(`${BACKEND_URL}/environments`, { data: { name, description } })
  const body = await resp.json()
  expect(resp.status(), `POST /environments ${name}: ${JSON.stringify(body)}`).toBe(201)
  return body.data.id
}

test.beforeAll(async ({ request }) => {
  exec('./tests/e2e/scripts/reset.sh')
  seeded.stagingId = await createEnvironment(request, 'Staging', 'Staging lab')
  seeded.productionId = await createEnvironment(request, 'Production', 'Production lab')
  seeded.testId = await createValidTest(request, {
    name: TEST_NAME,
    nodes: [logNode('log1', 'Log', '"ok"')],
    edges: [startEdge('log1')],
  })
  seeded.suiteId = await seedSuite(request, SUITE_NAME, [seeded.testId])
  seeded.regressionId = await seedRegression(request, REGRESSION_NAME, [seeded.suiteId])

  const list = await request.get(`${BACKEND_URL}/environments?per_page=100`)
  const names = ((await list.json()).data as Array<{ name: string }>).map((env) => env.name)
  expect(names, 'the seeded Environments read back').toEqual(
    expect.arrayContaining(['Staging', 'Production'])
  )
})

test.describe('V-ENV-LOCAL-01: Local in Settings, Environments', () => {
  test('V-ENV-LOCAL-01-S1: the Local row reads Local, "-" and 0 profiles', async ({ page }) => {
    await openEnvironmentsPage(page)

    const local = rowNamed(page, 'Local')
    await expect(local, 'Local is listed beside the seeded Environments').toBeVisible()
    await expect(local.getByTestId('environment-description')).toHaveText('-')
    await expect(local.getByTestId('environment-usage')).toHaveText('0 profiles')
    await expect(local.getByTestId('action-edit')).toBeVisible()
    await expect(local.getByTestId('action-menu-trigger')).toBeVisible()
  })

  test('V-ENV-LOCAL-01-S2: Local\'s Delete is dimmed and tells why on hover', async ({ page }) => {
    await openEnvironmentsPage(page)

    const local = rowNamed(page, 'Local')
    await expect(local, 'Local is listed beside the seeded Environments').toBeVisible()
    await local.getByTestId('action-menu-trigger').click()
    const menu = page.getByTestId('action-menu-content')
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'Export' })).not.toHaveAttribute('aria-disabled', 'true')
    await expect(menu.getByRole('menuitem', { name: 'Duplicate' })).not.toHaveAttribute('aria-disabled', 'true')

    const del = menu.getByRole('menuitem', { name: 'Delete' })
    await expect(del, 'Local\'s Delete is disabled').toHaveAttribute('aria-disabled', 'true')
    const opacity = await del.evaluate((el) => Number(getComputedStyle(el).opacity))
    expect(opacity, 'Local\'s Delete is dimmed').toBeLessThan(1)

    await del.hover({ force: true })
    await expect(page.getByRole('tooltip')).toHaveText(BUILT_IN_TIP)
    const tip = await boxOf(page.locator(OPEN_TOOLTIP), 'the Delete tooltip')
    const item = await boxOf(del, 'Delete')
    const overlaps =
      tip.x < item.x + item.width &&
      item.x < tip.x + tip.width &&
      tip.y < item.y + item.height &&
      item.y < tip.y + tip.height
    expect(overlaps, 'the tooltip sits beside Delete, not over it').toBe(false)
  })

  test('V-ENV-LOCAL-01-S3: Mass Action cannot pick Local and tells why', async ({ page }) => {
    await openEnvironmentsPage(page)

    await page.getByRole('button', { name: /Mass Action/i }).click()
    const production = page.getByRole('checkbox', { name: 'Select Production' })
    await expect(production, 'other rows can be picked').toBeEnabled()

    const local = page.getByRole('checkbox', { name: 'Select Local' })
    await expect(local, 'Local cannot be picked').toBeDisabled()

    await local.hover({ force: true })
    await expect(page.getByRole('tooltip')).toHaveText(BUILT_IN_TIP)
  })

  test('V-ENV-LOCAL-01-S4: Edit Environment for Local locks only the name', async ({ page }) => {
    await openEnvironmentsPage(page)

    const local = rowNamed(page, 'Local')
    await expect(local, 'Local is listed beside the seeded Environments').toBeVisible()
    await local.getByTestId('action-edit').click()
    const dialog = page.getByRole('dialog', { name: 'Edit Environment' })
    await expect(dialog).toBeVisible()

    const name = dialog.getByLabel('Name', { exact: true })
    await expect(name).toHaveValue('Local')
    await expect(name, 'Local\'s name is read-only').not.toBeEditable()

    await expect(dialog.getByLabel('Description', { exact: true })).toBeEditable()
    await expect(dialog.locator('#env-form-tags')).toBeEnabled()
    await expect(dialog.getByRole('button', { name: 'Save Changes' })).toBeEnabled()

    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
  })
})

test.describe('V-ENV-LOCAL-01: Local and Manage Environments in the Environment window', () => {
  test('V-ENV-LOCAL-01-S5: the window of the Workbench toolbar ends with Manage Environments', async ({ page }) => {
    await openTest(page, seeded.testId)

    const dialog = await openEnvironmentWindow(page)
    await expect(page.getByRole('dialog', { name: 'Select Environment' })).toBeVisible()
    await expectOneList(dialog)

    const manage = dialog.getByRole('button', { name: MANAGE })
    await expect(manage, 'the window shows Manage Environments').toBeVisible()
    await expectGearAtStart(manage)
    await expectBelowList(dialog, manage)
    await expect(dialog.getByText('Remember selection'), 'the window has no Remember selection').toHaveCount(0)
    await expectStaysWithNoMatch(dialog, manage)
  })

  test('V-ENV-LOCAL-01-S6: the window of Run with no Environment chosen ends with Manage Environments', async ({ page }) => {
    await openTest(page, seeded.testId)
    await expect(page.getByTestId('environment-selector')).toContainText('Select Environment')

    await page.getByTestId('run-button').click()
    const dialog = page.getByTestId('run-dialog-content')
    await expect(dialog, 'Run opens the Environment window').toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Run Test' })).toBeVisible()
    await expectOneList(dialog)

    const manage = dialog.getByRole('button', { name: MANAGE })
    await expect(manage, 'the window shows Manage Environments').toBeVisible()
    await expectGearAtStart(manage)
    const manageBox = await expectBelowList(dialog, manage)
    const cancel = await boxOf(dialog.getByRole('button', { name: 'Cancel', exact: true }), 'Cancel')
    expect(manageBox.y + manageBox.height, 'Manage Environments sits above the footer').toBeLessThanOrEqual(cancel.y)
    await expectStaysWithNoMatch(dialog, manage)
  })

  test('V-ENV-LOCAL-01-S7: the Run dialog ends with Manage Environments', async ({ page }) => {
    await page.goto('/tests')
    await page.getByPlaceholder(/Search tests/i).fill(TEST_NAME)
    const row = page.getByTestId('test-row').filter({ hasText: TEST_NAME })
    await expect(row, 'the seeded Test is listed').toHaveCount(1)
    await row.getByTestId('action-run').click()

    const dialog = page.getByTestId('run-dialog-content')
    await expect(dialog).toBeVisible()
    await expectOneList(dialog)

    const manage = dialog.getByRole('button', { name: MANAGE })
    await expect(manage, 'the Run dialog shows Manage Environments').toBeVisible()
    await expectGearAtStart(manage)
    await expectBelowList(dialog, manage)
    await expectStaysWithNoMatch(dialog, manage)
  })

  for (const [list, label] of [['suites', 'Suites'], ['regressions', 'Regressions']] as const) {
    test(`V-ENV-LOCAL-01-S8: the ${label} Run dialog reads Manage Environments on one line, gear first`, async ({ page }) => {
      const id = list === 'suites' ? seeded.suiteId : seeded.regressionId
      const name = list === 'suites' ? SUITE_NAME : REGRESSION_NAME
      await page.goto(`/${list}?search=${encodeURIComponent(name)}`)
      const row = page.locator(`[data-testid="${list === 'suites' ? 'suite-row' : 'regression-row'}"][data-row-id="${id}"]`)
      await expect(row, `the ${label} list shows the seeded entry`).toBeVisible({ timeout: 15_000 })
      await row.getByTestId('row-action-run').click()

      const dialog = page.getByTestId('run-dialog-content')
      await expect(dialog).toBeVisible()
      await expectOneList(dialog)
      const manage = dialog.getByRole('button', { name: MANAGE })
      await expect(manage, `the ${label} Run dialog shows Manage Environments`).toBeVisible()

      await expectOneLine(manage)
      await expectGearAtStart(manage)
      await expectBelowList(dialog, manage)
    })
  }
})
