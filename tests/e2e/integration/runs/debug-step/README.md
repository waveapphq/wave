# Debug Repeat Step Integration Test

Integration E2E coverage for Repeat Step
(`v-debug-repeat-step-functional.spec.ts`). Drives a real workbench debug session
and asserts on engine-side outcomes (node statuses, console
markers, terminal session state). The Step Over, Step Into and Skip Block specs
and the shared helper, `functional/runs/debug-step/helpers.ts`, are in
`functional/runs/debug-step/README.md`.

## Prerequisites

- Backend running on the worker's backend port
- Frontend running on the worker's frontend port
- Compose stack `http-echo` service reachable (brought up by the CI / targeted runner)
- Shared E2E environment present (handled by `ensureEnvironment` at test start)

## Fixtures

- `fixture-repeat-step.json` - Try-Catch wrapping a flaky HTTP plugin that
  hits the `http-echo` stateful `/timeout` endpoint. The first request
  times out (HTTP plugin raises TimeoutError) and the endpoint is disarmed
  for the retry, so the second request returns instantly. Then-egress logs
  `tc-passed`; catch-egress logs `tc-caught`.

## Steps

The steps in `functional/runs/debug-step/README.md`, with Repeat Step as the Paused
Toolbar verb under test.

## Validation

The checks in `functional/runs/debug-step/README.md`, for this scenario:

- Per-node execution status (`data-execution-status`) is correct for the
  scenario (e.g. HTTP success after a successful Repeat).
- Console contains the expected logs (e.g. no `tc-caught` when
  final-attempt-wins routes through `then`).
