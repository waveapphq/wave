/** V-EXEC-BULK-DELETE-QUESTION: Delete over several Executions asks first, in exact words, and only Delete removes them (REQ-5.2.1.40). */

import { test, expect, type APIRequestContext } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { chooseMassAction, rowOf, selectRows, tableRows } from '../../../helpers/list-page'
import { seedFinishedRun } from '../../../helpers/seed-execution'
import { deleteEntities, seedQuickTest, uniqueName } from '../../../helpers/tracked-run'

const TITLE = 'Delete 2 executions?'
const TEXT = 'This permanently removes 2 executions and all of their artifacts and reports. This action cannot be undone.'

let testId = ''
let name = ''
let runs: string[] = []

test.beforeEach(async ({ request }) => {
  name = uniqueName('zz-bulk-delete')
  testId = await seedQuickTest(request, name)
  runs = []
  for (const hours of [4, 2]) {
    const run = await seedFinishedRun(request, { entityType: 'test', entityId: testId, name, startedHoursAgo: hours, endedHoursAgo: hours - 1 })
    runs.push(run.id)
  }
})

test.afterEach(async ({ request }) => {
  for (const id of runs) await request.delete(`${BACKEND_URL}/executions/${id}`).catch(() => undefined)
  await deleteEntities(request, { tests: [testId] })
})

const statusOf = async (request: APIRequestContext, id: string): Promise<number> =>
  (await request.get(`${BACKEND_URL}/executions/${id}`)).status()

test('Cancel deletes nothing, Delete deletes both', async ({ page, request }) => {
  await page.goto(`/executions?search=${encodeURIComponent(name)}`)
  await expect(tableRows(page)).toHaveCount(2, { timeout: 15_000 })
  await selectRows(page, runs)
  const question = page.getByRole('alertdialog', { name: TITLE, exact: true })

  await test.step('the question, answered with Cancel', async () => {
    await chooseMassAction(page, 'Delete')
    await expect(question).toBeVisible()
    await expect(question.getByText(TEXT, { exact: true })).toBeVisible()
    await expect(question.getByRole('button')).toHaveText(['Cancel', 'Delete'])
    for (const id of runs) expect(await statusOf(request, id), 'nothing went before the answer').toBe(200)
    await question.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(question).toHaveCount(0)
    for (const id of runs) {
      expect(await statusOf(request, id)).toBe(200)
      await expect(rowOf(page, id)).toBeVisible()
    }
  })
  await test.step('answered with Delete', async () => {
    await chooseMassAction(page, 'Delete')
    await question.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(question).toHaveCount(0)
    await expect(tableRows(page)).toHaveCount(0)
    for (const id of runs) expect(await statusOf(request, id)).toBe(404)
  })
})
