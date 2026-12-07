# Canvas Fit View and Zoom Functional Tests (V-CANVAS-FIT-ZOOM)

Every Fit View gives one framing, and Zoom Out stops at 25 percent (REQ-3.1.1.1).

## Prerequisites

No service. The spec seeds one Test of six chained Logs via POST `/tests`.

## Steps

1. Open the Test and read the view; pan, press the zoom controls Fit View; pan, pick Fit View in the canvas menu; press Zoom Out until it disables.

## Validation

- Both Fit Views give the view the Test opened with; Zoom Out disables at zoom 0.25.
