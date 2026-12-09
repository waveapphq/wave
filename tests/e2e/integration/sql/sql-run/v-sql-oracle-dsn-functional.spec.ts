/** V-SQL-ORACLE-DSN-FUNCTIONAL: an Oracle dsn Driver option stands in for Host, Port and Database (SQL-8). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { importValidateAndNavigate, injectServiceHost } from '../../../helpers/fixture-import'
import { openTest, validateTest } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession, finishRun, startRun } from '../../../helpers/k8s-run'
import { escapeRegExp, getLogCopyTexts } from '../../../helpers/log-reader'
import { saveBtn, selectEnvironment } from '../../../helpers/workbench'
import { getNode, pickElementType, saveAndCloseSheet, valueSheet } from '../../../helpers/element-types'
import { setValueEditorView, valueEditorCode } from '../../../helpers/variable-create'
import { requiredStar, rowAlerts, rowError } from '../../../helpers/config-sheet'
import {
  BACKEND_URL,
  ORACLE_PORT,
  ORACLE_SERVICE_NAME,
  SQL_STACK_PASSWORD,
  SQL_TARGET_HOST,
  SSH_FIXTURE_HOST_SENTINEL,
  ensureEnvironment,
} from '../../../helpers/config'
import { withStackPassword } from '../../../helpers/sql-stack'
import { deleteTest, openConfig } from '../../block-settings/file-picker/picker'
import { blockSource, consoleEntriesFromCopy } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import { withOracleCa } from '../oracle-tls'

const FIXTURE_FILE = 'fixture-oracle-dsn.json'
const BOOKEND = 'oradsn-done'
const NODE_ORACLE = '658f22e9-f958-5aa2-9399-c0a607969485'
const CONNECTION_ROWS = ['host', 'port', 'database'] as const
const DSN = `tcps://${SQL_TARGET_HOST}:${ORACLE_PORT}/${ORACLE_SERVICE_NAME}`

interface FixtureNode {
  id: string
  data: { label: string; config: { values: Record<string, unknown> } }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
  variables: Record<string, { value: unknown }>
  [key: string]: unknown
}

const createdTests: string[] = []

function oracleValues(fixture: Fixture): Record<string, unknown> {
  const node = fixture.workflow.nodes.find((candidate) => candidate.id === NODE_ORACLE)
  expect(node, 'the fixture declares the Oracle Block').toBeTruthy()
  return node!.data.config.values
}

/** The fixture with the stack's password and the Oracle CA; its Oracle Block dials the stack by Host. */
function loadFixture(): Fixture {
  const raw = fs.readFileSync(path.resolve(__dirname, FIXTURE_FILE), 'utf-8')
  expect(raw.includes(SQL_STACK_PASSWORD), 'the fixture stores no database password').toBe(false)
  const template = JSON.parse(raw) as Fixture
  const values = oracleValues(template)
  expect(values.database_type).toBe('oracle')
  expect(values.host).toBe(SSH_FIXTURE_HOST_SENTINEL)
  expect(String(values.port)).toBe(ORACLE_PORT)
  expect(values.database).toBe(ORACLE_SERVICE_NAME)
  expect(values, 'the Block starts with no Driver option').not.toHaveProperty('driver_options')
  return injectServiceHost(
    withOracleCa(withStackPassword(template)) as unknown as Record<string, unknown>,
    SQL_TARGET_HOST,
  ) as unknown as Fixture
}

async function openDriverOptions(page: Page, dialog: Locator): Promise<Locator> {
  const row = dialog.locator('[data-testid="param-row-driver_options"]')
  if (!(await row.isVisible())) await dialog.locator('[data-testid="group-header-Advanced"]').click()
  await dialog.getByTestId('param-expand-driver_options').click()
  await expect(valueSheet(page)).toBeVisible()
  return valueSheet(page)
}

/** The Driver options sheet holds the one `dsn` row in the Visual view and the same JSON in the Code view, with no message. */
async function expectDsnInBothViews(page: Page, sheet: Locator): Promise<void> {
  await setValueEditorView(page, sheet, 'Visual')
  await expect(sheet.locator('[data-testid="map-edit-key-0"]')).toHaveValue('dsn')
  await expect(sheet.locator('[data-testid="map-edit-value-0"]')).toHaveValue(DSN)
  await setValueEditorView(page, sheet, 'Code')
  await expect(valueEditorCode(sheet)).toContainText(`"dsn": "${DSN}"`)
  await expect(sheet.locator('[data-testid="value-editor-validation"]'), 'the Code view shows no message').toBeHidden()
  await setValueEditorView(page, sheet, 'Visual')
}

/** Host, Port and Database carry no required mark and no row error; Save is enabled, or disabled on an unchanged sheet. */
async function expectConnectionRowsWaived(dialog: Locator, save: 'enabled' | 'disabled' = 'enabled'): Promise<void> {
  for (const row of CONNECTION_ROWS) {
    await expect(requiredStar(dialog, row), `${row} carries no required mark while dsn is set`).toHaveCount(0)
    await expect(rowError(dialog, row), `${row} carries no error while dsn is set`).toHaveCount(0)
  }
  await expect(rowAlerts(dialog), 'no row of the sheet shows an error').toHaveCount(0)
  const saveButton = dialog.getByRole('button', { name: /^Save$/ }).last()
  if (save === 'enabled') await expect(saveButton).toBeEnabled()
  else await expect(saveButton, 'an unchanged, valid sheet keeps Save disabled').toBeDisabled()
}

