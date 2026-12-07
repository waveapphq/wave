# Palette Drag Preview Functional Tests (V-PALETTE-DRAG-PREVIEW)

While a Block is dragged from the palette, WAVE draws the Block card as it will land under the pointer (REQ-3.1.1.1).

## Prerequisites

No service. Each test seeds an empty Test via POST `/tests` and sets the canvas zoom to 1.

## Steps

1. Drag a palette list item (Log), the New Function button, a Controls flyout grid item (Delay), a Plugins flyout grid item and the collapsed rail New Function over the canvas, hold, move. A flyout drag rests on the canvas to the right of the open flyout.
2. Drop each on the canvas, or release it over the toolbar to cancel.

## Validation

- Mid-drag, the preview (`palette-drag-preview`, `aria-hidden`) is 240 px wide at zoom 1, opacity 0.5, scaled 1.02, with its top left at the pointer, and follows the pointer.
- After a drop one Block is added and no preview is left; after a canceled drag nothing is added and no preview is left.
