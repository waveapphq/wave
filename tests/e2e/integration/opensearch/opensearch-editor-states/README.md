# OpenSearch block: editor states integration suite

One spec proves the states of the OpenSearch block's editors against the real
OpenSearch service of the E2E stack: the Query editor in DQL and Query DSL,
the Custom (JSON) stat's aggregation editor, the field chip, the suggestion
lists, Get indexes, the editor keys and the editor's size (REQ-3.3.2.5,
REQ-3.3.2.6, REQ-3.3.3.2; OS-5, OS-7, OS-12, OS-13, FIELD-2, FIELD-3,
FIELD-10). It runs in the dark theme and checks the DOM, not pixels.

| Case | Test | Proves |
|------|------|--------|
| DQL MODE | DQL mode | The Query row opens the Edit value sheet with the STRING badge, Kind Template (Literal and Template offered), Format DQL hidden in Template and locked in Literal, F1 Help opening the keyboard list, the chip `Get fields`, then Close, Save and Run with Run primary |
| COLORING | coloring | Field names, `and` / `or` / `not`, quoted phrases and `{{ svc }}` each in their color |
| FIND | keys: Ctrl+F | Ctrl+F opens the find panel and Escape closes it, not the editor (DQL) |
| GO TO LINE | keys: Ctrl+G opens the Go to line prompt | Ctrl+G opens the Go to line prompt on the cursor's line (DQL) |
| GO TO LINE, DQL | keys: Ctrl+G right after typing (DQL mode) | The prompt opened right after typing stays open and focused while the check answers; Escape closes the prompt, not the editor |
| GO TO LINE, QUERY DSL | keys: Ctrl+G right after typing (Query DSL) | The same in Query DSL |
| GO TO LINE, CUSTOM (JSON) | keys: Ctrl+G right after typing (Custom (JSON) stat) | The same in a Custom (JSON) stat's aggregation editor |
| SUGGEST | suggest | With nothing loaded a field position lists only `Get fields from the cluster`; picking it pulls the list, inserts nothing, and the open list turns into the fields |
| CHIP STATES | chip states | `Getting fields…` with Stop, `Got N fields`, `Fields · N` with Refresh fields beside it; the Fields popover inserts the picked name at the cursor |
| CHIP FAILED | chip failed | A block on `https://127.0.0.1:9479` shows `Could not get fields. Try again`, also its accessible name, with the Unreachable message as its tooltip; a click tries again |
| FIELDS LIST | FIELDS list | After `service.` the list shows `service.name` and `service.version`, each with `keyword` |
| UNKNOWN FIELD | unknown field | `log.invalid: ERROR` gets the amber underline and the strip line naming the index; Save and Run stay enabled |
| QUERY DSL | Query DSL coloring, `"operator"` | JSON coloring holds in Template kind; after `"operator": "` the list offers `and` and `or` |
| QUERY DSL KEYS | Query DSL `{"mat` | `match`, `match_all` and `match_phrase` offered with their descriptions |
| CUSTOM (JSON) | Custom (JSON) | Edit JSON opens the aggregation mode (no Kind, Format JSON, no Run); an unknown `avg` parameter is underlined with its message |
| INDEXES | indexes and field kinds | Get indexes lists `-app-logs` and the folded `-daily-*`; the Time field row and a Sum stat's Field offer only their kinds; a picked value has no reset when the row has no default |
| BLANK PATTERN | blank Index pattern | The chip `Get fields` is disabled with `Fill in Index pattern to get fields`; the suggestion list has no Get fields row |
| SIZE | size | The Query editor opens at 780 x 460, keeps the 720 width floor, and keeps every footer label on one line with Run inside the sheet |

## Prerequisites

- Backend and frontend running.
- The real-service stack (see `tests/e2e/services/README.md`, section
  OpenSearch): `opensearch` (HTTPS on 9477, the OpenSearch leaf signed by the
  WAVE Test CA). Nothing listens on 9479.

  ```bash
  ./scripts/e2e/e2e-stack.sh up --wait opensearch
  ```

- Each test seeds its own Test through the backend API: the Cluster URL from
  the `helpers/config.ts` constants, user `wave`, the lab CA, Verify on.
- `beforeAll` seeds, as `admin` through `helpers/opensearch-stack.ts`,
  `wave-e2e-<token>-app-logs` (MAP-LOGS, F-LOGS) and
  `wave-e2e-<token>-daily-<date>` for today and the two days before (D-DAILY).

## Isolation

- Every index is named `wave-e2e-<run token>-<purpose>` (token `sh` plus 8 hex
  characters, fresh per run); `afterAll` deletes the Tests, clears the
  workbench session and deletes `wave-e2e-<run token>-*`.

## Steps

1. Run `./scripts/e2e/e2e-targeted-local.sh integration/opensearch/opensearch-editor-states/v-plugin-opensearch-02.spec.ts`.
2. Each test seeds its Test, opens the OpenSearch block's sheet in the
   workbench and opens the editor its case names: the Query row, or a Custom
   (JSON) stat's Edit JSON from the Stats editor.
3. It types, presses keys or clicks as its case names and reads the editor,
   the chip, the lists and the strip.

## Validation

- Every case in the table holds, read from the DOM in the dark theme.
- The field count N is the index's fields without the object parents, and
  the seed check reads the parents back from `_field_caps`.
- The Go to line prompt opened right after typing is still open, focused and
  holding the cursor's line once the check has answered, in DQL, Query DSL and
  a Custom (JSON) stat.
