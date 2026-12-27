# Playwright E2E Tests

End-to-end tests for WAVE. Tests verify the UI matches design wireframes and decisions.

## Running Tests

Run these from the root of the clone:

```bash
./scripts/e2e/e2e-targeted-local.sh <spec>    # one or more specs in one container
./scripts/gate/15-playwright.sh <spec>    # one or more specs, split across up to 8 containers
./scripts/gate/15-playwright.sh full      # all specs
./scripts/e2e/e2e-functional.sh           # all functional specs
./scripts/e2e/e2e-integration.sh          # all integration specs
./scripts/e2e/e2e-visual.sh               # all visual specs
```

Each of the three group scripts takes no argument and runs gate 15 with its group's name: `./scripts/gate/15-playwright.sh functional`, `integration` or `visual`.

Logs and artifacts go to `ci-output/` at the root of the clone; each script prints the path of its log as `Log:` at its start and its end.

Never run the Playwright configs in this folder straight on the host. Their setup resets the data of the backend on port 8000.

After `npm ci` in `tests/e2e/`, `npm run type-check`, `npm run check:specs`, `npm run lint` and `npm run test:list` start nothing and are safe on the host.

The required host is stated in CONTRIBUTING.

The harness makes a config copy with a secret key for every backend it starts.

## Data Seeding

Tests require seeded data. Each test has its own fixtures.

Two of the 16 fixture areas, as examples:

```
tests/e2e/
├── scripts/
│   ├── reset.sh              # Clear test data and Functions; system variables and a few settings stay
│   └── lib.sh                # Shared helper functions
└── fixtures/
    ├── dashboard/
    │   ├── v-dash-01/        # Empty state (reset only)
    │   ├── v-dash-02/        # Populated dashboard
    │   ├── v-dash-03/        # Execution progress test
    │   ├── v-dash-04/        # Recent executions section
    │   └── v-dash-05/        # Quick actions section
    └── lists/
        ├── v-list-01/        # Populated tests list
        ├── v-list-02/        # Empty state
        ├── v-list-03/        # Loading state
        ├── v-list-04/        # Error state
        └── v-list-05/        # Selection mode
```

A fixture README describes what its spec does in its container. Do not run its steps against your dev backend.

Two things outlive a spec unless it removes them:

- A spec that publishes a library Function deletes it with `?cascade=true` and checks each delete, as `deleteLibraryFunction` in `helpers/entry-behavior.ts` does. Functions go only at the global setup's and a fixture seed's reset, not after each spec, and a delete without `cascade` refuses a Function that a Test or another Function uses.
- A spec that opens `/workbench` without `?editTest=` and needs an empty canvas deletes `/workbench/session` in `beforeEach`. The auto fixture in `helpers/playwright-fixtures.ts` frees the workbench slot but not the draft the session holds.

### Usage in Tests

```typescript
import { exec } from '../../helpers/exec'

test.beforeAll(() => {
  exec('./tests/e2e/fixtures/dashboard/v-dash-02/01-seed.sh')
})
```

### Dashboard Tests

| Test | Description |
|------|-------------|
| [v-dash-01](fixtures/dashboard/v-dash-01/README.md) | Empty state with zero metrics |
| [v-dash-02](fixtures/dashboard/v-dash-02/README.md) | Populated dashboard with tests, suites, executions |
| [v-dash-03](fixtures/dashboard/v-dash-03/README.md) | Execution progress updates |
| [v-dash-04](fixtures/dashboard/v-dash-04/README.md) | Recent executions section variations |
| [v-dash-05](fixtures/dashboard/v-dash-05/README.md) | Quick actions section |

### Lists Tests

| Test | Description |
|------|-------------|
| [v-list-01](fixtures/lists/v-list-01/README.md) | Populated tests list with filters, pagination |
| [v-list-02](fixtures/lists/v-list-02/README.md) | Empty state with CTA (LIST-6) |
| [v-list-03](fixtures/lists/v-list-03/README.md) | Loading skeleton state (LIST-4) |
| [v-list-04](fixtures/lists/v-list-04/README.md) | Error state with retry (LIST-5) |
| [v-list-05](fixtures/lists/v-list-05/README.md) | Selection mode with bulk actions (BULK-1 to BULK-4) |
| [v-list-06](visual/lists/v-list-06.spec.ts) | Tests list interactions on the v-list-01 seed (LIST-1, LIST-2, LIST-7, BULK-*) |
| [v-list-07](fixtures/lists/v-list-07/README.md) | Populated suites list with filters, pagination |
| [v-list-08](fixtures/lists/v-list-08/README.md) | Suites empty state with CTA (LIST-6) |

**Note:** Timestamps are generated dynamically. Executions with `-old-` in ID get 48h-old timestamps.

## Test Phases

The specs form three groups. Each group has its folder, its Playwright config and its projects, and a
run takes the groups in this order:

| Group | What its specs do | Config | Projects |
|-------|-------------------|--------|----------|
| `functional/` | Run a Test or check behavior on WAVE alone | `playwright.functional.config.ts` | `functional-destructive`, `functional-workflow`, `functional-dark` |
| `integration/` | Need a service or a simulator: a service of the compose stack under `services/`, or a simulator the spec starts itself | `playwright.integration.config.ts` | `integration-destructive`, `integration-workflow`, `integration-dark` |
| `visual/` | Check looks on seeded data | `playwright.config.ts` | `empty-db-dark`, `fixture-dark`, `visual-workflow` |

