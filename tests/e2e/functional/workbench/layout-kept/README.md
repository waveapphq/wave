# V-LAYOUT-WORKBENCH-PANELS: the Workbench panels are kept in the tab

The Console, the Block palette and the Variable Manager come back as they were left (REQ-5.2.1.50, REQ-3.1.3.11).

## Prerequisites

No service. One Log Test seeded through the API.

## Steps

1. Open the Console, drag it taller, collapse and expand it, leave for the Dashboard and come back, reload, open a new tab.
2. Open and close the palette with the same moves.
3. Widen the Variable Manager, then open and close the palette, reload, and make the browser window smaller and wide again.
4. Drag the Variable Manager past its limit in a 1280 px and a 1920 px window.

## Validation

- Open state and dragged size are the same after each move; a new tab starts from the defaults
- The palette and a smaller window narrow the Variable Manager on screen only
- Its widest size is 60% of the area beside the palette
