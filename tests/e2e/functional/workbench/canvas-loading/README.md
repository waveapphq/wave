# V-CANVAS-LOADING-FUNCTIONAL: Opening a Running or Another Test

No Draft Workflow frame shows before a running Test's canvas, and the breadcrumb never shows another Test while one opens (REQ-3.1.1.12.4, REQ-5.2.1.25).

## Prerequisites

- Backend and frontend on the shard's ports; no external service
- Each test seeds its own Delay Test (and a Suite for View Running) through the API

## Steps

1. Record every painted frame of the breadcrumb, status chip, loading cover and canvas
2. View Running on a running suite run; Re-run from the Executions list; reload during a Workbench run
3. Open a second Test from the Tests list while its read is held

## Validation

- No frame shows Draft Workflow or an uncovered empty canvas before the running Test's Block
- While the second Test loads, the test segment is a skeleton, no frame shows the first Test's name, and the chip stays Idle
