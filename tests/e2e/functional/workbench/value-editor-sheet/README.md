# V-VALUE-EDITOR-HEADER: the Edit value sheet header

`v-value-editor-header-functional.spec.ts` proves that the Edit value sheet of
a code row puts Maximize just left of close, with close in the top right corner
(CANVAS-227).

## Prerequisites

- Backend and frontend running, and the shared execution environment
- No service; `fixture.json` holds a Python, a SQL and an OpenSearch Block

## Steps

1. Import `fixture.json` through `POST /tests` and open it in the Workbench
2. For the Python Script, SQL and OpenSearch Query rows, open the row's Edit
   value sheet from its expand button

## Validation

- The last two header buttons are Maximize, then close (`Close value editor`)
- Close sits in the header's top right corner; Maximize ends before close starts
