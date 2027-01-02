# V-FIELD-ERRORS-TOUCHED: when a field shows its error

`v-field-errors-touched-functional.spec.ts` proves one rule on the Block
windows and the Function window (FIELDERR-1, FIELDERR-3, REQ-3.4.1.1,
REQ-3.4.1.14, REQ-3.4.2.2, REQ-3.5.1.11): an empty required field, an empty
list and a just-added row stay quiet until the field is left or Save is
pressed; a wrong typed value shows its error on the keystroke; Save with hidden
problems shows them all, saves nothing and keeps the window open, then Save is
off under `Save is disabled: the settings have errors`.

## Prerequisites

- Backend and frontend running, and the shared execution environment
- No service; each test seeds its own Test through `POST /tests`: an empty one,
  or for the Function window one holding a local Function Block with a Log inside

## Steps

1. Drop a fresh Shell Script, Python, JSON Parser, Assert, Wait Until or
   Variable Setter below Start and open its window; for the Function window,
   seed a local Function Block and open it
2. Add a Variable Export, a query row or an assertion row; type a wrong name;
   leave an empty field; press Save with problems still hidden
3. Fix the problems, save the window and the Test, load the Test again and
   open the window

## Validation

- On open and right after a row is added: no error, no note, Save on
- `1abc` shows `Name must start with a letter or underscore, and contain only
  letters, numbers, and underscores` (the query row: `Must start with a letter
  or underscore, contain only letters, numbers, and underscores`) before the
  field is left; a second export of the same name shows `Another variable
  export has this name`
- Save with hidden problems shows `Script is required`, `Name is required`,
  `At least one assertion is required`, `Choose a variable.` or
  `Value is required` where they apply, and an error on the empty Timeout row,
  keeps the window open and leaves the canvas Block unchanged
- After the fix, the saved and reloaded Test holds the values and the window
  flags nothing

# V-EXPR-MARKS: the marks of an expression field

`v-expr-marks-functional.spec.ts` proves what an expression field marks
(REQ-3.1.3.13), on a Variable Setter row and in the full expression editor that
Ctrl+E opens from it.

## Prerequisites

- Backend and frontend running, and the shared execution environment
- No service; `fixture-expr-marks.json` holds one Variable Setter whose rows hold
  `", ".join(str(x) for x in items)`, `items.index(name.strip().lower())`,
  `[v for k, (a, v) in items]`, `ready + 1`, a `heads` row holding `items` and a
  `probe` row, with `name`, `count`, `items`, `config` (a Map) and `ready` (a
  Boolean) declared

## Steps

1. Import the fixture through `POST /tests`, check it validates with zero
   errors, open it and open the Variable Setter's window
2. Read each valid row's field, type each valid expression by hand (the
   `heads` row gets `[a for a, *rest in items if rest]`), open each full
   editor, save the window and the Test, load the Test again and read the rows
3. Type each refused expression into the `probe` row, leave the field, then
   open its full editor

## Validation

- The valid rows carry no mark under the field or in the full editor, before
  and after the save and reload, and are stored as typed
- An unknown name one letter short of `name`, alone in `len(...)` or beside a
  `"("` text, reads `Variable '<that name>' is not defined. Did you mean
  'name'?`; `len(qwertyuiop)` reads `Variable 'qwertyuiop' is not defined`
- `dict(...)`, `list(...)` and `set(...)` inside `len(...)` read `Function
  '<name>' creates mutable data and is not allowed in field expressions`
- `config + 1` reads `Cannot use '+' with dict and int`;
  `name.strip(hash(count))` reads `Function 'hash' is not supported in
  expression context`
- The full editor lists the same one mark; back to `len(name)` the mark goes
