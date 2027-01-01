# Functional Tests

End-to-end tests that exercise real backend execution - importing fixtures, running workflows, and verifying results against the actual API. They need WAVE alone, no service or simulator. These tests are **separate from integration and visual tests** and use their own Playwright config. The tests that need a service or a simulator are in [../integration/README.md](../integration/README.md).

## Running

```bash
# From the root of the clone: the whole functional group
./scripts/e2e/e2e-functional.sh

# All three groups
./scripts/gate/15-playwright.sh full

# Run specific specs, with paths relative to tests/e2e/:
./scripts/e2e/e2e-targeted-local.sh functional/control-blocks/assert-control/v-ctrl-assert-functional.spec.ts
```

Each of these runs starts the backend and the frontend in their containers. A run of functional specs starts no service stack; only `full` does, for the integration group.

**Important**: Functional tests are NOT registered in `playwright.config.ts`. They run exclusively via `playwright.functional.config.ts`. Gate 15 (`15-playwright.sh`) runs them as a separate step, before the integration and visual tests.

## Execution Order

Three projects, declared in this order and with NO Playwright `dependencies` between them:

1. **`functional-destructive`** - Backup/restore, import/export, global variables and the other specs of `destructiveTests` (reset DB, CRUD operations)
2. **`functional-workflow`** - Every other spec under `functional/` (fixture-based, non-destructive)
3. **`functional-dark`** - Specs in the dark theme with the 30 s test and 5 s expect timeouts (the specs of `darkTests`)

A dependency is deliberately absent: it would force `--shard` to replicate every destructive test into every shard. Isolation comes from the shard instead - each shard container runs a single worker against its own backend stack with its own store root (`WAVE_STORAGE_BASE_PATH`). Backup-restore also resets the database in `afterAll` to leave a clean state.

## Test Categories

### Workflow Execution Tests (fixture-based)

These tests follow a common pattern: load a `fixture.json` containing a pre-built workflow, import it via `POST /tests`, navigate to the workbench, run the workflow, and verify node statuses + console log output.

