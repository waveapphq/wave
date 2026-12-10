# Function publish: required fields and refused publishes

| Spec | What it proves |
|------|----------------|
| `v-fn-publish-required-fields-functional.spec.ts` | Changelog is required on every publish and starts "Initial release - <YYYY-MM-DD>" on a first publish; Details is never required, starts empty on a first publish and is pre-filled from the source version in edit mode (REQ-3.1.2.2, FN-LC-3, FN-VER-8) |
| `v-fn-publish-refused-functional.spec.ts` | A first, edit-mode or library View publish refused for wrong Blocks opens "Cannot Publish Function" with one row per error over the publish dialog; Close returns to it; a row jump selects the Block; a one-message refusal keeps the error line (REQ-3.1.2.4) |

## Prerequisites

- Backend and frontend of the run's own stack
- The first-publish and edit-mode refused tests seed a `zz-` Test with wrong Blocks through the admin bulk route, the other tests a valid `zz-` Test, and the library View test only a library Function; every library Function is under a per-run name and is deleted afterwards (`cascade=true`)

## Steps

1. Open Publish to Library on a Local Function, or Publish on a library Function in edit mode or in the library View
2. Clear and fill Changelog and Details; publish; Save, reload, reopen the edit-mode publish dialog and cancel
3. Publish a Function whose body has two Logs with no message, or an HTTP Client with no URL; Close; publish again and jump from a row

## Validation

- Changelog shows the required mark and blocks Publish while blank; Details shows none and never blocks Publish; the stored version holds the Changelog and the empty Details
- The modal is titled "Cannot Publish Function", reads "<n> validation error(s) must be resolved before publishing." and lists each Block and message the refusal names; nothing is published
- Close leaves the publish dialog open with what was typed; a row jump closes every dialog and selects the Block
