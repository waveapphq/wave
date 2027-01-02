/** V-SQL-TABLES-POPOVER-MANY-FUNCTIONAL: the Tables popover with 300 tables, and Stop while Get Tables connects (SQL-12). */

import { randomBytes, randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import {
  POSTGRES_PORT,
  SQL_STACK_DATABASE,
  SQL_STACK_PASSWORD,
  SQL_STACK_USER,
  SQL_TARGET_HOST,
  ensureEnvironment,
} from '../../../helpers/config'
import { createValidTest, openTest, validateTest } from '../../../helpers/fn-seed'
import { clearSettledWorkbenchSession, runTrackedTest } from '../../../helpers/k8s-run'
import { openStringParamSheet } from '../../../helpers/param-config'
import { deleteTest, openConfig } from '../../block-settings/file-picker/picker'
import {
  SQL_CHIP,
  catalogChip,
  catalogChipStatus,
  catalogPopover,
  catalogPopoverItems,
  recordToasts,
  toastLog,
} from './catalog-chip'
import { HANGING_HOST, connectsInFlight } from '../../opensearch/opensearch-editor/connect-probe'

const SCHEMA = `v_sqlmany_${randomBytes(4).toString('hex')}`
const TABLE_COUNT = 300
const tableName = (n: number): string => `tbl_${String(n).padStart(3, '0')}`
const FIRST = tableName(0)
const LAST = tableName(TABLE_COUNT - 1)
const BEFORE_LAST = tableName(TABLE_COUNT - 2)
const HANGING_PORT = 5432

type Values = Record<string, unknown>

const CONNECTION: Values = {
  operation: 'run_sql',
  database_type: 'postgresql',
  host: SQL_TARGET_HOST,
  port: Number(POSTGRES_PORT),
  database: SQL_STACK_DATABASE,
  username: SQL_STACK_USER,
  password: SQL_STACK_PASSWORD,
  script_type: 'source',
}

const IN_SCHEMA: Values = { ...CONNECTION, driver_options: { startup_params: { search_path: SCHEMA } } }

const created: string[] = []

async function seedTest(request: APIRequestContext, name: string, values: Values): Promise<{ testId: string; nodeId: string }> {
  await ensureEnvironment(request)
  const nodeId = randomUUID()
  const testId = await createValidTest(request, {
    name: `${name} ${SCHEMA}`,
    nodes: [
      {
        id: nodeId,
        type: 'workflowNode',
        position: { x: 200, y: 100 },
        data: {
          label: 'SQL',
          elementType: 'sql-client',
          nodeType: 'plugin',
          category: 'database',
          version: '1.0.0',
          description: '',
          hasNewerVersion: false,
          expressionFields: [],
          templateFields: [],
          config: { values, outputBindings: {}, profileBindings: [] },
        },
        measured: { width: 120, height: 62 },
      },
    ],
    edges: [{ id: randomUUID(), source: 'start-node', target: nodeId, type: 'default' }],
    variables: {},
  })
  created.push(testId)
  const result = await validateTest(request, testId, 'load')
  expect(result.errors, `"${name}" failed validation: ${JSON.stringify(result.errors)}`).toHaveLength(0)
  return { testId, nodeId }
}

async function runScript(request: APIRequestContext, name: string, sql: string): Promise<void> {
  const { testId } = await seedTest(request, name, { ...CONNECTION, sql, stop_on_error: true })
  const run = await runTrackedTest(request, testId)
  expect(run.verdict, `${name} (execution ${run.executionId})`).toBe('passed')
}

async function openEditor(page: Page, name: string, values: Values): Promise<Locator> {
  const { testId, nodeId } = await seedTest(page.request, name, values)
  await openTest(page, testId)
  const config = await openConfig(page, nodeId)
  const sheet = await openStringParamSheet(config, page, 'sql')
  await expect(sheet.locator('.cm-content')).toBeVisible()
  return sheet
}

function activeRow(popover: Locator): Locator {
  return popover.locator('[data-testid^="catalog-popover-item-"][data-selected="true"]')
}

test.describe('V-SQL-TABLES-POPOVER-MANY-FUNCTIONAL: the Tables popover with many tables', () => {
  test.beforeAll(async ({ request }) => {
    test.setTimeout(180_000)
    const creates = Array.from({ length: TABLE_COUNT }, (_unused, n) => `CREATE TABLE ${SCHEMA}.${tableName(n)} (id integer, note text);`)
    await runScript(request, 'V-SQL-TABLES-POPOVER-MANY schema', [`CREATE SCHEMA ${SCHEMA};`, ...creates].join('\n'))
  })

  test.afterAll(async ({ request }) => {
    test.setTimeout(180_000)
    try {
      await runScript(request, 'V-SQL-TABLES-POPOVER-MANY cleanup', `DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE;`)
    } finally {
      for (const testId of created.splice(0)) await deleteTest(request, testId)
      await clearSettledWorkbenchSession(request)
    }
  })

  test('300 tables: only the rows in view are drawn; End, the arrow keys, Home and the filter reach every table', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    const sheet = await openEditor(page, 'V-SQL-TABLES-POPOVER-MANY popover', { ...IN_SCHEMA, sql: 'SELECT 1' })
    await sheet.getByRole('button', { name: SQL_CHIP.idle, exact: true }).click()
    const loaded = sheet.getByRole('button', { name: `Tables · ${TABLE_COUNT}`, exact: true })
    await expect(loaded, 'the pull settles on the 300 tables').toBeVisible({ timeout: 60_000 })

    await loaded.click()
    const search = page.getByRole('combobox', { name: 'Search tables' })
    await expect(search).toBeFocused()
    const rows = page.locator('[cmdk-root]', { has: search }).locator('[cmdk-item]')
    await expect(rows.first(), 'the popover lists the tables').toBeVisible()
    const popover = catalogPopover(page)

    await test.step('only the rows in view are drawn', async () => {
      expect(await rows.count(), 'far fewer rows than the 300 tables are drawn').toBeLessThan(100)
      await expect(catalogChipStatus(sheet)).toHaveText(`Tables · ${TABLE_COUNT}`)
      await expect(popover).toBeVisible()
      await expect(popover.getByTestId(`catalog-popover-item-${FIRST}`)).toBeVisible()
    })

    await test.step('End, ArrowUp and Home move the active row across the whole list', async () => {
      await search.press('End')
      await expect(activeRow(popover), 'End makes the last table active').toHaveAttribute(
        'data-testid',
        `catalog-popover-item-${LAST}`,
      )
      await expect(popover.getByTestId(`catalog-popover-item-${LAST}`)).toBeInViewport()
      await search.press('ArrowUp')
      await expect(activeRow(popover)).toHaveAttribute('data-testid', `catalog-popover-item-${BEFORE_LAST}`)
      await search.press('Home')
      await expect(activeRow(popover), 'Home goes back to the first table').toHaveAttribute(
        'data-testid',
        `catalog-popover-item-${FIRST}`,
      )
      expect(await catalogPopoverItems(page).count(), 'still only the rows in view are drawn').toBeLessThan(100)
    })

    await test.step('the filter leaves the last table alone, and Enter inserts it', async () => {
      await search.fill(LAST)
      await expect(catalogPopoverItems(page)).toHaveCount(1)
      await expect(popover.getByTestId(`catalog-popover-item-${LAST}`)).toBeVisible()
      await search.press('Enter')
      await expect(popover).toBeHidden()
      await expect(sheet.locator('.cm-content').first()).toContainText(LAST)
    })
  })

  test('Stop while Get Tables is connecting ends the pull and returns the chip to Get Tables', async ({ page }) => {
    test.setTimeout(150_000)
    const sheet = await openEditor(page, 'V-SQL-TABLES-POPOVER-MANY stop', {
      ...CONNECTION,
      host: HANGING_HOST,
      port: HANGING_PORT,
      connect_timeout: 60,
      sql: 'SELECT 1',
    })
    await recordToasts(page)
    const jobs: string[] = []
    page.on('response', async (response) => {
      const request = response.request()
      if (request.method() !== 'POST' || !new URL(request.url()).pathname.endsWith('/sql-tools/catalog')) return
      const body = (await response.json().catch(() => null)) as { data?: { job_id?: string; cached?: boolean } } | null
      if (body?.data?.job_id) jobs.push(`${body.data.job_id}${body.data.cached ? ' cached' : ''}`)
    })

    await sheet.getByRole('button', { name: SQL_CHIP.idle, exact: true }).click()
    await expect(catalogChip(sheet)).toHaveAttribute('data-state', 'connecting')
    await expect(catalogChipStatus(sheet)).toHaveText('Connecting…')
    await expect.poll(() => connectsInFlight(HANGING_HOST, HANGING_PORT), { message: 'the pull is connecting' }).toBeGreaterThan(0)
    await catalogChip(sheet).getByRole('button', { name: SQL_CHIP.stop, exact: true }).click()
    await expect(catalogChip(sheet), 'the chip returns to idle at once').toHaveAttribute('data-state', 'idle', { timeout: 1_000 })
    await expect
      .poll(() => connectsInFlight(HANGING_HOST, HANGING_PORT), { timeout: 5_000, message: 'the connect on the WAVE host ends' })
      .toBe(0)

    await catalogChip(sheet).getByRole('button', { name: SQL_CHIP.idle, exact: true }).click()
    await expect.poll(() => jobs.length, { message: 'the second click starts a pull' }).toBe(2)
    expect(jobs[1], 'a new pull, nothing cached and no join of the stopped one').not.toBe(jobs[0])
    expect(jobs[1].endsWith(' cached')).toBe(false)
    await catalogChip(sheet).getByRole('button', { name: SQL_CHIP.stop, exact: true }).click()
    await expect(catalogChip(sheet)).toHaveAttribute('data-state', 'idle', { timeout: 1_000 })
    expect(await toastLog(page), 'Stop raises no toast').toEqual([])
  })
})
