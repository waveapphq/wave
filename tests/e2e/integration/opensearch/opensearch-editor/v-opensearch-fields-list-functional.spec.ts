/** V-OPENSEARCH-FIELDS-LIST-FUNCTIONAL: the Get fields lists and Stop while connecting (OS-12, OS-13). */

import { test, expect, type Locator, type Page, type Route } from '../../../helpers/playwright-fixtures'
import { clearSettledWorkbenchSession } from '../../../helpers/k8s-run'
import {
  addListItem,
  clickSuggestFooter,
  dismissSuggestions,
  openFieldEditor,
  openListEditor,
  openStatEntry,
  openSuggestions,
  statFieldBox,
  suggestInput,
  suggestList,
} from '../../../helpers/config-sheet'
import {
  F_LOGS,
  MAP_LOGS,
  createOpenSearchIndex,
  deleteOpenSearchIndexes,
  ensureOpenSearchTemplate,
  openSearchIndexName,
  openSearchRequest,
  seedOpenSearch,
  type OpenSearchMappings,
} from '../../../helpers/opensearch-stack'
import { expandGroup } from '../../block-settings/file-picker/picker'
import { newToken } from '../../../functional/script-blocks/shell-blocks/shell-helpers'
import {
  deleteOpenSearchTests,
  openOpenSearchSheet,
  openSearchFixture,
  realClusterValues,
  seedTest,
} from '../../../visual/opensearch/opensearch-sheet-seed'
import { OPENSEARCH_CHIP, catalogChip, catalogChipStatus, recordToasts, toastLog } from '../../sql/sql-editor/catalog-chip'
import { getFieldsOracle, objectParents } from './field-oracle'
import { HANGING_HOST, connectsInFlight } from './connect-probe'

type Values = Record<string, unknown>

const TOKEN = newToken()
const APP_INDEX = openSearchIndexName(TOKEN, 'app-logs')
const WIDE_INDEX = openSearchIndexName(TOKEN, 'wide')
const WIDE_COUNT = 1_200
const HANGING_PORT = 9200

/** MAP-LOGS as Get fields lists it: every leaf sorted A to Z, no object parent (OS-13). */
const LOG_FIELDS = [
  '@timestamp',
  'host.name',
  'latency_ms',
  'log.level',
  'message',
  'service.name',
  'service.version',
  'trace.id',
  'user.id',
  'user.name',
  'user.roles',
]
const LOG_PARENTS = ['host', 'log', 'service', 'trace', 'user']

const wideName = (n: number): string => `f${String(n).padStart(4, '0')}`

const MAP_WIDE: OpenSearchMappings = {
  properties: Object.fromEntries([
    ['@timestamp', { type: 'date' }],
    ...Array.from({ length: WIDE_COUNT }, (_unused, n) => [wideName(n), { type: 'keyword' }]),
  ]),
}

const created: string[] = []

/** The wide index, its field limit raised above the cluster's default of 1,000. */
async function createWideIndex(): Promise<void> {
  await ensureOpenSearchTemplate()
  const answer = await openSearchRequest('PUT', `/${encodeURIComponent(WIDE_INDEX)}`, {
    settings: { 'index.mapping.total_fields.limit': WIDE_COUNT + 100 },
    mappings: MAP_WIDE,
  })
  expect(answer.status, `PUT ${WIDE_INDEX} answered ${answer.status}: ${answer.text.slice(0, 600)}`).toBe(200)
}

async function seedBlock(page: Page, name: string, values: Values): Promise<string> {
  const testId = await seedTest(page.request, openSearchFixture(`V-OPENSEARCH-FIELDS-LIST ${name}`, values))
  created.push(testId)
  return testId
}

/** The names the open suggestion list draws, in its order. */
function drawnNames(list: Locator): Promise<string[]> {
  return list.locator('[cmdk-item]').evaluateAll((items) => items.map((item) => item.getAttribute('data-value') ?? ''))
}

/** The list's active row. */
function activeName(list: Locator): Promise<string | null> {
  return list.locator('[cmdk-item][data-selected="true"]').first().getAttribute('data-value')
}

