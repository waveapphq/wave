/** V-NESTING-SIGNALS-VARIABLES-FUNCTIONS-FUNCTIONAL: a Function input passed by value, and one Function called twice at once (REQ-3.1.2.1, REQ-3.2.1.1, REQ-3.2.3.1, REQ-3.2.3.3). */

import { test } from '../../../helpers/playwright-fixtures'
import { deleteCellEntities } from '../../../integration/control-blocks/nesting/nesting-harness'
import {
  LANE_ISOLATION_DESCRIBE,
  laneIsolationCellPlans,
  runLaneIsolationCell,
} from '../../../integration/control-blocks/nesting/variable-cells'
import { recordRuns } from '../../../helpers/log-reader'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

test.describe(LANE_ISOLATION_DESCRIBE, () => {
  test.afterEach(async ({ request }, testInfo) => deleteCellEntities(request, testInfo))
  for (const plan of laneIsolationCellPlans()) {
    test(plan.title, async ({ page }) => {
      await runLaneIsolationCell(page, plan)
    })
  }
})
