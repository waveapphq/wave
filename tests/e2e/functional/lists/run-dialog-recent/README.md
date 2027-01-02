# V-RUN-DIALOG-RECENT: Recent in the Run dialogs

Every Run dialog opens the one Environment window, and the run it starts puts its Environment first under Recent (REQ-5.2.1.28, REQ-5.2.1.37).

## Prerequisites

No service. Six Environments, a Test, a Suite, a Regression and one finished run with the Local Environment, seeded through the API. The openers and readers come from `../../runs/environment-picker/picker-helpers.ts`.

## Steps

1. Pick an Environment in the Tests Run dialog and click Cancel.
2. Start a run from the Tests, Suites, Regressions and Executions re-run dialogs, each with another Environment, then two more.
3. With two Environments used, click three rows one after the other in the Suites Run dialog.

## Validation

- With no Environment used the list has no labels, also after the canceled pick
- Each run's Environment is first under Recent in the next dialog; after six, Recent holds the last 5 and the oldest is under Others
- The re-run dialog opens with the run's own Environment on top and filled
- Each Environment shows once, Others runs from A to Z, and a click moves only the fill, never a row
