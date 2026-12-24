# Python Block - functional E2E

End-to-end proof that the Python block works the way an author sees it: the typed
contract in and out, failure outcomes, logging to the run console, the Python-mode
script editor (live checks, F2 rename, Run, scroll containment), the plain-text-only
script bodies, and Stop from the editor. The run on a real remote host is
`integration/script-blocks/python-block/v-plugin-python-remote-functional.spec.ts`.
Together they cover REQ-3.4.1.2, REQ-3.4.2.2, PYRUN-1 to PYRUN-21 and SQL-13.

Every spec imports its own Test from a JSON fixture in this folder and deletes it
in `afterAll`. Markers a script prints are assembled
from parts inside the script, because the DEBUG `Inputs:` echo carries the script
source and would otherwise satisfy an assertion by itself.

The editor's completion list is parented to `document.body`, where an open one covers the
next control a spec clicks. Every spec that types into the Python editor leaves it with
`leaveExpressionEditor` from `helpers/code-editor.ts` before the click that follows.
`editor-helpers.ts` holds the editor's footer controls, the checks a run in flight must
pass, and the toolbar Stop; the SQL editor suite imports them too.

## Prerequisites

- Backend and frontend running on the functional-stack ports, and the shared
  execution environment (`ensureEnvironment` creates it if absent).
- `python3` on the machine the backend runs on. Blocks with an empty Interpreter
  row use WAVE's own interpreter;
  `functional/script-blocks/shell-blocks/v-plugin-start-line-functional.spec.ts`
  pins the wording for that case.
- `jedi` installed in the backend environment. Completion, the documentation panel
  and F2 rename all answer through the python-tools endpoints, which need it.
- No service: none of these specs needs one.

## Steps

```bash
# All specs, from the root of the clone
./scripts/gate/15-playwright.sh full

# One spec, from the root of the clone
./scripts/e2e/e2e-targeted-local.sh functional/script-blocks/python-block/v-plugin-python-typed-functional.spec.ts
```

The suite runs inside the containerized Playwright CI
(`./scripts/gate/15-playwright.sh full`), in the `functional-workflow` project.

## Validation

| Spec | Fixture | What it proves |
|------|---------|----------------|
| `v-plugin-python-typed-functional` | `fixture-typed.json` | A script typed into the sheet and saved runs. A table Input Variable iterates as row dicts and a float arrives as a `Decimal`. Every Variable Export binds its WAVE variable at the declared type, a list of dicts comes back as a table, `sys.argv[1:]` equals the Arguments, `print` goes to Stdout, an unset export leaves its variable alone, and a wrong type fails the block with `Script variable 'n' is not a valid integer` without naming the value |
| `v-plugin-python-exception-functional` | `fixture-exception.json` | Under Record and continue an uncaught `ValueError` gives Success false, Error `ValueError: boom`, Reason Exception and Exit Code 1, with the traceback on Stderr and in the console at ERROR; an export set before the raise still lands. Under Fail the block the run fails. `sys.exit(2)` reads `Script exited with code 2`, `sys.exit()` and `sys.exit(0)` pass, `sys.exit("text")` puts the text on Stderr and reads `Script exited with code 1: text`, and an unparsable script fails with `SyntaxError: ... (line N)` |
| `v-plugin-python-logging-functional` | `fixture-logging.json` | With Log Output off, `logging` records reach the console at DEBUG / INFO / WARN / ERROR / ERROR while `print` and raw stderr stay quiet; with it on they arrive. The console attributes the lines to the source `Python` with no text prefix in the message, a logged exception carries its traceback at ERROR, a multiline message arrives whole, a secret input is masked, and logging does not disturb the exports |
| `v-plugin-python-live-checks-functional` | `fixture-live-checks.json` | An unknown name is underlined and listed in the expression field's wording, `Variable 'qwertyuiop' is not defined` or, with a near name, `Variable 'totl' is not defined. Did you mean 'total'?`, a wrong method or argument count and a rejected operator pair are warnings, and none of them blocks Save or Run or paints the block invalid. The checks stand down for a star import or a namespace reached through `globals` / `locals` / `vars` / `exec` / `eval` / builtins, only syntax errors show while the script does not parse, and a warning inside a Local Function leaves the enclosing Function valid |
| `v-plugin-python-run-functional` | `fixture-run.json`, `fixture-args.json`, `fixture-other-error.json` | Run executes only this block with the unsaved script and ends there, turning into Stop while it is in flight and leaving the saved script untouched on the canvas and on the server. Paused at the block, Run repeats it: each repeat answers, its line arrives over the WebSocket and the session stays paused on the server. Run uses the toolbar Environment and asks only when none is selected, sends the whole unsaved configuration, is refused only for this block's own non-script findings, and carries the parent's note when something else blocks Save |
| `v-plugin-python-stop-functional` | `fixture-run.json` | A script that prints a line and sleeps 60 s is run from the editor: Stop stands where Run was, the line reaches the console, F1 Help opens, Save stays dead on a changed draft and the config behind is read-only. The editor's Stop ends the run within 10 s with the block stopped and a WARN `Stopped by user`, and the line after the sleep never prints. Run comes back and a second run passes. Close during a run raises the unsaved prompt with its Save dead, closes the editor and leaves the run going until the toolbar Stop |
| `v-plugin-python-rename-functional` | `fixture-rename.json` | F2 opens the rename box at the symbol, pre-filled, with occurrences highlighted. A local renames in the script only; an export name renames the Variable Exports row and the persisted `script_variables` and `outputBindings`; an Input Variable name renames its `input_vars` key. One Ctrl+Z undoes the whole rename, Esc changes nothing, and an invalid name is refused inline. A non-ASCII name for an Input Variable or a Variable Export is refused in the box with `Invalid variable name: 'café'` and changes nothing, while a local still takes `doublé` into the saved Test. The rename box carries `spellcheck="false"`, `autocomplete="off"`, `autocapitalize="off"`, `autocorrect="off"`, `translate="no"`, `data-1p-ignore` and `data-lpignore="true"`. The rename box keeps every typed letter while a late script check reports back, before the first letter and between letters, with and without an issue in the answer |
| `v-plugin-python-exports-dunder-functional` | `fixture-exports-dunder.json` | A Python Variable Exports name typed as `__x` shows `Variable names may not start with __: '__x'` under the row on the keystroke and turns the window's Save off, while `_x` is a good name; a Shell Script export typed as `__Y` shows nothing; the stored Test is untouched. A run binds the Python export and the Shell Script `__X` export, and `POST /tests` still refuses a `__x` Python export with `Invalid script variable name: '__x'` |
| `v-plugin-script-body-plain-functional` | `fixture-script-body.json` | The Shell Script, K8s Script and SSH Session Script bodies take plain text only, so their value editor shows no Format control, shown against a row that still offers the whole Format menu. Template stays available as the value Kind, and a `noExpression` parameter shows no Kind dropdown |
| `v-plugin-python-scroll-functional` | `fixture-scroll.json` | With the Python editor open the page behind it gains no scrollable height and cannot be pushed, including after a completion tooltip mounts; the wheel over the editor scrolls the editor only; the expression editor modal leaves the page alone the same way |
| `v-plugin-python-slow-pattern-functional` | `fixture-slow-pattern.json` | A Block with a Timeout of 2 whose fail pattern `(a+)+$` matches its line slowly ends at about 2 seconds with `Script timed out after 2 seconds` and Reason Timeout, under Record and continue and under Fail the block, while every other request is answered in under 1 second |
