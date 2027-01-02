# V-PROFILE-TYPE-RULE: the typed profile rule in the profile form

`v-profile-type-rule-functional.spec.ts` proves that a typed profile keeps its type while extra parameters are added, renamed, retyped or deleted, that a change to a declared parameter asks `Convert to Custom Type?` first and then saves the profile as custom with every value and declared secret kept, and that a profile in use keeps its saved rows locked while new parameters can be added. `v-profile-ssh-port-functional.spec.ts` proves the SSH port takes 1 to 65535 in Create and Edit Profile.

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- The shared E2E environment (`resolveEnvironmentId` creates it if absent)
- Profiles and bound Tests are seeded through the backend API under run-unique names and deleted after each test

## Steps

1. Seed an ssh profile (and, for the in-use case, Tests that bind it) through the API
2. Open Create or Edit Profile and change parameters as each test names
3. Save, then read the stored profile back through `GET /profiles/{id}` and reopen the form

## Validation

- Extra parameters: no dialog, the Type stays ssh, the stored type is ssh with the extra values
- Declared parameters: the dialog with its exact text; Cancel keeps the row and the type; Convert to Custom stores custom, values kept, declared secrets masked and never in plain text in the store
- In use: the lock note with the usage count, saved rows locked, + Add enabled, the added row stored
- SSH port: `port must be between 1 and 65535` under the field for 70000 and 0, the save held; 1 and 65535 taken

`v-profile-own-secret-functional.spec.ts` proves that a parameter a person adds to an ssh, database, http, kubernetes or opensearch profile and marks secret stays secret. Per type it adds one on Create and one on Edit through the form, beside a parameter not marked secret, and saves once more with the value untouched. After every save the answer masks each secret, no store file holds its value, and the plain parameter stays readable; the form opened again shows Secret ticked. A Test that binds the profile then gets the real values, and its console line shows the mask.
