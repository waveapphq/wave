/** V-NESTING-SIGNALS-FAILURE-RELOAD-FUNCTIONAL: Blocks in a nested branch paint the same during the run and after a reload (REQ-3.2.2.9, REQ-4.3.2). */

import { test } from '../../../helpers/playwright-fixtures'
import { reloadDescribeTitle, reloadPlans, runReloadCell } from './reload-cells'
import { deleteSignalCellEntities } from '../../../integration/control-blocks/nesting/signal-cell-open'
import { recordRuns } from '../../../helpers/log-reader'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

test.describe(reloadDescribeTitle, () => {
  test.afterEach(async ({ request }, testInfo) => deleteSignalCellEntities(request, testInfo))
  for (const plan of reloadPlans()) {
    test(plan.title, async ({ page }) => {
      await runReloadCell(page, plan)
    })
  }
})
