# V-MASS-ACTIONS-NO-RUN: No Run in the Mass Action Menus

The Mass Action menus of the Tests, Suites and Regressions lists hold no Run (REQ-5.2.1.35).

## Prerequisites

- Backend and frontend on the shard's ports; no external service
- One Test, Suite and Regression seeded through the API

## Steps

1. Open each list on the seed token, enter selection mode, select the row, open the menu

## Validation

- No Run entry; the list's other entries show

## V-MASS-REFUSED

`v-mass-refused-functional.spec.ts` - a mass Delete or Duplicate that refused items (REQ-5.2.1.35).

### Prerequisites

No service. Each test seeds its own items named `zz-mass-refused ...` through the backend API. A tracked run of a Delay Test holds a Test, Suite, Regression or run; a Test binds a Profile.

### Steps

1. On each list select items; delete two of them through the API, as another person would; then choose Delete, and Duplicate where the menu has it.

### Validation

- One error toast: how many landed, then each refused name once, grouped by reason: `running or paused`, `used by a Test`, `not found`
- The selection is cleared, the refused row stays, the rest is done, Environments included
- When all are refused it reads `0 of 2`, and it stays until it is closed

## V-MASS-DELETE-QUESTION

`v-mass-delete-question-functional.spec.ts` - the question before a mass delete of Environments and Profiles
(REQ-5.2.1.35, REQ-5.2.1.23).

### Prerequisites

No service. Each test seeds Environments or Profiles named `zz-mass-delete ...`, and a Profile that stores values for one Environment.
The restart test starts its own backend with `spawnBackend` (`helpers/spawn-backend.ts`) and sends the page's API calls to it.

### Steps

1. Select rows, some then hidden by a search, choose Delete and read the window; answer Escape, Cancel and Delete All.
2. Do it with one Environment in use, and with eleven rows.
3. Duplicate three Environments, delete one, and import one.
4. Restart WAVE, then delete an Environment in use before anything reads the Profiles.

### Validation

- The window counts and names every selected row, hidden ones included; above ten it names none
- With one in use, Delete All waits for the typed word `delete`, and the values the Profile stored go too, right after a restart as well
- The Environment toasts carry a title and a count
