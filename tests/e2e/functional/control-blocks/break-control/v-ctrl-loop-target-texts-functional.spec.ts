/** V-CTRL-LOOP-TARGET-TEXTS: a Break or Continue with a wrong loop, and a Function with a faulty Block, say what is wrong (REQ-3.5.1.2, REQ-3.5.1.3, REQ-5.2.1.22). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { badgeMessages } from '../../../helpers/fn-block'
import {
  codesOf,
  dismissLoadDialogIfPresent,
  localFunctionNode,
  logNode,
  openTest,
  rawPersistTest,
  startEdge,
  validateTest,
} from '../../../helpers/fn-seed'
import { deleteEntities, uniqueName } from '../../../helpers/tracked-run'
import { openBlockSheet } from '../../../helpers/workbench'

const created: string[] = []

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { tests: created })
})

function control(id: string, elementType: string, values: Record<string, unknown>, y: number, x = 300): Record<string, unknown> {
  return {
    id,
    type: 'workflowNode',
    position: { x, y },
    data: {
      label: `The ${elementType}`,
      elementType,
      nodeType: 'control',
      category: 'loop',
      version: '1.0.0',
      expressionFields: [],
      templateFields: [],
      config: { values, outputBindings: {}, profileBindings: [] },
    },
    measured: { width: 120, height: 62 },
  }
}

const forLoop = (id: string, y: number) => control(id, 'for', { mode: 'count', count: 2, start: 0, end: 0 }, y)

test.describe('V-CTRL-LOOP-TARGET-TEXTS: the texts of a loop target', () => {
  for (const signal of ['break', 'continue'] as const) {
    test(`a ${signal} aimed at a loop that does not hold it says so in its window`, async ({ page, request }) => {
      const id = await rawPersistTest(request, {
        name: uniqueName(`zz-loop-text ${signal} other`),
        nodes: [forLoop('own-loop', 150), control('signal', signal, { target_loop: 'other-loop' }, 280, 120), forLoop('other-loop', 420)],
        edges: [
          startEdge('own-loop'),
          { id: 'e-body', source: 'own-loop', sourceHandle: 'body', target: 'signal', type: 'default' },
          { id: 'e-then', source: 'own-loop', sourceHandle: 'then', target: 'other-loop', type: 'default' },
        ],
      })
      created.push(id)
      expect(codesOf((await validateTest(request, id)).errors), 'the stored loop target is wrong').toHaveLength(1)
      await openTest(page, id)
      await dismissLoadDialogIfPresent(page)
      const sheet = await openBlockSheet(page, 'signal')
      await expect(sheet.getByText('This Block is not inside the chosen loop.', { exact: true })).toBeVisible()
      await expect(sheet.getByText('Target is not an enclosing loop')).toHaveCount(0)
    })

    test(`a ${signal} outside every loop says so in its window`, async ({ page, request }) => {
      const id = await rawPersistTest(request, {
        name: uniqueName(`zz-loop-text ${signal} alone`),
        nodes: [control('signal', signal, { target_loop: 'no-loop' }, 150)],
        edges: [startEdge('signal')],
      })
      created.push(id)
      expect(codesOf((await validateTest(request, id)).errors), 'the stored loop target is wrong').toHaveLength(1)
      await openTest(page, id)
      await dismissLoadDialogIfPresent(page)
      const sheet = await openBlockSheet(page, 'signal')
      await expect(sheet.getByText('This Block is not inside a loop.', { exact: true })).toBeVisible()
    })
  }
})

test.describe('V-CTRL-LOOP-TARGET-TEXTS: a Function that holds a faulty Block', () => {
  test('the alert of the Function says a Block inside it has issues, one level up too', async ({ page, request }) => {
    const inner = localFunctionNode('inner-fn', 'Inner', { nodes: [logNode('faulty-log', 'Faulty', '')], edges: [startEdge('faulty-log')] })
    const id = await rawPersistTest(request, {
      name: uniqueName('zz-loop-text function'),
      nodes: [localFunctionNode('outer-fn', 'Outer', { nodes: [inner], edges: [startEdge('inner-fn')] })],
      edges: [startEdge('outer-fn')],
    })
    created.push(id)
    await openTest(page, id)
    await dismissLoadDialogIfPresent(page)
    expect(await badgeMessages(page, 'outer-fn')).toEqual(['A Block inside this Function has issues.'])
    await page.getByTestId('workflow-node-outer-fn').getByTestId('node-dig-in').click()
    expect(await badgeMessages(page, 'inner-fn')).toEqual(['A Block inside this Function has issues.'])
  })
})
