# V-SECOND-RUN-REFUSED: one run at a time

While a run of the same user is in progress every Run dialog says so and Run is off; a press before the dialog heard of it is refused with the same line, nothing starts and the first run goes on (REQ-5.2.7.10, REQ-5.2.1.28, LISTRUN-15).

## Prerequisites

No service. The spec seeds through the backend API a Test that holds its run open with a 90 s Delay, a one-Log Test, a Suite of it, a Regression of the Suite and one finished run of the one-Log Test, named `zz-second-run ...`. It uses `helpers/tracked-run.ts` and the Run dialog openers of `../environment-picker/picker-helpers.ts`.

## Steps

1. Start a tracked run of the holding Test through `POST /executions`.
2. From the Tests, Suites and Regressions lists and the Executions re-run, open the Run dialog and pick the E2E Environment; then open it again with the read of `/executions/in-progress` answered with no, and press Run.
3. Wait for the first run to end; teardown stops and deletes everything the spec made.
4. With a route that answers the start: let it fail for another, long reason; change a choice, press Run again and close the window; press Run below 640 pixels.

## Validation

- Each dialog shows `Another run is in progress.` at once with Run off; each refused Run shows it left of Cancel, with no toast, and the dialog stays open
- Any other reason shows in the same line, cut when it does not fit and whole on hover
- The line for another run goes by itself once none is going; any other goes at the next press of Run, at a change of the Environment or the Tests and when the window closes; below 640 pixels it stands under the buttons
- `GET /executions` holds no new run of the Test, Suite or Regression
- The first run was still in progress for every refusal and ends passed

## V-SECOND-RUN-WORKBENCH-REFUSED

`v-second-run-workbench-refused-functional.spec.ts` - Run, Debug and Run Current in the Workbench answered with the
409 refusal show one error toast, title `Run not started` with the same sentence, and nothing starts; any other
failure keeps the title `Run Error`. A route answers the start request; the backend suite proves the refusal itself.
