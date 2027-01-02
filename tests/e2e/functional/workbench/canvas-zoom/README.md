# Canvas Fit View, Zoom and View Memory Functional Tests (V-CANVAS-FIT-ZOOM, V-CANVAS-VIEW-MEMORY)

Every Fit View gives one framing, Zoom Out stops at 25 percent, and the view a person sets stays until a fit they ask for (REQ-3.1.1.1).

## Prerequisites

No service. V-CANVAS-FIT-ZOOM seeds one Test of six chained Logs via POST `/tests`. V-CANVAS-VIEW-MEMORY seeds a Test of three Logs and a Local Function Helper of two Logs via POST `/tests`, once for the read-only tests and once for the test that saves, and a Test of two Logs around a Local Function Helper of three Logs for the debug run inside the Function.

## Steps

1. V-CANVAS-FIT-ZOOM: open the Test and read the view; pan, press the zoom controls Fit View; pan, pick Fit View in the canvas menu; press Zoom Out until it disables.
2. V-CANVAS-VIEW-MEMORY, drill and pages: set a view by hand; open the Helper Function, press Fit View, set a view by hand there; go back to the Test, open the Helper again, go back again; go to the Tests page and back to the Workbench; move a Block and save.
3. V-CANVAS-VIEW-MEMORY, runs: set a breakpoint on Step 1 and a view by hand; Debug to the pause, Step Over, Continue to the end; Debug again, Stop while paused, Run.
4. V-CANVAS-VIEW-MEMORY, inside a Function: set breakpoints on the first and third Log of the Helper; Debug to the pause inside it, set a view by hand, Step Over, Continue to the second breakpoint.
5. V-CANVAS-VIEW-MEMORY, fits: set a view by hand and press the zoom controls Fit View; set a view by hand and pick the canvas menu Fit View; set a view by hand, close the Test and reopen it from the Tests page.

## Validation

- V-CANVAS-FIT-ZOOM: both Fit Views give the view the Test opened with; Zoom Out disables at zoom 0.25.
- V-CANVAS-VIEW-MEMORY: the first open of the Function fits its body; the Test view set by hand holds through every return from the Function, the page change, the save, each pause, the step, Continue, the Stop and the Run; the view set by hand inside the Function holds through Step Over and Continue to a pause in the same Function (REQ-3.2.1.3); the second open of the Function shows its own view set by hand; both Fit Views fit the Test as its first open did; the first open after a close fits the Test, not the view set before the close.
