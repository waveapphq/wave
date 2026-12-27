/** V-FIELD-FOCUS: every field and every dropdown search has the one focus look, a 1 px gray ring (REQ-5.2.1.7, REQ-5.2.1.33). */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { clickNodeKebabItem, expandPalette } from '../../helpers/canvas'
import { BACKEND_URL } from '../../helpers/config'
import { elementColor, resolvedColor } from '../../helpers/config-sheet'
import { exec } from '../../helpers/exec'
import { createValidTest, localFunctionNode, logNode, openTest, startEdge } from '../../helpers/fn-seed'
import { expectInside, expectNear, rectOf, settled, type Rect } from '../../helpers/list-fields'
import { openProfileCreateDialog, openProfileEditor } from '../../helpers/profiles'
import { toggleTheme } from '../../helpers/theme'
import { deleteEntities, seedSuite, uniqueName } from '../../helpers/tracked-run'
import { expressionBox } from '../../helpers/value-field'
import {
  cancelWindow,
  closeValueEditor,
  expandVariableManager,
  openCreateModal,
  openEditWindow,
  openValueEditor,
  setValueEditorView,
} from '../../helpers/variable-create'
import { openBlockSheet } from '../../helpers/workbench'

const LOG_ID = 'focus-log'
const FUNCTION_ID = 'focus-function'
const PROFILE = 'Database Config'
const BOX_ROOM = 8

const VARIABLES = {
  s_text: { value: 'hello', type: 'string', scope: 'test' },
  n_count: { value: 42, type: 'integer', scope: 'test' },
  m_labels: { value: { app: 'orders', tier: 'web' }, type: 'map', scope: 'test' },
  t_hosts: {
    value: [
      { host: 'db-1', port: 5432 },
      { host: 'db-2', port: 5433 },
    ],
    type: 'table',
    scope: 'test',
  },
}

let seeded: { testId: string; suiteId: string }

interface Look {
  /** The rings and outlines drawn on the field or on a frame that hugs it. */
  rings: Array<{ color: string; width: number }>
  outlines: Array<{ color: string; width: number }>
  borders: string[]
  /** Where the ring is drawn, and that element's border widths. */
  ringBox: Rect | null
  ringBorders: string[]
}

/** Reads the field and the frames that hug it, up to the first one much higher than the field. */
function lookOf(field: Locator): Promise<Look> {
  return field.evaluate((el) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const paint = (css: string): { color: string; alpha: number } => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data
      return { color: `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`, alpha }
    }
    const look: Look = { rings: [], outlines: [], borders: [], ringBox: null, ringBorders: [] }
    const limit = el.getBoundingClientRect().height + 18
    for (let frame: Element | null = el; frame && frame !== document.body; frame = frame.parentElement) {
      const rect = frame.getBoundingClientRect()
      if (rect.height > limit) break
      const style = getComputedStyle(frame)
      const sides = ['Top', 'Right', 'Bottom', 'Left'] as const
      const widths = sides.map((side) => style[`border${side}Width`])
      look.borders.push(sides.map((side, at) => `${widths[at]} ${paint(style[`border${side}Color`]).color}`).join(', '))
      for (const layer of style.boxShadow === 'none' ? [] : style.boxShadow.split(/,(?![^(]*\))/)) {
        const lengths = layer.replace(/[a-z]+\([^)]*\)|#[0-9a-f]+/gi, '').match(/-?[\d.]+px/g) ?? []
        const css = /[a-z]+\([^)]*\)|#[0-9a-f]+/i.exec(layer)?.[0] ?? 'transparent'
        const { color, alpha } = paint(css)
        const width = Number.parseFloat(lengths[3] ?? '0')
        if (width <= 0 || alpha === 0) continue
        look.rings.push({ color, width })
        look.ringBox = { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
        look.ringBorders = widths
      }
      const outline = paint(style.outlineColor)
      const outlineWidth = Number.parseFloat(style.outlineWidth)
      if (style.outlineStyle !== 'none' && outlineWidth > 0 && outline.alpha > 0) {
        look.outlines.push({ color: outline.color, width: outlineWidth })
      }
    }
    return look
  })
}