A file that mixes kinds goes whole to the group of its highest need: integration over functional over
visual.

Functional and integration specs run in three projects each:

1. `functional-destructive`, `integration-destructive` - The specs that change stack-wide state
2. `functional-workflow`, `integration-workflow` - Every other spec of the group's folder
3. `functional-dark`, `integration-dark` - The specs that run in the dark theme

Visual specs run in three projects, the first two in the dark theme:

1. `empty-db-dark` - Empty-state and zero-metric tests, on a clean DB
2. `fixture-dark` - Every other spec under `visual/` (depends on `empty-db-dark`)
3. `visual-workflow` - The specs that run in the light theme (depends on no project)

The dark projects have a 30 s test and a 5 s expect timeout. The `*-destructive` and `*-workflow`
projects run in the light theme with a 10 s expect timeout and a 120 s test timeout in the functional
group, 300 s in the integration and visual groups, and accept the self-signed certificates of the HTTPS
services. The settings the configs share are in `setup/projects.ts`.

## Adding a Spec

A new `*.spec.ts` file under `functional/`, `integration/` or `visual/` is picked up by itself. Register one only when it

- must run on a clean database: add it to `emptyDbTests` in `playwright.config.ts`
- is destructive: add it to `destructiveTests` in its group's config, `playwright.functional.config.ts` or `playwright.integration.config.ts`

The specs of `functional-dark` and `integration-dark` are listed by path in `darkTests` of their config,
and those of `visual-workflow` in `workflowTests` of `playwright.config.ts`.

`npm run check:specs` names each spec file that no Playwright run holds. `npm run lint` fails on an
`expect` that runs only when a condition holds: compute the expected value first, then assert once.
Gate 06 runs both with the type check.

## Container-Sharded CI & Duration Balancing

`./scripts/gate/15-playwright.sh full` runs the full functional + integration + visual suite
across N podman containers (default 8; override with `WAVE_E2E_N_SHARDS`), each
with its own isolated backend/frontend stack. Given one group name (`functional`,
`integration` or `visual`) in place of `full`, it runs that whole group; `full` or
a group name with another argument is a usage error (exit 2). Given spec paths relative to
`tests/e2e/` in place of `full`, it runs only those files, on as many shards as there are files, 8
at most; a path that does not exist stops the run with `Spec not found: <path>`
and exit 2 before any container starts, and a file that no Playwright config
picks up stops it the same way with
`Not in any Playwright config: <path>`. It checks every listed path before it
deletes the last run's artifacts. A spec list skips the e2e type-check. 8 shards runs reliably on a
16-core host because (a) the work is duration-balanced so no shard runs hot far
longer than the rest, and (b) the shared `request` fixture
(`helpers/playwright-fixtures.ts`) retries idempotent backend reads on transient
connection resets that the per-container backend can throw under CPU contention.

