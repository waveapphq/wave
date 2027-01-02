# Text encoding functional tests

WAVE reads and writes all text as UTF-8 and never alters the text it sends over an SSH session
(REQ-4.6.9). Two specs share this folder; they need no service. The spec that does is
`integration/block-settings/text-encoding/v-text-encoding-functional.spec.ts`.

## V-TEXT-REFUSAL-FUNCTIONAL

`v-text-refusal-functional.spec.ts`: text that cannot be written as UTF-8 (half of a character
pair, U+DCE9) is refused at every way into WAVE, and nothing of it is stored or started. The text
travels as its escape, so every file and message of the spec is plain ASCII.

### Prerequisites

- None on the stack beyond the E2E backend and frontend. REFUSE-3 turns the MCP listener on
  (until restart, on the backend port plus 765) and resets the MCP settings afterwards; it calls
  the tools with `functional/mcp/recipe-authoring/mcp_tool_client.py`.
- Every test names its own Tests and environments with a per-run token and removes them.

### Steps

1. **REFUSE-1:** create a Test, export it as YAML and as JSON, delete it; in each file rewrite
   the description as a double-quoted text holding the escape; choose each file in the Import
   dialog of the Tests page and press Validate; POST each file to `/tests/import`.
2. **REFUSE-2:** the same YAML file with the description holding U+1F600 written as its two
   escapes; Validate, then Import.
3. **REFUSE-3:** call `validate_recipe` and `create_test_from_recipe` with a one-step recipe
   whose Log message holds the YAML escape; then `create_test_from_recipe` with a plain message.
4. **REFUSE-4:** open a second live connection from the page; send a subscribe frame whose topic
   holds the escape, then a clean subscribe frame.
5. **REFUSE-5:** create two environments, take a JSON backup of the environments, and rebuild
   the archive with the manifest and those two members, the description of one rewritten to hold
   the escape; delete both environments; upload the archive in Settings > Backup > Restore and
   press Restore.
6. **REFUSE-6:** POST a Test Data upload with the content type
   `multipart/form-data; boundary=...; charset=unicode_escape`, then the same form with
   `charset=utf-8`.

### Validation

- **REFUSE-1:** the dry run answers 400 with code `PARSE_ERROR` and exactly `The file has a
  character at description that cannot be encoded as UTF-8, so it was not imported: remove or
  replace it`; the dialog shows that sentence as its alert, shows no review list and no Import
  button. `/tests/import` answers the same for the same file. The Tests list holds no Test of
  that name, by its API and on the page.
- **REFUSE-2:** the dialog reads `1 importable, 0 blocked` and imports; the stored description
  ends in the one character U+1F600.
- **REFUSE-3:** both tools answer one finding: step `recipe`, code `RECIPE_PARSE_ERROR`,
  severity `error`, `Recipe has a character at flow[0].settings.message that cannot be encoded
  as UTF-8: remove or replace it`, no fix. `created` is false and no Test of that name exists.
  The plain recipe creates its Test.
- **REFUSE-4:** the first answer is `{type: error, error_code: INVALID_MESSAGE}` with exactly
  `The message has a character at topic that cannot be encoded as UTF-8, so it was refused:
  remove or replace it`; no `subscribed` frame comes for that topic; the clean frame is
  answered with `subscribed` and its topic on the same connection.
- **REFUSE-5:** the Entity Summary counts 2 environments, 1 of them under Errors; the
  Environments row starts open and names the member by its file name with `Cannot be restored.
  Cannot be read`; the result reads `Environments: 1 imported, 0 skipped, 1 failed` and names it
  again with `Not restored. Cannot be read`; afterwards the environment with the plain
  description exists and the other does not.
- **REFUSE-6:** the first upload answers 422 with code `VALIDATION_ERROR`, the request id in
  the body and the header, and exactly `The upload names the charset unicode_escape, and WAVE
  reads UTF-8 only, so it was refused: send it as UTF-8`; the Test Data listing is empty. The
  second answers 201; the listing holds `stored.txt` and its content is the bytes sent.

## V-STARTUP-ENCODING-FUNCTIONAL

`v-startup-encoding-functional.spec.ts`: WAVE refuses to start on a host whose text encoding is
not UTF-8 and names the setting that turns it on.

### Prerequisites

- None on the stack. Each test starts its own backend with `spawnBackend`
  (`helpers/spawn-backend.ts`) on a free port, with a config file and a data folder in a new
  folder under the temp folder. `removeSpawnedBackends` stops it and removes the folder.

### Steps

1. **ENCODING-1:** start a backend with `LC_ALL=C`, `PYTHONUTF8=0` and `PYTHONCOERCECLOCALE=0`.
2. **ENCODING-2:** start one with `LC_ALL=C`, `PYTHONUTF8=1` and `PYTHONCOERCECLOCALE=0`.

### Validation

- **ENCODING-1:** the process exits with code 1. Its output holds one FATAL line: `WAVE needs
  UTF-8 and this host's encoding is <encoding>: set PYTHONUTF8=1 in the environment that starts
  WAVE`, where `<encoding>` is not UTF-8. The output names no config file and no data folder, and
  no data folder exists.
- **ENCODING-2:** the backend runs, `/health` answers 200, the output names the config file and
  the data folder and holds no refusal.
