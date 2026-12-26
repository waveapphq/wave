/** V-PAGE-BLOCKED-VERSION-DELETE: a failed reload after a version delete blocks the Function page (LIST-16, LIST-19, REQ-5.2.1.22). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { apiPathMatcher, failApiRoute } from '../../../helpers/api-route'
import { BACKEND_URL } from '../../../helpers/config'
import { addLibraryVersion, publishLibraryFunction } from '../../../helpers/fn-seed'
import { blockedCard, expectBlockedWith, expectNotBlocked, openBlockedDetails, retryBlockedPage } from '../../../helpers/page-block'
import { openToasts } from '../../../helpers/toasts'
import { uniqueName } from '../../../helpers/tracked-run'

const REASON = 'Version index unavailable'
const created: string[] = []

test.afterAll(async ({ request }) => {
  for (const id of created) await request.delete(`${BACKEND_URL}/functions/${id}?cascade=true`).catch(() => undefined)
})

async function deleteVersion(page: Page, version: string): Promise<void> {
  await page.getByTestId(`version-delete-${version}`).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete', exact: true }).click()
}

test.describe('V-PAGE-BLOCKED-VERSION-DELETE: the versions are read again after a delete', () => {
  test('a failed read blocks the page, and Try Again shows the versions that are left', async ({ page, request }) => {
    const fn = await publishLibraryFunction(request, { name: uniqueName('PBLK vers') })
    created.push(fn.functionId)
    await addLibraryVersion(request, fn, { sourceVersion: '1.0.0', targetVersion: '1.1.0' })
    await page.goto(`/functions/${fn.functionId}`)
    await expect(page.getByTestId('version-nav-item-1.1.0')).toBeVisible()
    let failing = true
    await failApiRoute(page, apiPathMatcher(`/functions/${fn.functionId}/versions`), () => (failing ? { detail: REASON } : null))

    await deleteVersion(page, '1.1.0')
    await expect(blockedCard(page), 'the page blocks').toBeVisible()
    await expectBlockedWith(page, 'Could not load versions')
    await expect(await openBlockedDetails(page)).toContainText(REASON)
    await expect(openToasts(page), 'the delete landed, so nothing says it failed').toHaveCount(0)
    const answer = await request.get(`${BACKEND_URL}/functions/${fn.functionId}/versions`)
    expect(((await answer.json()).data.versions as Array<{ version: string }>).map((entry) => entry.version)).toEqual(['1.0.0'])

    await retryBlockedPage(page)
    await expectBlockedWith(page, 'Could not load versions')
    failing = false
    await retryBlockedPage(page)
    await expectNotBlocked(page)
    await expect(page.getByTestId('version-nav-item-1.0.0')).toBeVisible()
    await expect(page.getByTestId('version-nav-item-1.1.0')).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/functions/${fn.functionId}$`))
  })

  test('deleting the only version takes the Function away and leaves for the Functions list', async ({ page, request }) => {
    const fn = await publishLibraryFunction(request, { name: uniqueName('PBLK last') })
    created.push(fn.functionId)
    await page.goto(`/functions/${fn.functionId}`)
    await deleteVersion(page, fn.version)
    await expect(page.getByTestId('functions-page')).toBeVisible()
    await expect(blockedCard(page)).toHaveCount(0)
    expect((await request.get(`${BACKEND_URL}/functions/${fn.functionId}`)).status()).toBe(404)
  })
})
