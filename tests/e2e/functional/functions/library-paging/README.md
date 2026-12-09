# V-FN-LIBRARY-PAGING: the Functions Library sheet past the first hundred

`v-fn-library-paging-functional.spec.ts` proves that the Functions Library sheet reads 25 Functions per page and reaches every Function, however large the library is (REQ-5.2.1.38, CANVAS-205, CANVAS-206).

## Prerequisites

- Backend and frontend of the run's own stack
- Publishes 130 Functions under a per-run name prefix, the last one with a per-run tag, and deletes them afterwards (`cascade=true`)

## Steps

1. Open the sheet from the palette while the first read is held back, then let it land
2. Search for the prefix and scroll the grid to its bottom until every match is loaded, one next page held back
3. Click Refresh
4. Open Tags and pick the tag of the last Function; search for a text nothing matches

## Validation

- While the first read runs, the sheet body is busy with 12 skeleton cards and no empty copy; then 25 cards
- The footer shows "130 Functions - refine your search to narrow down" while more remain and the "Loading…" pill while a page loads; each scroll adds 25 until all 130 show, then both are gone
- Refresh restarts at 25 cards and keeps the search
- The tag list holds the tag of a Function not loaded yet, and picking it shows that one card
- A search with no match shows "No Functions match these filters."
