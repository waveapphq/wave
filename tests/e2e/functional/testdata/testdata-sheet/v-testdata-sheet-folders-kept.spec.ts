/** V-TESTDATA-SHEET-FOLDERS-KEPT: an opened or closed Test Data folder comes back in the tab, the same in the sheet and the File picker, for its own Test (REQ-5.2.1.50, TDATA-3, TDATA-9, SHELL-9). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { leaveWorkbenchAndReturn, reloadWorkbench } from '../../../helpers/layout-kept'
import { createTestDataFolder, uploadTestData } from '../../../helpers/testdata'
import { openBlockSheet } from '../../../helpers/workbench'
import { openPicker } from '../../../integration/block-settings/file-picker/picker'
import { createOwnTest, deleteOwnTest, loadFixture, openSheet, openWorkbench } from './helpers'

const FILE_BLOCK = 'fileio-read-testdata'
const testIds: string[] = []

/** A Test with two folders, one file in each, and a File I/O Block that reads one. */
async function seedTest(page: Page): Promise<string> {
  const own = await createOwnTest(page, loadFixture('resolve.fixture.json'))
  testIds.push(own.id)
  for (const folder of ['fixtures', 'exports']) {
    await createTestDataFolder(page.request, own.id, folder)
    await uploadTestData(page.request, own.id, folder, folder === 'fixtures' ? 'payload.txt' : 'result.txt', folder)
  }
  return own.id
}

test.afterEach(async ({ request }) => {
  for (const id of testIds.splice(0)) await deleteOwnTest(request, id)
})

/** In a sheet or a picker: `fixtures` is closed or open, `exports` is open. */
async function expectFolders(tree: Locator, fixtures: 'open' | 'closed', what: string): Promise<void> {
  const word = fixtures === 'open' ? 'Collapse' : 'Expand'
  await expect(tree.getByRole('button', { name: `${word} fixtures`, exact: true }), `${what}: fixtures is ${fixtures}`).toBeVisible()
  await expect(tree.locator('[data-path="fixtures/payload.txt"]'), `${what}: its file`).toHaveCount(fixtures === 'open' ? 1 : 0)
  await expect(tree.getByRole('button', { name: 'Collapse exports', exact: true }), `${what}: exports stays open`).toBeVisible()
}

async function closeSheet(sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: 'Close', exact: true }).first().click()
  await expect(sheet).toBeHidden()
}

/** Open the File picker of the File I/O Block, hand it to `work`, and leave with Cancel. */
async function withPicker(page: Page, work: (picker: Locator) => Promise<void>): Promise<void> {
  const block = await openBlockSheet(page, FILE_BLOCK)
  const picker = await openPicker(page, block, 'path', 'file')
  await work(picker.sheet)
  await picker.cancel.click()
  await expect(picker.sheet).toBeHidden()
  await block.getByRole('button', { name: 'Cancel', exact: true }).last().click()
  await expect(block).toHaveCount(0)
}

test.describe('V-TESTDATA-SHEET-FOLDERS-KEPT: Test Data folders come back as they were left', () => {
  test('a folder closed in the sheet is closed in the File picker, and the other way round, after a leave and a reload too', async ({ page }) => {
    await openWorkbench(page, await seedTest(page))
    const sheet = await openSheet(page)
    await expectFolders(sheet, 'open', 'the first opening')
    await sheet.getByRole('button', { name: 'Collapse fixtures', exact: true }).click()
    await closeSheet(sheet)

    await expectFolders(await openSheet(page), 'closed', 'the sheet opened again')
    await closeSheet(sheet)
    await withPicker(page, (picker) => expectFolders(picker, 'closed', 'the File picker'))

    await leaveWorkbenchAndReturn(page)
    await expectFolders(await openSheet(page), 'closed', 'the sheet after leaving')
    await closeSheet(sheet)
    await reloadWorkbench(page)
    await expectFolders(await openSheet(page), 'closed', 'the sheet after a reload')
    await closeSheet(sheet)

    await withPicker(page, async (picker) => {
      await expectFolders(picker, 'closed', 'the File picker after a reload')
      await picker.getByRole('button', { name: 'Expand fixtures', exact: true }).click()
    })
    await expectFolders(await openSheet(page), 'open', 'the sheet after the picker opened the folder')
  })

  test("another Test's folder of the same name keeps its own state", async ({ page }) => {
    const first = await seedTest(page)
    const second = await seedTest(page)
    await openWorkbench(page, first)
    let sheet = await openSheet(page)
    await sheet.getByRole('button', { name: 'Collapse fixtures', exact: true }).click()
    await closeSheet(sheet)
    sheet = await openSheet(page)
    await expectFolders(sheet, 'closed', 'the first Test')

    await openWorkbench(page, second)
    await expectFolders(await openSheet(page), 'open', 'the other Test')
    await openWorkbench(page, first)
    await expectFolders(await openSheet(page), 'closed', 'the first Test again')
  })
})
