/**
 * V-SHEET-02: Functions Library on the DraggableSheet primitive
 *
 * Design Decisions: CANVAS-227, CANVAS-230, FN-LC-6
 * REQ: REQ-5.2.1.38
 *
 * Pass Criteria:
 * 1. The library sheet carries the shared right-edge resize handle and
 *    its chrome is otherwise unchanged (search, refresh, grid).
 * 2. Header drag still moves the sheet; adjusted geometry is restored when
 *    the sheet is reopened in the same session.
 * 3. The From-library link opens the library SIDE BY SIDE with the config
 *    sheet (config sheet stays open - CANVAS-230), search seeded.
 * 4. A moved sheet reopens in the box it was left in, then fits its Functions.
 */

import { test, expect, type Locator, type Page } from '../../helpers/playwright-fixtures'
import { expandPalette, waitForCanvasLoad } from '../../helpers/canvas'
import { deleteLibraryFunction } from '../../helpers/entry-behavior'
import { exec } from '../../helpers/exec'
import { configSheet } from '../../helpers/workbench'
import {
  createValidTest,
  openTest,
  publishLibraryFunction,
  sharedNode,
  startEdge,
} from '../../helpers/fn-seed'
import { randomUUID } from 'node:crypto'

const LIBRARY = '[data-testid="functions-library"]'
const HANDLE = '[data-testid="functions-library-drag-handle"]'

async function openWorkbench(page: Page) {
  await page.goto('/workbench')
  await page.evaluate(() => localStorage.clear())
  await page.goto('/workbench')
  await waitForCanvasLoad(page)
}

async function openLibraryFromPalette(page: Page) {
  await expandPalette(page)
  await page.locator('[data-testid="palette-blocks-library-button"]').click()
  await expect(page.locator(LIBRARY)).toBeVisible({ timeout: 10_000 })
}

interface Box {
  x: number
  y: number
  width: number
  height: number
}

async function boxOf(sheet: Locator): Promise<Box> {
  const box = await sheet.boundingBox()
  expect(box, 'the sheet is on screen').not.toBeNull()
  return box!
}

/** The largest difference in place or size between two boxes, in pixels. */
const boxDrift = (a: Box, b: Box) =>
  Math.max(
    Math.abs(a.x - b.x),
    Math.abs(a.y - b.y),
    Math.abs(a.width - b.width),
    Math.abs(a.height - b.height),
  )

const centerOf = (box: Box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })

async function dragLibraryBy(page: Page, dx: number, dy: number) {
  const handle = await boxOf(page.locator(HANDLE))
  // A button-free spot on the handle: buttons stop pointerdown.
  const x = handle.x + 30
  const y = handle.y + handle.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 8 })
  await page.mouse.up()
}

async function closeLibrary(page: Page) {
  const library = page.locator(LIBRARY)
  await library.locator('button[aria-label="Close"]').click()
  await expect(library).toHaveCount(0)
}

/** Holds each read of the Functions list until `release` is called; `held` counts the reads that wait. */
async function holdFunctionsRead(page: Page) {
  let release!: () => void
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  let waiting = 0
  await page.route(
    (url) => /\/functions\/?$/.test(url.pathname) && url.searchParams.has('per_page'),
    async (route) => {
      waiting += 1
      await released
      await route.continue()
    },
  )
  return { release, held: () => waiting }
}

/** The elements in the sheet that would show a vertical scroll bar. */
const scrollableParts = (sheet: Locator) =>
  sheet.evaluate((root) =>
    [root, ...root.querySelectorAll('*')]
      .filter(
        (el) =>
          ['auto', 'scroll'].includes(getComputedStyle(el).overflowY) &&
          // One pixel of rounding is no scroll bar.
          el.scrollHeight - el.clientHeight > 1,
      )
      .map((el) => (el as HTMLElement).dataset.testid ?? el.tagName),
  )

