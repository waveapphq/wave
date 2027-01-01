# V-RUN-SESSION-RESET-FUNCTIONAL: a session cleared under a run

A session that a script clears while a run goes stops the run with lines of its own, not with the words of a shutdown (REQ-3.2.1.1).

## Prerequisites

No service. The spec seeds two Tests and one library Function that hold their run open for 60 s, through the backend API.

## Steps

1. Run a Test with a holder and a watching tab, and call `DELETE /workbench/session`.
2. The same for Run Current on one Block, and for a Function opened on its own.

## Validation

- `WARN` on the Block, `Stopped because the session was reset`, then `WARN` from `SYSTEM`, `Test '<name>' stopped because the session was reset`, or `Function '<name>' ...` for a Function; a run of one Block has the first line only
- Status and Block read Stopped in both tabs, no line speaks of a shutdown, and the Tests row reads Stopped
