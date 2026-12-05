/** V-PLUGIN-K8S-MODE-LABELS: K8s Get and Top read Select by, K8s Delete reads Delete by (REQ-3.4.1.5). */

import { test, expect, type APIRequestContext, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { createValidTest, openFunctionView, openTest, publishLibraryFunction, validateTest } from '../../helpers/fn-seed'
import { waitForCanvasLoad } from '../../helpers/canvas'
import { openBlockSheet, saveBlockSheet, saveTest } from '../../helpers/workbench'
import { enumTrigger, paramRow, pickEnum, rowLabel } from '../../helpers/config-sheet'
import {
  chainEdges,
  k8sConnectNode,
  k8sDeleteNode,
  k8sReadNode,
  stackNodes,
  type WorkflowNode,
} from '../../helpers/k8s-nodes'
import { randomUUID } from 'node:crypto'

const CONNECT_ID = '7ec669a2-e57c-4539-809c-d3c5ea676bcb'
const GET_ID = '3ee9b4a6-7fce-4cf4-aa4c-98e556b2c6d7'
const TOP_ID = 'dec551e2-5437-4770-9311-e28f20b25006'
const DELETE_ID = 'f3648a23-e7d7-4210-88a8-f8c20e12fdfe'
const SESSION_VAR = 'k8s_session'

const OLD_GET_LABEL = 'Search by'

interface ModeRow {
  nodeId: string
  setting: string
  label: string
  seeded: string
}

/** The three mode rows, each with the option label its seeded value shows. */
const GET_ROW: ModeRow = { nodeId: GET_ID, setting: 'search_by', label: 'Select by', seeded: 'Name' }
const TOP_ROW: ModeRow = { nodeId: TOP_ID, setting: 'select_by', label: 'Select by', seeded: 'All' }
const DELETE_ROW: ModeRow = { nodeId: DELETE_ID, setting: 'delete_by', label: 'Delete by', seeded: 'Name' }
const MODE_ROWS: ModeRow[] = [GET_ROW, TOP_ROW, DELETE_ROW]

/** Connect, then one K8s Get, one K8s Top and one K8s Delete, each on its first mode value. */
function modeNodes(): WorkflowNode[] {
  return stackNodes([
    k8sConnectNode({
      id: CONNECT_ID,
      values: { api_url: 'https://10.0.0.1:6443' },
      outputBindings: { session: SESSION_VAR },
    }),
    k8sReadNode({
      id: GET_ID,
      elementType: 'k8s-get',
      expressionFields: ['session'],
      values: {
        session: SESSION_VAR,
        resource_type: 'default',
        kind: 'Pod',
        search_by: 'name',
        name: 'payments-api-0',
        output_format: 'map',
        on_error: 'fail',
      },
    }),
    k8sReadNode({
      id: TOP_ID,
      elementType: 'k8s-top',
      expressionFields: ['session'],
      values: { session: SESSION_VAR, scope: 'pod', select_by: 'all', on_error: 'fail' },
    }),
    k8sDeleteNode({
      id: DELETE_ID,
      expressionFields: ['session'],
      values: {
        session: SESSION_VAR,
        resource_type: 'default',
        kind: 'ConfigMap',
        delete_by: 'name',
        name: 'payments-config',
        on_error: 'fail',
      },
    }),
  ])
}

const NODE_IDS = [CONNECT_ID, GET_ID, TOP_ID, DELETE_ID]

let libraryFunction = { functionId: '', version: '' }
const createdTests: string[] = []

/** Open one Block's window from its cog. */
async function openModeSheet(page: Page, nodeId: string): Promise<Locator> {
  const node = page.locator(`[data-testid="workflow-node-${nodeId}"]`)
  await expect(node).toBeVisible({ timeout: 20_000 })
  await node.hover()
  return openBlockSheet(page, nodeId)
}

/** The mode row's label and its combobox name read the expected label, and the old label is gone. */
async function expectModeLabel(sheet: Locator, row: ModeRow): Promise<void> {
  expect(await rowLabel(sheet, row.setting), `${row.setting} row label`).toBe(row.label)
  await expect(
    paramRow(sheet, row.setting).getByRole('combobox', { name: row.label, exact: true }),
    `${row.setting} combobox name`,
  ).toBeVisible()
  await expect(sheet.getByText(OLD_GET_LABEL, { exact: true }), 'no row reads Search by').toHaveCount(0)
}

/** Close a window that holds no change from its header X, which both modes show. */
async function closeSheet(sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: 'Close', exact: true }).first().click()
  await expect(sheet).toHaveCount(0)
}

/** The stored `config.values` of one Block of a saved Test. */
async function storedValues(
  request: APIRequestContext,
  testId: string,
  nodeId: string,
): Promise<Record<string, unknown>> {
  const resp = await request.get(`${BACKEND_URL}/tests/${testId}`)
  expect(resp.ok(), `GET /tests/${testId}: ${resp.status()}`).toBeTruthy()
  const nodes = (await resp.json()).data.workflow.nodes as Array<Record<string, any>>
  const node = nodes.find((candidate) => candidate.id === nodeId)
  expect(node, `node ${nodeId} is stored`).toBeTruthy()
  return node!.data.config.values as Record<string, unknown>
}

