/** V-TAG-FILTER-ANY: two picked tags show the rows with either tag on the Functions list, the Functions library and a Regression's Suite table (REQ-5.2.1.36). */

import { randomUUID } from 'node:crypto'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { publishLibraryFunction, releaseWorkbenchOwnership } from '../../../helpers/fn-seed'
import { deleteLibraryFunction } from '../../../helpers/entry-behavior'
import { deleteEntities, seedQuickTest, seedRegression, seedSuite, uniqueName } from '../../../helpers/tracked-run'
import { expandPalette } from '../../../helpers/canvas'
import { openWorkbenchOn } from '../../runs/environment-picker/picker-helpers'

const STAMP = randomUUID().slice(0, 6)
const PREFIX = `zzTF ${STAMP}`
const TAG_A = `zz-tf-alpha-${STAMP}`
const TAG_B = `zz-tf-beta-${STAMP}`
const TAG_C = `zz-tf-gamma-${STAMP}`
/** One entity per tag set: the first two match a pick of TAG_A and TAG_B, the third does not. */
const TAG_SETS = [[TAG_A], [TAG_B, TAG_C], [TAG_C]]

interface Seeded {
  functions: Array<{ id: string; name: string }>
  hostTestId: string
  suites: string[]
  regressionId: string
}

let seeded: Seeded

test.beforeAll(async ({ request }) => {
  const functions: Seeded['functions'] = []
  for (const [i, tags] of TAG_SETS.entries()) {
    const published = await publishLibraryFunction(request, { name: `${PREFIX} ${i + 1}`, tags })
    functions.push({ id: published.functionId, name: published.name })
  }
  const hostTestId = await seedQuickTest(request, uniqueName(`${PREFIX} host`))
  const suites: string[] = []
  for (const tags of TAG_SETS) suites.push(await seedSuite(request, uniqueName(`${PREFIX} suite`), [hostTestId], tags))
  const regressionId = await seedRegression(request, uniqueName(`${PREFIX} regression`), suites)
  seeded = { functions, hostTestId, suites, regressionId }
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { regressions: [seeded.regressionId], suites: seeded.suites, tests: [seeded.hostTestId] })
  for (const fn of seeded.functions) await deleteLibraryFunction(request, fn.id)
})

/** Open a tag popover and pick both tags; every seeded tag must be on offer. */
async function pickTwoTags(page: Page, trigger: Locator): Promise<void> {
  await trigger.click()
  const options = page.getByRole('dialog').getByRole('option')
  for (const tag of [TAG_A, TAG_B, TAG_C]) await expect(options.filter({ hasText: tag }), `the filter offers ${tag}`).toHaveCount(1)
  await options.filter({ hasText: TAG_A }).click()
  await options.filter({ hasText: TAG_B }).click()
  await page.keyboard.press('Escape')
}

test.describe('V-TAG-FILTER-ANY: every tag filter matches any picked tag', () => {
  test('the Functions list shows the Functions with either picked tag', async ({ page }) => {
    await page.goto(`/functions?search=${encodeURIComponent(PREFIX)}`)
    const rows = page.locator('[data-testid="function-row"]')
    await expect(rows, 'the Functions list shows the three seeded Functions').toHaveCount(3, { timeout: 15_000 })
    await pickTwoTags(page, page.getByTestId('filter-tags'))
    await expect(rows, 'the two Functions with either picked tag show').toHaveCount(2)
    await expect(rows.filter({ hasText: seeded.functions[0].name }), 'the Function with the first tag shows').toHaveCount(1)
    await expect(rows.filter({ hasText: seeded.functions[1].name }), 'the Function with the second tag shows').toHaveCount(1)
    await expect(rows.filter({ hasText: seeded.functions[2].name }), 'the Function with neither tag is filtered out').toHaveCount(0)
  })

  test('the Functions library shows the Functions with either picked tag', async ({ page }) => {
    await releaseWorkbenchOwnership(page.request)
    await openWorkbenchOn(page, seeded.hostTestId)
    await expandPalette(page)
    await page.getByTestId('palette-blocks-library-button').click()
    const library = page.getByRole('dialog', { name: 'Functions Library', exact: true, includeHidden: true })
    await expect(library).toBeVisible({ timeout: 10_000 })
    await library.getByLabel('Search Functions').fill(PREFIX)
    const cards = library.getByTestId('library-card')
    await expect(cards, 'the library shows the three seeded Functions').toHaveCount(3, { timeout: 15_000 })

    await pickTwoTags(page, library.getByRole('button', { name: /^Tags$/ }))
    await expect(cards, 'the two Functions with either picked tag show').toHaveCount(2)
    await expect(cards.filter({ hasText: seeded.functions[0].name }), 'the Function with the first tag shows').toHaveCount(1)
    await expect(cards.filter({ hasText: seeded.functions[1].name }), 'the Function with the second tag shows').toHaveCount(1)
    await expect(cards.filter({ hasText: seeded.functions[2].name }), 'the Function with neither tag is filtered out').toHaveCount(0)
  })

  test('a Regression\'s Suite table shows the Suites with either picked tag', async ({ page }) => {
    await page.goto(`/regressions/${seeded.regressionId}`)
    await expect(page.getByTestId('regression-detail-page')).toBeVisible({ timeout: 15_000 })
    const rows = page.locator('[data-testid="suite-row"]')
    await expect(rows, 'the Regression shows its three Suites').toHaveCount(3)
    await pickTwoTags(page, page.getByTestId('filter-tags'))
    const row = (id: string) => page.locator(`[data-testid="suite-row"][data-row-id="${id}"]`)
    await expect(row(seeded.suites[0]), 'the Suite with the first tag shows').toBeVisible()
    await expect(row(seeded.suites[1]), 'the Suite with the second tag shows').toBeVisible()
    await expect(row(seeded.suites[2]), 'the Suite with neither tag is filtered out').toHaveCount(0)
    await expect(rows).toHaveCount(2)
  })
})