const ringColor = (page: Page): Promise<string> => resolvedColor(page, 'var(--ring)')

/** Takes focus and pointer off the field and reads how it rests. */
async function restingLook(page: Page, field: Locator, what: string): Promise<Look> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.mouse.move(2, 2)
  await expect.poll(async () => (await lookOf(field)).rings, { message: `${what} has no ring at rest` }).toEqual([])
  await settled(field)
  return lookOf(field)
}

/** One 1 px gray ring, no outline, and the border as it rests. */
async function expectFocusLook(page: Page, field: Locator, rest: Look, what: string): Promise<void> {
  const color = await ringColor(page)
  await expect
    .poll(
      async () => {
        const { rings, outlines, borders } = await lookOf(field)
        return { rings, outlines, borders }
      },
      { message: `${what}: one thin gray ring and the same border` },
    )
    .toEqual({ rings: [{ color, width: 1 }], outlines: [], borders: rest.borders })
}

const hasFocus = (field: Locator): Promise<boolean> => field.evaluate((el) => el === document.activeElement)

/** Puts the focus on the stop before the field, in its window when it is in one, and presses Tab until the field has it. */
async function tabTo(page: Page, field: Locator, what: string): Promise<void> {
  await field.evaluate((el) => {
    const scope = el.closest('[role="dialog"]') ?? document.body
    const stops = Array.from(
      scope.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]'),
    )
      // A code box is a Tab stop with no tabindex of its own, which reads as -1.
      .filter((stop) => stop.tabIndex >= 0 || (stop.isContentEditable && !stop.hasAttribute('tabindex')))
      .filter((stop) => !stop.matches(':disabled') && stop.getClientRects().length > 0)
    stops.at(stops.indexOf(el as HTMLElement) - 1)!.focus()
  })
  for (let presses = 0; presses < 5 && !(await hasFocus(field)); presses += 1) await page.keyboard.press('Tab')
  expect(await hasFocus(field), `Tab reaches ${what}`).toBe(true)
}

async function expectLookByClick(page: Page, field: Locator, what: string): Promise<void> {
  const rest = await restingLook(page, field, what)
  await field.click()
  await page.mouse.move(2, 2)
  await expectFocusLook(page, field, rest, `${what}, clicked`)
}

async function expectLookByTab(page: Page, field: Locator, what: string): Promise<void> {
  const rest = await restingLook(page, field, what)
  await tabTo(page, field, what)
  await expectFocusLook(page, field, rest, `${what}, reached with Tab`)
}

/** The text fields, multi-line fields and code boxes on screen that take text. */
async function fieldsThatTakeText(scope: Locator): Promise<Locator[]> {
  const fields: Locator[] = []
  for (const field of await scope.getByRole('textbox').all()) {
    if ((await field.isVisible()) && (await field.isEditable())) fields.push(field)
  }
  return fields
}

/** Every text field, multi-line field and code box of a window that takes text, `atLeast` of them. */
async function expectEveryField(page: Page, scope: Locator, atLeast: number, what: string): Promise<void> {
  // A code box loads after its view opens.
  await expect
    .poll(async () => (await fieldsThatTakeText(scope)).length, { message: `${what}: the fields that take text` })
    .toBeGreaterThanOrEqual(atLeast)
  let checked = 0
  for (const field of await fieldsThatTakeText(scope)) {
    checked += 1
    const name = `${what}, field ${checked}`
    const rest = await restingLook(page, field, name)
    await field.focus()
    await expectFocusLook(page, field, rest, name)
  }
  expect(checked, `${what}: the fields that take text`).toBeGreaterThanOrEqual(atLeast)
}

