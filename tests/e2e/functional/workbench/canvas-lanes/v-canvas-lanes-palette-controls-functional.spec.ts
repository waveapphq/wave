/** V-CANVAS-LANES-FUNCTIONAL: single-exit controls, a Function, and every lane control fresh from the palette (CANVAS-235, SWITCH-6, WAIT-3, PARALLEL-1, REMEX-1, REQ-3.1.1.1, REQ-3.1.1.2, REQ-4.2.5). */

import { test } from '../../../helpers/playwright-fixtures'
import { LANE_VIEWPORT, wirePaletteDefaults, wireSingleExits } from './lanes-helpers'
import { CONTROLS_AND_FUNCTION, LANE_CONTROL_DEFAULTS } from './single-exit-blocks'

test.use({ viewport: LANE_VIEWPORT })

test.describe('V-CANVAS-LANES-FUNCTIONAL: controls fresh from the palette', () => {
  test('single-exit controls and a Function link their one exit once, and the saved Test keeps it', async ({
    page,
    request,
  }) => {
    await wireSingleExits(page, request, 'single exit controls', CONTROLS_AND_FUNCTION)
  })

  test('lane controls with their default settings take links on the lanes they draw, in order', async ({
    page,
    request,
  }) => {
    await wirePaletteDefaults(page, request, LANE_CONTROL_DEFAULTS)
  })
})