/** Clear a field box's text; a row with a default (Time field's @timestamp) shows that default again. */
async function clearFieldBox(box: Locator, shown: string): Promise<void> {
  await box.click()
  await box.press('ControlOrMeta+a')
  await box.press('Backspace')
  await dismissSuggestions(box)
  await expect(box).toHaveValue(shown, { timeout: 2_000 })
}

/** Open a field box's list with its text cleared, pull the fields when it offers Get fields, and answer what it draws. */
async function listedFields(page: Page, box: Locator, shown = ''): Promise<string[]> {
  await clearFieldBox(box, shown)
  const list = await openSuggestions(page, box)
  if (await list.getByRole('button', { name: 'Get fields', exact: true }).isVisible()) {
    await clickSuggestFooter(page, box, 'Get fields')
  }
  let names: string[] = []
  await expect
    .poll(
      async () => {
        names = await drawnNames(await openSuggestions(page, box))
        return names.length
      },
      { timeout: 30_000, message: 'the list draws the pulled fields' },
    )
    .toBeGreaterThan(0)
  await dismissSuggestions(box)
  return names
}

function expectSortedWithoutParents(names: readonly string[], what: string): void {
  expect([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), `${what} is sorted A to Z`).toEqual(names)
  expect(names.filter((name) => LOG_PARENTS.includes(name)), `${what} holds no object parent`).toEqual([])
}

function isFieldsCall(request: { method(): string; url(): string }, method: string): boolean {
  return request.method() === method && /\/opensearch-tools\/fields(\/[0-9a-f]{32})?$/.test(new URL(request.url()).pathname)
}

