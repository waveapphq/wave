# V-LIST-10: Regression Run Dialog

Verify Run Dialog displays correctly with test selection (grouped by suite) and environment selection.

## Prerequisites

```bash
./tests/e2e/scripts/reset.sh
./tests/e2e/fixtures/lists/v-list-10/01-seed.sh
```

## Steps

1. Open http://localhost:3000/regressions
2. Click the Run button on any regression row
3. Verify the Run Dialog opens

## Validation

**Dialog Structure (LISTRUN-1 through LISTRUN-3):**
- **Modal overlay:** Semi-transparent background (#00000080)
- **Dialog width:** 800px, centered in viewport
- **Header:** "Run Regression" title with close (×) button
- **Subtitle:** Shows regression name (e.g., "WAVE 25.12")

**Test Selection (Regression-specific):**
- **Section header:** "Select Tests"
- **Select All:** Checkbox with "X of Y selected" counter
- **Suite groups:** Expandable/collapsible sections (Collapsible component)
- **Suite header:** Chevron + Suite name + Suite checkbox + "X/Y" counter
- **Tests:** Listed under each suite with individual checkboxes
- **Scroll area:** Wraps entire grouped list for overflow

**Environment Selection (LISTRUN-4 through LISTRUN-8):**
- **Search input:** "Search…" placeholder
- **One list:** Each environment shows once; with none used yet, from A to Z with no labels
- **Recent:** The last 5 environments a run started with, newest run first; a canceled pick adds nothing, and the list stays through a page reload
- **Others:** Every other environment from A to Z
- **Selection highlighting:** The selected environment has the $blue10 background and a checkmark; only one is selected at a time, and a click moves no row
- **NO "Remember selection" checkbox**

**Footer (LISTRUN-10 through LISTRUN-11):**
- **Divider:** Visual separator above footer
- **Buttons:** Cancel + Run, right-aligned
- **Run button:** Primary styling (blue)

**Interactions:**
- **Close button (×):** Closes dialog
- **Cancel button:** Closes dialog
- **Escape key:** Closes dialog
- **Select All:** Toggles all tests across all suites
- **Suite checkbox:** Toggles all tests within that suite
- **Environment search:** Filters environment list

**Accessibility:**
- **Dialog role:** role="dialog" with aria-modal="true"
- **Focus management:** Dialog traps focus when open
- **Keyboard navigation:** Tab, Escape supported
