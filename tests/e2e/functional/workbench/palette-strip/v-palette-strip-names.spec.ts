/** V-PALETTE-STRIP-NAMES: the six buttons of the closed palette strip carry the names of their tooltips (REQ-5.2.1.32). */

import { test, expect } from '../../../helpers/playwright-fixtures'
import { waitForCanvasLoad } from '../../../helpers/canvas'
import { BACKEND_URL } from '../../../helpers/config'
import { waitForTooltipText } from '../../../helpers/tooltip-wait'

const NAMES = [
  { testId: 'palette-icon-search', name: 'Search' },
  { testId: 'palette-icon-recent', name: 'Recent' },
  { testId: 'palette-icon-most-used', name: 'Most Used' },
  { testId: 'palette-icon-controls', name: 'Controls' },
  { testId: 'palette-icon-plugins', name: 'Plugins' },
  { testId: 'palette-icon-library', name: 'Function Lib' },
]

test('each button of the closed strip is named as its tooltip', async ({ page, request }) => {
  await request.delete(`${BACKEND_URL}/workbench/session`)
  await page.goto('/workbench')
  await waitForCanvasLoad(page)
  const palette = page.getByTestId('block-palette')
  const collapse = page.getByTestId('palette-collapse-button')
  if ((await palette.getAttribute('data-state')) !== 'collapsed') await collapse.click()
  await expect(palette).toHaveAttribute('data-state', 'collapsed')

  for (const { testId, name } of NAMES) {
    const button = palette.getByRole('button', { name, exact: true })
    await expect(button, `one button named ${name}`).toHaveCount(1)
    await expect(button).toHaveAttribute('data-testid', testId)
    await button.hover()
    await waitForTooltipText(page, name, `${name} tooltip`, 5_000)
    await page.mouse.move(0, 0)
  }
})
