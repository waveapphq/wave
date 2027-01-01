# The Environment window (V-ENV-WINDOW, V-ENV-MANAGE-BUTTON, V-ENV-RECENT-SHARED, V-ENV-LIST-FRESH)

One window with one list serves the Workbench, the script editors and every Run dialog (REQ-5.2.1.28). The list shows each Environment once: the chosen one on top, Recent, then Others from A to Z. Manage Environments stays in view below it and opens Settings, Environments in the same tab (REQ-5.2.1.42). Recent holds the last 5 Environments a run or debug run started with in this browser; choosing one in the Workbench adds nothing.

## Prerequisites

No service. Each spec seeds its own Environments and Tests through the backend API under names starting with `zz-env-`; V-ENV-MANAGE-BUTTON seeds 20 Environments so the list scrolls, and V-ENV-RECENT-SHARED a Test of one 90 s Delay Block whose run holds a run in progress. `picker-helpers.ts` opens the window from each place and reads its labels, rows and filled row.

## Steps

1. V-ENV-WINDOW: from the toolbar button pick a row, reopen, close with Escape, the X and a click outside, search, clear, pick with Enter and walk with the arrow keys; leave the Workbench, reload and open a new tab; press Run, Debug and the Python editor's Run with none chosen, cancel, then pick and start.
2. V-ENV-MANAGE-BUTTON: in the Workbench window, the Run Test window and the Run dialogs of the Tests, Suites, Regressions and Executions lists, scroll the list down, search for a name no Environment has, and click Manage Environments; once with an unsaved draft on the canvas.
3. V-ENV-RECENT-SHARED: choose two Environments with nothing run; start a Workbench run, a debug run and a run from the Suites Run dialog with three Environments; in a fresh browser cancel a pick in each Run dialog, then press Run in each while the Delay Test runs.
4. V-ENV-LIST-FRESH: open each window, then add one Environment and delete another through the API and open it again with no reload: the Workbench, the Python editor, the three lists, a Suite's and a Regression's page, Re-run from the list and from the run's page, and a Profile window; once with the read refused, and once with the deleted Environment chosen in the Workbench.

## Validation

- A click in the toolbar button's window picks and closes it, with no footer and nothing started; a window that starts something has Cancel and Run or Debug, and a click there only picks
- Closing without a pick leaves the choice as it was, and focus goes back to what opened the window
- The choice is kept after a leave and a reload; a new tab starts with none
- Manage Environments is wholly in view below the list at opening, scrolled down and with no match
- Only started runs fill Recent, newest first, the same in every window; a canceled pick and a refused start add nothing
- Each opening lists what exists then; a deleted Environment is gone and no longer picked, and a list that cannot be read stays as it was
