/** V-FN-PUBLISH-REQUIRED-FIELDS: Changelog is required on every publish, Details never is (REQ-3.1.2.2, FN-LC-3, FN-VER-8). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { clickNodeKebabItem } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import {
  createValidTest,
  localFunctionNode,
  logNode,
  openTest,
  publishLibraryFunction,
  sharedNode,
  startEdge,
  validateTest,
} from '../../../helpers/fn-seed'
import { editModeOverlay, saveTest } from '../../../helpers/workbench'

const RUN = randomUUID().slice(0, 8)
const FN_NODE_ID = 'fn-publish-fields'
const INITIAL_CHANGELOG = /^Initial release - \d{4}-\d{2}-\d{2}$/
const SOURCE_DETAILS = 'Logs a greeting for the source version.'

interface StoredVersion {
  version: string
  changelog?: string | null
  details?: string | null
}

async function storedVersions(request: APIRequestContext, functionId: string): Promise<StoredVersion[]> {
  const resp = await request.get(`${BACKEND_URL}/functions/${functionId}/versions`)
  expect(resp.ok(), `GET versions failed: ${resp.status()}`).toBeTruthy()
  return (await resp.json()).data.versions as StoredVersion[]
}

async function libraryIdNamed(request: APIRequestContext, name: string): Promise<string> {
  const resp = await request.get(`${BACKEND_URL}/functions?search=${encodeURIComponent(name)}&per_page=100`)
  expect(resp.ok(), `GET /functions failed: ${resp.status()}`).toBeTruthy()
  const found = ((await resp.json()).data as Array<{ id: string; name: string }>).find((fn) => fn.name === name)
  expect(found, `the library holds ${name}`).toBeTruthy()
  return found!.id
}

async function deleteRunFunctions(request: APIRequestContext): Promise<void> {
  const listed = await request.get(`${BACKEND_URL}/functions?search=${RUN}&per_page=100`)
  expect(listed.ok(), `cleanup list failed: ${listed.status()}`).toBeTruthy()
  for (const fn of (await listed.json()).data as Array<{ id: string; name: string }>) {
    const deleted = await request.delete(`${BACKEND_URL}/functions/${fn.id}?cascade=true`)
    expect(deleted.ok(), `cleanup delete of ${fn.name} failed: ${deleted.status()}`).toBeTruthy()
  }
}

/** A valid Test whose one Block is a Local Function with a Log body. */
async function seedLocalFunctionTest(request: APIRequestContext): Promise<string> {
  const testId = await createValidTest(request, {
    name: `zz-publish-fields-local-${RUN}-${randomUUID().slice(0, 4)}`,
    nodes: [
      localFunctionNode(FN_NODE_ID, 'Greeter', {
        nodes: [logNode('greet-log', 'Greeting', "'hello'")],
        edges: [startEdge('greet-log')],
      }),
    ],
    edges: [startEdge(FN_NODE_ID)],
  })
  const validation = await validateTest(request, testId, 'run')
  expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
  return testId
}

/** Enter edit mode on the library Function Block and open its publish dialog. */
async function openEditModePublish(page: Page): Promise<Locator> {
  await clickNodeKebabItem(page, FN_NODE_ID, 'Edit')
  await expect(editModeOverlay(page, FN_NODE_ID)).toBeVisible({ timeout: 10_000 })
  await clickNodeKebabItem(page, FN_NODE_ID, 'Publish')
  const dialog = page.locator('[role="dialog"]', { hasText: 'Publish edit-mode draft' })
  await expect(dialog).toBeVisible({ timeout: 10_000 })
  return dialog
}

const publishButton = (dialog: Locator): Locator => dialog.getByRole('button', { name: 'Publish', exact: true })

