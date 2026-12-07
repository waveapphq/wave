# V-EMPTY-TABLE-FOOTER: no paging footer under a table with no rows

Verify that the suite and regression detail tables draw no paging footer when they hold no rows, and when a search matches nothing (LIST-27).

## Prerequisites

Self-seeds through the API in `beforeAll` and deletes it all in `afterAll`: an empty suite, an empty regression, a blank Test, a suite holding that Test and a regression holding that suite, each under a unique name.

## Steps

1. Open the empty suite's detail page, then the empty regression's
2. Open the suite with one Test, type a term that matches nothing in "Search suite tests…", then clear it
3. Open the regression with one suite, type a term that matches nothing in "Search regression suites…", then clear it

## Validation

- **Empty suite and regression:** "No tests in this suite" and "No suites in this regression"; no "Showing" line and no page controls
- **Search with no match:** the one row goes and so does the footer; clearing the search brings back the row and "Showing 1-1 of 1 tests" or "Showing 1-1 of 1 suites"
