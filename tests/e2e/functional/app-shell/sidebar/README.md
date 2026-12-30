# V-SIDEBAR-NARROW: the left menu in narrow and wide windows

The left menu collapses by itself at 1200 pixels, can be opened there by hand, and moves with no animation (REQ-5.2.1.29).

## Prerequisites

No service and no seed.

## Steps

1. At 1100 pixels open the menu with its button and with Ctrl+B, go to another page, reload, widen the window to 1400.
2. At 1400 pixels close the menu, load the page again at 1100, widen the window.
3. Load and resize at 1200 and 1201 pixels.
4. Press the menu button and read the menu two frames later.

## Validation

- A menu opened by hand stays open until it is closed or the page reloads
- A wide window follows the person's own choice, never the collapse WAVE made
- 1200 collapses, 1201 does not
- No width, height, position, margin, padding or opacity transition runs in the menu
