/** Runtime Options, the options menu for Run and Debug, and the choices and lines shared by the menus that hold defaults (REQ-3.2.1.2). */

import { expect, type Locator, type Page } from '@playwright/test'

export type RuntimeOption = 'Reset State on Run' | 'Pause on Errors' | 'Pause on First Block'

export const runtimeOptionsButton = (page: Page): Locator =>
  page.getByTestId('canvas-toolbar').getByRole('button', { name: 'Runtime Options', exact: true })

export const runtimeOptionsMenu = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Runtime Options', exact: true })

export const runtimeOption = (page: Page, option: RuntimeOption): Locator =>
  runtimeOptionsMenu(page).getByRole('checkbox', { name: option, exact: true })

export const logLevelSelect = (page: Page): Locator =>
  runtimeOptionsMenu(page).getByRole('combobox', { name: 'Log Level', exact: true })

/** Open Runtime Options when it is closed. */
export async function openRuntimeOptions(page: Page): Promise<Locator> {
  const menu = runtimeOptionsMenu(page)
  await expect(runtimeOptionsButton(page)).toBeVisible()
  if (!(await menu.isVisible())) await runtimeOptionsButton(page).click()
  await expect(menu).toBeVisible()
  return menu
}

export async function closeRuntimeOptions(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(runtimeOptionsMenu(page)).toHaveCount(0)
}

/** Set one option of the open canvas and close the menu again. */
export async function setRuntimeOption(page: Page, option: RuntimeOption, on: boolean): Promise<void> {
  await openRuntimeOptions(page)
  const box = runtimeOption(page, option)
  if ((await box.isChecked()) !== on) await box.click()
  await expect(box).toBeChecked({ checked: on })
  await closeRuntimeOptions(page)
}

/** Set the Log Level of the open canvas, the lowest level its runs write from the next line on. */
export async function setLogLevel(page: Page, level: string): Promise<void> {
  await openRuntimeOptions(page)
  const select = logLevelSelect(page)
  await select.click()
  await page.getByRole('option', { name: level, exact: true }).click()
  await expect(select).toHaveText(level)
  await closeRuntimeOptions(page)
}

/** Check what the open canvas's options stand at. */
export async function expectRuntimeOptions(
  page: Page,
  expected: Partial<Record<RuntimeOption, boolean>> & { level?: string },
): Promise<void> {
  const { level, ...options } = expected
  await openRuntimeOptions(page)
  for (const [option, on] of Object.entries(options)) {
    await expect(runtimeOption(page, option as RuntimeOption), option).toBeChecked({ checked: on })
  }
  if (level !== undefined) await expect(logLevelSelect(page)).toHaveText(level)
  await closeRuntimeOptions(page)
}

/** Whether the options button is drawn in the primary blue, as it is once an option is on or the Log Level was changed. */
export async function expectOptionsButtonBlue(page: Page, blue: boolean): Promise<void> {
  const button = runtimeOptionsButton(page)
  await expect(button).toBeVisible()
  await expect
    .poll(
      () =>
        button.evaluate((el) => {
          const probe = document.createElement('span')
          probe.style.color = 'var(--primary)'
          document.body.append(probe)
          const primary = getComputedStyle(probe).color
          probe.remove()
          return getComputedStyle(el.querySelector('svg') ?? el).color === primary
        }),
      { message: `the options button is ${blue ? '' : 'not '}blue` },
    )
    .toBe(blue)
}
