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

# V-ADMIN-NOT-ALLOWED-FUNCTIONAL: a WAVE that does not allow admin mode

`v-admin-not-allowed-functional.spec.ts` starts its own backend with `WAVE_ADMIN_ALLOWED=false`
(`helpers/spawn-backend.ts`) and never touches the stack's (REQ-5.2.6.1, REQ-4.7.18, REQ-3.1.3.17).

- `POST /admin/enable`, `/admin/reset` and the six `/admin/bulk/*` routes answer 404
  `{"detail":"Not Found"}`, as an unknown route does, for a valid body and for broken JSON
- `/admin/log-level` and `/admin/secret-masking` answer the same to GET and PUT
- Settings > General, its API calls sent to that backend, loads the Log Level and saves a new one,
  which `GET /settings/log-level`, the config file and a reloaded page show
