/** V-SQL-ORACLE-DSN: an Oracle dsn waives Host and Database in the form, the save, Get Tables and the run (REQ-3.4.1.6). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import {
  BACKEND_URL,
  ORACLE_PORT,
  ORACLE_SERVICE_NAME,
  SQL_TARGET_HOST,
} from '../../../helpers/config'
import { importValidateAndNavigate, injectServiceHost } from '../../../helpers/fixture-import'
import { validateTest } from '../../../helpers/fn-seed'
import { finishRun, startRun } from '../../../helpers/k8s-run'
import { escapeRegExp, formatEntries, getLogCopyTexts, getLogTexts } from '../../../helpers/log-reader'
import { requiredStar, rowError, settingsNote } from '../../../helpers/config-sheet'
import { setStringParam } from '../../../helpers/param-config'
import { getNode, pickElementType, saveAndCloseSheet, valueSheet } from '../../../helpers/element-types'
import { selectEnvironment } from '../../../helpers/workbench'
import { withStackPassword } from '../../../helpers/sql-stack'
import { withOracleCa } from '../oracle-tls'
import { deleteTest, openConfig, saveConfig, saveWorkbench } from '../../block-settings/file-picker/picker'
import { blockSource, consoleEntriesFromCopy } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import {
  closeConfigSheet,
  closeScriptSheet,
  openScriptSheet,
  tablesChip,
} from '../../../functional/script-blocks/python-block/editor-helpers'

const NODE = 'b7c0e5a6-8f92-43b4-aed5-f60718293a4b'
const BLOCK = 'Oracle dsn'
const BOOKEND = 'sqldsn-done count=1'
const DSN = `tcps://${SQL_TARGET_HOST}:${ORACLE_PORT}/${ORACLE_SERVICE_NAME}`
const WAIVED_ROWS = ['host', 'database']

const createdTests: string[] = []

interface FixtureNode {
  id: string
  data: { config: { values: Record<string, unknown> } }
}

interface Fixture {
  name: string
  workflow: { nodes: FixtureNode[]; edges: Array<Record<string, unknown>> }
  [key: string]: unknown
}

/** The Oracle Block on the stack's TLS-only Oracle by Host, Port and Service name, trusting the Oracle CA, with no Driver option yet. */
function oracleFixture(): Fixture {
  const raw = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-oracle-dsn.json'), 'utf-8')) as Fixture
  const values = raw.workflow.nodes.find((node) => node.id === NODE)!.data.config.values
  expect(values.database_type, 'the Block is an Oracle Block').toBe('oracle')
  expect(values.database, 'the Block names the service').toBe(ORACLE_SERVICE_NAME)
  expect(values, 'the Block holds no Driver option yet').not.toHaveProperty('driver_options')
  return injectServiceHost(
    withOracleCa(withStackPassword(raw)) as unknown as Record<string, unknown>,
    SQL_TARGET_HOST,
  ) as unknown as Fixture
}

/** Open the Driver options sheet from the Advanced group. */
async function openDriverOptions(page: Page, dialog: Locator): Promise<Locator> {
  const row = dialog.locator('[data-testid="param-row-driver_options"]')
  if (!(await row.isVisible())) await dialog.locator('[data-testid="group-header-Advanced"]').click()
  await dialog.getByTestId('param-expand-driver_options').click()
  await expect(valueSheet(page)).toBeVisible()
  return valueSheet(page)
}

function isCatalogStart(url: string, method: string): boolean {
  return method === 'POST' && new URL(url).pathname.endsWith('/sql-tools/catalog')
}

