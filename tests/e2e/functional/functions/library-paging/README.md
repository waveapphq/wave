# V-FN-LIBRARY-PAGING: the Functions Library sheet past the first hundred

`v-fn-library-paging-functional.spec.ts` proves that the Functions Library sheet reads 25 Functions per page and reaches every Function, however large the library is (REQ-5.2.1.38, CANVAS-205, CANVAS-206).

## Prerequisites

- Backend and frontend of the run's own stack
- Publishes 130 Functions under a per-run name prefix, the last one with a per-run tag, and deletes them afterwards (`cascade=true`)
- Seeds a Test with a Local Function, publishes it with a new tag from the canvas, and deletes both afterwards

## Steps

1. Open the sheet from the palette while the first read is held back, then let it land
2. Search for the prefix and scroll the grid to its bottom until every match is loaded, one next page held back
3. Click Refresh
4. Open Tags and pick the tag of the last Function; search for a text nothing matches
5. Open the sheet on the seeded Test, close it, publish the Local Function with a new tag, then open the sheet and its Tags again

## Validation

- While the first read runs, the sheet body is busy with 12 skeleton cards and no empty copy; then 25 cards
- Each skeleton card is a bordered card holding a 14 px icon square, a name bar at 40% and a description bar at 80% of their rows, and a 48 px version pill bar
- The footer shows "130 Functions - refine your search to narrow down" while more remain and the "Loading…" pill while a page loads; each scroll adds 25 until all 130 show, then both are gone
- Refresh restarts at 25 cards and keeps the search
- The tag list holds the tag of a Function not loaded yet, and picking it shows that one card
- A search with no match shows "No Functions match these filters."
- The tag of the Function just published shows in the Tags list at once
