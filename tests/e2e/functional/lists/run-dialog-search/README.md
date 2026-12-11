# V-RUN-DIALOG-SEARCH: Run Dialog Test Selection Search

Search, hidden picks line and Select all shown in the regression and suite Run dialogs (REQ-5.2.1.37).

## Prerequisites

- Backend and frontend on the shard's ports; no external service
- Four Tests, two Suites in a Regression, and a Suite of three Tests seeded through the API

## Steps

1. Open Run on the Regression and on the Suite, clear the selection with Select All
2. Search a suite name and a test name; pick tests before and during a search; use Select all shown

## Validation

- A matching suite shows all its tests; a test match shows only matching tests
- "1 selected test is hidden by the search" and "<n> selected tests are hidden by the search"; the counter is unchanged
- During a search the row reads "Select all shown" and picks only the shown tests; with no search it reads "Select All"
