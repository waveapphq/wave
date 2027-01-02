/** V-CANVAS-LANES-FUNCTIONAL: single-exit Network, Remote, Database and System blocks wired through the canvas (CANVAS-51, REQ-3.1.1.1, REQ-3.1.1.2). */

import { test } from '../../../helpers/playwright-fixtures'
import { LANE_VIEWPORT, wireSingleExits } from './lanes-helpers'
import { PLUGINS_A } from './single-exit-blocks'

test.use({ viewport: LANE_VIEWPORT })

test.describe('V-CANVAS-LANES-FUNCTIONAL: single exit, Network to System', () => {
  test('a drop under each block links its one exit once, and the saved Test keeps that link', async ({
    page,
    request,
  }) => {
    await wireSingleExits(page, request, 'single exit A', PLUGINS_A)
  })
})
