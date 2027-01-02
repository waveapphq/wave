# V-MCP-START-EXECUTION-BUSY: what start_execution refuses

`start_execution` called while a run of the same user is in progress is refused with the one sentence every start path gives (REQ-5.2.7.10); a deleted Test or Environment is refused by its reference.

## Prerequisites

- Backend and frontend running (standard functional-stack ports); no external service
- The shared E2E Environment (`ensureEnvironment` creates it if absent)
- `../mcp-lists/list-client.ts` for the one-shot MCP calls; `helpers/tracked-run.ts` for the seeds and the tracked run

## Steps

1. Seed through the backend API a Test that holds its run open with a Delay, a one-Log Test and a Suite of that Test, all named `zz-mcp-start_execution-busy ...`.
2. Start a tracked run of the holding Test through `POST /executions`.
3. Call `start_execution` for the one-Log Test, then for the Suite.
4. Wait for the first run to end.
5. Delete a Test and an Environment, and call `start_execution` with the id of each; teardown stops any run of the spec's entities and deletes them.

## Validation

- Each call is a raised error whose only text is `Error executing tool start_execution: Another run is in progress.`
- A deleted one: `Test '<id>' not found`, `Environment '<id>' not found`, in the same form
- `GET /executions` holds no run of the refused Test or Suite
- The first run ends passed
