/** V-PROFILE-BINDING-SCROLL-FUNCTIONAL: both lists of the Profiles window scroll and follow the window's height (PROFILE-15). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'
import { saveBlockAndTest, storedNode } from '../../../helpers/entry-behavior'
import { createValidTest, logNode, openTest, startEdge, validateTest } from '../../../helpers/fn-seed'
import { profileToken, removeSeeded, seedProfile, type SeededBinding } from '../../../helpers/profiles'
import { openBlockSheet } from '../../../helpers/workbench'

const TO_ADD = 12
const BOUND = 8
/** The share of a row or control that has to show for a person to use it. */
const SHOWN = 0.9

const seeded = { tests: [] as string[], profiles: [] as string[] }
let token: string
let bindings: SeededBinding[]

interface OpenWindow {
  testId: string
  logId: string
  block: Locator
  sheet: Locator
  toAdd: Locator
  bound: Locator
}

const heading = (sheet: Locator, name: string): Locator => sheet.getByRole('heading', { name, exact: true })
const button = (sheet: Locator, name: string): Locator => sheet.getByRole('button', { name, exact: true })

/** Open the Profiles window of a new Test's Log Block, searched down to this spec's Profiles. */
async function openProfilesWindow(page: Page, request: APIRequestContext): Promise<OpenWindow> {
  const logId = randomUUID()
  const log = logNode(logId, 'Bound Log', '"bound"') as Record<string, any>
  log.data.config.profileBindings = bindings
  const testId = await createValidTest(request, {
    name: `Bind Scroll ${token} ${logId.slice(0, 6)}`,
    nodes: [log],
    edges: [startEdge(logId)],
  })
  seeded.tests.push(testId)
  expect((await validateTest(request, testId)).errors, 'the bound Test validates clean').toEqual([])

  await openTest(page, testId)
  const block = await openBlockSheet(page, logId)
  await button(block, 'Profiles').click()
  const sheet = page.getByTestId('profile-binding-sheet')
  const toAdd = sheet.locator('[data-testid^="available-profile-"]')
  const bound = sheet.locator('[data-testid^="bound-profile-"]')
  await sheet.getByTestId('profile-search').fill(token)
  await expect(toAdd, 'every Profile left to add is listed').toHaveCount(TO_ADD)
  await expect(bound, 'every bound Profile is listed').toHaveCount(BOUND)
  await expect(toAdd.first()).toBeInViewport({ ratio: SHOWN })
  await expect(bound.first()).toBeInViewport({ ratio: SHOWN })
  return { testId, logId, block, sheet, toAdd, bound }
}

/** Turn the wheel down over a list that stands at its top. */
async function wheelDown(page: Page, rows: Locator): Promise<void> {
  await rows.first().hover()
  await page.mouse.wheel(0, 3000)
}

/** How many rows show, those a list or the window cuts off left out. */
function rowsShown(rows: Locator): Promise<number> {
  return rows.evaluateAll(
    (els, share) =>
      new Promise<number>((resolve) => {
        const observer = new IntersectionObserver((entries) => {
          observer.disconnect()
          resolve(entries.filter((entry) => entry.intersectionRatio >= share).length)
        })
        for (const el of els) observer.observe(el)
      }),
    SHOWN,
  )
}

async function expectControlsInView(sheet: Locator): Promise<void> {
  await expect(heading(sheet, 'Add Profile'), 'the Add Profile title shows').toBeInViewport({ ratio: SHOWN })
  await expect(sheet.getByTestId('profile-search'), 'the search shows').toBeInViewport({ ratio: SHOWN })
  await expect(sheet.locator('[data-orientation="horizontal"]'), 'the divider shows').toBeInViewport()
  await expect(heading(sheet, 'Bound Profiles'), 'the Bound Profiles title shows').toBeInViewport({ ratio: SHOWN })
  await expect(button(sheet, 'Cancel'), 'Cancel shows').toBeInViewport({ ratio: SHOWN })
  await expect(button(sheet, 'Done'), 'Done shows').toBeInViewport({ ratio: SHOWN })
}

const heightOf = async (sheet: Locator): Promise<number> => (await sheet.boundingBox())!.height

async function dragCorner(page: Page, sheet: Locator, dx: number, dy: number): Promise<void> {
  const corner = (await sheet.getByTestId('dialog-resize-corner').boundingBox())!
  const from = { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 }
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 12 })
  await page.mouse.up()
}

/** Drag the corner until the window is `height` tall; it grows by twice the drag. */
async function dragToHeight(page: Page, sheet: Locator, height: number): Promise<void> {
  await dragCorner(page, sheet, 0, (height - (await heightOf(sheet))) / 2)
  await expect
    .poll(async () => Math.abs((await heightOf(sheet)) - height), { message: `the window is ${height} tall` })
    .toBeLessThan(5)
}

