# V-EXEC-RUNNING-TEST: the page of a running Test

A running Test run opens the Execution page, live, and the page stays when the run ends (REQ-5.2.1.40).

## Prerequisites

No service. Each test seeds one Test whose Delay Blocks hold the run open, through the backend API, and starts it through `POST /executions`.

## Steps

1. Open the run from its row on the Executions list, read the page while the run goes and after its end, then use the eye, the list row and the address.
2. Press Stop on the page.
3. Press View Running.

## Validation

- While it runs: one row with Download only, `Stop`, `View Running`, `Export`, no `Report`, no pages; the duration and the Console grow
- After the end: the same address, `Re-run`, `Report`, `Export`, `Delete`; the eye opens the history view, as do the finished row and the page opened anew
- Stop ends the run as Stopped; View Running shows it live with Stop
