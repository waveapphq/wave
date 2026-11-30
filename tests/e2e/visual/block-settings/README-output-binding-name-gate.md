# V-BINDING-ASSIGN-HINT: the empty hint is the gray of a not-set default

`v-binding-assign-hint-functional.spec.ts`. An empty Assign to box shows the
hint `variable_name` in Text Muted, the gray of a not-set default (FIELD-2,
CANVAS-131). What the box holds and where its name error shows is in
`functional/block-settings/output-binding-name-gate/`.

## Prerequisites

- Backend and frontend running (the worker's stack ports)
- The test seeds its own Test through the API
- No environment, no run: every assertion is on the open sheet

## Steps

1. Seed a Test with an HTTP Request Block, no output bound and Retry Delay not
   set, and open its window
2. Open Timeouts & Retries and read the computed colors; close the window,
   switch the theme with the shell toggle and read them again

## Validation

- **Not set:** Retry Delay shows the default `1` in Text Muted with no reset
  icon
- **Hint:** the `Assign Body to` box is empty with the placeholder
  `variable_name`
- **Same gray:** in the light and the dark theme, the computed color of that
  placeholder equals the computed color of the gray default `1`
