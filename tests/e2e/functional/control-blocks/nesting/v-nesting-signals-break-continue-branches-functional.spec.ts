/** V-NESTING-SIGNALS-BREAK-CONTINUE-BRANCHES-FUNCTIONAL: Break and Continue in the If/Else else branch, the Switch/Case default and the split Assert fail leg inside each loop kind (REQ-3.5.1.2, REQ-3.5.1.3, REQ-3.5.0.9, REQ-3.1.1.4). */

import { test } from '../../../helpers/playwright-fixtures'
import {
  BRANCH_SIGNAL_SLOTS,
  breakContinueCellPlans,
  breakContinueDescribeTitle,
  runBreakContinueCell,
  type LoopKind,
} from '../../../integration/control-blocks/nesting/break-continue-cells'
import { deleteCellEntities } from '../../../integration/control-blocks/nesting/nesting-harness'
import { deleteSignalCellEntities } from '../../../integration/control-blocks/nesting/signal-cell-open'
import { recordRuns } from '../../../helpers/log-reader'

test.beforeEach(async ({ page }) => {
  await recordRuns(page)
})

const LOOPS: readonly LoopKind[] = ['for', 'for-each', 'while']

for (const loop of LOOPS) {
  test.describe(breakContinueDescribeTitle(loop), () => {
    test.afterEach(async ({ request }, testInfo) => deleteCellEntities(request, testInfo))
    test.afterEach(async ({ request }, testInfo) => deleteSignalCellEntities(request, testInfo))
    for (const plan of breakContinueCellPlans(loop, BRANCH_SIGNAL_SLOTS)) {
      test(plan.title, async ({ page }) => {
        await runBreakContinueCell(page, plan)
      })
    }
  })
}
