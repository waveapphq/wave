# V-RUN-DIALOG-RECENT: One Recent Environments List

The Workbench picker and the Run dialogs of Tests, Suites, Regressions and the Executions re-run share one Recent list, last 5, most recent first (REQ-5.2.1.37).

## Prerequisites

- Backend and frontend on the shard's ports; no external service
- Six Environments, a Test, a Suite, a Regression and one finished run seeded through the API

## Steps

1. Pick an environment in the Workbench, then in each Run dialog in turn, leaving each with Cancel
2. Pick a sixth one in the Workbench and open the Tests Run dialog

## Validation

- Each place shows the earlier picks under "Recent", most recent first
- After six picks Recent holds the last 5; the picked environment is highlighted
