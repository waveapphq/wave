// V-FN-PUBLISH-REQUIRED-FIELDS: first publish pre-fills Changelog, Details starts empty and optional (FN-LC-3).

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Page } from '../../helpers/playwright-fixtures'
import { clickNodeKebabItem, waitForCanvasLoad } from '../../helpers/canvas'
import { BACKEND_URL } from '../../helpers/config'

const FN_NODE_ID = 'fn-pub-required-fields-1'

async function seedTest(request: APIRequestContext): Promise<string> {
  const resp = await request.post(`${BACKEND_URL}/tests`, {
    data: {
      name: `V-FN-PUBLISH-REQUIRED-FIELDS ${Date.now()}-${randomUUID().slice(0, 4)}`,
      version: '1.0.0',
      description: 'Local Function for publish-required-fields coverage',
      workflow: {
        nodes: [
          {
            id: FN_NODE_ID,
            type: 'workflowNode',
            position: { x: 300, y: 200 },
            data: {
              label: 'Function',
              elementType: 'function',
              nodeType: 'function',
              functionLifecycle: 'local',
              category: 'function',
              version: '1.0.0',
              hasNewerVersion: false,
              expressionFields: [],
              templateFields: [],
              config: { values: {}, outputBindings: {}, profileBindings: [] },
              localDefinition: {
                name: 'Function',
                description: '',
                inputs: [],
                outputs: [],
                variables: [],
                workflow: { nodes: [], edges: [] },
              },
            },
          },
        ],
        edges: [{ id: 'e-start-fn', source: 'start-node', target: FN_NODE_ID }],
      },
      variables: {},
      metadata: {},
    },
  })
  return (await resp.json()).data.id
}

async function openTest(page: Page, testId: string) {
  await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => {})
  await page.goto(`/workbench?editTest=${testId}`)
  await page.evaluate(() => localStorage.clear())
  await page.goto(`/workbench?editTest=${testId}`)
  await waitForCanvasLoad(page)
}

test.describe('V-FN-PUBLISH-REQUIRED-FIELDS (visual)', () => {
  test('Changelog pre-filled, Details empty and optional; Publish enabled by default', async ({
    page,
    request,
  }) => {
    const testId = await seedTest(request)
    await openTest(page, testId)

    await clickNodeKebabItem(page, FN_NODE_ID, /Publish/i)
    const dialog = page.locator('[role="dialog"]', { hasText: /Publish/i })
    await expect(dialog).toBeVisible({ timeout: 10_000 })

    const dialogText = (await dialog.textContent()) ?? ''

    // Changelog default text contains "Initial release - YYYY-MM-DD".
    expect(
      /Initial release - \d{4}-\d{2}-\d{2}/.test(dialogText),
      `Changelog must pre-fill with "Initial release - YYYY-MM-DD"; got "${dialogText.slice(0, 800)}"`,
    ).toBe(true)
    const details = dialog.getByRole('textbox', { name: 'Details', exact: true })
    await expect(details, 'Details starts empty').toHaveValue('')
    await expect(details, 'Details has no required state').not.toHaveAttribute('required', '')

    // Publish button enabled on fresh open.
    const publishBtn = dialog.getByRole('button', { name: /^Publish$/ })
    await expect(publishBtn, 'Publish is enabled on a fresh open').toBeEnabled()

    // Clear Changelog -> Publish disabled.
    await dialog.locator('#publish-changelog').fill('')
    await expect(publishBtn, 'clearing Changelog disables Publish').toBeDisabled()
  })
})