// Functions S3 published, deleted after the file.
const publishedByS3: string[] = []

test.afterAll(async ({ request }) => {
  for (const functionId of publishedByS3) await deleteLibraryFunction(request, functionId)
})

test.describe('V-SHEET-02: library sheet on the DraggableSheet primitive', () => {
  test('S1: resize handle present; chrome unchanged; drag works; geometry restored on reopen', async ({
    page,
    request,
  }) => {
    // Seed a function so the library is non-empty (an empty library renders
    // EMPTY_COPY with no search input); S1 must not rely on cross-test pollution.
    // The library loads its first page by name: the leading 0 keeps the card on it.
    const fn = await publishLibraryFunction(request, {
      name: `0sheet02s1_${randomUUID().slice(0, 6)}`,
    })
    await openWorkbench(page)
    await openLibraryFromPalette(page)
    const library = page.locator(LIBRARY)
    const card = library.locator('[data-testid="library-card"]').filter({ hasText: fn.name })

    // The shared resize handle is part of the sheet shell.
    await expect(library.locator('[data-testid="dialog-resize-handle"]')).toBeAttached()

    // Library chrome (baseline parity).
    await expect(
      library.locator('textarea[aria-label="Search Functions"], input[aria-label="Search Functions"]').first(),
    ).toBeVisible({ timeout: 10_000 })
    await expect(library.locator('[data-testid="functions-library-refresh-button"]')).toBeVisible()
    await expect(library.locator(HANDLE)).toBeVisible()

    // The sheet is as high as its content, so its box holds only once the cards are in.
    await expect(card).toBeVisible({ timeout: 10_000 })

    // Drag via the header handle (primitive-owned drag + clamping).
    const before = await library.boundingBox()
    const hb = await page.locator(HANDLE).boundingBox()
    // Grab a button-free spot on the handle (buttons stop pointerdown).
    const grabX = hb!.x + 30
    const grabY = hb!.y + hb!.height / 2
    await page.mouse.move(grabX, grabY)
    await page.mouse.down()
    await page.mouse.move(grabX - 120, grabY - 60, { steps: 8 })
    await page.mouse.up()
    const after = await library.boundingBox()
    expect(Math.round(after!.x - before!.x)).toBe(-120)
    expect(Math.round(after!.y - before!.y)).toBe(-60)

    // Close + reopen restores the adjusted position (session memory).
    await library.locator('button[aria-label="Close"]').click()
    await expect(library).toHaveCount(0)
    await openLibraryFromPalette(page)
    await expect(card).toBeVisible({ timeout: 10_000 })
    const reopened = await page.locator(LIBRARY).boundingBox()
    expect(Math.abs(reopened!.x - after!.x)).toBeLessThanOrEqual(2)
    expect(Math.abs(reopened!.y - after!.y)).toBeLessThanOrEqual(2)
  })

  test('S2: From-library opens the library side by side with the config sheet, search seeded', async ({
    page,
    request,
  }) => {
    const fn = await publishLibraryFunction(request, {
      name: `sheet02_${randomUUID().slice(0, 6)}`,
    })
    const testId = await createValidTest(request, {
      name: `V-SHEET-02 ${Date.now()}-${randomUUID().slice(0, 4)}`,
      nodes: [
        sharedNode('fn-1', {
          functionId: fn.functionId,
          functionVersion: fn.version,
          label: fn.name,
          originalLibraryName: fn.name,
          position: { x: 200, y: 160 },
        }),
      ],
      edges: [startEdge('fn-1')],
    })
    await openTest(page, testId)

    // Open the Shared instance config sheet.
    const node = page.locator('[data-testid="workflow-node-fn-1"]')
    await node.locator('button').first().dblclick()
    const sheet = configSheet(page)
    await expect(sheet).toBeVisible({ timeout: 10_000 })

    // From-library opens the library WITHOUT closing the config sheet.
    await sheet.locator('[data-testid="function-from-library-link"]').click()
    const library = page.locator(LIBRARY)
    await expect(library).toBeVisible({ timeout: 10_000 })
    await expect(sheet).toBeVisible()

    // Library search is seeded with the source entry's name.
    const search = library
      .locator('textarea[aria-label="Search Functions"], input[aria-label="Search Functions"]')
      .first()
    await expect(search).toHaveValue(fn.name)

    // The focused library stacks above the config sheet (focusSheet path).
    const zLibrary = await library.evaluate((el) => Number((el as HTMLElement).style.zIndex))
    const zSheet = await sheet.evaluate((el) => Number((el as HTMLElement).style.zIndex))
    expect(zLibrary).toBeGreaterThan(zSheet)
  })

  test('S3: a moved library reopens at the size it was left at while it loads, then fits its Functions', async ({
    page,
    request,
  }) => {
    const publish = async (names: string[]) => {
      for (const name of names) {
        const fn = await publishLibraryFunction(request, { name })
        publishedByS3.push(fn.functionId)
      }
    }
    // The height follows every Function of the library, so this test starts from an empty one.
    exec('./tests/e2e/scripts/reset.sh')
    await publish(['Check login', 'Create order'])

    await openWorkbench(page)
    await openLibraryFromPalette(page)
    const library = page.locator(LIBRARY)
    const cards = library.locator('[data-testid="library-card"]')
    await expect(cards, 'the library holds the two seeded Functions').toHaveCount(2)
    const opened = await boxOf(library)
    await dragLibraryBy(page, -120, -60)
    const left = await boxOf(library)
    expect(
      boxDrift(left, { ...opened, x: opened.x - 120, y: opened.y - 60 }),
      'the drag moves the sheet and keeps its size',
    ).toBeLessThanOrEqual(1)
    expect(left.height, 'two Functions need one row of cards').toBeLessThan(300)
    await closeLibrary(page)

    const functionsRead = await holdFunctionsRead(page)
    await openLibraryFromPalette(page)
    await expect.poll(functionsRead.held, 'the Functions read is held').toBeGreaterThan(0)
    await expect(library.locator('[aria-busy="true"]'), 'the library is loading').toBeVisible()
    await expect(cards).toHaveCount(0)
    const loading = await boxOf(library)
    expect(boxDrift(loading, left), `loading ${JSON.stringify(loading)}, left at ${JSON.stringify(left)}`).toBeLessThanOrEqual(1)
    expect(await scrollableParts(library), 'the placeholder cards are cut with no scroll bar').toEqual([])

    functionsRead.release()
    await expect(cards, 'the same Functions are back').toHaveCount(2)
    await expect(library.locator('[aria-busy="true"]')).toHaveCount(0)
    await expect
      .poll(async () => boxDrift(await boxOf(library), left), 'the loaded sheet has the box it was left in')
      .toBeLessThanOrEqual(1)

    // Six Functions need three rows of cards.
    await closeLibrary(page)
    await publish(['Cancel order', 'Read order', 'Reset cart', 'Send invoice'])
    await openLibraryFromPalette(page)
    await expect(cards, 'the library holds the four new Functions too').toHaveCount(6)
    await expect
      .poll(async () => (await boxOf(library)).height, 'the sheet grows by two rows of cards')
      .toBeGreaterThan(left.height + 150)
    await expect
      .poll(() => scrollableParts(library), 'every card fits in the sheet')
      .toEqual([])
    const grown = await boxOf(library)
    expect(Math.abs(grown.width - left.width), 'the width stays').toBeLessThanOrEqual(1)
    expect(Math.abs(centerOf(grown).x - centerOf(left).x), 'the center stays, across').toBeLessThanOrEqual(1)
    expect(Math.abs(centerOf(grown).y - centerOf(left).y), 'the center stays, down').toBeLessThanOrEqual(1)
  })
})
