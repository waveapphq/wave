# V-PROFILE-PARAMETER-NAME-VALIDATION: the profile parameter name rule

`v-profile-parameter-name-validation-functional.spec.ts` proves a profile parameter name follows the variable name rules: the length cap, identifier, keyword, reserved namespace, duplicate, required and whitespace errors.

## Prerequisites

- Backend and frontend running (standard functional-stack ports)
- The shared E2E environment, so the Create Profile dialog opens

## Steps

1. Open Create Profile and add a parameter row
2. Type each name the test names

## Validation

- Each wrong name shows its inline error, and an error holds Create
