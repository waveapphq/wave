/** V-PLUGIN-PYTHON-RENAME: F2 rename in the Python script body (PYRUN-19, PYRUN-20, REQ-3.4.1.2). */

import fs from 'fs'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { importValidateAndNavigate } from '../../../helpers/fixture-import'
import { openStringParamSheet } from '../../../helpers/param-config'
import {
  deleteTest,
  openConfig,
  persistedNodes,
  saveConfig,
  saveWorkbench,
} from '../../../integration/block-settings/file-picker/picker'

const NODE = 'py-rename'
const RENAME_HINT = 'Rename symbol · Enter to apply · Esc to cancel'
const BAD_NAME_MESSAGE = "Invalid variable name: '1bad'"
const NON_ASCII_NAME = 'café'
const NON_ASCII_MESSAGE = "Invalid variable name: 'café'"

const ORIGINAL_SCRIPT =
  "GREETING = 'hello'\nbase = 2\ndoubled = base * 2\npy_export = GREETING + str(doubled)\n"
const LOCAL_RENAMED =
  "GREETING = 'hello'\nbase = 2\ntrebled = base * 2\npy_export = GREETING + str(trebled)\n"
const EXPORT_RENAMED =
  "GREETING = 'hello'\nbase = 2\ndoubled = base * 2\npy_result = GREETING + str(doubled)\n"
const INPUT_RENAMED =
  "SALUTATION = 'hello'\nbase = 2\ndoubled = base * 2\npy_export = SALUTATION + str(doubled)\n"
const LOCAL_ACCENTED =
  "GREETING = 'hello'\nbase = 2\ndoublé = base * 2\npy_export = GREETING + str(doublé)\n"

/** The attributes, with their values, that keep spellcheck, password managers and translation off the rename box; data-1p-ignore needs no value. */
const RENAME_BOX_ATTRIBUTES: ReadonlyArray<[string, string]> = [
  ['spellcheck', 'false'],
  ['autocomplete', 'off'],
  ['autocapitalize', 'off'],
  ['autocorrect', 'off'],
  ['translate', 'no'],
  ['data-lpignore', 'true'],
]

/** 1-based line, 0-based column of the symbol each step renames. */
const AT_LOCAL = { line: 3, column: 3 }
const AT_EXPORT = { line: 4, column: 3 }
const AT_INPUT = { line: 1, column: 3 }

const createdTests: string[] = []

function loadFixture(): Record<string, unknown> {
  return JSON.parse(
    fs.readFileSync(path.resolve(__dirname, 'fixture-rename.json'), 'utf-8'),
  ) as Record<string, unknown>
}

/** Import the fixture, open the canvas, open the block config and its Script sheet. */
async function openScriptSheet(
  page: Page,
): Promise<{ testId: string; dialog: Locator; sheet: Locator }> {
  const testId = await importValidateAndNavigate(page, loadFixture())
  createdTests.push(testId)
  const dialog = await openConfig(page, NODE)
  const sheet = await openStringParamSheet(dialog, page, 'script')
  await expect(sheet.locator('.cm-content')).toBeVisible()
  return { testId, dialog, sheet }
}

/** The editor's text, line by line. Every line of these fixtures is rendered. */
async function editorText(sheet: Locator): Promise<string> {
  return sheet
    .locator('.cm-content')
    .first()
    .evaluate((el) =>
      Array.from(el.querySelectorAll('.cm-line'))
        .map((line) => line.textContent ?? '')
        .join('\n'),
    )
}

/** Put the cursor at a 1-based line and 0-based column with keys alone. */
async function placeCursor(
  page: Page,
  sheet: Locator,
  at: { line: number; column: number },
): Promise<void> {
  await sheet.locator('.cm-content').first().click()
  await page.keyboard.press('Control+Home')
  for (let i = 1; i < at.line; i++) await page.keyboard.press('ArrowDown')
  for (let i = 0; i < at.column; i++) await page.keyboard.press('ArrowRight')
}

function renameBox(page: Page): Locator {
  return page.getByTestId('python-rename-box')
}

