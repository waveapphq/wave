// V-SET-01-EMPTY: Settings, Environments on a fresh WAVE lists only Local (REQ-4.7.10)

import { test, expect, type Page } from '../../helpers/playwright-fixtures'

async function openEnvironments(page: Page): Promise<void> {
  await page.goto('/settings/environments')
  await page.waitForSelector('[data-testid="settings-page"]', { state: 'visible' })
  await page.waitForSelector('[data-testid="settings-page"][aria-busy="false"]', {
    state: 'attached',
  })
  await expect(page.getByTestId('environments-tab')).toBeVisible()
}

test.describe('V-SET-01-EMPTY: Environments on a fresh WAVE', () => {
  test('V-SET-01-E1: a fresh WAVE lists only Local and shows no empty state', async ({ page }) => {
    await openEnvironments(page)

    const rows = page.getByTestId('environment-row')
    await expect(rows, 'a fresh WAVE has exactly one Environment').toHaveCount(1)
    const local = rows.first()
    await expect(local.getByTestId('environment-name')).toHaveText('Local')
    await expect(local.getByTestId('environment-description')).toHaveText('-')
    await expect(local.getByTestId('environment-usage')).toHaveText('0 profiles')
    await expect(page.getByTestId('pagination-item-count')).toHaveText(
      'Showing 1-1 of 1 environments'
    )

    await expect(page.getByTestId('environments-empty')).toHaveCount(0)
    await expect(page.getByText('No environments yet')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Create your first environment' })).toHaveCount(0)
  })

  test('V-SET-01-E2: a search that matches nothing shows the filter text', async ({ page }) => {
    await openEnvironments(page)

    await page.getByPlaceholder(/^Search environments/).fill('zz-no-environment-matches')

    await expect(page.getByText('No environments match your filters')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Create your first environment' })).toHaveCount(0)
  })

  test('V-SET-01-E3: section nav works on a fresh WAVE', async ({ page }) => {
    await openEnvironments(page)

    const nav = page.locator('[data-testid="settings-nav"]')
    // The collapsed Network group is a button that opens it.
    await expect(nav.getByRole('link'), 'seven section entries, each a link').toHaveCount(7)
    await expect(nav.getByRole('button'), 'the Network toggle').toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Network', exact: true })).toBeVisible()

    await page.locator('[data-testid="settings-nav-about"]').click()

    await expect(page.locator('[data-testid="about-tab"]'), 'About tab should be accessible').toBeVisible()
  })
})