test.describe('V-FN-PUBLISH-REQUIRED-FIELDS: Changelog required, Details optional', () => {
  test.afterAll(async ({ request }) => {
    await deleteRunFunctions(request)
  })

  test('first publish: Changelog is required and pre-filled, Details is optional and empty; a blank Details publishes', async ({
    page,
    request,
  }) => {
    const testId = await seedLocalFunctionTest(request)
    await openTest(page, testId)
    await clickNodeKebabItem(page, FN_NODE_ID, 'Publish to Library')
    const dialog = page.locator('[role="dialog"]', { hasText: 'Publish Function' })
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    const libName = `pub-fields ${RUN} first`
    await dialog.getByTestId('publish-name-input').fill(libName)

    const changelog = dialog.getByRole('textbox', { name: 'Changelog required', exact: true })
    const details = dialog.getByRole('textbox', { name: 'Details', exact: true })
    await expect(details, 'Details starts empty').toHaveValue('')
    await expect(details, 'Details has no required state').not.toHaveAttribute('required', '')
    await expect(changelog).toHaveValue(INITIAL_CHANGELOG)
    await expect(changelog).toHaveAttribute('required', '')

    await test.step('a blank Changelog disables Publish; a blank Details keeps it enabled', async () => {
      const prefilled = await changelog.inputValue()
      await changelog.fill('')
      await expect(publishButton(dialog)).toBeDisabled()
      await changelog.fill(prefilled)
      await details.fill('')
      await expect(publishButton(dialog)).toBeEnabled()
    })

    await test.step('Publish stores the pre-filled Changelog and an empty Details', async () => {
      await publishButton(dialog).click()
      await expect(dialog).toBeHidden({ timeout: 10_000 })
      const versions = await storedVersions(request, await libraryIdNamed(request, libName))
      expect(versions.map((entry) => entry.version)).toEqual(['1.0.0'])
      expect(versions[0].changelog ?? '').toMatch(INITIAL_CHANGELOG)
      expect(versions[0].details ?? '', 'the blank Details is stored blank').toBe('')
    })
    await request.delete(`${BACKEND_URL}/tests/${testId}`)
  })

  test('edit-mode publish: Changelog is required, Details is optional; reopening pre-fills Details from the source version', async ({
    page,
    request,
  }) => {
    const fn = await publishLibraryFunction(request, {
      name: `pub-fields ${RUN} edit`,
      details: SOURCE_DETAILS,
      workflow: { nodes: [logNode('edit-log', 'Greeting', "'hello'")], edges: [startEdge('edit-log')] },
    })
    const testId = await createValidTest(request, {
      name: `zz-publish-fields-edit-${RUN}`,
      nodes: [sharedNode(FN_NODE_ID, { functionId: fn.functionId, functionVersion: fn.version, label: fn.name })],
      edges: [startEdge(FN_NODE_ID)],
    })
    const validation = await validateTest(request, testId, 'run')
    expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])

    await openTest(page, testId)
    const dialog = await openEditModePublish(page)
    const changelog = dialog.getByTestId('publish-edit-mode-changelog-input')
    const details = dialog.getByTestId('publish-edit-mode-details-input')
    await expect(details, 'Details is pre-filled from the source version').toHaveValue(SOURCE_DETAILS)
    await expect(changelog).toHaveValue('')

    await expect(dialog.getByRole('textbox', { name: 'Details', exact: true }), 'Details has no required mark').toHaveCount(1)
    await expect(details).not.toHaveAttribute('required', '')
    await expect(dialog.getByRole('textbox', { name: 'Changelog required', exact: true })).toHaveCount(1)

    await test.step('a blank Changelog blocks Publish; a blank Details never does', async () => {
      await details.fill('')
      await expect(publishButton(dialog)).toHaveAttribute('aria-disabled', 'true')
      await changelog.fill('Second greeting')
      await expect(publishButton(dialog)).not.toHaveAttribute('aria-disabled', 'true')
    })

    await test.step('Publish stores the Changelog and an empty Details', async () => {
      await publishButton(dialog).click()
      const outcome = page.getByRole('alertdialog').filter({ hasText: 'Publish a new version?' })
      await expect(outcome).toBeVisible({ timeout: 10_000 })
      await outcome.getByRole('button', { name: 'Publish and set New', exact: true }).click()
      await expect(outcome).toBeHidden({ timeout: 15_000 })
      const published = (await storedVersions(request, fn.functionId)).find((entry) => entry.version !== '1.0.0')
      expect(published, 'a new version is stored').toBeTruthy()
      expect(published!.changelog).toBe('Second greeting')
      expect(published!.details ?? '', 'the blank Details is stored blank').toBe('')
    })

    await test.step('after Save and a reload, the next edit-mode publish pre-fills the empty Details of its source version', async () => {
      await saveTest(page)
      await openTest(page, testId)
      const reopened = await openEditModePublish(page)
      await expect(reopened.getByTestId('publish-edit-mode-details-input')).toHaveValue('')
      await expect(reopened.getByTestId('publish-edit-mode-changelog-input')).toHaveValue('')
      await reopened.getByTestId('publish-edit-mode-changelog-input').fill('Third greeting')
      await expect(publishButton(reopened), 'the empty Details never blocks Publish').not.toHaveAttribute('aria-disabled', 'true')
      await reopened.getByRole('button', { name: 'Cancel', exact: true }).click()
      await expect(reopened).toBeHidden()
    })
    await request.delete(`${BACKEND_URL}/tests/${testId}`)
  })
})
