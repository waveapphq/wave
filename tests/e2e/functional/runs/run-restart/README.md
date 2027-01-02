# V-RUN-RESTART-FUNCTIONAL: a run cut off by a restart of WAVE

A run that a restart cuts off reads Stopped, says so once in the Console and keeps its row in the Tests list (REQ-3.2.1.1, REQ-5.2.1.35).

## Prerequisites

No service. Each test starts its own backend with its own data (`helpers/spawn-backend.ts`) and points its tabs at it (`helpers/page-backend.ts`); the shard's backend is not touched. The MCP listener of that backend uses the backend port + 812.

## Steps

1. End WAVE cleanly, and once by killing it, during a person's run with a watching tab, during an assistant's run and while a debug run is paused; start it again on the same data.
2. Kill WAVE while the tab's socket stays open, then press Stop, and Continue on a paused run, before the tab heard of the restart.
3. Kill WAVE during the second Test of a Suite run.

## Validation

- Status Stopped, the running or paused Block STOPPED, finished Blocks as they were, Run and Reset on, no page change
- Exactly one new line, `ERROR`, `SYSTEM`, `WAVE run was interrupted (backend restart). Workflow is stopped`; no toast, no window
- The line counts as an error and passes Show at `ERROR`; after a reload the tab is Idle
- Tests list: a Test that passed before keeps Passed and its time; the one cut off reads Stopped, its Last Run at or after the new start