/** A refused text gives the field a red border, which stays while the gray ring shows. */
async function expectErrorLook(page: Page, field: Locator, refused: string, what: string): Promise<void> {
  await restingLook(page, field, what)
  const plain = await elementColor(field, 'borderTopColor')
  await field.fill(refused)
  await field.blur()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  const marked = await restingLook(page, field, `${what} with an error`)
  expect(await elementColor(field, 'borderTopColor'), `${what}: the error border differs from the plain one`).not.toBe(plain)
  await field.focus()
  await expectFocusLook(page, field, marked, `${what} with an error`)
}

/** Waits until the zoom and fade of the dropdown around `field` have run out. */
async function openingSettled(field: Locator): Promise<void> {
  await field.evaluate(async (el) => {
    const running: Animation[] = []
    for (let frame: Element | null = el; frame; frame = frame.parentElement) running.push(...frame.getAnimations())
    await Promise.all(running.map((animation) => animation.finished.catch(() => undefined)))
  })
}

/** Opens a dropdown: its search is a bordered box with 8 px around it, focused, above the list. */
async function expectBoxedSearch(page: Page, opener: Locator, placeholder: string): Promise<void> {
  await opener.click()
  const input = page.getByPlaceholder(placeholder, { exact: true })
  await expect(input, `${placeholder}: the search has the focus`).toBeFocused()
  const color = await ringColor(page)
  await expect
    .poll(async () => (await lookOf(input)).rings, { message: `${placeholder}: one thin gray ring` })
    .toEqual([{ color, width: 1 }])
  await openingSettled(input)
  const { ringBox, ringBorders, outlines } = await lookOf(input)
  expect(outlines, `${placeholder}: no outline beside the ring`).toEqual([])
  expect(ringBorders, `${placeholder}: a border on all four sides`).toEqual(['1px', '1px', '1px', '1px'])
  const box = ringBox!
  const list = input.locator('xpath=ancestor::*[@data-slot="command"][1]')
  const around = await rectOf(list, 'the dropdown')
  expectNear(box.x - around.x, BOX_ROOM, `${placeholder}: room at the left`)
  expectNear(around.x + around.width - (box.x + box.width), BOX_ROOM, `${placeholder}: room at the right`)
  expectNear(box.y - around.y, BOX_ROOM, `${placeholder}: room above`)
  const icon = await rectOf(list.locator('svg').first(), 'the search icon')
  expect(icon.x, `${placeholder}: the icon is inside the box`).toBeGreaterThan(box.x)
  expect(icon.x + icon.width, `${placeholder}: the icon is at the box's left end`).toBeLessThan(box.x + 40)
  const options = await rectOf(list.locator('[data-slot="command-list"]'), 'the list')
  expect(options.y, `${placeholder}: the list is under the box`).toBeGreaterThanOrEqual(box.y + box.height)
  await page.keyboard.press('Escape')
  await expect(input).toHaveCount(0)
}

