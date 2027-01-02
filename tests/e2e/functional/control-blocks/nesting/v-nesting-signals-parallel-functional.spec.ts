/** V-NESTING-SIGNALS-PARALLEL-FUNCTIONAL: a Parallel lane failure and a Parallel time limit inside loops and Try/Catch paths (REQ-3.2.3.7, REQ-3.2.3.8, REQ-3.2.2.6, REQ-3.2.2.10). */

import { test } from '../../../helpers/playwright-fixtures'
import { deleteCellEntities } from '../../../integration/control-blocks/nesting/nesting-harness'
import {
  PARALLEL_SIGNAL_DESCRIBE,
  parallelSignalPlans,
  runParallelSignalCell,
} from './parallel-signal-cells'
import { recordRuns } from '../../../helpers/log-reader'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

test.describe(PARALLEL_SIGNAL_DESCRIBE, () => {
  test.afterEach(async ({ request }, testInfo) => deleteCellEntities(request, testInfo))
  for (const plan of parallelSignalPlans()) {
    test(plan.title, async ({ page }) => {
      await runParallelSignalCell(page, plan)
    })
  }
})
