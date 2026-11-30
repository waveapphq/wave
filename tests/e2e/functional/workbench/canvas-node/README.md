# Canvas Node Functional Tests (V-CANVAS-NODE-04, 05 and 12)

Functional coverage for the canvas node: run-state badges and the read-only config-modal contract during run. The other V-CANVAS-NODE specs are in `visual/workbench/` and documented in `visual/workbench/README-canvas-node.md`.

## Prerequisites

No service and no external seed script. Self-seeding tests build their fixtures inline:

- V-04: drops an HTTP plugin with its required `url` parameter unset, then asserts the persistent alert-badge structure (left cluster, body bg-elevated). Its run-state test seeds a failing Assert via POST `/tests` and runs it in the shared E2E environment.
- V-05 and V-12: each seeds a Test with one 5 s Delay via POST `/tests` and runs it in the shared E2E environment.

## Steps (per test ID)

| Test         | Steps                                                                                                    |
|--------------|----------------------------------------------------------------------------------------------------------|
| V-CANVAS-NODE-04 | Drop HTTP without url -> assert alert badge structural (left cluster, body bg-elevated). Run a failing Assert -> FAIL badge and red border, gone after Reset. |
| V-CANVAS-NODE-05 | Run the Delay -> RUNNING badge and the pulsing blue border, gone when the run passes. |
| V-CANVAS-NODE-12 | Open the window of the running Delay -> READ-ONLY, a frozen form, Close and no Save.  |

## Validation

Each test asserts `data-testid`-based selectors defined in the canvas-node source files (`node.tsx`, `node-status-bar.tsx`) and run-state CSS classes from `frontend/src/features/workbench/common/canvas/workflow-node/execution-styles.ts`. The body and bar carry no execution-bg tint - all execution state is communicated through the colored outline and the badge in the bar.