/** F2 at `at`, and the open box. */
async function openRename(
  page: Page,
  sheet: Locator,
  at: { line: number; column: number },
): Promise<Locator> {
  await placeCursor(page, sheet, at)
  await page.keyboard.press('F2')
  const box = renameBox(page)
  await expect(box).toBeVisible()
  return box
}

/** Type the new name and apply it. */
async function applyRename(page: Page, newName: string): Promise<void> {
  const input = renameBox(page).getByTestId('python-rename-input')
  // The box opens with the old name selected, so the new one is typed over it.
  await input.press('Control+a')
  await input.pressSequentially(newName)
  await expect(input).toHaveValue(newName)
  await input.press('Enter')
}

async function saveAndCloseSheet(sheet: Locator): Promise<void> {
  const save = sheet.getByTestId('value-editor-save-button')
  await expect(save).toBeEnabled()
  await save.click()
  await expect(save).toBeDisabled()
  await sheet.getByTestId('value-editor-cancel-button').click()
  await expect(sheet).toBeHidden()
}

/** Apply the config, persist the workbench, and read the block back from the server. */
async function persistAndRead(
  page: Page,
  dialog: Locator,
  testId: string,
): Promise<Record<string, any>> {
  await saveConfig(dialog)
  await saveWorkbench(page)
  return (await persistedNodes(page.request, testId))[NODE].config
}

type CheckIssue = { line: number; column: number; message: string }

const LATE_ISSUE: CheckIssue = { line: 2, column: 0, message: 'unexpected indent' }
const LATE_ISSUE_TEXT = 'Line 2: unexpected indent'
const SAVED_EDIT = '# x'

/** Hold the first script check until release; the answer is the server's, plus `added`. */
async function holdScriptCheck(
  page: Page,
  added: CheckIssue[],
): Promise<{ arrived: Promise<void>; release: () => Promise<void> }> {
  let arrive: () => void = () => {}
  const arrived = new Promise<void>((done) => {
    arrive = done
  })
  let go: () => void = () => {}
  const gate = new Promise<void>((done) => {
    go = done
  })
  let held = false
  await page.route('**/python-tools/check', async (route) => {
    if (held) {
      await route.continue()
      return
    }
    held = true
    arrive()
    await gate
    const response = await route.fetch()
    const body = (await response.json()) as { data: { issues: CheckIssue[] } }
    body.data.issues.push(...added)
    await route.fulfill({ response, json: body })
  })
  return {
    arrived,
    release: async () => {
      const answered = page.waitForResponse('**/python-tools/check')
      go()
      await answered
    },
  }
}

