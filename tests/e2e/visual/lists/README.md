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

# V-EXEC-MASS-MENU-01: The Executions Mass Action menu

Verify that the Mass Action menu of the Executions list sets Delete apart from Export with a divider (BULK-3).

## Prerequisites

No seed script. The spec makes one Test and one finished run of it through the API and deletes both.

## Steps

1. Open http://localhost:3000/executions and click "Mass Action"
2. Open the "0 selected" menu
3. Close it, select the run and open the "1 selected" menu

## Validation

- **Entries:** Export, then Delete in its own color
- **Divider:** one line between the two, across the menu
- **Nothing selected:** the same menu with both entries not available
