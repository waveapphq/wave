# V-RUN-RECONNECT-FUNCTIONAL: a run seen through a lost connection

After a lost connection, or a first read that comes late, a tab shows the run's true state, its end included (REQ-5.2.7.15, REQ-5.2.1.4).

## Prerequisites

No service. The spec seeds its Tests through the backend API. `helpers/page-backend.ts` carries the page's requests and WebSocket to the shard's own backend, so the spec can cut one tab off.

## Steps

1. Run a Test with a holder and a watching tab, cut both off, let the run end, connect them again.
2. Cut the holder off while the run goes from one Block to the next, and connect it again before the end.
3. Cut the holder off, clear the session through `DELETE /workbench/session`, and connect it again.
4. Hold back the watching tab's first read of a half-second run until the run has ended.

## Validation

- The tab reads the run's real end, with every Block, the value of `follow_progress` and every line once
- A run still going goes on in the tab, with the Blocks it missed
- A cleared session reads Stopped, and no tab says that WAVE restarted