async function openSuiteDetails(page: Page): Promise<Locator> {
  await page.goto(`/suites/${seeded.suiteId}`)
  await page.getByTestId('edit-details-btn').click()
  const dialog = page.getByTestId('edit-details-dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

test.beforeAll(async ({ request }) => {
  // Clears the store, then seeds five Environments and the Database Config Profile with a value in each.
  exec('./tests/e2e/fixtures/profiles/v-prof-03/01-seed.sh')
  const testId = await createValidTest(request, {
    name: uniqueName('Field focus'),
    nodes: [
      logNode(LOG_ID, 'Say it', "'ready'", { x: 400, y: 150 }),
      localFunctionNode(FUNCTION_ID, 'Check order', { nodes: [] }, { x: 400, y: 280 }),
    ],
    edges: [startEdge(LOG_ID), { id: 'focus-edge', source: LOG_ID, target: FUNCTION_ID }],
    variables: VARIABLES,
  })
  seeded = { testId, suiteId: await seedSuite(request, uniqueName('Field focus suite'), [testId], ['orders']) }
  const stored = await (await request.get(`${BACKEND_URL}/tests/${testId}`)).json()
  expect(Object.keys(stored.data.variables).sort(), 'the seeded variables read back').toEqual(Object.keys(VARIABLES).sort())
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { suites: [seeded.suiteId], tests: [seeded.testId] })
})

test.describe('V-FIELD-FOCUS: one focus look', () => {
  test('name, description and tags show the gray ring by click and with Tab, in both themes', async ({ page }) => {
    test.setTimeout(60_000)
    for (const theme of ['the first theme', 'the other theme']) {
      await test.step(theme, async () => {
        if (theme === 'the other theme') {
          await page.goto(`/suites/${seeded.suiteId}`)
          await toggleTheme(page)
        }
        const dialog = await openSuiteDetails(page)
        const name = dialog.getByTestId('edit-details-name')
        const description = dialog.getByTestId('edit-details-description')
        await expectLookByClick(page, name, 'Name')
        await expectLookByClick(page, description, 'Description')
        await expectLookByTab(page, name, 'Name')
        await expectLookByTab(page, description, 'Description')
        await expectLookByTab(page, dialog.getByTestId('tags-trigger'), 'Tags')
      })
    }
  })

  test('search boxes show the gray ring by click and with Tab', async ({ page }) => {
    test.setTimeout(60_000)
    await test.step('the Tests page', async () => {
      await page.goto('/tests')
      const search = page.getByPlaceholder(/^Search tests/)
      await expectLookByClick(page, search, 'the Tests search')
      await expectLookByTab(page, search, 'the Tests search')
    })
    await test.step('the Run window, whose first search has the focus at opening', async () => {
      await page.goto(`/suites/${seeded.suiteId}`)
      await page.getByTestId('suite-run-btn').click()
      const dialog = page.getByTestId('run-dialog-content')
      const environments = dialog.getByRole('searchbox', { name: 'Search environments', exact: true })
      await expect(environments).toBeFocused()
      await expectLookByClick(page, environments, 'the Environment search')
      await expectLookByClick(page, dialog.getByRole('searchbox', { name: 'Search tests', exact: true }), 'the test search')
      const box = (await lookOf(dialog.getByRole('searchbox', { name: 'Search tests', exact: true }))).ringBox!
      const around = await rectOf(dialog, 'the Run window')
      expect(box.x + box.width + 1, 'the window does not cut the ring').toBeLessThan(around.x + around.width)
    })
    await test.step('the palette and the Variable Manager', async () => {
      await openTest(page, seeded.testId)
      await expandPalette(page)
      await expectLookByClick(page, page.getByTestId('palette-search-input'), 'the palette search')
      await expandVariableManager(page)
      await expectLookByClick(page, page.getByPlaceholder('Filter variables…'), 'the variable filter')
    })
  })

  test('the search in a dropdown is a boxed field with the focus', async ({ page }) => {
    test.setTimeout(60_000)
    await page.goto('/tests')
    await expectBoxedSearch(page, page.getByTestId('filter-tags'), 'Search tags…')

    const details = await openSuiteDetails(page)
    await expectBoxedSearch(page, details.getByTestId('tags-trigger'), 'Search tags…')

    const profile = await openProfileCreateDialog(page)
    await expectBoxedSearch(page, profile.getByTestId('type-selector'), 'Search type…')
    await expectBoxedSearch(page, profile.getByTestId('env-selector'), 'Search environment…')
  })

  test('selects show the gray ring with Tab and once their list closes', async ({ page }) => {
    test.setTimeout(60_000)
    await test.step('a filter of a list page', async () => {
      await page.goto('/tests')
      const status = page.getByTestId('filter-status')
      await expectLookByTab(page, status, 'the Status filter')
      const rest = await restingLook(page, status, 'the Status filter')
      await status.click()
      await expect(status).toHaveAttribute('aria-expanded', 'true')
      await page.keyboard.press('Escape')
      await page.mouse.move(2, 2)
      await expect(status).toBeFocused()
      await expectFocusLook(page, status, rest, 'the Status filter after its list closed')
    })
    await test.step('the Profile window', async () => {
      const dialog = await openProfileEditor(page, PROFILE, 'Staging')
      await expectLookByTab(page, dialog.getByTestId('env-selector'), 'the Environment select')
      await expectLookByTab(page, dialog.getByLabel('Parameter type').first(), 'a parameter Type')
    })
    await test.step('the variable window', async () => {
      await openTest(page, seeded.testId)
      await expandVariableManager(page)
      const win = await openCreateModal(page)
      await expectLookByTab(page, win.getByTestId('create-type-select'), 'the variable Type')
    })
  })

  test('the fields and code boxes of a Block show the gray ring', async ({ page }) => {
    test.setTimeout(60_000)
    await openTest(page, seeded.testId)
    const sheet = await openBlockSheet(page, LOG_ID)
    const message = expressionBox(sheet, 'message')
    await expect(message).toHaveText("'ready'")
    await expectLookByClick(page, message, 'the Message code box')
    await expectLookByTab(page, message, 'the Message code box')
    await expectEveryField(page, sheet, 3, 'the Block window')
  })

  test('the value fields of variables show the gray ring in the window and in the editor', async ({ page }) => {
    test.setTimeout(120_000)
    await openTest(page, seeded.testId)
    for (const [name, inWindow] of [['n_count', 2], ['s_text', 2], ['m_labels', 1], ['t_hosts', 1]] as const) {
      await test.step(name, async () => {
        const win = await openEditWindow(page, name)
        await expectEveryField(page, win, inWindow, `the window of ${name}`)
        if (name !== 'n_count') {
          const editor = await openValueEditor(page, win)
          if (name === 's_text') {
            await expectEveryField(page, editor, 1, 'the text editor')
          } else {
            await setValueEditorView(page, editor, 'Visual')
            await expectEveryField(page, editor, 2, `the ${name} editor, Visual`)
            await setValueEditorView(page, editor, 'Code')
            await expectEveryField(page, editor, 1, `the ${name} editor, Code`)
          }
          await closeValueEditor(page, editor)
        }
        await cancelWindow(page, win)
      })
    }
  })

  test('the Profile and Publish windows show the gray ring on every field', async ({ page }) => {
    test.setTimeout(120_000)
    await test.step('Edit Profile', async () => {
      const dialog = await openProfileEditor(page, PROFILE, 'Staging')
      await expectEveryField(page, dialog, 3, 'the Profile window')
    })
    await test.step('Publish', async () => {
      await openTest(page, seeded.testId)
      await clickNodeKebabItem(page, FUNCTION_ID, /Publish/i)
      const dialog = page.getByRole('dialog').filter({ has: page.locator('#publish-changelog') })
      await expect(dialog).toBeVisible()
      await expectEveryField(page, dialog, 5, 'the Publish window')
    })
  })

  test('a field with an error keeps its red border and gets the gray ring', async ({ page }) => {
    await test.step('a settings field', async () => {
      await page.goto('/settings/mcp')
      const port = page.getByRole('textbox', { name: 'Port' })
      await expectErrorLook(page, port, '80', 'the Port field')
      await expectInside(page.getByTestId('mcp-port-error'), page.getByTestId('settings-content'), 'the error text')
    })
    await test.step('the variable window', async () => {
      await openTest(page, seeded.testId)
      await expandVariableManager(page)
      const win = await openCreateModal(page)
      const name = win.getByTestId('create-variable-name')
      // An empty Name counts as an error from the start.
      await name.fill('plain_name')
      await expect(name).not.toHaveAttribute('aria-invalid', 'true')
      await expectErrorLook(page, name, '1st value', 'the variable Name')
    })
  })
})
