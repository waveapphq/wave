# Variable Manager: kept layout and Current edits after a reload

| Spec | What it proves |
|------|----------------|
| `v-vmgr-width-kept-functional.spec.ts` | The Variable Manager keeps its width and collapsed state for the tab: after leaving the Workbench, after a reload, in live and history mode; expanding returns to the kept width; a new tab starts expanded at 320 px (REQ-5.2.1.50, SHELL-9) |
| `v-vmgr-edit-after-reload-functional.spec.ts` | After a reload during a paused debug run, a second Current edit reaches the paused run, shows in the Variable Manager and is the value the run uses (REQ-3.2.1.6) |

## Prerequisites

- Backend and frontend of the run's own stack
- The width spec seeds a `zz-` Test and one tracked run for the history canvas; the edit spec imports `fixture.json` (Gate, Read Count and Done Logs, `count` = 3)

## Steps

1. Widen the panel by its handle; go to the Dashboard and back from the sidebar; reload; open the run on the history canvas; open a new tab
2. Collapse and expand; collapse, leave and come back, reload, open the history canvas
3. Debug the fixture with a breakpoint on Gate; give `count` the Current value 7; reload; give it 9; Continue

## Validation

- The panel keeps the width it was given everywhere in the tab; a new tab starts at 320 px
- A collapsed panel stays collapsed; expanding returns to the kept width
- The session holds 9 after the second edit, the Variable Manager shows 9, and Read Count logs `count=9`
