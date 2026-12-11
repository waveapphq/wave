# V-DRAFT-RESTORE-FUNCTIONAL: Unsaved Edits of a Saved Test Survive a Refresh

A saved Test keeps a draft of its unsaved edits across a refresh (REQ-5.2.1.22, REQ-3.1.1.12.2).

## Prerequisites

- Backend and frontend on the shard's ports; no external service
- Each test seeds its own one-Log Test through `POST /tests`

## Steps

1. Open the Test, add a Block, zoom to 0.6 and wait for the browser draft of that Test
2. Reload; or save the Test again through `PUT /tests/{id}` first and then reload
3. Answer Restore my edits, Keep saved version or Escape
4. Close a clean and a dirty page with the browser leave check on

## Validation

- Unchanged saved version: the edits return silently at the stored zoom, Save on
- Newer saved version: the saved Blocks show behind "Saved version is newer" with its exact body; Restore my edits brings the edits back; Keep saved version and Escape keep the saved version and the next reload asks nothing
- A save clears the draft
- Only a page with unsaved changes asks before it closes
