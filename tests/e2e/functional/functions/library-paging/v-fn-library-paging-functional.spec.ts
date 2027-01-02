/** V-FN-LIBRARY-PAGING: the Functions Library sheet reaches every Function past the first hundred (REQ-5.2.1.38, CANVAS-205, CANVAS-206). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { holdApiRoute } from '../../../helpers/api-route'
import { clickNodeKebabItem, expandPalette, waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { createValidTest, localFunctionNode, logNode, openTest, startEdge, validateTest } from '../../../helpers/fn-seed'
import { FUNCTIONS_LIST_ROUTE } from '../../../helpers/page-block'

const SEEDED = 130
const PAGE_SIZE = 25
const SKELETON_CARDS = 12
// The functional database is shared with every spec that publishes Functions, so the fixture owns a per-run prefix.
const RUN = randomUUID().slice(0, 8)
const PREFIX = `LIBP${RUN}`
const LATE_TAG = `libp-${RUN}-late`
// The Function the tag test publishes stays outside the paged fixture's prefix and total.
const FRESH_PREFIX = `libtag-${RUN}`
const EMPTY_COPY = 'No published Functions yet. Build one in the canvas, then Publish it.'
const FILTERED_EMPTY_COPY = 'No Functions match these filters.'
const REFINE_LINE = `${SEEDED} Functions - refine your search to narrow down`

// Publishing costs time proportional to the library already held, so the fixture goes in chunks.
const BATCH_CHUNK = 10
const BATCH_TIMEOUT_MS = 60_000
const CLEANUP_ROUNDS = 5

/** Zero-padded so alphabetical order is numeric order. */
const fnName = (n: number): string => `${PREFIX} Fn ${String(n).padStart(3, '0')}`

const fixtureListUrl = (perPage: number): string =>
  `${BACKEND_URL}/functions?search=${encodeURIComponent(PREFIX)}&per_page=${perPage}`

async function removeFixtureFunctions(request: APIRequestContext): Promise<void> {
  for (let round = 0; round < CLEANUP_ROUNDS; round++) {
    const listed = await request.get(fixtureListUrl(100), { timeout: BATCH_TIMEOUT_MS }).catch(() => null)
    if (!listed?.ok()) continue
    const ids = ((await listed.json()).data as Array<{ id: string }>).map((fn) => fn.id)
    if (ids.length === 0) return
    for (let first = 0; first < ids.length; first += BATCH_CHUNK) {
      // One failed chunk must not strand the rest; the next round retries it.
      await request
        .delete(`${BACKEND_URL}/functions/batch`, {
          data: { ids: ids.slice(first, first + BATCH_CHUNK), cascade: true },
          timeout: BATCH_TIMEOUT_MS,
        })
        .catch(() => undefined)
    }
  }
}

async function openCleanCanvas(page: Page): Promise<void> {
  await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => undefined)
  await page.goto('/workbench')
  await page.evaluate(() => localStorage.clear())
  await page.goto('/workbench')
  await waitForCanvasLoad(page)
}

/** Open the Functions Library sheet from the palette; returns the sheet. */
async function openLibrary(page: Page): Promise<Locator> {
  await expandPalette(page)
  await page.locator('[data-testid="palette-blocks-library-button"]').click()
  const library = page.locator('[data-testid="functions-library"]')
  await expect(library).toBeVisible()
  return library
}

const cards = (library: Locator): Locator => library.getByTestId('library-card')
const cardNames = (library: Locator): Locator => library.getByTestId('library-card-name')
const loadingPill = (library: Locator): Locator => library.getByRole('status').filter({ hasText: 'Loading…' })
const refineLine = (library: Locator): Locator => library.getByText(REFINE_LINE, { exact: true })
const searchBox = (library: Locator): Locator => library.getByLabel('Search Functions', { exact: true })
/** The first-read skeleton cards: each card is a `.skeleton` shell holding its bars, so only the outermost count. */
const skeletonCards = (scope: Locator): Locator => scope.locator('.skeleton:not(.skeleton .skeleton)')

/** Resolve when GET /functions answers a page for `search` (the empty search when absent). */
function libraryPage(page: Page, search: string, pageNumber: number) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url())
    if (!FUNCTIONS_LIST_ROUTE(url) || response.request().method() !== 'GET') return false
    return (url.searchParams.get('search') ?? '') === search && url.searchParams.get('page') === String(pageNumber)
  })
}

