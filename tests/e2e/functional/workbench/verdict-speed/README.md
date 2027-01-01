# V-VERDICT-LARGE-TEST: the verdict soon after the server's end

The Workbench shows the verdict of a large Test within 1 s of the server's `execution_completed`, measured as the best of three runs (REQ-3.2.2.15).

## Prerequisites

No service. The spec imports the 77-Block Test with Break loops, `../../control-blocks/break-control/fixture.json`, under a unique name through `POST /tests` and validates it.

## Steps

1. Before the page loads, record in the page the send time of the first `execution_completed` event and the moment the Workbench status first shows a verdict.
2. Open the Test in the Workbench, pick the E2E Environment and press Run.
3. Open the Test again and run it the same way two more times, three runs in all.

## Validation

- The server ends each of the three runs passed and the Workbench shows passed
- The smallest of the three times from the event's send time to the verdict on screen is at most 1000 ms