/** The bindings the saved Test holds for the Block. */
async function storedBindings(request: APIRequestContext, win: OpenWindow): Promise<SeededBinding[]> {
  return (await storedNode(request, win.testId, win.logId)).data.config.profileBindings
}

test.beforeAll(async ({ request }) => {
  token = profileToken()
  const seedNamed = async (name: string): Promise<{ id: string; name: string }> => {
    const { id } = await seedProfile(request, { name, type: 'custom', config: { user: 'u' } })
    seeded.profiles.push(id)
    return { id, name }
  }
  // Names that sort first, so the window's first page of Profiles holds them.
  for (let i = 1; i <= TO_ADD; i++) await seedNamed(`aa ${token} add ${String(i).padStart(2, '0')}`)
  bindings = []
  for (let i = 1; i <= BOUND; i++) {
    const { id, name } = await seedNamed(`aa ${token} bound ${i}`)
    bindings.push({
      profileId: id,
      profileName: name,
      profileType: 'custom',
      alias: `bound_${i}`,
      fields: [{ name: 'user', type: 'string' }],
    })
  }
})

test.afterAll(async ({ request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await removeSeeded(request, seeded)
})

test.describe('V-PROFILE-BINDING-SCROLL-FUNCTIONAL: more Profiles than the window has room for', () => {
  test('the wheel over Add Profile reaches the last Profile, and its Add button binds it', async ({ page, request }) => {
    const win = await openProfilesWindow(page, request)
    const { sheet, toAdd, bound } = win
    const last = toAdd.last()
    const lastId = (await last.getAttribute('data-testid'))!.replace('available-profile-', '')

    await wheelDown(page, toAdd)
    await expect(last, 'the last Profile to add scrolled into view').toBeInViewport({ ratio: SHOWN })
    await expectControlsInView(sheet)

    await last.getByRole('button', { name: /^Add / }).click()
    await expect(toAdd).toHaveCount(TO_ADD - 1)
    await expect(bound).toHaveCount(BOUND + 1)
    await button(sheet, 'Done').click()
    await saveBlockAndTest(page, win.block)
    expect((await storedBindings(request, win)).map((binding) => binding.profileId)).toEqual([
      ...bindings.map((binding) => binding.profileId),
      lastId,
    ])
  })

  test('the wheel over Bound Profiles reaches the last Profile, whose Remove button and alias field work', async ({ page, request }) => {
    const win = await openProfilesWindow(page, request)
    const { sheet, toAdd, bound } = win

    await wheelDown(page, bound)
    await expect(bound.last(), 'the last bound Profile scrolled into view').toBeInViewport({ ratio: SHOWN })
    await expectControlsInView(sheet)

    await bound.last().getByRole('button', { name: /^Remove / }).click()
    await expect(bound).toHaveCount(BOUND - 1)
    await expect(toAdd, 'the removed Profile can be added again').toHaveCount(TO_ADD + 1)
    await expect(bound.last(), 'the Profile that is last now shows').toBeInViewport({ ratio: SHOWN })
    await bound.last().getByRole('textbox').fill('reached_last')
    await button(sheet, 'Done').click()
    await saveBlockAndTest(page, win.block)
    const kept = bindings.slice(0, -1).map(({ profileId, alias }) => ({ profileId, alias }))
    kept[kept.length - 1].alias = 'reached_last'
    expect((await storedBindings(request, win)).map(({ profileId, alias }) => ({ profileId, alias }))).toEqual(kept)
  })
})

test.describe('V-PROFILE-BINDING-SCROLL-FUNCTIONAL: the lists follow the height of the window', () => {
  // Room above and below the window for a taller one.
  test.use({ viewport: { width: 1280, height: 1000 } })

  test('a corner drag to a taller window shows more rows in both lists, and back to a smaller one fewer', async ({ page, request }) => {
    const { sheet, toAdd, bound } = await openProfilesWindow(page, request)
    await dragToHeight(page, sheet, 600)
    const before = { toAdd: await rowsShown(toAdd), bound: await rowsShown(bound) }
    expect(before.toAdd, 'the smaller window does not show every Profile to add').toBeLessThan(TO_ADD)
    expect(before.bound, 'the smaller window does not show every bound Profile').toBeLessThan(BOUND)

    await dragToHeight(page, sheet, 820)
    await expect.poll(() => rowsShown(toAdd), { message: 'more Profiles to add show' }).toBeGreaterThan(before.toAdd)
    await expect.poll(() => rowsShown(bound), { message: 'more bound Profiles show' }).toBeGreaterThan(before.bound)
    await expectControlsInView(sheet)
    const taller = { toAdd: await rowsShown(toAdd), bound: await rowsShown(bound) }

    await dragToHeight(page, sheet, 600)
    await expect.poll(() => rowsShown(toAdd), { message: 'fewer Profiles to add show' }).toBeLessThan(taller.toAdd)
    await expect.poll(() => rowsShown(bound), { message: 'fewer bound Profiles show' }).toBeLessThan(taller.bound)
    await expectControlsInView(sheet)
  })

  test('at the smallest size the search, titles and buttons stay in view, and both lists still show a row and scroll', async ({
    page,
    request,
  }) => {
    const { sheet, toAdd, bound } = await openProfilesWindow(page, request)
    const opened = await heightOf(sheet)
    // Further than the window can shrink.
    await dragCorner(page, sheet, -300, -400)
    await expect.poll(() => heightOf(sheet), { message: 'the window shrank' }).toBeLessThan(opened)

    await expect(heading(sheet, 'Bound Profiles'), 'the lower title stays in view').toBeInViewport({ ratio: SHOWN })
    await expectControlsInView(sheet)
    expect(await rowsShown(toAdd), 'a Profile to add shows').toBeGreaterThanOrEqual(1)
    expect(await rowsShown(bound), 'a bound Profile shows').toBeGreaterThanOrEqual(1)

    await wheelDown(page, toAdd)
    await expect(toAdd.last(), 'the last Profile to add scrolled into view').toBeInViewport({ ratio: SHOWN })
    await wheelDown(page, bound)
    await expect(bound.last(), 'the last bound Profile scrolled into view').toBeInViewport({ ratio: SHOWN })
    await expectControlsInView(sheet)
  })
})

async function expectWindowSize(sheet: Locator, width: number, height: number): Promise<void> {
  await expect
    .poll(async () => {
      const box = (await sheet.boundingBox())!
      return { width: Math.round(box.width), height: Math.round(box.height) }
    }, { message: `the window is ${width} by ${height}` })
    .toEqual({ width, height })
}

/** Turn the wheel until the list stands still at its end. */
async function wheelToEnd(page: Page, rows: Locator): Promise<void> {
  await wheelDown(page, rows)
  await expect(rows.last(), 'the last row scrolled into view').toBeInViewport({ ratio: SHOWN })
  let previous = Number.NaN
  await expect
    .poll(async () => {
      const top = (await rows.last().boundingBox())!.y
      const still = top === previous
      previous = top
      return still
    }, { message: 'the list came to rest' })
    .toBe(true)
}

/** Pixels of the last row, its button and its alias field outside the visible box of the list. */
function lastRowCutOff(rows: Locator): Promise<Record<string, number>> {
  return rows.last().evaluate((row) => {
    let top = -Infinity
    let bottom = Infinity
    for (let el = row.parentElement; el; el = el.parentElement) {
      const style = getComputedStyle(el)
      if (style.overflowY === 'visible') continue
      const box = el.getBoundingClientRect()
      top = Math.max(top, box.top + Number.parseFloat(style.borderTopWidth))
      bottom = Math.min(bottom, box.bottom - Number.parseFloat(style.borderBottomWidth))
    }
    const cutOff = (el: Element): number => {
      const box = el.getBoundingClientRect()
      return Math.max(0, top - box.top, box.bottom - bottom)
    }
    const parts: Record<string, number> = { row: cutOff(row) }
    for (const el of row.querySelectorAll('button, textarea')) parts[el.tagName.toLowerCase()] = cutOff(el)
    return parts
  })
}

test.describe('V-PROFILE-BINDING-SCROLL-FUNCTIONAL: the end of each list', () => {
  // Tall enough for the window to open at its full 616 pixels.
  test.use({ viewport: { width: 1600, height: 1000 } })

  test('scrolled to its end, each list shows its last row whole, at the opening size and at the smallest size', async ({ page, request }) => {
    const { sheet, toAdd, bound } = await openProfilesWindow(page, request)
    const atTheEnds = async () => {
      await wheelToEnd(page, toAdd)
      await wheelToEnd(page, bound)
      return { toAdd: await lastRowCutOff(toAdd), bound: await lastRowCutOff(bound) }
    }

    await expectWindowSize(sheet, 460, 616)
    const opening = await atTheEnds()
    // Further than the window can shrink.
    await dragCorner(page, sheet, -300, -400)
    await expectWindowSize(sheet, 420, 420)
    const smallest = await atTheEnds()

    const whole = { toAdd: { row: 0, button: 0 }, bound: { row: 0, button: 0, textarea: 0 } }
    expect({ opening, smallest }, 'pixels of each last row cut off').toEqual({ opening: whole, smallest: whole })
  })
})
