# V-CONSOLE-SOURCE-NAMES-FUNCTIONAL: The Console Source Names The Block

The Source column says which block wrote a line (EXEC-25): the type's
palette name alone when the block's Name is empty, is the palette name
or is the catalog's name for the type, else `{palette name} : {Name}`.
A block's Description, its type id and its block id never show there.

## Prerequisites

- Backend and frontend running (standard stack ports)
- Shared E2E environment present (created by `ensureEnvironment` at test start)
- E2E service stack up: `sshd` (9445), `http-echo` (9450) and `kwok` (9460)

## Fixtures

- `fixture-source-names.json` - one chain with a block of every kind the
  rule names: Log blocks named `Log`, with an empty Name and `Say hello`;
  HTTP blocks named `HTTP Client` and `GET http://host/x`; SQL blocks
  named `SQL` and `Run PSQL Proc` on a SQLite file; CSV, Var Setter,
  If / Else, Switch, Try / Catch, For Loop, For Each and While Loop; a
  Function with a Log block in its body; SSH Session Open, Exec and
  Close; a Remote Execution with a Python block in its body; K8s Connect
  and K8s Get. Every block carries a Description.
- `fixture-source-names-drop.json` - one SQL block named `SQL`; the spec
  drops a second SQL block from the palette beside it.
- `fixture-source-names-stop.json` - a Function named `Open the portal`
  whose body logs one line and then holds a Delay named
  `Wait for the login`.
- `fixture-source-names-stop-switch.json` - a Switch named `Switch/Case`
  whose case logs one line and then holds a Delay.
- `fixture-source-names-stop-remote.json` - a Remote Execution named
  `On the far host` whose body is a Python block that sleeps on the
  stack's `sshd`.

## Steps

1. Names run: listen to the browser console, import
   `fixture-source-names.json`, open it, set the console Level to
   `DEBUG`, press Run and wait for the last line. Read every row from
   its copy text. Drag the Source column to its widest and read the
   rows as shown. Generate the session report and read its log rows.
2. Dropped block: import `fixture-source-names-drop.json`, drop a SQL
   block from the palette, set it to a SQLite file and a one-line
   script in its config sheet, and Run Current on it.
3. Stop inside a Function: import `fixture-source-names-stop.json`, run,
   wait for the Delay's `Delay: waiting 60000 ms` line, press Stop and
   confirm.
4. Stop inside a Switch: the same with
   `fixture-source-names-stop-switch.json`.
5. Stop inside a Remote Execution: import
   `fixture-source-names-stop-remote.json`, run, wait for the body
   block's `Running the script ... on the remote host` line, press Stop
   and confirm.
6. Show select: set the Log Level to DEBUG, then choose each of the five levels in turn and measure the
   trigger in the page.

## Validation

- **Type name alone:** `Log` for the block named `Log` and the one
  with an empty Name, `HTTP` for `HTTP Client`, `SQL` for `SQL`
- **Type and Name:** `SQL : Run PSQL Proc`, `Log : Say hello`;
  the dropped block is named `SQL_1` and writes under `SQL : SQL_1`
- **No Description:** no Source holds any block's Description
- **Palette names:** the run's Sources are exactly the expected
  list (`SSH Session Exec`, `K8s Get : Read the namespace`,
  `Var Setter`, `If / Else`, `Try / Catch`, `HTTP`, `CSV`, ...); none
  holds a type id or a block id; a Switch named `Pick a route` writes
  its `Branch taken` line under `Switch : Pick a route`; a stopped
  Switch named `Switch/Case` is marked `Switch`
- **Colon in a Name:** `HTTP : GET http://host/x` in the copied
  text, in the Source cell once the column is wide enough, and in the
  report
- **Remote body, Function body, loops:**
  `Python : Count on the host`, `Log : Say welcome`,
  `For Loop : Count to two`, `For Each : Each host`,
  `While Loop : Until done`
- **System lines:** the engine's lines keep `SYSTEM`; a
  Function's own lines keep `FUNCTION`
- **Stopped marks:** two WARN `Stopped by user` lines,
  `Function : Open the portal` and `Delay : Wait for the login`; no
  line shows a block id. A stopped Remote Execution is marked
  `Remote Execution : On the far host` and its body block
  `Python : Hold on the host`
- **React warning:** the browser console holds no
  `Cannot update a component` line after the load or after the run.
  The bundled app prints no React development warnings, so here the
  check proves only that the page loads and runs with no error; the
  test that fails when the warning returns is
  `frontend/tests/features/workbench/common/canvas/workflow-node/node-description.test.tsx`
- **Show select:** the trigger is 96 px wide and reads each
  level whole: the word fits its box and ends before the arrow
