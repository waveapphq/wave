# V-MCP-SESSION-HELD-FUNCTIONAL: what blocks an assistant, and what does not

Verify what the four authoring tools answer while a run or unsaved work holds the Workbench, and that an assistant's own watched build, run and fast writes do not end each other (REQ-5.2.7.16, REQ-5.2.7.17, REQ-5.2.7.18).

## Prerequisites

No service. The spec turns the MCP listener on until restart (backend port + 765) and makes its Tests from recipes. `openToolSession` of `helpers/mcp.ts` makes several calls from one MCP session.

## Steps

1. With a person's run going, with a debug run paused and with unsaved work, call `create_test_from_recipe`, `amend_test_from_recipe`, `build_test_from_recipe` and `amend_test_live_from_recipe`.
2. During a watched build, make a fast create, and start a run, from the same session.
3. During the assistant's own run, amend the Test that runs.

## Validation

- A run: finding `SESSION_HELD`, problem `Another run is in progress`, fix `Wait for it to end or ask the person to stop it, then retry.`; unsaved work: the words for another editor; nothing is stored
- The watched build ends saved; the run beside it answers `mirrored: false` and is not announced
- After the amend the run stays on screen to its end, and the tab then holds the Test as amended, with nothing unsaved
