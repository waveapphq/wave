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
