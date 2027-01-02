# Lists that refresh while open (V-LISTS-LIVE-REFRESH, V-TESTS-RUNNING-ROW)

The Tests, Suites, Regressions and Executions lists re-read every 5 s while open, with no flash when nothing changed, and a Test reads Running on its Tests row during a Workbench run and a paused debug run (REQ-5.2.1.35, LIST-4, LIST-7).

## Prerequisites

No service. Each test seeds through the backend API its own Tests (one held open by a Delay), Suites and Regressions, named `zz-lists-refresh ...` or `zz-tests-running-row ...`. `list-helpers.ts` reads a row, marks its element and counts loading states and page loads.

## Steps

1. V-LISTS-LIVE-REFRESH, per list: open the list, narrowed to the spec's rows but for Executions, which opens with no search, mark an unchanged row, wait for two re-reads, start a tracked run through `POST /executions` and wait for it to end.
2. V-LISTS-LIVE-REFRESH, open menu, per list: open the menu of an unchanged row (Executions has no row menu, so put the focus on the row's Export button), start a tracked run of another row, wait for its end, then use Export.
3. V-TESTS-RUNNING-ROW: Run the held Test from the Workbench, and Debug it to a pause on its first Block; open the Tests list in a second tab during each.

## Validation

- Two re-reads with no change keep the same row element, show no loading state and load no page
- A run start reads Running and its end Passed within about 5 s, with no reload; the Executions list shows the new run the same way
- The menu opened before the other run started is still open after its end shows, and its Export opens the export window of that row; on Executions the Export button keeps the focus and Enter opens the same window
- The Tests row reads Running with a Last Run during the Workbench run and while paused, and no longer after the run ends
