# V-SECOND-RUN-REFUSED: one run at a time

A start from any Run dialog while a run of the same user is in progress is refused with an error toast; nothing starts and the first run goes on (REQ-5.2.7.10).

## Prerequisites

No service. The spec seeds through the backend API a Test that holds its run open with a 90 s Delay, a one-Log Test, a Suite of it, a Regression of the Suite and one finished run of the one-Log Test, named `zz-second-run ...`. It uses `helpers/tracked-run.ts` and the Run dialog openers of `../environment-picker/picker-helpers.ts`.

## Steps

1. Start a tracked run of the holding Test through `POST /executions`.
2. From the Tests, Suites and Regressions lists and the Executions re-run, open the Run dialog, pick the E2E Environment and press Run.
3. Wait for the first run to end; teardown stops and deletes everything the spec made.

## Validation

- Each Run shows the error toast `Run not started` with `Another run is in progress. Wait for it to end or stop it, then run again.`, and the dialog stays open
- `GET /executions` holds no new run of the Test, Suite or Regression
- The first run was still in progress for every refusal and ends passed

## V-SECOND-RUN-WORKBENCH-REFUSED

`v-second-run-workbench-refused-functional.spec.ts` - Run, Debug and Run Current in the Workbench answered with the
409 refusal show one error toast, title `Run not started` with the same sentence, and nothing starts; any other
failure keeps the title `Run Error`. A route answers the start request; the backend suite proves the refusal itself.
