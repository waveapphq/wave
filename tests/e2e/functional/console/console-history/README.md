# Console Lines of the Open Canvas

| Spec | Covers |
|------|--------|
| `v-console-older-lines.spec.ts` | V-CONSOLE-OLDER-LINES: 12,000 lines and a second run: scrolling up reaches the first line, down again shows every line, and Clear console ends what scrolling back finds |
| `v-console-end-order.spec.ts` | V-CONSOLE-END-ORDER: the last lines of three runs stand in the order written |
| `v-console-canvas-closed.spec.ts` | V-CONSOLE-CANVAS-CLOSED: closing a Function, opening another Test, New Test, a Function loaded by its address, and the Execution page and back |

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- Shared E2E Environment (`ensureEnvironment` creates it if absent)
- No fixture file: each spec saves its own Tests, Function and Suite through the API and deletes them

## Steps

1. Run a Test that prints numbered lines, then scroll its console to both ends
2. Run a burst of lines followed by five Log Blocks, three times
3. Run a Function or a Test that writes an ERROR line and a file, then leave it each way

## Validation

- **Older lines:** the view stays on its line while a page loads; no numbered line is missing on the way down
- **Order:** the console equals the written order line by line and ends with the run's closing line
- **After leaving:** an empty console, no error count, status Idle, no files, and no lines in `GET /workbench/session/logs`; the Execution page and the Workbench each show only their own lines; a Function loaded by its address over a Test starts on the default Runtime Options; loaded over a finished run it opens with no question and an empty console, and the server keeps that run and its files
