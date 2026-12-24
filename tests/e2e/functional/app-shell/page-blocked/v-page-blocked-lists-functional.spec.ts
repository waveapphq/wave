/** V-PAGE-BLOCKED-LISTS: every non-primary read on a list page blocks that page (LIST-10, LIST-14, LIST-16, LIST-19). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { ensureEnvironment } from '../../../helpers/config'
import { failApiRoute, type ApiUrlMatcher } from '../../../helpers/api-route'
import {
  ENVIRONMENT_NAMES_ROUTE,
  ENVIRONMENT_TAGS_ROUTE,
  FUNCTION_TAGS_ROUTE,
  PROFILE_TAGS_ROUTE,
  PROFILE_TYPES_ROUTE,
  REGRESSION_TAGS_ROUTE,
  SUITE_TAGS_ROUTE,
  TEST_TAGS_ROUTE,
  blockedCard,
  blockedTitle,
  expectBlockedWith,
  expectSurfaceLive,
  isRouteContentInert,
  openBlockedDetails,
  retryBlockedPage,
  startAtRoot,
} from '../../../helpers/page-block'

const FAILURE_DETAIL = 'Supporting read refused'

const TYPES_DETAIL = 'Profile type registry unavailable'
const TYPES_REQUEST_ID = 'pblk-types-3333-cccc'
const TAGS_DETAIL = 'Tag index unavailable'
const TAGS_REQUEST_ID = 'pblk-tags-5555-eeee'
const ENVS_DETAIL = 'Environment registry unavailable'
const ENVS_REQUEST_ID = 'pblk-envs-4444-dddd'

interface ListCase {
  /** The route the page lives at. */
  route: string
  /** The supporting read forced to fail. */
  read: ApiUrlMatcher
  /** The exact title the card must carry. */
  title: string
}

/** Block the page on one failed supporting read, leave through the sidebar, come back to it still failing, then recover it with Try Again. */
async function driveBlockedListPage(page: Page, listCase: ListCase): Promise<void> {
  let failing = true
  await startAtRoot(page)
  await failApiRoute(page, listCase.read, () => (failing ? { detail: FAILURE_DETAIL } : null))

  await page.goto(listCase.route)
  await expectBlockedWith(page, listCase.title)

  // Leaving is the way out, so the sidebar must still work while blocked.
  const dashboardLink = page.locator('[data-testid="sidebar"] a[href="/dashboard"]')
  await expect(dashboardLink, 'sidebar link must be usable while blocked').toBeEnabled()
  await dashboardLink.click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(blockedCard(page), 'the block must not follow the user').toHaveCount(0)

  // Back to the still-failing page: it blocks again rather than degrading.
  await page.goto(listCase.route)
  await expectBlockedWith(page, listCase.title)

  failing = false
  await retryBlockedPage(page)
  await expect(blockedCard(page)).toHaveCount(0)
  await expectSurfaceLive(page)
}

