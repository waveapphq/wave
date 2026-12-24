/** V-ACCESSIBLE-NAMES: Blocks, the Run Regression window, the Variable Manager and row pencils tell a screen reader what they are (REQ-5.2.1.6). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { setterBlock } from '../../../helpers/fn-block'
import { createValidTest, dismissLoadDialogIfPresent, logNode, openTest, rawPersistTest, startEdge } from '../../../helpers/fn-seed'
import { deleteEntities, seedQuickTest, seedRegression, seedSuite, uniqueName } from '../../../helpers/tracked-run'
import { expandVariableManager } from '../../../helpers/variable-create'
import { chooseEnvironmentForSetup, runToTerminal } from '../../../helpers/workbench'
import { openListRunDialog } from '../../runs/environment-picker/picker-helpers'

const made = { tests: [] as string[], suites: [] as string[], regressions: [] as string[] }

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await deleteEntities(request, made)
})

/** A stored Block with no label, as one written outside the canvas can be. */
function unlabeled(id: string, elementType: string, y: number): Record<string, unknown> {
  const node = logNode(id, 'Log', "'names'", { x: 300, y }) as { data: Record<string, unknown> }
  delete node.data.label
  node.data.elementType = elementType
  if (elementType !== 'log') {
    node.data.category = 'network'
    node.data.expressionFields = []
    node.data.config = { values: { url: 'http://127.0.0.1/', method: 'GET' }, outputBindings: {}, profileBindings: [] }
  }
  return node as unknown as Record<string, unknown>
}

test.describe('V-ACCESSIBLE-NAMES: what a screen reader hears', () => {
  test('a Block with no label is named by its type, and a labeled one by its label', async ({ page, request }) => {
    const id = await rawPersistTest(request, {
      name: uniqueName('zz-names blocks'),
      nodes: [unlabeled('names-log', 'log', 150), unlabeled('names-http', 'http-client', 300), logNode('names-own', 'Say hello', "'hello'", { x: 300, y: 450 })],
      edges: [startEdge('names-log'), { id: 'e-1', source: 'names-log', target: 'names-http' }, { id: 'e-2', source: 'names-http', target: 'names-own' }],
    })
    made.tests.push(id)
    await openTest(page, id)
    await waitForCanvasLoad(page)
    await dismissLoadDialogIfPresent(page)
    await expect(page.getByTestId('workflow-node-body-names-own')).toHaveAccessibleName('Say hello block')
    await expect(page.getByTestId('workflow-node-body-names-http')).toHaveAccessibleName('HTTP block')
    await expect(page.getByTestId('workflow-node-body-names-log')).toHaveAccessibleName('Log block')
  })

  test('in Run Regression the arrow of a Suite says what it shows and whether it is open, and its checkbox names the Suite', async ({
    page,
    request,
  }) => {
    const tests = [await seedQuickTest(request, uniqueName('zz-names one')), await seedQuickTest(request, uniqueName('zz-names two'))]
    made.tests.push(...tests)
    const suites = [uniqueName('zz-names first suite'), uniqueName('zz-names second suite')]
    for (const [index, name] of suites.entries()) made.suites.push(await seedSuite(request, name, [tests[index]]))
    const regressionName = uniqueName('zz-names regression')
    const regression = await seedRegression(request, regressionName, made.suites.slice(-2))
    made.regressions.push(regression)
    const dialog = await openListRunDialog(page, 'regressions', regression, regressionName)

    for (const [index, name] of suites.entries()) {
      const arrow = dialog.getByRole('button', { name: `Show Tests of ${name}`, exact: true })
      await expect(arrow, 'the arrow names its Suite').toHaveCount(1)
      const group = dialog.getByTestId(`suite-group-${made.suites.at(index - 2)}`)
      for (let press = 0; press < 2; press++) {
        const open = (await arrow.getAttribute('aria-expanded')) === 'true'
        await expect(group.getByTestId('run-dialog-test-item'), 'the state says what shows').toHaveCount(open ? 1 : 0)
        await arrow.click()
        await expect(arrow).toHaveAttribute('aria-expanded', String(!open))
      }
      const box = dialog.getByRole('checkbox', { name, exact: true })
      await expect(box).toBeChecked()
      await box.click()
      await expect(box).not.toBeChecked()
    }
    await expect(dialog.getByTestId('run-dialog-selected-count')).toContainText('0/2')
  })

  test('the eye of a variable keeps one name and says whether the runtime value shows', async ({ page, request }) => {
    await ensureEnvironment(request)
    const id = await createValidTest(request, {
      name: uniqueName('zz-names variable'),
      nodes: [setterBlock('names-writes', 'Writes', { greeting: 'hello again' })],
      edges: [startEdge('names-writes')],
      variables: { greeting: { type: 'string', value: 'hello', scope: 'test' } },
    })
    made.tests.push(id)
    await openTest(page, id)
    await expandVariableManager(page)
    await chooseEnvironmentForSetup(page)
    await runToTerminal(page)
    const row = page.getByRole('group', { name: 'Variable greeting', exact: true })
    await expect(row, 'the row shows what the run wrote').toContainText('hello again')
    await expect(row.locator('[data-testid^="view-toggle-button-"]')).not.toHaveAttribute('aria-disabled', 'true')
    const eye = row.getByRole('button', { name: 'Show runtime value of greeting', exact: true })
    await expect(eye, 'the eye says what it does').toBeVisible()
    await expect(eye, 'after a run the runtime value shows').toHaveAttribute('aria-pressed', 'true')
    await eye.click()
    await expect(eye).toHaveAttribute('aria-pressed', 'false')
    await eye.click()
    await expect(eye).toHaveAttribute('aria-pressed', 'true')
  })

  test('on a Suite page the pencil of each row names its Test', async ({ page, request }) => {
    const names = [uniqueName('zz-names pencil one'), uniqueName('zz-names pencil two')]
    const tests: string[] = []
    for (const name of names) tests.push(await seedQuickTest(request, name))
    made.tests.push(...tests)
    const suite = await seedSuite(request, uniqueName('zz-names pencil suite'), tests)
    made.suites.push(suite)

    await page.goto(`/suites/${suite}`)
    for (const [index, name] of names.entries()) {
      const row = page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) })
      await expect(row, 'the Suite holds the Test').toHaveCount(1)
      const pencil = row.getByRole('link', { name: `Edit ${name}`, exact: true })
      await expect(pencil, 'the pencil names its Test').toHaveAttribute('href', new RegExp(`editTest=${tests[index]}`))
    }
  })

  test('on a Regression page the pencil of each row names its Suite', async ({ page, request }) => {
    const testId = await seedQuickTest(request, uniqueName('zz-names pencil test'))
    made.tests.push(testId)
    const names = [uniqueName('zz-names pencil suite one'), uniqueName('zz-names pencil suite two')]
    const suites: string[] = []
    for (const name of names) suites.push(await seedSuite(request, name, [testId]))
    made.suites.push(...suites)
    const regression = await seedRegression(request, uniqueName('zz-names pencil regression'), suites)
    made.regressions.push(regression)

    await page.goto(`/regressions/${regression}`)
    for (const [index, name] of names.entries()) {
      const row = page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) })
      await expect(row, 'the Regression holds the Suite').toHaveCount(1)
      const pencil = row.getByRole('link', { name: `Edit ${name}`, exact: true })
      await expect(pencil, 'the pencil names its Suite').toHaveAttribute('href', new RegExp(`^/suites/${suites[index]}`))
    }
  })
})
