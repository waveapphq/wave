# V-TESTS-BULK-DELETE-REFUSED: A Refused Bulk Delete

A bulk delete that meets a running Test keeps the open Test and its edits and names the refused Test (REQ-5.2.1.35).

## Prerequisites

- Backend and frontend on the shard's ports; no external service
- Two Tests per case seeded through the API; one held running by a tracked 60 s Delay run

## Steps

1. Open the running Test, add a Block, go to the Tests list by the sidebar
2. Select both Tests and confirm Delete
3. A second case deletes the open Test with another one

## Validation

- Toast "Delete Failed": "1 of 2 tests were deleted. Test "<name>" was not deleted as it is running."
- The other Test is gone, selection mode ends, the open Test keeps its added Block
- A delete that takes the open Test leaves a Draft Workflow
