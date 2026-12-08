# Edge Drag: Replaced Edge on Unreached Blocks

While a new link is dragged onto an occupied input, the edge it would replace shows the replace look whether or not Start reaches its Blocks.

## Prerequisites

No seed script. `edge-drag-replace-unreached.spec.ts` seeds one Test through `POST /tests` in `beforeAll` and deletes it in `afterAll`: Start to A2 to B2 (reached), A to B with no link from Start (unreached), and a free Log C between the pairs.

## Steps

1. Open the seeded Test in the Workbench.
2. Press on C's output handle and hold the drag line on B's default input, then on B2's in the second test.
3. Let go on empty canvas.

## Validation

- At rest the unreached A to B edge is 1 px at opacity 0.3, with no dash, and A and B are dimmed.
- Held on B: the A to B edge is dashed 6/4, 2 px, opacity 0.4, with the red x, the only x on the canvas; A and B stay dimmed.
- Held on B2: the A2 to B2 edge has the same look.
