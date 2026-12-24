# Runtime Options

| Spec | Covers |
|------|--------|
| `v-runtime-options.spec.ts` | V-RUNTIME-OPTIONS: the menu between Debug and Run, its blue state and Restore Defaults, the canvas menu, how long a change lasts, every run path Pause on Errors acts on, changes during a run and while paused, Pause on First Block and breakpoints for Debug only, a Function opened on its own |
| `v-tracked-run-never-pauses.spec.ts` | V-TRACKED-RUN-NEVER-PAUSES: a run started outside the Workbench never pauses, with the defaults on and with live changes refused |

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- Shared E2E Environment (`ensureEnvironment` creates it if absent)
- The defaults case starts its own backend (`helpers/spawn-backend.ts`), so the shared stack's settings stay as they are

## Steps

1. Save Tests with a failing Block, plain and inside a For and a Function
2. Set options in Runtime Options or the canvas menu, before a run, during it and while it is paused
3. Start the run through each toolbar, right-click and editor path
4. Start tracked runs and try to change their options live

## Validation

- **Pause:** the run stands at the failed Block with the paused toolbar, once per failure; the paths that never pause end `failed` with no `paused` status in between
- **Options:** the blue button, the checked boxes and Restore Defaults follow what was changed
- **Tracked runs:** the Suite runs on after the failure; live changes answer 409 with the exact reason
