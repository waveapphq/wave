# V-LAST-RUN-END-TIME: Last Run is the end of a finished run

The Suites and Regressions lists show when a finished run ended under Last Run (REQ-5.2.1.36, REQ-5.2.1.37, LIST-7).

## Prerequisites

No service. The spec seeds through the backend API a one-Log Test, a Suite of it and a Regression of the Suite, named `zz-last-run-end ...`, and one passed run of each that started 5 hours ago and ended 2 hours ago (admin bulk add, `helpers/seed-execution.ts`).

## Steps

1. Open the Suites list narrowed to the Suite.
2. Open the Regressions list narrowed to the Regression.

## Validation

- Each row reads Passed, and Last Run reads `2 hours ago`, the end, not `5 hours ago`, the start
