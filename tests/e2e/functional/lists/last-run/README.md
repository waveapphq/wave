# V-LAST-RUN-END-TIME: Last Run is the end of a finished run

The Suites and Regressions lists show when a finished run ended under Last Run (REQ-5.2.1.36, REQ-5.2.1.37, LIST-7).

## Prerequisites

No service. The spec seeds through the backend API a one-Log Test, a Suite of it and a Regression of the Suite, named `zz-last-run-end ...`, and one passed run of each that started 5 hours ago and ended 2 hours ago (admin bulk add, `helpers/seed-execution.ts`).

## Steps

1. Open the Suites list narrowed to the Suite.
2. Open the Regressions list narrowed to the Regression.

## Validation

- Each row reads Passed, and Last Run reads `2 hours ago`, the end, not `5 hours ago`, the start

## V-LAST-STATUS

`v-last-status-functional.spec.ts` - the six last statuses, Skipped included, wherever a last status shows
(LIST-7, REQ-5.2.1.35, REQ-5.2.1.36, REQ-5.2.1.37).

### Prerequisites

No service. The spec seeds a Test, a Suite and a Regression per status, named `zz-last-status ...`, with run
records that ended 3 hours ago (admin bulk add); the Running one holds a real run. It also runs a Regression and a
Test that a Halt Block skips.

### Steps

1. On the Tests, Suites and Regressions lists read the Status filter, pick each choice, and sort by Status.
2. Open a Suite of the six Tests and a Regression of the six Suites, with the date columns on, and the window that adds one.
3. Open the Reports and Artifacts lists, the Dashboard and the Executions list after a skipped run.

### Validation

- Each filter offers Running, Passed, Failed, Stopped, Skipped, Never Run in that order, and each choice lists its one row; Reports and Artifacts offer Passed, Failed, Stopped, Skipped
- The sort has the same order
- A Regression whose every Test was skipped reads Skipped in gray, never Running
- Each row of both pages shows its real status, last run and dates, and the add window its status
