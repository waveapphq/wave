/** V-CTRL-FIELDS-SAVE: a workbench Save of a compare value {x} that changes data shows the backend refusal (FIELDERR-3, REQ-3.5.1.5). */

import { randomUUID } from 'node:crypto'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { openConditionBody, referenceToggle } from '../../../helpers/condition-builder'
import { settingsNote, saveButton } from '../../../helpers/config-sheet'
import { replaceCode } from '../../../helpers/fn-block'
import { openTest, validateTest } from '../../../helpers/fn-seed'
import {
  createTest,
  deleteFunctionQuietly,
  deleteTestQuietly,
  storedNode,
} from '../../../helpers/number-rule'
import { switchWarning } from '../../../helpers/value-field'
import { openBlockSheet, saveBlockSheet, saveBtn } from '../../../helpers/workbench'

type Json = Record<string, any>

const CHECK = 'Check status'
const READ_ONLY =
  'The append method changes data. An expression can only read data, not change it. ' +
  'To change a variable, add a Variable Setter Block.'
const COMPARE_FIELD = 'branches.0.conditions.0.reference_value'
const STATUS = {
  status: { type: 'string', value: 'ready', scope: 'test' },
  errors: { type: 'array', value: [], scope: 'test', elementTypes: [] },
}

const token = (): string => `${Date.now()}-${randomUUID().slice(0, 6)}`

function controlNode(elementType: string, values: Json, data: Json = {}, nodeType = 'control'): Json {
  return {
    id: 'ctl',
    type: 'workflowNode',
    position: { x: 300, y: 160 },
    data: {
      label: CHECK,
      elementType,
      nodeType,
      version: '1.0.0',
      expressionFields: [],
      templateFields: [],
      config: { values, outputBindings: {}, profileBindings: [] },
      ...data,
    },
  }
}

function logNode(id: string, message: string): Json {
  return {
    id,
    type: 'workflowNode',
    position: { x: 300, y: 300 },
    data: {
      label: id,
      elementType: 'log',
      nodeType: 'plugin',
      version: '1.0.0',
      expressionFields: ['message'],
      templateFields: [],
      config: { values: { message, level: 'INFO' }, outputBindings: {}, profileBindings: [] },
    },
  }
}

/** A Test body whose first node is wired from Start; `edges` wire the rest. */
function testBody(n: number, nodes: Json[], variables: Json = {}, edges: Json[] = []): Json {
  return {
    name: `zz-ctrl-fields-save-${n}-${token()}`,
    version: '1.0.0',
    description: 'Control field save probe',
    workflow: { nodes, edges: [{ id: 'e-start', source: 'start-node', target: nodes[0].id }, ...edges] },
    variables,
    metadata: {},
  }
}

function literal(variable: string, valueType: string, operator: string, reference?: unknown, flags: Json = {}): Json {
  const item: Json = { id: 'c1', type: 'literal', variable, value_type: valueType, operator, ...flags }
  if (reference !== undefined) item.reference_value = reference
  return item
}

function ifElse(conditions: Json[]): Json {
  return controlNode('if-else', {
    branches: [
      { id: 'b-if', type: 'if', label: '', conditions },
      { id: 'b-else', type: 'else', label: '' },
    ],
  })
}

test.describe('V-CTRL-FIELDS-SAVE: control Blocks the save check refuses', () => {
  const tests: string[] = []
  const functions: string[] = []

  test.beforeEach(async ({ request }) => {
    await ensureEnvironment(request)
  })

  test.afterEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    for (const id of tests.splice(0)) await deleteTestQuietly(request, id)
    for (const id of functions.splice(0)) await deleteFunctionQuietly(request, id)
  })

  test('10. the workbench Save of a compare value {x} that changes data shows the backend refusal', async ({ page, request }) => {
    const testId = await createTest(
      request,
      testBody(
        10,
        [ifElse([literal('status', 'string', 'equals', 'ready')]), logNode('log-if', "'if'"), logNode('log-else', "'else'")],
        STATUS,
        [
          { id: 'e-if', source: 'ctl', target: 'log-if', sourceHandle: 'b-if' },
          { id: 'e-else', source: 'ctl', target: 'log-else', sourceHandle: 'b-else' },
        ],
      ),
    )
    tests.push(testId)
    expect((await validateTest(request, testId)).errors).toEqual([])
    await openTest(page, testId)

    await test.step('the window shows only the amber finding and saves', async () => {
      const sheet = await openBlockSheet(page, 'ctl')
      const body = await openConditionBody(sheet, 'if-else', 'b-if')
      await referenceToggle(body, '0').click()
      const dialog = switchWarning(page)
      await expect(dialog).toBeVisible()
      await dialog.getByRole('button', { name: 'Clear', exact: true }).click()
      await expect(dialog).toHaveCount(0)
      await replaceCode(page, body.locator('[data-testid="param-input-assert-value-0"] .cm-content'), 'errors.append(1)')
      await expect(body.locator('[data-testid="param-warning-assert-value-0"]')).toHaveText(
        "Method 'append' modifies data and is not allowed in field expressions",
        { timeout: 15_000 },
      )
      await expect(body.locator('[data-testid="param-error-assert-value-0"]')).toHaveCount(0)
      await expect(settingsNote(sheet)).toHaveCount(0)
      await expect(saveButton(sheet)).toBeEnabled()
      await saveBlockSheet(sheet)
    })

    await test.step('the Test Save shows the backend text and the stored row is unchanged', async () => {
      await expect(saveBtn(page)).toBeEnabled()
      await saveBtn(page).click()
      const dialog = page.locator('[data-testid="validation-error-dialog"]')
      await expect(dialog).toBeVisible({ timeout: 15_000 })
      await expect(dialog.getByRole('heading', { name: 'Cannot Save Test', exact: true })).toBeVisible()
      await expect(dialog.locator('[data-testid="validation-error-list"]')).toContainText(
        `${READ_ONLY} Block: ${CHECK}. Field: ${COMPARE_FIELD}.`,
      )
      await dialog.locator('[data-testid="validation-close-btn"]').click()
      await expect(dialog).toHaveCount(0)
      const row = (await storedNode(request, testId, 'ctl')).data.config.values.branches[0].conditions[0]
      expect(row).toEqual({ id: 'c1', type: 'literal', variable: 'status', value_type: 'string', operator: 'equals', reference_value: 'ready' })
    })
  })
})
