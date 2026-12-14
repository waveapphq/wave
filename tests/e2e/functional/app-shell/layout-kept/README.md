# V-LAYOUT-PAGES: the detail pages are kept in the tab

The Suite, Regression, run, Artifact, Report and Function pages come back as they were left (REQ-5.2.1.50, REQ-5.2.1.41).

## Prerequisites

No service. Two Suites, a Regression, a Suite run, two failed runs of the shared artifact fixture with a report each, and a library Function with versions 1.0.0 and 2.0.0, all made through the API.

## Steps

On each page change a section, a view, a column, a folder, a version group or the Console; leave for the Dashboard and go back; reload.

## Validation

- Every change is there after both moves, and what was not touched has its default
- A Suite's choices hold for every Suite; a folder belongs to its run; a new tab starts from the defaults
- The run page Console is kept apart from the Workbench Console
- The Artifact page opens Files as Flat and Logs as Tree
