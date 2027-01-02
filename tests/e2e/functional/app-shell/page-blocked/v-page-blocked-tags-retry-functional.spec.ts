/** V-PAGE-BLOCKED-TAGS-RETRY: recovery re-runs the tags read, never replays a stored reason (LIST-24, LIST-20, LIST-16). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { countApiFetches, failApiRoute, type ApiFailure } from '../../../helpers/api-route'
import {
  ENVIRONMENTS_LIST_ROUTE,
  ENVIRONMENT_TAGS_ROUTE,
  REGRESSION_TAGS_ROUTE,
  SUITE_TAGS_ROUTE,
  blockedCard,
  blockedTitle,
  expectNotBlocked,
  openBlockedDetails,
  retryBlockedPage,
  startAtRoot,
} from '../../../helpers/page-block'
import { holdsFor } from '../../../helpers/workbench'
import { ensureEnvironment } from '../../../helpers/config'
import { deleteEntities, seedRegression, seedSuite, uniqueName } from '../../../helpers/tracked-run'

const STALE_DETAIL = 'Tag index unavailable'
const STALE_REQUEST_ID = 'pblk-tags-stale-0001'
const FRESH_DETAIL = 'Tag index still unavailable (fresh)'
const FRESH_REQUEST_ID = 'pblk-tags-fresh-0002'

interface FailState {
  listFailing: boolean
  tagsFailure: ApiFailure | null
}

/** Land on the section with both reads failing and its error state up. */
async function startWithBothFailing(
  page: Page,
  state: FailState,
): Promise<() => number> {
  await startAtRoot(page)
  await failApiRoute(page, ENVIRONMENTS_LIST_ROUTE, () =>
    state.listFailing ? { detail: 'Record store unavailable' } : null,
  )
  await failApiRoute(page, ENVIRONMENT_TAGS_ROUTE, () => state.tagsFailure)
  const tagReads = countApiFetches(page, ENVIRONMENT_TAGS_ROUTE)

  await page.goto('/settings/environments')
  await expect(page.getByTestId('environments-error')).toBeVisible({ timeout: 20000 })
  await expect.poll(() => tagReads(), { timeout: 10000 }).toBe(1)
  await expectNotBlocked(page)
  return tagReads
}

function sectionTryAgain(page: Page) {
  return page.getByTestId('environments-error').getByRole('button', { name: 'Try Again' })
}

test.describe('V-PAGE-BLOCKED-TAGS-RETRY: no stored reason survives a recovery', () => {
  // The recovered list shows its table only with an environment to list.
  test.beforeAll(async ({ request }) => {
    await ensureEnvironment(request)
  })

  test('primary recovery re-runs a hidden tags read instead of replaying it', async ({
    page,
  }) => {
    const state: FailState = {
      listFailing: true,
      tagsFailure: { detail: STALE_DETAIL, requestId: STALE_REQUEST_ID },
    }
    const tagReads = await startWithBothFailing(page, state)

    state.listFailing = false
    state.tagsFailure = null
    await sectionTryAgain(page).click()

    await expect(page.getByTestId('environments-table')).toBeVisible({ timeout: 20000 })
    // Nothing may be replayed from the failed first load: the tags read re-ran and succeeded.
    await holdsFor(page, 2000, async () => {
      expect(
        await blockedCard(page).allInnerTexts(),
        'the recovered page carries a card from the earlier load',
      ).toEqual([])
      expect(tagReads(), 'the recovery must re-run the tags read').toBe(2)
    })
    await expectNotBlocked(page)
  })

  test('the reason shown after recovery is fresh, never the stored one', async ({ page }) => {
    const state: FailState = {
      listFailing: true,
      tagsFailure: { detail: STALE_DETAIL, requestId: STALE_REQUEST_ID },
    }
    const tagReads = await startWithBothFailing(page, state)

    state.listFailing = false
    state.tagsFailure = { detail: FRESH_DETAIL, requestId: FRESH_REQUEST_ID }
    await sectionTryAgain(page).click()

    await expect(blockedCard(page)).toBeVisible({ timeout: 20000 })
    await expect(blockedTitle(page)).toHaveText('Could not load tags')
    // The card must carry the attempt just made, not the remembered one.
    const panel = await openBlockedDetails(page)
    await expect(panel).toContainText(FRESH_DETAIL)
    await expect(panel).toContainText(FRESH_REQUEST_ID)
    await expect(panel).not.toContainText(STALE_REQUEST_ID)
    expect(tagReads(), 'the recovery must re-run the tags read').toBe(2)
  })
})

test.describe('V-PAGE-BLOCKED-TAGS-RETRY: the tags of a Regression page and a Suite page', () => {
  const made = { suites: [] as string[], regressions: [] as string[] }

  test.afterAll(async ({ request }) => {
    await deleteEntities(request, made)
  })

  for (const what of ['Suite', 'Regression'] as const) {
    test(`a ${what} page whose tags fail blocks over the loaded page and recovers with Try Again`, async ({ page, request }) => {
      const name = uniqueName(`PBLK tags ${what}`)
      const suite = await seedSuite(request, what === 'Suite' ? name : uniqueName('PBLK tags member'), [])
      made.suites.push(suite)
      const id = what === 'Suite' ? suite : await seedRegression(request, name, [suite])
      if (what === 'Regression') made.regressions.push(id)
      let failing = true
      await startAtRoot(page)
      const route = what === 'Suite' ? SUITE_TAGS_ROUTE : REGRESSION_TAGS_ROUTE
      await failApiRoute(page, route, () => (failing ? { detail: STALE_DETAIL, requestId: STALE_REQUEST_ID } : null))
      const tagReads = countApiFetches(page, route)

      await page.goto(`/${what.toLowerCase()}s/${id}`)
      await expect(blockedCard(page), 'the page blocks').toBeVisible({ timeout: 20000 })
      await expect(blockedTitle(page)).toHaveText('Could not load tags')
      await expect(page.getByTestId(`${what.toLowerCase()}-detail-page`), 'over the loaded page').toContainText(name)
      const panel = await openBlockedDetails(page)
      await expect(panel).toContainText(STALE_DETAIL)
      await expect(panel).toContainText(STALE_REQUEST_ID)

      failing = false
      const before = tagReads()
      await retryBlockedPage(page)
      await expectNotBlocked(page)
      expect(tagReads(), 'Try Again reads the tags again').toBe(before + 1)
      await page.getByTestId('edit-details-btn').click()
      await expect(page.getByRole('dialog', { name: `Edit ${what} Details`, exact: true })).toBeVisible()
    })
  }
})
