/** V-NESTING-SIGNALS-HALT-FOR-EACH-FUNCTIONAL: a Halt at depth 2 and 3 inside a For Each, for each scope and status (REQ-3.5.1.4, REQ-3.5.1.14, REQ-3.1.1.4). */

import { test } from '../../../helpers/playwright-fixtures'
import { haltCellPlans, haltDescribeTitle, runHaltCell } from '../../../integration/control-blocks/nesting/halt-cells'
import { deleteCellEntities } from '../../../integration/control-blocks/nesting/nesting-harness'
import { deleteSignalCellEntities } from '../../../integration/control-blocks/nesting/signal-cell-open'
import { recordRuns } from '../../../helpers/log-reader'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

test.describe(haltDescribeTitle('for-each'), () => {
  test.afterEach(async ({ request }, testInfo) => deleteCellEntities(request, testInfo))
  test.afterEach(async ({ request }, testInfo) => deleteSignalCellEntities(request, testInfo))
  for (const plan of haltCellPlans('for-each')) {
    test(plan.title, async ({ page }) => {
      await runHaltCell(page, plan)
    })
  }
})
