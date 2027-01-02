# Function Import Safety Functional Tests

Verifies that the Functions page Import dialog refuses manually-edited entries
end-to-end against the real backend.

| Spec | Anchor |
|------|--------|
| `v-fn-import-entry-problems-functional.spec.ts` | REQ-3.1.2.5, REQ-3.1.2.11 - a ZIP of three entries, each with a problem of its own (an input with no type, the version `one.two`, an enum input with no allowed values), goes through the Functions page Import dialog: Validate marks each Blocked with `0 importable, 3 blocked` and Import off, the dry run names `Function input 'who' is required and missing a type`, `Invalid version 'one.two'; expected a valid semver` and `Enum input 'level' has no allowed values`, a commit of the same file skips each entry with that message and the library holds none of them. |

## Prerequisites

- Backend running on port 8000 (or `WAVE_E2E_BACKEND_PORT`).
- Frontend running on port 3000 (or `WAVE_E2E_FRONTEND_PORT`).
- No external seed script: the spec builds its ZIP in TypeScript under a
  per-run name prefix.

## Steps

1. Open the Functions page and its Import dialog.
2. Choose the ZIP of three entries and run Validate.
3. Commit the same file through `POST /functions/import`.
4. Read the library back through `GET /functions?q=<run prefix>`.

## Validation

- Validate marks each entry Blocked with `0 importable, 3 blocked` and Import off.
- The dry run and the commit name each entry's problem with the exact text above.
- The library holds none of the three entries.
