# Session Ownership & Live Mirroring

Two-context E2E proof that one holder edits while every other viewer mirrors
read-only, the full take-over protocol, and the tab-lifetime rules that keep a
session from being lost while its tab is still open.

## Prerequisites

- Backend + frontend E2E stack (started by `scripts/gate/15-playwright.sh` or `scripts/e2e/e2e-targeted-local.sh`).
- No seed for the mirror / take-over / continuity walks. Each test drives the
  single GLOBAL ownership slot directly and resets it (force -> release) in
  `beforeEach` / `afterEach`.
- The continuity test that opens another test seeds one extra Test via `POST /tests` (the other test the
  watcher opens).

## Steps

Each test opens two or three isolated browser contexts (distinct "users")
against one backend. The first to open `/workbench` claims the editing lock;
the others mirror read-only.

## Specs

- `v-sess-mirror-functional.spec.ts` - live canvas + variable mirroring, the
  read-only lock (canvas `data-readonly`, environment selector, Runtime
  Options, Run, Debug, Variable Manager create + row mutation), the holder liveness
  signal and the "N watching" pill, and the assistant-held See connection
  deep-link.
- `v-sess-takeover-functional.spec.ts` - request / approve / deny, force
  (replaces the holder's open approval modal with the taken-over outcome; no
  toast), cancel (retracts the pending request), and the holder leaving, which
  promotes nobody: every watcher detaches to the amber no-holder banner and
  becomes the holder only by pressing Take Session; and the holder's tab closing
  while a request waits, whose notice says that the tab was closed.
- `v-sess-assistant-claims-functional.spec.ts` - an assistant's run gives nothing back to a tab that
  announced its leaving, and does to one that was reloaded; unsaved edits of a tab a script pushed out
  refuse a create, an amend and a watched build until that tab is gone.
- `v-sess-shown-test-functional.spec.ts` - a late answer about the holder and a late restore of the last
  Test change nothing; a Test amended while a tab browsed it is read again at the take-over; Watch Session
  during a run shows the run's Test; a watching tab reads its Test's suites again on its return.
- `v-sess-continuity-functional.spec.ts` - the session belongs to the tab: the
  browse-away / reload / come-back walk with a watcher present, the
  holder keeping the session while it is away from the Workbench, and a
  mirroring tab opening another test without an unsaved-changes dialog.
- `v-sess-draft-secrets-functional.spec.ts` with `fixture-draft-secrets.json` - the holder types a new
  value over a secret variable, a credential field, a secret Variable Setter row, a secret Function
  input and a secret Function local, and saves nothing. A watching tab and one that joins later get
  each of them only masked or sealed, read from their socket frames. After a take-over, after a reload
  of the tab that typed and after a reload of the tab that took over, Run uses the typed values (each
  Log prints their last 12 characters) and Save stores them (read from the plaintext export).

## Validation

Every assertion anchors on observable state - the holder banner text and its
`data-holder-kind`, the `data-readonly` canvas, disabled controls and their
explanatory tooltips, the outcome-modal copy, a mirrored node / variable, and
the backend `/workbench/ownership` holder - so losing a behavior breaks the
test (REQ-5.2.7.15 / REQ-5.2.7.16).