test.describe('V-PAGE-BLOCKED-LISTS: a failed supporting read blocks its list page', () => {
  test.beforeAll(async ({ request }) => {
    await ensureEnvironment(request)
  })

  test('L1: Profiles blocks when the profile types read fails', async ({ page }) => {
    await driveBlockedListPage(page, {
      route: '/profiles',
      read: PROFILE_TYPES_ROUTE,
      title: 'Could not load profile types',
    })
  })

  test('L2: Suites blocks when the tag read fails', async ({ page }) => {
    await driveBlockedListPage(page, {
      route: '/suites',
      read: SUITE_TAGS_ROUTE,
      title: 'Could not load tags',
    })
  })

  test('L3: Functions blocks when the tag read fails', async ({ page }) => {
    await driveBlockedListPage(page, {
      route: '/functions',
      read: FUNCTION_TAGS_ROUTE,
      title: 'Could not load tags',
    })
  })

  test('L4: Settings > Environments blocks when the tag read fails', async ({ page }) => {
    await driveBlockedListPage(page, {
      route: '/settings/environments',
      read: ENVIRONMENT_TAGS_ROUTE,
      title: 'Could not load tags',
    })
  })

  test('L5: three failed reads give one card that names each and keeps every reason', async ({
    page,
  }) => {
    let failing = true
    await startAtRoot(page)
    await failApiRoute(page, PROFILE_TYPES_ROUTE, () =>
      failing ? { detail: TYPES_DETAIL, requestId: TYPES_REQUEST_ID } : null,
    )
    await failApiRoute(page, PROFILE_TAGS_ROUTE, () =>
      failing ? { detail: TAGS_DETAIL, requestId: TAGS_REQUEST_ID } : null,
    )
    await failApiRoute(page, ENVIRONMENT_NAMES_ROUTE, () =>
      failing ? { detail: ENVS_DETAIL, requestId: ENVS_REQUEST_ID } : null,
    )

    await page.goto('/profiles')
    await expectBlockedWith(page, 'Could not load profile types, tags and environments')

    // No failure is summarized away: the panel carries all three in full.
    const panel = await openBlockedDetails(page)
    await expect(panel).toContainText('profile types')
    await expect(panel).toContainText(TYPES_DETAIL)
    await expect(panel).toContainText(TYPES_REQUEST_ID)
    await expect(panel).toContainText('/profiles/types')
    await expect(panel).toContainText(TAGS_DETAIL)
    await expect(panel).toContainText(TAGS_REQUEST_ID)
    await expect(panel).toContainText('/profiles/tags')
    await expect(panel).toContainText(ENVS_DETAIL)
    await expect(panel).toContainText(ENVS_REQUEST_ID)
    await expect(panel).toContainText('/environments/names')

    // One Try Again recovers all three.
    failing = false
    await retryBlockedPage(page)
    await expect(blockedCard(page)).toHaveCount(0)
    await expectSurfaceLive(page)

    // The environment read really was applied: the create dialog is gated on it.
    const dialog = page.locator('[role="dialog"]').first()
    await expect(async () => {
      if (!(await dialog.isVisible())) {
        await page.getByTestId('new-profile-button').click()
      }
      await expect(dialog).toBeVisible({ timeout: 2000 })
    }).toPass({ timeout: 20000 })
  })

  const DECLARED: Array<[read: ApiUrlMatcher, name: string]> = [
    [PROFILE_TYPES_ROUTE, 'types'],
    [PROFILE_TAGS_ROUTE, 'tags'],
    [ENVIRONMENT_NAMES_ROUTE, 'environments'],
  ]
  for (const failsFirst of ['environments', 'tags', 'types']) {
    test(`L5b: the title names the failed reads in one order when ${failsFirst} fails first`, async ({ page }) => {
      await startAtRoot(page)
      const failed = (read: ApiUrlMatcher) => page.waitForResponse((resp) => resp.request().method() === 'GET' && read(new URL(resp.url())))
      const held: Array<{ read: ApiUrlMatcher; release: () => void }> = []
      let first: ApiUrlMatcher = PROFILE_TYPES_ROUTE
      for (const [read, name] of DECLARED) {
        if (name === failsFirst) first = read
        const release = await failApiRoute(page, read, { detail: FAILURE_DETAIL, held: name !== failsFirst })
        if (name !== failsFirst) held.push({ read, release })
      }
      await Promise.all([failed(first), page.goto('/profiles')])
      await expect(blockedCard(page)).toBeVisible()
      // The last declared read answers next, so only the page's own order can give the title.
      for (const { read, release } of held.reverse()) await Promise.all([failed(read), Promise.resolve().then(release)])
      await expect(blockedTitle(page), 'the order the page declares').toHaveText('Could not load profile types, tags and environments')
      expect(await isRouteContentInert(page)).toBe(true)
    })
  }

  test('L6: Tests blocks when the tag read fails', async ({ page }) => {
    await driveBlockedListPage(page, {
      route: '/tests',
      read: TEST_TAGS_ROUTE,
      title: 'Could not load tags',
    })
  })

  test('L7: Regressions blocks when the tag read fails', async ({ page }) => {
    await driveBlockedListPage(page, {
      route: '/regressions',
      read: REGRESSION_TAGS_ROUTE,
      title: 'Could not load tags',
    })
  })
})