test.describe('V-SQL-ORACLE-DSN: a Driver options dsn waives Host and Database on an Oracle Block', () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    while (createdTests.length > 0) {
      await deleteTest(request, createdTests.pop() as string)
    }
  })

  test('with a dsn Host and Database lose their required marks, and Save, Get Tables and the run accept the Block', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    const testId = await importValidateAndNavigate(page, oracleFixture() as unknown as Record<string, unknown>, {
      rejectRepairs: true,
    })
    createdTests.push(testId)
    // Expand the console before a sheet can sit over its header.
    await getLogTexts(page)
    await selectEnvironment(page)

    let dialog = await openConfig(page, NODE)
    await test.step('with no dsn, Host and Database carry their required marks', async () => {
      for (const row of WAIVED_ROWS) {
        await expect(requiredStar(dialog, row), `${row} is required without a dsn`).toHaveCount(1)
      }
    })

    await test.step('a dsn in Driver options takes the required marks off Host and Database', async () => {
      const sheet = await openDriverOptions(page, dialog)
      await sheet.locator('[data-testid="map-add-entry"]').click()
      await sheet.locator('[data-testid="map-edit-key-0"]').fill('dsn')
      await pickElementType(page, sheet.locator('[data-testid="map-type-0"]'), 'string')
      await sheet.locator('[data-testid="map-edit-value-0"]').fill(DSN)
      await saveAndCloseSheet(page)
      for (const row of WAIVED_ROWS) {
        await expect(requiredStar(dialog, row), `${row} is not required beside a dsn`).toHaveCount(0)
      }
    })

    await test.step('Host and Database left blank raise no row error and leave Save open', async () => {
      for (const row of WAIVED_ROWS) await setStringParam(dialog, page, row, '')
      for (const row of WAIVED_ROWS) {
        await expect(rowError(dialog, row), `${row} is blank and not flagged`).toHaveCount(0)
        await expect(requiredStar(dialog, row), `${row} stays without a required mark`).toHaveCount(0)
      }
      await expect(settingsNote(dialog), 'nothing blocks the save').toHaveCount(0)
    })

    await test.step('Save keeps the dsn with Host and Database blank, and the Test validates clean', async () => {
      await saveConfig(dialog)
      await saveWorkbench(page)
      const stored = await getNode(page.request, testId, NODE)
      expect(stored.data.config.values.host, 'Host is stored blank').toBe('')
      expect(stored.data.config.values.database, 'Database is stored blank').toBe('')
      expect(stored.data.config.values.driver_options, 'the dsn is stored').toEqual({ dsn: DSN })
      const validation = await validateTest(page.request, testId, 'run')
      expect(validation.status, `validate answered ${validation.status}`).toBe(200)
      expect(validation.errors, `zero errors. Got: ${JSON.stringify(validation.errors)}`).toEqual([])
    })

    await test.step('Get Tables starts a pull through the dsn and loads, never refused', async () => {
      dialog = await openConfig(page, NODE)
      const sheet = await openScriptSheet(page, dialog, 'sql')
      const chip = tablesChip(sheet)
      await expect(chip).toHaveAttribute('data-state', 'idle')
      const started = page.waitForResponse((response) =>
        isCatalogStart(response.url(), response.request().method()),
      )
      await chip.getByRole('button', { name: 'Get Tables' }).click()
      const start = await started
      expect(start.ok(), `the catalog start answered ${start.status()}: ${await start.text()}`).toBe(true)
      await expect(chip, 'the pull through the dsn loads').toHaveAttribute('data-state', /^(done|settled)$/, {
        timeout: 90_000,
      })
      await closeScriptSheet(page, sheet)
      await closeConfigSheet(page, dialog)
    })

    await test.step('the run connects through the dsn', async () => {
      const status = await startRun(page)
      await finishRun(page, status, BOOKEND, 120_000)
      const entries = consoleEntriesFromCopy(await getLogCopyTexts(page))
      const source = blockSource('SQL', BLOCK)
      const connected = new RegExp(`^Connected to Oracle \\S+ at ${escapeRegExp(DSN)}$`)
      expect(
        entries.filter((entry) => entry.source === source && entry.level === 'INFO' && connected.test(entry.message)),
        `the Block connects through the dsn.\n${formatEntries(entries)}`,
      ).toHaveLength(1)
    })
  })
})
