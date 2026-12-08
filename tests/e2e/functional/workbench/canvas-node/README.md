# Canvas Node Functional Tests (V-CANVAS-NODE-04, 05, 12, RUNSTATE-RING and WIDTH)

Functional coverage for the canvas node: run-state badges and the run-state ring, the read-only config-modal contract during run, and the width a Block starts at. The other V-CANVAS-NODE specs are in `visual/workbench/` and documented in `visual/workbench/README-canvas-node.md`.

## Prerequisites

No service and no external seed script. Self-seeding tests build their fixtures inline:

- V-04: drops an HTTP plugin with its required `url` parameter unset, then asserts the persistent alert-badge structure (left cluster, body bg-elevated). Its run-state test seeds a failing Assert via POST `/tests` and runs it in the shared E2E environment.
- V-05 and V-12: each seeds a Test with one 5 s Delay via POST `/tests` and runs it in the shared E2E environment.
- RUNSTATE-RING: seeds a Test with one 4 s Delay named Restart, described "Restart the service remotely", with no stored width.
- WIDTH: publishes a library Function and seeds an empty Test; seeds a Test with one Log under Start; seeds a Test with a Log and a Local Function that store no width.

## Steps (per test ID)

| Test         | Steps                                                                                                    |
|--------------|----------------------------------------------------------------------------------------------------------|
| V-CANVAS-NODE-04 | Drop HTTP without url -> assert alert badge structural (left cluster, body bg-elevated). Run a failing Assert -> FAIL badge and red ring, gone after Reset. |
| V-CANVAS-NODE-05 | Run the Delay -> RUNNING badge and the pulsing blue ring, gone when the run passes. |
| V-CANVAS-NODE-12 | Open the window of the running Delay -> READ-ONLY, a frozen form, Close and no Save.  |
| RUNSTATE-RING | Set a breakpoint on Restart, Debug, Continue, let the run pass; read the text layout and the ring in each state. |
| WIDTH | Drop a Log from the palette, Quick Insert a Log, drop a library Function and a New Function, Save; pan so the one Log's output sits 100 px left of the canvas's right edge, select it and Quick Insert a Log; drop Helm Upgrade, Helm Rollback and Helm Uninstall; open the unsized Test. |

## Validation

- Run states show as a ring element (`node-run-ring-<id>`, `aria-hidden`) outside the card: 2 px in the status color, 3 px amber paused (the breadcrumb's paused dot color); the outer node box carries no border and the run state draws none on it, while the body and status bar keep their 1 px gray border; the name and description sit and break the same idle, paused, running and passed. A paused Block shows no selection halo; a selected Block's halo sits outside the ring.
- A Block placed by hand draws 240 px and saves width 240; a Block Quick Inserted near the right edge ends wholly on screen; the Helm names show whole. A saved Block with no width draws at 160 px, a Function at 192 px.
