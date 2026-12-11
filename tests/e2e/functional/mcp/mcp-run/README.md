# V-MCP-START-EXECUTION-BUSY: start_execution during a run

`start_execution` called while a run of the same user is in progress is refused with the one sentence every start path gives (REQ-5.2.7.10).

## Prerequisites

- Backend and frontend running (standard functional-stack ports); no external service
- The shared E2E Environment (`ensureEnvironment` creates it if absent)
- `../mcp-lists/list-client.ts` for the one-shot MCP calls; `helpers/tracked-run.ts` for the seeds and the tracked run

## Steps

1. Seed through the backend API a Test that holds its run open with a Delay, a one-Log Test and a Suite of that Test, all named `zz-mcp-start_execution-busy ...`.
2. Start a tracked run of the holding Test through `POST /executions`.
3. Call `start_execution` for the one-Log Test, then for the Suite.
4. Wait for the first run to end; teardown stops any run of the spec's entities and deletes them.

## Validation

- Each call is a raised error whose only text is `Error executing tool start_execution: Another run is in progress. Wait for it to end or stop it, then run again.`
- `GET /executions` holds no run of the refused Test or Suite
- The first run ends passed