test.describe('V-OPENSEARCH-FIELDS-LIST-FUNCTIONAL: the Get fields lists', () => {
  test.beforeAll(async () => {
    test.setTimeout(180_000)
    await createOpenSearchIndex(APP_INDEX, MAP_LOGS)
    await seedOpenSearch(APP_INDEX, F_LOGS)
    await createWideIndex()
    await seedOpenSearch(WIDE_INDEX, [{ '@timestamp': '2026-09-25T10:00:00.000Z', [wideName(WIDE_COUNT - 1)]: 'last' }])
  })

  test.afterAll(async ({ request }) => {
    try {
      await deleteOpenSearchIndexes(TOKEN)
    } finally {
      await deleteOpenSearchTests(request, created)
      await clearSettledWorkbenchSession(request)
    }
  })

  test('every field list is sorted A to Z and leaves out the object parents', async ({ page }) => {
    test.setTimeout(180_000)
    expect(await objectParents(APP_INDEX), 'the index holds the object parents').toEqual(LOG_PARENTS)
    expect(await getFieldsOracle(APP_INDEX), 'the leaves of MAP-LOGS').toEqual(LOG_FIELDS)

    const searchSheet = await openOpenSearchSheet(page, await seedBlock(page, 'search', realClusterValues(APP_INDEX)))

    await test.step('the Fields entry list holds the leaves, sorted, no parent', async () => {
      const editor = await openListEditor(page, searchSheet, 'fields')
      const box = await addListItem(editor)
      expect(await listedFields(page, box)).toEqual(LOG_FIELDS)
      await editor.locator('[data-testid="value-editor-cancel-button"]').click()
      const discard = page.locator('[data-testid="value-editor-unsaved-discard-button"]')
      if (await discard.isVisible().catch(() => false)) await discard.click()
      await expect(editor).toBeHidden()
    })

    await test.step('the Sort by and Time field lists are sorted and hold no parent', async () => {
      await expandGroup(searchSheet, 'Sort')
      expectSortedWithoutParents(await listedFields(page, suggestInput(searchSheet, 'sort_by')), 'Sort by')
      await expandGroup(searchSheet, 'Advanced')
      expectSortedWithoutParents(
        await listedFields(page, suggestInput(searchSheet, 'time_field'), '@timestamp'),
        'Time field',
      )
    })

    const aggregateSheet = await openOpenSearchSheet(
      page,
      await seedBlock(page, 'aggregate', {
        ...realClusterValues(APP_INDEX),
        mode: 'aggregate',
        group_by_time: '1m',
        stats: [{ value: { stat: 'count' } }, { value: { stat: 'sum', field: 'latency_ms' } }],
      }),
    )

    await test.step("the Group by field and a Sum stat's Field lists are sorted and hold no parent", async () => {
      expectSortedWithoutParents(
        await listedFields(page, suggestInput(aggregateSheet, 'group_by_field')),
        'Group by field',
      )
      const stats = await openListEditor(page, aggregateSheet, 'stats')
      const popover = await openStatEntry(page, stats, 1)
      expectSortedWithoutParents(await listedFields(page, statFieldBox(popover)), "a Sum stat's Field")
      await page.keyboard.press('Escape')
      await stats.locator('[data-testid="value-editor-cancel-button"]').click()
    })
  })

  test('a list of 1,200 fields draws only the rows in view; End, the arrow keys, Home and the filter reach every field', async ({
    page,
  }) => {
    test.setTimeout(180_000)
    expect(await getFieldsOracle(WIDE_INDEX), 'the wide index holds 1,200 fields and @timestamp').toHaveLength(
      WIDE_COUNT + 1,
    )
    const sheet = await openOpenSearchSheet(page, await seedBlock(page, 'wide', realClusterValues(WIDE_INDEX)))
    const editor = await openListEditor(page, sheet, 'fields')
    const box = await addListItem(editor)
    const pulled = await listedFields(page, box)

    await test.step('only the rows in view are drawn', () => {
      expect(pulled.length, 'far fewer rows than the 1,201 fields are drawn').toBeLessThan(100)
      expect(pulled[0], 'the list starts at @timestamp').toBe('@timestamp')
    })

    await test.step('End, ArrowUp and Home move the active row across the whole list', async () => {
      const list = await openSuggestions(page, box)
      await box.press('End')
      await expect.poll(() => activeName(list), { message: 'End makes the last field active' }).toBe(wideName(WIDE_COUNT - 1))
      await expect(list.locator(`[cmdk-item][data-value="${wideName(WIDE_COUNT - 1)}"]`)).toBeInViewport()
      await box.press('ArrowUp')
      await expect.poll(() => activeName(list)).toBe(wideName(WIDE_COUNT - 2))
      await box.press('Home')
      await expect.poll(() => activeName(list), { message: 'Home goes back to the first field' }).toBe('@timestamp')
      expect((await drawnNames(list)).length, 'still only the rows in view are drawn').toBeLessThan(100)
      await dismissSuggestions(box)
    })

    await test.step('typing part of a name filters the list down to the fields that hold it, the last field included', async () => {
      await box.click()
      await box.pressSequentially(wideName(WIDE_COUNT - 1).slice(0, -1))
      await expect
        .poll(async () => drawnNames(suggestList(page)))
        .toEqual(Array.from({ length: 10 }, (_unused, n) => wideName(WIDE_COUNT - 10 + n)))
      await dismissSuggestions(box)
    })
  })

  test('Stop while Get fields is connecting ends the pull and returns the chip to Get fields', async ({ page }) => {
    test.setTimeout(150_000)
    const values = { ...realClusterValues(APP_INDEX), url: `https://${HANGING_HOST}:${HANGING_PORT}`, connect_timeout: 60 }
    const sheet = await openOpenSearchSheet(page, await seedBlock(page, 'stop connecting', values))
    const editor = await openFieldEditor(page, sheet, 'query')
    await recordToasts(page)
    const jobs: string[] = []
    page.on('response', async (response) => {
      if (!isFieldsCall(response.request(), 'POST')) return
      const body = (await response.json().catch(() => null)) as { data?: { job_id?: string; cached?: boolean } } | null
      if (body?.data?.job_id) jobs.push(`${body.data.job_id}${body.data.cached ? ' cached' : ''}`)
    })

    await editor.getByRole('button', { name: OPENSEARCH_CHIP.idle, exact: true }).click()
    await expect(catalogChip(editor)).toHaveAttribute('data-state', /^(connecting|reading)$/)
    await expect(catalogChipStatus(editor), 'the OpenSearch chip reads Getting fields… while it connects').toHaveText(
      'Getting fields…',
    )
    await expect.poll(() => connectsInFlight(HANGING_HOST, HANGING_PORT), { message: 'the pull is connecting' }).toBeGreaterThan(0)
    const canceled = page.waitForRequest((request) => isFieldsCall(request, 'DELETE'))
    await catalogChip(editor).getByRole('button', { name: OPENSEARCH_CHIP.stop, exact: true }).click()
    await expect(catalogChip(editor), 'the chip returns to idle at once').toHaveAttribute('data-state', 'idle', { timeout: 1_000 })
    await canceled
    await expect
      .poll(() => connectsInFlight(HANGING_HOST, HANGING_PORT), { timeout: 5_000, message: 'the connect on the WAVE host ends' })
      .toBe(0)
    await expect(catalogChip(editor).getByRole('button', { name: OPENSEARCH_CHIP.idle, exact: true })).toBeVisible()

    await catalogChip(editor).getByRole('button', { name: OPENSEARCH_CHIP.idle, exact: true }).click()
    await expect.poll(() => jobs.length, { message: 'the second click starts a pull' }).toBe(2)
    expect(jobs[1], 'a new pull, nothing cached and no join of the stopped one').not.toBe(jobs[0])
    expect(jobs[1].endsWith(' cached')).toBe(false)
    await catalogChip(editor).getByRole('button', { name: OPENSEARCH_CHIP.stop, exact: true }).click()
    await expect(catalogChip(editor)).toHaveAttribute('data-state', 'idle', { timeout: 1_000 })
    expect(await toastLog(page), 'Stop raises no toast').toEqual([])
  })

  test('Stop before the pull has its job returns the chip to Get fields and cancels that job', async ({ page }) => {
    test.setTimeout(150_000)
    const values = { ...realClusterValues(APP_INDEX), url: `https://${HANGING_HOST}:${HANGING_PORT}`, connect_timeout: 60 }
    const sheet = await openOpenSearchSheet(page, await seedBlock(page, 'stop before job', values))
    const editor = await openFieldEditor(page, sheet, 'query')
    await recordToasts(page)

    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let startedJob = ''
    const hold = async (route: Route): Promise<void> => {
      if (route.request().method() !== 'POST') return route.fallback()
      await gate
      const response = await route.fetch()
      const body = (await response.json()) as { data?: { job_id?: string } }
      startedJob = body.data?.job_id ?? ''
      await route.fulfill({ response })
    }
    const pattern = /\/opensearch-tools\/fields$/
    await page.route(pattern, hold)
    try {
      await editor.getByRole('button', { name: OPENSEARCH_CHIP.idle, exact: true }).click()
      await expect(catalogChip(editor)).toHaveAttribute('data-state', /^(connecting|reading)$/)
      await expect(catalogChipStatus(editor), 'the OpenSearch chip reads Getting fields… while it connects').toHaveText(
        'Getting fields…',
      )
      await catalogChip(editor).getByRole('button', { name: OPENSEARCH_CHIP.stop, exact: true }).click()
      await expect(catalogChip(editor), 'the chip returns to idle before the job is known').toHaveAttribute(
        'data-state',
        'idle',
        { timeout: 1_000 },
      )
      const canceled = page.waitForRequest((request) => isFieldsCall(request, 'DELETE'))
      release()
      const cancel = await canceled
      expect(startedJob, 'the start answered its job').not.toBe('')
      expect(new URL(cancel.url()).pathname.endsWith(`/${startedJob}`), 'the late job is canceled').toBe(true)
      await expect
        .poll(() => connectsInFlight(HANGING_HOST, HANGING_PORT), { timeout: 5_000, message: 'no connect is left' })
        .toBe(0)
    } finally {
      await page.unroute(pattern, hold)
    }
    await expect(catalogChip(editor)).toHaveAttribute('data-state', 'idle')
    expect(await toastLog(page), 'Stop raises no toast').toEqual([])
  })
})
