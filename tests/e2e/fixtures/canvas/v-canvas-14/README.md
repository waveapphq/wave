# V-CANVAS-14: Workbench Execution Controls

Verify the Environment button and window and the run/debug controls in the canvas workbench.

## Prerequisites

```bash
./tests/e2e/scripts/reset.sh
./tests/e2e/fixtures/canvas/v-canvas-14/01-seed.sh
```

## Steps

1. Open http://localhost:3000/workbench

## Validation

### Environment Window (ENV-1 to ENV-18)
- **S1:** The Environment button has no chevron and opens the window "Select Environment" over a dimmed Workbench
- **S2:** The window has a search box with the "Search…" placeholder and, once it holds text, a clear button
- **S3:** One list shows the seeded environments and Local from A to Z, with no labels while none was used
- **S4:** Search filters environments (typing "Prod" hides "Development")
- **S5:** The window has no checkbox
- **S6:** A click on an environment closes the window and shows its name on the button; the next opening has it as the first, filled row

### Run/Debug Buttons (RUN-5 to RUN-8, DEBUG-1 to DEBUG-3)
- **S7:** Run opens the window "Run Test" when no environment is selected
- **S8:** Debug opens the window "Debug Test" when no environment is selected
- **S9:** Run dropdown shows "Run Current" and "Run All" options
- **S10:** Debug dropdown shows "Debug Current" and "Debug All" options
- **S11:** Run/Debug dropdowns disabled when no environment selected

### Runtime Options (RUN-10 to RUN-12, DEBUG-4 to DEBUG-6)
- **S12:** Runtime Options opens its menu with Log Level at INFO and the checkboxes "Reset State on Run", "Pause on Errors" and "Pause on First Block"
- **S13:** Checkboxes unchecked by default
- **S14:** The button is blue (text-primary) while an option is on

### Environment Window with a Starting Button
- **S15:** The window of Run has the search box, the list, Cancel, and Run disabled
- **S16:** A click on an environment only picks it: the window stays open and Run is enabled
- **S17:** Search filters environments in the window
- **S18:** Cancel closes the window; no environment is chosen and nothing runs

### Reset and State Tests
- **S19:** Reset link disabled in idle state
- **S20:** Idle controls (Environment button, debug, run) visible in idle state
- **S21:** Run/Debug dropdowns enabled after environment selection
