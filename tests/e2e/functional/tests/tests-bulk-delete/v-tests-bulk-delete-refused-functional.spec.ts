/** V-TESTS-BULK-DELETE-REFUSED: a refused bulk delete keeps the open Test and its edits and names the running Test (REQ-5.2.1.35). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { dragPaletteItemToCanvas } from '../../../helpers/canvas'
import { BACKEND_URL, ensureEnvironment } from '../../../helpers/config'
import { delayNode, openTest, startEdge } from '../../../helpers/fn-seed'
import { resolveEnvironmentId } from '../../../helpers/k8s-run'
import { cleanUpListSeeds, newListSeeds, seedListTest, seedToken } from '../../../helpers/list-seed'
import { saveBtn } from '../../../helpers/workbench'

const seeds = newListSeeds()
const RUN_MS = 60_000
const DELAY_ID = 'bulk-delete-delay'
const workflowNodes = (page: Page) => page.locator('[data-testid^="workflow-node-"][data-nodetype]')

let executionId = ''

test.afterEach(async ({ request }) => {
  if (executionId) await request.put(`${BACKEND_URL}/executions/${executionId}/stop`).catch(() => undefined)
  executionId = ''
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await cleanUpListSeeds(request, seeds)
})

/** Select the two named rows in selection mode and confirm Delete. */
async function bulkDelete(page: Page, names: string[]): Promise<void> {
  await page.getByRole('button', { name: /Mass Action/ }).click()
  for (const name of names) {
    await page.getByTestId('test-row').filter({ hasText: name }).first().getByTestId('row-checkbox').click()
  }
  await page.getByTestId('selection-counter').click()
  await page.getByTestId('bulk-action-delete').click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: /^Delete/ }).last().click()
}

test.describe('V-TESTS-BULK-DELETE-REFUSED: a bulk delete with a running Test', () => {
  test('the other Test goes, the running open Test stays with its edits, and the toast names it', async ({
    page,
    request,
  }) => {
    await ensureEnvironment(request)
    const token = seedToken('zz-bulk-del')
    const runningName = `${token} running`
    const otherName = `${token} other`
    const runningResp = await request.post(`${BACKEND_URL}/tests`, {
      data: {
        name: runningName,
        version: '1.0.0',
        description: 'held running by a tracked run',
        workflow: { nodes: [delayNode(DELAY_ID, 'Delay', RUN_MS)], edges: [startEdge(DELAY_ID)] },
        variables: {},
        metadata: {},
      },
    })
    expect(runningResp.ok(), `POST /tests: ${runningResp.status()}`).toBeTruthy()
    const runningId = ((await runningResp.json()).data ?? {}).id as string
    seeds.tests.push(runningId)
    const otherId = await seedListTest(request, seeds, otherName)

    await openTest(page, runningId)
    const box = await page.getByTestId('workflow-canvas').boundingBox()
    await dragPaletteItemToCanvas(page, 'log', { x: box!.width * 0.5, y: box!.height * 0.7 })
    await expect(workflowNodes(page)).toHaveCount(2)
    await expect(saveBtn(page)).toBeEnabled()

    const started = await request.post(`${BACKEND_URL}/executions`, {
      data: { type: 'test', id: runningId, environment_id: await resolveEnvironmentId(request) },
    })
    expect(started.ok(), `POST /executions: ${started.status()}`).toBeTruthy()
    executionId = ((await started.json()).data ?? {}).id as string

    await page.locator('[data-testid="sidebar"] a[href="/tests"]').click()
    await expect(page.getByTestId('tests-page')).toBeVisible()
    await page.locator('[data-testid="search-input"] input').fill(token)
    await expect(page.getByTestId('test-row')).toHaveCount(2)

    await bulkDelete(page, [runningName, otherName])

    const toast = page.locator('[data-toast]').filter({ hasText: 'Delete Failed' })
    await expect(toast).toBeVisible({ timeout: 10_000 })
    await expect(toast).toContainText(`1 of 2 tests were deleted. Test "${runningName}" was not deleted as it is running.`)
    await expect(toast.locator('[data-toast-icon="error"]')).toBeVisible()

    await expect(page.getByTestId('test-row')).toHaveCount(1)
    await expect(page.getByTestId('test-row').first()).toContainText(runningName)
    await expect(page.getByRole('button', { name: /Mass Action/ }), 'selection mode ends').toBeVisible()
    expect((await request.get(`${BACKEND_URL}/tests/${otherId}`)).status()).toBe(404)
    expect((await request.get(`${BACKEND_URL}/tests/${runningId}`)).status()).toBe(200)
    seeds.tests.splice(seeds.tests.indexOf(otherId), 1)

    await page.locator('[data-testid="sidebar"] a[href="/workbench"]').click()
    await expect(page.getByTestId('canvas-breadcrumb')).toContainText(runningName)
    // Save stays off while the open Test runs, and the run's end closes it, so the kept Block is the proof.
    await expect(workflowNodes(page), 'the open Test keeps its unsaved Block').toHaveCount(2)
  })

  test('a bulk delete that takes the open Test resets the canvas', async ({ page, request }) => {
    const token = seedToken('zz-bulk-del-open')
    const openName = `${token} open`
    const otherName = `${token} other`
    const openId = await seedListTest(request, seeds, openName)
    await seedListTest(request, seeds, otherName)

    await openTest(page, openId)
    await expect(workflowNodes(page)).toHaveCount(1)
    await page.locator('[data-testid="sidebar"] a[href="/tests"]').click()
    await expect(page.getByTestId('tests-page')).toBeVisible()
    await page.locator('[data-testid="search-input"] input').fill(token)
    await expect(page.getByTestId('test-row')).toHaveCount(2)

    await bulkDelete(page, [openName, otherName])
    await expect(page.getByTestId('test-row')).toHaveCount(0)
    await expect(page.locator('[data-toast]').filter({ hasText: 'Delete Failed' })).toHaveCount(0)

    await page.locator('[data-testid="sidebar"] a[href="/workbench"]').click()
    await expect(page.getByTestId('canvas-breadcrumb')).toContainText('Draft Workflow')
    await expect(workflowNodes(page)).toHaveCount(0)
  })
})
