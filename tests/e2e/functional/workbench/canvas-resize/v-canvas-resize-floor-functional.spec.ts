/** V-CANVAS-RESIZE-FLOOR: a narrow drag never stores a Block width below the width its handle row draws (REQ-5.2.7.4, REQ-3.1.1.1). */

import { randomUUID } from 'node:crypto'
import { test, expect } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { createValidTest, openTest, startEdge } from '../../../helpers/fn-seed'
import { storedNode } from '../../../helpers/entry-behavior'
import { dragResizeControl, selectBlock, settledSize } from '../../../helpers/canvas-resize'
import { saveTest } from '../../../helpers/workbench'

const SWITCH = 'resize-floor-switch'
const CASES = ['eu', 'us', 'apac', 'latam', 'africa']

/** A Switch with five cases and a default: its handle row is wider than any type floor. */
function wideSwitch(): Record<string, unknown> {
  return {
    id: SWITCH,
    type: 'workflowNode',
    position: { x: 200, y: 160 },
    data: {
      label: 'Switch',
      elementType: 'switch-case',
      nodeType: 'control',
      category: 'conditional',
      version: '1.0.0',
      description: 'Pick region',
      hasNewerVersion: false,
      expressionFields: [],
      templateFields: [],
      config: {
        values: {
          branches: [
            ...CASES.map((region, index) => ({
              id: `branch_${index}`,
              type: 'case',
              label: region,
              conditions: [
                {
                  id: `cond-floor-${region}`,
                  type: 'literal',
                  variable: 'region',
                  value_type: 'string',
                  operator: 'equals',
                  reference_value: region,
                },
              ],
              break: true,
            })),
            { id: `branch_${CASES.length}`, type: 'default', label: '' },
          ],
        },
        outputBindings: {},
        profileBindings: [],
      },
    },
    measured: { width: 480, height: 62 },
  }
}

let testId = ''

test.beforeEach(async ({ request }) => {
  testId = await createValidTest(request, {
    name: `V-CANVAS-RESIZE-FLOOR ${randomUUID().slice(0, 8)}`,
    nodes: [wideSwitch()],
    edges: [startEdge(SWITCH)],
    variables: { region: { type: 'string', value: 'eu', scope: 'test' } },
  })
})

test.afterEach(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
  testId = ''
})

test('a narrow drag on a wide Switch stores no width below the drawn width', async ({ page, request }) => {
  await openTest(page, testId)
  const drawn = await settledSize(page, SWITCH)
  expect(drawn.width, 'the handle row draws the Switch wider than any type floor').toBeGreaterThan(240)

  await selectBlock(page, SWITCH)
  const after = await dragResizeControl(page, SWITCH, 'right', { dx: -300, dy: 0 })
  expect(after.width, 'the card stays as wide as its handle row').toBe(drawn.width)

  await saveTest(page)
  const stored = await storedNode(request, testId, SWITCH)
  expect(stored.width, 'the stored width is the drawn width, not the dragged one').toBe(drawn.width)

  await openTest(page, testId)
  expect((await settledSize(page, SWITCH)).width, 'the reloaded card keeps its width').toBe(drawn.width)
})

test('a narrow drag on a plain Log still stops at its type floor', async ({ page, request }) => {
  const logTest = await createValidTest(request, {
    name: `V-CANVAS-RESIZE-FLOOR log ${randomUUID().slice(0, 8)}`,
    nodes: [
      {
        id: 'resize-floor-log',
        type: 'workflowNode',
        position: { x: 200, y: 160 },
        width: 240,
        data: {
          label: 'Log',
          elementType: 'log',
          nodeType: 'plugin',
          category: 'system',
          version: '1.0.0',
          expressionFields: ['message'],
          templateFields: [],
          config: { values: { message: "'floor'", level: 'INFO' }, outputBindings: {}, profileBindings: [] },
        },
        measured: { width: 240, height: 62 },
      },
    ],
    edges: [startEdge('resize-floor-log')],
  })
  await openTest(page, logTest)
  await selectBlock(page, 'resize-floor-log')
  await dragResizeControl(page, 'resize-floor-log', 'right', { dx: -300, dy: 0 })
  await saveTest(page)
  const stored = await storedNode(request, logTest, 'resize-floor-log')
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await request.delete(`${BACKEND_URL}/tests/${logTest}`)
  expect(stored.width, 'a Log stops at the 160 px type floor').toBe(160)
})
