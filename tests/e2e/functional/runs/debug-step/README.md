# Debug Step / Skip-Routing Functional Tests

Functional E2E coverage for Step Over / Step Into / Skip Block
routing. Drives a real workbench debug session for
each scenario and asserts on engine-side outcomes (node statuses, console
markers, terminal session state).

The Repeat Step spec needs a service and is in
`integration/runs/debug-step/README.md`. `helpers.ts` here is shared with it.

## Prerequisites

The specs of this folder need no service.

- Backend running on the worker's backend port
- Frontend running on the worker's frontend port
- Shared E2E environment present (handled by `ensureEnvironment` at test start)

## Fixtures

- `fixture-step-loop.json` - For-Loop count=3 with body Log `f'iter-{i}'`
  and an after-loop Log. Shared between the Step Over and Step Into specs.
- `fixture-skip-routing.json` - For-Loop with body Log `inside-body` and an
  after-loop Log. Used to verify single-egress cascade-skip routing.
- `fixture-skip-blocked.json` - Two-branch If-Else with branch_if Log `T`
  and branch_else Log `F`. Used to verify Skip Block is rejected on a
  diverging parent at both the API and UI layers.
- `fixture-repeat-run.json` - A Python Block between two Logs. Used to verify
  the script editor's Run comes back after a repeat at a paused Block.

## Steps

Each spec runs a single self-contained scenario:

1. Import its fixture via `POST /tests` and validate via
   `GET /tests/{id}/validate` (zero errors required).
2. Open `/workbench?editTest=<id>` and toggle the relevant breakpoint /
   debug option.
3. Click `Debug` to start a debug run.
4. Drive the Paused Toolbar verb under test (Step Over / Step Into /
   Skip Block) and assert on the resulting pause state.
5. `Continue` to terminal where appropriate.

## Validation

- Engine reaches the expected pause node (`data-paused="true"`) and pause
  reason (Console line `⏸ Paused at <Name> (<reason>)`).
- Per-node execution status (`data-execution-status`) is correct for the
  scenario (e.g. body skipped after Skip Block).
- Console contains the expected logs (e.g. `iter-0`/`iter-1`/`iter-2` after
  Step Over, no `inside-body` after a cascade-skip).
- Skip-blocked spec asserts the API returns 409 with the anchored message
  `^Cannot skip branching block 'if-else': step into a branch and skip a
  leaf instead$` and that the Paused Toolbar Skip Block button has
  `aria-disabled="true"` plus the matching `title` tooltip.

## V-DEBUG-PAUSED-TOOLBAR-WRAP

`v-debug-paused-toolbar-wrap-functional.spec.ts` - the paused toolbar stays one row and goes icon-only when
its labels do not fit (REQ-3.2.1.3, CANVAS-80). No fixture file: the spec builds a Test of a Log, a 3 s Delay
and a Log in code.

### Prerequisites

- The same stack as above.

### Steps

1. Seed the Test via `POST /tests` (zero validation errors) and open it at a 1280x720 window, drawn in
   Liberation Sans, the font of the approved picture; read the canvas height.
2. Pick the shared environment, turn on "pause on first" and start a Debug run; it pauses on the first Log.
3. Read the toolbar and hover each paused button; widen the window to 1440px, then to 1920px,
   and read it again at each; narrow it back to 1280px.
4. Continue; read the canvas height while the Delay runs and after the end.

### Validation

- 1280px: the toolbar is one 48px row; the seven paused buttons, Step Over to Focus Current, show no text,
  each keeps its label as its accessible name and shows it as its tooltip.
- 1440px and 1920px: one 48px row with every label shown; at 1440px Save and Edit show their names as tooltips.
- The canvas height is the same idle, paused, running and after the run, which ends `passed` with the
  second Log `success`.

## V-DEBUG-SKIP-PAUSED

`v-debug-skip-paused-functional.spec.ts` - a Skip toggle on a later Block and Skip Block at the pause paint
Skipped at once and match a reload (REQ-3.2.2.2). No fixture file: four Logs in a chain, built in code.

### Steps

1. Seed and open the Test; set breakpoints on Log A and Log B; Debug to the pause on Log A.
2. Toggle Skip on Log D from its menu; reload while paused.
3. Press Skip Block; it pauses on Log B; Continue to the end.

### Validation

- Log D, the Block the user toggled, reads `data-skipped="true"` with the SKIP badge within 2 s, with no
  `Skip Update Error` toast, and still does after the reload.
- Log A, after Skip Block, reads `data-execution-status="skipped"` with no SKIP badge within 2 s, the same as
  after a reload, with no `Skip Update Error` toast.
- The run ends `passed`; Log A and Log D read `data-execution-status="skipped"`, Log B and Log C `success`;
  Log B and Log C ran, Log A and Log D never logged.

## V-DEBUG-REPEAT-RUN-ENABLED

`v-debug-repeat-run-enabled-functional.spec.ts` - the script editor's Run is enabled again as soon as a
repeat at a paused Block ends (REQ-3.2.1.4). Fixture `fixture-repeat-run.json`: a Python Block between two
Logs.

### Steps

1. Seed and open the Test; set a breakpoint on the Python Block; open its script editor; Debug to the pause.
2. From then on, the page's WebSocket drops the pause event a repeat sends, so Run must come back from the
   repeat's own answer.
3. Three times: type a new script and press Run; wait for the repeat's answer, its log line and the
   paused session.

### Validation

- After each repeat, Run is enabled within 2 s and the run stays paused on the Python Block.

## V-DEBUG-REPEAT-CONTAINER-PAUSED

`v-debug-repeat-container-paused-functional.spec.ts` - Repeat Step on a For whose body fails leaves the session
paused; a reload shows it paused with every button, and Continue ends it failed (REQ-3.2.1.4). No fixture file:
the spec builds a Test of a For around a failing Log in code.
