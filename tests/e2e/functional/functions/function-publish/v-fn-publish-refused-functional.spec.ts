/** V-FN-PUBLISH-REFUSED: a publish refused for wrong Blocks lists each one in Cannot Publish Function (REQ-3.1.2.4). */

import { randomUUID } from 'node:crypto'
import {
  test,
  expect,
  type APIRequestContext,
  type Locator,
  type Page,
  type Response,
} from '../../../helpers/playwright-fixtures'
import { clickNodeKebabItem, dragPaletteItemToCanvas, expandPalette } from '../../../helpers/canvas'
import { addsOneBlock } from '../../../helpers/choice-tls'
import { BACKEND_URL } from '../../../helpers/config'
import {
  createValidTest,
  dismissLoadDialogIfPresent,
  editModeSharedNode,
  localFunctionNode,
  logNode,
  openFunctionView,
  openTest,
  publishLibraryFunction,
  rawPersistTest,
  startEdge,
  validateTest,
} from '../../../helpers/fn-seed'

const RUN = randomUUID().slice(0, 8)
const FN_NODE_ID = 'fn-refused'
const MODAL_TITLE = 'Cannot Publish Function'
const TRAILING = 'validation error(s) must be resolved before publishing.'

/** One Block error of a refused publish, as the 422 answer lists it. */
interface Finding {
  node_id: string
  node_label: string
  message: string
}

/** A Function body of two Logs with no message: two Block errors. */
const brokenBody = () => ({
  nodes: [logNode('log-a', 'Greeting', ''), logNode('log-b', 'Farewell', '', { x: 200, y: 320 })],
  edges: [startEdge('log-a'), { id: 'e-log-a-log-b', source: 'log-a', target: 'log-b' }],
})

const cannotPublish = (page: Page): Locator => page.getByTestId('validation-error-dialog')
const modalRows = (modal: Locator): Locator => modal.getByTestId('validation-error-list').locator('tbody tr')
const firstPublishDialog = (page: Page): Locator => page.locator('[role="dialog"]', { hasText: 'Publish Function' })
const editModeDialog = (page: Page): Locator => page.locator('[role="dialog"]', { hasText: 'Publish edit-mode draft' })
const outcomeDialog = (page: Page): Locator => page.getByRole('alertdialog').filter({ hasText: 'Publish a new version?' })
const block = (page: Page, id: string): Locator => page.locator(`[data-testid="workflow-node-${id}"]`)

/** The Block errors a refused publish answered with; the answer must be a 422 that names them. */
async function refusedFindings(answer: Response): Promise<Finding[]> {
  expect(answer.status(), 'the publish is refused').toBe(422)
  const body = await answer.json()
  // The library routes list the errors in `details`; the canvas publish route nests them in `details.errors`.
  const details = body.error?.details
  const findings = (Array.isArray(details) ? details : (details?.errors ?? [])) as Finding[]
  expect(findings.length, `the refusal names its Block errors: ${JSON.stringify(body)}`).toBeGreaterThan(0)
  for (const finding of findings) expect(finding.node_label, 'each error names its Block').toBeTruthy()
  return findings
}

/** The modal title, its count line and one row per error with the Block and its message. */
async function expectListed(page: Page, findings: Finding[]): Promise<Locator> {
  const modal = cannotPublish(page)
  await expect(modal).toBeVisible()
  await expect(modal).toHaveAccessibleName(MODAL_TITLE)
  await expect(modal).toContainText(`${findings.length} ${TRAILING}`)
  await expect(modal.getByTestId('validation-error-count')).toHaveText(String(findings.length))
  await expect(modalRows(modal)).toHaveCount(findings.length)
  for (const finding of findings) {
    const row = modalRows(modal).filter({ hasText: finding.message })
    await expect(row.getByRole('button', { name: finding.node_label, exact: true }).first()).toBeVisible()
  }
  await expect(modal.getByRole('button', { name: 'Close', exact: true })).toBeVisible()
  return modal
}

/** Jump from the row of `finding`: every dialog closes and the Block is selected on its canvas. */
async function jumpTo(page: Page, modal: Locator, finding: Finding): Promise<void> {
  await modalRows(modal)
    .filter({ hasText: finding.message })
    .getByRole('button', { name: finding.node_label, exact: true })
    .first()
    .click()
  await expect(cannotPublish(page)).toHaveCount(0)
  await expect(page.locator('[role="dialog"], [role="alertdialog"]')).toHaveCount(0)
  await expect(block(page, finding.node_id)).toHaveAttribute('data-selected', 'true')
}

async function libraryTotal(request: APIRequestContext, name: string): Promise<number> {
  const resp = await request.get(`${BACKEND_URL}/functions?search=${encodeURIComponent(name)}&per_page=1`)
  expect(resp.ok(), `GET /functions failed: ${resp.status()}`).toBeTruthy()
  return (await resp.json()).pagination.total as number
}

