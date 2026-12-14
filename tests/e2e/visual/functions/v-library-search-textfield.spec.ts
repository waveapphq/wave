/** V-LIBRARY-SEARCH-TEXTFIELD: the Functions Library search is the shared search box, with both its icons (REQ-5.2.1.7). */

import { randomUUID } from 'node:crypto'
import { test, expect, type APIRequestContext } from '../../helpers/playwright-fixtures'
import { waitForCanvasLoad, expandPalette } from '../../helpers/canvas'
import { BACKEND_URL } from '../../helpers/config'
import { publishLibraryFunction } from '../../helpers/fn-seed'

async function createBlankTest(request: APIRequestContext): Promise<string> {
  const resp = await request.post(`${BACKEND_URL}/tests`, {
    data: {
      name: `V-LIBRARY-SEARCH-TEXTFIELD ${Date.now()}-${randomUUID().slice(0, 4)}`,
      version: '1.0.0',
      description: 'Blank Test',
      workflow: { nodes: [], edges: [] },
      variables: {},
    },
  })
  return (await resp.json()).data.id
}

const STAMP = randomUUID().slice(0, 8)
// The unfiltered library loads its first page by name: the leading 0 keeps both cards on it.
const ALPHA = `0 VLIBSEARCH alpha ${STAMP}`
const BETA = `0 VLIBSEARCH beta ${STAMP}`
const functionIds: string[] = []

test.describe('V-LIBRARY-SEARCH-TEXTFIELD (visual)', () => {
  // The library shows its search box only when it holds a published Function.
  test.beforeAll(async ({ request }) => {
    for (const name of [ALPHA, BETA]) {
      functionIds.push((await publishLibraryFunction(request, { name, description: 'V-LIBRARY-SEARCH-TEXTFIELD seed' })).functionId)
    }
  })

  test.afterAll(async ({ request }) => {
    for (const id of functionIds.splice(0)) {
      const gone = await request.delete(`${BACKEND_URL}/functions/${id}?cascade=true`)
      expect(gone.ok(), `DELETE /functions/${id}`).toBeTruthy()
    }
  })

  test('Library search renders as the shared search box: icon at the left, clear button once there is text', async ({
    page,
    request,
  }) => {
    const testId = await createBlankTest(request)
    await page.request.delete(`${BACKEND_URL}/workbench/session`).catch(() => {})
    await page.goto(`/workbench?editTest=${testId}`)
    await page.evaluate(() => localStorage.clear())
    await page.goto(`/workbench?editTest=${testId}`)
    await waitForCanvasLoad(page)

    await expandPalette(page)
    await page.locator('[data-testid="palette-blocks-library-button"]').click()
    const libraryHandle = page.locator('[data-testid="functions-library-drag-handle"]')
    await expect(libraryHandle).toBeVisible({ timeout: 10_000 })
    const card = (name: string) => page.getByTestId('library-card').filter({ hasText: name })
    await expect(card(ALPHA)).toBeVisible()
    await expect(card(BETA)).toBeVisible()

    const search = page.getByRole('searchbox', { name: 'Search Functions', exact: true })
    await expect(search).toBeVisible()
    await expect(search).toHaveAttribute('placeholder', 'Search Functions…')
    const frame = search.locator('xpath=..')
    const clear = page.getByRole('button', { name: 'Clear search', exact: true })
    await expect(frame.locator('svg'), 'an empty box shows the search icon alone').toHaveCount(1)
    await expect(clear).toHaveCount(0)
    const frameBox = (await frame.boundingBox())!
    const iconBox = (await frame.locator('svg').boundingBox())!
    const textStart = await search.evaluate((el) => el.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(el).paddingLeft))
    expect(iconBox.x, 'the search icon is inside the box').toBeGreaterThanOrEqual(frameBox.x)
    expect(iconBox.x + iconBox.width, 'the search icon stands before the text').toBeLessThanOrEqual(textStart)

    await search.fill(ALPHA)
    await expect(card(BETA)).toHaveCount(0)
    await expect(clear).toBeVisible()
    // The Clear Filters button that comes with the text narrows the box.
    const filledBox = (await frame.boundingBox())!
    const clearBox = (await clear.boundingBox())!
    expect(clearBox.x, 'the clear button stands at the right end').toBeGreaterThan(filledBox.x + filledBox.width - 48)
    expect(clearBox.x + clearBox.width, 'the clear button is inside the box').toBeLessThanOrEqual(filledBox.x + filledBox.width)

    await clear.click()
    await expect(search).toHaveValue('')
    await expect(search, 'the cursor stays in the box').toBeFocused()
    await expect(clear).toHaveCount(0)
    await expect(card(BETA), 'the whole library shows again').toBeVisible()
  })
})