/** Search the library and wait for the first page of the answer; returns the server total. */
async function searchLibrary(page: Page, library: Locator, search: string): Promise<number> {
  const answered = libraryPage(page, search, 1)
  await searchBox(library).fill(search)
  return (await (await answered).json()).pagination.total as number
}

/** Drive the grid to its bottom, which asks for the next page. */
async function scrollGridToBottom(library: Locator): Promise<void> {
  await library.getByTestId('functions-library-grid').evaluate((grid) => {
    grid.scrollTop = grid.scrollHeight
  })
}

test.beforeAll(async ({ request }) => {
  let created = 0
  for (let first = 1; first <= SEEDED; first += BATCH_CHUNK) {
    const items = Array.from({ length: Math.min(BATCH_CHUNK, SEEDED - first + 1) }, (_, index) => {
      const n = first + index
      return {
        name: fnName(n),
        description: 'V-FN-LIBRARY-PAGING fixture',
        tags: n === SEEDED ? [LATE_TAG] : [],
        inputs: [],
        outputs: [],
        dependencies: { functions: [], plugins: [] },
        workflow: { nodes: [], edges: [] },
        version: '1.0.0',
        changelog: 'Initial release',
        details: '',
      }
    })
    const resp = await request.post(`${BACKEND_URL}/functions/batch`, { data: { items }, timeout: BATCH_TIMEOUT_MS })
    expect(resp.ok(), `POST /functions/batch failed: ${resp.status()}`).toBeTruthy()
    const body = await resp.json()
    expect(body.data.failed, 'every fixture Function must publish').toEqual([])
    created += (body.data.created as unknown[]).length
  }
  expect(created, 'the whole fixture must be published').toBe(SEEDED)
})

test.afterAll(async ({ request }) => {
  const fresh = await request.get(`${BACKEND_URL}/functions?search=${encodeURIComponent(FRESH_PREFIX)}&per_page=10`)
  for (const fn of fresh.ok() ? ((await fresh.json()).data as Array<{ id: string }>) : []) {
    await request.delete(`${BACKEND_URL}/functions/${fn.id}?cascade=true`)
  }
  await removeFixtureFunctions(request)
  const left = await request.get(fixtureListUrl(1), { timeout: BATCH_TIMEOUT_MS })
  expect(left.ok(), `GET /functions failed: ${left.status()}`).toBeTruthy()
  expect((await left.json()).pagination.total, 'fixture Functions leaked into the shared database').toBe(0)
})

