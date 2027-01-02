/** V-EXPR-TEXT-COLOR: expression plain text in the foreground color, names in their syntax color (REQ-5.2.1.8). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page, type TestInfo } from '../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../helpers/config'
import { resolvedColor } from '../../helpers/config-sheet'
import { createValidTest, logNode, openTest, startEdge, validateTest } from '../../helpers/fn-seed'
import { pageTheme, tokenColorProblem, toggleTheme } from '../../helpers/theme'
import { expressionBox } from '../../helpers/value-field'
import { cancelWindow, openEditWindow, valueField } from '../../helpers/variable-create'
import { openBlockSheet, saveBlockSheet } from '../../helpers/workbench'

type Theme = 'dark' | 'light'

const LOG_ID = 'log-count'
const MESSAGE = 'str(count + 1)'
const EDITED = 'str(count + 1) * 2'
const EXPRESSION_VARIABLE = 'e_next'
const EXPRESSION_VALUE = 'count + 1'

interface Glyph {
  ch: string
  color: string
}

/** Every visible character of a code box with the color it is painted in. */
function glyphColors(content: Locator): Promise<Glyph[]> {
  return content.evaluate((root) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const hex = (css: string): string => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
      return `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`
    }
    const glyphs: { ch: string; color: string }[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const color = hex(getComputedStyle(node.parentElement!).color)
      for (const ch of node.textContent ?? '') if (ch.trim()) glyphs.push({ ch, color })
    }
    return glyphs
  })
}

/** The names of an expression, each with its color, or `mixed` when its letters differ. */
function nameColors(glyphs: Glyph[]): Array<[string, string]> {
  const names: Array<[string, string]> = []
  let word = ''
  let color = ''
  const flush = (): void => {
    if (word) names.push([word, color])
    word = ''
    color = ''
  }
  for (const glyph of glyphs) {
    if (!/\w/.test(glyph.ch) || (/\d/.test(glyph.ch) && !word)) {
      flush()
      continue
    }
    color = word && color !== glyph.color ? 'mixed' : glyph.color
    word += glyph.ch
  }
  flush()
  return names
}

/** Plain text (punctuation, operators, numbers) in the foreground color; names keep their syntax color. */
async function expectTextColors(page: Page, content: Locator, text: string, where: string): Promise<void> {
  await expect(content, `${where}: the box holds the expression`).toHaveText(text)
  const glyphs = await glyphColors(content)
  expect(glyphs.map((g) => g.ch).join(''), `${where}: every character is painted`).toBe(text.replaceAll(' ', ''))
  const foreground = await resolvedColor(page, 'var(--foreground)')
  const plain = glyphs.filter((g, index) => !/[A-Za-z_]/.test(g.ch) && !isInName(glyphs, index))
  expect(
    plain.map((g) => `${g.ch} ${g.color}`),
    `${where}: punctuation, operators and numbers in the foreground color`,
  ).toEqual(plain.map((g) => `${g.ch} ${foreground}`))
  const names = nameColors(glyphs)
  const count = names.find(([name]) => name === 'count')
  expect(count?.[0], `${where}: the variable name is one painted name`).toBe('count')
  expect(
    tokenColorProblem(count?.[1] ?? '', 'variable', await pageTheme(page)),
    `${where}: the variable name in its syntax color (cyan, a darker shade in the light theme)`,
  ).toBeNull()
  for (const [name, color] of names) {
    expect(color, `${where}: ${name} is not plain text`).not.toBe(foreground)
  }
}

/** A digit that ends a name (such as `e2`) belongs to the name, not to plain text. */
function isInName(glyphs: Glyph[], index: number): boolean {
  if (!/\d/.test(glyphs[index].ch)) return false
  for (let i = index - 1; i >= 0; i--) {
    if (/[A-Za-z_]/.test(glyphs[i].ch)) return true
    if (!/\d/.test(glyphs[i].ch)) return false
  }
  return false
}

async function seed(request: APIRequestContext): Promise<string> {
  const testId = await createValidTest(request, {
    name: `zz-expr-text-color-${randomUUID().slice(0, 8)}`,
    nodes: [logNode(LOG_ID, 'Log count', MESSAGE)],
    edges: [startEdge(LOG_ID)],
    variables: {
      count: { value: 41, type: 'integer', scope: 'test' },
      [EXPRESSION_VARIABLE]: { value: EXPRESSION_VALUE, type: 'integer', scope: 'test', isExpression: true },
    },
  })
  const validation = await validateTest(request, testId)
  expect(validation.errors, 'the seeded Test validates with zero errors').toEqual([])
  return testId
}

async function attach(testInfo: TestInfo, name: string, target: Locator): Promise<void> {
  await testInfo.attach(name, { body: await target.screenshot(), contentType: 'image/png' })
}

async function openFullEditor(page: Page, content: Locator): Promise<Locator> {
  await content.click()
  await page.keyboard.press('Control+e')
  const editor = page.locator('[data-testid="expression-editor-modal"]')
  await expect(editor).toBeVisible()
  return editor
}

test.describe('V-EXPR-TEXT-COLOR: expression text color', () => {
  let testId = ''

  test.afterEach(async ({ request }) => {
    await request.delete(`${BACKEND_URL}/workbench/session/`).catch(() => undefined)
    if (testId) await request.delete(`${BACKEND_URL}/tests/${testId}`).catch(() => undefined)
    testId = ''
  })

  for (const theme of ['dark', 'light'] as const satisfies readonly Theme[]) {
    test(`plain text in the foreground color in the ${theme} theme`, async ({ page, request }, testInfo) => {
      testId = await seed(request)
      await openTest(page, testId)
      expect(theme === 'light' ? await toggleTheme(page) : theme).toBe(theme)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)

      const sheet = await openBlockSheet(page, LOG_ID)
      const field = expressionBox(sheet, 'message')
      await expectTextColors(page, field, MESSAGE, 'Block window field')
      await attach(testInfo, `expr-text-color-field-${theme}.png`, field)

      await test.step('full expression editor, read and edit', async () => {
        const editor = await openFullEditor(page, field)
        const code = editor.locator('.cm-content')
        await expectTextColors(page, code, MESSAGE, 'full editor')
        await code.click()
        await page.keyboard.press('End')
        await page.keyboard.type(' * 2')
        await expectTextColors(page, code, EDITED, 'full editor after typing')
        await attach(testInfo, `expr-text-color-editor-${theme}.png`, editor)
        await editor.getByRole('button', { name: 'Apply', exact: true }).click()
        await expect(editor).toHaveCount(0)
        await expectTextColors(page, field, EDITED, 'Block window field after Apply')
      })

      await test.step('saved and reopened', async () => {
        await saveBlockSheet(sheet)
        const reopened = await openBlockSheet(page, LOG_ID)
        await expectTextColors(page, expressionBox(reopened, 'message'), EDITED, 'Block window field after save')
        await reopened.getByRole('button', { name: 'Cancel', exact: true }).click()
        await expect(reopened).toHaveCount(0)
      })

      await test.step('Edit variable window', async () => {
        const win = await openEditWindow(page, EXPRESSION_VARIABLE)
        await expectTextColors(page, valueField(win).locator('.cm-content'), EXPRESSION_VALUE, 'Edit variable window')
        await attach(testInfo, `expr-text-color-window-${theme}.png`, win)
        await cancelWindow(page, win)
      })
    })
  }
})
