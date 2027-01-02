# V-SUITE-LEAVE-UNSAVED: leaving with an unsaved list asks first

A Suite or Regression page whose list was changed in edit mode asks before a person leaves it (REQ-5.2.1.36, REQ-5.2.1.37).

## Prerequisites

No service. Each test seeds through the backend API a Suite of two Tests, or a Regression of two Suites, one more member that fits and one whose variables conflict, all named `zz-leave-unsaved ...`.

## Steps

1. Come to the page from its list, turn on edit mode and change the list.
2. Leave by the browser's Back, the Back link and the menu; answer Cancel, Discard and Save.
3. Save with a conflicting member in the list; search in edit mode and go Back; leave with nothing changed.

## Validation

- The window reads `Unsaved changes`, `You have unsaved changes. What would you like to do?` with Cancel, Discard and Save
- Cancel stays with the edits, Discard leaves and saves nothing, Save saves and leaves
- The conflict window shows alone, and the page stays with the edits
- A search step, edit mode alone and a change taken back ask nothing
