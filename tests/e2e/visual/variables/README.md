# V-VMGR-CODE-NESTED: nested values in the Code views

Verify that the variable watcher's Code view and the edit window's Code view indent nested maps and lists at
their depth, two spaces, while the edit window's one-line field stays one line (REQ-3.1.3.19, VMGR-29).

## Prerequisites

Self-seeds through the API, no seed script. Each test creates its own Test with `POST /tests`: a map variable
`trace` and a list variable `hop_list`, each with declared element types and nested maps and lists. The spec
never runs the Test and deletes every Test it made.

## Steps

1. Open http://localhost:3000/workbench?editTest={id}
2. Open the `trace` and `hop_list` watchers, View Code
3. Open each row's Edit window, Open editor, Code view
4. Write a new nested `trace` in the Initial Code view, Save, Save the window, Save the Test
5. Write a nested `hop_list` in the Current tab's Code view and Save the window
6. Reload the page and open the `trace` watcher (Initial) and its Edit window Code view again

## Validation

- **Watcher Code view:** every line equals the value's two-space pretty text, nested maps and lists indented
  at their depth, for the seeded, the saved and the Current values before a reload, and the saved Initial
  value after it.
- **Edit window Code view:** the same lines, Initial and Current tab before a reload, and the saved Initial
  value after it.
- **One-line field:** the window's value field keeps the whole value on one line.
