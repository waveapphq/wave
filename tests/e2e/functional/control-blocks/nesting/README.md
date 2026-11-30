# Nesting Functional Tests

Functional E2E coverage for nesting (REQ-3.1.1.4). The specs of this folder need no service. What the suite
proves, its structure, where a cell runs, the graph builder, the cell harness and the specs that need a service
are in `integration/control-blocks/nesting/README.md`.

The cell modules here are `parallel-signal-cells.ts` and `reload-cells.ts`.

## Signal cells in the other branch slots, Function isolation, lane limits

| Spec file | Cell ids | Cells | Cell module |
|---|---|---|---|
| `v-nesting-signals-break-continue-branches-functional.spec.ts` | `B1.<for\|for-each\|while>.<else-branch\|default\|assert-fail>.<break\|continue>.<nearest\|outer>` | 36 | `integration/control-blocks/nesting/break-continue-cells.ts` (`breakContinueCellPlans` with `BRANCH_SIGNAL_SLOTS`) |
| `v-nesting-signals-variables-functions-functional.spec.ts` | `B7.fn-by-value.lanes`, `B7.fn-concurrent.lanes` | 2 | `integration/control-blocks/nesting/variable-cells.ts` (`laneIsolationCellPlans`) |
| `v-nesting-signals-parallel-lane-limit-functional.spec.ts` | `B5.<for-body\|for-each-body\|while-body\|try\|catch\|finally>.lane-time-limit` | 6 | `parallel-signal-cells.ts` (`laneTimeLimitPlans`) |
| `v-nesting-signals-failure-reload-functional.spec.ts` | `R.for-body.<if-branch\|assert-fail>.fails-in-branch`, `R.try.if-branch.fails-in-branch`, `R.for-body.if-branch.fails-after-rejoin` | 4 | `reload-cells.ts` (`reloadPlans`) |

- B1: the else branch and the Assert fail leg assert the same outcome as the if branch and the pass leg; the
  Switch/Case default cells record a refusal or the run and assert only that no node is left running.
- B7 by-value: lane 1 runs a Function Block whose Function prints its input, holds 4 s and prints it again while
  lane 2 writes the bound Test variable after 1.5 s. B7 concurrent: one library Function on a Function Block in each
  lane with different inputs and output bindings (`uses.of`).
- B5 lane limit: a 1 s limit on lane 1 only, no section limit, over a 5 s Delay.
- R: an If/Else if branch or a split Assert fail branch in a For Loop body or a Try/Catch try path; a marker runs in
  the branch and a Block fails in the branch or after the branch rejoins. The routed branch edge is stored before its
  sibling. The cell runs on the canvas whatever `cellSurface` says, reads the stored block states from
  `GET /workbench/session`, reloads the page and checks that the marker paints success, the failing Block failed and
  the marker the failure cut off skipped, both during the run and after the reload.

## Halt and Parallel cells

| Spec file | Cell ids | Cells | Cell module | What it proves |
|---|---|---|---|---|
| `v-nesting-signals-halt-<container kind>-functional.spec.ts` (10 files, every kind but Remote Execution) | `B2.<container kind>.d<2\|3>.<function\|test\|suite\|regression>.<passed\|failed\|skipped>` | 24 per file | `integration/control-blocks/nesting/halt-cells.ts` (`haltCellPlans`) | a Halt at depth 2 or 3 ends the run with its status and nothing after it runs; a function-scope Halt ends only its Function unless it fails |
| `v-nesting-signals-parallel-functional.spec.ts` | `B5.<for-body\|for-each-body\|while-body\|try\|catch\|finally>.<lane-failure\|time-limit>` | 12 | `parallel-signal-cells.ts` (`parallelSignalPlans`) | a lane failure or an expired section time limit fails the Parallel, which then ends the loop or routes the Try/Catch path like any failed Block |
