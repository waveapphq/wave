# V-ELEMENT-CONFIG-VALUE-EDITOR-FUNCTIONAL

Element-config parameter values are edited in the shared "Edit value" sheet
(`v-element-config-value-editor-functional.spec.ts`).
The HTTP node's Headers / Query Params (maps) and Body (multiline string) open
the shared `ValueEditorSheet`. Param maps stay string -> string, the body keeps its
Format control + templateFields opt-in, and the edits persist and reach the request.

## Prerequisites

- Backend + frontend running on the worker's ports.
- The compose stack's published `http-echo` service (`127.0.0.1:9449`, see `../../../services/README.md`).
- The shared E2E environment (`ensureEnvironment`); each test imports its own fixture.

## Fixtures

Built inline by `buildFixture`: an HTTP POST to `https://127.0.0.1:9449/echo`
(`verify_ssl=false`, host rewritten in container mode via `injectHttpHost`) whose
`body` output binds to `echo_response`, read back by a downstream Log.
Variables: `who="Ada"`, `echo_response`.

## Steps

T1 (string-only maps + templated body, runs):
1. Import + validate (zero errors); open the test in the workbench.
2. Open the HTTP config; edit Headers via the sheet (`x-echo-port` = `8080`) and
   Query Params via the sheet (`q1` = `8081`); expand the collapsed "Body" group
   card and confirm the body sheet shows Kind=Template.
3. Save config + the workbench; read `GET /tests/{id}/workflow`.
4. Select the E2E environment and Run; read the console.

T2 (Format round-trip + modal removal, no run):
1. Import a JSON-body fixture; open the test; open the HTTP config.
2. Open Headers, then Body, through the sheet; pretty-print the JSON body; Save.
3. Save the workbench; re-read the persisted body and reopen the body sheet.

## Validation

- T1: the sheet map shows its fixed string type as a read-only pill, never a
  picker; persisted `headers` / `query_params` values are JSON STRINGS (`"8080"` /
  `"8081"`), not numbers; `body` keeps its `{{ who }}` source and is in
  `templateFields`. The run is `passed`; the
  echo reflects `x-echo-port:"8080"`, `q1:"8081"`, and the rendered `Hi Ada`; the
  HTTP node status is `success`.
- T2: opening Headers / Body shows `value-editor-sheet` with NO `map-editor-modal`
  / `array-editor-modal` / `text-editor-modal`; the body Format dropdown reads
  `Auto (JSON)` and the Format button reflows onto multiple lines; the persisted
  body round-trips as the same JSON object (pretty-printed) and re-detects JSON on reopen.

---

# The Close / Save contract

One more surface of the same shared sheet: what its own footer promises
(PYRUN-20). How the surface that opened it owns it (SAVE-1) is in
`functional/block-settings/element-config-value-editor/README.md`.

## V-ELEMENT-CONFIG-VALUE-EDITOR (T3, T4)

Same file, same HTTP fixture, no execution.

- T3: the sheet's dismiss button reads `Close`, never `Cancel`; Save is dead while
  the draft equals what was last saved (a plain string parameter too); Save applies
  the value, keeps the sheet open and goes dead again; Close closes and asks nothing.
  The applied value is read back from `GET /tests/{id}/workflow`.
- T4: Close with unsaved text asks `Keep Editing` / `Close` / `Save`. Keep Editing
  returns to the editor with the text intact, Close discards it and the row keeps its
  old value, Save applies the value and then closes - proved against the stored Test.
