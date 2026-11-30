# Canvas lanes: scopes, fan-out, Remote Execution and Halt built through the canvas

The scopes spec of V-CANVAS-LANES-FUNCTIONAL. What the case proves, the other
specs and the shared code are in `functional/workbench/canvas-lanes/README.md`.

| Case id | Spec | Proves |
|---------|------|--------|
| V-CANVAS-LANES-FUNCTIONAL (scopes) | `v-canvas-lanes-scopes-functional.spec.ts` | Try/Catch/Finally (catch; catch + finally; finally only), Parallel (two and three branches), Remote Execution, Halt (no exit) |

Shared code: `functional/workbench/canvas-lanes/lanes-helpers.ts`.

## Prerequisites

- Backend and frontend running, the shared execution environment and the
  viewport, as in `functional/workbench/canvas-lanes/README.md`.
- The scopes spec's Remote Execution case needs the `sshd` service of the
  real-service stack (see `tests/e2e/services/README.md`); the fixture carries
  the `127.0.0.1` sentinel in the SSH Session Open Host row and
  `injectServiceHost` rewrites it. User and password are the
  `helpers/config.ts` constants.

  ```bash
  ./scripts/e2e/e2e-stack.sh up --wait sshd
  ```

## Steps

1. Run `./scripts/e2e/e2e-targeted-local.sh integration/workbench/canvas-lanes/v-canvas-lanes-scopes-functional.spec.ts`.
2. The rest are steps 2 to 8 in `functional/workbench/canvas-lanes/README.md`.

## Validation

- **Drawn** and **Saved:** as in `functional/workbench/canvas-lanes/README.md`.
- **Run:** the run passes and the console holds exactly the lane texts the lane
  logic predicts, each as many times as it runs:
  - Try/Catch with catch: the try Log, then the failing block, the catch Log
    and then; with finally also the finally Log; finally only (nothing fails):
    try, finally and then.
  - Parallel: every branch Log and then once.
  - Remote Execution on `sshd`: the body Log and then once.
  - Halt: no exit dot; a drop below it and a Quick Insert after it place a Log
    with no link; nothing is saved from it; the run logs only the block before
    it.