test.describe('V-PLUGIN-K8S-MODE-LABELS: the K8s mode row labels', () => {
  test.beforeAll(async ({ request }) => {
    libraryFunction = await publishLibraryFunction(request, {
      name: `Mode labels ${randomUUID().slice(0, 8)}`,
      variables: [{ name: SESSION_VAR, type: 'string', value: '', secret: true }],
      workflow: { nodes: modeNodes(), edges: chainEdges(NODE_IDS) },
    })
  })

  test.afterAll(async ({ request }) => {
    for (const testId of createdTests.splice(0)) {
      const response = await request.delete(`${BACKEND_URL}/tests/${testId}`)
      expect([204, 404], `teardown DELETE /tests/${testId}`).toContain(response.status())
    }
    if (libraryFunction.functionId) {
      await request.delete(`${BACKEND_URL}/functions/${libraryFunction.functionId}`).catch(() => {})
    }
  })

  test('ML-a: in a read-only window Get and Top read Select by and Delete reads Delete by', async ({ page }) => {
    await openFunctionView(page, libraryFunction.functionId, libraryFunction.version)

    for (const row of MODE_ROWS) {
      await test.step(`${row.setting} in the read-only window`, async () => {
        const sheet = await openModeSheet(page, row.nodeId)
        await expect(sheet.locator('[data-testid="element-config-read-only-pill"]')).toBeVisible()
        await expect(enumTrigger(sheet, row.setting), 'the seeded mode shows').toHaveText(row.seeded)

        await expectModeLabel(sheet, row)
        await closeSheet(sheet)
      })
    }
  })

  test('ML-b: in an editable window the labels hold through a pick, a save and a reload', async ({
    page,
    request,
  }) => {
    const testId = await createValidTest(request, {
      name: `V-PLUGIN-K8S-MODE-LABELS edit ${Date.now()}-${randomUUID().slice(0, 6)}`,
      nodes: modeNodes(),
      edges: chainEdges(NODE_IDS),
      variables: { [SESSION_VAR]: { value: '', type: 'string', scope: 'test', secret: true } },
    })
    createdTests.push(testId)
    expect((await validateTest(request, testId)).errors, 'the seeded Test validates clean').toEqual([])
    expect(await storedValues(request, testId, GET_ID)).toMatchObject({ search_by: 'name' })

    await openTest(page, testId)

    // K8s Get: the label, then a pick under it that the save keeps.
    const getSheet = await openModeSheet(page, GET_ID)
    await expect(getSheet.locator('[data-testid="element-config-read-only-pill"]')).toHaveCount(0)
    await expect(enumTrigger(getSheet, 'search_by'), 'the seeded mode shows').toHaveText(GET_ROW.seeded)
    await expectModeLabel(getSheet, GET_ROW)
    await pickEnum(page, getSheet, 'search_by', 'Selector')
    await expectModeLabel(getSheet, GET_ROW)
    await saveBlockSheet(getSheet)

    // K8s Top: the label, then a pick under it.
    const topSheet = await openModeSheet(page, TOP_ID)
    await expect(enumTrigger(topSheet, 'select_by'), 'the seeded mode shows').toHaveText(TOP_ROW.seeded)
    await expectModeLabel(topSheet, TOP_ROW)
    await pickEnum(page, topSheet, 'select_by', 'Selector')
    await saveBlockSheet(topSheet)

    // K8s Delete keeps Delete by.
    const deleteSheet = await openModeSheet(page, DELETE_ID)
    await expect(enumTrigger(deleteSheet, 'delete_by'), 'the seeded mode shows').toHaveText(DELETE_ROW.seeded)
    await expectModeLabel(deleteSheet, DELETE_ROW)
    await closeSheet(deleteSheet)

    await saveTest(page)

    // REQ-3.4.1.5: only the label changed; the stored setting names hold the picks.
    expect(await storedValues(request, testId, GET_ID)).toMatchObject({ search_by: 'selector' })
    expect(await storedValues(request, testId, TOP_ID)).toMatchObject({ select_by: 'selector' })
    expect(await storedValues(request, testId, DELETE_ID)).toMatchObject({ delete_by: 'name' })

    await page.reload()
    await waitForCanvasLoad(page)

    const afterReload: Array<[ModeRow, string]> = [
      [GET_ROW, 'Selector'],
      [TOP_ROW, 'Selector'],
      [DELETE_ROW, 'Name'],
    ]
    for (const [row, shown] of afterReload) {
      await test.step(`${row.setting} after the reload`, async () => {
        const sheet = await openModeSheet(page, row.nodeId)
        await expect(enumTrigger(sheet, row.setting), 'the saved mode shows').toHaveText(shown)
        await expectModeLabel(sheet, row)
        await closeSheet(sheet)
      })
    }
  })
})
