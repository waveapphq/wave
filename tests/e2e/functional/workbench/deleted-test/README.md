# V-DELETED-TEST-FUNCTIONAL: A Test Deleted While Open

Every read or write of the open Test that the server answers with "not found" raises the No Longer Available window (REQ-5.2.1.22).

## Prerequisites

- Backend and frontend on the shard's ports; no external service
- Each test seeds its own one-Log Test through `POST /tests` and deletes it through the API while it is open

## Steps

1. Open the Test, add a Block (dirty) or leave it clean, delete the Test through the API
2. Act: Save, Save as new test, Keep on canvas, Discard changes, Discard and Stay, reload, open Test Data, open the Variable Manager, open a Block's settings
3. In a second browser context, watch the held Test and open its Test Data after the delete

## Validation

- Dirty: title "No Longer Available", body "Test "<name>" was deleted. Save your changes as a new Test, keep them on the canvas as a draft, or discard them."; buttons Discard changes, Keep on canvas, Save as new test; focus on Save as new test
- Save as new test opens New Test with the old name; Create Test stores a new Test with both Blocks; a taken name shows "Test with name '<name>' already exists"
- Cancel of the New Test dialog and Keep on canvas leave an unbound Draft Workflow with the work
- Clean: body "Test "<name>" was deleted. Close clears the canvas and starts a new draft."; "Close" only; a link to a Test whose name the tab never knew says "This Test was deleted." in place of the first sentence; no Could not load card on any read
- The watching tab shows no dialog and no card
