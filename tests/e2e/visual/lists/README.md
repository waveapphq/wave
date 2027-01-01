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

# V-RUN-WINDOW-LAYOUT: The Run window and the Profile windows

Verify the size, the column line and the two lists of the Run window, the Profile windows on a low screen, and that windows close at once (REQ-5.2.1.6).

## Prerequisites

```bash
./tests/e2e/scripts/reset.sh
```

The spec seeds sixteen Environments beside the built-in Local, thirty Tests, a Suite of them, a Regression of the Suite and one Profile through the API. One Environment and one Test have the longest name WAVE takes.

## Steps

1. Open the Run window of the Suite, then of the Regression, and drag the line between Environment and Tests to both ends
2. Scroll both lists down and sideways
3. Open the window again and after a page load
4. Open it in a 1280 by 600 and a 900 by 700 browser window
5. Open the Run window of one Test
6. Open Edit Profile and Create Profile in a 1280 by 600 browser window and scroll them; open Copy Values
7. Close an edit window, a question window, the Run window, Copy Values and Edit Profile

## Validation

- **Run window:** 960 by 680px and centered, never more than 90% of the browser window; no resize corner
- **Column line:** Environment is 280px at first and at least 200px, Tests at least 320px; the line follows the pointer and the arrow keys, and its place is kept in the browser tab
- **Lists:** each scrolls both ways with whole names; Manage Environments and Select All stay in view
- **One Test:** 400px wide, no column line, no resize corner
- **Profile windows on a low screen:** inside the screen, scrolled as a whole until the button shows
- **Closing:** no window and no backdrop is drawn once it was closed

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

# V-LIST-ROW-HOVER-01: The row under the pointer

Verify that a hovered table row has one even subtle tint, its sticky first and last cells too (REQ-5.2.1.6).

## Prerequisites

```bash
./tests/e2e/scripts/reset.sh
```

The spec seeds two Tests and three Suites of them through the API.

## Steps

1. Open http://localhost:3000/suites, point at a row, switch to the light theme and point at it again
2. Open http://localhost:3000/tests and point at a row, then click "Mass Action" and point at it again
3. Open a Suite and point at a Test, then click "Edit Tests" and point at it again

## Validation

- **Tint:** every cell of the row is painted in the subtle tint of the theme, the ones that stay in place at both ends included
- **Other rows:** the row beside it stays as it was
