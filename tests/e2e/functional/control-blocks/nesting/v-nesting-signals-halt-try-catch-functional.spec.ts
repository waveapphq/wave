/**
 * V-NESTING-SIGNALS-HALT-TRY-CATCH-FUNCTIONAL: a Halt at depth 2 and 3 inside a Try/Catch, for each scope and status
 * Wireframe: N/A (no visual surface)
 * Design Decisions: N/A
 * REQ: REQ-3.5.1.4, REQ-3.5.1.14, REQ-3.1.1.4
 *
 * One test per cell B2.try-catch.d<2|3>.<scope>.<status>. Every level is a Try/Catch holding its head marker, the next level
 * and an after marker; the last level holds its head marker and the Halt. For a function-scope Halt a top Function wraps the Try/Catch levels.
 * Each Try/Catch has its finally path enabled; the design does not settle whether it runs, so it is not asserted.
 *
 * Pass Criteria (test, suite and regression scope):
 * 1. The graph imports with zero validation errors and run-context validation reports none
 * 2. The run verdict is the Halt status
 * 3. Every head marker runs once: no further iteration or round runs
 * 4. No after marker, top then successor or bookend runs; no untaken slot runs, a catch path included
 * 5. No node is left running; a passed or skipped Halt writes no console ERROR line
 *
 * Pass Criteria (function scope):
 * 1. passed / skipped: the run passes, nothing after the Halt runs inside the halted Function, and everything after
 *    that Function instance runs once, the bookend included
 * 2. failed: the run fails and nothing after the Halt runs anywhere
 * 3. No node is left running; a passed or skipped Halt writes no console ERROR line
 */

import { test } from '../../../helpers/playwright-fixtures'
import { CELL_TIMEOUT_MS, haltCellPlans, haltDescribeTitle, runHaltCell } from '../../../integration/control-blocks/nesting/halt-cells'
import { deleteCellEntities } from '../../../integration/control-blocks/nesting/nesting-harness'
import { deleteSignalCellEntities } from '../../../integration/control-blocks/nesting/signal-cell-open'

test.describe(haltDescribeTitle('try-catch'), () => {
  test.afterEach(async ({ request }, testInfo) => deleteCellEntities(request, testInfo))
  test.afterEach(async ({ request }, testInfo) => deleteSignalCellEntities(request, testInfo))
  for (const plan of haltCellPlans('try-catch')) {
    test(plan.title, async ({ page }) => {
      test.setTimeout(CELL_TIMEOUT_MS)
      await runHaltCell(page, plan)
    })
  }
})
