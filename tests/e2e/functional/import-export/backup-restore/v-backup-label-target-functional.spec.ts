/** V-BACKUP-LABEL-TARGET-FUNCTIONAL: each Backup page label changes the choice of its own section (REQ-4.7.20). */

import fs from 'fs'
import os from 'os'
import path from 'path'
import { test, expect, type Locator, type Page } from '../../../helpers/playwright-fixtures'
import { BACKEND_URL } from '../../../helpers/config'

const SCHEDULE_URL = `${BACKEND_URL}/api/backup/schedule`

const createSection = (page: Page): Locator => page.locator('[data-testid="create-backup-section"]')
const periodicSection = (page: Page): Locator => page.locator('[data-testid="periodic-backup-section"]')

/** The label of `section` whose text is exactly `text`, as the DOM holds it before CSS capitalizes it. */
const labelIn = (section: Locator, text: string): Locator => section.locator('label').getByText(text, { exact: true })

async function openBackupPage(page: Page): Promise<void> {
  await page.goto('/settings/backup')
  await expect(page.locator('[data-testid="settings-page"][aria-busy="false"]')).toBeVisible({ timeout: 20_000 })
  await expect(periodicSection(page).locator('[data-testid="entity-checkbox-tests"]')).toBeVisible()
}

test.describe('V-BACKUP-LABEL-TARGET-FUNCTIONAL: Create Backup and Periodic Backup labels', () => {
  let folder = ''

  test.beforeEach(async ({ request }) => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'wave-e2e-label-target-'))
    const response = await request.put(SCHEDULE_URL, {
      data: { enabled: true, cron: '0 3 1 1 *', save_directory: folder },
    })
    expect(response.status(), await response.text()).toBe(200)
  })

  test.afterEach(async ({ request }) => {
    try {
      await request.put(SCHEDULE_URL, { data: { enabled: false } })
    } finally {
      fs.rmSync(folder, { recursive: true, force: true })
    }
  })

  test('a Periodic Backup part label toggles its own checkbox, and a Create Backup label its own', async ({ page }) => {
    await openBackupPage(page)
    const periodicTests = periodicSection(page).locator('[data-testid="entity-checkbox-tests"]')
    const createTests = createSection(page).locator('[data-testid="entity-checkbox-tests"]')
    await expect(periodicTests).toBeChecked()
    await expect(createTests).not.toBeChecked()

    await labelIn(periodicSection(page), 'tests').click()
    await expect(periodicTests, 'the Periodic label unticks the Periodic box').not.toBeChecked()
    await expect(createTests, 'the Create Backup box is untouched').not.toBeChecked()

    await labelIn(createSection(page), 'tests').click()
    await expect(createTests, 'the Create Backup label ticks its own box').toBeChecked()
    await expect(periodicTests, 'the Periodic box is untouched').not.toBeChecked()
  })

  test('a Periodic Backup secret values label picks its own radio, and a Create Backup label its own', async ({
    page,
  }) => {
    await openBackupPage(page)
    const periodicEncrypted = periodicSection(page).locator('[data-testid="secrets-mode-encrypted"]')
    const createEncrypted = createSection(page).locator('[data-testid="secrets-mode-encrypted"]')
    const createMask = createSection(page).locator('[data-testid="secrets-mode-mask"]')
    const periodicMask = periodicSection(page).locator('[data-testid="secrets-mode-mask"]')
    await expect(periodicMask).toBeChecked()
    await expect(createMask).toBeChecked()

    await labelIn(periodicSection(page), 'Keep encrypted').click()
    await expect(periodicEncrypted, 'the Periodic label picks the Periodic radio').toBeChecked()
    await expect(createMask, 'the Create Backup radio is untouched').toBeChecked()

    await labelIn(createSection(page), 'Keep encrypted').click()
    await expect(createEncrypted, 'the Create Backup label picks its own radio').toBeChecked()
    await expect(periodicEncrypted, 'the Periodic radio stays').toBeChecked()
  })
})
