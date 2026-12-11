# V-VALUE-EDITOR: the Edit value sheet of a code row

| Spec | What it proves |
|---|---|
| `v-value-editor-header-functional.spec.ts` | The Edit value sheet of a code row puts Maximize just left of close, with close in the top right corner (CANVAS-227) |
| `v-script-editor-keys-functional.spec.ts` | In the Python, SQL, DQL and Query DSL editors, Ctrl+D, Ctrl+Alt+Up, Ctrl+Alt+Down and Alt+drag leave one cursor and the text unchanged, Ctrl+D selects nothing, and Shift+Enter runs the Block and leaves the text unchanged (REQ-4.2.5) |

## Prerequisites

- Backend and frontend running, and the shared execution environment
- No service; `fixture.json` holds a Python, a SQL and an OpenSearch Block;
  `fixture-keys.json` holds a Python, a SQL Block on a SQLite file of the run's
  artifacts, and two OpenSearch Blocks, one DQL and one Query DSL, aimed at a
  closed port so their run starts and fails at once

## Steps

1. Import the fixture through `POST /tests`, check it validates with zero
   errors, and open it in the Workbench
2. For the header: open each code row's Edit value sheet from its expand button
3. For the keys: pick the shared Environment, open each Block's editor, place
   the cursor inside a word, press Ctrl+D twice, Ctrl+Alt+Down and Ctrl+Alt+Up,
   Alt+drag across two lines, then press Shift+Enter mid-line

## Validation

- The last two header buttons are Maximize, then close (`Close value editor`);
  close sits in the header's top right corner; Maximize ends before close starts
- After every multi-cursor key the editor draws no second cursor, Ctrl+D selects
  nothing, and the text is exactly as seeded
- After Shift+Enter the text is exactly as seeded and the run of the Block ends
  `passed` (Python, SQL) or `failed` (DQL, Query DSL on the closed port)
