/** V-CTRL-ASSERT-GROUPS-FUNCTIONAL: a group and a row added after a reload stay apart from the saved group (REQ-3.5.1.11). */

import fs from 'fs'
import path from 'path'
import { test, expect, type APIRequestContext, type Locator } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { openBlockSheet, saveBlockSheet, saveTest } from '../../../helpers/workbench'

const ASSERT_ID = '86ab5ef9-d945-4e54-a047-f1ecfa5f6d3a'
// The id a group got from the old per-page counter; Tests saved before carry such ids.
const SAVED_GROUP = 'group-1'

type Item = Record<string, any>

function loadFixture(): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixture-groups.json'), 'utf-8'))
}

/** The group ids the sheet draws, in order, read from each group's own add button. */
async function groupIds(sheet: Locator): Promise<string[]> {
  const testIds = await sheet
    .locator('[data-testid^="assert-group-add-assertion-"]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-testid') ?? ''))
  return testIds.map((testId) => testId.replace('assert-group-add-assertion-', ''))
}

async function storedAssertions(request: APIRequestContext, testId: string): Promise<Item[]> {
  const resp = await request.get(`${BACKEND_URL}/tests/${testId}`)
  expect(resp.ok(), `GET /tests/${testId} failed: ${resp.status()}`).toBeTruthy()
  const body = await resp.json()
  const nodes = ((body.data ?? body).workflow?.nodes ?? []) as Item[]
  const assertBlock = nodes.find((node) => node.id === ASSERT_ID)
  expect(assertBlock, 'the stored Test holds the Assert').toBeTruthy()
  return assertBlock!.data.config.values.assertions as Item[]
}

test.describe('V-CTRL-ASSERT-GROUPS-FUNCTIONAL: new groups after a reload', () => {
  test('a new group and its row stay apart from the saved group; deleting the new group keeps the saved one', async ({
    page,
    request,
  }) => {
    const testId = await importValidateAndNavigate(page, loadFixture(), { rejectRepairs: true })
    try {
      const sheet = await openBlockSheet(page, ASSERT_ID)

      await test.step('the reloaded sheet draws the saved group with its one row', async () => {
        expect(await groupIds(sheet)).toEqual([SAVED_GROUP])
        await expect(sheet.locator(`[data-testid="assert-group-${SAVED_GROUP}"] [data-testid^="assert-row-"]`)).toHaveCount(1)
      })

      let added = ''
      await test.step('Add Group makes a group whose id no saved group has', async () => {
        await sheet.getByTestId('assert-add-group').click()
        await expect.poll(async () => (await groupIds(sheet)).length).toBe(2)
        const ids = await groupIds(sheet)
        expect(new Set(ids).size, `the two groups carry two ids: ${JSON.stringify(ids)}`).toBe(2)
        added = ids.find((id) => id !== SAVED_GROUP) ?? ''
        expect(added, 'the new group is not the saved one').not.toBe('')
      })

      await test.step('a row added to the new group lands only there', async () => {
        await sheet.getByTestId(`assert-group-add-assertion-${added}`).click()
        await sheet.getByTestId(`assert-group-add-literal-${added}`).click()
        await expect(sheet.locator(`[data-testid="assert-group-${added}"] [data-testid^="assert-row-"]`)).toHaveCount(1)
        await expect(sheet.locator(`[data-testid="assert-group-${SAVED_GROUP}"] [data-testid^="assert-row-"]`)).toHaveCount(1)
      })

      await test.step('deleting the new group keeps the saved group and its row', async () => {
        await sheet.getByTestId(`assert-group-delete-${added}`).click()
        await expect.poll(async () => groupIds(sheet)).toEqual([SAVED_GROUP])
        await expect(sheet.locator(`[data-testid="assert-group-${SAVED_GROUP}"] [data-testid^="assert-row-"]`)).toHaveCount(1)
      })

      await test.step('saved and read back, the Assert holds the saved group as it was', async () => {
        const before = await storedAssertions(request, testId)
        await sheet.getByTestId('element-description-input').fill('Groups kept')
        await saveBlockSheet(sheet)
        await saveTest(page)
        const after = await storedAssertions(request, testId)
        expect(after).toEqual(before)
      })
    } finally {
      await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
      await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
    }
  })
})
