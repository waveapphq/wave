# V-RUN-WINDOW-REASONS-FUNCTIONAL: why Run is off

Every Run window says at once why Run cannot start, in one strip at its bottom left (REQ-5.2.1.28, LISTRUN-11).

## Prerequisites

No service. The spec seeds through the backend API two one-Log Tests, a Suite of them, a Regression of the Suite, one finished run of the Suite and Tests whose Delay holds a run open, named `zz-run-reasons ...`.

## Steps

1. Open the Run window of a Test, a Suite, a Regression and a Re-run, and change the picks one by one; press Run and Debug in the Workbench with no Environment chosen.
2. With each window open, start a run through the API, pick everything, and stop the run.
3. Open a window while a run goes; pause a debug run in another tab; let a Suite go from its first Test to its second.

## Validation

- Amber: `Select an Environment.`, `Select at least one Test.`, `Select an Environment and at least one Test.`; Run is off
- Red: `Another run is in progress.`, before any amber text; it comes and goes by itself and stays between two Tests of a Suite
- With no reason there is no strip and Run is on; the window that only picks an Environment has none
