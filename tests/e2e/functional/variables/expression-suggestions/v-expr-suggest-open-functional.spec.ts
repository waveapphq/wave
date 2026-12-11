/** V-EXPR-SUGGEST-OPEN: when the expression suggestion list opens while typing (REQ-3.1.3.13). */

import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { openTest } from '../../../helpers/fn-seed'
import { storedTest } from '../../../helpers/fn-block'
import { cancelWindow, openEditWindow, valueEditor, windowSaveButton } from '../../../helpers/variable-create'
import { openBlockSheet, saveTest } from '../../../helpers/workbench'
import {
  LOG_ID,
  closeList,
  deleteSeeded,
  expectList,
  expectNoList,
  listLabels,
  messageEditor,
  retype,
  seedFixture,
  typeKeys,
} from './suggest-helpers'

/** What is typed into the emptied field and leaves no list once typed. */
const NO_LIST_CASES: ReadonlyArray<[string, string]> = [
  ['after a space', 'name '],
  ['after a closing quote', 'name + "a"'],
  ['after a closing quote and a space', 'name + "a" '],
  ['after a digit', 'count + 1'],
  ['after an operator', 'count +'],
  ['after an operator and a space', 'count + '],
  ['inside a string', '"na'],
]

/** Ctrl+Space opens the list wherever the cursor stands. */
async function expectCtrlSpaceList(page: Page, what: string): Promise<void> {
  await page.keyboard.press('Control+Space')
  await expectList(page, `Ctrl+Space ${what}`)
  await closeList(page)
}

/** Cancel the Block window and close it without its typed change. */
async function discardBlockSheet(page: Page, sheet: Locator): Promise<void> {
  await sheet.getByRole('button', { name: 'Cancel', exact: true }).last().click()
  const question = page.locator('[data-testid="unsaved-changes-dialog"]')
  await expect(async () => {
    if (await question.isVisible()) await question.locator('[data-testid="unsaved-close"]').click()
    await expect(sheet).toHaveCount(0, { timeout: 1_000 })
  }).toPass({ timeout: 15_000 })
}

async function expectRuleOn(page: Page, editor: Locator): Promise<void> {
  for (const [what, text] of NO_LIST_CASES) {
    await test.step(`no list ${what}: ${text}`, async () => {
      await retype(page, editor, text)
      await expectNoList(page, `${what} (${text})`)
      await expectCtrlSpaceList(page, what)
    })
  }

  await test.step('a name being typed opens the list, and it offers that name', async () => {
    await retype(page, editor, 'na')
    await expectList(page, 'a name being typed')
    expect(await listLabels(page)).toContain('name')
    await closeList(page)
  })

  await test.step('a dot opens the list', async () => {
    await retype(page, editor, 'name.')
    await expectList(page, 'after a dot')
    await closeList(page)
  })

  await test.step('the list closes once the name is followed by a space', async () => {
    await retype(page, editor, 'cou')
    await expectList(page, 'a name being typed')
    await typeKeys(page, 'nt ')
    await expectNoList(page, 'the name ended by a space')
  })
}

test.describe('V-EXPR-SUGGEST-OPEN: the list opens on a name or a dot, and on Ctrl+Space anywhere', () => {
  let readOnlyTestId = ''

  test.beforeAll(async ({ request }) => {
    readOnlyTestId = await seedFixture(request, 'open-rule')
  })

  test.afterAll(async ({ request }) => {
    if (readOnlyTestId) await deleteSeeded(request, readOnlyTestId)
  })

  test('a Block window expression field', async ({ page }) => {
    await openTest(page, readOnlyTestId)
    const sheet = await openBlockSheet(page, LOG_ID)
    await expect(messageEditor(sheet), 'the message is an expression').toHaveText('name')
    await expectRuleOn(page, messageEditor(sheet))
    await closeList(page)
    await discardBlockSheet(page, sheet)
  })

  test('a Template body inside {{ }}', async ({ page }) => {
    await openTest(page, readOnlyTestId)
    const win = await openEditWindow(page, 'banner')
    const editor = valueEditor(page, win)
    await expect(editor).toHaveText('Hi {{ name }}')

    await test.step('outside {{ }} no list opens', async () => {
      await retype(page, editor, 'Hi na')
      await expectNoList(page, 'plain template text')
    })

    await test.step('inside {{ }}: no list after a space or a closing quote, a list on a name', async () => {
      await retype(page, editor, 'Hi {{ count ')
      await expectNoList(page, 'inside {{ }} after a space')
      await typeKeys(page, '+ "a"')
      await expectNoList(page, 'inside {{ }} after a closing quote')
      await expectCtrlSpaceList(page, 'inside {{ }} after a closing quote')
      await typeKeys(page, ' + na')
      await expectList(page, 'inside {{ }} a name being typed')
      expect(await listLabels(page)).toContain('name')
      await closeList(page)
    })

    await cancelWindow(page, win, 'Close')
  })

  test('the Edit variable window: no list after a closing quote and a space, and Save clicks without Escape', async ({
    page,
    request,
  }) => {
    const testId = await seedFixture(request, 'inspect-save')
    try {
      await openTest(page, testId)
      const win = await openEditWindow(page, 'greeting')
      const editor = valueEditor(page, win)
      await expect(editor).toHaveText('name + "!"')

      await editor.click()
      await page.keyboard.press('End')
      await typeKeys(page, ' + "a" ')
      await expectNoList(page, 'the Edit window after a closing quote and a space')

      await test.step('Save is clicked straight away and the window closes', async () => {
        await windowSaveButton(win).click({ timeout: 5_000 })
        await expect(win, 'the window closes once its Save is written').toBeHidden({ timeout: 15_000 })
      })

      await test.step('the saved Test holds the typed expression', async () => {
        await saveTest(page)
        const variables = (await storedTest(request, testId)).variables as Record<string, { value: unknown }>
        expect(String(variables.greeting.value).trimEnd()).toBe('name + "!" + "a"')
      })
    } finally {
      await deleteSeeded(request, testId)
    }
  })
})
