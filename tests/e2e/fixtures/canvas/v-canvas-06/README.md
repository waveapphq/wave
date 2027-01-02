# V-CANVAS-06: Console Expanded with Filtering

Verify the console panel's Show filter, Display Options menu and header controls work correctly.

## Prerequisites

```bash
./tests/e2e/scripts/reset.sh
./tests/e2e/fixtures/canvas/v-canvas-06/01-seed.sh
```

## Steps

1. Open http://localhost:3000/workbench
2. Verify the Show dropdown
3. Open Display Options and verify its switches
4. Test the Text Size buttons
5. Verify error badge behavior (requires execution with errors)

## Validation

### Show Dropdown
- Has the label "Show:"
- Lists only the levels being written: INFO, WARN, ERROR, FATAL at the default Run Log Level
- Starts at INFO
- Selecting a level changes the displayed value

### Display Options
- Opens on gear button click
- Has the groups Columns and Lines
- Has the switches Timestamps, Level, Source and System Logs, each on by default
- A switch can be set off and on again
- Has the Manage Defaults row
- Shows Restore Defaults only when an option differs from its default

### Text Size
- Default size is 12
- "Decrease text size" and "Increase text size" step the size by 1
- Minimum size is 10 (decrease disabled at min)
- Maximum size is 18 (increase disabled at max)

### Header Layout
- Header has role="toolbar" for accessibility
- Console content has role="log" for accessibility
- Buttons in correct order: Show -> Copy -> Download -> Settings -> Clear
- Console icon has emerald-400 color styling

### Error Badge (when errors exist)
- Red triangle with error count
- Click expands panel and activates error filter
- Error filter chip appears with dismiss button
- Dismissing chip returns to normal view