test.describe('V-PLUGIN-PYTHON-RENAME: F2 rename (PYRUN-19)', () => {
  test.afterAll(async ({ request }) => {
    while (createdTests.length > 0) await deleteTest(request, createdTests.pop() as string)
  })

  test('PYRUN-19: the box is anchored and pre-filled, Esc and a bad name change nothing, Enter is one undo step', async ({
    page,
  }) => {
    const { sheet } = await openScriptSheet(page)

    await test.step('F2 opens the box under the symbol, pre-filled, with every occurrence marked', async () => {
      const box = await openRename(page, sheet, AT_LOCAL)
      const input = box.getByTestId('python-rename-input')
      await expect(input).toHaveValue('doubled')
      await expect(input).toBeFocused()
      await expect(input).toHaveAttribute('aria-label', 'New name')
      await expect(box.getByTestId('python-rename-hint')).toHaveText(RENAME_HINT)

      const occurrences = sheet.locator('.cm-python-rename-occurrence')
      await expect(occurrences, 'both `doubled` occurrences are marked').toHaveCount(2)

      // The box is positioned after CodeMirror's next measure pass, so both reads retry.
      type Rect = { x: number; y: number; width: number; height: number }
      let symbol: Rect | null = null
      let anchored: Rect | null = null
      await expect(async () => {
        symbol = await occurrences.first().boundingBox()
        anchored = await box.boundingBox()
        expect(symbol, 'the marked symbol has a box').not.toBeNull()
        expect(anchored, 'the rename box has a box').not.toBeNull()
      }).toPass({ timeout: 10_000 })
      expect(
        anchored!.y,
        `the box sits under the symbol: box ${JSON.stringify(anchored)} vs symbol ${JSON.stringify(symbol)}`,
      ).toBeGreaterThanOrEqual(symbol!.y)
      expect(anchored!.y - (symbol!.y + symbol!.height)).toBeLessThanOrEqual(60)
      expect(
        Math.abs(anchored!.x - symbol!.x),
        `the box is anchored at the symbol horizontally: box ${JSON.stringify(anchored)} vs symbol ${JSON.stringify(symbol)}`,
      ).toBeLessThanOrEqual(160)
    })

    await test.step('Esc closes the box and changes nothing', async () => {
      await renameBox(page).getByTestId('python-rename-input').press('Escape')
      await expect(renameBox(page)).toBeHidden()
      await expect(sheet, 'Esc inside the box does not reach the sheet behind it').toBeVisible()
      expect(await editorText(sheet)).toBe(ORIGINAL_SCRIPT)
      await expect(
        sheet.getByTestId('value-editor-save-button'),
        'nothing changed, so Save stays disabled',
      ).toBeDisabled()
    })

    await test.step("an invalid name shows the server's message inline and changes nothing", async () => {
      await openRename(page, sheet, AT_LOCAL)
      await applyRename(page, '1bad')
      const error = renameBox(page).getByTestId('python-rename-error')
      await expect(error).toHaveText(BAD_NAME_MESSAGE, { timeout: 20_000 })
      await expect(error).toHaveAttribute('role', 'alert')
      await expect(renameBox(page), 'the box stays open on a refusal').toBeVisible()
      expect(await editorText(sheet)).toBe(ORIGINAL_SCRIPT)
      await expect(sheet.getByTestId('value-editor-save-button')).toBeDisabled()

      await renameBox(page).getByTestId('python-rename-input').press('Escape')
      await expect(renameBox(page)).toBeHidden()
    })

    await test.step('Enter applies every edit as one transaction that one Ctrl+Z undoes', async () => {
      await openRename(page, sheet, AT_LOCAL)
      await applyRename(page, 'trebled')
      await expect(renameBox(page)).toBeHidden({ timeout: 60_000 })
      await expect(async () => {
        expect(await editorText(sheet)).toBe(LOCAL_RENAMED)
      }).toPass({ timeout: 60_000 })

      await sheet.locator('.cm-content').first().focus()
      await page.keyboard.press('Control+z')
      await expect(async () => {
        expect(await editorText(sheet), 'one undo puts both occurrences back').toBe(ORIGINAL_SCRIPT)
      }).toPass({ timeout: 10_000 })
    })
  })

  test('PYRUN-19: renaming a local rewrites the script only', async ({ page }) => {
    const { testId, dialog, sheet } = await openScriptSheet(page)

    await openRename(page, sheet, AT_LOCAL)
    await applyRename(page, 'trebled')
    await expect(renameBox(page)).toBeHidden({ timeout: 60_000 })
    await expect(async () => {
      expect(await editorText(sheet)).toBe(LOCAL_RENAMED)
    }).toPass({ timeout: 60_000 })

    await test.step('the Variable Exports row name is untouched', async () => {
      await expect(dialog.getByTestId('output-list-name-0')).toHaveValue('py_export')
    })

    await saveAndCloseSheet(sheet)
    const config = await persistAndRead(page, dialog, testId)

    await test.step('the saved script carries the new local name and nothing else moved', async () => {
      expect(config.values.script).toBe(LOCAL_RENAMED)
      expect(Object.keys(config.values.input_vars)).toEqual(['GREETING'])
      expect(config.values.script_variables).toEqual(['py_export'])
      expect(config.outputBindings).toEqual({ py_export: 'export_target' })
    })
  })

  test('PYRUN-19: renaming a Variable Exports row name follows into the saved Test', async ({
    page,
  }) => {
    const { testId, dialog, sheet } = await openScriptSheet(page)

    await openRename(page, sheet, AT_EXPORT)
    await expect(
      sheet.locator('.cm-python-rename-occurrence'),
      'the export name is written once',
    ).toHaveCount(1)
    await applyRename(page, 'py_result')
    await expect(renameBox(page)).toBeHidden({ timeout: 60_000 })
    await expect(async () => {
      expect(await editorText(sheet)).toBe(EXPORT_RENAMED)
    }).toPass({ timeout: 60_000 })

    await test.step('the Variable Exports row takes the new name straight away', async () => {
      await expect(dialog.getByTestId('output-list-name-0')).toHaveValue('py_result')
    })

    await saveAndCloseSheet(sheet)
    const config = await persistAndRead(page, dialog, testId)

    await test.step('the saved Test carries the new name and the old one is gone', async () => {
      expect(config.values.script).toBe(EXPORT_RENAMED)
      expect(config.values.script_variables).toEqual(['py_result'])
      expect(config.outputBindings).toEqual({ py_result: 'export_target' })
      expect(config.values.script).not.toContain('py_export')
      expect(JSON.stringify(config.values.script_variables)).not.toContain('py_export')
      expect(Object.keys(config.outputBindings)).not.toContain('py_export')
    })
  })

  test('PYRUN-19: renaming an Input Variable key follows into the saved Test', async ({ page }) => {
    const { testId, dialog, sheet } = await openScriptSheet(page)

    await openRename(page, sheet, AT_INPUT)
    await expect(
      sheet.locator('.cm-python-rename-occurrence'),
      'both `GREETING` occurrences are marked',
    ).toHaveCount(2)
    await applyRename(page, 'SALUTATION')
    await expect(renameBox(page)).toBeHidden({ timeout: 60_000 })
    await expect(async () => {
      expect(await editorText(sheet)).toBe(INPUT_RENAMED)
    }).toPass({ timeout: 60_000 })

    await saveAndCloseSheet(sheet)
    const config = await persistAndRead(page, dialog, testId)

    await test.step('the saved Test carries the new Input Variable key', async () => {
      expect(config.values.script).toBe(INPUT_RENAMED)
      expect(Object.keys(config.values.input_vars)).toEqual(['SALUTATION'])
      expect(config.values.input_vars.SALUTATION).toBe('hello')
      expect(config.values.script_variables).toEqual(['py_export'])
    })
  })

  for (const when of ['first', 'between'] as const) {
    for (const withIssue of [false, true]) {
      const moment = when === 'first' ? 'before the first letter' : 'between letters'
      const answer = withIssue ? 'with an issue' : 'with no issue'
      test(`PYRUN-19: a late script check answered ${moment} ${answer} keeps every typed letter`, async ({
        page,
      }) => {
        const { testId, dialog, sheet } = await openScriptSheet(page)
        expect(await editorText(sheet)).toBe(ORIGINAL_SCRIPT)
        const check = await holdScriptCheck(page, withIssue ? [LATE_ISSUE] : [])

        await test.step('a Save sends the script check, which is held', async () => {
          await sheet.locator('.cm-content').first().click()
          await page.keyboard.press('Control+End')
          await page.keyboard.type(SAVED_EDIT)
          await expect(async () => {
            expect(await editorText(sheet)).toBe(ORIGINAL_SCRIPT + SAVED_EDIT)
          }).toPass({ timeout: 10_000 })
          await sheet.getByTestId('value-editor-save-button').click()
          await check.arrived
        })

        const box = await openRename(page, sheet, AT_LOCAL)
        const input = box.getByTestId('python-rename-input')
        await expect(input).toHaveValue('doubled')
        const opened = await input.elementHandle()

        const report = async (): Promise<void> => {
          await check.release()
          await expect(sheet.getByTestId('value-editor-validation')).toHaveCount(withIssue ? 1 : 0)
          await expect(sheet.getByTestId('value-editor-validation').filter({ hasText: LATE_ISSUE_TEXT })).toHaveCount(
            withIssue ? 1 : 0,
          )
        }

        const newName = 'trebled'
        if (when === 'first') await report()
        for (let n = 0; n < newName.length; n++) {
          if (when === 'between' && n === 4) await report()
          await input.press(newName[n])
          await expect(input).toHaveValue(newName.slice(0, n + 1))
          await expect(input).toBeFocused()
        }

        await test.step('the box is the one F2 opened and the script is untouched', async () => {
          expect(
            await page.evaluate(
              (el) => el === document.querySelector('[data-testid="python-rename-input"]'),
              opened,
            ),
          ).toBe(true)
          expect(await editorText(sheet)).toBe(ORIGINAL_SCRIPT + SAVED_EDIT)
        })

        await test.step('Enter renames every place, and the saved Test carries it', async () => {
          await input.press('Enter')
          await expect(renameBox(page)).toBeHidden({ timeout: 60_000 })
          await expect(async () => {
            expect(await editorText(sheet)).toBe(LOCAL_RENAMED + SAVED_EDIT)
          }).toPass({ timeout: 60_000 })
          await saveAndCloseSheet(sheet)
          const config = await persistAndRead(page, dialog, testId)
          expect(config.values.script).toBe(LOCAL_RENAMED + SAVED_EDIT)
        })
      })
    }
  }

  test('REQ-3.4.1.2: F2 refuses a non-ASCII name for an Input Variable and a Variable Export, and a local still takes one', async ({
    page,
  }) => {
    const { testId, dialog, sheet } = await openScriptSheet(page)

    for (const [what, at] of [
      ['the Input Variable GREETING', AT_INPUT],
      ['the Variable Export py_export', AT_EXPORT],
    ] as const) {
      await test.step(`${what}: café is refused in the box and nothing changes`, async () => {
        await openRename(page, sheet, at)
        await applyRename(page, NON_ASCII_NAME)
        const error = renameBox(page).getByTestId('python-rename-error')
        await expect(error).toHaveText(NON_ASCII_MESSAGE, { timeout: 20_000 })
        await expect(error).toHaveAttribute('role', 'alert')
        await expect(renameBox(page), 'the box stays open on a refusal').toBeVisible()
        await expect(renameBox(page).getByTestId('python-rename-input')).toHaveValue(NON_ASCII_NAME)
        expect(await editorText(sheet)).toBe(ORIGINAL_SCRIPT)
        await expect(dialog.getByTestId('output-list-name-0')).toHaveValue('py_export')
        await expect(sheet.getByTestId('value-editor-save-button')).toBeDisabled()
        await renameBox(page).getByTestId('python-rename-input').press('Escape')
        await expect(renameBox(page)).toBeHidden()
      })
    }

    await test.step('a local takes an accented name, and the saved Test carries it', async () => {
      await openRename(page, sheet, AT_LOCAL)
      await applyRename(page, 'doublé')
      await expect(renameBox(page)).toBeHidden({ timeout: 60_000 })
      await expect(async () => {
        expect(await editorText(sheet)).toBe(LOCAL_ACCENTED)
      }).toPass({ timeout: 60_000 })
      await saveAndCloseSheet(sheet)
      const config = await persistAndRead(page, dialog, testId)
      expect(config.values.script).toBe(LOCAL_ACCENTED)
      expect(Object.keys(config.values.input_vars)).toEqual(['GREETING'])
      expect(config.values.script_variables).toEqual(['py_export'])
    })
  })

  test('REQ-3.4.1.2: the rename box is kept from spellcheck, password managers and translation', async ({ page }) => {
    const { sheet } = await openScriptSheet(page)
    const box = await openRename(page, sheet, AT_LOCAL)
    const input = box.getByTestId('python-rename-input')
    await expect(input).toHaveValue('doubled')
    for (const [name, value] of RENAME_BOX_ATTRIBUTES) {
      await expect(input, `the rename box carries ${name}="${value}"`).toHaveAttribute(name, value)
    }
    await expect(input, 'the rename box carries data-1p-ignore').toHaveAttribute('data-1p-ignore')
    expect(await input.evaluate((element) => (element as HTMLInputElement).spellcheck), 'spellcheck is off').toBe(false)
    await input.press('Escape')
    await expect(renameBox(page)).toBeHidden()
  })
})
