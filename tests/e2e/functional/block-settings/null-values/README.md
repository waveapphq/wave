# V-NULL-VALUES Null Values - Functional

The specs of null as the one empty value (REQ-3.1.3.20 to REQ-3.1.3.23) that need no service. What
the topic proves, what every spec does with its fixture and the specs that need a service are in
`integration/block-settings/null-values/README.md`.

## Pre-requisites

- Backend and frontend on the shard's ports (Playwright fixtures).
- No E2E stack service:

| Spec | Fixture / recipe | Services |
|------|------------------|----------|
| `v-null-function-inputs-functional.spec.ts` | `fixture-function-inputs.json` | none |
| `v-null-editors-functional.spec.ts` | `fixture-editors.json` | none |
| `v-null-print-form-functional.spec.ts` | `fixture-print-form.json` | none |
| `v-null-mcp-functional.spec.ts` | `recipe-mcp-owed-secret-variables.yaml`, `recipe-mcp-run-overrides.yaml` | the backend's MCP endpoint (the spec enables it on the backend port + 765), `poetry` for `functional/mcp/recipe-authoring/mcp_tool_client.py`, the E2E environment |

## Execution Steps

### v-null-function-inputs-functional.spec.ts

1. Five Function Blocks running Local Functions that declare a required input `req_in`, a
   defaulted `def_in` and an optional `opt_in`, each input a field of the Function Block given
   as an expression: `req_in` given `None`, `def_in` given `None`, `opt_in` given `None`,
   `req_in` given `1 / 0`, and `def_in` left blank. The three refused Function Blocks sit in
   Try/Catch blocks.

### v-null-editors-functional.spec.ts

1. Table: opens the `grid` table holding null cells in its Edit window's "Edit value" sheet,
   clicks each null cell, saves the sheet and the window.
2. List and map: edits the `tags` list and the `limits` map around their null items and saves; reloads,
   clicks each null chip and saves again.
3. Fix All on Save: deletes `pause_ms` (read by a Delay's duration), saves, and uses Fix All in
   `Cannot Save Test`; then saves and reloads.
4. Fix All on open: stores the Test without `pause_ms`, opens it and uses Fix All in
   `Test Issues Found`.

### v-null-print-form-functional.spec.ts

1. One run: five failing Asserts in single mode (a string, an integer, a list, a list holding
   null, a 1200-character string), an Assert on a null variable inside a Try/Catch, and a Log
   whose f-string prints a table holding boolean and null cells.

### v-null-mcp-functional.spec.ts

1. Creates a Test from `recipe-mcp-owed-secret-variables.yaml` over MCP, runs it with
   `start_execution` and reads `get_failure_report`.
2. Creates a Test from `recipe-mcp-run-overrides.yaml` and calls `start_execution` with
   `{"nope": 1}`.
3. Creates it again and calls `start_execution` with null, a type-only form, a bare map, a map
   shaped like a typed form of another type and a typed map form.

## Validation Criteria

### v-null-function-inputs-functional.spec.ts

- `req_in` given `None` fails with `'req_in' is null`, `def_in` given `None` with
  `'def_in' is null`, `1 / 0` with `Expression evaluation failed for '1 / 0': division by zero`;
  in each case the Function Block is failed, the catch path ran and no Block of the Function flow
  has a run state or printed its line.
- `opt_in` given `None` prints `null` inside the Function flow; a blank `def_in` prints
  `def-value` and `opt_in` left out prints `null`; the run passes.

### v-null-editors-functional.spec.ts

- Table: each null cell is a button reading `null` in the null look (italic, monospace, Text Muted),
  named `Row <n> <column> (null)`, tooltip `Click to enter a value`; a click gives `''`, `0` or
  `false` by column type, and the saved Test holds those values beside the untouched cells, with
  each column's name and type stored in the `{columns, rows}` form; the `grid` row reads
  `2×3 table` before and after.
- List and map: `Item 1 (null)`, `mem (null)` and `debug (null)` read `null` in the null look; editing
  another item keeps each null in the saved Test; after a reload a click enters `''`, `0` and
  `false`, and Save writes them.
- Fix All on Save: the 422 carries `UNDECLARED_VARIABLE` with `Add variable to manager (type:
  integer)`; after Fix All the `pause_ms` row reads `null` in the null look, not dimmed, with the
  integer type; the saved Test declares it with no value and validates clean.
- Fix All on open: `Test Issues Found` lists the integer fix; after Fix All `pause_ms` is an integer
  holding null, stored with no value, and the Test validates clean.

### v-null-print-form-functional.spec.ts

- The Assert details end with `actual: 'done'`, `actual: 3`, `actual: [1,2]` and
  `actual: [1,null]`; the 1200-character actual is cut to its first 500 characters, ` ... `,
  its last 500.
- The Assert on the null variable is an ordinary false check: it ends amber and its detail ends
  `actual: null`; nothing is caught and the catch path never runs.
- The table prints `true`, `false` and `null` in its aligned cells and the stored table keeps
  them; the failing Asserts are amber and the run passes.

### v-null-mcp-functional.spec.ts

- Authoring announces exactly one `NO_VALUE_VARIABLE` item, for the uncaptured secret; the run
  fails only on it, the two captured secrets are written (masked) and the owed one holds null;
  `get_failure_report` lists exactly that one pending item.
- `{"nope": 1}` is refused with `Error executing tool start_execution: Variable 'nope' is not
  declared by this test` and leaves no execution of the Test running.
- The override run passes and its Log prints `overrides target=null typed_null=null
  config={"region":"eu","tier":2} shaped={"type":"integer","value":5} typed_config={"k":"v"}`;
  the run's variables hold the same values and the stored Test's variables do not change.
