# Reset Window and File Window

| Spec | Covers |
|------|--------|
| `v-reset-window.spec.ts` | V-RESET-WINDOW: the Reset window from the Reset button and before a run with Reset State on Run on: each choice ticked and unticked, the first run, a run after a manual reset, "Don't ask again", Debug, right-click runs, and the inputs of a Function opened on its own |
| `v-run-replace-files.spec.ts` | V-RUN-REPLACE-FILES: the window before a run deletes the last run's files: Run, Debug, a run from the Tests page and a Suite's page, Re-run, no files, "Don't ask again", and a start over MCP; no window from the Tests, Suites and Regressions pages and Re-run after a run stored in Executions |

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- Shared E2E Environment (`ensureEnvironment` creates it if absent)
- No fixture file: each spec saves its own Tests, Suites and Functions through the API and deletes them

## Steps

1. Save a Test whose run writes files into `artifact://` and prints one variable
2. Open it, run it, then reset it or run it again with each combination of choices
3. Start other runs from the pages outside the Workbench and over MCP while its files are there

## Validation

- **Window:** exact titles, choice texts, file counts, boxes and button names
- **Choices:** what is ticked is gone after the reset and what is unticked is still there for the next run: console lines, the value typed in the Variable Manager, the files, a Function's input
- **No question:** the first run, a run after a manual reset, a run with no files, a run after one stored in Executions that ended or was stopped, and an assistant's run start at once
- **Cancel:** nothing starts and nothing is cleared
