/** V-PROFILE-PARAMETER-NAME-VALIDATION: a profile parameter name follows the variable name rules (REQ-4.7.4). */

import { test, expect, type Page } from '../../../helpers/playwright-fixtures'
import { ensureEnvironment } from '../../../helpers/config'
import { openProfileCreateDialog } from '../../../helpers/profiles'

async function openProfileCreateAndAddParameter(page: Page) {
  const dialog = await openProfileCreateDialog(page)

  // Add a parameter row.
  await dialog.locator('[data-testid="add-parameter-btn"]').click()
  return dialog
}

function nameField(dialog: ReturnType<Page['locator']>, rowIndex = 0) {
  return dialog
    .locator('textarea[aria-label="Parameter name"]')
    .nth(rowIndex)
}

test.describe('V-PROFILE-PARAMETER-NAME-VALIDATION: profile parameter name follows variable rules', () => {
  test.beforeEach(async ({ page }) => {
    // Create Profile opens only once an environment exists.
    await ensureEnvironment(page.request)
    await page.goto('/')
    await page.evaluate(() => localStorage.clear())
  })

  test('S1: parameter name caps at 64 with destructive counter at the cap', async ({
    page,
  }) => {
    const dialog = await openProfileCreateAndAddParameter(page)
    const name = nameField(dialog)
    await expect(name).toBeVisible()
    await expect(name).toHaveAttribute('maxlength', '64')

    await name.fill('a'.repeat(70))
    expect((await name.inputValue()).length).toBe(64)

    const counter = dialog.locator('span[aria-live="polite"]').last()
    await expect(counter).toBeVisible()
    await expect(counter).toHaveAttribute('data-state', 'destructive')
    await expect(counter).toHaveText('64/64')
  })

  test('S2: invalid identifier (space) shows inline pattern error', async ({ page }) => {
    const dialog = await openProfileCreateAndAddParameter(page)
    const name = nameField(dialog)

    await name.fill('bad name')
    await expect(
      dialog.getByText(/letter\/underscore/i).first(),
    ).toBeVisible()
  })

  test('S3: Python keyword shows inline keyword error', async ({ page }) => {
    const dialog = await openProfileCreateAndAddParameter(page)
    const name = nameField(dialog)

    await name.fill('class')
    await expect(dialog.getByText(/Python keyword/i).first()).toBeVisible()
  })

  test('S4: reserved namespace name shows inline namespace error', async ({ page }) => {
    const dialog = await openProfileCreateAndAddParameter(page)
    const name = nameField(dialog)

    await name.fill('suite')
    await expect(
      dialog.getByText(/reserved for namespace access/i).first(),
    ).toBeVisible()
  })

  test('S5: two rows with the same valid name shows duplicate error on the second row', async ({
    page,
  }) => {
    const dialog = await openProfileCreateAndAddParameter(page)
    await nameField(dialog, 0).fill('shared_param')

    // Add a second parameter row.
    await dialog.locator('[data-testid="add-parameter-btn"]').click()
    await nameField(dialog, 1).fill('shared_param')

    await expect(
      dialog.getByText(/A variable with this name already exists/i).first(),
    ).toBeVisible()
  })

  test('S6: empty name on a fresh row stays quiet until Create, then shows "Name is required"', async ({
    page,
  }) => {
    const dialog = await openProfileCreateAndAddParameter(page)
    await expect(nameField(dialog)).toBeVisible()

    // With the required profile fields filled, only the hidden empty parameter name is left.
    await dialog.locator('#name').fill('required_name_profile')
    await dialog.locator('[data-testid="type-selector"]').click()
    await page.getByRole('listbox').locator('[role="option"]', { hasText: /^custom$/i }).click()
    await expect(nameField(dialog)).toHaveValue('')
    const create = dialog.getByRole('button', { name: /Create$/i })
    await expect(dialog.getByText(/Name is required/i)).toHaveCount(0)
    await expect(create).toBeEnabled()

    // An unnamed parameter would be dropped on save, so Create shows the error and creates nothing.
    await create.click()
    await expect(dialog.getByText(/Name is required/i).first()).toBeVisible()
    await expect(dialog).toBeVisible()
    await expect(create).toBeDisabled()

    await nameField(dialog).fill('named')
    await expect(dialog.getByText(/Name is required/i)).toHaveCount(0)
    await expect(create).toBeEnabled()
  })

  test('S7: trailing whitespace shows whitespace error and disables Create', async ({
    page,
  }) => {
    const dialog = await openProfileCreateAndAddParameter(page)

    // Fill required profile fields so Create is gated only by the parameter.
    await dialog.locator('#name').fill('whitespace_profile')
    await dialog.locator('[data-testid="type-selector"]').click()
    await page.getByRole('listbox').locator('[role="option"]', { hasText: /^custom$/i }).click()

    await nameField(dialog).fill('myvar ')
    await expect(
      dialog.getByText(/cannot have leading or trailing whitespace/i).first(),
    ).toBeVisible()

    await expect(
      dialog.getByRole('button', { name: /Create$/i }),
      'Create button should be disabled when a parameter name has trailing whitespace',
    ).toBeDisabled()

    // Removing the trailing space clears the error and re-enables Create.
    await nameField(dialog).fill('myvar')
    await expect(
      dialog.getByText(/cannot have leading or trailing whitespace/i),
    ).toHaveCount(0)
    await expect(
      dialog.getByRole('button', { name: /Create$/i }),
    ).toBeEnabled()
  })

  test('S8: leading whitespace shows whitespace error', async ({ page }) => {
    const dialog = await openProfileCreateAndAddParameter(page)

    await nameField(dialog).fill(' myvar')
    await expect(
      dialog.getByText(/cannot have leading or trailing whitespace/i).first(),
    ).toBeVisible()
  })
})