test.describe('V-FN-LIBRARY-PAGING: the library sheet pages through the whole library', () => {
  test('the first read shows skeleton cards and no empty copy, then the first 25 cards', async ({ page }) => {
    await openCleanCanvas(page)
    let holding = true
    const release = await holdApiRoute(page, FUNCTIONS_LIST_ROUTE, () => holding)
    const library = await openLibrary(page)

    const busy = library.locator('[aria-busy="true"]:not(button)')
    await expect(busy, 'the sheet body is busy while the first read runs').toHaveCount(1)
    await expect(skeletonCards(busy), 'the grid holds the skeleton cards').toHaveCount(SKELETON_CARDS)
    await expect(library.getByText(EMPTY_COPY), 'no empty copy before the first read ends').toHaveCount(0)
    await expect(cards(library)).toHaveCount(0)

    holding = false
    release()
    await expect(cards(library), 'the first page holds 25 cards').toHaveCount(PAGE_SIZE)
    await expect(busy).toHaveCount(0)
    await expect(library.getByText(EMPTY_COPY)).toHaveCount(0)
  })

  test('each first-read skeleton is a bordered card with icon, name, description and version pill bars at card sizes', async ({
    page,
  }) => {
    await openCleanCanvas(page)
    let holding = true
    const release = await holdApiRoute(page, FUNCTIONS_LIST_ROUTE, () => holding)
    const library = await openLibrary(page)
    const busy = library.locator('[aria-busy="true"]:not(button)')
    await expect(busy, 'the sheet body is busy while the first read runs').toHaveCount(1)
    await expect(skeletonCards(busy)).toHaveCount(SKELETON_CARDS)

    const shapes = await skeletonCards(busy).evaluateAll((shells) =>
      shells.map((shell) => {
        const contentWidth = (el: Element): number => {
          const style = getComputedStyle(el)
          return el.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)
        }
        const bars = [...shell.querySelectorAll('.skeleton')].map((bar) => {
          const box = bar.getBoundingClientRect()
          return {
            width: Math.round(box.width),
            height: Math.round(box.height),
            share: Math.round((box.width / contentWidth(bar.parentElement as Element)) * 100),
          }
        })
        return { border: getComputedStyle(shell).borderTopWidth, bars }
      }),
    )
    for (const shape of shapes) {
      expect(shape.border, 'each skeleton is a bordered card shell').not.toBe('0px')
      expect(shape.bars, 'icon, name, description and version pill bars').toHaveLength(4)
      const [icon, title, description, pill] = shape.bars
      expect({ width: icon.width, height: icon.height }, 'a 14 px icon square').toEqual({ width: 14, height: 14 })
      expect(title.share, 'the name bar fills 40% of its row').toBe(40)
      expect(description.share, 'the description bar fills 80% of its row').toBe(80)
      expect(pill.width, 'a 48 px version pill').toBe(48)
    }

    holding = false
    release()
    await expect(cards(library)).toHaveCount(PAGE_SIZE)
  })

  test('a tag of a Function just published shows in the Tags list at once', async ({ page, request }) => {
    const fnNodeId = 'fn-libp-fresh-tag'
    const freshName = `${FRESH_PREFIX} Fresh`
    const freshTag = `libp-${RUN}-fresh`
    const testId = await createValidTest(request, {
      name: `zz-libp-fresh-tag-${RUN}`,
      nodes: [
        localFunctionNode(fnNodeId, 'Fresh Tag', {
          nodes: [logNode('fresh-log', 'Fresh', "'hello'")],
          edges: [startEdge('fresh-log')],
        }),
      ],
      edges: [startEdge(fnNodeId)],
    })
    const validation = await validateTest(request, testId, 'run')
    expect(validation.errors, JSON.stringify(validation.errors)).toEqual([])
    await openTest(page, testId)

    await test.step('the library reads the tag list before the publish', async () => {
      const tagsRead = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/functions/tags'))
      const library = await openLibrary(page)
      await tagsRead
      await library.getByRole('button', { name: 'Tags', exact: true }).click()
      await expect(page.getByRole('option', { name: LATE_TAG, exact: true })).toBeVisible()
      await expect(page.getByRole('option', { name: freshTag, exact: true })).toHaveCount(0)
      await page.keyboard.press('Escape')
      await library.getByRole('button', { name: 'Close', exact: true }).click()
      await expect(library).toBeHidden()
    })

    await test.step('Publish to Library stores the Function with the new tag', async () => {
      await clickNodeKebabItem(page, fnNodeId, 'Publish to Library')
      const dialog = page.locator('[role="dialog"]', { hasText: 'Publish Function' })
      await expect(dialog).toBeVisible({ timeout: 10_000 })
      await expect(page.locator('[role="menu"]')).toHaveCount(0)
      await dialog.getByTestId('publish-name-input').fill(freshName)
      await dialog.locator('[data-testid="tags-input"] [data-testid="tags-trigger"]').click()
      const tagSearch = page.getByPlaceholder('Search tags…')
      await tagSearch.fill(freshTag)
      await tagSearch.press('Enter')
      await expect(dialog.locator('[data-testid="tags-input"]')).toContainText(freshTag)
      await page.keyboard.press('Escape')
      await dialog.getByRole('button', { name: 'Publish', exact: true }).click()
      await expect(dialog).toBeHidden({ timeout: 10_000 })
      const stored = await request.get(`${BACKEND_URL}/functions?search=${encodeURIComponent(freshName)}&per_page=10`)
      expect(stored.ok(), `GET /functions failed: ${stored.status()}`).toBeTruthy()
      const found = ((await stored.json()).data as Array<{ name: string; tags: string[] }>).find((fn) => fn.name === freshName)
      expect(found?.tags, 'the published Function carries the new tag').toEqual([freshTag])
    })

    const library = await openLibrary(page)
    await library.getByRole('button', { name: 'Tags', exact: true }).click()
    await expect(page.getByRole('option', { name: freshTag, exact: true }), 'the new tag is listed at once').toBeVisible()

    await request.delete(`${BACKEND_URL}/tests/${testId}`)
  })

  test('scrolling loads every Function 25 at a time, with the Loading pill and the refine line in the footer', async ({
    page,
  }) => {
    await openCleanCanvas(page)
    const library = await openLibrary(page)
    expect(await searchLibrary(page, library, PREFIX), 'the fixture owns every match for its prefix').toBe(SEEDED)

    await expect(cards(library), 'one page of 25').toHaveCount(PAGE_SIZE)
    await expect(refineLine(library), 'the refine line names the whole set while more remain').toBeVisible()

    await test.step('the next page shows the Loading pill until it lands', async () => {
      let holding = true
      const release = await holdApiRoute(page, FUNCTIONS_LIST_ROUTE, () => holding)
      await scrollGridToBottom(library)
      await expect(loadingPill(library)).toBeVisible()
      await expect(loadingPill(library)).toHaveAttribute('aria-live', 'polite')
      holding = false
      release()
      await expect(cards(library)).toHaveCount(2 * PAGE_SIZE)
      await expect(loadingPill(library)).toHaveCount(0)
    })

    await test.step('each scroll to the bottom appends one more page until the whole set is loaded', async () => {
      for (const expected of [75, 100, 125, SEEDED]) {
        await scrollGridToBottom(library)
        await expect(cards(library)).toHaveCount(expected)
      }
      await expect(refineLine(library), 'the refine line goes once every match is loaded').toHaveCount(0)
      await expect(loadingPill(library)).toHaveCount(0)
      await expect(cardNames(library).nth(0)).toHaveText(fnName(1))
      await expect(cardNames(library).nth(SEEDED - 1)).toHaveText(fnName(SEEDED))
      const names = await cardNames(library).allInnerTexts()
      expect(names.filter((name) => !name.startsWith(PREFIX)), 'every page kept the search').toEqual([])
    })

    await test.step('Refresh restarts at page 1 and keeps the search', async () => {
      const restarted = libraryPage(page, PREFIX, 1)
      await library.getByTestId('functions-library-refresh-button').click()
      await restarted
      await expect(cards(library)).toHaveCount(PAGE_SIZE)
      await expect(searchBox(library)).toHaveValue(PREFIX)
      await expect(refineLine(library)).toBeVisible()
    })
  })

  test('a tag filter finds a Function past the first page; a search with no match shows the filtered-empty copy', async ({
    page,
  }) => {
    await openCleanCanvas(page)
    const library = await openLibrary(page)
    await expect(cards(library)).toHaveCount(PAGE_SIZE)
    await expect(cardNames(library).filter({ hasText: fnName(SEEDED) }), 'the tagged Function is past the first page').toHaveCount(0)

    const tagsButton = library.getByRole('button', { name: 'Tags', exact: true })
    await tagsButton.click()
    const lateTag = page.getByRole('option', { name: LATE_TAG, exact: true })
    await expect(lateTag, 'the tag list holds the tag of a Function not loaded yet').toBeVisible()

    await test.step('picking the tag lists the one Function that carries it', async () => {
      const filtered = page.waitForResponse((response) => {
        const url = new URL(response.url())
        return FUNCTIONS_LIST_ROUTE(url) && url.searchParams.getAll('tags').join(',').includes(LATE_TAG)
      })
      await lateTag.click()
      await filtered
      await library.getByRole('button', { name: '1 tag', exact: true }).click()
      await expect(lateTag).toHaveCount(0)
      await expect(cards(library)).toHaveCount(1)
      await expect(cardNames(library)).toHaveText([fnName(SEEDED)])
      await expect(library.getByText(/refine your search to narrow down$/)).toHaveCount(0)
    })

    await test.step('a search no Function matches shows the filtered-empty copy', async () => {
      expect(await searchLibrary(page, library, `${PREFIX} no-match`), 'the server finds nothing').toBe(0)
      await expect(library.getByText(FILTERED_EMPTY_COPY, { exact: true })).toBeVisible()
      await expect(cards(library)).toHaveCount(0)
    })
  })
})
