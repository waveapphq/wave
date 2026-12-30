/** V-PICKER-LATE-ANSWER-FUNCTIONAL: the picker shows the answer to the last search, however late an older one arrives (PICKER-1). */

import { test, expect, type APIRequestContext, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher } from '../../../helpers/api-route'
import { REGRESSION_PAGE, SUITE_PAGE, type MemberPage } from '../../../helpers/member-lists'
import { deleteEntities, seedQuickTest, seedRegression, seedSuite, uniqueName } from '../../../helpers/tracked-run'

const PREFIX = 'zz-picker-late'
const OLDER = `${PREFIX} alpha`
const NEWER = `${PREFIX} beta`

interface Seeded {
  tests: string[]
  suites: string[]
  regression: string
}

let seeded: Seeded

test.beforeAll(async ({ request }) => {
  const tests: string[] = []
  const suites: string[] = []
  for (const what of [OLDER, NEWER]) {
    const testId = await seedQuickTest(request, uniqueName(what))
    tests.push(testId)
    suites.push(await seedSuite(request, uniqueName(what), [testId]))
  }
  const holderSuite = await seedSuite(request, uniqueName(`${PREFIX} holder`), [await quick(request, tests)])
  suites.push(holderSuite)
  seeded = { tests, suites, regression: await seedRegression(request, uniqueName(`${PREFIX} regression`), [holderSuite]) }
})

test.afterAll(async ({ request }) => {
  await deleteEntities(request, { regressions: [seeded.regression], suites: seeded.suites, tests: seeded.tests })
})

async function quick(request: APIRequestContext, tests: string[]): Promise<string> {
  const id = await seedQuickTest(request, uniqueName(`${PREFIX} member`))
  tests.push(id)
  return id
}

/** Hold the answer to the older search until the returned call. */
async function holdOlderAnswer(page: Page, list: string): Promise<{ asked: () => boolean; release: () => Promise<void> }> {
  let asked = false
  let open: () => void = () => undefined
  const released = new Promise<void>((resolve) => (open = resolve))
  let delivered: () => void = () => undefined
  const done = new Promise<void>((resolve) => (delivered = resolve))
  await page.route(apiPathMatcher(`/${list}`), async (route) => {
    if (new URL(route.request().url()).searchParams.get('search') !== OLDER) return route.fallback()
    asked = true
    const response = await route.fetch()
    await released
    await route.fulfill({ response })
    delivered()
  })
  return {
    asked: () => asked,
    release: async () => {
      open()
      await done
    },
  }
}

const PICKERS: Array<{ view: MemberPage; list: string; id: () => string }> = [
  { view: SUITE_PAGE, list: 'tests', id: () => seeded.suites[2] },
  { view: REGRESSION_PAGE, list: 'suites', id: () => seeded.regression },
]

for (const { view, list, id } of PICKERS) {
  test(`the ${list} picker of a ${view.what}: an older, slower answer never replaces the newer one`, async ({ page }) => {
    await page.goto(`/${view.route}/${id()}`)
    await page.getByTestId(view.edit).click()
    await page.getByTestId(view.add).click()
    const modal = page.getByTestId(`${view.picker}-modal`)
    const box = modal.getByTestId(`${view.picker}-search`).locator('input')
    const rows = modal.getByTestId(view.pickerRow)
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    const older = await holdOlderAnswer(page, list)

    await box.fill(OLDER)
    await expect.poll(older.asked, { message: 'the older search was sent' }).toBe(true)
    await box.fill(NEWER)
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText(NEWER)

    await older.release()
    // The read after this one proves that the page has taken the late answer in.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    await expect(rows.filter({ hasText: OLDER }), 'the late answer is dropped').toHaveCount(0)
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText(NEWER)
    await expect(box).toHaveValue(NEWER)
  })
}