The service stack (see [Real-Service Stack](#real-service-stack)) runs only when the
run holds integration: `full`, `integration`, or a list with a path under
`integration/`. A run without it starts no stack, stops no stack, and prints
`No service stack: the run holds no integration spec.`

A shard runs its functional, then its integration, then its visual files. Each
group starts on a new backend with an empty data folder, so it sees nothing another
group stored, and has its own globalSetup reset and its own report:
`functional-report.json`, `integration-report.json` and `visual-report.json`.

Playwright's `--shard` splits by test **count**, which leaves shards uneven
because per-test durations vary widely. Instead, each container runs
`scripts/e2e/e2e-shard-plan.mjs`, which reads the committed duration profile
`tests/e2e/shard-weights.json` and packs spec files into duration-balanced bins
(greedy LPT, functional + integration + visual jointly). The partition is deterministic, so
every container computes the same bins and selects its own slice. With no
profile present it falls back to count-based `--shard`; a spec list needs the
profile. With a group name the planner gets the group through `--groups` and
packs only that group's files. With a spec list the planner gets the files through `--specs` and packs
only those, with the same weights; listed `empty-db-dark` files still go together
onto one shard, which runs just those files.

The host runs the planner too, before the shards start, to learn each shard's
test count. It prints `Progress: shard 1/<k> <N>%, shard 2/<k> <N>%, ...` every
`WAVE_CI_PROGRESS_SECONDS` seconds (default 60), each share counting the tests a
shard has started against its count.

`empty-db-dark` runs once per CI run. The planner packs its files as one item;
the shard that owns it runs them first in its visual phase, on the clean DB that
phase's globalSetup leaves, and then its other visual files. Every shard names its
visual files one by one, with `--no-deps` and no project, so each project keeps its own
files and no other shard runs the `empty-db-dark` files again. A planner failure fails that
shard: a `--shard` fallback next to planned shards would leave files unrun.

**Refresh the profile after adding or materially changing tests:**

```bash
./scripts/gate/15-playwright.sh full        # green run writes per-shard JSON to ci-output/e2e-artifacts/
./scripts/e2e/generate-shard-weights.sh         # harvest -> tests/e2e/shard-weights.json
```

Refresh it only after a full run or a run of one group: a run of listed specs reports only those files.
A group that has no report in the artifacts keeps its table of the profile, so a
run of one group refreshes that group's weights alone.

The profile has one table per group (`functional`, `integration`, `visual`).
The profile holds each file's wall time, hooks included: Playwright reports a
test's `beforeAll` / `afterAll` time in the gap after it, so that gap goes to the
test's file. A failed test (Playwright's rule, so a `test.fail()` test that fails
is green) counts as its file's median passing test. Balance degrades gracefully
between refreshes (a file not yet profiled weighs its test count times the
median seconds per test).
Preview balance without running CI:

```bash
node scripts/e2e/e2e-shard-plan.mjs --shards 4 --artifacts ci-output/plan \
  --weights tests/e2e/shard-weights.json --e2e-dir tests/e2e
```

Add `--groups functional`, or any comma-separated list of groups, to preview only those.

### Targeted Runs (fail-first iteration)

`./scripts/e2e/e2e-targeted-local.sh` runs exactly the spec files you name in one
isolated container - the same image, services and ephemeral DB as a shard
of gate 15. Use it to watch a new spec fail before the fix and pass after; the
merge gate is the full `15-playwright.sh full` run. For many specs,
`15-playwright.sh <spec> ...` splits them across containers instead.

```bash
./scripts/e2e/e2e-targeted-local.sh functional/control-blocks/assert-control/v-ctrl-assert-functional.spec.ts
./scripts/e2e/e2e-targeted-local.sh integration/secrets/secret-leak-canary/v-secret-leak-canary-functional.spec.ts
./scripts/e2e/e2e-targeted-local.sh visual/control-blocks/v-ctrl-switch-01.spec.ts
```

Spec paths are relative to `tests/e2e/`. Paths under `functional/`, `integration/`
and `visual/` run in the config of their group; any other path stops the run with
`Not in a Playwright group: tests/e2e/<spec>` and exit 2. You can name all three
kinds in one invocation and a phase with no specs is skipped.

A targeted run starts only the services its integration specs need, and none for
functional and visual specs. `services/spec-services.json` lists them per folder:
the key is `<area>/<topic>` under `integration/`, the value is an array of compose
service names, empty for a folder that needs none. Give a new folder its entry with
every service its specs, fixtures and imported helpers use; a folder that uses
`k8s-gateway` also lists `kwok`, and one that uses `opensearch-gateway` also lists
`opensearch`. A folder with no entry starts every service, and the run prints
`No services listed for integration/<area>/<topic>: starting every service.`

The frontend bundle rebuilds only when missing or older than `frontend/src` (force with
`WAVE_E2E_REBUILD=1`). The log is `ci-output/ci-playwright-targeted.log` and the
artifacts land in `ci-output/e2e-targeted-artifacts/`.

## Real-Service Stack

The SSH, Remote, HTTP and Kubernetes suites under `integration/` run against a real
compose-orchestrated service stack (real `sshd` + interpreters, a nested jump
host, an internal HTTP target, an nginx TLS matrix, two forward proxies, two
kwok Kubernetes clusters, a Kubernetes gateway, a Kubernetes fault injector, raw
TCP and UDP targets, four databases, an OpenSearch node and an OCI registry),
not an in-process fake. It is managed by `scripts/e2e/e2e-stack.sh` and
documented in `services/README.md`. When the run holds an integration spec, CI
brings it up and the targeted runner brings up the services the specs need; both
tear down what runs at the end. Bring it up by
hand with `scripts/e2e/e2e-stack.sh up --wait`. Add a new
protocol service per the recipe in `services/README.md` - never add a new
in-process simulator for a protocol the stack can serve for real.

A mixed topic has a folder under `functional/` and one under `integration/`. Only
its integration specs need a service; a functional spec needs none.

The SSH hosts are `sshd` (127.0.0.1:9445, the main one), `sshd-no-sftp` (:9447,
SFTP subsystem removed), `sshd-no-fwd` (:9448, TCP forwarding off),
`sshd-banner` (:9446, prints one line on stdout before every command),
`sshd-badpy` (:9462, answers the interpreter version probe and then runs
nothing), `sshd-noexec` (:9465, its temp folder cannot run programs),
`sshd-nossl` (:9466, its `python3` cannot import `ssl`), `sshd-oldglibc`
(:9467, answers the interpreter probe with glibc 2.17 and runs every other
command) and `nested-sshd` (reachable only through `sshd` as a jump host). They
are one image; `sshd-noexec` runs the base config with a `noexec` temp folder,
and each other host runs the base config or its own config variant.

The Kubernetes services are `kwok` (published on 127.0.0.1:9460, a real
Kubernetes API), `kwok-internal` (the identical second cluster, reachable only
on the compose network), `k8s-gateway` (an nginx plain-HTTP path-prefix front
for `kwok`, reachable only on the compose network) and `k8s-stub`
(127.0.0.1:9461, a fault injector that answers discovery and fails only the
resource read). They back `integration/kubernetes/k8s-connect/`,
`integration/kubernetes/k8s-read/`, `integration/kubernetes/k8s-write/`,
`integration/kubernetes/k8s-exec/`, `integration/kubernetes/k8s-tunnel/`,
`integration/kubernetes/k8s-remote-exec/` and the kubernetes spec in
`integration/profiles/profile-drives-plugin/`; every one of those suites has its own
README.
`integration/kubernetes/k8s-tunnel/` also needs `sshd`, because it reaches `kwok-internal`
through an SSH tunnel; `integration/kubernetes/k8s-remote-exec/` needs `sshd` and
`k8s-gateway`, because it runs the read Blocks on the SSH host.
`integration/script-blocks/shell-blocks/` needs `sshd` for three cases only: the SH-12
remote-body run leg, SH-17 and SH-18. SH-17 and SH-18 also need `http-target`,
because they hold a remote request open against its `/delay` endpoint; the rest
of the suite, `functional/script-blocks/shell-blocks/` included, runs on the WAVE
host alone.
`integration/control-blocks/nesting/` needs `sshd` for its Remote Execution cells: every
cell with a Remote Execution container opens a connection-scoped session on the main
host and writes nothing there.
`integration/script-blocks/python-block/` needs `sshd` for `v-plugin-python-remote-functional`,
which runs the script under the SSH host's own `python3`.
`integration/ssh/sftp/` needs `sshd` (users `wave` and the chrooted SFTP-only
`dropzone`) and `sshd-no-sftp`, and its tunnel spec dials `sshd-no-fwd` by
service name as a far host not in WAVE's trusted hosts list. Each spec writes only its own
`e2e-<spec>-<uuid>` folder on the server and removes it after.

The OpenSearch services are `opensearch` (127.0.0.1:9477, HTTPS on the lab CA)
and `opensearch-gateway` (127.0.0.1:9478, a plain-HTTP `/os` path-prefix
front). They back `integration/opensearch/opensearch-search/`,
`integration/opensearch/opensearch-aggregate/`,
`integration/opensearch/opensearch-editor/`, the OpenSearch specs in
`integration/remote-execution/remote-exec/` and `integration/ssh/ssh-tunnel/`
(both also need `sshd`) and in `integration/profiles/profile-drives-plugin/`, and
`v-plugin-opensearch-02` in `integration/opensearch/opensearch-editor-states/`, whose README is
`fixtures/canvas/v-plugin-opensearch-02/README.md`; each other suite has its own README.

The proxy services are `http-proxy` (127.0.0.1:9458, open) and
`http-proxy-auth` (127.0.0.1:9459, login required). They back
`integration/network/network-proxy/`, which also needs `http-target`, `tls-lab`,
`kwok-internal` and `opensearch`. The Helm suites in `integration/helm/helm/` use the
chart repository on `tls-lab` (127.0.0.1:9463 and :9464) and, for
`v-helm-oci.spec.ts`, `oci-registry` (127.0.0.1:9482, HTTPS on the lab CA,
login required); each has its own README.

## File Structure

- Functional specs: `functional/<area>/<topic>/v-<name>.spec.ts`, usually ending in `-functional`.
- Integration specs: `integration/<area>/<topic>/v-<name>.spec.ts`, usually ending in `-functional`.
- Visual specs: `visual/<area>/v-<name>.spec.ts`.

The fixtures, helpers and README of a functional or integration topic are beside its specs, except the
seeds, fixtures and READMEs that are under `fixtures/`.

## Shared Helpers (`tests/e2e/helpers/`)

| Module | Provides |
|--------|----------|
| `canvas.ts` | Palette drag (`dragPaletteItemToCanvas`), a drag held mid-way so a spec can read the canvas during it (`holdDragAt`, `moveHeldDrag`, `releaseHeldDrag`, with `canvasPagePoint` for a point of the canvas), the viewport read (`readViewport`) and a wheel zoom to a set level (`zoomCanvasTo`), kebab helpers (`clickNodeKebabItem`, `expectNodeKebabItem`), canvas-load waits. Two geometry settles guard every coordinate read: `waitForViewportSettled` holds until React Flow's queued fitView has landed (`waitForCanvasLoad` already calls it), and `waitForCanvasBoxStable` holds until the canvas rect stops moving after a palette / console / Variable Manager toggle - call it at the toggle, once the panel's own `data-state` proves the toggle committed. `mockInventedTestReads(page, ids)` answers the load-time validation and the post-save re-read for Tests a spec invented with `page.route` - without it the real backend rejects an id it never stored, the canvas blocks and never reports itself ready |
| `run-ring.ts` | The run-state ring outside a Block (REQ-3.2.2.16, CANVAS-81): `blockCard` (the Block card the ring sits around), `runRing`, `expectRing(page, id, width, color)` (the ring's width, color and place outside the card, the card unbordered), `expectNoRing`, `RING_COLOR`, `pausedAmber` (the breadcrumb's paused dot color) and `cardLayout` (where a Block's name and description sit and how the description breaks) |
| `canvas-resize.ts` | Block and Note resizing: `resizeControls`, `resizeControl(page, id, side)`, `selectBlock`, `selectNote`, `dragResizeControl` (one drag by canvas px, returns the settled size), `pressResizeControl` (press and release with no move), `nodeSize`, `settledSize`, `nodeWrapper` and `undoToast` |
| `workbench.ts` | Toolbar undo/redo/save locators, `dragNodeBy` with transform readback, `digIn`/breadcrumb pops, context-menu toggles (`disableNode`), `selectEnvironment`, `runToTerminal`, `expectPinnedVersion`, Radix pointer-lock clear, Block sheet open / Save (`openBlockSheet`, `saveBlockSheet`), the Save warning before a Block Save makes variables secret (`secretPromoteDialog`, `confirmSecretPromotion(page, names)`), the breadcrumb Reset with the choices of the Reset window (`resetRun(page, choices)`), a Current value set in the variable's Edit window (`setCurrentValue(page, name, value)`: pencil, pill Current, field, Save; returns the variable's watcher opened on the Current value), a library Function card dragged under Start (`dropLibraryFunctionBelowStart(page, name)`) |
| `variable-create.ts` | The one variable window (VMGR-106) for a Test variable, a Function local, an input and an output. Add: `openCreateModal`, `openFunctionCreateModal`, `fillCreateWindow`, `createSimpleVariable`, `createFunctionParam`, `createDeclaration` (an enum input is `type` + `createEnum` + `enumValues` + `value` as its default), `cancelCreate` (answers Close when the window asks). Edit: `openEditWindow(page, name, { view })` from the row pencil in the scope shown (an open window is raised, not doubled), `editWindow`, `editFromWatcher`; the value pill (`valueSwitch`, `setValueView`: Initial / Current / Default); the value field (`valueField`, `valueEditor`, `setWindowValue` per face: text, number, true / false, list / map / table one-line text, enum pick, source, `null`; `expectWindowValue`); checkboxes (`windowCheckbox`, `setWindowCheckbox`); Allowed values (`fillAllowedValues`, `setAllowedValues`); rename (`renameInWindow`, `renameNotice`); Type / Kind confirms (`retypeInWindow`, `rekindInWindow`, `answerChangeConfirm`); secrets (`editProtectedValue`, `answerRemoveSecret`, `makeSecretQuestion`); `saveWindow` (waits for the write and the close) and `cancelWindow` with the Keep Editing / Close / Save question (`closeQuestion`). The "Edit value" sheet behind Open editor: `openValueEditor`, `setValueEditorView`, `valueEditorCode`, `replaceValueEditorCode`, `saveValueEditor`, `closeValueEditor`, `setValueEditorFormat`, `formatValueEditor`, `writeValueEditor` / `insertCreateCode`. Every window locator a helper returns is pinned to its window, so it stays that window as others open and close |
| `entity-variables.ts` | The Edit Variables dialog of a Suite, a Regression and the System Variables page: `variablesDialog`, `openEntityVariables(page, 'suite' \| 'regression', id)` (from the detail page), `openSystemVariables` (Edit Variables, a filled list) and `openSystemVariablesOnNewRow` (one new last row, whether the list is empty or not); rows (`entityVariableRow(dialog, name)`, `newEntityVariableRow`, `setEntityRowType` by its label); the value cell (`entityValueCell`, `openEntityValue` returns the "Edit value" sheet); `saveVariablesDialog` (waits for the close), `cancelVariablesDialog`; `createEntity(request, path, data)` seeds a Suite, Regression or Test and returns its id |
| `fn-seed.ts` | Node/edge builders (`logNode`, `delayNode`, `localFunctionNode`, `sharedNode`, `editModeSharedNode`), library publish (`publishLibraryFunction`, with optional local `variables`) + Test seed + View/Test open helpers, Function Block fields (`setFunctionFields`, `expressionInputs`) |
| `fn-block.ts` | Function Block seeds in the stored field shape (`localFunctionBlock`, `sharedFunctionBlock`, `editModeFunctionBlock`, `libraryFunction`, and the body Blocks `logBlock`, `csvBlock`, `setterBlock` (its row flags `expressionRows`, `templateRows`, `secretRows`, `entryTypes` written to the stored `variables.<row>` paths), `controlBlock`, `pluginBlock`; `BlockFields.secretFields` stores `config.secretFields`), save-refusal reads (`postTest`, `postFunction`, `messagesOf`, `testIdsNamed`, `functionIdsNamed`, `storedBlock`, `cleanUp`) and Block window steps (`openBlockWindow`, `saveBlockWindow`, `setFieldExpression`, `setFieldTemplate`, `addMapEntryExpression`, `offeredNames`, `badgeMessages`) |
| `fixture-import.ts` | Unique-name fixture import + zero-error validate gate + workbench open (`importFixtureTest`, `importValidateAndNavigate`), session id/variables reads (`getActiveSessionId`, `getSessionVariables`), host rewrites for the real-service stack (`injectServiceHost` / `injectSsh` option, `injectHttpHost` / `injectHttp` option). `importExpectingErrors` is the opposite gate: it imports a fixture that is MEANT to fail validation and returns the findings, persisting through the admin bulk route because `POST /tests` refuses an invalid workflow. `importThroughListPage(page, route, file)` drives a list page's Import dialog (Import, file, Validate, Import) and returns the review step's summary and warnings; `importedTestId` finds the Test such an import stored. `expectNothingSent(variables, probe)` proves no block sent a request before an http-echo `/retry` probe with the run's key (the probe answers attempt 1) |
| `secret-canary.ts` | Secret-leak checks: `SECRET_MASK`, `SECRET_ENVELOPE`, `FOREIGN_ENVELOPE` (an envelope this instance cannot open), `sweepStore` (store files holding a canary), `dirBytes`, `listStoreFiles`, `expectNoSecret` |
| `k8s-seed.ts` | Kubernetes object seeding for the kwok-backed read suites: `seedRun(request, profile)` creates a run-unique namespace pair and one profile's object set (`get`, `events`, `logs`, `top`, `impersonation`, `minimal`) and returns its own `teardown`; `SEEDED` carries every seeded name; `waitForPodEvents` / `waitForPodMetrics` poll with no hard-coded floor |
| `k8s-nodes.ts` | Canvas node and edge factories for TypeScript-built fixtures (`pluginNode`, `k8sConnectNode`, `k8sReadNode`, `k8sApplyNode`, `k8sDeleteNode`, `k8sScaleNode`, `k8sRolloutNode`, `k8sExecNode`, `k8sScriptNode`, `k8sCopyNode`, `sshSessionOpenNode`, `sshSessionExecNode`, `remoteExecutionNode`, `parallelNode`, `markerNode`, `delayNode`, `tryCatchNode`, `edge`, `handleEdge`, `chainEdges`, `stackNodes`), shaped so a built workflow imports identically to a checked-in fixture |
| `k8s-run.ts` | Shared run helpers for workflow specs: `startRun`, `finishRun` (gates the harvest on the run's own bookend marker), `finishRunAnyVerdict`, `expectNodeStatus`, `expectNodesSuccess`, `runTrackedTest`, `openRunHistory`, `fetchSessionReport`, `fetchExecutionReport` |
| `log-reader.ts` | Virtualized console readers (`getLogEntries`, `getLogTexts`, `getLogLines`, `getLogCopyTexts` for newline-preserving multiline entries); `waitForLogText` polls for a run's bookend line and returns the harvest - use it whenever asserting on a run's late log lines; `expectConsoleLine` asserts one exact line and `expectLineBefore` that one line comes before another (an exact message or a pattern). Functional specs keep the console readers only where what the console shows is what they check, and read their other runs from the run feed over the WebSocket instead. `recordRuns` (call it before the first Run) reads every run the page starts, `runRows`, `runEntries`, `runTexts`, `runLines` and `runCopyTexts` give its log in arrival order, `waitForRunText` polls until a marker line arrives, `setRunLogLevel` sets the lowest level read (DEBUG also makes the runs started after it write their DEBUG lines), `clearRunLog` matches the console's Clear, `setConsoleMinimumLevel` sets the console's Show (DEBUG also sets Log Level, so call it before the run), and `runSessionId` gives the latest run's session id |
| `api-run.ts` | A Test run with no Workbench page: `startApiRun` subscribes to the session's workbench and log topics and starts the run through the API, `finishApiRun` waits for the completion event and returns the verdict, the log rows and entries and each Block's paint (`paintFromEvents`), and `closeApiSockets` closes what a spec left open in its teardown |
| `profiles.ts` | `openProfileCreateDialog` - settles the profiles page's four mount fetches (the environment list gates the trigger) before opening the create dialog |
| `api-route.ts` | Forced API failures: `apiPathMatcher` matches one API path on the backend origin and the frontend `/api` proxy but never the SPA document served at the same path (`/profiles` and `/environments` are both), `failApiRoute` answers with the backend's real error envelope plus the CORS headers a cross-origin fulfill needs, and a failure marked `held` waits for the release it returns, `holdApiRoute` holds a real request back until the spec calls the release it returns, so a clean read lands only after the spec has checked what must come first, `throttleUploads` slows one page's outgoing bytes so an upload is genuinely in flight on the server while it is observed, `countApiFetches` counts one path's fetches |
| `poll.ts` | `pollFor(read, { timeout, intervals, message })` calls `read` until it gives a value other than undefined and returns that value, through `expect.poll` with the given timeout, intervals and failure message, so no spec sleeps between reads |
| `page-block.ts` | Blocked-page state after a failed supporting read: one route matcher per read (`PROFILE_TYPES_ROUTE`, `SUITE_TAGS_ROUTE`, `SUITE_NAMES_ROUTE`, `FUNCTION_TAGS_ROUTE`, `ENVIRONMENT_TAGS_ROUTE`, `TEST_TAGS_ROUTE`, `REGRESSION_TAGS_ROUTE`, `SYSTEM_VARIABLES_ROUTE`, `WORKBENCH_SESSION_ROUTE`, `testValidateRoute`, `testWorkflowRoute`, `functionUsageRoute`, `functionVersionRoute`, `functionRoute`) plus the primary-read matchers (`PROFILES_LIST_ROUTE`, `SUITES_LIST_ROUTE`, `TESTS_LIST_ROUTE`, `FUNCTIONS_LIST_ROUTE`); `startAtRoot`, `failEnvironmentNames`, `blockedCard`, `blockedTitle`, `isRouteContentInert`, `routeContentFilter`, `expectBlockedWith`, `expectNotBlocked`, `expectSurfaceLive`, `retryBlockedPage`, `openBlockedDetails`, `stripBlockedOverlay` (deletes the card and every other layer so the page underneath can be proven dead), `focusLocation` |
| `config.ts` | The shard's ports/URLs, `E2E_ENV_NAME`, `ensureEnvironment`, `STORAGE_BASE_PATH` (the shard backend's store root for raw at-rest reads) |
| `playwright-fixtures.ts` | `test`/`expect` with read retries and a free workbench slot (always import from here, not `@playwright/test`) |
| `code-editor.ts` | `leaveExpressionEditor(editor)`: the one way a spec leaves a code editor (an expression field, a create or inspect window, an Edit value sheet, a script body). It blurs the focused editor inside `editor` and asserts no suggestion list is open; a list still waiting to open never opens after the blur, so nothing covers the next click. Never a click elsewhere or an Escape, which could close the sheet. `SUGGESTION_LIST` is the list selector |
| `zip-reader.ts` | Reads an archive a download produced without any dependency: `listZipEntries`, `zipEntryNames` and `readZipEntry` / `readZipEntryText` for one member's decompressed bytes. Use it wherever a spec must assert what an export, backup or artifact archive actually carries rather than only its PK magic |
| `zip-writer.ts` | Writes an archive from members a spec built itself, without any dependency: `buildZip(members)` takes `ZipMember` entries (`{ name, data }`) and stores each one uncompressed. Use it to hand WAVE a backup or import archive whose member was changed after the download (a dropped key, a character that cannot be stored); read the result back with `zip-reader.ts` |
| `table-transform.ts` | The CSV / Excel config sheet's Transform section: `addSort` (column name + direction), `addFilterBlock` (column name + "as" type), `addFilterLiteral` (operator by its label, then the value unless the operator takes none), `filterOperatorOptions` (the labels a literal condition's operator select offers), `filterBlocks`; `addSortOn` (a column by name or by index), `setFilterAsType`, `setFilterCondition` (operator and value of the nth literal row); the stored shape (`storedFilter`, `storedSort`, `withoutIds`, `nameRef`, `indexRef`); the shared matrix (`FILTER_DATA`, `FILTER_COLUMNS`, `FILTER_CELLS`, `SHEET_BUILT_CELLS`, `filterCell`, `SORT_DATA`, `SINGLE_SORT_CELLS`, `PRIORITY_SORT_CELLS`); sources (`csvText`, `buildWorkbook` with booleans and a null cell left out, `transformSource`); generated Tests (`transformNode`, `tableVariables`, `filterMatrixSeed`); run reads (`runAndReadSession`, `keptIds`, `keptIdsByName`) |
| `condition-builder.ts` | Condition rows of the check blocks (Assert, If/Else, Switch, While, Wait Until) through the config sheet: `CHECK_BLOCK_PALETTE` (the palette item of each), `conditionBody` / `openConditionBody` (one condition list, a branch card opened when collapsed), `addLiteralRow`, `addExpressionRow`, `rowPath`, `pickConditionVariable`, `operatorTrigger`, `pickOperator` (by its label), `operatorOptions` (the labels a row offers, in order), `valueBox`, `setReference`, `referenceToggle`, `setReferenceExpression`, `setRootJoiner`, `addSwitchCase`, `addSwitchDefault`, `setWaitTiming`; `storedConditionRows` reads the stored rows back |
| `value-field.ts` | Reads and drivers of a Block row's one value field (FIELD-1..FIELD-7): its box, input, overlay and state marker (`fieldBox`, `fieldInput`, `fieldOverlay`, `stateMarker`), the expression box and its hint, the expand, reset, null and {x} buttons (`expandButton`, `resetButton`, `nullButton`, `expressionToggle`), tooltips and the muted look (`fieldTooltip`, `expectTextMuted`, `textLook`), and the switch warning with its exact texts (`switchWarning`, `askSwitch`, `answerSwitch`); the same field outside a table row (a condition value, a lane limit, a Setter value), keyed on its stem: `cellShell`, `cellBox` (the input group, or the {x} / Template code box), `cellInput`, `cellOverlay`, `cellStateMarker`, `cellError` |
| `default-rule.ts` | The default rule on a Block row (FIELD-2, FIELD-3, FIELD-7): the gray default and the user value (`expectGrayDefault`, `expectGrayEmptyDefault`, `expectNullNotSet`, `expectEmptyNotSet`, `expectUserValue`), the {x} hint and expression text (`expectDefaultKeyHint`, `expectExpression`, `typeExpression`), the switch warning (`expectSwitchWarning`, `switchWithAnswer`, `switchSilently`) and the stored result (`storedFields`, `expectNothingStored`, `expectStored`) |
| `list-fields.ts` | Reads of a row's box, line, icons and look (FIELD-1, FIELD-9, FIELD-10): the row's parts (`fieldRow`, `fieldBox`, `fieldExpand`, `fieldReset`, `fieldToggle`, `fieldLabel`), its one line (`oneLine`, `lineCount`, `lineSegments`), geometry (`rectOf`, `expectInside`, `expectUncovered`, `expectCut`), `openGroup`, `closeUnchangedSheet`, `storedBlock`, `tlsCapabilities` and `deleteSeededTest` |
| `entry-editors.ts` | The list, map, table and Parts editors (FIELD-1, FIELD-10, FIELD-13): opening them from a Block row or a variable window (`openBlockEditor`, `openPartsEditor`, `openVariableEditor`, `openNestedEditor`), the parts of one entry (`mapEntry`, `listItem`, `tableCell`, `partRow`: key box, value box, null button, {x}, expand, Type pill) and the geometry and computed-style reads their look specs assert (`rectOf`, `colorLook`, `expectVisuallyDisabled`, `inBothThemes`); selectors only, never class names |
| `entry-behavior.ts` | The type change and {x} switch questions of an entry (FIELD-6, FIELD-7, FIELD-13): `expectTypeChangeQuestion`, `answerTypeChange`, `pickEntryType`, `expectSwitchQuestion`, `answerSwitch`; the text of an entry's {x} box (`codeText`, `writeCode`), the unsaved-secret line, `deleteAndEdit`, and the saves a behavior spec reads back (`saveBlockAndTest`, `runTest`, `storedNode`) |
| `choice-tls.ts` | Choice values a Block holds from creation, the Cipher Suites field and its picker, and the time picker (FIELD-8, FIELD-9, FIELD-10): `catalogChoiceDefaults`, `storedValues`, `expectHolds`, `pickChoice`, `setTrueFalse`; `cipherCatalog`, `defaultCiphers`, `expectGrayList`, `expectOwnList`, `openCipherPicker`, `savePicker`; `openTimeFromExpand`, `setRelativeAmount` |
| `number-entry.ts` | Number box keystrokes and pastes (`typeKeys`, `typeAtEnd`, `pasteOver`, `expectTypedAs`), refused saves (`refusalOf`, `messagesOf`, `expectBlocked`), import dry runs (`importDryRun`, `validateInDialog`) and a response's raw JSON text, every digit kept (`rawBody`), shared by the number rule specs (REQ-3.1.3.14) |
| `number-rule.ts` | Shared steps of the number rule specs (REQ-3.1.3.14): save refusals (`expectTestRefused`, `expectFunctionRefused`), raw JSON bodies (`sendJson`, `postJson`, `rawJson`, `withPlaceholders`), sheet reads (`typeNumber`, `clearNumber`, `badgeLines`), DEBUG lines (`ioLines`) and recipe refusals over MCP (`callToolRaw`, `recipeErrors`) |
| `run-fill.ts` | The run fill specs' Test Data (`uploadRunFillData`), the kwok workload they roll (`createDeployment`, `restartStamp`), stored-field reads (`storedBlock`, `expectLeftOut`) and the run lines they read (`httpSendLine`, `deploymentRestartLine`) |
| `mcp.ts` | MCP settings reset / until-restart enable (`resetMcpSettings`, `enableMcpUntilRestart`), endpoint probes (`askMcpEndpoint`, `askMcpSession`), a held client session (`connectMcpClient`), one-shot tool calls through the SDK client (`callTool(port, tool, args)` returns the `{ isError, payload }` envelope; `callToolAsync` returns it as a promise, for a tool that answers only when its work ends, such as a watched build or change; `startCancelableCall` starts such a call that the spec can `cancel()` before it answers, which also ends the client's session, the way an assistant that drops goes; `callToolItems` keeps every text item of the answer, since a listing tool sends one item per row) and a recipe text read as data (`recipeData`, such as a `get_test_recipe` readback) |
| `testdata.ts` | The per-test Test Data HTTP surface: `uploadTestData` (one file per request, fields in the order path, replace, then the file part), `createTestDataFolder`, `deleteTestDataEntry`, `readTestDataListing` / `listTestDataPaths`, `readTestDataContent` / `readTestDataBytes`, and `readTestDataUploads` (what is in flight and what did not land). Seed a test's own files through it and read every assertion back from it; the sheet's own locators stay with its suite |
| `opensearch-stack.ts` | Admin-side OpenSearch access for specs: the `wave-e2e` template, index create and `_bulk` seed, per-token cleanup, API token mint / revoke, oracle searches, field counts, search-task watch, slow-query calibration, and the F-LOGS / F-METRICS / B-PAGE / S-SLOW / D-DAILY data |
| `theme.ts` | `toggleTheme(page)` clicks the shell's theme toggle, waits until the page carries the other theme and returns it (`'light'` or `'dark'`). Use it wherever a visual spec repeats its checks in the second theme |
| `ws-events.ts` / `exec.ts` / `edge-drag.ts` / `dashboard.ts` | WS subscribe capture, shell exec, edge dragging, dashboard waits |

Before writing a new spec-local helper, check these modules; extend them
instead of re-rolling per-spec copies.

The table covers the common modules. `helpers/` holds a few more.

## Test ID Convention

`V-<AREA>-<NN>`, such as `V-DASH-02`, `V-LIST-05`, `V-CANVAS-16`.

## Test Structure

```typescript
/** V-LIST-02: the empty Tests list gives new users a clear call to action (LIST-6). */

import { test, expect } from '../../helpers/playwright-fixtures'

test.describe('V-LIST-02: Tests List Empty', () => {
  test('V-LIST-02: empty state renders with clear call-to-action', async ({ page }) => {
    await page.goto('/tests')

    const emptyState = page.getByTestId('empty-state')

    // 1. Empty state container is centered
    await expect(emptyState).toBeVisible()
    await expect(emptyState).toHaveCSS('text-align', 'center')

    // 2. Heading reads "No tests yet"
    const heading = emptyState.getByRole('heading')
    await expect(heading).toHaveText('No tests yet')

    // 3. CTA button is primary variant
    const cta = emptyState.getByRole('button', { name: 'Create Test' })
    await expect(cta).toBeVisible()

    // 4. No table visible
    await expect(page.locator('table')).not.toBeVisible()
  })
})
```

## Selector Priority

Use in this order (most preferred first):

1. **Role selectors** - `page.getByRole('button', { name: 'Create Test' })`
2. **Test IDs** - `page.getByTestId('tests-table')`
3. **Semantic HTML** - `page.locator('main')`, `page.locator('aside')`
4. **Text content** - `page.getByText('No tests yet')`

Avoid: class selectors, complex CSS chains, XPath.

**Tip:** Use `exact: true` when matching by name to avoid partial matches:
```typescript
// BAD: matches "Search" AND "OpenSearch Index..."
page.getByRole('button', { name: 'Search' })

// GOOD: matches only exact "Search"
page.getByRole('button', { name: 'Search', exact: true })
```

## Common Assertions

```typescript
// Visual
await expect(element).toHaveCSS('width', '240px')
await expect(element).toHaveCSS('background-color', 'rgb(250, 250, 250)')

// Accessibility
await expect(element).toHaveAttribute('aria-label', 'Close')
await expect(element).toBeFocused()

// State
await expect(button).toBeEnabled()
await expect(element).toHaveText('Expected text')
await expect(page.locator('[data-testid="row"]')).toHaveCount(5)

// Page
await expect(page).toHaveURL('/tests')
await expect(page).toHaveTitle('Tests | WAVE')
```

## Test Categories

Each screen typically needs:

| Category | Verifies |
|----------|----------|
| Layout | Position, spacing, alignment |
| States | Empty, loading, error, populated |
| Interactions | User actions, feedback |
| Accessibility | Keyboard nav, focus, ARIA |

---

*Reference design decisions by ID (e.g., LIST-6, CANVAS-9) in test comments for traceability.*