| Suite | Directory | Nodes | Coverage |
|-------|-----------|-------|----------|
| [Log Plugin](#log-plugin) | `data-blocks/log-plugin/` | 14 (1 VarSetter + 13 Log) | All 5 severity levels, expression messages, type coercion, arithmetic |
| [Variable Setter](#variable-setter) | `variables/variable-setter/` | 11 (2 VarSetter + 7 Log + Start + End) | Literal scalar types, expression resolution, variable propagation |
| [Delay Control](#delay-control) | `control-blocks/delay-control/` | 11 (4 Delay + 1 VarSetter + 6 Log) | Literal/expression durations, output bindings, sequential delays, 1ms boundary |
| [Wait Until Control](#wait-until-control) | `control-blocks/wait-until-control/` | `fixture-watch-wires.json` (one Retry wait) | Which wires a Wait Until keeps when its mode changes and when a Test is saved; the waiting itself, against `http-echo`, is in [the integration group](../integration/README.md#wait-until-control) |
| [XML Parser](#xml-parser) | `data-blocks/xml-parser/` | 14 (4 XML Parser + 10 Log) | Combined/individual mode, type coercion, error handling, namespace queries |
| [Assert Control](#assert-control) | `control-blocks/assert-control/` | 29 (1 VarSetter + 13 Assert + 15 Log) | The six types other than table and their comparison operators, groups, expressions, single/split branching; null and table checks are in [Checks on Null](control-blocks/null-checks/README.md) |
| [MCP Run Report](#mcp-run-report) | `mcp/mcp-report/` | Three JSON fixtures: 9 Blocks (If/Else, Switch, For, `if` with no `else`, Assert, Logs), 6 Blocks (If/Else with two branches that rejoin) and 4 Blocks (three Logs and a Delay, with a secret variable) | `get_run_report` and `get_failure_report` over the live MCP endpoint name each Block by the containers it sits in, never by an If/Else; every Block of a loop body carries the loop; the Blocks of rejoined branches are listed in flow order before the join; the report viewer shows the same paths; the tool list describes what the run report holds and its formats; for a finished run `json` holds the variables, the per-Block timeline and the logs the `GET` routes answer, with the secret masked, and `html` renders the same run; a run in progress, an unknown id and an unknown format get their exact refusals |
| [MCP Suites](mcp/mcp-suites/README.md) | `mcp/mcp-suites/` | `fixture.json`: 1 Block (Log), the member Test | `create_suite`, `update_suite`, `get_suite` and `list_suites` over the live MCP endpoint, seeded through the API: a create stores exactly the name, description, tags, Tests in the order given and typed variables with the secret masked, and the Suites page lists it; an update changes only what it names, removes one Test and one variable, and a secret sent back masked keeps its value; get returns the stored Suite by id and by name; list sends one row per Suite and `search` filters by name and description; a duplicate name, an unknown Test, a removal of a non-member and a bare variable value are refused with their exact findings and change nothing, and an unknown Suite raises its not found message |
| [MCP Regressions](mcp/mcp-regressions/README.md) | `mcp/mcp-regressions/` | None: Suites and Regressions seeded through the API (member Tests from `../mcp-suites/fixture.json`) | `create_regression`, `update_regression`, `get_regression` and `list_regressions` over the live MCP endpoint, seeded through the API: a create stores exactly the name, description, tags, Suites in the order given and typed variables with the secret masked, and the Regressions page lists it; an update changes only what it names, removes one Suite and one variable, and a secret sent back masked keeps its value; get returns the stored Regression by id and by name; list sends one row per Regression and `search` filters by name and description; a duplicate name, an unknown Suite, a removal of a non-member and a bare variable value are refused with their exact findings and change nothing, and an unknown Regression raises its not found message |
| [MCP Listing Tools](mcp/mcp-lists/README.md) | `mcp/mcp-lists/` | Per-spec seeds through the API: Log and Assert Tests, a Suite, an environment, a library Function at two versions, a custom profile, System variables | One spec per listing tool over the live MCP endpoint: `list_tests` rows match the Tests page and the stored Tests, `search` and `tag` filter; `list_blocks` holds every palette Block and three entries equal `get_block`; `list_environments` matches Settings > Environments; `list_executions` is newest first, filters by status, type and limit and attributes an MCP run to its client; `list_functions` is one card of the latest version with the secret default masked; `list_profiles` lists `profile_type` and fields with the secret masked; `list_variables` lists `system` and `global` by name with the secret masked; every spec checks the exact refusal of a bad argument |
| [Recipe Authoring via MCP](#recipe-authoring-via-mcp) | `mcp/recipe-authoring/` | 22 (7 constructs + VarSetter/Break/Halt + 12 Log) | Live MCP validate/create tools, rejoin-edge persistence guard, canvas sanity, branch/loop/parallel/assert execution, and block geometry: a recipe-built block is stored at the width its name needs, the longest names stop at the maximum, a hand-set size survives an amend while a generated one is regenerated, and the recipe readback carries no geometry; every control Block field form a recipe writes (OR, groups, compare-to {x} / template / literal, branch labels, Setter template, {x}, entry and secret rows, lane {x}) is stored, shown in the windows, read back expressible and kept by an amend of its readback; a test changed fast or watched reads in flow order on the canvas, and a watched change glides the Blocks that make room before the new ones appear |
| [K8s Read](kubernetes/k8s-read/README.md) | `kubernetes/k8s-read/` | Per-spec, built by `helpers/k8s-nodes.ts` from a case table | Get / Events / Logs / Top refused before the run, with no cluster objects: the pre-run gate refuses a Block whose Session, Pod, Container or another setting its chosen mode needs is empty, from the saved copy, from the dirty canvas and inside a Local Function body; the same empty setting passes the gate when its mode does not need it, and a valid dirty canvas still runs |
| [Shell Blocks](script-blocks/shell-blocks/README.md) | `script-blocks/shell-blocks/` | Per-spec JSON fixtures, one Test per case, each ending in a tokened bookend Log | Shell Script and Shell Exec on the WAVE host: arguments in row order after a reorder, a script file picked with Browse and a missing one recorded, Input Variables reaching a child process, typed and secret variable exports with an unset export and a replaced exit handler, non-zero exits and the script's own EXIT trap, a timeout, a Stop (also inside Parallel), a leftover job and both pattern stops each ending the whole process tree, Log Output levels and secret rules, `WAVE_TESTDATA_DIR` and `WAVE_ARTIFACTS_DIR` with protected Test Data, the server's environment inherited whole, Shell Exec shell choice and flags, the config sheet rules and a binding that follows a variable rename |
| [Nesting](control-blocks/nesting/README.md) | `control-blocks/nesting/` | Per-cell graphs built by `helpers/nesting-graph.ts`, one Test per cell, each ending in a tokened bookend Log | Signals inside nested containers: Break and Continue in the If/Else else branch, the Switch/Case default and the split Assert fail leg inside each loop kind; a Halt at depth 2 and 3 inside If/Else, Switch/Case, split Assert, For, For Each, While, Wait Until, Parallel, Try/Catch and Function for each scope and status; a Parallel lane failure, section time limit and lane time limit inside loops and Try/Catch paths; a Function input passed by value and one library Function called from two lanes at once; the Blocks of a nested branch painting the same during the run and after a reload |
| [For Control](control-blocks/for-control/README.md) | `control-blocks/for-control/` | Fixture flows plus canvas-built For loops | Count and range mode, literal and expression settings, a timeout caught by a Try/Catch, a disabled For as a pass-through, a null count running zero times with its then lane and index 0, and range mode failing on a null start, end or step with the field named |
| [For Each Control](control-blocks/for-each-control/README.md) | `control-blocks/for-each-control/` | Fixture flows plus canvas-built For Each loops | Arrays, maps, tables, literal lists, empty collections and a timeout; a null or empty collection runs zero times at the top level and inside a For with its then lane, index 0 and the item kept; a null item reaches the body as null; a non-collection fails the run |
| [Note Control](control-blocks/note-control/README.md) | `control-blocks/note-control/` | Per-test graphs built by `control-blocks/note-control/note-flows.ts`, one Test per case, each ending in a tokened bookend Log | A Note passes the run on inside a For, For Each and While body, a Try section, a Switch case and a Parallel lane: the Blocks after it run on every pass and a While whose body starts with a Note ends after its rounds; on an untaken If/Else branch in a For body and in a body that runs zero times, the Block after a Note paints skipped |
| [Control Block Fields](control-blocks/control-block-fields/README.md) | `control-blocks/control-block-fields/` | Five JSON fixtures (`fixture-conditions.json`, `fixture-setter.json`, `fixture-parallel.json`, `fixture-modes.json`, `fixture-untouched.json`); the save spec builds its bodies inline | The one value field in the control Blocks: condition rows of If/Else, Switch, Assert, While, Wait Until and CSV filters (literal, {x}, Template, number text, value-loss questions, window errors, role names, `_cell`), Setter rows, lane limits in {x}, mode sections and untouched windows, each stored and run; a compare value held when the operator changes only while it still fits; the workbench Save's refusal of a compare value {x} that changes data. Seven specs: `v-ctrl-fields-conditions-functional` (3 tests), `v-ctrl-fields-operator-fit-functional` (1), `v-ctrl-fields-save-functional` (1), `v-ctrl-fields-setter-functional` (8), `v-ctrl-fields-parallel-functional` (1), `v-ctrl-fields-modes-functional` (5) and `v-ctrl-fields-untouched-functional` (2), with the shared module `stored-blocks.ts` |
| [Canvas Run Wires](workbench/canvas-run-wires/README.md) | `workbench/canvas-run-wires/` | Two JSON fixtures, the stored Tests a recipe compiles | After a run only the lane wires the flow went through are highlighted: If/Else branches that join one Block or lead to different Blocks, split Assert lanes that join, a Try/Catch catch that never ran, a While body that never ran (skipped, dimmed) and its then lane; live, after a reload and on the history canvas |
| [Artifact Inline Page](artifacts/artifact-inline-page/README.md) | `artifacts/artifact-inline-page/` | `fixture.json`: 2 File I/O writes (`page.html`, `drawing.svg`) | An HTML page and an SVG drawing opened inline from a tracked run's artifacts, a Test's data and the workbench session's artifacts still render and run their script, but the script's read of WAVE's API is refused; a download keeps the file's own type and name |
| [Ping](network-checks/ping/README.md) | `network-checks/ping/` | Two fixtures: 21 blocks on the WAVE host (15 of them Ping), plus the Pings every save accepts | Real ICMP echo requests on the WAVE host: loopback and the gateway answered, every Advanced row (IPv4, TTL, Don't fragment, a held Source address, Packet size 0), a silent host recorded, all four Pass when rules passing and failing, the whole-block Timeout, an unresolvable host, forced IPv6 with no address, a foreign Source address, Fail the block inside a Try/Catch, and Log Output on and off. The save bounds spec adds the canvas Save refusing Minimum replies above Count, and a Ping within the limit saving and running. Needs unprivileged ICMP open to the container's user |
| [Network Proxy](network/network-proxy/README.md) | `network/network-proxy/` | No fixture | The Proxy Setup and Proxy Blocks page behavior |
| [Instance Config](settings/instance-config/README.md) | `settings/instance-config/` | One JSON fixture (a run that prints a secret); spawned backends, each with its own config file and data folder | This WAVE's own settings in its config file: the startup refusals and their exact lines, settings read back after a restart, `WAVE_LOG_LEVEL` winning at the next start, staged Save and Cancel on the Logging, Time Zone and Secret Masking pages of General and on MCP Server, the file keeping its comments and hand edits, a read-only file refusing the Save, the Unsaved changes prompt, the MCP restart and exposure confirmation, and the password strength score |
| [Network Settings Pages](network/network-settings-pages/README.md) | `network/network-settings-pages/` | No fixture (hosts and certificates seeded through the API) | The Network pages' frame and guards: the app shell and scrolling, the list-page pagination, Cancel and Save enablement, the Unsaved changes prompt on leaving, and the Network group's open or closed state |
| [Settings Sections](settings/settings-sections/README.md) | `settings/settings-sections/` | No fixture | The shared section error with Try Again on the Logging and Secret Masking pages and on WAVE Server, the Data folder row and its copy button, and a Secret Masking switch held until Save |
| [Checks on Null](control-blocks/null-checks/README.md) | `control-blocks/null-checks/` | No fixture; each spec builds its checks in the config sheet on a blank `zz-` Test, or imports a Test generated from the same row shape | The check blocks on a null value and on typed values: the operator list of every type in every check block, every operator on a null and a held value, a null compare-to value failing each block, the four table checks, and Single-mode Asserts where `length equals` reads a typed number and array `contains` compares typed items |
| [Secret Function Parameters](functions/fn-secret-params/README.md) | `functions/fn-secret-params/` | No fixture; `zz-` Tests with Local Functions and library Functions seeded per test | A Function input or output marked secret: the secret input has no default, is a credential field on the Function Block and masks whatever is passed in; the secret output seeds Secret ticked and its default is sealed at rest and masked in the UI and MCP reads |
| [Secret UI Guards](secrets/secret-ui-guards/README.md) | `secrets/secret-ui-guards/` | No fixture; a `zz-` Test seeded per test | The "Edit Protected Value?" question answered with the keyboard keeps or drops the stored secret; the Save warning before a Block Save makes plain variables secret, on the HTTP Request and Function Block outputs tables, the Shell Script and Python export rows and the Variable Setter rows: exact texts, every name listed, Escape does nothing, Cancel saves nothing, new and already secret variables need no warning, and a second binding never makes a secret plain |
| [Secrets at Rest](secrets/secrets-at-rest/README.md) | `secrets/secrets-at-rest/` | `fixture.json` + `profile-http.json`; the Function-local spec seeds `zz-` Tests and library Functions per test | Secret Test variables, profile credentials and Function-local secrets (Local and library Functions) are sealed on disk, runs compute on the real values, and the console, session reads, reports, exports, backups, MCP reads and execution records never hold them in clear |
| [Enum Function Inputs](functions/fn-enum-input/README.md) | `functions/fn-enum-input/` | No fixture; `zz-` Tests with Local Functions and a library Function seeded per test | Enum inputs created from allowed values typed by their Value Type (String, Integer, Float), with no Type column; a wrong-typed value is refused in the window; the stored list keeps its types (`[1, 2]`); Secret and Create enum exclude each other; an enum input has no default; the call window offers them as a select on Local and library Functions; a pick is stored as its typed literal and reaches the body typed; a pick the allowed values no longer hold is refused on Save; a variable or expression outside the list fails the run when the call starts; a recipe binding outside the list is refused; a number typed into a literal-mode integer input is the saved binding |
| [Function Creation Windows](functions/function-canvas-schema/README.md) | `functions/function-canvas-schema/` | `fixture.json` for the schema spec; the window specs seed `zz-` Tests with Local Functions | The Add menu's input / output / local windows and the Test variable window share one body (field order, Kind, Visual / Code, a value area that fills the window and is whole at the smallest size and on a short screen); each Add opens its own window, cascaded, creating into the Function it was opened in; duplicate names are refused |
| [Function Output Validation](functions/fn-output-validation/README.md) | `functions/fn-output-validation/` | No fixture; `zz-` Tests with Local Functions built in the UI or seeded, and library Functions seeded per test | An unwritten output is a non-blocking warning; every call of a Function prints a run-console WARN per input no block uses and per output no block writes, for Local, library and nested Functions, also when the call is refused or its body fails, once per call in a loop |
| [Required Function Inputs](functions/fn-required-input/README.md) | `functions/fn-required-input/` | No fixture; `zz-` library Functions and Tests seeded per test | The input window locks a Required input's default to null for every type; an old default is dropped on save; running a Local or library Function alone uses the Current value set before the run, also right after Reset, and with no value stops and names the input; a library Function Block bound to null fails the run |
| [Variable Create Modal](variables/variable-create-modal/README.md) | `variables/variable-create-modal/` | No fixture; each spec seeds a `zz-` Test (blank or with one Local Function) | The Variable Manager creation windows: every type and kind, complex editors, element types, precision, secrets, and Set to null in the Variable, Function local, Input and Output windows (created null, stored as a plain null, null after a reload and in a run) |
| [Variable Manager Panel](variables/var-manager-panel/README.md) | `variables/var-manager-panel/` | `fixture.json`, `fixture-live-table.json`, `fixture-virtualized.json`; the reference spec seeds a blank `zz-` Test per test | The Variable Manager panel: post-run row state, live complex values, the virtualized list, the Unused badge at every place a block or variable reads a name (Test scope and inside a Function), a rename that follows an Assert condition row and a Function call input, and the row pencil's tooltip, which a closed Edit window does not open |
| [Function Parameter Persistence](functions/function-canvas-param-persist/README.md) | `functions/function-canvas-param-persist/` | `fixture.json` (one empty Local Function); the null and block-fields specs seed their own `zz-` Tests | Inputs, outputs and Function locals survive Save and a reload; created null with Set to null, each of every type stays null through Save, a reload and Publish to Library, and a run reads null in the body or in the bound caller variable; Function Block inputs open as their literal widget, show an unset default in gray in both modes, store nothing until a value is given, keep typed list and map items as numbers, and preview a table as its rows' JSON |
| [Table Runtime Forms](data-blocks/table-runtime-forms/README.md) | `data-blocks/table-runtime-forms/` | Per-test JSON fixtures; the filter-on-null spec seeds a `zz-` Test with one CSV block | Both runtime forms of a table reach every consumer (For Each, Variable Setter, CSV and Excel shaping, schema source), and `table.filter()` typed in Variable Setter rows reads a null cell by the check rule on every operator |
| [Native Landmarks](workbench/native-landmarks/README.md) | `workbench/native-landmarks/` | 4 (1 VarSetter + 3 Log) | The variable manager rows, the "No variables match filter" line and the console entries are the native elements `fieldset`, `output` and `article`, keep the roles group, status and article with their names, and keep their sizes: in the edit view before and after a run and after a reload, and on the read-only history page of a tracked run |
| [Run Window Reasons](runs/run-window-reasons/README.md) | `runs/run-window-reasons/` | No fixture; Tests, a Suite, a Regression and one finished run seeded through the API | The Run windows of a Test, a Suite, a Regression, a Re-run and the Workbench say at once why Run is off: amber when no Environment, no Test or neither is picked, red while another run goes on, a paused debug run and the time between two Tests of a Suite included; the red line comes and goes by itself and stands before any amber one |
| [Deleted Picks](runs/deleted-picks/README.md) | `runs/deleted-picks/` | No fixture; four Tests, two Suites, a Regression and an Environment seeded per test through the API | Run pressed with an Environment, Tests or Suites that were deleted or taken out opens the window `No Longer Available` with the exact line and list; Cancel closes both windows, Select New keeps the other picks, and a deleted Test, Suite or Regression has one button back to its list; nothing starts and no file goes; in the Workbench the same for Run, Debug, Run Current and a Function |
| [Run Restart](runs/run-restart/README.md) | `runs/run-restart/` | No fixture; each test starts its own backend with its own data and seeds it through the API | A run that a restart of WAVE cut off, stopped cleanly or killed: Stopped in every tab that showed it, the interrupted Block too, exactly one Console line, no toast, also when Stop or Continue is pressed after it; the Tests list keeps each last result |
| [Run Reconnect](runs/run-reconnect/README.md) | `runs/run-reconnect/` | No fixture; Tests seeded through the API | A run that ends, goes on or has its session cleared while a tab is cut off, and a half-second run whose first read comes late: the tab shows the run's true state with every Block, value and line, and never the restart line |
| [Run Session Reset](runs/run-reset/README.md) | `runs/run-reset/` | No fixture; two Tests and a library Function seeded through the API | A Workbench session cleared over the API during a run: Stopped in the holder's and the watching tab, two WARN lines that name the reset, one for a run of a single Block, `Function` in place of `Test` for a Function's own run, no word of a shutdown, and the Tests row reads Stopped |
| [Running Test Page](executions/running-test/README.md) | `executions/running-test/` | No fixture; one Test with Delay Blocks seeded per test through the API | A running Test opens its Execution page from the Executions list: one row, live status, duration and Console, with Stop, View Running and Export; the page stays when the run ends and offers Re-run, Report, Export and Delete, and the eye, the finished row and a new opening lead to the history view |
| [MCP Session Held](mcp/session-held/README.md) | `mcp/session-held/` | No fixture; Tests made from recipes | The four authoring tools over the live MCP endpoint are refused with `SESSION_HELD` during a run, a paused one and unsaved work, each with its exact problem and fix; a fast create and a run beside the assistant's own watched build leave the build going to its save, the run with `mirrored: false`; a fast amend during its own run leaves the run on screen |

### Import/Export Tests

API-driven tests for data import/export. Some use `fixture.json` for test data, some create data via API.

| Suite | Directory | Coverage |
|-------|-----------|----------|
| [Test Import/Export](#test-importexport) | `import-export/import-export/` | YAML/JSON/ZIP import, element types and data files through export and import |
| [Environment Import/Export](#environment-importexport) | `import-export/import-export-env/` | YAML/JSON export, bulk ZIP, conflict resolution (rename/overwrite/skip), validation |
| [Profile Import/Export](#profile-importexport) | `import-export/import-export-profile/` | Env ID-to-name replacement, secret values modes, env name resolution, type fixup, conflicts |
| [Export and Import Secrets](import-export/export-secrets/README.md) | `import-export/export-secrets/` | The Secret values choice on exports; a System variable's secret sealed by another WAVE warns on import and is stored null |

### API/UI CRUD Tests

Tests that exercise API and UI lifecycle operations without workflow execution.

| Suite | Directory | Coverage |
|-------|-----------|----------|
| [Backup & Restore](#backup--restore) | `import-export/backup-restore/` | Full backup/restore lifecycle, selective backup, the periodic schedule, the network settings round trip |
| [Global Variables](#global-variables) | `variables/global-variables/` | API CRUD, UI CRUD, persistence, all 7 types, backup integration |
| [Edge Identity](workbench/edge-identity/README.md) | `workbench/edge-identity/` | The run gate refuses an unsaved workflow and a stored Test whose wires repeat an id; the canvas load dialog offers no automatic fix for such a Test, and its Fix All reports a deleted Test the way a Save does |
| [Canvas Resize](workbench/canvas-resize/README.md) | `workbench/canvas-resize/` | A Block resizes in width only and a Note in every direction; each drag enables Save and is one Undo step; no Block height is saved, a stored one is dropped on load; a widened Block shows its whole description at once |
| [Canvas Fit View and Zoom](workbench/canvas-zoom/README.md) | `workbench/canvas-zoom/` | The zoom controls Fit View and the canvas menu Fit View give the view of a load; Zoom Out stops at 25 percent; the view a person sets is kept through Function drills, page changes, saves, pauses, steps and Continue until a Fit View or the first open after a close |
| [Palette Drag Preview](workbench/palette-drag-preview/README.md) | `workbench/palette-drag-preview/` | A drag from the palette list, a collapsed rail flyout or New Function shows the Block card preview under the pointer, gone after the drop and after a canceled drag |

### Dark Theme Tests

Tests of the `functional-dark` project.

| Suite | Directory | Coverage |
|-------|-----------|----------|
| [Artifact List](artifacts/artifact-list/README.md) | `artifacts/artifact-list/` | The artifact browser after one failing tracked run: the landing list's columns, total size and Mass Action menu, the drill's Failure summary, Reports, Logs and Files with their header and trees, no preview anywhere, long names cut with a popover, and a deleted file hidden until Show removed |
| Console Panel | `console/console-panel/` | The Show dropdown with the levels being written, Display Options with its switches and text size, the error badge and its filter chip, the header buttons, and a run's log lines with their message, Source column, Copy and Clear |
| Running Toolbar | `console/running-toolbar/` | While a run goes on the toolbar holds Stop and Focus Current, no Pause button, and none of the idle controls |
| Parallel Node | `control-blocks/parallel-node/` | The Parallel Block on the canvas: two branches and `then` on drop, lane order and colors, lane names in tooltips only, one lane slot wider per branch, and the RUNNING badge alone during a run |
| Wait Until Node | `control-blocks/wait-until-node/` | The Wait Until Block on the canvas: the `retry` and `then` lanes on drop, lane order and colors, lane names in tooltips only, the single exit of Watch mode, and the RUNNING badge alone during a run |
| Canvas Function Debug | `functions/canvas-function-debug/` | Step Over a Function pauses on the Block after it and stays at the caller; Step Into opens the Function body and pauses on its first Block |
| HTTP Profile Binding | `http/http-profile-binding/` | A custom profile bound to an HTTP Block: its alias and fields in the autocomplete, and a run that requests the profile's URL, WAVE's own `/health` |
| Tests Delete Running | `lists/tests-delete-running/` | Delete of a Test with a running execution on the Tests list shows a toast that names the execution; once it is stopped, the same Delete removes the Test |
| Regression Delete Running | `regressions/regression-delete-running/` | Delete of a Regression with a running execution, on the list and on its page, shows a toast that names the execution; once it is stopped, the same Delete removes the Regression |
| Report Viewer | `reports/report-viewer/` | The report of a finished run from the Reports list and from the historical canvas: generated on first view, with its Summary, Timeline, Errors and Logs, the level filter and the JSON download; the workbench session's artifacts: the chip and its sheet, a file deleted for good, the Reset Session question and the close dialog's warning |
| Paused Canvas | `runs/paused-canvas/` | A debug run paused at a breakpoint: the breadcrumb status, the breakpoint dot, the amber ring of the paused Block, the paused toolbar's buttons and their order, Skip Block disabled on a branching If/Else, the result badge after Repeat Step, the amber console line, and the Variable Manager opening by itself |
| Suite Delete Running | `suites/suite-delete-running/` | Delete of a Suite with a running execution, on the list and on its page, shows a toast that names the execution; once it is stopped, the same Delete removes the Suite |
| [Test Data Chip](testdata/testdata-chip/README.md) | `testdata/testdata-chip/` | The Test Data chip, the populated Test Data sheet with its header, rows and Copy path, and the four modes of the file-reference picker |
| Variable Manager Live | `variables/variable-manager-live/` | The row actions and their tooltips, with edit and delete disabled on the historical canvas; the inspect window during a run: Current follows the run while Initial keeps the definition, complex values in full, expressions once evaluated, the Compare delta, and a secret masked; the Edit window's value pill and the question a run asks while it holds an unsaved Current value |
| Variable Setter Live | `variables/variable-setter-live/` | The Variable Manager rows show the definition values before a run and the values a Variable Setter wrote after it |
| [Canvas Node States](workbench/canvas-node/README.md) | `workbench/canvas-node/` | The validation alert badge, the FAIL badge and red ring of a failed Assert until Reset, the RUNNING badge and pulsing ring of a running Delay, the read-only settings window of a running Block, the run-state ring that leaves the name and description in place idle, paused, running and passed with no halo on a paused Block, and the width Blocks start at: Blocks placed by hand start and save at 240 px with Helm names whole, while saved Blocks with no width stay at 160 px, 192 for a Function |
| Canvas Reset | `workbench/canvas-reset/` | Reset in the canvas menu: disabled while idle, enabled after a passed run, and it clears the run state |
| Running State | `workbench/running-state/` | The breadcrumb status and its colors from idle through running to passed or stopped, the Blocks' run status and check mark, Stop, and Reset enabled only after a run |

---

## Workflow Execution Tests

### Network Proxy

**Directory**: `network/network-proxy/`
**Files**: `v-network-proxy-pages-functional.spec.ts`

Settings > Network > Proxy (REQ-4.7.14). `v-network-proxy-pages-functional.spec.ts` covers the Proxy Setup and Proxy Blocks pages where no request has to travel: the messages under the fields, when Save is offered, what a Save keeps, and the Blocks lists. Details: [network/network-proxy/README.md](network/network-proxy/README.md). The runs through the proxy are in [the integration group](../integration/README.md#network-proxy).

### Log Plugin

**Directory**: `data-blocks/log-plugin/`
**Files**: `fixture.json`, `v-plugin-log-execution.spec.ts`

14-node linear chain testing all log severity levels and message expressions.

**Variables**: `user_name` (string), `record_count` (integer), `success_rate` (float), `is_enabled` (boolean)

**Features**: Literal messages at INFO/DEBUG/WARN/ERROR/FATAL, default level (omitted = INFO), string/integer/float/boolean expression coercion, computed expressions, arithmetic expressions, all-vars concatenation proof.

### Variable Setter

**Directory**: `variables/variable-setter/`
**Files**: `fixture.json`, `v-plugin-varset-execution.spec.ts`

11-node chain testing literal and expression variable assignments.

**Variables**: `str_var`, `int_var`, `float_var`, `bool_var` (literals), `computed_str`, `computed_sum` (expressions)

**Features**: Literal scalar assignment (string, integer, float, boolean), per-variable expression resolution, variable propagation to downstream blocks, multiple variables per setter, type preservation, `expressionFields` `variables.<row>` wire format.

### Delay Control

**Directory**: `control-blocks/delay-control/`
**Files**: `fixture.json`, `v-control-delay-execution.spec.ts`

11-node chain testing delay execution with timing verification.

**Features**: Basic delay (200ms), output bindings (planned_duration_ms, actual_duration_ms), actual >= planned timing assertion, expression-based duration from variable, sequential delays with cumulative timing, minimal 1ms boundary, system log messages ("Delay: waiting X ms", "Wait complete").

### Wait Until Control

**Directory**: `control-blocks/wait-until-control/`
**Files**: `fixture-watch-wires.json`, `v-ctrl-wait-until-wires-functional.spec.ts`, `README.md`

**Features**: The spec switches Retry to Watch and back in the window and
saves Watch waits through the API: only the retry wire goes, the wire to the next Block
stays, the save lists only that removal, and a run reaches the Block after the wait. It also
saves a Retry wait whose next wire names no lane: the save puts it on `then` and the canvas
draws it from the `then` dot.

### XML Parser

**Directory**: `data-blocks/xml-parser/`
**Files**: `fixture.json`, `v-plugin-xml-execution.spec.ts`

14-node workflow testing XML parsing with combined/individual modes.

**Features**: Combined mode (first_item, item_count, success), individual mode with type coercion (float price, integer qty, boolean is_active), error handling (bad XPath produces errors, good query succeeds), namespace queries with prefix.

### Assert Control

**Directory**: `control-blocks/assert-control/`
**Files**: `fixture.json`, `v-ctrl-assert-functional.spec.ts`, `fixture-values.json`,
`v-ctrl-assert-values-functional.spec.ts`, `fixture-groups.json`,
`v-ctrl-assert-groups-functional.spec.ts`

29-node workflow testing the six assertion types other than table, comparison operators, and branching modes.

**Variables**: `str_var` (string), `int_var` (integer), `float_var` (float), `bool_var` (boolean), `arr_var` (array), `map_var` (map)

**Assertion types tested**:

| Assert Node | Mode | Assertions | Expected |
|-------------|------|-----------|----------|
| Single All Pass | single | str_var equals "hello world" AND int_var equals 42 | Pass, continues |
| Single Fail Continue | single | int_var equals 999 | Fail, continues (single mode) |
| String Operators | single | contains, starts_with, ends_with, does_not_contain | Pass |
| Regex Match | single | matches_regex `^hello.*world$` | Pass |
| Numeric Comparisons | single | greater_than, less_than, greater_or_equal, less_or_equal, not_equals | Pass |
| Boolean Check | single | is_true | Pass |
| Array Operators | single | contains 2, is_not_empty, length_equals 3 | Pass |
| Map Operators | single | has_key "key", is_not_empty | Pass |
| Expression Assert | single | `int_var > 40 and len(arr_var) == 3` | Pass |
| Group OR Logic | single | Group OR (int_var==999 OR int_var==42) AND bool_var is_true | Pass (42 matches) |
| Ref Expression | single | int_var equals `40 + 2` (reference_is_expression=true) | Pass |
| Split Pass | split | bool_var is_true | Pass branch taken |
| Split Fail | split | int_var equals 999 | Fail branch taken |

**Branching verification**: Split Pass routes to pass branch (Log "split-pass-branch"), unreachable fail branch (Log "split-pass-unreachable") does NOT execute. Split Fail routes to fail branch (Log "split-fail-branch"), unreachable pass branch does NOT execute.

**Value lines** (`v-ctrl-assert-values-functional.spec.ts`, `fixture-values.json`, REQ-3.5.1.13,
REQ-3.1.3.13, REQ-3.1.3.23): variables `a` (3), `b` (`'down'`) and the table `t` with an empty
`x` cell in row 1 and an all-empty column `e`.

| Assert | Expression | Expected |
|--------|-----------|----------|
| Values false | `a > 5 and b == 'up'` | WARN summary, the expression line, then `a: 3` and `b: 'down'` |
| Helper skipped | `max(a, 1) > 5` | Only `a: 3` prints; no line names the helper `max` |
| Max, Min, Sum, Avg skips empty | `max`, `min`, `sum`, `avg` over `t.col('x')` | Pass: the empty cell is skipped (`avg` 3.5, `len` still 3) |
| Nothing left | `max`, `min`, `avg` over `t.col('e')` | Pass: empty (null), and `sum` 0 |
| Empty compare | `t.cell(1, 'x') > 3` | ERROR expression and value lines, then `Block 'Empty compare' failed: A value is empty (null), so '>' cannot compare it: ...`, no summary |

A second test runs only Empty compare with `t.cell(1, 'x') + 1 > 3` and expects
`A value is empty (null), so '+' cannot use it: ...` after the value lines.

**Group ids** (`v-ctrl-assert-groups-functional.spec.ts`, `fixture-groups.json`, REQ-3.5.1.11):
an Assert with a saved group of one row. After the Test loads, Add Group makes a group whose id no
saved group has, a row added to it lands only there, deleting it keeps the saved group and its
row, and the saved and reloaded Assert holds the saved group as it was.

### Recipe Authoring via MCP

**Directory**: `mcp/recipe-authoring/`
**Files**: `recipe.yaml`, `recipe-control-fields.yaml`, `mcp_recipe_client.py`, `mcp_tool_client.py`,
`v-mcp-recipe-functional.spec.ts`, `v-mcp-recipe-lifecycle-functional.spec.ts`,
`v-mcp-recipe-geometry-functional.spec.ts`,
`v-mcp-recipe-choice-words-functional.spec.ts`,
`v-mcp-recipe-null-params-functional.spec.ts`,
`v-mcp-recipe-element-types-functional.spec.ts`,
`v-mcp-recipe-filters-functional.spec.ts`,
`v-mcp-recipe-wire-ids-functional.spec.ts`,
`v-mcp-recipe-lane-limit-functional.spec.ts`,
`v-mcp-recipe-notes-functional.spec.ts`,
`v-mcp-recipe-control-fields-functional.spec.ts`,
`v-mcp-recipe-function-notes-functional.spec.ts`, `notes-helpers.ts`,
`v-mcp-recipe-flow-order-functional.spec.ts`, `recipe-flow-order-step1.yaml`,
`recipe-flow-order-step2.yaml`, `recipe-flow-order-step3.yaml`, `README.md`

Import-free: the 22-node workflow is created at runtime through the live MCP
`create_test_from_recipe` tool (listener enabled until-restart via `PUT /mcp/settings`,
one-shot python client run through the backend poetry env, listener disabled after).

**Recipe constructs**: if/else, three-branch if/elif/else, for (count 3), while with
labeled break, parallel (2 branches), split assert with halt on fail. Switch/Case is
covered by `v-mcp-recipe-lifecycle-functional.spec.ts`, which runs it end to end.

**Verified**: `validate_recipe` dry-run persists nothing; created test passes platform
validation; every rejoin edge survives persistence (if/else -> `ingress_1`, if/elif/else ->
`ingress_1`/`ingress_2`, parallel -> `ingress_1` - `_fix_multi_edges`
regression guard); canvas renders all nodes/edges with no overlapping bounds; execution
takes exactly the expected branches (log markers counted), `retries == 2` after the
labeled break, session outcome passed.

**Block sizing**: `v-mcp-recipe-geometry-functional.spec.ts` pins the widths the
compiler stores and the canvas draws - 338 for a 28-character name, 360 for a
51-character one that would otherwise keep growing, 160 for an unlabeled block,
and 348 when an amend renames a block whose width was compiler-generated. A
hand-set width and height survive the amend; the recipe readback carries no
geometry.

**Null parameters**: `v-mcp-recipe-null-params-functional.spec.ts` covers a secret
input refused with a default, `default: null` meaning no default, `expr:` / `template:`
outputs that run evaluated, the kind form refused on an input, and `is_null` with no
`value_type` taking the declared type on every type.

**Wire ids**: `v-mcp-recipe-wire-ids-functional.spec.ts` covers an If/Else whose
three branches hold no steps before a Log: every stored wire has its own id, each
branch handle has its own wire into the Log, and the canvas draws each of those
wires once, leaving from its own branch dot.

**Lane limits**: `v-mcp-recipe-lane-limit-functional.spec.ts` covers a Parallel lane
`time_limit` written as a template (text, number, or holding `{{ }}`): `validate_recipe`
and `create_test_from_recipe` refuse it with `TEMPLATE_NOT_ALLOWED`, and nothing is stored.

**Element types**: `v-mcp-recipe-element-types-functional.spec.ts` covers `element_types` on
variables, a set step and a SQL block step: the created Test stores them, the run reads every
element as its declared type, the readback writes them in full, and a float element written as
`.nan` or `.inf` is refused.

**Filters**: `v-mcp-recipe-filters-functional.spec.ts` covers the filter and sort item shapes
`get_recipe_guide` and `get_block` describe: a CSV block written in that shape is stored as
written, its config sheet shows the filter and the sort, and the run keeps the expected rows.

**Notes**: `v-mcp-recipe-notes-functional.spec.ts` and
`v-mcp-recipe-function-notes-functional.spec.ts`, with their shared `notes-helpers.ts`, cover
Notes in a recipe: a note step stored wired into the flow and a `notes:` Note stored with no
wire, at the top, in a For body and in a local Function, each read back where it was written;
the guide's text on notes; a malformed `notes:` item and a step after a Halt refused with nothing
stored; a hand-built Test with a Note wired between two Logs read back and amended with the Note
kept in place; and a Log nothing reaches in a local Function, or a wired Note's description and
disabled mark, named in `inexpressible`, with the amend refused.

**Flow order**: `v-mcp-recipe-flow-order-functional.spec.ts` builds a release smoke check
from `recipe-flow-order-step1.yaml` and changes it with steps 2 and 3. After each fast step the
canvas draws every Block one row under the Block before it, on its column, each If lane in a
column of its own, the Block after a lane one row under its parent beside the lane, and nothing
overlapping. A watched change of steps 2 and 3, in a holding tab and a watching tab, first glides
the Blocks that make room, then adds the new Blocks one at a time, and saves the layout the fast
change saves.

---

### MCP Run Report

**Directory**: `mcp/mcp-report/`
**Files**: `fixture-paths.json`, `fixture-rejoin.json`, `fixture-report.json`, `v-mcp-run-report-functional.spec.ts`

Each fixture is imported through `POST /tests` and run through the live MCP endpoint
(`start_execution`, then `get_execution` until the run ends). An If/Else and a split
Assert are not containers, so a Block on one of their branches, or where they rejoin,
carries no If/Else name (REPORT-10).

**Verified**: the `get_run_report` timeline paths and error paths, the
`get_failure_report` path of the failed Assert inside an `if` branch, the path prefixes
the report viewer shows, the order of two rejoined branches before the join, the
`get_run_report` description in the tool list, the run report of a finished run
(variables with the secret masked, one timeline row per Block, the logs, the html
document) and the refusals for a run in progress, an unknown id and an unknown format.

---

## Import/Export Tests

### Test Import/Export

**Directory**: `import-export/import-export/`
**Files**: `fixture.json`, `element-types-fixture.json`, `helpers.ts`, `v-import.spec.ts`, `v-export-element-types.spec.ts`, `v-testdata-travel.spec.ts`

**Import**: Single YAML/JSON import, ZIP archive import (multiple tests), an unknown conflict choice skips the import.
**Element types**: A Test exported and imported keeps every declared element type and runs typed; Suite, Regression, System variable and profile field keep theirs.
**Data files**: A Test's data files travel through export and import, a Test without files exports as a plain document, and an overwrite import replaces the files.

### Environment Import/Export

**Directory**: `import-export/import-export-env/`
**Files**: `helpers.ts`, `v-env-export-import.spec.ts`

**Export**: Single YAML/JSON, bulk ZIP. No secrets parameter (environments have no secrets).
**Import**: Single YAML/JSON, conflict resolution (rename/overwrite/skip), validation (ok/conflict statuses), ZIP round-trip, new UUID assignment.

### Profile Import/Export

**Directory**: `import-export/import-export-profile/`
**Files**: `helpers.ts`, `v-prof-export-import.spec.ts`

**Export**: YAML/JSON with env ID-to-name replacement, secret values modes, bulk ZIP.
**Import**: Env name-to-ID resolution, invalid type fixup (defaults to 'custom'), unresolvable env name handling, conflict resolution (rename/skip), ZIP round-trip.

---

## API/UI CRUD Tests

### Backup & Restore

**Directory**: `import-export/backup-restore/`
**Files**: `v-backup-functional.spec.ts`, `v-backup-failure-functional.spec.ts`, `v-backup-upload-functional.spec.ts`

No fixture file - seeds data via admin API, then tests backup/restore lifecycle.

**Tests**:
1. **Full backup/restore lifecycle**: Seed data via API, create YAML backup (deflate), reset database, upload backup in Settings UI, verify preview, execute restore, verify entities via API
2. **Selective backup (JSON)**: Backup only tests + environments, restore, verify only selected types restored
3. **Periodic schedule**: saved, read back and turned off through Save; the nine staged-Save cases are listed in `import-export/backup-restore/README.md`
4. **Failure is stated** (`v-backup-failure-functional.spec.ts`, LIST-26 / LIST-11): a backup file the server refuses is reported on screen with no preview and nothing to restore from, and a restore whose request fails states the failure, shows no completion panel, leaves no progress bar behind and changes no stored data
5. **The file is sent once** (`v-backup-upload-functional.spec.ts`, BACKUP-5): `V-BACKUP-UP-1` to `-5` - one `POST /api/backup/uploads` per picked file, every preview and the restore carry `upload_id` and no file, an upload the backend no longer knows is sent again by the page with no error, and the kept upload is dropped on Clear, on another pick and when the page is left

### Global Variables

**Directory**: `variables/global-variables/`
**Files**: `v-global-var-functional.spec.ts`

No fixture file - tests global variable CRUD operations directly against the API and Settings UI.

**Tests**:
- **API CRUD**: GET empty, POST/GET round-trip, POST replaces all, DELETE single, DELETE all, all 7 WAVE types round-trip
- **UI CRUD**: Add via UI + save + API verify, delete via UI + save, cancel reverts changes, persistence across page reload
- **Backup integration**: system_variables checkbox in entity selector, Select All includes system_variables

---

## Adding a New Functional Test

1. Create a directory for the topic under its area, `functional/<area>/<topic>/` (e.g., `functional/data-blocks/my-plugin/`). A test that needs a service or a simulator goes under `integration/` instead, as [../integration/README.md](../integration/README.md) describes
2. If testing workflow execution: create `fixture.json` with the pre-built workflow
3. Create the spec file following the pattern: load fixture, import via API, run, verify logs + node statuses. Every `*.spec.ts` file under `functional/` is picked up by itself and runs in `functional-workflow`
4. Register a spec in `playwright.functional.config.ts` only when it is destructive (it changes stack-wide state, such as a DB reset): add a `'<area>/<topic>/**/*.spec.ts'` glob to `destructiveTests`, with a short comment above it. A spec that must run in the dark theme with the 30 s test and 5 s expect timeouts goes into `darkTests` by its path
5. Do NOT add the test to `playwright.config.ts` or `playwright.integration.config.ts` - functional tests are separate
6. Update this README with the new suite's entry