test.describe('V-SQL-ORACLE-DSN-FUNCTIONAL: an Oracle dsn stands in for Host, Port and Database', () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
  })

  test.afterAll(async ({ request }) => {
    for (const testId of createdTests.splice(0)) await deleteTest(request, testId)
    await clearSettledWorkbenchSession(request)
  })

  test('a dsn-only Oracle Block imports and validates with zero errors', async ({ request }) => {
    await ensureEnvironment(request)
    const fixture = loadFixture()
    const values = oracleValues(fixture)
    for (const row of CONNECTION_ROWS) delete values[row]
    values.driver_options = { dsn: DSN }
    const response = await request.post(`${BACKEND_URL}/tests`, {
      data: { ...fixture, name: `${fixture.name} dsn only ${Date.now()}` },
    })
    const body = (await response.json().catch(() => null)) as { data?: { id?: string } } | null
    expect(response.ok(), `POST /tests takes a dsn-only Oracle Block: ${JSON.stringify(body)}`).toBe(true)
    createdTests.push(String(body?.data?.id))
    const validation = await validateTest(request, String(body?.data?.id), 'run')
    expect(validation.errors, 'no Host, Port or Database is missing while dsn is set').toEqual([])
  })

  test('Visual and Code view: with dsn set, Host and Database empty save, reload and run', async ({ page, request }) => {
    test.setTimeout(240_000)
    const testId = await importValidateAndNavigate(page, loadFixture() as unknown as Record<string, unknown>, {
      rejectRepairs: true,
    })
    createdTests.push(testId)
    const dialog = await openConfig(page, NODE_ORACLE)

    await test.step('the Driver options sheet takes a dsn row, the same in the Visual and the Code view', async () => {
      const sheet = await openDriverOptions(page, dialog)
      await sheet.locator('[data-testid="map-add-entry"]').click()
      await sheet.locator('[data-testid="map-edit-key-0"]').fill('dsn')
      await pickElementType(page, sheet.locator('[data-testid="map-type-0"]'), 'string')
      await sheet.locator('[data-testid="map-edit-value-0"]').fill(DSN)
      await expectDsnInBothViews(page, sheet)
      await saveAndCloseSheet(page)
    })

    await test.step('with dsn set, Host, Port and Database lose their required marks; emptied, no error shows', async () => {
      await expectConnectionRowsWaived(dialog)
      for (const row of ['host', 'database']) {
        const input = dialog.getByTestId(`param-input-${row}`)
        await input.fill('')
        await expect(input).toHaveValue('')
      }
      await expectConnectionRowsWaived(dialog)
    })

    await test.step('Save keeps the dsn and the empty Host and Database', async () => {
      await dialog.getByRole('button', { name: /^Save$/ }).last().click()
      await expect(dialog).toBeHidden({ timeout: 10_000 })
      await expect(saveBtn(page)).toBeEnabled()
      await saveBtn(page).click()
      await expect(saveBtn(page)).toBeDisabled({ timeout: 10_000 })
      const values = (await getNode(request, testId, NODE_ORACLE)).data.config.values as Record<string, unknown>
      expect(values.driver_options).toEqual({ dsn: DSN })
      expect(values.host ?? '', 'no Host is saved').toBe('')
      expect(values.database ?? '', 'no Database is saved').toBe('')
      const validation = await validateTest(request, testId, 'run')
      expect(validation.errors, 'the saved Test validates clean').toEqual([])
    })

    await test.step('after a reload the sheet shows the same in both views', async () => {
      await openTest(page, testId)
      const reopened = await openConfig(page, NODE_ORACLE)
      await expect(reopened.getByTestId('param-input-host')).toHaveValue('')
      await expect(reopened.getByTestId('param-input-database')).toHaveValue('')
      await expectConnectionRowsWaived(reopened, 'disabled')
      await expectDsnInBothViews(page, await openDriverOptions(page, reopened))
      await valueSheet(page).locator('[data-testid="value-editor-cancel-button"]').click()
      await expect(valueSheet(page)).toBeHidden()
      await reopened.getByRole('button', { name: /^Cancel$/ }).last().click()
      await expect(reopened).toBeHidden({ timeout: 10_000 })
    })

    await test.step('Run connects through the dsn', async () => {
      await selectEnvironment(page)
      const status = await startRun(page)
      const logs = await finishRun(page, status, BOOKEND, 180_000)
      const entries = consoleEntriesFromCopy(await getLogCopyTexts(page))
      const connected = new RegExp(`^Connected to Oracle \\S+ at ${escapeRegExp(DSN)}$`)
      expect(
        entries.filter((entry) => entry.source === blockSource('SQL', 'Oracle by dsn') && connected.test(entry.message)),
        `one Connected line names the dsn.\n${logs.join('\n')}`,
      ).toHaveLength(1)
      expect(logs).toContain(`oradsn rows=1 ${BOOKEND}`)
      await expect(page.locator('[data-testid="workflow-status"]')).toHaveAttribute('data-status', 'passed')
    })
  })
})
