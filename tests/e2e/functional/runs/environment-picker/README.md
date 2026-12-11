# Environment pickers: Manage Environments and the shared Recent (V-ENV-MANAGE-BUTTON, V-ENV-RECENT-SHARED)

Every Environment picker ends with Manage Environments, which opens Settings, Environments in the same tab (REQ-5.2.1.42); one Recent list of the last 5 Environments in this browser serves the Workbench picker and every Run dialog (REQ-5.2.1.28).

## Prerequisites

No service. Each spec seeds through the backend API a one-Log Test, a Suite of it, a Regression of the Suite and one finished run of the Test (admin bulk add), named `zz-env-manage ...` or `zz-env-recent ...`; V-ENV-RECENT-SHARED also seeds seven Environments and a Test of one 90 s Delay Block, whose run holds a run in progress. `picker-helpers.ts` opens each picker.

## Steps

1. V-ENV-MANAGE-BUTTON: open the Workbench picker, then search for a name no Environment has; drop a Log Block on the Workbench canvas without saving, click Manage Environments, then return to the Workbench from the sidebar; open the selection dialog with Run and no Environment; open the Run dialog of the Tests, Suites and Regressions rows, then search for a name no Environment has; open the Executions re-run dialog. In each, click Manage Environments.
2. V-ENV-RECENT-SHARED: pick six Environments one by one in the Workbench picker, change page, reload, then open each Run dialog; in a fresh browser, run the Suite from its Run dialog with the seventh Environment, then open the Regressions and Tests Run dialogs and the Workbench picker.
3. V-ENV-RECENT-SHARED, in a fresh browser: in the Tests, Suites and Regressions Run dialogs and the Executions re-run dialog, pick an Environment and click Cancel, reopening a Run dialog after each; then start the Delay Test through the backend API and, while it runs, pick an Environment in the Tests, Suites and Regressions Run dialogs, click Run, then Cancel, reopening a Run dialog after each.

## Validation

- Manage Environments is the last row, under every Environment row, also when the search matches nothing; it opens Settings, Environments in the same tab and the picker closes
- From the Workbench with an unsaved draft no prompt shows, and on return the dropped Block is back on the canvas, still unsaved
- Recent holds the last 5 Environments newest first, after a page change and a reload, and every Run dialog shows the same list
- The Environment of a run started from a Run dialog is first in the Recent of every picker
- A pick in a Run dialog closed with Cancel, or followed by a refused start, leaves Recent as it was; each refused start shows the `Run not started` toast with the dialog still open, and no Suite or Regression run starts
