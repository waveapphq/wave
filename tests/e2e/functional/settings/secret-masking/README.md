# V-MASKING-REREAD: the masking settings after a failed start-up read

`v-masking-reread-functional.spec.ts` proves that after the start-up read of the secret-reveal flags fails, the app reads them again once the connection to WAVE comes back, so a reveal the admin turned on applies without a page reload (REQ-3.1.3.17).

## Prerequisites

- Backend and frontend of the run's own stack
- Changes the stack-wide secret-reveal flags, so it runs in the destructive project; every flag is masked again after the test

## Steps

1. Open a Test whose Log is set to Always reveal while run output is masked
2. Turn the run output reveal on through the API and load the app while every backend call answers 502
3. Let the connection come back by itself; open the Workbench from the sidebar

## Validation

- The "Could Not Load Masking Settings" notification shows at start
- The masking settings are read again once the connection comes back
- The Always reveal Log shows no amber reveal badge, as under a system-wide reveal
