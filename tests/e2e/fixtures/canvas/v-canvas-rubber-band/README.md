# V-CANVAS-RB-S1 to S5: Rubber-Band Selection & Chain Select

Verify Shift+drag rubber-band box selection and Shift+click chain selection on the canvas.

## Prerequisites

No seed script. S1 and S2 start on an empty canvas, and S2 adds its nodes from the palette. S3 to S5 open a Test the spec seeds through `POST /tests`: a chain of four Log Blocks and one Block no link reaches.

## Steps

1. Clear workbench session and localStorage
2. Open http://localhost:3000/workbench
3. S2: add workflow nodes from the palette; S3 to S5: open the seeded Test and check its links
4. Perform Shift+drag or Shift+click interactions
5. Verify selection state via data-selected attribute

## Validation

### V-CANVAS-RB-S1: Shift+Drag Selection Rectangle
- Shift+drag on canvas background draws a visible selection rectangle
- React Flow renders `.react-flow__selection` element during Shift+drag
- Regular drag without Shift pans the canvas (no selection box)

### V-CANVAS-RB-S2: Additive Box Selection
- Shift+drag selects all nodes whose bounding boxes intersect the rectangle
- Selection is additive: previously selected nodes remain selected
- Partial intersection is sufficient (no full containment needed)

### V-CANVAS-RB-S3: Chain Select
- With A selected, one Shift+click on C selects A, B and C and nothing else

### V-CANVAS-RB-S4: Additive Chain Select
- With A selected, Shift+click on B selects A and B; Shift+click on D then selects A, B, C and D

### V-CANVAS-RB-S5: Chain Select No-Op Cases
- Shift+click with no nodes selected: nothing is selected
- Shift+click on unconnected node: the selection stays exactly as it was
