# V-ADMIN-RESET-FUNCTIONS: an admin reset clears the Functions library

`v-admin-reset-functions-functional.spec.ts` proves that the default admin reset, the `functions` category alone, the E2E `reset.sh` and the E2E `_reset_all` each clear the Functions library (REQ-5.2.6.3).

## Prerequisites

- Backend of the run's own stack with admin mode allowed
- Clears the whole store, so it runs in the destructive project

## Steps

1. Publish library Functions under a per-run name (one called by a Test)
2. Call `POST /admin/reset` with no scope, then with the scope `functions`; run `tests/e2e/scripts/reset.sh` and `_reset_all` of `tests/e2e/scripts/lib.sh`

## Validation

- The default reset answers a `functions` count and leaves no Function and no Test
- The `functions` scope clears only the Functions library; a Test stays
- Each E2E reset script leaves none of the seeded Functions
