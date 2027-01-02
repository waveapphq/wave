# V-LAYOUT-VARIABLE-WINDOWS: views of the variable windows are kept in the tab

A watcher opens in the View picked last for its variable, the Edit value window in the view picked last, and the PARAMETERS and VARIABLES groups as they were left; Mode and Format start over (REQ-5.2.1.50, VMGR-28, VMGR-39).

## Prerequisites

No service. One Test with two lists, an expression, a Template and a text variable and a Local Function, seeded through the API and never run.

## Steps

1. Pick another View in three watchers; reopen them, leave and come back, reload.
2. Pick Code in the Edit value window of one list; reopen it, open another list's, reload.
3. Close PARAMETERS inside the Function; leave and come back, reload.
4. Pick Compare and a Format in a watcher and Current in the Edit variable window, then reopen each.

## Validation

- Each watcher shows its own View; a variable never touched shows its first one
- The Edit value window has one view for every variable
- Compare, Format and Current are back at their first value
