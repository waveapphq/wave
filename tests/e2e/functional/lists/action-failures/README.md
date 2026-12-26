# V-ACTION-FAILURE: a failed action reports where it was made

A failed action on a list, or on a Suite, Regression or Function page, is an error toast, and the list or page stays (REQ-5.2.1.19).

## Prerequisites

No service. The spec seeds through the backend API two Tests, a Suite, a Regression, a Function with two versions, a Profile, an Environment and a finished run, all named `zz-action-failure ...` but the Function, which is `zz-fail fn ...`. A route answers the one request that has to fail with `The disk is full`.

## Steps

1. On each list make each action whose request fails: delete, duplicate, export, stop, re-run, load for editing, of one row and of a selection.
2. On the Suite and Regression pages save a changed list; save the details and delete with the request failing; on a Function page delete a version and the Function.
3. Let a delete land and fail the read after it.

## Validation

- One error toast with its title (`Delete Failed`, `Duplicate Failed`, `Export Failed`, `Stop Failed`, `Re-run Failed`, `Save Failed`, `Profile Not Opened`) and the reason
- The row, the page, edit mode and the edits stay; no page error state
- A failure of an open window stays on that window
- A read that fails after a delete landed is `Unable to load suites`
