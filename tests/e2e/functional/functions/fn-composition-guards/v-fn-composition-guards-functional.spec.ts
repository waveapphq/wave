/** V-FN-COMPOSITION-GUARDS (functional): publishing an edit-mode draft that closes a circle is refused in the publish dialog with the Function names (REQ-3.1.2.4). */

import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { clickNodeKebabItem } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import {
  createValidTest,
  publishLibraryFunction,
  validateTest,
  logNode,
  openTest,
  sharedNode,
  startEdge,
  type SeededLibraryFunction,
} from '../../../helpers/fn-seed'
import { digIn, dropLibraryFunctionBelow, editModeOverlay } from '../../../helpers/workbench'
import { randomUUID } from 'node:crypto'

const RUN = randomUUID().slice(0, 8)
const FN_NODE_ID = 'fn-circle-instance'
const REFERENCING_VERSION = '1.1.0'

/** The versions the library holds of `fn`, and which one is the latest. */
async function storedVersions(
  request: APIRequestContext,
  fn: SeededLibraryFunction,
): Promise<{ latest: string; versions: string[] }> {
  const resp = await request.get(`${BACKEND_URL}/functions/${fn.functionId}/versions`)
  expect(resp.ok(), `GET versions of ${fn.name}: ${resp.status()}`).toBeTruthy()
  const data = (await resp.json()).data as { latest: string; versions: Array<{ version: string }> }
  return { latest: data.latest, versions: data.versions.map((entry) => entry.version) }
}

/** What the Function import's validate step answers for one Function document. */
async function importFindings(
  request: APIRequestContext,
  doc: Record<string, unknown>,
): Promise<{ status: string; messages: string[] }> {
  const resp = await request.post(`${BACKEND_URL}/functions/import/validate`, {
    multipart: {
      file: { name: 'import.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) },
    },
  })
  expect(resp.ok(), `import validate: ${resp.status()} ${await resp.text()}`).toBeTruthy()
  const item = (await resp.json()).data.items[0] as {
    status: string
    fatal_errors: Array<{ message: string }>
  }
  return { status: item.status, messages: item.fatal_errors.map((entry) => entry.message) }
}

/** Delete every library Function this run published and check that none is left. */
async function deleteRunFunctions(request: APIRequestContext): Promise<void> {
  const listed = await request.get(`${BACKEND_URL}/functions?search=${RUN}&per_page=100`)
  expect(listed.ok(), `cleanup list failed: ${listed.status()}`).toBeTruthy()
  const left = (await listed.json()).data as Array<{ id: string; name: string }>
  for (const fn of left) {
    const deleted = await request.delete(`${BACKEND_URL}/functions/${fn.id}?cascade=true`)
    expect(deleted.ok(), `cleanup delete of ${fn.name} failed: ${deleted.status()}`).toBeTruthy()
  }
  const after = await request.get(`${BACKEND_URL}/functions?search=${RUN}&per_page=100`)
  expect((await after.json()).pagination.total, 'Functions left behind').toBe(0)
}

test.describe('V-FN-COMPOSITION-GUARDS (functional): a circular Function reference is refused at publish (REQ-3.1.2.4)', () => {
  // The e2e reset never empties the Function library; a Function with a caller needs cascade.
  test.afterAll(async ({ request }) => {
    await deleteRunFunctions(request)
  })

  test('publishing an edit-mode draft that closes a circle is refused with the Function names, the text import gives', async ({
    page,
    request,
  }) => {
    // F's body is a Log; G's body calls F; the draft of F then calls G.
    const f = await publishLibraryFunction(request, {
      name: `circ_f ${RUN} ${randomUUID().slice(0, 4)}`,
      workflow: { nodes: [logNode('f-log', 'Log', "'f'")], edges: [startEdge('f-log')] },
    })
    const g = await publishLibraryFunction(request, {
      name: `circ_g ${RUN} ${randomUUID().slice(0, 4)}`,
      workflow: {
        nodes: [sharedNode('g-calls-f', { functionId: f.functionId, functionVersion: '1.0.0', label: f.name })],
        edges: [startEdge('g-calls-f')],
      },
    })
    const circle = `Circular Function reference: ${f.name} -> ${g.name} -> ${f.name}`
    const testId = await createValidTest(request, {
      name: `zz-fn-circle-publish-${randomUUID().slice(0, 8)}`,
      nodes: [sharedNode(FN_NODE_ID, { functionId: f.functionId, functionVersion: '1.0.0', label: f.name })],
      edges: [startEdge(FN_NODE_ID)],
    })
    const validation = await validateTest(request, testId, 'run')
    expect(validation.errors, JSON.stringify(validation.errors)).toHaveLength(0)

    await test.step('the edit-mode draft of F gets a Block that calls G', async () => {
      await openTest(page, testId)
      await clickNodeKebabItem(page, FN_NODE_ID, 'Edit')
      await expect(editModeOverlay(page, FN_NODE_ID)).toBeVisible({ timeout: 10_000 })
      await digIn(page, FN_NODE_ID)
      await expect(page.getByTestId('workflow-node-f-log')).toBeVisible()
      const callG = await dropLibraryFunctionBelow(
        page,
        g.name,
        page.locator('[data-testid="workflow-node-f-log"] [data-testid="handle-output"]'),
      )
      await expect(page.getByTestId(`rf__edge-edge-f-log-${callG}`), 'the G Block follows the Log').toHaveCount(1)
      await page.getByTestId('breadcrumb-back-arrow').click()
      await expect(page.getByTestId(`workflow-node-${FN_NODE_ID}`)).toBeVisible()
    })

    await test.step('Publish is refused on the publish dialog with the circle named by name', async () => {
      await clickNodeKebabItem(page, FN_NODE_ID, 'Publish')
      const editDialog = page.locator('[role="dialog"]', { hasText: 'Publish edit-mode draft' })
      await expect(editDialog).toBeVisible({ timeout: 10_000 })
      await editDialog.getByTestId('publish-edit-mode-details-input').fill('Calls G')
      await editDialog.getByTestId('publish-edit-mode-changelog-input').fill('Calls G')
      const publish = editDialog.getByRole('button', { name: 'Publish', exact: true })
      await expect(publish).not.toHaveAttribute('aria-disabled', 'true')
      await publish.click()
      const outcome = page.getByRole('alertdialog').filter({ hasText: 'Publish a new version?' })
      await expect(outcome).toBeVisible({ timeout: 10_000 })
      const refused = page.waitForResponse(
        (resp) => resp.request().method() === 'POST' && resp.url().endsWith(`/functions/${f.functionId}/versions`),
      )
      await outcome.getByRole('button', { name: 'Publish and set New', exact: true }).click()
      expect((await refused).status()).toBe(422)
      await expect(outcome.getByTestId('publish-outcome-error')).toHaveText(circle)
      expect(await storedVersions(request, f), 'the refused version is not stored').toEqual({
        latest: '1.0.0',
        versions: ['1.0.0'],
      })
    })

    await test.step('the Function import names the same circle with the same text', async () => {
      const findings = await importFindings(request, {
        id: f.functionId,
        name: f.name,
        description: '',
        tags: [],
        inputs: [],
        outputs: [],
        dependencies: { functions: [], plugins: [] },
        workflow: {
          nodes: [sharedNode('f-calls-g', { functionId: g.functionId, functionVersion: '1.0.0', label: g.name })],
          edges: [startEdge('f-calls-g')],
        },
        version: REFERENCING_VERSION,
      })
      expect(findings).toEqual({ status: 'fatal', messages: [circle] })
    })
    await request.delete(`${BACKEND_URL}/tests/${testId}`)
  })
})