async function versionsOf(request: APIRequestContext, functionId: string): Promise<string[]> {
  const resp = await request.get(`${BACKEND_URL}/functions/${functionId}/versions`)
  expect(resp.ok(), `GET versions failed: ${resp.status()}`).toBeTruthy()
  return ((await resp.json()).data.versions as Array<{ version: string }>).map((entry) => entry.version)
}

async function deleteRunFunctions(request: APIRequestContext): Promise<void> {
  const listed = await request.get(`${BACKEND_URL}/functions?search=${RUN}&per_page=100`)
  expect(listed.ok(), `cleanup list failed: ${listed.status()}`).toBeTruthy()
  for (const fn of (await listed.json()).data as Array<{ id: string; name: string }>) {
    const deleted = await request.delete(`${BACKEND_URL}/functions/${fn.id}?cascade=true`)
    expect(deleted.ok(), `cleanup delete of ${fn.name} failed: ${deleted.status()}`).toBeTruthy()
  }
}

/** Wait for the POST whose URL ends with `pathEnd`. */
function postAnswer(page: Page, pathEnd: string): Promise<Response> {
  return page.waitForResponse((resp) => resp.request().method() === 'POST' && resp.url().endsWith(pathEnd))
}

test.describe('V-FN-PUBLISH-REFUSED: Cannot Publish Function lists each wrong Block', () => {
  const testIds: string[] = []

  test.afterEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    for (const id of testIds.splice(0)) await request.delete(`${BACKEND_URL}/tests/${id}`).catch(() => undefined)
  })

  test.afterAll(async ({ request }) => {
    await deleteRunFunctions(request)
  })

  test('first publish: one row per error; Close keeps the dialog as typed; a row jump selects the Block', async ({
    page,
    request,
  }) => {
    const testId = await rawPersistTest(request, {
      name: `zz-publish-refused-first-${RUN}`,
      nodes: [localFunctionNode(FN_NODE_ID, 'Checker', brokenBody())],
      edges: [startEdge(FN_NODE_ID)],
    })
    testIds.push(testId)
    await openTest(page, testId)
    await dismissLoadDialogIfPresent(page)

    const libName = `refused ${RUN} first`
    await clickNodeKebabItem(page, FN_NODE_ID, 'Publish to Library')
    const dialog = firstPublishDialog(page)
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await dialog.getByTestId('publish-name-input').fill(libName)
    const refused = postAnswer(page, `/tests/${testId}/functions/publish`)
    await dialog.getByRole('button', { name: 'Publish', exact: true }).click()
    const findings = await refusedFindings(await refused)
    expect(findings.map((finding) => finding.node_id).sort(), 'both Logs are refused').toEqual(['log-a', 'log-b'])

    const modal = await expectListed(page, findings)

    await test.step('Close returns to the publish dialog with what was typed; nothing is published', async () => {
      await modal.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(cannotPublish(page)).toHaveCount(0)
      await expect(dialog).toBeVisible()
      await expect(dialog.getByTestId('publish-name-input')).toHaveValue(libName)
      await expect(dialog.getByTestId('publish-dialog-error')).toHaveCount(0)
      expect(await libraryTotal(request, libName), 'the refused Function is not in the library').toBe(0)
    })

    await test.step('a row jump closes every dialog and selects the Block in the Function body', async () => {
      const again = postAnswer(page, `/tests/${testId}/functions/publish`)
      await dialog.getByRole('button', { name: 'Publish', exact: true }).click()
      await refusedFindings(await again)
      await jumpTo(page, await expectListed(page, findings), findings.find((finding) => finding.node_id === 'log-b')!)
    })
  })

  test('edit-mode publish: one row per error over the new-version confirmation; Close returns to it; a row jump selects the Block', async ({
    page,
    request,
  }) => {
    const fn = await publishLibraryFunction(request, {
      name: `refused ${RUN} edit`,
      workflow: { nodes: [logNode('log-a', 'Greeting', "'hi'")], edges: [startEdge('log-a')] },
    })
    const testId = await rawPersistTest(request, {
      name: `zz-publish-refused-edit-${RUN}`,
      nodes: [
        editModeSharedNode(FN_NODE_ID, {
          functionId: fn.functionId,
          functionVersion: fn.version,
          label: fn.name,
          originalLibraryName: fn.name,
          draftWorkflow: brokenBody(),
        }),
      ],
      edges: [startEdge(FN_NODE_ID)],
    })
    testIds.push(testId)
    await openTest(page, testId)
    await dismissLoadDialogIfPresent(page)

    await clickNodeKebabItem(page, FN_NODE_ID, 'Publish')
    const dialog = editModeDialog(page)
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await dialog.getByTestId('publish-edit-mode-changelog-input').fill('Clear both messages')
    await dialog.getByTestId('publish-edit-mode-details-input').fill('Two Logs without a message.')
    await dialog.getByRole('button', { name: 'Publish', exact: true }).click()
    const outcome = outcomeDialog(page)
    await expect(outcome).toBeVisible({ timeout: 10_000 })
    const refused = postAnswer(page, `/functions/${fn.functionId}/versions`)
    await outcome.getByRole('button', { name: 'Publish and set New', exact: true }).click()
    const findings = await refusedFindings(await refused)

    const modal = await expectListed(page, findings)

    await test.step('Close returns to the new-version confirmation; nothing is published', async () => {
      await modal.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(cannotPublish(page)).toHaveCount(0)
      await expect(outcome).toBeVisible()
      await expect(outcome.getByTestId('publish-outcome-error')).toHaveCount(0)
      expect(await versionsOf(request, fn.functionId), 'the refused version is not stored').toEqual(['1.0.0'])
    })

    await test.step('a row jump closes every publish dialog and selects the Block in the edit-mode body', async () => {
      const again = postAnswer(page, `/functions/${fn.functionId}/versions`)
      await outcome.getByRole('button', { name: 'Publish and set New', exact: true }).click()
      await refusedFindings(await again)
      await jumpTo(page, await expectListed(page, findings), findings.find((finding) => finding.node_id === 'log-a')!)
    })
  })

  test('library View publish: one row per error; Close returns to the publish dialog; a row jump selects the Block', async ({
    page,
    request,
  }) => {
    const fn = await publishLibraryFunction(request, {
      name: `refused ${RUN} view`,
      workflow: { nodes: [logNode('view-log', 'Greeting', "'hi'")], edges: [startEdge('view-log')] },
    })
    await openFunctionView(page, fn.functionId, fn.version)
    await page.locator('[data-testid="action-bar-edit-function-button"]').click()
    await expect(page.locator('[data-testid="action-bar-publish-button"]')).toBeVisible({ timeout: 15_000 })
    await expandPalette(page)
    const added = await addsOneBlock(page, () => dragPaletteItemToCanvas(page, 'http', { x: 460, y: 360 }))

    await page.locator('[data-testid="action-bar-publish-button"]').click()
    const dialog = editModeDialog(page)
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await dialog.getByTestId('publish-edit-mode-changelog-input').fill('Add an HTTP call')
    await dialog.getByTestId('publish-edit-mode-details-input').fill('Calls a service.')
    await dialog.getByRole('button', { name: 'Publish', exact: true }).click()
    const confirm = page.getByTestId('publish-outcome-single-confirm')
    await expect(confirm).toBeVisible({ timeout: 10_000 })
    const refused = postAnswer(page, `/functions/${fn.functionId}/versions`)
    await confirm.click()
    const findings = await refusedFindings(await refused)
    expect(findings.map((finding) => finding.node_id), 'the added Block is refused').toContain(added)

    const modal = await expectListed(page, findings)

    await test.step('Close returns to the publish dialog; nothing is published', async () => {
      await modal.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(cannotPublish(page)).toHaveCount(0)
      await expect(confirm).toBeVisible()
      expect(await versionsOf(request, fn.functionId), 'the refused version is not stored').toEqual(['1.0.0'])
    })

    await test.step('a row jump closes every publish dialog and selects the Block on the drilled canvas', async () => {
      const again = postAnswer(page, `/functions/${fn.functionId}/versions`)
      await confirm.click()
      await refusedFindings(await again)
      await jumpTo(page, await expectListed(page, findings), findings.find((finding) => finding.node_id === added)!)
    })
  })

  test('a one-message refusal (the name is taken) keeps the error line in the dialog and opens no modal', async ({
    page,
    request,
  }) => {
    const taken = await publishLibraryFunction(request, { name: `refused ${RUN} taken` })
    const testId = await createValidTest(request, {
      name: `zz-publish-refused-taken-${RUN}`,
      nodes: [
        localFunctionNode(FN_NODE_ID, 'Greeter', {
          nodes: [logNode('greet-log', 'Greeting', "'hello'")],
          edges: [startEdge('greet-log')],
        }),
      ],
      edges: [startEdge(FN_NODE_ID)],
    })
    testIds.push(testId)
    const validation = await validateTest(request, testId, 'run')
    expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
    await openTest(page, testId)

    await clickNodeKebabItem(page, FN_NODE_ID, 'Publish to Library')
    const dialog = firstPublishDialog(page)
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await dialog.getByTestId('publish-name-input').fill(taken.name)
    const refused = postAnswer(page, `/tests/${testId}/functions/publish`)
    await dialog.getByRole('button', { name: 'Publish', exact: true }).click()
    expect((await refused).ok(), 'the taken name is refused').toBe(false)
    await expect(dialog.getByTestId('publish-dialog-error')).toBeVisible()
    await expect(cannotPublish(page)).toHaveCount(0)
    expect(await libraryTotal(request, taken.name), 'only the first Function holds the name').toBe(1)
  })
})
