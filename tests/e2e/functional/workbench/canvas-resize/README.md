# Canvas Resize Functional Tests (V-CANVAS-RESIZE, BLOCK-HEIGHT, DESCRIPTION-FIT)

How a Block and a Note resize, what the canvas stores, and when a widened Block's description shows whole (REQ-3.1.1.1).

## Prerequisites

No service. Each test seeds its own Test via POST `/tests`: a Log stored 200 px wide and a Note stored 200 x 100; four Logs in a chain whose last one stores width 287, height 73 and a two-line description; a Log stored 250 px wide, with no measured size as a Save writes it, and a description cut at that width.

## Steps

1. Select the Log, drag its right edge, Undo, Redo, press and release the edge without moving, drag its left edge, Save, reload.
2. Select the Note and drag its right, bottom, bottom-right, left, top and top-left handles in turn, with Undo and Redo after each drag; Save.
3. Select a Log and read its resize controls; drag its right edge and Save.
4. Open the Test with a stored Block height; press the zoom controls Fit View; move the Block and Save.
5. Widen the described Log 6 px a step, up to the widest Block, until the chevron leaves; open a fresh Test with the last cut width and the first whole width.

## Validation

- A resize enables Save; one Undo per drag restores the size with the toast `Undone: Resize block` or `Undone: Resize note`, Redo reapplies it with `Redone: ...`; a release with no change adds no step; the saved and reloaded width is the one drawn.
- A Block offers only its left and right resize edges and never saves a height; a stored height is dropped on load with Save disabled, the box follows the card, and Fit View leaves the same margin below as above.
- The widened Block shows its whole description, with no chevron, at the same width a fresh load first shows it whole.

## Resize floor (`v-canvas-resize-floor-functional.spec.ts`)

A narrow drag on a Switch with five cases stores no width below the width its handle row draws, through save and reload; a Log still stops at its 160 px type floor (REQ-5.2.7.4).
