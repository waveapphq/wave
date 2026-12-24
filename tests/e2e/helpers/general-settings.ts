/** The four pages of Settings > General: their paths, menu entries, heading buttons and rows (REQ-5.2.1.42). */

import { expect, type Locator, type Page } from '@playwright/test'

export type GeneralPage = 'Logging' | 'Workbench' | 'Time Zone' | 'Secret Masking'

export const GENERAL_PAGES: readonly GeneralPage[] = ['Logging', 'Workbench', 'Time Zone', 'Secret Masking']

const SLUGS: Readonly<Record<GeneralPage, string>> = {
  Logging: 'logging',
  Workbench: 'workbench',
  'Time Zone': 'time-zone',
  'Secret Masking': 'secret-masking',
}

export const generalPath = (name: GeneralPage): string => `/settings/general/${SLUGS[name]}`
export const generalUrl = (name: GeneralPage): RegExp => new RegExp(`${generalPath(name)}$`)

const menu = (page: Page): Locator => page.getByTestId('settings-sections')

/** The menu entry that opens and closes the General group. */
export const generalGroup = (page: Page): Locator => menu(page).getByRole('button', { name: 'General', exact: true })

/** The menu entry of one General page. */
export const generalNavItem = (page: Page, name: GeneralPage): Locator =>
  menu(page).getByRole('group', { name: 'General', exact: true }).getByRole('button', { name, exact: true })

export const settingsPage = (page: Page): Locator => page.getByTestId('settings-page')

export const generalHeading = (page: Page, name: GeneralPage): Locator =>
  settingsPage(page).getByRole('heading', { level: 2, name, exact: true })

/** Cancel or Save on the page's heading line. */
export const generalButton = (page: Page, name: GeneralPage, button: 'Cancel' | 'Save'): Locator =>
  generalHeading(page, name).locator('xpath=..').getByRole('button', { name: button, exact: true })

export const settingSelect = (page: Page, label: string): Locator =>
  settingsPage(page).getByRole('combobox', { name: label, exact: true })

export const settingSwitch = (page: Page, label: string): Locator =>
  settingsPage(page).getByRole('switch', { name: label, exact: true })

/** Wait until the page shows its values, which is when Save appears. */
export async function expectGeneralLoaded(page: Page, name: GeneralPage): Promise<void> {
  await expect(generalHeading(page, name)).toBeVisible()
  await expect(generalButton(page, name, 'Save')).toBeVisible({ timeout: 15_000 })
}

/** Open one General page by its address. */
export async function openGeneralPage(page: Page, name: GeneralPage): Promise<void> {
  await page.goto(generalPath(name))
  await expectGeneralLoaded(page, name)
}

/** Open one General page from the Settings menu. */
export async function openGeneralFromMenu(page: Page, name: GeneralPage): Promise<void> {
  const item = generalNavItem(page, name)
  if (!(await item.isVisible())) await generalGroup(page).click()
  await item.click()
  await expect(page).toHaveURL(generalUrl(name))
  await expectGeneralLoaded(page, name)
}

export async function chooseSetting(page: Page, label: string, option: string): Promise<void> {
  const select = settingSelect(page, label)
  await select.click()
  await page.getByRole('option', { name: option, exact: true }).click()
  await expect(select).toHaveText(option)
}

export async function toggleSetting(page: Page, label: string, on: boolean): Promise<void> {
  const toggle = settingSwitch(page, label)
  await expect(toggle).toBeChecked({ checked: !on })
  await toggle.click()
  await expect(toggle).toBeChecked({ checked: on })
}
